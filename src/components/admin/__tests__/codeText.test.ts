/**
 * 畫面上顯示場地代碼（short_id）的文字一律用 CODE_TEXT（src/constants/theme.ts）：
 * 系統字型的「上下文替代字」會把數字中間的 x 畫成乘號（k7p2x9qa → k7p2×9qa），創辦人照畫面抄代碼回報問題就會抄錯。
 * 改位置、下架的成功畫面曾經漏掉（改行政區上線時從截圖發現），這裡掃原始碼防回歸：
 * 子內容用到 venueLine（「場地：…（代碼 …）」）或 shortId 的 <AppText>，開頭標籤必須帶 CODE_TEXT。
 */
import { describe, expect, it, jest } from '@jest/globals';

// 讀原始碼。刻意不載入 @types/node（理由同 icons.test.ts），只宣告用到的最小介面；__dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { readdirSync, readFileSync } = jest.requireActual<{
  readdirSync(path: string, options: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
  readFileSync(path: string, encoding: 'utf8'): string;
}>('node:fs');
const join = (...parts: string[]) => parts.join('/');

const ROOT = join(__dirname, '..', '..', '..', '..');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === '__tests__' ? [] : tsxFiles(join(dir, e.name));
    return e.name.endsWith('.tsx') ? [join(dir, e.name)] : [];
  });
}

/** <AppText …> 的開頭標籤（大括號裡的 => 不算結束）與到 </AppText> 為止的子內容 */
function appTexts(source: string): { open: string; children: string }[] {
  const found: { open: string; children: string }[] = [];
  let from = 0;
  for (;;) {
    const start = source.indexOf('<AppText', from);
    if (start < 0) return found;
    let depth = 0;
    let end = start;
    for (; end < source.length; end++) {
      const ch = source[end];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    const open = source.slice(start, end + 1);
    const close = open.endsWith('/>') ? end + 1 : source.indexOf('</AppText>', end);
    found.push({ open, children: open.endsWith('/>') ? '' : source.slice(end + 1, close) });
    from = end + 1;
  }
}

const CODE_BEARING = /\bvenueLine\b|\bshortId\b/;
const files = [...tsxFiles(join(ROOT, 'src', 'components')), ...tsxFiles(join(ROOT, 'src', 'features'))];
const hits = files.flatMap((file) =>
  appTexts(readFileSync(file, 'utf8'))
    .filter((t) => CODE_BEARING.test(t.children))
    .map((t) => ({ file: file.slice(ROOT.length + 1), ...t })),
);

describe('顯示場地代碼的文字關掉上下文替代字（CODE_TEXT）', () => {
  it('有掃到顯示代碼的地方（新增場地、改位置、改行政區、下架的成功畫面）', () => {
    const where = new Set(hits.map((h) => h.file.split('/').pop()));
    for (const name of ['CreatedVenueCard.tsx', 'LocationDoneCard.tsx', 'DistrictDoneCard.tsx', 'TakedownDoneCard.tsx']) {
      expect(where.has(name)).toBe(true);
    }
  });

  it.each(hits.map((h) => [h.file, h.open, h.children.trim()] as const))('%s：%s', (_file, open) => {
    expect(open).toMatch(/\bCODE_TEXT\b/);
  });

  it('偵測有效（對照組：沒帶 CODE_TEXT 的會被抓到）', () => {
    const [t] = appTexts('<AppText variant="bodyStrong" selectable={i === 0 ? true : false}>\n{done.venueLine}\n</AppText>');
    expect(t && CODE_BEARING.test(t.children)).toBe(true);
    expect(t?.open).not.toMatch(/\bCODE_TEXT\b/);
  });
});
