# 攤販人生 開發與維運手冊（DEVELOPMENT）

> 更新：2026-12-01｜對應 Expo SDK 58、migration `20261130000001`～`…012`＋`20261201000001`～`…003`
>
> 規則 → [CLAUDE.md](../CLAUDE.md)｜為什麼 → [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md)｜規格 → [APP_SPEC.md](./APP_SPEC.md)｜資料庫 → [DATABASE.md](./DATABASE.md)、[supabase/README.md](../supabase/README.md)｜設計 → [DESIGN.md](./DESIGN.md)｜時程 → [ROADMAP.md](./ROADMAP.md)｜決策 → [adr/](./adr/README.md)
>
> **以誰為準**：版本看 [`package.json`](../package.json)；Supabase 操作細節看 [supabase/README.md](../supabase/README.md)；本文件與 ADR 衝突時以最新 ADR 為準並回報（[CLAUDE.md](../CLAUDE.md)）。
> 標「待確認」＝未查證的外部事實（價格、額度、選單位置）；標「建議」＝尚未實作。

---

## 30 秒版（給創辦人）

- **不用電腦也能看成果**：Claude Code 推上分支 → Cloudflare Pages 自動產生預覽網址 → 用 iPhone Safari 打開驗收（[§2.1](#21-web-預覽cloudflare-pages推薦先用)）。
- 想在 iPhone 跑「真的 App」（Apple 地圖、定位）：要一台電腦跑 `npm start`＋Expo Go；要給攤販安裝：TestFlight（US$99／年）。
- 每次改完：`npm run typecheck`、`npm test` 全過；動到資料庫再加 `npm run db:test`。沒過就不算完成。
- 你要親手做的維運只有三件：建立 Supabase 專案、設定備份、每季確認還原演練是綠燈（保活已由 GitHub Actions 自動執行，[§9](#9-部署與維運)）。
- P1 可以 0 元起步；什麼時候該付錢見 [§10](#10-免費額度與成本)。

## 目錄

1. [技術棧與版本](#1-技術棧與版本)
2. [只有 iPhone 也能開發與驗收](#2-只有-iphone-也能開發與驗收)
3. [本機開發與環境變數](#3-本機開發與環境變數)
4. [專案結構](#4-專案結構)
5. [開發規範](#5-開發規範)
6. [資料庫工作流程](#6-資料庫工作流程)
7. [測試與 CI](#7-測試與-ci)
8. [地圖資產更新](#8-地圖資產更新)
9. [部署與維運](#9-部署與維運)
10. [免費額度與成本](#10-免費額度與成本)
11. [疑難排解](#11-疑難排解)

---

## 1. 技術棧與版本

以 [`package.json`](../package.json) 為準（2026-11-30 實際安裝版本相同）。**主版本不得擅自更換**（[CLAUDE.md](../CLAUDE.md) §2）。

| 類別 | 套件 | 版本 |
|---|---|---|
| 執行環境 | Node.js | 22（與 CI 相同） |
| 框架 | `expo` | ~58.1.0 |
| | `react-native` | 0.88.1 |
| | `react`／`react-dom` | 19.3.0 |
| | `react-native-web` | ~0.21.4 |
| 路由 | `expo-router` | ~58.0.33（`typedRoutes`、`reactCompiler` 已開） |
| 語言 | `typescript` | ~6.0.3（`strict: true`） |
| 地圖 L1–L3 | `react-native-svg` | 15.16.0 |
| 地圖 L4 | `react-native-maps` | 1.29.11（只在 `*.native.tsx`） |
| 動畫／手勢 | `react-native-reanimated`／`react-native-worklets`／`react-native-gesture-handler` | 4.7.1／0.13.0／~3.3.0 |
| 清單 | `@shopify/flash-list` | ~2.3.2 |
| 伺服器資料 | `@supabase/supabase-js` | ^2.120.0 |
| | `@tanstack/react-query`（＋`-persist-client`、`query-async-storage-persister`） | ^5.108.4 |
| 本機狀態 | `zustand` | ^5.1.0 |
| 本機儲存 | `expo-sqlite`（web 改 localStorage） | ~58.0.18 |
| 定位 | `expo-location` | ~58.0.23 |
| 亂數 UUID（匿名統計安裝 ID） | `expo-crypto`（Expo Go 內建；`EXPO_OFFLINE=1 npx expo install expo-crypto` 安裝） | ~58.0.9 |
| 圖示 | `lucide-react-native` | ^1.84.0 |
| 測試 | `jest`／`jest-expo` | ^30.5.2／^58.0.16 |
| 地圖產生器（只在開發機） | `taiwan-atlas`、`d3-geo`、`topojson-client`、`topojson-simplify` | 見 package.json |
| 後端 | Supabase（Postgres＋PostGIS＋Auth＋Storage，東京區） | Supabase 端 Postgres 主版本待確認 |
| 本機／CI 資料庫 | PostgreSQL＋PostGIS | 16＋3.4（`postgis/postgis:16-3.4`） |

- `@tanstack/query-async-storage-persister` 只是介面卡名稱；底層接的是 SQLite kv，**沒有安裝 AsyncStorage**（[ADR-0006](./adr/0006-offline-cache-and-request-control.md)）。
- 其他 Expo 模組（`expo-image`、`expo-haptics`、`expo-symbols`、`@expo/ui` 等）都是 SDK 58 對應版，升級時一起由 `npx expo install --fix` 對齊。

---

## 2. 只有 iPhone 也能開發與驗收

| 路線 | 需要電腦？ | 費用 | 適合做什麼 |
|---|---|---|---|
| **Web 預覽**（推薦先用） | 不需要 | 0 | 每次改完看畫面、給 LINE 社群少數人試用 |
| **Expo Go** | 需要（跑 `npm start`） | 0 | 驗收 Apple 地圖、定位、手感、VoiceOver |
| **TestFlight** | 不需要 Mac（EAS 雲端編譯），但要能跑 `eas` 指令 | US$99／年 | 給攤販安裝試用 |
| **EAS Update → Expo Go**（[ADR-0013](./adr/0013-app-delivery-expo-go.md)） | 不需要（GitHub Actions 推送） | 0（免費額度以 Expo 官網為準） | 創辦人在 iPhone 用正式資料、管理員登入（2026-12-03 實機確認可行） |

日常只用 iPhone 的工作循環：

```mermaid
flowchart LR
  A["Claude Code<br/>改程式＋跑測試"] --> B["push 分支"]
  B --> C["GitHub CI<br/>型別／測試／資料庫"]
  B --> D["Cloudflare Pages<br/>預覽網址"]
  D --> E["iPhone Safari 驗收"]
  E -->|回饋| A
```

### 2.1 Web 預覽（Cloudflare Pages，推薦先用）

**一次性設定**（Cloudflare 選單名稱待確認）
- [ ] 註冊 Cloudflare（免費）→ Workers & Pages → 建立 → Pages → 連接 GitHub，選本 repo（私有 repo 也可以）
- [ ] Framework preset：無（None）
- [ ] Build command：`npx expo export --platform web`
- [ ] Build output directory：`dist`
- [ ] 環境變數（Production 與 Preview 分開設）：
  - `NODE_VERSION` = `22`（Cloudflare 預設 Node 版本待確認）
  - `EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_ANON_KEY`：**不填＝示意資料模式**。值在 build 時寫進 JS，改了要重新部署。建議 Preview 留空或連 `vendor-life-dev`，Production 才連正式專案
  - 絕不放 `service_role`／`sb_secret_` key
- [ ] **不要放 `404.html`**：Cloudflare Pages 找不到頂層 `404.html` 時會把所有路徑當單頁應用（SPA）處理、回傳 `index.html`，`/venue/xxx`、`/county/66000` 這類深層連結才打得開。本專案 `app.json` 的 `web.output` 是 `"single"`，不會產生 `404.html`（2026-11-30 已實測：`dist/` 只有 `index.html`、`favicon.ico`、`metadata.json`、`_expo/`、`assets/`）。

**之後**：每次 push 自動部署；每個分支／PR 有自己的預覽網址。

| 看得到 | 看不到（要用 Expo Go 驗收） |
|---|---|
| 首頁台灣地圖、縣市、鄉鎮（SVG） | L4 Apple 地圖（web 改成清單＋外部地圖連結，[ADR-0001](./adr/0001-map-stack.md)） |
| 找攤位清單、場地詳情、搜尋 | 管理模式（只有 iOS／Android，[ADR-0003](./adr/0003-admin-in-app.md)） |
| 收藏（存 localStorage） | 定位權限文字、觸感回饋、原生字型 |

⚠ 預覽網址是公開網址。**Production 網址在 LINE 公開分享＝對外公開**，依 [ADR-0002](./adr/0002-backend-supabase.md) §9 要先升級 Supabase Pro。不想付這筆錢，可以把資料放成檔案、不連資料庫（[§2.5](#25-正式資料的網頁版開關關著)，等創辦人決定）。

### 2.2 Expo Go（需要一台電腦）

- [ ] 電腦：`npm ci` → `npm start`（iPhone 與電腦同一個 Wi-Fi；不同網路可試 `npx expo start --tunnel`，需額外套件，待確認）
- [ ] iPhone：App Store 安裝「Expo Go」→ 相機掃終端機的 QR code
- **Expo Go 只支援最新 SDK**：App Store 上的 Expo Go 只跑一個 SDK 版本，iOS 也無法裝舊版。Expo Go 換成 SDK 59 以後（預計 2027 年 1 月初），本專案（SDK 58）在 iPhone 上就打不開 → 換版以前先照 [§9.6](#96-expo-sdk-升級步驟) 把下一版推好，換了就按入口頁的第二顆按鈕。
- P1 規則：只用 Expo Go 內建的原生模組；要加需要 development build 的套件，先寫 ADR 並徵求同意（[CLAUDE.md](../CLAUDE.md) §2）。

### 2.3 TestFlight（給攤販實機試用）

**需要**：Apple Developer Program（US$99／年）、Expo 帳號、EAS Build（雲端編譯，不需要 Mac）、隱私權政策網址。

```bash
npx eas-cli login
npx eas-cli build:configure                 # 產生 eas.json（repo 目前還沒有）
npx eas-cli build -p ios --profile production
npx eas-cli submit -p ios                   # 上傳到 App Store Connect → TestFlight
```

- Apple ID 的兩步驟驗證碼會送到你的 iPhone；簽章憑證由 EAS 代管。
- 內部測試只限 App Store Connect 團隊成員；**給攤販用的是外部測試，要先過 Beta App Review**（[ROADMAP.md](./ROADMAP.md)）。
- EAS 免費 build 額度有限（約每月 30 次、iOS 約 15 次，待確認）→ 只在要發給測試者時才 build。
- Android（P1 不做）：Google Maps key 只經 EAS 環境變數注入，見 [§3.3](#33-環境變數)。

### 2.4 EAS Update 推到 iPhone 的 Expo Go

不需要電腦（[ADR-0013](./adr/0013-app-delivery-expo-go.md)）：GitHub Actions 把 App 打包後推到 EAS Update，iPhone 的 Expo Go 直接打開（Apple 地圖、定位、管理員登入、正式資料）。

**一次性設定**
- [x] expo.dev 註冊免費帳號 → Account settings → Access tokens 建立權杖 → GitHub Secret `EXPO_TOKEN`（2026-12-03 完成）
- [x] Supabase 的 Publishable key（Project Settings → API Keys，`sb_publishable_` 開頭）→ GitHub Secret `EXPO_PUBLIC_SUPABASE_ANON_KEY`（2026-12-03 完成）；網址由 `SUPABASE_PROJECT_REF` 組出。**貼成 Secret key 會被擋下、整個打包停止**（[`public-env.sh`](../scripts/app/public-env.sh)）
- [x] iPhone 從 App Store 安裝 Expo Go，**登入同一個 Expo 帳號**（iOS 版 Expo Go 只能打開自己帳號的專案）（2026-12-03 完成）
- [x] Claude 執行 `App Preview (Expo Go)` 的 `mode = init`，把印出的專案 ID 寫進 `app.json`（`extra.eas.projectId`、`updates.url`；SDK 53 起不需要 `owner`，所以不把 Expo 帳號名稱放進公開 repo）（2026-12-03 完成）

**之後**：預設分支 push 且 CI 全部通過 → 自動推送到頻道 `preview`。iPhone 一律從**入口頁** https://xin7355-collab.github.io/Ya4/open/ 進去（Safari 打開 → 按「打開最新版」；建議加到主畫面），或用執行摘要裡的固定連結 `exp://u.expo.dev/<專案 ID>?runtime-version=<runtime>&channel-name=preview`。固定連結每次都打開這個頻道的最新版；推送後腳本會向 Expo 確認它打開的就是剛推的版本，不是就紅燈（[ADR-0013](./adr/0013-app-delivery-expo-go.md)「補充：固定連結」）。

- `runtimeVersion` 用 `appVersion` 規則（`app.json`）：runtime＝`version`。**一個 Expo SDK 用一個 runtime**（SDK 58＝`1.0.0`、SDK 59＝`1.1.0`），Expo Go 換版時新舊兩版才能並存（[§9.6](#96-expo-sdk-升級步驟)）。改了 `version` 時，入口頁 `public/open/index.html` 的按鈕（`data-sdk` 與 `runtime-version`）要一起改（Jest `openAppPage.test.ts` 對照 `app.json` 與 `package.json` 會擋）；舊 runtime 的版本收不到新更新。
- 推送後會逐一確認入口頁每顆按鈕打不打得開、是不是給那一版 Expo Go 的（[`check-entry-links.sh`](../scripts/app/check-entry-links.sh)）：第一顆不行就紅燈，其他的警告。
- 只推 iOS；正式資料版推 `preview` 頻道、示意資料版推 `preview-demo` 頻道（頻道和分支同名，`eas update --channel`），自動推送時兩版都推；`--environment preview`（SDK 55 起必填）；`eas-cli` 版本固定在 workflow 裡，升級時先手動跑一次。
- **推送前檢查（2026-12-26）**：推送前先用 App 自己的讀取程式對正式資料庫各讀一次（`npm run app:check-api`，[`scripts/app/live-api/`](../scripts/app/live-api/checkLiveApi.ts)），有一項讀不到就不推送、亮紅燈，iPhone 上還是上一版。紅燈寫「App 和正式資料庫對不上」：多半是 migration 還沒部署；寫「連不上正式資料庫」：專案被暫停或故障，恢復後重新執行（[ADR-0013 補充](./adr/0013-app-delivery-expo-go.md)）。
- 網頁預覽仍是示意資料；正式資料只在 Expo Go 版本（登入同一個 Expo 帳號的人才打得開）。
- **示意資料版（iPhone 實機驗收用，2026-12-04）**：正式資料還沒有場地時，場地頁、收藏、大字體、VoiceOver 在 iPhone 上沒東西可驗。2026-12-27 起每次自動推送都會更新，直接從入口頁按「打開示意資料版」（要手動重推：GitHub → Actions → `App Preview (Expo Go)` → Run workflow →「資料」選「示意資料」）。每一頁上方會有「目前顯示示意資料」、不能登入管理員；收藏與快取和正式版分開存，正式版的固定連結不變。細節見 [ADR-0013](./adr/0013-app-delivery-expo-go.md)「補充：示意資料版」；要驗哪些、照什麼順序見 [IPHONE_ACCEPTANCE.md](./IPHONE_ACCEPTANCE.md)。
- **2026-12-03 實機確認可行**：iPhone 的 Expo Go 登入同一個 Expo 帳號後，用 Safari 打開推送的連結即可（當時用的是只開那一版的 `exp://u.expo.dev/update/<更新 ID>`）。**2026-12-11 起改用固定連結**：只開那一版的連結被 Expo Go「最近開過」記住，創辦人一直看到舊版。執行摘要仍附「只看這一版」的連結，只在除錯時用。以後打不開時的退路：TestFlight（§2.3，要 Apple 年費），或另寫 ADR 評估網頁管理介面。

### 2.5 正式資料的網頁版（開關關著）

給攤販用的網頁：不用裝 App，手機瀏覽器打開就能看。程式寫好了，**還沒公開**，要不要公開等創辦人決定。設計、怎麼打開、怎麼關掉見 [ADR-0022](./adr/0022-static-web-pilot.md)。

| 要做什麼 | 怎麼做 |
|---|---|
| 用真的資料試做一次，不公開 | GitHub → Actions → Pages → Run workflow →「試做正式資料版（不公開）」。約 10 分鐘，結果看執行摘要；做好的網頁不會留下來。2026-12-27 成功過一次 |
| 打開或關掉 | `src/constants/webLive.ts` 一行；打開以前要補的事由 `scripts/app/web-live/switch.sh` 擋 |
| 打開以後，急著更新或下架一個場地 | 資料改好以後，Actions → Pages → Run workflow →「發佈」。平常每天 04:23 自動更新 |
| 紅燈寫「網頁版和資料庫的答案不一樣」 | 資料庫的查詢規則改了，`src/services/repositories/local.ts` 沒有跟著改。改好再推；剛好在寫入資料的話重跑一次就好。網站停在上一版 |

- **改查詢規則要改兩邊**：migration 裡的函式、視圖，和 `local.ts`（示意資料與網頁版共用）。CI 用示意資料與共用案例比，抓不到的由發佈前的核對用真的資料比。
- 改了資料檔的形狀（`VenueDetail` 多一個欄位不算，欄位改名、換意思才算），`src/services/repositories/dataFiles.ts` 的 `DATA_FILES_FORMAT` 要加 1：手機裡還開著舊網頁的人會看到「這筆資料已經有更新，請重新載入後再試。」，不會看到錯的資料。
- 本機做一次（要有一個 PostgREST 相容、內容像正式資料庫的服務）：兩份各打包一次再組合，指令照 [`pages.yml`](../.github/workflows/pages.yml) 的 `build` job；不可以設 `EXPO_PUBLIC_SUPABASE_*` 又設 `WEB_DATA_FILES_URL`，`app.config.ts` 會停下來。

---

## 3. 本機開發與環境變數

### 3.1 第一次設定

```bash
npm ci                     # 依 package-lock.json 安裝（CI 也用 npm ci）
cp .env.example .env       # 兩個值留空＝示意資料（Mock 模式）
npm start                  # Expo Go 掃 QR code
npm run check              # 型別檢查＋單元測試一次跑完
```

改了 `.env` 之後要清快取重啟：`npx expo start -c`（`EXPO_PUBLIC_*` 在打包時就寫死）。

### 3.2 npm scripts

| 指令 | 做什麼 | 何時跑 |
|---|---|---|
| `npm start` | `expo start`，開發伺服器 | 開發時 |
| `npm run ios`／`android` | 開模擬器（只有 iPhone 時用不到） | 有 Mac／Android 環境時 |
| `npm run web` | 瀏覽器開發預覽 | 開發時 |
| `npm run typecheck` | `tsc --noEmit`，**必須 0 錯誤** | 每次完成工作前 |
| `npm test` | Jest，跑所有 `__tests__/`（`src/lib`、`src/features`、`src/services`） | 每次完成工作前 |
| `npm run check` | `typecheck`＋`jest --ci` | 推送前一次跑完 |
| `npm run db:test` | 在本機 PostGIS 重建測試庫、套用全部 migration＋seed、跑 SQL 測試 | 動到 `supabase/` 時 |
| `npm run db:gen-normalize` | 把 `src/lib/__tests__/fixtures/normalize_cases.json`（前後端共用的正規化測試字串）嵌進 `supabase/tests/25_normalize_shared.sql`；加 `-- --check` 只檢查是否同步 | 改了那份 JSON 之後（jest 會檢查有沒有忘記） |
| `npm run db:gen-fee` | 把 `src/lib/__tests__/fixtures/fee_cases.json`（前後端共用的攤位費估算案例，[ADR-0010](./adr/0010-fee-estimate-rule.md)）嵌進 `supabase/tests/65_fee_shared.sql`；加 `-- --check` 只檢查是否同步 | 改了攤位費規則或那份 JSON 之後（順序：JSON → `src/lib/fee.ts` → 新 migration → 本指令；jest 會檢查有沒有忘記） |
| `npm run map:build` | 重新產生地圖資產與 `seed/01_admin_areas.sql` | 行政區或產生器變動時（[§8](#8-地圖資產更新)） |
| `npm run data:taichung -- --in <資料夾> --doorplate <門牌檔> --out <資料夾>` | 臺中市開放資料＋GIS 門牌 → App「CSV 匯入」用的草稿與 iPhone 審核頁（`scripts/data/taichung/`）；不連資料庫、不上網，輸出到專案外的空資料夾 | 重新整理臺中場地草稿時（[DATA_SOURCES.md「轉檔」](./DATA_SOURCES.md#轉檔2026-12-05)） |
| `npm run data:national`（環境變數 `VL_NAT_COUNTY`、`VL_NAT_IN`、`VL_NAT_DOORPLATE`、`VL_NAT_OUT`） | 各縣市開放資料＋門牌檔 → 和臺中轉檔同格式的四個資料夾、`sources.json`、`審核紀錄.md`（`scripts/data/national/`；輸出前用 App 的匯入檢查與伺服器的重複規則檢查）；不連資料庫、不上網，輸出到專案外的空資料夾 | 寫入臺中以外的縣市時（[DATA_SOURCES.md「全國」](./DATA_SOURCES.md#全國2026-12-10)） |
| `npm run data:bundle` | 轉檔的輸出（CSV）→ 寫入包 `supabase/data/<代碼>.json`（`scripts/data/bundle/`；用 App 自己的匯入檢查、比 App 嚴格；環境變數見 `make-bundle.gen.ts` 開頭）；不連資料庫 | 要把新的資料寫進正式資料庫時（[DATA_SOURCES.md「直接寫入」](./DATA_SOURCES.md#直接寫入2026-12-09)、[ADR-0017](./adr/0017-direct-data-writes.md)） |
| `npm run -s data:notices`（處理完加 `-- --mark` 記成看過） | 讀 8 個縣市的招商公告清單，只列沒看過的（`scripts/data/notices/`；看過的記在 `seen.json`）；會上網，不連資料庫 | 每個月，和更新招商資料時（[DATA_SOURCES.md](./DATA_SOURCES.md#招商公告有沒有新的)） |
| `npm run app:web-live` | 讀正式資料 → 做成檔案 → 和資料庫核對 → 放進網站的 `app/`（`scripts/app/web-live/`；環境變數見 `build-site.run.ts` 開頭） | 由 `pages.yml` 執行（[§2.5](#25-正式資料的網頁版開關關著)）；平常不用自己跑 |
| `npm run web:export` | `expo export --platform web` → `dist/` | 動到地圖或平台檔時（[§7.4](#74-web-匯出驗證)）；CI 每次都會跑一次 |
| `npm run lint` | `expo lint .`：用 `eslint.config.js`（Expo 官方 `eslint-config-expo`）檢查整個專案，產生的地圖資產、打包產物、技能庫、`supabase/` 除外；**必須 0 錯誤** | 每次完成工作前；CI 每次都跑。要修的是程式：不在設定檔關規則、不加 `eslint-disable`（[CONSTRAINTS.md](../CONSTRAINTS.md)） |

### 3.3 環境變數

**前端只允許兩個變數**（[CLAUDE.md](../CLAUDE.md) §6）。任何 `EXPO_PUBLIC_*` 都會被打包進公開的 App，**不得新增**其他前端變數。

| 變數 | 放哪裡 | 可公開？ |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `.env`、Cloudflare Pages、EAS 環境變數 | 是 |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | 同上 | 是（anon／publishable key，安全靠 RLS） |
| `GOOGLE_MAPS_ANDROID_API_KEY` | **只放 EAS 環境變數**（sensitive），由 [`app.config.ts`](../app.config.ts) 注入 | 會嵌在 Android App 內，但**不進 repo**；必須限制 package name＋SHA-1、只開 Maps SDK for Android（[ADR-0001](./adr/0001-map-stack.md) §4） |
| `SUPABASE_DB_URL`、`SUPABASE_DB_PASSWORD`（部署與備份共用）、`SUPABASE_PROJECT_REF`（選填）、`BACKUP_PASSPHRASE`、`R2_*` | GitHub Actions secrets（[supabase/README.md](../supabase/README.md) §2、[§9.3](#93-每日備份)）；**CI 不放 Supabase 存取權杖**（[ADR-0011](./adr/0011-ci-deploy-without-access-token.md)） | 否 |
| `SUPABASE_URL`、`SUPABASE_ANON_KEY` | Cloudflare Worker 變數（選用的保活，[§9.5](#95-保活)；GitHub Actions 的保活直接用 App 推送的兩個 Secrets） | 是 |
| `service_role`／`sb_secret_` key、資料庫密碼 | 只放 Supabase secrets（Edge Function）或 GitHub secrets | **絕不**進 App、`.env`、repo |

- 兩個 `EXPO_PUBLIC_` 值要**同時**有才會連 Supabase（`isSupabaseConfigured`），否則自動用示意資料。
- 程式裡必須寫成 `process.env.EXPO_PUBLIC_SUPABASE_URL` 這種完整寫法，Expo 才會在打包時替換（見 [`src/services/supabase/client.ts`](../src/services/supabase/client.ts)）。
- `GOOGLE_MAPS_ANDROID_API_KEY` 設定方式（參數以 eas-cli 版本為準，待確認）：`npx eas-cli env:create --name GOOGLE_MAPS_ANDROID_API_KEY --visibility sensitive`。未設定時 `app.config.ts` 不注入，iOS／Expo Go／Web 都不需要。

### 3.4 Windows 電腦開發（選用）

> 給「日後有一台 Windows 電腦」時用（創辦人規格書 V1.0 的工具清單，[對照](./SPEC_V1_RECONCILIATION.md#44-windows-開發工具)）。沒有電腦照樣能用 [§2](#2-只有-iphone-也能開發與驗收) 的流程。
> **本節沒有在 Windows 上實測過**，標「待確認」的步驟第一次照做時請把結果告訴 Claude Code，再回來更新本節。

**要裝的東西**

| 工具 | 說明 | 下載 |
|---|---|---|
| Node.js | **22 LTS**，與 CI 相同（`.github/workflows/ci.yml` 的 `node-version: 22`）；安裝時保留「加入 PATH」 | https://nodejs.org/ |
| Git for Windows | 內含 **Git Bash**（本專案有幾個指令要用 bash，見下方） | https://git-scm.com/download/win |
| VS Code | 編輯器；repo 已附 `.vscode/` 設定 | https://code.visualstudio.com/ |
| Claude Code | 在 VS Code 的終端機或擴充功能使用；安裝方式與 Windows 是否一定要 Git Bash，以 Anthropic 官方文件為準（待確認） | 見官方文件 |
| GitHub 帳號 | 本 repo 所在處 | https://github.com/ |
| Expo Go | 裝在 iPhone | iPhone 的 App Store 搜尋「Expo Go」 |
| Supabase CLI | 不用先裝，需要時 `npx supabase@latest <指令>`（[§6.1](#61-工具)） | 不用另外下載 |

**先做這兩件事，再 clone**（避免換行字元與路徑長度問題，理由見本節最後）

```bash
git config --global core.autocrlf input   # 簽出時不把 LF 換成 CRLF（建議值）
git config --global core.longpaths true   # 允許超過 260 字元的路徑（待確認是否需要）
```

**第一次設定**（PowerShell 或 Git Bash 都可以）

```bash
cd C:\dev                       # PowerShell 寫法；Git Bash 寫 cd /c/dev。建議放短路徑，不要放 OneDrive 同步的「文件」「桌面」
git clone <本 repo 網址>
cd <repo 資料夾>
npm ci                          # 依 package-lock.json 安裝（同 §3.1）；用 npm install 也可以，但 lock 檔若被改動不要提交
cp .env.example .env            # PowerShell 與 Git Bash 都能用 cp；cmd 要用 copy
npm start                       # 終端機出現 QR code
npm run check                   # 型別檢查＋單元測試，必須全過
```

- **iPhone 連線**：iPhone 與電腦連**同一個 Wi-Fi** → iPhone 相機掃 QR code → 用 Expo Go 開啟。
  - 第一次執行時 Windows 防火牆會問要不要讓 Node.js 使用網路：只允許「私人網路」（待確認：公司或公用 Wi-Fi 可能擋住手機連進來）。
  - 不同網路或被擋：改用 `npx expo start --tunnel`（第一次會詢問是否安裝額外套件，待確認）。
- Windows 不能跑 iOS 模擬器（要 Mac），`npm run ios` 用不到；真機一律用 Expo Go。
- 完成工作前也要跑 `npm run lint`（必須 0 錯誤，[CONSTRAINTS.md](../CONSTRAINTS.md) `eslint.errors.max`）。

**要 bash 的指令**

npm 在 Windows 預設用 cmd 執行 `package.json` 的 scripts。下面幾個用到 bash 或 Unix 寫法，直接在 PowerShell／cmd 跑會失敗：

| 指令 | 原因 | 怎麼跑 |
|---|---|---|
| `npm run db:test` | 執行 `bash scripts/db/test-local.sh` | 在 Git Bash 裡跑（見下方資料庫測試） |
| `npm run e2e:build` | `EXPO_NO_DOTENV=1 … expo export` 這種「變數＝值 指令」是 bash 寫法 | 在 Git Bash 裡跑，或設定 npm 改用 Git Bash 執行 scripts（下方） |
| `npm run quality:guardrails` | 呼叫 `python3`；Windows 常見的是 `python` 或 `py`，`python3` 可能只是 Microsoft Store 的捷徑（待確認） | 先確認 `python3 --version` 有正常版本號 |
| `.claude/hooks/skl-session-start.sh` | Claude Code 開工 hook 是 bash 腳本 | Claude Code 在 Windows 怎麼執行 hook：待確認 |

讓 npm 全部改用 Git Bash 執行 scripts（路徑依安裝位置調整，待確認）：

```bash
npm config set script-shell "C:\\Program Files\\Git\\bin\\bash.exe"
```

PowerShell 的其他差異：

- 跑 `npm`／`npx` 出現「已停用指令碼執行」：`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`（只影響目前使用者，待確認是否需要）。
- 設環境變數：Git Bash 是 `PGHOST=localhost npm run db:test`；PowerShell 是 `$env:PGHOST="localhost"` 再下指令；cmd 是 `set PGHOST=localhost`。
- 文件裡的 `grep`、`ls`、`cp` 範例：在 Git Bash 裡照貼；PowerShell 要改寫（例：`grep -rl` → `Select-String`）。

**資料庫測試（`npm run db:test`）：可以不在 Windows 跑**

- 最簡單：本機不跑，push 後看 GitHub Actions 的 `database` job（CI 用 `postgis/postgis:16-3.4`，[§7.3](#73-cigithubworkflowsciyml)）。動到 `supabase/` 時，CI 這一關必須綠燈才算完成。
- 一定要在本機跑時（兩種都待確認）：
  - **Docker Desktop**（需要 WSL 2）：照 [§6.4](#64-本機-postgis-測試) 的 docker 指令。
  - **PostgreSQL 16 Windows 安裝程式**：裝完用 StackBuilder 加裝 PostGIS（選對應 PostgreSQL 16 的 3.4 版）；把 `C:\Program Files\PostgreSQL\16\bin` 加進 PATH，讓 Git Bash 找得到 `psql`。
- 在 **Git Bash** 執行，並且一定要指定連線（腳本預設的 `/var/tmp/vl-pg` 是 Linux 路徑）：
  ```bash
  PGHOST=localhost PGPORT=5432 PGUSER=postgres PGPASSWORD=<你設的密碼> bash scripts/db/test-local.sh
  ```
  腳本會 DROP 並重建 `vendor_life_test`，**絕不指向正式資料庫**。
- 沒設定上面的 `script-shell` 時，不要從 PowerShell 直接 `npm run db:test`：如果電腦裝了 WSL，`bash` 可能叫到 WSL 裡的 Linux，那邊找不到 Windows 的 `psql`（待確認）。

**換行字元與路徑長度（為什麼要先做那兩行 git config）**

- Git for Windows 安裝時的預設選項，會在簽出時把 LF 換成 CRLF（待確認：以安裝畫面選項為準）。`.sh` 腳本變成 CRLF 後 bash 會報 `$'\r': command not found`；`npm run db:gen-normalize -- --check`、`db:gen-fee -- --check` 逐字比對 SQL 檔，也可能因 CRLF 誤報「不同步」（待確認）。jest 的共用案例測試已把 CRLF 換掉，不受影響。
- 建議日後在 repo 加 `.gitattributes`（`* text=auto eol=lf`），讓每台電腦簽出都是 LF；**目前還沒加**，要加時另開一個工作並確認 CI 不受影響。
- VS Code 右下角可看目前檔案是 LF 或 CRLF；本專案一律用 LF。
- `node_modules` 層級很深，放在很長的路徑底下可能超過 Windows 260 字元上限：repo 放 `C:\dev\` 這種短路徑，必要時開啟 Windows 長路徑支援（待確認）。
- 不要放在 OneDrive 同步的資料夾：同步程式鎖住 `node_modules` 檔案時，安裝或打包可能失敗。

---

## 4. 專案結構

> 依 [CLAUDE.md](../CLAUDE.md) §4。下方「現有檔案」為 2026-11-30 實際存在者；`src/` 仍在開發中，新增檔案請放進對應層。

```
src/app/          路由（只放畫面）
src/components/   UI 元件
src/features/     功能 hooks 與功能元件
src/services/     Supabase、repository、儲存、定位
src/lib/          純函式（每個都有 jest 測試）
src/constants/    主題、類型註冊表、出處文字
src/types/        domain 型別、地圖型別
src/store/        Zustand 本機狀態
src/hooks/        跨功能共用 hooks
src/data/demo/    示意資料（上線前移除）
assets/maps/      產生的地圖資產（禁止手改）
supabase/         migration、seed、SQL 測試
scripts/          地圖產生器、資料庫測試腳本
docs/             規格與決策
```

| 層 | 職責 | 不可以 | 現有檔案（摘要） |
|---|---|---|---|
| `src/app/` | Expo Router 路由；組合元件與 hooks | 放商業邏輯、直接呼叫 Supabase；平台專用的路由檔（`*.native.tsx`，見 §5.1） | `_layout.tsx`、`(tabs)/`（index、explore＝找攤位、submit、favorites、profile）、`county/[code]`、`district/[code]`、`venue/[id]`、`search`、`about`、佔位 `event/[id]`、`vendor/[id]`；`(admin)/`（只轉出 `features/admin/screens` 的畫面） |
| `src/components/` | 純 UI（`common/`、`cards/`、`map/`、`venue/`、`find/`） | 抓資料；`map/` 以外 import `react-native-maps` | `map/VenueMap.native.tsx`／`.web.tsx`／`.d.ts`／`.types.ts`、`TaiwanMap.tsx`、`CountyMap.tsx` |
| `src/features/` | 依功能分的 TanStack Query hooks 與功能元件 | 繞過 repository 直連 Supabase | `find/`（篩選、定位）、`map/`、`search/`、`venues/hooks.ts`、`account/useUserRole.ts`、`admin/`（管理模式 hooks；`screens/` 是管理畫面：`XScreen.native.tsx`＝手機、`XScreen.tsx`＝網頁導回首頁）、`favorites/`（空） |
| `src/services/` | `supabase/client.ts`；`dataSource.ts`（資料從哪裡來：示意、正式資料庫、網頁版的資料檔）；`repositories/`（`VenueRepository` 介面、`supabase.ts`＋mapper，以及在手機上查的 `mock.ts` 與 `dataFiles.ts`，兩個共用 `local.ts`）；`query/queryClient.ts`；`storage/kv.ts`（SQLite）／`kv.web.ts`（localStorage）／`kvCore.ts`；`location/`；`share/`（系統分享表單，打不開就改成拷貝） | 放 secret；`select('*')` | 全部已存在 |
| `src/lib/` | 純函式：`normalizeZh`、`freshness`、`fee`（含卡片攤費 `cardFeeDisplay`）、`schedule`、`datetime`、`recruitment`（招商實際狀態）、`shareText`（分享出去的文字）、`findVenues`、`requestQueue`、`retry`、`apiError`（錯誤分類與白話訊息）、`searchQuery`（搜尋字截斷）、`geo` 等 | import React Native 或 Expo（要能在 Node 直接測） | `__tests__/` 已有 13 個測試檔 |
| `src/constants/` | `theme.ts`、`kinds.ts`（場次／場地類型註冊表）、`regions.ts`、`attribution.ts`（固定文字）、`goodsCategories.ts`（商品分類，與 seed 02 一字不差，Jest 直接讀 seed 比對） | 在畫面裡寫死文案或色碼 | 全部已存在 |
| `src/types/` | `domain.ts`、`map.ts` | — | 已存在；Supabase 產生型別尚未建立（[§6.5](#65-型別產生)） |
| `src/store/` | Zustand：`favorites.ts`、`find.ts`、`ui.ts` | 存伺服器資料（那是 TanStack Query 的事） | 已存在 |
| `src/hooks/` | `useAppTheme.ts`、`useDebouncedValue.ts` | — | 已存在 |
| `src/data/demo/` | 示意場地（商品分類不在這裡：正式畫面的篩選要用，放 `src/constants/goodsCategories.ts`） | 沒標「示意」就顯示 | 上線前移除 |
| `assets/maps/` | `taiwan.json`、`counties/*.json`（22 檔）、`index.ts` | **手改** | 由 `npm run map:build` 產生 |
| `supabase/` | `migrations/`（只增不改）、`seed/` 01／02／03、`tests/` | 改已合併的 migration；03 載入正式環境 | 見 [supabase/README.md](../supabase/README.md) |
| `scripts/` | `map/build-map-assets.mjs`、`db/test-local.sh` | — | 已存在 |
| 根目錄 | `app.json`（主設定）、`app.config.ts`（建置時注入 Google key）、`tsconfig.json`（`@/*` → `src/*`）、`jest.setup.ts` | 建立或修改 `ios/`、`android/` | `expo-env.d.ts`、`.expo/` 為自動產生 |

資料流向（畫面只透過 repository 拿資料，[ADR-0006](./adr/0006-offline-cache-and-request-control.md)）：

```mermaid
flowchart LR
  UI["src/app 畫面"] --> H["src/features hooks"]
  H --> R["VenueRepository<br/>示意／Supabase／資料檔"]
  R --> Q["requestQueue<br/>併發 2"]
  Q --> S["Supabase RPC／視圖"]
  H <--> P["persister 白名單"] <--> KV["SQLite kv／localStorage"]
```

---

## 5. 開發規範

### 5.1 程式碼

- [ ] **TypeScript strict**；`npm run typecheck` 0 錯誤，不用 `any` 逃避（真的需要時寫註解說明）。
- [ ] **不得單檔過大**：畫面檔超過約 300 行就拆元件；一個檔案一個主要責任。
- [ ] **純函式放 `src/lib/` 並寫 jest 測試**（成功、邊界、錯誤案例）；Mock repository 的篩選邏輯要與 SQL `find_venues` 結果一致並有測試。
- [ ] **Expo API 不要相信記憶**：以 `node_modules/<套件>/build/*.d.ts` 或 Context7 文件為準（docs.expo.dev 可能連不上）。`Tabs` 從 `expo-router/js-tabs` 匯入；`Stack` 從 `expo-router`。
- [ ] **安裝套件用 `npx expo install <pkg>`**（離線環境加 `EXPO_OFFLINE=1`），不要直接 `npm install` 原生套件；純開發工具（例如 mapshaper）才用 `npm install -D`。
- [ ] **P1 只用 Expo Go 內建模組**；需要 development build 的套件先寫 ADR 並徵求同意。
- [ ] **不可手動建立或修改 `ios/`、`android/`**（CNG 產生）；原生設定寫在 `app.json`／`app.config.ts`／config plugin。
- [ ] **`assets/maps/` 與 `supabase/seed/01_admin_areas.sql` 不可手改**，一律 `npm run map:build`。
- [ ] `react-native-maps` 只能出現在 `*.native.tsx`；其他地方 import `@/components/map/VenueMap`（不寫副檔名，Metro 依平台選檔）。
- [ ] 路由檔（`src/app/`）不分平台：只在手機的畫面寫成 `src/features/<功能>/screens/XScreen.native.tsx`＋網頁版 `XScreen.tsx`，路由檔只寫 `export { default } from '@/features/<功能>/screens/XScreen';`。路由檔的 `*.native.tsx` 會被 Expo Router 網頁版的 `require.context` 一起打包，共用的程式還會被提到網頁一打開就載入的 `__common`（ADR-0003 修訂紀錄；`webAdminGuard.test.ts` 會擋）。
- [ ] 文件、註解、UI 文案用繁體中文（台灣用語）；程式識別字用英文。

### 5.2 日期與時間（台灣固定 UTC+8）

| 規則 | 做法 |
|---|---|
| 全天性日期 | 當 `'YYYY-MM-DD'` 字串處理；**禁止 `new Date('YYYY-MM-DD')`**（會被當 UTC 午夜，海外時區差一天） |
| 有明確時刻 | 資料庫用 `timestamptz`；前端運算以 Asia/Taipei 為準（工具在 `src/lib/datetime.ts`） |
| SQL 的「今天」 | `public.taipei_today()`，不用 `current_date`（Supabase 是 UTC） |
| 畫面上的「現在」 | 用 `useClock('minute')`（營業中、截止）或 `useClock('day')`（今天、幾天前）；**元件與 hook 本體不直接 `new Date()`**（React Compiler 會記成常數，畫面開著或從背景回來都不更新）。事件處理裡照常 `new Date()`；`src/lib` 的函式一律明確傳 `now`（[ADR-0015](./adr/0015-live-clock.md)；`renderClock.test.ts` 會擋） |
| 農曆 | 前端不打包農曆函式庫；伺服器端 `lunar_days` 對照表（P3） |
| 推算日期 | 由農曆或神明聖誕推算的一律標「預估」 |

### 5.3 請求節流（[ADR-0006](./adr/0006-offline-cache-and-request-control.md)）

| 項目 | 規則 | 實作位置 |
|---|---|---|
| 全域併發 | 同時最多 2 個請求 | `src/lib/requestQueue.ts`（`requestQueue`） |
| 地圖 bbox | 同時只 1 個、新的取消舊的；`onRegionChangeComplete` 後 400ms；bbox 四捨五入到小數 2 位當 query key | `createLatestOnly()`、`VenueMap.native.tsx` |
| 搜尋 | 停止輸入 350ms 後才查；空字串不送 | `src/hooks/useDebouncedValue.ts`、`src/app/search.tsx` |
| 重試 | 最多 3 次、1s→2s→4s…上限 30 秒；**只重試網路錯誤與 5xx**；`PT429`／429、`PT404`、`PT409` 與其他 4xx、取消的請求都不重試；supabase-js 內建重試已關閉（`db: { retry: false }`） | `src/lib/apiError.ts`（`isRetryableError`、`retryDelayMs`）、`src/services/query/queryClient.ts`、`src/services/supabase/client.ts` |
| 離線（[ADR-0016](./adr/0016-offline-banner.md)） | expo-network 接 TanStack 的 `onlineManager`（App 啟動時開始）；查詢與寫入都是 `networkMode: 'always'`：離線時照送一次、立刻失敗，不暫停、不排隊；**離線不重試**；恢復連線時失敗過的查詢一律重抓；無限捲動的下一頁失敗時不自動再抓 | `src/services/network/`、`src/lib/connectivity.ts`、`queryClient.ts`（`retryQuery`、`refetchOnReconnect`）、`src/features/map/useMapData.ts` |
| 公開 RPC 輸入 | 搜尋字去空白並截到 100 字（DB 超過回 `22023`）；`venues_in_bbox` 的 `p_limit` ≤ 300；`search_venues`／`search_places` 的 `p_limit` ≤ 50 | `src/lib/searchQuery.ts`、`src/lib/geo.ts`（`clampBBoxLimit`）、`src/services/repositories/supabase.ts` |
| 取消 | 每個查詢把 `signal` 傳給 repository；離開畫面就取消 | repository `abortable()` |
| 使用者座標 | 送出前四捨五入到小數 3 位（約 100 公尺）；query key 用同一值 | `src/lib/geo.ts`（`roundLngLat`） |
| 場地座標（管理員新增場地） | 場地的公開位置，存小數 6 位（約 10 公分）；「用目前位置」只在按下按鈕時取一次、不另外記錄（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md)） | `src/lib/coordsInput.ts`（`roundVenueCoord`）、`src/services/location`（`getPreciseLocation`） |
| 匯入／投稿／照片 | 一次一批（≤ 200 列）／一筆／一張，依序送出 | 管理模式（待開發） |
| SQLite 寫入 | 3 次退避（100→200→400ms），仍失敗就放棄、App 照常運作 | `src/lib/retry.ts`、`src/services/storage/kvCore.ts` |
| 持久化 | 只存白名單 query（`venue`、`district-venues`、`county-counts`、`find-venues`、`venue-stall-lists` 且 `meta.persist`），保留 7 天 | `queryClient.ts` |

### 5.4 資料存取

- [ ] **查詢必須明列欄位，禁止 `select('*')`**：欄位寫成常數（例：`supabaseMappers.ts` 的 `VENUE_CARD_COLUMNS`），與 mapper 同步修改。公開資料只走視圖（`v_` 開頭）與函式，不直接查資料表（Jest `supabase.test.ts` 會擋）。
- [ ] 空間查詢只走 RPC（`find_venues`、`venues_in_bbox`、`venues_nearby`、`search_venues`／`search_places`）；禁止撈全表在前端過濾。
- [ ] 權限只用 `rpc('my_roles')` 決定**要不要顯示** UI；真正的擋在 RLS／RPC。
- [ ] 錯誤看 `code`，一律經 `src/lib/apiError.ts`（`classifyApiError`、`userErrorMessage`）：`PT429` 顯示「操作太頻繁，請稍後再試」、不自動重送；`PT404` 顯示找不到；`PT409` 提示重新載入；畫面用 `<ErrorState error={…} />` 自動帶白話訊息（[DATABASE.md](./DATABASE.md) §5.7–5.8）。
- [ ] 計數讀 DB 視圖（`v_county_venue_counts`、`v_district_venue_totals`、`v_district_venue_counts`），不要把場地列拉回前端數（PostgREST `max_rows` 會截斷）。各縣市各時段的件數在 `v_county_venue_counts.session_counts`，不要逐縣市查各區件數再加總。
- [ ] 一個動作送幾個請求要數過，縣市、場地變多時不能跟著變多（App 一次只送 2 個，其他的都在排隊）。示意資料只有臺中市，看不出來：e2e 用 `e2e/support/requestLog.ts` 數（例：`map-markers.spec.ts`；[ADR-0019 補充三](./adr/0019-nationwide-open.md)）。
- [ ] 一頁要的資料分散在好幾張表時，用一支函式一次讀完（例：場地頁的 `get_venue_detail`，[ADR-0006 補充一](./adr/0006-offline-cache-and-request-control.md)）：App 一次只送 2 個請求，每多一輪，訊號差的地方就多等一趟。這種頁面要多讀一個欄位時，先改函式並部署，再推 App。
- [ ] 事實表是**欄位層級授權**：`select('*')` 與不帶欄位的 `.insert().select()`／`upsert` 會回 401／403；新增要讀的欄位前先確認 012 有授權（[DATABASE.md §7.1](./DATABASE.md#71-欄位層級授權012)）。
- [ ] 使用者內容一律純文字渲染；網址只接受 `https://`。

### 5.5 完成定義（每個功能都要）

- [ ] `npm run typecheck`、`npm test` 通過；動到 `supabase/` 時 `npm run db:test` 通過
- [ ] 動到地圖、平台檔（`*.native.tsx`／`*.web.tsx`）或新增套件時，`npm run web:export` 通過且 `dist/` 不含 `react-native-maps`
- [ ] 畫面變動附 iPhone 尺寸截圖（[§7.5](#75-playwright-截圖驗收)）
- [ ] 依 [APP_SPEC.md](./APP_SPEC.md) 該頁驗收條件逐項確認 → 勾選 [ROADMAP.md](./ROADMAP.md)
- [ ] 架構有變 → 新增 `docs/adr/`；資料庫有變 → 更新 [DATABASE.md](./DATABASE.md)
- [ ] 回報時誠實列出未完成與已知問題

### 5.6 匿名使用統計（[ADR-0008](./adr/0008-analytics.md)）

- **畫面只呼叫 `src/services/analytics`**（`track`、`trackOutboundClick`、`trackFavoriteAdded`、`trackReportOpened`、`noteVenueSource` 與 `hooks.ts`），不要自己呼叫 RPC `track_events`。事件與屬性的白名單在 `src/lib/analyticsEvents.ts`，伺服器 `private.analytics_clean_event` 再擋一次；**要加事件或屬性＝改 `schema_version`＋兩邊白名單＋ADR 表格＋新 migration**。
- **絕不放進事件**：座標（即使四捨五入）、距離數值、地址、搜尋字與字數、自由文字、聯絡資料、網址、使用者 id。型別上就沒有這些欄位；執行期遇到未知的鍵會整筆丟掉（不是剝掉多的鍵再送）。
- `outbound_click` 一定在 `Linking.openURL`／`window.open` **之前**送；場地頁的來源用 `noteVenueSource(id, 'find')` 這種記憶體提示在導覽前留下，不放進網址（既有網址與分享連結不變）。
- **什麼時候真的會送**：只有「有設定 Supabase（正式資料）且不是開發版（`__DEV__`）」。開發中、示意資料模式、jest 都不送，`track()` 直接略過。所以在 Expo Go 開發時看不到任何送出，這是正常的。

**除錯**
- 看「本來要送什麼」：網頁 e2e 在示意資料模式下，頁面載入前放 `window.__VENDORLIFE_ANALYTICS_E2E__ = { sent: [] }`，App 會把要送的參數複製進 `sent`、**不連網路**，並補上 `flush()`／`state()` 讓測試呼叫（寫法見 `e2e/analytics.spec.ts`）。正式（Supabase）模式不看這個變數。
- 正式資料庫查最近收到的事件（Dashboard SQL Editor，只有 postgres 身分讀得到 `private`）：
  ```sql
  select received_at, event, platform, app_version, props
  from private.analytics_events order by received_at desc limit 20;
  ```
  週報：App 管理員（aal2）呼叫 `admin_analytics_weekly(12)`；SQL Editor 可直接 `select * from private.v_analytics_weekly_ns;`。
- 一直收到 `PT429`：先看是同一安裝每小時 600 筆、全站每分鐘 6,000 筆，還是資料量斷路器（原始事件表超過 150 MB）；斷路器跳開時看 §11「`PT429`」。
- 彙總與清理每天自動做：`db-backup.yml` 的「使用統計例行清理」job（§9.3），不靠 App 流量。要手動補跑：Actions → DB Backup → Run workflow 選 `backup`（會先備份再清理），或 SQL Editor `select private.analytics_maintenance(null);`（每次最多刪 5,000 筆，可重複執行）。
- 本機交叉驗證北極星：先 `npm run db:test`，再 `TEST_DB=vendor_life_test bash scripts/db/analytics-crosscheck.sh`（交易內建合成資料、比對 `metrics_calculator.py`，最後 rollback）。

---

## 6. 資料庫工作流程

### 6.1 工具

- Supabase CLI：固定 **3.4.0**（與 CI 相同），用 `npx supabase@3.4.0 <指令>`；升級時先在本機與 GitHub 試跑。
- `psql`（PostgreSQL 用戶端）：載入 seed、還原備份用。

### 6.2 把 migration 套用到 Supabase

步驟以 [supabase/README.md](../supabase/README.md) §2 為準：手機用 GitHub Actions「Supabase Deploy」，有電腦時用 `scripts/supabase/` 的兩支腳本（同一套連線整理與錯誤說明）。為什麼 CI 不用 `supabase link`＋存取權杖，見 [ADR-0011](./adr/0011-ci-deploy-without-access-token.md)。

- `--include-seed` 只會執行 `supabase/config.toml` 列出的 01、02；**絕不可**把 03 示意資料加進清單（03 本身也需要 `app.allow_demo_seed=on` 才能載入）。
- ⚠ **絕不**對正式專案執行 `supabase db reset`（會清空資料庫）。
- **寫入資料**（[ADR-0017](./adr/0017-direct-data-writes.md)）：同一個工作流程的 `data-dry-run`（寫一次再整個退回，只看數字）→ `data-apply`（正式寫入）。寫入的是 `supabase/data/` 的寫入包，用 psql 跑 [`apply-bundles.sql`](../scripts/data/apply-bundles.sql)（同一個交易、以第一位管理員 aal2 的身分呼叫 App 匯入同一組 RPC）。不會套用 migration：有新的 migration 先跑 `apply`；缺寫入要用的 RPC 時會停下來說明，不寫任何東西。
- 套用後 workflow 會自動跑唯讀健康檢查（[`verify-remote.sh`](../scripts/supabase/verify-remote.sh)），其中 Supabase 安全檢查的三項（RLS 未開、security definer view、search_path 可變）必須為 0，其他提醒只顯示黃燈；工作人員有人還沒完成兩步驟驗證時也只亮黃燈（沒完成的人沒有任何管理權限）。另外有一行「正式場地」列出公開、草稿、暫停營業或已歇業各幾個（不含示意資料與已刪除）：只報數字不判對錯；App 上看不到資料時，先跑一次 `dry-run` 看這行，分得出是還沒匯入、匯入了還是草稿，還是真的有公開卻看不到。Auth 設定類的提醒（例如密碼外洩保護）只在 Dashboard → Advisors → Security 看得到，需要人工看一次。

### 6.3 新增 migration 檢查清單

完整版見 [DATABASE.md §10](./DATABASE.md#10-migration-規範)；最常漏的：

- [ ] 新檔 `supabase/migrations/YYYYMMDDHHMMSS_英文描述.sql`，時間戳晚於最後一支；**已合併的 migration 一律不改**
- [ ] 開頭繁中註解：做什麼、為什麼、影響哪些 RPC／視圖
- [ ] 新表同一支 migration 內：`enable row level security` → policy → `revoke all … from anon, authenticated` → 逐一 `grant`（`…012_grants.sql` 只管當時已存在的物件；Supabase 預設會把新物件的權限給 anon／authenticated，忘了收回時 `db:test` 最後的權限檢查會失敗）
- [ ] 有內部欄位的表用**欄位層級** `grant select (欄位…)`；既有表新增欄位預設讀不到，要公開就補 grant 並更新 `tests/42_column_privacy.sql`
- [ ] 用戶端錯誤用 `22023` 或 `PTxyz`（`PT404`、`PT409`、`PT429`），不要用 `P0002`／`55000`（PostgREST 會變 500，App 會誤判成可重試）
- [ ] `SECURITY DEFINER` 函式：`set search_path = ''`＋完整限定名稱（PostGIS 寫 `extensions.st_…`）；管理類 `revoke execute … from public, anon`
- [ ] 視圖 `with (security_invoker = true)`；內部表／函式放 `private` 並收回所有權限
- [ ] 權限判斷只用 `public.is_admin()`／`public.has_role()`，**絕不讀 `user_metadata`**
- [ ] 「今天」用 `taipei_today()`；金額 integer；座標 4326；日期區間 `daterange`
- [ ] 在 `supabase/tests/` 加測試（成功＋拒絕案例）→ `npm run db:test` 全綠
- [ ] 更新 [DATABASE.md](./DATABASE.md)、[supabase/README.md](../supabase/README.md) 目錄樹、前端 mapper／欄位常數
- [ ] 正式環境：`db push --dry-run` → `db push` → Security Advisor 三項為 0
- [ ] **先部署資料庫、再推 App**：預設分支每次 push 都會自動推到 iPhone 的 Expo Go（§2.4）。App 讀新欄位或呼叫新 RPC 的程式，要等 migration 套用到正式資料庫之後才 push，否則舊資料庫沒有那個欄位，場地頁會整個讀不到（PostgREST 回 400）。順序：push migration（App 不動）→ dry-run → 創辦人同意 → apply → 健康檢查 → 再 push App（2026-12-03 攤位費三欄起照做）。2026-12-26 起推送前會自動試一次，順序錯了會亮紅燈、不推送（§2.4）；要登入的管理功能不在檢查範圍，還是要照順序

### 6.4 本機 PostGIS 測試

```bash
# 本開發環境（雲端容器）已有一台：
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/tmp/vl-pg/data -o '-p 54329 -k /var/tmp/vl-pg' -l /var/tmp/vl-pg/log.txt start"
PGHOST=/var/tmp/vl-pg PGPORT=54329 PGUSER=postgres npm run db:test

# 其他電腦（有 Docker）：
docker run -d --name vl-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgis/postgis:16-3.4
PGHOST=localhost PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres npm run db:test
```

[`scripts/db/test-local.sh`](../scripts/db/test-local.sh)：DROP 並重建 `vendor_life_test` → 載入 `tests/00_supabase_stubs.sql` → 套用全部 migration → 載入 seed 01／02／03（03 先確認「沒有 `app.allow_demo_seed` 旗標會被拒絕」，再只對這個檔帶 `PGOPTIONS="-c app.allow_demo_seed=on"` 載入）→ 依序跑 `tests/[1-9]*.sql`（目前 61 個）→ 權限檢查（平臺自動給 anon／authenticated 的權限有沒有全部收回，[DATABASE.md §9](./DATABASE.md#9-測試)）。拒絕在名為 `postgres` 的資料庫上執行；**切勿把 `PGHOST` 指向正式資料庫**。

### 6.5 型別產生

- **P1 尚未產生 Supabase 型別**；目前用手寫的 `src/services/repositories/supabaseMappers.ts`（snake_case → camelCase，有測試）。
- 建議在表變多、mapper 難維護時導入：
  ```bash
  npx supabase gen types typescript --project-id <專案 ref> --schema public > src/types/database.ts
  ```
  - 只產 `public`（`private` 不經 API 暴露）。
  - 產生檔**不可手改**；每次 `db push` 後重產並提交。
  - 導入後 `createClient<Database>(…)`，mapper 保留（領域型別仍是 camelCase）。

---

## 7. 測試與 CI

### 7.1 Jest（`npm test`）

| 設定 | 值 |
|---|---|
| preset | `jest-expo` |
| 測試位置 | 模組旁的 `__tests__/`（目前在 `src/lib`、`src/features/find`、`src/features/search`、`src/features/favorites`、`src/services/analytics`、`src/services/query`、`src/services/repositories`、`src/services/storage`、`src/store`、`src/components/common`） |
| 排除 | `/supabase/`（SQL 測試另跑） |
| 共用設定 | [`jest.setup.ts`](../jest.setup.ts)：把 `expo-sqlite` 換成記憶體假資料庫 |
| 路徑別名 | `@/` → `src/`、`@/assets/` → `assets/`（`package.json` 的 `moduleNameMapper`） |

必測：`src/lib/` 每個函式；`requestQueue`（併發上限、取消、只留最新）；SQLite kv（PRAGMA、重試）；repository mapper；Mock 與 SQL 篩選結果一致。

**前後端共用案例**（同一份 JSON 由 jest 與 SQL 測試各跑一次，防止兩邊規則漂移）：正規化 `fixtures/normalize_cases.json`（`npm run db:gen-normalize` → `25_normalize_shared.sql`）、攤位費 `fixtures/fee_cases.json`（`npm run db:gen-fee` → `65_fee_shared.sql`）、場地電話 `fixtures/phone_cases.json`（`db:gen-phone` → `66_contact_phone.sql`）、找攤位 `fixtures/find_cases.json`（`db:gen-find` → `69_find_shared.sql`）、攤位清單查詢 `fixtures/stall_search_cases.json`（`db:gen-stall` → `64_stall_search_shared.sql`）、搜尋場地 `fixtures/search_cases.json`（`db:gen-search` → `22_search_shared.sql`）。jest 會檢查 SQL 檔裡嵌入的內容與 JSON 相同；改 JSON 忘了重新產生，`npm test` 就會失敗。

### 7.2 資料庫測試（`npm run db:test`）

見 [§6.4](#64-本機-postgis-測試) 與 [DATABASE.md §9](./DATABASE.md#9-測試)（各檔涵蓋範圍、寫法、mutation 抽查）。每支 RPC 至少一個成功案例＋一個拒絕案例；每個測試檔 `begin; … rollback;`。

### 7.3 CI（[`.github/workflows/ci.yml`](../.github/workflows/ci.yml)）

每次 push 與 PR 觸發；同分支新的推送會取消舊的執行。**不需要任何 secret、不連正式 Supabase。**

| Job | 步驟 |
|---|---|
| `app` | ① 金鑰外洩檢查（關鍵字）② 金鑰格式掃描（全部文字檔）③ 防禦準則審計（guardrails）④ `npm ci --ignore-scripts` ⑤ `npm audit --omit=dev --audit-level=high` ⑥ **ESLint**：`npm run lint`（有錯誤就失敗）⑦ `npm run typecheck` ⑧ `npm test -- --ci` ⑨ **web 匯出檢查**：`npx expo export --platform web --output-dir dist-ci`，產物含 `react-native-maps` 就失敗 ⑩ 品質底線 floor-guard（[CONSTRAINTS.md](../CONSTRAINTS.md)）；另有部署、直接寫入資料、備份、公開金鑰閘門、保活、網頁 noindex、網頁部署後檢查、網頁版開關腳本的離線自我測試（不需 secret） |
| `e2e` | `npm ci --ignore-scripts` → 安裝 Playwright Chromium → `npm run e2e:build` → `npx playwright test`（iPhone 13 與 320px 寬兩種尺寸）→ 讀 JSON 摘要算「重跑才過」幾個（有就黃燈）→ 失敗、或有測試重跑才過時上傳報告 |
| `database` | `postgis/postgis:16-3.4` 服務容器 → 安裝 psql → `bash scripts/db/test-local.sh`（含 seed 03 旗標防呆檢查、權限檢查）→ `bash scripts/data/apply-bundles.db-test.sh`（`supabase/data` 的寫入包在像正式環境的資料庫實際寫一次，[ADR-0017](./adr/0017-direct-data-writes.md)） |

**金鑰外洩檢查（兩道）**
1. **關鍵字**：在 `.ts`、`.tsx`、`.js`、`.mjs`、`.json` 檔中搜尋 `sb_secret_`、`service_role`、`SUPABASE_SERVICE`、看起來像 JWT 的 `eyJhbGciOi…`；排除 `node_modules`、`.git`、`supabase/`、`docs/`。`npm test` 也會跑這一道（`scripts/quality/__tests__/secretScan.test.ts` 直接讀 `ci.yml` 的樣式和範圍，還沒 `git add` 的新檔也掃），推上去以前就知道會不會被擋。
2. **金鑰格式（全部文字檔，含 `.md`、`.sql`、`.yml`、`.toml`、`docs/`、`supabase/`）**：只抓真正的金鑰長相——`sb_secret_` 後面接 10 字以上、完整三段的 JWT、PEM 私鑰標頭、age 私鑰（`AGE-SECRET-KEY-1…`）。只排除 `node_modules`、`.git`。
- 文件裡要寫範例時用 `<專案 ref>`、`sb_secret_…` 之類的佔位字，**不要貼出完整長度的假金鑰**（會被第 2 道擋下）。
- `.env` 不進 repo（`.gitignore`），兩道都掃不到本機 `.env`；提交前仍要自己看一次 diff。

**ESLint**：設定檔 `eslint.config.js` 只沿用官方 `eslint-config-expo`，不在裡面關規則（floor-guard 會擋新增的 `off`／`warn`）；eslint 與 eslint-config-expo 都沒有 install 腳本，`npm ci --ignore-scripts` 後可直接跑。
**本機過、CI 不過**：本機跑過 Expo 以後會多出兩個不進 repo 的型別檔（`expo-env.d.ts`、`.expo/types/`），CI 沒有，`fetch` 這類全域函式的型別會跟著不一樣（2026-12-27 遇過）。在乾淨的一份程式裡跑就會重現：
```bash
git worktree add --detach /tmp/ya4-clean HEAD && cd /tmp/ya4-clean && npm ci --ignore-scripts && npm run typecheck
```

- commit 訊息含 `[skip ci]` 會跳過 CI，只用在 checkpoint，不可用在要合併的提交。

**Actions 版本（所有 workflow 共用，2026-12-05）**：`actions/checkout@v7`、`actions/setup-node@v7`、`actions/upload-artifact@v7`、`actions/upload-pages-artifact@v5`、`actions/deploy-pages@v5`、`supabase/setup-cli@v3`，都跑在 Node 24（或是組合式 action，本身不帶 Node）。
- 為什麼要跟上：舊版跑在 Node 20，GitHub 已經強制改用 Node 24 執行，每次執行都會留下一個「Node.js 20 is deprecated」黃燈，跟備份摘要的「有 N 天沒有備份」黃燈混在一起。看到新的這種黃燈，就請 Claude 升級。
- 升級前先讀各 action 的 release notes。這次查過不影響我們用法的改動：checkout v7 會拒絕在 `workflow_run` 抓「來自 fork 的 PR」程式碼（App Preview 只接 push 觸發的 CI，不受影響；所有 checkout 都已經 `persist-credentials: false`）；upload-pages-artifact v4 起不上傳「.」開頭的檔案（網頁打包結果沒有這種檔案，2026-12-05 打包確認）；setup-cli v3 改從 npm 安裝 CLI。

### 7.4 Web 匯出驗證

```bash
npm run web:export                    # 產生 dist/
grep -rl "react-native-maps" dist/    # 必須沒有任何輸出
ls dist                               # 應有 index.html、privacy/index.html，且沒有 404.html
```

- **`public/` 會原樣複製進輸出**（Expo CLI 的行為）：隱私權政策 `public/privacy/index.html` → `dist/privacy/index.html` → 網頁預覽的 `/Ya4/privacy/`（App 內連結 `PRIVACY_POLICY_URL`，`src/constants/policies.ts`）；內容政策 `public/content-policy/index.html` → `/Ya4/content-policy/`（`CONTENT_POLICY_URL`）。這類靜態頁不經過 React，改了直接隨 Pages 發佈；頁面寫的事實由 jest 對照程式：隱私權政策 `src/constants/__tests__/privacyPolicy.test.ts`（保留天數、定位、快取），內容政策 `src/constants/__tests__/contentPolicy.test.ts`（合法性類別、可信度與過時天數、固定提醒、投稿頁不收什麼、排序、只開 https、未查證不能公開的 SQL）。改到這些程式時測試會失敗，提醒你一起改政策頁。
- 發佈前 `scripts/quality/inject-noindex.mjs` 會替輸出裡**每一個** `.html`（含子資料夾）補 noindex，沒有 `<head>` 的頁面直接讓發佈失敗；離線自我測試 `bash scripts/quality/inject-noindex.test.sh`（CI 會跑）。
- 部署完，`pages.yml` 的 `verify` job 從 GitHub 的機器實際讀首頁、`/privacy/`、`/content-policy/` 與 iPhone 入口頁 `/open/`（`scripts/quality/check-pages-live.sh`）：都要 200、有 noindex、政策頁與入口頁標題正確；網址加 `?deploy=<commit>` 繞過 CDN 快取，失敗以 10／20／40／80／160 秒退避重試。**App 的 `PRIVACY_POLICY_URL`、`CONTENT_POLICY_URL` 和這次部署的網址不一致就紅燈**（改網域或 repo 名稱時，App 與 App Store Connect 要一起改）。正式資料的網頁版打開時（[§2.5](#25-正式資料的網頁版開關關著)）多讀它的首頁、整理時間、整份資料與一個場地頁。離線自我測試 `bash scripts/quality/check-pages-live.test.sh`（假的 curl，CI 會跑）。

### 7.5 Playwright 截圖驗收

用途：Claude Code 改完畫面後，用 iPhone 尺寸截圖給創辦人看（不能取代 Expo Go 實機驗收：web 沒有 Apple 地圖、字型也不同）。

```bash
npm run web:export
npx serve -s dist -l 4173 &           # -s＝SPA 模式，模擬 Cloudflare Pages 的深層連結
NODE_PATH="$(npm root -g)" node <scratchpad>/shot.cjs http://localhost:4173 <scratchpad>/shots
```

腳本放在 scratchpad（**不要提交進 repo**），本環境已有全域安裝的 Playwright（2026-11-30 實測可用）：

```js
// shot.cjs
const { chromium, devices } = require('playwright');
(async () => {
  const [base, out] = process.argv.slice(2);
  const browser = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({
      ...devices['iPhone 13'], locale: 'zh-TW', timezoneId: 'Asia/Taipei', colorScheme: scheme,
    });
    const page = await ctx.newPage();
    for (const [name, path] of [['home', '/'], ['explore', '/explore'], ['taichung', '/county/66000']]) {
      await page.goto(base + path, { waitUntil: 'networkidle' });
      await page.screenshot({ path: `${out}/${name}-${scheme}.png` });
    }
    await ctx.close();
  }
  await browser.close();
})();
```

- 小螢幕再加 `devices['iPhone SE']` 一輪（檢查連江、金門、嘉義市、新竹市點得到）。
- 截圖附在回報或 PR；版面有明顯變化時前後對照。

---

## 8. 地圖資產更新

### 8.1 現況

| 項目 | 內容 |
|---|---|
| 來源 | npm `taiwan-atlas@2021.9.20`（內政部國土測繪中心「鄉鎮市區界線（TWD97 經緯度）」轉製，MIT；只在開發機用） |
| 產生器 | [`scripts/map/build-map-assets.mjs`](../scripts/map/build-map-assets.mjs)（`npm run map:build`） |
| 輸出 | `assets/maps/taiwan.json`（約 59 KB）、`assets/maps/counties/*.json`（22 檔，約 400 KB）、`assets/maps/index.ts`、`supabase/seed/01_admin_areas.sql` |
| 斷言 | 22 縣市、368 鄉鎮市區、臺中 29 區 |
| 精度 | 示意級（SVG 互動選區），不可作地籍或法律用途 |

**輸出全部禁止手改**；App 執行時不載入 d3／topojson（[ADR-0001](./adr/0001-map-stack.md) §6）。

### 8.2 行政區調整時（升格、改名、代碼變動）

- [ ] 確認內政部已公告新界線
- [ ] 更新來源（`taiwan-atlas` 新版，或改用官方原始檔，見 [§8.3](#83-改用國土測繪中心官方-shapefile規劃待確認)）
- [ ] `npm run map:build` → 看 git diff：檔案大小、22／368／臺中 29 斷言
- [ ] 代碼有變 → **另寫 migration** 搬移 `venues.district_code` 等外鍵（不改已合併的 migration）
- [ ] `npm run db:test`、`npm test` 全綠；截圖比對首頁與受影響縣市（[§7.5](#75-playwright-截圖驗收)）
- [ ] 正式環境重新載入 seed 01（可重複執行，[supabase/README.md](../supabase/README.md) §3）
- [ ] 更新出處文字中的資料版本

### 8.3 改用國土測繪中心官方 shapefile（規劃，待確認）

`taiwan-atlas` 資料停在 2021 年。要更新時改用官方檔（ADR-0001 §6 已預留此路線，只換來源、不改分層決策）：

1. **下載**：政府資料開放平臺／國土測繪中心「直轄市、縣市界線（TWD97 經緯度）」「鄉鎮市區界線（TWD97 經緯度）」SHP 檔（資料集編號、檔名待確認）；記錄下載日期與版本。
2. **安裝工具**：`npm install -D mapshaper`（純 JS 開發工具，不進 App）。
3. **轉成 TopoJSON**（欄位名稱、屬性編碼待確認；轉完先確認「臺中市」沒有亂碼）：
   ```bash
   npx mapshaper -i 鄉鎮市區界線.shp encoding=big5 \
     -filter-fields COUNTYCODE,COUNTYNAME,TOWNCODE,TOWNNAME \
     -o format=topojson scripts/map/source/towns.topo.json
   ```
   簡化仍交給產生器（`topojson-simplify`），不要在 mapshaper 先簡化兩次。
4. **改產生器**：從讀 `taiwan-atlas` 改成讀 `scripts/map/source/*.topo.json`；輸出格式不變；`SOURCE_ATTRIBUTION` 改成官方資料版本。
5. **入庫範圍（建議）**：只提交轉好的 TopoJSON（附下載日期說明），原始 SHP 不入庫。
6. 跑 [§8.2](#82-行政區調整時升格改名代碼變動) 全部檢查；檔案大小應與舊版相近。
7. 移除 `taiwan-atlas` devDependency；更新 [README.md](../README.md)「資料來源與授權」。

### 8.4 出處標示（不可移除）

- 固定文字在 [`src/constants/attribution.ts`](../src/constants/attribution.ts)：「行政區界：內政部國土測繪中心（政府資料開放授權條款第1版）」。
- 顯示位置：「關於」頁、SVG 縣市地圖角落；Apple 地圖自帶的法律聲明不得遮住。
- 仍使用 `taiwan-atlas` 時，README 保留其 MIT 標示。

---

## 9. 部署與維運

例行排程總表見 [ROADMAP.md「維運固定排程」](./ROADMAP.md#維運固定排程)。

### 9.1 建立 Supabase 專案（一次性）

細節與 SQL 見 [supabase/README.md](../supabase/README.md) §1–§4。選單位置以 Supabase 現行介面為準（待確認）。

- [ ] Supabase 帳號本身開啟 **MFA**
- [ ] 建兩個專案：`vendor-life-prod`、`vendor-life-dev`（免費方案每組織 2 個，待確認）
- [ ] Region：**Northeast Asia (Tokyo)**
- [ ] 資料庫密碼用密碼管理器產生並保存（不寫進 repo、聊天、截圖）
- [ ] Data API → Exposed schemas：只有 `public`（與預設的 `graphql_public`），**不含 `private`**
- [ ] Authentication → MFA：TOTP 啟用
- [x] **P1 關閉「允許新使用者註冊」**（2026-12-03 完成；指定第一位管理員時已自動確認）（Authentication → Sign In / Providers →「Allow new users to sign up」）：P1 只有工作人員需要帳號（Dashboard → Add user）；指定第一位管理員時會檢查（§9.2）；P1b 開 Sign in with Apple 前再評估
- [ ] `supabase db push` 套用全部 migration（[§6.2](#62-把-migration-套用到-supabase)）
- [ ] **只載 seed 01 → 02**；`03_demo_taichung.sql` 只可進 dev 專案，而且要明確帶旗標：`PGOPTIONS="-c app.allow_demo_seed=on" psql "$DEV_DB_URL" -v ON_ERROR_STOP=1 -f supabase/seed/03_demo_taichung.sql`（沒帶旗標會被拒絕；正式環境永遠不要帶）
- [ ] 驗證：counties 22、districts 368、臺中 29；`select has_schema_privilege('anon', 'private', 'usage');` 為 false；正式環境 `select count(*) from venues where is_demo;` 為 0
- [ ] Security Advisor 三項為 0
- [ ] Project URL＋anon（publishable）key → `.env`、Cloudflare Pages、EAS 環境變數

### 9.2 第一位管理員

整個專案只做一次，**不用手打 SQL、不用輸入 Email**：

1. Supabase：Authentication → Sign In / Providers，關閉「Allow new users to sign up」並 Save（§9.1）。
2. Authentication → Users → Add user → Create new user：Email＋密碼（密碼存進 iPhone「密碼」App），勾選「Auto Confirm User」。
3. GitHub：Actions → Supabase Deploy → Run workflow，選 `mode = grant-first-admin`。
   - 只在「公開註冊已關閉、資料庫剛好一個 Email 已驗證的帳號、還沒有管理員」時寫入 `private.user_roles`（`granted_by` 為空）並留一筆 `audit_log`；條件與寫入在同一個交易，先取 advisory lock（[`grant-first-admin.sql`](../scripts/supabase/grant-first-admin.sql)，SQL 測試 85）。
   - 紀錄只印管理員人數與帳號建立時間（台灣時間），讓你核對是不是自己剛建立的那個；不印 Email 或使用者 ID（公開 repo 的紀錄人人看得到）。
   - 已經有管理員時不重複指定（綠燈）；其他情況紅燈並寫明下一步（還沒有帳號、Email 未驗證、帳號不只一個、還開著公開註冊）。
4. App（iPhone 的 Expo Go，§2.4）→「我的」→ 底部「管理員登入」：第一次登入會帶你註冊 TOTP（加進 iPhone「密碼」App），之後每次登入輸入 6 位數驗證碼（`aal2`）。Dashboard 不能代註冊 TOTP。**admin 與 moderator 都必須註冊**，aal1 時沒有任何管理或審核權限。完成後跑一次 Supabase Deploy 的 `dry-run`，健康檢查會顯示「全部完成兩步驟驗證」（只印人數）。
5. `private.app_settings.admin_require_mfa` 保持 `true`（名稱沿用，適用全部工作人員）。

之後加審核員（P1b）不用這個模式：由 Claude 協助以 SQL 指定並記錄授予者（[supabase/README.md](../supabase/README.md) §4）。角色只看 `private.user_roles`，**絕不**讀 `user_metadata`。

### 9.3 每日備份

[`.github/workflows/db-backup.yml`](../.github/workflows/db-backup.yml)，為什麼這樣設計見 [ADR-0012](./adr/0012-backup-passphrase.md)。三種模式：

| 模式 | 什麼時候 | 做什麼 |
|---|---|---|
| `backup` | 每天台灣時間 03:17 自動（GitHub 晚了或略過時 09:47、15:47 補跑；今天已經有備份就跳過） | `supabase db dump` 三段（角色、結構、資料）＋ manifest → **用 `BACKUP_PASSPHRASE` 加密**（GnuPG AES-256）→ 試解確認 → 上傳**私有** R2 `vendorlife-backup/daily/` → 刪除 35 天前的舊檔（至少留 7 份）→ 摘要寫出最近 7 天有沒有漏 |
| `rehearsal` | 手動 | 完整演練「dump → 加密 → 解密 → 還原到暫時資料庫 → 逐表核對」，**不上傳、不需要 R2**；改備份腳本或升級 CLI 後先跑這個 |
| `restore-drill` | 每季自動（1、4、7、10 月 2 日 03:41），也可手動 | 從 R2 下載最新備份還原並逐表核對（[§9.4](#94-還原演練每季自動)） |

- 缺 Secrets 時「跳過」而不是失敗——**所以沒設好時不會有紅燈**；設定後手動跑一次 `backup` 確認。
- **一天排 3 次**（[ADR-0012](./adr/0012-backup-passphrase.md) 補充）：GitHub 官方文件寫明排程負載高時會延遲、排隊中的工作可能被丟掉；2026-12-04 查到台灣日期 12/3 整天沒有備份，而且全是綠燈。補跑（09:47、15:47）時 R2 上已有今天（台灣日期）的備份就只做清理；手動執行一律照做。每次 `backup` 執行的摘要有一段「最近的備份」：「✓ 最近 7 天（台灣日期）每天都有備份」，有漏的日子是黃燈並列出日期（規則：[`backup-days.sh`](../scripts/backup/backup-days.sh)）。
- **同一個 workflow 的第二個 job「使用統計例行清理」**：`backup` 模式在備份 job 之後執行 [`scripts/ops/analytics-maintenance.sh`](../scripts/ops/analytics-maintenance.sh)，重複呼叫 `private.analytics_maintenance(null)` 到沒事可做為止（最多 20 次，清不完黃燈、隔天接著清）。只需要前 2 個 Secret，**備份失敗或 R2 沒設定也照跑**——隱私權政策寫「原始紀錄 90 天，每天的例行清理時刪除」，不能卡在備份（[ADR-0008](./adr/0008-analytics.md) 文末）。紀錄與執行摘要只印筆數與週的日期。`rehearsal`、`restore-drill` 不清理。
- 明文 dump 只存在 runner 暫存目錄，腳本結束（成功或失敗）就刪除；**絕不**用 artifact、絕不 commit。紀錄只印檔名、大小、表數與列數。
- Supabase CLI **固定 3.4.0**（`supabase/setup-cli` 的 `version`）；升級時改版本號後先手動跑一次 `rehearsal`。`setup-cli` 從 v3 起改成從 npm 安裝 CLI（會先裝 Bun），所以備份、部署多依賴 npm registry：npm 暫時連不上時這一步會失敗（紅燈），備份當天還有補跑。
- dump 時 PostgreSQL 會警告 `venues`、`goods_categories` 有循環外鍵：正常。還原時以 `session_replication_role = replica` 匯入（官方步驟），已實測。

**GitHub → Settings → Secrets and variables → Actions，共 6 個（前 2 個與部署共用，設過就不用再設）：**

| Secret | 內容 |
|---|---|
| `SUPABASE_DB_URL` | Dashboard → Connect → **Session pooler** 連線字串；`[YOUR-PASSWORD]` 不用改（[`pooler-db-url.sh`](../scripts/supabase/pooler-db-url.sh) 會換成下一項） |
| `SUPABASE_DB_PASSWORD` | 資料庫密碼 |
| `BACKUP_PASSPHRASE` | 備份密碼：iPhone「密碼」App 產生的強密碼（至少 16 個字元）。**「密碼」App 裡一定要留一份**：GitHub 帳號出事時只有它能打開備份；兩份都遺失＝所有備份都打不開 |
| `R2_ACCOUNT_ID` | Cloudflare 帳戶 ID（32 個英文數字；貼整串 R2 端點網址也可以） |
| `R2_ACCESS_KEY_ID` | R2 API 權杖的 Access Key ID |
| `R2_SECRET_ACCESS_KEY` | R2 API 權杖的 Secret Access Key（只顯示一次，直接貼進 GitHub Secrets） |

**Cloudflare R2（一次性，手機可完成；選單名稱以實際畫面為準）**
- [ ] 建 bucket，名稱一字不差：`vendorlife-backup`（私有；**不要**開 Public access、`r2.dev` 網址）
- [ ] 建 R2 API 權杖：權限 **Object Read & Write**，只套用到 `vendorlife-backup`
- [ ] 不用另設 lifecycle：35 天清理由 workflow 自己做（至少留 7 份）
- 開通 R2 時可能被要求綁付款方式（官方寫免費額度不需信用卡，但有使用者回報會被要求）。免費額度每月 10 GB，目前每份備份約 0.4 MB。

**驗收**
- [ ] Actions → DB Backup → Run workflow 選 `backup` 成功；R2 出現 `daily/vendorlife-…tar.gz.gpg`
- [ ] 接著選 `restore-drill` 成功（證明 R2 上的檔案解得開、還原得回來）
- [ ] `backup` 那次的「使用統計例行清理」job 也是綠燈，執行摘要寫著「使用統計例行清理完成」與刪了幾筆
- [ ] Actions 頁面、artifact 都沒有 dump
- [ ] 每週看一次最近一次 `backup` 執行的摘要「最近的備份」是「✓ 最近 7 天（台灣日期）每天都有備份」；公開 repo 60 天沒有任何活動，排程會被 GitHub 自動停用（[官方文件](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)），每月檢查

**限制**：`pg_dump` 不含 Storage 照片；有照片後另加 R2 同步備份（待建置，[ADR-0002](./adr/0002-backend-supabase.md) §7）。

### 9.4 還原演練（每季，自動）

目標：證明備份真的救得回來。由 `db-backup.yml` 的 `restore-drill` 模式每季自動執行（也可手動），全程在 GitHub runner 上完成，**不碰正式資料庫**：

1. 從 R2 下載最新的 `daily/vendorlife-<時間>.tar.gz.gpg`，用 `BACKUP_PASSPHRASE` 解密。
2. 用 Supabase CLI 啟動暫時資料庫，只套用**備份當時已套用**的 migration（manifest 有記錄），所以之後新增 migration 也不影響舊備份的演練。
3. 清空 `public`、`private`（migration 本身會寫入少量設定資料），以 `session_replication_role = replica` 匯入這兩個 schema 的資料。
4. 逐表核對列數（manifest 的列數是從 dump 本身數的），全部一致才算通過；失敗時 GitHub 會寄通知信。

- 只核對 `public`、`private`：`auth`、`storage` 的表由 Supabase 服務建立，演練環境的欄位版本可能和正式環境不同。
- `supabase/tests/00_supabase_stubs.sql` 只給本機測試用，**禁止**在 Supabase 執行。
- 2026-12-02 以 `rehearsal` 實測：備份 63 張表 888 列（PostgreSQL 17.12），還原 `public`、`private` 28 張表 886 列逐表一致。
- 2026-12-27 手動跑 `restore-drill`（DB Backup 52002985191）：最新備份還原 30 張表 19,917 列，逐表一致。資料寫進一千多個場地以後第一次演練。

**真的出事時：還原到新專案**（Claude 協助，在雲端工作階段或有電腦時進行）
1. 建新的 Supabase 專案（東京區），先照 [supabase/README.md](../supabase/README.md) §2 套用 migration（結構以 repo 為準）。
2. 下載最新備份並解密：`bash scripts/backup/crypt.sh decrypt <檔案 | tar -xzf -`（需要 `BACKUP_PASSPHRASE`），得到 `roles.sql`、`schema.sql`、`data.sql`、`manifest.json`。
3. 清空 `public`、`private` 後，以 `session_replication_role = replica` 匯入 `data.sql`。`auth`、`storage` 的欄位版本要先和新專案比對，不一致時先只匯入 `public`、`private`（`scripts/backup/copy-blocks.awk` 的 filter 模式）。
4. 照 [§9.1](#91-建立-supabase-專案一次性) 重做 Dashboard 設定（Exposed schemas、MFA 等不在 dump 裡），再跑一次 Supabase Deploy 的 `dry-run`，看健康檢查。
5. 刪除解密後的檔案（含個資）。

### 9.5 保活

免費專案約 7 天沒有活動會被暫停（天數與「活動」的定義待確認），暫停後 App 讀不到新資料。保活就是每天呼叫幾次唯讀的 `healthcheck()`（回傳資料庫時間與縣市數，不寫任何資料，[ADR-0002](./adr/0002-backend-supabase.md) §8）。

**已在跑：GitHub Actions 的 `Keepalive`（2026-12-04 建立，不用設定）**
- 台灣時間每天 11:43、23:43 執行 [`.github/workflows/keepalive.yml`](../.github/workflows/keepalive.yml) → [`scripts/ops/keepalive.sh`](../scripts/ops/keepalive.sh)。用 App 推送已經設定好的 `EXPO_PUBLIC_SUPABASE_ANON_KEY`（公開金鑰，經 HTTP 標頭傳）與 `SUPABASE_PROJECT_REF`；兩個缺一個就自動跳過，不算失敗。
- 順便當監測：連不上（可能已被暫停）、公開金鑰被拒、縣市數不是 22 時這次執行紅燈，紀錄寫明下一步。連不上、逾時、5xx、429 先重試（間隔 30、60、120 秒）；金鑰錯等其他 4xx 不重試。
- 紀錄不印網址、金鑰與 curl 的原始錯誤訊息（repo 公開，Actions 紀錄人人看得到）。離線自我測試：`bash scripts/ops/keepalive.test.sh`（CI 也會跑）。
- 想馬上檢查：GitHub → Actions → Keepalive → Run workflow；綠燈、摘要寫「保活成功：資料庫時間 …、縣市 22」就是好的。
- 弱點：公開 repo 連續 60 天沒有 commit，GitHub 會自動停用排程（備份也一樣）。每月檢查 Actions 頁有沒有「已停用」的提示，有就按 Enable workflow。

**選用：Cloudflare Worker Cron（不受 GitHub 60 天規則影響；想多一層保險再設定，兩個同時跑沒關係）**

設定（可全程用 iPhone Safari 在 Cloudflare 網頁完成，選單名稱待確認）：
- [ ] Workers & Pages → 建立 Worker（名稱例：`vendorlife-keepalive`）→ 編輯程式碼，貼上下方程式
- [ ] Settings → Variables：`SUPABASE_URL`＝`https://<專案 ref>.supabase.co`、`SUPABASE_ANON_KEY`＝anon（publishable）key。anon key 本來就公開，放 Worker 環境變數即可（不要寫進 repo）
- [ ] Triggers → Cron Triggers：`17 1,13 * * *`（UTC，＝台灣 09:17、21:17，避開 03:17 備份）
- [ ] 隔天看 Worker 的 Logs／Cron 事件有成功紀錄（ROADMAP 的保活驗收以 GitHub Actions 的紀錄為準，不用等 Worker）

```js
// Cloudflare Worker：每天 2 次呼叫 Supabase healthcheck（唯讀）
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(ping(env));
  },
};

async function ping(env) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/healthcheck`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`healthcheck HTTP ${res.status}: ${text}`);
  const body = JSON.parse(text); // {"now":"…","counties":22}
  if (body.counties !== 22) throw new Error(`counties 應為 22，實際 ${body.counties}`);
  console.log('healthcheck ok', body.now);
}
```

- 不寫 `fetch` handler：Worker 網址被打開時不會觸發任何東西，避免被拿來亂打。
- `counties` 不是 22 → seed 01 沒載入或資料庫異常。
- 失敗告警：GitHub Actions 的 Keepalive 紅燈就是告警（GitHub 通常會寄信給排程的擁有者，通知設定在 GitHub → Settings → Notifications → Actions，寄給誰待確認）；UptimeRobot 等監測服務選用（免費條款、能否帶 header 待確認）。

### 9.6 Expo SDK 升級步驟

**為什麼分兩段**：App Store 的 Expo Go 換 SDK 的那一天，iPhone 自動更新後舊 SDK 的 App 就打不開。所以換版以前先把新 SDK 版推到新的 runtime（第一段），換版後才正式升級（第二段）。決策見 [ADR-0013](./adr/0013-app-delivery-expo-go.md)「補充：Expo Go 換版時兩版都打得開」。

**什麼時候做**：開工時看一次 `npm view expo dist-tags`。`next` 的主版本比專案新 → 做第一段；`latest` 也換了 → 做第二段（App Store 的 Expo Go 差不多同一時間換版）。歷來大約每三個月一版。

**第一段：Expo Go 換版以前，先把新 SDK 版推好**

1. 在專案外的副本試（`git archive HEAD`），先不動 repo。用 Context7 讀新版的 changelog，列出 breaking changes（特別是 `expo-router`、`react-native-maps`、Reanimated／worklets、`expo-sqlite`）。
2. 換版本（2026-12-27 試 SDK 59 時實際用的步驟）：
   - `package.json`：`expo` 換成新版；其他套件照新版 `expo` 套件裡的 `bundledNativeModules.json`（`npm pack expo@<版本>` 解開就有，`npx expo install --fix` 讀的也是這份）。`jest-expo`、`eslint-config-expo` 用新 SDK 的主版本。
   - `package-lock.json`：把 Expo、React Native、Jest 系列（含巢狀在別的套件底下的）拿掉，再 `npm install --ignore-scripts`。直接裝會裝不起來，或新舊混在一起、Jest 整個起不來。
   - 最後把這兩個檔複製到空資料夾跑一次 `npm ci --ignore-scripts`（CI 的第一步）。2026-12-27 那次鎖定檔少了兩個巢狀的套件，`npm install`、Jest、lint、打包都過，只有 `npm ci` 會說。
3. `npm run audit:deps`、`npm run typecheck`、`npm test`、`npm run lint`、`npx expo export --platform ios`、`npm run e2e:build`＋整套 e2e；主要頁面的截圖和升級前逐像素比對（[§7.5](#75-playwright-截圖驗收)）。有東西要改時，改成新舊兩版都能過的寫法，先放進 repo。
4. 入口頁第二顆按鈕的 `data-sdk`、`runtime-version` 填新的那一版（runtime 沒用過的號碼，例如 `1.1.0` → `1.2.0`）。
5. **只有** `package.json`、`package-lock.json`、`app.json`（`version` 換成第二顆的 runtime）做成一個 commit 推上去 → CI 全過 → App Preview 推到新的 runtime → 看紀錄「入口頁的每一顆按鈕都打得開」：第二顆是新的 SDK，第一顆維持舊的。
6. `git revert` 第 5 步的 commit 再推一次，平常的更新繼續走現在的 SDK。
7. Expo Go 還沒換版、功能又改了不少時，把第二顆也更新一次：`git revert` 第 6 步的 commit（三個檔就換回新 SDK）→ 先在副本照 CI 跑一遍、加上整套 e2e → 推 → 再 revert 回來推一次。2026-12-27 做過兩次、12-30 一次（下次要還原的是 `8db5e06`）。
   - `package.json` 只會在後來加的指令衝突，手動留兩邊。
   - `package-lock.json` 衝突（中間換過套件版本就會）：不要手動改，跑 `npm install --package-lock-only --ignore-scripts`，npm 會自己解開；再跑 `npm ci --ignore-scripts` 和 `npm run audit:deps` 確認。2026-12-30 演練過：換了 `node-forge`、`ua-parser-js` 以後還原 `79dbea1` 會撞兩處，解開的結果和原本 SDK 59 的鎖定檔只差修好的 `ua-parser-js`。

**第二段：Expo Go 換版後，正式升級**

1. `git revert` 上面第 6 步的那個 revert（等於把升級放回來；有衝突照第 7 步解），`expo` 換成正式版、其他套件對齊，再跑一次第一段第 3 步的檢查。
2. 入口頁：第一顆換成新的 SDK 與 runtime，第二顆改成給還沒更新 Expo Go 的手機（舊的 runtime），示意資料版也換成新的；說明文字一起改。
3. iPhone 實測主要流程：地圖 → 縣市 → 鄉鎮 → 場地詳情 → 導航；找攤位；搜尋；收藏（重開 App 仍在）。
4. 更新 [CLAUDE.md](../CLAUDE.md) §2 的版本字樣、本文件 [§1](#1-技術棧與版本)、[README.md](../README.md) 技術表、[DEPENDENCIES.md](./audits/DEPENDENCIES.md)。
5. 有 TestFlight 版時要重新 EAS Build（SDK 改變＝runtime 改變，EAS Update 推不過去）。

全程不建立、不修改 `ios/`、`android/`。

---

## 10. 免費額度與成本

> 數字依 [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md) §六、[ADR-0002](./adr/0002-backend-supabase.md)、[supabase/README.md](../supabase/README.md) §6；標「待確認」者上線前以官網再核對。

### 10.1 免費額度

| 服務 | 免費方案 | 本專案的對策 |
|---|---|---|
| Supabase 資料庫 | 500 MB | 稽核只存差異；邊界只存簡化版；每月看用量 |
| Supabase Storage | 1 GB（待確認）；無伺服器端縮圖 | 客戶端壓縮；P1 只有管理員上傳（[ADR-0007](./adr/0007-read-scaling-and-photos.md)） |
| Supabase 流量 | 每月 5 GB（另 5 GB cached，待確認） | 本機快取＋查詢上限＋節流 |
| Supabase Auth | 50,000 MAU（待確認） | P1 足夠 |
| Supabase Edge Functions | 每月 50 萬次、CPU 2 秒 | 只用在需要 secret 的操作 |
| Supabase 其他 | 閒置約 7 天暫停；**沒有可下載備份、沒有 PITR**；每組織 2 個免費專案（待確認） | 保活排程（GitHub Actions；Worker 選用，[§9.5](#95-保活)）；自建備份（[§9.3](#93-每日備份)） |
| EAS Build | 約每月 30 次、iOS 約 15 次（待確認） | 只在發給測試者時 build |
| EAS Update | 免費方案每月更新的使用者人數與頻寬上限待確認 | P1 只推給創辦人自己的 Expo Go（[§2.4](#24-eas-update-推到-iphone-的-expo-go)）；只在預設分支 CI 通過後推送 |
| Cloudflare Pages | 免費（每月 build 次數上限待確認） | Web 預覽、隱私權政策頁 |
| Cloudflare Workers | 免費（每日請求上限、Cron 數量待確認） | 保活（選用）每天 2 次 |
| Cloudflare R2 | 10 GB 內免費、egress 免費（待確認；是否需綁付款方式待確認） | 備份保留 35 天 |
| GitHub Actions | 公開 repo 免費；**私有 repo 每月 2,000 分鐘**（待確認） | 改私有 repo 後注意 CI 分鐘數 |

### 10.2 付費項目

| 項目 | 費用 | 何時需要 |
|---|---|---|
| Apple Developer Program | US$99／年 | 上 TestFlight／App Store 前；最晚在 P1b（Sign in with Apple）或需要 development build 前 |
| Google Play 開發者 | US$25（一次） | 決定做 Android 時；新個人帳號需 12 名測試者連續 14 天封閉測試 |
| Supabase Pro | 約 US$25／月（待確認） | 見下方觸發條件 |
| EAS Starter | 約 US$19／月（待確認） | 免費 build 額度連續 2 個月不夠用 |
| 網域 | 約 US$10–15／年（待確認） | 公開 Web 試點或上架前（隱私權政策頁、下架窗口信箱） |
| 自訂寄信服務 | 免費方案額度待確認 | 只有開放 Email 登入時 |
| 律師諮詢 | 依事務所 | P2 名錄前、P4 評價前 |

### 10.3 升級觸發條件

與 [ADR-0002](./adr/0002-backend-supabase.md) §9、[ROADMAP.md「升級付費的觸發條件」](./ROADMAP.md#升級付費的觸發條件) 一致；改其中一份要同步改另外兩份。

**Supabase Pro**（任一成立就升級）
1. 對外公開（Web 經 LINE 公開分享、TestFlight 外部測試或 App Store）且有真實使用者
2. 資料庫用量 ≥ 350 MB（500 MB 的 70%）
3. 流量或 Storage 任一用量 ≥ 70%
4. 月活躍使用者 ≥ 2,000（待確認）
5. 需要 PITR 或更長的 log 保存

**改靜態快照（架構改動，不是付費）**：流量達免費額度 50%、已發佈場地 > 5,000，或出現爬蟲（[ADR-0007](./adr/0007-read-scaling-and-photos.md)）。

**每月檢查**：Supabase 用量頁（資料庫、流量、Storage）、Security Advisor、備份與保活紀錄、GitHub 排程是否被停用。

---

## 11. 疑難排解

### Expo Go 顯示專案與 Expo Go 版本不相容
- **原因**：App Store 的 Expo Go 已更新到新 SDK，本專案還是舊 SDK（iOS 不能裝舊版 Expo Go）。
- **處理**：入口頁改按「Expo Go 更新後按這個」。那一顆也打不開，就照 [§9.6](#96-expo-sdk-升級步驟) 升級；升級完成前先用 Web 預覽（[§2.1](#21-web-預覽cloudflare-pages推薦先用)）驗收。

### `react-native-maps` 被打包進 web（web 匯出失敗或網頁白畫面）
- **原因**：某個非 `*.native.tsx` 的檔案 import 了 `react-native-maps`，或直接 import `VenueMap.native`。
- **找出來**：`grep -rn "react-native-maps" src | grep -v "\.native\.tsx"`（註解行可忽略）。
- **處理**：一律 import `@/components/map/VenueMap`（不寫副檔名）；型別放 `VenueMap.types.ts`。修完跑 [§7.4](#74-web-匯出驗證)。

### CSV 匯入出現亂碼（Big5）
- **原因**：Windows 繁中 Excel「另存 CSV」預設是 Big5。
- **處理**：App 偵測到替代字元（U+FFFD）會整檔拒絕。請在 Excel → 另存新檔 → 選「**CSV UTF-8（逗號分隔）**」；Google 試算表下載的 CSV 是 UTF-8。不要用 npm 的 `xlsx@0.18.5`（[ADR-0003](./adr/0003-admin-in-app.md)）。

### 錯誤碼 `PT429`（HTTP 429）
- **原因**：投稿每人每小時 10 筆／每天 30 筆、每人待審已有 5 筆、全站待審達 500 筆；檢舉每小時 10 筆／每天 30 筆；照片每天 20 張；縣市開放意願同縣市 10 分鐘 10,000 筆（安全天花板，正常用不到；碰到代表有人灌票）；匿名使用統計 `track_events` 同一安裝每小時 600 筆、全站每分鐘 6,000 筆，或原始事件表超過 150 MB（資料量斷路器）。
- **匿名統計的 `PT429`**：App 會自己丟掉那一批並暫停 10 分鐘，不影響其他功能，使用者看不到。斷路器跳開時，先用 SQL 看是不是被灌假資料（`select install_id, count(*) from private.analytics_events where received_at > now() - interval '1 day' group by 1 order by 2 desc limit 10;`），確認後刪掉灌進來的列或等 90 天過期；**不要直接把 `max_table_mb` 調高**（免費方案資料庫只有 500 MB）。
- **處理**：App 顯示「操作太頻繁，請稍後再試」、**不要自動重送**（`src/lib/apiError.ts` 已設定不重試）。上限可由管理員用 SQL 調整 `private.app_settings` 的 `submission_limits`／`report_limits`／`photo_limits`／`county_interest_limits`／`analytics_limits`（[supabase/README.md](../supabase/README.md) §4）；調高前先確認不是被濫用。

### 查詢回 401／403（`42501`），但 RLS 看起來沒問題
- **原因**：事實表是欄位層級授權。`select('*')`、不帶欄位的 `.insert().select()`／`upsert`，或明列了不開放的欄位（例如 `created_by`、`reviewer_id`、`uploader_id`）都會被拒。工作人員未過 `aal2`、審核自己的投稿也是 `42501`。
- **處理**：改成明列欄位；真的要公開新欄位，就新增 migration `grant select (欄位)` 並更新 `supabase/tests/42_column_privacy.sql`（[DATABASE.md §7.1](./DATABASE.md#71-欄位層級授權012)）。

### seed 03 載入時報錯「拒絕載入」
- **原因**：示意資料需要明確旗標 `app.allow_demo_seed=on`（防止誤灌正式環境）。
- **處理**：確定是 dev 資料庫，才用 `PGOPTIONS="-c app.allow_demo_seed=on"` 載入（[§9.1](#91-建立-supabase-專案一次性)）；正式環境不要載。

### Supabase 專案被暫停
- **症狀**：App 出現「資料暫時無法更新，顯示上次儲存的資料」橫幅；所有請求失敗。
- **處理**：Dashboard → 專案 → Restore（暫停後可還原的期限以官方為準）；看 GitHub Actions 的 Keepalive 紀錄（排程是不是被停用、最近幾次是不是紅燈）與 Worker Cron 紀錄（有設定的話）為什麼沒保活；連續發生就依 [§10.3](#103-升級觸發條件) 評估升級 Pro。
- 首頁與縣市 SVG 地圖是打包資產，暫停期間照常顯示。

### 改了 `.env` 但 App 還是示意資料
- 兩個 `EXPO_PUBLIC_` 值都要填；`npx expo start -c` 清快取重啟。Cloudflare Pages 改環境變數後要重新部署。

### `npm run db:test` 連不上資料庫
- 本機 PostGIS 沒啟動 → 用 [§6.4](#64-本機-postgis-測試) 的啟動指令；確認 `PGHOST`／`PGPORT` 指向**測試用**伺服器。

### 備份上傳 R2 失敗
- 紅燈標題會說是哪一種：「找不到 R2 bucket」＝bucket 名稱不是一字不差的 `vendorlife-backup`；「R2 金鑰不對」＝兩個金鑰貼錯或權杖已刪除；「R2 金鑰沒有權限」＝權杖不是 Object Read & Write，或沒有套用到 `vendorlife-backup`；「連不上 R2」＝`R2_ACCOUNT_ID` 貼錯或網路暫時不通（[`r2.sh`](../scripts/backup/r2.sh)）。
- workflow 在 dump 之前會先跑「檢查 R2 權杖」：讀不到 bucket 與只有唯讀權限會分開說明；仍 403 時多半是權杖綁錯 bucket 或已過期。
- 上傳工具是 runner 內建的 AWS CLI（checksum 設為 `when_required`，照 Cloudflare 文件）。**不要改回 Ubuntu 套件庫的 rclone 1.60**：它上傳後用 `HEAD ?versionId=` 讀回資訊，R2 回 501，會把成功的上傳當成失敗（2026-12-02 實測）。
- 「備份解不開」＝ `BACKUP_PASSPHRASE` 和建立備份時不同：對照「密碼」App 裡存的那一組。
