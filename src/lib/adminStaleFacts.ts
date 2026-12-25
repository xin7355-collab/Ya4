/**
 * App「待更新清單」的顯示邏輯（純函式）。
 *
 * - 資料來自 admin_stale_facts（migration 20261203000008）：已發佈場地裡該重新確認的每一筆事實，最久沒確認的
 *   排最前面。哪些算「要更新」只在伺服器決定（private.stale_facts，與管理首頁的待更新數同一份），App 不另算一份，
 *   只把每一列寫成看得懂的字；各類的線（天）也用回傳的 due_days，說明文字不寫死第二份。
 * - 回傳格式不對就丟錯（不默默顯示空清單）；但只有某個時段的營業日寫法 App 看不懂時，只那一行寫「看不懂」，
 *   不讓整份清單打不開（匯入的舊資料，寫法可能比表單多）。
 * - 「場地頁已標『資料可能過時』」用伺服器算的 freshness（新鮮度政策的線）：與攤販在場地頁看到的可信度徽章同一個
 *   判斷（確認過、而且 stale／historical → 資料可能過時；從未確認的在場地頁是「待驗證」，credibilityView）。
 *   它跟清單的線不同：例如 31–89 天沒確認的時段在清單上，但場地頁還是「近期確認」，所以只在真的已經標過時的
 *   那幾筆提醒，不嚇人。
 */
import { RECRUITMENT_STATUS, SESSION_TYPES } from '@/constants/kinds';
import { FACT_WINDOW_DAYS, verifiedAgoText } from '@/lib/adminVenueList';
import { addDays, formatDate, formatTaipeiDateTime, isDateOnly } from '@/lib/datetime';
import { GOODS_SCOPE_LABEL } from '@/lib/fee';
import { CREDIBILITY_TEXT } from '@/lib/freshness';
import { formatSessionWhen, formatTimeRange } from '@/lib/schedule';
import { recurrenceFromPayload } from '@/lib/sessionInput';
import type {
  Freshness,
  FreshnessFactType,
  GoodsScope,
  Recurrence,
  RecruitmentStatus,
  SessionType,
} from '@/types/domain';

/** 待更新的四類（鍵與 freshness_policies、admin_confirm_fact 相同） */
export type StaleFactType = FreshnessFactType;
/** overdue＝超過線沒確認；latest_closed＝場地只剩已截止／已額滿的招商，最近確認的那一筆也超過 30 天 */
export type StaleWhy = 'overdue' | 'latest_closed';
/** 篩選：null＝全部 */
export type StaleFilter = StaleFactType | null;

/** 篩選與說明的順序：上線門檻的三類在前（與場地清單相同），場地基本資料最後 */
export const STALE_FACT_TYPES: readonly StaleFactType[] = ['venue_session', 'stall_fee', 'recruitment', 'venue_core'];

export const STALE_FACT_LABELS: Readonly<Record<StaleFactType, string>> = {
  venue_core: '場地基本資料',
  venue_session: '營業時段',
  stall_fee: '攤位費',
  recruitment: '招商',
};

/** 篩選按鈕上的短字（手機寬度 320 也放得下五個） */
const STALE_FACT_SHORT: Readonly<Record<StaleFactType, string>> = {
  venue_core: '基本資料',
  venue_session: '時段',
  stall_fee: '攤費',
  recruitment: '招商',
};

/** 一次讀 30 筆（與場地清單相同；伺服器上限 50） */
export const STALE_FACTS_PAGE_SIZE = 30;

interface StaleBase {
  id: string;
  venueId: string;
  venueShortId: string;
  venueName: string;
  districtName: string | null;
  verifiedAt: string | null;
  freshness: Freshness;
  /** 這一筆的線：超過幾天沒確認就要更新 */
  dueDays: number;
  why: StaleWhy;
}

export interface StaleSessionDetail {
  sessionType: SessionType;
  /** App 看不懂的營業日寫法 → null（只影響這一行的文字） */
  recurrence: Recurrence | null;
  /** 'HH:MM' */
  opensAt: string | null;
  closesAt: string | null;
  closesNextDay: boolean;
}

export interface StaleFeeDetail {
  planLabel: string;
  goodsScope: GoodsScope;
}

export interface StaleRecruitmentDetail {
  /** 實際狀態（過了截止的「招商中」是已截止，與攤販看到的相同） */
  status: RecruitmentStatus;
  /** 報名期間的結束日（不含）；沒有報名期間或沒有結束日是 null */
  applyUntil: string | null;
  deadlineAt: string | null;
}

