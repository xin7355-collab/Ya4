-- =====================================================================
-- 測試 22：場地搜尋——前端與 DB 共用案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」）
--          ＋ migration 20261211000004_search_venues_decompose（俗稱也找得到：拆解比對，rank 4／5）
--          ＋ migration 20261213000001_search_venues_county_stem（開頭打「新竹」「嘉義」也會拆開：縣市全名去掉市／縣）
--          ＋ migration 20261225000003_search_venues_number_forms（路名數字的兩種寫法；「…市集」「…花市」結尾；攤集區排 5）
--          ＋ migration 20261226000002_search_venues_more_endings（「…早市」「…黃昏市場」看營業時段；攤販集中場、直銷中心、商場）
--          ＋ migration 20261226000008_search_venues_include_closed（暫停營業、已歇業的照名稱也找得到，排在營業中的後面）
--          ＋ migration 20261230000001_search_venues_now（多回傳招商狀態、截止日、場地說明；比對與排序不變）
--
--   案例在 src/lib/__tests__/fixtures/search_cases.json；下方標記之間的區塊由
--   scripts/db/gen-search-cases.mjs 產生（npm run db:gen-search），jest（src/lib/__tests__/searchShared.test.ts）
--   會檢查它與 JSON 原文一致，並用同一份案例跑 src/lib/venueSearch.ts（示意資料模式）。
--   標記以外的部分是手寫的，可以直接修改。
--
--   作法：交易裡先把既有場地（示意資料）都標成已刪除，再照案例建場地與營業時段（行政區照案例手動指定），
--   讓 search_venues 看到的場地和 jest 交給 searchVenuesLocal 的完全相同。之後以 anon 身分比對：
--     1. 每個查詢依序回傳的 [代號, rank]＝案例的 expected（含縣市篩選、筆數上限、含不含暫停與歇業）；
--        已經結束、刪掉的時段不算，今天是最後一天、還沒開始的算；
--        每個查詢都再跑一次「含暫停與歇業」：營業中的部分一筆不差、一律在前面，status 都對
--     2. 路名數字的每一種寫法（road_number_forms）＝案例的 number_forms；函式的屬性、權限與長度上限
--     3. 拆解比對靠的前提：縣市與區名的 normalize_zh 只換「臺峯舘」（search_venues 先比第一個字再正規化）
--   結束時 rollback，資料庫不留任何東西。
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);

