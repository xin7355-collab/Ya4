/**
 * 找攤位「分享招商清單」：按下時照現在的篩選條件重讀一次（最多 50 個場地），再讀這些場地的截止時刻與公告網址，整理成文字
 * （src/lib/shareText.ts）交給分享表單。
 *
 * 為什麼不用畫面上那份清單：它只有捲到過的那幾頁，也可能是昨天存在手機裡的；傳出去的截止日與公告要是現在的。
 * 兩個請求一前一後送（requestQueue 同時最多 2 個），只有按下按鈕才會送。
 */
import { mutationOptions, useMutation } from '@tanstack/react-query';

import { FIND_MAX_LIMIT } from '@/lib/findVenues';
import { recruitingListText } from '@/lib/shareText';
import { retryDelay, retryQuery } from '@/services/query/queryClient';
import { getVenueRepository, type VenueRepository } from '@/services/repositories';
import { shareText } from '@/services/share';
import type { FindVenuesFilters } from '@/types/domain';

export const NOTHING_TO_SHARE_NOTE = '剛剛重新確認過，這些招商都已經截止，沒有可以分享的。';

/** 招商清單的文字；一筆都不能報名時是 null */
export async function loadRecruitingListText(
  repo: Pick<VenueRepository, 'findVenues' | 'recruitmentNotices'>,
  filters: FindVenuesFilters,
  now: () => Date,
): Promise<string | null> {
  const venues = await repo.findVenues(filters, { limit: FIND_MAX_LIMIT });
  const notices = await repo.recruitmentNotices(venues.map((v) => v.id));
  return recruitingListText(venues, notices, now());
}

export const shareRecruitingListOptions = mutationOptions({
  mutationFn: async (filters: FindVenuesFilters) => {
    const text = await loadRecruitingListText(getVenueRepository(), filters, () => new Date());
    return text === null ? NOTHING_TO_SHARE_NOTE : shareText(text);
  },
  // 只是讀資料，重送不會有副作用：和查詢一樣重試（寫入的 mutation 預設不重試）
  retry: retryQuery,
  retryDelay,
});

/** mutate(filters)；data 是要顯示在按鈕下面的話（分享表單打開過就是 null） */
export const useShareRecruitingList = () => useMutation(shareRecruitingListOptions);
