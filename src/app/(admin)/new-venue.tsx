/**
 * 路由 /new-venue：管理模式「新增場地」。
 * 畫面在 features/admin/screens/NewVenueScreen：iOS／Android 用 NewVenueScreen.native.tsx，網頁版 NewVenueScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版，連帶把管理用的程式
 * 提到網頁一打開就載入的共用分塊（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/NewVenueScreen';
