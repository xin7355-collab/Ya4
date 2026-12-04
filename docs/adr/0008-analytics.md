# ADR-0008：埋點與北極星指標

- 狀態：已核准、已實作，**尚未採用**（2026-11-30 創辦人同意實作；2026-12-01 程式完成，文末「驗收」5 項通過 4 項。
  第 5 項的隱私權政策 2026-12-04 有草稿、還沒定稿，App 隱私標示還沒做，兩者完成才改為「已採用」。待確認事項見文末「實作紀錄」）
- 日期：2026-11-30
- 相關：[APP_SPEC.md](../APP_SPEC.md) §2（成功指標）、§4.4（場地頁外部按鈕）、§6.4（個資）；[ROADMAP.md](../ROADMAP.md) P1「埋點與北極星」與「決策待辦 6」；[ADR-0002](./0002-backend-supabase.md)（免費方案、升級 Pro 條件）、[ADR-0004](./0004-auth-and-roles.md)（private schema、`is_admin()`、MFA）、[ADR-0006](./0006-offline-cache-and-request-control.md)（請求佇列、錯誤分類、本機儲存）；[CLAUDE.md](../../CLAUDE.md) §5、§6、§7

## 背景

- 北極星已在 APP_SPEC §2.1 定義：**每週做出「可行動點擊」的不重複攤商數**。進入 P2 的門檻（北極星 ≥ 200 且連續 4 週成長）與停損（上線 12 週沒有持續成長）都靠這個數字，所以 P1 一定要量得到，而且要量得對。
- APP_SPEC §2.3 只寫了草案（`app_open`、`outbound_click`、`find_result`、`search_result`；自有表或第三方擇一；保留 90 天），並要求**實作前先寫 ADR 決定存放處**。本 ADR 就是那份決定。
- 限制：
  - P1 一般使用者**免帳號**：只能用「匿名安裝 ID」近似「不重複攤商」。
  - Supabase **免費方案**：資料庫 500 MB、閒置會暫停（ADR-0002）。
  - **Expo Go**：只能用 Expo Go 內建的原生模組（CLAUDE.md §2）。需要 development build 的分析 SDK（例如 Firebase Analytics）不能用。
  - **隱私鐵律**：不送座標、不存搜尋字、不存個人資料（CLAUDE.md §6、APP_SPEC §6.4）。
  - **Web 試點先行**（ROADMAP 決策待辦 5）：早期使用者多數從 LINE 打開網頁版。網頁版的匿名 ID 存在 localStorage，LINE 內建瀏覽器可能清掉它。

## 決策

### 1. 指標架構：北極星＋輸入指標

採用 North Star 框架，搭配少量 AARRR 營運指標。高層只看 5～7 個數字，不做 30 個指標的儀表板。

**北極星（NS）**

```
NS(週 w) = 台灣時間週一 00:00 到下週一 00:00（不含）之間，
           至少送出一筆 outbound_click（且該場地 is_demo = false）的不重複 install_id 數
```

- 一週用 `date_trunc('week', occurred_at at time zone 'Asia/Taipei')` 計算，結果是台灣時間的週一。**不得**用 UTC 週界：台灣週一 00:00–07:59 在 UTC 還是週日。
- 示意場地的點擊不計（join `public.venues` 且 `is_demo = false`）。開發版（`__DEV__`）與示意資料模式不送事件（§6）。
- 依平台（ios／android／web）分開列，但 NS 取合計。網頁版的 ID 比較不穩定（§4），解讀時要看平台比例。

**輸入指標**（目標值都是**建議值，待創辦人確認**；負責人一律是創辦人）

| 指標 | 定義（同一個台灣週） | 來源事件 | 門檻 | 低於門檻怎麼做 |
|---|---|---|---|---|
| 週活躍安裝 | 有 `app_open` 的不重複 install_id | `app_open` | 看趨勢 | 連 3 週下滑：檢查 LINE 社群導流與資料更新頻率 |
| 場地頁 → 可行動轉換率 | 有 `outbound_click` 的安裝 ÷ 有 `venue_viewed` 的安裝 | `venue_viewed`、`outbound_click` | ≥ 25%（建議值） | 連 2 週低於門檻：檢查場地的電話、報名連結、官網欄位完整度 |
| 找攤位零結果率 | `result_count_first_page = 0` 的次數 ÷ 全部 `find_filter_applied` | `find_filter_applied` | ≤ 30%（建議值） | 看哪個篩選最常造成 0 筆，優先補那類資料 |
| 搜尋零結果率 | 總結果 = 0 的搜尋次數 ÷ 全部 `search_performed` | `search_performed` | ≤ 25%（建議值） | 補場地別名（`aliases`） |
| W4 留存 | 首次開啟後第 28–34 天仍有 `app_open` 的安裝比例（以首次開啟的週分群） | `app_open`（`first_open`） | 建議值，待確認 | 回頭看第一次使用的體驗（找攤位預設條件、空狀態） |
| 回報開啟數 | `report_opened` 次數 | `report_opened` | 看趨勢 | 突然變多：優先查最近更新的場地資料 |
| 資料新鮮度 | APP_SPEC §2.2，由 DB 視圖計算，**不靠埋點** | — | ≥ 80% | ROADMAP 既有規則 |

決策規則沿用 APP_SPEC §2.4：NS ≥ 200 且連續 4 週成長才進 P2；上線 12 週 NS 沒有持續成長就停損（建議值，待確認）。比較時看**趨勢與同期**：春節、颱風、連假會讓數字大幅波動，所以週彙總要保留 400 天（§7），才能做「去年同週」比較。

