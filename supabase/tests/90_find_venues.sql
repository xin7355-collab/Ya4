-- =====================================================================
-- 測試 90：find_venues（攤販主力查詢）— 以 anon 身分執行
--   契約（簽章與回傳欄位）、預設排除 legal_basis = unknown、星期（含 daily except）、
--   時段類型 × 星期、農曆/不定期不算、距離半徑與排序、清單的先後（能報名 → 有攤位費 → 知道哪幾天營業 → 其他）、
--   每營業日攤位費上限、商品類別（大類/子類）、
--   只看招商中（實際狀態：已過截止 = closed）、招商狀態優先序、行政區、limit 上限 50 與分頁、參數錯誤
-- 示意資料（seed 03）：
--   tcdemo01 東區 public_market   daily 除週一  207–264/日  closed
--   tcdemo02 北區 夜市           週二四六      850–1850/日 always_open
--   tcdemo03 西屯 夜市           每天          864–1193/日 full
--   tcdemo04 南屯 public_market   daily 除週一  153–192/日  （無招商）
--   tcdemo05 北屯 private_land    週六日        100–1035/日（含抽成方案） open
--   tcdemo06 豐原 unknown         農曆初一十五＋週六日白天  無法估算  not_announced
--   tcdemo07 大里 vendor_zone     每天          99–115/日   open（有報名期間）
--   tcdemo08 沙鹿 event_permit    週五六日夜＋不定期  抽成（無法估算） （無招商）
--   tcdemo09 西區 event_permit    週日          800/日      open
-- =====================================================================
\o /dev/null
begin;

-- 讓招商狀態與日期無關（以台灣今天為基準設定報名期間）
update public.recruitments set apply_window = daterange(public.taipei_today(), public.taipei_today() + 30), deadline_at = null
 where id = 'de000005-0000-4000-a000-000000000004';   -- tcdemo05：報名中
update public.recruitments set apply_window = daterange(public.taipei_today() - 30, public.taipei_today()), deadline_at = null
 where id = 'de000005-0000-4000-a000-000000000006';   -- tcdemo07：報名期間已結束（上界 = 今天）→ 實際 closed
update public.recruitments set deadline_at = now() - interval '1 hour'
 where id = 'de000005-0000-4000-a000-000000000007';   -- tcdemo09：已過截止時刻 → 實際 closed
-- 子類查大類：南屯市場標示「服飾配件」大類
insert into public.venue_goods (venue_id, category_code) values ('de000001-0000-4000-a000-000000000004', 'apparel');

-- ---------------------------------------------------------------------
-- 契約：簽章、回傳欄位與型別
-- ---------------------------------------------------------------------
do $$
declare
  v_out text[];
  v_in text[];
begin
  select array_agg(a.name || ' ' || format_type(a.typ, null) order by a.ord) filter (where a.mode = 't'),
         array_agg(a.name || ' ' || format_type(a.typ, null) order by a.ord) filter (where a.mode = 'i')
    into v_out, v_in
  from pg_proc p,
       unnest(p.proallargtypes, p.proargmodes::text[], p.proargnames) with ordinality as a(typ, mode, name, ord)
  where p.oid = 'public.find_venues(double precision,double precision,numeric,smallint,text[],integer,text[],boolean,text,text,boolean,integer,integer,boolean)'::regprocedure;

  assert v_in = array[
    'p_lng double precision', 'p_lat double precision', 'p_radius_km numeric', 'p_weekday smallint',
    'p_session_types text[]', 'p_max_daily_fee integer', 'p_goods text[]', 'p_recruiting_only boolean',
    'p_county_code text', 'p_district_code text', 'p_include_unknown_legal boolean', 'p_limit integer', 'p_offset integer',
    'p_by_area boolean'],
    '輸入參數：' || v_in::text;
  assert v_out = array[
    'id uuid', 'short_id text', 'name text', 'venue_kind venue_kind', 'legal_basis legal_basis',
    'district_code text', 'district_name text', 'county_code text', 'county_name text',
    'lng double precision', 'lat double precision', 'distance_m double precision',
    'session_types text[]', 'weekdays smallint[]', 'daily_fee_min integer', 'daily_fee_max integer',
    'has_commission boolean', 'recruitment_status text', 'verification_level verification_level',
    'verified_at timestamp with time zone', 'freshness text', 'is_demo boolean', 'has_fee_plan boolean',
    'fee_goods_limited boolean', 'recruitment_last_day date', 'description text'],
    '回傳欄位：' || v_out::text;
  assert (select pronargdefaults from pg_proc where proname = 'find_venues') = 14, '14 個參數都有預設值（舊版 App 不送 p_by_area 也叫得到）';
  assert (select not prosecdef from pg_proc where proname = 'find_venues'), 'find_venues 為 SECURITY INVOKER';
end
$$;

-- 清單的先後（沒有座標時）：照查詢回傳的欄位算這個場地該在第幾段。函式裡是另外先查好的，兩邊要一樣
create function vltest.list_rank(p_status text, p_has_fee boolean, p_weekdays smallint[]) returns integer
language sql immutable as $$
  select case when p_status in ('open', 'always_open') then 0 when p_has_fee then 1 when cardinality(p_weekdays) > 0 then 2 else 3 end
$$;
grant execute on function vltest.list_rank(text, boolean, smallint[]) to anon;

select set_config('request.jwt.claims', '', true);
set local role anon;

-- ---------------------------------------------------------------------
-- 預設：排除 legal_basis = unknown；能報名、有攤位費的在前；欄位與 v_venue_cards 一致
-- ---------------------------------------------------------------------
do $$
declare
  v_ids text[];
