-- =====================================================================
-- 測試 92：App 內管理模式「修改基本資料」「發佈／改回草稿」（20261203000010）
--   admin_update_venue、admin_set_venue_status、private.is_safe_https_url
--     - 結構：兩個 RPC 是 SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）；
--       網址檢查函式 anon／authenticated 都不能直接呼叫、不可變、不是 SECURITY DEFINER
--     - 網址檢查：https（大小寫都可以）、連接埠、路徑裡的 @ 可以；http、帳號密碼、空白（含全形空白、不換行空白、
--       BOM）、控制字元、主機名稱不是英數字開頭、javascript:、2049 字不行；剛好 2048 字可以
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 修改基本資料的參數錯誤 → PT400，什麼都沒寫入：缺 id、缺版本號、不是 JSON 物件、確認方式、不允許的欄位
--       （狀態、示意旗標、可信度、座標）、缺欄位、名稱（空字串、只有空白或全形空白、101 字、不是文字）、
--       類型與合法性（沒選、不認得）、地址 201 字、管理單位 101 字、選填欄位不是文字、官方網站與社群專頁的網址、
--       公告網址（鎖住場地之後才檢查，一樣什麼都沒寫入）；檢查的先後順序
--     - PT404：場地不存在、已刪除、已合併；PT409：版本號不符（含連按兩次）、同一區同名（含台／臺、中間空白）
--     - 合法性可以改回未查證（20261212000002，ADR-0021）：已發佈、暫停營業（連同其他欄位）、草稿都可以，狀態不變；
--       匯入時本來就未查證的公開場地維持未查證可以存、之後查證了可以改、也可以再改回未查證
--     - 內容和原本一樣 → PT400（頭尾空白、全形空白、空字串＝null、舊資料頭尾有空白都不算差別）；
--       七個欄位只改其中一個（含清空）都算有改
--     - 成功：七個欄位整份換掉（去頭尾空白、空的存 null）、版本號＋1、來源依確認方式（電話：攤販人生；
--       官方公告：網址主機）、可信度依確認方式、確認時間＝現在；位置、行政區、狀態、示意旗標、別名、簡介沒變；
--       search_norm 跟著名稱與地址；稽核記到管理員；台／臺改自己的名稱可以；別區同名可以；
--       100／200／100／2048 字的上限剛好可以；暫停營業的場地可以改名稱（狀態不變）
--     - 發佈／改回草稿：權限同上；參數錯誤 PT400（含不認得的狀態、暫停營業等不能從這裡設定）；PT404 同上；
--       PT409：版本號不符（含連按兩次）、暫停營業與已結束營業、已經是那個狀態、
--       上層場地沒公開（草稿、已刪除）、還有公開的下層場地、有場地合併到它
--     - 發佈成功：狀態改了、版本號＋1、來源與可信度與確認時間都沒變、沒有新來源、稽核只記狀態（和版本號）、
--       anon 看得到；改回草稿後 anon 看不到；先發佈上層再發佈下層、先改回下層再改回上層都可以；
--       合法性未查證的草稿也能直接發佈，發佈後合法性仍是未查證（20261212000002，ADR-0021）
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列，讓「什麼都沒寫入」的檢查不受讀取權限影響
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
  select s.id from public.data_sources s where s.title = '改場地測試來源'
