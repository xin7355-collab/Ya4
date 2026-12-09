# 攤販人生 Vendor Life Taiwan — 資料庫（Supabase）

本目錄是 P1 的資料庫契約實作：Postgres + PostGIS（Supabase）。App 只透過 **RLS 保護的表／視圖** 與 **RPC** 存取資料。

- `public` schema：App 可見的表、視圖、RPC（每張表都開 RLS）。
- `private` schema：角色（`user_roles`）、稽核（`audit_log`）、匯入 staging（`import_batches`/`import_rows`）、
  行政區邊界（`admin_area_boundaries`）、系統設定（`app_settings`）與內部函式。**不經 PostgREST 暴露**，
  anon/authenticated 沒有任何權限；只能經 `SECURITY DEFINER` RPC 或 SQL（Dashboard SQL Editor / psql）存取。
- **所有工作人員**（admin 與 moderator）都必須完成 **MFA（TOTP）**：`public.is_admin()` = 有 admin 角色 **且** JWT
  `aal = 'aal2'`；`has_role('moderator')` 同樣要求 aal2。aal1 的審核員沒有任何審核權限。
- 讀取權限是**欄位層級**授權：內部欄位（`created_by`、`deleted_reason`、`data_sources.note`、審核員/處理人、
  照片上傳者與雜湊…）不開放給 anon / authenticated。App 一律明列欄位，`select=*` 會被拒（見 §7）。

```
supabase/
├── migrations/                       # 依檔名順序套用；合併進主線後「不得修改」，只能新增
│   ├── 20261130000001_extensions_helpers.sql   擴充套件、private schema、taipei_today、normalize_zh、gen_short_id、
│   │                                           is_valid_recurrence、共用 trigger
│   ├── 20261130000002_roles_audit.sql          profiles、private.user_roles、private.app_settings、is_admin（需 aal2）/
│   │                                           has_role/my_roles、private.audit_log
│   ├── 20261130000003_admin_areas.sql          counties、districts（輕量欄位）、private.admin_area_boundaries、
│   │                                           private.point_in_taiwan
│   ├── 20261130000004_sources_taxonomy.sql     data_sources（may_redistribute / may_rehost_media）、freshness_policies、
│   │                                           goods_categories
│   ├── 20261130000005_venues.sql               venues（legal_basis、行政區自動判定）、venue_sessions、venue_closures、venue_goods
│   ├── 20261130000006_fees_recruitments.sql    stall_fee_plans（EXCLUDE 不重疊）、stall_fee_components、
│   │                                           recruitments（deadline_at / result_announce_at）、recruitment_effective_status
│   ├── 20261130000007_user_content.sql         favorites、submissions（強制欄位/16 KB/臺灣範圍/目標須公開/限流/
│   │                                           每人與全站待審上限/去重/審核欄位 trigger/稽核）、content_reports（限流/稽核）、
│   │                                           county_interest（安全天花板）
│   ├── 20261130000008_photos_storage.sql       photos（人物同意、路徑格式、限流）、Storage buckets 與 storage.objects 政策
│   │                                           （公開讀取需對應公開照片列、待審檔案上限）
│   ├── 20261130000009_import_staging.sql       private.import_batches、private.import_rows
│   ├── 20261130000010_views_query_rpcs.sql     v_venue_cards、v_district_venue_counts、v_stall_fee_plan_summary、
│   │                                           v_county_venue_counts、v_district_venue_totals、
│   │                                           search_places、venues_in_bbox、venues_nearby、find_venues（輸入上限）、
│   │                                           venue_daily_fee_range、healthcheck
│   ├── 20261130000011_admin_rpcs.sql           approve/reject_submission、admin_upsert_venue、admin_set_venue_location、
│   │                                           admin_create_import_batch、admin_import_rows、admin_apply_import_batch、
│   │                                           admin_get_import_batch、admin_resolve_import_row、admin_audit_log、
│   │                                           delete_my_account
│   ├── 20261130000012_grants.sql               明確授權（最小權限、事實表欄位層級 SELECT；private 全部收回）
│   ├── 20261201000001_normalize_zh_zero_width.sql   normalize_zh 去零寬字元（BOM）、重算 venues 搜尋欄
│   ├── 20261201000002_fee_estimate_rule.sql    攤位費每營業日估算的保守規則（ADR-0010）
│   ├── 20261201000003_analytics.sql            匿名使用統計：private.analytics_*、track_events、admin_analytics_*（ADR-0008）
│   ├── 20261203000001_admin_dashboard_create_venue.sql   admin_dashboard_stats、admin_create_venue、
│   │                                           private.create_staff_source（ADR-0014）
│   ├── 20261203000002_admin_venue_list_add_session.sql   admin_list_venues、admin_add_session
│   ├── 20261203000003_fee_plan_power_water_restrictions.sql   stall_fee_plans 有電／有水／限制、
│   │                                           private.import_allowed_keys（匯入可用鍵）
│   ├── 20261203000004_admin_add_fee_plan.sql   admin_add_fee_plan（App「新增攤位費」）
│   ├── 20261203000005_admin_recruitments.sql   admin_add_recruitment、admin_update_recruitment
│   │                                           （App「新增招商資訊」「更新這筆」，更新帶版本號）
│   ├── 20261203000006_admin_confirm_fact.sql   admin_confirm_fact（App「仍正確」：內容不動，只換來源、可信度、確認時間）
│   ├── 20261203000007_admin_replace_fee_plan.sql admin_replace_fee_plan（App「修改這個方案」：改價關舊期間＋新增、
│   │                                           更正軟刪除舊方案＋沿用期間）；攤費檢查抽成 private.normalize_fee_plan 共用
│   ├── 20261203000008_admin_stale_facts.sql    admin_stale_facts（App「待更新清單」）；首頁待更新數改數同一份
│   │                                           （private.stale_facts：時段、攤費 30 天，招商 14 天，已截止的只看最近一筆）
│   └── 20261203000009_admin_replace_session.sql admin_replace_session（App「修改／結束這個時段」：從某天起改關舊期間＋新增、
│                                               更正軟刪除＋沿用期間、結束只關期間）；時段檢查抽成 private.normalize_session 共用
├── seed/
│   ├── 01_admin_areas.sql            縣市 22／鄉鎮市區 368＋簡化邊界（邊界寫入 private.admin_area_boundaries；
│   │                                 由 scripts/map/build-map-assets.mjs 產生，勿手改）
│   ├── 02_reference_data.sql         商品分類、時效政策、離島分組、縣市舊名、投稿白名單（正式環境也要載入）
│   └── 03_demo_taichung.sql          臺中市【示意】資料（⚠ 絕對不要載入正式環境）
└── tests/
    ├── 00_supabase_stubs.sql         本機模擬 Supabase 的 anon/authenticated/auth/storage（勿在 Supabase 執行）
    ├── 10_helpers_schema.sql         vltest 輔助函式（必須最先執行）＋ schema/權限/列舉檢查
    ├── 15_private_schema.sql         private 隔離、邊界、healthcheck、設定、county_interest
    ├── 20 … 40, 50, 60 … 80          查詢 RPC（含輸入上限）、trigger、RLS/Storage、投稿、攤位費、匯入、刪帳號
    ├── 42_column_privacy.sql         欄位層級隱私（內部欄位不可讀、App 欄位清單可讀、profiles、計數視圖）
    ├── 45_admin_mfa.sql              工作人員 MFA（admin 與 moderator 都要 aal2）
    ├── 46_admin_write_guard.sql      管理寫入守門與稽核（目錄驅動：所有管理 RPC／直接寫表被拒、每次寫入都有只記變更的稽核）
    ├── 55_abuse_limits.sql           檢舉/照片/Storage 限流與大小上限
    ├── 61_fee_plan_power_water.sql   攤位費有電／有水／限制（權限、長度與空白、改價、匯入、不開放投稿）
    ├── 81_admin_stale_facts.sql      待更新清單（權限、參數、範圍、各類的線與邊界、已截止招商、排序、分頁、首頁數量一致）
    ├── 82_admin_replace_fee_plan.sql 修改攤位費（權限、參數、生效日、找不到、已結束、版本號、重疊、改價、更正）
    ├── 83_admin_confirm_fact.sql     仍正確（權限、參數、找不到、已結束、版本號、內容不動、可信度）
    ├── 84_admin_recruitments.sql     新增與更新招商（權限、欄位規則、台灣時間、重複、版本號、原地更新）
    ├── 85 … 89                       工作人員帳號、新增攤位費、管理首頁＋新增場地、場地清單＋新增營業時段
    ├── 90_find_venues.sql            find_venues 各篩選與輸入上限
    ├── 91_admin_replace_session.sql  修改／結束營業時段（權限、參數、日期邊界、內容沒改、重複、從某天起改、更正、結束）
    └── 95_analytics.sql              匿名使用統計（權限、整批上限、限流、北極星）
```

