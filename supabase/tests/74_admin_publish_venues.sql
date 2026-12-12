-- =====================================================================
-- 測試 74：一次發佈多個草稿（20261205000001）
--   admin_publish_venues(p_items)
--     - 結構：SECURITY DEFINER、volatile、search_path 固定；anon 沒有執行權、authenticated 有（函式內再檢查）；只有一個版本
--     - 權限：anon 42501；一般帳號、審核員、aal1 管理員 PT403，而且什麼都沒寫
--     - 參數錯誤 → PT400、一個都不發佈：null、不是陣列、空陣列、超過 50 個、元素不是物件、id 不是字串或不是標準 uuid
--       （沒有連字號的也不收）、version 不是正整數（字串、0、負數、小數、1.0、太大）、第 2 個才錯（第 1 個也不發佈）、
--       同一個場地兩次（大小寫不同也算）
--     - 各自成功或失敗、結果照送來的順序：估計的位置還沒確認、已經發佈、暫停營業、已刪除、不存在、版本號不對 → 失敗原因
--       就是 admin_set_venue_status 的錯誤碼與訊息；成功的回傳代碼、名稱、新版本號；合法性未查證的照樣發佈
--       （20261212000002，ADR-0021）
--     - 成功的只改狀態（版本號＋1，來源、可信度、確認時間不變），每個場地一筆稽核、只記狀態與版本號、操作者是管理員；
--       失敗的完全沒變（含稽核）；anon 看得到發佈的、看不到失敗的
--     - 上下層：下層的 id 排在前面（先處理）也能發佈（上層發佈後再試）；三層也可以；上層不在這一批或這一批發佈失敗 →
--       下層失敗、訊息說上層還沒公開（這一批發佈失敗的上層用估計的位置）
--     - 再送一次同一批：全部失敗（版本號不對）、什麼都沒變
--     - 其他錯誤（測試用 trigger 模擬）：整批不發佈、照原樣回報
--     - 剛好 50 個可以；清單上的版本號（admin_list_venues）直接拿來發佈就成功；發佈後草稿清單與首頁的草稿數跟著少
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）
-- ---------------------------------------------------------------------
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '一次發佈測試來源'
$$;
-- 測試場地的 id（建立時存在交易設定裡）
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.pv_' || p_key)::uuid
$$;
-- 建一個場地（東區；確認時間 200 天前、官方確認）；p_id 給了就用指定的 id（控制處理順序）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status, p_legal public.legal_basis,
                                p_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (id, name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             source_id, verification_level, verified_at)
  values (coalesce(p_id, pg_catalog.gen_random_uuid()), p_name, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', p_status,
          p_legal, 'public_market', '臺中市東區測試路1號', '測試管理委員會', vltest.src(), 'official_confirmed',
          pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.pv_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.v(p_key)
$$;
create function vltest.ver_of(p_id uuid) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = p_id
$$;
create function vltest.row_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = p_id
$$;
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.pub_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 某個場地在某筆稽核之後的紀錄（動作、操作者、改了哪些欄位）
create function vltest.audits_after(p_row uuid, p_after bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'action', a.action, 'actor', a.actor_id,
           'keys', (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(a.diff) k))
           order by a.id), '[]'::jsonb)
  from private.audit_log a where a.table_name = 'venues' and a.row_id = p_row and a.id > p_after
$$;
-- 某筆稽核之後被改到的場地（照稽核寫入的順序＝處理的順序）
create function vltest.audit_rows_after(p_after bigint) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select pg_catalog.array_agg(a.row_id order by a.id)
  from private.audit_log a where a.table_name = 'venues' and a.id > p_after
$$;
create function vltest.max_audit() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.max(a.id), 0) from private.audit_log a
$$;
-- 一個要發佈的項目
create function vltest.item(p_key text, p_version int default null) returns jsonb
language sql stable as $$
  select pg_catalog.jsonb_build_object('id', vltest.v(p_key), 'version', coalesce(p_version, vltest.ver(p_key)))
