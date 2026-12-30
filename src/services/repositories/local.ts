/**
 * 在手機上查詢的 repository（共用底層）：全部場地先放進記憶體，查詢規則和資料庫的 RPC、視圖一致。
 * 示意資料（mock.ts）和「正式資料放成檔案」的網頁版（dataFiles.ts，ADR-0022）都用這一套，不各寫一份。
 *
 * 清單、計數、附近、地圖、找攤位只回營業中；搜尋與 search_venues 同一套比對，連暫停營業、已歇業的也找得到、
 * 標狀態、排最後；附近依距離排序、bbox 有上限。
 *
 * 與 DB 保持一致的規則：
 * - 場地詳情（getVenue）與收藏的批次查狀態（venueStatuses）不篩營業狀態：暫停營業、已歇業也讀得到
 *   （匿名者的 RLS 讀得到非草稿、未刪除的場地；v_venue_cards 不篩 status）
 * - session_types 只算尚未結束的時段（v_venue_cards／v_district_venue_counts），依 enum 順序
 * - recruitment_status 是實際狀態（open 但已過截止 → closed）
 * - 租金範圍 rent_min／rent_max／rent_unit：現行方案裡最多方案用的計價單位，最低到最高（src/lib/fee.ts currentRent）
 * - countsByCounty ＝ v_county_venue_counts；countsByDistrict ＝ v_district_venue_totals（含「其他」磚的不重複數）＋v_district_venue_counts
 * - inBBox 的 limit 夾在 1–300；search 的 q 去空白並截到 100 字、拆解比對與排序見 src/lib/venueSearch.ts
 * - 攤位清單（ADR-0020）：getVenueStallLists ＝ get_venue_stall_lists 的排序；searchStallItems ＝ search_stall_items
 *   （同一個 searchStallItemsLocal，與 DB 跑同一份共用案例），參數不合格回 PT400（訊息與 DB 相同）
 */
import { getCounty } from '@/features/map/adminAreas';
import { getVenueSearchPlaces } from '@/features/search/venueSearchPlaces';
import { taipeiToday } from '@/lib/datetime';
import { currentRent, isFeeGoodsLimited, planHasCommission, publicFeePlans, summarizeFeePlan } from '@/lib/fee';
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
  StallSearchResult,
  VenueCard,
  VenueDetail,
  VenuePin,
  VenueSession,
  VenueStallList,
  VenueStatusInfo,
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

/** 一份攤位清單：場地頁要的內容＋屬於哪個場地 */
export type LocalStallList = VenueStallList & { venueId: string };

/** 有還沒結束、而且知道哪幾天營業的時段（同 v_county_venue_counts.open_days_venue_count；農曆、不定期算知道） */
function knowsOpenDays(sessions: readonly VenueSession[], today: string): boolean {
  return sessions.some((s) => sessionNotEnded(s, today) && s.recurrence.kind !== 'unknown');
}

/** 場地裡會跟著時間變的欄位 */
type CurrentFields = Pick<
  VenueDetail,
  | 'sessionTypes'
  | 'rentMin'
  | 'rentMax'
  | 'rentUnit'
  | 'hasFeePlan'
  | 'feeGoodsLimited'
  | 'recruitmentStatus'
  | 'recruitmentLastDay'
  | 'freshness'
>;

/**
 * 照「現在」算出會跟著時間變的欄位（和 v_venue_cards 同一套規則）。
 * 資料檔是幾小時前產生的，不能用當時算好的：招商中午截止，下午打開還寫「招商中」就害人白跑。
 */