### 2. 事件目錄（schema_version = 1）

每筆事件都有共同欄位：`event`、`occurred_at`（用戶端時間，伺服器會夾住範圍，見 §5）、`install_id`、`platform`（`ios`／`android`／`web`）、`app_version`、`schema_version`。

| 事件 | 什麼時候送 | 允許的屬性 | 用在 |
|---|---|---|---|
| `app_open` | App 回到前景，或冷啟動後第一次畫面出現（同一次前景只送一次） | `first_open`（boolean：這個 ID 第一次開啟）、`id_rotated`（boolean：輪替後的第一次開啟） | 週活躍、W4 留存的分群起點 |
| `venue_viewed` | 場地詳情頁資料成功顯示（含離線快取）；同一場地 30 分鐘內只送一次 | `venue_id`、`source`：`map`／`district_list`／`find`／`search`／`favorites`／`link`／`other` | 轉換率分母 |
| `outbound_click` | 使用者按下外部動作，在呼叫 `Linking.openURL` **之前**送出（打不開也算「意圖」） | `venue_id`、`target_type`：`contact_phone`／`apply_url`／`website`／`navigate_apple`／`navigate_google`／`social`（社群專頁，2026-12-03 起場地頁有按鈕）、`surface`：`venue_detail`（場地頁，含 2026-12-04 加的底部行動列）／`venue_card`／`map_callout` | **北極星** |
| `find_filter_applied` | 找攤位**新的篩選組合**第一頁結果回來時（翻頁不送；同一組合 60 秒內不重送） | `filters`：`weekday`（1–7 或 `today`）、`radius_km`（5／15／30／50）、`max_daily_fee`（500／1000／2000）、`goods`（第一層分類代碼，最多 10 個）、`session_tiles`（最多 4 個）、`recruiting_only`、`include_unknown_legal`；`result_count_first_page`（0–20）、`has_more` | 找攤位零結果率、常用篩選 |
| `favorite_added` | 加入收藏成功（本機寫入成功後） | `venue_id` | 收藏使用率（輔助） |
| `search_performed` | 一次搜尋結束時送**一筆**：使用者點了某個結果，或離開搜尋畫面（不是每次打字都送） | `place_results`（本機縣市＋鄉鎮結果數，0–50）、`venue_results`（0–20）、`selected`：`none`／`county`／`district`／`venue`、`truncated`（是否超過 100 字被截斷） | 搜尋零結果率 |
| `report_opened` | 按下「回報更正」或進入投稿說明頁 | `venue_id`（可為 null）、`entry`：`venue_detail`／`submit_tab` | 資料問題的領先指標 |

- 與 APP_SPEC §2.3 草案的對應：`find_result` → `find_filter_applied`；`search_result` → `search_performed`；`outbound_click.type` 的 `phone`／`apply`／`website`／`navigate` → 改成更細的 `target_type`（導航分 Apple／Google，以便知道網頁與 Android 的導航習慣）。新增 `venue_viewed`、`favorite_added`、`report_opened`，以便計算轉換率與領先指標。
- 新增事件或屬性 = 改 `schema_version`、改伺服器白名單、更新本表；不得只改用戶端。

### 3. 屬性：允許與禁止

**允許**（伺服器逐鍵白名單檢查，未知的鍵整筆略過）：上表列出的列舉值、布林、0 以上的小整數、公開資料的 `venue_id`（uuid）與分類代碼。

**禁止**（用戶端型別擋一次，伺服器白名單再擋一次）：

| 禁止的東西 | 原因 |
|---|---|
| 任何座標（經緯度，即使四捨五入到 3 位）、bbox、地址、距離數值 | 行蹤資料。`radius_km` 只代表使用者選了哪個距離 chip，不含位置 |
| 搜尋字、搜尋字長度、任何自由文字 | APP_SPEC §4.6「不保存搜尋紀錄」；自由文字可能夾帶個資 |
| P1 的使用者 ID（`auth.uid()`、email、電話），包含管理員登入時 | P1 埋點只用匿名安裝 ID；RPC 不讀 JWT 身分 |
| 廣告 ID（IDFA／GAID）、IDFV、Android ID、裝置型號、OS 版本號、時區、語系 | 指紋與跨 App 追蹤風險；不需要 |
| 外部連結網址、電話號碼本身 | 用 `venue_id`＋`target_type` 就能還原；網址可能含追蹤參數 |
| IP 位址 | RPC 不寫入資料表。Supabase API gateway 的請求紀錄會短期保留 IP（平台行為，隱私權政策要揭露，保留天數待確認） |

### 4. 匿名安裝 ID

- 首次開啟時產生隨機 UUID v4（以 `expo-crypto` 的 `randomUUID()` 產生；Expo Go 內建，安裝用 `EXPO_OFFLINE=1 npx expo install expo-crypto`。實作時依 strict-api 規則，以 `node_modules/expo-crypto/build/*.d.ts` 確認函式存在）。存在本機 kv（SQLite；網頁用 localStorage），key `vendorlife.analytics.install.v1`，內容 `{ id, createdDate: 'YYYY-MM-DD'（台灣日期）}`。
  - 這是 CLAUDE.md §7「只持久化公開參考資料與收藏」的**明文例外**，APP_SPEC §2.3 已要求「存本機」。ID 不含任何個資。
