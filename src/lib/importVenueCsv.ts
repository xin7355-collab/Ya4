/**
 * CSV 匯入「場地」：欄位對應、每一列的檢查、要送給伺服器的內容與預覽（純函式）。
 *
 * 規則和伺服器 private.import_clean_venue、admin_apply_import_batch（migration 20261203000014）相同，
 * 先在手機上把看得出來的問題列出來，創辦人可以改好檔案再匯入；伺服器仍會再檢查一次（App 的檢查只是方便）。
 * 伺服器才知道的事（座標落在哪一區、150 公尺內或同一區有沒有同名場地）要等匯入後才會知道。
 *
 * - 第 1 列是欄位名稱。認得的寫法見 VENUE_IMPORT_COLUMNS（括號裡的字、星號、空白、全形半形、台／臺不影響，
 *   例：「名稱*」「經度（WGS84）」都認得）；不認得的欄位不匯入，預覽時列出來。
 * - 名稱與座標必填。座標可以是經緯度（WGS84），或 TWD97 二度分帶的公尺座標（臺灣本島，EPSG:3826）：
 *   看數字的大小就分得出來（經度 118–122.5、緯度 21.5–26.5；TWD97 的 X 約 15–35 萬、Y 約 242–280 萬），
 *   TWD97 原樣送給伺服器換算（DATABASE.md §6.7：座標轉換在伺服器端），手機不自己換算。
 *   澎湖、金門、馬祖用的是另一個分帶（3825），數字範圍和本島重疊分不出來：P1 試點只有臺中，先不支援。
 * - 匯入的場地一律是草稿、待驗證（伺服器決定）；類型空白＝其他、合法性空白＝未查證（資料表預設值）。
 * - 名稱、地址、管理單位、別名不能有換行（伺服器沒有擋，這裡多擋：一格裡有換行多半是複製貼上的意外）。
 */
import { LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import { NEW_VENUE_LIMITS, charCount, isSafeHttpsUrl } from '@/lib/adminVenue';
import { roundVenueCoord, type LngLat } from '@/lib/coordsInput';
import { csvParseProblemMessage, parseCsv, toCsvText, type CsvRecord } from '@/lib/csvParse';
import { isInTaiwanBounds } from '@/lib/geo';
import { toHalfWidth } from '@/lib/halfWidth';
import { normalizeZh } from '@/lib/normalizeZh';
import type { LegalBasis, VenueKind } from '@/types/domain';

/** 一次最多 1,000 列（APP_SPEC 驗收：1,000 列分 5 批） */
export const IMPORT_MAX_ROWS = 1000;
/** 每批上傳與套用的列數（admin_import_rows、admin_apply_import_batch 的上限） */
export const IMPORT_CHUNK_ROWS = 200;
/** 預覽前幾列（APP_SPEC §4.10 匯入流程第 3 點） */
export const IMPORT_PREVIEW_ROWS = 20;

export const VENUE_IMPORT_LIMITS = {
  name: NEW_VENUE_LIMITS.name,
  address: NEW_VENUE_LIMITS.address,
  managerOrg: NEW_VENUE_LIMITS.managerOrg,
  aliasCount: 20,
  alias: 100,
} as const;

export type VenueImportField =
  | 'name'
  | 'venueKind'
  | 'legalBasis'
  | 'address'
  | 'managerOrg'
  | 'lng'
  | 'lat'
  | 'aliases'
  | 'websiteUrl'
  | 'socialUrl';

export interface VenueImportColumn {
  field: VenueImportField;
  /** 範本上的欄位名稱 */
  label: string;
  required: boolean;
  /** 也認得的其他寫法（政府開放資料、英文欄位名） */
  aliases: readonly string[];
  /** 匯入說明上這一欄怎麼填 */
  hint: string;
}

const KIND_LABELS = (Object.keys(VENUE_KINDS) as VenueKind[]).map((k) => VENUE_KINDS[k].label);
const LEGAL_LABELS = (Object.keys(LEGAL_BASIS) as LegalBasis[])
  .filter((k) => k !== 'unknown')
  .map((k) => LEGAL_BASIS[k].label);

export const VENUE_IMPORT_COLUMNS: readonly VenueImportColumn[] = [
  { field: 'name', label: '名稱', required: true, aliases: ['場地名稱', '市場名稱', 'name'], hint: '必填，最多 100 字' },
  {
    field: 'venueKind',
    label: '類型',
    required: false,
    aliases: ['場地類型', '種類', 'venue_kind', 'kind'],
    hint: `${KIND_LABELS.join('、')}；空白＝其他`,
  },
  {
    field: 'legalBasis',
    label: '合法性',
    required: false,
    aliases: ['合法依據', '合法性依據', 'legal_basis'],
    hint: `${LEGAL_LABELS.join('、')}；空白＝未查證（只能存草稿）`,
  },
  { field: 'address', label: '地址', required: false, aliases: ['場地地址', '市場地址', 'address'], hint: '最多 200 字' },
  {
    field: 'managerOrg',
    label: '管理或主辦單位',
    required: false,
    aliases: ['管理單位', '主辦單位', '管理機關', 'manager_org'],
    hint: '最多 100 字',
  },
  {
    field: 'lng',
    label: '經度',
    required: true,
    aliases: ['lng', 'lon', 'longitude', 'x', 'x坐標', 'x座標', 'twd97x', '橫坐標', '橫座標'],
    hint: '必填，例：120.684400；TWD97 二度分帶的 X（公尺）也可以',
  },
  {
    field: 'lat',
    label: '緯度',
    required: true,
    aliases: ['lat', 'latitude', 'y', 'y坐標', 'y座標', 'twd97y', '縱坐標', '縱座標'],
    hint: '必填，例：24.147700；TWD97 二度分帶的 Y（公尺）也可以',
  },
  { field: 'aliases', label: '別名', required: false, aliases: ['其他名稱', 'aliases'], hint: '用頓號或逗號分開，最多 20 個' },
  {
    field: 'websiteUrl',
    label: '官方網站',
    required: false,
    aliases: ['網站', 'website', 'website_url'],
    hint: 'https:// 開頭',
  },
  {
    field: 'socialUrl',
    label: '社群專頁',
    required: false,
    aliases: ['臉書', 'facebook', 'social_url'],
    hint: 'https:// 開頭（例：Facebook 粉絲專頁）',
  },
];

/** 範本的標題列（逗號分開，CSV 的第 1 列） */
export const VENUE_IMPORT_TEMPLATE_HEADER = VENUE_IMPORT_COLUMNS.map((c) => c.label).join(',');
/** 「分享範本檔」的內容：只有標題列（不放範例列，免得範例被當成真的場地匯入） */
export const VENUE_IMPORT_TEMPLATE_CSV = toCsvText([VENUE_IMPORT_COLUMNS.map((c) => c.label)]);
/** 「複製標題列」：用 Tab 分開，貼到試算表（Google 試算表、Numbers）的第 1 列會自動分成好幾欄 */
export const VENUE_IMPORT_HEADER_TSV = VENUE_IMPORT_COLUMNS.map((c) => c.label).join('\t');

/** 欄位名稱比對用：去掉括號裡的說明、星號，再用搜尋的正規化（全形半形、大小寫、台臺、空白與標點） */
export function headerKey(raw: string): string {
  return normalizeZh(toHalfWidth(raw).replace(/\([^)]*\)/g, '').replace(/\*/g, ''));
}

const FIELD_BY_KEY: ReadonlyMap<string, VenueImportField> = new Map(
  VENUE_IMPORT_COLUMNS.flatMap((c) => [c.label, ...c.aliases].map((a) => [headerKey(a), c.field] as const)),
);

export interface VenueHeaderMap {
  /** 欄位 → 檔案裡的第幾欄（0 起算） */
  index: Partial<Record<VenueImportField, number>>;
  /** 不會匯入的欄位（不認得的、重複的），照檔案裡的寫法 */
  ignored: string[];
  /** 標題的欄數（資料列多出來的格子要檢查） */
  width: number;
}

export type VenueHeaderResult = { ok: true; map: VenueHeaderMap } | { ok: false; message: string };

const TEMPLATE_EXAMPLE = `第 1 列要是欄位名稱，例：${VENUE_IMPORT_TEMPLATE_HEADER}`;