$$;
-- 測試場地的 id（建立時存在交易設定裡：改名之後還找得到）
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.ven_' || p_key)::uuid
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
  values (p_name, p_point, 'pin', p_status, p_legal, 'public_market', '臺中市東區測試路1號',
          '測試管理委員會', vltest.src(), 'official_confirmed', pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.ven_' || p_key, v::text, true);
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
-- 某列最後一筆稽核（動作、操作者、改了哪些欄位）
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 一份完整的基本資料（預設＝mk_venue 建的內容，只換名稱就是「沒改」）
create function vltest.body(p_name text, p_extra jsonb default '{}') returns jsonb
language sql stable as $$
  select pg_catalog.jsonb_build_object(
    'name', p_name, 'venue_kind', 'public_market', 'legal_basis', 'public_market', 'address', '臺中市東區測試路1號',
    'manager_org', '測試管理委員會', 'website_url', null, 'social_url', null) || p_extra
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_update_error(p_id uuid, p_version int, p_body jsonb, p_method text, p_url text,
                                           p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_update_venue(p_id, p_version, p_body, p_method, p_url);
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
create function vltest.expect_status_error(p_id uuid, p_version int, p_status text,
                                           p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_set_venue_status(p_id, p_version, p_status);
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
-- 測試資料（除了跨區同名的一筆在中區，其他都在東區）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '改場地測試來源');
do $$
begin
  perform vltest.mk_venue('main', '台中改場地測試市場', 'published', 'public_market');
  perform vltest.mk_venue('dup', '臺中改場地同名', 'published', 'public_market');
  perform vltest.mk_venue('other_district', '改場地跨區同名', 'published', 'public_market',
                          'SRID=4326;POINT(120.68178 24.13955)');
  perform vltest.mk_venue('draft', '改場地草稿', 'draft', 'unknown');
  perform vltest.mk_venue('draft2', '改場地草稿二', 'draft', 'public_market');
  perform vltest.mk_venue('legacy_unknown', '改場地匯入未查證', 'published', 'unknown');
  perform vltest.mk_venue('closed', '改場地暫停營業', 'temporarily_closed', 'public_market');
  perform vltest.mk_venue('closed2', '改場地已結束營業', 'permanently_closed', 'public_market');
  perform vltest.mk_venue('deleted', '改場地已刪除', 'draft', 'public_market');
  perform vltest.mk_venue('merge_target', '改場地合併目標', 'published', 'public_market');
  perform vltest.mk_venue('merged', '改場地已合併', 'draft', 'public_market');
  perform vltest.mk_venue('each', '改場地逐欄', 'published', 'public_market');
  perform vltest.mk_venue('ws', '改場地舊資料', 'published', 'public_market');
  perform vltest.mk_venue('pub', '改場地發佈測試', 'draft', 'public_market');
  perform vltest.mk_venue('unknown_pub', '改場地未查證發佈', 'draft', 'unknown');
  perform vltest.mk_venue('parent', '改場地上層', 'draft', 'public_market');
  perform vltest.mk_venue('child', '改場地下層', 'draft', 'public_market');
  -- 發佈過再刪除：「只看是不是草稿、沒看刪除」的寫法會放行
  perform vltest.mk_venue('dead_parent', '改場地已刪除上層', 'published', 'public_market');
  perform vltest.mk_venue('orphan', '改場地孤兒', 'draft', 'public_market');
end
$$;
-- 特殊狀態（超級使用者直接改；trigger 照常檢查）
update public.venues set deleted_at = now(), deleted_reason = '測試'
 where id in (vltest.v('deleted'), vltest.v('dead_parent'));
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');
update public.venues set parent_venue_id = vltest.v('parent') where id = vltest.v('child');
update public.venues set parent_venue_id = vltest.v('dead_parent') where id = vltest.v('orphan');
update public.venues set website_url = 'https://a.example.tw', social_url = 'https://www.facebook.com/a'
 where id = vltest.v('each');
-- 匯入的舊資料：每個文字欄位頭尾都有空白（地址尾巴是全形空白）
update public.venues
   set name = '改場地舊資料 ', address = E'  舊地址\u3000', manager_org = ' 舊單位 ',
       website_url = 'https://old.example.tw ', social_url = 'https://www.facebook.com/old '
 where id = vltest.v('ws');

-- ---------------------------------------------------------------------
-- 結構、權限設定與網址檢查
-- ---------------------------------------------------------------------
do $$
declare
  v_upd constant regprocedure := 'public.admin_update_venue(uuid,integer,jsonb,text,text)'::regprocedure;
  v_st constant regprocedure := 'public.admin_set_venue_status(uuid,integer,text)'::regprocedure;
  v_url constant regprocedure := 'private.is_safe_https_url(text)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_upd), 'admin_update_venue 是 SECURITY DEFINER';
  assert (select p.prosecdef from pg_proc p where p.oid = v_st), 'admin_set_venue_status 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_upd), 'admin_update_venue 固定 search_path';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_st), 'admin_set_venue_status 固定 search_path';
  assert not has_function_privilege('anon', v_upd, 'execute'), 'anon 不可修改場地';
  assert not has_function_privilege('anon', v_st, 'execute'), 'anon 不可發佈或改回草稿';
  assert has_function_privilege('authenticated', v_upd, 'execute') and has_function_privilege('authenticated', v_st, 'execute'),
    'authenticated 可呼叫（函式內再檢查管理員）';
  assert not has_function_privilege('anon', v_url, 'execute') and not has_function_privilege('authenticated', v_url, 'execute'),
    '網址檢查函式只給 admin_* RPC 內部用';
  assert (select 'search_path=""' = any (p.proconfig) and not p.prosecdef and p.provolatile = 'i' from pg_proc p where p.oid = v_url),
    '網址檢查函式固定 search_path、不是 SECURITY DEFINER、不可變';

  assert private.is_safe_https_url('https://www.example.tw'), '一般的 https 網址';
  assert private.is_safe_https_url('HTTPS://Example.TW/a?b=1#c'), '大小寫都可以';
  assert private.is_safe_https_url('https://a.tw:8443/x@y'), '連接埠、路徑裡的 @ 可以';
  assert private.is_safe_https_url('https://a.tw/' || pg_catalog.repeat('x', 2035)), '剛好 2048 字可以';
  assert not private.is_safe_https_url('https://a.tw/' || pg_catalog.repeat('x', 2036)), '2049 字不行';
  assert not private.is_safe_https_url('http://a.tw'), 'http 不行';
  assert not private.is_safe_https_url('https://u:p@a.tw/'), '帳號密碼不行';
  assert not private.is_safe_https_url('https://a.tw/x y'), '半形空白不行';
  assert not private.is_safe_https_url(E'https://a.tw/x\u3000y'), '全形空白不行';
  assert not private.is_safe_https_url(E'https://a.tw/x\u00a0y'), '不換行空白不行';
  assert not private.is_safe_https_url(E'https://a.tw/x\ufeffy'), 'BOM 不行';
  assert not private.is_safe_https_url(E'https://a.tw/\u0007'), '控制字元不行';
  assert not private.is_safe_https_url('https://'), '只有 https:// 不行';
  assert not private.is_safe_https_url('https://-a.tw'), '主機名稱要英數字開頭';
  assert not private.is_safe_https_url('javascript:alert(1)'), 'javascript: 不行';
  assert private.is_safe_https_url(null) is null, 'null 回 null（呼叫端先判斷有沒有填）';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_update_venue(%L, 1, %L, %L)',
    vltest.v('main'), vltest.body('改場地權限測試'), 'phone'), '42501', 'anon 修改場地');
  perform vltest.expect_error(pg_catalog.format('select public.admin_set_venue_status(%L, 1, %L)',
    vltest.v('pub'), 'published'), '42501', 'anon 發佈場地');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_update_error(vltest.v('main'), 1, vltest.body('改場地權限測試'), 'phone', null,
    'PT403', '%管理員%', '一般帳號改場地');
  perform vltest.expect_status_error(vltest.v('pub'), 1, 'published', 'PT403', '%管理員%', '一般帳號發佈');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_update_error(vltest.v('main'), 1, vltest.body('改場地權限測試'), 'phone', null,
    'PT403', '%管理員%', '審核員改場地');
  perform vltest.expect_status_error(vltest.v('pub'), 1, 'published', 'PT403', '%管理員%', '審核員發佈');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_update_error(vltest.v('main'), 1, vltest.body('改場地權限測試'), 'phone', null,
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員改場地');
  perform vltest.expect_status_error(vltest.v('pub'), 1, 'published', 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員發佈');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 修改基本資料：參數錯誤、找不到、衝突（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  m constant uuid := vltest.v('main');
  b constant jsonb := vltest.body('台中改場地測試市場');
  c constant jsonb := vltest.body('台中改場地測試市場') || '{"address":"臺中市東區新路2號"}';  -- 有改的內容
  x constant uuid := pg_catalog.gen_random_uuid();
  v_url text;
begin
  -- 缺 id、缺版本號、不是 JSON 物件、確認方式
  perform vltest.expect_update_error(null, 1, c, 'phone', null, 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_update_error(m, null, c, 'phone', null, 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_update_error(m, 0, c, 'phone', null, 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_update_error(m, 1, null, 'phone', null, 'PT400', '場地資料必須是 JSON 物件', '沒有內容');
  perform vltest.expect_update_error(m, 1, '[]', 'phone', null, 'PT400', '場地資料必須是 JSON 物件', '內容是陣列');
  perform vltest.expect_update_error(m, 1, '"x"', 'phone', null, 'PT400', '場地資料必須是 JSON 物件', '內容是字串');
  perform vltest.expect_update_error(m, 1, c, 'email', null, 'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_update_error(m, 1, c, null, null, 'PT400', '確認方式只能是%', '沒有確認方式');

  -- 先後順序：id → 版本號 → 內容格式 → 確認方式 → 多的欄位 → 缺的欄位 → 欄位內容 → 找場地
  perform vltest.expect_update_error(null, null, null, null, null, 'PT400', '缺少場地 id', '順序：id 最先');
  perform vltest.expect_update_error(m, null, null, null, null, 'PT400', '缺少版本號%', '順序：版本號在內容之前');
  perform vltest.expect_update_error(m, 1, '[]', 'email', null, 'PT400', '場地資料必須是 JSON 物件', '順序：內容格式在確認方式之前');
  perform vltest.expect_update_error(m, 1, c || '{"status":"published"}', 'email', null, 'PT400', '確認方式只能是%',
    '順序：確認方式在欄位之前');
  perform vltest.expect_update_error(m, 1, (c - 'social_url') || '{"status":"x"}', 'phone', null, 'PT400',
    '不允許的欄位：status', '順序：多的欄位在缺的欄位之前');
  perform vltest.expect_update_error(m, 1, (c - 'social_url') || '{"name":""}', 'phone', null, 'PT400', '缺少欄位：social_url%',
    '順序：缺的欄位在欄位內容之前');
  perform vltest.expect_update_error(x, 1, c || '{"name":""}', 'phone', null, 'PT400', '場地名稱要 1 到 100 個字',
    '順序：欄位內容在找場地之前');
  perform vltest.expect_update_error(m, 1, c || '{"name":"", "venue_kind":"x"}', 'phone', null, 'PT400', '場地名稱要%',
    '順序：名稱在類型之前');
  perform vltest.expect_update_error(m, 1, c || '{"venue_kind":"x", "legal_basis":"x"}', 'phone', null, 'PT400', '不認得的場地類型%',
    '順序：類型在合法性之前');
  perform vltest.expect_update_error(m, 1, c || '{"legal_basis":"x", "address":5}', 'phone', null, 'PT400', '不認得的合法性%',
    '順序：合法性在選填欄位之前');
  perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('address', pg_catalog.repeat('址', 201),
    'manager_org', pg_catalog.repeat('單', 101)), 'phone', null, 'PT400', '地址最多 200 字', '順序：地址在管理單位之前');
  perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('manager_org', pg_catalog.repeat('單', 101),
    'website_url', 'http://a.tw'), 'phone', null, 'PT400', '管理單位最多 100 字', '順序：管理單位在網址之前');
  perform vltest.expect_update_error(m, 1, c || '{"website_url":"http://a.tw", "social_url":"http://b.tw"}', 'phone', null,
    'PT400', '官方網站要以 https://%', '順序：官方網站在社群專頁之前');

  -- 不允許的欄位（狀態、示意旗標、可信度、座標都送不進來）與缺欄位
  perform vltest.expect_update_error(m, 1, c || '{"status":"published","is_demo":true}', 'phone', null, 'PT400',
    '不允許的欄位：is_demo, status', '狀態、示意旗標送不進來');
  perform vltest.expect_update_error(m, 1, c || '{"verification_level":"official_confirmed"}', 'phone', null, 'PT400',
    '不允許的欄位：verification_level', '可信度送不進來');
  perform vltest.expect_update_error(m, 1, c || '{"lng":120.7,"lat":24.1}', 'phone', null, 'PT400',
    '不允許的欄位：lat, lng', '座標送不進來');
  perform vltest.expect_update_error(m, 1, c - 'social_url', 'phone', null, 'PT400', '缺少欄位：social_url%', '缺社群專頁');
  perform vltest.expect_update_error(m, 1, c - array['address', 'website_url'], 'phone', null, 'PT400',
    '缺少欄位：address, website_url%', '缺兩個欄位');

  -- 名稱
  perform vltest.expect_update_error(m, 1, c || '{"name":""}', 'phone', null, 'PT400', '場地名稱要 1 到 100 個字', '空名稱');
  perform vltest.expect_update_error(m, 1, c || '{"name":"   "}', 'phone', null, 'PT400', '場地名稱要 1 到 100 個字', '只有空白');
  perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('name', E'\u3000\u3000'), 'phone', null, 'PT400',
    '場地名稱要 1 到 100 個字', '只有全形空白');
  perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('name', pg_catalog.repeat('攤', 101)), 'phone', null,
    'PT400', '場地名稱要 1 到 100 個字', '名稱 101 字');
  perform vltest.expect_update_error(m, 1, c || '{"name":5}', 'phone', null, 'PT400', '場地名稱要 1 到 100 個字', '名稱不是文字');
  perform vltest.expect_update_error(m, 1, c || '{"name":null}', 'phone', null, 'PT400', '場地名稱要 1 到 100 個字', '名稱是 null');

  -- 類型、合法性
  perform vltest.expect_update_error(m, 1, c || '{"venue_kind":"market"}', 'phone', null, 'PT400', '不認得的場地類型：market',
    '不認得的類型');
  perform vltest.expect_update_error(m, 1, c || '{"venue_kind":null}', 'phone', null, 'PT400', '請選場地類型', '沒選類型');
  perform vltest.expect_update_error(m, 1, c || '{"venue_kind":1}', 'phone', null, 'PT400', '請選場地類型', '類型不是文字');
  perform vltest.expect_update_error(m, 1, c || '{"legal_basis":"legal"}', 'phone', null, 'PT400', '不認得的合法性依據：legal',
    '不認得的合法性');
  perform vltest.expect_update_error(m, 1, c || '{"legal_basis":null}', 'phone', null, 'PT400', '請選合法性依據', '沒選合法性');

  -- 選填的文字欄位
  perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('address', pg_catalog.repeat('址', 201)), 'phone', null,
    'PT400', '地址最多 200 字', '地址 201 字');
  perform vltest.expect_update_error(m, 1, c || '{"address":5}', 'phone', null, 'PT400', '地址必須是文字', '地址是數字');
  perform vltest.expect_update_error(m, 1, c || '{"address":{}}', 'phone', null, 'PT400', '地址必須是文字', '地址是物件');
  perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('manager_org', pg_catalog.repeat('單', 101)), 'phone',
    null, 'PT400', '管理單位最多 100 字', '管理單位 101 字');
  perform vltest.expect_update_error(m, 1, c || '{"manager_org":true}', 'phone', null, 'PT400', '管理單位必須是文字', '管理單位是布林');
  perform vltest.expect_update_error(m, 1, c || '{"website_url":7}', 'phone', null, 'PT400', '官方網站必須是文字', '官方網站是數字');
  perform vltest.expect_update_error(m, 1, c || '{"social_url":[]}', 'phone', null, 'PT400', '社群專頁必須是文字', '社群專頁是陣列');

  -- 網址
  foreach v_url in array array[
    'http://a.tw', 'https://u:p@a.tw/', 'https://a.tw/x y', E'https://a.tw/x\u3000y', E'https://a.tw/x\u00a0y',
    E'https://a.tw/\u0007', 'https://', 'https://-a.tw', 'javascript:alert(1)', 'https://a.tw/' || pg_catalog.repeat('x', 2036)
  ] loop
    perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('website_url', v_url), 'phone', null, 'PT400',
      '官方網站要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字', '官方網站：' || pg_catalog.left(v_url, 30));
  end loop;
  perform vltest.expect_update_error(m, 1, c || '{"social_url":"http://www.facebook.com/x"}', 'phone', null, 'PT400',
    '社群專頁要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字', '社群專頁：http');
  perform vltest.expect_update_error(m, 1, c || pg_catalog.jsonb_build_object('social_url', E'https://www.facebook.com/x\ufeffy'),
    'phone', null, 'PT400', '社群專頁要以 https://%', '社群專頁：中間有 BOM（頭尾的會被去掉）');

  -- 公告網址（create_staff_source；在鎖住場地之後才檢查，一樣什麼都沒寫入）
  perform vltest.expect_update_error(m, 1, c, 'official_notice', null, 'PT400', '選「官方公告」時要附上公告網址', '官方公告沒附網址');
  perform vltest.expect_update_error(m, 1, c, 'official_notice', 'http://www.taichung.gov.tw', 'PT400', '公告網址要以 https://%',
    '公告網址不是 https');

  -- 找不到
  perform vltest.expect_update_error(x, 1, c, 'phone', null, 'PT404', '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_update_error(vltest.v('deleted'), 99, vltest.body('改場地已刪除', '{"address":"新"}'), 'phone', null,
    'PT404', '找不到這個場地%', '場地已刪除（順序：找不到在版本號之前）');
  perform vltest.expect_update_error(vltest.v('merged'), vltest.ver('merged'), vltest.body('改場地已合併', '{"address":"新"}'),
    'phone', null, 'PT404', '找不到這個場地%', '場地已合併');

  -- 版本號
  perform vltest.expect_update_error(m, 2, c, 'phone', null, 'PT409',
    '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改', '版本號不符');
  perform vltest.expect_update_error(m, 2, b || '{"legal_basis":"unknown"}', 'phone', null, 'PT409', '這個場地在你打開之後被改過了%',
    '版本號不符（改成未查證也一樣先擋版本號）');
  -- 已公開的場地改回未查證：20261212000002 起可以（ADR-0021），成功案例在後面「合法性改回未查證」段

  -- 內容和原本一樣
  perform vltest.expect_update_error(m, 1, b, 'phone', null, 'PT400',
    '內容和原本一樣，沒有要改的地方；資料仍正確請用「確認資料仍正確」', '內容沒改');
  perform vltest.expect_update_error(m, 1, pg_catalog.jsonb_build_object(
    'name', E'\u3000台中改場地測試市場 ', 'venue_kind', 'public_market', 'legal_basis', 'public_market',
    'address', E'\t臺中市東區測試路1號\n', 'manager_org', E'測試管理委員會\u3000', 'website_url', '', 'social_url', '   '),
    'phone', null, 'PT400', '內容和原本一樣%', '只差頭尾空白、空字串＝沒填');
  perform vltest.expect_update_error(m, 1, b, 'official_notice', null, 'PT400', '內容和原本一樣%',
    '順序：內容沒改在公告網址之前');
  perform vltest.expect_update_error(vltest.v('ws'), vltest.ver('ws'), pg_catalog.jsonb_build_object(
    'name', '改場地舊資料', 'venue_kind', 'public_market', 'legal_basis', 'public_market', 'address', '舊地址',
    'manager_org', '舊單位', 'website_url', 'https://old.example.tw', 'social_url', 'https://www.facebook.com/old'),
    'phone', null, 'PT400', '內容和原本一樣%', '舊資料頭尾有空白不算差別');
  perform vltest.expect_update_error(vltest.v('each'), vltest.ver('each'), vltest.body('改場地逐欄',
    '{"website_url":"https://a.example.tw","social_url":"https://www.facebook.com/a"}'), 'phone', null, 'PT400', '內容和原本一樣%',
    '網址都有填的場地內容沒改');

  -- 同一區同名（正規化後：台／臺、中間空白都一樣）
  perform vltest.expect_update_error(m, 1, b || '{"name":"臺中改場地同名"}', 'phone', null, 'PT409',
    '同一區已經有同名的場地「臺中改場地同名」，請換一個名稱，或確認是不是同一個地方建了兩筆', '同區同名');
  perform vltest.expect_update_error(m, 1, b || '{"name":"台中改場地同名"}', 'phone', null, 'PT409',
    '同一區已經有同名的場地「台中改場地同名」%', '同區同名（台／臺）');
  perform vltest.expect_update_error(m, 1, b || '{"name":"台中 改場地同名"}', 'phone', null, 'PT409',
    '同一區已經有同名的場地%', '同區同名（中間有空白）');
