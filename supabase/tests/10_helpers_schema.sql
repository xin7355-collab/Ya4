-- =====================================================================
-- 測試 10：測試輔助函式（vltest schema，僅存在於測試資料庫）＋ schema 結構檢查
--   之後的測試檔（20_*.sql …）都會用到 vltest.*，因此本檔必須最先執行且會 commit 輔助函式。
--   切換身分：
--     select vltest.set_claims('<uuid>');          set local role authenticated;   -- 一般登入（aal1）
--     select vltest.set_claims('<uuid>', 'aal2');  set local role authenticated;   -- 已完成 MFA（admin / moderator 必須）
--     select set_config('request.jwt.claims', '', true);  set local role anon;
--     reset role;  -- 回到 postgres
--   （stub 的 public.test_set_claims 不帶 aal，等同 aal1；工作人員測試一律用 vltest.set_claims(..., 'aal2')）
-- =====================================================================

set client_min_messages = warning;
drop schema if exists vltest cascade;
reset client_min_messages;
create schema vltest;
grant usage on schema vltest to anon, authenticated;

-- 測試使用者（固定 uuid）
create function vltest.admin_id() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000001'::uuid $$;
create function vltest.mod_id() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000002'::uuid $$;
create function vltest.user1_id() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000003'::uuid $$;
create function vltest.user2_id() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000004'::uuid $$;

-- 建立測試使用者與角色（以 postgres 身分在交易內呼叫）
create function vltest.create_users() returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data) values
    (vltest.admin_id(), 'admin@test.invalid', '{"display_name":"測試管理員"}'),
    (vltest.mod_id(),   'mod@test.invalid',   '{"display_name":"測試審核員"}'),
    (vltest.user1_id(), 'user1@test.invalid', '{"display_name":"攤販甲"}'),
    (vltest.user2_id(), 'user2@test.invalid', '{}')
  on conflict (id) do nothing;
  insert into private.user_roles (user_id, role) values
    (vltest.admin_id(), 'admin'),
    (vltest.mod_id(), 'moderator')
  on conflict do nothing;
$$;

-- 設定目前使用者的 JWT claims（交易內有效）；p_aal = 'aal2' 代表已完成 MFA
create function vltest.set_claims(p_sub uuid, p_aal text default 'aal1', p_role text default 'authenticated')
returns void language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', p_sub, 'role', p_role, 'aal', p_aal)::text, true)
$$;

-- 執行 SQL 並預期失敗（可指定 SQLSTATE；null = 任何錯誤）
create function vltest.expect_error(p_sql text, p_sqlstate text default null, p_label text default null)
returns void
language plpgsql
as $$
declare
  v_state text;
  v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if p_sqlstate is not null and v_state <> p_sqlstate then
      raise exception 'TEST FAIL [%]: 預期錯誤 %，實際 % (%)：%', coalesce(p_label, ''), p_sqlstate, v_state, v_msg, p_sql;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了：%', coalesce(p_label, ''), p_sql;
end
$$;

-- 目前連線是否持有某個 advisory lock（pg_advisory_xact_lock(hashtextextended(p_key, 0))）
--   bigint 鍵在 pg_locks 拆成 classid = 高 32 位元、objid = 低 32 位元、objsubid = 1
create function vltest.holds_advisory_lock(p_key text)
returns boolean
language sql
as $$
  select exists (
    select 1
    from pg_locks l
    where l.locktype = 'advisory'
      and l.pid = pg_backend_pid()
      and l.granted
      and l.objsubid = 1
      and l.classid::bigint = ((hashtextextended(p_key, 0) >> 32) & 4294967295)
      and l.objid::bigint = (hashtextextended(p_key, 0) & 4294967295)
  )
$$;

grant execute on all functions in schema vltest to anon, authenticated;

-- =====================================================================
-- schema 結構檢查
-- =====================================================================
begin;

do $$
declare
  v_missing text;