begin
  select array_agg(short_id order by short_id) into v_ids from public.find_venues();
  assert v_ids = array['tcdemo01','tcdemo02','tcdemo03','tcdemo04','tcdemo05','tcdemo07','tcdemo08','tcdemo09'],
    '預設排除未查證（tcdemo06）：' || v_ids::text;
  assert (select count(*) from public.find_venues(p_include_unknown_legal => true)) = 9, '包含未查證 → 9';
  assert (select legal_basis from public.find_venues(p_include_unknown_legal => true) where short_id = 'tcdemo06') = 'unknown', 'legal_basis 輸出';

  -- 沒座標 → 分段、快截止的在前、名稱的字碼順序；distance_m 為 null
  assert (select array_agg(f.short_id order by f.ordinality) from public.find_venues() with ordinality f)
       = (select array_agg(f.short_id order by vltest.list_rank(f.recruitment_status, f.has_fee_plan, f.weekdays),
                                               f.recruitment_last_day nulls last, f.name collate "C", f.id)
            from public.find_venues() f), '無座標時的先後';
  assert (select bool_and(distance_m is null) from public.find_venues()), '無座標時 distance_m 為 null';

  -- 與 v_venue_cards 一致（名稱、行政區、座標、合法依據、時效、招商實際狀態、時段類型、有沒有攤位費方案、
  -- 是不是只適用部分品項、招商中的最後一天、每週哪幾天營業、場地說明）
  assert not exists (
    select 1
    from public.find_venues(p_include_unknown_legal => true) f
    join public.v_venue_cards c on c.id = f.id
    where (f.name, f.venue_kind, f.legal_basis, f.district_code, f.district_name, f.county_code, f.county_name,
           f.lng, f.lat, f.session_types, f.recruitment_status, f.verification_level, f.verified_at, f.freshness, f.is_demo,
           f.has_fee_plan, f.fee_goods_limited, f.recruitment_last_day, f.weekdays, f.description)
          is distinct from
          (c.name, c.venue_kind, c.legal_basis, c.district_code, c.district_name, c.county_code, c.county_name,
           c.lng, c.lat, c.session_types, c.recruitment_status, c.verification_level, c.verified_at, c.freshness, c.is_demo,
           c.has_fee_plan, c.fee_goods_limited, c.recruitment_last_day, c.weekdays, c.description)
  ), 'find_venues 欄位與 v_venue_cards 一致';
  -- 說明要真的讀到字，不是兩邊都 null 才一樣（卡片靠它寫「正在改建」「這裡是中繼市場」）
  assert (select description from public.find_venues() where short_id = 'tcdemo01')
       = (select description from public.venues where short_id = 'tcdemo01'), '場地說明和資料表一樣';
  assert (select pg_catalog.char_length(description) from public.find_venues() where short_id = 'tcdemo01') > 0, '場地說明讀得到字';

  -- 每營業日費用與 v_stall_fee_plan_summary 現行方案一致
  assert not exists (
    select 1
    from public.find_venues(p_include_unknown_legal => true) f
    left join lateral (
      select min(s.daily_estimate_min) mn, max(s.daily_estimate_max) mx, coalesce(bool_or(s.has_commission), false) hc
      from public.v_stall_fee_plan_summary s where s.venue_id = f.id and s.is_current
    ) s on true
    where (f.daily_fee_min, f.daily_fee_max, f.has_commission) is distinct from (s.mn, s.mx, s.hc)
  ), '每營業日費用與 v_stall_fee_plan_summary 一致';
end
$$;

-- ---------------------------------------------------------------------
-- 星期：weekly byday、daily（含 except_byday）；lunar_monthly / irregular 不算；時段類型需同一時段符合
-- ---------------------------------------------------------------------
do $$
begin
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_weekday => 1::smallint))
       = array['tcdemo03','tcdemo07'], '週一：只有每天營業的（daily except 週一者排除）';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_weekday => 6::smallint))
       = array['tcdemo01','tcdemo02','tcdemo03','tcdemo04','tcdemo05','tcdemo07','tcdemo08'], '週六';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_weekday => 6::smallint, p_include_unknown_legal => true))
       = array['tcdemo01','tcdemo02','tcdemo03','tcdemo04','tcdemo05','tcdemo06','tcdemo07','tcdemo08'], '週六含未查證';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_weekday => 3::smallint, p_include_unknown_legal => true))
       = array['tcdemo01','tcdemo03','tcdemo04','tcdemo07'], '週三：農曆初一十五（tcdemo06）不算';
  -- 週日的夜市：tcdemo02 有夜市但週日不營業 → 排除
  assert (select array_agg(short_id order by short_id)
          from public.find_venues(p_weekday => 7::smallint, p_session_types => array['night_market']))
       = array['tcdemo03','tcdemo08'], '週日 × 夜市（同一時段需同時符合）';
  -- 類型與星期要落在「同一個」時段：豐原的廟會是農曆、週六是白天市集 → 週六 × 廟會 不符合
  assert not exists (select 1 from public.find_venues(p_weekday => 6::smallint, p_session_types => array['temple_fair'],
                                                      p_include_unknown_legal => true)), '週六 × 廟會：無';
  assert (select array_agg(short_id) from public.find_venues(p_weekday => 6::smallint, p_session_types => array['daytime_market'],
                                                             p_include_unknown_legal => true)) = array['tcdemo06'], '週六 × 白天市集：豐原';
  assert not exists (select 1 from public.find_venues(p_weekday => 5::smallint, p_session_types => array['other'])),
    '週五 × 其他（沙鹿的「其他」是不定期）：無';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_session_types => array['evening_market']))
       = array['tcdemo01','tcdemo04'], '只篩時段類型';
  assert (select count(*) from public.find_venues(p_session_types => '{}'::text[])) = 8, '空陣列 = 不篩選';

  -- weekdays 欄位
  assert (select weekdays from public.find_venues() where short_id = 'tcdemo01') = '{2,3,4,5,6,7}'::smallint[], 'daily except 週一';
  assert (select weekdays from public.find_venues() where short_id = 'tcdemo02') = '{2,4,6}'::smallint[], 'weekly';
  assert (select weekdays from public.find_venues() where short_id = 'tcdemo03') = '{1,2,3,4,5,6,7}'::smallint[], 'daily';
  assert (select weekdays from public.find_venues() where short_id = 'tcdemo08') = '{5,6,7}'::smallint[], '不定期時段不列入';
end
$$;
reset role;

-- 只剩農曆時段的場地：weekdays 為空、任何星期都不符合
update public.venue_sessions set deleted_at = now() where id = 'de000002-0000-4000-a000-000000000008';
set local role anon;
do $$
begin
  assert (select weekdays from public.find_venues(p_include_unknown_legal => true) where short_id = 'tcdemo06') = '{}'::smallint[],
    '只有農曆時段 → weekdays 為空陣列';
  assert (select session_types from public.find_venues(p_include_unknown_legal => true) where short_id = 'tcdemo06') = array['temple_fair'],
    'session_types 只剩廟會';
  assert not exists (select 1 from generate_series(1, 7) g
                     cross join lateral public.find_venues(p_weekday => g::smallint, p_include_unknown_legal => true) f
                     where f.short_id = 'tcdemo06'),
    '農曆時段任何星期都不符合';
end
$$;
reset role;
update public.venue_sessions set deleted_at = null where id = 'de000002-0000-4000-a000-000000000008';

