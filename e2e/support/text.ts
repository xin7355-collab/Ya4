/** 把字串轉成可放進正規表示式的字面值（場地名稱含【】、（）等符號） */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 是否含有「單獨的 0」（例：「0 個場地」「夜市 0」），
 * 不把 10、2026/01/01、0.5、第1版 這類數字的一部分算進去。
 */
export const STANDALONE_ZERO = /(^|[^\d.,:/])0(?![\d.,:/])/;
