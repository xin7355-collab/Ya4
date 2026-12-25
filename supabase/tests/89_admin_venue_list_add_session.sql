-- =====================================================================
-- 測試 89：App 內管理模式第二批（20261203000002）
--   營業日固定寫法 private.normalize_recurrence：排序、7 天→每天、空公休→每天、2.0→2、說明去空白
--   新增營業時段 admin_add_session
--     - anon 不能執行（42501）；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 表單以外的欄位（可信度、確認時間、來源、跨日旗標、有效期間…）送不進來；類型、營業日、時間、備註、
--       確認方式、公告網址不合 → PT400，而且什麼都沒寫入（來源也沒有）
--     - 場地不存在、已刪除、已合併 → PT404
--     - 成功：來源同時建立、可信度依確認方式、確認時間＝現在、跨午夜由伺服器判斷、營業日存固定寫法、
--       草稿場地也能加、稽核操作者是管理員、有取這個場地的 advisory lock、不改場地本身
--     - 一樣的時段（類型、營業日、時間都相同；勾選順序與寫法不同也算、備註不算）→ PT409，來源也退回；
--       匯入的舊資料沒整理過也比得到；時間或類型不同、別的場地、已刪除或已結束的舊時段不算重複
--   場地清單 admin_list_venues
--     - 權限同上；縣市不存在 → PT404；狀態、缺資料篩選、搜尋長度、分頁參數不合 → PT400
--     - 範圍：該縣市、未刪除、非示意、非合併；草稿與已發佈都列；只回傳清單需要的欄位
--     - 搜尋：名稱、別名、地址（台／臺互通、全形、路名數字三段＝3段）、短代碼；% 照字面比對、_ 不是萬用字元
--     - 排序：最近更新在前；分頁 total／limit／offset
--     - 三項狀態 missing／stale／ok：剛好 30 天與 30 天又 1 秒的邊界、沒有確認時間、多筆取最新、
--       已結束或已刪除的不算、未來才開始的算；與管理首頁的「完整」數一致
--     - 缺資料篩選在分頁前套用（total 是篩選後的數量），可與狀態篩選一起用
--     - 補上時段後清單的狀態立即更新，順序不跳動
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 計數與讀整列，讓「什麼都沒寫入」的檢查不受讀取權限影響
create function vltest.n(p_table text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v bigint;
begin
  execute pg_catalog.format('select pg_catalog.count(*) from %s', p_table) into v;
  return v;
end
$$;
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.audit_actors(p_table text, p_row uuid) returns uuid[]
language sql security definer set search_path = '' as $$
  select pg_catalog.array_agg(distinct a.actor_id) from private.audit_log a
  where a.table_name = p_table and a.row_id = p_row
$$;
-- 依名稱找場地 id（測試資料的名稱都不重複）
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '清單測試來源'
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
create function vltest.expect_session_error(p_venue uuid, p_session jsonb, p_method text, p_url text,
                                            p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_add_session(p_venue, p_session, p_method, p_url);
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
-- 測試資料（直接寫入，才能控制更新時間與確認時間）
--   清單測試：甲乙丙丁戊五個臺中場地（更新時間由新到舊）；示意、已刪除、已合併、臺北市各一個不該出現在臺中清單
--   時段測試：已發佈、草稿、已刪除各一個
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '清單測試來源');

insert into public.venues (name, aliases, address, location, location_method, status, legal_basis, is_demo,
                           verification_level, verified_at, updated_at, deleted_at, deleted_reason)
values
  ('清單測試甲市場', '{阿甲仔}', '臺中市東區清單路 1 號', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published',
   'public_market', false, 'staff_verified', now(), now() - interval '1 minute', null, null),
  ('清單測試乙夜市', '{}', null, 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft',
   'unknown', false, 'staff_verified', now(), now() - interval '2 minutes', null, null),
  ('清單測試丙市集', '{"百分百市集 100%"}', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published',
   'vendor_zone', false, 'staff_verified', now(), now() - interval '3 minutes', null, null),
  ('清單測試丁廣場', '{}', '臺中市中區清單大道3段 2 號', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'published',
   'event_permit', false, 'staff_verified', now(), now() - interval '4 minutes', null, null),
  ('清單測試戊商圈', '{"Wu Market"}', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'draft',
   'unknown', false, 'staff_verified', now(), now() - interval '5 minutes', null, null),
  ('清單測試示意', '{}', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published',
   'public_market', true, 'staff_verified', now(), now(), null, null),
  ('清單測試已刪除', '{}', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published',
   'public_market', false, 'staff_verified', now(), now(), now(), '測試'),
  ('清單測試臺北', '{}', null, 'SRID=4326;POINT(121.51358 25.02897)', 'pin', 'published',
   'public_market', false, 'staff_verified', now(), now(), null, null),
  ('時段測試市場', '{}', null, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published',
   'public_market', false, 'staff_verified', now(), now() - interval '1 day', null, null),
  ('時段測試草稿', '{}', null, 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft',
   'unknown', false, 'staff_verified', now(), now() - interval '1 day', null, null),
  ('時段測試已刪除', '{}', null, 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft',
   'unknown', false, 'staff_verified', now(), now() - interval '1 day', now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, verification_level, verified_at)
select '清單測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', 'staff_verified', now()
from public.venues v where v.name = '清單測試甲市場';

-- 三項事實（預期狀態：時段／攤費／招商）
--   甲 ok／ok／ok：時段一筆今天、一筆 40 天前（取最新）；攤費剛好 30 天前（邊界算 ok）；招商今天
--   乙 missing×3：時段只有已結束（到今天為止）與已刪除的（都是今天確認）
--   丙 stale／ok／ok：時段 30 天又 1 秒前；攤費 10 天後才開始（未來有效算）；招商今天
--   丁 stale×3：時段沒有確認時間；攤費到明天為止、40 天前確認；招商 31 天前（另一筆已刪除的今天確認不算）
--   戊 ok／missing／ok：攤費只有已結束與已刪除的（都是今天確認）
insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during, source_id, verified_at, deleted_at, deleted_reason)
values
  (vltest.vid('清單測試甲市場'), 'morning_market', '{"kind":"daily"}', daterange(null, null), vltest.src(), now(), null, null),
  (vltest.vid('清單測試甲市場'), 'evening_market', '{"kind":"weekly","byday":[6]}', daterange(null, null), vltest.src(),
   now() - interval '40 days', null, null),
  (vltest.vid('清單測試乙夜市'), 'night_market', '{"kind":"daily"}', daterange(public.taipei_today() - 30, public.taipei_today()),
   vltest.src(), now(), null, null),
  (vltest.vid('清單測試乙夜市'), 'night_market', '{"kind":"weekly","byday":[5]}', daterange(null, null), vltest.src(),
   now(), now(), '測試'),
  (vltest.vid('清單測試丙市集'), 'morning_market', '{"kind":"daily"}', daterange(null, null), vltest.src(),
   now() - interval '30 days 1 second', null, null),
  (vltest.vid('清單測試丁廣場'), 'weekend_fair', '{"kind":"weekly","byday":[6,7]}', daterange(null, null), vltest.src(),
   null, null, null),
  (vltest.vid('清單測試戊商圈'), 'daytime_market', '{"kind":"daily"}', daterange(null, null), vltest.src(), now(), null, null);

insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id, verified_at, deleted_at, deleted_reason)
values
  (vltest.vid('清單測試甲市場'), '一般攤位', daterange(public.taipei_today(), null), vltest.src(), now() - interval '30 days', null, null),
  (vltest.vid('清單測試丙市集'), '一般攤位', daterange(public.taipei_today() + 10, null), vltest.src(), now(), null, null),
  (vltest.vid('清單測試丁廣場'), '一般攤位', daterange(public.taipei_today() - 60, public.taipei_today() + 1), vltest.src(),
   now() - interval '40 days', null, null),
  (vltest.vid('清單測試戊商圈'), '一般攤位', daterange(public.taipei_today() - 60, public.taipei_today()), vltest.src(),
   now(), null, null),
  (vltest.vid('清單測試戊商圈'), '一般攤位', daterange(public.taipei_today(), null), vltest.src(), now(), now(), '測試');

insert into public.recruitments (venue_id, status, source_id, verified_at, deleted_at, deleted_reason)
values
  (vltest.vid('清單測試甲市場'), 'open', vltest.src(), now(), null, null),
  (vltest.vid('清單測試丙市集'), 'open', vltest.src(), now(), null, null),
  (vltest.vid('清單測試丁廣場'), 'closed', vltest.src(), now() - interval '31 days', null, null),
  (vltest.vid('清單測試丁廣場'), 'open', vltest.src(), now(), now(), '測試'),
  (vltest.vid('清單測試戊商圈'), 'always_open', vltest.src(), now(), null, null);

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_list constant regprocedure := 'public.admin_list_venues(text,text,text,text,integer,integer)'::regprocedure;
  v_add constant regprocedure := 'public.admin_add_session(uuid,jsonb,text,text)'::regprocedure;
  v_norm constant regprocedure := 'private.normalize_recurrence(jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_list), 'admin_list_venues 是 SECURITY DEFINER';
  assert (select p.prosecdef from pg_proc p where p.oid = v_add), 'admin_add_session 是 SECURITY DEFINER';
  assert (select p.provolatile = 's' from pg_proc p where p.oid = v_list), 'admin_list_venues 是 stable（只讀）';
  assert (select p.provolatile = 'i' from pg_proc p where p.oid = v_norm), 'normalize_recurrence 是 immutable';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_list), 'admin_list_venues 固定 search_path';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_add), 'admin_add_session 固定 search_path';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_norm), 'normalize_recurrence 固定 search_path';
  assert not has_function_privilege('anon', v_list, 'execute'), 'anon 不可讀場地清單';
  assert not has_function_privilege('anon', v_add, 'execute'), 'anon 不可新增時段';
  assert has_function_privilege('authenticated', v_list, 'execute'), 'authenticated 可呼叫場地清單（函式內再檢查管理員）';
  assert has_function_privilege('authenticated', v_add, 'execute'), 'authenticated 可呼叫新增時段（函式內再檢查管理員）';
  assert not has_function_privilege('anon', v_norm, 'execute'), 'anon 不可直接呼叫 normalize_recurrence';
  assert not has_function_privilege('authenticated', v_norm, 'execute'), 'authenticated 不可直接呼叫 normalize_recurrence';
end
$$;

-- ---------------------------------------------------------------------
-- 營業日固定寫法
-- ---------------------------------------------------------------------
do $$
begin
  assert private.normalize_recurrence('{"kind":"weekly","byday":[7,6,1]}') = '{"kind":"weekly","byday":[1,6,7]}', '星期由小到大';
  assert (private.normalize_recurrence('{"kind":"weekly","byday":[2.0,1]}') -> 'byday')::text = '[1, 2]', '2.0 → 2';
  assert private.normalize_recurrence('{"kind":"weekly","byday":[3,1,2,7,5,4,6]}') = '{"kind":"daily"}', '7 天全選 → 每天';
  assert private.normalize_recurrence('{"kind":"daily"}') = '{"kind":"daily"}', '每天不變';
  assert private.normalize_recurrence('{"kind":"daily","except_byday":[]}') = '{"kind":"daily"}', '空公休 → 每天';
  assert private.normalize_recurrence('{"kind":"daily","except_byday":[3,1]}') = '{"kind":"daily","except_byday":[1,3]}',
    '公休日由小到大';
  assert private.normalize_recurrence('{"kind":"lunar_monthly","days":[15,1]}') = '{"kind":"lunar_monthly","days":[1,15]}',
    '農曆日由小到大';
  assert private.normalize_recurrence('{"kind":"irregular","note":"  颱風天不擺 "}') = '{"kind":"irregular","note":"颱風天不擺"}',
    '說明去掉前後空白';
  assert private.normalize_recurrence('{"kind":"unknown"}') = '{"kind":"unknown"}', '營業日未提供不變';
  assert public.is_valid_recurrence(private.normalize_recurrence('{"kind":"weekly","byday":[2.0,1]}')), '整理後仍是合法格式';
end
$$;

