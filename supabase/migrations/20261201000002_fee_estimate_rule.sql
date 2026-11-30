-- =====================================================================
-- 攤販人生 P1 ‧ 20261201000002：攤位費每營業日估算改用保守規則（對抗式審查 ADV-03；創辦人核准）
--
-- 問題（ADV-03 情境 B）：租金按檔（per_event）＋清潔費 50／營業日的場地，舊規則把按檔租金排除後，
--       只用清潔費算出「約 NT$50／營業日」；find_venues(p_max_daily_fee => 100) 會把它列進「便宜」的結果，
--       攤販實際每檔要付上千元。
-- 新規則：方案裡「任一」租金項目無法換算每營業日 → 整個估算為 null（不用清潔、管理等小項湊出估算）。
--       無法換算＝不是金額型（按營業額比例），或單位不是時間單位（按檔、一次性、按度、按燈，以及日後新增的單位；
--       列出「可以」的單位而不是「不可以」的，新單位預設保守）。
--       估算為 null 的原因依序判斷，寫在 estimate_assumptions.blocked_by（前端 src/lib/fee.ts 的 estimateBlocked 相同）：
--         rent_not_convertible   任一租金無法換算（reason 例：「租金按檔計價，無法換算每營業日」）
--         no_recurring_fee       沒有任何可換算的定期費用（只有押金、抽成、報名費…）
--         operating_days_unknown 需要每月營業日但推算不出（時段不規則或尚未建檔；ADV-03 情境 A，舊規則已如此）
--       沒有租金項目的方案（例：抽成＋清潔費、只有管理費）不受新規則影響，照其餘定期費用估算；
--       抽成另以 has_commission 標示（卡片「另有抽成」）。
--       「每月營業日」的推算（venue_operating_days_per_month）不變：農曆固定日（初一、十五）可推算，不定期不可。
-- has_commission：統一成「有 component = 'commission' 且 pct_min 有值（以百分比計價）」。
--       v_stall_fee_plan_summary.has_commission 本來就是這個意思（commission_pct_min is not null）；
--       venue_daily_fee_range（find_venues 的 has_commission 來源）原本只看 component = 'commission'，
--       金額計價的 commission 也會被當成「另有抽成」，這裡改成相同條件。前端 planHasCommission 同步。
--
-- 只用 create or replace 改函式本體：簽章、回傳欄位、語言、volatility（stable）、search_path = ''、
-- parallel（預設 unsafe）都與 20261130000010 相同。v_stall_fee_plan_summary 與 find_venues 呼叫這兩支函式，
-- 不需要重建（視圖與 find_venues 的欄位、權限都不變）。
-- 權限沿用 20261130000012：公開給 anon / authenticated / service_role（create or replace 會保留原本的權限，這裡再明列一次）。
--
-- 前後端共用的測試案例：src/lib/__tests__/fixtures/fee_cases.json（jest：src/lib/__tests__/feeShared.test.ts；
-- SQL：supabase/tests/65_fee_shared.sql，由 scripts/db/gen-fee-cases.mjs 嵌入）。改規則時兩邊與案例一起改。
-- 本檔可以重跑（只有 create or replace、grant、comment）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 攤位費「每營業日」估算
--   納入：rent / management / cleaning / association_dues / electricity / water
--         且為金額型、單位為 per_operating_day / per_calendar_day / per_week / per_month / per_quarter / per_year
--   排除：押金（另列）、抽成（百分比）、報名費/抽籤費、per_event / one_time、per_kwh / per_lamp（依用量）
--   公式：每日估算 = Σ(per_operating_day 金額) + Σ(換算為月費) ÷ 每月營業日
--   null 的原因（依序）：租金無法換算 → 沒有可換算的定期費用 → 需要每月營業日但推算不出
-- ---------------------------------------------------------------------
create or replace function public.stall_fee_daily_estimate(
  p_plan_id uuid,
  out daily_estimate_min int,
  out daily_estimate_max int,
  out estimate_assumptions jsonb
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_venue_id uuid;
  v_days numeric;
  v_day_min numeric := 0;
  v_day_max numeric := 0;
  v_month_min numeric := 0;
  v_month_max numeric := 0;
  v_factor numeric;
  v_needs_days boolean := false;
  v_included jsonb := '[]'::jsonb;
  v_excluded jsonb := '[]'::jsonb;
  v_reason text;
  v_rent_reason text;
  v_rent_rank int;
  v_rank int;
  v_blocked text;
  c record;
begin
  select p.venue_id into v_venue_id from public.stall_fee_plans p where p.id = p_plan_id;
  if v_venue_id is null then
    return;
  end if;
  v_days := public.venue_operating_days_per_month(v_venue_id);

  for c in
    select x.component, x.amount_min, x.amount_max, x.unit
    from public.stall_fee_components x
    where x.plan_id = p_plan_id
    order by x.component, x.id
  loop
    v_reason := null;
    if c.component = 'rent'
       and (c.amount_min is null
            or c.unit is null
            or c.unit not in ('per_operating_day', 'per_calendar_day', 'per_week', 'per_month', 'per_quarter', 'per_year')) then
      -- 保守規則：租金無法換算 → 整個估算為 null（不只排除這一項）。
      -- 多筆時說明取優先序最前的一筆（v_rank 小者），不依列的順序：App 端收到的順序與這裡的 id 排序不同，
      -- 用固定優先序兩邊才會是同一句話（前端 src/lib/fee.ts rentBlockRank）。
      v_rank := case
        when c.amount_min is null then 0
        when c.unit = 'per_event' then 1
        when c.unit = 'one_time' then 2
        when c.unit in ('per_kwh', 'per_lamp') then 3
        else 4
      end;
      v_reason := case v_rank
        when 0 then '租金按營業額比例計算，無法換算每營業日'
        when 1 then '租金按檔計價，無法換算每營業日'
        when 2 then '租金為一次性收費，無法換算每營業日'
        when 3 then '租金依用量計價（每度／每盞燈），無法換算每營業日'
        else '租金的計價單位無法換算每營業日'
      end;
      if v_rent_rank is null or v_rank < v_rent_rank then
        v_rent_rank := v_rank;
        v_rent_reason := v_reason;
      end if;
    elsif c.amount_min is null then
      v_reason := '百分比抽成，另列';
    elsif c.component = 'deposit' then
      v_reason := '押金另列';
    elsif c.component in ('application', 'lottery') or c.unit in ('per_event', 'one_time') then
      v_reason := '一次性或每檔活動費用，不計入每日估算';
    elsif c.unit in ('per_kwh', 'per_lamp') then
      v_reason := '依用量計費（每度/每盞燈），不計入每日估算';
    elsif c.component not in ('rent', 'management', 'cleaning', 'association_dues', 'electricity', 'water') then
      v_reason := '不計入每日估算';
    elsif c.unit not in ('per_operating_day', 'per_calendar_day', 'per_week', 'per_month', 'per_quarter', 'per_year') then
      -- 日後新增的非時間單位：與前端 TIME_BASED_UNITS 相同，不計入（不會落到下面的換算係數而變成 null 金額）
      v_reason := '計價單位無法換算每營業日，不計入每日估算';
    end if;

    if v_reason is not null then
      v_excluded := v_excluded || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('component', c.component, 'unit', c.unit, 'reason', v_reason));
      continue;
    end if;

    if c.unit = 'per_operating_day' then
      v_day_min := v_day_min + c.amount_min;
      v_day_max := v_day_max + coalesce(c.amount_max, c.amount_min);
    else
      v_factor := case c.unit
        when 'per_calendar_day' then 365.25 / 12
        when 'per_week' then 365.25 / 7 / 12
        when 'per_month' then 1
        when 'per_quarter' then 1.0 / 3
        when 'per_year' then 1.0 / 12
      end;
      v_needs_days := true;
      v_month_min := v_month_min + c.amount_min * v_factor;
      v_month_max := v_month_max + coalesce(c.amount_max, c.amount_min) * v_factor;
    end if;
    v_included := v_included || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('component', c.component, 'unit', c.unit));
  end loop;

  v_reason := null;
  if v_rent_reason is not null then
    v_reason := v_rent_reason;
    v_blocked := 'rent_not_convertible';
  elsif pg_catalog.jsonb_array_length(v_included) = 0 then
    v_reason := '沒有可換算成每日的定期費用';
    v_blocked := 'no_recurring_fee';
  elsif v_needs_days and v_days is null then
    v_reason := '無法由營業時段推算每月營業日（時段不規則或尚未建檔）';
    v_blocked := 'operating_days_unknown';
  end if;

  if v_blocked is null then
    daily_estimate_min := pg_catalog.round(v_day_min + case when v_needs_days then v_month_min / v_days else 0 end)::int;
    daily_estimate_max := pg_catalog.round(v_day_max + case when v_needs_days then v_month_max / v_days else 0 end)::int;
  end if;

  estimate_assumptions := pg_catalog.jsonb_build_object(
    'operating_days_per_month', v_days,
    'days_basis', 'venue_sessions',
    'month_days', 365.25 / 12,
    'formula', '每日估算 = Σ(每營業日費用) + Σ(換算為月費) ÷ 每月營業日',
    'included_components', v_included,
    'excluded_components', v_excluded,
    'reason', v_reason,
    'blocked_by', v_blocked
  );