- **每 90 天輪替**：滿 90 天後，在下一個**台灣時間週一 00:00** 之後的第一次開啟換新 ID（日期一律當 `'YYYY-MM-DD'` 字串運算，不用 `new Date('YYYY-MM-DD')`）。輪替對齊週界，同一支手機在同一週不會同時用兩個 ID，NS 不會因此重複計算。
  - 新 ID 的第一個 `app_open` 帶 `id_rotated: true`、`first_open: false`，不會被當成新安裝。
  - 代價：同一支手機超過 90 天就無法連起來。這是刻意的設計：留存分析只做到 W12（84 天），用不到更長的連結。
- 不連結帳號、廣告 ID、推播 token、精確位置。P1b 開放登入後**仍不**把 install_id 與 user_id 存在同一列（要改須另寫 ADR）。
- 「我的 → 本機資料」提供兩個操作：「分享匿名使用統計」開關（預設開；關閉後不送、清空待送佇列），以及「重設統計 ID」。預設開啟是否需要事前同意，待律師確認（個資法）。
- 網頁版：localStorage 不能用（私密瀏覽、被清除）時，改用只存在記憶體的 ID（每次開啟都是新的）。這會讓網頁版的不重複數**偏高**，報表一律分平台列出。

### 5. 存放：P1 用自有 Supabase 表

| 方案 | 費用 | 帳號／設定 | 資料匯出 | 隱私 | Expo Go | 結論 |
|---|---|---|---|---|---|---|
| **自有表**：`private.analytics_events`＋`SECURITY DEFINER` RPC | 0（佔 DB 空間，見 §7 估算） | 不用新帳號 | SQL 直接查、`pg_dump` 帶走 | 資料留在同一個 Supabase（東京），不多一家處理者；完全掌控欄位 | 不需任何 SDK | **P1 採用** |
| PostHog Cloud（第三方） | 免費額度（每月事件數待確認） | 新帳號、專案 key 會進 App（公開 key） | 有匯出功能（免費方案可用範圍待確認） | 預設會收 IP 並做 GeoIP（要手動關閉）；資料存美國或歐盟，隱私權政策要揭露跨境；多一份 SDK 隱私清單 | `posthog-react-native` 依賴的 expo 模組多半在 Expo Go 內，可用性待確認 | 不採用（P1）；量大或需要漏斗介面時再評估 |
| Firebase／GA4 | 免費 | Google 帳號 | BigQuery 匯出 | 會收裝置識別碼，App 隱私標示較重 | 需要 development build（`@react-native-firebase`） | 不採用（違反 Expo Go 規則） |
| 只靠 Phase 0.5 的 LINE 社群連結點擊 | 0 | — | — | — | — | 只當埋點完成前的近似值（APP_SPEC §2.3 最後一點） |

**伺服器設計**（實作時另寫 migration；以下是規格，不是可直接執行的 SQL）：

- 資料表都放 `private` schema（anon、authenticated 都沒有任何 grant）、一律 `enable row level security`、不寫 policy：
  - `private.analytics_events`：`id bigint identity`、`received_at timestamptz default now()`、`occurred_at timestamptz`、`install_id uuid`、`event text`（CHECK 在事件目錄內）、`venue_id uuid null`（**不加外鍵**，以免影響場地刪除；彙總時 join）、`props jsonb`（CHECK `jsonb_typeof = 'object'` 且 `pg_column_size(props) <= 512`）、`platform text`（CHECK 三選一）、`app_version text`（CHECK `^\d{1,3}\.\d{1,3}\.\d{1,3}$`）、`schema_version smallint`。索引：`(occurred_at)`、`(install_id, received_at)`。
  - `private.analytics_batches`：`batch_id uuid primary key`、`received_at`。用來去重：用戶端在 5xx 或網路錯誤後重送同一批時不重複寫入。保留 48 小時。
  - `private.analytics_weekly`：`(week_start date, metric text, dim text default '', value bigint)`，主鍵三欄。**不含 install_id**。
- 寫入只透過 `public.track_events(p_batch_id uuid, p_install_id uuid, p_platform text, p_app_version text, p_schema_version smallint, p_events jsonb) returns integer`（回傳實際寫入筆數）：
  - `SECURITY DEFINER`、`set search_path = ''`、所有名稱完整限定；`revoke execute ... from public`，再 `grant execute ... to anon, authenticated`（**刻意公開**，在函式註解寫明）。
  - 參數上限（CLAUDE.md §5 第 11 條）：`jsonb_array_length(p_events) ≤ 50`、`octet_length(p_events::text) ≤ 16384`、版本字串 ≤ 20 字；不符 → `PT400`（整批拒收，用戶端丟棄）。
  - 去重：`insert into private.analytics_batches ... on conflict do nothing`；已存在就回 0。
  - 限流（先取 `pg_advisory_xact_lock` 再計數）：
    - 同一 install_id 每小時 ≤ 600 筆。超過回 `PT429`。
    - 全站每分鐘 ≤ 6,000 筆，作為安全天花板，超過回 `PT429`。這個數字刻意設高：install_id 由用戶端自訂，任何人都能偽造，低門檻只會讓攻擊者把額度吃光、擋掉真實使用者（與 `county_interest` 的天花板同一個理由）。
    - 門檻放 `private.app_settings` 的 `analytics_limits`，用既有的 `private.setting_int()` 讀取。
  - 逐筆驗證：事件名、屬性鍵與型別、列舉值、`venue_id` 是 uuid。不合格的**那一筆**略過，其餘照寫，不讓一筆壞資料拖垮整批。
  - `occurred_at` 夾在 `[now() - interval '24 hours', now()]` 之間（用戶端時鐘可能錯誤，佇列只存在記憶體，不該有更舊的事件）。
  - 不讀 `auth.uid()`、不讀請求標頭、不寫 IP。
