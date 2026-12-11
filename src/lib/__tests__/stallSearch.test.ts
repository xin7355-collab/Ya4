import { describe, expect, it } from '@jest/globals';

import {
  checkStallSearchInput,
  compareCodePoints,
  compareStallItems,
  parseStallQuery,
  STALL_QUERY_MAX_NORM,
  STALL_QUERY_MAX_RAW,
  STALL_SEARCH_DEFAULT_LIMIT,
  StallSearchInputError,
} from '@/lib/stallSearch';

/**
 * 「我要賣什麼」的輸入檢查與排序（與 DB search_stall_items 相同；整體結果由 stallSearchShared.test.ts 對同一份案例檢查）。
 * 這裡補共用案例不方便寫的邊界：空白與標點、字數剛好在上限、罕用字的字數與排序。
 */

const any = () => true;

describe('parseStallQuery：畫面送出前的檢查', () => {
  it.each([[''], ['   '], ['　'], ['！？'], [null], [undefined]])('沒有可查的字：%p → empty', (raw) => {
    expect(parseStallQuery(raw)).toEqual({ kind: 'empty' });
  });

  it('去頭尾空白後送出原文，norm 是正規化後的字（台／臺、全形半形、大小寫寫法不同共用一份快取）', () => {
    const a = parseStallQuery('  台式香腸 ');
    const b = parseStallQuery('臺式香腸');
    expect(a).toEqual({ kind: 'ok', text: '台式香腸', norm: expect.any(String) });
    expect(a.kind === 'ok' && b.kind === 'ok' && a.norm === b.norm).toBe(true);
    const c = parseStallQuery('Ｑ地瓜球');
    const d = parseStallQuery('q地瓜球');
    expect(c.kind === 'ok' && d.kind === 'ok' && c.norm === d.norm).toBe(true);
  });

  it(`原文剛好 ${STALL_QUERY_MAX_RAW} 字可以送（空白多，正規化後不長）；多一個字就太長`, () => {
    const exact = `地瓜${' '.repeat(STALL_QUERY_MAX_RAW - 3)}球`;
    expect(Array.from(exact).length).toBe(STALL_QUERY_MAX_RAW);
    expect(parseStallQuery(exact).kind).toBe('ok');
    expect(parseStallQuery(`地瓜${' '.repeat(STALL_QUERY_MAX_RAW - 2)}球`)).toEqual({ kind: 'too_long' });
  });

  it('頭尾空白不算進原文字數（畫面只送去掉頭尾空白的字）', () => {
    expect(parseStallQuery(`${' '.repeat(200)}地瓜球${' '.repeat(200)}`)).toEqual({ kind: 'ok', text: '地瓜球', norm: expect.any(String) });
  });

  it(`正規化後剛好 ${STALL_QUERY_MAX_NORM} 字可以送；${STALL_QUERY_MAX_NORM + 1} 字太長`, () => {
    expect(parseStallQuery('地'.repeat(STALL_QUERY_MAX_NORM)).kind).toBe('ok');
    expect(parseStallQuery('地'.repeat(STALL_QUERY_MAX_NORM + 1))).toEqual({ kind: 'too_long' });
  });

  it('罕用字（UTF-16 佔兩格）以一個字計算，與 DB 的 char_length 相同', () => {
    expect(parseStallQuery('𠀋'.repeat(STALL_QUERY_MAX_NORM)).kind).toBe('ok');
    expect(parseStallQuery('𠀋'.repeat(STALL_QUERY_MAX_NORM + 1))).toEqual({ kind: 'too_long' });
  });
});

