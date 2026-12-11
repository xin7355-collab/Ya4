import { describe, expect, it } from '@jest/globals';

import { stallKeys, stallSearchQueryOptions } from '@/features/stalls/hooks';
import { parseStallQuery } from '@/lib/stallSearch';
import { shouldPersistQuery } from '@/services/query/queryClient';
import type { Query } from '@tanstack/react-query';

/**
 * 攤位營業項目 hooks：
 * - 「我要賣什麼」的查詢字不寫進手機（個人查詢不持久化，CLAUDE.md §7）；場地頁的攤位清單照場地頁一樣離線可看
 * - 寫法不同、結果相同的字共用一份快取（不重送）
 * - 不能送的字不查（DB 會回 PT400）
 */

const persisted = (queryKey: readonly unknown[]) =>
  shouldPersistQuery({ queryKey, meta: { persist: true }, state: { status: 'success', data: [] } } as unknown as Pick<
    Query,
    'queryKey' | 'meta' | 'state'
  >);

describe('持久化', () => {
  it('場地頁的攤位清單會持久化；「我要賣什麼」的查詢不會', () => {
    expect(persisted(stallKeys.venueLists('7b1c4a10-0002-4000-8000-000000000002'))).toBe(true);
    expect(persisted(stallKeys.search('地瓜球', null))).toBe(false);
  });

  it('「我要賣什麼」的查詢設定沒有標記持久化', () => {
    const opts = stallSearchQueryOptions(parseStallQuery('地瓜球'), null);
    expect(opts.meta).toBeUndefined();
  });
});

describe('查詢 key', () => {
  it('寫法不同、正規化後相同的字共用一個 key', () => {
    const key = (raw: string) => stallSearchQueryOptions(parseStallQuery(raw), '66000').queryKey;
    expect(key('台式香腸')).toEqual(key(' 臺式香腸 '));
    expect(key('Ｑ地瓜球')).toEqual(key('q地瓜球'));
    expect(key('地瓜球')).not.toEqual(key('地瓜'));
  });

  it('縣市不同是不同的 key；全國是空字串', () => {
    const q = parseStallQuery('地瓜球');
    expect(stallSearchQueryOptions(q, null).queryKey).toEqual(['stall-search', expect.any(String), '']);
    expect(stallSearchQueryOptions(q, '66000').queryKey).not.toEqual(stallSearchQueryOptions(q, null).queryKey);
  });

  it('場地清單的 key 不分大小寫', () => {
    expect(stallKeys.venueLists('7B1C4A10-0002-4000-8000-000000000002')).toEqual(stallKeys.venueLists('7b1c4a10-0002-4000-8000-000000000002'));
  });
});

describe('什麼時候查', () => {
  it('空白、只有標點、太長的字不查', () => {
    for (const raw of ['', '   ', '！？', '地'.repeat(41)]) {
      expect(stallSearchQueryOptions(parseStallQuery(raw), null).enabled).toBe(false);
    }
    expect(stallSearchQueryOptions(parseStallQuery('地瓜球'), null).enabled).toBe(true);
  });
});