- 讀取只給管理員：`public.admin_analytics_weekly(p_weeks int default 12)`、`public.admin_analytics_export(p_kind text, p_from date, p_to date)`。兩者都是 `SECURITY DEFINER`，第一行檢查 `public.is_admin()`（已含 MFA aal2 條件），不符回 `PT403`。`p_weeks ≤ 104`、日期區間 ≤ 120 天。
  - 匯出時把 install_id 換成「每次匯出各自隨機 salt 的 `md5(install_id || salt)` 前 16 碼」，不同次匯出的檔案無法互相對應同一支手機。
- 計算與彙總用 `private` schema 的視圖（`with (security_invoker = true)`），只給上述函式與排程使用：`private.v_analytics_weekly_ns`、`private.v_analytics_weekly_funnel`、`private.v_analytics_weekly_zero_results`。

> 為什麼不照 APP_SPEC §2.3 寫的「anon 只能 INSERT」：直接開表給 anon INSERT，就無法逐鍵驗證 jsonb、無法批次去重，而且資料表必須放在 public schema。RPC 可以把整套驗證與限流放在一個地方測試。

### 6. 用戶端：批次送出

```mermaid
flowchart LR
  UI["畫面 track(event)"] --> V["型別＋白名單（純函式）"]
  V --> M["記憶體佇列（上限 200）"]
  M -->|"每 30 秒／滿 50 筆／App 進背景"| F["flush（同時只有 1 個）"]
  F --> Q["requestQueue（全域併發 2）"]
  Q --> R["RPC track_events"]
```

- 位置：純函式放 `src/lib/analyticsEvents.ts`（事件型別、白名單、佇列演算法，jest 測試）；有副作用的部分放 `src/services/analytics/`（install ID、計時器、AppState、呼叫 RPC）。畫面只呼叫 `track()`。
- **佇列只在記憶體**，不寫 SQLite（CLAUDE.md §7：只持久化公開參考資料與收藏）。App 被系統殺掉時最多遺失約 30 秒的事件，可以接受。
- 上限 200 筆。超過時先丟最舊的「非 `outbound_click`」事件；如果全部都是 `outbound_click`，才丟最舊的一筆（北極星事件最後才丟）。
- flush 條件：每 30 秒、累積 50 筆、AppState 轉為 `background`（盡力送出）。一次最多 50 筆，同時只有一個 flush 在進行。
- 不搶畫面的請求：只有在 `requestQueue.pending === 0` 時才送出；否則延到下一輪。請求仍經過 `requestQueue.run()`（CLAUDE.md §7：所有 Supabase 呼叫都經過它）。
- 回應處理（分類用 `src/lib/apiError.ts`）：
  - 成功：丟掉這一批。
  - `network`／`server`：整批放回佇列最前面（仍受 200 筆上限限制），下一輪再送，間隔加倍，上限 5 分鐘。重送時用**同一個** `batch_id`，伺服器會去重。
  - 4xx（含 `PT400`）：**丟掉這一批**，不重試。
  - `PT429`：丟掉這一批，並暫停送出 10 分鐘。
  - `aborted`：放回佇列。
- 不送事件的情況：`__DEV__`、示意資料模式（沒有設定 Supabase）、使用者關閉「分享匿名使用統計」、jest／e2e 環境。

### 7. 保留期限與彙總

| 資料 | 保留 | 理由 |
|---|---|---|
| `analytics_events`（原始事件，含 install_id） | **90 天** | 與 APP_SPEC §2.3 相同；W4（第 28–34 天）與 W12 分群都在 90 天內；原始資料表任何時候最多只有 90 天的行為紀錄，再加上 ID 每 90 天輪替，無法拼出更長的個人軌跡 |
| `analytics_batches`（去重） | 48 小時 | 只用來擋重送 |
| `analytics_weekly`（每週彙總，不含 ID） | **400 天** | 「去年同週」比較（春節、連假），再加約 5 週緩衝 |

- 清理與彙總排程：每週一 01:10（台灣）把上一週彙總寫進 `analytics_weekly`，每天清除過期列（每次最多刪 5,000 筆，避免 WAL 暴增）。優先用 Supabase Cron（pg_cron；免費方案能否使用待確認）。不能用時，改在 `track_events` 內以 1/200 的機率順手清一小批（不需要 secret 與外部排程）。
- 容量估算（2026-11-30 在本機 PG16 實測：10 萬筆、含 3 個索引，平均每筆 **約 241 bytes**）：

| 每週活躍安裝 | 每安裝每週事件數（估） | 90 天列數 | 約佔空間 |
|---|---|---|---|
| 200（P2 門檻） | 40 | 約 10.3 萬 | 約 25 MB |
| 1,000 | 40 | 約 51.4 萬 | 約 124 MB |
| 2,000 | 40 | 約 103 萬 | 約 250 MB |

  如果改成原始事件保留 400 天，1,000 WAU 時約 550 MB，已超過免費方案 500 MB，所以不採用。

### 8. 計算方式（SQL 為主，`metrics_calculator.py` 交叉驗證）

**北極星**（2026-11-30 在本機 PG16 以合成資料驗證過：台灣週日 23:30 與週一 00:30 會分到不同週、同人同週只算一次、示意場地不計）：

