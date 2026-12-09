/**
 * App「場地清單」與「場地管理頁」的顯示邏輯（純函式）。
 *
 * - 清單資料來自 admin_list_venues（migration 20261203000002）：每個場地的營業時段、攤位費、招商各是
 *   missing（沒有）／stale（超過 30 天沒確認）／ok（30 天內確認過），與管理首頁的上線門檻同一個定義。
 * - 場地管理頁直接讀場地詳細資料（含草稿），三項狀態用 factStatesOfVenue 在手機上算，規則照抄伺服器：
 *   時段、攤費看「目前或未來有效」（validUntil 為空或晚於今天）、招商看未刪除的；最新一次確認在 30 天內＝ok。
 *   改這裡的規則要一起改 SQL（admin_list_venues、admin_dashboard_stats），測試裡有同樣的邊界案例。
 * - 「要處理」篩選（缺資料、位置要確認）在伺服器做（分頁之前），不在手機上篩：手機只拿到一頁，篩完總數會錯。
 *   「位置要確認」與管理首頁提醒數的是同一群場地（migration 20261204000010），首頁提醒的按鈕直接帶到這個篩選。
 * - 每個場地帶版本號（migration 20261205000001）：「一次發佈草稿」把清單上的版本號送回去比對，
 *   列出清單之後被改過的那一個不發佈（src/lib/adminBulkPublish.ts）。
 * - 每個場地帶「位置是估計的」（location_estimated，migration 20261206000001）：CSV 匯入時用門牌估計的位置還沒確認，
 *   不能發佈。比這支 App 舊的伺服器沒有這個欄位：沒有＝不是估計的（伺服器發佈時仍會擋，不會因此發佈出去）。
 */
import { toTaipeiClock } from '@/lib/schedule';
import type { LegalBasis, VenueDetail, VenueStatus } from '@/types/domain';

export type FactState = 'missing' | 'stale' | 'ok';
export type FactKey = 'session' | 'fee' | 'recruitment';
/**
 * 清單的「要處理」篩選：any＝三項任一項要補、session／fee／recruitment＝那一項要補、
 * location＝位置要確認（needs_review：位置在行政區界外、系統先歸到最近的區，或匯入時的位置是估計的）
 */
export type NeedsFilter = 'any' | FactKey | 'location';
export type ListStatusFilter = 'draft' | 'published';

export const FACT_KEYS: readonly FactKey[] = ['session', 'fee', 'recruitment'];
export const FACT_WINDOW_DAYS = 30;
export const VENUE_LIST_PAGE_SIZE = 30;
/** 與伺服器 admin_list_venues 的搜尋字上限相同 */
export const VENUE_LIST_QUERY_MAX = 50;

export const FACT_LABELS: Readonly<Record<FactKey, string>> = {
  session: '營業時段',
  fee: '攤位費',
  recruitment: '招商',
};

const FACT_SHORT: Readonly<Record<FactKey, string>> = { session: '時段', fee: '攤費', recruitment: '招商' };

export const STATUS_FILTER_OPTIONS: readonly { value: ListStatusFilter | null; label: string }[] = [
  { value: null, label: '全部' },
  { value: 'draft', label: '草稿' },
  { value: 'published', label: '已發佈' },
];

export const NEEDS_FILTER_OPTIONS: readonly { value: NeedsFilter | null; label: string }[] = [
  { value: null, label: '全部' },
  { value: 'any', label: '要補資料' },
  { value: 'session', label: '時段要補' },
  { value: 'fee', label: '攤費要補' },
  { value: 'recruitment', label: '招商要補' },
  { value: 'location', label: '位置要確認' },
];

export const VENUE_STATUS_LABELS: Readonly<Record<VenueStatus, string>> = {
  draft: '草稿',
  published: '已發佈',
  temporarily_closed: '暫停營業',
  // 與公開場地頁、收藏清單、伺服器訊息（admin_set_venue_operating_status）同一個說法
  permanently_closed: '已歇業',
  merged: '已合併',
};

