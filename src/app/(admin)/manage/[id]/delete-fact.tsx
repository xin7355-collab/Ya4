/**
 * 路由 /manage/[id]/delete-fact?type=venue_session|stall_fee|recruitment&fid=那一筆的 id：
 * 管理模式「刪除（建錯了）」——營業時段、攤位費方案、招商。
 * 畫面在 features/admin/screens/DeleteFactScreen：iOS／Android 用 DeleteFactScreen.native.tsx，網頁版 DeleteFactScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版，連帶把管理用的程式
 * 提到網頁一打開就載入的共用分塊（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/DeleteFactScreen';
