-- =====================================================================
-- 測試 80：delete_my_account（App Store 5.1.1(v) 帳號刪除）
--   - 刪除 profile / 收藏 / 角色 / auth.users、自己未公開（pending / rejected）的照片列
--   - 投稿、檢舉、已公開照片匿名化保留
--   - 清除工作人員歸屬：reviewer_id、handled_by、created_by（事實表/來源）、import_batches.uploaded_by、
--     user_roles.granted_by（不跳版本號）
--   - private.audit_log 假名化：actor_id 與 diff 內的 uuid（含 storage_path 內的資料夾名稱）→ deleted_user_id()
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;
-- user1 也是審核員（確認刪帳號會一併刪除 private.user_roles，並清除審核歸屬）
insert into private.user_roles (user_id, role) values (vltest.user1_id(), 'moderator');
update private.user_roles set granted_by = vltest.user1_id() where user_id = vltest.mod_id();

select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.favorites (venue_id) values
  ('de000001-0000-4000-a000-000000000001'),
  ('de000001-0000-4000-a000-000000000002');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"刪帳號前的投稿"}');
insert into public.content_reports (venue_id, reason) values ('de000001-0000-4000-a000-000000000003', 'closed');
insert into public.photos (venue_id, storage_path, rights) values
  ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/p1.jpg', 'own_photo'),
  ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/p2.jpg', 'own_photo'),
  ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/p3.jpg', 'own_photo');
reset role;
-- 固定 id 方便後面斷言（App 不能指定 id）
update public.photos p set id = m.id
  from (values ('p1.jpg', '80808080-0000-4000-8000-0000000000a1'::uuid),
               ('p2.jpg', '80808080-0000-4000-8000-0000000000a2'::uuid),
               ('p3.jpg', '80808080-0000-4000-8000-0000000000a3'::uuid)) as m(file, id)
 where p.storage_path = 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/' || m.file;
-- p2 審核通過並搬到公開路徑；p3 被駁回；p1 仍待審
update public.photos set moderation_status = 'approved',
       storage_path = 'photos-public/de000001-0000-4000-a000-000000000001/approved1.jpg', taken_on = '2026-11-28'
 where id = '80808080-0000-4000-8000-0000000000a2';
update public.photos set moderation_status = 'rejected' where id = '80808080-0000-4000-8000-0000000000a3';

-- user2 的投稿與檢舉由 user1（審核員，aal2）處理
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
insert into public.favorites (venue_id) values ('de000001-0000-4000-a000-000000000001');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000002', 'update', 1, '{"description":"user2 的投稿"}');
insert into public.content_reports (venue_id, reason) values ('de000001-0000-4000-a000-000000000004', 'wrong_info');
reset role;
select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert public.reject_submission((select id from public.submissions where patch ->> 'description' = 'user2 的投稿'), '資料不足')
         ->> 'status' = 'rejected', 'user1（審核員）駁回 user2 的投稿';
  update public.content_reports set status = 'dismissed' where venue_id = 'de000001-0000-4000-a000-000000000004';
end
$$;
reset role;

-- user1 建立過的事實資料（created_by）與匯入批次
update public.venues set created_by = vltest.user1_id() where id = 'de000001-0000-4000-a000-000000000005';
update public.venue_sessions set created_by = vltest.user1_id() where id = 'de000002-0000-4000-a000-000000000001';
update public.stall_fee_plans set created_by = vltest.user1_id() where id = 'de000003-0000-4000-a000-000000000001';
update public.recruitments set created_by = vltest.user1_id() where id = 'de000005-0000-4000-a000-000000000001';
update public.data_sources set created_by = vltest.user1_id() where id = 'de000000-0000-4000-a000-000000000001';
insert into public.venue_closures (venue_id, during, created_by)
values ('de000001-0000-4000-a000-000000000001', '[2027-04-01,2027-04-02)', vltest.user1_id());
insert into private.import_batches (id, entity_type, uploaded_by)
values ('80808080-0000-4000-8000-0000000000b1', 'venues', vltest.user1_id());
select set_config('vltest.v5_version', (select version::text from public.venues where id = 'de000001-0000-4000-a000-000000000005'), true);
-- 其他人的稽核紀錄（admin 的修改）：刪帳號後不應被改動
select vltest.set_claims(vltest.admin_id(), 'aal2');
update public.venues set description = '80 admin 修改' where id = 'de000001-0000-4000-a000-000000000006';
select set_config('request.jwt.claims', '', true);

do $$
begin
  assert exists (select 1 from private.audit_log where actor_id = vltest.user1_id()), '刪除前有 user1 的稽核紀錄';
  assert exists (select 1 from private.audit_log where diff::text like '%' || vltest.user1_id()::text || '%'),
    '刪除前稽核 diff 內含 user1 的 uuid（uploader_id、reviewer_id、storage_path…）';