-- >>> search_cases.json
-- 由 scripts/db/gen-search-cases.mjs 從 src/lib/__tests__/fixtures/search_cases.json 產生，勿手改（改 JSON 後執行 npm run db:gen-search）
create temporary table search_cases_doc on commit drop as
select $cases$
{
  "$comment": "場地搜尋：前端（src/lib/venueSearch.ts searchVenuesLocal，示意資料模式）與 DB（public.search_venues）共用的測試案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」；migration 20261211000004 的拆解比對、20261213000001 的縣市全名去掉市／縣（新竹、嘉義）、20261225000003 的路名數字兩種寫法與「…市集」「…花市」結尾、20261226000002 的「…早市」「…黃昏市場」「…菜市場」「…攤販集中場」「…直銷中心」「…商場」結尾與營業時段、20261226000008 的暫停營業與已歇業（include_closed））。jest：src/lib/__tests__/searchShared.test.ts；SQL：supabase/tests/22_search_shared.sql（改完本檔執行 npm run db:gen-search 同步，jest 會檢查兩邊一致）。兩邊看到的場地完全相同：SQL 測試先在交易裡把其他場地都標成已刪除（結束時 rollback），jest 只把這些場地交給 searchVenuesLocal。venues[].key 是案例裡的代號（名稱可以重複，代號不行）；venues[].session_types 是還沒結束的營業時段類型（沒寫＝還沒有營業時間資料）；queries[].expected 是依序應回傳的 [代號, rank]，rank 用 DB 的寫法（1 名稱或別名完全符合、2 名稱開頭、3 名稱／別名／地址包含、4 拆解比對、5 只是那個縣市／區的夜市、早市、市場或市集，或名稱有那幾個字但不確定是那一類（攤集區、不知道是早市還是黃昏的市場）；前端的 rank 是這個減 1）。county、limit、include_closed 是 search_venues 的 p_county_code、p_limit、p_include_closed，沒寫＝不限、20、不列暫停營業與已歇業的。number_forms 是路名數字換寫法（前端 roadNumberForms、DB public.road_number_forms）的輸入（已正規化）與依序回傳的每一種寫法。名稱是照真實的官方名稱與俗稱挑的（這次要修的就是「名稱照清冊寫、攤販打俗稱」），所在的區與類型只為了測試方便，不代表真實資料。排序：營業中的一律在前面；同 rank 先比縣市排序、再比名稱字數；兩邊只有「同 rank、同縣市、同字數、不同名稱」時，DB 的預設排序規則與前端的字碼順序可能對調，產生器會擋下這種案例；同名的場地（新莊、瑞芳的第一公有市場）依 id 排。",
  "venues": [
    { "key": "水仙宮公有", "id": "2c5e0000-0000-4000-a000-000000000001", "name": "水仙宮公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000370", "lng": 120.19928, "lat": 22.99312, "status": "published" },
    { "key": "水仙宮民有", "id": "2c5e0000-0000-4000-a000-000000000002", "name": "水仙宮民有市場", "aliases": [], "venue_kind": "private_market", "address": null, "district_code": "67000370", "lng": 120.1995, "lat": 22.9933, "status": "published" },
    { "key": "地址在中山路", "id": "2c5e0000-0000-4000-a000-000000000003", "name": "測地址夜市", "aliases": [], "venue_kind": "night_market", "address": "臺南市中西區中山路1號", "district_code": "67000370", "lng": 120.201, "lat": 22.995, "status": "published" },
    { "key": "東區夜市", "id": "2c5e0000-0000-4000-a000-000000000004", "name": "東區夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "67000370", "lng": 120.202, "lat": 22.99, "status": "published" },
    { "key": "開元公有草稿", "id": "2c5e0000-0000-4000-a000-000000000005", "name": "開元公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000370", "lng": 120.21, "lat": 23.0, "status": "draft" },
    { "key": "開元民有", "id": "2c5e0000-0000-4000-a000-000000000006", "name": "開元民有市場", "aliases": [], "venue_kind": "private_market", "address": null, "district_code": "67000370", "lng": 120.2105, "lat": 23.0005, "status": "published" },
    { "key": "新化公有", "id": "2c5e0000-0000-4000-a000-000000000007", "name": "新化公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000180", "lng": 120.33193, "lat": 23.03546, "status": "published" },
    { "key": "正新黃昏", "id": "2c5e0000-0000-4000-a000-000000000008", "name": "正新黃昏市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000180", "lng": 120.333, "lat": 23.036, "status": "published" },
    { "key": "六合", "id": "2c5e0000-0000-4000-a000-000000000009", "name": "六合二路攤販臨時集中場", "aliases": ["六合觀光夜市"], "venue_kind": "night_market", "address": null, "district_code": "64000060", "lng": 120.30679, "lat": 22.6281, "status": "published" },
    { "key": "南華", "id": "2c5e0000-0000-4000-a000-000000000010", "name": "南華路攤販臨時集中場", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "64000060", "lng": 120.304, "lat": 22.626, "status": "published" },
    { "key": "瑞豐", "id": "2c5e0000-0000-4000-a000-000000000011", "name": "瑞豐市場", "aliases": [], "venue_kind": "private_market", "address": null, "district_code": "64000060", "lng": 120.307, "lat": 22.629, "status": "published" },
    { "key": "廟口", "id": "2c5e0000-0000-4000-a000-000000000012", "name": "廟口", "aliases": [], "venue_kind": "night_market", "address": "基隆市仁愛區愛四路1號", "district_code": "10017040", "lng": 121.74396, "lat": 25.12287, "status": "published" },
    { "key": "新莊第一", "id": "2c5e0000-0000-4000-a000-000000000013", "name": "第一公有市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "65000050", "lng": 121.43961, "lat": 25.03161, "status": "published" },
    { "key": "瑞芳第一", "id": "2c5e0000-0000-4000-a000-000000000014", "name": "第一公有市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "65000120", "lng": 121.80364, "lat": 25.08926, "status": "published" },
    { "key": "東區第一", "id": "2c5e0000-0000-4000-a000-000000000015", "name": "東區第一公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "66000020", "lng": 120.695, "lat": 24.135, "status": "published" },
    { "key": "旱溪", "id": "2c5e0000-0000-4000-a000-000000000016", "name": "旱溪夜市攤販集中區", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000020", "lng": 120.7, "lat": 24.14, "status": "published" },
    { "key": "中華路", "id": "2c5e0000-0000-4000-a000-000000000017", "name": "中華路夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000010", "lng": 120.68, "lat": 24.141, "status": "published" },
    { "key": "台東觀光", "id": "2c5e0000-0000-4000-a000-000000000018", "name": "台東觀光夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10014010", "lng": 121.1505, "lat": 22.756, "status": "published" },
    { "key": "四維", "id": "2c5e0000-0000-4000-a000-000000000019", "name": "四維夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10014010", "lng": 121.145, "lat": 22.754, "status": "published" },
    { "key": "大寫B", "id": "2c5e0000-0000-4000-a000-000000000020", "name": "搜尋案例B夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000010", "lng": 120.681, "lat": 24.142, "status": "published" },
    { "key": "小寫a", "id": "2c5e0000-0000-4000-a000-000000000021", "name": "搜尋案例a夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000010", "lng": 120.682, "lat": 24.143, "status": "published" },
    { "key": "竹蓮公有", "id": "2c5e0000-0000-4000-a000-000000000022", "name": "竹蓮公有零售市場", "aliases": ["竹蓮市場"], "venue_kind": "public_market", "address": null, "district_code": "10018020", "lng": 120.9585, "lat": 24.8205, "status": "published" },
    { "key": "竹北夜市", "id": "2c5e0000-0000-4000-a000-000000000023", "name": "竹北夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10004010", "lng": 120.993, "lat": 24.8335, "status": "published" },
    { "key": "文化路", "id": "2c5e0000-0000-4000-a000-000000000024", "name": "文化路夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10020010", "lng": 120.4497, "lat": 23.4806, "status": "published" },
    { "key": "延三", "id": "2c5e0000-0000-4000-a000-000000000025", "name": "延平北路3段攤販集中場", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "63000060", "lng": 121.511, "lat": 25.066, "status": "published" },
    { "key": "大新", "id": "2c5e0000-0000-4000-a000-000000000026", "name": "大新市場", "aliases": [], "venue_kind": "private_market", "address": "臺中市南屯區大墩十一街88號", "district_code": "66000070", "lng": 120.649, "lat": 24.152, "status": "published" },
    { "key": "花博", "id": "2c5e0000-0000-4000-a000-000000000027", "name": "臺北花博農民市集", "aliases": ["花博農民市集"], "venue_kind": "fair_ground", "address": null, "district_code": "63000040", "lng": 121.522, "lat": 25.07, "status": "published" },
    { "key": "建國花市", "id": "2c5e0000-0000-4000-a000-000000000028", "name": "建國假日花市", "aliases": ["建國花市"], "venue_kind": "fair_ground", "address": null, "district_code": "63000030", "lng": 121.537, "lat": 25.036, "status": "published" },
    { "key": "建國玉市", "id": "2c5e0000-0000-4000-a000-000000000029", "name": "建國假日玉市", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "63000030", "lng": 121.5375, "lat": 25.034, "status": "published" },
    { "key": "智光", "id": "2c5e0000-0000-4000-a000-000000000030", "name": "智光黃昏攤集區", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "65000030", "lng": 121.503, "lat": 25.0, "status": "published" },
    { "key": "新化攤集", "id": "2c5e0000-0000-4000-a000-000000000031", "name": "新化老街攤集區", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "67000180", "lng": 120.31, "lat": 23.038, "status": "published" },
    { "key": "虎頭埤", "id": "2c5e0000-0000-4000-a000-000000000032", "name": "虎頭埤攤販集中場", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "67000180", "lng": 120.345, "lat": 23.04, "status": "published" },
    { "key": "南州公有", "id": "2c5e0000-0000-4000-a000-000000000033", "name": "南州公有零售市場", "aliases": [], "venue_kind": "public_market", "session_types": ["morning_market"], "address": null, "district_code": "10013200", "lng": 120.5111, "lat": 22.4903, "status": "published" },
    { "key": "南州攤集", "id": "2c5e0000-0000-4000-a000-000000000034", "name": "南州攤集區", "aliases": [], "venue_kind": "fair_ground", "session_types": ["evening_market"], "address": null, "district_code": "10013200", "lng": 120.5125, "lat": 22.4915, "status": "published" },
    { "key": "林邊", "id": "2c5e0000-0000-4000-a000-000000000035", "name": "林邊市場", "aliases": [], "venue_kind": "private_market", "session_types": ["evening_market"], "address": null, "district_code": "10013190", "lng": 120.5135, "lat": 22.4335, "status": "published" },
    { "key": "崁頂", "id": "2c5e0000-0000-4000-a000-000000000036", "name": "崁頂市場", "aliases": [], "venue_kind": "public_market", "session_types": ["daytime_market"], "address": null, "district_code": "10013180", "lng": 120.5005, "lat": 22.5145, "status": "published" },
    { "key": "新園", "id": "2c5e0000-0000-4000-a000-000000000037", "name": "新園市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "10013170", "lng": 120.4597, "lat": 22.5437, "status": "published" },
    { "key": "港埔路", "id": "2c5e0000-0000-4000-a000-000000000038", "name": "港埔路攤販臨時集中場", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "10013020", "lng": 120.5421, "lat": 22.5505, "status": "published" },
    { "key": "永大", "id": "2c5e0000-0000-4000-a000-000000000039", "name": "永大臨時攤販集中場", "aliases": [], "venue_kind": "fair_ground", "session_types": ["night_market"], "address": null, "district_code": "10013020", "lng": 120.5433, "lat": 22.5517, "status": "published" },
    { "key": "建興早市", "id": "2c5e0000-0000-4000-a000-000000000040", "name": "建興早市", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "10013020", "lng": 120.5445, "lat": 22.5529, "status": "published" },
    { "key": "中芸漁港", "id": "2c5e0000-0000-4000-a000-000000000041", "name": "中芸漁港漁產品直銷中心", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "10013030", "lng": 120.4405, "lat": 22.4635, "status": "published" },
    { "key": "中洲商場", "id": "2c5e0000-0000-4000-a000-000000000042", "name": "中洲商場", "aliases": [], "venue_kind": "public_market", "session_types": ["morning_market"], "address": null, "district_code": "10013030", "lng": 120.4525, "lat": 22.4665, "status": "published" },
    { "key": "新市公有", "id": "2c5e0000-0000-4000-a000-000000000043", "name": "新市公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000200", "lng": 120.2925, "lat": 23.0792, "status": "published" },
    { "key": "大墩外攤", "id": "2c5e0000-0000-4000-a000-000000000044", "name": "大墩市場外攤", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "66000070", "lng": 120.6445, "lat": 24.1385, "status": "published" },
    { "key": "頭份中山暫停", "id": "2c5e0000-0000-4000-a000-000000000045", "name": "中山市場", "aliases": [], "venue_kind": "public_market", "session_types": ["morning_market"], "address": "苗栗縣頭份市中山路13號旁", "district_code": "10005050", "lng": 120.9118, "lat": 24.6691, "status": "temporarily_closed" },
    { "key": "斗六第一歇業", "id": "2c5e0000-0000-4000-a000-000000000046", "name": "斗六第一公有零售市場", "aliases": ["第一市場"], "venue_kind": "public_market", "address": null, "district_code": "10009010", "lng": 120.5689, "lat": 23.7052, "status": "permanently_closed" },
    { "key": "瑞光歇業", "id": "2c5e0000-0000-4000-a000-000000000047", "name": "瑞光夜市", "aliases": [], "venue_kind": "night_market", "session_types": ["night_market"], "address": null, "district_code": "10013010", "lng": 120.4735, "lat": 22.6669, "status": "permanently_closed" },
    { "key": "前鎮攤集歇業", "id": "2c5e0000-0000-4000-a000-000000000048", "name": "前鎮第一臨時攤集區", "aliases": [], "venue_kind": "fair_ground", "address": null, "district_code": "64000090", "lng": 120.3082, "lat": 22.5885, "status": "permanently_closed" }
  ],
  "queries": [
    { "q": "水仙宮市場", "note": "「…市場」：前面的字在市場類場地的名稱裡（公有、民有、零售不計）；同 rank 名稱短的在前", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "台南水仙宮市場", "note": "縣市簡稱開頭＋俗稱", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "臺南市中西區水仙宮市場", "note": "縣市全名＋區名開頭（臺／台互通）", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "水仙宮市場", "county": "66000", "note": "縣市篩選照舊：限臺中市就沒有", "expected": [] },
    { "q": "水仙宮市場", "county": "67000", "note": "限臺南市", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "開元市場", "note": "草稿不會因為拆解比對而出現", "expected": [["開元民有", 4]] },
    { "q": "新化市場", "note": "名稱有「新化」的市場排 4；新化區其他的市場、名稱有「新化」但沒寫市場的攤集區排 5；名稱沒有「新化」的攤集區（虎頭埤）不列", "expected": [["新化公有", 4], ["正新黃昏", 5], ["新化攤集", 5]] },
    { "q": "六合夜市", "note": "「…夜市」：前面的字在夜市類場地的名稱或別名裡（觀光不計）", "expected": [["六合", 4]] },
    { "q": "六合觀光夜市", "note": "別名完全符合仍是 1", "expected": [["六合", 1]] },
    { "q": "六合", "note": "名稱開頭是 2（不是縣市／區名、也不是夜市／市場結尾：不拆）", "expected": [["六合", 2]] },
    { "q": "六合觀光", "note": "別名開頭不算 2（DB 只有名稱開頭算 2），是包含 3", "expected": [["六合", 3]] },
    { "q": "高雄六合夜市", "note": "縣市簡稱＋俗稱", "expected": [["六合", 4]] },
    { "q": "南華夜市", "note": "夜市類看場地類型：名稱沒有「夜市」也算", "expected": [["南華", 4]] },
    { "q": "新興區夜市", "note": "區名＋夜市＝那個區所有的夜市（5），名稱短的在前", "expected": [["南華", 5], ["六合", 5]] },
    { "q": "瑞豐夜市", "note": "瑞豐市場是市場類、名稱沒有夜市：不會找到（沒有官方資料說是同一處）", "expected": [] },
    { "q": "中山夜市", "note": "「…夜市」只比名稱與別名、不比地址：地址在中山路的夜市不算", "expected": [] },
    { "q": "東夜市", "note": "前面只有 1 個字不拆", "expected": [] },
    { "q": "觀光夜市", "note": "前面的字去掉「觀光」後是空的、又沒有縣市／區名：不拆，只有包含", "expected": [["六合", 3], ["台東觀光", 3]] },
    { "q": "基隆廟口", "note": "縣市簡稱開頭：剩下的字在那個縣市的名稱裡", "expected": [["廟口", 4]] },
    { "q": "廟口夜市", "note": "夜市類的名稱是「廟口」", "expected": [["廟口", 4]] },
    { "q": "基隆廟口夜市", "note": "縣市＋夜市", "expected": [["廟口", 4]] },
    { "q": "廟口", "note": "名稱完全符合仍是 1", "expected": [["廟口", 1]] },
    { "q": "基隆愛四路", "note": "縣市名開頭時剩下的字也比地址", "expected": [["廟口", 4]] },
    { "q": "愛四路", "note": "地址包含是 3", "expected": [["廟口", 3]] },
    { "q": "基隆廟", "note": "縣市名後面不到 2 個字不拆", "expected": [] },
    { "q": "新莊第一市場", "note": "同名的市場用區名分開", "expected": [["新莊第一", 4]] },
    { "q": "新莊第一公有零售市場", "note": "公有、零售不計", "expected": [["新莊第一", 4]] },
    { "q": "瑞芳第一市場", "note": "同名的另一個", "expected": [["瑞芳第一", 4]] },
    { "q": "新北市新莊區第一市場", "note": "縣市全名＋區全名", "expected": [["新莊第一", 4]] },
    { "q": "台北縣新莊第一市場", "note": "縣市舊名（臺北縣＝新北市）＋區簡稱", "expected": [["新莊第一", 4]] },
    { "q": "台南新莊第一市場", "note": "區名對、縣市不對：不算", "expected": [] },
    { "q": "第一公有市場", "note": "原本的結果（1）一定在拆解比對（4）前面；同名依 id", "expected": [["新莊第一", 1], ["瑞芳第一", 1], ["東區第一", 4]] },
    { "q": "第一市場", "note": "同 rank 依縣市排序（新北在臺中前面）", "expected": [["新莊第一", 4], ["瑞芳第一", 4], ["東區第一", 4]] },
    { "q": "東區第一市場", "note": "區名開頭與俗稱兩種拆法都符合，取最好的一級", "expected": [["東區第一", 4]] },
    { "q": "東區市場", "note": "名稱有「東區」的市場排 4（東區夜市不是市場類）", "expected": [["東區第一", 4]] },
    { "q": "台中夜市", "note": "縣市＋夜市＝那個縣市所有的夜市（5）", "expected": [["中華路", 5], ["大寫B", 5], ["小寫a", 5], ["旱溪", 5]] },
    { "q": "臺中縣夜市", "note": "縣市舊名", "expected": [["中華路", 5], ["大寫B", 5], ["小寫a", 5], ["旱溪", 5]] },
    { "q": "搜尋案例", "note": "同 rank、同縣市、同字數依名稱字碼順序：B（U+0042）在 a（U+0061）前面；資料庫預設的排序規則是 en_US 時會不分大小寫而對調", "expected": [["大寫B", 2], ["小寫a", 2]] },
    { "q": "台中夜市", "limit": 1, "note": "筆數上限照舊", "expected": [["中華路", 5]] },
    { "q": "台中東區夜市", "note": "縣市＋區＋夜市＝那個區的夜市", "expected": [["旱溪", 5]] },
    { "q": "台東夜市", "note": "名稱有「台東」的夜市排 4（觀光不計）；臺東其他的夜市排 5", "expected": [["台東觀光", 4], ["四維", 5]] },
    { "q": "臺東觀光夜市", "note": "完全符合排第一；「台東＋觀光夜市」也會列出臺東其他的夜市（5，排在後面）", "expected": [["台東觀光", 1], ["四維", 5]] },
    { "q": "夜市", "county": "64000", "note": "只打「夜市」不拆（不會列出所有夜市類場地）：南華路攤販臨時集中場名稱沒有夜市", "expected": [["六合", 3]] },
    { "q": "市場", "county": "64000", "note": "只打「市場」不拆", "expected": [["瑞豐", 3]] },
    { "q": "新竹竹蓮市場", "note": "「新竹」是新竹市、新竹縣共同的開頭：這兩個縣市的簡稱就是全名，全名去掉市／縣才拆得開（20261213000001）", "expected": [["竹蓮公有", 4]] },
    { "q": "新竹夜市", "note": "新竹＋夜市＝新竹市、新竹縣所有的夜市（5）", "expected": [["竹北夜市", 5]] },
    { "q": "新竹市場", "note": "新竹＋市場＝新竹市、新竹縣所有的市場（5）；照全名「新竹市」拆只剩「場」一個字，不拆", "expected": [["竹蓮公有", 5]] },
    { "q": "嘉義文化路夜市", "note": "「嘉義」是嘉義市、嘉義縣共同的開頭", "expected": [["文化路", 4]] },
    { "q": "台北新莊第一市場", "note": "只有官方全名去掉市／縣，舊名不去字：臺北縣（新北市的舊名）不會變成「臺北」，台北只拆到臺北市", "expected": [] },
    { "q": "延平北路三段", "note": "路名數字的兩種寫法都比（20261225000003）：名稱寫 3 段、關鍵字打三段，仍是名稱開頭", "expected": [["延三", 2]] },
    { "q": "延平北路3段", "note": "原本的寫法照舊", "expected": [["延三", 2]] },
    { "q": "延平北路三段攤販集中場", "note": "換寫法後完全符合是 1", "expected": [["延三", 1]] },
    { "q": "延平北路三", "note": "還沒打到「段」：不換寫法（打到一半的字照原本比）", "expected": [] },
    { "q": "台北延平北路三段", "note": "縣市名開頭的拆法也用每一種寫法", "expected": [["延三", 4]] },
    { "q": "大墩11街", "note": "地址寫十一街、關鍵字打 11 街：包含是 3", "expected": [["大新", 3]] },
    { "q": "大墩十一街", "note": "原本的寫法照舊", "expected": [["大新", 3]] },
    { "q": "大墩1街", "note": "1 街不是 11 街的一部分：換成一街也不會對到「十一街」", "expected": [] },
    { "q": "六合2路夜市", "note": "「…夜市」的拆法也用每一種寫法", "expected": [["六合", 4]] },
    { "q": "基隆愛4路", "note": "縣市名開頭＋地址", "expected": [["廟口", 4]] },
    { "q": "第1公有市場", "note": "「第」後面的數字也換；結果與「第一公有市場」相同", "expected": [["新莊第一", 1], ["瑞芳第一", 1], ["東區第一", 4]] },
    { "q": "花博市集", "note": "「…市集」：名稱與前面的字都去掉「農民、假日、創意」這類再比", "expected": [["花博", 4]] },
    { "q": "花博假日市集", "note": "關鍵字夾的「假日」也不計", "expected": [["花博", 4]] },
    { "q": "農民市集", "note": "去掉「農民」後前面是空的、又沒有縣市／區名：不拆，只有包含", "expected": [["花博", 3]] },
    { "q": "假日市集", "note": "同上，沒有名稱包含「假日市集」：不會把所有市集都列出來", "expected": [] },
    { "q": "台北市集", "note": "縣市＋市集：那個縣市名稱有「市集」的（花市、玉市不算）", "expected": [["花博", 4]] },
    { "q": "建國花市", "note": "別名完全符合是 1；同樣有「建國」的市集場地（玉市）排最後", "expected": [["建國花市", 1], ["建國玉市", 5]] },
    { "q": "建國玉市", "note": "「…玉市」：名稱夾著「假日」", "expected": [["建國玉市", 4], ["建國花市", 5]] },
    { "q": "智光黃昏市場", "note": "名稱寫著「黃昏」就確定是黃昏市場，排 4", "expected": [["智光", 4]] },
    { "q": "智光市場", "note": "攤販把攤集區叫市場：名稱沒寫市場，是「可能是」，排 5", "expected": [["智光", 5]] },
    { "q": "智光夜市", "note": "「…夜市」不對到市集場地（很多攤集區是早市）", "expected": [] },
    { "q": "南州早市", "note": "早市是營業時段（20261226000002）：名稱只寫市場、有早市時段的確定是；同名稱的攤集區是黃昏，不列", "expected": [["南州公有", 4]] },
    { "q": "南州黃昏市場", "note": "反過來：有黃昏時段的確定是，只有早市的不列", "expected": [["南州攤集", 4]] },
    { "q": "崁頂早市", "note": "整天都開的（日間市場）：可能有早市，排 5", "expected": [["崁頂", 5]] },
    { "q": "新園早市", "note": "還沒有營業時間資料：可能是，排 5", "expected": [["新園", 5]] },
    { "q": "新園黃昏市場", "note": "同上，黃昏市場也可能是", "expected": [["新園", 5]] },
    { "q": "林邊早市", "note": "已經知道只有黃昏時段：不列，攤販才不會跑錯時間", "expected": [] },
    { "q": "林邊公有黃昏市場", "note": "有黃昏時段的確定是；公有、民有不計", "expected": [["林邊", 4]] },
    { "q": "建興公有早市", "note": "名稱寫著「早市」就確定是，沒有營業時間資料也算", "expected": [["建興早市", 4]] },
    { "q": "屏東早市", "note": "縣市＋早市：名稱寫著早市的排 4，其他有早市時段的排 5；可能是的（崁頂、新園）不列", "expected": [["建興早市", 4], ["中洲商場", 5], ["南州公有", 5]] },
    { "q": "屏東黃昏市場", "note": "縣市＋黃昏市場＝那個縣市有黃昏時段的", "expected": [["林邊", 5], ["南州攤集", 5]] },
    { "q": "永大夜市", "note": "類型是市集場地、但有夜市時段：確定是", "expected": [["永大", 4]] },
    { "q": "屏東夜市", "note": "縣市＋夜市也看時段（那個縣市沒有夜市類的場地）", "expected": [["永大", 5]] },
    { "q": "港埔路夜市", "note": "沒有營業時間資料的攤集場不猜是夜市", "expected": [] },
    { "q": "林邊菜市場", "note": "「…菜市場」＝「…市場」", "expected": [["林邊", 4]] },
    { "q": "崁頂傳統市場", "note": "「…傳統市場」＝「…市場」", "expected": [["崁頂", 4]] },
    { "q": "南州傳統菜市場", "note": "兩個都寫也一樣；攤集區是「可能是」", "expected": [["南州公有", 4], ["南州攤集", 5]] },
    { "q": "港埔路攤販集中場", "note": "名稱多了「臨時」：同一種地方，各機關寫法不同", "expected": [["港埔路", 4]] },
    { "q": "港埔路臨時攤販集中區", "note": "「集中場」與「集中區」、「臨時」在前面或中間都一樣", "expected": [["港埔路", 4]] },
    { "q": "永大攤販臨時集中場", "note": "反過來（名稱是「臨時攤販集中場」）", "expected": [["永大", 4]] },
    { "q": "永大攤集區", "note": "「攤集區」也是同一種", "expected": [["永大", 4]] },
    { "q": "南州觀光市場攤販集中場", "note": "前面夾的「觀光」「市場」不計；公有市場不是集中場，不列", "expected": [["南州攤集", 4]] },
    { "q": "屏東攤販集中場", "note": "縣市＋攤販集中場：名稱包含整個詞的排 4，寫法不同的排 5", "expected": [["永大", 4], ["南州攤集", 5], ["港埔路", 5]] },
    { "q": "六合集中場", "note": "夜市類的名稱是「攤販臨時集中場」也算", "expected": [["六合", 4]] },
    { "q": "台東觀光攤販集中場", "note": "夜市類、名稱沒寫集中場：可能是，排 5", "expected": [["台東觀光", 5]] },
    { "q": "中芸漁港直銷中心", "note": "正式名稱夾著「漁產品」「魚貨」：不計", "expected": [["中芸漁港", 4]] },
    { "q": "中芸漁港魚貨直銷中心", "note": "關鍵字夾的「魚貨」也不計", "expected": [["中芸漁港", 4]] },
    { "q": "中芸漁港魚產品直銷賣場", "note": "名稱夾「漁產品」、關鍵字夾「魚產品」：都不計；中心與賣場也一樣", "expected": [["中芸漁港", 4]] },
    { "q": "公有中洲商場", "note": "市場處的寫法多了「公有」", "expected": [["中洲商場", 4]] },
    { "q": "林邊商場", "note": "名稱是市場、沒寫商場：可能是，排 5", "expected": [["林邊", 5]] },
    { "q": "屏東商場", "note": "縣市＋商場：只列名稱寫著商場的，不把所有市場列出來", "expected": [["中洲商場", 4]] },
    { "q": "中區夜市", "note": "區名不比到「攤販集中區」裡面的「中區」：旱溪夜市攤販集中區在東區，不列", "expected": [["中華路", 5], ["大寫B", 5], ["小寫a", 5]] },
    { "q": "台中中區夜市", "note": "縣市＋區名也一樣（剩下的「中區夜市」只在臺中市找）", "expected": [["中華路", 5], ["大寫B", 5], ["小寫a", 5]] },
    { "q": "新市市場", "note": "臺南市新市區：不比到「大新市場」裡面的「新市」", "expected": [["新市公有", 4]] },
    { "q": "台中大墩市場外", "note": "剩下的字裡有「市場」：兩邊用同一種寫法比，照樣找得到", "expected": [["大墩外攤", 4]] },
    { "q": "大同路攤販集中場", "note": "區名後面接「路」是路名：不拆成大同區的「路攤販集中場」（延平北路3段攤販集中場不列）", "expected": [] },
    { "q": "大同路3段攤販集中場", "note": "路名有段數也一樣", "expected": [] },
    { "q": "大同延平北路攤販集中場", "note": "區名後面接別的字照樣拆", "expected": [["延三", 4]] },
    { "q": "大墩市場早市", "note": "前面的字裡有「市場」也一樣；攤集場沒寫早市、沒有時段資料＝可能是", "expected": [["大墩外攤", 5]] },
    { "q": "頭份中山市場", "note": "暫停營業的：沒帶 include_closed（舊版 App）不列，和以前一樣", "expected": [] },
    { "q": "頭份中山市場", "include_closed": true, "note": "暫停營業的照平常的叫法（區名＋名稱）找得到", "expected": [["頭份中山暫停", 4]] },
    { "q": "中山市場", "include_closed": true, "note": "只有暫停營業的那一個；名稱完全符合照樣是 1", "expected": [["頭份中山暫停", 1]] },
    { "q": "中山路13號", "include_closed": true, "note": "地址也比（和營業中的同一套規則）", "expected": [["頭份中山暫停", 3]] },
    { "q": "頭份市場", "include_closed": true, "note": "只打區名＋市場＝找那裡能去的：名稱沒有「頭份」的暫停場地不列", "expected": [] },
    { "q": "頭份早市", "include_closed": true, "note": "區名＋早市也一樣：有早市時段的暫停場地不列", "expected": [] },
    { "q": "第一市場", "include_closed": true, "note": "已歇業的別名完全符合（1）也排在全部營業中的（4）後面；可能是的（5）再後面", "expected": [["新莊第一", 4], ["瑞芳第一", 4], ["東區第一", 4], ["斗六第一歇業", 1], ["前鎮攤集歇業", 5]] },
    { "q": "第一市場", "include_closed": true, "limit": 3, "note": "筆數上限先給營業中的：歇業的不會把營業中的擠掉", "expected": [["新莊第一", 4], ["瑞芳第一", 4], ["東區第一", 4]] },
    { "q": "第一市場", "include_closed": true, "limit": 4, "note": "營業中的列完還有空位才列歇業的", "expected": [["新莊第一", 4], ["瑞芳第一", 4], ["東區第一", 4], ["斗六第一歇業", 1]] },
    { "q": "第一市場", "include_closed": true, "county": "10009", "note": "縣市篩選對歇業的一樣有效", "expected": [["斗六第一歇業", 1]] },
    { "q": "斗六市場", "include_closed": true, "note": "名稱寫著「斗六」：不是只有區名對到，照列", "expected": [["斗六第一歇業", 4]] },
    { "q": "斗六第一市場", "note": "已歇業的：沒帶 include_closed 不列", "expected": [] },
    { "q": "瑞光夜市", "include_closed": true, "note": "已歇業的夜市照名稱找得到（不會寫成「沒收錄」）", "expected": [["瑞光歇業", 1]] },
    { "q": "屏東夜市", "include_closed": true, "note": "縣市＋夜市＝那裡能去的夜市：已歇業的不列，結果和沒帶一樣", "expected": [["永大", 5]] },
    { "q": "前鎮第一市場", "include_closed": true, "note": "歇業的攤集區名稱有前面的字、沒寫市場：可能是，排 5", "expected": [["前鎮攤集歇業", 5]] },
    { "q": "開元市場", "include_closed": true, "note": "草稿不管有沒有帶都不列", "expected": [["開元民有", 4]] },
    { "q": "夜市", "include_closed": true, "note": "只打「夜市」：名稱裡有的都列，營業中的在前面，歇業的在最後（縣市排序在前也一樣）", "expected": [["竹北夜市", 3], ["中華路", 3], ["大寫B", 3], ["小寫a", 3], ["旱溪", 3], ["文化路", 3], ["東區夜市", 3], ["地址在中山路", 3], ["六合", 3], ["四維", 3], ["台東觀光", 3], ["瑞光歇業", 3]] }
  ],
  "number_forms": [
    { "text": "延平北路三段", "forms": ["延平北路三段", "延平北路3段"], "note": "國字換阿拉伯數字；第一個是原本的字" },
    { "text": "延平北路3段", "forms": ["延平北路3段", "延平北路三段"], "note": "反過來" },
    { "text": "四維三路2段", "forms": ["四維三路2段", "四維3路2段", "四維3路二段", "四維三路二段"], "note": "路和段各自一組" },
    { "text": "中山一段二街3街", "forms": ["中山一段二街3街", "中山1段2街3街", "中山1段二街三街", "中山一段2街3街", "中山一段二街三街"], "note": "最多 5 種：原本的字加四種組合" },
    { "text": "大墩十一街", "forms": ["大墩十一街", "大墩11街"], "note": "十一" },
    { "text": "中山二十街", "forms": ["中山二十街", "中山20街"], "note": "二十" },
    { "text": "中山21街", "forms": ["中山21街", "中山二十一街"], "note": "二十一" },
    { "text": "中山99街", "forms": ["中山99街", "中山九十九街"], "note": "上限 99" },
    { "text": "十路", "forms": ["十路", "10路"], "note": "十" },
    { "text": "第一公有市場", "forms": ["第一公有市場", "第1公有市場"], "note": "「第」後面的數字" },
    { "text": "第12市場", "forms": ["第12市場", "第十二市場"], "note": "「第」後面兩位數" },
    { "text": "第3段", "forms": ["第3段", "第三段"], "note": "「第」優先：數字跟「第」走" },
    { "text": "中港一二三街", "forms": ["中港一二三街", "中港一二3街"], "note": "國字連寫只換最後一個" },
    { "text": "100路", "forms": ["100路"], "note": "三位數不換" },
    { "text": "05街", "forms": ["05街"], "note": "0 開頭不換" },
    { "text": "三民路五權南路", "forms": ["三民路五權南路"], "note": "路名本身的數字不換" },
    { "text": "中正路29巷3弄88號", "forms": ["中正路29巷3弄88號"], "note": "巷弄號不換" },
    { "text": "一中街", "forms": ["一中街"], "note": "一中不是數字＋街" },
    { "text": "延平北路三", "forms": ["延平北路三"], "note": "還沒打到「段」" },
    { "text": "夜市", "forms": ["夜市"], "note": "沒有數字" }
  ]
}
$cases$::jsonb as doc;
-- <<< search_cases.json

-- 只留案例的場地：既有場地（seed 的示意資料）在交易裡標成已刪除
update public.venues set deleted_at = pg_catalog.now() where deleted_at is null;

create temporary table search_case_venues on commit drop as
select v ->> 'key' as key, (v ->> 'id')::uuid as venue_id, v as doc
  from search_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'venues') as v;

create temporary table search_case_queries on commit drop as
select q.ord::integer as query_no, q.e as doc
  from search_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'queries') with ordinality as q(e, ord);

-- ---------------------------------------------------------------------
-- 建資料（postgres 身分，交易結束後回復）
-- ---------------------------------------------------------------------
do $$
begin
  insert into public.venues (id, name, aliases, venue_kind, address, location, location_method,
                             district_code, district_source, status)
  select c.venue_id, c.doc ->> 'name',
         array(select pg_catalog.jsonb_array_elements_text(c.doc -> 'aliases')),
         (c.doc ->> 'venue_kind')::public.venue_kind, c.doc ->> 'address',
         extensions.st_setsrid(
           extensions.st_makepoint((c.doc ->> 'lng')::double precision, (c.doc ->> 'lat')::double precision), 4326
         )::extensions.geography,
         'pin', c.doc ->> 'district_code', 'manual', (c.doc ->> 'status')::public.venue_status
    from search_case_venues c;

  -- 案例只寫有哪幾種時段（搜尋只看類型）；沒寫 session_types 的＝還沒有營業時間資料
  insert into public.venue_sessions (venue_id, session_type, recurrence)
  select c.venue_id, t::public.session_type, '{"kind": "unknown"}'::jsonb
    from search_case_venues c
   cross join lateral pg_catalog.jsonb_array_elements_text(coalesce(c.doc -> 'session_types', '[]'::jsonb)) as t;
  assert (select count(distinct s.session_type) from public.venue_sessions s join search_case_venues c on c.venue_id = s.venue_id) >= 4,
    '案例要有早市、日間市場、黃昏市場、夜市四種時段（JSON 沒有正確嵌入？）';

  -- 防止「沒建到資料＝全部通過」，也確認示意資料真的不在了
  assert (select count(*) from public.venues where deleted_at is null) = (select count(*) from search_case_venues),
    '未刪除的場地應該只剩案例的場地';
  assert (select count(*) from search_case_venues) >= 15, '案例場地太少（JSON 沒有正確嵌入？）';
  -- 行政區照案例（district_source = manual，不由座標判斷）：jest 那邊也是照案例的代碼
  assert not exists (
    select 1 from public.venues v join search_case_venues c on c.venue_id = v.id
     where v.district_code is distinct from c.doc ->> 'district_code'
  ), '案例場地的行政區應照 JSON 指定';
end
$$;

grant select on search_cases_doc, search_case_venues, search_case_queries to anon;

set local role anon;

-- ---------------------------------------------------------------------
-- 1. 每個查詢：依序回傳的 [代號, rank]＝expected（county、limit、include_closed 沒寫＝不限、20、不列暫停與歇業）
-- ---------------------------------------------------------------------
do $$
declare
  q record;
  v_got text[];
  v_want text[];
  v_n integer := 0;
begin
  for q in select * from search_case_queries order by query_no loop
    select coalesce(pg_catalog.array_agg(coalesce(c.key, '（不是案例的場地）') || ':' || s.rank order by s.ord), '{}')
      into v_got
      from public.search_venues(q.doc ->> 'q', q.doc ->> 'county', coalesce((q.doc ->> 'limit')::integer, 20),
                                coalesce((q.doc ->> 'include_closed')::boolean, false))
           with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)
      left join search_case_venues c on c.venue_id = s.id;
    select coalesce(pg_catalog.array_agg((e ->> 0) || ':' || (e ->> 1) order by t.ord), '{}')
      into v_want
      from pg_catalog.jsonb_array_elements(q.doc -> 'expected') with ordinality as t(e, ord);
    if v_got is distinct from v_want then
      raise exception '查詢 %「%」（county=%、limit=%、include_closed=%；%）應為 %，實際 %', q.query_no, q.doc ->> 'q',
        coalesce(q.doc ->> 'county', '不限'), coalesce(q.doc ->> 'limit', '20'), coalesce(q.doc ->> 'include_closed', 'false'),
        q.doc ->> 'note', v_want, v_got;
    end if;
    v_n := v_n + 1;
  end loop;
  assert v_n >= 30, '查詢只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';
end
$$;

-- 每個查詢都跑兩次（不含／含暫停與歇業，各拿滿 50 筆）：營業中的部分內容與順序完全相同、一律在前面；status 和案例相同。
-- 舊版 App 不帶第 4 個參數，所以「不含」這一邊故意不寫參數（用預設值）
do $$
declare
  q record;
  v_open text[];
  v_all text[];
  v_status text;
  v_with_closed integer := 0;
begin
  for q in select * from search_case_queries order by query_no loop
    select coalesce(pg_catalog.array_agg(s.id || ':' || s.rank || ':' || s.status order by s.ord), '{}') into v_open
      from public.search_venues(q.doc ->> 'q', q.doc ->> 'county', 50)
           with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord);
    select coalesce(pg_catalog.array_agg(s.id || ':' || s.rank || ':' || s.status order by s.ord), '{}'),
           pg_catalog.string_agg(c.key, '、') filter (where s.status::text is distinct from c.doc ->> 'status')
      into v_all, v_status
      from public.search_venues(q.doc ->> 'q', q.doc ->> 'county', 50, true)
           with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)
      left join search_case_venues c on c.venue_id = s.id;
    assert not exists (select 1 from pg_catalog.unnest(v_open) as x where x not like '%:published'),
      '「' || (q.doc ->> 'q') || '」：沒帶參數時只能有營業中的：' || v_open::text;
    assert v_all[1:pg_catalog.cardinality(v_open)] = v_open,
      '「' || (q.doc ->> 'q') || '」：含暫停與歇業時，營業中的部分要一筆不差、在最前面：' || v_open::text || ' ／ ' || v_all::text;
    assert not exists (
      select 1 from pg_catalog.unnest(v_all[pg_catalog.cardinality(v_open) + 1:]) as x
       where x not like '%:temporarily_closed' and x not like '%:permanently_closed'
    ), '「' || (q.doc ->> 'q') || '」：後面只能是暫停營業、已歇業的：' || v_all::text;
    assert v_status is null, '「' || (q.doc ->> 'q') || '」：status 和資料不同：' || v_status;
    if pg_catalog.cardinality(v_all) > pg_catalog.cardinality(v_open) then
      v_with_closed := v_with_closed + 1;
    end if;
  end loop;
  assert v_with_closed >= 8, '只有 ' || v_with_closed || ' 個查詢列出暫停或歇業的（案例不夠，上面的比對是空的）';
end
$$;

-- 營業時段只算還沒結束、沒刪掉的（與 v_venue_cards.session_types 相同）。用 postgres 身分跑：不靠 RLS，函式自己要擋。
-- 「林邊市場」在案例裡只有黃昏時段，「林邊早市」是 0 筆；下面一種一種加上早市時段再搜一次。
reset role;
do $$
declare
  v_id constant uuid := (select venue_id from search_case_venues where key = '林邊');
  v_today constant date := public.taipei_today();
  c record;
  v_got int[];
begin
  for c in
    select * from (values
      ('昨天結束的', daterange('2020-01-01', v_today), null::timestamptz, '{}'::int[]),
      ('刪掉的', daterange(null, null), pg_catalog.now(), '{}'::int[]),
      ('今天是最後一天的', daterange('2020-01-01', v_today + 1), null, '{4}'::int[]),
      ('明天才開始的', daterange(v_today + 1, null), null, '{4}'::int[]),
      ('沒有期限的', daterange(null, null), null, '{4}'::int[])
    ) as t(label, during, gone, want)
  loop
    insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during, deleted_at, deleted_reason)
    values (v_id, 'morning_market', '{"kind": "unknown"}', c.during, c.gone, case when c.gone is not null then '測試' end);
    select coalesce(pg_catalog.array_agg(s.rank), '{}') into v_got from public.search_venues('林邊早市') s where s.id = v_id;
    assert v_got = c.want, pg_catalog.format('%s早市時段：「林邊早市」應為 %s，實際 %s', c.label, c.want, v_got);
    delete from public.venue_sessions s where s.venue_id = v_id and s.session_type = 'morning_market';
  end loop;

  -- 唯一的時段已經結束＝不知道現在是哪一種：和沒有營業時間資料一樣，是「可能是」（5），不能算成確定（4）
  update public.venue_sessions set valid_during = daterange('2020-01-01', v_today) where venue_id = v_id;
  select coalesce(pg_catalog.array_agg(s.rank), '{}') into v_got from public.search_venues('林邊早市') s where s.id = v_id;
  assert v_got = '{5}'::int[], '時段都結束了：「林邊早市」應為 {5}，實際 ' || v_got::text;
  select coalesce(pg_catalog.array_agg(s.rank), '{}') into v_got from public.search_venues('林邊黃昏市場') s where s.id = v_id;
  assert v_got = '{5}'::int[], '時段都結束了：「林邊黃昏市場」應為 {5}，實際 ' || v_got::text;
