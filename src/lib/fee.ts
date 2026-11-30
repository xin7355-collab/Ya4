/**
 * 攤位費工具：金額區間格式化、單位標籤、方案摘要、每營業日估算。
 *
 * 原則：
 * - 押金（deposit）與抽成（commission）一律分開列，不併入每日估算
 * - 月租等長週期費用換算「每營業日」時，必須附上假設（每月營業日數從營業時段推算）
 * - 電費按燈/按度計價，依用量而定，不併入估算，只在假設中提醒
 * - 換算規則與 DB public.stall_fee_daily_estimate 完全一致（DATABASE.md §6.3；對抗式審查 ADV-03）：
 *   · 按檔（per_event）／一次性（one_time）的項目不計入，其餘定期費用照算——租金按檔時估算只含清潔費等，
 *     所以 assumptions 會明講「租金按檔計費，未列入估算，實際成本較高」，避免誤導
 *   · 任何一項需要「每月營業日」卻推算不出（營業時段不定期）→ 整個估算為 null（不默默略過該項）
 *   這樣 Mock 的 find_venues 篩選、卡片（DB 估算）與詳情頁（前端估算）才會是同一個數字（APP_SPEC §4.5 驗收）。
 *   若之後改採「租金無法換算就不給估算」，必須新增 migration 同步改 DB，兩邊一起改。
 * - 「是否有抽成」（planHasCommission）也與 DB 相同：只看 component = 'commission'
 */
import { DAYS_PER_MONTH, WEEKS_PER_MONTH, operatingDaysPerMonth } from '@/lib/schedule';
import type {
  FeeComponentKind,
  FeeUnit,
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
  const commissions = plan.components.filter(
    (c) => c.component === 'commission' || (c.pctMin != null || c.pctMax != null),
  );
  const oneTimeFees = plan.components.filter(
    (c) =>
      c.component !== 'deposit' &&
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
  let counted = 0;
  let needsDays = false;
  /** 有項目需要每月營業日但推算不出 → 整個估算為 null（與 DB 相同） */
  let missingDays = false;
  /** 租金按檔／一次性收費，未計入估算 */
  let rentExcluded = false;
  let rentCounted = false;

  for (const c of plan.components) {
    if (!RECURRING_KINDS.has(c.component)) continue;
    if (c.amountMin == null && c.amountMax == null) continue; // 百分比，另列
    if (c.unit === 'per_lamp' || c.unit === 'per_kwh') continue; // 依用量，另計
    if (c.unit === 'per_event' || c.unit === 'one_time') {
      // 每檔／一次性：不計入每日估算（DB 同）
      if (c.component === 'rent') rentExcluded = true;
      continue;
    }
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
    counted += 1;
    if (c.component === 'rent') rentCounted = true;
  }

  let dailyEstimate: DailyEstimate | null = null;
  if (counted > 0 && !missingDays) {
    dailyEstimate = { min: Math.round(min), max: Math.round(max) };
    if (needsDays && daysPerMonth) {
      assumptions.push(
        `以每月約 ${Math.round(daysPerMonth * 10) / 10} 個營業日估算（依營業時段推算，實際以管理單位排定為準）。`,
      );
    }
    assumptions.push(
      rentCounted ? '估算含租金與管理、清潔等定期費用。' : '估算只含管理、清潔等定期費用。',
    );
    if (rentExcluded) {
      assumptions.push('租金按檔或一次性收費，未列入每營業日估算；實際成本會比估算高。');
    }
  } else if (missingDays) {
    assumptions.push('營業日不固定，無法換算每營業日成本。');
  } else if (rentComponents.length > 0) {
    assumptions.push('收費單位無法換算為每營業日（例如按檔計費）。');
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
    assumptions,
  };
}

/** 方案是否含抽成：與 DB 相同，只看 component = 'commission'（find_venues／venue_daily_fee_range 的 has_commission） */
export function planHasCommission(plan: Pick<StallFeePlan, 'components'>): boolean {
  return plan.components.some((c) => c.component === 'commission');
}

/** 估算文字：「約 NT$400–600／營業日」 */
export function formatDailyEstimate(e: DailyEstimate | null): string {
  if (!e) return '無法估算';
  return `約 ${formatTwdRange(e.min, e.max)}／營業日`;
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
 * 原始租金的名稱（卡片用）：v_venue_cards 的 rent_min／rent_max 是**原始金額**，不是每營業日估算，
 * 一定要連同單位一起顯示（例：「月租 NT$6,000–9,000」），不能和「約 NT$x／營業日」混為一談。
 */
export const RENT_UNIT_LABEL: Readonly<Record<FeeUnit, string>> = {
  per_operating_day: '日租',
  per_calendar_day: '日租（按日曆天）',
  per_week: '週租',
  per_month: '月租',
  per_quarter: '季租',
  per_year: '年租',
  per_event: '每檔租金',
  per_kwh: '租金（按度）',
  per_lamp: '租金（按燈）',
  one_time: '一次性租金',
};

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
  /** 有抽成時「另有抽成」（估算不含抽成，可能偏低） */
  commissionNote: string | null;
  /** 兩者都沒有時「攤位費見詳情」 */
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
 * - 原始租金（v_venue_cards）→「月租 NT$6,000–9,000」（單位放在前面當名稱；沒有單位就叫「租金」）
 * - 有抽成 →「另有抽成」
 */
export function cardFeeDisplay(v: CardFeeInput): CardFeeDisplay {
  const lines: CardFeeLine[] = [];
  if (v.dailyFeeMin != null || v.dailyFeeMax != null) {
    lines.push({
      kind: 'daily_estimate',
      text: `約 ${formatTwdRange(v.dailyFeeMin, v.dailyFeeMax)}／營業日`,
      spoken: `每營業日約 ${spokenRange(v.dailyFeeMin, v.dailyFeeMax)}（估算）`,
    });
  }
  if (v.rentMin != null || v.rentMax != null) {
    const label = v.rentUnit ? RENT_UNIT_LABEL[v.rentUnit] : '租金';
    lines.push({
      kind: 'rent',
      text: `${label} ${formatTwdRange(v.rentMin, v.rentMax)}`,
      spoken: `${label} ${spokenRange(v.rentMin, v.rentMax)}`,
    });
  }
  return {
    lines,
    commissionNote: v.hasCommission ? '另有抽成' : null,
    fallback: lines.length === 0 ? '攤位費見詳情' : null,
  };
}
