/**
 * 首頁地圖模式切換列下方的說明文字（HomeHeader 的 modeCaption；VoiceOver 會在內容改變時唸出）。
 *
 * 件數查不到時（離線又沒有快取、時段件數查詢失敗）不能說「目前沒有收錄…的縣市」：
 * 那是把「不知道」說成「沒有」（ADR-0016「先看資料，再看錯誤」同一條原則）。這時說「場地數未取得」，
 * 地圖照常可點（APP_SPEC §4.1 空狀態）。
 * 選了時段、一個縣市都沒有時說「沒有「夜市」的資料」，不說沒有收錄：夜市可能收錄了，只是還沒有營業時間資料。
 */
import type { CountyDataStatus } from '@/lib/counts';

export interface HomeMapCaptionInput {
  mode: 'map' | 'list';
  /** 篩選中的營業時段名稱（例：夜市）；null＝全部時段 */
  sessionLabel: string | null;
  /** 時段件數還在第一次載入 */
  waiting: boolean;
  /** 件數是否已知（見 sessionCountsKnown） */
  countsKnown: boolean;
  /** 地圖上的縣市標記數 */
  markerCount: number;
}

export function homeMapCaption({ mode, sessionLabel, waiting, countsKnown, markerCount }: HomeMapCaptionInput): string {
  const what = sessionLabel ? `「${sessionLabel}」` : '場地';
  if (mode === 'list') return `清單：${sessionLabel ? `「${sessionLabel}」` : '全部時段'}的場地，依縣市、鄉鎮市區分組`;
  if (waiting) return '地圖標記載入中…';
  // 有標記就照實說：就算有些縣市的件數查不到，畫出來的標記本身是對的
  if (markerCount > 0) return `地圖標記：有收錄${what}的縣市，點標記看摘要`;
  if (!countsKnown) return '地圖標記：場地數未取得，地圖仍可點選縣市';
  return sessionLabel ? `目前沒有縣市有${what}的資料` : `目前沒有收錄${what}的縣市`;
}

/**
 * 件數是否已知：
 * - 縣市總數（county-counts）要有資料
 * - 篩選時段時，每個總數 > 0 的縣市都要有各區件數；缺一個就不知道那個縣市有沒有這個時段
 */
export function sessionCountsKnown(
  totalsLoaded: boolean,
  sessionFiltered: boolean,
  countiesWithData: readonly string[],
  rowsByCounty: Readonly<Record<string, unknown>>,
): boolean {
  if (!totalsLoaded) return false;
  if (!sessionFiltered) return true;
  return countiesWithData.every((code) => rowsByCounty[code] !== undefined);
}

/**
 * 首頁縣市 chip 的樣子（APP_SPEC §4.1、DESIGN §6.1「chip 備援」；ADR-0019），欄位直接展開給 Chip：
 * - 有資料：填色強調＋件數（呼叫端先用 displayCount 處理過：< 10 或查不到是 null）。
 *   強調不是「已選取」——以前用 selected，VoiceOver 會在件數後面多唸「已選取」，
 *   聽起來像篩選條件被選了；所以刻意沒有 selected 欄位。
 * - 確定沒有：不顯示件數，名稱後面小字「建置中」。
 * - 件數還沒取得：一般外觀，不顯示件數也不寫「建置中」（不知道就不說，ADR-0016）。
 */
export interface CountyChipView {
  count: number | null;
  note: string | null;
  emphasized: boolean;
}

export function countyChipView(status: CountyDataStatus, shownCount: number | null): CountyChipView {
  if (status === 'data') return { count: shownCount, note: null, emphasized: true };
  if (status === 'empty') return { count: null, note: '建置中', emphasized: false };
  return { count: null, note: null, emphasized: false };
}

/**
 * 全台地圖的 VoiceOver 摘要（地圖本身不開放逐一點縣市，見 TaiwanMap）：
 * - 件數還沒取得：只說是哪張地圖（不知道就不說哪些有資料）
 * - 有資料的縣市照縣市清單的順序列出；全部都有就不列
 * @param namesWithData 有資料的縣市名稱；件數還沒取得時傳 null
 * @param totalCounties 縣市總數（22）
 */
export function taiwanMapA11yLabel(namesWithData: readonly string[] | null, totalCounties: number): string {
  if (namesWithData === null) return '台灣縣市地圖。';
  if (namesWithData.length === 0) return '台灣縣市地圖。目前各縣市資料都在建置中。';
  if (namesWithData.length >= totalCounties) return '台灣縣市地圖。每個縣市都已有資料。';
  return `台灣縣市地圖。已有資料：${namesWithData.join('、')}；其他縣市資料建置中。`;
}