$$;
-- 預期整批失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_batch_error(p_items jsonb, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.pub_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_publish_venues(p_items);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.pub_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入或改到場地', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 測試用：名稱是「一次發佈爆炸」的場地被更新時丟出非預期的錯誤（模擬資料庫限制之類的錯誤）
create function vltest.boom() returns trigger language plpgsql as $$
begin
  raise exception '測試用的非預期錯誤' using errcode = 'P0001';
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（都在東區；上下層的 id 指定好，讓下層先被處理）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '一次發佈測試來源');
do $$
begin
  perform vltest.mk_venue('a', '一次發佈甲市場', 'draft', 'public_market');
  perform vltest.mk_venue('b', '一次發佈乙市集', 'draft', 'vendor_zone');
  perform vltest.mk_venue('c', '一次發佈丙夜市', 'draft', 'licensed_night_market');
  perform vltest.mk_venue('unknown', '一次發佈未查證', 'draft', 'unknown');
  perform vltest.mk_venue('est', '一次發佈估計位置', 'draft', 'public_market');
  perform vltest.mk_venue('pub', '一次發佈已公開', 'published', 'public_market');
  perform vltest.mk_venue('closed', '一次發佈暫停營業', 'temporarily_closed', 'public_market');
  perform vltest.mk_venue('deleted', '一次發佈已刪除', 'draft', 'public_market');
  perform vltest.mk_venue('stale', '一次發佈被改過', 'draft', 'public_market');
  -- 兩層：下層 id 比上層小（依 id 處理時下層先）
  perform vltest.mk_venue('child', '一次發佈下層', 'draft', 'public_market', 'b1000000-0000-4000-8000-000000000001');
  perform vltest.mk_venue('parent', '一次發佈上層', 'draft', 'public_market', 'b2000000-0000-4000-8000-000000000001');
  -- 三層：孫 < 子 < 祖
  perform vltest.mk_venue('l3', '一次發佈第三層', 'draft', 'public_market', 'b3000000-0000-4000-8000-000000000001');
  perform vltest.mk_venue('l2', '一次發佈第二層', 'draft', 'public_market', 'b3000000-0000-4000-8000-000000000002');
  perform vltest.mk_venue('l1', '一次發佈第一層', 'draft', 'public_market', 'b3000000-0000-4000-8000-000000000003');
  -- 上層不在這一批（還是草稿）；上層在這一批但發佈失敗（估計的位置還沒確認）
  perform vltest.mk_venue('outside_parent', '一次發佈批外上層', 'draft', 'public_market');
  perform vltest.mk_venue('orphan', '一次發佈批外下層', 'draft', 'public_market');
  perform vltest.mk_venue('bad_parent', '一次發佈估計位置上層', 'draft', 'public_market', 'b4000000-0000-4000-8000-000000000002');
  perform vltest.mk_venue('bad_child', '一次發佈估計位置的下層', 'draft', 'public_market', 'b4000000-0000-4000-8000-000000000001');
  perform vltest.mk_venue('boom', '一次發佈爆炸', 'draft', 'public_market');
  perform vltest.mk_venue('boom_ok', '一次發佈爆炸同批', 'draft', 'public_market');
end
$$;
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set parent_venue_id = vltest.v('parent') where id = vltest.v('child');
update public.venues set parent_venue_id = vltest.v('l2') where id = vltest.v('l3');
update public.venues set parent_venue_id = vltest.v('l1') where id = vltest.v('l2');
update public.venues set parent_venue_id = vltest.v('outside_parent') where id = vltest.v('orphan');
update public.venues set parent_venue_id = vltest.v('bad_parent') where id = vltest.v('bad_child');
-- 估計的位置還沒確認（private.is_estimated_location：geocode＋位置要確認）：發佈一定失敗
update public.venues set location_method = 'geocode', needs_review = true where id in (vltest.v('est'), vltest.v('bad_parent'));
-- 被改過：版本號變成 2（清單是在改之前列的）
update public.venues set manager_org = '測試管理委員會（改）' where id = vltest.v('stale');
-- 批量：剛好 50 個草稿
insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, source_id,
                           verification_level, verified_at)
select pg_catalog.format('一次發佈批量%s', pg_catalog.lpad(g::text, 2, '0')), 'SRID=4326;POINT(120.69786 24.13716)',
       'pin', 'draft', 'public_market', 'public_market', vltest.src(), 'official_confirmed', now() - interval '200 days'
from pg_catalog.generate_series(1, 50) g;

do $$
begin
  assert vltest.ver('stale') = 2 and vltest.ver('a') = 1, '前提：被改過的版本號是 2、其他是 1';
  assert vltest.v('child') < vltest.v('parent') and vltest.v('l3') < vltest.v('l2') and vltest.v('l2') < vltest.v('l1')
     and vltest.v('bad_child') < vltest.v('bad_parent'), '前提：下層的 id 比上層小';
