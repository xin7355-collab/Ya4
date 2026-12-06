/**
 * CSV 匯入的三種資料（場地、營業時段、攤位費）：選類型、說明與範本、讀檔後的匯入計畫，
 * 以及畫面上隨類型改變的說法（純函式）。每一種的規則在 importVenueCsv.ts、importSessionCsv.ts、importFeeCsv.ts；
 * 上傳、套用、結果的一句話與放棄的說法在 adminImport.ts。
 *
 * 選錯類型：選的類型認不得檔案的標題列、而另外剛好只有一種認得（例如選了「場地」卻選了攤位費的匯出檔）
 * → 改用那一種，預覽最上面說明改了（這時還沒寫入任何資料，確認對話框也寫出要匯入幾個什麼）。
 * 三種的必填欄不重疊（場地要經緯度、時段要「時段」「營業日」、攤位費要「方案」「費用項目」「最低」），
 * 範本與匯出檔不會兩種都認得；兩種以上都認得、或都不認得時照選的類型，顯示那一種的說明（不猜）。
 */
import type { ImportEntityType } from '@/lib/adminImport';
import { VENUE_CSV_ABOUT, csvParseProblemMessage, parseCsv, type CsvAbout, type CsvRecord } from '@/lib/csvParse';
import {
  IMPORT_MAX_ROWS,
  fmtCount,
  type ImportColumn,
  type ImportIssue,
  type ImportPlanSummary,
  type ImportPreviewRow,
} from '@/lib/importCsvShared';
import {
  FEE_CSV_ABOUT,
  FEE_IMPORT_COLUMNS,
  FEE_IMPORT_HEADER_TSV,
  FEE_IMPORT_TEMPLATE_CSV,
  feePlanSummary,
  mapFeeHeader,
  planFeeImport,
  type FeeImportPlan,
  type FeeImportRow,
} from '@/lib/importFeeCsv';
import {
  SESSION_CSV_ABOUT,
  SESSION_IMPORT_COLUMNS,
  SESSION_IMPORT_HEADER_TSV,
  SESSION_IMPORT_TEMPLATE_CSV,
  mapSessionHeader,
  planSessionImport,
  sessionPlanSummary,
  type SessionImportPlan,
  type SessionImportRow,
} from '@/lib/importSessionCsv';
import {
  VENUE_ESTIMATE_COLUMNS,
  VENUE_IMPORT_COLUMNS,
  VENUE_IMPORT_HEADER_TSV,
  VENUE_IMPORT_TEMPLATE_CSV,
  estimatedImportRowNos,
  importRowNames,
  mapVenueHeader,
  planVenueImport,
  venuePlanSummary,
  type VenueImportPlan,
  type VenueImportRow,
} from '@/lib/importVenueCsv';

/** 選類型的順序 */
export const IMPORT_KIND_ORDER: readonly ImportEntityType[] = ['venues', 'venue_sessions', 'stall_fee_plans'];

/** 匯入結果的下一步：場地去「場地清單」看草稿；時段、攤位費去「待更新清單」確認 */
export type ImportNextStep = 'draftVenues' | 'staleFacts';

