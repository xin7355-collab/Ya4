#!/usr/bin/env node
// gen-fee-cases.mjs — 把前後端共用的攤位費估算案例嵌進 SQL 測試（對抗式審查 ADV-03 防漂移）。
//
// 來源：src/lib/__tests__/fixtures/fee_cases.json（jest 直接讀這份：src/lib/__tests__/feeShared.test.ts）
// 目標：supabase/tests/65_fee_shared.sql 裡「-- >>> fee_cases.json」到「-- <<< fee_cases.json」之間
//       （只改這一段，其餘手寫的 SQL 測試不動）。JSON 原文放在 $cases$…$cases$ 裡，由 PostgreSQL 的 jsonb 解析，
//       兩邊讀到的是同一份文字，不需要另外轉成 SQL 字串。
//
// 作法與 gen-normalize-cases.mjs 相同（為什麼「產生後提交」而不是測試時讀檔，見該檔說明）。
// 防止忘記重新產生：feeShared.test.ts 會比對 SQL 裡嵌的內容與 JSON 原文，不同就失敗。
//
// 這裡也先檢查案例本身合不合 DB 的 CHECK（金額與百分比擇一、金額要有單位…），
// 否則 SQL 測試會在「建資料」那一步失敗，看不出是案例寫錯還是函式算錯。
//
// 用法：
//   node scripts/db/gen-fee-cases.mjs          重新產生（npm run db:gen-fee）
//   node scripts/db/gen-fee-cases.mjs --check  只檢查是否需要重新產生（需要時結束碼 1）
// 只用 Node 標準函式庫。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = 'src/lib/__tests__/fixtures/fee_cases.json';
const TARGET = 'supabase/tests/65_fee_shared.sql';
const BEGIN = '-- >>> fee_cases.json';
const END = '-- <<< fee_cases.json';
const TAG = '$cases$';
// SQL 測試把所有案例放在同一個行政區，用一頁 find_venues 讀回來；find_venues 一頁最多 50 筆
const MAX_CASES = 50;

