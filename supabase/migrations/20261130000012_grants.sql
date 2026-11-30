-- =====================================================================
-- 攤販人生 P1 ‧ 012：明確授權（最小權限）
--   Supabase 預設會把 public schema 新物件的 ALL 權限給 anon/authenticated，
--   本檔先全部收回，再逐一授權；資料列層級仍由 RLS 決定。
--   private schema（角色、稽核、匯入 staging、行政區邊界、設定、內部函式）對 anon/authenticated
--   完全關閉：沒有 schema usage、沒有任何表/序列/函式權限。
--
--   讀取一律用「欄位層級」授權（GRANT SELECT (欄位…)），不給整張表的 SELECT：
--     - 內部欄位不開放：created_by、deleted_reason（所有事實表）、data_sources.note / created_by、
--       submissions.reviewer_id / dedupe_key、content_reports.handled_by、
--       photos.uploader_id / sha256 / exif_stripped / bytes / created_at、profiles.created_at / updated_at。
--       → 不能從公開資料辨認工作人員、讀內部備註，或把使用者和「何時在哪個場地」連起來。
--     - 公開說明欄位刻意開放：venue_sessions.note、venue_closures.note、stall_fee_plans.note、
--       stall_fee_components.note（給攤販看的公開說明）。
--     - 代價：PostgREST 的 select=*（以及 insert/update 的 return=representation）在這些表會 401/403；
--       App 一律明列欄位（CLAUDE.md §5.10），tests/42_column_privacy.sql 逐一驗證 App 用到的欄位清單。
--     - security_invoker 視圖與 SECURITY INVOKER RPC 會以呼叫者身分檢查欄位權限：它們用到的欄位都在下列清單內。
--     - 之後新增的欄位預設「不」開放；要公開必須在新 migration 補 grant select (欄位)。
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

-- 公開參考資料（沒有內部欄位）：整張表 SELECT
grant select on
  public.counties,
  public.districts,
  public.freshness_policies,
  public.goods_categories,
  public.submission_field_whitelist,
  public.venue_goods,
  public.stall_fee_components
to anon, authenticated;

-- 視圖（只輸出公開欄位；security_invoker → 底層欄位權限照樣檢查）
grant select on
  public.v_venue_cards,
  public.v_district_venue_counts,
  public.v_stall_fee_plan_summary,
  public.v_county_venue_counts,
  public.v_district_venue_totals
to anon, authenticated;

-- 事實表：欄位層級 SELECT（RLS 決定看得到哪些列）
grant select (
  id, kind, title, publisher, url, license, attribution_text, may_redistribute, may_rehost_media,
  retrieved_at, archive_url, created_at
) on public.data_sources to anon, authenticated;                      -- 不含 note、created_by

grant select (
  id, short_id, name, aliases, venue_kind, legal_basis, parent_venue_id, district_code, district_source,
  address, location, location_method, location_accuracy_m, description, manager_org, contact_phone,
  website_url, social_url, status, merged_into_id, needs_review, is_demo, source_id, verification_level,
  verified_at, search_norm, version, created_at, updated_at, deleted_at
) on public.venues to anon, authenticated;                            -- 不含 created_by、deleted_reason

grant select (
  id, venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, valid_during, note,
  source_id, verification_level, verified_at, version, created_at, updated_at, deleted_at
) on public.venue_sessions to anon, authenticated;                    -- 不含 created_by、deleted_reason

grant select (
  id, venue_id, during, reason, note, source_id, created_at
) on public.venue_closures to anon, authenticated;                    -- 不含 created_by

grant select (
  id, venue_id, plan_label, location_tier, goods_scope, stall_width_m, stall_depth_m, size_note,
  valid_during, observed_at, verified_at, source_id, verification_level, note, version, created_at,
  updated_at, deleted_at
) on public.stall_fee_plans to anon, authenticated;                   -- 不含 created_by、deleted_reason

grant select (
  id, venue_id, status, apply_window, deadline_at, result_announce_at, apply_method, apply_url, selection,
  quota, goods_restrictions, food_safety_req, required_documents, contact_note, source_id,
  verification_level, verified_at, version, created_at, updated_at, deleted_at
) on public.recruitments to anon, authenticated;                      -- 不含 created_by、deleted_reason

-- 照片：公開讀者只需要顯示用欄位；路徑在公開列一定是 photos-public/<venue_id>/…（CHECK）
grant select (id, venue_id, storage_path, width, height, taken_on, rights)
  on public.photos to anon;
-- 登入者另外看得到審核狀態與人物同意（自己上傳的照片顯示「審核中/未通過」用）
grant select (id, venue_id, storage_path, width, height, taken_on, rights,
              moderation_status, contains_identifiable_person, person_consent)
  on public.photos to authenticated;                                  -- 不含 uploader_id、sha256、exif_stripped、bytes、created_at

-- profiles：anon 完全不可讀；登入者只有 id / display_name（RLS：自己一列，admin 全部）
grant select (id, display_name) on public.profiles to authenticated;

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

-- 投稿：投稿者讀自己的列、審核員讀全部（RLS）；審核結果只透過 status / review_note / reviewed_at 呈現，
-- 不開放 reviewer_id（審核員身分）與 dedupe_key（內部）
grant select (id, submitter_id, target_table, target_id, op, base_version, patch, evidence_url, note,
              status, reviewed_at, review_note, created_at)
  on public.submissions to authenticated;
grant insert (target_table, target_id, op, base_version, patch, evidence_url, note)
  on public.submissions to authenticated;
-- 審核員可改狀態與備註（RLS 限 has_role('moderator')）；reviewer_id / reviewed_at 由 trigger 寫入，不開放更新；
-- 核准/駁回請用 RPC
grant update (status, review_note) on public.submissions to authenticated;

-- 檢舉：不開放 handled_by（處理人身分）；handled_by / handled_at 由 trigger 寫入
grant select (id, reporter_id, venue_id, reason, detail, status, handled_at, created_at)
  on public.content_reports to authenticated;
grant insert (venue_id, reason, detail) on public.content_reports to authenticated;
grant update (status) on public.content_reports to authenticated;

-- 照片上傳：sha256 由伺服器（P1b Edge Function）計算，App 不能寫
grant insert (venue_id, storage_path, width, height, bytes, exif_stripped, rights, taken_on,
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
revoke execute on function public.storage_pending_upload_ok(text) from public, anon;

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
grant execute on function public.storage_pending_upload_ok(text) to authenticated, service_role;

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
  public.assert_text_array_param(text, text[]),
  public.photo_object_is_public(text),
  public.healthcheck()
to anon, authenticated, service_role;