export interface ImportKind {
  type: ImportEntityType;
  /** 選類型的標籤 */
  label: string;
  /** 選類型的說明（VoiceOver 唸的提示） */
  hint: string;
  /** 「CSV 檔怎麼準備」 */
  rules: readonly string[];
  /** 「看每一欄怎麼填」（和範本、拷貝的標題列是同一份） */
  columns: readonly ImportColumn<string>[];
  /** 範本以外也認得的欄位（場地的估計經緯度）：欄位說明列在後面，範本與拷貝的標題列不放 */
  extraColumns: readonly ImportColumn<string>[];
  /** extraColumns 前面的一句說明 */
  extraColumnsNote: string | null;
  /** 「拷貝標題列」（Tab 分開，貼到試算表的第 1 列會自動分成好幾欄） */
  headerTsv: string;
  /** 「分享範本檔」：檔名與內容（只有標題列，不放範例列，免得範例被當成真的資料匯入） */
  templateFileName: string;
  templateCsv: string;
  /** 整個檔案讀不了時的說明（標題列的例子、「看起來不是○○的 CSV」） */
  about: CsvAbout;
  /** 資料來源卡的副標題 */
  sourceSubtitle: string;
  /** 「開始匯入」：按鈕、確認對話框 */
  startLabel: (count: number) => string;
  confirmTitle: (count: number) => string;
  confirmMessage: string;
  /** 清單上的一筆：場地、時段是一列，攤位費是一個方案（「還有 N 個方案沒有列出來」） */
  itemUnit: string;
  /** 預覽：前幾項、不會匯入的列 */
  previewTitle: (count: number) => string;
  previewSubtitle: string;
  issuesSubtitle: string;
  /** 結果：新增的資料在哪裡看、重複與有問題的清單 */
  addedNote: string;
  duplicatesTitle: (count: number) => string;
  duplicatesSubtitle: string;
  /** 重複的那一筆打開哪個場地的按鈕字 */
  openVenueLabel: string;
  problemsTitle: (count: number) => string;
  problemsSubtitle: string;
  nextStep: ImportNextStep;
  nextLabel: string;
}

const MAX_ROWS_RULE = `存成「CSV UTF-8」；一次最多 ${fmtCount(IMPORT_MAX_ROWS)} 列、2 MB。`;
const VENUE_REF_RULE =
  '場地要先建好（草稿也可以）。用「場地代碼」找最準（場地管理頁、CSV 匯出的檔案上都有）；沒有代碼就寫場地名稱，同名的場地要再寫行政區。';
const KEEP_SCREEN = '匯入時請留在這個畫面、不要關掉 App。';
const ROW_PREVIEW_SUBTITLE = '照檔案裡的列號（第 1 列是欄位名稱）';

