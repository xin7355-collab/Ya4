# ADR-0013：App 用 EAS Update 推到 iPhone 的 Expo Go（創辦人不需要電腦）

- 狀態：已採用（2026-12-03 iPhone 實機驗收通過）
- 日期：2026-12-02
- 相關：[ADR-0003](./0003-admin-in-app.md)（管理模式只在 iOS／Android）、[ADR-0004](./0004-auth-and-roles.md)（帳號與 MFA）、[DEVELOPMENT.md](../DEVELOPMENT.md) §2.4、§9.2、[`.github/workflows/app-preview.yml`](../../.github/workflows/app-preview.yml)、[`scripts/app/`](../../scripts/app/)

## 背景

- 管理員登入與 App 內管理模式只做在 iOS／Android（ADR-0003：網頁沒有 CSP，不放管理介面）。創辦人**只有 iPhone、沒有電腦**。
- 原本的三條路都卡住：
  - Expo Go 掃開發伺服器的 QR code：要有一台電腦跑 `npm start`（DEVELOPMENT.md §2.2）。
  - TestFlight：要 Apple Developer Program（US$99／年），而且每次改版都要重新 build、送審外部測試。
  - 網頁預覽（GitHub Pages）：看得到畫面，但依 ADR-0003 不會有管理功能。
- 同時要讓 App 改用正式資料（Supabase）。前端只能放兩個公開值（CLAUDE.md §6）：專案網址與 Publishable key。這兩個值會被打包進 App，任何人都讀得到；最危險的錯誤是把 secret key 誤貼成公開金鑰。

## 決策

1. **GitHub Actions 打包 JS，推到 EAS Update；iPhone 的 Expo Go 直接打開。**
   - 只推 JS 打包；原生模組沿用 Expo Go 內建的（本專案 P1 本來就只用 Expo Go 內建模組，CLAUDE.md §2）。
   - `app.json` 的 `runtimeVersion` 用 `appVersion` 規則（`"policy": "appVersion"`）。EAS CLI 原始碼註明 Expo Go 從 SDK 49 起支援載入這種更新。
   - 只推 iOS（創辦人用 iPhone），推到 `preview` 分支（2026-12-11 起改成推到同名頻道 `preview`，給固定連結，見「補充：固定連結」）。SDK 55 起 `eas update` 必須指定 `--environment`，這裡用 `preview`。
   - iPhone 的 Expo Go 要**登入擁有這個 EAS 專案的 Expo 帳號**。iOS 版 Expo Go 只能打開自己帳號（或組織）的專案。
2. **觸發方式**（[`app-preview.yml`](../../.github/workflows/app-preview.yml)）
   - 自動：預設分支 push、而且 CI 全部通過後才推送，推的是 CI 驗證過的那個 commit。fork 的 PR 不會觸發帶 secret 的工作。
   - 手動：`mode = update`（重推最新版）、`mode = init`（第一次建立 EAS 專案、印出專案 ID，由 Claude 寫進 `app.json` 的 `extra.eas.projectId` 與 `updates.url`）。
   - `EXPO_TOKEN` 沒設定時安靜跳過，不算失敗。
3. **公開金鑰閘門**（[`public-env.sh`](../../scripts/app/public-env.sh)）：打包前檢查 GitHub Secret `EXPO_PUBLIC_SUPABASE_ANON_KEY`。
   - 擋下：`sb_secret_` 開頭的金鑰、role 是 `service_role` 的舊式 JWT、別的專案的 JWT、格式不對或含空白。擋下時**整個打包停止**，寧可不推，也不要把管理權限放進 App。
   - 網址由 `SUPABASE_PROJECT_REF` 組出（`https://<ref>.supabase.co`），不另外收一個網址 secret。
   - 沒設公開金鑰時用示意資料打包，並在紀錄裡提醒。
