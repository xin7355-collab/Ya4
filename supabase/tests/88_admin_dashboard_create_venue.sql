-- =====================================================================
-- 測試 88：App 內管理模式第一批（20261203000001）
--   新增場地 admin_create_venue
--     - anon 不能執行（42501）；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403
--     - 表單以外的欄位（is_demo、可信度、來源、行政區…）送不進來；名稱、座標、類型、狀態、確認方式、
--       公告網址（只收 https、不帶帳號密碼）不合 → PT400，而且什麼都沒寫入（來源也沒有）
--     - 座標在海上 500～1000 公尺：行政區 trigger 不收，這裡先擋成 PT400「重新選擇位置」
--     - 合法性未查證也可以直接發佈（20261212000002，ADR-0021）；可信度由確認方式決定（官方公告 → 官方確認，電話／現場 → 本站確認）
--     - 來源同時建立（現場 → field_visit「攤販人生」，官方公告 → organizer_notice、標題是網址主機）
--     - 同一區同名（台／臺視為相同）→ PT409，先建立的來源也一起退回
--     - 稽核紀錄的操作者是管理員本人
--   管理首頁 admin_dashboard_stats
--     - 權限同上；縣市代碼不存在 → PT404
--     - 以「差值」驗證：發佈／草稿／上線門檻分母（合法性已查證）／三項 30 天內確認／待更新數／
--       需確認行政區／示意資料／最近匯入／縣市範圍／軟刪除不算
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 計數與讀整列，讓「什麼都沒寫入」的檢查不受讀取權限影響
create function vltest.n(p_table text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v bigint;
begin
  execute pg_catalog.format('select pg_catalog.count(*) from %s', p_table) into v;
  return v;
end
$$;
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.audit_actors(p_table text, p_row uuid) returns uuid[]
language sql security definer set search_path = '' as $$
  select pg_catalog.array_agg(distinct a.actor_id) from private.audit_log a
  where a.table_name = p_table and a.row_id = p_row
$$;
-- 新增場地失敗時一併檢查錯誤碼與訊息（vltest.expect_error 只看錯誤碼）
create function vltest.expect_create_error(p_venue jsonb, p_method text, p_url text,
                                           p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_create_venue(p_venue, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- 測試座標由目前的行政區界算出來（不寫死，圖資更新也成立）：梧棲外海 y = 24.25 往陸地走
--   gap：離縣市界 500～1000 公尺（admin_upsert_venue 會收、行政區 trigger 不收）
--   near：離岸 500 公尺內但不在任何鄉鎮市區內（trigger 指定最近的區並標 needs_review）
do $$
declare
  v_gap numeric;
  v_near numeric;
begin
  select pg_catalog.min(x) into v_gap
  from pg_catalog.generate_series(120.40::numeric, 120.53, 0.0005) x
  where private.point_in_taiwan(x, 24.25, 1000) and not private.point_in_taiwan(x, 24.25, 500);
  select pg_catalog.min(x) into v_near
  from pg_catalog.generate_series(120.40::numeric, 120.53, 0.0005) x
  where private.point_in_taiwan(x, 24.25, 300)
    and not exists (select 1 from private.admin_area_boundaries b
                    where b.level = 'district'
                      and extensions.st_covers(b.boundary, extensions.st_setsrid(extensions.st_makepoint(x, 24.25), 4326)));
  assert v_gap is not null and v_near is not null, '找不到梧棲外海的測試座標（行政區界資料變了？）';
  perform pg_catalog.set_config('vltest.gap_lng', v_gap::text, true);
  perform pg_catalog.set_config('vltest.near_lng', v_near::text, true);
end
$$;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
begin
  assert pg_catalog.to_regprocedure('public.admin_create_venue(jsonb,text,text)') is not null, 'admin_create_venue 簽章';
  assert pg_catalog.to_regprocedure('public.admin_dashboard_stats(text)') is not null, 'admin_dashboard_stats 簽章';
  assert (select p.prosecdef from pg_proc p where p.oid = 'public.admin_create_venue(jsonb,text,text)'::regprocedure),
    'admin_create_venue 是 SECURITY DEFINER';
  assert (select p.provolatile = 's' from pg_proc p where p.oid = 'public.admin_dashboard_stats(text)'::regprocedure),
    'admin_dashboard_stats 是 stable（只讀）';
  assert not has_function_privilege('anon', 'public.admin_create_venue(jsonb,text,text)', 'execute'), 'anon 不可執行新增場地';
  assert not has_function_privilege('anon', 'public.admin_dashboard_stats(text)', 'execute'), 'anon 不可讀管理首頁';
  assert has_function_privilege('authenticated', 'public.admin_create_venue(jsonb,text,text)', 'execute'),
    'authenticated 可呼叫新增場地（函式內再檢查管理員）';
  assert has_function_privilege('authenticated', 'public.admin_dashboard_stats(text)', 'execute'),
    'authenticated 可呼叫管理首頁（函式內再檢查管理員）';
  assert not has_function_privilege('authenticated', 'private.create_staff_source(text,text)', 'execute'),
    'authenticated 不可直接建立來源';
  assert not has_function_privilege('anon', 'private.create_staff_source(text,text)', 'execute'), 'anon 不可直接建立來源';
end
$$;

-- anon：連執行權都沒有
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error($q$select public.admin_create_venue('{"name":"匿名","lng":120.69786,"lat":24.13716}', 'onsite')$q$,
    '42501', 'anon 新增場地');
  perform vltest.expect_error($q$select public.admin_dashboard_stats()$q$, '42501', 'anon 管理首頁');
end
$$;
reset role;

-- 一般帳號（即使 aal2）、審核員（aal2）、管理員只有 aal1 → PT403，什麼都沒寫入
select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_create_venue('{"name":"一般帳號","lng":120.69786,"lat":24.13716}', 'onsite')$q$,
    'PT403', '一般帳號新增場地');
  perform vltest.expect_error($q$select public.admin_dashboard_stats()$q$, 'PT403', '一般帳號管理首頁');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_create_venue('{"name":"審核員","lng":120.69786,"lat":24.13716}', 'onsite')$q$,
    'PT403', '審核員新增場地');
  perform vltest.expect_error($q$select public.admin_dashboard_stats()$q$, 'PT403', '審核員管理首頁');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select public.admin_create_venue('{"name":"沒有兩步驟","lng":120.69786,"lat":24.13716}', 'onsite')$q$,
    'PT403', 'aal1 管理員新增場地');
  perform vltest.expect_error($q$select public.admin_dashboard_stats()$q$, 'PT403', 'aal1 管理員管理首頁');
  assert vltest.n('public.venues where name in (''一般帳號'', ''審核員'', ''沒有兩步驟'', ''匿名'')') = 0,
    '被拒的呼叫不應留下場地';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增場地：參數錯誤 → PT400，什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_ok constant jsonb := '{"name":"參數測試市場","lng":120.69786,"lat":24.13716}';
  v_sources bigint := vltest.n('public.data_sources');
  v_venues bigint := vltest.n('public.venues');
  v_audit bigint := vltest.n('private.audit_log');
  v_case record;
