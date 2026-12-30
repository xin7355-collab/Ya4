/**
 * 領域型別（App 內部一律 camelCase）。
 *
 * 對應資料庫契約（docs/brief §3，snake_case）。轉換集中在
 * `src/services/repositories/supabaseMappers.ts`，畫面與 hooks 只認得這裡的型別。
 */
import type { RegionKey } from '@/types/map';

export type { RegionKey };

/** ISO 星期：1 = 週一 … 7 = 週日 */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** 場地類型（venues.venue_kind） */
export type VenueKind =
  | 'public_market'
  | 'private_market'
  | 'night_market'
  | 'shopping_district'
  | 'fair_ground'
  | 'temple'
  | 'tourist_spot'
  | 'event_ground'
  | 'other';

/** 營業時段類型（venue_sessions.session_type）。區域頁分類磚以此為準，不看 venue_kind。 */
export type SessionType =
  | 'morning_market'
  | 'evening_market'
  | 'night_market'
  | 'weekend_fair'
  | 'temple_fair'
  | 'daytime_market'
  | 'other';

export type VenueStatus =
  | 'draft'
  | 'published'
  | 'temporarily_closed'
  | 'permanently_closed'
  | 'merged';

export type LocationMethod = 'pin' | 'import' | 'geocode' | 'gps' | 'district_centroid';

/**
 * 合法性依據（venues.legal_basis，DB 預設 'unknown'）。
 * 「找攤位」也列出 unknown，卡片上是灰色徽章；打開「只看合法性已查證」才排除（ADR-0021 補充八）。
 */
export type LegalBasis =
  | 'public_market'
  | 'vendor_zone'
  | 'licensed_night_market'
  | 'private_land'
  | 'private_market'
  | 'event_permit'
  | 'unknown';

/** 可信度等級（verification_level） */
export type VerificationLevel =
  | 'official_confirmed'
  | 'staff_verified'
  | 'community_reported'
  | 'unverified';

/** 時效（由 verified_at 與 freshness_policies 計算，不存欄位） */
export type Freshness = 'fresh' | 'aging' | 'stale' | 'historical';

/** freshness_policies.fact_type */
export type FreshnessFactType = 'venue_core' | 'venue_session' | 'stall_fee' | 'recruitment';

/** 前端顯示的四種可信度標籤 */
export type CredibilityLabel = 'official' | 'recent' | 'unverified' | 'outdated';

/**
 * 營業週期（venue_sessions.recurrence jsonb）。
 * DB 格式：{"kind":"weekly","byday":[1..7]}、{"kind":"daily","except_byday":[1]}、
 * {"kind":"lunar_monthly","days":[1,15]}、{"kind":"irregular","note":"..."}、{"kind":"unknown"}
 *
 * unknown（未提供）：只知道是哪一種市場（早市、夜市…），還沒查到哪幾天營業（ADR-0017 補充三十八）。
 * 和 irregular 不同：不定期是知道、但不是每週同一天。
 */
export type Recurrence =
  | { kind: 'weekly'; byday: IsoWeekday[] }
  | { kind: 'daily'; exceptByday?: IsoWeekday[] }
  | { kind: 'lunar_monthly'; days: number[] }
  | { kind: 'irregular'; note?: string }
  | { kind: 'unknown' };

export type SourceKind =
  | 'gov_open_data'
  | 'official_site'
  | 'official_social'
  | 'organizer_notice'
  | 'news'
  | 'field_visit'
  | 'phone_call'
  | 'user_submission'
  | 'partner'
  | 'other';

export type SourceLicense =
  | 'ogdl_tw_v1'
  | 'cc_by'
  | 'permission_granted'
  | 'fact_only'
  | 'unknown';

export interface DataSourceRef {
  id: string;
  kind: SourceKind;
  title: string;
  publisher: string | null;
  url: string | null;
  license: SourceLicense;
  attributionText: string | null;
  /** ISO 日期時間 */
  retrievedAt: string | null;
}

