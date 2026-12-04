-- =====================================================================
-- 測試 70：匯入（只能經 admin RPC；staging 在 private schema）
--   admin_create_import_batch / admin_import_rows（≤ 200 列，超過報錯）/ admin_apply_import_batch
--   （每次最多 p_max_rows 列、EPSG:3826 座標伺服器端轉 4326、單列錯誤記錄後跳過、150 m 內同名視為重複候選、
--    座標須在臺灣）/ admin_get_import_batch / admin_resolve_import_row、時段/攤位費匯入
--   批次 id 以 set_config('vltest.*') 在同一交易內傳遞。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

insert into public.data_sources (id, kind, title, license)
values ('33333333-0000-4000-8000-000000000001', 'gov_open_data', '測試：臺中市公有市場名冊', 'ogdl_tw_v1');

-- ---------------------------------------------------------------------
-- 非 admin 不能使用任何匯入 RPC
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_create_import_batch('venues')$q$, '42501', '審核員不能建立批次');
  perform vltest.expect_error($q$select public.admin_import_rows(gen_random_uuid(), '[{"raw":{}}]')$q$, '42501', '審核員不能寫入列');
  perform vltest.expect_error($q$select public.admin_apply_import_batch(gen_random_uuid())$q$, '42501', '審核員不能匯入');
  perform vltest.expect_error($q$select public.admin_get_import_batch(gen_random_uuid())$q$, '42501', '審核員不能看批次');
  perform vltest.expect_error($q$select public.admin_resolve_import_row(gen_random_uuid(), 1, 'skip')$q$, '42501', '審核員不能處理錯誤列');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 建立批次與寫入列（admin，aal2）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_b uuid;
  v_p extensions.geometry;
  v_rows jsonb;
  v_n int;
begin
  v_b := public.admin_create_import_batch('venues', '33333333-0000-4000-8000-000000000001', '公有市場.xlsx');
  perform set_config('vltest.b1', v_b::text, true);

  -- 第 1 列：TWD97 TM2（EPSG:3826）座標，位於臺中市東區（由 4326 反算，確保可逆）
  v_p := extensions.st_transform(extensions.st_setsrid(extensions.st_makepoint(120.69603, 24.13633), 4326), 3826);
  v_rows := jsonb_build_array(
    jsonb_build_object(
      'row_no', 1, 'source_crs', 3826,
      'raw_x', round(extensions.st_x(v_p)::numeric, 3), 'raw_y', round(extensions.st_y(v_p)::numeric, 3),
      'raw', '{"name":"匯入測試東區市場","venue_kind":"public_market","legal_basis":"public_market","aliases":"東區市場、東市","status":"published","_備註":"忽略"}'::jsonb),
    -- 第 2 列：缺名稱 → 錯誤
    '{"row_no":2,"source_crs":4326,"raw_x":120.68,"raw_y":24.15,"raw":{"venue_kind":"night_market"}}'::jsonb,
    -- 第 3 列：WGS84 lng/lat 寫在 raw 裡、南屯區
    '{"row_no":3,"raw":{"name":"匯入測試南屯市集","venue_kind":"fair_ground","lng":120.61797,"lat":24.14158}}'::jsonb,
    -- 第 4 列：與示意「北區民俗夜市」同名且 150 m 內 → 重複候選，不新增
    '{"row_no":4,"raw":{"name":"【示意】北區民俗夜市","lng":120.68238,"lat":24.15790}}'::jsonb,
    -- 第 5 列：不支援的欄位 → 錯誤
    '{"row_no":5,"raw":{"name":"壞欄位","lng":120.7,"lat":24.14,"is_demo":true}}'::jsonb
  );
  v_n := public.admin_import_rows(v_b, v_rows);
  assert v_n = 5, '寫入 5 列：' || v_n;
  assert (public.admin_get_import_batch(v_b) ->> 'total_rows')::int = 5, 'total_rows = 5';
  assert public.admin_get_import_batch(v_b) ->> 'status' = 'uploaded', '狀態 uploaded';
  assert (public.admin_get_import_batch(v_b) ->> 'pending_rows')::int = 5, 'pending_rows = 5';

  -- 參數錯誤
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b,
    (select jsonb_agg(jsonb_build_object('raw', jsonb_build_object('name', 'x' || g))) from generate_series(1, 201) g)),
    '22023', '一次超過 200 列直接報錯');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '{"raw":{}}'), '22023', 'p_rows 不是陣列');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '[]'), '22023', '空陣列');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '[{"name":"沒有 raw"}]'), '22023', '缺 raw');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '[{"raw":{},"error":"自己填錯誤"}]'), '22023', '不允許的鍵');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '[{"row_no":1,"raw":{"name":"重複列號"}}]'), '23505', '列號重複');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '[{"raw":{},"source_crs":9999}]'), '23514', '不支援的座標系統');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '[{"raw":{},"action":"destroy"}]'), '22023', 'action 值錯誤');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', gen_random_uuid(), '[{"raw":{}}]'), 'PT404', '批次不存在');
  perform vltest.expect_error($q$select public.admin_create_import_batch('photos')$q$, '22023', '不支援的實體類型');
  perform vltest.expect_error($q$select public.admin_create_import_batch('stall_fee_plans')$q$, '22023', '攤位費批次需要來源');
  perform vltest.expect_error(format('select public.admin_create_import_batch(%L, %L)', 'venues', gen_random_uuid()), 'PT404', '來源不存在');
  assert (public.admin_get_import_batch(v_b) ->> 'total_rows')::int = 5, '失敗的呼叫沒有寫入任何列';