end
$$;
comment on function public.stall_fee_daily_estimate(uuid) is
  '攤位費方案的每營業日估算（min/max）與假設說明；任一租金無法換算每營業日（按檔、一次性、按度、按燈、按營業額）、'
  '沒有可換算的定期費用、或推算不出每月營業日時估算為 null（estimate_assumptions.blocked_by／reason 說明原因）';

grant execute on function public.stall_fee_daily_estimate(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- venue_daily_fee_range(venue_id)：場地「目前有效」攤位費方案的每營業日估算範圍
--   daily_fee_min = 各方案 daily_estimate_min 的最小值；daily_fee_max = 各方案 daily_estimate_max 的最大值
--   （無法估算的方案略過；全部無法估算 → null）
--   has_commission = 任一現行方案有以百分比計價的抽成（component = 'commission' and pct_min is not null；
--   與 v_stall_fee_plan_summary.has_commission、前端 planHasCommission 相同）
-- ---------------------------------------------------------------------
create or replace function public.venue_daily_fee_range(
  p_venue_id uuid,
  out daily_fee_min integer,
  out daily_fee_max integer,
  out has_commission boolean
)
language sql
stable
set search_path = ''
as $$
  select
    pg_catalog.min(e.daily_estimate_min)::integer,
    pg_catalog.max(e.daily_estimate_max)::integer,
    coalesce(pg_catalog.bool_or(exists (
      select 1
      from public.stall_fee_components x
      where x.plan_id = p.id
        and x.component = 'commission'
        and x.pct_min is not null
    )), false)
  from public.stall_fee_plans p
  left join lateral public.stall_fee_daily_estimate(p.id) e on true
  where p.venue_id = p_venue_id
    and p.deleted_at is null
    and p.valid_during @> public.taipei_today()
$$;
comment on function public.venue_daily_fee_range(uuid) is
  '場地現行攤位費方案的每營業日估算範圍（min/max）與是否含百分比抽成（component = commission 且 pct_min 有值）';

grant execute on function public.venue_daily_fee_range(uuid) to anon, authenticated, service_role;

comment on view public.v_stall_fee_plan_summary is
  '攤位費方案摘要：場地/行政區、租金區間、水電是否另計、押金/抽成另列（has_commission＝有百分比計價的 commission）、'
  '每營業日估算與假設（stall_fee_daily_estimate；租金無法換算每營業日時估算為 null）（security_invoker）';
