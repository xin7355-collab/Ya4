# ADR-0003：P1 管理後台＝App 內管理模式＋Supabase Dashboard

- 狀態：已採用
- 日期：2026-11-30
- 相關：[ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md)（後台、Excel 列）、[ADR-0004](./0004-auth-and-roles.md)、[ADR-0005](./0005-data-model-core.md)、[DATABASE.md](../DATABASE.md)

## 背景

- 原企劃 P1 要做「全實體 CRUD 網頁後台＋Excel 匯入匯出＋使用者管理」，放在 GitHub Pages。這等於在沒有使用者之前先做第二個產品。
- 創辦人**只用 iPhone**。日常維護其實只有幾件事：確認資料仍正確、改攤位費、下架、拖 pin 定位、偶爾批次匯入。
- GitHub Pages 的問題：
  - 不能設定 HTTP 回應標頭 → **沒有 CSP**；審核頁會顯示使用者內容，一個 XSS 就能偷走管理員 session。
  - 免費帳號只能從公開 repo 發布 Pages。
  - 靜態 bundle 公開可下載；最容易發生「為了批次匯入把 service key 放進前端」。
- react-native-maps 沒有 web 版，網頁後台的拖 pin 要另選地圖。
- npm 上的 `xlsx@0.18.5` 有已知漏洞（CVE-2023-30533、CVE-2024-22363），修正版只在 cdn.sheetjs.com 發布。
- Windows 繁中 Excel「另存 CSV」預設 **Big5** 編碼，讀成 UTF-8 會亂碼。

## 決策

### 1. P1 管理介面

| 工具 | 做什麼 |
|---|---|
| **App 內管理模式**（native，只有管理員看得到） | ①「仍正確」一鍵更新確認時間 ②新增攤位費方案（＝關閉舊期間＋新增一列）③改狀態／下架 ④在 Apple 地圖拖 pin 定位 ⑤ CSV 匯入 ⑥待確認清單（時效老化的資料）⑦投稿審核（P1b 隨投稿開放，顯示新舊差異、一鍵核准） |
| **Supabase Dashboard** | 其餘低頻操作：參考資料、來源表、逐列修正、查詢。**Supabase 帳號必須開 MFA** |

- 路由放 `src/app/(admin)/`；入口在「我的」分頁底部的「管理員登入」，不在主要動線。
- App 的 `(admin)` 版面檢查 `is_admin()` 只是**隱藏 UI**；真正的權限在 RLS 與 RPC（[ADR-0004](./0004-auth-and-roles.md)）。管理畫面的程式碼會打包進公開 App——可以接受，因為 bundle 裡沒有任何 secret。
- 管理員登入：Email＋密碼＋**TOTP 兩步驟驗證**（`aal2`）。管理員本人是 Supabase 組織成員，內建寄信可寄達（重設密碼用）。
- App 內的寫入走 `admin_*` RPC；稽核紀錄由資料表 trigger 統一寫入（[DATABASE.md](../DATABASE.md) §6.8）。在 Dashboard 直接改表時，稽核紀錄的操作者會是空的——日常維護**優先用 App 內管理模式**。
- P1b 加入審核員時，審核員同樣用 Email＋密碼＋TOTP 登入（`aal2`），且不能審核自己的投稿（[ADR-0004](./0004-auth-and-roles.md)）。

### 2. 不在 GitHub Pages 放後台

任何形式的管理介面都不放 GitHub Pages。隱私權政策等純靜態頁可以放 GitHub Pages 或 Cloudflare Pages。

### 3. CSV 匯入（staging＋每批 200 列）

```mermaid
flowchart TD
  A["iPhone「檔案」選 CSV"] --> B["App 內解析＋預覽（地圖上看點位）"]
  B --> C["admin_import_rows：每次 ≤ 200 列寫入 private.import_rows"]
  C --> D["admin_apply_import_batch(batch, 200)：逐批套用"]
  D -->|"remaining > 0"| D
  D --> E["結果：已套用／錯誤列（附原因）／重複候選"]
```

- 檔案從 iPhone「檔案」App 選取（`expo-document-picker`，Expo Go 內建；新增時用 `EXPO_OFFLINE=1 npx expo install`）。
- 一個批次（`import_batches`）對應一個檔案與一個來源（`source_id`）。單檔建議 ≤ 2,000 列，更多請分檔。
- 上傳與套用都經請求佇列**一次一批**依序送出（[ADR-0006](./0006-offline-cache-and-request-control.md)），失敗指數退避重試。
- 伺服器端處理：
  - 座標保留原始值與座標系統（`source_crs` ∈ 4326、3824、3826、3825、3828、3827），用 `ST_Transform` 轉 WGS84；不在手機上轉換。
  - 單列錯誤寫入 `error` 欄並跳過，不中斷整批。
  - 150 公尺內同名（`normalize_zh` 後）視為**更新候選**，不自動新增。
  - 匯入資料一律先標「待驗證」，人工確認後才發佈。

