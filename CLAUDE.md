# CLAUDE.md — 攤販人生 Vendor Life Taiwan

> 每次開啟本專案都先讀這份。這裡是**規則**；細節在 `docs/`。與 `docs/` 衝突時以 `docs/adr/` 的最新決策為準，並回報衝突。

## 0. 工作守則（來自創辦人的 skl 工作守則範本）

### 0.1 溝通
- 一律用繁體中文（台灣用語）回覆、寫註解、寫 commit 訊息。
- 創辦人主要用 iPhone、沒有電腦：步驟以手機能完成為準；要他去設定頁時直接給網址。
- 回報要誠實：哪些驗過、哪些沒驗到分開講。不確定的事實先查證再講。
- 他說「只是先問問題」時只回答，不動手改東西。

### 0.2 隱私與公開 repo
- 他說過「不要上傳 GitHub」的東西永遠不 commit，打包給他下載。
- 金鑰、Token 絕不印出（log、commit、回覆都不行）；金鑰放 repo Secrets，程式用 HTTP 標頭傳、不放網址。
- repo 保持公開（Actions 分鐘數無上限）：README 精簡、不詳述軟體在做什麼（細節放 `docs/`）；Issue 通知只寫數量不寫內容；網站加 `<meta name="robots" content="noindex, nofollow">`。
- 用到付費 API 時提醒他設預算上限。

### 0.3 做事方式
- 先重現再修：用實際資料或真的瀏覽器（Playwright，手機尺寸）重現，修完用同樣方法驗證。
- 新功能附離線可跑的自我測試，涵蓋邊界情況。
- 不要默默失敗：部分失敗要講幾個、哪幾個；分清「還沒設定」（安靜等）與「真的壞掉」（紅燈）；錯誤訊息要說使用者能做什麼。
- 註解寫「為什麼」與避開了什麼失敗情境；commit 訊息寫問題、根本原因、怎麼修、怎麼驗證。
- 不寫死外部 AI 模型名稱；範圍外的問題簡短提出，不擅自擴大範圍；不留死碼，改名後全專案搜一次舊名稱。
- 裝了新技能後不停在「裝好了」：先列執行方案再直接做；需要金鑰、帳號、付款或本檔沒授權的動作才先問。
- 本檔控制在 200 行內；只跟特定檔案有關的細節放 `.claude/rules/`（開頭寫 `paths:`）。

## 1. 專案是什麼
以台灣地圖為入口的「攤販擺攤情報」App：幫攤販找到市場、夜市、活動、廟會的擺攤地點，並看到**營業時段、攤位費、招商狀態、資料來源與新鮮度**。
- 主要使用者：攤販（含想入行者）。消費者功能（攤商名錄、商品）是 P2 以後。
- 探索路徑：台灣 → 縣市 → 鄉鎮市區 → 場地 →（P2）攤位／攤商 → 商品。
- 範圍：全國 22 縣市，有沒有資料看件數、不寫死縣市（ADR-0019）；第一個有資料的是臺中市（29 區）。創辦人非工程師、只用 iPhone，介面一律 Mobile-first。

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
- App Store 的 Expo Go 大約每三個月換一次 SDK，換了 iPhone 就打不開舊 SDK 的 App：開工時看一次 `npm view expo dist-tags`，`next`／`latest` 的主版本比專案新，就照 DEVELOPMENT §9.6 先把新 SDK 版推到入口頁第二顆按鈕。升級 SDK 一定要同時換 `app.json` 的 `version`（一個 SDK 一個 runtime；ADR-0013）。

## 3. 指令
```bash
npm start                 # 開發伺服器（iPhone 用 Expo Go 掃 QR code）
npm run typecheck         # TypeScript 檢查（必須 0 錯誤）
npm test                  # Jest 單元測試（src/lib、src/features、src/services）
npm run check             # typecheck + jest（CI 同款）
npm run db:test           # 在本機 PostGIS 套用全部 migration + seed 並跑 SQL 測試（含 RLS）
npm run map:build         # 重新產生地圖資產與行政區 seed
npm run data:taichung     # 臺中開放資料→匯入草稿（輸出到專案外，不 commit；docs/DATA_SOURCES.md）
npm run data:national     # 各縣市開放資料＋門牌→轉檔輸出（環境變數見 build-national.gen.ts；docs/DATA_SOURCES.md「全國」）
npm run data:stalls       # 攤位營業項目／分類攤數開放資料→攤位清單（環境變數見 build-stalls.gen.ts；ADR-0020）
npm run data:bundle       # 轉檔輸出→寫入包 supabase/data/<代碼>.json（環境變數見 make-bundle.gen.ts；ADR-0017）
npm run data:notices      # 8 個縣市的招商公告有沒有新的；處理完加 -- --mark 記成看過（docs/DATA_SOURCES.md「招商公告有沒有新的」）
npm run app:check-api     # 用 App 的讀取程式對正式資料庫各讀一次（App Preview 推送前自動跑，讀不到就不推送；ADR-0013）
npm run app:web-live      # 正式資料→網頁版的檔案，和資料庫核對過才發佈（只由 pages.yml 跑；開關關著、還沒公開；ADR-0022）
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
supabase/data/      寫入包（Claude 直接寫入正式資料庫的資料；寫入過的不改，新資料做新的一包；ADR-0017）
scripts/            地圖產生器、資料庫測試腳本、開放資料轉檔（data/）
docs/               規格與決策
```
不要把程式塞進單一檔案；畫面檔超過約 300 行就拆元件。
`src/app/` 的路由檔不分平台（不得有 `*.native.tsx`，會被打包進網頁版）：只在手機的畫面寫成 `src/features/<功能>/screens/XScreen.native.tsx`＋網頁版 `XScreen.tsx`，路由檔只轉出（ADR-0003 修訂紀錄；Jest 會擋）。

