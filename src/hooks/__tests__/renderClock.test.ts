/**
 * 畫面（元件、hook 本體）不直接讀「現在」。React Compiler 會把沒有依賴的 `new Date()`／`Date.now()` 記成常數：
 * 畫面開著過了整分鐘、或 App 隔天從背景回來，「今天」「營業中」「招商截止」都停在打開的那一刻（src/lib/clock.ts）。
 * - 畫面要的「現在」用 useClock（src/hooks/useClock.ts）。
 * - 事件處理（按下、送出、onSuccess）裡照常 `new Date()`：那是「按下的那一刻」，本來就該固定。
 * - 刻意要固定在打開畫面那一刻的，明確寫成 `useState(() => new Date())`。
 *
 * 怎麼判斷（只看語法，不跑型別檢查）：找出每個沒有參數的 `new Date()` 與 `Date.now()`，往外找最近的元件
 * （.tsx 裡大寫開頭的函式）或 hook（use 開頭的函式）。
 * - 中間沒有別的函式（直接寫在本體、參數預設值、JSX 屬性），或中間只有畫面當下就會執行的函式
 *   （useMemo、陣列的 map／filter…、立即呼叫的函式）＝違規。
 * - 中間有事件處理、useEffect、useCallback、useState 初始值、計時器、具名的內部函式＝不是畫面當下，不算。
 * 抓不到的：畫面裡呼叫具名內部函式、再由它讀時間（例：const renderRow = () => … new Date()）。
 * 下面先用寫好的例子確認判斷方式抓得到、也不會誤抓，再掃整個 src。
 */
import { describe, expect, it, jest } from '@jest/globals';
import type * as TS from 'typescript';

const ts = jest.requireActual<typeof TS>('typescript');

// 列檔案、讀檔。刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
interface DirEntry {
  name: string;
  isDirectory(): boolean;
}
const { readdirSync, readFileSync } = jest.requireActual<{
  readdirSync(dir: string, options: { withFileTypes: true }): DirEntry[];
  readFileSync(path: string, encoding: 'utf8'): string;
}>('node:fs');
const join = (...parts: string[]) => parts.join('/');

const SRC = join(__dirname, '..', '..');

/** 陣列走訪：畫面當下就執行的回呼 */
const ARRAY_METHODS = new Set([
  'map',
  'flatMap',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'some',
  'every',
  'reduce',
  'forEach',
  'sort',
  'toSorted',
]);

type Fn = TS.ArrowFunction | TS.FunctionExpression | TS.FunctionDeclaration;

const isFn = (n: TS.Node): n is Fn => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);

function unwrap(n: TS.Node): TS.Node {
  let e = n;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** 函式的名字：宣告的名字，或指定給的變數名（memo(() => …)、forwardRef(() => …) 包起來的也算） */
function fnName(f: Fn): string | null {
  if (f.name) return f.name.text;
  let p: TS.Node = f.parent;
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && ['memo', 'forwardRef'].includes(p.expression.text)) {
    p = p.parent;
  }
  return ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : null;
}

/** 元件（.tsx 裡大寫開頭、或沒有名字的 export default function）或 hook（use 開頭） */
function isRenderOwner(f: Fn, tsx: boolean): boolean {
  const name = fnName(f);
  if (name) return /^use[A-Z0-9]/.test(name) || (tsx && /^[A-Z]/.test(name));
  return tsx && ts.isFunctionDeclaration(f) && (f.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
}

/** 畫面當下就執行的函式：useMemo 的計算、陣列走訪的回呼、立即呼叫 */
function runsDuringRender(f: Fn): boolean {
  let p: TS.Node = f.parent;
  while (ts.isParenthesizedExpression(p)) p = p.parent;
  if (!ts.isCallExpression(p)) return false;
  const callee = p.expression;
  if (unwrap(callee) === f) return true;
  if (!p.arguments.some((a) => unwrap(a) === f)) return false;
  if (ts.isIdentifier(callee)) return callee.text === 'useMemo';
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text === 'useMemo' || ARRAY_METHODS.has(callee.name.text);
  return false;
}

function isClockRead(n: TS.Node): boolean {
  if (ts.isNewExpression(n)) {
    return ts.isIdentifier(n.expression) && n.expression.text === 'Date' && (n.arguments?.length ?? 0) === 0;
  }
  if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
    const { expression: obj, name } = n.expression;
    return ts.isIdentifier(obj) && obj.text === 'Date' && name.text === 'now' && n.arguments.length === 0;
  }
  return false;
}

