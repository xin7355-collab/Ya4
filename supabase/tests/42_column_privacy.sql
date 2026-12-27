-- =====================================================================
-- 測試 42：欄位層級隱私（安全審查 #1 欄位外洩、#2 照片上傳者、#15 profiles 列舉、#17 計數視圖）
--   - anon / authenticated 讀內部欄位（created_by、deleted_reason、data_sources.note、reviewer_id、
--     handled_by、uploader_id、sha256…）一律 42501；select * 也 42501
--   - App 實際使用的欄位清單（PostgREST 明列欄位、含嵌入資源）在 anon 與 authenticated 都能成功
--   - 視圖不輸出內部欄位；v_venue_cards 不輸出指向草稿的 parent_venue_id
--   - 核准「新增」投稿建立的 data_sources 列不含投稿 id、審核員
--   - profiles：anon 不可讀；登入者只讀自己（id, display_name）；admin 可讀全部
--   - v_county_venue_counts / v_district_venue_totals：只算 published、未刪除
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 準備（postgres）：內部來源備註、admin 建立的場地、草稿/暫停營業場地、已核准照片
-- ---------------------------------------------------------------------
insert into public.data_sources (id, kind, title, note, created_by)
values ('42424242-0000-4000-8000-0000000000d1', 'field_visit', '訪查紀錄',
        'INTERNAL: informant is stall #12 owner, do not publish', vltest.admin_id());
update public.venues set created_by = vltest.admin_id() where id = 'de000001-0000-4000-a000-000000000001';
insert into public.venues (id, name, location, location_method, status, is_demo, created_by)
values
  ('42424242-0000-4000-8000-000000000001', '【示意】42 草稿市場', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'draft', true, vltest.admin_id()),
  ('42424242-0000-4000-8000-000000000002', '【示意】42 暫停營業', 'SRID=4326;POINT(120.6267 24.18305)', 'pin', 'temporarily_closed', true, vltest.admin_id());
insert into public.venue_closures (venue_id, during, reason, note, created_by)
values ('de000001-0000-4000-a000-000000000001', '[2027-02-01,2027-02-05)', 'lunar_new_year', '春節休市', vltest.admin_id());
insert into public.photos (id, venue_id, storage_path, rights, moderation_status, uploader_id, sha256, taken_on)
values ('42424242-0000-4000-8000-0000000000a1', 'de000001-0000-4000-a000-000000000001',
        'photos-public/de000001-0000-4000-a000-000000000001/p1.jpg', 'own_photo', 'approved',
        vltest.user1_id(), repeat('a', 64), '2026-11-28');

-- user1 投稿兩筆（新增場地＋修改）、檢舉一筆；審核員（aal2）核准、處理
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.submissions (target_table, op, patch, evidence_url)
values ('venues', 'create', '{"name":"42 投稿新市集","venue_kind":"fair_ground","lng":120.6267,"lat":24.18305}', 'https://example.com/ev');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000003', 'update', 1, '{"description":"42 修改"}');
insert into public.content_reports (venue_id, reason, detail) values ('de000001-0000-4000-a000-000000000002', 'privacy', '42 隱私');
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  v_res := public.approve_submission((select id from public.submissions where patch ->> 'name' = '42 投稿新市集'));
  assert v_res ->> 'status' = 'approved', '核准新增投稿：' || v_res::text;
  perform set_config('vltest.new_venue', v_res ->> 'target_id', true);
  v_res := public.approve_submission((select id from public.submissions where patch ->> 'description' = '42 修改'));
  assert v_res ->> 'status' in ('approved', 'conflict'), '核准修改投稿：' || v_res::text;
  update public.content_reports set status = 'resolved' where detail = '42 隱私';
end
$$;
reset role;

-- 核准建立的來源列：只有公開資訊（不寫 'submission:<id>'、不寫審核員 uid）
do $$
declare
  ds record;
