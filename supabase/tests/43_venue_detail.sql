-- =====================================================================
-- 測試 43：場地頁一次讀完 get_venue_detail（20261226000004，ADR-0006 補充一；休市的範圍 20261226000006，補充二；
--          位置誤差 20261227000004）
--   - 結構：SECURITY INVOKER、STABLE、固定 search_path；anon 與登入者可以執行，沒有授權給 public
--   - 每一段的欄位剛好是 App 要的那些（多一個、少一個都不行；內部欄位不會混進來）
--   - 內容和「各自查一次」一樣：每一個場地 × 匿名者、一般帳號、審核員、管理員，逐段比對（對照組照 App 原本送的
--     PostgREST 查詢寫：明列欄位、來源與費用項目用子查詢接）
--   - 看得到誰：草稿只有審核員與管理員看得到，已刪除的誰都看不到；暫停營業、已歇業照樣打得開；
--     已刪除的時段、攤位費、招商不列
--   - 休市：只給還沒結束的（正在休的、今天是最後一天的、恢復日期未定的都算），由近到遠最多 60 段，超過時去掉最遠的
--   - 排序：時段依開始時間（沒有的在最後）；攤位費依確認時間新到舊（沒確認過的在最後）、
--     同值依建立先後；費用項目依種類；招商依建立先後；可擺類別依排序
--   - p_ref：short_id 與 uuid（大小寫都可以）結果相同；空白、太長、不像代碼、不存在 → null，不丟錯
--   - 沒有來源 → source 是 null
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 種子資料同一次載入、建立時間都一樣，同值的次序資料庫沒有保證：先錯開，下面逐段比對才不會時好時壞
update public.venue_sessions t set created_at = now() - make_interval(mins => x.n::int)
from (select s.id, row_number() over (order by s.id) as n from public.venue_sessions s) as x where x.id = t.id;
update public.stall_fee_plans t set created_at = now() - make_interval(mins => x.n::int)
from (select s.id, row_number() over (order by s.id) as n from public.stall_fee_plans s) as x where x.id = t.id;

-- ---------------------------------------------------------------------
-- 準備（postgres）：一個什麼都有的場地，加上草稿、已刪除、暫停營業、已歇業、什麼都沒有的場地各一個
-- ---------------------------------------------------------------------
insert into public.data_sources (id, kind, title, publisher, url, license, attribution_text, note, created_by)
values
  ('43434343-0000-4000-8000-0000000000d1', 'gov_open_data', '43 場地來源', '43 市場處', 'https://example.com/43/venue',
   'ogdl_tw_v1', '資料來源：43 市場處', 'INTERNAL 43', vltest.admin_id()),
  ('43434343-0000-4000-8000-0000000000d2', 'organizer_notice', '43 招商公告', '43 自治會', 'https://example.com/43/notice',
   'fact_only', null, 'INTERNAL 43', vltest.admin_id());

insert into public.venues (id, name, location, location_method, status, is_demo, source_id, created_by, aliases, description,
                           manager_org, website_url, social_url, contact_phone)
values
  ('43434343-0000-4000-8000-000000000001', '43 什麼都有市場', 'SRID=4326;POINT(120.6267 24.18305)', 'pin', 'published', true,
   '43434343-0000-4000-8000-0000000000d1', vltest.admin_id(), array['43 別名甲', '43 別名乙'], '43 簡介', '43 管理委員會',
   'https://example.com/43', 'https://example.com/43/social', '04-2222-0043'),
  ('43434343-0000-4000-8000-000000000002', '43 草稿市場', 'SRID=4326;POINT(120.6268 24.18306)', 'pin', 'draft', true,
   null, vltest.admin_id(), '{}', null, null, null, null, null),
  ('43434343-0000-4000-8000-000000000003', '43 已刪除市場', 'SRID=4326;POINT(120.6269 24.18307)', 'pin', 'published', true,
   null, vltest.admin_id(), '{}', null, null, null, null, null),
  ('43434343-0000-4000-8000-000000000004', '43 暫停營業市場', 'SRID=4326;POINT(120.6270 24.18308)', 'pin', 'temporarily_closed', true,
   null, vltest.admin_id(), '{}', null, null, null, null, null),
  ('43434343-0000-4000-8000-000000000005', '43 已歇業市場', 'SRID=4326;POINT(120.6271 24.18309)', 'pin', 'permanently_closed', true,
   null, vltest.admin_id(), '{}', null, null, null, null, null),
  ('43434343-0000-4000-8000-000000000006', '43 什麼都沒有市場', 'SRID=4326;POINT(120.6272 24.18310)', 'pin', 'published', true,
   null, vltest.admin_id(), '{}', null, null, null, null, null);