---

## 1. 建立 Supabase 專案

1. 到 Supabase Dashboard 建立新專案：
   - **Region：Northeast Asia (Tokyo) `ap-northeast-1`**（離台灣最近）。
   - 資料庫密碼用密碼管理器產生並保存；**不要**寫進 repo、Slack、截圖。
2. 專案建好後到 **Project Settings → API（或 API Keys）** 取得：
   - Project URL → `.env` 的 `EXPO_PUBLIC_SUPABASE_URL`
   - anon key（新版稱 publishable key）→ `.env` 的 `EXPO_PUBLIC_SUPABASE_ANON_KEY`
   - ⚠ **service_role key（新版稱 secret key）永遠不能放進 App、`.env`、repo**。它會繞過 RLS。
3. Authentication 設定（ADR-0003 / ADR-0004）：P1 只有工作人員登入，方式是 **Email＋密碼＋TOTP 兩步驟驗證（aal2）**，
   **不使用 magic link / Email OTP 作為管理員登入**（內建寄信有限制，且 ADR 決定以密碼＋TOTP 取得 aal2）。
   一般使用者帳號（Sign in with Apple）於 P1b 再開。
4. **Authentication → Multi-Factor（MFA）**：確認 **TOTP（App Authenticator）** 為啟用狀態（admin 與 moderator 都必須用；
   Supabase 免費方案是否預設啟用、選單名稱 待確認）。
5. **Project Settings → Data API（API）→ Exposed schemas**：只留 `public`（與 Supabase 預設的 `graphql_public`），
   **不可加入 `private`**（選單位置 待確認）。

> anon/publishable key 設計上就是公開的，資料安全完全靠 RLS。本專案每張 public 表都開了 RLS，且測試會檢查。

## 2. 套用 migration（Supabase CLI）

**推薦（只用手機）：GitHub Actions「Supabase Deploy」**（`.github/workflows/supabase-deploy.yml`；為什麼不用存取權杖見 [ADR-0011](../docs/adr/0011-ci-deploy-without-access-token.md)）
1. 在 GitHub Secrets 設好：
   - `SUPABASE_DB_URL`：打開 <https://supabase.com/dashboard/project/_?showConnect=true&method=session>（或專案頁上方的 **Connect**）→ 選 **Session pooler** → 複製整串。字串裡的 `[YOUR-PASSWORD]` 不用改。
   - `SUPABASE_DB_PASSWORD`：資料庫密碼。
   - `SUPABASE_PROJECT_REF`（選填）：有設就核對連線字串是不是同一個專案，避免部署到舊專案。
