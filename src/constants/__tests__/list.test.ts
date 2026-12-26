/**
 * 每個場地清單都要寫明換條件時停在哪裡（src/constants/list.ts）。
 * 不寫就是清單元件的預設：維持目前看到的那一張，換條件後畫面跳到清單中段。新加的清單很容易忘記。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { KEEP_SCROLL_OFFSET } from '@/constants/list';

// 列檔案、讀檔。刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面
declare const __dirname: string;
interface DirEntry {
  name: string;
  isDirectory(): boolean;
}
const { readdirSync, readFileSync } = jest.requireActual<{
  readdirSync(dir: string, options: { withFileTypes: true }): DirEntry[];
  readFileSync(path: string, encoding: 'utf8'): string;
}>('node:fs');

const SRC = `${__dirname}/../..`;

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === '__tests__' ? [] : tsxFiles(path);
    return e.name.endsWith('.tsx') ? [path] : [];
  });
}

/** 檔案裡每一個 <FlashList …> 有沒有關掉預設：後面 300 個字內（屬性的開頭幾行）要看得到 */
function flashLists(source: string): boolean[] {
  return [...source.matchAll(/<FlashList\b(?=[<\s])/g)].map((m) =>
    source.slice(m.index, m.index + 300).includes('maintainVisibleContentPosition={KEEP_SCROLL_OFFSET}'),
  );
}

describe('清單換條件時停在哪裡', () => {
  it('KEEP_SCROLL_OFFSET 是關掉「維持目前看到的那一張」', () => {
    expect(KEEP_SCROLL_OFFSET).toEqual({ disabled: true });
  });

  it('判斷方式：有寫的抓得到，沒寫、寫別的值也看得出來', () => {
    expect(flashLists('<FlashList<Row>\n  data={rows}\n  maintainVisibleContentPosition={KEEP_SCROLL_OFFSET}\n/>')).toEqual([true]);
    expect(flashLists('<FlashList data={rows} />')).toEqual([false]);
    expect(flashLists('<FlashList data={rows} maintainVisibleContentPosition={{ disabled: false }} />')).toEqual([false]);
    expect(flashLists('useRef<FlashListRef<Row>>(null)')).toEqual([]);
  });

  it('找攤位、鄉鎮市區頁、首頁清單都寫了；以後新加的清單也要寫', () => {
    const found = tsxFiles(SRC).flatMap((path) =>
      flashLists(readFileSync(path, 'utf8')).map((ok) => ({ file: path.slice(SRC.length + 1), ok })),
    );
    expect(found.sort((a, b) => a.file.localeCompare(b.file))).toEqual([
      { file: 'app/(tabs)/explore.tsx', ok: true },
      { file: 'app/district/[code].tsx', ok: true },
      { file: 'features/map/HomeVenueList.tsx', ok: true },
    ]);
  });
});
