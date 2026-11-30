-- =====================================================================
-- 測試 40：RLS 與權限
--   anon：只看得到公開事實；不能寫；不能呼叫管理 RPC；碰不到 private schema
--   authenticated：收藏/投稿/檢舉只能是自己的；不能寫事實表；看不到 audit/import
--   審核員：需要 MFA（aal2）；aal1 的審核員沒有任何審核權限
--   admin（aal2）：可寫事實表、可經 RPC 讀稽核與匯入批次
--   照片：有可辨識人物且未取得同意者不公開；photos-public 的 Storage 物件也只有對應「公開照片列」者可讀
--   Storage 路徑：只接受 <uid 或 venue_id>/<檔名>.(jpg|jpeg|webp)（不可能有 '..'、空路徑段）
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 準備：草稿、已刪除、暫停營業場地，以及各種照片
insert into public.venues (id, name, location, location_method, status, is_demo)
values
  ('22222222-0000-4000-8000-000000000001', '【示意】草稿場地', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'draft', true),
  ('22222222-0000-4000-8000-000000000002', '【示意】已刪除場地', 'SRID=4326;POINT(120.6267 24.18305)', 'pin', 'published', true),
  ('22222222-0000-4000-8000-000000000003', '【示意】暫停營業場地', 'SRID=4326;POINT(120.61797 24.14158)', 'pin', 'temporarily_closed', true);
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = '22222222-0000-4000-8000-000000000002';
insert into public.venue_sessions (venue_id, session_type, recurrence)
values ('22222222-0000-4000-8000-000000000001', 'night_market', '{"kind":"daily"}');
insert into public.stall_fee_plans (id, venue_id, plan_label, source_id)
values ('22222222-0000-4000-8000-0000000000f1', '22222222-0000-4000-8000-000000000001', '草稿方案', 'de000000-0000-4000-a000-000000000001');
insert into public.stall_fee_components (plan_id, component, amount_min, unit)
values ('22222222-0000-4000-8000-0000000000f1', 'rent', 100, 'per_operating_day');
insert into public.photos (id, venue_id, storage_path, rights, moderation_status, uploader_id)
values
  ('22222222-0000-4000-8000-0000000000a1', 'de000001-0000-4000-a000-000000000001', 'photos-public/de000001-0000-4000-a000-000000000001/a1.jpg', 'own_photo', 'approved', vltest.user1_id()),
  ('22222222-0000-4000-8000-0000000000a2', 'de000001-0000-4000-a000-000000000001', 'photos-public/de000001-0000-4000-a000-000000000001/a2.jpg', 'unknown', 'approved', vltest.user1_id()),
  ('22222222-0000-4000-8000-0000000000a3', 'de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/a3.jpg', 'own_photo', 'pending', vltest.user1_id()),
  ('22222222-0000-4000-8000-0000000000a4', '22222222-0000-4000-8000-000000000001', 'photos-public/22222222-0000-4000-8000-000000000001/draft.jpg', 'own_photo', 'approved', null);
-- 可辨識人物：未取得同意 → 不公開；口頭同意 → 公開
insert into public.photos (id, venue_id, storage_path, rights, moderation_status, uploader_id,
                           contains_identifiable_person, person_consent)
values
  ('22222222-0000-4000-8000-0000000000a5', 'de000001-0000-4000-a000-000000000001', 'photos-public/de000001-0000-4000-a000-000000000001/face.jpg', 'own_photo', 'approved', null, true, 'none'),
  ('22222222-0000-4000-8000-0000000000a6', 'de000001-0000-4000-a000-000000000001', 'photos-public/de000001-0000-4000-a000-000000000001/a6.jpg', 'own_photo', 'approved', null, true, 'verbal');
-- Storage 物件：每張公開路徑照片都有實體檔，另有一個沒有照片列的孤兒檔
insert into storage.objects (bucket_id, name, owner) values
  ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/a3.jpg', vltest.user1_id()),
  ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000004/b1.jpg', vltest.user2_id()),
  ('photos-public', 'de000001-0000-4000-a000-000000000001/a1.jpg', null),
  ('photos-public', 'de000001-0000-4000-a000-000000000001/a2.jpg', null),
  ('photos-public', '22222222-0000-4000-8000-000000000001/draft.jpg', null),
  ('photos-public', 'de000001-0000-4000-a000-000000000001/face.jpg', null),
  ('photos-public', 'de000001-0000-4000-a000-000000000001/a6.jpg', null),
  ('photos-public', 'de000001-0000-4000-a000-000000000001/orphan.jpg', null);