export function currentFields(
  v: Pick<VenueDetail, 'sessions' | 'feePlans' | 'recruitments' | 'verifiedAt'>,
  now: Date,
): CurrentFields {
  // 「今天」一律以台灣時間計算（不用 toISOString 的 UTC 日期）
  const today = taipeiToday(now);
  // 與 v_venue_cards.session_types 相同：只算尚未結束的時段（上界不含），依 enum 順序
  const activeTypes = new Set(v.sessions.filter((s) => sessionNotEnded(s, today)).map((s) => s.sessionType));
  return {
    sessionTypes: SESSION_TYPE_ENUM_ORDER.filter((t) => activeTypes.has(t)),
    ...currentRent(v.feePlans, today),
    // 與 v_venue_cards.has_fee_plan 相同：場地頁列得出來的方案（目前有效＋未來生效）
    hasFeePlan: publicFeePlans(v.feePlans, today).length > 0,
    // 與 v_venue_cards.fee_goods_limited 相同：目前有效的方案全部限定品項
    feeGoodsLimited: isFeeGoodsLimited(v.feePlans, today),
    // 實際狀態（與 v_venue_cards.recruitment_status 相同）
    recruitmentStatus: venueRecruitmentStatus(v.recruitments, now),
    // 與 v_venue_cards.recruitment_last_day 相同：招商中的最後一天
    recruitmentLastDay: venueRecruitmentLastDay(v.recruitments, now),
    freshness: computeFreshness(v.verifiedAt, 'venue_core', now),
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
    description: d.description,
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

/** 一個場地的攤位清單（venueId 小寫）：逐攤清單在前、資料日期新的在前、再依 id；營業項目依攤數多到少、同數依字碼 */
export function stallListsOf(lists: readonly LocalStallList[], venueId: string): VenueStallList[] {
  return lists
    .filter((l) => l.venueId.toLowerCase() === venueId)
    .sort(
      (a, b) =>
        Number(a.kind !== 'items') - Number(b.kind !== 'items') ||
        compareCodePoints(b.asOf, a.asOf) ||
        compareCodePoints(a.id.toLowerCase(), b.id.toLowerCase()),
    )
    .map(({ venueId: _venueId, ...l }) => ({ ...l, items: [...l.items].sort(compareStallItems) }));
}

export abstract class LocalVenueRepository implements VenueRepository {
  abstract readonly mode: DataMode;

  protected constructor(protected readonly now: () => Date) {}

  /** 資料準備好才回來（示意資料：假裝一次網路往返；資料檔：等下載完）。讀不到丟 RepositoryError、取消丟 RequestAbortedError */
  protected abstract ready(signal?: AbortSignal): Promise<void>;

  /** 匿名者讀得到的全部（營業中、暫停營業、已歇業），會跟著時間變的欄位已照 now() 算好（currentFields） */
  protected abstract visible(): readonly VenueDetail[];

  /** 全部的攤位清單 */
  protected abstract stallLists(): readonly LocalStallList[];

  /** 只有營業中：清單、計數、附近、地圖、找攤位用（與 RPC、視圖的 status = 'published' 相同） */
  private all(): VenueDetail[] {
    return this.visible().filter((v) => v.status === 'published');
  }

  async listByDistrict(
    districtCode: string,
    sessionType?: SessionType,
    opts?: RequestOptions,
  ): Promise<VenueCard[]> {
    await this.ready(opts?.signal);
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
    await this.ready(opts?.signal);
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
    await this.ready(opts?.signal);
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
    await this.ready(opts?.signal);
    // 不篩營業狀態：已收藏的暫停／歇業場地也要打得開，看到狀態（與 Supabase 版相同）
    return this.visible().find((v) => v.id === id || v.shortId === id) ?? null;
  }

  async search(q: string, opts?: SearchOptions): Promise<SearchResult[]> {
    await this.ready(opts?.signal);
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
    await this.ready(opts?.signal);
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
    await this.ready(opts?.signal);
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
    await this.ready(opts?.signal);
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
    await this.ready(opts?.signal);
    const sources = this.all().map((v) => ({ ...v, countySort: getCounty(v.countyCode)?.sort ?? 0 }));
    return findVenues(sources, filters, page, this.now());
  }

  /** 模擬 v_recruitment_notices：已發佈場地、現在能報名的招商，依 id 排 */
  async recruitmentNotices(venueIds: readonly string[], opts?: RequestOptions): Promise<RecruitmentNotice[]> {
    if (venueIds.length === 0) return [];
    await this.ready(opts?.signal);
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
    try {
      await this.ready(opts?.signal);
    } catch (err) {
      if (err instanceof RequestAbortedError) throw err;
      return { checked: new Set(), statuses: new Map(), failed: normalizeVenueIds(ids).length };
    }
    const byId = new Map(this.visible().map((v) => [v.id.toLowerCase(), v]));
    const checked = new Set<string>();
    const statuses = new Map<string, VenueStatusInfo>();
    for (const id of normalizeVenueIds(ids)) {
      checked.add(id);
      const v = byId.get(id);
      if (!v) continue;
      const { status, recruitmentStatus, recruitmentLastDay, description } = v;
      statuses.set(id, { status, recruitmentStatus, recruitmentLastDay: recruitmentLastDay ?? null, description });
    }
    return { checked, statuses, failed: 0 };
  }

  /**
   * 模擬 get_venue_stall_lists：匿名者讀得到的場地（示意資料沒有草稿與刪除）才有；逐攤清單在前、資料日期新的在前、
   * 再依 id；營業項目依攤數多到少、同數依字碼
   */
  async getVenueStallLists(venueId: string, opts?: RequestOptions): Promise<VenueStallList[]> {
    await this.ready(opts?.signal);
    const id = venueId.toLowerCase();
    if (!this.visible().some((v) => v.id.toLowerCase() === id)) return [];
    return stallListsOf(this.stallLists(), id);
  }

  /** 模擬 search_stall_items（與 DB 同一套規則與訊息；縣市代碼查地圖資產的縣市清單） */
  async searchStallItems(query: string, opts?: StallSearchRequestOptions): Promise<StallSearchResult> {
    await this.ready(opts?.signal);
    const venues = this.visible().map(({ id, shortId, name, districtCode, status }) => ({
      id,
      shortId,
      name,
      districtCode,
      status,
    }));
    try {
      return searchStallItemsLocal(
        venues,
        this.stallLists(),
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