export type StaleFactItem =
  | (StaleBase & { factType: 'venue_core'; detail: null })
  | (StaleBase & { factType: 'venue_session'; detail: StaleSessionDetail })
  | (StaleBase & { factType: 'stall_fee'; detail: StaleFeeDetail })
  | (StaleBase & { factType: 'recruitment'; detail: StaleRecruitmentDetail });

export type StaleCounts = Readonly<Record<StaleFactType | 'total', number>>;
export type StaleDueDays = Readonly<Record<StaleFactType, number>>;

export interface StaleFactsPage {
  countyCode: string;
  /** 篩選後的筆數 */
  total: number;
  limit: number;
  offset: number;
  /** 四類的筆數與合計：不受篩選、分頁影響（篩選按鈕上的數字） */
  counts: StaleCounts;
  /** 各類的線（天） */
  dueDays: StaleDueDays;
  items: StaleFactItem[];
}

export class StaleFactsFormatError extends Error {
  constructor() {
    super('待更新清單的回傳格式不對');
    this.name = 'StaleFactsFormatError';
  }
}

// Record 而不是陣列：資料庫新增類別、原因或新鮮度時，TypeScript 會要求這裡一起補上
const TYPE_SET: Readonly<Record<StaleFactType, true>> = {
  venue_core: true,
  venue_session: true,
  stall_fee: true,
  recruitment: true,
};
const WHY_SET: Readonly<Record<StaleWhy, true>> = { overdue: true, latest_closed: true };
const FRESHNESS_SET: Readonly<Record<Freshness, true>> = { fresh: true, aging: true, stale: true, historical: true };

const isKey = <T extends string>(set: Readonly<Record<T, unknown>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const posInt = (v: unknown): v is number => nonNegInt(v) && v > 0;
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new StaleFactsFormatError();
  return v as Record<string, unknown>;
}

/** 'HH:MM' 或 null；其他（格式不對）回傳 undefined */
function time(v: unknown): string | null | undefined {
  if (v === null) return null;
  return typeof v === 'string' && HHMM_RE.test(v) ? v : undefined;
}

function parseItem(raw: unknown): StaleFactItem {
  const r = obj(raw);
  if (
    !isKey(TYPE_SET, r.fact_type) ||
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    typeof r.venue_id !== 'string' ||
    !UUID_RE.test(r.venue_id) ||
    typeof r.venue_short_id !== 'string' ||
    typeof r.venue_name !== 'string' ||
    !strOrNull(r.district_name) ||
    !strOrNull(r.verified_at) ||
    !isKey(FRESHNESS_SET, r.freshness) ||
    !posInt(r.due_days) ||
    !isKey(WHY_SET, r.why)
  ) {
    throw new StaleFactsFormatError();
  }
  const base: StaleBase = {
    id: r.id,
    venueId: r.venue_id,
    venueShortId: r.venue_short_id,
    venueName: r.venue_name,
    districtName: r.district_name,
    verifiedAt: r.verified_at,
    freshness: r.freshness,
    dueDays: r.due_days,
    why: r.why,
  };
  switch (r.fact_type) {
    case 'venue_core':
      if (r.detail !== null) throw new StaleFactsFormatError();
      return { ...base, factType: 'venue_core', detail: null };
    case 'venue_session': {
      const d = obj(r.detail);
      const opensAt = time(d.opens_at);
      const closesAt = time(d.closes_at);
      if (
        !isKey(SESSION_TYPES, d.session_type) ||
        opensAt === undefined ||
        closesAt === undefined ||
        typeof d.closes_next_day !== 'boolean'
      ) {
        throw new StaleFactsFormatError();
      }
      return {
        ...base,
        factType: 'venue_session',
        detail: {
          sessionType: d.session_type,
          recurrence: recurrenceFromPayload(d.recurrence),
          opensAt,
          closesAt,
          closesNextDay: d.closes_next_day,
        },
      };
    }
    case 'stall_fee': {
      const d = obj(r.detail);
      if (typeof d.plan_label !== 'string' || !isKey(GOODS_SCOPE_LABEL, d.goods_scope)) throw new StaleFactsFormatError();
      return { ...base, factType: 'stall_fee', detail: { planLabel: d.plan_label, goodsScope: d.goods_scope } };
    }
    case 'recruitment': {
      const d = obj(r.detail);
      if (
        !isKey(RECRUITMENT_STATUS, d.status) ||
        !(d.apply_until === null || isDateOnly(d.apply_until as string | null)) ||
        !strOrNull(d.deadline_at)
      ) {
        throw new StaleFactsFormatError();
      }
      return {
        ...base,
        factType: 'recruitment',
        detail: { status: d.status, applyUntil: d.apply_until as string | null, deadlineAt: d.deadline_at },
      };
    }
  }
}

