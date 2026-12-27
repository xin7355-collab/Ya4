/**
 * 攤位費工具：金額區間格式化、單位標籤、方案摘要、每營業日估算。
 *
 * 原則：
 * - 押金（deposit）與抽成（commission）一律分開列，不併入每日估算
 * - 月租等長週期費用換算「每營業日」時，必須附上假設（每月營業日數從營業時段推算）
 * - 電費按燈/按度計價，依用量而定，不併入估算，只在假設中提醒
 * - 換算規則與 DB public.stall_fee_daily_estimate 完全一致（migration 20261201000002_fee_estimate_rule；
 *   對抗式審查 ADV-03；創辦人核准的保守規則）。估算為 null 的原因依序判斷（estimateBlocked，與 DB 的
 *   estimate_assumptions.blocked_by 相同）：
 *   1. rent_not_convertible：任一租金項目無法換算每營業日（按檔、一次性、按度、按燈或按營業額比例）。
 *      以前的規則會把這種租金排除、只用清潔費等小項算出「約 NT$50／營業日」，攤販以為很便宜，
 *      實際每檔要付上千元；現在直接給 null，畫面改顯示原始租金（例：「按檔 NT$9,000／檔」）與「無法換算每營業日」。
 *   2. no_recurring_fee：沒有任何可換算的定期費用（只有押金、抽成、報名費…）。
 *   3. operating_days_unknown：有項目需要「每月營業日」卻推算不出（營業時段不定期或沒建檔）→ 整個估算為 null，
 *      不默默略過該項（ADV-03 情境 A）。
 *   沒有租金項目（例：抽成＋清潔費、只有管理費）不受第 1 條影響，照其餘定期費用估算；抽成另以 has_commission 標示。
 *   這樣 Mock 的 find_venues 篩選、卡片（DB 估算）與詳情頁（前端估算）才會是同一個數字（APP_SPEC §4.5 驗收）。
 *   兩邊共用的案例：src/lib/__tests__/fixtures/fee_cases.json（jest 與 supabase/tests/65_fee_shared.sql 各跑一次），
 *   改規則時兩邊一起改，並先改這份案例。
 * - 「是否有抽成」（planHasCommission）也與 DB 相同：有 component = 'commission' 且以百分比計價的組成
 *   （百分比計價的管理費、金額計價的 commission 都不算；DB 契約是 pct_min 有值＝百分比計價）
 */
import { formatDate, formatDateRange } from '@/lib/datetime';
import { DAYS_PER_MONTH, WEEKS_PER_MONTH, operatingDaysPerMonth } from '@/lib/schedule';
import { sharedNote } from '@/lib/sharedNote';
import type {
  FeeComponentKind,
  FeeUnit,
  GoodsScope,
  Recurrence,
  StallFeeComponent,
  StallFeePlan,
} from '@/types/domain';

export const FEE_COMPONENT_LABEL: Readonly<Record<FeeComponentKind, string>> = {
  rent: '攤位租金',
  management: '管理費',
  cleaning: '清潔費',
  electricity: '電費',
  water: '水費',
  association_dues: '自治會費',
  application: '報名費',
  lottery: '抽籤費',
  deposit: '押金／保證金',
  commission: '營業額抽成',
};

/** 方案的品項範圍（詳情頁攤費模組、管理模式的新增攤位費共用） */
export const GOODS_SCOPE_LABEL: Readonly<Record<GoodsScope, string>> = {
  any: '不限品項',
  food: '食品攤',
  non_food: '非食品攤',
  drink: '飲料攤',
  other: '其他',
};

/** 接在金額後面的單位，例：NT$800／日 */
export const FEE_UNIT_SUFFIX: Readonly<Record<FeeUnit, string>> = {
  per_operating_day: '／日',
  per_calendar_day: '／曆日',
  per_week: '／週',
  per_month: '／月',
  per_quarter: '／季',
  per_year: '／年',
  per_event: '／檔',
  per_kwh: '／度',
  per_lamp: '／燈',
  one_time: '（一次）',
};

/** 單位完整說明（無障礙標籤、表格用） */
export const FEE_UNIT_LABEL: Readonly<Record<FeeUnit, string>> = {
  per_operating_day: '每營業日',
  per_calendar_day: '每日曆日',
  per_week: '每週',
  per_month: '每月',
  per_quarter: '每季',
  per_year: '每年',
  per_event: '每檔活動',
  per_kwh: '每度電',
  per_lamp: '每盞燈',
  one_time: '一次性',
};

