/**
 * SupabaseVenueRepository：呼叫 DB 契約（brief §3＋補充 v2）。
 *
 * RPC（SECURITY INVOKER，anon 可執行）：
 *   find_venues(13 個參數，見 toFindVenuesRpcParams)
 *   search_venues(q, p_county_code, p_limit)（只搜場地）
 *   venues_in_bbox(min_lng, min_lat, max_lng, max_lat, p_session_types, p_limit)
 *   venues_nearby(p_lng, p_lat, p_radius_m, p_limit)
 *   get_venue_stall_lists(p_venue_id)（場地頁攤位營業項目；回 jsonb 陣列）
 *   search_stall_items(p_query, p_county_code[, p_limit])（我要賣什麼；回 jsonb 物件，參數不合格回 PT400）
 * 視圖（security_invoker）：v_venue_cards、v_county_venue_counts、v_district_venue_totals、
 *   v_district_venue_counts、v_stall_fee_plan_summary
 *   （v_venue_cards 也供收藏清單依 id 批次查狀態：每批 50 個、一批一批送，見 venueStatuses）
 *   （計數一律由 DB 彙總：前端不把場地列拉回來自己數，也不受 PostgREST max_rows 截斷）
 * 資料表（RLS：匿名者只看得到非草稿、未刪除）：venue_sessions、stall_fee_plans、
 *   stall_fee_components、recruitments、venue_goods、goods_categories、data_sources
 * 管理員/審核員的 RLS 看得到已刪除列，因此查詢一律再加 deleted_at is null；
 * 清單與計數只取 status = 'published'（與 RPC 相同）。
 *
 * 請求控制（ADR-0006）：
 * - 每個網路呼叫都經過全域 requestQueue（同時最多 2 個，可取消）
 * - venues_in_bbox 同時只允許 1 個：新的進來就取消舊的
 * - 使用者座標送出前四捨五入到小數 3 位
 * - venues_in_bbox 的 p_limit 一律 ≤ 300；search_venues 的 q 先去空白並截到 100 字（超過 DB 回 22023）、p_limit ≤ 50
 *
 * 空間查詢只走 RPC（PostgREST 不能做空間過濾）。
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { classifyApiError } from '@/lib/apiError';
import { roundCoord } from '@/lib/geo';
import { clampSearchQuery } from '@/lib/searchQuery';
import { QueueAbortError, createLatestOnly, requestQueue, type RequestQueue } from '@/lib/requestQueue';
import { isVenueStatus, venueStatusChunks } from '@/lib/venueStatus';
import type {
  BBox,
  CountyVenueCount,
  DistrictVenueCount,
  FindVenuesFilters,
  FindVenuesPage,
  FoundVenue,
  GoodsCategory,
  NearbyVenue,
  SearchResult,
  SessionType,
  StallFeePlanSummary,
  StallSearchResult,
  VenueCard,
  VenueClosure,
  VenueDetail,
  VenuePin,
  VenueStallList,
  VenueStatus,
  VenueStatusLookup,
} from '@/types/domain';

import {
  CLOSURE_COLUMNS,
  COUNTY_COUNTS_VIEW,
  COUNTY_COUNT_COLUMNS,
  DISTRICT_SESSION_COUNTS_VIEW,
  DISTRICT_SESSION_COUNT_COLUMNS,
  DISTRICT_TOTALS_VIEW,
  DISTRICT_TOTAL_COLUMNS,
  DATA_SOURCE_COLUMNS,
  FEE_PLAN_COLUMNS,
  FEE_SUMMARY_COLUMNS,
  FIND_VENUES_RPC,
  RECRUITMENT_COLUMNS,
  SEARCH_STALL_ITEMS_RPC,
  SESSION_COLUMNS,
  VENUE_CARD_COLUMNS,
  VENUE_DETAIL_COLUMNS,
  VENUE_GOODS_COLUMNS,
  VENUE_STALL_LISTS_RPC,
  VENUE_STATUS_COLUMNS,
  buildDistrictCounts,
  mapClosure,
  mapCountyCounts,
  mapDataSource,
  mapFeePlan,
  mapFeeSummary,
  mapFoundVenue,
  mapGoods,
  mapNearby,
  mapPin,
  mapRecruitment,
  mapVenueSearchRow,
  mapSession,
  mapStallSearchResult,
  mapVenueCard,
  mapVenueStallLists,
  mapVersion,
  toBBoxRpcParams,
  toFindVenuesRpcParams,
  toSearchStallItemsRpcParams,
} from './supabaseMappers';
import {
  RepositoryError,
  type BBoxOptions,
  type NearbyOptions,
  type RequestOptions,
  type SearchOptions,
  type StallSearchRequestOptions,
  type VenueRepository,
} from './types';

type Row = Record<string, unknown>;

/** PostgREST 回應的最小形狀 */
interface PgResponse {
  data: unknown;
  error: { message: string; code?: string } | null;
  status?: number;
}

