/**
 * DB（snake_case）→ 領域型別（camelCase）轉換。欄位名稱即 DB 契約，變更時兩邊同步。
 */
import { SESSION_TYPE_ORDER, tileOfSession, VENUE_KINDS } from '@/constants/kinds';
import { parseClosureRange } from '@/lib/closures';
import { normalizeFindFilters, normalizePage } from '@/lib/findVenues';
import { clampBBoxLimit } from '@/lib/geo';
import { computeFreshness } from '@/lib/freshness';
import { normalizeTime } from '@/lib/schedule';
import { isVenueStatus } from '@/lib/venueStatus';
import type {
  BBox,
  ClosureReason,
  CountyVenueCount,
  DataSourceRef,
  DistrictVenueCount,
  FindVenuesFilters,
  FindVenuesPage,
  FoundVenue,
  Freshness,
  GoodsCategory,
  IsoWeekday,
  LegalBasis,
  NearbyVenue,
  Recruitment,
  RecruitmentNotice,
  Recurrence,
  SearchResult,
  SessionType,
  SourceLicense,
  StallFeeComponent,
  StallFeePlan,
  StallFeePlanSummary,
  StallListItem,
  StallListKind,
  StallListSource,
  StallListSummary,
  StallSearchGroup,
  StallSearchOptions,
  StallSearchResult,
  StallSearchVenue,
  VenueCard,
  VenueClosure,
  VenueDetail,
  VenueKind,
  VenuePin,
  VenueSession,
  VenueStallList,
  VenueStatus,
  VenueStatusInfo,
  VerificationLevel,
} from '@/types/domain';

// ---------- 欄位清單（select 字串） ----------

/** v_venue_cards：清單卡片欄位 */
export const VENUE_CARD_COLUMNS =
  'id, short_id, name, venue_kind, legal_basis, status, is_demo, county_code, county_name, district_code, district_name, address, lng, lat, description, session_types, weekdays, rent_min, rent_max, rent_unit, has_fee_plan, fee_goods_limited, recruitment_status, recruitment_last_day, verification_level, verified_at, freshness';

/**
 * 場地頁一次讀完：場地＋來源、營業時段、休市、攤位費、招商、可擺類別（ADR-0006 補充一；DATABASE.md §5.2）。
 * 每一段給哪些欄位由資料庫函式決定，和下面 mapVenueDetail 讀的一樣多（venueDetailContract.test.ts 逐段比對）。
 * 要多讀一個欄位：先寫 migration 重建函式並部署，再改這裡，不然手機上那一塊會一直是空的。
 */
export const VENUE_DETAIL_RPC = 'get_venue_detail';

/** v_venue_cards：收藏清單批次查現在的情形（營業狀態、招商、說明） */
export const VENUE_STATUS_COLUMNS = 'id, status, recruitment_status, recruitment_last_day, description';

/** v_recruitment_notices：分享招商清單要附的截止時刻與公告網址 */
export const RECRUITMENT_NOTICE_COLUMNS = 'venue_id, status, apply_window, deadline_at, apply_url, source_url';

export const FEE_SUMMARY_COLUMNS =
  'plan_id, venue_id, venue_name, is_demo, county_name, district_name, plan_label, rent_min, rent_max, rent_unit, has_deposit, has_commission, daily_estimate_min, daily_estimate_max, verified_at, verification_level, is_current';

/** v_county_venue_counts：各縣市 published 場地數（DB 端彙總，不把場地列拉到前端） */
export const COUNTY_COUNTS_VIEW = 'v_county_venue_counts';
export const COUNTY_COUNT_COLUMNS =
  'county_code, venue_count, session_venue_count, fee_venue_count, goods_venue_count, open_days_venue_count, session_counts';

/**
 * v_district_venue_totals：各鄉鎮市區 published 場地總數（一個場地只算一次）＋「其他」分類磚的不重複場地數
 * （other_venue_count，migration 20261204000004；舊版資料庫沒有這欄會整個查詢失敗：先部署資料庫再推 App）
 */
export const DISTRICT_TOTALS_VIEW = 'v_district_venue_totals';
export const DISTRICT_TOTAL_COLUMNS = 'district_code, venue_count, other_venue_count, session_venue_count';

