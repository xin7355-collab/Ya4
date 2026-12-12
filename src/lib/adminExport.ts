/**
 * 管理模式「CSV 匯出」（APP_SPEC §4.10 第 9 項、ROADMAP「CSV 匯出」）：五種資料各匯出一個 CSV 檔。
 * - 比對用（創辦人拿去和其他 AI、政府名冊比對漏了哪些；2026-12-12 起不用再請 Claude 手動匯出）：
 *   全部場地總表（admin_export_overview）、縣市摘要（admin_export_county_summary）（migration 20261212000001）
 * - 匯入範本格式（備份、改了再匯入）：場地、營業時段、攤位費
 *   （admin_export_venues／admin_export_sessions／admin_export_fee_plans，migration 20261204000001）
 * 伺服器一頁一頁讀出來；這裡檢查回傳格式、把每一筆變成 CSV 的格子、跑「讀一頁、寫一頁」的迴圈
 * （純函式；讀取與寫檔由呼叫端注入）。
 *
 * 比對用的兩種：
 * - 總表：一個場地一列（欄位和 #231 手動匯出的檔相同，後面多了位置待確認、攤位費、招商、最後確認、座標）。
 *   營業時段寫成一格：「早市 每天（週一公休） 06:00–12:30；夜市 每週五、六 17:00–翌日01:00」，
 *   只有現行與還沒開始的（伺服器已過濾）；還沒開始或有結束日的在後面加期間（2027/01/01 起、至 2026/12/31）。
 *   沒有時段寫「（尚無）」（和空白的「沒有資料」分開，看得出不是漏抓）。
 * - 縣市摘要：22 個縣市各一列，件數都數同一群場地（含草稿、暫停營業、已歇業，各有一欄狀態件數）。
 *
 * 匯入範本格式的三種：
 * - 場地：前 11 欄就是匯入範本（同樣的欄名與寫法：類型、合法性寫中文，座標到小數 6 位，別名用頓號分開，
 *   電話是統一寫法），
 *   整個檔案可以直接拿去「CSV 匯入」；後面附代碼、縣市、行政區、狀態、可信度、最後確認、資料來源、來源網址
 *   （匯入時這幾欄不會匯入，預覽會列出來）。合法性未查證寫「未查證」（匯入認得），不留空白，免得看起來像漏填。
 * - 營業時段、攤位費：前 8 欄／前 18 欄就是匯入範本，整個檔案也可以直接拿去「CSV 匯入」（適用起日、迄日、狀態
 *   只拿來擋掉已結束、還沒開始的資料，importSessionCsv.ts、importFeeCsv.ts）。營業日寫成和場地頁一樣的文字
 *   （每週六、日／每天（週一公休）／農曆每月初一、十五／不定期（…））；開始、結束時間是 24 小時制
 *   （結束時間早於開始時間＝隔天收攤，資料表規則）。攤位費一個費用項目一列，方案的欄位每一列都重複
 *   （Excel 篩選、排序才不會漏）；沒有費用項目的方案也有一列（費用欄位空白）。
 * - 日期都是台灣日期 'YYYY-MM-DD'。適用迄日＝最後一天（伺服器給的上界不含，這裡減一天，和 App 顯示的一樣）；
 *   狀態（現行／已結束／還沒開始）用匯出當天判斷。
 * - 空白格＝沒有資料（有電、有水空白＝不知道，不是「沒有」）。
 * - 每一格都經過 csvCell（= + - @ 開頭加 '，防公式注入）；「CSV 匯入」讀檔時 parseCsv 會把這個 ' 拿掉。
 *
 * 分頁迴圈（runExport）：
 * - 讀一頁、寫一頁（iOS 直接接在檔案後面），不把整份資料留在記憶體（CLAUDE.md 防禦準則：不整批載入）。
 * - 讀取是冪等的：網路錯誤、伺服器 5xx 每一頁自動重試 3 次（等 1、2、4 秒）；權限不足、參數錯誤不重試。
 * - 伺服器的 next 一定要往前走：同一個 next 又出現、有 next 卻沒有資料、超過 EXPORT_MAX_PAGES 頁都停下來報錯，
 *   不會無限迴圈。
 * - 可以中途停止（AbortSignal）：排隊中與進行中的請求一起取消，之後不再發請求、不再寫檔，也不顯示錯誤。
 */
import { LEGAL_BASIS, SESSION_TYPES, VENUE_KINDS } from '@/constants/kinds';
import { adminErrorInfo, type AdminErrorInfo } from '@/lib/adminError';
import { VENUE_STATUS_LABELS } from '@/lib/adminVenueList';
import { MAX_QUERY_RETRIES, isRetryableError } from '@/lib/apiError';
import { toCsvText } from '@/lib/csvParse';
import { addDays, formatDateRange } from '@/lib/datetime';
import { FEE_COMPONENT_LABEL, FEE_UNIT_LABEL, GOODS_SCOPE_LABEL } from '@/lib/fee';
import { VENUE_IMPORT_COLUMNS } from '@/lib/importVenueCsv';
import { QueueAbortError } from '@/lib/requestQueue';
import { withRetry } from '@/lib/retry';
import { formatRecurrence, formatTimeRange } from '@/lib/schedule';
import { recurrenceFromPayload } from '@/lib/sessionInput';
import type {
  FeeComponentKind,
  FeeUnit,
  GoodsScope,
  LegalBasis,
  Recurrence,
  SessionType,
  VenueKind,
  VenueStatus,
  VerificationLevel,
} from '@/types/domain';