begin
  for v_case in
    select * from (values
      -- 不是物件
      (null::jsonb, 'onsite', null::text, '場地資料必須是 JSON 物件', 'null'),
      ('[]'::jsonb, 'onsite', null, '場地資料必須是 JSON 物件', '陣列'),
      ('"市場"'::jsonb, 'onsite', null, '場地資料必須是 JSON 物件', '字串'),
      -- 表單以外的欄位送不進來（伺服器決定可信度、來源、示意旗標、行政區）
      (v_ok || '{"is_demo":true}', 'onsite', null, '不允許的欄位：is_demo', '示意旗標'),
      (v_ok || '{"verification_level":"official_confirmed"}', 'onsite', null, '不允許的欄位：verification_level', '可信度'),
      (v_ok || '{"verified_at":"2020-01-01T00:00:00Z"}', 'onsite', null, '不允許的欄位：verified_at', '驗證時間'),
      (v_ok || '{"source_id":"aaaaaaaa-0000-4000-8000-000000000001"}', 'onsite', null, '不允許的欄位：source_id', '來源'),
      (v_ok || '{"id":"88888888-0000-4000-8000-000000000001"}', 'onsite', null, '不允許的欄位：id', '指定 id（會變成修改）'),
      (v_ok || '{"district_code":"66000010","needs_review":false}', 'onsite', null,
        '不允許的欄位：district_code, needs_review', '行政區'),
      -- 名稱、地址、管理單位長度
      (v_ok - 'name', 'onsite', null, '場地名稱要 1 到 100 個字', '沒有名稱'),
      (v_ok || '{"name":"   "}', 'onsite', null, '場地名稱要 1 到 100 個字', '空白名稱'),
      (v_ok || pg_catalog.jsonb_build_object('name', pg_catalog.repeat('攤', 101)), 'onsite', null,
        '場地名稱要 1 到 100 個字', '名稱 101 字'),
      (v_ok || pg_catalog.jsonb_build_object('address', pg_catalog.repeat('路', 201)), 'onsite', null,
        '地址最多 200 字%', '地址 201 字'),
      (v_ok || pg_catalog.jsonb_build_object('manager_org', pg_catalog.repeat('處', 101)), 'onsite', null,
        '地址最多 200 字、管理單位最多 100 字', '管理單位 101 字'),
      -- 座標
      (v_ok - 'lat', 'onsite', null, '座標（lng、lat）必須是數字', '沒有緯度'),
      (v_ok || '{"lng":"120.69786"}', 'onsite', null, '座標（lng、lat）必須是數字', '經度是字串'),
      (v_ok || '{"lat":null}', 'onsite', null, '座標（lng、lat）必須是數字', '緯度 null'),
      (v_ok || '{"lng":1e400}', 'onsite', null, '座標不在臺灣範圍內，請重新選擇位置', '極大數字（不可變成溢位錯誤）'),
      (v_ok || '{"lng":139.69,"lat":35.68}', 'onsite', null, '座標不在臺灣範圍內，請重新選擇位置', '東京'),
      (v_ok || '{"lng":121.0,"lat":22.0}', 'onsite', null, '座標不在臺灣範圍內，請重新選擇位置', '臺灣外海'),
      (v_ok || pg_catalog.jsonb_build_object('lng', pg_catalog.current_setting('vltest.gap_lng')::numeric, 'lat', 24.25),
        'onsite', null, '座標不在臺灣範圍內，請重新選擇位置', '離岸 500～1000 公尺（行政區 trigger 不收）'),
      -- 類型、合法性、定位方式、狀態
      (v_ok || '{"venue_kind":"morning_market"}', 'onsite', null, '不認得的場地類型：morning_market', '早市是時段不是類型'),
      (v_ok || '{"legal_basis":"maybe"}', 'onsite', null, '不認得的合法性依據：maybe', '合法性'),
      (v_ok || '{"location_method":"geocode"}', 'onsite', null, '定位方式只能是%', '地址轉座標不是表單選項'),
      (v_ok || '{"status":"merged"}', 'onsite', null, '新增的場地只能存草稿（draft）或發佈（published）', '狀態 merged'),
      (v_ok || '{"status":"temporarily_closed"}', 'onsite', null, '新增的場地只能存草稿%', '狀態暫停營業'),
      -- 確認方式與公告網址
      (v_ok, 'email', null, '確認方式只能是%', '確認方式 email'),
      (v_ok, null, null, '確認方式只能是%', '沒有確認方式'),
      (v_ok, 'official_notice', null, '選「官方公告」時要附上公告網址', '官方公告沒附網址'),
      (v_ok, 'official_notice', '   ', '選「官方公告」時要附上公告網址', '官方公告網址空白'),
      (v_ok, 'official_notice', 'javascript:alert(1)', '公告網址要以 https:// 開頭%', 'javascript 網址'),
      (v_ok, 'official_notice', 'http://www.taichung.gov.tw/', '公告網址要以 https:// 開頭%', 'http 網址'),
      (v_ok, 'official_notice', 'https://', '公告網址要以 https:// 開頭%', '沒有主機'),
      (v_ok, 'official_notice', 'https://:443/x', '公告網址要以 https:// 開頭%', '主機空白'),
      (v_ok, 'official_notice', 'https://www.taichung.gov.tw/a b', '公告網址要以 https:// 開頭%', '網址有空白'),
      (v_ok, 'official_notice', E'https://www.taichung.gov.tw/\n', '公告網址要以 https:// 開頭%', '網址有換行'),
      (v_ok, 'official_notice', 'https://admin:pw@www.taichung.gov.tw/', '公告網址要以 https:// 開頭%', '網址帶帳號密碼'),
      (v_ok, 'official_notice', 'https://www.taichung.gov.tw/' || pg_catalog.repeat('a', 2021),
        '公告網址要以 https:// 開頭%', '網址 2049 字'),
      (v_ok, 'phone', 'ftp://example.com/', '公告網址要以 https:// 開頭%', '電話確認也檢查附上的網址')
    ) as t(venue, method, url, msg, label)
  loop
    perform vltest.expect_create_error(v_case.venue, v_case.method, v_case.url, 'PT400', v_case.msg, v_case.label);
  end loop;

  assert vltest.n('public.data_sources') = v_sources, '參數錯誤不應留下來源';
  assert vltest.n('public.venues') = v_venues, '參數錯誤不應留下場地';
  assert vltest.n('private.audit_log') = v_audit, '參數錯誤不應留下稽核紀錄';