2. Actions → Supabase Deploy → Run workflow，先選 `dry-run`（只列出會做什麼，並印出連線池機房），確認後再選 `apply`。
3. 一次完成：15 支 migration＋種子 01（行政區）、02（參考資料）。
4. 兩種模式最後都會跑**健康檢查（唯讀）**（[`verify-remote.sh`](../scripts/supabase/verify-remote.sh)）：縣市 22、鄉鎮市區 368（臺中 29）、參考資料有載入、沒有示意資料、public 表全開 RLS、anon／authenticated 讀不到 `private`、工作人員人數與幾位完成兩步驟驗證（只印人數；沒完成或讀不到只亮黃燈，[`verify-remote-staff.sql`](../scripts/supabase/verify-remote-staff.sql)），加上 Supabase 安全檢查（與 Dashboard 的 Security Advisor 同一套規則）。平常想確認正式資料庫狀態，跑一次 `dry-run` 就好。
5. **寫入資料**（開放資料，由 Claude 做；[ADR-0017](../docs/adr/0017-direct-data-writes.md)）：選 `data-dry-run` 看數字（寫一次再整個退回），對了再選 `data-apply`。寫入的是 `supabase/data/` 的寫入包，同一包只寫一次；不會套用 migration。

**有電腦時（Supabase CLI 3.4.0，已在本機 PostGIS 演練通過）**
```bash
export SUPABASE_DB_URL='<Connect → Session pooler 複製的字串>' SUPABASE_DB_PASSWORD='<資料庫密碼>'   # 只放環境變數
bash scripts/supabase/pooler-db-url.sh /tmp/vl-db-url      # 檢查並整理連線字串（印出機房），結果權限 600
export PATH="$PWD/node_modules/.bin:$PATH" PGSSLMODE=require  # 或先裝好 supabase CLI 3.4.0
bash scripts/supabase/db-cli.sh /tmp/vl-db-url db push --include-seed --dry-run   # 先看會做什麼
bash scripts/supabase/db-cli.sh /tmp/vl-db-url db push --include-seed --yes       # 正式套用
bash scripts/supabase/db-cli.sh /tmp/vl-db-url migration list                     # 確認 Local 與 Remote 一致
rm /tmp/vl-db-url                                                                 # 裡面有密碼，用完就刪
```

- `--include-seed` 只會執行 `supabase/config.toml` 列出的 01、02。示意資料 03 **不在清單內**，而且本身需要 `app.allow_demo_seed=on` 才能載入，正式環境不會被灌入示意資料。修改 `config.toml` 的種子清單時，絕不可加入 03。
- migration 一經合併進主線就**不得修改**；要改 schema 一律新增 `YYYYMMDDHHMMSS_<描述>.sql`。
- ⚠ 新增表或函式時，必須在同一個新 migration 內：
  1. `alter table ... enable row level security;` 並建立政策；
  2. 比照 `20261130000012_grants.sql` 明確 `revoke` / `grant`（Supabase 預設會把新表的 ALL 權限給 anon/authenticated，`012` 只對當時已存在的物件生效）；
     有內部欄位（建立者、審核者、內部備註…）的表一律用**欄位層級** `grant select (欄位…)`，不給整表 SELECT；
     在既有表新增欄位時，該欄位預設不可讀，要公開必須明確 `grant select (新欄位)`，並更新 `tests/42_column_privacy.sql`；
  3. 管理類 RPC 要 `revoke execute ... from public, anon`；
  4. 內部表/函式放 `private` schema，並 `revoke all ... from public, anon, authenticated`（`tests/15_private_schema.sql` 會逐一檢查）；
     `SECURITY DEFINER` 函式一律 `set search_path = ''` 並完整限定名稱；
  5. 在 `supabase/tests/` 加測試。

## 3. 載入種子資料（順序：01 → 02；03 只限本機/開發，且必須明確開旗標）

正常情況下 §2 的部署已經載入 01、02，不需要這一節；只有要手動補載時才用。連線字串在 Dashboard 的 **Connect**（建議用 Session pooler 或 Direct connection 的 URI）。以 psql 載入最穩：

```bash
export SUPABASE_DB_URL='postgresql://postgres.<ref>:<密碼>@<host>:5432/postgres'   # 只放在自己電腦的環境變數
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/seed/01_admin_areas.sql     # 約 0.9 MB，縣市 22、鄉鎮市區 368
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/seed/02_reference_data.sql
# 驗證
psql "$SUPABASE_DB_URL" -c "select (select count(*) from counties) c, (select count(*) from districts) d,
                                  (select count(*) from districts where county_code = '66000') taichung;"
# 應為 22 / 368 / 29
```

- 兩個檔都可重複執行（`on conflict do update` / 冪等 update）。
- 01 會寫入 `public.counties`、`public.districts`（名稱、代碼、代表點）與 `private.admin_area_boundaries`（簡化邊界，
  不經 API 暴露），最後以 `ST_PointOnSurface(邊界)` 更新代表點（保證落在自己的區界內）。
