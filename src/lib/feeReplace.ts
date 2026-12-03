/**
 * App「修改這個方案」（攤位費的改價／更正）：表單帶入、檢查規則、送出內容與回傳解析（純函式）。
 *
 * 方案內容（名稱、品項、費用項目、有沒有電水…）與「新增攤位費」同一套規則：直接用 validateNewFeePlan，
 * 新增與修改不會一邊收、一邊擋。這裡只多處理「怎麼改」，規則與伺服器 admin_replace_fee_plan
 * （migration 20261203000007）相同：先在手機上擋，讓創辦人當場看到哪裡要改；伺服器仍會再檢查一次。
 * - 改價（change）：價錢或條件變了。原本的方案到生效日前一天為止、留著當紀錄（攤位費要留歷史，資料庫鐵律 7）；
 *   新方案從生效日開始。生效日要晚於原本方案的開始日（同一天開始＝原本就填錯了，請選更正）、最晚一年內、
 *   在原本方案結束之前；可以是過去的日期（事後才知道漲價）。
 * - 更正（correct）：原本就填錯了。原本的方案刪掉（只留在稽核紀錄，不再當成「曾經有效」），新內容沿用原本的期間。
 * - 內容跟原本一模一樣：擋下，請人改用「確認資料仍正確」（不然會多出一段一模一樣的歷史）。比較的是「原本的方案
 *   帶進表單、再照同一套規則整理」的結果，所以帶入時的格式差異（3000 與 3000.0）不會被當成有改。
 * - 改完會和這個場地另一個同名（去頭尾空白後）、同品項範圍的方案期間重疊：擋下（伺服器也擋，PT409）。
 * - 已結束的方案、App 表單表達不了的寫法（租金按營業額比例、抽成用金額、超過 12 項）不開放修改（editBlockReason）。
 * - 送出的版本號是「打開表單時」讀到的：別人先改過、或剛剛已經改好了 → 伺服器擋下，不會蓋掉較新的內容。
 * - 日期一律 'YYYY-MM-DD' 字串比較與加減（src/lib/datetime.ts），不經 new Date('YYYY-MM-DD')（CLAUDE.md §5）。
 */
import type { ConfirmMethod } from '@/lib/adminVenue';
import { isPeriodEnded } from '@/lib/adminVenueList';
import { parseDateInput } from '@/lib/dateInput';
import { addDays, formatDate, formatDateRange, taipeiToday } from '@/lib/datetime';
import { FEE_COMPONENT_LABEL, GOODS_SCOPE_LABEL } from '@/lib/fee';
import {
  FEE_PLAN_LIMITS,
  isPercentKind,
  parseAddedFeePlan,
  validateNewFeePlan,
  type AddFeePlanRequest,
  type AddedFeePlan,
  type FeeComponentDraft,
  type FeeComponentErrors,
  type NewFeePlanField,
  type NewFeePlanForm,
  type TriState,
} from '@/lib/feeInput';
import type { StallFeeComponent, StallFeePlan } from '@/types/domain';

export type ReplaceMode = 'change' | 'correct';

export const REPLACE_MODE_OPTIONS: readonly { value: ReplaceMode; label: string; hint: string }[] = [
  { value: 'change', label: '價錢或條件改了', hint: '原本的價錢留著當紀錄，新價錢從你選的那一天開始' },
  { value: 'correct', label: '原本就填錯了', hint: '直接換成正確的內容，填錯的不會再出現在場地頁' },
];

/** 「怎麼改」：修改方式與改價的生效日（使用者打的字） */
export interface ReplaceChoice {
  mode: ReplaceMode | null;
  effectiveFrom: string;
}

export function emptyReplaceChoice(): ReplaceChoice {
  return { mode: null, effectiveFrom: '' };
}

/** content：內容跟原本一模一樣（不屬於任何一格，顯示在送出按鈕上方） */
export type ReplaceFeePlanField = NewFeePlanField | 'mode' | 'effectiveFrom' | 'content';

export interface ReplaceFeePlanErrors {
  fields: Partial<Record<ReplaceFeePlanField, string>>;
  /** 依費用項目的 key；沒有錯的項目不會出現 */
  components: Record<string, FeeComponentErrors>;
}

