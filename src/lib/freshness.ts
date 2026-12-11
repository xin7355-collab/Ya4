/**
 * 資料時效計算（與 DB freshness_policies 相同門檻；時效不存欄位，一律即時計算）。
 *
 * 以「距上次確認（verified_at）的天數」對照政策的三個門檻：
 *   天數 < staleAfter                 → fresh（近期確認）
 *   staleAfter ≤ 天數 < alertAfter     → aging（開始老化，後台提醒重新確認）
 *   alertAfter ≤ 天數 < historicalAfter → stale（資料可能過時）
 *   天數 ≥ historicalAfter 或從未確認    → historical（僅供參考的歷史資料）
 *
 * 從未確認算 historical，是給待更新清單用的（要先處理）；畫面上的徽章不照這個標：從未確認的顯示「待驗證」，
 * 不是「資料可能過時」（credibilityInfo.ts 的 credibilityView）。
 */
import { diffDays, isDateOnly, taipeiToday } from '@/lib/datetime';
import type {
  CredibilityLabel,
  Freshness,
  FreshnessFactType,
  VerificationLevel,
} from '@/types/domain';

export interface FreshnessPolicy {
  staleAfterDays: number;
  alertAfterDays: number;
  historicalAfterDays: number;
}

/** 與 supabase/seed/02_reference_data.sql 的 freshness_policies 一致 */
export const FRESHNESS_POLICIES: Readonly<Record<FreshnessFactType, FreshnessPolicy>> = {
  venue_core: { staleAfterDays: 365, alertAfterDays: 730, historicalAfterDays: 1095 },
  venue_session: { staleAfterDays: 90, alertAfterDays: 180, historicalAfterDays: 365 },
  stall_fee: { staleAfterDays: 30, alertAfterDays: 90, historicalAfterDays: 180 },
  recruitment: { staleAfterDays: 14, alertAfterDays: 30, historicalAfterDays: 90 },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** 兩個時間點相差的天數（無條件捨去；未來日期視為 0 天） */
export function daysSince(verifiedAt: string | Date, now: Date): number {
  const t = typeof verifiedAt === 'string' ? Date.parse(verifiedAt) : verifiedAt.getTime();
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((now.getTime() - t) / DAY_MS));
}

export function computeFreshness(
  verifiedAt: string | Date | null | undefined,
  policy: FreshnessPolicy | FreshnessFactType,
  now: Date,
): Freshness {
  const p = typeof policy === 'string' ? FRESHNESS_POLICIES[policy] : policy;
  if (verifiedAt == null) return 'historical';
  const days = daysSince(verifiedAt, now);
  if (!Number.isFinite(days)) return 'historical';
  if (days < p.staleAfterDays) return 'fresh';
  if (days < p.alertAfterDays) return 'aging';
  if (days < p.historicalAfterDays) return 'stale';
  return 'historical';
}

/**
 * 前端四種標籤：官方確認／近期確認／待驗證／資料可能過時。
 * - 時效 stale/historical 一律「資料可能過時」（即使曾經官方確認）。只適用確認過的資料：
 *   從未確認的徽章走 credibilityView（「待驗證」），不要拿 computeFreshness 的 historical 來這裡判斷
 * - official_confirmed → 官方確認
 * - staff_verified → 近期確認
 * - community_reported / unverified → 待驗證
 */
export function credibilityLabel(
  level: VerificationLevel,
  freshness: Freshness,
): CredibilityLabel {
  if (freshness === 'stale' || freshness === 'historical') return 'outdated';
  if (level === 'official_confirmed') return 'official';
  if (level === 'staff_verified') return 'recent';
  return 'unverified';
}

export const CREDIBILITY_TEXT: Readonly<Record<CredibilityLabel, string>> = {
  official: '官方確認',
  recent: '近期確認',
  unverified: '待驗證',
  outdated: '資料可能過時',
};

export const FRESHNESS_TEXT: Readonly<Record<Freshness, string>> = {
  fresh: '近期確認',
  aging: '有一段時間未確認',
  stale: '資料可能過時',
  historical: '歷史資料，僅供參考',
};

/**
 * 確認時間距今多久：「今天」「3 天前」「約 2 個月前」「約 2 年前」；沒有確認時間或看不懂是 null。
 *
 * 用**台灣日曆日**相減（ADV-06）：昨晚 23:00 確認、今早查看是「1 天前」，與同一頁顯示的確認日期
 * （formatDateTw）一致。時效等級（computeFreshness）仍用經過時間，與 DB `now() - verified_at` 相同，兩者刻意不同。
 */
export function verifiedAgo(verifiedAt: string | null | undefined, now: Date): string | null {
  if (!verifiedAt) return null;
  const verifiedDate = formatDateTw(verifiedAt);
  if (!isDateOnly(verifiedDate)) return null;
  // 時鐘誤差造成的未來時間視為今天
  const days = Math.max(0, diffDays(verifiedDate, taipeiToday(now)));
  if (days === 0) return '今天';
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `約 ${Math.floor(days / 30)} 個月前`;
  return `約 ${Math.floor(days / 365)} 年前`;
}

/** 「今天確認」「3 天前確認」「約 2 個月前確認」；沒有確認時間是「尚未確認」（管理畫面的說明句用） */
export function formatVerifiedAgo(verifiedAt: string | null | undefined, now: Date): string {
  const ago = verifiedAgo(verifiedAt, now);
  return ago ? `${ago}確認` : '尚未確認';
}

/** timestamptz → 'YYYY-MM-DD'（台灣時間）；已是全天性日期字串就原樣回傳（不經 Date 解析） */
export function formatDateTw(iso: string | null | undefined): string {
  if (!iso) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = new Date(t + 8 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