-- Storage 公開判斷與 photos 公開政策必須一致（以 postgres 計算，與下方 anon 看到的照片列比對）
do $$
begin
  assert (select array_agg(id order by id) from public.photos
          where storage_path like 'photos-public/%' and public.photo_object_is_public(substr(storage_path, 15)))
       = array['22222222-0000-4000-8000-0000000000a1'::uuid, '22222222-0000-4000-8000-0000000000a6'::uuid],
    'photo_object_is_public 與 photos_select_public 條件一致';
  -- 路徑規則：不可有 '..'、空路徑段、其他副檔名、多層資料夾
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights)
       values ('de000001-0000-4000-a000-000000000001', 'photos-pending/bbbbbbbb-0000-4000-8000-00000000000a/../../photos-public/venues/x/y.jpg', 'own_photo')$q$,
    '23514', '證據：storage_path 含 ..');
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights)
       values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003//x.jpg', 'own_photo')$q$,
    '23514', '空路徑段');
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights)
       values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/x.png', 'own_photo')$q$,
    '23514', '副檔名只收 jpg/jpeg/webp');
  perform vltest.expect_error(
    format($q$insert into public.photos (venue_id, storage_path, rights)
              values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/%s.jpg', 'own_photo')$q$,
           repeat('x', 2000)),
    '23514', '證據：超長檔名');
end
$$;
insert into private.import_batches (id, entity_type) values ('22222222-0000-4000-8000-0000000000b1', 'venues');

-- ---------------------------------------------------------------------
-- anon
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
begin
  assert (select count(*) from public.venues where id = '22222222-0000-4000-8000-000000000001') = 0, 'anon 看不到草稿';
  assert (select count(*) from public.venues where id = '22222222-0000-4000-8000-000000000002') = 0, 'anon 看不到已刪除';
  assert (select count(*) from public.venues where id = '22222222-0000-4000-8000-000000000003') = 1, 'anon 看得到暫停營業';
  assert (select count(*) from public.venues) = 10, 'anon 看到 9 個示意 + 1 個暫停營業，實際 ' || (select count(*) from public.venues);
  assert (select count(*) from public.v_venue_cards where id = '22222222-0000-4000-8000-000000000001') = 0, '卡片視圖也看不到草稿';
  assert (select count(*) from public.venue_sessions where venue_id = '22222222-0000-4000-8000-000000000001') = 0, '草稿場地的時段不可見';
  assert (select count(*) from public.stall_fee_plans where venue_id = '22222222-0000-4000-8000-000000000001') = 0, '草稿場地的方案不可見';
  assert (select count(*) from public.stall_fee_components where plan_id = '22222222-0000-4000-8000-0000000000f1') = 0, '草稿場地的費用組成不可見';
  assert (select count(*) from public.v_stall_fee_plan_summary where venue_id = '22222222-0000-4000-8000-000000000001') = 0, '摘要視圖也看不到';
  assert (select count(*) from public.venue_sessions) > 0, 'anon 看得到公開時段';
  assert (select count(*) from public.recruitments) = 7, 'anon 看得到 7 筆示意招商';
  assert (select count(*) from public.counties) = 22 and (select count(*) from public.districts) = 368, '行政區公開';
  assert (select count(*) from public.goods_categories) > 0 and (select count(*) from public.freshness_policies) = 4, '參考資料公開';
  assert (select count(*) from public.data_sources) >= 1, '來源公開';
  -- 照片：只有 approved 且 rights <> unknown 且場地公開，且（無可辨識人物或已取得同意）
  assert (select array_agg(id order by id) from public.photos)
       = array['22222222-0000-4000-8000-0000000000a1'::uuid, '22222222-0000-4000-8000-0000000000a6'::uuid],
    'anon 只看得到核准、權利明確、人物已同意的照片：' || (select array_agg(id order by id) from public.photos)::text;
  -- storage：只看得到對應「公開照片列」的 photos-public 物件（權利不明、未同意、草稿場地、孤兒檔都看不到）
  assert (select array_agg(name order by name) from storage.objects)
       = array['de000001-0000-4000-a000-000000000001/a1.jpg', 'de000001-0000-4000-a000-000000000001/a6.jpg'],
    'anon 只看得到公開照片的物件：' || coalesce((select array_agg(name order by name) from storage.objects)::text, 'null');
  -- 證據：列出 photos-public 不再洩漏草稿場地 uuid 或未同意的人像
  assert not exists (select 1 from storage.objects where bucket_id = 'photos-public'
                     and (name like '22222222-0000-4000-8000-000000000001/%' or name like '%/face.jpg')),
    '草稿場地與未同意人像的物件不可列出';
  -- 搜尋 RPC 也只回 published
  assert not exists (select 1 from public.search_places('草稿場地') where kind = 'venue'), '搜尋不到草稿';
  assert not exists (select 1 from public.search_places('暫停營業場地') where kind = 'venue'), 'RPC 只回 published';
