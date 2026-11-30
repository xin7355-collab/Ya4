-- =====================================================================
-- 攤販人生 P1 ‧ 005：場地、營業時段、公休、場地商品分類
--   - 縣市由 district 推得，venues 不存 county_code（避免不一致）；視圖提供 county_code。
--   - 區域頁的「早市/黃昏市場/夜市」分類查 venue_sessions.session_type，不查 venue_kind。
--   - 公開可讀條件（anon / authenticated）：deleted_at is null 且 status <> 'draft'。
--   - legal_basis：場地的合法依據（內容政策：只收錄有管理單位/主辦單位/合法招商的地點）；
--     未查證者為 unknown，find_venues 預設排除。
--   - 公開場地（未刪除且非草稿）的 parent_venue_id / merged_into_id 只能指向公開場地；
--     有公開場地指向的場地不能改成草稿或軟刪除（t30_visibility_refs）→ 公開資料不會洩漏草稿 id。
--   - created_by / deleted_reason 是內部欄位：012 的欄位層級授權不開放給 anon / authenticated
--     （venues、venue_sessions、venue_closures 皆同）。
--   - website_url / social_url 只接受 https://（≤ 2,048 字元）。
-- =====================================================================

create type public.venue_kind as enum (
  'public_market', 'night_market', 'shopping_district', 'fair_ground',
  'temple', 'tourist_spot', 'event_ground', 'other'
);
create type public.district_source as enum ('auto', 'nearest', 'manual');
create type public.location_method as enum ('pin', 'import', 'geocode', 'gps', 'district_centroid');
create type public.venue_status as enum (
  'draft', 'published', 'temporarily_closed', 'permanently_closed', 'merged'
);
create type public.session_type as enum (
  'morning_market', 'evening_market', 'night_market', 'weekend_fair',
  'temple_fair', 'daytime_market', 'other'
);
create type public.closure_reason as enum ('lunar_new_year', 'typhoon', 'renovation', 'festival', 'other');
-- public_market         公有市場
-- vendor_zone           攤販集中區／合法攤集場
-- licensed_night_market 合法夜市（自治會管理）
-- private_land          私人場地經營
-- event_permit          活動臨時許可
-- unknown               未查證（find_venues 預設排除）
create type public.legal_basis as enum (
  'public_market', 'vendor_zone', 'licensed_night_market', 'private_land', 'event_permit', 'unknown'
);

