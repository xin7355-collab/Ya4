/**
 * 匿名使用統計（ADR-0008）的純函式：事件型別、白名單、佇列演算法。
 *
 * - 事件目錄（schema_version = 1）與允許的屬性見 ADR-0008 §2–§3；伺服器 public.track_events 以同一套規則再擋一次
 *   （supabase/migrations/20261201000003_analytics.sql 的 private.analytics_clean_event）。兩邊不一致時以「較嚴」為準：
 *   用戶端擋掉的事件伺服器一定也會擋，反之伺服器會整筆略過。改事件或屬性 = 改 schema_version＋兩邊白名單＋ADR 表格。
 * - **禁止**送出：座標（即使四捨五入）、bbox、地址、距離數值、搜尋字與字數、任何自由文字、使用者 id、
 *   聯絡資料、網址、裝置指紋。型別先擋一次（AnalyticsEventInput 沒有這些欄位），sanitizeEvent 在執行期再擋一次
 *   （任何不在白名單內的鍵 → 整筆丟掉，不會「剝掉多的鍵再送」，以免默默送出半套資料）。
 * - 佇列只在記憶體（CLAUDE.md §7）：上限 200 筆，超過先丟最舊的「非 outbound_click」（北極星事件最後才丟）。
 * - 一批最多 50 筆、估算後不超過 16 KB；5xx／網路錯誤用同一個 batch_id 重送（伺服器去重）。
 */
import { classifyApiError } from './apiError';
import { isUuid } from './analyticsInstallId';
import { isSearchQueryTooLong } from './searchQuery';

export const ANALYTICS_SCHEMA_VERSION = 1 as const;
/** 一批最多幾筆（伺服器上限 50） */
export const ANALYTICS_MAX_BATCH = 50;
/** 一批最多幾 bytes（伺服器以 jsonb::text 計 16,384；用戶端估算時留餘裕） */
export const ANALYTICS_MAX_BATCH_BYTES = 16_384 - 1_024;
/** 記憶體佇列上限 */
export const ANALYTICS_QUEUE_CAP = 200;
/** 定時送出間隔 */
export const ANALYTICS_FLUSH_INTERVAL_MS = 30_000;
/** 網路／5xx 重送的間隔上限 */
export const ANALYTICS_MAX_RETRY_DELAY_MS = 5 * 60_000;
/** PT429 後暫停送出多久 */
export const ANALYTICS_RATE_LIMIT_PAUSE_MS = 10 * 60_000;
/** 同一場地多久內只送一次 venue_viewed */
export const VENUE_VIEW_DEDUPE_MS = 30 * 60_000;
/** 同一篩選組合多久內不重送 find_filter_applied */
export const FIND_FILTER_DEDUPE_MS = 60_000;

export const VENUE_VIEW_SOURCES = ['map', 'district_list', 'find', 'search', 'favorites', 'link', 'other'] as const;
export const OUTBOUND_TARGETS = [
  'contact_phone',
  'apply_url',
  'website',
  'navigate_apple',
  'navigate_google',
  'social',
] as const;
export const OUTBOUND_SURFACES = ['venue_detail', 'venue_card', 'map_callout'] as const;
export const SEARCH_SELECTED = ['none', 'county', 'district', 'venue'] as const;
export const REPORT_ENTRIES = ['venue_detail', 'submit_tab'] as const;
export const FIND_RADIUS_KM = [5, 15, 30, 50] as const;
export const FIND_MAX_DAILY_FEE = [500, 1000, 2000] as const;
export const FIND_SESSION_TILES = ['morning_market', 'evening_market', 'night_market', 'other'] as const;
/** 篩選的商品分類最多幾個（伺服器另外檢查代碼存在且是第一層） */
export const FIND_MAX_GOODS = 10;
/** search_performed 的結果數上限：超過就記成上限（場地 20＝20 個以上；畫面最多列 50 個，伺服器只收 0–20） */
export const SEARCH_MAX_PLACE_RESULTS = 50;
export const SEARCH_MAX_VENUE_RESULTS = 20;
/** 找攤位第一頁最多 20 筆 */
export const FIND_MAX_FIRST_PAGE = 20;

export type VenueViewSource = (typeof VENUE_VIEW_SOURCES)[number];
export type OutboundTarget = (typeof OUTBOUND_TARGETS)[number];
export type OutboundSurface = (typeof OUTBOUND_SURFACES)[number];
export type SearchSelected = (typeof SEARCH_SELECTED)[number];
export type ReportEntry = (typeof REPORT_ENTRIES)[number];
export type FindRadiusKm = (typeof FIND_RADIUS_KM)[number];
export type FindMaxDailyFee = (typeof FIND_MAX_DAILY_FEE)[number];
export type FindSessionTile = (typeof FIND_SESSION_TILES)[number];

