#!/usr/bin/env node
// gen-find-cases.mjs — 把前後端共用的「找攤位」查詢案例嵌進 SQL 測試（APP_SPEC §3.4：Mock 必須與 SQL 相同）。
//
// 來源：src/lib/__tests__/fixtures/find_cases.json（jest 直接讀這份：src/lib/__tests__/findShared.test.ts）
// 目標：supabase/tests/69_find_shared.sql 裡「-- >>> find_cases.json」到「-- <<< find_cases.json」之間
//       （只改這一段，其餘手寫的 SQL 測試不動）。JSON 原文放在 $cases$…$cases$ 裡，由 PostgreSQL 的 jsonb 解析，
//       兩邊讀到的是同一份文字。作法與 gen-fee-cases.mjs 相同（為什麼「產生後提交」見 gen-normalize-cases.mjs）。
// 防止忘記重新產生：findShared.test.ts 會比對 SQL 裡嵌的內容與 JSON 原文，不同就失敗。
//
// 這裡先檢查案例本身：DB 的 CHECK 與唯一索引（同一區不能同名、座標要在臺灣範圍內…）、日期不能落在「今天」附近
// （SQL 的今天是真的今天，案例只用 2020-01-01 以前或 2099-01-01 以後）、查詢參數是 find_venues 的參數。
// 否則 SQL 測試會在「建資料」那一步失敗，或結果隨執行日期改變，看不出是案例寫錯還是查詢算錯。
//
// 用法：
//   node scripts/db/gen-find-cases.mjs          重新產生（npm run db:gen-find）
//   node scripts/db/gen-find-cases.mjs --check  只檢查是否需要重新產生（需要時結束碼 1）
// 只用 Node 標準函式庫。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = 'src/lib/__tests__/fixtures/find_cases.json';
const TARGET = 'supabase/tests/69_find_shared.sql';
const BEGIN = '-- >>> find_cases.json';
const END = '-- <<< find_cases.json';
const TAG = '$cases$';
// SQL 測試用一頁 find_venues（最多 50 筆）讀回全部場地
const MAX_VENUES = 50;

// 與 DB enum 相同（20261130000005_venues.sql、20261130000006_fees_recruitments.sql）
const LEGAL = new Set([
  'public_market', 'vendor_zone', 'licensed_night_market', 'private_land', 'private_market', 'event_permit', 'unknown',
]);
// merged 需要 merged_into_id，案例不用
const STATUS = new Set(['draft', 'published', 'temporarily_closed', 'permanently_closed']);
const SESSION_TYPES = [
  'morning_market', 'evening_market', 'night_market', 'weekend_fair', 'temple_fair', 'daytime_market', 'other',
];
const RECRUITMENT = new Set(['not_announced', 'open', 'closed', 'full', 'always_open']);
const COMPONENTS = new Set([
  'rent', 'management', 'cleaning', 'electricity', 'water',
  'association_dues', 'application', 'lottery', 'deposit', 'commission',
]);
const UNITS = new Set([
  'per_operating_day', 'per_calendar_day', 'per_week', 'per_month', 'per_quarter',
  'per_year', 'per_event', 'per_kwh', 'per_lamp', 'one_time',
]);
const GOODS_SCOPES = new Set(['any', 'food', 'non_food', 'drink', 'other']);
// find_venues 的參數與型別
const PARAMS = {
  p_lng: 'number', p_lat: 'number', p_radius_km: 'number', p_weekday: 'weekday',
  p_session_types: 'session_types', p_max_daily_fee: 'int', p_goods: 'codes', p_recruiting_only: 'boolean',
  p_county_code: 'county', p_district_code: 'district', p_include_unknown_legal: 'boolean',
  p_limit: 'limit', p_offset: 'offset', p_by_area: 'boolean',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const CODE_RE = /^[a-z][a-z0-9_]*$/;
// 「今天」附近不能用：SQL 的今天是執行當天（taipei_today()／now()），jest 用固定時間，兩邊要得到同樣的結果
const SAFE_PAST = '2020-01-01';
const SAFE_FUTURE = '2099-01-01';

const fail = (msg) => {
  console.error(`gen-find-cases：${msg}`);
  process.exit(1);
};

const isInt = (v) => Number.isInteger(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const decimals = (n) => (String(n).split('.')[1] ?? '').length;

function checkDay(value, where) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) fail(`${where} 必須是 YYYY-MM-DD`);
  if (value > SAFE_PAST && value < SAFE_FUTURE) fail(`${where} 必須是 ${SAFE_PAST} 以前或 ${SAFE_FUTURE} 以後（結果不能隨執行日期改變）`);
}

