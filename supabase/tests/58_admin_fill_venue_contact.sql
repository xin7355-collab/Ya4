-- =====================================================================
-- 測試 58：寫入包補管理單位與電話 admin_fill_venue_contact（20261225000001，ADR-0017 補充二十九）
--   - 結構：SECURITY DEFINER、固定 search_path；anon／public 不能執行，authenticated 可呼叫（函式內再檢查管理員）
--   - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入（全 null 也一樣先擋權限）
--   - 參數錯誤 → PT400，什麼都沒寫入：場地 id、版本號、內容（型別、多的欄位、不是文字）、管理單位（沒寫、太長、換行）、
--     電話（看不懂、兩支、手機）；檢查的先後順序（內容在找場地之前、找不到在版本號之前、版本號在狀態之前、狀態在可信度
--     之前、可信度在「和現有的不一樣」之前）
--   - PT404：場地不存在、已刪除、已合併；PT409：版本號不符、已歇業、有人查證過、已經有不同的管理單位或電話；
--     已經都有了（沒有要補的）→ PT400
--   - 成功：兩個都補、只補電話、只補管理單位、草稿、暫停營業、原本只有空白的；電話存成統一寫法；已經有的字一個都不動；
--     可信度、確認時間、資料來源、狀態、名稱、位置都不動；稽核只記改了的欄位，記到管理員
--   - 補了之後：anon 從場地頁讀的 view 看得到管理單位與電話
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
-- ---------------------------------------------------------------------
create function vltest.fc(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.fc_' || p_key)::uuid
$$;
-- 彰化縣的場地（位置取第一個區的代表點，一定在區界內）；可信度預設待驗證、沒有確認時間（Claude 寫入的樣子）
create function vltest.fc_venue(p_key text, p_name text, p_org text, p_phone text,
                                p_status public.venue_status default 'published',
                                p_level public.verification_level default 'unverified')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, aliases, address, location, location_method, status, legal_basis, venue_kind,
                             manager_org, contact_phone, source_id, verification_level, verified_at)
  values (p_name, array[p_name || '別名'], '彰化縣測試鄉測試路1號',
          (select d.centroid from public.districts d where d.county_code = '10007' order by d.code limit 1),
          'pin', p_status, 'public_market', 'public_market', p_org, p_phone,
          (select s.id from public.data_sources s where s.title = '補電話測試場地來源'), p_level,
          case when p_level = 'unverified' then null else pg_catalog.now() - interval '30 days' end)
  returning id into v;
  perform pg_catalog.set_config('vltest.fc_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.fc_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = p_id
$$;
create function vltest.fc_ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.fc(p_key)
$$;
create function vltest.fc_audit(p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = 'venues' and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.fc_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_fc_error(p_id uuid, p_version int, p_contact jsonb, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.fc_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_fill_venue_contact(p_id, p_version, p_contact);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.fc_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料：彰化縣的場地
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '補電話測試場地來源');
do $$
begin
  perform vltest.fc_venue('main', '補電話測試市場', null, null);
  perform vltest.fc_venue('org_only', '補電話只有單位', '台中市測試公所', null);
  perform vltest.fc_venue('phone_only', '補電話只有電話', null, '04-722-2151');
  perform vltest.fc_venue('no_phone', '補電話沒有電話可補', null, null);
  perform vltest.fc_venue('blank', '補電話只有空白', '　 ', null);
  perform vltest.fc_venue('both', '補電話都有了', '測試鄉公所', '04-822-1111');
  perform vltest.fc_venue('draft', '補電話草稿', null, null, 'draft');
  perform vltest.fc_venue('paused', '補電話暫停營業', null, null, 'temporarily_closed');
  perform vltest.fc_venue('closed', '補電話已歇業', null, null, 'permanently_closed');
  perform vltest.fc_venue('verified', '補電話官方確認', '別的單位', null, 'published', 'official_confirmed');
  perform vltest.fc_venue('staff', '補電話本站查證', null, null, 'published', 'staff_verified');
  perform vltest.fc_venue('community', '補電話使用者回報', null, null, 'published', 'community_reported');
  perform vltest.fc_venue('merged', '補電話已合併', null, null);
  perform vltest.fc_venue('deleted', '補電話已刪除', null, null);
end
$$;
update public.venues set status = 'merged', merged_into_id = vltest.fc('main') where id = vltest.fc('merged');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.fc('deleted');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_fill_venue_contact(uuid,integer,jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_fill_venue_contact 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), '固定 search_path';
  assert (select p.provolatile from pg_proc p where p.oid = v_fn) = 'v', '會寫資料（volatile，測試 46 的稽核情境會檢查）';
  assert not has_function_privilege('anon', v_fn, 'execute') and not has_function_privilege('public', v_fn, 'execute'),
    'anon／public 不能補電話';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

-- ---------------------------------------------------------------------
-- 權限：沒有權限的人什麼都寫不進去（全 null 參數也一樣先擋權限）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select public.admin_fill_venue_contact(null, null, null)', '42501', 'anon 補電話');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_fc_error(null, null, null, 'PT403', '需要管理員權限%', '一般帳號（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_fc_error(null, null, null, 'PT403', '需要管理員權限%', '審核員（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_fc_error(null, null, null, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（全 null）');
  perform vltest.expect_fc_error(vltest.fc('main'), 1, '{"manager_org":"測試鄉公所","contact_phone":"04-8221111"}',
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（參數都對）');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：參數錯誤、找不到、版本號、狀態、可信度、和現有的不一樣
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  m constant uuid := vltest.fc('main');
  v_ghost constant uuid := '00000000-0000-4000-8000-0000000000ac';
  ok constant jsonb := '{"manager_org":"測試鄉公所","contact_phone":"04-8221111"}';
  v_bad text;
begin
  -- 場地 id、版本號
  perform vltest.expect_fc_error(null, 1, ok, 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_fc_error(m, null, ok, 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_fc_error(m, 0, ok, 'PT400', '缺少版本號%', '版本號 0');
  -- 內容：型別與欄位
  perform vltest.expect_fc_error(m, 1, null, 'PT400', '缺少管理單位與電話', '沒有內容');
  perform vltest.expect_fc_error(m, 1, 'null'::jsonb, 'PT400', '缺少管理單位與電話', '內容是 JSON null');
  perform vltest.expect_fc_error(m, 1, pg_catalog.jsonb_build_array(ok), 'PT400', '缺少管理單位與電話', '內容是陣列');
  perform vltest.expect_fc_error(m, 1, ok || '{"website_url":"x","address":"y"}', 'PT400', '不收這些欄位：address, website_url',
    '多的欄位');
  perform vltest.expect_fc_error(m, 1, ok || '{"contact_phone":48221111}', 'PT400', '管理單位與電話都要是文字', '電話是數字');
  perform vltest.expect_fc_error(m, 1, ok || '{"manager_org":["測試鄉公所"]}', 'PT400', '管理單位與電話都要是文字', '管理單位是陣列');
  -- 管理單位
  perform vltest.expect_fc_error(m, 1, ok - 'manager_org', 'PT400', '請填管理單位%', '沒有管理單位');
  perform vltest.expect_fc_error(m, 1, ok || '{"manager_org":null}', 'PT400', '請填管理單位%', '管理單位是 null');
  perform vltest.expect_fc_error(m, 1, ok || '{"manager_org":"　 "}', 'PT400', '請填管理單位%', '管理單位只有空白');
  perform vltest.expect_fc_error(m, 1, ok || pg_catalog.jsonb_build_object('manager_org', pg_catalog.repeat('所', 101)), 'PT400',
    '管理單位不能超過 100 字%', '管理單位 101 字');
  perform vltest.expect_fc_error(m, 1, ok || pg_catalog.jsonb_build_object('manager_org', E'測試\n公所'), 'PT400',
    '%不能有換行等控制字元', '管理單位有換行');
  -- 電話：看不懂的（訊息和「修改基本資料」相同，共用案例在測試 66）、手機
  perform vltest.expect_fc_error(m, 1, ok || '{"contact_phone":"請洽管理室"}', 'PT400', '電話看不懂%', '電話是說明文字');
  perform vltest.expect_fc_error(m, 1, ok || '{"contact_phone":"04-8221111、04-8221112"}', 'PT400', '電話只能填一支%', '兩支電話');
  foreach v_bad in array array['0912-345-678', '0912345678', '（０９１２）３４５６７８', '0912-345-678#5'] loop
    perform vltest.expect_fc_error(m, 1, ok || pg_catalog.jsonb_build_object('contact_phone', v_bad), 'PT400',
      '這裡不收手機號碼%', '手機：' || v_bad);
  end loop;
  -- 先後順序：id 先於版本號；版本號先於內容；內容先於找場地
  perform vltest.expect_fc_error(null, null, null, 'PT400', '缺少場地 id', '順序：缺 id 最先');
  perform vltest.expect_fc_error(m, null, null, 'PT400', '缺少版本號%', '順序：版本號先於內容');
  perform vltest.expect_fc_error(v_ghost, 1, ok - 'manager_org', 'PT400', '請填管理單位%', '順序：內容先於找場地');

  -- 找不到（在版本號之前）
  perform vltest.expect_fc_error(v_ghost, 1, ok, 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_fc_error(vltest.fc('deleted'), 99, ok, 'PT404', '找不到這個場地%', '已刪除的場地（版本號也不對）');
  perform vltest.expect_fc_error(vltest.fc('merged'), 99, ok, 'PT404', '找不到這個場地%', '已合併的場地（版本號也不對）');
  -- 版本號（在狀態之前）
  perform vltest.expect_fc_error(m, 2, ok, 'PT409', '這個場地在你打開之後被改過了%', '版本號不符');
  perform vltest.expect_fc_error(vltest.fc('closed'), 99, ok, 'PT409', '這個場地在你打開之後被改過了%', '順序：版本號先於狀態');
  -- 狀態
  perform vltest.expect_fc_error(vltest.fc('closed'), vltest.fc_ver('closed'), ok, 'PT409', '這個場地已經是「已歇業」了%', '已歇業');
  -- 有人查證過（官方確認、本站查證、使用者回報）；官方確認那個的管理單位也不一樣：先看可信度
  foreach v_bad in array array['verified', 'staff', 'community'] loop
    perform vltest.expect_fc_error(vltest.fc(v_bad), vltest.fc_ver(v_bad), ok, 'PT409',
      '這個場地有人查證過，不能只照資料補%', '有人查證過：' || v_bad);
  end loop;
  -- 和現有的不一樣：整筆不寫（另一欄是空白的也不補）
  perform vltest.expect_fc_error(vltest.fc('org_only'), 1, ok, 'PT409', '這個場地已經有不同的管理單位%', '管理單位不一樣');
  perform vltest.expect_fc_error(vltest.fc('phone_only'), 1, ok, 'PT409', '這個場地已經有不同的電話%', '電話不一樣');
  perform vltest.expect_fc_error(vltest.fc('both'), 1, ok || '{"contact_phone":"04-8221111#9"}', 'PT409',
    '這個場地已經有不同的電話%', '電話多了分機也算不一樣');
  -- 沒有要補的
  perform vltest.expect_fc_error(vltest.fc('both'), 1, ok, 'PT400', '管理單位和電話都已經有了，沒有要補的', '兩個都有了');
  perform vltest.expect_fc_error(vltest.fc('org_only'), 1, '{"manager_org":"臺中市測試公所"}', 'PT400',
    '管理單位和電話都已經有了，沒有要補的', '只有管理單位、也只送管理單位');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：兩個都是空白
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.fc('main');
  v_before constant jsonb := vltest.fc_row(m);
  v_n constant bigint := (vltest.fc_state() ->> 'sources')::bigint;
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  assert v_before ->> 'verification_level' = 'unverified' and v_before -> 'verified_at' = 'null'::jsonb, '前提：待驗證、沒有確認時間';
  v_res := public.admin_fill_venue_contact(m, 1, '{"manager_org":"　測試鄉公所 ","contact_phone":"（04）822-1111"}');
  assert v_res = pg_catalog.jsonb_build_object(
    'id', m, 'short_id', v_before ->> 'short_id', 'name', '補電話測試市場', 'version', 2,
    'manager_org', '測試鄉公所', 'contact_phone', '04-822-1111',
    'filled', '["manager_org","contact_phone"]'::jsonb), '回傳：' || v_res::text;

  -- 場地：只有管理單位、電話、版本號變了
  v_row := vltest.fc_row(m);
  assert v_row ->> 'manager_org' = '測試鄉公所' and v_row ->> 'contact_phone' = '04-822-1111', '存成統一寫法、去頭尾空白';
  assert (v_row - 'manager_org' - 'contact_phone' - 'version' - 'updated_at')
         = (v_before - 'manager_org' - 'contact_phone' - 'version' - 'updated_at'),
    '可信度（待驗證）、確認時間（沒有）、資料來源、狀態、名稱、別名、地址、位置…都不動';
  assert (vltest.fc_state() ->> 'sources')::bigint = v_n, '不建資料來源';

  -- 稽核：記到管理員、只記改了的欄位
  v_audit := vltest.fc_audit(m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['contact_phone', 'manager_org', 'version'], '稽核只記管理單位、電話、版本號：' || v_keys::text;

  -- 再送一次：舊的版本號不行；新的版本號＝沒有要補的
  perform vltest.expect_fc_error(m, 1, '{"manager_org":"測試鄉公所","contact_phone":"04-8221111"}', 'PT409',
    '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_fc_error(m, 2, '{"manager_org":"測試鄉公所","contact_phone":"04-8221111"}', 'PT400',
    '管理單位和電話都已經有了，沒有要補的', '已經補過');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：只補空白的那一欄（已經有的字一個都不動）、只有管理單位、原本只有空白、草稿、暫停營業
-- ---------------------------------------------------------------------
do $$
declare
  v_res jsonb;
  v_row jsonb;
begin
  -- 已經有管理單位（寫法只差臺／台）：電話補上、原本的字不改
  v_res := public.admin_fill_venue_contact(vltest.fc('org_only'), 1, '{"manager_org":"臺中市測試公所","contact_phone":"0422221111"}');
  assert v_res -> 'filled' = '["contact_phone"]'::jsonb and v_res ->> 'manager_org' = '台中市測試公所'
     and v_res ->> 'contact_phone' = '04-2222-1111', '只補電話：' || v_res::text;

  -- 已經有一樣的電話：只補管理單位
  v_res := public.admin_fill_venue_contact(vltest.fc('phone_only'), 1, '{"manager_org":"彰化市公所","contact_phone":"(04)7222151"}');
  assert v_res -> 'filled' = '["manager_org"]'::jsonb and v_res ->> 'manager_org' = '彰化市公所'
     and v_res ->> 'contact_phone' = '04-722-2151', '只補管理單位（電話已經一樣）：' || v_res::text;

  -- 沒有電話可以補：null、空白、沒寫都可以；管理單位剛好 100 字可以
  v_res := public.admin_fill_venue_contact(vltest.fc('no_phone'), 1, pg_catalog.jsonb_build_object(
    'manager_org', pg_catalog.repeat('所', 100), 'contact_phone', null));
  assert v_res -> 'filled' = '["manager_org"]'::jsonb and v_res -> 'contact_phone' = 'null'::jsonb
     and pg_catalog.char_length(v_res ->> 'manager_org') = 100, '只補管理單位（沒有電話）：' || v_res::text;

  -- 原本只有空白：當成沒有
  v_res := public.admin_fill_venue_contact(vltest.fc('blank'), 1, '{"manager_org":"測試鎮公所","contact_phone":"　"}');
  assert v_res -> 'filled' = '["manager_org"]'::jsonb and v_res ->> 'manager_org' = '測試鎮公所', '原本只有空白：' || v_res::text;

  -- 草稿、暫停營業也能補，狀態不變；免付費電話可以
  v_res := public.admin_fill_venue_contact(vltest.fc('draft'), vltest.fc_ver('draft'), '{"manager_org":"測試鄉公所","contact_phone":"0800-123-456"}');
  v_row := vltest.fc_row(vltest.fc('draft'));
  assert v_row ->> 'contact_phone' = '0800-123-456' and v_row ->> 'status' = 'draft', '草稿：' || v_res::text;
  v_res := public.admin_fill_venue_contact(vltest.fc('paused'), vltest.fc_ver('paused'),
    '{"manager_org":"測試鄉公所","contact_phone":"04-8221111 分機 12"}');
  v_row := vltest.fc_row(vltest.fc('paused'));
  assert v_row ->> 'contact_phone' = '04-822-1111 轉 12' and v_row ->> 'status' = 'temporarily_closed', '暫停營業：' || v_res::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：場地頁讀的 view 看得到
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select c.manager_org || '|' || c.contact_phone from public.v_venue_cards c where c.id = vltest.fc('main'))
         = '測試鄉公所|04-822-1111', 'anon 從 v_venue_cards 讀得到管理單位與電話';
end
$$;
reset role;

rollback;
\o
