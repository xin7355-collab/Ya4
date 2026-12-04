/**
 * 網頁版不畫小地圖（APP_SPEC §4.4 位置：「Web：只顯示地址＋外部連結」）：網頁沒有內建地圖元件，
 * 位置卡片的「Apple 地圖」「Google 地圖」按鈕就是看位置的方式。
 * 這個檔案存在的目的是讓網頁打包不必載入 react-native-maps（npm run web:export 會檢查）。
 */
import type { VenueMiniMapProps } from './VenueMiniMap.types';

export function VenueMiniMap(_props: VenueMiniMapProps) {
  return null;
}