end
$$;

-- ---------------------------------------------------------------------
-- 新增場地：成功
-- ---------------------------------------------------------------------
do $$
declare
  v_res jsonb;
  v_venue jsonb;
  v_src jsonb;
  v_id uuid;
  v_sources bigint;
  v_name100 text := pg_catalog.repeat('攤', 100);
begin
  -- 1) 草稿＋現場確認，其他欄位用預設值；名稱前後空白會去掉
  v_res := public.admin_create_venue('{"name":"  台中測試東區市場 ","lng":120.69786,"lat":24.13716,"address":"  ","manager_org":""}',
                                     'onsite');
  v_id := (v_res ->> 'id')::uuid;
  assert (v_res ->> 'created')::boolean, '回傳 created = true：' || v_res::text;
  assert v_res ->> 'status' = 'draft', '沒指定狀態 → 草稿';
  assert v_res ->> 'name' = '台中測試東區市場', '回傳去掉空白的名稱：' || v_res::text;
  assert v_res ->> 'district_code' = '66000020' and v_res ->> 'district_name' = '東區', '自動判定為臺中市東區：' || v_res::text;
  assert not (v_res ->> 'needs_review')::boolean and v_res ->> 'district_source' = 'auto', '落在區內，不需要確認';
  assert v_res ->> 'short_id' is not null and (v_res ->> 'version')::int = 1, '回傳短代碼與版本';

  v_venue := vltest.row_of('public.venues', v_id);
  assert v_venue ->> 'name' = '台中測試東區市場', '存去掉空白的名稱';
  assert not (v_venue ->> 'is_demo')::boolean, '不是示意資料';
  assert v_venue ->> 'verification_level' = 'staff_verified', '現場確認 → 本站確認';
  assert (v_venue ->> 'verified_at')::timestamptz = pg_catalog.now(), '驗證時間＝現在';
  assert v_venue ->> 'venue_kind' = 'other' and v_venue ->> 'legal_basis' = 'unknown', '類型、合法性預設值';
  assert v_venue ->> 'location_method' = 'pin', '定位方式預設地圖選點';
  assert v_venue ->> 'address' is null and v_venue ->> 'manager_org' is null, '空白的地址、管理單位存成 null';
  assert (v_venue ->> 'source_id')::uuid = (v_res ->> 'source_id')::uuid, '場地的來源就是同時建立的來源';
  assert (select pg_catalog.abs(extensions.st_x(v.location::extensions.geometry) - 120.69786) < 1e-9
             and pg_catalog.abs(extensions.st_y(v.location::extensions.geometry) - 24.13716) < 1e-9
          from public.venues v where v.id = v_id), '座標照送出的值存';

  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'field_visit', '現場 → field_visit：' || v_src::text;
  assert v_src ->> 'title' = '攤販人生' and v_src ->> 'publisher' = '攤販人生', '本站確認的來源標題';
  assert v_src ->> 'url' is null and v_src ->> 'license' = 'fact_only', '沒有網址、只引用事實';
  assert (v_src ->> 'created_by')::uuid = vltest.admin_id(), '來源建立者是管理員';
  assert (v_src ->> 'retrieved_at')::timestamptz = pg_catalog.now(), '來源取得時間＝現在';

  assert vltest.audit_actors('venues', v_id) = array[vltest.admin_id()], '場地稽核紀錄的操作者是管理員';
  assert vltest.audit_actors('data_sources', (v_res ->> 'source_id')::uuid) = array[vltest.admin_id()],
    '來源稽核紀錄的操作者是管理員';

  -- 2) 發佈＋官方公告：可信度官方確認、來源標題是網址主機（小寫）、手機定位
  v_res := public.admin_create_venue(
    '{"name":"臺中測試第二市場","venue_kind":"public_market","legal_basis":"public_market","lng":120.68178,"lat":24.13955,'
    '"address":" 臺中市中區測試路 1 號 ","manager_org":"臺中市政府經濟發展局","status":"published","location_method":"gps"}',
    'official_notice', ' https://WWW.Taichung.gov.tw:443/notice?id=1#top ');
  v_id := (v_res ->> 'id')::uuid;
  assert v_res ->> 'status' = 'published' and v_res ->> 'district_name' = '中區', '發佈到中區：' || v_res::text;
  v_venue := vltest.row_of('public.venues', v_id);
  assert v_venue ->> 'verification_level' = 'official_confirmed', '官方公告 → 官方確認';
  assert v_venue ->> 'venue_kind' = 'public_market' and v_venue ->> 'legal_basis' = 'public_market', '類型與合法性照填';
  assert v_venue ->> 'location_method' = 'gps', '手機定位';
  assert v_venue ->> 'address' = '臺中市中區測試路 1 號', '地址去掉前後空白';
  assert v_venue ->> 'manager_org' = '臺中市政府經濟發展局', '管理單位';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice', '官方公告 → organizer_notice';
  assert v_src ->> 'title' = 'www.taichung.gov.tw', '標題是網址主機（小寫、不含連接埠）：' || (v_src ->> 'title');
  assert v_src ->> 'publisher' is null, '官方公告不填發布者（不猜機關名稱）';
  assert v_src ->> 'url' = 'https://WWW.Taichung.gov.tw:443/notice?id=1#top', '網址去掉前後空白後原樣保存';

  -- 3) 電話確認＋名稱剛好 100 字（邊界）
  v_res := public.admin_create_venue(pg_catalog.jsonb_build_object('name', v_name100, 'lng', 120.52331, 'lat', 24.25303), 'phone');
  assert v_res ->> 'district_code' = '66000140', '梧棲區：' || v_res::text;
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'phone_call' and v_src ->> 'title' = '攤販人生', '電話 → phone_call';
  assert vltest.row_of('public.venues', (v_res ->> 'id')::uuid) ->> 'verification_level' = 'staff_verified', '電話 → 本站確認';

  -- 3b) 發佈＋合法性未查證（20261212000002 起可以）：狀態是已發佈、合法性維持未查證
  v_res := public.admin_create_venue(
    '{"name":"臺中測試未查證夜市","venue_kind":"night_market","legal_basis":"unknown","lng":120.52331,"lat":24.25303,'
    '"status":"published"}', 'onsite');
  assert v_res ->> 'status' = 'published', '未查證也可以直接發佈：' || v_res::text;
  v_venue := vltest.row_of('public.venues', (v_res ->> 'id')::uuid);
  assert v_venue ->> 'status' = 'published' and v_venue ->> 'legal_basis' = 'unknown', '存成已發佈＋合法性未查證';
  -- 沒填合法性也一樣（預設未查證）
  v_res := public.admin_create_venue('{"name":"臺中測試沒填合法性","lng":120.52331,"lat":24.25303,"status":"published"}', 'phone');
  assert v_res ->> 'status' = 'published'
     and vltest.row_of('public.venues', (v_res ->> 'id')::uuid) ->> 'legal_basis' = 'unknown', '沒填合法性也可以發佈';

  -- 4) 同一區同名（台／臺、前後空白都視為相同）→ PT409，來源也退回
  v_sources := vltest.n('public.data_sources');
  perform vltest.expect_create_error('{"name":" 臺中測試東區市場","lng":120.6979,"lat":24.1372}', 'official_notice',
    'https://www.taichung.gov.tw/x', 'PT409', '同一區已經有同名的場地「臺中測試東區市場」%', '同區同名');
  assert vltest.n('public.data_sources') = v_sources, '重複時不應留下來源';
  -- 草稿也算重複（避免同一個地點建兩次）
  perform vltest.expect_create_error('{"name":"臺中測試第二市場","lng":120.6818,"lat":24.1396}', 'onsite', null,
    'PT409', '同一區已經有同名的場地%', '已發佈的同名');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理首頁：以差值驗證每個數字