-- 只知道是哪一種市場、不知道哪幾天（營業日未提供；20261226000001）：用時段類型找得到、用星期找不到、
-- weekdays 為空；原本算得出每營業日攤位費的月租也不再估算（不知道一個月營業幾天，不能拿猜的天數去除）
savepoint only_type;
update public.venue_sessions set recurrence = '{"kind":"unknown"}', opens_at = null, closes_at = null, closes_next_day = false
where venue_id = (select id from public.venues where short_id = 'tcdemo01');
set local role anon;
do $$
declare
  r record;
begin
  select * into r from public.find_venues() where short_id = 'tcdemo01';
  assert r.weekdays = '{}'::smallint[], '只知道類型 → weekdays 為空陣列：' || r.weekdays::text;
  assert 'evening_market' = any (r.session_types), 'session_types 照列：' || r.session_types::text;
  assert r.daily_fee_min is null and r.has_fee_plan, '月租不換算成每營業日，但還是有攤位費方案：' || coalesce(r.daily_fee_min::text, '沒有估算');
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_session_types => array['evening_market']))
       = array['tcdemo01','tcdemo04'], '時段類型篩得到';
  assert not exists (select 1 from generate_series(1, 7) g
                     cross join lateral public.find_venues(p_weekday => g::smallint) f where f.short_id = 'tcdemo01'),
    '任何星期都不列';
  assert not exists (select 1 from public.find_venues(p_weekday => 6::smallint, p_session_types => array['evening_market'])
                     where short_id = 'tcdemo01'), '週六 × 黃昏市場也不列';
  assert not exists (select 1 from public.find_venues(p_max_daily_fee => 100000) where short_id = 'tcdemo01'),
    '估算不出來的，設了攤位費上限就不列';
end
$$;
reset role;
rollback to savepoint only_type;

set local role anon;
-- ---------------------------------------------------------------------
-- 距離：半徑（geography）、依距離排序；只給座標 → 全部依距離排序
-- ---------------------------------------------------------------------
do $$
declare
  v_pt extensions.geography := 'SRID=4326;POINT(120.69903 24.13833)';
  v_ids text[];
  r record;
begin
  select array_agg(short_id order by short_id) into v_ids
  from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_radius_km => 5);
  assert v_ids = (select array_agg(v.short_id order by v.short_id) from public.venues v
                  where v.legal_basis <> 'unknown' and extensions.st_dwithin(v.location, v_pt, 5000)),
    '5 公里內（與 ST_DWithin 一致）：' || v_ids::text;
  assert v_ids = array['tcdemo01','tcdemo02','tcdemo07','tcdemo09'], '5 公里內：東區、北區、大里、西區';
  assert (select bool_and(distance_m <= 5000) from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_radius_km => 5)), 'distance_m ≤ 半徑';
  select * into r from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_radius_km => 5) limit 1;
  assert r.short_id = 'tcdemo01' and r.distance_m < 1, '最近的是東區市場：' || r.short_id;
  assert (select bool_and(d >= prev) from (
            select f.distance_m d, lag(f.distance_m, 1, 0::double precision) over (order by f.ordinality) prev
            from public.find_venues(p_lng => 120.69903, p_lat => 24.13833) with ordinality f) x),
    '有座標時依距離遞增';
  assert (select count(*) from public.find_venues(p_lng => 120.69903, p_lat => 24.13833)) = 8, '只給座標不限距離';
  assert (select count(*) from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_radius_km => 0.5)) = 1, '500 公尺內只有東區';
  assert (select array_agg(short_id) from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_radius_km => 5, p_weekday => 1::smallint))
       = array['tcdemo07'], '5 公里內且週一營業';
  assert (select count(*) from public.find_venues(p_lng => 121.5, p_lat => 25.05, p_radius_km => 30)) = 0, '臺北 30 公里內 0 個';
end
$$;

-- ---------------------------------------------------------------------
-- 每營業日攤位費上限：用估算的 min；無法估算者排除；抽成以 has_commission 標示
-- ---------------------------------------------------------------------
do $$
declare
  r record;
begin
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_max_daily_fee => 500))
       = array['tcdemo01','tcdemo04','tcdemo05','tcdemo07'], '每日 ≤ 500';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_max_daily_fee => 200))
       = array['tcdemo04','tcdemo05','tcdemo07'], '每日 ≤ 200（東區 207 排除）';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_max_daily_fee => 100))
       = array['tcdemo05','tcdemo07'], '每日 ≤ 100（邊界含等於）';
  assert (select count(*) from public.find_venues(p_max_daily_fee => 0)) = 0, '每日 ≤ 0';
  assert not exists (select 1 from public.find_venues(p_max_daily_fee => 100000) where short_id = 'tcdemo08'),
    '無法估算（純抽成）在有上限時排除';
  select * into r from public.find_venues() where short_id = 'tcdemo08';
  assert r.daily_fee_min is null and r.daily_fee_max is null and r.has_commission, '沙鹿：無法估算、含抽成';
  -- 有/無費用篩選時，費用欄位相同（兩條計算路徑一致）
  select * into r from public.find_venues(p_max_daily_fee => 500) where short_id = 'tcdemo05';
  assert r.daily_fee_min = 100 and r.daily_fee_max = 1035 and r.has_commission, '北屯（有篩選）：100–1035、含抽成';
  select * into r from public.find_venues() where short_id = 'tcdemo05';
  assert r.daily_fee_min = 100 and r.daily_fee_max = 1035 and r.has_commission, '北屯（無篩選）：100–1035、含抽成';
  select * into r from public.find_venues() where short_id = 'tcdemo02';
  assert r.daily_fee_min = 850 and r.daily_fee_max = 1850 and not r.has_commission, '北區：兩個方案 850–1850';
end
$$;

-- ---------------------------------------------------------------------
-- has_fee_plan（20261225000006）：場地頁列得出攤位費方案＝目前有效或未來生效；已結束、已刪除的不算。
-- 和金額算不算得出來無關（只有抽成的也算有）；find_venues 與 v_venue_cards 同一條線
-- ---------------------------------------------------------------------
do $$
declare
  r record;
begin
  select * into r from public.find_venues() where short_id = 'tcdemo08';
  assert r.has_fee_plan and r.daily_fee_min is null, '沙鹿：只有抽成，算不出每營業日金額，但有方案';
  assert (select bool_and(has_fee_plan) from public.find_venues(p_include_unknown_legal => true)), '示意資料每個場地都有方案';
