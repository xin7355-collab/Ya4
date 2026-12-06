/**
 * App「CSV 匯入」：資料來源表單、伺服器回傳的解析、分批上傳與套用、結果與「最近的匯入」（純函式）。
 * 場地、營業時段、攤位費三種資料共用；不同的地方（每次幾列、「疑似重複」或「已經有」、新增的資料是草稿
 * 還是待驗證）在 ENTITY_WORDS 與 IMPORT_BATCH_ROWS。
 *
 * 伺服器（DATABASE.md §5.4、§6.7；migration 20261203000014、20261204000002）：
 *   admin_start_import（同一個交易建資料來源與批次）→ admin_import_rows（每批 ≤ 200 列）
 *   → admin_apply_import_batch（重複到剩 0 列）→ admin_get_import_batch（錯誤列）；
 *   「最近的匯入」admin_list_import_batches、「放棄這次匯入」admin_cancel_import_batch。
 *
 * 斷線時怎麼辦（不自動重試：上傳與套用都不是冪等的，靠伺服器的狀態接著做）：
 * - 上傳：一批是一個交易，要嘛整批寫入、要嘛都沒有。重送時遇到「列號重複」（23505）＝這一批其實已經上傳了，
 *   直接接下一批，不會重複寫入。
 * - 套用：伺服器只處理還沒處理的列，重送是安全的；遇到「已經結束」（PT409）＝上一次其實已經套用完了。
 * - 進度用伺服器回傳的「還剩幾列」算，不自己累加（回應在半路斷掉時，自己加的數字會少算）。
 * - App 被關掉：上傳到一半的批次（uploaded）只能放棄後重新匯入（不知道檔案傳了多少）；
 *   開始套用的批次（applying）上傳一定已經完成，可以從「最近的匯入」繼續或停止。
 */
import { OGDL_LICENSE_NAME } from '@/constants/attribution';
import { KNOWN_OPEN_DATASETS, type KnownOpenDataset } from '@/constants/openDataSources';
import { AdminApiError, adminErrorInfo, type AdminErrorInfo } from '@/lib/adminError';
import { charCount, isSafeHttpsUrl } from '@/lib/adminVenue';
import { toCsvText } from '@/lib/csvParse';
import { formatTaipeiDateTime } from '@/lib/datetime';
import { issueRowsText, type ImportIssue } from '@/lib/importCsvShared';
import { normalizeZh } from '@/lib/normalizeZh';

// ---------------------------------------------------------------------------
// 資料來源
// ---------------------------------------------------------------------------

export type ImportSourceKind = 'gov_open_data' | 'organizer_notice' | 'official_site' | 'other';

export const IMPORT_SOURCE_KINDS: readonly { value: ImportSourceKind; label: string; hint: string }[] = [
  { value: 'gov_open_data', label: '政府開放資料', hint: '從政府資料開放平臺下載的；場地頁會寫出處與授權' },
  { value: 'organizer_notice', label: '管理或主辦單位提供', hint: '自治會、管理處或主辦單位給的名單' },
  { value: 'official_site', label: '官方網站', hint: '從市場或主辦單位的網站整理的（要附網址）' },
  { value: 'other', label: '自己整理', hint: '自己查資料整理的清單' },
];

export const IMPORT_SOURCE_LIMITS = { title: 200, publisher: 100, fileName: 200 } as const;

export interface ImportSourceForm {
  kind: ImportSourceKind | null;
  title: string;
  publisher: string;
  url: string;
}

export type ImportSourceField = 'kind' | 'title' | 'publisher' | 'url';

/** 送給 admin_start_import 的 p_source */
export interface ImportSource {
  kind: ImportSourceKind;
  title: string;
  publisher: string | null;
  url: string | null;
}

export function emptyImportSourceForm(): ImportSourceForm {
  return { kind: null, title: '', publisher: '', url: '' };
}

/** 政府開放資料要填發布機關；政府開放資料與官方網站要附網址（與伺服器相同） */
export function sourceNeedsPublisher(kind: ImportSourceKind | null): boolean {
  return kind === 'gov_open_data';
}
export function sourceNeedsUrl(kind: ImportSourceKind | null): boolean {
  return kind === 'gov_open_data' || kind === 'official_site';
}

/** 換行、Tab 等控制字元（單行欄位不能有；逐字比對，不用含控制字元的正規表示式） */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

export type ImportSourceValidation =
  | { ok: true; source: ImportSource }
  | { ok: false; errors: Partial<Record<ImportSourceField, string>> };

