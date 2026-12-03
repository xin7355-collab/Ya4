/**
 * 路由 /manage/[id]：管理模式「場地管理頁」。
 * 畫面在 features/admin/screens/VenueManageScreen：iOS／Android 用 VenueManageScreen.native.tsx，網頁版 VenueManageScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版，連帶把管理用的程式
 * 提到網頁一打開就載入的共用分塊（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/VenueManageScreen';
