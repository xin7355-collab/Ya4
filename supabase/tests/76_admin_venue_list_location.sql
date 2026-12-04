-- =====================================================================
-- 測試 76：場地清單的「位置要確認」篩選（20261204000010）
--   admin_list_venues(p_needs => 'location')
--     - 只列 needs_review（位置要確認）的場地；範圍與其他篩選相同：該縣市、未刪除、非示意、非合併，
--       草稿與已發佈都列；照最近更新排序
--     - 在分頁之前篩（total 是篩選後的數量、分頁接得起來），可以和狀態、搜尋一起用
--     - 按「位置沒錯」之後立刻不在篩選結果裡，管理首頁的數字跟著少 1
--     - 不合的篩選值 → PT400，訊息列出可以用的值（含 location）；其他篩選值與不篩照舊
--   admin_dashboard_stats 的 needs_review：不數已合併的場地，數字與「位置要確認」篩選後的 total 相同
--     （示意、已刪除、已合併、其他縣市的「位置要確認」都不算）；其他數字不受影響
--   兩支函式：SECURITY DEFINER、stable、search_path 固定；anon 沒有執行權、authenticated 有（函式內再檢查）；
--     一般帳號、審核員、aal1 管理員帶新的篩選值 → PT403
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 依名稱找場地 id（測試資料的名稱都不重複）
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.version_of(p_name text) returns integer
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.name = p_name
$$;
-- 清單結果的場地名稱（依回傳順序）
create function vltest.names(p_res jsonb) returns text[]
language sql immutable as $$
  select coalesce(pg_catalog.array_agg(e.value ->> 'name' order by e.ordinality), '{}')
  from pg_catalog.jsonb_array_elements(p_res -> 'items') with ordinality as e
$$;
-- 失敗時一併檢查錯誤碼與訊息（vltest.expect_error 只看錯誤碼）
create function vltest.expect_msg(p_sql text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_state text;
  v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（直接寫入，才能控制更新時間與「位置要確認」）
--   臺中：甲（已發佈、要確認）、乙（草稿、要確認）、丙（已發佈、不用確認）、丁（已發佈、要確認），更新時間由新到舊
--   不該算進來的「要確認」場地：示意、已刪除、已合併（併到甲）、臺北市
--   座標都在區界內：needs_review 是直接標的（trigger 只在區界外 500 公尺內才自己標，不會把標好的清掉）
-- ---------------------------------------------------------------------
insert into public.venues (name, address, location, location_method, status, legal_basis, is_demo, needs_review,
                           verification_level, verified_at, updated_at, deleted_at, deleted_reason)
values
  ('位置測試甲市場', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', false, true,
   'staff_verified', now(), now() - interval '1 minute', null, null),
  ('位置測試乙夜市', null, 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', false, true,
   'staff_verified', now(), now() - interval '2 minutes', null, null),
  ('位置測試丙市集', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'vendor_zone', false, false,
   'staff_verified', now(), now() - interval '3 minutes', null, null),
  ('位置測試丁廣場', '臺中市東區位置路 4 號', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'published', 'event_permit',
   false, true, 'staff_verified', now(), now() - interval '4 minutes', null, null),
  ('位置測試示意', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', true, true,
   'staff_verified', now(), now(), null, null),
  ('位置測試已刪除', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', false, true,
   'staff_verified', now(), now(), now(), '測試'),
  ('位置測試臺北', null, 'SRID=4326;POINT(121.51358 25.02897)', 'pin', 'published', 'public_market', false, true,
   'staff_verified', now(), now(), null, null);
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, needs_review,
                           verification_level, verified_at)
select '位置測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', true,
       'staff_verified', now()
from public.venues v where v.name = '位置測試甲市場';

do $$
begin
  assert (select pg_catalog.array_agg(v.name order by v.name) from public.venues v
          where v.name like '位置測試%' and v.needs_review)
         = array['位置測試丁廣場', '位置測試乙夜市', '位置測試已刪除', '位置測試已合併', '位置測試甲市場',
                 '位置測試示意', '位置測試臺北'],
    '前提：標好的「位置要確認」沒有被 trigger 清掉';
  assert (select pg_catalog.count(*) from public.venues v where not v.is_demo and v.deleted_at is null
          and v.name not like '位置測試%') = 0,
    '前提：除了這個測試建的，資料庫裡沒有其他正式場地（數字才比得準）';
end
$$;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_list constant regprocedure := 'public.admin_list_venues(text,text,text,text,integer,integer)'::regprocedure;
  v_dash constant regprocedure := 'public.admin_dashboard_stats(text)'::regprocedure;
  v_fn regprocedure;
begin
  foreach v_fn in array array[v_list, v_dash] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select p.provolatile = 's' from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 stable（只讀）';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text || '（函式內再檢查管理員）';
  end loop;
  assert (select pg_catalog.count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'admin_list_venues') = 1, 'admin_list_venues 只有一個版本（沒有多出新的參數組合）';
  assert pg_catalog.obj_description(v_list, 'pg_proc') like '%位置要確認%', '說明寫了位置要確認篩選';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues(p_needs => 'location')$q$, '42501', 'anon 位置要確認');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues(p_needs => 'location')$q$, 'PT403', '一般帳號位置要確認');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues(p_needs => 'location')$q$, 'PT403', '審核員位置要確認');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues(p_needs => 'location')$q$, 'PT403', 'aal1 管理員位置要確認');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 篩選、分頁、與其他條件一起用、和管理首頁的數字一致
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
  v_dash jsonb;
