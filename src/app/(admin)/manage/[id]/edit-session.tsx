/**
 * 路由 /manage/[id]/edit-session?sid=時段 id：管理模式「修改／結束這個時段」（營業時段的從某天起改、更正、結束營業）。
 * 畫面在 features/admin/screens/EditSessionScreen：iOS／Android 用 EditSessionScreen.native.tsx，網頁版
 * EditSessionScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版，連帶把管理用的程式
 * 提到網頁一打開就載入的共用分塊（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/EditSessionScreen';