function parseCounts(v: unknown): StaleCounts {
  const r = obj(v);
  const keys: readonly (StaleFactType | 'total')[] = [...STALE_FACT_TYPES, 'total'];
  if (!keys.every((k) => nonNegInt(r[k]))) throw new StaleFactsFormatError();
  return {
    venue_core: r.venue_core as number,
    venue_session: r.venue_session as number,
    stall_fee: r.stall_fee as number,
    recruitment: r.recruitment as number,
    total: r.total as number,
  };
}

function parseDueDays(v: unknown): StaleDueDays {
  const r = obj(v);
  if (!STALE_FACT_TYPES.every((k) => posInt(r[k]))) throw new StaleFactsFormatError();
  return {
    venue_core: r.venue_core as number,
    venue_session: r.venue_session as number,
    stall_fee: r.stall_fee as number,
    recruitment: r.recruitment as number,
  };
}

/** admin_stale_facts 的回傳 → 清單頁（格式不對就丟錯，不默默顯示空清單） */
export function parseStaleFactsPage(raw: unknown): StaleFactsPage {
  const r = obj(raw);
  if (
    typeof r.county_code !== 'string' ||
    !nonNegInt(r.total) ||
    !nonNegInt(r.limit) ||
    !nonNegInt(r.offset) ||
    !Array.isArray(r.items)
  ) {
    throw new StaleFactsFormatError();
  }
  return {
    countyCode: r.county_code,
    total: r.total,
    limit: r.limit,
    offset: r.offset,
    counts: parseCounts(r.counts),
    dueDays: parseDueDays(r.due_days),
    items: r.items.map(parseItem),
  };
}

/** 下一頁從哪裡開始；沒有下一頁回傳 undefined（給 useInfiniteQuery） */
export function nextStaleFactsOffset(page: StaleFactsPage): number | undefined {
  // 這一頁是空的就停：確認掉幾筆之後資料變少，不會一直要同一頁
  if (page.items.length === 0) return undefined;
  const next = page.offset + page.items.length;
  return next < page.total ? next : undefined;
}

/** 這一筆在清單裡的鍵（不同類別的 id 不會重複，但不靠這個假設） */
export function staleFactKey(item: Pick<StaleFactItem, 'factType' | 'id'>): string {
  return `${item.factType}:${item.id}`;
}

