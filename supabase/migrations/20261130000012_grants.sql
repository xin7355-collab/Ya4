-- =====================================================================
-- 攤販人生 P1 ‧ 012：明確授權（最小權限）
--   Supabase 預設會把 public schema 新物件的 ALL 權限給 anon/authenticated，
--   本檔先全部收回，再逐一授權；資料列層級仍由 RLS 決定。
--   private schema（角色、稽核、匯入 staging、行政區邊界、設定、內部函式）對 anon/authenticated
--   完全關閉：沒有 schema usage、沒有任何表/序列/函式權限。
--   ⚠ 之後新增的表/函式，必須在新的 migration 內比照本檔 revoke + grant。
-- =====================================================================

grant usage on schema public to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- private schema：全部收回（service_role 也不給；需要時以 SQL 或 SECURITY DEFINER RPC 存取）
-- ---------------------------------------------------------------------
revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all sequences in schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 表與視圖：先收回，再授權
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;

-- 公開參考資料與事實表：anon / authenticated 只能 SELECT（RLS 決定看得到哪些列）
grant select on
  public.counties,
  public.districts,
  public.data_sources,
  public.freshness_policies,
  public.goods_categories,
  public.submission_field_whitelist,
  public.venues,
  public.venue_sessions,
  public.venue_closures,
  public.venue_goods,
  public.stall_fee_plans,
  public.stall_fee_components,
  public.recruitments,
  public.photos,
  public.profiles,
  public.v_venue_cards,
  public.v_district_venue_counts,
  public.v_stall_fee_plan_summary
to anon, authenticated;

-- 管理員可直接編輯的表（RLS 只放行 is_admin()，即 admin 且完成 MFA；一般使用者寫入一律被 RLS 擋下）
-- 匯入 staging / 稽核 / 角色在 private schema，只能經 admin RPC。
grant insert, update, delete on
  public.data_sources,
  public.freshness_policies,
  public.goods_categories,
  public.venues,
  public.venue_sessions,
  public.venue_closures,
  public.venue_goods,
  public.stall_fee_plans,
  public.stall_fee_components,
  public.recruitments
to authenticated;

-- 使用者自己的資料
grant update (display_name) on public.profiles to authenticated;
grant select, delete on public.favorites to authenticated;
grant insert (user_id, venue_id) on public.favorites to authenticated;

grant select on public.submissions to authenticated;
grant insert (target_table, target_id, op, base_version, patch, evidence_url, note)
  on public.submissions to authenticated;
-- 審核員可改狀態（RLS 限 has_role('moderator')）；核准/駁回請用 RPC
grant update (status, review_note, reviewer_id, reviewed_at) on public.submissions to authenticated;

grant select on public.content_reports to authenticated;
grant insert (venue_id, reason, detail) on public.content_reports to authenticated;
grant update (status, handled_by, handled_at) on public.content_reports to authenticated;

grant insert (venue_id, storage_path, width, height, bytes, sha256, exif_stripped, rights, taken_on,
              contains_identifiable_person, person_consent)
  on public.photos to authenticated;
-- photos 的 update/delete 只給 admin（RLS photos_admin_all）
grant update, delete on public.photos to authenticated;

-- 「希望優先開放」：任何人只能新增，不能讀（admin 經 RLS 可讀）
grant insert (county_code, client_hash) on public.county_interest to anon, authenticated;
grant select on public.county_interest to authenticated;

-- service_role（只在伺服器端使用，永不進前端）
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- ---------------------------------------------------------------------
-- 函式
--   預設 PUBLIC 可執行；管理類 RPC 收回 PUBLIC/anon，只給 authenticated（函式內再檢查角色與 MFA）。
-- ---------------------------------------------------------------------
revoke execute on function public.approve_submission(uuid, jsonb) from public, anon;
revoke execute on function public.reject_submission(uuid, text) from public, anon;
revoke execute on function public.admin_upsert_venue(jsonb) from public, anon;
revoke execute on function public.admin_set_venue_location(uuid, double precision, double precision, public.location_method) from public, anon;
revoke execute on function public.admin_create_import_batch(text, uuid, text) from public, anon;
revoke execute on function public.admin_import_rows(uuid, jsonb) from public, anon;
revoke execute on function public.admin_apply_import_batch(uuid, int) from public, anon;
revoke execute on function public.admin_get_import_batch(uuid, integer) from public, anon;
revoke execute on function public.admin_resolve_import_row(uuid, integer, public.import_action, uuid) from public, anon;
revoke execute on function public.admin_audit_log(text, uuid, uuid, integer, bigint) from public, anon;
revoke execute on function public.delete_my_account() from public, anon;
revoke execute on function public.my_roles() from public, anon;

grant execute on function public.approve_submission(uuid, jsonb) to authenticated, service_role;
grant execute on function public.reject_submission(uuid, text) to authenticated, service_role;
grant execute on function public.admin_upsert_venue(jsonb) to authenticated, service_role;
grant execute on function public.admin_set_venue_location(uuid, double precision, double precision, public.location_method) to authenticated, service_role;
grant execute on function public.admin_create_import_batch(text, uuid, text) to authenticated, service_role;
grant execute on function public.admin_import_rows(uuid, jsonb) to authenticated, service_role;
grant execute on function public.admin_apply_import_batch(uuid, int) to authenticated, service_role;
grant execute on function public.admin_get_import_batch(uuid, integer) to authenticated, service_role;
grant execute on function public.admin_resolve_import_row(uuid, integer, public.import_action, uuid) to authenticated, service_role;
grant execute on function public.admin_audit_log(text, uuid, uuid, integer, bigint) to authenticated, service_role;
grant execute on function public.delete_my_account() to authenticated, service_role;
grant execute on function public.my_roles() to authenticated, service_role;

-- 公開函式（查詢 RPC、保活、RLS/視圖/約束會用到的輔助函式）
grant execute on function
  public.taipei_today(),
  public.normalize_zh(text),
  public.gen_short_id(),
  public.is_valid_recurrence(jsonb),
  public.has_role(text),
  public.is_admin(),
  public.freshness_of(timestamptz, text),
  public.recruitment_effective_status(public.recruitment_status, daterange, timestamptz),
  public.venue_operating_days_per_month(uuid),
  public.stall_fee_daily_estimate(uuid),
  public.venue_daily_fee_range(uuid),
  public.search_places(text, text, int),
  public.venues_in_bbox(double precision, double precision, double precision, double precision, text[], int),
  public.venues_nearby(double precision, double precision, int, int),
  public.find_venues(double precision, double precision, numeric, smallint, text[], integer, text[], boolean, text, text, boolean, integer, integer),
  public.healthcheck()
to anon, authenticated, service_role;