export interface FindFilterProps {
  weekday: 'today' | 1 | 2 | 3 | 4 | 5 | 6 | 7 | null;
  radius_km: FindRadiusKm | null;
  max_daily_fee: FindMaxDailyFee | null;
  goods: string[];
  session_tiles: FindSessionTile[];
  recruiting_only: boolean;
  include_unknown_legal: boolean;
}

/** 畫面呼叫 track() 時可以送的東西（型別就沒有座標、搜尋字、使用者 id 的位置） */
export type AnalyticsEventInput =
  | { event: 'app_open'; props: { first_open: boolean; id_rotated: boolean } }
  | { event: 'venue_viewed'; props: { venue_id: string; source: VenueViewSource } }
  | { event: 'outbound_click'; props: { venue_id: string; target_type: OutboundTarget; surface: OutboundSurface } }
  | {
      event: 'find_filter_applied';
      props: { filters: FindFilterProps; result_count_first_page: number; has_more: boolean };
    }
  | { event: 'favorite_added'; props: { venue_id: string } }
  | {
      event: 'search_performed';
      props: { place_results: number; venue_results: number; selected: SearchSelected; truncated: boolean };
    }
  | { event: 'report_opened'; props: { venue_id: string | null; entry: ReportEntry } };

export type AnalyticsEventName = AnalyticsEventInput['event'];

/** 送到 track_events 的一筆事件 */
export interface AnalyticsWireEvent {
  event: AnalyticsEventName;
  /** ISO 8601 UTC（伺服器會夾在 now() − 24h 到 now()） */
  occurred_at: string;
  props: AnalyticsEventInput['props'];
}

/** 佇列裡的一筆：install_id 在送出時以「批」為單位帶上，所以每筆記住當時的 ID（輪替／重設後不會混批） */
export interface QueuedEvent extends AnalyticsWireEvent {
  /** 還沒讀到安裝 ID（App 剛開）時為 null，讀到後補上；null 的事件不會送出 */
  installId: string | null;
  /** 送出失敗放回佇列時記住 batch_id，重送用同一個（伺服器去重） */
  batchId?: string;
}

/** track_events 的參數（PostgREST 以參數名稱對應） */
export interface TrackEventsPayload {
  p_batch_id: string;
  p_install_id: string;
  p_platform: 'ios' | 'android' | 'web';
  p_app_version: string;
  p_schema_version: typeof ANALYTICS_SCHEMA_VERSION;
  p_events: AnalyticsWireEvent[];
}

// ---------------------------------------------------------------------
// 白名單（與 DB private.analytics_clean_event 同規則）
// ---------------------------------------------------------------------

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isIntIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const oneOf = <T extends readonly (string | number)[]>(list: T, v: unknown): v is T[number] =>
  (list as readonly unknown[]).includes(v);
/** goods_categories.code 的格式；是否存在由伺服器檢查 */
const GOODS_CODE_RE = /^[a-z][a-z0-9_]{0,31}$/;

/** 物件的鍵都在 allowed 內，且 required 都在 */
function keysOk(o: Obj, allowed: readonly string[], required: readonly string[] = allowed): boolean {
  const keys = Object.keys(o);
  return keys.every((k) => allowed.includes(k)) && required.every((k) => keys.includes(k));
}

const FILTER_KEYS = [
  'weekday',
  'radius_km',
  'max_daily_fee',
  'goods',
  'session_tiles',
  'recruiting_only',
  'include_unknown_legal',
] as const;

function uniqueStrings(arr: unknown[]): boolean {
  return new Set(arr).size === arr.length;
}

function filtersOk(f: unknown): boolean {
  if (!isObj(f) || !keysOk(f, FILTER_KEYS, [])) return false;
  if ('weekday' in f && !(f.weekday === null || f.weekday === 'today' || isIntIn(f.weekday, 1, 7))) return false;
  if ('radius_km' in f && !(f.radius_km === null || oneOf(FIND_RADIUS_KM, f.radius_km))) return false;
  if ('max_daily_fee' in f && !(f.max_daily_fee === null || oneOf(FIND_MAX_DAILY_FEE, f.max_daily_fee))) return false;
  if ('recruiting_only' in f && !isBool(f.recruiting_only)) return false;
  if ('include_unknown_legal' in f && !isBool(f.include_unknown_legal)) return false;
  if ('goods' in f) {
    const g = f.goods;
    if (!Array.isArray(g) || g.length > FIND_MAX_GOODS || !uniqueStrings(g)) return false;
    if (!g.every((c) => typeof c === 'string' && GOODS_CODE_RE.test(c))) return false;
  }
  if ('session_tiles' in f) {
    const t = f.session_tiles;
    if (!Array.isArray(t) || t.length > FIND_SESSION_TILES.length || !uniqueStrings(t)) return false;
    if (!t.every((x) => oneOf(FIND_SESSION_TILES, x))) return false;
  }
  return true;
}

