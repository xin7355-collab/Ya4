-- =====================================================================
-- 攤販人生 P1 ‧ 008：照片（P1 建 schema，P1b 做 UI）與 Storage
--   - 路徑格式（唯一的佈局；photos.storage_path = '<bucket>/<物件名稱>'，CHECK 與 Storage 政策共用同一個規則）：
--       photos-pending/<auth.uid()>/<檔名>.(jpg|jpeg|webp)   使用者上傳，待審
--       photos-public/<venue_id>/<檔名>.(jpg|jpeg|webp)      審核通過後由 P1b Edge Function 搬移並改名（隨機檔名）
--     <檔名> = [A-Za-z0-9_-]{1,64}；只有兩層，不可能出現 '..' 或空路徑段。
--   - approved 的照片一定在 photos-public（CHECK）：公開列永遠不會帶有 photos-pending/<uid> 路徑。
--   - 公開只看 moderation_status = 'approved' 且 rights <> 'unknown'，且場地公開可見，
--     且（照片中沒有可辨識的人，或已取得當事人同意 person_consent <> 'none'）。
--     Storage 的 photos-public 讀取政策用同一個條件（public.photo_object_is_public）。
--   - ⚠ photos-public 是 public bucket：/storage/v1/object/public/... 網址「不經 RLS」直接提供檔案。
--     照片下架（駁回、撤回同意、場地改草稿/刪除）時，必須經 Storage API 刪除或搬走實體檔
--     （P1b Edge Function）；只改資料列不會讓已知網址失效。P4 開放使用者照片時建議改成非公開 bucket + signed URL。
--   - uploader_id / sha256 / exif_stripped / bytes / created_at 不對 API 開放讀取（012 欄位授權）；
--     sha256 由 P1b Edge Function 在伺服器端計算寫入（App 不能寫），只在同一上傳者內唯一。
--   - 濫用保護：每人每 24 小時最多 20 張照片列（photo_limits.per_day）、
--     photos-pending 每人最多 50 個檔案（photo_limits.max_pending_objects），超過 PT429 / 政策拒絕。
--   - 單檔 ≤ 2 MB，只收 image/jpeg、image/webp（bucket 設定 + bytes CHECK）。
-- =====================================================================

create type public.photo_rights as enum ('own_photo', 'licensed', 'official_provided', 'unknown');
create type public.moderation_status as enum ('pending', 'approved', 'rejected');
-- 照片中可辨識人物的同意：none 未取得 / verbal 口頭同意 / written 書面同意
create type public.person_consent as enum ('none', 'verbal', 'written');

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid references public.venues (id) on delete cascade,
  storage_path text not null unique check (
    storage_path ~ '^photos-(pending|public)/[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|webp)$'
  ),
  width int check (width is null or width > 0),
  height int check (height is null or height > 0),
  bytes int check (bytes is null or (bytes > 0 and bytes <= 2 * 1024 * 1024)),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  exif_stripped boolean not null default false,
  rights public.photo_rights not null,
  uploader_id uuid default auth.uid() references auth.users (id) on delete set null,
  moderation_status public.moderation_status not null default 'pending',
  contains_identifiable_person boolean not null default false,
  person_consent public.person_consent not null default 'none',
  taken_on date,
  created_at timestamptz not null default now(),
  constraint photos_one_target_chk check (num_nonnulls(venue_id) = 1),
  -- photos-public/<venue_id>/…：公開路徑的第一層必須是該照片的場地
  constraint photos_public_path_venue_chk check (
    storage_path not like 'photos-public/%' or split_part(storage_path, '/', 2) = venue_id::text
  ),
  -- 核准的照片一定已搬到 photos-public（公開列不會洩漏 photos-pending/<uploader uid>）
  constraint photos_approved_public_path_chk check (
    moderation_status <> 'approved' or storage_path like 'photos-public/%'
  )
);
alter table public.photos enable row level security;
comment on table public.photos is
  '場地照片（需審核；rights=unknown 永不公開；有可辨識人物且未取得同意者不公開）';
comment on column public.photos.contains_identifiable_person is '照片中是否有可辨識的自然人（臉部、攤商本人等）';
comment on column public.photos.person_consent is '可辨識人物的同意狀態（none 時不公開）';

create index photos_venue_idx on public.photos (venue_id) where moderation_status = 'approved';
create index photos_uploader_idx on public.photos (uploader_id, created_at desc);
create index photos_moderation_idx on public.photos (moderation_status, created_at);
-- 重複偵測：同一上傳者內唯一（不跨使用者 → 不能拿來探測別人是否上傳過某張圖、也不能搶註雜湊）；
-- 跨使用者的重複由審核員以一般索引查詢
create unique index photos_uploader_sha256_uidx on public.photos (uploader_id, sha256) where sha256 is not null;
create index photos_sha256_idx on public.photos (sha256) where sha256 is not null;

-- 照片 BEFORE INSERT：每人每 24 小時最多 20 列（photo_limits.per_day；admin 與 SQL/系統寫入不受限）
--   同一使用者先取 advisory lock 再計數（併發安全）。
create or replace function private.tg_photos_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_day int;
  v_per_day int := private.setting_int('photo_limits', 'per_day', 20);
begin
  new.created_at := pg_catalog.now();
  if v_uid is not null and not public.is_admin() then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_photos:' || v_uid::text, 0));
    select pg_catalog.count(*) into v_day
    from public.photos p
    where p.uploader_id = v_uid
      and p.created_at > pg_catalog.now() - interval '24 hours';
    if v_day >= v_per_day then
      raise exception '上傳太頻繁：每 24 小時最多 % 張照片', v_per_day using errcode = 'PT429';
    end if;
  end if;
  return new;
