/**
 * 動態字級規則（DESIGN §3.1「動態字級」）：iPhone 開「更大的文字」時，字要跟著放大、放大後換行，不截成「…」。
 * 1. 不關字級縮放：程式裡不寫 allowFontScaling／tabBarAllowFontScaling（預設就會放大），
 *    也不用 adjustsFontSizeToFit、minimumFontScale 把字縮回去。
 * 2. 放大上限（maxFontSizeMultiplier）只能寫 src/constants/fontScale.ts 的 FontScaleCap.<位置>，不能直接寫數字；每個位置只出現在
 *    CAP_FILES 列的檔案。FontScaleCap 的值：地圖標記 1.2，其他 ≥ 1.5；每一項 DESIGN §3.1 的例外表都有寫、數字一樣。
 * 3. 行數限制（numberOfLines）只在 LINE_LIMIT_FILES 列的檔案、次數一樣；管理畫面（src/components/admin）是員工工具，不限。
 * 怎麼找：只看原始碼文字（先拿掉註解），掃整個 src（測試檔除外）。下面先用寫好的例子確認抓得到、也不會誤抓。
 * 畫面實際放大後有沒有被截斷、會不會左右溢出：網頁版 e2e `e2e/large-text.spec.ts`。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { FontScaleCap } from '@/constants/fontScale';

// 列檔案、讀檔。刻意不載入 @types/node（理由見 icons.test.ts），只宣告用到的最小介面；__dirname 由 jest 的 CommonJS 包裝提供。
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

const ROOT = join(__dirname, '..', '..', '..', '..');
const SRC = join(ROOT, 'src');

type CapKey = keyof typeof FontScaleCap;

/** 每一種放大上限用在哪些檔案（相對 src/）。要加新的位置：先在 DESIGN §3.1 的例外表寫理由，再加到 FontScaleCap 與這裡 */
const CAP_FILES: Record<CapKey, string[]> = {
  tabLabel: ['components/common/TabLabel.tsx'],
  chip: [
    'components/admin/MultiChoiceChips.tsx',
    'components/common/Chip.tsx',
    'components/find/FilterChip.tsx',
    'components/find/ViewToggle.tsx',
  ],
  actionBar: ['components/venue/FavoriteButton.tsx', 'components/venue/VenueActionBar.tsx'],
  headerButton: ['components/common/HeaderButton.tsx'],
  // Button 只有疊在地圖上的（overMap）才有上限
  mapControl: ['components/common/Button.tsx', 'components/map/CountyMap.tsx'],
  mapCardTitle: ['components/map/MapBottomCard.tsx'],
  number: ['components/common/AppText.tsx'],
  mapMarker: ['components/map/MapMarkers.tsx'],
};

/** 可以限制行數的檔案（相對 src/）與出現次數；理由寫在 DESIGN §3.1「行數限制的例外」 */
const LINE_LIMIT_FILES: Record<string, number> = {
  'components/common/Chip.tsx': 2,
  'components/common/TabLabel.tsx': 1,
  'components/find/FilterChip.tsx': 1,
  'components/map/MapBottomCard.tsx': 1,
};
/** 管理畫面（員工工具）：清單列最多兩行，點進去看完整內容 */
const ADMIN_DIR = 'components/admin/';

/** 拿掉註解（區塊註解、JSX 註解、行尾註解）；網址裡的 // 前面是冒號，不會被當成註解 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1');
}

/** 關掉字級縮放、或把字縮回去的寫法（不分寫成什麼值：預設就會放大，程式裡根本不需要這些屬性） */
const NO_SCALING = /\b(?:allowFontScaling|tabBarAllowFontScaling|adjustsFontSizeToFit|minimumFontScale)\b/g;

interface Scan {
  /** 關掉縮放的地方 */
  noScaling: string[];
  /** 放大上限：位置名稱（FontScaleCap.<位置>），寫成數字或別的東西的記成 null */
  caps: { key: CapKey | null; raw: string }[];
  /** numberOfLines 出現幾次 */
  lineLimits: number;
  /** 限制了行數、卻沒有放大上限的標籤：字放大後只剩前幾個字 */
  uncappedLimits: number;
  /** 宣告成常數、卻沒有套到任何字上的上限（網頁版沒有這個屬性，e2e 看不出來） */
  unusedCaps: string[];
  /** 直接從 useWindowDimensions 拿系統字級倍率 */
  rawFontScale: boolean;
}

