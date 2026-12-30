-- =====================================================================
-- 測試 64：「我要賣什麼」查詢——前端與 DB 共用案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的邏輯」、ADR-0020）
--
--   案例在 src/lib/__tests__/fixtures/stall_search_cases.json；下方標記之間的區塊由
--   scripts/db/gen-stall-cases.mjs 產生（npm run db:gen-stall），jest（src/lib/__tests__/stallSearchShared.test.ts）
--   會檢查它與 JSON 原文一致，並用同一份案例跑 src/lib/stallSearch.ts（示意資料模式）與 App 送出的參數。
--   標記以外的部分是手寫的，可以直接修改。
--
--   作法：交易裡先把既有場地（示意資料）都標成已刪除，再照案例建場地與攤位清單，讓 search_stall_items 看到的
--   和 jest 交給 searchStallItemsLocal 的完全相同（已刪除的案例場地先建清單、再標成刪除）。之後以 anon 身分逐一查詢：
--     1. 成功的查詢：三組（依序）的總數、能報名的有幾個、場地、決定結果的清單、符合的攤數與項目（依序）、no_data、coverage＝expected；
--        每個場地物件剛好有約定的欄位，short_id、名稱、行政區、狀態、示意、說明＝資料表，招商狀態與最後一天＝v_venue_cards＝案例的 expected
--        （沒寫 p_limit 的查詢不傳這個參數：測 DB 的預設 30，App 也不送）
--     2. 錯誤的查詢：SQLSTATE PT400，訊息＝error（App 的 checkStallSearchInput 一字不差）
--   結束時 rollback，資料庫不留任何東西。
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);