export interface ReplaceFeePlanRequest {
  planId: string;
  /** 打開表單時讀到的版本號 */
  version: number;
  mode: ReplaceMode;
  /** 改價的生效日 'YYYY-MM-DD'；更正是 null */
  effectiveFrom: string | null;
  /** 新方案的完整內容（整份換掉；格式同 admin_add_fee_plan） */
  plan: AddFeePlanRequest['plan'];
  method: ConfirmMethod;
  evidenceUrl: string | null;
}

export type ReplaceFeePlanValidation =
  | { ok: true; request: ReplaceFeePlanRequest }
  | { ok: false; errors: ReplaceFeePlanErrors };

/** 標紅色的欄位有幾個（「內容跟原本一樣」不是欄位，另外顯示在送出按鈕上方，不算進去） */
export function countReplaceErrors(e: ReplaceFeePlanErrors): number {
  let n = Object.keys(e.fields).filter((f) => f !== 'content').length;
  for (const c of Object.values(e.components)) n += Object.keys(c).length;
  return n;
}

/**
 * 這個方案不能在 App 修改的原因；可以改是 null。
 * App 的表單只有「抽成＝百分比、其他＝金額」：匯入的舊資料若是租金按營業額比例、抽成用金額，帶進表單會被讀成
 * 別的意思（5% 變成 5 元），所以不開放，請 Claude 處理。
 */
export function editBlockReason(
  plan: Pick<StallFeePlan, 'validUntil' | 'components'>,
  now: Date = new Date(),
): string | null {
  if (isPeriodEnded(plan, now)) return '這個方案已經結束，不能再修改；現在的收費請修改現行的方案，或新增方案。';
  const n = plan.components.length;
  if (n === 0 || n > FEE_PLAN_LIMITS.components) {
    return `這個方案有 ${n} 個費用項目，App 的表單只能放 1–${FEE_PLAN_LIMITS.components} 項；要修改請 Claude 處理。`;
  }
  const odd = plan.components.find((c) => isPercentKind(c.component) !== (c.pctMin !== null));
  if (odd) {
    const how = odd.pctMin !== null ? '按營業額比例計價' : '用金額計價';
    return `「${FEE_COMPONENT_LABEL[odd.component]}」${how}，App 的表單還不能修改這種寫法；要修改請 Claude 處理。`;
  }
  return null;
}

const tri = (v: boolean | null): TriState => (v === true ? 'yes' : v === false ? 'no' : 'unknown');
const numText = (n: number | null): string => (n === null ? '' : String(n));

function componentToDraft(c: StallFeeComponent, i: number): FeeComponentDraft {
  const pct = isPercentKind(c.component);
  const min = pct ? c.pctMin : c.amountMin;
  const max = pct ? c.pctMax : c.amountMax;
  return {
    key: `c${i + 1}`,
    component: c.component,
    min: numText(min),
    // 讀進來的固定金額上限＝下限（mapFeeComponent 把 null 補成下限）：表單上留白＝固定金額
    max: max === null || max === min ? '' : String(max),
    // 百分比的單位在 App 裡是占位值（mapFeeComponent），不帶進表單
    unit: pct ? null : c.unit,
    refundable: c.component === 'deposit' ? c.refundable : false,
    note: c.note ?? '',
  };
}

/** 把現有方案帶進表單（「修改這個方案」打開時）；確認方式每次都要重選：這次是怎麼確認的，不能沿用上次的 */
export function feePlanToForm(plan: StallFeePlan): NewFeePlanForm {
  return {
    planLabel: plan.planLabel,
    goodsScope: plan.goodsScope,
    stallWidth: numText(plan.stallWidthM),
    stallDepth: numText(plan.stallDepthM),
    sizeNote: plan.sizeNote ?? '',
    power: tri(plan.powerAvailable),
    water: tri(plan.waterAvailable),
    restrictions: plan.restrictions ?? '',
    note: plan.note ?? '',
    components: plan.components.map(componentToDraft),
    method: null,
    evidenceUrl: '',
  };
}

/** [from, until)；null＝沒有開始日／沒有結束日 */
export interface Period {
  from: string | null;
  until: string | null;
}

/** 兩段期間是否重疊（與 SQL 的 daterange && 相同：結束日不含，所以「接著」不算重疊） */
export function periodsOverlap(a: Period, b: Period): boolean {
  const aBeforeBEnds = a.from === null || b.until === null || a.from < b.until;
  const bBeforeAEnds = b.from === null || a.until === null || b.from < a.until;
  return aBeforeBEnds && bBeforeAEnds;
}

