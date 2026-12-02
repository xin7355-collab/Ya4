-- =====================================================================
-- 測試 86：部署後健康檢查的「工作人員帳號」查詢（scripts/supabase/verify-remote-staff.sql）
--   - 沒有工作人員 → 全部 0
--   - 管理員只按了「開始設定」（因子 unverified）→ 不算完成兩步驟驗證
--   - 輸入正確驗證碼（verified）→ 算完成；同一人同時是管理員與審核員、或有兩個因子，都只算一位
--   - 其他種類的因子（phone）不算；不是工作人員的帳號就算完成兩步驟驗證也不算
-- 查詢由 test-local.sh 設定的 VL_REPO_ROOT 讀入、用 execute 執行：測的就是正式環境跑的那一份檔案。
-- =====================================================================
\o /dev/null
\set staff_sql `cat "$VL_REPO_ROOT/scripts/supabase/verify-remote-staff.sql"`
begin;

select set_config('vltest.staff_sql', :'staff_sql', true);

-- 執行查詢，把唯一的那一列轉成 jsonb（欄位名稱 → 人數）；去掉結尾分號才能包成子查詢
create function vltest.staff_counts() returns jsonb language plpgsql as $$
declare
  v_row jsonb;
begin
  execute 'select pg_catalog.to_jsonb(t) from ('
    || pg_catalog.regexp_replace(pg_catalog.current_setting('vltest.staff_sql'), ';\s*$', '')
    || E'\n) t'
    into v_row;
  return v_row;
end
$$;

do $$
declare
  v_a uuid := '86868686-0000-4000-8000-00000000000a'; -- 管理員
  v_m uuid := '86868686-0000-4000-8000-00000000000b'; -- 審核員
  v_u uuid := '86868686-0000-4000-8000-00000000000c'; -- 一般帳號（不是工作人員）
  v_row jsonb;
begin
  assert pg_catalog.length(pg_catalog.current_setting('vltest.staff_sql')) > 200,
    '讀不到 scripts/supabase/verify-remote-staff.sql（test-local.sh 要設定 VL_REPO_ROOT）';
  -- 從乾淨的狀態開始（整個檔案最後 rollback，不影響其他測試）
  delete from private.user_roles;
  delete from auth.mfa_factors;
  delete from auth.users;

  v_row := vltest.staff_counts();
  assert v_row = '{"admins":0,"moderators":0,"staff":0,"staff_with_totp":0}'::jsonb, '沒有工作人員：' || v_row::text;

  insert into auth.users (id, email, email_confirmed_at) values
    (v_a, 'admin@test.invalid', pg_catalog.now()),
    (v_m, 'moderator@test.invalid', pg_catalog.now()),
    (v_u, 'user@test.invalid', pg_catalog.now());
  insert into private.user_roles (user_id, role) values (v_a, 'admin');
  v_row := vltest.staff_counts();
  assert v_row = '{"admins":1,"moderators":0,"staff":1,"staff_with_totp":0}'::jsonb,
    '管理員還沒設定兩步驟驗證：' || v_row::text;

  insert into auth.mfa_factors (user_id, factor_type, status) values (v_a, 'totp', 'unverified');
  v_row := vltest.staff_counts();
  assert (v_row ->> 'staff_with_totp')::int = 0, '只按了「開始設定」（unverified）不算完成：' || v_row::text;

  update auth.mfa_factors set status = 'verified' where user_id = v_a;
  v_row := vltest.staff_counts();
  assert v_row = '{"admins":1,"moderators":0,"staff":1,"staff_with_totp":1}'::jsonb,
    '輸入正確驗證碼後算完成：' || v_row::text;

  insert into private.user_roles (user_id, role) values (v_a, 'moderator');
  insert into auth.mfa_factors (user_id, factor_type, status) values (v_a, 'totp', 'verified');
  v_row := vltest.staff_counts();
  assert v_row = '{"admins":1,"moderators":1,"staff":1,"staff_with_totp":1}'::jsonb,
    '同一人兩個角色、兩個因子都只算一位：' || v_row::text;

  insert into private.user_roles (user_id, role) values (v_m, 'moderator');
  insert into auth.mfa_factors (user_id, factor_type, status) values (v_m, 'phone', 'verified');
  v_row := vltest.staff_counts();
  assert v_row = '{"admins":1,"moderators":2,"staff":2,"staff_with_totp":1}'::jsonb,
    '簡訊因子（phone）不算 TOTP：' || v_row::text;

  insert into auth.mfa_factors (user_id, factor_type, status) values (v_u, 'totp', 'verified');
  v_row := vltest.staff_counts();
  assert (v_row ->> 'staff_with_totp')::int = 1, '不是工作人員的帳號不算：' || v_row::text;

  insert into auth.mfa_factors (user_id, factor_type, status) values (v_m, 'totp', 'verified');
  v_row := vltest.staff_counts();
  assert v_row = '{"admins":1,"moderators":2,"staff":2,"staff_with_totp":2}'::jsonb,
    '審核員也完成後全部算完成：' || v_row::text;
end
$$;

rollback;