export const IMPORT_KINDS: Readonly<Record<ImportEntityType, ImportKind>> = {
  venues: {
    type: 'venues',
    label: '場地',
    hint: '市場、夜市、市集等場地；一列一個場地，匯入成草稿',
    rules: [
      '一列一個場地；第 1 列是欄位名稱（照下面的寫法，政府開放資料常見的寫法也認得）。',
      MAX_ROWS_RULE,
      '座標用經緯度（例：120.684400、24.147700），或 TWD97 二度分帶的 X、Y（公尺，匯入時換算）。澎湖、金門、馬祖的 TWD97 座標還不支援，請改用經緯度。',
      '匯入的場地一律是草稿：在「場地清單」確認、補上營業時段與攤位費後再發佈。',
      '150 公尺內或同一區已經有同名場地的列不會匯入，會列為「疑似重複」。',
      '只知道大概位置的場地（地址對不到門牌）：座標改填「估計經度」「估計緯度」。匯入後標「位置要確認」，確認位置之前不能發佈；3 公里內有同名場地的列會列為「疑似重複」。',
    ],
    columns: VENUE_IMPORT_COLUMNS,
    extraColumns: VENUE_ESTIMATE_COLUMNS,
    extraColumnsNote: '下面幾欄不在範本裡，只有位置是估計的場地才用（一列只填一組座標）：',
    headerTsv: VENUE_IMPORT_HEADER_TSV,
    templateFileName: 'venue-import-template.csv',
    templateCsv: VENUE_IMPORT_TEMPLATE_CSV,
    about: VENUE_CSV_ABOUT,
    sourceSubtitle: '這次匯入的每個場地都會記這個出處',
    startLabel: (n) => `開始匯入 ${fmtCount(n)} 列`,
    confirmTitle: (n) => `匯入 ${fmtCount(n)} 個場地？`,
    confirmMessage: `新增的場地都是草稿（公開頁看不到），確認後再發佈。${KEEP_SCREEN}`,
    itemUnit: '列',
    previewTitle: (n) => `前 ${n} 列`,
    previewSubtitle: ROW_PREVIEW_SUBTITLE,
    issuesSubtitle: '改好檔案再重新選，或先匯入其他列，這幾列之後再補',
    addedNote:
      '新增的場地都是草稿，公開頁看不到：在「場地清單」確認內容、補上營業時段與攤位費，再按「一次發佈草稿」勾選要公開的場地。',
    duplicatesTitle: (n) => `疑似重複（${n} 列，沒有匯入）`,
    duplicatesSubtitle: '是同一個地方就不用匯入；不是的話改名稱（例如加上區名）再重新匯入',
    openVenueLabel: '看現有的場地',
    problemsTitle: (n) => `有問題（${n} 列，沒有匯入）`,
    problemsSubtitle: '照原因改好檔案，只留這幾列重新匯入',
    nextStep: 'draftVenues',
    nextLabel: '到場地清單看草稿',
  },
  venue_sessions: {
    type: 'venue_sessions',
    label: '營業時段',
    hint: '早市、夜市等營業時段；一列一個時段，加到已經建好的場地',
    rules: [
      '一列一個營業時段；第 1 列是欄位名稱（照下面的寫法）。同一個場地有早市和夜市就寫兩列。',
      MAX_ROWS_RULE,
      VENUE_REF_RULE,
      '營業日照平常的說法寫（例：每週六、日；週一至週五；農曆每月初一、十五），看不懂的列會說明怎麼改。',
      '匯入的時段都是「待驗證」；那個場地已經有一樣的時段（類型、營業日、時間都相同）就不會再新增，會列為「已經有」。',
      'CSV 匯出的營業時段檔可以直接拿來改、再匯入：已結束、還沒開始的時段不會匯入。',
    ],
    columns: SESSION_IMPORT_COLUMNS,
    extraColumns: [],
    extraColumnsNote: null,
    headerTsv: SESSION_IMPORT_HEADER_TSV,
    templateFileName: 'session-import-template.csv',
    templateCsv: SESSION_IMPORT_TEMPLATE_CSV,
    about: SESSION_CSV_ABOUT,
    sourceSubtitle: '這次匯入的每個時段都會記這個出處',
    startLabel: (n) => `開始匯入 ${fmtCount(n)} 列`,
    confirmTitle: (n) => `匯入 ${fmtCount(n)} 個營業時段？`,
    confirmMessage: `新增的時段都是「待驗證」；已發佈的場地會馬上在公開頁顯示（標「待驗證」）。${KEEP_SCREEN}`,
    itemUnit: '列',
    previewTitle: (n) => `前 ${n} 列`,
    previewSubtitle: ROW_PREVIEW_SUBTITLE,
    issuesSubtitle: '改好檔案再重新選，或先匯入其他列，這幾列之後再補',
    addedNote:
      '新增的時段都是「待驗證」：已發佈的場地會列在「待更新清單」，草稿場地在場地管理頁看；確認過再按「確認資料仍正確」。',
    duplicatesTitle: (n) => `已經有（${n} 列，沒有匯入）`,
    duplicatesSubtitle: '那個場地已經有一樣的時段，不用再匯入；要改時間請到場地管理頁修改',
    openVenueLabel: '看那個場地',
    problemsTitle: (n) => `有問題（${n} 列，沒有匯入）`,
    problemsSubtitle: '照原因改好檔案，只留這幾列重新匯入',
    nextStep: 'staleFacts',
    nextLabel: '到待更新清單確認',
  },
  stall_fee_plans: {
    type: 'stall_fee_plans',
    label: '攤位費',
    hint: '攤位費方案；一列一個費用項目，同一個方案的列合在一起，加到已經建好的場地',
    rules: [
      '一列一個費用項目：「一般攤位」有租金和清潔費就寫兩列；同一個方案的每一列都要寫場地和方案名稱（不要用合併儲存格）。',
      MAX_ROWS_RULE,
      VENUE_REF_RULE,
      '金額寫整數（元）；營業額抽成寫百分比（例：5）；有範圍才填「最高」。',
      '匯入的方案從今天起有效、都是「待驗證」；那個場地已經有同名、同品項的現行方案就不會匯入，會列為「已經有」（要改價請到場地管理頁修改那個方案）。',
      '一個方案只要有一列有問題，整個方案都不匯入（不會只匯入一部分費用）。',
      'CSV 匯出的攤位費檔可以直接拿來改、再匯入：已結束、還沒開始的方案不會匯入。',
    ],
    columns: FEE_IMPORT_COLUMNS,
    extraColumns: [],
    extraColumnsNote: null,
    headerTsv: FEE_IMPORT_HEADER_TSV,
    templateFileName: 'fee-import-template.csv',
    templateCsv: FEE_IMPORT_TEMPLATE_CSV,
    about: FEE_CSV_ABOUT,
    sourceSubtitle: '這次匯入的每個方案都會記這個出處',
    startLabel: (n) => `開始匯入 ${fmtCount(n)} 個方案`,
    confirmTitle: (n) => `匯入 ${fmtCount(n)} 個攤位費方案？`,
    confirmMessage: `新增的方案從今天起有效、都是「待驗證」；已發佈的場地會馬上在公開頁顯示（標「待驗證」）。${KEEP_SCREEN}`,
    itemUnit: '個方案',
    previewTitle: (n) => `前 ${n} 個方案`,
    previewSubtitle: `${ROW_PREVIEW_SUBTITLE}；一個方案可能有好幾列`,
    issuesSubtitle: '改好檔案再重新選，或先匯入其他方案，這幾個方案之後再補',
    addedNote:
      '新增的方案都是「待驗證」：已發佈的場地會列在「待更新清單」，草稿場地在場地管理頁看；確認過再按「確認資料仍正確」。',
    duplicatesTitle: (n) => `已經有（${n} 個方案，沒有匯入）`,
    duplicatesSubtitle: '那個場地已經有同名、同品項的現行方案：要改價請到場地管理頁修改那個方案，另一種方案請換一個方案名稱',
    openVenueLabel: '看那個場地',
    problemsTitle: (n) => `有問題（${n} 個方案，沒有匯入）`,
    problemsSubtitle: '照原因改好檔案，只留這幾個方案的列重新匯入（同一個方案的每一列都要留）',
    nextStep: 'staleFacts',
    nextLabel: '到待更新清單確認',
  },
};