begin
  -- 行政區筆數
  assert (select count(*) from public.counties) = 22, '縣市應為 22';
  assert (select count(*) from public.districts) = 368, '鄉鎮市區應為 368';
  assert (select count(*) from public.districts where county_code = '66000') = 29, '臺中市應為 29 區';
  assert (select district_count from public.counties where code = '66000') = 29, 'counties.district_count 臺中市應為 29';
  assert (select count(*) from public.districts d where d.county_code <> substr(d.code, 1, 5)) = 0, '區碼前 5 碼應等於縣市碼';

  -- 離島分組：澎湖 6 + 金門 6 + 連江 4 + 琉球/綠島/蘭嶼 3 = 19
  assert (select count(*) from public.districts where is_outlying) = 19, '離島鄉鎮應為 19';
  assert (select bool_and(is_outlying) from public.districts where code in ('10013220', '10014110', '10014160')),
    '琉球鄉、綠島鄉、蘭嶼鄉應為離島';
  assert not (select is_outlying from public.districts where code = '66000020'), '臺中市東區不是離島';

  -- 每張 public 表都必須開 RLS
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  assert v_missing is null, 'public schema 有未開 RLS 的表：' || coalesce(v_missing, '');

  -- 每張 public 表至少一條政策
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
    and not exists (select 1 from pg_policy p where p.polrelid = c.oid);
  assert v_missing is null, '沒有任何 RLS 政策的表：' || coalesce(v_missing, '');

  -- 擴充套件安裝在 extensions schema
  assert (select count(*) from pg_extension e join pg_namespace n on n.oid = e.extnamespace
          where e.extname in ('postgis', 'pg_trgm', 'btree_gist') and n.nspname = 'extensions') = 3,
    'postgis / pg_trgm / btree_gist 應安裝於 extensions schema';

  -- 視圖必須 security_invoker
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'v'
    and not coalesce(c.reloptions @> array['security_invoker=true'], false);
  assert v_missing is null, '視圖未設定 security_invoker：' || coalesce(v_missing, '');
  assert (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'v'
            and c.relname in ('v_venue_cards', 'v_district_venue_counts', 'v_stall_fee_plan_summary',
                              'v_county_venue_counts', 'v_district_venue_totals', 'v_recruitment_notices')) = 6,
    '六個視圖都應存在';

  -- SECURITY DEFINER 函式必須 set search_path = ''
  select string_agg(p.oid::regprocedure::text, ', ') into v_missing
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef
    and not coalesce(p.proconfig @> array['search_path=""'], false);
  assert v_missing is null, 'SECURITY DEFINER 函式未設定 search_path=''''：' || coalesce(v_missing, '');

  -- 所有 public / private 函式都必須固定 search_path（Supabase Security Advisor lint 0011）
  select string_agg(p.oid::regprocedure::text, ', ') into v_missing
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and p.proname <> 'test_set_claims'  -- 測試 stub，不屬於 migration
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  assert v_missing is null, '函式未固定 search_path：' || coalesce(v_missing, '');

  -- 必要的 RPC 簽章
  assert to_regprocedure('public.healthcheck()') is not null, 'healthcheck';
  assert to_regprocedure('public.my_roles()') is not null, 'my_roles';
  assert to_regprocedure('public.find_venues(double precision,double precision,numeric,smallint,text[],integer,text[],boolean,text,text,boolean,integer,integer,boolean)') is not null, 'find_venues';
  assert to_regprocedure('public.admin_create_import_batch(text,uuid,text)') is not null, 'admin_create_import_batch';
  assert to_regprocedure('public.admin_import_rows(uuid,jsonb)') is not null, 'admin_import_rows';
  assert to_regprocedure('public.admin_get_import_batch(uuid,integer)') is not null, 'admin_get_import_batch';
  assert to_regprocedure('public.admin_resolve_import_row(uuid,integer,import_action,uuid)') is not null, 'admin_resolve_import_row';
  assert to_regprocedure('public.admin_audit_log(text,uuid,uuid,integer,bigint)') is not null, 'admin_audit_log';
  assert to_regprocedure('public.normalize_zh(text)') is not null, 'normalize_zh';
  assert to_regprocedure('public.gen_short_id()') is not null, 'gen_short_id';
  assert to_regprocedure('public.is_valid_recurrence(jsonb)') is not null, 'is_valid_recurrence';
  assert to_regprocedure('public.is_admin()') is not null, 'is_admin';
  assert to_regprocedure('public.has_role(text)') is not null, 'has_role';
  assert to_regprocedure('public.search_places(text,text,integer)') is not null, 'search_places';
  assert to_regprocedure('public.venues_in_bbox(double precision,double precision,double precision,double precision,text[],integer)') is not null, 'venues_in_bbox';
  assert to_regprocedure('public.venues_nearby(double precision,double precision,integer,integer)') is not null, 'venues_nearby';
  assert to_regprocedure('public.approve_submission(uuid,jsonb)') is not null, 'approve_submission';
  assert to_regprocedure('public.reject_submission(uuid,text)') is not null, 'reject_submission';
  assert to_regprocedure('public.admin_upsert_venue(jsonb)') is not null, 'admin_upsert_venue';
  assert to_regprocedure('public.admin_set_venue_location(uuid,double precision,double precision,location_method)') is not null, 'admin_set_venue_location';
  assert to_regprocedure('public.admin_apply_import_batch(uuid,integer)') is not null, 'admin_apply_import_batch';
  assert to_regprocedure('public.delete_my_account()') is not null, 'delete_my_account';

  -- 管理類 RPC：anon 不可執行；authenticated 可執行（函式內再檢查角色）
  assert not has_function_privilege('anon', 'public.approve_submission(uuid,jsonb)', 'execute'), 'anon 不可執行 approve_submission';
  assert not has_function_privilege('anon', 'public.reject_submission(uuid,text)', 'execute'), 'anon 不可執行 reject_submission';
  assert not has_function_privilege('anon', 'public.admin_upsert_venue(jsonb)', 'execute'), 'anon 不可執行 admin_upsert_venue';
  assert not has_function_privilege('anon', 'public.admin_set_venue_location(uuid,double precision,double precision,location_method)', 'execute'), 'anon 不可執行 admin_set_venue_location';
  assert not has_function_privilege('anon', 'public.admin_apply_import_batch(uuid,integer)', 'execute'), 'anon 不可執行 admin_apply_import_batch';
  assert not has_function_privilege('anon', 'public.delete_my_account()', 'execute'), 'anon 不可執行 delete_my_account';
  assert not has_function_privilege('anon', 'public.admin_create_import_batch(text,uuid,text)', 'execute'), 'anon admin_create_import_batch';
  assert not has_function_privilege('anon', 'public.admin_import_rows(uuid,jsonb)', 'execute'), 'anon admin_import_rows';
  assert not has_function_privilege('anon', 'public.admin_get_import_batch(uuid,integer)', 'execute'), 'anon admin_get_import_batch';
  assert not has_function_privilege('anon', 'public.admin_resolve_import_row(uuid,integer,import_action,uuid)', 'execute'), 'anon admin_resolve_import_row';
  assert not has_function_privilege('anon', 'public.admin_audit_log(text,uuid,uuid,integer,bigint)', 'execute'), 'anon admin_audit_log';
  assert not has_function_privilege('anon', 'public.my_roles()', 'execute'), 'anon my_roles';
  assert has_function_privilege('authenticated', 'public.approve_submission(uuid,jsonb)', 'execute'), 'authenticated 可呼叫 approve_submission';
  assert has_function_privilege('anon', 'public.search_places(text,text,integer)', 'execute'), 'anon 可執行 search_places';
  assert has_function_privilege('anon', 'public.find_venues(double precision,double precision,numeric,smallint,text[],integer,text[],boolean,text,text,boolean,integer,integer,boolean)', 'execute'), 'anon 可執行 find_venues';
  assert has_function_privilege('anon', 'public.healthcheck()', 'execute'), 'anon 可執行 healthcheck';

  -- 表權限：anon 只能讀（事實表為欄位層級授權，內部欄位不開放；細節見 tests/42_column_privacy.sql）
  assert not has_table_privilege('anon', 'public.venues', 'select'), 'anon 不應有 venues 整表 SELECT（欄位層級授權）';
  assert has_column_privilege('anon', 'public.venues', 'name', 'select'), 'anon 可讀 venues.name';
  assert not has_column_privilege('anon', 'public.venues', 'created_by', 'select'), 'anon 不可讀 venues.created_by';
  assert not has_table_privilege('anon', 'public.venues', 'insert'), 'anon 不可寫 venues';
  assert not has_table_privilege('anon', 'public.profiles', 'select')
     and not has_column_privilege('anon', 'public.profiles', 'display_name', 'select'), 'anon 完全不可讀 profiles';
  assert not has_table_privilege('anon', 'public.favorites', 'select'), 'anon 不可讀 favorites';
  assert not has_table_privilege('anon', 'public.submissions', 'insert'), 'anon 不可投稿';
  assert to_regclass('public.audit_log') is null and to_regclass('private.audit_log') is not null, 'audit_log 在 private';
  assert to_regclass('public.user_roles') is null and to_regclass('private.user_roles') is not null, 'user_roles 在 private';
  assert to_regclass('public.import_batches') is null and to_regclass('private.import_batches') is not null, 'import_batches 在 private';
  assert to_regclass('public.import_rows') is null and to_regclass('private.import_rows') is not null, 'import_rows 在 private';
  assert to_regclass('private.app_settings') is not null, 'private.app_settings';
  assert to_regclass('private.admin_area_boundaries') is not null, 'private.admin_area_boundaries';
  assert not has_table_privilege('anon', 'private.audit_log', 'select'), 'anon 不可讀 audit_log';
  assert not has_table_privilege('authenticated', 'private.user_roles', 'insert'), 'authenticated 不可直接寫 user_roles';
  assert not has_table_privilege('authenticated', 'private.audit_log', 'insert'), 'authenticated 不可寫 audit_log';
  assert has_column_privilege('anon', 'public.county_interest', 'client_hash', 'insert'), 'anon 可登記縣市意願';
  assert not has_column_privilege('anon', 'public.county_interest', 'created_at', 'insert'), 'anon 不可自訂 created_at';
  assert not has_table_privilege('anon', 'public.county_interest', 'select'), 'anon 不可讀縣市意願';
  assert not has_column_privilege('authenticated', 'public.submissions', 'status', 'insert'), '投稿者不可自訂 status';
  assert not has_column_privilege('authenticated', 'public.submissions', 'submitter_id', 'insert'), '投稿者不可自訂 submitter_id';
  assert not has_schema_privilege('anon', 'private', 'usage'), 'anon 不可使用 private schema';
  assert not has_schema_privilege('authenticated', 'private', 'usage'), 'authenticated 不可使用 private schema';

  -- 列舉值（契約）
  assert enum_range(null::public.venue_kind)::text =
    '{public_market,private_market,night_market,shopping_district,fair_ground,temple,tourist_spot,event_ground,other}', 'venue_kind';
  assert enum_range(null::public.session_type)::text =
    '{morning_market,evening_market,night_market,weekend_fair,temple_fair,daytime_market,other}', 'session_type';
  assert enum_range(null::public.venue_status)::text =
    '{draft,published,temporarily_closed,permanently_closed,merged}', 'venue_status';
  assert enum_range(null::public.verification_level)::text =
    '{official_confirmed,staff_verified,community_reported,unverified}', 'verification_level';
  assert enum_range(null::public.fee_unit)::text =
    '{per_operating_day,per_calendar_day,per_week,per_month,per_quarter,per_year,per_event,per_kwh,per_lamp,one_time}', 'fee_unit';
  assert enum_range(null::public.submission_status)::text =
    '{pending,approved,rejected,superseded,conflict,needs_info}', 'submission_status';
  assert enum_range(null::public.legal_basis)::text =
    '{public_market,vendor_zone,licensed_night_market,private_land,private_market,event_permit,unknown}', 'legal_basis';
  assert enum_range(null::public.person_consent)::text = '{none,verbal,written}', 'person_consent';

  -- Storage buckets（photos-public 仍為 public bucket；讀取政策另外要求對應公開照片列，見 tests/40_rls.sql）
  assert (select public from storage.buckets where id = 'photos-public'), 'photos-public 應為 public';
  assert not (select public from storage.buckets where id = 'photos-pending'), 'photos-pending 應為 private';
  assert (select file_size_limit from storage.buckets where id = 'photos-pending') = 2097152, 'photos-pending 上限 2MB';

  -- 參考資料
  assert (select count(*) from public.freshness_policies) = 4, 'freshness_policies 應為 4 筆';
  assert (select count(*) from public.goods_categories where parent_code is null) = 9, '商品大類應為 9';
  assert (select count(*) from public.goods_categories where parent_code = 'food') = 5, 'food 子類應為 5';
  assert (select count(*) from public.goods_categories where icon is null) = 0, '每個分類都要有 lucide 圖示';
  assert (select count(*) from public.submission_field_whitelist) > 30, '白名單應已載入';

  -- 示意資料
  assert (select count(*) from public.venues where is_demo and name like '【示意】%' and status = 'published') >= 8,
    '示意場地至少 8 個';
  assert (select count(*) from public.venues where not is_demo) = 0, '測試庫不應有非示意場地';
  assert (select count(*) from public.venues where district_code not like '66000%') = 0, '示意場地都在臺中市';
  assert (select title from public.data_sources where id = 'de000000-0000-4000-a000-000000000001')
    = '示意資料（非真實，請勿引用）', '示意資料來源標題';
end
$$;

rollback;
