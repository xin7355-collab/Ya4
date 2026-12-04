/**
 * CSV 匯入攤位費（純函式）：標題對應、一列一個費用項目 → 合成方案、檢查、送出內容、預覽與摘要。
 *
 * 檔案格式＝CSV 匯出檔的前 18 欄：一個費用項目一列，方案的欄位（品項、尺寸、有電有水、限制、方案備註）
 * 每一列重複（匯出檔就是這樣）；手打的檔案只寫在方案的其中一列也可以，寫了好幾列就要一樣。
 *
 * 合成方案：同一個方案名稱＋同一個場地的列是同一個方案。
 * - 場地：有代碼用代碼；沒有代碼用場地名稱，行政區只寫在其中一列也可以（寫了好幾個行政區就依行政區分開，
 *   這時沒寫行政區的列分不出來 → 整組擋下）。有代碼的列和沒有代碼的列名稱一樣（可能是同一個場地）→ 兩邊都擋下。
 * - 適用期間（匯出檔才有）：同一個方案名稱可能有已結束的舊價格和現行的價格 → 依適用起日、迄日、狀態分開
 *   （舊的擋下、現行的匯入；空白的列分不出來 → 整組擋下）。
 * - 品項：只寫了一種（其他列空白）＝一個方案；寫了兩種以上 → 依品項分成幾個方案，
 *   這時品項空白的列分不出來屬於哪一個 → 整組擋下（不猜）。
 * - 沒寫場地或方案名稱、接在一個方案後面的列（試算表的合併儲存格存成 CSV 就是這樣）→ 那個方案整個擋下，
 *   請他每一列都寫（不自動往下填：猜錯會把費用加到別的方案）。
 * - 一個方案有一列有問題，整個方案都不匯入：只匯入一部分費用項目，場地頁的總額會是錯的，
 *   而且之後再匯入另一半會因為「已經有同名的現行方案」被擋下。
 *
 * 規則和 App 的「新增攤位費」表單相同（feeInput.ts），伺服器用同一支 private.normalize_fee_plan 再檢查一次：
 * 營業額抽成用百分比、其他項目用金額＋計費單位；每度電、每盞燈只給電費；押金沒寫退還＝可退還、沒寫單位＝一次性
 * （表單的預設，預覽看得到）。匯出檔「單位」欄的寫法（元／每月、%（營業額））都讀得回來。
 */
import { charCount } from '@/lib/adminVenue';
import { csvParseProblemMessage, parseCsv, toCsvText, type CsvAbout, type CsvRecord } from '@/lib/csvParse';
import { FEE_COMPONENT_LABEL, FEE_UNIT_LABEL, GOODS_SCOPE_LABEL, formatComponentAmount, formatPctRange } from '@/lib/fee';
import {
  FEE_COMPONENT_ORDER,
  FEE_PLAN_LIMITS,
  GOODS_SCOPE_ORDER,
  isPercentKind,
  parseAmountInput,
  parsePercentInput,
  parseSizeInput,
  unitOptionsFor,
  upperOrNull,
  type FeeComponentPayload,
} from '@/lib/feeInput';
import { toHalfWidth } from '@/lib/halfWidth';
import {
  EXTRA_CELLS_MESSAGE,
  IMPORT_MAX_ROWS,
  IMPORT_PREVIEW_ROWS,
  PERIOD_COLUMNS,
  VENUE_REF_COLUMNS,
  cellOf,
  checkVenueRef,
  fmtCount,
  hasBadControl,
  hasExtraCells,
  hasLineBreakOrControl,
  mapHeader,
  periodErrors,
  type HeaderMap,
  type ImportColumn,
  type ImportIssue,
  type ImportPlanSummary,
  type ImportPreviewRow,
  type PeriodField,
  type VenueRefCheck,
  type VenueRefField,
  type VenueRefPayload,
} from '@/lib/importCsvShared';
import { normalizeZh } from '@/lib/normalizeZh';
import type { FeeComponentKind, FeeUnit, GoodsScope, StallFeeComponent } from '@/types/domain';

export type FeeImportField =
  | VenueRefField
  | 'planLabel'
  | 'goodsScope'
  | 'component'
  | 'min'
  | 'max'
  | 'unit'
  | 'refundable'
  | 'componentNote'
  | 'stallWidth'
  | 'stallDepth'
  | 'sizeNote'
  | 'power'
  | 'water'
  | 'restrictions'
  | 'planNote';
type FeeHeaderField = FeeImportField | PeriodField;

const COMPONENT_LABELS = FEE_COMPONENT_ORDER.map((k) => FEE_COMPONENT_LABEL[k]).join('、');
const SCOPE_LABELS = GOODS_SCOPE_ORDER.map((k) => GOODS_SCOPE_LABEL[k]).join('、');

