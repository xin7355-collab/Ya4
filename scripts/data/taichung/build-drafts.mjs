#!/usr/bin/env node
// build-drafts.mjs — 臺中市政府開放資料 → App「CSV 匯入」用的草稿（docs/DATA_SOURCES.md「轉檔」）。
//
// 用法（npm run data:taichung -- 後面接同樣的參數也可以）：
//   node scripts/data/taichung/build-drafts.mjs --in <資料夾> --doorplate <門牌檔.csv> --out <輸出資料夾>
//
//   <資料夾>：5 份資料集的 CSV，檔名用 data.gov.tw 的資料集代號（85003.csv、146991.csv、84958.csv、
//            85028.csv、85008.csv；drafts.ts 的 INPUT_FILES）。
//   <門牌檔>：臺中市 GIS 門牌（約 134 萬筆、160MB）。逐行讀，只記下要找的那幾十個地址，記憶體用量和檔案大小無關
//            （整份讀進來在 1GB 的機器上會 OOM）。對不到門牌的場地，再逐行讀第二次，只記下那幾條路、那幾個里的門牌，
//            用來估計位置（drafts.ts「估計的位置」；第一次讀完才知道要哪幾條路）。
//   <輸出資料夾>：不能在專案裡面（草稿只給創辦人審核、從 App 匯入，不 commit；正式資料庫只透過 App 匯入），
//            而且要是空的（舊的匯入檔混在裡面，可能被拿去匯入）。匯入檔分在「1 場地」等資料夾，交給創辦人時整包壓成 zip。
//
// 這支程式不連任何資料庫、不上網。邏輯都在 drafts.ts（純函式、有 Jest 測試），這裡只讀檔、寫檔。
// Node 22 以上直接執行 .ts（型別剝除）；不支援的版本會在 import 時失敗並說明。
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const fail = (msg, code = 1) => {
  console.error(`build-drafts：${msg}`);
  process.exit(code);
};

let d;
let review;
try {
  d = await import('./drafts.ts');
  review = await import('./review.ts');
} catch (err) {
  fail(`讀不到轉檔邏輯（drafts.ts）：${err.message}。需要 Node 22.18 以上（可以直接執行 .ts）。`);
}

let args;
try {
  ({ values: args } = parseArgs({
    options: {
      in: { type: 'string' },
      doorplate: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  }));
} catch (err) {
  fail(`${err.message}\n用法：node scripts/data/taichung/build-drafts.mjs --in <資料夾> --doorplate <門牌檔.csv> --out <輸出資料夾>`, 2);
}
if (args.help || !args.in || !args.doorplate || !args.out) {
  console.log('用法：node scripts/data/taichung/build-drafts.mjs --in <資料夾> --doorplate <門牌檔.csv> --out <輸出資料夾>');
  console.log(`<資料夾> 要有：${Object.values(d.INPUT_FILES).join('、')}（說明見 docs/DATA_SOURCES.md）`);
  process.exit(args.help ? 0 : 2);
}

const inDir = resolve(args.in);
const doorplateFile = resolve(args.doorplate);
const outDir = resolve(args.out);
const rel = relative(ROOT, outDir);
if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
  fail(`輸出資料夾在專案裡面（${rel || '.'}）。草稿不 commit，請輸出到專案外（例：/tmp/taichung-drafts）。`);
}
if (existsSync(outDir) && readdirSync(outDir).length > 0) {
  fail(`輸出資料夾 ${outDir} 裡已經有東西。請換一個新的資料夾（舊的匯入檔混在一起，可能被拿去匯入）。`);
}

// 壞掉的字超過這個數量，多半是整份不是 UTF-8（例如 Big5）；少量通常是市府的檔案在最後被截斷（優良市集那份就是）
const MAX_BROKEN_CHARS = 20;
const warnings = [];
let brokenChars = 0;
const countBroken = (text) => text.split(d.REPLACEMENT_CHAR).length - 1;

/** 讀一份資料集：UTF-8（開頭的 BOM 會被拿掉）；壞掉的位元組變成 U+FFFD，數量太多就停 */
function readDataset(key) {
  const file = join(inDir, d.INPUT_FILES[key]);
  if (!existsSync(file)) fail(`找不到 ${file}（${d.DATASETS[key].title}，下載方法見 docs/DATA_SOURCES.md）`);
  const text = new TextDecoder('utf-8').decode(readFileSync(file));
  const broken = countBroken(text);
  if (broken > MAX_BROKEN_CHARS) {
    fail(`${basename(file)} 有 ${broken} 個讀不懂的字，看起來不是 UTF-8（可能是 Big5）。請下載 UTF-8 的 CSV。`);
  }
  if (broken > 0) warnings.push(`${basename(file)} 有 ${broken} 個壞掉的字（市府的原始檔就是這樣）`);
  brokenChars += broken;
  const records = d.csvRecords(text);
  if (records.length === 0) fail(`${basename(file)} 沒有資料列`);
  return records;
}

const { input, unreadable } = d.readDatasets(
  Object.fromEntries(Object.keys(d.INPUT_FILES).map((key) => [key, readDataset(key)])),
);
const merged = d.mergeVenues(input);

