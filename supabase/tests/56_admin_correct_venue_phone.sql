-- =====================================================================
-- 測試 56：寫入包改正寫錯的電話 admin_correct_venue_phone（20261225000004，ADR-0017 補充三十四）
--   - 結構：SECURITY DEFINER、固定 search_path；anon／public 不能執行，authenticated 可呼叫（函式內再檢查管理員）
--   - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入（全 null 也一樣先擋權限）
--   - 參數錯誤 → PT400，什麼都沒寫入：場地 id、版本號、原本的電話、正確的電話（沒寫、看不懂、兩支、手機、和原本一樣）；
--     檢查的先後順序（電話在找場地之前、找不到在版本號之前、版本號在狀態之前、狀態在可信度之前、可信度在比電話之前）
--   - PT404：場地不存在、已刪除、已合併；PT409：版本號不符、已歇業、有人查證過、現在的電話不是原本那一支（含已經清掉的、
--     已經改對的）
--   - 成功：電話換成正確的統一寫法；管理單位、可信度、確認時間、資料來源、狀態、位置都不動；稽核只記電話與版本號、
--     記到管理員；草稿、暫停營業也能改
--   - 改了之後：anon 從場地頁讀的 view 看到的是正確的電話
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
-- ---------------------------------------------------------------------
create function vltest.cp(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.cp_' || p_key)::uuid
$$;
-- 屏東縣的場地（位置取第一個區的代表點，一定在區界內）；可信度預設待驗證、沒有確認時間（Claude 寫入的樣子）
create function vltest.cp_venue(p_key text, p_name text, p_phone text,
                                p_status public.venue_status default 'published',
                                p_level public.verification_level default 'unverified')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, aliases, address, location, location_method, status, legal_basis, venue_kind,
                             manager_org, contact_phone, source_id, verification_level, verified_at)
  values (p_name, array[p_name || '別名'], '屏東縣測試市測試路1號',
          (select d.centroid from public.districts d where d.county_code = '10013' order by d.code limit 1),
          'pin', p_status, 'public_market', 'public_market', '屏東縣測試市公所', p_phone,
          (select s.id from public.data_sources s where s.title = '改正電話測試場地來源'), p_level,
          case when p_level = 'unverified' then null else pg_catalog.now() - interval '30 days' end)
  returning id into v;
  perform pg_catalog.set_config('vltest.cp_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.cp_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = p_id
$$;
create function vltest.cp_ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.cp(p_key)
$$;
create function vltest.cp_audit(p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = 'venues' and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.cp_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_cp_error(p_id uuid, p_version int, p_from text, p_to text, p_state text, p_msg_like text,
                                       p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.cp_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_correct_venue_phone(p_id, p_version, p_from, p_to);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.cp_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料：屏東縣的場地，電話都是寫錯的 08-732-5598（除了特別寫的）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '改正電話測試場地來源');
do $$
begin
  perform vltest.cp_venue('main', '改正電話測試市場', '08-732-5598');
  perform vltest.cp_venue('other', '改正電話別支', '08-700-0000');
  perform vltest.cp_venue('right', '改正電話已經對了', '08-756-0101');
  perform vltest.cp_venue('blank', '改正電話已經清掉', null);
  perform vltest.cp_venue('draft', '改正電話草稿', '08-732-5598', 'draft');
  perform vltest.cp_venue('paused', '改正電話暫停營業', '08-732-5598', 'temporarily_closed');
  perform vltest.cp_venue('closed', '改正電話已歇業', '08-732-5598', 'permanently_closed');
  perform vltest.cp_venue('verified', '改正電話官方確認', '08-700-0000', 'published', 'official_confirmed');
  perform vltest.cp_venue('staff', '改正電話本站查證', '08-732-5598', 'published', 'staff_verified');
  perform vltest.cp_venue('community', '改正電話使用者回報', '08-732-5598', 'published', 'community_reported');
  perform vltest.cp_venue('merged', '改正電話已合併', '08-732-5598');
  perform vltest.cp_venue('deleted', '改正電話已刪除', '08-732-5598');
end
$$;
update public.venues set status = 'merged', merged_into_id = vltest.cp('main') where id = vltest.cp('merged');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.cp('deleted');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_correct_venue_phone(uuid,integer,text,text)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_correct_venue_phone 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), '固定 search_path';
  assert (select p.provolatile from pg_proc p where p.oid = v_fn) = 'v', '會寫資料（volatile，測試 46 的稽核情境會檢查）';
  assert not has_function_privilege('anon', v_fn, 'execute') and not has_function_privilege('public', v_fn, 'execute'),
    'anon／public 不能改電話';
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
  perform vltest.expect_error('select public.admin_correct_venue_phone(null, null, null, null)', '42501', 'anon 改電話');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_cp_error(null, null, null, null, 'PT403', '需要管理員權限%', '一般帳號（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_cp_error(null, null, null, null, 'PT403', '需要管理員權限%', '審核員（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_cp_error(null, null, null, null, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（全 null）');
  perform vltest.expect_cp_error(vltest.cp('main'), 1, '08-732-5598', '08-756-0101', 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員（參數都對）');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：參數錯誤、找不到、版本號、狀態、可信度、現在的電話不是原本那一支
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  m constant uuid := vltest.cp('main');
  v_ghost constant uuid := '00000000-0000-4000-8000-0000000000ad';
  a constant text := '08-732-5598';
  b constant text := '08-756-0101';
  v_bad text;
begin
  -- 場地 id、版本號
  perform vltest.expect_cp_error(null, 1, a, b, 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_cp_error(m, null, a, b, 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_cp_error(m, 0, a, b, 'PT400', '缺少版本號%', '版本號 0');
  -- 原本的電話、正確的電話：沒寫、只有空白
  foreach v_bad in array array[null, '', '　 '] loop
    perform vltest.expect_cp_error(m, 1, v_bad, b, 'PT400', '請寫原本寫錯的電話%', '沒寫原本的電話');
    perform vltest.expect_cp_error(m, 1, a, v_bad, 'PT400', '請寫正確的電話', '沒寫正確的電話');
  end loop;
  -- 看不懂的、兩支（訊息和「修改基本資料」相同，共用案例在測試 66）
  perform vltest.expect_cp_error(m, 1, '請洽管理室', b, 'PT400', '電話看不懂%', '原本的電話看不懂');
  perform vltest.expect_cp_error(m, 1, a, '請洽管理室', 'PT400', '電話看不懂%', '正確的電話看不懂');
  perform vltest.expect_cp_error(m, 1, a, '08-756-0101、08-756-0102', 'PT400', '電話只能填一支%', '兩支電話');
  -- 手機；和原本一樣（只差寫法也算）
  foreach v_bad in array array['0912-345-678', '（０９１２）３４５６７８', '0912-345-678#5'] loop
    perform vltest.expect_cp_error(m, 1, a, v_bad, 'PT400', '這裡不收手機號碼%', '手機：' || v_bad);
  end loop;
  perform vltest.expect_cp_error(m, 1, a, '(08)7325598', 'PT400', '正確的電話和原本的一樣%', '和原本一樣');
  -- 先後順序：id 先於版本號；版本號先於電話；原本的先於正確的；電話先於找場地
  perform vltest.expect_cp_error(null, null, null, null, 'PT400', '缺少場地 id', '順序：缺 id 最先');
  perform vltest.expect_cp_error(m, null, null, null, 'PT400', '缺少版本號%', '順序：版本號先於電話');
  perform vltest.expect_cp_error(m, 1, null, null, 'PT400', '請寫原本寫錯的電話%', '順序：原本的電話先看');
  perform vltest.expect_cp_error(v_ghost, 1, a, null, 'PT400', '請寫正確的電話', '順序：電話先於找場地');

  -- 找不到（在版本號之前）
  perform vltest.expect_cp_error(v_ghost, 1, a, b, 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_cp_error(vltest.cp('deleted'), 99, a, b, 'PT404', '找不到這個場地%', '已刪除的場地（版本號也不對）');
  perform vltest.expect_cp_error(vltest.cp('merged'), 99, a, b, 'PT404', '找不到這個場地%', '已合併的場地（版本號也不對）');
  -- 版本號（在狀態之前）
  perform vltest.expect_cp_error(m, 2, a, b, 'PT409', '這個場地在你打開之後被改過了%', '版本號不符');
  perform vltest.expect_cp_error(vltest.cp('closed'), 99, a, b, 'PT409', '這個場地在你打開之後被改過了%', '順序：版本號先於狀態');
  -- 狀態
  perform vltest.expect_cp_error(vltest.cp('closed'), vltest.cp_ver('closed'), a, b, 'PT409', '這個場地已經是「已歇業」了%', '已歇業');
  -- 有人查證過（官方確認、本站查證、使用者回報）；官方確認那個現在的電話也不一樣：先看可信度
  foreach v_bad in array array['verified', 'staff', 'community'] loop
    perform vltest.expect_cp_error(vltest.cp(v_bad), vltest.cp_ver(v_bad), a, b, 'PT409',
      '這個場地有人查證過，不能只照資料改%', '有人查證過：' || v_bad);
  end loop;
  -- 現在的電話不是原本那一支：別支、已經改對了、已經清掉了、多了分機
  foreach v_bad in array array['other', 'right', 'blank'] loop
    perform vltest.expect_cp_error(vltest.cp(v_bad), 1, a, b, 'PT409', '這個場地現在的電話不是要改的那一支%',
      '現在的電話不一樣：' || v_bad);
  end loop;
  perform vltest.expect_cp_error(m, 1, a || '#9', b, 'PT409', '這個場地現在的電話不是要改的那一支%', '原本的多寫了分機');
end
$$;

-- ---------------------------------------------------------------------
-- 成功
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.cp('main');
  v_before constant jsonb := vltest.cp_row(m);
  v_n constant bigint := (vltest.cp_state() ->> 'sources')::bigint;
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  assert v_before ->> 'verification_level' = 'unverified' and v_before -> 'verified_at' = 'null'::jsonb, '前提：待驗證、沒有確認時間';
  -- 寫法不同也認得（先整理成統一寫法再比）
  v_res := public.admin_correct_venue_phone(m, 1, '（08）732-5598', ' 08 7560101 ');
  assert v_res = pg_catalog.jsonb_build_object(
    'id', m, 'short_id', v_before ->> 'short_id', 'name', '改正電話測試市場', 'version', 2,
    'manager_org', '屏東縣測試市公所', 'previous_contact_phone', '08-732-5598', 'contact_phone', '08-756-0101'),
    '回傳：' || v_res::text;

  -- 場地：只有電話、版本號變了
  v_row := vltest.cp_row(m);
  assert v_row ->> 'contact_phone' = '08-756-0101', '換成正確的電話（統一寫法）';
  assert (v_row - 'contact_phone' - 'version' - 'updated_at') = (v_before - 'contact_phone' - 'version' - 'updated_at'),
    '管理單位、可信度（待驗證）、確認時間（沒有）、資料來源、狀態、名稱、別名、地址、位置…都不動';
  assert (vltest.cp_state() ->> 'sources')::bigint = v_n, '不建資料來源';

  -- 稽核：記到管理員、只記改了的欄位、看得到原本那一支
  v_audit := vltest.cp_audit(m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['contact_phone', 'version'], '稽核只記電話、版本號：' || v_keys::text;
  assert v_audit -> 'diff' -> 'contact_phone' = '{"old":"08-732-5598","new":"08-756-0101"}'::jsonb, '稽核有原本的與新的電話';

  -- 再送一次：舊的版本號不行；新的版本號＝現在的電話已經不是那一支
  perform vltest.expect_cp_error(m, 1, '08-732-5598', '08-756-0101', 'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_cp_error(m, 2, '08-732-5598', '08-756-0101', 'PT409', '這個場地現在的電話不是要改的那一支%', '已經改過');

  -- 草稿、暫停營業也能改，狀態不變；免付費電話、有分機的可以
  v_res := public.admin_correct_venue_phone(vltest.cp('draft'), vltest.cp_ver('draft'), '08-732-5598', '0800-123-456');
  v_row := vltest.cp_row(vltest.cp('draft'));
  assert v_row ->> 'contact_phone' = '0800-123-456' and v_row ->> 'status' = 'draft', '草稿：' || v_res::text;
  v_res := public.admin_correct_venue_phone(vltest.cp('paused'), vltest.cp_ver('paused'), '08-732-5598', '08-7560101#150');
  v_row := vltest.cp_row(vltest.cp('paused'));
  assert v_row ->> 'contact_phone' = '08-756-0101 轉 150' and v_row ->> 'status' = 'temporarily_closed', '暫停營業：' || v_res::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：場地頁讀的 view 看到的是正確的電話
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select c.manager_org || '|' || c.contact_phone from public.v_venue_cards c where c.id = vltest.cp('main'))
         = '屏東縣測試市公所|08-756-0101', 'anon 從 v_venue_cards 讀到正確的電話';
end
$$;
reset role;

rollback;
\o
