/**
 * MockVenueRepository：讀 src/data/demo 的示意資料，行為模擬 Supabase RPC/視圖
 * （清單、計數、附近、地圖、找攤位只回營業中；搜尋與 search_venues 同一套比對，連暫停營業、已歇業的也找得到、
 *   標狀態、排最後；附近依距離排序、bbox 上限）。
 * 未設定 Supabase 環境變數時使用，Expo Go 直接可測，單元測試也用它。
 *
 * 與 DB 保持一致的規則：
 * - 場地詳情（getVenue）與收藏的批次查狀態（venueStatuses）不篩營業狀態：暫停營業、已歇業也讀得到
 *   （匿名者的 RLS 讀得到非草稿、未刪除的場地；v_venue_cards 不篩 status）
 * - session_types 只算尚未結束的時段（v_venue_cards／v_district_venue_counts），依 enum 順序
 * - recruitment_status 是實際狀態（open 但已過截止 → closed）
 * - countsByCounty ＝ v_county_venue_counts；countsByDistrict ＝ v_district_venue_totals（含「其他」磚的不重複數）＋v_district_venue_counts
 * - inBBox 的 limit 夾在 1–300；search 的 q 去空白並截到 100 字、拆解比對與排序見 src/lib/venueSearch.ts
 * - 離線（isOnline 回 false）：等完延遲後回「連不上伺服器」（status 0），和 Supabase 版離線時一樣（ADR-0016 §4）
 * - 攤位清單（ADR-0020）：getVenueStallLists ＝ get_venue_stall_lists 的排序；searchStallItems ＝ search_stall_items
 *   （同一個 searchStallItemsLocal，與 DB 跑同一份共用案例），參數不合格回 PT400（訊息與 DB 相同）
 */
import { GOODS_BY_CODE } from '@/constants/goodsCategories';
import { DEMO_STALL_LISTS, type DemoStallListRecord } from '@/data/demo/stallLists';
import { DEMO_SOURCE, DEMO_VENUES, type DemoVenueRecord } from '@/data/demo/venues';
import { getCounty, getDistrict } from '@/features/map/adminAreas';
import { getVenueSearchPlaces } from '@/features/search/venueSearchPlaces';
import { taipeiToday } from '@/lib/datetime';
import { isFeeGoodsLimited, planHasCommission, publicFeePlans, summarizeFeePlan } from '@/lib/fee';
import { SESSION_TYPE_ENUM_ORDER, findVenues } from '@/lib/findVenues';
import { computeFreshness } from '@/lib/freshness';
import { clampBBoxLimit, haversineMeters, roundCoord } from '@/lib/geo';
import { matchesTile } from '@/lib/mapMarkers';
import { effectiveRecruitmentStatus, isRecruiting, venueRecruitmentLastDay, venueRecruitmentStatus } from '@/lib/recruitment';
import { openWeekdays, sessionNotEnded } from '@/lib/schedule';
import { compareCodePoints, compareStallItems, searchStallItemsLocal, StallSearchInputError } from '@/lib/stallSearch';
import { compareVenues } from '@/lib/venueOrder';
import { searchVenuesLocal } from '@/lib/venueSearch';
import { normalizeVenueIds } from '@/lib/venueStatus';
import type {
  BBox,
  CountyVenueCount,
  DistrictVenueCount,
  FindVenuesFilters,
  FindVenuesPage,
  FoundVenue,
  GoodsCategory,
  NearbyVenue,
  RecruitmentNotice,
  SearchResult,
  SessionType,
  StallFeePlan,
  StallFeePlanSummary,
  StallSearchResult,
  VenueCard,
  VenueDetail,
  VenuePin,
  VenueSession,
  VenueStallList,
  VenueStatus,
  VenueStatusLookup,
} from '@/types/domain';

import {
  RepositoryError,
  RequestAbortedError,
  type BBoxOptions,
  type NearbyOptions,
  type RequestOptions,
  type SearchOptions,
  type StallSearchRequestOptions,
  type VenueRepository,
} from './types';

