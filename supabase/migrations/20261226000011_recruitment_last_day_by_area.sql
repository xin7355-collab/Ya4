-- =====================================================================
-- 攤販人生 ‧ 20261226000011：招商哪天截止（recruitment_last_day）；清單可以照縣市、鄉鎮市區排（p_by_area）
--
-- 一、招商哪天截止
-- 問題：清單卡片只寫「招商中」，不寫哪天截止，要一張一張點進場地頁才知道；「只看招商中」又照名稱排。2026-12-26 正式資料
--       招商中的 6 筆裡有 4 筆 12/28 截止，和到 2027/07/27 的、常態招商的混在一起，攤販很容易錯過。
-- 怎麼修：v_venue_cards 與 find_venues 各多一欄 recruitment_last_day，都加在最後一欄；get_venue_detail 的 venue 段跟著
--       多給（那一段就是卡片的欄位；App 讀的和函式給的要一樣，venueDetailContract.test.ts 會比）。
--       值是「還能報名的最後一天」（台灣日期），由 recruitment_last_day() 一處算：
--         截止時刻剛好是台灣 00:00 → 前一天；報名期間的上界不含 → 前一天；兩個都有取早的。
--         常態招商、沒寫截止、不是招商中（尚未公告、額滿、已截止）＝null。好幾筆招商中時取最早截止的，免得錯過。
--       find_venues：p_recruiting_only 而且沒有座標時，照這一天由近到遠，沒有截止日的排後面，同一天再照名稱。
--
-- 二、照縣市、鄉鎮市區排
-- 問題：首頁的「清單」依縣市、鄉鎮市區分組，資料卻是照名稱一頁一頁拿：第一頁 20 筆散在 11 個縣市，「臺北市」底下只有
--       1 個場地（實際 118 個），看起來像只收了這些；往下捲時，新拿到的又插回已經捲過的縣市裡，看不到。
-- 怎麼修：find_venues 多一個參數 p_by_area（預設 false）：先照 counties.sort_order、再照鄉鎮市區代碼，同一區裡照原本的
--       順序（有座標依距離、只看招商中時快截止的在前、其他依名稱）。一頁接一頁就是照縣市往下列。
--
-- 沒有送這兩種條件時，順序和原本一樣（有座標時照距離、其他照名稱）；其餘內容與 20261226000010 一字不差。
-- 為什麼 find_venues 要 drop 再 create：回傳欄位與參數變了，create or replace 不能改（同 20261226000010）。整支 migration
--       在同一個交易裡，外面看不到「函式不見了」的空檔；權限會跟著舊函式消失，所以最後重新設定。
--       新參數有預設值，舊版 App 照樣叫得到，只是多收到一個用不到的欄位。
-- 影響：沒有改資料表與資料。視圖維持 security_invoker（照查詢者的 RLS）；招商的狀態、報名期間、截止時刻訪客原本就讀得到。
--       App 端 null（舊快取、資料庫還沒更新）不寫哪天截止（src/lib/recruitment.ts cardRecruitment）。
-- 驗證：supabase/tests/90_find_venues.sql（欄位、三處一致、各種期間與截止時刻、排序與分頁）、69_find_shared.sql（和示意資料
--       模式共用的案例，含照縣市排）、43_venue_detail.sql（場地頁的欄位）、42_column_privacy.sql（anon 讀得到）。
-- 本檔可以重跑。
-- =====================================================================

-- 一筆招商還能報名的最後一天（台灣日期）；不是招商中、沒有截止＝null。與 src/lib/recruitment.ts recruitmentLastDay 相同
create or replace function public.recruitment_last_day(
  p_status public.recruitment_status,
  p_apply_window daterange,
  p_deadline_at timestamptz
)
returns date
language sql
stable
parallel safe
set search_path = ''
as $$
  select case
           when public.recruitment_effective_status(p_status, p_apply_window, p_deadline_at) = 'open'::public.recruitment_status
           -- least 不看 null：只寫其中一個時就用那一個
           then least(
                  -- 截止那一刻（含）起不能報名：剛好是台灣 00:00 時，最後一天是前一天
                  ((p_deadline_at - interval '1 microsecond') at time zone 'Asia/Taipei')::date,
                  case when not pg_catalog.upper_inf(p_apply_window) then pg_catalog.upper(p_apply_window) - 1 end
                )
         end
