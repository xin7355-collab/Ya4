-- =====================================================================
-- 攤販人生 P1 ‧ 011：審核 / 管理 / 匯入 / 稽核 / 刪除帳號 RPC
--   全部 SECURITY DEFINER + set search_path = ''，函式內自行檢查權限：
--     approve_submission / reject_submission       → 審核員（moderator）或 admin，都需 MFA（aal2）；
--                                                    任何人都不能審核自己的投稿；
--                                                    把可信度設成 official_confirmed / staff_verified 或設定
--                                                    legal_basis 只限 admin
--     admin_upsert_venue / admin_set_venue_location
--     admin_create_import_batch / admin_import_rows / admin_apply_import_batch
--     admin_get_import_batch / admin_resolve_import_row
--     admin_audit_log                               → admin（需 MFA：JWT aal = aal2）
--     delete_my_account                             → 已登入者本人
--   匯入 staging（private.import_*）與稽核（private.audit_log）不經 API 暴露，只能用這些 RPC。
--   錯誤碼（PostgREST v14 文件的 SQLSTATE → HTTP 對應：P0* 與 55* 都會變成 500，
--   因此用戶端錯誤一律用 PTxyz 自訂碼，xyz 即 HTTP 狀態）：
--     42501 權限不足（未登入 401 / 已登入 403）、22023 參數錯誤（400）、PT404 找不到（404）、
--     PT409 版本衝突或狀態不允許此操作（409）、PT429 限流（429）、23505 重複（409）、23514 CHECK（400）
--   事實表的版本號 / 稽核由 trigger 統一處理（private.tg_bump_version / private.tg_audit）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 內部工具：以 jsonb 鍵為欄位進行 insert / update（鍵必須是該表實際欄位）
-- ---------------------------------------------------------------------
create or replace function private.assert_columns(p_table text, p_data jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_bad text[];
  v_cols text;
begin
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_data) as k
  where not exists (
    select 1
    from pg_catalog.pg_attribute a
    where a.attrelid = pg_catalog.to_regclass('public.' || pg_catalog.quote_ident(p_table))
      and a.attname = k
      and a.attnum > 0
      and not a.attisdropped
  );
  if v_bad is not null then
    raise exception '% 沒有這些欄位：%', p_table, pg_catalog.array_to_string(v_bad, ', ') using errcode = '22023';
  end if;
  select pg_catalog.string_agg(pg_catalog.format('%I', k), ', ' order by k) into v_cols
  from pg_catalog.jsonb_object_keys(p_data) as k;
  return v_cols;
end
$$;