/** v_district_venue_counts：各鄉鎮市區 × 時段類型的場地數（同一場地多種時段會分別計入） */
export const DISTRICT_SESSION_COUNTS_VIEW = 'v_district_venue_counts';
export const DISTRICT_SESSION_COUNT_COLUMNS = 'district_code, session_type, venue_count';

// ---------- 小工具 ----------

type Row = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : v == null ? null : String(v));
const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const bool = (v: unknown): boolean => v === true;
/** 三態布林：true／false 照原樣，其他（null、沒給）＝不知道。不可用 bool()，否則「不知道」會變成「沒有」 */
const optBool = (v: unknown): boolean | null => (v === true ? true : v === false ? false : null);
const arr = <T = string>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/**
 * 版本號（管理員「仍正確」「更新這筆」送回伺服器比對）。舊版資料庫或沒選到時當 1：
 * 伺服器的版本不同會回 PT409，不會蓋掉資料，所以猜錯只會擋下、不會寫壞。
 */
export function mapVersion(v: unknown): number {
  const n = num(v);
  return n !== null && Number.isInteger(n) && n >= 1 ? n : 1;
}

/**
 * PostgreSQL daterange 文字（PostgREST 輸出，如 "[2026-01-01,)"、"[2026-01-01,2026-07-01)"、"empty"）
 * → { from: 含, until: 不含 }。daterange 一律被正規化為 [) 形式。
 */
export function parseDateRange(v: unknown): { from: string | null; until: string | null } {
  if (typeof v !== 'string' || v === 'empty') return { from: null, until: null };
  const m = /^([[(])\s*"?([^,"]*)"?\s*,\s*"?([^\])"]*)"?\s*([\])])$/.exec(v.trim());
  if (!m) return { from: null, until: null };
  return { from: m[2] || null, until: m[3] || null };
}

/**
 * DB recurrence jsonb → Recurrence（except_byday → exceptByday）。
 * 不認得的寫法（資料庫比這版 App 新）當成未提供，不當成不定期：「不定期」是知道、但不是每週同一天，寫出來就是錯的資訊。
 */
export function mapRecurrence(v: unknown): Recurrence {
  const r = (v ?? {}) as Row;
  switch (r.kind) {
    case 'weekly':
      return { kind: 'weekly', byday: arr<IsoWeekday>(r.byday) };
    case 'daily':
      return { kind: 'daily', exceptByday: arr<IsoWeekday>(r.except_byday) };
    case 'lunar_monthly':
      return { kind: 'lunar_monthly', days: arr<number>(r.days) };
    case 'irregular':
      return { kind: 'irregular', note: str(r.note) ?? undefined };
    default:
      return { kind: 'unknown' };
  }
}

export function mapDataSource(v: unknown): DataSourceRef | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Row;
  return {
    id: String(r.id),
    kind: (r.kind as DataSourceRef['kind']) ?? 'other',
    title: str(r.title) ?? '',
    publisher: str(r.publisher),
    url: str(r.url),
    license: (r.license as DataSourceRef['license']) ?? 'unknown',
    attributionText: str(r.attribution_text),
    retrievedAt: str(r.retrieved_at),
  };
}

const FRESHNESS_VALUES: readonly Freshness[] = ['fresh', 'aging', 'stale', 'historical'];

const LEGAL_BASIS_VALUES: readonly LegalBasis[] = [
  'public_market',
  'vendor_zone',
  'licensed_night_market',
  'private_land',
  'private_market',
  'event_permit',
  'unknown',
];

/**
 * venue_kind：缺欄位或不認得的值一律當「其他」。
 * 為什麼要檢查：畫面拿類型去 VENUE_KINDS 查圖示與文字，查不到會直接出錯（場地頁打不開）。伺服器之後再加類型時
 * （例：2026-12-10 加「民有市場」），還沒更新的 App 也只是顯示成「其他」，不會壞掉。
 */
export function mapVenueKind(v: unknown): VenueKind {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(VENUE_KINDS, v) ? (v as VenueKind) : 'other';
}

/** legal_basis：缺欄位或未知值一律視為 unknown（顯示「合法性未查證」） */
export function mapLegalBasis(v: unknown): LegalBasis {
  return LEGAL_BASIS_VALUES.includes(v as LegalBasis) ? (v as LegalBasis) : 'unknown';
}

