-- =====================================================================
-- 攤販人生 P1 ‧ 004：資料來源、可信度、時效政策、商品分類
--   - 每筆事實都要能回答「來源是誰、多新」。
--   - 時效不存欄位，由 public.freshness_of() 依 freshness_policies 計算。
--   - data_sources.note / created_by 是內部欄位：012 的欄位層級授權不開放給 anon / authenticated。
--     url / archive_url 允許 http(s)（部分政府網站仍是 http），其他使用者面網址欄位一律 https。
--   - data_sources / freshness_policies / goods_categories 都掛稽核 trigger（admin 可經 API 直接寫入）。
-- =====================================================================

create type public.source_kind as enum (
  'gov_open_data', 'official_site', 'official_social', 'organizer_notice', 'news',
  'field_visit', 'phone_call', 'user_submission', 'partner', 'other'
);

create type public.source_license as enum (
  'ogdl_tw_v1', 'cc_by', 'permission_granted', 'fact_only', 'unknown'
);

-- official_confirmed：主辦/管理單位確認；staff_verified：本站人員實地/電話確認；
-- community_reported：使用者回報；unverified：待驗證
create type public.verification_level as enum (
  'official_confirmed', 'staff_verified', 'community_reported', 'unverified'
);

-- ---------------------------------------------------------------------
-- data_sources
-- ---------------------------------------------------------------------
create table public.data_sources (
  id uuid primary key default gen_random_uuid(),
  kind public.source_kind not null,
  title text not null check (char_length(title) between 1 and 200),
  publisher text,
  url text check (url is null or (url ~* '^https?://' and char_length(url) <= 2048)),
  license public.source_license not null default 'unknown',
  attribution_text text,
  -- 授權細節（預設保守 false，由管理員確認授權後才打開）
  may_redistribute boolean not null default false,
  may_rehost_media boolean not null default false,
  retrieved_at timestamptz,
  archive_url text check (archive_url is null or (archive_url ~* '^https?://' and char_length(archive_url) <= 2048)),
  note text check (note is null or char_length(note) <= 2000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.data_sources enable row level security;
comment on table public.data_sources is '資料來源（政府開放資料、官網、公告、實地訪查、投稿…）與授權';
comment on column public.data_sources.may_redistribute is
  '是否可將此來源的內容（文字/表格）原樣再散布或匯出；false 時只能引用事實並附出處';
comment on column public.data_sources.may_rehost_media is
  '是否可把此來源的照片/圖檔複製到本站 Storage 重新託管；false 時只能連結原始網址';
comment on column public.data_sources.note is '內部備註（不對 API 開放；不得寫入投稿 id、審核員等內部資訊以外的公開內容）';
comment on column public.data_sources.created_by is '建立者（內部；不對 API 開放）';

create trigger t99_audit
  after insert or update or delete on public.data_sources
  for each row execute function private.tg_audit();

create policy data_sources_select_public on public.data_sources
  for select to anon, authenticated
  using (true);

create policy data_sources_admin_all on public.data_sources
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------
-- freshness_policies：fact_type → 三個門檻
--   距 verified_at < stale_after       → fresh
--                  < alert_after       → aging
--                  < historical_after  → stale
--                  其餘                → historical
--   verified_at 為 null → historical（從未確認；與前端 src/lib/freshness.ts 一致）
-- ---------------------------------------------------------------------
create table public.freshness_policies (
  fact_type text primary key check (fact_type ~ '^[a-z][a-z0-9_]*$'),
  stale_after interval not null,
  alert_after interval not null,
  historical_after interval not null,
  constraint freshness_policies_order_chk check (stale_after < alert_after and alert_after < historical_after)
);
alter table public.freshness_policies enable row level security;
comment on table public.freshness_policies is '時效政策（venue_core / venue_session / stall_fee / recruitment）';

create trigger t99_audit
  after insert or update or delete on public.freshness_policies
  for each row execute function private.tg_audit();

create policy freshness_policies_select_public on public.freshness_policies
  for select to anon, authenticated
  using (true);

create policy freshness_policies_admin_all on public.freshness_policies
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create or replace function public.freshness_of(p_verified_at timestamptz, p_fact_type text)
returns text
language sql
stable
parallel safe
set search_path = ''
as $$
  select case
           when p_verified_at is null then 'historical'
           when pg_catalog.now() - p_verified_at < fp.stale_after then 'fresh'
           when pg_catalog.now() - p_verified_at < fp.alert_after then 'aging'
           when pg_catalog.now() - p_verified_at < fp.historical_after then 'stale'
           else 'historical'
         end
  from public.freshness_policies fp
  where fp.fact_type = p_fact_type
$$;
comment on function public.freshness_of(timestamptz, text) is
  '依 freshness_policies 回傳 fresh / aging / stale / historical（找不到政策回傳 null）';

-- ---------------------------------------------------------------------
-- goods_categories：攤販商品分類樹（icon = lucide 圖示名稱，kebab-case）
-- ---------------------------------------------------------------------
create table public.goods_categories (
  code text primary key check (code ~ '^[a-z][a-z0-9_]*$'),
  parent_code text references public.goods_categories (code),
  name text not null,
  icon text,
  sort_order int not null default 0,
  constraint goods_categories_not_self_parent check (parent_code is distinct from code)
);
alter table public.goods_categories enable row level security;
comment on table public.goods_categories is '商品/攤位分類（兩層）；icon 為 lucide 圖示名稱';

create index goods_categories_parent_idx on public.goods_categories (parent_code);

create trigger t99_audit
  after insert or update or delete on public.goods_categories
  for each row execute function private.tg_audit();

create policy goods_categories_select_public on public.goods_categories
  for select to anon, authenticated
  using (true);

create policy goods_categories_admin_all on public.goods_categories
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