function scanSource(source: string): Scan {
  const code = stripComments(source);
  const noScaling = [...code.matchAll(NO_SCALING)].map((m) => m[0]);
  const caps = [...code.matchAll(/\bmaxFontSizeMultiplier\b\s*([=:])?\s*(\{?)\s*([^}\s,)]*)/g)].map((m) => {
    const raw = m[3] ?? '';
    const key = /^FontScaleCap\.(\w+)$/.exec(raw)?.[1];
    return { key: key !== undefined && key in FontScaleCap ? (key as CapKey) : null, raw: raw || '(沒有值)' };
  });
  const lineLimits = [...code.matchAll(/\bnumberOfLines\b/g)].length;
  const uncappedLimits = [...code.matchAll(/<\w+\b[^<>]*\bnumberOfLines\b[^<>]*>/g)].filter((m) => !m[0].includes('maxFontSizeMultiplier')).length;
  const unusedCaps = [...code.matchAll(/\bconst (\w+) = \{\s*maxFontSizeMultiplier\b/g)]
    .map((m) => m[1])
    .filter((name) => [...code.matchAll(new RegExp(`\\b${name}\\b`, 'g'))].length < 2);
  const rawFontScale = /\{[^}]*\bfontScale\b[^}]*\}\s*=\s*useWindowDimensions\(|useWindowDimensions\(\)\.fontScale\b/.test(code);
  return { noScaling, caps, lineLimits, uncappedLimits, unusedCaps, rawFontScale };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

describe('判斷方式本身（對照組）', () => {
  it('抓得到關掉縮放、把字縮回去的寫法', () => {
    expect(scanSource('<Text allowFontScaling={false}>a</Text>').noScaling).toEqual(['allowFontScaling']);
    expect(scanSource("screenOptions={{ tabBarAllowFontScaling: false }}").noScaling).toEqual(['tabBarAllowFontScaling']);
    expect(scanSource('<Text adjustsFontSizeToFit minimumFontScale={0.5}>a</Text>').noScaling).toEqual([
      'adjustsFontSizeToFit',
      'minimumFontScale',
    ]);
  });

  it('上限寫數字、寫別的常數、寫錯位置名稱都抓得到；寫 FontScaleCap.<位置> 才算', () => {
    expect(scanSource('<AppText maxFontSizeMultiplier={1.5}>a</AppText>').caps).toEqual([{ key: null, raw: '1.5' }]);
    expect(scanSource('<AppText maxFontSizeMultiplier={MY_CAP}>a</AppText>').caps).toEqual([{ key: null, raw: 'MY_CAP' }]);
    expect(scanSource('<AppText maxFontSizeMultiplier={FontScaleCap.huge}>a</AppText>').caps).toEqual([
      { key: null, raw: 'FontScaleCap.huge' },
    ]);
    expect(scanSource('const p = { maxFontSizeMultiplier: 2 };').caps).toEqual([{ key: null, raw: '2' }]);
    expect(scanSource('<AppText maxFontSizeMultiplier={FontScaleCap.chip}>a</AppText>').caps).toEqual([
      { key: 'chip', raw: 'FontScaleCap.chip' },
    ]);
    expect(scanSource('const p = { maxFontSizeMultiplier: FontScaleCap.mapMarker };').caps).toEqual([
      { key: 'mapMarker', raw: 'FontScaleCap.mapMarker' },
    ]);
  });

  it('數得到 numberOfLines（JSX 屬性與物件寫法）', () => {
    expect(scanSource('<AppText numberOfLines={2}>a</AppText><AppText numberOfLines={1}>b</AppText>').lineLimits).toBe(2);
    expect(scanSource('const p = { numberOfLines: 3 };').lineLimits).toBe(1);
  });

  it('限制行數卻沒有放大上限、上限宣告了沒用到，都抓得到', () => {
    expect(scanSource('<AppText variant="heading" numberOfLines={2}>{title}</AppText>').uncappedLimits).toBe(1);
    expect(scanSource('<AppText\n  numberOfLines={2}\n  maxFontSizeMultiplier={FontScaleCap.mapCardTitle}>\n  a</AppText>').uncappedLimits).toBe(0);
    expect(scanSource('const CAP = { maxFontSizeMultiplier: FontScaleCap.number };\n<Text {...rest} />').unusedCaps).toEqual(['CAP']);
    expect(scanSource('const CAP = { maxFontSizeMultiplier: FontScaleCap.number };\n<Text {...(tabular ? CAP : null)} />').unusedCaps).toEqual([]);
  });

  it('註解裡提到不算；網址裡的 // 不會把後面的程式當成註解吃掉', () => {
    const s = scanSource(
      [
        '/** 不預設 numberOfLines，也不寫 allowFontScaling */',
        '// maxFontSizeMultiplier={1.2} 以前這樣寫',
        '{/* numberOfLines={2} */}',
        "const url = 'https://example.com'; const p = { numberOfLines: 1 };",
      ].join('\n'),
    );
    expect(s).toEqual({ noScaling: [], caps: [], lineLimits: 1, uncappedLimits: 0, unusedCaps: [], rawFontScale: false });
  });

  it('抓得到直接從 useWindowDimensions 拿倍率的寫法；只拿寬高、用 useFontScale 的不算', () => {
    expect(scanSource('const { fontScale } = useWindowDimensions();').rawFontScale).toBe(true);
    expect(scanSource('const { width, fontScale: k } = useWindowDimensions();').rawFontScale).toBe(true);
    expect(scanSource('const k = useWindowDimensions().fontScale;').rawFontScale).toBe(true);
    expect(scanSource('const { width } = useWindowDimensions(); const fontScale = useFontScale();').rawFontScale).toBe(false);
  });
});

describe('src 裡的動態字級（DESIGN §3.1）', () => {
  const files = sourceFiles(SRC).map((path) => ({ rel: path.slice(SRC.length + 1), scan: scanSource(readFileSync(path, 'utf8')) }));

  it('有掃到整個 src', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.some((f) => f.rel === 'components/common/AppText.tsx')).toBe(true);
  });

  it('沒有關掉字級縮放，也沒有把字縮回去', () => {
    expect(files.filter((f) => f.scan.noScaling.length > 0).map((f) => `${f.rel}：${f.scan.noScaling.join('、')}`)).toEqual([]);
  });

  it('系統字級倍率一律用 useFontScale（直接拿的話，網頁版永遠是 1，大字體的 e2e 驗不到）', () => {
    expect(files.filter((f) => f.scan.rawFontScale).map((f) => f.rel)).toEqual(['hooks/useFontScale.ts']);
  });

  it('放大上限只寫 FontScaleCap.<位置>，而且只出現在例外表列的檔案', () => {
    const bad = files.flatMap((f) => f.scan.caps.filter((c) => c.key === null).map((c) => `${f.rel}：${c.raw}`));
    expect(bad).toEqual([]);
    const used: Record<string, string[]> = {};
    for (const f of files) {
      for (const c of f.scan.caps) {
        if (c.key === null) continue;
        used[c.key] = [...new Set([...(used[c.key] ?? []), f.rel])].sort();
      }
    }
    const expected = Object.fromEntries(Object.entries(CAP_FILES).map(([k, v]) => [k, [...v].sort()]));
    expect(used).toEqual(expected);
  });

  it('行數限制只在例外表列的檔案（次數一樣）與管理畫面', () => {
    const found = Object.fromEntries(
      files.filter((f) => f.scan.lineLimits > 0 && !f.rel.startsWith(ADMIN_DIR)).map((f) => [f.rel, f.scan.lineLimits]),
    );
    expect(found).toEqual(LINE_LIMIT_FILES);
    // 限制了行數的字一定也有放大上限：不然最大字級時只剩前幾個字
    expect(files.filter((f) => f.scan.uncappedLimits > 0 && !f.rel.startsWith(ADMIN_DIR)).map((f) => f.rel)).toEqual([]);
  });

  it('宣告成常數的上限都有套到字上', () => {
    expect(files.flatMap((f) => f.scan.unusedCaps.map((name) => `${f.rel}：${name}`))).toEqual([]);
  });

  it('上限的值：地圖標記 1.2（固定大小的圓），其他都 ≥ 1.5', () => {
    for (const [key, value] of Object.entries(FontScaleCap)) {
      if (key === 'mapMarker') expect(value).toBe(1.2);
      else expect(value).toBeGreaterThanOrEqual(1.5);
    }
  });
});

describe('DESIGN §3.1 的例外表與程式一致', () => {
  const design = readFileSync(join(ROOT, 'docs', 'DESIGN.md'), 'utf8');
  const section = design.slice(design.indexOf('### 3.1 '), design.indexOf('### 3.2 '));
  const rows = section.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('|'));

  it('找得到 §3.1', () => {
    expect(section.length).toBeGreaterThan(500);
  });

  it.each(Object.entries(FontScaleCap))('FontScaleCap.%s = %s：例外表有這一列、數字一樣', (key, value) => {
    const row = rows.find((l) => l.includes(`\`FontScaleCap.${key}\``));
    expect(row).toBeDefined();
    expect(row).toContain(`| ${value} |`);
  });

  it('用到上限的元件、限制行數的元件，§3.1 都有寫名字', () => {
    const names = [...Object.values(CAP_FILES).flat(), ...Object.keys(LINE_LIMIT_FILES)].map((p) =>
      (p.split('/').pop() ?? '').replace(/\.tsx?$/, ''),
    );
    expect(names.filter((n) => !section.includes(`\`${n}\``))).toEqual([]);
    expect(section).toContain('`src/components/admin`');
  });
});
