# DEVELOPMENT — 開發規則

## 技術
Expo、React Native、TypeScript、Expo Router、Supabase、PostgreSQL、TanStack Query、Zustand、Reanimated、Lucide Icons。地圖SDK先做技術驗證再定案，評估iOS/Android支援、台灣地圖資料、費用、授權及標記/GeoJSON互動。

## 工程規則
- 使用模組化架構，避免單一巨型檔案。
- 以功能切分features。
- route頁面只組合功能，不承載全部商業邏輯。
- 資料型別與Schema集中管理。
- 使用環境變數；禁止將Service Role Key提交或放入客戶端。
- 每次資料庫變更需migration。
- RLS需在功能公開前完成。
- 對載入、空資料、錯誤、離線/網路失敗狀態設計UI。
- 重要操作需有確認或回饋。
- 不以虛構資料冒充真實資訊；demo資料明確標記。
- 先使用少量seed資料驗證流程。
- 每個功能需有測試或明確手動驗證步驟。
- 不大幅重構未經確認的既有功能。

## 開發工作流程
1. 讀取CLAUDE.md與docs。
2. 查看git status。
3. 確認當前任務與驗收條件。
4. 實作最小範圍。
5. 執行lint/typecheck/test。
6. 修正錯誤。
7. 更新進度與文件。
8. 回報修改檔案、測試結果、已知問題及下一步。

## MVP驗收
- 可在手機或模擬器啟動。
- 五個底部入口可正常切換。
- 縣市/行政區瀏覽流程可操作。
- 地點列表、詳細資訊、搜尋、收藏可測試。
- Supabase連線失敗時有清楚錯誤狀態。
- 投稿進入待審核，不直接修改公開資料。
- 管理者可建立、修改及審核地點資料。
- Migration與Seed可重複執行或有清楚說明。