update public.venues set deleted_at = now(), deleted_reason = '43 建錯' where id = '43434343-0000-4000-8000-000000000003';
-- 沿路擺的：位置是推估的，誤差 320 公尺。其他場地沒有誤差
update public.venues set location_method = 'geocode', location_accuracy_m = 320 where id = '43434343-0000-4000-8000-000000000001';

-- 時段：開始時間打亂；沒有開始時間的兩筆依建立先後；一筆已刪除
insert into public.venue_sessions (id, venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, note, source_id,
                                   created_at, deleted_at, deleted_reason)
values
  ('43434343-0000-4000-8000-000000000105', '43434343-0000-4000-8000-000000000001', 'night_market', '{"kind":"daily"}',
   '17:00', '01:00', true, '43 夜市', '43434343-0000-4000-8000-0000000000d2', '2026-12-01 00:00+00', null, null),
  ('43434343-0000-4000-8000-000000000104', '43434343-0000-4000-8000-000000000001', 'other', '{"kind":"unknown"}',
   null, null, false, '43 後建立', null, '2026-12-03 00:00+00', null, null),
  ('43434343-0000-4000-8000-000000000103', '43434343-0000-4000-8000-000000000001', 'temple_fair', '{"kind":"unknown"}',
   null, null, false, '43 先建立', '43434343-0000-4000-8000-0000000000d1', '2026-12-02 00:00+00', null, null),
  ('43434343-0000-4000-8000-000000000102', '43434343-0000-4000-8000-000000000001', 'morning_market',
   '{"kind":"weekly","byday":[2,4,6]}', '06:00', '12:00', false, null, '43434343-0000-4000-8000-0000000000d1',
   '2026-12-04 00:00+00', null, null),
  ('43434343-0000-4000-8000-000000000101', '43434343-0000-4000-8000-000000000001', 'evening_market', '{"kind":"daily"}',
   '05:00', '09:00', false, '43 已刪除', null, '2026-12-01 00:00+00', now(), '43 建錯');

-- 休市 67 段：已經結束的 2 段（不給）；沒有開始日正在休的、今天是最後一天的、恢復日期未定的各 1 段；2 天後起每 6 天休一天的
-- 62 段。還沒結束的有 65 段，只給最近的 60 段
insert into public.venue_closures (venue_id, during, reason, note, source_id, created_by)
select '43434343-0000-4000-8000-000000000001', x.during, 'other', x.note, x.source_id::uuid, vltest.admin_id()
from (
  values
    (daterange(public.taipei_today() - 400, public.taipei_today() - 395), '43 去年休的', null),
    (daterange(public.taipei_today() - 3, public.taipei_today()), '43 昨天是最後一天', null),
    (daterange(public.taipei_today() + 1, null), '43 恢復日期未定', '43434343-0000-4000-8000-0000000000d1'),
    (daterange(public.taipei_today() - 2, public.taipei_today() + 1), '43 今天是最後一天', null),
    (daterange(null, public.taipei_today() + 1), '43 沒有開始日', '43434343-0000-4000-8000-0000000000d2')
  union all
  select daterange(public.taipei_today() + 2 + n * 6, public.taipei_today() + 3 + n * 6), format('43 休市 %s', n),
         case when n % 2 = 0 then '43434343-0000-4000-8000-0000000000d2' end
  from generate_series(0, 61) as n
) as x(during, note, source_id);

-- 攤位費：確認過的在前（新到舊），沒確認過的依建立先後；一筆已刪除
insert into public.stall_fee_plans (id, venue_id, plan_label, goods_scope, valid_during, verified_at, verification_level, source_id,
                                    note, created_at, power_available, stall_width_m, stall_depth_m, deleted_at, deleted_reason)
