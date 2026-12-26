/**
 * 首頁切換列旁邊的說明文字（HomeHeader 的 modeCaption；VoiceOver 會在內容改變時唸出）。
 *
 * 件數查不到時（離線又沒有快取、手機裡的舊快取沒有各時段的件數）不能說「目前沒有收錄…的縣市」：
 * 那是把「不知道」說成「沒有」（ADR-0016「先看資料，再看錯誤」同一條原則）。這時說「場地數未取得」，
 * 地圖照常可點（APP_SPEC §4.1 空狀態）。還在讀的時候說「載入中」：網路慢時這段有一兩秒，
 * 說「未取得」會讓人以為壞了（2026-12-26 前，沒選時段的第一次打開就是這樣）。
 * 選了時段、一個縣市都沒有時說「沒有「夜市」的資料」，不說沒有收錄：夜市可能收錄了，只是還不知道是哪一類。
 */
import type { CountyDataStatus } from '@/lib/counts';
import { countyCountsForSession } from '@/lib/mapMarkers';
import type { CountyVenueCount, SessionType } from '@/types/domain';

export interface HomeMapCaptionInput {
  /** 篩選中的營業時段名稱（例：夜市）；null＝全部時段 */
  sessionLabel: string | null;
  /** 件數還在讀（第一次打開、舊快取正在重抓）；讀失敗了不算 */
  waiting: boolean;
  /** 件數是否已知（見 sessionCountsKnown） */
  countsKnown: boolean;
  /** 地圖上的縣市標記數 */
  markerCount: number;
}

/** 地圖模式 */
export function homeMapCaption({ sessionLabel, waiting, countsKnown, markerCount }: HomeMapCaptionInput): string {
  const what = sessionLabel ? `「${sessionLabel}」` : '場地';
  if (waiting) return '地圖標記載入中…';
  // 有標記就照實說：就算有些縣市的件數查不到，畫出來的標記本身是對的
  if (markerCount > 0) return `地圖標記：有收錄${what}的縣市，點標記看摘要`;
  if (!countsKnown) return '地圖標記：場地數未取得，地圖仍可點選縣市';
  return sessionLabel ? `目前沒有縣市有${what}的資料` : `目前沒有收錄${what}的縣市`;
}

/**
 * 清單模式：列的是哪些場地、怎麼分組。
 * @param sessionLabel 篩選中的營業時段名稱；null＝全部時段
 * @param countyName 只看哪個縣市；null＝全台
 */
export function homeListCaption(sessionLabel: string | null, countyName: string | null): string {
  const what = `${countyName ?? ''}${sessionLabel ? `「${sessionLabel}」` : '全部時段'}的場地`;
  return `清單：${what}，依${countyName ? '' : '縣市、'}鄉鎮市區分組`;
}

/**
 * 各時段的件數是否已知：每個有場地的縣市都要有（sessionCounts，migration 20261226000003）；
 * 缺一個就不知道那個縣市有沒有這個時段。沒有任何縣市有場地＝已知（真的沒有）。
 * 不知道的情況：件數還沒取得、手機裡是舊版 App 存的快取（沒有這一欄）。
 */
export function sessionCountsKnown(rows: readonly CountyVenueCount[] | undefined): boolean {
  return rows !== undefined && rows.every((r) => r.sessionCounts != null);
}

/**
 * 清單模式寫在縣市標題與「縣市」選單的件數；不知道時回 undefined，呼叫端就不寫。
 * 不能直接用 countyCountsForSession：件數還沒取得、或舊快取沒有各時段的件數時它回空的，每個縣市都會變成「沒有「夜市」的資料」。
 */
export function knownCountyCounts(
  rows: readonly CountyVenueCount[] | undefined,
  sessionType: SessionType | null,
): Record<string, number> | undefined {
  const known = sessionType ? sessionCountsKnown(rows) : rows !== undefined;
  return known ? countyCountsForSession(rows, sessionType) : undefined;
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
