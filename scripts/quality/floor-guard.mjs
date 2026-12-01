#!/usr/bin/env node
// floor-guard.mjs — 品質底線守門（CONSTRAINTS.md／scripts/quality/floors.json），只用 Node 標準函式庫。
//
// 依 constraint-driven-development 技能的 floor-guard 參考實作改寫：
//   A. 絕對底線（每次都查）：跳過／聚焦的測試、SQL 測試檔、對比度測試、型別檢查設定、壓制註解數、
//      guardrails「必修」、CONSTRAINTS.md 與 floors.json 數字一致。
//   B. 量測底線：Jest 測試數與跳過數、tsc 錯誤數、ESLint 錯誤數與檢查檔案數、web bundle 大小與 react-native-maps。
//   C. 差異守門（與 merge base 比）：新增壓制註解、未完成的 stub、測試被跳過／刪除、斷言淨減少、
//      eslint.config.* 新增關閉或降級規則的設定、
//      CONSTRAINTS.md／floors.json 門檻被調低或刪除（除非同一個變更加了有日期的理由）。
//
// 用法：
//   node scripts/quality/floor-guard.mjs [--tsc] [--fast] [--base <ref>]
//       本機：自己跑 Jest、（--tsc 時）tsc、web 打包到暫存資料夾。--fast 只跑 A＋C（B 標「未檢查」）。
//   node scripts/quality/floor-guard.mjs --ci --jest-json <檔案> --web-dist <資料夾>
//       CI：沿用前面步驟的 Jest JSON 與打包結果，不重跑；缺任何輸入或找不到比對基準就結束碼 2。
//   差異基準：--base > 環境變數 FLOOR_BASE_SHA（PR base／push before）> origin/$FLOOR_DEFAULT_BRANCH
//            > 上游分支 > origin/HEAD > origin/main > main。
//
// 結束碼：0 全部守住；1 至少一條底線被打破（擋下）；2 守門本身無法執行（不可當成通過）。
// 只回報規則與位置；印出的程式行會遮蔽像金鑰的長字串。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ---------- 參數 ----------
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i > -1 ? argv[i + 1] : undefined;
};
const CI = argv.includes('--ci');
const FAST = argv.includes('--fast');
const RUN_TSC = argv.includes('--tsc');
const IN_ACTIONS = process.env.GITHUB_ACTIONS === 'true';

const bail = (msg) => {
  console.error(`floor-guard：無法執行 —— ${msg}`);
  if (IN_ACTIONS) console.log(`::error title=floor-guard 無法執行::${msg}`);
  process.exit(2);
};
if (CI && FAST) bail('--ci 不能與 --fast 一起用（CI 必須檢查全部底線）');

// ---------- git 工具 ----------
// `git diff --no-index` 在兩邊不同時結束碼是 1（新檔一定如此），那份輸出要留著；其他失敗回 null，null 絕不當成乾淨。
const git = (args, { diffExit = false } = {}) => {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch (e) {
    return diffExit && e.status === 1 && typeof e.stdout === 'string' ? e.stdout : null;
  }
};

const top = git(['rev-parse', '--show-toplevel'])?.trim();
if (!top) bail('不在 git 工作目錄裡');
process.chdir(top);

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    bail(`讀不到 ${p}：${e.message}`);
  }
};

const FLOORS_PATH = 'scripts/quality/floors.json';
const CONSTRAINTS_PATH = 'CONSTRAINTS.md';
const SELF = 'scripts/quality/floor-guard.mjs';
if (!existsSync(FLOORS_PATH)) bail(`找不到 ${FLOORS_PATH}`);
if (!existsSync(CONSTRAINTS_PATH)) bail(`找不到 ${CONSTRAINTS_PATH}`);
const floorsDoc = readJson(FLOORS_PATH);
const F = floorsDoc.floors ?? {};
const constraintsText = readFileSync(CONSTRAINTS_PATH, 'utf8');

