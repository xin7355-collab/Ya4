/**
 * 找攤位「分享招商清單」（src/features/venues/shareList.ts）：按下時重讀、讀到什麼交給 shareText.ts 整理。
 * 專案沒有元件測試工具，用 TanStack 的 MutationObserver 跑 useShareRecruitingList 用的同一組選項。
 * 文字長什麼樣子在 shareText.test.ts；畫面上按一次在 e2e `share.spec.ts`。
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { MutationObserver } from '@tanstack/react-query';

import { DEMO_VENUE_IDS } from '@/data/demo/venues';
import { loadRecruitingListText, NOTHING_TO_SHARE_NOTE, shareRecruitingListOptions } from '@/features/venues/shareList';
import { createQueryClient } from '@/services/query/queryClient';
import { setVenueRepositoryForTesting, type VenueRepository } from '@/services/repositories';
import { MockVenueRepository } from '@/services/repositories/mock';
import { RepositoryError } from '@/services/repositories/types';
import { shareText } from '@/services/share';
import type { FindVenuesFilters } from '@/types/domain';

jest.mock('@/services/share', () => ({ shareText: jest.fn() }));

const sent = jest.mocked(shareText);
const FILTERS: FindVenuesFilters = { recruitingOnly: true, includeUnknownLegal: true };
const BEFORE = new Date('2026-12-04T04:00:00Z');

const demoRepo = (now: Date) => new MockVenueRepository({ latencyMs: 0, now: () => now });

describe('loadRecruitingListText：重讀一次現在能報名的，不用畫面上捲到的那幾頁', () => {
  it('照現在的篩選條件一次讀 50 個，再用一個請求讀這些場地的公告', async () => {
    const repo = demoRepo(BEFORE);
    const find = jest.spyOn(repo, 'findVenues');
    const notices = jest.spyOn(repo, 'recruitmentNotices');
    const text = await loadRecruitingListText(repo, FILTERS, () => BEFORE);
    expect(find.mock.calls).toEqual([[FILTERS, { limit: 50 }]]);
    const listed = await repo.findVenues(FILTERS, { limit: 50 });
    expect(notices.mock.calls).toEqual([[listed.map((v) => v.id)]]);
    for (const v of listed) expect(text).toContain(v.name);
    expect(text).toContain('12/10（四）17:00 截止\nhttps://example.com/demo-apply');
  });

  it('現在幾點在讀完之後才看：讀的時候剛好截止的不列', async () => {
    const xitun: FindVenuesFilters = { ...FILTERS, districtCode: '66000060' };
    const repo = demoRepo(BEFORE);
    expect((await repo.findVenues(xitun)).map((v) => v.id)).toEqual([DEMO_VENUE_IDS.xitunFair]);
    expect(await loadRecruitingListText(repo, xitun, () => new Date('2026-12-10T08:59:59Z'))).toContain('17:00 截止');
    expect(await loadRecruitingListText(repo, xitun, () => new Date('2026-12-10T09:00:00Z'))).toBeNull();
  });
});

describe('按下「分享招商清單」', () => {
  const client = createQueryClient();
  const press = (filters: FindVenuesFilters) =>
    new MutationObserver(client, { ...shareRecruitingListOptions, retryDelay: 0 }).mutate(filters);

  beforeEach(() => {
    sent.mockReset();
    sent.mockResolvedValue(null);
  });
  afterEach(() => {
    setVenueRepositoryForTesting(null);
    client.clear();
  });

  it('整理好的文字交給分享表單；要不要說話照分享的結果', async () => {
    setVenueRepositoryForTesting(demoRepo(BEFORE));
    expect(await press(FILTERS)).toBeNull();
    expect(sent.mock.calls).toEqual([[expect.stringContaining('正在招攤位的場地（')]]);
    sent.mockResolvedValue('已拷貝，可以貼到 LINE 或其他地方。');
    expect(await press(FILTERS)).toBe('已拷貝，可以貼到 LINE 或其他地方。');
  });

  it('重讀之後一筆都不能報名：說都截止了，不打開分享表單', async () => {
    setVenueRepositoryForTesting(demoRepo(BEFORE));
    expect(await press({ ...FILTERS, districtCode: '66000999' })).toBe(NOTHING_TO_SHARE_NOTE);
    expect(sent).not.toHaveBeenCalled();
  });

  it('暫時連不上會自己再試；條件不合格（4xx）、請求太頻繁（PT429）不重試，也不打開分享表單', async () => {
    const attempt = async (error: RepositoryError) => {
      let calls = 0;
      const findVenues: VenueRepository['findVenues'] = async () => {
        calls += 1;
        throw error;
      };
      setVenueRepositoryForTesting({ findVenues } as VenueRepository);
      await expect(press(FILTERS)).rejects.toBe(error);
      return calls;
    };
    expect(await attempt(new RepositoryError('讀取找攤位失敗', 503, null))).toBe(4);
    expect(await attempt(new RepositoryError('讀取找攤位失敗', 400, 'PT400'))).toBe(1);
    expect(await attempt(new RepositoryError('讀取找攤位失敗', 429, 'PT429'))).toBe(1);
    expect(sent).not.toHaveBeenCalled();
  });
});
