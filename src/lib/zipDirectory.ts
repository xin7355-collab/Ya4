/**
 * 讀 zip 檔的目錄（central directory），只拿每個項目的檔名位元組，不解壓縮（純函式）。
 *
 * 為什麼：CSV 匯入的選檔器接受所有檔案（src/services/files/csvPicker.ts），開頭是 PK 的檔案有好幾種：
 * Excel 活頁簿（.xlsx）、Numbers 試算表、一般的壓縮檔（.zip）。原本一律當成 Excel；2026-12-06 創辦人選到
 * Claude 給的壓縮檔，畫面卻叫他用 Numbers 另存（Numbers 打不開壓縮檔，照做也不會好）。
 * 看目錄裡的檔名才分得出是哪一種、壓縮檔裡有哪些 CSV（分類與說明在 csvFile.ts）。
 *
 * - 只讀檔名，不碰壓縮過的內容：不用解壓縮函式庫，也不多佔記憶體（檔案在 csvPicker 已經整個讀進來，最多 2 MB）。
 * - 壞掉、被截斷、分割或 ZIP64 的檔案回傳 null（看不出來），不丟例外：呼叫端改用比較籠統的說明。
 * - 每個位置都先檢查範圍；最多讀 ZIP_MAX_ENTRIES 個項目，壞掉或惡意的檔案不會讓手機卡住。
 */

/** 最多讀幾個項目（Excel、Numbers、我們給的壓縮檔都只有幾十個） */
export const ZIP_MAX_ENTRIES = 5000;

/** 目錄結尾（End of Central Directory）固定 22 bytes，後面可以接最多 65535 bytes 的註解 */
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
/** 目錄裡每一個項目的固定長度（後面接檔名、額外欄位、註解） */
const ENTRY_SIZE = 46;

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
// >>> 0：最高位元是 1 時保持正數（JS 的位元運算是 32 位元有號整數）
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/** 位置 i 是不是簽章 PK＋s2＋s3（範圍外一律不是） */
function signatureAt(b: Uint8Array, i: number, s2: number, s3: number): boolean {
  return i >= 0 && i + 4 <= b.length && b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === s2 && b[i + 3] === s3;
}

/**
 * 從檔尾往前找目錄結尾。註解長度要剛好接到檔尾才算：資料或註解裡碰巧出現同樣的 4 個 bytes 不會被當成目錄結尾。
 * 找不到回傳 -1。
 */
function findEndOfDirectory(b: Uint8Array): number {
  const last = b.length - EOCD_SIZE;
  const first = Math.max(0, last - MAX_COMMENT);
  for (let i = last; i >= first; i -= 1) {
    if (signatureAt(b, i, 0x05, 0x06) && i + EOCD_SIZE + u16(b, i + 20) === b.length) return i;
  }
  return -1;
}

/**
 * zip 目錄裡每個項目的檔名（原始位元組，照目錄的順序）；看不出來回傳 null。
 * 檔名的編碼由呼叫端決定（多半是 UTF-8；Windows 內建的壓縮可能是 Big5）。
 */
export function readZipEntryNames(b: Uint8Array): Uint8Array[] | null {
  const end = findEndOfDirectory(b);
  if (end < 0) return null;
  const thisDisk = u16(b, end + 4);
  const directoryDisk = u16(b, end + 6);
  const count = u16(b, end + 10);
  const size = u32(b, end + 12);
  const offset = u32(b, end + 16);
  // 分割成好幾個檔的壓縮檔：不處理。ZIP64（欄位放 0xFFFF／0xFFFFFFFF，真正的值在別處）也不處理，
  // 不用另外判斷：項目數 0xFFFF 超過上限、目錄大小或位置 0xFFFFFFFF 會超出檔案，下面兩行就擋下
  if (thisDisk !== 0 || directoryDisk !== 0) return null;
  if (count > ZIP_MAX_ENTRIES) return null;
  const directoryEnd = offset + size;
  if (directoryEnd > end) return null;

  const names: Uint8Array[] = [];
  let p = offset;
  for (let k = 0; k < count; k += 1) {
    if (p + ENTRY_SIZE > directoryEnd || !signatureAt(b, p, 0x01, 0x02)) return null;
    const nameLength = u16(b, p + 28);
    const next = p + ENTRY_SIZE + nameLength + u16(b, p + 30) + u16(b, p + 32);
    if (next > directoryEnd) return null;
    names.push(b.subarray(p + ENTRY_SIZE, p + ENTRY_SIZE + nameLength));
    p = next;
  }
  return names;
}