end
$$;

-- ---------------------------------------------------------------------
-- 修改基本資料：成功
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('main'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  -- 七個欄位都改（頭尾空白去掉；台／臺改自己的名稱不算同名）；電話確認
  v_res := public.admin_update_venue(m, 1, pg_catalog.jsonb_build_object(
    'name', E'\u3000臺中改場地測試市場\u3000', 'venue_kind', 'night_market', 'legal_basis', 'licensed_night_market',
    'address', ' 臺中市東區新路2號 ', 'manager_org', E'新自治會\t', 'website_url', ' https://www.example.tw/market ',
    'social_url', 'https://www.facebook.com/example'), 'phone', null);
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id', '回傳場地 id 與代碼';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res ->> 'name' = '臺中改場地測試市場', '名稱去頭尾空白（含全形空白）；台／臺改自己的名稱可以';
  assert v_res ->> 'venue_kind' = 'night_market' and v_res ->> 'legal_basis' = 'licensed_night_market', '類型、合法性';
  assert v_res ->> 'address' = '臺中市東區新路2號' and v_res ->> 'manager_org' = '新自治會', '地址、管理單位去頭尾空白';
  assert v_res ->> 'website_url' = 'https://www.example.tw/market'
     and v_res ->> 'social_url' = 'https://www.facebook.com/example', '網址去頭尾空白';
  assert v_res ->> 'status' = 'published' and v_res ->> 'district_code' = '66000020' and v_res ->> 'district_name' = '東區',
    '狀態與行政區不變，回傳區名';
  assert v_res ->> 'verification_level' = 'staff_verified', '電話確認＝本站確認（原本是官方確認）';
  assert (v_res ->> 'verified_at')::timestamptz = pg_catalog.now(), '確認時間＝現在';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'phone_call' and v_src ->> 'title' = '攤販人生' and v_src -> 'url' = 'null'::jsonb,
    '依確認方式建立來源';
  assert vltest.n_sources() = v_n + 1, '只建立一個來源';
  v_row := vltest.row_of('public.venues', m);
  assert v_row ->> 'name' = '臺中改場地測試市場' and v_row ->> 'source_id' = v_res ->> 'source_id', '寫入場地';
  assert v_row -> 'location' = v_before -> 'location' and v_row -> 'district_code' = v_before -> 'district_code'
     and v_row -> 'district_source' = v_before -> 'district_source' and v_row -> 'needs_review' = v_before -> 'needs_review',
    '位置與行政區不變';
  assert v_row -> 'status' = v_before -> 'status' and v_row -> 'is_demo' = v_before -> 'is_demo'
     and v_row -> 'aliases' = v_before -> 'aliases' and v_row -> 'description' = v_before -> 'description'
     and v_row -> 'contact_phone' = v_before -> 'contact_phone', '狀態、示意旗標、別名、簡介、電話不變';
  assert v_row ->> 'search_norm' = public.normalize_zh('臺中改場地測試市場') || '|' || public.normalize_zh('臺中市東區新路2號'),
    'search_norm 跟著名稱與地址';
  v_audit := vltest.last_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['address', 'legal_basis', 'manager_org', 'name', 'social_url', 'source_id', 'venue_kind',
                        'verification_level', 'verified_at', 'version', 'website_url'], '稽核只記改了的欄位：' || v_keys::text;

  -- 連按兩次（舊版本號）、同樣內容再送一次（新版本號）
  perform vltest.expect_update_error(m, 1, v_res - array['id', 'short_id', 'version', 'status', 'district_code', 'district_name',
    'source_id', 'verification_level', 'verified_at'], 'phone', null, 'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_update_error(m, 2, v_res - array['id', 'short_id', 'version', 'status', 'district_code', 'district_name',
    'source_id', 'verification_level', 'verified_at'], 'phone', null, 'PT400', '內容和原本一樣%', '改好之後內容一樣');

  -- 官方公告：清空選填欄位（null、空字串、只有空白都存成 null）
  v_res := public.admin_update_venue(m, 2, pg_catalog.jsonb_build_object(
    'name', '臺中改場地測試市場', 'venue_kind', 'night_market', 'legal_basis', 'licensed_night_market',
    'address', null, 'manager_org', '', 'website_url', null, 'social_url', '  '),
    'official_notice', ' https://www.taichung.gov.tw/notice/1 ');
  assert (v_res ->> 'version')::int = 3, '版本號再＋1';
  assert v_res -> 'address' = 'null'::jsonb and v_res -> 'manager_org' = 'null'::jsonb
     and v_res -> 'website_url' = 'null'::jsonb and v_res -> 'social_url' = 'null'::jsonb, '清空的欄位存成 null';
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告＝官方確認';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'title' = 'www.taichung.gov.tw'
     and v_src ->> 'url' = 'https://www.taichung.gov.tw/notice/1', '官方公告的來源記網址';
  assert vltest.row_of('public.venues', m) ->> 'search_norm' = public.normalize_zh('臺中改場地測試市場'),
    '地址清空後 search_norm 只剩名稱';

  -- 別區有同名的場地可以
  v_res := public.admin_update_venue(m, 3, vltest.body('改場地跨區同名',
    '{"venue_kind":"night_market","legal_basis":"licensed_night_market","address":null,"manager_org":null}'), 'onsite', null);
  assert v_res ->> 'name' = '改場地跨區同名' and (v_res ->> 'version')::int = 4, '別區同名可以';

  -- 上限剛好可以（名稱前後的空白不算字數）
  v_res := public.admin_update_venue(m, 4, pg_catalog.jsonb_build_object(
    'name', ' ' || pg_catalog.repeat('攤', 100) || ' ', 'venue_kind', 'night_market', 'legal_basis', 'licensed_night_market',
    'address', pg_catalog.repeat('址', 200), 'manager_org', pg_catalog.repeat('單', 100),
    'website_url', 'https://a.tw/' || pg_catalog.repeat('x', 2035), 'social_url', 'https://b.tw/' || pg_catalog.repeat('y', 2035)),
    'onsite', null);
  assert pg_catalog.char_length(v_res ->> 'name') = 100 and pg_catalog.char_length(v_res ->> 'address') = 200
     and pg_catalog.char_length(v_res ->> 'manager_org') = 100 and pg_catalog.char_length(v_res ->> 'website_url') = 2048
     and pg_catalog.char_length(v_res ->> 'social_url') = 2048, '名稱 100、地址 200、管理單位 100、網址 2048 字剛好可以';