/** 營業時段 */
export interface VenueSession {
  id: string;
  sessionType: SessionType;
  recurrence: Recurrence;
  /** 'HH:MM'（台灣當地時間） */
  opensAt: string | null;
  /** 'HH:MM'（台灣當地時間） */
  closesAt: string | null;
  /** 收攤時間是否在隔天（跨午夜） */
  closesNextDay: boolean;
  /** 有效期間（含），'YYYY-MM-DD'；null 表示不限 */
  validFrom: string | null;
  /** 有效期間（不含），'YYYY-MM-DD'；null 表示不限 */
  validUntil: string | null;
  note: string | null;
  verificationLevel: VerificationLevel;
  verifiedAt: string | null;
  /**
   * 這筆時段的資料來源（場地頁「資料來源」區與可信度說明用；venue_sessions.source_id 嵌入 data_sources）。
   * null＝沒有記錄來源；undefined＝這次的查詢沒有讀來源（管理畫面的時段清單，或這版之前存在手機裡的快取）。
   */
  source?: DataSourceRef | null;
  /** 版本號（資料庫 trigger 管）：管理員「仍正確」時送回去，被別人先改過或剛剛已經確認過就擋下（PT409） */
  version: number;
}

/** 例外休市的原因（closure_reason） */
export type ClosureReason = 'lunar_new_year' | 'typhoon' | 'renovation' | 'festival' | 'other';

/**
 * 例外休市（venue_closures：春節、颱風、整修…）：營業中的場地某幾天不開。
 * 與場地的「暫停營業／已歇業」（venues.status、venueClosureNotice）不同：那是整個場地現在不開。
 * 期間與 SQL daterange 相同：from 含、until 不含（台灣日期 'YYYY-MM-DD'）；null＝沒有開始日／沒有結束日（例：整修，恢復日期未定）。
 */
export interface VenueClosure {
  id: string;
  from: string | null;
  until: string | null;
  reason: ClosureReason;
  /** 公開說明（venue_closures.note，例：除夕到初四休市）；管理員寫的字，一律純文字顯示 */
  note: string | null;
  /** 這筆休市的資料來源（場地頁「資料來源」區用）；null＝沒有記錄來源，undefined＝這次沒有讀來源 */
  source?: DataSourceRef | null;
}

// ---------- 攤位費 ----------

export type FeeComponentKind =
  | 'rent'
  | 'management'
  | 'cleaning'
  | 'electricity'
  | 'water'
  | 'association_dues'
  | 'application'
  | 'lottery'
  | 'deposit'
  | 'commission';

export type FeeUnit =
  | 'per_operating_day'
  | 'per_calendar_day'
  | 'per_week'
  | 'per_month'
  | 'per_quarter'
  | 'per_year'
  | 'per_event'
  | 'per_kwh'
  | 'per_lamp'
  | 'one_time';

export type GoodsScope = 'any' | 'food' | 'non_food' | 'drink' | 'other';

/** 攤位費組成項目：金額（新台幣元，整數）與百分比擇一 */
export interface StallFeeComponent {
  id: string;
  component: FeeComponentKind;
  amountMin: number | null;
  amountMax: number | null;
  pctMin: number | null;
  pctMax: number | null;
  unit: FeeUnit;
  refundable: boolean;
  note: string | null;
}