end
$$;

-- ---------------------------------------------------------------------
-- 套用
-- ---------------------------------------------------------------------
do $$
declare
  v_b uuid := current_setting('vltest.b1')::uuid;
  v_res jsonb;
  v_batch jsonb;
  v record;
  e jsonb;
  v_match uuid;
begin
  -- 第一次只處理 2 列
  v_res := public.admin_apply_import_batch(v_b, 2);
  assert (v_res ->> 'processed')::int = 2, 'processed = 2：' || v_res::text;
  assert (v_res ->> 'applied')::int = 1, 'applied = 1：' || v_res::text;
  assert (v_res ->> 'errors')::int = 1, 'errors = 1：' || v_res::text;
  assert (v_res ->> 'remaining')::int = 3, 'remaining = 3：' || v_res::text;
  assert v_res ->> 'batch_status' = 'applying', '仍在套用中';

  -- 第 1 列：3826 → 4326 轉換正確、自動判定東區、legal_basis 匯入
  -- 欄位層級授權：admin 經 API 也要明列欄位
  select v2.id, v2.district_code, v2.location_method, v2.source_id, v2.aliases, v2.status, v2.legal_basis,
         extensions.st_x(v2.location::extensions.geometry) lng, extensions.st_y(v2.location::extensions.geometry) lat
    into v from public.venues v2 where v2.name = '匯入測試東區市場';
  assert found, '第 1 列已套用';
  assert abs(v.lng - 120.69603) < 0.00001 and abs(v.lat - 24.13633) < 0.00001,
    format('EPSG:3826 → 4326 轉換誤差過大：(%s, %s)', v.lng, v.lat);
  assert v.district_code = '66000020', '匯入場地自動判定為東區';
  assert v.location_method = 'import', 'location_method = import';
  assert v.source_id = '33333333-0000-4000-8000-000000000001', '來源 = 批次來源';
  assert v.aliases = array['東區市場', '東市'], '別名字串拆成陣列：' || v.aliases::text;
  assert v.status = 'published', 'raw.status 生效';
  assert v.legal_basis = 'public_market', 'raw.legal_basis 生效';

  -- 第 2 列：錯誤已記錄並跳過（經 admin_get_import_batch 讀取）
  v_batch := public.admin_get_import_batch(v_b);
  select x into e from jsonb_array_elements(v_batch -> 'errors') x where (x ->> 'row_no')::int = 2;
  assert e ->> 'error' like '%name%', '第 2 列錯誤：' || coalesce(e::text, 'null');

  -- 第二次處理剩下的 3 列
  v_res := public.admin_apply_import_batch(v_b, 200);
  assert (v_res ->> 'processed')::int = 3, '第二次 processed = 3：' || v_res::text;
  assert (v_res ->> 'applied')::int = 1, '第二次 applied = 1：' || v_res::text;
  assert (v_res ->> 'errors')::int = 2, '第二次 errors = 2：' || v_res::text;
  assert (v_res ->> 'remaining')::int = 0, 'remaining = 0';
  assert v_res ->> 'batch_status' = 'applied', '批次完成';

  assert (select district_code from public.venues where name = '匯入測試南屯市集') = '66000070', '第 3 列為南屯區';
  assert (select legal_basis from public.venues where name = '匯入測試南屯市集') = 'unknown', '未給 legal_basis → unknown';

  v_batch := public.admin_get_import_batch(v_b);
  select x into e from jsonb_array_elements(v_batch -> 'errors') x where (x ->> 'row_no')::int = 4;
  assert (e ->> 'match_venue_id')::uuid = 'de000001-0000-4000-a000-000000000002' and e ->> 'error' like '疑似重複%',
    '重複候選：' || coalesce(e::text, 'null');
  assert (select count(*) from public.venues where name = '【示意】北區民俗夜市') = 1, '重複列沒有新增';

  select x into e from jsonb_array_elements(v_batch -> 'errors') x where (x ->> 'row_no')::int = 5;
  assert e ->> 'error' like '%is_demo%', '不支援欄位：' || coalesce(e::text, 'null');

  assert v_batch ->> 'status' = 'applied' and (v_batch ->> 'total_rows')::int = 5
     and (v_batch ->> 'applied_rows')::int = 2 and (v_batch ->> 'error_rows')::int = 3
     and jsonb_array_length(v_batch -> 'errors') = 3, '批次統計：' || v_batch::text;

  -- 已完成的批次不能再套用、不能再加列
  perform vltest.expect_error(format('select public.admin_apply_import_batch(%L)', v_b), 'PT409', '已完成批次');
  perform vltest.expect_error(format('select public.admin_import_rows(%L, %L)', v_b, '[{"raw":{"name":"晚到的列"}}]'), 'PT409', '已完成批次不能加列');

  -- 稽核：匯入寫入的場地也有 audit_log（經 admin_audit_log 讀取）
  select id into v_match from public.venues where name = '匯入測試東區市場';
  assert exists (select 1 from public.admin_audit_log(p_table_name => 'venues', p_row_id => v_match) a
                 where a.action = 'insert'), '匯入有稽核';

  -- 處理疑似重複列：改為 skip → 批次回到 applying → 套用後標記已處理
  v_res := public.admin_resolve_import_row(v_b, 4, 'skip');
  assert v_res ->> 'batch_status' = 'applying', 'resolve 後批次回到 applying：' || v_res::text;
  assert (public.admin_get_import_batch(v_b) ->> 'error_rows')::int = 2, 'error_rows 減為 2';
  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'processed')::int = 1 and v_res ->> 'batch_status' = 'applied', 'skip 列已處理：' || v_res::text;
  perform vltest.expect_error(format('select public.admin_resolve_import_row(%L, 4, %L)', v_b, 'insert'), 'PT409', '已處理的列不能改');
  perform vltest.expect_error(format('select public.admin_resolve_import_row(%L, 99, %L)', v_b, 'skip'), 'PT404', '不存在的列');
  perform vltest.expect_error(format('select public.admin_resolve_import_row(%L, 2, %L)', v_b, 'update'), '22023', 'update 需要 match_venue_id');