-- ---------------------------------------------------------------------
-- 權限：anon 沒有執行權；一般帳號、審核員、aal1 管理員 → PT403，什麼都沒寫入
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues()$q$, '42501', 'anon 場地清單');
  perform vltest.expect_error(pg_catalog.format(
    $q$select public.admin_add_session(%L, '{"session_type":"morning_market","recurrence":{"kind":"daily"}}', 'onsite')$q$,
    vltest.vid('時段測試市場')), '42501', 'anon 新增時段');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues()$q$, 'PT403', '一般帳號場地清單');
  perform vltest.expect_error(pg_catalog.format(
    $q$select public.admin_add_session(%L, '{"session_type":"morning_market","recurrence":{"kind":"daily"}}', 'onsite')$q$,
    vltest.vid('時段測試市場')), 'PT403', '一般帳號新增時段');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues()$q$, 'PT403', '審核員場地清單');
  perform vltest.expect_error(pg_catalog.format(
    $q$select public.admin_add_session(%L, '{"session_type":"morning_market","recurrence":{"kind":"daily"}}', 'onsite')$q$,
    vltest.vid('時段測試市場')), 'PT403', '審核員新增時段');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_list_venues()$q$, 'PT403', 'aal1 管理員場地清單');
  perform vltest.expect_error(pg_catalog.format(
    $q$select public.admin_add_session(%L, '{"session_type":"morning_market","recurrence":{"kind":"daily"}}', 'onsite')$q$,
    vltest.vid('時段測試市場')), 'PT403', 'aal1 管理員新增時段');
  assert vltest.n(pg_catalog.format('public.venue_sessions where venue_id = %L', vltest.vid('時段測試市場'))) = 0,
    '被拒的呼叫不應留下時段';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增時段：參數錯誤 → PT400，什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_venue constant uuid := vltest.vid('時段測試市場');
  v_ok constant jsonb :=
    '{"session_type":"morning_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"06:00","closes_at":"12:00"}';
  v_sessions bigint := vltest.n('public.venue_sessions');
  v_sources bigint := vltest.n('public.data_sources');
  v_audit bigint := vltest.n('private.audit_log');
  v_case record;
begin
  perform vltest.expect_session_error(null, v_ok, 'onsite', null, 'PT400', '缺少場地 id', '沒有場地 id');
  for v_case in
    select * from (values
      -- 不是物件
      (null::jsonb, 'onsite', null::text, '時段資料必須是 JSON 物件', 'null'),
      ('[]'::jsonb, 'onsite', null, '時段資料必須是 JSON 物件', '陣列'),
      ('"早市"'::jsonb, 'onsite', null, '時段資料必須是 JSON 物件', '字串'),
      -- 確認方式（比其他欄位先檢查）
      (v_ok, 'email', null, '確認方式只能是%', '確認方式 email'),
      (v_ok, null, null, '確認方式只能是%', '沒有確認方式'),
      ('{}'::jsonb, 'email', null, '確認方式只能是%', '確認方式比欄位先檢查'),
      -- 表單以外的欄位送不進來（伺服器決定可信度、確認時間、來源、跨日、有效期間）
      (v_ok || '{"verification_level":"official_confirmed","verified_at":"2020-01-01T00:00:00Z"}', 'onsite', null,
        '不允許的欄位：verification_level, verified_at', '可信度與確認時間'),
      (v_ok || '{"source_id":"aaaaaaaa-0000-4000-8000-000000000001"}', 'onsite', null, '不允許的欄位：source_id', '來源'),
      (v_ok || '{"closes_next_day":true}', 'onsite', null, '不允許的欄位：closes_next_day', '跨日由伺服器判斷'),
      (v_ok || '{"valid_during":"[2026-01-01,)"}', 'onsite', null, '不允許的欄位：valid_during', '有效期間'),
      (v_ok || '{"venue_id":"aaaaaaaa-0000-4000-8000-000000000001"}', 'onsite', null, '不允許的欄位：venue_id', 'JSON 裡的場地 id'),
      (v_ok || '{"id":"aaaaaaaa-0000-4000-8000-000000000001"}', 'onsite', null, '不允許的欄位：id', '指定 id'),
      -- 時段類型
      (v_ok - 'session_type', 'onsite', null, '請選時段類型%', '沒有類型'),
      (v_ok || '{"session_type":null}', 'onsite', null, '請選時段類型%', '類型 null'),
      (v_ok || '{"session_type":1}', 'onsite', null, '請選時段類型%', '類型是數字'),
      (v_ok || '{"session_type":"morning"}', 'onsite', null, '不認得的時段類型：morning', '不存在的類型'),
      (v_ok || '{"session_type":"public_market"}', 'onsite', null, '不認得的時段類型：public_market', '場地類型不是時段類型'),
      (v_ok || pg_catalog.jsonb_build_object('session_type', pg_catalog.repeat('x', 500)), 'onsite', null,
        '不認得的時段類型：' || pg_catalog.repeat('x', 40), '很長的類型（訊息只帶前 40 字）'),
      -- 營業日
      (v_ok - 'recurrence', 'onsite', null, '營業日的格式不對%', '沒有營業日'),
      (v_ok || '{"recurrence":"每天"}', 'onsite', null, '營業日的格式不對%', '營業日是字串'),
      (v_ok || '{"recurrence":{"kind":"weekly","byday":[]}}', 'onsite', null, '營業日的格式不對%', '每週沒選星期'),
      (v_ok || '{"recurrence":{"kind":"weekly","byday":[0]}}', 'onsite', null, '營業日的格式不對%', '星期 0'),
      (v_ok || '{"recurrence":{"kind":"weekly","byday":[8]}}', 'onsite', null, '營業日的格式不對%', '星期 8'),
      (v_ok || '{"recurrence":{"kind":"weekly","byday":[1,1]}}', 'onsite', null, '營業日的格式不對%', '星期重複'),
      (v_ok || '{"recurrence":{"kind":"weekly","byday":["1"]}}', 'onsite', null, '營業日的格式不對%', '星期是字串'),
      (v_ok || '{"recurrence":{"kind":"weekly","byday":[1.5]}}', 'onsite', null, '營業日的格式不對%', '星期有小數'),
      (v_ok || '{"recurrence":{"kind":"daily","except_byday":[1,2,3,4,5,6,7]}}', 'onsite', null, '營業日的格式不對%',
        '每天但 7 天公休'),
      (v_ok || '{"recurrence":{"kind":"lunar_monthly","days":[0]}}', 'onsite', null, '營業日的格式不對%', '農曆 0 日'),
      (v_ok || '{"recurrence":{"kind":"lunar_monthly","days":[31]}}', 'onsite', null, '營業日的格式不對%', '農曆 31 日'),
      (v_ok || '{"recurrence":{"kind":"irregular","note":"   "}}', 'onsite', null, '營業日的格式不對%', '不定期沒寫說明'),
      (v_ok || '{"recurrence":{"kind":"monthly","days":[1]}}', 'onsite', null, '營業日的格式不對%', '不認得的規則'),
      (v_ok || '{"recurrence":{"kind":"daily","x":1}}', 'onsite', null, '營業日的格式不對%', '規則多了欄位'),
      (v_ok || '{"recurrence":{"kind":"unknown","note":"名冊只寫早市"}}', 'onsite', null, '營業日的格式不對%',
        '營業日未提供不能帶說明（說明寫在備註）'),
      (v_ok || pg_catalog.jsonb_build_object('recurrence',
                 pg_catalog.jsonb_build_object('kind', 'irregular', 'note', pg_catalog.repeat('說', 101))),
        'onsite', null, '不定期的說明最多 100 字', '說明 101 字'),
      -- 時間
      (v_ok || '{"opens_at":"6:00"}', 'onsite', null, '開始時間要寫成 HH:MM%', '開始時間少一位'),
      (v_ok || '{"opens_at":"24:00"}', 'onsite', null, '開始時間要寫成 HH:MM%', '24:00'),
      (v_ok || '{"opens_at":"06:00:00"}', 'onsite', null, '開始時間要寫成 HH:MM%', '帶秒數'),
      (v_ok || '{"opens_at":"06:60"}', 'onsite', null, '開始時間要寫成 HH:MM%', '60 分'),
      (v_ok || '{"opens_at":600}', 'onsite', null, '開始時間要寫成 HH:MM%', '開始時間是數字'),
      (v_ok || '{"opens_at":""}', 'onsite', null, '開始時間要寫成 HH:MM%', '開始時間空字串'),
      (v_ok || E'{"opens_at":"06:00\\n"}', 'onsite', null, '開始時間要寫成 HH:MM%', '開始時間後面有換行'),
      (v_ok || '{"closes_at":"25:00"}', 'onsite', null, '結束時間要寫成 HH:MM%', '結束 25:00'),
      (v_ok || '{"closes_at":"noon"}', 'onsite', null, '結束時間要寫成 HH:MM%', '結束時間是文字'),
      (v_ok || '{"opens_at":"06:00","closes_at":"06:00"}', 'onsite', null, '開始和結束時間不能一樣', '時間一樣'),
      -- 備註
      (v_ok || '{"note":123}', 'onsite', null, '備註必須是文字', '備註是數字'),
      (v_ok || '{"note":["a"]}', 'onsite', null, '備註必須是文字', '備註是陣列'),
      (v_ok || pg_catalog.jsonb_build_object('note', pg_catalog.repeat('備', 201)), 'onsite', null, '備註最多 200 字', '備註 201 字'),
      -- 公告網址（共用 create_staff_source 的檢查）
      (v_ok, 'official_notice', null, '選「官方公告」時要附上公告網址', '官方公告沒附網址'),
      (v_ok, 'official_notice', 'http://www.taichung.gov.tw/', '公告網址要以 https:// 開頭%', 'http 網址'),
      (v_ok, 'official_notice', 'https://admin:pw@www.taichung.gov.tw/', '公告網址要以 https:// 開頭%', '網址帶帳號密碼'),
      (v_ok, 'phone', 'ftp://example.com/', '公告網址要以 https:// 開頭%', '電話確認也檢查附上的網址')
    ) as t(sess, method, url, msg, label)
  loop
    perform vltest.expect_session_error(v_venue, v_case.sess, v_case.method, v_case.url, 'PT400', v_case.msg, v_case.label);
  end loop;

  assert vltest.n('public.venue_sessions') = v_sessions, '參數錯誤不應留下時段';
  assert vltest.n('public.data_sources') = v_sources, '參數錯誤不應留下來源';
  assert vltest.n('private.audit_log') = v_audit, '參數錯誤不應留下稽核紀錄';
