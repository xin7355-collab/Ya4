-- =====================================================================
-- 攤販人生 ‧ 20261225000006：清單卡片知道「這個場地有沒有攤位費資料」（has_fee_plan）
--
-- 問題：清單卡片算不出金額時一律寫「攤位費見詳情」。正式資料 1,153 個公開場地裡有 1,071 個沒有任何攤位費方案
--       （2026-12-25 數），攤販點進去只看到「尚無攤位費資料」。卡片分不出「有資料但算不出一個數字」（只有抽成、
--       只有管理費）和「根本沒有資料」：v_venue_cards 只有租金，find_venues 只有每營業日估算，兩者都沒有這個訊息。
-- 怎麼修：v_venue_cards 與 find_venues 各多一欄 has_fee_plan，都加在最後一欄。
--       true＝場地頁列得出至少一個方案：未刪除、目前有效或未來生效；已經結束的不算（場地頁也不列）。
--       其餘內容與 20261130000010（v_venue_cards）、20261204000006（find_venues）一字不差。
-- 為什麼 find_venues 要 drop 再 create：回傳欄位變了，create or replace 不能改。整支 migration 在同一個交易裡，
--       外面看不到「函式不見了」的空檔；權限會跟著舊函式消失，所以最後重新設定（同 20261130000012）。
--       參數一字不差，舊版 App 照樣叫得到，只是多收到一個用不到的欄位。
-- 影響：沒有改資料表與資料。視圖維持 security_invoker（照查詢者的 RLS），兩邊讀的欄位 anon 原本就讀得到。
--       App 端 null（舊快取、資料庫還沒更新）照舊寫「攤位費見詳情」（src/lib/fee.ts cardFeeDisplay）。
-- 驗證：supabase/tests/90_find_venues.sql（欄位、和 v_venue_cards 一致、已結束與未來生效）、
--       69_find_shared.sql（和示意資料模式共用的案例）、42_column_privacy.sql（anon 讀得到）。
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
  ) as has_fee_plan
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
  'recruitment_status 為實際狀態（open 但已過截止視為 closed），優先序 open > always_open > not_announced > full > closed；has_fee_plan＝場地頁列得出至少一個攤位費方案（目前有效或未來生效）';

drop function if exists public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer);

create function public.find_venues(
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
  is_demo boolean,
  has_fee_plan boolean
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
    pr.v_is_demo,
    -- 與 v_venue_cards.has_fee_plan 相同（目前有效＋未來生效，不含已結束）；只對這一頁的場地算
    exists (
      select 1
      from public.stall_fee_plans fp
      where fp.venue_id = pr.venue_id
        and fp.deleted_at is null
        and (pg_catalog.upper_inf(fp.valid_during) or pg_catalog.upper(fp.valid_during) > v_today)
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
  order by pr.v_distance asc nulls last, pr.v_name collate pg_catalog."C", pr.venue_id;
end
$$;
comment on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer) is
  '攤販找攤位：星期/距離/時段類型/每營業日攤位費上限/商品類別/招商中/行政區篩選；預設排除合法依據未查證的場地；limit 上限 50；has_fee_plan＝場地頁列得出至少一個攤位費方案';

revoke all on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer)
  from public;
grant execute on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer)
  to anon, authenticated, service_role;