end
$$;

-- ---------------------------------------------------------------------
-- update / skip 列；一次寫入上限 200 列（分 3 次寫入 252 列）；p_max_rows 上限 200
-- ---------------------------------------------------------------------
do $$
declare
  v_b uuid;
  v_res jsonb;
begin
  v_b := public.admin_create_import_batch('venues', '33333333-0000-4000-8000-000000000001');
  assert public.admin_import_rows(v_b,
    '[{"row_no":1,"raw":{"manager_org":"匯入更新的管理單位"},"action":"update","match_venue_id":"de000001-0000-4000-a000-000000000002"},
      {"row_no":2,"raw":{"name":"略過我"},"action":"skip"}]') = 2, '寫入 update / skip 列';
  -- 未指定 row_no → 接在目前最大列號之後（3..202、203..252）；缺座標 → 套用時錯誤
  assert public.admin_import_rows(v_b,
    (select jsonb_agg(jsonb_build_object('raw', jsonb_build_object('name', '大量列 ' || g))) from generate_series(1, 200) g)) = 200,
    '一次寫入 200 列';
  assert public.admin_import_rows(v_b,
    (select jsonb_agg(jsonb_build_object('raw', jsonb_build_object('name', '大量列 ' || g))) from generate_series(201, 250) g)) = 50,
    '再寫入 50 列';
  assert (public.admin_get_import_batch(v_b) ->> 'total_rows')::int = 252, 'total_rows = 252';

  v_res := public.admin_apply_import_batch(v_b, 1000);
  assert (v_res ->> 'processed')::int = 200, 'p_max_rows 上限 200：' || v_res::text;
  assert (v_res ->> 'applied')::int = 1, 'update 列套用：' || v_res::text;
  assert (v_res ->> 'remaining')::int = 52, 'remaining：' || v_res::text;
  assert (select manager_org from public.venues where id = 'de000001-0000-4000-a000-000000000002') = '匯入更新的管理單位', 'update 生效';
  assert (select version from public.venues where id = 'de000001-0000-4000-a000-000000000002') = 2, 'update 版本 +1';
  assert (public.admin_get_import_batch(v_b, 5) -> 'errors' -> 0 ->> 'row_no')::int = 3, '錯誤列從第 3 列開始（skip 列已處理）';
  assert jsonb_array_length(public.admin_get_import_batch(v_b, 5) -> 'errors') = 5, 'p_error_limit';