/** 原本方案照表單規則整理後的內容（比較「有沒有改」用）；原本的內容在現在的規則下不合格就是 null */
function originalPayload(original: StallFeePlan, now: Date): AddFeePlanRequest['plan'] | null {
  const r = validateNewFeePlan(original.venueId, { ...feePlanToForm(original), method: 'onsite' }, { now });
  return r.ok ? r.request.plan : null;
}

export interface ValidateReplaceOptions {
  /** 這個場地現有的方案（場地管理頁讀到的，可以含要改的這個）：改完會和另一個同名同品項的方案期間重疊就先擋 */
  existing?: readonly Pick<StallFeePlan, 'id' | 'planLabel' | 'goodsScope' | 'validFrom' | 'validUntil'>[];
  now?: Date;
}

/**
 * @param original 打開表單時讀到的方案（送出的版本號用它的；畫面不要傳背景重新整理後的新資料）
 */
export function validateReplaceFeePlan(
  original: StallFeePlan,
  form: NewFeePlanForm,
  choice: ReplaceChoice,
  opts: ValidateReplaceOptions = {},
): ReplaceFeePlanValidation {
  const now = opts.now ?? new Date();
  const today = taipeiToday(now);
  // 方案內容：新增的重複檢查不適用（「還沒結束的同名方案」一定包含原本這一個），下面改看新期間會不會重疊
  const base = validateNewFeePlan(original.venueId, form, { now });
  const fields: ReplaceFeePlanErrors['fields'] = base.ok ? {} : { ...base.errors.fields };
  const components = base.ok ? {} : base.errors.components;

  const ended = isPeriodEnded(original, now);
  let effectiveFrom: string | null = null;
  if (ended) {
    fields.mode = '這個方案已經結束，不能再修改；現在的收費請修改現行的方案，或新增方案。';
  } else if (!choice.mode) {
    fields.mode = '請選要怎麼改：價錢或條件改了，還是原本就填錯了。';
  } else if (choice.mode === 'change') {
    const p = parseDateInput(choice.effectiveFrom, today);
    if (!p.ok) fields.effectiveFrom = p.error;
    else if (!p.value) fields.effectiveFrom = '請填新價錢從哪一天開始（例：2027/1/1）。';
    else if (original.validFrom !== null && p.value <= original.validFrom) {
      fields.effectiveFrom = `要晚於原本方案的開始日（${formatDate(original.validFrom)}）；原本就填錯了，請選「原本就填錯了」。`;
    } else if (p.value > addDays(today, 365)) {
      fields.effectiveFrom = '最晚只能是一年內。';
    } else if (original.validUntil !== null && p.value >= original.validUntil) {
      fields.effectiveFrom = `要在這個方案結束（${formatDate(addDays(original.validUntil, -1))}）之前。`;
    } else {
      effectiveFrom = p.value;
    }
  }

  // 新方案的期間：改價＝[生效日, 原本的結束日)；更正＝原本的期間
  const period: Period | null =
    ended || !choice.mode
      ? null
      : choice.mode === 'correct'
        ? { from: original.validFrom, until: original.validUntil }
        : effectiveFrom
          ? { from: effectiveFrom, until: original.validUntil }
          : null;
  const label = form.planLabel.trim();
  if (period && label && !fields.planLabel) {
    const clash = (opts.existing ?? []).some(
      (p) =>
        p.id !== original.id &&
        p.planLabel.trim() === label &&
        p.goodsScope === form.goodsScope &&
        periodsOverlap(period, { from: p.validFrom, until: p.validUntil }),
    );
    if (clash) {
      fields.planLabel = `這個場地已經有另一個「${label}」（${GOODS_SCOPE_LABEL[form.goodsScope]}）的方案，期間會重疊。請換一個方案名稱，或改那一個方案。`;
    }
  }

  if (base.ok && !ended && choice.mode) {
    const before = originalPayload(original, now);
    if (before && JSON.stringify(before) === JSON.stringify(base.request.plan)) {
      fields.content = '內容跟原本一樣。價錢沒變的話，請回場地管理頁用「確認資料仍正確」。';
    }
  }

  if (!base.ok || !choice.mode || Object.keys(fields).length > 0) {
    return { ok: false, errors: { fields, components } };
  }
  return {
    ok: true,
    request: {
      planId: original.id,
      version: original.version,
      mode: choice.mode,
      // 只有改價會解析日期欄；更正時一定是 null（藏起來的日期欄不會被送出）
      effectiveFrom,
      plan: base.request.plan,
      method: base.request.method,
      evidenceUrl: base.request.evidenceUrl,
    },
  };
}