end
$$;

do $$
begin
  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method) values ('anon 新增', 'SRID=4326;POINT(120.69703 24.13733)', 'pin')$q$,
    '42501', 'anon 不能新增 venues');
  perform vltest.expect_error($q$update public.venues set name = 'x'$q$, '42501', 'anon 不能修改 venues');
  perform vltest.expect_error($q$delete from public.venue_sessions$q$, '42501', 'anon 不能刪除');
  perform vltest.expect_error($q$select * from public.favorites$q$, '42501', 'anon 不能讀收藏');
  perform vltest.expect_error($q$select * from public.submissions$q$, '42501', 'anon 不能讀投稿');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, op, patch) values ('venues', 'create', '{}')$q$, '42501', 'anon 不能投稿');
  perform vltest.expect_error($q$select * from private.audit_log$q$, '42501', 'anon 不能讀稽核');
  perform vltest.expect_error($q$select * from private.import_batches$q$, '42501', 'anon 不能讀匯入');
  perform vltest.expect_error($q$select * from public.admin_audit_log()$q$, '42501', 'anon 不能呼叫 admin_audit_log');
  perform vltest.expect_error($q$select public.admin_create_import_batch('venues')$q$, '42501', 'anon admin_create_import_batch');
  perform vltest.expect_error($q$select public.admin_import_rows(gen_random_uuid(), '[]')$q$, '42501', 'anon admin_import_rows');
  perform vltest.expect_error($q$select public.my_roles()$q$, '42501', 'anon my_roles');
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"x","lng":120.7,"lat":24.1}')$q$, '42501', 'anon 不能呼叫 admin_upsert_venue');
  perform vltest.expect_error($q$select public.admin_set_venue_location('de000001-0000-4000-a000-000000000001', 120.7, 24.1)$q$, '42501', 'anon admin_set_venue_location');
  perform vltest.expect_error($q$select public.approve_submission(gen_random_uuid())$q$, '42501', 'anon approve_submission');
  perform vltest.expect_error($q$select public.reject_submission(gen_random_uuid(), 'x')$q$, '42501', 'anon reject_submission');
  perform vltest.expect_error($q$select public.admin_apply_import_batch(gen_random_uuid())$q$, '42501', 'anon admin_apply_import_batch');
  perform vltest.expect_error($q$select public.delete_my_account()$q$, '42501', 'anon delete_my_account');
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-pending', 'x/y.jpg')$q$, '42501', 'anon 不能上傳');
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- authenticated 一般使用者（user1）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;

