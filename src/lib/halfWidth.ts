/**
 * 全形轉半形（Unicode NFKC）：iPhone 中文鍵盤常打出全形數字、全形冒號、全形空白，
 * 表單解析（時間、金額、座標）與搜尋正規化都先經過這裡。
 *
 * 執行環境不支援 String.prototype.normalize 時（少數舊 JS 引擎），至少把全形英數、標點與全形空白轉半形，
 * 不讓輸入在那些手機上整個看不懂。以前 sessionInput、coordsInput、normalizeZh 各有一份一樣的程式，合併到這裡。
 */
export function toHalfWidth(s: string): string {
  try {
    return s.normalize('NFKC');
  } catch {
    return s.replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ');
  }
}
