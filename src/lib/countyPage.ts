/**
 * 縣市頁要畫哪一種版面（APP_SPEC §4.2；ADR-0019 全國開放：不再寫死試點縣市，看有沒有收錄場地）：
 * - data：有收錄場地 → 時段 chip、地圖標記、分類磚、鄉鎮市區清單
 * - empty：確定沒有 →「{縣市}資料建置中」（畫面上不出現任何「0」）
 * - loading：還不知道 → 骨架（不先畫「建置中」再跳成有資料，也不反過來）
 * - unknown：查不到（第一次載入就失敗、又沒有快取）→ 照 data 的版面畫，錯誤訊息＋重試，清單不顯示件數、不收合：
 *   不能把「不知道」說成「沒有」（ADR-0016「先看資料，再看錯誤」）
 *
 * 依據的先後：
 * 1. 各區件數（這頁自己查的，最新）：有列＝data，空陣列＝empty
 * 2. 還沒回來時看各縣市件數（首頁的快取，會存到手機上；從首頁進來時通常已經有）：
 *    > 0 就先畫 data 版面（件數區塊自己顯示骨架）；= 0 先等各區件數（快取可能是舊的），查失敗才用它說 empty
 * 3. 兩個都沒有：查詢中＝loading，失敗＝unknown
 */

export type CountyPageState = 'data' | 'empty' | 'loading' | 'unknown';

export interface CountyPageStateInput {
  /** useDistrictCounts 的資料（只列有場地的區）；還沒回來是 undefined */
  districtRows: readonly unknown[] | undefined;
  /** 各區件數還在第一次載入（TanStack Query 的 isPending） */
  districtPending: boolean;
  /** 首頁各縣市件數裡這個縣市的數字（沒列＝0）；各縣市件數還沒取得時是 undefined */
  countyTotal: number | undefined;
}

export function countyPageState({ districtRows, districtPending, countyTotal }: CountyPageStateInput): CountyPageState {
  if (districtRows !== undefined) return districtRows.length > 0 ? 'data' : 'empty';
  if (countyTotal !== undefined) {
    if (countyTotal > 0) return 'data';
    return districtPending ? 'loading' : 'empty';
  }
  return districtPending ? 'loading' : 'unknown';
}