end
$$;

-- 場地不存在、已刪除、已合併 → PT404（來源也沒有建立）
do $$
declare
  v_ok constant jsonb := '{"session_type":"morning_market","recurrence":{"kind":"daily"}}';
  v_sources bigint := vltest.n('public.data_sources');
begin
  perform vltest.expect_session_error('99999999-0000-4000-8000-000000000001', v_ok, 'onsite', null,
    'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_session_error(vltest.vid('時段測試已刪除'), v_ok, 'onsite', null,
    'PT404', '找不到這個場地%', '已刪除的場地');
  perform vltest.expect_session_error(vltest.vid('清單測試已合併'), v_ok, 'onsite', null,
    'PT404', '找不到這個場地%', '已合併的場地');
  assert vltest.n('public.data_sources') = v_sources, '找不到場地時不應留下來源';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增時段：成功
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_venue constant uuid := vltest.vid('時段測試市場');
  v_venue_before constant jsonb := vltest.row_of('public.venues', vltest.vid('時段測試市場'));
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
begin
  -- 1) 夜市 17:00–01:00（跨午夜）、星期勾選順序 7,6、備註前後空白、現場確認
  v_res := public.admin_add_session(v_venue,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[7,6]},"opens_at":"17:00","closes_at":"01:00",'
    '"note":"  週末夜市 "}',
    'onsite');
  assert v_res ?& array['id', 'venue_id', 'version', 'session_type', 'recurrence', 'opens_at', 'closes_at', 'closes_next_day',
                        'note', 'source_id', 'verification_level', 'verified_at'], '回傳欄位齊全：' || v_res::text;
  assert (v_res ->> 'venue_id')::uuid = v_venue and (v_res ->> 'version')::int = 1, '場地與版本';
  assert v_res ->> 'session_type' = 'night_market', '類型';
  assert v_res -> 'recurrence' = '{"kind":"weekly","byday":[6,7]}', '星期由小到大：' || (v_res -> 'recurrence')::text;
  assert v_res ->> 'opens_at' = '17:00' and v_res ->> 'closes_at' = '01:00', '時間 HH:MM：' || v_res::text;
  assert (v_res ->> 'closes_next_day')::boolean, '收攤時間早於開始時間 → 隔天收攤';
  assert v_res ->> 'note' = '週末夜市', '備註去掉前後空白';
  assert v_res ->> 'verification_level' = 'staff_verified', '現場 → 本站確認';
  assert (v_res ->> 'verified_at')::timestamptz = pg_catalog.now(), '確認時間＝現在';

  v_row := vltest.row_of('public.venue_sessions', (v_res ->> 'id')::uuid);
  assert v_row -> 'recurrence' = '{"kind":"weekly","byday":[6,7]}', '存整理後的營業日';
  assert v_row ->> 'opens_at' = '17:00:00' and v_row ->> 'closes_at' = '01:00:00', '存的時間：' || v_row::text;
  assert (v_row ->> 'closes_next_day')::boolean, '存隔天收攤';
  assert v_row ->> 'valid_during' = '(,)', '沒有期限：' || (v_row ->> 'valid_during');
  assert v_row ->> 'note' = '週末夜市', '存去掉空白的備註';
  assert (v_row ->> 'source_id')::uuid = (v_res ->> 'source_id')::uuid, '時段的來源就是同時建立的來源';
  assert (v_row ->> 'created_by')::uuid = vltest.admin_id(), '建立者是管理員';

  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'field_visit' and v_src ->> 'title' = '攤販人生', '現場 → field_visit：' || v_src::text;
  assert vltest.audit_actors('venue_sessions', (v_res ->> 'id')::uuid) = array[vltest.admin_id()], '時段稽核紀錄的操作者是管理員';
  assert vltest.audit_actors('data_sources', (v_res ->> 'source_id')::uuid) = array[vltest.admin_id()],
    '來源稽核紀錄的操作者是管理員';

  -- 2) 每週 7 天全選 → 存成每天；電話確認；白天時段不跨日；沒有備註 → null
  v_res := public.admin_add_session(v_venue,
    '{"session_type":"morning_market","recurrence":{"kind":"weekly","byday":[3,1,2,7,5,4,6]},"opens_at":"06:00","closes_at":"12:00"}',
    'phone');
  assert v_res -> 'recurrence' = '{"kind":"daily"}', '7 天全選存成每天：' || (v_res -> 'recurrence')::text;
  assert not (v_res ->> 'closes_next_day')::boolean, '06:00–12:00 不跨日';
  assert v_res -> 'note' = 'null'::jsonb, '沒有備註 → null';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'phone_call', '電話 → phone_call';

  -- 3) 每天＋公休日（勾選順序 3,1）、時間與備註明確送 null
  v_res := public.admin_add_session(v_venue,
    '{"session_type":"daytime_market","recurrence":{"kind":"daily","except_byday":[3,1]},"opens_at":null,"closes_at":null,"note":null}',
    'onsite');
  assert v_res -> 'recurrence' = '{"kind":"daily","except_byday":[1,3]}', '公休日由小到大';
  assert v_res -> 'opens_at' = 'null'::jsonb and v_res -> 'closes_at' = 'null'::jsonb, '沒有時間 → null：' || v_res::text;
  assert not (v_res ->> 'closes_next_day')::boolean, '沒有時間不跨日';

  -- 4) 農曆初一、十五（勾選順序 15,1）＋官方公告 → 官方確認、來源是公告網址
  v_res := public.admin_add_session(v_venue,
    '{"session_type":"temple_fair","recurrence":{"kind":"lunar_monthly","days":[15,1]},"opens_at":"08:00","closes_at":"14:00"}',
    'official_notice', 'https://www.taichung.gov.tw/notice?id=9');
  assert v_res -> 'recurrence' = '{"kind":"lunar_monthly","days":[1,15]}', '農曆日由小到大';
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告 → 官方確認';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'url' = 'https://www.taichung.gov.tw/notice?id=9'
         and v_src ->> 'title' = 'www.taichung.gov.tw', '官方公告來源：' || v_src::text;

  -- 5) 不定期、說明去掉前後空白剛好 100 字（邊界）、只有開始時間
  v_res := public.admin_add_session(v_venue,
    pg_catalog.jsonb_build_object('session_type', 'other',
      'recurrence', pg_catalog.jsonb_build_object('kind', 'irregular', 'note', '  ' || pg_catalog.repeat('說', 100) || ' '),
      'opens_at', '08:00'),
    'onsite');
  assert v_res -> 'recurrence' ->> 'note' = pg_catalog.repeat('說', 100), '說明去掉空白後 100 字可以';
  assert v_res ->> 'opens_at' = '08:00' and v_res -> 'closes_at' = 'null'::jsonb, '只有開始時間';
  assert not (v_res ->> 'closes_next_day')::boolean, '只有開始時間不跨日';

  -- 6) 星期寫成 2.0（JSON 數字）→ 存成 2；23:59–00:00 跨日；備註剛好 200 字（邊界）
  v_res := public.admin_add_session(v_venue,
    pg_catalog.jsonb_build_object('session_type', 'weekend_fair',
      'recurrence', '{"kind":"weekly","byday":[2.0,1]}'::jsonb,
      'opens_at', '23:59', 'closes_at', '00:00', 'note', pg_catalog.repeat('備', 200)),
    'onsite');
  assert (v_res -> 'recurrence' -> 'byday')::text = '[1, 2]', '2.0 存成 2：' || (v_res -> 'recurrence')::text;
  assert (v_res ->> 'closes_next_day')::boolean, '23:59–00:00 跨日';
  assert pg_catalog.char_length(v_res ->> 'note') = 200, '備註 200 字可以';

  -- 7) 只知道是哪一種市場、不知道哪幾天幾點（名冊只寫「早市」）→ 照樣建立，備註說明從哪裡知道的
  v_res := public.admin_add_session(v_venue,
    '{"session_type":"morning_market","recurrence":{"kind":"unknown"},"note":"名冊只寫早市，沒寫哪幾天、幾點"}', 'phone');
  assert v_res -> 'recurrence' = '{"kind":"unknown"}', '營業日未提供：' || (v_res -> 'recurrence')::text;
  assert v_res -> 'opens_at' = 'null'::jsonb and v_res -> 'closes_at' = 'null'::jsonb
         and not (v_res ->> 'closes_next_day')::boolean, '沒有時間、不跨日';
  assert v_res ->> 'note' = '名冊只寫早市，沒寫哪幾天、幾點', '備註照寫';

  -- 場地本身沒有被改（清單依場地更新時間排序，補時段時順序不會跳動）
  assert vltest.row_of('public.venues', v_venue) = v_venue_before, '新增時段不改場地';
