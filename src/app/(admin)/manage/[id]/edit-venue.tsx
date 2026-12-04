/**
 * 路由 /manage/[id]/edit-venue：管理模式「修改基本資料」（名稱、類型、合法性、地址、管理單位、電話、網址）。
 * 畫面在 features/admin/screens/EditVenueScreen：iOS／Android 用 EditVenueScreen.native.tsx，網頁版 EditVenueScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版，連帶把管理用的程式
 * 提到網頁一打開就載入的共用分塊（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/EditVenueScreen';