describe('checkStallSearchInput：與 DB 同順序、同訊息', () => {
  const err = (msg: string) => new StallSearchInputError(msg);

  it('查詢字的三種錯誤', () => {
    expect(() => checkStallSearchInput(null, {}, any)).toThrow(err('要查的營業項目請寫 1–100 字'));
    expect(() => checkStallSearchInput('地'.repeat(101), {}, any)).toThrow(err('要查的營業項目請寫 1–100 字'));
    expect(() => checkStallSearchInput('！', {}, any)).toThrow(err('請輸入要查的營業項目（例：地瓜球）'));
    expect(() => checkStallSearchInput('地'.repeat(41), {}, any)).toThrow(err('營業項目最長 40 字，請寫短一點（例：地瓜球）'));
  });

  it('縣市代碼：要 5 碼數字而且真的有這個縣市', () => {
    expect(() => checkStallSearchInput('地瓜球', { countyCode: '6600' }, any)).toThrow(err('縣市代碼不對'));
    expect(() => checkStallSearchInput('地瓜球', { countyCode: '66000 ' }, any)).toThrow(err('縣市代碼不對'));
    expect(() => checkStallSearchInput('地瓜球', { countyCode: '99999' }, () => false)).toThrow(err('縣市代碼不對'));
    expect(checkStallSearchInput('地瓜球', { countyCode: '66000' }, (c) => c === '66000').countyCode).toBe('66000');
  });

  it('每組上限：沒給用 30，1–50 的整數才可以', () => {
    expect(checkStallSearchInput('地瓜球', {}, any).limit).toBe(STALL_SEARCH_DEFAULT_LIMIT);
    expect(checkStallSearchInput('地瓜球', { limit: 1 }, any).limit).toBe(1);
    expect(checkStallSearchInput('地瓜球', { limit: 50 }, any).limit).toBe(50);
    for (const bad of [0, 51, -1, 1.5, Number.NaN]) {
      expect(() => checkStallSearchInput('地瓜球', { limit: bad }, any)).toThrow(err('每組一次列 1–50 個場地'));
    }
  });

  it('多個錯誤時先報查詢字（與 DB 的檢查順序相同）', () => {
    expect(() => checkStallSearchInput('！', { countyCode: 'x', limit: 0 }, any)).toThrow(err('請輸入要查的營業項目（例：地瓜球）'));
    expect(() => checkStallSearchInput('地瓜球', { countyCode: 'x', limit: 0 }, any)).toThrow(err('縣市代碼不對'));
  });

  it('countyCode 是 null 或沒給都是全國', () => {
    expect(checkStallSearchInput('地瓜球', { countyCode: null }, () => false).countyCode).toBeNull();
    expect(checkStallSearchInput('地瓜球', {}, () => false).countyCode).toBeNull();
  });
});

describe('compareCodePoints：與 PostgreSQL collate "C" 相同', () => {
  it('一般中文：依字碼（丑 U+4E11 在子 U+5B50 前，不是依筆畫或注音）', () => {
    expect(compareCodePoints('丑', '子')).toBeLessThan(0);
    expect(compareCodePoints('子', '丑')).toBeGreaterThan(0);
  });

  it('罕用字（U+20000 以上）排在全形標點（U+FF08）之後；直接用 < 會相反', () => {
    const rare = '攤位案例𠀋';
    const paren = '攤位案例（甲）';
    expect(compareCodePoints(paren, rare)).toBeLessThan(0);
    expect(paren < rare).toBe(false); // JS 的 UTF-16 比較結果相反，這就是要用 compareCodePoints 的原因
  });

  it('前綴較短的在前；相同為 0；對稱', () => {
    expect(compareCodePoints('地瓜', '地瓜球')).toBeLessThan(0);
    expect(compareCodePoints('地瓜球', '地瓜')).toBeGreaterThan(0);
    expect(compareCodePoints('地瓜球', '地瓜球')).toBe(0);
    expect(compareCodePoints('', '')).toBe(0);
    expect(compareCodePoints('', 'a')).toBeLessThan(0);
  });

  it('空白（U+0020）排在中文前（不像語系排序會忽略空白）', () => {
    expect(compareCodePoints('攤位案例 子', '攤位案例丑')).toBeLessThan(0);
  });
});

describe('compareStallItems：攤數多到少、同數依字碼', () => {
  it('排序結果', () => {
    const items = [
      { label: '𠀋地瓜球', stallCount: 1 },
      { label: 'Ｑ地瓜球', stallCount: 1 },
      { label: '地瓜球', stallCount: 3 },
    ];
    expect([...items].sort(compareStallItems).map((i) => i.label)).toEqual(['地瓜球', 'Ｑ地瓜球', '𠀋地瓜球']);
  });
});