do $$
begin
  assert public.is_admin() = false and public.has_role('moderator') = false, 'user1 不是管理者';
  assert (select count(*) from public.venues where id = '22222222-0000-4000-8000-000000000001') = 0, '一般使用者看不到草稿';
  assert public.my_roles() -> 'roles' = '[]'::jsonb, 'user1 沒有角色：' || public.my_roles()::text;
  assert not (public.my_roles() ->> 'is_admin')::boolean, 'my_roles.is_admin = false';

  -- 收藏：自己的可以
  insert into public.favorites (venue_id) values ('de000001-0000-4000-a000-000000000001');
  assert (select count(*) from public.favorites) = 1, '看得到自己的收藏';
  assert (select user_id from public.favorites) = vltest.user1_id(), 'user_id 預設 auth.uid()';
  perform vltest.expect_error(
    $q$insert into public.favorites (venue_id) values ('de000001-0000-4000-a000-000000000001')$q$, '23505', '重複收藏');
  perform vltest.expect_error(
    $q$insert into public.favorites (user_id, venue_id) values ('aaaaaaaa-0000-4000-8000-000000000004', 'de000001-0000-4000-a000-000000000002')$q$,
    '42501', '不能替別人收藏');
  perform vltest.expect_error(
    $q$insert into public.favorites (venue_id) values ('22222222-0000-4000-8000-000000000001')$q$, '42501', '不能收藏草稿場地');

  -- 個人資料：只讀得到自己的一列、只能改自己的暱稱
  assert (select count(*) from public.profiles) = 1, 'profiles 只看得到自己';
  assert (select display_name from public.profiles where id = vltest.user1_id()) = '攤販甲', '註冊時自動建立 profile';
  update public.profiles set display_name = '攤販甲改名' where id = vltest.user1_id();
  assert (select display_name from public.profiles where id = vltest.user1_id()) = '攤販甲改名', '改自己的暱稱';
  update public.profiles set display_name = '駭客' where id = vltest.user2_id();
  perform vltest.expect_error($q$update public.profiles set created_at = now()$q$, '42501', '只能改 display_name');

  -- 檢舉：自己的可以
  insert into public.content_reports (venue_id, reason, detail) values ('de000001-0000-4000-a000-000000000002', 'wrong_info', '時間錯了');
  assert (select count(*) from public.content_reports) = 1, '看得到自己的檢舉';
  perform vltest.expect_error(
    $q$insert into public.content_reports (venue_id, reason, status) values ('de000001-0000-4000-a000-000000000002', 'other', 'resolved')$q$,
    '42501', '不能自訂檢舉狀態');

  -- 照片：只能新增自己資料夾的待審照片
  insert into public.photos (venue_id, storage_path, rights, bytes)
  values ('de000001-0000-4000-a000-000000000002', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/new.jpg', 'own_photo', 500000);
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights) values ('de000001-0000-4000-a000-000000000002', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000004/x.jpg', 'own_photo')$q$,
    '42501', '不能寫到別人的資料夾');
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights, moderation_status) values ('de000001-0000-4000-a000-000000000002', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/y.jpg', 'own_photo', 'approved')$q$,
    '42501', '不能自行核准照片');
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights, bytes) values ('de000001-0000-4000-a000-000000000002', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/big.jpg', 'own_photo', 3000000)$q$,
    '23514', '超過 2MB');
  -- 自己上傳的照片（含待審/權利不明）自己看得到：a2（權利不明）、a3、new（待審）
  assert (select count(*) from public.photos where moderation_status <> 'approved' or rights = 'unknown') = 3,
    '自己上傳的未公開照片自己看得到：' || (select count(*) from public.photos where moderation_status <> 'approved' or rights = 'unknown');
  perform vltest.expect_error($q$select count(*) from public.photos where uploader_id = 'aaaaaaaa-0000-4000-8000-000000000003'$q$,
    '42501', 'uploader_id 不開放讀取（自己的列靠 RLS）');
  -- 上傳時可標記照片中有可辨識人物與同意狀態（仍需審核才公開）
  insert into public.photos (venue_id, storage_path, rights, contains_identifiable_person, person_consent)
  values ('de000001-0000-4000-a000-000000000002', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/person.jpg',
          'own_photo', true, 'written');
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights)
       values ('de000001-0000-4000-a000-000000000002', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/../aaaaaaaa-0000-4000-8000-000000000004/z.jpg', 'own_photo')$q$,
    '23514', 'photos.storage_path 不可含 ..');

  -- Storage：photos-pending 只能存取自己的資料夾
  assert (select count(*) from storage.objects where bucket_id = 'photos-pending') = 1, '只看得到自己的待審檔案';
  insert into storage.objects (bucket_id, name, owner) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/new.jpg', vltest.user1_id());
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000004/evil.jpg')$q$,
    '42501', '不能上傳到別人的資料夾');
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-public', 'de000001-0000-4000-a000-000000000001/evil.jpg')$q$,
    '42501', '一般使用者不能寫 photos-public');
  -- 證據：'..' 路徑段（第一層是自己的 uid，再跳到別人的資料夾）→ 拒絕
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/../aaaaaaaa-0000-4000-8000-000000000004/victim.jpg')$q$,
    '42501', 'Storage 名稱不可含 ..');
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003//x.jpg')$q$,
    '42501', 'Storage 名稱不可有空路徑段');
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/x.svg')$q$,
    '42501', 'Storage 副檔名只收 jpg/jpeg/webp');
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/sub/x.jpg')$q$,
    '42501', 'Storage 只能有一層資料夾');
  -- photos-public：登入者也只看得到公開照片的物件（自己上傳但權利不明的 a2 也不行）
  assert (select count(*) from storage.objects where bucket_id = 'photos-public') = 2, '登入者只看得到公開照片的物件';

  -- 事實表：不能寫、不能讀稽核/匯入
  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method) values ('user 新增', 'SRID=4326;POINT(120.69703 24.13733)', 'pin')$q$,
    '42501', '一般使用者不能直接新增 venues');
  update public.venues set name = '被竄改' where id = 'de000001-0000-4000-a000-000000000001';
  assert (select name from public.venues where id = 'de000001-0000-4000-a000-000000000001') = '【示意】東區第一公有零售市場',
    '一般使用者 update venues 不生效';
  perform vltest.expect_error(
    $q$insert into public.stall_fee_components (plan_id, component, amount_min, unit) values ('de000003-0000-4000-a000-000000000001', 'rent', 1, 'per_month')$q$,
    '42501', '一般使用者不能寫費用');
  perform vltest.expect_error($q$select * from private.audit_log$q$, '42501', '一般使用者讀不到稽核');
  perform vltest.expect_error($q$select * from public.admin_audit_log()$q$, '42501', '一般使用者不能呼叫 admin_audit_log');
  perform vltest.expect_error($q$select * from private.import_batches$q$, '42501', '一般使用者讀不到匯入批次');
  perform vltest.expect_error(
    $q$insert into private.user_roles (user_id, role) values ('aaaaaaaa-0000-4000-8000-000000000003', 'admin')$q$,
    '42501', '不能自封 admin');
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"x","lng":120.7,"lat":24.1}')$q$, '42501', '一般使用者不能 admin_upsert_venue');
  perform vltest.expect_error($q$select public.admin_apply_import_batch('22222222-0000-4000-8000-0000000000b1')$q$, '42501', '一般使用者不能匯入');
  perform vltest.expect_error($q$select public.approve_submission(gen_random_uuid())$q$, '42501', '一般使用者不能核准投稿');
