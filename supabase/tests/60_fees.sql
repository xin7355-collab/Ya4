-- =====================================================================
-- 測試 60：攤位費
--   EXCLUDE 不重疊、組成 CHECK、v_stall_fee_plan_summary（租金區間、押金/抽成另列、每日估算）
-- =====================================================================
\o /dev/null
begin;

-- ---------------------------------------------------------------------
-- EXCLUDE：同場地＋同標籤＋同位置等級＋同商品範圍，有效期間不可重疊
-- ---------------------------------------------------------------------
do $$
begin
  -- 與 seed 的「固定攤位（月租）」[2026-01-01,) 重疊
  perform vltest.expect_error(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, location_tier, goods_scope, valid_during, source_id)
       values ('de000001-0000-4000-a000-000000000001', '固定攤位（月租）', 'standard', 'any', '[2026-06-01,2026-12-31)',
               'de000000-0000-4000-a000-000000000001')$q$,
    '23P01', '重疊的方案應被 EXCLUDE 擋下');

  -- 不重疊（2024 年）可以
  insert into public.stall_fee_plans (venue_id, plan_label, location_tier, goods_scope, valid_during, source_id)
  values ('de000001-0000-4000-a000-000000000001', '固定攤位（月租）', 'standard', 'any', '[2024-01-01,2025-01-01)',
          'de000000-0000-4000-a000-000000000001');

  -- 不同位置等級 / 商品範圍可以重疊
  insert into public.stall_fee_plans (venue_id, plan_label, location_tier, goods_scope, valid_during, source_id)
  values ('de000001-0000-4000-a000-000000000001', '固定攤位（月租）', 'corner', 'any', '[2026-06-01,)',
          'de000000-0000-4000-a000-000000000001'),
         ('de000001-0000-4000-a000-000000000001', '固定攤位（月租）', 'standard', 'food', '[2026-06-01,)',
          'de000000-0000-4000-a000-000000000001');

  -- 已軟刪除的方案不參與 EXCLUDE
  update public.stall_fee_plans set deleted_at = now(), deleted_reason = '測試'
   where id = 'de000003-0000-4000-a000-000000000001';
  insert into public.stall_fee_plans (venue_id, plan_label, location_tier, goods_scope, valid_during, source_id)
  values ('de000001-0000-4000-a000-000000000001', '固定攤位（月租）', 'standard', 'any', '[2026-06-01,)',
          'de000000-0000-4000-a000-000000000001');

  -- source_id 必填
  perform vltest.expect_error(
    $q$insert into public.stall_fee_plans (venue_id, plan_label) values ('de000001-0000-4000-a000-000000000001', '無來源')$q$,
    '23502', '攤位費必須有來源');
end
$$;

-- ---------------------------------------------------------------------
-- 組成 CHECK：金額與百分比擇一、min <= max、金額 >= 0、金額需有單位
-- ---------------------------------------------------------------------
do $$
begin
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, amount_min, pct_min, unit)
       values ('de000003-0000-4000-a000-000000000003', 'rent', 100, 5, 'per_month')$q$, '23514', '金額與百分比同時存在');
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, unit)
       values ('de000003-0000-4000-a000-000000000003', 'rent', 'per_month')$q$, '23514', '金額與百分比都沒有');
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, amount_min, amount_max, unit)
       values ('de000003-0000-4000-a000-000000000003', 'rent', 500, 100, 'per_month')$q$, '23514', 'min > max');
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, amount_min, unit)
       values ('de000003-0000-4000-a000-000000000003', 'rent', -1, 'per_month')$q$, '23514', '負金額');
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, amount_min)
       values ('de000003-0000-4000-a000-000000000003', 'rent', 100)$q$, '23514', '金額沒有單位');
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, pct_min, pct_max)
       values ('de000003-0000-4000-a000-000000000003', 'commission', 20, 10)$q$, '23514', 'pct min > max');
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, amount_max, unit)
       values ('de000003-0000-4000-a000-000000000003', 'rent', 100, 'per_month')$q$, '23514', '只有 amount_max');
  -- 合法：抽成（無單位）
  insert into public.stall_fee_components (plan_id, component, pct_min)
  values ('de000003-0000-4000-a000-000000000003', 'commission', 5);
end
$$;

rollback;

-- ---------------------------------------------------------------------
-- v_stall_fee_plan_summary（以 anon 讀）
-- ---------------------------------------------------------------------
begin;
select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
declare
  s record;
  v_days numeric := 2 * 365.25 / 7 / 12;  -- 每週六日 → 每月約 8.70 個營業日
