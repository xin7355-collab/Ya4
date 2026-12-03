/**
 * 場地管理頁的招商清單（純函式）：排序、實際狀態、報名期間與截止摘要、報名方式摘要、幾天前確認，
 * 以及招商這一項還沒達到上線門檻時，下一步該怎麼做。
 *
 * - 狀態一律用「實際狀態」（與公開頁、v_venue_cards 同一條規則）：資料庫寫「招商中」但期限已過的，
 *   公開頁已經顯示「已截止」；這裡另外標 autoClosed，提醒按「更新這筆」改成已截止或已額滿。
 * - 排序：實際狀態的優先順序（招商中 → 常態招商 → 尚未公告 → 已額滿 → 已截止），同一組保持原本順序。
 * - 已截止、已額滿的那一期不用再確認：不加「（要更新）」、不用警告色。上線門檻看的是整個場地最新的
 *   確認時間（factStatesOfVenue），不是每一筆都要新。
 */
import { isVerifiedStale, verifiedAgoText, type FactState } from '@/lib/adminVenueList';
import { formatDateRange, formatDeadline } from '@/lib/datetime';
import {
  APPLY_METHOD_LABEL,
  SELECTION_LABEL,
  STATUS_PRIORITY,
  effectiveRecruitmentStatus,
  isAutoClosed,
} from '@/lib/recruitment';
import type { Recruitment, RecruitmentStatus } from '@/types/domain';

export interface ManagedRecruitmentRow {
  id: string;
  /** 實際狀態（畫面用 RECRUITMENT_STATUS 顯示文字與顏色） */
  status: RecruitmentStatus;
  /** 資料庫寫「招商中」，但期限已過、公開頁顯示「已截止」 */
  autoClosed: boolean;
  /** 「報名 2026/12/10 至 2026/12/30」；沒有報名期間是 null */
  period: string | null;
  /** 「12/30（三）17:00 截止，還剩 27 天」；沒有截止時間是 null */
  deadline: string | null;
  /** 「線上表單・抽籤・名額 30 攤」；都沒填是 null */
  meta: string | null;
  /** 「3 天前確認」「45 天前確認（要更新）」 */
  verified: string;
  /** 要更新（警告色）：還沒結束的那一期、超過 30 天沒確認 */
  stale: boolean;
}

export function managedRecruitmentRows(list: readonly Recruitment[], now: Date = new Date()): ManagedRecruitmentRow[] {
  // sort 是穩定排序：同一組內保持原本順序
  return list
    .map((r) => ({ r, s: effectiveRecruitmentStatus(r, now) }))
    .sort((a, b) => STATUS_PRIORITY[a.s] - STATUS_PRIORITY[b.s])
    .map(({ r, s }): ManagedRecruitmentRow => {
      const done = s === 'closed' || s === 'full';
      const range = formatDateRange(r.applyFrom, r.applyUntil);
      const meta = [
        r.applyMethod ? APPLY_METHOD_LABEL[r.applyMethod] : null,
        r.selection ? SELECTION_LABEL[r.selection] : null,
        r.quota != null ? `名額 ${r.quota} 攤` : null,
      ]
        .filter(Boolean)
        .join('・');
      return {
        id: r.id,
        status: s,
        autoClosed: isAutoClosed(r, now),
        period: range ? `報名 ${range}` : null,
        deadline: r.deadlineAt ? formatDeadline(r.deadlineAt, now) : null,
        meta: meta || null,
        verified: verifiedAgoText(r.verifiedAt, now, !done),
        stale: !done && isVerifiedStale(r.verifiedAt, now),
      };
    });
}

/** 招商這一項沒達到上線門檻時的下一步（已達到回傳 null） */
export function recruitmentGateHint(state: FactState): string | null {
  switch (state) {
    case 'missing':
      return '還沒有招商資料。現在沒在招商也記一筆（例：選「尚未公告」），才看得出是查過了、不是漏了。';
    case 'stale':
      return '招商資料超過 30 天沒確認：有新的一期就新增；沒有的話，按上面的「確認資料仍正確」勾選最新那筆（內容有變就按那筆的「更新這筆」）。';
    default:
      return null;
  }
}