export interface AdminVenueListItem {
  id: string;
  shortId: string;
  name: string;
  status: VenueStatus;
  districtName: string | null;
  legalBasis: LegalBasis;
  /** 位置要確認：在行政區界外（系統先歸到最近的區），或位置是估計的（locationEstimated） */
  needsReview: boolean;
  /** 位置是估計的、還沒確認（private.is_estimated_location）：不能發佈 */
  locationEstimated: boolean;
  updatedAt: string;
  /** 場地的版本號（一次發佈時送回去比對；被改過＝伺服器擋下那一個） */
  version: number;
  session: FactState;
  fee: FactState;
  recruitment: FactState;
}

export interface AdminVenueListPage {
  total: number;
  limit: number;
  offset: number;
  items: AdminVenueListItem[];
}

export class VenueListFormatError extends Error {
  constructor() {
    super('場地清單的回傳格式不對');
    this.name = 'VenueListFormatError';
  }
}

// Record 而不是陣列：資料庫新增狀態時，TypeScript 會要求這裡一起補上
const FACT_STATE_SET: Readonly<Record<FactState, true>> = { missing: true, stale: true, ok: true };
const LEGAL_SET: Readonly<Record<LegalBasis, true>> = {
  public_market: true,
  vendor_zone: true,
  licensed_night_market: true,
  private_land: true,
  private_market: true,
  event_permit: true,
  unknown: true,
};
const isKey = <T extends string>(set: Readonly<Record<T, unknown>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseItem(raw: unknown): AdminVenueListItem {
  if (!raw || typeof raw !== 'object') throw new VenueListFormatError();
  const r = raw as Record<string, unknown>;
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    typeof r.short_id !== 'string' ||
    typeof r.name !== 'string' ||
    !isKey(VENUE_STATUS_LABELS, r.status) ||
    !(r.district_name === null || typeof r.district_name === 'string') ||
    !isKey(LEGAL_SET, r.legal_basis) ||
    typeof r.needs_review !== 'boolean' ||
    typeof r.updated_at !== 'string' ||
    !isVersion(r.version) ||
    !isKey(FACT_STATE_SET, r.session) ||
    !isKey(FACT_STATE_SET, r.fee) ||
    !isKey(FACT_STATE_SET, r.recruitment) ||
    // 舊的伺服器沒有這個欄位（見檔頭）；有的話一定要是 true／false
    !(r.location_estimated === undefined || typeof r.location_estimated === 'boolean')
  ) {
    throw new VenueListFormatError();
  }
  return {
    id: r.id,
    shortId: r.short_id,
    name: r.name,
    status: r.status,
    districtName: r.district_name,
    legalBasis: r.legal_basis,
    needsReview: r.needs_review,
    locationEstimated: r.location_estimated === true,
    updatedAt: r.updated_at,
    version: r.version,
    session: r.session,
    fee: r.fee,
    recruitment: r.recruitment,
  };
}

/** admin_list_venues 的回傳 → 清單頁（格式不對就丟錯，不默默顯示空清單） */
export function parseVenueListPage(raw: unknown): AdminVenueListPage {
  if (!raw || typeof raw !== 'object') throw new VenueListFormatError();
  const r = raw as Record<string, unknown>;
  if (!nonNegInt(r.total) || !nonNegInt(r.limit) || !nonNegInt(r.offset) || !Array.isArray(r.items)) {
    throw new VenueListFormatError();
  }
  return { total: r.total, limit: r.limit, offset: r.offset, items: r.items.map(parseItem) };
}

/** 搜尋字去頭尾空白並截到 50 個字（伺服器超過 50 字回 PT400；貼上一大段也不會出錯） */
export function clampVenueListQuery(q: string): string {
  const chars = Array.from(q.trim());
  return chars.length <= VENUE_LIST_QUERY_MAX ? q.trim() : chars.slice(0, VENUE_LIST_QUERY_MAX).join('').trim();
}

