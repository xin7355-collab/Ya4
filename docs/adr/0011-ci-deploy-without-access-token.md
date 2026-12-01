# ADR-0011：CI 部署資料庫不用 Supabase 存取權杖，改用 Session pooler 連線字串＋資料庫密碼

- 狀態：已採用
- 日期：2026-12-01
- 相關：[`.github/workflows/supabase-deploy.yml`](../../.github/workflows/supabase-deploy.yml)、[`.github/workflows/db-backup.yml`](../../.github/workflows/db-backup.yml)、[`scripts/supabase/`](../../scripts/supabase/)、[supabase/README.md](../../supabase/README.md) §2、[ADR-0002](./0002-backend-supabase.md)

## 背景

2026-12-01 第一次把 schema 部署到正式 Supabase，用 GitHub Actions 跑 `supabase link` → `db push --remote`（Supabase 官方 GitHub Actions 範例的做法），連續踩到三件事：

1. **GitHub runner 只有 IPv4**，新專案的直連位址 `db.<代碼>.supabase.co` 只有 IPv6，一定要走共用連線池（Supavisor）的 Session 模式。CLI 3.4.0 用 `--remote=<代碼>` 時不會自動改走連線池，報「IPv6 is not supported」。
2. **存取權杖可以限定專案（2026-10 正式推出）**。創辦人的權杖只授權給第一個（孟買）專案，換到新專案後一律回 `403 Your account does not have the necessary privileges`，訊息裡沒有任何「專案不在範圍內」的字眼，很難自己看出原因。
3. 就算權杖範圍對了，`link` 需要的權限（CLI 3.4.0 `--help` 的 PERMISSIONS 段落）是 `project_admin_read`，要拿連線池位址還要 `database_pooling_config_read`，可能還要 `projects_read`；官方文件另外建議開 API keys／API key secrets 的讀取權。創辦人要在手機上從一長串權限裡勾對三、四項，而且權杖會過期。

另一方面，CLI 的文件寫明：用資料庫密碼連線的指令（`db push`、`migration list`、`db dump`）**不受權杖權限限制**。資料庫密碼本來就非放進 CI 不可（跑 migration 一定要）。

## 決策

1. **CI 只放資料庫連線需要的東西**：`SUPABASE_DB_URL`（Dashboard → Connect → Session pooler 的連線字串）＋`SUPABASE_DB_PASSWORD`。`SUPABASE_PROJECT_REF` 選填，有設就核對連線字串是不是同一個專案（防止部署到舊專案）。**部署與備份都不放 Supabase 存取權杖。**
2. 連線字串由 [`scripts/supabase/pooler-db-url.sh`](../../scripts/supabase/pooler-db-url.sh) 統一整理，部署與備份共用：
   - 字串裡的 `[YOUR-PASSWORD]` 或舊密碼一律換成 `SUPABASE_DB_PASSWORD`（百分比編碼），創辦人貼上前不必在手機上改字串；換密碼只要改一個 Secret。
   - Transaction pooler（6543）自動改成同一台主機的 Session 模式（5432）；直連位址、非 Supabase 連線池、帳號不是 `postgres.<代碼>` 都直接擋下，訊息寫明去哪裡重新複製。
   - 查詢參數一律丟掉（避免 `sslmode=disable`）；部署時 `PGSSLMODE=require`，連線池萬一不支援 TLS 就失敗，不送出密碼。
   - 編碼後的密碼和 Secret 原文不同，GitHub 不會自動遮蔽，先用 `::add-mask::` 登記；畫面只印連線池主機與機房（例：「東京」），用來確認區域。
3. CLI 指令經 [`scripts/supabase/db-cli.sh`](../../scripts/supabase/db-cli.sh) 執行：用 `--remote=<連線字串>`（3.4.0 起 `--db-url` 已標示淘汰），失敗時把密碼錯（28P01）、連線池找不到專案、遠端多了 migration、連不上等常見錯誤翻成「下一步做什麼」。
4. 部署（含試跑）最後跑唯讀健康檢查 [`verify-remote.sh`](../../scripts/supabase/verify-remote.sh)：種子資料數量、沒有示意資料、RLS、`private` schema，以及 `db advisors` 的安全檢查。CLI 用資料庫連線直接以 SQL 檢查，同樣不需要存取權杖。
5. 腳本都有離線自我測試（[`deploy-scripts.test.sh`](../../scripts/supabase/deploy-scripts.test.sh)），CI 的 app job 每次都跑。

## 放棄的方案

| 方案 | 為什麼不用 |
|---|---|
| `supabase link`＋限定專案的存取權杖（官方範例） | 要在手機上勾對多項權限、會過期；CI 多一把能讀專案設定（官方建議還要能讀 API 金鑰）的鑰匙，但部署資料庫根本用不到 |
| 舊式（Legacy）全權權杖 | 權限等於整個帳號，外洩可刪專案；違反最小權限 |
| 依命名規則猜連線池主機（`aws-0/1-<區域>.pooler.supabase.com`）逐一試連 | 命名規則沒有公開保證，猜錯時錯誤訊息更難懂 |
| 付費 IPv4 add-on 後用直連位址 | 要付費；P1 免費方案不需要 |

## 代價

- 創辦人要多複製一次連線字串（一次性）。
- 若 Supabase 改了連線池主機的格式（不再以 `pooler.supabase.com` 結尾），腳本會擋下並報錯，需要更新腳本的檢查，不會默默連錯地方。

## 何時重新檢討

- 要從 CI 部署 Edge Functions 或設定 `supabase secrets` 時（這些一定要權杖）：屆時另建**只限該專案、只開 Edge Functions／Secrets 權限**的權杖，不要沿用到資料庫部署。
- Supabase 推出 GitHub OIDC 之類免存放金鑰的部署方式時。
- 改用付費方案並買 IPv4 add-on 時。
