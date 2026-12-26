#!/usr/bin/env node
// gen-search-cases.mjs — 把前後端共用的「場地搜尋」案例嵌進 SQL 測試（APP_SPEC §3.4：Mock 必須與 SQL 相同）。
//
// 來源：src/lib/__tests__/fixtures/search_cases.json（jest 直接讀這份：src/lib/__tests__/searchShared.test.ts）
// 目標：supabase/tests/22_search_shared.sql 裡「-- >>> search_cases.json」到「-- <<< search_cases.json」之間
//       （只改這一段，其餘手寫的 SQL 測試不動）。JSON 原文放在 $cases$…$cases$ 裡，由 PostgreSQL 的 jsonb 解析，
//       兩邊讀到的是同一份文字。作法與 gen-find-cases.mjs 相同（為什麼「產生後提交」見 gen-normalize-cases.mjs）。
// 防止忘記重新產生：searchShared.test.ts 會比對 SQL 裡嵌的內容與 JSON 原文，不同就失敗。
//
// 這裡先檢查案例本身：DB 的 CHECK 與唯一索引（同一區不能同名、座標要在臺灣範圍內…）、查詢參數是 search_venues
// 的參數、expected 的順序合乎排序規則（營業中的在前 → rank → 縣市排序 → 名稱字數 → 名稱字碼順序 → id）。否則 SQL 測試會在
// 「建資料」那一步失敗，或看不出是案例寫錯還是查詢算錯。
//
// 用法：
//   node scripts/db/gen-search-cases.mjs          重新產生（npm run db:gen-search）
//   node scripts/db/gen-search-cases.mjs --check  只檢查是否需要重新產生（需要時結束碼 1）
// 只用 Node 標準函式庫。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = 'src/lib/__tests__/fixtures/search_cases.json';
const TARGET = 'supabase/tests/22_search_shared.sql';
const BEGIN = '-- >>> search_cases.json';
const END = '-- <<< search_cases.json';
const TAG = '$cases$';