```sql
select date_trunc('week', e.occurred_at at time zone 'Asia/Taipei')::date as week_start,
       pg_catalog.count(distinct e.install_id) as ns
from private.analytics_events e
join public.venues v on v.id = e.venue_id and v.is_demo = false
where e.event = 'outbound_click'
group by 1
order by 1;
```

**用 `.claude/skills/product-analytics/scripts/metrics_calculator.py` 交叉驗證**（一律 `python3 -I` 執行；CSV 由 `admin_analytics_export` 產生，`user_id` 是匯出專用的雜湊）：

1. 單週北極星：匯出該台灣週的 `user_id,stage`（stage = `app_open`／`venue_viewed`／`outbound_click`），執行
   `python3 -I .claude/skills/product-analytics/scripts/metrics_calculator.py funnel week.csv --stages app_open,venue_viewed,outbound_click`。
   最後一列 `outbound_click` 的 `users` 必須等於該週 SQL 算出的 NS（script 以不重複 user 計數）；`conversion_from_previous` 就是「場地頁 → 可行動轉換率」。
2. W4 留存：匯出 `user_id,cohort_date,activity_date`（`cohort_date` = `first_open` 的台灣日期，`activity_date` = 每次 `app_open` 的台灣日期）。**先把 `activity_date` 換成 `cohort_date + 7 × floor(相差天數 ÷ 7)`**（週分桶），再執行
   `python3 -I .claude/skills/product-analytics/scripts/metrics_calculator.py retention weekly.csv --max-period 35 --format json`。
   第 28 期就是 W4（第 28–34 天）。不先分桶的話，script 只會給逐日數字（第 28、29…34 天各自一個比例），逐日比例不能相加，因為同一個人會重複計算。分群矩陣用 `cohort weekly.csv --cohort-grain week`。
   - 2026-11-30 以 4 個合成安裝驗證：分桶後第 28 期 = 0.5（正確答案）；未分桶時第 28 天 = 0、第 29 天 = 0.25、第 33 天 = 0.25。
   - script 的限制：同一 user 的每一列 `cohort_date` 必須相同（匯出時就這樣產生）；`retention` 的「期」是天，不是週。

### 9. 隱私權政策與 App Store 隱私標示

- 隱私權政策（ROADMAP P1 必做項目）加入一段：蒐集哪些使用事件、匿名安裝 ID 的用途與 90 天輪替、保留 90 天、彙總保留 400 天、存放在 Supabase 東京區、如何關閉與重設、不蒐集座標與搜尋字。文字待律師確認。
- App Store「App 隱私」標示（自有表方案）：

| 類別 | 項目 | 用途 | 用於追蹤（Tracking） | 與身分連結 |
|---|---|---|---|---|
| 識別碼（Identifiers） | 裝置 ID（Device ID）：App 自己產生的安裝 ID | 分析（Analytics） | 否 | 待確認。保守做法是先申報「是」，因為 Apple 把「透過裝置」可關聯的資料視為與使用者連結 |
| 使用資料（Usage Data） | 產品互動（Product Interaction）：開啟、點擊、篩選 | 分析（Analytics） | 否 | 同上 |

  - **不需要** App Tracking Transparency（不跨 App／跨公司追蹤、不給資料仲介、不用 IDFA）。
  - 「位置」不因埋點而申報（事件不含位置）。但找攤位查詢會把四捨五入的座標送到伺服器（ADR-0006），伺服器紀錄的保留情況會影響是否要申報「粗略位置」，上架前一併確認。
  - 若改用第三方（PostHog 等），還要加上該 SDK 蒐集的項目（例如 IP 推得的粗略位置），並檢查 SDK 的隱私清單（Privacy Manifest）。

### 10. 本 ADR 採用後要同步修改的文件

- APP_SPEC §2.3：事件名稱改成 §2 的事件目錄；「anon 只能 INSERT」改成「只透過 `track_events` RPC」；保留期限寫明「原始 90 天、週彙總 400 天」；指向本 ADR。
- CLAUDE.md §7：「只持久化公開參考資料與收藏」補一句例外：「＋匿名安裝 ID（ADR-0008）」。
- ROADMAP：「決策待辦 6」標為已決定（自有表）；P1「埋點與北極星」驗收改寫成本 ADR 文末的「驗收」。
- docs/DATABASE.md：新增 §「埋點」，列出三張表、RPC 與限流設定。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| **自有表＋RPC＋記憶體批次（本決策）** | 0 元、無新廠商、資料不出 Supabase；欄位白名單完全掌控；沿用既有限流、錯誤分類、佇列 | 要自己寫 RPC、排程、報表；佔用免費方案 DB 空間與 API 請求；沒有現成漏斗與分群介面 | **採用** |
| 第三方分析（PostHog 等） | 現成儀表板、漏斗、分群 | 新帳號與新資料處理者；跨境與 IP 處理要揭露；SDK 體積與隱私清單；免費額度與條款會變（待確認） | P1 不採用 |
| 原始事件保留 400 天 | 可以事後重新定義指標 | 1,000 WAU 時約 550 MB，超過免費方案；與資料最小化原則衝突 | 不採用；改成週彙總保留 400 天 |
| 待送佇列寫入 SQLite（離線也不遺失） | 事件幾乎不遺失 | 違反 CLAUDE.md §7；多一份本機資料要處理；遺失率本來就低 | 不採用；P1b 的投稿 outbox 另行設計（ADR-0006 已列為重新評估條件） |
| 不輪替的永久安裝 ID | 可以做長期分群 | 變成穩定的裝置識別碼，隱私風險高 | 不採用 |
| 每個事件即時送出 | 實作最簡單 | 請求量是批次的數十倍，會擠占全域併發 2 的名額 | 不採用 |