values
  ('43434343-0000-4000-8000-000000000205', '43434343-0000-4000-8000-000000000001', '43 沒確認・先建立', 'any', daterange('2026-01-01', null),
   null, 'unverified', '43434343-0000-4000-8000-0000000000d1', '43 備註', '2026-12-01 00:00+00', true, 2.5, 2, null, null),
  ('43434343-0000-4000-8000-000000000204', '43434343-0000-4000-8000-000000000001', '43 沒確認・後建立', 'food', daterange('2026-01-01', null),
   null, 'unverified', '43434343-0000-4000-8000-0000000000d2', null, '2026-12-02 00:00+00', null, null, null, null, null),
  ('43434343-0000-4000-8000-000000000203', '43434343-0000-4000-8000-000000000001', '43 舊確認', 'any', daterange('2026-01-01', null),
   '2026-11-01 00:00+00', 'staff_verified', '43434343-0000-4000-8000-0000000000d1', null, '2026-12-03 00:00+00', false, null, null, null, null),
  ('43434343-0000-4000-8000-000000000202', '43434343-0000-4000-8000-000000000001', '43 新確認', 'any', daterange('2026-01-01', null),
   '2026-12-01 00:00+00', 'staff_verified', '43434343-0000-4000-8000-0000000000d1', null, '2026-12-04 00:00+00', null, null, null, null, null),
  ('43434343-0000-4000-8000-000000000201', '43434343-0000-4000-8000-000000000001', '43 已刪除', 'any', daterange('2026-01-01', null),
   '2026-12-02 00:00+00', 'staff_verified', '43434343-0000-4000-8000-0000000000d1', null, '2026-12-01 00:00+00', null, null, null, now(), '43 建錯');
insert into public.stall_fee_components (plan_id, component, amount_min, amount_max, unit, refundable, note)
values
  ('43434343-0000-4000-8000-000000000202', 'deposit', 3000, null, 'per_event', true, '43 押金'),
  ('43434343-0000-4000-8000-000000000202', 'cleaning', 100, 200, 'per_operating_day', false, null),
  ('43434343-0000-4000-8000-000000000202', 'rent', 500, 800, 'per_operating_day', false, '43 租金');

insert into public.recruitments (id, venue_id, status, apply_window, required_documents, source_id, verification_level, created_at,
                                 deleted_at, deleted_reason)
values
  ('43434343-0000-4000-8000-000000000303', '43434343-0000-4000-8000-000000000001', 'open', daterange('2026-12-01', '2027-12-31'),
   array['身分證影本'], '43434343-0000-4000-8000-0000000000d2', 'unverified', '2026-12-01 00:00+00', null, null),
  ('43434343-0000-4000-8000-000000000302', '43434343-0000-4000-8000-000000000001', 'always_open', null,
   '{}', '43434343-0000-4000-8000-0000000000d1', 'unverified', '2026-12-02 00:00+00', null, null),
  ('43434343-0000-4000-8000-000000000301', '43434343-0000-4000-8000-000000000001', 'closed', null,
   '{}', '43434343-0000-4000-8000-0000000000d1', 'unverified', '2026-11-01 00:00+00', now(), '43 建錯');

insert into public.venue_goods (venue_id, category_code)
select '43434343-0000-4000-8000-000000000001', g.code
from (select code from public.goods_categories order by sort_order desc, code limit 3) as g;

-- ---------------------------------------------------------------------
-- 對照組：照 App 原本送的查詢各讀一次（呼叫者權限，和 PostgREST 一樣；同值的次序照函式說明寫的）
-- ---------------------------------------------------------------------
create function vltest.vd_source(p_id uuid) returns jsonb language sql stable as $$
  select pg_catalog.to_jsonb(d)
  from (select s.id, s.kind, s.title, s.publisher, s.url, s.license, s.attribution_text, s.retrieved_at
        from public.data_sources s where s.id = p_id) as d
$$;
create function vltest.vd_expected(p_id uuid) returns jsonb language plpgsql stable as $$
declare
  v jsonb;
  r jsonb := '{}'::jsonb;