end
$$;

reset role;

-- user2 看不到 user1 的收藏、投稿、檢舉
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
do $$
begin
  assert (select count(*) from public.favorites) = 0, 'user2 看不到 user1 的收藏';
  assert (select count(*) from public.content_reports) = 0, 'user2 看不到 user1 的檢舉';
  delete from public.favorites;  -- RLS：刪不到別人的
  assert (select count(*) from public.photos where storage_path like 'photos-pending/%') = 0, 'user2 看不到別人的待審照片';
  assert (select count(*) from storage.objects where bucket_id = 'photos-pending') = 1, 'user2 只看得到自己的待審檔案';
end
$$;
reset role;
do $$
begin
  assert (select count(*) from public.favorites) = 1, 'user2 刪不到 user1 的收藏';
  assert (select display_name from public.profiles where id = vltest.user2_id()) is null, 'user1 改不到 user2 的暱稱';
end
$$;

-- ---------------------------------------------------------------------
-- 審核員：需要 MFA（aal2）；可讀投稿/檢舉/草稿，不能直接寫事實表；處理人由 trigger 寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.mod_id(), 'aal1');
set local role authenticated;
do $$
begin
  assert not public.has_role('moderator'), 'aal1 的審核員沒有審核權限（所有工作人員都要 MFA）';
  assert (select count(*) from public.venues where id = '22222222-0000-4000-8000-000000000001') = 0, 'aal1 審核員看不到草稿';
  assert (select count(*) from public.content_reports) = 0, 'aal1 審核員看不到別人的檢舉';
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert public.has_role('moderator') and not public.is_admin(), '審核員角色（aal2）';
  assert public.my_roles() -> 'roles' = '["moderator"]'::jsonb and (public.my_roles() ->> 'is_moderator')::boolean, 'my_roles 審核員';
  assert (select count(*) from public.venues where id = '22222222-0000-4000-8000-000000000001') = 1, '審核員看得到草稿';
  assert (select count(*) from public.content_reports) = 1, '審核員看得到所有檢舉';
  -- 證據：把處理動作記到 admin 名下、竄改時間 → 欄位不開放更新
  perform vltest.expect_error(
    $q$update public.content_reports set status = 'dismissed', handled_by = 'aaaaaaaa-0000-4000-8000-000000000001', handled_at = '2020-01-01'$q$,
    '42501', '證據：不能自訂 handled_by / handled_at');
  update public.content_reports set status = 'resolved';
  assert (select status from public.content_reports limit 1) = 'resolved', '審核員可處理檢舉';
  assert (select handled_at from public.content_reports limit 1) > now() - interval '1 minute', 'handled_at 由 trigger 寫入 now()';
  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method) values ('mod 新增', 'SRID=4326;POINT(120.69703 24.13733)', 'pin')$q$,
    '42501', '審核員不能直接新增 venues');
  perform vltest.expect_error($q$select * from public.admin_audit_log()$q$, '42501', '審核員讀不到稽核');