### 4. 檔案格式與安全注意事項

| 項目 | 規則 |
|---|---|
| 編碼 | 範本要求「**CSV UTF-8（逗號分隔）**」。偵測到亂碼（UTF-8 解碼出現替代字元 U+FFFD）時整檔拒絕，並提示：Excel → 另存新檔 → 選「CSV UTF-8」 |
| .xlsx | P1 先只收 CSV。要支援 .xlsx 時用 **cdn.sheetjs.com 發布的 SheetJS**（鎖定版本），**禁止** npm 的 `xlsx@0.18.5` |
| 公式注入 | 匯入：所有儲存格當純文字，不求值。匯出（日後）：以 `=`、`+`、`-`、`@`、Tab、CR 開頭的儲存格前面加 `'` |
| 金鑰 | 匯入在 App 內以管理員身分呼叫 RPC；**任何前端都不放 service／secret key** |
| 欄位 | 範本欄名固定 `lng`、`lat`（避免經緯度對調）；匯入預覽把點畫在地圖上讓人工確認 |

### 5. 日後的桌面後台（P3 以後，需要時）

觸發條件見文末。屆時：
- **獨立 Vite＋React 專案**（例如 `admin/`），不和 Expo App 共用 bundle。
- 部署 **Cloudflare Pages**（可從私有 repo 發布），用 `_headers` 設 **CSP**（`connect-src` 只允許 Supabase 網域）。
- 前面加 **Cloudflare Access**（Email OTP 白名單）作為 RLS 之外的第二道防線。
- 仍要求 `aal2`；地圖用 maplibre-gl，底圖選合法來源並標示出處（[ADR-0001](./0001-map-stack.md)）。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| GitHub Pages 網頁後台（原企劃） | 免費、桌機好用 | 無 CSP、需公開 repo、易把 service key 放前端、react-native-maps 不支援 web | 不採用 |
| 同一個 Expo 專案輸出 web 當後台 | 共用程式 | web 版是公開的單頁應用（`web.output: "single"`）；react-native-maps 不能用；管理程式會混進公開 web bundle | 不採用 |
| 只用 Supabase Dashboard | 零開發 | iPhone 上操作吃力；拖 pin、審核差異比對不方便；無操作者紀錄 | 部分採用（低頻操作） |
| **App 內管理模式＋Dashboard（本決策）** | 創辦人用 iPhone 就能做日常維護；拖 pin 用同一套 Apple 地圖；不維護第二個專案 | 大量表格編輯不如桌機 | **採用** |

## 後果

**好處**：P1 少一個專案、少一個攻擊面；每日維護在手機上完成；所有寫入有稽核紀錄。

**代價**：
- 大量資料整理仍需要在電腦上準備 CSV。
- 管理畫面增加 App 體積（少量）。
- Dashboard 直接改表沒有操作者紀錄，需靠紀律。

## 何時重新評估

- 有第二位營運人員，或每週需要桌機大量編輯。
- 資料量或實體類型（P3 活動、遶境路線）讓手機管理不敷使用。
- 需要匯出報表給合作單位（市場處、自治會）。

## 修訂紀錄

- 2026-11-30：事實更正（不改決策）——web 輸出現況更正為 `single`；稽核由 trigger 寫入；補上審核員也要 TOTP。
- 2026-12-03：做法補充（不改決策）——管理畫面的平台分流從路由檔（`src/app/**/*.native.tsx`）移到畫面元件（`src/features/admin/screens/XScreen.native.tsx`＋網頁版 `XScreen.tsx` 導回首頁），路由檔只轉出。原因：Expo Router 網頁版的 `require.context` 也收路由層的 `*.native.tsx`，管理畫面被編成「不會載入」的分塊；更糟的是它們共用的管理程式（API、表單規則、hooks，用 source map 量到 23 個模組）被提到網頁一打開就載入的 `__common`。改成元件層分流後 Metro 依平台只打包一份：網頁版 JS 少 258,473 bytes（3,870,818 → 3,612,345），`__common` 不再有管理程式；iOS 打包確認 8 個管理畫面都是原生版。`webAdminGuard.test.ts` 擋下 `src/app` 底下的平台專用路由檔，並逐一確認每個管理畫面的網頁版只導回首頁。