// 與 DB enum 相同（20261130000005_venues.sql、民有市場 migration）
const KINDS = new Set([
  'public_market', 'private_market', 'night_market', 'shopping_district', 'fair_ground',
  'temple', 'tourist_spot', 'event_ground', 'other',
]);
// 營業時段類型（DB enum session_type）
const SESSION_TYPES = new Set([
  'morning_market', 'daytime_market', 'evening_market', 'night_market', 'weekend_fair', 'temple_fair', 'other',
]);
// merged 需要 merged_into_id，案例不用
const STATUS = new Set(['draft', 'published', 'temporarily_closed', 'permanently_closed']);
// 帶 include_closed 才會出現在結果裡的（search_venues 的 p_include_closed）
const CLOSED = new Set(['temporarily_closed', 'permanently_closed']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// 縣市排序（seed 01 的 counties.sort_order＝地圖資產的 sort）：檢查 expected 的順序用
const COUNTY_SORT = JSON.parse(readFileSync(join(ROOT, 'assets', 'maps', 'taiwan.json'), 'utf8')).counties.reduce(
  (m, c) => m.set(c.code, c.sort),
  new Map(),
);

const fail = (msg) => {
  console.error(`gen-search-cases：${msg}`);
  process.exit(1);
};

const chars = (s) => [...s].length;
// 依 Unicode 字碼比較（與 src/lib/stallSearch.ts compareCodePoints、PostgreSQL 的 C collation 相同）
const cmpCodePoints = (a, b) => {
  const x = [...a].map((c) => c.codePointAt(0));
  const y = [...b].map((c) => c.codePointAt(0));
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return x.length - y.length;
};

const jsonText = readFileSync(join(ROOT, FIXTURE), 'utf8').replace(/\r\n/g, '\n').trim();
let doc;
try {
  doc = JSON.parse(jsonText);
} catch (e) {
  fail(`${FIXTURE} 不是合法 JSON：${e.message}`);
}

if (!Array.isArray(doc?.venues) || doc.venues.length === 0) fail(`${FIXTURE} 缺少 venues 陣列`);
const keys = new Map();
const ids = new Set();
const districtNames = new Set();
doc.venues.forEach((v, i) => {
  const where = `${FIXTURE} venues[${i}]`;
  const allowed = new Set([
    'key', 'id', 'name', 'aliases', 'venue_kind', 'session_types', 'address', 'district_code', 'lng', 'lat', 'status',
  ]);
  for (const k of Object.keys(v ?? {})) if (!allowed.has(k)) fail(`${where}：不認得的欄位 ${k}`);
  if (typeof v?.key !== 'string' || v.key.trim() === '') fail(`${where} 的 key 必須是非空字串`);
  if (keys.has(v.key)) fail(`${where} 的 key 重複：${v.key}`);
  keys.set(v.key, v);
  if (typeof v.id !== 'string' || !UUID_RE.test(v.id)) fail(`${where} 的 id 必須是小寫 uuid`);
  if (ids.has(v.id)) fail(`${where} 的 id 重複`);
  ids.add(v.id);
  if (typeof v.name !== 'string' || v.name.trim() !== v.name || chars(v.name) < 1 || chars(v.name) > 100) {
    fail(`${where} 的 name 必須是 1–100 字、前後沒有空白`);
  }
  if (!Array.isArray(v.aliases) || !v.aliases.every((a) => typeof a === 'string' && a.trim() !== '' && chars(a) <= 100)) {
    fail(`${where} 的 aliases 必須是非空字串的陣列`);
  }
  if (!KINDS.has(v.venue_kind)) fail(`${where} 的 venue_kind 不在 DB enum 內：${v.venue_kind}`);
  // 沒寫＝還沒有營業時間資料；空陣列和沒寫一樣，不准兩種寫法
  if (v.session_types !== undefined) {
    const st = v.session_types;
    if (!Array.isArray(st) || st.length === 0 || new Set(st).size !== st.length || !st.every((t) => SESSION_TYPES.has(t))) {
      fail(`${where} 的 session_types 必須是不重複的時段類型（DB enum session_type）；沒有營業時間資料就不要寫`);
    }
  }
  if (v.address !== null && (typeof v.address !== 'string' || v.address.trim() === '')) fail(`${where} 的 address 必須是 null 或非空字串`);
  if (typeof v.district_code !== 'string' || !/^\d{8}$/.test(v.district_code)) fail(`${where} 的 district_code 必須是 8 碼`);
  if (!COUNTY_SORT.has(v.district_code.slice(0, 5))) fail(`${where} 的 district_code 不在任何縣市裡`);
  // DB 唯一索引 venues_district_name_uidx：同一區不能同名（已刪除、已合併除外）
  const dn = `${v.district_code}|${v.name}`;
  if (districtNames.has(dn)) fail(`${where}：同一區（${v.district_code}）已有同名場地「${v.name}」`);
  districtNames.add(dn);
  // DB CHECK venues_location_taiwan_chk
  if (!(typeof v.lng === 'number' && v.lng >= 118 && v.lng <= 122.5 && typeof v.lat === 'number' && v.lat >= 21.5 && v.lat <= 26.5)) {
    fail(`${where} 的座標必須在臺灣範圍內（經度 118–122.5、緯度 21.5–26.5）`);
  }
  if (!STATUS.has(v.status)) fail(`${where} 的 status 不正確`);
});

if (!Array.isArray(doc.queries) || doc.queries.length === 0) fail(`${FIXTURE} 缺少 queries 陣列`);
const queryIds = new Set();
doc.queries.forEach((q, i) => {
  const where = `${FIXTURE} queries[${i}]（${q?.q}）`;
  const allowed = new Set(['q', 'county', 'limit', 'include_closed', 'note', 'expected']);
  for (const k of Object.keys(q ?? {})) if (!allowed.has(k)) fail(`${where}：不認得的欄位 ${k}`);
  // App 送出前去掉前後空白、截到 100 字（clampSearchQuery）；超過 100 字 DB 會擋，兩邊不會一樣
  if (typeof q?.q !== 'string' || q.q.trim() !== q.q || chars(q.q) < 1 || chars(q.q) > 100) {
    fail(`${where} 的 q 必須是 1–100 字、前後沒有空白`);
  }
  if (q.county !== undefined && !COUNTY_SORT.has(q.county)) fail(`${where} 的 county 必須是縣市代碼`);
  if (q.limit !== undefined && !(Number.isInteger(q.limit) && q.limit >= 1 && q.limit <= 50)) fail(`${where} 的 limit 必須是 1–50`);
  // 沒寫＝不列暫停營業、已歇業的；false 和沒寫一樣，不准兩種寫法
  if (q.include_closed !== undefined && q.include_closed !== true) fail(`${where} 的 include_closed 只能是 true；不要就不寫`);
  if (typeof q.note !== 'string' || q.note.trim() === '') fail(`${where} 要寫 note（這個案例在防什麼）`);
  const id = `${q.q}|${q.county ?? ''}|${q.limit ?? ''}|${q.include_closed ?? ''}`;
  if (queryIds.has(id)) fail(`${where}：同樣的查詢重複`);
  queryIds.add(id);
  if (!Array.isArray(q.expected)) fail(`${where} 的 expected 必須是 [代號, rank] 的陣列`);
  if (q.expected.length > (q.limit ?? 20)) fail(`${where}：expected 比筆數上限還多`);
  const seen = new Set();
  let prev = null;
  for (const e of q.expected) {
    if (!Array.isArray(e) || e.length !== 2) fail(`${where}.expected 的每一項必須是 [代號, rank]`);
    const [k, rank] = e;
    const v = keys.get(k);
    if (!v) fail(`${where}.expected 有不認得的代號：${k}`);
    if (v.status !== 'published' && !(q.include_closed && CLOSED.has(v.status))) {
      fail(`${where}.expected 的「${k}」是 ${v.status}，不可能出現在結果裡（暫停營業、已歇業的要寫 include_closed）`);
    }
    if (q.county !== undefined && v.district_code.slice(0, 5) !== q.county) fail(`${where}.expected 的「${k}」不在 ${q.county}`);
    if (seen.has(k)) fail(`${where}.expected 重複：${k}`);
    seen.add(k);
    if (!(Number.isInteger(rank) && rank >= 1 && rank <= 5)) fail(`${where}.expected 的 rank 必須是 1–5（DB 的寫法）`);
    const closed = CLOSED.has(v.status) ? 1 : 0;
    const cur = { k, closed, rank, sort: COUNTY_SORT.get(v.district_code.slice(0, 5)), len: chars(v.name), name: v.name, id: v.id };
    if (prev) {
      const order = [cur.closed - prev.closed, cur.rank - prev.rank, cur.sort - prev.sort, cur.len - prev.len];
      const first = order.find((d) => d !== 0);
      if (first !== undefined && first < 0) {
        fail(`${where}.expected 的順序不對：「${prev.k}」應該在「${k}」後面（營業中的在前 → rank → 縣市排序 → 名稱字數）`);
      }
      // 同 rank、同縣市、同字數：名稱依字碼順序（DB 的 collate "C"、前端的 compareCodePoints），同名依 id
      if (first === undefined && (cmpCodePoints(cur.name, prev.name) || (cur.id < prev.id ? -1 : 1)) < 0) {
        fail(`${where}.expected：「${prev.k}」與「${k}」同 rank、同縣市、同字數，要依名稱字碼順序（同名依 id）排`);
      }
    }
    prev = cur;
  }
});

// 路名數字換寫法（public.road_number_forms／roadNumberForms）：輸入是正規化過的字，第一個輸出是原本的字、不重複、最多 5 種
if (!Array.isArray(doc.number_forms) || doc.number_forms.length === 0) fail(`${FIXTURE} 缺少 number_forms 陣列`);
const formTexts = new Set();
doc.number_forms.forEach((f, i) => {
  const where = `${FIXTURE} number_forms[${i}]（${f?.text}）`;
  const allowed = new Set(['text', 'forms', 'note']);
  for (const k of Object.keys(f ?? {})) if (!allowed.has(k)) fail(`${where}：不認得的欄位 ${k}`);
  if (typeof f?.text !== 'string' || f.text === '' || /[\s臺０-９]/.test(f.text)) fail(`${where} 的 text 必須是正規化過的非空字串`);
  if (formTexts.has(f.text)) fail(`${where}：同樣的 text 重複`);
  formTexts.add(f.text);
  if (typeof f.note !== 'string' || f.note.trim() === '') fail(`${where} 要寫 note（這個案例在防什麼）`);
  if (!Array.isArray(f.forms) || f.forms[0] !== f.text || f.forms.length > 5 || new Set(f.forms).size !== f.forms.length) {
    fail(`${where} 的 forms 第一個必須是 text 本身、不重複、最多 5 種`);
  }
});

if (jsonText.includes(TAG)) fail(`${FIXTURE} 不可含 ${TAG}（SQL 的引號標記）`);
// 標記字串出現在 JSON 裡，下次產生時會找錯範圍、把 SQL 測試切壞
if (jsonText.includes(BEGIN) || jsonText.includes(END)) fail(`${FIXTURE} 不可含「${BEGIN}」或「${END}」`);
if (jsonText.includes('\u0000')) fail(`${FIXTURE} 不可含 U+0000（PostgreSQL 文字不接受）`);

const block = [
  BEGIN,
  `-- 由 scripts/db/gen-search-cases.mjs 從 ${FIXTURE} 產生，勿手改（改 JSON 後執行 npm run db:gen-search）`,
  'create temporary table search_cases_doc on commit drop as',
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

const summary = `${doc.venues.length} 個場地、${doc.queries.length} 個查詢、${doc.number_forms.length} 個數字寫法`;
if (process.argv.includes('--check')) {
  if (next !== sql) fail(`${TARGET} 與 ${FIXTURE} 不同步，請執行 npm run db:gen-search`);
  console.log(`gen-search-cases：${TARGET} 已同步（${summary}）`);
} else if (next === sql) {
  console.log(`gen-search-cases：${TARGET} 已是最新（${summary}）`);
} else {
  writeFileSync(targetPath, next);
  console.log(`gen-search-cases：已更新 ${TARGET}（${summary}）`);
}