end
$$;
revoke execute on function private.tg_photos_before_insert() from public;

create trigger t10_throttle
  before insert on public.photos
  for each row execute function private.tg_photos_before_insert();
create trigger t99_audit
  after insert or update or delete on public.photos
  for each row execute function private.tg_audit();

create policy photos_select_public on public.photos
  for select to anon, authenticated
  using (
    moderation_status = 'approved'
    and rights <> 'unknown'
    and (not contains_identifiable_person or person_consent <> 'none')
    and exists (
      select 1 from public.venues v
      where v.id = photos.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy photos_select_own on public.photos
  for select to authenticated
  using (uploader_id = (select auth.uid()));

create policy photos_select_staff on public.photos
  for select to authenticated
  using ((select public.has_role('moderator')));

create policy photos_insert_own_pending on public.photos
  for insert to authenticated
  with check (
    uploader_id = (select auth.uid())
    and moderation_status = 'pending'
    and storage_path like 'photos-pending/' || (select auth.uid())::text || '/%'
    and exists (
      select 1 from public.venues v
      where v.id = photos.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy photos_admin_all on public.photos
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- photo_object_is_public(name)：photos-public 內的物件是否對應到一筆「公開可見」的照片列
--   條件與 photos_select_public 相同（approved、rights <> unknown、人物同意、場地公開）。
--   SECURITY DEFINER（anon 沒有 photos 的審核欄位讀取權限）；刻意公開給 anon：
--   只回答「這個公開檔案現在是否公開」，不透露其他資訊。
-- ---------------------------------------------------------------------
create or replace function public.photo_object_is_public(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.photos p
    join public.venues v on v.id = p.venue_id
    where p.storage_path = 'photos-public/' || p_name
      and p.moderation_status = 'approved'::public.moderation_status
      and p.rights <> 'unknown'::public.photo_rights
      and (not p.contains_identifiable_person or p.person_consent <> 'none'::public.person_consent)
      and v.deleted_at is null
      and v.status <> 'draft'::public.venue_status
  )
$$;
comment on function public.photo_object_is_public(text) is
  'photos-public 物件是否對應公開可見的照片列（Storage 讀取政策用；條件與 photos_select_public 相同）';

-- ---------------------------------------------------------------------
-- storage_pending_upload_ok(name)：目前使用者能否在 photos-pending 建立此物件
--   名稱必須是 '<auth.uid()>/<檔名>.(jpg|jpeg|webp)'（檔名 [A-Za-z0-9_-]{1,64}；不可能有 '..' 或空路徑段），
--   且該使用者在 photos-pending 的檔案數 < photo_limits.max_pending_objects（預設 50）。
--   先取該使用者的 advisory lock 再計數（VOLATILE：每次查詢取新快照，看得到已提交與同一敘述先前插入的列）。
-- ---------------------------------------------------------------------
create or replace function public.storage_pending_upload_ok(p_name text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cap int := private.setting_int('photo_limits', 'max_pending_objects', 50);
  v_count int;
begin
  if v_uid is null or p_name is null
     or p_name !~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|webp)$'
     or pg_catalog.split_part(p_name, '/', 1) <> v_uid::text then
    return false;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_pending_objects:' || v_uid::text, 0));
  select pg_catalog.count(*) into v_count
  from (
    select 1 from storage.objects o
    where o.bucket_id = 'photos-pending' and o.name like v_uid::text || '/%'
    limit v_cap
  ) as x;
  return v_count < v_cap;
end
$$;
comment on function public.storage_pending_upload_ok(text) is
  'photos-pending 上傳檢查（Storage 政策用）：路徑必須是 <uid>/<檔名>.(jpg|jpeg|webp)，且每人檔案數 < 50';

-- ---------------------------------------------------------------------
-- Storage buckets
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('photos-pending', 'photos-pending', false, 2097152, array['image/jpeg', 'image/webp']),
  ('photos-public', 'photos-public', true, 2097152, array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- photos-pending：使用者只能寫/讀/刪自己資料夾 {auth.uid()}/...；admin 可讀/刪全部
--   上傳：名稱格式嚴格（見 storage_pending_upload_ok）且每人最多 50 個待審檔案
create policy vl_photos_pending_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos-pending'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.storage_pending_upload_ok(name)
  );

create policy vl_photos_pending_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'photos-pending'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy vl_photos_pending_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'photos-pending'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy vl_photos_pending_admin_select on storage.objects
  for select to authenticated
  using (bucket_id = 'photos-pending' and (select public.is_admin()));

create policy vl_photos_pending_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos-pending' and (select public.is_admin()));

-- photos-public：只有對應「公開可見照片列」的物件可經 API 列出/讀取（下架的照片、草稿/刪除場地的照片都不行）；
--   ⚠ public bucket 的 /object/public 網址不經 RLS，下架時必須另外刪除/搬走實體檔（見檔頭）。
--   admin 可讀全部、可寫（名稱必須是 <venue_id>/<檔名>.(jpg|jpeg|webp)）
create policy vl_photos_public_select on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'photos-public' and public.photo_object_is_public(name));

create policy vl_photos_public_admin_select on storage.objects
  for select to authenticated
  using (bucket_id = 'photos-public' and (select public.is_admin()));

create policy vl_photos_public_admin_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos-public'
    and (select public.is_admin())
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|webp)$'
  );

create policy vl_photos_public_admin_update on storage.objects
  for update to authenticated
  using (bucket_id = 'photos-public' and (select public.is_admin()))
  with check (
    bucket_id = 'photos-public'
    and (select public.is_admin())
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|webp)$'
  );

create policy vl_photos_public_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos-public' and (select public.is_admin()));
