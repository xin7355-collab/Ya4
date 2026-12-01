# 創辦人規格書 V1.0 對照（SPEC_V1_RECONCILIATION）

> 更新：2026-12-01｜對照對象：創辦人規格書 V1.0（2026-11-30）的 6 個檔案＋創辦人訊息補充的路由清單、欄位清單、工具清單、Phase 0／1 檢查表、10 階段計畫
>
> 原文 → [reference/spec-v1/](./reference/spec-v1/README.md)（只供追溯，不得依此實作）｜規格 → [APP_SPEC.md](./APP_SPEC.md)｜資料庫 → [DATABASE.md](./DATABASE.md)｜時程 → [ROADMAP.md](./ROADMAP.md)｜為什麼 → [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md)｜決策 → [adr/](./adr/README.md)
>
> **兩邊寫法不同時，以現行 `docs/` 與 `docs/adr/` 為準**（[CLAUDE.md](../CLAUDE.md) 開頭：與 `docs/` 衝突時以最新 ADR 為準）。本文件說明 V1.0 每一項落在現行設計的哪裡、哪些不採用、為什麼。

**怎麼讀**
- 創辦人：§1（現在做到哪）、§5（你的 10 階段對到我們哪一段）。
- Claude Code：§3（不採用的寫法，**不要照 V1.0 建欄位或路由**）、§4（要做的）、§6（規則）。

---

## 1. 結論先講

**V1.0 的方向和現在做的是同一個產品**：台灣地圖入口、五個分頁、市場與攤位費情報、資料要有來源和日期、Expo＋Supabase。差別集中在**資料表寫法**：V1.0 的幾個欄位設計，照做會在 P2、P3 整個重做，這部分不採用（§3）。另外有幾件 V1.0 寫到、現行文件漏掉的事（攤位費的水電與限制欄位、CSV 匯出、路由清單、Windows 開發步驟），這次採用並排進路線圖（§4）。

### 1.1 V1.0 Phase 0／1 現況（2026-12-01）

檢查表依 V1.0 檔案 `ROADMAP.md` §0、§1 與 `DESIGN.md`「地圖頁」逐項比對。創辦人訊息中的 Phase 0／1 檢查表原文沒有附在檔案裡；如果有本表沒列到的項目，請貼給 Claude Code 再對一次。

**Phase 0：專案與技術驗證**

