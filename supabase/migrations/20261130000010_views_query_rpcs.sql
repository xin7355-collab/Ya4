-- =====================================================================
-- 攤販人生 P1 ‧ 010：查詢 RPC 與視圖（SECURITY INVOKER，anon 可用，RLS 照常生效）
--   PostgREST 不能做空間過濾，空間查詢只透過 RPC：
--     search_places / venues_in_bbox / venues_nearby / find_venues（攤販主力查詢）
--   視圖一律 WITH (security_invoker = true)：
--     v_venue_cards / v_district_venue_counts / v_stall_fee_plan_summary /
--     v_county_venue_counts / v_district_venue_totals
--   security_invoker 的視圖與 RPC 會以呼叫者身分檢查「欄位層級」權限（012）：
--     這裡用到的欄位都必須在 012 授權給 anon / authenticated；內部欄位（created_by、deleted_reason、
--     data_sources.note …）一律不得出現在視圖或 RPC 的輸出中。
--   公開 RPC 的輸入一律有上限：search_places q ≤ 100 字；陣列參數 ≤ 50 個元素、每個 ≤ 64 字；
--     縣市/鄉鎮代碼必須是 5/8 碼數字；超過 → 22023（HTTP 400）。
--   healthcheck()：外部保活排程用（SECURITY DEFINER、唯讀、anon 可呼叫）
--   「今天」一律用 public.taipei_today()。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 公開 RPC 共用的陣列參數檢查：元素數 ≤ 50、每個元素 ≤ 64 字（超過 → 22023）
-- ---------------------------------------------------------------------
create or replace function public.assert_text_array_param(p_name text, p_values text[])
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_values is null then
    return;
  end if;
  if pg_catalog.cardinality(p_values) > 50 then
    raise exception '% 最多 50 個值（收到 %）', p_name, pg_catalog.cardinality(p_values) using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.unnest(p_values) as x where pg_catalog.char_length(x) > 64) then
    raise exception '% 的每個值最多 64 字', p_name using errcode = '22023';
  end if;
end
$$;
comment on function public.assert_text_array_param(text, text[]) is
  '公開 RPC 的陣列參數上限檢查（≤ 50 個元素、每個 ≤ 64 字；否則 22023）';

-- ---------------------------------------------------------------------
-- 依營業時段推算「每月營業日」
--   只看目前有效（valid_during 含今天）且未刪除的時段：
--     weekly / daily → 每週營業的星期（聯集）× 365.25 ÷ 7 ÷ 12
--     lunar_monthly  → 每農曆月固定日數直接加總
--     irregular      → 無法推算（忽略）
--   完全無法推算時回傳 null。
-- ---------------------------------------------------------------------
create or replace function public.venue_operating_days_per_month(p_venue_id uuid)
returns numeric
language plpgsql
stable
set search_path = ''
as $$
declare
  v_weekdays int[] := '{}';
  v_lunar int[] := '{}';
  v_rule jsonb;
  v_week_count int;
  v_lunar_count int;
begin
  for v_rule in
    select s.recurrence
    from public.venue_sessions s
    where s.venue_id = p_venue_id
      and s.deleted_at is null
      and s.valid_during @> public.taipei_today()
  loop
    if v_rule ->> 'kind' = 'weekly' then
      v_weekdays := v_weekdays
        || array(select (e)::int from pg_catalog.jsonb_array_elements_text(v_rule -> 'byday') as e);
    elsif v_rule ->> 'kind' = 'daily' then
      v_weekdays := v_weekdays
        || array(
             select g
             from pg_catalog.generate_series(1, 7) as g
             where not coalesce(v_rule -> 'except_byday', '[]'::jsonb) @> pg_catalog.jsonb_build_array(g)
           );
    elsif v_rule ->> 'kind' = 'lunar_monthly' then
      v_lunar := v_lunar
        || array(select (e)::int from pg_catalog.jsonb_array_elements_text(v_rule -> 'days') as e);
    end if;
  end loop;

  select pg_catalog.count(distinct x) into v_week_count from pg_catalog.unnest(v_weekdays) as x;
  select pg_catalog.count(distinct x) into v_lunar_count from pg_catalog.unnest(v_lunar) as x;
  if v_week_count = 0 and v_lunar_count = 0 then
    return null;
  end if;
  return pg_catalog.round(v_week_count * 365.25 / 7 / 12 + v_lunar_count, 4);
end
$$;
comment on function public.venue_operating_days_per_month(uuid) is
  '依目前有效的營業時段推算每月營業日（weekly/daily 以 365.25/7/12 週換算，農曆固定日直接加總）；無法推算回傳 null';