export interface StallFeePlan {
  id: string;
  venueId: string;
  planLabel: string;
  locationTier: string;
  goodsScope: GoodsScope;
  stallWidthM: number | null;
  stallDepthM: number | null;
  sizeNote: string | null;
  validFrom: string | null;
  validUntil: string | null;
  /** 'YYYY-MM-DD' */
  observedAt: string | null;
  verifiedAt: string | null;
  verificationLevel: VerificationLevel;
  source: DataSourceRef | null;
  note: string | null;
  /**
   * 有沒有供電、供水：null＝不知道（畫面顯示「未提供資料」，不能當成「沒有」；SPEC_V1_RECONCILIATION §4.1）。
   * 跟著方案走：改價時新方案帶過去，舊方案保留。
   */
  powerAvailable: boolean | null;
  waterAvailable: boolean | null;
  /** 擺攤限制（公開說明，純文字 ≤ 500 字，例：不可用明火、限非食品）；null＝沒有提供 */
  restrictions: string | null;
  components: StallFeeComponent[];
  /** 版本號（資料庫 trigger 管）：管理員「仍正確」時送回去，被別人先改過或剛剛已經確認過就擋下（PT409） */
  version: number;
}

/** v_stall_fee_plan_summary 的一列（「最近確認的攤位費」用；目前畫面未使用） */
export interface StallFeePlanSummary {
  planId: string;
  venueId: string;
  venueName: string;
  isDemo: boolean;
  countyName: string | null;
  districtName: string | null;
  planLabel: string;
  rentMin: number | null;
  rentMax: number | null;
  rentUnit: FeeUnit | null;
  hasDeposit: boolean;
  hasCommission: boolean;
  dailyEstimateMin: number | null;
  dailyEstimateMax: number | null;
  verifiedAt: string | null;
  verificationLevel: VerificationLevel;
}

// ---------- 招商 ----------

export type RecruitmentStatus = 'not_announced' | 'open' | 'closed' | 'full' | 'always_open';
export type ApplyMethod = 'online_form' | 'phone' | 'onsite' | 'email' | 'line' | 'other';
export type SelectionMethod = 'first_come' | 'lottery' | 'tender' | 'invitation' | 'review';

export interface Recruitment {
  id: string;
  venueId: string;
  status: RecruitmentStatus;
  /** 報名期間（含），'YYYY-MM-DD' */
  applyFrom: string | null;
  /** 報名期間（不含），'YYYY-MM-DD' */
  applyUntil: string | null;
  applyMethod: ApplyMethod | null;
  applyUrl: string | null;
  selection: SelectionMethod | null;
  quota: number | null;
  goodsRestrictions: string | null;
  foodSafetyReq: string | null;
  requiredDocuments: string[];
  contactNote: string | null;
  /** 精確截止時刻（timestamptz，ISO 字串）；有值時以此為準，顯示到分鐘（台灣時間） */
  deadlineAt: string | null;
  /** 結果公告時刻（timestamptz，ISO 字串） */
  resultAnnounceAt: string | null;
  verificationLevel: VerificationLevel;
  verifiedAt: string | null;
  /**
   * 這筆招商的資料來源（場地頁「資料來源」區與可信度說明用；recruitments.source_id 嵌入 data_sources）。
   * null＝沒有記錄來源；undefined＝這次的查詢沒有讀來源（管理畫面，或這版之前存在手機裡的快取）。
   */
  source?: DataSourceRef | null;
  /** 版本號（資料庫 trigger 管）：管理員「更新這筆」時送回去，被別人先改過就擋下（PT409） */
  version: number;
}

/**
 * 一筆招商的狀態、截止與公告網址：把招商清單變成文字分享出去時用（src/lib/shareText.ts）。
 * 清單卡片只有狀態和最後一天，沒有幾點截止，也沒有公告在哪裡；分享出去的文字一定要附官方公告。
 */
export interface RecruitmentNotice
  extends Pick<Recruitment, 'venueId' | 'status' | 'applyUntil' | 'deadlineAt' | 'applyUrl'> {
  /** 這筆資料的來源網址：沒有報名網址時用它；沒有記錄來源是 null */
  sourceUrl: string | null;
}

// ---------- 分類 ----------

export interface GoodsCategory {
  code: string;
  parentCode: string | null;
  name: string;
  /** lucide 圖示名稱 */
  icon: string | null;
  sortOrder: number;
}

