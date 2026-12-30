# 相依套件審計報告（dependency-auditor）

- 日期：2026-11-30（台灣時間）；2026-12-24、2026-12-30 各補一段新公告的處理（見下面兩段「更新」）。其他段落是 11-30 的數字
- 範圍：`package.json`＋`package-lock.json`（lockfile v3）。共 1205 個套件：正式相依樹 605、開發用 600
  （含本次新增的開發用 `@playwright/test` 1.63.0 與其相依 `playwright`、`playwright-core`）。
- 工具：技能內的 `dep_scanner.py`、`license_checker.py`、`upgrade_planner.py`（離線、只用 Python 標準函式庫，以 `python3 -I` 執行），
  再搭配 `npm audit`（GitHub Advisory Database，線上即時資料）與 `npm outdated`。

## 結論

| 項目 | 結果 | 處理 |
|---|---|---|
| 正式相依 high／critical 漏洞 | 0 | CI 新增 `npm audit --omit=dev --audit-level=high`（`npm run audit:deps`），出現就擋 |
| 正式相依 moderate | 3 筆（同一個根源：minimatch） | **接受風險**，理由與重新檢查日見下文 |
| 含開發用套件 moderate | 22 筆（minimatch、glob，都在 Expo／Jest 工具鏈） | 同上，不影響 App |
| App Store 不相容的授權（GPL／AGPL／LGPL／SSPL） | App 會打包進去的套件裡：0 | 無須處理；發佈前補「第三方授權聲明」 |
| 版本是否符合 Expo SDK 58 | 全部符合 | 不單獨升級，跟著 Expo SDK 走 |
| 安裝腳本 | 只有 `@parcel/watcher`、`fsevents` 有，皆可略過 | CI 全面改用 `npm ci --ignore-scripts`（見 `GUARDRAILS.md`） |

## 2026-12-30 更新：Expo 開發工具帶進來的 node-forge（high，已修）

- **怎麼發現的**：推送前照 CI 的步驟在本機跑，「相依套件漏洞」變紅。鎖定檔沒動，12-27 的 CI 還是綠的，是 GitHub Advisory Database 這幾天公布了新公告。沒修的話，之後每次推送都會被 CI 擋下、更新推不到 iPhone。
- **漏洞**：`node-forge` 1.4.4，29 則公告（13 則 high，最高 CVSS 7.5），1.5.0 全部修好。大多是憑證檢查可以繞過，或讓程式跑很久。同一次處理 `ua-parser-js` 0.7.41、1.0.41（moderate：GHSA-xmcr-vgrj-vxj8，特別寫的瀏覽器名稱讓正規式跑很久）。
- **對 App 的影響：沒有**。`node-forge` 只有 `@expo/cli` 和 `@expo/code-signing-certificates` 用（做開發用的憑證），我們沒有用這個功能；`ua-parser-js` 是 `expo-device`、`fbjs` 帶進來的，程式沒有用到。iPhone 版與網頁版打包檔都搜過：0 處（對照組 `useSyncExternalStore` 兩邊都找得到，表示搜尋有效）。
- **修法**：`npm update node-forge ua-parser-js --package-lock-only --ignore-scripts`。鎖定檔只有 3 個套件變動（`node-forge` 1.6.0、`ua-parser-js` 0.7.42 與 1.0.42），都在原本要求的版本範圍內，`package.json` 不用改。
  - 為什麼不用 `npm audit fix`：會順便換掉一百多個 Expo 工具套件，和修漏洞無關，出了問題也難查。
  - `node-forge` 1.6.0 前一天才發佈，所以先看過內容：發佈者和 1.4.4 相同、沒有安裝腳本、和 1.4.4 逐檔比沒有新增連線或執行指令的程式。產生金鑰、簽憑證、驗憑證、簽資料都試過，用別人的金鑰會擋下。
  - `ua-parser-js` 2021 年被駭過，這兩版的發佈者又換了，所以也看過：改成 GitHub Actions 自動發佈、附來源證明，程式只改兩條正規式和版本號。
