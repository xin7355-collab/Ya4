-- =====================================================================
-- 測試 45：所有工作人員（admin 與 moderator）都必須完成 MFA（JWT aal = 'aal2'）
--   - admin 角色但 aal1 / 沒有 aal → is_admin() = false、不會因 admin 身分取得 moderator 權限
--   - 所有 admin RPC 與事實表直接寫入都被拒（42501）
--   - 審核員 aal1 → 沒有審核權限（approve/reject/讀草稿/讀投稿佇列都不行）；aal2 → 可審核
--   - private.app_settings.admin_require_mfa = false 時 aal1 也算 admin / 審核員（緊急開關）
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 準備：一筆待審投稿、一個匯入批次、一個草稿場地
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"MFA 測試投稿"}');
reset role;
select set_config('vltest.mfa_sub', (select id::text from public.submissions where patch ->> 'description' = 'MFA 測試投稿'), true);
insert into private.import_batches (id, entity_type) values ('45454545-0000-4000-8000-0000000000b1', 'venues');
insert into private.import_rows (batch_id, row_no, raw) values ('45454545-0000-4000-8000-0000000000b1', 1, '{"name":"x"}');
insert into public.venues (id, name, location, location_method, status, is_demo)
values ('45454545-0000-4000-8000-000000000001', '【示意】MFA 草稿', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'draft', true);

-- ---------------------------------------------------------------------
-- admin 但 aal1：不是 admin
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where patch ->> 'description' = 'MFA 測試投稿');
  v_roles jsonb := public.my_roles();
begin
  assert not public.is_admin(), 'aal1 的 admin 不是 admin';
  assert not public.has_role('admin'), 'has_role(admin) 也需 MFA';
  assert not public.has_role('moderator'), 'aal1 的 admin 不會取得 moderator 權限';
  assert v_roles -> 'roles' = '["admin"]'::jsonb, 'my_roles 仍顯示原始角色（App 用來提示 MFA）：' || v_roles::text;
  assert v_roles ->> 'aal' = 'aal1' and (v_roles ->> 'admin_requires_mfa')::boolean
     and not (v_roles ->> 'is_admin')::boolean and not (v_roles ->> 'is_moderator')::boolean, 'my_roles：' || v_roles::text;

  -- 所有 admin RPC 被拒
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"MFA 測試","lng":120.7,"lat":24.14}')$q$, '42501', 'admin_upsert_venue');
  perform vltest.expect_error($q$select public.admin_set_venue_location('de000001-0000-4000-a000-000000000001', 120.7, 24.14)$q$, '42501', 'admin_set_venue_location');
  perform vltest.expect_error($q$select public.admin_create_import_batch('venues')$q$, '42501', 'admin_create_import_batch');
  perform vltest.expect_error($q$select public.admin_import_rows('45454545-0000-4000-8000-0000000000b1', '[{"raw":{"name":"y"}}]')$q$, '42501', 'admin_import_rows');
  perform vltest.expect_error($q$select public.admin_apply_import_batch('45454545-0000-4000-8000-0000000000b1')$q$, '42501', 'admin_apply_import_batch');
  perform vltest.expect_error($q$select public.admin_get_import_batch('45454545-0000-4000-8000-0000000000b1')$q$, '42501', 'admin_get_import_batch');
  perform vltest.expect_error($q$select public.admin_resolve_import_row('45454545-0000-4000-8000-0000000000b1', 1, 'skip')$q$, '42501', 'admin_resolve_import_row');
  perform vltest.expect_error($q$select * from public.admin_audit_log()$q$, '42501', 'admin_audit_log');
  perform vltest.expect_error(format('select public.approve_submission(%L)', v_sub), '42501', 'approve_submission');
  perform vltest.expect_error(format('select public.reject_submission(%L, %L)', v_sub, 'x'), '42501', 'reject_submission');

  -- 事實表直接寫入被 RLS 擋下；草稿看不到
  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method) values ('MFA 直接新增', 'SRID=4326;POINT(120.69703 24.13733)', 'pin')$q$,
    '42501', 'aal1 admin 不能直接新增 venues');
  update public.venues set description = 'aal1 竄改' where id = 'de000001-0000-4000-a000-000000000001';
  assert (select description from public.venues where id = 'de000001-0000-4000-a000-000000000001') <> 'aal1 竄改',
    'aal1 admin 的 update 不生效';
  assert (select count(*) from public.venues where id = '45454545-0000-4000-8000-000000000001') = 0, 'aal1 admin 看不到草稿';
  assert (select count(*) from public.submissions) = 0, 'aal1 admin 看不到別人的投稿';
