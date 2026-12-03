/**
 * 場地管理頁的攤位費清單（純函式）：排序、狀態（已結束／未來才開始）、費用摘要、有沒有電水的文字、幾天前確認。
 *
 * 與公開場地頁（components/venue/FeeModule）不同：這裡要看的是「資料新不新、缺什麼」，
 * 所以不算每營業日估算，改顯示「N 天前確認（要更新）」。
 * - 排序：目前有效 → 未來才開始 → 已結束；同一組內保持原本順序（repository 依確認時間新到舊）。
 * - 已結束的方案（改價後留下的舊方案）不算進上線門檻，也不用再確認：不顯示「（要更新）」、不用警告色。
 * - 有沒有電、水用跟公開頁一樣的字（有電／無電／電：未提供資料），不知道不寫成「無」。
 */
import { isPeriodEnded, isVerifiedStale, verifiedAgoText } from '@/lib/adminVenueList';
import { formatDate } from '@/lib/datetime';
import { FEE_COMPONENT_LABEL, GOODS_SCOPE_LABEL, formatComponentAmount, planRestrictions, planUtilities } from '@/lib/fee';
import { toTaipeiClock } from '@/lib/schedule';
import type { StallFeePlan } from '@/types/domain';

/** 摘要最多列幾項費用，其餘寫「等 N 項」 */
export const FEE_SUMMARY_MAX_ITEMS = 3;

export type ManagedFeePlanBadge = { kind: 'ended'; label: string } | { kind: 'future'; label: string };

export interface ManagedFeePlanRow {
  id: string;
  title: string;
  /** 品項範圍・尺寸・尺寸說明 */
  meta: string;
  /** 已結束、或未來才開始（「2026/12/20 起」）；目前有效是 null */
  badge: ManagedFeePlanBadge | null;
  /** 「攤位租金 NT$3,000／月、清潔費 NT$50／日 等 5 項」 */
  fees: string;
  /** 「有電・水：未提供資料」 */
  utilities: string;
  restrictions: string | null;
  /** 「3 天前確認」「45 天前確認（要更新）」 */
  verified: string;
  /** 要更新（警告色）：目前有效或未來才開始、超過 30 天沒確認 */
  stale: boolean;
}

export function feeSummaryText(plan: Pick<StallFeePlan, 'components'>): string {
  const n = plan.components.length;
  if (n === 0) return '沒有費用項目';
  const shown = plan.components
    .slice(0, FEE_SUMMARY_MAX_ITEMS)
    .map((c) => `${FEE_COMPONENT_LABEL[c.component]} ${formatComponentAmount(c)}`)
    .join('、');
  return n > FEE_SUMMARY_MAX_ITEMS ? `${shown} 等 ${n} 項` : shown;
}

export function managedFeePlanRows(plans: readonly StallFeePlan[], now: Date = new Date()): ManagedFeePlanRow[] {
  const today = toTaipeiClock(now).date;
  const rank = (p: StallFeePlan) => (isPeriodEnded(p, now) ? 2 : p.validFrom !== null && p.validFrom > today ? 1 : 0);
  // sort 是穩定排序：同一組內保持原本順序
  return plans
    .map((p) => ({ p, r: rank(p) }))
    .sort((a, b) => a.r - b.r)
    .map(({ p, r }): ManagedFeePlanRow => {
      const ended = r === 2;
      const size = p.stallWidthM && p.stallDepthM ? `${p.stallWidthM}×${p.stallDepthM} 公尺` : null;
      return {
        id: p.id,
        title: p.planLabel,
        meta: [GOODS_SCOPE_LABEL[p.goodsScope], size, p.sizeNote].filter(Boolean).join('・'),
        badge: ended
          ? { kind: 'ended', label: '已結束' }
          : r === 1
            ? { kind: 'future', label: `${formatDate(p.validFrom)} 起` }
            : null,
        fees: feeSummaryText(p),
        utilities: planUtilities(p)
          .map((u) => u.label)
          .join('・'),
        restrictions: planRestrictions(p),
        verified: verifiedAgoText(p.verifiedAt, now, !ended),
        stale: !ended && isVerifiedStale(p.verifiedAt, now),
      };
    });
}