/**
 * 執行期白名單：合格回傳同一個事件（型別收窄），不合格回傳 null（整筆丟掉）。
 * 不會「剝掉多的鍵」：多一個鍵就代表呼叫端寫錯，整筆不送比送半套安全。
 */
export function sanitizeEvent(input: unknown): AnalyticsEventInput | null {
  if (!isObj(input) || !keysOk(input, ['event', 'props'])) return null;
  const p = input.props;
  if (!isObj(p)) return null;
  switch (input.event) {
    case 'app_open':
      return keysOk(p, ['first_open', 'id_rotated']) && isBool(p.first_open) && isBool(p.id_rotated)
        ? (input as AnalyticsEventInput)
        : null;
    case 'venue_viewed':
      return keysOk(p, ['venue_id', 'source']) && isUuid(p.venue_id) && oneOf(VENUE_VIEW_SOURCES, p.source)
        ? (input as AnalyticsEventInput)
        : null;
    case 'outbound_click':
      return keysOk(p, ['venue_id', 'target_type', 'surface']) &&
        isUuid(p.venue_id) &&
        oneOf(OUTBOUND_TARGETS, p.target_type) &&
        oneOf(OUTBOUND_SURFACES, p.surface)
        ? (input as AnalyticsEventInput)
        : null;
    case 'find_filter_applied':
      return keysOk(p, ['filters', 'result_count_first_page', 'has_more']) &&
        filtersOk(p.filters) &&
        isIntIn(p.result_count_first_page, 0, FIND_MAX_FIRST_PAGE) &&
        isBool(p.has_more)
        ? (input as AnalyticsEventInput)
        : null;
    case 'favorite_added':
      return keysOk(p, ['venue_id']) && isUuid(p.venue_id) ? (input as AnalyticsEventInput) : null;
    case 'search_performed':
      return keysOk(p, ['place_results', 'venue_results', 'selected', 'truncated']) &&
        isIntIn(p.place_results, 0, SEARCH_MAX_PLACE_RESULTS) &&
        isIntIn(p.venue_results, 0, SEARCH_MAX_VENUE_RESULTS) &&
        oneOf(SEARCH_SELECTED, p.selected) &&
        isBool(p.truncated)
        ? (input as AnalyticsEventInput)
        : null;
    case 'report_opened':
      return keysOk(p, ['venue_id', 'entry']) &&
        (p.venue_id === null || isUuid(p.venue_id)) &&
        oneOf(REPORT_ENTRIES, p.entry)
        ? (input as AnalyticsEventInput)
        : null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------
// 由畫面狀態組出事件屬性（只挑白名單欄位，不把畫面物件整個丟進來）
// ---------------------------------------------------------------------

/** 找攤位畫面的篩選狀態（與 src/features/find/filters.ts 的 FindUiFilters 結構相同；這裡不 import 畫面模組） */
export interface FindUiFiltersLike {
  day: 'today' | number | null;
  radiusKm: number | null;
  maxDailyFee: number | null;
  goods: readonly string[];
  sessionTiles: readonly string[];
  recruitingOnly: boolean;
  verifiedLegalOnly: boolean;
}

/**
 * 找攤位篩選 → find_filter_applied 的 filters。
 * radius_km 只代表使用者選了哪個距離 chip，不含位置；不是 chip 值（不該發生）就回 null，整筆不送。
 */
export function buildFindFilterProps(f: FindUiFiltersLike): FindFilterProps | null {
  const weekday = f.day === null || f.day === 'today' ? f.day : isIntIn(f.day, 1, 7) ? f.day : undefined;
  const radius = f.radiusKm === null ? null : oneOf(FIND_RADIUS_KM, f.radiusKm) ? f.radiusKm : undefined;
  const fee = f.maxDailyFee === null ? null : oneOf(FIND_MAX_DAILY_FEE, f.maxDailyFee) ? f.maxDailyFee : undefined;
  if (weekday === undefined || radius === undefined || fee === undefined) return null;
  const props: FindFilterProps = {
    weekday: weekday as FindFilterProps['weekday'],
    radius_km: radius,
    max_daily_fee: fee,
    // 排序後再送：同一組合不論勾選順序都是同一個 key（60 秒去重）
    goods: [...f.goods].sort(),
    session_tiles: [...f.sessionTiles].sort() as FindSessionTile[],
    recruiting_only: f.recruitingOnly,
    // 送出的欄位意思不變（結果有沒有包含未查證的），資料庫的白名單不用改；2026-12-24 起預設是 true（ADR-0021 補充八）
    include_unknown_legal: !f.verifiedLegalOnly,
  };
  return filtersOk(props) ? props : null;
}

/** 「同一個篩選組合」的 key（60 秒內不重送） */
export function findFilterKey(filters: FindFilterProps): string {
  return FILTER_KEYS.map((k) => JSON.stringify(filters[k])).join('|');
}

/**
 * 一次搜尋結束 → search_performed。**不收搜尋字與字數**：只記結果數、選了哪一類、是否超過 100 字被截斷。
 * 結果數超過上限時夾到上限（本機縣市＋鄉鎮最多 50、場地最多 20）。
 */
export function buildSearchPerformedProps(args: {
  placeResults: number;
  venueResults: number;
  selected: SearchSelected;
  rawText: string;
}): Extract<AnalyticsEventInput, { event: 'search_performed' }>['props'] {
  const clamp = (n: number, max: number) => Math.min(max, Math.max(0, Math.floor(Number.isFinite(n) ? n : 0)));
  return {
    place_results: clamp(args.placeResults, SEARCH_MAX_PLACE_RESULTS),
    venue_results: clamp(args.venueResults, SEARCH_MAX_VENUE_RESULTS),
    selected: args.selected,
    truncated: isSearchQueryTooLong(args.rawText),
  };
}

/** 場地頁的來源提示 → source（沒有提示＝從外部連結打開） */
export function toVenueViewSource(hint: string | null | undefined): VenueViewSource {
  if (hint == null || hint === '') return 'link';
  return oneOf(VENUE_VIEW_SOURCES, hint) ? hint : 'other';
}

// ---------------------------------------------------------------------
// 去重：venue_viewed 同一場地 30 分鐘、find_filter_applied 同一組合 60 秒
// ---------------------------------------------------------------------

export function dedupeRuleOf(e: AnalyticsEventInput): { key: string; windowMs: number } | null {
  if (e.event === 'venue_viewed') return { key: `venue_viewed:${e.props.venue_id}`, windowMs: VENUE_VIEW_DEDUPE_MS };
  if (e.event === 'find_filter_applied') {
    return { key: `find_filter_applied:${findFilterKey(e.props.filters)}`, windowMs: FIND_FILTER_DEDUPE_MS };
  }
  return null;
}

/** 記住每個 key 上次送出的時間；超過 maxKeys 時丟掉過期的（只在記憶體） */
export class DedupeWindow {
  private readonly last = new Map<string, { at: number; windowMs: number }>();

  constructor(private readonly maxKeys = 500) {}

  /** 這個 key 可以送嗎？可以就記下時間 */
  allow(key: string, windowMs: number, now: number): boolean {
    const prev = this.last.get(key);
    if (prev && now - prev.at < prev.windowMs && now >= prev.at) return false;
    this.last.set(key, { at: now, windowMs });
    if (this.last.size > this.maxKeys) this.prune(now);
    return true;
  }

  clear(): void {
    this.last.clear();
  }

  get size(): number {
    return this.last.size;
  }

  private prune(now: number) {
    for (const [k, v] of this.last) if (now - v.at >= v.windowMs) this.last.delete(k);
    // 全部都還在時間窗內（不太可能）：丟最舊的，避免無限長大
    while (this.last.size > this.maxKeys) {
      const oldest = this.last.keys().next().value;
      if (oldest === undefined) break;
      this.last.delete(oldest);
    }
  }
}

// ---------------------------------------------------------------------
// 佇列演算法
// ---------------------------------------------------------------------

/**
 * 超過上限時要丟哪一筆：最舊的「非 outbound_click」；全部都是 outbound_click 才丟最舊的一筆。
 */
function dropIndex(queue: readonly QueuedEvent[]): number {
  const i = queue.findIndex((e) => e.event !== 'outbound_click');
  return i >= 0 ? i : 0;
}

function trimToCap(queue: QueuedEvent[], cap: number): { queue: QueuedEvent[]; dropped: number } {
  let dropped = 0;
  while (queue.length > cap) {
    queue.splice(dropIndex(queue), 1);
    dropped += 1;
  }
  return { queue, dropped };
}

/** 加到佇列尾端；超過上限依規則丟掉（回傳新陣列，不改動輸入） */
export function enqueueCapped(
  queue: readonly QueuedEvent[],
  item: QueuedEvent,
  cap = ANALYTICS_QUEUE_CAP,
): { queue: QueuedEvent[]; dropped: number } {
  return trimToCap([...queue, item], cap);
}

/** 送出失敗（網路／5xx／取消）：整批放回最前面並記住 batch_id；仍受上限限制 */
export function requeueFront(
  queue: readonly QueuedEvent[],
  batch: readonly QueuedEvent[],
  batchId: string,
  cap = ANALYTICS_QUEUE_CAP,
): { queue: QueuedEvent[]; dropped: number } {
  return trimToCap([...batch.map((e) => ({ ...e, batchId })), ...queue], cap);
}

/** 事件只送白名單欄位（佇列內部欄位 installId／batchId 不進 p_events） */
export function toWire(e: QueuedEvent): AnalyticsWireEvent {
  return { event: e.event, occurred_at: e.occurred_at, props: e.props };
}

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4; // 代理對：一個字 4 bytes
      i += 1;
    } else n += 3;
  }
  return n;
}

