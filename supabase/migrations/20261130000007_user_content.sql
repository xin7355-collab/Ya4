-- =====================================================================
-- 攤販人生 P1 ‧ 007：收藏、投稿（含白名單/限流/去重）、檢舉、縣市開放意願
--   一般使用者寫入只能 INSERT 自己的 favorites / submissions / content_reports。
--   投稿由審核員/管理員以 approve_submission / reject_submission 處理（見 011）。
--   投稿保護（單人審核）：patch ≤ 16 KB、evidence_url 只收 https:// 且 ≤ 2,048 字元、
--     座標須在臺灣（任一縣市邊界 1 公里內）、目標（或子表所屬場地）必須是公開場地（不可當草稿存在與否的探測器）、
--     每人每小時 10 筆 / 每 24 小時 30 筆、每人待審最多 5 筆、全站待審 ≥ 500 筆時暫停收件（緊急煞車）。
--     限流一律先取 advisory lock 再計數（同一使用者、全站各一把），併發請求不能繞過（PT429 → HTTP 429）。
--   審核欄位（reviewer_id / reviewed_at、handled_by / handled_at）不開放 API 更新，由 BEFORE UPDATE trigger
--     依 auth.uid() / now() 寫入；狀態變更都寫入稽核（AFTER UPDATE，只記 diff）。
--   檢舉：每人每小時 10 筆 / 每 24 小時 30 筆、detail ≤ 2,000 字元。
--   county_interest：「希望優先開放」按鈕（匿名可新增，不可讀）；計數是不可信的參考訊號。
-- =====================================================================

-- ---------------------------------------------------------------------
-- favorites（P2/P3 會加 vendor_id、event_series_id，故保留 num_nonnulls 檢查）
-- ---------------------------------------------------------------------
create table public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  venue_id uuid references public.venues (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint favorites_one_target_chk check (num_nonnulls(venue_id) = 1)
);
alter table public.favorites enable row level security;
comment on table public.favorites is '使用者收藏（只能看/改自己的）';

create unique index favorites_user_venue_uidx on public.favorites (user_id, venue_id) where venue_id is not null;
create index favorites_venue_idx on public.favorites (venue_id);

create policy favorites_select_own on public.favorites
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy favorites_insert_own on public.favorites
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.venues v
      where v.id = favorites.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy favorites_delete_own on public.favorites
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- submission_field_whitelist：投稿 patch 允許的欄位（資料於 seed/02_reference_data.sql）
--   特殊虛擬欄位：venues.lng / venues.lat（座標）、stall_fee_plans.components（組成陣列）
-- ---------------------------------------------------------------------
create table public.submission_field_whitelist (
  target_table text not null check (target_table in ('venues', 'venue_sessions', 'stall_fee_plans', 'recruitments')),
  field text not null check (field ~ '^[a-z][a-z0-9_]*$'),
  primary key (target_table, field)
);
alter table public.submission_field_whitelist enable row level security;
comment on table public.submission_field_whitelist is '投稿可修改欄位白名單（只能以 SQL / migration / seed 維護）';

create policy submission_field_whitelist_select_public on public.submission_field_whitelist
  for select to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------
-- submissions
-- ---------------------------------------------------------------------
create type public.submission_op as enum ('create', 'update', 'close', 'report_error');
create type public.submission_status as enum (
  'pending', 'approved', 'rejected', 'superseded', 'conflict', 'needs_info'
);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  submitter_id uuid default auth.uid() references auth.users (id) on delete set null,
  target_table text not null check (target_table in ('venues', 'venue_sessions', 'stall_fee_plans', 'recruitments')),
  target_id uuid,
  op public.submission_op not null,
  base_version int,
  patch jsonb not null default '{}'::jsonb,
  evidence_url text check (evidence_url is null or (evidence_url ~* '^https://' and char_length(evidence_url) <= 2048)),
  note text check (note is null or char_length(note) <= 2000),
  status public.submission_status not null default 'pending',
  reviewer_id uuid,
  reviewed_at timestamptz,
  review_note text,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  constraint submissions_patch_object_chk check (jsonb_typeof(patch) = 'object'),
  -- 後備檢查；trigger 會先以 22023 拒絕（訊息較清楚）
  constraint submissions_patch_size_chk check (pg_column_size(patch) <= 16384),
  -- create 投稿送出時 target_id 必須為 null（trigger 檢查），核准後回填新資料的 id
  constraint submissions_target_chk check (op = 'create' or target_id is not null)
);
alter table public.submissions enable row level security;
comment on table public.submissions is '使用者投稿（新增/修改/結束/回報錯誤），審核後才套用到事實表';
comment on column public.submissions.dedupe_key is 'trigger 計算：md5(target_table || target_id || op || patch::text)';