end
$$;
reset role;

-- 下面會改掉南屯的方案，後面的測試還要用原本的：做完回到這裡
savepoint has_fee_plan;
create temporary table fee_plan_cases (label text, during daterange, deleted boolean, want boolean) on commit drop;
insert into fee_plan_cases values
  ('只有昨天結束的方案', daterange('2024-01-01', public.taipei_today()), false, false),
  ('今天是最後一天', daterange('2024-01-01', public.taipei_today() + 1), false, true),
  ('明天才開始', daterange(public.taipei_today() + 1, null), false, true),
  ('沒有寫期間', daterange(null, null), false, true),
  ('已刪除', daterange(null, null), true, false);

create function vltest.fee_plan_flags(p_short_id text)
returns table (found_flag boolean, card_flag boolean)
language sql
as $$
  select (select f.has_fee_plan from public.find_venues() f where f.short_id = p_short_id),
         (select c.has_fee_plan from public.v_venue_cards c where c.short_id = p_short_id);
$$;
grant execute on function vltest.fee_plan_flags(text) to anon;

do $$
declare
  c record;
  r record;
begin
  -- 南屯只留一個方案，逐一換成各種期間
  delete from public.stall_fee_plans p
   where p.venue_id = 'de000001-0000-4000-a000-000000000004'
     and p.id <> (select q.id from public.stall_fee_plans q
                   where q.venue_id = 'de000001-0000-4000-a000-000000000004' order by q.id limit 1);
  for c in select * from fee_plan_cases loop
    update public.stall_fee_plans
       set valid_during = c.during,
           deleted_at = case when c.deleted then now() end,
           deleted_reason = case when c.deleted then '測試' end
     where venue_id = 'de000001-0000-4000-a000-000000000004';
    set local role anon;
    select * into r from vltest.fee_plan_flags('tcdemo04');
    reset role;
    assert (r.found_flag, r.card_flag) = (c.want, c.want),
      format('%s：應為 %s，find_venues %s、v_venue_cards %s', c.label, c.want, r.found_flag, r.card_flag);
    -- 不靠 RLS 再看一次：匿名者本來就讀不到已刪除的方案，讀得到的人（管理員）看到的也要一樣
    select * into r from vltest.fee_plan_flags('tcdemo04');
    assert (r.found_flag, r.card_flag) = (c.want, c.want),
      format('%s（不經 RLS）：應為 %s，find_venues %s、v_venue_cards %s', c.label, c.want, r.found_flag, r.card_flag);
  end loop;

  -- 一個方案都沒有（正式資料大多數場地）
  delete from public.stall_fee_plans where venue_id = 'de000001-0000-4000-a000-000000000004';
  set local role anon;
  select * into r from vltest.fee_plan_flags('tcdemo04');
  reset role;
  assert (r.found_flag, r.card_flag) = (false, false), '沒有方案 → 都是 false（不是 null）';
end
$$;
rollback to savepoint has_fee_plan;

-- ---------------------------------------------------------------------
-- fee_goods_limited（20261226000010）：目前有效的方案全部限定品項 → 卡片寫「只適用部分品項」。
-- 還沒開始、已結束、已刪除的不看；沒有現行方案＝false。find_venues、v_venue_cards、get_venue_detail 同一條線
-- ---------------------------------------------------------------------
create temporary table goods_scope_cases (label text, plans jsonb, want boolean) on commit drop;
-- 每個方案：[品項, 從今天起第幾天開始, 第幾天結束（不含；null＝沒有結束日）, 是不是已刪除]
insert into goods_scope_cases values
  ('只有豬肉攤這種限食品的', '[["food", -30, null, false]]', true),
  ('限的品項各不相同，沒有一個不限', '[["food", -30, null, false], ["non_food", -30, null, false], ["drink", -30, null, false], ["other", -30, null, false]]', true),
  ('不限品項', '[["any", -30, null, false]]', false),
  ('一個限、一個不限', '[["food", -30, null, false], ["any", -30, null, false]]', false),
  ('不限的明天才開始', '[["food", -30, null, false], ["any", 1, null, false]]', true),
  ('不限的今天開始', '[["food", -30, null, false], ["any", 0, null, false]]', false),
  ('不限的昨天是最後一天', '[["food", -30, null, false], ["any", -30, 0, false]]', true),
  ('不限的今天是最後一天', '[["food", -30, null, false], ["any", -30, 1, false]]', false),
  ('不限的已刪除', '[["food", -30, null, false], ["any", -30, null, true]]', true),
  ('限定的明天才開始，現在不限', '[["any", -30, null, false], ["food", 1, null, false]]', false),
  ('只有明天才開始的限定方案', '[["food", 1, null, false]]', false),
  ('只有已刪除的限定方案', '[["food", -30, null, true]]', false),
  ('一個方案都沒有', '[]', false);

create function vltest.goods_limited_flags(p_short_id text)
returns table (found_flag boolean, card_flag boolean, detail_flag boolean)
language sql
as $$
  select (select f.fee_goods_limited from public.find_venues() f where f.short_id = p_short_id),
         (select c.fee_goods_limited from public.v_venue_cards c where c.short_id = p_short_id),
         (public.get_venue_detail(p_short_id) -> 'venue' ->> 'fee_goods_limited')::boolean;
$$;
grant execute on function vltest.goods_limited_flags(text) to anon;

do $$
declare
  c record;
  r record;
  v_venue constant uuid := 'de000001-0000-4000-a000-000000000004';
  v_n integer := 0;
begin
  for c in select * from goods_scope_cases loop
    delete from public.stall_fee_plans p where p.venue_id = v_venue;
    insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, valid_during, source_id, deleted_at, deleted_reason)
    select v_venue, format('方案 %s', x.ord), (x.e ->> 0)::public.goods_scope,
           daterange(public.taipei_today() + (x.e ->> 1)::integer, public.taipei_today() + (x.e ->> 2)::integer),
           (select d.id from public.data_sources d order by d.id limit 1),
           case when (x.e ->> 3)::boolean then now() end, case when (x.e ->> 3)::boolean then '測試' end
      from jsonb_array_elements(c.plans) with ordinality as x(e, ord);
    set local role anon;
    select * into r from vltest.goods_limited_flags('tcdemo04');
    reset role;
    assert (r.found_flag, r.card_flag, r.detail_flag) = (c.want, c.want, c.want),
      format('%s：應為 %s，find_venues %s、v_venue_cards %s、get_venue_detail %s', c.label, c.want, r.found_flag, r.card_flag, r.detail_flag);
    -- 不靠 RLS 再看一次（讀得到已刪除方案的人看到的也要一樣）
    select * into r from vltest.goods_limited_flags('tcdemo04');
    assert (r.found_flag, r.card_flag, r.detail_flag) = (c.want, c.want, c.want),
      format('%s（不經 RLS）：應為 %s，find_venues %s、v_venue_cards %s、get_venue_detail %s', c.label, c.want, r.found_flag,
             r.card_flag, r.detail_flag);
    v_n := v_n + 1;
  end loop;
  assert v_n = 13, '品項案例只跑了 ' || v_n || ' 個';