begin
  select d.* into ds
  from public.data_sources d
  join public.venues v on v.source_id = d.id
  where v.id = current_setting('vltest.new_venue')::uuid;
  assert ds.kind = 'user_submission' and ds.url = 'https://example.com/ev', '投稿來源列';
  assert ds.note is null, 'data_sources.note 不得寫入投稿 id：' || coalesce(ds.note, '');
  assert ds.created_by is null, 'data_sources.created_by 不得寫入審核員 uid';
  assert not exists (select 1 from public.data_sources where note like 'submission:%'), '沒有任何 submission:<id> 備註';
  -- 來源與投稿的關聯只在稽核紀錄
  assert exists (select 1 from private.audit_log a
                 where a.table_name = 'data_sources' and a.row_id = ds.id and a.action = 'insert'
                   and a.submission_id is not null and a.actor_id = vltest.mod_id()),
    '投稿 id 與審核員記在 private.audit_log';
end
$$;

-- ---------------------------------------------------------------------
-- 目錄層級的防呆：任何 public 表的內部欄位都不得授權給 anon / authenticated 讀取
-- ---------------------------------------------------------------------
do $$
declare
  v_bad text;
begin
  select string_agg(format('%s:%s.%s', r.rolname, c.relname, a.attname), ', ' order by 1) into v_bad
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  cross join (values ('anon'), ('authenticated')) as r(rolname)
  where n.nspname = 'public' and c.relkind in ('r', 'v', 'm')
    and (a.attname in ('created_by', 'deleted_reason', 'reviewer_id', 'handled_by', 'uploader_id', 'sha256', 'dedupe_key')
         or (c.relname = 'data_sources' and a.attname = 'note')
         or (c.relname = 'profiles' and a.attname in ('created_at', 'updated_at')))
    and has_column_privilege(r.rolname, c.oid, a.attnum, 'select');
  assert v_bad is null, '內部欄位不應可讀：' || coalesce(v_bad, '');

  -- 有內部欄位的表不可有整表 SELECT（否則等於全部欄位可讀）
  select string_agg(format('%s:%s', r.rolname, t), ', ') into v_bad
  from unnest(array['data_sources', 'venues', 'venue_sessions', 'venue_closures', 'stall_fee_plans', 'recruitments',
                    'photos', 'profiles', 'submissions', 'content_reports']) as t
  cross join (values ('anon'), ('authenticated')) as r(rolname)
  where has_table_privilege(r.rolname, 'public.' || t, 'select');
  assert v_bad is null, '不應有整表 SELECT：' || coalesce(v_bad, '');

  -- 視圖不輸出內部欄位
  select string_agg(format('%s.%s', table_name, column_name), ', ') into v_bad
  from information_schema.columns
  where table_schema = 'public'
    and table_name in (select viewname from pg_views where schemaname = 'public')
    and column_name in ('created_by', 'deleted_reason', 'reviewer_id', 'handled_by', 'uploader_id', 'sha256', 'dedupe_key');
  assert v_bad is null, '視圖不應輸出內部欄位：' || coalesce(v_bad, '');

  -- 投稿/檢舉的審核欄位不開放 API 更新（由 trigger 寫入）
  assert not has_column_privilege('authenticated', 'public.submissions', 'reviewer_id', 'update'), 'reviewer_id 不可更新';
  assert not has_column_privilege('authenticated', 'public.submissions', 'reviewed_at', 'update'), 'reviewed_at 不可更新';
  assert not has_column_privilege('authenticated', 'public.content_reports', 'handled_by', 'update'), 'handled_by 不可更新';
  assert not has_column_privilege('authenticated', 'public.content_reports', 'handled_at', 'update'), 'handled_at 不可更新';
  assert not has_column_privilege('authenticated', 'public.photos', 'sha256', 'insert'), 'sha256 由伺服器計算，App 不能寫';
end
$$;

-- ---------------------------------------------------------------------
-- App 用到的欄位清單：anon 與 authenticated 都必須成功
--   場地頁 2026-12-26 起由 get_venue_detail 一次讀完（測試 43），權限還是不能收回：函式是 SECURITY INVOKER，照樣要有
--   這些欄位的權限；手機上還沒更新的 App 也還是直接查這些表。
--   嵌入資源（source:data_sources(...)、components:stall_fee_components(...)、category:goods_categories(...)）
--   以 PostgREST 產生的 lateral 子查詢形式模擬；每個查詢都要至少讀到 1 列。
-- ---------------------------------------------------------------------
create function vltest.check_app_column_lists(p_who text)
returns void
language plpgsql
as $$
declare
  q record;
  v_n int;
