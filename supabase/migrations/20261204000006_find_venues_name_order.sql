-- =====================================================================
-- 攤販人生 ‧ 20261204000006：find_venues 的名稱排序固定用字碼順序（C collation）
--
-- 問題：find_venues 沒有座標時依名稱排、距離相同時也靠名稱排，原本用資料庫預設的排序規則（collation）。
--       各環境的預設不同：本機測試庫是 C.UTF-8（依字碼），CI 的 postgis/postgis 映像是 en_US.utf8
--       （glibc：比較時忽略空白、英文字母不分大小寫），ICU 的 en-US 也不分大小寫；正式環境要看 Supabase 建庫時的設定。
--       同一批場地在不同環境排出不同順序，示意資料模式（src/lib/findVenues.ts）又固定依字碼排——兩邊對不上，
--       「載入更多」的分頁邊界也跟著變。
-- 怎麼修：兩個 ORDER BY 的名稱加上 collate pg_catalog."C"（依 Unicode 字碼，與前端 compareCodePoint 相同）。
--       其餘內容與 20261130000010 的 find_venues 一字不差（參數、回傳欄位、volatility、search_path 都不變；
--       函式說明、效能註記見該檔）。create or replace 保留原本的權限，這裡再明列一次（同 20261130000012）。
-- 驗證：supabase/tests/69_find_shared.sql（前端與 DB 共用案例 src/lib/__tests__/fixtures/find_cases.json；
--       「找攤位案例 子／丑」在 en_US、「找攤位案例B／a」在 en_US 與 ICU 都會對調）。
-- 本檔可以重跑（只有 create or replace、comment、grant）。
-- =====================================================================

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
    order by priced.v_distance asc nulls last, priced.v_name collate pg_catalog."C", priced.venue_id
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
  order by pr.v_distance asc nulls last, pr.v_name collate pg_catalog."C", pr.venue_id;
end
$$;
comment on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer) is
  '攤販找攤位：星期/距離/時段類型/每營業日攤位費上限/商品類別/招商中/行政區篩選；預設排除合法依據未查證的場地；limit 上限 50';

grant execute on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer)
  to anon, authenticated, service_role;
