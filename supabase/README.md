# 攤販人生 Vendor Life Taiwan — 資料庫（Supabase）

本目錄是 P1 的資料庫契約實作：Postgres + PostGIS（Supabase）。App 只透過 **RLS 保護的表／視圖** 與 **RPC** 存取資料。

- `public` schema：App 可見的表、視圖、RPC（每張表都開 RLS）。
- `private` schema：角色（`user_roles`）、稽核（`audit_log`）、匯入 staging（`import_batches`/`import_rows`）、
  行政區邊界（`admin_area_boundaries`）、系統設定（`app_settings`）與內部函式。**不經 PostgREST 暴露**，
  anon/authenticated 沒有任何權限；只能經 `SECURITY DEFINER` RPC 或 SQL（Dashboard SQL Editor / psql）存取。
- 管理員必須完成 **MFA（TOTP）**：`public.is_admin()` = 有 admin 角色 **且** JWT `aal = 'aal2'`。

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
│   ├── 20261130000007_user_content.sql         favorites、submissions（強制欄位/16 KB/臺灣範圍/限流/待審上限/去重）、
│   │                                           content_reports、county_interest
│   ├── 20261130000008_photos_storage.sql       photos（人物同意）、Storage buckets 與 storage.objects 政策
│   ├── 20261130000009_import_staging.sql       private.import_batches、private.import_rows
│   ├── 20261130000010_views_query_rpcs.sql     v_venue_cards、v_district_venue_counts、v_stall_fee_plan_summary、
│   │                                           search_places、venues_in_bbox、venues_nearby、find_venues、
│   │                                           venue_daily_fee_range、healthcheck
│   ├── 20261130000011_admin_rpcs.sql           approve/reject_submission、admin_upsert_venue、admin_set_venue_location、
│   │                                           admin_create_import_batch、admin_import_rows、admin_apply_import_batch、
│   │                                           admin_get_import_batch、admin_resolve_import_row、admin_audit_log、
│   │                                           delete_my_account
│   └── 20261130000012_grants.sql               明確授權（最小權限；private 全部收回）
├── seed/
│   ├── 01_admin_areas.sql            縣市 22／鄉鎮市區 368＋簡化邊界（邊界寫入 private.admin_area_boundaries；
│   │                                 由 scripts/map/build-map-assets.mjs 產生，勿手改）
│   ├── 02_reference_data.sql         商品分類、時效政策、離島分組、縣市舊名、投稿白名單（正式環境也要載入）
│   └── 03_demo_taichung.sql          臺中市【示意】資料（⚠ 絕對不要載入正式環境）
└── tests/
    ├── 00_supabase_stubs.sql         本機模擬 Supabase 的 anon/authenticated/auth/storage（勿在 Supabase 執行）
    ├── 10_helpers_schema.sql         vltest 輔助函式（必須最先執行）＋ schema/權限/列舉檢查
    ├── 15_private_schema.sql         private 隔離、邊界、healthcheck、設定、county_interest
    ├── 20 … 40, 50 … 80              查詢 RPC、trigger、RLS、投稿、攤位費、匯入、刪帳號
    ├── 45_admin_mfa.sql              管理員 MFA（aal2）
    └── 90_find_venues.sql            find_venues 各篩選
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
3. Authentication 設定：P1 用 Email（magic link 或 OTP）即可；Apple 登入於 P1b 再加。
4. **Authentication → Multi-Factor（MFA）**：確認 **TOTP（App Authenticator）** 為啟用狀態（管理員必須用；
   Supabase 免費方案是否預設啟用、選單名稱 待確認）。
5. **Project Settings → Data API（API）→ Exposed schemas**：只留 `public`（與 Supabase 預設的 `graphql_public`），
   **不可加入 `private`**（選單位置 待確認）。

> anon/publishable key 設計上就是公開的，資料安全完全靠 RLS。本專案每張 public 表都開了 RLS，且測試會檢查。

## 2. 套用 migration（Supabase CLI）

```bash
# 安裝 CLI（擇一）：brew install supabase/tap/supabase  或  npx supabase@latest <指令>
supabase login                                   # 開瀏覽器授權
# 若 repo 內還沒有 supabase/config.toml，先執行一次（只會新增 config.toml，不會動 migrations/seed/tests）：
supabase init                                    # （是否必要待確認；link 需要 config.toml 時才執行）
supabase link --project-ref <專案 ref>           # ref 在 Dashboard 網址 /project/<ref>；會詢問資料庫密碼
supabase db push --dry-run                       # 先看會套用哪些 migration
supabase db push                                 # 依檔名順序套用 supabase/migrations/*.sql
supabase migration list                          # 確認 Local 與 Remote 一致
```

