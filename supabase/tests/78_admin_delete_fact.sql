-- =====================================================================
-- 測試 78：App 內「刪除（建錯了）」——營業時段、攤位費方案、招商（20261204000008）admin_delete_fact
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403（在所有參數檢查之前），什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入：場地（venue_core）指到「下架」、不認得的種類、種類是 null、缺 id、
--       缺版本號（null、0）、缺原因（null、空字串、只有空白／全形空白／tab／換行）、原因 201 字（含 emoji 也用
--       Unicode 字元算）；檢查的先後順序
--     - PT404：三種資料不存在、已刪除、種類和 id 對不上、所屬場地已刪除或已合併（找不到在版本號之前）；
--       PT409：版本號不符（訊息完整比對）
--     - 成功：三種都可以；只有 deleted_at、deleted_reason（與版本號、updated_at）改變，內容、來源、可信度、確認時間
--       都不動；沒有新來源；原因去頭尾空白（中間換行保留）、剛好 200 字可以；回傳欄位；稽核記到管理員、只記改了的
--       欄位；只刪指定的那一筆；連按兩次 → PT404；攤位費的費用項目留著（稽核對照）；已結束、還沒開始的時段可以刪；
--       草稿與暫停營業場地的資料可以刪；場地清單的攤費、招商在刪掉最後一筆之後變成「缺」
--     - 「從某天起改」建的新時段刪掉之後，前一段不會延長（期間、版本都不變）
--     - 刪掉之後：結束時段、更正攤位費、確認仍正確、更新招商都找不到（PT404）
--     - 公開端：anon 讀不到刪掉的時段、方案、費用項目、招商（沒刪的照樣讀得到）；刪除原因 anon 與一般帳號都讀不到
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
-- 同一張表、這一筆以外的每一列（只刪指定的那一筆）
create function vltest.others(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.id) from %s t where t.id <> $1',
    p_table) into v using p_id;
  return v;
end
$$;
-- 「內容」＝整列去掉刪除相關的欄位（成功時只有這些可以變）
create function vltest.content_of(p_table text, p_id uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select vltest.row_of(p_table, p_id) - array['deleted_at', 'deleted_reason', 'version', 'updated_at']
$$;
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '刪除測試來源'
$$;
create function vltest.n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.n_components(p_plan uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.stall_fee_components c where c.plan_id = p_plan
$$;
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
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
  select pg_catalog.current_setting('vltest.del_' || p_key)::uuid
$$;
create function vltest.ver(p_table text, p_id uuid) returns int
language sql stable security definer set search_path = '' as $$
  select (vltest.row_of(p_table, p_id) ->> 'version')::int
$$;
-- 三種資料、費用項目、場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.del_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'sessions', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) order by s.id) from public.venue_sessions s),
    'fees', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) order by f.id) from public.stall_fee_plans f),
    'components', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.id) from public.stall_fee_components c),
    'recruitments', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) order by r.id) from public.recruitments r),
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_delete_error(p_type text, p_id uuid, p_version int, p_reason text,
                                           p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.del_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_delete_fact(p_type, p_id, p_version, p_reason);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.del_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（臺中市東區；確認時間都在 100 天前：場地清單是「要更新」）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '刪除測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, source_id, verification_level,
                           verified_at, deleted_at, deleted_reason)
values
  ('刪除測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', vltest.src(),
   'official_confirmed', now() - interval '100 days', null, null),
  ('刪除測試草稿', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', vltest.src(),
   'unverified', null, null, null),
  ('刪除測試暫停', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'temporarily_closed', 'public_market', vltest.src(),
   'staff_verified', now() - interval '100 days', null, null),
  ('刪除測試已刪除', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', vltest.src(),
   'unverified', null, now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, source_id,
                           verification_level, verified_at)
select '刪除測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', vltest.src(),
       'staff_verified', now() - interval '100 days'
from public.venues v where v.name = '刪除測試市場';

