export interface VenueMiniMapProps {
  /** 記 outbound_click 用（與「Apple 地圖」「Google 地圖」按鈕、行動列「導航」同一筆事件） */
  venueId: string;
  /** 地圖 App 裡標記的名稱 */
  name: string;
  lat: number;
  lng: number;
}