end
$$;
set local role anon;

-- ---------------------------------------------------------------------
-- 2. 路名數字的每一種寫法：與前端 roadNumberForms 相同（同一份案例；內容與順序）
-- ---------------------------------------------------------------------
do $$
declare
  f record;
  v_got text[];
  v_want text[];
  v_n integer := 0;
begin
  for f in
    select x.e as doc from search_cases_doc d
     cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'number_forms') as x(e)
  loop
    v_got := public.road_number_forms(f.doc ->> 'text');
    v_want := array(select t.e from pg_catalog.jsonb_array_elements_text(f.doc -> 'forms') with ordinality as t(e, ord) order by t.ord);
    if v_got is distinct from v_want then
      raise exception 'road_number_forms(「%」；%）應為 %，實際 %', f.doc ->> 'text', f.doc ->> 'note', v_want, v_got;
    end if;
    v_n := v_n + 1;
  end loop;
  assert v_n >= 15, '數字寫法只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';

  -- 1–99 兩個方向：換過去再換回來是原本的字（與 jest roadNumberForms.test.ts 相同的檢查）
  assert not exists (
    select 1 from pg_catalog.generate_series(1, 99) as n
     where (public.road_number_forms((public.road_number_forms('甲' || n || '路'))[2]))[2] is distinct from '甲' || n || '路'
  ), '1–99 換過去再換回來應該是原本的字';
  assert public.road_number_forms('') = array[''], '空字串：只有原本的字';
  assert public.road_number_forms(null) is null, 'null → null';
  -- 長度上限（公開 RPC）：10,000 字可以、10,001 字立即以 22023 拒絕
  assert pg_catalog.cardinality(public.road_number_forms(pg_catalog.repeat('市', 10000))) = 1, '10,000 字可以';
  perform vltest.expect_error(pg_catalog.format('select public.road_number_forms(%L)', pg_catalog.repeat('市', 10001)),
    '22023', 'road_number_forms 10,001 字');
