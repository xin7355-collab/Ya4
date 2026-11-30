-- =====================================================================
-- 攤販人生 P1 ‧ 006：攤位費（核心模組）與招商
--   - 金額一律 integer（新台幣元）；百分比 numeric(5,2)。
--   - 同一場地、同一方案標籤/位置等級/商品範圍，有效期間不可重疊（EXCLUDE，需 btree_gist）。
--   - P3 會加 stall_fee_plans.recruitment_id、recruitments.occurrence_id（本檔不建）。
--   - 欄位公開原則（012 欄位層級授權）：stall_fee_plans.note、stall_fee_components.note 是給攤販看的公開說明
--     （例：「含垃圾清運」「水電另計」）；created_by / deleted_reason 是內部欄位，不對 anon / authenticated 開放。
--   - recruitments.apply_url 只接受 https://（≤ 2,048 字元）。
-- =====================================================================

create type public.goods_scope as enum ('any', 'food', 'non_food', 'drink', 'other');
create type public.fee_component as enum (
  'rent', 'management', 'cleaning', 'electricity', 'water',
  'association_dues', 'application', 'lottery', 'deposit', 'commission'
);
create type public.fee_unit as enum (
  'per_operating_day', 'per_calendar_day', 'per_week', 'per_month', 'per_quarter',
  'per_year', 'per_event', 'per_kwh', 'per_lamp', 'one_time'
);
create type public.recruitment_status as enum ('not_announced', 'open', 'closed', 'full', 'always_open');
create type public.apply_method as enum ('online_form', 'phone', 'onsite', 'email', 'line', 'other');
create type public.selection_method as enum ('first_come', 'lottery', 'tender', 'invitation', 'review');

-- ---------------------------------------------------------------------
-- stall_fee_plans
-- ---------------------------------------------------------------------
create table public.stall_fee_plans (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  plan_label text not null check (char_length(btrim(plan_label)) between 1 and 60),
  location_tier text not null default 'standard' check (char_length(location_tier) between 1 and 40),
  goods_scope public.goods_scope not null default 'any',
  stall_width_m numeric(4, 1) check (stall_width_m is null or stall_width_m > 0),
  stall_depth_m numeric(4, 1) check (stall_depth_m is null or stall_depth_m > 0),
  size_note text,
  valid_during daterange not null default daterange(public.taipei_today(), null),
  observed_at date,
  verified_at timestamptz,
  source_id uuid not null references public.data_sources (id),
  verification_level public.verification_level not null default 'unverified',
  note text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  deleted_at timestamptz,
  deleted_reason text,
  constraint stall_fee_plans_valid_during_chk check (not isempty(valid_during)),
  constraint stall_fee_plans_no_overlap exclude using gist (
    venue_id with =,
    plan_label with =,
    location_tier with =,
    goods_scope with =,
    valid_during with &&
  ) where (deleted_at is null)
);
alter table public.stall_fee_plans enable row level security;
comment on table public.stall_fee_plans is '攤位費方案（每個方案由多個 stall_fee_components 組成）；source_id 必填';

create index stall_fee_plans_venue_idx on public.stall_fee_plans (venue_id) where deleted_at is null;

create trigger t90_bump_version
  before insert or update on public.stall_fee_plans
  for each row execute function private.tg_bump_version();
create trigger t99_audit
  after insert or update or delete on public.stall_fee_plans
  for each row execute function private.tg_audit();

