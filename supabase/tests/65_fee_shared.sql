-- =====================================================================
-- 測試 65：攤位費每營業日估算——前端與 DB 共用案例（對抗式審查 ADV-03 防漂移）
--          ＋ migration 20261201000002_fee_estimate_rule（保守規則：任一租金無法換算 → 估算為 null；
--            has_commission = 有以百分比計價的 commission 組成）
--
--   案例在 src/lib/__tests__/fixtures/fee_cases.json；下方標記之間的區塊由
--   scripts/db/gen-fee-cases.mjs 產生（npm run db:gen-fee），jest（src/lib/__tests__/feeShared.test.ts）
--   會檢查它與 JSON 原文一致，並用同一份案例跑 src/lib/fee.ts 與 src/lib/findVenues.ts。
--   標記以外的部分是手寫的，可以直接修改。
--
--   每個案例建成一個場地：全部放在和平區（66000290，手動指定行政區；示意資料沒有這一區的場地），
--   方案與時段的有效期間照案例（沒寫＝不限）。之後以 anon 身分比對：
--     1. 每個方案：stall_fee_daily_estimate 的 min／max／blocked_by，v_stall_fee_plan_summary 的估算與 has_commission
--     2. 每個場地：venue_daily_fee_range 與 find_venues 回傳的 daily_fee_min／max、has_commission
--     3. find_venues 的費用上限：一組上限各自回傳的場地，與案例期望值算出來的集合相同（Mock 與 SQL 回傳相同場地）
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);