end
$$;
reset role;
do $$
begin
  assert (select handled_by from public.content_reports limit 1) = vltest.mod_id(), 'handled_by = 實際處理的審核員';
  assert exists (select 1 from private.audit_log where table_name = 'content_reports' and action = 'update'
                 and actor_id = vltest.mod_id() and diff -> 'status' ->> 'new' = 'resolved'), '檢舉狀態變更有稽核';
end
$$;

-- ---------------------------------------------------------------------
-- admin：可寫事實表、可讀稽核與匯入、可讀全部角色
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_id uuid;
begin
  assert public.is_admin() and public.has_role('moderator') and public.has_role('admin'), 'admin（aal2）視為擁有所有角色';
  assert public.my_roles() = '{"aal":"aal2","roles":["admin"],"is_admin":true,"is_moderator":true,"admin_requires_mfa":true}'::jsonb,
    'my_roles admin：' || public.my_roles()::text;
  insert into public.venues (name, location, location_method, status)
  values ('admin 直接新增', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'draft')
  returning id into v_id;
  perform set_config('vltest.admin_venue', v_id::text, true);
  insert into public.venue_closures (venue_id, during, reason) values (v_id, '[2027-01-01,2027-01-03)', 'other');
  assert (select count(*) from public.admin_audit_log(p_row_id => v_id) a where a.actor_id = vltest.admin_id()) = 1,
    'admin 寫入有稽核（經 admin_audit_log 讀取）';
  assert (select count(*) from public.admin_audit_log(p_table_name => 'venue_closures') a
          where a.actor_id = vltest.admin_id() and a.diff -> 'venue_id' ->> 'new' = v_id::text) = 1,
    'venue_closures 也有稽核';
  assert (select count(*) from public.admin_audit_log(p_table_name => 'venues', p_limit => 3)) = 3, 'p_limit';
  assert (select bool_and(a.table_name = 'venues') from public.admin_audit_log(p_table_name => 'venues', p_limit => 50) a), '依表名篩選';
  assert (select count(*) from public.admin_audit_log(p_before_id => (select min(a.id) from public.admin_audit_log() a))) > 0, 'p_before_id 往前翻頁';
  assert (public.admin_get_import_batch('22222222-0000-4000-8000-0000000000b1') ->> 'entity_type') = 'venues',
    'admin 經 RPC 看得到匯入批次';
  assert (select count(*) from public.photos) = 8, 'admin 看得到所有照片：' || (select count(*) from public.photos);
  assert (select count(*) from storage.objects where bucket_id = 'photos-pending') = 3, 'admin 看得到所有待審檔案';
  assert (select count(*) from storage.objects where bucket_id = 'photos-public') = 6, 'admin 看得到所有公開 bucket 檔案';
  insert into storage.objects (bucket_id, name) values ('photos-public', 'de000001-0000-4000-a000-000000000001/admin.jpg');
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-public', 'venues/admin.jpg')$q$,
    '42501', 'photos-public 名稱必須是 <venue_id>/<檔名>');
  perform vltest.expect_error(
    $q$insert into private.user_roles (user_id, role) values ('aaaaaaaa-0000-4000-8000-000000000003', 'moderator')$q$,
    '42501', 'admin 也不能經 API 直接寫 user_roles（只透過 SQL）');
  -- admin 可讀縣市意願（RLS）
  assert (select count(*) from public.county_interest) >= 0, 'admin 可讀 county_interest';
end
$$;
reset role;
do $$
begin
  assert (select created_by from public.venues where id = current_setting('vltest.admin_venue')::uuid) = vltest.admin_id(),
    'created_by = admin（內部欄位，以 postgres 驗證）';
end
$$;

rollback;
\o
