-- =====================================================================
-- 測試 30：venues trigger（行政區自動判定、search_norm、版本號、稽核）與約束
--   以 postgres 身分直接操作（trigger 行為與身分無關）；稽核 actor 以 test_set_claims 模擬 admin
-- =====================================================================
\o /dev/null
begin;

select vltest.create_users();

-- 東區內一點 → 自動判定 66000020
do $$
declare
  v record;
begin
  insert into public.venues (id, name, venue_kind, location, location_method, status)
  values ('11111111-0000-4000-8000-000000000001', '測試東區場地', 'public_market',
          'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published');
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000001';
  assert v.district_code = '66000020', '東區點應自動判定為 66000020，實際 ' || v.district_code;
  assert v.district_source = 'auto', 'district_source = auto';
  assert not v.needs_review, 'auto 不需複查';
  assert v.version = 1, '新增版本 = 1';
  assert v.short_id ~ '^[23456789abcdefghjkmnpqrstuvwxyz]{8}$', '自動產生 short_id';
  assert v.search_norm = '測試東區場地', 'search_norm = ' || v.search_norm;

  -- 移動到西屯區 → 自動改判、版本 +1
  update public.venues set location = 'SRID=4326;POINT(120.6267 24.18305)'
   where id = '11111111-0000-4000-8000-000000000001';
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000001';
  assert v.district_code = '66000060', '移到西屯區應改判 66000060，實際 ' || v.district_code;
  assert v.version = 2, '更新後版本 = 2，實際 ' || v.version;

  -- 無實際變更的 update 不跳版本
  update public.venues set name = name where id = '11111111-0000-4000-8000-000000000001';
  assert (select version from public.venues where id = '11111111-0000-4000-8000-000000000001') = 2,
    '無實際變更不應跳版本';

  -- 呼叫端不能竄改版本號
  update public.venues set version = 99, description = '改描述' where id = '11111111-0000-4000-8000-000000000001';
  assert (select version from public.venues where id = '11111111-0000-4000-8000-000000000001') = 3,
    'version 由 trigger 決定';

  -- search_norm 含別名與地址
  update public.venues set aliases = array['臺中測試別名'], address = '臺中市 西屯區 測試路 1 號'
   where id = '11111111-0000-4000-8000-000000000001';
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000001';
  assert v.search_norm = '測試東區場地|台中測試別名|台中市西屯區測試路1號', 'search_norm = ' || v.search_norm;
end
$$;

-- 手動指定行政區：不被座標覆寫
do $$
declare
  v record;
begin
  insert into public.venues (id, name, location, location_method, district_code, district_source, status)
  values ('11111111-0000-4000-8000-000000000002', '測試手動場地', 'SRID=4326;POINT(120.69703 24.13733)',
          'pin', '66000010', 'manual', 'published');
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000002';
  assert v.district_code = '66000010' and v.district_source = 'manual', 'manual 不被覆寫（insert）';

  update public.venues set location = 'SRID=4326;POINT(120.6267 24.18305)'
   where id = '11111111-0000-4000-8000-000000000002';
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000002';
  assert v.district_code = '66000010' and v.district_source = 'manual', 'manual 不被覆寫（移動座標）';

  -- 改回 auto → 立即重新判定
  update public.venues set district_source = 'auto' where id = '11111111-0000-4000-8000-000000000002';
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000002';
  assert v.district_code = '66000060' and v.district_source = 'auto', '改回 auto 後重新判定';
end
$$;

-- 區界外 500 m 內（梧棲區外海 200 m）→ nearest + needs_review；遠離陸地 → 報錯
do $$
declare
  v record;
  v_pt extensions.geometry;