/**
 * 估算伺服器看到的大小（octet_length(p_events::text)）：jsonb 轉文字會在每個 `:` 與 `,` 後面加空白，
 * 所以 JSON 長度再加上 `:`、`,` 的個數（字串內的也算，只會高估）。
 */
export function estimateServerBytes(events: readonly AnalyticsWireEvent[]): number {
  const json = JSON.stringify(events);
  let separators = 0;
  for (let i = 0; i < json.length; i += 1) {
    const c = json.charCodeAt(i);
    if (c === 0x3a || c === 0x2c) separators += 1;
  }
  return utf8Length(json) + separators;
}

export interface TakenBatch {
  batchId: string;
  installId: string;
  events: QueuedEvent[];
  rest: QueuedEvent[];
}

/**
 * 從佇列前端取一批：
 * - 最前面是重送的批（有 batchId）→ 取出同一個 batchId 的那幾筆，沿用 batchId
 * - 否則取前端連續、同一個 installId、沒有 batchId 的事件，最多 50 筆且估算 ≤ 16 KB
 * - 最前面還沒有 installId（ID 尚未讀到）→ 回 null（等 ID）
 */
export function takeBatch(
  queue: readonly QueuedEvent[],
  newBatchId: () => string,
  opts: { maxEvents?: number; maxBytes?: number } = {},
): TakenBatch | null {
  const maxEvents = opts.maxEvents ?? ANALYTICS_MAX_BATCH;
  const maxBytes = opts.maxBytes ?? ANALYTICS_MAX_BATCH_BYTES;
  const head = queue[0];
  if (!head || head.installId === null) return null;
  const installId = head.installId;
  const batchId = head.batchId;

  const events: QueuedEvent[] = [];
  for (const e of queue) {
    if (events.length >= maxEvents) break;
    if (e.installId !== installId || e.batchId !== batchId) break;
    if (events.length > 0 && estimateServerBytes([...events, e].map(toWire)) > maxBytes) break;
    events.push(e);
  }
  return { batchId: batchId ?? newBatchId(), installId, events, rest: queue.slice(events.length) };
}

