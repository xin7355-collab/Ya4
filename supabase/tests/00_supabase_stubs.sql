-- =====================================================================
-- 僅供「本機 / CI 測試」使用：模擬 Supabase 平台預先建立的物件。
-- 絕對不要在真正的 Supabase 專案執行此檔（平台已內建這些物件）。
--
-- 模擬內容：
--   - roles: anon / authenticated / service_role（Supabase API 以這些角色連線）
--   - schema extensions（Supabase 將 PostGIS、pg_trgm 等擴充安裝在此）
--   - schema auth + auth.users + auth.mfa_factors（簡化版）+ auth.uid() / auth.role() / auth.jwt()
--     （以 request.jwt.claims 設定值模擬目前登入者）
--   - schema storage + storage.buckets / storage.objects（簡化版）
-- =====================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;

create schema if not exists extensions;
grant usage on schema extensions to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  -- 與 Supabase 相同：null＝Email 還沒驗證（scripts/supabase/grant-first-admin.sql 只指定已驗證的帳號）
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 兩步驟驗證因子（簡化版，只有部署後健康檢查 scripts/supabase/verify-remote-staff.sql 用到的欄位）。
-- 型別照 Supabase 用 enum：查詢若比對了不存在的值（例如寫成 'TOTP'），這裡會和正式環境一樣直接報錯。
do $$
begin
  if pg_catalog.to_regtype('auth.factor_type') is null then
    create type auth.factor_type as enum ('totp', 'webauthn', 'phone');
  end if;
  if pg_catalog.to_regtype('auth.factor_status') is null then
    create type auth.factor_status as enum ('unverified', 'verified');
  end if;
end
$$;

create table if not exists auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  factor_type auth.factor_type not null,
  status auth.factor_status not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function auth.jwt() returns jsonb
language sql stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

create or replace function auth.role() returns text
language sql stable
as $$
  select coalesce(auth.jwt() ->> 'role', 'anon')
$$;

grant execute on function auth.jwt(), auth.uid(), auth.role() to anon, authenticated, service_role;

create schema if not exists storage;
grant usage on schema storage to anon, authenticated, service_role;

create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  metadata jsonb,
  created_at timestamptz default now()
);
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;

create or replace function storage.foldername(name text) returns text[]
language sql immutable
as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
grant execute on function storage.foldername(text) to anon, authenticated, service_role;

-- 測試輔助：切換「目前使用者」
--   select test_login('<uuid>', 'authenticated');  然後 set local role authenticated;
create or replace function public.test_set_claims(p_sub uuid, p_role text)
returns void
language sql
as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', p_role)::text, true)
$$;