end
$$;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_publish_venues(jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'SECURITY DEFINER';
  assert (select p.provolatile = 'v' from pg_proc p where p.oid = v_fn), 'volatile（會寫資料）';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), '固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
  assert (select pg_catalog.count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'admin_publish_venues') = 1, '只有一個版本';
  assert pg_catalog.obj_description(v_fn, 'pg_proc') like '%一次發佈%', '說明';
  assert pg_catalog.obj_description('public.admin_list_venues(text,text,text,text,integer,integer)'::regprocedure, 'pg_proc')
         like '%版本號%', '清單的說明寫了版本號';
end
$$;

select set_config('vltest.fp74', vltest.pub_state()::text, true);

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_publish_venues(%L)',
    pg_catalog.jsonb_build_array(vltest.item('a'))), '42501', 'anon');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_publish_venues(%L)',
    pg_catalog.jsonb_build_array(vltest.item('a'))), 'PT403', '一般帳號');
  -- 權限在參數檢查之前：格式錯的也先回 PT403
  perform vltest.expect_error($q$select public.admin_publish_venues(null)$q$, 'PT403', '一般帳號送 null');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_publish_venues(%L)',
    pg_catalog.jsonb_build_array(vltest.item('a'))), 'PT403', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_publish_venues(%L)',
    pg_catalog.jsonb_build_array(vltest.item('a'))), 'PT403', '管理員沒完成兩步驟驗證');
end
$$;
reset role;

do $$
begin
  assert vltest.pub_state()::text = current_setting('vltest.fp74'), '被拒的呼叫什麼都沒寫';
end
$$;

-- ---------------------------------------------------------------------
-- 參數錯誤：整批不做
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  a constant text := vltest.v('a')::text;
begin
  perform vltest.expect_batch_error(null, 'PT400', '沒有選任何場地', 'null');
  perform vltest.expect_batch_error('{}', 'PT400', '沒有選任何場地', '物件');
  perform vltest.expect_batch_error('"x"', 'PT400', '沒有選任何場地', '字串');
  perform vltest.expect_batch_error('[]', 'PT400', '沒有選任何場地', '空陣列');
  perform vltest.expect_batch_error(
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(), 'version', 1))
       from pg_catalog.generate_series(1, 51)),
    'PT400', '一次最多發佈 50 個場地（這次選了 51 個）', '51 個');

  perform vltest.expect_batch_error('[1]', 'PT400', '第 1 個場地的資料格式不對（請重新整理後再選）', '元素不是物件');
  perform vltest.expect_batch_error('[null]', 'PT400', '第 1 個場地的資料格式不對%', '元素是 null');
  perform vltest.expect_batch_error('[{"version":1}]', 'PT400', '第 1 個場地的資料格式不對%', '少了 id');
  perform vltest.expect_batch_error('[{"id":null,"version":1}]', 'PT400', '第 1 個場地的資料格式不對%', 'id 是 null');
  perform vltest.expect_batch_error('[{"id":123,"version":1}]', 'PT400', '第 1 個場地的資料格式不對%', 'id 是數字');
  perform vltest.expect_batch_error('[{"id":"abc","version":1}]', 'PT400', '第 1 個場地的資料格式不對%', 'id 不是 uuid');
  perform vltest.expect_batch_error(
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', pg_catalog.replace(a, '-', ''), 'version', 1)),
    'PT400', '第 1 個場地的資料格式不對%', 'uuid 沒有連字號（資料庫認得，但不是 App 會送的格式）');
  perform vltest.expect_batch_error(
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', '{' || a || '}', 'version', 1)),
    'PT400', '第 1 個場地的資料格式不對%', 'uuid 有大括號');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s"}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '少了版本號');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s","version":null}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '版本號是 null');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s","version":"1"}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '版本號是字串');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s","version":0}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '版本號 0');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s","version":-1}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '版本號負數');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s","version":1.5}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '版本號小數');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s","version":1.0}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '版本號 1.0');
  perform vltest.expect_batch_error(pg_catalog.format('[{"id":"%s","version":10000000000}]', a)::jsonb,
    'PT400', '第 1 個場地的資料格式不對%', '版本號太大（不能讓整數溢位變成別的錯誤）');
  perform vltest.expect_batch_error(pg_catalog.jsonb_build_array(vltest.item('a'), pg_catalog.jsonb_build_object('id', 'x')),
    'PT400', '第 2 個場地的資料格式不對%', '第 2 個才錯：第 1 個也不發佈');
  perform vltest.expect_batch_error(
    pg_catalog.jsonb_build_array(vltest.item('a'), vltest.item('b'),
      pg_catalog.jsonb_build_object('id', pg_catalog.upper(a), 'version', 1)),
    'PT400', '同一個場地選了兩次（第 3 個）；請重新整理後再選', '同一個場地兩次（大小寫不同）');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 一批裡有成功也有失敗：各自的結果、照送來的順序
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_ghost constant uuid := pg_catalog.gen_random_uuid();
  v_after constant bigint := vltest.max_audit();
  v_before_a constant jsonb := vltest.row_of(vltest.v('a'));
  v_fail_rows jsonb;
  v_res jsonb;
  v_r jsonb;
  v_drafts_before int := (public.admin_dashboard_stats() ->> 'drafts')::int;
