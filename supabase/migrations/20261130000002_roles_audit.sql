-- =====================================================================
-- 攤販人生 P1 ‧ 002：使用者公開資料、角色、系統設定、權限函式、稽核紀錄
--   - 不自建 users 表：身分來自 auth.users；公開資料在 public.profiles。
--   - 角色（private.user_roles）、系統設定（private.app_settings）、稽核（private.audit_log）
--     都放 private schema（不經 PostgREST 暴露）；只能經 SECURITY DEFINER 函式或 SQL 存取。
--   - 權限只看 private.user_roles（絕不讀 user_metadata 判斷權限，使用者可自改）。
--   - 所有工作人員（admin 與 moderator）都必須完成 MFA（JWT 的 aal = 'aal2'）才有該角色的權限；
--     可由 app_settings.admin_require_mfa 關閉（預設開啟；名稱沿用，但適用全部工作人員）。
--   - profiles：anon 不可讀；登入者只能讀自己的一列（admin 可讀全部），且只開放 id / display_name 欄位。
-- =====================================================================

create type public.app_role as enum ('admin', 'moderator');

-- ---------------------------------------------------------------------
-- profiles：公開個人資料（只有暱稱；不存自然人聯絡方式）
-- ---------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
comment on table public.profiles is '使用者公開資料（暱稱）；由 auth.users 新增時自動建立';

create trigger t90_set_updated_at
  before update on public.profiles
  for each row execute function private.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- private.user_roles：admin / moderator。只能以 SQL（postgres）寫入，API 完全碰不到。
-- ---------------------------------------------------------------------
create table private.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);
-- 縱深防禦：private 表也開 RLS 且不建政策（非擁有者一律看不到）；SECURITY DEFINER 函式以擁有者身分執行不受影響
alter table private.user_roles enable row level security;
comment on table private.user_roles is
  '角色指派（admin 完成 MFA 時視為擁有所有角色）；只能以 SQL 寫入，App 以 public.my_roles() / is_admin() / has_role() 查詢';

-- ---------------------------------------------------------------------
-- private.app_settings：系統設定（key → jsonb）。只能以 SQL 修改。
--   admin_require_mfa     : true（預設）= 工作人員（admin 與 moderator）需 aal2 才有角色權限
--   submission_limits     : {"per_hour":10,"per_day":30,"max_pending":500,"max_pending_per_user":5}
--                           max_pending 是全站緊急煞車；max_pending_per_user 是每位投稿者的待審上限
--   county_interest_limits: {"per_county_per_10min":10000}（安全天花板，不是正常限流；計數視為不可信訊號）
--   report_limits         : {"per_hour":10,"per_day":30}（每人檢舉）
--   photo_limits          : {"per_day":20,"max_pending_objects":50}（每人照片列 / photos-pending 檔案數）
--   找不到設定或格式不符時，各函式使用程式內的預設值（安全側）。
-- ---------------------------------------------------------------------
create table private.app_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]*$'),
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table private.app_settings enable row level security;
comment on table private.app_settings is
  '系統設定（只能以 SQL 修改）：admin_require_mfa、submission_limits、county_interest_limits、report_limits、photo_limits';

create trigger t90_set_updated_at
  before update on private.app_settings
  for each row execute function private.tg_set_updated_at();

insert into private.app_settings (key, value) values
  ('admin_require_mfa', 'true'::jsonb),
  ('submission_limits', '{"per_hour":10,"per_day":30,"max_pending":500,"max_pending_per_user":5}'::jsonb),
  ('county_interest_limits', '{"per_county_per_10min":10000}'::jsonb),
  ('report_limits', '{"per_hour":10,"per_day":30}'::jsonb),
  ('photo_limits', '{"per_day":20,"max_pending_objects":50}'::jsonb)
on conflict (key) do nothing;

-- 讀取整數設定（找不到或不是正整數時回傳預設值）
create or replace function private.setting_int(p_key text, p_field text, p_default int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case
              when pg_catalog.jsonb_typeof(s.value -> p_field) = 'number'
               and (s.value ->> p_field)::numeric >= 1
               and (s.value ->> p_field)::numeric = pg_catalog.trunc((s.value ->> p_field)::numeric)
              then (s.value ->> p_field)::int
            end
       from private.app_settings s
      where s.key = p_key),
    p_default)
$$;
revoke execute on function private.setting_int(text, text, int) from public;