-- >>> stall_search_cases.json
-- 由 scripts/db/gen-stall-cases.mjs 從 src/lib/__tests__/fixtures/stall_search_cases.json 產生，勿手改（改 JSON 後執行 npm run db:gen-stall）
create temporary table stall_cases_doc on commit drop as
select $cases$
{
  "$comment": "「我要賣什麼」查詢：前端（src/lib/stallSearch.ts searchStallItemsLocal＋src/services/repositories/supabaseMappers.ts toSearchStallItemsRpcParams）與 DB（public.search_stall_items）共用的測試案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的邏輯」、ADR-0020）。jest：src/lib/__tests__/stallSearchShared.test.ts；SQL：supabase/tests/64_stall_search_shared.sql（改完本檔執行 npm run db:gen-stall 同步，jest 會檢查兩邊一致）。兩邊看到的場地與清單完全相同：SQL 測試先在交易裡把其他場地都標成已刪除（結束時 rollback），jest 只把這些場地與清單交給 searchStallItemsLocal。venues[].key、lists[].key 是案例裡的代號；lists[].venue 是所屬場地的代號；deleted＝已刪除（deleted_at 不是 null）；recruitments＝招商（寫法同 find_cases.json，沒寫＝沒有招商），expected＝那個場地的招商狀態與最後一天；description＝場地說明。queries[].params 用 DB 的參數名稱，沒寫 p_county_code＝全國、沒寫 p_limit＝DB 預設 30（App 也不送）；jest 另外檢查 App 送出的參數就是這一組。queries[].expected 每組是 total、recruiting（現在能報名的有幾個，算整組）與 venues：[場地代號, 決定結果的清單代號, 符合的攤數, 符合的營業項目 [原文, 攤數]]（依序）；coverage 是 [縣市代碼, 有清單的場地數]（不受縣市條件影響）。queries[].error 是 DB 回 PT400 的訊息（App 的 checkStallSearchInput 一字不差）。要防的情況：同一場地多份清單時「判斷得出來的優先、日期新的優先、同一天有人賣優先、再來逐攤清單、最後依 id」（V05、V06、V07、V08、V09、V10、V11）；名稱與營業項目依字碼排序（PostgreSQL C collation）：「攤位案例 子」與「攤位案例丑」在 glibc en_US 會忽略空白而對調，「（」U+FF08 與「𠀋」U+2000B、「Ｑ」U+FF31 與「𠀋」在 JS 直接用 < 比較（UTF-16）會對調；全形英文與大小寫、台／臺、空白與標點都正規化後比對；草稿、已歇業、已刪除的場地不算（也不算進 coverage），暫停營業的算；沒有寫到、看不出來的，現在能報名的排最前面、快截止的先（V21、V03；V08、V09），同一天截止再依攤數（V02、V01、V08；照名稱是 V01 先），有人賣的照舊依攤數（V06 不能報名，排第一）；暫停營業的（V05，截止日比誰都早）、過了截止日的（V07）不算能報名；原文 100 字與正規化後 40 字的邊界。清單的資料日期不影響結果，招商的截止日不是 2020 年就是 2099 年：哪一天跑都一樣。",
  "venues": [
    {
      "key": "V01",
      "id": "5a11e000-0000-4000-8000-000000000001",
      "name": "攤位案例夜市甲",
      "district_code": "66000010",
      "status": "published",
      "recruitments": [{"status": "open", "deadline_at": "2099-06-30T09:00:00Z"}],
      "expected": {"recruitment_status": "open", "recruitment_last_day": "2099-06-30"}
    },
    {
      "key": "V02",
      "id": "5a11e000-0000-4000-8000-000000000002",
      "name": "攤位案例市場乙",
      "district_code": "66000020",
      "status": "published",
      "recruitments": [
        {"status": "full"},
        {"status": "open", "deadline_at": "2099-06-30T09:00:00Z"},
        {"status": "not_announced"}
      ],
      "expected": {"recruitment_status": "open", "recruitment_last_day": "2099-06-30"}
    },
    {
      "key": "V03",
      "id": "5a11e000-0000-4000-8000-000000000003",
      "name": "攤位案例市場丙",
      "district_code": "66000030",
      "status": "published",
      "recruitments": [{"status": "always_open"}],
      "expected": {"recruitment_status": "always_open", "recruitment_last_day": null},
      "description": "改建中，攤位先搬到旁邊的中繼市場。"
    },
    {
      "key": "V04",
      "id": "5a11e000-0000-4000-8000-000000000004",
      "name": "攤位案例夜市丁",
      "district_code": "67000010",
      "status": "published"
    },
    {
      "key": "V05",
      "id": "5a11e000-0000-4000-8000-000000000005",
      "name": "攤位案例夜市戊",
      "district_code": "67000020",
      "status": "temporarily_closed",
      "recruitments": [{"status": "open", "deadline_at": "2099-01-31T09:00:00Z"}],
      "expected": {"recruitment_status": "open", "recruitment_last_day": "2099-01-31"}
    },
    {
      "key": "V06",
      "id": "5a11e000-0000-4000-8000-000000000006",
      "name": "攤位案例市場己",
      "district_code": "63000010",
      "status": "published"
    },
    {
      "key": "V07",
      "id": "5a11e000-0000-4000-8000-000000000007",
      "name": "攤位案例市場庚",
      "district_code": "63000020",
      "status": "published",
      "recruitments": [{"status": "open", "deadline_at": "2020-01-01T09:00:00Z"}],
      "expected": {"recruitment_status": "closed", "recruitment_last_day": null}
    },
    {
      "key": "V08",
      "id": "5a11e000-0000-4000-8000-000000000008",
      "name": "攤位案例市場辛",
      "district_code": "63000010",
      "status": "published",
      "recruitments": [
        {"status": "open"},
        {"status": "open", "deadline_at": "2099-12-31T09:00:00Z"},
        {"status": "open", "deadline_at": "2099-06-30T16:00:00Z"}
      ],
      "expected": {"recruitment_status": "open", "recruitment_last_day": "2099-06-30"}
    },
    {
      "key": "V09",
      "id": "5a11e000-0000-4000-8000-000000000009",
      "name": "攤位案例夜市壬",
      "district_code": "67000010",
      "status": "published",
      "recruitments": [{"status": "always_open"}, {"status": "closed"}],
      "expected": {"recruitment_status": "always_open", "recruitment_last_day": null}
    },
    {
      "key": "V10",
      "id": "5a11e000-0000-4000-8000-000000000010",
      "name": "攤位案例（甲）",
      "district_code": "66000010",
      "status": "published"
    },
    {
      "key": "V11",
      "id": "5a11e000-0000-4000-8000-000000000011",
      "name": "攤位案例𠀋",
      "district_code": "66000020",
      "status": "published"
    },
    {
      "key": "V12",
      "id": "5a11e000-0000-4000-8000-000000000012",
      "name": "攤位案例草稿",
      "district_code": "66000010",
      "status": "draft"
    },
    {
      "key": "V13",
      "id": "5a11e000-0000-4000-8000-000000000013",
      "name": "攤位案例歇業",
      "district_code": "66000020",
      "status": "permanently_closed"
    },
    {
      "key": "V14",
      "id": "5a11e000-0000-4000-8000-000000000014",
      "name": "攤位案例刪除",
      "district_code": "66000030",
      "status": "published",
      "deleted": true
    },
    {
      "key": "V15",
      "id": "5a11e000-0000-4000-8000-000000000015",
      "name": "攤位案例 子",
      "district_code": "63000020",
      "status": "published",
      "recruitments": [{"status": "full"}, {"status": "not_announced"}],
      "expected": {"recruitment_status": "not_announced", "recruitment_last_day": null}
    },
    {
      "key": "V16",
      "id": "5a11e000-0000-4000-8000-000000000016",
      "name": "攤位案例丑",
      "district_code": "63000010",
      "status": "published"
    },
    {
      "key": "V17",
      "id": "5a11e000-0000-4000-8000-000000000017",
      "name": "攤位案例沒有清單甲",
      "district_code": "66000010",
      "status": "published"
    },
    {
      "key": "V18",
      "id": "5a11e000-0000-4000-8000-000000000018",
      "name": "攤位案例沒有清單乙",
      "district_code": "10007010",
      "status": "published"
    },
    {
      "key": "V19",
      "id": "5a11e000-0000-4000-8000-000000000019",
      "name": "攤位案例暫停沒清單",
      "district_code": "10007020",
      "status": "temporarily_closed"
    },
    {
      "key": "V20",
      "id": "5a11e000-0000-4000-8000-000000000020",
      "name": "攤位案例草稿沒清單",
      "district_code": "10007010",
      "status": "draft"
    },
    {
      "key": "V21",
      "id": "5a11e000-0000-4000-8000-000000000021",
      "name": "攤位案例招商中",
      "district_code": "67000020",
      "status": "published",
      "recruitments": [
        {
          "status": "open",
          "apply_from": "2020-01-01",
          "apply_until": "2100-01-01"
        }
      ],
      "expected": {"recruitment_status": "open", "recruitment_last_day": "2099-12-31"}
    }
  ],
  "lists": [
    {
      "key": "L01",
      "venue": "V01",
      "id": "5a11e000-0000-4000-9000-000000000001",
      "kind": "items",
      "is_complete": true,
      "as_of": "2024-05-01",
      "total_stalls": 14,
      "vacant_stalls": 1,
      "items": [
        ["雞排", 3],
        ["地瓜球", 2],
        ["珍珠奶茶", 2],
        ["臭豆腐", 2],
        ["黃金地瓜球", 1],
        ["Ｑ地瓜球", 1],
        ["𠀋地瓜球", 1],
        ["台式香腸", 1],
        ["烤玉米", 1]
      ]
    },
    {
      "key": "L02",
      "venue": "V02",
      "id": "5a11e000-0000-4000-9000-000000000002",
      "kind": "items",
      "is_complete": true,
      "as_of": "2018-04-09",
      "total_stalls": 17,
      "vacant_stalls": 2,
      "items": [["蔬菜", 6], ["水果", 4], ["豬肉", 3], ["魚貨", 2], ["麵食", 2]]
    },
    {
      "key": "L03",
      "venue": "V03",
      "id": "5a11e000-0000-4000-9000-000000000003",
      "kind": "categories",
      "is_complete": true,
      "as_of": "2025-06-30",
      "total_stalls": 40,
      "vacant_stalls": null,
      "items": [["蔬菜", 12], ["熟食", 9], ["水果", 8]]
    },
    {
      "key": "L04",
      "venue": "V04",
      "id": "5a11e000-0000-4000-9000-000000000004",
      "kind": "items",
      "is_complete": false,
      "as_of": "2024-08-01",
      "total_stalls": 3,
      "vacant_stalls": null,
      "items": [["蚵仔煎", 1], ["大腸包小腸", 1], ["芒果冰", 1]]
    },
    {
      "key": "L05a",
      "venue": "V05",
      "id": "5a11e000-0000-4000-9000-000000000051",
      "kind": "items",
      "is_complete": true,
      "as_of": "2018-01-01",
      "total_stalls": 2,
      "vacant_stalls": null,
      "items": [["Ｑ哥地瓜球", 1], ["烤玉米", 1]]
    },
    {
      "key": "L05b",
      "venue": "V05",
      "id": "5a11e000-0000-4000-9000-000000000052",
      "kind": "items",
      "is_complete": true,
      "as_of": "2025-01-01",
      "total_stalls": 3,
      "vacant_stalls": 0,
      "items": [["烤玉米", 2], ["滷味", 1]]
    },
    {
      "key": "L06a",
      "venue": "V06",
      "id": "5a11e000-0000-4000-9000-000000000061",
      "kind": "categories",
      "is_complete": true,
      "as_of": "2025-12-18",
      "total_stalls": 50,
      "vacant_stalls": null,
      "items": [["蔬菜", 30], ["水產", 10]]
    },
    {
      "key": "L06b",
      "venue": "V06",
      "id": "5a11e000-0000-4000-9000-000000000062",
      "kind": "items",
      "is_complete": true,
      "as_of": "2018-06-01",
      "total_stalls": 5,
      "vacant_stalls": null,
      "items": [["地瓜球", 1], ["其他", 4]]
    },
    {
      "key": "L07a",
      "venue": "V07",
      "id": "5a11e000-0000-4000-9000-000000000071",
      "kind": "categories",
      "is_complete": true,
      "as_of": "2020-03-03",
      "total_stalls": 9,
      "vacant_stalls": null,
      "items": [["蔬菜", 5], ["水產", 2]]
    },
    {
      "key": "L07b",
      "venue": "V07",
      "id": "5a11e000-0000-4000-9000-000000000072",
      "kind": "items",
      "is_complete": true,
      "as_of": "2020-03-03",
      "total_stalls": 5,
      "vacant_stalls": null,
      "items": [["水果", 2], ["小吃", 3]]
    },
    {
      "key": "L08a",
      "venue": "V08",
      "id": "5a11e000-0000-4000-9000-000000000081",
      "kind": "categories",
      "is_complete": true,
      "as_of": "2021-01-01",
      "total_stalls": 7,
      "vacant_stalls": null,
      "items": [["蔬菜", 7]]
    },
    {
      "key": "L08b",
      "venue": "V08",
      "id": "5a11e000-0000-4000-9000-000000000082",
      "kind": "items",
      "is_complete": true,
      "as_of": "2021-01-01",
      "total_stalls": 1,
      "vacant_stalls": null,
      "items": [["有機蔬菜", 1]]
    },
    {
      "key": "L09a",
      "venue": "V09",
      "id": "5a11e000-0000-4000-9000-000000000092",
      "kind": "items",
      "is_complete": true,
      "as_of": "2022-02-02",
      "total_stalls": 2,
      "vacant_stalls": null,
      "items": [["雞排", 2]]
    },
    {
      "key": "L09b",
      "venue": "V09",
      "id": "5a11e000-0000-4000-9000-000000000091",
      "kind": "items",
      "is_complete": true,
      "as_of": "2022-02-02",
      "total_stalls": 1,
      "vacant_stalls": null,
      "items": [["雞排", 1]]
    },
    {
      "key": "L10a",
      "venue": "V10",
      "id": "5a11e000-0000-4000-9000-0000000000a1",
      "kind": "categories",
      "is_complete": true,
      "as_of": "2019-01-01",
      "total_stalls": 3,
      "vacant_stalls": null,
      "items": [["蔬菜", 3]]
    },
    {
      "key": "L10b",
      "venue": "V10",
      "id": "5a11e000-0000-4000-9000-0000000000a2",
      "kind": "items",
      "is_complete": false,
      "as_of": "2023-01-01",
      "total_stalls": 1,
      "vacant_stalls": null,
      "items": [["蔬菜", 1]]
    },
    {
      "key": "L11a",
      "venue": "V11",
      "id": "5a11e000-0000-4000-9000-0000000000b1",
      "kind": "categories",
      "is_complete": true,
      "as_of": "2023-05-05",
      "total_stalls": 4,
      "vacant_stalls": null,
      "items": [["熟食", 4]]
    },
    {
      "key": "L11b",
      "venue": "V11",
      "id": "5a11e000-0000-4000-9000-0000000000b2",
      "kind": "items",
      "is_complete": false,
      "as_of": "2023-05-05",
      "total_stalls": 1,
      "vacant_stalls": null,
      "items": [["熟食", 1]]
    },
    {
      "key": "L12",
      "venue": "V12",
      "id": "5a11e000-0000-4000-9000-0000000000c1",
      "kind": "items",
      "is_complete": true,
      "as_of": "2024-01-01",
      "total_stalls": 5,
      "vacant_stalls": null,
      "items": [["地瓜球", 5]]
    },
    {
      "key": "L13",
      "venue": "V13",
      "id": "5a11e000-0000-4000-9000-0000000000c2",
      "kind": "items",
      "is_complete": true,
      "as_of": "2024-01-01",
      "total_stalls": 5,
      "vacant_stalls": null,
      "items": [["地瓜球", 5]]
    },
    {
      "key": "L14",
      "venue": "V14",
      "id": "5a11e000-0000-4000-9000-0000000000c3",
      "kind": "items",
      "is_complete": true,
      "as_of": "2024-01-01",
      "total_stalls": 5,
      "vacant_stalls": null,
      "items": [["地瓜球", 5]]
    },
    {
      "key": "L15",
      "venue": "V15",
      "id": "5a11e000-0000-4000-9000-0000000000d1",
      "kind": "items",
      "is_complete": true,
      "as_of": "2019-09-09",
      "total_stalls": 8,
      "vacant_stalls": null,
      "items": [["蔬菜", 4], ["水果", 4]]
    },
    {
      "key": "L16",
      "venue": "V16",
      "id": "5a11e000-0000-4000-9000-0000000000d2",
      "kind": "items",
      "is_complete": true,
      "as_of": "2019-09-09",
      "total_stalls": 8,
      "vacant_stalls": null,
      "items": [["豬肉", 5], ["雞肉", 3]]
    },
    {
      "key": "L21",
      "venue": "V21",
      "id": "5a11e000-0000-4000-9000-000000000099",
      "kind": "categories",
      "is_complete": true,
      "as_of": "2024-12-18",
      "total_stalls": 6,
      "vacant_stalls": null,
      "items": [["熟食", 6]]
    }
  ],
  "queries": [
    {
      "name": "地瓜球：全國",
      "params": {"p_query": "地瓜球"},
      "expected": {
        "sold": {
          "total": 2,
          "recruiting": 1,
          "venues": [
            [
              "V01",
              "L01",
              5,
              [["地瓜球", 2], ["黃金地瓜球", 1], ["Ｑ地瓜球", 1], ["𠀋地瓜球", 1]]
            ],
            [
              "V06",
              "L06b",
              1,
              [["地瓜球", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 7,
          "recruiting": 3,
          "venues": [
            ["V02", "L02", 0, []],
            ["V08", "L08b", 0, []],
            ["V09", "L09b", 0, []],
            ["V15", "L15", 0, []],
            ["V16", "L16", 0, []],
            ["V07", "L07b", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []],
            ["V04", "L04", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "地瓜球：臺中市",
      "params": {"p_query": "地瓜球", "p_county_code": "66000"},
      "expected": {
        "sold": {
          "total": 1,
          "recruiting": 1,
          "venues": [
            [
              "V01",
              "L01",
              5,
              [["地瓜球", 2], ["黃金地瓜球", 1], ["Ｑ地瓜球", 1], ["𠀋地瓜球", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 1,
          "recruiting": 1,
          "venues": [
            ["V02", "L02", 0, []]
          ]
        },
        "unknown": {
          "total": 3,
          "recruiting": 1,
          "venues": [
            ["V03", "L03", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 1,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "地瓜球：每組 1 個",
      "params": {"p_query": "地瓜球", "p_limit": 1},
      "expected": {
        "sold": {
          "total": 2,
          "recruiting": 1,
          "venues": [
            [
              "V01",
              "L01",
              5,
              [["地瓜球", 2], ["黃金地瓜球", 1], ["Ｑ地瓜球", 1], ["𠀋地瓜球", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 7,
          "recruiting": 3,
          "venues": [
            ["V02", "L02", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "空白與標點不影響：地瓜 球！（臺南市）",
      "params": {"p_query": "地瓜 球！", "p_county_code": "67000"},
      "expected": {
        "sold": {"total": 0, "recruiting": 0, "venues": []},
        "not_listed": {
          "total": 2,
          "recruiting": 1,
          "venues": [
            ["V09", "L09b", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 2,
          "recruiting": 1,
          "venues": [
            ["V21", "L21", 0, []],
            ["V04", "L04", 0, []]
          ]
        },
        "no_data": 0,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "原文剛好 100 字（正規化後 3 字）",
      "params": {
        "p_query": "地瓜球！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！！"
      },
      "expected": {
        "sold": {
          "total": 2,
          "recruiting": 1,
          "venues": [
            [
              "V01",
              "L01",
              5,
              [["地瓜球", 2], ["黃金地瓜球", 1], ["Ｑ地瓜球", 1], ["𠀋地瓜球", 1]]
            ],
            [
              "V06",
              "L06b",
              1,
              [["地瓜球", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 7,
          "recruiting": 3,
          "venues": [
            ["V02", "L02", 0, []],
            ["V08", "L08b", 0, []],
            ["V09", "L09b", 0, []],
            ["V15", "L15", 0, []],
            ["V16", "L16", 0, []],
            ["V07", "L07b", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []],
            ["V04", "L04", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "蔬菜：分類攤數也算有人賣",
      "params": {"p_query": "蔬菜"},
      "expected": {
        "sold": {
          "total": 7,
          "recruiting": 3,
          "venues": [
            [
              "V06",
              "L06a",
              30,
              [["蔬菜", 30]]
            ],
            [
              "V03",
              "L03",
              12,
              [["蔬菜", 12]]
            ],
            [
              "V02",
              "L02",
              6,
              [["蔬菜", 6]]
            ],
            [
              "V07",
              "L07a",
              5,
              [["蔬菜", 5]]
            ],
            [
              "V15",
              "L15",
              4,
              [["蔬菜", 4]]
            ],
            [
              "V08",
              "L08b",
              1,
              [["有機蔬菜", 1]]
            ],
            [
              "V10",
              "L10b",
              1,
              [["蔬菜", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 4,
          "recruiting": 2,
          "venues": [
            ["V01", "L01", 0, []],
            ["V09", "L09b", 0, []],
            ["V16", "L16", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 3,
          "recruiting": 1,
          "venues": [
            ["V21", "L21", 0, []],
            ["V04", "L04", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "烤玉米：同一場地兩份都有，以新的為準",
      "params": {"p_query": "烤玉米"},
      "expected": {
        "sold": {
          "total": 2,
          "recruiting": 1,
          "venues": [
            [
              "V05",
              "L05b",
              2,
              [["烤玉米", 2]]
            ],
            [
              "V01",
              "L01",
              1,
              [["烤玉米", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 7,
          "recruiting": 3,
          "venues": [
            ["V02", "L02", 0, []],
            ["V08", "L08b", 0, []],
            ["V09", "L09b", 0, []],
            ["V15", "L15", 0, []],
            ["V16", "L16", 0, []],
            ["V06", "L06b", 0, []],
            ["V07", "L07b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []],
            ["V04", "L04", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "雞排：每組 2 個",
      "params": {"p_query": "雞排", "p_limit": 2},
      "expected": {
        "sold": {
          "total": 2,
          "recruiting": 2,
          "venues": [
            [
              "V01",
              "L01",
              3,
              [["雞排", 3]]
            ],
            [
              "V09",
              "L09b",
              1,
              [["雞排", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 7,
          "recruiting": 2,
          "venues": [
            ["V02", "L02", 0, []],
            ["V08", "L08b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "全形英文與大小寫：q地瓜",
      "params": {"p_query": "q地瓜"},
      "expected": {
        "sold": {
          "total": 1,
          "recruiting": 1,
          "venues": [
            [
              "V01",
              "L01",
              1,
              [["Ｑ地瓜球", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 8,
          "recruiting": 3,
          "venues": [
            ["V02", "L02", 0, []],
            ["V08", "L08b", 0, []],
            ["V09", "L09b", 0, []],
            ["V15", "L15", 0, []],
            ["V16", "L16", 0, []],
            ["V06", "L06b", 0, []],
            ["V07", "L07b", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []],
            ["V04", "L04", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "台／臺互通：臺式香腸",
      "params": {"p_query": "臺式香腸"},
      "expected": {
        "sold": {
          "total": 1,
          "recruiting": 1,
          "venues": [
            [
              "V01",
              "L01",
              1,
              [["台式香腸", 1]]
            ]
          ]
        },
        "not_listed": {
          "total": 8,
          "recruiting": 3,
          "venues": [
            ["V02", "L02", 0, []],
            ["V08", "L08b", 0, []],
            ["V09", "L09b", 0, []],
            ["V15", "L15", 0, []],
            ["V16", "L16", 0, []],
            ["V06", "L06b", 0, []],
            ["V07", "L07b", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []],
            ["V04", "L04", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "小吃",
      "params": {"p_query": "小吃"},
      "expected": {
        "sold": {
          "total": 1,
          "recruiting": 0,
          "venues": [
            [
              "V07",
              "L07b",
              3,
              [["小吃", 3]]
            ]
          ]
        },
        "not_listed": {
          "total": 8,
          "recruiting": 4,
          "venues": [
            ["V02", "L02", 0, []],
            ["V01", "L01", 0, []],
            ["V08", "L08b", 0, []],
            ["V09", "L09b", 0, []],
            ["V15", "L15", 0, []],
            ["V16", "L16", 0, []],
            ["V06", "L06b", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []],
            ["V04", "L04", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "沒有清單的縣市：彰化縣",
      "params": {"p_query": "珍珠奶茶", "p_county_code": "10007"},
      "expected": {
        "sold": {"total": 0, "recruiting": 0, "venues": []},
        "not_listed": {"total": 0, "recruiting": 0, "venues": []},
        "unknown": {"total": 0, "recruiting": 0, "venues": []},
        "no_data": 2,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "正規化後剛好 40 字",
      "params": {"p_query": "地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地"},
      "expected": {
        "sold": {"total": 0, "recruiting": 0, "venues": []},
        "not_listed": {
          "total": 9,
          "recruiting": 4,
          "venues": [
            ["V02", "L02", 0, []],
            ["V01", "L01", 0, []],
            ["V08", "L08b", 0, []],
            ["V09", "L09b", 0, []],
            ["V15", "L15", 0, []],
            ["V16", "L16", 0, []],
            ["V06", "L06b", 0, []],
            ["V07", "L07b", 0, []],
            ["V05", "L05b", 0, []]
          ]
        },
        "unknown": {
          "total": 5,
          "recruiting": 2,
          "venues": [
            ["V21", "L21", 0, []],
            ["V03", "L03", 0, []],
            ["V04", "L04", 0, []],
            ["V10", "L10b", 0, []],
            ["V11", "L11b", 0, []]
          ]
        },
        "no_data": 3,
        "coverage": [["63000", 5], ["66000", 5], ["67000", 4]]
      }
    },
    {
      "name": "錯誤：空字串",
      "params": {"p_query": ""},
      "error": "請輸入要查的營業項目（例：地瓜球）"
    },
    {
      "name": "錯誤：只有標點",
      "params": {"p_query": "、。！"},
      "error": "請輸入要查的營業項目（例：地瓜球）"
    },
    {
      "name": "錯誤：正規化後 41 字",
      "params": {"p_query": "地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地"},
      "error": "營業項目最長 40 字，請寫短一點（例：地瓜球）"
    },
    {
      "name": "錯誤：原文 101 字",
      "params": {
        "p_query": "地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地地"
      },
      "error": "要查的營業項目請寫 1–100 字"
    },
    {
      "name": "錯誤：縣市代碼 4 碼",
      "params": {"p_query": "地瓜球", "p_county_code": "6600"},
      "error": "縣市代碼不對"
    },
    {
      "name": "錯誤：縣市代碼不存在",
      "params": {"p_query": "地瓜球", "p_county_code": "99999"},
      "error": "縣市代碼不對"
    },
    {
      "name": "錯誤：每組 0 個",
      "params": {"p_query": "地瓜球", "p_limit": 0},
      "error": "每組一次列 1–50 個場地"
    },
    {
      "name": "錯誤：每組 51 個",
      "params": {"p_query": "地瓜球", "p_limit": 51},
      "error": "每組一次列 1–50 個場地"
    }
  ]
}
$cases$::jsonb as doc;
-- <<< stall_search_cases.json

-- 只留案例的場地：既有場地（seed 的示意資料）在交易裡標成已刪除
update public.venues set deleted_at = pg_catalog.now() where deleted_at is null;

create temporary table stall_case_venues on commit drop as
select v ->> 'key' as key, (v ->> 'id')::uuid as venue_id, v as doc
  from stall_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'venues') as v;

create temporary table stall_case_lists on commit drop as
select l ->> 'key' as key, l ->> 'venue' as venue_key, (l ->> 'id')::uuid as list_id, l as doc
  from stall_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'lists') as l;

create temporary table stall_case_queries on commit drop as
select q.ord::integer as query_no, q.e ->> 'name' as name, q.e -> 'params' as params,
       q.e -> 'expected' as expected, q.e ->> 'error' as error
  from stall_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'queries') with ordinality as q(e, ord);

-- ---------------------------------------------------------------------
-- 建資料（postgres 身分，交易結束後回復）
-- ---------------------------------------------------------------------
do $$
declare
  v_source uuid;
  c record;
begin
  insert into public.data_sources (kind, title) values ('other', '測試：我要賣什麼共用案例') returning id into v_source;

  -- 位置不影響這個查詢：都放同一點，行政區人工指定（district_source = manual，不會被位置改掉）
  insert into public.venues (id, name, description, venue_kind, legal_basis, location, location_method, district_code, district_source, status)
  select sv.venue_id, sv.doc ->> 'name', sv.doc ->> 'description', 'other', 'public_market',
         extensions.st_setsrid(extensions.st_makepoint(120.68, 24.14), 4326)::extensions.geography,
         'pin', sv.doc ->> 'district_code', 'manual', (sv.doc ->> 'status')::public.venue_status
    from stall_case_venues sv;

  for c in select l.*, v.venue_id from stall_case_lists l join stall_case_venues v on v.key = l.venue_key loop
    insert into public.venue_stall_lists
      (id, venue_id, source_id, dataset_url, kind, is_complete, as_of, total_stalls, vacant_stalls)
    values (c.list_id, c.venue_id, v_source, 'https://example.org/stall-cases/' || c.key,
            (c.doc ->> 'kind')::public.stall_list_kind, (c.doc -> 'is_complete')::boolean, (c.doc ->> 'as_of')::date,
            (c.doc ->> 'total_stalls')::integer, (c.doc ->> 'vacant_stalls')::integer);
    insert into public.venue_stall_list_items (list_id, label, stall_count)
    select c.list_id, it ->> 0, (it ->> 1)::integer
      from pg_catalog.jsonb_array_elements(c.doc -> 'items') as it;
  end loop;

  insert into public.recruitments (venue_id, status, apply_window, deadline_at)
  select sv.venue_id, (r ->> 'status')::public.recruitment_status,
         case when r ? 'apply_from' or r ? 'apply_until'
              then daterange((r ->> 'apply_from')::date, (r ->> 'apply_until')::date) end,
         (r ->> 'deadline_at')::timestamptz
    from stall_case_venues sv
   cross join lateral pg_catalog.jsonb_array_elements(sv.doc -> 'recruitments') as r;

  -- 已刪除的案例場地：清單照樣建好，再把場地標成刪除（測「刪除的不算」）
  update public.venues v set deleted_at = pg_catalog.now()
    from stall_case_venues sv
   where sv.venue_id = v.id and (sv.doc -> 'deleted') = 'true'::jsonb;

  -- 防止「沒建到資料＝全部通過」，也確認示意資料真的不在了
  assert (select count(*) from public.venues where deleted_at is null)
         = (select count(*) from stall_case_venues where not (doc ? 'deleted')),
    '未刪除的場地應該只剩案例的場地';
  assert (select count(*) from stall_case_venues) >= 15, '案例場地太少（JSON 沒有正確嵌入？）';
  assert (select count(*) from public.venue_stall_lists l join stall_case_lists cl on cl.list_id = l.id) >= 20,
    '案例清單太少（JSON 沒有正確嵌入？）';
  assert (select count(distinct sv.doc -> 'expected' -> 'recruitment_status') from stall_case_venues sv) >= 4,
    '案例的招商狀態太少（JSON 沒有正確嵌入？）';
end
$$;

grant select on stall_cases_doc, stall_case_venues, stall_case_lists, stall_case_queries to anon;

set local role anon;

-- ---------------------------------------------------------------------
-- 1. 成功的查詢：結果（轉成案例的寫法）＝expected
-- ---------------------------------------------------------------------
do $$
declare
  q record;
  v_res jsonb;
  v_got jsonb;
  v_bad text;
  v_n integer := 0;
begin
  for q in select * from stall_case_queries where error is null order by query_no loop
    -- 沒寫 p_limit＝不傳（DB 預設 30）；沒寫 p_county_code＝null（全國）
    if q.params ? 'p_limit' then
      v_res := public.search_stall_items(q.params ->> 'p_query', q.params ->> 'p_county_code', (q.params ->> 'p_limit')::integer);
    else
      v_res := public.search_stall_items(q.params ->> 'p_query', q.params ->> 'p_county_code');
    end if;

    -- 每個場地物件剛好有約定的欄位（App 的 mapper 照這個讀），而且和資料表一致
    select pg_catalog.string_agg(coalesce(x.v ->> 'name', '?'), '、') into v_bad
      from pg_catalog.jsonb_array_elements(
             (v_res -> 'sold' -> 'venues') || (v_res -> 'not_listed' -> 'venues') || (v_res -> 'unknown' -> 'venues')) as x(v)
      left join public.venues t on t.id = (x.v ->> 'venue_id')::uuid
      left join public.v_venue_cards card on card.id = t.id
      left join stall_case_venues sv on sv.venue_id = t.id
     where t.id is null
        or (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(x.v) as k)
           <> array['description', 'district_code', 'is_demo', 'list', 'matched_items', 'matched_stalls', 'name',
                    'recruitment_last_day', 'recruitment_status', 'short_id', 'status', 'venue_id']
        or (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(x.v -> 'list') as k)
           <> array['as_of', 'is_complete', 'kind', 'total_stalls', 'vacant_stalls']
        or (x.v ->> 'short_id') is distinct from t.short_id
        or (x.v ->> 'name') is distinct from t.name
        or (x.v ->> 'district_code') is distinct from t.district_code
        or (x.v ->> 'status') is distinct from t.status::text
        or (x.v -> 'is_demo') is distinct from pg_catalog.to_jsonb(t.is_demo)
        or (x.v ->> 'description') is distinct from (sv.doc ->> 'description')
        or (x.v ->> 'recruitment_status') is distinct from card.recruitment_status::text
        or (x.v ->> 'recruitment_status') is distinct from (sv.doc -> 'expected' ->> 'recruitment_status')
        or (x.v ->> 'recruitment_last_day') is distinct from card.recruitment_last_day::text
        or (x.v ->> 'recruitment_last_day') is distinct from (sv.doc -> 'expected' ->> 'recruitment_last_day');
    assert v_bad is null, format('查詢 %s「%s」回傳的場地欄位不對：%s', q.query_no, q.name, v_bad);

    -- 轉成案例的寫法：[場地代號, 清單代號（用種類、完整、日期、總攤數、空攤數對）, 符合攤數, [[原文, 攤數]…]]
    select pg_catalog.jsonb_object_agg(g.k, pg_catalog.jsonb_build_object(
             'total', v_res -> g.k -> 'total',
             'recruiting', v_res -> g.k -> 'recruiting',
             'venues', coalesce((
               select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
                        coalesce(cv.key, '（不是案例的場地）'),
                        coalesce((select cl.key from stall_case_lists cl
                                   where cl.venue_key = cv.key
                                     and cl.doc -> 'kind' = x.v -> 'list' -> 'kind'
                                     and cl.doc -> 'is_complete' = x.v -> 'list' -> 'is_complete'
                                     and cl.doc -> 'as_of' = x.v -> 'list' -> 'as_of'
                                     and cl.doc -> 'total_stalls' = x.v -> 'list' -> 'total_stalls'
                                     and cl.doc -> 'vacant_stalls' = x.v -> 'list' -> 'vacant_stalls'), '（對不到清單）'),
                        x.v -> 'matched_stalls',
                        (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(m.e -> 'label', m.e -> 'stall_count')
                                                              order by m.o), '[]'::jsonb)
                           from pg_catalog.jsonb_array_elements(x.v -> 'matched_items') with ordinality as m(e, o)))
                      order by x.o)
                 from pg_catalog.jsonb_array_elements(v_res -> g.k -> 'venues') with ordinality as x(v, o)
                 left join stall_case_venues cv on cv.venue_id = (x.v ->> 'venue_id')::uuid), '[]'::jsonb)))
      into v_got
      from pg_catalog.unnest(array['sold', 'not_listed', 'unknown']) as g(k);

    v_got := v_got || pg_catalog.jsonb_build_object(
      'no_data', v_res -> 'no_data',
      'coverage', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(c.e -> 'county_code', c.e -> 'venues') order by c.o)
          from pg_catalog.jsonb_array_elements(v_res -> 'coverage') with ordinality as c(e, o)), '[]'::jsonb));

    assert v_got = q.expected,
      format('查詢 %s「%s」應為 %s，實際 %s', q.query_no, q.name, q.expected, v_got);
    v_n := v_n + 1;
  end loop;
  -- 防止 JSON 解析成空表時「沒有斷言＝通過」
  assert v_n >= 10, '共用案例成功的查詢只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';
end
$$;

-- ---------------------------------------------------------------------
-- 2. 錯誤的查詢：PT400＋同一句訊息
-- ---------------------------------------------------------------------
do $$
declare
  q record;
  v_state text;
  v_msg text;
  v_n integer := 0;
begin
  for q in select * from stall_case_queries where error is not null order by query_no loop
    v_state := null;
    v_msg := null;
    begin
      if q.params ? 'p_limit' then
        perform public.search_stall_items(q.params ->> 'p_query', q.params ->> 'p_county_code', (q.params ->> 'p_limit')::integer);
      else
        perform public.search_stall_items(q.params ->> 'p_query', q.params ->> 'p_county_code');
      end if;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    end;
    assert v_state = 'PT400' and v_msg = q.error,
      format('查詢 %s「%s」應回 PT400「%s」，實際 %s「%s」', q.query_no, q.name, q.error,
             coalesce(v_state, '（沒有錯誤）'), coalesce(v_msg, ''));
    v_n := v_n + 1;
  end loop;
  assert v_n >= 5, '共用案例的錯誤查詢只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';
end
$$;

reset role;
rollback;
\o
