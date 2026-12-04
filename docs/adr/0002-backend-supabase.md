# ADR-0002：後端採用 Supabase（Postgres＋PostGIS＋Auth＋Storage）

- 狀態：已採用
- 日期：2026-11-30
- 相關：[ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md) B8、[DATABASE.md](../DATABASE.md)、[DEVELOPMENT.md](../DEVELOPMENT.md)、[ROADMAP.md](../ROADMAP.md)、[ADR-0004](./0004-auth-and-roles.md)、[ADR-0007](./0007-read-scaling-and-photos.md)

## 背景

- 資料本質是**關聯式＋空間＋時間**：場地、營業時段、攤位費方案與組成、來源、驗證、行政區界。需要 JOIN、約束（EXCLUDE、CHECK）、空間查詢（點在多邊形內、附近、bbox）。
- 單人創辦人、非工程師：不能自己維運伺服器；要有免費起步方案、網頁主控台、內建登入與 MFA。
- 所有資料庫變更要能版控（migration 檔）並在本機／CI 用一般 Postgres＋PostGIS 測試。

## 決策

### 1. 用 Supabase

Postgres（含 PostGIS）、Auth（含 TOTP MFA、Sign in with Apple）、Storage、Edge Functions、PostgREST API 一次到位。App 透過 `@supabase/supabase-js` 走 HTTPS 呼叫；**不直連資料庫**。

### 2. 區域：東京（ap-northeast-1）

離台灣近、延遲低（實測值待確認）。隱私權政策需揭露資料存放於日本（文字待律師確認）。

### 3. 擴充套件放 `extensions` schema

- 啟用 `postgis`、`pg_trgm`、`btree_gist`（攤位費期間不重疊的 EXCLUDE 約束需要），全部裝在 `extensions` schema（Supabase 慣例）。
- SQL 內呼叫 PostGIS 函式一律加前綴：`extensions.st_covers(...)`、型別寫 `extensions.geography(Point,4326)`——`SECURITY DEFINER` 函式的 `search_path = ''`，不加前綴會找不到。

### 4. 空間查詢只走 RPC

PostgREST 不能做空間過濾，前端也不得撈全表再過濾。只透過以下函式（細節見 [DATABASE.md](../DATABASE.md)）：

| RPC | 用途 |
|---|---|
| `find_venues(...)` | 「找攤位」主力查詢：距離、星期、時段、每營業日費用上限、類別、招商中；每頁 20、上限 50 |
| `venues_in_bbox(...)` | 地圖可視範圍內的點（只回清單欄位，上限 300） |
| `venues_nearby(...)` | 附近場地（KNN 排序） |
| `search_places(...)` | 縣市／鄉鎮／場地搜尋（台／臺互通） |
| `healthcheck()` | 保活與監控（唯讀） |

前端請求控制（debounce、併發上限、取消舊請求）見 [ADR-0006](./0006-offline-cache-and-request-control.md)。

### 5. 金鑰

- 前端只放 Project URL 與 **publishable／anon key**（設計上公開，安全靠 RLS，[ADR-0004](./0004-auth-and-roles.md)）。
- `service_role`／`sb_secret_` key 只放 Edge Function secrets 或 GitHub Actions secrets；CI 以 grep 擋下（`.github/workflows/ci.yml`：前端與設定檔的關鍵字檢查，加上**全部文字檔**的金鑰格式掃描——secret key、JWT、PEM 私鑰、age 私鑰）。
- 需要 secret 的操作一律走 Edge Function：P1b `delete-account`、P4 `photo-upload-url`。**一般讀取不包 Edge Function**（額度與延遲都不划算）。

### 6. 免費方案限制與因應

數字依審查時引用的 Supabase 官方文件；**上線前以官方定價頁再確認**。

| 限制 | 免費方案 | 對策 |
|---|---|---|
| 資料庫大小 | 500 MB | 稽核只存差異、行政區邊界只存簡化版、照片不進 DB |
| 磁碟 | 固定小容量（審查引述 2 GB）；95% 轉唯讀，寫滿後 Postgres 停機直到升級 Pro | 匯入每批 ≤ 200 列，避免 WAL 暴衝 |
| Storage | 1 GB；**無**伺服器端縮圖 | 客戶端壓縮（[ADR-0007](./0007-read-scaling-and-photos.md)） |
| 流量（egress） | 5 GB（另 5 GB cached） | 本機快取＋查詢上限；達門檻改靜態快照（ADR-0007） |
| Edge Functions | 每月 50 萬次、CPU 2 秒 | 只用在需要 secret 的操作 |
| 備份 | **沒有可下載備份、沒有 PITR** | 自建每日加密備份（下方 §7） |
| 閒置暫停 | 約 7 天活動不足會暫停 | 外部保活排程（下方 §8） |
| 內建寄信 | 只寄給組織成員、每小時極少量 | P1 一般使用者不登入；P1b 需要 email 時改自訂 SMTP |
| 讀取限流 | GET 無法在資料庫層限流 | ADR-0007 |

### 7. 備份：`.github/workflows/db-backup.yml`（已建立）