begin
  for q in
    select * from (values
      ('v_venue_cards 卡片+詳細',
       $s$select id, short_id, name, venue_kind, legal_basis, status, is_demo, county_code, county_name, district_code,
                 district_name, address, lng, lat, session_types, rent_min, rent_max, rent_unit, recruitment_status,
                 verification_level, verified_at, freshness, aliases, description, manager_org, website_url, social_url,
                 contact_phone, source_id, source_title, source_kind, source_url, source_license, source_attribution,
                 version, needs_review, has_fee_plan, fee_goods_limited, recruitment_last_day, weekdays
            from public.v_venue_cards where status = 'published'$s$),
      ('v_venue_cards county_code / district_code',
       $s$select county_code, district_code from public.v_venue_cards where status = 'published' and county_code = '66000'$s$),
      ('v_district_venue_counts',
       $s$select district_code, session_type, venue_count from public.v_district_venue_counts where county_code = '66000'$s$),
      ('v_stall_fee_plan_summary',
       $s$select plan_id, venue_id, venue_name, is_demo, county_name, district_name, plan_label, rent_min, rent_max, rent_unit,
                 has_deposit, has_commission, daily_estimate_min, daily_estimate_max, verified_at, verification_level, is_current
            from public.v_stall_fee_plan_summary$s$),
      ('v_county_venue_counts', $s$select county_code, venue_count, session_venue_count, fee_venue_count, goods_venue_count,
                 open_days_venue_count, session_counts
            from public.v_county_venue_counts$s$),
      ('v_district_venue_totals',
       $s$select district_code, county_code, venue_count, other_venue_count, session_venue_count
            from public.v_district_venue_totals where county_code = '66000'$s$),
      ('v_recruitment_notices',
       $s$select venue_id, status, apply_window, deadline_at, apply_url, source_url
            from public.v_recruitment_notices order by id$s$),
      ('venue_sessions',
       $s$select id, session_type, recurrence, opens_at, closes_at, closes_next_day, valid_during, note, verification_level,
                 verified_at, version, venue_id, deleted_at
            from public.venue_sessions where venue_id = 'de000001-0000-4000-a000-000000000001' and deleted_at is null$s$),
      ('stall_fee_plans + data_sources + stall_fee_components',
       $s$select p.id, p.venue_id, p.plan_label, p.location_tier, p.goods_scope, p.stall_width_m, p.stall_depth_m, p.size_note,
                 p.valid_during, p.observed_at, p.verified_at, p.verification_level, p.note, p.power_available,
                 p.water_available, p.restrictions, p.version, p.source_id,
                 src.j as source, comp.j as components
            from public.stall_fee_plans p
            left join lateral (
              select row_to_json(d) as j
              from (select ds.id, ds.kind, ds.title, ds.publisher, ds.url, ds.license, ds.attribution_text, ds.retrieved_at
                      from public.data_sources ds where ds.id = p.source_id) d
            ) src on true
            left join lateral (
              select json_agg(c) as j
              from (select x.id, x.component, x.amount_min, x.amount_max, x.pct_min, x.pct_max, x.unit, x.refundable,
                           x.note, x.plan_id
                      from public.stall_fee_components x where x.plan_id = p.id) c
            ) comp on true
           where p.venue_id = 'de000001-0000-4000-a000-000000000001' and p.deleted_at is null$s$),
      ('recruitments',
       $s$select id, venue_id, status, apply_window, deadline_at, result_announce_at, apply_method, apply_url, selection, quota,
                 goods_restrictions, food_safety_req, required_documents, contact_note, verification_level, verified_at,
                 version, deleted_at
            from public.recruitments where deleted_at is null$s$),
      ('venue_goods + goods_categories',
       $s$select vg.category_code, vg.venue_id, cat.j as category
            from public.venue_goods vg
            left join lateral (
              select row_to_json(g) as j
              from (select gc.code, gc.parent_code, gc.name, gc.icon, gc.sort_order
                      from public.goods_categories gc where gc.code = vg.category_code) g
            ) cat on true$s$),
      ('goods_categories', $s$select code, parent_code, name, icon, sort_order from public.goods_categories$s$),
      ('data_sources 公開欄位',
       $s$select id, kind, title, publisher, url, license, attribution_text, retrieved_at from public.data_sources$s$),
      -- 場地頁「近期休市」（依 venue_id、期間由新到舊最多 20 筆）
      ('venue_closures + data_sources',
       $s$select c.id, c.during, c.reason, c.note, c.venue_id, c.source_id, src.j as source
            from public.venue_closures c
            left join lateral (
              select row_to_json(d) as j
              from (select ds.id, ds.kind, ds.title, ds.publisher, ds.url, ds.license, ds.attribution_text, ds.retrieved_at
                      from public.data_sources ds where ds.id = c.source_id) d
            ) src on true
           where c.venue_id = 'de000001-0000-4000-a000-000000000001'
           order by c.during desc
           limit 20$s$),
      ('photos 公開欄位',
       $s$select id, venue_id, storage_path, width, height, taken_on, rights from public.photos$s$)
    ) as t(label, sql)
  loop
    execute format('select count(*) from (%s) q', q.sql) into v_n;
    assert v_n > 0, format('[%s] %s 應讀到資料', p_who, q.label);
  end loop;