-- >>> fee_cases.json
-- 由 scripts/db/gen-fee-cases.mjs 從 src/lib/__tests__/fixtures/fee_cases.json 產生，勿手改（改 JSON 後執行 npm run db:gen-fee）
create temporary table fee_cases on commit drop as
select o.ord::integer as case_no, o.c ->> 'name' as name, o.c as doc
  from pg_catalog.jsonb_array_elements($cases$
{
  "$comment": "攤位費每營業日估算：前端（src/lib/fee.ts summarizeFeePlan／planHasCommission、src/lib/findVenues.ts venueDailyFee／findVenues）與 DB（public.stall_fee_daily_estimate、v_stall_fee_plan_summary、venue_daily_fee_range、find_venues）共用的測試案例（對抗式審查 ADV-03 防漂移）。jest：src/lib/__tests__/feeShared.test.ts；SQL：supabase/tests/65_fee_shared.sql（改完本檔執行 npm run db:gen-fee 同步，jest 會檢查兩邊一致）。規則（創辦人已核准的保守規則）：任一租金項目無法換算每營業日（按檔、一次性、按度、按燈或按營業額比例）→ 估算為 null（blocked = rent_not_convertible），不用清潔費等小項湊出估算；沒有任何可換算的定期費用 → null（no_recurring_fee）；需要每月營業日但推算不出 → null（operating_days_unknown）；判斷順序依此；租金無法換算時 expected.reason 是兩邊都要一字不差的說明（同一方案有多筆時依固定優先序取一筆：按營業額比例 → 按檔 → 一次性 → 按度／按燈）。has_commission = 有 component = commission 且以百分比計價的組成。每月營業日：weekly／daily 的星期聯集 × 365.25 ÷ 7 ÷ 12，加上農曆固定日數，四捨五入到小數 4 位（2 天 8.6964、3 天 13.0446、6 天 26.0893、7 天 30.4375）。期望值是照公式手算的，不是把程式跑出來的結果抄進來。sessions／plans 不寫 valid_from／valid_until 表示不限期間；components 用 DB 欄位名稱（amount_max 省略＝固定金額）。",
  "cases": [
    {
      "name": "月租＋每週二四六營業",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [2, 4, 6] } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 6000, "amount_max": 9000, "unit": "per_month" }],
          "expected": { "daily_min": 460, "daily_max": 690, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 460, "daily_max": 690, "has_commission": false }
    },
    {
      "name": "日租＋每營業日清潔費",
      "sessions": [{ "recurrence": { "kind": "daily", "except_byday": [1] } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 800, "amount_max": 1200, "unit": "per_operating_day" },
            { "component": "cleaning", "amount_min": 50, "unit": "per_operating_day" }
          ],
          "expected": { "daily_min": 850, "daily_max": 1250, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 850, "daily_max": 1250, "has_commission": false }
    },
    {
      "name": "週租＋週六日營業",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 1200, "amount_max": 1500, "unit": "per_week" }],
          "expected": { "daily_min": 600, "daily_max": 750, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 600, "daily_max": 750, "has_commission": false }
    },
    {
      "name": "季租＋週二到週日營業",
      "sessions": [{ "recurrence": { "kind": "daily", "except_byday": [1] } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 9000, "unit": "per_quarter" }],
          "expected": { "daily_min": 115, "daily_max": 115, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 115, "daily_max": 115, "has_commission": false }
    },
    {
      "name": "年租＋每天營業",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 36000, "unit": "per_year" }],
          "expected": { "daily_min": 99, "daily_max": 99, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 99, "daily_max": 99, "has_commission": false }
    },
    {
      "name": "按日曆天計租＋週六日營業",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 100, "unit": "per_calendar_day" }],
          "expected": { "daily_min": 350, "daily_max": 350, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 350, "daily_max": 350, "has_commission": false }
    },
    {
      "name": "ADV-03 情境 B：按檔租金＋每營業日清潔費（不可只用清潔費估算）",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [2, 4, 6] } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 1500, "unit": "per_event" },
            { "component": "cleaning", "amount_min": 50, "unit": "per_operating_day" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金按檔計價，無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "只有按檔租金 9,000（農曆初一十五）",
      "sessions": [{ "recurrence": { "kind": "lunar_monthly", "days": [1, 15] } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 9000, "unit": "per_event" }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金按檔計價，無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "一次性租金＋月繳管理費",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 20000, "unit": "one_time" },
            { "component": "management", "amount_min": 300, "unit": "per_month" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金為一次性收費，無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "按燈計價的租金＋每營業日清潔費",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 50, "unit": "per_lamp" },
            { "component": "cleaning", "amount_min": 30, "unit": "per_operating_day" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金依用量計價（每度／每盞燈），無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "按度計價的租金",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 5, "unit": "per_kwh" }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金依用量計價（每度／每盞燈），無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "租金按營業額比例＋每營業日清潔費（不是 commission 組成，不算抽成）",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "pct_min": 10 },
            { "component": "cleaning", "amount_min": 50, "unit": "per_operating_day" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金按營業額比例計算，無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "同一方案有日租也有按檔租金（任一租金無法換算就不估算）",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 500, "unit": "per_operating_day" },
            { "component": "rent", "amount_min": 3000, "unit": "per_event" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金按檔計價，無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "兩筆無法換算的租金（一次性在前、按檔在後）：說明依固定優先序取按檔，不依資料順序",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 20000, "unit": "one_time" },
            { "component": "rent", "amount_min": 1500, "unit": "per_event" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金按檔計價，無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "月租＋月繳清潔費＋按燈電費（電費依用量，不列入）",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 3000, "amount_max": 3500, "unit": "per_month" },
            { "component": "cleaning", "amount_min": 300, "unit": "per_month" },
            { "component": "electricity", "amount_min": 40, "unit": "per_lamp" }
          ],
          "expected": { "daily_min": 108, "daily_max": 125, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 108, "daily_max": 125, "has_commission": false }
    },
    {
      "name": "日租＋每營業日電費（時間單位的電費列入）＋按燈電費",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 500, "unit": "per_operating_day" },
            { "component": "electricity", "amount_min": 50, "unit": "per_operating_day" },
            { "component": "electricity", "amount_min": 30, "unit": "per_lamp" }
          ],
          "expected": { "daily_min": 550, "daily_max": 550, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 550, "daily_max": 550, "has_commission": false }
    },
    {
      "name": "只有押金",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [{ "component": "deposit", "amount_min": 10000, "unit": "one_time", "refundable": true }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "no_recurring_fee", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "只有抽成",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [{ "component": "commission", "pct_min": 10, "pct_max": 15 }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "no_recurring_fee", "has_commission": true }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": true }
    },
    {
      "name": "抽成＋固定清潔費（沒有租金，以清潔費估算並標示另有抽成）",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [
            { "component": "commission", "pct_min": 10, "pct_max": 15 },
            { "component": "cleaning", "amount_min": 100, "unit": "per_operating_day" }
          ],
          "expected": { "daily_min": 100, "daily_max": 100, "blocked": null, "has_commission": true }
        }
      ],
      "expected": { "daily_min": 100, "daily_max": 100, "has_commission": true }
    },
    {
      "name": "沒有租金、只有月繳管理費（照算，假設說明「只含管理、清潔等定期費用」）",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [{ "component": "management", "amount_min": 2000, "unit": "per_month" }],
          "expected": { "daily_min": 230, "daily_max": 230, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 230, "daily_max": 230, "has_commission": false }
    },
    {
      "name": "百分比計價的管理費不算抽成",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 300, "unit": "per_operating_day" },
            { "component": "management", "pct_min": 3 }
          ],
          "expected": { "daily_min": 300, "daily_max": 300, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 300, "daily_max": 300, "has_commission": false }
    },
    {
      "name": "金額計價的 commission 組成不算抽成（has_commission 要有百分比）",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 400, "unit": "per_operating_day" },
            { "component": "commission", "amount_min": 500, "unit": "per_event" }
          ],
          "expected": { "daily_min": 400, "daily_max": 400, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 400, "daily_max": 400, "has_commission": false }
    },
    {
      "name": "報名費與抽籤費另列，不列入估算",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 600, "unit": "per_operating_day" },
            { "component": "application", "amount_min": 200, "unit": "one_time" },
            { "component": "lottery", "amount_min": 100, "unit": "per_event" }
          ],
          "expected": { "daily_min": 600, "daily_max": 600, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 600, "daily_max": 600, "has_commission": false }
    },
    {
      "name": "ADV-03 情境 A：不定期時段＋日租、清潔與月繳管理費（不默默略過管理費）",
      "sessions": [{ "recurrence": { "kind": "irregular", "note": "依主辦公告" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 800, "amount_max": 1200, "unit": "per_operating_day" },
            { "component": "cleaning", "amount_min": 50, "unit": "per_operating_day" },
            { "component": "management", "amount_min": 300, "unit": "per_month" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "operating_days_unknown", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "不定期時段＋月租",
      "sessions": [{ "recurrence": { "kind": "irregular", "note": "依主辦公告" } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 3000, "unit": "per_month" }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "operating_days_unknown", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "不定期時段＋只有日租（不需要每月營業日）",
      "sessions": [{ "recurrence": { "kind": "irregular", "note": "依主辦公告" } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 800, "unit": "per_operating_day" }],
          "expected": { "daily_min": 800, "daily_max": 800, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 800, "daily_max": 800, "has_commission": false }
    },
    {
      "name": "不定期時段＋按檔租金＋月繳管理費（租金規則優先）",
      "sessions": [{ "recurrence": { "kind": "irregular", "note": "依主辦公告" } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 1500, "unit": "per_event" },
            { "component": "management", "amount_min": 300, "unit": "per_month" }
          ],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金按檔計價，無法換算每營業日", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "農曆初一十五＋日租＋月繳管理費（農曆固定日可推算每月營業日）",
      "sessions": [{ "recurrence": { "kind": "lunar_monthly", "days": [1, 15] } }],
      "plans": [
        {
          "components": [
            { "component": "rent", "amount_min": 500, "unit": "per_operating_day" },
            { "component": "management", "amount_min": 600, "unit": "per_month" }
          ],
          "expected": { "daily_min": 800, "daily_max": 800, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 800, "daily_max": 800, "has_commission": false }
    },
    {
      "name": "週六日＋農曆初一十五（營業日相加）＋月租",
      "sessions": [
        { "recurrence": { "kind": "weekly", "byday": [6, 7] } },
        { "recurrence": { "kind": "lunar_monthly", "days": [1, 15] } }
      ],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 6000, "unit": "per_month" }],
          "expected": { "daily_min": 561, "daily_max": 561, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 561, "daily_max": 561, "has_commission": false }
    },
    {
      "name": "只知道類型（營業日未提供）＋月租：不拿猜的天數去除",
      "sessions": [{ "recurrence": { "kind": "unknown" } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 3000, "unit": "per_month" }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "operating_days_unknown", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "只知道類型（營業日未提供）＋另一個時段每週六日＋月租：用知道的那個時段算",
      "sessions": [{ "recurrence": { "kind": "unknown" } }, { "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 6000, "unit": "per_month" }],
          "expected": { "daily_min": 690, "daily_max": 690, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 690, "daily_max": 690, "has_commission": false }
    },
    {
      "name": "沒有營業時段＋月租",
      "sessions": [],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 3000, "unit": "per_month" }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "operating_days_unknown", "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "已結束的時段不計入每月營業日",
      "sessions": [
        { "recurrence": { "kind": "daily" }, "valid_from": "2020-01-01", "valid_until": "2021-01-01" },
        { "recurrence": { "kind": "weekly", "byday": [6, 7] } }
      ],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 6000, "unit": "per_month" }],
          "expected": { "daily_min": 690, "daily_max": 690, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": 690, "daily_max": 690, "has_commission": false }
    },
    {
      "name": "多個方案取最低與最高（無法估算與已結束的方案不計，已結束方案的抽成也不算）",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 600, "amount_max": 700, "unit": "per_operating_day" }],
          "expected": { "daily_min": 600, "daily_max": 700, "blocked": null, "has_commission": false }
        },
        {
          "components": [{ "component": "rent", "amount_min": 300, "amount_max": 350, "unit": "per_operating_day" }],
          "expected": { "daily_min": 300, "daily_max": 350, "blocked": null, "has_commission": false }
        },
        {
          "components": [{ "component": "rent", "amount_min": 1500, "unit": "per_event" }],
          "expected": { "daily_min": null, "daily_max": null, "blocked": "rent_not_convertible", "reason": "租金按檔計價，無法換算每營業日", "has_commission": false }
        },
        {
          "valid_from": "2020-01-01",
          "valid_until": "2021-01-01",
          "components": [
            { "component": "rent", "amount_min": 50, "unit": "per_operating_day" },
            { "component": "commission", "pct_min": 5 }
          ],
          "expected": { "daily_min": 50, "daily_max": 50, "blocked": null, "has_commission": true }
        }
      ],
      "expected": { "daily_min": 300, "daily_max": 700, "has_commission": false }
    },
    {
      "name": "多個方案：月租方案＋抽成方案",
      "sessions": [{ "recurrence": { "kind": "weekly", "byday": [6, 7] } }],
      "plans": [
        {
          "components": [{ "component": "rent", "amount_min": 6000, "unit": "per_month" }],
          "expected": { "daily_min": 690, "daily_max": 690, "blocked": null, "has_commission": false }
        },
        {
          "components": [
            { "component": "commission", "pct_min": 10, "pct_max": 15 },
            { "component": "cleaning", "amount_min": 100, "unit": "per_operating_day" }
          ],
          "expected": { "daily_min": 100, "daily_max": 100, "blocked": null, "has_commission": true }
        }
      ],
      "expected": { "daily_min": 100, "daily_max": 690, "has_commission": true }
    },
    {
      "name": "尚未生效的方案不計",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [
        {
          "valid_from": "2999-01-01",
          "components": [{ "component": "rent", "amount_min": 300, "unit": "per_operating_day" }],
          "expected": { "daily_min": 300, "daily_max": 300, "blocked": null, "has_commission": false }
        }
      ],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    },
    {
      "name": "沒有攤位費方案",
      "sessions": [{ "recurrence": { "kind": "daily" } }],
      "plans": [],
      "expected": { "daily_min": null, "daily_max": null, "has_commission": false }
    }
  ]
}
$cases$::jsonb -> 'cases') with ordinality as o(c, ord);
-- <<< fee_cases.json

