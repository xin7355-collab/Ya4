#!/usr/bin/env node
// gen-stall-cases.mjs — 把前後端共用的「我要賣什麼」查詢案例嵌進 SQL 測試（APP_SPEC §3.4：Mock 必須與 SQL 相同；ADR-0020）。
//
// 來源：src/lib/__tests__/fixtures/stall_search_cases.json（jest 直接讀這份：src/lib/__tests__/stallSearchShared.test.ts）
// 目標：supabase/tests/64_stall_search_shared.sql 裡「-- >>> stall_search_cases.json」到「-- <<< stall_search_cases.json」之間
//       （只改這一段，其餘手寫的 SQL 測試不動）。JSON 原文放在 $cases$…$cases$ 裡，由 PostgreSQL 的 jsonb 解析，
//       兩邊讀到的是同一份文字。作法與 gen-find-cases.mjs 相同。
// 防止忘記重新產生：stallSearchShared.test.ts 會比對 SQL 裡嵌的內容與 JSON 原文，不同就失敗。
//
// 這裡先檢查案例本身：DB 的 CHECK、外鍵與唯一索引（行政區要真的有、同一區不能同名、營業項目 1–40 字、
// 同一份清單正規化後不能重複…）、逐攤清單的總攤數＝各項加總、expected 指到的場地與清單存在而且屬於同一個場地。
// 否則 SQL 測試會在「建資料」那一步失敗，或兩邊各自錯得一樣，看不出是案例寫錯還是查詢算錯。
//
// 用法：
//   node scripts/db/gen-stall-cases.mjs          重新產生（npm run db:gen-stall）
//   node scripts/db/gen-stall-cases.mjs --check  只檢查是否需要重新產生（需要時結束碼 1）
// 只用 Node 標準函式庫。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = 'src/lib/__tests__/fixtures/stall_search_cases.json';
const TARGET = 'supabase/tests/64_stall_search_shared.sql';
const SEED_AREAS = 'supabase/seed/01_admin_areas.sql';
const BEGIN = '-- >>> stall_search_cases.json';
const END = '-- <<< stall_search_cases.json';
const TAG = '$cases$';

