/**
 * 招商狀態的顯示判斷（台灣時間）。
 *
 * 資料庫存的狀態可能還是「招商中（open）」，但截止時刻已過（管理員還沒更新）：
 * 這時改顯示「可能已截止，請向主辦單位確認」，不再顯示「招商中」（APP_SPEC §4.4）。
 */
import { taipeiToday, isPast } from '@/lib/datetime';
import type { Recruitment, RecruitmentStatus } from '@/types/domain';

export type DisplayRecruitmentStatus = RecruitmentStatus | 'maybe_closed';

/** 是否「目前可報名」：open 或 always_open（find_venues 的 p_recruiting_only 規則） */
export function isRecruiting(status: RecruitmentStatus | null | undefined): boolean {
  return status === 'open' || status === 'always_open';
}

/** 場地有多筆招商時，卡片顯示哪一個狀態（與 v_venue_cards 相同的優先順序） */
const STATUS_PRIORITY: Readonly<Record<RecruitmentStatus, number>> = {
  open: 1,
  always_open: 2,
  not_announced: 3,
  full: 4,
  closed: 5,
};

export function venueRecruitmentStatus(
  recruitments: readonly Pick<Recruitment, 'status'>[],
): RecruitmentStatus | null {
  let best: RecruitmentStatus | null = null;
  for (const r of recruitments) {
    if (best == null || STATUS_PRIORITY[r.status] < STATUS_PRIORITY[best]) best = r.status;
  }
  return best;
}

export function effectiveRecruitmentStatus(
  r: Pick<Recruitment, 'status' | 'deadlineAt' | 'applyUntil'>,
  now: Date = new Date(),
): DisplayRecruitmentStatus {
  if (r.status !== 'open') return r.status;
  if (r.deadlineAt && isPast(r.deadlineAt, now)) return 'maybe_closed';
  // 報名期間上界不含：applyUntil 當天（台灣時間）起就已過期
  if (!r.deadlineAt && r.applyUntil && taipeiToday(now) >= r.applyUntil) return 'maybe_closed';
  return 'open';
}