export type ExportKind = 'overview' | 'counties' | 'venues' | 'sessions' | 'fees';

export interface ExportKindMeta {
  /** 按鈕與訊息用的名稱 */
  label: string;
  /** 「120 個場地」的量詞 */
  unit: string;
  /** 檔名開頭（英文：檔名有中文時，iOS 分享的檔案網址可能出問題） */
  filePrefix: string;
  /** 每頁幾筆（伺服器上限 500；攤位費一個方案會展開成好幾列，一頁少讀一點） */
  pageSize: number;
}

export const EXPORT_KINDS: Readonly<Record<ExportKind, ExportKindMeta>> = {
  overview: { label: '全部場地總表', unit: '個場地', filePrefix: 'all-venues', pageSize: 500 },
  counties: { label: '縣市摘要', unit: '個縣市', filePrefix: 'county-summary', pageSize: 500 },
  venues: { label: '場地', unit: '個場地', filePrefix: 'venues', pageSize: 500 },
  sessions: { label: '營業時段', unit: '個時段', filePrefix: 'sessions', pageSize: 500 },
  fees: { label: '攤位費', unit: '個方案', filePrefix: 'fees', pageSize: 200 },
};

/** 畫面上按鈕的順序：比對用的兩種最常用，放最前面 */
export const EXPORT_KIND_ORDER: readonly ExportKind[] = ['overview', 'counties', 'venues', 'sessions', 'fees'];

/** 場地類型的順序（資料庫 enum、表單選項同一個順序；縣市摘要的類型欄照這個排） */
const VENUE_KIND_ORDER = Object.keys(VENUE_KINDS) as VenueKind[];

/** 最多讀幾頁（場地一頁 500 筆＝10 萬筆）：伺服器出錯時不會一直讀下去 */
export const EXPORT_MAX_PAGES = 200;

/** 資料表的驗證等級（不是場地頁的可信度徽章：徽章還會看多久沒確認） */
export const VERIFICATION_LEVEL_LABEL: Readonly<Record<VerificationLevel, string>> = {
  official_confirmed: '官方確認',
  staff_verified: '本站確認',
  community_reported: '使用者回報',
  unverified: '待驗證',
};

/** 合法性未查證的寫法（「CSV 匯入」的場地認得，和範本說明的「空白＝未查證」同一個意思） */
export const LEGAL_UNKNOWN_TEXT = '未查證';

const TAIL_COLUMNS = ['可信度', '最後確認', '資料來源', '來源網址'] as const;

/** 每種檔案的標題列（場地的前 11 欄＝匯入範本） */
export const EXPORT_HEADERS: Readonly<Record<ExportKind, readonly string[]>> = {
  overview: [
    '縣市',
    '鄉鎮市區',
    '名稱',
    '別名',
    '場地類型',
    '合法性',
    '營業時段',
    '地址',
    'App 狀態',
    '位置待確認',
    '攤位清單',
    '攤位費',
    '招商',
    '資料來源',
    '來源網址',
    '最後確認',
    'App 代碼',
    '緯度',
    '經度',
  ],
  counties: [
    '縣市',
    '合計',
    '已發佈',
    '草稿',
    '暫停營業',
    '已歇業',
    '位置待確認',
    // 加「類型：」：合法性也有「公有市場」「民有市場」，檔案傳給別人看時才不會搞混
    ...VENUE_KIND_ORDER.map((k) => `類型：${VENUE_KINDS[k].label}`),
    '夜市（類型或時段）',
    '有營業時段',
    '有攤位清單',
    '有攤位費',
    '招商中',
    '合法性未查證',
    '有場地的鄉鎮',
    '鄉鎮總數',
  ],
  venues: [...VENUE_IMPORT_COLUMNS.map((c) => c.label), '代碼', '縣市', '行政區', '狀態', ...TAIL_COLUMNS],
  sessions: [
    '場地代碼',
    '場地名稱',
    '行政區',
    '時段',
    '營業日',
    '開始時間',
    '結束時間',
    '備註',
    '適用起日',
    '適用迄日',
    '狀態',
    ...TAIL_COLUMNS,
  ],
  fees: [
    '場地代碼',
    '場地名稱',
    '行政區',
    '方案',
    '品項',
    '費用項目',
    '最低',
    '最高',
    '單位',
    '退還',
    '項目備註',
    '攤位寬（公尺）',
    '攤位深（公尺）',
    '尺寸說明',
    '有電',
    '有水',
    '擺攤限制',
    '方案備註',
    '適用起日',
    '適用迄日',
    '狀態',
    ...TAIL_COLUMNS,
  ],
};

/** 可信度與來源（三種資料共用，CSV 最後 4 欄） */
interface ExportProvenance {
  verificationLevel: VerificationLevel;
  /** 最後確認的台灣日期 'YYYY-MM-DD' */
  verifiedOn: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
}

