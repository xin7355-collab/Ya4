-- =====================================================================
-- 測試 96：App 內管理模式「改位置」（20261203000013）
--   admin_update_venue_location：查證後修改（verified）／只修正標記（fix）
--   admin_accept_venue_location：位置在行政區界外但沒錯（清掉 needs_review）
--     - 結構：兩支都是 SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入：缺 id、版本號、座標（null、NaN、無限大、超出經緯度、臺灣海峽、境外）、
--       定位方式、修改方式、確認方式（查證後修改要選、只修正標記不能送）、公告網址；檢查先後
--     - PT404：不存在、已刪除、已合併（在版本號之前）；PT409：版本號不符（含連按兩次）
--     - 位置和原本一樣（四捨五入到 6 位後相同）→ PT400；搬到有同名場地的區 → PT409，什麼都沒寫入
--     - 只修正標記：位置、定位方式改了，誤差清成 null；來源、可信度、確認時間不動、不建來源；
--       稽核只記位置、定位方式、版本號
--     - 查證後修改：建來源（現場、官方公告＋網址去頭尾空白）、可信度依確認方式、確認時間＝現在；換區時行政區跟著改
--     - 座標存小數 6 位；名稱、狀態、合法性等其他欄位不變；草稿、已歇業的場地也能改、狀態不變
--     - 行政區：人工指定的不改區；移到區界外 500 公尺內 → 最近的區＋needs_review；移回區界內 → needs_review 清掉
--       （匯入時就標了 needs_review 的，移到區界內也清掉）
--     - 位置沒錯：只清 needs_review（版本 +1、行政區與來源、確認時間都不變、稽核只記 needs_review 與版本號）；
--       不是位置要確認的場地 → PT409；位置和原本一樣不能用改位置清掉（PT400）
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
create function vltest.row_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = p_id
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '改位置測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.loc_' || p_key)::uuid
$$;
-- 建一個場地（預設在東區；類型公有市場；確認時間 200 天前、官方確認）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status default 'published',
                                p_point extensions.geography default 'SRID=4326;POINT(120.69703 24.13733)')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             source_id, verification_level, verified_at)
  values (p_name, p_point, 'pin', p_status, 'public_market', 'public_market', '臺中市東區改位置路1號', '改位置測試管理委員會',
          vltest.src(), 'official_confirmed', pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.loc_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.v(p_key)
$$;
create function vltest.n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.source_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
-- 場地的經緯度（numeric，比對小數 6 位用）
create function vltest.lnglat(p_id uuid) returns numeric[]
language sql stable security definer set search_path = '' as $$
  select array[extensions.st_x(v.location::extensions.geometry)::numeric, extensions.st_y(v.location::extensions.geometry)::numeric]
  from public.venues v where v.id = p_id
$$;
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.ven_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.last_audit(p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = 'venues' and a.row_id = p_row
  order by a.id desc limit 1
$$;
create function vltest.audit_keys(p_row uuid) returns text[]
language sql stable as $$
  select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(vltest.last_audit(p_row) -> 'diff') as k
$$;
-- 呼叫的 SQL（座標用文字傳，才能送 NaN、無限大）
create function vltest.mv_sql(p_id uuid, p_version int, p_lng text, p_lat text, p_loc text, p_mode text,
                              p_method text default null, p_url text default null)
returns text language sql immutable as $$
  select pg_catalog.format(
    'select public.admin_update_venue_location(%L::uuid, %L::int, %L::double precision, %L::double precision, %L, %L, %L, %L)',
    p_id, p_version, p_lng, p_lat, p_loc, p_mode, p_method, p_url)
$$;
create function vltest.ok_sql(p_id uuid, p_version int)
returns text language sql immutable as $$
  select pg_catalog.format('select public.admin_accept_venue_location(%L::uuid, %L::int)', p_id, p_version)
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_loc_error(p_sql text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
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
    if vltest.ven_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入或改到場地', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料
--   東區內一點 E＝(120.69703, 24.13733)（66000020）、西屯區內一點 W＝(120.6267, 24.18305)（66000060）
--   梧棲區外海 200 公尺的一點（區界外 500 公尺內）存在 vltest.loc_coast_lng／lat；
--   同一處外海 700 公尺的一點（超過 500 公尺緩衝）存在 vltest.loc_far_lng／lat
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '改位置測試來源');
do $$
declare
  v_pt extensions.geometry;
  v_far extensions.geometry;
begin
  perform vltest.mk_venue('main', '改位置測試市場');
  perform vltest.mk_venue('draft', '改位置草稿', 'draft');
  perform vltest.mk_venue('closed', '改位置已歇業', 'permanently_closed');
  perform vltest.mk_venue('deleted', '改位置已刪除');
  perform vltest.mk_venue('merge_target', '改位置合併目標');
  perform vltest.mk_venue('merged', '改位置已合併');
  perform vltest.mk_venue('dup_east', '改位置同名市場');
  perform vltest.mk_venue('dup_west', '改位置同名市場', 'published', 'SRID=4326;POINT(120.6267 24.18305)');
  perform vltest.mk_venue('manual', '改位置人工指定區');
  perform vltest.mk_venue('coast', '改位置海邊市場');
  perform vltest.mk_venue('imported', '改位置匯入待確認');

  -- 梧棲區海岸線上離外海某點最近處，再往西（外海）推 200 公尺（做法同 30_venue_triggers）。
  -- 外海點取 (120.40, 24.28)：30 用的 (120.40, 24.27) 推出去的點在梧棲／龍井交界，離龍井區（186 公尺）比梧棲區近；
  -- 這個點離梧棲區 200 公尺、離龍井區約 960 公尺，「最近的區」不會因為邊界的小誤差換成別區
  select extensions.st_project(
           extensions.st_closestpoint(b.boundary, extensions.st_setsrid(extensions.st_makepoint(120.40, 24.28), 4326))::extensions.geography,
           200, radians(270))::extensions.geometry,
         extensions.st_project(
           extensions.st_closestpoint(b.boundary, extensions.st_setsrid(extensions.st_makepoint(120.40, 24.28), 4326))::extensions.geography,
           700, radians(270))::extensions.geometry
    into v_pt, v_far
  from private.admin_area_boundaries b where b.code = '66000140';
  assert not exists (select 1 from private.admin_area_boundaries b
                     where b.level = 'district' and extensions.st_covers(b.boundary, v_pt)), '測試點應在區界外';
  assert not exists (select 1 from private.admin_area_boundaries b
                     where extensions.st_dwithin(b.boundary::extensions.geography, v_far::extensions.geography, 600)),
    '外海 700 公尺的點應離所有縣市、鄉鎮市區界都超過 500 公尺（留 100 公尺餘裕）';
  perform pg_catalog.set_config('vltest.loc_coast_lng', pg_catalog.round(extensions.st_x(v_pt)::numeric, 6)::text, true);
  perform pg_catalog.set_config('vltest.loc_coast_lat', pg_catalog.round(extensions.st_y(v_pt)::numeric, 6)::text, true);
  perform pg_catalog.set_config('vltest.loc_far_lng', pg_catalog.round(extensions.st_x(v_far)::numeric, 6)::text, true);
  perform pg_catalog.set_config('vltest.loc_far_lat', pg_catalog.round(extensions.st_y(v_far)::numeric, 6)::text, true);
end
$$;
-- 特殊狀態（超級使用者直接改；trigger 照常檢查）
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');
update public.venues set district_source = 'manual', district_code = '66000020' where id = vltest.v('manual');
-- 匯入時標了 needs_review（位置在區界內）、有舊的定位誤差、座標比小數 6 位多（外部資料常見）
update public.venues set needs_review = true, location_accuracy_m = 50, location_method = 'import',
                         location = 'SRID=4326;POINT(120.6970304 24.1373296)'
 where id = vltest.v('imported');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn regprocedure;
begin
  foreach v_fn in array array[
    'public.admin_update_venue_location(uuid,integer,double precision,double precision,text,text,text,text)'::regprocedure,
    'public.admin_accept_venue_location(uuid,integer)'::regprocedure
  ] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text || '（函式內再檢查管理員）';
  end loop;
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(vltest.mv_sql(vltest.v('main'), 1, '120.6975', '24.1376', 'pin', 'fix'), '42501', 'anon 改位置');
  perform vltest.expect_error(vltest.ok_sql(vltest.v('main'), 1), '42501', 'anon 位置沒錯');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_loc_error(vltest.mv_sql(vltest.v('main'), 1, '120.6975', '24.1376', 'pin', 'fix'),
    'PT403', '需要管理員權限%', '一般帳號改位置');
  perform vltest.expect_loc_error(vltest.ok_sql(vltest.v('imported'), 1), 'PT403', '需要管理員權限%', '一般帳號位置沒錯');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_loc_error(vltest.mv_sql(vltest.v('main'), 1, '120.6975', '24.1376', 'pin', 'fix'),
    'PT403', '需要管理員權限%', '審核員改位置');
  perform vltest.expect_loc_error(vltest.ok_sql(vltest.v('imported'), 1), 'PT403', '需要管理員權限%', '審核員位置沒錯');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_loc_error(vltest.mv_sql(vltest.v('main'), 1, '120.6975', '24.1376', 'pin', 'fix'),
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員改位置');
  perform vltest.expect_loc_error(vltest.ok_sql(vltest.v('imported'), 1),
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員位置沒錯');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：參數錯誤、找不到、版本號、位置沒變、同區同名
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  m constant uuid := vltest.v('main');
  v_ghost constant uuid := '00000000-0000-4000-8000-0000000000bb';
  v_bad text[];
begin
  -- 改位置：參數錯誤
  perform vltest.expect_loc_error(vltest.mv_sql(null, 1, '120.6975', '24.1376', 'pin', 'fix'), 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_loc_error(vltest.mv_sql(m, null, '120.6975', '24.1376', 'pin', 'fix'), 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 0, '120.6975', '24.1376', 'pin', 'fix'), 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, null, '24.1376', 'pin', 'fix'), 'PT400', '缺少座標%', '缺經度');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', null, 'pin', 'fix'), 'PT400', '缺少座標%', '缺緯度');
  foreach v_bad slice 1 in array array[
    ['NaN', '24.1376'], ['120.6975', 'NaN'], ['Infinity', '24.1376'], ['-Infinity', '24.1376'], ['120.6975', 'Infinity'],
    ['181', '24.1376'], ['120.6975', '91'], ['1e300', '24.1376'],
    ['119.9', '24.0'],      -- 臺灣海峽中間
    ['117.0', '24.0'],      -- 境外
    ['24.1376', '120.6975'] -- 經緯度寫反
  ] loop
    perform vltest.expect_loc_error(vltest.mv_sql(m, 1, v_bad[1], v_bad[2], 'pin', 'fix'),
      'PT400', '座標不在臺灣範圍內%', '座標 (' || v_bad[1] || ', ' || v_bad[2] || ')');
  end loop;
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', null, 'fix'), 'PT400', '定位方式只能是%', '定位方式 null');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'import', 'fix'), 'PT400', '定位方式只能是%', '定位方式 import');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'district_centroid', 'fix'),
    'PT400', '定位方式只能是%', '定位方式 district_centroid');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'PIN', 'fix'), 'PT400', '定位方式只能是%', '定位方式大寫');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', null), 'PT400', '修改方式只能是%', '修改方式 null');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'moved'), 'PT400', '修改方式只能是%', '修改方式 moved');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', ''), 'PT400', '修改方式只能是%', '修改方式空字串');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'verified'),
    'PT400', '確認方式只能是%', '查證後修改沒選確認方式');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'verified', 'email'),
    'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'verified', 'official_notice'),
    'PT400', '選「官方公告」時要附上公告網址', '官方公告沒附網址');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'verified', 'official_notice', 'http://www.taichung.gov.tw/a'),
    'PT400', '公告網址要以 https:// 開頭%', '公告網址不是 https');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'fix', 'phone'),
    'PT400', '只修正標記不算重新確認%', '只修正標記送了確認方式');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'fix', null, 'https://www.taichung.gov.tw/a'),
    'PT400', '只修正標記不算重新確認%', '只修正標記送了公告網址');
  -- 先後順序：id → 版本號 → 座標 → 定位方式 → 修改方式 → 確認方式 → 找場地
  perform vltest.expect_loc_error(vltest.mv_sql(null, 0, 'NaN', null, 'x', 'x'), 'PT400', '缺少場地 id', '順序：缺 id 最先');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 0, 'NaN', null, 'x', 'x'), 'PT400', '缺少版本號%', '順序：版本號先於座標');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '119.9', '24.0', 'x', 'x'), 'PT400', '座標不在臺灣範圍內%', '順序：座標先於定位方式');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'x', 'x'), 'PT400', '定位方式只能是%', '順序：定位方式先於修改方式');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'pin', 'x', 'email'), 'PT400', '修改方式只能是%',
    '順序：修改方式先於確認方式');
  perform vltest.expect_loc_error(vltest.mv_sql(v_ghost, 1, '120.6975', '24.1376', 'pin', 'verified', 'email'),
    'PT400', '確認方式只能是%', '順序：確認方式先於找場地');
  perform vltest.expect_loc_error(vltest.mv_sql(v_ghost, 1, '120.6975', '24.1376', 'pin', 'fix', 'phone'),
    'PT400', '只修正標記不算重新確認%', '順序：只修正標記的確認方式先於找場地');

  -- 改位置：找不到（在版本號之前）、版本號
  perform vltest.expect_loc_error(vltest.mv_sql(v_ghost, 1, '120.6975', '24.1376', 'pin', 'fix'), 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_loc_error(vltest.mv_sql(vltest.v('deleted'), 99, '120.6975', '24.1376', 'pin', 'fix'),
    'PT404', '找不到這個場地%', '已刪除的場地（版本號也不對）');
  perform vltest.expect_loc_error(vltest.mv_sql(vltest.v('merged'), 99, '120.6975', '24.1376', 'pin', 'fix'),
    'PT404', '找不到這個場地%', '已合併的場地（版本號也不對）');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 2, '120.6975', '24.1376', 'pin', 'fix'), 'PT409', '這個場地在你打開之後被改過了%', '版本號不符');

  -- 位置和原本一樣（含四捨五入到 6 位後一樣）
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.69703', '24.13733', 'pin', 'fix'),
    'PT400', '位置和原本一樣，沒有要改的地方', '只修正標記：位置沒變');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6970304', '24.1373296', 'gps', 'fix'),
    'PT400', '位置和原本一樣，沒有要改的地方', '只修正標記：四捨五入後一樣（定位方式不同也一樣）');
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.69703', '24.13733', 'pin', 'verified', 'onsite'),
    'PT400', '位置和原本一樣%請用「確認資料仍正確」', '查證後修改：位置沒變請用仍正確');
  perform vltest.expect_loc_error(vltest.mv_sql(vltest.v('imported'), vltest.ver('imported'), '120.69703', '24.13733', 'pin', 'fix'),
    'PT400', '位置和原本一樣，沒有要改的地方', '舊位置小數超過 6 位：四捨五入後一樣');

  -- 搬到已經有同名場地的區（西屯區有「改位置同名市場」）
  perform vltest.expect_loc_error(vltest.mv_sql(vltest.v('dup_east'), vltest.ver('dup_east'), '120.6267', '24.18305', 'pin', 'verified', 'phone'),
    'PT409', '新位置所在的行政區已經有同名的場地「改位置同名市場」%', '搬到有同名場地的區（來源也不留下）');

  -- 位置沒錯：參數錯誤、找不到、版本號、不是位置要確認的場地
  perform vltest.expect_loc_error(vltest.ok_sql(null, 1), 'PT400', '缺少場地 id', '位置沒錯缺 id');
  perform vltest.expect_loc_error(vltest.ok_sql(m, null), 'PT400', '缺少版本號%', '位置沒錯缺版本號');
  perform vltest.expect_loc_error(vltest.ok_sql(m, 0), 'PT400', '缺少版本號%', '位置沒錯版本號 0');
  perform vltest.expect_loc_error(vltest.ok_sql(v_ghost, 1), 'PT404', '找不到這個場地%', '位置沒錯：不存在的場地');
  perform vltest.expect_loc_error(vltest.ok_sql(vltest.v('deleted'), 99), 'PT404', '找不到這個場地%', '位置沒錯：已刪除');
  perform vltest.expect_loc_error(vltest.ok_sql(vltest.v('merged'), 99), 'PT404', '找不到這個場地%', '位置沒錯：已合併');
  perform vltest.expect_loc_error(vltest.ok_sql(vltest.v('imported'), 99), 'PT409', '這個場地在你打開之後被改過了%', '位置沒錯：版本號不符');
  perform vltest.expect_loc_error(vltest.ok_sql(m, 1), 'PT409', '這個場地的位置不用確認了', '不是位置要確認的場地');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：只修正標記（東區內移一點、用手機定位）
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_before jsonb := vltest.row_of(m);
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
begin
  v_res := public.admin_update_venue_location(m, 1, 120.6975004, 24.1375996, 'gps', 'fix');
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id' and v_res ->> 'name' = '改位置測試市場',
    '回傳場地 id、代碼、名稱';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert (v_res ->> 'lng')::numeric = 120.6975 and (v_res ->> 'lat')::numeric = 24.1376, '座標四捨五入到小數 6 位';
  assert vltest.lnglat(m) = array[120.6975, 24.1376]::numeric[], '存的座標也是小數 6 位';
  assert (v_res ->> 'previous_lng')::numeric = 120.69703 and (v_res ->> 'previous_lat')::numeric = 24.13733, '回傳原本的座標';
  assert v_res ->> 'location_method' = 'gps', '定位方式改成手機定位';
  assert v_res ->> 'district_code' = '66000020' and v_res ->> 'district_name' = '東區'
     and v_res ->> 'previous_district_code' = '66000020' and v_res ->> 'previous_district_name' = '東區'
     and v_res ->> 'district_source' = 'auto' and v_res -> 'needs_review' = 'false'::jsonb, '還在東區、不用確認';
  assert v_res ->> 'source_id' = v_before ->> 'source_id' and v_res ->> 'verification_level' = 'official_confirmed'
     and (v_res ->> 'verified_at')::timestamptz = (v_before ->> 'verified_at')::timestamptz, '來源、可信度、確認時間都是原本的';
  assert vltest.n_sources() = v_n, '只修正標記不建來源';
  v_row := vltest.row_of(m);
  assert v_row -> 'name' = v_before -> 'name' and v_row -> 'status' = v_before -> 'status'
     and v_row -> 'legal_basis' = v_before -> 'legal_basis' and v_row -> 'venue_kind' = v_before -> 'venue_kind'
     and v_row -> 'address' = v_before -> 'address' and v_row -> 'manager_org' = v_before -> 'manager_org'
     and v_row -> 'source_id' = v_before -> 'source_id' and v_row -> 'verified_at' = v_before -> 'verified_at'
     and v_row -> 'verification_level' = v_before -> 'verification_level' and v_row -> 'is_demo' = v_before -> 'is_demo'
     and v_row -> 'deleted_at' = 'null'::jsonb, '名稱、狀態、合法性、類型、地址、管理單位、來源、確認時間、示意旗標不變';
  v_audit := vltest.last_audit(m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  assert vltest.audit_keys(m) = array['location', 'location_method', 'version'],
    '稽核只記位置、定位方式、版本號，實際 ' || pg_catalog.array_to_string(vltest.audit_keys(m), ',');

  -- 連按兩次：第二次版本號不符
  perform vltest.expect_loc_error(vltest.mv_sql(m, 1, '120.6975', '24.1376', 'gps', 'fix'),
    'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：查證後修改（搬到西屯區：現場；再移一點：官方公告）
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_src jsonb;
begin
  v_res := public.admin_update_venue_location(m, 2, 120.6267, 24.18305, 'pin', 'verified', 'onsite');
  assert (v_res ->> 'version')::int = 3, '版本號＋1';
  assert v_res ->> 'district_code' = '66000060' and v_res ->> 'district_name' = '西屯區'
     and v_res ->> 'previous_district_code' = '66000020' and v_res ->> 'previous_district_name' = '東區',
    '搬到西屯區：行政區跟著改，回傳原本的區';
  assert v_res ->> 'location_method' = 'pin', '定位方式改回地圖選點';
  assert v_res ->> 'verification_level' = 'staff_verified', '現場＝近期確認（官方確認降成近期確認：這次是現場確認的）';
  assert (v_res ->> 'verified_at')::timestamptz = pg_catalog.now(), '確認時間＝現在';
  assert vltest.n_sources() = v_n + 1, '建了一個來源';
  v_src := vltest.source_of((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'field_visit' and v_src ->> 'title' = '攤販人生' and v_src -> 'url' = 'null'::jsonb, '現場確認的來源';
  assert (vltest.row_of(m) ->> 'source_id') = v_res ->> 'source_id', '場地的來源換成這次的';
  assert vltest.audit_keys(m) = array['district_code', 'location', 'location_method', 'source_id', 'verification_level',
                                      'verified_at', 'version'],
    '稽核記位置、行政區、定位方式、來源、可信度、確認時間、版本號，實際 ' || pg_catalog.array_to_string(vltest.audit_keys(m), ',');

  v_res := public.admin_update_venue_location(m, 3, 120.62681, 24.18311, 'pin', 'verified', 'official_notice',
                                              '  https://www.taichung.gov.tw/notice/1  ');
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告＝官方確認';
  v_src := vltest.source_of((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'url' = 'https://www.taichung.gov.tw/notice/1'
     and v_src ->> 'title' = 'www.taichung.gov.tw', '官方公告的來源：網址去頭尾空白、標題是主機名稱';
  assert vltest.n_sources() = v_n + 2, '又建了一個來源';
end
$$;

-- ---------------------------------------------------------------------
-- 草稿、已歇業也能改位置（狀態不變）；匯入時標的 needs_review 移到區界內就清掉、誤差清成 null
-- ---------------------------------------------------------------------
do $$
declare
  v_res jsonb;
begin
  -- 只改緯度（經度和原本一樣）也是有改
  v_res := public.admin_update_venue_location(vltest.v('draft'), vltest.ver('draft'), 120.69703, 24.1376, 'pin', 'fix');
  assert vltest.row_of(vltest.v('draft')) ->> 'status' = 'draft', '草稿改位置後還是草稿';
  assert vltest.lnglat(vltest.v('draft')) = array[120.69703, 24.1376]::numeric[], '只改緯度：存的是新位置';
  v_res := public.admin_update_venue_location(vltest.v('closed'), vltest.ver('closed'), 120.6975, 24.1376, 'pin', 'fix');
  assert vltest.row_of(vltest.v('closed')) ->> 'status' = 'permanently_closed', '已歇業改位置後還是已歇業';

  v_res := public.admin_update_venue_location(vltest.v('imported'), vltest.ver('imported'), 120.6975, 24.1376, 'gps', 'fix');
  assert v_res -> 'needs_review' = 'false'::jsonb and v_res ->> 'district_source' = 'auto', '匯入標的位置要確認：移到區界內就清掉';
  assert vltest.row_of(vltest.v('imported')) -> 'location_accuracy_m' = 'null'::jsonb, '舊的定位誤差清成 null';
  assert vltest.audit_keys(vltest.v('imported')) = array['location', 'location_accuracy_m', 'location_method', 'needs_review', 'version'],
    '稽核記位置、誤差、定位方式、位置要確認、版本號，實際 ' || pg_catalog.array_to_string(vltest.audit_keys(vltest.v('imported')), ',');
end
$$;

-- ---------------------------------------------------------------------
-- 行政區：人工指定的不改區
-- ---------------------------------------------------------------------
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_update_venue_location(vltest.v('manual'), vltest.ver('manual'), 120.6267, 24.18305, 'pin', 'fix');
  assert v_res ->> 'district_code' = '66000020' and v_res ->> 'district_source' = 'manual',
    '人工指定行政區的場地：移到西屯區的座標也不改區';
  assert v_res -> 'needs_review' = 'false'::jsonb, '人工指定的不用確認';
end
$$;

-- ---------------------------------------------------------------------
-- 區界外：移到外海 200 公尺 → 最近的區＋位置要確認；位置沒錯 → 清掉；移回區界內也清掉
-- ---------------------------------------------------------------------
do $$
declare
  c constant uuid := vltest.v('coast');
  v_lng constant numeric := pg_catalog.current_setting('vltest.loc_coast_lng')::numeric;
  v_lat constant numeric := pg_catalog.current_setting('vltest.loc_coast_lat')::numeric;
  v_far_lng constant text := pg_catalog.current_setting('vltest.loc_far_lng');
  v_far_lat constant text := pg_catalog.current_setting('vltest.loc_far_lat');
  v_res jsonb;
  v_before jsonb;
  v_ver int;
  v_n bigint;
begin
  -- 超過 500 公尺：和臺灣海峽中間一樣請他重新選（緩衝和行政區 trigger 一樣是 500 公尺，不會掉到 trigger 的錯誤）
  perform vltest.expect_loc_error(vltest.mv_sql(c, vltest.ver('coast'), v_far_lng, v_far_lat, 'gps', 'fix'),
    'PT400', '座標不在臺灣範圍內%', '區界外 700 公尺');

  v_res := public.admin_update_venue_location(c, vltest.ver('coast'), v_lng::double precision, v_lat::double precision, 'gps', 'fix');
  assert v_res ->> 'district_source' = 'nearest' and v_res -> 'needs_review' = 'true'::jsonb,
    '區界外 500 公尺內：歸到最近的區並標位置要確認';
  assert v_res ->> 'district_code' = '66000140' and v_res ->> 'district_name' = '梧棲區', '最近的區是梧棲區';

  -- 位置和原本一樣：不能用改位置清掉（要用「位置沒錯」）
  perform vltest.expect_loc_error(vltest.mv_sql(c, vltest.ver('coast'), v_lng::text, v_lat::text, 'gps', 'fix'),
    'PT400', '位置和原本一樣，沒有要改的地方', '區界外的位置沒變：改位置擋下');

  -- 位置沒錯
  v_before := vltest.row_of(c);
  v_ver := vltest.ver('coast');
  v_n := vltest.n_sources();
  v_res := public.admin_accept_venue_location(c, v_ver);
  assert v_res ->> 'id' = c::text and v_res ->> 'short_id' = v_before ->> 'short_id' and v_res ->> 'name' = '改位置海邊市場',
    '位置沒錯：回傳場地 id、代碼、名稱';
  assert (v_res ->> 'version')::int = v_ver + 1, '位置沒錯：版本號＋1';
  assert v_res -> 'needs_review' = 'false'::jsonb and v_res ->> 'district_source' = 'nearest'
     and v_res ->> 'district_code' = '66000140' and v_res ->> 'district_name' = '梧棲區', '清掉位置要確認，行政區不變（還是最近的區）';
  assert (v_res ->> 'lng')::numeric = v_lng and (v_res ->> 'lat')::numeric = v_lat, '位置不變';
  assert vltest.row_of(c) -> 'source_id' = v_before -> 'source_id' and vltest.row_of(c) -> 'verified_at' = v_before -> 'verified_at'
     and vltest.row_of(c) -> 'verification_level' = v_before -> 'verification_level' and vltest.n_sources() = v_n,
    '位置沒錯不建來源、不改可信度與確認時間';
  assert vltest.audit_keys(c) = array['needs_review', 'version'],
    '稽核只記位置要確認與版本號，實際 ' || pg_catalog.array_to_string(vltest.audit_keys(c), ',');
  perform vltest.expect_loc_error(vltest.ok_sql(c, v_ver), 'PT409', '這個場地在你打開之後被改過了%', '位置沒錯連按兩次');
  perform vltest.expect_loc_error(vltest.ok_sql(c, v_ver + 1), 'PT409', '這個場地的位置不用確認了', '已經按過位置沒錯');

  -- 再移到區界外（又標位置要確認），再移回東區 → 清掉
  v_res := public.admin_update_venue_location(c, vltest.ver('coast'), (v_lng - 0.0005)::double precision, v_lat::double precision, 'pin', 'fix');
  assert v_res -> 'needs_review' = 'true'::jsonb, '又移到區界外：再標位置要確認';
  v_res := public.admin_update_venue_location(c, vltest.ver('coast'), 120.6975, 24.1376, 'pin', 'verified', 'phone');
  assert v_res -> 'needs_review' = 'false'::jsonb and v_res ->> 'district_source' = 'auto' and v_res ->> 'district_code' = '66000020',
    '移回東區：自動判定、不用確認';
  assert v_res ->> 'previous_district_code' = '66000140' and v_res ->> 'previous_district_name' = '梧棲區', '回傳原本的區（梧棲區）';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- anon：看得到新位置與行政區
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select array[c.lng::numeric, c.lat::numeric] from public.v_venue_cards c where c.id = vltest.v('main'))
         = array[120.62681, 24.18311]::numeric[], 'anon 讀到新的位置';
  assert (select c.district_name from public.v_venue_cards c where c.id = vltest.v('main')) = '西屯區', 'anon 讀到新的行政區';
end
$$;
reset role;

rollback;
\o