begin
  select pg_catalog.jsonb_object_agg(k, vltest.row_of(vltest.v(k)))
    into v_fail_rows
    from pg_catalog.unnest(array['est', 'pub', 'closed', 'deleted', 'stale']) k;

  v_res := public.admin_publish_venues(pg_catalog.jsonb_build_array(
    vltest.item('est'),
    vltest.item('a'),
    vltest.item('pub'),
    vltest.item('closed'),
    vltest.item('deleted'),
    pg_catalog.jsonb_build_object('id', v_ghost, 'version', 1),
    vltest.item('stale', 1),
    vltest.item('b'),
    vltest.item('unknown')));

  assert (v_res ->> 'published')::int = 3 and (v_res ->> 'failed')::int = 6, '3 個成功、6 個失敗：' || v_res::text;
  assert (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(v_res) k)
         = array['failed', 'published', 'results'], '回傳的欄位';
  assert pg_catalog.jsonb_array_length(v_res -> 'results') = 9, '每個場地一個結果';
  assert (select pg_catalog.array_agg(e ->> 'id' order by o) from pg_catalog.jsonb_array_elements(v_res -> 'results')
            with ordinality as x(e, o))
         = array[vltest.v('est'), vltest.v('a'), vltest.v('pub'), vltest.v('closed'), vltest.v('deleted'), v_ghost,
                 vltest.v('stale'), vltest.v('b'), vltest.v('unknown')]::text[], '結果照送來的順序';

  -- 成功的：代碼、名稱、新版本號、狀態
  v_r := v_res -> 'results' -> 1;
  assert (v_r ->> 'ok')::boolean and v_r ->> 'short_id' = v_before_a ->> 'short_id' and v_r ->> 'name' = '一次發佈甲市場'
     and (v_r ->> 'version')::int = 2 and v_r ->> 'status' = 'published', '甲的結果：' || v_r::text;
  assert (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(v_r) k)
         = array['id', 'name', 'ok', 'short_id', 'status', 'version'], '成功的欄位：' || v_r::text;
  assert (v_res -> 'results' -> 7 ->> 'ok')::boolean and v_res -> 'results' -> 7 ->> 'name' = '一次發佈乙市集', '乙成功';
  -- 合法性未查證也發佈成功（20261212000002，ADR-0021）
  assert (v_res -> 'results' -> 8 ->> 'ok')::boolean and v_res -> 'results' -> 8 ->> 'name' = '一次發佈未查證'
     and v_res -> 'results' -> 8 ->> 'status' = 'published', '未查證也發佈：' || (v_res -> 'results' -> 8)::text;
  assert vltest.row_of(vltest.v('unknown')) ->> 'legal_basis' = 'unknown', '發佈不改合法性';

  -- 失敗的：錯誤碼與訊息就是「發佈這個場地」的
  assert (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(v_res -> 'results' -> 0) k)
         = array['code', 'id', 'message', 'ok'], '失敗的欄位';
  assert not (v_res -> 'results' -> 0 ->> 'ok')::boolean and v_res -> 'results' -> 0 ->> 'code' = 'PT409'
     and v_res -> 'results' -> 0 ->> 'message' like '這個場地的位置是估計的，還沒確認，不能發佈%', '估計的位置：' || (v_res -> 'results' -> 0)::text;
  assert v_res -> 'results' -> 2 ->> 'code' = 'PT409' and v_res -> 'results' -> 2 ->> 'message' = '這個場地已經是已發佈了',
    '已經發佈：' || (v_res -> 'results' -> 2)::text;
  assert v_res -> 'results' -> 3 ->> 'code' = 'PT409' and v_res -> 'results' -> 3 ->> 'message' like '這個場地目前是「暫停營業」%',
    '暫停營業：' || (v_res -> 'results' -> 3)::text;
  assert v_res -> 'results' -> 4 ->> 'code' = 'PT404' and v_res -> 'results' -> 4 ->> 'message' like '找不到這個場地%',
    '已刪除：' || (v_res -> 'results' -> 4)::text;
  assert v_res -> 'results' -> 5 ->> 'code' = 'PT404', '不存在：' || (v_res -> 'results' -> 5)::text;
  assert v_res -> 'results' -> 6 ->> 'code' = 'PT409'
     and v_res -> 'results' -> 6 ->> 'message' like '這個場地在你打開之後被改過了%', '版本號不對：' || (v_res -> 'results' -> 6)::text;

  -- 成功的只改狀態（＋版本號）；發佈不是確認資料：來源、可信度、確認時間不變
  assert vltest.row_of(vltest.v('a')) - array['status', 'version', 'updated_at']
         = v_before_a - array['status', 'version', 'updated_at'], '甲只改狀態';
  assert vltest.row_of(vltest.v('a')) ->> 'status' = 'published' and vltest.ver('a') = 2, '甲寫入狀態、版本號＋1';
  assert vltest.audits_after(vltest.v('a'), v_after)
         = pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
             'action', 'update', 'actor', vltest.admin_id(), 'keys', array['status', 'version'])),
    '甲一筆稽核、只記狀態與版本號、操作者是管理員：' || vltest.audits_after(vltest.v('a'), v_after)::text;
  assert pg_catalog.jsonb_array_length(vltest.audits_after(vltest.v('b'), v_after)) = 1, '乙一筆稽核';

  -- 失敗的完全沒變、也沒有稽核
  assert (select bool_and(vltest.row_of(vltest.v(k)) = v_fail_rows -> k
                          and vltest.audits_after(vltest.v(k), v_after) = '[]'::jsonb)
            from pg_catalog.jsonb_object_keys(v_fail_rows) k), '失敗的場地沒有被改到、也沒有稽核';

  -- 首頁的草稿數少 3
  assert (public.admin_dashboard_stats() ->> 'drafts')::int = v_drafts_before - 3, '首頁草稿數';

  -- 再送一次同一批（例如網路斷了以為沒送出）：剛發佈的兩個版本號不對、其他照舊失敗，什麼都沒變
  perform pg_catalog.set_config('vltest.before_again', vltest.pub_state()::text, true);
  v_res := public.admin_publish_venues(pg_catalog.jsonb_build_array(vltest.item('a', 1), vltest.item('b', 1)));
  assert (v_res ->> 'published')::int = 0 and (v_res ->> 'failed')::int = 2, '再送一次：全部失敗';
  assert v_res -> 'results' -> 0 ->> 'message' like '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）%',
    '訊息說剛剛按過的話就是已經改好了';
  assert vltest.pub_state()::text = current_setting('vltest.before_again'), '再送一次什麼都沒變';