export interface ExportVenue extends ExportProvenance {
  shortId: string;
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  address: string | null;
  managerOrg: string | null;
  contactPhone: string | null;
  lng: number;
  lat: number;
  aliases: string[];
  websiteUrl: string | null;
  socialUrl: string | null;
  countyName: string | null;
  districtName: string | null;
  status: VenueStatus;
}

interface ExportFactBase extends ExportProvenance {
  venueShortId: string;
  venueName: string;
  districtName: string | null;
  /** 適用起日（含） */
  validFrom: string | null;
  /** 適用迄日的隔天（不含，同資料庫的 daterange 上界） */
  validUntil: string | null;
}

export interface ExportSession extends ExportFactBase {
  sessionType: SessionType;
  recurrence: Recurrence;
  /** 'HH:MM' */
  opensAt: string | null;
  closesAt: string | null;
  note: string | null;
}

export interface ExportFeeComponent {
  component: FeeComponentKind;
  amountMin: number | null;
  amountMax: number | null;
  pctMin: number | null;
  pctMax: number | null;
  unit: FeeUnit | null;
  refundable: boolean;
  note: string | null;
}

export interface ExportFeePlan extends ExportFactBase {
  planLabel: string;
  goodsScope: GoodsScope;
  stallWidthM: number | null;
  stallDepthM: number | null;
  sizeNote: string | null;
  powerAvailable: boolean | null;
  waterAvailable: boolean | null;
  restrictions: string | null;
  note: string | null;
  components: ExportFeeComponent[];
}

/** 總表裡的一個營業時段（伺服器只給現行與還沒開始的） */
export interface ExportOverviewSession {
  sessionType: SessionType;
  recurrence: Recurrence;
  /** 'HH:MM' */
  opensAt: string | null;
  closesAt: string | null;
  /** 隔天收攤（資料表規則：結束時間不晚於開始時間） */
  closesNextDay: boolean;
  /** 適用起日（含） */
  validFrom: string | null;
  /** 適用迄日的隔天（不含） */
  validUntil: string | null;
}

/** 總表的一個場地 */
export interface ExportOverviewVenue extends ExportProvenance {
  shortId: string;
  name: string;
  aliases: string[];
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  countyName: string | null;
  districtName: string | null;
  address: string | null;
  status: VenueStatus;
  /** 估計的位置還沒確認（這種場地確認前不能發佈） */
  locationEstimated: boolean;
  lng: number;
  lat: number;
  sessions: ExportOverviewSession[];
  /** 最新一份攤位清單的攤數；null＝沒有清單 */
  stallTotal: number | null;
  /** 現行與還沒開始的攤位費方案數 */
  feePlans: number;
  /** 實際狀態是招商中的招商筆數 */
  openRecruitments: number;
  sourcePublisher: string | null;
}

/** 縣市摘要的一列 */
export interface ExportCountySummary {
  countyCode: string;
  countyName: string;
  total: number;
  published: number;
  draft: number;
  temporarilyClosed: number;
  permanentlyClosed: number;
  locationEstimated: number;
  kinds: Readonly<Record<VenueKind, number>>;
  nightMarketAny: number;
  withSessions: number;
  withStallList: number;
  withFees: number;
  recruiting: number;
  legalUnknown: number;
  districtsWithVenues: number;
  districtCount: number;
}

export type ExportPage =
  | { kind: 'overview'; total: number; next: string | null; rows: ExportOverviewVenue[] }
  | { kind: 'counties'; total: number; next: string | null; rows: ExportCountySummary[] }
  | { kind: 'venues'; total: number; next: string | null; rows: ExportVenue[] }
  | { kind: 'sessions'; total: number; next: string | null; rows: ExportSession[] }
  | { kind: 'fees'; total: number; next: string | null; rows: ExportFeePlan[] };

export class ExportFormatError extends Error {
  constructor() {
    super('匯出資料的回傳格式不對');
    this.name = 'ExportFormatError';
  }
}

export type ExportProblemReason = 'stuck' | 'tooManyPages' | 'writeFailed' | 'tooLargeForText';

export const EXPORT_PROBLEM_MESSAGES: Readonly<Record<ExportProblemReason, string>> = {
  stuck: '伺服器一直回傳同一頁，匯出停下來了（避免一直重複讀）。請把畫面截圖給 Claude 看。',
  tooManyPages: `資料超過 ${EXPORT_MAX_PAGES} 頁，匯出停下來了。請把畫面截圖給 Claude 看（要改成分批匯出）。`,
  writeFailed: '存檔失敗：手機的空間可能不夠。清出一些空間後再匯出一次。',
  tooLargeForText: '這份資料太大，Android 只能把匯出內容當成文字分享，放不下。請用 iPhone 匯出（會存成檔案）。',
};

/** 匯出停下來的原因（不是伺服器錯誤）：訊息直接給管理員看 */
export class ExportProblem extends Error {
  constructor(readonly reason: ExportProblemReason) {
    super(EXPORT_PROBLEM_MESSAGES[reason]);
    this.name = 'ExportProblem';
  }
}