4. **網頁預覽維持示意資料**：GitHub Pages 是公開網址，依 ADR-0002 §9，正式資料對外公開前要先評估升級 Supabase Pro。iPhone 上的 Expo Go 版本才連正式資料，而且只有登入同一個 Expo 帳號的人打得開。
5. **管理員登入的實作**（ADR-0003／0004 的落實）
   - 流程：Email＋密碼 → 第一次註冊 TOTP（`otpauth://` 連結交給 iPhone「密碼」App，也可以拷貝金鑰）→ 每次登入輸入 6 位數驗證碼，達到 `aal2`。
   - session 存放：每次寫入產生新的 AES-256 金鑰存在 iOS 鑰匙圈（`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`），加密後的 session 放 AsyncStorage。原因是 `expo-secure-store` 單筆有大小限制，session 放不下。
   - 網頁版沒有入口，`/staff` 直接導回首頁。實測發現：Expo Router 的網頁打包仍會產生一個 `staff.native` 的程式碼區塊，但頁面永遠不會載入它；`aes-js`、`expo-secure-store`、AsyncStorage 都不在網頁打包裡。ADR-0003 本來就接受「管理畫面的程式碼在公開 bundle 裡、但沒有任何 secret」。
6. **第一位管理員**由 `Supabase Deploy` 的 `grant-first-admin` 模式指定（DEVELOPMENT.md §9.2）。不輸入、也不印出 Email，以「已關閉公開註冊、資料庫剛好一個 Email 已驗證的帳號、還沒有管理員」認人。

## 放棄的方案

| 方案 | 為什麼不用（現在） |
|---|---|
| TestFlight | 要 US$99／年、每次改版都要 build、外部測試要審核；P1 試點前不值得。是本決策行不通時的第一個退路 |
| 在網頁加管理介面（Cloudflare Pages＋CSP） | 違反 ADR-0003 的現行決策；要重新評估 XSS 與 session 風險。第二個退路，需另寫 ADR |
| 請創辦人借電腦跑 `npm start` | 每次驗收都要電腦，不可持續 |
| EAS Build 的 development build | 需要 Apple Developer Program，等同 TestFlight 的成本 |
| 把 Supabase 網址與公開金鑰寫進 repo | 雖然是公開值，寫死會讓「換專案」與「示意／正式切換」都要改程式；經 Secret 注入，並由閘門檢查 |

## 代價與風險

- **原本最大的不確定**：Expo 官方文件對「iOS Expo Go 能否打開 EAS Update」的說法不一致，只能靠實機確認（當時估計七成可行）。**2026-12-03 實機確認可行**：iPhone 的 Expo Go 登入同一個 Expo 帳號，用 Safari 打開指定版本的連結 `exp://u.expo.dev/update/<更新 ID>`（`runtimeVersion` 為 `appVersion` 規則）。以後打不開時的退路不變：先上 TestFlight（費用要創辦人同意），或另寫 ADR 評估網頁管理介面。
- ~~連結指向**某一次推送**：Expo Go 首頁「最近打開」重開的是那一版，看新版本要用新的連結（每次推送的執行摘要都有）。~~ 這個風險在 2026-12-11 真的發生（創辦人一直看到舊版），已改成固定連結，見「補充：固定連結」。
- Expo Go 只支援最新 SDK（DEVELOPMENT.md §2.2）：Expo 發布 SDK 59 後，SDK 58 的更新在新版 Expo Go 打不開。2026-12-27 起在換版以前先把下一版推好，見「補充：Expo Go 換版時兩版都打得開」。
- EAS Update 免費額度（每月更新的使用者數、頻寬）以 Expo 官網為準，待確認。P1 只有創辦人一個人在用，遠低於任何上限。
- 每次預設分支通過 CI 都會推送一次。推送的 JS 打包放在 Expo 的 CDN，打包裡有 Supabase 網址與公開金鑰（設計上公開，安全靠 RLS）。
- `EXPO_TOKEN` 能代表 Expo 帳號推送更新：只放 GitHub Secrets，只交給固定版本的 `eas-cli`（`eas-cli@27.11.0`），不印出。

## 驗收