// ---------- 場地 ----------

/** 清單卡片（對應 v_venue_cards） */
export interface VenueCard {
  id: string;
  shortId: string | null;
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  status: VenueStatus;
  isDemo: boolean;
  countyCode: string;
  countyName: string;
  districtCode: string;
  districtName: string;
  address: string | null;
  lng: number;
  lat: number;
  /**
   * 場地說明（正在改建、這裡是中繼市場、只有誰能申請…）：卡片寫開頭約兩行（src/lib/cardNote.ts），場地頁寫全文。
   * null＝沒有說明；undefined＝不知道（這版之前存在手機裡的清單）：都不寫。
   */
  description?: string | null;
  sessionTypes: SessionType[];
  /**
   * 每週哪幾天營業（農曆、不定期不列，可能是空的）：卡片寫「週二至週日」，清單的先後也看它。
   * undefined＝不知道（場地頁直接讀時段；這版之前存在手機裡的清單）：不寫、當成沒有。
   */
  weekdays?: IsoWeekday[];
  /** 最新有效方案的攤位租金區間（新台幣元） */
  rentMin: number | null;
  rentMax: number | null;
  rentUnit: FeeUnit | null;
  /**
   * 場地頁列不列得出攤位費方案（目前有效或未來生效）。沒有租金不代表沒有資料：可能只收管理費或抽成。
   * null／undefined＝不知道（還沒更新的資料庫、這版之前存在手機裡的快取）：卡片照舊寫「攤位費見詳情」。
   */
  hasFeePlan?: boolean | null;
  /**
   * 目前有效的方案全部限定品項（例如只查得到豬肉攤的租金）：卡片在金額旁邊寫「只適用部分品項」。
   * null／undefined＝不知道（同上）：不寫這一句。
   */
  feeGoodsLimited?: boolean | null;
  recruitmentStatus: RecruitmentStatus | null;
  /**
   * 招商中還能報名的最後一天（台灣日期；好幾筆時取最早截止的）：卡片寫「12/28（一）截止」。
   * null＝沒寫截止、常態招商、不是招商中；undefined＝不知道（同上）：都只寫狀態。
   */
  recruitmentLastDay?: string | null;
  verificationLevel: VerificationLevel;
  verifiedAt: string | null;
  freshness: Freshness;
}

export interface VenueDetail extends VenueCard {
  aliases: string[];
  description: string | null;
  managerOrg: string | null;
  websiteUrl: string | null;
  socialUrl: string | null;
  /**
   * 管理或主辦單位的電話（統一寫法，例：04-2222-3333 轉 123；src/lib/contactPhone.ts）。
   * 20261204000003 之前存進去的舊值可能看不懂：場地頁用 dialablePhone 判斷，看不懂就不顯示「打電話」。
   */
  contactPhone: string | null;
  locationMethod: LocationMethod;
  /**
   * 位置誤差（公尺）：推估的位置才有，門牌、官方座標、人工標的點是 null。場地頁與分享文字用 locationRange 寫出範圍。
   * undefined：這版之前存在手機裡的快取沒有這個欄位（重新讀取後補上）。
   */
  locationAccuracyM?: number | null;
  source: DataSourceRef | null;
  sessions: VenueSession[];
  /**
   * 例外休市（場地頁營業時段模組列出今天起 60 天內的；今天在休市期間不標「營業中」，改標「今天休市」）。
   * undefined：這版之前存在手機裡的快取沒有這個欄位（重新讀取後補上）——當成不知道，不列、也不判斷今天休市。
   */
  closures?: VenueClosure[];
  feePlans: StallFeePlan[];
  recruitments: Recruitment[];
  goods: GoodsCategory[];
  /** 場地本身的版本號（名稱、位置等基本資料；資料庫 trigger 管）：管理員「仍正確」時送回去比對 */
  version: number;
  /**
   * 位置在行政區界外、系統先歸到最近的區（venues.needs_review）：管理頁提醒「位置沒錯」或改位置。
   * 公開頁不顯示（對逛的人沒有意義）
   */
  needsReview: boolean;
}