create policy stall_fee_plans_select_public on public.stall_fee_plans
  for select to anon, authenticated
  using (
    deleted_at is null
    and exists (
      select 1 from public.venues v
      where v.id = stall_fee_plans.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy stall_fee_plans_select_staff on public.stall_fee_plans
  for select to authenticated
  using ((select public.has_role('moderator')));

create policy stall_fee_plans_admin_all on public.stall_fee_plans
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- stall_fee_components：金額（amount_*）與百分比（pct_*）擇一
--   amount_max / pct_max 為 null 表示固定值（= min）
-- ---------------------------------------------------------------------
create table public.stall_fee_components (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.stall_fee_plans (id) on delete cascade,
  component public.fee_component not null,
  amount_min integer,
  amount_max integer,
  pct_min numeric(5, 2),
  pct_max numeric(5, 2),
  unit public.fee_unit,
  refundable boolean not null default false,
  note text,
  constraint stall_fee_components_amount_xor_pct_chk check (
    (amount_min is not null and pct_min is null and pct_max is null)
    or (pct_min is not null and amount_min is null and amount_max is null)
  ),
  constraint stall_fee_components_amount_nonneg_chk check (amount_min is null or amount_min >= 0),
  constraint stall_fee_components_amount_order_chk check (amount_max is null or amount_max >= amount_min),
  constraint stall_fee_components_pct_range_chk check (pct_min is null or pct_min between 0 and 100),
  constraint stall_fee_components_pct_order_chk check (pct_max is null or (pct_max >= pct_min and pct_max <= 100)),
  constraint stall_fee_components_unit_chk check (amount_min is null or unit is not null)
);
alter table public.stall_fee_components enable row level security;
comment on table public.stall_fee_components is '攤位費組成（租金、管理費、清潔費、電費、押金、抽成…）';

create index stall_fee_components_plan_idx on public.stall_fee_components (plan_id);

create trigger t99_audit
  after insert or update or delete on public.stall_fee_components
  for each row execute function private.tg_audit();

create policy stall_fee_components_select_public on public.stall_fee_components
  for select to anon, authenticated
  using (
    exists (
      select 1
      from public.stall_fee_plans p
      join public.venues v on v.id = p.venue_id
      where p.id = stall_fee_components.plan_id
        and p.deleted_at is null
        and v.deleted_at is null
        and v.status <> 'draft'
    )
  );

create policy stall_fee_components_select_staff on public.stall_fee_components
  for select to authenticated
  using ((select public.has_role('moderator')));

create policy stall_fee_components_admin_all on public.stall_fee_components
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- recruitments：招商（P1 綁 venue）
-- ---------------------------------------------------------------------
create table public.recruitments (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  status public.recruitment_status not null default 'not_announced',
  apply_window daterange check (apply_window is null or not isempty(apply_window)),
  -- 精確時刻（例：報名截止 12/30 17:00、公告結果 1/5 10:00）；全天性的期間用 apply_window
  deadline_at timestamptz,
  result_announce_at timestamptz,
  apply_method public.apply_method,
  apply_url text check (apply_url is null or (apply_url ~* '^https://' and char_length(apply_url) <= 2048)),
  selection public.selection_method,
  quota int check (quota is null or quota >= 0),
  goods_restrictions text,
  food_safety_req text,
  required_documents text[] not null default '{}',
  contact_note text,
  source_id uuid references public.data_sources (id),
  verification_level public.verification_level not null default 'unverified',
  verified_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  deleted_at timestamptz,
  deleted_reason text,
  constraint recruitments_announce_after_deadline_chk check (
    result_announce_at is null or deadline_at is null or result_announce_at >= deadline_at
  )
);
alter table public.recruitments enable row level security;
comment on table public.recruitments is '招商資訊（狀態、報名期間與方式、名額、資格）；只存組織聯絡方式';
comment on column public.recruitments.deadline_at is '報名截止的精確時刻（timestamptz）；過了之後 open 視為 closed';
comment on column public.recruitments.result_announce_at is '公告錄取/抽籤結果的時刻（timestamptz）';

create index recruitments_venue_idx on public.recruitments (venue_id) where deleted_at is null;
create index recruitments_status_idx on public.recruitments (status) where deleted_at is null;

create trigger t90_bump_version
  before insert or update on public.recruitments
  for each row execute function private.tg_bump_version();
create trigger t99_audit
  after insert or update or delete on public.recruitments
  for each row execute function private.tg_audit();

create policy recruitments_select_public on public.recruitments
  for select to anon, authenticated
  using (
    deleted_at is null
    and exists (
      select 1 from public.venues v
      where v.id = recruitments.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy recruitments_select_staff on public.recruitments
  for select to authenticated
  using ((select public.has_role('moderator')));

create policy recruitments_admin_all on public.recruitments
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- 招商「實際狀態」：status = open 但已過截止時刻（deadline_at）或報名期間已結束
-- （apply_window 上界 <= 台灣今天）→ 視為 closed；其他狀態原樣回傳。
-- 「今天」一律用 public.taipei_today()。v_venue_cards 與 find_venues 共用。
-- ---------------------------------------------------------------------
create or replace function public.recruitment_effective_status(
  p_status public.recruitment_status,
  p_apply_window daterange,
  p_deadline_at timestamptz
)
returns public.recruitment_status
language sql
stable
parallel safe
set search_path = ''
as $$
  select case
           when p_status = 'open'::public.recruitment_status
            and (
                  (p_deadline_at is not null and p_deadline_at <= pg_catalog.now())
                  or (p_apply_window is not null
                      and not pg_catalog.upper_inf(p_apply_window)
                      and pg_catalog.upper(p_apply_window) <= public.taipei_today())
                )
           then 'closed'::public.recruitment_status
           else p_status
         end
$$;
comment on function public.recruitment_effective_status(public.recruitment_status, daterange, timestamptz) is
  '招商實際狀態：open 但已過 deadline_at 或 apply_window 已結束（以台灣今天計）→ closed';