- [x] 離線測試：公開金鑰閘門 28 項（[`public-env.test.sh`](../../scripts/app/public-env.test.sh)，CI 每次跑；故意改成放行 secret key 會被抓到）。
- [x] 本機 `npx expo export --platform ios`：Hermes 打包 6.0 MB；有設定公開值時，打包裡有正式網址與公開金鑰。
- [x] 管理員登入：Jest 單元測試（流程判斷、TOTP 驗證碼正規化、錯誤訊息、加密儲存、登出清除）、Playwright（網頁沒有入口），以及 iPhone 13／SE 寬度截圖。
- [x] `app-preview` 的 `init` 在 GitHub 上跑通（2026-12-03）：建立 EAS 專案，專案 ID 寫進 `app.json`（`extra.eas.projectId`、`updates.url`；不寫 `owner`，EAS CLI 原始碼註明 SDK 53 起不需要）。
- [x] `app-preview` 的 `update` 在 GitHub 上跑通（2026-12-03）：CI 通過後自動推送，資料模式為正式資料，紀錄裡沒有任何金鑰；連結由 Expo 官方 QR 服務產生。
- [x] iPhone 的 Expo Go 打開推送的版本，「我的」顯示「正式資料」（2026-12-03，創辦人實機）。
- [x] 創辦人實機完成「Email＋密碼 → 註冊 TOTP → 登入後看到管理模式」（2026-12-03）。伺服器端佐證：唯讀健康檢查顯示管理員 1 位、全部完成兩步驟驗證（TOTP 因子要本人輸入正確驗證碼才會變成 verified，也只有連上正式資料庫才做得到）。

## 補充：示意資料版（2026-12-04，iPhone 實機驗收用）

- **為什麼**：iPhone 版連正式資料，但正式資料還沒有場地（ROADMAP「真實場地資料 0／150」），場地頁、攤位費、收藏、大字體、VoiceOver 這些實機驗收項目在 iPhone 上沒東西可驗。網頁預覽雖然有示意資料，但不是原生 App：拿不到系統字級、沒有 VoiceOver 的原生念法、Apple 地圖、觸覺回饋、手機裡的 SQLite。
- **做法**：`App Preview (Expo Go)` 手動執行時多一個「資料」選項。選「示意資料」就不帶 Supabase 公開值（App 自動用內建的示意場地：每一頁上方有「目前顯示示意資料」、「我的 → 資料模式」寫示意資料、沒有「管理員登入」），推到 EAS 的 `preview-demo` 分支、版本說明開頭加【示意資料】，得到另一個 Expo Go 連結。CI 通過後的自動推送永遠是正式資料。
- **兩個版本不混在一起**：同一個 Expo Go 專案在手機上共用儲存空間，所以本機資料庫依資料模式分兩個檔（正式版維持原本的 `vendorlife-kv.db`，示意資料版 `vendorlife-kv-demo.db`；`src/services/storage/kvCore.ts` 的 `kvDatabaseName`，Jest 檢查正式版檔名沒變——改名等於把收藏丟掉）。示意場地的收藏不會跑進正式版（正式資料查不到會全部標「已下架」），示意資料的快取也不會在正式版離線時被當成真的場地。示意資料版沒有資料庫可送，不送使用統計。
- **閘門**：[`eas-update.sh`](../../scripts/app/eas-update.sh) 推 `preview-demo` 時只要帶了 Supabase 網址或公開金鑰就停止推送；離線自我測試 [`eas-update.test.sh`](../../scripts/app/eas-update.test.sh)（25 項，CI 每次跑；刻意改壞 8 種全部抓到；在暫存的 git 倉庫裡用固定的 commit 標題跑，結果不會跟著當下的 commit 標題變——第一版直接在 repo 跑，commit 標題含「示意資料版」時正式版的檢查誤判失敗，2026-12-04 修正）。正式版與示意資料版分開排隊：推示意資料版不會把正在推送的正式版取消掉。
- **修訂（2026-12-27）：自動推送兩版都推。** 示意資料版以前只有手動才推，停在 2026-12-11；驗收清單 A 段後來加的 11 項，在 iPhone 上看到的都是舊畫面。「記得手動推」這種事靠不住。現在 CI 通過後正式資料、示意資料各推一次（同一個工作流程、兩個並行的工作，一版失敗不影響另一版）；手動執行仍然只推選的那一版。
- **限制**：EAS 網站上若設了 `EXPO_PUBLIC_SUPABASE_*` 環境變數，`--environment preview` 會把它們帶進示意資料版的打包，腳本看不到。本專案的公開值只放 GitHub Secrets，EAS 網站上不要設；打開示意資料版時先看每一頁上方有沒有「目前顯示示意資料」。
- 驗收（iPhone 那一項的步驟見 [IPHONE_ACCEPTANCE.md](../IPHONE_ACCEPTANCE.md) A0、B1）：
  - [x] GitHub 上跑一次「示意資料」推送：紀錄裡沒有金鑰，摘要寫「資料：示意資料」「推送分支：preview-demo」。（2026-12-04 執行 47397175064 成功：紀錄裡 `sb_secret_`、`sb_publishable_`、JWT、`supabase.co` 都是 0 筆；紀錄印出「（示意資料）」與 `EAS_BRANCH: preview-demo`。摘要的這兩行由同一組變數寫出、格式由 `eas-update.test.sh` 檢查；摘要本身 API 讀不到，在 Actions 頁面看得到。）
  - [ ] iPhone 打開示意資料版：每頁上方有示意橫幅、「我的 → 資料模式」寫示意資料、沒有「管理員登入」；再打開正式版的連結，收藏與「資料模式」都和原本一樣。