-- ---------------------------------------------------------------------
-- 基準
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s jsonb := public.admin_dashboard_stats();
begin
  assert v_s ->> 'county_code' = '66000', '預設臺中市';
  assert v_s -> 'targets' = '{"venues":150,"complete_ratio":0.8,"window_days":30}'::jsonb, '上線門檻（APP_SPEC §2.4）：' || (v_s -> 'targets')::text;
  assert (v_s ->> 'as_of')::timestamptz = pg_catalog.now(), 'as_of＝查詢時間';
  assert v_s ?& array['published', 'published_unknown_legal', 'target_venues', 'complete_fresh', 'with_source',
                      'drafts', 'needs_review', 'demo_venues', 'to_update', 'latest_import'], '欄位齊全：' || v_s::text;
  assert v_s -> 'to_update' ?& array['venue_core', 'venue_session', 'stall_fee', 'recruitment', 'total'], '待更新數分四類';
  assert (v_s ->> 'demo_venues')::bigint = vltest.n('public.venues where is_demo and deleted_at is null'),
    '示意資料筆數（全資料庫）';
  -- 示意場地不算進任何門檻數字：新增一筆臺中已發佈的示意場地後只有 demo_venues 變
  perform pg_catalog.set_config('vltest.s0', v_s::text, true);