create unique index submissions_pending_dedupe_uidx
  on public.submissions (submitter_id, dedupe_key)
  where status = 'pending';
create index submissions_submitter_idx on public.submissions (submitter_id, created_at desc);
create index submissions_status_idx on public.submissions (status, created_at);
create index submissions_target_idx on public.submissions (target_table, target_id);

-- patch 型別檢查（以目標表的欄位型別試解析；錯誤轉成 22023）
create or replace function private.check_submission_patch(p_table text, p_op public.submission_op, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bad text[];
  v_missing text[];
  v_required text[];
  v_cols jsonb;
  v_comp jsonb;
  v_lng numeric;
  v_lat numeric;
begin
  if p_patch is null or pg_catalog.jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch 必須是 JSON 物件' using errcode = '22023';
  end if;

  -- 1) 白名單
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_patch) as k
  where not exists (
    select 1 from public.submission_field_whitelist w
    where w.target_table = p_table and w.field = k
  );
  if v_bad is not null then
    raise exception '不允許投稿修改的欄位（%）：%', p_table, pg_catalog.array_to_string(v_bad, ', ')
      using errcode = '22023';
  end if;

  if p_op <> 'create' and p_patch ? 'venue_id' then
    raise exception '修改既有資料時不能變更 venue_id' using errcode = '22023';
  end if;

  -- 2) 新增時的必填欄位
  if p_op = 'create' then
    v_required := case p_table
      when 'venues' then array['name', 'venue_kind', 'lng', 'lat']
      when 'venue_sessions' then array['venue_id', 'session_type', 'recurrence']
      when 'stall_fee_plans' then array['venue_id', 'plan_label']
      when 'recruitments' then array['venue_id', 'status']
    end;
    select pg_catalog.array_agg(r) into v_missing
    from pg_catalog.unnest(v_required) as r
    where not (p_patch ? r) or pg_catalog.jsonb_typeof(p_patch -> r) = 'null';
    if v_missing is not null then
      raise exception '新增 % 缺少必填欄位：%', p_table, pg_catalog.array_to_string(v_missing, ', ')
        using errcode = '22023';
    end if;
  end if;

  -- 3) 型別：以 jsonb_populate_record 依目標表欄位型別解析
  v_cols := p_patch - array['lng', 'lat', 'components'];
  begin
    execute pg_catalog.format('select pg_catalog.jsonb_populate_record(null::public.%I, $1) is not null', p_table)
      using v_cols;
  exception when others then
    raise exception '投稿欄位格式錯誤：%', sqlerrm using errcode = '22023';
  end;

  -- 4) 個別欄位規則
  if p_patch ? 'recurrence' and not coalesce(public.is_valid_recurrence(p_patch -> 'recurrence'), false) then
    raise exception 'recurrence 格式不正確（允許 weekly/daily/lunar_monthly/irregular）' using errcode = '22023';
  end if;

  if p_table = 'venues' then
    if (p_patch ? 'lng') <> (p_patch ? 'lat') then
      raise exception '座標必須同時提供 lng 與 lat' using errcode = '22023';
    end if;
    if p_patch ? 'lng' then
      if pg_catalog.jsonb_typeof(p_patch -> 'lng') <> 'number' or pg_catalog.jsonb_typeof(p_patch -> 'lat') <> 'number' then
        raise exception 'lng / lat 必須是數字' using errcode = '22023';
      end if;
      v_lng := (p_patch ->> 'lng')::numeric;
      v_lat := (p_patch ->> 'lat')::numeric;
      -- 必須在任一縣市邊界 1 公里內（private 邊界；粗框檢查在 point_in_taiwan 內）
      if not private.point_in_taiwan(v_lng::double precision, v_lat::double precision, 1000) then
        raise exception '座標 (%, %) 不在臺灣範圍內（需在任一縣市界 1 公里內）', v_lng, v_lat
          using errcode = '22023';
      end if;
    end if;
    if p_patch ? 'status'
       and (p_patch ->> 'status') not in ('published', 'temporarily_closed', 'permanently_closed') then
      raise exception '投稿只能將場地狀態改為 published / temporarily_closed / permanently_closed'
        using errcode = '22023';
    end if;
  end if;

  -- 網址欄位：只收 https://、≤ 2,048 字元（與表的 CHECK 一致，提早以 22023 回報）
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.unnest(array['website_url', 'social_url', 'apply_url']) as k
  where p_patch ? k
    and pg_catalog.jsonb_typeof(p_patch -> k) <> 'null'
    and (pg_catalog.jsonb_typeof(p_patch -> k) <> 'string'
         or (p_patch ->> k) !~* '^https://'
         or pg_catalog.char_length(p_patch ->> k) > 2048);
  if v_bad is not null then
    raise exception '網址欄位只接受 https:// 開頭且 ≤ 2,048 字元：%', pg_catalog.array_to_string(v_bad, ', ')
      using errcode = '22023';
  end if;

  if p_table = 'stall_fee_plans' and p_patch ? 'components' then
    if pg_catalog.jsonb_typeof(p_patch -> 'components') <> 'array' then
      raise exception 'components 必須是陣列' using errcode = '22023';
    end if;
    for v_comp in select e from pg_catalog.jsonb_array_elements(p_patch -> 'components') as e loop
      if pg_catalog.jsonb_typeof(v_comp) <> 'object' then
        raise exception 'components 的元素必須是物件' using errcode = '22023';
      end if;
      select pg_catalog.array_agg(k order by k) into v_bad
      from pg_catalog.jsonb_object_keys(v_comp) as k
      where k not in ('component', 'amount_min', 'amount_max', 'pct_min', 'pct_max', 'unit', 'refundable', 'note');
      if v_bad is not null then
        raise exception 'components 不允許的欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = '22023';
      end if;
      if not (v_comp ? 'component') then
        raise exception 'components 每一項都需要 component' using errcode = '22023';
      end if;
    end loop;
    begin
      perform pg_catalog.count(*)
      from pg_catalog.jsonb_populate_recordset(null::public.stall_fee_components, p_patch -> 'components');
    exception when others then
      raise exception 'components 欄位格式錯誤：%', sqlerrm using errcode = '22023';
    end;
  end if;
