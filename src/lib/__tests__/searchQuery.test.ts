import { describe, expect, it } from '@jest/globals';

import { SEARCH_QUERY_MAX_CHARS, charLength, clampSearchQuery, isSearchQueryTooLong } from '@/lib/searchQuery';

describe('clampSearchQuery（search_places 的 q ≤ 100 字）', () => {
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