function checkRange(obj, fromKey, untilKey, where) {
  if (obj[fromKey] !== undefined) checkDay(obj[fromKey], `${where}.${fromKey}`);
  if (obj[untilKey] !== undefined) checkDay(obj[untilKey], `${where}.${untilKey}`);
  if (obj[fromKey] && obj[untilKey] && obj[fromKey] >= obj[untilKey]) fail(`${where} 的期間是空的`);
}

function checkRecurrence(r, where) {
  if (!isObj(r)) fail(`${where} 必須是物件`);
  const days = (arr, hi, allowEmpty) =>
    Array.isArray(arr) && (allowEmpty || arr.length > 0) && arr.every((d) => isInt(d) && d >= 1 && d <= hi) && new Set(arr).size === arr.length;
  const keys = Object.keys(r).sort().join(',');
  if (r.kind === 'weekly') {
    if (keys !== 'byday,kind' || !days(r.byday, 7, false)) fail(`${where}：weekly 只能有 byday（1–7，不重複）`);
  } else if (r.kind === 'daily') {
    if (keys !== 'kind' && (keys !== 'except_byday,kind' || !days(r.except_byday, 7, true) || r.except_byday.length >= 7)) {
      fail(`${where}：daily 只能有 except_byday（1–7，不重複，少於 7 天）`);
    }
  } else if (r.kind === 'lunar_monthly') {
    if (keys !== 'days,kind' || !days(r.days, 30, false)) fail(`${where}：lunar_monthly 只能有 days（1–30）`);
  } else if (r.kind === 'irregular') {
    if (keys !== 'kind,note' || typeof r.note !== 'string' || r.note.trim() === '') fail(`${where}：irregular 只能有非空的 note`);
  } else if (r.kind === 'unknown') {
    if (keys !== 'kind') fail(`${where}：unknown（營業日未提供）不能有其他欄位`);
  } else {
    fail(`${where} 的 kind 不正確：${r.kind}`);
  }
}

function checkComponent(x, where) {
  if (!COMPONENTS.has(x?.component)) fail(`${where} 的 component 不在 DB enum 內：${x?.component}`);
  if (x.unit !== undefined && !UNITS.has(x.unit)) fail(`${where} 的 unit 不在 DB enum 內：${x.unit}`);
  for (const k of ['amount_min', 'amount_max']) {
    if (x[k] !== undefined && !(isInt(x[k]) && x[k] >= 0)) fail(`${where} 的 ${k} 必須是 ≥ 0 的整數（新台幣元）`);
  }
  const allowed = new Set(['component', 'amount_min', 'amount_max', 'unit']);
  for (const k of Object.keys(x)) if (!allowed.has(k)) fail(`${where}：這裡的攤位費只用金額型（${k} 請寫在 fee_cases.json）`);
  if (x.amount_min === undefined || x.unit === undefined) fail(`${where}：要有 amount_min 與 unit`);
  if (x.amount_max !== undefined && x.amount_max < x.amount_min) fail(`${where}：amount_max < amount_min`);
}