end
$$;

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
  assert (v_res ->> 'deleted_photos')::int = 2, '刪除 2 張未公開照片（待審、駁回）：' || v_res::text;
  assert (v_res ->> 'anonymized_photos')::int = 1, '匿名化 1 張已公開照片：' || v_res::text;
  assert (v_res ->> 'pseudonymized_audit_rows')::int > 0, '稽核紀錄已假名化：' || v_res::text;
  assert (select count(*) from public.favorites) = 0, '收藏已刪除';
end
$$;
reset role;

do $$
declare
  v_uid text := vltest.user1_id()::text;
begin
  assert not exists (select 1 from public.profiles where id = vltest.user1_id()), 'profile 已刪除';
  assert not exists (select 1 from public.favorites where user_id = vltest.user1_id()), '收藏已刪除';
  assert not exists (select 1 from auth.users where id = vltest.user1_id()), 'auth.users 帳號已刪除';
  assert not exists (select 1 from private.user_roles where user_id = vltest.user1_id()), '角色已刪除';
  assert exists (select 1 from public.submissions where patch ->> 'description' = '刪帳號前的投稿' and submitter_id is null),
    '投稿保留但匿名化';
  assert exists (select 1 from public.content_reports where venue_id = 'de000001-0000-4000-a000-000000000003' and reporter_id is null),
    '檢舉保留但匿名化';

  -- 照片：未公開的刪除；已公開的保留且沒有上傳者
  assert not exists (select 1 from public.photos where id in ('80808080-0000-4000-8000-0000000000a1', '80808080-0000-4000-8000-0000000000a3')),
    '待審 / 駁回照片列已刪除';
  assert (select uploader_id from public.photos where id = '80808080-0000-4000-8000-0000000000a2') is null, '公開照片匿名化';
  assert not exists (select 1 from public.photos where storage_path like '%' || v_uid || '%'), '沒有任何照片路徑含此 uid';

  -- 工作人員歸屬清除
  assert (select reviewer_id from public.submissions where patch ->> 'description' = 'user2 的投稿') is null
     and (select status from public.submissions where patch ->> 'description' = 'user2 的投稿') = 'rejected',
    'reviewer_id 清除（審核結果保留）';
  assert (select handled_by from public.content_reports where venue_id = 'de000001-0000-4000-a000-000000000004') is null,
    'handled_by 清除';
  assert not exists (select 1 from public.venues where created_by = vltest.user1_id())
     and not exists (select 1 from public.venue_sessions where created_by = vltest.user1_id())
     and not exists (select 1 from public.venue_closures where created_by = vltest.user1_id())
     and not exists (select 1 from public.stall_fee_plans where created_by = vltest.user1_id())
     and not exists (select 1 from public.recruitments where created_by = vltest.user1_id())
     and not exists (select 1 from public.data_sources where created_by = vltest.user1_id()), 'created_by 清除';
  assert (select uploaded_by from private.import_batches where id = '80808080-0000-4000-8000-0000000000b1') is null, 'uploaded_by 清除';
  assert (select granted_by from private.user_roles where user_id = vltest.mod_id()) is null, 'granted_by 清除';
  assert (select version::text from public.venues where id = 'de000001-0000-4000-a000-000000000005')
       = current_setting('vltest.v5_version'), '清除 created_by 不跳版本號';

  -- 稽核紀錄假名化（證據：audit_log 曾保留 actor_id 與 diff.uploader_id = 被刪除者的 uuid）
  assert not exists (select 1 from private.audit_log where actor_id = vltest.user1_id()), 'actor_id 不再是被刪除者';
  assert not exists (select 1 from private.audit_log where diff::text like '%' || v_uid || '%'), 'diff 內不再有被刪除者的 uuid';
  assert exists (select 1 from private.audit_log where actor_id = private.deleted_user_id()), 'actor_id 換成固定假名 uuid';
  assert exists (select 1 from private.audit_log where table_name = 'photos'
                 and diff -> 'uploader_id' ->> 'new' = private.deleted_user_id()::text), 'diff.uploader_id 換成假名 uuid';

  assert (select count(*) from public.favorites where user_id = vltest.user2_id()) = 1, '別人的收藏不受影響';
  assert exists (select 1 from public.profiles where id = vltest.user2_id()), '別人的 profile 不受影響';
  assert exists (select 1 from private.audit_log where actor_id = vltest.admin_id()
                 and diff -> 'description' ->> 'new' = '80 admin 修改'), '別人的稽核紀錄不受影響';
end
$$;

-- 證據：刪帳號後 anon 不能再把公開照片連到上傳者，公開路徑也不含 uid
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error($q$select uploader_id, storage_path, venue_id, taken_on from public.photos$q$, '42501',
    '證據：uploader_id 不可讀');
  assert (select array_agg(storage_path) from public.photos)
       = array['photos-public/de000001-0000-4000-a000-000000000001/approved1.jpg'], '公開照片只剩公開路徑';
end
$$;
reset role;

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