-- ---------------------------------------------------------------------
-- 攤位費「每營業日」估算
--   納入：rent / management / cleaning / association_dues / electricity / water
--         且為金額型、單位為 per_operating_day / per_calendar_day / per_week / per_month / per_quarter / per_year
--   排除：押金（另列）、抽成（百分比）、報名費/抽籤費、per_event / one_time、per_kwh / per_lamp（依用量）
--   公式：每日估算 = Σ(per_operating_day 金額) + Σ(換算為月費) ÷ 每月營業日
--   需要每月營業日但無法推算 → 估算為 null（estimate_assumptions.reason 說明原因）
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
    if c.amount_min is null then
      v_reason := '百分比抽成，另列';
    elsif c.component = 'deposit' then
      v_reason := '押金另列';
    elsif c.component in ('application', 'lottery') or c.unit in ('per_event', 'one_time') then
      v_reason := '一次性或每檔活動費用，不計入每日估算';
    elsif c.unit in ('per_kwh', 'per_lamp') then
      v_reason := '依用量計費（每度/每盞燈），不計入每日估算';
    elsif c.component not in ('rent', 'management', 'cleaning', 'association_dues', 'electricity', 'water') then
      v_reason := '不計入每日估算';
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
  if pg_catalog.jsonb_array_length(v_included) = 0 then
    v_reason := '沒有可換算成每日的定期費用';
  elsif v_needs_days and v_days is null then
    v_reason := '無法由營業時段推算每月營業日（時段不規則或尚未建檔）';
  end if;

  if v_reason is null then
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
    'reason', v_reason
  );
end
$$;
comment on function public.stall_fee_daily_estimate(uuid) is
  '攤位費方案的每營業日估算（min/max）與假設說明；無法推算時估算為 null';

-- ---------------------------------------------------------------------
-- 視圖：場地卡片（同時供詳細頁使用）
-- ---------------------------------------------------------------------
create or replace view public.v_venue_cards
with (security_invoker = true)
as
select
  v.id,
  v.short_id,
  v.name,
  v.aliases,
  v.venue_kind,
  v.legal_basis,
  v.status,
  v.is_demo,
  v.needs_review,
  v.district_code,
  d.name as district_name,
  d.county_code,
  c.name as county_name,
  c.short_name as county_short_name,
  d.is_outlying,
  v.address,
  extensions.st_x(v.location::extensions.geometry) as lng,
  extensions.st_y(v.location::extensions.geometry) as lat,
  v.description,
  v.manager_org,
  v.contact_phone,
  v.website_url,
  v.social_url,
  -- 只輸出指向「公開場地」的關聯（t30_visibility_refs 已禁止公開場地指向草稿/已刪除場地；此處再保險一次）
  case when exists (select 1 from public.venues pv
                    where pv.id = v.parent_venue_id and pv.deleted_at is null and pv.status <> 'draft')
       then v.parent_venue_id end as parent_venue_id,
  case when exists (select 1 from public.venues mv
                    where mv.id = v.merged_into_id and mv.deleted_at is null and mv.status <> 'draft')
       then v.merged_into_id end as merged_into_id,
  v.verification_level,
  v.verified_at,
  public.freshness_of(v.verified_at, 'venue_core') as freshness,
  v.source_id,
  ds.title as source_title,
  ds.kind as source_kind,
  ds.url as source_url,
  ds.license as source_license,
  ds.attribution_text as source_attribution,
  coalesce(st.session_types, '{}'::text[]) as session_types,
  rent.rent_min,
  rent.rent_max,
  rent.rent_unit,
  rent.fee_verified_at,
  case when rent.rent_unit is null then null else public.freshness_of(rent.fee_verified_at, 'stall_fee') end as fee_freshness,
  rec.recruitment_status,
  v.version,
  v.updated_at
from public.venues v
join public.districts d on d.code = v.district_code
join public.counties c on c.code = d.county_code
left join public.data_sources ds on ds.id = v.source_id
left join lateral (
  select pg_catalog.array_agg(distinct s.session_type order by s.session_type)::text[] as session_types
  from public.venue_sessions s
  where s.venue_id = v.id
    and s.deleted_at is null
    and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
) st on true
left join lateral (
  -- 「最新 rent 區間」：目前有效方案中、最多方案使用的計價單位那一組
  select
    pg_catalog.min(x.amount_min) as rent_min,
    pg_catalog.max(coalesce(x.amount_max, x.amount_min)) as rent_max,
    x.unit::text as rent_unit,
    pg_catalog.max(p.verified_at) as fee_verified_at
  from public.stall_fee_plans p
  join public.stall_fee_components x on x.plan_id = p.id and x.component = 'rent' and x.amount_min is not null
  where p.venue_id = v.id
    and p.deleted_at is null
    and p.valid_during @> public.taipei_today()
  group by x.unit
  order by pg_catalog.count(distinct p.id) desc, x.unit
  limit 1
) rent on true
left join lateral (
  -- 招商狀態：以「實際狀態」（已過截止 → closed）挑最相關的一筆
  select es.status::text as recruitment_status
  from public.recruitments r
  cross join lateral (
    select public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at) as status
  ) es
  where r.venue_id = v.id and r.deleted_at is null
  order by
    case es.status
      when 'open' then 1
      when 'always_open' then 2
      when 'not_announced' then 3
      when 'full' then 4
      else 5
    end,
    r.updated_at desc
  limit 1
) rec on true
where v.deleted_at is null;
comment on view public.v_venue_cards is
  '場地卡片/詳細頁資料（security_invoker；匿名者只看得到公開場地）。is_open_now 由前端計算；'
  'recruitment_status 為實際狀態（open 但已過截止視為 closed），優先序 open > always_open > not_announced > full > closed';