end
$$;
rollback to savepoint has_fee_plan;
set local role anon;

-- ---------------------------------------------------------------------
-- 商品類別：子類、大類（含子類）、子類也符合只標大類的場地
-- ---------------------------------------------------------------------
do $$
begin
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_goods => array['food_fried'])) = array['tcdemo02'], '炸物';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_goods => array['crafts']))
       = array['tcdemo05','tcdemo09'], '手作文創大類含子類';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_goods => array['drink']))
       = array['tcdemo02','tcdemo03','tcdemo09'], '飲料大類';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_goods => array['apparel_shoes']))
       = array['tcdemo04'], '鞋類：符合只標「服飾配件」大類的南屯';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_goods => array['games', 'agri_flowers'], p_include_unknown_legal => true))
       = array['tcdemo02','tcdemo06'], '多個類別取聯集';
  assert (select count(*) from public.find_venues(p_goods => '{}'::text[])) = 8, '空陣列 = 不篩選';
  assert (select count(*) from public.find_venues(p_goods => array['no_such_code'])) = 0, '未知代碼 → 0';
end
$$;

-- ---------------------------------------------------------------------
-- 只看招商中（實際狀態 open / always_open）與招商狀態優先序
-- ---------------------------------------------------------------------
do $$
begin
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_recruiting_only => true))
       = array['tcdemo02','tcdemo05'], '招商中：常態招商＋報名期間內（已截止/期間結束者排除）';
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo07') = 'closed', '報名期間已結束 → closed';
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo09') = 'closed', '已過 deadline_at → closed';
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo05') = 'open', '報名中';
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo02') = 'always_open', '常態招商';
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo03') = 'full', '額滿';
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo04') is null, '沒有招商 → null';
  assert (select recruitment_status from public.find_venues(p_include_unknown_legal => true) where short_id = 'tcdemo06') = 'not_announced', '未公告';
end
$$;
reset role;
-- 截止時刻在未來 → 仍是 open；同一場地有 full 與 open → open 優先
update public.recruitments set deadline_at = now() + interval '1 day' where id = 'de000005-0000-4000-a000-000000000007';
insert into public.recruitments (venue_id, status, source_id)
values ('de000001-0000-4000-a000-000000000003', 'open', 'de000000-0000-4000-a000-000000000001');
set local role anon;
do $$
begin
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo09') = 'open', '截止在未來 → open';
  assert (select recruitment_status from public.find_venues() where short_id = 'tcdemo03') = 'open', 'open 優先於 full';
  assert (select recruitment_status from public.v_venue_cards where short_id = 'tcdemo03') = 'open', 'v_venue_cards 同一規則';
  assert (select array_agg(short_id order by short_id) from public.find_venues(p_recruiting_only => true))
       = array['tcdemo02','tcdemo03','tcdemo05','tcdemo09'], '招商中（更新後）';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- recruitment_last_day（20261226000011）：招商中的最後一天 → 卡片寫「12/28（一）截止」。
-- find_venues、v_venue_cards、get_venue_detail 同一條線；只看招商中、沒有座標時快截止的排前面
-- ---------------------------------------------------------------------
-- 把一個場地的招商換成案例的樣子（截止時刻寫的是台灣時間）
create function vltest.put_recruitments(p_venue uuid, p_rows jsonb)
returns void
language sql
as $$
  delete from public.recruitments r where r.venue_id = p_venue;
  insert into public.recruitments (venue_id, status, apply_window, deadline_at, source_id, deleted_at, deleted_reason)
  select p_venue, (x.e ->> 0)::public.recruitment_status,
         case when x.e ->> 1 is not null or x.e ->> 2 is not null
              then daterange(public.taipei_today() + (x.e ->> 1)::integer, public.taipei_today() + (x.e ->> 2)::integer) end,
         ((public.taipei_today() + (x.e ->> 3)::integer) + (x.e ->> 4)::time) at time zone 'Asia/Taipei',
         (select d.id from public.data_sources d order by d.id limit 1),
         case when (x.e ->> 5)::boolean then now() end, case when (x.e ->> 5)::boolean then '測試' end
    from jsonb_array_elements(p_rows) with ordinality as x(e, ord);
$$;