-- ---------------------------------------------------------------------
-- 權限函式：SECURITY DEFINER（讀 private 表）、STABLE、search_path=''
--   private.staff_mfa_ok() = JWT aal = 'aal2' 或 admin_require_mfa 明確設為 JSON false
--   is_admin()  = 有 admin 角色 且 staff_mfa_ok()
--   has_role(r) = r = 'admin' → is_admin()；其他角色 →（有該角色 且 staff_mfa_ok()）或 is_admin()
--                 （所有工作人員都要 MFA：aal1 的 moderator 沒有審核權限；
--                   admin 未完成 MFA 時也不會因 admin 身分取得 moderator 權限）
-- ---------------------------------------------------------------------
create or replace function private.staff_mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or coalesce((select s.value from private.app_settings s where s.key = 'admin_require_mfa'),
                  'true'::jsonb) = 'false'::jsonb
$$;
revoke execute on function private.staff_mfa_ok() from public;
comment on function private.staff_mfa_ok() is
  '工作人員 MFA 條件：JWT aal = aal2，或 private.app_settings.admin_require_mfa 明確為 JSON false（緊急開關）';

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1
           from private.user_roles ur
           where ur.user_id = auth.uid()
             and ur.role = 'admin'::public.app_role
         )
     and private.staff_mfa_ok()
$$;
comment on function public.is_admin() is
  '目前登入者是否為 admin（需 JWT aal = aal2，除非 private.app_settings.admin_require_mfa = false）';

create or replace function public.has_role(p_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p_role = 'admin' then public.is_admin()
           else (
                  exists (
                    select 1
                    from private.user_roles ur
                    where ur.user_id = auth.uid()
                      and ur.role::text = p_role
                  )
                  and private.staff_mfa_ok()
                )
                or public.is_admin()
         end
$$;
comment on function public.has_role(text) is
  '目前登入者是否具備角色（所有工作人員都需 MFA aal2；完成 MFA 的 admin 視為擁有所有角色）';

-- ---------------------------------------------------------------------
-- my_roles()：App 判斷要不要顯示管理區、要不要提示啟用/驗證 MFA
--   回傳 {"roles":["admin",…],"aal":"aal1","admin_requires_mfa":true,"is_admin":false,"is_moderator":false}
--   roles 是角色表的原始內容（不論是否完成 MFA）；權限判斷仍以 is_admin / has_role 為準。
--   admin_requires_mfa（名稱沿用）= 工作人員（admin 與 moderator）是否需要 aal2。
-- ---------------------------------------------------------------------
create or replace function public.my_roles()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'roles', coalesce((select pg_catalog.jsonb_agg(ur.role order by ur.role)
                         from private.user_roles ur
                        where ur.user_id = auth.uid()), '[]'::jsonb),
    'aal', auth.jwt() ->> 'aal',
    'admin_requires_mfa', coalesce((select s.value from private.app_settings s where s.key = 'admin_require_mfa'),
                                   'true'::jsonb) <> 'false'::jsonb,
    'is_admin', public.is_admin(),
    'is_moderator', public.has_role('moderator')
  )
$$;
comment on function public.my_roles() is
  '目前登入者的角色、JWT aal、是否要求 MFA 與實際權限（App 顯示管理區/提示 MFA 用）';

-- profiles 政策：anon 完全不可讀（012 也不授權）；登入者只讀自己的一列，admin（aal2）可讀全部。
--   欄位層級只開放 id / display_name（012）；created_at / updated_at 不對 API 開放（避免列舉註冊時間）。
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- auth.users 新增時自動建立 profile
-- （暱稱可取註冊時填的 display_name；這只是顯示用，與權限無關）
-- ---------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    pg_catalog.left(nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'display_name'), ''), 40)
  )
  on conflict (id) do nothing;
  return new;
end
$$;
revoke execute on function private.handle_new_user() from public;

create trigger on_auth_user_created_vendor_life
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------
-- private.deleted_user_id()：刪除帳號後，稽核紀錄中該使用者 uuid 的固定替代值（假名化）
-- ---------------------------------------------------------------------
create or replace function private.deleted_user_id()
returns uuid
language sql
immutable
set search_path = ''
as $$
  select '00000000-0000-0000-0000-00000000dead'::uuid
$$;
revoke execute on function private.deleted_user_id() from public;
comment on function private.deleted_user_id() is
  'delete_my_account 假名化用的固定 uuid（稽核紀錄的 actor_id 與 diff 內的使用者 uuid 一律換成此值）';