/** 範本與說明的欄位（＝CSV 匯出檔的前 18 欄，欄名相同） */
export const FEE_IMPORT_COLUMNS: readonly ImportColumn<FeeImportField>[] = [
  ...VENUE_REF_COLUMNS,
  {
    field: 'planLabel',
    label: '方案',
    required: true,
    aliases: ['方案名稱', 'plan_label'],
    hint: '例：一般攤位、固定攤。一個方案有幾個費用項目就寫幾列，方案名稱寫一樣',
  },
  {
    field: 'goodsScope',
    label: '品項',
    required: false,
    aliases: ['品項範圍', 'goods_scope'],
    hint: `${SCOPE_LABELS}（空白＝不限品項）`,
  },
  { field: 'component', label: '費用項目', required: true, aliases: ['項目', '費用', 'component'], hint: COMPONENT_LABELS },
  {
    field: 'min',
    label: '最低',
    required: true,
    aliases: ['金額', '最低金額', '百分比', 'amount', 'amount_min', 'pct_min'],
    hint: '金額（元，整數）；營業額抽成寫百分比（例：5）。固定金額只填這一格',
  },
  {
    field: 'max',
    label: '最高',
    required: false,
    aliases: ['最高金額', 'amount_max', 'pct_max'],
    hint: '有範圍才填（例：最低 2000、最高 3000）',
  },
  {
    field: 'unit',
    label: '單位',
    required: false,
    aliases: ['計費單位', 'unit'],
    hint: '元／每月、元／每營業日、元／每檔活動、元／一次性…；營業額抽成寫 %（營業額）',
  },
  {
    field: 'refundable',
    label: '退還',
    required: false,
    aliases: ['可否退還', 'refundable'],
    hint: '押金才填：可退還、不退還（空白＝可退還）',
  },
  {
    field: 'componentNote',
    label: '項目備註',
    required: false,
    aliases: ['費用備註', 'component_note'],
    hint: `最多 ${FEE_PLAN_LIMITS.componentNote} 字`,
  },
  {
    field: 'stallWidth',
    label: '攤位寬（公尺）',
    required: false,
    aliases: ['寬', '寬度', '攤位寬度', 'stall_width_m'],
    hint: '公尺（例：2.5）；寬、深要一起填',
  },
  {
    field: 'stallDepth',
    label: '攤位深（公尺）',
    required: false,
    aliases: ['深', '深度', '攤位深度', 'stall_depth_m'],
    hint: '公尺（例：2）',
  },
  { field: 'sizeNote', label: '尺寸說明', required: false, aliases: ['尺寸', 'size_note'], hint: `最多 ${FEE_PLAN_LIMITS.sizeNote} 字` },
  { field: 'power', label: '有電', required: false, aliases: ['有沒有電', 'power_available'], hint: '有、沒有；空白＝不知道' },
  { field: 'water', label: '有水', required: false, aliases: ['有沒有水', 'water_available'], hint: '有、沒有；空白＝不知道' },
  {
    field: 'restrictions',
    label: '擺攤限制',
    required: false,
    aliases: ['限制', 'restrictions'],
    hint: `最多 ${FEE_PLAN_LIMITS.restrictions} 字`,
  },
  { field: 'planNote', label: '方案備註', required: false, aliases: ['備註', 'note'], hint: `最多 ${FEE_PLAN_LIMITS.note} 字` },
];

const HEADER_COLUMNS: readonly ImportColumn<FeeHeaderField>[] = [...FEE_IMPORT_COLUMNS, ...PERIOD_COLUMNS];

export const FEE_IMPORT_TEMPLATE_HEADER = FEE_IMPORT_COLUMNS.map((c) => c.label).join(',');
/** 「分享範本檔」：只有標題列 */
export const FEE_IMPORT_TEMPLATE_CSV = toCsvText([FEE_IMPORT_COLUMNS.map((c) => c.label)]);
/** 「複製標題列」：用 Tab 分開 */
export const FEE_IMPORT_HEADER_TSV = FEE_IMPORT_COLUMNS.map((c) => c.label).join('\t');

export type FeeHeaderMap = HeaderMap<FeeHeaderField>;
export type FeeHeaderResult = { ok: true; map: FeeHeaderMap } | { ok: false; message: string };

/** 整個檔案讀不了時的說明（標題列的例子、「看起來不是攤位費的 CSV」） */
export const FEE_CSV_ABOUT: CsvAbout = { headerExample: FEE_IMPORT_TEMPLATE_HEADER, what: '攤位費' };

const TEMPLATE_EXAMPLE = `第 1 列要是欄位名稱，例：${FEE_IMPORT_TEMPLATE_HEADER}`;

export function mapFeeHeader(header: readonly string[]): FeeHeaderResult {
  const map = mapHeader(header, HEADER_COLUMNS);
  const { index } = map;
  if (index.venueCode === undefined && index.venueName === undefined) {
    return { ok: false, message: `找不到「場地代碼」或「場地名稱」欄（至少要有一欄，才知道是哪個場地的攤位費）。${TEMPLATE_EXAMPLE}` };
  }
  if (index.planLabel === undefined) return { ok: false, message: `找不到「方案」欄（方案名稱，例：一般攤位）。${TEMPLATE_EXAMPLE}` };
  if (index.component === undefined) return { ok: false, message: `找不到「費用項目」欄（${COMPONENT_LABELS}）。${TEMPLATE_EXAMPLE}` };
  if (index.min === undefined) return { ok: false, message: `找不到「最低」欄（金額或百分比）。${TEMPLATE_EXAMPLE}` };
  return { ok: true, map };
}

// ---------------------------------------------------------------------------
// 格子的寫法
// ---------------------------------------------------------------------------

/** 中文名稱、資料庫代號、常見的別稱 → 值（比對用 normalizeZh：全形半形、空白、標點不影響） */
function lookup<T extends string>(labels: Readonly<Record<T, string>>, aliases: readonly (readonly [string, T])[]) {
  const map = new Map<string, T>();
  for (const k of Object.keys(labels) as T[]) {
    map.set(normalizeZh(labels[k]), k);
    map.set(normalizeZh(k), k);
  }
  for (const [a, k] of aliases) map.set(normalizeZh(a), k);
  return (cell: string): T | null => map.get(normalizeZh(cell)) ?? null;
}

export const parseFeeComponent = lookup<FeeComponentKind>(FEE_COMPONENT_LABEL, [
  ['租金', 'rent'],
  ['攤位費', 'rent'],
  ['攤費', 'rent'],
  ['攤租', 'rent'],
  ['場租', 'rent'],
  ['場地費', 'rent'],
  ['清潔', 'cleaning'],
  ['會費', 'association_dues'],
  ['押金', 'deposit'],
  ['保證金', 'deposit'],
  ['抽成', 'commission'],
  ['抽佣', 'commission'],
]);

export const parseGoodsScope = lookup<GoodsScope>(GOODS_SCOPE_LABEL, [
  ['不限', 'any'],
  ['食品', 'food'],
  ['非食品', 'non_food'],
  ['飲料', 'drink'],
]);

