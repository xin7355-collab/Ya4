# ADR-0005：核心資料模型（時間＋地理＋來源）

- 狀態：已採用
- 日期：2026-11-30
- 相關：[ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md) B1–B4、[DATABASE.md](../DATABASE.md)（完整欄位與 P2–P4 預留）、[ADR-0002](./0002-backend-supabase.md)、[ADR-0004](./0004-auth-and-roles.md)

## 背景

原企劃的資料表在 P2 前就得整個重做：
- 「早市／黃昏市場／夜市」被當成場地類型，但**同一個公有市場早上是早市、傍晚是黃昏市場**。
- 營業時間、活動日期都是「一個欄位存一個日期」，表達不了每週固定、每天但週一公休、農曆初一十五、擲筊定日、跨午夜營業、例外休市。
- 攤位費是一個金額欄：日租、月租、抽成、押金、按盞電費、範圍價都塞不下；直接 UPDATE 會丟掉漲價歷史。
- 可信度把「驗證程度」和「時效」混成一欄，「過期」要靠排程一直改寫。
- 行政區用中文名當鍵；升格改名（2014 桃園縣→桃園市）會讓外鍵斷鏈。
- 投稿沒有 patch 與版本，核准時會覆蓋別人的修改；稽核存整列 JSON 會吃光免費 500 MB。

## 決策

### 1. 行政區：官方代碼當主鍵

- `counties.code`＝內政部 5 碼（例 `66000` 臺中市）、`districts.code`＝8 碼。由地圖產生器產生 seed，**不手打**。測試斷言：22 縣市、368 鄉鎮市區、臺中 29 區。
- 官方名稱用「臺」；`aliases` 存俗稱；搜尋用 `normalize_zh()`（前端 `normalizeZh` 規則一致），台／臺互通。
- 邊界幾何**不放公開表**：放 `private.admin_area_boundaries`（不經 API 暴露）。公開表只留代碼、名稱、中心點等輕量欄位。
- 「離島」只是 UI 分組（`districts.is_outlying`：澎湖、金門、連江全部＋琉球、綠島、蘭嶼），不是行政層級。

### 2. 場地與營業時段分開

| 表 | 存什麼 |
|---|---|
| `venues` | 地點本體：名稱、`venue_kind`、`legal_basis`、`district_code`、位置（WGS84）、管理單位、狀態、來源與驗證 |
| `venue_sessions` | 每筆＝一個時段：`session_type`（早市、黃昏市場、夜市、假日市集、廟會、日間市場、其他）、`recurrence` 規則 JSON、開收時間、`closes_next_day`（跨午夜）、有效期間 |
| `venue_closures` | 例外休市（春節、颱風、整修） |

- `recurrence` 只允許四種格式（DB 函式驗證）：每週星期、每天但排除某些星期、農曆每月某些日、不固定（附說明）。
- **區域頁分類磚與「找攤位」的時段篩選查 `venue_sessions.session_type`，不查 `venue_kind`**。
- 場地**不存** `county_code`：縣市由區推得，避免不一致。區由 trigger 依座標自動判定（`ST_Covers`；找不到則取 500 公尺內最近區並標 `needs_review`；人工指定 `district_source = 'manual'` 不被覆蓋）。
- `legal_basis`（公有市場、攤販集中區、合法夜市、私人場地、活動許可、未查證）預設 `unknown`；公開查詢預設排除 `unknown`。

### 3. 攤位費＝方案＋組成

- `stall_fee_plans`：一個方案（位置等級、商品範圍、攤位尺寸、**有效期間 `daterange`**、來源、驗證）。同場地、同標籤、同等級、同商品範圍的期間**不得重疊**（`EXCLUDE USING gist`，需 btree_gist）。
- `stall_fee_components`：組成項目（租金、管理、清潔、電、水、會費、報名、抽籤、押金、抽成），**金額區間或百分比擇一**、計費單位（每營業日、每月、每檔、每度、每盞、一次…）、是否可退。
- 金額一律**整數新台幣**。**改價＝關閉舊期間＋新增一列**，保留歷史。
- 視圖換算每營業日估算（月租 ÷ 由營業時段推得的每月營業日），**附換算假設**；押金、抽成另列不計入；無法推算時為 null（租金本身無法換算的情況見 [ADR-0010](./0010-fee-estimate-rule.md)）。