export interface MockRepositoryOptions {
  /** 模擬網路延遲（毫秒），測試時設 0 */
  latencyMs?: number;
  /** 計算時效用的「現在」；預設為呼叫當下 */
  now?: () => Date;
  venues?: readonly DemoVenueRecord[];
  /** 攤位清單；預設 src/data/demo/stallLists.ts */
  stallLists?: readonly DemoStallListRecord[];
  /**
   * 目前有沒有網路；預設一律有（單元測試不受影響）。
   * App 由 src/services/repositories/index.ts 傳入 onlineManager：網頁預覽關掉網路時，示意資料也讀不到，
   * 才看得到離線畫面、e2e 才測得到（ADR-0016 §4）。
   */
  isOnline?: () => boolean;
}

/** 取方案中「目前有效且最新」的一筆（validFrom 最新者） */
function latestPlan(plans: readonly StallFeePlan[], today: string): StallFeePlan | null {
  const valid = plans.filter(
    (p) => (!p.validFrom || p.validFrom <= today) && (!p.validUntil || today < p.validUntil),
  );
  const pool = valid.length > 0 ? valid : plans;
  return (
    [...pool].sort((a, b) => (b.validFrom ?? '').localeCompare(a.validFrom ?? ''))[0] ?? null
  );
}

function rentRange(plans: readonly StallFeePlan[], today: string) {
  const p = latestPlan(plans, today);
  const rent = p?.components.find((c) => c.component === 'rent' && c.amountMin != null);
  return {
    rentMin: rent?.amountMin ?? null,
    rentMax: rent?.amountMax ?? null,
    rentUnit: rent?.unit ?? null,
  };
}

/** 有還沒結束、而且知道哪幾天營業的時段（同 v_county_venue_counts.open_days_venue_count；農曆、不定期算知道） */
function knowsOpenDays(sessions: readonly VenueSession[], today: string): boolean {
  return sessions.some((s) => sessionNotEnded(s, today) && s.recurrence.kind !== 'unknown');
}

export function buildDemoDetail(v: DemoVenueRecord, now: Date): VenueDetail {
  const district = getDistrict(v.districtCode);
  const countyCode = v.districtCode.slice(0, 5);
  const county = getCounty(countyCode);
  // 「今天」一律以台灣時間計算（不用 toISOString 的 UTC 日期）
  const today = taipeiToday(now);
  // 與 v_venue_cards.session_types 相同：只算尚未結束的時段（上界不含），依 enum 順序
  const activeTypes = new Set(
    v.sessions.filter((s) => sessionNotEnded(s, today)).map((s) => s.sessionType),
  );
  const sessionTypes = SESSION_TYPE_ENUM_ORDER.filter((t) => activeTypes.has(t));
  const goods = v.goods
    .map((code) => GOODS_BY_CODE.get(code))
    .filter((g): g is GoodsCategory => Boolean(g));
  return {
    id: v.id,
    shortId: v.shortId,
    name: v.name,
    venueKind: v.venueKind,
    legalBasis: v.legalBasis,
    status: v.status ?? 'published',
    isDemo: true,
    countyCode,
    countyName: county?.name ?? '',
    districtCode: v.districtCode,
    districtName: district?.name ?? '',
    address: v.address,
    lng: v.lng,
    lat: v.lat,
    sessionTypes,
    ...rentRange(v.feePlans, today),
    // 與 v_venue_cards.has_fee_plan 相同：場地頁列得出來的方案（目前有效＋未來生效）
    hasFeePlan: publicFeePlans(v.feePlans, today).length > 0,
    // 與 v_venue_cards.fee_goods_limited 相同：目前有效的方案全部限定品項
    feeGoodsLimited: isFeeGoodsLimited(v.feePlans, today),
    // 實際狀態（與 v_venue_cards.recruitment_status 相同）
    recruitmentStatus: venueRecruitmentStatus(v.recruitments, now),
    // 與 v_venue_cards.recruitment_last_day 相同：招商中的最後一天
    recruitmentLastDay: venueRecruitmentLastDay(v.recruitments, now),
    verificationLevel: v.verificationLevel,
    verifiedAt: v.verifiedAt,
    freshness: computeFreshness(v.verifiedAt, 'venue_core', now),
    aliases: v.aliases,
    description: v.description,
    managerOrg: v.managerOrg,
    websiteUrl: v.websiteUrl,
    socialUrl: v.socialUrl,
    contactPhone: v.contactPhone ?? null,
    locationMethod: v.locationMethod,
    source: v.source ?? DEMO_SOURCE,
    sessions: v.sessions,
    closures: v.closures ?? [],
    feePlans: v.feePlans,
    recruitments: v.recruitments,
    goods,
    // 示意資料不能修改（沒有寫入），版本號固定 1
    version: 1,
    // 示意資料的位置都在區界內
    needsReview: false,
  };
}