## 補充：固定連結（2026-12-11）

- **問題**：2026-12-11 創辦人傳來的 iPhone 截圖還是好幾天前的版本：地圖圖例寫「試點縣市（臺中市）」、找攤位寫「臺中市（試點）」，這些字在 ADR-0019（2026-12-10）就拿掉了；「我要賣什麼」也還沒出現。他的結論是「與我想像中的落差很大」，但他看的根本不是現在的 App。
- **根本原因**：每次推送只給 `exp://u.expo.dev/update/<更新 ID>`。這條連結**只會打開那一版**，Expo Go 首頁「最近開過」記住的也是它，從那裡進去永遠是舊版。上面「代價與風險」早就寫了這個陷阱，但只靠「每次都要用新連結」的說明，沒有在流程上擋掉。
- **決策**：
  1. 推送改用頻道：`eas update --channel preview`（示意資料版 `preview-demo`）。頻道和分支同名；頻道不存在時 eas-cli 會建立頻道並接上同名分支，以前推到分支的更新都還在（eas-cli 27.11.0 原始碼 `getBranchFromChannelNameAndCreateAndLinkIfNotExistsAsync`）。
  2. 給**固定連結** `exp://u.expo.dev/<專案 ID>?runtime-version=<runtime>&channel-name=<頻道>`：每次打開都向 Expo 要這個頻道的最新版，所以「最近開過」裡的這一項以後也是最新版。runtime 取自推送結果（`appVersion` 規則，現在是 `1.0.0`）。
  3. 推送後**自動驗證**：用同一組參數向 `u.expo.dev` 要 manifest，內容要有剛推的更新 ID。拿到別版（等 5、10、20、40 秒仍是別版）或 4xx 就紅燈；連不上 Expo 只警告（這一版已經推上去，下次推送再驗）。也拿 Expo 官方 QR 服務（qr.expo.dev）算的固定連結比對格式，不同就警告。
  4. **入口頁** `https://xin7355-collab.github.io/Ya4/open/`（`public/open/index.html`，隨網頁預覽發佈）：兩個大按鈕「打開最新版」「打開示意資料版」，加到主畫面後每次點圖示再按按鈕即可。靜態頁、沒有 JavaScript、noindex；也寫了「看到的還是舊畫面？」與藍色齒輪是什麼（Expo Go 的 Tools button，可以在開發選單關掉，TestFlight 版不會有）。
  5. 每次推送的摘要改成先給固定連結與驗證結果，「這一版的連結」降成除錯用。
- **放棄的方案**：

| 方案 | 為什麼不用 |
|---|---|
| 照舊每次給新連結，請創辦人每次換 | 已經失敗過：他不會知道「最近開過」是舊版；而且每次都要去 Actions 摘要找連結 |
| 只給 QR code | 創辦人只有一支 iPhone，沒辦法用同一支手機掃自己螢幕上的 QR code |
| 改上 TestFlight（自動更新） | 要 Apple Developer Program 年費（US$99），不是這個問題的必要條件；仍是本 ADR 的第一退路 |
| 入口頁用 JavaScript 去問最新的更新 ID 再跳轉 | 要在公開網頁放 Expo 的查詢，或另架代理；固定連結本身就會拿最新版，沒必要 |