const findUnit = lookup<FeeUnit>(FEE_UNIT_LABEL, [
  ['營業日', 'per_operating_day'],
  ['每日', 'per_operating_day'],
  ['每天', 'per_operating_day'],
  ['日', 'per_operating_day'],
  ['天', 'per_operating_day'],
  ['日曆日', 'per_calendar_day'],
  ['曆日', 'per_calendar_day'],
  ['週', 'per_week'],
  ['周', 'per_week'],
  ['每周', 'per_week'],
  ['月', 'per_month'],
  ['每個月', 'per_month'],
  ['季', 'per_quarter'],
  ['年', 'per_year'],
  ['檔', 'per_event'],
  ['每檔', 'per_event'],
  ['檔活動', 'per_event'],
  ['場', 'per_event'],
  ['每場', 'per_event'],
  ['度', 'per_kwh'],
  ['每度', 'per_kwh'],
  ['度電', 'per_kwh'],
  ['kwh', 'per_kwh'],
  ['每kwh', 'per_kwh'],
  ['盞', 'per_lamp'],
  ['每盞', 'per_lamp'],
  ['燈', 'per_lamp'],
  ['一次', 'one_time'],
]);

export type UnitCell =
  | { kind: 'blank' }
  | { kind: 'percent'; withPeriod: boolean }
  | { kind: 'amount'; unit: FeeUnit | null }
  | { kind: 'unknown' };

/**
 * 「單位」欄：匯出檔的「元／每月」「元」「%（營業額）」「%（營業額，每月）」，以及「每月」「月」「NT$/月」「%」。
 * 百分比有寫週期（匯出檔的舊資料才有）→ withPeriod（表單與伺服器都不收，呼叫端擋下並說明）。
 */
export function parseUnitCell(cell: string): UnitCell {
  const s = toHalfWidth(cell).replace(/\s+/g, '').toLowerCase();
  if (!s) return { kind: 'blank' };
  if (/%|營業額|百分比/.test(s)) {
    const rest = s.replace(/[%()（）,，、]|營業額|百分比/g, '');
    return { kind: 'percent', withPeriod: rest.length > 0 };
  }
  const rest = s
    .replace(/^(?:新台幣|新臺幣|nt\$|nt|\$)/, '')
    .replace(/^元/, '')
    .replace(/^[/／・,，、]/, '');
  if (!rest) return { kind: 'amount', unit: null };
  const unit = findUnit(rest);
  return unit ? { kind: 'amount', unit } : { kind: 'unknown' };
}

const YES_WORDS: ReadonlySet<string> = new Set(['有', '是', '可', 'yes', 'y', 'true', 'o', 'v', '✓', '✔']);
const NO_WORDS: ReadonlySet<string> = new Set(['沒有', '沒', '無', '否', '不可', 'no', 'n', 'false', 'x', '✗', '✘']);
const UNKNOWN_WORDS: ReadonlySet<string> = new Set(['不知道', '不確定', '未知', '?']);

const wordOf = (cell: string) => toHalfWidth(cell).replace(/\s+/g, '').toLowerCase();

/** 有電、有水：有 → true、沒有 → false、空白或不知道 → null、看不懂 → undefined */
export function parseTriCell(cell: string): boolean | null | undefined {
  const w = wordOf(cell);
  if (!w || UNKNOWN_WORDS.has(w)) return null;
  if (YES_WORDS.has(w)) return true;
  if (NO_WORDS.has(w)) return false;
  return undefined;
}

/** 退還：可退還 → true、不退還 → false、空白 → null、看不懂 → undefined */
export function parseRefundCell(cell: string): boolean | null | undefined {
  const w = wordOf(cell);
  if (!w) return null;
  if (/^(?:不可?退還?|不會退|不退費)$/.test(w) || NO_WORDS.has(w)) return false;
  if (/^(?:可|會)?退(?:還|費)?$/.test(w) || YES_WORDS.has(w)) return true;
  return undefined;
}

// ---------------------------------------------------------------------------
// 一列
// ---------------------------------------------------------------------------

/** 方案層級的欄位（同一個方案的每一列要一樣；null＝這一列沒寫） */
interface PlanCells {
  venueName: string | null;
  district: string | null;
  goodsScope: GoodsScope | null;
  stallWidth: number | null;
  stallDepth: number | null;
  sizeNote: string | null;
  power: boolean | null;
  water: boolean | null;
  restrictions: string | null;
  planNote: string | null;
  validFrom: string | null;
  validUntil: string | null;
  periodState: string | null;
}

const PLAN_CELL_LABEL: Readonly<Record<keyof PlanCells, string>> = {
  venueName: '場地名稱',
  district: '行政區',
  goodsScope: '品項',
  stallWidth: '攤位寬',
  stallDepth: '攤位深',
  sizeNote: '尺寸說明',
  power: '有電',
  water: '有水',
  restrictions: '擺攤限制',
  planNote: '方案備註',
  validFrom: '適用起日',
  validUntil: '適用迄日',
  periodState: '狀態',
};
const PLAN_CELL_KEYS = Object.keys(PLAN_CELL_LABEL) as (keyof PlanCells)[];

interface FeeLine {
  rowNo: number;
  code: string;
  venue: VenueRefCheck;
  label: string;
  /** 場地、方案名稱的問題（有這種問題的列不知道屬於哪個方案，自己一筆） */
  keyErrors: string[];
  /** 費用項目、方案欄位的問題 */
  errors: string[];
  /** 這一列的費用項目（費用欄位都空白的列沒有） */
  component: FeeComponentPayload | null;
  cells: PlanCells;
  /** 攤位寬或深看不懂（已經報了原因，不再多報「寬、深要一起填」） */
  badSize: boolean;
  /** 接在這一列後面、沒寫場地或方案名稱的列（合併儲存格）：有的話這個方案整個擋下 */
  continuations: FeeLine[];
}

