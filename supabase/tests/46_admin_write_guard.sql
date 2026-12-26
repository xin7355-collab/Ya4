-- =====================================================================
-- 測試 46：管理寫入的守門與稽核紀錄（APP_SPEC §4.10 驗收）
--   (A) 沒有 admin 角色或沒有 aal2 時，所有管理寫入（RPC 與直接寫表）被拒
--   (B) 每次寫入都有 audit_log 紀錄（只存變更欄位）
--   做法是「目錄驅動」：要檢查哪些函式、哪些表、哪些 policy，從系統目錄（pg_proc／pg_class／pg_policy／pg_trigger）
--   列出，不手抄清單。之後新增的 admin_* RPC、資料表、寫入 policy 不用改這支測試就會被檢查到；
--   刻意例外的物件寫在白名單並附理由，白名單裡有已經不存在的物件也會失敗（白名單不能變成垃圾桶）。
--   每支 RPC 的細節（錯誤輸入、版本號、邊界）在 50、70、81–99 各自的測試；這裡只管「守門」與「稽核」兩條不變式。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- A4 直接寫表要每張管理表都有資料可以拷貝；photos 沒有示意資料，放一張已核准的照片
insert into public.photos (venue_id, storage_path, rights, uploader_id, moderation_status)
values ('de000001-0000-4000-a000-000000000001', 'photos-public/de000001-0000-4000-a000-000000000001/t46.jpg',
        'own_photo', vltest.user1_id(), 'approved');

-- ---------------------------------------------------------------------
-- 輔助函式（只在這個交易裡，最後 rollback）
-- ---------------------------------------------------------------------
-- 參數全給 null 的呼叫字串，例：select public.admin_delete_venue(null::uuid, null::integer, null::text)
create function vltest.null_call(p_fn regprocedure) returns text language sql stable as $$
  select pg_catalog.format('select %I.%I(%s)', n.nspname, p.proname,
           coalesce((select pg_catalog.string_agg(pg_catalog.format('null::%s', pg_catalog.format_type(a.t, null)), ', '
                                                  order by a.o)
                       from pg_catalog.unnest(p.proargtypes::oid[]) with ordinality as a(t, o)), ''))
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where p.oid = p_fn
$$;

-- 以目前的身分呼叫每一支管理 RPC（p_with_staff：連審核 RPC 一起），預期全部以 p_states 之一被拒；回傳呼叫了幾支
--   參數全給 null：權限檢查必須在參數檢查之前，沒權限的人才不會先看到「參數錯誤」（App 也才會提示重新登入）
create function vltest.probe_admin_rpcs(p_who text, p_states text[], p_with_staff boolean) returns int
language plpgsql as $$
declare
  r record;
  v_state text;
  v_msg text;
  v_ok boolean;
  v_n int := 0;
begin
  for r in
    select p.oid::regprocedure as fn
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and (p.proname like 'admin\_%' or (p_with_staff and p.proname in ('approve_submission', 'reject_submission')))
     order by p.proname
  loop
    v_ok := false;
    begin
      execute vltest.null_call(r.fn);
      v_ok := true;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      assert v_state = any (p_states),
        pg_catalog.format('%s 呼叫 %s：預期 %s，實際 %s「%s」', p_who, r.fn, p_states, v_state, v_msg);
    end;
    assert not v_ok, pg_catalog.format('%s 呼叫 %s 竟然成功了', p_who, r.fn);
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- public／private 表的內容指紋（以 postgres 身分算；p_only 只算這幾張 public 表）：
-- 被拒的動作前後要一模一樣（含 private.audit_log、匯入暫存、統計）
create function vltest.fingerprint(p_only text[] default null) returns text language plpgsql as $$
declare
  r record;
  v_all text := '';
  v_h text;
