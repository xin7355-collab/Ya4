-- =====================================================================
-- 測試 83：App 內管理模式「仍正確」（20261203000006）
--   admin_confirm_fact(p_fact_type, p_fact_id, p_version, p_method, p_evidence_url)
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數：資料種類、id、版本號、確認方式、公告網址不合 → PT400，什麼都沒寫入（來源也沒有）
--     - 找不到：四種資料不存在、已刪除，或所屬場地已刪除、已合併 → PT404
--     - 已經結束的營業時段、攤位費方案 → PT409（訊息含有效到哪一天），版本號對也一樣
--     - 版本號不符（含同一筆連按兩次）→ PT409（訊息完整比對），什麼都沒寫入
--     - 成功：四種都可以；只有來源、可信度、確認時間（與版本、updated_at）改變，其他欄位一個都不動
--       （場地的行政區、搜尋欄、needs_review；攤位費的費用項目也不動）；可信度依確認方式
--       （官方確認的場地用電話確認會變成本站確認）；來源種類與標題；回傳欄位；稽核操作者是管理員；
--       只改指定的那一筆；尚未開始的時段可以確認；草稿場地可以確認；已截止的招商可以確認；
--       場地清單從「要更新」變成 ok、管理首頁的待更新數少 1
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列與計數，讓「什麼都沒寫入」的檢查不受讀取權限影響
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
-- 「內容」＝整列去掉確認相關的欄位（成功時只有這些可以變）
create function vltest.content_of(p_table text, p_id uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select vltest.row_of(p_table, p_id) - array['source_id', 'verification_level', 'verified_at', 'version', 'updated_at']
$$;
create function vltest.audit_actors(p_table text, p_row uuid) returns uuid[]
language sql security definer set search_path = '' as $$
  select pg_catalog.array_agg(distinct a.actor_id) from private.audit_log a
  where a.table_name = p_table and a.row_id = p_row and a.action = 'update'
$$;
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '確認測試來源'
$$;
create function vltest.source_count() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.source_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('kind', s.kind, 'title', s.title, 'publisher', s.publisher, 'url', s.url,
                                       'license', s.license)
  from public.data_sources s where s.id = p_id
$$;
create function vltest.fee_components(p_plan uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.id) from public.stall_fee_components c where c.plan_id = p_plan
$$;
-- 場地清單的三項狀態（missing／stale／ok）
create function vltest.list_state(p_name text, p_fact text) returns text
language sql security definer set search_path = '' as $$
  select x ->> p_fact
  from pg_catalog.jsonb_array_elements(public.admin_list_venues(p_query => p_name) -> 'items') as x
  where x ->> 'name' = p_name
$$;
-- 名稱 → 測試資料的 id（set_config 存在交易設定裡）
create function vltest.id(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.' || p_key)::uuid
$$;
create function vltest.ver(p_table text, p_id uuid) returns int
language sql stable security definer set search_path = '' as $$
  select (vltest.row_of(p_table, p_id) ->> 'version')::int
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒寫入（來源數不變、那一筆也沒變）
create function vltest.expect_confirm_error(p_type text, p_id uuid, p_version int, p_method text, p_url text,
                                            p_state text, p_msg_like text, p_label text, p_table text default null)
returns void language plpgsql as $$
declare
  v_before bigint := vltest.source_count();
  v_row jsonb := case when p_table is null or p_id is null then null else vltest.row_of(p_table, p_id) end;
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_confirm_fact(p_type, p_id, p_version, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.source_count() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻建了來源（%→%）', p_label, v_before, vltest.source_count();
    end if;
    if p_table is not null and p_id is not null and vltest.row_of(p_table, p_id) is distinct from v_row then
      raise exception 'TEST FAIL [%]: 失敗了那一筆卻被改了', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（臺中市；確認時間都在 100 天前：場地清單是「要更新」、新鮮度不是 fresh）
--   市場的 needs_review 設成 true：確認「仍正確」不能順手清掉「位置要確認」
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '確認測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, source_id, verification_level,
                           verified_at, needs_review, deleted_at, deleted_reason)
values
  ('確認測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', vltest.src(),
   'official_confirmed', now() - interval '400 days', true, null, null),
  ('確認測試草稿', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', vltest.src(),
   'unverified', null, false, null, null),
  ('確認測試已刪除', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', vltest.src(),
   'unverified', null, false, now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, source_id,
                           verification_level, verified_at)
select '確認測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', vltest.src(),
       'staff_verified', now() - interval '400 days'
from public.venues v where v.name = '確認測試市場';

-- 營業時段：現行、尚未開始、已結束（昨天是最後一天）、已刪除、場地已刪除、場地已合併
insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during, source_id, verification_level,
                                   verified_at, note, deleted_at, deleted_reason)
values
  (vltest.vid('確認測試市場'), 'night_market', '{"kind":"weekly","byday":[6,7]}',
   daterange(public.taipei_today() - 300, null), vltest.src(), 'community_reported', now() - interval '100 days',
   '週末夜市', null, null),
  (vltest.vid('確認測試市場'), 'morning_market', '{"kind":"daily"}',
   daterange(public.taipei_today() + 10, null), vltest.src(), 'unverified', now() - interval '100 days', null, null, null),
  (vltest.vid('確認測試市場'), 'evening_market', '{"kind":"daily"}',
   daterange(public.taipei_today() - 300, public.taipei_today()), vltest.src(), 'unverified', now() - interval '100 days',
   null, null, null),
  (vltest.vid('確認測試市場'), 'daytime_market', '{"kind":"daily"}',
   daterange(null, null), vltest.src(), 'unverified', now() - interval '100 days', null, now(), '測試');
insert into public.venue_sessions (venue_id, session_type, recurrence, source_id)
values (vltest.vid('確認測試已刪除'), 'night_market', '{"kind":"daily"}', vltest.src()),
       (vltest.vid('確認測試已合併'), 'night_market', '{"kind":"daily"}', vltest.src());
select set_config('vltest.s_current', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('確認測試市場') and s.session_type = 'night_market'), true);
select set_config('vltest.s_future', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('確認測試市場') and s.session_type = 'morning_market'), true);
select set_config('vltest.s_ended', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('確認測試市場') and s.session_type = 'evening_market'), true);
select set_config('vltest.s_deleted', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('確認測試市場') and s.session_type = 'daytime_market'), true);
select set_config('vltest.s_of_deleted_venue', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('確認測試已刪除')), true);
select set_config('vltest.s_of_merged_venue', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('確認測試已合併')), true);

