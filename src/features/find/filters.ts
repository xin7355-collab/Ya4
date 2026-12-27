/**
 * 找攤位：畫面上的篩選狀態（chip）→ find_venues 條件（純函式，可測）。
 *
 * - 「今天」依台灣時間換算成 ISO 星期（00:00 切換）
 * - 時段 chip 的「其他」＝假日市集、廟會、日間市場、其他（與區域頁分類磚相同）
 * - 距離只在有座標時生效
 * - 縣市：未選＝全台（ADR-0019 全國開放；以前沒有距離條件時固定試點臺中市）。和距離同時設定時兩個都要符合
 * - 合法性：未選＝都列，合法性未查證的卡片上有灰色徽章（ADR-0021 補充八，2026-12-24 起；以前預設不列，
 *   要打開「含合法性未查證」才列）。chip 是「只看合法性已查證」：打開才縮小範圍，和其他條件一樣「未選＝不限」，
 *   所以「清除」「放寬條件」不用特別處理
 * - 未選＝不限
 */
import { filterCoverageNote, type Coverage, type CoverageFact } from '@/lib/coverage';
import { formatThousands } from '@/lib/fee';
import { todayWeekday } from '@/lib/findVenues';
import { WEEKDAY_ZH } from '@/lib/schedule';
import type { FindVenuesFilters, IsoWeekday, SessionType } from '@/types/domain';

export type DayChoice = 'today' | IsoWeekday;
export type SessionTile = 'morning_market' | 'evening_market' | 'night_market' | 'other';

/** 畫面上的篩選狀態（不持久化：切換分頁保留，重開 App 重設） */
export interface FindUiFilters {
  day: DayChoice | null;
  radiusKm: number | null;
  maxDailyFee: number | null;
  /** goods_categories 第一層代碼 */
  goods: string[];
  sessionTiles: SessionTile[];
  recruitingOnly: boolean;
  /** 只看合法性已查證的（false＝合法性未查證的也列出） */
  verifiedLegalOnly: boolean;
  /** 縣市代碼（5 碼）；null＝全台 */
  countyCode: string | null;
}

export type FindFilterKey = keyof FindUiFilters;

export const DEFAULT_FIND_FILTERS: FindUiFilters = {
  day: null,
  radiusKm: null,
  maxDailyFee: null,
  goods: [],
  sessionTiles: [],
  recruitingOnly: false,
  verifiedLegalOnly: false,
  countyCode: null,
};

/** 只看招商中、其他條件都不限：首頁「招商中 N 處」按進去的那一份 */
export const RECRUITING_UI_FILTERS: FindUiFilters = { ...DEFAULT_FIND_FILTERS, recruitingOnly: true };

export const DISTANCE_OPTIONS_KM = [5, 15, 30, 50] as const;
export const MAX_FEE_OPTIONS = [500, 1000, 2000] as const;
export const DAY_OPTIONS: readonly DayChoice[] = ['today', 1, 2, 3, 4, 5, 6, 7];
export const SESSION_TILE_OPTIONS: readonly SessionTile[] = ['morning_market', 'evening_market', 'night_market', 'other'];

const TILE_TYPES: Readonly<Record<SessionTile, SessionType[]>> = {
  morning_market: ['morning_market'],
  evening_market: ['evening_market'],
  night_market: ['night_market'],
  other: ['weekend_fair', 'temple_fair', 'daytime_market', 'other'],
};

export const SESSION_TILE_LABEL: Readonly<Record<SessionTile, string>> = {
  morning_market: '早市',
  evening_market: '黃昏市場',
  night_market: '夜市',
  other: '其他（市集、廟會…）',
};

/** 該條件是否有設定（「清除」與「放寬條件」用） */
export function isFilterActive(f: FindUiFilters, key: FindFilterKey): boolean {
  const v = f[key];
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'boolean') return v;
  return v != null;
}

export function activeFilterCount(f: FindUiFilters): number {
  return (Object.keys(f) as FindFilterKey[]).filter((k) => isFilterActive(f, k)).length;
}

export function dayLabel(day: DayChoice, now: Date): string {
  if (day === 'today') return `今天（週${WEEKDAY_ZH[todayWeekday(now)]}）`;
  return `週${WEEKDAY_ZH[day]}`;
}

