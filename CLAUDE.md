# CLAUDE.md — 攤販人生 Vendor Life Taiwan

> 每次開啟本專案都先讀這份。這裡是**規則**；細節在 `docs/`。與 `docs/` 衝突時以 `docs/adr/` 的最新決策為準，並回報衝突。

## 1. 專案是什麼
以台灣地圖為入口的「攤販擺攤情報」App：幫攤販找到市場、夜市、活動、廟會的擺攤地點，並看到**營業時段、攤位費、招商狀態、資料來源與新鮮度**。
- 主要使用者：攤販（含想入行者）。消費者功能（攤商名錄、商品）是 P2 以後。
- 探索路徑：台灣 → 縣市 → 鄉鎮市區 → 場地 →（P2）攤位／攤商 → 商品。
- 試點：臺中市（29 區）。創辦人非工程師、只用 iPhone，介面一律 Mobile-first。

必讀：`docs/ARCHITECTURE_REVIEW.md`（為什麼這樣設計）、`docs/APP_SPEC.md`、`docs/DATABASE.md`、`docs/DESIGN.md`、`docs/DEVELOPMENT.md`、`docs/ROADMAP.md`、`docs/adr/*`。

## 2. 技術棧（已定案，不得擅自更換）
- Expo SDK 58（expo 58.x、React Native 0.88、React 19.3）、TypeScript strict、Expo Router（**路由在 `src/app/`**）。
- 地圖：L1–L3 用 `react-native-svg` 畫預先產生的 SVG 選區（`assets/maps/`，由 `npm run map:build` 產生，**禁止手改**）；L4 場地點位用 `react-native-maps`（只能出現在 `*.native.tsx`，web 用 `*.web.tsx` 替代）。
- 資料：Supabase（Postgres + PostGIS + Auth + Storage）、TanStack Query（伺服器資料）、Zustand（UI 與本機狀態）。
- 只用 **Expo Go 內建**的原生模組（P1 規則）；要加需要 development build 的套件，先寫 ADR 並徵求同意。

### Expo 已改版，不要相信記憶
- 讀 `package.json` 的 expo 主版本；API 以 `node_modules/<pkg>/build/*.d.ts` 或 Context7 文件為準（docs.expo.dev 可能無法連線）。
- `Tabs` 要從 `expo-router/js-tabs` 匯入（從 `expo-router` 匯入的已 deprecated）；`Stack` 從 `expo-router`。
- 安裝套件用 `npx expo install <pkg>`（離線環境加 `EXPO_OFFLINE=1`），不要直接 `npm install` 原生套件。
- `ios/`、`android/` 由 CNG 產生，**不得手動建立或修改**；原生設定寫在 `app.json` / config plugin。

## 3. 指令
```bash
npm start                 # 開發伺服器（iPhone 用 Expo Go 掃 QR code）
npm run typecheck         # TypeScript 檢查（必須 0 錯誤）
npm test                  # Jest 單元測試（src/lib、src/features、src/services）
npm run check             # typecheck + jest（CI 同款）
npm run db:test           # 在本機 PostGIS 套用全部 migration + seed 並跑 SQL 測試（含 RLS）
npm run map:build         # 重新產生地圖資產與行政區 seed
npm run web:export        # 驗證 web 打包（react-native-maps 不得被打包進 web）
```
**完成任何工作前**：`npm run typecheck`、`npm test` 必須通過；動到 `supabase/` 時 `npm run db:test` 必須通過。失敗先修，不要帶著錯誤往下做。