end
$$;

do $$
declare
  e jsonb := vltest.body('改場地逐欄', '{"website_url":"https://a.example.tw","social_url":"https://www.facebook.com/a"}');
  v_change jsonb;
  v_ver int := vltest.ver('each');
  v_res jsonb;
begin
  -- 草稿：合法性可以維持未查證、也可以改回未查證
  v_res := public.admin_update_venue(vltest.v('draft'), vltest.ver('draft'),
    vltest.body('改場地草稿', '{"venue_kind":"fair_ground","legal_basis":"unknown"}'), 'phone', null);
  assert v_res ->> 'status' = 'draft' and v_res ->> 'venue_kind' = 'fair_ground' and v_res ->> 'legal_basis' = 'unknown',
    '草稿可以維持未查證';
  v_res := public.admin_update_venue(vltest.v('draft2'), vltest.ver('draft2'),
    vltest.body('改場地草稿二', '{"legal_basis":"unknown"}'), 'phone', null);
  assert v_res ->> 'legal_basis' = 'unknown', '草稿可以改回未查證';

  -- 匯入時本來就未查證的公開場地：維持未查證可以存；查證之後可以改；也可以再改回未查證（ADR-0021）
  v_res := public.admin_update_venue(vltest.v('legacy_unknown'), vltest.ver('legacy_unknown'),
    vltest.body('改場地匯入未查證', '{"legal_basis":"unknown","address":"臺中市東區測試路3號"}'), 'phone', null);
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'address' = '臺中市東區測試路3號', '未查證的公開場地維持未查證可以改地址';
  v_res := public.admin_update_venue(vltest.v('legacy_unknown'), vltest.ver('legacy_unknown'),
    vltest.body('改場地匯入未查證', '{"legal_basis":"vendor_zone","address":"臺中市東區測試路3號"}'), 'phone', null);
  assert v_res ->> 'legal_basis' = 'vendor_zone' and v_res ->> 'status' = 'published', '查證之後可以改合法性';
  v_res := public.admin_update_venue(vltest.v('legacy_unknown'), vltest.ver('legacy_unknown'),
    vltest.body('改場地匯入未查證', '{"legal_basis":"unknown","address":"臺中市東區測試路3號"}'), 'phone', null);
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'status' = 'published', '查證過的公開場地可以再改回未查證，狀態不變';

  -- 合法性改回未查證：已發佈（連同其他欄位）、暫停營業都可以，狀態不變（20261212000002，ADR-0021）
  v_res := public.admin_update_venue(vltest.v('dup'), vltest.ver('dup'),
    vltest.body('臺中改場地同名', '{"legal_basis":"unknown","address":"臺中市東區測試路5號"}'), 'phone', null);
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'address' = '臺中市東區測試路5號' and v_res ->> 'status' = 'published',
    '已發佈改回未查證（連同其他欄位），仍是已發佈';
  v_res := public.admin_update_venue(vltest.v('closed'), vltest.ver('closed'),
    vltest.body('改場地暫停營業', '{"legal_basis":"unknown"}'), 'phone', null);
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'status' = 'temporarily_closed', '暫停營業改回未查證，仍是暫停營業';

  -- 暫停營業的場地可以改名稱，狀態不變
  v_res := public.admin_update_venue(vltest.v('closed'), vltest.ver('closed'), vltest.body('改場地暫停營業（新）'), 'phone', null);
  assert v_res ->> 'name' = '改場地暫停營業（新）' and v_res ->> 'status' = 'temporarily_closed', '暫停營業的場地可以改名稱';

  -- 舊資料：改其中一欄，其他欄位一起去掉頭尾空白
  v_res := public.admin_update_venue(vltest.v('ws'), vltest.ver('ws'), pg_catalog.jsonb_build_object(
    'name', '改場地舊資料', 'venue_kind', 'public_market', 'legal_basis', 'public_market', 'address', '舊地址',
    'manager_org', '新單位', 'website_url', 'https://old.example.tw', 'social_url', 'https://www.facebook.com/old'), 'phone', null);
  assert v_res ->> 'name' = '改場地舊資料' and v_res ->> 'address' = '舊地址' and v_res ->> 'manager_org' = '新單位'
     and v_res ->> 'website_url' = 'https://old.example.tw' and v_res ->> 'social_url' = 'https://www.facebook.com/old',
    '舊資料的頭尾空白一起整理掉';

  -- 七個欄位只改一個（含清空）都算有改
  foreach v_change in array array[
    '{"name":"改場地逐欄二"}', '{"venue_kind":"temple"}', '{"legal_basis":"vendor_zone"}', '{"address":"臺中市東區測試路2號"}',
    '{"manager_org":"測試自治會"}', '{"website_url":"https://b.example.tw"}', '{"social_url":"https://www.facebook.com/b"}',
    '{"address":null}', '{"social_url":null}'
  ]::jsonb[] loop
    e := e || v_change;
    v_res := public.admin_update_venue(vltest.v('each'), v_ver, e, 'onsite', null);
    assert (v_res ->> 'version')::int = v_ver + 1, '只改 ' || v_change::text || ' 也算有改';
    v_ver := v_ver + 1;
  end loop;
  assert v_res ->> 'name' = '改場地逐欄二' and v_res ->> 'venue_kind' = 'temple' and v_res ->> 'legal_basis' = 'vendor_zone'
     and v_res -> 'address' = 'null'::jsonb and v_res ->> 'manager_org' = '測試自治會'
     and v_res ->> 'website_url' = 'https://b.example.tw' and v_res -> 'social_url' = 'null'::jsonb, '逐欄修改的結果';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 發佈／改回草稿：參數錯誤、找不到、衝突（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  p constant uuid := vltest.v('pub');
  v_status text;
