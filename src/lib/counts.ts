/**
 * 縣市件數的顯示規則（DESIGN §5.9、§6.1；APP_SPEC §4.1；ADR-0019 全國開放）：
 * - 縣市有沒有資料看件數（v_county_venue_counts），不寫死哪個縣市（以前只有試點臺中市）
 * - 縣市場地數 < 10 時不顯示數字（避免「3 筆」讓人以為資料很完整）
 * - 確定沒有場地的縣市說「資料建置中」；件數還沒取得（第一次載入、離線又沒有快取）時什麼都不說：
 *   不能把「不知道」說成「建置中」（ADR-0016「先看資料，再看錯誤」）
 */

export const MIN_DISPLAY_COUNT = 10;

/** 縣市的資料狀態：data＝有收錄場地；empty＝確定沒有；unknown＝件數還沒取得 */
export type CountyDataStatus = 'data' | 'empty' | 'unknown';

/**
 * @param counts 各縣市件數（只列 > 0 的縣市，同 v_county_venue_counts）；還沒取得時傳 undefined
 */
export function countyDataStatus(counts: Readonly<Record<string, number>> | undefined, code: string): CountyDataStatus {
  if (!counts) return 'unknown';
  const n = counts[code];
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? 'data' : 'empty';
}

/** 要顯示的數字；不足門檻回傳 null */
export function displayCount(n: number | null | undefined): number | null {
  if (n == null || !Number.isFinite(n) || n < MIN_DISPLAY_COUNT) return null;
  return Math.floor(n);
}

/**
 * 縣市狀態的短說明（找攤位、首頁清單「縣市」選單每一列的小字、VoiceOver 標籤的後半段）：
 * 「13 個場地」「已有資料」（不足 10）「資料建置中」；件數還沒取得時回 null（不說）
 * @param sessionLabel 件數只算這個營業時段時傳它的名稱：0 個寫「沒有「夜市」的資料」。
 *   那個縣市有場地，只是沒有這一類（或還不知道是哪一類），說「資料建置中」就錯了
 */
export function countyStatusText(
  status: CountyDataStatus,
  count: number | null | undefined,
  sessionLabel: string | null = null,
): string | null {
  if (status === 'unknown') return null;
  if (status === 'empty') return sessionLabel ? `沒有「${sessionLabel}」的資料` : '資料建置中';
  const shown = displayCount(count);
  return shown == null ? '已有資料' : `${shown} 個場地`;
}

/**
 * 縣市 chip／VoiceOver 標籤：
 * 「臺北市，13 個場地」「臺北市，已有資料」（不足 10）「臺北市，資料建置中」「臺北市」（件數還沒取得）
 */
export function countyAccessibilityLabel(name: string, status: CountyDataStatus, count: number | null | undefined): string {
  const text = countyStatusText(status, count);
  return text ? `${name}，${text}` : name;
}
