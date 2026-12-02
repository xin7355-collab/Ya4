-- =====================================================================
-- 測試 85：指定第一位管理員（scripts/supabase/grant-first-admin.sql，由 GitHub Actions 執行一次）
--   - 沒有帳號 → VL_NO_USERS；Email 未驗證 → VL_USER_NOT_CONFIRMED；兩個帳號 → VL_TOO_MANY_USERS:2
--   - 剛好一個已驗證帳號 → 成為 admin（granted_by 為空）＋一筆稽核紀錄，並持有 advisory lock
--   - 已經有管理員 → VL_ALREADY_HAS_ADMIN（之後多了帳號也不會再多一位管理員）
--   - 任何條件不符都不留下角色或稽核紀錄
--   - 指定後該帳號完成 MFA（aal2）時 is_admin() 為真（與 App 的管理員判斷接起來）
-- 腳本由 test-local.sh 設定的 VL_REPO_ROOT 讀入、用 execute 執行：這樣才能比對錯誤代碼，又不會在紀錄留下 ERROR。
-- =====================================================================
\o /dev/null
\set grant_sql `cat "$VL_REPO_ROOT/scripts/supabase/grant-first-admin.sql"`
begin;

select set_config('vltest.grant_sql', :'grant_sql', true);

-- 執行腳本，成功回傳 'OK'，失敗回傳錯誤訊息（plpgsql 的例外區塊會把失敗的部分整個退回）
create function vltest.run_grant() returns text language plpgsql as $$
begin
  execute current_setting('vltest.grant_sql');
  return 'OK';
exception when others then
  return sqlerrm;
end
$$;

do $$
declare
  v_a uuid := '85858585-0000-4000-8000-00000000000a';
  v_b uuid := '85858585-0000-4000-8000-00000000000b';
  v_result text;
begin
  assert pg_catalog.length(pg_catalog.current_setting('vltest.grant_sql')) > 200,
    '讀不到 scripts/supabase/grant-first-admin.sql（test-local.sh 要設定 VL_REPO_ROOT）';
  -- 從乾淨的狀態開始（整個檔案最後 rollback，不影響其他測試）
  delete from private.user_roles;
  delete from auth.users;

  v_result := vltest.run_grant();
  assert v_result = 'VL_NO_USERS', '沒有帳號：' || v_result;

  insert into auth.users (id, email) values (v_a, 'founder@test.invalid');
  v_result := vltest.run_grant();
  assert v_result = 'VL_USER_NOT_CONFIRMED', 'Email 未驗證：' || v_result;
  assert not exists (select 1 from private.user_roles), 'Email 未驗證不能寫入角色';

  update auth.users set email_confirmed_at = pg_catalog.now() where id = v_a;
  insert into auth.users (id, email, email_confirmed_at) values (v_b, 'other@test.invalid', pg_catalog.now());
  v_result := vltest.run_grant();
  assert v_result = 'VL_TOO_MANY_USERS:2', '兩個帳號：' || v_result;
  assert not exists (select 1 from private.user_roles), '兩個帳號不能寫入角色';
  assert not exists (select 1 from private.audit_log where table_name = 'user_roles'), '失敗不能留下稽核紀錄';

  delete from auth.users where id = v_b;
  assert not vltest.holds_advisory_lock('vl_grant_first_admin'), '失敗的執行退回時，鎖也一起釋放';
  v_result := vltest.run_grant();
  assert v_result = 'OK', '剛好一個已驗證帳號應該成功：' || v_result;
  assert vltest.holds_advisory_lock('vl_grant_first_admin'), '指定時要持有 advisory lock（防止兩個執行同時指定）';
  assert (select pg_catalog.count(*) from private.user_roles) = 1, '只寫入一筆角色';
  assert exists (select 1 from private.user_roles where user_id = v_a and role = 'admin' and granted_by is null),
    '該帳號成為 admin，授予者為空';
  assert (select pg_catalog.count(*) from private.audit_log
          where table_name = 'user_roles' and row_id = v_a and action = 'insert' and actor_id is null
            and diff ->> 'role' = 'admin' and diff ->> 'via' like 'grant-first-admin%') = 1,
    '留下一筆稽核紀錄';

  v_result := vltest.run_grant();
  assert v_result = 'VL_ALREADY_HAS_ADMIN', '重複執行：' || v_result;
  insert into auth.users (id, email, email_confirmed_at) values (v_b, 'other@test.invalid', pg_catalog.now());
  v_result := vltest.run_grant();
  assert v_result = 'VL_ALREADY_HAS_ADMIN', '之後多了帳號也不能再指定：' || v_result;
  assert (select pg_catalog.count(*) from private.user_roles where role = 'admin') = 1, '還是只有一位管理員';
  assert (select pg_catalog.count(*) from private.audit_log where table_name = 'user_roles') = 1, '稽核紀錄沒有增加';
end
$$;

-- 與 App 的判斷接起來：完成 MFA（aal2）的這個帳號是管理員；沒完成 MFA（aal1）不是
select vltest.set_claims('85858585-0000-4000-8000-00000000000a', 'aal2');
set local role authenticated;
do $$
begin
  assert public.is_admin(), '指定後（aal2）應為管理員';
  assert (public.my_roles() ->> 'is_admin')::boolean, 'my_roles 顯示 is_admin';
end
$$;
reset role;
select vltest.set_claims('85858585-0000-4000-8000-00000000000a', 'aal1');
set local role authenticated;
do $$
begin
  assert not public.is_admin(), '沒完成 MFA（aal1）不是管理員';
end
$$;
reset role;

rollback;