begin
  v_res := public.admin_list_venues(p_needs => 'location');
  assert vltest.names(v_res) = array['位置測試甲市場', '位置測試乙夜市', '位置測試丁廣場'],
    '只列臺中、未刪除、非示意、非合併的「位置要確認」，草稿也列，最近更新在前：' || vltest.names(v_res)::text;
  assert (v_res ->> 'total')::int = 3 and (v_res ->> 'limit')::int = 30 and (v_res ->> 'offset')::int = 0,
    'total 是篩選後的數量：' || (v_res - 'items')::text;
  assert (select pg_catalog.bool_and((e ->> 'needs_review')::boolean) from pg_catalog.jsonb_array_elements(v_res -> 'items') e),
    '列出來的每一筆都標位置要確認';

  -- 和管理首頁的數字一樣（已合併的不算；改這裡之前首頁會多數一個）
  v_dash := public.admin_dashboard_stats();
  assert (v_dash ->> 'needs_review')::int = 3, '管理首頁的位置要確認不數已合併的場地：' || (v_dash ->> 'needs_review');
  assert (v_dash ->> 'needs_review')::int = (v_res ->> 'total')::int, '首頁的數字＝清單篩選後的筆數';
  assert (v_dash ->> 'drafts')::int = 1 and (v_dash ->> 'published')::int = 3, '其他數字不受影響：' || v_dash::text;

  -- 分頁在篩選之後
  v_res := public.admin_list_venues(p_needs => 'location', p_limit => 2);
  assert vltest.names(v_res) = array['位置測試甲市場', '位置測試乙夜市'] and (v_res ->> 'total')::int = 3, '第一頁 2 筆、總數 3';
  v_res := public.admin_list_venues(p_needs => 'location', p_limit => 2, p_offset => 2);
  assert vltest.names(v_res) = array['位置測試丁廣場'] and (v_res ->> 'total')::int = 3, '第二頁接著第 3 筆';

  -- 和狀態、搜尋一起用
  assert vltest.names(public.admin_list_venues(p_status => 'published', p_needs => 'location'))
         = array['位置測試甲市場', '位置測試丁廣場'], '已發佈＋位置要確認';
  assert vltest.names(public.admin_list_venues(p_status => 'draft', p_needs => 'location'))
         = array['位置測試乙夜市'], '草稿＋位置要確認';
  assert vltest.names(public.admin_list_venues(p_needs => 'location', p_query => '位置路'))
         = array['位置測試丁廣場'], '位置要確認＋搜尋地址';
  assert (public.admin_list_venues(p_needs => 'location', p_query => '丙市集') ->> 'total')::int = 0,
    '不用確認的場地搜得到名字也不列';
  assert (public.admin_list_venues('63000', p_needs => 'location') ->> 'total')::int = 1,
    '臺北市的位置要確認只在臺北市的清單';

  -- 其他篩選與不篩照舊（這些場地都沒有時段、攤費、招商）
  assert vltest.names(public.admin_list_venues())
         = array['位置測試甲市場', '位置測試乙夜市', '位置測試丙市集', '位置測試丁廣場'], '不篩：四個都列';
  assert vltest.names(public.admin_list_venues(p_needs => 'any'))
         = array['位置測試甲市場', '位置測試乙夜市', '位置測試丙市集', '位置測試丁廣場'], '要補資料不看位置';
  assert (public.admin_list_venues(p_needs => 'session') ->> 'total')::int = 4, '時段要補不看位置';

  -- 不合的篩選值
  perform vltest.expect_msg($q$select public.admin_list_venues(p_needs => 'locations')$q$, 'PT400',
    '缺資料篩選只能是%招商（recruitment）或位置要確認（location）', '篩選值打錯');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_needs => 'needs_review')$q$, 'PT400',
    '缺資料篩選只能是%', '用欄位名稱當篩選值');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_needs => 'LOCATION')$q$, 'PT400',
    '缺資料篩選只能是%', '大寫不算');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 「位置沒錯」之後：立刻不在篩選結果裡，首頁的數字跟著少 1；把位置要確認的場地刪掉也一樣
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  perform public.admin_accept_venue_location(vltest.vid('位置測試甲市場'), vltest.version_of('位置測試甲市場'));
  v_res := public.admin_list_venues(p_needs => 'location');
  assert vltest.names(v_res) = array['位置測試乙夜市', '位置測試丁廣場'] and (v_res ->> 'total')::int = 2,
    '按過位置沒錯的甲不再列出：' || vltest.names(v_res)::text;
  assert (public.admin_dashboard_stats() ->> 'needs_review')::int = 2, '首頁跟著少 1';
end
$$;
reset role;

-- 把已合併場地的「位置要確認」清掉：清單與首頁的數字都不變（本來就不算）
update public.venues set needs_review = false where name = '位置測試已合併';
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert (public.admin_dashboard_stats() ->> 'needs_review')::int = 2, '已合併的標記本來就不算';
  assert (public.admin_list_venues(p_needs => 'location') ->> 'total')::int = 2, '清單也一樣';
end
$$;
reset role;

-- 丁改成已刪除（軟刪除）：清單與首頁都少 1
update public.venues set deleted_at = now(), deleted_reason = '測試' where name = '位置測試丁廣場';
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb := public.admin_list_venues(p_needs => 'location');
begin
  assert vltest.names(v_res) = array['位置測試乙夜市'] and (v_res ->> 'total')::int = 1, '刪掉的不列：' || vltest.names(v_res)::text;
  assert (public.admin_dashboard_stats() ->> 'needs_review')::int = 1, '首頁也不數刪掉的';
end
$$;
reset role;

rollback;
\o
\echo '76_admin_venue_list_location: ok'