end
$$;
revoke execute on function private.check_submission_patch(text, public.submission_op, jsonb) from public;

-- 投稿目標是否「公開可見」（投稿 trigger 與 approve_submission 共用）
--   update / close / report_error：目標列未刪除，且
--     venues → 本身不是草稿；子表（venue_sessions / stall_fee_plans / recruitments）→ 所屬場地公開
--   create：venues → 一律 true；子表 → patch.venue_id 指向公開場地
--   「不存在」與「不公開」回傳相同結果（false），呼叫端回相同錯誤 → 不能拿來探測草稿是否存在。
create or replace function private.submission_target_visible(
  p_table text,
  p_op public.submission_op,
  p_target_id uuid,
  p_patch jsonb
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_venue_id uuid;
  v_ok boolean;
begin
  if p_table not in ('venues', 'venue_sessions', 'stall_fee_plans', 'recruitments') then
    return false;
  end if;
  if p_op = 'create' then
    if p_table = 'venues' then
      return true;
    end if;
    if pg_catalog.jsonb_typeof(p_patch -> 'venue_id') is distinct from 'string'
       or (p_patch ->> 'venue_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return false;
    end if;
    v_venue_id := (p_patch ->> 'venue_id')::uuid;
  elsif p_target_id is null then
    return false;
  elsif p_table = 'venues' then
    v_venue_id := p_target_id;
  else
    execute pg_catalog.format('select t.venue_id from public.%I t where t.id = $1 and t.deleted_at is null', p_table)
      into v_venue_id using p_target_id;
    if v_venue_id is null then
      return false;
    end if;
  end if;
  select (v.deleted_at is null and v.status <> 'draft'::public.venue_status) into v_ok
    from public.venues v where v.id = v_venue_id;
  return coalesce(v_ok, false);
end
$$;
revoke execute on function private.submission_target_visible(text, public.submission_op, uuid, jsonb) from public;

-- 投稿 BEFORE INSERT：
--   1. 伺服器決定的欄位一律覆寫：submitter_id = auth.uid()、status = pending、審核欄位清空、created_at = now()
--   2. patch 大小 ≤ 16 KB（pg_column_size）
--   3. op 規則、patch 白名單/型別/座標/網址（check_submission_patch）、
--      目標（或子表所屬場地、子表新增時的 venue_id）必須公開可見；不存在與草稿回相同錯誤 PT404
--   4. 限流（登入者）：每人每小時 10 筆、每 24 小時 30 筆、每人待審 ≤ 5 筆；全站待審 ≥ 500 筆時拒絕（PT429）
--      上限可由 private.app_settings.submission_limits 調整（per_hour / per_day / max_pending_per_user / max_pending）
--      併發安全：先取「同一使用者」advisory lock，再取「全站」advisory lock，才計數（鎖到交易結束）
--   5. 去重鍵
create or replace function private.tg_submissions_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_exists boolean;
  v_hour int;
  v_day int;
  v_mine_pending int;
  v_pending int;
  v_per_hour int := private.setting_int('submission_limits', 'per_hour', 10);
  v_per_day int := private.setting_int('submission_limits', 'per_day', 30);
  v_max_pending_user int := private.setting_int('submission_limits', 'max_pending_per_user', 5);
  v_max_pending int := private.setting_int('submission_limits', 'max_pending', 500);
begin
  -- 1) 伺服器決定的欄位（無論呼叫端送什麼都覆寫）
  new.submitter_id := v_uid;
  new.status := 'pending';
  new.reviewer_id := null;
  new.reviewed_at := null;
  new.review_note := null;
  new.created_at := pg_catalog.now();

  -- 2) 大小（先擋，避免對超大 patch 做後續解析）
  if new.patch is null or pg_catalog.pg_column_size(new.patch) > 16384 then
    raise exception 'patch 過大（上限 16 KB），請精簡內容' using errcode = '22023';
  end if;

  -- 3) 目標與內容驗證
  if new.op = 'create' and new.target_id is not null then
    raise exception '新增投稿（create）不可指定 target_id' using errcode = '22023';
  end if;
  if new.op <> 'create' and new.target_id is null then
    raise exception '修改/結束/回報需要 target_id' using errcode = '22023';
  end if;
  if new.op in ('update', 'close') and new.base_version is null then
    raise exception 'update / close 投稿需要 base_version（目前看到的版本號）' using errcode = '22023';
  end if;
  if new.op = 'update' and new.patch = '{}'::jsonb then
    raise exception 'update 投稿的 patch 不可為空' using errcode = '22023';
  end if;

  perform private.check_submission_patch(new.target_table, new.op, new.patch);

  -- 目標必須公開可見（草稿/已刪除/不存在 → 同一個錯誤，不洩漏草稿是否存在）
  v_exists := private.submission_target_visible(new.target_table, new.op, new.target_id, new.patch);
  if not v_exists then
    raise exception '找不到要投稿的資料（或該場地尚未公開）' using errcode = 'PT404';
  end if;

  -- 4) 限流（只限 API 登入者；以 SQL/系統寫入時 auth.uid() 為 null 不受限）
  if v_uid is not null then
    -- 同一使用者序列化，避免併發繞過
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('vl_submissions:' || v_uid::text, 0));
    select
      pg_catalog.count(*) filter (where s.created_at > pg_catalog.now() - interval '1 hour'),
      pg_catalog.count(*)
    into v_hour, v_day
    from public.submissions s
    where s.submitter_id = v_uid
      and s.created_at > pg_catalog.now() - interval '24 hours';
    if v_hour >= v_per_hour then
      raise exception '投稿太頻繁：每小時最多 % 筆，請稍後再試', v_per_hour using errcode = 'PT429';
    end if;
    if v_day >= v_per_day then
      raise exception '投稿太頻繁：每 24 小時最多 % 筆，請明天再試', v_per_day using errcode = 'PT429';
    end if;

    -- 每人待審上限（少數帳號不能塞滿全站佇列）
    select pg_catalog.count(*) into v_mine_pending
    from (
      select 1 from public.submissions s
      where s.submitter_id = v_uid and s.status = 'pending'
      limit v_max_pending_user
    ) as m;
    if v_mine_pending >= v_max_pending_user then
      raise exception '你已有 % 筆投稿待審，請等審核後再投稿', v_max_pending_user using errcode = 'PT429';
    end if;

    -- 全站待審上限（緊急煞車，保護單人審核）：全站一把鎖，併發投稿依序計數
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_submissions_global', 0));
    select pg_catalog.count(*) into v_pending
    from (
      select 1 from public.submissions s where s.status = 'pending' limit v_max_pending
    ) as p;
    if v_pending >= v_max_pending then
      raise exception '目前待審投稿已達 % 筆，暫停收件，請稍後再試', v_max_pending using errcode = 'PT429';
    end if;
  end if;

  -- 5) 去重鍵
  new.dedupe_key := pg_catalog.md5(
    new.target_table || coalesce(new.target_id::text, '') || new.op::text || new.patch::text);
  return new;
