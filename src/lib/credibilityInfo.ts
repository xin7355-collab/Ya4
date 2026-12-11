/**
 * 可信度徽章的文字（APP_SPEC §5.4、DESIGN.md §5.6）。規則集中在這裡（有 jest 測試）；
 * 畫面元件（CredibilityBadge、CredibilityInfoSheet）只負責顯示。
 *
 * - 徽章旁寫確認「日期」（「11/02 確認」），不寫「9 天前確認」：同一頁的擷取日期、攤位費確認日期都寫日期，
 *   多久以前在說明裡另外寫（「2026/11/02（9 天前）」）。
 * - 不是今年的日期寫出年份（「2025/12/01 確認」）：只寫「12/01」會被當成今年的 12 月 1 日，看起來比實際新。
 * - 有一段時間沒確認（時效 aging）加一行小字；過時（stale／historical）直接換成「資料可能過時」徽章，不再加小字。
 * - 從未確認（沒有確認時間，或看不懂）一律「待驗證」＋「尚未確認」，不論驗證等級：沒有確認過就談不上「過時」
 *   （「資料可能過時」的說明是「距離上次確認已有一段時間」），也不能說誰確認過。開放資料寫入的場地都是這樣
 *   （內容政策頁：「收進來時先標「待驗證」」；ADR-0014 補充十五第 4 點）。以前照時效標（從未確認＝historical），
 *   開放資料寫入的場地全部變成橘色的「資料可能過時」。時效本身（computeFreshness、SQL freshness_of）不變：
 *   待更新清單照樣把從未確認的列出來處理。
 * - VoiceOver 念完整日期「可信度：官方確認，2026 年 11 月 2 日確認」：「11/02」念出來聽不出是日期，
 *   開頭的「可信度：」讓人知道這個「官方確認」講的是什麼。
 * - 場地頁的徽章點得開說明：等級意義、誰確認的、確認日期、這段資料的來源、這類資料多久算過時。
 */
import { DISCLAIMER_SHORT } from '@/constants/attribution';
import { CREDIBILITY } from '@/constants/kinds';
import { formatDate, formatSpokenDate, isDateOnly, taipeiToday } from '@/lib/datetime';
import {
  computeFreshness,
  credibilityLabel,
  formatDateTw,
  FRESHNESS_POLICIES,
  FRESHNESS_TEXT,
  verifiedAgo,
} from '@/lib/freshness';
import type {
  CredibilityLabel,
  DataSourceRef,
  FreshnessFactType,
  VerificationLevel,
} from '@/types/domain';

/** 場地頁徽章按鈕的提示（VoiceOver 念完名稱後念） */
export const CREDIBILITY_BADGE_HINT = '顯示這段資料是誰、什麼時候確認的，以及多久算過時';

/** 說明裡「多久算過時」那一句的資料名稱 */
export const FACT_TYPE_LABEL: Readonly<Record<FreshnessFactType, string>> = {
  venue_core: '場地基本資料',
  venue_session: '營業時段',
  stall_fee: '攤位費',
  recruitment: '招商',
};

/** 說明裡「誰確認的」（APP_SPEC §5.2 的「誰確認」欄）：過時的資料徽章只剩「資料可能過時」，這裡看得出當初是誰確認的 */
export const VERIFIED_BY: Readonly<Record<VerificationLevel, string>> = {
  official_confirmed: '主辦或管理單位（公告、書面或官方窗口回覆）',
  staff_verified: '本站人員（實地走訪或電話詢問）',
  community_reported: '使用者回報，經本站審核',
  unverified: '還沒有人確認（例如從開放資料或公告摘錄，尚未查證）',
};

/** 確認時間的台灣日期 'YYYY-MM-DD'；沒有或看不懂是 null（不顯示 NaN） */
function verifiedDate(verifiedAt: string | null | undefined): string | null {
  if (!verifiedAt) return null;
  const date = formatDateTw(verifiedAt);
  return isDateOnly(date) ? date : null;
}

export interface CredibilityView {
  label: CredibilityLabel;
  /** 徽章上的字（「官方確認」） */
  badgeText: string;
  /** 徽章旁的確認日期：今年「11/02 確認」、不是今年「2025/12/01 確認」、從未確認「尚未確認」 */
  dateText: string;
  /** 有一段時間沒確認時的小字「有一段時間未確認」；其他時候 null */
  agingText: string | null;
  /** 「可信度：官方確認，2026 年 11 月 2 日確認」（有小字時後面加「，有一段時間未確認」） */
  accessibilityLabel: string;
}

