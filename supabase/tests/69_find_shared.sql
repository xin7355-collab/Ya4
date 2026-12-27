-- =====================================================================
-- 測試 69：找攤位查詢——前端與 DB 共用案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」）
--          ＋ migration 20261204000006_find_venues_name_order（名稱依字碼順序，不受資料庫預設排序規則影響）
--
--   案例在 src/lib/__tests__/fixtures/find_cases.json；下方標記之間的區塊由
--   scripts/db/gen-find-cases.mjs 產生（npm run db:gen-find），jest（src/lib/__tests__/findShared.test.ts）
--   會檢查它與 JSON 原文一致，並用同一份案例跑 src/lib/findVenues.ts（示意資料模式）與 App 送出的參數。
--   標記以外的部分是手寫的，可以直接修改。
--
--   作法：交易裡先把既有場地（示意資料）都標成已刪除，再照案例建場地、時段、攤位費、可擺類別與招商，
--   讓 find_venues 看到的場地和 jest 交給 findVenues 的完全相同。之後以 anon 身分比對：
--     1. 每個查詢：依序回傳的場地＝案例的 expected；有座標時距離與 approx_m 相差 ≤ 1%（DB 橢球距離、前端 haversine）
--     2. 每個已發佈場地：session_types、weekdays、recruitment_status、recruitment_last_day、daily_fee_min／max、has_fee_plan、
--        fee_goods_limited＝案例的 expected
--   結束時 rollback，資料庫不留任何東西。
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);

