/**
 * CSV 匯入：檔案大小與編碼檢查、嚴格的 UTF-8 解碼（純函式）。
 *
 * 只收「CSV UTF-8」（APP_SPEC §4.10 匯入流程第 1、2 點）。Excel 在臺灣預設的「CSV（逗號分隔）」是 Big5，
 * 用 UTF-8 讀會變成亂碼寫進資料庫；所以遇到不是合法 UTF-8 的位元組就整個擋下，不猜編碼、不「盡量解」。
 * 也擋下常見的選錯檔：舊版 .xls（OLE2）、UTF-16（Excel 的「Unicode 文字」），以及開頭是 PK 的 zip 格式——
 * 壓縮檔（.zip）、Excel 活頁簿（.xlsx）、Numbers 試算表都是 zip，看目錄裡的檔名分辨（zipDirectory.ts），
 * 各給各的做法；壓縮檔還列出裡面有哪些 CSV。2026-12-06 以前一律當成 Excel，創辦人選到壓縮檔時被叫去用 Numbers 匯出，照做也不會好。
 *
 * 不用 TextDecoder：手機的 JS 引擎（Hermes）不一定有，而且 Jest（Node）有，測試會過、手機卻壞掉。
 * 自己寫的解碼器照 RFC 3629 擋下過長編碼、代理字元與超過 U+10FFFF 的值，行為在哪裡跑都一樣。
 *
 * 大小上限 2 MB：一次最多 1,000 列（APP_SPEC 驗收：1,000 列分 5 批），場地一列通常不到 300 bytes；
 * 先用檔案大小擋（csvSizeProblem），不把大檔整個讀進記憶體（CLAUDE.md 低記憶體原則）。
 */

import { readZipEntryNames } from './zipDirectory';

export const CSV_MAX_BYTES = 2 * 1024 * 1024;

export type CsvFileProblem =
  | 'empty'
  | 'tooLarge'
  | 'zip'
  | 'zipNoCsv'
  | 'zipUnknown'
  | 'xlsx'
  | 'numbers'
  | 'xls'
  | 'utf16'
  | 'notUtf8'
  | 'binary'
  | 'garbled';

// 說明分「用電腦」與「只有手機」兩種做法：創辦人只用 iPhone（CLAUDE.md §0.1）。
// iPhone 的 Numbers 可以打開 Excel 檔再匯出成 CSV（UTF-8）；Big5／UTF-16 的 CSV 在手機上沒有可靠的轉法，請 Claude 轉。
// 兩種做法各一行（\n）：擠成一段在手機上很難看出是兩個選項。
const SAVE_AS_UTF8 = '用電腦：在 Excel 選「另存新檔」，存檔類型選「CSV UTF-8（逗號分隔）」再匯入一次。';
const NUMBERS_EXPORT = '只有手機：用 Numbers 打開這個檔案，點「⋯」→「匯出」→「CSV」，存到「檔案」App 後再選它。';
const ASK_CLAUDE = '只有手機：把檔案傳給 Claude，請它轉成 CSV UTF-8。';

// 壓縮檔：iOS 的「檔案」App 點一下 .zip 就會在同一個位置解壓縮成資料夾（Apple 支援文章 102532）。
// 選檔畫面裡點檔案是「選取」、不會解壓縮，所以要先到「檔案」App。App 自己不解壓縮：要多打包解壓縮函式庫，
// 而且一次只匯入一個 CSV（每種資料分開選），解開後照樣要一個一個選。
const ZIP_HEAD = '這是壓縮檔（.zip），不是 CSV。App 沒辦法直接讀壓縮檔裡面的檔案，要先解壓縮。';
const ZIP_STEPS =
  '怎麼做：先到「檔案」App 點一下這個壓縮檔，同一個位置會多出一個資料夾，裡面就是這些檔案；' +
  '再回來按下面的按鈕，打開那個資料夾，一次選一個 CSV 檔。';

/** 壓縮檔裡的 CSV 最多列幾個（再多只說還有幾個，訊息才不會長到要捲很久） */
export const ZIP_CSV_LIST_MAX = 8;