/** 文字欄位：去前後空白，空白＝null；檢查長度與控制字元 */
function textCell(raw: string, label: string, max: number, errors: string[]): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (hasBadControl(s)) errors.push(`${label}有看不到的控制字元（可能是從別的系統複製來的），請刪掉重打`);
  else if (charCount(s) > max) errors.push(`${label}最多 ${max} 字（現在 ${charCount(s)} 字）`);
  return s;
}

const COMPONENT_CELLS: readonly FeeHeaderField[] = ['component', 'min', 'max', 'unit', 'refundable', 'componentNote'];

function checkComponent(cell: (f: FeeHeaderField) => string, errors: string[]): FeeComponentPayload | null {
  if (COMPONENT_CELLS.every((f) => cell(f).trim() === '')) return null; // 只寫方案欄位的列
  const kindText = cell('component').trim();
  const kind = kindText ? parseFeeComponent(kindText) : null;
  if (!kindText) {
    errors.push(`缺少費用項目（${COMPONENT_LABELS}）`);
    return null;
  }
  if (!kind) {
    errors.push(`費用項目「${kindText}」看不懂（可以寫：${COMPONENT_LABELS}）`);
    return null;
  }
  const label = FEE_COMPONENT_LABEL[kind];
  const before = errors.length;
  const pct = isPercentKind(kind);

  // 單位
  const unitText = cell('unit').trim();
  const unitCell = parseUnitCell(unitText);
  let unit: FeeUnit | null = null;
  if (unitCell.kind === 'unknown') {
    errors.push(`單位「${unitText}」看不懂（例：元／每月、元／每營業日、元／每檔活動、元／一次性；營業額抽成寫 %（營業額））`);
  } else if (pct) {
    if (unitCell.kind === 'amount') errors.push('營業額抽成要寫百分比（例：最低 5、單位「%（營業額）」）');
    else if (unitCell.kind === 'percent' && unitCell.withPeriod) {
      errors.push('營業額抽成是百分比，不用寫計費週期：單位請寫「%（營業額）」或空白');
    }
  } else if (unitCell.kind === 'percent') {
    errors.push(`${label}要寫金額和計費單位（例：3000、元／每月）；只有營業額抽成用百分比`);
  } else {
    unit = unitCell.kind === 'amount' ? unitCell.unit : null;
    if (unit === null && kind === 'deposit') unit = 'one_time'; // 表單的預設：押金是一次性
    if (unit === null) errors.push('請寫計費單位（例：元／每月、元／每營業日）');
    else if (!unitOptionsFor(kind).includes(unit)) {
      errors.push(`${label}不能用「${FEE_UNIT_LABEL[unit]}」（每度電、每盞燈只給電費）`);
    }
  }

  // 金額或百分比
  const parse = pct ? parsePercentInput : parseAmountInput;
  const min = parse(cell('min'));
  const max = parse(cell('max'));
  if (!min.ok) errors.push(`最低：${min.error}`);
  else if (min.value === null) errors.push(pct ? '最低：請填百分比' : '最低：請填金額');
  if (!max.ok) errors.push(`最高：${max.error}`);
  else if (min.ok && min.value !== null && max.value !== null && max.value < min.value) errors.push('最高不能小於最低');

  // 退還
  const refundText = cell('refundable').trim();
  const refund = parseRefundCell(refundText);
  if (refund === undefined) errors.push(`退還「${refundText}」看不懂（押金寫可退還或不退還）`);
  else if (refund === true && kind !== 'deposit') errors.push(`只有押金有「退還」，${label}這一格請空白`);

  const note = textCell(cell('componentNote'), '項目備註', FEE_PLAN_LIMITS.componentNote, errors);

  if (errors.length > before || !min.ok || min.value === null || !max.ok) return null;
  const upper = upperOrNull(min.value, max.value);
  return {
    component: kind,
    amount_min: pct ? null : min.value,
    amount_max: pct ? null : upper,
    pct_min: pct ? min.value : null,
    pct_max: pct ? upper : null,
    unit: pct ? null : unit,
    // 押金沒寫＝可退還（表單的預設）；其他項目一律 false
    refundable: kind === 'deposit' ? refund !== false : false,
    note,
  };
}

function parseFeeLine(record: CsvRecord, map: FeeHeaderMap): FeeLine {
  const cell = (f: FeeHeaderField) => cellOf(record, map, f);
  const keyErrors: string[] = [];
  const errors: string[] = [];

  const code = cell('venueCode').trim();
  const venue = checkVenueRef(code, cell('venueName'), cell('district'));
  if (!venue.ok) keyErrors.push(...venue.errors);
  const label = cell('planLabel').trim();
  if (!label) keyErrors.push('缺少方案名稱（例：一般攤位、固定攤）');
  else if (hasLineBreakOrControl(label)) keyErrors.push('方案名稱不能有換行');
  else if (charCount(label) > FEE_PLAN_LIMITS.planLabel) {
    keyErrors.push(`方案名稱最多 ${FEE_PLAN_LIMITS.planLabel} 字（現在 ${charCount(label)} 字）`);
  }

  const scopeText = cell('goodsScope').trim();
  const goodsScope = scopeText ? parseGoodsScope(scopeText) : null;
  if (scopeText && !goodsScope) errors.push(`品項「${scopeText}」看不懂（可以寫：${SCOPE_LABELS}）`);

  let badSize = false;
  const size = (f: 'stallWidth' | 'stallDepth', name: string): number | null => {
    const r = parseSizeInput(cell(f));
    if (!r.ok) {
      errors.push(`${name}：${r.error}`);
      badSize = true;
      return null;
    }
    return r.value;
  };
  const tri = (f: 'power' | 'water', name: string): boolean | null => {
    const text = cell(f).trim();
    const v = parseTriCell(text);
    if (v === undefined) {
      errors.push(`${name}「${text}」看不懂（寫有或沒有；不知道就空白）`);
      return null;
    }
    return v;
  };
  const trimmed = (f: FeeHeaderField) => cell(f).trim() || null;

  const cells: PlanCells = {
    venueName: trimmed('venueName'),
    district: trimmed('district'),
    goodsScope,
    stallWidth: size('stallWidth', '攤位寬'),
    stallDepth: size('stallDepth', '攤位深'),
    sizeNote: textCell(cell('sizeNote'), '尺寸說明', FEE_PLAN_LIMITS.sizeNote, errors),
    power: tri('power', '有電'),
    water: tri('water', '有水'),
    restrictions: textCell(cell('restrictions'), '擺攤限制', FEE_PLAN_LIMITS.restrictions, errors),
    planNote: textCell(cell('planNote'), '方案備註', FEE_PLAN_LIMITS.note, errors),
    validFrom: trimmed('validFrom'),
    validUntil: trimmed('validUntil'),
    periodState: trimmed('periodState'),
  };

  const component = checkComponent(cell, errors);
  if (hasExtraCells(record, map.width)) errors.push(EXTRA_CELLS_MESSAGE);
  return { rowNo: record.rowNo, code, venue, label, keyErrors, errors, component, cells, badSize, continuations: [] };
}