-- >>> find_cases.json
-- 由 scripts/db/gen-find-cases.mjs 從 src/lib/__tests__/fixtures/find_cases.json 產生，勿手改（改 JSON 後執行 npm run db:gen-find）
create temporary table find_cases_doc on commit drop as
select $cases$
{
  "$comment": "找攤位查詢：前端（src/lib/findVenues.ts findVenues＋src/services/repositories/supabaseMappers.ts toFindVenuesRpcParams）與 DB（public.find_venues）共用的測試案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」）。jest：src/lib/__tests__/findShared.test.ts；SQL：supabase/tests/69_find_shared.sql（改完本檔執行 npm run db:gen-find 同步，jest 會檢查兩邊一致）。兩邊看到的場地完全相同：SQL 測試先在交易裡把其他場地都標成已刪除（結束時 rollback），jest 只把這些場地交給 findVenues。venues[].key 是案例裡的代號（名稱可以重複，代號不行）；queries[].expected 是依序應回傳的代號。queries[].params 用 DB 的參數名稱，沒寫＝預設值；jest 另外檢查 App 送出的參數（toFindVenuesRpcParams）就是這一組，所以這些都是畫面真的送得出來的查詢。日期一律寫 2020-01-01 以前或 2099-01-01 以後，哪一天跑都一樣。距離：DB 用 PostGIS 橢球距離、前端用 haversine，最多差約 0.4%；approx_m 是兩種算法的中間值（到 origin 的公尺數），兩邊都檢查 ±1%；場地離半徑邊界至少 10%，除了刻意放在同一點的場地，距離也不會幾乎相同。名稱依字碼順序（PostgreSQL C collation）：「找攤位案例 子」與「找攤位案例丑」在 glibc en_US 排序會忽略空白而對調，「找攤位案例B」與「找攤位案例a」在 ICU 與 en_US 會不分大小寫而對調。不列入的情況：參數格式錯誤（星期 9、負的費用上限、沒有座標的半徑、不認得的時段類型）SQL 回 22023 或查不到，前端則正規化成「不限」——畫面送不出這些值。費用估算的細節由 fee_cases.json 負責，這裡每筆攤位費都用最單純的寫法。",
  "origin": { "lng": 121.2, "lat": 24.2 },
  "venues": [
    {
      "key": "子",
      "id": "0f1d0000-0000-4000-a000-000000000001",
      "name": "找攤位案例 子",
      "note": "原點；週六夜市；炸物；招商中（截止 2099）",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.2,
      "approx_m": 0,
      "legal_basis": "licensed_night_market",
      "status": "published",
      "sessions": [{ "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [6] } }],
      "plans": [{ "components": [{ "component": "rent", "amount_min": 500, "unit": "per_operating_day" }] }],
      "goods": ["food_fried"],
      "recruitments": [{ "status": "open", "deadline_at": "2099-12-31T09:00:00Z" }],
      "expected": { "session_types": ["night_market"], "weekdays": [6], "recruitment_status": "open", "recruitment_last_day": "2099-12-31", "daily_fee_min": 500, "daily_fee_max": 500, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "丑",
      "id": "0f1d0000-0000-4000-a000-000000000002",
      "name": "找攤位案例丑",
      "note": "也在原點（和「子」距離相同，靠名稱排）；週二到週日早市；只標第一層「小吃美食」；招商已過截止 → 已截止",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.2,
      "approx_m": 0,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "morning_market", "recurrence": { "kind": "daily", "except_byday": [1] } }],
      "plans": [{ "components": [{ "component": "rent", "amount_min": 300, "unit": "per_operating_day" }] }],
      "goods": ["food"],
      "recruitments": [{ "status": "open", "deadline_at": "2020-01-01T09:00:00Z" }],
      "expected": { "session_types": ["morning_market"], "weekdays": [2, 3, 4, 5, 6, 7], "recruitment_status": "closed", "recruitment_last_day": null, "daily_fee_min": 300, "daily_fee_max": 300, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "B",
      "id": "0f1d0000-0000-4000-a000-000000000003",
      "name": "找攤位案例B",
      "note": "往北約 1.1 公里；週六日假日市集；文創商品；隨時可報名；攤位費限非食品",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.21,
      "approx_m": 1110,
      "legal_basis": "event_permit",
      "status": "published",
      "sessions": [{ "session_type": "weekend_fair", "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [{ "goods_scope": "non_food", "components": [{ "component": "rent", "amount_min": 800, "amount_max": 1200, "unit": "per_operating_day" }] }],
      "goods": ["crafts_creative"],
      "recruitments": [{ "status": "always_open" }],
      "expected": { "session_types": ["weekend_fair"], "weekdays": [6, 7], "recruitment_status": "always_open", "recruitment_last_day": null, "daily_fee_min": 800, "daily_fee_max": 1200, "has_fee_plan": true, "fee_goods_limited": true }
    },
    {
      "key": "a",
      "id": "0f1d0000-0000-4000-a000-000000000004",
      "name": "找攤位案例a",
      "note": "約 2.2 公里；農曆初一十五廟會（不符合任何星期）；蔬果農產；按檔租金無法估算；沒有招商資料；兩個攤位費方案各限食品、飲料（沒有不限品項的）",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.22,
      "approx_m": 2220,
      "legal_basis": "private_land",
      "status": "published",
      "sessions": [{ "session_type": "temple_fair", "recurrence": { "kind": "lunar_monthly", "days": [1, 15] } }],
      "plans": [
        { "goods_scope": "food", "components": [{ "component": "rent", "amount_min": 1500, "unit": "per_event" }] },
        { "goods_scope": "drink", "components": [{ "component": "rent", "amount_min": 1200, "unit": "per_event" }] }
      ],
      "goods": ["agri_produce"],
      "recruitments": [],
      "expected": { "session_types": ["temple_fair"], "weekdays": [], "recruitment_status": null, "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": true, "fee_goods_limited": true }
    },
    {
      "key": "寅",
      "id": "0f1d0000-0000-4000-a000-000000000005",
      "name": "找攤位案例寅",
      "note": "約 3.3 公里；不定期、農曆初二十六、沒寫哪幾天，還有 2020 就結束的週六夜市 → 都不算知道每週哪幾天營業；燒烤；沒有攤位費資料；尚未公告＋已額滿 → 卡片顯示尚未公告；不能報名、沒有攤位費、不知道哪幾天 → 清單的最後一段",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.23,
      "approx_m": 3330,
      "legal_basis": "vendor_zone",
      "status": "published",
      "sessions": [
        { "session_type": "other", "recurrence": { "kind": "irregular", "note": "依主辦單位公告" } },
        { "session_type": "other", "recurrence": { "kind": "lunar_monthly", "days": [2, 16] } },
        { "session_type": "other", "recurrence": { "kind": "unknown" } },
        { "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [6] }, "valid_until": "2020-01-01" }
      ],
      "plans": [],
      "goods": ["food_grill"],
      "recruitments": [{ "status": "full" }, { "status": "not_announced" }],
      "expected": { "session_types": ["other"], "weekdays": [], "recruitment_status": "not_announced", "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": false, "fee_goods_limited": false }
    },
    {
      "key": "卯",
      "id": "0f1d0000-0000-4000-a000-000000000006",
      "name": "找攤位案例卯",
      "note": "約 4.4 公里；合法依據未查證（預設不列）；週六夜市；報名期間已結束 → 已截止",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.24,
      "approx_m": 4440,
      "legal_basis": "unknown",
      "status": "published",
      "sessions": [{ "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [6] } }],
      "plans": [{ "components": [{ "component": "rent", "amount_min": 200, "unit": "per_operating_day" }] }],
      "goods": ["food_snack"],
      "recruitments": [{ "status": "open", "apply_from": "2019-12-01", "apply_until": "2020-01-01" }],
      "expected": { "session_types": ["night_market"], "weekdays": [6], "recruitment_status": "closed", "recruitment_last_day": null, "daily_fee_min": 200, "daily_fee_max": 200, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "辰",
      "id": "0f1d0000-0000-4000-a000-000000000007",
      "name": "找攤位案例辰",
      "note": "約 5.5 公里；暫停營業（找攤位不列）",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.25,
      "approx_m": 5550,
      "legal_basis": "public_market",
      "status": "temporarily_closed",
      "sessions": [{ "session_type": "morning_market", "recurrence": { "kind": "daily" } }],
      "plans": [{ "components": [{ "component": "rent", "amount_min": 100, "unit": "per_operating_day" }] }],
      "goods": ["food"],
      "recruitments": [{ "status": "open", "deadline_at": "2099-12-31T09:00:00Z" }]
    },
    {
      "key": "巳",
      "id": "0f1d0000-0000-4000-a000-000000000008",
      "name": "找攤位案例巳",
      "note": "約 0.6 公里；草稿（找攤位不列）",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.205,
      "approx_m": 555,
      "legal_basis": "public_market",
      "status": "draft",
      "sessions": [{ "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [6] } }],
      "plans": [],
      "goods": ["food"],
      "recruitments": [{ "status": "always_open" }]
    },
    {
      "key": "午",
      "id": "0f1d0000-0000-4000-a000-000000000009",
      "name": "找攤位案例午",
      "note": "約 6.7 公里；週六夜市已在 2020 結束，只剩週三早市；茶飲；已額滿；攤位費一個限食品、一個不限品項",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.26,
      "approx_m": 6660,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [
        { "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [6] }, "valid_until": "2020-01-01" },
        { "session_type": "morning_market", "recurrence": { "kind": "weekly", "byday": [3] } }
      ],
      "plans": [
        { "goods_scope": "food", "components": [{ "component": "rent", "amount_min": 400, "unit": "per_operating_day" }] },
        { "goods_scope": "any", "components": [{ "component": "rent", "amount_min": 400, "unit": "per_operating_day" }] }
      ],
      "goods": ["drink_tea"],
      "recruitments": [{ "status": "full" }],
      "expected": { "session_types": ["morning_market"], "weekdays": [3], "recruitment_status": "full", "recruitment_last_day": null, "daily_fee_min": 400, "daily_fee_max": 400, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "未",
      "id": "0f1d0000-0000-4000-a000-000000000010",
      "name": "找攤位案例未",
      "note": "約 8.9 公里；週六夜市 2099 才開始（星期篩選照算，營業日推算不用它 → 月租無法估算）；服飾；招商中、報名期間還沒開始",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.28,
      "approx_m": 8880,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [6] }, "valid_from": "2099-01-01" }],
      "plans": [{ "components": [{ "component": "rent", "amount_min": 6000, "unit": "per_month" }] }],
      "goods": ["apparel_clothing"],
      "recruitments": [{ "status": "open", "apply_from": "2099-01-01" }],
      "expected": { "session_types": ["night_market"], "weekdays": [6], "recruitment_status": "open", "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "申",
      "id": "0f1d0000-0000-4000-a000-000000000011",
      "name": "找攤位案例申",
      "note": "約 11.1 公里；別的區（66000280）；早市每天＋夜市只有週日（週六找夜市不能列出）；花卉植栽；已截止；攤位費現在限食品，2099 才有不限品項的",
      "district_code": "66000280",
      "lng": 121.2,
      "lat": 24.3,
      "approx_m": 11100,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [
        { "session_type": "morning_market", "recurrence": { "kind": "daily" } },
        { "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [7] } }
      ],
      "plans": [
        { "goods_scope": "food", "components": [{ "component": "rent", "amount_min": 250, "unit": "per_operating_day" }] },
        { "valid_from": "2099-01-01", "components": [{ "component": "rent", "amount_min": 900, "unit": "per_operating_day" }] }
      ],
      "goods": ["agri_flowers"],
      "recruitments": [{ "status": "closed" }],
      "expected": { "session_types": ["morning_market", "night_market"], "weekdays": [1, 2, 3, 4, 5, 6, 7], "recruitment_status": "closed", "recruitment_last_day": null, "daily_fee_min": 250, "daily_fee_max": 250, "has_fee_plan": true, "fee_goods_limited": true }
    },
    {
      "key": "酉",
      "id": "0f1d0000-0000-4000-a000-000000000012",
      "name": "找攤位案例酉",
      "note": "約 22.2 公里；別的縣市（63000010）；週五六夜市；小吃點心；招商中（台灣 2099/7/1 00:00 截止 → 最後一天 6/30）；攤位費現在不限品項，2099 才有限食品的",
      "district_code": "63000010",
      "lng": 121.2,
      "lat": 24.4,
      "approx_m": 22200,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "night_market", "recurrence": { "kind": "weekly", "byday": [5, 6] } }],
      "plans": [
        { "components": [{ "component": "rent", "amount_min": 450, "unit": "per_operating_day" }] },
        { "goods_scope": "food", "valid_from": "2099-01-01", "components": [{ "component": "rent", "amount_min": 900, "unit": "per_operating_day" }] }
      ],
      "goods": ["food_snack"],
      "recruitments": [{ "status": "open", "deadline_at": "2099-06-30T16:00:00Z" }],
      "expected": { "session_types": ["night_market"], "weekdays": [5, 6], "recruitment_status": "open", "recruitment_last_day": "2099-06-30", "daily_fee_min": 450, "daily_fee_max": 450, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "戌",
      "id": "0f1d0000-0000-4000-a000-000000000013",
      "name": "找攤位案例戌",
      "note": "約 422 公里（半徑上限 300 公里以外）；週六假日市集；遊戲娛樂；三筆招商中（沒寫截止、7/1 以前、年底）→ 最早截止的是 6/30，和「酉」同一天；攤位費不限品項的 2019 年就結束了，現在只剩限食品的",
      "district_code": "09007010",
      "lng": 118.2,
      "lat": 21.6,
      "approx_m": 421660,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "weekend_fair", "recurrence": { "kind": "weekly", "byday": [6] } }],
      "plans": [
        { "valid_from": "2018-01-01", "valid_until": "2019-01-01", "components": [{ "component": "rent", "amount_min": 90, "unit": "per_operating_day" }] },
        { "goods_scope": "food", "components": [{ "component": "rent", "amount_min": 100, "unit": "per_operating_day" }] }
      ],
      "goods": ["games"],
      "recruitments": [
        { "status": "open" },
        { "status": "open", "apply_from": "2019-12-01", "apply_until": "2099-07-01", "deadline_at": "2099-09-01T09:00:00Z" },
        { "status": "open", "deadline_at": "2099-12-31T09:00:00Z" }
      ],
      "expected": { "session_types": ["weekend_fair"], "weekdays": [6], "recruitment_status": "open", "recruitment_last_day": "2099-06-30", "daily_fee_min": 100, "daily_fee_max": 100, "has_fee_plan": true, "fee_goods_limited": true }
    },
    {
      "key": "同名甲",
      "id": "0f1d0000-0000-4000-a000-000000000015",
      "name": "找攤位案例同名",
      "note": "約 33.3 公里；和「同名乙」同名同位置（只能靠 id 排，id 較大 → 排在後面）；週二四黃昏市場；生活百貨",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.5,
      "approx_m": 33300,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "evening_market", "recurrence": { "kind": "weekly", "byday": [2, 4] } }],
      "plans": [{ "components": [{ "component": "rent", "amount_min": 150, "unit": "per_operating_day" }] }],
      "goods": ["daily_goods"],
      "recruitments": [],
      "expected": { "session_types": ["evening_market"], "weekdays": [2, 4], "recruitment_status": null, "recruitment_last_day": null, "daily_fee_min": 150, "daily_fee_max": 150, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "同名乙",
      "id": "0f1d0000-0000-4000-a000-000000000014",
      "name": "找攤位案例同名",
      "note": "約 33.3 公里；別的區（同一區不能同名）；週一日間市場；服務；攤位費方案 2019 年就結束了（場地頁不列）→ 等於沒有攤位費資料；那個方案限食品",
      "district_code": "66000280",
      "lng": 121.2,
      "lat": 24.5,
      "approx_m": 33300,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "daytime_market", "recurrence": { "kind": "weekly", "byday": [1] } }],
      "plans": [{ "goods_scope": "food", "valid_from": "2018-01-01", "valid_until": "2019-01-01", "components": [{ "component": "rent", "amount_min": 120, "unit": "per_operating_day" }] }],
      "goods": ["services"],
      "recruitments": [],
      "expected": { "session_types": ["daytime_market"], "weekdays": [1], "recruitment_status": null, "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": false, "fee_goods_limited": false }
    },
    {
      "key": "亥",
      "id": "0f1d0000-0000-4000-a000-000000000016",
      "name": "找攤位案例亥",
      "note": "約 7.8 公里；合法依據未查證；名冊只寫「夜市」、沒寫哪幾天（營業日未提供）→ 時段類型篩得到、星期篩不到；月租不知道一個月營業幾天，無法估算；沒有可擺類別",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.27,
      "approx_m": 7770,
      "legal_basis": "unknown",
      "status": "published",
      "sessions": [{ "session_type": "night_market", "recurrence": { "kind": "unknown" } }],
      "plans": [{ "components": [{ "component": "rent", "amount_min": 3000, "unit": "per_month" }] }],
      "goods": [],
      "recruitments": [],
      "expected": { "session_types": ["night_market"], "weekdays": [], "recruitment_status": null, "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": true, "fee_goods_limited": false }
    },
    {
      "key": "己",
      "id": "0f1d0000-0000-4000-a000-000000000017",
      "name": "找攤位案例己",
      "note": "約 12.2 公里；週五日間市場，2099 才開始（還沒結束就算知道哪幾天營業）；沒有攤位費、沒有招商 → 清單排在「有攤位費」後面、「什麼都不知道」前面（名稱在「申」前面、「寅」後面：段落先後排錯會看得出來）",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.31,
      "approx_m": 12210,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "daytime_market", "recurrence": { "kind": "weekly", "byday": [5] }, "valid_from": "2099-01-01" }],
      "plans": [],
      "goods": [],
      "recruitments": [],
      "expected": { "session_types": ["daytime_market"], "weekdays": [5], "recruitment_status": null, "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": false, "fee_goods_limited": false }
    },
    {
      "key": "aa",
      "id": "0f1d0000-0000-4000-a000-000000000018",
      "name": "找攤位案例aa",
      "note": "約 27.8 公里；隨時可報名，但沒有營業時段、沒有攤位費 → 能報名就排在最前面那一段，不看有沒有攤位費；和「B」同一段、都沒有截止日，只差名稱（不分大小寫的排序會對調）",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.45,
      "approx_m": 27750,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [],
      "plans": [],
      "goods": [],
      "recruitments": [{ "status": "always_open" }],
      "expected": { "session_types": [], "weekdays": [], "recruitment_status": "always_open", "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": false, "fee_goods_limited": false }
    },
    {
      "key": "同名丙",
      "id": "0f1d0000-0000-4000-a000-000000000019",
      "name": "找攤位案例同名",
      "note": "約 33.3 公里；第三個區；和「同名乙」同名、同位置，也同一段（只知道哪幾天營業）→ 只能靠 id 排；日間市場，每天、週一休",
      "district_code": "66000270",
      "lng": 121.2,
      "lat": 24.5,
      "approx_m": 33300,
      "legal_basis": "public_market",
      "status": "published",
      "sessions": [{ "session_type": "daytime_market", "recurrence": { "kind": "daily", "except_byday": [1] } }],
      "plans": [],
      "goods": [],
      "recruitments": [],
      "expected": { "session_types": ["daytime_market"], "weekdays": [2, 3, 4, 5, 6, 7], "recruitment_status": null, "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": false, "fee_goods_limited": false }
    },
    {
      "key": "辛",
      "id": "0f1d0000-0000-4000-a000-000000000020",
      "name": "找攤位案例 辛",
      "note": "約 13.3 公里；合法依據未查證；唯一的攤位費方案 2099 才生效（場地頁列得出來 → 算有攤位費，但現在估不出每營業日多少）；沒有營業時段；名稱有空白（忽略空白的排序會排到這一段的最後）",
      "district_code": "66000290",
      "lng": 121.2,
      "lat": 24.32,
      "approx_m": 13320,
      "legal_basis": "unknown",
      "status": "published",
      "sessions": [],
      "plans": [{ "valid_from": "2099-01-01", "components": [{ "component": "rent", "amount_min": 200, "unit": "per_operating_day" }] }],
      "goods": [],
      "recruitments": [],
      "expected": { "session_types": [], "weekdays": [], "recruitment_status": null, "recruitment_last_day": null, "daily_fee_min": null, "daily_fee_max": null, "has_fee_plan": true, "fee_goods_limited": false }
    }
  ],
  "queries": [
    {
      "name": "不篩選：已發佈且合法依據已查證；能報名的在前（快截止的先）→ 有攤位費 → 知道哪幾天營業 → 其他，同一段依名稱（字碼順序），同名靠 id",
      "params": { "p_limit": 50 },
      "expected": ["戌", "酉", "子", "B", "aa", "未", "a", "丑", "午", "同名甲", "申", "同名乙", "同名丙", "己", "寅"]
    },
    {
      "name": "包含未查證：多出「亥」「卯」「辛」",
      "params": { "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["戌", "酉", "子", "B", "aa", "未", "辛", "a", "丑", "亥", "午", "卯", "同名甲", "申", "同名乙", "同名丙", "己", "寅"]
    },
    {
      "name": "夜市（包含未查證）：只知道是夜市、不知道哪幾天的「亥」也列出",
      "params": { "p_session_types": ["night_market"], "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["酉", "子", "未", "亥", "卯", "申"]
    },
    {
      "name": "週六夜市（包含未查證）：不知道哪幾天營業的「亥」不列",
      "params": { "p_weekday": 6, "p_session_types": ["night_market"], "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["酉", "子", "未", "卯"]
    },
    {
      "name": "攤位費上限很高（包含未查證）：不知道一個月營業幾天，月租估不出來的「亥」不列",
      "params": { "p_max_daily_fee": 100000, "p_session_types": ["night_market"], "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["酉", "子", "卯", "申"]
    },
    {
      "name": "分頁（每頁 6 筆）第 1 頁：能報名的",
      "params": { "p_limit": 6 },
      "expected": ["戌", "酉", "子", "B", "aa", "未"]
    },
    {
      "name": "分頁（每頁 6 筆）第 2 頁：同一段裡同名的兩個場地被切在第 2、3 頁",
      "params": { "p_limit": 6, "p_offset": 6 },
      "expected": ["a", "丑", "午", "同名甲", "申", "同名乙"]
    },
    {
      "name": "分頁（每頁 6 筆）第 3 頁",
      "params": { "p_limit": 6, "p_offset": 12 },
      "expected": ["同名丙", "己", "寅"]
    },
    {
      "name": "分頁（每頁 6 筆）第 4 頁：沒有了",
      "params": { "p_limit": 6, "p_offset": 18 },
      "expected": []
    },
    {
      "name": "有座標：依距離，同一點依名稱、同名同點依 id",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_limit": 50 },
      "expected": ["子", "丑", "B", "a", "寅", "午", "未", "申", "己", "酉", "aa", "同名乙", "同名甲", "同名丙", "戌"]
    },
    {
      "name": "有座標分頁（每頁 5 筆）第 3 頁",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_limit": 5, "p_offset": 10 },
      "expected": ["aa", "同名乙", "同名甲", "同名丙", "戌"]
    },
    {
      "name": "半徑 5 公里",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_radius_km": 5, "p_limit": 50 },
      "expected": ["子", "丑", "B", "a", "寅"]
    },
    {
      "name": "半徑 5 公里＋包含未查證",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_radius_km": 5, "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["子", "丑", "B", "a", "寅", "卯"]
    },
    {
      "name": "半徑 1000 公里會被限制在 300 公里：約 422 公里的「戌」不列",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_radius_km": 1000, "p_limit": 50 },
      "expected": ["子", "丑", "B", "a", "寅", "午", "未", "申", "己", "酉", "aa", "同名乙", "同名甲", "同名丙"]
    },
    {
      "name": "週六：每週、每天（扣掉週一）、還沒開始的時段都算；農曆、不定期、已結束的不算",
      "params": { "p_weekday": 6, "p_limit": 50 },
      "expected": ["戌", "酉", "子", "B", "未", "丑", "申", "同名丙"]
    },
    {
      "name": "週六夜市：時段類型與星期要落在同一個時段（「申」早市每天、夜市只有週日 → 不列）",
      "params": { "p_weekday": 6, "p_session_types": ["night_market"], "p_limit": 50 },
      "expected": ["酉", "子", "未"]
    },
    {
      "name": "週日夜市（每頁筆數用 App 的預設值）",
      "params": { "p_weekday": 7, "p_session_types": ["night_market"] },
      "expected": ["申"]
    },
    {
      "name": "週一：每天營業但扣掉週一的「丑」不列",
      "params": { "p_weekday": 1, "p_limit": 50 },
      "expected": ["申", "同名乙"]
    },
    {
      "name": "週三：只剩週三早市的「午」要列出",
      "params": { "p_weekday": 3, "p_limit": 50 },
      "expected": ["丑", "午", "申", "同名丙"]
    },
    {
      "name": "只篩時段類型（不篩星期）：農曆廟會照算",
      "params": { "p_session_types": ["temple_fair"], "p_limit": 50 },
      "expected": ["a"]
    },
    {
      "name": "夜市（不篩星期）：已結束的夜市不算，還沒開始的算",
      "params": { "p_session_types": ["night_market"], "p_limit": 50 },
      "expected": ["酉", "子", "未", "申"]
    },
    {
      "name": "早市或黃昏市場",
      "params": { "p_session_types": ["morning_market", "evening_market"], "p_limit": 50 },
      "expected": ["丑", "午", "同名甲", "申"]
    },
    {
      "name": "每營業日攤位費 ≤ 299（差 1 元的邊界）：無法估算的不列",
      "params": { "p_max_daily_fee": 299, "p_limit": 50 },
      "expected": ["戌", "同名甲", "申"]
    },
    {
      "name": "每營業日攤位費 ≤ 300（剛好等於）",
      "params": { "p_max_daily_fee": 300, "p_limit": 50 },
      "expected": ["戌", "丑", "同名甲", "申"]
    },
    {
      "name": "每營業日攤位費 ≤ 800：用最低值判斷（「B」800–1,200 列出）",
      "params": { "p_max_daily_fee": 800, "p_limit": 50 },
      "expected": ["戌", "酉", "子", "B", "丑", "午", "同名甲", "申"]
    },
    {
      "name": "攤位費上限＋有座標：依距離",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_max_daily_fee": 300, "p_limit": 50 },
      "expected": ["丑", "申", "同名甲", "戌"]
    },
    {
      "name": "可擺類別選第一層「小吃美食」：涵蓋子類與只標第一層的場地",
      "params": { "p_goods": ["food"], "p_limit": 50 },
      "expected": ["酉", "子", "丑", "寅"]
    },
    {
      "name": "可擺類別選子類「炸物」：只標上層「小吃美食」的「丑」也列出，燒烤、小吃點心不列",
      "params": { "p_goods": ["food_fried"], "p_limit": 50 },
      "expected": ["子", "丑"]
    },
    {
      "name": "可擺類別多選：文創商品（子類）＋農產花卉（第一層，涵蓋蔬果、花卉）",
      "params": { "p_goods": ["agri", "crafts_creative"], "p_limit": 50 },
      "expected": ["B", "a", "申"]
    },
    {
      "name": "可擺類別多選：遊戲娛樂、生活百貨、服務（同名的兩個場地都列出）",
      "params": { "p_goods": ["daily_goods", "games", "services"], "p_limit": 50 },
      "expected": ["戌", "同名甲", "同名乙"]
    },
    {
      "name": "可擺類別是不存在的代碼：什麼都不列",
      "params": { "p_goods": ["no_such_code"], "p_limit": 50 },
      "expected": []
    },
    {
      "name": "只看招商中：招商中與隨時可報名（含報名期間還沒開始）；過截止、報名期間結束、額滿、尚未公告都不算；快截止的在前（同一天照名稱），沒有截止日的在後、不管有沒有攤位費",
      "params": { "p_recruiting_only": true, "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["戌", "酉", "子", "B", "aa", "未"]
    },
    {
      "name": "只看招商中，每頁 2 筆的第 2 頁：順序和不分頁一樣",
      "params": { "p_recruiting_only": true, "p_include_unknown_legal": true, "p_limit": 2, "p_offset": 2 },
      "expected": ["子", "B"]
    },
    {
      "name": "只看招商中＋定位：照距離，不看截止日",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_recruiting_only": true, "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["子", "B", "未", "酉", "aa", "戌"]
    },
    {
      "name": "縣市：臺中市（66000）不列別的縣市",
      "params": { "p_county_code": "66000", "p_limit": 50 },
      "expected": ["子", "B", "aa", "未", "a", "丑", "午", "同名甲", "申", "同名乙", "同名丙", "己", "寅"]
    },
    {
      "name": "縣市：臺北市（63000；每頁筆數用 App 的預設值）",
      "params": { "p_county_code": "63000" },
      "expected": ["酉"]
    },
    {
      "name": "鄉鎮市區：66000280",
      "params": { "p_district_code": "66000280", "p_limit": 50 },
      "expected": ["申", "同名乙"]
    },
    {
      "name": "組合：15 公里內、週六、小吃美食，依距離",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_radius_km": 15, "p_weekday": 6, "p_goods": ["food"], "p_limit": 50 },
      "expected": ["子", "丑"]
    },
    {
      "name": "組合：同上再加只看招商中",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_radius_km": 15, "p_weekday": 6, "p_goods": ["food"], "p_recruiting_only": true, "p_limit": 50 },
      "expected": ["子"]
    },
    {
      "name": "照縣市、鄉鎮市區排：縣市照地圖的順序（臺北、臺中、連江），不是代碼的大小；同一區裡能報名、有攤位費的在前",
      "params": { "p_by_area": true, "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["酉", "同名丙", "申", "同名乙", "子", "B", "aa", "未", "辛", "a", "丑", "亥", "午", "卯", "同名甲", "己", "寅", "戌"]
    },
    {
      "name": "照縣市、鄉鎮市區排，每頁 6 筆的第 2 頁：接著上一頁的那一區往下列",
      "params": { "p_by_area": true, "p_include_unknown_legal": true, "p_limit": 6, "p_offset": 6 },
      "expected": ["aa", "未", "辛", "a", "丑", "亥"]
    },
    {
      "name": "照縣市、鄉鎮市區排＋定位：先照縣市、區，同一區才照距離",
      "params": { "p_lng": 121.2, "p_lat": 24.2, "p_by_area": true, "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["酉", "同名丙", "申", "同名乙", "子", "丑", "B", "a", "寅", "卯", "午", "亥", "未", "己", "辛", "aa", "同名甲", "戌"]
    },
    {
      "name": "照縣市、鄉鎮市區排＋只看招商中：先照縣市、區，同一區才是快截止的在前",
      "params": { "p_by_area": true, "p_recruiting_only": true, "p_include_unknown_legal": true, "p_limit": 50 },
      "expected": ["酉", "子", "B", "aa", "未", "戌"]
    },
    {
      "name": "照縣市、鄉鎮市區排＋縣市：只列那個縣市，照區排",
      "params": { "p_by_area": true, "p_county_code": "66000", "p_limit": 50 },
      "expected": ["同名丙", "申", "同名乙", "子", "B", "aa", "未", "a", "丑", "午", "同名甲", "己", "寅"]
    }
  ]
}
$cases$::jsonb as doc;
-- <<< find_cases.json

-- 只留案例的場地：既有場地（seed 的示意資料）在交易裡標成已刪除
update public.venues set deleted_at = pg_catalog.now() where deleted_at is null;

create temporary table find_case_venues on commit drop as
select v ->> 'key' as key, (v ->> 'id')::uuid as venue_id, v as doc
  from find_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'venues') as v;

create temporary table find_case_queries on commit drop as
select q.ord::integer as query_no, q.e ->> 'name' as name, q.e -> 'params' as params, q.e -> 'expected' as expected
  from find_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'queries') with ordinality as q(e, ord);

-- ---------------------------------------------------------------------
-- 建資料（postgres 身分，交易結束後回復）
-- ---------------------------------------------------------------------
do $$
declare
  v_source uuid;
  v_plan uuid;
  c record;
  p record;
begin
  insert into public.data_sources (kind, title) values ('other', '測試：找攤位共用案例') returning id into v_source;

  for c in select * from find_case_venues loop
    insert into public.venues (id, name, venue_kind, legal_basis, location, location_method, district_code, district_source, status)
    values (c.venue_id, c.doc ->> 'name', 'other', (c.doc ->> 'legal_basis')::public.legal_basis,
            extensions.st_setsrid(
              extensions.st_makepoint((c.doc ->> 'lng')::double precision, (c.doc ->> 'lat')::double precision), 4326
            )::extensions.geography,
            'pin', c.doc ->> 'district_code', 'manual', (c.doc ->> 'status')::public.venue_status);

    insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during)
    select c.venue_id, (s ->> 'session_type')::public.session_type, s -> 'recurrence',
           daterange((s ->> 'valid_from')::date, (s ->> 'valid_until')::date)
      from pg_catalog.jsonb_array_elements(c.doc -> 'sessions') as s;

    for p in
      select t.e, t.ord::integer as ord from pg_catalog.jsonb_array_elements(c.doc -> 'plans') with ordinality as t(e, ord)
    loop
      insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, valid_during, source_id)
      values (c.venue_id, format('方案 %s', p.ord), coalesce((p.e ->> 'goods_scope')::public.goods_scope, 'any'),
              daterange((p.e ->> 'valid_from')::date, (p.e ->> 'valid_until')::date), v_source)
      returning id into v_plan;
      insert into public.stall_fee_components (plan_id, component, amount_min, amount_max, unit)
      select v_plan, (x ->> 'component')::public.fee_component, (x ->> 'amount_min')::integer,
             (x ->> 'amount_max')::integer, (x ->> 'unit')::public.fee_unit
        from pg_catalog.jsonb_array_elements(p.e -> 'components') as x;
    end loop;

    insert into public.venue_goods (venue_id, category_code)
    select c.venue_id, g from pg_catalog.jsonb_array_elements_text(c.doc -> 'goods') as g;

    insert into public.recruitments (venue_id, status, apply_window, deadline_at)
    select c.venue_id, (r ->> 'status')::public.recruitment_status,
           case when r ? 'apply_from' or r ? 'apply_until'
                then daterange((r ->> 'apply_from')::date, (r ->> 'apply_until')::date) end,
           (r ->> 'deadline_at')::timestamptz
      from pg_catalog.jsonb_array_elements(c.doc -> 'recruitments') as r;
  end loop;

  -- 防止「沒建到資料＝全部通過」，也確認示意資料真的不在了
  assert (select count(*) from public.venues where deleted_at is null) = (select count(*) from find_case_venues),
    '未刪除的場地應該只剩案例的場地';
  assert (select count(*) from find_case_venues) >= 12, '案例場地太少（JSON 沒有正確嵌入？）';
end
$$;

grant select on find_cases_doc, find_case_venues, find_case_queries to anon;

set local role anon;

-- ---------------------------------------------------------------------
-- 1. 每個查詢：依序回傳的場地＝expected；距離 ≈ approx_m（±1%）
--    參數沒寫＝App 送出的預設值（toFindVenuesRpcParams：陣列 null、布林 false、每頁 20、從 0 開始）
-- ---------------------------------------------------------------------
do $$
declare
  q record;
  v_got text[];
  v_want text[];
  v_far text;
  v_n integer := 0;
begin
  for q in select * from find_case_queries order by query_no loop
    with found as (
      select f.ordinality as ord, cv.key, f.distance_m, (cv.doc ->> 'approx_m')::double precision as approx
        from public.find_venues(
               p_lng => (q.params ->> 'p_lng')::double precision,
               p_lat => (q.params ->> 'p_lat')::double precision,
               p_radius_km => (q.params ->> 'p_radius_km')::numeric,
               p_weekday => (q.params ->> 'p_weekday')::smallint,
               p_session_types => case when q.params ? 'p_session_types'
                                       then array(select pg_catalog.jsonb_array_elements_text(q.params -> 'p_session_types')) end,
               p_max_daily_fee => (q.params ->> 'p_max_daily_fee')::integer,
               p_goods => case when q.params ? 'p_goods'
                               then array(select pg_catalog.jsonb_array_elements_text(q.params -> 'p_goods')) end,
               p_recruiting_only => coalesce((q.params ->> 'p_recruiting_only')::boolean, false),
               p_county_code => q.params ->> 'p_county_code',
               p_district_code => q.params ->> 'p_district_code',
               p_include_unknown_legal => coalesce((q.params ->> 'p_include_unknown_legal')::boolean, false),
               p_limit => coalesce((q.params ->> 'p_limit')::integer, 20),
               p_offset => coalesce((q.params ->> 'p_offset')::integer, 0),
               p_by_area => coalesce((q.params ->> 'p_by_area')::boolean, false)
             ) with ordinality as f
        left join find_case_venues cv on cv.venue_id = f.id
    )
    select coalesce(pg_catalog.array_agg(coalesce(found.key, '（不是案例的場地）') order by found.ord), '{}'),
           pg_catalog.string_agg(
             format('%s：%s 公尺（應約 %s）', found.key, coalesce(pg_catalog.round(found.distance_m::numeric)::text, 'null'), found.approx),
             '、' order by found.ord
           ) filter (
             where case when q.params ? 'p_lng'
                        then found.distance_m is null
                             or pg_catalog.abs(found.distance_m - found.approx) > greatest(found.approx * 0.01, 1)
                        else found.distance_m is not null end
           )
      into v_got, v_far
      from found;

    select coalesce(pg_catalog.array_agg(e.k order by e.ord), '{}') into v_want
      from pg_catalog.jsonb_array_elements_text(q.expected) with ordinality as e(k, ord);

    assert v_got = v_want,
      format('查詢 %s「%s」應回傳 %s，實際 %s', q.query_no, q.name, v_want, v_got);
    assert v_far is null,
      format('查詢 %s「%s」的距離不對（有座標時要與 approx_m 相差 ≤ 1%%，沒座標時要是 null）：%s', q.query_no, q.name, v_far);
    v_n := v_n + 1;
  end loop;
  -- 防止 JSON 解析成空表時「沒有斷言＝通過」
  assert v_n >= 30, '共用案例的查詢只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';
end
$$;

-- ---------------------------------------------------------------------
-- 2. 每個已發佈場地的彙整欄位（卡片顯示用）：時段類型、營業星期、招商狀態、招商中的最後一天、每營業日攤位費、
--    有沒有攤位費方案、是不是只適用部分品項。未發佈（草稿、暫停營業）的場地不會出現；已發佈的每一個都要出現
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_n integer := 0;
begin
  for r in
    select cv.key, cv.doc -> 'expected' as exp, f.id as f_id,
           f.session_types, f.weekdays, f.recruitment_status, f.daily_fee_min, f.daily_fee_max, f.is_demo, f.has_fee_plan,
           f.fee_goods_limited, f.recruitment_last_day
      from find_case_venues cv
      full join public.find_venues(p_include_unknown_legal => true, p_limit => 50) f on f.id = cv.venue_id
     order by cv.key
  loop
    assert r.key is not null, format('find_venues 回傳了不是案例的場地 %s', r.f_id);
    if r.exp is null then
      assert r.f_id is null, format('「%s」沒有發佈，不應出現在找攤位', r.key);
      continue;
    end if;
    assert r.f_id is not null, format('「%s」已發佈，應出現在找攤位（含未查證）', r.key);
    assert r.session_types = array(select pg_catalog.jsonb_array_elements_text(r.exp -> 'session_types')),
      format('「%s」的 session_types 應為 %s，實際 %s', r.key, r.exp -> 'session_types', r.session_types);
    assert r.weekdays = array(select (pg_catalog.jsonb_array_elements_text(r.exp -> 'weekdays'))::smallint),
      format('「%s」的 weekdays 應為 %s，實際 %s', r.key, r.exp -> 'weekdays', r.weekdays);
    assert r.recruitment_status is not distinct from (r.exp ->> 'recruitment_status'),
      format('「%s」的 recruitment_status 應為 %s，實際 %s', r.key,
             coalesce(r.exp ->> 'recruitment_status', 'null'), coalesce(r.recruitment_status, 'null'));
    assert r.recruitment_last_day is not distinct from (r.exp ->> 'recruitment_last_day')::date,
      format('「%s」的 recruitment_last_day 應為 %s，實際 %s', r.key,
             coalesce(r.exp ->> 'recruitment_last_day', 'null'), coalesce(r.recruitment_last_day::text, 'null'));
    assert (r.daily_fee_min, r.daily_fee_max) is not distinct from
           ((r.exp ->> 'daily_fee_min')::integer, (r.exp ->> 'daily_fee_max')::integer),
      format('「%s」的每營業日攤位費應為 %s–%s，實際 %s–%s', r.key,
             coalesce(r.exp ->> 'daily_fee_min', 'null'), coalesce(r.exp ->> 'daily_fee_max', 'null'),
             coalesce(r.daily_fee_min::text, 'null'), coalesce(r.daily_fee_max::text, 'null'));
    assert r.has_fee_plan = (r.exp ->> 'has_fee_plan')::boolean,
      format('「%s」的 has_fee_plan 應為 %s，實際 %s', r.key, r.exp ->> 'has_fee_plan', r.has_fee_plan);
    assert r.fee_goods_limited = (r.exp ->> 'fee_goods_limited')::boolean,
      format('「%s」的 fee_goods_limited 應為 %s，實際 %s', r.key, r.exp ->> 'fee_goods_limited', r.fee_goods_limited);
    assert r.is_demo = false, format('「%s」不是示意資料', r.key);
    v_n := v_n + 1;
  end loop;
  assert v_n >= 12, '已發佈的案例場地只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';
end
$$;

reset role;
rollback;
\o