$$;
comment on function public.recruitment_last_day(public.recruitment_status, daterange, timestamptz) is
  '招商中（實際狀態 open）還能報名的最後一天（台灣日期）：截止時刻與報名期間取早的；不是招商中、沒有截止為 null';
revoke all on function public.recruitment_last_day(public.recruitment_status, daterange, timestamptz) from public;
grant execute on function public.recruitment_last_day(public.recruitment_status, daterange, timestamptz)
  to anon, authenticated, service_role;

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
  ) as recruitment_last_day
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
  'recruitment_status 為實際狀態（open 但已過截止視為 closed），優先序 open > always_open > not_announced > full > closed；has_fee_plan＝場地頁列得出至少一個攤位費方案（目前有效或未來生效）；fee_goods_limited＝目前有效的方案全部限定品項；'
  'recruitment_last_day＝招商中的最後一天（台灣日期；好幾筆時取最早截止的；常態招商、沒寫截止、不是招商中為 null）';

drop function if exists public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer);
drop function if exists public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer, boolean);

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
           else extensions.st_distance(v.location, v_pt) end as v_distance,
      -- 只看招商中、沒有座標時，快截止的排前面；其他情況不排也不算（不必每個候選場地都查一次招商）
      case when v_recruiting and v_pt is null then (
        select pg_catalog.min(public.recruitment_last_day(rl.status, rl.apply_window, rl.deadline_at))
        from public.recruitments rl
        where rl.venue_id = v.id and rl.deleted_at is null
      ) end as v_closing,
      -- 照縣市排（p_by_area）：縣市照地圖的順序（sort_order），鄉鎮市區照代碼；沒要照縣市排時都是 null，不影響順序
      case when v_by_area then c.sort_order end as v_county_sort,
      case when v_by_area then v.district_code end as v_district_sort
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
    order by priced.v_county_sort asc nulls last, priced.v_district_sort asc nulls last,
             priced.v_distance asc nulls last, priced.v_closing asc nulls last,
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
           pr.v_distance asc nulls last, pr.v_closing asc nulls last, pr.v_name collate pg_catalog."C", pr.venue_id;
end
$$;
comment on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer, boolean) is
  '攤販找攤位：星期/距離/時段類型/每營業日攤位費上限/商品類別/招商中/行政區篩選；預設排除合法依據未查證的場地；limit 上限 50；has_fee_plan＝場地頁列得出至少一個攤位費方案；fee_goods_limited＝目前有效的方案全部限定品項；'
  'recruitment_last_day＝招商中的最後一天；排序：有座標依距離，只看招商中時快截止的在前，其他依名稱；p_by_area＝先照縣市、鄉鎮市區排';

revoke all on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer, boolean)
  from public;
grant execute on function public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer, boolean)
  to anon, authenticated, service_role;