end
$$;
reset role;

-- anon：發佈的看得到，失敗的看不到
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.venues v where v.id in (vltest.v('a'), vltest.v('b'), vltest.v('unknown'))) = 3,
    'anon 看得到剛發佈的三個（含合法性未查證）';
  assert (select pg_catalog.count(*) from public.venues v where v.id in (vltest.v('est'), vltest.v('stale'))) = 0,
    'anon 看不到沒發佈成功的草稿';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 上下層：不管順序都能發佈；上層不在這一批或發佈失敗 → 下層失敗
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
  v_after constant bigint := vltest.max_audit();
begin
  -- 兩層：上層寫在前面，但下層的 id 小、先被處理（失敗後在上層發佈之後重試）
  v_res := public.admin_publish_venues(pg_catalog.jsonb_build_array(vltest.item('parent'), vltest.item('child')));
  assert (v_res ->> 'published')::int = 2 and (v_res ->> 'failed')::int = 0, '兩層都發佈：' || v_res::text;
  assert v_res -> 'results' -> 0 ->> 'name' = '一次發佈上層' and v_res -> 'results' -> 1 ->> 'name' = '一次發佈下層',
    '結果照送來的順序';
  -- 下層第一次失敗的嘗試沒有留下任何寫入：只有一筆稽核（成功那次）
  assert pg_catalog.jsonb_array_length(vltest.audits_after(vltest.v('child'), v_after)) = 1, '下層只有成功那一次的稽核';

  -- 三層：祖、子、孫寫成任意順序（id 是孫 < 子 < 祖）
  v_res := public.admin_publish_venues(pg_catalog.jsonb_build_array(vltest.item('l2'), vltest.item('l3'), vltest.item('l1')));
  assert (v_res ->> 'published')::int = 3, '三層都發佈：' || v_res::text;
  assert (select bool_and(vltest.row_of(vltest.v(k)) ->> 'status' = 'published') from pg_catalog.unnest(array['l1', 'l2', 'l3']) k),
    '三層都寫入';

  -- 上層不在這一批（還是草稿）、上層在這一批但發佈失敗（估計的位置）：下層失敗，訊息說上層還沒公開
  v_res := public.admin_publish_venues(pg_catalog.jsonb_build_array(
    vltest.item('orphan'), vltest.item('bad_child'), vltest.item('bad_parent')));
  assert (v_res ->> 'published')::int = 0 and (v_res ->> 'failed')::int = 3, '三個都失敗：' || v_res::text;
  assert v_res -> 'results' -> 0 ->> 'message' like '這個場地屬於「一次發佈批外上層」%那個場地還沒公開%', '批外上層：' || v_res::text;
  assert v_res -> 'results' -> 1 ->> 'message' like '這個場地屬於「一次發佈估計位置上層」%', '上層發佈失敗：' || v_res::text;
  assert v_res -> 'results' -> 2 ->> 'message' like '這個場地的位置是估計的，還沒確認，不能發佈%', '上層是估計的位置';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 其他錯誤（不該發生的）：整批不發佈、照原樣回報