// ---------------------------------------------------------------------------
// 讀檔後的匯入計畫
// ---------------------------------------------------------------------------

export type PreparedImport =
  | { type: 'venues'; plan: VenueImportPlan }
  | { type: 'venue_sessions'; plan: SessionImportPlan }
  | { type: 'stall_fee_plans'; plan: FeeImportPlan };

export type ImportPlanRow = VenueImportRow | SessionImportRow | FeeImportRow;

export type PrepareImportResult =
  | {
      ok: true;
      prepared: PreparedImport;
      /** 選的類型認不得這個檔案、改用了另一種：原本選的類型（沒改是 null） */
      switchedFrom: ImportEntityType | null;
    }
  | { ok: false; message: string };

/** 標題列有沒有這一種資料的必填欄（只看標題，不看資料列） */
function headerFits(type: ImportEntityType, header: readonly string[]): boolean {
  switch (type) {
    case 'venues':
      return mapVenueHeader(header).ok;
    case 'venue_sessions':
      return mapSessionHeader(header).ok;
    case 'stall_fee_plans':
      return mapFeeHeader(header).ok;
  }
}

function planOf(
  type: ImportEntityType,
  header: readonly string[],
  records: readonly CsvRecord[],
  today: string,
): { ok: true; prepared: PreparedImport } | { ok: false; message: string } {
  switch (type) {
    case 'venues': {
      const r = planVenueImport(header, records);
      return r.ok ? { ok: true, prepared: { type, plan: r.plan } } : r;
    }
    case 'venue_sessions': {
      const r = planSessionImport(header, records, today);
      return r.ok ? { ok: true, prepared: { type, plan: r.plan } } : r;
    }
    case 'stall_fee_plans': {
      const r = planFeeImport(header, records, today);
      return r.ok ? { ok: true, prepared: { type, plan: r.plan } } : r;
    }
  }
}