// ---------------------------------------------------------------------
// 送出結果 → 下一步（分類用 src/lib/apiError.ts）
// ---------------------------------------------------------------------

/**
 * - sent：成功，丟掉這批
 * - retry：網路錯誤、5xx、取消 → 整批放回最前面，間隔加倍（上限 5 分鐘），用同一個 batch_id
 * - pause：PT429（限流）→ 丟掉這批，暫停 10 分鐘
 * - drop：其他 4xx（含 PT400）與無法分類的錯誤 → 丟掉這批，不重試（重送也一樣會失敗）
 */
export type FlushOutcome = 'sent' | 'retry' | 'pause' | 'drop';

export function flushOutcomeOf(error: unknown): FlushOutcome {
  if (error == null) return 'sent';
  const kind = classifyApiError(error);
  if (kind === 'network' || kind === 'server' || kind === 'aborted') return 'retry';
  if (kind === 'rate_limited') return 'pause';
  return 'drop';
}

/** 連續失敗 n 次（n ≥ 1）後，下一次送出前等多久：30 秒 × 2^n，上限 5 分鐘 */
export function retryDelayAfter(failures: number): number {
  const n = Math.max(1, Math.floor(failures));
  return Math.min(ANALYTICS_FLUSH_INTERVAL_MS * 2 ** n, ANALYTICS_MAX_RETRY_DELAY_MS);
}