### 4. 驗證等級存欄位，新鮮度由視圖算

- 每筆易變事實（場地本體、時段、攤位費、招商）各自帶 `source_id`、`verification_level`、`verified_at`。
- `verification_level`：`official_confirmed`（主辦／管理單位確認）、`staff_verified`（本站實地／電話確認）、`community_reported`（使用者回報）、`unverified`（待驗證）。
- **時效不存欄位**：`freshness_policies` 設門檻，視圖即時計算 fresh／aging／stale／historical。

| 事實類型 | 開始老化 | 提醒確認 | 視為歷史 |
|---|---|---|---|
| 場地本體 | 365 天 | 730 天 | 1,095 天 |
| 營業時段 | 90 天 | 180 天 | 365 天 |
| 攤位費 | 30 天 | 90 天 | 180 天 |
| 招商 | 14 天 | 30 天 | 90 天 |

- 「今天」一律用 `public.taipei_today()`，不用 `current_date`（伺服器是 UTC）。
- 前端四種標籤（官方確認／近期確認／待驗證／資料可能過時）的對應見 [DESIGN.md](../DESIGN.md) §2.4。
- `data_sources` 記錄來源類型、授權（`ogdl_tw_v1` 等）、`may_redistribute`、`may_rehost_media`。種子資料只用政府開放資料、官方公告、實地／電話確認。

### 5. 投稿＝patch＋版本

- 可編輯實體都有 `version`、`deleted_at`、`deleted_reason`；唯一約束改 partial unique（`where deleted_at is null`）；用狀態（`temporarily_closed`、`permanently_closed`、`merged`）區分歇業與誤建。
- `submissions` 只存**變更欄位的 patch**＋`base_version`；可投稿欄位由白名單控制；同內容待審中去重。
- `approve_submission()`：`select ... for update` 鎖目標列 → `base_version` 不符標 `conflict` 並回傳差異 → 相符才套用、`version + 1`、寫稽核。
- 防濫用（BEFORE INSERT trigger）：強制 `submitter_id = auth.uid()`、`status = 'pending'`；patch ≤ 16 KB；`evidence_url` 只收 https；座標必須在臺灣範圍；目標必須是公開場地（不存在／草稿／已刪除回同一個錯誤，不能探測草稿）；每人**每小時 10 筆、每 24 小時 30 筆**；**每人待審最多 5 筆**（一人灌不滿全站佇列）；全站待審達 **500** 筆即拒收（資料庫硬上限、緊急煞車）。計數前先取 advisory lock（每人一把、全站一把），併發請求不能一起超過上限。上限都在 `private.app_settings.submission_limits`。營運上待審超過 50 筆即暫停開放新回報（ARCHITECTURE_REVIEW 審核負擔列）。
- 審核：任何人都不能核准／駁回自己的投稿；核准時設高可信度或 `legal_basis` 只限 admin（[ADR-0004](./0004-auth-and-roles.md)）。

### 6. 稽核只存差異

- `private.audit_log`：由 trigger 寫入，**只存變更欄位**，幾何只存 md5；只有管理員可讀。
- 角色、稽核、匯入暫存都放 `private` schema（[ADR-0004](./0004-auth-and-roles.md)）。

### 7. 其他慣例

- 主鍵 `uuid`（`gen_random_uuid()`）；對外網址用 `short_id`。行政區用官方代碼。
- 全天性欄位用 `date`／`daterange`；有明確時刻用 `timestamptz`（例：`recruitments.deadline_at`）。
- 座標一律 WGS84；匯入其他座標系統在伺服器端 `ST_Transform`。
- enum 存英文代碼，中文顯示文字放 App 端註冊表（`src/constants/kinds.ts`）。

### 8. P2／P3 前向相容

**做法：多個可為 null 的外鍵＋`num_nonnulls` 檢查**，不用「`entity_type` 文字＋`entity_id`」的多型關聯（後者建不了外鍵、刪除會留孤兒）。

