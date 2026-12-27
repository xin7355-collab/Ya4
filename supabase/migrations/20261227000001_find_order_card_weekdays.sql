-- =====================================================================
-- 攤販人生 ‧ 20261227000001：清單把現在能報名、有攤位費的排前面；鄉鎮市區頁的卡片也有營業星期
--
-- 一、清單的先後
-- 問題：「找攤位」沒開定位時照名稱的字碼排。2026-12-27 正式資料 1,160 個場地，第一頁 20 筆裡沒有一個在招商、只有 3 個
--       有攤位費；全國有 19 個場地現在能報名、108 個有現行攤位費，要一直往下捲或自己設條件才看得到。
--       APP_SPEC §1.1：排序以「攤販要做擺攤決定」為準。
-- 怎麼修：沒有座標時分四段，同一段再照名稱：
--         0 現在能報名（招商中、常態招商；快截止的在前，沒有截止日的在後）
--         1 有攤位費（場地頁列得出來的方案，同 has_fee_plan）
--         2 知道每週哪幾天營業（同 weekdays 有值）
--         3 其他
--       只看資料本身，不看合法性類別，也沒有付費排序（公開的排序政策在 src/constants/policies.ts，一起改）。
--       有座標時照距離，和原本一樣；只看招商中時大家都在第 0 段，也和原本一樣（快截止的在前）。
--       照縣市排（p_by_area）時先照縣市、鄉鎮市區，同一區裡照上面的順序。
--       鄉鎮市區頁一次讀完一整區，由 App 用同一套規則排（src/lib/venueOrder.ts）。
--
-- 二、v_venue_cards 多一欄 weekdays（加在最後一欄）
-- 問題：「找攤位」的卡片寫「週二–週日」，同一個場地在鄉鎮市區頁的卡片卻沒有，要點進去才知道哪天有市場。
-- 怎麼修：和 find_venues 的 weekdays 同一個算法：每週哪幾天＋每天（扣掉公休日），只算還沒結束的時段；
--         農曆、不定期、還不知道的不算。
--
-- 其餘內容與 20261226000011 一字不差。沒有改資料表與資料，參數、回傳欄位、權限都不變，舊版 App 照樣能用。
-- 效能：三份「哪些場地有」先各算一次再對，不是每個候選場地查三次；有座標時不算。正式資料的副本量過，見 DATABASE.md §5.2。
-- 驗證：supabase/tests/90_find_venues.sql（四段的先後、兩處 weekdays 一致）、69_find_shared.sql（和示意資料模式共用的案例）、
--       42_column_privacy.sql（anon 讀得到新欄位）。
-- 本檔可以重跑。
-- =====================================================================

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
  v.updated_at,
  -- 場地頁列得出攤位費方案（目前有效＋未來生效，不含已結束；與 src/lib/fee.ts 的 publicFeePlans 同一條線）。
  -- create or replace view 只能把新欄位加在最後
  exists (
    select 1
    from public.stall_fee_plans fp
    where fp.venue_id = v.id
      and fp.deleted_at is null
      and (upper_inf(fp.valid_during) or upper(fp.valid_during) > public.taipei_today())
  ) as has_fee_plan,
  -- 目前有效的方案全部限定品項（沒有一個「不限品項」）：卡片寫「只適用部分品項」（src/lib/fee.ts 的 isFeeGoodsLimited 同一條線）
  coalesce((
    select pg_catalog.bool_and(gp.goods_scope <> 'any'::public.goods_scope)
    from public.stall_fee_plans gp
    where gp.venue_id = v.id
      and gp.deleted_at is null
      and gp.valid_during @> public.taipei_today()
  ), false) as fee_goods_limited,
  -- 招商中的最後一天（有好幾筆招商中時取最早截止的）：卡片寫「12/28（一）截止」
  (
    select pg_catalog.min(public.recruitment_last_day(rl.status, rl.apply_window, rl.deadline_at))
    from public.recruitments rl
    where rl.venue_id = v.id
      and rl.deleted_at is null
  ) as recruitment_last_day,
  -- 每週哪幾天營業（與 find_venues 的 weekdays 同一個算法）；不知道、農曆、不定期＝空的
  coalesce(wk.weekdays, '{}'::smallint[]) as weekdays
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
  where s.venue_id = v.id
    and s.deleted_at is null
    and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
) wk on true
where v.deleted_at is null;
comment on view public.v_venue_cards is
  '場地卡片/詳細頁資料（security_invoker；匿名者只看得到公開場地）。is_open_now 由前端計算；'
  'recruitment_status 為實際狀態（open 但已過截止視為 closed），優先序 open > always_open > not_announced > full > closed；has_fee_plan＝場地頁列得出至少一個攤位費方案（目前有效或未來生效）；fee_goods_limited＝目前有效的方案全部限定品項；'
  'recruitment_last_day＝招商中的最後一天（台灣日期；好幾筆時取最早截止的；常態招商、沒寫截止、不是招商中為 null）；weekdays＝每週哪幾天營業（不知道、農曆、不定期＝空的）';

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
  p_offset integer default 0,
  p_by_area boolean default false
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
  is_demo boolean,
  has_fee_plan boolean,
  fee_goods_limited boolean,
  recruitment_last_day date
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
  v_by_area boolean := coalesce(p_by_area, false);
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
  with hiring as materialized (
    -- 清單的先後要用的三份「哪些場地有」：各算一次再對，不必每個候選場地都查一次；有座標時照距離排，都不算（空的）
    -- 現在能報名的場地，和最早截止的那一天
    select r.venue_id as hiring_id,
           pg_catalog.min(public.recruitment_last_day(r.status, r.apply_window, r.deadline_at)) as closing
    from public.recruitments r
    where v_pt is null
      and r.deleted_at is null
      and public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at)
          in ('open'::public.recruitment_status, 'always_open'::public.recruitment_status)
    group by r.venue_id
  ),
  with_fee as materialized (
    -- 有攤位費：與 has_fee_plan 同一條線（目前有效＋未來生效，不含已結束）
    select distinct fp.venue_id as fee_id
    from public.stall_fee_plans fp
    where v_pt is null
      and fp.deleted_at is null
      and (pg_catalog.upper_inf(fp.valid_during) or pg_catalog.upper(fp.valid_during) > v_today)
  ),
  with_days as materialized (
    -- 知道每週哪幾天營業：與 weekdays 有值同一條線（每週、每天至少有一天，is_valid_recurrence 保證）
    select distinct s.venue_id as days_id
    from public.venue_sessions s
    where v_pt is null
      and s.deleted_at is null
      and s.recurrence ->> 'kind' in ('weekly', 'daily')
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
  ),
  cand as (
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
           else extensions.st_distance(v.location, v_pt) end as v_distance,
      -- 清單的先後（沒有座標時）：0 現在能報名 → 1 有攤位費 → 2 知道每週哪幾天營業 → 3 其他；有座標時都是 null，不影響距離的順序
      case
        when v_pt is not null then null
        when hiring.hiring_id is not null then 0
        when with_fee.fee_id is not null then 1
        when with_days.days_id is not null then 2
        else 3
      end as v_rank,
      -- 現在能報名的裡面，快截止的在前，沒有截止日的在後
      hiring.closing as v_closing,
      -- 照縣市排（p_by_area）：縣市照地圖的順序（sort_order），鄉鎮市區照代碼；沒要照縣市排時都是 null，不影響順序
      case when v_by_area then c.sort_order end as v_county_sort,
      case when v_by_area then v.district_code end as v_district_sort
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    left join hiring on hiring.hiring_id = v.id
    left join with_fee on with_fee.fee_id = v.id
    left join with_days on with_days.days_id = v.id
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
    order by priced.v_county_sort asc nulls last, priced.v_district_sort asc nulls last,
             priced.v_distance asc nulls last, priced.v_rank asc nulls last, priced.v_closing asc nulls last,
             priced.v_name collate pg_catalog."C", priced.venue_id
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
    pr.v_is_demo,
    -- 與 v_venue_cards.has_fee_plan 相同（目前有效＋未來生效，不含已結束）；只對這一頁的場地算
    exists (
      select 1
      from public.stall_fee_plans fp
      where fp.venue_id = pr.venue_id
        and fp.deleted_at is null
        and (pg_catalog.upper_inf(fp.valid_during) or pg_catalog.upper(fp.valid_during) > v_today)
    ),
    -- 與 v_venue_cards.fee_goods_limited 相同；只對這一頁的場地算
    coalesce((
      select pg_catalog.bool_and(gp.goods_scope <> 'any'::public.goods_scope)
      from public.stall_fee_plans gp
      where gp.venue_id = pr.venue_id
        and gp.deleted_at is null
        and gp.valid_during @> v_today
    ), false),
    -- 與 v_venue_cards.recruitment_last_day 相同；只對這一頁的場地算
    (
      select pg_catalog.min(public.recruitment_last_day(rl.status, rl.apply_window, rl.deadline_at))
      from public.recruitments rl
      where rl.venue_id = pr.venue_id
        and rl.deleted_at is null
    )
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
  order by pr.v_county_sort asc nulls last, pr.v_district_sort asc nulls last,
           pr.v_distance asc nulls last, pr.v_rank asc nulls last, pr.v_closing asc nulls last,
           pr.v_name collate pg_catalog."C", pr.venue_id;
end
$$;
comment on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer, boolean) is
  '攤販找攤位：星期/距離/時段類型/每營業日攤位費上限/商品類別/招商中/行政區篩選；預設排除合法依據未查證的場地；limit 上限 50；has_fee_plan＝場地頁列得出至少一個攤位費方案；fee_goods_limited＝目前有效的方案全部限定品項；'
  'recruitment_last_day＝招商中的最後一天；排序：有座標依距離；沒有座標時現在能報名的在前（快截止的先），再來是有攤位費的、知道每週哪幾天營業的，其他依名稱；p_by_area＝先照縣市、鄉鎮市區排';

revoke all on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer, boolean)
  from public;
grant execute on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer, boolean)
  to anon, authenticated, service_role;
