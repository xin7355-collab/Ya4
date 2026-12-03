/**
 * 場地管理頁的營業時段清單（純函式）：排序、狀態（已結束／還沒開始）、期間、幾天前確認、能不能修改。
 *
 * 與公開場地頁（components/venue/SessionList）不同：這裡要看的是「資料新不新」，所以顯示「N 天前確認（要更新）」
 * 而不是「營業中」；已結束的時段也列出來（改時間後留下的舊時段、不開了的時段），標「已結束」、排在最後。
 * - 排序：目前有效 → 還沒開始 → 已結束；同一組內保持原本順序（repository 依開始時間）。
 * - 已結束的不算進上線門檻，也不用再確認：不顯示「（要更新）」、不用警告色。
 * - 有期間的才寫期間（改過時間、或設定了最後一天才會有）：同一個時段改過時間會有已結束、現行、還沒開始好幾段，
 *   要看得出哪一段是哪一段；沒有限定期間的不寫，清單不會每一列都多一行「沒有限定」。
 * - 「修改／結束這個時段」只給現行與還沒開始的（canEditSession）；已結束的是歷史紀錄，不給改也不用解釋（徽章已經寫）。
 */
import { isPeriodEnded, isVerifiedStale, verifiedAgoText } from '@/lib/adminVenueList';
import { formatDateRange, taipeiToday } from '@/lib/datetime';
import { formatRecurrence, formatTimeRange } from '@/lib/schedule';
import { canEditSession } from '@/lib/sessionReplace';
import type { SessionType, VenueSession } from '@/types/domain';

export type ManagedSessionBadge = { kind: 'ended'; label: string } | { kind: 'future'; label: string };

export interface ManagedSessionRow {
  id: string;
  sessionType: SessionType;
  /** 「每週六、日・17:00–翌日01:00」 */
  schedule: string;
  note: string | null;
  /** 已結束、或還沒開始；目前有效是 null */
  badge: ManagedSessionBadge | null;
  /** 「期間：2026/06/01 至 2026/12/31」「期間：2027/01/01 起」；沒有限定期間是 null */
  period: string | null;
  /** 「3 天前確認」「45 天前確認（要更新）」 */
  verified: string;
  /** 要更新（警告色）：目前有效或還沒開始、超過 30 天沒確認 */
  stale: boolean;
  /** 顯示「修改／結束這個時段」 */
  editable: boolean;
}

export function managedSessionRows(sessions: readonly VenueSession[], now: Date = new Date()): ManagedSessionRow[] {
  const today = taipeiToday(now);
  const rank = (s: VenueSession) => (isPeriodEnded(s, now) ? 2 : s.validFrom !== null && s.validFrom > today ? 1 : 0);
  // sort 是穩定排序：同一組內保持原本順序
  return sessions
    .map((s) => ({ s, r: rank(s) }))
    .sort((a, b) => a.r - b.r)
    .map(({ s, r }): ManagedSessionRow => {
      const ended = r === 2;
      const range = formatDateRange(s.validFrom, s.validUntil);
      return {
        id: s.id,
        sessionType: s.sessionType,
        schedule: `${formatRecurrence(s.recurrence)}・${formatTimeRange(s.opensAt, s.closesAt, s.closesNextDay)}`,
        note: s.note?.trim() ? s.note : null,
        badge: ended ? { kind: 'ended', label: '已結束' } : r === 1 ? { kind: 'future', label: '還沒開始' } : null,
        period: range ? `期間：${range}` : null,
        verified: verifiedAgoText(s.verifiedAt, now, !ended),
        stale: !ended && isVerifiedStale(s.verifiedAt, now),
        editable: canEditSession(s, now),
      };
    });
}