/** 千分位（不依賴 Intl，確保各執行環境一致） */
export function formatThousands(n: number): string {
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  return sign + String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 金額區間：「NT$800–1,200」；相同為「NT$800」；只有下限「NT$800 起」；只有上限「最高 NT$1,200」 */
export function formatTwdRange(min: number | null | undefined, max: number | null | undefined): string {
  const hasMin = min != null;
  const hasMax = max != null;
  if (!hasMin && !hasMax) return '未提供';
  if (hasMin && hasMax) {
    if (min === max) return `NT$${formatThousands(min)}`;
    return `NT$${formatThousands(min)}–${formatThousands(max)}`;
  }
  if (hasMin) return `NT$${formatThousands(min)} 起`;
  return `最高 NT$${formatThousands(max as number)}`;
}

/** 百分比區間：「5–8%」 */
export function formatPctRange(min: number | null | undefined, max: number | null | undefined): string {
  const f = (v: number) => String(Math.round(v * 100) / 100);
  if (min == null && max == null) return '未提供';
  if (min != null && max != null) return min === max ? `${f(min)}%` : `${f(min)}–${f(max)}%`;
  if (min != null) return `${f(min)}% 起`;
  return `最高 ${f(max as number)}%`;
}

/** 單一組成項目的金額文字：「NT$800–1,200／日」「營業額 5–8%」 */
export function formatComponentAmount(c: StallFeeComponent): string {
  if (c.pctMin != null || c.pctMax != null) {
    return `營業額 ${formatPctRange(c.pctMin, c.pctMax)}`;
  }
  const range = formatTwdRange(c.amountMin, c.amountMax);
  if (range === '未提供') return range;
  return `${range}${FEE_UNIT_SUFFIX[c.unit]}`;
}

/** 列入「每營業日固定成本」估算的項目（金額型、時間單位；按燈/按度的電費水費除外） */
const RECURRING_KINDS: ReadonlySet<FeeComponentKind> = new Set([
  'rent',
  'management',
  'cleaning',
  'association_dues',
  'electricity',
  'water',
]);

/**
 * 能換算成「每營業日」的時間單位。其餘（按檔、一次性、按度、按燈，或日後新增的單位）一律視為無法換算，
 * 與 DB 寫法相同：列出「可以」的單位，而不是列出「不可以」的，新單位預設保守。
 */
const TIME_BASED_UNITS: ReadonlySet<FeeUnit> = new Set<FeeUnit>([
  'per_operating_day',
  'per_calendar_day',
  'per_week',
  'per_month',
  'per_quarter',
  'per_year',
]);

/** 每營業日估算為 null 的原因（與 DB stall_fee_daily_estimate 的 estimate_assumptions.blocked_by 相同；判斷順序依此） */
export const ESTIMATE_BLOCKED_REASONS = ['rent_not_convertible', 'no_recurring_fee', 'operating_days_unknown'] as const;
export type EstimateBlockedReason = (typeof ESTIMATE_BLOCKED_REASONS)[number];

/** 百分比計價（金額欄位都沒有）；DB CHECK 保證金額與百分比擇一 */
function isPercentBased(c: StallFeeComponent): boolean {
  return c.amountMin == null && c.amountMax == null;
}

/** 租金能不能換算成每營業日：金額型且單位是時間單位（DB：amount_min 有值且 unit 在時間單位內） */
function isRentConvertible(c: StallFeeComponent): boolean {
  return !isPercentBased(c) && TIME_BASED_UNITS.has(c.unit);
}

/**
 * 同一方案有多筆無法換算的租金時，說明取哪一筆：依這個順序（數字小者優先），不依資料列順序——
 * DB 依 uuid 排序、App 依 PostgREST 回傳順序，兩邊順序不同，用固定優先序才會得到同一句話。
 * 與 DB stall_fee_daily_estimate 的 v_rank 相同。
 */
function rentBlockRank(c: StallFeeComponent): number {
  if (isPercentBased(c)) return 0;
  switch (c.unit) {
    case 'per_event':
      return 1;
    case 'one_time':
      return 2;
    case 'per_kwh':
    case 'per_lamp':
      return 3;
    default:
      return 4;
  }
}

/** 租金無法換算時的說明（與 DB estimate_assumptions.reason 的文字相同；共用案例 fee_cases.json 的 expected.reason 會比對兩邊） */
function rentNotConvertibleReason(c: StallFeeComponent): string {
  if (isPercentBased(c)) return '租金按營業額比例計算，無法換算每營業日';
  switch (c.unit) {
    case 'per_event':
      return '租金按檔計價，無法換算每營業日';
    case 'one_time':
      return '租金為一次性收費，無法換算每營業日';
    case 'per_kwh':
    case 'per_lamp':
      return '租金依用量計價（每度／每盞燈），無法換算每營業日';
    default:
      return '租金的計價單位無法換算每營業日';
  }
}

export interface DailyEstimate {
  min: number;
  max: number;
}

export interface FeePlanSummary {
  /** 攤位租金文字（主要顯示） */
  rentText: string;
  rentComponents: StallFeeComponent[];
  /** 其他定期費用（管理費、清潔費、電費…） */
  otherComponents: StallFeeComponent[];
  /** 押金／保證金（另列） */
  deposits: StallFeeComponent[];
  /** 抽成（另列） */
  commissions: StallFeeComponent[];
  /** 一次性費用（報名費、抽籤費…） */
  oneTimeFees: StallFeeComponent[];
  /** 每營業日固定成本估算（新台幣元，四捨五入到整數，與 DB 相同）；無法估算為 null */
  dailyEstimate: DailyEstimate | null;
  /** 估算為 null 的原因；有估算時為 null */
  estimateBlocked: EstimateBlockedReason | null;
  /** 讓估算變成 null 的租金項目（estimateBlocked = rent_not_convertible 時才有；畫面顯示原始金額用） */
  unconvertibleRent: StallFeeComponent[];
  /** 估算所用假設與注意事項（顯示在估算下方） */
  assumptions: string[];
}

/** 把一筆費用換算為「每營業日」；無法換算回傳 null */
export function perOperatingDay(
  amount: number,
  unit: FeeUnit,
  daysPerMonth: number | null,
): number | null {
  switch (unit) {
    case 'per_operating_day':
      return amount;
    case 'per_calendar_day':
      // 每曆日都要付，平均到營業日
      return daysPerMonth ? (amount * DAYS_PER_MONTH) / daysPerMonth : null;
    case 'per_week':
      return daysPerMonth ? (amount * WEEKS_PER_MONTH) / daysPerMonth : null;
    case 'per_month':
      return daysPerMonth ? amount / daysPerMonth : null;
    case 'per_quarter':
      return daysPerMonth ? amount / (daysPerMonth * 3) : null;
    case 'per_year':
      return daysPerMonth ? amount / (daysPerMonth * 12) : null;
    default:
      return null;
  }
}


/**
 * 方案摘要與每營業日估算。
 * @param recurrences 場地所有營業時段的週期（用來推算每月營業日數）
 */
export function summarizeFeePlan(
  plan: Pick<StallFeePlan, 'components'>,
  recurrences: readonly Recurrence[],
): FeePlanSummary {
  const rentComponents = plan.components.filter((c) => c.component === 'rent');
  const deposits = plan.components.filter((c) => c.component === 'deposit');
  // 「抽成（另列）」群組：commission 與其他按營業額比例的項目（例：管理費 3%）。
  // 按營業額比例的租金留在租金那一列，不重複列在這裡（以前會同時出現在「定期費用」與「抽成」兩個群組）。
  const commissions = plan.components.filter(
    (c) => c.component === 'commission' || (c.component !== 'rent' && (c.pctMin != null || c.pctMax != null)),
  );
  // 一次性費用（報名費、抽籤費…）。一次性的租金留在租金那一列，不重複列在這裡
  // （以前會同時出現在「定期費用」與「一次性費用」兩個群組）。
  const oneTimeFees = plan.components.filter(
    (c) =>
      c.component !== 'deposit' &&
      c.component !== 'rent' &&
      !commissions.includes(c) &&
      (c.unit === 'one_time' || c.component === 'application' || c.component === 'lottery'),
  );
  const otherComponents = plan.components.filter(
    (c) =>
      c.component !== 'rent' &&
      !deposits.includes(c) &&
      !commissions.includes(c) &&
      !oneTimeFees.includes(c),
  );

  const rentText =
    rentComponents.length > 0
      ? rentComponents.map(formatComponentAmount).join('；')
      : '未提供';

  const daysPerMonth = operatingDaysPerMonth(recurrences);
  const assumptions: string[] = [];
  let min = 0;
  let max = 0;
  /** 納入估算的項目數（含推算不出營業日的項目；與 DB 的 included_components 相同） */
  let included = 0;
  let needsDays = false;
  /** 有項目需要每月營業日但推算不出 → 整個估算為 null（與 DB 相同） */
  let missingDays = false;
  let rentCounted = false;
  /** 無法換算每營業日的租金（任一筆 → 整個估算為 null） */
  const unconvertibleRent: StallFeeComponent[] = [];

  for (const c of plan.components) {
    if (c.component === 'rent' && !isRentConvertible(c)) {
      // 保守規則：不能把按檔／一次性／按用量／按營業額的租金排除後，只用清潔費等小項算出估算
      unconvertibleRent.push(c);
      continue;
    }
    if (!RECURRING_KINDS.has(c.component)) continue;
    if (isPercentBased(c)) continue; // 百分比，另列
    if (!TIME_BASED_UNITS.has(c.unit)) continue; // 按檔、一次性、按燈、按度：不計入每日估算（DB 同）
    included += 1;
    if (c.component === 'rent') rentCounted = true;
    const lo = c.amountMin ?? (c.amountMax as number);
    const hi = c.amountMax ?? (c.amountMin as number);
    if (c.unit !== 'per_operating_day') needsDays = true;
    const loDay = perOperatingDay(lo, c.unit, daysPerMonth);
    const hiDay = perOperatingDay(hi, c.unit, daysPerMonth);
    if (loDay == null || hiDay == null) {
      missingDays = true;
      continue;
    }
    min += loDay;
    max += hiDay;
  }

  // 判斷順序與 DB 相同：租金無法換算 → 沒有可換算的定期費用 → 推算不出每月營業日
  let estimateBlocked: EstimateBlockedReason | null = null;
  if (unconvertibleRent.length > 0) estimateBlocked = 'rent_not_convertible';
  else if (included === 0) estimateBlocked = 'no_recurring_fee';
  else if (missingDays) estimateBlocked = 'operating_days_unknown';

  let dailyEstimate: DailyEstimate | null = null;
  if (estimateBlocked == null) {
    dailyEstimate = { min: Math.round(min), max: Math.round(max) };
    if (needsDays && daysPerMonth) {
      assumptions.push(
        `以每月約 ${Math.round(daysPerMonth * 10) / 10} 個營業日估算（依營業時段推算，實際以管理單位排定為準）。`,
      );
    }
    assumptions.push(
      rentCounted ? '估算含租金與管理、清潔等定期費用。' : '估算只含管理、清潔等定期費用。',
    );
  } else if (estimateBlocked === 'rent_not_convertible') {
    // 多筆時說明取優先序最前的一筆（與 DB 相同）；原始金額由 describeDailyEstimate 全部列出
    const primary = unconvertibleRent.reduce((a, b) => (rentBlockRank(b) < rentBlockRank(a) ? b : a));
    assumptions.push(`${rentNotConvertibleReason(primary)}，請以租金原始金額評估成本。`);
  } else if (estimateBlocked === 'operating_days_unknown') {
    assumptions.push('營業日不固定或營業時段尚未建檔，無法換算每營業日成本。');
  } else {
    assumptions.push('沒有可換算成每營業日的定期費用。');
  }
  if (plan.components.some((c) => c.unit === 'per_lamp' || c.unit === 'per_kwh')) {
    assumptions.push('電費（水費）依燈數或用量另計，未列入估算。');
  }
  if (deposits.length > 0) assumptions.push('押金／保證金另列，未列入每日成本。');
  if (commissions.length > 0) assumptions.push('營業額抽成依實際營收計算，未列入估算。');

  return {
    rentText,
    rentComponents,
    otherComponents,
    deposits,
    commissions,
    oneTimeFees,
    dailyEstimate,
    estimateBlocked,
    unconvertibleRent,
    assumptions,
  };
}

/**
 * 方案是否含抽成：有 component = 'commission' 且以百分比計價的組成。
 * 與 DB 相同（v_stall_fee_plan_summary.has_commission、venue_daily_fee_range／find_venues 的 has_commission：
 * component = 'commission' and pct_min is not null）。卡片的「另有抽成」就是看這個值：
 * 抽成依營收計算、不在估算內，估算可能偏低；金額計價的 commission 不是「依營收」，不算。
 */
export function planHasCommission(plan: Pick<StallFeePlan, 'components'>): boolean {
  return plan.components.some((c) => c.component === 'commission' && c.pctMin != null);
}

/** 估算文字：「約 NT$400–600／營業日」 */
export function formatDailyEstimate(e: DailyEstimate | null): string {
  if (!e) return '無法估算';
  return `約 ${formatTwdRange(e.min, e.max)}／營業日`;
}

export interface DailyEstimateDisplay {
  /** 大字：「約 NT$400–600／營業日」「無法換算每營業日」「無法估算」 */
  headline: string;
  /** 租金無法換算時的原始租金（例：「租金：按檔 NT$9,000／檔」）；其他情況 null */
  rentLine: string | null;
}

/**
 * 詳情頁「每營業日固定成本估算」區塊的文字。
 * 租金無法換算時不只寫「無法估算」：攤販最需要的是那筆租金本身，所以把原始租金連同單位列出來。
 */
export function describeDailyEstimate(
  s: Pick<FeePlanSummary, 'dailyEstimate' | 'estimateBlocked' | 'unconvertibleRent'>,
): DailyEstimateDisplay {
  if (s.dailyEstimate) return { headline: formatDailyEstimate(s.dailyEstimate), rentLine: null };
  if (s.estimateBlocked === 'rent_not_convertible' && s.unconvertibleRent.length > 0) {
    const parts = s.unconvertibleRent.map((c) =>
      isPercentBased(c) ? formatComponentAmount(c) : formatRawRent(c.amountMin, c.amountMax, c.unit),
    );
    return { headline: '無法換算每營業日', rentLine: `租金：${parts.join('；')}` };
  }
  return { headline: formatDailyEstimate(null), rentLine: null };
}

/** 卡片用的租金短文字 */
export function formatRentShort(
  min: number | null,
  max: number | null,
  unit: FeeUnit | null,
): string | null {
  if (min == null && max == null) return null;
  return `${formatTwdRange(min, max)}${unit ? FEE_UNIT_SUFFIX[unit] : ''}`;
}

// ---------- 卡片上的攤位費（APP_SPEC §4.0、DATABASE §5.6／§6.3） ----------

/**
 * 原始租金的名稱（卡片與詳情頁用）：v_venue_cards 的 rent_min／rent_max 是**原始金額**，不是每營業日估算，
 * 一定要連同單位一起顯示（例：「月租 NT$6,000–9,000」「按檔 NT$9,000／檔」），不能和「約 NT$x／營業日」混為一談。
 * 時間單位的名稱本身就說明了週期（月租）；非時間單位另在金額後面加上單位（RENT_UNIT_TRAILING），
 * 否則「按檔 NT$9,000」看不出是一檔還是整季。
 */
export const RENT_UNIT_LABEL: Readonly<Record<FeeUnit, string>> = {
  per_operating_day: '日租',
  per_calendar_day: '日租（按日曆天）',
  per_week: '週租',
  per_month: '月租',
  per_quarter: '季租',
  per_year: '年租',
  per_event: '按檔',
  per_kwh: '按度',
  per_lamp: '按燈',
  one_time: '一次性',
};

/** 非時間單位接在金額後面的單位（時間單位為空字串） */
const RENT_UNIT_TRAILING: Readonly<Record<FeeUnit, string>> = {
  per_operating_day: '',
  per_calendar_day: '',
  per_week: '',
  per_month: '',
  per_quarter: '',
  per_year: '',
  per_event: '／檔',
  per_kwh: '／度',
  per_lamp: '／燈',
  one_time: '',
};

/** VoiceOver 唸法的租金名稱（「按檔 9000 元／檔」唸起來不通順，改唸「每檔租金 9000 元」） */
const RENT_UNIT_SPOKEN: Readonly<Record<FeeUnit, string>> = {
  ...RENT_UNIT_LABEL,
  per_event: '每檔租金',
  per_kwh: '每度租金',
  per_lamp: '每盞燈租金',
  one_time: '一次性租金',
};

/** 原始租金文字：「月租 NT$6,000–9,000」「按檔 NT$9,000／檔」；沒有單位叫「租金」 */
export function formatRawRent(
  min: number | null | undefined,
  max: number | null | undefined,
  unit: FeeUnit | null | undefined,
): string {
  const range = formatTwdRange(min, max);
  // DB 日後新增、App 還不認得的單位：顯示「租金 NT$x」，不要出現「undefined」
  const label = unit ? RENT_UNIT_LABEL[unit] : undefined;
  if (!unit || label === undefined) return `租金 ${range}`;
  return `${label} ${range}${RENT_UNIT_TRAILING[unit] ?? ''}`;
}

/** 卡片需要的攤位費欄位：find_venues（每營業日估算）或 v_venue_cards（原始租金＋單位） */
export interface CardFeeInput {
  /** find_venues.daily_fee_min／max：每營業日估算 */
  dailyFeeMin?: number | null;
  dailyFeeMax?: number | null;
  /** v_venue_cards.rent_min／max／rent_unit：原始租金 */
  rentMin?: number | null;
  rentMax?: number | null;
  rentUnit?: FeeUnit | null;
  hasCommission?: boolean;
  /** 場地頁列不列得出攤位費方案（has_fee_plan）；null／undefined＝不知道 */
  hasFeePlan?: boolean | null;
  /** 目前有效的方案全部限定品項（fee_goods_limited）；null／undefined＝不知道 */
  feeGoodsLimited?: boolean | null;
}

export interface CardFeeLine {
  kind: 'daily_estimate' | 'rent';
  /** 畫面文字 */
  text: string;
  /** VoiceOver 唸法（不唸「N T 錢字號」） */
  spoken: string;
}

export interface CardFeeDisplay {
  /** 估算在前、原始租金在後；兩者文字格式不同，絕不會被看成同一個數字 */
  lines: CardFeeLine[];
  /** 金額只適用某些品項時「只適用部分品項」；沒有金額就不寫（沒有東西可以限定） */
  goodsNote: string | null;
  /** 租金單位無法換算每營業日（按檔等）而且沒有估算時「無法換算每營業日」，避免攤販自己把每檔租金當日租比較 */
  estimateNote: string | null;
  /** 有抽成時「另有抽成」（估算不含抽成，可能偏低） */
  commissionNote: string | null;
  /** 兩者都沒有時：確定沒有方案「尚無攤位費資料」，有方案（或不知道）「攤位費見詳情」 */
  fallback: string | null;
}

function spokenRange(min: number | null | undefined, max: number | null | undefined): string {
  if (min != null && max != null) return min === max ? `${min} 元` : `${min} 到 ${max} 元`;
  if (min != null) return `${min} 元起`;
  return `最高 ${max} 元`;
}

/**
 * 卡片的攤位費文字：
 * - 每營業日估算（find_venues）→「約 NT$690–1,035／營業日」
 * - 原始租金（v_venue_cards）→「月租 NT$6,000–9,000」「按檔 NT$9,000／檔」（formatRawRent；沒有單位就叫「租金」）
 * - 租金按檔等無法換算、又沒有估算 →「無法換算每營業日」
 * - 有抽成 →「另有抽成」
 * - 有金額，而且目前有效的方案全部限定品項 →「只適用部分品項」：彰化市、馬公的市場只查得到豬肉攤的租金，臺北的空攤每一攤
 *   限定業種。只寫金額，賣別的東西的攤販會以為自己也是這個價錢；是哪些品項，點進場地頁看方案
 * - 兩者都沒有：有方案但沒有一個數字可以寫（只有抽成、只有管理費）→「攤位費見詳情」；
 *   一個方案都沒有 →「尚無攤位費資料」（正式資料九成以上的場地是這種：寫「見詳情」等於請攤販白跑一趟）；
 *   不知道有沒有（舊快取）→ 照舊「攤位費見詳情」
 */
export function cardFeeDisplay(v: CardFeeInput): CardFeeDisplay {
  const lines: CardFeeLine[] = [];
  const hasEstimate = v.dailyFeeMin != null || v.dailyFeeMax != null;
  const hasRent = v.rentMin != null || v.rentMax != null;
  if (hasEstimate) {
    lines.push({
      kind: 'daily_estimate',
      text: `約 ${formatTwdRange(v.dailyFeeMin, v.dailyFeeMax)}／營業日`,
      spoken: `每營業日約 ${spokenRange(v.dailyFeeMin, v.dailyFeeMax)}（估算）`,
    });
  }
  if (hasRent) {
    const spokenLabel = (v.rentUnit && RENT_UNIT_SPOKEN[v.rentUnit]) || '租金';
    lines.push({
      kind: 'rent',
      text: formatRawRent(v.rentMin, v.rentMax, v.rentUnit),
      spoken: `${spokenLabel} ${spokenRange(v.rentMin, v.rentMax)}`,
    });
  }
  return {
    lines,
    goodsNote: lines.length > 0 && v.feeGoodsLimited === true ? '只適用部分品項' : null,
    estimateNote:
      !hasEstimate && hasRent && v.rentUnit != null && !TIME_BASED_UNITS.has(v.rentUnit) ? '無法換算每營業日' : null,
    commissionNote: v.hasCommission ? '另有抽成' : null,
    fallback: lines.length > 0 ? null : v.hasFeePlan === false ? '尚無攤位費資料' : '攤位費見詳情',
  };
}

// ---------- 有沒有電、有沒有水、限制（SPEC_V1_RECONCILIATION §4.1） ----------

export type UtilityKind = 'power' | 'water';
/** yes＝有、no＝沒有、unknown＝不知道（資料庫的 null） */
export type UtilityState = 'yes' | 'no' | 'unknown';

export interface UtilityDisplay {
  kind: UtilityKind;
  state: UtilityState;
  /** 畫面文字。不知道一定寫「未提供資料」：沒有電費項目不代表沒電，顯示成「無電」會讓攤販誤判 */
  label: string;
}

const UTILITY_LABEL: Readonly<Record<UtilityKind, Readonly<Record<UtilityState, string>>>> = {
  power: { yes: '有電', no: '無電', unknown: '電：未提供資料' },
  water: { yes: '有水', no: '無水', unknown: '水：未提供資料' },
};

/** 三態：只有明確的 true／false 才算知道；null、undefined 都是不知道 */
export function utilityState(v: boolean | null | undefined): UtilityState {
  if (v === true) return 'yes';
  if (v === false) return 'no';
  return 'unknown';
}

export function utilityDisplay(kind: UtilityKind, v: boolean | null | undefined): UtilityDisplay {
  const state = utilityState(v);
  return { kind, state, label: UTILITY_LABEL[kind][state] };
}

/** 方案的水電兩項，固定先電後水 */
export function planUtilities(
  plan: Pick<StallFeePlan, 'powerAvailable' | 'waterAvailable'>,
): readonly [UtilityDisplay, UtilityDisplay] {
  return [utilityDisplay('power', plan.powerAvailable), utilityDisplay('water', plan.waterAvailable)];
}

/** 限制說明：去前後空白，空的當成沒有提供 */
export function planRestrictions(plan: Pick<StallFeePlan, 'restrictions'>): string | null {
  const t = plan.restrictions?.trim();
  return t ? t : null;
}

/** 方案備註（給攤販看的公開說明：申請資格、金額依攤位不同、可能已經租出去…）：去前後空白，空的當成沒有提供 */
export function planNote(plan: Pick<StallFeePlan, 'note'>): string | null {
  const t = plan.note?.trim();
  return t ? t : null;
}

/**
 * 兩個以上的方案備註一字不差時，回傳那段備註（畫面只在全部方案後面寫一次），否則 null（各張方案卡自己寫）。
 * 收費標準常常整個場地共用一段說明（吉安三座市場各 6 個方案、桃園兩座觀光夜市各 3 個方案）：每張卡都寫，
 * 手機上會是好幾段一模一樣的字，攤販反而找不到各方案不同的地方。規則見 sharedNote。
 */
export function sharedPlanNote(plans: readonly Pick<StallFeePlan, 'note'>[]): string | null {
  return sharedNote(plans.map(planNote));
}

/** 公開場地頁的一個攤位費方案＋它的期間說明 */
export interface PublicFeePlan<T> {
  plan: T;
  /** 未來才生效（改價預告） */
  upcoming: boolean;
  /** 「自 2027/01/01 起調整」「2026/06/01 至 2026/12/31」「2026/06/01 起適用」「2026/12/26 登錄」；沒有期間是 null */
  periodText: string | null;
}

/** 'YYYY-MM-DD' 字串比較（字典序＝日期先後） */
const compareDate = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 公開場地頁要顯示的攤位費方案（APP_SPEC §攤位費模組）：只顯示目前有效與未來生效的方案。
 * 已結束的方案（改價後留下的舊價錢）保留在資料庫看漲價用、不顯示：攤販同時看到兩種價錢，會以為兩種都還有效。
 * - 順序：目前有效的在前（保持原本順序：repository 依確認時間新到舊），未來生效的在後、依開始日由近到遠。
 * - 期間：未來生效「自 2027/01/01 起調整」；目前有效、有結束日「2026/06/01 至 2026/12/31」（改價預告前的最後一段，
 *   結束日不含，顯示到前一天）；目前有效、沒有結束日「2026/06/01 起適用」；都沒有就不寫。
 * - 沒有人確認過、也沒寫哪天看到的方案，開始日只是寫進 App 的那一天（匯入一律從當天起有效，不收適用起日），寫「2026/12/26 登錄」：
 *   寫成「2026/12/26 起適用」，攤販會以為那天起調過價，其實是更早的公告或報導寫的（哪一天的寫在備註或來源名稱）。有結束日時同樣不寫開始日。
 * - 「今天」用台灣日期（呼叫端傳入，見 src/lib/schedule.ts 的 toTaipeiClock）。
 */
export function publicFeePlans<
  // 只要挑現行方案、不顯示期間的呼叫端（篩選、件數、資料來源）可以不給確認與觀察日期
  T extends Pick<StallFeePlan, 'validFrom' | 'validUntil'> & Partial<Pick<StallFeePlan, 'verifiedAt' | 'observedAt'>>,
>(
  plans: readonly T[],
  today: string,
): PublicFeePlan<T>[] {
  const live = plans.filter((p) => p.validUntil === null || p.validUntil > today);
  const current: PublicFeePlan<T>[] = [];
  const upcoming: { from: string; item: PublicFeePlan<T> }[] = [];
  for (const p of live) {
    if (p.validFrom !== null && p.validFrom > today) {
      upcoming.push({ from: p.validFrom, item: { plan: p, upcoming: true, periodText: `自 ${formatDate(p.validFrom)} 起調整` } });
    } else {
      const onlyRecorded = p.verifiedAt === null && p.observedAt === null;
      const periodText =
        p.validUntil !== null
          ? formatDateRange(onlyRecorded ? null : p.validFrom, p.validUntil)
          : p.validFrom !== null
            ? `${formatDate(p.validFrom)} ${onlyRecorded ? '登錄' : '起適用'}`
            : null;
      current.push({ plan: p, upcoming: false, periodText });
    }
  }
  // sort 是穩定排序：同一天開始的保持原本順序
  upcoming.sort((a, b) => compareDate(a.from, b.from));
  return [...current, ...upcoming.map((u) => u.item)];
}

/**
 * 目前有效的方案全部限定品項（沒有一個「不限品項」）：卡片上的金額不是每個攤販都適用。
 * 與 v_venue_cards、find_venues 的 fee_goods_limited 同一條線：還沒開始、已經結束的不看，沒有現行方案＝false。
 */
export function isFeeGoodsLimited(
  plans: readonly Pick<StallFeePlan, 'goodsScope' | 'validFrom' | 'validUntil'>[],
  today: string,
): boolean {
  const current = publicFeePlans(plans, today).filter((p) => !p.upcoming);
  return current.length > 0 && current.every((p) => p.plan.goodsScope !== 'any');
}

/** 資料庫裡計價單位的順序（enum public.fee_unit；fee.test.ts 會和 migration 比對） */
const FEE_UNIT_ENUM_ORDER = Object.keys(FEE_UNIT_LABEL) as FeeUnit[];

/**
 * 卡片上的租金：目前有效的方案裡，最多方案用的那個計價單位，寫最低到最高（用的方案一樣多時照資料庫的單位順序）。
 * 與 v_venue_cards 的 rent_min／rent_max／rent_unit 同一個算法：一座市場一樓 1,100、二樓 3,840，
 * 只拿其中一個方案來寫，攤販會以為沒有別的價錢。
 */
export function currentRent(
  plans: readonly Pick<StallFeePlan, 'components' | 'validFrom' | 'validUntil'>[],
  today: string,
): { rentMin: number | null; rentMax: number | null; rentUnit: FeeUnit | null } {
  const byUnit = new Map<FeeUnit, { plans: number; min: number; max: number }>();
  for (const { plan, upcoming } of publicFeePlans(plans, today)) {
    if (upcoming) continue;
    const counted = new Set<FeeUnit>();
    for (const { component, unit, amountMin, amountMax } of plan.components) {
      if (component !== 'rent' || amountMin === null) continue;
      const group = byUnit.get(unit) ?? { plans: 0, min: amountMin, max: amountMin };
      byUnit.set(unit, {
        plans: group.plans + (counted.has(unit) ? 0 : 1),
        min: Math.min(group.min, amountMin),
        max: Math.max(group.max, amountMax ?? amountMin),
      });
      counted.add(unit);
    }
  }
  const order = (unit: FeeUnit) => FEE_UNIT_ENUM_ORDER.indexOf(unit);
  const [best] = [...byUnit].sort(([a, x], [b, y]) => y.plans - x.plans || order(a) - order(b));
  if (!best) return { rentMin: null, rentMax: null, rentUnit: null };
  const [rentUnit, { min, max }] = best;
  return { rentMin: min, rentMax: max, rentUnit };
}