end
$$;

reset role;

-- 函式的屬性與權限：search_venues 是 security invoker，匿名使用者要能執行它呼叫的函式
do $$
declare
  p record;
begin
  select pr.provolatile, pr.proisstrict, pr.proparallel, pr.prosecdef, pr.proconfig into p
    from pg_catalog.pg_proc pr where pr.oid = 'public.road_number_forms(text)'::regprocedure;
  assert p.provolatile = 'i' and p.proisstrict and p.proparallel = 's' and not p.prosecdef, 'road_number_forms 的屬性與 normalize_zh 相同';
  assert p.proconfig = array['search_path=""'], 'road_number_forms 的 search_path 固定為空';
  assert has_function_privilege('anon', 'public.road_number_forms(text)', 'execute')
     and has_function_privilege('authenticated', 'public.road_number_forms(text)', 'execute')
     and has_function_privilege('service_role', 'public.road_number_forms(text)', 'execute'), '三種身分都能執行';
  assert not exists (
    select 1 from pg_catalog.pg_proc pr cross join lateral pg_catalog.aclexplode(pr.proacl) a
     where pr.oid = 'public.road_number_forms(text)'::regprocedure and a.grantee = 0
  ), 'PUBLIC 的預設執行權已撤銷';
end
$$;

-- ---------------------------------------------------------------------
-- 3. 縣市與區名只有中文字：normalize_zh 對它們只做「臺峯舘→台峰館」。search_venues 先用這個比第一個字再正規化
--    （不用每次搜尋都把 390 個名稱正規化一遍）；名稱裡要是出現英數、空白或標點，這個前提就不成立、比對會漏掉。
-- ---------------------------------------------------------------------
do $$
declare
  v_bad text;
begin
  select pg_catalog.string_agg(x.nm, '、')
    into v_bad
    from (
      select d.name as nm from public.districts d
      union all select a from public.districts d cross join lateral pg_catalog.unnest(d.aliases) as a
      union all select c.name from public.counties c
      union all select c.short_name from public.counties c
      -- 全名去掉「市／縣」（migration 20261213000001）：和 search_venues 同一個條件
      union all select pg_catalog.left(c.name, -1) from public.counties c
       where pg_catalog.char_length(c.name) >= 3 and pg_catalog.right(c.name, 1) in ('市', '縣')
      union all select a from public.counties c cross join lateral pg_catalog.unnest(c.aliases) as a
    ) as x
   where public.normalize_zh(x.nm) is distinct from pg_catalog.translate(x.nm, '臺峯舘', '台峰館');
  assert v_bad is null, '這些縣市或區名的 normalize_zh 不只換「臺峯舘」，search_venues 的第一個字比對要改：' || v_bad;
  assert (select count(*) from public.districts) >= 368 and (select count(*) from public.counties) = 22,
    '行政區沒有載入（seed 01）：前提檢查等於沒做';
end
$$;

rollback;
\o