- 每日台灣時間 03:17（cron `17 19 * * *` UTC；GitHub 排程晚了或被略過時同一天 09:47、15:47 補跑，當天已有備份就跳過，見 ADR-0012 補充）執行 `supabase db dump` 三段（角色、結構、資料）；Supabase CLI **固定版本 3.4.0**（升級時手動改並先手動觸發一次驗證）。
- 連線字串用 **Session pooler**（GitHub runner 只有 IPv4，直連位址是 IPv6）。
- ~~先用 **age 公鑰加密**再用 rclone 上傳到**私有** Cloudflare R2（`daily/`；R2 lifecycle 保留 35 天；帶 `--s3-no-check-bucket`，讓只限單一 bucket 的 token 也能上傳）。age 私鑰只在創辦人的密碼管理器。~~ **已由 [ADR-0012](./0012-backup-passphrase.md) 取代**：創辦人只有 iPhone，改用「密碼」App 產生的備份密碼加密；舊檔由 workflow 依檔名時間清理（35 天、至少留 7 份）。
- 絕不使用 `actions/upload-artifact`、絕不 commit dump。secrets 缺任何一個時跳過而非失敗。
- 每季做一次**還原演練**：~~還原到另一個免費專案，用 SQL 核對列數~~ 改為在 GitHub Actions 自動還原到暫時資料庫、逐表核對列數（[ADR-0012](./0012-backup-passphrase.md)、[DEVELOPMENT.md](../DEVELOPMENT.md) §9.4）。`supabase/tests` 需要本機模擬檔（`00_supabase_stubs.sql`，禁止在 Supabase 執行），不能拿來驗證還原。
- `pg_dump` 不含 Storage 檔案：P1 照片只有管理員上傳、量少；開始有照片後另加 R2 同步備份（待建置）。

### 8. 保活與監控

- `public.healthcheck()`：`SECURITY DEFINER`、唯讀、回傳 `{now, counties}`，`grant execute to anon`。
- **主要**：外部排程每天呼叫 `POST /rest/v1/rpc/healthcheck` 至少 2 次——Cloudflare Worker Cron Trigger（免費、不會被自動停用）；UptimeRobot 等監測服務兼作故障告警（免費條款待確認）。
- **備援**：GitHub Actions 排程。注意公開 repo 連續 60 天沒有活動，排程會被 GitHub 自動停用。
  - 2026-12-04 已建立 `.github/workflows/keepalive.yml`（台灣時間每天 11:43、23:43；用 App 推送已有的公開金鑰與專案代碼，不新增 Secret；紅燈兼作故障告警），先頂著：Worker 要創辦人到 Cloudflare 網頁設定，保活不能等。Worker 仍建議設定，彌補 60 天規則（[DEVELOPMENT.md](../DEVELOPMENT.md) §9.5）。
- App 端：本機快取讓 Supabase 暫停時仍可瀏覽已載入資料，並顯示離線 banner（[DESIGN.md](../DESIGN.md) §5.10）。

### 9. 升級 Pro 的觸發條件（約 US$25／月，以官網為準）

符合任一項就升級：
1. 對外公開（TestFlight 外部測試、App Store，或 Web 版經 LINE 公開分享）且有真實使用者——避免暫停、取得每日備份。
2. 資料庫用量 ≥ 350 MB（70%）。
3. 流量或 Storage 任一用量 ≥ 70%。
4. 每月活躍使用者 ≥ 2,000（門檻待確認）。
5. 需要 PITR 或更長的 log 保存期。

觸發條件同步寫在 [ROADMAP.md](../ROADMAP.md)。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| Firebase／Firestore | 生態成熟、離線同步 | NoSQL，沒有 JOIN／EXCLUDE；空間查詢弱；攤位費方案＋組成難表達 | 不採用 |
| 自架 Postgres（VPS） | 完全掌控 | 單人非工程師無法維運、要自己做 Auth 與備份 | 不採用 |
| PocketBase／Cloudflare D1（SQLite） | 便宜、簡單 | 沒有 PostGIS；權限模型較弱 | 不採用 |
| Neon 等託管 Postgres＋另找 Auth | Postgres 完整 | 要整合兩家服務、Storage 另找 | 不採用 |
| **Supabase（本決策）** | Postgres＋PostGIS＋Auth＋Storage＋RLS 一次到位；SQL migration 可版控、本機可測 | 免費方案限制多（暫停、無備份）；RLS 寫錯等於資料外洩 | **採用** |

## 後果

**好處**：資料模型可以用資料庫約束守住；空間查詢在伺服器端完成；一個主控台就能管理。

**代價**：
- 必須自建備份與保活（已建 workflow，需創辦人設定 secrets）。
- 安全完全依賴 RLS 與 RPC 權限，CI 必須檢查「public schema 不得有未開 RLS 的表」。
- 綁定 Supabase 的 Auth／Storage API；資料本身是標準 Postgres，可用 `pg_dump` 帶走。

## 何時重新評估

- 免費方案條款大幅改變，或 Pro 價格超出預算。
- 讀取流量需要 CDN（先走 ADR-0007 的靜態快照，不換後端）。
- 搜尋品質不足：先升級 PGroonga（Supabase 支援），不換後端。
- Supabase 停止提供東京區或 PostGIS。

## 修訂紀錄

- 2026-11-30：事實更正（不改決策）——CI 金鑰掃描範圍、備份 CLI 固定 3.4.0 與 rclone `--s3-no-check-bucket`；還原演練改用 SQL 核對列數（原寫法要跑 `supabase/tests`，在 Supabase 上做不到）。
- 2026-12-02：§7 的加密方式與還原演練由 [ADR-0012](./0012-backup-passphrase.md) 取代（創辦人沒有電腦，age 私鑰產生不了也還原不了）。