- **代價與限制**：
  - 改了 `app.json` 的 `version`（或 runtime 規則）時，runtime 會變，入口頁寫死的 `runtime-version` 要一起改：Jest `openAppPage.test.ts` 對照 `app.json` 會擋；推送腳本也會用新的 runtime 組出連結並驗證。
  - 2026-12-11 以前給的連結都還是只開那一版，創辦人手機「最近開過」裡的舊項目要改從入口頁進去（入口頁與推送摘要都寫了）。
  - Expo Go 還開著時再按一次按鈕，可能只是把 App 叫到前面、沒有重新載入：入口頁寫了「從多工畫面滑掉 Expo Go 再按」。
- **驗收**：
  - [x] 推送腳本離線測試 [`eas-update.test.sh`](../../scripts/app/eas-update.test.sh) 60 項（假的 npx、curl、sleep）：用 `--channel` 推、固定連結格式、帳號轉小寫的入口頁網址、驗證 latest／stale／404／連不上四種結果、等待秒數；故意改壞 10 種（改回 `--branch`、拿到最新版不停、舊版當成功、帳號不轉小寫、連不上就紅燈、404 當可再試、連結少 runtime、不檢查 runtime 空白、不比對官方格式、等待秒數改短）全部抓到。
  - [x] Jest `openAppPage.test.ts` 9 項：按鈕連結＝`app.json` 的專案 ID 與 version、頻道依序 `preview`／`preview-demo`、腳本用 `--channel`、頁面引號裡的 App 文字是真的；故意改壞 8 種全部抓到。
  - [x] e2e `open-app.spec.ts`（390／320 寬）：不用左右捲、主按鈕在第一個畫面、兩個按鈕至少 44pt、只載入頁面本身、深淺色對比達 WCAG AA。
  - [x] 部署後檢查 [`check-pages-live.sh`](../../scripts/quality/check-pages-live.sh) 加讀 `/open/`（離線測試 67 項）。
  - [x] App Preview 實跑：摘要寫「✓ 已確認：固定連結現在打開的就是這一版」（2026-12-11，兩個頻道都跑過：示意資料版手動 run 48719106668 推到 `preview-demo`、正式資料版由 CI 通過後自動觸發的 run 48720245517 推到 `preview`；紀錄裡沒有錯誤或警告標示，也沒有金鑰）。
  - [ ] 創辦人 iPhone：Safari 打開入口頁 → 按「打開最新版」→ 看到現在的畫面（地圖圖例沒有「試點」、找攤位標題旁有「我要賣什麼」）；加到主畫面。

## 補充：推送前先試正式資料庫（2026-12-26）

- **背景**：推上去就直接到創辦人的 iPhone。新版 App 呼叫的函式、讀的欄位，正式資料庫還沒有時，那一頁會整頁打不開。以前只有「先部署資料庫、再推 App」這條規則（[DEVELOPMENT §6.3](../DEVELOPMENT.md)），沒有東西會擋：部署後的健康檢查從資料庫裡面看，網頁預覽與 e2e 用示意資料，都看不出來。場地頁改成整頁只靠一支函式以後（[ADR-0006 補充一](./0006-offline-cache-and-request-control.md)），漏掉一次就是每一個場地頁都打不開。
- **決策**：`app-preview.yml` 在推送前多一步「推送前檢查」（`npm run app:check-api`，[`scripts/app/live-api/`](../../scripts/app/live-api/checkLiveApi.ts)）：
  1. 用 App 自己的讀取程式（`SupabaseVenueRepository`）加公開金鑰，把每一種公開讀取各跑一次（件數、清單、場地頁、搜尋、找攤位…，現在 12 種）。參數與欄位就是要推上去的那一份程式，不用另外維護清單；以後多一種讀取，沒補進檢查時型別檢查與 Jest 會失敗。
  2. 有一項讀不到就停，不推送，iPhone 上還是上一版。紅燈寫出是哪一頁和下一步：先部署 migration，或專案被暫停要先恢復。
  3. 連不上與 5xx 照 App 的規則重試（1、2、4 秒）；第一項就一直連不上時停下來，不用每一項都等到逾時。
  4. 只讀：不送使用統計、不試要登入的管理功能。紀錄是公開的，只印項目名稱、HTTP 狀態與錯誤代碼，不印網址、金鑰、場地內容。
  5. 示意資料版不連資料庫，不檢查。
- **放棄的方案**：
  - 在 App 裡寫下「需要哪一支 migration」再比對編號：每次都要記得改；migration 套用了、資料庫 API 還沒認得新函式時也看不出來。
  - 放進每天的保活排程：發現的時候已經推上去了。