end
$$;
revoke execute on function private.tg_submissions_before_insert() from public;

create trigger t10_validate
  before insert on public.submissions
  for each row execute function private.tg_submissions_before_insert();

-- 投稿 BEFORE UPDATE：審核欄位由伺服器決定
--   以 API 角色（anon / authenticated）直接更新時：status 或 review_note 有變 → reviewer_id = auth.uid()、
--   reviewed_at = now()；否則維持原值。呼叫端不能把審核動作記到別人名下或改時間。
--   SECURITY DEFINER 的 RPC（approve/reject、delete_my_account，current_user = 擁有者）與 SQL 寫入照常。
--   （本函式刻意不是 SECURITY DEFINER，current_user 才會是 API 角色）
create or replace function private.tg_submissions_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.status is distinct from old.status or new.review_note is distinct from old.review_note then
      new.reviewer_id := auth.uid();
      new.reviewed_at := pg_catalog.now();
    else
      new.reviewer_id := old.reviewer_id;
      new.reviewed_at := old.reviewed_at;
    end if;
  end if;
  return new;
end
$$;
revoke execute on function private.tg_submissions_before_update() from public;

create trigger t10_actor
  before update on public.submissions
  for each row execute function private.tg_submissions_before_update();
create trigger t99_audit
  after update on public.submissions
  for each row execute function private.tg_audit();