end
$$;
reset role;

-- 草稿場地也能加時段；呼叫前沒有、呼叫後持有這個場地的 advisory lock
do $$
begin
  assert not vltest.holds_advisory_lock('admin_add_session:' || vltest.vid('時段測試草稿')), '呼叫前沒有這個場地的鎖';
end
$$;
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  -- 與「時段測試市場」的夜市一模一樣：別的場地不算重複
  v_res := public.admin_add_session(vltest.vid('時段測試草稿'),
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"17:00","closes_at":"01:00"}', 'phone');
  assert (v_res ->> 'venue_id')::uuid = vltest.vid('時段測試草稿'), '草稿場地也能加時段';
  assert vltest.holds_advisory_lock('admin_add_session:' || vltest.vid('時段測試草稿')), '新增時取這個場地的 advisory lock';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增時段：重複 → PT409（來源也退回）；不同的才建立
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_venue constant uuid := vltest.vid('時段測試市場');
  v_sources bigint := vltest.n('public.data_sources');
  v_sessions bigint := vltest.n('public.venue_sessions');
begin
  -- 勾選順序、備註、確認方式不同 → 還是同一個時段
  perform vltest.expect_session_error(v_venue,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"17:00","closes_at":"01:00","note":"別的備註"}',
    'official_notice', 'https://www.taichung.gov.tw/', 'PT409', '這個場地已經有一樣的時段%', '同一個夜市時段');
  -- 「每天」的寫法都等於 7 天全選
  perform vltest.expect_session_error(v_venue,
    '{"session_type":"morning_market","recurrence":{"kind":"daily"},"opens_at":"06:00","closes_at":"12:00"}',
    'phone', null, 'PT409', '這個場地已經有一樣的時段%', '每天＝7 天全選');
  perform vltest.expect_session_error(v_venue,
    '{"session_type":"morning_market","recurrence":{"kind":"daily","except_byday":[]},"opens_at":"06:00","closes_at":"12:00"}',
    'phone', null, 'PT409', '這個場地已經有一樣的時段%', '空公休＝每天');
  -- 都沒有時間的也比得到（null 視為相同）
  perform vltest.expect_session_error(v_venue,
    '{"session_type":"daytime_market","recurrence":{"kind":"daily","except_byday":[1,3]}}',
    'onsite', null, 'PT409', '這個場地已經有一樣的時段%', '沒有時間的同一個時段');
  -- 不定期：說明一樣（去掉空白後）才算重複
  perform vltest.expect_session_error(v_venue,
    pg_catalog.jsonb_build_object('session_type', 'other',
      'recurrence', pg_catalog.jsonb_build_object('kind', 'irregular', 'note', pg_catalog.repeat('說', 100)),
      'opens_at', '08:00'),
    'onsite', null, 'PT409', '這個場地已經有一樣的時段%', '同一個不定期時段');
  -- 營業日未提供：同一種市場只能有一筆（備註不同也算同一個時段）
  perform vltest.expect_session_error(v_venue,
    '{"session_type":"morning_market","recurrence":{"kind":"unknown"},"note":"別的備註"}',
    'onsite', null, 'PT409', '這個場地已經有一樣的時段%', '同一種市場、營業日都未提供');
  assert vltest.n('public.data_sources') = v_sources, '重複時不應留下來源';
  assert vltest.n('public.venue_sessions') = v_sessions, '重複時不應留下時段';

  -- 不算重複：收攤時間不同、類型不同、從有時間到沒有時間、不定期說明不同
  perform public.admin_add_session(v_venue,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"17:00","closes_at":"00:00"}', 'onsite');
  perform public.admin_add_session(v_venue,
    '{"session_type":"evening_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"17:00","closes_at":"01:00"}', 'onsite');
  perform public.admin_add_session(v_venue,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]}}', 'onsite');
  perform public.admin_add_session(v_venue,
    '{"session_type":"other","recurrence":{"kind":"irregular","note":"颱風天不擺"},"opens_at":"08:00"}', 'onsite');
  assert vltest.n('public.venue_sessions') = v_sessions + 4, '四個不同的時段都建立了';