create or replace function public.get_venue_detail(p_ref text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_ref is null or pg_catalog.char_length(p_ref) > 64 then
    return null;
  end if;
  if p_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := p_ref::uuid;
  else
    select v.id into v_id from public.venues v where v.short_id = p_ref and v.deleted_at is null;
  end if;
  if v_id is null then
    return null;
  end if;

  return (
    with src as not materialized (
      select d.id as source_id,
             pg_catalog.jsonb_build_object(
               'id', d.id, 'kind', d.kind, 'title', d.title, 'publisher', d.publisher, 'url', d.url,
               'license', d.license, 'attribution_text', d.attribution_text, 'retrieved_at', d.retrieved_at) as doc
      from public.data_sources d
    )
    select pg_catalog.jsonb_build_object(
      'venue', pg_catalog.to_jsonb(c) - 'source_id',
      'source', (select d.doc from src d where d.source_id = c.source_id),
      'sessions', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) - 'created_at' order by x.opens_at nulls last, x.created_at)
        from (
          select s.id, s.session_type, s.recurrence, s.opens_at, s.closes_at, s.closes_next_day, s.valid_during, s.note,
                 s.verification_level, s.verified_at, s.version, s.created_at,
                 (select d.doc from src d where d.source_id = s.source_id) as source
          from public.venue_sessions s
          where s.venue_id = c.id and s.deleted_at is null
        ) as x), '[]'::jsonb),
      -- 休市：只給還沒結束的，依期間由近到遠（沒有開始日的最前面），最多 60 段。畫面只列今天起 60 天內的，這裡多給：
      -- 手機上存的這一份最多用 7 天，管理頁也要列出還沒到的
      'closures', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.during, x.id)
        from (
          select k.id, k.during, k.reason, k.note,
                 (select d.doc from src d where d.source_id = k.source_id) as source
          from public.venue_closures k
          where k.venue_id = c.id
            and (pg_catalog.upper_inf(k.during) or pg_catalog.upper(k.during) > public.taipei_today())
          order by k.during, k.id
          limit 60
        ) as x), '[]'::jsonb),
      'fee_plans', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) - 'created_at' order by x.verified_at desc nulls last, x.created_at)
        from (
          select p.id, p.venue_id, p.plan_label, p.location_tier, p.goods_scope, p.stall_width_m, p.stall_depth_m,
                 p.size_note, p.valid_during, p.observed_at, p.verified_at, p.verification_level, p.note,
                 p.power_available, p.water_available, p.restrictions, p.version, p.created_at,
                 (select d.doc from src d where d.source_id = p.source_id) as source,
                 coalesce((
                   select pg_catalog.jsonb_agg(
                            pg_catalog.jsonb_build_object(
                              'id', f.id, 'component', f.component, 'amount_min', f.amount_min, 'amount_max', f.amount_max,
                              'pct_min', f.pct_min, 'pct_max', f.pct_max, 'unit', f.unit, 'refundable', f.refundable,
                              'note', f.note)
                            order by f.component, f.id)
                   from public.stall_fee_components f
                   where f.plan_id = p.id), '[]'::jsonb) as components
          from public.stall_fee_plans p
          where p.venue_id = c.id and p.deleted_at is null
        ) as x), '[]'::jsonb),
      'recruitments', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) - 'created_at' order by x.created_at, x.id)
        from (
          select r.id, r.venue_id, r.status, r.apply_window, r.deadline_at, r.result_announce_at, r.apply_method, r.apply_url,
                 r.selection, r.quota, r.goods_restrictions, r.food_safety_req, r.required_documents, r.contact_note,
                 r.verification_level, r.verified_at, r.version, r.created_at,
                 (select d.doc from src d where d.source_id = r.source_id) as source
          from public.recruitments r
          where r.venue_id = c.id and r.deleted_at is null
        ) as x), '[]'::jsonb),
      'goods', coalesce((
        select pg_catalog.jsonb_agg(
                 pg_catalog.jsonb_build_object(
                   'code', gc.code, 'parent_code', gc.parent_code, 'name', gc.name, 'icon', gc.icon, 'sort_order', gc.sort_order)
                 order by gc.sort_order, gc.code)
        from public.venue_goods g
        join public.goods_categories gc on gc.code = g.category_code
        where g.venue_id = c.id), '[]'::jsonb)
    )
    from (
      select v.id, v.short_id, v.name, v.venue_kind, v.legal_basis, v.status, v.is_demo, v.county_code, v.county_name,
             v.district_code, v.district_name, v.address, v.lng, v.lat, v.session_types, v.rent_min, v.rent_max, v.rent_unit,
             v.has_fee_plan, v.fee_goods_limited, v.recruitment_status, v.recruitment_last_day, v.verification_level,
             v.verified_at, v.freshness,
             v.aliases, v.description, v.manager_org, v.website_url, v.social_url, v.contact_phone, v.source_id, v.version, v.needs_review
      from public.v_venue_cards v
      where v.id = v_id
    ) as c
  );
end
$$;
comment on function public.get_venue_detail(text) is
  '場地頁一次讀完：場地＋來源、營業時段、休市、攤位費、招商、可擺類別（ADR-0006 補充一）；p_ref 是 uuid 或 short_id，找不到回 null';
revoke all on function public.get_venue_detail(text) from public;
grant execute on function public.get_venue_detail(text) to anon, authenticated, service_role;