savepoint last_day;
create temporary table last_day_cases (label text, rows jsonb, want integer, status text) on commit drop;
-- 每一筆招商：[狀態, 報名期間從今天起第幾天開始, 第幾天結束（不含；null＝沒有）, 截止日（從今天起第幾天，台灣）, 截止時刻, 是不是已刪除]
-- want＝最後一天是今天起第幾天（null＝沒有）；status＝卡片上的招商狀態
insert into last_day_cases values
  ('只寫截止時刻：後天 17:00', '[["open", null, null, 2, "17:00", false]]', 2, 'open'),
  ('截止時刻是後天 00:00：明天是最後一天', '[["open", null, null, 2, "00:00", false]]', 1, 'open'),
  ('明天 00:00 截止：今天是最後一天', '[["open", null, null, 1, "00:00", false]]', 0, 'open'),
  ('台灣明天 07:59（UTC 還是今天）', '[["open", null, null, 1, "07:59", false]]', 1, 'open'),
  ('只寫報名期間：上界是後天（不含）', '[["open", -5, 2, null, null, false]]', 1, 'open'),
  ('報名期間的最後一天是今天', '[["open", -5, 1, null, null, false]]', 0, 'open'),
  ('報名期間還沒開始', '[["open", 3, 9, null, null, false]]', 8, 'open'),
  ('報名期間沒寫哪天結束', '[["open", -5, null, null, null, false]]', null, 'open'),
  ('兩個都寫，截止時刻比較早', '[["open", -5, 10, 3, "17:00", false]]', 3, 'open'),
  ('兩個都寫，報名期間先結束', '[["open", -5, 3, 5, "17:00", false]]', 2, 'open'),
  ('招商中、沒寫截止', '[["open", null, null, null, null, false]]', null, 'open'),
  ('常態招商', '[["always_open", null, null, null, null, false]]', null, 'always_open'),
  ('常態招商，資料裡留著截止時刻', '[["always_open", null, null, 4, "17:00", false]]', null, 'always_open'),
  ('尚未公告，寫了報名期間', '[["not_announced", 3, 9, null, null, false]]', null, 'not_announced'),
  ('已額滿，截止時刻還沒到', '[["full", null, null, 4, "17:00", false]]', null, 'full'),
  ('標成已截止，截止時刻還沒到', '[["closed", null, null, 4, "17:00", false]]', null, 'closed'),
  ('寫招商中，昨天就截止了', '[["open", null, null, -1, "17:00", false]]', null, 'closed'),
  ('兩筆招商中：取早的', '[["open", null, null, 9, "17:00", false], ["open", -5, 5, null, null, false]]', 4, 'open'),
  ('兩筆招商中，一筆沒寫截止', '[["open", null, null, null, null, false], ["open", null, null, 6, "17:00", false]]', 6, 'open'),
  ('一筆已經過期、一筆還在收', '[["open", null, null, -1, "17:00", false], ["open", null, null, 6, "17:00", false]]', 6, 'open'),
  ('招商中＋常態招商', '[["always_open", null, null, null, null, false], ["open", null, null, 6, "17:00", false]]', 6, 'open'),
  ('比較早的那筆已刪除', '[["open", null, null, 2, "17:00", true], ["open", null, null, 6, "17:00", false]]', 6, 'open'),
  ('只有已刪除的', '[["open", null, null, 2, "17:00", true]]', null, null),
  ('沒有招商', '[]', null, null);

create function vltest.last_day_flags(p_short_id text)
returns table (found_day date, card_day date, detail_day date, found_status text, card_status text)
language sql
as $$
  select f.recruitment_last_day, c.recruitment_last_day,
         (public.get_venue_detail(p_short_id) -> 'venue' ->> 'recruitment_last_day')::date,
         f.recruitment_status, c.recruitment_status
    from public.find_venues() f
    join public.v_venue_cards c on c.id = f.id
   where f.short_id = p_short_id;
$$;
grant execute on function vltest.last_day_flags(text) to anon;

do $$
declare
  c record;
  r record;
  v_want date;
  v_n integer := 0;
begin
  for c in select * from last_day_cases loop
    perform vltest.put_recruitments('de000001-0000-4000-a000-000000000004', c.rows);
    v_want := public.taipei_today() + c.want;
    set local role anon;
    select * into r from vltest.last_day_flags('tcdemo04');
    reset role;
    assert (r.found_day, r.card_day, r.detail_day) is not distinct from (v_want, v_want, v_want),
      format('%s：最後一天應為 %s，find_venues %s、v_venue_cards %s、get_venue_detail %s', c.label, coalesce(v_want::text, 'null'),
             coalesce(r.found_day::text, 'null'), coalesce(r.card_day::text, 'null'), coalesce(r.detail_day::text, 'null'));
    assert (r.found_status, r.card_status) is not distinct from (c.status, c.status),
      format('%s：招商狀態應為 %s，實際 %s、%s', c.label, coalesce(c.status, 'null'), coalesce(r.found_status, 'null'), coalesce(r.card_status, 'null'));
    -- 不靠 RLS 再看一次（讀得到已刪除招商的人看到的也要一樣）
    select * into r from vltest.last_day_flags('tcdemo04');
    assert (r.found_day, r.card_day, r.detail_day) is not distinct from (v_want, v_want, v_want),
      format('%s（不經 RLS）：應為 %s，find_venues %s、v_venue_cards %s、get_venue_detail %s', c.label, coalesce(v_want::text, 'null'),
             coalesce(r.found_day::text, 'null'), coalesce(r.card_day::text, 'null'), coalesce(r.detail_day::text, 'null'));
    v_n := v_n + 1;
  end loop;
  assert v_n = 24, '截止日案例只跑了 ' || v_n || ' 個';
end
$$;

-- 排序：先建立幾個「招商中」；名稱順序和截止順序刻意不同
do $$
begin
  delete from public.recruitments;
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000001', '[["always_open", null, null, null, null, false]]');
  -- 明天截止的那筆已經刪除：照 7 天後的那筆排
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000002',
                                  '[["open", null, null, 1, "17:00", true], ["open", null, null, 7, "17:00", false]]');
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000003', '[["open", null, null, null, null, false]]');
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000004', '[["open", null, null, 2, "12:00", false]]');
  -- 和南屯同一天截止：再照名稱
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000005', '[["open", -5, 3, null, null, false]]');
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000007', '[["full", null, null, 1, "17:00", false]]');
end
$$;
set local role anon;
do $$
declare
  v_got text[];
  v_paged text[];
begin
  select array_agg(f.short_id order by f.ordinality) into v_got
    from public.find_venues(p_recruiting_only => true) with ordinality f;
  -- 同一天（05、04）與都沒有截止日（01、03）的，各自照名稱的字碼順序
  assert v_got = (select array_agg(v.short_id order by x.grp, v.name collate "C")
                    from (values ('tcdemo05', 1), ('tcdemo04', 1), ('tcdemo02', 2), ('tcdemo01', 3), ('tcdemo03', 3)) as x(sid, grp)
                    join public.venues v on v.short_id = x.sid),
    '只看招商中：快截止的在前，沒有截止日的在後：' || v_got::text;
  assert v_got[3] = 'tcdemo02', '第三個是 7 天後截止的：' || v_got::text;
  -- 一頁兩筆，接起來和不分頁一樣
  select array_agg(p.short_id order by p.pg, p.ordinality) into v_paged
    from (select 1 as pg, f.short_id, f.ordinality from public.find_venues(p_recruiting_only => true, p_limit => 2) with ordinality f
          union all select 2, f.short_id, f.ordinality from public.find_venues(p_recruiting_only => true, p_limit => 2, p_offset => 2) with ordinality f
          union all select 3, f.short_id, f.ordinality from public.find_venues(p_recruiting_only => true, p_limit => 2, p_offset => 4) with ordinality f) p;
  assert v_paged = v_got, '分頁接起來的順序不一樣：' || v_paged::text;
  -- 有座標：照距離，不看截止日
  assert (select bool_and(x.d >= x.prev) and count(*) = 5
            from (select f.distance_m as d, lag(f.distance_m, 1, 0::double precision) over (order by f.ordinality) as prev
                    from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_recruiting_only => true) with ordinality f) x),
    '有座標時照距離排';
  -- 沒打開「只看招商中」：能報名的照同一個順序排在最前面，後面才是不能報名的
  assert (select (array_agg(f.short_id order by f.ordinality))[1:5] from public.find_venues() with ordinality f) = v_got,
    '平常看，前五個也是招商中的';