| V1.0 項目 | 狀態 | 證據（檔案） |
|---|---|---|
| 建立 Expo 專案 | 完成 | `package.json`（expo ~58.1.0、react-native 0.88.1、react 19.3.0）、`app.json`、路由在 `src/app/` |
| 確認地圖 SDK 及授權 | 完成 | [ADR-0001](./adr/0001-map-stack.md)：全台／縣市／鄉鎮用 SVG 選區，場地點位用 react-native-maps（iOS＝Apple 地圖），Expo Go 可測、iOS 免 key |
| 確認縣市／行政區圖資來源與授權 | 完成 | `scripts/map/build-map-assets.mjs` → `assets/maps/`；出處文字 `src/constants/attribution.ts`（內政部國土測繪中心，政府資料開放授權條款第1版）。改用官方 shapefile 仍待確認（[DEVELOPMENT §8.3](./DEVELOPMENT.md#83-改用國土測繪中心官方-shapefile規劃待確認)） |
| 設定 Git、環境變數 | 完成 | `.gitignore`（`.env` 不入庫）、`.env.example`（只有兩個可公開值） |
| typecheck | 完成 | `tsconfig.json`（`strict: true`）、`npm run typecheck`、CI `.github/workflows/ci.yml` |
| lint | 完成（2026-12-01） | `eslint.config.js`（Expo 官方 `eslint-config-expo`）、`npm run lint`＝`expo lint .`（0 錯誤）、CI app job 的 ESLint 步驟、[CONSTRAINTS.md](../CONSTRAINTS.md) `eslint.errors.max`＝0（[DEVELOPMENT §3.2](./DEVELOPMENT.md#32-npm-scripts)、§7.3） |
| 建立文件及 CLAUDE.md | 完成 | `CLAUDE.md`、`docs/*.md`、`docs/adr/`（0001～0010） |

**Phase 1：UI 骨架**

| V1.0 項目 | 狀態 | 證據（檔案） |
|---|---|---|
| 五個主導覽頁 | 完成 | `src/app/(tabs)/_layout.tsx`（`Tabs` 從 `expo-router/js-tabs` 匯入）＋ index、explore、submit、favorites、profile 五個檔 |
| 色彩、字體、卡片、按鈕、Icon | 完成 | `src/constants/theme.ts`（V1.0 七個品牌色，色碼完全相同）、`src/components/common/`（AppText、Card、Button、Chip、Badge）、`src/components/common/icons.ts`（Lucide，逐一匯入） |
| 導航及頁面狀態 | 完成 | Expo Router（`src/app/_layout.tsx`）、`src/store/ui.ts` |
| 載入、錯誤、空狀態 | 完成 | `src/components/common/StateViews.tsx`、`Skeleton.tsx`、`src/lib/apiError.ts`（白話錯誤訊息） |
| 動畫（訊息第 1 階段） | 部分 | 縣市按壓縮放 `src/components/map/TaiwanMap.tsx`、skeleton、收藏彈跳 `src/components/venue/FavoriteButton.tsx` 已有；地圖淡入還沒做；卡片按壓目前只有變色＋透明度（[DESIGN §7](./DESIGN.md#7-動畫)） |

**V1.0 DESIGN「地圖頁」**

地圖分層照 [ADR-0001](./adr/0001-map-stack.md)（全台／縣市／鄉鎮是 SVG 選區，場地點位是 Apple 地圖）。標記、底部資訊卡、類別篩選做在哪幾頁，以本次實作的驗收結果為準。

| V1.0 項目 | 狀態 | 證據（檔案） |
|---|---|---|
| 搜尋欄 | 完成 | `src/app/search.tsx`（台／臺互通） |
| 縣市地圖互動或縣市選取備援 | 完成 | `TaiwanMap.tsx`＋地圖下方縣市 chip、`CountyMap.tsx` |
| GPS 定位 | 完成 | `src/services/location/`、`src/features/find/useFindLocation.ts`（只要前景權限、座標四捨五入到小數 3 位） |
| 地圖與清單切換 | 完成 | `src/components/find/ViewToggle.tsx`、`src/app/district/[code].tsx`（清單／地圖模式） |
| 地點標記 | 完成（網頁版驗收；iPhone 實機併入 iOS 實機驗收） | 首頁縣市彙總標記、縣市頁場地標記與群聚（`src/components/map/MapMarkers.tsx`、`TaiwanMap.tsx`、`CountyMap.tsx`、`src/lib/mapMarkers.ts`、`src/lib/mapProjection.ts`）；鄉鎮頁與找攤位的 Apple 地圖標記不變（`VenueMap.native.tsx`） |
| 選取地點後的底部資訊卡 | 完成（網頁版驗收） | `src/components/map/MapBottomCard.tsx`（滑入、下拉關閉、減少動態效果）、`VenueSummaryCard.tsx`、`CountySummaryCard.tsx`、`ClusterListCard.tsx`、`NearbyCard.tsx`；e2e `e2e/map-markers.spec.ts` |
| 圖層／類別篩選（地圖上） | 完成（網頁版驗收） | `src/components/map/MapCategoryChips.tsx`（首頁與縣市頁）；類別依**營業時段 `session_type`**，不依場地類型（§3.1）；找攤位清單另有 `src/components/find/FilterSheet.tsx` |

### 1.2 這次一起補的 3 個缺口

| # | 缺口 | 誰做 | 完成後 |
|---|---|---|---|
| 1 | ESLint（`npm run lint` 可跑、0 錯誤，進 CI） | 整合工程師 | 已完成並勾選 ROADMAP Phase 0（2026-12-01） |
| 2 | 地圖標記＋點選後的底部資訊卡＋類別（時段）篩選 | 整合工程師 | 網頁版驗收完成，已勾選 ROADMAP P1「地圖標記與底部資訊卡」（2026-12-01）；iPhone 實機部分併入 iOS 實機驗收 |
| 3 | 本文件＋[V1.0 原文封存](./reference/spec-v1/README.md)＋ROADMAP／APP_SPEC／DEVELOPMENT 對應更新 | 本次文件工作 | 已完成 |

---

## 2. 一致的部分（照現行文件做就等於照 V1.0 做）

| V1.0 寫法 | 現行對應 | 在哪裡 |
|---|---|---|
| 產品定位：全台擺攤資訊地圖與情報資料庫 | 同。P1 先服務「攤販找擺攤地點」，試點臺中 | [APP_SPEC §1](./APP_SPEC.md) |
| 核心流程：台灣地圖 → 縣市 → 行政區 → 地點 → 費用／營業／名錄 → 收藏／投稿 | 同（名錄 P2、投稿 P1b） | APP_SPEC §1.2、§3.3 |
| 底部導航：地圖／探索／投稿／收藏／我的 | 同五個分頁；「探索」的標籤叫**找攤位**（篩選清單是主力工具） | APP_SPEC §3.1 |
| 技術：Expo、RN、TypeScript、Expo Router、Supabase、PostgreSQL、TanStack Query、Zustand、Reanimated、Lucide | 同，已定案、不得擅自更換 | [CLAUDE.md](../CLAUDE.md) §2、[DEVELOPMENT §1](./DEVELOPMENT.md#1-技術棧與版本) |
| 地圖 SDK 先技術驗證再定案 | 已驗證並定案 | [ADR-0001](./adr/0001-map-stack.md) |
| 七個品牌色（#153E35、#D97706、#F5E6C8、#C2410C、#166534、#7C3AED、#64748B） | 色碼相同；其中幾色當文字時對比不足，另訂文字用替代色 | [DESIGN §2.1、§2.8](./DESIGN.md#2-色彩) |
| 視覺：插畫感＋現代地圖、圓角卡片、留白、避免過度動畫 | 同 | DESIGN §1、§6 |
| 動畫：頁面淡入、縣市選取、標記輕微彈出、卡片滑入、收藏動畫，可關閉 | 同精神；P1 限 5 種，只有「選取中的那一個標記」可以動，「減少動態效果」開啟時停用 | DESIGN §6.2、§7 |
| 無障礙：對比、44pt、不只靠顏色、系統字級、動畫節制 | 同，另有逐項檢查清單 | DESIGN §8、APP_SPEC §3.4 |
| 地點詳情：名稱分類地區、營業、地址導航、費用方案、尺寸、招募、來源與更新日期與可信度、收藏、回報 | 同；照片 P1 不顯示（P1b 管理員上傳），水電與限制見 §4.1 | APP_SPEC §4.4 |
| 每筆公開資訊要有來源、最後確認日期、資料狀態；價格不可無日期或來源就顯示成確定行情 | 同，而且更嚴：來源三件組（`source_id`、`verification_level`、`verified_at`）＋新鮮度即時計算＋攤費保守估算 | APP_SPEC §5、DATABASE §2、[ADR-0010](./adr/0010-fee-estimate-rule.md) |
| 主鍵 UUID；所有資料有 `created_at`／`updated_at` | 一般表同；行政區、參考資料例外（見 §3.4） | DATABASE §2 |
| `fee_plans.stall_width`／`stall_depth`、`valid_from`／`valid_to` | `stall_width_m`／`stall_depth_m`、`valid_during`（`daterange`，同方案期間不得重疊） | DATABASE §3.6 |
| `source_id`、`verification_status`、`last_verified_at` | `source_id`、`verification_level`、`verified_at`（改名；「過期」不存欄位，改由視圖算） | DATABASE §2、§6.4 |
| `vendor_categories`（兩層、`parent_id`） | `goods_categories`（兩層、`parent_code`）；P1 已用在找攤位「可擺類別」 | DATABASE §3.3 |
| 投稿進待審核，不直接改公開資料 | 同；另有差異 patch＋`base_version` 防覆蓋、欄位白名單、限流 | DATABASE §3.9、§6.6 |
| RLS 預設拒絕；管理員權限不靠前端隱藏按鈕 | 同 | [ADR-0004](./adr/0004-auth-and-roles.md)、DATABASE §7 |
| Service Role Key 不可放 App | 同 | CLAUDE.md §6 |
| 每次 Schema 變更都要 migration | 同；已合併的 migration 一律不改 | DATABASE §10 |
| Demo 資料清楚標示 | 同：`is_demo = true`＋畫面標「示意」，seed 03 禁止載入正式環境 | DATABASE §8 |
| 每項功能涵蓋載入、空、錯誤狀態 | 同 | APP_SPEC §3.4 |
| 模組化、不塞單一檔案、route 只組合畫面 | 同 | CLAUDE.md §4 |
| 索引：座標、名稱、活動日期、投稿狀態、收藏使用者 | 座標用 GIST、名稱用 trigram GIN（中文兩字詞另有處理） | DATABASE §3.4 |
| 工作流程：讀文件 → git status → 最小範圍 → lint／typecheck／test → 回報檔案、測試、未完成、下一步 | 同（lint 本次補上） | CLAUDE.md §0.3、§9 |
| 工具：Windows＋VS Code＋Claude Code＋Node LTS＋Git＋GitHub＋Expo＋Supabase＋iPhone | 同；新增 Windows 設定步驟 | [DEVELOPMENT §3.4「Windows 電腦開發（選用）」](./DEVELOPMENT.md#34-windows-電腦開發選用) |

---

## 3. 不採用的部分

格式：**V1.0 寫法** → **會出什麼事** → **現行做法（在哪裡）**。要推翻任何一項，先新增 ADR 並徵求創辦人同意。

### 3.1 場地類別 `category_id`（早市、黃昏市場、夜市…）

- **V1.0**：`venues.category_id` → `venue_categories`，代碼 `market_morning`、`market_evening`、`night_market`、`bazaar`、`tourist_spot`、`temple`、`event_site`、`other`；另有 `operating_status`。
- **會出什麼事**：同一個公有市場早上是早市、傍晚是黃昏市場。一個場地只能選一個類別，這個市場就只會出現在其中一個分類，另一邊的攤販找不到它（[ARCHITECTURE_REVIEW](./ARCHITECTURE_REVIEW.md) 一、B1）。
- **現行**：「場地是什麼」和「什麼時段營業」分開存。分類磚與地圖類別篩選查的是時段（[ADR-0005](./adr/0005-data-model-core.md) §2、DATABASE §3.4、§3.5、§4）。

| V1.0 代碼 | 現行 |
|---|---|
| `market_morning` | 時段 `venue_sessions.session_type = morning_market` |
| `market_evening` | 時段 `evening_market` |
| `night_market` | 場地 `venue_kind = night_market`＋時段 `night_market` |
| `bazaar` | 場地 `fair_ground`＋時段 `weekend_fair` |
| `tourist_spot` | 場地 `tourist_spot` |
| `temple` | 場地 `temple`（廟會時段 `temple_fair`） |
| `event_site` | 場地 `event_ground` |
| `other` | `other` |
| `operating_status` | `venues.status`：草稿／已發佈／暫停營業／已歇業／已合併 |
| `venue_categories` 表（含 `icon_key`） | 不建表：用 enum 存英文代碼，中文名稱與圖示放 App 的 `src/constants/kinds.ts` |

### 3.2 攤位費只有一個 `fee_amount`

- **V1.0**：`fee_plans` 一列一個 `fee_amount`＋`currency`＋`billing_unit`。
- **會出什麼事**：「月租 6,000＋清潔費每日 50＋電費每盞 100＋押金 3,000 可退＋營業額抽 5%」塞不進一個金額；「1,500–3,000 依位置」也塞不進。月租和日租放同一欄排序會誤導；直接改金額就看不到「去年漲價」（ARCHITECTURE_REVIEW B2）。`currency` 也用不到（只有新台幣）。
- **現行**：方案 `stall_fee_plans`（尺寸、位置等級、商品範圍、有效期間、來源）＋組成 `stall_fee_components`（項目、金額區間或百分比擇一、計費單位、可否退還）。同方案期間不得重疊；改價＝關閉舊期間＋新增一列。每營業日估算由視圖計算，無法換算就不給數字（DATABASE §3.6、§6.3、[ADR-0010](./adr/0010-fee-estimate-rule.md)）。
- V1.0 的 `power_available`、`water_available`、`restrictions` **採用**（§4.1）；`fee_includes` 不另開欄位，收費內容由組成項目逐列呈現，其他說明放方案 `note`。

### 3.3 `venue_stalls` 一列同時掛攤位與攤商

- **V1.0**：`venue_stalls`（`venue_id`、`vendor_id` 可為 null、`stall_code`、`zone`、`x_position`、`y_position`、`map_version`、`notes`、`active_from`／`active_to`）。
- **採用的部分**：**用平面圖 x／y 座標、不用每攤 GPS** 這個想法採用。棚架下手機 GPS 誤差 5–20 公尺，攤寬只有 2–3 公尺（ARCHITECTURE_REVIEW 二 #4）。現行對應：`stall_slots.shape geometry(Polygon, 0)`（SRID 0＝場地內的本地公尺座標）、`venue_maps.version`（＝`map_version`）、`slot_code`（＝`stall_code`；`zone` 建表時再決定要不要獨立欄位）。
- **不採用的部分**：攤位格直接掛 `vendor_id`。
  - 一列同時代表「格位」「攤商」「哪天在這裡擺」三件事；跑攤的人（週二 A 夜市、週四 B 夜市）要重複建檔，換位後資料留在舊格位。
  - `active_from`／`active_to` 只有一段期間，表達不了「每週二、四」。
  - 攤商多是自然人，「名字＋每週固定在哪一格」就能追蹤個人行蹤（ARCHITECTURE_REVIEW B4）。
- **現行（P2）**：`vendors`（攤商品牌）／`venue_maps`＋`stall_slots`（格位）／`vendor_appearances`（出攤規則，`recurrence` 與營業時段同格式，`stall_slot_id` 可為 null）。只公開已認領且同意的攤商；攤位圖只和簽約授權的管理單位做；上線前律師確認（DATABASE §11.4、[ADR-0001](./adr/0001-map-stack.md) 分層表 P2 列）。

### 3.4 縣市、行政區用 UUID

- **V1.0**：`counties.id`、`districts.id` 是 UUID，另有 `county_code`、`district_code`、`geometry`。
- **會出什麼事**：兩套鍵要同步；行政區升格改名（2014 桃園縣 → 桃園市）時外鍵、收藏全部斷鏈；手打清單已經錯過一次（臺中寫成 24 區，實際 29 區）。邊界幾何放公開表，一次查詢就是幾 MB。
- **現行**：主鍵就是**內政部代碼**（縣市 5 碼、鄉鎮市區 8 碼），seed 由 `npm run map:build` 產生、禁止手改，測試斷言 22／368／臺中 29；邊界放 `private.admin_area_boundaries`，不經 API 公開（DATABASE §3.1、ADR-0005 §1）。路由參數也是代碼：`/county/66000`。

### 3.5 座標用 `latitude`／`longitude` 數字欄位

- **V1.0**：`venues.latitude`、`venues.longitude`（numeric）＋`geom`，並寫「若尚未啟用 PostGIS，先用經緯度欄位」。另有 `county_id`、`district_id` 兩個欄位。
- **會出什麼事**：數字欄和 `geom` 兩份座標會不一致，不知道信哪個；數字欄做不了有效率的範圍與距離查詢；政府資料常用 TWD97 TM2（EPSG:3826），直接當經緯度會偏到海上。縣市、區由人工填，必然有填錯的。
- **現行**：PostGIS 已啟用，所以 V1.0 的備案用不到。只存一份 `location geography(Point,4326)`，加經緯度範圍與臺灣範圍檢查；對外輸出 `lng`／`lat`；匯入時記錄原始座標系統，在伺服器端 `ST_Transform`。只存 `district_code`，由 trigger 依座標自動判定，縣市由區推得（DATABASE §2、§3.4、§6.1、§6.7）。空間查詢只走 RPC（`venues_in_bbox`、`venues_nearby`），前端送出的座標四捨五入到小數 3 位（[CLAUDE.md](../CLAUDE.md) §6、§7）。

### 3.6 `temples`＋`temple_events` 另開兩張表

- **V1.0**：`temples`（`venue_id`、主祀神明、說明）、`temple_events`（`lunar_month`、`lunar_day`、`event_date`、`recurrence_rule`）、`events`（`lunar_date_text`、招募欄位）。
- **會出什麼事**：`temple_events` 與 `events` 約七成欄位重疊，查「未來 30 天可以擺的活動」要合併兩張表，收藏、提醒都要接兩套。同時存國曆與農曆，兩者不一致時不知道信哪個。擲筊才定日（大甲媽祖）、閏月（2031 閏三月，媽祖聖誕差一個月）、三年一科都表達不了；`lunar_date_text` 是自由文字，無法排提醒（ARCHITECTURE_REVIEW B1、B3）。
- **現行（P3）**：宮廟＝`venues.venue_kind = 'temple'`，不另建主表（主祀神明等擴充欄位 P3 建表時再定）。活動＝`event_series`（年度規則：農曆年度／國曆年度／地支週期／每 N 年／僅公告／單次，含 `leap_policy`、`day30_policy`）＋`event_occurrences`（每年場次，日期狀態：預估／已公告／已確認／延期／取消）。神明聖誕分成「一般習俗日期」與「各廟實際做法」兩張表；農曆由伺服器端 `lunar_days` 對照表提供。招商統一用 `recruitments`（加 `occurrence_id`）（DATABASE §11.5、[.claude/rules/datetime.md](../.claude/rules/datetime.md)）。
- V1.0 `events` 的報名欄位對應：`application_start`／`application_end` → `apply_window`；截止時刻 → `deadline_at`（`timestamptz`，例 12/30 17:00）；`application_url` → `apply_url`（只收 `https://`）；`recruitment_status` → `recruitments.status`（畫面一律顯示「實際狀態」）。

### 3.7 收藏、照片、評價、通知用 `target_type`＋`target_id`

- **V1.0**：`favorites`、`photos`（`owner_type`／`owner_id`）、`reviews`、`notifications` 都用「類型文字＋id」指向目標。
- **會出什麼事**：建不了外鍵，場地刪掉後收藏、照片變孤兒；RLS 要依類型分支查不同表，很容易寫錯；`target_type` 打錯字不會報錯。
- **現行**：每種目標一個可為 null 的外鍵，加 `CHECK (num_nonnulls(...) = 1)`＋各自的 partial unique；P2、P3 加欄位不用重寫資料（DATABASE §11.1）。P1 的收藏存在手機本機（[ADR-0009](./adr/0009-favorites-storage.md)），雲端收藏表 P1b 起才用。
- 例外：`submissions` 本來就要指向不同表，用 `target_table` 白名單（只有 4 張表）＋`base_version`＋只能經 RPC 核准（DATABASE §3.9、§6.6）。

### 3.8 `profiles.role` 存角色

- **V1.0**：`profiles`（`display_name`、`avatar_url`、`role`）。
- **會出什麼事**：使用者可以改自己的 `profiles` 列，角色放同一張表，policy 漏一欄就能自己升成管理員；角色寫進 JWT 的話，撤銷權限要等 token 過期；管理員沒有兩步驟驗證，一組密碼外洩就能改全部資料（ARCHITECTURE_REVIEW B6）。
- **現行**：`profiles` 只放 `display_name`（登入者只讀得到自己）。角色放 `private.user_roles`（API 碰不到），由 `public.is_admin()`／`has_role()` 直接查表判斷，**而且要 `aal2`（TOTP 兩步驟驗證）**；絕不讀 `user_metadata`（[ADR-0004](./adr/0004-auth-and-roles.md)、DATABASE §3.8、§6.9）。

### 3.9 `sources` 沒有授權欄位

- **V1.0**：`sources`（`source_type`、`source_name`、`source_url`、`contact_note`、`source_description`）。
- **會出什麼事**：不知道這筆資料能不能轉載、主辦單位海報能不能轉存；`contact_note` 可能存到個人聯絡方式又被公開。
- **現行**：`data_sources` 有 `license`（政府資料開放授權條款第1版／CC 姓名標示／已取得授權／僅引用事實／未知）、`may_redistribute`、`may_rehost_media`（兩者預設 false）、`attribution_text`、`archive_url`；內部備註 `note` 不公開（DATABASE §3.2）。

### 3.10 Admin Web 管理後台

- **V1.0**：ROADMAP 第 4 階段「Admin Web」。
- **會出什麼事**：放 GitHub Pages 不能設 CSP，一個 XSS 就能偷走管理員登入狀態；為了批次匯入最容易把 service key 放進前端；創辦人只用 iPhone，網頁後台等於多做一個產品（[ADR-0003](./adr/0003-admin-in-app.md) 背景）。
- **現行**：P1＝App 內管理模式（規劃放在 `src/app/(admin)/`，還沒建立；只在 iOS／Android）＋Supabase Dashboard（開 MFA）；所有寫入走 `admin_*` RPC。桌面後台延到 P5，有第二位營運人員時再做（Cloudflare Pages＋Access＋CSP）（ADR-0003、[APP_SPEC §4.10](./APP_SPEC.md)）。

### 3.11 `vendors.phone`、`social_url` 直接存攤商聯絡方式

- **V1.0**：`vendors` 表有 `phone`、`social_url`；訊息路由有 `/submit/vendor`（讓別人投稿攤商）。
- **會出什麼事**：攤商多是自然人。姓名＋手機＋LINE＋固定出攤地點，足以追蹤特定個人；由第三方提供就是個資法的「間接蒐集」，要告知當事人，且當事人可以要求停止處理或刪除。
- **現行（P2）**：`vendors.consent_status`（未認領／已認領／要求不公開）；聯絡方式放 `vendor_contacts`，**只有本人認領＋同意＋設為公開才顯示**，自然人電話／LINE 未同意一律不存；另有下架、當事人請求、禁止重建檔名單；上線前律師確認（[CLAUDE.md](../CLAUDE.md) §8、APP_SPEC §1.3、DATABASE §11.4）。`/submit/vendor` 改成攤商本人按「這是我的攤位」認領（`vendor_claims`）。

### 3.12 `reviews` 可以評任何對象（含攤商）

- **V1.0**：`reviews`（`target_type`、`target_id`、`rating`、`comment`），第四階段「社群評價」。
- **會出什麼事**：評個人攤主有誹謗、妨害信用風險；攤位換人後評分留在格位上；單人營運審不完自由文字評論。
- **現行（P4）**：只評**場域**（市場、活動場次）的 `venue_experiences`：結構化評分、文字選填、先審後發；不做消費者對攤商或攤主的評分（APP_SPEC §1.3、§8，DATABASE §11.6）。

### 3.13 一開始就建 `notifications` 表

- **V1.0**：初始 schema 就有 `notifications`（`title`、`body`、`target_type`、`read_at`）。
- **會出什麼事**：P1 沒有任何會發通知的事；伺服器推播要 development build＋APNs（Apple Developer 年費），Expo Go 測不了；iOS 本機通知最多保留 64 則。先建表只會多一張沒人寫的表，還要多寫 RLS 和測試。
- **現行**：P3a 本機通知（錨定招募截止日，預設前 7／3／1 天，只對「已公告」場次排程）；P3b 伺服器推播＋`reminder_subscriptions`。通知收件匣表要不要建，到 P3b 再決定（[ROADMAP P3](./ROADMAP.md)、DATABASE §11.5）。

### 3.14 其他不採用（較小）

| V1.0 寫法 | 現行 | 在哪裡 |
|---|---|---|
| `venue_schedules`（`day_of_week`、`start_time`、`end_time`） | `venue_sessions.recurrence`（每週／每日／農曆／不定期）＋`closes_next_day`（跨午夜 17:00–翌日 01:00）＋`venue_closures`（春節、颱風休市） | DATABASE §3.5、§6.11 |
| `verification_status` 一欄混「誰確認」與「多久前」 | 驗證等級存欄位，新鮮度由 `freshness_policies` 即時計算 | APP_SPEC §5.1 |
| `vendor_products` 由平台建檔、含 `price_amount`、`photo_url` | 商品由已認領攤商自填（P2），平台不主動收價格；照片走 `photos` 審核流程 | DATABASE §11.4、APP_SPEC §8 |
| 行政區資料用 CSV 匯入／匯出 | 行政區由 `npm run map:build` 產生，不手動匯入 | [DEVELOPMENT §8](./DEVELOPMENT.md#8-地圖資產更新) |
| MVP 就有投稿流程 | 投稿延到 P1b：一開帳號就要同時做刪除帳號、檢舉、封鎖、Sign in with Apple（App Store 5.1.1(v)、1.2、4.8） | ARCHITECTURE_REVIEW B7、[ADR-0004](./adr/0004-auth-and-roles.md) |
| 第五階段／第 9 階段 AI 推薦、AI 擺攤助手 | P2 先做確定性的成本試算器；AI 到 P5、營收能支付 API 費用時再議 | APP_SPEC §8 |
| 夜市內部地圖排在活動之前、直接挑一個夜市做示範 | P2 才做，而且要先有管理單位書面授權 | ROADMAP P2 |

---

## 4. 採用並排入路線圖的部分

### 4.1 攤位費方案的「有沒有電、有沒有水、限制」（下一支資料庫 migration）

- **為什麼採用**：「有沒有電」決定能不能賣熱食、能不能放冰箱，是攤販決定要不要申請的關鍵。現行只能從「電費」「水費」組成項目間接猜，但**沒有電費項目不代表沒電**（可能免費供電，也可能沒人問過）。
- **設計草案**（實作 migration 時依當時規則定案）：`stall_fee_plans` 新增
  - `power_available boolean`、`water_available boolean`：**null＝未知**，畫面顯示「有電／無電／未提供資料」，不能把未知顯示成「無」。
  - `restrictions text`（純文字、長度上限 500 字）：例「不可用明火」「限非食品」。
  - 三欄跟著方案走：改價＝關閉舊方案＋新增一列時一起帶過去，舊方案保留。來源與確認時間沿用方案本身的來源三件組。
- **排在哪**：[ROADMAP](./ROADMAP.md) P1「資料」，放在「建資料：臺中 150 場地」**之前**，避免 150 筆建完再回頭補。驗收條件寫在 ROADMAP。

### 4.2 CSV 匯出（管理員）

- **為什麼採用**：V1.0 MVP 寫「匯入／匯出 CSV」，現行只有匯入。匯出讓創辦人可以拿去 Excel 批次修改、留一份自己看得懂的備份。
- **範圍**：場地、營業時段、攤位費三種，欄位與匯入範本相同（匯出後可直接再匯入）；只限管理員；防公式注入（`= + - @` 開頭加 `'`）；不含內部欄位；示意資料預設排除。
- **不做**：給一般使用者下載整份資料（很多來源 `may_redistribute = false`，不能原樣轉載，DATABASE §3.2）；行政區匯出（見 §3.14）。
- **排在哪**：ROADMAP P1「管理」，接在「CSV 匯入」後面。驗收條件寫在 ROADMAP。

### 4.3 路由清單

創辦人訊息列了 5 組路由（標題寫 30 頁，清單逐條數是 29 條）。逐條對照寫在 [APP_SPEC §3.2「路由對照」](./APP_SPEC.md)。摘要：

| 去向 | 條數 | 例 |
|---|---|---|
| P1 已有（名稱可能不同） | 9 | `/map` → 首頁 `src/app/(tabs)/index.tsx`；`/explore` → 找攤位；`/district/[id]/venues` 併入鄉鎮頁 |
| P1b | 5 | `/venue/[id]/map`（選用）、`/submit/venue`、`/submit/fee`、`/profile/submissions`、`/profile/settings` |
| P2 | 5 | `/vendors`、`/vendor/[id]`、`/venue/[id]/stall-map`；`/product/[id]` 併入攤商頁；`/submit/vendor` 改成本人認領 |
| P3 | 9 | `/events`、`/events/calendar`、`/event/[id]`、`/notifications`、`/submit/event`；宮廟三條併入場地頁 |
| 不另開頁（P1 起已用在篩選） | 1 | `/vendor-categories` → `goods_categories` |

- `/venue/[id]/map`：場地位置全螢幕地圖。P1 先用詳情頁小地圖＋「在地圖 App 開啟」就能導航；全螢幕頁沿用本次做的標記＋底部資訊卡，排在 P1b（選用）。Web 版改成外部地圖連結。
- `/notifications`：P3（P3a 本機提醒清單，P3b 伺服器推播）。
- `/profile/settings`、`/profile/submissions`：P1b 開帳號時一起做（刪除帳號、封鎖名單、我的回報與審核狀態）。P1 的本機設定（匿名統計開關、清除快取）留在「我的」分頁。

### 4.4 Windows 開發工具

V1.0 工具清單（Windows＋VS Code＋Claude Code＋Node LTS＋Git＋GitHub＋Expo＋Supabase＋iPhone）寫進 [DEVELOPMENT §3.4「Windows 電腦開發（選用）」](./DEVELOPMENT.md#34-windows-電腦開發選用)。創辦人目前沒有電腦，這一節是給日後有 Windows 電腦時用；沒有電腦照樣可以用 [DEVELOPMENT §2](./DEVELOPMENT.md#2-只有-iphone-也能開發與驗收) 的 iPhone 流程。

---

## 5. 階段對照表

### 5.1 創辦人訊息的 10 階段 ↔ 現行 ROADMAP

狀態以 2026-12-01 repo 實際檔案為準。

| V1.0 階段 | 現行階段 | 狀態 |
|---|---|---|
| 1 骨架、UI、導覽、動畫 | Phase 0 骨架＋P1「App 外殼收尾」 | 骨架與 ESLint 完成；動畫部分完成（§1.1）；外殼待 iPhone 實機驗收 |
| 2 縣市互動地圖、行政區 | Phase 0 地圖資產管線＋P1 首頁地圖、縣市頁、鄉鎮頁、地圖模式 | 程式已有、APP_SPEC 驗收未完成；標記＋底部資訊卡＋類別篩選網頁版驗收完成（2026-12-01），待 iPhone 實機驗收 |
| 3 Supabase 與地點資料 | Phase 0 資料庫 schema＋RLS＋SQL 測試；P1「連接 Supabase 專案」「建資料：臺中 150 場地」 | schema 與測試完成；正式專案還沒建；真實場地 0／150 |
| 4 市場詳細頁、租金、營業 | P1 場地詳情（APP_SPEC §4.4）＋§4.1 水電／限制欄位 | 程式已有、攤費保守估算完成（[ADR-0010](./adr/0010-fee-estimate-rule.md)）；水電／限制欄位未做；實機驗收未完成 |
| 5 投稿與後台 | P1 App 內管理模式、CSV 匯入、CSV 匯出（§4.2）；投稿 → P1b | 管理與匯入 RPC、投稿表已建；管理畫面、匯入畫面、匯出都還沒做 |
| 6 旱溪夜市攤販名錄與內部地圖 | P2 攤商認領名錄＋攤位圖合作 | 未開始。前提：北極星 ≥ 200 且連 4 週成長、律師確認、管理單位書面授權。旱溪夜市能否當第一個合作點：待確認 |
| 7 活動、宮廟、農曆 | P3（約 15 個高商機祭典） | 未開始；資料表已在 DATABASE §11.5 預留 |
| 8 通知、收藏、搜尋進階 | 收藏、搜尋：P1；收藏雲端同步：P1b（選用）；通知：P3；中文斷詞搜尋：資料超過約 5 萬列再評估 | 收藏、搜尋程式已有、待實機驗收；其餘未開始 |
| 9 AI 擺攤助手 | P2 成本試算器（確定性計算）；AI 到 P5 再議 | 未開始 |
| 10 上架 | P1「試點發布」（建議先 Web 經 LINE 分享，再 TestFlight）→「公開上線」 | 未開始；試點發布方式等創辦人決定（[ROADMAP「決策待辦」](./ROADMAP.md#決策待辦創辦人) 4、5） |

### 5.2 V1.0 檔案 `ROADMAP.md` 的 0–7 ↔ 現行

| V1.0 檔案階段 | 現行 | 狀態 |
|---|---|---|
| 0 專案與技術驗證 | Phase 0 | 完成（ESLint 2026-12-01 完成） |
| 1 UI 骨架 | Phase 0＋P1 外殼 | 完成，待實機驗收 |
| 2 地圖與行政區 | P1 | 進行中 |
| 3 地點資料（含收藏、CSV 匯入／匯出） | P1 | schema 完成；真實資料、管理畫面、匯出未做 |
| 4 投稿及管理（含 Admin Web） | P1 管理模式＋P1b 投稿；Admin Web 不採用（§3.10） | 未做 |
| 5 夜市攤販資料 | P2 | 未開始 |
| 6 活動／宮廟（含通知） | P3 | 未開始 |
| 7 社群與 AI | P4（只評場域）、P5（AI 再議） | 未開始 |

---

## 6. 給 Claude Code 的規則

1. **衝突時以現行文件為準**：`docs/` 與 `docs/adr/` 優先於 `docs/reference/spec-v1/`。V1.0 原文只供追溯，不得依此實作（[CLAUDE.md](../CLAUDE.md) 開頭：與 `docs/` 衝突時以最新 ADR 為準並回報衝突）。
2. **不要照 V1.0 建這些東西**：`category_id`／`venue_categories`、單一 `fee_amount`、`latitude`／`longitude` 數字欄、`county_id`／`district_id` UUID、`profiles.role`、`target_type`＋`target_id` 多型欄位、`temples`／`temple_events` 表、`venues`／`vendors` 的個人電話欄、`venue_stalls.vendor_id`、P1 就建 `notifications` 表。現行做法見 §3。
3. **創辦人用 V1.0 的名稱下指令時**（例：「做 `/map` 頁」「加 `fee_plans.fee_amount`」），先查 §3、§4 與 [APP_SPEC §3.2「路由對照」](./APP_SPEC.md)，用現行名稱實作，並在回報裡說一句對照到哪裡。
4. **V1.0 有、現行文件沒寫的事**：簡短提出，問過再做，不要擅自擴大範圍（CLAUDE.md §0.3）。
5. **想推翻本文件「不採用」的任何一項**：先新增 ADR，寫清楚理由、影響與替代方案，徵求創辦人同意（CLAUDE.md §9）。
6. **不要修改** `docs/reference/spec-v1/` 的檔案；新版規格書另開資料夾。
7. 本文件 §1、§5 的狀態欄是 2026-12-01 的快照；之後以 [ROADMAP.md](./ROADMAP.md) 的勾選為準，不必回頭同步這裡。