/**
 * 壓縮檔的說明：列出裡面的 CSV（依路徑排序，資料夾用「›」隔開，跟在「檔案」App 裡一層一層點進去的順序一樣）。
 * shown：解得出來的檔名；csvCount：CSV 總數（含檔名解不出來的，例如 Windows 舊版用 Big5 存檔名）。
 */
export function zipCsvMessage(shown: readonly string[], csvCount: number): string {
  const lines = [ZIP_HEAD];
  if (csvCount > 0) {
    // 用字碼比大小、不用 localeCompare：Hermes 與 Node 的語系排序不一定一樣，測試過了手機上順序卻不同
    const listed = [...shown].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, ZIP_CSV_LIST_MAX);
    lines.push(listed.length > 0 ? `裡面有 ${csvCount} 個 CSV 檔：` : `裡面有 ${csvCount} 個 CSV 檔。`);
    for (const name of listed) lines.push(`・${name}`);
    if (listed.length > 0 && csvCount > listed.length) lines.push(`…還有 ${csvCount - listed.length} 個`);
  }
  lines.push(ZIP_STEPS);
  return lines.join('\n');
}

export const CSV_FILE_MESSAGES: Readonly<Record<CsvFileProblem, string>> = {
  empty: '檔案沒有資料。',
  tooLarge: '檔案超過 2 MB。一次最多匯入 1,000 列，請把資料分成幾個檔案。',
  // 實際顯示的會再列出壓縮檔裡的 CSV（zipCsvMessage）；這裡是不列清單的版本
  zip: zipCsvMessage([], 0),
  zipNoCsv: '這不是 CSV 檔：它是壓縮格式的檔案（例如 .zip 壓縮檔或 Word 文件），裡面也沒有 CSV 檔。請確認選的是 CSV 檔。',
  zipUnknown:
    '這不是 CSV 檔：它是壓縮格式的檔案（.zip 壓縮檔、Excel 活頁簿、Numbers 試算表都是），App 讀不出裡面有什麼。\n' +
    '如果是壓縮檔：先到「檔案」App 點一下它，同一個位置會多出一個資料夾，再選裡面的 CSV 檔。\n' +
    '如果是 Excel 或 Numbers：只有手機就用 Numbers 打開它，點「⋯」→「匯出」→「CSV」；' +
    '用電腦就在 Excel 選「另存新檔」，存檔類型選「CSV UTF-8（逗號分隔）」。',
  xlsx: `這是 Excel 活頁簿（.xlsx），不是 CSV。\n${SAVE_AS_UTF8}\n${NUMBERS_EXPORT}`,
  numbers: `這是 Numbers 試算表（或其他 Apple iWork 檔案），不是 CSV。\n用電腦：在 Numbers 把它輸出成 CSV。\n${NUMBERS_EXPORT}`,
  xls: `這是舊版 Excel 檔（.xls），不是 CSV。\n${SAVE_AS_UTF8}\n${NUMBERS_EXPORT}`,
  utf16: `這個檔案是 UTF-16 編碼（Excel 的「Unicode 文字」）。\n${SAVE_AS_UTF8}\n${ASK_CLAUDE}`,
  notUtf8: `檔案不是 UTF-8 編碼（多半是 Excel 預設的 Big5，中文會變亂碼）。\n${SAVE_AS_UTF8}\n${ASK_CLAUDE}`,
  binary: '這不是文字檔（裡面有不該出現的控制字元）。請確認選的是 CSV 檔。',
  garbled:
    '檔案裡已經有亂碼（\uFFFD），可能是之前存檔時編碼選錯了。請從原始的 Excel 檔重新存一次：' +
    '用電腦就另存新檔、存檔類型選「CSV UTF-8（逗號分隔）」；只有手機就用 Numbers 打開原始檔，點「⋯」→「匯出」→「CSV」。',
};

export type CsvDecodeResult = { ok: true; text: string } | { ok: false; problem: CsvFileProblem; message: string };

function fail(problem: CsvFileProblem): CsvDecodeResult {
  return { ok: false, problem, message: CSV_FILE_MESSAGES[problem] };
}