/**
 * 改價生效日的快速選項：今天、下個月 1 日（管理室多半從月初開始調價）。
 * 只列這個方案能用的日期（晚於開始日、在結束之前）：今天才新增的方案按「今天」只會得到錯誤訊息，乾脆不給按。
 */
export function effectiveDateShortcuts(
  plan: Pick<StallFeePlan, 'validFrom' | 'validUntil'>,
  now: Date = new Date(),
): { label: string; value: string }[] {
  const today = taipeiToday(now);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return [
    { label: '今天', value: today },
    { label: '下個月 1 日', value: nextMonth },
  ].filter(
    (s) => (plan.validFrom === null || s.value > plan.validFrom) && (plan.validUntil === null || s.value < plan.validUntil),
  );
}

/** admin_replace_fee_plan 的回傳（顯示「已修改」用） */
export interface ReplacedFeePlan extends Omit<AddedFeePlan, 'validFrom'> {
  /** 'YYYY-MM-DD'；更正匯入的舊資料時可能沒有開始日（null） */
  validFrom: string | null;
  /** 'YYYY-MM-DD'（不含）；null＝沒有結束日 */
  validUntil: string | null;
  mode: ReplaceMode;
  /** 被取代的方案 */
  replacedId: string;
  /** 原本的方案到哪天為止（不含）；更正是 null */
  replacedUntil: string | null;
}

export class ReplacedFeePlanFormatError extends Error {
  constructor() {
    super('修改攤位費的回傳格式不對');
    this.name = 'ReplacedFeePlanFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** null → null；'YYYY-MM-DD' → 字串；其他 → undefined（格式錯） */
const optDate = (v: unknown): string | null | undefined =>
  v === null ? null : typeof v === 'string' && DATE_RE.test(v) ? v : undefined;

export function parseReplacedFeePlan(raw: unknown): ReplacedFeePlan {
  if (!raw || typeof raw !== 'object') throw new ReplacedFeePlanFormatError();
  const r = raw as Record<string, unknown>;
  const validFrom = optDate(r.valid_from);
  const validUntil = optDate(r.valid_until);
  const replacedUntil = optDate(r.replaced_until);
  if (
    validFrom === undefined ||
    validUntil === undefined ||
    replacedUntil === undefined ||
    (r.mode !== 'change' && r.mode !== 'correct') ||
    typeof r.replaced_id !== 'string' ||
    !UUID_RE.test(r.replaced_id) ||
    // 改價一定有原本方案的結束日與新方案的開始日；更正沒有原本方案的結束日
    (r.mode === 'change' ? replacedUntil === null || validFrom === null : replacedUntil !== null)
  ) {
    throw new ReplacedFeePlanFormatError();
  }
  let base: AddedFeePlan;
  try {
    // 其他欄位與新增攤位費的回傳相同；新增一定有開始日，這裡已經檢查過，借一個日期給它檢查其餘欄位
    base = parseAddedFeePlan({ ...r, valid_from: validFrom ?? '2000-01-01' });
  } catch {
    throw new ReplacedFeePlanFormatError();
  }
  return { ...base, validFrom, validUntil, mode: r.mode, replacedId: r.replaced_id, replacedUntil };
}

/** 成功畫面的說明：原本的方案怎麼了、新內容適用到哪天、攤販會看到什麼 */
export function replaceOutcomeLines(r: ReplacedFeePlan, now: Date = new Date()): string[] {
  const period = formatDateRange(r.validFrom, r.validUntil) ?? '沒有限定期間';
  if (r.mode === 'change' && r.replacedUntil && r.validFrom) {
    const lines = [
      `原本的價錢到 ${formatDate(addDays(r.replacedUntil, -1))} 為止，留著當紀錄。`,
      `新的價錢：${period}。`,
    ];
    if (r.validFrom > taipeiToday(now)) {
      lines.push(`在那之前場地頁還是原本的價錢，並先預告「自 ${formatDate(r.validFrom)} 起調整」。`);
    }
    return lines;
  }
  return ['原本填錯的內容已經換掉，場地頁不會再出現（修改紀錄裡查得到）。', `適用期間不變：${period}。`];
}