-- ---------------------------------------------------------------------
-- private.audit_log：只存變更欄位；geometry/geography 欄位只存 md5
-- diff 格式：
--   insert → {"欄位": {"new": 值}, ...}（略過 null）
--   update → {"欄位": {"old": 舊值, "new": 新值}, ...}（只列有變更者）
--   delete → {"欄位": {"old": 值}, ...}
--   空間欄位值為字串 "md5:<32 碼>"（對欄位文字表示取 md5）
-- admin 經 public.admin_audit_log() RPC 讀取（見 011）。
-- ---------------------------------------------------------------------
create table private.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id uuid,
  action text not null check (action in ('insert', 'update', 'delete')),
  diff jsonb not null default '{}'::jsonb,
  actor_id uuid,
  submission_id uuid,
  at timestamptz not null default now()
);
alter table private.audit_log enable row level security;
comment on table private.audit_log is '稽核紀錄（trigger 寫入；admin 經 public.admin_audit_log() 讀取）';

create index audit_log_row_idx on private.audit_log (table_name, row_id, at desc);
create index audit_log_at_idx on private.audit_log (at desc);
create index audit_log_submission_idx on private.audit_log (submission_id) where submission_id is not null;

-- 用法：create trigger t99_audit after insert or update or delete on public.x
--         for each row execute function private.tg_audit('空間欄位1', '空間欄位2');
--   submissions / content_reports 只掛 AFTER UPDATE（只記狀態變更的 diff，不複製投稿內容）。
--   沒有 uuid id 欄位的表（venue_goods、goods_categories、freshness_policies）row_id 為 null，
--   以 diff 內的鍵欄位辨識。
create or replace function private.tg_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_diff jsonb;
  v_col text;
  v_hash text;
  v_ignore constant text[] := array['updated_at', 'search_norm'];
  v_submission uuid := nullif(pg_catalog.current_setting('app.submission_id', true), '')::uuid;
begin
  if tg_op <> 'INSERT' then
    v_old := pg_catalog.to_jsonb(old) - v_ignore;
  end if;
  if tg_op <> 'DELETE' then
    v_new := pg_catalog.to_jsonb(new) - v_ignore;
  end if;

  -- 空間欄位只存 md5（避免 audit_log 膨脹）
  if tg_nargs > 0 then
    foreach v_col in array tg_argv loop
      if v_old is not null and pg_catalog.jsonb_typeof(v_old -> v_col) is distinct from 'null'
         and (v_old ? v_col) then
        execute pg_catalog.format('select pg_catalog.md5(($1).%I::text)', v_col) using old into v_hash;
        v_old := pg_catalog.jsonb_set(v_old, array[v_col], pg_catalog.to_jsonb('md5:' || v_hash));
      end if;
      if v_new is not null and pg_catalog.jsonb_typeof(v_new -> v_col) is distinct from 'null'
         and (v_new ? v_col) then
        execute pg_catalog.format('select pg_catalog.md5(($1).%I::text)', v_col) using new into v_hash;
        v_new := pg_catalog.jsonb_set(v_new, array[v_col], pg_catalog.to_jsonb('md5:' || v_hash));
      end if;
    end loop;
  end if;

  if tg_op = 'INSERT' then
    select pg_catalog.jsonb_object_agg(e.key, pg_catalog.jsonb_build_object('new', e.value))
      into v_diff
      from pg_catalog.jsonb_each(v_new) as e
     where pg_catalog.jsonb_typeof(e.value) <> 'null';
  elsif tg_op = 'DELETE' then
    select pg_catalog.jsonb_object_agg(e.key, pg_catalog.jsonb_build_object('old', e.value))
      into v_diff
      from pg_catalog.jsonb_each(v_old) as e
     where pg_catalog.jsonb_typeof(e.value) <> 'null';
  else
    select pg_catalog.jsonb_object_agg(e.key, pg_catalog.jsonb_build_object('old', v_old -> e.key, 'new', e.value))
      into v_diff
      from pg_catalog.jsonb_each(v_new) as e
     where (v_old -> e.key) is distinct from e.value;
    if v_diff is null then
      return null;  -- 沒有實際變更，不記錄
    end if;
  end if;

  insert into private.audit_log (table_name, row_id, action, diff, actor_id, submission_id)
  values (
    tg_table_name,
    coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid),
    pg_catalog.lower(tg_op),
    coalesce(v_diff, '{}'::jsonb),
    auth.uid(),
    v_submission
  );
  return null;
end
$$;
revoke execute on function private.tg_audit() from public;