- **沒有 psql、只能用 Dashboard SQL Editor 時**：01 檔太大（約 0.9 MB），請分段貼上。檔案內依序是
  1 段 `insert into public.counties …`、4 段 `insert into public.districts …`、16 段
  `insert into private.admin_area_boundaries …`（每段以 `on conflict … ;` 結尾），最後 2 行 `update … centroid …`；
  **照順序逐段貼上**（略過開頭的 `begin;` 與結尾的 `commit;`）。SQL Editor 單次可執行的大小上限待確認，
  若某段仍太大就再切小（以 `),` 結尾的列為界，最後一列改成 `)` 並補上 `on conflict` 子句）。
- 驗證邊界：`select level, count(*) from private.admin_area_boundaries group by level;` 應為 county 22 / district 368。
- `03_demo_taichung.sql` **永遠不要載入正式環境**。防呆是「明確的開發旗標」，不是資料長相（全新正式庫還沒有場地，
  只看資料擋不住）：沒有 `app.allow_demo_seed = on` 時直接報錯中止；另外若已有非示意場地也會中止。
  - 本機/開發資料庫要載入時（只在這一個檔案加旗標）：
    ```bash
    PGOPTIONS="-c app.allow_demo_seed=on" psql "$DEV_DB_URL" -v ON_ERROR_STOP=1 -f supabase/seed/03_demo_taichung.sql
    ```
  - `scripts/db/test-local.sh` 只在載入 `03_demo*` 時加這個旗標，並先確認「沒有旗標時會被拒絕」（防呆失效會讓測試失敗）。
  - 本機/開發環境若載入過，上線前清除：
    ```sql
    delete from public.venues where is_demo;                                         -- 子表 on delete cascade
    delete from public.data_sources where id = 'de000000-0000-4000-a000-000000000001';
    ```

## 4. 建立第一位管理員（角色 + MFA）

角色只看 `private.user_roles`（**絕不**讀 user_metadata 判斷權限）。這張表在 `private` schema，API 完全碰不到，只能用 SQL：

1. **第一位管理員**：不用 SQL Editor。關閉公開註冊 → Dashboard → Authentication → Add user（勾 Auto Confirm）→
   GitHub Actions「Supabase Deploy」選 `mode = grant-first-admin`（[DEVELOPMENT.md §9.2](../docs/DEVELOPMENT.md)）。
   只在「公開註冊已關閉、剛好一個 Email 已驗證的帳號、還沒有管理員」時寫入，`granted_by` 為空並寫一筆 `audit_log`
   （[`scripts/supabase/grant-first-admin.sql`](../scripts/supabase/grant-first-admin.sql)，測試 85）。
2. **之後的工作人員**（P1b 審核員）：先讓對方的帳號存在（Dashboard → Add user），再以 postgres 身分執行：
   ```sql
   -- 審核員（可核准/駁回投稿、處理檢舉，不能直接改事實表；也必須註冊 TOTP，aal2 才有權限）
   insert into private.user_roles (user_id, role, granted_by)
   select u.id, 'moderator', (select id from auth.users where email = 'founder@example.com')
   from auth.users u where u.email = 'moderator@example.com'
   on conflict do nothing;

   -- 檢查目前所有角色
   select u.email, r.role, r.granted_at from private.user_roles r join auth.users u on u.id = r.user_id;
   ```
3. **啟用 TOTP MFA**（admin 與 moderator 都必須）：`public.is_admin()`、`public.has_role('moderator')` 只有在 JWT 的
   `aal = 'aal2'` 時才成立；未完成 MFA 的 admin 不是 admin，也**不會**因 admin 身分取得 moderator 權限；
   aal1 的審核員看不到投稿佇列與草稿、不能核准/駁回（單一被釣到的密碼不夠用）。
   - 在 App 的管理區（P1b）以 supabase-js：`supabase.auth.mfa.enroll({ factorType: 'totp' })` 取得 QR code →
     用 Google Authenticator / 1Password 等掃描 → `supabase.auth.mfa.challengeAndVerify({ factorId, code })`；
     之後每次登入以 `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` 判斷是否需要再輸入 6 位數驗證碼。
   - Dashboard 無法替使用者註冊 TOTP；只能在 App（或任何使用 supabase-js 的頁面）完成。Dashboard 的
     Authentication → Users 可看到/移除使用者的 MFA factor（遺失手機時用；位置 待確認）。
4. App 以 RPC `public.my_roles()` 判斷要不要顯示管理區、要不要提示 MFA：
   `{"roles":["admin"],"aal":"aal1","admin_requires_mfa":true,"is_admin":false,"is_moderator":false}`；
   `admin_requires_mfa`（名稱沿用）＝工作人員（admin 與 moderator）是否需要 aal2。
   權限判斷一律以 `is_admin()` / `has_role('moderator')` 為準（`admin` 完成 MFA 時視為擁有所有角色）。
5. 系統設定在 `private.app_settings`（只能 SQL 修改）：
   ```sql
   select * from private.app_settings;
   -- admin_require_mfa        true（預設；適用 admin 與 moderator）
   -- submission_limits        {"per_hour":10,"per_day":30,"max_pending":500,"max_pending_per_user":5}
   -- county_interest_limits   {"per_county_per_10min":10000}（安全天花板，不是正常限流）
   -- report_limits            {"per_hour":10,"per_day":30}
   -- photo_limits             {"per_day":20,"max_pending_objects":50}
   ```
   - ⚠ `admin_require_mfa` 只在 App 尚未做好 MFA 畫面、且確實需要暫時以 aal1 操作時才改成 `false`（admin 與 moderator 同時放寬），
     用完立刻改回 `true`。
   - 在 SQL Editor 直接呼叫 admin RPC（例如批次匯入）時，可在同一個交易內模擬自己的 aal2 身分：
     ```sql
     begin;
     select set_config('request.jwt.claims',
       json_build_object('sub', (select id from auth.users where email = 'founder@example.com'),
                         'role', 'authenticated', 'aal', 'aal2')::text, true);
     select public.admin_apply_import_batch('<batch id>');
     commit;
     ```