/** 規則與伺服器 admin_start_import 相同，先在手機上擋下（伺服器仍會再檢查一次） */
export function validateImportSource(form: ImportSourceForm): ImportSourceValidation {
  const errors: Partial<Record<ImportSourceField, string>> = {};
  const title = form.title.trim();
  const publisher = form.publisher.trim();
  const url = form.url.trim();

  if (!form.kind) errors.kind = '請選這份資料是從哪裡來的。';
  if (!title) errors.title = '請填資料名稱（例：臺中市公有零售市場一覽表）。';
  else if (hasControl(title)) errors.title = '資料名稱不能有換行。';
  else if (charCount(title) > IMPORT_SOURCE_LIMITS.title) {
    errors.title = `資料名稱最多 ${IMPORT_SOURCE_LIMITS.title} 個字。`;
  }
  if (publisher && hasControl(publisher)) errors.publisher = '發布單位不能有換行。';
  else if (charCount(publisher) > IMPORT_SOURCE_LIMITS.publisher) {
    errors.publisher = `發布單位最多 ${IMPORT_SOURCE_LIMITS.publisher} 個字。`;
  } else if (!publisher && sourceNeedsPublisher(form.kind)) {
    errors.publisher = '政府開放資料要填發布機關（會寫在場地頁的出處）。';
  }
  if (url && !isSafeHttpsUrl(url)) {
    errors.url = '網址要以 https:// 開頭、不能有空白或帳號密碼（例：https://data.gov.tw/dataset/…）。';
  } else if (!url && sourceNeedsUrl(form.kind)) {
    errors.url = '政府開放資料與官方網站要附上網址。';
  }

  if (Object.keys(errors).length > 0 || !form.kind) return { ok: false, errors };
  return { ok: true, source: { kind: form.kind, title, publisher: publisher || null, url: url || null } };
}

/** 檔名：拿掉換行等控制字元、最多 200 字（伺服器會擋，這裡先整理）；沒有檔名回傳 null */
export function importFileName(name: string | null | undefined): string | null {
  if (!name) return null;
  const chars = Array.from(name).map((ch) => (hasControl(ch) ? ' ' : ch));
  const cleaned = chars.slice(0, IMPORT_SOURCE_LIMITS.fileName).join('').trim();
  return cleaned || null;
}

/** 資料名稱的預設值：檔名去掉 .csv（「公有市場一覽表.csv」→「公有市場一覽表」）；沒有檔名回傳空字串 */
export function sourceTitleFromFileName(name: string | null | undefined): string {
  const cleaned = importFileName(name);
  if (!cleaned) return '';
  return cleaned.replace(/\.(csv|txt)$/i, '').trim();
}

/**
 * 檔名比資料集名稱多出來的複本編號（normalizeZh 之後只剩數字）：iPhone「檔案」App 遇到同名檔案會存成
 * 「… 2.csv」，電腦常見「…(1).csv」「…-1.csv」。同一個資料集，照樣認得。
 */
const COPY_NUMBER = /^\d{1,3}$/;

/**
 * 選到的檔案是不是核對過的政府開放資料集（src/constants/openDataSources.ts）：檔名去掉 .csv 等於資料集名稱，
 * 臺／台、全半形、空白、標點不拘（normalizeZh），後面多了複本編號也算。不是回傳 null。
 * 只看檔名：轉檔程式產生的匯入檔，檔名一律是資料集名稱（docs/DATA_SOURCES.md「轉檔」）。
 */
export function knownImportSource(fileName: string | null | undefined): KnownOpenDataset | null {
  const base = normalizeZh(sourceTitleFromFileName(fileName));
  if (!base) return null;
  for (const d of KNOWN_OPEN_DATASETS) {
    const title = normalizeZh(d.title);
    if (base === title || (base.startsWith(title) && COPY_NUMBER.test(base.slice(title.length)))) return d;
  }
  return null;
}

/**
 * 資料來源表單的初始內容：核對過的資料集整個填好（類型、名稱、發布機關、網址，選檔後直接按「開始匯入」）；
 * 其他檔案只帶資料名稱（檔名），其餘讓管理員選、填
 */
export function initialImportSourceForm(fileName: string | null | undefined): ImportSourceForm {
  const known = knownImportSource(fileName);
  if (known) return { kind: 'gov_open_data', title: known.title, publisher: known.publisher, url: known.url };
  return { ...emptyImportSourceForm(), title: sourceTitleFromFileName(fileName) };
}

/** 政府開放資料的出處文字（場地頁顯示；與伺服器 admin_start_import 組的 attribution_text 相同） */
export function openDataAttribution(publisher: string, title: string): string {
  return `${publisher}「${title}」，依${OGDL_LICENSE_NAME}提供`;
}

// ---------------------------------------------------------------------------
// 伺服器回傳
// ---------------------------------------------------------------------------

export class ImportFormatError extends Error {
  constructor(what: string) {
    super(`${what}的回傳格式不對`);
    this.name = 'ImportFormatError';
  }
}

/** 伺服器每次上傳、套用最多收幾列（admin_import_rows、admin_apply_import_batch 的上限） */
export const IMPORT_APPLY_ROWS = 200;
/** 匯入結果最多列出幾筆錯誤列（伺服器上限 500） */
export const IMPORT_ERROR_LIMIT = 500;
/** 「最近的匯入」列幾筆 */
export const IMPORT_HISTORY_LIMIT = 10;

export type ImportEntityType = 'venues' | 'venue_sessions' | 'stall_fee_plans';
export type ImportBatchStatus = 'uploaded' | 'validated' | 'applying' | 'applied' | 'failed';