/** 場地頁的資料 → 鄉鎮市區清單的一列（v_venue_cards）；營業星期只有清單有，場地頁讀時段本身 */
function toCard(d: VenueDetail, today: string): VenueCard {
  return {
    id: d.id,
    shortId: d.shortId,
    name: d.name,
    venueKind: d.venueKind,
    legalBasis: d.legalBasis,
    status: d.status,
    isDemo: d.isDemo,
    countyCode: d.countyCode,
    countyName: d.countyName,
    districtCode: d.districtCode,
    districtName: d.districtName,
    address: d.address,
    lng: d.lng,
    lat: d.lat,
    sessionTypes: d.sessionTypes,
    // 與 v_venue_cards.weekdays 相同：只算尚未結束的時段
    weekdays: openWeekdays(d.sessions, today),
    rentMin: d.rentMin,
    rentMax: d.rentMax,
    rentUnit: d.rentUnit,
    hasFeePlan: d.hasFeePlan,
    feeGoodsLimited: d.feeGoodsLimited,
    recruitmentStatus: d.recruitmentStatus,
    recruitmentLastDay: d.recruitmentLastDay,
    verificationLevel: d.verificationLevel,
    verifiedAt: d.verifiedAt,
    freshness: d.freshness,
  };
}

function toPin(d: VenueDetail): VenuePin {
  return {
    id: d.id,
    shortId: d.shortId,
    name: d.name,
    venueKind: d.venueKind,
    legalBasis: d.legalBasis,
    lng: d.lng,
    lat: d.lat,
    sessionTypes: d.sessionTypes,
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new RequestAbortedError());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new RequestAbortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class MockVenueRepository implements VenueRepository {
  readonly mode = 'mock' as const;
  private readonly latencyMs: number;
  private readonly now: () => Date;
  private readonly records: readonly DemoVenueRecord[];
  private readonly stallLists: readonly DemoStallListRecord[];
  private readonly isOnline: () => boolean;

  constructor(opts: MockRepositoryOptions = {}) {
    this.latencyMs = opts.latencyMs ?? 120;
    this.now = opts.now ?? (() => new Date());
    this.records = opts.venues ?? DEMO_VENUES;
    this.stallLists = opts.stallLists ?? DEMO_STALL_LISTS;
    this.isOnline = opts.isOnline ?? (() => true);
  }

  /** 模擬一次網路往返：等延遲（可取消），離線時和真的 fetch 一樣失敗（supabase-js 離線時回 status 0） */
  private async roundTrip(signal?: AbortSignal): Promise<void> {
    await sleep(this.latencyMs, signal);
    if (!this.isOnline()) throw new RepositoryError('TypeError: Network request failed', 0, null);
  }

  /** 匿名者讀得到的全部（營業中、暫停營業、已歇業）：場地詳情與收藏查狀態用 */
  private visible(): VenueDetail[] {
    const now = this.now();
    return this.records.map((r) => buildDemoDetail(r, now));
  }

  /** 只有營業中：清單、計數、附近、地圖、找攤位用（與 RPC、視圖的 status = 'published' 相同） */
  private all(): VenueDetail[] {
    return this.visible().filter((v) => v.status === 'published');
  }

  async listByDistrict(
    districtCode: string,
    sessionType?: SessionType,
    opts?: RequestOptions,
  ): Promise<VenueCard[]> {
    await this.roundTrip(opts?.signal);
    const today = taipeiToday(this.now());
    return this.all()
      .filter((v) => v.districtCode === districtCode)
      .filter((v) => !sessionType || v.sessionTypes.includes(sessionType))
      .map((v) => toCard(v, today))
      .sort(compareVenues);
  }

  /**
   * 模擬 v_county_venue_counts：各縣市 published 場地數（只列 > 0），以及其中知道是哪一種市場（有還沒結束的時段）、
   * 有攤位費方案（同 v_venue_cards.has_fee_plan）、登記了可擺類別、知道哪幾天營業的各有幾個、各時段類型各有幾個
   */
  async countsByCounty(opts?: RequestOptions): Promise<CountyVenueCount[]> {
    await this.roundTrip(opts?.signal);
    const today = taipeiToday(this.now());
    const counts = new Map<string, Required<CountyVenueCount>>();
    for (const v of this.all()) {
      const row = counts.get(v.countyCode) ?? {
        countyCode: v.countyCode,
        venueCount: 0,
        sessionVenueCount: 0,
        feeVenueCount: 0,
        goodsVenueCount: 0,
        openDaysVenueCount: 0,
        sessionCounts: {},
      };
      const sessionCounts = { ...row.sessionCounts };
      for (const t of v.sessionTypes) sessionCounts[t] = (sessionCounts[t] ?? 0) + 1;
      counts.set(v.countyCode, {
        countyCode: v.countyCode,
        venueCount: row.venueCount + 1,
        sessionVenueCount: (row.sessionVenueCount ?? 0) + (v.sessionTypes.length > 0 ? 1 : 0),
        feeVenueCount: (row.feeVenueCount ?? 0) + (v.hasFeePlan ? 1 : 0),
        goodsVenueCount: (row.goodsVenueCount ?? 0) + (v.goods.length > 0 ? 1 : 0),
        openDaysVenueCount: (row.openDaysVenueCount ?? 0) + (knowsOpenDays(v.sessions, today) ? 1 : 0),
        sessionCounts,
      });
    }
    return Array.from(counts.values());
  }

  /**
   * 模擬 v_district_venue_totals（total：一個場地算一次，含沒有有效時段的場地；sessionVenueCount：其中知道是哪一種市場的）
   * ＋ v_district_venue_counts（bySession：只算尚未結束的時段，同一場地多種時段分別計入）
   */
  async countsByDistrict(countyCode: string, opts?: RequestOptions): Promise<DistrictVenueCount[]> {
    await this.roundTrip(opts?.signal);
    const map = new Map<string, DistrictVenueCount & { sessionVenueCount: number }>();
    for (const v of this.all()) {
      if (v.countyCode !== countyCode) continue;
      const row = map.get(v.districtCode) ?? {
        districtCode: v.districtCode,
        total: 0,
        bySession: {},
        otherVenueCount: 0,
        sessionVenueCount: 0,
      };
      row.total += 1;
      if (v.sessionTypes.length > 0) row.sessionVenueCount += 1;
      for (const t of v.sessionTypes) row.bySession[t] = (row.bySession[t] ?? 0) + 1;
      // 「其他」磚：一個場地只算一次（v_district_venue_totals.other_venue_count）；用清單篩選同一個判斷，磚數＝清單筆數
      if (matchesTile(v.sessionTypes, 'other')) row.otherVenueCount += 1;
      map.set(v.districtCode, row);
    }
    return Array.from(map.values());
  }

  async getVenue(id: string, opts?: RequestOptions): Promise<VenueDetail | null> {
    await this.roundTrip(opts?.signal);
    // 不篩營業狀態：已收藏的暫停／歇業場地也要打得開，看到狀態（與 Supabase 版相同）
    return this.visible().find((v) => v.id === id || v.shortId === id) ?? null;
  }

  async search(q: string, opts?: SearchOptions): Promise<SearchResult[]> {
    await this.roundTrip(opts?.signal);
    // 與 search_venues 同一套比對、拆解與排序（共用案例：src/lib/__tests__/fixtures/search_cases.json）；
    // 暫停營業、已歇業的也交給它：排在營業中的後面、標狀態（ADR-0014 補充二十七）
    return searchVenuesLocal(this.visible(), q, getVenueSearchPlaces(), {
      countyCode: opts?.countyCode,
      limit: opts?.limit,
      includeClosed: true,
    });
  }

  async nearby(
    lng: number,
    lat: number,
    radiusM: number,
    opts?: NearbyOptions,
  ): Promise<NearbyVenue[]> {
    await this.roundTrip(opts?.signal);
    // 與 Supabase 版相同：座標先四捨五入到小數 3 位
    const qLng = roundCoord(lng);
    const qLat = roundCoord(lat);
    return this.all()
      .map((v) => ({ ...toPin(v), distanceM: Math.round(haversineMeters(qLng, qLat, v.lng, v.lat)) }))
      .filter((v) => v.distanceM <= radiusM)
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, opts?.limit ?? 50);
  }

  async inBBox(bbox: BBox, opts?: BBoxOptions): Promise<VenuePin[]> {
    await this.roundTrip(opts?.signal);
    const types = opts?.sessionTypes;
    return this.all()
      .filter(
        (v) =>
          v.lng >= bbox.minLng && v.lng <= bbox.maxLng && v.lat >= bbox.minLat && v.lat <= bbox.maxLat,
      )
      .filter((v) => !types || types.length === 0 || v.sessionTypes.some((t) => types.includes(t)))
      .slice(0, clampBBoxLimit(opts?.limit))
      .map(toPin);
  }

  async recentFeePlans(limit: number, opts?: RequestOptions): Promise<StallFeePlanSummary[]> {
    await this.roundTrip(opts?.signal);
    const rows: StallFeePlanSummary[] = [];
    for (const v of this.all()) {
      const recurrences = v.sessions.map((s) => s.recurrence);
      for (const p of v.feePlans) {
        const summary = summarizeFeePlan(p, recurrences);
        const rent = summary.rentComponents[0];
        rows.push({
          planId: p.id,
          venueId: v.id,
          venueName: v.name,
          isDemo: v.isDemo,
          countyName: v.countyName,
          districtName: v.districtName,
          planLabel: p.planLabel,
          rentMin: rent?.amountMin ?? null,
          rentMax: rent?.amountMax ?? null,
          rentUnit: rent?.unit ?? null,
          hasDeposit: summary.deposits.length > 0,
          // 與 v_stall_fee_plan_summary.has_commission 相同：百分比計價的 commission 才算
          // （summary.commissions 是畫面上「抽成（另列）」群組，還含百分比計價的管理費等，不能拿來當旗標）
          hasCommission: planHasCommission(p),
          dailyEstimateMin: summary.dailyEstimate?.min ?? null,
          dailyEstimateMax: summary.dailyEstimate?.max ?? null,
          verifiedAt: p.verifiedAt,
          verificationLevel: p.verificationLevel,
        });
      }
    }
    return rows
      .filter((r) => r.verifiedAt)
      .sort((a, b) => (b.verifiedAt ?? '').localeCompare(a.verifiedAt ?? ''))
      .slice(0, limit);
  }

  async findVenues(
    filters: FindVenuesFilters,
    page?: FindVenuesPage,
    opts?: RequestOptions,
  ): Promise<FoundVenue[]> {
    await this.roundTrip(opts?.signal);
    const sources = this.all().map((v) => ({ ...v, countySort: getCounty(v.countyCode)?.sort ?? 0 }));
    return findVenues(sources, filters, page, this.now());
  }

  /** 模擬 v_recruitment_notices：已發佈場地、現在能報名的招商，依 id 排 */
  async recruitmentNotices(venueIds: readonly string[], opts?: RequestOptions): Promise<RecruitmentNotice[]> {
    if (venueIds.length === 0) return [];
    await this.roundTrip(opts?.signal);
    const wanted = new Set(venueIds);
    const now = this.now();
    return this.all()
      .filter((v) => wanted.has(v.id))
      .flatMap((v) => v.recruitments)
      .filter((r) => isRecruiting(effectiveRecruitmentStatus(r, now)))
      .sort((a, b) => compareCodePoints(a.id, b.id))
      .map((r) => ({
        venueId: r.venueId,
        status: r.status,
        applyUntil: r.applyUntil,
        deadlineAt: r.deadlineAt,
        applyUrl: r.applyUrl,
        sourceUrl: r.source?.url ?? null,
      }));
  }

  /**
   * 模擬 v_venue_cards 依 id 批次查狀態：查得到的才有狀態，其餘＝讀不到（已下架）。
   * 離線時與 Supabase 版相同：不丟錯，全部算沒讀到（failed），收藏分頁說「幾個沒讀到」並可重新讀取。
   */
  async venueStatuses(ids: readonly string[], opts?: RequestOptions): Promise<VenueStatusLookup> {
    await sleep(this.latencyMs, opts?.signal);
    if (!this.isOnline()) return { checked: new Set(), statuses: new Map(), failed: normalizeVenueIds(ids).length };
    const byId = new Map(this.visible().map((v) => [v.id.toLowerCase(), v.status]));
    const checked = new Set<string>();
    const statuses = new Map<string, VenueStatus>();
    for (const id of normalizeVenueIds(ids)) {
      checked.add(id);
      const status = byId.get(id);
      if (status) statuses.set(id, status);
    }
    return { checked, statuses, failed: 0 };
  }

  /**
   * 模擬 get_venue_stall_lists：匿名者讀得到的場地（示意資料沒有草稿與刪除）才有；逐攤清單在前、資料日期新的在前、
   * 再依 id；營業項目依攤數多到少、同數依字碼
   */
  async getVenueStallLists(venueId: string, opts?: RequestOptions): Promise<VenueStallList[]> {
    await this.roundTrip(opts?.signal);
    const id = venueId.toLowerCase();
    if (!this.records.some((r) => r.id.toLowerCase() === id)) return [];
    return this.stallLists
      .filter((l) => l.venueId.toLowerCase() === id)
      .sort(
        (a, b) =>
          Number(a.kind !== 'items') - Number(b.kind !== 'items') ||
          compareCodePoints(b.asOf, a.asOf) ||
          compareCodePoints(a.id.toLowerCase(), b.id.toLowerCase()),
      )
      .map(({ venueId: _venueId, ...l }) => ({ ...l, items: [...l.items].sort(compareStallItems) }));
  }

  /** 模擬 search_stall_items（與 DB 同一套規則與訊息；縣市代碼查地圖資產的縣市清單） */
  async searchStallItems(query: string, opts?: StallSearchRequestOptions): Promise<StallSearchResult> {
    await this.roundTrip(opts?.signal);
    const venues = this.records.map((r) => ({
      id: r.id,
      shortId: r.shortId,
      name: r.name,
      districtCode: r.districtCode,
      status: r.status ?? 'published',
    }));
    try {
      return searchStallItemsLocal(
        venues,
        this.stallLists,
        query,
        { countyCode: opts?.countyCode ?? null, limit: opts?.limit },
        (code) => getCounty(code) !== null,
      );
    } catch (err) {
      // 與 Supabase 版相同：PostgREST 把 PT400 映射成 HTTP 400（分類見 src/lib/apiError.ts：invalid_input，不重試）
      if (err instanceof StallSearchInputError) throw new RepositoryError(`查詢營業項目失敗：${err.message}`, 400, 'PT400');
      throw err;
    }
  }
}