end
$$;
reset role;

-- 沒有 aal claim（stub 的 test_set_claims 只帶 sub/role）也不是 admin
select public.test_set_claims(vltest.admin_id(), 'authenticated');
set local role authenticated;
do $$
begin
  assert not public.is_admin(), '沒有 aal claim 的 admin 不是 admin';
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"MFA 測試","lng":120.7,"lat":24.14}')$q$, '42501', '沒有 aal 的 admin_upsert_venue');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- admin + aal2：可用
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert public.is_admin() and public.has_role('moderator'), 'aal2 admin';
  assert (public.admin_get_import_batch('45454545-0000-4000-8000-0000000000b1') ->> 'total_rows') is not null, 'aal2 可呼叫 admin RPC';
  assert (select count(*) from public.venues where id = '45454545-0000-4000-8000-000000000001') = 1, 'aal2 admin 看得到草稿';
end
$$;
reset role;

-- 審核員也需要 MFA（證據：單一被釣到的審核員密碼不能核准任何東西）
select vltest.set_claims(vltest.mod_id(), 'aal1');
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where patch ->> 'description' = 'MFA 測試投稿');
  v_roles jsonb := public.my_roles();
begin
  assert not public.has_role('moderator') and not public.is_admin(), 'aal1 審核員沒有審核權限';
  assert v_roles -> 'roles' = '["moderator"]'::jsonb and not (v_roles ->> 'is_moderator')::boolean,
    'my_roles 顯示原始角色但 is_moderator = false（App 用來提示 MFA）：' || v_roles::text;
  assert v_sub is null, 'aal1 審核員看不到別人的投稿';
  assert (select count(*) from public.venues where id = '45454545-0000-4000-8000-000000000001') = 0, 'aal1 審核員看不到草稿';
end
$$;
reset role;
select vltest.set_claims(vltest.mod_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_error(
    format('select public.approve_submission(%L)', current_setting('vltest.mfa_sub')), '42501', 'aal1 審核員不能核准');
  perform vltest.expect_error(
    format('select public.reject_submission(%L, %L)', current_setting('vltest.mfa_sub'), 'x'), '42501', 'aal1 審核員不能駁回');
  -- 直接改狀態：RLS 擋下（0 列），下方以 postgres 確認仍是 pending
  execute format($q$update public.submissions set status = 'superseded' where id = %L$q$, current_setting('vltest.mfa_sub'));
end
$$;
reset role;
do $$ begin
  assert (select status from public.submissions where id = current_setting('vltest.mfa_sub')::uuid) = 'pending',
    'aal1 審核員的動作都沒有生效';
end $$;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  assert public.has_role('moderator') and not public.is_admin(), 'aal2 審核員';
  v_res := public.approve_submission(current_setting('vltest.mfa_sub')::uuid);
  assert v_res ->> 'status' = 'approved', 'aal2 審核員可核准：' || v_res::text;
end
$$;
reset role;

-- 一般使用者即使 aal2 也不是 admin
select vltest.set_claims(vltest.user2_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert not public.is_admin() and not public.has_role('moderator'), 'aal2 一般使用者不是管理者';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 緊急開關：admin_require_mfa = false → aal1 也算 admin（只能以 SQL 修改設定）
-- ---------------------------------------------------------------------
update private.app_settings set value = 'false'::jsonb where key = 'admin_require_mfa';
select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  assert public.is_admin(), 'admin_require_mfa = false 時 aal1 admin 也是 admin';
  assert not (public.my_roles() ->> 'admin_requires_mfa')::boolean, 'my_roles 反映設定';
end
$$;
reset role;
select vltest.set_claims(vltest.mod_id(), 'aal1');
set local role authenticated;
do $$ begin assert public.has_role('moderator'), '緊急開關也適用審核員'; end $$;
reset role;

-- 設定值不是明確的 false（例如被誤設成字串）→ 仍要求 MFA（安全側）
update private.app_settings set value = '"false"'::jsonb where key = 'admin_require_mfa';
select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$ begin assert not public.is_admin(), '非 jsonb false 的設定仍要求 MFA'; end $$;
reset role;

-- 設定被刪除 → 預設要求 MFA
delete from private.app_settings where key = 'admin_require_mfa';
select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$ begin assert not public.is_admin(), '沒有設定時預設要求 MFA'; end $$;
reset role;

rollback;
\o