function mapFreshness(v: unknown, verifiedAt: string | null): Freshness {
  // 伺服器沒給才自己算；和伺服器的值一樣是「讀到資料當下」的新鮮度
  return FRESHNESS_VALUES.includes(v as Freshness) ? (v as Freshness) : computeFreshness(verifiedAt, 'venue_core', new Date());
}

/** 場地頁和清單卡片都有的欄位 */
function mapVenueBase(r: Row): VenueCard {
  const verifiedAt = str(r.verified_at);
  const freshness = mapFreshness(r.freshness, verifiedAt);
  return {
    id: String(r.id),
    shortId: str(r.short_id),
    name: str(r.name) ?? '',
    venueKind: mapVenueKind(r.venue_kind),
    legalBasis: mapLegalBasis(r.legal_basis),
    status: (r.status as VenueCard['status']) ?? 'published',
    isDemo: bool(r.is_demo),
    countyCode: str(r.county_code) ?? '',
    countyName: str(r.county_name) ?? '',
    districtCode: str(r.district_code) ?? '',
    districtName: str(r.district_name) ?? '',
    address: str(r.address),
    lng: num(r.lng) ?? 0,
    lat: num(r.lat) ?? 0,
    sessionTypes: arr<SessionType>(r.session_types),
    rentMin: num(r.rent_min),
    rentMax: num(r.rent_max),
    rentUnit: (str(r.rent_unit) as VenueCard['rentUnit']) ?? null,
    hasFeePlan: optBool(r.has_fee_plan),
    feeGoodsLimited: optBool(r.fee_goods_limited),
    ...mapCardNow(r),
    verificationLevel: (r.verification_level as VenueCard['verificationLevel']) ?? 'unverified',
    verifiedAt,
    freshness,
  };
}

/** 清單卡片、收藏、搜尋結果、「我要賣什麼」共用：現在有沒有在招商、哪天截止、場地說明 */
function mapCardNow(r: Row): Omit<VenueStatusInfo, 'status'> {
  return {
    recruitmentStatus: (str(r.recruitment_status) as VenueCard['recruitmentStatus']) ?? null,
    recruitmentLastDay: str(r.recruitment_last_day),
    description: str(r.description),
  };
}

/** 收藏、搜尋結果的一列現在的情形；營業狀態不認得就回 null（不猜，當成沒查到） */
export function mapVenueStatus(r: Row): VenueStatusInfo | null {
  return isVenueStatus(r.status) ? { status: r.status, ...mapCardNow(r) } : null;
}

/** v_venue_cards 的一列。比場地頁多一欄每週哪幾天營業（場地頁的 get_venue_detail 給的是時段本身） */
export function mapVenueCard(r: Row): VenueCard {
  return { ...mapVenueBase(r), weekdays: mapWeekdays(r.weekdays) };
}

function mapWeekdays(v: unknown): IsoWeekday[] {
  return arr<unknown>(v).map(Number).filter(isWeekday);
}

export function mapSession(r: Row): VenueSession {
  const range = parseDateRange(r.valid_during);
  return {
    id: String(r.id),
    sessionType: (r.session_type as SessionType) ?? 'other',
    recurrence: mapRecurrence(r.recurrence),
    opensAt: normalizeTime(str(r.opens_at)),
    closesAt: normalizeTime(str(r.closes_at)),
    closesNextDay: bool(r.closes_next_day),
    validFrom: range.from,
    validUntil: range.until,
    note: str(r.note),
    verificationLevel: (r.verification_level as VenueSession['verificationLevel']) ?? 'unverified',
    verifiedAt: str(r.verified_at),
    // 沒有記錄來源時資料庫給 null
    source: mapDataSource(r.source),
    version: mapVersion(r.version),
  };
}

const CLOSURE_REASON_VALUES: readonly ClosureReason[] = ['lunar_new_year', 'typhoon', 'renovation', 'festival', 'other'];

/**
 * venue_closures 一列 → VenueClosure。期間讀不懂（parseClosureRange 回 null）整筆不用：
 * 讀錯成「沒有開始日也沒有結束日」＝一直休市，場地頁每天都會說「今天休市」。
 */