## 後果

**好處**
- P1 上線第一週就能算北極星，P2 門檻與停損有客觀依據。
- 不增加任何第三方處理者，隱私權政策與 App 隱私標示最單純。
- 規則全部在 SQL 與純函式裡，可以用 `npm run db:test` 與 jest 驗證。

**代價**
- 要新增 1 支 migration、1 個 SQL 測試檔、`src/lib/analyticsEvents.ts`（含 jest 測試）、`src/services/analytics/`，並在場地頁、找攤位、搜尋、收藏、投稿頁接上 `track()`。
- 報表要自己做：P1 用 `admin_analytics_weekly`（Supabase SQL 編輯器或 App 內管理模式顯示 5～7 個數字）；不做圖表介面。
- install_id 可以被偽造：北極星是**可被灌水的參考訊號**，要搭配異常偵測（建議值：單一 ID 單週點擊 > 200 次就排除）。
- 網頁版 ID 不穩定，網頁版的不重複數會偏高。
- 依賴 Supabase Cron（待確認）或 RPC 內順手清理。

## 驗收（實作時，全部通過才能把狀態改為「已採用」）

- [x] jest：白名單拒絕含 `lat`／`lng`／`query`／`q`／`text`／`email`／`phone`／`url` 等鍵的事件；佇列上限 200 且 `outbound_click` 最後才丟；滿 50 筆或 30 秒觸發 flush；4xx 丟棄、5xx 與網路錯誤用同一個 `batch_id` 重送；`requestQueue.pending > 0` 時不送。
  （`src/lib/__tests__/analyticsEvents.test.ts`、`src/services/analytics/__tests__/tracker.test.ts`；2026-12-01 通過）
- [x] jest：install ID 第 90 天之後的第一個台灣週一才輪替（固定時間測試，含跨年）；輪替後第一個 `app_open` 帶 `id_rotated: true`。
  （`src/lib/__tests__/analyticsInstallId.test.ts`、`tracker.test.ts`；2026-12-01 通過）
- [x] SQL 測試：anon 對 `private.analytics_*` 的 SELECT／INSERT 都被拒；`track_events` 超過 50 筆、超過 16 KB → `PT400`；同一 install_id 第 601 筆 → `PT429`；同一 `batch_id` 重送寫入 0 筆；未知事件或未知鍵只略過那一筆；`occurred_at` 被夾住；非管理員呼叫 `admin_analytics_*` → `PT403`。
  （`supabase/tests/95_analytics.sql`；另含 aal1 管理員被拒、台灣週界、W4、清理每次 ≤ 5,000 筆、資料量斷路器；2026-12-01 通過）
- [x] 北極星 SQL 與 `metrics_calculator.py funnel` 對同一週匯出結果相同。
  （`scripts/db/analytics-crosscheck.sh`：300 個合成安裝，2026-12-01 結果北極星 82＝82、轉換率 0.5467＝0.5467）
- [ ] 隱私權政策與 App 隱私標示已更新；「我的」有關閉統計與重設 ID 的操作。
  （「我的 → 本機資料」的開關與重設已完成，e2e `e2e/analytics.spec.ts` 驗證；隱私權政策 2026-12-04 有草稿，
  `public/privacy/index.html`（見文末「2026-12-04 隱私權政策草稿」），營運者名稱與聯絡 Email 待補、待律師確認；
  App Store 隱私標示要等上架前填寫）

## 何時重新評估

- 每週活躍安裝超過 1,000，或 `analytics_events` 超過 100 MB（或佔資料庫 20%）：先減量（例如 `venue_viewed` 抽樣），再考慮第三方或升級 Pro（ADR-0002 §9）。
- 需要漏斗、分群、留存的互動介面，而 SQL 報表已不夠用。
- P1b 開放登入：重新檢討 install_id 與帳號的關係（預設仍不連結）。
- 律師或 App 審查對「與身分連結」或「預設開啟」有不同意見。
- Supabase Cron 在免費方案不可用，或 RPC 內順手清理影響寫入延遲。

## 實作紀錄（2026-12-01）

實作位置：`supabase/migrations/20261201000003_analytics.sql`、`supabase/tests/95_analytics.sql`、`src/lib/analyticsEvents.ts`、
`src/lib/analyticsInstallId.ts`、`src/services/analytics/`、「我的」的 `src/components/profile/AnalyticsSettings.tsx`（2026-12-04 由 `AnalyticsSettingsCard.tsx` 改名，卡片改由 `LocalDataCard.tsx` 組合）、
`e2e/analytics.spec.ts`、`scripts/db/analytics-crosscheck.sh`。

### 照本 ADR 做、但細節要知道的地方