- **不要**用 `supabase db push --include-seed`：它會依 config.toml 的 seed 設定執行種子檔，可能把示意資料灌進正式環境。種子請照下一節手動載入。
- migration 一經合併進主線就**不得修改**；要改 schema 一律新增 `YYYYMMDDHHMMSS_<描述>.sql`。
- ⚠ 新增表或函式時，必須在同一個新 migration 內：
  1. `alter table ... enable row level security;` 並建立政策；
  2. 比照 `20261130000012_grants.sql` 明確 `revoke` / `grant`（Supabase 預設會把新表的 ALL 權限給 anon/authenticated，`012` 只對當時已存在的物件生效）；
  3. 管理類 RPC 要 `revoke execute ... from public, anon`；
  4. 內部表/函式放 `private` schema，並 `revoke all ... from public, anon, authenticated`（`tests/15_private_schema.sql` 會逐一檢查）；
     `SECURITY DEFINER` 函式一律 `set search_path = ''` 並完整限定名稱；
  5. 在 `supabase/tests/` 加測試。

## 3. 載入種子資料（順序：01 → 02；03 只限本機/開發）

連線字串在 Dashboard 的 **Connect**（建議用 Session pooler 或 Direct connection 的 URI）。以 psql 載入最穩：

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
- `03_demo_taichung.sql` **永遠不要載入正式環境**。它在偵測到任何非示意場地時會自動報錯中止，但請不要依賴這個防呆。
  - 本機/開發環境若載入過，上線前清除：
    ```sql
    delete from public.venues where is_demo;                                         -- 子表 on delete cascade
    delete from public.data_sources where id = 'de000000-0000-4000-a000-000000000001';
    ```

## 4. 建立第一位管理員（角色 + MFA）

角色只看 `private.user_roles`（**絕不**讀 user_metadata 判斷權限）。這張表在 `private` schema，API 完全碰不到，只能用 SQL：

1. 先讓該使用者註冊/登入一次（App 內，或 Dashboard → Authentication → Add user）。
2. 在 SQL Editor（以 postgres 身分）執行：
   ```sql
   insert into private.user_roles (user_id, role, granted_by)
   select id, 'admin', id from auth.users where email = 'founder@example.com'
   on conflict do nothing;

   -- 審核員（可核准/駁回投稿、處理檢舉，不能直接改事實表；不需 MFA）
   insert into private.user_roles (user_id, role, granted_by)
   select u.id, 'moderator', (select id from auth.users where email = 'founder@example.com')
   from auth.users u where u.email = 'moderator@example.com'
   on conflict do nothing;

   -- 檢查目前所有角色
   select u.email, r.role, r.granted_at from private.user_roles r join auth.users u on u.id = r.user_id;
   ```
3. **啟用 TOTP MFA**（admin 必須）：`public.is_admin()` 只有在 JWT 的 `aal = 'aal2'` 時才成立；
   未完成 MFA 的 admin 不是 admin，也**不會**因 admin 身分取得 moderator 權限。
   - 在 App 的管理區（P1b）以 supabase-js：`supabase.auth.mfa.enroll({ factorType: 'totp' })` 取得 QR code →
     用 Google Authenticator / 1Password 等掃描 → `supabase.auth.mfa.challengeAndVerify({ factorId, code })`；
     之後每次登入以 `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` 判斷是否需要再輸入 6 位數驗證碼。
   - Dashboard 無法替使用者註冊 TOTP；只能在 App（或任何使用 supabase-js 的頁面）完成。Dashboard 的
     Authentication → Users 可看到/移除使用者的 MFA factor（遺失手機時用；位置 待確認）。
4. App 以 RPC `public.my_roles()` 判斷要不要顯示管理區、要不要提示 MFA：
   `{"roles":["admin"],"aal":"aal1","admin_requires_mfa":true,"is_admin":false,"is_moderator":false}`；
   權限判斷一律以 `is_admin()` / `has_role('moderator')` 為準（`admin` 完成 MFA 時視為擁有所有角色）。