export function credibilityView(
  level: VerificationLevel,
  verifiedAt: string | null | undefined,
  factType: FreshnessFactType,
  now: Date,
): CredibilityView {
  const date = verifiedDate(verifiedAt);
  if (date === null) {
    // 從未確認：「待驗證」，不論等級與時效（見檔頭）
    const badgeText = CREDIBILITY.unverified.label;
    return {
      label: 'unverified',
      badgeText,
      dateText: '尚未確認',
      agingText: null,
      accessibilityLabel: `可信度：${badgeText}，尚未確認`,
    };
  }
  const freshness = computeFreshness(verifiedAt, factType, now);
  const label = credibilityLabel(level, freshness);
  const badgeText = CREDIBILITY[label].label;
  const agingText = freshness === 'aging' ? FRESHNESS_TEXT.aging : null;
  // 台灣日期的年份：12/31 晚上（UTC 還是同一天）確認、元旦查看，算去年
  const sameYear = date.slice(0, 4) === taipeiToday(now).slice(0, 4);
  const shown = formatDate(date);
  const dateText = `${sameYear ? shown.slice(5) : shown} 確認`;
  const spoken = [`可信度：${badgeText}`, `${formatSpokenDate(date)}確認`, agingText].filter(Boolean).join('，');
  return { label, badgeText, dateText, agingText, accessibilityLabel: spoken };
}

/** 「滿 30 天」「滿 1 年」：整年的門檻寫年（場地基本資料 365、730 天） */
function formatThreshold(days: number): string {
  return days % 365 === 0 ? `${days / 365} 年` : `${days} 天`;
}

/** 「攤位費確認後滿 30 天，會加上「有一段時間未確認」；滿 90 天改成「資料可能過時」。」（門檻與 DB freshness_policies 相同） */
export function stalenessRule(factType: FreshnessFactType): string {
  const p = FRESHNESS_POLICIES[factType];
  return (
    `${FACT_TYPE_LABEL[factType]}確認後滿 ${formatThreshold(p.staleAfterDays)}，會加上「${FRESHNESS_TEXT.aging}」；` +
    `滿 ${formatThreshold(p.alertAfterDays)}改成「${CREDIBILITY.outdated.label}」。`
  );
}

export interface CredibilityInfoRow {
  label: string;
  value: string;
}

export interface CredibilityInfo {
  /** 說明的標題（＝對話框的名稱）：「可信度：官方確認」 */
  title: string;
  /** 等級意義（kinds.ts 的 description） */
  meaning: string;
  /** 誰確認的、確認日期、來源（有才列）、多久算過時 */
  rows: CredibilityInfoRow[];
  /** 固定提醒：資訊僅供參考 */
  note: string;
}

/**
 * 點徽章看到的說明。source：這段資料的來源；null（沒有記錄來源）與 undefined（這次沒讀來源，例如舊快取）
 * 都不列這一行——列得出來的才列，不寫「沒有來源」冤枉那筆資料（與資料來源區 venueSources 同一條規則）。
 */
export function credibilityInfo(
  level: VerificationLevel,
  verifiedAt: string | null | undefined,
  factType: FreshnessFactType,
  source: DataSourceRef | null | undefined,
  now: Date,
): CredibilityInfo {
  const view = credibilityView(level, verifiedAt, factType, now);
  const date = verifiedDate(verifiedAt);
  const ago = verifiedAgo(verifiedAt, now);
  const rows: CredibilityInfoRow[] = [
    // 從未確認的不寫「主辦或管理單位」：徽章是「待驗證」，這裡也寫還沒有人確認（見檔頭）
    { label: '誰確認的', value: VERIFIED_BY[date ? level : 'unverified'] },
    { label: '確認日期', value: date ? `${formatDate(date)}（${ago}）` : '還沒有確認過' },
  ];
  if (source) rows.push({ label: '來源', value: source.title.trim() || '未命名的來源' });
  rows.push({ label: '多久算過時', value: stalenessRule(factType) });
  return {
    title: `可信度：${view.badgeText}`,
    meaning: CREDIBILITY[view.label].description,
    rows,
    note: DISCLAIMER_SHORT,
  };
}
