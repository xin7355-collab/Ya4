/**
 * 「還沒有資料」和「沒有」分開講（純函式；APP_SPEC §4.1～§4.3、§4.5）。
 *
 * 為什麼：公開的場地大多只有位置，沒有營業日、時間（2026-12-25 時 1,153 個裡 651 個沒有）和攤位費（1,071 個沒有）。
 * - 分類磚、時段篩選只數得到知道是哪一類的場地：彰化縣 36 個場地以前只有 3 個有時段，頁面寫「夜市 0 個場地」，
 *   看起來像彰化沒有夜市
 * - 找攤位設了星期、時段、攤位費上限，沒有那種資料的場地就不會出現：臺中市選「NT$500 以內」是 0 筆，
 *   其實是 119 個場地都還沒有攤位費資料，不是都比較貴
 * 所以磚的下面、清單的上面要說有幾個場地沒算進來。
 *
 * 「是哪一類市場」和「哪幾天營業」是兩種資料（ADR-0017 補充三十八）：名冊只寫「早市」的，分類裡找得到、用星期篩選找不到。
 * 分類、時段看 session，星期看 day；混用的話，選「週六」會說只有少數場地沒有資料，其實不見的多很多。
 *
 * 件數由資料庫彙總（v_county_venue_counts、v_district_venue_totals，migration 20261225000007、20261226000001），
 * 前端只把縣市、區相加。不知道（手機裡的舊快取沒有這幾欄）就不寫數字，也不說「都還沒有」（ADR-0016「不知道≠沒有」）。
 */
import { displayCount } from '@/lib/counts';
import { formatThousands } from '@/lib/fee';
import type { CountyVenueCount, DistrictVenueCount } from '@/types/domain';

/** 一個範圍（全台、幾個縣市、一個區）的場地數，和其中知道是哪一類市場的；null＝不知道 */
export interface SessionCoverage {
  total: number;
  session: number | null;
}

/** 找攤位的範圍：再加上知道哪幾天營業、有攤位費方案、登記了可擺類別的場地數 */
export interface Coverage extends SessionCoverage {
  day: number | null;
  fee: number | null;
  goods: number | null;
}

export type CoverageFact = 'session' | 'day' | 'fee' | 'goods';

/** 相加；有一個不知道，合計就不知道 */
function sumKnown(values: readonly (number | null | undefined)[]): number | null {
  let n = 0;
  for (const v of values) {
    if (v == null || !Number.isFinite(v)) return null;
    n += v;
  }
  return n;
}

/**
 * 幾個縣市合計。
 * @param rows 各縣市件數；還沒取得時是 undefined → 回 null
 * @param countyCodes 只算這幾個縣市；不傳＝全部
 */
export function countyCoverage(
  rows: readonly CountyVenueCount[] | undefined,
  countyCodes?: readonly string[],
): Coverage | null {
  if (!rows) return null;
  const wanted = countyCodes ? rows.filter((r) => countyCodes.includes(r.countyCode)) : rows;
  return {
    total: wanted.reduce((n, r) => n + r.venueCount, 0),
    session: sumKnown(wanted.map((r) => r.sessionVenueCount)),
    day: sumKnown(wanted.map((r) => r.openDaysVenueCount)),
    fee: sumKnown(wanted.map((r) => r.feeVenueCount)),
    goods: sumKnown(wanted.map((r) => r.goodsVenueCount)),
  };
}

/** 幾個鄉鎮市區合計；件數還沒取得時回 null */
export function districtCoverage(rows: readonly DistrictVenueCount[] | undefined): SessionCoverage | null {
  if (!rows) return null;
  return {
    total: rows.reduce((n, r) => n + r.total, 0),
    session: sumKnown(rows.map((r) => r.sessionVenueCount)),
  };
}

/** 還不知道是哪一類市場的場地數；連有幾個不知道都不知道時是 null */
export function untypedCount(c: SessionCoverage | null): number | null {
  if (!c || c.session === null) return null;
  return Math.max(c.total - c.session, 0);
}