/**
 * 每次上傳、套用幾列（continueImport 用同一個數字估算要呼叫幾次）。攤位費的一列是一個方案（最多 12 個費用項目，
 * 每個方案要檢查、鎖住那個場地再寫入），一次少一點，避免單次請求太久被伺服器的執行時間上限中斷。
 */
export const IMPORT_BATCH_ROWS: Readonly<Record<ImportEntityType, number>> = {
  venues: 200,
  venue_sessions: 200,
  stall_fee_plans: 50,
};

/** 三種資料在進度、結果、放棄時的說法 */
interface EntityWords {
  /** 「場地」「時段」「方案」 */
  noun: string;
  /** 新增了幾個：「個場地」 */
  unit: string;
  /** 伺服器的一列：場地、時段一列一筆；攤位費一列是一個方案（檔案裡可能好幾列） */
  rowUnit: string;
  /** 伺服器擋下的重複：場地是「疑似重複」（附近或同區同名），時段、方案是「已經有」（一模一樣的現行資料） */
  duplicate: string;
  /** 新增的資料的狀態（結果的一句話） */
  addedNote: string;
  /** 放棄時已經新增的留著，是什麼狀態 */
  kept: string;
  /** 停止按鈕的「剩下的…」：場地、時段是「列」，攤位費是「方案」（一項是一個方案，不是檔案的一列） */
  rest: string;
}

const ENTITY_WORDS: Readonly<Record<ImportEntityType, EntityWords>> = {
  venues: {
    noun: '場地',
    unit: '個場地',
    rowUnit: '列',
    duplicate: '疑似重複',
    addedNote: '都是草稿，確認後再發佈',
    kept: '都是草稿',
    rest: '列',
  },
  venue_sessions: {
    noun: '時段',
    unit: '個時段',
    rowUnit: '列',
    duplicate: '已經有',
    addedNote: '都是「待驗證」，確認後按「確認資料仍正確」',
    kept: '都是「待驗證」',
    rest: '列',
  },
  stall_fee_plans: {
    noun: '方案',
    unit: '個方案',
    rowUnit: '個方案',
    duplicate: '已經有',
    addedNote: '從今天起有效，都是「待驗證」',
    kept: '都是「待驗證」',
    rest: '方案',
  },
};

/** 之後要把剩下的匯入：重新選同一個檔案，已經新增的會被伺服器當成重複跳過 */
function resumeHint(t: ImportEntityType): string {
  const dup = t === 'venues' ? '疑似重複' : '「已經有」';
  return `之後想把剩下的匯入，重新選同一個檔案就好：已經新增的會被當成${dup}跳過，不會建出兩筆。`;
}

