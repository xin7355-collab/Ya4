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
 *   澎湖、金門、馬祖用的是另一個分帶（3825），數字範圍和本島重疊分不出來，所以不支援：這三個縣市請填經緯度
 *   （ADR-0019 全國開放後仍是已知限制；Claude 直接寫入的寫入包同樣只收 3826，見 ADR-0017）。
 * - 匯入的場地一律是草稿、待驗證（伺服器決定）；類型空白＝其他、合法性空白＝未查證（資料表預設值）。
 * - 名稱、地址、管理單位、別名不能有換行（伺服器沒有擋，這裡多擋：一格裡有換行多半是複製貼上的意外）。
 * - 電話：管理或主辦單位的一支電話，規則與「新增場地」相同（src/lib/contactPhone.ts；伺服器
 *   private.import_clean_venue 用同一套 private.parse_contact_phone，migration 20261204000003），送統一寫法。
 *   2026-12-04 加的欄位；欄位用名稱對應，之前做的檔案沒有這一欄照樣可以匯入。
 * - 估計的位置（2026-12-06，migration 20261206000001、ADR-0014 補充二十四）：地址對不到門牌、只能用附近門牌
 *   推算位置的場地，座標填在「估計經度」「估計緯度」（可加「估計誤差（公尺）」），不填經度、緯度。
 *   送 location_estimated: true；伺服器存成 geocode＋「位置要確認」，確認位置（改位置或「位置沒錯」）之前不能發佈，
 *   疑似重複的範圍放寬到 3 公里。一列只能填一組座標（兩組都填看不出要用哪一個，不猜）。
 *   這三欄不在範本裡（VENUE_ESTIMATE_COLUMNS）：一般場地用不到，轉檔程式產生的檔案才有；欄位說明裡列出來。
 */
import { LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import { NEW_VENUE_LIMITS, charCount, isSafeHttpsUrl } from '@/lib/adminVenue';
import { roundVenueCoord, type LngLat } from '@/lib/coordsInput';
import { csvParseProblemMessage, parseCsv, toCsvText, type CsvRecord } from '@/lib/csvParse';
import { parseContactPhone } from '@/lib/contactPhone';
import { formatDistance, isInTaiwanBounds } from '@/lib/geo';
import { toHalfWidth } from '@/lib/halfWidth';
import {
  EXTRA_CELLS_MESSAGE,
  IMPORT_MAX_ROWS,
  IMPORT_PREVIEW_ROWS,
  cellOf,
  fmtCount,
  hasExtraCells,
  hasLineBreakOrControl,
  mapHeader,
  type HeaderMap,
  type ImportColumn,
  type ImportIssue,
  type ImportPlanSummary,
  type ImportPreviewRow,
} from '@/lib/importCsvShared';
import { normalizeZh } from '@/lib/normalizeZh';
import type { LegalBasis, VenueKind } from '@/types/domain';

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
  | 'contactPhone'
  | 'lng'
  | 'lat'
  | 'aliases'
  | 'websiteUrl'
  | 'socialUrl'
  | 'estLng'
  | 'estLat'
  | 'estError';

export type VenueImportColumn = ImportColumn<VenueImportField>;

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
    hint: `${LEGAL_LABELS.join('、')}；空白＝未查證（一樣可以發佈，場地頁標「合法性未查證」）`,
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
    field: 'contactPhone',
    label: '電話',
    required: false,
    aliases: ['聯絡電話', '電話號碼', '管理單位電話', '主辦單位電話', 'phone', 'tel', 'contact_phone'],
    hint: '管理或主辦單位的一支電話，例：04-2222-3333 轉 123',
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

/**
 * 估計的位置（見檔頭）：不在範本裡，欄位說明另外列。和經度、緯度一樣可以填 TWD97 二度分帶的 X、Y。
 * 不設 x、y 之類的簡寫：會和「經度」「緯度」的寫法搶同一個欄名。
 */
export const VENUE_ESTIMATE_COLUMNS: readonly VenueImportColumn[] = [
  {
    field: 'estLng',
    label: '估計經度',
    required: false,
    aliases: ['estimated_lng', 'estimated_longitude'],
    hint: '只知道大概位置時填這兩欄、經度緯度留空：匯入後標「位置要確認」，確認位置之前不能發佈',
  },
  {
    field: 'estLat',
    label: '估計緯度',
    required: false,
    aliases: ['estimated_lat', 'estimated_latitude'],
    hint: '和估計經度一起填；TWD97 二度分帶的 Y（公尺）也可以',
  },
  {
    field: 'estError',
    label: '估計誤差（公尺）',
    required: false,
    aliases: ['位置誤差', 'location_accuracy_m'],
    hint: '選填，0 到 50000 的整數：估計的位置大概差多遠，場地管理頁會寫出來',
  },
];

/** 範本的標題列（逗號分開，CSV 的第 1 列） */
export const VENUE_IMPORT_TEMPLATE_HEADER = VENUE_IMPORT_COLUMNS.map((c) => c.label).join(',');
/** 「分享範本檔」的內容：只有標題列（不放範例列，免得範例被當成真的場地匯入） */
export const VENUE_IMPORT_TEMPLATE_CSV = toCsvText([VENUE_IMPORT_COLUMNS.map((c) => c.label)]);
/** 「複製標題列」：用 Tab 分開，貼到試算表（Google 試算表、Numbers）的第 1 列會自動分成好幾欄 */
export const VENUE_IMPORT_HEADER_TSV = VENUE_IMPORT_COLUMNS.map((c) => c.label).join('\t');

export type VenueHeaderMap = HeaderMap<VenueImportField>;

export type VenueHeaderResult = { ok: true; map: VenueHeaderMap } | { ok: false; message: string };

const TEMPLATE_EXAMPLE = `第 1 列要是欄位名稱，例：${VENUE_IMPORT_TEMPLATE_HEADER}`;

const ALL_VENUE_COLUMNS: readonly VenueImportColumn[] = [...VENUE_IMPORT_COLUMNS, ...VENUE_ESTIMATE_COLUMNS];

export function mapVenueHeader(header: readonly string[]): VenueHeaderResult {
  const map = mapHeader(header, ALL_VENUE_COLUMNS);
  const { index } = map;
  if (index.name === undefined) return { ok: false, message: `找不到「名稱」欄。${TEMPLATE_EXAMPLE}` };
  const exactCols = index.lng !== undefined || index.lat !== undefined;
  const estCols = index.estLng !== undefined || index.estLat !== undefined;
  if (!exactCols && !estCols) {
    return { ok: false, message: `找不到座標欄：要有「經度」「緯度」兩欄（TWD97 座標用「X」「Y」）。${TEMPLATE_EXAMPLE}` };
  }
  if (exactCols && index.lng === undefined) {
    return { ok: false, message: '有「緯度」欄但找不到「經度」欄（TWD97 座標用「X」「Y」）。' };
  }
  if (exactCols && index.lat === undefined) {
    return { ok: false, message: '有「經度」欄但找不到「緯度」欄（TWD97 座標用「X」「Y」）。' };
  }
  if (estCols && index.estLng === undefined) return { ok: false, message: '有「估計緯度」欄但找不到「估計經度」欄。' };
  if (estCols && index.estLat === undefined) return { ok: false, message: '有「估計經度」欄但找不到「估計緯度」欄。' };
  return { ok: true, map };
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
    /** 統一寫法（04-2222-3333 轉 123） */
    contact_phone?: string;
    aliases?: string[];
    website_url?: string;
    social_url?: string;
    lng?: number;
    lat?: number;
    /** 位置是估計的（只送 true；伺服器存成 geocode＋位置要確認） */
    location_estimated?: true;
    /** 估計誤差（公尺，0–50000 的整數） */
    location_accuracy_m?: number;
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
      /** 經緯度小數不到 4 位（誤差可能超過 10 公尺）：可以匯入，提醒之後確認位置（估計的位置不算） */
      coarse: boolean;
      /** 座標填在估計經度、估計緯度 */
      estimated: boolean;
      /** 估計誤差（公尺）；沒填是 null */
      accuracyM: number | null;
      /** 電話是手機號碼：可以匯入，提醒要是管理或主辦單位公開的電話（同管理表單） */
      mobilePhone: boolean;
      payload: VenueImportRow;
    }
  | { ok: false; rowNo: number; name: string; errors: string[] };

const KIND_BY_KEY: ReadonlyMap<string, VenueKind> = new Map([
  ...(Object.keys(VENUE_KINDS) as VenueKind[]).flatMap((k) => [
    [normalizeZh(VENUE_KINDS[k].label), k] as const,
    [normalizeZh(k), k] as const,
  ]),
  [normalizeZh('公有零售市場'), 'public_market'],
  // 各縣市「民有市場名冊」的正式名稱（零售市場管理條例的用語）
  [normalizeZh('民有零售市場'), 'private_market'],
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

/**
 * 一組座標的檢查。p：欄名前面的字（估計經緯度是「估計」），錯誤訊息照檔案裡的欄名說。
 * 兩格都空白不在這裡判斷（checkVenueRow 先看這一列填的是哪一組）。
 */
function checkCoords(lngCell: string, latCell: string, p: '' | '估計'): CoordResult {
  const lngText = lngCell.trim();
  const latText = latCell.trim();
  if (!lngText) return { ok: false, error: `缺少${p}經度` };
  if (!latText) return { ok: false, error: `缺少${p}緯度` };
  const a = parseNumber(lngText);
  const b = parseNumber(latText);
  if (a === null || b === null) {
    return { ok: false, error: `${p}${a === null ? '經度' : '緯度'}要是數字（例：經度 120.684400、緯度 24.147700）` };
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
  if (isInTaiwanBounds(b, a)) {
    return { ok: false, error: `${p}經度和${p}緯度好像寫反了（臺灣的經度約 120、緯度約 24）` };
  }
  if (looksLikeTwd97(a, b)) return { ok: true, kind: 'twd97', x: a, y: b };
  if (looksLikeTwd97(b, a)) {
    return {
      ok: false,
      error: `TWD97 座標的 X、Y 好像寫反了（X 約 15–35 萬填在「${p}經度」欄，Y 約 242–280 萬填在「${p}緯度」欄）`,
    };
  }
  return {
    ok: false,
    error: `${p ? '估計的' : ''}座標不在臺灣：經度要在 118–122.5、緯度在 21.5–26.5 之間（或填 TWD97 二度分帶的 X、Y 公尺座標）`,
  };
}

/** 估計誤差的上限（公尺；與伺服器 admin_apply_import_batch 相同） */
export const ESTIMATE_ERROR_MAX_M = 50000;

export const VENUE_COORD_MESSAGES = {
  missing: '缺少座標（經度、緯度）',
  missingWithEstimate: '缺少座標（經度、緯度；只知道大概位置就填估計經度、估計緯度）',
  both: '經度、緯度和估計經度、估計緯度只能填一組：知道確切位置就清空估計的兩格，只知道大概位置就清空經度、緯度',
  errorWithoutEstimate: '估計誤差只配合估計經度、估計緯度：這一列填的是經度、緯度（確切位置），請清空估計誤差',
  errorRange: `估計誤差要是 0 到 ${ESTIMATE_ERROR_MAX_M} 的整數（公尺）`,
} as const;

const ACCURACY_RE = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;

/** 估計誤差：整數公尺（可以有千分位逗號，試算表常自動加上）；不是整數或超出範圍回傳 null */
function parseAccuracy(cell: string): number | null {
  const t = toHalfWidth(cell).trim();
  if (!ACCURACY_RE.test(t)) return null;
  const v = Number(t.replace(/,/g, ''));
  return Number.isSafeInteger(v) && v <= ESTIMATE_ERROR_MAX_M ? v : null;
}

/** 檢查一列，回傳要送出的內容或這一列所有的問題（一次列完，不用改一個錯再跑一次） */
export function checkVenueRow(record: CsvRecord, map: VenueHeaderMap): VenueRowCheck {
  const errors: string[] = [];
  const cell = (f: VenueImportField) => cellOf(record, map, f).trim();

  if (hasExtraCells(record, map.width)) errors.push(EXTRA_CELLS_MESSAGE);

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

  // 一格裡的換行、多餘空白由 parseContactPhone 整理（換行隔開的兩支電話會被認成「只能一支」）；
  // 訊息與伺服器相同，去掉句號才好和這一列其他問題用「；」接在一起
  const phone = parseContactPhone(cell('contactPhone'));
  if (phone.kind === 'ok') raw.contact_phone = phone.phone.text;
  else if (phone.kind === 'invalid') errors.push(phone.message.replace(/。$/, ''));

  // 座標：經度緯度（確切位置）或估計經度緯度，一列只能填一組（見檔頭）
  const hasExact = cell('lng') !== '' || cell('lat') !== '';
  const hasEst = cell('estLng') !== '' || cell('estLat') !== '';
  const estimated = hasEst && !hasExact;
  let coords: CoordResult;
  if (hasExact && hasEst) coords = { ok: false, error: VENUE_COORD_MESSAGES.both };
  else if (estimated) coords = checkCoords(cell('estLng'), cell('estLat'), '估計');
  else if (hasExact) coords = checkCoords(cell('lng'), cell('lat'), '');
  else {
    const withEstimate = map.index.estLng !== undefined;
    coords = { ok: false, error: withEstimate ? VENUE_COORD_MESSAGES.missingWithEstimate : VENUE_COORD_MESSAGES.missing };
  }
  if (!coords.ok) errors.push(coords.error);

  // 估計誤差：只有估計的位置才填（兩組都填、都沒填時座標的訊息已經說了，不再多一條）
  let accuracyM: number | null = null;
  const accuracyText = cell('estError');
  if (accuracyText) {
    if (estimated) {
      accuracyM = parseAccuracy(accuracyText);
      if (accuracyM === null) errors.push(VENUE_COORD_MESSAGES.errorRange);
    } else if (hasExact && !hasEst) errors.push(VENUE_COORD_MESSAGES.errorWithoutEstimate);
  }

  if (errors.length > 0 || !coords.ok) return { ok: false, rowNo: record.rowNo, name, errors };

  if (estimated) {
    raw.location_estimated = true;
    if (accuracyM !== null) raw.location_accuracy_m = accuracyM;
  }
  const payload: VenueImportRow = { row_no: record.rowNo, raw };
  const mobilePhone = phone.kind === 'ok' && phone.phone.mobile;
  const common = { ok: true as const, rowNo: record.rowNo, name, estimated, accuracyM, mobilePhone, payload };
  if (coords.kind === 'wgs84') {
    raw.lng = coords.lng;
    raw.lat = coords.lat;
    return {
      ...common,
      coordKind: 'wgs84',
      point: { lng: coords.lng, lat: coords.lat },
      // 估計的位置本來就不準，不再提醒小數位數
      coarse: coords.coarse && !estimated,
    };
  }
  payload.source_crs = 3826;
  payload.raw_x = coords.x;
  payload.raw_y = coords.y;
  return { ...common, coordKind: 'twd97', point: null, coarse: false };
}

export interface VenuePreviewRow extends ImportPreviewRow {
  /** 可以匯入、而且是經緯度的列才有（預覽地圖用） */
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
  /** 電話是手機號碼的列數（會匯入，提醒要是單位公開的電話） */
  mobileRows: number;
  /** 位置是估計的列數（會匯入成「位置要確認」，確認位置之前不能發佈） */
  estimatedRows: number;
  wgs84Rows: number;
  twd97Rows: number;
  /** 不會匯入的欄位 */
  ignoredColumns: string[];
  /** 前 20 列（含有問題的） */
  preview: VenuePreviewRow[];
}

/** 「誤差約 300 公尺」「誤差約 1.5 公里」 */
export function estimateErrorText(accuracyM: number): string {
  return `誤差約 ${formatDistance(accuracyM)}`;
}

function previewDetail(check: Extract<VenueRowCheck, { ok: true }>): string {
  const kind = check.payload.raw.venue_kind ? VENUE_KINDS[check.payload.raw.venue_kind].label : '其他';
  const p = check.point;
  const est = check.estimated ? '估計位置 ' : '';
  const accuracy = check.accuracyM !== null ? `（${estimateErrorText(check.accuracyM)}）` : '';
  if (!p) return `${kind}・${est}TWD97 X ${check.payload.raw_x}、Y ${check.payload.raw_y}${accuracy}`;
  return `${kind}・${est}${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}${check.coarse ? '（座標不夠精確）' : accuracy}`;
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
    mobileRows: 0,
    estimatedRows: 0,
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
      if (check.mobilePhone) plan.mobileRows += 1;
      if (check.estimated) plan.estimatedRows += 1;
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

/** 預覽的摘要（mapPointCount：地圖上畫了幾個點） */
export function venuePlanSummary(plan: VenueImportPlan, mapPointCount: number): ImportPlanSummary {
  const ok = plan.rows.length;
  const bad = plan.issues.length;
  const headline =
    ok === 0
      ? `共 ${fmtCount(plan.totalRows)} 列，沒有可以匯入的列（原因列在下面）`
      : `共 ${fmtCount(plan.totalRows)} 列：可以匯入 ${fmtCount(ok)} 列${bad > 0 ? `、有問題 ${fmtCount(bad)} 列（不會匯入）` : ''}`;
  const notes: string[] = [];
  if (plan.coarseRows > 0) {
    notes.push(`${fmtCount(plan.coarseRows)} 列的座標小數不到 4 位（誤差可能超過 10 公尺），匯入後記得在場地管理頁確認位置。`);
  }
  if (plan.estimatedRows > 0) {
    notes.push(
      `${fmtCount(plan.estimatedRows)} 列的位置是估計的：匯入後標「位置要確認」，` +
        '要在場地管理頁用「改位置」放到正確的地方（或確認沒錯後按「位置沒錯」）才能發佈。',
    );
  }
  if (plan.twd97Rows > 0) {
    notes.push(`${fmtCount(plan.twd97Rows)} 列是 TWD97 座標，匯入時才換算成經緯度，地圖上先畫不出來。`);
  }
  if (plan.mobileRows > 0) {
    notes.push(
      `${fmtCount(plan.mobileRows)} 列的電話是手機號碼：請確認是管理或主辦單位公開的電話（不能放個人攤商的電話）。`,
    );
  }
  if (plan.ignoredColumns.length > 0) notes.push(`這些欄位不會匯入：${plan.ignoredColumns.join('、')}。`);
  if (mapPointCount < plan.wgs84Rows) notes.push(`地圖只畫前 ${fmtCount(mapPointCount)} 個場地。`);
  return { headline, notes, canImport: ok > 0 };
}

/** 位置是估計的列號（匯入結果的提醒用；從「最近的匯入」打開時沒有檔案，給 null 得到空的集合） */
export function estimatedImportRowNos(plan: VenueImportPlan | null): ReadonlySet<number> {
  return new Set((plan?.rows ?? []).filter((r) => r.raw.location_estimated === true).map((r) => r.row_no));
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
