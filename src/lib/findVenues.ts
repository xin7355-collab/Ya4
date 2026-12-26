/**
 * 「找攤位」篩選（純函式）：MockVenueRepository 用它模擬 DB `public.find_venues`，
 * 規則必須與 SQL 一致（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」）。
 *
 * 規則（brief-addendum A9）：
 * - 只回 published 場地；沒有指定 includeUnknownLegal 時排除合法性 unknown（和 SQL 的預設值一樣）。
 *   App 的「找攤位」一定會指定：平常送 true（都列），打開「只看合法性已查證」才送 false（ADR-0021 補充八）
 * - 星期：weekly 的 byday 含該日、daily 且 except_byday 不含該日；農曆／不定期一律不符合
 *   （closes_next_day 不影響：凌晨收攤仍算「開市那一天」）
 * - 時段類型與星期要落在**同一個時段**（避免「早市每天、夜市只有週六」被誤判週一有夜市）
 * - 時段只看尚未結束者（valid_during 上界 > 今天，與 v_venue_cards.session_types 相同）
 * - 攤位費上限：用每營業日估算的最低值（各目前有效方案取最小）；設定上限時，無法估算者排除
 *   （估算規則在 src/lib/fee.ts：任一租金無法換算每營業日——按檔、一次性、按度、按燈、按營業額——該方案就是 null，
 *    不會只用清潔費算出很低的數字而被「≤ NT$100」篩進來；與 DB 共用案例 fixtures/fee_cases.json）
 * - 可擺類別：場地的分類代碼命中所選代碼、場地分類的上層命中（選大類含其子類），或場地標的正是所選子類的上層
 *   （選「炸物」也列出只標「小吃美食」的場地）；上層查 src/constants/goodsCategories.ts（＝seed 的 goods_categories）
 * - 只看招商中：實際狀態（src/lib/recruitment.ts，open 但已過截止時刻／報名期間 → closed）為 open 或 always_open
 * - 有座標時依距離（haversine）排序、可設半徑（上限 300 公里）；只看招商中時快截止的在前（沒有截止日的在後）；
 *   其他依名稱（字碼順序）；最後以 id 穩定排序
 * - 照縣市排（byArea，首頁的清單）：先照縣市（counties.sort_order）、鄉鎮市區代碼，同一區裡才照上面的順序
 *   （DB 用 PostGIS 橢球距離，與 haversine 最多差約 0.4%：只有剛好落在半徑邊界、或兩個場地距離幾乎相同時，
 *    兩邊的結果才可能不同；共用案例 fixtures/find_cases.json 刻意避開這兩種情況）
 * - limit 預設 20、上限 50
 */
import { GOODS_BY_CODE } from '@/constants/goodsCategories';
import { isFeeGoodsLimited, planHasCommission, publicFeePlans, summarizeFeePlan } from '@/lib/fee';
import { taipeiToday } from '@/lib/datetime';
import { haversineMeters, roundLngLat } from '@/lib/geo';
import { isRecruiting, venueRecruitmentLastDay, venueRecruitmentStatus, type RecruitmentTiming } from '@/lib/recruitment';
import { isSessionValidOn, operatesOnWeekday, toTaipeiClock, weekdaysOf } from '@/lib/schedule';
import type {
  FindVenuesFilters,
  FindVenuesPage,
  FoundVenue,
  Freshness,
  GoodsCategory,
  IsoWeekday,
  LegalBasis,
  RecruitmentStatus,
  SessionType,
  StallFeePlan,
  VenueKind,
  VenueSession,
  VenueStatus,
  VerificationLevel,
} from '@/types/domain';

export const FIND_PAGE_SIZE = 20;
export const FIND_MAX_LIMIT = 50;
/** 半徑上限（公里）：與 SQL find_venues 相同，查詢時超過的一律當 300 公里（送出的參數照原樣，由伺服器限制） */
export const FIND_MAX_RADIUS_KM = 300;

/** DB enum session_type 的宣告順序（array_agg(distinct … order by session_type) 的結果順序） */
export const SESSION_TYPE_ENUM_ORDER: readonly SessionType[] = [
  'morning_market',
  'evening_market',
  'night_market',
  'weekend_fair',
  'temple_fair',
  'daytime_market',
  'other',
];

/** 正規化後的篩選條件：每個欄位都有值，可直接當 query key（相同條件＝相同 key） */
export interface NormalizedFindFilters {
  near: { lng: number; lat: number } | null;
  radiusKm: number | null;
  weekday: IsoWeekday | null;
  sessionTypes: SessionType[] | null;
  maxDailyFee: number | null;
  goods: string[] | null;
  recruitingOnly: boolean;
  countyCode: string | null;
  districtCode: string | null;
  includeUnknownLegal: boolean;
  byArea: boolean;
}

const isFiniteNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function normalizeFindFilters(f: FindVenuesFilters = {}): NormalizedFindFilters {
  const near =
    f.near && isFiniteNumber(f.near.lng) && isFiniteNumber(f.near.lat) ? roundLngLat(f.near) : null;
  const radiusKm = near && isFiniteNumber(f.radiusKm) && f.radiusKm > 0 ? f.radiusKm : null;
  const weekday =
    isFiniteNumber(f.weekday) && Number.isInteger(f.weekday) && f.weekday >= 1 && f.weekday <= 7
      ? (f.weekday as IsoWeekday)
      : null;
  const types = Array.from(new Set(f.sessionTypes ?? [])).filter((t) => SESSION_TYPE_ENUM_ORDER.includes(t));
  types.sort((a, b) => SESSION_TYPE_ENUM_ORDER.indexOf(a) - SESSION_TYPE_ENUM_ORDER.indexOf(b));
  const goods = Array.from(new Set((f.goods ?? []).filter((g) => typeof g === 'string' && g.length > 0))).sort();
  const maxDailyFee = isFiniteNumber(f.maxDailyFee) && f.maxDailyFee >= 0 ? Math.floor(f.maxDailyFee) : null;
  return {
    near,
    radiusKm,
    weekday,
    sessionTypes: types.length > 0 ? types : null,
    maxDailyFee,
    goods: goods.length > 0 ? goods : null,
    recruitingOnly: f.recruitingOnly === true,
    countyCode: f.countyCode || null,
    districtCode: f.districtCode || null,
    includeUnknownLegal: f.includeUnknownLegal === true,
    byArea: f.byArea === true,
  };
}

export function normalizePage(page: FindVenuesPage = {}): { limit: number; offset: number } {
  const rawLimit = isFiniteNumber(page.limit) ? Math.floor(page.limit) : FIND_PAGE_SIZE;
  const limit = Math.min(FIND_MAX_LIMIT, Math.max(1, rawLimit));
  const offset = isFiniteNumber(page.offset) ? Math.max(0, Math.floor(page.offset)) : 0;
  return { limit, offset };
}

/** 「今天」的 ISO 星期（台灣時間，00:00 切換） */
export function todayWeekday(now: Date): IsoWeekday {
  return toTaipeiClock(now).weekday;
}

/** findVenues 需要的場地資料（VenueDetail 加上縣市順序） */
export interface FindVenueSource {
  id: string;
  shortId: string | null;
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  status: VenueStatus;
  isDemo: boolean;
  districtCode: string;
  districtName: string;
  countyCode: string;
  countyName: string;
  /** 縣市在地圖上的順序（DB counties.sort_order）；照縣市排時才用到 */
  countySort: number;
  lng: number;
  lat: number;
  sessions: readonly Pick<VenueSession, 'sessionType' | 'recurrence' | 'validFrom' | 'validUntil'>[];
  feePlans: readonly Pick<StallFeePlan, 'components' | 'goodsScope' | 'validFrom' | 'validUntil'>[];
  goods: readonly Pick<GoodsCategory, 'code' | 'parentCode'>[];
  /** deadlineAt／applyUntil 用來算實際狀態（與 DB 相同） */
  recruitments: readonly RecruitmentTiming[];
  verificationLevel: VerificationLevel;
  verifiedAt: string | null;
  freshness: Freshness;
}

/** 時段尚未結束（上界不含；null＝不限）——與 v_venue_cards.session_types 相同 */
function sessionNotEnded(s: Pick<VenueSession, 'validUntil'>, today: string): boolean {
  return !s.validUntil || s.validUntil > today;
}

function planValidOn(p: Pick<StallFeePlan, 'validFrom' | 'validUntil'>, today: string): boolean {
  return (!p.validFrom || p.validFrom <= today) && (!p.validUntil || today < p.validUntil);
}

/**
 * 場地層級的每營業日攤位費：目前有效方案各自估算（src/lib/fee.ts，與詳情頁同一套），
 * 取最低的 min 與最高的 max（無法估算的方案略過，全部無法估算 → null）；
 * 任一目前有效方案有百分比計價的 commission 即 hasCommission（planHasCommission，與 DB venue_daily_fee_range 相同）。
 */
export function venueDailyFee(
  plans: FindVenueSource['feePlans'],
  sessions: FindVenueSource['sessions'],
  today: string,
): { min: number | null; max: number | null; hasCommission: boolean } {
  const recurrences = sessions.filter((s) => isSessionValidOn(s, today)).map((s) => s.recurrence);
  let min: number | null = null;
  let max: number | null = null;
  let hasCommission = false;
  for (const p of plans) {
    if (!planValidOn(p, today)) continue;
    const s = summarizeFeePlan(p, recurrences);
    if (planHasCommission(p)) hasCommission = true;
    if (!s.dailyEstimate) continue;
    min = min == null ? s.dailyEstimate.min : Math.min(min, s.dailyEstimate.min);
    max = max == null ? s.dailyEstimate.max : Math.max(max, s.dailyEstimate.max);
  }
  return { min, max, hasCommission };
}

