# ADR-0012：備份改用強密碼加密，還原演練在 GitHub Actions 自動跑

- 狀態：已採用（2026-12-02 正式備份與從 R2 還原演練皆已通過）
- 日期：2026-12-02
- 取代：[ADR-0002](./0002-backend-supabase.md) §7 的「age 公鑰加密、私鑰只在創辦人的密碼管理器」與「每季手動還原到另一個免費專案」
- 相關：[`.github/workflows/db-backup.yml`](../../.github/workflows/db-backup.yml)、[`scripts/backup/`](../../scripts/backup/)、[DEVELOPMENT.md](../DEVELOPMENT.md) §9.3、§9.4、[ADR-0011](./0011-ci-deploy-without-access-token.md)（資料庫連線方式）

## 背景

原設計：每日 dump 用 **age 公鑰**加密後上傳私有 R2；私鑰「在可信任的電腦上」產生，只存在創辦人的密碼管理器；每季把備份解密、還原到另一個免費專案核對。

問題：**創辦人只有 iPhone，沒有電腦。**
1. 產生不了 age 私鑰（DEVELOPMENT.md 也明訂不能請 Claude 代產生，因為會留在對話紀錄與雲端容器）。
2. 就算有私鑰，出事時也沒有電腦可以解密還原，備份等於打不開。
3. 每季還原演練要人工操作電腦，實際上不會發生；沒演練過的備份不能算有備份。

## 決策

1. **加密改用備份密碼 `BACKUP_PASSPHRASE`**：創辦人用 iPhone「密碼」App 產生強密碼（至少 16 個字元，workflow 會擋），存兩份：「密碼」App（iCloud 鑰匙圈）與 GitHub Secrets。
   - GnuPG 對稱式 AES-256（runner 內建），金鑰衍生 SHA-512 迭代 65011712 次（上限）；密碼經檔案描述子傳入，不出現在指令參數（[`crypt.sh`](../../scripts/backup/crypt.sh)）。
2. **備份內容**（[`make-backup.sh`](../../scripts/backup/make-backup.sh)）：Supabase 官方格式的 `roles.sql`、`schema.sql`、`data.sql`，加上 `manifest.json`（PostgreSQL 版本、擴充套件、當時已套用的 migration、逐表列數）。列數**從 dump 本身數**，不另外查資料庫，避免時間差造成對不上。加密後立刻試解一次；明文只在 runner 暫存目錄，結束即刪。
3. **儲存**：私有 R2 bucket `vendorlife-backup` 的 `daily/`，用 runner 內建的 AWS CLI 存取（[`r2.sh`](../../scripts/backup/r2.sh)）。Ubuntu 套件庫的 rclone 1.60 上傳後用 `HEAD ?versionId=` 讀回資訊，R2 回 501，會把成功的上傳當成失敗（2026-12-02 實測），所以不用它。dump 之前先試讀、試寫，權杖設錯時 30 秒內就失敗。舊檔由 workflow 自己清：依檔名上的時間刪除超過 35 天的，但**最新 7 份無論多舊都保留**（排程停過再恢復時不會只剩一份）；不認得的檔名一律不碰（[`prune-plan.sh`](../../scripts/backup/prune-plan.sh)）。創辦人不必在手機上設 lifecycle 規則。
4. **還原演練自動化**（[`restore-drill.sh`](../../scripts/backup/restore-drill.sh)）：在 runner 上用 Supabase CLI 啟動暫時資料庫 → 只套用備份當時已套用的 migration → 清空 `public`、`private`（migration 會寫入少量設定）→ 以 `session_replication_role = replica` 匯入 → 逐表核對列數。
   - 這也是真的出事時的做法：**結構以 repo 的 migration 為準，資料用備份補回**。
   - 演練只核對 `public`、`private`：`auth`、`storage` 的表由 Supabase 服務建立，演練環境的欄位版本可能和正式環境不同。
5. **workflow 三種模式**：`backup`（每日）、`rehearsal`（手動；完整演練但不上傳、不需要 R2，改腳本或升級 CLI 後先跑）、`restore-drill`（每季自動＋手動；從 R2 下載最新一份演練）。Secrets 沒設定時安靜跳過；設錯（空白、密碼太短、R2 金鑰錯、找不到 bucket）時紅燈並寫明下一步。