// ---------------------------------------------------------------------------
// 合成方案
// ---------------------------------------------------------------------------

/** 送給 admin_import_rows 的一列＝一個方案（場地 4 個鍵＋表單的鍵；空白的不送） */
export interface FeeImportRow {
  row_no: number;
  raw: VenueRefPayload & {
    plan_label: string;
    goods_scope?: GoodsScope;
    stall_width_m?: number;
    stall_depth_m?: number;
    size_note?: string;
    power_available?: boolean;
    water_available?: boolean;
    restrictions?: string;
    note?: string;
    components: FeeComponentPayload[];
  };
}

/** 預覽的一項（一個方案；沒辦法分到方案的列自己一項） */
export interface FeePreviewRow extends ImportPreviewRow {
  /** 這個方案在檔案裡的列號 */
  rowNos: number[];
}

export interface FeeImportPlan {
  /** 資料列數（不含標題與空白列） */
  totalRows: number;
  /** 可以匯入的方案（照第一列的列號排） */
  rows: FeeImportRow[];
  /** 可以匯入的方案共幾列 */
  okLines: number;
  /** 不會匯入的列數 */
  badLines: number;
  /** 匯入前就擋下的方案（或分不到方案的列） */
  issues: ImportIssue[];
  ignoredColumns: string[];
  /** 檔案裡有匯出檔才有的「適用起日」「適用迄日」「狀態」（只拿來擋，不匯入） */
  hasPeriodColumns: boolean;
  /** 前 20 項（方案或列，含有問題的） */
  preview: FeePreviewRow[];
  /** 可以匯入的方案：第一列的列號 → 「場地・方案」（匯入結果用） */
  names: Map<number, string>;
  /** 可以匯入、而且有好幾列的方案：第一列的列號 → 每一列（匯入結果用：伺服器只知道第一列） */
  rowNos: Map<number, number[]>;
}

const FEE_END_HINT = '有結束日的方案請到場地管理頁處理';
const MAX_COMPONENTS = FEE_PLAN_LIMITS.components;

/**
 * 行政區是不是同一個：normalizeZh 後相同，或一個是另一個的結尾（「臺中市西屯區」「台中西屯區」「西屯區」，
 * 伺服器三種寫法都收）。
 */
export function sameDistrict(a: string, b: string): boolean {
  const x = normalizeZh(a);
  const y = normalizeZh(b);
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 2 && long.endsWith(short);
}

function sameCell(k: keyof PlanCells, a: unknown, b: unknown): boolean {
  // 場地名稱、行政區和伺服器找場地的方式一樣比（全形半形、空白、標點、台臺不算不同）
  if (k === 'venueName') return normalizeZh(String(a)) === normalizeZh(String(b));
  if (k === 'district') return sameDistrict(String(a), String(b));
  return a === b;
}

function mergeCell<K extends keyof PlanCells>(lines: readonly FeeLine[], k: K, out: PlanCells, conflicts: string[]) {
  let first: { rowNo: number; value: PlanCells[K] } | null = null;
  const differ: number[] = [];
  for (const l of lines) {
    const v = l.cells[k];
    if (v === null) continue;
    if (!first) first = { rowNo: l.rowNo, value: v };
    else if (!sameCell(k, v, first.value)) differ.push(l.rowNo);
  }
  if (!first) return;
  out[k] = first.value;
  if (differ.length > 0) conflicts.push(`「${PLAN_CELL_LABEL[k]}」（第 ${[first.rowNo, ...differ].join('、')} 列）`);
}

function emptyCells(): PlanCells {
  return {
    venueName: null,
    district: null,
    goodsScope: null,
    stallWidth: null,
    stallDepth: null,
    sizeNote: null,
    power: null,
    water: null,
    restrictions: null,
    planNote: null,
    validFrom: null,
    validUntil: null,
    periodState: null,
  };
}

/** 費用項目的白話（與場地頁相同的金額寫法）：「攤位租金 NT$3,000／月」「押金／保證金 NT$6,000（一次）・可退還」「營業額抽成 5–8%」 */
export function feeComponentText(p: FeeComponentPayload): string {
  const c: StallFeeComponent = {
    id: '',
    component: p.component,
    amountMin: p.amount_min,
    amountMax: p.amount_max ?? p.amount_min,
    pctMin: p.pct_min,
    pctMax: p.pct_max ?? p.pct_min,
    unit: p.unit ?? 'one_time', // 百分比沒有單位，formatComponentAmount 不會用到
    refundable: p.refundable,
    note: p.note,
  };
  const refund = p.component === 'deposit' ? (p.refundable ? '・可退還' : '・不退還') : '';
  // 抽成：「營業額抽成 5–8%」（formatComponentAmount 的「營業額 5–8%」接在項目名稱後面會重複）
  const amount = p.component === 'commission' ? formatPctRange(c.pctMin, c.pctMax) : formatComponentAmount(c);
  return `${FEE_COMPONENT_LABEL[p.component]} ${amount}${refund}`;
}