-- ---------------------------------------------------------------------
-- 視圖：每個 district × session_type 的 published 場地數
--   只列出 venue_count > 0 的組合；同一場地有多種時段會分別計入各類型。
--   （區內總場地數請以 v_venue_cards 依 district_code 計數）
-- ---------------------------------------------------------------------
create or replace view public.v_district_venue_counts
with (security_invoker = true)
as
select
  v.district_code,
  d.county_code,
  s.session_type::text as session_type,
  pg_catalog.count(distinct v.id)::int as venue_count
from public.venues v
join public.districts d on d.code = v.district_code
join public.venue_sessions s
  on s.venue_id = v.id
 and s.deleted_at is null
 and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
where v.deleted_at is null
  and v.status = 'published'
group by v.district_code, d.county_code, s.session_type;
comment on view public.v_district_venue_counts is
  '各鄉鎮市區 × 時段類型的 published 場地數（security_invoker）';

-- ---------------------------------------------------------------------
-- 視圖：每個縣市 / 每個鄉鎮市區的 published（未刪除）場地總數
--   每個縣市（22）與鄉鎮市區（368）都有一列，沒有場地時 venue_count = 0；
--   App 不必再撈 v_venue_cards 自行加總。條件寫死 status = 'published'，工作人員看到的數字也一樣。
-- ---------------------------------------------------------------------
create or replace view public.v_county_venue_counts
with (security_invoker = true)
as
select
  c.code as county_code,
  pg_catalog.count(v.id)::int as venue_count
from public.counties c
left join public.districts d on d.county_code = c.code
left join public.venues v
  on v.district_code = d.code
 and v.deleted_at is null
 and v.status = 'published'
group by c.code;
comment on view public.v_county_venue_counts is
  '各縣市 published 場地總數（每個縣市一列，0 也列出；security_invoker）';

create or replace view public.v_district_venue_totals
with (security_invoker = true)
as
select
  d.code as district_code,
  d.county_code,
  pg_catalog.count(v.id)::int as venue_count
from public.districts d
left join public.venues v
  on v.district_code = d.code
 and v.deleted_at is null
 and v.status = 'published'
group by d.code, d.county_code;
comment on view public.v_district_venue_totals is
  '各鄉鎮市區 published 場地總數（每區一列，0 也列出；security_invoker）';

-- ---------------------------------------------------------------------
-- 視圖：攤位費方案摘要
-- ---------------------------------------------------------------------
create or replace view public.v_stall_fee_plan_summary
with (security_invoker = true)
as
select
  p.id as plan_id,
  p.venue_id,
  v.name as venue_name,
  v.short_id as venue_short_id,
  v.is_demo,
  v.district_code,
  d.name as district_name,
  d.county_code,
  c.name as county_name,
  p.plan_label,
  p.location_tier,
  p.goods_scope,
  p.stall_width_m,
  p.stall_depth_m,
  p.size_note,
  p.valid_during,
  (p.valid_during @> public.taipei_today()) as is_current,
  p.observed_at,
  p.verified_at,
  public.freshness_of(p.verified_at, 'stall_fee') as freshness,
  p.verification_level,
  p.source_id,
  ds.title as source_title,
  p.note,
  p.version,
  r.rent_min,
  r.rent_max,
  r.rent_unit,
  coalesce(a.has_electricity_fee, false) as has_electricity_fee,
  coalesce(a.has_water_fee, false) as has_water_fee,
  (a.deposit_min is not null) as has_deposit,
  a.deposit_min,
  a.deposit_max,
  a.deposit_refundable,
  (a.commission_pct_min is not null) as has_commission,
  a.commission_pct_min,
  a.commission_pct_max,
  coalesce(a.components, '[]'::jsonb) as components,
  est.daily_estimate_min,
  est.daily_estimate_max,
  est.estimate_assumptions