export function feeLabel(n: number): string {
  return `≤ NT$${formatThousands(n)}／日`;
}

export interface FindContext {
  /** 使用者位置（已四捨五入到小數 3 位）；沒有定位權限為 null */
  coords: { lng: number; lat: number } | null;
  /** 「今天」是星期幾的依據：畫面的共用時鐘（useClock('day')），換日才會重查 */
  now: Date;
}

/** 畫面狀態 → find_venues 條件 */
export function toFindFilters(f: FindUiFilters, ctx: FindContext): FindVenuesFilters {
  const near = ctx.coords;
  const radiusKm = near && f.radiusKm ? f.radiusKm : null;
  const sessionTypes = f.sessionTiles.flatMap((t) => TILE_TYPES[t]);
  return {
    near,
    radiusKm,
    weekday: f.day === 'today' ? todayWeekday(ctx.now) : f.day,
    sessionTypes: sessionTypes.length > 0 ? sessionTypes : null,
    maxDailyFee: f.maxDailyFee,
    goods: f.goods.length > 0 ? f.goods : null,
    recruitingOnly: f.recruitingOnly,
    countyCode: f.countyCode,
    // find_venues 沒收到這個參數時不列未查證的（維持舊版 App 的行為）：一定要明確送
    includeUnknownLegal: !f.verifiedLegalOnly,
  };
}

/**
 * 結果下方的固定小字（APP_SPEC §4.5）。第三句看目前的條件：打開「只看合法性已查證」之後清單裡沒有未查證的，
 * 還寫「也會列出」就是錯的。
 */
export function findNotes(f: Pick<FindUiFilters, 'verifiedLegalOnly'>): string[] {
  return [
    '設定攤費上限時，未提供或無法換算攤費的場地不會出現。',
    '農曆或不定期營業的場地不列入星期篩選。',
    f.verifiedLegalOnly
      ? '目前只列出合法性已查證的場地。'
      : '合法性未查證的場地也會列出，卡片上有灰色標示：擺攤前請先向主管機關確認。只想看查到依據的，打開「只看合法性已查證」。',
  ];
}

/**
 * 清單上方（地圖模式在操作列）的說明：設了要看某種資料的條件時，沒有那種資料的場地不會出現，要說這個範圍差多少
 * （src/lib/coverage.ts）。0 筆的時候最需要：「沒有符合條件的場地」多半是還沒有資料，不是都不符合。
 * @param scope 範圍名稱，和那個範圍的件數；件數還沒取得、或有距離條件（不知道幾公里內有幾個）時傳 null
 */
export function findCoverageNotes(
  f: Pick<FindUiFilters, 'day' | 'sessionTiles' | 'maxDailyFee' | 'goods'>,
  scope: { name: string; coverage: Coverage | null },
): string[] {
  const facts: CoverageFact[] = [];
  // 選了星期就看營業日：不知道是哪一類市場的一定也不知道營業日，兩個條件都設時寫這一句就夠
  if (f.day != null) facts.push('day');
  else if (f.sessionTiles.length > 0) facts.push('session');
  if (f.maxDailyFee != null) facts.push('fee');
  if (f.goods.length > 0) facts.push('goods');
  return facts.map((fact) => filterCoverageNote(fact, scope.name, scope.coverage)).filter((t) => t !== null);
}

/**
 * 狀態文字開頭的範圍：「臺北市・5 公里內」「5 公里內」「臺北市」「全台」。
 * 距離只在有座標時生效（toFindFilters），所以吃已經轉好的條件，不吃畫面狀態。
 */
export function findScopeLabel(q: Pick<FindVenuesFilters, 'radiusKm' | 'countyCode'>, countyName: string | null): string {
  const parts = [q.countyCode ? (countyName ?? '指定縣市') : null, q.radiusKm ? `${q.radiusKm} 公里內` : null].filter(Boolean);
  return parts.length > 0 ? parts.join('・') : '全台';
}

/** 狀態文字的排序說明。順序由 find_venues 決定（示意資料是 src/lib/findVenues.ts），這裡只說出來，改了要一起改 */
export function findSortLabel(q: Pick<FindVenuesFilters, 'near' | 'recruitingOnly'>): string {
  if (q.near) return '依距離排序';
  return q.recruitingOnly ? '快截止的排前面' : '能報名、有攤位費的優先';
}