export function mapClosure(r: Row): VenueClosure | null {
  const period = parseClosureRange(r.during);
  if (!period) return null;
  return {
    id: String(r.id),
    from: period.from,
    until: period.until,
    reason: CLOSURE_REASON_VALUES.includes(r.reason as ClosureReason) ? (r.reason as ClosureReason) : 'other',
    note: str(r.note),
    // 沒有記錄來源時資料庫給 null
    source: mapDataSource(r.source),
  };
}

export function mapFeeComponent(r: Row): StallFeeComponent {
  const amountMin = num(r.amount_min);
  const pctMin = num(r.pct_min);
  return {
    id: String(r.id),
    component: r.component as StallFeeComponent['component'],
    // DB 契約：amount_max／pct_max 為 null 表示固定值（= min），不是「只有下限」（ADV-04）。
    // 不轉換的話 formatTwdRange 會把固定的管理費 600 顯示成「NT$600 起」；示意資料在建立時已做同樣的轉換。
    amountMin,
    amountMax: num(r.amount_max) ?? amountMin,
    pctMin,
    pctMax: num(r.pct_max) ?? pctMin,
    // 百分比抽成的 unit 可為 null（DB CHECK 只要求金額型必填）
    unit: (r.unit as StallFeeComponent['unit']) ?? 'per_month',
    refundable: bool(r.refundable),
    note: str(r.note),
  };
}

export function mapFeePlan(r: Row): StallFeePlan {
  const range = parseDateRange(r.valid_during);
  return {
    id: String(r.id),
    venueId: String(r.venue_id),
    planLabel: str(r.plan_label) ?? '',
    locationTier: str(r.location_tier) ?? 'standard',
    goodsScope: (r.goods_scope as StallFeePlan['goodsScope']) ?? 'any',
    stallWidthM: num(r.stall_width_m),
    stallDepthM: num(r.stall_depth_m),
    sizeNote: str(r.size_note),
    validFrom: range.from,
    validUntil: range.until,
    observedAt: str(r.observed_at),
    verifiedAt: str(r.verified_at),
    verificationLevel: (r.verification_level as StallFeePlan['verificationLevel']) ?? 'unverified',
    source: mapDataSource(r.source),
    note: str(r.note),
    powerAvailable: optBool(r.power_available),
    waterAvailable: optBool(r.water_available),
    restrictions: str(r.restrictions),
    components: arr<Row>(r.components).map(mapFeeComponent),
    version: mapVersion(r.version),
  };
}

export function mapRecruitment(r: Row): Recruitment {
  const range = parseDateRange(r.apply_window);
  return {
    id: String(r.id),
    venueId: String(r.venue_id),
    status: (r.status as Recruitment['status']) ?? 'not_announced',
    applyFrom: range.from,
    applyUntil: range.until,
    deadlineAt: str(r.deadline_at),
    resultAnnounceAt: str(r.result_announce_at),
    applyMethod: (str(r.apply_method) as Recruitment['applyMethod']) ?? null,
    applyUrl: str(r.apply_url),
    selection: (str(r.selection) as Recruitment['selection']) ?? null,
    quota: num(r.quota),
    goodsRestrictions: str(r.goods_restrictions),
    foodSafetyReq: str(r.food_safety_req),
    requiredDocuments: arr<string>(r.required_documents),
    contactNote: str(r.contact_note),
    verificationLevel: (r.verification_level as Recruitment['verificationLevel']) ?? 'unverified',
    verifiedAt: str(r.verified_at),
    source: mapDataSource(r.source),
    // 「更新這筆」「仍正確」送回伺服器比對（見 mapVersion）
    version: mapVersion(r.version),
  };
}

/** v_recruitment_notices 的一列（RECRUITMENT_NOTICE_COLUMNS）→ 分享招商清單用的公告 */
export function mapRecruitmentNotice(r: Row): RecruitmentNotice {
  return {
    venueId: String(r.venue_id),
    status: (r.status as RecruitmentNotice['status']) ?? 'not_announced',
    applyUntil: parseDateRange(r.apply_window).until,
    deadlineAt: str(r.deadline_at),
    applyUrl: str(r.apply_url),
    sourceUrl: str(r.source_url),
  };
}

export function mapGoods(r: Row): GoodsCategory {
  return {
    code: String(r.code),
    parentCode: str(r.parent_code),
    name: str(r.name) ?? String(r.code),
    icon: str(r.icon),
    sortOrder: num(r.sort_order) ?? 0,
  };
}