-- 攤位費方案：現行（兩個費用項目）、已結束（上週最後一天）
insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, valid_during, source_id, verification_level,
                                    verified_at, power_available, restrictions)
values
  (vltest.vid('確認測試市場'), '固定攤', 'any', daterange(public.taipei_today() - 300, null), vltest.src(),
   'unverified', now() - interval '100 days', true, '不可用明火'),
  (vltest.vid('確認測試市場'), '舊夜間攤', 'any',
   daterange(public.taipei_today() - 300, public.taipei_today() - 6), vltest.src(), 'unverified',
   now() - interval '100 days', null, null);
select set_config('vltest.f_current', (select f.id::text from public.stall_fee_plans f
  where f.venue_id = vltest.vid('確認測試市場') and f.plan_label = '固定攤'), true);
select set_config('vltest.f_ended', (select f.id::text from public.stall_fee_plans f
  where f.venue_id = vltest.vid('確認測試市場') and f.plan_label = '舊夜間攤'), true);
insert into public.stall_fee_components (plan_id, component, amount_min, unit)
values (vltest.id('f_current'), 'rent', 3000, 'per_month'), (vltest.id('f_current'), 'cleaning', 200, 'per_month');

-- 招商：已截止（仍要能確認）、已刪除
insert into public.recruitments (venue_id, status, source_id, verification_level, verified_at, deleted_at, deleted_reason)
values (vltest.vid('確認測試市場'), 'closed', vltest.src(), 'unverified', now() - interval '100 days', null, null),
       (vltest.vid('確認測試市場'), 'open', vltest.src(), 'unverified', now() - interval '100 days', now(), '測試');