create temporary table fee_case_venues (
  case_no integer primary key,
  venue_id uuid not null,
  expected jsonb not null
) on commit drop;

create temporary table fee_case_plans (
  case_no integer not null,
  plan_no integer not null,
  plan_id uuid not null,
  expected jsonb not null,
  primary key (case_no, plan_no)
) on commit drop;

-- ---------------------------------------------------------------------
-- 建資料（postgres 身分，交易結束後回復）
-- ---------------------------------------------------------------------
do $$
declare
  v_source uuid;
  v_venue uuid;
  v_plan uuid;
  c record;
  p record;
begin
  insert into public.data_sources (kind, title) values ('other', '測試：攤位費共用案例') returning id into v_source;

  for c in select * from fee_cases order by case_no loop
    insert into public.venues (name, venue_kind, legal_basis, location, location_method, district_code, district_source, status)
    values (format('共用費用案例 %s', lpad(c.case_no::text, 2, '0')), 'public_market', 'public_market',
            'SRID=4326;POINT(121.20 24.20)', 'pin', '66000290', 'manual', 'published')
    returning id into v_venue;
    insert into fee_case_venues values (c.case_no, v_venue, c.doc -> 'expected');

    insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during)
    select v_venue, 'other', s -> 'recurrence', daterange((s ->> 'valid_from')::date, (s ->> 'valid_until')::date)
      from pg_catalog.jsonb_array_elements(c.doc -> 'sessions') as s;

    for p in
      select t.e, t.ord::integer as ord from pg_catalog.jsonb_array_elements(c.doc -> 'plans') with ordinality as t(e, ord)
    loop
      insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
      values (v_venue, format('方案 %s', p.ord),
              daterange((p.e ->> 'valid_from')::date, (p.e ->> 'valid_until')::date), v_source)
      returning id into v_plan;
      insert into fee_case_plans values (c.case_no, p.ord, v_plan, p.e -> 'expected');

      insert into public.stall_fee_components (plan_id, component, amount_min, amount_max, pct_min, pct_max, unit, refundable)
      select v_plan,
             (x ->> 'component')::public.fee_component,
             (x ->> 'amount_min')::integer,
             (x ->> 'amount_max')::integer,
             (x ->> 'pct_min')::numeric,
             (x ->> 'pct_max')::numeric,
             (x ->> 'unit')::public.fee_unit,
             coalesce((x ->> 'refundable')::boolean, false)
        from pg_catalog.jsonb_array_elements(p.e -> 'components') as x;
    end loop;
  end loop;