/** 多頁合併；翻頁之間有人確認或新增了資料，同一筆可能出現在兩頁，只留第一次 */
export function mergeStaleFactsPages(pages: readonly StaleFactsPage[]): StaleFactItem[] {
  const seen = new Set<string>();
  const out: StaleFactItem[] = [];
  for (const p of pages) {
    for (const item of p.items) {
      const key = staleFactKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

/** 同樣天數的類別寫在一起：「營業時段、攤位費 30 天，招商 14 天，場地基本資料 365 天」 */
export function staleDueText(due: StaleDueDays): string {
  const groups: { days: number; labels: string[] }[] = [];
  for (const t of STALE_FACT_TYPES) {
    const g = groups.find((x) => x.days === due[t]);
    if (g) g.labels.push(STALE_FACT_LABELS[t]);
    else groups.push({ days: due[t], labels: [STALE_FACT_LABELS[t]] });
  }
  return groups.map((g) => `${g.labels.join('、')} ${g.days} 天`).join('，');
}

/** 清單上方的說明：怎麼排、哪些會列出、點了之後做什麼 */
export function staleIntro(due: StaleDueDays): string[] {
  return [
    `最久沒確認的排最前面。超過這些天數沒確認就會列出：${staleDueText(due)}。`,
    `已截止或已額滿的招商不用定期確認；場地沒有在進行的招商、最近一筆又超過 ${FACT_WINDOW_DAYS} 天沒確認，才列出那一筆，提醒你問問有沒有下一期。`,
    '點一下打開場地管理頁：內容沒變就按「確認資料仍正確」，有變就修改那一筆。',
  ];
}

/** 篩選按鈕：「全部 14」「時段 5」…；還沒讀到數量時只有文字 */
export function staleFilterOptions(counts: StaleCounts | null): { value: StaleFilter; label: string }[] {
  const n = (k: StaleFactType | 'total') => (counts ? ` ${counts[k]}` : '');
  return [
    { value: null, label: `全部${n('total')}` },
    ...STALE_FACT_TYPES.map((t) => ({ value: t, label: `${STALE_FACT_SHORT[t]}${n(t)}` })),
  ];
}

/** 清單上方的筆數 */
export function staleSummary(total: number, filter: StaleFilter): string {
  if (filter === null) return `共 ${total} 筆要重新確認（不含草稿與示意資料）`;
  return `${STALE_FACT_LABELS[filter]} ${total} 筆要重新確認`;
}

/** 清單是空的時候（規格：待更新清單空 →「全部都在期限內確認過」） */
export function staleEmptyText(filter: StaleFilter, due: StaleDueDays | null): { title: string; message: string } {
  if (filter !== null) {
    return { title: `${STALE_FACT_LABELS[filter]}都在期限內確認過`, message: '換個類別看看。' };
  }
  return {
    title: '全部都在期限內確認過',
    message: due
      ? `${staleDueText(due)}內都確認過了。草稿和示意資料不列在這裡。`
      : '草稿和示意資料不列在這裡。',
  };
}

function sessionText(d: StaleSessionDetail): string {
  const when = d.recurrence
    ? formatSessionWhen({ recurrence: d.recurrence, opensAt: d.opensAt, closesAt: d.closesAt, closesNextDay: d.closesNextDay })
    : `營業日的寫法 App 看不懂（請在場地管理頁查看）・${formatTimeRange(d.opensAt, d.closesAt, d.closesNextDay)}`;
  return `${STALE_FACT_LABELS.venue_session}：${SESSION_TYPES[d.sessionType].label}・${when}`;
}

function recruitmentText(d: StaleRecruitmentDetail, why: StaleWhy): string {
  const status = RECRUITMENT_STATUS[d.status].label;
  const head = `${STALE_FACT_LABELS.recruitment}：${status}${why === 'latest_closed' ? '（最近的一期）' : ''}`;
  const parts = [head];
  // applyUntil 是不含的結束日：顯示最後一天
  if (d.applyUntil) parts.push(`報名到 ${formatDate(addDays(d.applyUntil, -1))}`);
  if (d.deadlineAt) parts.push(`${formatTaipeiDateTime(d.deadlineAt, { short: true })} 截止`);
  return parts.join('・');
}

/** 第三行：哪一筆要確認（類別＋內容） */
export function staleFactText(item: StaleFactItem): string {
  switch (item.factType) {
    case 'venue_core':
      return `${STALE_FACT_LABELS.venue_core}（名稱、地址、管理單位、聯絡方式等）`;
    case 'venue_session':
      return sessionText(item.detail);
    case 'stall_fee':
      return `${STALE_FACT_LABELS.stall_fee}：${item.detail.planLabel}（${GOODS_SCOPE_LABEL[item.detail.goodsScope]}）`;
    case 'recruitment':
      return recruitmentText(item.detail, item.why);
  }
}

/** 第四行：多久沒確認、為什麼在清單上 */
export function staleAgeText(item: StaleFactItem, now: Date): string {
  const ago = verifiedAgoText(item.verifiedAt, now, false);
  if (item.why === 'latest_closed') return `${ago}（沒有在進行的招商：問問有沒有下一期）`;
  return `${ago}（每 ${item.dueDays} 天要確認一次）`;
}

/** 攤販在場地頁已經看到「資料可能過時」的那幾筆才提醒（見檔頭）；從未確認的伺服器算 historical，但場地頁標「待驗證」 */
export function stalePublicNote(item: Pick<StaleFactItem, 'freshness' | 'verifiedAt'>): string | null {
  if (item.verifiedAt === null) return null;
  return item.freshness === 'stale' || item.freshness === 'historical'
    ? `場地頁已標「${CREDIBILITY_TEXT.outdated}」`
    : null;
}

export interface StaleRowText {
  venue: string;
  /** 行政區・代碼 */
  meta: string;
  fact: string;
  age: string;
  publicNote: string | null;
  /** 讀螢幕一次唸完整列 */
  a11y: string;
}

export function staleRowText(item: StaleFactItem, now: Date): StaleRowText {
  const meta = `${item.districtName ?? '未判定行政區'}・代碼 ${item.venueShortId}`;
  const fact = staleFactText(item);
  const age = staleAgeText(item, now);
  const publicNote = stalePublicNote(item);
  const a11y = [item.venueName, meta, fact, age, publicNote].filter((s): s is string => Boolean(s)).join('，');
  return { venue: item.venueName, meta, fact, age, publicNote, a11y };
}