-- ---------------------------------------------------------------------
create trigger t74_boom before update on public.venues
  for each row when (new.name = '一次發佈爆炸') execute function vltest.boom();
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_batch_error(pg_catalog.jsonb_build_array(vltest.item('boom_ok'), vltest.item('boom')),
    'P0001', '測試用的非預期錯誤', '非預期錯誤：同一批成功的也不留');
end
$$;
reset role;
drop trigger t74_boom on public.venues;

-- ---------------------------------------------------------------------
-- 剛好 50 個：用清單（草稿篩選、一頁 50 筆）上的版本號直接發佈
--   故意照 id 由大到小送：稽核紀錄的順序要是 id 由小到大（鎖資料列的順序固定，兩台手機同時發佈不會互相卡住）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_list jsonb;
  v_items jsonb;
  v_res jsonb;
  v_drafts_before int := (public.admin_dashboard_stats() ->> 'drafts')::int;
  v_after constant bigint := vltest.max_audit();
begin
  v_list := public.admin_list_venues(p_status => 'draft', p_query => '一次發佈批量', p_limit => 50);
  assert (v_list ->> 'total')::int = 50, '清單列出 50 個批量草稿';
  assert (select bool_and((e ->> 'version')::int = vltest.ver_of((e ->> 'id')::uuid))
            from pg_catalog.jsonb_array_elements(v_list -> 'items') e), '清單上的版本號和資料表一樣';
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', e ->> 'id', 'version', (e ->> 'version')::int)
                              order by (e ->> 'id')::uuid desc)
    into v_items from pg_catalog.jsonb_array_elements(v_list -> 'items') e;

  v_res := public.admin_publish_venues(v_items);
  assert (v_res ->> 'published')::int = 50 and (v_res ->> 'failed')::int = 0, '50 個都發佈：' || (v_res - 'results')::text;
  assert (select pg_catalog.array_agg(e ->> 'id' order by o) from pg_catalog.jsonb_array_elements(v_res -> 'results')
            with ordinality as x(e, o))
         = (select pg_catalog.array_agg(e ->> 'id' order by o) from pg_catalog.jsonb_array_elements(v_items)
            with ordinality as x(e, o)), '結果照送來的順序（id 由大到小）';
  assert vltest.audit_rows_after(v_after) = (select pg_catalog.array_agg((e ->> 'id')::uuid order by (e ->> 'id')::uuid)
                                               from pg_catalog.jsonb_array_elements(v_items) e),
    '依 id 由小到大處理（稽核紀錄的順序）';
  assert (public.admin_list_venues(p_status => 'draft', p_query => '一次發佈批量') ->> 'total')::int = 0,
    '草稿清單裡沒有了';
  assert (public.admin_list_venues(p_status => 'published', p_query => '一次發佈批量') ->> 'total')::int = 50,
    '已發佈清單裡有 50 個';
  assert (public.admin_dashboard_stats() ->> 'drafts')::int = v_drafts_before - 50, '首頁草稿數少 50';
end
$$;
reset role;

rollback;
\o
\echo '74_admin_publish_venues: ok'