end
$$;
reset role;

-- 匯入的舊資料沒整理過（星期 3,2）也比得到；未來才開始的算重複；已刪除、已結束的不算
insert into public.venue_sessions (venue_id, session_type, recurrence, source_id, verified_at)
values (vltest.vid('時段測試市場'), 'evening_market', '{"kind":"weekly","byday":[3,2]}', vltest.src(), now() - interval '100 days');
update public.venue_sessions set valid_during = daterange(public.taipei_today() + 5, null)
where venue_id = vltest.vid('時段測試市場') and session_type = 'daytime_market';
update public.venue_sessions set deleted_at = now(), deleted_reason = '測試'
where venue_id = vltest.vid('時段測試市場') and session_type = 'night_market' and opens_at = '17:00' and closes_at = '01:00';
update public.venue_sessions set valid_during = daterange(public.taipei_today() - 30, public.taipei_today())
where venue_id = vltest.vid('時段測試市場') and session_type = 'morning_market';

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_venue constant uuid := vltest.vid('時段測試市場');
begin
  perform vltest.expect_session_error(v_venue, '{"session_type":"evening_market","recurrence":{"kind":"weekly","byday":[2,3]}}',
    'onsite', null, 'PT409', '這個場地已經有一樣的時段%', '沒整理過的舊資料也比得到');
  perform vltest.expect_session_error(v_venue, '{"session_type":"daytime_market","recurrence":{"kind":"daily","except_byday":[3,1]}}',
    'onsite', null, 'PT409', '這個場地已經有一樣的時段%', '5 天後才開始的時段也算');
  perform public.admin_add_session(v_venue,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"17:00","closes_at":"01:00"}', 'onsite');
  perform public.admin_add_session(v_venue,
    '{"session_type":"morning_market","recurrence":{"kind":"daily"},"opens_at":"06:00","closes_at":"12:00"}', 'onsite');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 場地清單
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
  v_item jsonb;
  v_a constant uuid := vltest.vid('清單測試甲市場');
  v_all constant text[] := array['清單測試甲市場', '清單測試乙夜市', '清單測試丙市集', '清單測試丁廣場', '清單測試戊商圈'];