export const EXPORT_FORMAT_MESSAGE = '伺服器回傳的匯出資料格式不對，匯出停下來了。請把畫面截圖給 Claude 看。';

/** 匯出失敗時給管理員看的說明（權限不足會要求重新登入；自己按停止的訊息是空字串） */
export function exportErrorInfo(error: unknown): AdminErrorInfo {
  if (error instanceof ExportProblem) return { message: error.message, signOut: false };
  if (error instanceof ExportFormatError) return { message: EXPORT_FORMAT_MESSAGE, signOut: false };
  return adminErrorInfo(error, 'export');
}

// ---------------------------------------------------------------------------------------------
// 回傳格式檢查（照伺服器的欄位；型別不對就整個匯出停下來，不輸出一份缺欄位的檔案）
// ---------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isKey = <T extends string>(set: Readonly<Record<T, unknown>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isOptStr = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isOptNum = (v: unknown): v is number | null => v === null || isNum(v);
const isOptBool = (v: unknown): v is boolean | null => v === null || typeof v === 'boolean';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isOptDate = (v: unknown): v is string | null => v === null || (typeof v === 'string' && DATE_RE.test(v));
const TIME_RE = /^\d{2}:\d{2}$/;
const isOptTime = (v: unknown): v is string | null => v === null || (typeof v === 'string' && TIME_RE.test(v));
const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function parseProvenance(r: Obj): ExportProvenance {
  if (
    !isKey(VERIFICATION_LEVEL_LABEL, r.verification_level) ||
    !isOptDate(r.verified_on) ||
    !isOptStr(r.source_title) ||
    !isOptStr(r.source_url)
  ) {
    throw new ExportFormatError();
  }
  return {
    verificationLevel: r.verification_level,
    verifiedOn: r.verified_on,
    sourceTitle: r.source_title,
    sourceUrl: r.source_url,
  };
}

function parseVenue(raw: unknown): ExportVenue {
  if (!isObj(raw)) throw new ExportFormatError();
  const r = raw;
  const provenance = parseProvenance(r);
  const aliases = r.aliases;
  if (
    !isStr(r.short_id) ||
    !isStr(r.name) ||
    !isKey(VENUE_KINDS, r.venue_kind) ||
    !isKey(LEGAL_BASIS, r.legal_basis) ||
    !isOptStr(r.address) ||
    !isOptStr(r.manager_org) ||
    !isOptStr(r.contact_phone) ||
    !isNum(r.lng) ||
    !isNum(r.lat) ||
    !Array.isArray(aliases) ||
    !aliases.every(isStr) ||
    !isOptStr(r.website_url) ||
    !isOptStr(r.social_url) ||
    !isOptStr(r.county_name) ||
    !isOptStr(r.district_name) ||
    !isKey(VENUE_STATUS_LABELS, r.status)
  ) {
    throw new ExportFormatError();
  }
  return {
    ...provenance,
    shortId: r.short_id,
    name: r.name,
    venueKind: r.venue_kind,
    legalBasis: r.legal_basis,
    address: r.address,
    managerOrg: r.manager_org,
    contactPhone: r.contact_phone,
    lng: r.lng,
    lat: r.lat,
    aliases,
    websiteUrl: r.website_url,
    socialUrl: r.social_url,
    countyName: r.county_name,
    districtName: r.district_name,
    status: r.status,
  };
}

/** 時段與攤位費共用的欄位：場地、期間、可信度、來源 */
function parseFactBase(r: Obj): ExportFactBase {
  const provenance = parseProvenance(r);
  if (
    !isStr(r.venue_short_id) ||
    !isStr(r.venue_name) ||
    !isOptStr(r.district_name) ||
    !isOptDate(r.valid_from) ||
    !isOptDate(r.valid_until)
  ) {
    throw new ExportFormatError();
  }
  return {
    ...provenance,
    venueShortId: r.venue_short_id,
    venueName: r.venue_name,
    districtName: r.district_name,
    validFrom: r.valid_from,
    validUntil: r.valid_until,
  };
}

function parseSession(raw: unknown): ExportSession {
  if (!isObj(raw)) throw new ExportFormatError();
  const r = raw;
  const base = parseFactBase(r);
  const recurrence = recurrenceFromPayload(r.recurrence);
  if (
    !recurrence ||
    !isKey(SESSION_TYPES, r.session_type) ||
    !isOptTime(r.opens_at) ||
    !isOptTime(r.closes_at) ||
    !isOptStr(r.note)
  ) {
    throw new ExportFormatError();
  }
  return {
    ...base,
    sessionType: r.session_type,
    recurrence,
    opensAt: r.opens_at,
    closesAt: r.closes_at,
    note: r.note,
  };
}

function parseComponent(raw: unknown): ExportFeeComponent {
  if (!isObj(raw)) throw new ExportFormatError();
  const r = raw;
  if (
    !isKey(FEE_COMPONENT_LABEL, r.component) ||
    !isOptNum(r.amount_min) ||
    !isOptNum(r.amount_max) ||
    !isOptNum(r.pct_min) ||
    !isOptNum(r.pct_max) ||
    !(r.unit === null || isKey(FEE_UNIT_LABEL, r.unit)) ||
    typeof r.refundable !== 'boolean' ||
    !isOptStr(r.note) ||
    // 資料表規則：金額或百分比剛好填一種
    (r.amount_min === null) === (r.pct_min === null)
  ) {
    throw new ExportFormatError();
  }
  return {
    component: r.component,
    amountMin: r.amount_min,
    amountMax: r.amount_max,
    pctMin: r.pct_min,
    pctMax: r.pct_max,
    unit: r.unit,
    refundable: r.refundable,
    note: r.note,
  };
}