type BuiltPlan = { ok: true; row: FeeImportRow; detail: string } | { ok: false; errors: string[] };

/** 同一個方案的幾列 → 送出內容或問題 */
function buildPlan(lines: readonly FeeLine[], today: string): BuiltPlan {
  const multi = lines.length > 1;
  const errors: string[] = [];
  for (const l of lines) for (const e of l.errors) errors.push(multi ? `第 ${l.rowNo} 列：${e}` : e);

  const cells = emptyCells();
  const conflicts: string[] = [];
  for (const k of PLAN_CELL_KEYS) mergeCell(lines, k, cells, conflicts);
  if (conflicts.length > 0) {
    errors.push(`同一個方案的幾列寫得不一樣：${conflicts.join('、')}；方案的欄位每一列要一樣，或只寫在其中一列`);
  }
  if (!lines.some((l) => l.badSize) && (cells.stallWidth === null) !== (cells.stallDepth === null)) {
    errors.push('攤位寬、深要一起填（只知道一邊就寫在尺寸說明）');
  }
  const components = lines.flatMap((l) => (l.component ? [l.component] : []));
  // 有列看不懂時那一列的費用項目不算：已經有原因了，不再多說「至少填一個」
  const hasLineErrors = lines.some((l) => l.errors.length > 0);
  if (components.length === 0 && !hasLineErrors) errors.push('請至少填一個費用項目（例：攤位租金）');
  if (components.length > MAX_COMPONENTS) errors.push(`費用項目最多 ${MAX_COMPONENTS} 項（現在 ${components.length} 項）`);
  errors.push(
    ...periodErrors(
      { validFrom: cells.validFrom ?? '', validUntil: cells.validUntil ?? '', periodState: cells.periodState ?? '' },
      today,
      '方案',
      FEE_END_HINT,
    ),
  );
  if (errors.length > 0) return { ok: false, errors };

  const first = lines[0] as FeeLine;
  const venue = checkVenueRef(first.code, cells.venueName ?? '', cells.district ?? '');
  if (!venue.ok) return { ok: false, errors: venue.errors }; // 每一列都檢查過，合起來不會有新的問題
  const raw: FeeImportRow['raw'] = { ...venue.ref, plan_label: first.label, components };
  if (cells.goodsScope) raw.goods_scope = cells.goodsScope;
  if (cells.stallWidth !== null && cells.stallDepth !== null) {
    raw.stall_width_m = cells.stallWidth;
    raw.stall_depth_m = cells.stallDepth;
  }
  if (cells.sizeNote) raw.size_note = cells.sizeNote;
  if (cells.power !== null) raw.power_available = cells.power;
  if (cells.water !== null) raw.water_available = cells.water;
  if (cells.restrictions) raw.restrictions = cells.restrictions;
  if (cells.planNote) raw.note = cells.planNote;

  const detail = [GOODS_SCOPE_LABEL[cells.goodsScope ?? 'any'], components.map(feeComponentText).join('、')].join('・');
  return { ok: true, row: { row_no: first.rowNo, raw }, detail };
}

const planName = (venueLabel: string, label: string) =>
  `${venueLabel || '（沒有場地）'}・${label || '（沒有方案名稱）'}`;

const rowList = (lines: readonly FeeLine[]) => lines.map((l) => l.rowNo).join('、');
const byRow = (a: FeeLine, b: FeeLine) => a.rowNo - b.rowNo;
const venueBlank = (l: FeeLine) => l.code === '' && l.cells.venueName === null && l.cells.district === null;

/** 兩列的場地可能是同一個：代碼相同；或（至少一列沒有代碼）名稱相同、行政區沒有對不上 */
function maybeSameVenue(a: FeeLine, b: FeeLine): boolean {
  if (a.code && b.code) return a.code.toLowerCase() === b.code.toLowerCase();
  const na = a.cells.venueName;
  const nb = b.cells.venueName;
  if (na === null || nb === null || normalizeZh(na) !== normalizeZh(nb)) return false;
  const da = a.cells.district;
  const db = b.cells.district;
  return da === null || db === null || sameDistrict(da, db);
}

/** 沒寫場地或方案名稱、寫了的部分和上一列的方案一樣的列（試算表的合併儲存格存成 CSV 就是這樣） */
function continues(line: FeeLine, anchor: FeeLine): boolean {
  const noVenue = venueBlank(line);
  const noLabel = line.label === '';
  if (!noVenue && !noLabel) return false;
  if (!noVenue && !(line.venue.ok && maybeSameVenue(line, anchor))) return false;
  return noLabel || line.label === anchor.label;
}

function continuationProblem(extra: readonly FeeLine[]): string {
  const noVenue = extra.some(venueBlank);
  const noLabel = extra.some((l) => l.label === '');
  const both = extra.every((l) => venueBlank(l) && l.label === '');
  const what = both ? '場地和方案名稱' : noVenue && noLabel ? '場地或方案名稱' : noVenue ? '場地' : '方案名稱';
  return `第 ${rowList(extra)} 列沒有寫${what}，看起來是接著上面的方案（試算表的合併儲存格存成 CSV 會變成這樣）；同一個方案的每一列都要寫場地和方案名稱，這個方案先不匯入`;
}

type Split = { ok: true; plans: FeeLine[][] } | { ok: false; problem: string };

/**
 * 依一個方案欄位分開：只寫了一種（其他列空白）＝同一組；寫了好幾種 → 依寫法分開，
 * 這時空白的列分不出來屬於哪一組 → 整組擋下（problem 說明）。
 */
