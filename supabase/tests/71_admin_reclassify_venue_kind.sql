-- =====================================================================
-- 測試 71：場地類型「民有市場」（20261210000001）＋只調整類型的 admin_reclassify_venue_kind（20261210000002）
--     - enum 有 private_market（排在 public_market 後面）；新增／修改場地的伺服器檢查自動認得新值
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入：缺 id、缺版本號（null、0）、缺類型、不認得的類型
--       （合法性的值 unknown、打錯字、空字串、大小寫不同、前面有空白）；檢查的先後順序
--     - PT404：場地不存在、已刪除、已合併（找不到在版本號之前）；PT409：版本號不符（含連按兩次）
--     - 類型和原本一樣 → PT400
--     - 成功：其他 → 民有市場、民有市場 → 其他、其他類型之間都可以；版本號＋1；只改類型：來源、可信度、確認時間、
--       狀態、合法性、名稱、位置、行政區、搜尋字串都不變；沒有新來源；稽核記到管理員、只記類型與版本號；
--       草稿、暫停營業、已歇業都可以改（狀態不變）
--     - 公開端：anon 看得到已發佈場地的新類型；「找攤位」回傳新類型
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
  select s.id from public.data_sources s where s.title = '類型調整測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.kind_' || p_key)::uuid
$$;
-- 建一個場地（東區；合法性民有市場；確認時間 200 天前、官方確認）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status, p_kind public.venue_kind)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             source_id, verification_level, verified_at)
  values (p_name, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', p_status, 'private_market', p_kind,
          '臺中市東區類型路1號', '類型測試市場自治會', vltest.src(), 'official_confirmed',
          pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.kind_' || p_key, v::text, true);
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
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_kind_error(p_id uuid, p_version int, p_kind text,
                                         p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_reclassify_venue_kind(p_id, p_version, p_kind);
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
insert into public.data_sources (kind, title) values ('gov_open_data', '類型調整測試來源');
do $$
begin
  perform vltest.mk_venue('main', '類型測試民有市場', 'published', 'other');
  perform vltest.mk_venue('back', '類型測試改回其他', 'published', 'private_market');
  perform vltest.mk_venue('night', '類型測試夜市', 'published', 'public_market');
  perform vltest.mk_venue('draft', '類型測試草稿', 'draft', 'other');
  perform vltest.mk_venue('closed', '類型測試暫停營業', 'temporarily_closed', 'other');
  perform vltest.mk_venue('closed2', '類型測試已歇業', 'permanently_closed', 'other');
  perform vltest.mk_venue('deleted', '類型測試已刪除', 'draft', 'other');
  perform vltest.mk_venue('merge_target', '類型測試合併目標', 'published', 'other');
  perform vltest.mk_venue('merged', '類型測試已合併', 'draft', 'other');
end
$$;
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');

-- ---------------------------------------------------------------------
-- enum 與結構、權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_reclassify_venue_kind(uuid,integer,text)'::regprocedure;
  v_labels text[] := pg_catalog.enum_range(null::public.venue_kind)::text[];
begin
  assert pg_catalog.array_position(v_labels, 'private_market') = pg_catalog.array_position(v_labels, 'public_market') + 1,
    'private_market 排在 public_market 後面：' || v_labels::text;
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_reclassify_venue_kind 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn),
    'admin_reclassify_venue_kind 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可調整類型';
  assert not has_function_privilege('public', v_fn, 'execute'), 'public 不可調整類型';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
  assert pg_catalog.col_description('public.venues'::regclass,
           (select a.attnum from pg_attribute a where a.attrelid = 'public.venues'::regclass and a.attname = 'venue_kind'))
         like '%private_market 民有市場%', '欄位說明列出民有市場';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_reclassify_venue_kind(%L, 1, %L)',
    vltest.v('main'), 'private_market'), '42501', 'anon 調整類型');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_kind_error(vltest.v('main'), 1, 'private_market', 'PT403', '%管理員%', '一般帳號');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_kind_error(vltest.v('main'), 1, 'private_market', 'PT403', '%管理員%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_kind_error(vltest.v('main'), 1, 'private_market', 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤、找不到、衝突、類型沒改（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  m constant uuid := vltest.v('main');
  x constant uuid := pg_catalog.gen_random_uuid();
  v_bad text;
begin
  perform vltest.expect_kind_error(null, 1, 'private_market', 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_kind_error(m, null, 'private_market', 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_kind_error(m, 0, 'private_market', 'PT400', '缺少版本號（請重新整理後再修改）', '版本號 0');
  perform vltest.expect_kind_error(m, 1, null, 'PT400', '缺少場地類型', '缺類型');
  -- 不認得的類型（unknown 是合法性的值，不是場地類型）
  foreach v_bad in array array['unknown', 'private_land', 'private_markets', '', 'PRIVATE_MARKET', ' private_market'] loop
    perform vltest.expect_kind_error(m, 1, v_bad, 'PT400', '不認得的場地類型：%',
      '不認得的類型：' || pg_catalog.to_jsonb(v_bad)::text);
  end loop;
  -- 訊息裡的類型最多 40 字（不把整段亂打的字串印回去）
  perform vltest.expect_kind_error(m, 1, pg_catalog.repeat('x', 100), 'PT400',
    '不認得的場地類型：' || pg_catalog.repeat('x', 40), '太長的類型只印 40 字');

  -- 先後順序：id → 版本號 → 類型 → 找場地 → 版本號 → 類型沒改
  perform vltest.expect_kind_error(null, null, null, 'PT400', '缺少場地 id', '順序：id 最先');
  perform vltest.expect_kind_error(m, null, 'nope', 'PT400', '缺少版本號%', '順序：版本號在類型之前');
  perform vltest.expect_kind_error(x, 1, 'nope', 'PT400', '不認得的場地類型：%', '順序：類型在找場地之前');
  perform vltest.expect_kind_error(x, 1, 'private_market', 'PT404', '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_kind_error(vltest.v('deleted'), 99, 'private_market', 'PT404', '找不到這個場地%',
    '場地已刪除（順序：找不到在版本號之前）');
  perform vltest.expect_kind_error(vltest.v('merged'), vltest.ver('merged'), 'private_market', 'PT404',
    '找不到這個場地%', '場地已合併');
  perform vltest.expect_kind_error(m, 2, 'other', 'PT409', '這個場地在你打開之後被改過了%',
    '順序：版本號在類型沒改之前');
  perform vltest.expect_kind_error(m, 2, 'private_market', 'PT409',
    '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改', '版本號不符');
  perform vltest.expect_kind_error(m, 1, 'other', 'PT400', '類型和原本一樣，沒有要改的地方', '類型和原本一樣');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：只改類型，來源、可信度、確認時間、狀態、合法性都不動
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('main'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
  v_key text;
  v_st jsonb;
begin
  v_res := public.admin_reclassify_venue_kind(m, 1, 'private_market');
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id'
     and v_res ->> 'name' = '類型測試民有市場', '回傳場地 id、代碼、名稱';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res ->> 'venue_kind' = 'private_market' and v_res ->> 'previous_venue_kind' = 'other',
    '回傳新舊類型：' || v_res::text;
  assert v_res ->> 'status' = 'published' and v_res ->> 'legal_basis' = 'private_market', '狀態、合法性不變';
  assert v_res ->> 'source_id' = vltest.src()::text and v_res ->> 'verification_level' = 'official_confirmed'
     and (v_res ->> 'verified_at')::timestamptz = (v_before ->> 'verified_at')::timestamptz,
    '回傳的來源、可信度、確認時間是原本的';
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_row := vltest.row_of('public.venues', m);
  assert v_row ->> 'venue_kind' = 'private_market', '寫入場地';
  -- 除了類型、版本號、更新時間以外，整列一模一樣
  assert (v_row - 'venue_kind' - 'version' - 'updated_at') = (v_before - 'venue_kind' - 'version' - 'updated_at'),
    '只改類型：來源、可信度、確認時間、狀態、合法性、名稱、位置、行政區、搜尋字串都不變';
  assert (v_row ->> 'verified_at')::timestamptz < pg_catalog.now() - interval '199 days', '確認時間還是 200 天前';
  v_audit := vltest.last_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['venue_kind', 'version'], '稽核只記類型與版本號：' || v_keys::text;
  assert v_audit -> 'diff' -> 'venue_kind' ->> 'old' = 'other'
     and v_audit -> 'diff' -> 'venue_kind' ->> 'new' = 'private_market', '稽核記下改前與改後：' || (v_audit -> 'diff')::text;

  -- 連按兩次（舊版本號）、改好之後同樣類型再送一次（新版本號）
  perform vltest.expect_kind_error(m, 1, 'private_market', 'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_kind_error(m, 2, 'private_market', 'PT400', '類型和原本一樣%', '改好之後類型一樣');

  -- 民有市場 → 其他（反方向）、其他類型之間（類型只是顯示用的分類，不像合法性只收一組）
  v_res := public.admin_reclassify_venue_kind(vltest.v('back'), vltest.ver('back'), 'other');
  assert v_res ->> 'venue_kind' = 'other' and v_res ->> 'previous_venue_kind' = 'private_market'
     and (v_res ->> 'version')::int = 2, '民有市場改回其他';
  v_res := public.admin_reclassify_venue_kind(vltest.v('night'), vltest.ver('night'), 'night_market');
  assert v_res ->> 'venue_kind' = 'night_market' and v_res ->> 'previous_venue_kind' = 'public_market'
     and v_res ->> 'legal_basis' = 'private_market', '公有市場改成夜市（合法性不跟著變）';

  -- 草稿、暫停營業、已歇業都可以改（狀態不變）
  foreach v_key in array array['draft', 'closed', 'closed2'] loop
    v_st := vltest.row_of('public.venues', vltest.v(v_key));
    v_res := public.admin_reclassify_venue_kind(vltest.v(v_key), vltest.ver(v_key), 'private_market');
    assert v_res ->> 'venue_kind' = 'private_market' and v_res ->> 'status' = v_st ->> 'status'
       and vltest.row_of('public.venues', vltest.v(v_key)) ->> 'status' = v_st ->> 'status',
      v_key || '：可以改類型、狀態不變';
  end loop;
end
$$;

-- 「新增場地」「修改基本資料」也能直接選民有市場（伺服器用 enum_range 檢查，自動認得新值）
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_create_venue(
    '{"name":"類型測試新建民有市場","venue_kind":"private_market","legal_basis":"private_market","lng":120.6980,"lat":24.1372}',
    'phone');
  assert (select v.venue_kind::text from public.venues v where v.id = (v_res ->> 'id')::uuid) = 'private_market',
    '新增場地可以選民有市場：' || v_res::text;
  v_res := public.admin_update_venue(vltest.v('night'), vltest.ver('night'), pg_catalog.jsonb_build_object(
    'name', '類型測試夜市', 'venue_kind', 'private_market', 'legal_basis', 'private_market',
    'address', '臺中市東區類型路1號', 'manager_org', '類型測試市場自治會', 'website_url', null, 'social_url', null),
    'phone', null);
  assert v_res ->> 'venue_kind' = 'private_market' and v_res ->> 'verification_level' = 'staff_verified',
    '修改基本資料可以改成民有市場（要選確認方式、確認時間換成現在）：' || v_res::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：anon 看得到新類型；「找攤位」回傳新類型
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select v.venue_kind::text from public.venues v where v.id = vltest.v('main')) = 'private_market',
    'anon 看得到已發佈場地的新類型';
  assert not exists (select 1 from public.venues v where v.id = vltest.v('draft')), '草稿還是看不到';
  assert exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_limit => 50) f
    where f.id = vltest.v('main') and f.venue_kind = 'private_market'),
    '找攤位回傳民有市場類型';
end
$$;
reset role;

rollback;
\o
