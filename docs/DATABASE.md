# 攤販人生 資料庫（DATABASE）

> 更新：2026-12-03（App 管理模式：新增場地、管理首頁、場地清單、新增營業時段、新增與修改攤位費、新增與更新招商、仍正確、待更新清單、修改／結束營業時段、修改基本資料、發佈／改回草稿、只改錯字、下架、改位置；攤位費方案加有電／有水／限制，ADR-0014）｜對應 migration `20261130000001`～`…012`（P1）＋`20261201000001`～`…003`＋`20261203000001`～`…013`｜本機測試 PG16＋PostGIS 3.4：31 個測試檔全綠
>
> 規格 → [APP_SPEC.md](./APP_SPEC.md)｜為什麼 → [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md)｜決策 → [ADR-0002](./adr/0002-backend-supabase.md)、[ADR-0004](./adr/0004-auth-and-roles.md)、[ADR-0005](./adr/0005-data-model-core.md)、[ADR-0008](./adr/0008-analytics.md)、[ADR-0010](./adr/0010-fee-estimate-rule.md)｜操作手冊 → [supabase/README.md](../supabase/README.md)｜時程 → [ROADMAP.md](./ROADMAP.md)｜規則 → [CLAUDE.md](../CLAUDE.md)
>
> **以誰為準**：欄位、參數、錯誤碼以 [`supabase/migrations/`](../supabase/migrations/) 的 SQL 為準；本文件落後時改本文件。設計原則與 ADR 衝突時以最新 ADR 為準並回報（[CLAUDE.md](../CLAUDE.md)）。標「待確認」＝未查證的外部事實；標「建議」＝尚未實作、需新 migration。

---

## 30 秒版（給創辦人）

- 資料分兩區：**`public`**（App 看得到，每張表都有 RLS 鎖）與 **`private`**（角色、稽核、匯入暫存、行政區邊界、系統設定；App 完全碰不到）。
- 一個市場＝一筆 `venues`；早市、黃昏市場、夜市是它底下的**營業時段**（`venue_sessions`），不是場地類型。
- 攤位費＝**方案＋組成**；改價是「關舊期間＋開新方案」，舊價永遠留著。每營業日估算由資料庫算，**押金、抽成不算進去**；**租金按檔、一次性、按用量或按營業額計價時不給估算**（改顯示原始租金，[ADR-0010](./adr/0010-fee-estimate-rule.md)）。
- 每筆易變資料都有「來源＋驗證等級＋確認時間」；「多新」不存欄位，由政策表即時算。
- **工作人員（管理員與審核員）都要兩步驟驗證（MFA，`aal2`）**才有權限；**沒有人能審核自己的投稿**。
- 公開讀取是**欄位層級授權**：建立者、內部備註、審核者、照片上傳者等欄位 App（anon／登入者）讀不到。
- 示意資料（seed 03）**禁止載入正式環境**；載入時必須明確開旗標 `app.allow_demo_seed=on`。
- **匿名使用統計**（[ADR-0008](./adr/0008-analytics.md)）存在 `private`：App 只能經 `track_events` 寫入（不存座標、搜尋字、IP、使用者 id），只有管理員（aal2）能讀週報與匯出；原始事件留 90 天、週彙總留 400 天。

## 目錄

1. [總覽](#1-總覽)
2. [命名與型別慣例](#2-命名與型別慣例)
3. [資料表](#3-資料表)
4. [Enum 一覽](#4-enum-一覽)
5. [RPC 與視圖](#5-rpc-與視圖)
6. [關鍵規則](#6-關鍵規則)
7. [權限矩陣](#7-權限矩陣)
8. [Seed（種子資料）](#8-seed種子資料)
9. [測試](#9-測試)
10. [Migration 規範](#10-migration-規範)
11. [規劃中（不在 P1 migration）](#11-規劃中不在-p1-migration)
12. [已知限制與待確認](#12-已知限制與待確認)

---

## 1. 總覽

### 1.1 Schema 分層

| Schema | 放什麼 | 誰能用 |
|---|---|---|
| `public` | App 用的表、視圖、RPC | anon／authenticated 依 GRANT＋RLS；**每張表都開 RLS**（測試 10 檢查） |
| `private` | `user_roles`、`app_settings`、`audit_log`、`import_batches`、`import_rows`、`admin_area_boundaries`、`analytics_events`／`analytics_batches`／`analytics_weekly`（§3.14）、內部函式 | anon／authenticated／service_role **沒有任何權限**；只能經 `SECURITY DEFINER` RPC 或 SQL Editor（postgres） |
| `extensions` | `postgis`、`pg_trgm`、`btree_gist` | SQL 內一律寫 `extensions.st_*`、`extensions.geography(...)` |
| `auth` | Supabase Auth（`auth.users`、`auth.uid()`、`auth.jwt()`） | 平台管理；本專案只 FK 到 `auth.users(id)`，**不自建 users 表** |
| `storage` | `storage.buckets`、`storage.objects` | 兩個 bucket：`photos-pending`、`photos-public`（§3.12） |

> Supabase「Exposed schemas」只能有 `public`（＋預設 `graphql_public`），**不可加 `private`**（選單位置待確認，見 [supabase/README.md §1](../supabase/README.md)）。

### 1.2 ER 圖（P1 實際存在的 public 表）

```mermaid
erDiagram
  counties ||--o{ districts : county_code
  districts ||--o{ venues : district_code
  counties ||--o{ county_interest : county_code
  data_sources |o--o{ venues : source_id
  data_sources ||--o{ stall_fee_plans : "source_id 必填"
  venues |o--o{ venues : "parent／merged_into"
  venues ||--o{ venue_sessions : venue_id
  venues ||--o{ venue_closures : venue_id
  venues ||--o{ venue_goods : venue_id
  goods_categories ||--o{ venue_goods : category_code
  goods_categories |o--o{ goods_categories : parent_code
  venues ||--o{ stall_fee_plans : venue_id
  stall_fee_plans ||--o{ stall_fee_components : plan_id
  venues ||--o{ recruitments : venue_id
  venues ||--o{ favorites : venue_id
  venues ||--o{ photos : venue_id
  venues ||--o{ content_reports : venue_id
  venues ||--o{ venue_stall_lists : venue_id
  data_sources ||--o{ venue_stall_lists : "source_id 必填"
  venue_stall_lists ||--o{ venue_stall_list_items : list_id
  auth_users ||--|| profiles : id
  auth_users ||--o{ favorites : user_id
  auth_users |o--o{ submissions : submitter_id
  auth_users |o--o{ content_reports : reporter_id
  auth_users |o--o{ photos : uploader_id
```

- `auth_users`＝`auth.users`。`venue_sessions`、`venue_closures`、`recruitments` 也有選填的 `source_id → data_sources`（圖中省略）。
- `submissions.target_id` 指向四張表之一（`target_table` 決定），**沒有 FK**（由 trigger 檢查存在）。
- 子表（時段、休市、類別、攤位費、招商、收藏、照片、檢舉、攤位清單）對 `venues` 都是 `on delete cascade`（攤位清單的營業項目對清單也是）；使用者刪除時投稿／檢舉／照片的使用者欄位 `set null`（匿名化）。

### 1.3 private 表與外鍵

| 表 | 主鍵 | 外鍵 | 筆數（seed 後） |
|---|---|---|---|
| `private.user_roles` | `(user_id, role)` | `user_id → auth.users`（cascade） | 0（以 SQL 建第一位管理員） |
| `private.app_settings` | `key` | — | 5 |
| `private.audit_log` | `id`（identity） | 無（刻意不加，刪資料後仍保留紀錄） | 隨寫入成長 |
| `private.import_batches` | `id` uuid | `source_id → data_sources` | 0 |
| `private.import_rows` | `id`（identity） | `batch_id → import_batches`（cascade）、`match_venue_id → venues`（set null） | 0 |
| `private.admin_area_boundaries` | `code` | 無（代碼對應 counties／districts） | 390（22＋368） |
| `private.analytics_events` | `id`（identity） | 無（`venue_id` 刻意不加外鍵，不影響場地刪除；彙總時才 join） | 0（隨寫入成長，保留 90 天） |
| `private.analytics_batches` | `batch_id` uuid | 無 | 0（去重用，保留 48 小時） |
| `private.analytics_weekly` | `(week_start, metric, dim)` | 無 | 0（每週彙總，保留 400 天） |

---

## 2. 命名與型別慣例

| 項目 | 規則 | 例 |
|---|---|---|
| 一般主鍵 | `id uuid default gen_random_uuid()` | venues、plans… |
| 行政區主鍵 | **內政部代碼**：縣市 5 碼、鄉鎮市區 8 碼；`districts.code` 前 5 碼＝`county_code`（CHECK） | `66000` 臺中市、`66000020` 東區 |
| 參考資料主鍵 | 小寫英數代碼 `^[a-z][a-z0-9_]*$` | `goods_categories.code`、`freshness_policies.fact_type` |
| 流水號主鍵 | `bigint generated always as identity` | `audit_log`、`import_rows`、`county_interest` |
| 分享代碼 | `venues.short_id`：8 碼，字元集 `23456789abcdefghjkmnpqrstuvwxyz`（排除 0 1 i l o），unique，`gen_short_id()` 產生；分享網址用它 | `tcdemo01`（示意） |
| 全天性日期 | `date`／`daterange`；**daterange 一律半開區間 `[起, 迄)`，迄日不含**；`[2026-01-01,)` 表示無結束日 | `valid_during`、`apply_window`、`during` |
| 精確時刻 | `timestamptz` | `deadline_at`（12/30 17:00）、`verified_at` |
| 「今天」 | **`public.taipei_today()`**（Asia/Taipei），禁止 `current_date`（伺服器 UTC） | 新鮮度、招商、有效期間 |
| 金額 | `integer` 新台幣元；百分比 `numeric(5,2)` | `amount_min 4500`、`pct_min 10.00` |
| 座標 | 場地 `geography(Point,4326)`；邊界 `geometry(MultiPolygon,4326)`；對外輸出 `lng`、`lat`（double precision） | WGS84 |
| 共同欄位（可編輯實體） | `version`（trigger 管：新增＝1；內容真的有變才 +1；呼叫端改不了）、`created_at`、`updated_at`、`created_by default auth.uid()`、`deleted_at`、`deleted_reason`（軟刪除） | venues、venue_sessions、stall_fee_plans、recruitments |
| 來源三件組 | `source_id`、`verification_level`、`verified_at`（每筆易變事實各自一組） | 同上四表 |
| 唯一約束 | 有軟刪除的表用 partial unique（`where deleted_at is null`） | `venues_district_name_uidx` |
| enum | 存英文代碼；中文顯示文字放 App `src/constants/kinds.ts` | §4 |
| trigger 名稱 | `t10_`→`t20_`→`t90_`（BEFORE）→`t99_audit`（AFTER）；同時機依名稱字母序執行 | `t10_assign_district` |
| 函式 | `SECURITY DEFINER` 必須 `set search_path = ''` 並完整限定名稱（`pg_catalog.*`、`extensions.*`、`public.*`）；所有函式都固定 search_path（測試 10 檢查） | — |
| 視圖 | 一律 `with (security_invoker = true)`（照查詢者的 RLS） | `v_venue_cards` |

---

## 3. 資料表

每張表格式：用途 → 重要欄位與約束 → RLS（anon／登入者／審核員 aal2／管理員 aal2）。完整欄位見對應 migration。

> **讀取權限分兩層**：RLS 決定「看得到哪些列」，[012](../supabase/migrations/20261130000012_grants.sql) 的**欄位層級 GRANT** 決定「看得到哪些欄」。內部欄位（`created_by`、`deleted_reason`、審核者、內部備註、照片上傳者…）對 anon／authenticated 一律不開放，完整清單見 §7.1。下表的「讀」都只指公開欄位。

### 3.1 行政區（[003](../supabase/migrations/20261130000003_admin_areas.sql)）

**`counties`（22）**：縣市。
- `code` 5 碼 PK；`name` 官方名（用「臺」）；`short_name` 地圖標籤（例「台東」「馬祖」）；`name_en`；`region` ∈ north／central／south／east／islands；`sort_order`；`district_count`；`centroid`（`ST_PointOnSurface(邊界)`，保證在界內）；`aliases`（舊名，例 `臺中縣`）。
- **沒有** boundary 欄位（邊界在 private）。

**`districts`（368，臺中 29）**：鄉鎮市區。
- `code` 8 碼 PK、`county_code` FK、CHECK 前 5 碼相符；`name`、`name_en`、`centroid`、`aliases`。
- `is_outlying`：UI「離島」分組（19 區：澎湖、金門、連江全部＋琉球 `10013220`、綠島 `10014110`、蘭嶼 `10014160`），**不是行政層級**。

**`private.admin_area_boundaries`**：簡化邊界（內政部國土測繪中心，OGDL v1；示意級精度，不可作地籍依據）。
- `code` PK、`level` ∈ county／district（CHECK 碼長一致）、`boundary geometry(MultiPolygon,4326) not null`、GIST 索引。
- 只給 `private.tg_venues_assign_district`（自動判定區）與 `private.point_in_taiwan`（臺灣範圍檢查）用。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| counties／districts | 讀 | 讀 | 讀 | 讀（寫入只能 SQL／seed） |
| admin_area_boundaries | ✕ | ✕ | ✕ | ✕（只能 SQL） |

### 3.2 來源與新鮮度（[004](../supabase/migrations/20261130000004_sources_taxonomy.sql)）

**`data_sources`**：每筆事實的出處與授權。
- `kind`（source_kind）、`title`（1–200 字）、`publisher`、`url`、`license`（source_license，預設 unknown）、`attribution_text`、`retrieved_at`、`archive_url`、`note`（內部備註，≤ 2,000 字，**不公開**）、`created_by`（**不公開**）。
- `may_redistribute`（可否原樣轉載／匯出，預設 **false**）、`may_rehost_media`（可否把圖檔轉存本站，預設 **false**；false 時只能放原始連結）。
- `url`／`archive_url` CHECK 為 `http(s)://`、≤ 2,048 字（來源可能是舊的 http 官網，刻意保留；App 只把 `https://` 顯示成連結）。
- 核准「新增」投稿時自動建立的來源列只放公開資訊；投稿 id 與審核員只記在 `private.audit_log`（§6.6）。

**`freshness_policies`**：新鮮度門檻（§6.4）。`fact_type` PK；CHECK `stale_after < alert_after < historical_after`。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| data_sources、freshness_policies | 讀全部列（data_sources 不含 `note`、`created_by`） | 同 anon | 同 anon | 讀寫（API 也讀不到 `note`、`created_by`，見 §12） |

### 3.3 商品分類（[004](../supabase/migrations/20261130000004_sources_taxonomy.sql)、[005](../supabase/migrations/20261130000005_venues.sql)）

**`goods_categories`**：兩層分類樹（seed 9 大類＋15 子類）。`code` PK、`parent_code` 自我 FK（CHECK 不可指向自己）、`name`、`icon`（lucide 名稱 kebab-case）、`sort_order`。

**`venue_goods`**：場地常見／允許的攤販類別，PK `(venue_id, category_code)`。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| goods_categories | 讀 | 讀 | 讀 | 讀寫 |
| venue_goods | 讀（場地公開者） | 同 anon | 同 anon | 讀寫 |

### 3.4 場地 `venues`（[005](../supabase/migrations/20261130000005_venues.sql)）

用途：地點本體（公有市場、夜市、商圈、市集、宮廟…）。**不存縣市**（由區推得，視圖提供 `county_code`）。

| 欄位群 | 內容與約束 |
|---|---|
| 識別 | `id`、`short_id`（unique）、`name`（去頭尾空白 1–100 字）、`aliases text[]`、`search_norm`（trigger 維護：名稱、別名、地址各自 `normalize_zh` 後以直線分隔串接） |
| 分類 | `venue_kind`（預設 other）、**`legal_basis`（not null，預設 `unknown`）**、`parent_venue_id`（不可指自己） |
| 位置 | `location geography(Point,4326) not null`＋CHECK 經度 118.0–122.5、緯度 21.5–26.5（粗框後備）；`location_method not null`；`location_accuracy_m ≥ 0`；`address` |
| 行政區 | `district_code not null` FK、`district_source`（auto／nearest／manual）、`needs_review`——由 trigger 決定（§6.1） |
| 聯絡（只存組織） | `manager_org`、`contact_phone`（管理或主辦單位公開的一支電話，存統一寫法，§6.14）、`website_url`／`social_url`（CHECK **只收 `https://`**、≤ 2,048 字） |
| 狀態 | `status`（預設 **draft**）、`merged_into_id`：CHECK「`status='merged'` ⇔ `merged_into_id` 有值」且不可指自己；公開場地的 `parent_venue_id`／`merged_into_id` 只能指向公開場地（trigger，`23514`） |
| 其他 | `description`、`is_demo`（示意資料）、來源三件組、共同欄位 |

- **唯一**：`(district_code, normalize_zh(name))`，條件 `deleted_at is null and status <> 'merged'`（同區同名只能一筆）。
- **索引**：location 的 geography 與 geometry GIST、`search_norm` 的 trigram GIN。
- **trigger**：`t10_assign_district`（SECURITY DEFINER，讀 private 邊界）→ `t15_contact_phone`（SECURITY DEFINER；電話有變時整理成統一寫法，看不懂 `22023`，§6.14）→ `t20_search_norm` → `t30_visibility_refs`（公開場地不能指向草稿／已刪除場地；被公開場地指向的場地不能改草稿或軟刪除，`23514`；避免公開資料洩漏草稿 id）→ `t90_bump_version`（忽略 `created_by`）→ `t99_audit('location')`。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| venues | 讀 `deleted_at is null and status <> 'draft'`（含暫停、歇業、合併）；不含 `created_by`、`deleted_reason` 欄 | 同 anon | 讀全部列（含草稿、已刪） | 讀寫全部 |

> 公開查詢 RPC（`find_venues`、`search_venues`、`search_places`、`venues_in_bbox`、`venues_nearby`）、三個計數視圖（`v_county_venue_counts`、`v_district_venue_totals`、`v_district_venue_counts`）與 `v_recruitment_notices` 只算 `status = 'published'`（唯一例外：`search_venues` 帶 `p_include_closed` 時連暫停營業、已歇業的也列，2026-12-26）；`v_venue_cards` 會回非草稿的所有狀態，App 自行以 `status` 過濾。

### 3.5 營業時段與休市（[005](../supabase/migrations/20261130000005_venues.sql)）

**`venue_sessions`**：每筆＝一個時段（同一市場可有早市＋黃昏市場兩筆）。
- `session_type`（§4）、`recurrence jsonb` CHECK `is_valid_recurrence()`（五種格式，§6.11）。知道是哪一種市場、不知道哪幾天營業的，營業日寫「未提供」、時刻空白（20261226000001）。
- `opens_at`／`closes_at`（time）、`closes_next_day`：CHECK 兩個時間都有時 `closes_next_day = (closes_at <= opens_at)`（例 17:00–01:00 必須標 true）。
- `valid_during daterange`（預設無限、不可為空區間）、`note`、來源三件組、共同欄位。
- 「**目前或未來有效**」＝`upper_inf(valid_during) or upper(valid_during) > taipei_today()`：`session_types` 彙總與 `find_venues` 用這個；「**目前有效**」＝`valid_during @> taipei_today()`：每月營業日推算用這個。
- **時段內容變了不覆蓋**（與攤位費改價同一個做法）：App「修改／結束這個時段」用 `admin_replace_session`（§5.4）。**從某天起改**（`change`）把舊時段 `valid_during` 上界設成生效日＋新增一列；**更正**（`correct`，原本就填錯了）舊時段軟刪除、新時段沿用舊期間；**結束**（`end`，不再營業）只把這一列的上界設成不再營業的第一天，不新增。App 建的時段沒有開始日與結束日（`daterange(null, null)`），所以「從某天起改」之後舊時段是 `(,生效日)`。

**`venue_closures`**：例外休市。`during daterange`（不可為空）、`reason`（closure_reason）、`note`（公開說明）、`source_id`、`created_at`／`created_by`（不公開）。**沒有 version、軟刪除**（§12）；有稽核。App 用 `admin_add_closure` 新增、`admin_delete_closure` 取消（2026-12-04，§5.4）：內容建立後不改，要改＝取消再新增。市場處公布的整年休市日由 Claude 的寫入包用 `admin_put_closures` 一次寫到好幾個場地（2026-12-26，[ADR-0017](./adr/0017-direct-data-writes.md) 補充四十一）。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| venue_sessions | 讀（未刪除＋場地公開；不含 `created_by`、`deleted_reason`；`note` 公開） | 同 anon | 讀全部列 | 讀寫 |
| venue_closures | 讀（場地公開；不含 `created_by`） | 同 anon | 同 anon | 讀寫 |

### 3.6 攤位費（[006](../supabase/migrations/20261130000006_fees_recruitments.sql)）

**`stall_fee_plans`**：一個收費方案。
- `venue_id not null`、`plan_label`（1–60 字）、`location_tier`（預設 `standard`，1–40 字，例 `corner`）、`goods_scope`（預設 any）。
- `stall_width_m`／`stall_depth_m`（numeric(4,1)，> 0）、`size_note`。
- `valid_during`（預設 `[taipei_today(),)`、不可為空）、`observed_at date`、`verified_at`、**`source_id not null`**、`verification_level`、`note`、共同欄位。
- **有電／有水／限制**（[20261203000003](../supabase/migrations/20261203000003_fee_plan_power_water_restrictions.sql)，SPEC_V1_RECONCILIATION §4.1）：`power_available boolean`、`water_available boolean`——**null＝未知**，畫面顯示「未提供資料」，不能當成「沒有」；沒有預設值，舊資料一律是未知。`restrictions text`（公開說明，≤ 500 字、不可只有空白，例「不可用明火」「限非食品」；CHECK `stall_fee_plans_restrictions_chk`，違反回 `23514`；「空白」與 App 的 JS `trim` 同一組字元，含全形空白、tab、換行、不換行空白、BOM——預設的 `btrim` 只去半形空白）。三欄是方案的一部分：改價時跟著新列帶過去（可改值），舊列原樣保留；來源與確認時間沿用方案的來源三件組。anon／登入者可讀（欄位層級授權，§7.1）；App「新增攤位費」（`admin_add_fee_plan`，§5.4）與 CSV 匯入攤位費批次（§6.7）可以寫；**刻意不在投稿白名單**（理由見 §3.9）。
- **EXCLUDE（不重疊）**：同 `venue_id`＋`plan_label`＋`location_tier`＋`goods_scope` 的 `valid_during` 不得重疊（`where deleted_at is null`，需 btree_gist）→ 違反回 `23P01`。
- **改價**＝把舊方案 `valid_during` 上界設成生效日＋新增一列（不覆蓋）。App「修改這個方案」用 `admin_replace_fee_plan`（§5.4）：改價（`change`）照這個做；**更正**（`correct`，原本就填錯了）則把舊方案軟刪除、新方案沿用舊期間——錯的內容不留成「曾經有效」的期間，只留在稽核紀錄。Claude 的寫入包換新版時用 `admin_end_fee_plan`（§5.4，[ADR-0017](./adr/0017-direct-data-writes.md) 補充三十）關閉舊期間，新的方案由同一包的匯入新增。

**`stall_fee_components`**：方案的組成項目（沒有 version；版本記在方案上；有稽核）。
- `component`（fee_component）、`amount_min`／`amount_max`（integer）、`pct_min`／`pct_max`（numeric(5,2)）、`unit`（fee_unit）、`refundable`、`note`。
- CHECK：**金額與百分比擇一**；金額 ≥ 0；`max ≥ min`；百分比 0–100；**有金額就必須有 unit**。`*_max` 為 null 表示固定值（＝min）。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| stall_fee_plans | 讀（未刪除＋場地公開；含歷史方案；不含 `created_by`、`deleted_reason`；`note`、有電／有水／限制公開） | 同 anon | 讀全部列 | 讀寫 |
| stall_fee_components | 讀（方案未刪除＋場地公開） | 同 anon | 讀全部 | 讀寫 |

### 3.7 招商 `recruitments`（[006](../supabase/migrations/20261130000006_fees_recruitments.sql)）

- `venue_id not null`（P1 只掛場地；P3 擴充見 §11.4）、`status`（預設 not_announced）。
- `apply_window daterange`（可為 null，不可為空區間）、**`deadline_at timestamptz`**（精確截止）、**`result_announce_at timestamptz`**；CHECK `result_announce_at >= deadline_at`（兩者都有時）。
- `apply_method`、`apply_url`（CHECK **只收 `https://`**、≤ 2,048 字）、`selection`、`quota ≥ 0`、`goods_restrictions`、`food_safety_req`、`required_documents text[]`、`contact_note`、來源三件組、共同欄位。
- `status` 欄位**不會被自動改寫**；「實際狀態」由 `recruitment_effective_status()` 即時算（§6.5）。
- 寫入：App 經 `admin_add_recruitment`／`admin_update_recruitment`；Claude 的寫入包經 `admin_put_recruitments`（[20261211000003](../supabase/migrations/20261211000003_bundle_recruitments.sql)，[ADR-0017](./adr/0017-direct-data-writes.md) 補充二十）：同一份公告的多個場地一次寫入、一律待驗證、沒有確認時間，內容一樣的不寫，「招商中」一定要有報名結束日或截止時間。場地可以多寫 `replaces`＝`{id,version}`（[20261225000002](../supabase/migrations/20261225000002_bundle_updates.sql)，補充三十）：把那一筆整筆換成新內容與新來源，不是多加一筆；只限同一個場地、沒刪除、待驗證、版本號相同的（格式不對 `PT400`，找不到 `PT404`，被改過、有人查證過、場地已經有另一筆一樣的 `PT409`，整批不寫）。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| recruitments | 讀（未刪除＋場地公開；不含 `created_by`、`deleted_reason`） | 同 anon | 讀全部列 | 讀寫 |

### 3.8 使用者資料與收藏（[002](../supabase/migrations/20261130000002_roles_audit.sql)、[007](../supabase/migrations/20261130000007_user_content.sql)）

**`profiles`**：暱稱。`id` = `auth.users.id`（cascade）、`display_name`（1–40 字或 null）。`auth.users` 新增時由 `private.handle_new_user` 自動建立（暱稱只供顯示，**與權限無關**）。**不能被列舉**：anon 完全不可讀，登入者只讀得到自己那一列。

**`favorites`**：雲端收藏（P1 App 收藏存本機，P1b 起才用）。
- `user_id default auth.uid()`（cascade）、`venue_id`（cascade）。
- CHECK `num_nonnulls(venue_id) = 1`（預留 P2／P3 擴充，§11.1）；partial unique `(user_id, venue_id) where venue_id is not null` → 重複回 `23505`。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| profiles | ✕ | 只讀自己（`id`、`display_name`）；只能改自己的 `display_name` | 同登入者 | 讀全部列 |
| favorites | ✕ | 自己的：讀、新增（場地須公開）、刪除；不能改 | 同 | 同 |

### 3.9 投稿（[007](../supabase/migrations/20261130000007_user_content.sql)）

**`submission_field_whitelist`**：投稿可改的欄位，PK `(target_table, field)`，44 列（seed 02）。虛擬欄位：`venues.lng`／`venues.lat`（座標）、`stall_fee_plans.components`（組成陣列）。**不在白名單**：`legal_basis`、驗證等級／時間、來源、刪除、`is_demo`、行政區等，以及攤位費的有電／有水／限制——[20261203000003](../supabase/migrations/20261203000003_fee_plan_power_water_restrictions.sql) 刻意不加：`approve_submission` 是原地更新整列，核准時會把方案的可信度改成 community_reported、確認時間改成現在（來源不變），只回報「有電」就會讓舊租金看起來像今天剛確認過。等核准流程能「只改屬性、不動可信度欄位」再加；既有的 `note`、`size_note` 等屬性欄位也有同樣問題（§12 #19；修正排在 [ROADMAP](./ROADMAP.md) P1b 前置條件）。只能以 SQL／seed 維護（要加列請寫在 migration：Supabase CLI 不會重跑內容改過的種子檔）。

**`submissions`**：使用者回報（P1b UI 開放；表已建好）。
- `submitter_id`（trigger 強制＝`auth.uid()`；使用者刪除時 set null）、`target_table` ∈ venues／venue_sessions／stall_fee_plans／recruitments、`target_id`、`op`、`base_version`、`patch jsonb`、`evidence_url`（**只收 `https://`**、≤ 2,048 字）、`note`（≤ 2000 字）、`status`、`reviewer_id`（**不公開**）／`reviewed_at`／`review_note`、`dedupe_key`（trigger 算，**不公開**）、`created_at`。
- `reviewer_id`／`reviewed_at` 不開放 API 更新：BEFORE UPDATE trigger `t10_actor` 依 `auth.uid()`／`now()` 寫入；狀態變更由 AFTER UPDATE 稽核（只記 diff）。
- CHECK：patch 必須是物件、`pg_column_size(patch) ≤ 16384`、`op = 'create' or target_id is not null`。
- 唯一：`(submitter_id, dedupe_key) where status = 'pending'`（同人同內容待審中不可重送 → `23505`）。
- 規則與流程見 §6.6。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| submission_field_whitelist | 讀 | 讀 | 讀 | 讀 |
| submissions | ✕ | 新增（欄位限 target_table、target_id、op、base_version、patch、evidence_url、note）；讀自己的（不含 `reviewer_id`、`dedupe_key`） | 讀全部；可把**別人的** pending／needs_info／conflict 改成 pending／needs_info／superseded（只能改 `status`、`review_note`）；核准駁回走 RPC | 同審核員 |

### 3.10 檢舉 `content_reports`（[007](../supabase/migrations/20261130000007_user_content.sql)）

App Store 1.2 檢舉機制。`reporter_id default auth.uid()`（刪帳號時 set null）、`venue_id not null`、`reason`（report_reason）、`detail`（≤ 2000 字）、`status`（open／resolved／dismissed）、`handled_by`（**不公開**）／`handled_at`（兩者由 trigger `t10_actor` 寫入，不開放 API 更新）。
- 限流：每人每小時 10 筆、每 24 小時 30 筆（`app_settings.report_limits`，先取 advisory lock 再計數）→ `PT429`。狀態變更有稽核。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| content_reports | ✕ | 新增（status 須 open、場地須公開；欄位限 venue_id、reason、detail）；讀自己的（不含 `handled_by`） | 讀全部；只能改 `status` | 同審核員 |

### 3.11 縣市開放意願 `county_interest`（[007](../supabase/migrations/20261130000007_user_content.sql)）

還沒有資料的縣市「希望優先開放」按鈕（App 還沒做）。匿名、只能寫不能讀。
- `id`（identity）、`county_code` FK、`client_hash`（App 產生的匿名裝置雜湊，CHECK `^[A-Za-z0-9+/=_-]{16,128}$`，不得含個資）、`created_at`（trigger 強制 now()）。
- UNIQUE `(county_code, client_hash)` → 重複回 `23505`（HTTP 409），App 視為「已登記過」。
- 安全天花板 trigger：同縣市 10 分鐘 **10,000** 筆（`app_settings.county_interest_limits`，先取該縣市的 advisory lock 再計數）→ `PT429`。刻意設很高：避免攻擊者用假 hash 吃光額度、擋掉真實使用者；真正的來源限流（IP、captcha）要放 API gateway／P1b Edge Function。
- **App 必須用一般 insert**，不要 `upsert`、不要 `insert().select()`（兩者需要 SELECT 權限，anon 刻意沒有，會回 42501）。
- 計數是**不可信的參考訊號**（換 client_hash 就能灌票），不得當投票結果或對外宣稱。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| county_interest | 只能新增（county_code、client_hash） | 同 anon | 同 anon | 新增＋讀 |

### 3.12 照片與 Storage（[008](../supabase/migrations/20261130000008_photos_storage.sql)）

P1 建 schema、**不顯示照片**；P1b 管理員上傳；P4 使用者照片改 R2（[ADR-0007](./adr/0007-read-scaling-and-photos.md)）。
- `venue_id`（CHECK `num_nonnulls(venue_id) = 1`，預留擴充）、`storage_path`（unique，格式見下）、`width`／`height`（> 0）、`bytes`（≤ 2 MB）、`sha256`（64 位 hex；**只在同一上傳者內唯一**，不能拿來探測別人是否上傳過某張圖；由 P1b Edge Function 在伺服器端計算，App 不能寫）、`exif_stripped`、`rights not null`、`uploader_id`、`moderation_status`（預設 pending）、`contains_identifiable_person`、`person_consent`（預設 none）、`taken_on`。
- **公開條件**（全部成立）：`moderation_status = 'approved'`、`rights <> 'unknown'`、`(not contains_identifiable_person or person_consent <> 'none')`、場地公開。
- **路徑佈局（唯一）**：`storage_path = '<bucket>/<物件名稱>'`，CHECK 與 Storage 政策共用同一規則：
  - `photos-pending/<上傳者 uid>/<檔名>.(jpg|jpeg|webp)`：使用者上傳、待審。
  - `photos-public/<venue_id>/<檔名>.(jpg|jpeg|webp)`：核准後由 P1b Edge Function 搬移並改名（不沿用原檔名）。
  - `<檔名>` ＝ `[A-Za-z0-9_-]{1,64}`；只有兩層，不可能有 `..` 或空路徑段。CHECK：`approved` 的照片一定在 `photos-public/<自己的 venue_id>/`（公開列不會洩漏上傳者 uid）。
- 限流：照片列每人每 24 小時 20 張（`app_settings.photo_limits.per_day`，admin 不受限）→ `PT429`；`photos-pending` 每人最多 50 個檔案（`photo_limits.max_pending_objects`，Storage 政策拒絕）。

| RLS | anon | 登入者 | 審核員 | 管理員 |
|---|---|---|---|---|
| photos | 讀符合公開條件者；只有 `id`、`venue_id`、`storage_path`、`width`、`height`、`taken_on`、`rights` 欄 | 公開者＋自己上傳的（另可讀 `moderation_status` 與人物同意欄）；新增 pending（路徑須 `photos-pending/<自己 uid>/`、場地公開；不能寫 `sha256`） | 讀全部列 | 讀寫全部 |

| Storage bucket | 設定 | 權限 |
|---|---|---|
| `photos-pending` | 私有、單檔 ≤ 2 MB、只收 image/jpeg、image/webp | 登入者只能寫／讀／刪 `<自己 uid>/<檔名>`（上傳需 `storage_pending_upload_ok(name)`：檔名格式、資料夾＝自己、未滿 50 個）；管理員可讀、刪全部 |
| `photos-public` | public bucket、同上限制 | 經 Storage API 列出／讀取：物件必須對應一筆**符合公開條件**的照片列（`photo_object_is_public(name)`，與 `photos_select_public` 同條件）；管理員另可讀全部、寫、改、刪（名稱須符合格式） |

> ⚠ **`/storage/v1/object/public/...` 網址不經 RLS**：public bucket 知道網址就能下載，上面的讀取政策只管「經 API 列出／讀取」。照片下架（駁回、撤回人物同意、場地改草稿／刪除）時，**必須經 Storage API 刪除或搬走實體檔**（P1b Edge Function）；只改 `photos` 資料列不會讓已流傳的網址失效。P4 開放使用者照片時，建議把 `photos-public` 改成非公開 bucket＋signed URL（[ADR-0007](./adr/0007-read-scaling-and-photos.md)）。

### 3.13 private 表（[002](../supabase/migrations/20261130000002_roles_audit.sql)、[009](../supabase/migrations/20261130000009_import_staging.sql)）

全部 **RLS 開啟、沒有任何 policy**（縱深防禦）＋對 public／anon／authenticated 收回全部權限。

| 表 | 重要欄位與約束 | 怎麼用 |
|---|---|---|
| `user_roles` | `user_id`、`role`（app_role）、`granted_by`、`granted_at` | 只能 SQL 寫入（[supabase/README.md §4](../supabase/README.md)）；App 用 `my_roles()` 讀 |
| `app_settings` | `key`（`^[a-z][a-z0-9_]*$`）、`value jsonb`、`updated_at` | 只能 SQL 改；見 §6.9 |
| `audit_log` | `table_name`、`row_id`、`action` ∈ insert／update／delete、`diff`、`actor_id`、`submission_id`、`at` | trigger 寫入；管理員用 `admin_audit_log()` 讀 |
| `import_batches` | `entity_type` ∈ venues／venue_sessions／stall_fee_plans、`file_name`（≤ 200 字）、`source_id`、`status`、`total_rows`／`applied_rows`／`error_rows`（快取：上傳與套用時更新；App 的列表即時從列算）、`owns_source`（20261203000014：`admin_start_import` 建的批次＝true，放棄時才可以連來源一起刪） | 只能經 `admin_*` 匯入 RPC |
| `import_rows` | `row_no ≥ 1`、`raw jsonb`（物件）、`source_crs` ∈ 4326／3824／3826／3825／3828／3827（預設 4326）、`raw_x`／`raw_y`、`action`、`match_venue_id`、`error`、`applied_at`；UNIQUE `(batch_id, row_no)` | 同上 |
| `admin_area_boundaries` | §3.1 | trigger／`point_in_taiwan` |

### 3.14 匿名使用統計（[20261201000003](../supabase/migrations/20261201000003_analytics.sql)、[ADR-0008](./adr/0008-analytics.md)）

三張表都在 `private`：RLS 開啟、沒有 policy、對 public／anon／authenticated 收回全部權限（測試 15、95 檢查）。**唯一的寫入入口是 `public.track_events`**（§6.13），讀取只有管理員 RPC（§5.4）。

| 表 | 重要欄位與約束 | 保留 |
|---|---|---|
| `analytics_events` | `received_at`（伺服器時間）、`occurred_at`（夾在收到前 24 小時內）、`install_id` uuid、`event` ∈ app_open／venue_viewed／outbound_click／find_filter_applied／favorite_added／search_performed／report_opened、`venue_id`（無外鍵）、`props jsonb`（物件、≤ 512 bytes，只有白名單屬性）、`platform` ∈ ios／android／web、`app_version`（x.y.z）、`schema_version ≥ 1`；索引 `(occurred_at)`、`(install_id, received_at)` | 90 天 |
| `analytics_batches` | `batch_id` PK（去重）、`received_at`、`event_count` 0–50（這批實際寫入筆數，全站天花板用它計數） | 48 小時 |
| `analytics_weekly` | `week_start`（必須是週一，台灣週界）、`metric`（`^[a-z][a-z0-9_]{0,39}$`）、`dim`（≤ 40 字；空字串＝合計，否則平台或點擊類型）、`value ≥ 0`、`computed_at`；**不含 install_id**；`metric = 'aggregated'` 是「這週已彙總」的標記 | 400 天（供去年同週比較） |

- **不存**：使用者 id（不讀 `auth.uid()`／JWT）、IP、請求標頭、座標、搜尋字、自由文字、聯絡資料、網址、裝置指紋。資料庫不寫 IP，但 Supabase API 閘道的請求紀錄本身會保留 IP（平台行為；免費方案保存 1 天，2026-12-04 查 Supabase 定價頁與 Logs 文件；隱私權政策草稿已揭露，升級方案時要跟著改）。
- 計算視圖 `private.v_analytics_weekly_ns`、`v_analytics_weekly_funnel`、`v_analytics_weekly_zero_results`（`security_invoker`，不對 API 開放）都呼叫同一個 `private.analytics_compute(from, to)`，指標只定義一次。
- 門檻在 `private.app_settings.analytics_limits`（§6.9）。

### 3.15 攤位清單（[20261211000002](../supabase/migrations/20261211000002_venue_stall_lists.sql)、[ADR-0020](./adr/0020-stall-item-lists.md)）

政府開放資料裡「每個場地的攤位營業項目（或分類攤數）」。只到「場地＋營業項目＋攤數」：**不存攤號、攤商姓名、電話、攤位位置**（APP_SPEC：第三方不替自然人攤商建檔；攤商名錄是 P2）。

| 表 | 重要欄位與約束 | 怎麼用 |
|---|---|---|
| `venue_stall_lists` | `venue_id`（cascade）、`source_id`（必填）、`dataset_url`（`https://`、≤ 2048 字）、`kind`（`stall_list_kind`）、`is_complete`（涵蓋整個場地）、`as_of`（清單的資料日期，≥ 2000-01-01）、`total_stalls` 1–5000、`vacant_stalls` 0–5000 或 null（清單沒寫）、`verification_level`、`verified_at`、`created_by`（不公開）；UNIQUE `(venue_id, dataset_url)`（一個場地、一份資料集一列） | 寫入只經 `admin_put_stall_lists`（寫入包，ADR-0017 補充十三）；公開讀只看得到不是草稿、沒刪除的場地的清單 |
| `venue_stall_list_items` | `list_id`（cascade）、`label`（原文，1–40 字、沒有控制字元）、`label_norm`（generated：`normalize_zh(label)`，不能是空的）、`stall_count` 1–5000；PK `(list_id, label)`、UNIQUE `(list_id, label_norm)` | 查詢用 `label_norm` 子字串比對 |

- **逐攤清單**（`items`）：`total_stalls`＝各項攤數加總。**分類攤數**（`categories`）：各項加總 ≤ `total_stalls`（有些攤沒有分類）。
- 營業項目照清冊原文（去頭尾空白），可能含攤名或品牌；不拆出攤名、不另外建檔。
- 同一份資料集出新版：整份換掉（刪掉舊的列、新增新的；營業項目跟著 cascade，都有稽核）。內容完全一樣就不寫。
- 兩張表都有 `t99_audit`；欄位層級授權不含 `created_by`；管理員（RLS `is_admin()`）可以直接改表，平常走 RPC。
- ⚠ `normalize_zh` 以後改版時，要在同一支 migration 重算 `label_norm`（`update ... set label = label`）。

---

## 4. Enum 一覽

| Enum | 用在 | 值（中文） |
|---|---|---|
| `app_role` | user_roles | `admin` 管理員／`moderator` 審核員 |
| `source_kind` | data_sources | `gov_open_data` 政府開放資料／`official_site` 官方網站／`official_social` 官方社群／`organizer_notice` 主辦單位公告／`news` 新聞／`field_visit` 實地訪查／`phone_call` 電話確認／`user_submission` 使用者投稿／`partner` 合作單位／`other` 其他 |
| `source_license` | data_sources | `ogdl_tw_v1` 政府資料開放授權條款第1版／`cc_by` 創用 CC 姓名標示／`permission_granted` 已取得授權／`fact_only` 僅引用事實／`unknown` 未知 |
| `verification_level` | 事實表 | `official_confirmed` 官方確認／`staff_verified` 本站確認（UI「近期確認」）／`community_reported` 使用者回報（UI「待驗證」）／`unverified` 待驗證 |
| `venue_kind` | venues | `public_market` 公有市場／`private_market` 民有市場（零售市場管理條例，地方政府核准、民間經營；20261210000001）／`night_market` 夜市／`shopping_district` 商圈／`fair_ground` 市集場地／`temple` 宮廟／`tourist_spot` 觀光景點／`event_ground` 活動場地／`other` 其他 |
| `legal_basis` | venues | `public_market` 公有市場／`vendor_zone` 攤販集中區（合法攤集場）／`licensed_night_market` 合法夜市（自治會管理）／`private_land` 私人場地／`private_market` 民有市場（零售市場管理條例，地方政府核准、民間經營；20261209000001）／`event_permit` 活動臨時許可／`unknown` 合法性未查證（`find_venues` 的參數預設排除；App 的找攤位 2026-12-24 起平常送「包含」，ADR-0021 補充八） |
| `district_source` | venues | `auto` 座標自動判定／`nearest` 500 公尺內最近區（需複查）／`manual` 人工指定（不被覆寫） |
| `location_method` | venues | `pin` 人工拖曳／`import` 匯入／`geocode` 地理編碼（不得存 Google 結果；20261206000001 起＝匯入時用政府門牌資料**估計**的位置，見 §6.7「估計的位置」）／`gps` 現場定位／`district_centroid` 行政區中心（非實際位置） |
| `venue_status` | venues | `draft` 草稿（不公開）／`published` 已發佈／`temporarily_closed` 暫停營業／`permanently_closed` 已歇業（保留歷史）／`merged` 已合併 |
| `session_type` | venue_sessions | `morning_market` 早市／`evening_market` 黃昏市場／`night_market` 夜市／`weekend_fair` 假日市集／`temple_fair` 廟會／`daytime_market` 日間市場／`other` 其他 |
| `closure_reason` | venue_closures | `lunar_new_year` 春節／`typhoon` 颱風／`renovation` 整修／`festival` 節慶／`other` 其他 |
| `goods_scope` | stall_fee_plans | `any` 不限／`food` 熟食／`non_food` 非食品／`drink` 飲料／`other` 其他 |
| `stall_list_kind` | venue_stall_lists | `items` 逐攤營業項目（每一攤賣什麼）／`categories` 分類攤數（蔬菜幾攤、水產幾攤；20261211000002） |
| `fee_component` | stall_fee_components | `rent` 攤位租金／`management` 管理費／`cleaning` 清潔費／`electricity` 電費／`water` 水費／`association_dues` 自治會會費／`application` 報名費／`lottery` 抽籤費／`deposit` 押金／`commission` 抽成 |
| `fee_unit` | stall_fee_components | `per_operating_day` 每營業日／`per_calendar_day` 每日曆日／`per_week` 每週／`per_month` 每月／`per_quarter` 每季／`per_year` 每年／`per_event` 每檔／`per_kwh` 每度／`per_lamp` 每盞燈／`one_time` 一次性 |
| `recruitment_status` | recruitments | `not_announced` 尚未公告／`open` 招商中／`closed` 已截止／`full` 已額滿／`always_open` 常態招商 |
| `apply_method` | recruitments | `online_form` 線上表單／`phone` 電話／`onsite` 現場／`email` 電子郵件／`line` LINE（官方帳號）／`other` 其他 |
| `selection_method` | recruitments.selection | `first_come` 先到先得／`lottery` 抽籤／`tender` 標租／`invitation` 邀請制／`review` 書面審查 |
| `submission_op` | submissions | `create` 新增／`update` 修改／`close` 結束（歇業、時段或方案結束）／`report_error` 回報錯誤（只標記） |
| `submission_status` | submissions | `pending` 審核中／`approved` 已採用／`rejected` 未採用／`superseded` 已被取代／`conflict` 版本衝突／`needs_info` 需要補充 |
| `report_reason` | content_reports | `wrong_info` 資訊錯誤／`closed` 已歇業／`duplicate` 重複／`inappropriate` 不當內容／`privacy` 隱私／`copyright` 著作權／`other` 其他 |
| `report_status` | content_reports | `open` 待處理／`resolved` 已處理／`dismissed` 不成立 |
| `photo_rights` | photos | `own_photo` 自行拍攝／`licensed` 已授權／`official_provided` 官方提供／`unknown` 未知（永不公開） |
| `moderation_status` | photos | `pending` 待審／`approved` 通過／`rejected` 退回 |
| `person_consent` | photos | `none` 未取得（不公開）／`verbal` 口頭同意／`written` 書面同意 |
| `import_status` | import_batches | `uploaded` 已建立／`validated` 已驗證（目前沒有 RPC 會設這個值）／`applying` 套用中／`applied` 完成／`failed` 全部失敗 |
| `import_action` | import_rows | `insert` 新增／`update` 更新既有場地（只限 venues）／`skip` 略過 |

文字型「準 enum」：`freshness` ∈ `fresh`／`aging`／`stale`／`historical`；`search_places.kind` ∈ `county`／`district`／`venue`；`counties.region` ∈ north／central／south／east／islands。

---

## 5. RPC 與視圖

App 一律用 `supabase.rpc('名稱', {參數})` 或 `.from('視圖').select('明列欄位')`；**禁止 `select('*')`、禁止撈全表再過濾**（[CLAUDE.md](../CLAUDE.md) §5）。欄位層級授權下，事實表的 `select=*` 與不帶欄位的 `.insert().select()`（`return=representation`）會直接 401／403。

### 5.1 一覽

| 名稱 | 型態 | 誰能呼叫 | 用途 |
|---|---|---|---|
| `find_venues` | INVOKER | anon、登入者 | 「找攤位」主力查詢 |
| `search_venues` | INVOKER | anon、登入者 | 只搜場地（App 搜尋頁的「場地」組；縣市與鄉鎮在手機上搜，2026-12-04）；也回傳場地的別名、可以連暫停營業與已歇業的一起搜（2026-12-26）、招商狀態與截止日、場地說明（2026-12-30） |
| `search_places` | INVOKER | anon、登入者 | 縣市／鄉鎮／場地一起搜（舊版 App；新版只用 `search_venues`） |
| `venues_in_bbox` | INVOKER | anon、登入者 | 地圖可視範圍標記 |
| `venues_nearby` | INVOKER | anon、登入者 | 附近場地（KNN） |
| `get_venue_detail` | INVOKER | anon、登入者 | 場地頁一次讀完：場地、來源、營業時段、休市、攤位費、招商、可擺類別（§5.2、[ADR-0006 補充一](./adr/0006-offline-cache-and-request-control.md)） |
| `get_venue_stall_lists`、`search_stall_items` | INVOKER | anon、登入者 | 場地頁「攤位營業項目」、「我要賣什麼」查詢（§5.2、[ADR-0020](./adr/0020-stall-item-lists.md)） |
| `healthcheck` | DEFINER、唯讀 | anon、登入者、service_role | 外部保活排程 |
| `is_admin`／`has_role` | DEFINER | anon、登入者 | 權限判斷（RLS 也用；工作人員都要 aal2） |
| `my_roles` | DEFINER | 登入者 | App 決定是否顯示管理區、提示 MFA |
| `approve_submission`／`reject_submission` | DEFINER | 登入者（內部要求 aal2 的審核員或管理員；不能審自己的） | 審核投稿 |
| `admin_upsert_venue`、`admin_set_venue_location` | DEFINER | 登入者（內部要求 `is_admin()`） | 場地新增修改、拖曳 pin（Dashboard 用；App 的改位置用 `admin_update_venue_location`） |
| `admin_create_import_batch`、`admin_import_rows`、`admin_apply_import_batch`、`admin_get_import_batch`、`admin_resolve_import_row` | DEFINER | 同上 | CSV 匯入（Dashboard） |
| `admin_start_import`、`admin_list_import_batches`、`admin_cancel_import_batch` | DEFINER | 登入者（內部要求 `is_admin()`，`PT403`） | App 的 CSV 匯入（再加上 `admin_import_rows`、`admin_apply_import_batch`） |
| `admin_export_venues`、`admin_export_sessions`、`admin_export_fee_plans` | DEFINER | 登入者（內部要求 `is_admin()`，`PT403`） | App 的 CSV 匯出（分頁讀取，只讀） |
| `admin_export_overview`、`admin_export_county_summary` | DEFINER | 登入者（內部要求 `is_admin()`，`PT403`） | App 的 CSV 匯出：比對用的全部場地總表、縣市摘要（分頁讀取，只讀） |
| `admin_audit_log` | DEFINER | 同上 | 讀稽核紀錄 |
| `delete_my_account` | DEFINER | 登入者（本人） | 刪帳號 |
| `track_events` | DEFINER（會取鎖計數） | anon、登入者（**刻意公開**） | 匿名使用統計的唯一寫入入口（§6.13） |
| `admin_analytics_weekly`、`admin_analytics_export` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 統計週報、交叉驗證用匯出（§5.4） |
| `admin_create_venue`、`admin_dashboard_stats`、`admin_list_venues`、`admin_add_session`、`admin_replace_session`、`admin_add_fee_plan`、`admin_replace_fee_plan`、`admin_add_recruitment`、`admin_update_recruitment`、`admin_confirm_fact`、`admin_stale_facts`、`admin_update_venue`、`admin_fix_venue_typo`、`admin_update_venue_about`、`admin_set_venue_status`、`admin_publish_venues`、`admin_set_venue_operating_status`、`admin_delete_venue`、`admin_delete_fact`、`admin_add_closure`、`admin_delete_closure`、`admin_update_venue_location`、`admin_accept_venue_location`、`admin_venue_district_options`、`admin_set_venue_district`、`admin_reclassify_legal_basis`、`admin_reclassify_venue_kind` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | App「新增場地」（自動建來源）、管理首頁的上線門檻統計、場地清單（三項缺什麼）、新增與修改／結束營業時段、新增與修改攤位費（改價／更正）、新增與更新招商、仍正確、待更新清單、修改基本資料（含只改錯字）、別名與簡介、發佈／改回草稿、一次發佈草稿、下架（暫停營業／已歇業／恢復營業、刪除建錯的場地）、刪除建錯的營業時段／攤位費方案／招商、新增與取消休市、改位置、位置沒錯與改行政區（§5.4、[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md)）；只調整合法性分類（私人場地↔民有市場、待驗證的公有市場→民有市場、待驗證的合法夜市或攤販集中區→合法性未查證，Claude 的寫入包用，[ADR-0018](./adr/0018-private-market-legal-basis.md)、[ADR-0021 補充一、補充十三](./adr/0021-inclusion-standard-unknown-legal.md)） |
| `admin_put_stall_lists` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 寫入一份資料集的場地攤位清單（Claude 的寫入包用，§3.15、[ADR-0020](./adr/0020-stall-item-lists.md)） |
| `admin_put_recruitments` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 寫入同一份公告裡多個場地的招商，也可以把舊公告寫的那一筆換掉（Claude 的寫入包用，§3.7、[ADR-0017](./adr/0017-direct-data-writes.md) 補充二十、三十） |
| `admin_put_closures` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 把同一份公告的一組休市日寫到好幾個場地（Claude 的寫入包用，§5.4、[ADR-0017](./adr/0017-direct-data-writes.md) 補充四十一） |
| `admin_end_fee_plan` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 結束還沒有人查證過的攤位費方案（Claude 的寫入包換新版時用，§5.4、[ADR-0017](./adr/0017-direct-data-writes.md) 補充三十） |
| `admin_mark_venue_closed` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 把還沒有人查證過的公開場地標成「已歇業」（Claude 的寫入包用，§5.4、[ADR-0017](./adr/0017-direct-data-writes.md) 補充二十六） |
| `admin_mark_venue_paused` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 把還沒有人查證過的場地標成「暫停營業」，或改回營業中（Claude 的寫入包用，§5.4、[ADR-0017](./adr/0017-direct-data-writes.md) 補充四十二） |
| `admin_fill_venue_contact` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 補上場地空白的管理單位與電話，不算重新確認（Claude 的寫入包用，§5.4、[ADR-0017](./adr/0017-direct-data-writes.md) 補充二十九） |
| `admin_correct_venue_phone` | DEFINER | 登入者（內部要求 `is_admin()`，否則 `PT403`） | 改正寫入包自己寫錯的電話，不算重新確認（Claude 的寫入包用，§5.4、[ADR-0017](./adr/0017-direct-data-writes.md) 補充三十四） |
| `freshness_of`、`recruitment_effective_status`、`recruitment_last_day`、`venue_operating_days_per_month`、`stall_fee_daily_estimate`、`venue_daily_fee_range`、`taipei_today`、`normalize_zh`、`road_number_forms`、`gen_short_id`、`is_valid_recurrence`、`assert_text_array_param` | 輔助（INVOKER） | anon、登入者 | 視圖、約束、RPC 內部使用；也可直接呼叫 |
| `photo_object_is_public(name)` | DEFINER、STABLE | anon、登入者 | photos-public 的 Storage 讀取政策用（只回答「這個檔案現在是否公開」） |
| `storage_pending_upload_ok(name)` | DEFINER（會取鎖計數） | 登入者 | photos-pending 的 Storage 上傳政策用 |

管理類 RPC 都 `revoke execute from public, anon`，只授權 authenticated 與 service_role；函式第一行自行檢查角色。Storage 政策用的兩個 DEFINER 函式也會出現在 `/rest/v1/rpc/` 下，直接呼叫無害。

### 5.2 查詢 RPC

#### `find_venues`

```sql
public.find_venues(
  p_lng double precision default null,
  p_lat double precision default null,
  p_radius_km numeric default null,
  p_weekday smallint default null,          -- ISO 1=週一 … 7=週日
  p_session_types text[] default null,
  p_max_daily_fee integer default null,
  p_goods text[] default null,
  p_recruiting_only boolean default false,
  p_county_code text default null,
  p_district_code text default null,
  p_include_unknown_legal boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_by_area boolean default false           -- 先照縣市、鄉鎮市區排（20261226000011）
) returns table (
  id uuid, short_id text, name text, venue_kind venue_kind, legal_basis legal_basis,
  district_code text, district_name text, county_code text, county_name text,
  lng double precision, lat double precision, distance_m double precision,
  session_types text[], weekdays smallint[],
  daily_fee_min integer, daily_fee_max integer, has_commission boolean,
  recruitment_status text, verification_level verification_level,
  verified_at timestamptz, freshness text, is_demo boolean,
  has_fee_plan boolean, fee_goods_limited boolean,
  recruitment_last_day date,
  description text                         -- 場地說明（20261227000005）
)
```

| 參數 | 規則 |
|---|---|
| 範圍 | 只回 `published`、未刪除；`legal_basis = 'unknown'` 預設排除（`p_include_unknown_legal = true` 才含）。App 每次都明確送這個參數：找攤位平常送 `true`，打開「只看合法性已查證」才送 `false`（2026-12-24 起，ADR-0021 補充八；首頁的場地清單與縣市頁的地圖標記一直送 `true`） |
| `p_lng`／`p_lat` | 兩個要一起給；WGS84 範圍內（不限臺灣）；給了就依距離排序，`distance_m` 為公尺 |
| `p_radius_km` | 需要座標、須 > 0；超過 300 km 一律當 300 km（不報錯，Mock 的 `findVenues` 同樣限制）；不給半徑＝不限距離但仍依距離排序 |
| `p_weekday` | 有「目前或未來有效」時段在該日營業：weekly 的 `byday` 含該日；daily 且 `except_byday` 不含該日。**農曆、不定期不算** |
| `p_session_types` | 時段類型；**與星期必須落在同一個時段**（例「週日的夜市」）。空陣列＝不篩 |
| `p_max_daily_fee` | 比對場地現行方案每營業日估算的 **min** ≤ 上限；無法估算者排除（§6.3；含租金按檔等無法換算的場地） |
| `p_goods` | `goods_categories` 代碼；選大類含子類，選子類也符合只標大類的場地。空陣列＝不篩 |
| `p_recruiting_only` | 有實際狀態為 open 或 always_open 的招商（§6.5） |
| `p_county_code`／`p_district_code` | 行政區篩選（App 的「縣市」篩選；不選＝全台，和半徑同時給時兩個都要符合。2026-12-10 前 App 沒定位時固定送 `66000`，[ADR-0019](./adr/0019-nationwide-open.md)）；必須是 5／8 碼數字，否則 `22023` |
| 陣列參數上限 | `p_session_types`、`p_goods` 各 ≤ 50 個值、每個 ≤ 64 字（`assert_text_array_param`），否則 `22023` |
| `p_limit`／`p_offset` | limit 夾在 1–50；offset 夾在 0–10000 |
| `p_by_area` | `true`＝先照縣市（`counties.sort_order`，和 App 地圖資產的順序相同）、再照鄉鎮市區代碼，同一區裡才照下一列的順序。給首頁的清單用（依縣市、鄉鎮市區分組）：一頁接一頁就是照縣市往下列（[20261226000011](../supabase/migrations/20261226000011_recruitment_last_day_by_area.sql)）。App 要照縣市排才送這個參數 |
| 排序 | 有座標：距離 → 名稱 → id。沒座標：分四段（0 現在能報名〔open、always_open 的實際狀態〕、1 有攤位費〔同 `has_fee_plan`〕、2 知道每週哪幾天營業〔同 `weekdays` 有值〕、3 其他）→ 招商最後一天由近到遠（沒有截止日的在後）→ 名稱 → id（[20261227000001](../supabase/migrations/20261227000001_find_order_card_weekdays.sql)；前端同一套規則 `src/lib/venueOrder.ts`）。「哪些場地有」三份清單先各算一次再對，不是每個候選場地查三次；有座標時不算。名稱固定用 Unicode 字碼順序（`collate "C"`，[20261204000006](../supabase/migrations/20261204000006_find_venues_name_order.sql)）：資料庫預設排序規則因主機而異（en_US 會忽略空白、大小寫不分），與 App 的 Mock 排序對不起來 |
| 回傳 | `weekdays`＝weekly∪daily 推得的營業星期（農曆／不定期不列）；`daily_fee_*`＝現行方案估算的 min 的最小值／max 的最大值（無法估算的方案略過，全部無法估算＝null；§6.3）；`has_commission`＝任一現行方案有**以百分比計價**的 `commission`（`pct_min` 有值；金額計價的 commission 不算，[ADR-0010](./adr/0010-fee-estimate-rule.md)）；`recruitment_status`＝實際狀態（優先序同 §5.6）；`freshness` 用 `venue_core`；`has_fee_plan`＝場地頁列得出至少一個攤位費方案（未刪除、還沒結束：目前有效或未來生效，和 App 的 `publicFeePlans` 同一條線；和算不算得出金額無關，[20261225000006](../supabase/migrations/20261225000006_has_fee_plan.sql)）；`fee_goods_limited`＝目前有效的方案全部限定品項（沒有一個 `goods_scope = 'any'`；還沒開始、已結束、已刪除的不看，沒有現行方案＝false，和 App 的 `isFeeGoodsLimited` 同一條線，[20261226000010](../supabase/migrations/20261226000010_fee_goods_limited.sql)）；`recruitment_last_day`＝招商中的最後一天（§6.5，20261226000011）；`description`＝場地說明，和 `v_venue_cards` 同一個值、沒有是 null（[20261227000005](../supabase/migrations/20261227000005_find_venue_description.sql)）：卡片寫第一句，例「市場正在改建」。回傳欄位變了不能用 `create or replace`，這四支 migration 都是先 `drop function` 再建（同一個交易），權限與註解一併重寫 |
| 錯誤 `22023` | lng／lat 只給一個、座標超出 WGS84、半徑沒座標或 ≤ 0、星期不在 1–7、費用上限 < 0、代碼格式錯、陣列超過上限 |
| 費用篩選的成本（已知、P1 接受） | 有 `p_max_daily_fee` 時對每個候選場地逐一以 plpgsql 估算（O(候選數)）。本機實測 3,000 個 published 場地（anon）：不篩費用約 40–55 ms、篩費用約 0.65–0.80 s（約 15–20 倍）、加 5 km 半徑仍約 0.55 s。原本寫「全國擴充前」改成預先計算（venues 加 `daily_fee_min／max`、`has_commission`，由攤位費與時段 trigger 維護，或每日 refresh 的 materialized view）。2026-12-10 全國開放時重新評估（[ADR-0019](./adr/0019-nationwide-open.md)）：預計公開場地約 1,000–1,500 個，照上面的實測與候選數成正比推估約 0.2–0.4 s（沒實測），先不做；**公開場地超過 2,000 個或實測篩攤位費超過 1 s 就做**。在那之前 limit／offset／半徑上限不可放寬 |

#### `search_places`

```sql
public.search_places(q text, p_county_code text default null, p_limit int default 20)
returns table (kind text, id_or_code text, title text, subtitle text,
               lng double precision, lat double precision, rank int, legal_basis legal_basis)
```

- `q` **≤ 100 字**（正規化前計算，超過 `22023`；App 先去空白並截到 100 字，`src/lib/searchQuery.ts`）；`p_county_code` 必須是 5 碼數字（`22023`）。
- `q` 再 `normalize_zh`（台／臺互通、去空白標點）；空字串回 0 筆。
- 比對：縣市（名稱、短名、英文、別名）、鄉鎮（名稱、「縣市＋區」、「短名＋區」、英文、別名）、場地（`search_norm` 包含，只限 published）。
- `rank`：1 完全符合、2 開頭符合、3 包含。排序：rank → 縣市 > 鄉鎮 > 場地 → 縣市 sort_order → 標題長度。
- `id_or_code`：縣市／鄉鎮為代碼、場地為 uuid；`legal_basis` 只有場地列有值（其他為 null，最後一欄）。
- `p_limit` 夾在 1–50。
- **App 不再用它搜場地**（2026-12-04 起改用下面的 `search_venues`）：縣市、鄉鎮排在場地前面，常見字（「市」「區」）的前 50 筆全是縣市與區名，App 只取場地時一個都拿不到。保留給舊版 App。

#### `search_venues`

```sql
public.search_venues(q text, p_county_code text default null, p_limit int default 20,
                     p_include_closed boolean default false)
returns table (id uuid, title text, subtitle text,
               lng double precision, lat double precision, rank int, is_demo boolean, aliases text[],
               status venue_status, recruitment_status text, recruitment_last_day date, description text)
```

- 只搜場地（migration `20261204000005`）。App 的「縣市」「鄉鎮市區」兩組在手機上用地圖資料搜尋（離線也能搜），只向伺服器要場地。
- rank 1–3 的條件和 `search_places` 的場地部分相同（測試 21 逐一比對）：`normalize_zh`；published 且未刪除；`search_norm`（名稱｜別名｜地址）包含關鍵字；`rank` 1＝名稱或別名完全符合、2＝名稱開頭、3＝其他包含。
- **拆解比對**（migration `20261211000004`，2026-12-11；攤販打的是平常的叫法，名稱是清冊寫法）：rank 1–3 都不符合的場地再拆開關鍵字找。開頭是縣市或鄉鎮市區名（全名、簡稱、縣市別名如「臺北縣」、縣市名＋區名），剩下的字（≥ 2 字）只在那個縣市／區裡找名稱、別名、地址；結尾是「夜市」（「觀光」不計）或「市場」（「公有」「民有」「零售」不計），前面的字在夜市類／市場類場地的名稱或別名裡找（不比地址；沒有縣市／區時前面至少 2 字）。符合的 rank 4；只符合「那個縣市／區的夜市或市場」（「台中夜市」「新化市場」的新化區其他市場）rank 5。完整規則、例子與放棄的做法寫在 migration 開頭。
- **縣市名去掉市／縣**（migration `20261213000001`，2026-12-13）：開頭的縣市名多認一種寫法——官方全名（≥ 3 字）去掉最後的「市」或「縣」。新竹市、新竹縣、嘉義市、嘉義縣的簡稱就是全名（連江縣的是「馬祖」），原本「新竹竹蓮市場」「嘉義文化路夜市」拆不開、0 筆。「新竹」「嘉義」同時是市和縣的開頭，兩個縣市都找（縣市排序在前的先列）。只拿官方全名去字、舊名不去：「臺北縣」去字是「臺北」，會把「台北…」拆到新北市（共用案例「台北新莊第一市場」要是 0 筆）。其他部分和 `20261211000004` 相同；示意資料模式同一條規則在 `countyStem`（`src/lib/venueSearch.ts`）。
- **路名數字的兩種寫法**（migration `20261225000003`，2026-12-25）：`q` 正規化後交給 `road_number_forms` 換出每一種寫法（三段↔3段、大墩11街↔大墩十一街、第1市場↔第一市場；§6.10），rank 1–5 的每一種比對都用全部寫法一起比，任一種符合就算。沒有這種數字的關鍵字只有 1 種寫法。只換關鍵字、不改 `normalize_zh`：`search_norm` 與唯一索引都不用重算，「西園路二」這種還沒打到「段」的也照樣找得到。
- **多四種結尾與攤集區**（同一支 migration）：拆解比對的結尾改成對照表，多「市集」「花市」「玉市」「漁市」（前面的「假日、週末、周末、觀光、創意、文創、農夫、農民、小農、有機」不計）。除了「夜市」，其他結尾前面有字時也找名稱或別名有那幾個字的市集場地（`fair_ground`：攤集區、攤販集中場、漁港直銷中心）；名稱或別名沒寫「市場」「市集」這兩個字的只是「可能是」→ rank 5，不會插到原本結果的前面。前面沒字時（「鳳山市場」＝鳳山區＋市場）照舊只列市場，不把那一區的攤集區全列出來。
- **營業時段、其他叫法、撞字**（migration `20261226000002`，2026-12-26）：
  - 結尾對照表 12 列：夜市、早市、黃昏市場、市場、菜市場／傳統市場、市集、花市、玉市、漁市、集中場／集中區／攤集區、直銷中心／賣場、商場。一個關鍵字可以同時符合兩列（「…黃昏市場」也是「…市場」），取最前面的 rank。
  - 「夜市」「早市」「黃昏市場」看營業時段（沒刪除、還沒結束的；和 `v_venue_cards.session_types` 相同）：有那種時段 → rank 4。名稱有前面那幾個字的市場、攤集區，沒有時段資料或只有日間市場時段 → rank 5（可能是）；已經知道是別種時段的不列。只打縣市或區名（「台中早市」）只列確定有那種時段的，rank 5。
  - 比前面的字之前，名稱和關鍵字都先把「集中區」換成「集中場」、在「市場」前面加空白：「中區」不會比到「…攤販集中區」裡面，「新市」不會比到「大新市場」裡面。rank 1–3 的整串包含不受影響。
  - 縣市／區名後面緊接「路、街、巷、弄、大道」時是路名，不拆。
  - 最後多一欄 `aliases`（場地的全部別名，沒有是空陣列）：App 用它寫「又稱「…」」（APP_SPEC §4.6）。回傳欄位變多要先 `drop function` 再建；舊版 App 用欄名讀，不受影響。
- **暫停營業、已歇業的也搜得到**（migration `20261226000008`，2026-12-26；[ADR-0014 補充二十七](./adr/0014-admin-create-venue-and-dashboard.md)）：
  - `p_include_closed = true` 時連 `temporarily_closed`、`permanently_closed` 的也比對（規則和營業中的一樣），**一律排在全部營業中的後面**——名稱完全符合也一樣，也因此不會把營業中的擠出 `p_limit`。`status` 說是哪一種，App 用它標「暫停營業」「已歇業」。
  - 只打縣市或區名＋「夜市」「市場」（rank 5 的「那裡所有的」）是在找現在能去的地方：不列。要打得出名字、別名或地址才列；名稱本身就有那個地名的算打得出名字（「虎尾市場」會列出重建中的「虎尾第三公有零售市場」）。
  - 預設 `false`（null 也是）＝和以前一樣只有營業中的：舊版 App 不帶這個參數、也不會標狀態，直接多列出來會讓人白跑。
  - 草稿、已合併、已刪除的不管哪一種身分、有沒有帶都不列。
- **招商狀態、截止日、場地說明**（migration `20261230000001`，2026-12-30）：最後多三欄 `recruitment_status`、`recruitment_last_day`、`description`，和 `v_venue_cards` 同一個值（測試 21 比對），搜尋結果不用點進去就看得到哪一個在招攤位。先排好、取到 `p_limit` 才算招商，只算要回傳的那幾筆。暫停營業、已歇業的照樣給，要不要寫由 App 決定（`src/lib/venueRow.ts`）。比對、拆解與排序不變。
- 排序：營業中的在前、rank、縣市 sort_order、名稱字數、名稱（字碼順序 `collate "C"`：CI 的 en_US 不分大小寫、本機 C.UTF-8 分，2026-12-11 起兩邊相同）、id。
- 示意資料模式的 `src/lib/venueSearch.ts` 是同一套規則：共用案例 `src/lib/__tests__/fixtures/search_cases.json`（48 個場地、125 個查詢、20 個數字寫法）由 Jest 與測試 22 各跑一次（`npm run db:gen-search` 嵌入 SQL，Jest 檢查兩邊同步）。App 的 `rank` 是 DB 減 1（0–4，`supabaseMappers`）。
- `subtitle`＝縣市名＋區名（例：臺中市東區），同名的區分得出縣市；`is_demo` 給畫面標「示意」。
- 上限同 `search_places`：`q` ≤ 100 字（正規化前，`22023`）、`p_county_code` 5 碼（`22023`）、`p_limit` 夾在 1–50（預設 20）。

#### `venues_in_bbox`

```sql
public.venues_in_bbox(min_lng double precision, min_lat double precision,
                      max_lng double precision, max_lat double precision,
                      p_session_types text[] default null, p_limit int default 300)
returns table (id uuid, short_id text, name text, venue_kind venue_kind, legal_basis legal_basis,
               lng double precision, lat double precision, session_types text[])
```

- 只回 published；min／max 寫反會自動校正；依距 bbox 中心排序。
- `p_session_types`：有任一類型就算（不看星期）；≤ 50 個值、每個 ≤ 64 字（`22023`）。`p_limit` 夾在 1–**300**（預設 300；App 也夾到 ≤ 300，畫面標記上限 150，見 [APP_SPEC §4.3](./APP_SPEC.md)）。

#### `venues_nearby`

```sql
public.venues_nearby(p_lng double precision, p_lat double precision,
                     p_radius_m int default 5000, p_limit int default 50)
returns table (id uuid, short_id text, name text, venue_kind venue_kind, legal_basis legal_basis,
               lng double precision, lat double precision, session_types text[], distance_m double precision)
```

- 只回 published；KNN 排序；半徑夾在 1 m–100 km；`p_limit` 夾在 1–200。

#### `get_venue_detail`（20261226000004、20261226000006、20261226000010、20261226000011、20261227000004，[ADR-0006 補充一、補充二](./adr/0006-offline-cache-and-request-control.md)）

```sql
public.get_venue_detail(p_ref text) returns jsonb   -- p_ref：uuid 或 short_id；找不到、看不到都是 null
  -- {"venue":{…},"source":{…}|null,"sessions":[…],"closures":[…],"fee_plans":[…],"recruitments":[…],"goods":[…]}
```

- 場地頁原本要送 7 個請求（先讀場地、再讀其他 6 個），改成 1 個。每一段的鍵名和內容，與直接查 `v_venue_cards`、`venue_sessions`、`venue_closures`、`stall_fee_plans`（含 `components`）、`recruitments`、`goods_categories`（`goods`）、`data_sources`（`source`）一樣，只給 App 有讀的欄位；沒有資料的段落是空陣列。
- `venue` 比 `v_venue_cards` 多一個 `location_accuracy_m`（20261227000004）：推估的位置才有，其他是 null。只有場地頁和分享文字用得到（寫攤位可能在周圍多遠，[ADR-0014 補充三十四](./adr/0014-admin-create-venue-and-dashboard.md)），所以不加進每張卡片都要帶的視圖。
- `SECURITY INVOKER`：看得到哪些場地與欄位照 RLS 與欄位層級權限（草稿只有審核員、管理員看得到；暫停營業、已歇業照樣回傳；已刪除的時段、攤位費、招商不列）。
- 順序：時段依開始時間、沒有的在最後；休市只給還沒結束的，由近到遠最多 60 段；攤位費依確認時間新到舊、沒確認過的在最後；費用項目依種類；招商依建立先後；可擺類別依排序。時段與攤位費同值再依建立先後。
- 休市只給還沒結束的（20261226000006 起；以前由新到舊給 20 筆，整年的休市日寫進來以後，近的反而讀不到）：場地頁列今天起 60 天內的，場地管理頁列全部，兩邊都不列已經結束的。上限 60 段：一整年約 30 段，留到兩年份。沒有開始日的排最前面。
- `p_ref` 不是這兩種寫法、超過 64 字、不存在 → `null`，不丟錯（畫面寫「找不到這個場地」）。
- **要多讀一個欄位**：先寫 migration 重建這支函式（欄位要先對 anon 開放）、補測試 43 的欄位清單並部署，再推讀它的 App。Jest `venueDetailContract.test.ts` 會拿測試 43 的欄位清單和 App 實際讀的欄位比對，只改一邊會失敗。

#### `get_venue_stall_lists`、`search_stall_items`（20261211000002、20261231000001，[ADR-0020](./adr/0020-stall-item-lists.md)）

```sql
public.get_venue_stall_lists(p_venue_id uuid) returns jsonb
  -- [{"id","kind","is_complete","as_of","total_stalls","vacant_stalls","verification_level","verified_at",
  --   "dataset_url","source":{"title","publisher","url","license","attribution_text","retrieved_at"},
  --   "items":[{"label","stall_count"}]}]
public.search_stall_items(p_query text, p_county_code text default null, p_limit int default 30) returns jsonb
  -- {"sold":{"total","recruiting","venues":[…]},"not_listed":{…},"unknown":{…},"no_data":n,"coverage":[{"county_code","venues"}]}
  -- venues：{"venue_id","short_id","name","district_code","status","is_demo","description","recruitment_status","recruitment_last_day",
  --          "list":{"kind","is_complete","as_of","total_stalls","vacant_stalls"},"matched_stalls","matched_items":[{"label","stall_count"}]}
```

- `get_venue_stall_lists`：逐攤清單在前、資料日期新的在前；營業項目依攤數多到少、同數依字碼。RLS 決定看得到哪些。
- `search_stall_items`：查詢字正規化後和 `label_norm` 做子字串比對（台／臺、全半形、空白標點對齊）。
  - 每份清單各自判斷：有符合 → 有人賣；完整的逐攤清單沒有 → 清冊上沒有；分類攤數或不完整的清單沒有 → 判斷不了。
  - 每個場地挑「判斷得出來的清單裡資料日期最新的一份」（同一天有符合的優先、再來逐攤清單）；全部判斷不了 → `unknown`。
  - `not_listed` 是「清冊上沒有人賣」，不是「確定沒人賣」；`no_data` 是範圍內還沒有任何清單的場地數，不是「沒人賣」。
  - 只看公開、營業中或暫停營業的場地。`sold` 依符合的攤數多到少；`not_listed`、`unknown` 現在能報名的在前（快截止的先，沒有截止日的在後），再依總攤數多到少（`not_listed`）或名稱（`unknown`）。
  - 每組最多 `p_limit`（1–50）筆。`total`（全部幾個）、`recruiting`（現在能報名的幾個）都是整組的數量，不是列出來的。
  - 現在能報名＝`published`，而且招商是 `open` 或 `always_open`；暫停營業的不算（招商狀態照樣給）。招商狀態、最後一天的算法和 `v_venue_cards` 相同：好幾筆招商時狀態取能報名的，最後一天取最早截止的。
  - 參數：查詢字原文 ≤ 100 字、正規化後 1–40 字；縣市 5 碼或 null（全國）。錯了 `PT400`。

#### `healthcheck`

```sql
public.healthcheck() returns jsonb   -- {"now": 伺服器時間, "counties": 22}
```

- SECURITY DEFINER、STABLE（唯讀）；外部排程 `POST /rest/v1/rpc/healthcheck` 帶 anon key。`counties` ≠ 22 代表 seed 01 沒載或資料庫異常。

> 本機效能（P1 示意資料量，僅供參考）：`find_venues` 冷啟約 28 ms、之後約 7 ms、全篩選約 17 ms；`search_places` 約 14 ms（`normalize_zh` 改 plpgsql 後）；`venues_in_bbox` 約 1.3 ms；`venues_nearby` 約 0.8 ms；`healthcheck` 約 0.3 ms。3,000 筆場地的 `find_venues` 數字見上表「費用篩選的成本」。沒有座標時分四段排（20261227000001）在正式資料的副本上（公開 1,160 個場地）：第一頁從約 10 ms 變成約 19 ms，有座標時從 10–19 ms 變成 15–21 ms；`v_venue_cards` 多算 `weekdays`，鄉鎮市區清單從約 5 ms 變成約 7 ms。

### 5.3 權限 RPC

| 函式 | 回傳 | 語意 |
|---|---|---|
| `is_admin()` | boolean | 有 admin 角色 **且** `private.staff_mfa_ok()`（JWT `aal = 'aal2'`，或 `app_settings.admin_require_mfa` 明確為 JSON `false`） |
| `has_role(p_role text)` | boolean | `'admin'` → 等於 `is_admin()`；其他角色 →（有該角色列 **且** `staff_mfa_ok()`）**或** `is_admin()`。**所有工作人員都要 aal2**：aal1 的審核員沒有任何審核權限；admin 沒過 MFA 也不會因 admin 身分得到 moderator 權限 |
| `my_roles()` | jsonb | `{"roles":["admin",…], "aal":"aal1", "admin_requires_mfa":true, "is_admin":false, "is_moderator":false}`；`roles` 是角色表原始內容（不論 MFA），判斷權限仍以 `is_admin`／`is_moderator` 為準；`admin_requires_mfa`（名稱沿用）＝工作人員（admin 與 moderator）是否需要 aal2。anon 不能呼叫 |

### 5.4 審核、管理、匯入、帳號 RPC

全部 SECURITY DEFINER；`admin_*` 不是 `is_admin()`（含沒過 aal2）一律 `42501`（例外：後來新增的 `admin_analytics_*`、`admin_create_venue`、`admin_dashboard_stats`、`admin_list_venues`、`admin_add_session`、`admin_replace_session`、`admin_add_fee_plan`、`admin_replace_fee_plan`、`admin_add_recruitment`、`admin_update_recruitment`、`admin_confirm_fact`、`admin_stale_facts`、`admin_update_venue`、`admin_fix_venue_typo`、`admin_update_venue_about`、`admin_set_venue_status`、`admin_publish_venues`、`admin_set_venue_operating_status`、`admin_delete_venue`、`admin_delete_fact`、`admin_add_closure`、`admin_delete_closure`、`admin_update_venue_location`、`admin_accept_venue_location`、`admin_venue_district_options`、`admin_set_venue_district`、`admin_start_import`、`admin_list_import_batches`、`admin_cancel_import_batch`、`admin_export_venues`、`admin_export_sessions`、`admin_export_fee_plans`、`admin_put_stall_lists`、`admin_put_recruitments`、`admin_mark_venue_closed`、`admin_fill_venue_contact`、`admin_correct_venue_phone`、`admin_end_fee_plan` 用 `PT403`，照 [.claude/rules/database.md](../.claude/rules/database.md)「用戶端錯誤用 `PT4xx`」）。找不到一律 `PT404`、狀態不允許一律 `PT409`（§5.7）。

| 簽章 | 回傳 | 重點 |
|---|---|---|
| `approve_submission(p_id uuid, p_overrides jsonb default '{}')` | 核准：`{"status":"approved","submission_id","target_table","target_id","version","applied"}`；衝突：`{"status":"conflict","submission_id","target_table","target_id","base_version","current_version","diff":{"欄位":{"current","proposed"}}}` | aal2 的審核員或管理員；**不能核准自己的投稿**（`42501`，admin 也一樣）；只能核准 pending／needs_info（否則 `PT409`）；目標（或所屬場地）已變草稿／刪除 → `PT409`（請改用駁回）。`p_overrides` 可改白名單欄位，另可帶 `verification_level`（預設 community_reported；設成 `official_confirmed`／`staff_verified` **只限 admin**，否則 `42501`）與 `legal_basis`（只限 venues，否則 `22023`；**只限 admin**，否則 `42501`）。流程見 §6.6 |
| `reject_submission(p_id uuid, p_note text)` | `{"status":"rejected","submission_id"}` | aal2 的審核員或管理員；不能駁回自己的投稿（`42501`）；只能駁回 pending／needs_info／conflict（否則 `PT409`）；找不到 `PT404` |
| `admin_upsert_venue(payload jsonb)` | `{"id","short_id","version","district_code","district_source","needs_review","status","created"}` | `payload.id` 存在→更新，否則新增（可指定 id）；可帶 `version` 樂觀鎖（不符 `PT409`）；`lng`＋`lat` 必須同時給且在臺灣 1 km 內（`22023`）；只給 `district_code` 沒給 `district_source` → 視為 manual。新增需 `name`、`lng`、`lat`。允許鍵：id、version、lng、lat、name、aliases、venue_kind、legal_basis、parent_venue_id、address、location_method、location_accuracy_m、description、manager_org、contact_phone、website_url、social_url、status、merged_into_id、needs_review、is_demo、source_id、verification_level、verified_at、district_code、district_source、deleted_at、deleted_reason |
| `admin_set_venue_location(p_venue_id uuid, p_lng double precision, p_lat double precision, p_method location_method default 'pin')` | `{"id","version","district_code","district_source","needs_review","lng","lat"}` | 臺灣 1 km 外 `22023`；找不到 `PT404`；`district_source = manual` 的場地不會改區。Dashboard 用（沒有版本號、已刪除與合併的也會改）；App 的改位置用 `admin_update_venue_location` |
| `admin_create_import_batch(p_entity_type text, p_source_id uuid default null, p_file_name text default null)` | 批次 uuid | entity_type ∈ venues／venue_sessions／stall_fee_plans（`22023`）；攤位費批次必須有來源（`22023`）；來源不存在 `PT404` |
| `admin_import_rows(p_batch_id uuid, p_rows jsonb)` | integer（寫入列數） | 陣列 1–200 個元素（超過 `22023`）；元素格式見 §6.7；row_no 重複 `23505`；批次不存在 `PT404`；批次已 applied／failed `PT409` |
| `admin_apply_import_batch(p_batch_id uuid, p_max_rows int default 200)` | `{"processed","applied","errors","remaining","batch_status"}` | 每次最多 200 列；單列錯誤記錄後略過；重複呼叫直到 `remaining = 0`；批次不存在 `PT404`、已完成 `PT409`。20261203000014 換掉：場地文字欄位先檢查（中文錯誤列）、同區同名不再是英文錯誤（§6.7）。20261204000002 換掉：時段、攤位費改走 App 表單同一套檢查、重複檢查與場地鎖，場地可以用代碼或名稱（＋行政區）指定；取鎖逾時、deadlock 整次呼叫失敗（不記成錯誤列，重送就好）（§6.7） |
| `admin_get_import_batch(p_batch_id uuid, p_error_limit integer default 200)` | `{"id","entity_type","file_name","source_id","status","total_rows","applied_rows","error_rows","pending_rows","created_at","updated_at","errors":[{"row_no","action","match_venue_id","error"}]}` | errors 依列號、最多 500 筆 |
| `admin_resolve_import_row(p_batch_id uuid, p_row_no integer, p_action import_action, p_match_venue_id uuid default null)` | `{"batch_id","row_no","action","match_venue_id","batch_status"}` | 清除該列 error；applied／failed 批次改回 applying；已處理的列 `PT409`；批次、列或場地不存在 `PT404`；`update` 只限 venues 批次且需場地 |
| `admin_start_import(p_entity_type text, p_file_name text, p_source jsonb)` | `{"batch_id","source_id","entity_type","file_name","status":"uploaded"}` | App 開始匯入：同一交易建資料來源與批次（`owns_source = true`、上傳者＝自己）。`p_source` 只能有 kind／title／publisher／url（都要是文字或 null）：kind ∈ gov_open_data／organizer_notice／official_site／other；營業時段、攤位費另外收 news（新聞報導，20261226000009 起，[ADR-0017](./adr/0017-direct-data-writes.md) 補充四十三；場地用 news 是 `PT400`）；title 必填、≤ 200 字；publisher ≤ 100 字（gov_open_data、news 必填）；url 照 `is_safe_https_url`（gov_open_data、official_site、news 必填）；名稱、發布單位、檔名不能有換行等控制字元；檔名 ≤ 200 字；全部去頭尾空白（含全形），空的存 null。gov_open_data → `ogdl_tw_v1`＋出處文字「發布機關「資料名稱」，依政府資料開放授權條款第1版提供」＋可再散布；其他 → `fact_only`、沒有出處文字。參數錯誤 `PT400` |
| `admin_list_import_batches(p_limit integer default 10)` | 陣列，新到舊：`{"id","entity_type","file_name","status","source_title","total_rows","applied_rows","skipped_rows","error_rows","pending_rows","created_at","updated_at"}` | App「最近的匯入」。筆數 1–50（否則 `PT400`）；列數即時從列算（不讀批次上存的統計）；不回傳上傳者 |
| `admin_cancel_import_batch(p_batch_id uuid)` | `{"batch_id","result","skipped_rows","batch_status"}` | App「放棄這次匯入」。還沒有任何一列處理過（只處理過錯誤列也算）→ 批次與列刪掉，`owns_source` 且沒有其他批次、資料用到的來源也刪（result＝deleted、batch_status＝null）；有列處理過 → 還沒處理的列標成 skip、從列重算統計、批次結束（0 列新增又有錯 → failed，其他 → applied；result＝stopped）。缺 id `PT400`、不存在 `PT404`、已 applied／failed `PT409` |
| `admin_export_venues(p_after text default null, p_limit integer default 500)`、`admin_export_sessions(…)`、`admin_export_fee_plans(…)` | `{"rows":[…],"next":文字或 null,"total":整數}` | App「CSV 匯出」（20261204000001）。只讀；需 `is_admin()`（`PT403`）；每頁 1–500 筆、`p_after`（上一頁回傳的 `next`）1–200 字，否則 `PT400`。排序鍵分頁（keyset，`collate "C"`）：場地＝行政區代碼:場地代碼；時段＝…:開始時間（沒填排最後）:時段類型順序:id；攤位費＝…:適用起日（舊的在前）:id。不含已刪除、已合併、示意場地（與它們的時段、攤位費）及已刪除的時段、方案；草稿、暫停營業、已歇業、已結束的都匯出。場地列：`short_id, name, venue_kind, legal_basis, address, manager_org, contact_phone`（20261204000003 起）`, lng, lat`（小數 6 位）`, aliases`（陣列）`, website_url, social_url, county_name, district_name, status, verification_level, verified_on`（台灣日期）`, source_title, source_url`；時段列：`venue_short_id, venue_name, district_name, session_type, recurrence, opens_at, closes_at`（HH:MM）`, valid_from`（含）`, valid_until`（不含）`, note, verification_level, verified_on, source_title, source_url`；攤位費列：一個方案一列＋`components`（`component, amount_min, amount_max, pct_min, pct_max, unit, refundable, note`，照費用項目定義順序）。不回 id 與內部欄位（`created_by`、`deleted_reason`、來源的 `note`） |
| `admin_export_overview(p_after text default null, p_limit integer default 500)`、`admin_export_county_summary(…)` | 同上 `{"rows","next","total"}` | App「CSV 匯出」比對用的兩種（20261212000001）。stable、只讀；權限與參數檢查同上（`private.admin_export_check`）。同一群場地：未刪除、非示意、非已合併（含草稿、暫停營業、已歇業）。**總表**一個場地一列，排序鍵＝縣市順序（兩位數）:行政區代碼:名稱:代碼：`short_id, name, aliases, venue_kind, legal_basis, county_name, district_name, address, status, location_estimated`（`private.is_estimated_location`）`, lng, lat`（小數 6 位）`, sessions`（只有現行與還沒開始、未刪除的：`session_type, recurrence, opens_at, closes_at, closes_next_day, valid_from, valid_until`，照開始時間、時段類型順序排）`, stall_total`（最新一份攤位清單的攤數，同一天取攤數多的；沒有清單是 null）`, fee_plans`（現行與還沒開始的方案數）`, open_recruitments`（`recruitment_effective_status` 是招商中或長期招商的筆數）`, verification_level, verified_on, source_title, source_publisher, source_url`。**縣市摘要**從 `counties` 出發，22 個縣市都有一列（照 `sort_order`）：`county_code, county_name, total, published, draft, temporarily_closed, permanently_closed, location_estimated, kinds`（每一種場地類型都有鍵，0 也寫）`, night_market_any`（類型是夜市，或有現行／還沒開始的夜市時段）`, with_sessions, with_stall_list, with_fees, recruiting, legal_unknown, districts_with_venues, district_count`。各縣市 `total` 加總＝總表筆數（`district_code` not null） |
| `admin_audit_log(p_table_name text default null, p_row_id uuid default null, p_submission_id uuid default null, p_limit integer default 50, p_before_id bigint default null)` | table(`id bigint, table_name text, row_id uuid, action text, diff jsonb, actor_id uuid, submission_id uuid, at timestamptz`) | id 由新到舊；limit 夾在 1–200；用 `p_before_id` 往前翻頁 |
| `delete_my_account()` | `{"deleted":true,"anonymized_submissions","anonymized_reports","anonymized_photos","deleted_photos","pseudonymized_audit_rows"}` | 本人（未登入 `42501`）。見 §6.12 |
| `admin_analytics_weekly(p_weeks int default 12)` | table(`week_start date, metric text, dim text, value bigint, is_final boolean`) | 需 `is_admin()`（aal2），否則 `PT403`；`p_weeks` 1–104（否則 `PT400`）。已彙總的週 `is_final = true`；本週與還沒彙總的週即時計算（最多往前 11 週，原始資料只留 90 天）、`is_final = false`。指標見 §6.13 |
| `admin_create_venue(p_venue jsonb, p_method text, p_evidence_url text default null)` | `admin_upsert_venue` 的回傳再加 `"name","source_id","district_name"` | App「新增場地」專用（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md)）。需 `is_admin()`（aal2），否則 `PT403`。`p_venue` 只收 name（1–100 字）、venue_kind、legal_basis、lng、lat（JSON 數字、臺灣 500 公尺內）、location_method（pin／gps）、address（≤ 200 字）、manager_org（≤ 100 字）、contact_phone（選填，20261204000003 起：文字或 null，存成統一寫法，看不懂或不是文字 `PT400`，§6.14）、status（draft／published；`legal_basis = unknown` 也可以 published：20261212000002 起，ADR-0021，原本 `PT400`）。`p_method` ∈ phone／onsite／official_notice → 同一交易自動新增 `data_sources`（phone_call／field_visit／organizer_notice，授權 fact_only）；official_notice 必附 https 網址（≤ 2048 字、不含空白與帳密）。可信度：official_notice → official_confirmed，其他 → staff_verified；`verified_at = now()`；一律 `is_demo = false`。參數錯誤 `PT400`；同區同名（正規化後）`PT409`，不留下來源 |
| `admin_dashboard_stats(p_county_code text default '66000')` | `{"county_code","as_of","targets":{"venues":150,"complete_ratio":0.8,"window_days":30},"published","published_unknown_legal","target_venues","complete_fresh","with_source","drafts","needs_review","needs_review_estimated","demo_venues","to_update":{"venue_core","venue_session","stall_fee","recruitment","total"},"latest_import":{"entity_type","file_name","status","total_rows","applied_rows","error_rows","created_at"}或 null}` | 需 `is_admin()`（aal2），否則 `PT403`；縣市代碼不存在或 null → `PT404`。只算該縣市未刪除、非示意的場地：`target_venues`＝已發佈且 legal_basis 已查證（APP_SPEC §2.4 的分母）；`complete_fresh`＝其中目前有效的時段、目前有效的攤費方案、未刪除的招商三種都有，且每種最新的 `verified_at` 都在 30 天內；`with_source`＝其中有 source_id；`drafts`、`needs_review` 算該縣市所有狀態（`needs_review` 不數已合併的場地，20261204000010 起：與場地清單「位置要確認」篩選後的 `total` 相同）；`needs_review_estimated`＝其中位置是估計的、還沒確認的（`private.is_estimated_location`，20261206000001 起；發佈前一定要確認）；`to_update`＝待更新清單四類的筆數，與 `admin_stale_facts` 的 `counts` 同一個定義（兩者都數 `private.stale_facts`，20261203000008 起；原本數「新鮮度不是 fresh」的筆數，時段用政策的 90 天、與場地清單的 30 天對不起來，已截止／已額滿的舊招商也每筆都算）；`demo_venues` 是**全資料庫**未刪除的示意場地（正式環境必須是 0）；`latest_import`＝全資料庫最近一個匯入批次 |
| `admin_list_venues(p_county_code text default '66000', p_status text default null, p_needs text default null, p_query text default null, p_limit integer default 30, p_offset integer default 0)` | `{"total","limit","offset","items":[{"id","short_id","name","status","district_name","legal_basis","needs_review","location_estimated","updated_at","version","session","fee","recruitment"}]}`；三項的值是 `missing`／`stale`／`ok`；`version` 是場地版本號（20261205000001 起，一次發佈送回去比對）；`location_estimated`＝位置是估計的、還沒確認（20261206000001 起，一次發佈不能勾） | App「場地清單」（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充二）。需 `is_admin()`（aal2），否則 `PT403`。範圍：該縣市、未刪除、非示意、不是已合併（含草稿）。`p_status` ∈ draft／published（null＝全部）；`p_needs` ∈ any／session／fee／recruitment，只列該項不是 ok 的；location＝只列 `needs_review`（位置要確認，20261204000010 起，[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充二十）；都**在分頁之前篩選**（`total` 是篩選後的數量）；`p_query` ≤ 50 字，比對 `search_norm`（名稱、別名、地址的 `normalize_zh`，台／臺互通；路名數字的兩種寫法都比，20261225000003 起；用 `strpos`，`%` 不是萬用字元）或短代碼完全相同；`p_limit` 1–50、`p_offset` 0–10000；參數不合格 `PT400`、縣市不存在 `PT404`。三項定義與 `admin_dashboard_stats` 的 complete 相同：時段、攤費看目前或未來有效（`valid_during` 沒有上界或上界 > `taipei_today()`），招商看未刪除；最新一次確認在 30 天內＝ok、超過或沒有確認時間＝stale、沒有資料＝missing。排序：`updated_at` 新到舊，再依 id |
| `admin_add_session(p_venue_id uuid, p_session jsonb, p_method text, p_evidence_url text default null)` | `{"id","venue_id","version","session_type","recurrence","opens_at","closes_at","closes_next_day","note","source_id","verification_level","verified_at"}`（時間是 `HH:MM`） | App「新增營業時段」。需 `is_admin()`（aal2），否則 `PT403`。`p_session` 只收 session_type、recurrence、opens_at、closes_at、note（其他鍵 `PT400`）。recurrence 先過 `is_valid_recurrence`，再由 `private.normalize_recurrence` 整理成固定寫法後存（星期、農曆日由小到大、`2.0` → `2`、每週 7 天 → daily、公休清單空 → daily、不定期說明去頭尾空白且 ≤ 100 字）；時間只收 `HH:MM`，可為 null，兩個一樣 `PT400`；收攤早於開始時由伺服器設 `closes_next_day = true`；備註 ≤ 200 字。確認方式同 `admin_create_venue`（自動建來源；官方公告 → `official_confirmed`，電話、現場 → `staff_verified`；`verified_at` = 現在）。場地不存在、已刪除、已合併 `PT404`（草稿可以加）。同場地已有目前或未來有效、類型＋整理後營業日＋開始＋收攤都相同的時段 → `PT409`（備註不算；比對前先取該場地的 advisory lock；被擋時不留下來源）。時段內容的檢查與 `admin_replace_session` 共用 `private.normalize_session`（[20261203000009](../supabase/migrations/20261203000009_admin_replace_session.sql) 原封不動抽出，規則、訊息、檢查順序不變；誰都不能直接呼叫）。只新增，不改場地列 |
| `admin_replace_session(p_session_id uuid, p_version integer, p_mode text, p_effective_from date, p_session jsonb, p_method text, p_evidence_url text default null)` | 結果那一列，格式同 `admin_add_session`，另加 `"valid_from"`、`"valid_until"`（不含；null＝沒有開始日／結束日）、`"mode"`、`"replaced_id"`（被取代的舊時段；結束是 null）、`"replaced_until"`（從某天起改的生效日；其他是 null）。從某天起改、更正回新時段；結束回這個時段 | App「修改／結束這個時段」（[20261203000009](../supabase/migrations/20261203000009_admin_replace_session.sql)）。需 `is_admin()`（aal2），否則 `PT403`。`p_version` 是打開畫面時讀到的時段版本號（缺少或 < 1 `PT400`）；`p_mode` 只能是 `change`（從某天起改了：要給 `p_effective_from`＝新時段的第一天與 `p_session`）、`correct`（更正：原本就填錯了，`p_effective_from` 要是 null、要給 `p_session`）、`end`（不再營業：`p_effective_from`＝不再營業的第一天、`p_session` 要是 null），不合 `PT400`；`p_session` 是新時段的**完整內容**（規則與 `admin_add_session` 完全相同）；確認方式同 `admin_create_venue`。檢查順序：權限 → 參數與時段內容（`PT400`）→ 取與 `admin_add_session` 同一把場地鎖 → `for update` 鎖住時段重讀（取鎖前後場地不同＝被改過了，`PT409`）→ 時段不存在或已刪除（含剛更正過）、場地已刪除或已合併 `PT404` → 版本號不符 `PT409`（「這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改」）→ 時段已經結束 `PT409` → 日期（`PT400`）→ 內容一模一樣（類型、整理後營業日、開始、收攤、去空白的備註；`PT400`「…資料仍正確請用「確認資料仍正確」」）→ 同場地另一個目前或未來有效、類型＋整理後營業日＋開始＋收攤相同、期間與新時段重疊的時段 `PT409`（備註不算，與新增相同；已結束的是歷史，不算）。**從某天起改**：生效日要晚於舊時段開始日（同一天＝原本就填錯了，訊息請改選更正）、`taipei_today() ± 365` 之內、早於舊時段結束日；舊時段存成 `[開始, 生效日)`（版本 +1，確認時間、來源、內容都不動），新時段 `[生效日, 舊時段結束日)`。**更正**：舊時段軟刪除（`deleted_reason` = 「更正（App 修改營業時段）」），新時段沿用舊期間。**結束**：最後一天營業（＝`p_effective_from` − 1）在 `taipei_today() ± 365` 之內、不早於開始日，只能提早、不能延後原本設定的結束日（延後會跟接在後面的新時段重疊，請找 Claude）；這一列存成 `[開始, p_effective_from)`，來源、可信度、`verified_at` 換成這次的確認（結束日期是這一列的新資料；舊來源留在稽核），不新增時段。新時段的來源依確認方式自動建立、可信度依確認方式、`verified_at` = 現在。被擋時不留下來源、舊時段不變。不改場地列 |
| `admin_update_venue(p_venue_id uuid, p_version integer, p_venue jsonb, p_method text, p_evidence_url text default null)` | `{"id","short_id","version","name","venue_kind","legal_basis","address","manager_org","contact_phone","website_url","social_url","status","district_code","district_name","source_id","verification_level","verified_at"}`（`contact_phone` 是 20261204000003 起） | App「修改基本資料」（[20261203000010](../supabase/migrations/20261203000010_admin_update_venue.sql)）。需 `is_admin()`（aal2），否則 `PT403`。`p_version` 是打開畫面時讀到的場地版本號（缺少或 < 1 `PT400`；按過「確認資料仍正確」也會讓版本號 +1）。`p_venue` 要剛好有 name、venue_kind、legal_basis、address、manager_org、website_url、social_url 七個鍵，多了或少了都 `PT400`（沒有的送 null：「沒送」和「清空」分得清楚；狀態、示意旗標、可信度、來源、座標送不進來）；20261204000003 起另外可以有選填的 contact_phone：沒送＝不改電話（舊版 App 只送七個鍵，不會因此清掉電話），null 或空字串＝清空，文字整理成統一寫法、看不懂或不是文字 `PT400`（§6.14）；名稱、類型、合法性是文字（名稱去頭尾空白後 1–100 字），其他是文字或 null（去頭尾空白，含全形空白；空的存 null；地址 ≤ 200 字、管理單位 ≤ 100 字）；兩個網址照 `private.is_safe_https_url`（§5.5）。確認方式同 `admin_create_venue`。檢查順序：權限 → id、版本號、內容格式 → 確認方式 → 欄位（多的 → 缺的 → 名稱 → 類型 → 合法性 → 選填欄位型別 → 地址 → 管理單位 → 官方網站 → 社群專頁）→ `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409`（「這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改」）→ 內容一模一樣 `PT400`（「…資料仍正確請用「確認資料仍正確」」；舊資料的頭尾空白不算差別；有送電話時電話也比，舊值整理成統一寫法再比，只差寫法算一樣）→ 自動建立來源 → 寫入；同區同名（正規化後）`PT409`。成功：七個欄位（有送電話時八個）整份換掉、來源與可信度依確認方式、`verified_at` = 現在；位置、行政區、狀態、示意旗標、別名、簡介不動，沒送的電話不動（`search_norm` 由 trigger 跟著名稱與地址更新）；被擋時不留下來源 |
| `admin_fix_venue_typo(p_venue_id uuid, p_version integer, p_venue jsonb)` | 同 `admin_update_venue` 的回傳欄位（含 `contact_phone`；`source_id`、`verified_at` 是原本的值，匯入的舊資料可能是 null） | App「修改基本資料」的「只改錯字（不算重新確認）」（[20261203000011](../supabase/migrations/20261203000011_admin_fix_venue_typo.sql)）。APP_SPEC §5.3：只有「仍正確」或附來源的實質變更會更新 `verified_at`，改錯字不會——`admin_update_venue` 每次都換來源與確認時間，所以另開這支。需 `is_admin()`（aal2），否則 `PT403`。`p_venue` 要剛好有 name、address、manager_org 三個鍵（多了 `PT400`「只改錯字只能改名稱、地址、管理單位…類型、合法性、網址改了請選確認方式」，少了 `PT400`；沒有的送 null）；名稱是文字、去頭尾空白後 1–100 字，地址 ≤ 200、管理單位 ≤ 100（文字或 null，去頭尾空白含全形空白，空的當 null）。檢查順序：權限 → id、版本號、內容格式 → 多的 → 缺的 → 名稱 → 地址與管理單位的型別 → 地址字數 → 管理單位字數 → `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 只能改字：地址、管理單位原本有的不能清空、原本沒有（含只有空白）的不能填上 `PT400`（多一項或少一項資料是資料有變，要選確認方式）→ 內容一模一樣 `PT400`（舊資料頭尾空白不算差別）→ 寫入；同區同名（正規化後）`PT409`。成功：只改這三欄；來源、可信度、確認時間、類型、合法性、電話、網址、狀態、位置都不動，不建立來源（送 contact_phone 是「不允許的欄位」`PT400`：改電話是實質變更，要選確認方式）；草稿、已發佈、暫停營業、已歇業都可以。錯字由管理員判斷（伺服器分不出「市埸→市場」與「第五→第六」，不用編輯距離假裝分得出來），稽核紀錄留下改前改後與操作者 |
| `admin_update_venue_about(p_venue_id uuid, p_version integer, p_aliases text[], p_description text)` | `{id, short_id, version, name, aliases, description, status, source_id, verification_level, verified_at}`（`source_id`、`verified_at` 是原本的值，匯入的舊資料可能是 null） | App「別名與簡介」（[20261204000007](../supabase/migrations/20261204000007_admin_venue_about.sql)）：整份換掉別名清單與簡介，不算重新確認（APP_SPEC §5.3，同 `admin_fix_venue_typo` 的理由）。需 `is_admin()`（aal2），否則 `PT403`。兩個都要送：沒有別名送空陣列（null → `PT400`「缺少別名清單」，免得少送一個參數就把別名清光），簡介送 null 或只有空白＝沒有簡介。整理同 CSV 匯入：別名去頭尾空白（`private.trim_ws`，含全形空白）、拿掉空的、一模一樣的只留第一個、順序照送來的（`private.clean_alias_list`，誰都不能直接呼叫）；簡介去頭尾空白、中間換行保留。檢查順序：權限 → id → 版本號（null、< 1）→ 別名清單 null → 多層陣列 → 送進來 > 200 個 → 有 null 元素 → 整理後 > 20 個 → 含 `, 、 ; ； ，`、換行或 tab（匯入用這幾個切別名，匯出再匯入會被切開）→ 每個 > 100 字 → 簡介 > 1000 字（以上 `PT400`）→ `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 內容和原本一樣 `PT400`（舊資料頭尾的空白、空的與重複的別名不算差別；別名換順序算有改）→ 寫入。成功：只改 `aliases`、`description`（版本號 +1、`search_norm` 由 trigger 跟著別名更新，公開搜尋與場地清單馬上找得到新別名）；來源、可信度、確認時間、名稱、地址、狀態、位置、電話都不動，不建立來源；草稿、已發佈、暫停營業、已歇業都可以（狀態不變）；稽核紀錄只記別名、簡介與版本號；Claude 的寫入包 `aliases`（別名補充，只加不刪，[ADR-0017 補充十二](./adr/0017-direct-data-writes.md)）和 `descriptions`（簡介更新，別名照現有的送，補充四十）也呼叫這支 |
| `admin_set_venue_status(p_venue_id uuid, p_version integer, p_status text)` | `{"id","short_id","name","version","status"}` | App「發佈這個場地」「改回草稿」（20261203000010）。需 `is_admin()`（aal2），否則 `PT403`。`p_status` 只能是 `draft`／`published`（其他 `PT400`）。鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 目前是暫停營業或已歇業 `PT409`（用 `admin_set_venue_operating_status` 恢復營業）→ 已經是那個狀態 `PT409` → 發佈：位置是估計的還沒確認（`private.is_estimated_location`，20261206000001 起）`PT409`、上層場地（`parent_venue_id`）沒有公開（草稿或已刪除）`PT409`；改回草稿：還有公開的場地以它為上層 `PT409`、有場地合併到它 `PT409`（`t30_visibility_refs` 本來就會擋，這裡先用說得出下一步的訊息擋）。只改 `status`：不建立來源、不改 `verified_at` 與可信度（發佈不是確認資料）；稽核記下誰改的 |
| `admin_publish_venues(p_items jsonb)` | `{"published","failed","results":[{"id","ok":true,"short_id","name","version","status"} 或 {"id","ok":false,"code","message"}]}`，`results` 照送來的順序 | App「一次發佈草稿」（20261205000001，[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充二十二）。需 `is_admin()`（aal2），否則 `PT403`（在參數檢查之前）。`p_items`＝`[{"id": uuid, "version": 正整數}]`，1–50 個（和清單一頁上限相同，也讓子交易少於 64 個）；不是陣列、空的、超過 50 個、元素格式不對（id 要是有連字號的標準 uuid 字串、version 要是 1 以上的整數數字）、同一個場地兩次 → `PT400`，**一個都不發佈**。每個場地呼叫 `admin_set_venue_status(id, version, 'published')`（同一套檢查與稽核），各自成功或失敗：那支函式的 `PT400`／`PT404`／`PT409` 放進該場地的結果（`code`、`message` 原樣），其他錯誤整批不發佈、照原樣丟出。依場地 id 的順序處理（鎖資料列順序固定，兩台手機同時發佈不會互相卡住）；下層因為上層還沒公開而失敗、上層在這一批發佈了 → 再試一次（多層就多一輪，每個場地最多試兩次） |
| `admin_set_venue_operating_status(p_venue_id uuid, p_version integer, p_status text, p_method text, p_evidence_url text default null)` | `{"id","short_id","name","version","previous_status","status","source_id","verification_level","verified_at"}` | App「下架」的暫停營業／已歇業／恢復營業（[20261203000012](../supabase/migrations/20261203000012_admin_venue_takedown.sql)）。需 `is_admin()`（aal2），否則 `PT403`。`p_status` 只能是 `published`（恢復營業）／`temporarily_closed`／`permanently_closed`，`p_method` 同 `admin_update_venue`（其他 `PT400`）。檢查順序：權限 → id、版本號 → 狀態 → 確認方式 → `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 草稿 `PT409`（草稿改成暫停會變成公開，等於繞過發佈的查證規則；草稿要公開請發佈，建錯了請刪除）→ 已經是那個狀態 `PT409` → 公告網址（`create_staff_source`，`PT400`）→ 寫入。三種狀態之間都可以互換。暫停、歇業、恢復營業是現場的事實，所以和修改基本資料一樣：來源依確認方式自動建立、可信度依確認方式（官方公告＝官方確認，電話、現場＝近期確認）、`verified_at`＝現在；名稱、合法性、位置等其他欄位不動。營業時段、攤位費、招商不動（歇業「保留作歷史參考」）；地圖、搜尋、找攤位、縣市與區的數量本來就只算 `published` |
| `admin_delete_venue(p_venue_id uuid, p_version integer, p_reason text)` | `{"id","short_id","name","previous_status","deleted_at","deleted_reason"}` | App「下架」的「刪除（建錯了）」（20261203000012）：軟刪除＋原因。需 `is_admin()`（aal2），否則 `PT403`。檢查順序：權限 → id、版本號 → 原因（去頭尾空白含全形空白後必填 `PT400`、≤ 200 字 `PT400`）→ `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 還有公開的場地以它為上層 `PT409`、有場地合併到它 `PT409`（說出是哪一個；草稿下層、已刪除的下層不擋）→ 寫入 `deleted_at`＝現在、`deleted_reason`＝原因（內部欄位，anon／登入者讀不到）。草稿、已發佈、暫停、歇業都可以刪；不建來源、不改狀態與確認時間（刪除是更正我們自己的資料）；營業時段、攤位費、招商不跟著刪（公開讀取、管理清單、待更新清單、首頁統計都已經以場地 `deleted_at` 排除，要復原只要清掉場地的 `deleted_at`，App 不提供）；同一區同名的唯一索引只看沒刪除的場地，刪掉重複的那一筆後名稱可以再用 |
| `admin_delete_fact(p_fact_type text, p_fact_id uuid, p_version integer, p_reason text)` | `{"fact_type","id","venue_id","version","deleted_at","deleted_reason"}` | App「刪除（建錯了）」：營業時段、攤位費方案、招商（[20261204000008](../supabase/migrations/20261204000008_admin_delete_fact.sql)），軟刪除＋原因。需 `is_admin()`（aal2），否則 `PT403`。`p_fact_type` 用 `freshness_policies` 的鍵（同 `admin_confirm_fact`）：`venue_session`／`stall_fee`／`recruitment`；`venue_core` → `PT400`「場地請用場地管理頁的「下架」→「刪除（建錯了）」」（場地有自己的 `admin_delete_venue`，會擋還有公開下層與合併來源的情況），其他種類 `PT400`。檢查順序：權限 → 種類 → id → 版本號（null、< 1）→ 原因（`private.trim_ws` 去頭尾空白含全形空白後必填、≤ 200 字，用 Unicode 字元算，規則同 `admin_delete_venue`；以上 `PT400`）→ `for update` 鎖住那一筆（只鎖那一筆，同 `admin_confirm_fact`：刪除不會產生重複的資料，不用場地鎖）→ 不存在、已刪除（含連按兩次；時段與方案「更正」也會把舊的那一筆軟刪除，訊息多一句「或剛剛更正過了」）、種類和 id 對不上 `PT404`→ 所屬場地已刪除或合併 `PT404` → 版本號不符 `PT409`（「這個…在你打開之後被改過了；請重新整理，看過最新內容再決定要不要刪除」）→ 寫入 `deleted_at`＝現在、`deleted_reason`＝原因（內部欄位，anon／登入者讀不到）。內容、來源、可信度、`verified_at` 都不動，不建來源（刪除是更正我們自己的資料，不是新的事實）；版本號由 `t90_bump_version` +1。已結束、還沒開始的時段與方案，草稿、暫停營業、已歇業場地的資料都可以刪。攤位費的費用項目不另外刪（公開讀取的 policy 本來就要求方案沒刪除；留著當稽核對照）。「從某天起改」「改價」建的新的一段刪掉之後，前一段不會自動延長：資料表沒記誰接在誰後面，用日期相鄰去猜可能把真的結束的那一段接回來，要接回請 Claude（App 刪除畫面先講清楚）。所有讀這三張表的地方（場地頁、匯出、待更新清單、找攤位、地圖、場地清單）都已排除 `deleted_at`。App 不提供復原（清掉 `deleted_at` 就回來）；Claude 的寫入包 `session_removals`（刪掉 Claude 寫錯、沒人動過的營業時段，[ADR-0017 補充十二](./adr/0017-direct-data-writes.md)）也呼叫這支 |
| `admin_add_closure(p_venue_id uuid, p_closure jsonb, p_method text, p_evidence_url text default null)` | `{"id","venue_id","first_day","last_day","reason","note","source_id","created_at"}` | App「新增休市」（[20261204000009](../supabase/migrations/20261204000009_admin_closures.sql)）：例外休市（春節、颱風、整修、節慶）。需 `is_admin()`（aal2），否則 `PT403`。`p_closure` 只收 `first_day`（必填 `YYYY-MM-DD`）、`last_day`（含當天；**這個鍵一定要給**，`null`＝恢復日期未定，少了這個鍵 `PT400`：App 漏送不能變成「一直休市」）、`reason`（`closure_reason`，必填不預設）、`note`（公開說明，`private.trim_ws` 後 ≤ 200 字，Unicode 字元算），多的鍵 `PT400`。檢查順序：權限 → 場地 id → JSON 物件 → 多的鍵 → 確認方式 → 第一天 → 最後一天 → 日期規則（最後一天不早於第一天；最後一天早於 `taipei_today()`＝已經過了；第一天在 365 天以後；一段超過 366 天，恢復日期未定的從第一天算到今天：長期不開請用「暫停營業」）→ 原因 → 說明（以上 `PT400`，在取鎖、查場地之前）→ 同一場地的 advisory lock → 場地已刪除或合併 `PT404` → 和同一場地**還沒結束**的休市重疊 `PT409`（訊息寫出最早重疊的那一段，例「2027/02/05–2027/02/09 春節休市」；已結束的不比：場地頁不列也不能取消，比了會卡住「從昨天開始、還在休」的新增；前後相接不算重疊）→ `private.create_staff_source` 建來源（網址錯誤在這裡 `PT400`）→ 寫入 `during`＝`[第一天, 最後一天＋1)`、`created_by`＝`auth.uid()`。已經開始的休市可以登（颱風當天才知道）；草稿、暫停營業場地可以登。休市沒有可信度與確認時間欄位，不算進資料新鮮度 |
| `admin_delete_closure(p_closure_id uuid)` | `{"id","venue_id","first_day","last_day","reason","note"}` | App 場地管理頁「取消這段休市」（20261204000009）：颱風轉向照常營業、日期登錯、要改日期（＝取消再新增）。需 `is_admin()`（aal2），否則 `PT403`。缺 id `PT400` → `for update` 鎖住那一列 → 不存在（含連按兩次）`PT404`「找不到這段休市（可能已經取消了）」→ 所屬場地已刪除或合併 `PT404` → 已經結束（上界 ≤ 今天）`PT400`「…留著當紀錄，不用取消」→ **直接刪除那一列**（`venue_closures` 沒有 `deleted_at`，不改資料表；稽核 `t99_audit` 記下整列舊內容與操作者）。不帶版本號：休市建立後內容不會再改（沒有修改的 RPC），同一個 id 永遠是同一段內容，畫面上看到的就是會刪掉的。來源留著。今天是最後一天的、恢復日期未定的都可以取消 |
| `admin_put_closures(p_source jsonb, p_venue_ids uuid[], p_closures jsonb)` | `{"source_id","created","unchanged","overlapping","past","items":[{"venue_id","created","unchanged","overlaps":[…]}]}` | Claude 的寫入包寫整年的休市日（[20261226000005](../supabase/migrations/20261226000005_bundle_closures.sql)、[ADR-0017](./adr/0017-direct-data-writes.md) 補充四十一）：同一份公告的一組日期寫到好幾個場地，共用一筆來源。需 `is_admin()`（aal2），否則 `PT403`。`p_source`：`kind` 只收政府開放資料、官方網站、管理或主辦單位公告，一定要有 https 網址。`p_venue_ids`：1–200 個、不能重複。`p_closures`：1–60 段 `{first_day,last_day,reason,note}`，欄位規則同 `admin_add_closure`，差別是一定要有最後一天、最晚到明年 12 月 31 日、同一次的各段不能重疊。檢查順序：權限 → 來源 → 場地代碼 → 每一段（訊息寫第幾段）→ 依場地 id 取鎖（和 `admin_add_closure` 同一把）→ 場地已刪除或合併 `PT404`（寫第幾個）；全部檢查過才寫。不寫也不算錯的：已經過了的（`past`＝段數）、同一段已經有了的（`unchanged`）、和還沒結束的休市重疊但日期不同的（`overlaps` 列出第幾段）。都沒有要寫的就不建來源（`source_id` 是 null）；回傳的順序同輸入 |
| `admin_update_venue_location(p_venue_id uuid, p_version integer, p_lng double precision, p_lat double precision, p_location_method text, p_mode text, p_method text default null, p_evidence_url text default null)` | `{"id","short_id","name","version","lng","lat","location_method","previous_lng","previous_lat","district_code","district_name","previous_district_code","previous_district_name","district_source","needs_review","source_id","verification_level","verified_at"}` | App「改位置」（[20261203000013](../supabase/migrations/20261203000013_admin_venue_location.sql)）。需 `is_admin()`（aal2），否則 `PT403`。檢查順序：權限 → id、版本號 → 座標（缺經度或緯度、NaN、無限大、超出經緯度範圍 → 四捨五入到小數 6 位 → `point_in_taiwan` 500 公尺緩衝，都是 `PT400`「座標不在臺灣範圍內，請重新選擇位置」）→ 定位方式只收 `pin`／`gps` → 修改方式 `p_mode` 只收 `verified`（查證後修改：確認方式必選，同 `admin_update_venue`）／`fix`（只修正標記：送了確認方式或網址就 `PT400`）→ `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 四捨五入後經緯度都和原本一樣 `PT400`（舊位置也四捨五入後比；查證後修改的訊息請他用「確認資料仍正確」）→ 公告網址（`create_staff_source`，`PT400`）→ 寫入：`location`＝新位置（小數 6 位）、`location_method`、`location_accuracy_m`＝null（舊誤差是舊位置的）、`needs_review`＝false；查證後修改另外換來源（依確認方式自動建立）、可信度（官方公告＝官方確認，電話、現場＝近期確認）、`verified_at`＝現在；只修正標記這三個都不動。行政區由 `t10_assign_district` 重新判定：區界內＝auto；區界外 500 公尺內＝最近的區（nearest）並把 `needs_review` 標回 true；人工指定（manual）的不改區。新位置所在的區已經有同名場地 `PT409`；行政區 trigger 的 `22023` 轉成 `PT400`（緩衝和 `point_in_taiwan` 一樣，正常到不了，留著防縣市與鄉鎮邊界簡化不一致）。草稿、已發佈、暫停、歇業都可以改（狀態不變）；名稱、合法性等其他欄位不動。稽核對空間欄位只存 md5，記不到原本的座標：原本的座標在回傳的 `previous_lng`／`previous_lat`（App 成功畫面顯示，改錯了照著改回去；再早的只能從備份找） |
| `admin_accept_venue_location(p_venue_id uuid, p_version integer)` | `{"id","short_id","name","version","lng","lat","district_code","district_name","district_source","needs_review"}` | App「位置沒錯」（20261203000013）：位置在行政區界外（港區、河邊、界線附近）被歸到最近的區、管理員看過覺得位置與區都對。需 `is_admin()`（aal2），否則 `PT403`。檢查順序：權限 → id、版本號（`PT400`）→ 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 不是「位置要確認」的場地 `PT409`。只把 `needs_review` 改成 false（不寫 `location`，所以行政區 trigger 不會重跑、不會又標回 true）；不建來源、不改確認時間與可信度（確認的是系統猜的區，不是場地資料）；版本 +1、稽核只記 `needs_review` 與版本號。區不對時用 `admin_set_venue_district` 人工指定（App「改行政區」） |
| `admin_reclassify_legal_basis(p_venue_id uuid, p_version integer, p_legal_basis text)` | `{"id","short_id","name","version","status","legal_basis","previous_legal_basis","source_id","verification_level","verified_at"}` | 只調整合法性分類、不算重新確認（[20261209000002](../supabase/migrations/20261209000002_admin_reclassify_legal_basis.sql)、[ADR-0018](./adr/0018-private-market-legal-basis.md)；[20261211000001](../supabase/migrations/20261211000001_reclassify_unverified_public_market.sql) 多一種改法，ADR-0018 補充二）：新增「民有市場」後，把原本歸在「私人場地」的民有市場改過去（場地事實沒變，是分類分得更細）；開放資料照抄錯的「公有市場」（還沒有人查證過）也可以改成民有市場。需 `is_admin()`（aal2），否則 `PT403`。可以改的組合（`v_moves`）：`private_land`↔`private_market`、`public_market`→`private_market`（只限 `verification_level = 'unverified'`）。檢查順序：權限 → id、版本號（`PT400`）→ `p_legal_basis` 不是 `private_land`／`private_market` `PT400`（改成公有市場、未查證都是實質變更，用 `admin_update_venue` 選確認方式）→ 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 分類和原本一樣 `PT400` → 不在可以改的組合（公有市場→私人場地、未查證→任何分類…）`PT409` → 公有市場已經有人查證過（官方確認、本站查證、使用者回報）`PT409`。只改 `legal_basis`：來源、可信度、確認時間、狀態都不動；稽核由 `t99_audit` 記下改前改後與操作者。App 沒有按鈕，由 `scripts/data/apply-bundles.sql` 的 `legal_bases`（寫入包）呼叫，依據寫進 `data_sync` 稽核紀錄。**2026-12-12 起**（[20261212000003](../supabase/migrations/20261212000003_reclassify_unverified_night_market.sql)、[ADR-0021 補充一](./adr/0021-inclusion-standard-unknown-legal.md)）：要改成的分類多 `unknown`，可以改的組合多 `licensed_night_market`→`unknown`（也只限 `verification_level = 'unverified'`，和公有市場→民有市場同一張 `v_unverified_only`）——經濟部夜市清單照抄的「合法夜市」找不到設置依據時改成合法性未查證；已發佈的改完還是已發佈（找攤位預設不列，地圖、搜尋照常列出）。`p_legal_basis` 不是 `private_land`／`private_market`／`unknown` `PT400`；其他分類→`unknown`、`unknown`→任何分類、合法夜市→私人場地或民有市場都是 `PT409`；有人查證過的合法夜市 `PT409`（訊息照現在的分類寫）。**2026-12-25 起**（[20261225000005](../supabase/migrations/20261225000005_reclassify_unlicensed_vendor_zone.sql)、[ADR-0021 補充十三](./adr/0021-inclusion-standard-unknown-legal.md)）：可以改的組合多 `vendor_zone`→`unknown`（也只限 `verification_level = 'unverified'`）——臺北市「攤販集中場」開放資料把市場處寫明的「無證攤販聚集區」和核准設置的集中場放在同一張表，照抄成攤販集中區的改成合法性未查證；攤販集中區→私人場地或民有市場 `PT409`，`unknown`→`vendor_zone` 還是 `PT400`（等於查證，要用 `admin_update_venue`）。 |
| `admin_reclassify_venue_kind(p_venue_id uuid, p_version integer, p_venue_kind text)` | `{"id","short_id","name","version","status","venue_kind","previous_venue_kind","legal_basis","source_id","verification_level","verified_at"}` | 只調整場地類型、不算重新確認（[20261210000002](../supabase/migrations/20261210000002_admin_reclassify_venue_kind.sql)、[ADR-0018 補充一](./adr/0018-private-market-legal-basis.md)）：新增場地類型「民有市場」後，把原本歸在「其他」的民有市場改過去。需 `is_admin()`（aal2），否則 `PT403`。任何兩個類型之間都可以改（類型只影響顯示：區域頁分類磚與找攤位的時段篩選看營業時段，不看類型）。檢查順序：權限 → id、版本號、類型（缺少或不是 `venue_kind` 的值，`PT400`；訊息只印前 40 字）→ 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 類型和原本一樣 `PT400`。只改 `venue_kind`：來源、可信度、確認時間、狀態、合法性都不動；稽核由 `t99_audit` 記下改前改後與操作者。App 沒有按鈕（「修改基本資料」也能改類型，但要選確認方式），由 `scripts/data/apply-bundles.sql` 的 `venue_kinds`（寫入包）呼叫，依據寫進 `data_sync` 稽核紀錄。 |
| `admin_mark_venue_closed(p_venue_id uuid, p_version integer, p_source jsonb)` | `{"id","short_id","name","version","previous_status","status","source_id"}` | 寫入包標「已歇業」（[20261224000001](../supabase/migrations/20261224000001_admin_mark_venue_closed.sql)、[ADR-0017](./adr/0017-direct-data-writes.md) 補充二十六）。需 `is_admin()`（aal2），否則 `PT403`。`p_source`＝`{kind,title,publisher,url}`：kind 只收 `gov_open_data`／`official_site`／`organizer_notice`／`news`，網址必填（https），政府開放資料要寫發布機關、新聞要寫媒體（不合格 `PT400`）。檢查順序：權限 → id、版本號 → 來源 → `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 草稿、已經歇業 `PT409` → 有人查證過（可信度不是 `unverified`）`PT409`。建一筆 `data_sources`（政府開放資料有授權標示，其他 `fact_only`、不能再散布），場地改成 `permanently_closed`、`source_id` 換成這一筆；可信度、確認時間、名稱、位置、分類、營業時段都不動。只能標已歇業；寫入包標暫停營業與恢復營業用下一列的 `admin_mark_venue_paused`，有人確認過的用 App「下架」（`admin_set_venue_operating_status`） |
| `admin_mark_venue_paused(p_venue_id uuid, p_version integer, p_paused boolean, p_source jsonb)` | `{"id","short_id","name","version","previous_status","status","source_id"}` | 寫入包標「暫停營業」（`p_paused`＝true）或「恢復營業」（false；[20261226000007](../supabase/migrations/20261226000007_admin_mark_venue_paused.sql)、[ADR-0017](./adr/0017-direct-data-writes.md) 補充四十二）。給整座拆掉重建、之後會再開的市場用。需 `is_admin()`（aal2），否則 `PT403`。`p_source` 的規則和 `admin_mark_venue_closed` 一樣。檢查順序：權限 → id、版本號 → `p_paused` 沒寫 `PT400` → 來源 → `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 草稿 `PT409`（恢復營業不能當成發佈）→ 已經是那個狀態 `PT409` → 有人查證過（可信度不是 `unverified`）`PT409`。只換狀態（`temporarily_closed`／`published`）和 `source_id`；可信度、確認時間、營業時段都不動。寫入包標過「已歇業」的也能改；App「下架」改過的，可信度已經不是待驗證，動不到 |
| `admin_fill_venue_contact(p_venue_id uuid, p_version integer, p_contact jsonb)` | `{"id","short_id","name","version","manager_org","contact_phone","filled":["manager_org","contact_phone"]}` | 寫入包補管理單位與電話（[20261225000001](../supabase/migrations/20261225000001_admin_fill_venue_contact.sql)、[ADR-0017](./adr/0017-direct-data-writes.md) 補充二十九）。需 `is_admin()`（aal2），否則 `PT403`。`p_contact`＝`{manager_org,contact_phone}`：管理單位必填（1–100 字、不換行），電話可以是 null 或不寫；電話照 §6.14 整理，看不懂、兩支、手機（`09` 開頭）`PT400`。檢查順序：權限 → id、版本號 → 內容 → `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 已歇業 `PT409` → 有人查證過（可信度不是 `unverified`）`PT409` → 已經有不同的管理單位或電話 `PT409` → 兩個都已經有了 `PT400`。只寫原本空白的欄位；可信度、確認時間、`source_id`、狀態都不動，草稿也可以補。出處（網址、依據）由寫入包記在稽核紀錄 |
| `admin_correct_venue_phone(p_venue_id uuid, p_version integer, p_from text, p_to text)` | `{"id","short_id","name","version","manager_org","previous_contact_phone","contact_phone"}` | 寫入包改正自己寫錯的電話（[20261225000004](../supabase/migrations/20261225000004_admin_correct_venue_phone.sql)、[ADR-0017](./adr/0017-direct-data-writes.md) 補充三十四）。需 `is_admin()`（aal2），否則 `PT403`。`p_from`＝現在寫錯的那一支、`p_to`＝正確的，都照 §6.14 整理成統一寫法再比；沒寫、看不懂、兩支、手機（`09` 開頭）、兩支一樣 `PT400`。檢查順序：權限 → id、版本號 → 兩支電話 → `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 已歇業 `PT409` → 有人查證過（可信度不是 `unverified`）`PT409` → 現在的電話不是 `p_from`（含已經清掉的）`PT409`。只換電話；管理單位、可信度、確認時間、`source_id`、狀態都不動，草稿也可以改。「是不是寫入包自己寫的、之後沒有人改過」由寫入腳本看稽核紀錄，不是的不會呼叫 |
| `admin_end_fee_plan(p_plan_id uuid, p_version integer)` | `{"id","venue_id","version","plan_label","goods_scope","mode","valid_until"}` | 寫入包結束攤位費方案（[20261225000002](../supabase/migrations/20261225000002_bundle_updates.sql)、[ADR-0017](./adr/0017-direct-data-writes.md) 補充三十）。需 `is_admin()`（aal2），否則 `PT403`。檢查順序：權限 → id、版本號 → 取場地鎖（和新增、改價、匯入攤位費同一把）→ 鎖住方案重讀 → 不存在、已刪除、場地已刪除或已合併 `PT404` → 版本號不符 `PT409` → 有人查證過（可信度不是 `unverified`）`PT409` → 已經結束 `PT409`。以前就開始的（開始日無下限也算）：`valid_during` 的上界設成今天＝有效到昨天，`mode`＝`ended`、`valid_until`＝今天（不含的那一天）；今天才開始、還沒開始的：軟刪除，`mode`＝`deleted`、`valid_until`＝null。費用項目、來源、可信度都不動。只負責結束；新的方案由寫入包的攤位費匯入新增 |
| `admin_venue_district_options(p_venue_id uuid)` | `{"id","short_id","name","version","lng","lat","district_code","district_name","county_name","district_source","needs_review","location_estimated","radius_m","candidates":[{"code","name","county_code","county_name","covers","distance_m"}],"auto":{"code","name","county_name","kind"}}`（`auto` 可能是 null） | App「改行政區」要用的資料（唯讀、stable，[20261204000011](../supabase/migrations/20261204000011_admin_venue_district.sql)）。需 `is_admin()`（aal2），否則 `PT403`；缺 id `PT400`；不存在、已刪除、已合併 `PT404`（草稿可以）。`candidates`＝場地位置 2 公里（`radius_m`；App 的說明讀這個數字）內的鄉鎮市區，別的縣市的也列；依「位置在區裡」→ 距離 → 代碼排序，最多 20 個；`distance_m` 是離區界的公尺數（四捨五入，位置在區裡是 0）。為什麼限 2 公里：全臺有 4 個東區、3 個北區，只列附近的就不會選到別的縣市的同名區；離得更遠，該改的是位置。`auto`＝依目前的位置自動判定會是哪一區，規則和 `t10_assign_district` 相同（位置在區裡 → 代碼最小的那一區，`kind = covers`；否則 500 公尺內最近的區、距離一樣取代碼小的，`kind = nearest`；都沒有 → null，不能改回自動判定）；輔助函式 `private.venue_district_candidates`／`venue_auto_district`／`district_full_name`／`venue_district_radius_m` 誰都不能直接呼叫。人工指定的區離位置超過 2 公里時，目前的區照樣回傳，但不在候選裡。`location_estimated`（20261206000001 起）＝位置是估計的、還沒確認：改行政區不會清掉「位置要確認」，App 照這個說明 |
| `admin_set_venue_district(p_venue_id uuid, p_version integer, p_district_code text)` | `{"id","short_id","name","version","district_code","district_name","county_name","previous_district_code","previous_district_name","previous_county_name","previous_district_source","district_source","needs_review"}` | App「改行政區」（20261204000011）：位置沒錯、但場地實際屬於隔壁的區（夜市或市集跨兩區、港區、河邊）。`p_district_code` 是 8 碼代碼＝人工指定（`district_source = manual`、`needs_review = false`——位置是估計的還沒確認時不清，20261206000001 起：改區不代表位置對了；之後改位置也不會自動換區）；null＝改回依位置自動判定（只有人工指定的場地可以；交給 `t10_assign_district` 重新判定：區界內 auto，區界外 500 公尺內最近的區 nearest 並標回「位置要確認」）。需 `is_admin()`（aal2），否則 `PT403`。檢查順序：權限 → 缺 id → 版本號（null 或小於 1）→ 代碼格式（`^[0-9]{8}$`，全形數字、前後空白、多的字元都不收）→ 找不到這個區（以上都是 `PT400`，在鎖資料列之前）→ `for update` 鎖住場地 → 不存在、已刪除、已合併 `PT404` → 版本號不符 `PT409` → 改回自動：不是人工指定、位置在區界外超過 500 公尺（請先改位置）`PT400`；人工指定：和目前一樣（自動判定、系統歸到最近的區還沒確認（請按「位置沒錯」）、人工指定，訊息各不同）、不在位置 2 公里內（伺服器用同一個函式重算，不信任 App 送來的清單）`PT400`。同區同名唯一索引的 `23505` 轉成 `PT409`（說出是哪一區、哪個場地）；行政區 trigger 的 `22023` 轉成 `PT400`（上面已經先擋，留著防兩邊規則不一致）。不建來源、不改確認時間與可信度，位置與狀態都不動（確認的是場地歸哪一區，不是場地資料）；草稿、已發佈、暫停營業、已歇業都可以改；版本 +1、稽核只記改到的欄位；Claude 的寫入包 `districts`（行政區指定，[ADR-0017 補充十一](./adr/0017-direct-data-writes.md)）也呼叫這支 |
| `admin_add_fee_plan(p_venue_id uuid, p_plan jsonb, p_method text, p_evidence_url text default null)` | `{"id","venue_id","version","plan_label","goods_scope","stall_width_m","stall_depth_m","size_note","power_available","water_available","restrictions","note","valid_from","source_id","verification_level","verified_at","components":[{"id","component","amount_min","amount_max","pct_min","pct_max","unit","refundable","note"}]}`（components 依送出順序） | App「新增攤位費」（[20261203000004](../supabase/migrations/20261203000004_admin_add_fee_plan.sql)）。需 `is_admin()`（aal2），否則 `PT403`。`p_plan` 只收 plan_label、goods_scope、stall_width_m、stall_depth_m、size_note、power_available、water_available、restrictions、note、components（其他鍵 `PT400`；可信度、確認時間、來源、有效期間、位置等級都由伺服器決定）。plan_label 去頭尾空白後 1–60 字；goods_scope 沒給＝any；位置等級固定 standard；寬、深要一起給（0.1–99.9 公尺，存小數 1 位）；尺寸說明 ≤ 100 字；有電／有水只收 true／false／null；限制、備註 ≤ 500 字；文字去頭尾空白（與 App 的 JS `trim` 同一組空白字元，含全形空白；只有空白＝沒填）、空字串存 null。components 1–12 項，每項只收 component、amount_min、amount_max、pct_min、pct_max、unit、refundable、note：金額與百分比擇一；金額為 0–10,000,000 的整數且必須有 unit；百分比 0–100、最多小數 2 位、不能給 unit（給了 `PT400`，不默默丟掉）；上限小於下限 `PT400`、等於下限存 null（固定金額）；refundable 沒給＝false；項目備註 ≤ 100 字；錯誤訊息指出第幾項。確認方式同 `admin_create_venue`（自動建來源；官方公告 → `official_confirmed`，電話、現場 → `staff_verified`；`verified_at` = 現在）；有效期間 `[taipei_today(),)`。場地不存在、已刪除、已合併 `PT404`（草稿可以加）。同場地已有目前或未來有效、方案名稱（去空白後；匯入的舊資料名稱帶空白也算）＋品項範圍相同的方案 → `PT409`（訊息「已經有「名稱」（同樣品項範圍）的現行方案…」，App 的網路錯誤說明靠這段字讓人知道其實已經成功）（比對前先取該場地的 advisory lock；被擋時不留下來源；表的 EXCLUDE `23P01` 也轉成 `PT409`）。改價、更正用 `admin_replace_fee_plan`；方案內容的檢查與它共用 `private.normalize_fee_plan`、寫入費用項目共用 `private.insert_fee_components`（[20261203000007](../supabase/migrations/20261203000007_admin_replace_fee_plan.sql) 原封不動抽出，規則、訊息、檢查順序不變；兩個輔助函式誰都不能直接呼叫）。只新增，不改場地列 |
| `admin_replace_fee_plan(p_plan_id uuid, p_version integer, p_mode text, p_effective_from date, p_plan jsonb, p_method text, p_evidence_url text default null)` | 新方案，格式同 `admin_add_fee_plan`，另加 `"valid_until"`（不含；null＝沒有結束日）、`"mode"`、`"replaced_id"`（被取代的舊方案）、`"replaced_until"`（舊方案到哪天為止，不含；更正是 null） | App「修改這個方案」（[20261203000007](../supabase/migrations/20261203000007_admin_replace_fee_plan.sql)、[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充六）。需 `is_admin()`（aal2），否則 `PT403`。`p_version` 是打開畫面時讀到的方案版本號（缺少或 < 1 `PT400`）；`p_mode` 只能是 `change`（改價或條件改變，要給 `p_effective_from`）或 `correct`（更正：原本就填錯了，`p_effective_from` 要是 null），不合 `PT400`；`p_plan` 是新方案的**完整內容**（整份換掉，規則與 `admin_add_fee_plan` 完全相同）；確認方式同 `admin_create_venue`。檢查順序：權限 → 參數與方案內容（`PT400`）→ 取與 `admin_add_fee_plan` 同一把場地鎖 → `for update` 鎖住方案重讀（取鎖前後方案的場地不同＝被改過了，`PT409`）→ 方案不存在或已刪除（含剛更正過）、場地已刪除或已合併 `PT404` → 版本號不符 `PT409`（「這個攤位費方案在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改」，改價連按兩次的第二次就是這個；更正連按兩次是 `PT404`「…或剛剛更正過了」）→ 方案已經結束（`upper(valid_during) <= taipei_today()`）`PT409`。**改價**：生效日要晚於舊方案開始日（同一天＝原本就填錯了，訊息請改選更正）、最晚 `taipei_today() + 365`、早於舊方案結束日，不合 `PT400`；可以是過去的日期（事後才知道漲價）；舊方案存成 `[開始, 生效日)`（版本 +1，確認時間、來源、內容、費用項目都不動），新方案 `[生效日, 舊方案結束日)`。**更正**：舊方案軟刪除（`deleted_reason` = 「更正（App「修改這個方案」）」，期間與費用項目原樣留著），新方案沿用舊期間。兩種的新方案都沿用舊方案的位置等級，來源依確認方式自動建立、可信度依確認方式、`verified_at` = 現在。同場地其他未刪除方案名稱（去空白後）＋品項範圍相同、期間與新方案重疊 → `PT409`（「這個場地已經有另一個「名稱」（同樣品項範圍）的方案，期間會重疊；請換一個方案名稱，或改那一個方案」；不看位置等級，與新增相同；表的 EXCLUDE `23P01` 也轉成這個）。被擋時不留下來源、舊方案不變。不改場地列 |
| `admin_add_recruitment(p_venue_id uuid, p_recruitment jsonb, p_method text, p_evidence_url text default null)` | `{"id","venue_id","version","status","apply_window","deadline_at","result_announce_at","apply_method","apply_url","selection","quota","goods_restrictions","food_safety_req","required_documents","contact_note","source_id","verification_level","verified_at"}`（`apply_window` 是 daterange 文字、時間是 timestamptz；欄位與 App 讀公開資料相同，另加 version、source_id） | App「新增招商資訊」（[20261203000005](../supabase/migrations/20261203000005_admin_recruitments.sql)、[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充四）。需 `is_admin()`（aal2），否則 `PT403`。`p_recruitment` 只收 status（必填）、apply_start、apply_end、deadline_taipei、result_announce_taipei、apply_method、apply_url、selection、quota、goods_restrictions、food_safety_req、required_documents、contact_note（其他鍵 `PT400`；可信度、確認時間、來源、場地、版本與原始的 `apply_window`／`deadline_at` 都送不進來）。報名開始／結束日是台灣日期 `YYYY-MM-DD`（年份 2000–2099；2/30 這種不存在的日期 `PT400`），結束日**含當天**（存成 `[開始, 結束隔天)`）；截止、結果公告是台灣時間 `YYYY-MM-DD HH:MM`（24 小時制；不收 24:00，PostgreSQL 會把它當隔天 0 點）。前後順序（有填的才比）：結束日不早於開始日；截止那天在報名期間內；結果公告不早於截止、也不早於開始日；`always_open` 不能有結束日或截止（實際狀態只會把 `open` 變成已截止，常態招商過了截止仍顯示「常態招商」）。報名網址只收 https（≤ 2048 字、不含空白與帳密，與公告網址同規則）；名額 1–10000 的整數；品項限制、食安要求、聯絡說明去頭尾空白（與 `admin_add_fee_plan` 同一組空白字元）、空的存 null、≤ 500 字；應備文件是文字陣列 ≤ 20 項，每項去空白後 1–100 字、不能換行，依送出順序存。確認方式同 `admin_create_venue`（自動建來源；官方公告 → `official_confirmed`，電話、現場 → `staff_verified`；`verified_at` = 現在）。場地不存在、已刪除、已合併 `PT404`（草稿可以加）。同場地已有**內容完全相同**（上面 13 個欄位都一樣；文字欄位去空白後比，匯入的舊資料帶空白也算）的未刪除招商 → `PT409`（訊息「…（剛剛送出過的話，就是已經存好了），不用重複新增」，App 的網路錯誤說明靠這段字讓人知道其實已經成功；比對前先取該場地的 advisory lock，與更新共用同一把；被擋時不留下來源）。只新增，不改場地列 |
| `admin_update_recruitment(p_id uuid, p_version integer, p_recruitment jsonb, p_method text, p_evidence_url text default null)` | 同 `admin_add_recruitment`（version 是更新後的版本號） | App「更新這筆」（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充四）。需 `is_admin()`（aal2），否則 `PT403`。`p_recruitment` 規則與 `admin_add_recruitment` 相同，**整筆換成送來的內容**（沒給的欄位清成空的，不做部分更新）；`p_version` 是 App 打開表單時讀到的版本號，缺少或 < 1 `PT400`。**原地更新**（id 不變）：P3 的截止提醒用招商 id 綁訂閱（§11.5 `reminder_subscriptions.recruitment_id`），刪掉再新增會讓提醒斷掉；改之前的內容由 `t99_audit` 留在稽核紀錄。來源換成這次的確認方式新建的來源、可信度依確認方式、`verified_at` = 現在、版本由 trigger +1、`created_by` 不變、不能換場地。內容沒變也可以送＝**重新確認仍正確**（確認時間更新，新鮮度重新計算）。找不到、已刪除，或所屬場地已刪除、已合併 `PT404`；版本號與資料庫不同 → `PT409`（「這筆招商資訊在你打開之後被改過了（剛剛送出過的話，就是已經存好了）；請回場地管理頁重新整理，看過最新內容再改」）；改完會跟同場地另一筆未刪除招商內容完全相同 → `PT409`。取同一把場地 advisory lock 後重讀並 `for update` 鎖住該列，檢查版本與寫入之間不會被插隊；被擋時不留下來源 |
| `admin_confirm_fact(p_fact_type text, p_fact_id uuid, p_version integer, p_method text, p_evidence_url text default null)` | `{"fact_type","id","venue_id","version","source_id","verification_level","verified_at"}`（場地的 `id` 與 `venue_id` 相同） | App「仍正確」（[20261203000006](../supabase/migrations/20261203000006_admin_confirm_fact.sql)、[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充五）。需 `is_admin()`（aal2），否則 `PT403`。`p_fact_type` 用 `freshness_policies` 的鍵：`venue_core`（場地基本資料）、`venue_session`（營業時段）、`stall_fee`（攤位費方案）、`recruitment`（招商），其他 `PT400`；`p_version` 是 App 打開畫面時讀到的版本號，缺少或 < 1 `PT400`；確認方式同 `admin_create_venue`（在找資料之前就檢查，錯了一律 `PT400`）。**內容欄位一個都不動**，只把 `source_id` 換成這次自動建的來源、`verification_level` 依確認方式（官方公告 → `official_confirmed`，電話、現場 → `staff_verified`；原本是官方確認、這次用電話確認也會變成本站確認：可信度描述最近一次怎麼確認的，必須與來源一致）、`verified_at` = 現在；版本由 trigger +1。找不到、已刪除（場地含已合併），或所屬場地已刪除、已合併 `PT404`；已經結束的營業時段、攤位費方案（`valid_during` 上界 <= `taipei_today()`）`PT409`（「這個…已經結束（有效到 YYYY-MM-DD），不用確認」，版本號對也一樣）；版本號與資料庫不同 `PT409`（「這個…在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再確認」，連按兩次的第二次就是這個）。尚未開始的時段、方案，草稿場地，已截止或已額滿的招商都可以確認。先 `for update` 鎖住該列再比版本，檢查與寫入之間不會被插隊；被擋時不留下來源。費用項目、行政區、`needs_review` 都不動 |
| `admin_stale_facts(p_fact_type text default null, p_county_code text default '66000', p_limit integer default 30, p_offset integer default 0)` | `{"county_code","total","limit","offset","counts":{"venue_core","venue_session","stall_fee","recruitment","total"},"due_days":{"venue_core":365,"venue_session":30,"stall_fee":30,"recruitment":14},"items":[{"fact_type","id","venue_id","venue_short_id","venue_name","district_name","verified_at","freshness","due_days","why","detail"}]}` | App「待更新清單」（[20261203000008](../supabase/migrations/20261203000008_admin_stale_facts.sql)、[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充七）。需 `is_admin()`（aal2），否則 `PT403`。範圍：該縣市**已發佈**、未刪除、非示意的場地（草稿、已合併不列）。哪些要更新由 `private.stale_facts` 決定（首頁的 `to_update` 數同一個；誰都不能直接呼叫）：場地基本資料超過 365 天（`freshness_policies` 的 stale_after）；目前或未來有效（`valid_during` 沒有上界或上界 > `taipei_today()`）的營業時段、攤位費方案超過 30 天（政策的 stale_after 與場地清單的 30 天取短）；還在進行的招商（實際狀態不是已截止／已額滿）超過 14 天；場地的招商**全部**已截止或已額滿時不逐筆列，只列最近確認的那一筆，而且超過 30 天才列（`why` = `latest_closed`，提醒問有沒有下一期；其他都是 `overdue`）。沒有確認時間一律列；剛好等於線不算（與場地清單「剛好 30 天算 ok」相同）。每筆的 `due_days` 是它的線（天），頂層 `due_days` 是各類的線（App 拿來寫說明，不另寫死一份）。`freshness` 照 `freshness_of`（政策的線），所以 31–89 天的時段在清單上、新鮮度仍是 fresh。`detail`：時段 `{"session_type","recurrence","opens_at","closes_at","closes_next_day"}`（時間 `HH:MM`）、攤位費 `{"plan_label","goods_scope"}`、招商 `{"status"（實際狀態）,"apply_until"（報名期間結束日，不含；沒有期間或沒有結束是 null）,"deadline_at"}`、場地基本資料 null。`p_fact_type` null＝全部，或四類之一（其他 `PT400`）；縣市不存在或 null `PT404`；`p_limit` 1–50、`p_offset` 0–10000（null 或超出 `PT400`）。排序：`verified_at` 由舊到新（null 最前），同時間再依類別、id（分頁穩定）；`total` 是篩選後的數量，`counts` 不受篩選與分頁影響。唯讀 |
| `admin_analytics_export(p_kind text, p_from date, p_to date)` | table(`user_id text, stage text, cohort_date date, activity_date date`) | 需 `is_admin()`（aal2），否則 `PT403`；`p_kind` ∈ `funnel`（`user_id, stage`；場地事件只算非示意場地）／`retention`（`user_id, cohort_date, activity_date`）；台灣日期含頭尾、區間 ≤ 120 天（否則 `PT400`）。`user_id`＝install_id 加「這次匯出專用的隨機 salt」取 md5 前 16 碼，不同次匯出無法互相對應。給 `metrics_calculator.py` 交叉驗證（`scripts/db/analytics-crosscheck.sh`） |

### 5.5 輔助函式

| 簽章 | 回傳 |
|---|---|
| `taipei_today()` | date（Asia/Taipei 今天） |
| `normalize_zh(p_text text)` | text（§6.10；plpgsql、STRICT，null 回 null；輸入 > 10,000 字 `22023`） |
| `road_number_forms(p_text text)` | text[]（§6.10；路名數字的每一種寫法，第一個是原本的字、最多 5 種；null 回 null；輸入 > 10,000 字 `22023`） |
| `gen_short_id()` | text（8 碼） |
| `is_valid_recurrence(p_rule jsonb)` | boolean（§6.11） |
| `freshness_of(p_verified_at timestamptz, p_fact_type text)` | text：fresh／aging／stale／historical；`verified_at` null → historical；找不到政策 → null |
| `recruitment_effective_status(p_status recruitment_status, p_apply_window daterange, p_deadline_at timestamptz)` | recruitment_status（§6.5） |
| `recruitment_last_day(p_status recruitment_status, p_apply_window daterange, p_deadline_at timestamptz)` | date 或 null：招商中還能報名的最後一天（§6.5；20261226000011） |
| `venue_operating_days_per_month(p_venue_id uuid)` | numeric 或 null（§6.3） |
| `stall_fee_daily_estimate(p_plan_id uuid, OUT daily_estimate_min int, OUT daily_estimate_max int, OUT estimate_assumptions jsonb)` | §6.3 |
| `venue_daily_fee_range(p_venue_id uuid, OUT daily_fee_min integer, OUT daily_fee_max integer, OUT has_commission boolean)` | 場地現行方案的估算範圍（無法估算的方案略過）；`has_commission`＝任一現行方案有百分比計價的 `commission`（[20261201000002](../supabase/migrations/20261201000002_fee_estimate_rule.sql)） |
| `assert_text_array_param(p_name text, p_values text[])` | void；陣列 > 50 個值或任一值 > 64 字 → `22023`（公開 RPC 共用） |
| `private.is_safe_https_url(p_url text)` | boolean：公開網址檢查（`https://`、主機名稱英數字開頭、沒有帳密、沒有空白與控制字元（含全形空白、不換行空白、BOM）、≤ 2048 字；呼叫端先去頭尾空白；null 回 null）。與 `create_staff_source`、招商報名網址同一套規則；只給 `admin_*` RPC 內部用（anon、登入者不能直接呼叫；20261203000010） |

### 5.6 視圖（全部 `security_invoker = true`）

**`v_venue_cards`**：場地卡片＋詳情頁（排除已刪除；anon 看不到草稿）。

| 欄位群 | 欄位 |
|---|---|
| 識別 | `id`、`short_id`、`name`、`aliases`、`venue_kind`、`legal_basis`、`status`、`is_demo`、`needs_review` |
| 行政區 | `district_code`、`district_name`、`county_code`、`county_name`、`county_short_name`、`is_outlying` |
| 位置與聯絡 | `address`、`lng`、`lat`、`description`、`manager_org`、`contact_phone`、`website_url`、`social_url`、`parent_venue_id`、`merged_into_id`（後兩者只在目標是公開場地時才有值，否則 null） |
| 可信度 | `verification_level`、`verified_at`、`freshness`（venue_core） |
| 來源 | `source_id`、`source_title`、`source_kind`、`source_url`、`source_license`、`source_attribution` |
| 時段 | `session_types text[]`（目前或未來有效時段的類型）；`weekdays smallint[]`（最後一欄，20261227000001）＝每週哪幾天營業，定義同 `find_venues`（農曆、不定期、還沒有資料的不列；不知道＝空的，不是 null）。鄉鎮市區的卡片寫每週哪幾天營業，清單的先後也看它（`src/lib/venueOrder.ts`） |
| 租金 | `rent_min`、`rent_max`、`rent_unit`、`fee_verified_at`、`fee_freshness`——取現行方案中**最多方案使用的租金單位**那一組的原始金額（**不是**每營業日估算）。**沒有 `has_commission`**：以本視圖為來源的卡片（鄉鎮市區清單）無法顯示「另有抽成」，只有 `find_venues` 的卡片能。`has_fee_plan boolean`（20261225000006）＝場地頁列得出至少一個攤位費方案，定義同 `find_venues`：租金是 null 時，卡片靠它分「有方案」與「一個方案都沒有」。`fee_goods_limited boolean`（20261226000010）＝目前有效的方案全部限定品項，定義同 `find_venues`：卡片在金額旁邊寫「只適用部分品項」。**已知限制**：旗標看全部方案，金額只取一種計價單位；一個場地同時有不限品項的月租和只限某種品項的日租時，卡片可能只寫後者、又不寫「只適用部分品項」（場地頁兩個方案都看得到）。2026-12-27 查正式資料：公開場地 0 個這樣，只有示意資料的東區公有零售市場是；之後有真的場地遇到再改視圖 |
| 招商 | `recruitment_status`（實際狀態；多筆時優先序 open > always_open > not_announced > full > closed，再依 updated_at 新到舊）；`recruitment_last_day date`（20261226000011）＝招商中的最後一天（§6.5）：卡片寫「12/28（一）截止」 |
| 版本 | `version`、`updated_at` |

**清單卡片要多讀一欄**：先寫 migration 加在視圖最後面（`find_venues` 也要就一起加）並部署，再把欄位加進 App 的 `VENUE_CARD_COLUMNS`。順序反了，鄉鎮市區清單整頁讀不到（推送前檢查會擋）；忘了加進清單不會出錯，只會永遠不寫，所以 Jest `venueCardContract.test.ts` 比對「要的欄位＝讀的欄位」。

**`v_district_venue_counts`**：區域頁分類磚。`district_code`、`county_code`、`session_type text`、`venue_count integer`。只算 published、未刪除、目前或未來有效時段；只列 > 0 的組合；同一場地有多種時段會分別計入（區內總數改用 `v_district_venue_totals`；migration 010 的註解寫「以 `v_venue_cards` 計數」已過時）。**含 `legal_basis = 'unknown'`**（與 `v_venue_cards` 一致，與 `find_venues` 預設不同）。

**`v_county_venue_counts`**：`county_code`、`venue_count integer`，22 列（每縣市一列，沒有場地也列出 0）。首頁地圖件數用。`venue_count` 後面四欄（migration `20261225000007`、`20261226000001`，都是 `integer`）說「其中幾個有那種資料」，給首頁與找攤位講清楚有幾個場地沒算進來（APP_SPEC §4.1、§4.5）：

- `session_venue_count`：有營業時段（未刪除、還沒結束；還沒開始的也算），和 `v_venue_cards.session_types` 不是空的同一條線。只知道是哪一種市場的（營業日未提供）也算：用時段類型篩選時找得到
- `fee_venue_count`：場地頁列得出攤位費方案，定義同 `has_fee_plan`
- `goods_venue_count`：登記了至少一個可擺類別（`venue_goods`）
- `open_days_venue_count`：有任一知道營業日的時段（`recurrence` 的 `kind` 不是 `unknown`；農曆、不定期算知道）。用星期篩選時看這一欄，不能用 `session_venue_count`

最後一欄 `session_counts jsonb`（migration `20261226000003`）：各時段類型各有幾個場地，例 `{"night_market": 17, "morning_market": 56}`。只列 > 0 的類型，沒有資料的縣市是 `{}`。首頁選時段、縣市摘要卡用。

- 為什麼放在這裡：以前首頁選「夜市」要逐縣市查 `v_district_venue_totals`、`v_district_venue_counts` 再加總，22 個縣市就是 44 個請求；App 一次只送 2 個，點了縣市標記要等約 10 秒才列得出場地（每個請求 0.4 秒時，2026-12-26 量到）。這個視圖首頁本來就讀一次、存在手機上
- ＝`v_district_venue_counts` 依縣市加總（一個場地只屬於一個鄉鎮市區，不會重複算），和鄉鎮市區頁的分類磚是同一條線
- 不能相加成總數：同時有早市和黃昏市場的場地兩邊都算
- 成本：正式資料的副本（1,161 個公開場地）上，整個視圖從約 10 毫秒變約 16 毫秒

**`v_district_venue_totals`**：`district_code`、`county_code`、`venue_count integer`、`other_venue_count integer`，368 列（0 也列出）。縣市頁、區域頁的區內總數（一個場地只算一次）。`other_venue_count`（migration `20261204000004`）是「其他」分類磚的數字：有任一假日市集／廟會／日間市場／其他時段的場地數，一個場地只算一次，時段條件與 `v_district_venue_counts` 相同。「其他」磚不能把 `v_district_venue_counts` 的四種時段相加：同時有假日市集與廟會的場地會被算兩次，磚的數字就和點下去的清單筆數對不起來（`supabase/tests/67_district_tile_counts.sql` 逐區比對四個磚與清單筆數，審核員看到的也一樣）。最後一欄 `session_venue_count`（migration `20261225000007`）＝這一區有營業時段的場地數，定義同上：`venue_count` 減掉它就是分類磚算不到的場地數。

- 兩個計數視圖只算 published、未刪除場地，條件寫死（工作人員看到的數字也一樣）；含 `legal_basis = 'unknown'`。
- **App 一律讀這些視圖計數**，不要把 `v_venue_cards` 的列拉回前端自己數（PostgREST `max_rows` ≤ 1000 會默默截斷）。

**`v_stall_fee_plan_summary`**：攤位費方案摘要（排除已刪除方案與已刪除場地；含歷史方案）。

| 欄位群 | 欄位 |
|---|---|
| 方案 | `plan_id`、`venue_id`、`plan_label`、`location_tier`、`goods_scope`、`stall_width_m`、`stall_depth_m`、`size_note`、`valid_during`、`is_current`（期間含今天）、`observed_at`、`note`、`version` |
| 場地 | `venue_name`、`venue_short_id`、`is_demo`、`district_code`、`district_name`、`county_code`、`county_name` |
| 可信度 | `verified_at`、`freshness`（stall_fee）、`verification_level`、`source_id`、`source_title` |
| 租金 | `rent_min`、`rent_max`、`rent_unit` |
| 另列項目 | `has_electricity_fee`、`has_water_fee`、`has_deposit`、`deposit_min`、`deposit_max`、`deposit_refundable`、`has_commission`（＝`commission_pct_min` 有值，與 `find_venues` 相同）、`commission_pct_min`、`commission_pct_max` |
| 明細 | `components jsonb`（每項：id、component、amount_min、amount_max、pct_min、pct_max、unit、refundable、note） |
| 估算 | `daily_estimate_min`、`daily_estimate_max`、`estimate_assumptions`（§6.3；為 null 時看 `blocked_by`） |

**`v_recruitment_notices`**（migration `20261227000002`）：現在能報名的招商，一筆一列；找攤位「分享招商清單」用（App 用場地 id 一次讀完，最多 50 個場地）。

- 欄位：`id`、`venue_id`、`status`、`apply_window`、`deadline_at`、`apply_url`、`source_url`（那一筆招商的來源網址，不是場地的；沒有就是 null）
- 只列實際狀態（§6.5）是 `open`、`always_open` 的，場地只算已發佈的，條件寫死（工作人員看到的也一樣）。和 `find_venues` 的 `p_recruiting_only` 同一批場地：清單上有的，這裡一定讀得到公告（測試 44 用四種身分各比一次）
- 為什麼不加進 `find_venues`：每張清單卡片都要多帶網址，只有分享時才用得到

### 5.7 錯誤碼

PostgREST v14 的 SQLSTATE→HTTP 對照中，`P0*`（P0001 除外）與 `55*` 都會變成 **500**，所以用戶端錯誤一律用自訂碼 **`PTxyz`**（xyz 就是 HTTP 狀態）。舊的 `P0002`、`55000` 已全部改成 `PT404`、`PT409`。

| SQLSTATE | 意思 | PostgREST HTTP | App 分類（`src/lib/apiError.ts`） |
|---|---|---|---|
| `42501` | 權限不足：工作人員未過 aal2、anon 呼叫管理 RPC、**審核自己的投稿**、審核員設定高可信度／`legal_basis`、**讀不開放的欄位**（含 `select=*`） | 未登入 401／已登入 403 | forbidden |
| `22023` | 參數錯誤：patch > 16 KB、座標不在臺灣、匯入 > 200 列、區判定失敗、`q` > 100 字、`normalize_zh`／`road_number_forms` > 10,000 字、陣列 > 50 個值或值 > 64 字、代碼格式錯、投稿 patch 內的非 https 網址 | 400 | invalid_input |
| `23502` | 必填為空（例：manual 區卻沒給 district_code） | 400 | invalid_input |
| `23503` | 外鍵不存在 | 409 | conflict |
| `23505` | 重複（收藏、待審投稿、縣市意願、row_no、同區同名場地、同一上傳者的重複照片） | 409 | conflict（縣市意願視為成功） |
| `23514` | CHECK 不符（含非 https 網址、Storage 路徑格式、公開場地指向草稿） | 400 | invalid_input |
| `23P01` | 攤位費期間重疊（EXCLUDE） | 400 | invalid_input |
| `PT400` | 參數錯誤（後來新增的 RPC 用這個，不用 `22023`）：`track_events` 整批不合格（> 50 筆、> 16 KB、平台／版本／schema_version／id 不對）、`admin_analytics_*`、`admin_list_venues`、`admin_stale_facts` 參數超出範圍、`admin_create_venue`、`admin_add_session`、`admin_replace_session`、`admin_add_fee_plan`、`admin_replace_fee_plan`、`admin_add_recruitment`、`admin_update_recruitment`、`admin_confirm_fact`、`admin_update_venue`、`admin_fix_venue_typo`、`admin_update_venue_about`、`admin_set_venue_status`、`admin_set_venue_operating_status`、`admin_delete_venue`、`admin_delete_fact`、`admin_add_closure`、`admin_delete_closure`、`admin_update_venue_location`、`admin_accept_venue_location`、`admin_set_venue_district`、`admin_reclassify_legal_basis`、`admin_reclassify_venue_kind`、`admin_put_stall_lists`、`admin_put_recruitments`、`admin_put_closures`、`admin_mark_venue_closed`、`admin_mark_venue_paused`、`admin_fill_venue_contact`、`admin_correct_venue_phone`、`admin_end_fee_plan`（缺 id 或版本號）欄位不合格（訊息是給創辦人看的白話，App 直接顯示）；要補的管理單位與電話都已經有了（`admin_fill_venue_contact`）；正確的電話和原本的一樣（`admin_correct_venue_phone`）；一次發佈的清單不是陣列、空的、超過 50 個、格式不對、同一個場地兩次（`admin_publish_venues`，整批不做）；只改錯字卻送了類型、合法性、網址，或新增、清空地址與管理單位（`admin_fix_venue_typo`）；座標不在臺灣範圍內（含行政區 500 公尺緩衝外）、只修正標記卻送了確認方式、位置和原本一樣（`admin_update_venue_location`）；別名清單是 null、多層、有 null、含分隔符號或換行，內容和原本一樣（`admin_update_venue_about`）；資料種類是場地（請改用「下架」）或不認得、原因空白或超過 200 字（`admin_delete_fact`）；休市第一天沒填、沒給最後一天這個鍵、最後一天早於第一天、已經過了、第一天在 365 天以後、超過 366 天、原因沒選或不認得、公開說明超過 200 字（`admin_add_closure`）；要取消的休市已經結束（`admin_delete_closure`）；行政區代碼格式不對、找不到這個區、和目前一樣、離場地位置超過 2 公里、不是人工指定卻要改回自動、改回自動但位置在區界外超過 500 公尺（`admin_set_venue_district`）；讀改行政區的資料缺場地 id（`admin_venue_district_options`） | 400 | invalid_input |
| `PT403` | 權限不足：非管理員（或沒過 aal2）呼叫 `admin_analytics_*`、`admin_create_venue`、`admin_dashboard_stats`、`admin_list_venues`、`admin_add_session`、`admin_replace_session`、`admin_add_fee_plan`、`admin_replace_fee_plan`、`admin_add_recruitment`、`admin_update_recruitment`、`admin_confirm_fact`、`admin_stale_facts`、`admin_update_venue`、`admin_fix_venue_typo`、`admin_update_venue_about`、`admin_set_venue_status`、`admin_publish_venues`、`admin_set_venue_operating_status`、`admin_delete_venue`、`admin_delete_fact`、`admin_add_closure`、`admin_delete_closure`、`admin_update_venue_location`、`admin_accept_venue_location`、`admin_venue_district_options`、`admin_set_venue_district`、`admin_reclassify_legal_basis`、`admin_reclassify_venue_kind`、`admin_put_stall_lists`、`admin_put_recruitments`、`admin_put_closures`、`admin_mark_venue_closed`、`admin_mark_venue_paused`、`admin_fill_venue_contact`、`admin_correct_venue_phone`、`admin_end_fee_plan` | 403 | forbidden |
| `PT404` | 找不到：投稿、場地、匯入批次／列、資料來源、縣市代碼（`admin_dashboard_stats`、`admin_list_venues`、`admin_stale_facts`）、要加時段、攤位費或招商的場地已刪除或合併（`admin_add_session`、`admin_add_fee_plan`、`admin_add_recruitment`；寫入包的 `admin_put_stall_lists`、`admin_put_recruitments` 也是）、要更新、確認或修改的資料已刪除（含剛更正過的攤位費方案、營業時段）或所屬場地已刪除／合併（`admin_update_recruitment`、`admin_confirm_fact`、`admin_replace_fee_plan`、`admin_replace_session`、寫入包的 `admin_end_fee_plan`）、寫入包要換掉的那一筆招商不存在、已刪除或不是這個場地的（`admin_put_recruitments`）、要修改基本資料、改錯字、別名與簡介、改狀態、下架、刪除、改位置、改行政區的場地已刪除或合併（`admin_update_venue`、`admin_fix_venue_typo`、`admin_update_venue_about`、`admin_set_venue_status`、`admin_set_venue_operating_status`、`admin_delete_venue`、`admin_update_venue_location`、`admin_accept_venue_location`、`admin_venue_district_options`、`admin_set_venue_district`、`admin_reclassify_legal_basis`、`admin_reclassify_venue_kind`、`admin_mark_venue_closed`、`admin_mark_venue_paused`、`admin_fill_venue_contact`、`admin_correct_venue_phone`）、要刪除的時段、方案、招商不存在、已刪除（含連按兩次、剛更正過的時段與方案）、種類和 id 對不上，或所屬場地已刪除／合併（`admin_delete_fact`）、要加休市的場地已刪除或合併（`admin_add_closure`、寫入包的 `admin_put_closures`）、要取消的休市不存在（含連按兩次）或所屬場地已刪除／合併（`admin_delete_closure`）；**投稿目標不存在、草稿或已刪除**（三者訊息相同，不能拿來探測草稿） | 404 | not_found |
| `PT409` | 版本衝突（樂觀鎖；含 `admin_update_recruitment`、`admin_confirm_fact`、`admin_replace_fee_plan`、`admin_replace_session`、`admin_update_venue`、`admin_fix_venue_typo`、`admin_update_venue_about`、`admin_set_venue_status`、`admin_set_venue_operating_status`、`admin_delete_venue`、`admin_delete_fact`、`admin_update_venue_location`、`admin_accept_venue_location`、`admin_set_venue_district`、`admin_reclassify_legal_basis`、`admin_reclassify_venue_kind`、`admin_mark_venue_closed`、`admin_mark_venue_paused`、`admin_fill_venue_contact`、`admin_correct_venue_phone`、`admin_end_fee_plan` 的「打開之後被改過了」）、已經結束的時段／方案不用確認或不能修改（`admin_confirm_fact`、`admin_replace_fee_plan`、`admin_replace_session`、`admin_end_fee_plan`）、修改後與另一個同名同品項方案期間重疊（`admin_replace_fee_plan`）或與另一個一樣的時段期間重疊（`admin_replace_session`）、同區同名場地（`admin_create_venue`、`admin_update_venue`、`admin_fix_venue_typo`、改位置搬到有同名場地的區 `admin_update_venue_location`、改行政區到有同名場地的區 `admin_set_venue_district`）、不是「位置要確認」的場地按了位置沒錯（`admin_accept_venue_location`）、不在可以直接調整的分類組合，或要改的公有市場、合法夜市、攤販集中區已經有人查證過（`admin_reclassify_legal_basis`；可以直接改的只有私人場地↔民有市場、待驗證的公有市場→民有市場、待驗證的合法夜市或攤販集中區→合法性未查證）、暫停營業或已歇業的場地不能在 App 改成草稿或發佈、已經是那個狀態、上層場地沒公開或還有公開的下層與合併到它的場地（`admin_set_venue_status`；`admin_publish_venues` 不丟出，同樣的錯誤碼與訊息放在那個場地的結果裡，`PT404` 也一樣）、草稿不能暫停或歇業、已經是那個營業狀態（`admin_set_venue_operating_status`）、寫入包要標已歇業、暫停或恢復營業的場地是草稿、已經是那個狀態或有人查證過（`admin_mark_venue_closed`、`admin_mark_venue_paused`）、寫入包要補管理單位與電話的場地已歇業、有人查證過或已經有不同的（`admin_fill_venue_contact`）、寫入包要改正電話的場地已歇業、有人查證過，或現在的電話不是寫錯的那一支（`admin_correct_venue_phone`）、寫入包要結束的攤位費方案有人查證過（`admin_end_fee_plan`）、寫入包要換掉的那一筆招商被改過、有人查證過，或場地已經有另一筆一樣的（`admin_put_recruitments`）、還有公開的下層或合併到它的場地不能刪（`admin_delete_venue`）、同一場地已有相同的營業時段（`admin_add_session`）、和同一場地還沒結束的休市重疊（`admin_add_closure`）、同名同品項的現行攤位費方案（`admin_add_fee_plan`）或內容完全相同的招商（`admin_add_recruitment`、`admin_update_recruitment`）、狀態不允許此操作（已審核的投稿、已完成的批次、已處理的列、目標已變草稿／刪除、尚未開始的時段／方案不能 close） | 409 | conflict |
| `PT429` | 限流：投稿（每小時、每天、每人待審 5 筆、全站待審 500 筆）、檢舉、照片、縣市意願天花板；`track_events`（同一安裝每小時 600 筆、全站每分鐘 6,000 筆、原始事件表超過 150 MB 的斷路器） | 429 | rate_limited |

> **App 判斷錯誤先看回應 body 的 `code`，再看 HTTP 狀態**（`classifyApiError`）。只重試網路錯誤與 5xx（TanStack Query 最多 3 次、上限 30 秒；supabase-js 內建重試已關閉）；`PT429`、`PT404`、`PT409` 與其他 4xx 不重試。舊碼 `P0002`／`55000` 仍被歸為不重試的用戶端錯誤（相容用）。限流一律顯示「操作太頻繁，請稍後再試」（畫面可依情境改寫）。

### 5.8 App 端呼叫守則（Claude Code 實作時）

- [ ] 欄位明列；空間查詢只走 RPC；分頁用 `p_limit`／`p_offset`。
- [ ] 座標送出前四捨五入到小數 3 位（[ADR-0006](./adr/0006-offline-cache-and-request-control.md)）。
- [ ] 權限只用 `rpc('my_roles')` 判斷 UI（`private.user_roles` 讀不到）；真正的擋在 RLS／RPC。
- [ ] `county_interest` 用一般 insert；`23505` 當成功。
- [ ] 投稿／版本衝突：update／close 一定帶 `base_version`＝讀到的 `version`。
- [ ] 錯誤看 `code`（`src/lib/apiError.ts`）：`PT429` 顯示「操作太頻繁，請稍後再試」、不要自動重送；`PT409` 提示重新載入；`PT404` 顯示「找不到（可能已下架）」。
- [ ] 計數讀 `v_county_venue_counts`／`v_district_venue_totals`／`v_district_venue_counts`，不拉場地列回前端數。
- [ ] 公開 RPC 輸入先在前端夾住：`search_venues`／`search_places` 的 `q` 去空白並截到 100 字、`venues_in_bbox` 的 `p_limit` ≤ 300、陣列 ≤ 50 個值。
- [ ] 不用 `select('*')`、不用不帶欄位的 `.insert().select()`／`upsert`（欄位層級授權會回 401／403）。
- [ ] 匿名使用統計只經 `src/services/analytics`（記憶體批次、經 `requestQueue`）呼叫 `track_events`；畫面不要自己呼叫。`PT400` 丟棄、`PT429` 丟棄並暫停 10 分鐘、5xx／網路錯誤用同一個 `batch_id` 重送（[ADR-0008](./adr/0008-analytics.md)）。

---

## 6. 關鍵規則

### 6.1 行政區自動判定（trigger `t10_assign_district`）

```mermaid
flowchart TD
  A["寫入 venues<br/>新增，或改 location／district_source／district_code"] --> B{"district_source = manual？"}
  B -->|是| M["保留人工指定的區<br/>沒給 district_code → 23502"]
  B -->|否| C{"座標落在某區界內？<br/>ST_Covers"}
  C -->|是| AUTO["district_source = auto"]
  C -->|否| D{"500 公尺內有區界？"}
  D -->|是| N["取最近的區<br/>district_source = nearest<br/>needs_review = true"]
  D -->|否| E["拒絕 22023<br/>請確認位置或改人工指定"]
```

- trigger 是 SECURITY DEFINER（呼叫者沒有 private 權限也能讀邊界）；改回 INVOKER 時管理員直接寫入會 permission denied（mutation 測試 M18 會抓到）。
- 要讓 manual 場地重新自動判定：App「改行政區」→「改回依位置自動判定」（`admin_set_venue_district` 帶 null；位置在區界外超過 500 公尺會被擋，請先改位置），Dashboard 用 `admin_upsert_venue` 帶 `"district_source":"auto"`。人工指定：App「改行政區」（`admin_set_venue_district` 帶 8 碼代碼，只能選位置 2 公里內的區）。

### 6.2 臺灣範圍檢查 `private.point_in_taiwan(lng, lat, 1000)`

- 先粗框（經度 118.0–122.5、緯度 21.5–26.5），再判斷是否在**任一縣市邊界 1 公里內**（private 邊界）。
- 用在：投稿 patch 的 lng／lat、`admin_upsert_venue`、`admin_set_venue_location`、venues 匯入列（以上 1 公里）；`admin_create_venue`、`admin_update_venue_location`（500 公尺，和行政區 trigger 的緩衝一樣，管理員才會看到「重新選位置」而不是 trigger 的錯誤）。`venues.location` 另有粗框 CHECK 當後備。
- 邊界是簡化版：被簡化掉的極小島礁可能被誤擋（待確認，§12）。

### 6.3 攤位費「每營業日估算」

**每月營業日**（`venue_operating_days_per_month`，只看**目前有效**、未刪除的時段，取聯集）：

| 規則 | 換算 |
|---|---|
| weekly、daily（扣除 except_byday） | 不重複營業星期數 × 365.25 ÷ 7 ÷ 12（每個星期幾約 4.35 天／月） |
| lunar_monthly | 不重複農曆日數直接加（初一、十五 → 2 天／月） |
| irregular | 不計 |
| 全部無法推算 | null |

**公式**：每日估算 ＝ Σ（`per_operating_day` 金額）＋ Σ（換算成月費的金額）÷ 每月營業日；min 用 `amount_min`、max 用 `amount_max`（null 視同 min），四捨五入成整數。

| 換算成月費 | 係數 |
|---|---|
| `per_calendar_day` | × 365.25 ÷ 12（≈ 30.44） |
| `per_week` | × 365.25 ÷ 7 ÷ 12（≈ 4.35） |
| `per_month` | × 1 |
| `per_quarter` | × 1/3 |
| `per_year` | × 1/12 |

| 納入 | 排除（列在 `excluded_components` 並附原因） |
|---|---|
| `rent`、`management`、`cleaning`、`association_dues`、`electricity`、`water`，且為金額型、單位是上表或 `per_operating_day` | 抽成（百分比）、押金、報名費、抽籤費；**非租金**的 `per_event`、`one_time`、`per_kwh`、`per_lamp`（依用量）與日後新增的非時間單位 |

**保守規則**（[migration 20261201000002](../supabase/migrations/20261201000002_fee_estimate_rule.sql)、[ADR-0010](./adr/0010-fee-estimate-rule.md)）：**租金**無法換算時不是「排除這一項」，而是**整個方案的估算為 null**。估算為 null 的原因依序判斷，寫在 `estimate_assumptions.blocked_by`：

| 順序 | `blocked_by` | 條件 | `reason`（例） |
|---|---|---|---|
| 1 | `rent_not_convertible` | 任一 `rent` 沒有金額（按營業額比例），或單位不是上表的時間單位（按檔、一次性、按度、按燈、日後新增的單位） | 「租金按檔計價，無法換算每營業日」 |
| 2 | `no_recurring_fee` | 沒有任何可換算的定期費用 | 「沒有可換算成每日的定期費用」 |
| 3 | `operating_days_unknown` | 有項目需要每月營業日但推算不出 | 「無法由營業時段推算每月營業日（時段不規則或尚未建檔）」 |

- 可換算的單位用**白名單**（`per_operating_day`、`per_calendar_day`、`per_week`、`per_month`、`per_quarter`、`per_year`）；新增的 `fee_unit` 預設不能換算。
- 一個方案有多筆無法換算的租金時，`reason` 依固定優先序挑一筆：按營業額 → 按檔 → 一次性 → 按度／按燈 → 其他（DB 與前端的資料列順序不同，用優先序兩邊才會是同一句話）。
- **沒有租金項目的方案不受第 1 條影響**（例：抽成＋清潔費、只有管理費），照其他定期費用估算；抽成另以 `has_commission` 標示。這點列在 ADR-0010「待確認」。
- `estimate_assumptions` 鍵：`operating_days_per_month`、`days_basis`（`venue_sessions`）、`month_days`（30.4375）、`formula`、`included_components`、`excluded_components`、`reason`、`blocked_by`（有估算時為 null）。App「怎麼算的？」直接顯示它（[APP_SPEC §4.4](./APP_SPEC.md)）。
- **前後端共用案例**：`src/lib/__tests__/fixtures/fee_cases.json`（37 個情境，期望值依公式手算）。jest（`src/lib/__tests__/feeShared.test.ts`）直接讀；`supabase/tests/65_fee_shared.sql` 標記之間的區塊由 `npm run db:gen-fee`（`scripts/db/gen-fee-cases.mjs`）把 JSON 原文嵌進去，由 `npm run db:test` 以 anon 身分比對每個方案的估算、`reason`、`blocked_by`、`has_commission`、場地估算範圍，以及 `find_venues` 在 19 個費用上限下回傳的場地。jest 會比對嵌入的內容與 JSON 原文，忘記重新產生就失敗。改規則時：先改 JSON → `src/lib/fee.ts` → 新 migration → `npm run db:gen-fee`。
- 示意資料實算（測試 60 鎖定）：北屯假日市集月租 6,000–9,000、週六日 → 每月約 8.70 天 → **690–1,035／營業日**；東區市場月租 4,500–6,000＋管理 600＋清潔 300、週二到週日 → **207–264**；北區夜市日租 800–1,200＋清潔 50 → **850–1,250**；豐原廟口（方案 9，租金按檔）→ null、`blocked_by = rent_not_convertible`。
- ⚠ 沒有租金的抽成方案若另有固定費用（例：抽成 10–15%＋清潔費 100／營業日），估算只算固定費用（約 NT$100），會偏低並可能通過 `p_max_daily_fee` 篩選；UI 必須同時顯示 `has_commission`（卡片「另有抽成」）。

### 6.4 新鮮度政策（`freshness_policies`，seed 02）

| fact_type | 近期 fresh | 老化 aging | 可能過時 stale | 歷史 historical |
|---|---|---|---|---|
| `venue_core` 場地本體 | < 365 天 | 365–729 | 730–1094 | ≥ 1095 |
| `venue_session` 營業時段 | < 90 | 90–179 | 180–364 | ≥ 365 |
| `stall_fee` 攤位費 | < 30 | 30–89 | 90–179 | ≥ 180 |
| `recruitment` 招商 | < 14 | 14–29 | 30–89 | ≥ 90 |

- 依「距 `verified_at` 多久」即時計算；`verified_at` 為 null → historical。
- 前端 `src/lib/freshness.ts` 用同一組數字；改門檻＝改 seed 02＋改前端＋改測試，同一個 PR（[APP_SPEC §5.3](./APP_SPEC.md)）。
- UI 對應（[APP_SPEC §5.4](./APP_SPEC.md)）：確認過的 stale／historical 顯示「資料可能過時」；`verified_at` 為 null 的時效雖然是 historical（待更新清單照樣列出來），畫面上顯示「待驗證」＋「尚未確認」（2026-12-11 修訂）。

### 6.5 招商「實際狀態」

`recruitment_effective_status(status, apply_window, deadline_at)`：

- `status = 'open'` **且**（`deadline_at <= now()` **或** `apply_window` 有上界且上界 ≤ `taipei_today()`）→ 回 `closed`。
- 其他狀態原樣回傳。daterange 上界不含：`[2026-11-15,2026-12-31)` 最後一天是 12/30，12/31 起視為截止。
- `v_venue_cards.recruitment_status`、`find_venues`（回傳欄與 `p_recruiting_only`）都用實際狀態；`recruitments.status` 欄位本身不改寫。
- 詳情頁直接讀 `recruitments` 原始列，前端用**同一條規則**算實際狀態（`src/lib/recruitment.ts` 的 `effectiveRecruitmentStatus`），已過截止就顯示「已截止」＋一句說明（[APP_SPEC §4.4](./APP_SPEC.md)），與清單卡片一致。

**招商中的最後一天** `recruitment_last_day(status, apply_window, deadline_at)`（20261226000011；前端 `recruitmentLastDay` 同一條規則）：

- 實際狀態是 `open` 才有值，其他（常態招商、尚未公告、額滿、已截止）都是 null。
- 截止時刻換成台灣日期；那一刻（含）起不能報名，所以剛好 00:00 截止時是前一天。報名期間的上界不含，也是前一天。兩個都有取早的，都沒有是 null。
- 一個場地有好幾筆招商中時取最早截止的（`v_venue_cards`、`find_venues`、`get_venue_detail` 都是），免得攤販錯過。

### 6.6 投稿流程

```mermaid
stateDiagram-v2
  [*] --> pending: 送出（trigger 檢查）
  pending --> approved: 核准且版本相符
  needs_info --> approved: 核准且版本相符
  pending --> conflict: 核准時版本不符
  needs_info --> conflict: 同上
  pending --> rejected: reject_submission
  needs_info --> rejected: reject_submission
  conflict --> rejected: reject_submission
  pending --> needs_info: 審核員改狀態
  conflict --> needs_info: 審核員改狀態
  pending --> superseded: 審核員改狀態
  conflict --> superseded: 審核員改狀態
```

**送出時（BEFORE INSERT trigger，依序）**

1. 伺服器決定的欄位一律覆寫：`submitter_id = auth.uid()`、`status = pending`、審核欄位清空、`created_at = now()`。
2. `pg_column_size(patch) ≤ 16 KB`，否則 `22023`。
3. `create` 不可有 `target_id`；其他 op 必須有；**目標（子表看所屬場地；子表新增看 patch 的 `venue_id`）必須是公開場地**（`private.submission_target_visible`）——不存在、草稿、已刪除一律回**同一個** `PT404` 訊息（不能拿投稿探測草稿）；`update`／`close` 必須有 `base_version`；`update` 的 patch 不可為空。
4. patch 檢查（`private.check_submission_patch`）：只准白名單欄位；修改時不能改 `venue_id`；新增必填（venues：name、venue_kind、lng、lat；venue_sessions：venue_id、session_type、recurrence；stall_fee_plans：venue_id、plan_label；recruitments：venue_id、status）；以目標表型別試解析；recurrence 合法；lng／lat 成對、為數字、在臺灣 1 km 內；網址欄位（`website_url`、`social_url`、`apply_url`）只收 `https://`（否則 `22023`）；venues 的 status 只能改成 published／temporarily_closed／permanently_closed；components 為物件陣列、鍵限 component、amount_min、amount_max、pct_min、pct_max、unit、refundable、note。
5. 限流（只對 API 登入者；SQL／系統寫入 `auth.uid()` 為 null 不受限）：先取該使用者的 advisory lock 再計數 → 1 小時內 ≥ **10** 筆、或 24 小時內 ≥ **30** 筆（不論狀態）、或**自己待審已有 5 筆** → `PT429`；再取全站一把鎖 → 全站待審 ≥ **500** 筆 → `PT429`（緊急煞車）。有鎖，併發請求不能一起超過上限。上限在 `app_settings.submission_limits`（`per_hour`、`per_day`、`max_pending_per_user`、`max_pending`）。
6. `dedupe_key = md5(target_table ‖ target_id ‖ op ‖ patch)`；同人同內容已在待審 → `23505`。

**核准時（`approve_submission`）**

1. 要求 aal2 的審核員或管理員 → 鎖投稿列（找不到 `PT404`）→ **投稿者是自己就拒絕（`42501`，admin 也一樣）** → 狀態須為 pending／needs_info（否則 `PT409`）→ 合併 `p_overrides`（可信度設 `official_confirmed`／`staff_verified` 或設 `legal_basis` **只限 admin**，否則 `42501`）→ 再跑一次 patch 檢查 → 目標（或所屬場地）必須仍公開，否則 `PT409`（請改用駁回）→ 設 `app.submission_id`（稽核會記錄是哪筆投稿）。
2. `report_error`：只標 approved（`applied = false`），實際修正由管理員另做。
3. `create`：自動建一筆 `data_sources`（kind `user_submission`、title「使用者投稿」、url＝evidence_url、license `fact_only`；**`note`、`created_by` 留空**，投稿 id 與審核員只在稽核紀錄）；venues 預設 `status = published`、`location_method = pin`；寫入 `source_id`、`verification_level`、`verified_at = now()`；沒指定 `legal_basis` 時為 unknown（`find_venues` 預設看不到）。
4. `update`／`close`：`select … for update` 鎖目標列；`base_version` 不符（或核准瞬間目標剛被刪）→ 投稿標 `conflict`、回傳 diff，**不套用**。相符才套用（version +1、稽核由 trigger 處理）並設 `verification_level`、`verified_at = now()`。
5. `close` 的意思：venues → status 改 temporarily_closed／permanently_closed（預設後者）；recruitments → status closed；時段／方案 → `valid_during` 上界設為今天（尚未開始的不能 close，`PT409`）。
6. `conflict` 的投稿不能再核准（`PT409`）：審核員依 diff 手動修正後標 `superseded`，或駁回。
7. 審核員也能直接改狀態（只限 `status`、`review_note`，不能改自己的投稿）；`reviewer_id`／`reviewed_at` 一律由 trigger 填入，API 無法偽造。

> 營運上待審 > 50 筆就暫停收件（[APP_SPEC §4.8.2](./APP_SPEC.md)）；資料庫目前只有「每人待審 5 筆」與「全站待審 500 筆」兩個硬上限，軟上限的設定鍵見 §11.2（建議，P1b）。

### 6.7 匯入流程（CSV → staging → 套用）

```
admin_create_import_batch → admin_import_rows（每次 ≤ 200 列，可多次）
  → admin_apply_import_batch（每次 ≤ 200 列，重複到 remaining = 0）
  → admin_get_import_batch（看錯誤列）→ admin_resolve_import_row → 再 apply
```

App（20261203000014，[APP_SPEC §4.10](./APP_SPEC.md)）：`admin_start_import`（同一交易建資料來源＋批次）→ `admin_import_rows`（每批 ≤ 200 列）→ `admin_apply_import_batch`（重複到 remaining = 0）；「最近的匯入」用 `admin_list_import_batches`，「放棄這次匯入」用 `admin_cancel_import_batch`。上傳到一半中斷的批次（uploaded）只能放棄；套用到一半的（applying）可以繼續套用或停止。App 只送 insert（不提供用匯入覆蓋既有場地），疑似重複的列直接連到那個場地的管理頁。App 匯入場地、營業時段、攤位費三種批次。寫入包（[ADR-0017](./adr/0017-direct-data-writes.md)）走同一組函式；只有寫入包會用新聞報導當來源，App 的匯入畫面沒有這個選項。場地的座標是經緯度就放在 `raw.lng`／`raw.lat`，是 TWD97 二度分帶就送 `source_crs = 3826`＋`raw_x`／`raw_y`（外島的 3825 和本島的數字範圍重疊分不出來，App 不送；[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十三）。

**`p_rows` 元素格式**（其他鍵 → `22023`）

```json
{"raw": {"name": "…", "lng": 120.68, "lat": 24.15},
 "row_no": 12, "source_crs": 3826, "raw_x": 217000.1, "raw_y": 2669000.2,
 "action": "insert", "match_venue_id": null}
```

- `raw` 必填（已對應成英文欄位名的物件；`_` 開頭的鍵會被忽略）；沒給 `row_no` 就接在目前最大列號之後。

**raw 可用鍵**

| 批次 | 鍵 |
|---|---|
| venues | name、aliases（陣列，或以 `,` `、` `;` `；` `，` 分隔的字串）、venue_kind、legal_basis、parent_venue_id、address、description、manager_org、contact_phone、website_url、social_url、status、verification_level、verified_at、location_accuracy_m（JSON 數字、0–50000 的整數，20261206000001 起檢查）、district_code（給了就是 manual）、lng、lat、location_estimated（JSON 布林，見下方「估計的位置」，20261206000001） |
| venue_sessions | 場地（見下方「場地對應」）：venue_id、venue_short_id、venue_name、district_name；內容（與 `admin_add_session` 相同）：session_type、recurrence（物件或 JSON 字串）、opens_at、closes_at、note |
| stall_fee_plans | 場地：venue_id、venue_short_id、venue_name、district_name；內容（與 `admin_add_fee_plan` 相同）：plan_label、goods_scope、stall_width_m、stall_depth_m、size_note、power_available、water_available（只收 JSON 的 true／false；不知道就**不要送這個鍵**）、restrictions、note、components（陣列，1–12 項） |

**座標系統**（伺服器端 `ST_Transform` → 4326；優先用 `raw_x`／`raw_y`＋`source_crs`，其次 `raw.lng`／`raw.lat`）

| source_crs | 名稱 |
|---|---|
| 4326 | WGS84 經緯度（預設） |
| 3824 | TWD97 經緯度 |
| 3826 | TWD97 TM2 121°（臺灣本島） |
| 3825 | TWD97 TM2 119°（澎湖、金門、馬祖） |
| 3828 | TWD67 TM2 121° |
| 3827 | TWD67 TM2 119° |

**規則**

- venues 新增：缺 name 或座標 → 錯誤列；座標不在臺灣 1 km 內 → 錯誤列（提示檢查 source_crs）；**150 公尺內同名（normalize 後）→ 不新增**，記 `match_venue_id`＋錯誤說明，由管理員改成 update 或 skip。
- venues 文字欄位（20261203000014 `private.import_clean_venue`）：name、address、manager_org、description、contact_phone、website_url、social_url 要是文字（JSON null 當成沒給），去頭尾空白（含全形空白，同 `private.trim_ws`），去完是空的就不寫；上限：名稱 100、地址 200、管理或主辦單位 100、簡介 1000 字；電話（20261204000003 起）照 `private.parse_contact_phone` 存成統一寫法、看不懂是錯誤列（原本是 ≤ 30 字的自由文字，§6.14）；網址照 `is_safe_https_url`。aliases 是字串就用 `,` `、` `;` `；` `，` 拆開，是陣列就只能放文字；去空白、去重複（保留先後）、最多 20 個、每個 ≤ 100 字。不符合的都是中文錯誤列（例：「地址不能超過 200 字」「別名要是文字」）。
- 疑似重複的說明（20261203000014 起）：150 公尺內同名 →「疑似重複：150 公尺內已有同名場地（代碼 X），沒有新增；…」；150 公尺外但同一區已有同名場地（唯一索引 `venues_district_name_uidx`，原本是英文的 unique_violation）→「疑似重複：同一區已有同名場地（代碼 X），沒有新增；…」。兩種都記 `match_venue_id`；同區同名找最近的同名場地，不含已刪除、已合併（唯一索引也不含）。
- 匯入場地：`location_method = import`、`source_id` = 批次來源；沒給 status 就是 **draft**、沒給驗證等級就是 unverified（人工確認後才發佈）。
- **估計的位置**（20261206000001，[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充二十四）：`raw.location_estimated = true`（JSON 布林；false、null＝一般座標；其他型別 → 錯誤列）＝這一列的座標是轉檔程式用門牌資料估的（路口、同一條路前後的門牌、整條路或整個里的中心），可能差幾十公尺到 2 公里。
  - 只能新增（`action = update` → 錯誤列）、一定要有座標、狀態只能是草稿（沒填或 null＝草稿；發佈、暫停營業、已歇業 → 錯誤列，這三種都是公開的）。
  - 寫入 `location_method = geocode`＋`needs_review = true`（位置要確認），行政區照常由 `t10_assign_district` 判定；`location_accuracy_m` 可以記估計誤差（App 在場地管理頁顯示）。
  - 疑似重複的範圍從 150 公尺放寬到 **3 公里**（「疑似重複：3 公里內已有同名場地（代碼 X；這一列的位置是估計的，可能有點偏），沒有新增；…」），同區同名照舊。
  - 「估計的位置還沒確認」＝`needs_review` 且 `location_method = geocode`（`private.is_estimated_location`，所有判斷都用這一支，App 的判斷寫法相同）。這種場地**不能發佈**（`admin_set_venue_status`／`admin_publish_venues` → `PT409`）。清掉的方法：「改位置」（定位方式換成 pin／gps）或「位置沒錯」（`admin_accept_venue_location`，定位方式仍是 geocode）；「改行政區」不清。區界外 500 公尺內的一般場地（import／pin，位置是準的）照舊可以發佈。
- venue_sessions／stall_fee_plans（20261204000002 起與 App 表單同一套，Dashboard 與 App 的批次都一樣）：
  - 只支援 insert（update → 錯誤列）；批次必須有來源（Dashboard 建的時段批次沒有來源 → 每一列都是錯誤列）。
  - **內容**：`private.normalize_session`／`private.normalize_fee_plan`（表單用的同一支，錯誤是中文）：星期排序、7 天全選與空的公休都存成「每天」、結束早於開始＝隔天收攤（自動判斷，不收 closes_next_day）、備註與名稱去頭尾空白（含全形）；攤位費要 1–12 個費用項目、金額是整數、寬深要一起填、「有電」「有水」只收 JSON 布林。
  - **不能自己指定**可信度、確認時間、有效期間、觀察日期、位置等級（`22023`「不支援的欄位：…」）：寫入一律 `unverified`、沒有確認時間、來源＝批次的來源；時段沒有期間限制、攤位費從今天（`taipei_today()`）起、位置等級 standard（都與表單相同）。確認過的再用「確認資料仍正確」更新。
  - **重複**：先取表單的同一把 advisory lock（`'admin_add_session:'`／`'admin_add_fee_plan:' || 場地 id`），再做表單的重複檢查——時段：目前或未來有效、類型＋營業日（整理後）＋時間都相同；攤位費：名稱去頭尾空白後相同、同品項的現行或未來方案。重複 → 不新增、錯誤列寫中文並記 `match_venue_id`（App 可以打開那個場地）。同一個檔案裡前面已經新增的列也算（重新匯入同一個檔案不會變兩份）。已結束的時段、已過期的方案不算重複。
  - **場地對應**（`private.import_resolve_venue`）：
    - 用代碼：`venue_short_id`（大小寫、前後空白不拘）或 `venue_id`（uuid，優先）。找不到、已刪除 → 錯誤列；已合併 → 錯誤列並說新代碼（不自動改掛到合併後的場地）。同時填了 `venue_name` 要對得上那個場地的名稱或別名（`normalize_zh` 後相同），否則錯誤列（防 Excel 貼錯列）。
    - 用名稱：`venue_name`（≤ 100 字）＋選填的 `district_name`（≤ 40 字；「西屯區」「臺中市西屯區」「台中西屯區」都可以）。沒刪除、沒合併的場地裡先比正式名稱、沒有才比別名（`normalize_zh`：臺／台、全半形、空白標點不計）；有行政區時只看那一區（那一區沒有正式名稱相同的才看那一區的別名），不在那一區 → 錯誤列並說在哪些區。同名不只一個 → 錯誤列並列出代碼（最多 5 個＋「…」），請他填行政區或改填代碼。草稿場地可以（剛匯入的場地是草稿）。
    - 四個場地鍵都要是文字或 null（其他型別 → 錯誤列）；名稱只有空白或標點 → 錯誤列。先用 `search_norm` 的 trigram 索引縮小範圍，再精確比對。
  - **暫時性的錯誤**（`40P01` deadlock、`55P03` 取鎖逾時）不記成錯誤列：整次呼叫失敗、交易回復（這次處理的列都還是「還沒處理」），重送就好。其他錯誤照舊記在那一列。
  - **效能**（本機 PostGIS 16，2026-12-04）：一次套用 200 列，用名稱＋行政區找場地，時段 0.25 秒、攤位費（每個方案 12 個費用項目）0.68 秒。雲端免費方案的 CPU 慢上數倍，App 套用攤位費時每次只送 50 列（時段、場地照舊 200 列），離 8 秒逾時保留足夠空間。
- 單列錯誤記在 `error`（最多 500 字）並略過，不影響其他列。
- CSV 的空白格由 App 端略過（不送那個鍵）：送空字串不會變成「未知」——power_available／water_available 不是 JSON 布林是錯誤列；restrictions、size_note、note 送空字串（去空白後是空的）存成 null（`private.normalize_fee_plan`；restrictions 在 tests/61 有測）。
- 批次狀態：還有未處理列 → applying；全部處理完且 0 列成功、有錯誤 → failed；其他 → applied。
- App 端負責：只收 CSV UTF-8、擋 Big5、預覽、營業日文字解析、攤位費的列合成方案、匯出錯誤列時對 `= + - @` 開頭加 `'`（[APP_SPEC §4.10](./APP_SPEC.md)）。
- 匯出（20261204000001，App「CSV 匯出」）不經過匯入批次：`admin_export_venues`／`admin_export_sessions`／`admin_export_fee_plans` 分頁讀取（簽章見上面的 RPC 表），App 組 CSV（場地的前 10 欄與匯入範本相同）、對 `= + - @` 開頭的格子加 `'`，App 匯入時把這個 `'` 拿掉（還原）。營業時段、攤位費的 App 匯入（2026-12-04）：讀這兩種匯出檔的前 8／18 欄（整個匯出檔也可以：「適用起日」「適用迄日」「狀態」只用來擋掉已結束、還沒開始、有結束日的列，不送伺服器），營業日文字在 App 解析成 `recurrence`；攤位費在 App 把同一個場地＋方案名稱（＋品項）的列合成方案，`admin_import_rows` 的一個元素＝一個方案（`row_no` 是方案的第一列，結果再由 App 補回整個方案的列號），每次套用 50 個方案。兩種檔案的欄位見 [APP_SPEC §4.10](./APP_SPEC.md)。

### 6.8 稽核（`private.audit_log`）

- AFTER trigger `t99_audit` 掛在（insert／update／delete）：`venues`、`venue_sessions`、`venue_closures`、`venue_goods`、`stall_fee_plans`、`stall_fee_components`、`recruitments`、`photos`、`data_sources`、`goods_categories`、`freshness_policies`、`venue_stall_lists`、`venue_stall_list_items`；`submissions`、`content_reports` 只稽核 **update**（狀態變更，只記 diff）。
- **只存差異**：insert → `{"欄位":{"new":值}}`（略過 null）；update → `{"欄位":{"old":…,"new":…}}`（只列有變的）；delete → `{"欄位":{"old":值}}`。忽略 `updated_at`、`search_norm`；沒有實際變更的 update 不記。
- **空間欄位只存雜湊**：`"md5:<32 碼>"`（venues.location）。
- `actor_id = auth.uid()`（在 Dashboard SQL Editor 直接改表時為 null → 日常維護優先用 App 管理模式）；`submission_id` 來自核准投稿時設定的 `app.submission_id`。
- 只有管理員能讀，經 `admin_audit_log()`。
- 不稽核：`favorites`、`county_interest`、投稿與檢舉的新增（量大且只是使用者輸入）、`private.*`（只能 SQL 或 RPC 寫）。
- 刪帳號時稽核紀錄不刪，但其中的使用者 uuid 會被假名化（§6.12）。

### 6.9 權限與系統設定

| 角色 | 怎麼成為 | 能做什麼 |
|---|---|---|
| anon | 沒登入（App P1 一般使用者） | 讀公開資料、呼叫查詢 RPC、`healthcheck`、登記縣市意願 |
| authenticated | 登入（P1b 起一般使用者） | 上面全部＋自己的收藏、投稿、檢舉、照片上傳、刪帳號 |
| moderator | `private.user_roles` 有 moderator 列 **且 JWT `aal = 'aal2'`**，或已過 aal2 的 admin | 讀全部事實（含草稿）、審核**別人的**投稿、處理檢舉；不能設高可信度或 `legal_basis` |
| admin | user_roles 有 admin 列 **且** JWT `aal = 'aal2'` | 全部寫入、管理 RPC、匯入、稽核、讀縣市意願；核准時可設高可信度與 `legal_basis`；**也不能審核自己的投稿** |

`private.app_settings`（只能 SQL 改；格式錯或缺少時用程式內安全預設）：

| key | 預設值 | 說明 |
|---|---|---|
| `admin_require_mfa` | `true` | 名稱沿用，但適用**全部工作人員**（admin 與 moderator）；只有明確 JSON `false` 才關閉；緊急用、用完立刻改回 |
| `submission_limits` | `{"per_hour":10,"per_day":30,"max_pending":500,"max_pending_per_user":5}` | §6.6 |
| `county_interest_limits` | `{"per_county_per_10min":10000}` | 安全天花板，不是正常限流（§3.11） |
| `report_limits` | `{"per_hour":10,"per_day":30}` | §3.10 |
| `photo_limits` | `{"per_day":20,"max_pending_objects":50}` | §3.12 |
| `analytics_limits` | `{"per_install_per_hour":600,"global_per_minute":6000,"cleanup_one_in":200,"cleanup_max_rows":5000,"suspect_clicks_per_week":200,"max_table_mb":150}` | §6.13（`track_events` 限流、順手維護機率與每次清理上限、異常點擊門檻、資料量斷路器） |

- **絕不讀 `user_metadata`** 判斷權限（[ADR-0004](./adr/0004-auth-and-roles.md)）。
- 第一位管理員：SQL 插入 `private.user_roles`＋在 App（supabase-js）完成 TOTP 註冊，步驟見 [supabase/README.md §4](../supabase/README.md)。

### 6.10 搜尋正規化 `normalize_zh`

NFKC（全形轉半形）→ 轉小寫 → 異體字 臺→台、峯→峰、舘→館 → 移除空白、零寬字元與常見標點（清單見 [migration 001](../supabase/migrations/20261130000001_extensions_helpers.sql) 註解；零寬字元見 [migration 20261201000001](../supabase/migrations/20261201000001_normalize_zh_zero_width.sql)）。前端 `src/lib/normalizeZh.ts` **必須逐條一致**。函式是 plpgsql，anon 可直接呼叫，所以輸入上限 10,000 字（`22023`），避免超長字串耗 CPU。

- **零寬字元明確列出**（ADV-07）：U+200B 零寬空格、U+200C 零寬不連字、U+200D 零寬連字、U+2060 字連接符、U+FEFF（BOM）。不依賴「空白」的定義：JS 的 `\s` 含 U+FEFF，PostgreSQL 的 `[[:space:]]` 不含，從 Excel／CSV 或網頁複製時兩邊結果會不同。
- **共用測試字串**：`src/lib/__tests__/fixtures/normalize_cases.json`。jest 直接讀；`supabase/tests/25_normalize_shared.sql` 標記之間的區塊由 `npm run db:gen-normalize`（`scripts/db/gen-normalize-cases.mjs`）把 JSON 原文嵌進去，由 `npm run db:test` 對 DB 跑同一批。jest 會比對嵌入的內容與 JSON 原文，忘記重新產生就失敗。新增規則時兩邊一起改、在 JSON 加案例。
- **改了 `normalize_zh` 之後要重算存下來的結果**（函式是 immutable）：`venues.search_norm` 用 `select private.refresh_venues_search_norm();`（沿用 trigger `t20_search_norm` 的算法；暫停 `t90_bump_version`，不跳版本號、不改 `updated_at`；稽核本來就忽略 `search_norm`，不寫紀錄；回傳改變的列數），唯一索引用 `reindex index public.venues_district_name_uidx;`。若有「只差被移除字元」的同區同名場地，重算會以 `23505` 失敗，代表資料本來就重複，要先人工合併。

**路名數字的兩種寫法 `road_number_forms`**（migration `20261225000003`；前端 `src/lib/roadNumberForms.ts` **必須逐條一致**）：輸入正規化後的關鍵字，回傳「原本的字」加上其他寫法，給 `search_venues`、`admin_list_venues` 一起比。

- 只換「數字＋段／路／街」與「第＋數字」，1–99。巷、弄、號不換；100 以上、0 開頭（100路、05街）不換；路名本身的字不會被換（「三民路」的三、「一中街」的一，後面接的不是段、路、街）。
- 「段」和「路、街、第」分成兩組各自選寫法，才認得「四維三路2段」這種路名用中文、段用數字的寫法；重複的去掉，所以一個關鍵字最多 5 種寫法。
- 共用案例在 `search_cases.json` 的 `number_forms`（20 個），Jest 與測試 22 各跑一次；兩邊另外都檢查 1–99 換過去再換回來是原本的字。

### 6.11 營業規則 `recurrence`（只允許五種，不得有多餘鍵）

| 格式 | 範例 | 規則 |
|---|---|---|
| 每週 | `{"kind":"weekly","byday":[2,4,6]}` | ISO 1–7，至少 1 個、不重複 |
| 每天（可排除） | `{"kind":"daily"}`、`{"kind":"daily","except_byday":[1]}` | except_byday 可空、不可 7 天全排除 |
| 農曆每月 | `{"kind":"lunar_monthly","days":[1,15]}` | 農曆日 1–30，至少 1 個、不重複 |
| 不定期 | `{"kind":"irregular","note":"依商圈活動公告"}` | note 為非空字串 |
| 未提供 | `{"kind":"unknown"}` | 只有 `kind`；類型從哪裡知道的寫在時段的 `note`（20261226000001，[ADR-0017 補充三十八](./adr/0017-direct-data-writes.md)） |

P1 沒有農曆對照表：App 對農曆、不定期時段**不判斷**「營業中」，`find_venues` 星期篩選也不納入。「未提供」也一樣：時段類型篩得到、星期篩不到，月租不換算成每營業日（`venue_operating_days_per_month` 不算它）。「未提供」和「不定期」不同：不定期是知道、但不是每週同一天；未提供是沒查到，不能寫成每天或不定期。

### 6.12 刪除帳號 `delete_my_account()`

App Store 5.1.1(v)。以使用者本人的 JWT 呼叫，**同一個交易內**完成：

| 動作 | 對象 |
|---|---|
| 刪除 | `profiles`、`favorites`、自己的 `user_roles`、**`auth.users` 帳號本身**、自己**未公開**（pending／rejected）的照片列 |
| 匿名化保留（設 null） | 投稿 `submitter_id`、檢舉 `reporter_id`、已公開照片 `uploader_id` |
| 清除工作人員歸屬（設 null） | 投稿 `reviewer_id`、檢舉 `handled_by`、`data_sources`／`venues`／`venue_sessions`／`venue_closures`／`stall_fee_plans`／`recruitments` 的 `created_by`、`private.import_batches.uploaded_by`、`private.user_roles.granted_by`（清 `created_by` 不跳版本號，不會讓待審投稿變成衝突） |
| 假名化 | `private.audit_log` 的 `actor_id` 與 diff 內出現的此 uuid（`uploader_id`、`submitter_id`、`storage_path` 資料夾名…）一律換成 `private.deleted_user_id()` ＝ `00000000-0000-0000-0000-00000000dead` |

- **Storage 實體檔不能用 SQL 刪**（`photos-pending/<uid>/…`）。P1b Edge Function `delete-account` 的順序（[ADR-0004](./adr/0004-auth-and-roles.md) §4）：驗證 JWT → 經 Storage API 刪該使用者的檔案 → 撤銷 Apple token → 以使用者 JWT 呼叫本函式（**它已刪除 `auth.users`**）→ **不要再呼叫 `auth.admin.deleteUser`**（若仍呼叫，「找不到使用者」要當成功）。前兩步任一失敗就中止，帳號保留，可重試。

### 6.13 匿名使用統計 `track_events`（[ADR-0008](./adr/0008-analytics.md)）

```sql
public.track_events(p_batch_id uuid, p_install_id uuid, p_platform text, p_app_version text,
                    p_schema_version smallint, p_events jsonb) returns integer   -- 實際寫入筆數
```

SECURITY DEFINER、`search_path = ''`，**刻意**授權給 anon／authenticated（App 免帳號）。處理順序：

1. **整批檢查**（不合格整批拒收 `PT400`，App 丟棄不重試）：`batch_id`、`install_id` 必填；`platform` ∈ ios／android／web；`app_version` 為 x.y.z 且 ≤ 20 字；`schema_version = 1`；`p_events` 是陣列、≤ 50 筆、整批 ≤ 16 KB（16,384 bytes）。空陣列回 0。
2. **資料量斷路器**：`private.analytics_events`（含索引）超過 `max_table_mb`（預設 150 MB）就 `PT429`。install_id 可以偽造，攻擊者壓著全站天花板每小時約可寫入 87 MB；斷路器讓最壞情況停在「統計暫停」，不會塞滿免費方案的 500 MB。代價：被灌滿後統計會停到資料過期或人工刪除為止。
3. **順手維護**（後備）：以 1/`cleanup_one_in`（預設 1/200）的機率呼叫 `private.analytics_maintenance()`；失敗只記 WARNING，不影響寫入。主要的清理是每天由 GitHub Actions 呼叫（下方「彙總與清理」）。
4. **去重**：同一個 `batch_id` 第二次送來回 0（App 遇到 5xx／網路錯誤會用同一個 `batch_id` 重送）。
5. **逐筆白名單**（`private.analytics_clean_event`）：事件物件只能有 `event`、`occurred_at`、`props`；事件名、屬性鍵、型別、列舉值、範圍都要符合 ADR-0008 §2–§3。**不合格的那一筆略過、其餘照寫**（未知鍵、`lat`／`lng`、`query`／`q`／`text`、`email`／`phone`／`url`、`user_id` 都會讓那一筆被略過）。`occurred_at` 夾在 [now() − 24 小時, now()]。`venue_id` 從 `props` 抽出存成欄位，其餘 `props` ≤ 512 bytes。
6. **限流**（**先取 `pg_advisory_xact_lock` 再計數**，順序固定：同一安裝 → 全站）：同一 `install_id` 每小時 ≤ 600 筆；全站每分鐘 ≤ 6,000 筆（每一筆都不合格的批次也算 1 筆額度，免得有人用垃圾批次灌爆去重表；空陣列在第 1 步就回 0，不計數也不寫去重表）。超過 `PT429`，App 丟棄並暫停 10 分鐘。
7. 寫入；`analytics_batches.event_count` 記這批實際寫入筆數。

**指標**（`private.analytics_compute(from, to)`，唯一的定義；週一律用台灣週界 `date_trunc('week', occurred_at at time zone 'Asia/Taipei')`）：

| metric | 意思 |
|---|---|
| `ns` | 北極星：有 `outbound_click`、且場地 `is_demo = false` 的不重複 install_id（`dim` 空字串＝合計，或 ios／android／web） |
| `wau` | 有 `app_open` 的不重複 install_id |
| `new_installs` | `first_open = true` 的不重複 install_id |
| `venue_viewers` | 看過非示意場地頁的不重複 install_id（轉換率分母） |
| `outbound_clicks` | 非示意場地的點擊次數（`dim`＝點擊類型） |
| `find_applied`／`find_zero`、`search_performed`／`search_zero`、`report_opened`、`favorite_added` | 次數（零結果率用） |
| `ns_suspect` | 單週點擊 > `suspect_clicks_per_week`（預設 200）的 install_id 數；**仍計入 `ns`**，只供人判斷 |
| `w4_cohort`／`w4_retained` | 以首次開啟的台灣週分群；第 28–34 天（含）有 `app_open` 算留存；分群週一＋41 天 ≤ 台灣今天才輸出 |

**彙總與清理**（`private.analytics_maintenance(p_max_rows)`，同時只跑一個，搶不到鎖就跳過）：先彙總最舊一個「已結束、還沒彙總」的週（最多往前 11 週，再舊的原始事件可能已被清掉），同時補寫 5 週前分群的 W4；再清理過期列（原始 90 天 → 去重 48 小時 → 週彙總 400 天），三張表合計每次最多 5,000 筆。**每天執行**：2026-12-04 起由 `.github/workflows/db-backup.yml` 的「使用統計例行清理」job（每日備份之後，備份失敗也照跑）用 `scripts/ops/analytics-maintenance.sh` 重複呼叫到沒事可做為止，不靠 App 流量（[ADR-0008](./adr/0008-analytics.md) 文末）。免費方案能否用 pg_cron 仍沒有官方確認；確認可用時可以改成資料庫內排程。

**交叉驗證**：先跑過 `npm run db:test`，再 `TEST_DB=<測試庫> bash scripts/db/analytics-crosscheck.sh`：在交易內建 300 個合成安裝，比對北極星 SQL 與 `metrics_calculator.py funnel` 的結果，最後 rollback。

---

### 6.14 場地電話 `private.parse_contact_phone`（20261204000003，[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十六）

場地頁「打電話」撥的是 `venues.contact_phone`：**管理或主辦單位公開的一支電話**（CLAUDE.md §8 不存自然人攤商的電話；市場自治會公開的手機照收，App 提醒要是單位公開的）。不是自由文字：`tel:` 只能放數字，也只能撥一支。

- **統一寫法**：`04-2222-3333`、`049-222-3333`、`0912-345-678`、`04-2222-3333 轉 123`（前段 4 碼：09 開頭的手機、080 開頭的免付費、0826、0836；3 碼：037、049、082、089；其他 2 碼。後面 8 碼分 4-4、6–7 碼分 3-其餘、5 碼不分）。App 撥號網址只有數字（`tel:0422223333`），分機在按鈕下方提示「接通後請轉分機」。
- **看得懂的寫法**：全形、各種破折號、括號區碼 `(04)`、空白、`#`／`轉`／`分機`／`轉分機`／`ext`／`ext.`／`extension`（不分大小寫）接分機。看不懂回原因代碼（`private.contact_phone_message` 轉中文）：`too_long`（原始 > 100 字或整理後 > 40 字）、`multiple`（兩支電話）、`international`（`+886`、`00`、`886`）、`format`（加了說明文字）、`area_code`（沒有從 0 開始、01）、`length`（位數不對：09／080 要 10 碼，其他 9–10 碼）、`ext`（分機不是 1–6 位數字）。
- **App 與資料庫逐條一致**：`src/lib/contactPhone.ts` 對應每一步。共用測試案例 `src/lib/__tests__/fixtures/phone_cases.json`（83 組）：jest 直接讀；`supabase/tests/66_contact_phone.sql` 標記之間的區塊由 `npm run db:gen-phone`（`scripts/db/gen-phone-cases.mjs`）嵌入，jest 會比對兩邊是否同步。改規則時兩邊一起改、在 JSON 加案例。
- **寫入一律整理**（trigger `t15_contact_phone`，BEFORE INSERT／UPDATE OF contact_phone，SECURITY DEFINER）：不管從哪條路寫進來（App RPC、`admin_upsert_venue`、匯入、投稿核准）都存成統一寫法；看不懂 `22023`（中文訊息），什麼都沒寫入；只有空白 → null。**只在電話有變時檢查**：這支 migration 之前存進去的舊值，改別的欄位不會被擋。App 解析不了舊值就不顯示「打電話」，場地管理頁標出來請管理員改好或清空。
- **錯誤碼**：App RPC（`admin_create_venue`、`admin_update_venue`）是 `PT400`；trigger、匯入（`private.import_clean_venue`）是 `22023`（記在錯誤列）。共用檢查 `private.require_contact_phone(p_raw, p_errcode)`：可以 → 統一寫法；空的 → null；看不懂 → 指定錯誤碼與訊息。三個輔助函式不可變、不是 SECURITY DEFINER、anon／authenticated 不能直接呼叫。
- **還沒做**：投稿（P1b）送出時不檢查電話（`private.check_submission_patch` 沒改），看不懂的電話要到核准時才被 trigger 擋下；做投稿畫面時在送出時就檢查。

## 7. 權限矩陣

讀＝SELECT；寫＝INSERT／UPDATE／DELETE。「公開列」＝未刪除且場地非草稿。**審核員與管理員都必須過 aal2**；未過 aal2 時權限等同一般登入者。「讀」一律只到 §7.1 開放的欄位。

| 物件 | anon | 登入者 | 審核員（aal2） | 管理員（aal2） |
|---|---|---|---|---|
| counties、districts | 讀 | 讀 | 讀 | 讀（寫只能 SQL） |
| data_sources、freshness_policies、goods_categories | 讀 | 讀 | 讀 | 讀寫 |
| submission_field_whitelist | 讀 | 讀 | 讀 | 讀（寫只能 SQL） |
| venues、venue_sessions、stall_fee_plans、stall_fee_components、recruitments | 讀公開列 | 讀公開列 | 讀全部列 | 讀寫 |
| venue_closures、venue_goods | 讀公開列 | 讀公開列 | 讀公開列 | 讀寫 |
| venue_stall_lists、venue_stall_list_items | 讀公開列 | 讀公開列 | 讀公開列 | 讀寫（平常經 `admin_put_stall_lists`） |
| v_venue_cards、v_stall_fee_plan_summary | 讀（依底層 RLS） | 同 | 同（看得到草稿） | 同 |
| v_county_venue_counts、v_district_venue_totals、v_district_venue_counts | 讀（只算 published） | 同 | 同（數字相同） | 同 |
| profiles | ✕ | 讀自己；改自己暱稱 | 同登入者 | 讀全部 |
| favorites | ✕ | 自己的讀、增、刪 | 同 | 同 |
| submissions | ✕ | 新增；讀自己的 | 讀全部；改**別人的**狀態（限定轉換） | 同審核員 |
| content_reports | ✕ | 新增（限流）；讀自己的 | 讀全部；改 `status` | 同審核員 |
| photos | 讀公開條件者 | 讀公開＋自己的；新增待審（限流） | 讀全部 | 讀寫 |
| county_interest | 新增 | 新增 | 新增 | 新增＋讀 |
| Storage `photos-pending` | ✕ | 自己資料夾寫（≤ 50 檔）、讀、刪 | ✕ | 讀、刪全部 |
| Storage `photos-public`（經 API） | 只讀對應公開照片列的檔案 | 同 anon | 同 anon | 讀寫刪 |
| Storage `photos-public`（`/object/public` 網址） | **不經 RLS，知道網址就能下載**（§3.12） | 同 | 同 | 同 |
| `private.*` | ✕ | ✕ | ✕ | 只能經 RPC（user_roles、app_settings 只能 SQL） |
| 查詢 RPC、`healthcheck`、輔助函式 | ✓ | ✓ | ✓ | ✓ |
| `my_roles` | ✕ | ✓ | ✓ | ✓ |
| `approve_submission`／`reject_submission` | ✕ | 42501 | ✓（自己的投稿 42501；高可信度／`legal_basis` 覆寫 42501） | ✓（自己的投稿 42501） |
| `admin_*` | ✕ | 42501 | 42501 | ✓ |
| `delete_my_account` | ✕ | ✓（本人） | ✓ | ✓ |
| `track_events` | ✓（限流） | ✓（限流） | ✓ | ✓ |
| `admin_analytics_weekly`／`admin_analytics_export` | ✕ | PT403 | PT403 | ✓ |
| `private.analytics_*`（表與計算視圖） | ✕ | ✕ | ✕ | ✕（只能經上面兩支 RPC 讀；SQL Editor 另計） |

| 伺服器端身分 | 權限 |
|---|---|
| `service_role`（只在伺服器、永不進前端） | public 全部表 ALL（繞過 RLS 與欄位授權）；**private 沒有任何權限**；可呼叫管理 RPC（但 `is_admin()` 看 JWT，service_role 沒有 user 身分會被拒） |
| `postgres`（Dashboard SQL Editor／psql） | 全部；改表時稽核 actor 為 null |

### 7.1 欄位層級授權（[012](../supabase/migrations/20261130000012_grants.sql)）

整張表 SELECT 只給沒有內部欄位的表：`counties`、`districts`、`freshness_policies`、`goods_categories`、`submission_field_whitelist`、`venue_goods`、`stall_fee_components`，以及全部 6 個視圖。其他表只授權欄位清單：

| 表 | anon／authenticated **讀不到**的欄位 | 刻意公開的說明欄位 |
|---|---|---|
| `venues` | `created_by`、`deleted_reason` | — |
| `venue_sessions`、`stall_fee_plans`、`recruitments` | `created_by`、`deleted_reason` | `venue_sessions.note`、`stall_fee_plans.note`、`stall_fee_plans.restrictions`（有電／有水也公開，20261203000003 補授權） |
| `venue_closures` | `created_by` | `note`（例：春節休市） |
| `venue_stall_lists` | `created_by` | —（`venue_stall_list_items` 沒有內部欄位，整張表可讀） |
| `stall_fee_components` | — | `note` |
| `data_sources` | `note`（內部備註）、`created_by` | — |
| `submissions`（只有 authenticated） | `reviewer_id`、`dedupe_key` | 審核結果看 `status`／`review_note`／`reviewed_at` |
| `content_reports`（只有 authenticated） | `handled_by` | 處理結果看 `status`／`handled_at` |
| `photos` | `uploader_id`、`sha256`、`exif_stripped`、`bytes`、`created_at`；anon 另外讀不到 `moderation_status` 與人物同意欄 | — |
| `profiles` | anon 全部；authenticated 只有 `id`、`display_name` | — |

- 寫入欄位也有清單：投稿只能寫 `target_table`、`target_id`、`op`、`base_version`、`patch`、`evidence_url`、`note`；審核員只能改 `status`、`review_note`；檢舉只能寫 `venue_id`、`reason`、`detail`，審核員只能改 `status`；照片新增不能寫 `sha256`。
- 目的：不能從公開資料辨認工作人員（`created_by`、`reviewer_id`）、讀內部備註，或把使用者和「何時在哪個場地」連起來（照片上傳者）。
- **admin 經 API 也讀不到這些欄位**（同一個 authenticated 角色）；追查用 `admin_audit_log()` 或 SQL Editor（§12）。
- 新增欄位預設**不開放**；要公開必須在新 migration 補 `grant select (欄位)`，並更新 `supabase/tests/42_column_privacy.sql`（它逐一驗證 App 用到的欄位清單，含嵌入資源）。

---

## 8. Seed（種子資料）

| 檔案 | 內容 | 正式環境 |
|---|---|---|
| [`01_admin_areas.sql`](../supabase/seed/01_admin_areas.sql) | 縣市 22、鄉鎮市區 368（臺中 29）、private 邊界 390 筆；最後以 `ST_PointOnSurface` 更新代表點。由 `npm run map:build` 產生，**禁止手改**；約 0.9 MB | ✅ 載入 |
| [`02_reference_data.sql`](../supabase/seed/02_reference_data.sql) | 商品分類 24（9 大類＋15 子類）、新鮮度政策 4、離島分組 19 區、縣市舊名別名、投稿白名單 44 | ✅ 載入 |
| [`03_demo_taichung.sql`](../supabase/seed/03_demo_taichung.sql) | 臺中**示意**資料：來源 1、場地 9（`tcdemo01`–`09`，名稱前綴「【示意】」、`is_demo = true`）、時段 12、休市 1、攤位費方案 12（含 1 個歷史方案）、組成 27、招商 7（各種狀態）、場地類別 25；`tcdemo06` 豐原廟口刻意 `legal_basis = unknown` | ⛔ **禁止** |

- 載入順序 01 → 02（→ 03 只限本機／開發）。三個檔都可重複執行（`on conflict`／冪等 update；實測重載筆數不變）。
- **不要用 `supabase db push --include-seed`**（可能把 03 灌進正式環境）；用 psql 逐檔載入（[supabase/README.md §3](../supabase/README.md)）。
- 03 的防呆有兩層：① **必須明確開旗標**：沒有 `app.allow_demo_seed = on` 直接報錯中止（全新正式庫還沒有場地，只看資料擋不住）；② 已有任何非示意場地也中止。開發庫載入方式：
  ```bash
  PGOPTIONS="-c app.allow_demo_seed=on" psql "$DEV_DB_URL" -v ON_ERROR_STOP=1 -f supabase/seed/03_demo_taichung.sql
  ```
  `scripts/db/test-local.sh` 只對 `03_demo*` 加這個旗標，並先確認「沒有旗標時會被拒絕」（防呆失效＝測試失敗）。正式環境**永遠不要**帶這個旗標連線。
- 開發環境上線前清除示意資料：
  ```sql
  delete from public.venues where is_demo;   -- 子表 on delete cascade
  delete from public.data_sources where id = 'de000000-0000-4000-a000-000000000001';
  ```
- 上線驗收：`select count(*) from venues where is_demo;` = 0（[ROADMAP](./ROADMAP.md) P1「上線前清除示意資料」）。

---

## 9. 測試

**執行**

```bash
PGHOST=/var/tmp/vl-pg PGPORT=54329 PGUSER=postgres npm run db:test
```

`scripts/db/test-local.sh`：重建 `vendor_life_test` → 載入 `tests/00_supabase_stubs.sql`（模擬 Supabase 的角色、auth、storage；**勿在 Supabase 執行**）→ 套用全部 migration → 載入 seed 01／02／03（03 先驗證「沒有 `app.allow_demo_seed` 旗標會被拒絕」，再帶 `PGOPTIONS="-c app.allow_demo_seed=on"` 載入）→ 依序跑 `tests/[1-9]*.sql`（目前 61 個測試檔）→ **權限檢查**：另建一個會自動給權限的資料庫（Supabase 會把 `public` 新物件的全部權限自動給 anon／authenticated，模擬物件不會）套用同樣的 migration，用 `scripts/db/public-privileges.sql` 比對兩邊的權限，不一樣就失敗。少了這一關，忘了 `revoke` 的新表、新函式在本機看起來完全正常，上了正式環境才會被任何人改寫或呼叫。CI 用 `postgis/postgis:16-3.4` 容器跑同一支腳本（`.github/workflows/ci.yml`）。動到 `supabase/` 必須跑且全綠（[CLAUDE.md](../CLAUDE.md) §3）。

**各檔涵蓋**（assert／預期錯誤 數量，約略）

| 檔案 | 涵蓋 | assert／錯誤案例 |
|---|---|---|
| `10_helpers_schema.sql` | `vltest` 輔助函式（最先跑，含 `holds_advisory_lock`）；22／368／29、離島 19；**沒有未開 RLS 的表、每張表都有 policy、視圖皆 security_invoker、函式皆固定 search_path**；RPC 存在與 execute 權限；private 表不在 public | 96／1 |
| `15_private_schema.sql` | anon／authenticated 對 private 每張表、序列、函式都沒權限；public 沒有 boundary；`healthcheck` anon 可呼叫；app_settings；county_interest（只寫不讀、重複、格式、縣市鎖、10,000 天花板、假 hash 灌不掉真實登記） | 46／13 |
| `20_functions_search.sql` | `normalize_zh`（含 10,000 字上限）、`is_valid_recurrence`（五種格式；「未提供」不能帶其他鍵）、`gen_short_id`、`freshness_of`；`search_places`（q ≤ 100 字、代碼格式）、`venues_in_bbox`（p_limit ≤ 300、陣列上限）、`venues_nearby`（anon） | 89／6 |
| `21_search_venues.sql` | `search_venues`：常見字（市、區、中、台中）拿得到全部符合的場地；沒被擠掉時與 `search_places` 的場地部分逐筆相同；rank（別名／名稱完全符合、開頭、包含、地址）與排序；草稿、暫停、已刪除不出現（anon 與 bypassrls 的 service_role 都驗）；縣市篩選、`is_demo`、空白／null／`%`／`\`、q ≤ 100 字、3 MB 立即拒絕、預設 20／上限 50／下限 1、INVOKER 與 search_path、anon 可執行；`aliases` 和資料表相同、沒有別名是空陣列；含暫停與歇業（20261226000008）：排在全部營業中的後面（別名完全符合也一樣）、`status` 正確、筆數上限先給營業中的、`false` 與 null 都不含、草稿／已合併／已刪除不出現（service_role 也一樣）；招商狀態、截止日、場地說明（20261230000001）：好幾筆招商挑最相關的、截止日取最早的、過期與已刪除的不算（service_role 也一樣），和 `v_venue_cards` 一樣；回傳欄位；只有一支同名函式、PUBLIC 不能執行 | 47／3 |
| `22_search_shared.sql` | `search_venues` 和示意資料模式（`src/lib/venueSearch.ts`）的共用案例（20261211000004、20261213000001、20261225000003、20261226000002、20261226000008、20261230000001）：JSON 由 `npm run db:gen-search` 嵌入；先把既有場地都標成已刪除、只留 48 個案例場地（含營業時段；4 個是暫停營業或已歇業），anon 身分逐一比對 125 個查詢回傳的場地與 rank 順序（平常的叫法：水仙宮市場、六合夜市、基隆廟口、新北市新莊區第一市場、台北縣新莊第一市場、新竹竹蓮市場、嘉義文化路夜市、新竹夜市（新竹市和新竹縣都找）；不該找到的：瑞豐夜市、中山夜市、東夜市、基隆廟、台南新莊第一市場、台北新莊第一市場（舊名不去字）；路名數字：延平北路三段／3段、大墩十一街；其他結尾：花博市集、建國花市、建國玉市；攤集區排最後：新化市場、智光黃昏市場；時段：南州早市、崁頂早市（整天都開）、林邊早市（只有黃昏時段，不列）；攤販集中場／集中區、直銷中心、商場；撞字：中區夜市、新市市場、大同路攤販集中場；縣市篩選、limit、草稿不出現、名稱大小寫依字碼排序；暫停與歇業：頭份中山市場、第一市場、瑞光夜市、屏東夜市（不列））；每個查詢再各跑一次含暫停與歇業：營業中的部分一筆不差、在最前面，status 都對；昨天結束與刪掉的時段不算、今天最後一天與還沒開始的算；`road_number_forms` 的 20 個共用案例、1–99 來回、空字串與 null、10,000 字上限、屬性與權限；所有縣市與區名（含縣市全名去掉市／縣）的 `normalize_zh` 只換「臺峯舘」（第一個字比對的前提）、行政區 ≥ 368、縣市 22 | 125 個查詢＋20 個寫法＋24／1 |
| `25_normalize_shared.sql` | 與前端共用的正規化測試字串（JSON 由 `npm run db:gen-normalize` 嵌入，anon 身分逐組比對）、BOM／零寬字元搜尋（`search_places`）、零寬字元與 10,000 字上限；`normalize_zh` 重建後屬性不變（immutable、strict、parallel safe、search_path、execute 權限）；trigger 與同區同名唯一索引都用新規則；`private.refresh_venues_search_norm()` 只改需要的列、不跳版本、不改 `updated_at`、不寫稽核、trigger 恢復啟用、可重跑 | 33／2 |
| `30_venue_triggers.sql` | 區自動判定（auto／manual／nearest／拒絕）、DEFINER 可讀 private 邊界、同區同名唯一、merged CHECK、https 網址 CHECK、跨午夜 CHECK、公開場地不可指向草稿（`t30_visibility_refs`）、稽核只存差異與 md5（含新增稽核的 5 張表）、`created_by` 不跳版本、`admin_upsert_venue`／`admin_set_venue_location` 成功與失敗 | 39／27 |
| `40_rls.sql` | anon 只讀公開、不能寫、不能呼叫管理 RPC；登入者只能動自己的收藏／投稿／檢舉；審核員要 aal2；admin（aal2）可寫；照片人物同意；Storage 路徑格式與 photos-public 只列公開檔 | 64／53 |
| `42_column_privacy.sql` | 內部欄位對 anon／登入者一律 `42501`、`select *` 也 `42501`；**App 實際用到的欄位清單（含嵌入）都能讀**；profiles 不可列舉；視圖不輸出內部欄位；`v_venue_cards` 不輸出指向草稿的 id；兩個計數視圖的數字與排除條件 | 36／15 |
| `43_venue_detail.sql` | 場地頁一次讀完 `get_venue_detail`（20261226000004、20261226000006、20261226000010、20261226000011、20261227000004，§5.2）：INVOKER、STABLE、固定 search_path、沒有授權給 public；每一段的欄位剛好是 App 要的（內部欄位混不進來）；**每一個場地 × 匿名者／一般帳號／審核員／管理員，和「各自查一次」逐段比對**；草稿、已刪除、暫停營業、已歇業看得到誰；已刪除的時段、攤位費、招商不列；各段順序；休市只給還沒結束的、由近到遠、最多 60 段；位置誤差：推估的給公尺數、沒有的是 null；short_id 與 uuid（含大寫）結果相同；空白、太長、不像代碼的 `p_ref` 回 null 不丟錯 | 38／0 |
| `44_recruitment_notices.sql` | 分享招商清單用的 `v_recruitment_notices`（20261227000002，§5.6）：security_invoker、欄位剛好 7 個、anon 與登入者只有讀的權限；截止時刻已到、報名期間昨天結束、已額滿、已截止、尚未公告、已刪除的招商不列，草稿、暫停營業、已歇業、合併掉、已刪除的場地不列；**匿名者／一般帳號／審核員／管理員看到的都一樣，且和 `find_venues` 只看招商中同一批場地**；來源網址是那一筆招商的、沒有來源是 null |
| `45_admin_mfa.sql` | admin 與 moderator 在 aal1 都沒有權限（管理 RPC、直接寫表、審核、讀草稿）；aal2 才有；`admin_require_mfa = false` 緊急開關兩者都適用 | 25／14 |
| `46_admin_write_guard.sql` | 管理寫入的守門與稽核（APP_SPEC §4.10 驗收），**從資料庫目錄自動列出要檢查的東西**，之後新增的 RPC、表或 policy 不必改測試就會被檢查。(A) 守門：`admin_*` 與審核 RPC 必須 DEFINER＋固定 search_path、anon 與 PUBLIC 不能執行（開放給一般使用者的 DEFINER 函式要列白名單）；沒有函式會關掉稽核 trigger（`session_replication_role`、`disable trigger`）；每張 public 表開 RLS、anon／authenticated 沒有 TRUNCATE／TRIGGER／REFERENCES；每條寫入 policy 只限管理員，或列在白名單並綁自己的帳號（審核員的要 `has_role('moderator')`）；每支管理與審核 RPC 用 anon、一般使用者、審核員（aal2／aal1）、管理員（aal1、沒有 aal）呼叫都被拒（`42501`／`PT403`）；有管理員 policy 的表，非管理員直接新增／修改／刪除都被拒或影響 0 列、全庫資料指紋不變，管理員 aal2 寫得進去；該稽核的表都有啟用中的 `t99_audit`（投稿、檢舉只稽核 UPDATE；參考資料不能寫；使用者資料沒有管理員 policy）。(B) 稽核：管理員 aal2 把每一支 volatile 的管理 RPC 與審核 RPC 都成功跑一次（83 步，另含直接寫表；沒放進情境就失敗），每一步比對所有有稽核的表：每一列有變的都有紀錄、照順序套用紀錄裡的新值＝資料庫現在的內容；修改只記有變的欄位、新增與刪除不記空欄位、不記 `updated_at`／`search_norm`、空間欄位只存 md5；沒變的修改不留紀錄；`actor_id`＝管理員；核准投稿的寫入都有 `submission_id`、其他都沒有；沒有稽核的表沒被動到 | 78／動態（55 支 RPC × 6 種身分、13 張表 × 3 種寫入 × 5 種身分） |
| `47_admin_put_closures.sql` | 寫入包寫休市 `admin_put_closures`（20261226000005，§5.4）：DEFINER＋固定 search_path、anon／PUBLIC 不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入；來源、場地代碼、每一段的參數錯誤 `PT400`（訊息寫第幾個、第幾段；第二段錯，第一段也不寫）、場地不存在或已刪除、合併 `PT404`；成功：共用一筆來源與授權標示、`[第一天, 最後一天＋1)`、說明去空白、建立者與稽核、每個場地的鎖、草稿場地可以、回傳順序；已經過了的、同一段已經有的、和還沒結束的重疊的不寫也不算錯，全部不用寫時不建來源；邊界（60 段、剛好 366 天、明年 12 月 31 日、今天是最後一天）；和 App 一起用：App 再新增重疊的 `PT409`、可以一段一段取消、場地頁讀得到 | 33／50 |
| `48_admin_mark_venue_paused.sql` | 寫入包標「暫停營業」「恢復營業」`admin_mark_venue_paused`（20261226000007，§5.4）：DEFINER＋固定 search_path、anon／PUBLIC 不能執行；anon `42501`，一般帳號／審核員／aal1 管理員 `PT403`（全 null 參數也先擋權限）；兩個方向各跑一遍參數錯誤，`PT400` 什麼都沒寫入（id、版本號、沒說是暫停還是恢復、來源）；檢查的先後順序；`PT404` 不存在／已刪除／已合併；`PT409` 版本號不符、草稿、已經是那個狀態、有人查證過；只改狀態、來源、版本號，營業時段與它的來源不動；暫停時 anon 用 id 讀得到，找攤位、地圖、搜尋、縣市件數不列，恢復以後又列得出來；標過「已歇業」的能改成暫停或恢復，暫停的能再標成已歇業；App「下架」改過的動不到 | 35／44（參數錯誤兩個方向各跑一遍） |
| `50_submissions.sql` | 強制欄位、白名單、型別、去重、16 KB、https 證據連結 ≤ 2,048、臺灣範圍、目標須公開（5 種探測都回同一個 `PT404`）、10／30 限流、每人待審 5、500 待審上限、鎖、核准（套用、version +1、稽核、衝突 diff）、不能審自己的、override 只限 admin、`reviewer_id` 由 trigger 寫入、駁回、新增場地投稿 | 71／50 |
| `55_abuse_limits.sql` | 檢舉 10／30 限流、照片 20／天、photos-pending 50 檔上限；單次大量寫入被擋；每個限流都先取鎖 | 6／8 |
| `56_admin_correct_venue_phone.sql` | 寫入包改正寫錯的電話（20261225000004，§5.4）：DEFINER＋固定 search_path、anon／PUBLIC 不能執行；anon `42501`，一般帳號／審核員／aal1 管理員 `PT403`（全 null 參數也先擋權限）；參數錯誤 `PT400` 什麼都沒寫入（id、版本號、兩支電話沒寫／看不懂／兩支／手機／一樣）；`PT404` 不存在／已刪除／已合併；`PT409` 版本號不符、已歇業、有人查證過、現在的電話不是寫錯的那一支（別支、已經改對、已經清掉、多了分機）；檢查的先後順序；換成統一寫法的正確電話，寫法不同也認得；管理單位、可信度、確認時間、來源、狀態、位置都不動；稽核只記電話與版本號；草稿、暫停營業也能改；anon 從場地頁的 view 看得到 | 16／30 |
| `57_admin_end_fee_plan.sql` | 寫入包結束攤位費方案（20261225000002，§5.4）：DEFINER＋固定 search_path、anon／PUBLIC 不能執行；anon `42501`，一般帳號／審核員／aal1 管理員 `PT403`（全 null 參數也先擋權限）；`PT400` 缺 id、版本號；`PT404` 方案不存在／已刪除、場地已刪除／已合併；`PT409` 版本號不符、有人查證過（三種可信度）、已經結束；先後順序；失敗時什麼都沒變。以前就開始的（含開始日無下限、有結束日的）有效到昨天，費用項目與來源不動、版本號＋1、稽核記到管理員、取和新增／改價／匯入同一把場地鎖，同名的新方案可以從今天開始；今天才開始、還沒開始的軟刪除並寫原因，anon 讀不到；場地本身與別的方案不動 | 23／23 |
| `58_admin_fill_venue_contact.sql` | 寫入包補管理單位與電話（20261225000001，§5.4）：DEFINER＋固定 search_path、anon／PUBLIC 不能執行；anon `42501`，一般帳號／審核員／aal1 管理員 `PT403`（全 null 參數也先擋權限）；參數錯誤 `PT400` 什麼都沒寫入（id、版本號、內容的型別、多的欄位、管理單位沒寫／太長／換行、電話看不懂／兩支／手機）；`PT404` 不存在／已刪除／已合併；`PT409` 版本號不符、已歇業、有人查證過、已經有不同的；檢查的先後順序；兩個都補、只補一個、草稿、暫停營業、只有空白字的；電話存統一寫法；已經有的字、可信度、確認時間、來源、狀態、名稱、位置都不動；稽核只記改了的欄位；anon 從場地頁的 view 看得到 | 19／39 |
| `59_admin_mark_venue_closed.sql` | 寫入包標「已歇業」（20261224000001，§5.4）：DEFINER＋固定 search_path、anon／PUBLIC 不能執行；anon `42501`，一般帳號／審核員／aal1 管理員 `PT403`（全 null 參數也先擋權限）；參數錯誤 `PT400` 什麼都沒寫入（id、版本號、來源的型別、多的欄位、種類、標題、發布單位、網址）；`PT404` 不存在／已刪除／已合併；`PT409` 版本號不符、草稿、已經歇業、有人查證過；四種來源的授權與標示；公開與暫停營業的都可以標；只改狀態、來源、版本號，其他欄位與營業時段不動；稽核記到管理員、查得到原本的來源；anon 用 id 讀得到，找攤位、地圖、搜尋、縣市件數不列；App「恢復營業」改得回來 | 35／41 |
| `60_fees.sql` | EXCLUDE 不重疊、組成 CHECK、`v_stall_fee_plan_summary`（租金、押金與抽成另列、每日估算數字、歷史方案、時段不規則 → null）；示意方案的 `blocked_by`（豐原按檔租金 `rent_not_convertible`、沙鹿 `no_recurring_fee` 且 `has_commission`、不規則時段 `operating_days_unknown`） | 29／9 |
| `61_fee_plan_power_water.sql` | 攤位費有電／有水／限制（20261203000003）：型別、可為 null、沒有預設值（舊資料＝未知）；anon／登入者讀得到三欄（欄位層級），整表 select 仍不開放；限制 500 字可以、501 字與空字串、各種只有空白（全形空白、tab、換行、不換行空白、BOM）拒絕；改價後舊列三欄保留；CSV 匯入三個鍵（布林、字串、yes／0、沒給＝未知；空字串、看不懂、太長、未知鍵只錯那一列）；匯入函式換掉後權限不變；三欄不在投稿白名單（`22023`，白名單仍 44 列） | 75／11 |
| `62_admin_export_overview.sql` | `admin_export_overview`、`admin_export_county_summary`（20261212000001）：結構（DEFINER、stable、固定 search_path）、anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`、參數 `PT400`；總表的排序（縣市順序→行政區→名稱）、每個欄位的值、營業時段只列現行與還沒開始的（已刪除、已結束不列）與排序、最新清單的攤數、方案只數現行與未來、招商用實際狀態（截止已過的不算）、草稿與估計位置；縣市摘要 22 列照順序、類型 jsonb、夜市（類型或時段）、各縣市狀態與類型加總＝合計、全部合計＝總表筆數；每頁 1／2 筆接著讀與一次讀完相同、只讀不寫稽核 |
| `63_admin_put_recruitments.sql` | 寫入包寫招商（20261211000003，§3.7）：`admin_put_recruitments` 是 DEFINER＋固定 search_path、anon／PUBLIC 不能執行；寫入權限（anon `42501`，一般帳號／審核員／aal1 管理員 `PT403`，全 null 參數也先擋權限，什麼都沒寫入）；參數錯誤 `PT400`／`PT404` 什麼都沒寫入、來源也沒建：來源（種類、名稱、發布機關、網址）、陣列（型別、數量）、每一筆（物件、欄位、場地代碼、同一個場地兩次）、招商內容（App 表單的規則，訊息前面加「第 n 筆招商：」）、「招商中」沒有結束日、場地不存在／已刪除／已合併，第二筆錯第一筆也不寫；寫入成功：一次呼叫建一筆來源（官方網站只用事實、政府開放資料有授權標示）、一律待驗證、沒有確認時間、報名期間含結束日當天、應備文件照順序、文字去空白、回傳順序同輸入、稽核記到管理員、有取每個場地的 advisory lock、不改場地；內容一樣不寫（不建來源、沒有稽核）、內容不同同一個場地再加一筆、草稿場地可寫；App 的新增遇到寫入包寫過一樣的 → `PT409`；anon 看得到公開場地的招商、看不到草稿的，場地卡片的招商狀態變成招商中；換掉舊的（`replaces`，20261225000002）：同一筆換成新內容與新來源（沒給的欄位清空、代碼與建立者不變、照舊待驗證）、換過的能再換、和原本一樣不動、和新增混在同一次呼叫，格式不對 `PT400`、找不到／別的場地的／刪掉的 `PT404`、版本號不符／有人查證過／已經有另一筆一樣的 `PT409`（整批不寫） | 37／47 |
| `64_stall_search_shared.sql` | 「我要賣什麼」查詢的共用案例（[ADR-0020](./adr/0020-stall-item-lists.md)，21 個場地、24 份清單、21 個查詢，JSON 由 `npm run db:gen-stall` 嵌入）：先把示意資料都標成已刪除，再照案例建場地、招商與清單，以 anon 身分逐一查 `search_stall_items`，三組的總數、能報名的有幾個、場地的先後、符合的攤數與項目、沒有資料的件數都要和 App（`src/lib/stallSearch.ts`）用同一份案例算的一樣；每個場地剛好有約定的 12 個欄位，招商狀態與最後一天＝`v_venue_cards`；參數錯誤的訊息和 App 的檢查一字不差（`PT400`） | 9（迴圈內逐案）／8 |
| `65_fee_shared.sql` | 與前端共用的攤位費案例（37 個情境，JSON 由 `npm run db:gen-fee` 嵌入，§6.3）：在交易內建成真的場地，以 anon 身分逐一比對每個方案的估算、`reason`、`blocked_by`、`v_stall_fee_plan_summary` 列、`has_commission`，場地的 `venue_daily_fee_range` 與 `find_venues` 列，以及 19 個費用上限各自回傳哪些場地 | 15（迴圈內逐案）／0 |
| `66_contact_phone.sql` | 場地電話（20261204000003，§6.14）：共用案例 83 組（JSON 由 `npm run db:gen-phone` 嵌入；統一寫法、原因代碼、統一寫法再解析不變、訊息與 App 相同）；`private.require_contact_phone`；三個輔助函式的屬性與權限、trigger 結構；trigger（新增、修改都整理，寫法不同但號碼一樣不加版本號，看不懂 `22023` 且沒寫入，舊的看不懂的值改別的欄位不擋，管理員經 API 直接寫表也整理與擋下）；`admin_create_venue`（選填、null、沒送、看不懂與不是文字 `PT400` 且什麼都沒寫入）；`admin_update_venue`（沒送＝不改、清空、只改電話也算有改、只差寫法算一樣、舊值的相容）；`admin_fix_venue_typo`（回傳有電話、送電話 `PT400`）；匯入（統一寫法、空白、JSON null、看不懂 `22023`）；匯出有電話；anon 從 `v_venue_cards` 讀得到 |
| `67_district_tile_counts.sql` | 分類磚與件數（20261204000004、20261225000007、20261226000001、20261226000003）：四個磚的數字＝點磚後的清單筆數（每一區、匿名者與審核員）；「其他」不重複計數；有營業時間／攤位費方案／可擺類別的場地數和 `v_venue_cards` 逐區逐縣市數出來的相同（兩種時段只算一次；唯一的時段或方案已經結束、已刪除的不算，還沒開始的算；草稿、暫停營業、已刪除的場地不算）；知道營業日的場地數：只知道類型的不算，每個縣市都等於「任一星期找得到的＋只有農曆或不定期的」；`session_counts` 每個縣市、每一種時段都等於 `v_venue_cards` 數出來的（同一種時段寫成兩筆只算一次、沒有資料是 `{}`）；既有欄位不變、`security_invoker`、匿名者讀得到新欄位 | 36／0 |
| `68_stall_lists.sql` | 攤位清單（20261211000002，§3.15）：兩張表開 RLS、有 t99_audit、`created_by` 不公開；`admin_put_stall_lists` 是 DEFINER＋固定 search_path、anon 不能執行，兩支查詢是 INVOKER；寫入權限（anon `42501`，一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入）；參數錯誤 `PT400`／`PT404`（第二筆錯第一筆也不寫）；新增（建來源、授權照開放資料）、內容一樣不寫（不建來源、沒有稽核）、新版整份換掉、不同資料集並存、草稿場地可寫、一律待驗證；anon 只看得到公開場地的清單；`search_stall_items` 的三種結果、正規化、縣市範圍、只算公開還在營業的、最新清單說了算、每組上限、各縣市有清單的場地數；現在能報名的排前面、每組幾個，刪掉的、過期的、暫停營業的不算（anon 與不受 RLS 限制的身分各跑一次，2026-12-31） | 75／80 |
| `69_find_shared.sql` | 與前端共用的找攤位案例（20 個場地、44 個查詢，JSON 由 `npm run db:gen-find` 嵌入）：回傳的場地與順序、距離、營業星期、攤費、招商狀態、招商最後一天、`has_fee_plan`、`fee_goods_limited` 都和 Mock 一樣；名稱排序不受資料庫預設排序規則影響（20261204000006）；只看招商中時快截止的在前、照縣市排時縣市照 `sort_order` 不是代碼的大小（20261226000011）；沒有座標時的四段先後，分頁切在同一段、同名的兩個場地中間（20261227000001） | 17（迴圈內逐案）／0 |
| `70_import.sql` | 非 admin 全擋；≤ 200 列；3826 → 4326；錯誤列略過；150 m 同名重複候選；臺灣範圍；resolve 後再套用；時段與攤位費匯入；`PT404`／`PT409` | 52／24 |
| `71_admin_reclassify_venue_kind.sql` | 場地類型「民有市場」（20261210000001）與只調整場地類型（20261210000002）：enum 有 `private_market`、排在 `public_market` 後面，欄位說明列出民有市場；`admin_reclassify_venue_kind` 是 DEFINER＋固定 search_path，anon／PUBLIC 不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入；缺 id、版本號（null、0）、缺類型、不是類型的值（不存在的值、合法性的值、空字串、大小寫不同、前後空白；太長的只印前 40 字）`PT400`；檢查順序；不存在、已刪除、已合併 `PT404`；版本號不符 `PT409`；類型和原本一樣 `PT400`；成功：其他→民有市場、版本號＋1、整列只有類型變（來源、可信度、確認時間、狀態、合法性、名稱、位置、行政區、搜尋字串不變）、沒有新來源、稽核只記類型與版本號；連按兩次 `PT409`、改好再送 `PT400`；改回其他、公有市場→夜市（合法性不跟著變）；草稿、已歇業都可以改（狀態不變）；「新增場地」「修改基本資料」也收民有市場；anon 看得到已發佈場地的新類型、草稿還是看不到；`find_venues` 回傳新類型 |
| `72_admin_reclassify_legal_basis.sql` | 民有市場（20261209000001）與只調整合法性分類（20261209000002；20261211000001 多開放待驗證的公有市場→民有市場）：enum 有 `private_market`、排在 `private_land` 後面；`admin_reclassify_legal_basis` 是 DEFINER＋固定 search_path，anon／PUBLIC 不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入；缺 id、版本號（null、0）、缺分類、這一組以外的值（公有市場、未查證、不存在的值、空字串、大小寫不同）`PT400`；檢查順序；不存在、已刪除（版本號錯也是 `PT404`）、已合併 `PT404`；版本號不符 `PT409`；分類和原本一樣 `PT400`；不在可以改的組合（待驗證的公有市場→私人場地、未查證→私人場地或民有市場，連待驗證的也不行）`PT409`；官方確認、本站查證、使用者回報的公有市場→民有市場 `PT409`；改成公有市場（含民有市場改回公有市場）`PT400`；檢查順序（不能這樣改在有人查證過之前、版本號在有人查證過之前）；成功：私人場地與民有市場兩個方向都可以、待驗證的公有市場→民有市場（還是待驗證、沒有確認時間、沒有新來源，已發佈與草稿都可以，改好之後不能改回公有市場）、版本號＋1、整列只有分類變（來源、可信度、確認時間、狀態、位置、搜尋字串不變）、沒有新來源、稽核只記分類與版本號（改前改後、操作者）；連按兩次 `PT409`、改好再送 `PT400`；草稿、暫停營業、已歇業都可以改（狀態不變）；「修改基本資料」也能改成民有市場（要選確認方式）；anon 看得到新分類、找攤位預設會列出民有市場。**20261212000003 起**（ADR-0021 補充一）：改成 `unknown` 不再是 `PT400`（迴圈改測 `UNKNOWN`、`unknown `）；公有市場、私人場地、民有市場→未查證 `PT409`；合法夜市→民有市場或私人場地 `PT409`；官方確認、本站查證的合法夜市→未查證 `PT409`（訊息「合法夜市不能直接改成合法性未查證」）；未查證→合法夜市 `PT400`；成功：待驗證的合法夜市（已發佈、草稿）→未查證（可信度、確認時間、來源、狀態不變），改好之後不能改回；anon 看到 `unknown:unverified:published`；找攤位預設不列、打開「含未查證」才列，沒改的合法夜市照列。**20261225000005 起**（ADR-0021 補充十三）：待驗證的攤販集中區（已發佈、草稿）→未查證成功（只有分類與版本號變，稽核記得到改前改後）；攤販集中區→民有市場或私人場地 `PT409`；官方確認、本站查證、使用者回報的攤販集中區→未查證 `PT409`（訊息「攤販集中區不能直接改成合法性未查證」）；未查證→攤販集中區 `PT400`；改好後 anon 看到 `unknown:unverified:published`，要送 `p_include_unknown_legal` 才列得出來 |
| `73_import_estimated_location.sql` | 估計的位置（20261206000001）：`private.is_estimated_location` immutable、固定 search_path、不對外、真值表（只有位置要確認＋geocode 是 true，null 不算）；`import_allowed_keys('venues')` 19 個；換掉的 6 支 RPC 仍是 DEFINER＋固定 search_path、anon 不能執行。匯入：估計的位置（經緯度、TWD97）＝草稿＋geocode＋位置要確認＋位置誤差；false／null＝一般匯入；不是布林、沒有座標、更新、發佈／暫停營業 → 錯誤列；draft、null 可以；位置誤差文字／小數／負數／50001 → 錯誤列、0／50000／null 可以；3 公里內同名 → 疑似重複（記下既有場地）、一般座標 150 公尺外另一區照常新增、5 公里外照常新增；區界外 → 最近的區＋geocode。發佈：估計的 `PT409`、什麼都沒變；估計的位置而且未查證的也是說位置（20261212000002 起未查證可以發佈）；一次發佈其他照常；位置沒錯（定位方式仍是 geocode）或改位置（pin）之後可以發佈；一般的區界外照舊可以發佈。改行政區：估計的不清位置要確認、仍不能發佈、改回自動也還在；一般的區界外照舊清掉。清單、改行政區畫面的 `location_estimated`、首頁 `needs_review_estimated`（位置沒錯、改位置、刪除後跟著少）。突變測試 17 種全抓到 | 58／13 |
| `74_admin_publish_venues.sql` | 一次發佈草稿（20261205000001）：`admin_publish_venues` 是 DEFINER＋volatile＋固定 search_path、anon 不能執行、只有一個版本，清單說明寫了版本號；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`（格式錯的也先回 `PT403`），什麼都沒寫；null、物件、字串、空陣列、51 個、元素不是物件或 null、id 缺／null／數字／不是 uuid／沒有連字號／有大括號、版本號缺／null／字串／0／負數／1.5／1.0／11 位數、第 2 個才錯、同一個場地兩次（大小寫不同）→ `PT400` 而且什麼都沒寫；一批 9 個：3 個成功（含合法性未查證，20261212000002 起，發佈不改合法性）、6 個失敗（估計的位置、已經發佈、暫停營業、已刪除、不存在、版本號不對），結果照送來的順序、成功的回傳代碼／名稱／新版本號、失敗的錯誤碼與訊息就是「發佈這個場地」的；成功的只改狀態、每個場地一筆稽核只記狀態與版本號、操作者是管理員，失敗的沒變也沒有稽核；首頁草稿數跟著少；再送一次同一批全部失敗、什麼都沒變；anon 看得到發佈的、看不到失敗的；下層 id 比較小（先處理）也能和上層一起發佈、三層任意順序、上層不在這一批或發佈失敗 → 下層失敗；其他錯誤（測試用 trigger）整批不發佈；剛好 50 個用清單上的版本號直接發佈、照 id 由大到小送也依 id 由小到大處理（稽核順序）、草稿清單與首頁跟著少 50 | 53／29 |
| `75_admin_venue_district.sql` | 改行政區（20261204000011）：`admin_venue_district_options`、`admin_set_venue_district` 都是 DEFINER＋固定 search_path、anon 不能執行，四個 private 輔助函式 anon／authenticated 都不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入。讀：缺 id `PT400`；不存在、已刪除、已合併 `PT404`；草稿讀得到；候選區的順序（在區裡 → 距離 → 代碼）、距離、covers、縣市，2 公里外的不列；auto：區界內、在區裡但 500 公尺內有別的區（不能變成那一區）、兩區都在 500 公尺內的交界外海（取近的，和 trigger 寫進去的一樣）、外海 700 公尺（null）；人工指定在 2 公里外的區照樣回傳目前的區；讀完什麼都沒變。寫：缺 id、版本號（null、0、負數）、代碼格式（7 碼、9 碼、英文、空字串、前後空白、全形數字、結尾分號或換行）、找不到這個區 → `PT400` 與檢查先後；`PT404` 在版本號之前；版本號不符 `PT409`；和目前一樣（自動判定、系統歸到最近的區、已按過位置沒錯、人工指定，訊息各不同）、不是人工指定卻要改回自動、超過 2 公里（含新竹市的東區）、改回自動但在區界外超過 500 公尺 → `PT400`；那一區已有同名場地（人工指定、改回自動都會）→ `PT409`；失敗的訊息完整比對、場地與來源與稽核都沒變。成功：人工指定清掉位置要確認、「位置要確認」篩選少一個，改回自動又多一個；改回自動＝讀的時候 auto 說的那一區（區界內 auto、區界外 nearest＋位置要確認、在區裡就不會變成 500 公尺內的別區）；人工指定改成另一個人工指定；草稿與已歇業也能改、狀態不變；位置、來源、可信度、確認時間不動、不建來源；稽核只記改到的欄位與版本號；連按兩次 `PT409`；人工指定之後改位置區不跟著改；anon 從 `v_venue_cards` 讀到新的區 | 76／45 |
| `76_admin_venue_list_location.sql` | 場地清單的「位置要確認」篩選（20261204000010）：`admin_list_venues`、`admin_dashboard_stats` 都是 DEFINER＋stable＋固定 search_path、anon 不能執行、只有一個版本；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；`p_needs => 'location'` 只列臺中、未刪除、非示意、非合併的 `needs_review` 場地（草稿也列、最近更新在前），在分頁前篩（total、第二頁接得起來）、可以和狀態、搜尋一起用，臺北的只在臺北的清單；首頁的 `needs_review` 不數已合併、與篩選後的 total 相同，其他數字不受影響；「位置沒錯」之後、軟刪除之後清單與首頁一起少 1；打錯、欄位名稱、大寫的篩選值 `PT400`（訊息列出 location）；不篩、any、session 照舊 | 31／7 |
| `77_admin_closures.sql` | `admin_add_closure`／`admin_delete_closure`（20261204000009）：兩支都是 DEFINER＋固定 search_path、anon 不能執行，兩個 private 輔助函式 anon／authenticated 都不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`（在所有參數檢查之前），什麼都沒寫入。新增：缺場地 id、不是 JSON 物件（null、陣列、字串）、多的鍵、確認方式、第一天（沒給、null、斜線、數字、不存在的日期、2100 年）、沒給最後一天的鍵、最後一天格式、早於第一天、已經過了（昨天、去年）、第一天 366 天後（含恢復日期未定）、367 天、恢復日期未定從 366 天前開始、原因（沒給、null、數字、不認得）、公開說明（數字、201 字、201 個 emoji）、公告網址（沒附、http）→ `PT400` 且什麼都沒寫入；檢查先後；場地不存在、已刪除、已合併 `PT404`；和還沒結束的休市重疊 `PT409`（春節、恢復日期未定的整修、只休一天的，訊息完整比對；重疊好幾段寫最早的）；邊界（今天結束、第一天剛好 365 天後、剛好 366 天、恢復日期未定從 365 天前開始）可以；前後相接、和已結束的重疊、別的場地的休市都不算；成功：回傳欄位、`[第一天, 最後一天＋1)`、說明去頭尾空白（含全形，中間換行保留）、只有空白存 null、剛好 200 字、三種確認方式的來源、建立者、稽核、場地鎖（查 `pg_locks`）；草稿與暫停營業場地可以；anon 讀得到已發佈場地的休市、讀不到建立者與草稿場地的。取消：缺 id `PT400`、不存在 `PT404`、場地已刪除或合併 `PT404`、已結束 `PT400`（訊息完整比對）；成功時整列刪掉、只刪那一筆、來源留著、稽核記下舊內容與管理員；連按兩次 `PT404`；取消後同一段可以重新新增；今天是最後一天的、恢復日期未定的、草稿場地的都可以取消 | 43／67 |
| `78_admin_delete_fact.sql` | `admin_delete_fact`（20261204000008）：DEFINER＋固定 search_path，anon 不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`（在所有參數檢查之前），什麼都沒寫入；場地（`venue_core`，指到「下架」）、不認得或 null 的種類、缺 id、版本號（null、0）、原因 null／空字串／只有空白（全形空白、tab、換行）、201 字（含 emoji，用 Unicode 字元算）→ `PT400` 且什麼都沒寫入；檢查先後；三種資料不存在、已刪除、種類和 id 對不上、場地已刪除或合併 `PT404`（找不到在版本號之前）；版本號不符 `PT409`（訊息完整比對）；成功：三種都只改 `deleted_at`、`deleted_reason`（與版本號、`updated_at`），內容、來源、可信度、確認時間不動、沒有新來源；原因去頭尾空白、中間換行保留、剛好 200 字可以；回傳欄位；稽核記到管理員、只記改了的欄位；只刪那一筆；連按兩次 `PT404`；費用項目留著；已結束、還沒開始的時段，草稿與暫停營業場地的資料可以刪；場地清單的攤費、招商在刪掉最後一筆之後變成 `missing`；「從某天起改」建的新時段刪掉之後，前一段的期間與版本都不變；刪掉之後結束時段、更正攤位費、確認仍正確、更新招商都 `PT404`；anon 讀不到刪掉的時段、方案、費用項目、招商（沒刪的照樣讀得到），刪除原因 anon 與一般帳號都讀不到 | 42／45 |
| `79_admin_venue_about.sql` | `admin_update_venue_about`、`private.clean_alias_list`（20261204000007）：DEFINER＋固定 search_path，anon 不能執行、整理函式誰都不能直接呼叫；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入；缺 id、版本號（null、0）、別名清單 null、多層陣列、送進來 201 個、有 null 元素、整理後 21 個、含半形與全形的逗號／頓號／分號、換行、tab、101 字的別名、1001 字的簡介 → `PT400` 且什麼都沒寫入；檢查先後；不存在／已刪除／已合併 `PT404`（找不到在版本號之前）；版本號不符 `PT409`；內容和原本一樣（頭尾空白、全形空白、空的與重複的別名、舊資料的頭尾空白與重複別名）`PT400`；成功：整理規則、簡介中間換行保留、版本 +1、來源／可信度／確認時間／名稱／地址／狀態／位置／電話不變、沒有新來源、`search_norm` 跟著別名、稽核只記別名、簡介與版本號、連按兩次 `PT409`、改好後同樣內容 `PT400`；只改別名、只改簡介、別名換順序都算有改；清空；上限剛好可以（20 個 100 字＋1000 字）、21 個但有重複可以；草稿、暫停營業、已歇業可以改（狀態不變）；沒有來源的舊資料回傳 null；之後用 `admin_update_venue`、`admin_fix_venue_typo` 改別的欄位不會洗掉別名與簡介；anon 用新別名搜得到已發佈的場地（`search_venues`）、舊別名搜不到、草稿搜不到、看得到新簡介 | 42／36 |
| `80_account.sql` | `delete_my_account`：刪 profile、收藏、角色、帳號、未公開照片；投稿／檢舉／已公開照片匿名化；清工作人員歸屬；稽核假名化；不影響他人 | 34／2 |
| `81_admin_stale_facts.sql` | `admin_stale_facts` 與首頁 `to_update`（20261203000008）：DEFINER＋固定 search_path，`private.stale_due`／`stale_facts` 誰都不能直接呼叫；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；類別、縣市、分頁參數（`PT400`／`PT404`，完整訊息）；範圍（草稿、示意、已刪除、已合併、別的縣市都不列）；各類的線與邊界（時段、攤費剛好 30 天不列、30 天又 1 秒列；場地剛好 365 天、招商剛好 14 天不列）；已結束（含今天結束）的時段與方案不列、還沒開始的列；招商看實際狀態（過了截止的「招商中」算已截止）；只剩已截止／已額滿時只列最近確認的一筆、超過 30 天才列，有還在進行的就不列；排序（沒有確認時間最前、同時間依類別與 id）與細節欄位；每頁 1 筆、4 筆接起來＝一次全拿；四類篩選；首頁 `to_update`＝`counts`（臺中、臺北）；場地清單的每個「要更新」都在清單上；按「仍正確」後消失，數量與首頁同步減少 | 56／17 |
| `82_admin_replace_fee_plan.sql` | `admin_replace_fee_plan` 與抽出的 `private.normalize_fee_plan`／`insert_fee_components`（20261203000007）：DEFINER＋固定 search_path，兩個輔助函式 anon／登入者不能直接呼叫；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；缺 id、版本號（null、0）、修改方式、改價沒給日期、更正給了日期、方案內容（抽樣：期間、位置等級、場地 id 送不進來，空白名稱、沒有項目、第 2 項錯）、確認方式與公告網址 → `PT400`，且什麼都沒寫入、舊方案沒變；改價日期等於／早於開始日（完整訊息）、超過一年、不早於結束日 `PT400`；方案不存在／已刪除、場地已刪除／已合併 `PT404`；版本號不符、已結束（含昨天是最後一天）`PT409`；同名重疊 `PT409`（完整訊息、全形空白、已結束的同名方案期間重疊、**舊資料名稱帶全形空白**、**位置等級不同**——後兩者表的 EXCLUDE 抓不到）；改價成功：回傳欄位、舊方案 `[開始, 生效日)` 版本 +1 其他欄位與費用項目不變、稽核是管理員改期間、新方案沿用位置等級、來源與可信度依確認方式、有取場地鎖、場地列不變、場地清單攤費 stale → ok、連按兩次 `PT409`、改完的舊方案已結束；未來生效、連續改價三段不重疊、開始日無下限、最後一天是今天、一年後生效、改名避開已結束同名方案；更正成功：舊方案軟刪除（原因、期間、費用項目留著、稽核）、新方案沿用期間、官方公告來源、連按兩次 `PT404`、同名不同品項可以並存；anon 讀得到改價的新舊方案、讀不到更正掉的舊方案 | 59／43 |
| `83_admin_confirm_fact.sql` | `admin_confirm_fact`（20261203000006）：DEFINER＋固定 search_path；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；資料種類（含大寫、表名）、id、版本號（null、0、負數）、確認方式（含大寫）、公告網址（沒附、只有空白、http、空白、帳密、太長）→ `PT400` 且不留來源、那一筆不變（確認方式在找資料之前檢查）；四種資料不存在、種類與 id 不符、已刪除、場地已刪除／合併 `PT404`；已結束的時段、方案 `PT409`（含有效到哪天，版本號對也一樣）；版本號不符與連按兩次 `PT409`（完整訊息）；成功時回傳欄位、版本 +1、可信度依確認方式（官方確認的場地用電話確認變本站確認）、來源種類與標題（網址去空白）、確認時間＝現在、內容欄位一個都不動（含費用項目、行政區、`needs_review`）、只改那一筆、稽核操作者是管理員、尚未開始的時段／草稿場地／已截止的招商可以確認、場地清單從要更新變 ok、管理首頁待更新少 1 | 40／39 |
| `84_admin_recruitments.sql` | `admin_add_recruitment`、`admin_update_recruitment`（20261203000005）：DEFINER＋固定 search_path，private 輔助函式誰都不能直接呼叫；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；表單以外的鍵（可信度、來源、場地、版本、原始的 apply_window／deadline_at）與每個欄位不合格 → `PT400`（台灣時間、24:00、2/30、年份、前後順序、常態招商有截止、網址含全形空白與帳密、名額、文字長度、應備文件）且什麼都沒寫入（來源也沒有）；新增時場地不存在／已刪除／已合併 `PT404`、草稿可以；成功時 17:00 → 09:00 UTC、結束日含當天、去空白（含全形空白）、文件依送出順序、可信度依確認方式、版本 1、稽核操作者是管理員、有取場地的 advisory lock、場地清單的招商變 ok、anon 讀得到；內容完全相同 `PT409`（含帶空白的舊資料）、任一欄不同或舊的已刪除可以；更新：原地（id 不變）、整筆替換、版本 +1、來源換新、稽核記下改之前的內容、場地卡片從「招商中」變「已額滿」、舊版本號 `PT409`（完整訊息）、內容沒變＝重新確認（清單從 stale 變 ok）、改成跟另一筆一樣 `PT409`、找不到／已刪除／場地已刪除或合併 `PT404`、不能換場地 | 72／100 |
| `85_grant_first_admin.sql` | 指定第一位管理員的腳本（`scripts/supabase/grant-first-admin.sql`，測的就是正式跑的那一份）：沒有帳號、Email 未驗證、兩個帳號、已經有管理員都不寫入角色，也不留稽核紀錄；剛好一個已驗證的帳號才成為 admin（`granted_by` 是空的、稽核一筆、有取 advisory lock）；完成兩步驟驗證（aal2）後 `is_admin()` 才為真 | 20／0 |
| `86_verify_remote_staff.sql` | 部署後健康檢查的「工作人員帳號」查詢（`scripts/supabase/verify-remote-staff.sql`）：沒有工作人員都是 0；只按了開始設定（因子 unverified）不算完成兩步驟驗證；一個人有兩個角色或兩個因子只算一位；其他種類的因子、不是工作人員的帳號不算 | 9／0 |
| `87_admin_add_fee_plan.sql` | `admin_add_fee_plan`（20261203000004）：DEFINER＋固定 search_path；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；表單以外的鍵與每個欄位不合格 → `PT400`（含百分比帶單位、只有空白的名稱、13 項）且什麼都沒寫入（來源也沒有）；場地不存在／已刪除／已合併 `PT404`；成功時去空白、上限等於下限存 null、項目依送出順序、可信度依確認方式、稽核操作者是管理員、有取該場地的 advisory lock；同名同品項現行方案 `PT409`（完整訊息、全形空白、舊資料帶空白、未來方案；品項不同、已結束、已刪除可以） | 49／71 |
| `88_admin_dashboard_create_venue.sql` | `admin_create_venue`、`admin_dashboard_stats`（20261203000001）：anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；表單以外的欄位（示意旗標、可信度、來源、行政區）與每個不合格的值 → `PT400` 且什麼都沒寫入（來源也沒有）；離岸 500～1000 公尺先擋成「重新選擇位置」；同區同名 `PT409`；成功時來源一起建立、可信度依確認方式、稽核操作者是管理員；合法性未查證也能直接發佈（20261212000002）；首頁統計用差值驗證：發佈、草稿、30 天內確認、待更新、要確認行政區、最近匯入、縣市範圍，軟刪除不算 | 93／52 |
| `89_admin_venue_list_add_session.sql` | `admin_add_session`、`admin_list_venues`、`private.normalize_recurrence`（20261203000002）：權限同 88；營業日整理成固定寫法（排序、7 天→每天）；表單以外的欄位與每個不合格的值 → `PT400` 且什麼都沒寫入；場地不存在、已刪除、已合併 `PT404`；一樣的時段 `PT409`（勾選順序不同、匯入的舊資料也比得到；已結束的不算）；跨午夜由伺服器判斷、有取場地的 advisory lock、草稿可以；場地清單的搜尋（名稱、別名、地址、短代碼、路名數字）、排序、分頁、三項狀態（剛好 30 天的邊界）、缺資料篩選在分頁前套用 | 118／85 |
| `90_find_venues.sql` | 簽章與回傳欄位、預設排除 unknown、星期（含 except_byday）、類型×星期同一時段、農曆不算、半徑與排序、費用上限、類別大小類、招商實際狀態與優先序、行政區、limit 50 與分頁、陣列與代碼上限、參數錯誤；`has_fee_plan`（20261225000006）：純抽成＝有、昨天結束＝沒有、今天是最後一天與明天才開始＝有、已刪除＝沒有、一個方案都沒有＝false 不是 null，和 `v_venue_cards` 一致（anon 與不經 RLS 都驗）；`fee_goods_limited`（20261226000010）：13 種品項與期間的組合（一限一不限、限的品項各不相同、不限的明天才開始／今天開始／昨天結束／今天是最後一天／已刪除、只剩明天才開始的限定方案、沒有方案…），`find_venues`、`v_venue_cards`、`get_venue_detail` 三處都一樣（anon 與不經 RLS 都驗）；只知道類型的場地（20261226000001）：時段類型列、任何星期都不列、月租不估算；招商最後一天（20261226000011）：24 種狀態、報名期間與截止時刻的組合（00:00 截止、台灣已經隔天而 UTC 還沒、期間與時刻哪個早、好幾筆、已刪除、常態招商…），三處都一樣（anon 與不經 RLS 都驗）；只看招商中時快截止的在前、分頁接得起來；`p_by_area` 照區排，`false`、`null` 和沒送一樣；清單的先後（20261227000001）：四段都湊齊，已刪除的招商、方案、時段不能把場地往前推（anon 與不經 RLS 看到的順序一樣），有座標時不看這些，`v_venue_cards.weekdays` 和 `find_venues` 一樣 | 113／12 |
| `91_admin_replace_session.sql` | `admin_replace_session` 與抽出的 `private.normalize_session`（20261203000009；`admin_add_session` 由 89 原樣驗證）：DEFINER＋固定 search_path，輔助函式 anon／登入者不能直接呼叫、只讀；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；缺 id、版本號（null、0）、修改方式、日期與修改方式不搭（從某天起改沒日期、更正給了日期、結束沒日期）、結束送了內容（含空物件）、內容不是物件、確認方式與公告網址（結束也要）→ `PT400`，且什麼都沒寫入、舊時段沒變；檢查先後（日期 → 確認方式 → 內容 → 查時段）；時段內容抽樣（期間、場地 id、跨日旗標送不進來，類型、營業日、時間、備註不合）；從某天起改的日期（等於／早於開始日完整訊息、一年前、一年後、不早於結束日）；結束的最後一天（早於開始日、一年前、一年後、延後、同一天）；內容一模一樣（完整訊息、空白備註、7 天＝每天、**舊資料營業日沒整理過與備註帶空白**、沒有時間）；時段不存在／已刪除、場地已刪除／已合併 `PT404`；版本號不符（含結束）、已結束（含昨天是最後一天）`PT409`；一樣的時段期間重疊 `PT409`（完整訊息、營業日寫法與備註不同也算、與未來才開始的重疊、從未來某天起改才重疊）；從某天起改成功：回傳欄位、舊時段 `(,生效日)` 版本 +1 其他欄位不變、稽核是管理員改期間、新時段存整理後的內容、電話來源、有取場地鎖、場地列不變、待更新清單新舊都不列、連按兩次 `PT409`、改完的舊時段已結束；未來生效（舊時段照舊在待更新清單）、連續修改三段不重疊、最後一天是今天、一年後與一年前生效；更正成功：舊時段軟刪除（原因、期間、內容留著、稽核）、新時段沿用期間、官方公告來源、連按兩次 `PT404`；只改類型／營業日／開始／收攤／備註其中一項都算有改，已結束的、期間不重疊的、別的場地的、只差一項的一樣時段都不算重複；結束成功：回傳、期間、內容不變、來源換成這次的公告、稽核、不新增時段、不在待更新清單、可以再提早不能延後、連按兩次 `PT409`、結束前還能從某天起改；過去的日期馬上結束、只營業一天、一年前與一年後；anon 讀得到改過的新舊時段與結束的時段、讀不到更正掉的 | 82／66 |
| `92_admin_update_venue.sql` | `admin_update_venue`、`admin_set_venue_status`、`private.is_safe_https_url`（20261203000010）：兩個 RPC 是 DEFINER＋固定 search_path，網址檢查函式 anon／登入者不能直接呼叫、不可變；網址檢查（https 大小寫、連接埠、路徑裡的 @ 可以；http、帳密、半形／全形／不換行空白、BOM、控制字元、主機名稱不是英數字開頭、`javascript:`、2049 字不行，2048 字可以）；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；修改基本資料：缺 id、版本號（null、0）、內容不是物件、確認方式、不允許的欄位（狀態、示意旗標、可信度、座標）、缺欄位、名稱（空、只有空白或全形空白、101 字、不是文字、null）、類型與合法性（沒選、不認得）、地址 201 字、管理單位 101 字、選填欄位不是文字、官方網站與社群專頁的網址（中間有 BOM；頭尾的會被去掉）、公告網址 → `PT400`，且什麼都沒寫入；檢查先後（id → 版本號 → 內容格式 → 確認方式 → 多的 → 缺的 → 欄位內容逐欄 → 找場地；找不到在版本號之前、版本號在合法性之前、內容沒改在公告網址之前）；不存在／已刪除／已合併 `PT404`；版本號不符、同區同名（台／臺、中間空白）`PT409`；內容沒改（只差頭尾空白、空字串＝沒填、舊資料頭尾有空白）`PT400`；成功：回傳欄位、去頭尾空白、版本 +1、電話與官方公告的來源與可信度、確認時間、位置／行政區／狀態／示意旗標／別名／簡介／電話不變、`search_norm`、稽核只記改了的欄位、連按兩次 `PT409`、改好後同樣內容 `PT400`、清空選填欄位存 null、別區同名可以、四個上限剛好可以；草稿可以維持或改回未查證、已發佈與暫停營業的場地也可以改回未查證（狀態不變，20261212000002 起）、暫停營業可以改名稱、舊資料一起整理空白、七個欄位只改一個（含清空）都算有改；發佈／改回草稿：缺 id、版本號、不認得或不能從這裡設定的狀態 `PT400`；不存在／已刪除／已合併 `PT404`；版本號不符、暫停營業、已歇業、已經是那個狀態、上層是草稿、上層已刪除（發佈過再刪）、還有公開的下層、有場地合併到它 `PT409`；發佈成功：回傳、版本 +1、來源／可信度／確認時間不變、沒有新來源、稽核只記狀態與版本號、連按兩次 `PT409`；未查證直接發佈、合法性不變（20261212000002 起）；先上層後下層、改回草稿先下層後上層；anon 看得到發佈的與改過的名稱、看不到草稿與改回草稿的 | 72／101 |
| `93_admin_fix_venue_typo.sql` | `admin_fix_venue_typo`（20261203000011）：DEFINER＋固定 search_path，anon 不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；缺 id、版本號（null、0）、內容不是物件、不允許的欄位（類型、合法性、官方網站、社群專頁、狀態、可信度、確認時間）、缺欄位、名稱（空、只有空白或全形空白、101 字、不是文字、null）、地址與管理單位不是文字、地址 201 字、管理單位 101 字 → `PT400`，且什麼都沒寫入；檢查先後（id → 版本號 → 內容格式 → 多的 → 缺的 → 名稱 → 兩欄的型別 → 地址字數 → 管理單位字數 → 找場地 → 版本號 → 新增或清空 → 內容沒改）；不存在／已刪除／已合併 `PT404`；版本號不符、同區同名（台／臺、中間空白）`PT409`；清空地址（null、空字串、只有空白）、清空管理單位、原本沒有的地址與管理單位填上（含舊資料只有空白的）`PT400`；內容沒改（只差頭尾空白、空字串＝沒填、舊資料頭尾有空白）`PT400`；成功：回傳欄位、去頭尾空白、版本 +1、來源／可信度（官方確認不會降成近期確認）／確認時間（還是 200 天前）不變、沒有新來源、類型／合法性／網址／位置／行政區／狀態／示意旗標／別名／簡介／電話不變、`search_norm`、稽核只記三欄與版本號、連按兩次 `PT409`、改好後同樣內容 `PT400`、別區同名可以；改完錯字再用 `admin_update_venue` 修改，確認時間才換成現在；只改一欄都算有改（來源不變）；三個上限剛好可以；草稿、暫停營業、已歇業可以改錯字（狀態不變）；沒有的欄位維持 null；只有空白的管理單位存成 null；沒有來源、沒確認過的舊資料回傳 null 的來源與確認時間、可信度維持未驗證；anon 看得到改過的名稱 | 34／59 |
| `94_admin_venue_takedown.sql` | `admin_set_venue_operating_status`、`admin_delete_venue`（20261203000012）：兩支都是 DEFINER＋固定 search_path，anon 不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入；營業狀態：缺 id、版本號（null、0）、不收的狀態（draft、merged、亂寫、大寫、空字串、null）、確認方式（null、亂寫）、官方公告沒網址、網址不是 https 或有空白 → `PT400`；檢查先後（id → 狀態 → 確認方式 → 找場地）；不存在／已刪除／已合併 `PT404`（在版本號之前）；版本號不符、草稿（暫停與恢復營業都不行）、已經是那個狀態 `PT409`；成功：營業中 → 暫停（電話：近期確認、來源「攤販人生（電話確認）」）→ 歇業（現場）→ 恢復營業（官方公告：官方確認、來源標題是網址主機名稱、網址去頭尾空白），每次都建來源、確認時間＝現在、版本 +1、回傳原本與現在的狀態；名稱、合法性、類型、地址、管理單位、位置、行政區、示意旗標不變；稽核只記狀態、來源、可信度、確認時間、版本號；連按兩次 `PT409`；營業中直接歇業、歇業改回暫停；未查證的公開場地可以暫停、恢復營業（合法性不變，20261212000002 起），補上合法性也照常；有公開下層的場地可以暫停；刪除：缺 id、版本號、原因（null、空字串、只有空白與全形空白、201 字）→ `PT400`；檢查先後（版本號 → 原因 → 找場地）；不存在／已刪除／已合併 `PT404`；版本號不符、還有公開的下層、有場地合併到它 `PT409`（訊息說出名稱與代碼）；成功：原因去頭尾空白（含全形空白）、刪除時間＝現在、狀態／來源／可信度／確認時間／名稱不變、不建來源、稽核只記刪除時間、原因、版本號；連按兩次 `PT404`；刪掉的不能改營業狀態；原因 200 字剛好可以；下層改回草稿、下層已刪除都可以刪上層；已發佈的可以刪（狀態不變）、管理清單不列、管理員的 v_venue_cards 不列；同一區可以再建同名場地；anon：讀不到刪掉的場地、它的營業時段、v_venue_cards；用 id 讀得到暫停營業的場地與狀態；找攤位不列暫停營業的、列恢復營業的；管理清單照列暫停營業的場地 | 50／49 |
| `95_analytics.sql` | 匿名使用統計（§3.14、§6.13）：anon／authenticated 對 `private.analytics_*` 讀寫都被拒、事件表欄位固定（不得新增 user_id／ip）；`track_events` 整批上限（> 50 筆、> 16 KB、平台／版本／schema_version → `PT400`）、`batch_id` 去重、未知事件或未知鍵只略過那一筆、`occurred_at` 被夾住、同一安裝第 601 筆與全站天花板 `PT429`（先取鎖）、資料量斷路器；台灣週界、示意場地不計入北極星、W4 留存、清理每次 ≤ 5,000 筆；非管理員與 aal1 管理員呼叫 `admin_analytics_*` → `PT403` | 114／31 |
| `96_admin_venue_location.sql` | `admin_update_venue_location`、`admin_accept_venue_location`（20261203000013）：兩支都是 DEFINER＋固定 search_path，anon 不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入；改位置：缺 id、版本號（null、0）、缺經度或緯度、座標（NaN、±無限大、181、91、1e300、臺灣海峽、境外、經緯度寫反、外海 700 公尺）、定位方式（null、import、district_centroid、大寫）、修改方式（null、亂寫、空字串）、查證後修改沒選或亂寫確認方式、官方公告沒網址或不是 https、只修正標記送了確認方式或網址 → `PT400`；檢查先後（id → 版本號 → 座標 → 定位方式 → 修改方式 → 確認方式 → 找場地）；不存在／已刪除／已合併 `PT404`（在版本號之前）；版本號不符 `PT409`；位置一樣（含四捨五入後一樣、舊位置小數超過 6 位）`PT400`，查證後修改的訊息請他用「確認資料仍正確」；搬到有同名場地的區 `PT409`（來源也不留下）；成功：只修正標記（手機定位）座標存小數 6 位、回傳原本的座標與行政區、來源／可信度／確認時間不動、不建來源、名稱等其他欄位不變、稽核只記位置、定位方式、版本號，連按兩次 `PT409`；查證後修改（現場：搬到西屯區、行政區跟著改、近期確認、確認時間＝現在、建來源；官方公告：官方確認、網址去頭尾空白、標題是主機名稱）；草稿、已歇業改位置後狀態不變；只改緯度也算改；匯入時標的位置要確認移到區界內就清掉、定位誤差清成 null；人工指定行政區的不改區；外海 200 公尺 → 最近的區（梧棲區）＋位置要確認，位置一樣不能用改位置清掉；位置沒錯：參數錯誤 `PT400`、不存在／已刪除／已合併 `PT404`、版本號不符與不是位置要確認的場地 `PT409`；成功只清旗標（版本 +1、行政區還是最近的區、不建來源、確認時間不變、稽核只記旗標與版本號），連按兩次 `PT409`；再移到區界外又標、移回東區自動判定並清掉；anon 讀得到新位置與行政區 | 51／56 |
| `97_admin_import_app.sql` | `admin_start_import`、`admin_list_import_batches`、`admin_cancel_import_batch`（20261203000014）：三支都是 DEFINER＋固定 search_path，anon 不能執行、`private.import_clean_venue` 登入者不能執行；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`，什麼都沒寫入；開始匯入的參數錯誤 `PT400`（資料類型、檔名長度與換行、來源不是物件、多的鍵、不是文字、類型、名稱缺／過長／換行、發布單位過長／tab、政府開放資料缺發布機關或網址、官方網站缺網址、網址規則；20261226000009 起：場地用新聞報導、新聞沒寫媒體或沒附網址、社群貼文），什麼都沒寫入；成功：政府開放資料的授權與出處文字、其他（含新聞報導）是 fact_only、去頭尾空白（含全形）、長度邊界 200／100／2048；列出：筆數 1–50、新到舊、只列 1 筆時是最新的、鍵（沒有上傳者）、即時列數（批次上存的統計故意改錯也照列算）；套用（換掉的版本）：場地文字欄位的中文錯誤列（名稱、地址、管理單位、簡介、電話、網址、別名個數／長度／型別）、去頭尾空白、別名拆開去重複、空的欄位不寫、別區同名可以、同區同名（150 公尺外）中文錯誤＋既有場地（不指到比較近的已合併場地）、150 公尺內疑似重複；放棄：沒處理過 → 刪掉（自己建的來源也刪，外部來源、有資料用到的來源留著）、只有錯誤列 → 刪掉、套用到一半 → 剩下的標略過並重算統計（applied）、略過＋錯誤 → failed、已結束 `PT409`、不存在／已放棄 `PT404`、放棄後不能再加列或套用；admin 也不能直接讀 import_batches | 69／54 |
| `98_admin_export.sql` | `admin_export_venues`、`admin_export_sessions`、`admin_export_fee_plans`（20261204000001）：三支都是 DEFINER＋固定 search_path，anon 不能執行、`private.admin_export_check` 登入者與 anon 都不能直接呼叫；anon `42501`、一般帳號／審核員／aal1 管理員 `PT403`；每頁 null、0、負數、501 筆與 `p_after` 空字串、201 字 `PT400`（200 字可以）；欄位只有約定的（沒有 id、內部欄位）、座標小數 6 位、確認日換台灣日期（UTC 16:30 是隔天）、起日／迄日（不含）、費用項目照定義順序（不是建立順序）、沒有費用項目的方案是空陣列；排除已刪除、已合併、示意（先確認測試資料庫有示意資料）的場地與它們的時段、攤位費，及已刪除的時段、方案；草稿、暫停營業、已結束的方案照樣匯出；排序（同區在一起、時段先照開始時間再照類型、沒時間的最後、攤位費舊的在前；用刻意相反的 id 證明不是照 id 或建立順序）；每頁 1、2 筆與剛好全部筆數接著讀，內容與順序和一次讀完一樣、最後一頁 next＝null、total 每頁相同；從最後面之後讀是空的；只讀（不建來源、不寫稽核） | 101／30 |
| `99_admin_import_sessions_fees.sql` | CSV 匯入營業時段與攤位費（20261204000002）：場地用代碼或名稱對應（正式名稱優先、別名其次、同名多個列出代碼、行政區縮小範圍，錯了是錯誤列）；整理與檢查和 88、89、87 的表單同一套；重複（含同一個檔案前面的列）是錯誤列；寫入的都是待驗證、沒有確認時間、有批次來源；取表單同一把場地鎖；取鎖逾時或 deadlock 時整次失敗、列回到還沒處理，重送照常；新聞報導當來源時，從匯入一路到訪客的場地頁都看得到來源（20261226000009） | 127／0（錯誤列用 assert 比對訊息） |

85、86、88、89（工作人員帳號、新增場地、場地清單、新增營業時段）的涵蓋寫在各檔開頭註解，尚未整理進本表。

**寫法**：每個檔用 `begin; … rollback;` 互不影響；切身分用 `select vltest.set_claims(<uuid>, 'aal2'); set local role authenticated;`（admin 與 moderator 一定要 aal2），匿名用 `set local role anon`；預期錯誤用 `vltest.expect_error(sql, sqlstate, 說明)`；併發限流的鎖用 `vltest.holds_advisory_lock('鎖名')` 檢查。每支 RPC 至少一個成功案例＋一個拒絕案例。範例見 [supabase/README.md §5](../supabase/README.md)。

**Mutation 檢查（測試品質抽查，2026-11-30）**

- 第一輪：故意改壞 33 處（private 隔離、MFA、投稿限流、照片同意、行政區判定、`find_venues` 各篩選、匯入上限），全部被抓到。
- 安全強化輪：每個修正各「改回去」一次，共 **49 處、49／49 全部被抓到**（另以真實平行連線重現併發競態：縣市意願天花板設 100 時 3×100 筆只成功 100 筆；每人待審上限 1 時兩人同時送只成功 1 筆）。

| 範圍（安全強化輪） | 改壞的內容 | 抓到的測試 |
|---|---|---|
| 欄位隱私 | data_sources 整表 SELECT、`created_by`／`reviewer_id`／`deleted_reason`／`uploader_id` 開放、核准又把投稿 id 寫進來源、`sha256` 全域 unique、App 可寫 `sha256`、核准照片留在 pending、profiles 對 anon 公開 | 42、40 |
| Storage | photos-public 讀取只看 bucket、待審檔案沒有上限／格式、`storage_path` 寬鬆格式 | 40、55 |
| 併發與限流 | 縣市意願不取鎖、回到 100 筆硬上限；投稿全站上限不取鎖；移除每人待審上限；檢舉、照片沒限流；檢舉計數不取鎖；`evidence_url` 不限長度 | 15、50、55 |
| 輸入上限 | `search_places` 不限 q、`find_venues` 陣列不限、`p_limit` 放寬、`venues_in_bbox` 上限 1000 | 20、90 |
| 草稿探測 | 投稿只查存在、核准不查公開、拿掉可見性 trigger、視圖直接輸出 parent id | 30、42、50 |
| 審核 | 審核員不需 MFA、可核准／駁回自己的、審核員可設高可信度／`legal_basis`、審核欄位可由 API 改、投稿／檢舉／venue_goods 沒稽核 | 30、40、45、50 |
| 刪帳號 | 不假名化稽核、不刪未公開照片、不清 `reviewer_id`、`created_by` 變更跳版本 | 30、80 |
| 錯誤碼與網址 | 找不到回 `P0002`、匯入狀態回 `55000`、`website_url`／patch 允許 http | 30、50、70 |
| 計數視圖 | 把草稿也算進去 | 42 |

- 修改攤位費（2026-12-03）：`admin_replace_fee_plan` 故意改壞 8 處（拿掉自己的重疊檢查、版本號檢查、已結束檢查、場地鎖；新方案不沿用位置等級；改價不縮短舊方案；更正不刪舊方案；生效日可以等於開始日）＋共用檢查改壞 1 處（上限等於下限不轉 null），9／9 被 82、87 抓到。
- 待更新清單（2026-12-03）：`20261203000008` 故意改壞 31 處（線不與 30 天取短、場地基本資料也用 30 天；已截止／已額滿算還在進行、只看原始狀態不看截止；只剩已截止時不列、取最舊的、線改 14 天、回傳的線改 14、有還在進行的也列；已結束與今天結束的時段、方案也列；四類剛好在線上也算；草稿、示意、已刪除的方案、別的縣市也列；由新到舊、同時間不依類別；數量跟著篩選；首頁時段待更新數算法不同、首頁寫死臺中；報名結束日用開始日；新鮮度一律用場地的政策；時間改 12 小時制；不檢查管理員；沒開放給登入者、內部函式沒撤銷執行權），31／31 被 81 抓到（內部函式的執行權由 15）。第一次跑時「同時間不依類別」沒被抓到（每頁 4 筆時，同時間的幾筆剛好在同一頁），補了每頁 1 筆的分頁檢查；「數量跟著篩選」第一版的改法本身會語法錯誤（那種「抓到」不算），改寫成能執行的版本後重跑才算。
- 修改／結束營業時段（2026-12-03）：`20261203000009` 故意改壞 42 處（不取場地鎖、鎖錯把；不比版本號；今天剛結束的還能改、不檢查已結束；從某天起改的四個日期邊界各錯一點、新時段不沿用舊結束日、舊時段多留一天；結束的四個日期邊界各錯一點、可以延後；內容沒改的五個比較各拿掉一個、營業日不整理就比、備註不去空白就比；重複檢查的已結束也算、期間不重疊也算、四個比較各拿掉一個、只看別的場地；更正不刪舊時段；結束不換來源；結束的回傳帶被取代 id、生效日不分修改方式；可信度對調；場地已合併、時段已刪除也能改；結束可以送內容、更正可以給日期、從某天起改不給日期；共用檢查的備註不去空白、不比對允許的欄位；新增不檢查重複），42／42 被 89、91 抓到。突變只套在測試資料庫（migration 只有 `create or replace`，可以直接重套），不動 repo 的檔案，最後重套原檔。`for update` 列鎖與「取鎖前後場地不同」要兩個連線同時送才測得到，不在範圍內。
- 修改基本資料、發佈／改回草稿（2026-12-03）：`20261203000010` 故意改壞 65 處（兩支都不檢查管理員；缺 id、版本號 0、內容格式、確認方式不先檢查；不擋多的欄位、缺的欄位；名稱不檢查型別、上限多一字、不去頭尾空白；類型、合法性各拿掉型別與認不認得的檢查；選填欄位不檢查型別；地址、管理單位上限多一字；不檢查官方網站、社群專頁；網址檢查漏掉 translate、控制字元，上限多一字，主機名稱可以帶帳密、不必英數字開頭；修改與改狀態的已刪除、已合併也找得到、不比版本號；已公開可以改回未查證、本來就未查證的也擋、只擋已發佈、草稿也擋；內容沒改的七個比較各拿掉一個、四個不去空白就比、整個不擋；可信度對調；不換來源、不換確認時間；同名不轉成 `PT409`；地址存沒整理過的；回傳不帶區名；狀態值不檢查；暫停營業、已歇業也能改；已經是那個狀態也照做；未查證也能發佈；不先檢查上層、上層只看是不是草稿；不先檢查公開的下層；合併到它的用錯訊息；兩支 RPC 與網址檢查函式沒撤銷權限），65／65 被 92 抓到，且逐一確認是被對應的斷言抓到（網址檢查的 translate 只關掉那一段時，由「不換行空白不行」抓到：測試資料庫的 C.UTF-8 語系 `[[:space:]]` 認得全形空白、不認得不換行空白與 BOM）。`for update` 列鎖要兩個連線同時送才測得到，不在範圍內。
- 只改錯字（2026-12-03）：`20261203000011` 故意改壞 43 處（不檢查管理員、缺 id、版本號 0、內容格式；不擋多的欄位、缺的欄位；名稱不檢查型別、上限多一字、不去頭尾空白；地址與管理單位不檢查型別、上限各多一字、不去頭尾空白；已刪除、已合併的也找得到；不比版本號；可以新增或清空地址、管理單位；新增或清空時舊地址、舊管理單位不去空白就比；新增或清空的檢查放到內容沒改之後；內容沒改的三個比較各拿掉一個、各不去空白就比、整個拿掉；寫入時也換確認時間、也把可信度改成近期確認、也清掉來源；三欄存沒整理過的；同名不轉成 PT409；回傳不帶區名、確認時間寫成現在、來源寫成 null、可信度寫死、版本號是舊的；沒撤銷 anon；不是 SECURITY DEFINER），43／43 被 93 抓到。第一次跑 42／43：漏掉「舊資料的管理單位只有空白」（只有地址有這種測試資料），補一筆測試資料後重跑全部 43 處都抓到。`for update` 列鎖要兩個連線同時送才測得到，不在範圍內。
- 下架（2026-12-03）：`20261203000012` 故意改壞 45 處（營業狀態：不檢查管理員、缺 id、版本號 0、狀態值、也收草稿、確認方式不先檢查；已刪除、已合併的也找得到；不比版本號；草稿也可以；同一個狀態也照寫；恢復營業不檢查合法性、暫停也要查證；不建來源；可信度寫死近期確認或官方確認；不換確認時間、來源、可信度；順便把合法性改成未查證；回傳的原本狀態是新的、版本號是舊的、來源是 null；沒撤銷 anon；不是 SECURITY DEFINER。刪除：不檢查管理員、缺 id、版本號 0；原因可以空白、上限多一字、不去頭尾空白、原因檢查放到找場地之後；已刪除、已合併的也找得到；不比版本號；不擋公開的下層與合併、草稿下層也擋、已刪除的下層也擋、合併的訊息分不出來；原因存沒整理過的；順便改回草稿；順便清掉確認時間；回傳的原因沒整理過；沒撤銷 anon；不是 SECURITY DEFINER），45／45 被 94 抓到（寫突變之前先補了兩個測試缺口：已刪除的下層、刪除已發佈場地後狀態不變）。刪除回傳的原本狀態用 `v_row` 或 `v_old` 結果一樣（刪除不改狀態），不算突變；`for update` 列鎖要兩個連線同時送才測得到，不在範圍內。
- 改位置（2026-12-03）：`20261203000013` 故意改壞 86 處（改位置：不檢查管理員、缺 id、版本號 0；缺座標不檢查、只看經度或緯度；經緯度不四捨五入、四捨五入到 5 位或 7 位；不檢查在臺灣、緩衝改成 0 或 1000 公尺；定位方式不檢查、也收 import 或 district_centroid、不分大小寫；修改方式不檢查、null 當成只修正標記；確認方式不先檢查；只修正標記也收確認方式與網址、只擋其中一個；已刪除、已合併的也找得到；不比版本號；位置一樣也照寫、只比經度、只比緯度、舊位置不四捨五入就比、查證後修改的訊息分不出來、位置一樣的檢查放到版本號之前；不建來源；可信度寫死近期確認或官方確認；不寫或寫死定位方式；不清定位誤差、不清位置要確認；查證後修改不換來源、可信度、確認時間，只修正標記也換；同區同名不轉成 `PT409` 或錯誤碼錯；回傳的 15 個欄位各換成舊的或新的；沒撤銷 anon、不是 SECURITY DEFINER、search_path 不固定。位置沒錯：不檢查管理員、缺 id、版本號 0；已刪除、已合併的也找得到；不比版本號；不用確認的也照做、這個檢查放到版本號之前；順便寫位置（行政區 trigger 重跑又標回要確認）、順便換確認時間、順便改成人工指定行政區、沒清掉旗標；回傳的版本號、旗標、判定方式、經度、區名錯；沒撤銷 anon、不是 SECURITY DEFINER），84／86 被 96 抓到。寫突變之前先補了三個測試缺口（舊位置小數超過 6 位、只改緯度、外海 700 公尺），海邊的測試點也換成明顯離梧棲區比較近的一點（原本的點在梧棲／龍井交界，離龍井區 186 公尺、梧棲區 200 公尺）。沒抓到的 2 處是刻意留著的防呆，拿掉在測試資料庫上結果完全一樣：經緯度範圍檢查（`point_in_taiwan` 的經緯度框會用同一句訊息擋下 NaN、無限大與超出範圍的值；留著是不讓這些值進到 numeric 轉換與 PostGIS，不依賴資料庫版本與 AND 的求值順序）、行政區 trigger 的 `22023` 轉成 `PT400`（緩衝和 `point_in_taiwan` 都是 500 公尺，正常到不了；留著是因為縣市與鄉鎮市區的邊界是分開簡化的，邊上可能差幾公尺）。`for update` 列鎖要兩個連線同時送才測得到，不在範圍內。
- CSV 匯入（2026-12-03）：`20261203000014` 故意改壞 75 處（開始匯入：不檢查管理員、資料類型；檔名 201 字、可以有換行；來源不是物件、有別的鍵、欄位不是文字、不認得的類型當成自己整理；名稱缺、201 字、可以有換行；發布單位 101 字、可以有 tab；政府開放資料不用發布機關；網址不檢查規則；政府開放資料與官網不用網址、官網不用網址；政府開放資料記成 fact_only、沒有出處文字、都不能或都可以再散布、沒有取得時間；批次不標 owns_source、沒有上傳者；名稱、檔名、發布單位、網址不去空白；回傳少了檔名。列出：不檢查管理員、筆數不設上限、0 筆也收、舊到新、取最舊的幾個、不限筆數、略過的也算新增、略過不算、還沒處理的含錯誤列、回傳上傳者、用批次上存的統計。放棄：不檢查管理員、缺 id、找不到不報錯、已結束的也能放棄、套用到一半也整個刪掉、沒套用過也只標略過、外部來源也刪、自己建的來源不刪、來源有資料用到就報錯、略過的列沒有處理時間、錯誤列也標略過、停止後一律 applied、不重算批次統計、略過列數寫 0。場地文字：五個長度上限各多一字、不檢查是文字、不去頭尾空白、空的欄位照寫、不檢查網址、別名 21 個、別名 101 字、別名字串不去重複、別名陣列不檢查是文字、別名是物件也收、別名陣列不拿掉空的。套用：場地不過文字檢查、同區同名不處理（英文錯誤）、不記既有場地、不算錯誤數、疑似重複的說明改回舊的、同區同名找到已合併的場地），75／75 被 97、70、61 抓到。第一輪漏了 4 個（取最舊的幾個、用批次上存的統計、不重算批次統計、同區同名找到已合併的場地），補了測試：只列 1 筆時要是最新的、故意把批次上存的統計改錯、加一個比既有場地近的已合併同名場地。同區同名但找不到同名場地時的 `raise;`（例：短代碼碰撞）測不到，刻意留著（交給外層記原本的錯誤）；`for update` 列鎖要兩個連線同時送才測得到，不在範圍內。
- CSV 匯出（2026-12-04）：`20261204000001` 故意改壞 22 處（場地不排除示意、已合併；時段不排除已刪除的時段、已刪除的場地；攤位費不排除已刪除方案、示意；分頁用 `>=`（重複）、下一頁判斷用 `>=`（多一頁）、rows 不照排序鍵；不檢查管理員；每頁上限 1000；`p_after` 可以是空字串；場地多回 id；確認日不換台灣時區；費用項目反序；座標不四捨五入；時段排序不看類型、不看時間、沒時間的排最前；攤位費排序不看起日；場地排序不看行政區；迄日少一天；anon 可以執行），22／22 被 98 抓到。第一輪漏了 2 個（時段排序不看類型、攤位費排序不看起日：測試資料的類型順序剛好和時間順序一樣、id 順序剛好和起日一樣），補了測試：丙的時段時間與類型順序相反、同時間的兩筆 id 順序故意和類型相反、新方案的 id 故意比舊方案小。
- 別名與簡介（2026-12-04）：`20261204000007` 故意改壞 32 處（不檢查管理員、場地 id、版本號 0；別名清單 null 當成空的、不擋多層、送進來 201 個也收、不擋 null 元素、21 個也收；不擋頓號、全形分號、全形逗號、CR、tab 各一；別名 101 字也收；簡介不去頭尾空白、1001 字也收；已刪除、已合併的也找得到；不比版本號；不擋內容沒改、舊別名不整理就比、舊簡介不整理就比、只比別名；改了就換確認時間、清掉來源；別名不去頭尾空白、不去重複、順序反過來；回傳舊的版本號；不是 SECURITY DEFINER；anon 可以執行；整理函式開放呼叫），32／32 被 79 抓到。
- 刪除建錯的資料（2026-12-04）：`20261204000008` 故意改壞 17 處（權限檢查放到種類之後；沒擋 `venue_core`；原因不去頭尾空白、不寫原因、上限 201、用 `octet_length` 算字數、上限檢查放在找資料之後；找資料不看 `deleted_at`（時段、招商各一）；不檢查場地已刪除或合併；不檢查版本號；順手改確認時間；回傳少了原因；招商的找不到訊息也加「或剛剛更正過了」；不是 SECURITY DEFINER；沒固定 search_path；anon 也能執行），17／17 被 78 抓到。
- 休市（2026-12-04）：`20261204000009` 故意改壞 44 處（新增與取消各：不是 SECURITY DEFINER、沒固定 search_path、anon 也能執行、權限檢查放到參數之後；輔助函式 authenticated 能執行；新增：不檢查多的鍵、確認方式不先檢查、第一天沒給不擋、少了最後一天的鍵當成恢復日期未定、最後一天早於第一天差一天不擋、今天結束的當成已經過了、第一天剛好 365 天後也擋、一段上限 365 天、恢復日期未定不算長度、原因沒給預設其他、不認得的原因不擋、說明型別不檢查、說明只去半形空白、說明用 `octet_length` 算、說明上限 201、期間少一天、沒取場地鎖、不擋已刪除與已合併場地、重疊也比已結束的、前後相接也算重疊、重疊不分場地、重疊訊息寫最晚的一段、原因文字（春節、其他）對不上、只休一天也寫成一段、期間文字的最後一天用上界、恢復日期未定的期間文字、不建來源、回傳少了說明；取消：不擋已結束的、今天是最後一天的也當成已結束、不擋已刪除場地、回傳的最後一天用上界、找不到不擋），44／44 被 77 抓到（寫突變之前先補了兩個測試缺口：剛好 200 字的中文說明、和只休一天的休市重疊的訊息）。`for update` 列鎖與 advisory lock 的併發要兩個連線同時送才測得到（有沒有拿 advisory lock，77 直接查 `pg_locks`）。
- 場地清單位置要確認篩選（2026-12-04）：`20261204000010` 故意改壞 19 處（篩選全列、篩選相反、不收 location、錯誤訊息沒寫 location、首頁照樣數已合併、首頁數全部場地、總數不看篩選、清單列出已合併／示意／已刪除、首頁數示意、排序反過來、清單不是 SECURITY DEFINER、首頁沒固定 search_path、首頁變成 volatile、anon 能執行、篩選值不分大小寫、函式說明沒寫篩選、不檢查管理員），19／19 被 76（與 89）抓到
- 改行政區（2026-12-04）：`20261204000011` 故意改壞 50 處（讀寫兩支不檢查管理員；範圍改 1 或 3 公里、粗框太小；自動判定 500 公尺改 100 或 2000、只看在區裡、在區裡的不優先、距離排序反過來；區名少了縣市；讀：已刪除或已合併也找得到、缺 id 不先擋、距離不四捨五入、在區裡的距離不寫 0、候選依代碼排、只取 3 個、kind 寫反、範圍寫死、縣市名／covers／判定方式少給、變成 volatile；寫：缺 id 不先擋、版本號 0 也收、代碼格式少了開頭或結尾錨點、只看是不是數字、不查有沒有這個區、已刪除或已合併也找得到、不比版本號、不是人工指定也能改回自動、一樣的區也照寫、位置要確認的訊息不看旗標、不檢查 2 公里、距離訊息寫公尺、人工指定不清位置要確認、改回自動也寫成人工指定、人工指定寫成 auto、同區同名不轉 PT409、同區同名說成原本的區、回傳的原本判定方式／原本的區／版本號寫錯；不是 SECURITY DEFINER、anon 可以執行、輔助函式給 authenticated），49／50 被 75（與 46）抓到；沒抓到的一處把代碼格式的 `[0-9]` 換成 `\d`，在這個資料庫的字元設定下 `\d` 一樣不收全形數字（實測 `'６６０００２７０' ~ '^\d{8}$'` 是 false），行為相同，是等價突變。
- 一次發佈草稿（2026-12-05）：`20261205000001` 故意改壞 31 處（不檢查管理員；null、空陣列不擋；上限 51；uuid 格式放寬；版本號不看型別、收 0、不限位數；不擋重複、重複分大小寫；接住所有錯誤、不接 PT404、不接 PT409；不重試、重試看錯集合、只重試一輪；照送來的順序處理；結果依 id 排序；成功與失敗數對調；成功結果少欄位、失敗結果少錯誤碼、失敗訊息寫死；不是 SECURITY DEFINER、沒固定 search_path、anon 能執行；改成草稿；不比版本號；清單少版本號、版本號＋1、版本號變文字、說明沒寫版本號），31／31 被 74、89 抓到。另有幾處刻意沒列的等價改法（拿掉「元素是物件」或「id 是字串」其中一個檢查：後面的 uuid 格式檢查一樣擋得住；不接 PT400：前面的格式檢查已經保證 id 與版本號不會讓那支函式丟 PT400；重試時不限「上層剛發佈」：結果一樣只是多試幾次）。列鎖的順序要兩個連線同時送才測得到真的卡住，這裡用稽核紀錄的順序證明處理順序固定。
- seed 03 的旗標防呆不在 mutation 範圍，由 `test-local.sh` 的「沒有旗標必須失敗」檢查守住。

---

## 10. Migration 規範

- [ ] **只增不改**：已合併進主線的 migration 禁止修改；要改 schema 就新增一支。
- [ ] 檔名：`supabase/migrations/YYYYMMDDHHMMSS_英文描述.sql`（例 `20261215090000_admin_confirm_fact.sql`），依檔名順序套用。
- [ ] 開頭註解用繁中寫：做什麼、為什麼、影響哪些 RPC／視圖。
- [ ] 新表**同一支 migration 內**：`alter table … enable row level security` → 建 policy → `revoke all … from anon, authenticated` → 逐一 `grant`（`012_grants` 只對當時已存在的物件生效，Supabase 會把新物件預設 ALL 給 anon／authenticated；忘了收回時 `npm run db:test` 最後的權限檢查會失敗，視圖、函式、序列也一樣）。
- [ ] 有內部欄位（建立者、審核者、內部備註、上傳者…）的表一律用**欄位層級** `grant select (欄位…)`，不給整表 SELECT；在既有表新增欄位時，該欄位預設讀不到，要公開必須明確 `grant select (新欄位)`，並更新 `tests/42_column_privacy.sql`（§7.1）。
- [ ] 公開 RPC 的輸入要有上限（字串長度、陣列 ≤ 50、代碼格式、limit／offset 夾住）；用戶端錯誤用 `22023` 或 `PTxyz`，**不要用 `P0002`、`55000`**（PostgREST 會變 500，§5.7）。
- [ ] 計數型的限流先取 `pg_advisory_xact_lock` 再計數（否則併發可以一起超過上限）。
- [ ] 內部表／函式放 `private`，並 `revoke all … from public, anon, authenticated`（測試 15 會逐一檢查）。
- [ ] 新函式：`SECURITY DEFINER` 一定 `set search_path = ''`＋完整限定名稱；管理類 `revoke execute … from public, anon`，再 `grant … to authenticated, service_role`；刻意公開的才 `grant … to anon`。
- [ ] 新視圖：`with (security_invoker = true)`；不得把 private 欄位（邊界、角色、稽核）透出。
- [ ] 可編輯事實表：加共同欄位、`t90_bump_version`、`t99_audit`（有空間欄位要把欄位名傳給 `tg_audit` 只存 md5）、來源三件組；網址欄位 CHECK `^https://` 且 ≤ 2,048 字。
- [ ] 新增含使用者 uuid 的欄位時，同步更新 `delete_my_account()`（清除或匿名化）與 `tests/80_account.sql`。
- [ ] 「今天」用 `taipei_today()`；金額 integer；座標 4326；日期區間 daterange。
- [ ] 同 PR：在 `supabase/tests/` 加測試（成功＋拒絕案例）、更新本文件、必要時更新 seed 02 與前端對應常數。
- [ ] 正式環境套用：`supabase db push --dry-run` → `supabase db push`（[supabase/README.md §2](../supabase/README.md)）；發版前 Security Advisor 三項為 0。

---

## 11. 規劃中（不在 P1 migration）

本節定**表名與外鍵**，讓日後直接對上（[ADR-0005](./adr/0005-data-model-core.md) §8）。欄位為草案，建表時依當時規則再確認，並各自寫 migration＋RLS＋測試。

### 11.1 向前相容做法：可為 null 的外鍵＋`num_nonnulls`

不用「`entity_type` 文字＋`entity_id`」多型關聯（建不了外鍵、刪除留孤兒、RLS 難寫）。

| 表 | P1 現況 | 之後（新 migration） |
|---|---|---|
| `favorites` | `venue_id`；`check (num_nonnulls(venue_id) = 1)` | P2 加 `vendor_id`、P3 加 `event_series_id`；CHECK 改 `num_nonnulls(venue_id, vendor_id, event_series_id) = 1`；各自 partial unique `(user_id, X) where X is not null` |
| `photos` | `venue_id`；同上 | 加 `vendor_id`（P2）、`occurrence_id`（P3） |
| `stall_fee_plans` | `venue_id not null` | P3 加 `recruitment_id`（活動招商的攤位費共用同一模組）；`venue_id` 改可為 null；CHECK `num_nonnulls(venue_id, recruitment_id) = 1`；EXCLUDE 另加一條以 `recruitment_id` 為鍵 |
| `recruitments` | `venue_id not null` | P3 加 `occurrence_id`；同樣改成二擇一 |

```sql
-- 形式示意（P3 時的新 migration；不是現在要跑的 SQL）
alter table public.favorites add column event_series_id uuid references public.event_series (id) on delete cascade;
alter table public.favorites drop constraint favorites_one_target_chk;
alter table public.favorites add constraint favorites_one_target_chk
  check (num_nonnulls(venue_id, event_series_id) = 1);
create unique index favorites_user_series_uidx on public.favorites (user_id, event_series_id)
  where event_series_id is not null;
-- RLS policy 的 exists(...) 也要改成依目標分支檢查
```

加「可為 null、無預設值」的欄位在 Postgres 不重寫既有資料列；換 CHECK 只驗證一次現有資料。

### 11.2 P1 待補的管理 RPC 與 P1b 設定（建議名稱；表中四支 RPC 都已於 2026-12-03 實作，P1b 收件軟上限**尚未實作**）

> 2026-12-03 另外實作了不在原清單的 `admin_list_venues`（場地清單：每個場地三項缺什麼）、`admin_add_session`（新增營業時段）、`admin_add_fee_plan`（新增攤位費：只新增，同名同品項的現行方案回 `PT409`）與 `admin_add_recruitment`／`admin_update_recruitment`（新增招商、原地更新一筆招商：帶版本號樂觀鎖，改之前的內容留在稽核紀錄；內容不改直接送出＝招商的「仍正確」），定義見 §5.4。下表的 `admin_confirm_fact` 也已實作（多了 `p_version`；可信度依確認方式），定義見 §5.4。`admin_replace_fee_plan`（改價／更正）也已實作（多了 `p_version`、`p_mode`；來源依確認方式自動建立），定義見 §5.4。`admin_stale_facts`（待更新清單）也已實作，定義見 §5.4：場地清單是「以場地為單位」，待更新清單是「以事實為單位、依確認時間排序」，兩者用途不同。`admin_replace_session`（修改／結束營業時段：從某天起改、更正、結束）也已實作，定義見 §5.4。`admin_update_venue`（修改基本資料：七個欄位整份換掉、來源依確認方式）與 `admin_set_venue_status`（草稿 ↔ 已發佈）也已實作，定義見 §5.4。`admin_fix_venue_typo`（只改錯字：只改名稱、地址、管理單位，來源與確認時間不動）也已實作，定義見 §5.4。`admin_set_venue_operating_status`（暫停營業／已歇業／恢復營業：確認方式必選）與 `admin_delete_venue`（刪除建錯的場地：軟刪除＋原因）也已實作，定義見 §5.4。`admin_update_venue_location`（改位置：查證後修改／只修正標記）與 `admin_accept_venue_location`（位置沒錯：清掉位置要確認）也已實作，定義見 §5.4。`admin_update_venue_about`（別名與簡介：整份換掉，來源與確認時間不動）也已實作，定義見 §5.4。

[APP_SPEC §4.10](./APP_SPEC.md) 的「仍正確」「編輯攤費」「管理首頁」「待更新清單」需要以下 RPC（名稱以此為準；每支要成功＋拒絕 SQL 測試）：

| RPC（建議） | 用途 | 重點 |
|---|---|---|
| `admin_dashboard_stats(p_county_code text default '66000') → jsonb` | 管理首頁 | **已實作**（2026-12-03），定義見 §5.4 |
| `admin_stale_facts(p_fact_type text default null, p_county_code text default '66000', p_limit int default 50, p_offset int default 0)` → table(fact_type, fact_id, venue_id, venue_short_id, venue_name, verified_at, freshness) | 待更新清單 | **已實作**（2026-12-03，參數順序不變、`p_limit` 預設改 30（與場地清單相同）；回傳改成 jsonb，多了四類數量、各類的線、行政區與細節；不是「aging 以上」，改成「超過該類的線」：時段、攤費與場地清單同為 30 天，已截止的招商只看最近一筆；首頁待更新數改成數同一份），定義見 §5.4。原本的建議：aging 以上，依 `verified_at` 由舊到新（null 最前） |
| `admin_confirm_fact(p_fact_type text, p_fact_id uuid, p_method text, p_evidence_url text default null) → jsonb` | 仍正確 | **已實作**（2026-12-03，多了 `p_version`；可信度依確認方式改，不是「待確認」），定義見 §5.4。原本的建議：`p_method` ∈ phone／onsite／official_notice → 自動建 data_sources（phone_call／field_visit／organizer_notice）；**只改 `verified_at` 與 `source_id`**（是否同時調整 verification_level：待確認） |
| `admin_replace_fee_plan(p_plan_id uuid, p_effective_from date, p_plan jsonb, p_components jsonb, p_source_id uuid) → jsonb` | 編輯攤費 | **已實作**（2026-12-03，參數改成 `p_plan_id, p_version, p_mode, p_effective_from, p_plan, p_method, p_evidence_url`：多了版本號與「更正」，費用項目放在 `p_plan.components`、來源依確認方式自動建立），定義見 §5.4。原本的建議：單一交易：舊方案上界設為生效日 → 新增方案＋組成；EXCLUDE 保證不重疊 |

- 草稿 ↔ 已發佈用 `admin_set_venue_status`（App「發佈這個場地」「改回草稿」）；「下架」（暫停營業、已歇業、恢復營業）用 `admin_set_venue_operating_status`、誤建用 `admin_delete_venue`（2026-12-03 已實作，20261203000012；原本規劃用 `admin_upsert_venue`，改成專用 RPC：版本號必填、錯誤訊息說得出下一步、送不進不相關的欄位）；「拖曳 pin」原本規劃用 `admin_set_venue_location`，App 改用專用的 `admin_update_venue_location`（2026-12-03 已實作，20261203000013：版本號必填、分查證後修改與只修正標記、已刪除與合併的不改；`admin_set_venue_location` 留給 Dashboard），界外被歸到最近的區、位置沒錯時用 `admin_accept_venue_location`；建錯的營業時段、攤位費方案、招商用 `admin_delete_fact`（2026-12-04 已實作，20261204000008：軟刪除＋原因、版本號必填、不建來源）；休市用 `admin_add_closure`／`admin_delete_closure`（2026-12-04 已實作，20261204000009：新增要確認方式並建來源、不能和還沒結束的休市重疊；取消＝刪除那一列，已結束的留著當紀錄）。
- P1b 收件軟上限（APP_SPEC §4.8.2 待審 > 50 暫停）：`app_settings` 新增 key **`submission_intake`** = `{"soft_pause_pending":50,"paused":false}`，並提供 `submission_intake_open() → boolean`（SECURITY DEFINER，登入者可呼叫，App 據此顯示「回報量較多，暫停收件」；trigger 同步檢查）。

### 11.3 P1b 帳號義務表（隨 Sign in with Apple 同時上線）

| 表 | 用途 | 欄位草案 | RLS 草案 |
|---|---|---|---|
| `user_blocks` | 封鎖使用者（App Store 1.2） | `blocker_id`、`blocked_id`（皆 FK auth.users cascade）、`created_at`；PK `(blocker_id, blocked_id)`；CHECK 不可封鎖自己 | 只能讀寫自己是 blocker 的列 |
| `terms_acceptances` | 記錄同意的條款版本（EULA、隱私權、社群守則） | `user_id`、`terms_kind` ∈ eula／privacy／community、`version text`、`accepted_at`；PK `(user_id, terms_kind, version)` | 自己新增、讀；不可改刪 |

> 任務清單把這兩張表放在 P4；但 [ROADMAP](./ROADMAP.md) P1b 與 [APP_SPEC §7.2](./APP_SPEC.md) 要求開帳號時同時上線，**以 P1b 為準**。

### 11.4 P2 攤商名錄、攤位圖（上線前律師確認個資法、肖像權）

| 表 | 用途 | 欄位草案與約束 | 公開規則 |
|---|---|---|---|
| `vendors` | 攤商（品牌／商號） | `short_id`、`display_name`、`consent_status` ∈ `public_info_unclaimed`（未認領，只顯示商號層級）／`claimed`（已認領同意）／`opted_out`（要求不公開）、`claimed_by`（auth.users）、主要類別、來源三件組、共同欄位 | `opted_out` 永不公開；未認領只回商號層級欄位（以視圖控制） |
| `vendor_contacts` | 攤商聯絡方式 | `vendor_id`、`kind` ∈ phone／line／instagram／facebook／website／email、`value`、`is_public`、`consent_at`、`consent_version` | **只有已認領＋同意（consent_at 有值）＋is_public 才公開**；自然人電話／LINE 未同意一律不存 |
| `vendor_claims` | 認領申請 | `vendor_id`、`claimant_id`、證明（連結或說明）、`status` ∈ pending／approved／rejected、`reviewed_by`／`reviewed_at` | 申請人讀自己的；審核員處理 |
| `venue_maps` | 場地內部平面圖（只和簽約管理單位做） | `venue_id`、`version`、圖檔路徑、`width_m`／`height_m`、`georef jsonb`（控制點，平面公尺 ↔ WGS84）、`valid_during`、`source_id`（合作授權） | 場地公開＋圖已發佈 |
| `stall_slots` | 攤位格 | `venue_map_id`、`slot_code`（unique per map）、**`shape geometry(Polygon, 0)`（SRID 0＝本地公尺座標，不存 GPS）**、尺寸、是否有電 | 同上 |
| `vendor_appearances` | 出攤規則（跑攤） | `vendor_id`、`venue_id`、`stall_slot_id`（可 null）、`recurrence`（**與 venue_sessions 同格式**，同一個 `is_valid_recurrence` 檢查）、`valid_during`、來源三件組 | 只公開已認領且同意的攤商（避免追蹤自然人行蹤） |
| `vendor_products` | 商品（**攤商自填**） | `vendor_id`、`name`、`price_min`／`price_max`（integer，可 null）、`valid_during`（價格歷史） | 已認領攤商；[APP_SPEC §8](./APP_SPEC.md) 規定平台不主動收集商品價格 |
| `takedown_requests` | 著作權／肖像／個資下架 | 放 **private**：目標（`vendor_id`／`photo_id`／`venue_id` 二擇一，`num_nonnulls = 1`）、通知人聯絡方式、`reason`、`received_at`、`hidden_at`（內部目標 72 小時內隱藏）、`status`、處理紀錄 | 只經 admin RPC；可提供匿名送件 RPC |
| `data_subject_requests` | 當事人請求（個資法第 13 條） | 放 **private**：`request_type` ∈ access／copy／correction／stop_processing／deletion、聯絡方式、`identity_verified_at`、`received_at`、`due_at`（查詢／閱覽／複本 15 日、其他 30 日，可延長；**期限待律師確認**）、`extended_until`、`status`、`closed_at` | 只經 admin RPC |
| `suppression_list` | 要求不收錄者的黑名單，防止重新建檔 | 放 **private**：`match_kind` ∈ vendor_name／phone／line_id、`value_hash`（正規化後雜湊，不存明文）、`reason`、`created_at` | 投稿、匯入、建檔時檢查；不對外 |

### 11.5 P3 活動與宮廟（依第 6 份審查補充）

```mermaid
erDiagram
  venues |o--o{ event_series : "host_venue_id 宮廟"
  event_series ||--o{ event_occurrences : series_id
  event_occurrences ||--o{ event_route_stops : occurrence_id
  venues |o--o{ event_route_stops : "venue_id 停駐點"
  event_occurrences |o--o{ recruitments : "occurrence_id 新增"
  recruitments |o--o{ stall_fee_plans : "recruitment_id 新增"
  venues ||--o{ temple_deity_celebrations : venue_id
  deity_reference_dates |o--o{ temple_deity_celebrations : deity_ref_id
  event_series |o--o{ temple_deity_celebrations : series_id
  auth_users ||--o{ reminder_subscriptions : user_id
  recruitments |o--o{ reminder_subscriptions : recruitment_id
  event_occurrences |o--o{ reminder_subscriptions : occurrence_id
```

**`event_series`**（系列＝年度身分與日期規則；**永不封存**）

| 欄位 | 說明 |
|---|---|
| `recurrence_type` | `lunar_annual` 農曆年度／`solar_annual` 國曆年度／`branch_cycle` 地支週期（例：只在特定地支年舉辦）／`every_n_years` 每 N 年（例：三年一科）／`announced_only` 僅依公告（擲筊定日、燈會城市）／`one_off` 單次 |
| `lunar_month`、`lunar_day` | lunar_annual 用（1–12、1–30） |
| `leap_policy` | 遇閏月：`regular_only` 只辦正月／`leap_only` 只辦閏月／`both` 兩者都辦 |
| `day30_policy` | 當月沒有三十日：`last_day` 取當月最後一天／`skip` 當年跳過 |
| `solar_month`、`solar_day` | solar_annual 用 |
| `cycle_years`、`cycle_anchor_year`、`cycle_branches text[]` | every_n_years 與 branch_cycle 用 |
| `coverage_level` | `curated` 本站整理（約 15 個高商機祭典）／`community` 社群回報／`reference_only` 只當參考、不產生提醒 |
| 其他 | `short_id`、`name`、`aliases`、`host_venue_id`、`organizer`、來源三件組、共同欄位；CHECK 依 recurrence_type 要求對應欄位 |

**`event_occurrences`**（場次＝每年實際日期；新鮮度以場次計）

| 欄位 | 說明 |
|---|---|
| `series_id`、`cycle_key` | unique `(series_id, cycle_key)`，例 `2027` |
| `start_date`、`end_date` | 全天日期 |
| `starts_at` | 精確時刻（例：23:00 起駕），可 null |
| `date_status` | `predicted` 預估／`announced` 已公告／`confirmed` 已確認／`postponed` 延期／`cancelled` 取消 |
| `predicted_start_date` | 保留當初預估值（比對用） |
| `route_mode` | `fixed` 固定路線／`announced_daily` 每日公告／`dynamic` 動態（只顯示起訖＋官方追蹤連結，不自建即時定位） |
| `route_geom` | `geometry(MultiLineString,4326)`，只有 fixed 才填 |
| `period` | `daterange` **generated always as** `daterange(start_date, end_date, '[]')` stored＋GiST 索引（行事曆查詢） |

- `predicted` 一律顯示「預估・待擲筊／公告」，**不得用確定口吻提醒**（[CLAUDE.md](../CLAUDE.md) §5.1）。

**`event_route_stops`**：遶境停駐點。`occurrence_id`、`seq`（unique per occurrence）、`stop_kind`（起駕／駐駕／停駕／回鑾…）、`venue_id`（宮廟，可 null）、`name`、`location geography(Point,4326)`、`district_code`（讓沿途鄉鎮頁查得到）、`planned_at`、`time_precision` ∈ exact／day／approx。

**活動招商（審查補充稱 `event_recruitments`）**：P3 模型尚未定案；**目前規劃**依 [ADR-0005](./adr/0005-data-model-core.md) §8 與審查 B3「招商統一一張表」，實作為 **`recruitments` 加 `occurrence_id`**，不另建表。補充要求的欄位對應：`opens_at` → **新增**（報名開始精確時刻）；`closes_at` → 既有 `deadline_at`；`result_announce_at`、`method`（`apply_method`）、`quota`、`status` → 既有；`fee_plan` → `stall_fee_plans.recruitment_id`。若 P3 決定拆成獨立表，須先新增 ADR。

**`reminder_subscriptions`**：提醒訂閱（P3b 伺服器推播或雲端同步用；P3a 本機通知可只存在手機）。`user_id`、`recruitment_id` 或 `occurrence_id`（二擇一，`num_nonnulls = 1`）、`anchor` ∈ `recruit_open`（報名開始）／`recruit_close`（報名截止，**預設錨點**）／`event_start`、`offset_days int[]`（預設 `{7,3,1}`）、`created_at`。只對 announced／confirmed 場次排程。

**參考資料表**

| 表 | 內容 | 規則 |
|---|---|---|
| `lunar_days` | 國曆↔農曆對照（2020–2040，約 7,700 列）：`solar_date` PK、`lunar_year`、`lunar_month`、`lunar_day`、`is_leap_month`、`month_days`（29／30）；unique `(lunar_year, lunar_month, is_leap_month, lunar_day)` | 伺服器端預先產生（2026-12-27 查到氣象署「日曆資料」有 2022–2050 年每一天的農曆，可以整份匯入，不用自己推算；[DATA_SOURCES.md「春節是哪幾天」](./DATA_SOURCES.md#春節是哪幾天2026-12-27)）；每年抽查中央氣象署曆象表；必測 2028 閏五、2031 閏三、2033 閏十一、2026 七月無三十；不用 lunar-javascript 的節日字串與中國大陸假日 |
| `tw_public_holidays` | `date` PK、`name`、`is_holiday`、`is_makeup_workday`（補班）、`source` | 來源：人事行政總處「行政機關辦公日曆表」開放資料；每年 11 月匯入下一年 |
| `deity_reference_dates` | 神明聖誕「一般習俗日期」：`deity_name`、`aliases`、`lunar_month`、`lunar_day`、`authority`（CHECK＝`'typical'`）、`note` | 同一神明可多列（例：玄天上帝三月初三與九月初九）；只做預填、**不自動提醒** |
| `temple_deity_celebrations` | 各廟實際做法：`venue_id`（宮廟）、`deity_ref_id`（可 null）、實際農曆月日、`leap_policy`、`day30_policy`、`series_id`（高商機者連到系列）、來源三件組 | 與參考日期分表，各廟可不同 |

**`get_calendar(p_from date, p_to date, p_county_code text default null) → table(...)`**（草案）：回傳區間內每日的場次（含 `date_status`）、國定假日、農曆日；**一次最多 31 天**（超過 `22023`）；只用 `taipei_today()` 判斷今天。

### 11.6 P4 社群（只評場域；上線前律師確認誹謗、妨害信用）

| 表 | 決策 |
|---|---|
| `consumer_reviews` | **不做**：不評個人攤主（[APP_SPEC §8](./APP_SPEC.md)） |
| `venue_experiences` | 攤販對場域的經驗：`user_id`、`venue_id` 或 `occurrence_id`（`num_nonnulls = 1`）、`crowd_level`（1–5）、`revenue_band`（區間 enum）、`fee_fairness`（1–5）、`comment`（選填、短文）、`is_anonymous`、`moderation_status`（**先審後發**）、`created_at`。公開只回 approved，匿名者以視圖隱藏身分 |
| `user_blocks`、`terms_acceptances` | 見 §11.3（P1b 就需要） |

### 11.7 P5 贊助 `sponsorships`（[APP_SPEC §6.7](./APP_SPEC.md)）

- 獨立表：贊助方、目標（`venue_id`／`occurrence_id` 二擇一）、`placement`（固定版位代碼）、`active_during tstzrange`、`label`（一定顯示「贊助」）。
- **自然排序與篩選結果（`find_venues` 等）永不 join 本表**；贊助不能改變驗證等級或新鮮度。

---

## 12. 已知限制與待確認

**尚未在正式 Supabase 驗證**（只跑過本機 PG16＋PostGIS 3.4＋stub）。第一次 `supabase db push` 後要確認：
- [ ] Exposed schemas 不含 `private`；`select has_schema_privilege('anon','private','usage')` 為 false。
- [ ] TOTP MFA 已啟用、JWT 帶 `aal` claim（免費方案是否預設開啟：待確認）。
- [ ] Security Advisor 對 private 表可能顯示 INFO「RLS 開啟但沒有 policy」——這是刻意的。
- [ ] `auth.users` 上呼叫 `private.handle_new_user` 的 trigger 能在 `supabase_auth_admin` 下執行（未在平台測過）。
- [ ] Storage 政策呼叫的 `photo_object_is_public`、`storage_pending_upload_ok` 只在本機 storage stub 測過，要在真的 Supabase Storage 上傳／列出一次確認。
- [ ] `t10_actor` trigger 以 `current_user` ∈ anon／authenticated 判斷是 API 請求（依賴 PostgREST 的 `SET ROLE`，Supabase 標準行為，未在平台測過）。
- [ ] `select has_table_privilege('anon','public.venues','select')` 為 false（欄位層級授權）。
- [ ] PG15／17 相容性（未測）。

**功能與營運限制**

| # | 限制 | 影響／對策 |
|---|---|---|
| 1 | App 還沒有 TOTP 註冊畫面前，工作人員無法透過 API 達到 aal2，管理 RPC、審核與直接寫入都會被擋 | 暫時在 SQL Editor 同一交易內設 `aal2` claims，或暫時把 `admin_require_mfa` 設 false（不建議正式環境），見 [supabase/README.md §4](../supabase/README.md) |
| 2 | 臺灣範圍檢查用簡化邊界＋1 km 緩衝 | 被簡化掉的極小島礁座標可能被誤擋（**待確認**：以外島真實座標測試） |
| 3 | `county_interest` 匿名；10,000 筆／10 分鐘天花板仍是每縣市一個額度 | 換 `client_hash` 就能灌數、腳本可塞滿天花板；只當不可信的參考訊號；真正的來源限流（IP、captcha）要 API gateway／P1b Edge Function |
| 4 | `find_venues` 有費用上限時逐一估算（3,000 筆約 0.65–0.80 s，§5.2） | 全國擴充前改預先計算；在那之前不放寬 limit／offset／半徑 |
| 5 | 招商實際狀態只在查詢時算；`recruitments.status` 不改寫；投稿 `superseded` 不會自動設定 | 管理員定期整理 |
| 6 | 內部欄位（`created_by`、`deleted_reason`、`data_sources.note`、`reviewer_id`、`handled_by`）**admin 經 API 也讀不到** | 追查用 `admin_audit_log()` 或 SQL Editor；P1b 管理畫面若要顯示，需新增 SECURITY DEFINER RPC |
| 7 | 匯入重複候選只能改成 update 或 skip，無法「強制新增」150 m 內同名場地 | 需要時用 `admin_upsert_venue` 單筆新增 |
| 8 | `venue_closures` 沒有 version 與軟刪除 | 有稽核；App「取消這段休市」（`admin_delete_closure`）直接刪除那一列，稽核留下整列舊內容；內容建立後不改（沒有修改的 RPC，要改＝取消再新增），同一個 id 永遠是同一段內容，所以不需要版本號 |
| 9 | `data_sources.url`／`archive_url` 仍允許 `http://`（其他網址欄只收 https） | 刻意保留舊官網來源；App 只把 `https://` 顯示成連結 |
| 10 | photos-public 是 public bucket，`/object/public` 網址不經 RLS | 下架時必須經 Storage API 刪除或搬走檔案（P1b Edge Function）；P4 建議改非公開 bucket＋signed URL |
| 11 | 審核員在 Storage 看不到 `photos-pending` 的檔案（只有管理員有 policy） | P1b 照片審核只由管理員做；要讓審核員看需新增 policy |
| 12 | `import_status.validated` 沒有任何 RPC 使用 | 保留；或日後加「驗證不套用」模式 |
| 13 | `v_venue_cards` 的租金是原始金額（月租／日租），沒有 `has_commission`；`find_venues` 是每營業日估算 | 卡片用兩種**刻意不同**的格式（「月租 NT$6,000–9,000」vs「約 NT$690–1,035／營業日」，`src/lib/fee.ts` `cardFeeDisplay`）；租金單位無法換算時是「按檔 NT$1,500／檔」＋「無法換算每營業日」；兩種來源都沒有金額時看 `has_fee_plan` 決定寫「尚無攤位費資料」或「攤位費見詳情」；有金額、方案全部限定品項（`fee_goods_limited`）時加「只適用部分品項」；以 `v_venue_cards` 為來源的卡片不顯示「另有抽成」（[APP_SPEC §4.0](./APP_SPEC.md)） |
| 14 | `delete_my_account()` 本身就會刪 `auth.users`；Storage 實體檔 SQL 刪不掉 | P1b Edge Function 先刪 Storage 檔、撤銷 Apple token，再呼叫 RPC，之後**不再** `auth.admin.deleteUser`（§6.12、[ADR-0004](./adr/0004-auth-and-roles.md) §4） |
| 15 | admin 上傳照片時不能在 INSERT 直接設 `moderation_status`（核准是 UPDATE） | P1b 上傳流程：先新增（pending），再以 UPDATE 核准（核准的列必須在 `photos-public/<venue_id>/`） |
| 16 | 匿名使用統計的 `install_id` 可以偽造，限流只能擋「同一個 ID」與全站總量 | 北極星只當趨勢參考；`ns_suspect` 標出單週點擊異常多的 ID；資料量斷路器（150 MB）讓最壞情況停在「統計暫停」（§6.13）。被灌滿後要等資料過期或人工刪除才恢復 |
| 17 | ~~沒有排程時，統計的彙總與清理靠 `track_events` 以 1/200 機率順手執行~~（2026-12-04 已解決） | 每天由 GitHub Actions 呼叫清理（`db-backup.yml` 的「使用統計例行清理」job）；順手維護留著當第二道保險。剩下的弱點：公開 repo 60 天沒有活動，GitHub 會停用排程（每月檢查，DEVELOPMENT §9.3） |
| 18 | 沒有租金項目的方案（抽成＋清潔費、只有管理費）仍照其他定期費用估算 | 估算可能偏低；卡片以「另有抽成」提醒。是否也改成不給估算，列在 [ADR-0010](./adr/0010-fee-estimate-rule.md)「待確認」 |
| 19 | `approve_submission` 原地更新整列：只改屬性（`note`、`size_note`…）的投稿，核准後整列的可信度變 community_reported、確認時間變現在（來源不變） | 舊租金看起來像剛確認過。所以有電／有水／限制不開放投稿（§3.9）。P1b 開放投稿前，核准流程要分「屬性」與「事實」：只改屬性時不動可信度與確認時間（或改成新增一列），做完再用新 migration 把三欄加進白名單（[ROADMAP](./ROADMAP.md) P1b 前置條件） |
| 20 | ~~CSV 匯入不取場地的 advisory lock，方案名稱也不去空白~~（20261204000002 已解決） | 時段、攤位費的匯入改走 App 表單同一套：取同一把場地鎖、方案名稱去頭尾空白（含全形）後才比對與寫入（§6.7）。在這之前匯入、名稱帶空白的舊方案（例：「固定攤　」）還在資料庫裡；新增或匯入同名方案時會被當成重複，不會再多一筆 |
| 21 | 匯入的「150 公尺內同名」檢查也會比到已合併的場地（舊行為，同區同名的檢查不會） | 目前沒有合併場地的功能（只能用 SQL 改），所以碰不到；碰到時 App「看現有的場地」會打開已合併的場地（管理頁顯示找不到）。做合併功能時改成指到合併後的場地 |
| 22 | 匯入的場地文字欄位（名稱、地址、管理或主辦單位、別名）伺服器不擋換行與其他控制字元（`private.import_clean_venue` 只檢查型別、長度與網址；`admin_start_import` 的檔名、資料名稱、發布單位有擋） | App 的匯入畫面會擋（`src/lib/importVenueCsv.ts`：有換行的列不上傳），只有直接呼叫 RPC（Dashboard、SQL）才進得去。要在伺服器擋，新增 migration 讓 `import_clean_venue` 檢查 `[[:cntrl:]]`、U+2028／U+2029，並補 SQL 測試 |

**待確認（外部事實）**：Supabase Dashboard 選單路徑（MFA 設定、Exposed schemas、使用者 MFA factor）、免費方案是否預設開 TOTP、閒置暫停的確切天數與計算方式、SQL Editor 單次可執行大小；個資法當事人請求期限細節（律師）；免費方案能否使用 pg_cron；~~Supabase API gateway 保留請求 IP 的天數~~（2026-12-04 查證：免費方案 1 天，見 [ADR-0008](./adr/0008-analytics.md)「待確認」）；匿名統計預設開啟是否需要事前同意（律師，[ADR-0008](./adr/0008-analytics.md)「待確認」）。