function checkExpected(e, where) {
  if (!isObj(e)) fail(`${where} 缺少 expected`);
  const keys = Object.keys(e).sort().join(',');
  if (keys !== 'daily_fee_max,daily_fee_min,fee_goods_limited,has_fee_plan,recruitment_last_day,recruitment_status,session_types,weekdays') {
    fail(
      `${where} 必須剛好有 session_types、weekdays、recruitment_status、recruitment_last_day、daily_fee_min、daily_fee_max、has_fee_plan、fee_goods_limited`,
    );
  }
  if (!Array.isArray(e.session_types) || !e.session_types.every((t) => SESSION_TYPES.includes(t))) fail(`${where}.session_types 不正確`);
  const order = e.session_types.map((t) => SESSION_TYPES.indexOf(t));
  if (order.some((v, i) => i > 0 && v <= order[i - 1])) fail(`${where}.session_types 要依 DB enum 順序且不重複`);
  if (!Array.isArray(e.weekdays) || !e.weekdays.every((d, i) => isInt(d) && d >= 1 && d <= 7 && (i === 0 || d > e.weekdays[i - 1]))) {
    fail(`${where}.weekdays 必須是由小到大、不重複的 1–7`);
  }
  if (e.recruitment_status !== null && !RECRUITMENT.has(e.recruitment_status)) fail(`${where}.recruitment_status 不正確`);
  if (e.recruitment_last_day !== null) {
    checkDay(e.recruitment_last_day, `${where}.recruitment_last_day`);
    if (e.recruitment_status !== 'open') fail(`${where}：不是招商中，recruitment_last_day 不可能有日期`);
  }
  const fee = [e.daily_fee_min, e.daily_fee_max];
  if (!fee.every((v) => v === null || isInt(v)) || (fee[0] === null) !== (fee[1] === null) || (fee[0] !== null && fee[0] > fee[1])) {
    fail(`${where} 的 daily_fee_min／max 必須同時為 null 或 min ≤ max 的整數`);
  }
  if (typeof e.has_fee_plan !== 'boolean') fail(`${where}.has_fee_plan 必須是布林`);
  if (fee[0] !== null && !e.has_fee_plan) fail(`${where}：算得出攤位費，has_fee_plan 不可能是 false`);
  if (typeof e.fee_goods_limited !== 'boolean') fail(`${where}.fee_goods_limited 必須是布林`);
  if (e.fee_goods_limited && !e.has_fee_plan) fail(`${where}：沒有攤位費方案，fee_goods_limited 不可能是 true`);
}

function checkParam(name, value, where) {
  const kind = PARAMS[name];
  if (!kind) fail(`${where}：find_venues 沒有參數 ${name}`);
  const ok = {
    number: () => typeof value === 'number' && Number.isFinite(value),
    weekday: () => isInt(value) && value >= 1 && value <= 7,
    // App 依 DB enum 順序送出、不重複（normalizeFindFilters）；這裡照同樣寫法，jest 才能比對「App 送的就是這一組」
    session_types: () =>
      Array.isArray(value) && value.length > 0 && value.every((t, i) => SESSION_TYPES.includes(t) && (i === 0 || SESSION_TYPES.indexOf(t) > SESSION_TYPES.indexOf(value[i - 1]))),
    int: () => isInt(value) && value >= 0,
    // App 送出前排序、去重（normalizeFindFilters）
    codes: () => Array.isArray(value) && value.length > 0 && value.every((c, i) => CODE_RE.test(c) && (i === 0 || c > value[i - 1])),
    boolean: () => typeof value === 'boolean',
    county: () => typeof value === 'string' && /^\d{5}$/.test(value),
    district: () => typeof value === 'string' && /^\d{8}$/.test(value),
    limit: () => isInt(value) && value >= 1 && value <= 50,
    offset: () => isInt(value) && value >= 0,
  }[kind]();
  if (!ok) fail(`${where}.${name} 的值不正確（${JSON.stringify(value)}；只放畫面真的送得出來的值）`);
}

const jsonText = readFileSync(join(ROOT, FIXTURE), 'utf8').replace(/\r\n/g, '\n').trim();
let doc;
try {
  doc = JSON.parse(jsonText);
} catch (e) {
  fail(`${FIXTURE} 不是合法 JSON：${e.message}`);
}

const origin = doc?.origin;
if (!isObj(origin) || typeof origin.lng !== 'number' || typeof origin.lat !== 'number' || decimals(origin.lng) > 3 || decimals(origin.lat) > 3) {
  fail(`${FIXTURE} 的 origin 必須是 { lng, lat }，小數最多 3 位（App 送出前會四捨五入到 3 位）`);
}
if (!Array.isArray(doc.venues) || doc.venues.length === 0) fail(`${FIXTURE} 缺少 venues 陣列`);
if (doc.venues.length > MAX_VENUES) fail(`${FIXTURE} 最多 ${MAX_VENUES} 個場地（SQL 測試用一頁 find_venues 讀回）`);