export function mapVenueHeader(header: readonly string[]): VenueHeaderResult {
  const index: Partial<Record<VenueImportField, number>> = {};
  const ignored: string[] = [];
  header.forEach((raw, i) => {
    const name = raw.trim();
    if (!name) return; // 試算表多出來的空白欄
    const field = FIELD_BY_KEY.get(headerKey(name));
    if (field && index[field] === undefined) index[field] = i;
    else if (!ignored.includes(name)) ignored.push(name);
  });
  if (index.name === undefined) return { ok: false, message: `找不到「名稱」欄。${TEMPLATE_EXAMPLE}` };
  if (index.lng === undefined && index.lat === undefined) {
    return { ok: false, message: `找不到座標欄：要有「經度」「緯度」兩欄（TWD97 座標用「X」「Y」）。${TEMPLATE_EXAMPLE}` };
  }
  if (index.lng === undefined) return { ok: false, message: '有「緯度」欄但找不到「經度」欄（TWD97 座標用「X」「Y」）。' };
  if (index.lat === undefined) return { ok: false, message: '有「經度」欄但找不到「緯度」欄（TWD97 座標用「X」「Y」）。' };
  return { ok: true, map: { index, ignored, width: header.length } };
}

/** 送給 admin_import_rows 的一列（DATABASE.md §6.7 的 p_rows 元素） */
export interface VenueImportRow {
  row_no: number;
  raw: {
    name: string;
    venue_kind?: VenueKind;
    legal_basis?: LegalBasis;
    address?: string;
    manager_org?: string;
    aliases?: string[];
    website_url?: string;
    social_url?: string;
    lng?: number;
    lat?: number;
  };
  /** TWD97 二度分帶（本島）：伺服器用 raw_x／raw_y 換算 */
  source_crs?: 3826;
  raw_x?: number;
  raw_y?: number;
}

export type CoordKind = 'wgs84' | 'twd97';

export type VenueRowCheck =
  | {
      ok: true;
      rowNo: number;
      name: string;
      coordKind: CoordKind;
      /** 經緯度（TWD97 要等伺服器換算，這裡是 null） */
      point: LngLat | null;
      /** 經緯度小數不到 4 位（誤差可能超過 10 公尺）：可以匯入，提醒之後確認位置 */
      coarse: boolean;
      payload: VenueImportRow;
    }
  | { ok: false; rowNo: number; name: string; errors: string[] };

const KIND_BY_KEY: ReadonlyMap<string, VenueKind> = new Map([
  ...(Object.keys(VENUE_KINDS) as VenueKind[]).flatMap((k) => [
    [normalizeZh(VENUE_KINDS[k].label), k] as const,
    [normalizeZh(k), k] as const,
  ]),
  [normalizeZh('公有零售市場'), 'public_market'],
  [normalizeZh('觀光夜市'), 'night_market'],
]);

const LEGAL_BY_KEY: ReadonlyMap<string, LegalBasis> = new Map([
  ...(Object.keys(LEGAL_BASIS) as LegalBasis[]).flatMap((k) => [
    [normalizeZh(LEGAL_BASIS[k].label), k] as const,
    [normalizeZh(k), k] as const,
  ]),
  [normalizeZh('未查證'), 'unknown'],
]);

const ALIAS_SPLIT_RE = /[,、;；，]/;

/** 名稱、地址等單行欄位不能有的字元：換行、Tab 與其他控制字元 */
function hasLineBreakOrControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