begin
  -- 搜尋「清單測試」：臺中五個（示意、已刪除、已合併、臺北不列），最近更新在前
  v_res := public.admin_list_venues(p_query => '清單測試');
  assert (v_res ->> 'total')::int = 5, '總數 5：' || v_res::text;
  assert (v_res ->> 'limit')::int = 30 and (v_res ->> 'offset')::int = 0, '預設每頁 30 筆、從 0 開始';
  assert vltest.names(v_res) = v_all, '順序：' || vltest.names(v_res)::text;

  -- 每筆只有清單需要的欄位（不回傳 created_by、內部備註、座標）；version 是一次發佈要送回去比對的（20261205000001）；
  -- location_estimated＝位置是估計的、還沒確認（20261206000001，一次發佈不能勾）
  v_item := v_res -> 'items' -> 0;
  assert (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(v_item) k)
         = array['district_name', 'fee', 'id', 'legal_basis', 'location_estimated', 'name', 'needs_review', 'recruitment',
                 'session', 'short_id', 'status', 'updated_at', 'version'], '欄位：' || v_item::text;
  assert (v_item ->> 'version')::int = (vltest.row_of('public.venues', v_a) ->> 'version')::int
         and pg_catalog.jsonb_typeof(v_item -> 'version') = 'number', '版本號是數字、和資料表一樣：' || v_item::text;
  assert (v_item ->> 'id')::uuid = v_a and v_item ->> 'status' = 'published' and v_item ->> 'district_name' = '東區'
         and v_item ->> 'legal_basis' = 'public_market' and not (v_item ->> 'needs_review')::boolean, '甲的內容：' || v_item::text;
  assert v_item ->> 'short_id' = vltest.row_of('public.venues', v_a) ->> 'short_id', '短代碼';
  assert (v_item ->> 'updated_at')::timestamptz = pg_catalog.now() - interval '1 minute', '更新時間';
  assert v_res -> 'items' -> 1 ->> 'status' = 'draft' and v_res -> 'items' -> 1 ->> 'district_name' = '中區', '乙是中區的草稿';

  -- 三項狀態
  assert (select pg_catalog.jsonb_object_agg(e ->> 'name', pg_catalog.jsonb_build_array(e ->> 'session', e ->> 'fee', e ->> 'recruitment'))
          from pg_catalog.jsonb_array_elements(v_res -> 'items') e)
         = '{"清單測試甲市場":["ok","ok","ok"],
             "清單測試乙夜市":["missing","missing","missing"],
             "清單測試丙市集":["stale","ok","ok"],
             "清單測試丁廣場":["stale","stale","stale"],
             "清單測試戊商圈":["ok","missing","ok"]}'::jsonb,
    '三項狀態：' || (v_res -> 'items')::text;

  -- 狀態篩選
  assert vltest.names(public.admin_list_venues(p_status => 'draft', p_query => '清單測試'))
         = array['清單測試乙夜市', '清單測試戊商圈'], '只列草稿';
  assert vltest.names(public.admin_list_venues(p_status => 'published', p_query => '清單測試'))
         = array['清單測試甲市場', '清單測試丙市集', '清單測試丁廣場'], '只列已發佈';

  -- 缺資料篩選（沒有或超過 30 天沒確認）
  assert vltest.names(public.admin_list_venues(p_needs => 'any', p_query => '清單測試'))
         = array['清單測試乙夜市', '清單測試丙市集', '清單測試丁廣場', '清單測試戊商圈'], '任一項要補';
  assert vltest.names(public.admin_list_venues(p_needs => 'session', p_query => '清單測試'))
         = array['清單測試乙夜市', '清單測試丙市集', '清單測試丁廣場'], '時段要補';
  assert vltest.names(public.admin_list_venues(p_needs => 'fee', p_query => '清單測試'))
         = array['清單測試乙夜市', '清單測試丁廣場', '清單測試戊商圈'], '攤費要補';
  assert vltest.names(public.admin_list_venues(p_needs => 'recruitment', p_query => '清單測試'))
         = array['清單測試乙夜市', '清單測試丁廣場'], '招商要補';
  assert vltest.names(public.admin_list_venues(p_status => 'draft', p_needs => 'fee', p_query => '清單測試'))
         = array['清單測試乙夜市', '清單測試戊商圈'], '草稿＋攤費要補';

  -- 篩選在分頁之前：每頁 1 筆時 total 仍是篩選後的數量
  v_res := public.admin_list_venues(p_needs => 'fee', p_query => '清單測試', p_limit => 1, p_offset => 1);
  assert (v_res ->> 'total')::int = 3 and vltest.names(v_res) = array['清單測試丁廣場'], '篩選後分頁：' || v_res::text;

  -- 分頁
  v_res := public.admin_list_venues(p_query => '清單測試', p_limit => 2);
  assert (v_res ->> 'total')::int = 5 and vltest.names(v_res) = v_all[1:2], '第 1 頁：' || v_res::text;
  v_res := public.admin_list_venues(p_query => '清單測試', p_limit => 2, p_offset => 2);
  assert (v_res ->> 'offset')::int = 2 and (v_res ->> 'limit')::int = 2 and vltest.names(v_res) = v_all[3:4], '第 2 頁';
  v_res := public.admin_list_venues(p_query => '清單測試', p_limit => 2, p_offset => 4);
  assert vltest.names(v_res) = v_all[5:5], '第 3 頁只剩 1 筆';
  v_res := public.admin_list_venues(p_query => '清單測試', p_limit => 2, p_offset => 6);
  assert (v_res ->> 'total')::int = 5 and v_res -> 'items' = '[]'::jsonb, '超過最後一頁 → 空陣列、總數不變';
  v_res := public.admin_list_venues(p_query => '清單測試', p_limit => 50, p_offset => 10000);
  assert v_res -> 'items' = '[]'::jsonb, 'limit 50、offset 10000（上限邊界）可以';

  -- 搜尋：名稱片段、別名、地址（台／臺互通、去空白）、全形、短代碼；搜尋字前後空白不影響
  assert vltest.names(public.admin_list_venues(p_query => '  甲市場 ')) = array['清單測試甲市場'], '名稱片段';
  assert vltest.names(public.admin_list_venues(p_query => '阿甲')) = array['清單測試甲市場'], '別名';
  assert vltest.names(public.admin_list_venues(p_query => '台中市東區清單路')) = array['清單測試甲市場'], '地址（台／臺互通）';
  assert vltest.names(public.admin_list_venues(p_query => 'ＷＵ　ｍａｒｋｅｔ')) = array['清單測試戊商圈'], '全形英文與全形空白';
  -- 路名數字的兩種寫法都找得到（migration 20261225000003；與公開搜尋同一支 road_number_forms）
  assert vltest.names(public.admin_list_venues(p_query => '清單大道3段')) = array['清單測試丁廣場'], '地址寫 3 段、打 3 段';
  assert vltest.names(public.admin_list_venues(p_query => '清單大道三段')) = array['清單測試丁廣場'], '地址寫 3 段、打三段';
  assert (public.admin_list_venues(p_query => '清單大道二段') ->> 'total')::int = 0, '不同段不算';
  assert vltest.names(public.admin_list_venues(
           p_query => ' ' || pg_catalog.upper(vltest.row_of('public.venues', vltest.vid('清單測試丙市集')) ->> 'short_id') || ' '))
         = array['清單測試丙市集'], '短代碼（大小寫、前後空白不影響）';
  assert vltest.names(public.admin_list_venues(p_query => '%')) = array['清單測試丙市集'], '% 照字面比對（不是萬用字元）';
  assert (public.admin_list_venues(p_query => '_') ->> 'total')::int = 0, '_ 不是萬用字元（正規化後是空字串，不比對）';
  assert (public.admin_list_venues(p_query => '不存在的市場名稱') ->> 'total')::int = 0, '找不到 → 0';
  assert (public.admin_list_venues(p_query => pg_catalog.repeat('市', 50)) ->> 'total')::int = 0, '搜尋 50 字可以';
  assert public.admin_list_venues(p_query => '   ') ->> 'total' = public.admin_list_venues() ->> 'total', '空白搜尋＝不搜尋';

  -- 不搜尋：臺中所有非示意、未刪除、未合併的場地（草稿與已發佈）
  v_res := public.admin_list_venues(p_limit => 50);
  assert (v_res ->> 'total')::bigint = vltest.n(
           'public.venues v join public.districts d on d.code = v.district_code '
           'where d.county_code = ''66000'' and v.deleted_at is null and not v.is_demo and v.status <> ''merged'''),
    '總數與資料表一致：' || (v_res ->> 'total');
  assert vltest.names(v_res) @> (v_all || array['時段測試市場', '時段測試草稿']), '列出草稿與已發佈';
  assert not vltest.names(v_res) && array['清單測試示意', '清單測試已刪除', '清單測試已合併', '清單測試臺北', '時段測試已刪除'],
    '不列示意、已刪除、已合併、別的縣市';

  -- 縣市範圍
  assert vltest.names(public.admin_list_venues('63000', p_query => '清單測試')) = array['清單測試臺北'], '臺北市只列臺北的場地';

  -- 與管理首頁的「完整」一致：已發佈、合法性已查證、三項都 ok 的數量 = complete_fresh
  v_res := public.admin_list_venues(p_status => 'published', p_limit => 50);
  assert (v_res ->> 'total')::int <= 50, '已發佈的都在第一頁';
  assert (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(v_res -> 'items') e
          where e ->> 'legal_basis' <> 'unknown' and e ->> 'session' = 'ok' and e ->> 'fee' = 'ok' and e ->> 'recruitment' = 'ok')
         = (public.admin_dashboard_stats() ->> 'complete_fresh')::bigint, '與管理首頁的完整數一致';

  -- 參數錯誤
  perform vltest.expect_msg($q$select public.admin_list_venues('XXXXX')$q$, 'PT404', '找不到縣市代碼：XXXXX', '不存在的縣市');
  perform vltest.expect_msg($q$select public.admin_list_venues(null)$q$, 'PT404', '找不到縣市代碼：（空白）', '縣市 null');
  perform vltest.expect_msg($q$select public.admin_list_venues('66000020')$q$, 'PT404', '找不到縣市代碼%', '鄉鎮代碼不是縣市');
  perform vltest.expect_msg($q$select public.admin_list_venues(repeat('9', 100))$q$, 'PT404',
    '找不到縣市代碼：' || pg_catalog.repeat('9', 20), '很長的縣市代碼（訊息只帶前 20 字）');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_status => 'merged')$q$, 'PT400', '狀態篩選只能是%', '狀態 merged');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_status => '')$q$, 'PT400', '狀態篩選只能是%', '狀態空字串');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_needs => 'missing')$q$, 'PT400', '缺資料篩選只能是%',
    '缺資料篩選 missing');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_query => repeat('市', 51))$q$, 'PT400', '搜尋文字最多 50 字',
    '搜尋 51 字');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_limit => 0)$q$, 'PT400', '分頁參數超出範圍%', 'limit 0');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_limit => 51)$q$, 'PT400', '分頁參數超出範圍%', 'limit 51');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_limit => null)$q$, 'PT400', '分頁參數超出範圍%', 'limit null');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_offset => -1)$q$, 'PT400', '分頁參數超出範圍%', 'offset -1');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_offset => 10001)$q$, 'PT400', '分頁參數超出範圍%', 'offset 10001');
  perform vltest.expect_msg($q$select public.admin_list_venues(p_offset => null)$q$, 'PT400', '分頁參數超出範圍%', 'offset null');
end
$$;

-- 補上乙的時段後：乙的時段立即變 ok、順序不變（場地更新時間沒變）、「時段要補」只剩丙和丁
--   乙原有的時段一筆已結束、一筆已刪除，都不擋新增
do $$
declare
  v_res jsonb;
begin
  perform public.admin_add_session(vltest.vid('清單測試乙夜市'),
    '{"session_type":"night_market","recurrence":{"kind":"daily"},"opens_at":"17:00","closes_at":"23:00"}', 'phone');
  v_res := public.admin_list_venues(p_query => '清單測試');
  assert vltest.names(v_res) = array['清單測試甲市場', '清單測試乙夜市', '清單測試丙市集', '清單測試丁廣場', '清單測試戊商圈'],
    '順序不變：' || vltest.names(v_res)::text;
  assert v_res -> 'items' -> 1 ->> 'session' = 'ok', '乙的時段變成 ok：' || (v_res -> 'items' -> 1)::text;
  assert vltest.names(public.admin_list_venues(p_needs => 'session', p_query => '清單測試'))
         = array['清單測試丙市集', '清單測試丁廣場'], '時段要補只剩丙、丁';
end
$$;
reset role;

rollback;