const keys = new Map();
const ids = new Set();
const districtNames = new Set();
doc.venues.forEach((v, i) => {
  const where = `${FIXTURE} venues[${i}]`;
  if (typeof v?.key !== 'string' || v.key.trim() === '') fail(`${where} 的 key 必須是非空字串`);
  if (keys.has(v.key)) fail(`${where} 的 key 重複：${v.key}`);
  keys.set(v.key, v);
  if (typeof v.id !== 'string' || !UUID_RE.test(v.id)) fail(`${where} 的 id 必須是小寫 uuid`);
  if (ids.has(v.id)) fail(`${where} 的 id 重複`);
  ids.add(v.id);
  if (typeof v.name !== 'string' || v.name.trim().length === 0 || [...v.name.trim()].length > 100) fail(`${where} 的 name 必須是 1–100 字`);
  if (typeof v.district_code !== 'string' || !/^\d{8}$/.test(v.district_code)) fail(`${where} 的 district_code 必須是 8 碼`);
  // DB 唯一索引 venues_district_name_uidx：同一區不能同名（已刪除、已合併除外）
  const dn = `${v.district_code}|${v.name}`;
  if (districtNames.has(dn)) fail(`${where}：同一區（${v.district_code}）已有同名場地「${v.name}」`);
  districtNames.add(dn);
  // DB CHECK venues_location_taiwan_chk
  if (!(typeof v.lng === 'number' && v.lng >= 118 && v.lng <= 122.5 && typeof v.lat === 'number' && v.lat >= 21.5 && v.lat <= 26.5)) {
    fail(`${where} 的座標必須在臺灣範圍內（經度 118–122.5、緯度 21.5–26.5）`);
  }
  if (!(isInt(v.approx_m) && v.approx_m >= 0)) fail(`${where} 的 approx_m 必須是 ≥ 0 的整數（到 origin 的公尺數）`);
  if (!LEGAL.has(v.legal_basis)) fail(`${where} 的 legal_basis 不正確`);
  if (!STATUS.has(v.status)) fail(`${where} 的 status 不正確`);
  if (!Array.isArray(v.sessions)) fail(`${where} 的 sessions 必須是陣列`);
  v.sessions.forEach((s, j) => {
    if (!SESSION_TYPES.includes(s?.session_type)) fail(`${where}.sessions[${j}] 的 session_type 不正確`);
    checkRecurrence(s.recurrence, `${where}.sessions[${j}].recurrence`);
    checkRange(s, 'valid_from', 'valid_until', `${where}.sessions[${j}]`);
  });
  if (!Array.isArray(v.plans)) fail(`${where} 的 plans 必須是陣列`);
  v.plans.forEach((p, j) => {
    checkRange(p, 'valid_from', 'valid_until', `${where}.plans[${j}]`);
    // 沒寫＝不限品項（DB 的預設值）；寫錯字的話 SQL 會在建資料時才失敗，看不出是案例寫錯
    if (p.goods_scope !== undefined && !GOODS_SCOPES.has(p.goods_scope)) fail(`${where}.plans[${j}] 的 goods_scope 不在 DB enum 內：${p.goods_scope}`);
    if (!Array.isArray(p.components) || p.components.length === 0) fail(`${where}.plans[${j}] 至少要有一個 components`);
    p.components.forEach((x, k) => checkComponent(x, `${where}.plans[${j}].components[${k}]`));
  });
  if (!Array.isArray(v.goods) || !v.goods.every((c) => typeof c === 'string' && CODE_RE.test(c)) || new Set(v.goods).size !== v.goods.length) {
    fail(`${where} 的 goods 必須是不重複的分類代碼`);
  }
  if (!Array.isArray(v.recruitments)) fail(`${where} 的 recruitments 必須是陣列`);
  v.recruitments.forEach((r, j) => {
    const rw = `${where}.recruitments[${j}]`;
    if (!RECRUITMENT.has(r?.status)) fail(`${rw} 的 status 不正確`);
    checkRange(r, 'apply_from', 'apply_until', rw);
    if (r.deadline_at !== undefined) {
      if (typeof r.deadline_at !== 'string' || !INSTANT_RE.test(r.deadline_at)) fail(`${rw}.deadline_at 必須是 YYYY-MM-DDTHH:MM:SSZ`);
      checkDay(r.deadline_at.slice(0, 10), `${rw}.deadline_at`);
    }
  });
  // 只有會出現在結果裡的場地（已發佈）才寫 expected；其他場地寫了也驗不到，容易誤以為有測
  if (v.status === 'published') checkExpected(v.expected, `${where}.expected`);
  else if (v.expected !== undefined) fail(`${where}：未發佈的場地不會出現在結果裡，不要寫 expected`);
});

