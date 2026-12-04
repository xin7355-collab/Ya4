/**
 * CSV 解析與輸出（RFC 4180；純函式）。
 *
 * 解析：
 * - 逗號分隔；雙引號包住的欄位可以有逗號、換行，兩個雙引號代表一個雙引號
 * - 換行可以是 CRLF（Excel）、LF（Numbers、Google 試算表）或 CR（舊 Mac）；檔尾的換行不算多一列
 * - 列號＝試算表上的列號（標題是第 1 列）：一格裡有換行仍算一列，空白列也佔一個列號，
 *   這樣錯誤訊息的「第 N 列」和創辦人在 Excel、Numbers 看到的對得上
 * - 空白列（每一格都是空的）不算資料；資料列超過上限只計數、不再保留，回報總列數讓他知道要切成幾個檔
 * - 寬鬆：沒有引號的欄位中間出現引號、結尾引號後面還有字，都照字面保留（Excel 不會產生這種檔，
 *   但手打的 CSV 可能有）；只有引號沒有結尾（檔案被截斷）才算錯，否則後面整個檔案都會被吃進同一格
 * - 一列最多 100 欄：防止一整行逗號（例：2 MB 的 ",,,,"）變成上百萬個空字串吃光記憶體
 *
 * 輸出（csvCell、toCsvText）：給「分享不會匯入的列」「分享沒有匯入的列」、範本檔與 CSV 匯出用。以 = + - @ 開頭（前面可以有空白）或以 Tab、CR 開頭的格子
 * 前面加 '，避免對方用 Excel 打開時被當成公式執行（CSV injection，APP_SPEC §4.10 匯入流程第 7 點）。
 *
 * 還原（restoreCsvCell，parseCsv 每一格都會做）：匯出時加的 ' 在匯入時拿掉，匯出的檔案不改任何值再匯入，內容才會一樣
 * （ROADMAP「CSV 匯出」驗收）。只拿掉「後面接著會被當成公式的字」的那一個 '，所以一般的 'abc 不受影響；
 * 本來就以 ' 開頭、後面接著公式字元的值（例：'=1），輸出時會再多加一個 '（''=1），還原後仍是 '=1，不會少掉。
 */

export const CSV_MAX_COLUMNS = 100;

export interface CsvRecord {
  /** 試算表上的列號（標題是第 1 列） */
  rowNo: number;
  cells: string[];
}

export type CsvParseResult =
  | { ok: true; header: string[]; rows: CsvRecord[] }
  | { ok: false; problem: 'noHeader' | 'noData' }
  | { ok: false; problem: 'unterminatedQuote'; rowNo: number }
  | { ok: false; problem: 'tooManyRows'; dataRows: number; max: number }
  | { ok: false; problem: 'tooManyColumns'; rowNo: number; max: number };

const COMMA = 0x2c;
const QUOTE = 0x22;
const CR = 0x0d;
const LF = 0x0a;

/** 從 pos 開始找下一個逗號或換行；找不到回傳字串長度 */
function nextBreak(text: string, pos: number): number {
  for (let i = pos; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === COMMA || c === LF || c === CR) return i;
  }
  return text.length;
}

function isBlank(cells: readonly string[]): boolean {
  return cells.every((c) => c.trim() === '');
}

/**
 * 解析 CSV 文字（已去掉 BOM）。第一個非空白的列不一定是標題：第 1 列就是標題（試算表的慣例），
 * 標題列整列空白 → noHeader。
 */
