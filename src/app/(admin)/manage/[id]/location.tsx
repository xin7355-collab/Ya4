/**
 * 路由 /manage/[id]/location：管理模式「改位置」（在地圖上移動場地的標記；位置在區界外時的「位置沒錯」）。
 * 畫面在 features/admin/screens/LocationScreen：iOS／Android 用 LocationScreen.native.tsx，網頁版 LocationScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版，連帶把管理用的程式
 * 提到網頁一打開就載入的共用分塊（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/LocationScreen';