function parseNumber(cell: string): number | null {
  const t = toHalfWidth(cell).trim();
  if (!NUMBER_RE.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

function decimalsOf(cell: string): number {
  const t = toHalfWidth(cell).trim();
  const dot = t.indexOf('.');
  return dot < 0 ? 0 : t.length - dot - 1;
}

/** TWD97 二度分帶（本島，EPSG:3826）大約的範圍（含蘭嶼、綠島）；伺服器換算後還會再檢查是不是在臺灣 */
function looksLikeTwd97(x: number, y: number): boolean {
  return x >= 100000 && x <= 400000 && y >= 2400000 && y <= 2850000;
}

type CoordResult =
  | { ok: true; kind: 'wgs84'; lng: number; lat: number; coarse: boolean }
  | { ok: true; kind: 'twd97'; x: number; y: number }
  | { ok: false; error: string };

function checkCoords(lngCell: string, latCell: string): CoordResult {
  const lngText = lngCell.trim();
  const latText = latCell.trim();
  if (!lngText && !latText) return { ok: false, error: '缺少座標（經度、緯度）' };
  if (!lngText) return { ok: false, error: '缺少經度' };
  if (!latText) return { ok: false, error: '缺少緯度' };
  const a = parseNumber(lngText);
  const b = parseNumber(latText);
  if (a === null || b === null) {
    return { ok: false, error: `${a === null ? '經度' : '緯度'}要是數字（例：經度 120.684400、緯度 24.147700）` };
  }
  if (isInTaiwanBounds(a, b)) {
    return {
      ok: true,
      kind: 'wgs84',
      lng: roundVenueCoord(a),
      lat: roundVenueCoord(b),
      coarse: decimalsOf(lngText) < 4 || decimalsOf(latText) < 4,
    };
  }
  if (isInTaiwanBounds(b, a)) return { ok: false, error: '經度和緯度好像寫反了（臺灣的經度約 120、緯度約 24）' };
  if (looksLikeTwd97(a, b)) return { ok: true, kind: 'twd97', x: a, y: b };
  if (looksLikeTwd97(b, a)) {
    return { ok: false, error: 'TWD97 座標的 X、Y 好像寫反了（X 約 15–35 萬填在「經度」欄，Y 約 242–280 萬填在「緯度」欄）' };
  }
  return {
    ok: false,
    error: '座標不在臺灣：經度要在 118–122.5、緯度在 21.5–26.5 之間（或填 TWD97 二度分帶的 X、Y 公尺座標）',
  };
}

function cellOf(record: CsvRecord, map: VenueHeaderMap, field: VenueImportField): string {
  const i = map.index[field];
  return i === undefined ? '' : (record.cells[i] ?? '');
}

/** 檢查一列，回傳要送出的內容或這一列所有的問題（一次列完，不用改一個錯再跑一次） */
export function checkVenueRow(record: CsvRecord, map: VenueHeaderMap): VenueRowCheck {
  const errors: string[] = [];
  const cell = (f: VenueImportField) => cellOf(record, map, f).trim();

  if (record.cells.slice(map.width).some((c) => c.trim() !== '')) {
    errors.push('這一列的格子比標題多（可能某一格有逗號，卻沒有用雙引號包起來）');
  }

  const name = cell('name');
  if (!name) errors.push('缺少名稱');
  else if (hasLineBreakOrControl(name)) errors.push('名稱不能有換行');
  else if (charCount(name) > VENUE_IMPORT_LIMITS.name) {
    errors.push(`名稱超過 ${VENUE_IMPORT_LIMITS.name} 字（現在 ${charCount(name)} 字）`);
  }

  const raw: VenueImportRow['raw'] = { name };

  const kindText = cell('venueKind');
  if (kindText) {
    const kind = KIND_BY_KEY.get(normalizeZh(kindText));
    if (kind) raw.venue_kind = kind;
    else errors.push(`類型「${kindText}」看不懂，可以填：${KIND_LABELS.join('、')}`);
  }

  const legalText = cell('legalBasis');
  if (legalText) {
    const legal = LEGAL_BY_KEY.get(normalizeZh(legalText));
    if (legal) raw.legal_basis = legal;
    else errors.push(`合法性「${legalText}」看不懂，可以填：${LEGAL_LABELS.join('、')}、未查證`);
  }

  const textFields = [
    ['address', '地址', VENUE_IMPORT_LIMITS.address],
    ['managerOrg', '管理或主辦單位', VENUE_IMPORT_LIMITS.managerOrg],
  ] as const;
  for (const [field, label, max] of textFields) {
    const v = cell(field);
    if (!v) continue;
    if (hasLineBreakOrControl(v)) errors.push(`${label}不能有換行`);
    else if (charCount(v) > max) errors.push(`${label}超過 ${max} 字（現在 ${charCount(v)} 字）`);
    else if (field === 'address') raw.address = v;
    else raw.manager_org = v;
  }

  const aliasText = cell('aliases');
  if (aliasText) {
    const aliases = [...new Set(aliasText.split(ALIAS_SPLIT_RE).map((a) => a.trim()).filter((a) => a !== ''))];
    if (aliases.some(hasLineBreakOrControl)) errors.push('別名不能有換行');
    else if (aliases.length > VENUE_IMPORT_LIMITS.aliasCount) {
      errors.push(`別名最多 ${VENUE_IMPORT_LIMITS.aliasCount} 個（現在 ${aliases.length} 個）`);
    } else if (aliases.some((a) => charCount(a) > VENUE_IMPORT_LIMITS.alias)) {
      errors.push(`每個別名最多 ${VENUE_IMPORT_LIMITS.alias} 字`);
    } else if (aliases.length > 0) raw.aliases = aliases;
  }

  const urlFields = [
    ['websiteUrl', '官方網站', 'website_url'],
    ['socialUrl', '社群專頁', 'social_url'],
  ] as const;
  for (const [field, label, key] of urlFields) {
    const v = cell(field);
    if (!v) continue;
    if (isSafeHttpsUrl(v)) raw[key] = v;
    else errors.push(`${label}要以 https:// 開頭、不能有空白或帳號密碼`);
  }

  const coords = checkCoords(cellOf(record, map, 'lng'), cellOf(record, map, 'lat'));
  if (!coords.ok) errors.push(coords.error);

  if (errors.length > 0 || !coords.ok) return { ok: false, rowNo: record.rowNo, name, errors };

  const payload: VenueImportRow = { row_no: record.rowNo, raw };
  if (coords.kind === 'wgs84') {
    raw.lng = coords.lng;
    raw.lat = coords.lat;
    return {
      ok: true,
      rowNo: record.rowNo,
      name,
      coordKind: 'wgs84',
      point: { lng: coords.lng, lat: coords.lat },
      coarse: coords.coarse,
      payload,
    };
  }
  payload.source_crs = 3826;
  payload.raw_x = coords.x;
  payload.raw_y = coords.y;
  return { ok: true, rowNo: record.rowNo, name, coordKind: 'twd97', point: null, coarse: false, payload };
}

/** 匯入前就擋下的列（或伺服器記下的錯誤列）：列號、名稱、原因 */
export interface ImportIssue {
  rowNo: number;
  name: string;
  message: string;
}

export interface VenuePreviewRow {
  rowNo: number;
  name: string;
  ok: boolean;
  /** 可以匯入：座標與類型；有問題：原因 */
  detail: string;
  point: LngLat | null;
}

export interface VenueImportPlan {
  /** 資料列數（不含標題與空白列） */
  totalRows: number;
  /** 可以匯入的列（照列號排） */
  rows: VenueImportRow[];
  /** 匯入前就擋下的列 */
  issues: ImportIssue[];
  /** 座標小數不到 4 位的列數（會匯入，提醒之後確認位置） */
  coarseRows: number;
  wgs84Rows: number;
  twd97Rows: number;
  /** 不會匯入的欄位 */
  ignoredColumns: string[];
  /** 前 20 列（含有問題的） */
  preview: VenuePreviewRow[];
}

function previewDetail(check: Extract<VenueRowCheck, { ok: true }>): string {
  const kind = check.payload.raw.venue_kind ? VENUE_KINDS[check.payload.raw.venue_kind].label : '其他';
  const p = check.point;
  if (!p) return `${kind}・TWD97 X ${check.payload.raw_x}、Y ${check.payload.raw_y}`;
  return `${kind}・${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}${check.coarse ? '（座標不夠精確）' : ''}`;
}

export type VenueImportPlanResult = { ok: true; plan: VenueImportPlan } | { ok: false; message: string };

/** 整個檔案 → 匯入計畫（parseCsv 的結果：標題與資料列） */
export function planVenueImport(header: readonly string[], records: readonly CsvRecord[]): VenueImportPlanResult {
  const mapped = mapVenueHeader(header);
  if (!mapped.ok) return mapped;
  const plan: VenueImportPlan = {
    totalRows: records.length,
    rows: [],
    issues: [],
    coarseRows: 0,
    wgs84Rows: 0,
    twd97Rows: 0,
    ignoredColumns: mapped.map.ignored,
    preview: [],
  };
  for (const record of records) {
    const check = checkVenueRow(record, mapped.map);
    if (check.ok) {
      plan.rows.push(check.payload);
      if (check.coarse) plan.coarseRows += 1;
      if (check.coordKind === 'wgs84') plan.wgs84Rows += 1;
      else plan.twd97Rows += 1;
    } else {
      plan.issues.push({ rowNo: check.rowNo, name: check.name, message: check.errors.join('；') });
    }
    if (plan.preview.length < IMPORT_PREVIEW_ROWS) {
      plan.preview.push(
        check.ok
          ? { rowNo: check.rowNo, name: check.name, ok: true, detail: previewDetail(check), point: check.point }
          : { rowNo: check.rowNo, name: check.name, ok: false, detail: check.errors.join('；'), point: null },
      );
    }
  }
  return { ok: true, plan };
}

/** CSV 文字（已經過 decodeCsvBytes）→ 匯入計畫；整個檔案的問題（引號沒成對、太多列、欄位對不上）回傳白話說明 */
export function prepareVenueImport(text: string): VenueImportPlanResult {
  const parsed = parseCsv(text, IMPORT_MAX_ROWS);
  if (!parsed.ok) return { ok: false, message: csvParseProblemMessage(parsed) };
  return planVenueImport(parsed.header, parsed.rows);
}

export interface VenuePlanSummary {
  /** 「共 120 列：可以匯入 117 列、有問題 3 列（不會匯入）」 */
  headline: string;
  /** 要注意的事（座標不夠精確、TWD97、不會匯入的欄位、地圖只畫一部分） */
  notes: string[];
  canImport: boolean;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** 預覽的摘要（mapPointCount：地圖上畫了幾個點） */
export function venuePlanSummary(plan: VenueImportPlan, mapPointCount: number): VenuePlanSummary {
  const ok = plan.rows.length;
  const bad = plan.issues.length;
  const headline =
    ok === 0
      ? `共 ${fmt(plan.totalRows)} 列，沒有可以匯入的列（原因列在下面）`
      : `共 ${fmt(plan.totalRows)} 列：可以匯入 ${fmt(ok)} 列${bad > 0 ? `、有問題 ${fmt(bad)} 列（不會匯入）` : ''}`;
  const notes: string[] = [];
  if (plan.coarseRows > 0) {
    notes.push(`${fmt(plan.coarseRows)} 列的座標小數不到 4 位（誤差可能超過 10 公尺），匯入後記得在場地管理頁確認位置。`);
  }
  if (plan.twd97Rows > 0) {
    notes.push(`${fmt(plan.twd97Rows)} 列是 TWD97 座標，匯入時才換算成經緯度，地圖上先畫不出來。`);
  }
  if (plan.ignoredColumns.length > 0) notes.push(`這些欄位不會匯入：${plan.ignoredColumns.join('、')}。`);
  if (mapPointCount < plan.wgs84Rows) notes.push(`地圖只畫前 ${fmt(mapPointCount)} 個場地。`);
  return { headline, notes, canImport: ok > 0 };
}

/** 列號 → 名稱（匯入結果用；從「最近的匯入」打開時沒有檔案，給 null 得到空的對照表） */
export function importRowNames(plan: VenueImportPlan | null): Map<number, string> {
  return new Map((plan?.rows ?? []).map((r) => [r.row_no, r.raw.name]));
}

/** 預覽地圖最多畫幾個點（與公開地圖的標記上限相同，畫太多手機會卡） */
export const IMPORT_MAP_MAX_POINTS = 150;

export interface ImportMapPoint extends LngLat {
  rowNo: number;
  name: string;
}

/**
 * 預覽地圖的點：可以匯入、而且是經緯度的列（照列號，最多 150 個）。
 * TWD97 的列要等伺服器換算才知道經緯度，匯入前畫不出來。
 */
export function importMapPoints(plan: VenueImportPlan, max: number = IMPORT_MAP_MAX_POINTS): ImportMapPoint[] {
  const out: ImportMapPoint[] = [];
  for (const r of plan.rows) {
    if (out.length >= max) break;
    const { lng, lat } = r.raw;
    if (lng !== undefined && lat !== undefined) out.push({ rowNo: r.row_no, name: r.raw.name, lng, lat });
  }
  return out;
}

/** 每 200 列一批（admin_import_rows 一次最多 200 個元素） */
export function chunkRows<T>(rows: readonly T[], size: number = IMPORT_CHUNK_ROWS): T[][] {
  // Math.max(1, NaN) 是 NaN，迴圈會只切出一個空批次：不是正數的大小一律當 1
  const n = Number.isFinite(size) && size >= 1 ? Math.floor(size) : 1;
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += n) out.push(rows.slice(i, i + n));
  return out;
}