end
$$;
reset role;

insert into public.venues (name, location, location_method, status, legal_basis, is_demo, verification_level, verified_at)
values ('【示意】首頁統計測試', 'SRID=4326;POINT(120.69 24.14)', 'pin', 'published', 'public_market', true, 'staff_verified', now());

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s0 jsonb := pg_catalog.current_setting('vltest.s0')::jsonb;
  v_s jsonb;
  v_pub uuid;
  v_draft uuid;
  v_near jsonb;
begin
  v_s := public.admin_dashboard_stats();
  assert (v_s ->> 'demo_venues')::int = (v_s0 ->> 'demo_venues')::int + 1, '示意場地 +1';
  assert v_s - 'demo_venues' - 'as_of' = v_s0 - 'demo_venues' - 'as_of', '示意場地不影響其他數字：' || v_s::text;

  -- 已發佈＋合法性已查證（門檻分母 +1、有來源 +1）、草稿 +1、離岸 500 公尺內（需確認行政區 +1）
  v_pub := (public.admin_create_venue('{"name":"首頁測試公有市場","venue_kind":"public_market","legal_basis":"public_market",'
                                      '"lng":120.69786,"lat":24.13716,"status":"published"}',
                                      'official_notice', 'https://www.taichung.gov.tw/') ->> 'id')::uuid;
  v_draft := (public.admin_create_venue('{"name":"首頁測試草稿","lng":120.68178,"lat":24.13955}', 'onsite') ->> 'id')::uuid;
  v_near := public.admin_create_venue(
    pg_catalog.jsonb_build_object('name', '首頁測試海邊市集', 'lng', pg_catalog.current_setting('vltest.near_lng')::numeric, 'lat', 24.25),
    'onsite');
  assert (v_near ->> 'needs_review')::boolean and v_near ->> 'district_source' = 'nearest'
         and v_near ->> 'district_code' = '66000140', '離岸 500 公尺內 → 指定最近的區（梧棲）並標需確認：' || v_near::text;

  v_s := public.admin_dashboard_stats();
  assert (v_s ->> 'published')::int = (v_s0 ->> 'published')::int + 1, '已發佈 +1';
  assert (v_s ->> 'target_venues')::int = (v_s0 ->> 'target_venues')::int + 1, '門檻分母 +1';
  assert (v_s ->> 'with_source')::int = (v_s0 ->> 'with_source')::int + 1, '有來源 +1';
  assert (v_s ->> 'drafts')::int = (v_s0 ->> 'drafts')::int + 2, '草稿 +2';
  assert (v_s ->> 'needs_review')::int = (v_s0 ->> 'needs_review')::int + 1, '需確認行政區 +1';
  assert (v_s ->> 'complete_fresh')::int = (v_s0 ->> 'complete_fresh')::int, '還沒有時段、攤費、招商 → 不算完整';
  assert v_s -> 'to_update' = v_s0 -> 'to_update', '剛確認過的場地不在待更新：' || (v_s -> 'to_update')::text;
  assert (v_s ->> 'published_unknown_legal')::int = (v_s0 ->> 'published_unknown_legal')::int, '合法性未查證的發佈數不變';

  -- admin_upsert_venue（Dashboard／匯入用）仍可發佈合法性未查證的場地：首頁要把它列出來，但不算門檻分母
  perform public.admin_upsert_venue('{"name":"首頁測試未查證","lng":120.69,"lat":24.14,"status":"published","is_demo":false}');
  v_s := public.admin_dashboard_stats();
  assert (v_s ->> 'published')::int = (v_s0 ->> 'published')::int + 2, '已發佈 +2';
  assert (v_s ->> 'published_unknown_legal')::int = (v_s0 ->> 'published_unknown_legal')::int + 1, '合法性未查證的發佈 +1';
  assert (v_s ->> 'target_venues')::int = (v_s0 ->> 'target_venues')::int + 1, '未查證不算門檻分母';
  assert (v_s -> 'to_update' ->> 'venue_core')::int = (v_s0 -> 'to_update' ->> 'venue_core')::int + 1,
    '從沒確認過（verified_at 空）的已發佈場地要更新';

  -- 軟刪除的草稿不算
  perform public.admin_upsert_venue(pg_catalog.jsonb_build_object('id', v_draft, 'deleted_at', pg_catalog.now(), 'deleted_reason', '測試'));
  v_s := public.admin_dashboard_stats();
  assert (v_s ->> 'drafts')::int = (v_s0 ->> 'drafts')::int + 1, '軟刪除後草稿只剩 +1';

  perform pg_catalog.set_config('vltest.pub_id', v_pub::text, true);
