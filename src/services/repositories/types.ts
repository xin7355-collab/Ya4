/**
 * 資料存取介面（ADR-005）。畫面與 hooks 只透過此介面取資料：
 * - MockVenueRepository：讀 src/data/demo（未設定 Supabase 環境變數時使用，Expo Go 直接可測）
 * - SupabaseVenueRepository：呼叫 RPC / 視圖
 *
 * 所有方法都接受 AbortSignal（TanStack Query 傳入），切換查詢時可取消舊請求。
 */
import type {
  BBox,
  CountyVenueCount,
  DataMode,
  DistrictVenueCount,
  FindVenuesFilters,
  FindVenuesPage,
  FoundVenue,
  NearbyVenue,
  RecruitmentNotice,
  SearchResult,
  SessionType,
  StallFeePlanSummary,
  StallSearchOptions,
  StallSearchResult,
  VenueCard,
  VenueDetail,
  VenuePin,
  VenueStallList,
  VenueStatusLookup,
} from '@/types/domain';

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface SearchOptions extends RequestOptions {
  /** 限定縣市（5 碼代碼） */
  countyCode?: string;
  limit?: number;
}

export interface BBoxOptions extends RequestOptions {
  sessionTypes?: SessionType[];
  /** 預設 300，超過也一律夾成 300（clampBBoxLimit；DB 上限雖為 1000）；畫面上最多顯示 150 個標記 */
  limit?: number;
}

export interface NearbyOptions extends RequestOptions {
  limit?: number;
}

/** 「我要賣什麼」：縣市（null＝全國）、每組幾個場地（沒給＝DB 預設 30） */
export interface StallSearchRequestOptions extends RequestOptions, StallSearchOptions {}

export interface VenueRepository {
  readonly mode: DataMode;

  /** 某鄉鎮市區的已發佈場地；指定 sessionType 時只回有該時段的場地 */
  listByDistrict(
    districtCode: string,
    sessionType?: SessionType,
    opts?: RequestOptions,
  ): Promise<VenueCard[]>;

  /** 各縣市已發佈場地數（首頁地圖著色用；沒有場地的縣市不回傳）。DB 端彙總：v_county_venue_counts */
  countsByCounty(opts?: RequestOptions): Promise<CountyVenueCount[]>;

  /**
   * 某縣市各鄉鎮市區的場地數（含各時段類型；沒有場地的區不回傳）。
   * DB 端彙總：total ← v_district_venue_totals、bySession ← v_district_venue_counts
   */
  countsByDistrict(countyCode: string, opts?: RequestOptions): Promise<DistrictVenueCount[]>;

  /** 場地詳情（id 可為 uuid 或 short_id）；找不到回傳 null */
  getVenue(id: string, opts?: RequestOptions): Promise<VenueDetail | null>;

  /**
   * 搜尋場地（只回 kind = 'venue'）。縣市與鄉鎮市區由前端從地圖資產搜尋
   * （src/features/search/localPlaces.ts），不經網路。
   * q 先去頭尾空白並截到 100 字（clampSearchQuery；DB 對更長的 q 回 22023）；空字串回 []。
   */
  search(q: string, opts?: SearchOptions): Promise<SearchResult[]>;

  /** 附近場地，依距離排序 */
  nearby(lng: number, lat: number, radiusM: number, opts?: NearbyOptions): Promise<NearbyVenue[]>;

  /** 地圖可視範圍內的場地 */
  inBBox(bbox: BBox, opts?: BBoxOptions): Promise<VenuePin[]>;

  /** 最近確認的攤位費方案 */
  recentFeePlans(limit: number, opts?: RequestOptions): Promise<StallFeePlanSummary[]>;

  /**
   * 找攤位（DB find_venues）：星期、距離、攤費上限、可擺類別、招商中、合法性。
   * 座標在送出前四捨五入到小數 3 位；每頁預設 20、上限 50。
   */
  findVenues(filters: FindVenuesFilters, page?: FindVenuesPage, opts?: RequestOptions): Promise<FoundVenue[]>;

  /**
   * 分享招商清單用（v_recruitment_notices）：這幾個場地現在能報名的每一筆招商（狀態、截止、公告網址）；已截止的不給。
   * 一次一個請求，呼叫端最多傳 FIND_MAX_LIMIT 個；空陣列不送。
   */
  recruitmentNotices(venueIds: readonly string[], opts?: RequestOptions): Promise<RecruitmentNotice[]>;

  /**
   * 收藏清單用：依 id 批次查目前狀態（v_venue_cards 的 id、status；每批 50 個、一批一批送，經請求佇列）。
   * 不是 uuid 的 id 不查、也不放進 checked。某一批失敗不丟錯：那一批的 id 不放進 checked、算進 failed
   * （畫面說出幾個沒讀到，不會說成「已下架」）；斷線或被限流時後面幾批不再送、一起算失敗。
   * 只有呼叫端取消才丟出（AbortError）。
   */
  venueStatuses(ids: readonly string[], opts?: RequestOptions): Promise<VenueStatusLookup>;

  /**
   * 場地頁「攤位營業項目」（DB get_venue_stall_lists，ADR-0020）：venueId 用 uuid（getVenue 回傳的 id，
   * 網址上的可能是 short_id）；沒有清單回 []。逐攤清單在前、資料日期新的在前；營業項目依攤數多到少、同數依字碼。
   */
  getVenueStallLists(venueId: string, opts?: RequestOptions): Promise<VenueStallList[]>;

  /**
   * 「我要賣什麼」（DB search_stall_items，ADR-0020）：query 送 parseStallQuery 的 text（已去頭尾空白）。
   * 參數不合格 → RepositoryError（status 400、code PT400，訊息與 DB 相同）；畫面送出前已用 parseStallQuery 擋掉查詢字的錯誤。
   */
  searchStallItems(query: string, opts?: StallSearchRequestOptions): Promise<StallSearchResult>;
}

/** 由 AbortSignal 取消時拋出的錯誤 */
export class RequestAbortedError extends Error {
  constructor() {
    super('請求已取消');
    this.name = 'AbortError';
  }
}

/**
 * 伺服器回傳錯誤（含 HTTP 狀態與 PostgREST／SQLSTATE code）。
 * 分類與是否重試見 src/lib/apiError.ts：只重試網路錯誤（status 0）與 5xx；
 * PT429／429 限流、PT404／PT409 與其他 4xx 不重試。
 */
export class RepositoryError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'RepositoryError';
  }
}