/** 讀檔之前先看大小（大檔不讀進記憶體）；沒問題回傳 null */
export function csvSizeProblem(size: number | null | undefined): CsvFileProblem | null {
  if (size == null || !Number.isFinite(size) || size < 0) return null; // 拿不到大小：讀完再由 decodeCsvBytes 檢查
  if (size === 0) return 'empty';
  if (size > CSV_MAX_BYTES) return 'tooLarge';
  return null;
}

function startsWith(bytes: Uint8Array, sig: readonly number[]): boolean {
  if (bytes.length < sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) if (bytes[i] !== sig[i]) return false;
  return true;
}

const ZIP_SIG = [0x50, 0x4b, 0x03, 0x04] as const;
const OLE2_SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;

/** 每累積這麼多個 UTF-16 code unit 就先組成字串，避免一次把整個檔案的字元都放在一個超大陣列 */
const FLUSH_UNITS = 8192;

/**
 * 嚴格解碼 UTF-8：有任何不合法的位元組序列就回 null（不用 U+FFFD 取代）。
 * 合法：U+0000–U+10FFFF、不含代理字元（U+D800–U+DFFF）、每個字元用最短的寫法。
 */
export function decodeUtf8Strict(bytes: Uint8Array, start = 0): string | null {
  const n = bytes.length;
  const parts: string[] = [];
  let units: number[] = [];
  let i = start;
  while (i < n) {
    const b0 = bytes[i];
    let cp: number;
    if (b0 < 0x80) {
      cp = b0;
      i += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i + 1 >= n) return null;
      const b1 = bytes[i + 1];
      if ((b1 & 0xc0) !== 0x80) return null;
      cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      i += 2;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 2 >= n) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return null;
      if (b0 === 0xe0 && b1 < 0xa0) return null; // 過長編碼
      if (b0 === 0xed && b1 >= 0xa0) return null; // 代理字元
      cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      i += 3;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 3 >= n) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const b3 = bytes[i + 3];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return null;
      if (b0 === 0xf0 && b1 < 0x90) return null; // 過長編碼
      if (b0 === 0xf4 && b1 >= 0x90) return null; // 超過 U+10FFFF
      cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      i += 4;
    } else {
      // 0x80–0xC1（續位元組開頭、過長的 2 位元組）與 0xF5–0xFF：Big5 的第一個位元組多半落在這裡
      return null;
    }
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      units.push(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    } else {
      units.push(cp);
    }
    if (units.length >= FLUSH_UNITS) {
      parts.push(String.fromCharCode(...units));
      units = [];
    }
  }
  if (units.length > 0) parts.push(String.fromCharCode(...units));
  return parts.join('');
}

/** 文字檔不該有的控制字元：Tab、換行（LF、CR）以外的 C0 與 DEL（逐字比對，不用含控制字元的正規表示式） */
export function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) return true;
  }
  return false;
}

/** b 從位置 at 起是不是這幾個 ASCII 字（lowerCase：英文字母不分大小寫，ascii 要寫小寫） */
function asciiAt(b: Uint8Array, at: number, ascii: string, lowerCase = false): boolean {
  if (at < 0 || at + ascii.length > b.length) return false;
  for (let k = 0; k < ascii.length; k += 1) {
    const c = b[at + k];
    const folded = lowerCase && c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
    if (folded !== ascii.charCodeAt(k)) return false;
  }
  return true;
}

const isName = (b: Uint8Array, ascii: string) => b.length === ascii.length && asciiAt(b, 0, ascii);
const endsWithAscii = (b: Uint8Array, ascii: string, lowerCase = false) =>
  asciiAt(b, b.length - ascii.length, ascii, lowerCase);

/** 最後一個「/」後面（檔名）從哪裡開始 */
function baseNameStart(b: Uint8Array): number {
  for (let i = b.length - 1; i >= 0; i -= 1) if (b[i] === 0x2f) return i + 1;
  return 0;
}

/**
 * 壓縮檔裡的 CSV：副檔名 .csv（不分大小寫）。資料夾（結尾是 /）自然不算；「._」開頭的也不算——
 * Mac 壓縮時附帶的 __MACOSX/ 資料夾裡全是這種檔案（裡面是檔案屬性，不是 CSV，列出來只會讓人選錯）。
 * 用位元組判斷，不先解碼：檔名用 Big5 存的（Windows 舊版內建壓縮）也認得出副檔名，只是列不出名字。
 */
