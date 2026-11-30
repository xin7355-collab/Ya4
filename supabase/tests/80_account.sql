-- =====================================================================
-- 測試 80：delete_my_account（App Store 5.1.1(v) 帳號刪除）
--   刪除 profile / 收藏 / 角色 / auth.users；投稿、檢舉、照片匿名化保留
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;
-- user1 也是審核員（確認刪帳號會一併刪除 private.user_roles）
insert into private.user_roles (user_id, role) values (vltest.user1_id(), 'moderator');

select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.favorites (venue_id) values
  ('de000001-0000-4000-a000-000000000001'),
  ('de000001-0000-4000-a000-000000000002');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"刪帳號前的投稿"}');
insert into public.content_reports (venue_id, reason) values ('de000001-0000-4000-a000-000000000003', 'closed');
reset role;

-- 另一位使用者的收藏不受影響
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
insert into public.favorites (venue_id) values ('de000001-0000-4000-a000-000000000001');
reset role;

select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  assert (select count(*) from public.favorites) = 2, '刪除前有 2 筆收藏';
  v_res := public.delete_my_account();
  assert (v_res ->> 'deleted')::boolean, '回傳 deleted = true：' || v_res::text;
  assert (v_res ->> 'anonymized_submissions')::int = 1, '匿名化 1 筆投稿';
  assert (v_res ->> 'anonymized_reports')::int = 1, '匿名化 1 筆檢舉';
  assert (select count(*) from public.favorites) = 0, '收藏已刪除';
end
$$;
reset role;

do $$
begin
  assert not exists (select 1 from public.profiles where id = vltest.user1_id()), 'profile 已刪除';
  assert not exists (select 1 from public.favorites where user_id = vltest.user1_id()), '收藏已刪除';
  assert not exists (select 1 from auth.users where id = vltest.user1_id()), 'auth.users 帳號已刪除';
  assert not exists (select 1 from private.user_roles where user_id = vltest.user1_id()), '角色已刪除';
  assert exists (select 1 from public.submissions where patch ->> 'description' = '刪帳號前的投稿' and submitter_id is null),
    '投稿保留但匿名化';
  assert exists (select 1 from public.content_reports where venue_id = 'de000001-0000-4000-a000-000000000003' and reporter_id is null),
    '檢舉保留但匿名化';
  assert (select count(*) from public.favorites where user_id = vltest.user2_id()) = 1, '別人的收藏不受影響';
  assert exists (select 1 from public.profiles where id = vltest.user2_id()), '別人的 profile 不受影響';
end
$$;

-- 未登入（anon claims 但 authenticated 角色）呼叫 → 42501
select set_config('request.jwt.claims', '', true);
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.delete_my_account()$q$, '42501', '未登入不能刪帳號');
end
$$;
reset role;

rollback;
\o