end
$$;
grant execute on function vltest.check_app_column_lists(text) to anon, authenticated;

-- 內部欄位：anon
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  r record;
  t text;
begin
  perform vltest.check_app_column_lists('anon');

  for r in
    select * from (values
      ('data_sources', 'note'), ('data_sources', 'created_by'),
      ('venues', 'created_by'), ('venues', 'deleted_reason'),
      ('venue_sessions', 'created_by'), ('venue_sessions', 'deleted_reason'),
      ('venue_closures', 'created_by'),
      ('stall_fee_plans', 'created_by'), ('stall_fee_plans', 'deleted_reason'),
      ('recruitments', 'created_by'), ('recruitments', 'deleted_reason'),
      ('photos', 'uploader_id'), ('photos', 'sha256'), ('photos', 'exif_stripped'), ('photos', 'bytes'),
      ('photos', 'created_at'), ('photos', 'moderation_status'),
      ('profiles', 'id'), ('profiles', 'display_name'), ('profiles', 'created_at'),
      ('submissions', 'reviewer_id'), ('content_reports', 'handled_by')
    ) as t(tbl, col)
  loop
    perform vltest.expect_error(format('select %I from public.%I limit 1', r.col, r.tbl), '42501',
                                format('anon 不可讀 %s.%s', r.tbl, r.col));
  end loop;
  foreach t in array array['data_sources', 'venues', 'venue_sessions', 'venue_closures', 'stall_fee_plans',
                           'recruitments', 'photos', 'profiles'] loop
    perform vltest.expect_error(format('select * from public.%I limit 1', t), '42501', 'anon select * ' || t);
  end loop;

  -- 審查證據（應全部失敗）
  perform vltest.expect_error(
    $q$select id, kind, title, note, created_by, url from public.data_sources where kind <> 'other'$q$, '42501', '證據：來源內部備註');
  perform vltest.expect_error(
    $q$select distinct v.created_by, p.display_name from public.venues v join public.profiles p on p.id = v.created_by$q$,
    '42501', '證據：created_by 連到 profiles');
  perform vltest.expect_error(
    $q$select p.uploader_id, pr.display_name, p.venue_id, p.taken_on, p.storage_path
         from public.photos p left join public.profiles pr on pr.id = p.uploader_id$q$, '42501', '證據：照片上傳者');
  perform vltest.expect_error($q$select id, display_name, created_at from public.profiles order by created_at$q$,
    '42501', '證據：列舉使用者');

  -- 公開照片列的路徑一定是 photos-public/<venue_id>/…（不會洩漏 photos-pending/<uid>）
  assert (select count(*) from public.photos) = 1
     and (select bool_and(storage_path like 'photos-public/' || venue_id::text || '/%') from public.photos),
    'anon 看到的照片路徑都在 photos-public/<venue_id>/';
  -- 公開資料看不到草稿場地（含計數）
  assert (select count(*) from public.v_venue_cards where id = '42424242-0000-4000-8000-000000000001') = 0, '草稿不可見';