begin
  select to_jsonb(q) into v from (
    select id, short_id, name, venue_kind, legal_basis, status, is_demo, county_code, county_name, district_code, district_name,
           address, lng, lat, session_types, rent_min, rent_max, rent_unit, has_fee_plan, fee_goods_limited, recruitment_status,
           recruitment_last_day, verification_level, verified_at, freshness, aliases, description, manager_org, website_url, social_url, contact_phone, version, needs_review,
           (select x.location_accuracy_m from public.venues x where x.id = p_id) as location_accuracy_m
    from public.v_venue_cards where id = p_id) as q;
  if v is null then
    return null;
  end if;
  r := jsonb_build_object('venue', v, 'source', vltest.vd_source((select source_id from public.v_venue_cards where id = p_id)));
  r := r || jsonb_build_object('sessions', (
    select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) from (
      select id, session_type, recurrence, opens_at, closes_at, closes_next_day, valid_during, note, verification_level, verified_at,
             version, vltest.vd_source(source_id) as source
      from public.venue_sessions where venue_id = p_id and deleted_at is null
      order by opens_at asc nulls last, created_at) as q));
  r := r || jsonb_build_object('closures', (
    select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) from (
      select id, during, reason, note, vltest.vd_source(source_id) as source
      from public.venue_closures
      where venue_id = p_id and (upper(during) is null or upper(during) > public.taipei_today())
      order by during, id limit 60) as q));
  r := r || jsonb_build_object('fee_plans', (
    select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) from (
      select p.id, p.venue_id, p.plan_label, p.location_tier, p.goods_scope, p.stall_width_m, p.stall_depth_m, p.size_note,
             p.valid_during, p.observed_at, p.verified_at, p.verification_level, p.note, p.power_available, p.water_available,
             p.restrictions, p.version, vltest.vd_source(p.source_id) as source,
             (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) from (
                select id, component, amount_min, amount_max, pct_min, pct_max, unit, refundable, note
                from public.stall_fee_components where plan_id = p.id order by component, id) as c) as components
      from public.stall_fee_plans p where p.venue_id = p_id and p.deleted_at is null
      order by p.verified_at desc nulls last, p.created_at) as q));
  r := r || jsonb_build_object('recruitments', (
    select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) from (
      select id, venue_id, status, apply_window, deadline_at, result_announce_at, apply_method, apply_url, selection, quota,
             goods_restrictions, food_safety_req, required_documents, contact_note, verification_level, verified_at, version,
             vltest.vd_source(source_id) as source
      from public.recruitments where venue_id = p_id and deleted_at is null order by created_at, id) as q));
  r := r || jsonb_build_object('goods', (
    select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) from (
      select code, parent_code, name, icon, sort_order from public.goods_categories
      where code in (select category_code from public.venue_goods where venue_id = p_id)
      order by sort_order, code) as q));
  return r;
end
$$;

-- 每一個場地逐段比對；p_visible＝這個身分應該看得到幾個（場地 id 由 postgres 先列好：看不到的也要問問看）
create function vltest.vd_check_all(p_who text) returns int language plpgsql stable as $$
declare
  v_id uuid;
  v_got jsonb;
  v_exp jsonb;
  k text;
  n int := 0;
begin
  foreach v_id in array pg_catalog.current_setting('vltest.vd_ids')::uuid[] loop
    v_got := public.get_venue_detail(v_id::text);
    v_exp := vltest.vd_expected(v_id);
    if v_exp is null then
      assert v_got is null, format('[%s] %s 看不到的場地要回 null：%s', p_who, v_id, v_got);
      continue;
    end if;
    n := n + 1;
    assert v_got is not null, format('[%s] %s 看得到的場地沒有回傳', p_who, v_id);
    for k in select jsonb_object_keys(v_exp) loop
      assert v_got -> k is not distinct from v_exp -> k,
        format('[%s] %s 的 %s 和各自查詢不同：%s ≠ %s', p_who, v_id, k, v_got -> k, v_exp -> k);
    end loop;
    assert v_got = v_exp, format('[%s] %s 多了欄位：%s', p_who, v_id, (select string_agg(j, ',') from jsonb_object_keys(v_got) j));
    -- 分享連結用的 short_id：同一份
    assert public.get_venue_detail(v_got -> 'venue' ->> 'short_id') = v_got, format('[%s] %s 用 short_id 查要一樣', p_who, v_id);
  end loop;
  return n;
end
$$;

do $$
declare
  f constant regprocedure := 'public.get_venue_detail(text)'::regprocedure;
begin
  perform set_config('vltest.vd_ids', (select array_agg(v.id order by v.id)::text from public.venues v), true);
  assert (select not p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = f),
    '要是 SECURITY INVOKER、STABLE、search_path 固定為空';
  assert has_function_privilege('anon', f, 'execute') and has_function_privilege('authenticated', f, 'execute'),
    'anon 與登入者可以執行';
  assert not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = f and a.grantee = 0), '沒有授權給 public';
end
$$;

-- ---------------------------------------------------------------------
-- 匿名者
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  r jsonb;
  c record;
