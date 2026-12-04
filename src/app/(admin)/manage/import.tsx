/**
 * 路由 /manage/import：管理模式「CSV 匯入」（場地、營業時段、攤位費；APP_SPEC §4.10 第 7 項）。
 * 固定路徑優先於 /manage/[id]（場地 id 是 UUID，不會剛好叫 import）。
 * 畫面在 features/admin/screens/ImportScreen：iOS／Android 用 ImportScreen.native.tsx，網頁版 ImportScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/ImportScreen';
