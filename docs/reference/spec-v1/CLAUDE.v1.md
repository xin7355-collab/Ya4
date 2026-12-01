# CLAUDE.md — 攤販人生專案守則

你正在協助開發 Vendor Life Taiwan（攤販人生），台灣擺攤資訊地圖平台。

開始任何任務前：
1. 閱讀本檔案及docs/APP_SPEC.md、DATABASE.md、DESIGN.md、DEVELOPMENT.md、ROADMAP.md。
2. 查看目前Git狀態及專案現況。
3. 先提出符合當前階段的最小工作範圍，不擅自擴大。

技術方向：
Expo、React Native、TypeScript、Expo Router、Supabase、PostgreSQL、TanStack Query、Zustand、Reanimated。地圖SDK需經技術驗證及授權評估後選定。

規則：
- 模組化、可維護、可擴充。
- 不將所有程式碼塞入單一檔案。
- 不擅自更改既有資料庫Schema；變更須migration。
- RLS及權限不能只靠前端控制。
- Service Role Key不可放在App客戶端。
- 公開資訊需有來源、更新日期及驗證狀態。
- Demo資料需清楚標示。
- 先完成當前階段，不一次實作所有功能。
- 每項功能需涵蓋載入、空、錯誤狀態。
- 每次任務完成，執行可用的lint、typecheck、test。
- 測試失敗不可宣稱完成；回報失敗及原因。
- 保留既有功能，避免不必要重構。

完成工作時回報：
1. 修改內容。
2. 修改檔案。
3. 執行的測試及結果。
4. 未完成項目/風險。
5. 建議下一個單一任務。
