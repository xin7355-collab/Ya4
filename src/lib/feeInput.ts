/**
 * App「新增攤位費」表單：金額、百分比、尺寸的輸入解析，檢查規則、預覽、送出內容與回傳解析（純函式）。
 *
 * 規則與伺服器 public.admin_add_fee_plan（migration 20261203000004）相同，先在手機上擋下，讓創辦人當場
 * 看到哪一欄要改；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 數字寬鬆輸入、嚴格送出：iPhone 中文鍵盤常打出全形數字，從公告複製來的常帶「NT$」「,」「元」「%」；
 *   這裡全部轉成數字再送。金額只收整數（新台幣元）、尺寸最多小數 1 位，不偷偷四捨五入，讓人自己確認。
 * - 百分比只給「營業額抽成」：其他項目一律是金額＋計費單位（管理室講的都是「一個月多少」「一天多少」）；
 *   選了抽成就只有百分比欄位，不會存出「抽成 NT$5」這種看不懂的資料。換項目時跨過金額／百分比就清空數字，
 *   避免剛打的 3000 元變成 3000%。
 * - 「每度電」「每盞燈」只給電費（「水費 NT$5／度電」是錯的）；換項目後不適用的單位會清掉、要重選。
 * - 押金預設「可退還」、單位預設「一次性」；其他項目沒有「可退還」選項、一律送 false
 *   （藏起來的選項不會被偷偷送出，同公告網址）。
 * - 最高金額可以不填＝固定金額；和最低一樣也存成固定金額（DB 契約：上限 null＝固定值，ADV-04）。
 * - 有沒有電、水三選一：有／沒有／不知道；預設「不知道」（送 null）——不知道不能當成沒有。
 * - 攤位寬、深用公尺（資料庫 numeric(4,1)）；打成公分（180）會被擋下並提醒。
 * - 同一場地已有同名、同品項範圍、還沒結束的方案：手機上先擋（伺服器也會擋，PT409）。
 * - 可信度、確認時間、來源、有效期間不在表單裡：由伺服器決定（有效期間從今天開始）。
 */
import { charCount, evidenceUrlError, type ConfirmMethod } from '@/lib/adminVenue';
import { isPeriodEnded } from '@/lib/adminVenueList';
import {
  FEE_COMPONENT_LABEL,
  GOODS_SCOPE_LABEL,
  formatComponentAmount,
  formatTwdRange,
  utilityDisplay,
  type UtilityDisplay,
} from '@/lib/fee';
import { toHalfWidth } from '@/lib/halfWidth';
import type {
  FeeComponentKind,
  FeeUnit,
  GoodsScope,
  StallFeeComponent,
  StallFeePlan,
  VerificationLevel,
} from '@/types/domain';

/** 有沒有電、水：有／沒有／不知道 */
export type TriState = 'yes' | 'no' | 'unknown';

export interface FeeComponentDraft {
  /** 畫面列表用的本機識別（不送出）；由 emptyNewFeePlanForm／addComponentDraft 產生，同一張表單內不重複 */
  key: string;
  component: FeeComponentKind | null;
  /** 使用者打的字（送出前才解析）；營業額抽成時是百分比 */
  min: string;
  /** 有範圍才填；空白＝固定金額 */
  max: string;
  unit: FeeUnit | null;
  /** 只有押金看得到、送得出去 */
  refundable: boolean;
  note: string;
}