-- ---------------------------------------------------------------------
-- venues
-- ---------------------------------------------------------------------
create table public.venues (
  id uuid primary key default gen_random_uuid(),
  short_id text not null unique default public.gen_short_id(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  aliases text[] not null default '{}',
  venue_kind public.venue_kind not null default 'other',
  legal_basis public.legal_basis not null default 'unknown',
  parent_venue_id uuid references public.venues (id),
  district_code text not null references public.districts (code),
  district_source public.district_source not null default 'auto',
  address text,
  location extensions.geography(Point, 4326) not null,
  location_method public.location_method not null,
  location_accuracy_m int check (location_accuracy_m is null or location_accuracy_m >= 0),
  description text,
  manager_org text,
  contact_phone text,
  website_url text check (website_url is null or (website_url ~* '^https://' and char_length(website_url) <= 2048)),
  social_url text check (social_url is null or (social_url ~* '^https://' and char_length(social_url) <= 2048)),
  status public.venue_status not null default 'draft',
  merged_into_id uuid references public.venues (id),
  needs_review boolean not null default false,
  is_demo boolean not null default false,
  source_id uuid references public.data_sources (id),
  verification_level public.verification_level not null default 'unverified',
  verified_at timestamptz,
  search_norm text not null default '',
  -- 共同欄位
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  deleted_at timestamptz,
  deleted_reason text,
  constraint venues_location_taiwan_chk check (
    extensions.st_x(location::extensions.geometry) between 118.0 and 122.5
    and extensions.st_y(location::extensions.geometry) between 21.5 and 26.5
  ),
  constraint venues_merged_chk check ((status = 'merged') = (merged_into_id is not null)),
  constraint venues_parent_not_self_chk check (parent_venue_id is distinct from id),
  constraint venues_merged_not_self_chk check (merged_into_id is distinct from id)
);
alter table public.venues enable row level security;
comment on table public.venues is '場地（公有市場、夜市、商圈、市集、宮廟…）。district 由座標自動判定';
comment on column public.venues.search_norm is 'trigger 維護：normalize_zh(name)|normalize_zh(aliases…)|normalize_zh(address)';
comment on column public.venues.legal_basis is
  '合法依據：public_market 公有市場 / vendor_zone 攤販集中區 / licensed_night_market 合法夜市 / '
  'private_land 私人場地 / event_permit 活動臨時許可 / unknown 未查證（find_venues 預設排除）';
comment on column public.venues.district_source is 'auto=座標落在區界內；nearest=500 公尺內最近區（needs_review）；manual=人工指定（不會被覆寫）';

create index venues_location_gix on public.venues using gist (location);
create index venues_location_geom_gix on public.venues using gist ((location::extensions.geometry));
create index venues_search_norm_trgm_idx on public.venues using gin (search_norm extensions.gin_trgm_ops);
create index venues_district_idx on public.venues (district_code) where deleted_at is null;
create index venues_parent_idx on public.venues (parent_venue_id) where parent_venue_id is not null;
create index venues_source_idx on public.venues (source_id) where source_id is not null;
create unique index venues_district_name_uidx
  on public.venues (district_code, public.normalize_zh(name))
  where deleted_at is null and status <> 'merged';

-- district 自動指派：ST_Covers → 500 m 內最近（needs_review）→ 都沒有則報錯
--   邊界在 private.admin_area_boundaries（level = 'district'），呼叫者（admin 經 API 直接寫入）
--   沒有 private 權限，因此本函式為 SECURITY DEFINER（擁有者 postgres）。
create or replace function private.tg_venues_assign_district()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_geom extensions.geometry;
  v_code text;
begin
  if new.district_source = 'manual' then
    if new.district_code is null then
      raise exception '手動指定行政區（district_source = manual）時 district_code 不可為空'
        using errcode = '23502';
    end if;
    return new;
  end if;

  if new.location is null then
    return new;  -- 交給 NOT NULL 約束報錯
  end if;
  v_geom := new.location::extensions.geometry;

  select b.code into v_code
  from private.admin_area_boundaries b
  where b.level = 'district'
    and extensions.st_covers(b.boundary, v_geom)
  order by b.code
  limit 1;

  if v_code is not null then
    new.district_code := v_code;
    new.district_source := 'auto';
    return new;
  end if;

  select b.code into v_code
  from private.admin_area_boundaries b
  where b.level = 'district'
    and b.boundary operator(extensions.&&) extensions.st_expand(v_geom, 0.01)
    and extensions.st_dwithin(b.boundary::extensions.geography, new.location, 500)
  order by extensions.st_distance(b.boundary::extensions.geography, new.location), b.code
  limit 1;

  if v_code is not null then
    new.district_code := v_code;
    new.district_source := 'nearest';
    new.needs_review := true;
    return new;
  end if;

  raise exception '座標 (%, %) 不在任何鄉鎮市區內（含 500 公尺緩衝），請確認位置或改為手動指定行政區',
    extensions.st_x(v_geom), extensions.st_y(v_geom)
    using errcode = '22023';
end
$$;
revoke execute on function private.tg_venues_assign_district() from public;

-- search_norm 維護
create or replace function private.tg_venues_search_norm()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.search_norm := pg_catalog.concat_ws(
    '|',
    public.normalize_zh(new.name),
    nullif(pg_catalog.array_to_string(
      array(select public.normalize_zh(a) from pg_catalog.unnest(new.aliases) as a), '|'), ''),
    nullif(public.normalize_zh(new.address), '')
  );
  return new;
end
$$;
revoke execute on function private.tg_venues_search_norm() from public;

-- 公開可見性的參照一致性（防止公開資料洩漏草稿/已刪除場地的 id）
--   1. 本列公開（deleted_at is null 且 status <> 'draft'）時，parent_venue_id / merged_into_id 必須指向公開場地
--   2. 本列由公開變成不公開（改草稿或軟刪除）時，不能還有公開場地以它為 parent / merged_into
--   SECURITY DEFINER：不受呼叫者 RLS 影響，看得到全部場地；被參照的列以 FOR SHARE 鎖住避免併發改變。
create or replace function private.tg_venues_visibility_refs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_public boolean := new.deleted_at is null and new.status <> 'draft';
  v_old_public boolean;
  v_ref uuid;
  v_ok boolean;
  v_referrer text;
begin
  if v_new_public then
    foreach v_ref in array array[new.parent_venue_id, new.merged_into_id] loop
      continue when v_ref is null;
      select (p.deleted_at is null and p.status <> 'draft') into v_ok
        from public.venues p where p.id = v_ref for share;
      if not coalesce(v_ok, false) then
        raise exception '公開場地的 parent_venue_id / merged_into_id 只能指向公開場地（未刪除且非草稿）'
          using errcode = '23514';
      end if;
    end loop;
  end if;

  if tg_op = 'UPDATE' then
    v_old_public := old.deleted_at is null and old.status <> 'draft';
    if v_old_public and not v_new_public then
      select c.short_id into v_referrer
        from public.venues c
       where (c.parent_venue_id = new.id or c.merged_into_id = new.id)
         and c.id <> new.id
         and c.deleted_at is null and c.status <> 'draft'
       limit 1;
      if v_referrer is not null then
        raise exception '仍有公開場地（%）以此場地為 parent / merged_into，請先解除關聯再改成草稿或刪除', v_referrer
          using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end
$$;
revoke execute on function private.tg_venues_visibility_refs() from public;

-- 觸發順序依名稱字母序：t10 → t20 → t30 → t90（BEFORE），t99（AFTER）
create trigger t10_assign_district
  before insert or update of location, district_source, district_code on public.venues
  for each row execute function private.tg_venues_assign_district();
create trigger t20_search_norm
  before insert or update of name, aliases, address on public.venues
  for each row execute function private.tg_venues_search_norm();
create trigger t30_visibility_refs
  before insert or update of parent_venue_id, merged_into_id, status, deleted_at on public.venues
  for each row execute function private.tg_venues_visibility_refs();
create trigger t90_bump_version
  before insert or update on public.venues
  for each row execute function private.tg_bump_version();
create trigger t99_audit
  after insert or update or delete on public.venues
  for each row execute function private.tg_audit('location');

create policy venues_select_public on public.venues
  for select to anon, authenticated
  using (deleted_at is null and status <> 'draft');

create policy venues_select_staff on public.venues
  for select to authenticated
  using ((select public.has_role('moderator')));

create policy venues_admin_all on public.venues
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- venue_sessions：營業時段（同一場地可有早市＋黃昏市場等多個時段）
-- ---------------------------------------------------------------------
create table public.venue_sessions (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  session_type public.session_type not null,
  recurrence jsonb not null check (public.is_valid_recurrence(recurrence)),
  opens_at time,
  closes_at time,
  closes_next_day boolean not null default false,
  valid_during daterange not null default daterange(null, null),
  note text,
  source_id uuid references public.data_sources (id),
  verification_level public.verification_level not null default 'unverified',
  verified_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  deleted_at timestamptz,
  deleted_reason text,
  constraint venue_sessions_valid_during_chk check (not isempty(valid_during)),
  -- 跨午夜（例：17:00–01:00）必須標 closes_next_day；closes_at <= opens_at 才算跨日
  constraint venue_sessions_next_day_chk check (
    opens_at is null or closes_at is null or closes_next_day = (closes_at <= opens_at)
  )
);
alter table public.venue_sessions enable row level security;
comment on table public.venue_sessions is '營業時段；recurrence 格式見 public.is_valid_recurrence()';

create index venue_sessions_venue_idx on public.venue_sessions (venue_id) where deleted_at is null;
create index venue_sessions_type_idx on public.venue_sessions (session_type) where deleted_at is null;

create trigger t90_bump_version
  before insert or update on public.venue_sessions
  for each row execute function private.tg_bump_version();
create trigger t99_audit
  after insert or update or delete on public.venue_sessions
  for each row execute function private.tg_audit();

create policy venue_sessions_select_public on public.venue_sessions
  for select to anon, authenticated
  using (
    deleted_at is null
    and exists (
      select 1 from public.venues v
      where v.id = venue_sessions.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy venue_sessions_select_staff on public.venue_sessions
  for select to authenticated
  using ((select public.has_role('moderator')));

create policy venue_sessions_admin_all on public.venue_sessions
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- venue_closures：公休/停業期間（春節、颱風、整修…）
-- ---------------------------------------------------------------------
create table public.venue_closures (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  during daterange not null check (not isempty(during)),
  reason public.closure_reason not null default 'other',
  note text,
  source_id uuid references public.data_sources (id),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
alter table public.venue_closures enable row level security;
comment on table public.venue_closures is '公休/停業期間（台灣當地日期 daterange）；note 為公開說明（例：春節休市），created_by 不公開';

create index venue_closures_venue_idx on public.venue_closures (venue_id);

create trigger t99_audit
  after insert or update or delete on public.venue_closures
  for each row execute function private.tg_audit();

create policy venue_closures_select_public on public.venue_closures
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.venues v
      where v.id = venue_closures.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy venue_closures_admin_all on public.venue_closures
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- venue_goods：此場地常見/允許的攤販種類
-- ---------------------------------------------------------------------
create table public.venue_goods (
  venue_id uuid not null references public.venues (id) on delete cascade,
  category_code text not null references public.goods_categories (code),
  primary key (venue_id, category_code)
);
alter table public.venue_goods enable row level security;
comment on table public.venue_goods is '場地常見/允許的攤販商品分類';

create index venue_goods_category_idx on public.venue_goods (category_code);

create trigger t99_audit
  after insert or update or delete on public.venue_goods
  for each row execute function private.tg_audit();

create policy venue_goods_select_public on public.venue_goods
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.venues v
      where v.id = venue_goods.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy venue_goods_admin_all on public.venue_goods
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
