import { describe, expect, it } from '@jest/globals';

import {
  SEARCH_EMPTY_TITLE_MAX_CHARS,
  SEARCH_QUERY_MAX_CHARS,
  charLength,
  clampSearchQuery,
  isSearchQueryTooLong,
  searchEmptyTitle,
} from '@/lib/searchQuery';

describe('clampSearchQuery（search_venues／search_places 的 q ≤ 100 字）', () => {
  it('去頭尾空白；空白字串 → 空字串', () => {
    expect(clampSearchQuery('  台中 夜市  ')).toBe('台中 夜市');
    expect(clampSearchQuery('   ')).toBe('');
    expect(clampSearchQuery(null)).toBe('');
    expect(clampSearchQuery(undefined)).toBe('');
  });

  it('剛好 100 字不截；超過截到 100 字', () => {
    const exact = '市'.repeat(SEARCH_QUERY_MAX_CHARS);
    expect(clampSearchQuery(exact)).toBe(exact);
    const long = '夜'.repeat(250);
    expect(charLength(clampSearchQuery(long))).toBe(100);
    expect(clampSearchQuery(`   ${long}`)).toBe('夜'.repeat(100));
  });

  it('以 code point 計（與 PostgreSQL char_length 相同），不把 emoji 切成半個', () => {
    const emoji = '🍢'.repeat(120); // 每個 2 個 UTF-16 單位
    const out = clampSearchQuery(emoji);
    expect(charLength(out)).toBe(100);
    expect(out).toBe('🍢'.repeat(100));
    expect(out.length).toBe(200);
  });

  it('截斷後尾端的空白也去掉', () => {
    const q = `${'a'.repeat(99)} bcd`;
    expect(clampSearchQuery(q)).toBe('a'.repeat(99));
  });

  it('isSearchQueryTooLong', () => {
    expect(isSearchQueryTooLong('a'.repeat(100))).toBe(false);
    expect(isSearchQueryTooLong(`  ${'a'.repeat(100)}  `)).toBe(false);
    expect(isSearchQueryTooLong('a'.repeat(101))).toBe(true);
  });
});

describe('searchEmptyTitle（APP_SPEC §4.6 空狀態「找不到「關鍵字」」）', () => {
  it('顯示去掉頭尾空白後的關鍵字', () => {
    expect(searchEmptyTitle('  清水港區  ')).toBe('找不到「清水港區」');
    expect(searchEmptyTitle('台　中')).toBe('找不到「台　中」');
  });

  it('剛好 20 字完整顯示；超過只顯示前 20 字＋「…」', () => {
    expect(SEARCH_EMPTY_TITLE_MAX_CHARS).toBe(20);
    const exact = '夜'.repeat(20);
    expect(searchEmptyTitle(exact)).toBe(`找不到「${exact}」`);
    expect(searchEmptyTitle('夜'.repeat(21))).toBe(`找不到「${exact}…」`);
    expect(searchEmptyTitle('夜'.repeat(500))).toBe(`找不到「${exact}…」`);
  });

  it('截斷處的空白不留在「…」前面；不把 emoji 切成半個', () => {
    expect(searchEmptyTitle(`${'a'.repeat(19)} bcd`)).toBe(`找不到「${'a'.repeat(19)}…」`);
    expect(searchEmptyTitle('🍢'.repeat(30))).toBe(`找不到「${'🍢'.repeat(20)}…」`);
  });

  it('沒有關鍵字時不會壞（畫面不會在這時呼叫，仍回傳完整句子）', () => {
    expect(searchEmptyTitle('')).toBe('找不到「」');
    expect(searchEmptyTitle(null)).toBe('找不到「」');
  });
});