end
$$;
reset role;

-- 三項事實都在 30 天內確認 → 完整 +1
insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, source_id, verification_level, verified_at)
select v.id, 'morning_market', '{"kind":"weekly","byday":[1,2,3,4,5,6,7]}', '06:00', '12:00', v.source_id, 'official_confirmed', now()
from public.venues v where v.id = current_setting('vltest.pub_id')::uuid;
insert into public.stall_fee_plans (venue_id, plan_label, source_id, verification_level, verified_at)
select v.id, '一般攤位', v.source_id, 'official_confirmed', now()
from public.venues v where v.id = current_setting('vltest.pub_id')::uuid;
insert into public.recruitments (venue_id, status, source_id, verification_level, verified_at)
select v.id, 'open', v.source_id, 'official_confirmed', now()
from public.venues v where v.id = current_setting('vltest.pub_id')::uuid;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s0 jsonb := pg_catalog.current_setting('vltest.s0')::jsonb;
  v_s jsonb := public.admin_dashboard_stats();
begin
  assert (v_s ->> 'complete_fresh')::int = (v_s0 ->> 'complete_fresh')::int + 1, '三項都在 30 天內確認 → 完整 +1：' || v_s::text;
  assert (v_s -> 'to_update' ->> 'total')::int = (v_s0 -> 'to_update' ->> 'total')::int + 1,
    '只有「首頁測試未查證」要更新：' || (v_s -> 'to_update')::text;