| 表 | P1 | 之後擴充（新增 migration） |
|---|---|---|
| `favorites` | `venue_id`；`check (num_nonnulls(venue_id) = 1)` | 加 `vendor_id`（P2）、`event_series_id`（P3）；檢查改 `num_nonnulls(venue_id, vendor_id, event_series_id) = 1`；各自 partial unique |
| `photos` | `venue_id`；同上 | 加 `vendor_id`、`occurrence_id` |
| `recruitments` | 掛 `venue_id` | 加 `occurrence_id`（P3 活動招商；見下方「P3 招商模型」） |
| `stall_fee_plans` | 掛 `venue_id` | 加 `recruitment_id`（活動招商的攤位費共用同一模組） |

外鍵與表名現在就在 [DATABASE.md](../DATABASE.md) 定好（`vendors`、`event_series`、`event_occurrences`…），日後新增時直接對上。

**P3 招商模型（尚未定案，目前規劃）**：活動招商用 **`recruitments.occurrence_id`**（與場地招商同一張表、`num_nonnulls(venue_id, occurrence_id) = 1`），**不**另建 `event_recruitments`。理由：招商狀態、截止時刻、實際狀態計算、提醒錨點、攤位費（`stall_fee_plans.recruitment_id`）只維護一套。P3 若決定拆成獨立表，**必須先新增 ADR** 取代本段，再寫 migration。

**為什麼 `event_series`／`event_occurrences` 不在 P1 建表**（審查中有人建議先建空表，未採用）：
1. P3 模型還有未定案的規則：閏月政策、三十日政策、地支週期、遶境路線模式、資料涵蓋等級。依「已合併 migration 不得修改」規則，現在建表等於把未定案的設計鎖死，P3 仍要再改。
2. 每張建出來的表都要 RLS、policy、測試與審查；沒有資料、沒有畫面的表只有成本。
3. 之後加「可為 null 的外鍵欄位」在 Postgres 是輕量變更（不帶預設值時不重寫既有資料列）；換掉 CHECK 只需驗證一次現有資料，P1 資料量下很快。
4. P1 先把活動相關規則寫進 [DATABASE.md](../DATABASE.md)（`lunar_days`、`date_status`、錨點提醒等），確保命名一致。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| 原企劃（場地類型＝早市／夜市；單一攤位費欄位；credibility 單欄） | 簡單 | 無法表達一地多時段、收費結構、時效；P2 必重做 | 不採用 |
| 多型關聯（`entity_type`＋`entity_id`） | 一欄通吃 | 無外鍵完整性、RLS 難寫 | 不採用 |
| 每個欄位都記來源（field provenance） | 最精細 | 成本高、單人維護不了 | 不採用；改為「易變事實分表、各自帶來源」 |
| 新鮮度存欄位＋排程更新 | 查詢簡單 | 排程失效就漂移、多寫入 | 不採用 |
| P1 先建 P3 活動空表 | 外鍵一開始就在 | 鎖死未定案設計、增加 RLS／測試成本 | 不採用（見上） |
| **本決策** | 一次定對時間＋地理＋來源核心；只建 P1 需要的表 | 表較多、查詢需視圖與 RPC 包裝 | **採用** |

## 後果

**好處**：分類磚、攤位費比較、新鮮度標示都有正確資料基礎；歷史價格保留；投稿不會互相覆蓋；稽核不爆容量。

**代價**：
- 前端讀取要透過視圖／RPC（`v_venue_cards`、`find_venues` 等），不能直接查表拼湊。
- 管理員改價要走「新方案」流程，不是改一個數字。
- P2／P3 仍需新增 migration（已預先規劃命名）。

## 何時重新評估

- 開始做 P2 攤商名錄或 P3 活動前：依當時規則確認 [DATABASE.md](../DATABASE.md) 預留設計再建表。
- `recurrence` 出現四種格式表達不了的常見營業型態。
- 搜尋量或資料量超過 5 萬列、ILIKE 變慢：升級 PGroonga。
- 稽核或投稿表成長逼近容量：加保留期限與冷備份。

## 修訂紀錄

- 2026-11-30：事實更正（不改決策方向）——投稿防濫用補上每人待審 5 筆、全站 500 筆與 advisory lock、目標須公開、不能審核自己的投稿；明訂 P3 招商模型目前規劃為 `recruitments.occurrence_id`，要改須新 ADR。
- 2026-12-01：加連結（不改決策方向）。「無法推算時為 null」補上指向 [ADR-0010](./0010-fee-estimate-rule.md)：任一租金無法換算每營業日時估算也是 null。