// 與 DB enum 相同（merged 需要 merged_into_id，案例不用）
const STATUS = new Set(['draft', 'published', 'temporarily_closed', 'permanently_closed']);
const KINDS = new Set(['items', 'categories']);
const RECRUITMENT_STATUS = new Set(['open', 'always_open', 'not_announced', 'full', 'closed']);
const RECRUITMENT_FIELDS = new Set(['status', 'apply_from', 'apply_until', 'deadline_at']);
const PARAMS = new Set(['p_query', 'p_county_code', 'p_limit']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// 今天是哪一天都不影響結果：過去寫 2020 年以前，未來寫 2099 年以後
const fixedDay = (day) => day < '2021' || day >= '2099';
// DB search_stall_items 回 PT400 的訊息（App 的 checkStallSearchInput 一字不差）
const ERRORS = new Set([
  '要查的營業項目請寫 1–100 字',
  '請輸入要查的營業項目（例：地瓜球）',
  '營業項目最長 40 字，請寫短一點（例：地瓜球）',
  '縣市代碼不對',
  '每組一次列 1–50 個場地',
]);

const fail = (msg) => {
  console.error(`gen-stall-cases：${msg}`);
  process.exit(1);
};

const isInt = (v) => Number.isInteger(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const chars = (s) => Array.from(s).length;
// 只用來抓案例寫錯（同一區同名、同一份清單重複）：比 normalize_zh 寬鬆（NFKC、小寫、去空白與常見標點、臺→台）
const roughNorm = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/臺/g, '台')
    .replace(/[\s​-‍⁠﻿·・‧.,。、;:!?'"‘’“”「」『』()[\]【】〔〕<>《》〈〉\-–—_~〜/\\|]/g, '');

const seed = readFileSync(join(ROOT, SEED_AREAS), 'utf8');
const districts = new Set([...seed.matchAll(/\('(\d{8})', '\d{5}', '/g)].map((m) => m[1]));
const counties = new Set([...seed.matchAll(/\('(\d{5})', '[^']+', '/g)].map((m) => m[1]));
if (districts.size < 300 || counties.size !== 22) fail(`${SEED_AREAS} 讀到的行政區不對（鄉鎮市區 ${districts.size}、縣市 ${counties.size}）`);

const jsonText = readFileSync(join(ROOT, FIXTURE), 'utf8').replace(/\r\n/g, '\n').trim();
let doc;
try {
  doc = JSON.parse(jsonText);
} catch (e) {
  fail(`${FIXTURE} 不是合法 JSON：${e.message}`);
}

// ---- 場地 ----
if (!Array.isArray(doc.venues) || doc.venues.length === 0) fail(`${FIXTURE} 缺少 venues 陣列`);
const venues = new Map();
const ids = new Set();
const districtNames = new Set();
doc.venues.forEach((v, i) => {
  const where = `${FIXTURE} venues[${i}]`;
  const allowed = new Set(['key', 'id', 'name', 'district_code', 'status', 'deleted', 'description', 'recruitments', 'expected']);
  for (const k of Object.keys(v ?? {})) if (!allowed.has(k)) fail(`${where} 不認得的欄位 ${k}`);
  if (typeof v?.key !== 'string' || v.key.trim() === '') fail(`${where} 的 key 必須是非空字串`);
  if (venues.has(v.key)) fail(`${where} 的 key 重複：${v.key}`);
  venues.set(v.key, v);
  if (typeof v.id !== 'string' || !UUID_RE.test(v.id)) fail(`${where} 的 id 必須是小寫 uuid`);
  if (ids.has(v.id)) fail(`${where} 的 id 重複`);
  ids.add(v.id);
  if (typeof v.name !== 'string' || v.name !== v.name.trim() || chars(v.name) < 1 || chars(v.name) > 100) {
    fail(`${where} 的 name 必須是 1–100 字、頭尾沒有空白`);
  }
  if (!districts.has(v.district_code)) fail(`${where} 的 district_code 不在 ${SEED_AREAS}：${v.district_code}`);
  if (!STATUS.has(v.status)) fail(`${where} 的 status 不正確：${v.status}`);
  if (v.deleted !== undefined && v.deleted !== true) fail(`${where} 的 deleted 只能寫 true（沒刪除就不要寫）`);
  if (v.description !== undefined && (typeof v.description !== 'string' || v.description.trim() === '')) {
    fail(`${where} 的 description 必須是非空字串（沒有就不要寫）`);
  }
  if ((v.recruitments === undefined) !== (v.expected === undefined)) fail(`${where}：recruitments 與 expected 要一起寫`);
  if (v.recruitments !== undefined) {
    if (!Array.isArray(v.recruitments) || v.recruitments.length === 0) fail(`${where} 的 recruitments 至少要有一筆（沒有就不要寫）`);
    v.recruitments.forEach((r, j) => {
      const w = `${where}.recruitments[${j}]`;
      for (const k of Object.keys(r ?? {})) if (!RECRUITMENT_FIELDS.has(k)) fail(`${w} 不認得的欄位 ${k}`);
      if (!RECRUITMENT_STATUS.has(r?.status)) fail(`${w} 的 status 不正確：${r?.status}`);
      for (const k of ['apply_from', 'apply_until']) if (r[k] !== undefined && !DATE_RE.test(r[k])) fail(`${w} 的 ${k} 必須是 YYYY-MM-DD`);
      if (r.deadline_at !== undefined && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(r.deadline_at)) fail(`${w} 的 deadline_at 必須是 UTC 時間`);
      for (const day of [r.apply_until, r.deadline_at]) if (day !== undefined && !fixedDay(day)) fail(`${w} 的 ${day}：過了那一天結果會變，請改用 2020 或 2099 年`);
    });
    const e = v.expected;
    if (!isObj(e) || Object.keys(e).sort().join(',') !== 'recruitment_last_day,recruitment_status') {
      fail(`${where}.expected 必須剛好有 recruitment_status 與 recruitment_last_day`);
    }
    if (!RECRUITMENT_STATUS.has(e.recruitment_status)) fail(`${where}.expected 的 recruitment_status 不正確`);
    if (e.recruitment_last_day !== null && !(e.recruitment_status === 'open' && DATE_RE.test(e.recruitment_last_day))) {
      fail(`${where}.expected 的 recruitment_last_day 只有招商中才有（YYYY-MM-DD）`);
    }
  }
  // DB 唯一索引 venues_district_name_uidx：同一區不能同名（已刪除除外）
  if (!v.deleted) {
    const dn = `${v.district_code}|${roughNorm(v.name)}`;
    if (districtNames.has(dn)) fail(`${where}：同一區（${v.district_code}）已有同名場地「${v.name}」`);
    districtNames.add(dn);
  }
});

// ---- 清單 ----
if (!Array.isArray(doc.lists) || doc.lists.length === 0) fail(`${FIXTURE} 缺少 lists 陣列`);
const lists = new Map();
const listIds = new Set();
const venueListShapes = new Set();
doc.lists.forEach((l, i) => {
  const where = `${FIXTURE} lists[${i}]`;
  const allowed = new Set(['key', 'venue', 'id', 'kind', 'is_complete', 'as_of', 'total_stalls', 'vacant_stalls', 'items']);
  for (const k of Object.keys(l ?? {})) if (!allowed.has(k)) fail(`${where} 不認得的欄位 ${k}`);
  if (typeof l?.key !== 'string' || l.key.trim() === '') fail(`${where} 的 key 必須是非空字串`);
  if (lists.has(l.key) || venues.has(l.key)) fail(`${where} 的 key 重複：${l.key}`);
  lists.set(l.key, l);
  if (!venues.has(l.venue)) fail(`${where} 的 venue 不是案例裡的場地：${l.venue}`);
  if (typeof l.id !== 'string' || !UUID_RE.test(l.id) || ids.has(l.id) || listIds.has(l.id)) fail(`${where} 的 id 必須是不重複的小寫 uuid`);
  listIds.add(l.id);
  if (!KINDS.has(l.kind)) fail(`${where} 的 kind 只能是 items 或 categories`);
  if (typeof l.is_complete !== 'boolean') fail(`${where} 的 is_complete 必須是 true／false`);
  // DB CHECK：as_of >= 2000-01-01（search_stall_items 與今天無關，日期不受執行日影響）
  if (typeof l.as_of !== 'string' || !DATE_RE.test(l.as_of) || l.as_of < '2000-01-01') fail(`${where} 的 as_of 必須是 2000-01-01 以後的 YYYY-MM-DD`);
  if (!(isInt(l.total_stalls) && l.total_stalls >= 1 && l.total_stalls <= 5000)) fail(`${where} 的 total_stalls 必須是 1–5000 的整數`);
  if (!(l.vacant_stalls === null || (isInt(l.vacant_stalls) && l.vacant_stalls >= 0 && l.vacant_stalls <= 5000))) {
    fail(`${where} 的 vacant_stalls 必須是 null 或 0–5000 的整數`);
  }
  if (!Array.isArray(l.items) || l.items.length === 0 || l.items.length > 1000) fail(`${where} 的 items 必須有 1–1000 項`);
  const norms = new Set();
  let sum = 0;
  l.items.forEach((it, j) => {
    const w = `${where}.items[${j}]`;
    if (!Array.isArray(it) || it.length !== 2 || typeof it[0] !== 'string' || !isInt(it[1])) fail(`${w} 必須是 ["營業項目", 攤數]`);
    const [label, n] = it;
    if (label !== label.trim() || chars(label) < 1 || chars(label) > 40 || /[\u0000-\u001f\u007f]/.test(label)) {
      fail(`${w} 的營業項目必須是 1–40 字、頭尾沒有空白、沒有控制字元`);
    }
    if (roughNorm(label) === '') fail(`${w} 的營業項目正規化後是空的`);
    if (norms.has(roughNorm(label))) fail(`${w} 的營業項目與同一份清單的另一項重複（正規化後）：${label}`);
    norms.add(roughNorm(label));
    if (!(n >= 1 && n <= 5000)) fail(`${w} 的攤數必須是 1–5000`);
    sum += n;
  });
  // admin_put_stall_lists 的規則（案例直接寫表，這裡照樣檢查，案例才像真的資料）
  if (l.kind === 'items' && l.total_stalls !== sum) fail(`${where}：逐攤清單的 total_stalls（${l.total_stalls}）要等於各項加總（${sum}）`);
  if (l.kind === 'categories' && l.total_stalls < sum) fail(`${where}：分類攤數的 total_stalls（${l.total_stalls}）比各項加總（${sum}）少`);
  // 兩邊都用「種類、完整、日期、總攤數、空攤數」認出結果用的是哪一份清單：同一場地不能有兩份一模一樣的
  const shape = [l.venue, l.kind, l.is_complete, l.as_of, l.total_stalls, l.vacant_stalls].join('|');
  if (venueListShapes.has(shape)) fail(`${where}：同一場地已有種類、完整、日期、攤數都相同的清單，結果分不出是哪一份`);
  venueListShapes.add(shape);
});

// ---- 查詢 ----
// 現在能報名的：暫停營業的不算
const canApply = (vk) => {
  const v = venues.get(vk);
  return v?.status === 'published' && ['open', 'always_open'].includes(v.expected?.recruitment_status);
};
const checkGroup = (g, where, limit) => {
  if (!isObj(g) || Object.keys(g).sort().join(',') !== 'recruiting,total,venues') fail(`${where} 必須剛好有 total、recruiting 與 venues`);
  if (!isInt(g.total) || g.total < 0 || !Array.isArray(g.venues)) fail(`${where} 的 total／venues 不正確`);
  if (g.venues.length !== Math.min(g.total, limit)) fail(`${where}：venues 應該有 min(total, ${limit}) = ${Math.min(g.total, limit)} 個`);
  const listed = g.venues.filter((row) => canApply(row?.[0])).length;
  if (!isInt(g.recruiting) || (g.venues.length === g.total ? g.recruiting !== listed : g.recruiting < listed || g.recruiting > g.total)) {
    fail(`${where} 的 recruiting（${g.recruiting}）和列出來的場地對不上（${listed} 個能報名）`);
  }
  const seen = new Set();
  g.venues.forEach((row, k) => {
    const w = `${where}.venues[${k}]`;
    if (!Array.isArray(row) || row.length !== 4) fail(`${w} 必須是 [場地代號, 清單代號, 符合攤數, 符合項目]`);
    const [vk, lk, matched, items] = row;
    const v = venues.get(vk);
    const l = lists.get(lk);
    if (!v) fail(`${w} 的場地代號不認得：${vk}`);
    if (!l || l.venue !== vk) fail(`${w} 的清單 ${lk} 不是場地 ${vk} 的`);
    if (seen.has(vk)) fail(`${w}：同一個場地出現兩次`);
    seen.add(vk);
    if (v.deleted || !['published', 'temporarily_closed'].includes(v.status)) fail(`${w}：「${vk}」不會出現在結果裡（草稿、已歇業、已刪除）`);
    if (!Array.isArray(items) || !items.every((it) => Array.isArray(it) && it.length === 2 && l.items.some(([a, b]) => a === it[0] && b === it[1]))) {
      fail(`${w} 的符合項目必須是清單 ${lk} 裡的 [原文, 攤數]`);
    }
    if (matched !== items.reduce((s, it) => s + it[1], 0)) fail(`${w} 的符合攤數要等於符合項目的攤數加總`);
  });
};

if (!Array.isArray(doc.queries) || doc.queries.length === 0) fail(`${FIXTURE} 缺少 queries 陣列`);
const queryNames = new Set();
let okQueries = 0;
doc.queries.forEach((q, i) => {
  const where = `${FIXTURE} queries[${i}]`;
  if (typeof q?.name !== 'string' || q.name.trim() === '') fail(`${where} 的 name 必須是非空字串`);
  if (queryNames.has(q.name)) fail(`${where} 名稱重複：${q.name}`);
  queryNames.add(q.name);
  if (!isObj(q.params)) fail(`${where} 的 params 必須是物件`);
  for (const k of Object.keys(q.params)) if (!PARAMS.has(k)) fail(`${where}.params：search_stall_items 沒有參數 ${k}`);
  const p = q.params;
  if (typeof p.p_query !== 'string' || chars(p.p_query) > 200) fail(`${where}.params.p_query 必須是 200 字以內的字串`);
  // App 送出前會去頭尾空白（parseStallQuery）：案例只放畫面真的送得出來的字
  if (p.p_query !== p.p_query.trim()) fail(`${where}.params.p_query 頭尾不能有空白（App 送出前會去掉）`);
  if (p.p_county_code !== undefined && typeof p.p_county_code !== 'string') fail(`${where}.params.p_county_code 必須是字串（全國就不要寫）`);
  if (p.p_limit !== undefined && !isInt(p.p_limit)) fail(`${where}.params.p_limit 必須是整數（用預設 30 就不要寫）`);
  const hasExpected = q.expected !== undefined;
  const hasError = q.error !== undefined;
  if (hasExpected === hasError) fail(`${where} 必須有 expected 或 error 其中一個`);
  if (hasError) {
    if (!ERRORS.has(q.error)) fail(`${where}.error 不是 search_stall_items 的錯誤訊息：${q.error}`);
    return;
  }
  okQueries += 1;
  if (p.p_county_code !== undefined && !counties.has(p.p_county_code)) fail(`${where}.params.p_county_code 不是真的縣市（要測錯誤請寫 error）`);
  const limit = p.p_limit ?? 30;
  if (limit < 1 || limit > 50) fail(`${where}.params.p_limit 必須是 1–50（要測錯誤請寫 error）`);
  const e = q.expected;
  if (!isObj(e) || Object.keys(e).sort().join(',') !== 'coverage,no_data,not_listed,sold,unknown') {
    fail(`${where}.expected 必須剛好有 sold、not_listed、unknown、no_data、coverage`);
  }
  for (const g of ['sold', 'not_listed', 'unknown']) checkGroup(e[g], `${where}.expected.${g}`, limit);
  for (const row of e.not_listed.venues.concat(e.unknown.venues)) {
    if (row[2] !== 0 || row[3].length !== 0) fail(`${where}：清冊上沒有寫到、看不出來的場地，符合攤數一定是 0、符合項目是空的（${row[0]}）`);
  }
  for (const row of e.sold.venues) if (row[2] < 1) fail(`${where}：有人賣的場地符合攤數至少 1（${row[0]}）`);
  if (!isInt(e.no_data) || e.no_data < 0) fail(`${where}.expected.no_data 必須是 ≥ 0 的整數`);
  if (!Array.isArray(e.coverage) || !e.coverage.every((c, k) => Array.isArray(c) && c.length === 2 && counties.has(c[0]) && isInt(c[1]) && c[1] > 0 && (k === 0 || c[0] > e.coverage[k - 1][0]))) {
    fail(`${where}.expected.coverage 必須是依縣市代碼排序的 [縣市代碼, 場地數]`);
  }
});
if (okQueries < 10) fail(`${FIXTURE} 成功的查詢只有 ${okQueries} 個（至少 10 個）`);

if (jsonText.includes(TAG)) fail(`${FIXTURE} 不可含 ${TAG}（SQL 的引號標記）`);
// 標記字串出現在 JSON 裡，下次產生時會找錯範圍、把 SQL 測試切壞
if (jsonText.includes(BEGIN) || jsonText.includes(END)) fail(`${FIXTURE} 不可含「${BEGIN}」或「${END}」`);
if (jsonText.includes('\u0000')) fail(`${FIXTURE} 不可含 U+0000（PostgreSQL 文字不接受）`);

const block = [
  BEGIN,
  `-- 由 scripts/db/gen-stall-cases.mjs 從 ${FIXTURE} 產生，勿手改（改 JSON 後執行 npm run db:gen-stall）`,
  'create temporary table stall_cases_doc on commit drop as',
  `select ${TAG}`,
  jsonText,
  `${TAG}::jsonb as doc;`,
  END,
].join('\n');

const targetPath = join(ROOT, TARGET);
const sql = readFileSync(targetPath, 'utf8');
const start = sql.indexOf(BEGIN);
const stop = sql.indexOf(END);
if (start < 0 || stop < start) fail(`${TARGET} 找不到「${BEGIN}」…「${END}」標記`);
const next = sql.slice(0, start) + block + sql.slice(stop + END.length);

const summary = `${doc.venues.length} 個場地、${doc.lists.length} 份清單、${doc.queries.length} 個查詢`;
if (process.argv.includes('--check')) {
  if (next !== sql) fail(`${TARGET} 與 ${FIXTURE} 不同步，請執行 npm run db:gen-stall`);
  console.log(`gen-stall-cases：${TARGET} 已同步（${summary}）`);
} else if (next === sql) {
  console.log(`gen-stall-cases：${TARGET} 已是最新（${summary}）`);
} else {
  writeFileSync(targetPath, next);
  console.log(`gen-stall-cases：已更新 ${TARGET}（${summary}）`);
}