create policy submissions_insert_own on public.submissions
  for insert to authenticated
  with check (submitter_id = (select auth.uid()) and status = 'pending');

create policy submissions_select_own on public.submissions
  for select to authenticated
  using (submitter_id = (select auth.uid()));

create policy submissions_select_staff on public.submissions
  for select to authenticated
  using ((select public.has_role('moderator')));

-- 審核員可直接把待審投稿標成 needs_info / superseded（核准、駁回請用 RPC，才會套用資料與記錄）
--   不能處理自己的投稿；reviewer_id / reviewed_at 由 t10_actor 寫入。
create policy submissions_update_staff on public.submissions
  for update to authenticated
  using (
    (select public.has_role('moderator'))
    and status in ('pending', 'needs_info', 'conflict')
    and submitter_id is distinct from (select auth.uid())
  )
  with check ((select public.has_role('moderator')) and status in ('pending', 'needs_info', 'superseded'));

-- ---------------------------------------------------------------------
-- content_reports：檢舉（App Store UGC 規範）
-- ---------------------------------------------------------------------
create type public.report_reason as enum (
  'wrong_info', 'closed', 'duplicate', 'inappropriate', 'privacy', 'copyright', 'other'
);
create type public.report_status as enum ('open', 'resolved', 'dismissed');

create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid default auth.uid() references auth.users (id) on delete set null,
  venue_id uuid not null references public.venues (id) on delete cascade,
  reason public.report_reason not null,
  detail text check (detail is null or char_length(detail) <= 2000),
  status public.report_status not null default 'open',
  handled_by uuid,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.content_reports enable row level security;
comment on table public.content_reports is '使用者檢舉（錯誤資訊、已歇業、重複、不當內容、隱私、著作權）';

create index content_reports_status_idx on public.content_reports (status, created_at);
create index content_reports_reporter_idx on public.content_reports (reporter_id, created_at desc);
create index content_reports_venue_idx on public.content_reports (venue_id);

-- 檢舉 BEFORE INSERT：每人每小時 10 筆、每 24 小時 30 筆（private.app_settings.report_limits；PT429）
--   同一使用者先取 advisory lock 再計數（併發安全）。以 SQL/系統寫入（auth.uid() 為 null）不受限。
create or replace function private.tg_content_reports_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hour int;
  v_day int;
  v_per_hour int := private.setting_int('report_limits', 'per_hour', 10);
  v_per_day int := private.setting_int('report_limits', 'per_day', 30);
begin
  new.created_at := pg_catalog.now();
  if v_uid is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_reports:' || v_uid::text, 0));
    select
      pg_catalog.count(*) filter (where r.created_at > pg_catalog.now() - interval '1 hour'),
      pg_catalog.count(*)
    into v_hour, v_day
    from public.content_reports r
    where r.reporter_id = v_uid
      and r.created_at > pg_catalog.now() - interval '24 hours';
    if v_hour >= v_per_hour then
      raise exception '檢舉太頻繁：每小時最多 % 筆，請稍後再試', v_per_hour using errcode = 'PT429';
    end if;
    if v_day >= v_per_day then
      raise exception '檢舉太頻繁：每 24 小時最多 % 筆，請明天再試', v_per_day using errcode = 'PT429';
    end if;
  end if;
  return new;