## 5. 本機測試（`npm run db:test`）

需要 PostgreSQL 16 + PostGIS 3.4（CI 用 `postgis/postgis` 容器）。本開發環境已有一台：

```bash
# 若伺服器沒在跑：
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /var/tmp/vl-pg/data -o '-p 54329 -k /var/tmp/vl-pg' -l /var/tmp/vl-pg/log.txt start"
PGHOST=/var/tmp/vl-pg PGPORT=54329 PGUSER=postgres npm run db:test
```

`scripts/db/test-local.sh` 會：DROP 並重建 `vendor_life_test` → 載入 `tests/00_supabase_stubs.sql` → 依序套用 migrations → 依序載入 seed/*.sql（03 示意資料先驗證「沒有 `app.allow_demo_seed` 旗標會被拒絕」，再以 `PGOPTIONS="-c app.allow_demo_seed=on"` 載入）→ 依序執行 `tests/[1-9]*.sql`。全部約 5 秒。

測試寫法（見 `tests/10_helpers_schema.sql` 的 `vltest` 輔助函式）：

```sql
begin;
do $$ begin perform vltest.create_users(); end $$;          -- 建立 admin / moderator / user1 / user2
select vltest.set_claims(vltest.user1_id());                 -- 一般登入（aal1）；工作人員要用 vltest.set_claims(vltest.admin_id(), 'aal2')
set local role authenticated;                                 -- 之後的 SQL 以 user1 身分、受 RLS 限制
do $$
begin
  assert (select count(*) from public.favorites) = 0, '說明';
  perform vltest.expect_error($q$insert into public.venues ...$q$, '42501', '一般使用者不能寫 venues');
end
$$;
reset role;
rollback;                                                     -- 每個測試檔都 rollback，彼此不影響
```

匿名身分：`select set_config('request.jwt.claims', '', true); set local role anon;`

併發限流的鎖可用 `vltest.holds_advisory_lock('vl_submissions_global')` 之類檢查（`pg_locks`）。

## 6. 免費方案（Free plan）要注意的限制

> 數字以 Supabase 官網 Pricing 頁為準，下列標「待確認」者請上線前再核對一次。

| 項目 | 限制 | 本專案的影響與對策 |
|---|---|---|
| 資料庫大小 | 500 MB | 行政區（seed 01）實測約 1.8 MB（`private.admin_area_boundaries` 1.5 MB＋districts 256 kB＋counties 64 kB，含索引；PostGIS 本身的 spatial_ref_sys 等約十餘 MB 另計，本機載入全部 seed 約 21 MB）；P1 場地資料 < 1 MB。`private.audit_log` 會持續成長，定期查 `select pg_size_pretty(pg_database_size(current_database()));`，必要時把一年以上的稽核匯出後刪除。 |
| 檔案儲存（Storage） | 1 GB（待確認） | 照片單檔上限 2 MB；App 端上傳前壓縮到約 300 KB 寬 1600px 以內，可放 3,000 張以上。 |
| 流量（Egress） | 每月 5 GB（待確認） | 地圖 SVG 資產打包在 App 內，不走 Supabase；查詢 RPC 只回必要欄位；照片用縮圖。 |
| 閒置暫停 | 約 7 天沒有任何請求會自動暫停專案（待確認天數；是否以 API 請求計算 待確認） | **外部排程每天 2 次**呼叫 `healthcheck` RPC（Cloudflare Worker Cron Trigger；見下方「保活」與 ADR-0002 §8），或上線前升級 Pro。暫停後需到 Dashboard 手動恢復。 |
| 備份 | 免費方案沒有可自行下載的每日備份 / PITR（待確認） | 每日自動備份：`.github/workflows/db-backup.yml`（`supabase db dump`，CLI 固定 3.4.0 → 用 `BACKUP_PASSPHRASE` 加密 → runner 內建的 AWS CLI 上傳私有 Cloudflare R2 `vendorlife-backup`，舊檔 35 天清理、至少留 7 份；需在 GitHub 設定 6 個 secrets，缺少時自動跳過）。**絕不** commit dump 或用 upload-artifact。每季自動還原演練、逐表核對列數；手動 `rehearsal` 不需要 R2（[ADR-0012](../docs/adr/0012-backup-passphrase.md)、docs/DEVELOPMENT.md §9.3、§9.4）。 |
| 專案數 | 每個組織 2 個免費專案（待確認） | 建議：`vendor-life-dev`（可載入示意資料）＋ `vendor-life-prod`。 |
| Auth MAU | 50,000（待確認） | P1 足夠。 |

### 保活（keep-alive）

`public.healthcheck()`：SECURITY DEFINER、唯讀、anon 可呼叫，回傳 `{"now": 伺服器時間, "counties": 22}`。
依 ADR-0002 §8：**主要**由 Cloudflare Worker 的 Cron Trigger **每天呼叫 2 次**（免費、不會被自動停用）；
UptimeRobot 等監測服務兼作故障告警；GitHub Actions 排程只當備援（公開 repo 60 天沒活動會被自動停用）。

```bash
curl -sS -X POST "https://<專案 ref>.supabase.co/rest/v1/rpc/healthcheck" \
  -H "apikey: $SUPABASE_ANON_KEY" -H "Content-Type: application/json" -d '{}'
# → {"now":"2026-11-30T14:46:19.07+00:00","counties":22}
```

- 只用 anon（publishable）key；它本來就是公開的，但仍建議放在排程服務的 secret/變數裡，不要寫進 repo。
- 回應的 `counties` 不是 22 代表 seed 01 沒載入或資料庫異常。

## 7. 契約重點（App 端 Repository 必須遵守）

- **空間查詢只走 RPC**：`search_places`、`venues_in_bbox`、`venues_nearby`、`find_venues`（PostgREST 不能做空間過濾）。座標一律 WGS84 經緯度（lng, lat）。
- **「找攤位」主力查詢**：`find_venues(p_lng, p_lat, p_radius_km, p_weekday, p_session_types, p_max_daily_fee, p_goods, p_recruiting_only, p_county_code, p_district_code, p_include_unknown_legal, p_limit, p_offset)`：
  - 星期用 ISO 1–7（1 = 週一）。weekly 的 byday 含該日、daily 且 except_byday 不含該日才算；農曆/不定期不算。時段類型與星期必須落在同一個時段。
  - 費用上限比對「每營業日估算的 min」；無法估算者在有上限時排除；抽成以 `has_commission` 標示。
  - `p_goods` 用 goods_categories 代碼，選大類包含子類。`p_recruiting_only` 看招商「實際狀態」（已過 `deadline_at` 或報名期間結束的 open 視為 closed）。
  - 預設排除 `legal_basis = 'unknown'`（未查證）；有座標依距離排序，否則依名稱；`p_limit` 上限 50，分頁用 `p_offset`。
  - 參數錯誤回 `22023`（lng/lat 只給一個、半徑沒座標或 ≤ 0、星期不在 1–7、費用上限 < 0）。
- **合法依據** `legal_basis`：`public_market` 公有市場／`vendor_zone` 攤販集中區／`licensed_night_market` 合法夜市／`private_land` 私人場地／`private_market` 民有市場（20261209000001）／`event_permit` 活動臨時許可／`unknown` 未查證。`v_venue_cards`、`venues_in_bbox`、`venues_nearby`、`search_places`（場地列）、`find_venues` 都有輸出。投稿不能改它；**只有管理員**能設定：核准時 `approve_submission(id, '{"legal_basis":"…"}')`（審核員帶這個鍵會 42501），或 `admin_upsert_venue`。
- **卡片/詳細頁**讀 `v_venue_cards`；**區域頁分類磚計數**讀 `v_district_venue_counts`（只列 > 0 的 district × session_type）；**攤位費**讀 `v_stall_fee_plan_summary`。
- **總數**（App 不必再撈 `v_venue_cards` 自行加總）：`v_county_venue_counts(county_code, venue_count)`（22 列）、
  `v_district_venue_totals(district_code, county_code, venue_count)`（368 列）；只算 published 且未刪除，沒有場地的區域也有一列（0）。
- **欄位層級授權（App 必讀）**：事實表不給整表 SELECT，只開放公開欄位，所以 PostgREST 的 `select=*`、
  insert/update 的 `return=representation`（supabase-js `.insert().select()` 不帶欄位）都會被拒（401/403）。
  App 一律明列欄位；`tests/42_column_privacy.sql` 逐一驗證 `src/services/repositories/supabaseMappers.ts` 的欄位清單
  （含 `source:data_sources(...)`、`components:stall_fee_components(...)`、`category:goods_categories(...)` 嵌入）。
  | 表 | 不開放（anon / authenticated） | 刻意公開的說明欄位 |
  |---|---|---|
  | venues | `created_by`、`deleted_reason` | — |
  | venue_sessions / stall_fee_plans / recruitments | `created_by`、`deleted_reason` | `venue_sessions.note`、`stall_fee_plans.note`（給攤販看的說明） |
  | venue_closures | `created_by` | `note`（例：春節休市） |
  | stall_fee_components | — | `note` |
  | data_sources | `note`（內部備註）、`created_by` | — |
  | submissions（只有 authenticated） | `reviewer_id`、`dedupe_key` | 審核結果看 `status` / `review_note` / `reviewed_at` |
  | content_reports（只有 authenticated） | `handled_by` | 處理結果看 `status` / `handled_at` |
  | photos | `uploader_id`、`sha256`、`exif_stripped`、`bytes`、`created_at`；anon 另外不開放 `moderation_status`、人物同意欄位 | — |
  | profiles | anon 完全不可讀；authenticated 只有 `id`、`display_name`，且只讀得到自己（admin 全部） | — |
  - 這些內部欄位 admin 經 API 也讀不到：需要追查時用 `admin_audit_log()`（稽核含 actor 與投稿 id）或 SQL Editor。
  - 新增欄位預設不開放；要公開必須在新 migration 補 `grant select (欄位)`。
- **縣市不存在 venues**：由 `district_code` 推得，視圖提供 `county_code`。
- **樂觀鎖**：投稿 `update`/`close` 必須帶 `base_version`（= 讀到的 `version`）；版本不符時 `approve_submission` 回傳 `{"status":"conflict", "diff": …}`。
- **投稿保護**：伺服器強制 `submitter_id = auth.uid()`、`status = pending`、審核欄位清空；`patch` ≤ 16 KB；`evidence_url` 只收 `https://` 且 ≤ 2,048 字；patch 內的網址欄位（`website_url`、`social_url`、`apply_url`）只收 https（否則 22023）；座標必須在臺灣任一縣市界 1 公里內；目標（或子表所屬場地、子表新增的 `venue_id`）必須是**公開場地**——草稿、已刪除、不存在一律回同一個 `PT404`（不能拿投稿探測草稿是否存在）；每人每小時 10 筆、每 24 小時 30 筆、**每人待審最多 5 筆**；全站待審達 500 筆時暫停收件（緊急煞車）。所有限流都先取 advisory lock（同一使用者一把、全站一把）再計數，併發請求不能一起超過上限。上限可調（`private.app_settings.submission_limits`）。
- **審核規則**：`approve_submission` / `reject_submission` 需要 aal2 的審核員或 admin；**任何人都不能審核自己的投稿**（42501）；
  `p_overrides` 把可信度設成 `official_confirmed` / `staff_verified` 或設定 `legal_basis` **只限 admin**（42501）；
  目標（或所屬場地）已變成草稿/刪除時核准回 `PT409`（請改用駁回）。審核員直接改狀態只能標 `needs_info` / `superseded`，
  不能改自己的投稿。`reviewer_id` / `reviewed_at`、`handled_by` / `handled_at` 不開放 API 更新，由 trigger 依 `auth.uid()` / `now()` 寫入；
  投稿與檢舉的狀態變更都寫入稽核（只記 diff）。核准新增投稿建立的 `data_sources` 列不含投稿 id 或審核員（這些只在稽核紀錄）。
- **檢舉** `content_reports`：每人每小時 10 筆、每 24 小時 30 筆（`PT429`；`report_limits`）；`detail` ≤ 2,000 字。
- **縣市開放意願**：`county_interest`：anon 只能 `insert (county_code, client_hash)`，不能讀；同縣市同 `client_hash` 只能一筆：App 用一般 `insert`（不要 `.select()`、不要 `upsert`——兩者都需要 SELECT 權限，anon 刻意沒有），重複時回 `23505`（HTTP 409）視為「已登記過」。`client_hash` 為 16–128 字元 `[A-Za-z0-9+/=_-]`，不可含個資。
  - `client_hash` 由呼叫端自訂，任何人都能灌票：**計數只是不可信的參考訊號**，不得當成投票結果或對外宣稱。
  - 只有安全天花板：同縣市 10 分鐘 10,000 筆（`PT429`）——刻意設很高，避免攻擊者用假 hash 吃光額度擋掉真實使用者（DoS）；
    計數前取該縣市的 advisory lock。真正的來源限流（IP、captcha）要放在 API gateway / P1b Edge Function。
- **匯入只能走 RPC**（staging 在 private）：`admin_create_import_batch` → `admin_import_rows`（每次 ≤ 200 列，超過報錯）→ `admin_apply_import_batch`（每次 ≤ 200 列）→ `admin_get_import_batch`（統計與錯誤列）→ 必要時 `admin_resolve_import_row` 處理疑似重複後再套用。
- **稽核**：`admin_audit_log(p_table_name, p_row_id, p_submission_id, p_limit, p_before_id)`（admin）。
- **照片公開條件**：approved、rights ≠ unknown、場地公開，且（沒有可辨識人物，或 `person_consent` ≠ `none`）。
  photos-public 的 Storage 讀取政策用同一個條件（`public.photo_object_is_public(name)`）：下架、未同意、草稿/刪除場地的照片
  與孤兒檔都不能經 API 列出或讀取。
- **錯誤碼與 HTTP 狀態**（依 PostgREST v14 文件〈Errors〉的 SQLSTATE 對應表；`P0*` 與 `55*` 都會變成 **500**，
  所以用戶端錯誤一律用 `PTxyz` 自訂碼，xyz 就是 HTTP 狀態）：
  | SQLSTATE | HTTP | 用在 |
  |---|---|---|
  | `42501` | 未登入 401 / 已登入 403 | 權限不足（含工作人員未完成 MFA、審核自己的投稿、審核員設高可信度/legal_basis、讀不開放的欄位） |
  | `22023` | 400 | 參數錯誤（含 patch > 16 KB、座標不在臺灣、q > 100 字、陣列 > 50 個值、代碼格式、超過 200 列匯入） |
  | `PT404` | 404 | 找不到（投稿、場地、匯入批次/列、資料來源；投稿目標不存在或未公開） |
  | `PT409` | 409 | 版本衝突、狀態不允許此操作（已審核的投稿、已完成的批次、已處理的列、目標已變草稿/刪除） |
  | `PT429` | 429 | 限流（投稿、每人待審、全站待審、檢舉、照片、縣市意願天花板） |
  | `23505` | 409 | 重複（收藏、待審投稿、縣市意願、同一上傳者的重複照片） |
  | `23503` | 409 | 外鍵不存在 |
  | `23514` / `23P01` | 400 | CHECK 不符（含非 https 網址、Storage 路徑格式）／攤位費期間重疊 |
  舊碼 `P0002` / `55000` 已不再使用。App 先看回應 body 的 `code`、再看 HTTP 狀態（`src/lib/apiError.ts`）：只重試網路錯誤與 5xx；
  `PT429` 顯示「操作太頻繁，請稍後再試」且不自動重送；`PT404` / `PT409` 與其他 4xx 不重試（CLAUDE.md §7、docs/DATABASE.md §5.7）。
- **時效**：`freshness_of(verified_at, fact_type)` → `fresh` / `aging` / `stale` / `historical`；門檻見 `freshness_policies`；`verified_at` 為 null 時回傳 `historical`（與前端 `src/lib/freshness.ts` 一致）。
- **搜尋正規化**：`normalize_zh` = NFKC → lower → 臺峯舘→台峰館 → 去空白與常見標點（清單見 migration 001 註解），前端 `src/lib/normalizeZh.ts` 必須一致。
- **時段 recurrence** 只允許四種格式（weekly/daily/lunar_monthly/irregular），見 `is_valid_recurrence`；跨午夜時段必須 `closes_next_day = true`（`closes_at <= opens_at`）。
- **Storage 路徑（唯一佈局）**：`photos.storage_path = '<bucket>/<物件名稱>'`，CHECK 與 Storage 政策共用同一規則：
  - `photos-pending/<auth.uid()>/<檔名>.(jpg|jpeg|webp)`：使用者上傳，待審；每人最多 50 個檔案（`photo_limits.max_pending_objects`）。
  - `photos-public/<venue_id>/<檔名>.(jpg|jpeg|webp)`：審核通過後由 P1b Edge Function 搬移並改成隨機檔名（不得沿用含個資的原檔名）。
  - `<檔名>` = `[A-Za-z0-9_-]{1,64}`，只有兩層 → 不可能出現 `..` 或空路徑段；approved 的照片一定在 `photos-public/<自己的 venue_id>/`。
  - 照片列每人每 24 小時最多 20 張（`photo_limits.per_day`，admin 不受限）。`sha256` 由 Edge Function 在伺服器端計算寫入
    （App 不能寫），只在同一上傳者內唯一（不能拿來探測別人是否上傳過某張圖）。
- ⚠ **photos-public 是 public bucket**：`/storage/v1/object/public/...` 網址**不經 RLS**，知道網址就能下載。
  照片下架（駁回、撤回人物同意、場地改草稿/刪除）時，**必須經 Storage API 刪除或搬走實體檔**（P1b Edge Function），
  只改 `photos` 資料列不會讓已流傳的網址失效。**P4 開放使用者照片時，建議把 photos-public 改成非公開 bucket，改用 signed URL**
  （ADR-0007）。
- **輔助函式（也會出現在 `/rest/v1/rpc/` 下，呼叫無害）**：`photo_object_is_public(name)`（anon；Storage 讀取政策用）、
  `storage_pending_upload_ok(name)`（authenticated；Storage 上傳政策用，會取鎖計數）、`assert_text_array_param(name, values)`（陣列上限檢查）。
- **公開 RPC 的輸入上限**：`search_places` 的 `q` ≤ 100 字（22023，前端 `clampSearchQuery` 先截斷）、`normalize_zh` ≤ 10,000 字；
  `find_venues` / `venues_in_bbox` 的陣列參數 ≤ 50 個值、每個 ≤ 64 字；`p_county_code` 5 碼、`p_district_code` 8 碼；
  `venues_in_bbox` 的 `p_limit` 上限 **300**（ADR-0002 / ADR-0007）、`venues_nearby` 200、`find_venues` 50（`p_offset` ≤ 10,000、半徑 ≤ 300 km）。
- **`find_venues` 的費用篩選成本（已知、P1 接受）**：有 `p_max_daily_fee` 時對每個候選場地逐一以 plpgsql 估算每日費用（O(候選數)）。
  本機實測 3,000 個 published 場地：不篩費用約 40–55 ms，篩費用約 0.65–0.8 s（約 15–20 倍；加 5 km 半徑仍約 0.55 s）。
  臺中試點只有數十個場地可忽略；**全國擴充前**要改成預先計算（venues 加 `daily_fee_min/max`、`has_commission`，由攤位費與時段的 trigger
  維護，或每日 refresh 的 materialized view），在那之前 limit/offset/半徑上限不可放寬。
- 刪除帳號：`delete_my_account()`——刪 profile／收藏／角色／帳號／自己未公開（待審、駁回）的照片列；投稿、檢舉、已公開照片匿名化保留；
  清除該使用者在 `reviewer_id`、`handled_by`、各表 `created_by`、`import_batches.uploaded_by`、`user_roles.granted_by` 的歸屬
  （不跳版本號）；`private.audit_log` 內的 `actor_id` 與 diff 中出現的該 uuid 一律換成固定假名 `00000000-0000-0000-0000-00000000dead`
  （`private.deleted_user_id()`）。**Storage 實體檔**（`photos-pending/<uid>/…`）不能用 SQL 刪。P1b Edge Function `delete-account` 的順序（ADR-0004 §4）：
  驗證 JWT → 經 Storage API 刪除該使用者的檔案 → 撤銷 Apple token → 以使用者 JWT 呼叫本函式（**本函式已刪除 `auth.users`**）→
  **不要再呼叫 `auth.admin.deleteUser`**（若仍呼叫，「找不到使用者」要當成功）。前兩步失敗就中止，帳號保留可重試。

## 8. 安全檢查清單

- [ ] `.env` 只含 URL 與 anon/publishable key；service_role/secret key 只存在 Supabase 後台或 CI secrets。
- [ ] Dashboard → Advisors（Security / Performance）沒有紅色項目（RLS 未開、search_path 未固定、security definer view…）。
- [ ] 正式環境 `select count(*) from venues where is_demo;` = 0。
- [ ] `private.user_roles` 只有預期的人；`private.app_settings.admin_require_mfa` = `true`。
- [ ] Exposed schemas 不含 `private`；`select has_schema_privilege('anon', 'private', 'usage');` 為 false。
- [ ] 每位 admin **與 moderator** 都已註冊 TOTP；`select public.has_role('moderator')` 在 aal1 時為 false。
- [ ] `select has_table_privilege('anon', 'public.venues', 'select');` 為 false（欄位層級授權）；`tests/42_column_privacy.sql` 通過。
- [ ] 正式環境從未以 `app.allow_demo_seed=on` 連線（只有開發資料庫可以）。
- [ ] 外部保活排程正常（Cloudflare Worker 每天 2 次；`healthcheck` 回傳 `counties = 22`）。
- [ ] 每日備份 workflow（`.github/workflows/db-backup.yml`）的 secrets 已設定、最近一次執行成功。