/** 字碼順序比較（與 PostgreSQL C collation 一致；不依賴執行環境的中文排序表） */
function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 快截止的在前；沒有截止日的（常態招商、沒寫截止）在後 */
function compareClosing(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return compareCodePoint(a, b);
}

export function findVenues(
  source: readonly FindVenueSource[],
  filters: FindVenuesFilters | NormalizedFindFilters,
  page: FindVenuesPage = {},
  now: Date,
): FoundVenue[] {
  const f = normalizeFindFilters(filters);
  const { limit, offset } = normalizePage(page);
  const today = taipeiToday(now);
  const radiusM = f.radiusKm != null ? Math.min(f.radiusKm, FIND_MAX_RADIUS_KM) * 1000 : null;
  // 所選子類的上層（選「炸物」→ 小吃美食）：只標上層的場地也算符合（SQL 查 goods_categories 的同一條件）
  const wantedParents = new Set(
    (f.goods ?? []).map((code) => GOODS_BY_CODE.get(code)?.parentCode).filter((p): p is string => p != null),
  );
  const rows: FoundVenue[] = [];
  const countySort = new Map(source.map((v) => [v.countyCode, v.countySort]));

  for (const v of source) {
    if (v.status !== 'published') continue;
    if (!f.includeUnknownLegal && v.legalBasis === 'unknown') continue;
    if (f.countyCode && v.countyCode !== f.countyCode) continue;
    if (f.districtCode && v.districtCode !== f.districtCode) continue;

    const active = v.sessions.filter((s) => sessionNotEnded(s, today));
    if (f.sessionTypes || f.weekday) {
      const types = f.sessionTypes;
      const day = f.weekday;
      const ok = active.some(
        (s) =>
          (!types || types.includes(s.sessionType)) &&
          (!day || operatesOnWeekday(s.recurrence, day) === true),
      );
      if (!ok) continue;
    }

    const fee = venueDailyFee(v.feePlans, v.sessions, today);
    if (f.maxDailyFee != null && (fee.min == null || fee.min > f.maxDailyFee)) continue;

    if (f.goods) {
      const wanted = f.goods;
      const ok = v.goods.some(
        (g) =>
          wanted.includes(g.code) ||
          (g.parentCode != null && wanted.includes(g.parentCode)) ||
          wantedParents.has(g.code),
      );
      if (!ok) continue;
    }

    const recruitmentStatus: RecruitmentStatus | null = venueRecruitmentStatus(v.recruitments, now);
    if (f.recruitingOnly && !isRecruiting(recruitmentStatus)) continue;

    let distanceM: number | null = null;
    if (f.near) {
      distanceM = Math.round(haversineMeters(f.near.lng, f.near.lat, v.lng, v.lat));
      if (radiusM != null && distanceM > radiusM) continue;
    }

    const sessionTypes = SESSION_TYPE_ENUM_ORDER.filter((t) => active.some((s) => s.sessionType === t));
    const weekdays = new Set<IsoWeekday>();
    for (const s of active) weekdaysOf(s.recurrence)?.forEach((d) => weekdays.add(d));

    rows.push({
      id: v.id,
      shortId: v.shortId,
      name: v.name,
      venueKind: v.venueKind,
      legalBasis: v.legalBasis,
      districtCode: v.districtCode,
      districtName: v.districtName,
      countyCode: v.countyCode,
      countyName: v.countyName,
      lng: v.lng,
      lat: v.lat,
      distanceM,
      sessionTypes,
      weekdays: Array.from(weekdays).sort((a, b) => a - b),
      dailyFeeMin: fee.min,
      dailyFeeMax: fee.max,
      hasCommission: fee.hasCommission,
      // 與 SQL 的 has_fee_plan 同一條線：場地頁列得出來的方案（目前有效＋未來生效）
      hasFeePlan: publicFeePlans(v.feePlans, today).length > 0,
      // 與 SQL 的 fee_goods_limited 同一條線：目前有效的方案全部限定品項
      feeGoodsLimited: isFeeGoodsLimited(v.feePlans, today),
      recruitmentStatus,
      recruitmentLastDay: venueRecruitmentLastDay(v.recruitments, now),
      verificationLevel: v.verificationLevel,
      verifiedAt: v.verifiedAt,
      freshness: v.freshness,
      isDemo: v.isDemo,
    });
  }

  rows.sort((a, b) => {
    if (f.byArea) {
      const d =
        (countySort.get(a.countyCode) ?? 0) - (countySort.get(b.countyCode) ?? 0) ||
        compareCodePoint(a.districtCode, b.districtCode);
      if (d !== 0) return d;
    }
    if (f.near) {
      const d = (a.distanceM ?? 0) - (b.distanceM ?? 0);
      if (d !== 0) return d;
    } else if (f.recruitingOnly) {
      const d = compareClosing(a.recruitmentLastDay, b.recruitmentLastDay);
      if (d !== 0) return d;
    }
    return compareCodePoint(a.name, b.name) || compareCodePoint(a.id, b.id);
  });

  return rows.slice(offset, offset + limit);
}