/**
 * 縣市頁、鄉鎮市區頁分類磚下面那一行：「另有 33 個場地還不知道是哪一類，沒有算在這四類裡。」
 * 全部都不知道時：「這 24 個場地都還不知道是哪一類，所以四類都是 0。」；件數不知道、或每個都有時不寫（null）。
 */
export function tilesCoverageNote(c: SessionCoverage | null): string | null {
  const missing = untypedCount(c);
  if (!c || !missing) return null;
  if (missing < c.total) return `另有 ${formatThousands(missing)} 個場地還不知道是哪一類，沒有算在這四類裡。`;
  const who = missing === 1 ? '這個場地還' : `這 ${formatThousands(missing)} 個場地都還`;
  return `${who}不知道是哪一類，所以四類都是 0。`;
}

/**
 * 鄉鎮市區頁選了分類卻一筆都沒有、而這一區有場地還不知道是哪一類：接在標題「這一區還沒有「夜市」的資料」下面的一句。
 * 不重寫一次「有 4 個場地還不知道是哪一類」：分類磚下面那一行就是，兩句一樣的話疊在同一個畫面
 */
export function tileMaybeNote(missing: number): string {
  return `可能就在還不知道是哪一類的 ${formatThousands(missing)} 個場地裡。`;
}

/** 首頁縣市摘要卡，各時段件數的下面 */
export function cardCoverageNote(c: SessionCoverage | null): string | null {
  const missing = untypedCount(c);
  if (!c || !missing) return null;
  const n = formatThousands(missing);
  return missing < c.total ? `另有 ${n} 個場地還不知道是哪一類` : `${n} 個場地都還不知道是哪一類`;
}

/** 首頁選了時段時，地圖／清單說明的下面（沒選時段就沒有漏算的問題，呼叫端不用叫） */
export function homeCoverageNote(c: SessionCoverage | null, mode: 'map' | 'list'): string | null {
  const missing = untypedCount(c);
  if (!missing) return null;
  return `另有 ${formatThousands(missing)} 個場地還不知道是哪一類，沒有${mode === 'map' ? '算進來' : '列在這裡'}。`;
}

/** 缺哪一種資料怎麼說。分類磚旁邊寫「哪一類」就懂；找攤位的篩選列沒有那四類的磚，要寫「哪一類市場」 */
const MISSING: Readonly<Record<CoverageFact, string>> = {
  session: '還不知道是哪一類市場',
  day: '還沒有營業日資料',
  fee: '還沒有攤位費資料',
  goods: '還沒有可擺類別資料',
};

/**
 * 找攤位設了條件時，清單上方的一行：沒有那種資料的場地不會出現。390 寬要一行放得下（折到第二行只剩一兩個字很難看）
 * - 知道件數：「臺北市有 103 個場地還沒有攤位費資料，不會出現。」「臺中市 119 個場地都還沒有攤位費資料，所以沒有結果。」
 *   「全台有 205 個場地還不知道是哪一類市場，不會出現。」
 * - 縣市不到 10 個場地時不寫數字（counts.ts 的規則）；不知道件數（coverage 是 null）時只說一般的那一句
 * - 範圍裡沒有場地（空狀態會說資料建置中）、或每個場地都有那種資料時不寫（null）
 * @param scopeName 範圍的名稱：「全台」「臺北市」
 */
export function filterCoverageNote(fact: CoverageFact, scopeName: string, coverage: Coverage | null): string | null {
  const missing = MISSING[fact];
  const covered = coverage?.[fact] ?? null;
  if (!coverage || covered === null) return `${missing}的場地不會出現。`;
  if (coverage.total <= 0 || covered >= coverage.total) return null;
  const shown = displayCount(coverage.total);
  if (covered <= 0) {
    const head = shown === null ? `${scopeName}的場地` : `${scopeName} ${formatThousands(shown)} 個場地`;
    return `${head}都${missing}，所以沒有結果。`;
  }
  if (shown === null) return `${scopeName}${missing}的場地不會出現。`;
  return `${scopeName}有 ${formatThousands(coverage.total - covered)} 個場地${missing}，不會出現。`;
}