- **代價**：Supabase 暫停或故障時 App 也推不了，恢復後要重新執行一次。管理功能用到的函式不在檢查範圍，還是要照部署順序。
- **驗收**：
  - [x] 離線測試 18 項：每一種讀取都試過、缺函式／缺欄位／沒權限會擋下並寫出是哪一頁、暫時的錯誤會重試、錯誤原文不會印出來、流程檔的順序與條件；故意改壞 19 種都擋得下來。
  - [x] 本機用正式資料的副本實跑：有新函式的 12 項全過；還沒部署新函式的擋下，指出「首頁各縣市件數、場地頁」；連不上的試 4 次就停。
  - [x] App Preview 實跑（2026-12-26，51898340615）：對正式資料庫 12 項都讀得到，約 5 秒，之後才推送。
- **修訂（2026-12-27）**：現在試 13 項。首頁清單和找攤位是同一種讀取（`findVenues`），但首頁多送一個參數 `p_by_area`；只試找攤位，正式資料庫還沒有這個參數時檢查會通過、首頁清單卻整個打不開。所以多試一次，另外看第一筆是不是在最前面那個有場地的縣市：參數送得到、沒有照縣市排，也擋下。以後同一種讀取多一個新參數，要照樣補一項。同一天「分享招商清單」多一種讀取（`recruitmentNotices`，[ADR-0014 補充三十二](./0014-admin-create-venue-and-dashboard.md)），現在是 14 項。

## 補充：Expo Go 換版時兩版都打得開（2026-12-27）