// ---------- 結果收集 ----------
const violations = []; // 擋下
const notices = []; // 只提醒
const unchecked = []; // 本次沒檢查的項目（--fast）
const redact = (s) => String(s).replace(/[A-Za-z0-9_+/=-]{32,}/g, '[已遮蔽]').trim().slice(0, 140);
const violate = (rule, where, msg) => violations.push({ rule, where, msg: redact(msg) });
const notice = (rule, where, msg) => notices.push({ rule, where, msg: redact(msg) });
const dirOf = (key) => (key.endsWith('.min') ? 'min' : key.endsWith('.max') ? 'max' : null);
function compareFloor(key, actual, where) {
  const limit = F[key];
  if (typeof limit !== 'number') return violate('floor-missing', FLOORS_PATH, `floors.json 缺少 ${key}`);
  const ok = dirOf(key) === 'min' ? actual >= limit : actual <= limit;
  const sym = dirOf(key) === 'min' ? '≥' : '≤';
  if (!ok) violate(key, where, `實際 ${actual}，底線 ${sym} ${limit}`);
  return ok;
}

// ---------- 檔案走訪 ----------
const SKIP_DIRS = new Set(['node_modules', '.git', '.expo', 'coverage']);
function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue; // 壞掉的符號連結
    }
    if (st.isDirectory()) {
      // 打包輸出（dist、dist-ci、dist-e2e）與第三方套件不是我們的原始碼
      if (!SKIP_DIRS.has(name) && !/^dist(-|$)/.test(name)) walk(p, exts, out);
    } else if (exts.test(name)) out.push(p);
  }
  return out;
}
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const lines = (p) => readFileSync(p, 'utf8').split('\n');

// ================= A. 絕對底線 =================