/** get_venue_detail 的回應 → 場地頁資料。找不到（或這個身分看不到）時伺服器回 null */
export function mapVenueDetail(v: unknown): VenueDetail | null {
  const d = v as Row | null | undefined;
  const venue = d?.venue as Row | null | undefined;
  if (!d || !venue) return null;
  return {
    ...mapVenueBase(venue),
    aliases: arr<string>(venue.aliases),
    description: str(venue.description),
    managerOrg: str(venue.manager_org),
    websiteUrl: str(venue.website_url),
    socialUrl: str(venue.social_url),
    contactPhone: str(venue.contact_phone),
    // 函式不給 location_method；P1 介面用不到，固定視為人工定位
    locationMethod: 'pin',
    // migration 20261227000004 加的：資料庫還沒更新時沒有這欄＝null，只是不寫範圍
    locationAccuracyM: num(venue.location_accuracy_m),
    source: mapDataSource(d.source),
    sessions: arr<Row>(d.sessions).map(mapSession),
    closures: arr<Row>(d.closures)
      .map(mapClosure)
      .filter((c): c is VenueClosure => c !== null),
    feePlans: arr<Row>(d.fee_plans).map(mapFeePlan),
    recruitments: arr<Row>(d.recruitments).map(mapRecruitment),
    goods: arr<Row>(d.goods).map(mapGoods),
    version: mapVersion(venue.version),
    // 管理頁的「位置要確認」提醒用；只有 true 才算（沒有這欄＝不提醒，不把讀不到當成要處理）
    needsReview: bool(venue.needs_review),
  };
}

export function mapPin(r: Row): VenuePin {
  return {
    id: String(r.id),
    shortId: str(r.short_id),
    name: str(r.name) ?? '',
    venueKind: mapVenueKind(r.venue_kind),
    legalBasis: mapLegalBasis(r.legal_basis),
    lng: num(r.lng) ?? 0,
    lat: num(r.lat) ?? 0,
    sessionTypes: arr<SessionType>(r.session_types),
  };
}

export function mapNearby(r: Row): NearbyVenue {
  return { ...mapPin(r), distanceM: num(r.distance_m) ?? 0 };
}

/**
 * search_venues 的列 → 場地搜尋結果（migration 20261204000005；只回場地，所以 kind 固定 venue）。
 * DB 的 rank 為 1 完全符合／2 名稱開頭／3 包含／4 拆解比對（俗稱，migration 20261211000004）／5 只是那個縣市／區的
 * 夜市或市場；前端 SearchResult.rank 為 0–4（減 1；缺漏或超出範圍當成最後一級）。示意資料模式的 rank 也是 0–4
 * （src/lib/venueSearch.ts；共用案例 searchShared.test.ts 檢查兩邊一致）。
 * isDemo 只有 true 才算（沒有這欄＝不是示意，不把讀不到當成示意）。
 * aliases 是 migration 20261226000002 加的：資料庫還沒更新時沒有這欄＝空陣列，只是不寫「又稱…」。
 * 營業狀態、招商、場地說明和收藏清單同一套（mapVenueStatus，migration 20261226000008、20261230000001）；
 * 營業狀態認不得時整組不給，不猜。
 */
export function mapVenueSearchRow(r: Row): SearchResult {
  return {
    kind: 'venue',
    id: String(r.id),
    title: str(r.title) ?? '',
    subtitle: str(r.subtitle),
    lng: num(r.lng),
    lat: num(r.lat),
    rank: Math.min(4, Math.max(0, (num(r.rank) ?? 5) - 1)),
    isDemo: r.is_demo === true,
    aliases: arr<string>(r.aliases),
    ...mapVenueStatus(r),
  };
}

// ---------- 計數視圖 ----------

/**
 * 「有某種資料的場地數」的欄位：沒有這一欄（還沒要、或資料庫還沒有）＝不知道，回 null——
 * 當成 0 的話畫面會說「都還沒有資料」。數字夾在 0 到總數之間。
 */
function coveredCount(v: unknown, total: number): number | null {
  const n = num(v);
  return n === null ? null : Math.min(Math.max(n, 0), total);
}

