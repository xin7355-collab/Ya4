-- =====================================================================
-- 攤販人生 P1 ‧ 009：Excel/CSV 匯入 staging（private schema，只能經 admin RPC 使用）
--   流程（全部是 admin RPC，見 011）：
--     admin_create_import_batch(entity_type, source_id, file_name)   → 批次 id
--     admin_import_rows(batch_id, rows)                                → 每次 ≤ 200 列寫入 staging
--     admin_apply_import_batch(batch_id, max_rows)                     → 每次 ≤ 200 列套用
--     admin_get_import_batch(batch_id)                                 → 批次統計與錯誤列
--     admin_resolve_import_row(batch_id, row_no, action, match_venue_id) → 處理疑似重複/錯誤列
--   座標：source_crs 可為 4326（WGS84）、3824（TWD97 經緯度）、3826/3825（TWD97 TM2 121/119）、
--         3828/3827（TWD67 TM2 121/119），由伺服器 ST_Transform 轉成 4326。
-- =====================================================================

create type public.import_status as enum ('uploaded', 'validated', 'applying', 'applied', 'failed');
create type public.import_action as enum ('insert', 'update', 'skip');

create table private.import_batches (
  id uuid primary key default gen_random_uuid(),
  uploaded_by uuid default auth.uid(),
  entity_type text not null check (entity_type in ('venues', 'venue_sessions', 'stall_fee_plans')),
  file_name text check (file_name is null or char_length(file_name) <= 200),
  source_id uuid references public.data_sources (id),
  status public.import_status not null default 'uploaded',
  total_rows int not null default 0,
  applied_rows int not null default 0,
  error_rows int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.import_batches enable row level security;
comment on table private.import_batches is '匯入批次（admin 專用，只能經 admin RPC 存取）';

create trigger t90_set_updated_at
  before update on private.import_batches
  for each row execute function private.tg_set_updated_at();

create table private.import_rows (
  id bigint generated always as identity primary key,
  batch_id uuid not null references private.import_batches (id) on delete cascade,
  row_no int not null check (row_no >= 1),
  raw jsonb not null default '{}'::jsonb check (jsonb_typeof(raw) = 'object'),
  source_crs int not null default 4326 check (source_crs in (4326, 3824, 3826, 3825, 3828, 3827)),
  raw_x numeric,
  raw_y numeric,
  action public.import_action,
  match_venue_id uuid references public.venues (id) on delete set null,
  error text,
  applied_at timestamptz,
  constraint import_rows_batch_row_uniq unique (batch_id, row_no)
);
alter table private.import_rows enable row level security;
comment on table private.import_rows is '匯入列（raw = 已對應成英文欄位名的 JSON；error 有值代表該列被跳過）';
comment on column private.import_rows.applied_at is '已處理時間（套用成功或 action = skip）';

create index import_rows_pending_idx on private.import_rows (batch_id, row_no)
  where applied_at is null and error is null;
