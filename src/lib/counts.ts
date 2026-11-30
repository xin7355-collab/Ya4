/**
 * 件數顯示規則（DESIGN §5.9、§6.1；APP_SPEC §4.1）：
 * 縣市場地數 < 10 時不顯示數字（避免「0 筆」「3 筆」讓人以為資料很完整），
 * 非試點縣市一律顯示「建置中」。
 */

export const MIN_DISPLAY_COUNT = 10;

/** 要顯示的數字；不足門檻回傳 null */
export function displayCount(n: number | null | undefined): number | null {
  if (n == null || !Number.isFinite(n) || n < MIN_DISPLAY_COUNT) return null;
  return Math.floor(n);
}

/**
 * 縣市 chip／VoiceOver 標籤：
 * 「臺中市，試點，13 個場地」「臺中市，試點」（不足 10）「臺北市，資料建置中」
 */
export function countyAccessibilityLabel(name: string, isPilot: boolean, count: number | null | undefined): string {
  if (!isPilot) return `${name}，資料建置中`;
  const shown = displayCount(count);
  return shown == null ? `${name}，試點` : `${name}，試點，${shown} 個場地`;
}