/**
 * session_counts（{時段類型: 場地數}）；沒有這一欄＝不知道，回 null（理由同 coveredCount）。
 * App 還不認得的類型（伺服器先加了新的）與不是正數的略過。
 */
function mapSessionCounts(v: unknown): Partial<Record<SessionType, number>> | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: Partial<Record<SessionType, number>> = {};
  for (const t of SESSION_TYPE_ORDER) {
    const n = num((v as Row)[t]);
    if (n !== null && n > 0) out[t] = n;
  }
  return out;
}

/** v_county_venue_counts 的列 → CountyVenueCount；0 筆或代碼缺漏的列略過（與「沒有場地的縣市不回傳」一致） */
export function mapCountyCounts(rows: readonly Row[]): CountyVenueCount[] {
  const out: CountyVenueCount[] = [];
  for (const r of rows) {
    const countyCode = str(r.county_code);
    const venueCount = num(r.venue_count) ?? 0;
    if (!countyCode || venueCount <= 0) continue;
    out.push({
      countyCode,
      venueCount,
      sessionVenueCount: coveredCount(r.session_venue_count, venueCount),
      feeVenueCount: coveredCount(r.fee_venue_count, venueCount),
      goodsVenueCount: coveredCount(r.goods_venue_count, venueCount),
      openDaysVenueCount: coveredCount(r.open_days_venue_count, venueCount),
      sessionCounts: mapSessionCounts(r.session_counts),
    });
  }
  return out;
}

/**
 * v_district_venue_totals（總數、「其他」磚的不重複數、知道是哪一種市場的場地數）＋ v_district_venue_counts（各時段）
 * → DistrictVenueCount[]。
 * 總數以 totals 為準（一個場地只算一次）；萬一某區只出現在時段計數（兩個視圖讀取時間差），
 * 總數至少取該區最大的時段計數，避免顯示 0 個場地卻有分類磚。
 * 「其他」同理：至少取「其他類」時段裡最大的件數，最多不超過總數（同一個場地只算一次，不能把各時段相加）。
 * 知道是哪一種市場的場地數也一樣；不知道的（沒有這一欄、或這一區不在 totals 裡）留 null。
 */
export function buildDistrictCounts(totals: readonly Row[], bySession: readonly Row[]): DistrictVenueCount[] {
  const map = new Map<string, DistrictVenueCount>();
  const ensure = (code: string) => {
    let row = map.get(code);
    if (!row) {
      row = { districtCode: code, total: 0, bySession: {}, otherVenueCount: 0, sessionVenueCount: null };
      map.set(code, row);
    }
    return row;
  };
  for (const r of totals) {
    const code = str(r.district_code);
    const n = num(r.venue_count) ?? 0;
    if (!code || n <= 0) continue;
    const row = ensure(code);
    row.total += n;
    row.otherVenueCount += Math.max(num(r.other_venue_count) ?? 0, 0);
    row.sessionVenueCount = coveredCount(r.session_venue_count, n);
  }
  for (const r of bySession) {
    const code = str(r.district_code);
    const t = str(r.session_type) as SessionType | null;
    const n = num(r.venue_count) ?? 0;
    if (!code || !t || n <= 0) continue;
    const row = ensure(code);
    row.bySession[t] = (row.bySession[t] ?? 0) + n;
    if (row.total < row.bySession[t]) row.total = row.bySession[t];
    if (tileOfSession(t) === 'other' && row.otherVenueCount < row.bySession[t]) row.otherVenueCount = row.bySession[t];
    if (row.sessionVenueCount != null) row.sessionVenueCount = Math.max(row.sessionVenueCount, row.bySession[t]);
  }
  for (const row of map.values()) row.otherVenueCount = Math.min(row.otherVenueCount, row.total);
  return Array.from(map.values());
}

// ---------- 地圖範圍（venues_in_bbox） ----------

/** venues_in_bbox 參數（p_limit 一律 ≤ 300，見 clampBBoxLimit） */
export function toBBoxRpcParams(bbox: BBox, opts: { sessionTypes?: SessionType[]; limit?: number } = {}) {
  return {
    min_lng: bbox.minLng,
    min_lat: bbox.minLat,
    max_lng: bbox.maxLng,
    max_lat: bbox.maxLat,
    p_session_types: opts.sessionTypes && opts.sessionTypes.length > 0 ? opts.sessionTypes : null,
    p_limit: clampBBoxLimit(opts.limit),
  };
}