/**
 * CSV 文字（已經過 decodeCsvBytes）→ 匯入計畫。selected：畫面上選的類型；today：台灣日期 'YYYY-MM-DD'
 * （營業時段、攤位費用來擋已結束、還沒開始的列）。整個檔案的問題回傳白話說明（用選的類型的說法）。
 */
export function prepareImport(selected: ImportEntityType, text: string, today: string): PrepareImportResult {
  const parsed = parseCsv(text, IMPORT_MAX_ROWS);
  if (!parsed.ok) return { ok: false, message: csvParseProblemMessage(parsed, IMPORT_KINDS[selected].about) };
  let type = selected;
  if (!headerFits(selected, parsed.header)) {
    const fits = IMPORT_KIND_ORDER.filter((t) => t !== selected && headerFits(t, parsed.header));
    if (fits.length === 1) type = fits[0] as ImportEntityType;
  }
  const planned = planOf(type, parsed.header, parsed.rows, today);
  if (!planned.ok) return planned;
  return { ok: true, prepared: planned.prepared, switchedFrom: type === selected ? null : selected };
}

/** 改了類型時，預覽最上面的說明 */
export function switchedKindNotice(from: ImportEntityType, to: ImportEntityType): string {
  return `這個檔案是${IMPORT_KINDS[to].label}的 CSV（不是${IMPORT_KINDS[from].label}），已經改成匯入${IMPORT_KINDS[to].label}。`;
}

/** 要上傳的列（攤位費一列是一個方案） */
export function preparedRows(p: PreparedImport): readonly ImportPlanRow[] {
  return p.plan.rows;
}

/** 預覽上方的摘要（mapPointCount：場地預覽地圖上畫了幾個點；其他種類沒有地圖） */
export function preparedSummary(p: PreparedImport, mapPointCount: number): ImportPlanSummary {
  switch (p.type) {
    case 'venues':
      return venuePlanSummary(p.plan, mapPointCount);
    case 'venue_sessions':
      return sessionPlanSummary(p.plan);
    case 'stall_fee_plans':
      return feePlanSummary(p.plan);
  }
}

/** 預覽的前 20 項（攤位費一項是一個方案，附上它在檔案裡的每一列） */
export function preparedPreview(p: PreparedImport): readonly (ImportPreviewRow & { rowNos?: readonly number[] })[] {
  return p.plan.preview;
}

/** 匯入前就擋下的列（攤位費：方案或分不到方案的列） */
export function preparedIssues(p: PreparedImport): readonly ImportIssue[] {
  return p.plan.issues;
}

/** 不會匯入的列數（攤位費一個方案可能好幾列） */
export function preparedIssueLines(p: PreparedImport): number {
  return p.type === 'stall_fee_plans' ? p.plan.badLines : p.plan.issues.length;
}

/** 匯入結果用：送出的列號 → 名稱 */
export function preparedNames(p: PreparedImport | null): Map<number, string> {
  if (!p) return new Map();
  return p.type === 'venues' ? importRowNames(p.plan) : p.plan.names;
}

/** 匯入結果用：位置是估計的列號（只有場地有；從「最近的匯入」打開時沒有檔案，是空的） */
export function preparedEstimatedRows(p: PreparedImport | null): ReadonlySet<number> {
  return p?.type === 'venues' ? estimatedImportRowNos(p.plan) : new Set<number>();
}

/** 匯入結果用：攤位費的方案 → 它在檔案裡的每一列（伺服器只知道第一列）；其他種類沒有 */
export function preparedRowNos(p: PreparedImport | null): ReadonlyMap<number, readonly number[]> | undefined {
  return p?.type === 'stall_fee_plans' ? p.plan.rowNos : undefined;
}
