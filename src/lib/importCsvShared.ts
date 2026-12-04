/**
 * CSV 匯入三種資料（場地、營業時段、攤位費）共用的部分（純函式）：
 * 欄位名稱比對、標題對應、場地欄位（代碼／名稱／行政區）、適用期間的擋法、預覽列。
 * 各自的規則在 importVenueCsv.ts、importSessionCsv.ts、importFeeCsv.ts。
 *
 * 場地欄位的規則和伺服器 private.import_resolve_venue（migration 20261204000002）相同：
 * 代碼（或 uuid）優先、名稱拿來核對；沒有代碼就用名稱＋選填的行政區找。手機上只擋看得出來的問題
 * （沒填、太長、有換行），找不到、同名不只一個要等伺服器找過才知道。
 */
import { charCount } from '@/lib/adminVenue';
import type { CsvRecord } from '@/lib/csvParse';
import { toHalfWidth } from '@/lib/halfWidth';
import { normalizeZh } from '@/lib/normalizeZh';

export interface ImportColumn<F extends string> {
  field: F;
  /** 範本上的欄位名稱 */
  label: string;
  /** 標題列一定要有這一欄（場地欄位另外檢查：代碼、名稱至少一欄） */
  required: boolean;
  /** 也認得的其他寫法（政府開放資料、英文欄位名、手打的簡寫） */
  aliases: readonly string[];
  /** 匯入說明上這一欄怎麼填 */
  hint: string;
}

/** 欄位名稱比對用：去掉括號裡的說明、星號，再用搜尋的正規化（全形半形、大小寫、台臺、空白與標點） */
export function headerKey(raw: string): string {
  return normalizeZh(toHalfWidth(raw).replace(/\([^)]*\)/g, '').replace(/\*/g, ''));
}

export interface HeaderMap<F extends string> {
  /** 欄位 → 檔案裡的第幾欄（0 起算） */
  index: Partial<Record<F, number>>;
  /** 不會匯入的欄位（不認得的、重複的），照檔案裡的寫法 */
  ignored: string[];
  /** 標題的欄數（資料列多出來的格子要檢查） */
  width: number;
}

/** 標題列 → 欄位位置。同一個欄位出現兩次時用第一個，後面的列為不匯入（不猜哪一個才對） */
export function mapHeader<F extends string>(
  header: readonly string[],
  columns: readonly ImportColumn<F>[],
): HeaderMap<F> {
  const byKey = new Map<string, F>(
    columns.flatMap((c) => [c.label, ...c.aliases].map((a) => [headerKey(a), c.field] as const)),
  );
  const index: Partial<Record<F, number>> = {};
  const ignored: string[] = [];
  header.forEach((raw, i) => {
    const name = raw.trim();
    if (!name) return; // 試算表多出來的空白欄
    const field = byKey.get(headerKey(name));
    if (field !== undefined && index[field] === undefined) index[field] = i;
    else if (!ignored.includes(name)) ignored.push(name);
  });
  return { index, ignored, width: header.length };
}

export function cellOf<F extends string>(record: CsvRecord, map: HeaderMap<F>, field: F): string {
  const i = map.index[field];
  return i === undefined ? '' : (record.cells[i] ?? '');
}

/** 資料列的格子比標題多、而且多出來的有字（多半是某一格有逗號卻沒有用雙引號包起來） */
export function hasExtraCells(record: CsvRecord, width: number): boolean {
  return record.cells.slice(width).some((c) => c.trim() !== '');
}

export const EXTRA_CELLS_MESSAGE = '這一列的格子比標題多（可能某一格有逗號，卻沒有用雙引號包起來）';

/** 單行欄位不能有的字元：換行、Tab 與其他控制字元（逐字比對，不用含控制字元的正規表示式） */
export function hasLineBreakOrControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

/**
 * 多行欄位（備註、限制）不能有的字元：換行、Tab 以外的控制字元。
 * NUL（U+0000）資料庫存不進去，會讓整批上傳失敗（不是只有那一列），一定要在手機上擋下。
 */
export function hasBadControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) return true;
  }
  return false;
}

/** 匯入前就擋下的列（或伺服器記下的錯誤列）：列號、名稱、原因 */
export interface ImportIssue {
  rowNo: number;
  /**
   * 這一筆在檔案裡的每一列（攤位費一個方案好幾列；只有一列時不填）。rowNo 是其中的第一列，
   * 也是送給伺服器的列號
   */
  rowNos?: readonly number[];
  name: string;
  message: string;
}