// A1 跳過／聚焦／待辦的測試（src、e2e）：一律 0。
const SKIP_ONLY =
  /\b(?:it|test|describe|context|suite)\.(?:skip|only|todo|fixme)\b|\b(?:xit|xtest|xdescribe|fit|fdescribe|ftest)\s*\(/;
let skipOnly = 0;
for (const f of [...walk('src', CODE_EXT), ...walk('e2e', CODE_EXT)]) {
  lines(f).forEach((t, i) => {
    if (SKIP_ONLY.test(t)) {
      skipOnly += 1;
      violate('tests.skipOrOnly.max', `${f}:${i + 1}`, t);
    }
  });
}
if ((F['tests.skipOrOnly.max'] ?? 0) !== 0) violate('tests.skipOrOnly.max', FLOORS_PATH, '這條底線固定為 0，不可調高');

// A2 SQL 測試：數量（scripts/db/test-local.sh 只跑 [1-9]*.sql）、指定檔案不得刪除、assert 行數不得減少。
const sqlDir = 'supabase/tests';
const sqlFiles = existsSync(sqlDir) ? readdirSync(sqlDir).filter((f) => f.endsWith('.sql')) : [];
const sqlTests = sqlFiles.filter((f) => /^[1-9]/.test(f));
compareFloor('sql.testFiles.min', sqlTests.length, sqlDir);
for (const f of floorsDoc.sqlTestFiles ?? []) {
  if (!sqlFiles.includes(f)) violate('sql.files', `${sqlDir}/${f}`, '必要的 SQL 測試檔不見了（不得刪除；要改名請同時更新 floors.json 並寫理由）');
}
const sqlAsserts = sqlTests.reduce((n, f) => n + lines(join(sqlDir, f)).filter((t) => /\bassert\b/i.test(t)).length, 0);
compareFloor('sql.asserts.min', sqlAsserts, sqlDir);

// A3 對比度測試存在（數量在 B 用 Jest 結果檢查）。
const contrastFile = floorsDoc.contrastTestFile;
if (!contrastFile || !existsSync(contrastFile)) {
  violate('contrast.tests.min', contrastFile ?? '(未設定)', '色票對比度測試檔不見了');
} else if (!/contrastRatio\s*\(/.test(readFileSync(contrastFile, 'utf8'))) {
  violate('contrast.tests.min', contrastFile, '對比度測試檔裡沒有呼叫 contrastRatio()');
}

// A4 型別檢查與測試設定不得被放寬（typecheck 腳本、strict、Jest 忽略清單）。
const pkg = readJson('package.json');
const tsconfig = readJson('tsconfig.json');
if (pkg.scripts?.typecheck !== 'tsc --noEmit') violate('tsc.config', 'package.json', `scripts.typecheck 必須是 "tsc --noEmit"，目前是 "${pkg.scripts?.typecheck}"`);
if (tsconfig.compilerOptions?.strict !== true) violate('tsc.config', 'tsconfig.json', 'compilerOptions.strict 必須是 true');
if (!/npm run typecheck/.test(pkg.scripts?.check ?? '') || !/npm run test/.test(pkg.scripts?.check ?? '')) {
  violate('tsc.config', 'package.json', 'scripts.check 必須同時跑 typecheck 與 test');
}
const allowIgnore = new Set(floorsDoc.jestIgnoreAllowlist ?? []);
for (const p of pkg.jest?.testPathIgnorePatterns ?? []) {
  if (!allowIgnore.has(p)) violate('jest.ignore', 'package.json', `Jest 多忽略了 "${p}"（等於把測試藏起來；確定要加請更新 floors.json 並寫理由）`);
}
for (const k of ['passWithNoTests', 'bail']) {
  if (pkg.jest?.[k]) violate('jest.ignore', 'package.json', `Jest 設定不得開啟 ${k}`);
}

// A5 壓制註解總數不得增加。
const SUPPRESS = /@ts-ignore|@ts-nocheck|@ts-expect-error|eslint-disable|istanbul ignore|biome-ignore/;
let suppressions = 0;
const ROOT_CODE = ['app.config.ts', 'jest.setup.ts', 'playwright.config.ts', 'eslint.config.js'];
for (const f of [...walk('src', CODE_EXT), ...walk('e2e', CODE_EXT), ...walk('scripts', CODE_EXT), ...ROOT_CODE]) {
  if (!existsSync(f) || f === SELF) continue;
  suppressions += lines(f).filter((t) => SUPPRESS.test(t)).length;
}
compareFloor('suppressions.max', suppressions, 'src/ e2e/ scripts/');

// A6 guardrails 必修 = 0（建議修只提醒，不擋）。
const AUDIT = '.claude/skills/app-guardrails-audit/scripts/guardrails_audit.py';
if (!existsSync(AUDIT)) bail(`找不到 ${AUDIT}`);
const audit = spawnSync('python3', ['-I', AUDIT, 'audit', '.', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (audit.error || (audit.status !== 0 && audit.status !== 1)) bail(`guardrails 審計無法執行：${audit.error?.message ?? audit.stderr?.slice(0, 200)}`);
let auditRes;
try {
  auditRes = JSON.parse(audit.stdout);
} catch {
  bail('guardrails 審計輸出不是 JSON');
}
// 打包輸出（dist-ci、dist-e2e…）與 Playwright 產物（playwright-report、test-results、blob-report）
// 是產物不是原始碼；審計腳本（.claude/skills，不改它）只略過 dist，這裡把其他產物資料夾也排除。
const ARTIFACT_DIR = /^(?:dist(?:-[^/\\]*)?|playwright-report|test-results|blob-report)[/\\]/;
const ours = auditRes.findings.filter((x) => !ARTIFACT_DIR.test(x.file));
const gErrors = ours.filter((x) => x.severity === 'error');
const gWarns = ours.filter((x) => x.severity === 'warn');
for (const g of gErrors) violate('guardrails.errors.max', `${g.file}:${g.line}`, `[${g.rule}] ${g.message}`);
compareFloor('guardrails.errors.max', gErrors.length, AUDIT);
for (const g of gWarns) notice('guardrails 建議修', `${g.file}:${g.line}`, `[${g.rule}] ${g.message}`);

// A7 CONSTRAINTS.md 的數字必須與 floors.json 一致（人看的與機器看的不可分岔）。
const rowOf = (key) => constraintsText.split('\n').find((t) => t.trim().startsWith(`| \`${key}\``));
for (const [key, val] of Object.entries(F)) {
  const row = rowOf(key);
  if (!row) {
    violate('constraints.sync', CONSTRAINTS_PATH, `表格缺少 \`${key}\` 這一列`);
    continue;
  }
  const sym = dirOf(key) === 'min' ? '≥' : '≤';
  const m = row.match(new RegExp(`${sym}\\s*([0-9]+)`));
  if (!m || Number(m[1]) !== val) violate('constraints.sync', CONSTRAINTS_PATH, `\`${key}\` 在 CONSTRAINTS.md 寫 ${m ? sym + ' ' + m[1] : '(沒有 ' + sym + ' 數字)'}，floors.json 是 ${val}`);
}

// ================= B. 量測底線 =================
let eslintCounts = null;
function jestResults() {
  const given = opt('--jest-json');
  if (given) return readJson(given);
  if (CI) bail('--ci 需要 --jest-json <檔案>（請在測試步驟加 --json --outputFile）');
  if (FAST) return null;
  const dir = mkdtempSync(join(tmpdir(), 'floor-guard-jest-'));
  const out = join(dir, 'jest.json');
  const r = spawnSync(join('node_modules', '.bin', 'jest'), ['--ci', '--silent', '--json', `--outputFile=${out}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (!existsSync(out)) bail(`Jest 沒有產生結果：${(r.stderr ?? '').slice(-300)}`);
  const json = readJson(out);
  rmSync(dir, { recursive: true, force: true });
  return json;
}
const jest = jestResults();
if (!jest) {
  unchecked.push('Jest 測試數／跳過數／對比度測試數（--fast）');
} else {
  compareFloor('jest.tests.min', jest.numTotalTests, 'jest');
  compareFloor('jest.skipped.max', (jest.numPendingTests ?? 0) + (jest.numTodoTests ?? 0), 'jest');
  if (!jest.success || jest.numFailedTests > 0 || jest.numRuntimeErrorTestSuites > 0) {
    violate('jest.tests.min', 'jest', `有失敗的測試（失敗 ${jest.numFailedTests}、執行錯誤的檔案 ${jest.numRuntimeErrorTestSuites}）`);
  }
  const c = jest.testResults.find((t) => contrastFile && t.name.replaceAll('\\', '/').endsWith(contrastFile));
  const passed = c ? c.assertionResults.filter((a) => a.status === 'passed').length : 0;
  compareFloor('contrast.tests.min', passed, contrastFile ?? 'contrast');
}

if (RUN_TSC && !FAST) {
  const r = spawnSync(join('node_modules', '.bin', 'tsc'), ['--noEmit', '--pretty', 'false'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) bail(`tsc 無法執行：${r.error.message}`);
  const errs = (r.stdout ?? '').split('\n').filter((t) => /error TS\d+/.test(t));
  errs.slice(0, 10).forEach((t) => violate('tsc.errors.max', t.split('(')[0], t));
  compareFloor('tsc.errors.max', errs.length, 'tsc --noEmit');
} else {
  unchecked.push(CI ? 'tsc（CI 由前面的「npm run typecheck」步驟負責）' : 'tsc（加 --tsc 才檢查）');
}

// ESLint（eslint.config.js＝Expo 官方 eslint-config-expo）：錯誤數 ≤ eslint.errors.max，且真的有檢查到檔案
// （eslint.files.min：防止把整個資料夾加進 ignores 來變綠）。CI 另有「npm run lint」步驟給人看，這裡負責量測與擋門。
// 不開快取：守門寧可多花幾秒（本機約 7 秒）也不要讀到舊結果。結束碼 0＝無錯誤、1＝有錯誤，其他＝ESLint 本身壞了。
if (FAST) {
  unchecked.push('ESLint 錯誤數與檢查檔案數（--fast）');
} else {
  const r = spawnSync(join('node_modules', '.bin', 'eslint'), ['.', '--format', 'json'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) bail(`ESLint 無法執行：${r.error.message}（先跑 npm ci）`);
  if (r.status !== 0 && r.status !== 1) bail(`ESLint 執行失敗（結束碼 ${r.status}）：${(r.stderr || r.stdout || '').slice(-300)}`);
  let results;
  try {
    results = JSON.parse(r.stdout);
  } catch {
    bail('ESLint 輸出不是 JSON');
  }
  const rel = (p) => p.replaceAll('\\', '/').replace(`${top.replaceAll('\\', '/')}/`, '');
  let errors = 0;
  let warnings = 0;
  for (const res of results) {
    errors += res.errorCount; // ESLint 9 的 errorCount 已含 fatalErrorCount（解析失敗）
    warnings += res.warningCount;
    res.messages
      .filter((m) => m.severity === 2)
      .forEach((m) => violate('eslint.errors.max', `${rel(res.filePath)}:${m.line ?? 0}`, `[${m.ruleId ?? '解析失敗'}] ${m.message}`));
  }
  compareFloor('eslint.errors.max', errors, 'eslint .');
  compareFloor('eslint.files.min', results.length, 'eslint .');
  if (warnings > 0) notice('ESLint 警告（不擋，方向是不得變多）', 'eslint .', `${warnings} 個警告；用 npm run lint 查看`);
  eslintCounts = { errors, warnings, files: results.length };
}

function webDist() {
  const given = opt('--web-dist');
  if (given) {
    if (!existsSync(join(given, 'index.html'))) bail(`${given} 不是 web 打包結果（沒有 index.html）`);
    return { dir: given, cleanup: () => {} };
  }
  if (CI) bail('--ci 需要 --web-dist <資料夾>（expo export 的輸出）');
  if (FAST) return null;
  const dir = mkdtempSync(join(tmpdir(), 'floor-guard-web-'));
  const r = spawnSync(join('node_modules', '.bin', 'expo'), ['export', '--platform', 'web', '--output-dir', dir], {
    encoding: 'utf8',
    env: { ...process.env, EXPO_OFFLINE: '1', CI: '1', EXPO_NO_TELEMETRY: '1' },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) bail(`web 打包失敗：${(r.stderr || r.stdout || '').slice(-300)}`);
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const web = webDist();
if (!web) {
  unchecked.push('web bundle 大小與 react-native-maps（--fast）');
} else {
  const files = [];
  const collect = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) collect(p);
      else files.push(p);
    }
  };
  collect(web.dir);
  const js = files.filter((p) => p.endsWith('.js'));
  const bytes = js.reduce((n, p) => n + statSync(p).size, 0);
  compareFloor('web.jsBytes.max', bytes, `${js.length} 個 JS 檔`);
  const mapsHits = files.filter((p) => /\.(js|html|json|map)$/.test(p) && readFileSync(p, 'utf8').includes('react-native-maps'));
  mapsHits.forEach((p) => violate('web.mapsHits.max', p, 'web bundle 含 react-native-maps（請改放 *.native.tsx）'));
  compareFloor('web.mapsHits.max', mapsHits.length, web.dir);
  notice('web bundle', web.dir, `JS 合計 ${bytes} bytes（預算 ≤ ${F['web.jsBytes.max']}）`);
  web.cleanup();
}

// ================= C. 差異守門 =================
function resolveBase() {
  const tryRef = (r) => (r && git(['rev-parse', '--verify', '--quiet', `${r}^{commit}`]) ? r : null);
  const given = opt('--base');
  if (given) return tryRef(given) ?? bail(`找不到比對基準 ${given}`);
  const sha = process.env.FLOOR_BASE_SHA?.trim();
  if (sha && !/^0+$/.test(sha) && tryRef(sha)) return sha;
  const def = process.env.FLOOR_DEFAULT_BRANCH?.trim();
  for (const r of [def && `origin/${def}`, '@{upstream}', 'origin/HEAD', 'origin/main', 'main']) {
    if (tryRef(r)) return r;
  }
  return null;
}
const baseRef = resolveBase();
const mergeBase = baseRef ? git(['merge-base', baseRef, 'HEAD'])?.trim() : null;
if (!mergeBase) bail(`找不到 merge base（基準：${baseRef ?? '無'}）；CI 請用 fetch-depth: 0`);

const tracked = git(['diff', '-M', '--unified=0', mergeBase, '--']);
if (tracked === null) bail(`無法與 ${mergeBase} 比對差異`);
const untrackedList = git(['ls-files', '--others', '--exclude-standard']);
if (untrackedList === null) bail('無法列出未追蹤檔案');
// 打包輸出、Playwright 產物、第三方套件、產生的地圖資產與 vendored 技能庫不是這次「寫的程式」，不納入差異守門。
const NOT_OURS = /^(\.claude\/skills\/|node_modules(\/|$)|assets\/maps\/|dist(-[^/]*)?\/|web-build\/|\.expo\/|coverage\/|playwright-report\/|test-results\/|blob-report\/)|(^|\/)package-lock\.json$/;
const untracked = untrackedList
  .split('\n')
  .filter((f) => f && !NOT_OURS.test(f))
  .map((f) => {
    const d = git(['diff', '--no-index', '--unified=0', '/dev/null', f], { diffExit: true });
    if (d === null) bail(`無法比對未追蹤檔案 ${f}`);
    return d;
  })
  .join('\n');

// 走訪 diff：`---`／`+++` 只在檔頭（diff 行到第一個 @@ 之間）才是檔名；hunk 裡的都是內容。
const added = [];
const removed = [];
const deleted = [];
const unq = (s) => s.replace(/^"(.*)"$/, '$1').replace(/^[ab]\//, '');
let file = '';
let oldFile = '';
let inHeader = false;
for (const line of (tracked + '\n' + untracked).split('\n')) {
  if (line.startsWith('diff ')) inHeader = true;
  else if (line.startsWith('@@')) inHeader = false;
  else if (inHeader) {
    if (line.startsWith('--- ')) oldFile = unq(line.slice(4));
    else if (line.startsWith('+++ ')) {
      const newFile = unq(line.slice(4));
      file = newFile === '/dev/null' ? oldFile : newFile;
      if (newFile === '/dev/null') deleted.push(file);
    }
  } else if (line.startsWith('+')) added.push({ file, text: line.slice(1) });
  else if (line.startsWith('-')) removed.push({ file, text: line.slice(1) });
}

const isCode = (f) => /\.(ts|tsx|js|jsx|mjs|cjs|sql|sh|py)$/.test(f) && !NOT_OURS.test(f) && f !== SELF;
const isTest = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) || /^supabase\/tests\/[1-9].*\.sql$/.test(f) || /^e2e\//.test(f);
const ASSERT = /\bexpect\s*\(|\bassert\w*\b|\btoMatchSnapshot\b/i;
// TODO／FIXME 區分大小寫（變數 todo 不算）；「not implemented」不分大小寫。
const STUB = /throw new (?:Error|NotImplemented\w*)\([^)]*[Nn]ot [Ii]mplemented|catch\s*(?:\([^)]*\))?\s*\{\s*\}|\bTODO\b|\bFIXME\b/;
const DIFF_SKIP = /\.(?:skip|only|todo|fixme)\b|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(/;

const diffFindings = [];
const flagDiff = (rule, f, text) => diffFindings.push({ rule, file: f, text });
for (const { file: f, text } of added) {
  if (!isCode(f)) continue;
  if (SUPPRESS.test(text)) flagDiff('silenced-checker', f, text);
  if (STUB.test(text)) flagDiff('unfinished-work', f, text);
  if (isTest(f) && DIFF_SKIP.test(text)) flagDiff('test-made-easier', f, text);
}
// ESLint 設定裡新增「關掉或降成警告」的規則設定，等於全專案一起壓制，比單行 eslint-disable 更寬；
// 一樣算 silenced-checker（真的要，走 CONSTRAINTS.md 的例外流程，讓它在審查時被看見）。
const ESLINT_CONFIG = /(^|\/)eslint\.config\.[cm]?[jt]s$/;
const RULE_OFF = /['"][\w@/-]+['"]\s*:\s*(?:\[\s*)?(?:['"](?:off|warn)['"]|[01]\b)/;
for (const { file: f, text } of added) {
  if (ESLINT_CONFIG.test(f) && RULE_OFF.test(text)) flagDiff('silenced-checker', f, text);
}
for (const f of deleted) if (isTest(f)) flagDiff('test-deleted', f, '測試檔被刪除');
// 斷言「淨減少」才算：改寫一行 expect 會同時出現一刪一增，不該報。
const net = new Map();
for (const { file: f, text } of removed) if (isTest(f) && !deleted.includes(f) && ASSERT.test(text)) net.set(f, (net.get(f) ?? 0) - 1);
for (const { file: f, text } of added) if (isTest(f) && ASSERT.test(text)) net.set(f, (net.get(f) ?? 0) + 1);
for (const [f, n] of net) if (n < 0) flagDiff('assertion-removed', f, `斷言淨減少 ${-n} 行`);

// --- CONSTRAINTS.md：規則（表格列／條列）被刪或門檻被放寬 ---
const isC = (f) => f === CONSTRAINTS_PATH;
const ruleKey = (t) => {
  const s = t.trim();
  if (s.startsWith('|')) return s.split('|').map((c) => c.trim()).filter(Boolean)[0]?.replace(/`/g, '') ?? '';
  if (/^[-*] /.test(s)) return s.slice(2).split(/[:：]/)[0].replace(/`/g, '').trim();
  return null; // 說明文字、標題、引言：不是規則
};
const isExceptionRow = (t) => /^\|\s*E\d+\s*\|/.test(t.trim());
const MIN_BEFORE = /(>=|≥|at least|minimum|\bmin\b|not fall|至少|不得低於|不少於|下限)\s*$/;
const MAX_BEFORE = /(<=|≤|at most|maximum|\bmax\b|under|not grow|not exceed|至多|最多|不得超過|上限)\s*$/;
const thresholds = (t) => {
  const out = [];
  const re = /\d+(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
    const dir = MIN_BEFORE.test(before) ? 'min' : MAX_BEFORE.test(before) ? 'max' : null;
    out.push({ n: Number(m[0]), dir });
  }
  return out;
};

// 理由行：`- YYYY-MM-DD｜key｜舊 → 新｜理由`，必須是這次變更「新增」的行。
const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // 台灣日期
const JUSTIFY = /^\s*[-*]\s*(\d{4}-\d{2}-\d{2})\s*[｜|]\s*`?([A-Za-z0-9_.-]+)`?\s*[｜|]\s*([^｜|]+?)\s*[｜|]\s*(.{4,})$/;
const justified = new Set();
for (const { file: f, text } of added) {
  if (!isC(f)) continue;
  const m = JUSTIFY.exec(text);
  if (!m) continue;
  const valid = !Number.isNaN(Date.parse(`${m[1]}T00:00:00+08:00`)) && m[1] <= today;
  if (valid) justified.add(m[2]);
  else violate('constraints.justify', CONSTRAINTS_PATH, `理由行日期無效或在未來：${text}`);
}

const loosen = (rule, key, msg) => {
  if (justified.has(key)) notice(`${rule}（已附理由）`, CONSTRAINTS_PATH, msg);
  else violate(rule, CONSTRAINTS_PATH, `${msg} —— 若確定要放寬，請在 CONSTRAINTS.md「門檻調整紀錄」新增：- ${today}｜${key}｜舊值 → 新值｜理由`);
};

const removedRules = removed.filter((l) => isC(l.file) && ruleKey(l.text));
const addedRules = added.filter((l) => isC(l.file) && ruleKey(l.text));
for (const r of removedRules) {
  const key = ruleKey(r.text);
  const a = addedRules.find((x) => ruleKey(x.text) === key);
  if (!a) {
    if (!isExceptionRow(r.text)) loosen('rule-removed', key, `規則被刪除：${r.text}`);
    continue;
  }
  const before = thresholds(r.text);
  const after = thresholds(a.text);
  let verdict = null;
  for (const dir of ['min', 'max', null]) {
    const was = before.filter((x) => x.dir === dir);
    const now = after.filter((x) => x.dir === dir);
    was.forEach((b, i) => {
      const n = now[i];
      if (verdict) return;
      if (!n) verdict = 'threshold-removed';
      else if (n.n === b.n) return;
      else if (dir === 'min' ? n.n < b.n : dir === 'max' ? n.n > b.n : true) verdict = dir ? 'threshold-loosened' : 'threshold-changed';
    });
  }
  if (verdict) loosen(verdict, key, `${r.text}  →  ${a.text}`);
}

// --- floors.json：與基準版本比較 ---
const baseFloorsRaw = git(['show', `${mergeBase}:${FLOORS_PATH}`]);
if (baseFloorsRaw) {
  let baseDoc = null;
  try {
    baseDoc = JSON.parse(baseFloorsRaw);
  } catch {
    notice('floors.json', FLOORS_PATH, '基準版本無法解析，略過比較');
  }
  if (baseDoc) {
    for (const [key, was] of Object.entries(baseDoc.floors ?? {})) {
      const now = F[key];
      if (typeof now !== 'number') loosen('floor-removed', key, `floors.json 刪除了 ${key}（原本 ${was}）`);
      else if (dirOf(key) === 'min' ? now < was : now > was) loosen('floor-loosened', key, `floors.json ${key}：${was} → ${now}`);
    }
    for (const f of baseDoc.sqlTestFiles ?? []) {
      if (!(floorsDoc.sqlTestFiles ?? []).includes(f)) loosen('floor-removed', 'sql.files', `floors.json 移除了必要 SQL 測試檔 ${f}`);
    }
    for (const p of floorsDoc.jestIgnoreAllowlist ?? []) {
      if (!(baseDoc.jestIgnoreAllowlist ?? []).includes(p)) loosen('floor-loosened', 'jest.ignore', `Jest 忽略清單新增 ${p}`);
    }
    if (baseDoc.contrastTestFile && baseDoc.contrastTestFile !== floorsDoc.contrastTestFile) {
      loosen('floor-loosened', 'contrast.tests.min', `對比度測試檔從 ${baseDoc.contrastTestFile} 改成 ${floorsDoc.contrastTestFile}`);
    }
  }
}

// --- 例外表：| E1 | 規則 | 路徑 | 理由 | 負責人 | 到期日 | ---
const exceptions = [];
const seenIds = new Set();
for (const t of constraintsText.split('\n')) {
  if (!isExceptionRow(t)) continue;
  const [id, rule, path, reason, owner, expires] = t.split('|').map((c) => c.trim()).filter((_, i, arr) => i > 0 && i < arr.length - 1);
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(expires ?? '') ? expires : null;
  const oneYear = new Date(Date.now() + 366 * 86400 * 1000).toISOString().slice(0, 10);
  const dup = seenIds.has(id);
  seenIds.add(id);
  if (dup) violate('exception-invalid', CONSTRAINTS_PATH, `${id} 編號重複`);
  else if (!rule || !path || !reason || !owner || !exp) violate('exception-invalid', CONSTRAINTS_PATH, `${id} 欄位不完整（規則、路徑、理由、負責人、到期日 YYYY-MM-DD 都要填）`);
  else if (exp < today) violate('exception-expired', CONSTRAINTS_PATH, `${id} 已在 ${exp} 到期：修掉問題或重新討論後延期`);
  else if (exp > oneYear) violate('exception-invalid', CONSTRAINTS_PATH, `${id} 到期日超過一年（${exp}）`);
  else exceptions.push({ id, rule: rule.replace(/`/g, ''), path: path.replace(/`/g, '') });
}
for (const { file: f, text } of added) {
  if (isC(f) && isExceptionRow(text)) notice('新增例外（請在 PR 討論）', CONSTRAINTS_PATH, text);
}
const pathMatch = (pat, f) => (pat.endsWith('*') ? f.startsWith(pat.slice(0, -1)) : f === pat);
for (const d of diffFindings) {
  const ex = exceptions.find((e) => e.rule === d.rule && pathMatch(e.path, d.file));
  if (ex) notice(`${d.rule}（例外 ${ex.id}）`, d.file, d.text);
  else violate(d.rule, d.file, d.text);
}

// ================= 報告 =================
const counts = { 跳過或聚焦: skipOnly, SQL測試檔: sqlTests.length, SQL斷言: sqlAsserts, 壓制註解: suppressions, guardrails必修: gErrors.length, guardrails建議修: gWarns.length };
console.log(`floor-guard：基準 ${baseRef}（merge base ${mergeBase.slice(0, 10)}）`);
const eslintText = eslintCounts ? `、ESLint 錯誤=${eslintCounts.errors}／警告=${eslintCounts.warnings}／檔案=${eslintCounts.files}` : '';
console.log(`floor-guard：量測 ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join('、')}${jest ? `、Jest 測試=${jest.numTotalTests}` : ''}${eslintText}`);
for (const n of notices) console.log(`  提醒 [${n.rule}] ${n.where}：${n.msg}`);
for (const u of unchecked) console.log(`  未檢查：${u}`);
if (violations.length === 0) {
  console.log('floor-guard：全部底線守住 ✓');
  process.exit(0);
}
console.error(`floor-guard：${violations.length} 條底線被打破：`);
for (const v of violations) {
  console.error(`  ✗ [${v.rule}] ${v.where}：${v.msg}`);
  if (IN_ACTIONS) {
    const [f, l] = v.where.split(':');
    console.log(`::error file=${f}${l ? `,line=${l}` : ''},title=floor-guard ${v.rule}::${v.msg.replace(/[\r\n]/g, ' ')}`);
  }
}
console.error('\n這些都是「降低標準」的動作：請修程式，或依 CONSTRAINTS.md 走例外／理由流程，不要改門檻來過關。');
process.exit(1);