begin
  perform vltest.expect_status_error(null, 1, 'published', 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_status_error(null, null, null, 'PT400', '缺少場地 id', '順序：id 最先');
  perform vltest.expect_status_error(p, null, 'published', 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_status_error(p, 0, 'published', 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_status_error(p, null, 'x', 'PT400', '缺少版本號%', '順序：版本號在狀態之前');
  foreach v_status in array array['merged', 'temporarily_closed', 'permanently_closed', 'PUBLISHED', ''] loop
    perform vltest.expect_status_error(p, 1, v_status, 'PT400', '狀態只能是草稿（draft）或發佈（published）',
      '不認得或不能從這裡設定的狀態：' || v_status);
  end loop;
  perform vltest.expect_status_error(p, 1, null, 'PT400', '狀態只能是%', '沒有狀態');
  perform vltest.expect_status_error(pg_catalog.gen_random_uuid(), 1, 'published', 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_status_error(vltest.v('deleted'), 99, 'published', 'PT404', '找不到這個場地%',
    '場地已刪除（順序：找不到在版本號之前）');
  perform vltest.expect_status_error(vltest.v('merged'), vltest.ver('merged'), 'draft', 'PT404', '找不到這個場地%', '場地已合併');
  perform vltest.expect_status_error(p, 5, 'published', 'PT409',
    '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改', '版本號不符');
  perform vltest.expect_status_error(vltest.v('closed'), 99, 'published', 'PT409', '這個場地在你打開之後被改過了%',
    '順序：版本號在暫停營業之前');
  perform vltest.expect_status_error(vltest.v('closed'), vltest.ver('closed'), 'published', 'PT409',
    '這個場地目前是「暫停營業」，不能在這裡改成草稿或發佈（要恢復營業請找 Claude）', '暫停營業不能發佈');
  perform vltest.expect_status_error(vltest.v('closed'), vltest.ver('closed'), 'draft', 'PT409', '這個場地目前是「暫停營業」%',
    '暫停營業不能改回草稿');
  perform vltest.expect_status_error(vltest.v('closed2'), vltest.ver('closed2'), 'draft', 'PT409', '這個場地目前是「已結束營業」%',
    '已結束營業不能改回草稿');
  perform vltest.expect_status_error(p, 1, 'draft', 'PT409', '這個場地已經是草稿了', '已經是草稿');
  perform vltest.expect_status_error(vltest.v('dup'), vltest.ver('dup'), 'published', 'PT409', '這個場地已經是已發佈了', '已經發佈');
  perform vltest.expect_status_error(vltest.v('child'), vltest.ver('child'), 'published', 'PT409',
    '這個場地屬於「改場地上層」（代碼 %），那個場地還沒公開；請先發佈它（已刪除的話請找 Claude）', '上層是草稿');
  perform vltest.expect_status_error(vltest.v('orphan'), vltest.ver('orphan'), 'published', 'PT409',
    '這個場地屬於「改場地已刪除上層」%', '上層已刪除');
  perform vltest.expect_status_error(vltest.v('merge_target'), vltest.ver('merge_target'), 'draft', 'PT409',
    '場地「改場地已合併」（代碼 %）已經合併到這個場地，不能改回草稿（要處理請找 Claude）', '有場地合併到它');
end
$$;

-- 發佈成功：只改狀態
do $$
declare
  p constant uuid := vltest.v('pub');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('pub'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  v_res := public.admin_set_venue_status(p, 1, 'published');
  assert v_res ->> 'id' = p::text and v_res ->> 'short_id' = v_before ->> 'short_id' and v_res ->> 'name' = '改場地發佈測試',
    '回傳場地 id、代碼、名稱';
  assert v_res ->> 'status' = 'published' and (v_res ->> 'version')::int = 2, '發佈：狀態改了、版本號＋1';
  v_row := vltest.row_of('public.venues', p);
  assert v_row ->> 'status' = 'published', '寫入狀態';
  assert v_row -> 'verified_at' = v_before -> 'verified_at' and v_row -> 'source_id' = v_before -> 'source_id'
     and v_row -> 'verification_level' = v_before -> 'verification_level', '發佈不是確認資料：來源、可信度、確認時間不變';
  assert vltest.n_sources() = v_n, '發佈不建立來源';
  v_audit := vltest.last_audit('venues', p);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['status', 'version'], '稽核只記狀態與版本號：' || v_keys::text;
  perform vltest.expect_status_error(p, 1, 'published', 'PT409', '這個場地在你打開之後被改過了%', '連按兩次發佈');
  perform vltest.expect_status_error(p, 2, 'published', 'PT409', '這個場地已經是已發佈了', '發佈之後再發佈');

  -- 合法性未查證的草稿可以直接發佈，發佈不會改合法性（20261212000002，ADR-0021）
  v_res := public.admin_set_venue_status(vltest.v('unknown_pub'), vltest.ver('unknown_pub'), 'published');
  assert v_res ->> 'status' = 'published', '未查證的草稿可以直接發佈';
  assert vltest.row_of('public.venues', vltest.v('unknown_pub')) ->> 'legal_basis' = 'unknown', '發佈後合法性仍是未查證';

  -- 上層與下層：先發佈上層再發佈下層；改回草稿要先下層再上層
  v_res := public.admin_set_venue_status(vltest.v('parent'), vltest.ver('parent'), 'published');
  v_res := public.admin_set_venue_status(vltest.v('child'), vltest.ver('child'), 'published');
  assert v_res ->> 'status' = 'published', '上層發佈後下層可以發佈';
  perform vltest.expect_status_error(vltest.v('parent'), vltest.ver('parent'), 'draft', 'PT409',
    '還有公開的場地「改場地下層」（代碼 %）屬於這個場地；請先把它改回草稿', '還有公開的下層');
  v_res := public.admin_set_venue_status(vltest.v('child'), vltest.ver('child'), 'draft');
  v_res := public.admin_set_venue_status(vltest.v('parent'), vltest.ver('parent'), 'draft');
  assert v_res ->> 'status' = 'draft', '下層改回草稿後上層可以改回草稿';
end
$$;
reset role;

-- anon：發佈的看得到、改過的名稱看得到；草稿看不到
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select v.name from public.venues v where v.id = vltest.v('main')) = pg_catalog.repeat('攤', 100),
    'anon 看得到已發佈場地改過的名稱';
  assert (select pg_catalog.count(*) from public.venues v where v.id = vltest.v('pub')) = 1, 'anon 看得到剛發佈的場地';
  assert (select pg_catalog.count(*) from public.venues v where v.id in (vltest.v('draft'), vltest.v('parent'))) = 0,
    'anon 看不到草稿（含改回草稿的）';
end
$$;
reset role;

-- 改回草稿：anon 就看不到了
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_set_venue_status(vltest.v('pub'), 2, 'draft');
  assert v_res ->> 'status' = 'draft' and (v_res ->> 'version')::int = 3, '改回草稿：狀態、版本號＋1';
  perform vltest.expect_status_error(vltest.v('pub'), 3, 'draft', 'PT409', '這個場地已經是草稿了', '改回草稿之後再改回草稿');
end
$$;
reset role;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.venues v where v.id = vltest.v('pub')) = 0, 'anon 看不到改回草稿的場地';
end
$$;
reset role;

rollback;
\o