from public.stall_fee_plans p
join public.venues v on v.id = p.venue_id and v.deleted_at is null
join public.districts d on d.code = v.district_code
join public.counties c on c.code = d.county_code
left join public.data_sources ds on ds.id = p.source_id
left join lateral (
  select
    pg_catalog.min(x.amount_min) as rent_min,
    pg_catalog.max(coalesce(x.amount_max, x.amount_min)) as rent_max,
    x.unit::text as rent_unit
  from public.stall_fee_components x
  where x.plan_id = p.id and x.component = 'rent' and x.amount_min is not null
  group by x.unit
  order by x.unit
  limit 1
) r on true
left join lateral (
  select
    pg_catalog.bool_or(x.component = 'electricity') as has_electricity_fee,
    pg_catalog.bool_or(x.component = 'water') as has_water_fee,
    pg_catalog.min(x.amount_min) filter (where x.component = 'deposit') as deposit_min,
    pg_catalog.max(coalesce(x.amount_max, x.amount_min)) filter (where x.component = 'deposit') as deposit_max,
    pg_catalog.bool_or(x.refundable) filter (where x.component = 'deposit') as deposit_refundable,
    pg_catalog.min(x.pct_min) filter (where x.component = 'commission') as commission_pct_min,
    pg_catalog.max(coalesce(x.pct_max, x.pct_min)) filter (where x.component = 'commission') as commission_pct_max,
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', x.id,
        'component', x.component,
        'amount_min', x.amount_min,
        'amount_max', x.amount_max,
        'pct_min', x.pct_min,
        'pct_max', x.pct_max,
        'unit', x.unit,
        'refundable', x.refundable,
        'note', x.note
      ) order by x.component, x.id
    ) as components
  from public.stall_fee_components x
  where x.plan_id = p.id
) a on true
left join lateral public.stall_fee_daily_estimate(p.id) est on true
where p.deleted_at is null;
comment on view public.v_stall_fee_plan_summary is
  '攤位費方案摘要：場地/行政區、租金區間、水電是否另計、押金/抽成另列、每營業日估算與假設（security_invoker）';