end
$$;
reset role;
-- 讀得到已刪除招商的人（不經 RLS）看到的順序也一樣
do $$
begin
  assert (select array_agg(f.short_id order by f.ordinality) from public.find_venues(p_recruiting_only => true) with ordinality f)[3] = 'tcdemo02',
    '不經 RLS：已刪除的招商不影響順序';
end
$$;
rollback to savepoint last_day;

-- ---------------------------------------------------------------------
-- p_by_area（20261226000011）：先照縣市、鄉鎮市區，同一區照上面的先後；縣市順序、同一區好幾個場地、分頁、和其他條件一起用見 69_find_shared.sql
-- ---------------------------------------------------------------------
set local role anon;
do $$
declare
  v_plain text[] := (select array_agg(f.short_id order by f.ordinality) from public.find_venues() with ordinality f);
  v_area text[] := (select array_agg(f.short_id order by f.ordinality) from public.find_venues(p_by_area => true) with ordinality f);
begin
  assert v_area = (select array_agg(f.short_id order by f.district_code, vltest.list_rank(f.recruitment_status, f.has_fee_plan, f.weekdays),
                                                        f.recruitment_last_day nulls last, f.name collate "C", f.id) from public.find_venues() f),
    '照鄉鎮市區排：' || v_area::text;
  assert v_area <> v_plain, '示意資料照區排和不照區排一樣，這個測試看不出差別';
  assert (select array_agg(f.short_id order by f.ordinality) from public.find_venues(p_by_area => false) with ordinality f) = v_plain, '送 false 不照區';
  assert (select array_agg(f.short_id order by f.ordinality) from public.find_venues(p_by_area => null) with ordinality f) = v_plain, '送 null 不照區';
end
$$;

-- ---------------------------------------------------------------------
-- 清單的先後（20261227000001）：四段都湊齊，每一段都放一筆已刪除的資料想把場地往前推。
-- 匿名者讀不到已刪除的資料，不經 RLS 的人讀得到；兩種人看到的順序要一樣。
-- 同一批資料順便比對 v_venue_cards.weekdays（鄉鎮市區頁的卡片）：已刪除、已結束的時段不算，還沒開始的算
-- ---------------------------------------------------------------------
reset role;
savepoint list_order;
delete from public.recruitments;
do $$
begin
  -- 能報名：北屯後天截止、北區大後天（明天截止的那筆已刪除）、東區常態招商。北區的名稱比北屯小，只照名稱會反過來
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000005', '[["open", null, null, 2, "17:00", false]]');
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000002',
                                  '[["open", null, null, 1, "17:00", true], ["open", null, null, 3, "17:00", false]]');
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000001', '[["always_open", null, null, null, null, false]]');
  -- 大里：常態招商那筆已刪除 → 和西區、西屯一樣只算有攤位費
  perform vltest.put_recruitments('de000001-0000-4000-a000-000000000007', '[["always_open", null, null, null, null, true]]');
end
$$;
-- 南屯、沙鹿：攤位費方案都刪了。南屯連時段都刪了 → 什麼都不知道，排最後（名稱比沙鹿小，算到已刪除的就會跑到沙鹿前面）
update public.stall_fee_plans set deleted_at = now()
 where venue_id in ('de000001-0000-4000-a000-000000000004', 'de000001-0000-4000-a000-000000000008');
update public.venue_sessions set deleted_at = now() where venue_id = 'de000001-0000-4000-a000-000000000004';
-- 沙鹿原本是每週五、六、日：另外放昨天結束的週一、已刪除的週二、明天才開始的週三 → 三、五、六、日
insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during, source_id, deleted_at)
select 'de000001-0000-4000-a000-000000000008', 'morning_market', x.rec::jsonb, x.during, (select d.id from public.data_sources d order by d.id limit 1), x.gone
from (values ('{"kind":"weekly","byday":[1]}', daterange(null, public.taipei_today()), null::timestamptz),
             ('{"kind":"weekly","byday":[2]}', daterange(null, null), now()),
             ('{"kind":"weekly","byday":[3]}', daterange(public.taipei_today() + 1, null), null)) as x(rec, during, gone);

create function vltest.check_list_order(p_who text) returns void language plpgsql as $$
declare
  v_want constant text[] := array['tcdemo05','tcdemo02','tcdemo01', 'tcdemo07','tcdemo09','tcdemo03', 'tcdemo08', 'tcdemo04'];
  v_got text[] := (select array_agg(f.short_id order by f.ordinality) from public.find_venues() with ordinality f);
  v_days text;
begin
  assert v_got = v_want, format('%s：應為 %s，實際 %s', p_who, v_want, v_got);
  -- 只是換先後：有座標時照距離，和這些都無關
  assert (select bool_and(x.d >= x.prev) and count(*) = 8
            from (select f.distance_m as d, lag(f.distance_m, 1, 0::double precision) over (order by f.ordinality) as prev
                    from public.find_venues(p_lng => 120.69903, p_lat => 24.13833) with ordinality f) x), p_who || '：有座標時照距離';
  -- 找攤位和鄉鎮市區頁的卡片：營業星期一樣，不知道時都是空的（不是 null）
  select string_agg(format('%s 找攤位 %s 卡片 %s', f.short_id, f.weekdays, c.weekdays), '；') into v_days
    from public.find_venues() f join public.v_venue_cards c on c.id = f.id
   where f.weekdays is distinct from c.weekdays;
  assert v_days is null, format('%s：%s', p_who, v_days);
  assert (select c.weekdays from public.v_venue_cards c where c.short_id = 'tcdemo08') = '{3,5,6,7}', p_who || '：沙鹿的營業星期';
  assert (select c.weekdays from public.v_venue_cards c where c.short_id = 'tcdemo04') = '{}', p_who || '：南屯不知道哪幾天';
