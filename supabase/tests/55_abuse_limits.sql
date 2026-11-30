-- =====================================================================
-- 測試 55：濫用保護（安全審查 #7）
--   - content_reports：每人每小時 10 筆、每 24 小時 30 筆（PT429）；detail ≤ 2,000 字
--   - photos：每人每 24 小時 20 列（PT429；admin 不受限）
--   - Storage photos-pending：每人最多 50 個檔案（政策拒絕 42501）
--   - 每個限流都先取 advisory lock 再計數（併發不能繞過）
--   證據：單一使用者單一請求曾可塞入 5,000 筆檢舉 / 5,000 張照片列 / 5,000 個 Storage 物件
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 檢舉
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
declare
  i int;
begin
  -- 證據：一個請求 5,000 筆（每筆 2,000 字）→ 在第 11 筆就被擋（BEFORE trigger 看得到同一敘述先前插入的列）
  perform vltest.expect_error(
    $q$insert into public.content_reports (venue_id, reason, detail)
       select 'de000001-0000-4000-a000-000000000001', 'other', repeat('垃圾', 1000) from generate_series(1, 5000)$q$,
    'PT429', '證據：一次 5,000 筆檢舉');
  assert (select count(*) from public.content_reports) = 0, '整個請求回滾，沒有任何檢舉寫入';

  perform vltest.expect_error(
    $q$insert into public.content_reports (venue_id, reason, detail)
       values ('de000001-0000-4000-a000-000000000001', 'other', repeat('字', 2001))$q$,
    '23514', 'detail 上限 2,000 字');

  for i in 1..10 loop
    insert into public.content_reports (venue_id, reason, detail)
    values ('de000001-0000-4000-a000-000000000001', 'wrong_info', '檢舉 ' || i);
  end loop;
  perform vltest.expect_error(
    $q$insert into public.content_reports (venue_id, reason) values ('de000001-0000-4000-a000-000000000001', 'other')$q$,
    'PT429', '1 小時內第 11 筆檢舉');
  assert vltest.holds_advisory_lock('vl_reports:' || vltest.user1_id()), '檢舉計數前取得使用者 advisory lock';
end
$$;
reset role;

-- 24 小時 30 筆：把前 10 筆移到 2 小時前，再補 20 筆（分兩批移時間）
update public.content_reports set created_at = now() - interval '2 hours' where reporter_id = vltest.user1_id();
set local role authenticated;
do $$
declare
  i int;
begin
  for i in 11..20 loop
    insert into public.content_reports (venue_id, reason, detail) values ('de000001-0000-4000-a000-000000000002', 'closed', '檢舉 ' || i);
  end loop;
end
$$;
reset role;
update public.content_reports set created_at = now() - interval '3 hours'
 where reporter_id = vltest.user1_id() and created_at > now() - interval '1 hour';
set local role authenticated;
do $$
declare
  i int;
begin
  for i in 21..30 loop
    insert into public.content_reports (venue_id, reason, detail) values ('de000001-0000-4000-a000-000000000003', 'closed', '檢舉 ' || i);
  end loop;
end
$$;
reset role;
update public.content_reports set created_at = now() - interval '4 hours'
 where reporter_id = vltest.user1_id() and created_at > now() - interval '1 hour';
set local role authenticated;
do $$
begin
  perform vltest.expect_error(
    $q$insert into public.content_reports (venue_id, reason) values ('de000001-0000-4000-a000-000000000004', 'other')$q$,
    'PT429', '24 小時內第 31 筆檢舉');
end
$$;
reset role;
-- 其他使用者不受影響
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
insert into public.content_reports (venue_id, reason) values ('de000001-0000-4000-a000-000000000004', 'other');
reset role;

-- ---------------------------------------------------------------------
-- 照片列：每人每 24 小時 20 列
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
do $$
declare
  i int;
begin
  -- 證據：一個請求 5,000 列 → 第 21 列就被擋
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights)
       select 'de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000004/bulk' || g || '.jpg', 'own_photo'
       from generate_series(1, 5000) g$q$,
    'PT429', '證據：一次 5,000 張照片列');
  for i in 1..20 loop
    insert into public.photos (venue_id, storage_path, rights)
    values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000004/p' || i || '.jpg', 'own_photo');
  end loop;
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights)
       values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000004/p21.jpg', 'own_photo')$q$,
    'PT429', '24 小時內第 21 張');
  assert vltest.holds_advisory_lock('vl_photos:' || vltest.user2_id()), '照片計數前取得使用者 advisory lock';
end
$$;
reset role;
-- admin（aal2）上傳官方照片不受此限
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
insert into public.photos (venue_id, storage_path, rights)
select 'de000001-0000-4000-a000-000000000002', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000001/official' || g || '.jpg',
       'official_provided'
from generate_series(1, 25) g;
reset role;

-- ---------------------------------------------------------------------
-- Storage photos-pending：每人最多 50 個檔案
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
begin
  -- 證據：一個請求 5,000 個物件 → 政策拒絕（整個請求回滾）
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name)
       select 'photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/' || g || '.jpg' from generate_series(1, 5000) g$q$,
    '42501', '證據：一次 5,000 個 Storage 物件');
  assert (select count(*) from storage.objects where bucket_id = 'photos-pending') = 0, '沒有任何物件寫入';

  insert into storage.objects (bucket_id, name)
  select 'photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/f' || g || '.jpg' from generate_series(1, 50) g;
  assert (select count(*) from storage.objects where bucket_id = 'photos-pending') = 50, '50 個以內可以';
  perform vltest.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/f51.jpg')$q$,
    '42501', '第 51 個待審檔案');
  assert vltest.holds_advisory_lock('vl_pending_objects:' || vltest.user1_id()), 'Storage 計數前取得使用者 advisory lock';
  -- 刪掉一個就能再傳
  delete from storage.objects where bucket_id = 'photos-pending' and name = 'aaaaaaaa-0000-4000-8000-000000000003/f1.jpg';
  insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000003/f51.jpg');
end
$$;
reset role;
-- 別人的額度獨立
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
insert into storage.objects (bucket_id, name) values ('photos-pending', 'aaaaaaaa-0000-4000-8000-000000000004/x.jpg');
reset role;

rollback;
\o