if (!existsSync(doorplateFile) || !statSync(doorplateFile).isFile()) fail(`找不到門牌檔 ${doorplateFile}`);
/** 逐行讀門牌檔（不整份載入）；consume 回傳 false 就停（提早停也關掉檔案，第二次讀之前不留著） */
async function eachDoorplateLine(consume) {
  const input = createReadStream(doorplateFile, { encoding: 'utf8' });
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) if (!consume(line)) break;
  } finally {
    rl.close();
    input.destroy();
  }
}
const matcher = d.createDoorplateMatcher(d.doorplateTargets(merged.venues));
let brokenLines = 0;
await eachDoorplateLine((line) => {
  if (line.includes(d.REPLACEMENT_CHAR)) brokenLines += 1;
  return matcher.consume(line);
});
const scan = matcher.result();
if (scan.headerProblem) fail(scan.headerProblem);
if (scan.rows === 0) fail('門牌檔沒有資料列');
if (brokenLines > scan.rows / 100) {
  fail(`門牌檔有 ${brokenLines} 行讀不懂的字，看起來不是 UTF-8。請下載 UTF-8 的 CSV。`);
}
if (scan.skipped > 0) warnings.push(`門牌檔有 ${scan.skipped.toLocaleString('en-US')} 列略過（沒有號碼、不是臺中市或座標不是數字）`);

// 第二次：還沒有座標的場地，收集估計位置要用的門牌（都有座標就不讀，collector 給空的結果）
const estimateTargets = d.estimateTargetsFor(merged.venues, scan);
const collector = d.createEstimateCollector(estimateTargets);
if (estimateTargets.streets.size + estimateTargets.villages.size > 0) await eachDoorplateLine((line) => collector.consume(line));
const estimates = collector.result();
if (estimates.headerProblem) fail(estimates.headerProblem);
if (estimates.noVillageColumn && estimateTargets.villages.size > 0) {
  warnings.push('門牌檔沒有「村里」欄：只寫了里名的地址估計不出位置（列進要手動新增）');
}

const build = d.buildDrafts(merged, scan, estimates, unreadable);
const s = build.stats;
// 壞掉的字到底影響了什麼，要講清楚：「有幾個」不代表匯入檔有問題（優良市集那個在已被新年度取代的列）
if (build.unreadable.length > 0) {
  warnings.push(`${build.unreadable.length} 筆資料的名稱、行政區或地址有壞掉的字，沒有用（審核清單最後有列出）`);
}
if (s.unreadableSessions > 0) {
  warnings.push(`${s.unreadableSessions} 個場地的營業時間有壞掉的字，沒有轉營業時段（審核清單有標出來）`);
}
if (brokenChars > 0 && build.unreadable.length === 0 && s.unreadableSessions === 0) {
  warnings.push('壞掉的字都在用不到的欄位或已被新年度取代的資料裡，不影響匯入檔');
}
// 最後一道檢查：匯入檔有壞掉的字 App 會整份拒收，寧可停下來也不要交出去
const unreadableCsvs = d.csvFilesWithUnreadableText(build);
if (unreadableCsvs.length > 0) {
  fail(`${unreadableCsvs.join('、')} 裡有壞掉的字，App 匯入時會整份拒收。這是轉檔程式的問題（drafts.ts 讀資料集時漏擋了某個欄位），沒有寫出任何檔案。`);
}
const generatedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

mkdirSync(outDir, { recursive: true });
const written = [];
const write = (name, content) => {
  mkdirSync(dirname(join(outDir, name)), { recursive: true });
  writeFileSync(join(outDir, name), content, 'utf8');
  written.push(name);
};
for (const f of build.files) write(join(f.folder, f.fileName), d.toCsvFile(f.rows));
if (build.manual.length > 0) write(d.MANUAL_LIST_FILE_NAME, d.toCsvFile(build.manualRows));
write(
  d.REVIEW_FILE_NAME,
  review.renderReviewHtml(build, {
    generatedOn,
    datasets: Object.values(d.DATASETS),
    doorplate: { ...d.DOORPLATE_DATASET, fileName: basename(doorplateFile), rows: scan.rows },
    license: d.OPEN_DATA_LICENSE,
    manualListFileName: d.MANUAL_LIST_FILE_NAME,
    estimateMethodLabels: d.ESTIMATE_METHOD_LABEL,
    coarseEstimateM: d.COARSE_ESTIMATE_M,
  }),
);

const estimateMethods = Object.entries(s.byEstimateMethod)
  .filter(([, n]) => n > 0)
  .map(([k, n]) => `${d.ESTIMATE_METHOD_LABEL[k]} ${n}`)
  .join('、');
console.log(`場地 ${s.venues} 個：有座標 ${s.located}（門牌完全相符 ${s.byMethod.doorplate_exact}、主號相符 ${s.byMethod.doorplate_base}、觀光景點 ${s.byMethod.tourist_spot}），位置是估計的 ${s.estimated}${s.estimated > 0 ? `（${estimateMethods}；誤差超過 ${d.COARSE_ESTIMATE_M} 公尺的 ${s.coarseEstimates}）` : ''}，要手動新增 ${s.manual}`);
console.log(`營業時段 ${s.sessions} 筆可匯入、${s.sessionsForEstimated} 筆是估計位置場地的、${s.sessionsForManual} 筆等手動新增場地後匯入、${s.sessionProblems} 個場地的時間看不懂`);
console.log(`沒有放進來 ${build.excluded.length} 個；門牌檔讀了 ${scan.rows.toLocaleString('en-US')} 列${estimates.rows > 0 ? '（估計位置時又讀了一次）' : ''}`);
for (const w of warnings) console.log(`注意：${w}`);
console.log(`輸出到 ${outDir}：`);
for (const name of written) console.log(`  ${name}`);