begin
  perform set_config('vltest.vd_anon', vltest.vd_check_all('anon')::text, true);

  r := public.get_venue_detail('43434343-0000-4000-8000-000000000001');
  -- 每一段的欄位剛好是這些。Jest 的 venueDetailContract.test.ts 會讀這張表，和 App 的轉換程式（supabaseMappers.ts 的
  -- mapVenueDetail）實際讀的欄位比對，多給、少給都會失敗：改函式的欄位時，這張表和 App 要一起改
  for c in
    select * from (values
      ('最外層', r, 'closures,fee_plans,goods,recruitments,sessions,source,venue'),
      ('venue', r -> 'venue',
       'address,aliases,contact_phone,county_code,county_name,description,district_code,district_name,fee_goods_limited,freshness,'
       'has_fee_plan,id,is_demo,lat,legal_basis,lng,location_accuracy_m,manager_org,name,needs_review,recruitment_last_day,recruitment_status,rent_max,rent_min,rent_unit,'
       'session_types,short_id,social_url,status,venue_kind,verification_level,verified_at,version,website_url'),
      ('source', r -> 'source', 'attribution_text,id,kind,license,publisher,retrieved_at,title,url'),
      ('sessions', r -> 'sessions' -> 0,
       'closes_at,closes_next_day,id,note,opens_at,recurrence,session_type,source,valid_during,verification_level,verified_at,version'),
      ('closures', r -> 'closures' -> 0, 'during,id,note,reason,source'),
      ('fee_plans', r -> 'fee_plans' -> 0,
       'components,goods_scope,id,location_tier,note,observed_at,plan_label,power_available,restrictions,size_note,source,'
       'stall_depth_m,stall_width_m,valid_during,venue_id,verification_level,verified_at,version,water_available'),
      ('components', r -> 'fee_plans' -> 0 -> 'components' -> 0,
       'amount_max,amount_min,component,id,note,pct_max,pct_min,refundable,unit'),
      ('recruitments', r -> 'recruitments' -> 0,
       'apply_method,apply_url,apply_window,contact_note,deadline_at,food_safety_req,goods_restrictions,id,quota,required_documents,'
       'result_announce_at,selection,source,status,venue_id,verification_level,verified_at,version'),
      ('goods', r -> 'goods' -> 0, 'code,icon,name,parent_code,sort_order')
    ) as t(label, doc, keys)
  loop
    assert (select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(c.doc) k) = c.keys,
      format('%s 的欄位：%s', c.label, (select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(c.doc) k));
  end loop;

  -- 位置誤差：推估的位置給公尺數
  assert r -> 'venue' -> 'location_accuracy_m' = '320'::jsonb, '位置誤差：' || (r -> 'venue' -> 'location_accuracy_m')::text;

  -- 來源：場地自己的、每一段自己的；沒有記錄來源是 null
  assert r -> 'source' ->> 'title' = '43 場地來源' and r -> 'source' ->> 'publisher' = '43 市場處', '場地來源：' || (r -> 'source')::text;
  assert (select jsonb_agg(x -> 'source' -> 'title') from jsonb_array_elements(r -> 'sessions') x)
       = '["43 場地來源", "43 招商公告", "43 場地來源", null]'::jsonb, '時段來源：' || (r -> 'sessions')::text;

  -- 排序與筆數
  assert (select jsonb_agg(x -> 'session_type') from jsonb_array_elements(r -> 'sessions') x)
       = '["morning_market", "night_market", "temple_fair", "other"]'::jsonb, '時段：依開始時間、沒有的在最後、同值依建立先後、已刪除的不列';
  assert (select jsonb_agg(t.x -> 'note' order by t.n) from jsonb_array_elements(r -> 'closures') with ordinality as t(x, n) where t.n <= 4)
       = '["43 沒有開始日", "43 今天是最後一天", "43 恢復日期未定", "43 休市 0"]'::jsonb,
    '休市由近到遠，正在休的在最前面：' || (r -> 'closures' -> 0)::text;
  assert not exists (select 1 from jsonb_array_elements(r -> 'closures') x where x ->> 'note' in ('43 去年休的', '43 昨天是最後一天')),
    '已經結束的休市不給';
  assert jsonb_array_length(r -> 'closures') = 60, '休市最多 60 段：' || jsonb_array_length(r -> 'closures');
  assert r -> 'closures' -> 59 ->> 'note' = '43 休市 56', '超過 60 段時去掉最遠的：' || (r -> 'closures' -> 59)::text;
  assert (select jsonb_agg(x -> 'plan_label') from jsonb_array_elements(r -> 'fee_plans') x)
       = '["43 新確認", "43 舊確認", "43 沒確認・先建立", "43 沒確認・後建立"]'::jsonb, '攤位費：' || (r -> 'fee_plans')::text;
  assert (select jsonb_agg(x -> 'component') from jsonb_array_elements(r -> 'fee_plans' -> 0 -> 'components') x)
       = '["rent", "cleaning", "deposit"]'::jsonb, '費用項目依種類';
  assert r -> 'fee_plans' -> 1 -> 'components' = '[]'::jsonb, '沒有費用項目是空陣列';
  assert (select jsonb_agg(x -> 'status') from jsonb_array_elements(r -> 'recruitments') x) = '["open", "always_open"]'::jsonb,
    '招商依建立先後、已刪除的不列';
  assert jsonb_array_length(r -> 'goods') = 3, '可擺類別 3 個';
  assert (r -> 'goods' -> 0 ->> 'sort_order')::int <= (r -> 'goods' -> 2 ->> 'sort_order')::int, '可擺類別依排序';

  -- 什麼都沒有的場地：每一段是空陣列，來源是 null（鍵都在）
  r := public.get_venue_detail('43434343-0000-4000-8000-000000000006');
  assert r - 'venue' = '{"source":null,"sessions":[],"closures":[],"fee_plans":[],"recruitments":[],"goods":[]}'::jsonb,
    '什麼都沒有：' || (r - 'venue')::text;
  assert r -> 'venue' -> 'location_accuracy_m' = 'null'::jsonb, '沒有誤差的場地是 null（鍵還在）';

  -- 看得到誰
  assert public.get_venue_detail('43434343-0000-4000-8000-000000000002') is null, '匿名者看不到草稿';
  assert public.get_venue_detail('43434343-0000-4000-8000-000000000003') is null, '看不到已刪除的';
  assert public.get_venue_detail('43434343-0000-4000-8000-000000000004') -> 'venue' ->> 'status' = 'temporarily_closed', '暫停營業打得開';
  assert public.get_venue_detail('43434343-0000-4000-8000-000000000005') -> 'venue' ->> 'status' = 'permanently_closed', '已歇業打得開';

  -- p_ref：大寫 uuid 一樣；其他寫法都是 null、不丟錯
  assert public.get_venue_detail('DE000001-0000-4000-A000-000000000001') -> 'venue' ->> 'short_id' = 'tcdemo01', '大寫 uuid';
  assert public.get_venue_detail('tcdemo01') -> 'venue' ->> 'id' = 'de000001-0000-4000-a000-000000000001', 'short_id';
  for c in
    select * from (values (null), (''), (' '), ('tcdemo01 '), ('TCDEMO01'), ('tcdemo99'), ('undefined'), ('東門市場'), ('%'), ('tcdemo0_'),
                          ('de000001-0000-4000-a000-00000000000'), ('{de000001-0000-4000-a000-000000000001}'),
                          ('de0000010000400 0a000000000000001'), ('00000000-0000-4000-8000-000000000000'),
                          (repeat('a', 65)), (repeat('長', 5000))) as t(ref)
  loop
    assert public.get_venue_detail(c.ref) is null, '不認得的代碼要回 null：' || left(coalesce(c.ref, '（null）'), 40);
  end loop;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 登入者：一般帳號和匿名者看到的一樣；審核員、管理員多看得到草稿
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
begin
  assert vltest.vd_check_all('一般帳號') = current_setting('vltest.vd_anon')::int, '一般帳號看到的場地數和匿名者一樣';
  assert public.get_venue_detail('43434343-0000-4000-8000-000000000002') is null, '一般帳號看不到草稿';
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert vltest.vd_check_all('審核員') > current_setting('vltest.vd_anon')::int, '審核員多看得到草稿';
  assert public.get_venue_detail('43434343-0000-4000-8000-000000000002') -> 'venue' ->> 'status' = 'draft', '審核員看得到草稿';
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert vltest.vd_check_all('管理員') > current_setting('vltest.vd_anon')::int, '管理員多看得到草稿';
  assert public.get_venue_detail('43434343-0000-4000-8000-000000000003') is null, '管理員也看不到已刪除的';
end
$$;
reset role;

rollback;
\o