/** 列號清單 → 「2–4、7」（連續的列用範圍；不用「-」：Excel 會把 2-4 當成日期） */
export function rowNosText(rowNos: readonly number[]): string {
  const sorted = [...new Set(rowNos)].sort((a, b) => a - b);
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === (sorted[j] as number) + 1) j += 1;
    parts.push(j === i ? String(sorted[i]) : `${sorted[i]}–${sorted[j]}`);
    i = j + 1;
  }
  return parts.join('、');
}

/** 畫面與分享檔上的列號：「5」或「2–4」 */
export function issueRowsText(i: Pick<ImportIssue, 'rowNo' | 'rowNos'>): string {
  return i.rowNos && i.rowNos.length > 1 ? rowNosText(i.rowNos) : String(i.rowNo);
}

/** 預覽的一列（場地的預覽另外帶座標） */
export interface ImportPreviewRow {
  rowNo: number;
  name: string;
  ok: boolean;
  /** 可以匯入：會存成什麼樣子；有問題：原因 */
  detail: string;
}

export const fmtCount = (n: number): string => n.toLocaleString('en-US');

/** 預覽上方的摘要 */
export interface ImportPlanSummary {
  /** 「共 120 列：可以匯入 117 列、有問題 3 列（不會匯入）」 */
  headline: string;
  /** 要注意的事 */
  notes: string[];
  canImport: boolean;
}

/** 一次最多 1,000 列（APP_SPEC 驗收：1,000 列分 5 批） */
export const IMPORT_MAX_ROWS = 1000;
/** 每批上傳的列數（admin_import_rows 一次最多 200 個元素） */
export const IMPORT_CHUNK_ROWS = 200;
/** 預覽前幾列（APP_SPEC §4.10 匯入流程第 3 點） */
export const IMPORT_PREVIEW_ROWS = 20;

/** 每 200 列一批（admin_import_rows 一次最多 200 個元素） */
export function chunkRows<T>(rows: readonly T[], size: number = IMPORT_CHUNK_ROWS): T[][] {
  // Math.max(1, NaN) 是 NaN，迴圈會只切出一個空批次：不是正數的大小一律當 1
  const n = Number.isFinite(size) && size >= 1 ? Math.floor(size) : 1;
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += n) out.push(rows.slice(i, i + n));
  return out;
}

// ---------------------------------------------------------------------------
// 場地欄位（營業時段、攤位費）
// ---------------------------------------------------------------------------

export type VenueRefField = 'venueCode' | 'venueName' | 'district';

/** 與伺服器 private.import_resolve_venue 相同的上限 */
export const VENUE_REF_LIMITS = { name: 100, district: 40, code: 40 } as const;