## 放棄的方案

| 方案 | 為什麼不用 |
|---|---|
| 維持 age 公鑰（私鑰在電腦上） | 創辦人沒有電腦：產生不了、還原不了 |
| 請 Claude 在雲端容器產生私鑰再交給創辦人 | 私鑰會留在對話紀錄與容器；違反既有規則 |
| 做一個在 iPhone 瀏覽器裡產生 age 金鑰的網頁 | 要另外維護、審查一個金鑰產生頁；還原時仍要有地方能用私鑰解密 |
| age 的密碼模式 | age 刻意不支援非互動輸入密碼，無法在 CI 使用 |
| 存到私有 GitHub repo（不用 R2） | 不符合 GitHub 的使用範圍、要再多一把會過期的權杖 |

## 代價與風險

- **GitHub 也能解開備份**（密碼在 GitHub Secrets）。可接受：GitHub Secrets 本來就有資料庫密碼，能直接讀正式資料；備份密碼沒有讓能接觸 GitHub Secrets 的人多拿到什麼。R2 bucket 外洩時，沒有密碼仍打不開。
- 兩份密碼（「密碼」App、GitHub）都遺失＝所有備份都打不開。DEVELOPMENT.md §9.3 要求創辦人確認「密碼」App 裡有存。
- 演練不驗證 `auth`、`storage` 的資料；P1 只有工作人員帳號，影響小。開始有大量使用者帳號時要補（見下）。
- dump 時 PostgreSQL 會警告 `venues`、`goods_categories` 有循環外鍵：正常，還原以 replica 模式匯入，已實測。

## 驗證（2026-12-02）

- 離線自我測試 [`backup-scripts.test.sh`](../../scripts/backup/backup-scripts.test.sh) 80 項（CI 每次跑），刻意改壞 5 處都會失敗。
- 本機真資料庫完整演練：28 張表 886 列逐表一致；竄改紀錄、密碼錯都正確報錯。
- GitHub 上 `rehearsal` 對正式資料庫：備份 63 張表 888 列（PostgreSQL 17.12，加密後 432 KB），還原 `public`、`private` 28 張表 886 列逐表一致（另外 2 列在 `storage`，不在演練範圍）。
- 正式 `backup`：加密檔 442,150 位元組上傳 R2 `daily/`，上傳後確認存在且大小一致；`restore-drill`：從 R2 下載、用創辦人設定的 `BACKUP_PASSPHRASE` 解密，還原 28 張表 886 列逐表一致；兩次執行都沒有 artifact。
- 「刪除 35 天前舊檔」只在離線測試驗證過（R2 上目前只有 1 份），第一次真的刪除會在 35 天後；屆時看一次 `backup` 的清理摘要。
- 2026-12-04：隱私權政策草稿（`public/privacy/index.html`）揭露每日加密備份、存放在 Cloudflare R2、每份 35 天、備份中斷時多留最近 7 份；jest `privacyPolicy.test.ts` 讀 `prune-plan.sh` 的預設值與 `r2.sh` 的呼叫方式比對。**改保存天數或份數時，政策要一起改**（不然測試失敗）。
- 2026-12-04：`db-backup.yml` 加第二個 job「使用統計例行清理」（`scripts/ops/analytics-maintenance.sh`）：只在 `backup` 模式、排在備份 job 之後（萬一清錯，有一份清理前的備份）；**備份失敗或 R2 沒設定也照跑**，只需要 `SUPABASE_DB_URL`、`SUPABASE_DB_PASSWORD`。`MODE` 改成 workflow 層級的 `env`，兩個 job 共用同一個判斷。為什麼放這裡見 [ADR-0008](./0008-analytics.md) 文末「2026-12-04 每日清理」。

## 補充：GitHub 排程會晚、會被略過，備份一天排 3 次（2026-12-04）

