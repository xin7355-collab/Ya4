#!/usr/bin/env node
// gen-phone-cases.mjs — 把前後端共用的場地電話測試案例嵌進 SQL 測試（ADR-0014 補充十六）。
//
// 來源：src/lib/__tests__/fixtures/phone_cases.json（jest 直接讀這份：src/lib/__tests__/contactPhone.test.ts）
// 目標：supabase/tests/66_contact_phone.sql 裡「-- >>> phone_cases.json」到「-- <<< phone_cases.json」之間
//       （只改這一段，其餘手寫的 SQL 測試不動）。整份 JSON 原文放在 $cases$…$cases$ 裡，由 PostgreSQL 的 jsonb
//       解析，\uXXXX 跳脫在兩邊的意思完全相同；SQL 測試從這一份取出 cases 與 messages。
//
// 作法與 gen-normalize-cases.mjs 相同（為什麼「產生後提交」而不是測試時讀檔，見該檔說明）。
// 防止忘記重新產生：contactPhone.test.ts 會比對 SQL 裡嵌的內容與 JSON 原文，不同就失敗。
//
// 用法：
//   node scripts/db/gen-phone-cases.mjs          重新產生（npm run db:gen-phone）
//   node scripts/db/gen-phone-cases.mjs --check  只檢查是否需要重新產生（需要時結束碼 1）
// 只用 Node 標準函式庫。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = 'src/lib/__tests__/fixtures/phone_cases.json';
const TARGET = 'supabase/tests/66_contact_phone.sql';
const BEGIN = '-- >>> phone_cases.json';
const END = '-- <<< phone_cases.json';
const TAG = '$cases$';
// 輸入上限：比 parse_contact_phone 的 100 字寬一點，讓「超過上限」的案例放得進來，又不會放進大到不合理的字串
const MAX_INPUT = 1000;

const fail = (msg) => {
  console.error(`gen-phone-cases：${msg}`);
  process.exit(1);
};

const jsonText = readFileSync(join(ROOT, FIXTURE), 'utf8').replace(/\r\n/g, '\n').trim();
let doc;
try {
  doc = JSON.parse(jsonText);
} catch (e) {
  fail(`${FIXTURE} 不是合法 JSON：${e.message}`);
}
const messages = doc?.messages;
if (!messages || typeof messages !== 'object' || Array.isArray(messages)) fail(`${FIXTURE} 缺少 messages 物件`);
for (const [k, v] of Object.entries(messages)) {
  if (typeof v !== 'string' || v.length === 0) fail(`${FIXTURE} messages.${k} 必須是非空字串`);
}
if (!Array.isArray(doc.cases) || doc.cases.length === 0) fail(`${FIXTURE} 缺少 cases 陣列`);
const names = new Set();
doc.cases.forEach((c, i) => {
  const where = `${FIXTURE} cases[${i}]`;
  for (const k of ['name', 'input']) {
    if (typeof c?.[k] !== 'string') fail(`${where} 的 ${k} 必須是字串`);
  }
  for (const k of ['phone', 'problem']) {
    if (!(k in c) || (c[k] !== null && typeof c[k] !== 'string')) fail(`${where} 的 ${k} 必須是字串或 null`);
  }
  if (c.phone !== null && c.problem !== null) fail(`${where} 的 phone 與 problem 不能同時有值`);
  if (c.problem !== null && !(c.problem in messages)) fail(`${where} 的 problem「${c.problem}」不在 messages 裡`);
  if (names.has(c.name)) fail(`${where} 名稱重複：${c.name}`);
  names.add(c.name);
  if ([...c.input].length > MAX_INPUT) fail(`${where} 輸入超過 ${MAX_INPUT} 字`);
  if ([c.input, c.phone ?? ''].some((s) => s.includes('\u0000'))) fail(`${where} 不可含 U+0000（PostgreSQL 文字不接受）`);
});
if (jsonText.includes(TAG)) fail(`${FIXTURE} 不可含 ${TAG}（SQL 的引號標記）`);

const block = [
  BEGIN,
  `-- 由 scripts/db/gen-phone-cases.mjs 從 ${FIXTURE} 產生，勿手改（改 JSON 後執行 npm run db:gen-phone）`,
  'create temporary table phone_fixture on commit drop as',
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

if (process.argv.includes('--check')) {
  if (next !== sql) fail(`${TARGET} 與 ${FIXTURE} 不同步，請執行 npm run db:gen-phone`);
  console.log(`gen-phone-cases：${TARGET} 已同步（${doc.cases.length} 組）`);
} else if (next === sql) {
  console.log(`gen-phone-cases：${TARGET} 已是最新（${doc.cases.length} 組）`);
} else {
  writeFileSync(targetPath, next);
  console.log(`gen-phone-cases：已更新 ${TARGET}（${doc.cases.length} 組）`);
}