select set_config('vltest.r_closed', (select r.id::text from public.recruitments r
  where r.venue_id = vltest.vid('確認測試市場') and r.deleted_at is null), true);
select set_config('vltest.r_deleted', (select r.id::text from public.recruitments r
  where r.venue_id = vltest.vid('確認測試市場') and r.deleted_at is not null), true);

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_confirm_fact(text,uuid,integer,text,text)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_confirm_fact 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), 'admin_confirm_fact 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 admin_confirm_fact';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_confirm_fact(%L, %L, 1, %L)',
    'venue_session', vltest.id('s_current'), 'phone'), '42501', 'anon 仍正確');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_confirm_error('venue_session', vltest.id('s_current'), 1, 'phone', null, 'PT403', '%管理員%',
    '一般帳號', 'public.venue_sessions');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_confirm_error('venue_session', vltest.id('s_current'), 1, 'phone', null, 'PT403', '%管理員%',
    '審核員', 'public.venue_sessions');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_confirm_error('venue_session', vltest.id('s_current'), 1, 'phone', null, 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員', 'public.venue_sessions');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤（管理員 aal2）：一律 PT400，什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  s uuid := vltest.id('s_current');
  t constant text := 'public.venue_sessions';
begin
  perform vltest.expect_confirm_error(null, s, 1, 'phone', null, 'PT400', '資料種類只能是%', '沒有資料種類', t);
  perform vltest.expect_confirm_error('', s, 1, 'phone', null, 'PT400', '資料種類只能是%', '空字串資料種類', t);
  perform vltest.expect_confirm_error('venue', s, 1, 'phone', null, 'PT400', '資料種類只能是%', '不認得的資料種類', t);
  perform vltest.expect_confirm_error('VENUE_SESSION', s, 1, 'phone', null, 'PT400', '資料種類只能是%', '大寫的資料種類', t);
  perform vltest.expect_confirm_error('venue_sessions', s, 1, 'phone', null, 'PT400', '資料種類只能是%', '用表名當資料種類', t);
  perform vltest.expect_confirm_error('venue_session', null, 1, 'phone', null, 'PT400', '缺少資料 id', '沒有 id');
  perform vltest.expect_confirm_error('venue_session', s, null, 'phone', null, 'PT400', '缺少版本號%', '沒有版本號', t);
  perform vltest.expect_confirm_error('venue_session', s, 0, 'phone', null, 'PT400', '缺少版本號%', '版本號 0', t);
  perform vltest.expect_confirm_error('venue_session', s, -1, 'phone', null, 'PT400', '缺少版本號%', '版本號負數', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, null, null, 'PT400', '確認方式只能是%', '沒有確認方式', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'email', null, 'PT400', '確認方式只能是%', '不認得的確認方式', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'PHONE', null, 'PT400', '確認方式只能是%', '大寫的確認方式', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'official_notice', null, 'PT400', '%要附上公告網址%',
    '官方公告沒附網址', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'official_notice', '  ', 'PT400', '%要附上公告網址%',
    '官方公告網址只有空白', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'official_notice', 'http://www.taichung.gov.tw/a', 'PT400',
    '%https://%', 'http 公告網址', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'official_notice', 'https://www.taichung.gov.tw/a b', 'PT400',
    '%https://%', '公告網址有空白', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'official_notice', 'https://user:pw@evil.example/a', 'PT400',
    '%https://%', '公告網址帶帳號密碼', t);
  perform vltest.expect_confirm_error('venue_session', s, 1, 'official_notice',
    'https://www.taichung.gov.tw/' || pg_catalog.repeat('a', 2030), 'PT400', '%2048%', '公告網址太長', t);
  -- 參數錯誤先於「找不到」：不存在的 id 配上錯的確認方式，回報的是確認方式
  perform vltest.expect_confirm_error('stall_fee', gen_random_uuid(), 1, 'email', null, 'PT400', '確認方式只能是%',
    '參數錯誤先回報');
  perform vltest.expect_confirm_error('venue_session', gen_random_uuid(), 1, 'PHONE', null, 'PT400', '確認方式只能是%',
    '大寫的確認方式也在找資料之前回報');
end
$$;

-- ---------------------------------------------------------------------
-- 找不到：PT404（不存在、已刪除、所屬場地已刪除或合併）
-- ---------------------------------------------------------------------
do $$
begin
  perform vltest.expect_confirm_error('venue_core', gen_random_uuid(), 1, 'phone', null, 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_confirm_error('venue_session', gen_random_uuid(), 1, 'phone', null, 'PT404',
    '找不到這個營業時段（可能已經刪除）', '時段不存在');
  perform vltest.expect_confirm_error('stall_fee', gen_random_uuid(), 1, 'phone', null, 'PT404',
    '找不到這個攤位費方案（可能已經刪除）', '方案不存在');
  perform vltest.expect_confirm_error('recruitment', gen_random_uuid(), 1, 'phone', null, 'PT404',
    '找不到這個招商資訊（可能已經刪除）', '招商不存在');
  -- id 存在但種類給錯：時段的 id 當成方案
  perform vltest.expect_confirm_error('stall_fee', vltest.id('s_current'), 1, 'phone', null, 'PT404',
    '找不到這個攤位費方案%', '種類與 id 不符', 'public.venue_sessions');
  perform vltest.expect_confirm_error('venue_core', vltest.vid('確認測試已刪除'), 1, 'phone', null, 'PT404',
    '找不到這個場地%', '場地已刪除', 'public.venues');
  perform vltest.expect_confirm_error('venue_core', vltest.vid('確認測試已合併'), 1, 'phone', null, 'PT404',
    '找不到這個場地%', '場地已合併', 'public.venues');
  perform vltest.expect_confirm_error('venue_session', vltest.id('s_deleted'), 1, 'phone', null, 'PT404',
    '找不到這個營業時段%', '時段已刪除', 'public.venue_sessions');
  perform vltest.expect_confirm_error('venue_session', vltest.id('s_of_deleted_venue'), 1, 'phone', null, 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '時段的場地已刪除', 'public.venue_sessions');
  perform vltest.expect_confirm_error('venue_session', vltest.id('s_of_merged_venue'), 1, 'phone', null, 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '時段的場地已合併', 'public.venue_sessions');
  perform vltest.expect_confirm_error('recruitment', vltest.id('r_deleted'), 1, 'phone', null, 'PT404',
    '找不到這個招商資訊%', '招商已刪除', 'public.recruitments');
end
$$;

-- ---------------------------------------------------------------------
-- 已經結束、版本號不符：PT409，什麼都沒寫入
-- ---------------------------------------------------------------------
do $$
declare
  v_ended uuid := vltest.id('s_ended');
  v_cur uuid := vltest.id('s_current');
begin
  perform vltest.expect_confirm_error('venue_session', v_ended, vltest.ver('public.venue_sessions', v_ended), 'phone', null,
    'PT409', '這個營業時段已經結束（有效到 ' || pg_catalog.to_char(public.taipei_today() - 1, 'YYYY-MM-DD') || '），不用確認',
    '已結束的時段（版本號正確也一樣）', 'public.venue_sessions');
  perform vltest.expect_confirm_error('stall_fee', vltest.id('f_ended'), vltest.ver('public.stall_fee_plans', vltest.id('f_ended')),
    'onsite', null, 'PT409',
    '這個攤位費方案已經結束（有效到 ' || pg_catalog.to_char(public.taipei_today() - 7, 'YYYY-MM-DD') || '），不用確認',
    '已結束的攤位費方案', 'public.stall_fee_plans');
  perform vltest.expect_confirm_error('venue_session', v_cur, vltest.ver('public.venue_sessions', v_cur) + 1, 'phone', null,
    'PT409', '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再確認',
    '版本號比較新（不可能，但也不能過）', 'public.venue_sessions');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：營業時段（電話）
-- ---------------------------------------------------------------------
do $$
declare
  s uuid := vltest.id('s_current');
  v_content jsonb := vltest.content_of('public.venue_sessions', s);
  v_future_before jsonb := vltest.row_of('public.venue_sessions', vltest.id('s_future'));
  v_ver int := vltest.ver('public.venue_sessions', s);
  v_src_before bigint := vltest.source_count();
  v_dash0 jsonb := public.admin_dashboard_stats();
  v_dash jsonb;
  r jsonb;
  v_row jsonb;
begin
  assert vltest.list_state('確認測試市場', 'session') = 'stale', '確認前：場地清單的時段是「要更新」';
  r := public.admin_confirm_fact('venue_session', s, v_ver, 'phone', null);
  v_row := vltest.row_of('public.venue_sessions', s);

  assert (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(r) as k)
         = array['fact_type', 'id', 'source_id', 'venue_id', 'verification_level', 'verified_at', 'version'],
         '回傳欄位固定：' || r::text;
  assert r ->> 'fact_type' = 'venue_session' and (r ->> 'id')::uuid = s, '回傳種類與 id';
  assert (r ->> 'venue_id')::uuid = vltest.vid('確認測試市場'), '回傳場地 id';
  assert (r ->> 'version')::int = v_ver + 1 and (v_row ->> 'version')::int = v_ver + 1, '版本 +1（確認時間與來源有變）';
  assert r ->> 'verification_level' = 'staff_verified' and v_row ->> 'verification_level' = 'staff_verified',
         '電話確認 → 本站確認（使用者回報的資料經管理員確認後升級）';
  assert (r ->> 'verified_at')::timestamptz = now() and (v_row ->> 'verified_at')::timestamptz = now(), '確認時間＝現在';
  assert (r ->> 'source_id')::uuid = (v_row ->> 'source_id')::uuid and (v_row ->> 'source_id')::uuid <> vltest.src(),
         '來源換成這次的確認';
  assert vltest.source_of((r ->> 'source_id')::uuid) = '{"kind":"phone_call","title":"攤販人生","publisher":"攤販人生","url":null,"license":"fact_only"}'::jsonb,
         '電話確認的來源：' || vltest.source_of((r ->> 'source_id')::uuid)::text;
  assert vltest.source_count() = v_src_before + 1, '只建一個來源';
  assert vltest.content_of('public.venue_sessions', s) = v_content, '內容一個欄位都沒動（類型、營業日、時間、備註、有效期間）';
  assert vltest.row_of('public.venue_sessions', vltest.id('s_future')) = v_future_before, '同場地的其他時段沒被動到';
  assert vltest.audit_actors('venue_sessions', s) = array[vltest.admin_id()], '稽核的操作者是管理員';
  assert vltest.list_state('確認測試市場', 'session') = 'ok', '確認後：場地清單的時段變成 ok';
  v_dash := public.admin_dashboard_stats();
  assert (v_dash -> 'to_update' ->> 'venue_session')::int = (v_dash0 -> 'to_update' ->> 'venue_session')::int - 1,
         '管理首頁的待更新時段少 1：' || (v_dash0 -> 'to_update')::text || ' → ' || (v_dash -> 'to_update')::text;

  -- 同一筆連按兩次：第二次的版本號已經舊了
  perform vltest.expect_confirm_error('venue_session', s, v_ver, 'phone', null, 'PT409', '%剛剛按過的話，就是已經確認好了%',
    '連按兩次', 'public.venue_sessions');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：尚未開始的時段（現場）、攤位費（官方公告）、場地基本資料（電話）、草稿場地、已截止的招商
-- ---------------------------------------------------------------------
do $$
declare
  s uuid := vltest.id('s_future');
  f uuid := vltest.id('f_current');
  v uuid := vltest.vid('確認測試市場');
  d uuid := vltest.vid('確認測試草稿');
  rc uuid := vltest.id('r_closed');
  v_content jsonb;
  v_comp jsonb;
  r jsonb;
begin
  -- 尚未開始的時段
  v_content := vltest.content_of('public.venue_sessions', s);
  r := public.admin_confirm_fact('venue_session', s, vltest.ver('public.venue_sessions', s), 'onsite', null);
  assert r ->> 'verification_level' = 'staff_verified', '現場確認 → 本站確認';
  assert vltest.source_of((r ->> 'source_id')::uuid) ->> 'kind' = 'field_visit', '現場確認的來源種類';
  assert vltest.content_of('public.venue_sessions', s) = v_content, '尚未開始的時段：內容不動';

  -- 攤位費方案（官方公告，網址前後有空白）
  v_content := vltest.content_of('public.stall_fee_plans', f);
  v_comp := vltest.fee_components(f);
  assert vltest.list_state('確認測試市場', 'fee') = 'stale', '確認前：場地清單的攤費是「要更新」';
  r := public.admin_confirm_fact('stall_fee', f, vltest.ver('public.stall_fee_plans', f), 'official_notice',
                                 '  https://www.taichung.gov.tw/notice?id=7  ');
  assert r ->> 'fact_type' = 'stall_fee' and r ->> 'verification_level' = 'official_confirmed', '官方公告 → 官方確認';
  assert vltest.source_of((r ->> 'source_id')::uuid)
         = '{"kind":"organizer_notice","title":"www.taichung.gov.tw","publisher":null,"url":"https://www.taichung.gov.tw/notice?id=7","license":"fact_only"}'::jsonb,
         '官方公告的來源（網址去空白、標題是主機名稱）：' || vltest.source_of((r ->> 'source_id')::uuid)::text;
  assert vltest.content_of('public.stall_fee_plans', f) = v_content, '攤位費方案內容不動（名稱、期間、有電、限制）';
  assert vltest.fee_components(f) = v_comp and pg_catalog.jsonb_array_length(v_comp) = 2, '費用項目一個都沒動';
  assert vltest.list_state('確認測試市場', 'fee') = 'ok', '確認後：場地清單的攤費變成 ok';

  -- 場地基本資料：原本是官方確認，這次用電話確認 → 本站確認（可信度描述最近一次怎麼確認的）
  v_content := vltest.content_of('public.venues', v);
  r := public.admin_confirm_fact('venue_core', v, vltest.ver('public.venues', v), 'phone', null);
  assert r ->> 'fact_type' = 'venue_core' and (r ->> 'venue_id')::uuid = v and (r ->> 'id')::uuid = v, '場地：回傳 id 與場地 id 相同';
  assert r ->> 'verification_level' = 'staff_verified', '官方確認的場地改用電話確認 → 本站確認（來源與可信度一致）';
  assert vltest.content_of('public.venues', v) = v_content,
         '場地內容不動（名稱、位置、行政區、搜尋欄、needs_review、狀態、合法性）';
  assert (vltest.row_of('public.venues', v) ->> 'needs_review')::boolean, '「位置要確認」仍在（確認的是內容，不是位置）';
  assert vltest.audit_actors('venues', v) = array[vltest.admin_id()], '場地的稽核操作者是管理員';
  assert (select c.verification_level::text from public.v_venue_cards c where c.id = v) = 'staff_verified'
         and (select c.freshness from public.v_venue_cards c where c.id = v) = 'fresh',
         '場地卡片的可信度與新鮮度跟著變';

  -- 草稿場地（從來沒確認過）也可以確認
  v_content := vltest.content_of('public.venues', d);
  r := public.admin_confirm_fact('venue_core', d, vltest.ver('public.venues', d), 'onsite', null);
  assert (vltest.row_of('public.venues', d) ->> 'verified_at')::timestamptz = now(), '草稿場地確認時間＝現在';
  assert vltest.content_of('public.venues', d) = v_content, '草稿場地內容不動（仍是草稿、合法性仍未查證）';

  -- 已截止的招商：狀態不變，只更新確認
  v_content := vltest.content_of('public.recruitments', rc);
  assert vltest.list_state('確認測試市場', 'recruitment') = 'stale', '確認前：場地清單的招商是「要更新」';
  r := public.admin_confirm_fact('recruitment', rc, vltest.ver('public.recruitments', rc), 'phone', null);
  assert r ->> 'fact_type' = 'recruitment' and r ->> 'verification_level' = 'staff_verified', '招商確認';
  assert vltest.content_of('public.recruitments', rc) = v_content, '招商內容不動（仍是已截止）';
  assert vltest.list_state('確認測試市場', 'recruitment') = 'ok', '確認後：場地清單的招商變成 ok';
end
$$;
reset role;

rollback;
\o
\echo '83_admin_confirm_fact: OK'