5. 系統設定在 `private.app_settings`（只能 SQL 修改）：
   ```sql
   select * from private.app_settings;
   -- admin_require_mfa        true（預設）
   -- submission_limits        {"per_hour":10,"per_day":30,"max_pending":500}
   -- county_interest_limits   {"per_county_per_10min":100}
   ```
   - ⚠ `admin_require_mfa` 只在 App 尚未做好 MFA 畫面、且確實需要暫時以 aal1 操作時才改成 `false`，用完立刻改回 `true`。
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

`scripts/db/test-local.sh` 會：DROP 並重建 `vendor_life_test` → 載入 `tests/00_supabase_stubs.sql` → 依序套用 migrations → 依序載入 seed/*.sql（含 03 示意資料）→ 依序執行 `tests/[1-9]*.sql`。全部約 3–4 秒。

測試寫法（見 `tests/10_helpers_schema.sql` 的 `vltest` 輔助函式）：

```sql
begin;
do $$ begin perform vltest.create_users(); end $$;          -- 建立 admin / moderator / user1 / user2
select vltest.set_claims(vltest.user1_id());                 -- 一般登入（aal1）；admin 要用 vltest.set_claims(vltest.admin_id(), 'aal2')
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

## 6. 免費方案（Free plan）要注意的限制

> 數字以 Supabase 官網 Pricing 頁為準，下列標「待確認」者請上線前再核對一次。

| 項目 | 限制 | 本專案的影響與對策 |
|---|---|---|
| 資料庫大小 | 500 MB | 行政區（seed 01）實測約 1.8 MB（`private.admin_area_boundaries` 1.5 MB＋districts 256 kB＋counties 64 kB，含索引；PostGIS 本身的 spatial_ref_sys 等約十餘 MB 另計，本機載入全部 seed 約 21 MB）；P1 場地資料 < 1 MB。`private.audit_log` 會持續成長，定期查 `select pg_size_pretty(pg_database_size(current_database()));`，必要時把一年以上的稽核匯出後刪除。 |
| 檔案儲存（Storage） | 1 GB（待確認） | 照片單檔上限 2 MB；App 端上傳前壓縮到約 300 KB 寬 1600px 以內，可放 3,000 張以上。 |
| 流量（Egress） | 每月 5 GB（待確認） | 地圖 SVG 資產打包在 App 內，不走 Supabase；查詢 RPC 只回必要欄位；照片用縮圖。 |
| 閒置暫停 | 約 7 天沒有任何請求會自動暫停專案（待確認天數；是否以 API 請求計算 待確認） | 由**外部排程**每 1–3 天呼叫一次 `healthcheck` RPC（見下方「保活」），或上線前升級 Pro。暫停後需到 Dashboard 手動恢復。 |
| 備份 | 免費方案沒有可自行下載的每日備份 / PITR（待確認） | 定期 `supabase db dump --data-only -f backup.sql`（或 pg_dump）存到私人雲端；不要提交到 repo。 |
| 專案數 | 每個組織 2 個免費專案（待確認） | 建議：`vendor-life-dev`（可載入示意資料）＋ `vendor-life-prod`。 |
| Auth MAU | 50,000（待確認） | P1 足夠。 |

### 保活（keep-alive）

`public.healthcheck()`：SECURITY DEFINER、唯讀、anon 可呼叫，回傳 `{"now": 伺服器時間, "counties": 22}`。
用任何外部排程（GitHub Actions `schedule`、cron-job.org、自己的電腦 crontab 皆可）每 1–3 天打一次：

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
- **合法依據** `legal_basis`：`public_market` 公有市場／`vendor_zone` 攤販集中區／`licensed_night_market` 合法夜市／`private_land` 私人場地／`event_permit` 活動臨時許可／`unknown` 未查證。`v_venue_cards`、`venues_in_bbox`、`venues_nearby`、`search_places`（場地列）、`find_venues` 都有輸出。投稿不能改它；審核員核准時可用 `approve_submission(id, '{"legal_basis":"…"}')` 設定，管理員用 `admin_upsert_venue`。
- **卡片/詳細頁**讀 `v_venue_cards`；**區域頁分類磚計數**讀 `v_district_venue_counts`（只列 > 0 的 district × session_type；區內總數請用 `v_venue_cards` 計數）；**攤位費**讀 `v_stall_fee_plan_summary`。
- **縣市不存在 venues**：由 `district_code` 推得，視圖提供 `county_code`。
- **樂觀鎖**：投稿 `update`/`close` 必須帶 `base_version`（= 讀到的 `version`）；版本不符時 `approve_submission` 回傳 `{"status":"conflict", "diff": …}`。
- **投稿保護**：伺服器強制 `submitter_id = auth.uid()`、`status = pending`、審核欄位清空；`patch` ≤ 16 KB；座標必須在臺灣任一縣市界 1 公里內；每人每小時 10 筆、每 24 小時 30 筆；全站待審達 500 筆時暫停收件。上限可調（`private.app_settings.submission_limits`）。
- **縣市開放意願**：`county_interest`：anon 只能 `insert (county_code, client_hash)`，不能讀；同縣市同 `client_hash` 只能一筆：App 用一般 `insert`（不要 `.select()`、不要 `upsert`——兩者都需要 SELECT 權限，anon 刻意沒有），重複時回 `23505`（HTTP 409）視為「已登記過」；同縣市 10 分鐘超過 100 筆回 `PT429`。`client_hash` 為 16–128 字元 `[A-Za-z0-9+/=_-]`，不可含個資。
- **匯入只能走 RPC**（staging 在 private）：`admin_create_import_batch` → `admin_import_rows`（每次 ≤ 200 列，超過報錯）→ `admin_apply_import_batch`（每次 ≤ 200 列）→ `admin_get_import_batch`（統計與錯誤列）→ 必要時 `admin_resolve_import_row` 處理疑似重複後再套用。
- **稽核**：`admin_audit_log(p_table_name, p_row_id, p_submission_id, p_limit, p_before_id)`（admin）。
- **照片公開條件**：approved、rights ≠ unknown、場地公開，且（沒有可辨識人物，或 `person_consent` ≠ `none`）。
- **錯誤碼**（PostgREST 會轉成 HTTP）：`42501` 權限不足（含 admin 未完成 MFA）、`22023` 參數錯誤、`P0002` 找不到、`PT409` 版本衝突（409）、`PT429` 投稿限流／待審已滿／縣市意願限流（429）、`55000` 狀態不允許、`23505` 重複（例如重複收藏、重複待審投稿、重複縣市意願）、`23P01` 攤位費期間重疊、`23514` CHECK 不符。
- **時效**：`freshness_of(verified_at, fact_type)` → `fresh` / `aging` / `stale` / `historical`；門檻見 `freshness_policies`；`verified_at` 為 null 時回傳 `historical`（與前端 `src/lib/freshness.ts` 一致）。
- **搜尋正規化**：`normalize_zh` = NFKC → lower → 臺峯舘→台峰館 → 去空白與常見標點（清單見 migration 001 註解），前端 `src/lib/normalizeZh.ts` 必須一致。
- **時段 recurrence** 只允許四種格式（weekly/daily/lunar_monthly/irregular），見 `is_valid_recurrence`；跨午夜時段必須 `closes_next_day = true`（`closes_at <= opens_at`）。
- **Storage 路徑**：使用者上傳到 `photos-pending/<auth.uid()>/<檔名>`，`photos.storage_path` 存 `'photos-pending/<uid>/<檔名>'`；審核通過由 admin 搬到 `photos-public/venues/<venue_id>/…`。
- 刪除帳號：`delete_my_account()`（刪 profile／收藏／角色／帳號，投稿與檢舉匿名化保留）。Storage 中 `photos-pending/<uid>/` 的實體檔案需另由 Storage API 清除（P1b 以 Edge Function 處理）。

## 8. 安全檢查清單

- [ ] `.env` 只含 URL 與 anon/publishable key；service_role/secret key 只存在 Supabase 後台或 CI secrets。
- [ ] Dashboard → Advisors（Security / Performance）沒有紅色項目（RLS 未開、search_path 未固定、security definer view…）。
- [ ] 正式環境 `select count(*) from venues where is_demo;` = 0。
- [ ] `private.user_roles` 只有預期的人；每位 admin 都已註冊 TOTP（`private.app_settings.admin_require_mfa` = `true`）。
- [ ] Exposed schemas 不含 `private`；`select has_schema_privilege('anon', 'private', 'usage');` 為 false。
- [ ] 外部保活排程正常（`healthcheck` 回傳 `counties = 22`）。