create or replace function private.insert_from_jsonb(p_table text, p_data jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_cols text := private.assert_columns(p_table, p_data);
  v_id uuid;
begin
  if v_cols is null then
    raise exception '沒有任何欄位可新增' using errcode = '22023';
  end if;
  execute pg_catalog.format(
    'insert into public.%1$I (%2$s) select %2$s from pg_catalog.jsonb_populate_record(null::public.%1$I, $1) returning id',
    p_table, v_cols)
    into v_id
    using p_data;
  return v_id;
end
$$;

create or replace function private.update_from_jsonb(p_table text, p_id uuid, p_data jsonb)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_cols text := private.assert_columns(p_table, p_data);
  v_count int;
begin
  if v_cols is null then
    return true;
  end if;
  execute pg_catalog.format(
    'update public.%1$I set (%2$s) = (select %2$s from pg_catalog.jsonb_populate_record(null::public.%1$I, $1)) where id = $2',
    p_table, v_cols)
    using p_data, p_id;
  get diagnostics v_count = row_count;
  return v_count > 0;
end
$$;

-- 取代某方案的所有組成
create or replace function private.replace_fee_components(p_plan_id uuid, p_components jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  delete from public.stall_fee_components where plan_id = p_plan_id;
  insert into public.stall_fee_components
    (plan_id, component, amount_min, amount_max, pct_min, pct_max, unit, refundable, note)
  select p_plan_id, r.component, r.amount_min, r.amount_max, r.pct_min, r.pct_max, r.unit,
         coalesce(r.refundable, false), r.note
  from pg_catalog.jsonb_populate_recordset(null::public.stall_fee_components, coalesce(p_components, '[]'::jsonb)) as r;
end
$$;

-- 投稿 patch → 目標表欄位（lng/lat → location；移除 components）
create or replace function private.patch_to_columns(p_table text, p_patch jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_data jsonb := p_patch - array['lng', 'lat', 'components'];
begin
  if p_table = 'venues' and p_patch ? 'lng' and p_patch ? 'lat' then
    v_data := v_data || pg_catalog.jsonb_build_object(
      'location', pg_catalog.format('SRID=4326;POINT(%s %s)',
                                    (p_patch ->> 'lng')::double precision,
                                    (p_patch ->> 'lat')::double precision),
      'location_method', 'pin');
  end if;
  return v_data;
end
$$;

revoke execute on function private.assert_columns(text, jsonb) from public;
revoke execute on function private.insert_from_jsonb(text, jsonb) from public;
revoke execute on function private.update_from_jsonb(text, uuid, jsonb) from public;
revoke execute on function private.replace_fee_components(uuid, jsonb) from public;
revoke execute on function private.patch_to_columns(text, jsonb) from public;

-- ---------------------------------------------------------------------
-- approve_submission(p_id, p_overrides)
--   p_overrides：審核員修正後的欄位（同樣受白名單限制），另可帶
--                "verification_level"（預設 community_reported；official_confirmed / staff_verified 只限 admin）、
--                "legal_basis"（只用於 venues、只限 admin；新增場地未指定時為 unknown，find_venues 預設不會列出）。
--   拒絕：自己的投稿（42501）；目標或所屬場地是草稿/已刪除（PT409，請改用駁回）。
--   流程：鎖投稿 → 鎖目標列 → base_version 不符 → 標 conflict 並回傳 diff；
--         相符 → 套用 patch（version+1 與 audit_log 由 trigger 處理）→ 投稿標 approved。
--   新增投稿建立的 data_sources 列只放公開資訊（kind/title/url/license/retrieved_at）；
--   投稿 id 與審核員只記在 private.audit_log（submission_id / actor_id），不寫進公開欄位。
--   回傳：
--     {"status":"approved","submission_id","target_table","target_id","version","applied":true|false}
--     {"status":"conflict","submission_id","target_table","target_id","base_version","current_version",
--      "diff":{"欄位":{"current":…, "proposed":…}}}
-- ---------------------------------------------------------------------
create or replace function public.approve_submission(p_id uuid, p_overrides jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.submissions%rowtype;
  v_overrides jsonb := coalesce(p_overrides, '{}'::jsonb);
  v_level public.verification_level := 'community_reported';
  v_legal public.legal_basis;
  v_patch jsonb;
  v_data jsonb;
  v_cur_version int;
  v_row jsonb;
  v_diff jsonb;
  v_target_id uuid;
  v_source_id uuid;
  v_new_version int;
  v_range daterange;
  v_today date := public.taipei_today();
  v_status text;
begin
  if not public.has_role('moderator') then
    raise exception '需要審核員或管理員權限' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(v_overrides) <> 'object' then
    raise exception 'p_overrides 必須是 JSON 物件' using errcode = '22023';
  end if;

  select * into s from public.submissions where id = p_id for update;
  if not found then
    raise exception '找不到投稿 %', p_id using errcode = 'PT404';
  end if;
  if s.submitter_id is not null and s.submitter_id = auth.uid() then
    raise exception '不能審核自己的投稿（請由其他工作人員處理）' using errcode = '42501';
  end if;
  if s.status not in ('pending', 'needs_info') then
    raise exception '投稿目前狀態為 %，無法核准', s.status using errcode = 'PT409';
  end if;

  if v_overrides ? 'verification_level' then
    v_level := (v_overrides ->> 'verification_level')::public.verification_level;
    if v_level in ('official_confirmed', 'staff_verified') and not public.is_admin() then
      raise exception '只有管理員可以把可信度設為 %', v_level using errcode = '42501';
    end if;
    v_overrides := v_overrides - 'verification_level';
  end if;
  if v_overrides ? 'legal_basis' then
    if s.target_table <> 'venues' then
      raise exception 'legal_basis 只能用於場地（venues）投稿' using errcode = '22023';
    end if;
    if not public.is_admin() then
      raise exception '只有管理員可以設定 legal_basis' using errcode = '42501';
    end if;
    v_legal := (v_overrides ->> 'legal_basis')::public.legal_basis;
    v_overrides := v_overrides - 'legal_basis';
  end if;
  v_patch := s.patch || v_overrides;
  perform private.check_submission_patch(s.target_table, s.op, v_patch);

  -- 目標（或子表所屬場地、子表新增的 venue_id）必須公開：不能藉核准把草稿發佈或改到草稿上
  if s.op in ('create', 'update', 'close')
     and not private.submission_target_visible(s.target_table, s.op, s.target_id, v_patch) then
    raise exception '目標資料（或所屬場地）未公開或已刪除，無法核准；請駁回此投稿' using errcode = 'PT409';
  end if;

  perform pg_catalog.set_config('app.submission_id', p_id::text, true);

  if s.op = 'report_error' then
    -- 回報錯誤：只標記為已處理；實際修正由管理員另行編輯
    update public.submissions
       set status = 'approved', reviewer_id = auth.uid(), reviewed_at = pg_catalog.now()
     where id = p_id;
    perform pg_catalog.set_config('app.submission_id', '', true);
    return pg_catalog.jsonb_build_object(
      'status', 'approved', 'submission_id', p_id, 'target_table', s.target_table,
      'target_id', s.target_id, 'version', null, 'applied', false);
  end if;

  if s.op = 'create' then
    -- 公開來源列只放公開資訊；投稿 id / 審核員只在稽核紀錄（app.submission_id、actor_id）
    insert into public.data_sources (kind, title, url, license, retrieved_at, note, created_by)
    values ('user_submission', '使用者投稿', s.evidence_url, 'fact_only', s.created_at, null, null)
    returning id into v_source_id;

    v_data := private.patch_to_columns(s.target_table, v_patch);
    if s.target_table = 'venues' then
      v_data := pg_catalog.jsonb_build_object('status', 'published', 'location_method', 'pin') || v_data;
    end if;
    v_data := v_data || pg_catalog.jsonb_build_object(
      'source_id', v_source_id, 'verification_level', v_level, 'verified_at', pg_catalog.now());
    if v_legal is not null then
      v_data := v_data || pg_catalog.jsonb_build_object('legal_basis', v_legal);
    end if;
    v_target_id := private.insert_from_jsonb(s.target_table, v_data);

    if s.target_table = 'stall_fee_plans' and v_patch ? 'components' then
      perform private.replace_fee_components(v_target_id, v_patch -> 'components');
    end if;
  else
    -- 鎖目標列並比對版本
    execute pg_catalog.format(
      'select t.version from public.%I t where t.id = $1 and t.deleted_at is null for update', s.target_table)
      into v_cur_version
      using s.target_id;

    if v_cur_version is null or s.base_version is distinct from v_cur_version then
      execute pg_catalog.format('select pg_catalog.to_jsonb(t) from public.%I t where t.id = $1', s.target_table)
        into v_row
        using s.target_id;
      if s.target_table = 'venues' and v_row is not null then
        select v_row || pg_catalog.jsonb_build_object(
                 'lng', extensions.st_x(v.location::extensions.geometry),
                 'lat', extensions.st_y(v.location::extensions.geometry))
          into v_row
          from public.venues v where v.id = s.target_id;
      end if;
      select pg_catalog.jsonb_object_agg(k, pg_catalog.jsonb_build_object('current', v_row -> k, 'proposed', v_patch -> k))
        into v_diff
        from pg_catalog.jsonb_object_keys(v_patch) as k;

      update public.submissions
         set status = 'conflict',
             reviewer_id = auth.uid(),
             reviewed_at = pg_catalog.now(),
             review_note = case
               when v_cur_version is null then '目標資料已刪除'
               else pg_catalog.format('版本衝突：投稿基準版本 %s，目前版本 %s', s.base_version, v_cur_version)
             end
       where id = p_id;
      perform pg_catalog.set_config('app.submission_id', '', true);
      return pg_catalog.jsonb_build_object(
        'status', 'conflict', 'submission_id', p_id, 'target_table', s.target_table,
        'target_id', s.target_id, 'base_version', s.base_version, 'current_version', v_cur_version,
        'diff', coalesce(v_diff, '{}'::jsonb));
    end if;

    if s.op = 'close' then
      if s.target_table = 'venues' then
        v_status := case
          when v_patch ->> 'status' in ('temporarily_closed', 'permanently_closed') then v_patch ->> 'status'
          else 'permanently_closed'
        end;
        v_patch := pg_catalog.jsonb_build_object('status', v_status);
      elsif s.target_table = 'recruitments' then
        v_patch := pg_catalog.jsonb_build_object('status', 'closed');
      else
        execute pg_catalog.format('select t.valid_during from public.%I t where t.id = $1', s.target_table)
          into v_range
          using s.target_id;
        if not lower_inf(v_range) and lower(v_range) >= v_today then
          raise exception '尚未開始的時段/方案無法結束，請改用駁回或由管理員刪除' using errcode = 'PT409';
        end if;
        v_patch := pg_catalog.jsonb_build_object('valid_during', pg_catalog.daterange(lower(v_range), v_today)::text);
      end if;
    end if;

    v_data := private.patch_to_columns(s.target_table, v_patch)
      || pg_catalog.jsonb_build_object('verification_level', v_level, 'verified_at', pg_catalog.now());
    if v_legal is not null then
      v_data := v_data || pg_catalog.jsonb_build_object('legal_basis', v_legal);
    end if;
    perform private.update_from_jsonb(s.target_table, s.target_id, v_data);

    if s.target_table = 'stall_fee_plans' and v_patch ? 'components' then
      perform private.replace_fee_components(s.target_id, v_patch -> 'components');
    end if;
    v_target_id := s.target_id;
  end if;

  execute pg_catalog.format('select t.version from public.%I t where t.id = $1', s.target_table)
    into v_new_version
    using v_target_id;

  update public.submissions
     set status = 'approved',
         reviewer_id = auth.uid(),
         reviewed_at = pg_catalog.now(),
         target_id = coalesce(target_id, v_target_id)
   where id = p_id;

  perform pg_catalog.set_config('app.submission_id', '', true);
  return pg_catalog.jsonb_build_object(
    'status', 'approved', 'submission_id', p_id, 'target_table', s.target_table,
    'target_id', v_target_id, 'version', v_new_version, 'applied', true);
end
$$;
comment on function public.approve_submission(uuid, jsonb) is
  '核准投稿（審核員/admin）：版本相符才套用，否則標 conflict 並回傳 diff';

-- ---------------------------------------------------------------------
-- reject_submission(p_id, p_note) → {"status":"rejected","submission_id":…}
--   不能駁回自己的投稿（42501）。
-- ---------------------------------------------------------------------
create or replace function public.reject_submission(p_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.submission_status;
  v_submitter uuid;
begin
  if not public.has_role('moderator') then
    raise exception '需要審核員或管理員權限' using errcode = '42501';
  end if;
  select status, submitter_id into v_status, v_submitter from public.submissions where id = p_id for update;
  if not found then
    raise exception '找不到投稿 %', p_id using errcode = 'PT404';
  end if;
  if v_submitter is not null and v_submitter = auth.uid() then
    raise exception '不能審核自己的投稿（請由其他工作人員處理）' using errcode = '42501';
  end if;
  if v_status not in ('pending', 'needs_info', 'conflict') then
    raise exception '投稿目前狀態為 %，無法駁回', v_status using errcode = 'PT409';
  end if;
  update public.submissions
     set status = 'rejected',
         reviewer_id = auth.uid(),
         reviewed_at = pg_catalog.now(),
         review_note = p_note
   where id = p_id;
  return pg_catalog.jsonb_build_object('status', 'rejected', 'submission_id', p_id);
end
$$;
comment on function public.reject_submission(uuid, text) is '駁回投稿（審核員/admin）';

-- ---------------------------------------------------------------------
-- admin_upsert_venue(payload)
--   payload 鍵：id（有且存在 → 更新；否則新增，可指定 id）、version（樂觀鎖，選填）、
--     lng + lat（座標，WGS84；必須在任一縣市界 1 公里內）、以及 venues 欄位：
--     name, aliases, venue_kind, legal_basis, parent_venue_id, address, location_method, location_accuracy_m,
--     description, manager_org, contact_phone, website_url, social_url, status, merged_into_id,
--     needs_review, is_demo, source_id, verification_level, verified_at,
--     district_code, district_source, deleted_at, deleted_reason
--   只帶 district_code 未帶 district_source → 視為手動指定（manual）。
--   回傳 {"id","short_id","version","district_code","district_source","needs_review","status","created"}
-- ---------------------------------------------------------------------
create or replace function public.admin_upsert_venue(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed constant text[] := array[
    'id', 'version', 'lng', 'lat',
    'name', 'aliases', 'venue_kind', 'legal_basis', 'parent_venue_id', 'address', 'location_method',
    'location_accuracy_m', 'description', 'manager_org', 'contact_phone', 'website_url', 'social_url', 'status',
    'merged_into_id', 'needs_review', 'is_demo', 'source_id', 'verification_level', 'verified_at',
    'district_code', 'district_source', 'deleted_at', 'deleted_reason'
  ];
  v_bad text[];
  v_id uuid;
  v_cur_version int;
  v_data jsonb;
  v_created boolean := false;
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;
  if payload is null or pg_catalog.jsonb_typeof(payload) <> 'object' then
    raise exception 'payload 必須是 JSON 物件' using errcode = '22023';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(payload) as k
  where k <> all (v_allowed);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = '22023';
  end if;
  if (payload ? 'lng') <> (payload ? 'lat') then
    raise exception '座標必須同時提供 lng 與 lat' using errcode = '22023';
  end if;
  if payload ? 'lng' and not private.point_in_taiwan(
       (payload ->> 'lng')::double precision, (payload ->> 'lat')::double precision, 1000) then
    raise exception '座標不在臺灣範圍內（需在任一縣市界 1 公里內）：(%, %)', payload ->> 'lng', payload ->> 'lat'
      using errcode = '22023';
  end if;

  v_data := payload - array['id', 'version', 'lng', 'lat'];
  if payload ? 'lng' then
    v_data := v_data || pg_catalog.jsonb_build_object(
      'location', pg_catalog.format('SRID=4326;POINT(%s %s)',
                                    (payload ->> 'lng')::double precision,
                                    (payload ->> 'lat')::double precision));
    if not (payload ? 'location_method') then
      v_data := v_data || '{"location_method":"pin"}'::jsonb;
    end if;
  end if;
  if payload ? 'district_code' and not (payload ? 'district_source') then
    v_data := v_data || '{"district_source":"manual"}'::jsonb;
  end if;

  v_id := (payload ->> 'id')::uuid;
  if v_id is not null then
    select v.version into v_cur_version from public.venues v where v.id = v_id for update;
  end if;

  if v_cur_version is null then
    if not (payload ? 'name') or not (payload ? 'lng') then
      raise exception '新增場地需要 name、lng、lat' using errcode = '22023';
    end if;
    if v_id is not null then
      v_data := v_data || pg_catalog.jsonb_build_object('id', v_id);
    end if;
    v_id := private.insert_from_jsonb('venues', v_data);
    v_created := true;
  else
    if payload ? 'version' and (payload ->> 'version')::int <> v_cur_version then
      raise exception '版本衝突：目前版本 %，送出的版本 %', v_cur_version, payload ->> 'version'
        using errcode = 'PT409';
    end if;
    perform private.update_from_jsonb('venues', v_id, v_data);
  end if;

  select pg_catalog.jsonb_build_object(
           'id', v.id, 'short_id', v.short_id, 'version', v.version,
           'district_code', v.district_code, 'district_source', v.district_source,
           'needs_review', v.needs_review, 'status', v.status, 'created', v_created)
    into v_result
    from public.venues v
   where v.id = v_id;
  return v_result;
end
$$;
comment on function public.admin_upsert_venue(jsonb) is '新增/修改場地（admin；寫入 audit_log）';

-- ---------------------------------------------------------------------
-- admin_set_venue_location(p_venue_id, p_lng, p_lat, p_method)
--   回傳 {"id","version","district_code","district_source","needs_review","lng","lat"}
--   district_source = manual 的場地不會被改區（要重新自動判定請用 admin_upsert_venue 設 district_source=auto）
-- ---------------------------------------------------------------------
create or replace function public.admin_set_venue_location(
  p_venue_id uuid,
  p_lng double precision,
  p_lat double precision,
  p_method public.location_method default 'pin'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;
  if not private.point_in_taiwan(p_lng, p_lat, 1000) then
    raise exception '座標不在臺灣範圍內（需在任一縣市界 1 公里內）：(%, %)', p_lng, p_lat using errcode = '22023';
  end if;

  update public.venues
     set location = extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
         location_method = coalesce(p_method, 'pin')
   where id = p_venue_id;
  if not found then
    raise exception '找不到場地 %', p_venue_id using errcode = 'PT404';
  end if;

  select pg_catalog.jsonb_build_object(
           'id', v.id, 'version', v.version, 'district_code', v.district_code,
           'district_source', v.district_source, 'needs_review', v.needs_review,
           'lng', extensions.st_x(v.location::extensions.geometry),
           'lat', extensions.st_y(v.location::extensions.geometry))
    into v_result
    from public.venues v
   where v.id = p_venue_id;
  return v_result;
end
$$;
comment on function public.admin_set_venue_location(uuid, double precision, double precision, public.location_method) is
  '設定場地座標（admin）；行政區由 trigger 自動判定';

-- ---------------------------------------------------------------------
-- admin_apply_import_batch(p_batch_id, p_max_rows)
--   每次最多處理 p_max_rows（1..200）列尚未處理（applied_at is null 且 error is null）的列；
--   單列錯誤寫入 import_rows.error 並跳過；回傳
--     {"processed","applied","errors","remaining","batch_status"}
--   raw 可用鍵（以 _ 開頭的鍵會被忽略）：
--     venues          : name, aliases（陣列或以 , 、 ; 分隔的字串）, venue_kind, legal_basis, parent_venue_id, address,
--                       description, manager_org, contact_phone, website_url, social_url, status,
--                       verification_level, verified_at, location_accuracy_m, district_code, lng, lat
--                       （座標優先用 raw_x/raw_y + source_crs，其次 raw.lng/raw.lat〔WGS84〕）
--     venue_sessions  : venue_id 或 venue_short_id, session_type, recurrence, opens_at, closes_at,
--                       closes_next_day, valid_during, note, verification_level, verified_at
--     stall_fee_plans : venue_id 或 venue_short_id, plan_label, location_tier, goods_scope, stall_width_m,
--                       stall_depth_m, size_note, valid_during, observed_at, verified_at,
--                       verification_level, note, components（陣列）
--   action：null/insert = 新增（venues 會做重複偵測：150 m 內同名 → 記錄 match_venue_id 並跳過）；
--           update = 更新 match_venue_id 指定的場地（僅 venues）；skip = 不處理、標記已處理。
-- ---------------------------------------------------------------------
create or replace function public.admin_apply_import_batch(p_batch_id uuid, p_max_rows int default 200)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b private.import_batches%rowtype;
  r private.import_rows%rowtype;
  v_max int := least(greatest(coalesce(p_max_rows, 200), 1), 200);
  v_allowed text[];
  v_bad text[];
  v_raw jsonb;
  v_data jsonb;
  v_pt extensions.geometry;
  v_venue_id uuid;
  v_dup record;
  v_new_id uuid;
  v_action public.import_action;
  v_processed int := 0;
  v_applied int := 0;
  v_errors int := 0;
  v_remaining int;
  v_total int;
  v_applied_total int;
  v_error_total int;
  v_status public.import_status;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;

  select * into b from private.import_batches where id = p_batch_id for update;
  if not found then
    raise exception '找不到匯入批次 %', p_batch_id using errcode = 'PT404';
  end if;
  if b.status in ('applied', 'failed') then
    raise exception '批次狀態為 %，不能再套用', b.status using errcode = 'PT409';
  end if;

  v_allowed := case b.entity_type
    when 'venues' then array[
      'name', 'aliases', 'venue_kind', 'legal_basis', 'parent_venue_id', 'address', 'description', 'manager_org',
      'contact_phone', 'website_url', 'social_url', 'status', 'verification_level', 'verified_at',
      'location_accuracy_m', 'district_code', 'lng', 'lat']
    when 'venue_sessions' then array[
      'venue_id', 'venue_short_id', 'session_type', 'recurrence', 'opens_at', 'closes_at',
      'closes_next_day', 'valid_during', 'note', 'verification_level', 'verified_at']
    when 'stall_fee_plans' then array[
      'venue_id', 'venue_short_id', 'plan_label', 'location_tier', 'goods_scope', 'stall_width_m',
      'stall_depth_m', 'size_note', 'valid_during', 'observed_at', 'verified_at', 'verification_level',
      'note', 'components']
  end;

  update private.import_batches set status = 'applying' where id = p_batch_id;

  for r in
    select * from private.import_rows
    where batch_id = p_batch_id and applied_at is null and error is null
    order by row_no
    limit v_max
    for update
  loop
    v_processed := v_processed + 1;
    begin
      v_action := coalesce(r.action, 'insert');
      if v_action = 'skip' then
        update private.import_rows set applied_at = pg_catalog.now() where id = r.id;
        continue;
      end if;

      -- 去掉 _ 開頭的備註鍵，檢查欄位
      select coalesce(pg_catalog.jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_raw
      from pg_catalog.jsonb_each(r.raw) as e
      where e.key not like '\_%';
      select pg_catalog.array_agg(k order by k) into v_bad
      from pg_catalog.jsonb_object_keys(v_raw) as k
      where k <> all (v_allowed);
      if v_bad is not null then
        raise exception '不支援的欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = '22023';
      end if;

      if b.entity_type = 'venues' then
        -- 座標轉換（伺服器端 ST_Transform → 4326）
        v_pt := null;
        if r.raw_x is not null and r.raw_y is not null then
          v_pt := extensions.st_transform(
                    extensions.st_setsrid(extensions.st_makepoint(r.raw_x::double precision, r.raw_y::double precision), r.source_crs),
                    4326);
        elsif v_raw ? 'lng' and v_raw ? 'lat' then
          v_pt := extensions.st_setsrid(
                    extensions.st_makepoint((v_raw ->> 'lng')::double precision, (v_raw ->> 'lat')::double precision), 4326);
        end if;

        if v_pt is not null and not private.point_in_taiwan(extensions.st_x(v_pt), extensions.st_y(v_pt), 1000) then
          raise exception '座標不在臺灣範圍內（需在任一縣市界 1 公里內），請確認座標系統 source_crs'
            using errcode = '22023';
        end if;

        v_data := v_raw - array['lng', 'lat'];
        if pg_catalog.jsonb_typeof(v_data -> 'aliases') = 'string' then
          v_data := v_data || pg_catalog.jsonb_build_object('aliases',
            pg_catalog.to_jsonb(array(
              select pg_catalog.btrim(a)
              from pg_catalog.regexp_split_to_table(v_data ->> 'aliases', '[,、;；，]') as a
              where pg_catalog.btrim(a) <> '')));
        end if;
        if v_pt is not null then
          v_data := v_data || pg_catalog.jsonb_build_object(
            'location', extensions.st_asewkt(v_pt), 'location_method', 'import');
        end if;
        if v_data ? 'district_code' then
          v_data := v_data || '{"district_source":"manual"}'::jsonb;
        end if;

        if v_action = 'insert' then
          if coalesce(pg_catalog.btrim(v_data ->> 'name'), '') = '' then
            raise exception '缺少場地名稱 name' using errcode = '22023';
          end if;
          if v_pt is null then
            raise exception '缺少座標（raw_x/raw_y 或 lng/lat）' using errcode = '22023';
          end if;
          -- 重複偵測：150 m 內同名（normalize 後）→ 視為 update 候選，不自動新增
          select v.id, v.short_id into v_dup
          from public.venues v
          where v.deleted_at is null
            and public.normalize_zh(v.name) = public.normalize_zh(v_data ->> 'name')
            and extensions.st_dwithin(v.location, v_pt::extensions.geography, 150)
          order by v.location operator(extensions.<->) v_pt::extensions.geography
          limit 1;
          if found then
            update private.import_rows
               set match_venue_id = v_dup.id,
                   error = pg_catalog.format(
                     '疑似重複：150 公尺內已有同名場地（%s），未自動新增；確認後請用 admin_resolve_import_row 改為 update 或 skip',
                     v_dup.short_id)
             where id = r.id;
            v_errors := v_errors + 1;
            continue;
          end if;
          v_data := v_data || pg_catalog.jsonb_build_object('source_id', b.source_id);
          v_new_id := private.insert_from_jsonb('venues', pg_catalog.jsonb_strip_nulls(v_data));
          update private.import_rows set applied_at = pg_catalog.now(), match_venue_id = v_new_id where id = r.id;
        else
          if r.match_venue_id is null then
            raise exception 'action = update 需要 match_venue_id' using errcode = '22023';
          end if;
          if not private.update_from_jsonb('venues', r.match_venue_id, v_data) then
            raise exception '找不到要更新的場地 %', r.match_venue_id using errcode = 'PT404';
          end if;
          update private.import_rows set applied_at = pg_catalog.now() where id = r.id;
        end if;

      else
        -- venue_sessions / stall_fee_plans：只支援新增
        if v_action <> 'insert' then
          raise exception '% 匯入只支援新增（action = insert）', b.entity_type using errcode = '22023';
        end if;
        v_venue_id := null;
        if v_raw ? 'venue_id' then
          select v.id into v_venue_id from public.venues v where v.id = (v_raw ->> 'venue_id')::uuid;
        elsif v_raw ? 'venue_short_id' then
          select v.id into v_venue_id from public.venues v where v.short_id = v_raw ->> 'venue_short_id';
        end if;
        if v_venue_id is null then
          raise exception '找不到對應場地（venue_id / venue_short_id）' using errcode = '22023';
        end if;

        v_data := (v_raw - array['venue_short_id', 'components'])
          || pg_catalog.jsonb_build_object('venue_id', v_venue_id, 'source_id', b.source_id);

        if b.entity_type = 'venue_sessions' then
          if pg_catalog.jsonb_typeof(v_data -> 'recurrence') = 'string' then
            v_data := v_data || pg_catalog.jsonb_build_object('recurrence', (v_data ->> 'recurrence')::jsonb);
          end if;
          if not coalesce(public.is_valid_recurrence(v_data -> 'recurrence'), false) then
            raise exception 'recurrence 格式不正確' using errcode = '22023';
          end if;
          v_new_id := private.insert_from_jsonb('venue_sessions', pg_catalog.jsonb_strip_nulls(v_data));
        else
          if b.source_id is null then
            raise exception '攤位費匯入批次必須指定 source_id' using errcode = '22023';
          end if;
          v_new_id := private.insert_from_jsonb('stall_fee_plans', pg_catalog.jsonb_strip_nulls(v_data));
          if v_raw ? 'components' then
            perform private.replace_fee_components(v_new_id, v_raw -> 'components');
          end if;
        end if;
        update private.import_rows set applied_at = pg_catalog.now(), match_venue_id = v_venue_id where id = r.id;
      end if;

      v_applied := v_applied + 1;
    exception when others then
      update private.import_rows set error = pg_catalog.left(sqlerrm, 500) where id = r.id;
      v_errors := v_errors + 1;
    end;
  end loop;

  select
    pg_catalog.count(*),
    pg_catalog.count(*) filter (where applied_at is not null and error is null and action is distinct from 'skip'),
    pg_catalog.count(*) filter (where error is not null),
    pg_catalog.count(*) filter (where applied_at is null and error is null)
  into v_total, v_applied_total, v_error_total, v_remaining
  from private.import_rows
  where batch_id = p_batch_id;

  v_status := case
    when v_remaining > 0 then 'applying'
    when v_applied_total = 0 and v_error_total > 0 then 'failed'
    else 'applied'
  end;

  update private.import_batches
     set status = v_status,
         total_rows = v_total,
         applied_rows = v_applied_total,
         error_rows = v_error_total
   where id = p_batch_id;

  return pg_catalog.jsonb_build_object(
    'processed', v_processed, 'applied', v_applied, 'errors', v_errors,
    'remaining', v_remaining, 'batch_status', v_status);
end
$$;
comment on function public.admin_apply_import_batch(uuid, int) is
  '套用匯入批次（admin）：每次 ≤ 200 列、座標伺服器端轉 4326、錯誤列記錄後跳過';

-- ---------------------------------------------------------------------
-- delete_my_account()：App Store 5.1.1(v) 帳號刪除
--   - 刪除：profile、收藏、角色、auth.users 帳號、自己「未公開」（pending / rejected）的照片列
--   - 匿名化保留（維持資料完整）：投稿 submitter_id、檢舉 reporter_id、已公開照片的 uploader_id → null
--   - 清除工作人員歸屬：投稿 reviewer_id、檢舉 handled_by、事實表/來源的 created_by、
--     private.import_batches.uploaded_by、private.user_roles.granted_by → null
--     （created_by 不觸發版本號 +1，見 private.tg_bump_version）
--   - 稽核紀錄假名化：private.audit_log 的 actor_id 與 diff 內出現的此 uuid
--     （uploader_id、submitter_id、storage_path 內的資料夾名稱…）一律換成 private.deleted_user_id()
--   回傳 {"deleted":true,"anonymized_submissions":n,"anonymized_reports":n,"anonymized_photos":n,
--         "deleted_photos":n,"pseudonymized_audit_rows":n}
--   ⚠ Storage 實體檔（photos-pending/<uid>/…）不能用 SQL 刪（Supabase 禁止直接刪 storage.objects，且不會刪實體檔）：
--     P1b 的 Edge Function `delete-account` 先經 Storage API 刪除該資料夾的檔案，再呼叫本函式（ADR-0004）。
-- ---------------------------------------------------------------------
create or replace function public.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_pseudo constant uuid := private.deleted_user_id();
  v_sub int;
  v_rep int;
  v_pho int;
  v_pho_deleted int;
  v_audit int;
begin
  if v_uid is null then
    raise exception '需要登入' using errcode = '42501';
  end if;

  -- 使用者內容：匿名化保留
  update public.submissions set submitter_id = null where submitter_id = v_uid;
  get diagnostics v_sub = row_count;
  update public.content_reports set reporter_id = null where reporter_id = v_uid;
  get diagnostics v_rep = row_count;

  -- 照片：未公開的直接刪（路徑含 uid、沒有保留價值）；已公開的只去掉上傳者
  delete from public.photos where uploader_id = v_uid and moderation_status <> 'approved';
  get diagnostics v_pho_deleted = row_count;
  update public.photos set uploader_id = null where uploader_id = v_uid;
  get diagnostics v_pho = row_count;

  -- 工作人員歸屬
  update public.submissions set reviewer_id = null where reviewer_id = v_uid;
  update public.content_reports set handled_by = null where handled_by = v_uid;
  update public.data_sources set created_by = null where created_by = v_uid;
  update public.venues set created_by = null where created_by = v_uid;
  update public.venue_sessions set created_by = null where created_by = v_uid;
  update public.venue_closures set created_by = null where created_by = v_uid;
  update public.stall_fee_plans set created_by = null where created_by = v_uid;
  update public.recruitments set created_by = null where created_by = v_uid;
  update private.import_batches set uploaded_by = null where uploaded_by = v_uid;
  update private.user_roles set granted_by = null where granted_by = v_uid;

  delete from public.favorites where user_id = v_uid;
  delete from private.user_roles where user_id = v_uid;
  delete from public.profiles where id = v_uid;
  delete from auth.users where id = v_uid;

  -- 稽核紀錄假名化（放最後：上面各敘述的稽核列此時都已寫入）
  update private.audit_log
     set actor_id = case when actor_id = v_uid then v_pseudo else actor_id end,
         diff = case
                  when diff::text like '%' || v_uid::text || '%'
                  then pg_catalog.replace(diff::text, v_uid::text, v_pseudo::text)::jsonb
                  else diff
                end
   where actor_id = v_uid
      or diff::text like '%' || v_uid::text || '%';
  get diagnostics v_audit = row_count;

  return pg_catalog.jsonb_build_object(
    'deleted', true, 'anonymized_submissions', v_sub,
    'anonymized_reports', v_rep, 'anonymized_photos', v_pho,
    'deleted_photos', v_pho_deleted, 'pseudonymized_audit_rows', v_audit);
end
$$;
comment on function public.delete_my_account() is
  '刪除自己的帳號（個資刪除、投稿/檢舉/已公開照片匿名化、未公開照片刪除、工作人員歸屬清除、稽核假名化）';

-- =====================================================================
-- 匯入 staging RPC（private.import_* 不經 API 暴露）
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_create_import_batch(p_entity_type, p_source_id, p_file_name) → 批次 id（uuid）
--   p_entity_type：venues / venue_sessions / stall_fee_plans（攤位費批次必須有 p_source_id）
-- ---------------------------------------------------------------------
create or replace function public.admin_create_import_batch(
  p_entity_type text,
  p_source_id uuid default null,
  p_file_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;
  if p_entity_type is null or p_entity_type not in ('venues', 'venue_sessions', 'stall_fee_plans') then
    raise exception 'p_entity_type 必須是 venues / venue_sessions / stall_fee_plans' using errcode = '22023';
  end if;
  if p_entity_type = 'stall_fee_plans' and p_source_id is null then
    raise exception '攤位費匯入批次必須指定 p_source_id' using errcode = '22023';
  end if;
  if p_source_id is not null and not exists (select 1 from public.data_sources ds where ds.id = p_source_id) then
    raise exception '找不到資料來源 %', p_source_id using errcode = 'PT404';
  end if;

  insert into private.import_batches (uploaded_by, entity_type, file_name, source_id)
  values (auth.uid(), p_entity_type, pg_catalog.left(p_file_name, 200), p_source_id)
  returning id into v_id;
  return v_id;
end
$$;
comment on function public.admin_create_import_batch(text, uuid, text) is '建立匯入批次（admin）；回傳批次 id';

-- ---------------------------------------------------------------------
-- admin_import_rows(p_batch_id, p_rows) → 寫入列數（integer）
--   p_rows：JSON 陣列，一次 1..200 個元素（超過直接報錯 22023），每個元素：
--     {"raw": {…欄位…}                必填，已對應成英文欄位名的物件（鍵見 admin_apply_import_batch）
--      "row_no": 12,                  選填，正整數；未給則接在批次目前最大列號之後
--      "source_crs": 3826,            選填，預設 4326（3824/3826/3825/3828/3827）
--      "raw_x": 217000.1, "raw_y": 2669000.2,   選填，搭配 source_crs 的座標
--      "action": "insert|update|skip", 選填
--      "match_venue_id": "uuid"}      選填（action = update 時指定要更新的場地）
--   不允許其他鍵；row_no 重複 → 23505。已完成（applied/failed）的批次不能再加列（PT409）。
-- ---------------------------------------------------------------------
create or replace function public.admin_import_rows(p_batch_id uuid, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  b private.import_batches%rowtype;
  v_n int;
  v_base int;
  v_bad text;
  v_count int;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows 必須是 JSON 陣列' using errcode = '22023';
  end if;
  v_n := pg_catalog.jsonb_array_length(p_rows);
  if v_n = 0 then
    raise exception 'p_rows 不可為空陣列' using errcode = '22023';
  end if;
  if v_n > 200 then
    raise exception '一次最多寫入 200 列（收到 % 列），請分批呼叫', v_n using errcode = '22023';
  end if;

  select * into b from private.import_batches where id = p_batch_id for update;
  if not found then
    raise exception '找不到匯入批次 %', p_batch_id using errcode = 'PT404';
  end if;
  if b.status in ('applied', 'failed') then
    raise exception '批次狀態為 %，不能再加入資料列', b.status using errcode = 'PT409';
  end if;

  -- 每個元素的鍵與型別
  select pg_catalog.string_agg(pg_catalog.format('#%s %s', e.ord, e.problem), '；' order by e.ord) into v_bad
  from (
    select x.ord,
           case
             when pg_catalog.jsonb_typeof(x.elem) <> 'object' then '不是物件'
             when pg_catalog.jsonb_typeof(x.elem -> 'raw') is distinct from 'object' then '缺少 raw 物件'
             when exists (
               select 1 from pg_catalog.jsonb_object_keys(x.elem) as k
               where k not in ('raw', 'row_no', 'source_crs', 'raw_x', 'raw_y', 'action', 'match_venue_id')
             ) then '含不允許的鍵'
           end as problem
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as x(elem, ord)
  ) as e
  where e.problem is not null;
  if v_bad is not null then
    raise exception 'p_rows 格式錯誤：%', v_bad using errcode = '22023';
  end if;

  select coalesce(pg_catalog.max(ir.row_no), 0) into v_base
  from private.import_rows ir where ir.batch_id = p_batch_id;

  begin
    insert into private.import_rows (batch_id, row_no, raw, source_crs, raw_x, raw_y, action, match_venue_id)
    select
      p_batch_id,
      coalesce((x.elem ->> 'row_no')::int, v_base + x.ord::int),
      x.elem -> 'raw',
      coalesce((x.elem ->> 'source_crs')::int, 4326),
      (x.elem ->> 'raw_x')::numeric,
      (x.elem ->> 'raw_y')::numeric,
      (x.elem ->> 'action')::public.import_action,
      (x.elem ->> 'match_venue_id')::uuid
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as x(elem, ord);
  exception
    when unique_violation then
      raise exception '列號重複（row_no 已存在於此批次）：%', sqlerrm using errcode = '23505';
    when foreign_key_violation then
      raise exception 'match_venue_id 指定的場地不存在：%', sqlerrm using errcode = '23503';
    when check_violation then
      raise exception '資料列不符規則（row_no ≥ 1、source_crs 允許 4326/3824/3826/3825/3828/3827）：%', sqlerrm
        using errcode = '23514';
    when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then
      raise exception '資料列欄位型別錯誤：%', sqlerrm using errcode = '22023';
  end;
  get diagnostics v_count = row_count;

  update private.import_batches
     set total_rows = (select pg_catalog.count(*) from private.import_rows ir where ir.batch_id = p_batch_id)
   where id = p_batch_id;
  return v_count;
end
$$;
comment on function public.admin_import_rows(uuid, jsonb) is
  '把 ≤ 200 列寫入匯入 staging（admin）；超過 200 列直接報錯；回傳寫入列數';

-- ---------------------------------------------------------------------
-- admin_get_import_batch(p_batch_id, p_error_limit) → jsonb
--   {"id","entity_type","file_name","source_id","status","total_rows","applied_rows","error_rows",
--    "pending_rows","created_at","updated_at",
--    "errors":[{"row_no","action","match_venue_id","error"}…]}（errors 最多 p_error_limit（≤ 500）筆，依列號）
-- ---------------------------------------------------------------------
create or replace function public.admin_get_import_batch(p_batch_id uuid, p_error_limit integer default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;
  select pg_catalog.jsonb_build_object(
           'id', b.id, 'entity_type', b.entity_type, 'file_name', b.file_name, 'source_id', b.source_id,
           'status', b.status, 'total_rows', b.total_rows, 'applied_rows', b.applied_rows,
           'error_rows', b.error_rows,
           'pending_rows', (select pg_catalog.count(*) from private.import_rows ir
                             where ir.batch_id = b.id and ir.applied_at is null and ir.error is null),
           'created_at', b.created_at, 'updated_at', b.updated_at,
           'errors', coalesce((
             select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                      'row_no', e.row_no, 'action', e.action, 'match_venue_id', e.match_venue_id, 'error', e.error)
                    order by e.row_no)
             from (
               select ir.row_no, ir.action, ir.match_venue_id, ir.error
               from private.import_rows ir
               where ir.batch_id = b.id and ir.error is not null
               order by ir.row_no
               limit least(greatest(coalesce(p_error_limit, 200), 0), 500)
             ) as e), '[]'::jsonb))
    into v_result
    from private.import_batches b
   where b.id = p_batch_id;
  if v_result is null then
    raise exception '找不到匯入批次 %', p_batch_id using errcode = 'PT404';
  end if;
  return v_result;
end
$$;
comment on function public.admin_get_import_batch(uuid, integer) is '匯入批次統計與錯誤列（admin）';

-- ---------------------------------------------------------------------
-- admin_resolve_import_row(p_batch_id, p_row_no, p_action, p_match_venue_id) → jsonb
--   處理錯誤列（例如疑似重複）：設定 action / match_venue_id 並清除 error，之後再呼叫
--   admin_apply_import_batch 套用。update 需要 p_match_venue_id（僅 venues 批次）。
--   已處理（applied_at 有值）的列不能改（PT409）。批次若已是 applied/failed 會改回 applying。
--   回傳 {"batch_id","row_no","action","match_venue_id","batch_status"}
-- ---------------------------------------------------------------------
create or replace function public.admin_resolve_import_row(
  p_batch_id uuid,
  p_row_no integer,
  p_action public.import_action,
  p_match_venue_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b private.import_batches%rowtype;
  r private.import_rows%rowtype;
  v_status public.import_status;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;
  if p_action is null then
    raise exception 'p_action 不可為空' using errcode = '22023';
  end if;

  select * into b from private.import_batches where id = p_batch_id for update;
  if not found then
    raise exception '找不到匯入批次 %', p_batch_id using errcode = 'PT404';
  end if;
  select * into r from private.import_rows where batch_id = p_batch_id and row_no = p_row_no for update;
  if not found then
    raise exception '找不到第 % 列', p_row_no using errcode = 'PT404';
  end if;
  if r.applied_at is not null then
    raise exception '第 % 列已處理，不能再修改', p_row_no using errcode = 'PT409';
  end if;
  if p_action = 'update' then
    if b.entity_type <> 'venues' then
      raise exception '只有 venues 批次支援 update' using errcode = '22023';
    end if;
    if coalesce(p_match_venue_id, r.match_venue_id) is null then
      raise exception 'action = update 需要 p_match_venue_id' using errcode = '22023';
    end if;
    if not exists (select 1 from public.venues v where v.id = coalesce(p_match_venue_id, r.match_venue_id)) then
      raise exception '找不到場地 %', coalesce(p_match_venue_id, r.match_venue_id) using errcode = 'PT404';
    end if;
  end if;

  update private.import_rows
     set action = p_action,
         match_venue_id = coalesce(p_match_venue_id, r.match_venue_id),
         error = null
   where id = r.id;

  v_status := case when b.status in ('applied', 'failed') then 'applying'::public.import_status else b.status end;
  update private.import_batches
     set status = v_status,
         error_rows = (select pg_catalog.count(*) from private.import_rows ir
                        where ir.batch_id = p_batch_id and ir.error is not null)
   where id = p_batch_id;

  return pg_catalog.jsonb_build_object(
    'batch_id', p_batch_id, 'row_no', p_row_no, 'action', p_action,
    'match_venue_id', coalesce(p_match_venue_id, r.match_venue_id), 'batch_status', v_status);
end
$$;
comment on function public.admin_resolve_import_row(uuid, integer, public.import_action, uuid) is
  '處理匯入錯誤列（admin）：設定 action / match_venue_id 並清除 error';

-- ---------------------------------------------------------------------
-- admin_audit_log(...)：讀取稽核紀錄（admin）；依 id 由新到舊，p_limit 上限 200，
--   以 p_before_id 往前翻頁。
-- ---------------------------------------------------------------------
create or replace function public.admin_audit_log(
  p_table_name text default null,
  p_row_id uuid default null,
  p_submission_id uuid default null,
  p_limit integer default 50,
  p_before_id bigint default null
)
returns table (
  id bigint,
  table_name text,
  row_id uuid,
  action text,
  diff jsonb,
  actor_id uuid,
  submission_id uuid,
  at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;
  return query
  select a.id, a.table_name, a.row_id, a.action, a.diff, a.actor_id, a.submission_id, a.at
  from private.audit_log a
  where (p_table_name is null or a.table_name = p_table_name)
    and (p_row_id is null or a.row_id = p_row_id)
    and (p_submission_id is null or a.submission_id = p_submission_id)
    and (p_before_id is null or a.id < p_before_id)
  order by a.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
end
$$;
comment on function public.admin_audit_log(text, uuid, uuid, integer, bigint) is
  '讀取稽核紀錄（admin）：可依表名、資料 id、投稿 id 篩選；id 由新到舊、上限 200';
