-- =====================================================================
-- 測試 94：App 內管理模式「下架」（20261203000012）
--   admin_set_venue_operating_status：暫停營業／已歇業／恢復營業
--   admin_delete_venue：刪除建錯的場地（軟刪除＋原因）
--     - 結構：兩支都是 SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入；檢查的先後順序（參數錯誤在找場地之前、找不到在版本號之前）
--     - PT404：場地不存在、已刪除、已合併；PT409：版本號不符（含連按兩次）
--     - 營業狀態：草稿不能用、已經是那個狀態（PT409）；三種狀態之間互換；
--       合法性未查證也可以恢復營業、合法性不變（20261212000002，ADR-0021）；
--       來源依確認方式（電話、現場、官方公告＋網址；網址不安全、官方公告沒網址 → PT400），
--       可信度依確認方式、確認時間＝現在；名稱、合法性、位置等其他欄位不變；
--       稽核只記狀態、來源、可信度、確認時間、版本號；有公開子場地的場地可以暫停
--     - 刪除：原因必填（null、空字串、只有空白或全形空白）、≤ 200 字（去頭尾空白後算，200 剛好可以）；
--       還有公開子場地或合併到它的場地 → PT409 並說出是哪一個；子場地改回草稿之後可以刪；
--       刪除不建來源、不改狀態、來源與確認時間；稽核只記 deleted_at、deleted_reason、版本號；
--       刪掉之後：anon 讀不到場地與它的營業時段，v_venue_cards、管理清單不列，同一區可以再建同名場地；
--       連按兩次 → PT404
--     - 暫停、歇業的場地：anon 用 id 讀得到（狀態正確），找攤位（find_venues）不列；管理清單照列
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '下架測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.td_' || p_key)::uuid
$$;
-- 建一個場地（東區；類型公有市場；確認時間 200 天前、官方確認）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status, p_legal public.legal_basis,
                                p_point extensions.geography default 'SRID=4326;POINT(120.69786 24.13716)')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             source_id, verification_level, verified_at)
  values (p_name, p_point, 'pin', p_status, p_legal, 'public_market', '臺中市東區下架路1號', '下架測試管理委員會',
          vltest.src(), 'official_confirmed', pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.td_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.v(p_key)
$$;
create function vltest.n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.source_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.ven_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
create function vltest.audit_keys(p_row uuid) returns text[]
language sql stable as $$
  select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(vltest.last_audit('venues', p_row) -> 'diff') as k
$$;
-- 呼叫的 SQL
create function vltest.op_sql(p_id uuid, p_version int, p_status text, p_method text, p_url text default null)
returns text language sql immutable as $$
  select pg_catalog.format('select public.admin_set_venue_operating_status(%L::uuid, %L::int, %L, %L, %L)',
                           p_id, p_version, p_status, p_method, p_url)
$$;
create function vltest.del_sql(p_id uuid, p_version int, p_reason text)
returns text language sql immutable as $$
  select pg_catalog.format('select public.admin_delete_venue(%L::uuid, %L::int, %L)', p_id, p_version, p_reason)
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_td_error(p_sql text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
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
    if vltest.ven_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入或改到場地', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（都在東區）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '下架測試來源');
do $$
begin
  perform vltest.mk_venue('main', '下架測試市場', 'published', 'public_market');
  perform vltest.mk_venue('pub2', '下架直接歇業', 'published', 'vendor_zone');
  perform vltest.mk_venue('unknown_pub', '下架未查證公開', 'published', 'unknown');
  perform vltest.mk_venue('draft', '下架草稿', 'draft', 'public_market');
  perform vltest.mk_venue('deleted', '下架已刪除', 'published', 'public_market');
  perform vltest.mk_venue('merge_target', '下架合併目標', 'published', 'public_market');
  perform vltest.mk_venue('merged', '下架已合併', 'published', 'public_market');
  perform vltest.mk_venue('parent', '下架上層商圈', 'published', 'public_market');
  perform vltest.mk_venue('child', '下架下層市場', 'published', 'public_market');
  perform vltest.mk_venue('del_pub', '下架刪除公開', 'published', 'public_market');
  perform vltest.mk_venue('reason', '下架原因上限', 'draft', 'unknown');
  perform vltest.mk_venue('lonely_parent', '下架只剩刪掉的下層', 'published', 'public_market');
  perform vltest.mk_venue('dead_child', '下架已刪除的下層', 'published', 'public_market');
end
$$;
-- 特殊狀態（超級使用者直接改；trigger 照常檢查）
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');
update public.venues set parent_venue_id = vltest.v('parent') where id = vltest.v('child');
-- 下層已經刪掉了：不算「還有公開的下層」
update public.venues set parent_venue_id = vltest.v('lonely_parent') where id = vltest.v('dead_child');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('dead_child');
-- 要刪掉的公開場地有營業時段：刪了之後 anon 讀不到
insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day)
values (vltest.v('del_pub'), 'morning_market', '{"kind":"weekly","byday":[1]}', '06:00', '12:00', false);

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn regprocedure;
begin
  foreach v_fn in array array[
    'public.admin_set_venue_operating_status(uuid,integer,text,text,text)'::regprocedure,
    'public.admin_delete_venue(uuid,integer,text)'::regprocedure
  ] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text || '（函式內再檢查管理員）';
  end loop;
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(vltest.op_sql(vltest.v('main'), 1, 'temporarily_closed', 'phone'), '42501', 'anon 暫停營業');
  perform vltest.expect_error(vltest.del_sql(vltest.v('draft'), 1, '重複建立'), '42501', 'anon 刪除場地');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_td_error(vltest.op_sql(vltest.v('main'), 1, 'temporarily_closed', 'phone'),
    'PT403', '需要管理員權限%', '一般帳號暫停營業');
  perform vltest.expect_td_error(vltest.del_sql(vltest.v('draft'), 1, '重複建立'), 'PT403', '需要管理員權限%', '一般帳號刪除場地');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_td_error(vltest.op_sql(vltest.v('main'), 1, 'temporarily_closed', 'phone'),
    'PT403', '需要管理員權限%', '審核員暫停營業');
  perform vltest.expect_td_error(vltest.del_sql(vltest.v('draft'), 1, '重複建立'), 'PT403', '需要管理員權限%', '審核員刪除場地');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_td_error(vltest.op_sql(vltest.v('main'), 1, 'temporarily_closed', 'phone'),
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員暫停營業');
  perform vltest.expect_td_error(vltest.del_sql(vltest.v('draft'), 1, '重複建立'),
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員刪除場地');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：參數錯誤、找不到、版本號、狀態規則
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  m constant uuid := vltest.v('main');
  v_ghost constant uuid := '00000000-0000-4000-8000-0000000000aa';
  v_bad_status text;
begin
  -- 營業狀態：參數錯誤
  perform vltest.expect_td_error(vltest.op_sql(null, 1, 'temporarily_closed', 'phone'), 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_td_error(vltest.op_sql(m, null, 'temporarily_closed', 'phone'), 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_td_error(vltest.op_sql(m, 0, 'temporarily_closed', 'phone'), 'PT400', '缺少版本號%', '版本號 0');
  foreach v_bad_status in array array['draft', 'merged', 'closed', 'PUBLISHED', ''] loop
    perform vltest.expect_td_error(vltest.op_sql(m, 1, v_bad_status, 'phone'), 'PT400', '營業狀態只能是%',
      '不收的營業狀態：' || v_bad_status);
  end loop;
  perform vltest.expect_td_error(vltest.op_sql(m, 1, null, 'phone'), 'PT400', '營業狀態只能是%', '營業狀態 null');
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'temporarily_closed', null), 'PT400', '確認方式只能是%', '確認方式 null');
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'temporarily_closed', 'email'), 'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'temporarily_closed', 'official_notice'),
    'PT400', '選「官方公告」時要附上公告網址', '官方公告沒附網址');
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'temporarily_closed', 'official_notice', 'http://www.taichung.gov.tw/a'),
    'PT400', '公告網址要以 https:// 開頭%', '公告網址不是 https');
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'temporarily_closed', 'phone', 'https://a.example.tw/有 空白'),
    'PT400', '公告網址要以 https:// 開頭%', '網址有空白');
  -- 先後順序：缺 id 先於營業狀態；營業狀態先於確認方式；確認方式先於找場地
  perform vltest.expect_td_error(vltest.op_sql(null, 1, 'closed', 'email'), 'PT400', '缺少場地 id', '順序：缺 id 最先');
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'closed', 'email'), 'PT400', '營業狀態只能是%', '順序：營業狀態先於確認方式');
  perform vltest.expect_td_error(vltest.op_sql(v_ghost, 1, 'temporarily_closed', 'email'), 'PT400', '確認方式只能是%',
    '順序：確認方式先於找場地');

  -- 營業狀態：找不到（在版本號之前）
  perform vltest.expect_td_error(vltest.op_sql(v_ghost, 1, 'temporarily_closed', 'phone'), 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_td_error(vltest.op_sql(vltest.v('deleted'), 99, 'temporarily_closed', 'phone'),
    'PT404', '找不到這個場地%', '已刪除的場地（版本號也不對）');
  perform vltest.expect_td_error(vltest.op_sql(vltest.v('merged'), 99, 'temporarily_closed', 'phone'),
    'PT404', '找不到這個場地%', '已合併的場地（版本號也不對）');

  -- 營業狀態：版本號、草稿、同一個狀態、恢復營業要查證過
  perform vltest.expect_td_error(vltest.op_sql(m, 2, 'temporarily_closed', 'phone'), 'PT409', '這個場地在你打開之後被改過了%', '版本號不符');
  perform vltest.expect_td_error(vltest.op_sql(vltest.v('draft'), vltest.ver('draft'), 'temporarily_closed', 'phone'),
    'PT409', '草稿還沒公開，不用暫停營業或歇業%', '草稿不能暫停營業');
  perform vltest.expect_td_error(vltest.op_sql(vltest.v('draft'), vltest.ver('draft'), 'published', 'phone'),
    'PT409', '草稿還沒公開%', '草稿不能用恢復營業發佈');
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'published', 'phone'), 'PT409', '這個場地已經是「營業中」了', '已經在營業');

  -- 刪除：參數錯誤
  perform vltest.expect_td_error(vltest.del_sql(null, 1, '重複建立'), 'PT400', '缺少場地 id', '刪除缺 id');
  perform vltest.expect_td_error(vltest.del_sql(m, null, '重複建立'), 'PT400', '缺少版本號%', '刪除缺版本號');
  perform vltest.expect_td_error(vltest.del_sql(m, 0, '重複建立'), 'PT400', '缺少版本號%', '刪除版本號 0');
  perform vltest.expect_td_error(vltest.del_sql(m, 1, null), 'PT400', '請寫刪除原因%', '原因 null');
  perform vltest.expect_td_error(vltest.del_sql(m, 1, ''), 'PT400', '請寫刪除原因%', '原因空字串');
  perform vltest.expect_td_error(vltest.del_sql(m, 1, E' \u3000\t'), 'PT400', '請寫刪除原因%', '原因只有空白與全形空白');
  perform vltest.expect_td_error(vltest.del_sql(m, 1, pg_catalog.repeat('因', 201)), 'PT400', '刪除原因最多 200 字', '原因 201 字');
  -- 先後順序：缺版本號先於原因；原因先於找場地
  perform vltest.expect_td_error(vltest.del_sql(m, null, null), 'PT400', '缺少版本號%', '順序：版本號先於原因');
  perform vltest.expect_td_error(vltest.del_sql(v_ghost, 1, ''), 'PT400', '請寫刪除原因%', '順序：原因先於找場地');

  -- 刪除：找不到（在版本號之前）、版本號
  perform vltest.expect_td_error(vltest.del_sql(v_ghost, 1, '重複建立'), 'PT404', '找不到這個場地%', '刪除不存在的場地');
  perform vltest.expect_td_error(vltest.del_sql(vltest.v('deleted'), 99, '重複建立'), 'PT404', '找不到這個場地%', '刪除已刪除的場地');
  perform vltest.expect_td_error(vltest.del_sql(vltest.v('merged'), 99, '重複建立'), 'PT404', '找不到這個場地%', '刪除已合併的場地');
  perform vltest.expect_td_error(vltest.del_sql(m, 2, '重複建立'), 'PT409', '這個場地在你打開之後被改過了%', '刪除版本號不符');

  -- 刪除：還有公開場地以它為上層或合併到它
  perform vltest.expect_td_error(vltest.del_sql(vltest.v('parent'), vltest.ver('parent'), '重複建立'),
    'PT409', '還有公開的場地「下架下層市場」（代碼 %）屬於這個場地%', '有公開的下層場地不能刪');
  perform vltest.expect_td_error(vltest.del_sql(vltest.v('merge_target'), vltest.ver('merge_target'), '重複建立'),
    'PT409', '場地「下架已合併」（代碼 %）已經合併到這個場地，不能刪除%', '有場地合併到它不能刪');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：暫停營業 → 已歇業 → 恢復營業（三種確認方式）
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_before jsonb := vltest.row_of('public.venues', m);
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
  v_audit jsonb;