function parseFeePlan(raw: unknown): ExportFeePlan {
  if (!isObj(raw)) throw new ExportFormatError();
  const r = raw;
  const base = parseFactBase(r);
  const components = r.components;
  if (
    !isStr(r.plan_label) ||
    !isKey(GOODS_SCOPE_LABEL, r.goods_scope) ||
    !isOptNum(r.stall_width_m) ||
    !isOptNum(r.stall_depth_m) ||
    !isOptStr(r.size_note) ||
    !isOptBool(r.power_available) ||
    !isOptBool(r.water_available) ||
    !isOptStr(r.restrictions) ||
    !isOptStr(r.note) ||
    !Array.isArray(components)
  ) {
    throw new ExportFormatError();
  }
  return {
    ...base,
    planLabel: r.plan_label,
    goodsScope: r.goods_scope,
    stallWidthM: r.stall_width_m,
    stallDepthM: r.stall_depth_m,
    sizeNote: r.size_note,
    powerAvailable: r.power_available,
    waterAvailable: r.water_available,
    restrictions: r.restrictions,
    note: r.note,
    components: components.map(parseComponent),
  };
}

function parseOverviewSession(raw: unknown): ExportOverviewSession {
  if (!isObj(raw)) throw new ExportFormatError();
  const r = raw;
  const recurrence = recurrenceFromPayload(r.recurrence);
  if (
    !recurrence ||
    !isKey(SESSION_TYPES, r.session_type) ||
    !isOptTime(r.opens_at) ||
    !isOptTime(r.closes_at) ||
    typeof r.closes_next_day !== 'boolean' ||
    !isOptDate(r.valid_from) ||
    !isOptDate(r.valid_until)
  ) {
    throw new ExportFormatError();
  }
  return {
    sessionType: r.session_type,
    recurrence,
    opensAt: r.opens_at,
    closesAt: r.closes_at,
    closesNextDay: r.closes_next_day,
    validFrom: r.valid_from,
    validUntil: r.valid_until,
  };
}

function parseOverviewVenue(raw: unknown): ExportOverviewVenue {
  if (!isObj(raw)) throw new ExportFormatError();
  const r = raw;
  const provenance = parseProvenance(r);
  const { aliases, sessions } = r;
  if (
    !isStr(r.short_id) ||
    !isStr(r.name) ||
    !Array.isArray(aliases) ||
    !aliases.every(isStr) ||
    !isKey(VENUE_KINDS, r.venue_kind) ||
    !isKey(LEGAL_BASIS, r.legal_basis) ||
    !isOptStr(r.county_name) ||
    !isOptStr(r.district_name) ||
    !isOptStr(r.address) ||
    !isKey(VENUE_STATUS_LABELS, r.status) ||
    typeof r.location_estimated !== 'boolean' ||
    !isNum(r.lng) ||
    !isNum(r.lat) ||
    !Array.isArray(sessions) ||
    !(r.stall_total === null || nonNegInt(r.stall_total)) ||
    !nonNegInt(r.fee_plans) ||
    !nonNegInt(r.open_recruitments) ||
    !isOptStr(r.source_publisher)
  ) {
    throw new ExportFormatError();
  }
  return {
    ...provenance,
    shortId: r.short_id,
    name: r.name,
    aliases,
    venueKind: r.venue_kind,
    legalBasis: r.legal_basis,
    countyName: r.county_name,
    districtName: r.district_name,
    address: r.address,
    status: r.status,
    locationEstimated: r.location_estimated,
    lng: r.lng,
    lat: r.lat,
    sessions: sessions.map(parseOverviewSession),
    stallTotal: r.stall_total,
    feePlans: r.fee_plans,
    openRecruitments: r.open_recruitments,
    sourcePublisher: r.source_publisher,
  };
}

/** 縣市摘要的件數欄位（伺服器的欄名；都是 0 以上的整數） */
const COUNTY_COUNT_FIELDS = [
  'total',
  'published',
  'draft',
  'temporarily_closed',
  'permanently_closed',
  'location_estimated',
  'night_market_any',
  'with_sessions',
  'with_stall_list',
  'with_fees',
  'recruiting',
  'legal_unknown',
  'districts_with_venues',
  'district_count',
] as const;