if (!Array.isArray(doc.queries) || doc.queries.length === 0) fail(`${FIXTURE} 缺少 queries 陣列`);
const queryNames = new Set();
doc.queries.forEach((q, i) => {
  const where = `${FIXTURE} queries[${i}]`;
  if (typeof q?.name !== 'string' || q.name.trim() === '') fail(`${where} 的 name 必須是非空字串`);
  if (queryNames.has(q.name)) fail(`${where} 名稱重複：${q.name}`);
  queryNames.add(q.name);
  if (!isObj(q.params)) fail(`${where} 的 params 必須是物件`);
  for (const [k, val] of Object.entries(q.params)) checkParam(k, val, `${where}.params`);
  const p = q.params;
  if ((p.p_lng === undefined) !== (p.p_lat === undefined)) fail(`${where}：p_lng 與 p_lat 要一起給`);
  // approx_m 是到 origin 的距離，有座標的查詢都用 origin
  if (p.p_lng !== undefined && (p.p_lng !== origin.lng || p.p_lat !== origin.lat)) fail(`${where}：座標必須是 origin`);
  if (p.p_radius_km !== undefined && p.p_lng === undefined) fail(`${where}：半徑要搭配座標（App 沒有座標時不送半徑）`);
  if (p.p_radius_km !== undefined && !(p.p_radius_km > 0)) fail(`${where}：半徑必須大於 0`);
  if (!Array.isArray(q.expected)) fail(`${where} 的 expected 必須是代號陣列`);
  const seen = new Set();
  for (const k of q.expected) {
    const v = keys.get(k);
    if (!v) fail(`${where}.expected 有不認得的代號：${k}`);
    if (v.status !== 'published') fail(`${where}.expected 的「${k}」沒有發佈，不可能出現在結果裡`);
    if (seen.has(k)) fail(`${where}.expected 重複：${k}`);
    seen.add(k);
  }
  const limit = p.p_limit ?? 20;
  if (q.expected.length > limit) fail(`${where}：expected 比每頁筆數（${limit}）還多`);
  if (p.p_radius_km !== undefined) {
    // 半徑邊界：兩邊的距離算法最多差約 0.4%，離邊界太近的場地結果會不一定
    const r = p.p_radius_km * 1000;
    for (const v of doc.venues) {
      if (Math.abs(v.approx_m - Math.min(r, 300000)) < Math.min(r, 300000) * 0.05) fail(`${where}：「${v.key}」離半徑邊界不到 5%`);
    }
  }
});

if (jsonText.includes(TAG)) fail(`${FIXTURE} 不可含 ${TAG}（SQL 的引號標記）`);
// 標記字串出現在 JSON 裡，下次產生時會找錯範圍、把 SQL 測試切壞
if (jsonText.includes(BEGIN) || jsonText.includes(END)) fail(`${FIXTURE} 不可含「${BEGIN}」或「${END}」`);
if (jsonText.includes('\u0000')) fail(`${FIXTURE} 不可含 U+0000（PostgreSQL 文字不接受）`);

const block = [
  BEGIN,
  `-- 由 scripts/db/gen-find-cases.mjs 從 ${FIXTURE} 產生，勿手改（改 JSON 後執行 npm run db:gen-find）`,
  'create temporary table find_cases_doc on commit drop as',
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

const summary = `${doc.venues.length} 個場地、${doc.queries.length} 個查詢`;
if (process.argv.includes('--check')) {
  if (next !== sql) fail(`${TARGET} 與 ${FIXTURE} 不同步，請執行 npm run db:gen-find`);
  console.log(`gen-find-cases：${TARGET} 已同步（${summary}）`);
} else if (next === sql) {
  console.log(`gen-find-cases：${TARGET} 已是最新（${summary}）`);
} else {
  writeFileSync(targetPath, next);
  console.log(`gen-find-cases：已更新 ${TARGET}（${summary}）`);
}
