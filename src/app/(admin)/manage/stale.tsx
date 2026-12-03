/**
 * 路由 /manage/stale：管理模式「待更新清單」（跨場地列出該重新確認的資料，最久沒確認的在前）。
 * 固定路徑優先於 /manage/[id]（場地 id 是 UUID，不會剛好叫 stale）。
 * 畫面在 features/admin/screens/StaleFactsScreen：iOS／Android 用 StaleFactsScreen.native.tsx，網頁版 StaleFactsScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/StaleFactsScreen';