end
$$;

grant select on fee_cases, fee_case_venues, fee_case_plans to anon;

set local role anon;

-- ---------------------------------------------------------------------
-- 1. 每個方案：stall_fee_daily_estimate 與 v_stall_fee_plan_summary
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_n integer := 0;
begin
  for r in
    select c.name, fp.plan_no, fp.expected as exp,
           e.daily_estimate_min as e_min, e.daily_estimate_max as e_max, e.estimate_assumptions as a,
           s.plan_id as s_plan, s.daily_estimate_min as s_min, s.daily_estimate_max as s_max,
           s.estimate_assumptions as s_a, s.has_commission as s_comm
      from fee_case_plans fp
      join fee_cases c on c.case_no = fp.case_no
      cross join lateral public.stall_fee_daily_estimate(fp.plan_id) e
      left join public.v_stall_fee_plan_summary s on s.plan_id = fp.plan_id
     order by fp.case_no, fp.plan_no
  loop
    assert (r.e_min, r.e_max) is not distinct from ((r.exp ->> 'daily_min')::integer, (r.exp ->> 'daily_max')::integer),
      format('「%s」方案 %s：stall_fee_daily_estimate 應為 %s–%s，實際 %s–%s（%s）',
             r.name, r.plan_no, coalesce(r.exp ->> 'daily_min', 'null'), coalesce(r.exp ->> 'daily_max', 'null'),
             coalesce(r.e_min::text, 'null'), coalesce(r.e_max::text, 'null'), coalesce(r.a ->> 'reason', '無原因'));
    assert (r.a ->> 'blocked_by') is not distinct from (r.exp ->> 'blocked'),
      format('「%s」方案 %s：blocked_by 應為 %s，實際 %s', r.name, r.plan_no,
             coalesce(r.exp ->> 'blocked', 'null'), coalesce(r.a ->> 'blocked_by', 'null'));
    -- 無法估算一定要說明原因；有估算時不得留著原因（畫面只在 null 時顯示原因）
    assert (r.a ->> 'reason' is null) = (r.exp ->> 'blocked' is null),
      format('「%s」方案 %s：reason 與是否可估算不一致：%s', r.name, r.plan_no, r.a ->> 'reason');
    if r.exp ->> 'blocked' = 'rent_not_convertible' then
      -- 說明文字與前端 rentNotConvertibleReason 一字不差（案例的 expected.reason；多筆租金依固定優先序取一筆）
      assert r.a ->> 'reason' = r.exp ->> 'reason',
        format('「%s」方案 %s：原因應為「%s」，實際「%s」', r.name, r.plan_no, r.exp ->> 'reason',
               coalesce(r.a ->> 'reason', 'null'));
    end if;

    -- 視圖用同一支函式，數字、說明與 has_commission 都要相同
    assert r.s_plan is not null, format('「%s」方案 %s：v_stall_fee_plan_summary 讀不到（anon）', r.name, r.plan_no);
    assert (r.s_min, r.s_max) is not distinct from (r.e_min, r.e_max) and r.s_a = r.a,
      format('「%s」方案 %s：v_stall_fee_plan_summary 與 stall_fee_daily_estimate 不一致', r.name, r.plan_no);
    assert r.s_comm = (r.exp ->> 'has_commission')::boolean,
      format('「%s」方案 %s：has_commission 應為 %s，實際 %s', r.name, r.plan_no, r.exp ->> 'has_commission', r.s_comm);
    v_n := v_n + 1;
  end loop;
  -- 防止 JSON 解析成空表時「沒有斷言＝通過」
  assert v_n >= 30, '共用案例的方案只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';

  -- 審查的情境 B：說明文字要讓攤販看懂（v_stall_fee_plan_summary.estimate_assumptions.reason）
  assert exists (
    select 1
      from fee_case_plans fp
      join fee_cases c on c.case_no = fp.case_no
      join public.v_stall_fee_plan_summary s on s.plan_id = fp.plan_id
     where c.name like 'ADV-03 情境 B%'
       and s.daily_estimate_min is null
       and s.estimate_assumptions ->> 'reason' = '租金按檔計價，無法換算每營業日'
       and s.estimate_assumptions -> 'excluded_components' @> '[{"component":"rent","unit":"per_event"}]'
  ), '情境 B 的原因應為「租金按檔計價，無法換算每營業日」，且按檔租金列在 excluded_components';