export function mapFeeSummary(r: Row): StallFeePlanSummary {
  return {
    planId: String(r.plan_id),
    venueId: String(r.venue_id),
    venueName: str(r.venue_name) ?? '',
    isDemo: bool(r.is_demo),
    countyName: str(r.county_name),
    districtName: str(r.district_name),
    planLabel: str(r.plan_label) ?? '',
    rentMin: num(r.rent_min),
    rentMax: num(r.rent_max),
    rentUnit: (str(r.rent_unit) as StallFeePlanSummary['rentUnit']) ?? null,
    hasDeposit: bool(r.has_deposit),
    hasCommission: bool(r.has_commission),
    dailyEstimateMin: num(r.daily_estimate_min),
    dailyEstimateMax: num(r.daily_estimate_max),
    verifiedAt: str(r.verified_at),
    verificationLevel: (r.verification_level as StallFeePlanSummary['verificationLevel']) ?? 'unverified',
  };
}

// ---------- 找攤位（find_venues） ----------

export const FIND_VENUES_RPC = 'find_venues';

/**
 * 篩選條件 → find_venues 參數（全部 13 個都明確送出，未設定為 null／false）。
 * 座標已在 normalizeFindFilters 四捨五入到小數 3 位；limit 上限 50。
 */
export function toFindVenuesRpcParams(filters: FindVenuesFilters, page?: FindVenuesPage) {
  const f = normalizeFindFilters(filters);
  const { limit, offset } = normalizePage(page);
  return {
    p_lng: f.near?.lng ?? null,
    p_lat: f.near?.lat ?? null,
    p_radius_km: f.radiusKm,
    p_weekday: f.weekday,
    p_session_types: f.sessionTypes,
    p_max_daily_fee: f.maxDailyFee,
    p_goods: f.goods,
    p_recruiting_only: f.recruitingOnly,
    p_county_code: f.countyCode,
    p_district_code: f.districtCode,
    p_include_unknown_legal: f.includeUnknownLegal,
    p_limit: limit,
    p_offset: offset,
    // 要照縣市排才送：其他查詢送的參數和以前一樣，資料庫還沒更新時也叫得到
    ...(f.byArea ? { p_by_area: true } : {}),
  };
}

const isWeekday = (d: unknown): d is IsoWeekday => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 7;

/** find_venues 的一列 → FoundVenue */
export function mapFoundVenue(r: Row): FoundVenue {
  const verifiedAt = str(r.verified_at);
  return {
    id: String(r.id),
    shortId: str(r.short_id),
    name: str(r.name) ?? '',
    venueKind: mapVenueKind(r.venue_kind),
    legalBasis: mapLegalBasis(r.legal_basis),
    districtCode: str(r.district_code) ?? '',
    districtName: str(r.district_name) ?? '',
    countyCode: str(r.county_code) ?? '',
    countyName: str(r.county_name) ?? '',
    lng: num(r.lng) ?? 0,
    lat: num(r.lat) ?? 0,
    distanceM: num(r.distance_m),
    sessionTypes: arr<SessionType>(r.session_types),
    weekdays: mapWeekdays(r.weekdays),
    dailyFeeMin: num(r.daily_fee_min),
    dailyFeeMax: num(r.daily_fee_max),
    hasCommission: bool(r.has_commission),
    hasFeePlan: optBool(r.has_fee_plan),
    feeGoodsLimited: optBool(r.fee_goods_limited),
    recruitmentStatus: (str(r.recruitment_status) as FoundVenue['recruitmentStatus']) ?? null,
    recruitmentLastDay: str(r.recruitment_last_day),
    description: str(r.description),
    verificationLevel: (r.verification_level as FoundVenue['verificationLevel']) ?? 'unverified',
    verifiedAt,
    freshness: mapFreshness(r.freshness, verifiedAt),
    isDemo: bool(r.is_demo),
  };
}

// ---------- 攤位營業項目（ADR-0020：get_venue_stall_lists、search_stall_items） ----------

export const VENUE_STALL_LISTS_RPC = 'get_venue_stall_lists';
export const SEARCH_STALL_ITEMS_RPC = 'search_stall_items';

