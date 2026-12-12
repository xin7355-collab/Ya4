-- =====================================================================
-- 測試 73：用估計的位置匯入場地，確認位置之前不能發佈（20261206000001）
--   結構：private.is_estimated_location（immutable、search_path 固定、anon／authenticated 不能執行、真值表）；
--     import_allowed_keys('venues') 多 location_estimated（19 個）；換掉的 6 支 RPC 仍是 SECURITY DEFINER、
--     search_path 固定、anon 不能執行、authenticated 可以呼叫（函式內再檢查管理員）
--   匯入（admin_apply_import_batch 的場地分支）：
--     - location_estimated＝true：草稿、geocode、位置要確認、行政區照位置判定、位置誤差照寫；經緯度與 TWD97 都可以
--     - false、JSON null＝一般匯入（import、不用確認）
--     - 不是布林 → 中文錯誤列；沒有座標、更新（action＝update）、狀態不是草稿（發佈、暫停營業）→ 中文錯誤列、沒寫入；
--       狀態 draft、JSON null 可以
--     - 位置誤差：0、50000、JSON null 可以；文字、小數、負數、50001 → 中文錯誤列
--     - 估計的位置 3 公里內同名 → 疑似重複（說明位置是估計的、記下既有場地）；
--       一般座標在 150 公尺外同名（另一區）照常新增；估計的位置 5 公里外同名照常新增
--     - 區界外 500 公尺內：歸到最近的區、位置要確認、geocode
--   發佈（admin_set_venue_status、admin_publish_venues）：估計的位置還沒確認 → PT409、什麼都沒變；
--     合法性未查證的先說合法性；一次發佈的其他場地照常發佈；位置沒錯之後可以發佈（定位方式還是 geocode）；
--     改位置之後可以發佈（定位方式 pin）；區界外的一般匯入（import、位置要確認）照舊可以發佈
--   改行政區：估計的位置人工指定區 → 位置要確認還在（回傳 needs_review＝true）、仍不能發佈；改回自動判定也還在；
--     一般的區界外場地照舊清掉
--   清單、首頁、改行政區畫面：location_estimated 只有「估計的位置還沒確認」是 true；
--     needs_review_estimated＝首頁「位置要確認」裡估計的個數（刪除的不算），位置沒錯後少一個
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）：繞過 RLS 讀 private 與整列
-- ---------------------------------------------------------------------
create function vltest.est_venue(p_name text, p_district text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v
  where v.name = p_name and v.deleted_at is null and (p_district is null or v.district_code = p_district)
$$;
create function vltest.est_count(p_name text) returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.venues v where v.name = p_name and v.deleted_at is null
$$;
create function vltest.est_id(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name and v.deleted_at is null
$$;
create function vltest.est_ver(p_id uuid) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = p_id
$$;
create function vltest.est_row_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = p_id
$$;
create function vltest.est_import_row(p_batch uuid, p_row_no int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(r) from private.import_rows r where r.batch_id = p_batch and r.row_no = p_row_no
$$;
-- 這一列有錯誤：訊息符合、沒有記成已新增
create function vltest.est_expect_row_error(p_batch uuid, p_row_no int, p_msg_like text, p_label text) returns void
language plpgsql as $$
declare
  r jsonb := vltest.est_import_row(p_batch, p_row_no);
begin
  if r is null or r ->> 'error' is null or r ->> 'error' not like p_msg_like or r ->> 'applied_at' is not null then
    raise exception 'TEST FAIL [%]: 預期第 % 列錯誤「%」，實際：%', p_label, p_row_no, p_msg_like, r::text;
  end if;
end
$$;
-- 預期 RPC 失敗：錯誤碼、訊息，並確認這個場地完全沒變
create function vltest.est_expect_error(p_sql text, p_venue uuid, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.est_row_of(p_venue);
  v_state text;
  v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.est_row_of(p_venue) is distinct from v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻改到場地', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
create function vltest.est_publish_sql(p_id uuid) returns text
language sql stable as $$
  select pg_catalog.format('select public.admin_set_venue_status(%L, %s, %L)', p_id, vltest.est_ver(p_id), 'published')
$$;
-- 清單裡某個場地的項目（草稿、位置要確認之類的篩選都一起看）
create function vltest.est_list_item(p_id uuid, p_needs text default null) returns jsonb
language sql stable as $$
  select e from pg_catalog.jsonb_array_elements(
    (public.admin_list_venues('66000', null, p_needs, null, 50, 0)) -> 'items') as e
  where e ->> 'id' = p_id::text
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 結構
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'private.is_estimated_location(boolean, public.location_method)'::regprocedure;
  f regprocedure;
begin
  assert (select p.provolatile = 'i' and not p.prosecdef and 'search_path=""' = any (p.proconfig)
            from pg_catalog.pg_proc p where p.oid = v_fn), 'is_estimated_location：immutable、不是 SECURITY DEFINER、search_path 固定';
  assert not has_function_privilege('anon', v_fn, 'execute') and not has_function_privilege('authenticated', v_fn, 'execute'),
    'is_estimated_location 不對外';
  -- 真值表：只有「位置要確認」＋geocode 是 true；null 不會變成 true
  assert private.is_estimated_location(true, 'geocode'), 'true＋geocode';
  assert not private.is_estimated_location(false, 'geocode'), 'false＋geocode（位置沒錯之後）';
  assert not private.is_estimated_location(null, 'geocode'), 'null＋geocode';
  assert not private.is_estimated_location(true, null), 'true＋null';
  assert not private.is_estimated_location(true, 'import') and not private.is_estimated_location(true, 'pin')
     and not private.is_estimated_location(true, 'gps') and not private.is_estimated_location(true, 'district_centroid'),
    '其他定位方式的位置要確認（區界外）不算估計的位置';

  assert 'location_estimated' = any (private.import_allowed_keys('venues')), '場地批次可以用 location_estimated';
  assert pg_catalog.cardinality(private.import_allowed_keys('venues')) = 19, '場地批次的鍵 18 → 19';
  assert not ('location_estimated' = any (private.import_allowed_keys('venue_sessions')))
     and not ('location_estimated' = any (private.import_allowed_keys('stall_fee_plans'))), '時段、攤位費批次不能用';

  foreach f in array array[
    'public.admin_apply_import_batch(uuid, int)',
    'public.admin_set_venue_status(uuid, integer, text)',
    'public.admin_set_venue_district(uuid, integer, text)',
    'public.admin_venue_district_options(uuid)',
    'public.admin_list_venues(text, text, text, text, integer, integer)',
    'public.admin_dashboard_stats(text)']::regprocedure[]
  loop
    assert (select p.prosecdef and 'search_path=""' = any (p.proconfig) from pg_catalog.pg_proc p where p.oid = f),
      f::text || '：SECURITY DEFINER、search_path 固定';
    assert not has_function_privilege('anon', f, 'execute'), f::text || '：anon 不能執行';
    assert has_function_privilege('authenticated', f, 'execute'), f::text || '：authenticated 可以呼叫';
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- 測試資料：既有的同名場地（東區）、區界外的點、TWD97 座標
--   東區 (120.6995, 24.1395)；往北 2 公里 (120.6995, 24.157557) 是北區；往東 5 公里 (120.748692, 24.139492) 是太平區
--   （離北區那一點也超過 5 公里：第 20 列會先在北區新增同名場地）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '估計位置測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, source_id)
values ('估計重複測試市場', 'SRID=4326;POINT(120.6995 24.1395)', 'pin', 'published', 'public_market', 'public_market',
        (select s.id from public.data_sources s where s.title = '估計位置測試來源'));
do $$
declare
  v_c extensions.geography;
  v_coast extensions.geometry;
  v_twd extensions.geometry;
begin
  -- 梧棲區外海 200 公尺（做法同 75）：區界外、500 公尺內 → 最近的區（梧棲區）
  select extensions.st_closestpoint(b.boundary, extensions.st_setsrid(extensions.st_makepoint(120.40, 24.28), 4326))::extensions.geography
    into v_c
    from private.admin_area_boundaries b where b.code = '66000140';
  v_coast := extensions.st_project(v_c, 200, pg_catalog.radians(270))::extensions.geometry;
  perform pg_catalog.set_config('vltest.est_coast_lng', pg_catalog.round(extensions.st_x(v_coast)::numeric, 6)::text, true);
  perform pg_catalog.set_config('vltest.est_coast_lat', pg_catalog.round(extensions.st_y(v_coast)::numeric, 6)::text, true);
  -- 東區另一點的 TWD97 二度分帶（3826）座標
  v_twd := extensions.st_transform(extensions.st_setsrid(extensions.st_makepoint(120.6930, 24.1380), 4326), 3826);
  perform pg_catalog.set_config('vltest.est_twd_x', pg_catalog.round(extensions.st_x(v_twd)::numeric, 2)::text, true);
  perform pg_catalog.set_config('vltest.est_twd_y', pg_catalog.round(extensions.st_y(v_twd)::numeric, 2)::text, true);
end
$$;

-- ---------------------------------------------------------------------
-- 匯入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  v_res jsonb;
  v_b uuid;
  v_dash jsonb;
begin
  v_dash := public.admin_dashboard_stats('66000');
  perform pg_catalog.set_config('vltest.est_dash_needs', v_dash ->> 'needs_review', true);
  perform pg_catalog.set_config('vltest.est_dash_est', v_dash ->> 'needs_review_estimated', true);
  assert (v_dash ->> 'needs_review_estimated')::int = 0, '匯入前沒有估計的位置：' || v_dash::text;

  v_res := public.admin_start_import('venues', 'est.csv', '{"kind":"other","title":"估計位置匯入"}');
  v_b := (v_res ->> 'batch_id')::uuid;
  perform pg_catalog.set_config('vltest.est_batch', v_b::text, true);

  perform public.admin_import_rows(v_b, pg_catalog.jsonb_build_array(
    -- 2：估計的位置（經緯度）＋位置誤差＋合法性
    pg_catalog.jsonb_build_object('row_no', 2, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計甲市場', 'legal_basis', 'public_market', 'venue_kind', 'public_market',
      'location_estimated', true, 'location_accuracy_m', 300, 'lng', 120.7010, 'lat', 24.1400)),
    -- 3：估計的位置（TWD97）
    pg_catalog.jsonb_build_object('row_no', 3, 'source_crs', 3826,
      'raw_x', pg_catalog.current_setting('vltest.est_twd_x')::numeric,
      'raw_y', pg_catalog.current_setting('vltest.est_twd_y')::numeric,
      'raw', pg_catalog.jsonb_build_object('name', '估計乙市場', 'legal_basis', 'public_market', 'location_estimated', true)),
    -- 4：false＝一般匯入
    pg_catalog.jsonb_build_object('row_no', 4, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計丙一般市場', 'legal_basis', 'public_market', 'location_estimated', false, 'lng', 120.7020, 'lat', 24.1410)),
    -- 5：JSON null＝沒填
    pg_catalog.jsonb_build_object('row_no', 5, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計丁一般市場', 'location_estimated', null, 'lng', 120.7030, 'lat', 24.1420)),
    -- 6：文字的 true → 錯誤
    pg_catalog.jsonb_build_object('row_no', 6, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計文字布林', 'location_estimated', 'true', 'lng', 120.7, 'lat', 24.14)),
    -- 7：估計的位置沒有座標
    pg_catalog.jsonb_build_object('row_no', 7, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計沒有座標', 'location_estimated', true)),
    -- 8：估計的位置要直接發佈
    pg_catalog.jsonb_build_object('row_no', 8, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計直接發佈', 'location_estimated', true, 'status', 'published', 'legal_basis', 'public_market',
      'lng', 120.7, 'lat', 24.14)),
    -- 9：估計的位置要存成暫停營業（也是公開的）
    pg_catalog.jsonb_build_object('row_no', 9, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計暫停營業', 'location_estimated', true, 'status', 'temporarily_closed', 'lng', 120.7, 'lat', 24.14)),
    -- 10：狀態寫 draft 可以
    pg_catalog.jsonb_build_object('row_no', 10, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計戊草稿', 'location_estimated', true, 'status', 'draft', 'lng', 120.7040, 'lat', 24.1430)),
    -- 11：狀態 JSON null 可以
    pg_catalog.jsonb_build_object('row_no', 11, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計己草稿', 'location_estimated', true, 'status', null, 'lng', 120.7050, 'lat', 24.1440)),
    -- 12–15：位置誤差寫錯
    pg_catalog.jsonb_build_object('row_no', 12, 'raw', pg_catalog.jsonb_build_object(
      'name', '誤差是文字', 'location_estimated', true, 'location_accuracy_m', '300', 'lng', 120.7, 'lat', 24.14)),
    pg_catalog.jsonb_build_object('row_no', 13, 'raw', pg_catalog.jsonb_build_object(
      'name', '誤差是小數', 'location_estimated', true, 'location_accuracy_m', 12.5, 'lng', 120.7, 'lat', 24.14)),
    pg_catalog.jsonb_build_object('row_no', 14, 'raw', pg_catalog.jsonb_build_object(
      'name', '誤差是負數', 'location_accuracy_m', -1, 'lng', 120.7, 'lat', 24.14)),
    pg_catalog.jsonb_build_object('row_no', 15, 'raw', pg_catalog.jsonb_build_object(
      'name', '誤差太大', 'location_estimated', true, 'location_accuracy_m', 50001, 'lng', 120.7, 'lat', 24.14)),
    -- 16、17：位置誤差的邊界；18：JSON null＝沒填
    pg_catalog.jsonb_build_object('row_no', 16, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計誤差零', 'location_estimated', true, 'location_accuracy_m', 0, 'lng', 120.7060, 'lat', 24.1450)),
    pg_catalog.jsonb_build_object('row_no', 17, 'raw', pg_catalog.jsonb_build_object(
      'name', '一般誤差上限', 'location_accuracy_m', 50000, 'lng', 120.7070, 'lat', 24.1460)),
    pg_catalog.jsonb_build_object('row_no', 18, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計誤差空白', 'location_estimated', true, 'location_accuracy_m', null, 'lng', 120.7080, 'lat', 24.1470)),
    -- 19：估計的位置在既有同名場地 2 公里外（北區）→ 疑似重複
    pg_catalog.jsonb_build_object('row_no', 19, 'raw', pg_catalog.jsonb_build_object(
      'name', ' 估計重複測試市場', 'location_estimated', true, 'lng', 120.6995, 'lat', 24.157557)),
    -- 20：同一個點、一般座標 → 150 公尺外、另一區，照常新增
    pg_catalog.jsonb_build_object('row_no', 20, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計重複測試市場', 'lng', 120.6995, 'lat', 24.157557)),
    -- 21：估計的位置在 5 公里外（太平區；離第 20 列的北區場地也超過 5 公里）→ 照常新增
    pg_catalog.jsonb_build_object('row_no', 21, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計重複測試市場', 'location_estimated', true, 'lng', 120.748692, 'lat', 24.139492)),
    -- 22：更新既有的場地＋估計的位置 → 錯誤，既有場地不變
    pg_catalog.jsonb_build_object('row_no', 22, 'action', 'update', 'match_venue_id',
      vltest.est_venue('估計重複測試市場', '66000020') ->> 'id',
      'raw', pg_catalog.jsonb_build_object('location_estimated', true, 'lng', 120.71, 'lat', 24.15)),
    -- 23：估計的位置在區界外 200 公尺（梧棲區外海）
    pg_catalog.jsonb_build_object('row_no', 23, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計海邊市場', 'legal_basis', 'public_market', 'location_estimated', true,
      'lng', pg_catalog.current_setting('vltest.est_coast_lng')::numeric,
      'lat', pg_catalog.current_setting('vltest.est_coast_lat')::numeric)),
    -- 24：一般座標在區界外 200 公尺（同一點）
    pg_catalog.jsonb_build_object('row_no', 24, 'raw', pg_catalog.jsonb_build_object(
      'name', '一般海邊市場', 'legal_basis', 'public_market',
      'lng', pg_catalog.current_setting('vltest.est_coast_lng')::numeric,
      'lat', pg_catalog.current_setting('vltest.est_coast_lat')::numeric)),
    -- 25：數字的 1 也不是布林
    pg_catalog.jsonb_build_object('row_no', 25, 'raw', pg_catalog.jsonb_build_object(
      'name', '估計數字布林', 'location_estimated', 1, 'lng', 120.7, 'lat', 24.14))
  ));
  v_res := public.admin_apply_import_batch(v_b);
  -- 新增 13 列（2–5、10、11、16–18、20、21、23、24）；錯誤 11 列（6–9、12–15、19 疑似重複、22、25）
  assert (v_res ->> 'processed')::int = 24 and (v_res ->> 'applied')::int = 13 and (v_res ->> 'errors')::int = 11
     and (v_res ->> 'remaining')::int = 0 and v_res ->> 'batch_status' = 'applied', '套用結果：' || v_res::text;
end
$$;

do $$
declare
  v_b constant uuid := pg_catalog.current_setting('vltest.est_batch')::uuid;
  v jsonb;
  v_old jsonb;
  r jsonb;
begin
  -- 2：估計的位置＝草稿、geocode、位置要確認、行政區照位置（東區）、位置誤差、批次的來源
  v := vltest.est_venue('估計甲市場');
  assert v ->> 'status' = 'draft' and v ->> 'location_method' = 'geocode' and (v ->> 'needs_review')::boolean
     and v ->> 'district_code' = '66000020' and v ->> 'district_source' = 'auto' and (v ->> 'location_accuracy_m')::int = 300
     and v ->> 'verification_level' = 'unverified' and v ->> 'verified_at' is null and v ->> 'legal_basis' = 'public_market',
    '估計甲：' || v::text;
  assert (vltest.est_import_row(v_b, 2) ->> 'match_venue_id')::uuid = (v ->> 'id')::uuid, '第 2 列記下新場地';
  -- 3：TWD97 也可以
  v := vltest.est_venue('估計乙市場');
  assert v ->> 'location_method' = 'geocode' and (v ->> 'needs_review')::boolean and v ->> 'district_code' = '66000020'
     and v ->> 'location_accuracy_m' is null, '估計乙（TWD97）：' || v::text;
  -- 4、5：一般匯入
  v := vltest.est_venue('估計丙一般市場');
  assert v ->> 'location_method' = 'import' and not (v ->> 'needs_review')::boolean, 'false＝一般匯入：' || v::text;
  v := vltest.est_venue('估計丁一般市場');
  assert v ->> 'location_method' = 'import' and not (v ->> 'needs_review')::boolean, 'null＝一般匯入：' || v::text;
  -- 6–9、25：錯誤列，沒有新增
  perform vltest.est_expect_row_error(v_b, 6, '「位置是估計的」要是 true 或 false', '文字 true');
  perform vltest.est_expect_row_error(v_b, 25, '「位置是估計的」要是 true 或 false', '數字 1');
  perform vltest.est_expect_row_error(v_b, 7, '缺少估計的座標（估計經度、估計緯度）', '估計的位置沒有座標');
  perform vltest.est_expect_row_error(v_b, 8, '位置是估計的場地只能先存成草稿%', '估計的位置要直接發佈');
  perform vltest.est_expect_row_error(v_b, 9, '位置是估計的場地只能先存成草稿%', '估計的位置要存成暫停營業');
  assert vltest.est_count('估計文字布林') = 0 and vltest.est_count('估計數字布林') = 0 and vltest.est_count('估計沒有座標') = 0
     and vltest.est_count('估計直接發佈') = 0 and vltest.est_count('估計暫停營業') = 0, '錯誤列都沒有新增場地';
  -- 10、11：狀態 draft、null 可以
  assert vltest.est_venue('估計戊草稿') ->> 'status' = 'draft' and vltest.est_venue('估計己草稿') ->> 'status' = 'draft'
     and vltest.est_venue('估計戊草稿') ->> 'location_method' = 'geocode'
     and vltest.est_venue('估計己草稿') ->> 'location_method' = 'geocode', '狀態 draft、null 的估計位置是草稿';
  -- 12–15：位置誤差寫錯
  perform vltest.est_expect_row_error(v_b, 12, '位置誤差要是 0 到 50000 的整數（公尺）', '誤差是文字');
  perform vltest.est_expect_row_error(v_b, 13, '位置誤差要是 0 到 50000 的整數（公尺）', '誤差是小數');
  perform vltest.est_expect_row_error(v_b, 14, '位置誤差要是 0 到 50000 的整數（公尺）', '誤差是負數（一般座標也檢查）');
  perform vltest.est_expect_row_error(v_b, 15, '位置誤差要是 0 到 50000 的整數（公尺）', '誤差太大');
  -- 16–18：邊界與空白
  assert (vltest.est_venue('估計誤差零') ->> 'location_accuracy_m')::int = 0, '誤差 0 可以';
  assert (vltest.est_venue('一般誤差上限') ->> 'location_accuracy_m')::int = 50000
     and vltest.est_venue('一般誤差上限') ->> 'location_method' = 'import', '誤差 50000 可以（一般座標）';
  assert vltest.est_venue('估計誤差空白') ->> 'location_accuracy_m' is null
     and vltest.est_venue('估計誤差空白') ->> 'location_method' = 'geocode', '誤差 null＝沒填';
  -- 19：估計的位置 3 公里內同名 → 疑似重複，記下既有的東區場地
  v_old := vltest.est_venue('估計重複測試市場', '66000020');
  r := vltest.est_import_row(v_b, 19);
  assert r ->> 'error' = pg_catalog.format(
           '疑似重複：3 公里內已有同名場地（代碼 %s；這一列的位置是估計的，可能有點偏），沒有新增；'
           '是同一個地方的話不用處理，要改資料請到那個場地的管理頁', v_old ->> 'short_id')
     and (r ->> 'match_venue_id')::uuid = (v_old ->> 'id')::uuid and r ->> 'applied_at' is null,
    '估計的位置 2 公里外同名：疑似重複：' || r::text;
  -- 20：一般座標同一點（150 公尺外、北區）照常新增；21：估計的位置 5 公里外（太平區）照常新增
  assert vltest.est_venue('估計重複測試市場', '66000050') ->> 'location_method' = 'import', '一般座標 2 公里外同名：新增在北區';
  assert vltest.est_venue('估計重複測試市場', '66000270') ->> 'location_method' = 'geocode', '估計的位置 5 公里外同名：新增在太平區';
  assert vltest.est_count('估計重複測試市場') = 3, '同名場地：既有 1＋新增 2';
  -- 22：更新＋估計的位置 → 錯誤，既有場地沒變
  perform vltest.est_expect_row_error(v_b, 22, '估計的位置只能用在新增場地；要改已經有的場地位置，請到場地管理頁「改位置」',
    '更新既有場地＋估計的位置');
  assert vltest.est_venue('估計重複測試市場', '66000020') = v_old, '既有場地沒有被改到';
  -- 23：估計的位置在區界外 → 最近的區、位置要確認、geocode；24：一般座標同一點 → nearest、位置要確認、import
  v := vltest.est_venue('估計海邊市場');
  assert v ->> 'district_code' = '66000140' and v ->> 'district_source' = 'nearest' and (v ->> 'needs_review')::boolean
     and v ->> 'location_method' = 'geocode', '估計的位置在區界外：' || v::text;
  v := vltest.est_venue('一般海邊市場');
  assert v ->> 'district_source' = 'nearest' and (v ->> 'needs_review')::boolean and v ->> 'location_method' = 'import',
    '一般座標在區界外：' || v::text;
end
$$;

-- ---------------------------------------------------------------------
-- 清單、首頁、改行政區畫面：分得出估計的位置
-- ---------------------------------------------------------------------
do $$
declare
  v_dash jsonb := public.admin_dashboard_stats('66000');
  v_item jsonb;
  k text;
begin
  -- 估計的位置還沒確認：甲、乙、戊、己、誤差零、誤差空白、太平同名、海邊（8 個）；一般的區界外 1 個
  assert (v_dash ->> 'needs_review_estimated')::int = pg_catalog.current_setting('vltest.est_dash_est')::int + 8,
    '首頁：估計的位置 8 個：' || v_dash::text;
  assert (v_dash ->> 'needs_review')::int = pg_catalog.current_setting('vltest.est_dash_needs')::int + 9,
    '首頁：位置要確認 9 個（含一般的區界外）：' || v_dash::text;

  v_item := vltest.est_list_item(vltest.est_id('估計甲市場'));
  assert v_item ? 'location_estimated' and (v_item -> 'location_estimated') = 'true'::jsonb
     and (v_item -> 'needs_review') = 'true'::jsonb, '清單：估計甲是估計的位置：' || v_item::text;
  v_item := vltest.est_list_item(vltest.est_id('一般海邊市場'));
  assert (v_item -> 'location_estimated') = 'false'::jsonb and (v_item -> 'needs_review') = 'true'::jsonb,
    '清單：一般的區界外不是估計的位置：' || v_item::text;
  v_item := vltest.est_list_item(vltest.est_id('估計丙一般市場'));
  assert (v_item -> 'location_estimated') = 'false'::jsonb, '清單：一般匯入不是估計的位置';
  -- 「位置要確認」篩選：估計的與一般的區界外都在
  assert vltest.est_list_item(vltest.est_id('估計甲市場'), 'location') is not null
     and vltest.est_list_item(vltest.est_id('一般海邊市場'), 'location') is not null
     and vltest.est_list_item(vltest.est_id('估計丙一般市場'), 'location') is null, '位置要確認篩選';
  -- 每個項目都有這個鍵（布林）
  assert not exists (
    select 1 from pg_catalog.jsonb_array_elements(public.admin_list_venues('66000', null, null, null, 50, 0) -> 'items') e
    where pg_catalog.jsonb_typeof(e -> 'location_estimated') is distinct from 'boolean'), '清單每個項目都有 location_estimated';

  v_item := public.admin_venue_district_options(vltest.est_id('估計甲市場'));
  assert (v_item -> 'location_estimated') = 'true'::jsonb, '改行政區畫面：估計的位置';
  v_item := public.admin_venue_district_options(vltest.est_id('一般海邊市場'));
  assert (v_item -> 'location_estimated') = 'false'::jsonb, '改行政區畫面：一般的區界外';
end
$$;

-- ---------------------------------------------------------------------
-- 發佈：估計的位置還沒確認不能發佈
-- ---------------------------------------------------------------------
do $$
declare
  v_a constant uuid := vltest.est_id('估計甲市場');
  v_res jsonb;
  v_ver int;
begin
  perform vltest.est_expect_error(vltest.est_publish_sql(v_a), v_a, 'PT409',
    '這個場地的位置是估計的，還沒確認，不能發佈；請先用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」',
    '估計甲：發佈這個場地');
  -- 合法性還沒查證的估計位置：未查證可以發佈（20261212000002，ADR-0021），所以擋下的理由是估計的位置
  perform vltest.est_expect_error(vltest.est_publish_sql(vltest.est_id('估計戊草稿')), vltest.est_id('估計戊草稿'), 'PT409',
    '這個場地的位置是估計的，還沒確認，不能發佈%', '估計戊（合法性未查證）');

  -- 一次發佈：估計的失敗（同一個訊息），一般的成功
  v_res := public.admin_publish_venues(pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('id', v_a, 'version', vltest.est_ver(v_a)),
    pg_catalog.jsonb_build_object('id', vltest.est_id('估計丙一般市場'), 'version', vltest.est_ver(vltest.est_id('估計丙一般市場'))),
    pg_catalog.jsonb_build_object('id', vltest.est_id('一般海邊市場'), 'version', vltest.est_ver(vltest.est_id('一般海邊市場')))));
  assert (v_res ->> 'published')::int = 2 and (v_res ->> 'failed')::int = 1, '一次發佈：2 個成功、1 個失敗：' || v_res::text;
  assert not (v_res -> 'results' -> 0 ->> 'ok')::boolean and v_res -> 'results' -> 0 ->> 'code' = 'PT409'
     and v_res -> 'results' -> 0 ->> 'message' like '這個場地的位置是估計的，還沒確認，不能發佈%', '估計甲：' || v_res::text;
  assert vltest.est_row_of(v_a) ->> 'status' = 'draft', '估計甲還是草稿';
  -- 區界外的一般匯入（import、位置要確認）照舊可以發佈
  assert vltest.est_venue('一般海邊市場') ->> 'status' = 'published'
     and (vltest.est_venue('一般海邊市場') ->> 'needs_review')::boolean, '一般的區界外照舊可以發佈（位置要確認還在）';

  -- 位置沒錯 → 可以發佈；定位方式還是 geocode、位置誤差不變
  v_ver := vltest.est_ver(v_a);
  v_res := public.admin_accept_venue_location(v_a, v_ver);
  assert v_res -> 'needs_review' = 'false'::jsonb, '位置沒錯';
  assert vltest.est_row_of(v_a) ->> 'location_method' = 'geocode'
     and (vltest.est_row_of(v_a) ->> 'location_accuracy_m')::int = 300, '位置沒錯：定位方式與位置誤差不變';
  assert (vltest.est_list_item(v_a) -> 'location_estimated') = 'false'::jsonb, '位置沒錯之後不是「還沒確認的估計位置」';
  v_res := public.admin_set_venue_status(v_a, vltest.est_ver(v_a), 'published');
  assert v_res ->> 'status' = 'published', '位置沒錯之後可以發佈';
end
$$;

-- 改位置（只修正標記）→ 定位方式 pin、可以發佈
do $$
declare
  v_b constant uuid := vltest.est_id('估計乙市場');
  v_res jsonb;
begin
  v_res := public.admin_update_venue_location(v_b, vltest.est_ver(v_b), 120.6940::double precision, 24.1385::double precision,
                                             'pin', 'fix');
  assert v_res ->> 'location_method' = 'pin' and v_res -> 'needs_review' = 'false'::jsonb, '改位置：' || v_res::text;
  v_res := public.admin_set_venue_status(v_b, vltest.est_ver(v_b), 'published');
  assert v_res ->> 'status' = 'published', '改位置之後可以發佈';
end
$$;

-- ---------------------------------------------------------------------
-- 改行政區：估計的位置還沒確認時不清位置要確認
-- ---------------------------------------------------------------------
do $$
declare
  v_s constant uuid := vltest.est_id('估計海邊市場');
  v_g constant uuid := vltest.est_id('一般海邊市場');
  v_res jsonb;
  v_dash jsonb;
begin
  -- 估計的位置（梧棲區外海、最近的區）人工指定 2 公里內的另一區（龍井區，約 960 公尺）
  v_res := public.admin_set_venue_district(v_s, vltest.est_ver(v_s), '66000250');
  assert v_res ->> 'district_source' = 'manual' and v_res ->> 'district_code' = '66000250'
     and v_res -> 'needs_review' = 'true'::jsonb, '估計的位置改行政區：位置要確認還在：' || v_res::text;
  assert (public.admin_venue_district_options(v_s) -> 'location_estimated') = 'true'::jsonb, '改區之後還是估計的位置';
  perform vltest.est_expect_error(vltest.est_publish_sql(v_s), v_s, 'PT409', '這個場地的位置是估計的，還沒確認，不能發佈%',
    '改行政區之後仍不能發佈');
  -- 改回依位置自動判定：還在
  v_res := public.admin_set_venue_district(v_s, vltest.est_ver(v_s), null);
  assert v_res ->> 'district_source' = 'nearest' and v_res -> 'needs_review' = 'true'::jsonb, '改回自動判定：位置要確認還在';
  -- 一般的區界外：人工指定照舊清掉
  v_res := public.admin_set_venue_district(v_g, vltest.est_ver(v_g), '66000250');
  assert v_res -> 'needs_review' = 'false'::jsonb, '一般的區界外改行政區：清掉位置要確認';

  -- 首頁：位置沒錯之後少一個；刪除的估計位置不算
  v_dash := public.admin_dashboard_stats('66000');
  assert (v_dash ->> 'needs_review_estimated')::int = pg_catalog.current_setting('vltest.est_dash_est')::int + 6,
    '甲（位置沒錯）、乙（改位置）之後剩 6 個：' || v_dash::text;
  perform public.admin_delete_venue(vltest.est_id('估計己草稿'), vltest.est_ver(vltest.est_id('估計己草稿')), '測試：建錯了');
  v_dash := public.admin_dashboard_stats('66000');
  assert (v_dash ->> 'needs_review_estimated')::int = pg_catalog.current_setting('vltest.est_dash_est')::int + 5,
    '刪除的不算：' || v_dash::text;
  -- 估計海邊：位置沒錯之後可以發佈
  perform public.admin_accept_venue_location(v_s, vltest.est_ver(v_s));
  v_res := public.admin_set_venue_status(v_s, vltest.est_ver(v_s), 'published');
  assert v_res ->> 'status' = 'published', '估計海邊：位置沒錯之後可以發佈';
end
$$;

reset role;
rollback;
\o
\echo '✔ 73 估計位置匯入：通過'
