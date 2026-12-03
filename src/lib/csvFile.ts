/**
 * CSV 匯入：檔案大小與編碼檢查、嚴格的 UTF-8 解碼（純函式）。
 *
 * 只收「CSV UTF-8」（APP_SPEC §4.10 匯入流程第 1、2 點）。Excel 在臺灣預設的「CSV（逗號分隔）」是 Big5，
 * 用 UTF-8 讀會變成亂碼寫進資料庫；所以遇到不是合法 UTF-8 的位元組就整個擋下，不猜編碼、不「盡量解」。
 * 也擋下常見的選錯檔：Excel 活頁簿（.xlsx 是 zip，開頭 PK）、舊版 .xls（OLE2）、UTF-16（Excel 的「Unicode 文字」）。
 *
 * 不用 TextDecoder：手機的 JS 引擎（Hermes）不一定有，而且 Jest（Node）有，測試會過、手機卻壞掉。
 * 自己寫的解碼器照 RFC 3629 擋下過長編碼、代理字元與超過 U+10FFFF 的值，行為在哪裡跑都一樣。
 *
 * 大小上限 2 MB：一次最多 1,000 列（APP_SPEC 驗收：1,000 列分 5 批），場地一列通常不到 300 bytes；
 * 先用檔案大小擋（csvSizeProblem），不把大檔整個讀進記憶體（CLAUDE.md 低記憶體原則）。
 */

export const CSV_MAX_BYTES = 2 * 1024 * 1024;

export type CsvFileProblem = 'empty' | 'tooLarge' | 'xlsx' | 'xls' | 'utf16' | 'notUtf8' | 'binary' | 'garbled';

// 說明分「用電腦」與「只有手機」兩種做法：創辦人只用 iPhone（CLAUDE.md §0.1）。
// iPhone 的 Numbers 可以打開 Excel 檔再匯出成 CSV（UTF-8）；Big5／UTF-16 的 CSV 在手機上沒有可靠的轉法，請 Claude 轉。
// 兩種做法各一行（\n）：擠成一段在手機上很難看出是兩個選項。
const SAVE_AS_UTF8 = '用電腦：在 Excel 選「另存新檔」，存檔類型選「CSV UTF-8（逗號分隔）」再匯入一次。';
const NUMBERS_EXPORT = '只有手機：用 Numbers 打開這個檔案，點「⋯」→「匯出」→「CSV」，存到「檔案」App 後再選它。';
const ASK_CLAUDE = '只有手機：把檔案傳給 Claude，請它轉成 CSV UTF-8。';

export const CSV_FILE_MESSAGES: Readonly<Record<CsvFileProblem, string>> = {
  empty: '檔案沒有資料。',
  tooLarge: '檔案超過 2 MB。一次最多匯入 1,000 列，請把資料分成幾個檔案。',
  xlsx: `這是 Excel 活頁簿（.xlsx），不是 CSV。\n${SAVE_AS_UTF8}\n${NUMBERS_EXPORT}`,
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

/**
 * 檔案位元組 → 文字。先認出常見的選錯檔（xlsx、xls、UTF-16），再嚴格解 UTF-8（開頭的 BOM 拿掉）。
 * 解出來有控制字元（二進位檔、沒有 BOM 的 UTF-16）或已經有 U+FFFD（之前轉碼時壞掉）也擋下。
 */
export function decodeCsvBytes(bytes: Uint8Array): CsvDecodeResult {
  if (bytes.length === 0) return fail('empty');
  if (bytes.length > CSV_MAX_BYTES) return fail('tooLarge');
  if (startsWith(bytes, ZIP_SIG)) return fail('xlsx');
  if (startsWith(bytes, OLE2_SIG)) return fail('xls');
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return fail('utf16');
  const text = decodeUtf8Strict(bytes, startsWith(bytes, UTF8_BOM) ? UTF8_BOM.length : 0);
  if (text === null) return fail('notUtf8');
  if (hasControlChar(text)) return fail('binary');
  if (text.includes('\uFFFD')) return fail('garbled');
  if (text.trim() === '') return fail('empty');
  return { ok: true, text };
}