export function parseCsv(text: string, maxDataRows: number): CsvParseResult {
  const n = text.length;
  let pos = 0;
  let rowNo = 0;
  let header: string[] | null = null;
  const rows: CsvRecord[] = [];
  let dataRows = 0;
  let cells: string[] = [];

  for (;;) {
    let value: string;
    if (pos < n && text.charCodeAt(pos) === QUOTE) {
      let acc = '';
      let p = pos + 1;
      for (;;) {
        const q = text.indexOf('"', p);
        if (q < 0) return { ok: false, problem: 'unterminatedQuote', rowNo: rowNo + 1 };
        acc += text.slice(p, q);
        if (q + 1 < n && text.charCodeAt(q + 1) === QUOTE) {
          acc += '"';
          p = q + 2;
          continue;
        }
        p = q + 1;
        break;
      }
      const end = nextBreak(text, p);
      value = acc + text.slice(p, end);
      pos = end;
    } else {
      const end = nextBreak(text, pos);
      value = text.slice(pos, end);
      pos = end;
    }
    cells.push(restoreCsvCell(value));
    if (cells.length > CSV_MAX_COLUMNS) {
      return { ok: false, problem: 'tooManyColumns', rowNo: rowNo + 1, max: CSV_MAX_COLUMNS };
    }
    if (pos < n && text.charCodeAt(pos) === COMMA) {
      pos += 1;
      continue;
    }

    // 一列結束（換行或檔尾）
    if (pos < n) pos += text.charCodeAt(pos) === CR && pos + 1 < n && text.charCodeAt(pos + 1) === LF ? 2 : 1;
    rowNo += 1;
    if (header === null) {
      header = cells;
    } else if (!isBlank(cells)) {
      dataRows += 1;
      if (dataRows <= maxDataRows) rows.push({ rowNo, cells });
    }
    cells = [];
    if (pos >= n) break; // 檔尾（最後一個換行之後不算多一列）
  }

  if (header === null || isBlank(header)) return { ok: false, problem: 'noHeader' };
  if (dataRows === 0) return { ok: false, problem: 'noData' };
  if (dataRows > maxDataRows) return { ok: false, problem: 'tooManyRows', dataRows, max: maxDataRows };
  return { ok: true, header, rows };
}

/** 匯入哪一種資料（訊息裡的例子與稱呼）；預設是場地 */
export interface CsvAbout {
  /** 標題列的例子 */
  headerExample: string;
  /** 「看起來不是○○的 CSV」 */
  what: string;
}

export const VENUE_CSV_ABOUT: CsvAbout = { headerExample: '名稱,類型,地址,經度,緯度', what: '場地資料' };

/** 解析失敗的白話說明 */
export function csvParseProblemMessage(r: Exclude<CsvParseResult, { ok: true }>, about: CsvAbout = VENUE_CSV_ABOUT): string {
  switch (r.problem) {
    case 'noHeader':
      return `第 1 列要是欄位名稱（例：${about.headerExample}），現在是空白的。`;
    case 'noData':
      return '檔案沒有資料（只有標題列）。';
    case 'unterminatedQuote':
      return `第 ${r.rowNo} 列有一個雙引號（"）沒有成對，後面的內容都讀不出來。請檢查那一格，或重新從 Excel 另存一次。`;
    case 'tooManyRows':
      return `一次最多匯入 ${r.max.toLocaleString('en-US')} 列，這個檔案有 ${r.dataRows.toLocaleString('en-US')} 列。請把資料分成幾個檔案。`;
    case 'tooManyColumns':
      return `第 ${r.rowNo} 列超過 ${r.max} 欄，看起來不是${about.what}的 CSV。`;
  }
}

/**
 * 可能被試算表當成公式的開頭（OWASP CSV injection）。前面已經有 ' 的也算（'=1 輸出成 ''=1）：
 * 還原時只拿掉一個 '，這樣本來就是 '=1 的值不會在匯出再匯入後變成 =1。
 */
const FORMULA_START_RE = /^'*(?:[\t\r]|\s*[=+\-@])/;
/** 匯出時加過 ' 的格子：一個以上的 '，後面接著公式的開頭 */
const GUARDED_RE = /^'+(?:[\t\r]|\s*[=+\-@])/;

/** 一格輸出成 CSV：防公式注入，再視需要加雙引號 */
export function csvCell(value: string): string {
  const v = FORMULA_START_RE.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** csvCell 的反向：拿掉匯出時為了防公式加的那一個 '（其他的值原樣） */
export function restoreCsvCell(value: string): string {
  return GUARDED_RE.test(value) ? value.slice(1) : value;
}

/** 多列輸出成 CSV 文字（CRLF 換行，Excel 的預設） */
export function toCsvText(rows: readonly (readonly string[])[]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