/**
 * 「我要賣什麼」→ search_stall_items 參數。query 是畫面送出的原文（parseStallQuery 的 text，已去頭尾空白）。
 * 全國送 null；沒指定每組幾個就不送 p_limit（用 DB 的預設 30：共用案例 stall_search_cases.json 的 SQL 測試也這樣呼叫）。
 */
export function toSearchStallItemsRpcParams(query: string, opts: StallSearchOptions = {}) {
  const params: { p_query: string; p_county_code: string | null; p_limit?: number } = {
    p_query: query,
    p_county_code: opts.countyCode ?? null,
  };
  if (opts.limit !== undefined) params.p_limit = opts.limit;
  return params;
}

/** 看不懂的種類當成「分類攤數」：分類攤數不會讓畫面說出「清冊上沒有」，猜錯也只是說得保守 */
function mapStallListKind(v: unknown): StallListKind {
  return v === 'items' ? 'items' : 'categories';
}

function mapStallItems(v: unknown): StallListItem[] {
  return arr<unknown>(v).map((x) => {
    const r = (x ?? {}) as Row;
    return { label: str(r.label) ?? '', stallCount: num(r.stall_count) ?? 0 };
  });
}

function mapStallListSummary(v: unknown): StallListSummary {
  const r = (v ?? {}) as Row;
  return {
    kind: mapStallListKind(r.kind),
    // 沒寫＝不完整：不完整的清單不會讓畫面說出「清冊上沒有」
    isComplete: bool(r.is_complete),
    asOf: str(r.as_of) ?? '',
    totalStalls: num(r.total_stalls) ?? 0,
    vacantStalls: num(r.vacant_stalls),
  };
}

function mapStallListSource(v: unknown): StallListSource | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Row;
  return {
    title: str(r.title) ?? '',
    publisher: str(r.publisher),
    url: str(r.url),
    license: (str(r.license) as SourceLicense | null) ?? 'unknown',
    attributionText: str(r.attribution_text),
    retrievedAt: str(r.retrieved_at),
  };
}

/** get_venue_stall_lists 的結果（jsonb 陣列；來源沒有 id，不能套 mapDataSource）→ VenueStallList[] */
export function mapVenueStallLists(v: unknown): VenueStallList[] {
  return arr<unknown>(v).map((x) => {
    const r = (x ?? {}) as Row;
    return {
      id: String(r.id),
      ...mapStallListSummary(r),
      verificationLevel: (str(r.verification_level) as VerificationLevel | null) ?? 'unverified',
      verifiedAt: str(r.verified_at),
      datasetUrl: str(r.dataset_url) ?? '',
      source: mapStallListSource(r.source),
      items: mapStallItems(r.items),
    };
  });
}

function mapStallSearchVenue(v: unknown): StallSearchVenue {
  const r = (v ?? {}) as Row;
  return {
    venueId: String(r.venue_id),
    shortId: str(r.short_id),
    name: str(r.name) ?? '',
    districtCode: str(r.district_code) ?? '',
    status: (str(r.status) as VenueStatus | null) ?? 'published',
    isDemo: bool(r.is_demo),
    ...mapCardNow(r),
    list: mapStallListSummary(r.list),
    matchedStalls: num(r.matched_stalls) ?? 0,
    matchedItems: mapStallItems(r.matched_items),
  };
}

function mapStallSearchGroup(v: unknown): StallSearchGroup {
  const r = (v ?? {}) as Row;
  return {
    total: num(r.total) ?? 0,
    recruiting: num(r.recruiting) ?? 0,
    venues: arr<unknown>(r.venues).map(mapStallSearchVenue),
  };
}

/** search_stall_items 的結果（jsonb 物件）→ StallSearchResult */
export function mapStallSearchResult(v: unknown): StallSearchResult {
  const r = (v ?? {}) as Row;
  return {
    sold: mapStallSearchGroup(r.sold),
    notListed: mapStallSearchGroup(r.not_listed),
    unknown: mapStallSearchGroup(r.unknown),
    noData: num(r.no_data) ?? 0,
    coverage: arr<unknown>(r.coverage).map((x) => {
      const c = (x ?? {}) as Row;
      return { countyCode: str(c.county_code) ?? '', venues: num(c.venues) ?? 0 };
    }),
  };
}