function splitBy<T>(
  lines: FeeLine[],
  valueOf: (l: FeeLine) => T | null,
  problem: (values: T[], blank: FeeLine[]) => string,
  same: (a: T, b: T) => boolean = (a, b) => a === b,
): Split {
  const groups: { value: T; lines: FeeLine[] }[] = [];
  const blank: FeeLine[] = [];
  for (const l of lines) {
    const v = valueOf(l);
    if (v === null) {
      blank.push(l);
      continue;
    }
    const g = groups.find((x) => same(x.value, v));
    if (g) g.lines.push(l);
    else groups.push({ value: v, lines: [l] });
  }
  if (groups.length <= 1) return { ok: true, plans: [lines] };
  if (blank.length > 0) return { ok: false, problem: problem(groups.map((g) => g.value), blank) };
  return { ok: true, plans: groups.map((g) => g.lines) };
}

const periodOf = (l: FeeLine): string | null => {
  const { validFrom, validUntil, periodState } = l.cells;
  if (validFrom === null && validUntil === null && periodState === null) return null;
  return `${validFrom ?? ''}|${validUntil ?? ''}|${periodState ?? ''}`;
};

const splitByPeriod = (lines: FeeLine[]) =>
  splitBy(
    lines,
    periodOf,
    (values, blank) =>
      `第 ${rowList(blank)} 列的適用起日、適用迄日、狀態是空白，但這個方案在檔案裡有 ${values.length} 個不同的適用期間（例如已結束的舊價格和現行的價格），分不出來是哪一個；請照匯出檔每一列都寫，或刪掉不要的列`,
  );

const splitByScope = (lines: FeeLine[]) =>
  splitBy(
    lines,
    (l) => l.cells.goodsScope,
    (scopes, blank) =>
      `寫了好幾種品項（${scopes.map((s) => GOODS_SCOPE_LABEL[s]).join('、')}），第 ${rowList(blank)} 列的品項是空白，分不出來是哪一個方案；請每一列都寫品項`,
  );

/** 同一個方案名稱、同一個場地的列；problems 有東西就整組擋下 */
interface VenueCluster {
  lines: FeeLine[];
  problems: string[];
  /** 名稱相同、依行政區分開的場地：「第一市場（中區）」 */
  venueLabel?: string;
}

/**
 * 同一個方案名稱的列 → 依場地分組。分不清楚的不猜、整組擋下：只匯入一部分費用項目的方案比沒匯入更糟
 * （場地頁的總額錯，之後再匯入另一半又會因為「已經有同名的現行方案」被擋）。
 */
function clusterByVenue(lines: readonly FeeLine[]): VenueCluster[] {
  const byCode = new Map<string, FeeLine[]>();
  const byName = new Map<string, FeeLine[]>();
  for (const l of lines) {
    const [map, k] = l.code ? [byCode, l.code.toLowerCase()] : [byName, normalizeZh(l.cells.venueName)];
    const list = map.get(k);
    if (list) list.push(l);
    else map.set(k, [l]);
  }
  const codeClusters: VenueCluster[] = Array.from(byCode.values(), (ls) => ({ lines: ls, problems: [] }));
  const nameClusters: VenueCluster[] = [];
  for (const ls of byName.values()) {
    const venueName = (ls[0] as FeeLine).cells.venueName ?? '';
    // 名稱相同：行政區只有一種（或都沒寫）＝同一個場地；好幾種 → 依行政區分開，這時沒寫行政區的列分不出來
    const split = splitBy(
      ls,
      (l) => l.cells.district,
      (districts, blank) =>
        `場地名稱都是「${venueName}」，寫了好幾個行政區（${districts.join('、')}），第 ${rowList(blank)} 列的行政區是空白，分不出來是哪一個場地；請每一列都寫行政區（或場地代碼）`,
      sameDistrict,
    );
    if (!split.ok) nameClusters.push({ lines: ls, problems: [split.problem] });
    else if (split.plans.length === 1) nameClusters.push({ lines: ls, problems: [] });
    else {
      for (const g of split.plans) {
        const district = (g[0] as FeeLine).cells.district ?? '';
        nameClusters.push({ lines: g, problems: [], venueLabel: `${venueName}（${district}）` });
      }
    }
  }
  // 有代碼的列和沒有代碼的列可能是同一個場地 → 兩邊都擋下（合在一起或分開都可能是錯的）
  for (const n of nameClusters) {
    for (const c of codeClusters) {
      if (!c.lines.some((cl) => n.lines.some((nl) => maybeSameVenue(cl, nl)))) continue;
      const venueName = (n.lines[0] as FeeLine).cells.venueName ?? '';
      const message = `場地名稱都是「${venueName}」，第 ${rowList(c.lines)} 列有寫場地代碼、第 ${rowList(n.lines)} 列沒有，可能是同一個場地；同一個場地的每一列請都寫場地代碼（不是同一個場地的話，請每一列都寫行政區）`;
      c.problems.push(message);
      n.problems.push(message);
    }
  }
  return [...codeClusters, ...nameClusters];
}

export type FeeImportPlanResult = { ok: true; plan: FeeImportPlan } | { ok: false; message: string };