// 與 DB enum 相同（20261130000006_fees_recruitments.sql）
const COMPONENTS = new Set([
  'rent', 'management', 'cleaning', 'electricity', 'water',
  'association_dues', 'application', 'lottery', 'deposit', 'commission',
]);
const UNITS = new Set([
  'per_operating_day', 'per_calendar_day', 'per_week', 'per_month', 'per_quarter',
  'per_year', 'per_event', 'per_kwh', 'per_lamp', 'one_time',
]);
const RECURRENCE_KINDS = new Set(['weekly', 'daily', 'lunar_monthly', 'irregular', 'unknown']);
const BLOCKED = new Set(['rent_not_convertible', 'no_recurring_fee', 'operating_days_unknown']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const fail = (msg) => {
  console.error(`gen-fee-cases：${msg}`);
  process.exit(1);
};

const isInt = (v) => Number.isInteger(v);
const isIntOrNull = (v) => v === null || isInt(v);

function checkValidity(obj, where) {
  for (const k of ['valid_from', 'valid_until']) {
    if (obj[k] !== undefined && (typeof obj[k] !== 'string' || !DATE_RE.test(obj[k]))) {
      fail(`${where} 的 ${k} 必須是 YYYY-MM-DD`);
    }
  }
  if (obj.valid_from && obj.valid_until && obj.valid_from >= obj.valid_until) {
    fail(`${where} 的有效期間是空的（valid_from 必須早於 valid_until）`);
  }
}

function checkEstimate(e, where, withBlocked) {
  if (!e || typeof e !== 'object') fail(`${where} 缺少 expected`);
  if (!isIntOrNull(e.daily_min) || !isIntOrNull(e.daily_max)) fail(`${where} 的 daily_min／daily_max 必須是整數或 null`);
  if ((e.daily_min === null) !== (e.daily_max === null)) fail(`${where} 的 daily_min 與 daily_max 必須同時為 null`);
  if (e.daily_min !== null && e.daily_min > e.daily_max) fail(`${where} 的 daily_min 大於 daily_max`);
  if (typeof e.has_commission !== 'boolean') fail(`${where} 的 has_commission 必須是 true／false`);
  if (withBlocked) {
    if (e.blocked !== null && !BLOCKED.has(e.blocked)) fail(`${where} 的 blocked 必須是 null 或 ${[...BLOCKED].join('／')}`);
    if ((e.blocked === null) !== (e.daily_min !== null)) fail(`${where}：有估算時 blocked 必須是 null，沒有估算時必須寫原因`);
    // 租金無法換算時，畫面與 DB 都會顯示說明文字，兩邊必須一字不差，所以案例要寫出期望的 reason
    if (e.blocked === 'rent_not_convertible') {
      if (typeof e.reason !== 'string' || !/^租金.+無法換算每營業日$/.test(e.reason)) {
        fail(`${where}：blocked = rent_not_convertible 時 reason 必須是「租金…無法換算每營業日」`);
      }
    } else if (e.reason !== undefined) {
      fail(`${where}：只有 blocked = rent_not_convertible 才寫 reason`);
    }
  }
}

function checkComponent(x, where) {
  if (!COMPONENTS.has(x?.component)) fail(`${where} 的 component 不在 DB enum 內：${x?.component}`);
  if (x.unit !== undefined && !UNITS.has(x.unit)) fail(`${where} 的 unit 不在 DB enum 內：${x.unit}`);
  for (const k of ['amount_min', 'amount_max']) {
    if (x[k] !== undefined && !(isInt(x[k]) && x[k] >= 0)) fail(`${where} 的 ${k} 必須是 ≥ 0 的整數（新台幣元）`);
  }
  for (const k of ['pct_min', 'pct_max']) {
    if (x[k] !== undefined && !(typeof x[k] === 'number' && x[k] >= 0 && x[k] <= 100)) fail(`${where} 的 ${k} 必須在 0–100`);
  }
  // DB CHECK：金額與百分比擇一；max 不可單獨存在；金額型必須有單位；max ≥ min
  const hasAmount = x.amount_min !== undefined;
  const hasPct = x.pct_min !== undefined;
  if (hasAmount === hasPct) fail(`${where}：amount_min 與 pct_min 必須擇一`);
  if (x.amount_max !== undefined && !hasAmount) fail(`${where}：有 amount_max 就要有 amount_min`);
  if (x.pct_max !== undefined && !hasPct) fail(`${where}：有 pct_max 就要有 pct_min`);
  if (hasAmount && x.unit === undefined) fail(`${where}：金額型必須有 unit`);
  if (hasAmount && x.amount_max !== undefined && x.amount_max < x.amount_min) fail(`${where}：amount_max < amount_min`);
  if (hasPct && x.pct_max !== undefined && x.pct_max < x.pct_min) fail(`${where}：pct_max < pct_min`);
  if (x.refundable !== undefined && typeof x.refundable !== 'boolean') fail(`${where} 的 refundable 必須是 true／false`);
}

const jsonText = readFileSync(join(ROOT, FIXTURE), 'utf8').replace(/\r\n/g, '\n').trim();
let doc;
try {
  doc = JSON.parse(jsonText);
} catch (e) {
  fail(`${FIXTURE} 不是合法 JSON：${e.message}`);
}
if (!Array.isArray(doc?.cases) || doc.cases.length === 0) fail(`${FIXTURE} 缺少 cases 陣列`);
if (doc.cases.length > MAX_CASES) fail(`${FIXTURE} 最多 ${MAX_CASES} 個案例（SQL 測試用一頁 find_venues 讀回）`);
const names = new Set();
doc.cases.forEach((c, i) => {
  const where = `${FIXTURE} cases[${i}]`;
  if (typeof c?.name !== 'string' || c.name.trim() === '') fail(`${where} 的 name 必須是非空字串`);
  if (names.has(c.name)) fail(`${where} 名稱重複：${c.name}`);
  names.add(c.name);
  if (!Array.isArray(c.sessions)) fail(`${where} 的 sessions 必須是陣列`);
  c.sessions.forEach((s, j) => {
    if (!RECURRENCE_KINDS.has(s?.recurrence?.kind)) fail(`${where}.sessions[${j}] 的 recurrence.kind 不正確`);
    checkValidity(s, `${where}.sessions[${j}]`);
  });
  if (!Array.isArray(c.plans)) fail(`${where} 的 plans 必須是陣列`);
  c.plans.forEach((p, j) => {
    const pw = `${where}.plans[${j}]`;
    checkValidity(p, pw);
    if (!Array.isArray(p.components) || p.components.length === 0) fail(`${pw} 至少要有一個 components`);
    p.components.forEach((x, k) => checkComponent(x, `${pw}.components[${k}]`));
    checkEstimate(p.expected, `${pw}.expected`, true);
  });
  checkEstimate(c.expected, `${where}.expected`, false);
});
if (jsonText.includes(TAG)) fail(`${FIXTURE} 不可含 ${TAG}（SQL 的引號標記）`);
// 標記字串出現在 JSON 裡，下次產生時會找錯範圍、把 SQL 測試切壞
if (jsonText.includes(BEGIN) || jsonText.includes(END)) fail(`${FIXTURE} 不可含「${BEGIN}」或「${END}」`);
if (jsonText.includes('\u0000')) fail(`${FIXTURE} 不可含 U+0000（PostgreSQL 文字不接受）`);

const block = [
  BEGIN,
  `-- 由 scripts/db/gen-fee-cases.mjs 從 ${FIXTURE} 產生，勿手改（改 JSON 後執行 npm run db:gen-fee）`,
  'create temporary table fee_cases on commit drop as',
  "select o.ord::integer as case_no, o.c ->> 'name' as name, o.c as doc",
  `  from pg_catalog.jsonb_array_elements(${TAG}`,
  jsonText,
  `${TAG}::jsonb -> 'cases') with ordinality as o(c, ord);`,
  END,
].join('\n');

const targetPath = join(ROOT, TARGET);
const sql = readFileSync(targetPath, 'utf8');
const start = sql.indexOf(BEGIN);
const stop = sql.indexOf(END);
if (start < 0 || stop < start) fail(`${TARGET} 找不到「${BEGIN}」…「${END}」標記`);
const next = sql.slice(0, start) + block + sql.slice(stop + END.length);

if (process.argv.includes('--check')) {
  if (next !== sql) fail(`${TARGET} 與 ${FIXTURE} 不同步，請執行 npm run db:gen-fee`);
  console.log(`gen-fee-cases：${TARGET} 已同步（${doc.cases.length} 個案例）`);
} else if (next === sql) {
  console.log(`gen-fee-cases：${TARGET} 已是最新（${doc.cases.length} 個案例）`);
} else {
  writeFileSync(targetPath, next);
  console.log(`gen-fee-cases：已更新 ${TARGET}（${doc.cases.length} 個案例）`);
}