function parseCountySummary(raw: unknown): ExportCountySummary {
  if (!isObj(raw)) throw new ExportFormatError();
  const r = raw;
  const kinds = r.kinds;
  // 每種類型都要有（0 也要寫）：少一種就分不出「0 個」還是「伺服器沒算」
  if (
    !isStr(r.county_code) ||
    !isStr(r.county_name) ||
    !isObj(kinds) ||
    !COUNTY_COUNT_FIELDS.every((f) => nonNegInt(r[f])) ||
    !VENUE_KIND_ORDER.every((k) => nonNegInt(kinds[k]))
  ) {
    throw new ExportFormatError();
  }
  const n = (f: (typeof COUNTY_COUNT_FIELDS)[number]): number => r[f] as number;
  return {
    countyCode: r.county_code,
    countyName: r.county_name,
    total: n('total'),
    published: n('published'),
    draft: n('draft'),
    temporarilyClosed: n('temporarily_closed'),
    permanentlyClosed: n('permanently_closed'),
    locationEstimated: n('location_estimated'),
    kinds: Object.fromEntries(VENUE_KIND_ORDER.map((k) => [k, kinds[k] as number])) as Record<VenueKind, number>,
    nightMarketAny: n('night_market_any'),
    withSessions: n('with_sessions'),
    withStallList: n('with_stall_list'),
    withFees: n('with_fees'),
    recruiting: n('recruiting'),
    legalUnknown: n('legal_unknown'),
    districtsWithVenues: n('districts_with_venues'),
    districtCount: n('district_count'),
  };
}

/** 一頁的回傳（{rows, next, total}）→ 型別檢查過的資料 */
export function parseExportPage(kind: ExportKind, raw: unknown): ExportPage {
  if (!isObj(raw)) throw new ExportFormatError();
  const { rows, next, total } = raw;
  if (!Array.isArray(rows) || !(next === null || (isStr(next) && next !== '')) || !nonNegInt(total)) {
    throw new ExportFormatError();
  }
  switch (kind) {
    case 'overview':
      return { kind, total, next, rows: rows.map(parseOverviewVenue) };
    case 'counties':
      return { kind, total, next, rows: rows.map(parseCountySummary) };
    case 'venues':
      return { kind, total, next, rows: rows.map(parseVenue) };
    case 'sessions':
      return { kind, total, next, rows: rows.map(parseSession) };
    case 'fees':
      return { kind, total, next, rows: rows.map(parseFeePlan) };
  }
}

// ---------------------------------------------------------------------------------------------
// 每一筆 → CSV 的格子（還沒加防公式注入的 '：toCsvText 統一處理）
// ---------------------------------------------------------------------------------------------

const text = (v: string | null): string => v ?? '';
const num = (v: number | null): string => (v === null ? '' : String(v));
/** null＝不知道（空白），不能寫成「沒有」 */
const yesNo = (v: boolean | null): string => (v === null ? '' : v ? '有' : '沒有');

export type PeriodState = 'current' | 'ended' | 'upcoming';

export const PERIOD_STATE_LABEL: Readonly<Record<PeriodState, string>> = {
  current: '現行',
  ended: '已結束',
  upcoming: '還沒開始',
};

/** 適用期間（起日含、迄日不含）在 today（台灣日期）是現行、已結束或還沒開始 */
export function periodState(validFrom: string | null, validUntil: string | null, today: string): PeriodState {
  if (validUntil !== null && validUntil <= today) return 'ended';
  if (validFrom !== null && validFrom > today) return 'upcoming';
  return 'current';
}

/** 不含的上界 → 最後一天（和 App 顯示的「到 X 為止」一樣） */
function lastDay(validUntil: string | null): string {
  return validUntil === null ? '' : addDays(validUntil, -1);
}

function provenanceCells(p: ExportProvenance): string[] {
  return [VERIFICATION_LEVEL_LABEL[p.verificationLevel], text(p.verifiedOn), text(p.sourceTitle), text(p.sourceUrl)];
}

export function venueCells(v: ExportVenue): string[] {
  return [
    v.name,
    VENUE_KINDS[v.venueKind].label,
    v.legalBasis === 'unknown' ? LEGAL_UNKNOWN_TEXT : LEGAL_BASIS[v.legalBasis].label,
    text(v.address),
    text(v.managerOrg),
    text(v.contactPhone),
    v.lng.toFixed(6),
    v.lat.toFixed(6),
    v.aliases.join('、'),
    text(v.websiteUrl),
    text(v.socialUrl),
    v.shortId,
    text(v.countyName),
    text(v.districtName),
    VENUE_STATUS_LABELS[v.status],
    ...provenanceCells(v),
  ];
}

export function sessionCells(s: ExportSession, today: string): string[] {
  return [
    s.venueShortId,
    s.venueName,
    text(s.districtName),
    SESSION_TYPES[s.sessionType].label,
    formatRecurrence(s.recurrence),
    text(s.opensAt),
    text(s.closesAt),
    text(s.note),
    text(s.validFrom),
    lastDay(s.validUntil),
    PERIOD_STATE_LABEL[periodState(s.validFrom, s.validUntil, today)],
    ...provenanceCells(s),
  ];
}

/** 費用項目的「單位」欄：金額寫「元／每月」，百分比寫「%（營業額）」（有週期再加上） */
function componentUnit(c: ExportFeeComponent): string {
  if (c.pctMin !== null) return c.unit ? `%（營業額，${FEE_UNIT_LABEL[c.unit]}）` : '%（營業額）';
  return c.unit ? `元／${FEE_UNIT_LABEL[c.unit]}` : '元';
}