## 5. 資料庫與日期（細節見 `.claude/rules/database.md`、`.claude/rules/datetime.md`，改到相關檔案時自動載入）
- 改資料庫一律新增 migration；已合併的 migration 禁止修改；每張表立刻開 RLS；`npm run db:test` 必須全綠。
- 早市／黃昏市場／夜市是「營業時段」不是場地類型；攤位費＝方案＋組成；行政區主鍵用內政部代碼。
- 日期字串禁止 `new Date('YYYY-MM-DD')`；SQL 的「今天」用 `public.taipei_today()`。

## 6. 安全鐵律
- **禁止**把 service_role / `sb_secret_` key、資料庫密碼、任何第三方 secret 寫進程式碼、`app.json`、`.env.example` 或 repo。`.env` 已被 gitignore。
- 前端只允許 `EXPO_PUBLIC_SUPABASE_URL` 與 `EXPO_PUBLIC_SUPABASE_ANON_KEY`（publishable key，設計上公開，安全靠 RLS）。
- 唯一例外：Android Google Maps SDK key（必須限制 package name + SHA-1，經 EAS 環境變數注入，不進 repo）。
- 需要 secret 的操作（照片簽名上傳、刪帳號、地理編碼、推播、AI）一律走 Supabase Edge Function，secret 放 `supabase secrets`。
- 使用者內容一律純文字渲染；網址欄位只接受 `https://`。
- 使用者定位只申請前景權限；送到伺服器前座標四捨五入到小數 3 位（例外：管理員新增場地的位置是場地公開位置，存小數 6 位，ADR-0014）。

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

## 10. 本專案資訊
- 用途：台灣攤販擺攤情報 App（全國，從臺中開始），詳見 `docs/APP_SPEC.md`。
- 主要檔案：`src/app/`（畫面）、`src/services/repositories/`（資料層）、`supabase/migrations/`（資料庫）、`assets/maps/`（地圖資產，產生器 `scripts/map/`）。
- 需要的 Secrets：資料庫部署用 GitHub Secrets `SUPABASE_DB_URL`（Session pooler 連線字串）＋`SUPABASE_DB_PASSWORD`，選填 `SUPABASE_PROJECT_REF`；**CI 不放 Supabase 存取權杖**（ADR-0011）。App 用公開值 `EXPO_PUBLIC_SUPABASE_URL`／`EXPO_PUBLIC_SUPABASE_ANON_KEY`（CI 由 Secret `EXPO_PUBLIC_SUPABASE_ANON_KEY`＋專案代碼組出，打包前擋 secret key）；推 Expo Go 需 `EXPO_TOKEN`（ADR-0013）；備份另需 `BACKUP_PASSPHRASE` 與 R2 三項（ADR-0012，見 `.github/workflows/db-backup.yml`）。
- 寫入資料：網路上找得到的資料由 Claude 直接寫入正式資料庫，不叫創辦人在 App 匯入（創辦人 2026-12-09 決定；網路上找不到的才用 App 匯入）。政府開放資料照授權標示；官方網站、主辦單位公告只引用事實、一定附網址（ADR-0017 補充二）；攤位費、營業時段也可以引用新聞報導，場地不行（補充四十三）。Supabase Deploy 先 `data-dry-run` 看數字，再 `data-apply`（ADR-0017、docs/DATA_SOURCES.md「直接寫入」）。
- 部署在哪：Web 預覽＝GitHub Pages（示意資料；正式資料的網頁版寫好了、開關 `src/constants/webLive.ts` 關著，創辦人同意以前不公開，ADR-0022）；iPhone＝EAS Update→Expo Go（`app-preview.yml`，ADR-0013；CI 通過後正式資料版推到頻道 `preview`、實機驗收用的示意資料版推到 `preview-demo`）。創辦人一律從入口頁 https://xin7355-collab.github.io/Ya4/open/ 的固定連結進去，不給只開單一版本的連結（ADR-0013 補充：固定連結）；日後 TestFlight。
- 已裝技能（skl）：`.claude/skills/`；開工 hook（`.claude/hooks/skl-session-start.sh`）會先跑離線健檢。更新：`bootstrap_app.py update --target .`。
- 特別注意：示意資料不得進正式資料庫；`assets/maps/` 禁止手改；Expo Go 只支援最新 SDK。