/** PostgREST builder 是 PromiseLike：await（then）時才真正送出，因此可以先排隊再執行 */
type PgQuery = PromiseLike<PgResponse>;

/** 有 signal 就掛上（PostgREST 會把它交給 fetch，取消時中止連線） */
function abortable<Q extends { abortSignal(signal: AbortSignal): unknown }>(q: Q, signal?: AbortSignal): Q {
  // abortSignal 回傳同一個 builder（this）；約束寫成 unknown 以免 supabase-js 的 select 型別推導過深
  return signal ? (q.abortSignal(signal) as Q) : q;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** search_venues 的 p_limit 上限（DB 夾在 1–50） */
const SEARCH_RPC_MAX_LIMIT = 50;

/**
 * 場地頁一次讀幾筆休市（依期間由新到舊；期間先比開始日，所以未來與正在休市的排在前面）：
 * 一年頂多幾筆（春節、颱風、整修），20 筆涵蓋好幾年；畫面只列今天起 60 天內的。
 * 限制：沒有開始日的休市排在最舊，一個場地超過 20 筆時可能讀不到（App 的「新增休市」一定有第一天，只有直接寫進資料庫的
 * 舊資料可能沒有開始日）。場地管理頁的休市清單也用這一份：還沒結束的休市都在最新的幾筆裡（新增時不能和恢復日期未定的
 * 那一段重疊，所以它之後不會再有新的一段把它擠出去）。
 */
const CLOSURE_FETCH_LIMIT = 20;

/**
 * PostgREST 回應：有 error 就丟出（讓 TanStack Query 重試/顯示錯誤）。
 *
 * 「AbortError」有兩種來源，必須分開（ADV-02b）：
 * - 呼叫端取消（換條件、離開畫面、bbox 被新的取代）：呼叫端的 signal 已 aborted → QueueAbortError，不重試
 * - 逾時（client 的 db.timeout，postgrest-js 用不帶原因的 abort() 中止）：呼叫端沒有取消 →
 *   RepositoryError（status 0）＝網路錯誤，會重試，畫面顯示「請檢查網路連線後再試一次」而不是「已取消」
 */
export function unwrap<T>(res: PgResponse, what: string, signal?: AbortSignal): T {
  if (res.error) {
    if (signal?.aborted) throw new QueueAbortError();
    if (res.error.message.startsWith('AbortError')) {
      throw new RepositoryError(`${what}逾時：伺服器在時限內沒有回應`, 0, null);
    }
    // supabase-js 的網路錯誤 code 是空字串、status 是 0：code 正規化成 null（分類見 src/lib/apiError.ts）
    const code = res.error.code ? res.error.code : null;
    throw new RepositoryError(`${what}失敗：${res.error.message}`, res.status ?? null, code);
  }
  return res.data as T;
}

export class SupabaseVenueRepository implements VenueRepository {
  readonly mode = 'supabase' as const;
  private readonly bboxLane = createLatestOnly();

  constructor(
    private readonly sb: SupabaseClient,
    private readonly queue: RequestQueue = requestQueue,
  ) {}

  /**
   * 經過請求佇列送出一個 PostgREST 查詢。build 收到 signal 後回傳（尚未 await 的）builder，
   * 輪到它時才真正送出；排隊中被取消的請求不會送出。
   */
  private run<T>(what: string, signal: AbortSignal | undefined, build: (s?: AbortSignal) => PgQuery): Promise<T> {
    return this.queue.run(async (s) => {
      const res = await build(s);
      // 已取消的請求即使拿到回應也丟棄（避免舊範圍的結果蓋掉新範圍）
      if (s?.aborted) throw new QueueAbortError();
      return unwrap<T>(res, what, s);
    }, signal);
  }

  async listByDistrict(
    districtCode: string,
    sessionType?: SessionType,
    opts?: RequestOptions,
  ): Promise<VenueCard[]> {
    const rows = await this.run<Row[]>('讀取場地清單', opts?.signal, (s) => {
      let q = this.sb
        .from('v_venue_cards')
        .select(VENUE_CARD_COLUMNS)
        .eq('district_code', districtCode)
        .eq('status', 'published');
      if (sessionType) q = q.contains('session_types', [sessionType]);
      return abortable(q.order('name', { ascending: true }), s);
    });
    return rows.map(mapVenueCard);
  }

  async countsByCounty(opts?: RequestOptions): Promise<CountyVenueCount[]> {
    // DB 端彙總（每縣市一列，最多 22 列）：不把場地列拉回前端計數
    const rows = await this.run<Row[]>('讀取縣市場地數', opts?.signal, (s) =>
      abortable(this.sb.from(COUNTY_COUNTS_VIEW).select(COUNTY_COUNT_COLUMNS), s),
    );
    return mapCountyCounts(rows);
  }

  async countsByDistrict(countyCode: string, opts?: RequestOptions): Promise<DistrictVenueCount[]> {
    // 兩個彙總視圖：總數（一個場地算一次）＋各時段數；每區最多幾列，不受 max_rows 影響
    const [totals, bySession] = await Promise.all([
      this.run<Row[]>('讀取鄉鎮市區場地數', opts?.signal, (s) =>
        abortable(this.sb.from(DISTRICT_TOTALS_VIEW).select(DISTRICT_TOTAL_COLUMNS).eq('county_code', countyCode), s),
      ),
      this.run<Row[]>('讀取鄉鎮市區場地數', opts?.signal, (s) =>
        abortable(
          this.sb.from(DISTRICT_SESSION_COUNTS_VIEW).select(DISTRICT_SESSION_COUNT_COLUMNS).eq('county_code', countyCode),
          s,
        ),
      ),
    ]);
    return buildDistrictCounts(totals, bySession);
  }

  async getVenue(id: string, opts?: RequestOptions): Promise<VenueDetail | null> {
    // 詳細頁不篩 status：已收藏的場地即使暫停/結束營業，也要能打開看到狀態
    const row = await this.run<Row | null>('讀取場地', opts?.signal, (s) =>
      abortable(
        this.sb
          .from('v_venue_cards')
          .select(VENUE_DETAIL_COLUMNS)
          .eq(UUID_RE.test(id) ? 'id' : 'short_id', id),
        s,
      ).maybeSingle(),
    );
    if (!row) return null;
    const card = mapVenueCard(row);
    const venueId = card.id;
    const signal = opts?.signal;
    // 場地本身的來源：視圖只有 source_id，發布單位與擷取日期要讀 data_sources（APP_SPEC §4.4 資料來源區）
    const sourceId = typeof row.source_id === 'string' && row.source_id ? row.source_id : null;

    // 各查詢各自排隊（併發上限 2）；營業時段、休市、攤位費、招商的來源嵌在各自的查詢裡
    const [sessionRows, closureRows, planRows, recruitRows, goodsRows, sourceRow] = await Promise.all([
      this.run<Row[]>('讀取營業時段', signal, (s) =>
        abortable(
          this.sb
            .from('venue_sessions')
            .select(SESSION_COLUMNS)
            .eq('venue_id', venueId)
            .is('deleted_at', null)
            .order('opens_at', { ascending: true, nullsFirst: false }),
          s,
        ),
      ),
      this.run<Row[]>('讀取休市日期', signal, (s) =>
        abortable(
          this.sb
            .from('venue_closures')
            .select(CLOSURE_COLUMNS)
            .eq('venue_id', venueId)
            // 休市會一直累積（每年春節一筆；「取消這段休市」只能刪還沒結束的），畫面只列今天起 60 天內的：
            // 依期間由新到舊只讀最近幾筆，舊紀錄不用每次讀
            .order('during', { ascending: false })
            .limit(CLOSURE_FETCH_LIMIT),
          s,
        ),
      ),
      this.run<Row[]>('讀取攤位費', signal, (s) =>
        abortable(
          this.sb
            .from('stall_fee_plans')
            .select(FEE_PLAN_COLUMNS)
            .eq('venue_id', venueId)
            .is('deleted_at', null)
            .order('verified_at', { ascending: false, nullsFirst: false }),
          s,
        ),
      ),
      this.run<Row[]>('讀取招商資訊', signal, (s) =>
        abortable(
          this.sb.from('recruitments').select(RECRUITMENT_COLUMNS).eq('venue_id', venueId).is('deleted_at', null),
          s,
        ),
      ),
      this.run<Row[]>('讀取商品分類', signal, (s) =>
        abortable(this.sb.from('venue_goods').select(VENUE_GOODS_COLUMNS).eq('venue_id', venueId), s),
      ),
      sourceId
        ? this.run<Row | null>('讀取資料來源', signal, (s) =>
            abortable(this.sb.from('data_sources').select(DATA_SOURCE_COLUMNS).eq('id', sourceId), s).maybeSingle(),
          )
        : Promise.resolve(null),
    ]);

    const goods = goodsRows
      .map(mapGoods)
      .filter((g): g is GoodsCategory => g !== null)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    return {
      ...card,
      aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
      description: (row.description as string | null) ?? null,
      managerOrg: (row.manager_org as string | null) ?? null,
      websiteUrl: (row.website_url as string | null) ?? null,
      socialUrl: (row.social_url as string | null) ?? null,
      contactPhone: (row.contact_phone as string | null) ?? null,
      // v_venue_cards 不含 location_method；P1 介面用不到，固定視為人工定位
      locationMethod: 'pin',
      source: mapDataSource(sourceRow),
      sessions: sessionRows.map(mapSession),
      closures: closureRows.map(mapClosure).filter((c): c is VenueClosure => c !== null),
      feePlans: planRows.map(mapFeePlan),
      recruitments: recruitRows.map(mapRecruitment),
      goods,
      version: mapVersion(row.version),
      // 管理頁的「位置要確認」提醒用；只有 true 才算（沒有這欄＝不提醒，不把讀不到當成要處理）
      needsReview: row.needs_review === true,
    };
  }

  async search(q: string, opts?: SearchOptions): Promise<SearchResult[]> {
    // 去空白並截到 100 字（DB 對更長的 q 回 22023）；空字串不送
    const term = clampSearchQuery(q);
    if (!term) return [];
    const limit = Math.min(SEARCH_RPC_MAX_LIMIT, Math.max(1, Math.floor(opts?.limit ?? 20)));
    // 只搜場地（縣市與鄉鎮市區在手機上搜）。以前用 search_places：縣市與區名排在場地前面、最多 50 筆，
    // 搜「市」「區」時 50 筆全是縣市與區名，丟掉之後一個場地都不剩（migration 20261204000005）
    const rows = await this.run<Row[]>('搜尋', opts?.signal, (s) =>
      abortable(
        this.sb.rpc('search_venues', {
          q: term,
          p_county_code: opts?.countyCode ?? null,
          p_limit: limit,
        }),
        s,
      ),
    );
    return rows.map(mapVenueSearchRow).slice(0, limit);
  }

  async nearby(lng: number, lat: number, radiusM: number, opts?: NearbyOptions): Promise<NearbyVenue[]> {
    const rows = await this.run<Row[]>('查詢附近場地', opts?.signal, (s) =>
      abortable(
        this.sb.rpc('venues_nearby', {
          p_lng: roundCoord(lng),
          p_lat: roundCoord(lat),
          p_radius_m: Math.round(radiusM),
          p_limit: opts?.limit ?? 50,
        }),
        s,
      ),
    );
    return rows.map(mapNearby);
  }

  async inBBox(bbox: BBox, opts?: BBoxOptions): Promise<VenuePin[]> {
    // 同時只允許 1 個 bbox 請求：新的進來就取消舊的（排隊中或執行中皆然）
    const lane = this.bboxLane.next(opts?.signal);
    try {
      // p_limit 一律 ≤ 300（toBBoxRpcParams 夾住）
      const params = toBBoxRpcParams(bbox, { sessionTypes: opts?.sessionTypes, limit: opts?.limit });
      const rows = await this.run<Row[]>('查詢地圖範圍場地', lane.signal, (s) =>
        abortable(this.sb.rpc('venues_in_bbox', params), s),
      );
      return rows.map(mapPin);
    } finally {
      lane.cleanup();
    }
  }

  async recentFeePlans(limit: number, opts?: RequestOptions): Promise<StallFeePlanSummary[]> {
    const rows = await this.run<Row[]>('讀取攤位費', opts?.signal, (s) =>
      abortable(
        this.sb
          .from('v_stall_fee_plan_summary')
          .select(FEE_SUMMARY_COLUMNS)
          .eq('is_current', true)
          .not('verified_at', 'is', null)
          .order('verified_at', { ascending: false })
          .limit(limit),
        s,
      ),
    );
    return rows.map(mapFeeSummary);
  }

  async findVenues(
    filters: FindVenuesFilters,
    page?: FindVenuesPage,
    opts?: RequestOptions,
  ): Promise<FoundVenue[]> {
    const params = toFindVenuesRpcParams(filters, page);
    const rows = await this.run<Row[]>('找攤位', opts?.signal, (s) => abortable(this.sb.rpc(FIND_VENUES_RPC, params), s));
    return rows.map(mapFoundVenue);
  }

  async venueStatuses(ids: readonly string[], opts?: RequestOptions): Promise<VenueStatusLookup> {
    const signal = opts?.signal;
    const checked = new Set<string>();
    const statuses = new Map<string, VenueStatus>();
    let failed = 0;
    // 一批一批送（不用 Promise.all）：收藏上限 200 → 最多 4 批，不一次丟出全部請求；
    // RLS 讓匿名者只讀得到非草稿、未刪除的場地，v_venue_cards 再排除已刪除（管理員也一樣）
    const chunks = venueStatusChunks(ids);
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i];
      try {
        const rows = await this.run<Row[]>('讀取收藏場地狀態', signal, (s) =>
          abortable(this.sb.from('v_venue_cards').select(VENUE_STATUS_COLUMNS).in('id', chunk), s),
        );
        for (const id of chunk) checked.add(id);
        for (const row of rows) {
          // 不認得的狀態不猜：那個 id 當成沒查到（從 checked 拿掉），不會被標成已下架
          if (typeof row.id !== 'string') continue;
          const id = row.id.toLowerCase();
          if (isVenueStatus(row.status)) statuses.set(id, row.status);
          else if (checked.delete(id)) failed += 1;
        }
      } catch (err) {
        if (signal?.aborted) throw new QueueAbortError();
        const kind = classifyApiError(err);
        if (kind === 'network' || kind === 'rate_limited') {
          // 斷線、被限流：後面幾批也會失敗，不再送（不要每批都等到逾時、也不加重限流），一起算沒讀到
          failed += chunks.slice(i).reduce((n, c) => n + c.length, 0);
          break;
        }
        failed += chunk.length;
      }
    }
    return { checked, statuses, failed };
  }

  async getVenueStallLists(venueId: string, opts?: RequestOptions): Promise<VenueStallList[]> {
    // p_venue_id 是 uuid：網址上的 short_id 送過去只會得到 400，這裡直接當成沒有清單（畫面一律傳 getVenue 回傳的 id）
    if (!UUID_RE.test(venueId)) return [];
    const data = await this.run<unknown>('讀取攤位營業項目', opts?.signal, (s) =>
      abortable(this.sb.rpc(VENUE_STALL_LISTS_RPC, { p_venue_id: venueId }), s),
    );
    return mapVenueStallLists(data);
  }

  async searchStallItems(query: string, opts?: StallSearchRequestOptions): Promise<StallSearchResult> {
    // 參數照送（檢查在 DB：不合格回 PT400，不重試）；畫面送出前已用 parseStallQuery 擋掉空白與太長的查詢字
    const params = toSearchStallItemsRpcParams(query, { countyCode: opts?.countyCode ?? null, limit: opts?.limit });
    const data = await this.run<unknown>('查詢營業項目', opts?.signal, (s) =>
      abortable(this.sb.rpc(SEARCH_STALL_ITEMS_RPC, params), s),
    );
    return mapStallSearchResult(data);
  }
}