-- 營業時段：市場有現行、還沒開始、已結束（昨天是最後一天）、已刪除、之後要「從某天起改」的；
--           草稿、暫停營業、已刪除場地、已合併場地各一個
insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during, source_id, verification_level,
                                   verified_at, note, deleted_at, deleted_reason)
values
  (vltest.vid('刪除測試市場'), 'night_market', '{"kind":"weekly","byday":[6,7]}',
   daterange(public.taipei_today() - 300, null), vltest.src(), 'community_reported', now() - interval '100 days',
   '週末夜市', null, null),
  (vltest.vid('刪除測試市場'), 'morning_market', '{"kind":"daily"}',
   daterange(public.taipei_today() + 10, null), vltest.src(), 'unverified', now() - interval '100 days', null, null, null),
  (vltest.vid('刪除測試市場'), 'evening_market', '{"kind":"daily"}',
   daterange(public.taipei_today() - 300, public.taipei_today()), vltest.src(), 'unverified', now() - interval '100 days',
   null, null, null),
  (vltest.vid('刪除測試市場'), 'daytime_market', '{"kind":"daily"}',
   daterange(null, null), vltest.src(), 'unverified', now() - interval '100 days', null, now(), '測試'),
  (vltest.vid('刪除測試市場'), 'night_market', '{"kind":"weekly","byday":[3]}',
   daterange(public.taipei_today() - 100, null), vltest.src(), 'staff_verified', now() - interval '100 days',
   '週三夜市', null, null);
insert into public.venue_sessions (venue_id, session_type, recurrence, source_id)
values (vltest.vid('刪除測試草稿'), 'night_market', '{"kind":"daily"}', vltest.src()),
       (vltest.vid('刪除測試暫停'), 'night_market', '{"kind":"daily"}', vltest.src()),
       (vltest.vid('刪除測試已刪除'), 'night_market', '{"kind":"daily"}', vltest.src()),
       (vltest.vid('刪除測試已合併'), 'night_market', '{"kind":"daily"}', vltest.src());
