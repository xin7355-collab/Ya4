/**
 * SupabaseVenueRepository：呼叫 DB 契約（brief §3＋補充 v2）。
 *
 * RPC（SECURITY INVOKER，anon 可執行）：
 *   find_venues(13 個參數，見 toFindVenuesRpcParams)
 *   search_places(q, p_county_code, p_limit)
 *   venues_in_bbox(min_lng, min_lat, max_lng, max_lat, p_session_types, p_limit)
 *   venues_nearby(p_lng, p_lat, p_radius_m, p_limit)
 * 視圖（security_invoker）：v_venue_cards、v_district_venue_counts、v_stall_fee_plan_summary
 * 資料表（RLS：匿名者只看得到非草稿、未刪除）：venue_sessions、stall_fee_plans、
 *   stall_fee_components、recruitments、venue_goods、goods_categories、data_sources
 * 管理員/審核員的 RLS 看得到已刪除列，因此查詢一律再加 deleted_at is null；
 * 清單與計數只取 status = 'published'（與 RPC 相同）。
 *
 * 請求控制（ADR-0006）：
 * - 每個網路呼叫都經過全域 requestQueue（同時最多 2 個，可取消）
 * - venues_in_bbox 同時只允許 1 個：新的進來就取消舊的
 * - 使用者座標送出前四捨五入到小數 3 位
 *
 * 空間查詢只走 RPC（PostgREST 不能做空間過濾）。
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { roundCoord } from '@/lib/geo';
import { QueueAbortError, createLatestOnly, requestQueue, type RequestQueue } from '@/lib/requestQueue';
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
  VenueCard,
  VenueDetail,
  VenuePin,
} from '@/types/domain';

import {
  FEE_PLAN_COLUMNS,
  FEE_SUMMARY_COLUMNS,
  FIND_VENUES_RPC,
  RECRUITMENT_COLUMNS,
  SESSION_COLUMNS,
  VENUE_CARD_COLUMNS,
  VENUE_DETAIL_COLUMNS,
  VENUE_GOODS_COLUMNS,
  mapFeePlan,
  mapFeeSummary,
  mapFlatSource,
  mapFoundVenue,
  mapGoods,
  mapNearby,
  mapPin,
  mapRecruitment,
  mapSearchRow,
  mapSession,
  mapVenueCard,
  toFindVenuesRpcParams,
} from './supabaseMappers';
import {
  RepositoryError,
  type BBoxOptions,
  type NearbyOptions,
  type RequestOptions,
  type SearchOptions,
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

/** PostgREST 回應：有 error 就丟出（讓 TanStack Query 重試/顯示錯誤）；取消的請求丟 AbortError（不重試） */
export function unwrap<T>(res: PgResponse, what: string, signal?: AbortSignal): T {
  if (res.error) {
    if (signal?.aborted || res.error.message.startsWith('AbortError')) throw new QueueAbortError();
    throw new RepositoryError(`${what}失敗：${res.error.message}`, res.status ?? null, res.error.code ?? null);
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
    // P1 資料量小（< 數千筆），直接取 county_code 在前端彙總；資料量變大時改為 view/RPC 彙總
    const rows = await this.run<Row[]>('讀取縣市場地數', opts?.signal, (s) =>
      abortable(this.sb.from('v_venue_cards').select('county_code').eq('status', 'published'), s),
    );
    const counts = new Map<string, number>();
    for (const r of rows) {
      const code = String(r.county_code);
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return Array.from(counts, ([countyCode, venueCount]) => ({ countyCode, venueCount }));
  }

  async countsByDistrict(countyCode: string, opts?: RequestOptions): Promise<DistrictVenueCount[]> {
    const [bySession, totals] = await Promise.all([
      this.run<Row[]>('讀取鄉鎮市區場地數', opts?.signal, (s) =>
        abortable(
          this.sb
            .from('v_district_venue_counts')
            .select('district_code, session_type, venue_count')
            .eq('county_code', countyCode),
          s,
        ),
      ),
      this.run<Row[]>('讀取鄉鎮市區場地數', opts?.signal, (s) =>
        abortable(
          this.sb.from('v_venue_cards').select('district_code').eq('county_code', countyCode).eq('status', 'published'),
          s,
        ),
      ),
    ]);

    const map = new Map<string, DistrictVenueCount>();
    const ensure = (code: string) => {
      let row = map.get(code);
      if (!row) {
        row = { districtCode: code, total: 0, bySession: {} };
        map.set(code, row);
      }
      return row;
    };
    for (const r of totals) ensure(String(r.district_code)).total += 1;
    for (const r of bySession) {
      const row = ensure(String(r.district_code));
      const t = r.session_type as SessionType;
      row.bySession[t] = (row.bySession[t] ?? 0) + Number(r.venue_count ?? 0);
    }
    return Array.from(map.values());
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

    // 四個查詢各自排隊（併發上限 2）
    const [sessionRows, planRows, recruitRows, goodsRows] = await Promise.all([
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
      // v_venue_cards 不含 location_method；P1 介面用不到，固定視為人工定位
      locationMethod: 'pin',
      source: mapFlatSource(row),
      sessions: sessionRows.map(mapSession),
      feePlans: planRows.map(mapFeePlan),
      recruitments: recruitRows.map(mapRecruitment),
      goods,
    };
  }

  async search(q: string, opts?: SearchOptions): Promise<SearchResult[]> {
    const limit = opts?.limit ?? 20;
    // RPC 也會回縣市/鄉鎮市區（前端已在本機搜尋），多要一些再只取場地
    const rows = await this.run<Row[]>('搜尋', opts?.signal, (s) =>
      abortable(this.sb.rpc('search_places', { q, p_county_code: opts?.countyCode ?? null, p_limit: limit + 30 }), s),
    );
    return rows
      .map(mapSearchRow)
      .filter((r) => r.kind === 'venue')
      .slice(0, limit);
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
      const rows = await this.run<Row[]>('查詢地圖範圍場地', lane.signal, (s) =>
        abortable(
          this.sb.rpc('venues_in_bbox', {
            min_lng: bbox.minLng,
            min_lat: bbox.minLat,
            max_lng: bbox.maxLng,
            max_lat: bbox.maxLat,
            p_session_types: opts?.sessionTypes && opts.sessionTypes.length > 0 ? opts.sessionTypes : null,
            p_limit: opts?.limit ?? 300,
          }),
          s,
        ),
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
}