- **禁止的鍵＝整筆略過，不是整批拒收**：照 §3 與驗收「未知事件或未知鍵只略過那一筆」。用戶端白名單先擋（不合格的事件不進佇列，並用 console.warn 說明，不印內容），伺服器再擋一次。
- **計算視圖**：§5 的三個視圖都有，但指標只定義在一個函式 `private.analytics_compute(from, to)`，視圖與週彙總都呼叫它，避免兩份 SQL 算出不同數字。北極星與 §8 的 SQL 結果相同（SQL 測試有比對）。
- **週彙總**：`analytics_weekly` 多一列 `metric = 'aggregated'` 當「這週已彙總」的標記（值＝事件數，不含 install_id）；分群週 C 的 W4 在彙總 C＋5 週那一週時寫入（那時第 28–34 天都已結束）。另有 `ns_suspect`（單週點擊 > 200 次的 ID 數，`analytics_limits.suspect_clicks_per_week`），**仍計入北極星**，只供人判斷。
- **排程**：pg_cron 在免費方案能否使用仍待確認，所以 migration 不建排程，只做 §7 的後備：`track_events` 以 1/200 的機率執行 `private.analytics_maintenance()`（先彙總最舊一個已結束未彙總的週，最多往前 11 週；再清理，三張表合計每次 ≤ 5,000 筆；失敗只記 WARNING，不影響寫入）。確定可用 pg_cron 時，每天排 `select private.analytics_maintenance(null)` 即可（週一 01:10 台灣＝週日 17:10 UTC）。2026-12-04 起改由 GitHub Actions 每天呼叫（文末「2026-12-04 每日清理」），順手維護留著當第二道保險。
- **管理員週報** `admin_analytics_weekly`：回傳 `(week_start, metric, dim, value, is_final)`；還沒彙總的週（含本週）即時計算，`is_final = false`。
- **匯出** `admin_analytics_export`：`p_kind` 只有 `funnel`（`user_id, stage`）與 `retention`（`user_id, cohort_date, activity_date`）；日期是台灣日期、含頭尾。
- **場地頁來源 `source`**：清單在導覽前留一個記憶體內的提示（60 秒內、同一個路由 id 才算），不放進網址：分享出去的連結不會把收到的人算成「從找攤位來的」，也不改既有網址。沒有提示＝`link`。
- **網頁版的 app_open**：react-native-web 的 AppState 以分頁可見度判斷，切換瀏覽器分頁回來也算一次開啟（WAU 用不重複 ID，不受影響；`app_open` 次數會偏高）。
- **favorite_added**：等本機寫入完成、確認還在收藏裡才送（寫入失敗被還原的不算）。

### 本 ADR 沒寫、實作時加上的保護

- **資料量斷路器**：原始事件表（含索引）超過 `analytics_limits.max_table_mb`（預設 150 MB）就暫停收件（`PT429`）。理由：install_id 可以偽造，攻擊者壓著全站天花板（每分鐘 6,000 筆）每小時可寫入約 87 MB，不到 6 小時就能塞滿免費方案的 500 MB，拖垮整個資料庫。斷路器讓最壞情況停在「統計暫停」。代價：被灌滿後統計會停到資料過期或人工刪除為止。
- `analytics_batches` 多一欄 `event_count`（這批實際寫入幾筆），全站天花板用它計數；每一筆都不合格的批次也算 1 筆額度，免得有人用垃圾批次灌爆去重表（空陣列在整批檢查就回 0，不寫去重表、不計數）。
- 用戶端估算一批大小時把 jsonb 轉文字多出的空白算進去，上限抓 15 KB（伺服器 16 KB）。

### 還沒做、要追蹤的

- **隱私權政策與 App Store 隱私標示**（驗收第 5 項）：隱私權政策 2026-12-04 有草稿（文末「2026-12-04 隱私權政策草稿」）；App 隱私標示在上架前填寫。
- ~~**電話按鈕**：事件已支援 `contact_phone`，但場地頁目前沒有「撥電話」按鈕（APP_SPEC §4.4 有規格、尚未實作），所以現在不會有這種點擊。`social` 同樣保留未用。~~ → 2026-12-03 起 `social` 用在場地頁「社群專頁」；2026-12-04 起 `contact_phone` 用在場地頁「打電話」（撥號前送出，送出的內容沒有電話號碼，e2e `e2e/analytics.spec.ts` 驗證；[ADR-0014](./0014-admin-create-venue-and-dashboard.md) 補充十六）。

### 待確認（保持可見，不要刪）