/** 營業時段、攤位費的檔案前 3 欄（與 CSV 匯出的欄位名稱相同） */
export const VENUE_REF_COLUMNS: readonly ImportColumn<VenueRefField>[] = [
  {
    field: 'venueCode',
    label: '場地代碼',
    required: false,
    aliases: ['代碼', '場地id', 'venue_short_id', 'short_id', 'venue_id'],
    hint: '場地管理頁、CSV 匯出檔上的代碼；有代碼就用代碼找場地（代碼和名稱至少填一個）',
  },
  {
    field: 'venueName',
    label: '場地名稱',
    required: false,
    aliases: ['名稱', '場地', '市場名稱', 'venue_name'],
    hint: '沒有代碼時用名稱找場地（別名也認得）；同時有代碼時拿來核對，對不上就不匯入',
  },
  {
    field: 'district',
    label: '行政區',
    required: false,
    aliases: ['區', '鄉鎮市區', '區域', 'district', 'district_name'],
    hint: '例：西屯區、臺中市西屯區；同名的場地不只一個時要填',
  },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 送給伺服器的場地鍵（空白的格子不送） */
export interface VenueRefPayload {
  venue_id?: string;
  venue_short_id?: string;
  venue_name?: string;
  district_name?: string;
}

export type VenueRefCheck =
  | {
      ok: true;
      ref: VenueRefPayload;
      /** 畫面上的稱呼：名稱，沒有名稱就用代碼 */
      label: string;
      /**
       * 「同一個場地」的比對鍵（攤位費把同一個方案的幾列合在一起用）：有代碼用代碼（大小寫不拘），
       * 沒有代碼用名稱＋行政區（normalizeZh，和伺服器比對名稱的方式相同）
       */
      key: string;
    }
  | { ok: false; label: string; errors: string[] };

/** 場地代碼、名稱、行政區三格 → 要送的鍵或問題 */
export function checkVenueRef(codeCell: string, nameCell: string, districtCell: string): VenueRefCheck {
  const code = codeCell.trim();
  const name = nameCell.trim();
  const district = districtCell.trim();
  const label = name || code;
  const errors: string[] = [];

  if (!code && !name) errors.push('缺少場地：請填「場地代碼」或「場地名稱」');
  if (code && (/\s/.test(code) || hasLineBreakOrControl(code))) errors.push('場地代碼不能有空白或換行');
  else if (charCount(code) > VENUE_REF_LIMITS.code) errors.push('場地代碼太長，請確認是不是填到別的欄位');
  if (name && hasLineBreakOrControl(name)) errors.push('場地名稱不能有換行');
  else if (charCount(name) > VENUE_REF_LIMITS.name) {
    errors.push(`場地名稱超過 ${VENUE_REF_LIMITS.name} 字（現在 ${charCount(name)} 字）`);
  }
  if (district && hasLineBreakOrControl(district)) errors.push('行政區不能有換行');
  else if (charCount(district) > VENUE_REF_LIMITS.district) {
    errors.push(`行政區超過 ${VENUE_REF_LIMITS.district} 字（例：西屯區、臺中市西屯區）`);
  }
  if (errors.length > 0) return { ok: false, label, errors };

  const ref: VenueRefPayload = {};
  if (code) {
    // 匯出檔的代碼是短代碼；Dashboard 時代的檔案可能是 uuid，伺服器兩種都收
    if (UUID_RE.test(code)) ref.venue_id = code.toLowerCase();
    else ref.venue_short_id = code;
  }
  if (name) ref.venue_name = name;
  if (district) ref.district_name = district;
  const key = code ? `code:${code.toLowerCase()}` : `name:${normalizeZh(name)}@${normalizeZh(district)}`;
  return { ok: true, ref, label, key };
}

// ---------------------------------------------------------------------------
// 適用期間（CSV 匯出檔的「適用起日」「適用迄日」「狀態」）
// ---------------------------------------------------------------------------

export type PeriodField = 'validFrom' | 'validUntil' | 'periodState';

/**
 * 匯出檔才有的 3 欄：不會匯入，只用來擋掉不該新增的列。
 * 匯入的營業時段沒有期間限制、攤位費從今天起（與 App 表單相同），所以已經結束、還沒開始、
 * 有結束日的列照原樣匯入會變成「現在有效」的資料，一律不匯入。
 */
export const PERIOD_COLUMNS: readonly ImportColumn<PeriodField>[] = [
  { field: 'validFrom', label: '適用起日', required: false, aliases: ['起日', '開始日', 'valid_from'], hint: '' },
  { field: 'validUntil', label: '適用迄日', required: false, aliases: ['迄日', '結束日', 'valid_until'], hint: '' },
  { field: 'periodState', label: '狀態', required: false, aliases: ['status'], hint: '' },
];

const DATE_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;

/** '2026-12-04'、'2026/12/4'（Excel 會改成這樣）→ 'YYYY-MM-DD'；看不懂回傳 null */
export function parseDateCell(cell: string): string | null {
  const m = DATE_RE.exec(toHalfWidth(cell).trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * 適用期間的問題（空陣列＝可以匯入）。today 是台灣日期 'YYYY-MM-DD'。
 * what：「時段」或「方案」（訊息用）；endHint：要結束或修改時去哪裡做。
 */
export function periodErrors(
  cells: { validFrom: string; validUntil: string; periodState: string },
  today: string,
  what: '時段' | '方案',
  endHint: string,
): string[] {
  const errors: string[] = [];
  const state = cells.periodState.trim();
  const fromText = cells.validFrom.trim();
  const untilText = cells.validUntil.trim();

  if (state === '已結束') return [`這個${what}已經結束（狀態：已結束），匯入只新增現行的${what}`];
  if (state === '還沒開始') {
    return [`這個${what}還沒開始（狀態：還沒開始）；匯入的${what}會從今天起有效，請等開始那天再匯入，或到場地管理頁處理`];
  }
  if (state && state !== '現行') errors.push(`狀態「${state}」看不懂（匯出檔的寫法是現行、已結束、還沒開始；這一欄不會匯入，可以清空）`);

  if (untilText) {
    // 攤位費一個方案可能有好幾列（一個費用項目一列）
    errors.push(`有填適用迄日：匯入的${what}沒有結束日，${what === '時段' ? '這一列' : '這個方案'}不匯入（${endHint}）`);
  }
  if (fromText) {
    const from = parseDateCell(fromText);
    if (!from) errors.push(`適用起日「${fromText}」看不懂（這一欄不會匯入，可以清空，或寫成 2026-12-04）`);
    else if (from > today) {
      errors.push(`適用起日 ${from} 還沒到；匯入的${what}會從今天起有效，請等那天再匯入，或到場地管理頁處理`);
    }
  }
  return errors;
}