-- ---------------------------------------------------------------------
-- search_places：縣市 / 鄉鎮市區 / 場地 一次搜尋（台/臺互通）
--   rank：1 = 完全符合、2 = 前綴、3 = 包含（越小越相關）；
--   排序：rank → 種類（county > district > venue）→ 縣市排序 → 名稱長度
--   venue 只回 published 且未刪除。p_limit 上限 50。
--   q 超過 100 字 → 22023（在正規化之前就擋，避免超長輸入耗用 CPU）；p_county_code 必須是 5 碼。
-- ---------------------------------------------------------------------
create or replace function public.search_places(
  q text,
  p_county_code text default null,
  p_limit int default 20
)
returns table (
  kind text,
  id_or_code text,
  title text,
  subtitle text,
  lng double precision,
  lat double precision,
  rank int,
  legal_basis public.legal_basis
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
begin
  if q is not null and pg_catalog.char_length(q) > 100 then
    raise exception '搜尋字串過長（上限 100 字，收到 % 字）', pg_catalog.char_length(q) using errcode = '22023';
  end if;
  if p_county_code is not null and p_county_code !~ '^[0-9]{5}$' then
    raise exception 'p_county_code 必須是 5 碼縣市代碼' using errcode = '22023';
  end if;

  return query
  with params as (
    select x.n, pg_catalog.replace(pg_catalog.replace(x.n, '\', '\\'), '%', '\%') as e
    from (select public.normalize_zh(q) as n) as x
    where x.n is not null and x.n <> ''
  ),
  hits as (
    -- 縣市
    select
      'county'::text as kind,
      c.code as id_or_code,
      c.name as title,
      c.short_name || '・' || coalesce(c.district_count::text, '?') || ' 個鄉鎮市區' as subtitle,
      extensions.st_x(c.centroid::extensions.geometry) as lng,
      extensions.st_y(c.centroid::extensions.geometry) as lat,
      m.r as rank,
      null::public.legal_basis as legal_basis,
      1 as kind_order,
      coalesce(c.sort_order, 999) as sort_key
    from public.counties c
    cross join params p
    cross join lateral (
      select array[public.normalize_zh(c.name), public.normalize_zh(c.short_name), public.normalize_zh(c.name_en)]
             || array(select public.normalize_zh(a) from pg_catalog.unnest(c.aliases) as a) as names
    ) as nm
    cross join lateral (
      select case
               when p.n = any (nm.names) then 1
               when exists (select 1 from pg_catalog.unnest(nm.names) as t where t like p.e || '%') then 2
               when exists (select 1 from pg_catalog.unnest(nm.names) as t where t like '%' || p.e || '%') then 3
             end as r
    ) as m
    where m.r is not null
      and (p_county_code is null or c.code = p_county_code)

    union all

    -- 鄉鎮市區（可用「臺中市東區」「台中東區」「東區」搜尋）
    select
      'district'::text,
      d.code,
      d.name,
      c.name,
      extensions.st_x(d.centroid::extensions.geometry),
      extensions.st_y(d.centroid::extensions.geometry),
      m.r,
      null::public.legal_basis,
      2,
      coalesce(c.sort_order, 999)
    from public.districts d
    join public.counties c on c.code = d.county_code
    cross join params p
    cross join lateral (
      select array[
               public.normalize_zh(d.name),
               public.normalize_zh(c.name || d.name),
               public.normalize_zh(c.short_name || d.name),
               public.normalize_zh(d.name_en)
             ]
             || array(select public.normalize_zh(a) from pg_catalog.unnest(d.aliases) as a) as names
    ) as nm
    cross join lateral (
      select case
               when p.n = any (nm.names) then 1
               when exists (select 1 from pg_catalog.unnest(nm.names) as t where t like p.e || '%') then 2
               when exists (select 1 from pg_catalog.unnest(nm.names) as t where t like '%' || p.e || '%') then 3
             end as r
    ) as m
    where m.r is not null
      and (p_county_code is null or d.county_code = p_county_code)

    union all

    -- 場地（search_norm 由 trigger 維護；pg_trgm GIN index 支援 ≥ 3 字的包含查詢）
    select
      'venue'::text,
      v.id::text,
      v.name,
      c.name || d.name,
      extensions.st_x(v.location::extensions.geometry),
      extensions.st_y(v.location::extensions.geometry),
      case
        when public.normalize_zh(v.name) = p.n
          or p.n = any (array(select public.normalize_zh(a) from pg_catalog.unnest(v.aliases) as a)) then 1
        when public.normalize_zh(v.name) like p.e || '%' then 2
        else 3
      end,
      v.legal_basis,
      3,
      coalesce(c.sort_order, 999)
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    cross join params p
    where v.deleted_at is null
      and v.status = 'published'
      and v.search_norm like '%' || p.e || '%'
      and (p_county_code is null or d.county_code = p_county_code)
  )
  select h.kind, h.id_or_code, h.title, h.subtitle, h.lng, h.lat, h.rank, h.legal_basis
  from hits h
  order by h.rank, h.kind_order, h.sort_key, pg_catalog.char_length(h.title), h.title, h.id_or_code
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
end
$$;
comment on function public.search_places(text, text, int) is
  '搜尋縣市/鄉鎮市區/場地（normalize_zh 正規化，台臺互通）；rank 1=完全符合 2=前綴 3=包含；legal_basis 只有場地列有值；q ≤ 100 字';

-- ---------------------------------------------------------------------
-- venues_in_bbox：地圖可視範圍內的 published 場地（只回地圖標記需要的欄位）
--   p_session_types：只回有任一指定時段類型的場地（null = 不篩選；≤ 50 個值，否則 22023）
--   依距 bbox 中心排序；p_limit 上限 300（ADR-0002 / ADR-0007）
-- ---------------------------------------------------------------------
create or replace function public.venues_in_bbox(
  min_lng double precision,
  min_lat double precision,
  max_lng double precision,
  max_lat double precision,
  p_session_types text[] default null,
  p_limit int default 300
)
returns table (
  id uuid,
  short_id text,
  name text,
  venue_kind public.venue_kind,
  legal_basis public.legal_basis,
  lng double precision,
  lat double precision,
  session_types text[]
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.assert_text_array_param('p_session_types', p_session_types);

  return query
  with env as (
    select extensions.st_makeenvelope(
             least(min_lng, max_lng), least(min_lat, max_lat),
             greatest(min_lng, max_lng), greatest(min_lat, max_lat), 4326) as g
  )
  select
    v.id,
    v.short_id,
    v.name,
    v.venue_kind,
    v.legal_basis,
    extensions.st_x(v.location::extensions.geometry),
    extensions.st_y(v.location::extensions.geometry),
    coalesce(st.session_types, '{}'::text[])
  from public.venues v
  cross join env
  left join lateral (
    select pg_catalog.array_agg(distinct s.session_type order by s.session_type)::text[] as session_types
    from public.venue_sessions s
    where s.venue_id = v.id
      and s.deleted_at is null
      and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
  ) st on true
  where v.deleted_at is null
    and v.status = 'published'
    and (v.location::extensions.geometry) operator(extensions.&&) env.g
    and (p_session_types is null or st.session_types && p_session_types)
  order by (v.location::extensions.geometry) operator(extensions.<->) extensions.st_centroid(env.g), v.id
  limit least(greatest(coalesce(p_limit, 300), 1), 300);
end
$$;
comment on function public.venues_in_bbox(double precision, double precision, double precision, double precision, text[], int) is
  '地圖可視範圍內的 published 場地（WGS84 經緯度 bbox）；p_limit 上限 300';

-- ---------------------------------------------------------------------
-- venues_nearby：附近的 published 場地（KNN <-> 排序，回傳距離公尺）
--   p_radius_m 上限 100 公里；p_limit 上限 200
-- ---------------------------------------------------------------------
create or replace function public.venues_nearby(
  p_lng double precision,
  p_lat double precision,
  p_radius_m int default 5000,
  p_limit int default 50
)
returns table (
  id uuid,
  short_id text,
  name text,
  venue_kind public.venue_kind,
  legal_basis public.legal_basis,
  lng double precision,
  lat double precision,
  session_types text[],
  distance_m double precision
)
language sql
stable
set search_path = ''
as $$
  with pt as (
    select extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography as g
  )
  select
    v.id,
    v.short_id,
    v.name,
    v.venue_kind,
    v.legal_basis,
    extensions.st_x(v.location::extensions.geometry),
    extensions.st_y(v.location::extensions.geometry),
    coalesce(st.session_types, '{}'::text[]),
    extensions.st_distance(v.location, pt.g)
  from public.venues v
  cross join pt
  left join lateral (
    select pg_catalog.array_agg(distinct s.session_type order by s.session_type)::text[] as session_types
    from public.venue_sessions s
    where s.venue_id = v.id
      and s.deleted_at is null
      and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
  ) st on true
  where v.deleted_at is null
    and v.status = 'published'
    and extensions.st_dwithin(v.location, pt.g, least(greatest(coalesce(p_radius_m, 5000), 1), 100000)::double precision)
  order by v.location operator(extensions.<->) pt.g, v.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;
comment on function public.venues_nearby(double precision, double precision, int, int) is
  '附近 published 場地（KNN 排序，distance_m 為公尺）；半徑上限 100 公里';

-- ---------------------------------------------------------------------
-- venue_daily_fee_range(venue_id)：場地「目前有效」攤位費方案的每營業日估算範圍
--   daily_fee_min = 各方案 daily_estimate_min 的最小值；daily_fee_max = 各方案 daily_estimate_max 的最大值
--   （無法估算的方案略過；全部無法估算 → null）；has_commission = 任一現行方案含抽成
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
      where x.plan_id = p.id and x.component = 'commission'
    )), false)
  from public.stall_fee_plans p
  left join lateral public.stall_fee_daily_estimate(p.id) e on true
  where p.venue_id = p_venue_id
    and p.deleted_at is null
    and p.valid_during @> public.taipei_today()
$$;
comment on function public.venue_daily_fee_range(uuid) is
  '場地現行攤位費方案的每營業日估算範圍（min/max）與是否含抽成方案';

-- ---------------------------------------------------------------------
-- find_venues：攤販主力查詢（「這週六、30 公里內、每天攤位費 ≤ 1,000、收食品攤、招商中」）
--   只回 published 且未刪除的場地；legal_basis = 'unknown' 預設排除（p_include_unknown_legal = true 才包含）。
--   篩選：
--     p_lng/p_lat + p_radius_km  半徑（geography 距離；半徑上限 300 km；只給座標不給半徑 → 不限距離、依距離排序）
--     p_weekday（ISO 1–7）       有「目前或未來有效」的時段在該日營業：
--                                 weekly 的 byday 含該日、daily 且 except_byday 不含該日；
--                                 lunar_monthly / irregular 不視為符合
--     p_session_types            同一個時段需同時符合類型與星期（例：週日的夜市）
--     p_max_daily_fee            場地現行方案每營業日估算的 min ≤ 上限；無法估算者排除（抽成以 has_commission 標示）
--     p_goods                    goods_categories 代碼；選大類（food）含其子類，選子類也符合只標大類的場地
--     p_recruiting_only          有實際狀態為 open / always_open 的招商（已過截止視為 closed）
--     p_county_code / p_district_code（必須是 5 / 8 碼數字）
--   排序：有座標 → 距離；否則 → 名稱。p_limit 夾在 1–50；p_offset 夾在 0–10000；半徑上限 300 km。
--   錯誤：22023（p_lng/p_lat 只給一個、半徑沒座標或 ≤ 0、星期不在 1–7、費用上限 < 0、
--         陣列參數超過 50 個值或單值超過 64 字、代碼格式不符）
--
--   ⚠ 效能（已知、P1 接受）：有 p_max_daily_fee 時，會對「所有」通過便宜條件的候選場地逐一呼叫
--     venue_daily_fee_range → stall_fee_daily_estimate（plpgsql，O(候選數)）。
--     實測（本機 PG16 + PostGIS 3.4，3,000 個 published 場地、各 1 方案 3 組成 1 時段，anon，2026-11-30）：
--       find_venues(p_limit => 50)                                         ≈ 40–55 ms
--       find_venues(p_max_daily_fee => 0 或 1000, p_limit => 50)            ≈ 0.65–0.80 s（約 15–20 倍）
--       find_venues(座標 + p_radius_km => 5 + p_max_daily_fee => 1000)     ≈ 0.55 s
--     （安全審查在同樣資料量量到 26 ms → 743 ms，約 28 倍）
--     P1 臺中試點只有數十個場地，影響可忽略。全國擴充（場地數千以上）前要改成「預先計算」：
--     venues 加 daily_fee_min / daily_fee_max / has_commission，由 stall_fee_plans / stall_fee_components /
--     venue_sessions 的 trigger 維護（或每日 refresh 的 materialized view），篩選改成一般欄位比較。
--     在那之前，p_limit / p_offset / 半徑的上限必須維持。
-- ---------------------------------------------------------------------
create or replace function public.find_venues(
  p_lng double precision default null,
  p_lat double precision default null,
  p_radius_km numeric default null,
  p_weekday smallint default null,
  p_session_types text[] default null,
  p_max_daily_fee integer default null,
  p_goods text[] default null,
  p_recruiting_only boolean default false,
  p_county_code text default null,
  p_district_code text default null,
  p_include_unknown_legal boolean default false,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  id uuid,
  short_id text,
  name text,
  venue_kind public.venue_kind,
  legal_basis public.legal_basis,
  district_code text,
  district_name text,
  county_code text,
  county_name text,
  lng double precision,
  lat double precision,
  distance_m double precision,
  session_types text[],
  weekdays smallint[],
  daily_fee_min integer,
  daily_fee_max integer,
  has_commission boolean,
  recruitment_status text,
  verification_level public.verification_level,
  verified_at timestamptz,
  freshness text,
  is_demo boolean
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := public.taipei_today();
  v_pt extensions.geography;
  v_radius_m double precision;
  v_types text[] := case when pg_catalog.cardinality(p_session_types) > 0 then p_session_types end;
  v_goods text[] := case when pg_catalog.cardinality(p_goods) > 0 then p_goods end;
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset int := least(greatest(coalesce(p_offset, 0), 0), 10000);
  v_unknown boolean := coalesce(p_include_unknown_legal, false);
  v_recruiting boolean := coalesce(p_recruiting_only, false);
begin
  -- 參數檢查
  if (p_lng is null) <> (p_lat is null) then
    raise exception 'p_lng 與 p_lat 必須同時提供' using errcode = '22023';
  end if;
  if p_lng is not null then
    if p_lng not between -180 and 180 or p_lat not between -90 and 90 then
      raise exception '座標超出 WGS84 範圍：(%, %)', p_lng, p_lat using errcode = '22023';
    end if;
    v_pt := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;
  if p_radius_km is not null then
    if v_pt is null then
      raise exception 'p_radius_km 需要同時提供 p_lng / p_lat' using errcode = '22023';
    end if;
    if p_radius_km <= 0 then
      raise exception 'p_radius_km 必須大於 0' using errcode = '22023';
    end if;
    v_radius_m := (least(p_radius_km, 300) * 1000)::double precision;
  end if;
  if p_weekday is not null and p_weekday not between 1 and 7 then
    raise exception 'p_weekday 必須是 ISO 星期 1（週一）到 7（週日）' using errcode = '22023';
  end if;
  if p_max_daily_fee is not null and p_max_daily_fee < 0 then
    raise exception 'p_max_daily_fee 不可小於 0' using errcode = '22023';
  end if;
  perform public.assert_text_array_param('p_session_types', p_session_types);
  perform public.assert_text_array_param('p_goods', p_goods);
  if p_county_code is not null and p_county_code !~ '^[0-9]{5}$' then
    raise exception 'p_county_code 必須是 5 碼縣市代碼' using errcode = '22023';
  end if;
  if p_district_code is not null and p_district_code !~ '^[0-9]{8}$' then
    raise exception 'p_district_code 必須是 8 碼鄉鎮市區代碼' using errcode = '22023';
  end if;

  return query
  with cand as (
    -- 1) 便宜的條件先篩（行政區、合法依據、距離、時段、商品、招商）
    select
      v.id as venue_id,
      v.short_id as v_short_id,
      v.name as v_name,
      v.venue_kind as v_kind,
      v.legal_basis as v_legal,
      v.district_code as v_district_code,
      d.name as v_district_name,
      d.county_code as v_county_code,
      c.name as v_county_name,
      v.location as v_location,
      v.verification_level as v_level,
      v.verified_at as v_verified_at,
      v.is_demo as v_is_demo,
      case when v_pt is null then null::double precision
           else extensions.st_distance(v.location, v_pt) end as v_distance
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    where v.deleted_at is null
      and v.status = 'published'
      and (v_unknown or v.legal_basis <> 'unknown'::public.legal_basis)
      and (p_county_code is null or d.county_code = p_county_code)
      and (p_district_code is null or v.district_code = p_district_code)
      and (v_radius_m is null or extensions.st_dwithin(v.location, v_pt, v_radius_m))
      and (
        (v_types is null and p_weekday is null)
        or exists (
          select 1
          from public.venue_sessions s
          where s.venue_id = v.id
            and s.deleted_at is null
            and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
            and (v_types is null or s.session_type::text = any (v_types))
            and (
              p_weekday is null
              or (s.recurrence ->> 'kind' = 'weekly'
                  and s.recurrence -> 'byday' @> pg_catalog.jsonb_build_array(p_weekday))
              or (s.recurrence ->> 'kind' = 'daily'
                  and not coalesce(s.recurrence -> 'except_byday', '[]'::jsonb)
                          @> pg_catalog.jsonb_build_array(p_weekday))
            )
        )
      )
      and (
        v_goods is null
        or exists (
          select 1
          from public.venue_goods vg
          join public.goods_categories gc on gc.code = vg.category_code
          where vg.venue_id = v.id
            and (
              gc.code = any (v_goods)
              or gc.parent_code = any (v_goods)
              or gc.code in (select g2.parent_code from public.goods_categories g2 where g2.code = any (v_goods))
            )
        )
      )
      and (
        not v_recruiting
        or exists (
          select 1
          from public.recruitments r
          where r.venue_id = v.id
            and r.deleted_at is null
            and public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at)
                in ('open'::public.recruitment_status, 'always_open'::public.recruitment_status)
        )
      )
  ),
  priced as (
    -- 2) 有費用上限時才對所有候選計算估算（否則只對分頁結果計算）
    --    O(候選數) 的 plpgsql 估算：見函式說明的效能註記（全國擴充前改為預先計算欄位）
    select cand.*, f.daily_fee_min as f_min, f.daily_fee_max as f_max, f.has_commission as f_commission
    from cand
    left join lateral (
      select x.daily_fee_min, x.daily_fee_max, x.has_commission
      from public.venue_daily_fee_range(cand.venue_id) x
      where p_max_daily_fee is not null
    ) f on true
    where p_max_daily_fee is null or f.daily_fee_min <= p_max_daily_fee
  ),
  page as (
    select priced.*
    from priced
    order by priced.v_distance asc nulls last, priced.v_name, priced.venue_id
    limit v_limit offset v_offset
  )
  select
    pr.venue_id,
    pr.v_short_id,
    pr.v_name,
    pr.v_kind,
    pr.v_legal,
    pr.v_district_code,
    pr.v_district_name,
    pr.v_county_code,
    pr.v_county_name,
    extensions.st_x(pr.v_location::extensions.geometry),
    extensions.st_y(pr.v_location::extensions.geometry),
    pr.v_distance,
    coalesce(st.session_types, '{}'::text[]),
    coalesce(wk.weekdays, '{}'::smallint[]),
    coalesce(pr.f_min, fee.daily_fee_min),
    coalesce(pr.f_max, fee.daily_fee_max),
    coalesce(pr.f_commission, fee.has_commission, false),
    rec.recruitment_status,
    pr.v_level,
    pr.v_verified_at,
    public.freshness_of(pr.v_verified_at, 'venue_core'),
    pr.v_is_demo
  from page pr
  left join lateral (
    select x.daily_fee_min, x.daily_fee_max, x.has_commission
    from public.venue_daily_fee_range(pr.venue_id) x
    where p_max_daily_fee is null
  ) fee on true
  left join lateral (
    select pg_catalog.array_agg(distinct s.session_type order by s.session_type)::text[] as session_types
    from public.venue_sessions s
    where s.venue_id = pr.venue_id
      and s.deleted_at is null
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
  ) st on true
  left join lateral (
    -- 營業星期（weekly 的 byday ∪ daily 扣除 except_byday）；農曆/不定期不列入
    select pg_catalog.array_agg(distinct wd.d order by wd.d) as weekdays
    from public.venue_sessions s
    cross join lateral (
      select (e.value)::smallint as d
      from pg_catalog.jsonb_array_elements_text(
             case when s.recurrence ->> 'kind' = 'weekly' then s.recurrence -> 'byday' else '[]'::jsonb end
           ) as e(value)
      union all
      select g::smallint
      from pg_catalog.generate_series(1, 7) as g
      where s.recurrence ->> 'kind' = 'daily'
        and not coalesce(s.recurrence -> 'except_byday', '[]'::jsonb) @> pg_catalog.jsonb_build_array(g)
    ) as wd
    where s.venue_id = pr.venue_id
      and s.deleted_at is null
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
  ) wk on true
  left join lateral (
    select es.status::text as recruitment_status
    from public.recruitments r
    cross join lateral (
      select public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at) as status
    ) es
    where r.venue_id = pr.venue_id and r.deleted_at is null
    order by
      case es.status
        when 'open' then 1
        when 'always_open' then 2
        when 'not_announced' then 3
        when 'full' then 4
        else 5
      end,
      r.updated_at desc
    limit 1
  ) rec on true
  order by pr.v_distance asc nulls last, pr.v_name, pr.venue_id;
end
$$;
comment on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer) is
  '攤販找攤位：星期/距離/時段類型/每營業日攤位費上限/商品類別/招商中/行政區篩選；預設排除合法依據未查證的場地；limit 上限 50';

-- ---------------------------------------------------------------------
-- healthcheck()：外部保活排程（Cloudflare Worker Cron，每天 2 次；ADR-0002 §8）呼叫 POST /rest/v1/rpc/healthcheck
--   SECURITY DEFINER、唯讀（STABLE），回傳 {"now": 伺服器時間, "counties": 縣市數}
-- ---------------------------------------------------------------------
create or replace function public.healthcheck()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'now', pg_catalog.now(),
    'counties', (select pg_catalog.count(*) from public.counties)
  )
$$;
comment on function public.healthcheck() is '保活/健康檢查（唯讀）：回傳 {now, counties}；anon 可呼叫';