end
$$;
revoke execute on function private.tg_content_reports_before_insert() from public;

-- 檢舉 BEFORE UPDATE：handled_by / handled_at 由伺服器決定（規則同 submissions 的 t10_actor）
create or replace function private.tg_content_reports_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.status is distinct from old.status then
      new.handled_by := auth.uid();
      new.handled_at := pg_catalog.now();
    else
      new.handled_by := old.handled_by;
      new.handled_at := old.handled_at;
    end if;
  end if;
  return new;
end
$$;
revoke execute on function private.tg_content_reports_before_update() from public;

create trigger t10_throttle
  before insert on public.content_reports
  for each row execute function private.tg_content_reports_before_insert();
create trigger t10_actor
  before update on public.content_reports
  for each row execute function private.tg_content_reports_before_update();
create trigger t99_audit
  after update on public.content_reports
  for each row execute function private.tg_audit();

create policy content_reports_insert_own on public.content_reports
  for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and status = 'open'
    and exists (
      select 1 from public.venues v
      where v.id = content_reports.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy content_reports_select_own on public.content_reports
  for select to authenticated
  using (reporter_id = (select auth.uid()));

create policy content_reports_select_staff on public.content_reports
  for select to authenticated
  using ((select public.has_role('moderator')));

create policy content_reports_update_staff on public.content_reports
  for update to authenticated
  using ((select public.has_role('moderator')))
  with check ((select public.has_role('moderator')));

-- ---------------------------------------------------------------------
-- county_interest：「希望優先開放此縣市」按鈕
--   - anon / authenticated 只能 INSERT（county_code, client_hash），不能讀。
--   - client_hash：App 端產生的匿名裝置雜湊（不得含個資）；同一縣市同一 client_hash 只能一筆。
--   - client_hash 由呼叫端自訂，任何人都能灌票：計數只是「不可信的參考訊號」，不得當成投票結果。
--   - 安全天花板：同一縣市每 10 分鐘 10,000 筆（private.app_settings.county_interest_limits，PT429）。
--     刻意設很高：低門檻會讓攻擊者用假 client_hash 把額度吃光、擋掉真實使用者（DoS 槓桿）；
--     天花板只防失控腳本塞爆資料庫。真正的來源限流在 API gateway / P1b Edge Function（IP、captcha）。
--     計數前先取該縣市的 advisory lock（併發請求不能一起超過天花板）。
--   - 管理員可讀（統計各縣市需求）。
-- ---------------------------------------------------------------------
create table public.county_interest (
  id bigint generated always as identity primary key,
  county_code text not null references public.counties (code),
  client_hash text not null check (client_hash ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  created_at timestamptz not null default now(),
  constraint county_interest_county_client_uniq unique (county_code, client_hash)
);
alter table public.county_interest enable row level security;
comment on table public.county_interest is
  '「希望優先開放」意願（匿名；每縣市每 client_hash 一筆；anon 只能新增不能讀；計數為不可信的參考訊號）';

create index county_interest_county_at_idx on public.county_interest (county_code, created_at desc);

create or replace function private.tg_county_interest_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := private.setting_int('county_interest_limits', 'per_county_per_10min', 10000);
  v_recent int;
begin
  new.created_at := pg_catalog.now();
  -- 同一縣市序列化，避免併發請求各自計數後一起超過上限
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_ci:' || new.county_code, 0));
  select pg_catalog.count(*) into v_recent
  from (
    select 1 from public.county_interest ci
    where ci.county_code = new.county_code
      and ci.created_at > pg_catalog.now() - interval '10 minutes'
    limit v_limit
  ) as r;
  if v_recent >= v_limit then
    raise exception '此縣市的意願登記量異常，暫停收件，請稍後再試' using errcode = 'PT429';
  end if;
  return new;
end
$$;
revoke execute on function private.tg_county_interest_before_insert() from public;

create trigger t10_throttle
  before insert on public.county_interest
  for each row execute function private.tg_county_interest_before_insert();

-- 任何人都可登記（格式與重複由 CHECK / unique / trigger 把關；RLS 先於 CHECK 執行，故這裡只擋 null）
create policy county_interest_insert_any on public.county_interest
  for insert to anon, authenticated
  with check (client_hash is not null);

create policy county_interest_select_admin on public.county_interest
  for select to authenticated
  using ((select public.is_admin()));