**問題**：GitHub 官方文件寫明排程「負載高時會延遲（整點最嚴重），負載夠高時排隊中的工作可能被丟掉」（[Events that trigger workflows：schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)）。2026-12-04 查紀錄：排定台灣時間 03:17 的備份實際在 12/2 23:37（晚了約 20 小時）、12/4 04:10 才跑，**台灣日期 12/3 整天沒有備份**；保活也晚了 7～10 小時。這些執行全是綠燈，每週看「最近一次備份成功」看不出漏了哪天。

**決策**
- `db-backup.yml` 一天排 3 次：03:17（原本的）、09:47、15:47（台灣時間；避開整點，也避開保活的 11:43、23:43）。
- 排程執行時先看 R2：今天（台灣日期）已經有備份就跳過備份，只做使用統計清理（清理本來就是刪到沒事可做為止，多跑幾次沒關係）。所以排程每天最多一份，35 天的保存規則與隱私權政策的「每天備份一次」不用改。手動執行一律照做（例如改資料庫之前想多留一份）。
- 讀不到 R2 時這一步失敗（紅燈），不會當成「今天還沒備份」。
- 每次 `backup` 執行的摘要多一段「最近的備份」：最近 7 天（台灣日期）都有＝「✓ 最近 7 天（台灣日期）每天都有備份」；有漏＝黃燈列出日期（不算失敗）。每週的檢查改看這一行。
- 「今天」「哪一天」都用檔名上的 UTC 時間換成台灣日期（[`backup-days.sh`](../../scripts/backup/backup-days.sh)，不看 R2 的修改時間）；檔名時間晚於現在的不算（免得一個怪檔讓之後每天的補跑都以為今天備份過了），第一份備份之前的日子不算漏。
- 每季的還原演練沒有補跑：那個月 2 日沒看到執行紀錄，就請 Claude 手動跑一次 `restore-drill`。
- 代價：03:17 那次失敗（例如資料庫連不上）時，補跑會再試，暫時性的失敗當天就補回來；但設定壞掉（例如密碼改了沒更新 Secret）時一天最多 3 個紅燈、3 封 GitHub 失敗通知（原本 1 個）。

**放棄的方案**
- 一天備份 3 次、不跳過：R2 一天 3 份，35 天清理要改成依份數算，隱私權政策的「每天一次」也要改。
- 保活 workflow 用 GitHub API 查備份有沒有跑、沒跑就觸發：保活本身也是排程、一樣會被略過；還要多開 `actions: write` 權限。

**驗證**：離線測試 [`backup-scripts.test.sh`](../../scripts/backup/backup-scripts.test.sh) 從 98 項增加到 121 項（`backup-days.sh` 11 項，含 2026-12-04 查到的真實紀錄、台灣午夜前後一秒、比現在晚的怪檔；`r2.sh today`／`coverage` 12 項，含讀不到 R2 時擋下）；故意改壞 12 處全抓到。順便修正測試寫法：`check … [ "$code" -eq 0 ] && 另一個條件` 的第二個條件原本不計分（舊的 1 處、這次新寫的 8 處），改成 `code_is`。actionlint 1.7.12、shellcheck 0.11 通過。

**GitHub 上實測（2026-12-05）**：推送後第一個排程是台灣時間 09:47 補跑那一個（準時開始）。台灣日期 12/5 已經有前一晚 00:32 手動執行的 1 份備份，所以它跳過資料庫連線、產生備份、上傳三步，使用統計清理照跑，兩個 job 都是綠燈。摘要「最近的備份」寫「最近 4 天（台灣日期）有 1 天沒有備份：2026-12-03」，並出現黃燈「有 1 天沒有備份」，和離線測試用同一份紀錄算出來的一樣（12/2 才開始備份，所以只算 4 天）。同一天 03:17 那一個排程（推送前排的）到 09:49 都沒有出現。

## 何時重新檢討

- 開始有一般使用者帳號（P1b Sign in with Apple）：演練要涵蓋 `auth`（例如還原到 Supabase 分支或專用的演練專案）。
- 開始有 Storage 照片：照片另外同步到 R2（ADR-0002 §7 的待建置項目）。
- 創辦人有了可信任的電腦，或 GitHub 推出更好的金鑰保管方式：可考慮改回公鑰加密（CI 只能加密、不能解密）。