end
$$;

-- 座標不在臺灣 → 該列錯誤（不寫入）
do $$
declare
  v_b uuid;
  v_res jsonb;
begin
  v_b := public.admin_create_import_batch('venues', '33333333-0000-4000-8000-000000000001');
  perform public.admin_import_rows(v_b, '[{"raw":{"name":"海峽中的市集","lng":119.9,"lat":24.0}},
                                         {"raw":{"name":"座標系統填錯"},"source_crs":4326,"raw_x":217000,"raw_y":2669000}]');
  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'errors')::int = 2 and v_res ->> 'batch_status' = 'failed', '境外座標兩列皆錯：' || v_res::text;
  assert (public.admin_get_import_batch(v_b) -> 'errors' -> 0 ->> 'error') like '%臺灣%', '錯誤訊息說明臺灣範圍';
end
$$;

-- 時段與攤位費匯入（20261204000002 起與 App 表單同一套規則：攤位費不能自己指定有效期間；完整的測試在 99）
do $$
declare
  v_b3 uuid;
  v_b4 uuid;
  v_res jsonb;
  v_plan uuid;
begin
  v_b3 := public.admin_create_import_batch('venue_sessions', '33333333-0000-4000-8000-000000000001');
  v_b4 := public.admin_create_import_batch('stall_fee_plans', '33333333-0000-4000-8000-000000000001');
  perform public.admin_import_rows(v_b3, jsonb_build_array(
    jsonb_build_object('raw', '{"venue_short_id":"tcdemo07","session_type":"evening_market","recurrence":"{\"kind\":\"weekly\",\"byday\":[6]}","opens_at":"15:00","closes_at":"18:00"}'::jsonb),
    jsonb_build_object('raw', '{"venue_short_id":"tcdemo07","session_type":"night_market","recurrence":{"kind":"weekly","byday":[0]}}'::jsonb),
    jsonb_build_object('raw', '{"venue_short_id":"nope0000","session_type":"night_market","recurrence":{"kind":"daily"}}'::jsonb)));
  perform public.admin_import_rows(v_b4, jsonb_build_array(jsonb_build_object('raw',
    '{"venue_short_id":"tcdemo07","plan_label":"匯入方案","components":[{"component":"rent","amount_min":2000,"unit":"per_month"},{"component":"deposit","amount_min":1000,"unit":"one_time","refundable":true}]}'::jsonb)));

  v_res := public.admin_apply_import_batch(v_b3);
  assert (v_res ->> 'applied')::int = 1 and (v_res ->> 'errors')::int = 2, '時段匯入：' || v_res::text;
  assert exists (select 1 from public.venue_sessions where venue_id = 'de000001-0000-4000-a000-000000000007'
                 and session_type = 'evening_market' and recurrence = '{"kind":"weekly","byday":[6]}'), '時段已建立';

  v_res := public.admin_apply_import_batch(v_b4);
  assert (v_res ->> 'applied')::int = 1, '攤位費匯入：' || v_res::text;
  select id into v_plan from public.stall_fee_plans where plan_label = '匯入方案';
  assert (select count(*) from public.stall_fee_components where plan_id = v_plan) = 2, '組成 2 筆';
  assert (select source_id from public.stall_fee_plans where id = v_plan) = '33333333-0000-4000-8000-000000000001', '方案來源';
end
$$;
reset role;

-- staging 只在 private：admin 經 API 也不能直接讀寫
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select * from private.import_rows$q$, '42501', 'admin 也不能直接讀 import_rows');
  perform vltest.expect_error($q$insert into private.import_batches (entity_type) values ('venues')$q$, '42501', 'admin 也不能直接寫 import_batches');
end
$$;
reset role;

rollback;
\o