## 4. 目錄規則
```
src/app/            路由（只放畫面，不放商業邏輯）
src/components/     UI 元件（map/ venue/ common/ …）
src/features/       功能模組的 hooks（TanStack Query）與功能元件
src/services/       supabase client、repositories（Mock / Supabase 兩實作）、location
src/lib/            純函式（normalizeZh、freshness、fee、schedule…），每個都要有 jest 測試
src/constants/      theme tokens、場次/場地類型註冊表、出處標示
src/types/          domain 型別、地圖資產型別
src/store/          Zustand 狀態（收藏、篩選；收藏經 src/services/storage 存 SQLite）
src/hooks/          共用 hooks（主題、debounce…）
src/data/demo/      示意資料（一律標示「示意」，上線前移除）
assets/maps/        產生的地圖資產（禁止手改）
supabase/migrations 資料庫 migration（只增不改）
supabase/seed/      01 行政區（產生）/ 02 參考資料 / 03 示意資料（禁止載入正式環境）
supabase/tests/     SQL 測試
scripts/            地圖產生器、資料庫測試腳本
docs/               規格與決策
```
不要把程式塞進單一檔案；畫面檔超過約 300 行就拆元件。

## 5. 資料與資料庫鐵律
1. **每次改資料庫都新增一支 migration**（`supabase/migrations/YYYYMMDDHHMMSS_描述.sql`）。已合併的 migration 禁止修改。
2. 每張 public 表建立後**立刻** `enable row level security` 並寫 policy；view 一律 `with (security_invoker = true)`；`SECURITY DEFINER` 函式必須 `set search_path = ''` 並完整限定名稱，且撤銷 anon/public 的 execute（除非刻意公開）。
3. 權限判斷只用 `public.is_admin()` / `public.has_role()`（查角色表），**絕不讀 `user_metadata`**。
4. 一般使用者對事實資料只有 SELECT；所有寫入經 RPC 或 `submissions`（審核流程），並寫入稽核紀錄。
5. 行政區主鍵是內政部代碼（縣市 5 碼、鄉鎮 8 碼）；不手打行政區清單。官方名稱用「臺」，搜尋要台／臺互通（`normalize_zh` / `normalizeZh` 規則必須一致）。
6. 場地的「早市／黃昏市場／夜市」是**營業時段**（`venue_sessions.session_type`），不是場地類型。
7. 攤位費 = 方案（`stall_fee_plans`）＋組成（`stall_fee_components`）；金額用整數新台幣；改價＝關閉舊期間＋新增一列，不直接覆蓋。
8. 每筆易變事實都要有來源（`source_id`）、驗證等級、驗證時間；新鮮度由 view 計算，不寫死在欄位。
9. 座標一律 WGS84（EPSG:4326）；匯入其他座標系統（TWD97 TM2 3826/3825）時在伺服器端 `ST_Transform`。
10. 空間查詢只透過 RPC（`venues_in_bbox`、`venues_nearby`、`search_places`、`find_venues`），統計用 view（`v_county_venue_counts` 等），禁止前端撈全表再過濾或自行加總；查詢必須明列欄位，禁止 `select('*')`（敏感欄位以欄位層級權限封鎖，`select *` 會失敗）。
11. **安全審查學到的規則**（違反即退件）：
    - 內部欄位（`created_by`、`deleted_reason`、內部備註、審核者 id、上傳者 id、sha256）不得對 anon／authenticated 開放；新增欄位時一併檢查欄位層級 grant。
    - 計數型限流與上限檢查前先取 `pg_advisory_xact_lock`，否則併發可超量。
    - 所有對外 RPC 的文字參數要有長度上限、陣列要有元素上限。
    - 投稿目標必須是公開可見的資料（不得藉投稿探測或發佈草稿）；任何人不得核准自己的投稿；設定 `official_confirmed` 或 `legal_basis` 需管理員（aal2）。
    - 管理員與審核員都需 MFA（aal2）；審核者／處理者欄位由 trigger 寫入，不開放用戶端更新。
    - 用戶端錯誤用自訂 SQLSTATE `PT4xx`（PostgREST 會映射成對應 HTTP 狀態），不要依賴內建錯誤碼的 HTTP 映射。