/** 收藏清單、搜尋結果用：一個場地現在的情形，和清單卡片同樣的欄位 */
export type VenueStatusInfo = Pick<VenueCard, 'status' | 'recruitmentStatus' | 'recruitmentLastDay' | 'description'>;

/**
 * 收藏清單用：依 id 批次查到的目前情形（v_venue_cards）。
 * checked＝查詢成功的 id；查詢成功卻不在 statuses 裡＝公開讀不到（刪除、改回草稿）。
 * 查詢失敗的 id 不在 checked 裡（不能把「沒查到」當成「已下架」），failed 是失敗的筆數。
 */
export interface VenueStatusLookup {
  checked: ReadonlySet<string>;
  statuses: ReadonlyMap<string, VenueStatusInfo>;
  failed: number;
}

/** 地圖標記（venues_in_bbox） */
export interface VenuePin {
  id: string;
  shortId: string | null;
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  lng: number;
  lat: number;
  sessionTypes: SessionType[];
}

/** venues_nearby 的結果 */
export interface NearbyVenue extends VenuePin {
  distanceM: number;
}

export interface BBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface CountyVenueCount {
  countyCode: string;
  venueCount: number;
  /**
   * 其中知道是哪一種市場／有攤位費方案／登記了可擺類別的場地數（migration 20261225000007）。找攤位設了這些條件時，
   * 沒有那種資料的場地不會出現，畫面要說清楚還差多少（src/lib/coverage.ts）。
   * 沒有這幾欄或 null＝不知道（手機裡的舊快取），不能當成 0：0 的意思是「都還沒有資料」。
   */
  sessionVenueCount?: number | null;
  feeVenueCount?: number | null;
  goodsVenueCount?: number | null;
  /** 其中知道哪幾天營業的（migration 20261226000001）。只知道是哪一種市場的不算：用星期篩選時看這一欄 */
  openDaysVenueCount?: number | null;
  /**
   * 各時段類型各有幾個場地（migration 20261226000003）；沒列的類型＝0。同一個場地有兩種時段會各算一次，不能相加成總數。
   * 沒有這一欄或 null＝不知道（手機裡的舊快取），不能當成 0。
   */
  sessionCounts?: Partial<Record<SessionType, number>> | null;
}

/**
 * 每個鄉鎮市區的場地數：total 為不重複場地數；bySession 為各時段類型的場地數（同一場地有兩種時段會各算一次）；
 * otherVenueCount 為「其他」分類磚的不重複場地數（有任一假日市集／廟會／日間市場／其他時段，一個場地只算一次）。
 * 「其他」不能用 bySession 相加：同時有假日市集與廟會的場地會被算兩次，磚的數字就和清單筆數對不起來。
 */
export interface DistrictVenueCount {
  districtCode: string;
  total: number;
  bySession: Partial<Record<SessionType, number>>;
  otherVenueCount: number;
  /**
   * 知道是哪一種市場的場地數（一個場地只算一次；migration 20261225000007）。total 減它＝沒有算進任何一個分類磚的場地數。
   * 沒有或 null＝不知道，不能當成 0。
   */
  sessionVenueCount?: number | null;
}

export type SearchResultKind = 'county' | 'district' | 'venue';