- **問題**：App Store 的 Expo Go 一次只支援一個 SDK，iPhone 會自動更新它。2026-12-27 查到 Expo 公告：App Store 與 Google Play 的 Expo Go 會在 2027 年 1 月初換成 SDK 59，在那之前維持 SDK 58（expo.dev 不在查資料環境允許連線的網站裡，只看到搜尋摘要；npm 上 `expo` 的 `next` 已經是 59。Expo 文件庫的[一個修改](https://github.com/expo/expo/pull/55302)寫 1 月 6 日上架，也是搜尋摘要，不是正式公告）。換版那天，SDK 58 的 App 在創辦人的 iPhone 上就打不開，而這是他進 App、進管理模式唯一的路。
- **為什麼以前的做法不夠**：上面「代價與風險」和 [DEVELOPMENT §9.6](../DEVELOPMENT.md#96-expo-sdk-升級步驟) 早就寫了要升級，但寫的是「發布後 2 週內」，等於先打不開、才來處理；也沒有東西會提醒。
- **決策**：
  1. **一個 SDK 用一個 runtime**：SDK 58＝`1.0.0`，SDK 59＝`1.1.0`（`app.json` 的 `version`，`appVersion` 規則）。EAS 只給同一個 runtime 的更新，所以同一個頻道裡兩版可以並存，互不蓋掉。
  2. **入口頁放兩顆**：「打開最新版」給現在的 Expo Go；「Expo Go 更新後按這個」給下一版。旁邊寫出會看到的英文錯誤訊息，照著按就好。兩顆都打不開時，寫了要跟 Claude 說什麼。
  3. **在換版以前先推好**：專案暫時升到新 SDK、換 `version`，CI 全過就會推到新的 runtime；再換回現在的 SDK，平常的更新照舊。Expo Go 換版後才正式升級。步驟在 DEVELOPMENT §9.6。
  4. **推送後逐一確認入口頁的按鈕**（[`check-entry-links.sh`](../../scripts/app/check-entry-links.sh)）：照 Expo Go 的方式向 u.expo.dev 要每一顆按鈕的更新，看打不打得開、SDK 對不對。第一顆不行就紅燈，其他的警告。只在推正式資料版的那一份工作看一次。原本只驗「剛推的那一版」，別顆按鈕壞了要等創辦人按到才知道。
  5. **擋住最危險的錯誤**：升級 SDK 卻忘了換 `version`，新 SDK 的版本會蓋掉「打開最新版」，還沒更新的 Expo Go 馬上打不開。按鈕上標了是給哪一個 SDK 的（`data-sdk`），Jest 對照 `package.json` 的 SDK 與 `app.json` 的 `version`，對不起來就不會過。
  6. **提醒**：CLAUDE.md §2 寫了開工時看一次 `npm view expo dist-tags`；這一次另外排了 2027 年 1 月 7 日回來檢查。
- **試升級的結果**（SDK 59.0.7，beta）：App 的程式一行都不用改。型別檢查、Jest、lint、iOS 與網頁打包都過；12 個頁面、2 種寬度的網頁截圖和 SDK 58 逐像素相同。e2e 第一次有 17 條沒過，都是測試的量法：新版的底部說明一開始滑上來就標成對話框，馬上量會量到半路；標題只剩 `<h1>` 標籤、不再另外寫 `role="heading"`。改成兩版都量得準。另外比對兩版 React Native 的 iOS 原始碼：頁面捲到底的留白從「自己的留白＋Home 指示條」改成兩者取大的，最後一行字一樣不會被擋住。
- **放棄的方案**：

| 方案 | 為什麼不用 |
|---|---|
| 等 Expo Go 換版再升級 | 中間一定有一段打不開，長短看 Claude 什麼時候被叫來處理 |
| 每次推送都推兩個 SDK 的版本 | repo 要多放一份套件清單與鎖定檔、CI 時間加倍；一季只用得到一兩個星期 |
| 一條連結自動挑版本（runtime 改用 `exposdk:<版本>`，連結不寫 runtime） | iOS 的 Expo Go 會送什麼 runtime 查不到，也沒有實機可以先試；猜錯就是兩版都打不開 |
| 請創辦人關掉 App 自動更新 | 只是拖延：換新手機、重裝 Expo Go 時拿到的就是新版；舊版 Expo Go 也不會再有修正 |
| 改上 TestFlight | 不再受 Expo Go 換版影響，仍是第一退路；要 Apple 年費（US$99），由創辦人決定 |

- **代價與限制**：
  - 第二顆停在推的那一天，之後的修改要到正式升級才會有。資料照樣是最新的（從正式資料庫讀）。要提早給，就照同樣的步驟再推一次：2026-12-27 推了三次，最後一次含到 #338。
  - 現在推的是 SDK 59 的 beta。正式版的 Expo Go 裡的原生模組可能差一點，所以正式升級時一定要用正式版的套件再推一次。
  - 換版到正式升級之間，「打開示意資料版」會打不開（那一顆還是舊的 runtime）。
  - SDK 59 的 Expo Go 上架以前，iPhone 上沒有辦法先試（要 Apple 開發者帳號）。
- **驗收**：
  - [x] Jest `openAppPage.test.ts` 12 項：一個 SDK 一個 runtime、專案現在的 SDK 有按鈕而且 runtime＝`version`、兩顆按鈕的頻道與順序、引用的英文是 Expo 官方說明裡的錯誤訊息。
  - [x] `check-entry-links.sh` 離線測試 37 項（假的 curl、sleep）；故意改壞 14 種都擋得下來。
  - [x] e2e `open-app.spec.ts`：三顆按鈕的連結、大小、順序；第二顆緊接在主按鈕後面。
  - [x] App Preview 實跑（52002500385，2026-12-27 04:15 台灣時間）：「打開最新版」還是推送前的那一版（SDK 58、runtime 1.0.0），「Expo Go 更新後按這個」是剛推的 SDK 59（runtime 1.1.0），「打開示意資料版」照舊；三顆都打得開。
  - [ ] 創辦人 iPhone：Expo Go 更新後按第二顆打得開（[IPHONE_ACCEPTANCE](../IPHONE_ACCEPTANCE.md) B3-16）。

## 何時重新檢討

- iPhone 打不開推送的版本（例如 Expo Go 改版、或 Expo 調整 iOS 版的限制）：改走 TestFlight 或網頁管理介面（另寫 ADR）。
- 決定上 TestFlight／App Store：改用 EAS Build＋EAS Update 推給已安裝的版本（`runtimeVersion` 規則要重新檢查）。
- 對外公開（LINE 分享、外部測試）：網頁預覽是否改連正式資料，依 ADR-0002 §9 一併評估 Supabase Pro。2026-12-27 評估好了：資料放成檔案就不用連資料庫，見 [ADR-0022](./0022-static-web-pilot.md)（提議中，等創辦人決定）。