end
$$;

-- ---------------------------------------------------------------------
-- 2. 每個場地：venue_daily_fee_range 與 find_venues
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_n integer := 0;
begin
  assert (select count(*) from public.find_venues(p_district_code => '66000290', p_limit => 50))
       = (select count(*) from fee_case_venues),
    'find_venues 要回傳全部案例場地（不篩費用時，無法估算的場地照常出現）';

  for r in
    with found as (
      select f.id, f.daily_fee_min, f.daily_fee_max, f.has_commission
        from public.find_venues(p_district_code => '66000290', p_limit => 50) f
    )
    select c.name, fv.expected as exp,
           d.daily_fee_min as d_min, d.daily_fee_max as d_max, d.has_commission as d_comm,
           f.id as f_id, f.daily_fee_min as f_min, f.daily_fee_max as f_max, f.has_commission as f_comm
      from fee_case_venues fv
      join fee_cases c on c.case_no = fv.case_no
      cross join lateral public.venue_daily_fee_range(fv.venue_id) d
      left join found f on f.id = fv.venue_id
     order by fv.case_no
  loop
    assert (r.d_min, r.d_max, r.d_comm) is not distinct from
           ((r.exp ->> 'daily_min')::integer, (r.exp ->> 'daily_max')::integer, (r.exp ->> 'has_commission')::boolean),
      format('「%s」：venue_daily_fee_range 應為 %s–%s／抽成 %s，實際 %s–%s／%s', r.name,
             coalesce(r.exp ->> 'daily_min', 'null'), coalesce(r.exp ->> 'daily_max', 'null'), r.exp ->> 'has_commission',
             coalesce(r.d_min::text, 'null'), coalesce(r.d_max::text, 'null'), r.d_comm);
    assert r.f_id is not null, format('「%s」：find_venues 沒有回傳這個場地', r.name);
    assert (r.f_min, r.f_max, r.f_comm) is not distinct from (r.d_min, r.d_max, r.d_comm),
      format('「%s」：find_venues 與 venue_daily_fee_range 不一致（%s–%s／%s）', r.name,
             coalesce(r.f_min::text, 'null'), coalesce(r.f_max::text, 'null'), r.f_comm);
    v_n := v_n + 1;
  end loop;
  assert v_n >= 30, '共用案例只有 ' || v_n || ' 個場地（JSON 沒有正確嵌入？）';