/** 下一頁從哪裡開始；沒有下一頁回傳 undefined（給 useInfiniteQuery） */
export function nextVenueListOffset(page: AdminVenueListPage): number | undefined {
  // 這一頁是空的就停：資料在翻頁之間變少時，不會一直要同一頁
  if (page.items.length === 0) return undefined;
  const next = page.offset + page.items.length;
  return next < page.total ? next : undefined;
}

/** 多頁合併；翻頁之間資料有變動時，同一個場地可能出現在兩頁，只留第一次 */
export function mergeVenueListPages(pages: readonly AdminVenueListPage[]): AdminVenueListItem[] {
  const seen = new Set<string>();
  const out: AdminVenueListItem[] = [];
  for (const p of pages) {
    for (const item of p.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

// Record 而不是陣列：新增篩選時 TypeScript 會要求這裡一起補上（網址參數只認這些值）
const STATUS_FILTER_SET: Readonly<Record<ListStatusFilter, true>> = { draft: true, published: true };
const NEEDS_FILTER_SET: Readonly<Record<NeedsFilter, true>> = {
  any: true,
  session: true,
  fee: true,
  recruitment: true,
  location: true,
};

/** 從別的畫面打開清單時先篩好的條件（管理首頁提醒的按鈕、CSV 匯入結果的「看草稿」）；放在網址參數 */
export interface VenueListLink {
  status?: ListStatusFilter;
  needs?: NeedsFilter;
}

/**
 * 網址參數 → 打開清單時的篩選。看不懂的值（打錯、舊版的連結、同一個參數給了兩次）當成沒帶：
 * 顯示全部比擋住畫面好，篩選列看得到目前選了什麼。
 */
export function venueListFiltersFromParams(params: {
  status?: string | string[];
  needs?: string | string[];
}): { status: ListStatusFilter | null; needs: NeedsFilter | null } {
  return {
    status: isKey(STATUS_FILTER_SET, params.status) ? params.status : null,
    needs: isKey(NEEDS_FILTER_SET, params.needs) ? params.needs : null,
  };
}

/** 篩選後一個場地都沒有時的標題與說明（完全沒篩選時，畫面另外顯示「還沒有場地」與新增按鈕） */
export function venueListEmptyText(filters: {
  status: ListStatusFilter | null;
  needs: NeedsFilter | null;
  query: string;
}): { title: string; message: string } {
  // 從管理首頁提醒點進來、一個一個處理完再回到清單，就是這個畫面：說清楚為什麼沒有了，不叫人換篩選
  if (filters.needs === 'location' && filters.status === null && filters.query.trim() === '') {
    return {
      title: '沒有位置要確認的場地',
      message: '在行政區界外或位置是估計的場地，按過「位置沒錯」或改過位置，就不會再出現在這裡。',
    };
  }
  return { title: '沒有符合條件的場地', message: '換個篩選或搜尋字試試看。' };
}

/** 清單上方的筆數說明 */
export function venueListSummary(
  total: number,
  filters: { status: ListStatusFilter | null; needs: NeedsFilter | null; query: string },
): string {
  const filtered = filters.status !== null || filters.needs !== null || filters.query.trim() !== '';
  if (!filtered) return `共 ${total} 個場地（不含示意資料）`;
  if (total === 0) return '沒有符合條件的場地';
  return `符合條件的場地 ${total} 個`;
}

export interface FactBadge {
  key: FactKey;
  state: FactState;
  /** 徽章上的短字（例：缺時段、攤費要更新、招商 ✓） */
  text: string;
  /** 讀螢幕用的完整說明 */
  a11y: string;
}

export function factBadge(key: FactKey, state: FactState): FactBadge {
  const short = FACT_SHORT[key];
  const full = FACT_LABELS[key];
  switch (state) {
    case 'missing':
      return { key, state, text: `缺${short}`, a11y: `${full}：還沒有資料` };
    case 'stale':
      return { key, state, text: `${short}要更新`, a11y: `${full}：超過 ${FACT_WINDOW_DAYS} 天沒確認` };
    case 'ok':
      return { key, state, text: `${short} ✓`, a11y: `${full}：${FACT_WINDOW_DAYS} 天內確認過` };
  }
}

export function factBadges(states: Readonly<Record<FactKey, FactState>>): FactBadge[] {
  return FACT_KEYS.map((k) => factBadge(k, states[k]));
}

/** 三項都在 30 天內確認過（合法性已查證的已發佈場地才算進上線門檻） */
export function isFactComplete(states: Readonly<Record<FactKey, FactState>>): boolean {
  return FACT_KEYS.every((k) => states[k] === 'ok');
}

function stateOf(rows: readonly { verifiedAt: string | null }[], sinceMs: number): FactState {
  if (rows.length === 0) return 'missing';
  let latest = -Infinity;
  for (const r of rows) {
    const t = r.verifiedAt ? Date.parse(r.verifiedAt) : NaN;
    if (Number.isFinite(t) && t > latest) latest = t;
  }
  return latest >= sinceMs ? 'ok' : 'stale';
}

/** 'YYYY-MM-DD' 的有效期間是否到今天以後還有效（validUntil 不含；與 SQL upper(valid_during) > 今天 相同） */
function isCurrentOrFuture(row: { validUntil: string | null }, today: string): boolean {
  return row.validUntil === null || row.validUntil > today;
}

/**
 * 單一場地的三項狀態（場地管理頁）。規則與 admin_list_venues 相同（見檔頭）。
 * 傳入的 sessions／feePlans／recruitments 應已排除軟刪除（repository 查詢時已排除）。
 */
export function factStatesOfVenue(
  venue: Pick<VenueDetail, 'sessions' | 'feePlans' | 'recruitments'>,
  now: Date,
): Record<FactKey, FactState> {
  const today = toTaipeiClock(now).date;
  const since = now.getTime() - FACT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  return {
    session: stateOf(venue.sessions.filter((s) => isCurrentOrFuture(s, today)), since),
    fee: stateOf(venue.feePlans.filter((p) => isCurrentOrFuture(p, today)), since),
    recruitment: stateOf(venue.recruitments, since),
  };
}

/** 時段或攤位費方案是否已結束（到 validUntil 前一天為止；validUntil 不含） */
export function isPeriodEnded(row: { validUntil: string | null }, now: Date): boolean {
  return !isCurrentOrFuture(row, toTaipeiClock(now).date);
}

/** 確認時間超過 30 天或沒有確認時間＝要更新（與三項狀態的 stale 同一條線） */
export function isVerifiedStale(verifiedAt: string | null, now: Date): boolean {
  const t = verifiedAt ? Date.parse(verifiedAt) : NaN;
  return !Number.isFinite(t) || now.getTime() - t > FACT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * 「今天確認」「3 天前確認」「45 天前確認（要更新）」；沒有確認時間回傳「沒有確認時間」。
 * flagStale = false：已結束的時段或方案不用再確認，不加「（要更新）」（改價後留下的舊方案一定很久沒確認）。
 */
export function verifiedAgoText(verifiedAt: string | null, now: Date, flagStale = true): string {
  const t = verifiedAt ? Date.parse(verifiedAt) : NaN;
  if (!Number.isFinite(t)) return '沒有確認時間';
  // 用台灣日期算「幾天前」：昨晚 23:00 確認、今天 01:00 看，是「1 天前」不是「今天」
  const days = daysBetweenTaipei(new Date(t), now);
  const base = days <= 0 ? '今天確認' : `${days} 天前確認`;
  return flagStale && isVerifiedStale(verifiedAt, now) ? `${base}（要更新）` : base;
}

function daysBetweenTaipei(from: Date, to: Date): number {
  const a = Date.parse(`${toTaipeiClock(from).date}T00:00:00Z`);
  const b = Date.parse(`${toTaipeiClock(to).date}T00:00:00Z`);
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}