function isCsvEntry(name: Uint8Array): boolean {
  return endsWithAscii(name, '.csv', true) && !asciiAt(name, baseNameStart(name), '._');
}

/** 列出的路徑超過這麼多字只留結尾（檔名在結尾比較有用；壞掉或惡意的檔案可能有好幾萬字的檔名） */
const ZIP_NAME_MAX_CHARS = 80;

/** 壓縮檔裡的路徑 → 要列出來的樣子；不是 UTF-8、有控制字元（含換行、Tab）或 U+FFFD 就不列，只算數量 */
function zipDisplayName(name: Uint8Array): string | null {
  const text = decodeUtf8Strict(name);
  if (text === null || hasControlChar(text) || /[\t\n\r]/.test(text) || text.includes('\uFFFD')) return null;
  const chars = Array.from(
    text
      .split('/')
      .filter((part) => part !== '' && part !== '.')
      .join(' › '),
  );
  return chars.length > ZIP_NAME_MAX_CHARS ? `…${chars.slice(1 - ZIP_NAME_MAX_CHARS).join('')}` : chars.join('');
}

/**
 * 開頭是 PK（zip 格式）的檔案：看目錄裡的檔名分辨是哪一種，各給各的做法。
 * - Excel 活頁簿：一定有 [Content_Types].xml 和 xl/ 資料夾（Office Open XML；Word 是 word/，所以兩個都要有）
 * - Numbers（Pages、Keynote 也一樣）：有 Index/ 底下的 .iwa；iCloud 的版本是 Index.zip
 * - 其他就是一般的壓縮檔：有 CSV 就列出來並說明怎麼解壓縮，沒有就說裡面沒有 CSV
 * 目錄讀不出來（壞掉、只有一部分、ZIP64）：說明涵蓋壓縮檔與 Excel／Numbers 兩種做法
 */
function zipProblem(bytes: Uint8Array): CsvDecodeResult {
  const names = readZipEntryNames(bytes);
  if (names === null) return fail('zipUnknown');
  let contentTypes = false;
  let excelFolder = false;
  let iwork = false;
  let csvCount = 0;
  const shown: string[] = [];
  for (const name of names) {
    if (isName(name, '[Content_Types].xml')) contentTypes = true;
    if (asciiAt(name, 0, 'xl/')) excelFolder = true;
    if (isName(name, 'Index.zip') || (asciiAt(name, 0, 'Index/') && endsWithAscii(name, '.iwa'))) iwork = true;
    if (isCsvEntry(name)) {
      csvCount += 1;
      const display = zipDisplayName(name);
      if (display !== null) shown.push(display);
    }
  }
  if (contentTypes && excelFolder) return fail('xlsx');
  if (iwork) return fail('numbers');
  if (csvCount === 0) return fail('zipNoCsv');
  return { ok: false, problem: 'zip', message: zipCsvMessage(shown, csvCount) };
}

/**
 * 檔案位元組 → 文字。先認出常見的選錯檔（zip 格式的壓縮檔／Excel／Numbers、舊版 .xls、UTF-16），
 * 再嚴格解 UTF-8（開頭的 BOM 拿掉）。
 * 解出來有控制字元（二進位檔、沒有 BOM 的 UTF-16）或已經有 U+FFFD（之前轉碼時壞掉）也擋下。
 */
export function decodeCsvBytes(bytes: Uint8Array): CsvDecodeResult {
  if (bytes.length === 0) return fail('empty');
  if (bytes.length > CSV_MAX_BYTES) return fail('tooLarge');
  if (startsWith(bytes, ZIP_SIG)) return zipProblem(bytes);
  if (startsWith(bytes, OLE2_SIG)) return fail('xls');
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return fail('utf16');
  const text = decodeUtf8Strict(bytes, startsWith(bytes, UTF8_BOM) ? UTF8_BOM.length : 0);
  if (text === null) return fail('notUtf8');
  if (hasControlChar(text)) return fail('binary');
  if (text.includes('\uFFFD')) return fail('garbled');
  if (text.trim() === '') return fail('empty');
  return { ok: true, text };
}