export interface NewFeePlanForm {
  planLabel: string;
  goodsScope: GoodsScope;
  /** 公尺（使用者打的字） */
  stallWidth: string;
  stallDepth: string;
  sizeNote: string;
  power: TriState;
  water: TriState;
  restrictions: string;
  note: string;
  components: FeeComponentDraft[];
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

/** 與 admin_add_fee_plan 相同的上限 */
export const FEE_PLAN_LIMITS = {
  planLabel: 60,
  sizeNote: 100,
  restrictions: 500,
  note: 500,
  componentNote: 100,
  components: 12,
  amount: 10_000_000,
  sizeMin: 0.1,
  sizeMax: 99.9,
} as const;

/** 費用項目的選項順序（常見的在前） */
export const FEE_COMPONENT_ORDER: readonly FeeComponentKind[] = [
  'rent',
  'management',
  'cleaning',
  'electricity',
  'water',
  'association_dues',
  'application',
  'lottery',
  'deposit',
  'commission',
];

export const GOODS_SCOPE_ORDER: readonly GoodsScope[] = ['any', 'food', 'non_food', 'drink', 'other'];

export const TRI_STATE_LABEL: Readonly<Record<TriState, string>> = { yes: '有', no: '沒有', unknown: '不知道' };
export const TRI_STATE_ORDER: readonly TriState[] = ['yes', 'no', 'unknown'];

/** 一般項目可選的計費單位（常見的在前） */
const COMMON_UNITS: readonly FeeUnit[] = [
  'per_month',
  'per_operating_day',
  'per_event',
  'per_week',
  'per_quarter',
  'per_year',
  'per_calendar_day',
  'one_time',
];
const ELECTRICITY_UNITS: readonly FeeUnit[] = ['per_kwh', 'per_lamp', ...COMMON_UNITS];

/** 這個項目能選的計費單位；營業額抽成沒有單位（用百分比） */
export function unitOptionsFor(kind: FeeComponentKind | null): readonly FeeUnit[] {
  if (kind === 'commission') return [];
  return kind === 'electricity' ? ELECTRICITY_UNITS : COMMON_UNITS;
}

/** 營業額抽成用百分比，其他項目用金額 */
export function isPercentKind(kind: FeeComponentKind | null): boolean {
  return kind === 'commission';
}

export function triStateToValue(s: TriState): boolean | null {
  return s === 'yes' ? true : s === 'no' ? false : null;
}

function emptyComponentDraft(key: string): FeeComponentDraft {
  return { key, component: null, min: '', max: '', unit: null, refundable: false, note: '' };
}

export function emptyNewFeePlanForm(): NewFeePlanForm {
  return {
    planLabel: '',
    goodsScope: 'any',
    stallWidth: '',
    stallDepth: '',
    sizeNote: '',
    power: 'unknown',
    water: 'unknown',
    restrictions: '',
    note: '',
    components: [emptyComponentDraft('c1')],
    method: null,
    evidenceUrl: '',
  };
}

/** 再加一列空白費用項目（最多 12 項，滿了回傳原內容）；key 取目前最大的編號＋1，刪過的編號不會重用 */
export function addComponentDraft(list: readonly FeeComponentDraft[]): FeeComponentDraft[] {
  if (list.length >= FEE_PLAN_LIMITS.components) return [...list];
  const used = list.map((d) => Number(/^c(\d+)$/.exec(d.key)?.[1] ?? 0));
  return [...list, emptyComponentDraft(`c${Math.max(0, ...used) + 1}`)];
}

/** 刪掉一列（至少留一列：費用項目必填，刪光了畫面上就沒有地方填） */
export function removeComponentDraft(list: readonly FeeComponentDraft[], key: string): FeeComponentDraft[] {
  if (list.length <= 1) return [...list];
  return list.filter((d) => d.key !== key);
}

export type FeeComponentPatch = Partial<Omit<FeeComponentDraft, 'key'>>;

/** 改一列；換項目時一併整理數字、單位與「可退還」（規則見檔頭） */
export function updateComponentDraft(
  list: readonly FeeComponentDraft[],
  key: string,
  patch: FeeComponentPatch,
): FeeComponentDraft[] {
  return list.map((d) => (d.key === key ? applyComponentPatch(d, patch) : d));
}

function applyComponentPatch(d: FeeComponentDraft, patch: FeeComponentPatch): FeeComponentDraft {
  const next: FeeComponentDraft = { ...d, ...patch };
  if (patch.component === undefined || patch.component === d.component) return next;
  const kind = patch.component;
  if (isPercentKind(kind) !== isPercentKind(d.component)) {
    next.min = '';
    next.max = '';
  }
  if (next.unit !== null && !unitOptionsFor(kind).includes(next.unit)) next.unit = null;
  if (kind === 'deposit' && next.unit === null) next.unit = 'one_time';
  next.refundable = kind === 'deposit';
  return next;
}

export type NumberParse = { ok: true; value: number | null } | { ok: false; error: string };

const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

/** 小數位數（不算尾巴的 0：7.50 算 1 位） */
function decimalPlaces(s: string): number {
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.slice(dot + 1).replace(/0+$/, '').length;
}

/**
 * 金額（新台幣元，整數）。空白＝沒有填（null）。
 * 接受：3000、3,000、３０００、NT$3,000、$3000、3000元、3000.0；不接受小數、負數、超過 10,000,000。
 */
export function parseAmountInput(raw: string): NumberParse {
  const s = toHalfWidth(raw)
    .trim()
    .replace(/^(?:NT\$|NT|\$)/i, '')
    .replace(/元$/, '')
    .replace(/[,\s]/g, '');
  if (!s) return raw.trim() ? { ok: false, error: '看不懂，請只填數字（例：3000）' } : { ok: true, value: null };
  if (!DECIMAL_RE.test(s)) return { ok: false, error: '看不懂，請只填數字（例：3000）' };
  const n = Number(s);
  if (!Number.isInteger(n)) return { ok: false, error: '金額要是整數（元），不用小數' };
  if (n > FEE_PLAN_LIMITS.amount) return { ok: false, error: '金額最多 10,000,000 元' };
  return { ok: true, value: n };
}

/** 百分比（0–100，最多小數 2 位）。空白＝沒有填。接受：5、5%、５％、7.5、12.25 */
export function parsePercentInput(raw: string): NumberParse {
  const s = toHalfWidth(raw).trim().replace(/%$/, '').replace(/\s/g, '');
  if (!s) return raw.trim() ? { ok: false, error: '看不懂，請填數字（例：5 或 7.5）' } : { ok: true, value: null };
  if (!DECIMAL_RE.test(s)) return { ok: false, error: '看不懂，請填數字（例：5 或 7.5）' };
  if (decimalPlaces(s) > 2) return { ok: false, error: '百分比最多到小數 2 位' };
  const n = Number(s);
  if (n > 100) return { ok: false, error: '百分比要在 0–100 之間' };
  return { ok: true, value: n };
}

/** 攤位寬或深（公尺，0.1–99.9，最多小數 1 位）。空白＝沒有填。接受：2、2.5、２．５、1.8m、1.8公尺 */
export function parseSizeInput(raw: string): NumberParse {
  const text = toHalfWidth(raw).trim();
  if (/(?:公分|cm)$/i.test(text)) return { ok: false, error: '請用公尺填（例：1.8，不是 180 公分）' };
  const s = text.replace(/(?:公尺|m)$/i, '').trim();
  if (!s) return text ? { ok: false, error: '看不懂，請填公尺數（例：2.5）' } : { ok: true, value: null };
  if (!DECIMAL_RE.test(s)) return { ok: false, error: '看不懂，請填公尺數（例：2.5）' };
  if (decimalPlaces(s) > 1) return { ok: false, error: '最多到小數 1 位（例：1.8）' };
  const n = Number(s);
  if (n > FEE_PLAN_LIMITS.sizeMax) return { ok: false, error: '請用公尺填（例：1.8，不是 180 公分）' };
  if (n < FEE_PLAN_LIMITS.sizeMin) return { ok: false, error: '至少 0.1 公尺' };
  return { ok: true, value: n };
}

export type NewFeePlanField =
  | 'planLabel'
  | 'stallWidth'
  | 'stallDepth'
  | 'sizeNote'
  | 'restrictions'
  | 'note'
  | 'components'
  | 'method'
  | 'evidenceUrl';
export type FeeComponentField = 'component' | 'min' | 'max' | 'unit' | 'note';
export type FeeComponentErrors = Partial<Record<FeeComponentField, string>>;

export interface NewFeePlanErrors {
  fields: Partial<Record<NewFeePlanField, string>>;
  /** 依費用項目的 key；沒有錯的項目不會出現 */
  components: Record<string, FeeComponentErrors>;
}

/** 送到 admin_add_fee_plan 的一個費用項目（資料庫格式） */
export interface FeeComponentPayload {
  component: FeeComponentKind;
  amount_min: number | null;
  amount_max: number | null;
  pct_min: number | null;
  pct_max: number | null;
  unit: FeeUnit | null;
  refundable: boolean;
  note: string | null;
}

export interface AddFeePlanRequest {
  venueId: string;
  plan: {
    plan_label: string;
    goods_scope: GoodsScope;
    stall_width_m: number | null;
    stall_depth_m: number | null;
    size_note: string | null;
    power_available: boolean | null;
    water_available: boolean | null;
    restrictions: string | null;
    note: string | null;
    components: FeeComponentPayload[];
  };
  method: ConfirmMethod;
  evidenceUrl: string | null;
}

export type NewFeePlanValidation =
  | { ok: true; request: AddFeePlanRequest }
  | { ok: false; errors: NewFeePlanErrors };

export function countFeePlanErrors(e: NewFeePlanErrors): number {
  let n = Object.keys(e.fields).length;
  for (const c of Object.values(e.components)) n += Object.keys(c).length;
  return n;
}

/** 上限空白或等於下限＝固定值（存 null）；其他照填 */
export const upperOrNull = (min: number, max: number | null): number | null => (max === null || max === min ? null : max);

function validateComponent(
  d: FeeComponentDraft,
): { ok: true; payload: FeeComponentPayload } | { ok: false; errors: FeeComponentErrors } {
  // 還沒選項目時畫面上只有項目選單（金額、單位選了項目才出現）：只報這一個錯，
  // 「還有 N 個地方要修改」才會和畫面上的紅字數量一致
  if (!d.component) return { ok: false, errors: { component: '請選費用項目' } };
  const errors: FeeComponentErrors = {};
  const pct = isPercentKind(d.component);
  const parse = pct ? parsePercentInput : parseAmountInput;
  const min = parse(d.min);
  const max = parse(d.max);
  if (!min.ok) errors.min = min.error;
  else if (min.value === null) errors.min = pct ? '請填百分比' : '請填金額';
  if (!max.ok) errors.max = max.error;
  else if (min.ok && min.value !== null && max.value !== null && max.value < min.value) {
    errors.max = '最高不能小於最低';
  }
  if (!pct) {
    if (!d.unit) errors.unit = '請選計費單位';
    else if (!unitOptionsFor(d.component).includes(d.unit)) errors.unit = '這個項目不能用這個單位，請重選';
  }
  const note = d.note.trim();
  if (charCount(note) > FEE_PLAN_LIMITS.componentNote) errors.note = `備註最多 ${FEE_PLAN_LIMITS.componentNote} 個字`;

  if (Object.keys(errors).length > 0 || !min.ok || min.value === null || !max.ok) {
    return { ok: false, errors };
  }
  const upper = upperOrNull(min.value, max.value);
  return {
    ok: true,
    payload: {
      component: d.component,
      amount_min: pct ? null : min.value,
      amount_max: pct ? null : upper,
      pct_min: pct ? min.value : null,
      pct_max: pct ? upper : null,
      unit: pct ? null : d.unit,
      refundable: d.component === 'deposit' ? d.refundable : false,
      note: note || null,
    },
  };
}

export interface ValidateFeePlanOptions {
  /** 這個場地現有的方案（場地管理頁讀到的）：同名、同品項範圍、還沒結束的先在手機上擋 */
  existing?: readonly Pick<StallFeePlan, 'planLabel' | 'goodsScope' | 'validUntil'>[];
  /** 判斷「今天」用的時間：畫面傳共用時鐘（useClock），送出時傳 new Date()；不在這裡預設，見 src/lib/clock.ts */
  now: Date;
}

export function validateNewFeePlan(
  venueId: string,
  form: NewFeePlanForm,
  opts: ValidateFeePlanOptions,
): NewFeePlanValidation {
  const fields: NewFeePlanErrors['fields'] = {};
  const componentErrors: NewFeePlanErrors['components'] = {};

  const label = form.planLabel.trim();
  if (!label) fields.planLabel = '請填方案名稱（例：一般攤位、固定攤）。';
  else if (charCount(label) > FEE_PLAN_LIMITS.planLabel) fields.planLabel = `方案名稱最多 ${FEE_PLAN_LIMITS.planLabel} 個字。`;
  else {
    const now = opts.now;
    const dup = (opts.existing ?? []).some(
      (p) => p.planLabel.trim() === label && p.goodsScope === form.goodsScope && !isPeriodEnded(p, now),
    );
    if (dup) {
      fields.planLabel = `這個場地已經有「${label}」（${GOODS_SCOPE_LABEL[form.goodsScope]}）的現行方案。另一種方案請換個名稱；價錢改了請回場地管理頁，按那個方案的「修改這個方案」。`;
    }
  }

  const width = parseSizeInput(form.stallWidth);
  const depth = parseSizeInput(form.stallDepth);
  if (!width.ok) fields.stallWidth = width.error;
  if (!depth.ok) fields.stallDepth = depth.error;
  if (width.ok && depth.ok && (width.value === null) !== (depth.value === null)) {
    // 錯誤標在空的那一格
    fields[width.value === null ? 'stallWidth' : 'stallDepth'] = '寬、深要一起填（只知道一邊就寫在尺寸說明）';
  }

  const sizeNote = form.sizeNote.trim();
  const restrictions = form.restrictions.trim();
  const note = form.note.trim();
  if (charCount(sizeNote) > FEE_PLAN_LIMITS.sizeNote) fields.sizeNote = `尺寸說明最多 ${FEE_PLAN_LIMITS.sizeNote} 個字。`;
  if (charCount(restrictions) > FEE_PLAN_LIMITS.restrictions) {
    fields.restrictions = `限制最多 ${FEE_PLAN_LIMITS.restrictions} 個字。`;
  }
  if (charCount(note) > FEE_PLAN_LIMITS.note) fields.note = `備註最多 ${FEE_PLAN_LIMITS.note} 個字。`;

  const payloads: FeeComponentPayload[] = [];
  if (form.components.length === 0) fields.components = '請至少填一個費用項目（例：攤位租金）。';
  else if (form.components.length > FEE_PLAN_LIMITS.components) {
    fields.components = `費用項目最多 ${FEE_PLAN_LIMITS.components} 項。`;
  }
  for (const d of form.components) {
    const r = validateComponent(d);
    if (r.ok) payloads.push(r.payload);
    else componentErrors[d.key] = r.errors;
  }

  if (!form.method) fields.method = '請選這筆資料是怎麼確認的。';
  else if (form.method === 'official_notice') {
    const urlError = evidenceUrlError(form.evidenceUrl);
    if (urlError) fields.evidenceUrl = urlError;
  }

  if (
    Object.keys(fields).length > 0 ||
    Object.keys(componentErrors).length > 0 ||
    !form.method ||
    !width.ok ||
    !depth.ok
  ) {
    return { ok: false, errors: { fields, components: componentErrors } };
  }
  return {
    ok: true,
    request: {
      venueId,
      plan: {
        plan_label: label,
        goods_scope: form.goodsScope,
        stall_width_m: width.value,
        stall_depth_m: depth.value,
        size_note: sizeNote || null,
        power_available: triStateToValue(form.power),
        water_available: triStateToValue(form.water),
        restrictions: restrictions || null,
        note: note || null,
        components: payloads,
      },
      method: form.method,
      // 只有官方公告送網址：切換確認方式後藏起來的欄位不會被偷偷送出
      evidenceUrl: form.method === 'official_notice' ? form.evidenceUrl.trim() : null,
    },
  };
}

export interface FeeComponentPreview {
  key: string;
  label: string;
  /** 「NT$3,000／月」「營業額 5–8%」；看不懂或還沒填好是 null */
  amount: string | null;
  /** 可退還・備註 */
  extra: string | null;
}

export interface FeePlanDraftPreview {
  title: string | null;
  /** 品項範圍・尺寸・尺寸說明 */
  meta: string;
  utilities: readonly [UtilityDisplay, UtilityDisplay];
  restrictions: string | null;
  components: FeeComponentPreview[];
  note: string | null;
}

function componentPreview(d: FeeComponentDraft): FeeComponentPreview {
  const pct = isPercentKind(d.component);
  const parse = pct ? parsePercentInput : parseAmountInput;
  const min = parse(d.min);
  const max = parse(d.max);
  let amount: string | null = null;
  if (min.ok && min.value !== null && max.ok && (max.value === null || max.value >= min.value)) {
    // 預覽與詳情頁同一套格式；上限空白＝固定金額（與 mapFeeComponent 的 ADV-04 轉換相同）
    const upper = max.value ?? min.value;
    if (pct) {
      amount = formatComponentAmount(previewComponent(d, { pctMin: min.value, pctMax: upper }));
    } else if (d.unit && unitOptionsFor(d.component).includes(d.unit)) {
      amount = formatComponentAmount(previewComponent(d, { amountMin: min.value, amountMax: upper, unit: d.unit }));
    } else {
      amount = `${formatTwdRange(min.value, upper)}（還沒選單位）`;
    }
  }
  const note = d.note.trim();
  const extra = [d.component === 'deposit' && d.refundable ? '可退還' : null, note || null].filter(Boolean).join('・');
  return {
    key: d.key,
    label: d.component ? FEE_COMPONENT_LABEL[d.component] : '（還沒選項目）',
    amount,
    extra: extra || null,
  };
}

function previewComponent(d: FeeComponentDraft, v: Partial<StallFeeComponent>): StallFeeComponent {
  return {
    id: d.key,
    component: d.component ?? 'rent',
    amountMin: null,
    amountMax: null,
    pctMin: null,
    pctMax: null,
    unit: 'per_month',
    refundable: false,
    note: null,
    ...v,
  };
}

/**
 * 表單目前內容的白話預覽：看得懂的部分照詳情頁的寫法顯示，讓創辦人送出前看到實際會存的樣子
 * （例：最高金額空白會顯示成固定金額、單位選錯一眼看得出來）。
 */
export function feePlanDraftPreview(form: NewFeePlanForm): FeePlanDraftPreview {
  const width = parseSizeInput(form.stallWidth);
  const depth = parseSizeInput(form.stallDepth);
  const size =
    width.ok && depth.ok && width.value !== null && depth.value !== null ? `${width.value}×${depth.value} 公尺` : null;
  const label = form.planLabel.trim();
  return {
    title: label || null,
    meta: [GOODS_SCOPE_LABEL[form.goodsScope], size, form.sizeNote.trim() || null].filter(Boolean).join('・'),
    utilities: [
      utilityDisplay('power', triStateToValue(form.power)),
      utilityDisplay('water', triStateToValue(form.water)),
    ],
    restrictions: form.restrictions.trim() || null,
    components: form.components.map(componentPreview),
    note: form.note.trim() || null,
  };
}

/** admin_add_fee_plan 的回傳（顯示「已新增」用） */
export interface AddedFeePlan {
  id: string;
  venueId: string;
  planLabel: string;
  goodsScope: GoodsScope;
  stallWidthM: number | null;
  stallDepthM: number | null;
  sizeNote: string | null;
  powerAvailable: boolean | null;
  waterAvailable: boolean | null;
  restrictions: string | null;
  note: string | null;
  /** 'YYYY-MM-DD'（伺服器的台灣今天） */
  validFrom: string;
  verificationLevel: VerificationLevel;
  verifiedAt: string;
  components: StallFeeComponent[];
}

export class AddedFeePlanFormatError extends Error {
  constructor() {
    super('新增攤位費的回傳格式不對');
    this.name = 'AddedFeePlanFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Record 而不是陣列：資料庫新增種類時，TypeScript 會要求這裡一起補上
const GOODS_SCOPE_SET: Readonly<Record<GoodsScope, true>> = { any: true, food: true, non_food: true, drink: true, other: true };
const COMPONENT_SET: Readonly<Record<FeeComponentKind, true>> = {
  rent: true,
  management: true,
  cleaning: true,
  electricity: true,
  water: true,
  association_dues: true,
  application: true,
  lottery: true,
  deposit: true,
  commission: true,
};
const UNIT_SET: Readonly<Record<FeeUnit, true>> = {
  per_operating_day: true,
  per_calendar_day: true,
  per_week: true,
  per_month: true,
  per_quarter: true,
  per_year: true,
  per_event: true,
  per_kwh: true,
  per_lamp: true,
  one_time: true,
};
const LEVEL_SET: Readonly<Record<VerificationLevel, true>> = {
  official_confirmed: true,
  staff_verified: true,
  community_reported: true,
  unverified: true,
};
const isKey = <T extends string>(set: Readonly<Record<T, true>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);

/** null → null；有限數字 → 數字；其他 → undefined（格式錯） */
const optNum = (v: unknown): number | null | undefined =>
  v === null ? null : typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const optStr = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined);
const optBool = (v: unknown): boolean | null | undefined => (v === null ? null : typeof v === 'boolean' ? v : undefined);

function parseAddedComponent(raw: unknown): StallFeeComponent {
  if (!raw || typeof raw !== 'object') throw new AddedFeePlanFormatError();
  const r = raw as Record<string, unknown>;
  const amountMin = optNum(r.amount_min);
  const amountMax = optNum(r.amount_max);
  const pctMin = optNum(r.pct_min);
  const pctMax = optNum(r.pct_max);
  const unit = r.unit === null ? null : isKey(UNIT_SET, r.unit) ? r.unit : undefined;
  const note = optStr(r.note);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    !isKey(COMPONENT_SET, r.component) ||
    amountMin === undefined ||
    amountMax === undefined ||
    pctMin === undefined ||
    pctMax === undefined ||
    unit === undefined ||
    typeof r.refundable !== 'boolean' ||
    note === undefined ||
    // 金額與百分比擇一；金額一定有單位（與資料表 CHECK 相同）
    (amountMin === null) === (pctMin === null) ||
    (amountMin !== null && unit === null)
  ) {
    throw new AddedFeePlanFormatError();
  }
  return {
    id: r.id,
    component: r.component,
    amountMin,
    // 上限 null＝固定值（= 下限），與 mapFeeComponent 相同（ADV-04），否則固定金額會顯示成「起」
    amountMax: amountMax ?? amountMin,
    pctMin,
    pctMax: pctMax ?? pctMin,
    // 百分比的單位是 null；顯示時不看單位（同 mapFeeComponent）
    unit: unit ?? 'per_month',
    refundable: r.refundable,
    note,
  };
}

export function parseAddedFeePlan(raw: unknown): AddedFeePlan {
  if (!raw || typeof raw !== 'object') throw new AddedFeePlanFormatError();
  const r = raw as Record<string, unknown>;
  const stallWidthM = optNum(r.stall_width_m);
  const stallDepthM = optNum(r.stall_depth_m);
  const sizeNote = optStr(r.size_note);
  const powerAvailable = optBool(r.power_available);
  const waterAvailable = optBool(r.water_available);
  const restrictions = optStr(r.restrictions);
  const note = optStr(r.note);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    typeof r.venue_id !== 'string' ||
    typeof r.plan_label !== 'string' ||
    !isKey(GOODS_SCOPE_SET, r.goods_scope) ||
    stallWidthM === undefined ||
    stallDepthM === undefined ||
    sizeNote === undefined ||
    powerAvailable === undefined ||
    waterAvailable === undefined ||
    restrictions === undefined ||
    note === undefined ||
    typeof r.valid_from !== 'string' ||
    !DATE_RE.test(r.valid_from) ||
    !isKey(LEVEL_SET, r.verification_level) ||
    typeof r.verified_at !== 'string' ||
    !Array.isArray(r.components) ||
    r.components.length === 0
  ) {
    throw new AddedFeePlanFormatError();
  }
  return {
    id: r.id,
    venueId: r.venue_id,
    planLabel: r.plan_label,
    goodsScope: r.goods_scope,
    stallWidthM,
    stallDepthM,
    sizeNote,
    powerAvailable,
    waterAvailable,
    restrictions,
    note,
    validFrom: r.valid_from,
    verificationLevel: r.verification_level,
    verifiedAt: r.verified_at,
    components: r.components.map(parseAddedComponent),
  };
}
