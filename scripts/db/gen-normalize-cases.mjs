#!/usr/bin/env node
// gen-normalize-cases.mjs — 把前後端共用的正規化測試字串嵌進 SQL 測試（ADV-07）。
//
// 來源：src/lib/__tests__/fixtures/normalize_cases.json（jest 直接讀這份）
// 目標：supabase/tests/25_normalize_shared.sql 裡「-- >>> normalize_cases.json」到「-- <<< normalize_cases.json」之間
//       （只改這一段，其餘手寫的 SQL 測試不動）。JSON 原文放在 $cases$…$cases$ 裡，由 PostgreSQL 的 jsonb 解析，
//       所以 \uXXXX 跳脫在兩邊的意思完全相同，不需要另外轉成 SQL 字串。
//
// 為什麼用「產生後提交」而不是測試時讀檔：scripts/db/test-local.sh 與 CI 都以 `psql -f` 執行測試，
// 讀外部檔要靠 psql 的 \set `cat …`（相依目前目錄與 shell），產生成純 SQL 最單純。
// 防止忘記重新產生：src/lib/__tests__/normalizeZh.test.ts 會比對 SQL 裡嵌的內容與 JSON 原文，不同就失敗。
//
// 用法：
//   node scripts/db/gen-normalize-cases.mjs          重新產生（npm run db:gen-normalize）
//   node scripts/db/gen-normalize-cases.mjs --check  只檢查是否需要重新產生（需要時結束碼 1）
// 只用 Node 標準函式庫。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = 'src/lib/__tests__/fixtures/normalize_cases.json';
const TARGET = 'supabase/tests/25_normalize_shared.sql';
const BEGIN = '-- >>> normalize_cases.json';
const END = '-- <<< normalize_cases.json';
const TAG = '$cases$';
const MAX_INPUT = 10000; // 與 normalize_zh 的輸入上限相同

const fail = (msg) => {
  console.error(`gen-normalize-cases：${msg}`);
  process.exit(1);
};

const jsonText = readFileSync(join(ROOT, FIXTURE), 'utf8').replace(/\r\n/g, '\n').trim();
let doc;
try {
  doc = JSON.parse(jsonText);
} catch (e) {
  fail(`${FIXTURE} 不是合法 JSON：${e.message}`);
}
if (!Array.isArray(doc?.cases) || doc.cases.length === 0) fail(`${FIXTURE} 缺少 cases 陣列`);
const names = new Set();
doc.cases.forEach((c, i) => {
  const where = `${FIXTURE} cases[${i}]`;
  for (const k of ['name', 'input', 'expected']) {
    if (typeof c?.[k] !== 'string') fail(`${where} 的 ${k} 必須是字串`);
  }
  if (names.has(c.name)) fail(`${where} 名稱重複：${c.name}`);
  names.add(c.name);
  if ([...c.input].length > MAX_INPUT) fail(`${where} 輸入超過 ${MAX_INPUT} 字（DB 會拒絕）`);
  if (c.input.includes('\u0000') || c.expected.includes('\u0000')) fail(`${where} 不可含 U+0000（PostgreSQL 文字不接受）`);
});
if (jsonText.includes(TAG)) fail(`${FIXTURE} 不可含 ${TAG}（SQL 的引號標記）`);

const block = [
  BEGIN,
  `-- 由 scripts/db/gen-normalize-cases.mjs 從 ${FIXTURE} 產生，勿手改（改 JSON 後執行 npm run db:gen-normalize）`,
  'create temporary table normalize_cases on commit drop as',
  "select c ->> 'name' as name, c ->> 'input' as input, c ->> 'expected' as expected",
  `  from pg_catalog.jsonb_array_elements(${TAG}`,
  jsonText,
  `${TAG}::jsonb -> 'cases') as c;`,
  END,
].join('\n');

const targetPath = join(ROOT, TARGET);
const sql = readFileSync(targetPath, 'utf8');
const start = sql.indexOf(BEGIN);
const stop = sql.indexOf(END);
if (start < 0 || stop < start) fail(`${TARGET} 找不到「${BEGIN}」…「${END}」標記`);
const next = sql.slice(0, start) + block + sql.slice(stop + END.length);

if (process.argv.includes('--check')) {
  if (next !== sql) fail(`${TARGET} 與 ${FIXTURE} 不同步，請執行 npm run db:gen-normalize`);
  console.log(`gen-normalize-cases：${TARGET} 已同步（${doc.cases.length} 組）`);
} else if (next === sql) {
  console.log(`gen-normalize-cases：${TARGET} 已是最新（${doc.cases.length} 組）`);
} else {
  writeFileSync(targetPath, next);
  console.log(`gen-normalize-cases：已更新 ${TARGET}（${doc.cases.length} 組）`);
}