function componentCells(c: ExportFeeComponent | null): string[] {
  if (!c) return ['', '', '', '', '', ''];
  const pct = c.pctMin !== null;
  return [
    FEE_COMPONENT_LABEL[c.component],
    num(pct ? c.pctMin : c.amountMin),
    num(pct ? c.pctMax : c.amountMax),
    componentUnit(c),
    // 只有押金有「退還」的意思；其他項目資料表預設 false，寫出來反而誤導
    c.component === 'deposit' ? (c.refundable ? '可退還' : '不退還') : '',
    text(c.note),
  ];
}

/** 一個方案 → 一個費用項目一列（沒有費用項目也有一列） */
export function feePlanRecords(p: ExportFeePlan, today: string): string[][] {
  const head = [p.venueShortId, p.venueName, text(p.districtName), p.planLabel, GOODS_SCOPE_LABEL[p.goodsScope]];
  const tail = [
    num(p.stallWidthM),
    num(p.stallDepthM),
    text(p.sizeNote),
    yesNo(p.powerAvailable),
    yesNo(p.waterAvailable),
    text(p.restrictions),
    text(p.note),
    text(p.validFrom),
    lastDay(p.validUntil),
    PERIOD_STATE_LABEL[periodState(p.validFrom, p.validUntil, today)],
    ...provenanceCells(p),
  ];
  const components: (ExportFeeComponent | null)[] = p.components.length > 0 ? p.components : [null];
  return components.map((c) => [...head, ...componentCells(c), ...tail]);
}

/** 總表：沒有現行或還沒開始的營業時段（和空白分開：空白會被當成沒抓到） */
export const OVERVIEW_NO_SESSIONS = '（尚無）';

/** 總表的「App 狀態」：草稿要講明 App 上看不到（比對時才不會以為已經上線） */
const OVERVIEW_STATUS_TEXT: Readonly<Record<VenueStatus, string>> = {
  ...VENUE_STATUS_LABELS,
  draft: '草稿（App 上看不到）',
};

/**
 * 總表的一個營業時段：「早市 每天（週一公休） 06:00–12:30」「夜市 每週五、六 17:00–翌日01:00」。
 * 還沒開始的加「（2027/01/01 起）」或「（2027/01/01 至 2027/02/28）」；已經開始、有結束日的加「（至 2026/12/31）」
 * （寫法和管理畫面的適用期間相同，迄日是最後一天）。
 */
export function overviewSessionText(s: ExportOverviewSession, today: string): string {
  const base = `${SESSION_TYPES[s.sessionType].label} ${formatRecurrence(s.recurrence)} ${formatTimeRange(
    s.opensAt,
    s.closesAt,
    s.closesNextDay,
  )}`;
  const upcoming = s.validFrom !== null && s.validFrom > today;
  const period = upcoming
    ? formatDateRange(s.validFrom, s.validUntil)
    : s.validUntil !== null
      ? formatDateRange(null, s.validUntil)
      : null;
  return period ? `${base}（${period}）` : base;
}

/** 總表的「營業時段」格：多個時段用「；」接起來（照伺服器的順序：開始時間、類型） */
export function overviewSessionsText(sessions: readonly ExportOverviewSession[], today: string): string {
  if (sessions.length === 0) return OVERVIEW_NO_SESSIONS;
  return sessions.map((s) => overviewSessionText(s, today)).join('；');
}

/** 「標題－發布單位」；標題裡已經有發布單位就不再接（例：「臺北市市場處『傳統市(商)場』：中崙市場」） */
export function overviewSourceText(title: string | null, publisher: string | null): string {
  if (!title) return text(publisher);
  if (!publisher || title.includes(publisher)) return title;
  return `${title}－${publisher}`;
}

export function overviewCells(v: ExportOverviewVenue, today: string): string[] {
  return [
    text(v.countyName),
    text(v.districtName),
    v.name,
    v.aliases.join('、'),
    VENUE_KINDS[v.venueKind].label,
    LEGAL_BASIS[v.legalBasis].label,
    overviewSessionsText(v.sessions, today),
    text(v.address),
    OVERVIEW_STATUS_TEXT[v.status],
    v.locationEstimated ? '是' : '',
    v.stallTotal === null ? '' : `有（${v.stallTotal} 攤）`,
    v.feePlans === 0 ? '' : `有（${v.feePlans} 個方案）`,
    v.openRecruitments === 0 ? '' : v.openRecruitments === 1 ? '招商中' : `招商中（${v.openRecruitments} 筆）`,
    overviewSourceText(v.sourceTitle, v.sourcePublisher),
    text(v.sourceUrl),
    text(v.verifiedOn),
    v.shortId,
    v.lat.toFixed(6),
    v.lng.toFixed(6),
  ];
}

export function countyCells(c: ExportCountySummary): string[] {
  return [
    c.countyName,
    c.total,
    c.published,
    c.draft,
    c.temporarilyClosed,
    c.permanentlyClosed,
    c.locationEstimated,
    ...VENUE_KIND_ORDER.map((k) => c.kinds[k]),
    c.nightMarketAny,
    c.withSessions,
    c.withStallList,
    c.withFees,
    c.recruiting,
    c.legalUnknown,
    c.districtsWithVenues,
    c.districtCount,
  ].map(String);
}