/** 營業狀態、招商、場地說明（VenueStatusInfo）只有場地才有；App 不認得的營業狀態也沒有（不猜） */
export interface SearchResult extends Partial<VenueStatusInfo> {
  kind: SearchResultKind;
  /** 縣市/鄉鎮市區代碼或場地 uuid */
  id: string;
  title: string;
  subtitle: string | null;
  lng: number | null;
  lat: number | null;
  /**
   * 排序（越小越前）：0 完全符合、1 前綴、2 包含；場地另有 3 拆解比對（俗稱：「六合夜市」找到「六合二路攤販臨時集中場」）、
   * 4 只是那個縣市／區的夜市或市場（「新化市場」裡新化區其他的市場；src/lib/venueSearch.ts）
   */
  rank: number;
  isDemo?: boolean;
  /** 場地的全部別名（搜尋結果用來寫「又稱「…」」）；縣市與鄉鎮市區沒有這一欄 */
  aliases?: readonly string[];
}

/** 示意資料／正式資料庫／正式資料放成檔案的網頁版（src/services/dataSource.ts） */
export type DataMode = 'mock' | 'supabase' | 'files';

// ---------- 找攤位（find_venues） ----------

/**
 * 找攤位篩選條件（對應 DB public.find_venues 參數；未設定＝不限）。
 * 經緯度在送出前四捨五入到小數 3 位（約 100 公尺，見 src/lib/geo.ts roundCoord）。
 */
export interface FindVenuesFilters {
  /** 使用者位置（有值時依距離排序並回傳 distance_m） */
  near?: { lng: number; lat: number } | null;
  /** 距離上限（公里）；沒有 near 時忽略 */
  radiusKm?: number | null;
  /** ISO 星期 1–7（今天請先依台灣時間換算） */
  weekday?: IsoWeekday | null;
  sessionTypes?: SessionType[] | null;
  /** 每營業日攤位費上限（新台幣元）；有值時排除無法估算者 */
  maxDailyFee?: number | null;
  /** 可擺類別代碼（goods_categories；第一層代碼也涵蓋其子類別，選子類也符合只標其上層的場地） */
  goods?: string[] | null;
  /** 只看招商中（open／always_open） */
  recruitingOnly?: boolean;
  countyCode?: string | null;
  districtCode?: string | null;
  /** 包含合法性未查證的場地（沒給＝false，和 find_venues 的預設值一樣；「找攤位」平常送 true） */
  includeUnknownLegal?: boolean;
  /** 先照縣市（地圖的順序）、鄉鎮市區排，同一區裡再照原本的順序（首頁的清單） */
  byArea?: boolean;
}

export interface FindVenuesPage {
  /** 預設 20，上限 50 */
  limit?: number;
  offset?: number;
}

/** find_venues 的一列 */
export interface FoundVenue {
  id: string;
  shortId: string | null;
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  districtCode: string;
  districtName: string;
  countyCode: string;
  countyName: string;
  lng: number;
  lat: number;
  /** 與 near 的距離（公尺）；沒有座標時為 null */
  distanceM: number | null;
  sessionTypes: SessionType[];
  /** 每週營業星期（農曆／不定期不列入，可能為空陣列） */
  weekdays: IsoWeekday[];
  /** 每營業日攤位費估算（各方案的最低／最高）；無法估算為 null */
  dailyFeeMin: number | null;
  dailyFeeMax: number | null;
  hasCommission: boolean;
  /** 場地頁列不列得出攤位費方案（同 VenueCard.hasFeePlan）；null／undefined＝不知道 */
  hasFeePlan?: boolean | null;
  /** 目前有效的方案全部限定品項（同 VenueCard.feeGoodsLimited）；null／undefined＝不知道 */
  feeGoodsLimited?: boolean | null;
  recruitmentStatus: RecruitmentStatus | null;
  /** 招商中還能報名的最後一天（同 VenueCard.recruitmentLastDay） */
  recruitmentLastDay?: string | null;
  /** 場地說明（同 VenueCard.description） */
  description?: string | null;
  verificationLevel: VerificationLevel;
  verifiedAt: string | null;
  freshness: Freshness;
  isDemo: boolean;
}

// ---------- 攤位營業項目（ADR-0020：get_venue_stall_lists、search_stall_items） ----------