- **以後要注意**：`ua-parser-js` 2.x 改成 AGPL 授權，不能升上去（0.7.x、1.0.x 還是 MIT）。
- **現在的數字**：和 12-24 一樣。正式相依 3 筆 moderate（minimatch，照舊接受風險）、0 high；含開發用 24 筆（20 moderate、4 high，都是 jsdom 那一串）。
- **升 SDK 59 時**：新版的 Expo 工具已經不用 `node-forge` 和 `fbjs`，還原 commit 時鎖定檔會衝突，解法見 [DEVELOPMENT §9.6](../DEVELOPMENT.md#96-expo-sdk-升級步驟) 第一段第 7 步。

## 2026-12-24 更新：react-native-svg 帶進來的 css-select（high，已修）

- **怎麼發現的**：CI 的「相依套件漏洞」步驟變紅。程式和鎖定檔都沒動，是 GitHub Advisory Database 在 12 月公布了新公告（12-13 那次 CI 還是綠的）。
- **漏洞**：`react-native-svg` 15.16.0 → `css-select` 5.2.2 → `domutils` 3.2.2（**high**：GHSA-42h4-gpjh-8xhf、GHSA-qx47-vpjg-465w、GHSA-f3vc-4w2g-4762、GHSA-5pwf-qwq7-cwxj、GHSA-pvqx-4ghw-x6gp、GHSA-67qx-9g9r-35qr）與 `css-what` 6.2.2（moderate）。都是很深或很寬的文件讓程式跑很久、或把堆疊用完。
- **對 App 的影響：沒有**。只有 `react-native-svg/css` 這個入口（解析 SVG 裡的 CSS）會用到 css-select，App 沒有用這個入口，主入口也不會載入它。網頁版與 iOS 版打包檔都搜過：0 處（對照組 `RNSVGPath` 有 4 處，表示搜尋有效）。
- **修法**：`package.json` 的 `overrides` 把 `react-native-svg` 底下的 `css-select` 換成 `^7.0.0`（帶 `domutils` 4.1.2、`css-what` 8.1.0，都是修好的版本）。鎖定檔只有這一串 9 個套件變動。
  - 為什麼不升 react-native-svg：到最新的 15.16.2 都還是相依 css-select 5；而且它是原生模組，版本要跟 Expo Go 內建的一致。
  - 為什麼不放寬 CI 的門檻：修正版已經有了，沒有理由讓底線變鬆。
  - 為什麼這裡可以跨主版本覆蓋、下面的 minimatch 不行：css-select 在 App 裡根本不執行，minimatch 在建置時真的會跑。
- **以後要注意**：
  - 要在 App 用 `react-native-svg/css`（`SvgCss`、`LocalSvg` 這類）之前，先確認 react-native-svg 支援 css-select 7，否則拿掉這個 override 再評估。
  - react-native-svg 改成相依 css-select 7 以上時，把 override 刪掉。
- **現在的數字**：正式相依 3 筆 moderate（minimatch，照舊接受風險；同一個套件多了一個公告 GHSA-c859-jr93-m5j4）、0 high。含開發用 24 筆：20 moderate、4 high。這 4 個 high 是同一個根源：`parse5` 7.3.0（GHSA-wp8c-jm64-5g84），只在 `jest-expo` 帶進來的 `jest-environment-jsdom` 裡，跑測試時才會載入、只吃我們自己的測試資料，不會進 App，先記著，跟著 jest-expo 升級處理。

## 1. 漏洞

### 技能腳本 `dep_scanner.py`

- 只掃專案自己的 `package.json`＋`package-lock.json`（複製到獨立資料夾後掃描）：751 個不重複套件，**0 筆**（含 `--fail-on-high`，結束碼 0）。
- 注意：直接對 repo 根目錄執行會回報 56 筆（48 high），**全是誤報**——腳本會遞迴讀取 `node_modules` 裡每個套件自己的
  `package.json`（含它們的 devDependencies）以及技能資料夾裡的範例檔（`.claude/skills/dependency-auditor/assets/`、`test-project/`），
  例如 express 4.18.1、axios 1.5.0 根本不在本專案的相依樹（`npm ls express axios` 為空；lodash 實際版本是 4.18.1）。
- 這支腳本只內建約 16 個 CVE 樣式，是離線的「煙霧測試」，不能取代 `npm audit`。

### `npm audit`（以這個為準）

正式相依（`npm audit --omit=dev`）：3 筆 moderate，0 high，0 critical。

| 套件 | 嚴重度 | 公告 | 路徑 | 修正方式 |
|---|---|---|---|---|
| minimatch 10.2.6 | moderate | GHSA-g3hv-75wg-m249（globparts 放大造成阻斷服務，影響 ≥7.0.0 <11.0.1） | `expo` → `@expo/fingerprint` → `minimatch` | npm 提議把 expo 降到 52.0.49 |
| @expo/fingerprint 0.22.0 | moderate | 同上（相依 minimatch） | `expo` → `@expo/fingerprint` | 同上 |
| expo 58.1.0 | moderate | 同上（相依 @expo/fingerprint） | 直接相依 | 同上 |

含開發用（`npm audit`）：22 筆 moderate，另一個公告是 GHSA-3g3m-2fjr-6pw4（glob 9.0.0–14.0.1 的 AbortSignal 逾時後仍可走訪檔案系統），
全部在 Jest 30 與 jest-expo 的工具鏈（`@jest/core`、`jest-runtime`、`test-exclude`…），npm 提議的修法是降到 jest 29 或 jest-expo 58.0.6。

### 接受風險（Accepted Risk）

- **決定**：不修，記錄為已知風險。
- **為什麼不修**：
  1. 唯一的修法是把 `expo` 從 58.1.0 **降版到 52**（跨 6 個 SDK，React Native 0.88 → 0.76），等於重寫整個 App，違反 CLAUDE.md §2「技術棧已定案」。
     Jest 那條的修法同樣是降主版本。
  2. `@expo/fingerprint` 是**建置時**的 CLI 工具（計算原生專案指紋給 EAS／expo-updates 用），不會被打包進 App 的 JS bundle，
     使用者手機與網頁預覽上都沒有這段程式（`floor-guard` 每次檢查 web bundle，CI 也有 web 打包驗證）。
  3. 攻擊條件是「攻擊者能控制傳給 minimatch 的 glob 樣式」；這裡的樣式來自我們自己的設定檔，不接受外部輸入。glob 那條同理，只在本機與 CI 跑測試時使用。
  4. 考慮過用 npm `overrides` 把 minimatch 強制升到 11.x：`@expo/fingerprint` 宣告需要 `^10.2.6`，跨主版本強制覆蓋可能讓指紋計算出錯
     （影響 EAS Update 判斷能不能 OTA），風險大於這個 moderate 漏洞，不採用。minimatch 10.x 目前最新就是 10.2.6，沒有修正版可升。
- **重新檢查日**：**2027-01-15**，或 Expo 發佈 58.x 修補版／SDK 59 時（以先到者為準）。屆時執行
  `npm audit --omit=dev` 與 `npm view @expo/fingerprint dependencies`，確認是否已改用 minimatch ≥ 11.0.1。
  2026-12-27 在專案外試升 SDK 59.0.7（beta）時先看過一次：還是同樣 3 筆 moderate（minimatch ← `@expo/fingerprint` ← `expo`），high、critical 都是 0，升級不會解決。正式升級時再看一次。
- **何時要提早處理**：出現 high／critical（CI 會擋）、或公告顯示可由 App 執行期觸發。

## 2. 授權（App Store 上架角度）

### 技能腳本 `license_checker.py` 的限制

- 用 `dep_scanner.py` 的清單配合 `node_modules` 執行：把 scoped 套件名稱的 scope 去掉（`@babel/code-frame` 變成 `code-frame`），
  找不到對應資料夾 → 384 個 Unknown；還把 `argparse` 的 Python-2.0 授權誤判成 GPL-2.0。
- 本專案是 `private: true` 的閉源 App，腳本因為「專案授權未知」把每個相依都算成衝突（合規分數 0），沒有參考價值。
- 因此改用 lockfile 逐一讀取 `node_modules/<路徑>/package.json` 的 `license` 欄位（1205 個全部讀到，0 個缺漏），結果如下。

### 授權分布

| 授權 | 正式相依樹 | 開發用 |
|---|---|---|
| MIT | 523 | 472 |
| ISC | 34 | 70 |
| BSD-2-Clause／BSD-3-Clause | 16 | 35 |
| Apache-2.0 | 5（另有 MIT AND Apache-2.0、MIT OR Apache-2.0 各 1） | 6（含 @playwright/test、playwright、playwright-core、typescript） |
| BlueOak-1.0.0 | 3 | 16 |
| MPL-2.0 | 12（lightningcss 與各平台二進位） | 0 |
| 其他（見下表） | 10 | 1（MIT-0） |

### 需要看一眼的授權

| 套件 | 授權 | 在哪裡 | 會不會打包進 App | 結論 |
|---|---|---|---|---|
| lightningcss 1.33.0（含各平台二進位） | MPL-2.0（檔案層級的弱 copyleft） | `expo` → `@expo/metro-config`（建置時處理 CSS） | 不會，是建置工具 | 沒問題；即使散布，義務也只限「修改過的 MPL 檔案要公開原始碼」，我們沒有修改 |
| node-forge 1.4.4 | BSD-3-Clause **或** GPL-2.0（雙授權） | `expo` → `@expo/cli`（開發伺服器 HTTPS 憑證） | 不會 | 選 BSD-3-Clause，沒問題 |
| caniuse-lite | CC-BY-4.0 | `@expo/metro-config` → browserslist（建置時資料） | 不會 | 沒問題 |
| argparse 2.0.1 | Python-2.0（PSF，寬鬆授權） | `@expo/cli` → js-yaml | 不會 | 沒問題（技能腳本誤判為 GPL） |
| sax、graceful-fs、minimatch 等 | BlueOak-1.0.0（寬鬆授權） | Expo 工具鏈 | 不會 | 沒問題 |
| tslib、jsc-safe-url | 0BSD | 執行期／工具鏈 | tslib 可能會 | 0BSD 不需要標示，沒問題 |
| big-integer、stream-buffers | Unlicense（公眾領域） | Expo 工具鏈 | 不會 | 沒問題 |
| type-fest、mdn-data | MIT OR CC0-1.0／CC0-1.0 | 型別與資料 | 不會 | 沒問題 |

**結論**：整個相依樹沒有 GPL、AGPL、LGPL、SSPL 這類與 App Store 條款衝突的授權（唯一出現 GPL 字樣的 node-forge 是雙授權且只在開發工具裡）。
App 實際會打包進去的直接相依（react、react-native、expo-*、@supabase/supabase-js、@tanstack/*、zustand、react-native-maps、react-native-svg、
@shopify/flash-list 等）全部是 MIT，lucide-react-native 是 ISC。

**上架前待辦**：MIT／ISC／BSD／Apache 都要求在散布的產品中保留著作權與授權聲明。
建議上架前在「關於」頁加「第三方授權聲明」（可用 lockfile 產生清單），並與既有的圖資出處（內政部國土測繪中心、taiwan-atlas MIT）放在一起。

## 3. 升級計畫

### 技能腳本 `upgrade_planner.py`

- 執行結果：`Error: 'by_risk'`（結束碼 1）。原因：腳本的「最新版本」來源是寫死的 10 個熱門套件模擬表（lodash、express、react 18.2.0…），
  本專案沒有任何套件落在表內需要升級 → 升級清單為空 → 產生統計時回傳空字典 → 讀 `by_risk` 失敗。這是腳本的缺陷，不是專案問題。
- 因此改用 `npm outdated`（線上 registry）與 `node_modules/expo/bundledNativeModules.json`（Expo SDK 58 官方指定版本）判斷。
  `npx expo install --check` 需要連 api.expo.dev，本環境被代理擋下，沒能執行。

### `npm outdated` 與 Expo SDK 58 指定版本

| 套件 | 目前 | 最新 | SDK 58 指定 | 建議 |
|---|---|---|---|---|
| react、react-dom | 19.3.0 | 19.3.1 | 19.3.0 | 不動；跟著 Expo 修補版升 |
| react-native-gesture-handler | 3.3.0 | 3.5.0 | ~3.3.0 | 不動（原生模組，必須與 Expo Go 內建版本一致） |
| react-native-reanimated | 4.7.1 | 4.8.0 | 4.7.1 | 不動（同上） |
| react-native-worklets | 0.13.0 | 0.14.0 | 0.13.0 | 不動（同上） |
| react-native-svg | 15.16.0 | 15.16.1 | 15.16.0 | 不動（同上） |
| typescript | 6.0.3 | 7.0.2 | （範本用 ~6.0） | 不動；主版本升級等 Expo 官方支援 |

直接相依中列在 `bundledNativeModules.json` 的 29 個套件（含上表幾個），安裝版本全部落在 SDK 58 指定的範圍內。
**原則**：原生模組一律用 `npx expo install` 跟著 SDK 版本走，不個別升級（CLAUDE.md §2：P1 只能用 Expo Go 內建的原生模組版本）。

### 本次新增

- `@playwright/test` **1.63.0**（Apache-2.0，`--save-exact` 鎖定確切版本，開發用）：給之後的 e2e 測試用。
  它與相依的 `playwright`、`playwright-core` 都**沒有** install 腳本；瀏覽器不會在 `npm ci` 時下載（本環境已預裝 1.63.0 對應的瀏覽器，CI 之後需要時再明確執行安裝步驟）。

## 4. CI 與日常

- CI（`.github/workflows/ci.yml`）：`npm ci --ignore-scripts` 之後執行 `npm audit --omit=dev --audit-level=high`，正式相依出現 high 以上就失敗。
  開發用套件與 moderate 不擋（避免 Expo／Jest 工具鏈的已知 moderate 讓 CI 永遠紅燈），但每次 log 都看得到。
- 本機：`npm run audit:deps`。
- 節奏建議：每次升級 Expo SDK 或修補版後重跑本報告的三個腳本與 `npm audit`；授權清單每季看一次；重新檢查日到了更新本檔。

## 驗證過的

- `dep_scanner.py`（只掃專案 manifest）0 筆；`npm audit --omit=dev --audit-level=high` 結束碼 0；`npm audit` 全部 22 筆皆為 moderate。
- 1205 個套件的授權逐一讀取，沒有缺漏。
- 直接相依版本與 Expo SDK 58 `bundledNativeModules.json` 逐一比對一致。

## 沒驗到的

- `npx expo install --check`（api.expo.dev 被本環境代理擋下）。
- `upgrade_planner.py` 因腳本缺陷無法產出計畫（已改用 `npm outdated`）。
- CI 上的 `npm audit` 步驟尚未在 GitHub runner 實際執行（本次不 push）。