begin
  -- 營業中 → 暫停營業（電話）
  v_res := public.admin_set_venue_operating_status(m, 1, 'temporarily_closed', 'phone');
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id' and v_res ->> 'name' = '下架測試市場',
    '回傳場地 id、代碼、名稱';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res ->> 'previous_status' = 'published' and v_res ->> 'status' = 'temporarily_closed', '回傳原本與現在的狀態';
  assert v_res ->> 'verification_level' = 'staff_verified', '電話＝近期確認（不是官方確認）';
  assert (v_res ->> 'verified_at')::timestamptz = pg_catalog.now(), '確認時間＝現在';
  assert vltest.n_sources() = v_n + 1, '建了一個來源';
  v_src := vltest.source_of((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'phone_call' and v_src ->> 'title' = '攤販人生' and v_src ->> 'publisher' = '攤販人生'
     and v_src -> 'url' = 'null'::jsonb and v_src ->> 'license' = 'fact_only', '電話確認的來源';
  v_row := vltest.row_of('public.venues', m);
  assert v_row ->> 'status' = 'temporarily_closed' and v_row ->> 'source_id' = v_res ->> 'source_id'
     and v_row ->> 'verification_level' = 'staff_verified', '寫入狀態、來源、可信度';
  assert v_row -> 'name' = v_before -> 'name' and v_row -> 'legal_basis' = v_before -> 'legal_basis'
     and v_row -> 'venue_kind' = v_before -> 'venue_kind' and v_row -> 'address' = v_before -> 'address'
     and v_row -> 'manager_org' = v_before -> 'manager_org' and v_row -> 'location' = v_before -> 'location'
     and v_row -> 'district_code' = v_before -> 'district_code' and v_row -> 'deleted_at' = 'null'::jsonb
     and v_row -> 'is_demo' = v_before -> 'is_demo', '名稱、合法性、類型、地址、管理單位、位置、行政區、示意旗標不變，沒有刪除';
  v_audit := vltest.last_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  assert vltest.audit_keys(m) = array['source_id', 'status', 'verification_level', 'verified_at', 'version'],
    '稽核只記改了的欄位：' || vltest.audit_keys(m)::text;

  -- 連按兩次（舊版本號）、同一個狀態再送一次（新版本號）
  perform vltest.expect_td_error(vltest.op_sql(m, 1, 'temporarily_closed', 'phone'), 'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_td_error(vltest.op_sql(m, 2, 'temporarily_closed', 'onsite'), 'PT409', '這個場地已經是「暫停營業」了',
    '已經是暫停營業');

  -- 暫停營業 → 已歇業（現場）
  v_res := public.admin_set_venue_operating_status(m, 2, 'permanently_closed', 'onsite');
  assert v_res ->> 'previous_status' = 'temporarily_closed' and v_res ->> 'status' = 'permanently_closed'
     and (v_res ->> 'version')::int = 3, '暫停營業可以改成已歇業';
  assert vltest.source_of((v_res ->> 'source_id')::uuid) ->> 'kind' = 'field_visit' and v_res ->> 'verification_level' = 'staff_verified',
    '現場確認的來源與可信度';
  perform vltest.expect_td_error(vltest.op_sql(m, 3, 'permanently_closed', 'phone'), 'PT409', '這個場地已經是「已歇業」了', '已經是已歇業');

  -- 已歇業 → 恢復營業（官方公告，網址頭尾空白不算）
  v_res := public.admin_set_venue_operating_status(m, 3, 'published', 'official_notice', ' https://www.taichung.gov.tw/notice/1 ');
  assert v_res ->> 'previous_status' = 'permanently_closed' and v_res ->> 'status' = 'published'
     and (v_res ->> 'version')::int = 4, '已歇業可以恢復營業';
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告＝官方確認';
  v_src := vltest.source_of((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'title' = 'www.taichung.gov.tw'
     and v_src ->> 'url' = 'https://www.taichung.gov.tw/notice/1', '官方公告的來源：標題是網址的主機名稱、網址去頭尾空白';
  assert vltest.n_sources() = v_n + 3, '每次都建一個來源（共 3 個）';
end
$$;

do $$
declare
  v_res jsonb;
begin
  -- 營業中 → 已歇業（直接）→ 暫停營業（以為歇業其實只是暫停）
  v_res := public.admin_set_venue_operating_status(vltest.v('pub2'), vltest.ver('pub2'), 'permanently_closed', 'phone');
  assert v_res ->> 'status' = 'permanently_closed', '營業中可以直接改成已歇業';
  v_res := public.admin_set_venue_operating_status(vltest.v('pub2'), vltest.ver('pub2'), 'temporarily_closed', 'phone');
  assert v_res ->> 'previous_status' = 'permanently_closed' and v_res ->> 'status' = 'temporarily_closed', '已歇業可以改回暫停營業';

  -- 合法性未查證的公開場地：可以暫停，也可以直接恢復營業、合法性不變（20261212000002，ADR-0021）；
  -- 暫停營業時也可以補上合法性，補完一樣可以恢復營業
  v_res := public.admin_set_venue_operating_status(vltest.v('unknown_pub'), vltest.ver('unknown_pub'), 'temporarily_closed', 'phone');
  assert v_res ->> 'status' = 'temporarily_closed', '合法性未查證的公開場地可以暫停營業';
  v_res := public.admin_set_venue_operating_status(vltest.v('unknown_pub'), vltest.ver('unknown_pub'), 'published', 'phone');
  assert v_res ->> 'status' = 'published', '合法性未查證的場地可以恢復營業';
  assert (vltest.row_of('public.venues', vltest.v('unknown_pub')) ->> 'legal_basis') = 'unknown', '恢復營業不會改合法性';
  v_res := public.admin_set_venue_operating_status(vltest.v('unknown_pub'), vltest.ver('unknown_pub'), 'temporarily_closed', 'phone');
  v_res := public.admin_update_venue(vltest.v('unknown_pub'), vltest.ver('unknown_pub'), pg_catalog.jsonb_build_object(
    'name', '下架未查證公開', 'venue_kind', 'public_market', 'legal_basis', 'vendor_zone',
    'address', '臺中市東區下架路1號', 'manager_org', '下架測試管理委員會', 'website_url', null, 'social_url', null),
    'phone', null);
  assert v_res ->> 'status' = 'temporarily_closed' and v_res ->> 'legal_basis' = 'vendor_zone', '暫停營業的場地可以補上合法性';
  v_res := public.admin_set_venue_operating_status(vltest.v('unknown_pub'), vltest.ver('unknown_pub'), 'published', 'onsite');
  assert v_res ->> 'status' = 'published', '補上合法性後也可以恢復營業';

  -- 有公開下層場地的場地可以暫停（暫停的場地還算公開，下層不受影響）
  v_res := public.admin_set_venue_operating_status(vltest.v('parent'), vltest.ver('parent'), 'temporarily_closed', 'phone');
  assert v_res ->> 'status' = 'temporarily_closed', '有公開下層的場地可以暫停營業';
  assert (vltest.row_of('public.venues', vltest.v('child')) ->> 'status') = 'published', '下層場地狀態不變';
end
$$;

-- ---------------------------------------------------------------------
-- 成功：刪除建錯的場地
-- ---------------------------------------------------------------------
do $$
declare
  d constant uuid := vltest.v('draft');
  v_before jsonb := vltest.row_of('public.venues', d);
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_list jsonb;
begin
  -- 草稿：原因去頭尾空白（含全形空白）
  v_res := public.admin_delete_venue(d, vltest.ver('draft'), E'\u3000重複建立 ');
  assert v_res ->> 'id' = d::text and v_res ->> 'short_id' = v_before ->> 'short_id' and v_res ->> 'name' = '下架草稿',
    '回傳場地 id、代碼、名稱';
  assert v_res ->> 'previous_status' = 'draft' and v_res ->> 'deleted_reason' = '重複建立'
     and (v_res ->> 'deleted_at')::timestamptz = pg_catalog.now(), '回傳原本的狀態、刪除時間、整理過的原因';
  v_row := vltest.row_of('public.venues', d);
  assert (v_row ->> 'deleted_at')::timestamptz = pg_catalog.now() and v_row ->> 'deleted_reason' = '重複建立', '寫入刪除時間與原因';
  assert v_row -> 'status' = v_before -> 'status' and v_row -> 'source_id' = v_before -> 'source_id'
     and v_row -> 'verification_level' = v_before -> 'verification_level' and v_row -> 'verified_at' = v_before -> 'verified_at'
     and v_row -> 'name' = v_before -> 'name', '狀態、來源、可信度、確認時間、名稱不變';
  assert vltest.n_sources() = v_n, '刪除不建來源';
  assert vltest.audit_keys(d) = array['deleted_at', 'deleted_reason', 'version'], '稽核只記刪除時間、原因、版本號：' || vltest.audit_keys(d)::text;
  assert (vltest.last_audit('venues', d) ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  -- 連按兩次：已經刪掉 → 找不到
  perform vltest.expect_td_error(vltest.del_sql(d, (v_before ->> 'version')::int, '重複建立'), 'PT404', '找不到這個場地%',
    '連按兩次刪除');
  -- 刪掉的場地也不能再改營業狀態
  perform vltest.expect_td_error(vltest.op_sql(d, (v_row ->> 'version')::int, 'temporarily_closed', 'phone'),
    'PT404', '找不到這個場地%', '刪掉的場地不能改營業狀態');

  -- 原因 200 字（去頭尾空白後）剛好可以
  v_res := public.admin_delete_venue(vltest.v('reason'), vltest.ver('reason'), ' ' || pg_catalog.repeat('因', 200) || ' ');
  assert pg_catalog.char_length(v_res ->> 'deleted_reason') = 200, '原因 200 字剛好可以';

  -- 下層改回草稿之後，上層（暫停營業中）可以刪
  update public.venues set status = 'draft' where id = vltest.v('child');
  v_res := public.admin_delete_venue(vltest.v('parent'), vltest.ver('parent'), '資料建錯');
  assert v_res ->> 'previous_status' = 'temporarily_closed', '下層是草稿就可以刪上層（暫停營業的也可以刪）';

  -- 已發佈的場地：刪掉之後管理清單不列
  v_res := public.admin_delete_venue(vltest.v('del_pub'), vltest.ver('del_pub'), '不符合收錄條件');
  assert v_res ->> 'previous_status' = 'published', '已發佈的場地可以刪';
  assert vltest.row_of('public.venues', vltest.v('del_pub')) ->> 'status' = 'published'
     and vltest.audit_keys(vltest.v('del_pub')) = array['deleted_at', 'deleted_reason', 'version'],
    '刪除已發佈的場地：狀態不變（只記刪除時間、原因、版本號）';
  -- 下層已經刪掉的場地可以刪
  v_res := public.admin_delete_venue(vltest.v('lonely_parent'), vltest.ver('lonely_parent'), '重複建立');
  assert v_res ->> 'name' = '下架只剩刪掉的下層', '下層已刪除的場地可以刪';
  v_list := public.admin_list_venues(p_query => '下架刪除公開');
  assert (v_list ->> 'total')::int = 0, '管理清單不列刪掉的場地';
  -- 暫停、歇業的場地管理清單照列（狀態正確）
  v_list := public.admin_list_venues(p_query => '下架直接歇業');
  assert (v_list ->> 'total')::int = 1 and v_list -> 'items' -> 0 ->> 'status' = 'temporarily_closed', '管理清單照列暫停營業的場地';
  -- 管理員看 v_venue_cards（含草稿）也不列刪掉的
  assert not exists (select 1 from public.v_venue_cards c where c.id = vltest.v('del_pub')), 'v_venue_cards 不列刪掉的場地';
end
$$;
reset role;

-- 同一區可以再建同名場地（唯一索引只看沒刪除的）
do $$
begin
  perform vltest.mk_venue('again', '下架刪除公開', 'published', 'public_market');
end
$$;

-- ---------------------------------------------------------------------
-- anon：刪掉的看不到；暫停、歇業用 id 讀得到但找攤位不列
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert not exists (select 1 from public.venues v where v.id = vltest.v('del_pub')), 'anon 讀不到刪掉的場地';
  assert not exists (select 1 from public.venue_sessions s where s.venue_id = vltest.v('del_pub')), 'anon 讀不到刪掉場地的營業時段';
  assert not exists (select 1 from public.v_venue_cards c where c.id = vltest.v('del_pub')), 'anon 的 v_venue_cards 不列刪掉的場地';
  assert (select c.status from public.v_venue_cards c where c.id = vltest.v('pub2')) = 'temporarily_closed',
    'anon 用 id 讀得到暫停營業的場地與狀態';
  assert not exists (select 1 from public.find_venues(p_include_unknown_legal => true) f where f.id = vltest.v('pub2')),
    '找攤位不列暫停營業的場地';
  assert exists (select 1 from public.find_venues(p_include_unknown_legal => true) f where f.id = vltest.v('main')),
    '恢復營業的場地找攤位找得到';
  assert exists (select 1 from public.find_venues(p_include_unknown_legal => true) f where f.id = vltest.v('again')),
    '同名重建的場地找得到';
end
$$;
reset role;

rollback;
\o