end
$$;
reset role;

-- 內部欄位：authenticated（一般使用者 user1）
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
declare
  r record;
  t text;
begin
  perform vltest.check_app_column_lists('authenticated');

  for r in
    select * from (values
      ('data_sources', 'note'), ('data_sources', 'created_by'),
      ('venues', 'created_by'), ('venues', 'deleted_reason'),
      ('venue_sessions', 'created_by'), ('venue_sessions', 'deleted_reason'),
      ('venue_closures', 'created_by'),
      ('stall_fee_plans', 'created_by'), ('stall_fee_plans', 'deleted_reason'),
      ('recruitments', 'created_by'), ('recruitments', 'deleted_reason'),
      ('photos', 'uploader_id'), ('photos', 'sha256'), ('photos', 'exif_stripped'), ('photos', 'bytes'), ('photos', 'created_at'),
      ('profiles', 'created_at'), ('profiles', 'updated_at'),
      ('submissions', 'reviewer_id'), ('submissions', 'dedupe_key'),
      ('content_reports', 'handled_by')
    ) as t(tbl, col)
  loop
    perform vltest.expect_error(format('select %I from public.%I limit 1', r.col, r.tbl), '42501',
                                format('authenticated 不可讀 %s.%s', r.tbl, r.col));
  end loop;
  foreach t in array array['data_sources', 'venues', 'venue_sessions', 'venue_closures', 'stall_fee_plans',
                           'recruitments', 'photos', 'profiles', 'submissions', 'content_reports'] loop
    perform vltest.expect_error(format('select * from public.%I limit 1', t), '42501', 'authenticated select * ' || t);
  end loop;

  -- 證據：投稿者把 reviewer_id 連到審核員暱稱 → 失敗；審核結果仍看得到（status / review_note / reviewed_at）
  perform vltest.expect_error(
    $q$select s.status, s.reviewer_id, p.display_name from public.submissions s join public.profiles p on p.id = s.reviewer_id$q$,
    '42501', '證據：reviewer_id 連到 profiles');
  assert (select count(*) from public.submissions where status = 'approved' and reviewed_at is not null) >= 1,
    '投稿者看得到自己的審核結果（status / reviewed_at）';
  assert (select count(*) from (select id, target_table, target_id, op, base_version, patch, evidence_url, note, status,
                                       reviewed_at, review_note, created_at, submitter_id
                                  from public.submissions) q) = 2, '投稿者明列欄位可讀自己的 2 筆';
  assert (select status from public.content_reports where detail = '42 隱私') = 'resolved'
     and (select handled_at from public.content_reports where detail = '42 隱私') is not null,
    '檢舉者看得到處理結果（status / handled_at），看不到處理人';

  -- profiles：只看得到自己的一列（id, display_name）
  assert (select count(*) from public.profiles) = 1, 'user1 只看得到自己的 profile';
  assert (select display_name from public.profiles) = '攤販甲', '自己的暱稱';
  assert not exists (select 1 from public.profiles where id = vltest.mod_id()), '看不到審核員的 profile';

  -- 自己的照片：看得到審核狀態，看不到上傳者 / 雜湊欄位
  assert (select moderation_status from public.photos where id = '42424242-0000-4000-8000-0000000000a1') = 'approved',
    '登入者可讀 moderation_status';
end
$$;
reset role;

-- admin（aal2）可讀全部 profiles（仍只有 id / display_name）
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert (select count(*) from public.profiles) >= 4, 'admin 可讀全部 profiles';
  perform vltest.expect_error($q$select created_at from public.profiles$q$, '42501', 'admin 經 API 也讀不到 profiles.created_at');
  perform vltest.expect_error($q$select created_by from public.venues$q$, '42501', 'admin 經 API 也讀不到 created_by（用 admin_audit_log）');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 照片：核准的照片必須在 photos-public/<venue_id>/；sha256 只在同一上傳者內唯一