select set_config('vltest.del_s_current', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試市場') and s.note = '週末夜市'), true);
select set_config('vltest.del_s_future', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試市場') and s.session_type = 'morning_market'), true);
select set_config('vltest.del_s_ended', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試市場') and s.session_type = 'evening_market'), true);
select set_config('vltest.del_s_deleted', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試市場') and s.session_type = 'daytime_market'), true);
select set_config('vltest.del_s_chain', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試市場') and s.note = '週三夜市'), true);
select set_config('vltest.del_s_draft', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試草稿')), true);
select set_config('vltest.del_s_paused', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試暫停')), true);
select set_config('vltest.del_s_of_deleted_venue', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試已刪除')), true);
select set_config('vltest.del_s_of_merged_venue', (select s.id::text from public.venue_sessions s
  where s.venue_id = vltest.vid('刪除測試已合併')), true);

-- 攤位費方案：現行（兩個費用項目）、已結束（上週最後一天）、已刪除
insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, valid_during, source_id, verification_level,
                                    verified_at, deleted_at, deleted_reason)
values
  (vltest.vid('刪除測試市場'), '固定攤', 'any', daterange(public.taipei_today() - 300, null), vltest.src(),
   'staff_verified', now() - interval '100 days', null, null),
  (vltest.vid('刪除測試市場'), '舊夜間攤', 'any',
   daterange(public.taipei_today() - 300, public.taipei_today() - 6), vltest.src(), 'unverified',
   now() - interval '100 days', null, null),
  (vltest.vid('刪除測試市場'), '刪掉的攤', 'any', daterange(public.taipei_today() - 300, null), vltest.src(),
   'unverified', now() - interval '100 days', now(), '測試');
select set_config('vltest.del_f_current', (select f.id::text from public.stall_fee_plans f
  where f.venue_id = vltest.vid('刪除測試市場') and f.plan_label = '固定攤'), true);
select set_config('vltest.del_f_ended', (select f.id::text from public.stall_fee_plans f
  where f.venue_id = vltest.vid('刪除測試市場') and f.plan_label = '舊夜間攤'), true);
select set_config('vltest.del_f_deleted', (select f.id::text from public.stall_fee_plans f
  where f.venue_id = vltest.vid('刪除測試市場') and f.plan_label = '刪掉的攤'), true);
insert into public.stall_fee_components (plan_id, component, amount_min, unit)
values (vltest.id('f_current'), 'rent', 3000, 'per_month'), (vltest.id('f_current'), 'cleaning', 200, 'per_month');

-- 招商：市場只有一筆（已截止）＋一筆已刪除；暫停營業場地一筆
insert into public.recruitments (venue_id, status, source_id, verification_level, verified_at, contact_note,
                                 deleted_at, deleted_reason)
values (vltest.vid('刪除測試市場'), 'closed', vltest.src(), 'unverified', now() - interval '100 days', '自治會',
        null, null),
       (vltest.vid('刪除測試市場'), 'open', vltest.src(), 'unverified', now() - interval '100 days', null, now(), '測試'),
       (vltest.vid('刪除測試暫停'), 'not_announced', vltest.src(), 'unverified', null, null, null, null);
select set_config('vltest.del_r_only', (select r.id::text from public.recruitments r
  where r.venue_id = vltest.vid('刪除測試市場') and r.deleted_at is null), true);
select set_config('vltest.del_r_deleted', (select r.id::text from public.recruitments r
  where r.venue_id = vltest.vid('刪除測試市場') and r.deleted_at is not null), true);
select set_config('vltest.del_r_paused', (select r.id::text from public.recruitments r
  where r.venue_id = vltest.vid('刪除測試暫停')), true);

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_delete_fact(text,uuid,integer,text)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_delete_fact 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), 'admin_delete_fact 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 admin_delete_fact';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_delete_fact(%L, %L, 1, %L)',
    'recruitment', vltest.id('r_only'), '建錯了'), '42501', 'anon 刪除資料');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_delete_error('venue_session', vltest.id('s_current'), 1, '建錯了', 'PT403', '%管理員%', '一般帳號');
  perform vltest.expect_delete_error('venue_core', null, null, null, 'PT403', '%管理員%',
    '一般帳號（權限在所有參數檢查之前）');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_delete_error('recruitment', vltest.id('r_only'), 1, '建錯了', 'PT403', '%管理員%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_delete_error('stall_fee', vltest.id('f_current'), 1, '建錯了', 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤、找不到、衝突（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  s constant uuid := vltest.id('s_current');
  x constant uuid := pg_catalog.gen_random_uuid();
  v_blank text;
begin
  -- 資料種類
  perform vltest.expect_delete_error('venue_core', vltest.vid('刪除測試市場'), 1, '建錯了', 'PT400',
    '場地請用場地管理頁的「下架」→「刪除（建錯了）」', '場地不在這裡刪');
  perform vltest.expect_delete_error('venue', s, 1, '建錯了', 'PT400',
    '資料種類只能是營業時段（venue_session）、攤位費（stall_fee）或招商（recruitment）', '不認得的種類');
  perform vltest.expect_delete_error(null, s, 1, '建錯了', 'PT400', '資料種類只能是%', '種類是 null');
  -- id、版本號
  perform vltest.expect_delete_error('venue_session', null, 1, '建錯了', 'PT400', '缺少資料 id', '缺 id');
  perform vltest.expect_delete_error('venue_session', s, null, '建錯了', 'PT400', '缺少版本號（請重新整理後再刪除）',
    '缺版本號');
  perform vltest.expect_delete_error('venue_session', s, 0, '建錯了', 'PT400', '缺少版本號%', '版本號 0');
  -- 原因：沒寫、只有空白（半形、全形、tab、換行）、超過 200 字（emoji 也算 1 個字）
  perform vltest.expect_delete_error('venue_session', s, 1, null, 'PT400', '請寫刪除原因（例：建到別的場地、重複建立）',
    '原因是 null');
  foreach v_blank in array array['', '   ', E'　\t\n', E'\r\n　'] loop
    perform vltest.expect_delete_error('venue_session', s, 1, v_blank, 'PT400', '請寫刪除原因%',
      '原因只有空白：' || pg_catalog.to_jsonb(v_blank)::text);
  end loop;
  perform vltest.expect_delete_error('venue_session', s, 1, pg_catalog.repeat('因', 201), 'PT400', '刪除原因最多 200 字',
    '原因 201 字');
  perform vltest.expect_delete_error('venue_session', s, 1, pg_catalog.repeat('🙂', 201), 'PT400', '刪除原因最多 200 字',
    '原因 201 個 emoji（用 Unicode 字元算）');

  -- 先後順序：權限 → 場地種類 → 種類 → id → 版本號 → 原因 → 找資料 → 找場地 → 版本號
  perform vltest.expect_delete_error('venue_core', null, null, null, 'PT400', '場地請用%', '順序：場地種類最先');
  perform vltest.expect_delete_error('nope', null, null, null, 'PT400', '資料種類只能是%', '順序：種類在 id 之前');
  perform vltest.expect_delete_error('stall_fee', null, null, null, 'PT400', '缺少資料 id', '順序：id 在版本號之前');
  perform vltest.expect_delete_error('stall_fee', x, null, null, 'PT400', '缺少版本號%', '順序：版本號在原因之前');
  perform vltest.expect_delete_error('stall_fee', x, 1, pg_catalog.repeat('因', 201), 'PT400', '刪除原因最多 200 字',
    '順序：原因在找資料之前');

  -- 找不到：不存在、已刪除、種類和 id 對不上
  perform vltest.expect_delete_error('venue_session', x, 1, '建錯了', 'PT404',
    '找不到這個營業時段（可能已經刪除，或剛剛更正過了）', '時段不存在');
  perform vltest.expect_delete_error('stall_fee', x, 1, '建錯了', 'PT404',
    '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）', '方案不存在');
  perform vltest.expect_delete_error('recruitment', x, 1, '建錯了', 'PT404', '找不到這個招商資訊（可能已經刪除）',
    '招商不存在');
  perform vltest.expect_delete_error('venue_session', vltest.id('s_deleted'), 99, '建錯了', 'PT404', '找不到這個營業時段%',
    '時段已刪除（順序：找不到在版本號之前）');
  perform vltest.expect_delete_error('stall_fee', vltest.id('f_deleted'), 1, '建錯了', 'PT404', '找不到這個攤位費方案%',
    '方案已刪除');
  perform vltest.expect_delete_error('recruitment', vltest.id('r_deleted'), 1, '建錯了', 'PT404', '找不到這個招商資訊%',
    '招商已刪除');
  perform vltest.expect_delete_error('stall_fee', s, 1, '建錯了', 'PT404', '找不到這個攤位費方案%',
    '時段的 id 當成攤位費');
  perform vltest.expect_delete_error('recruitment', vltest.id('f_current'), 1, '建錯了', 'PT404', '找不到這個招商資訊%',
    '方案的 id 當成招商');
  -- 場地已刪除、已合併（場地在版本號之前）
  perform vltest.expect_delete_error('venue_session', vltest.id('s_of_deleted_venue'), 99, '建錯了', 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '場地已刪除（順序：場地在版本號之前）');
  perform vltest.expect_delete_error('venue_session', vltest.id('s_of_merged_venue'), 1, '建錯了', 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '場地已合併');

  -- 版本號不符
  perform vltest.expect_delete_error('venue_session', s, 2, '建錯了', 'PT409',
    '這個營業時段在你打開之後被改過了；請重新整理，看過最新內容再決定要不要刪除', '版本號不符（時段）');
  perform vltest.expect_delete_error('stall_fee', vltest.id('f_current'), 2, '建錯了', 'PT409',
    '這個攤位費方案在你打開之後被改過了%', '版本號不符（方案）');
  perform vltest.expect_delete_error('recruitment', vltest.id('r_only'), 2, '建錯了', 'PT409',
    '這個招商資訊在你打開之後被改過了%', '版本號不符（招商）');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：營業時段（現行）——只有刪除時間與原因改變
-- ---------------------------------------------------------------------
do $$
declare
  s constant uuid := vltest.id('s_current');
  v_content jsonb := vltest.content_of('public.venue_sessions', s);
  v_others jsonb := vltest.others('public.venue_sessions', s);
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  v_res := public.admin_delete_fact('venue_session', s, 1, E'  建到別的場地\n（應該是北區那個）　');
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_res) as k;
  assert v_keys = array['deleted_at', 'deleted_reason', 'fact_type', 'id', 'venue_id', 'version'],
    '回傳欄位：' || v_keys::text;
  assert v_res ->> 'fact_type' = 'venue_session' and v_res ->> 'id' = s::text
     and v_res ->> 'venue_id' = vltest.vid('刪除測試市場')::text, '回傳種類、id、場地';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res ->> 'deleted_reason' = E'建到別的場地\n（應該是北區那個）', '原因去頭尾空白（含全形空白），中間換行保留';
  v_row := vltest.row_of('public.venue_sessions', s);
  assert (v_row ->> 'deleted_at')::timestamptz = pg_catalog.now()
     and (v_res ->> 'deleted_at')::timestamptz = pg_catalog.now(), '刪除時間＝現在（回傳與資料表一致）';
  assert v_row ->> 'deleted_reason' = E'建到別的場地\n（應該是北區那個）', '資料表寫入原因';
  assert vltest.content_of('public.venue_sessions', s) = v_content,
    '內容、期間、來源、可信度、確認時間都不動';
  assert vltest.others('public.venue_sessions', s) = v_others, '只刪指定的那一筆（同場地與別的場地的時段都沒動）';
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_audit := vltest.last_audit('venue_sessions', s);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['deleted_at', 'deleted_reason', 'version'], '稽核只記改了的欄位：' || v_keys::text;

  -- 連按兩次：那一筆已經刪掉 → 找不到
  perform vltest.expect_delete_error('venue_session', s, 1, '建到別的場地', 'PT404',
    '找不到這個營業時段（可能已經刪除，或剛剛更正過了）', '連按兩次');
  perform vltest.expect_delete_error('venue_session', s, 2, '建到別的場地', 'PT404', '找不到這個營業時段%',
    '刪掉之後用新版本號再刪一次');
  -- 刪掉之後：結束這個時段、確認仍正確都找不到
  perform vltest.expect_error(pg_catalog.format(
    'select public.admin_replace_session(%L, 2, %L, %L, null, %L)', s, 'end', public.taipei_today() + 1, 'phone'),
    'PT404', '刪掉的時段不能再結束');
  perform vltest.expect_error(pg_catalog.format('select public.admin_confirm_fact(%L, %L, 2, %L)',
    'venue_session', s, 'phone'), 'PT404', '刪掉的時段不能確認仍正確');
end
$$;

-- 已結束、還沒開始的時段可以刪；草稿與暫停營業場地的時段可以刪
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_delete_fact('venue_session', vltest.id('s_ended'), 1, '根本沒有黃昏市場');
  assert (v_res ->> 'version')::int = 2 and vltest.row_of('public.venue_sessions', vltest.id('s_ended')) ->> 'deleted_at' is not null,
    '已結束的時段可以刪（建錯的歷史也不該留）';
  v_res := public.admin_delete_fact('venue_session', vltest.id('s_future'), 1, '重複建立');
  assert vltest.row_of('public.venue_sessions', vltest.id('s_future')) ->> 'deleted_at' is not null, '還沒開始的時段可以刪';
  v_res := public.admin_delete_fact('venue_session', vltest.id('s_draft'), 1, '建錯了');
  assert v_res ->> 'venue_id' = vltest.vid('刪除測試草稿')::text, '草稿場地的時段可以刪';
  v_res := public.admin_delete_fact('venue_session', vltest.id('s_paused'), 1, '建錯了');
  assert v_res ->> 'venue_id' = vltest.vid('刪除測試暫停')::text
     and (select v.status from public.venues v where v.id = vltest.vid('刪除測試暫停')) = 'temporarily_closed',
    '暫停營業場地的時段可以刪（場地狀態不變）';
end
$$;

-- 「從某天起改」建的新時段刪掉之後，前一段不會延長（期間、版本都不變）
do $$
declare
  c constant uuid := vltest.id('s_chain');
  v_res jsonb;
  v_next uuid;
  v_prev jsonb;
begin
  v_res := public.admin_replace_session(c, 1, 'change', public.taipei_today() + 5,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[3]},"opens_at":"17:00","closes_at":"23:00"}',
    'phone', null);
  v_next := (v_res ->> 'id')::uuid;
  v_prev := vltest.row_of('public.venue_sessions', c);
  assert (v_prev ->> 'valid_during')::daterange = daterange(public.taipei_today() - 100, public.taipei_today() + 5),
    '從某天起改：前一段到生效日前一天：' || (v_prev ->> 'valid_during');
  v_res := public.admin_delete_fact('venue_session', v_next, (v_res ->> 'version')::int, '其實沒有改時間');
  assert vltest.row_of('public.venue_sessions', c) = v_prev, '刪掉新時段，前一段不會延長（整列不變）';
  assert vltest.row_of('public.venue_sessions', v_next) ->> 'deleted_reason' = '其實沒有改時間', '新時段刪掉了';
end
$$;

-- ---------------------------------------------------------------------
-- 成功：攤位費方案（費用項目留著；場地清單的攤費變成「缺」）
-- ---------------------------------------------------------------------
do $$
declare
  f constant uuid := vltest.id('f_current');
  v_content jsonb := vltest.content_of('public.stall_fee_plans', f);
  v_others jsonb := vltest.others('public.stall_fee_plans', f);
  v_components jsonb := (select jsonb_agg(to_jsonb(c) order by c.id) from public.stall_fee_components c);
  v_res jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  assert vltest.list_state('刪除測試市場', 'fee') = 'stale', '刪除前：場地清單的攤費是「要更新」';
  v_res := public.admin_delete_fact('stall_fee', f, 1, '重複建立');
  assert v_res ->> 'fact_type' = 'stall_fee' and (v_res ->> 'version')::int = 2
     and v_res ->> 'deleted_reason' = '重複建立', '方案回傳';
  assert vltest.content_of('public.stall_fee_plans', f) = v_content, '方案內容、來源、可信度、確認時間都不動';
  assert vltest.others('public.stall_fee_plans', f) = v_others, '只刪指定的方案';
  assert (select jsonb_agg(to_jsonb(c) order by c.id) from public.stall_fee_components c) = v_components
     and vltest.n_components(f) = 2, '費用項目留著不動（稽核對照；公開讀不到，見下面 anon 的檢查）';
  v_audit := vltest.last_audit('stall_fee_plans', f);
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert (v_audit ->> 'actor')::uuid = vltest.admin_id() and v_keys = array['deleted_at', 'deleted_reason', 'version'],
    '方案的稽核：' || v_keys::text;
  assert vltest.list_state('刪除測試市場', 'fee') = 'missing', '刪掉唯一現行的方案：場地清單的攤費變成「缺」';

  perform vltest.expect_error(pg_catalog.format(
    'select public.admin_replace_fee_plan(%L, 2, %L, null, %L, %L, null)', f, 'correct',
    '{"plan_label":"固定攤","components":[{"component":"rent","amount_min":3500,"unit":"per_month"}]}', 'phone'),
    'PT404', '刪掉的方案不能更正');
  perform vltest.expect_error(pg_catalog.format('select public.admin_confirm_fact(%L, %L, 2, %L)',
    'stall_fee', f, 'phone'), 'PT404', '刪掉的方案不能確認仍正確');

  -- 已結束的方案也可以刪
  v_res := public.admin_delete_fact('stall_fee', vltest.id('f_ended'), 1, '舊方案是別的市場的');
  assert vltest.row_of('public.stall_fee_plans', vltest.id('f_ended')) ->> 'deleted_at' is not null, '已結束的方案可以刪';
end
$$;

-- ---------------------------------------------------------------------
-- 成功：招商（原因剛好 200 字；場地清單的招商變成「缺」）
-- ---------------------------------------------------------------------
do $$
declare
  r constant uuid := vltest.id('r_only');
  v_reason constant text := pg_catalog.repeat('因', 199) || '🙂';
  v_content jsonb := vltest.content_of('public.recruitments', r);
  v_res jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  assert vltest.list_state('刪除測試市場', 'recruitment') = 'stale', '刪除前：場地清單的招商是「要更新」';
  v_res := public.admin_delete_fact('recruitment', r, 1, E'\t' || v_reason || ' ');
  assert v_res ->> 'deleted_reason' = v_reason and pg_catalog.char_length(v_res ->> 'deleted_reason') = 200,
    '原因剛好 200 字（emoji 算 1 個字、頭尾空白不算）可以';
  assert vltest.content_of('public.recruitments', r) = v_content, '招商內容、來源、可信度、確認時間都不動';
  v_audit := vltest.last_audit('recruitments', r);
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert (v_audit ->> 'actor')::uuid = vltest.admin_id() and v_keys = array['deleted_at', 'deleted_reason', 'version'],
    '招商的稽核：' || v_keys::text;
  assert vltest.list_state('刪除測試市場', 'recruitment') = 'missing', '刪掉唯一的招商：場地清單的招商變成「缺」';

  perform vltest.expect_error(pg_catalog.format('select public.admin_update_recruitment(%L, 2, %L, %L, null)',
    r, '{"status":"open"}', 'phone'), 'PT404', '刪掉的招商不能更新');
  perform vltest.expect_error(pg_catalog.format('select public.admin_confirm_fact(%L, %L, 2, %L)',
    'recruitment', r, 'phone'), 'PT404', '刪掉的招商不能確認仍正確');

  -- 暫停營業場地的招商可以刪
  v_res := public.admin_delete_fact('recruitment', vltest.id('r_paused'), 1, '建到別的場地');
  assert v_res ->> 'venue_id' = vltest.vid('刪除測試暫停')::text, '暫停營業場地的招商可以刪';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：刪掉的讀不到、沒刪的照樣讀得到；刪除原因 anon 與一般帳號都讀不到
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert not exists (select 1 from public.venue_sessions s where s.id = vltest.id('s_current')), 'anon 讀不到刪掉的時段';
  assert exists (select 1 from public.venue_sessions s where s.id = vltest.id('s_chain')),
    'anon 讀得到沒刪的時段（同一個場地）';
  assert not exists (select 1 from public.stall_fee_plans f where f.id = vltest.id('f_current')), 'anon 讀不到刪掉的方案';
  assert not exists (select 1 from public.stall_fee_components c where c.plan_id = vltest.id('f_current')),
    'anon 讀不到刪掉的方案的費用項目';
  assert not exists (select 1 from public.recruitments r where r.id = vltest.id('r_only')), 'anon 讀不到刪掉的招商';
  perform vltest.expect_error('select deleted_reason from public.venue_sessions limit 1', '42501', 'anon 讀時段的刪除原因');
  perform vltest.expect_error('select deleted_reason from public.recruitments limit 1', '42501', 'anon 讀招商的刪除原因');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error('select deleted_reason from public.stall_fee_plans limit 1', '42501',
    '一般帳號讀方案的刪除原因');
  assert not exists (select 1 from public.recruitments r where r.id = vltest.id('r_only')), '一般帳號讀不到刪掉的招商';
end
$$;
reset role;

rollback;
\o