begin
  for r in
    select c.oid::regclass as t
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private') and c.relkind in ('r', 'p')
       and (p_only is null or (n.nspname = 'public' and c.relname::text = any (p_only)))
     order by n.nspname, c.relname
  loop
    execute pg_catalog.format(
      'select pg_catalog.md5(coalesce(pg_catalog.string_agg(h, '','' order by h), '''')) '
      'from (select pg_catalog.md5(x::text) as h from %s x) s', r.t) into v_h;
    v_all := v_all || r.t::text || '=' || v_h || ';';
  end loop;
  return pg_catalog.md5(v_all);
end
$$;

-- policy 條件是不是「只有 is_admin()」（兩種寫法：舊表直接呼叫，之後的表包成子查詢讓它每個查詢只算一次）
create function vltest.is_admin_expr(p_expr text) returns boolean language sql immutable as $$
  select p_expr in ('is_admin()', '( SELECT is_admin() AS is_admin)')
$$;

-- 直接寫表的樣本：每張「管理員才能寫」的表拷貝一列（有 uuid id 的換新 id），只放 authenticated 有 INSERT 權限的欄位
create table vltest.w46_sample (t regclass primary key, row jsonb not null, cols text not null, key_col text not null,
                                key_val text not null);

-- 以目前的身分直接寫每張管理表：INSERT（拷貝一列）預期 42501／PT403；UPDATE／DELETE 有權限的被 RLS 過濾成 0 列、
-- 沒有權限的 42501。RLS 的 WITH CHECK 在 NOT NULL、唯一鍵等限制之前檢查，所以拷貝的列不會先撞到重複鍵
create function vltest.probe_direct_writes(p_who text) returns int language plpgsql as $$
declare
  r record;
  v_state text;
  v_msg text;
  v_ok boolean;
  v_sql text;
  v_rows bigint;
  v_n int := 0;
begin
  for r in select s.t, s.row, s.cols, s.key_col from vltest.w46_sample s order by s.t::text loop
    v_ok := false;
    begin
      execute pg_catalog.format('insert into %s (%s) select %s from pg_catalog.jsonb_populate_record(null::%s, $1)',
                                r.t, r.cols, r.cols, r.t) using r.row;
      v_ok := true;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      assert v_state in ('42501', 'PT403'),
        pg_catalog.format('%s 直接新增 %s：預期 42501／PT403，實際 %s「%s」', p_who, r.t, v_state, v_msg);
    end;
    assert not v_ok, pg_catalog.format('%s 直接新增 %s 竟然成功了', p_who, r.t);

    foreach v_sql in array array[pg_catalog.format('update %s set %I = %I', r.t, r.key_col, r.key_col),
                                 pg_catalog.format('delete from %s', r.t)] loop
      begin
        execute v_sql;
        get diagnostics v_rows = row_count;
        assert v_rows = 0, pg_catalog.format('%s 執行「%s」改到了 %s 列', p_who, v_sql, v_rows);
      exception when insufficient_privilege then
        null;  -- 沒有這個權限（例：anon 沒有 UPDATE）＝被拒
      end;
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;
grant select on vltest.w46_sample to anon, authenticated;

-- =====================================================================
-- (A) 守門
-- =====================================================================

-- ---------------------------------------------------------------------
-- A1. 函式目錄：public 裡會略過 RLS 的 SECURITY DEFINER 函式一律要分類
--     管理（admin_*，一定是 SECURITY DEFINER）、審核（approve／reject）：anon 不能執行、PUBLIC 沒有 EXECUTE
--     （Supabase 新函式預設給 anon EXECUTE，migration 要明確 revoke ... from public, anon；00_supabase_stubs 照樣模擬）
--     全部 SECURITY DEFINER 都固定 search_path = ''
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_n_admin int := 0;
  v_seen text[] := '{}';
  -- 刻意不需要管理員的 SECURITY DEFINER 函式（新增要寫理由）
  v_open constant text[] := array[
    'has_role', 'is_admin',         -- 權限判斷本身（查 private.user_roles；工作人員要 aal2）
    'my_roles',                     -- 只回自己的角色（App 用來提示要不要兩步驟驗證）
    'healthcheck',                  -- 部署後健康檢查，只回版本與數量
    'photo_object_is_public',       -- Storage 讀取 policy 用
    'storage_pending_upload_ok',    -- Storage 上傳 policy 用（只能傳到自己的待審資料夾）
    'track_events',                 -- 匿名使用統計（ADR-0008），只寫 private.analytics_*
    'delete_my_account'             -- 刪除自己的帳號（§7）
  ];
  v_staff constant text[] := array['approve_submission', 'reject_submission'];  -- 審核員（aal2）也能用
begin
  for r in
    select p.oid::regprocedure as fn, p.proname::text as name, p.prosecdef, p.proconfig,
           exists (
             select 1
               from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
              where a.grantee = 0 and a.privilege_type = 'EXECUTE'
           ) as public_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and (p.prosecdef or p.proname like 'admin\_%')
       and not exists (select 1 from pg_depend d
                        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    v_seen := v_seen || r.name;
    assert r.prosecdef, r.fn::text || '：admin_* 必須是 SECURITY DEFINER（在函式裡檢查 is_admin()）';
    assert 'search_path=""' = any (coalesce(r.proconfig, '{}')), r.fn::text || '：SECURITY DEFINER 必須固定 search_path';
    if r.name like 'admin\_%' or r.name = any (v_staff) then
      v_n_admin := v_n_admin + (r.name like 'admin\_%')::int;
      assert not has_function_privilege('anon', r.fn, 'execute'), r.fn::text || '：anon 不能執行';
      assert not r.public_exec, r.fn::text || '：PUBLIC 不能有 EXECUTE（要 revoke ... from public, anon）';
    else
      assert r.name = any (v_open),
        r.fn::text || '：SECURITY DEFINER 卻不在任何分類（管理 RPC 請取名 admin_*；刻意公開的請加進白名單並寫理由）';
    end if;
  end loop;
  assert v_n_admin >= 34, '管理 RPC 數量不對（目錄查詢沒抓到？）：' || v_n_admin;
  assert (v_open || v_staff) <@ v_seen,
    '白名單裡有已經不存在、或不再是 SECURITY DEFINER 的函式：'
    || array(select unnest(v_open || v_staff) except select unnest(v_seen))::text;

  -- 會關掉稽核觸發器的寫法一律不准（稽核紀錄會整批漏掉）：session_replication_role（所有觸發器都不跑）、
  -- disable trigger all／user／t99_audit。只關別的觸發器可以（例：private.refresh_venues_search_norm 重算搜尋欄位時
  -- 暫停 t90_bump_version，不讓版本號亂跳；t99_audit 照跑，而且 tg_audit 本來就不記 search_norm）
  assert not exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and (p.prosrc ~* 'session_replication_role|disable\s+trigger\s+(all|user|t99_audit)\M'
            or exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c ilike 'session_replication_role=%'))
  ), '有函式會關掉稽核觸發器：' || array(
    select p.oid::regprocedure::text
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and p.prosrc ~* 'session_replication_role|disable\s+trigger\s+(all|user|t99_audit)\M')::text;
  -- 上面的規則真的抓得到（正規式寫錯就永遠通過）
  assert 'alter table public.venues disable trigger all;' ~* 'disable\s+trigger\s+(all|user|t99_audit)\M'
     and 'ALTER TABLE x DISABLE TRIGGER t99_audit' ~* 'disable\s+trigger\s+(all|user|t99_audit)\M'
     and 'set session_replication_role = replica' ~* 'session_replication_role'
     and 'alter table public.venues disable trigger t90_bump_version;' !~* 'disable\s+trigger\s+(all|user|t99_audit)\M',
    '關掉觸發器的規則';
end
$$;

-- ---------------------------------------------------------------------
-- A2. policy 目錄：public 每張表都開 RLS；anon／authenticated 沒有 TRUNCATE（會略過 RLS）、TRIGGER、REFERENCES；
--     寫入的 policy 不是「只有 is_admin()」的，一定要在白名單（使用者自己的資料、審核員）
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_seen text[] := '{}';
  -- 不是管理員也能寫的 policy（行為測試在 40_rls、50_submissions、55_abuse_limits、80_account）
  v_user_write constant text[] := array[
    'favorites_insert_own', 'favorites_delete_own',              -- 自己的收藏（user_id＝自己）
    'submissions_insert_own',                                     -- 投稿（P1b，送出後走審核）
    'content_reports_insert_own',                                 -- 檢舉
    'photos_insert_own_pending',                                  -- 照片只能傳到自己的待審資料夾
    'county_interest_insert_any',                                 -- 匿名「想要我的縣市」計數
    'profiles_update_own',                                        -- 自己的暱稱
    'submissions_update_staff', 'content_reports_update_staff'   -- 審核員（has_role('moderator')，要 aal2）
  ];
  v_n_admin_tables int := 0;
begin
  for r in
    select c.oid::regclass as t, c.relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    assert r.relrowsecurity, r.t::text || '：沒有開 RLS';
    assert not (has_table_privilege('anon', r.t, 'TRUNCATE') or has_table_privilege('authenticated', r.t, 'TRUNCATE')),
      r.t::text || '：anon／authenticated 有 TRUNCATE（TRUNCATE 不看 RLS）';
    assert not (has_table_privilege('anon', r.t, 'TRIGGER') or has_table_privilege('authenticated', r.t, 'TRIGGER')
                or has_table_privilege('anon', r.t, 'REFERENCES') or has_table_privilege('authenticated', r.t, 'REFERENCES')),
      r.t::text || '：anon／authenticated 有 TRIGGER 或 REFERENCES 權限';
  end loop;

  for r in
    select pol.polname::text as name, pol.polrelid::regclass as t, pol.polcmd::text as cmd, pol.polpermissive,
           pg_get_expr(pol.polqual, pol.polrelid) as qual, pg_get_expr(pol.polwithcheck, pol.polrelid) as chk
      from pg_policy pol
      join pg_class c on c.oid = pol.polrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and pol.polcmd <> 'r'
  loop
    continue when not r.polpermissive;  -- restrictive policy 只會讓條件更嚴
    if (r.qual is not null or r.chk is not null)
       and (r.qual is null or vltest.is_admin_expr(r.qual)) and (r.chk is null or vltest.is_admin_expr(r.chk)) then
      v_n_admin_tables := v_n_admin_tables + 1;
      continue;
    end if;
    v_seen := v_seen || r.name;
    assert r.name = any (v_user_write),
      pg_catalog.format('%s 的 policy %s（%s）不是管理員也能寫：是管理寫入請改成只有 is_admin()；刻意開放請加白名單並寫理由',
                        r.t, r.name, r.cmd);
    if r.name like '%\_staff' then
      assert r.qual like '%has_role(''moderator''::text)%' and r.chk like '%has_role(''moderator''::text)%',
        r.name || '：審核員的 policy 要用 has_role(''moderator'')（要 aal2）';
    else
      assert coalesce(r.qual, '') || coalesce(r.chk, '') ~ '(auth\.uid\(\)|client_hash IS NOT NULL)',
        r.name || '：使用者的 policy 要綁自己的帳號（auth.uid()）';
    end if;
  end loop;
  assert v_user_write <@ v_seen,
    '白名單裡有已經不存在的 policy：' || array(select unnest(v_user_write) except select unnest(v_seen))::text;
  assert v_n_admin_tables >= 11, '管理員才能寫的表數量不對（目錄查詢沒抓到？）：' || v_n_admin_tables;
end
$$;

-- ---------------------------------------------------------------------
-- A3. 每一支管理 RPC（目錄列出）對下列身分都被拒：
--     anon（沒有 EXECUTE → 42501）；一般使用者 aal2、審核員 aal2／aal1、admin aal1、admin 沒有 aal（42501 或 PT403）
--     審核 RPC（approve／reject）：審核員 aal2 本來就能用，其他身分一樣要被拒
-- ---------------------------------------------------------------------
select set_config('vltest.fp46', vltest.fingerprint(), true);
select set_config('vltest.n46_admin',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and p.proname like 'admin\_%')::text, true);

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$ begin perform set_config('vltest.p46_anon', vltest.probe_admin_rpcs('anon', array['42501'], true)::text, true); end $$;
reset role;

select vltest.set_claims(vltest.user2_id(), 'aal2');
set local role authenticated;
do $$ begin perform set_config('vltest.p46_user', vltest.probe_admin_rpcs('一般使用者 aal2', array['42501', 'PT403'], true)::text, true); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform set_config('vltest.p46_mod2', vltest.probe_admin_rpcs('審核員 aal2', array['42501', 'PT403'], false)::text, true); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal1');
set local role authenticated;
do $$ begin perform set_config('vltest.p46_mod1', vltest.probe_admin_rpcs('審核員 aal1', array['42501', 'PT403'], true)::text, true); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$ begin perform set_config('vltest.p46_adm1', vltest.probe_admin_rpcs('admin aal1', array['42501', 'PT403'], true)::text, true); end $$;
reset role;

-- stub 的 test_set_claims 不帶 aal（＝JWT 沒有 aal 欄位）
select public.test_set_claims(vltest.admin_id(), 'authenticated');
set local role authenticated;
do $$ begin perform set_config('vltest.p46_adm0', vltest.probe_admin_rpcs('admin 沒有 aal', array['42501', 'PT403'], true)::text, true); end $$;
reset role;

do $$
declare
  v_n int := current_setting('vltest.n46_admin')::int;
begin
  assert current_setting('vltest.p46_anon')::int = v_n + 2, 'anon 呼叫數：' || current_setting('vltest.p46_anon');
  assert current_setting('vltest.p46_user')::int = v_n + 2, '一般使用者呼叫數：' || current_setting('vltest.p46_user');
  assert current_setting('vltest.p46_mod2')::int = v_n, '審核員 aal2 呼叫數：' || current_setting('vltest.p46_mod2');
  assert current_setting('vltest.p46_mod1')::int = v_n + 2, '審核員 aal1 呼叫數：' || current_setting('vltest.p46_mod1');
  assert current_setting('vltest.p46_adm1')::int = v_n + 2, 'admin aal1 呼叫數：' || current_setting('vltest.p46_adm1');
  assert current_setting('vltest.p46_adm0')::int = v_n + 2, 'admin 沒有 aal 呼叫數：' || current_setting('vltest.p46_adm0');
end
$$;

-- ---------------------------------------------------------------------
-- A4. 直接寫表：每張「只有 is_admin() 能寫」的表（目錄列出），對下列身分 INSERT／UPDATE／DELETE 都被拒、沒有改到任何一列
--     先確認每張表都有資料（不然 UPDATE／DELETE 0 列不代表什麼），並以 admin aal2 做對照：同一句可以寫（證明被拒是因為權限）
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_row jsonb;
  v_cols text;
begin
  for r in
    select c.oid::regclass as t, c.oid as relid,
           (select a.attname::text
              from pg_index i
              join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
             where i.indrelid = c.oid and i.indisprimary) as key_col
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and exists (select 1 from pg_policy pol
                    where pol.polrelid = c.oid and pol.polcmd = '*'
                      and vltest.is_admin_expr(pg_get_expr(pol.polqual, pol.polrelid)))
  loop
    execute pg_catalog.format('select to_jsonb(x) from %s x order by %I limit 1', r.t, r.key_col) into v_row;
    assert v_row is not null, r.t::text || '：沒有資料可以拷貝（請在上面準備一列）';
    select string_agg(pg_catalog.quote_ident(a.attname), ', ' order by a.attnum) into v_cols
      from pg_attribute a
     where a.attrelid = r.relid and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity <> 'a'
       and has_column_privilege('authenticated', r.relid, a.attnum, 'INSERT');
    assert v_cols is not null, r.t::text || '：authenticated 沒有任何欄位可以 INSERT（拷貝不了）';
    insert into vltest.w46_sample (t, row, cols, key_col, key_val)
    values (r.t,
            case when v_row ? 'id' and (select a.atttypid from pg_attribute a where a.attrelid = r.relid and a.attname = 'id') = 'uuid'::regtype
                 then v_row || jsonb_build_object('id', gen_random_uuid()) else v_row end,
            v_cols, r.key_col, v_row ->> r.key_col);
  end loop;
  assert (select count(*) from vltest.w46_sample) >= 11, '管理表樣本數：' || (select count(*) from vltest.w46_sample);
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$ begin perform set_config('vltest.w46_anon', vltest.probe_direct_writes('anon')::text, true); end $$;
reset role;

select vltest.set_claims(vltest.user2_id(), 'aal2');
set local role authenticated;
do $$ begin perform set_config('vltest.w46_user', vltest.probe_direct_writes('一般使用者 aal2')::text, true); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform set_config('vltest.w46_mod2', vltest.probe_direct_writes('審核員 aal2')::text, true); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$ begin perform set_config('vltest.w46_adm1', vltest.probe_direct_writes('admin aal1')::text, true); end $$;
reset role;

select public.test_set_claims(vltest.admin_id(), 'authenticated');
set local role authenticated;
do $$ begin perform set_config('vltest.w46_adm0', vltest.probe_direct_writes('admin 沒有 aal')::text, true); end $$;
reset role;

do $$
declare
  v_n int := (select count(*) from vltest.w46_sample);
begin
  assert current_setting('vltest.w46_anon')::int = v_n and current_setting('vltest.w46_user')::int = v_n
     and current_setting('vltest.w46_mod2')::int = v_n and current_setting('vltest.w46_adm1')::int = v_n
     and current_setting('vltest.w46_adm0')::int = v_n, '每個身分都要試過每張表';
  -- 上面所有被拒的 RPC 與直接寫入，什麼都沒有留下（含 private.audit_log、匯入暫存、統計）
  assert vltest.fingerprint() = current_setting('vltest.fp46'), '被拒的動作改到了資料';
end
$$;

-- 對照組：admin aal2 用同一句可以寫（被拒是因為權限，不是 SQL 寫錯）；寫完用例外復原
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  r record;
  v_state text;
  v_msg text;
  v_rows bigint;
begin
  for r in select s.t, s.row, s.cols, s.key_col, s.key_val from vltest.w46_sample s order by s.t::text loop
    begin
      execute pg_catalog.format('insert into %s (%s) select %s from pg_catalog.jsonb_populate_record(null::%s, $1)',
                                r.t, r.cols, r.cols, r.t) using r.row;
      execute pg_catalog.format('update %s set %I = %I where %I::text = $1', r.t, r.key_col, r.key_col, r.key_col)
        using r.key_val;
      get diagnostics v_rows = row_count;
      assert v_rows = 1, pg_catalog.format('admin aal2 更新 %s：改到 %s 列', r.t, v_rows);
      raise exception using errcode = 'PT299', message = '復原';
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      -- 唯一鍵（拷貝的列名稱、代碼重複）等限制錯誤也代表已經通過權限與 RLS
      assert v_state = 'PT299' or v_state like '23%',
        pg_catalog.format('admin aal2 寫 %s 被拒：%s「%s」', r.t, v_state, v_msg);
    end;
  end loop;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- A5. 稽核觸發器目錄：public 每張表要嘛有 t99_audit（AFTER INSERT/UPDATE/DELETE FOR EACH ROW → private.tg_audit、啟用中），
--     要嘛在白名單；管理員才能寫的表一定要有完整的 t99_audit
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_seen text[] := '{}';
  -- 參考資料：只有 migration／seed 會寫（下面檢查 anon／authenticated 沒有寫入權限、也沒有寫入 policy）
  v_reference constant text[] := array['counties', 'districts', 'submission_field_whitelist'];
  -- 使用者自己的資料／匿名計數：不是管理寫入，也不該把使用者的行為寫進稽核（下面檢查沒有管理員寫入 policy）
  v_user_data constant text[] := array['favorites', 'profiles', 'county_interest'];
  -- 投稿與檢舉：使用者送出的那一列本身就是紀錄；審核員改狀態要稽核（AFTER UPDATE）
  v_update_only constant text[] := array['submissions', 'content_reports'];
begin
  for r in
    select c.relname::text as name, c.oid::regclass as t,
           (select tg.tgtype from pg_trigger tg
             where tg.tgrelid = c.oid and tg.tgname = 't99_audit' and tg.tgfoid = 'private.tg_audit'::regproc
               and tg.tgenabled in ('O', 'A')) as tgtype,
           exists (select 1 from pg_policy pol where pol.polrelid = c.oid and pol.polcmd <> 'r') as any_write_policy,
           exists (select 1 from pg_policy pol
                    where pol.polrelid = c.oid and pol.polcmd <> 'r'
                      and vltest.is_admin_expr(pg_get_expr(pol.polqual, pol.polrelid))) as admin_policy
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    v_seen := v_seen || r.name;
    if r.name = any (v_reference) then
      assert not r.any_write_policy, r.t::text || '：參考資料不該有寫入 policy';
      assert not exists (
        select 1 from unnest(array['anon', 'authenticated']) as role_name, unnest(array['INSERT', 'UPDATE', 'DELETE']) as priv
         where has_table_privilege(role_name, r.t, priv)
            or exists (select 1 from pg_attribute a
                        where a.attrelid = r.t and a.attnum > 0 and not a.attisdropped
                          and priv <> 'DELETE' and has_column_privilege(role_name, r.t, a.attnum, priv))
      ), r.t::text || '：參考資料不該開放寫入權限';
    elsif r.name = any (v_user_data) then
      assert not r.admin_policy, r.t::text || '：有管理員寫入的 policy 就要有 t99_audit';
    elsif r.name = any (v_update_only) then
      assert r.tgtype = 17, r.t::text || '：要有 AFTER UPDATE 的 t99_audit，tgtype='
        || coalesce(r.tgtype::text, 'null（沒有、被停用，或不是 private.tg_audit）');
    else
      -- 1 = FOR EACH ROW、4 = INSERT、8 = DELETE、16 = UPDATE（沒有 BEFORE／INSTEAD OF 位元＝AFTER）
      assert r.tgtype = 29,
        r.t::text || '：要有 t99_audit（AFTER INSERT OR UPDATE OR DELETE FOR EACH ROW → private.tg_audit），tgtype='
        || coalesce(r.tgtype::text, 'null（沒有、被停用，或不是 private.tg_audit）');
    end if;
  end loop;
  assert (v_reference || v_user_data || v_update_only) <@ v_seen,
    '白名單裡有已經不存在的表：'
    || array(select unnest(v_reference || v_user_data || v_update_only) except select unnest(v_seen))::text;
end
$$;

-- =====================================================================
-- (B) 稽核紀錄：每一支會寫資料的管理 RPC 都成功跑一次（目錄列出：新的寫入 RPC 沒放進情境就失敗），每一步之後檢查
--   B1. 每一列有變的（新增／修改／刪除）都有稽核紀錄，照順序套用紀錄裡的新值＝資料庫現在的內容（沒有漏記的欄位）
--   B2. 每一筆紀錄只記有變的欄位（修改的 old ≠ new；新增不記空欄位；不記 updated_at、search_norm；位置只存 md5）
--   B3. 沒有變的列沒有紀錄；操作者＝這位管理員；核准投稿的寫入都記下投稿 id（其他寫入，包括退回，都沒有）
--   B4. 沒有稽核的表（使用者資料、參考資料）整段情境都沒被動到
-- =====================================================================

-- 快照：有 t99_audit 的每張表、每一列，照 tg_audit 的規則整理（不含 updated_at／search_norm、觸發器參數列的空間欄位換成 md5）
create function vltest.a46_rows() returns table (t text, rid text, doc jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  v_expr text;
  v_col text;
begin
  for r in
    select c.relname::text as name, c.oid::regclass as rel,
           array(select x from pg_catalog.unnest(pg_catalog.string_to_array(pg_catalog.encode(tg.tgargs, 'escape'), '\000')) as x
                  where x <> '') as spatial,
           (select pg_catalog.string_agg(pg_catalog.format('x.%I::text', a.attname), ' || ''/'' || ' order by k.o)
              from pg_catalog.pg_index i
              cross join lateral pg_catalog.unnest(i.indkey::int2[]) with ordinality as k(attnum, o)
              join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
             where i.indrelid = c.oid and i.indisprimary) as key_expr
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      join pg_catalog.pg_trigger tg on tg.tgrelid = c.oid and tg.tgname = 't99_audit'
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    v_expr := 'pg_catalog.to_jsonb(x) - array[''updated_at'', ''search_norm'']';
    foreach v_col in array r.spatial loop
      v_expr := pg_catalog.format(
        'pg_catalog.jsonb_set(%s, %L, case when x.%I is null then ''null''::jsonb '
        'else pg_catalog.to_jsonb(''md5:'' || pg_catalog.md5(x.%I::text)) end)', v_expr, array[v_col], v_col, v_col);
    end loop;
    return query execute pg_catalog.format('select %L::text, %s, %s from %s x', r.name, r.key_expr, v_expr, r.rel);
  end loop;
end
$$;

-- 稽核紀錄是哪一列：有 uuid id 的表看 row_id；沒有的（例：venue_goods）從紀錄裡的主鍵值拼（修改時主鍵沒變就不在紀錄裡 → 認不出來）
create function vltest.a46_key(p_table text, p_diff jsonb, p_row_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(p_row_id::text, (
    select case when pg_catalog.count(*) = pg_catalog.count(v.val) then pg_catalog.string_agg(v.val, '/' order by v.o) end
      from pg_catalog.pg_index i
      cross join lateral pg_catalog.unnest(i.indkey::int2[]) with ordinality as k(attnum, o)
      join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
      cross join lateral (select k.o, coalesce(p_diff -> a.attname::text ->> 'new', p_diff -> a.attname::text ->> 'old') as val) v
     where i.indrelid = pg_catalog.to_regclass(pg_catalog.format('public.%I', p_table)) and i.indisprimary))
$$;

create table vltest.a46_snap (t text not null, rid text not null, doc jsonb not null, primary key (t, rid));
create table vltest.a46_called (fn text primary key);
grant select, insert on vltest.a46_called to authenticated;

-- 跟上一步的快照比對（B1–B3），回傳有變的列數；比完把快照換成現在
create function vltest.a46_check(p_label text, p_submission uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_last bigint := pg_catalog.current_setting('vltest.a46_last')::bigint;
  v_actor uuid := pg_catalog.current_setting('vltest.a46_actor')::uuid;
  a record;
  c record;
  v_changed text[] := '{}';
  v_state jsonb;
  v_cnt int;
  v_n int := 0;
  v_bad text;
begin
  -- B2／B3：這一步的每一筆紀錄
  for a in select l.* from private.audit_log l where l.id > v_last order by l.id loop
    assert a.actor_id is not distinct from v_actor,
      pg_catalog.format('%s：%s 的稽核操作者是 %s，不是這位管理員', p_label, a.table_name, a.actor_id);
    -- 核准投稿的每一筆寫入都要記下是哪一筆投稿（查得到「這個改動來自哪筆投稿」）；
    -- 其他寫入（包括退回：它只改投稿本身，row_id 就是投稿 id）都不記，核准完沒清掉的話下一步就會被誤記
    assert a.submission_id is not distinct from p_submission,
      pg_catalog.format('%s：%s 的稽核投稿 id 是 %s，應該是 %s', p_label, a.table_name,
                        coalesce(a.submission_id::text, '空的'), coalesce(p_submission::text, '空的'));
    assert a.diff <> '{}'::jsonb, pg_catalog.format('%s：%s 空的稽核紀錄', p_label, a.table_name);
    assert not (a.diff ?| array['updated_at', 'search_norm']), pg_catalog.format('%s：記了 updated_at／search_norm', p_label);
    select pg_catalog.string_agg(e.key, ', ') into v_bad
      from pg_catalog.jsonb_each(a.diff) e
     where case a.action
             when 'insert' then e.value ? 'old' or not e.value ? 'new' or e.value -> 'new' = 'null'::jsonb
             when 'delete' then e.value ? 'new' or not e.value ? 'old' or e.value -> 'old' = 'null'::jsonb
             else not (e.value ? 'old' and e.value ? 'new') or e.value -> 'old' = e.value -> 'new'
           end;
    assert v_bad is null,
      pg_catalog.format('%s：%s %s 的稽核記了沒有變的欄位（或格式不對）：%s', p_label, a.table_name, a.action, v_bad);
  end loop;

  -- B1：每一列有變的都要能用稽核紀錄還原
  for c in
    select coalesce(nw.t, od.t) as t, coalesce(nw.rid, od.rid) as rid, od.doc as old_row, nw.doc as new_row
      from vltest.a46_snap od
      full join vltest.a46_rows() nw on nw.t = od.t and nw.rid = od.rid
     where od.doc is distinct from nw.doc
  loop
    v_changed := v_changed || (c.t || '|' || c.rid);
    v_state := c.old_row;
    v_cnt := 0;
    for a in
      select l.action, l.diff
        from private.audit_log l
       where l.id > v_last and l.table_name = c.t and vltest.a46_key(l.table_name, l.diff, l.row_id) = c.rid
       order by l.id
    loop
      v_cnt := v_cnt + 1;
      if a.action = 'delete' then
        v_state := null;
      elsif a.action = 'insert' then
        v_state := (select pg_catalog.jsonb_object_agg(e.key, e.value -> 'new') from pg_catalog.jsonb_each(a.diff) e);
      else
        v_state := coalesce(v_state, '{}'::jsonb)
                   || (select pg_catalog.jsonb_object_agg(e.key, e.value -> 'new') from pg_catalog.jsonb_each(a.diff) e);
      end if;
    end loop;
    assert v_cnt > 0, pg_catalog.format('%s：%s %s 有變更卻沒有稽核紀錄', p_label, c.t, c.rid);
    if c.new_row is null then
      assert v_state is null, pg_catalog.format('%s：%s %s 被刪掉了，稽核卻沒有 delete', p_label, c.t, c.rid);
    else
      select pg_catalog.string_agg(k.key, ', ' order by k.key) into v_bad
        from (select pg_catalog.jsonb_object_keys(c.new_row) as key
              union
              select pg_catalog.jsonb_object_keys(coalesce(v_state, '{}'::jsonb))) k
       where coalesce(v_state -> k.key, 'null'::jsonb) is distinct from coalesce(c.new_row -> k.key, 'null'::jsonb);
      assert v_state is not null and v_bad is null,
        pg_catalog.format('%s：%s %s 用稽核紀錄還原的內容跟資料庫不一樣（欄位：%s）', p_label, c.t, c.rid, coalesce(v_bad, '整列'));
    end if;
    v_n := v_n + 1;
  end loop;

  -- B3：每一筆紀錄都對得到有變的列（沒有變的列不寫紀錄；也不能認不出是哪一列）
  select pg_catalog.string_agg(l.table_name || ' ' || coalesce(vltest.a46_key(l.table_name, l.diff, l.row_id), '（認不出是哪一列）'), ', ')
    into v_bad
    from private.audit_log l
   where l.id > v_last
     and not (coalesce(l.table_name || '|' || vltest.a46_key(l.table_name, l.diff, l.row_id), '') = any (v_changed));
  assert v_bad is null, pg_catalog.format('%s：稽核紀錄對不到有變的列：%s', p_label, v_bad);

  delete from vltest.a46_snap;
  insert into vltest.a46_snap select * from vltest.a46_rows();
  perform pg_catalog.set_config('vltest.a46_last', coalesce((select pg_catalog.max(l.id) from private.audit_log l), 0)::text, true);
  return v_n;
end
$$;

-- 情境的一步：以目前的身分（管理員 aal2）執行 p_sql（回傳一個 jsonb），記下呼叫了哪些 RPC，再比對稽核
create function vltest.a46_step(p_label text, p_sql text, p_submission uuid default null) returns jsonb
language plpgsql as $$
declare
  v_res jsonb;
  v_n int;
begin
  execute p_sql into v_res;
  insert into vltest.a46_called (fn)
  select distinct m[1] from pg_catalog.regexp_matches(p_sql, '\m(admin_[a-z_]+|approve_submission|reject_submission)\(', 'g') as m
  on conflict do nothing;
  v_n := vltest.a46_check(p_label, p_submission);
  perform pg_catalog.set_config('vltest.a46_rows', (pg_catalog.current_setting('vltest.a46_rows')::int + v_n)::text, true);
  perform pg_catalog.set_config('vltest.a46_steps', (pg_catalog.current_setting('vltest.a46_steps')::int + 1)::text, true);
  return v_res;
end
$$;
grant execute on all functions in schema vltest to authenticated;

-- 情境要用的資料：攤販甲投稿兩筆（一筆核准、一筆退回）
select vltest.set_claims(vltest.user1_id(), 'aal1');
set local role authenticated;
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000004', 'update', 1, '{"description":"稽核測試投稿（核准）"}'),
       ('venues', 'de000001-0000-4000-a000-000000000005', 'update', 1, '{"description":"稽核測試投稿（退回）"}');
reset role;

do $$
declare
  v_near numeric;
begin
  perform set_config('vltest.a46_sub_ok', (select id::text from public.submissions where patch ->> 'description' = '稽核測試投稿（核准）'), true);
  perform set_config('vltest.a46_sub_ng', (select id::text from public.submissions where patch ->> 'description' = '稽核測試投稿（退回）'), true);
  -- 梧棲外海、離岸 500 公尺內但不在任何鄉鎮市區內的點（新增時會標「位置要確認」）；算法同 88
  select min(x) into v_near
    from generate_series(120.40::numeric, 120.53, 0.0005) x
   where private.point_in_taiwan(x, 24.25, 300)
     and not exists (select 1 from private.admin_area_boundaries b
                      where b.level = 'district'
                        and extensions.st_covers(b.boundary, extensions.st_setsrid(extensions.st_makepoint(x, 24.25), 4326)));
  assert v_near is not null, '找不到梧棲外海的測試座標（行政區界資料變了？）';
  perform set_config('vltest.a46_near_lng', v_near::text, true);

  -- 起點：快照、最後一筆稽核、沒有稽核的表的指紋
  perform set_config('vltest.a46_actor', vltest.admin_id()::text, true);
  perform set_config('vltest.a46_last', coalesce((select max(id) from private.audit_log), 0)::text, true);
  perform set_config('vltest.a46_rows', '0', true);
  perform set_config('vltest.a46_steps', '0', true);
  insert into vltest.a46_snap select * from vltest.a46_rows();
  perform set_config('vltest.a46_other_fp', vltest.fingerprint(array(
    select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and not exists (select 1 from pg_trigger tg where tg.tgrelid = c.oid and tg.tgname = 't99_audit'))), true);
end
$$;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  t date := public.taipei_today();
  v jsonb;
  v1 uuid; v2 uuid; v3 uuid; v4 uuid; v5 uuid; v6 uuid;
  s1 uuid; s2 uuid; s3 uuid;
  p1 uuid; p2 uuid;
  rc uuid;
  b uuid;
  src uuid;
  ds uuid;
  v2_code text;
  v_sub_ok uuid := current_setting('vltest.a46_sub_ok')::uuid;
  v_sub_ng uuid := current_setting('vltest.a46_sub_ng')::uuid;
begin
  -- 新增場地：草稿（電話確認）與已發佈（官方公告）；各建一個來源
  v := vltest.a46_step('新增場地（草稿）',
    $q$select public.admin_create_venue('{"name":"稽核測試草稿","lng":120.68178,"lat":24.13955}', 'phone')$q$);
  v1 := (v ->> 'id')::uuid;
  v := vltest.a46_step('新增場地（發佈）',
    $q$select public.admin_create_venue('{"name":"稽核測試市場","venue_kind":"public_market","legal_basis":"public_market","lng":120.69786,"lat":24.13716,"address":"臺中市東區稽核路1號","manager_org":"稽核測試管理委員會","status":"published"}', 'official_notice', 'https://www.taichung.gov.tw/notice/46')$q$);
  v2 := (v ->> 'id')::uuid;
  v2_code := v ->> 'short_id';

  -- 營業時段、攤位費（方案＋費用項目）、招商
  v := vltest.a46_step('新增營業時段', format(
    $q$select public.admin_add_session(%L, '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"17:00","closes_at":"23:00"}', 'onsite')$q$, v2));
  s1 := (v ->> 'id')::uuid;
  v := vltest.a46_step('新增攤位費', format(
    $q$select public.admin_add_fee_plan(%L, '{"plan_label":"一般攤位","components":[{"component":"rent","amount_min":3000,"unit":"per_month"},{"component":"cleaning","amount_min":50,"unit":"per_operating_day"}]}', 'phone', null)$q$, v2));
  p1 := (v ->> 'id')::uuid;
  v := vltest.a46_step('新增招商', format(
    $q$select public.admin_add_recruitment(%L, '{"status":"not_announced"}', 'phone', null)$q$, v2));
  rc := (v ->> 'id')::uuid;
  v := vltest.a46_step('更新招商（原地更新）', format(
    $q$select public.admin_update_recruitment(%L, 1, '{"status":"full","contact_note":"稽核測試自治會"}', 'onsite', null)$q$, rc));

  -- 確認資料仍正確（內容不動，只換來源與可信度）
  v := vltest.a46_step('仍正確（營業時段）', format(
    $q$select public.admin_confirm_fact('venue_session', %L, %s, 'official_notice', 'https://www.taichung.gov.tw/notice/46c')$q$,
    s1, (select version from public.venue_sessions where id = s1)));
  v := vltest.a46_step('仍正確（場地）', format(
    $q$select public.admin_confirm_fact('venue_core', %L, %s, 'phone', null)$q$, v2, (select version from public.venues where id = v2)));

  -- 修改攤位費：改價（舊方案到生效日為止＋新方案）、更正（填錯的軟刪除＋新方案沿用期間）
  v := vltest.a46_step('改價', format(
    $q$select public.admin_replace_fee_plan(%L, %s, 'change', %L, '{"plan_label":"一般攤位","components":[{"component":"rent","amount_min":3500,"unit":"per_month"}]}', 'phone', null)$q$,
    p1, (select version from public.stall_fee_plans where id = p1), t + 10));
  p2 := (v ->> 'id')::uuid;
  v := vltest.a46_step('更正攤位費', format(
    $q$select public.admin_replace_fee_plan(%L, %s, 'correct', null, '{"plan_label":"一般攤位","components":[{"component":"rent","amount_min":3600,"unit":"per_month"}]}', 'phone', null)$q$,
    p2, (select version from public.stall_fee_plans where id = p2)));

  -- 修改／結束營業時段：從某天起改、更正、結束
  v := vltest.a46_step('時段從某天起改', format(
    $q$select public.admin_replace_session(%L, %s, 'change', %L, '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"18:00","closes_at":"23:30"}', 'phone', null)$q$,
    s1, (select version from public.venue_sessions where id = s1), t + 10));
  s2 := (v ->> 'id')::uuid;
  v := vltest.a46_step('時段更正', format(
    $q$select public.admin_replace_session(%L, %s, 'correct', null, '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"18:30","closes_at":"23:30"}', 'phone', null)$q$,
    s2, (select version from public.venue_sessions where id = s2)));
  s3 := (v ->> 'id')::uuid;
  v := vltest.a46_step('時段結束', format(
    $q$select public.admin_replace_session(%L, %s, 'end', %L, null, 'phone', null)$q$,
    s3, (select version from public.venue_sessions where id = s3), t + 20));

  -- 刪除（建錯了）：營業時段、攤位費方案、招商（軟刪除＋原因，不建來源）
  v := vltest.a46_step('刪除建錯的時段', format($q$select public.admin_delete_fact('venue_session', %L, %s, '建到別的場地')$q$,
    s3, (select version from public.venue_sessions where id = s3)));
  v := vltest.a46_step('刪除建錯的攤位費', format($q$select public.admin_delete_fact('stall_fee', %L, %s, '重複建立')$q$,
    p1, (select version from public.stall_fee_plans where id = p1)));
  v := vltest.a46_step('刪除建錯的招商', format($q$select public.admin_delete_fact('recruitment', %L, %s, '建到別的場地')$q$,
    rc, (select version from public.recruitments where id = rc)));

  -- 休市：新增（官方公告，建來源）、取消（整列刪除；稽核要記下整列舊內容才還原得出來）
  v := vltest.a46_step('新增休市', format(
    $q$select public.admin_add_closure(%L, %L, 'official_notice', 'https://www.taichung.gov.tw/notice/46h')$q$,
    v2, jsonb_build_object('first_day', t + 30, 'last_day', t + 32, 'reason', 'lunar_new_year', 'note', '除夕到初二休市')));
  v := vltest.a46_step('取消休市', format($q$select public.admin_delete_closure(%L)$q$, (v ->> 'id')::uuid));

  -- 修改基本資料（查證後修改）、只改錯字
  v := vltest.a46_step('修改基本資料', format($q$select public.admin_update_venue(%L, %s, %L, 'phone')$q$,
    v2, (select version from public.venues where id = v2),
    '{"name":"稽核測試市場","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市東區稽核路1號","manager_org":"稽核測試管理委員會","website_url":"https://www.example.org/a46","social_url":null}'));
  v := vltest.a46_step('只改錯字', format($q$select public.admin_fix_venue_typo(%L, %s, %L)$q$,
    v2, (select version from public.venues where id = v2),
    '{"name":"稽核測試市場二","address":"臺中市東區稽核路2號","manager_org":"稽核測試管理委員會（改）"}'));
  -- 別名與簡介（不算重新確認）
  v := vltest.a46_step('別名與簡介', format($q$select public.admin_update_venue_about(%L, %s, %L, %L)$q$,
    v2, (select version from public.venues where id = v2), '{稽核別名甲,稽核別名乙}', '稽核測試簡介'));

  -- 改回草稿／發佈、暫停營業／恢復營業
  v := vltest.a46_step('改回草稿', format($q$select public.admin_set_venue_status(%L, %s, 'draft')$q$,
    v2, (select version from public.venues where id = v2)));
  v := vltest.a46_step('發佈', format($q$select public.admin_set_venue_status(%L, %s, 'published')$q$,
    v2, (select version from public.venues where id = v2)));
  -- 一次發佈（同一套稽核：每個場地一筆，只記狀態與版本號）
  v := vltest.a46_step('改回草稿（一次發佈前）', format($q$select public.admin_set_venue_status(%L, %s, 'draft')$q$,
    v2, (select version from public.venues where id = v2)));
  v := vltest.a46_step('一次發佈', format($q$select public.admin_publish_venues(%L)$q$,
    jsonb_build_array(jsonb_build_object('id', v2, 'version', (select version from public.venues where id = v2)))));
  assert (v ->> 'published')::int = 1, '一次發佈：' || v::text;
  v := vltest.a46_step('暫停營業', format($q$select public.admin_set_venue_operating_status(%L, %s, 'temporarily_closed', 'phone')$q$,
    v2, (select version from public.venues where id = v2)));
  v := vltest.a46_step('恢復營業', format($q$select public.admin_set_venue_operating_status(%L, %s, 'published', 'onsite')$q$,
    v2, (select version from public.venues where id = v2)));

  -- 改位置：只修正標記（不建來源）、查證後修改（換區、建來源）；位置要確認 →「位置沒錯」
  v := vltest.a46_step('改位置（只修正標記）', format(
    $q$select public.admin_update_venue_location(%L, %s, 120.6975004, 24.1375996, 'gps', 'fix')$q$,
    v2, (select version from public.venues where id = v2)));
  v := vltest.a46_step('改位置（查證後修改）', format(
    $q$select public.admin_update_venue_location(%L, %s, 120.6267, 24.18305, 'pin', 'verified', 'onsite')$q$,
    v2, (select version from public.venues where id = v2)));
  v := vltest.a46_step('新增場地（位置要確認）', format($q$select public.admin_create_venue(%L, 'onsite')$q$,
    jsonb_build_object('name', '稽核測試海邊市集', 'lng', current_setting('vltest.a46_near_lng')::numeric, 'lat', 24.25)));
  v3 := (v ->> 'id')::uuid;
  assert (v ->> 'needs_review')::boolean, '海邊的點要標「位置要確認」：' || v::text;
  v := vltest.a46_step('位置沒錯', format($q$select public.admin_accept_venue_location(%L, %s)$q$,
    v3, (select version from public.venues where id = v3)));
  -- 改行政區：人工指定附近的另一區（清掉位置要確認）、改回依位置自動判定（又歸到最近的區、標位置要確認）
  v := vltest.a46_step('改行政區（人工指定）', format($q$select public.admin_set_venue_district(%L, %s, %L)$q$,
    v3, (select version from public.venues where id = v3),
    (select c ->> 'code' from jsonb_array_elements(public.admin_venue_district_options(v3) -> 'candidates') c
      where c ->> 'code' <> (select district_code from public.venues where id = v3) limit 1)));
  assert v ->> 'district_source' = 'manual', '改行政區要真的寫入人工指定：' || v::text;
  v := vltest.a46_step('改行政區（改回自動判定）', format($q$select public.admin_set_venue_district(%L, %s, null)$q$,
    v3, (select version from public.venues where id = v3)));
  assert v ->> 'district_source' = 'nearest' and (v ->> 'needs_review')::boolean, '改回自動判定：又歸到最近的區：' || v::text;

  -- 刪除（建錯了）：軟刪除
  v := vltest.a46_step('刪除草稿', format($q$select public.admin_delete_venue(%L, %s, '重複建立')$q$,
    v1, (select version from public.venues where id = v1)));

  -- 只調整合法性分類（私人場地 ↔ 民有市場；不建來源、不改確認時間）
  v := vltest.a46_step('新增場地（私人場地）',
    $q$select public.admin_create_venue('{"name":"稽核測試民有市場","legal_basis":"private_land","lng":120.68500,"lat":24.14200}', 'phone')$q$);
  v5 := (v ->> 'id')::uuid;
  v := vltest.a46_step('改分類（私人場地→民有市場）', format($q$select public.admin_reclassify_legal_basis(%L, %s, 'private_market')$q$,
    v5, (select version from public.venues where id = v5)));
  assert v ->> 'legal_basis' = 'private_market' and v ->> 'previous_legal_basis' = 'private_land', '改分類：' || v::text;
  -- 只調整場地類型（其他 → 民有市場；不建來源、不改確認時間）
  v := vltest.a46_step('改類型（其他→民有市場）', format($q$select public.admin_reclassify_venue_kind(%L, %s, 'private_market')$q$,
    v5, (select version from public.venues where id = v5)));
  assert v ->> 'venue_kind' = 'private_market' and v ->> 'previous_venue_kind' = 'other', '改類型：' || v::text;

  -- 攤位清單（ADR-0020）：新增（建來源＋清單＋營業項目）、內容一樣（什麼都不寫）、新版整份換掉（刪舊的、連營業項目）
  v := vltest.a46_step('攤位清單（新增）', format($q$select public.admin_put_stall_lists(%L, %L)$q$,
    '{"kind":"gov_open_data","title":"稽核測試攤位清單","publisher":"臺中市政府","url":"https://opendata.taichung.gov.tw/dataset/a46-stalls"}',
    jsonb_build_array(jsonb_build_object('venue_id', v2, 'kind', 'items', 'is_complete', true, 'as_of', '2026-01-02',
      'total_stalls', 3, 'vacant_stalls', 1, 'items', '[["地瓜球",2],["雞排",1]]'::jsonb))));
  assert (v ->> 'created')::int = 1, '攤位清單新增：' || v::text;
  v := vltest.a46_step('攤位清單（內容一樣）', format($q$select public.admin_put_stall_lists(%L, %L)$q$,
    '{"kind":"gov_open_data","title":"稽核測試攤位清單","publisher":"臺中市政府","url":"https://opendata.taichung.gov.tw/dataset/a46-stalls"}',
    jsonb_build_array(jsonb_build_object('venue_id', v2, 'kind', 'items', 'is_complete', true, 'as_of', '2026-01-02',
      'total_stalls', 3, 'vacant_stalls', 1, 'items', '[["雞排",1],["地瓜球",2]]'::jsonb))));
  assert (v ->> 'unchanged')::int = 1, '攤位清單內容一樣：' || v::text;
  v := vltest.a46_step('攤位清單（新版換掉）', format($q$select public.admin_put_stall_lists(%L, %L)$q$,
    '{"kind":"gov_open_data","title":"稽核測試攤位清單","publisher":"臺中市政府","url":"https://opendata.taichung.gov.tw/dataset/a46-stalls"}',
    jsonb_build_array(jsonb_build_object('venue_id', v2, 'kind', 'items', 'is_complete', true, 'as_of', '2026-02-03',
      'total_stalls', 4, 'items', '[["地瓜球",3],["雞排",1]]'::jsonb))));
  assert (v ->> 'replaced')::int = 1, '攤位清單新版：' || v::text;

  -- 寫入包寫招商（ADR-0017 補充二十）：新增（建來源＋招商，一律待驗證）、內容一樣（什麼都不寫）
  v := vltest.a46_step('寫入包招商（新增）', format($q$select public.admin_put_recruitments(%L, %L)$q$,
    '{"kind":"official_site","title":"稽核測試招商公告","publisher":"稽核測試市場處","url":"https://www.example.org/a46-recruit"}',
    jsonb_build_array(jsonb_build_object('venue_id', v2, 'recruitment',
      jsonb_build_object('status', 'open', 'apply_end', to_char(t + 20, 'YYYY-MM-DD'), 'quota', 3)))));
  assert (v ->> 'created')::int = 1, '寫入包招商新增：' || v::text;
  v := vltest.a46_step('寫入包招商（內容一樣）', format($q$select public.admin_put_recruitments(%L, %L)$q$,
    '{"kind":"official_site","title":"稽核測試招商公告","publisher":"稽核測試市場處","url":"https://www.example.org/a46-recruit"}',
    jsonb_build_array(jsonb_build_object('venue_id', v2, 'recruitment',
      jsonb_build_object('status', 'open', 'apply_end', to_char(t + 20, 'YYYY-MM-DD'), 'quota', 3)))));
  assert (v ->> 'unchanged')::int = 1, '寫入包招商內容一樣：' || v::text;
  -- 換新版（ADR-0017 補充三十）：同一筆換成新內容與新來源，不是多加一筆
  rc := (select r.id from public.recruitments r where r.venue_id = v2 and r.quota = 3 and r.deleted_at is null);
  v := vltest.a46_step('寫入包招商（換掉舊的）', format($q$select public.admin_put_recruitments(%L, %L)$q$,
    '{"kind":"official_site","title":"稽核測試招商公告（下個月）","publisher":"稽核測試市場處","url":"https://www.example.org/a46-recruit-2"}',
    jsonb_build_array(jsonb_build_object('venue_id', v2, 'recruitment', '{"status":"full"}'::jsonb,
      'replaces', jsonb_build_object('id', rc, 'version', (select version from public.recruitments where id = rc))))));
  assert (v ->> 'replaced')::int = 1 and v -> 'items' -> 0 ->> 'recruitment_id' = rc::text, '寫入包招商換掉舊的：' || v::text;

  -- 寫入包寫休市（ADR-0017 補充四十一）：新增（建來源＋每一段休市）、都已經有了（什麼都不寫）
  v := vltest.a46_step('寫入包休市（新增）', format($q$select public.admin_put_closures(%L, %L, %L)$q$,
    '{"kind":"official_site","title":"稽核測試休市日","publisher":"稽核測試市場處","url":"https://www.example.org/a46-close"}',
    array[v2], jsonb_build_array(
      jsonb_build_object('first_day', t + 50, 'last_day', t + 50, 'reason', 'other', 'note', '稽核測試休市說明'),
      jsonb_build_object('first_day', t + 60, 'last_day', t + 64, 'reason', 'lunar_new_year'))));
  assert (v ->> 'created')::int = 2, '寫入包休市新增：' || v::text;
  v := vltest.a46_step('寫入包休市（都已經有了）', format($q$select public.admin_put_closures(%L, %L, %L)$q$,
    '{"kind":"official_site","title":"稽核測試休市日","publisher":"稽核測試市場處","url":"https://www.example.org/a46-close"}',
    array[v2], jsonb_build_array(jsonb_build_object('first_day', t + 60, 'last_day', t + 64, 'reason', 'other'))));
  assert (v ->> 'unchanged')::int = 1, '寫入包休市都已經有了：' || v::text;

  -- Dashboard 用的舊 RPC
  v := vltest.a46_step('admin_upsert_venue（新增）',
    $q$select public.admin_upsert_venue('{"name":"稽核測試 upsert 市場","venue_kind":"public_market","legal_basis":"public_market","lng":120.6800,"lat":24.1580,"status":"published"}')$q$);
  v4 := (v ->> 'id')::uuid;
  v := vltest.a46_step('admin_upsert_venue（修改）', format($q$select public.admin_upsert_venue(%L)$q$,
    jsonb_build_object('id', v4, 'version', (select version from public.venues where id = v4), 'legal_basis', 'vendor_zone')));
  v := vltest.a46_step('admin_set_venue_location', format($q$select public.admin_set_venue_location(%L, 120.6905, 24.1405)$q$, v4));

  -- CSV 匯入：場地（建來源＋草稿場地；和示意場地同名 150 公尺內的列不新增）
  v := vltest.a46_step('開始匯入（場地）',
    $q$select public.admin_start_import('venues', 'a46.csv', '{"kind":"gov_open_data","title":"稽核測試開放資料","publisher":"臺中市政府","url":"https://opendata.taichung.gov.tw/dataset/46"}')$q$);
  b := (v ->> 'batch_id')::uuid;
  v := vltest.a46_step('匯入列（場地）', format($q$select to_jsonb(public.admin_import_rows(%L, %L))$q$, b,
    '[{"row_no":2,"raw":{"name":"稽核匯入南屯市集","lng":120.61797,"lat":24.14158}},{"row_no":3,"raw":{"name":"【示意】北區民俗夜市","lng":120.68238,"lat":24.15790}}]'));
  v := vltest.a46_step('套用匯入（場地）', format($q$select public.admin_apply_import_batch(%L)$q$, b));

  -- 寫入包補管理單位與電話（ADR-0017 補充二十九）：還沒有人查證過、兩欄都空白的場地
  v6 := (select id from public.venues where name = '稽核匯入南屯市集' and deleted_at is null);
  v := vltest.a46_step('補管理單位與電話（寫入包）', format($q$select public.admin_fill_venue_contact(%L, %s, %L)$q$,
    v6, (select version from public.venues where id = v6),
    '{"manager_org":"稽核測試市集籌備處","contact_phone":"04-22223333"}'));
  assert v -> 'filled' = '["manager_org","contact_phone"]'::jsonb, '補管理單位與電話：' || v::text;
  -- 寫入包改正自己寫錯的電話（ADR-0017 補充三十四）：剛剛補的那一支換成正確的
  v := vltest.a46_step('改正寫錯的電話（寫入包）', format(
    $q$select public.admin_correct_venue_phone(%L, %s, '04-2222-3333', '04-2222-4444')$q$,
    v6, (select version from public.venues where id = v6)));
  assert v ->> 'contact_phone' = '04-2222-4444' and v ->> 'previous_contact_phone' = '04-2222-3333', '改正寫錯的電話：' || v::text;

  -- 寫入包改營業狀態：公開、還沒有人查證過的場地 → 每次建一筆來源、換狀態與來源。
  -- 暫停營業、恢復營業（ADR-0017 補充四十二）：整座拆掉重建、蓋好又開；已歇業（補充二十六）：不再營業
  v := vltest.a46_step('發佈匯入的場地', format($q$select public.admin_set_venue_status(%L, %s, 'published')$q$,
    v6, (select version from public.venues where id = v6)));
  v := vltest.a46_step('標暫停營業（寫入包）', format($q$select public.admin_mark_venue_paused(%L, %s, true, %L)$q$,
    v6, (select version from public.venues where id = v6),
    '{"kind":"news","title":"稽核測試市集拆除重建","publisher":"稽核測試日報","url":"https://news.example.org/a46-pause"}'));
  assert v ->> 'previous_status' = 'published' and v ->> 'status' = 'temporarily_closed', '標暫停營業：' || v::text;
  v := vltest.a46_step('標恢復營業（寫入包）', format($q$select public.admin_mark_venue_paused(%L, %s, false, %L)$q$,
    v6, (select version from public.venues where id = v6),
    '{"kind":"official_site","title":"稽核測試市集重新開幕","publisher":null,"url":"https://www.example.org/a46-reopen"}'));
  assert v ->> 'previous_status' = 'temporarily_closed' and v ->> 'status' = 'published', '標恢復營業：' || v::text;
  v := vltest.a46_step('標已歇業（寫入包）', format($q$select public.admin_mark_venue_closed(%L, %s, %L)$q$,
    v6, (select version from public.venues where id = v6),
    '{"kind":"news","title":"稽核測試市集結束營業","publisher":"稽核測試日報","url":"https://news.example.org/a46"}'));
  assert v ->> 'previous_status' = 'published' and v ->> 'status' = 'permanently_closed', '標已歇業：' || v::text;

  -- CSV 匯入：營業時段、攤位費（指定場地代碼）
  v := vltest.a46_step('開始匯入（時段）',
    $q$select public.admin_start_import('venue_sessions', 'a46-sessions.csv', '{"kind":"organizer_notice","title":"稽核測試時段"}')$q$);
  b := (v ->> 'batch_id')::uuid;
  v := vltest.a46_step('匯入列（時段）', format($q$select to_jsonb(public.admin_import_rows(%L, %L))$q$, b,
    jsonb_build_array(jsonb_build_object('row_no', 1, 'raw', jsonb_build_object('venue_short_id', v2_code,
      'session_type', 'morning_market', 'recurrence', '{"kind":"weekly","byday":[2,4]}'::jsonb, 'opens_at', '06:00', 'closes_at', '12:00')))));
  v := vltest.a46_step('套用匯入（時段）', format($q$select public.admin_apply_import_batch(%L)$q$, b));
  v := vltest.a46_step('開始匯入（攤位費）',
    $q$select public.admin_start_import('stall_fee_plans', 'a46-fees.csv', '{"kind":"official_site","title":"稽核測試攤位費","url":"https://example.org/a46-fees"}')$q$);
  b := (v ->> 'batch_id')::uuid;
  v := vltest.a46_step('匯入列（攤位費）', format($q$select to_jsonb(public.admin_import_rows(%L, %L))$q$, b,
    jsonb_build_array(jsonb_build_object('row_no', 1, 'raw', jsonb_build_object('venue_short_id', v2_code,
      'plan_label', '臨時攤', 'components', '[{"component":"rent","amount_min":300,"unit":"per_operating_day"}]'::jsonb)))));
  v := vltest.a46_step('套用匯入（攤位費）', format($q$select public.admin_apply_import_batch(%L)$q$, b));

  -- 寫入包結束攤位費方案（ADR-0017 補充三十）：以前就開始的有效到昨天、今天才開始的軟刪除
  v := vltest.a46_step('直接新增方案（以前就開始）', format(
    $q$with i as (insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
                  values (%L, '舊版空攤', daterange(%L, null), %L) returning id) select to_jsonb(id) from i$q$,
    v2, t - 20, (select source_id from public.stall_fee_plans where venue_id = v2 and plan_label = '臨時攤')));
  p1 := (v #>> '{}')::uuid;
  v := vltest.a46_step('結束攤位費方案（寫入包）', format($q$select public.admin_end_fee_plan(%L, %s)$q$,
    p1, (select version from public.stall_fee_plans where id = p1)));
  assert v ->> 'mode' = 'ended', '結束攤位費方案：' || v::text;
  p2 := (select id from public.stall_fee_plans where venue_id = v2 and plan_label = '臨時攤');
  v := vltest.a46_step('結束攤位費方案（還沒生效過）', format($q$select public.admin_end_fee_plan(%L, %s)$q$,
    p2, (select version from public.stall_fee_plans where id = p2)));
  assert v ->> 'mode' = 'deleted', '結束今天才開始的攤位費方案：' || v::text;

  -- 匯入到一半放棄
  v := vltest.a46_step('開始匯入（放棄）', $q$select public.admin_start_import('venues', 'a46-cancel.csv', '{"kind":"other","title":"稽核測試放棄"}')$q$);
  b := (v ->> 'batch_id')::uuid;
  v := vltest.a46_step('匯入列（放棄）', format($q$select to_jsonb(public.admin_import_rows(%L, %L))$q$, b,
    '[{"row_no":2,"raw":{"name":"稽核測試不會建立","lng":120.70,"lat":24.15}}]'));
  v := vltest.a46_step('放棄匯入', format($q$select public.admin_cancel_import_batch(%L)$q$, b));

  -- 舊的匯入流程（Dashboard）：疑似重複的列改成略過後再套用
  v := vltest.a46_step('建立匯入批次（舊）',
    $q$select to_jsonb(public.admin_create_import_batch('venues', 'de000000-0000-4000-a000-000000000001', 'a46-old.csv'))$q$);
  b := (v #>> '{}')::uuid;
  v := vltest.a46_step('匯入列（舊）', format($q$select to_jsonb(public.admin_import_rows(%L, %L))$q$, b,
    '[{"row_no":1,"raw":{"name":"【示意】北區民俗夜市","lng":120.68238,"lat":24.15790}},{"row_no":2,"raw":{"name":"稽核測試舊匯入","venue_kind":"fair_ground","lng":120.64,"lat":24.15}}]'));
  v := vltest.a46_step('套用匯入（舊）', format($q$select public.admin_apply_import_batch(%L)$q$, b));
  v := vltest.a46_step('疑似重複改成略過', format($q$select public.admin_resolve_import_row(%L, 1, 'skip')$q$, b));
  v := vltest.a46_step('再套用（舊）', format($q$select public.admin_apply_import_batch(%L)$q$, b));

  -- 管理員直接寫表（Dashboard 或 policy 允許的路徑，不經 RPC）也要留稽核；內容沒變的修改不留
  src := (select source_id from public.venue_sessions where id = s1);
  v := vltest.a46_step('直接改表（內容沒變）', format(
    $q$with u as (update public.data_sources set title = title where id = %L returning 1) select to_jsonb(count(*)) from u$q$, src));
  assert v = '1'::jsonb, '內容沒變的修改要真的改到 1 列（不然「不留紀錄」沒有意義）：' || v::text;
  v := vltest.a46_step('直接改表', format(
    $q$with u as (update public.data_sources set note = '稽核測試直接修改' where id = %L returning 1) select to_jsonb(count(*)) from u$q$, src));
  assert v = '1'::jsonb, '直接修改要改到 1 列：' || v::text;
  v := vltest.a46_step('直接新增',
    $q$with i as (insert into public.data_sources (kind, title) values ('other', '稽核測試直接新增') returning id) select to_jsonb(id) from i$q$);
  ds := (v #>> '{}')::uuid;
  v := vltest.a46_step('直接刪除', format(
    $q$with d as (delete from public.data_sources where id = %L returning 1) select to_jsonb(count(*)) from d$q$, ds));
  assert v = '1'::jsonb, '直接刪除要刪到 1 列：' || v::text;
  -- 沒有 uuid id 的表（venue_goods 只有複合主鍵）：新增／刪除的紀錄裡有主鍵欄位，認得出是哪一列。
  -- 已知限制：這類表「修改」時紀錄只有改到的欄位、row_id 是空的，認不出是哪一列（目前沒有任何 RPC 會修改它們）
  v := vltest.a46_step('直接新增（複合主鍵）', format(
    $q$with i as (insert into public.venue_goods (venue_id, category_code) values (%L, 'agri') returning 1) select to_jsonb(count(*)) from i$q$, v2));
  v := vltest.a46_step('直接刪除（複合主鍵）', format(
    $q$with d as (delete from public.venue_goods where venue_id = %L and category_code = 'agri' returning 1) select to_jsonb(count(*)) from d$q$, v2));
  assert v = '1'::jsonb, '複合主鍵的直接刪除要刪到 1 列：' || v::text;

  -- 審核投稿（管理員 aal2 也能審核）：核准會改場地並記下投稿 id；退回只改投稿狀態
  v := vltest.a46_step('核准投稿', format($q$select public.approve_submission(%L)$q$, v_sub_ok), v_sub_ok);
  v := vltest.a46_step('退回投稿', format($q$select public.reject_submission(%L, '資料不足，請附公告網址')$q$, v_sub_ng));

  -- 匯出使用統計（volatile 但只讀）：不能留下任何寫入
  v := vltest.a46_step('匯出統計',
    $q$select coalesce(jsonb_agg(x), '[]'::jsonb) from public.admin_analytics_export('funnel', public.taipei_today() - 7, public.taipei_today()) x$q$);
end
$$;
reset role;

-- B 的總結：每一支會寫資料的管理 RPC 都在情境裡（目錄列出 volatile 的：stable／immutable 的函式裡
-- 寫資料會直接報錯，不可能寫）；比對過的列數夠多；沒有稽核的表沒被動到
do $$
declare
  v_missing text[];
begin
  v_missing := array(
    select p.proname::text
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f' and p.provolatile = 'v'
       and (p.proname like 'admin\_%' or p.proname in ('approve_submission', 'reject_submission'))
    except
    select fn from vltest.a46_called
    order by 1);
  assert v_missing = '{}', '這些會寫資料的管理 RPC 沒有放進稽核情境：' || v_missing::text;
  assert current_setting('vltest.a46_steps')::int >= 50, '情境步數：' || current_setting('vltest.a46_steps');
  assert current_setting('vltest.a46_rows')::int >= 70, '比對過的列數太少（情境沒寫到東西？）：' || current_setting('vltest.a46_rows');
  assert vltest.fingerprint(array(
    select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and not exists (select 1 from pg_trigger tg where tg.tgrelid = c.oid and tg.tgname = 't99_audit'))) = current_setting('vltest.a46_other_fp'),
    '管理寫入動到了沒有稽核的表';
end
$$;

rollback;
\o