-- ---------------------------------------------------------------------
do $$
begin
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights, moderation_status)
       values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/x.jpg', 'own_photo', 'approved')$q$,
    '23514', '核准的照片不能留在 photos-pending');
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights)
       values ('de000001-0000-4000-a000-000000000001', 'photos-public/de000001-0000-4000-a000-000000000002/x.jpg', 'own_photo')$q$,
    '23514', 'photos-public 路徑的資料夾必須是該照片的場地');
  -- 不同上傳者可有相同 sha256（不能拿來探測別人是否上傳過、也不能搶註）
  insert into public.photos (venue_id, storage_path, rights, uploader_id, sha256)
  values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000004/probe.jpg',
          'own_photo', vltest.user2_id(), repeat('a', 64));
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights, uploader_id, sha256)
       values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000003/dup.jpg',
               'own_photo', 'aaaaaaaa-0000-4000-8000-000000000003', repeat('a', 64))$q$,
    '23505', '同一上傳者的重複 sha256');
end
$$;
-- 證據：攻擊者送出別人的 sha256 → 不再是 23505 存在探測器（App 根本不能寫 sha256）
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
do $$
begin
  perform vltest.expect_error(
    $q$insert into public.photos (venue_id, storage_path, rights, sha256)
       values ('de000001-0000-4000-a000-000000000001', 'photos-pending/aaaaaaaa-0000-4000-8000-000000000004/probe2.jpg',
               'own_photo', repeat('a', 64))$q$,
    '42501', 'App 不能寫 sha256');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- v_venue_cards 不輸出指向草稿的 parent_venue_id / merged_into_id（縱深防禦：故意繞過 trigger 造出壞資料）
-- ---------------------------------------------------------------------
set local session_replication_role = replica;
update public.venues set parent_venue_id = '42424242-0000-4000-8000-000000000001'
 where id = 'de000001-0000-4000-a000-000000000002';
set local session_replication_role = origin;
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select parent_venue_id from public.v_venue_cards where id = 'de000001-0000-4000-a000-000000000002') is null,
    'v_venue_cards 不輸出草稿 parent id';
end
$$;
reset role;
update public.venues set parent_venue_id = null where id = 'de000001-0000-4000-a000-000000000002';

-- ---------------------------------------------------------------------
-- v_county_venue_counts / v_district_venue_totals（anon）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  v_pub int;
begin
  v_pub := (select count(*) from public.v_venue_cards where status = 'published');
  assert v_pub = 10, '9 個示意 published 場地 + 投稿新市集（不含草稿、暫停營業）：' || v_pub;
  assert (select count(*) from public.v_county_venue_counts) = 22, '每個縣市一列';
  assert (select venue_count from public.v_county_venue_counts where county_code = '66000') = v_pub,
    '臺中市 = published 場地數（不含草稿、暫停營業）';
  assert (select sum(venue_count) from public.v_county_venue_counts where county_code <> '66000') = 0, '其他縣市 0';
  assert (select count(*) from public.v_district_venue_totals) = 368, '每個鄉鎮市區一列';
  assert (select count(*) from public.v_district_venue_totals where county_code = '66000') = 29, '臺中市 29 區';
  assert (select sum(venue_count) from public.v_district_venue_totals) = v_pub, '區總數加總 = 縣市總數';
  assert not exists (
    select 1
    from public.v_district_venue_totals t
    where t.venue_count <> (select count(*) from public.v_venue_cards c
                            where c.district_code = t.district_code and c.status = 'published')
  ), '每區數字與 v_venue_cards 的 published 數一致';
end
$$;
reset role;

-- 審核員（看得到草稿）看到的計數也一樣（條件寫死 published）
select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert (select venue_count from public.v_county_venue_counts where county_code = '66000')
       = (select count(*) from public.venues where status = 'published' and deleted_at is null
            and district_code like '66000%'), '工作人員看到的縣市計數不含草稿';
end
$$;
reset role;

rollback;
\o