end
$$;
reset role;

-- 招商 31 天前確認：不算完整，招商待更新 +1（招商 14 天就老化）
update public.recruitments set verified_at = now() - interval '31 days'
where venue_id = current_setting('vltest.pub_id')::uuid;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s0 jsonb := pg_catalog.current_setting('vltest.s0')::jsonb;
  v_s jsonb := public.admin_dashboard_stats();
begin
  assert (v_s ->> 'complete_fresh')::int = (v_s0 ->> 'complete_fresh')::int, '招商超過 30 天 → 不算完整';
  assert (v_s -> 'to_update' ->> 'recruitment')::int = (v_s0 -> 'to_update' ->> 'recruitment')::int + 1, '招商待更新 +1';
end
$$;
reset role;

-- 招商 13 天前確認（還新鮮）、但攤費方案昨天以前就結束了 → 不算完整；攤費過期的方案也不列入待更新
update public.recruitments set verified_at = now() - interval '13 days'
where venue_id = current_setting('vltest.pub_id')::uuid;
update public.stall_fee_plans
set valid_during = daterange(public.taipei_today() - 60, public.taipei_today()), verified_at = now() - interval '40 days'
where venue_id = current_setting('vltest.pub_id')::uuid;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s0 jsonb := pg_catalog.current_setting('vltest.s0')::jsonb;
  v_s jsonb := public.admin_dashboard_stats();
begin
  assert (v_s ->> 'complete_fresh')::int = (v_s0 ->> 'complete_fresh')::int, '唯一的攤費方案已結束 → 不算完整';
  assert (v_s -> 'to_update' ->> 'recruitment')::int = (v_s0 -> 'to_update' ->> 'recruitment')::int, '13 天前確認的招商還新鮮';
  assert (v_s -> 'to_update' ->> 'stall_fee')::int = (v_s0 -> 'to_update' ->> 'stall_fee')::int, '已結束的攤費方案不列待更新';