- **預設開啟是否需要事前同意**（個資法）：待律師確認。目前照本 ADR 預設開啟，「我的 → 本機資料」可關閉。
- **App Store「與身分連結」**：保守做法先申報「是」，待確認。
- ~~**Supabase API gateway 保留 IP 的天數**：隱私權政策要揭露，待確認。~~ → 2026-12-04 查證：免費方案的 API 與資料庫紀錄保存 1 天
  （[Supabase 定價頁](https://supabase.com/pricing)、[Logs 文件](https://supabase.com/docs/guides/observability/logs)）；政策草稿照寫「以我們目前使用的方案保存 1 天」。升級方案時保存天數會變，政策要跟著改。
- **pg_cron 在免費方案能否使用**：待確認（官方文件沒有寫免費方案不能用，也沒有寫可以；第三方文章說可以）。2026-12-04 起不再依賴它：每天由 GitHub Actions 呼叫清理（文末「2026-12-04 每日清理」）。日後確認可用，可以改回資料庫內排程（少一個外部依賴），但不急。
- **各輸入指標的門檻**（轉換率 ≥ 25%、零結果率等）：仍是建議值，待創辦人確認。


### 2026-12-04 隱私權政策草稿（驗收第 5 項的前半）

- 頁面：`public/privacy/index.html`，`expo export` 原樣複製進網頁輸出，隨網頁預覽發佈到 `https://xin7355-collab.github.io/Ya4/privacy/`；App 從「我的 → 關於 → 隱私權政策」用系統瀏覽器開（`PRIVACY_POLICY_URL`，`src/constants/policies.ts`）。純 HTML、不載入任何外部資源、noindex。每次部署後 `pages.yml` 的 `verify` job 實際讀這個網址（`scripts/quality/check-pages-live.sh`），網址和 App 的常數不一致也會紅燈。
- 匿名使用統計照 §9 寫進第三段第 1 項與第四段：送哪些事件、不送座標與搜尋字、匿名編號 90 天換新、原始紀錄 90 天、每週彙總（不含編號）400 天、存放在 Supabase 日本東京、「我的 → 本機資料」可關閉與重設。
- 頁面上的天數不是抄的：jest `src/constants/__tests__/privacyPolicy.test.ts` 讀**最新一支定義 `private.analytics_maintenance` 的 migration** 取出 90／400，和頁面、「我的」的說明文字比對；改保留天數而沒改政策，CI 會失敗。
- 連線紀錄（政策第三段第 5 項）：Supabase 免費方案的 API 紀錄保存 1 天（上面「待確認」已查證）；GitHub Pages 會為了安全記錄造訪者 IP（[GitHub Pages 文件](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)）；App 更新檔由 Expo 的 EAS Update 提供。
- 資料庫備份（政策第四、五、八段，同日補上）：每日加密備份存放在 Cloudflare R2，每份 35 天、備份中斷時多留最近 7 份（[ADR-0012](./0012-backup-passphrase.md)）。所以超過 90 天被刪掉的統計，仍可能留在備份裡到那份備份刪除為止，政策照實寫出。
- ~~**已知落差**：「原始紀錄 90 天」靠 `track_events` 以 1/200 機率順手清理（§7 的後備）。很久沒有人用 App 時清理不會發生，超過 90 天的紀錄要等下一次有人送統計才刪。~~ → 同日解決：每天由 GitHub Actions 清理，政策改成「超過的在每天的例行清理時刪除」（下一節）。
- 還沒有：營運者名稱與聯絡 Email（ROADMAP「決策待辦」第 7 項，頁面標「待補」）、律師確認（頁首標「草稿」）、App Store 隱私標示（上架前）。

### 2026-12-04 每日清理（不靠 App 流量）

- **問題**：政策寫「原始紀錄保存 90 天」，但清理只在 `track_events` 以 1/200 機率順手執行；沒人用 App 的期間一次都不會跑，政策就不成立。pg_cron 在免費方案能否使用沒有官方確認，不能靠它。
- **做法**：[`.github/workflows/db-backup.yml`](../../.github/workflows/db-backup.yml) 加第二個 job「使用統計例行清理」，每天備份 job 之後執行 [`scripts/ops/analytics-maintenance.sh`](../../scripts/ops/analytics-maintenance.sh)：先唯讀確認清理函式存在（還沒部署＝安靜略過），再重複呼叫 `private.analytics_maintenance(null)` 到某一次什麼都沒做為止（每次彙總 1 週＋刪 ≤ 5,000 筆，最多 20 次；清不完黃燈、明天接著清）；遇到順手維護正在跑（`skipped`）就等 5 秒再試，連續 3 次就交給它。
- **為什麼放在備份 workflow**：它本來就每天跑、有資料庫連線（不用新的 Secret，只需要 `SUPABASE_DB_URL`、`SUPABASE_DB_PASSWORD`）；排在備份之後，萬一清理出錯，剛好有一份清理前的備份。**備份失敗或 R2 沒設定也照跑**（`needs: backup` ＋ `if: !cancelled()`）：刪除過期個資不能卡在備份正不正常。`rehearsal`／`restore-drill` 不清理。
- **實際保存多久**：資料庫裡最多約 90 天＋1 天（每天清一次；GitHub 的排程常會延遲，2026-12-03 那次晚了約 50 分鐘）。備份裡再多 35 天（備份中斷時多留最近 7 份），政策第四段已寫。共同弱點：公開 repo 60 天沒有活動，GitHub 會停用排程（DEVELOPMENT §9.3、ROADMAP 例行檢查每月看一次）。
- **驗證**：離線測試 78 項（假的 supabase 指令：清到沒事可做、字串格式的 jsonb、還沒部署、CLI 失敗翻成下一步並說明已完成多少、別人在清、清不完、8 種看不懂的回應、log 不出現連線字串與密碼），20 個突變全部抓到；本機 PostgreSQL 16 實跑（塞 12,000 筆 100 天前的事件、30 筆舊去重紀錄、1 筆 420 天前的週彙總）：分 3 次刪光、近期 60 筆與 48 小時內的去重紀錄保留、7 週完成彙總，第二次執行 1 次就結束。jest `privacyPolicy.test.ts` 綁住政策文字「每天的例行清理」與 workflow 的清理 job（排在備份後、不因備份失敗跳過、呼叫這支腳本）。正式資料庫：2026-12-04 手動觸發一次 `backup`，備份 job 4 分 36 秒成功、清理 job 14 秒成功，第 1 次呼叫就沒事可做（目前沒有超過保存期限的資料）；之後每天跟著備份排程跑，Actions → DB Backup 的執行摘要會寫刪了幾筆。
- **已知（原設計就有，這次沒改）**：週彙總寫入後不再重算，而 `occurred_at` 允許晚到 24 小時。所以「週日深夜發生、週一清晨清理之後才送達」的事件，不會算進上一週的彙總（原本規劃的週一 01:10 也一樣）。App 平常 30 秒內就送出、網路斷掉時只在 App 開著的期間重試（間隔最長 5 分鐘），影響很小；真的有流量後若發現週一前後的數字偏低，再改成週二才彙總（要新 migration）。