/** 往外找：先碰到元件／hook＝畫面當下；先碰到不是畫面當下執行的函式＝不算；都沒有＝模組層級，不算 */
function readsDuringRender(read: TS.Node, tsx: boolean): boolean {
  for (let p: TS.Node | undefined = read.parent; p; p = p.parent) {
    if (!isFn(p)) continue;
    if (isRenderOwner(p, tsx)) return true;
    if (!runsDuringRender(p)) return false;
  }
  return false;
}

/** 回傳畫面當下讀時間的位置（「第幾行 原文」） */
function renderClockReads(fileName: string, text: string): string[] {
  const tsx = fileName.endsWith('.tsx');
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (n: TS.Node) => {
    if (isClockRead(n) && readsDuringRender(n, tsx)) {
      found.push(`${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${n.getText(sf)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

describe('判斷方式本身（對照組）', () => {
  const BAD: [string, string, string][] = [
    ['元件本體', 'x.tsx', 'export function A() { const now = new Date(); return null; }'],
    ['參數預設值', 'x.tsx', 'export function A({ now = new Date() }: { now?: Date }) { return null; }'],
    ['JSX 屬性', 'x.tsx', 'export function A() { return <B at={new Date()} />; }'],
    ['useMemo', 'x.tsx', 'export function A() { const t = useMemo(() => Date.now(), []); return null; }'],
    ['陣列走訪', 'x.tsx', 'export function A({ xs }: { xs: number[] }) { return <>{xs.map((x) => <B key={x} at={new Date()} />)}</>; }'],
    ['立即呼叫', 'x.tsx', 'export const A = () => { const t = (() => new Date())(); return null; };'],
    ['hook（.ts）', 'x.ts', 'export function useThing() { return new Date(); }'],
    ['memo 包起來', 'x.tsx', 'export const A = memo(() => { const n = Date.now(); return null; });'],
    ['沒有名字的 export default', 'x.tsx', 'export default function () { const now = new Date(); return null; }'],
  ];
  it.each(BAD)('抓得到：%s', (_label, file, code) => {
    expect(renderClockReads(file, code)).toHaveLength(1);
  });

  const GOOD: [string, string, string][] = [
    ['按鈕的 onPress', 'x.tsx', 'export function A() { return <B onPress={() => submit(new Date())} />; }'],
    ['具名的事件處理', 'x.tsx', 'export function A() { const onSave = () => save(new Date()); return null; }'],
    ['useEffect', 'x.tsx', 'export function A() { useEffect(() => { log(Date.now()); }, []); return null; }'],
    ['useCallback', 'x.tsx', 'export function A() { const f = useCallback(() => new Date(), []); return null; }'],
    ['刻意固定在打開那一刻', 'x.tsx', 'export function A() { const [opened] = useState(() => new Date()); return null; }'],
    ['mutate 的 onSuccess', 'x.tsx', 'export function A() { const go = () => m.mutate(1, { onSuccess: (r) => done(r, new Date()) }); return null; }'],
    ['模組層級的小函式', 'x.tsx', 'function stamp() { return new Date(); }'],
    ['共用時鐘本身（模組層級）', 'x.ts', 'const clock = createClock({ now: () => Date.now() });'],
    ['有參數的 new Date（不是讀現在）', 'x.tsx', 'export function A({ ms }: { ms: number }) { const d = new Date(ms); return null; }'],
    ['.ts 裡大寫開頭的函式不是元件', 'x.ts', 'export function Build() { return new Date(); }'],
  ];
  it.each(GOOD)('不誤抓：%s', (_label, file, code) => {
    expect(renderClockReads(file, code)).toEqual([]);
  });
});

describe('src 裡的畫面不直接讀「現在」', () => {
  const files = sourceFiles(SRC);

  it('有掃到整個 src（路徑沒寫錯）', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.some((f) => f.endsWith('/app/venue/[id].tsx'))).toBe(true);
  });

  it('元件與 hook 的本體沒有 new Date()／Date.now()（要「現在」用 useClock）', () => {
    const offenders = files.flatMap((f) =>
      renderClockReads(f, readFileSync(f, 'utf8')).map((hit) => `${f.slice(SRC.length + 1)}:${hit}`),
    );
    expect(offenders).toEqual([]);
  });
});