export function planFeeImport(header: readonly string[], records: readonly CsvRecord[], today: string): FeeImportPlanResult {
  const mapped = mapFeeHeader(header);
  if (!mapped.ok) return mapped;
  const { index } = mapped.map;
  const plan: FeeImportPlan = {
    totalRows: records.length,
    rows: [],
    okLines: 0,
    badLines: 0,
    issues: [],
    ignoredColumns: mapped.map.ignored,
    hasPeriodColumns: index.validFrom !== undefined || index.validUntil !== undefined || index.periodState !== undefined,
    preview: [],
    names: new Map(),
    rowNos: new Map(),
  };
  const items: FeePreviewRow[] = [];
  const block = (rowNos: number[], name: string, message: string) => {
    const rowNo = rowNos[0] as number;
    plan.issues.push(rowNos.length > 1 ? { rowNo, rowNos, name, message } : { rowNo, name, message });
    plan.badLines += rowNos.length;
    items.push({ rowNo: rowNos[0] as number, rowNos, name, ok: false, detail: message });
  };

  // 1. 每一列。場地、方案名稱有問題的列不知道屬於哪個方案，自己一筆；
  //    但沒寫場地／方案名稱、接在一個方案後面的列（合併儲存格）跟著那個方案（整個方案擋下）
  const byLabel = new Map<string, FeeLine[]>();
  let anchor: FeeLine | null = null;
  for (const record of records) {
    const line = parseFeeLine(record, mapped.map);
    if (line.keyErrors.length === 0) {
      const list = byLabel.get(line.label);
      if (list) list.push(line);
      else byLabel.set(line.label, [line]);
      anchor = line;
    } else if (anchor && continues(line, anchor)) {
      anchor.continuations.push(line);
    } else {
      block([line.rowNo], planName(line.venue.label, line.label), [...line.keyErrors, ...line.errors].join('；'));
      anchor = null;
    }
  }

  /** 整組擋下：原因＋每一列自己的問題（一次看到全部要改的地方） */
  const blockAll = (lines: readonly FeeLine[], name: string, problems: readonly string[]) => {
    const all = [...lines].sort(byRow);
    const lineErrors = all.flatMap((l) => l.errors.map((e) => `第 ${l.rowNo} 列：${e}`));
    block(
      all.map((l) => l.rowNo),
      name,
      [...problems, ...lineErrors].join('；'),
    );
  };

  // 2. 同一個方案名稱：依場地分組，再依適用期間、品項分成方案
  for (const lines of byLabel.values()) {
    for (const cluster of clusterByVenue(lines)) {
      const first = cluster.lines[0] as FeeLine;
      const name = planName(cluster.venueLabel ?? first.venue.label, first.label);
      const extra = cluster.lines.flatMap((l) => l.continuations);
      const problems = [...cluster.problems];
      if (extra.length > 0) problems.push(continuationProblem(extra));
      if (problems.length > 0) {
        blockAll([...cluster.lines, ...extra], name, problems);
        continue;
      }
      // 同一個場地、同一個方案名稱寫了好幾種品項：方案名稱後面加上品項，才分得出來是哪一個
      const multiScope = new Set(cluster.lines.map((l) => l.cells.goodsScope).filter((x) => x !== null)).size > 1;
      const periods = splitByPeriod(cluster.lines);
      if (!periods.ok) {
        blockAll(cluster.lines, name, [periods.problem]);
        continue;
      }
      for (const periodLines of periods.plans) {
        const scopes = splitByScope(periodLines);
        if (!scopes.ok) {
          blockAll(periodLines, name, [scopes.problem]);
          continue;
        }
        for (const planLines of scopes.plans) {
          const rowNos = planLines.map((l) => l.rowNo);
          const built = buildPlan(planLines, today);
          const scope = (planLines[0] as FeeLine).cells.goodsScope ?? 'any';
          const planLabelName = multiScope ? `${name}（${GOODS_SCOPE_LABEL[scope]}）` : name;
          if (!built.ok) {
            block(rowNos, planLabelName, built.errors.join('；'));
            continue;
          }
          plan.rows.push(built.row);
          plan.okLines += rowNos.length;
          plan.names.set(built.row.row_no, planLabelName);
          if (rowNos.length > 1) plan.rowNos.set(built.row.row_no, rowNos);
          items.push({ rowNo: built.row.row_no, rowNos, name: planLabelName, ok: true, detail: built.detail });
        }
      }
    }
  }

  plan.rows.sort((a, b) => a.row_no - b.row_no);
  plan.issues.sort((a, b) => a.rowNo - b.rowNo);
  plan.names = new Map([...plan.names].sort((a, b) => a[0] - b[0]));
  plan.rowNos = new Map([...plan.rowNos].sort((a, b) => a[0] - b[0]));
  plan.preview = items.sort((a, b) => a.rowNo - b.rowNo).slice(0, IMPORT_PREVIEW_ROWS);
  return { ok: true, plan };
}

/** CSV 文字（已經過 decodeCsvBytes）→ 匯入計畫；整個檔案的問題回傳白話說明 */
export function prepareFeeImport(text: string, today: string): FeeImportPlanResult {
  const parsed = parseCsv(text, IMPORT_MAX_ROWS);
  if (!parsed.ok) {
    return { ok: false, message: csvParseProblemMessage(parsed, FEE_CSV_ABOUT) };
  }
  return planFeeImport(parsed.header, parsed.rows, today);
}

export function feePlanSummary(plan: FeeImportPlan): ImportPlanSummary {
  const ok = plan.rows.length;
  const headline =
    ok === 0
      ? `共 ${fmtCount(plan.totalRows)} 列，沒有可以匯入的方案（原因列在下面）`
      : `共 ${fmtCount(plan.totalRows)} 列：可以匯入 ${fmtCount(ok)} 個方案（${fmtCount(plan.okLines)} 列）` +
        (plan.badLines > 0 ? `、有問題 ${fmtCount(plan.badLines)} 列（不會匯入）` : '');
  const notes = [
    '場地找不到、同名的場地不只一個，或那個場地已經有同名、同品項的現行方案，要匯入時才知道：那個方案不會新增，會列在結果裡（要改價請到場地管理頁修改那個方案）。',
    '匯入的方案從今天起有效，都是「待驗證」：已發佈的場地會列在「待更新清單」，草稿場地在場地管理頁看；確認過再按「確認資料仍正確」。',
  ];
  if (plan.hasPeriodColumns) {
    notes.push('「適用起日」「適用迄日」「狀態」不會匯入，只用來分開同名的新舊方案、擋掉已結束和還沒開始的方案（匯入的方案從今天起有效）。');
  }
  if (plan.ignoredColumns.length > 0) notes.push(`這些欄位不會匯入：${plan.ignoredColumns.join('、')}。`);
  return { headline, notes, canImport: ok > 0 };
}
