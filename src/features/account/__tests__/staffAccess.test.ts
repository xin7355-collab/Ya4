/**
 * 管理員入口與管理畫面的門檻（APP_SPEC §4.9「『管理員登入』只在頁面最底部，登入後非管理員看不到任何管理畫面」、ADR-0003）：
 * - 「管理員登入」（StaffEntry）只在「我的」最底部：ProfileScreen 回傳的 <Screen> 最後一個子元素就是 <StaffEntry />。
 * - 「關於」裡的「管理模式」那一列只給管理員：router.push('/staff') 只出現在 `role === 'admin'` 的條件裡。
 * - 其他公開畫面沒有管理員入口：放 <StaffEntry /> 的只有 profile.tsx；連到 /staff 的只有它、入口元件本身與管理畫面。
 * - 每個管理畫面（/staff 以外）最外層都是 <AdminGate>：要顯示什麼由 adminAccess 決定，只有「登入完成且是管理員」
 *   才掛上內容（src/lib/__tests__/adminAccess.test.ts 窮舉）；/staff 的管理首頁 AdminHome 用同一套 rolesAccess。
 * 入口與管理畫面只在 iOS／Android（網頁版一律不顯示、導回首頁，見 webAdminGuard.test.ts），跑網頁版的 e2e 看不到，
 * 所以直接檢查原始碼的結構。先用寫好的例子確認判斷方式抓得到放錯的入口（對照組），再檢查真正的檔案。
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

const SRC = join(__dirname, '..', '..', '..');
const PROFILE = join(SRC, 'app', '(tabs)', 'profile.tsx');
const ADMIN_SCREENS_DIR = join(SRC, 'features', 'admin', 'screens');

const parse = (text: string) => ts.createSourceFile('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

/** export default function 的回傳值（最外層的 JSX）；括號拿掉 */
function defaultExportReturn(sf: TS.SourceFile): TS.Node | null {
  for (const st of sf.statements) {
    const isDefault = (ts.getModifiers(st as TS.HasModifiers) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    if (!ts.isFunctionDeclaration(st) || !isDefault || !st.body) continue;
    for (const s of st.body.statements) {
      if (ts.isReturnStatement(s) && s.expression) {
        let e: TS.Node = s.expression;
        while (ts.isParenthesizedExpression(e)) e = e.expression;
        return e;
      }
    }
  }
  return null;
}

/** 最外層元素的名稱（沒有回傳 JSX 是 null） */
function rootTag(text: string): string | null {
  const root = defaultExportReturn(parse(text));
  if (!root) return null;
  if (ts.isJsxElement(root)) return root.openingElement.tagName.getText();
  if (ts.isJsxSelfClosingElement(root)) return root.tagName.getText();
  return null;
}

/** 最外層元素的直接子元素名稱（空白文字略過；{…} 寫成 '{}'） */
function rootChildren(text: string): string[] {
  const root = defaultExportReturn(parse(text));
  if (!root || !ts.isJsxElement(root)) return [];
  return root.children.flatMap((c): string[] => {
    if (ts.isJsxText(c)) return c.containsOnlyTriviaWhiteSpaces ? [] : ['#text'];
    if (ts.isJsxSelfClosingElement(c)) return [c.tagName.getText()];
    if (ts.isJsxElement(c)) return [c.openingElement.tagName.getText()];
    return ['{}'];
  });
}

/** 每一個 router.push('/staff')／router.replace('/staff') 外層最近的條件式（a ? b : c 或 a && b）的條件；沒有條件是 '' */
function staffNavigationConditions(text: string): string[] {
  const sf = parse(text);
  const found: string[] = [];
  const visit = (n: TS.Node) => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ['push', 'replace'].includes(n.expression.name.text) &&
      n.arguments.length > 0 &&
      ts.isStringLiteral(n.arguments[0]) &&
      n.arguments[0].text === '/staff'
    ) {
      let cond = '';
      for (let p: TS.Node | undefined = n.parent; p; p = p.parent) {
        if (ts.isConditionalExpression(p)) {
          cond = p.condition.getText(sf);
          break;
        }
        if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
          cond = p.left.getText(sf);
          break;
        }
      }
      found.push(cond);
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
const rel = (p: string) => p.slice(SRC.length + 1);

describe('判斷方式本身（對照組）', () => {
  it('入口在最後：最後一個子元素是 StaffEntry', () => {
    const ok = 'export default function P() { return (<Screen><A /><B>x</B>{c ? <C /> : null}<StaffEntry /></Screen>); }';
    expect(rootChildren(ok)).toEqual(['A', 'B', '{}', 'StaffEntry']);
  });

  it('入口放在中間會被抓到（最後一個不是 StaffEntry）', () => {
    const bad = 'export default function P() { return (<Screen><StaffEntry /><A /></Screen>); }';
    expect(rootChildren(bad).at(-1)).toBe('A');
  });

  it('管理畫面最外層：包在 AdminGate 裡才算；直接回傳內容會被抓到', () => {
    expect(rootTag('export default function S() { return (<AdminGate title="t" needs="n"><Body /></AdminGate>); }')).toBe(
      'AdminGate',
    );
    expect(rootTag('export default function S() { return <Screen><Body /></Screen>; }')).toBe('Screen');
    expect(rootTag('export default function S() { return null; }')).toBeNull();
  });

  it('沒有條件的 /staff 連結會被抓到（條件是空的）', () => {
    expect(staffNavigationConditions("const f = () => router.push('/staff');")).toEqual(['']);
    expect(staffNavigationConditions("x = role ? <R onPress={() => router.push('/staff')} /> : null;")).toEqual(['role']);
    expect(staffNavigationConditions("x = role === 'admin' && <R onPress={() => router.replace('/staff')} />;")).toEqual([
      "role === 'admin'",
    ]);
  });
});

describe('「我的」頁（src/app/(tabs)/profile.tsx）', () => {
  const text = readFileSync(PROFILE, 'utf8');

  it('「管理員登入」入口只在頁面最底部：<Screen> 的最後一個子元素是 <StaffEntry />，而且只放一次', () => {
    const children = rootChildren(text);
    expect(children.length).toBeGreaterThan(3);
    expect(children.at(-1)).toBe('StaffEntry');
    expect(children.filter((c) => c === 'StaffEntry')).toHaveLength(1);
    expect(text.match(/<StaffEntry\b/g)).toHaveLength(1);
  });

  it('「管理模式」那一列只給管理員：連到 /staff 的地方都在 role === \'admin\' 的條件裡', () => {
    const conditions = staffNavigationConditions(text);
    expect(conditions.length).toBeGreaterThan(0);
    expect(new Set(conditions)).toEqual(new Set(["role === 'admin'"]));
  });
});

describe('其他公開畫面沒有管理員入口', () => {
  const files = [...sourceFiles(join(SRC, 'app')), ...sourceFiles(join(SRC, 'components')), ...sourceFiles(join(SRC, 'features'))];

  it('<StaffEntry /> 只放在「我的」頁', () => {
    const using = files.filter((f) => /<StaffEntry\b/.test(readFileSync(f, 'utf8'))).map(rel);
    expect(using).toEqual(['app/(tabs)/profile.tsx']);
  });

  it('連到 /staff 的只有「我的」頁、入口元件本身與管理畫面（管理畫面裡是「重新登入」）', () => {
    const linking = files.filter((f) => staffNavigationConditions(readFileSync(f, 'utf8')).length > 0).map(rel);
    expect(linking.length).toBeGreaterThan(0);
    for (const f of linking) {
      expect(
        f === 'app/(tabs)/profile.tsx' || f.startsWith('components/admin/StaffEntry') || f.startsWith('features/admin/'),
      ).toBe(true);
    }
  });
});

describe('管理畫面都經過 AdminGate（非管理員看不到內容）', () => {
  const screens = readdirSync(ADMIN_SCREENS_DIR, { withFileTypes: true })
    .map((e) => e.name)
    .filter((n) => n.endsWith('.native.tsx'))
    .sort();

  it('找得到管理畫面（目錄沒有搬走，下面的檢查才有意義）', () => {
    expect(screens.length).toBeGreaterThanOrEqual(15);
    expect(screens).toContain('StaffScreen.native.tsx');
  });

  it('/staff 以外的每個管理畫面，最外層都是 <AdminGate>', () => {
    const notGated = screens
      .filter((n) => n !== 'StaffScreen.native.tsx')
      .filter((n) => rootTag(readFileSync(join(ADMIN_SCREENS_DIR, n), 'utf8')) !== 'AdminGate');
    expect(notGated).toEqual([]);
  });

  it('AdminGate 與管理首頁都用 adminAccess／rolesAccess 決定（不在畫面裡各自判斷）', () => {
    expect(readFileSync(join(SRC, 'features', 'admin', 'AdminGate.tsx'), 'utf8')).toMatch(/\badminAccess\(/);
    expect(readFileSync(join(SRC, 'components', 'admin', 'AdminHome.tsx'), 'utf8')).toMatch(/\brolesAccess\(/);
  });
});
