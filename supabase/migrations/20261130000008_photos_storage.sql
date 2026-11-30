-- =====================================================================
-- 攤販人生 P1 ‧ 008：照片（P1 建 schema，P1b 做 UI）與 Storage
--   - storage_path 格式：'<bucket>/<物件路徑>'，例：
--       photos-pending/<auth.uid()>/<uuid>.jpg   （使用者上傳，待審）
--       photos-public/venues/<venue_id>/<uuid>.jpg（審核通過後由 admin 搬移）
--   - 公開只看 moderation_status = 'approved' 且 rights <> 'unknown'，且場地公開可見，
--     且（照片中沒有可辨識的人，或已取得當事人同意 person_consent <> 'none'）。
--   - 單檔 ≤ 2 MB，只收 image/jpeg、image/webp（bucket 設定 + bytes CHECK）。
-- =====================================================================

create type public.photo_rights as enum ('own_photo', 'licensed', 'official_provided', 'unknown');
create type public.moderation_status as enum ('pending', 'approved', 'rejected');
-- 照片中可辨識人物的同意：none 未取得 / verbal 口頭同意 / written 書面同意
create type public.person_consent as enum ('none', 'verbal', 'written');

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid references public.venues (id) on delete cascade,
  storage_path text not null unique check (storage_path ~ '^photos-(pending|public)/.+'),
  width int check (width is null or width > 0),
  height int check (height is null or height > 0),
  bytes int check (bytes is null or (bytes > 0 and bytes <= 2 * 1024 * 1024)),
  sha256 text unique check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  exif_stripped boolean not null default false,
  rights public.photo_rights not null,
  uploader_id uuid default auth.uid() references auth.users (id) on delete set null,
  moderation_status public.moderation_status not null default 'pending',
  contains_identifiable_person boolean not null default false,
  person_consent public.person_consent not null default 'none',
  taken_on date,
  created_at timestamptz not null default now(),
  constraint photos_one_target_chk check (num_nonnulls(venue_id) = 1)
);
alter table public.photos enable row level security;
comment on table public.photos is
  '場地照片（需審核；rights=unknown 永不公開；有可辨識人物且未取得同意者不公開）';
comment on column public.photos.contains_identifiable_person is '照片中是否有可辨識的自然人（臉部、攤商本人等）';
comment on column public.photos.person_consent is '可辨識人物的同意狀態（none 時不公開）';

create index photos_venue_idx on public.photos (venue_id) where moderation_status = 'approved';
create index photos_uploader_idx on public.photos (uploader_id);
create index photos_moderation_idx on public.photos (moderation_status, created_at);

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
-- Storage buckets
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('photos-pending', 'photos-pending', false, 2097152, array['image/jpeg', 'image/webp']),
  ('photos-public', 'photos-public', true, 2097152, array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- photos-pending：使用者只能寫/讀/刪自己資料夾 {auth.uid()}/...；admin 可讀/刪全部
create policy vl_photos_pending_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos-pending'
    and (storage.foldername(name))[1] = (select auth.uid())::text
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

-- photos-public：所有人可讀；只有 admin 可寫
create policy vl_photos_public_select on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'photos-public');

create policy vl_photos_public_admin_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photos-public' and (select public.is_admin()));

create policy vl_photos_public_admin_update on storage.objects
  for update to authenticated
  using (bucket_id = 'photos-public' and (select public.is_admin()))
  with check (bucket_id = 'photos-public' and (select public.is_admin()));

create policy vl_photos_public_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos-public' and (select public.is_admin()));