begin
  -- 測試點：梧棲區海岸線上離外海某點最近處，再往西（外海）推 200 m
  select extensions.st_project(
           extensions.st_closestpoint(b.boundary, extensions.st_setsrid(extensions.st_makepoint(120.40, 24.27), 4326))::extensions.geography,
           200, radians(270))::extensions.geometry
    into v_pt
  from private.admin_area_boundaries b where b.code = '66000140';
  assert not exists (select 1 from private.admin_area_boundaries b
                     where b.level = 'district' and extensions.st_covers(b.boundary, v_pt)), '測試點應在區界外';

  insert into public.venues (id, name, location, location_method, status)
  values ('11111111-0000-4000-8000-000000000003', '測試海邊場地', v_pt::extensions.geography, 'gps', 'published');
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000003';
  assert v.district_source = 'nearest' and v.needs_review, 'nearest 且 needs_review';
  assert v.district_code like '66000%', '最近區應在臺中市，實際 ' || v.district_code;

  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method) values ('測試海上', 'SRID=4326;POINT(119.9 24.0)', 'gps')$q$,
    '22023', '台灣海峽中的點應報錯');
  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method) values ('測試境外', 'SRID=4326;POINT(117.0 24.0)', 'gps')$q$,
    null, '經度超出範圍（CHECK 或 district trigger 擋下）');
  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method, district_source) values ('測試手動缺區', 'SRID=4326;POINT(120.69703 24.13733)', 'gps', 'manual')$q$,
    '23502', 'manual 缺 district_code');
end
$$;

-- 約束：同區同名（未刪除）唯一、merged 必須有 merged_into_id、網址必須 http(s)
do $$
begin
  perform vltest.expect_error(
    $q$insert into public.venues (name, location, location_method) values ('測試　東區場地', 'SRID=4326;POINT(120.6267 24.18305)', 'pin')$q$,
    '23505', '同區同名（normalize 後）');
  perform vltest.expect_error(
    $q$update public.venues set status = 'merged' where id = '11111111-0000-4000-8000-000000000001'$q$,
    '23514', 'merged 缺 merged_into_id');
  perform vltest.expect_error(
    $q$update public.venues set website_url = 'javascript:alert(1)' where id = '11111111-0000-4000-8000-000000000001'$q$,
    '23514', 'website_url 必須 http(s)');
  -- 軟刪除後可再用同名
  update public.venues set deleted_at = now(), deleted_reason = '測試' where id = '11111111-0000-4000-8000-000000000001';
  insert into public.venues (name, location, location_method) values ('測試東區場地', 'SRID=4326;POINT(120.6267 24.18305)', 'pin');
end
$$;

-- venue_sessions：跨午夜必須 closes_next_day；recurrence CHECK
do $$
begin
  insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day)
  values ('de000001-0000-4000-a000-000000000002', 'night_market', '{"kind":"weekly","byday":[1]}', '18:00', '02:00', true);
  perform vltest.expect_error(
    $q$insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day)
       values ('de000001-0000-4000-a000-000000000002', 'night_market', '{"kind":"weekly","byday":[1]}', '18:00', '02:00', false)$q$,
    '23514', '跨午夜卻沒標 closes_next_day');
  perform vltest.expect_error(
    $q$insert into public.venue_sessions (venue_id, session_type, recurrence)
       values ('de000001-0000-4000-a000-000000000002', 'night_market', '{"kind":"weekly","byday":[0]}')$q$,
    '23514', 'recurrence 不合法');
end
$$;

-- 行政區自動判定以 SECURITY DEFINER 讀 private 邊界：admin 經 API（authenticated 角色、無 private 權限）直接新增也能判定
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v record;
begin
  insert into public.venues (id, name, location, location_method, status)
  values ('11111111-0000-4000-8000-000000000004', '測試 admin 直接新增', 'SRID=4326;POINT(120.61997 24.14358)', 'pin', 'draft');
  select * into v from public.venues where id = '11111111-0000-4000-8000-000000000004';
  assert v.district_code = '66000070' and v.district_source = 'auto', 'admin 經 API 新增也會自動判定南屯區：' || v.district_code;
  assert v.legal_basis = 'unknown', 'legal_basis 預設 unknown';
end
$$;
reset role;

-- 稽核：只存變更欄位，空間欄位只存 md5，記錄 actor
select public.test_set_claims(vltest.admin_id(), 'authenticated');
do $$
declare
  a record;
  v_before bigint := (select max(id) from private.audit_log);