end
$$;
reset role;

-- 方案到明天才結束（仍有效）但 40 天前確認：攤費待更新 +1，仍不算完整；改成 29 天前確認 → 完整
update public.stall_fee_plans
set valid_during = daterange(public.taipei_today() - 60, public.taipei_today() + 1)
where venue_id = current_setting('vltest.pub_id')::uuid;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s0 jsonb := pg_catalog.current_setting('vltest.s0')::jsonb;
  v_s jsonb := public.admin_dashboard_stats();
begin
  assert (v_s ->> 'complete_fresh')::int = (v_s0 ->> 'complete_fresh')::int, '攤費 40 天前確認 → 不算完整';
  assert (v_s -> 'to_update' ->> 'stall_fee')::int = (v_s0 -> 'to_update' ->> 'stall_fee')::int + 1, '攤費待更新 +1';
end
$$;
reset role;

update public.stall_fee_plans set verified_at = now() - interval '29 days'
where venue_id = current_setting('vltest.pub_id')::uuid;
-- 另一筆已刪除的時段（今天確認）不影響判斷；唯一有效的時段改成 31 天前確認 → 不算完整
insert into public.venue_sessions (venue_id, session_type, recurrence, source_id, verified_at, deleted_at, deleted_reason)
select v.id, 'evening_market', '{"kind":"weekly","byday":[6]}', v.source_id, now(), now(), '測試'
from public.venues v where v.id = current_setting('vltest.pub_id')::uuid;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s0 jsonb := pg_catalog.current_setting('vltest.s0')::jsonb;
  v_s jsonb := public.admin_dashboard_stats();
begin
  assert (v_s ->> 'complete_fresh')::int = (v_s0 ->> 'complete_fresh')::int + 1, '攤費 29 天前確認 → 完整';
end
$$;
reset role;

update public.venue_sessions set verified_at = now() - interval '31 days'
where venue_id = current_setting('vltest.pub_id')::uuid and deleted_at is null;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_s0 jsonb := pg_catalog.current_setting('vltest.s0')::jsonb;
  v_s jsonb := public.admin_dashboard_stats();
  v_batch uuid;
  v_taipei0 jsonb := public.admin_dashboard_stats('63000');
begin
  assert (v_s ->> 'complete_fresh')::int = (v_s0 ->> 'complete_fresh')::int, '有效的時段 31 天前確認 → 不算完整（已刪除的時段不算）';

  -- 最近匯入：只回傳批次摘要
  v_batch := public.admin_create_import_batch('venues', null, '首頁測試.csv');
  v_s := public.admin_dashboard_stats();
  assert v_s -> 'latest_import' ->> 'file_name' = '首頁測試.csv' and v_s -> 'latest_import' ->> 'entity_type' = 'venues',
    '最近匯入：' || (v_s -> 'latest_import')::text;
  assert (v_s -> 'latest_import') ?& array['status', 'total_rows', 'applied_rows', 'error_rows', 'created_at'], '最近匯入欄位';
  assert not (v_s -> 'latest_import') ? 'uploaded_by', '不回傳上傳者';

  -- 縣市範圍：臺北市的場地不算進臺中
  perform public.admin_create_venue('{"name":"首頁測試臺北市場","venue_kind":"public_market","legal_basis":"public_market",'
                                    '"lng":121.51358,"lat":25.02897,"status":"published"}', 'phone');
  assert (public.admin_dashboard_stats() ->> 'published')::int = (v_s ->> 'published')::int, '臺北的場地不算進臺中';
  assert (public.admin_dashboard_stats('63000') ->> 'published')::int = (v_taipei0 ->> 'published')::int + 1, '算進臺北市';
  assert (public.admin_dashboard_stats('63000') ->> 'target_venues')::int = (v_taipei0 ->> 'target_venues')::int + 1,
    '臺北市門檻分母 +1';

  -- 縣市代碼不存在 → PT404
  perform vltest.expect_error($q$select public.admin_dashboard_stats('XXXXX')$q$, 'PT404', '不存在的縣市');
  perform vltest.expect_error($q$select public.admin_dashboard_stats(null)$q$, 'PT404', '縣市 null');
  perform vltest.expect_error($q$select public.admin_dashboard_stats('66000020')$q$, 'PT404', '鄉鎮代碼不是縣市');
end
$$;
reset role;

rollback;
