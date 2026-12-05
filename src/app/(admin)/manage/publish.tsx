/**
 * 路由 /manage/publish：管理模式「一次發佈草稿」（勾選草稿、一次發佈最多 50 個，ADR-0014 補充二十二）。
 * 固定路徑優先於 /manage/[id]（場地 id 是 UUID，不會剛好叫 publish）。
 * 畫面在 features/admin/screens/BulkPublishScreen：iOS／Android 用 BulkPublishScreen.native.tsx，網頁版 BulkPublishScreen.tsx 導回首頁（ADR-0003）。
 * 平台分流放在畫面、不放在路由檔：路由檔的 *.native.tsx 會被 Expo Router 一起打包進網頁版（ADR-0003 補充）。
 */
export { default } from '@/features/admin/screens/BulkPublishScreen';