const n = (v: number) => v.toLocaleString('en-US');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTITY_TYPES: Readonly<Record<ImportEntityType, string>> = {
  venues: '場地',
  venue_sessions: '營業時段',
  stall_fee_plans: '攤位費',
};
const STATUSES: Readonly<Record<ImportBatchStatus, true>> = {
  uploaded: true,
  validated: true,
  applying: true,
  applied: true,
  failed: true,
};
const isKey = <T extends string>(set: Readonly<Record<T, unknown>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
/** null → null；字串 → 字串；其他 → undefined（格式錯） */
const optText = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function entityTypeLabel(t: ImportEntityType): string {
  return ENTITY_TYPES[t];
}

export interface StartedImport {
  batchId: string;
  sourceId: string;
  fileName: string | null;
}

export function parseStartedImport(raw: unknown): StartedImport {
  if (!isObject(raw)) throw new ImportFormatError('開始匯入');
  const fileName = optText(raw.file_name);
  if (!isUuid(raw.batch_id) || !isUuid(raw.source_id) || fileName === undefined || raw.status !== 'uploaded') {
    throw new ImportFormatError('開始匯入');
  }
  return { batchId: raw.batch_id, sourceId: raw.source_id, fileName };
}

export interface ImportBatchSummary {
  id: string;
  entityType: ImportEntityType;
  fileName: string | null;
  status: ImportBatchStatus;
  sourceTitle: string | null;
  totalRows: number;
  appliedRows: number;
  skippedRows: number;
  errorRows: number;
  pendingRows: number;
  createdAt: string;
  updatedAt: string;
}

function parseBatchSummary(raw: unknown): ImportBatchSummary | null {
  if (!isObject(raw)) return null;
  const fileName = optText(raw.file_name);
  const sourceTitle = optText(raw.source_title);
  if (
    !isUuid(raw.id) ||
    !isKey(ENTITY_TYPES, raw.entity_type) ||
    fileName === undefined ||
    !isKey(STATUSES, raw.status) ||
    sourceTitle === undefined ||
    !isCount(raw.total_rows) ||
    !isCount(raw.applied_rows) ||
    !isCount(raw.skipped_rows) ||
    !isCount(raw.error_rows) ||
    !isCount(raw.pending_rows) ||
    typeof raw.created_at !== 'string' ||
    typeof raw.updated_at !== 'string'
  ) {
    return null;
  }
  return {
    id: raw.id,
    entityType: raw.entity_type,
    fileName,
    status: raw.status,
    sourceTitle,
    totalRows: raw.total_rows,
    appliedRows: raw.applied_rows,
    skippedRows: raw.skipped_rows,
    errorRows: raw.error_rows,
    pendingRows: raw.pending_rows,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

/** admin_list_import_batches：新到舊的陣列 */
export function parseImportBatches(raw: unknown): ImportBatchSummary[] {
  if (!Array.isArray(raw)) throw new ImportFormatError('最近的匯入');
  return raw.map((item) => {
    const b = parseBatchSummary(item);
    if (!b) throw new ImportFormatError('最近的匯入');
    return b;
  });
}

/** admin_import_rows 回傳寫入的列數：一批是一個交易，要嘛全部寫入、要嘛丟錯誤，數字對不上就是回傳格式變了 */
export function checkImportedCount(raw: unknown, expected: number): void {
  if (raw !== expected) throw new ImportFormatError('上傳匯入資料');
}

export interface ApplyResult {
  processed: number;
  applied: number;
  errors: number;
  remaining: number;
  batchStatus: ImportBatchStatus;
}

export function parseApplyResult(raw: unknown): ApplyResult {
  if (
    !isObject(raw) ||
    !isCount(raw.processed) ||
    !isCount(raw.applied) ||
    !isCount(raw.errors) ||
    !isCount(raw.remaining) ||
    !isKey(STATUSES, raw.batch_status)
  ) {
    throw new ImportFormatError('匯入');
  }
  return {
    processed: raw.processed,
    applied: raw.applied,
    errors: raw.errors,
    remaining: raw.remaining,
    batchStatus: raw.batch_status,
  };
}

export interface CancelResult {
  batchId: string;
  /** deleted：整個刪掉（還沒新增任何資料）；stopped：剩下的列不匯入，已新增的留著 */
  result: 'deleted' | 'stopped';
  skippedRows: number;
  batchStatus: 'applied' | 'failed' | null;
}

export function parseCancelResult(raw: unknown): CancelResult {
  if (!isObject(raw) || !isUuid(raw.batch_id) || !isCount(raw.skipped_rows)) throw new ImportFormatError('放棄匯入');
  if (raw.result === 'deleted' && raw.batch_status === null) {
    return { batchId: raw.batch_id, result: 'deleted', skippedRows: raw.skipped_rows, batchStatus: null };
  }
  if (raw.result === 'stopped' && (raw.batch_status === 'applied' || raw.batch_status === 'failed')) {
    return { batchId: raw.batch_id, result: 'stopped', skippedRows: raw.skipped_rows, batchStatus: raw.batch_status };
  }
  throw new ImportFormatError('放棄匯入');
}

export interface ImportRowError {
  rowNo: number;
  /** 疑似重複時的既有場地 */
  matchVenueId: string | null;
  error: string;
}

export interface ImportBatchDetail {
  id: string;
  entityType: ImportEntityType;
  status: ImportBatchStatus;
  totalRows: number;
  appliedRows: number;
  errorRows: number;
  pendingRows: number;
  /** 依列號，最多 500 筆 */
  errors: ImportRowError[];
}

/** admin_get_import_batch（錯誤列最多 500 筆） */
export function parseImportBatchDetail(raw: unknown): ImportBatchDetail {
  if (
    !isObject(raw) ||
    !isUuid(raw.id) ||
    !isKey(ENTITY_TYPES, raw.entity_type) ||
    !isKey(STATUSES, raw.status) ||
    !isCount(raw.total_rows) ||
    !isCount(raw.applied_rows) ||
    !isCount(raw.error_rows) ||
    !isCount(raw.pending_rows) ||
    !Array.isArray(raw.errors)
  ) {
    throw new ImportFormatError('匯入結果');
  }
  const errors = raw.errors.map((e): ImportRowError => {
    if (
      !isObject(e) ||
      typeof e.row_no !== 'number' ||
      !Number.isInteger(e.row_no) ||
      e.row_no < 1 ||
      !(e.match_venue_id === null || isUuid(e.match_venue_id)) ||
      typeof e.error !== 'string'
    ) {
      throw new ImportFormatError('匯入結果');
    }
    return { rowNo: e.row_no, matchVenueId: e.match_venue_id, error: e.error };
  });
  return {
    id: raw.id,
    entityType: raw.entity_type,
    status: raw.status,
    totalRows: raw.total_rows,
    appliedRows: raw.applied_rows,
    errorRows: raw.error_rows,
    pendingRows: raw.pending_rows,
    errors,
  };
}

// ---------------------------------------------------------------------------
// 上傳與套用
// ---------------------------------------------------------------------------

/** 一列（admin_import_rows 的 p_rows 元素）：只需要列號，其他內容照原樣送出 */
export interface ImportRowPayload {
  row_no: number;
}

export interface ImportRunnerApi<R extends ImportRowPayload> {
  importRows(batchId: string, rows: readonly R[]): Promise<void>;
  /** maxRows：這次最多處理幾列（IMPORT_BATCH_ROWS） */
  applyBatch(batchId: string, maxRows: number): Promise<ApplyResult>;
}

export interface ImportRun<R extends ImportRowPayload> {
  batchId: string;
  entityType: ImportEntityType;
  /** 每批 ≤ IMPORT_BATCH_ROWS 列；從「最近的匯入」繼續時是空的（上傳已經完成） */
  chunks: readonly (readonly R[])[];
  /** 已上傳的批數 */
  uploadedChunks: number;
  /** 這次匯入的總列數 */
  totalRows: number;
  /** 伺服器說還沒處理的列數（還沒開始套用時＝總列數） */
  remainingRows: number;
  /**
   * 新增成功／疑似重複或有問題的列數（進度畫面用）：這支手機收到的套用回應加總。
   * 回應斷在半路時會少算那一次，最後的結果以伺服器的統計（admin_get_import_batch）為準。
   */
  appliedRows: number;
  errorRows: number;
  finished: boolean;
}

export function newImportRun<R extends ImportRowPayload>(
  batchId: string,
  entityType: ImportEntityType,
  chunks: readonly (readonly R[])[],
): ImportRun<R> {
  const totalRows = chunks.reduce((sum, c) => sum + c.length, 0);
  return {
    batchId,
    entityType,
    chunks,
    uploadedChunks: 0,
    totalRows,
    remainingRows: totalRows,
    appliedRows: 0,
    errorRows: 0,
    finished: false,
  };
}

/** 從「最近的匯入」繼續一個已經開始套用的批次（上傳已經完成，只剩套用） */
export function resumeImportRun<R extends ImportRowPayload>(batch: ImportBatchSummary): ImportRun<R> {
  return {
    batchId: batch.id,
    entityType: batch.entityType,
    chunks: [],
    uploadedChunks: 0,
    totalRows: batch.totalRows,
    remainingRows: batch.pendingRows,
    appliedRows: batch.appliedRows,
    errorRows: batch.errorRows,
    finished: batch.status === 'applied' || batch.status === 'failed',
  };
}

/** 重送時「列號重複」＝這一批其實已經上傳了（一批是一個交易） */
export function isAlreadyUploadedError(e: unknown): boolean {
  return e instanceof AdminApiError && e.code === '23505';
}

/** 套用時「批次已經結束」（PT409）＝上一次其實已經套用完了 */
export function isAlreadyFinishedError(e: unknown): boolean {
  return e instanceof AdminApiError && e.code === 'PT409';
}

export class ImportStalledError extends Error {
  constructor() {
    super('伺服器說還有沒處理的列，卻一列都沒有處理');
    this.name = 'ImportStalledError';
  }
}

export const IMPORT_STALLED_MESSAGE =
  '伺服器還有沒處理的列，卻停住了。請按「繼續匯入」再試一次；一直這樣的話，把畫面截圖給 Claude 看。';

/** 匯入中斷時的說明：伺服器卡住另外說明，其他照管理模式的錯誤分類（網路斷線 → 按「繼續匯入」） */
export function importRunErrorInfo(error: unknown): AdminErrorInfo {
  if (error instanceof ImportStalledError) return { message: IMPORT_STALLED_MESSAGE, signOut: false };
  return adminErrorInfo(error, 'import');
}

export type ImportPhase = 'upload' | 'apply' | 'done';

export function importPhase(run: ImportRun<ImportRowPayload>): ImportPhase {
  if (run.finished) return 'done';
  return run.uploadedChunks < run.chunks.length ? 'upload' : 'apply';
}

/** 進度文字（畫面與無障礙朗讀共用）。不寫「匯入中」：中斷時同一段文字也要對，狀態由卡片標題說 */
export function importProgressText(run: ImportRun<ImportRowPayload>): string {
  const w = ENTITY_WORDS[run.entityType];
  const total = `${n(run.totalRows)} ${w.rowUnit}`;
  switch (importPhase(run)) {
    case 'upload': {
      const sent = run.chunks.slice(0, run.uploadedChunks).reduce((sum, c) => sum + c.length, 0);
      return `已上傳 ${n(sent)}／${total}`;
    }
    case 'apply': {
      const counts = `新增 ${n(run.appliedRows)}、${w.duplicate}或有問題 ${n(run.errorRows)}`;
      return `已處理 ${n(run.totalRows - run.remainingRows)}／${total}（${counts}）`;
    }
    case 'done':
      return `${total}都處理好了`;
  }
}

/** 0–1 的進度（上傳算前 20%，套用算後 80%：套用要檢查、寫入，比較久） */
export function importProgressRatio(run: ImportRun<ImportRowPayload>): number {
  if (run.finished || run.totalRows === 0) return 1;
  const upload = run.chunks.length === 0 ? 1 : run.uploadedChunks / run.chunks.length;
  const apply = (run.totalRows - run.remainingRows) / run.totalRows;
  return Math.min(1, Math.max(0, upload * 0.2 + apply * 0.8));
}

/**
 * 從 run 目前的位置接著做：先把還沒上傳的批次傳完，再反覆套用到剩 0 列。
 * 每做完一步就呼叫 onUpdate（畫面更新進度，也記下斷線時要從哪裡接著做）；出錯直接丟出，
 * 呼叫端保留最後一次 onUpdate 的 run，按「繼續匯入」時再傳回來。
 */
export async function continueImport<R extends ImportRowPayload>(
  run: ImportRun<R>,
  api: ImportRunnerApi<R>,
  onUpdate: (run: ImportRun<R>) => void,
): Promise<ImportRun<R>> {
  let cur = run;
  while (!cur.finished && cur.uploadedChunks < cur.chunks.length) {
    try {
      await api.importRows(cur.batchId, cur.chunks[cur.uploadedChunks]);
    } catch (e) {
      if (!isAlreadyUploadedError(e)) throw e;
    }
    cur = { ...cur, uploadedChunks: cur.uploadedChunks + 1 };
    onUpdate(cur);
  }
  // 每次最多 IMPORT_BATCH_ROWS 列：正常情況下（總列數 ÷ 每次列數）次就做完；多給幾次餘裕，再多就是伺服器卡住了
  const perCall = IMPORT_BATCH_ROWS[cur.entityType];
  let budget = Math.ceil(cur.remainingRows / perCall) + 5;
  while (!cur.finished) {
    if (budget <= 0) throw new ImportStalledError();
    budget -= 1;
    let res: ApplyResult;
    try {
      res = await api.applyBatch(cur.batchId, perCall);
    } catch (e) {
      if (!isAlreadyFinishedError(e)) throw e;
      cur = { ...cur, remainingRows: 0, finished: true };
      onUpdate(cur);
      break;
    }
    const finished = res.remaining === 0 || res.batchStatus === 'applied' || res.batchStatus === 'failed';
    cur = {
      ...cur,
      remainingRows: res.remaining,
      appliedRows: cur.appliedRows + res.applied,
      errorRows: cur.errorRows + res.errors,
      finished,
    };
    onUpdate(cur);
    if (!finished && res.processed === 0) throw new ImportStalledError();
  }
  return cur;
}

// ---------------------------------------------------------------------------
// 結果
// ---------------------------------------------------------------------------

export interface DuplicateIssue extends ImportIssue {
  /** 場地：已經有的那個場地；時段、攤位費：已經有一樣資料的場地（「看那個場地」） */
  matchVenueId: string;
}

export interface ImportOutcome {
  entityType: ImportEntityType;
  /** 新增了幾個（場地都是草稿；時段、方案都是待驗證） */
  added: number;
  /**
   * 重複、沒有新增：場地是疑似重複（150 公尺內或同一區已有同名場地）；
   * 時段是那個場地已經有一樣的時段，方案是已經有同名、同品項的現行方案
   */
  duplicates: DuplicateIssue[];
  /** 伺服器擋下的其他列 */
  failed: ImportIssue[];
  /** 匯入前就擋下、沒有上傳的列 */
  blockedBefore: ImportIssue[];
  /** 伺服器記下的錯誤列比列出來的多（只列前 500 筆） */
  moreErrors: number;
  /** 按了「停止」（可能是在另一支手機）而沒有匯入的列 */
  stopped: number;
  /** 還沒處理的列（正常完成時是 0） */
  pending: number;
}

const DUPLICATE_PREFIX = '疑似重複';

/**
 * 伺服器擋下的重複：場地的錯誤訊息以「疑似重複」開頭並附上那個場地；時段、攤位費只有「已經有」的錯誤會附上場地
 * （migration 20261204000002：找不到場地、同名場地不只一個等其他錯誤都不附）
 */
function isDuplicateError(t: ImportEntityType, e: ImportRowError): e is ImportRowError & { matchVenueId: string } {
  if (!e.matchVenueId) return false;
  return t !== 'venues' || e.error.startsWith(DUPLICATE_PREFIX);
}

/**
 * 名稱查表：上傳時的列號 → 名稱（從「最近的匯入」打開時沒有檔案，名稱是空的）。
 * rowNosByRow：攤位費一個方案在檔案裡好幾列，伺服器只知道第一列 → 補上每一列（畫面與分享檔寫「第 2–4 列」）
 */
export function importOutcome(
  detail: ImportBatchDetail,
  nameByRow: ReadonlyMap<number, string>,
  blockedBefore: readonly ImportIssue[],
  rowNosByRow?: ReadonlyMap<number, readonly number[]>,
): ImportOutcome {
  const duplicates: DuplicateIssue[] = [];
  const failed: ImportIssue[] = [];
  for (const e of detail.errors) {
    const name = nameByRow.get(e.rowNo) ?? '';
    const rows = rowNosByRow?.get(e.rowNo);
    const at = rows && rows.length > 1 ? { rowNo: e.rowNo, rowNos: rows } : { rowNo: e.rowNo };
    if (isDuplicateError(detail.entityType, e)) {
      duplicates.push({ ...at, name, message: e.error, matchVenueId: e.matchVenueId });
    } else {
      failed.push({ ...at, name, message: e.error });
    }
  }
  return {
    entityType: detail.entityType,
    added: detail.appliedRows,
    duplicates,
    failed,
    blockedBefore: [...blockedBefore],
    moreErrors: Math.max(0, detail.errorRows - detail.errors.length),
    // 伺服器的四種列互斥：新增＋有問題＋還沒處理＋略過（停止時標成略過）＝總列數（migration 20261203000014）
    stopped: Math.max(0, detail.totalRows - detail.appliedRows - detail.errorRows - detail.pendingRows),
    pending: detail.pendingRows,
  };
}

/**
 * 結果的一句話：「新增 140 個場地（都是草稿，確認後再發佈）；3 列疑似重複、7 列有問題沒有匯入」
 * 攤位費：「新增 12 個方案（從今天起有效，都是「待驗證」）；2 個方案已經有沒有匯入」
 */
export function importOutcomeSummary(o: ImportOutcome): string {
  const w = ENTITY_WORDS[o.entityType];
  const notImported = o.failed.length + o.blockedBefore.length + o.moreErrors;
  const parts = [o.added > 0 ? `新增 ${n(o.added)} ${w.unit}（${w.addedNote}）` : `沒有新增任何${w.noun}`];
  const skipped: string[] = [];
  if (o.duplicates.length > 0) skipped.push(`${o.duplicates.length} ${w.rowUnit}${w.duplicate}`);
  if (notImported > 0) skipped.push(`${notImported} ${w.rowUnit}有問題`);
  if (o.stopped > 0) skipped.push(`${o.stopped} ${w.rowUnit}因為停止匯入`);
  if (skipped.length > 0) parts.push(`${skipped.join('、')}沒有匯入`);
  if (o.pending > 0) parts.push(`還有 ${o.pending} ${w.rowUnit}沒處理完，請到「最近的匯入」繼續`);
  return parts.join('；');
}

/**
 * 伺服器「用名稱找不到場地」的錯誤訊息開頭（private.import_resolve_venue，migration 20261204000002；
 * src/lib/__tests__/adminImport.test.ts 檢查最新的定義還是這樣寫）。用代碼找不到的不算：多半是代碼打錯，不是場地還沒建。
 */
export const VENUE_NOT_FOUND_PREFIX = '找不到名稱或別名是「';

/**
 * 營業時段、攤位費有幾列用名稱找不到場地時，結果最上面的說明（場地、沒有這種錯誤回傳 null）。
 * 為什麼：每一列的錯誤只說「找不到、請確認名稱」，看不出是場地根本還沒匯入。2026-12-06 創辦人先匯入營業時段，
 * 33 列全部找不到，只看到「新增 0」。
 */
export function missingVenueHint(o: ImportOutcome): string | null {
  if (o.entityType === 'venues') return null;
  const count = o.failed.filter((i) => i.message.startsWith(VENUE_NOT_FOUND_PREFIX)).length;
  if (count === 0) return null;
  const what = o.entityType === 'venue_sessions' ? '營業時段' : '攤位費';
  return (
    `${n(count)} ${ENTITY_WORDS[o.entityType].rowUnit}找不到場地：${what}是用「場地名稱＋行政區」對到已經建立的場地（草稿也算），` +
    '場地要先匯入，或用「新增場地」建立（名稱要一字不差）。建好之後重新匯入這個檔案就好，已經新增的不會重複新增。'
  );
}

/** 估計位置的提醒裡的按鈕字（畫面與說明用同一個） */
export const ESTIMATED_VENUES_LINK_LABEL = '看位置要確認的場地';

/**
 * 場地匯入有估計位置的列時，結果最上面的說明（其他種類、沒有估計位置、從「最近的匯入」打開時沒有檔案 → null）。
 * 為什麼：估計的位置確認之前不能發佈（migration 20261206000001），「一次發佈草稿」也勾不了；先說下一步在哪裡。
 * 新增了幾個：檔案裡估計位置的列，扣掉伺服器記下錯誤的（疑似重複、有問題）。還有沒處理完、按了停止、
 * 錯誤沒有全部列出來時算不準，不寫數字。
 */
export function estimatedVenueHint(o: ImportOutcome, estimatedRowNos: ReadonlySet<number>): string | null {
  if (o.entityType !== 'venues' || estimatedRowNos.size === 0 || o.added === 0) return null;
  const errored = new Set([...o.duplicates, ...o.failed].map((i) => i.rowNo));
  const count = [...estimatedRowNos].filter((r) => !errored.has(r)).length;
  const exact = o.pending === 0 && o.stopped === 0 && o.moreErrors === 0;
  if (exact && count === 0) return null;
  const head = exact ? `新增的場地裡有 ${n(count)} 個位置是估計的` : '新增的場地裡有些位置是估計的';
  return (
    `${head}，標了「位置要確認」，確認之前不能發佈：按「${ESTIMATED_VENUES_LINK_LABEL}」一個一個打開，` +
    '在「位置」用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」。'
  );
}

/** 所有沒匯入的列（依列號）：畫面清單與「分享沒有匯入的列」共用 */
export function outcomeIssues(o: ImportOutcome): ImportIssue[] {
  return [...o.blockedBefore, ...o.duplicates, ...o.failed]
    .map(({ rowNo, rowNos, name, message }) => (rowNos ? { rowNo, rowNos, name, message } : { rowNo, name, message }))
    .sort((a, b) => a.rowNo - b.rowNo);
}

/** 分享不會／沒有匯入的列：列號（攤位費的方案寫「2–4」）、名稱、原因（防公式注入，見 csvParse.csvCell） */
export function importIssuesCsv(issues: readonly ImportIssue[]): string {
  return toCsvText([['列號', '名稱', '原因'], ...issues.map((i) => [issueRowsText(i), i.name, i.message])]);
}

// ---------------------------------------------------------------------------
// 最近的匯入
// ---------------------------------------------------------------------------

export interface BatchStatusView {
  label: string;
  tone: 'done' | 'warning' | 'muted';
  /** 可以從這裡接著套用（上傳已經完成） */
  canResume: boolean;
  /** 可以放棄（還沒處理的：整個刪掉；套用到一半：剩下的不匯入） */
  canCancel: boolean;
}

export function batchStatusView(b: ImportBatchSummary): BatchStatusView {
  switch (b.status) {
    case 'uploaded':
    case 'validated':
      return { label: '沒有完成（還沒開始匯入）', tone: 'warning', canResume: false, canCancel: true };
    case 'applying':
      return { label: '匯入到一半', tone: 'warning', canResume: true, canCancel: true };
    case 'applied':
      return { label: '完成', tone: 'done', canResume: false, canCancel: false };
    case 'failed':
      return { label: '沒有新增任何資料', tone: 'muted', canResume: false, canCancel: false };
  }
}

/** 「共 200 列：新增 180、疑似重複或有問題 10、不匯入 5、還沒處理 5」（攤位費：「共 20 個方案：…」） */
export function batchCountsText(b: ImportBatchSummary): string {
  const w = ENTITY_WORDS[b.entityType];
  const parts = [`新增 ${b.appliedRows}`];
  if (b.errorRows > 0) parts.push(`${w.duplicate}或有問題 ${b.errorRows}`);
  if (b.skippedRows > 0) parts.push(`不匯入 ${b.skippedRows}`);
  if (b.pendingRows > 0) parts.push(`還沒處理 ${b.pendingRows}`);
  return `共 ${b.totalRows} ${w.rowUnit}：${parts.join('、')}`;
}

/** 「12/3（四）21:38・場地・公有市場.csv」 */
export function batchTitle(b: ImportBatchSummary): string {
  return [formatTaipeiDateTime(b.createdAt, { short: true }), entityTypeLabel(b.entityType), b.fileName ?? '（沒有檔名）'].join(
    '・',
  );
}

/** 放棄前的確認文字（說清楚哪些會留著） */
export function cancelConfirmText(b: ImportBatchSummary): string {
  const w = ENTITY_WORDS[b.entityType];
  if (b.status === 'applying') {
    const kept = b.appliedRows > 0 ? `已經新增的 ${b.appliedRows} ${w.unit}會留著（${w.kept}）；` : '';
    return `${kept}還沒處理的 ${b.pendingRows} ${w.rowUnit}不匯入。${resumeHint(b.entityType)}`;
  }
  return `這次上傳的資料會整個刪掉（還沒有新增任何${w.noun}）。之後要匯入，請重新選檔案。`;
}

/**
 * 匯入畫面上按「放棄」前的確認文字。只看手機上的進度：開始套用後回應斷在半路時，伺服器可能已經新增了
 * 手機不知道的場地，所以沒看到新增也不說「整個刪掉」，說清楚兩種情況各會怎樣。
 */
export function runCancelConfirmText(run: ImportRun<ImportRowPayload>): string {
  const w = ENTITY_WORDS[run.entityType];
  const rest = `還沒處理的 ${n(run.remainingRows)} ${w.rowUnit}不匯入。`;
  if (run.appliedRows > 0) {
    return `已經新增的 ${n(run.appliedRows)} ${w.unit}會留著（${w.kept}）；${rest}${resumeHint(run.entityType)}`;
  }
  return `${rest}還沒新增任何${w.noun}的話，這次上傳的資料會整個刪掉；已經新增的${w.noun}會留著（${w.kept}）。`;
}

/** 停止按鈕：「停止（剩下的列不匯入）」；攤位費寫「剩下的方案」，跟進度、確認對話框的單位一樣 */
export function stopImportLabel(entityType: ImportEntityType, verb: '停止' | '放棄'): string {
  return `${verb}（剩下的${ENTITY_WORDS[entityType].rest}不匯入）`;
}

export function cancelResultText(r: CancelResult, entityType: ImportEntityType): string {
  const w = ENTITY_WORDS[entityType];
  return r.result === 'deleted'
    ? '已放棄，這次上傳的資料都刪掉了。'
    : `已停止：還沒處理的 ${r.skippedRows} ${w.rowUnit}不匯入，已經新增的${w.noun}留著。`;
}
