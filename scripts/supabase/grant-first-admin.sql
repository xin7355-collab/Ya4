-- 指定第一位管理員（由 scripts/supabase/grant-first-admin.sh 執行；ADR-0004：角色只能由 SQL 寫入）。
--
-- 認人的方式：還沒有任何管理員，而且 auth.users 剛好一個帳號、Email 已驗證（創辦人剛在 Supabase 後台建立的那個）。
-- 為什麼不用 Email 指定：公開 repo 的 Actions 輸入與紀錄人人看得到；這樣做完全不必輸入或印出任何帳號資料。
-- 前提是 Supabase 已關閉公開註冊（grant-first-admin.sh 會先檢查），否則別人也能自己註冊、混進「剛好一個」。
-- 之後加第二位工作人員（P1b 審核員）不用這支：改由 Claude 協助以 SQL 指定，並記錄授予者 granted_by。
-- advisory lock：兩個執行同時跑也不會重複指定（.claude/rules/database.md 第 11 條；鍵的寫法與其他 RPC 相同）。
-- 角色表沒有稽核 trigger，所以這裡自己寫一筆稽核紀錄（操作者為空：第一位管理員沒有授予者）。
-- 條件不符一律 raise 'VL_…' 代碼、不寫入任何東西，由腳本翻成中文的下一步。
-- 自我測試：supabase/tests/85_grant_first_admin.sql（npm run db:test）
do $$
declare
  v_users bigint;
  v_uid uuid;
  v_confirmed boolean;
begin
  if pg_catalog.to_regclass('private.user_roles') is null then
    raise exception 'VL_NOT_DEPLOYED';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_grant_first_admin', 0));
  if exists (select 1 from private.user_roles where role = 'admin') then
    raise exception 'VL_ALREADY_HAS_ADMIN';
  end if;
  -- 帳號數與那個帳號在同一個查詢（同一個快照）取得：分兩次查的話，中間有人新增帳號，
  -- 第二次可能拿到另一個帳號（PL/pgSQL 的 select into 遇到多列只取第一列、不報錯）
  select pg_catalog.count(*) over (), u.id, u.email_confirmed_at is not null
    into v_users, v_uid, v_confirmed
    from auth.users u
   limit 1;
  v_users := coalesce(v_users, 0);
  if v_users = 0 then
    raise exception 'VL_NO_USERS';
  elsif v_users > 1 then
    raise exception 'VL_TOO_MANY_USERS:%', v_users;
  end if;
  if not v_confirmed then
    raise exception 'VL_USER_NOT_CONFIRMED';
  end if;
  insert into private.user_roles (user_id, role, granted_by) values (v_uid, 'admin', null);
  insert into private.audit_log (table_name, row_id, action, diff, actor_id)
  values ('user_roles', v_uid, 'insert',
          pg_catalog.jsonb_build_object('role', 'admin', 'via', 'grant-first-admin（GitHub Actions）'), null);
end
$$;