begin
  update public.venues
     set description = '稽核測試', location = 'SRID=4326;POINT(120.69 24.14)'
   where id = '11111111-0000-4000-8000-000000000002';
  select * into a from private.audit_log where id > v_before and table_name = 'venues' order by id desc limit 1;
  assert a.action = 'update', 'action = update';
  assert a.row_id = '11111111-0000-4000-8000-000000000002', 'row_id';
  assert a.actor_id = vltest.admin_id(), 'actor_id = 目前登入者';
  assert a.diff ? 'description' and a.diff -> 'description' ->> 'new' = '稽核測試', 'diff 含 description';
  assert a.diff -> 'location' ->> 'new' ~ '^md5:[0-9a-f]{32}$', '空間欄位只存 md5：' || (a.diff -> 'location')::text;
  assert a.diff -> 'location' ->> 'old' ~ '^md5:[0-9a-f]{32}$', '舊座標也只存 md5';
  assert a.diff ? 'version', 'diff 含 version';
  assert not (a.diff ? 'name'), '未變更欄位不應出現在 diff';
  assert not (a.diff ? 'updated_at') and not (a.diff ? 'search_norm'), '略過 updated_at/search_norm';

  -- 無實際變更 → 不寫稽核
  update public.venues set description = '稽核測試' where id = '11111111-0000-4000-8000-000000000002';
  assert (select count(*) from private.audit_log where id > a.id) = 0, '無變更不寫稽核';

  -- 子表也有稽核
  update public.stall_fee_components set amount_max = 6500 where id = 'de000004-0000-4000-a000-000000000001';
  assert exists (select 1 from private.audit_log where id > a.id and table_name = 'stall_fee_components'
                 and diff -> 'amount_max' ->> 'new' = '6500'), 'stall_fee_components 稽核';
end
$$;

-- ---------------------------------------------------------------------
-- admin_upsert_venue / admin_set_venue_location（admin，aal2）
--   legal_basis、樂觀鎖 PT409、座標須在臺灣（private 邊界 1 公里內）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
  v_id uuid;
begin
  v_res := public.admin_upsert_venue(
    '{"name":"測試 upsert 市場","venue_kind":"public_market","legal_basis":"public_market","lng":120.6800,"lat":24.1580,"status":"published"}');
  assert (v_res ->> 'created')::boolean and v_res ->> 'district_code' = '66000050' and (v_res ->> 'version')::int = 1,
    'admin_upsert_venue 新增（北區）：' || v_res::text;
  v_id := (v_res ->> 'id')::uuid;
  assert (select legal_basis from public.venues where id = v_id) = 'public_market', 'legal_basis 寫入';

  v_res := public.admin_upsert_venue(jsonb_build_object('id', v_id, 'version', 1, 'legal_basis', 'vendor_zone'));
  assert not (v_res ->> 'created')::boolean and (v_res ->> 'version')::int = 2, '更新 legal_basis 版本 +1：' || v_res::text;
  assert (select legal_basis from public.venues where id = v_id) = 'vendor_zone', 'legal_basis 已更新';

  perform vltest.expect_error(format('select public.admin_upsert_venue(%L)', jsonb_build_object('id', v_id, 'version', 1, 'name', '舊版本')),
    'PT409', '版本衝突');
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"海上","lng":119.9,"lat":24.0}')$q$, '22023', '臺灣海峽');
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"粗框外","lng":117.0,"lat":24.0}')$q$, '22023', '粗框外');
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"壞欄位","lng":120.68,"lat":24.158,"search_norm":"x"}')$q$, '22023', '不允許的欄位');
  perform vltest.expect_error($q$select public.admin_upsert_venue('{"name":"缺緯度","lng":120.68}')$q$, '22023', '缺 lat');

  -- 改座標 → 自動改判行政區
  v_res := public.admin_set_venue_location(v_id, 120.6267, 24.18305);
  assert v_res ->> 'district_code' = '66000060' and (v_res ->> 'version')::int = 3, 'admin_set_venue_location → 西屯：' || v_res::text;
  perform vltest.expect_error(format('select public.admin_set_venue_location(%L, 119.9, 24.0)', v_id), '22023', '海峽中的座標');
  perform vltest.expect_error(format('select public.admin_set_venue_location(%L, null, 24.0)', v_id), '22023', 'null 座標');
  perform vltest.expect_error($q$select public.admin_set_venue_location('00000000-0000-4000-8000-000000000000', 120.68, 24.158)$q$, 'P0002', '不存在的場地');
end
$$;
reset role;

rollback;
\o