/** 一頁 → CSV 的資料列 */
export function pageRecords(page: ExportPage, today: string): string[][] {
  switch (page.kind) {
    case 'overview':
      return page.rows.map((v) => overviewCells(v, today));
    case 'counties':
      return page.rows.map(countyCells);
    case 'venues':
      return page.rows.map(venueCells);
    case 'sessions':
      return page.rows.map((s) => sessionCells(s, today));
    case 'fees':
      return page.rows.flatMap((p) => feePlanRecords(p, today));
  }
}

/** 檔名：venues-2026-12-04.csv（台灣日期） */
export function exportFileName(kind: ExportKind, today: string): string {
  return `${EXPORT_KINDS[kind].filePrefix}-${today}.csv`;
}

// ---------------------------------------------------------------------------------------------
// 分頁迴圈
// ---------------------------------------------------------------------------------------------

/** 寫檔（iOS：暫存檔；Android：記憶體裡的文字）。begin 一定先呼叫一次 */
export interface ExportSink {
  /** 開一個新的檔案（蓋掉上一次的），寫入標題列 */
  begin(text: string): Promise<void>;
  /** 接在後面 */
  append(text: string): Promise<void>;
}

export interface ExportProgress {
  kind: ExportKind;
  /** 已讀幾筆（場地、縣市、時段或方案） */
  done: number;
  /** 全部幾筆（每一頁伺服器重新數；匯出途中有人新增或刪除會變） */
  total: number;
  /** 已寫入幾列（攤位費一個費用項目一列） */
  lines: number;
}

export interface ExportResult {
  kind: ExportKind;
  /** 匯出幾筆（場地、縣市、時段或方案） */
  count: number;
  /** 資料列數（不含標題） */
  lines: number;
}

export interface RunExportOptions {
  kind: ExportKind;
  /** 讀一頁：after＝上一頁回傳的 next（第一頁是 null） */
  fetchPage: (after: string | null, signal?: AbortSignal) => Promise<ExportPage>;
  sink: ExportSink;
  /** 匯出當天（台灣日期 'YYYY-MM-DD'）：判斷現行、已結束 */
  today: string;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
  /** 測試用：取代重試前的等待 */
  sleep?: (ms: number) => Promise<void>;
  /** 測試用：頁數上限 */
  maxPages?: number;
}

export async function runExport(opts: RunExportOptions): Promise<ExportResult> {
  const { kind, fetchPage, sink, today, onProgress, signal } = opts;
  const maxPages = opts.maxPages ?? EXPORT_MAX_PAGES;
  const stopIfAborted = () => {
    if (signal?.aborted) throw new QueueAbortError();
  };

  stopIfAborted();
  await sink.begin(toCsvText([EXPORT_HEADERS[kind]]));
  let after: string | null = null;
  let count = 0;
  let lines = 0;
  for (let pageNo = 1; ; pageNo += 1) {
    stopIfAborted();
    const cursor: string | null = after;
    let page: ExportPage;
    try {
      page = await withRetry<ExportPage>(
        async () => {
          stopIfAborted(); // 重試前先看是不是已經停止了（停止後不再發請求）
          return fetchPage(cursor, signal);
        },
        {
          retries: MAX_QUERY_RETRIES,
          baseDelayMs: 1000,
          sleep: opts.sleep,
          shouldRetry: (e) => !signal?.aborted && isRetryableError(e),
        },
      );
    } catch (e) {
      // 重試等待中按了停止：不顯示最後一次的網路錯誤（是他自己停的）
      stopIfAborted();
      throw e;
    }
    if (page.kind !== kind) throw new ExportFormatError();
    stopIfAborted();
    const records = pageRecords(page, today);
    if (records.length > 0) await sink.append(toCsvText(records));
    count += page.rows.length;
    lines += records.length;
    onProgress?.({ kind, done: count, total: Math.max(page.total, count), lines });
    if (page.next === null) return { kind, count, lines };
    if (page.rows.length === 0 || page.next === cursor) throw new ExportProblem('stuck');
    if (pageNo >= maxPages) throw new ExportProblem('tooManyPages');
    after = page.next;
  }
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** 匯出中：「已讀 120／450 個場地」；還沒讀到第一頁：「正在讀取場地…」 */
export function exportProgressText(kind: ExportKind, progress: ExportProgress | null): string {
  const meta = EXPORT_KINDS[kind];
  if (!progress) return `正在讀取${meta.label}…`;
  return `已讀 ${fmt(progress.done)}／${fmt(progress.total)} ${meta.unit}`;
}

/** 匯出完成：「匯出 120 個場地。」「匯出 35 個方案、共 80 列（一個費用項目一列）。」；沒有資料另外說 */
export function exportResultText(result: ExportResult): string {
  const meta = EXPORT_KINDS[result.kind];
  if (result.count === 0) return `沒有可以匯出的${meta.label}（示意資料不匯出）。`;
  const lines = result.kind === 'fees' ? `、共 ${fmt(result.lines)} 列（一個費用項目一列）` : '';
  return `匯出 ${fmt(result.count)} ${meta.unit}${lines}。`;
}