begin
  -- 北屯假日市集：月租 6000–9000，週六日營業 → 每營業日約 690–1035；報名費（一次性）不計入
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000007';
  assert s.rent_min = 6000 and s.rent_max = 9000 and s.rent_unit = 'per_month', '租金區間';
  assert s.daily_estimate_min = round(6000 / v_days) and s.daily_estimate_max = round(9000 / v_days),
    format('每日估算應為 %s–%s，實際 %s–%s', round(6000 / v_days), round(9000 / v_days), s.daily_estimate_min, s.daily_estimate_max);
  assert s.daily_estimate_min = 690 and s.daily_estimate_max = 1035, '每日估算 690–1035';
  assert abs((s.estimate_assumptions ->> 'operating_days_per_month')::numeric - v_days) < 0.001, '假設：每月營業日';
  assert s.estimate_assumptions -> 'included_components' @> '[{"component":"rent","unit":"per_month"}]', '假設：納入租金';
  assert s.estimate_assumptions -> 'excluded_components' @> '[{"component":"application"}]', '假設：排除報名費';
  assert s.is_current and s.freshness is not null, 'is_current / freshness';

  -- 東區市場（現行）：月租＋管理費＋清潔費，週二到週日 6 天；押金另列、每盞燈電費不計入
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000001';
  assert s.deposit_min = 10000 and s.deposit_refundable, '押金另列且可退';
  assert s.has_electricity_fee and not s.has_water_fee, '電費另計、無水費';
  assert s.daily_estimate_min = round((4500 + 600 + 300) / (6 * 365.25 / 7 / 12)), '東區每日估算下限：' || s.daily_estimate_min;
  assert s.daily_estimate_max = round((6000 + 600 + 300) / (6 * 365.25 / 7 / 12)), '東區每日估算上限：' || s.daily_estimate_max;
  assert jsonb_array_length(s.components) = 5, '組成 5 筆';

  -- 北區夜市：日租 800–1200 + 清潔 50（每營業日）→ 850–1250
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000003';
  assert s.daily_estimate_min = 850 and s.daily_estimate_max = 1250, '日租估算';

  -- 北屯抽成方案：抽成另列
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000008';
  assert s.commission_pct_min = 10 and s.commission_pct_max = 15, '抽成 10–15%';
  assert s.rent_min is null, '抽成方案沒有租金';

  -- 豐原廟口：每檔計費，無法換算 → null 並說明原因
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000009';
  assert s.daily_estimate_min is null and s.daily_estimate_max is null, '每檔計費無法估算';
  assert s.estimate_assumptions ->> 'reason' is not null, '說明無法估算原因';
  -- 20261201000002 保守規則：原因明確寫「租金按檔計價」（以前是籠統的「沒有可換算成每日的定期費用」）
  assert s.estimate_assumptions ->> 'blocked_by' = 'rent_not_convertible'
     and s.estimate_assumptions ->> 'reason' = '租金按檔計價，無法換算每營業日',
    '豐原廟口原因：' || coalesce(s.estimate_assumptions ->> 'reason', 'null');

  -- 沙鹿商圈（抽成＋每次活動報名費）：沒有可換算的定期費用；抽成是百分比 → has_commission
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000011';
  assert s.daily_estimate_min is null and s.estimate_assumptions ->> 'blocked_by' = 'no_recurring_fee', '沙鹿：沒有定期費用';
  assert s.has_commission, '沙鹿：百分比抽成 has_commission';

  -- 歷史方案 is_current = false
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000002';
  assert not s.is_current, '2025 年方案不是現行';

  -- 摘要帶場地與行政區資訊（App 的「最近更新攤位費」列表用）
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000001';
  assert s.venue_name = '【示意】東區第一公有零售市場' and s.venue_short_id = 'tcdemo01' and s.is_demo, '場地資訊';
  assert s.district_code = '66000020' and s.district_name = '東區' and s.county_code = '66000' and s.county_name = '臺中市', '行政區資訊';
  assert s.has_deposit and not s.has_commission, 'has_deposit / has_commission';
  assert (select has_commission and not has_deposit from public.v_stall_fee_plan_summary
          where plan_id = 'de000003-0000-4000-a000-000000000008'), '抽成方案 has_commission';

  -- v_venue_cards 的租金區間取現行方案
  assert (select rent_min from public.v_venue_cards where short_id = 'tcdemo01') = 4500, '卡片取現行租金';
end
$$;

reset role;
rollback;

-- 時段不規則 → 無法推算營業日 → 月租估算為 null
begin;
do $$
declare
  s record;
begin
  update public.venue_sessions set deleted_at = now() where venue_id = 'de000001-0000-4000-a000-000000000005';
  insert into public.venue_sessions (venue_id, session_type, recurrence)
  values ('de000001-0000-4000-a000-000000000005', 'weekend_fair', '{"kind":"irregular","note":"依主辦公告"}');
  select * into s from public.v_stall_fee_plan_summary where plan_id = 'de000003-0000-4000-a000-000000000007';
  assert s.daily_estimate_min is null, '營業日無法推算時估算為 null';
  assert s.estimate_assumptions ->> 'reason' like '%營業日%', '原因說明：' || coalesce(s.estimate_assumptions ->> 'reason', 'null');
  assert s.estimate_assumptions ->> 'blocked_by' = 'operating_days_unknown', 'blocked_by = operating_days_unknown';
end
$$;
rollback;
\o