## 5.1 日期與時間鐵律（台灣固定 UTC+8，無日光節約）
- 全天性欄位用 `date`／`daterange`；有明確時刻（報名截止 17:00、起駕 23:00）用 `timestamptz`。
- SQL 判斷「今天、已結束、還剩幾天」一律用 `public.taipei_today()`，不要用 `current_date`（Supabase 預設 UTC）。
- 前端把日期當 `'YYYY-MM-DD'` 字串處理，**禁止 `new Date('YYYY-MM-DD')`**（會被當 UTC 午夜，海外時區差一天）；需要運算時以 Asia/Taipei 為準。
- 農曆：前端不打包農曆函式庫；伺服器端預先產生 `lunar_days` 對照表。不得使用 lunar-javascript 的節日字串（簡體）與 HolidayUtil（中國大陸假日）。閏月與「當月無三十日」必須依規則欄位處理並有測試。
- 由農曆或神明聖誕推算的日期一律標示「預估」，不得以確定口吻提醒。

## 6. 安全鐵律
- **禁止**把 service_role / `sb_secret_` key、資料庫密碼、任何第三方 secret 寫進程式碼、`app.json`、`.env.example` 或 repo。`.env` 已被 gitignore。
- 前端只允許 `EXPO_PUBLIC_SUPABASE_URL` 與 `EXPO_PUBLIC_SUPABASE_ANON_KEY`（publishable key，設計上公開，安全靠 RLS）。
- 唯一例外：Android Google Maps SDK key（必須限制 package name + SHA-1，經 EAS 環境變數注入，不進 repo）。
- 需要 secret 的操作（照片簽名上傳、刪帳號、地理編碼、推播、AI）一律走 Supabase Edge Function，secret 放 `supabase secrets`。
- 使用者內容一律純文字渲染；網址欄位只接受 `https://`。
- 使用者定位只申請前景權限；送到伺服器前座標四捨五入到小數 3 位。

## 7. 效能與配額鐵律（免費方案）
- 不一次載入大量資料：清單分頁、地圖 bbox 查詢上限、行政區圖依縣市延遲載入。
- 前端請求：所有 Supabase 呼叫經 `src/lib/requestQueue.ts`（全域併發 2）；搜尋 debounce 350ms、地圖 `onRegionChangeComplete` debounce 400ms、bbox 只保留最新一個請求；TanStack Query 只重試網路錯誤與 5xx（最多 3 次、指數退避上限 30 秒）；4xx 與 `PT429`（限流）不重試。
- 本機持久化用 SQLite（WAL + busy_timeout + 重試）；只持久化公開參考資料與收藏，不持久化個人敏感查詢。
- 照片上傳前壓縮（長邊 1280–1600px、JPEG 0.7）並重新編碼去除 EXIF；一次只傳一張。
- 匯入一次最多 200 列一批，錯誤列略過並記錄。

## 8. 內容與法律政策
- 只收錄有管理單位／主辦單位／合法招商的地點；不收錄違規路邊攤點、不做流動攤販即時位置、不經手訂金或頂讓金。
- 攤位費與招商頁固定顯示：「資訊僅供參考，擺攤前請向主管機關或管理單位確認」。
- 不存自然人攤商的電話/LINE（P2 需認領＋同意機制，上線前請律師確認）。
- 圖資出處必須顯示（文字以 `src/constants/attribution.ts` 為準）：行政區界資料來源為內政部國土測繪中心（政府資料開放授權條款第1版）。
- 示意資料一律 `is_demo = true` 並在 UI 標「示意」。

## 9. 工作方式
- 依 `docs/ROADMAP.md` 的階段做事，一次一個功能，不要一次生成整個 App。
- 做完一個功能：跑測試 → 更新 `docs/ROADMAP.md` 勾選狀態 → 若有架構變更，新增 `docs/adr/` 決策紀錄。
- 不得擅自更改既有資料庫結構或技術棧；需要時先說明理由、影響與替代方案。
- 發現錯誤先修正再繼續；回報時誠實列出未完成與已知問題。
- 文件、註解、UI 文案使用繁體中文（台灣用語）；程式識別字用英文。