/** items＝逐攤營業項目（每一攤賣什麼）；categories＝分類攤數（蔬菜幾攤、水產幾攤，分不到單一品項） */
export type StallListKind = 'items' | 'categories';

/** 清單上的一種營業項目（或分類）與攤數 */
export interface StallListItem {
  /** 清單上的原文（可能含攤名或品牌，例：「蕃薯潘地瓜球」；照原文純文字顯示） */
  label: string;
  stallCount: number;
}

/** 攤位清單的出處（get_venue_stall_lists 的 source：沒有 id，不能套 DataSourceRef） */
export interface StallListSource {
  title: string;
  publisher: string | null;
  url: string | null;
  license: SourceLicense;
  attributionText: string | null;
  /** ISO 日期時間 */
  retrievedAt: string | null;
}

/** 清單本身的摘要（場地頁的每一份清單、查詢結果的每一個場地都有） */
export interface StallListSummary {
  kind: StallListKind;
  /** true＝清單涵蓋整個場地（逐攤清單才能說「清冊上沒有人賣」） */
  isComplete: boolean;
  /** 清單的資料日期 'YYYY-MM-DD'（資料集標示的日期，不是抓下來的日期） */
  asOf: string;
  /** 清單上有營業項目的攤數 */
  totalStalls: number;
  /** 清單上標成空攤的攤數；null＝清單沒有寫 */
  vacantStalls: number | null;
}

/** 場地的一份攤位清單（get_venue_stall_lists 的一筆；逐攤清單在前、資料日期新的在前） */
export interface VenueStallList extends StallListSummary {
  id: string;
  verificationLevel: VerificationLevel;
  verifiedAt: string | null;
  /** 資料集本身的網址（https://） */
  datasetUrl: string;
  source: StallListSource | null;
  /** 依攤數多到少、同數依字碼 */
  items: StallListItem[];
}

/** search_stall_items 的一個場地；招商與說明和清單卡片、收藏、搜尋結果同一套 */
export interface StallSearchVenue extends VenueStatusInfo {
  venueId: string;
  shortId: string | null;
  name: string;
  districtCode: string;
  /** published 或 temporarily_closed（已歇業、草稿、刪除的不會出現） */
  status: VenueStatus;
  isDemo: boolean;
  /** 決定這個場地結果的那一份清單 */
  list: StallListSummary;
  /** 符合的攤數（清冊上沒有寫到、不知道：0） */
  matchedStalls: number;
  /** 符合的營業項目原文（依攤數多到少、同數依字碼） */
  matchedItems: StallListItem[];
}

export interface StallSearchGroup {
  /** 這一組全部的場地數（venues 最多列 limit 個） */
  total: number;
  /** 其中現在能報名的有幾個：算整組，不是只算列出來的；暫停營業的不算 */
  recruiting: number;
  venues: StallSearchVenue[];
}

/** 「我要賣什麼」的查詢結果 */
export interface StallSearchResult {
  /** 清單上有人賣（依符合的攤數多到少） */
  sold: StallSearchGroup;
  /** 完整的逐攤清單上沒有寫到（現在能報名的在前，再依總攤數多到少）——是「清冊上沒有」，不是「確定沒人賣」 */
  notListed: StallSearchGroup;
  /** 只有分類攤數或不完整的清單，看不出有沒有人賣（現在能報名的在前，再依名稱） */
  unknown: StallSearchGroup;
  /** 範圍內還沒有任何攤位清單的場地數 */
  noData: number;
  /** 各縣市有攤位清單的場地數（不受縣市條件影響；依縣市代碼） */
  coverage: { countyCode: string; venues: number }[];
}

/** 「我要賣什麼」的查詢條件 */
export interface StallSearchOptions {
  /** 5 碼縣市代碼；null＝全國 */
  countyCode?: string | null;
  /** 每組最多列幾個場地（1–50，預設 30） */
  limit?: number;
}