end
$$;

-- ---------------------------------------------------------------------
-- 3. find_venues 的費用上限：回傳的場地集合 = 期望 daily_min ≤ 上限的案例（無法估算者一律排除）
--    jest 用同一組上限跑 Mock 的 findVenues（feeShared.test.ts 的 FEE_CAPS），兩邊必須同步
-- ---------------------------------------------------------------------
do $$
declare
  v_cap integer;
  v_got integer[];
  v_want integer[];
begin
  foreach v_cap in array array[0, 49, 50, 99, 100, 114, 115, 229, 230, 299, 300, 459, 460, 500, 561, 690, 800, 1000, 100000] loop
    select pg_catalog.array_agg(fv.case_no order by fv.case_no) into v_got
      from public.find_venues(p_district_code => '66000290', p_max_daily_fee => v_cap, p_limit => 50) f
      join fee_case_venues fv on fv.venue_id = f.id;
    select pg_catalog.array_agg(fv.case_no order by fv.case_no) into v_want
      from fee_case_venues fv
     where (fv.expected ->> 'daily_min')::integer <= v_cap;
    assert v_got is not distinct from v_want,
      format('find_venues(p_max_daily_fee => %s) 應回傳案例 %s，實際 %s', v_cap, v_want, v_got);
  end loop;
end
$$;

reset role;
rollback;
\o