end
$$;
grant execute on function vltest.check_list_order(text) to anon;
select vltest.check_list_order('不經 RLS');
set local role anon;
select vltest.check_list_order('匿名');
reset role;
-- 有座標、兩個一樣遠：照名稱，不看誰先截止（北屯搬到北區的位置）
update public.venues set location = (select o.location from public.venues o where o.short_id = 'tcdemo02') where short_id = 'tcdemo05';
do $$
declare
  v_got text[] := (select array_agg(f.short_id order by f.ordinality)
                     from public.venues o, public.find_venues(p_lng => extensions.st_x(o.location::extensions.geometry),
                                                             p_lat => extensions.st_y(o.location::extensions.geometry), p_limit => 2) with ordinality f
                    where o.short_id = 'tcdemo02');
begin
  assert v_got = array['tcdemo02','tcdemo05'], '一樣遠時照名稱：' || v_got::text;
end
$$;
rollback to savepoint list_order;
set local role anon;

-- ---------------------------------------------------------------------
-- 行政區篩選、組合篩選
-- ---------------------------------------------------------------------
do $$
begin
  assert (select array_agg(short_id) from public.find_venues(p_district_code => '66000020')) = array['tcdemo01'], '東區';
  assert (select count(*) from public.find_venues(p_county_code => '66000')) = 8, '臺中市';
  assert (select count(*) from public.find_venues(p_county_code => '63000')) = 0, '臺北市 0';
  assert (select array_agg(short_id order by short_id)
          from public.find_venues(p_weekday => 6::smallint, p_max_daily_fee => 1000, p_goods => array['food'], p_county_code => '66000'))
       = array['tcdemo01','tcdemo02','tcdemo03','tcdemo04','tcdemo07'], '週六 × 每日 ≤ 1000 × 食品 × 臺中';
end
$$;

-- ---------------------------------------------------------------------
-- 參數錯誤（22023）
-- ---------------------------------------------------------------------
do $$
begin
  perform vltest.expect_error($q$select * from public.find_venues(p_lng => 120.7)$q$, '22023', '只有 p_lng');
  perform vltest.expect_error($q$select * from public.find_venues(p_radius_km => 5)$q$, '22023', '半徑沒有座標');
  perform vltest.expect_error($q$select * from public.find_venues(p_lng => 120.7, p_lat => 24.1, p_radius_km => 0)$q$, '22023', '半徑 0');
  perform vltest.expect_error($q$select * from public.find_venues(p_weekday => 0::smallint)$q$, '22023', '星期 0');
  perform vltest.expect_error($q$select * from public.find_venues(p_weekday => 8::smallint)$q$, '22023', '星期 8');
  perform vltest.expect_error($q$select * from public.find_venues(p_max_daily_fee => -1)$q$, '22023', '費用上限負數');
  perform vltest.expect_error($q$select * from public.find_venues(p_lng => 200, p_lat => 24.1)$q$, '22023', '經度超出 WGS84');
  -- 公開 RPC 的輸入上限：陣列 ≤ 50 個值、每個值 ≤ 64 字；代碼必須是 5 / 8 碼數字
  perform vltest.expect_error(
    format('select * from public.find_venues(p_session_types => %L::text[])',
           (select array_agg('night_market'::text) from generate_series(1, 51))), '22023', 'p_session_types 51 個值');
  perform vltest.expect_error(
    format('select * from public.find_venues(p_goods => %L::text[])',
           (select array_agg('food'::text) from generate_series(1, 51))), '22023', 'p_goods 51 個值');
  perform vltest.expect_error(
    format('select * from public.find_venues(p_goods => %L::text[])', array[repeat('f', 65)]), '22023', 'p_goods 單值 65 字');
  perform vltest.expect_error($q$select * from public.find_venues(p_county_code => '66000; drop')$q$, '22023', 'p_county_code 格式');
  perform vltest.expect_error(format('select * from public.find_venues(p_district_code => %L)', repeat('6', 10000)),
    '22023', 'p_district_code 格式');
  -- 50 個值以內照常運作
  assert (select count(*) from public.find_venues(
            p_session_types => (select array_agg('night_market'::text) from generate_series(1, 50)))) >= 1, '50 個值可以';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 不公開的場地不出現；limit 上限 50；分頁
-- ---------------------------------------------------------------------
insert into public.venues (name, location, location_method, status, legal_basis, is_demo)
values ('【示意】find 草稿', 'SRID=4326;POINT(120.69903 24.13933)', 'pin', 'draft', 'public_market', true),
       ('【示意】find 暫停營業', 'SRID=4326;POINT(120.69903 24.14033)', 'pin', 'temporarily_closed', 'public_market', true);
insert into public.venues (name, location, location_method, status, legal_basis, is_demo)
select '【示意】分頁測試 ' || lpad(g::text, 2, '0'),
       extensions.st_setsrid(extensions.st_makepoint(120.69903 + g * 0.00005, 24.13833), 4326)::extensions.geography,
       'pin', 'published', 'public_market', true
from generate_series(1, 60) g;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  -- admin 經 RLS 看得到草稿，但 find_venues 只回 published
  assert not exists (select 1 from public.find_venues(p_limit => 50, p_offset => 0) where name like '%find 草稿%'), '不回草稿';
  assert not exists (select 1 from public.find_venues(p_lng => 120.69903, p_lat => 24.13933, p_radius_km => 0.15) where name like '【示意】find%'),
    '不回草稿/暫停營業';
end
$$;
reset role;

set local role anon;
do $$
declare
  v_all uuid[];
begin
  assert (select count(*) from public.find_venues()) = 20, '預設 limit 20';
  assert (select count(*) from public.find_venues(p_limit => 1000)) = 50, 'limit 上限 50';
  assert (select count(*) from public.find_venues(p_limit => 0)) = 1, 'limit 至少 1';
  -- 分頁：4 頁 × 20 不重複，合計 68（8 + 60）
  select array_agg(id) into v_all from (
    select id from public.find_venues(p_offset => 0) union all
    select id from public.find_venues(p_offset => 20) union all
    select id from public.find_venues(p_offset => 40) union all
    select id from public.find_venues(p_offset => 60)) x;
  assert cardinality(v_all) = 68 and (select count(distinct x) from unnest(v_all) x) = 68, '分頁不重複不遺漏：' || cardinality(v_all);
  assert (select count(*) from public.find_venues(p_offset => -5)) = 20, '負 offset 視為 0';
  -- 有座標時分頁也穩定（依距離）
  assert (select count(distinct id) from (
            select id from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_limit => 50, p_offset => 0) union all
            select id from public.find_venues(p_lng => 120.69903, p_lat => 24.13833, p_limit => 50, p_offset => 50)) x) = 68,
    '依距離分頁不重複';
end
$$;
reset role;

rollback;
\o
