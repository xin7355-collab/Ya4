-- =====================================================================
-- 測試 95：匿名使用統計（ADR-0008）
--   - private.analytics_events／analytics_batches／analytics_weekly：anon、authenticated 讀寫都被拒（42501）
--   - public.track_events：anon 可呼叫（刻意公開）；超過 50 筆、超過 16 KB、參數不合 → PT400（整批拒收）
--   - 同一 batch_id 重送寫入 0 筆；未知事件／未知鍵（含座標、搜尋字、聯絡資料等禁止的鍵）只略過那一筆
--   - occurred_at 夾在 [now() − 24 小時, now()]；venue_id 抽成欄位、props 不留 venue_id
--   - 限流：同一 install_id 每小時第 601 筆 → PT429；全站每分鐘天花板 → PT429；計數前先取 advisory lock
--   - 週彙總：台灣週界（週日 23:30 與週一 00:30 分到不同週）、同人同週只算一次、示意場地不計、
--     零結果率、W4 留存（第 28–34 天）；彙總後寫入 analytics_weekly 且可重算
--   - 清理：每次最多刪 5,000 筆（三張表合計）；track_events 內以設定機率順手清理
--   - admin_analytics_weekly／admin_analytics_export：anon 不可執行、非管理員與 aal1 管理員 → PT403、
--     參數上限 → PT400；匯出的 user_id 每次匯出不同（隨機 salt）
--   - healthcheck 不受影響；RPC 不讀 JWT 身分（資料表沒有任何使用者欄位）
-- 全部在交易內執行，最後 rollback。日期一律相對於 public.taipei_today()，不寫死日期（CI 哪天跑都一樣）。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助：產生 n 筆合法 app_open 事件（jsonb 陣列）
create function vltest.analytics_app_opens(p_n int)
returns jsonb language sql as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'event', 'app_open',
           'occurred_at', pg_catalog.to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'props', '{"first_open":false,"id_rotated":false}'::jsonb)), '[]'::jsonb)
  from pg_catalog.generate_series(1, p_n)
$$;

-- 測試輔助：以 anon 身分的呼叫參數固定值（版本 1.0.0、schema 1、web）
create function vltest.track(p_batch uuid, p_install uuid, p_events jsonb)
returns integer language sql as $$
  select public.track_events(p_batch, p_install, 'web', '1.0.0', 1::smallint, p_events)
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  v_role text;
begin
  foreach t in array array['analytics_events', 'analytics_batches', 'analytics_weekly'] loop
    assert to_regclass('private.' || t) is not null, 'private.' || t || ' 應存在';
    assert to_regclass('public.' || t) is null, t || ' 不應在 public（不經 API 暴露）';
    assert (select c.relrowsecurity from pg_class c where c.oid = ('private.' || t)::regclass), t || ' 應開 RLS';
    foreach v_role in array array['anon', 'authenticated'] loop
      assert not has_table_privilege(v_role, 'private.' || t, 'select, insert, update, delete, truncate'),
        format('%s 不應有 private.%s 的任何權限', v_role, t);
    end loop;
  end loop;

  -- 原始事件表沒有任何可識別使用者的欄位（不存 auth.uid()、IP、座標、搜尋字）
  assert (select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a
          where a.attrelid = 'private.analytics_events'::regclass and a.attnum > 0 and not a.attisdropped)
    = 'id,received_at,occurred_at,install_id,event,venue_id,props,platform,app_version,schema_version',
    'analytics_events 欄位必須與 ADR-0008 §5 相同（不得新增 user_id／ip 等欄位）';
  -- 週彙總不含 install_id
  assert not exists (select 1 from pg_attribute a where a.attrelid = 'private.analytics_weekly'::regclass
                     and a.attname = 'install_id'), 'analytics_weekly 不得含 install_id';

  -- 函式簽章與權限
  assert to_regprocedure('public.track_events(uuid,uuid,text,text,smallint,jsonb)') is not null, 'track_events 簽章';
  assert has_function_privilege('anon', 'public.track_events(uuid,uuid,text,text,smallint,jsonb)', 'execute'),
    'anon 可呼叫 track_events（刻意公開）';
  assert has_function_privilege('authenticated', 'public.track_events(uuid,uuid,text,text,smallint,jsonb)', 'execute'),
    'authenticated 可呼叫 track_events';
  assert (select p.prosecdef from pg_proc p where p.oid = 'public.track_events(uuid,uuid,text,text,smallint,jsonb)'::regprocedure),
    'track_events 是 SECURITY DEFINER';
  assert not has_function_privilege('anon', 'public.admin_analytics_weekly(integer)', 'execute'), 'anon 不可執行 admin_analytics_weekly';
  assert not has_function_privilege('anon', 'public.admin_analytics_export(text,date,date)', 'execute'), 'anon 不可執行 admin_analytics_export';
  assert has_function_privilege('authenticated', 'public.admin_analytics_weekly(integer)', 'execute'), 'authenticated 可呼叫（函式內檢查管理員）';
  -- 計算用視圖在 private、security_invoker
  foreach t in array array['v_analytics_weekly_ns', 'v_analytics_weekly_funnel', 'v_analytics_weekly_zero_results'] loop
    assert (select c.reloptions @> array['security_invoker=true'] from pg_class c where c.oid = ('private.' || t)::regclass),
      t || ' 應為 security_invoker';
    assert not has_table_privilege('anon', 'private.' || t, 'select'), 'anon 不可讀 ' || t;
  end loop;
  -- 限流設定
  assert private.setting_int('analytics_limits', 'per_install_per_hour', 0) = 600, '每個安裝每小時 600 筆';
  assert private.setting_int('analytics_limits', 'global_per_minute', 0) = 6000, '全站每分鐘 6,000 筆';
  assert private.setting_int('analytics_limits', 'cleanup_one_in', 0) = 200, '順手清理機率 1/200';
  assert private.setting_int('analytics_limits', 'cleanup_max_rows', 0) = 5000, '每次最多清 5,000 筆';
  assert private.setting_int('analytics_limits', 'max_table_mb', 0) = 150, '資料量斷路器 150 MB';
end
$$;

-- anon／authenticated 實際讀寫 private 表都被拒
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  t text;
begin
  foreach t in array array['analytics_events', 'analytics_batches', 'analytics_weekly'] loop
    perform vltest.expect_error(format('select * from private.%I limit 1', t), '42501', 'anon 讀 private.' || t);
  end loop;
  perform vltest.expect_error(
    $q$insert into private.analytics_events (occurred_at, install_id, event, platform, app_version, schema_version)
       values (now(), gen_random_uuid(), 'app_open', 'web', '1.0.0', 1)$q$,
    '42501', 'anon 不能直接 INSERT 原始事件（只能經 track_events）');
  perform vltest.expect_error('select * from private.v_analytics_weekly_ns', '42501', 'anon 讀北極星視圖');
  perform vltest.expect_error($q$select private.analytics_maintenance(null)$q$, '42501', 'anon 不能呼叫清理');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  -- 即使是完成 MFA 的管理員，經 API 也碰不到原始事件（只能用 admin_analytics_* 讀彙總或匿名化匯出）
  perform vltest.expect_error('select * from private.analytics_events limit 1', '42501', 'admin 讀原始事件');
  perform vltest.expect_error('select * from private.analytics_weekly limit 1', '42501', 'admin 讀週彙總表');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- track_events：參數上限（整批拒收 PT400）、去重、逐筆略過
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  v_install uuid := 'bbbbbbbb-0000-4000-8000-000000000001';
  v_big jsonb;
  v_n int;
begin
  -- 51 筆 → PT400
  perform vltest.expect_error(
    format('select vltest.track(gen_random_uuid(), %L, vltest.analytics_app_opens(51))', v_install),
    'PT400', '一批 51 筆');
  -- 超過 16 KB（10 筆、每筆夾帶 2,000 字的填充）→ PT400
  select jsonb_agg(jsonb_build_object('event', 'app_open', 'occurred_at', '2026-11-30T00:00:00Z',
                                      'props', jsonb_build_object('first_open', false, 'id_rotated', false,
                                                                  'pad', repeat('x', 2000))))
    into v_big from generate_series(1, 10);
  assert octet_length(v_big::text) > 16384, '測試資料要超過 16 KB';
  perform vltest.expect_error(format('select vltest.track(gen_random_uuid(), %L, %L::jsonb)', v_install, v_big),
    'PT400', '一批超過 16 KB');
  -- 其他整批參數錯誤
  perform vltest.expect_error(
    format($q$select public.track_events(gen_random_uuid(), %L, 'windows', '1.0.0', 1::smallint, '[]')$q$, v_install),
    'PT400', 'platform 不在 ios／android／web');
  perform vltest.expect_error(
    format($q$select public.track_events(gen_random_uuid(), %L, 'web', '1.0', 1::smallint, '[]')$q$, v_install),
    'PT400', 'app_version 不是 x.y.z');
  perform vltest.expect_error(
    format($q$select public.track_events(gen_random_uuid(), %L, 'web', repeat('1', 21), 1::smallint, '[]')$q$, v_install),
    'PT400', 'app_version 超過 20 字');
  perform vltest.expect_error(
    format($q$select public.track_events(gen_random_uuid(), %L, 'web', '1.0.0', 2::smallint, '[]')$q$, v_install),
    'PT400', 'schema_version 不是 1');
  perform vltest.expect_error(
    format($q$select public.track_events(gen_random_uuid(), %L, 'web', '1.0.0', 1::smallint, '{"event":"app_open"}')$q$, v_install),
    'PT400', 'p_events 不是陣列');
  perform vltest.expect_error(
    $q$select public.track_events(gen_random_uuid(), null, 'web', '1.0.0', 1::smallint, '[]')$q$,
    'PT400', 'install_id 為 null');
  perform vltest.expect_error(
    format($q$select public.track_events(null, %L, 'web', '1.0.0', 1::smallint, '[]')$q$, v_install),
    'PT400', 'batch_id 為 null');

  -- 50 筆剛好可以
  v_n := vltest.track('cccccccc-0000-4000-8000-000000000001', v_install, vltest.analytics_app_opens(50));
  assert v_n = 50, '一批 50 筆全部寫入，實際 ' || v_n;
  -- 同一 batch_id 重送：寫入 0 筆
  v_n := vltest.track('cccccccc-0000-4000-8000-000000000001', v_install, vltest.analytics_app_opens(50));
  assert v_n = 0, '同一 batch_id 重送應寫入 0 筆，實際 ' || v_n;
  -- 空陣列：0 筆
  assert vltest.track(gen_random_uuid(), v_install, '[]') = 0, '空陣列寫入 0 筆';
end
$$;
reset role;

do $$
begin
  assert (select count(*) from private.analytics_events where install_id = 'bbbbbbbb-0000-4000-8000-000000000001') = 50,
    '重送沒有重複寫入';
  assert (select event_count from private.analytics_batches where batch_id = 'cccccccc-0000-4000-8000-000000000001') = 50,
    'analytics_batches 記錄這批寫入幾筆（全站天花板計數用）';
end
$$;

-- 逐筆驗證：合法的寫入、不合法的那一筆略過
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  v_install uuid := 'bbbbbbbb-0000-4000-8000-000000000002';
  v_venue text := 'de000001-0000-4000-a000-000000000001';
  v_ts text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_key text;
  v_n int;
  v_events jsonb;
begin
  -- 每一種事件各一筆最大合法內容
  v_events := jsonb_build_array(
    jsonb_build_object('event', 'app_open', 'occurred_at', v_ts, 'props', '{"first_open":true,"id_rotated":false}'::jsonb),
    jsonb_build_object('event', 'venue_viewed', 'occurred_at', v_ts, 'props', jsonb_build_object('venue_id', v_venue, 'source', 'district_list')),
    jsonb_build_object('event', 'outbound_click', 'occurred_at', v_ts,
                       'props', jsonb_build_object('venue_id', v_venue, 'target_type', 'navigate_google', 'surface', 'venue_detail')),
    jsonb_build_object('event', 'find_filter_applied', 'occurred_at', v_ts, 'props', jsonb_build_object(
      'filters', jsonb_build_object(
        'weekday', 'today', 'radius_km', 50, 'max_daily_fee', 2000,
        'goods', '["food","drink","apparel","games","daily_goods","crafts","agri","services","other"]'::jsonb,
        'session_tiles', '["morning_market","evening_market","night_market","other"]'::jsonb,
        'recruiting_only', true, 'include_unknown_legal', true),
      'result_count_first_page', 20, 'has_more', true)),
    jsonb_build_object('event', 'favorite_added', 'occurred_at', v_ts, 'props', jsonb_build_object('venue_id', v_venue)),
    jsonb_build_object('event', 'search_performed', 'occurred_at', v_ts,
                       'props', '{"place_results":50,"venue_results":20,"selected":"venue","truncated":true}'::jsonb),
    jsonb_build_object('event', 'report_opened', 'occurred_at', v_ts, 'props', '{"venue_id":null,"entry":"submit_tab"}'::jsonb),
    jsonb_build_object('event', 'report_opened', 'occurred_at', v_ts, 'props', jsonb_build_object('venue_id', v_venue, 'entry', 'venue_detail'))
  );
  v_n := vltest.track(gen_random_uuid(), v_install, v_events);
  assert v_n = 8, '8 種合法事件全部寫入（含最大的篩選組合），實際 ' || v_n;

  -- 一批 3 筆：合法、未知事件、合法事件夾帶未知鍵 → 只寫入 1 筆
  v_n := vltest.track(gen_random_uuid(), v_install, jsonb_build_array(
    jsonb_build_object('event', 'app_open', 'occurred_at', v_ts, 'props', '{"first_open":false,"id_rotated":false}'::jsonb),
    jsonb_build_object('event', 'screen_view', 'occurred_at', v_ts, 'props', '{}'::jsonb),
    jsonb_build_object('event', 'venue_viewed', 'occurred_at', v_ts,
                       'props', jsonb_build_object('venue_id', v_venue, 'source', 'map', 'lat', 24.147))));
  assert v_n = 1, '未知事件與未知鍵只略過那一筆，實際寫入 ' || v_n;

  -- 禁止的鍵（ADR-0008 §3）：座標、搜尋字、自由文字、使用者識別、聯絡資料、網址 → 那一筆略過
  foreach v_key in array array['lat', 'lng', 'latitude', 'longitude', 'coords', 'bbox', 'distance_m', 'address',
                               'query', 'q', 'text', 'query_length', 'email', 'phone', 'url', 'user_id', 'uid',
                               'ip', 'device_model', 'os_version', 'timezone', 'locale', 'idfa'] loop
    v_n := vltest.track(gen_random_uuid(), v_install, jsonb_build_array(
      jsonb_build_object('event', 'favorite_added', 'occurred_at', v_ts,
                         'props', jsonb_build_object('venue_id', v_venue, v_key, '1'))));
    assert v_n = 0, format('含禁止的鍵 %s 的事件應被略過', v_key);
    -- 頂層夾帶同樣被略過
    v_n := vltest.track(gen_random_uuid(), v_install, jsonb_build_array(
      jsonb_build_object('event', 'favorite_added', 'occurred_at', v_ts, v_key, '1',
                         'props', jsonb_build_object('venue_id', v_venue))));
    assert v_n = 0, format('頂層夾帶 %s 的事件應被略過', v_key);
  end loop;

  -- 型別、列舉、範圍錯誤 → 略過（每一筆單獨一批，確認不是整批拒收）
  foreach v_events in array array[
    -- 場地 id 不是 uuid（可能是自由文字）
    jsonb_build_object('event', 'favorite_added', 'occurred_at', v_ts, 'props', '{"venue_id":"台中第二市場"}'::jsonb),
    -- 列舉值以外
    jsonb_build_object('event', 'venue_viewed', 'occurred_at', v_ts, 'props', jsonb_build_object('venue_id', v_venue, 'source', '我自己打的')),
    jsonb_build_object('event', 'outbound_click', 'occurred_at', v_ts, 'props', jsonb_build_object('venue_id', v_venue, 'target_type', 'tel:0912345678', 'surface', 'venue_detail')),
    -- 必填缺少
    jsonb_build_object('event', 'outbound_click', 'occurred_at', v_ts, 'props', jsonb_build_object('target_type', 'website', 'surface', 'venue_detail')),
    jsonb_build_object('event', 'app_open', 'occurred_at', v_ts, 'props', '{"first_open":true}'::jsonb),
    -- 布林／整數型別錯誤、範圍外
    jsonb_build_object('event', 'app_open', 'occurred_at', v_ts, 'props', '{"first_open":"yes","id_rotated":false}'::jsonb),
    jsonb_build_object('event', 'search_performed', 'occurred_at', v_ts, 'props', '{"place_results":51,"venue_results":0,"selected":"none","truncated":false}'::jsonb),
    jsonb_build_object('event', 'search_performed', 'occurred_at', v_ts, 'props', '{"place_results":1.5,"venue_results":0,"selected":"none","truncated":false}'::jsonb),
    jsonb_build_object('event', 'search_performed', 'occurred_at', v_ts, 'props', '{"place_results":"0","venue_results":0,"selected":"none","truncated":false}'::jsonb),
    -- 搜尋事件夾帶搜尋字
    jsonb_build_object('event', 'search_performed', 'occurred_at', v_ts, 'props', '{"place_results":0,"venue_results":0,"selected":"none","truncated":false,"query":"台中"}'::jsonb),
    -- 篩選：距離不是 chip 值（可能是實際距離）、未知分類代碼、重複代碼、超過上限、夾帶座標
    jsonb_build_object('event', 'find_filter_applied', 'occurred_at', v_ts, 'props', '{"filters":{"radius_km":7.3},"result_count_first_page":0,"has_more":false}'::jsonb),
    jsonb_build_object('event', 'find_filter_applied', 'occurred_at', v_ts, 'props', '{"filters":{"goods":["food_fried"]},"result_count_first_page":0,"has_more":false}'::jsonb),
    jsonb_build_object('event', 'find_filter_applied', 'occurred_at', v_ts, 'props', '{"filters":{"goods":["food","food"]},"result_count_first_page":0,"has_more":false}'::jsonb),
    jsonb_build_object('event', 'find_filter_applied', 'occurred_at', v_ts, 'props', '{"filters":{"weekday":8},"result_count_first_page":0,"has_more":false}'::jsonb),
    jsonb_build_object('event', 'find_filter_applied', 'occurred_at', v_ts, 'props', '{"filters":{"near":{"lat":24.1,"lng":120.6}},"result_count_first_page":0,"has_more":false}'::jsonb),
    jsonb_build_object('event', 'find_filter_applied', 'occurred_at', v_ts, 'props', '{"filters":{},"result_count_first_page":21,"has_more":false}'::jsonb),
    -- occurred_at 格式錯誤、不存在的日期、缺少
    jsonb_build_object('event', 'app_open', 'occurred_at', '2026/11/30 10:00', 'props', '{"first_open":false,"id_rotated":false}'::jsonb),
    jsonb_build_object('event', 'app_open', 'occurred_at', '2026-13-45T00:00:00Z', 'props', '{"first_open":false,"id_rotated":false}'::jsonb),
    jsonb_build_object('event', 'app_open', 'props', '{"first_open":false,"id_rotated":false}'::jsonb),
    -- props 不是物件、事件不是物件
    jsonb_build_object('event', 'favorite_added', 'occurred_at', v_ts, 'props', '"venue"'::jsonb),
    '"app_open"'::jsonb
  ] loop
    v_n := vltest.track(gen_random_uuid(), v_install, jsonb_build_array(v_events));
    assert v_n = 0, '不合格的事件應被略過：' || v_events::text;
  end loop;
end
$$;
reset role;

do $$
declare
  r record;
begin
  -- 寫入的內容：venue_id 抽成欄位、props 不留 venue_id；平台與版本來自批次參數
  select * into r from private.analytics_events
   where install_id = 'bbbbbbbb-0000-4000-8000-000000000002' and event = 'outbound_click';
  assert r.venue_id = 'de000001-0000-4000-a000-000000000001', 'venue_id 存成欄位';
  assert r.props = '{"surface":"venue_detail","target_type":"navigate_google"}'::jsonb, 'props 只留白名單屬性：' || r.props::text;
  assert r.platform = 'web' and r.app_version = '1.0.0' and r.schema_version = 1, '批次參數';
  assert (select venue_id is null from private.analytics_events
           where install_id = 'bbbbbbbb-0000-4000-8000-000000000002' and event = 'report_opened' and props ->> 'entry' = 'submit_tab'),
    'report_opened 的 venue_id 可以是 null';
  -- 沒有任何一列含禁止的鍵
  assert not exists (select 1 from private.analytics_events e, jsonb_object_keys(e.props) k
                     where k in ('lat', 'lng', 'query', 'q', 'text', 'email', 'phone', 'url', 'user_id', 'venue_id')),
    '原始事件不得含禁止的鍵';
  assert (select count(*) from private.analytics_events where install_id = 'bbbbbbbb-0000-4000-8000-000000000002') = 9,
    '第二個安裝共寫入 9 筆（8＋1）';
end
$$;

-- occurred_at 夾在 [now() − 24h, now()]
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert vltest.track(gen_random_uuid(), 'bbbbbbbb-0000-4000-8000-000000000003', jsonb_build_array(
    jsonb_build_object('event', 'app_open', 'occurred_at', '2020-01-01T00:00:00Z', 'props', '{"first_open":false,"id_rotated":true}'::jsonb),
    jsonb_build_object('event', 'app_open', 'occurred_at', '2099-12-31T23:59:59.999Z', 'props', '{"first_open":false,"id_rotated":false}'::jsonb))) = 2,
    '時間錯誤的事件照收（夾住）';
end
$$;
reset role;
do $$
begin
  assert (select occurred_at from private.analytics_events
           where install_id = 'bbbbbbbb-0000-4000-8000-000000000003' and props ->> 'id_rotated' = 'true')
         = now() - interval '24 hours', '太舊的 occurred_at 夾到 now() − 24 小時';
  assert (select occurred_at from private.analytics_events
           where install_id = 'bbbbbbbb-0000-4000-8000-000000000003' and props ->> 'id_rotated' = 'false')
         = now(), '未來的 occurred_at 夾到 now()';
end
$$;

-- 以登入者呼叫：照樣只存匿名安裝 ID（不讀 auth.uid()）
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
begin
  assert vltest.track(gen_random_uuid(), 'bbbbbbbb-0000-4000-8000-000000000004', vltest.analytics_app_opens(1)) = 1,
    '登入者也可以送';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 限流：同一 install_id 每小時第 601 筆 → PT429；計數前先取 advisory lock
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  v_install uuid := 'bbbbbbbb-0000-4000-8000-000000000005';
  i int;
begin
  for i in 1..12 loop
    assert vltest.track(gen_random_uuid(), v_install, vltest.analytics_app_opens(50)) = 50, '前 600 筆照收';
  end loop;
  assert vltest.holds_advisory_lock('vl_analytics:' || v_install), '計數前取得該安裝的 advisory lock';
  assert vltest.holds_advisory_lock('vl_analytics_global'), '計數前取得全站 advisory lock';
  perform vltest.expect_error(format('select vltest.track(gen_random_uuid(), %L, vltest.analytics_app_opens(1))', v_install),
    'PT429', '同一 install_id 1 小時內第 601 筆');
  -- 別的安裝不受影響
  assert vltest.track(gen_random_uuid(), 'bbbbbbbb-0000-4000-8000-000000000006', vltest.analytics_app_opens(1)) = 1,
    '其他安裝照收';
end
$$;
reset role;

-- 一小時前的事件不計入（把這個安裝的事件移到 61 分鐘前）
update private.analytics_events set received_at = now() - interval '61 minutes'
 where install_id = 'bbbbbbbb-0000-4000-8000-000000000005';
set local role anon;
do $$
begin
  assert vltest.track(gen_random_uuid(), 'bbbbbbbb-0000-4000-8000-000000000005', vltest.analytics_app_opens(1)) = 1,
    '超過 1 小時的事件不計入限流';
end
$$;
reset role;

-- 全站天花板：把門檻調低再測（同一交易內，最後 rollback）
update private.app_settings set value = value || '{"global_per_minute": 2000}'::jsonb where key = 'analytics_limits';
-- 先以 postgres 補到剛好 2,000（要讀 analytics_batches 算已用額度；anon 讀不到）
do $$
declare
  v_used bigint;
begin
  -- 這個交易內已收：50（去重測試）＋9＋2＋1＋600＋1＋1 筆，以及數十個 0 筆的批次（每批至少算 1）
  select sum(greatest(b.event_count, 1)) into v_used from private.analytics_batches b
   where b.received_at > now() - interval '1 minute';
  assert v_used < 2000 - 50, '測試前提：還沒到天花板（' || v_used || '）';
  while v_used + 50 <= 2000 loop
    perform vltest.track(gen_random_uuid(), gen_random_uuid(), vltest.analytics_app_opens(50));
    v_used := v_used + 50;
  end loop;
  -- 補到剛好 2,000：下一批不論大小都超過
  while v_used < 2000 loop
    perform vltest.track(gen_random_uuid(), gen_random_uuid(), vltest.analytics_app_opens(1));
    v_used := v_used + 1;
  end loop;
end
$$;
set local role anon;
do $$
begin
  perform vltest.expect_error('select vltest.track(gen_random_uuid(), gen_random_uuid(), vltest.analytics_app_opens(1))',
    'PT429', '全站天花板：第 2,001 筆');
  perform vltest.expect_error('select vltest.track(gen_random_uuid(), gen_random_uuid(), vltest.analytics_app_opens(50))',
    'PT429', '全站每分鐘天花板（每個 install_id 都是新的也擋得住）');
  -- 全部不合格的批次也算 1 筆額度（不能用空批次灌爆去重表）
  perform vltest.expect_error($q$select vltest.track(gen_random_uuid(), gen_random_uuid(), '[{"event":"nope"}]')$q$,
    'PT429', '不合格的批次也受天花板限制');
end
$$;
reset role;
update private.app_settings set value = value || '{"global_per_minute": 6000}'::jsonb where key = 'analytics_limits';

-- ---------------------------------------------------------------------
-- 週彙總：台灣週界、同人同週只算一次、示意場地不計、零結果率、W4 留存
-- ---------------------------------------------------------------------
-- 先清掉上面寫入的事件，只留下面的固定情境
delete from private.analytics_events;
delete from private.analytics_batches;

-- 一個非示意的場地（測試庫只有示意場地）
insert into public.venues (id, name, venue_kind, legal_basis, district_code, location, location_method, status, is_demo,
                           source_id, verification_level, verified_at)
select 'fe000001-0000-4000-a000-000000000001', '測試用真實場地', 'public_market', 'public_market', '66000020',
       extensions.st_setsrid(extensions.st_makepoint(120.69, 24.14), 4326)::extensions.geography, 'pin', 'published', false,
       v.source_id, 'staff_verified', now()
from public.venues v where v.id = 'de000001-0000-4000-a000-000000000001';

do $$
declare
  -- W = 上上週的週一（已結束的完整一週）；W4 的分群週 C = W 再往前 7 週
  --（C 的第 28–40 天都落在 W 之前，不會混進 W 的週活躍；C 到今天不超過 90 天，原始資料還在）
  v_w date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date) - 14;
  v_c date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date) - 14 - 49;
  v_real uuid := 'fe000001-0000-4000-a000-000000000001';
  v_demo uuid := 'de000001-0000-4000-a000-000000000001';
  a uuid := 'aaaa0000-0000-4000-8000-00000000000a';
  b uuid := 'aaaa0000-0000-4000-8000-00000000000b';
  c uuid := 'aaaa0000-0000-4000-8000-00000000000c';
  d uuid := 'aaaa0000-0000-4000-8000-00000000000d';
  e uuid := 'aaaa0000-0000-4000-8000-00000000000e';
begin
  assert extract(isodow from v_w) = 1 and extract(isodow from v_c) = 1, '測試週都從週一開始';
  insert into private.analytics_events (occurred_at, install_id, event, venue_id, props, platform, app_version, schema_version)
  values
    -- 台灣週日 23:30（屬於 W 的前一週）與週一 00:30（屬於 W）：UTC 都還在週日
    (((v_w - 1)::timestamp + time '23:30') at time zone 'Asia/Taipei', a, 'outbound_click', v_real, '{"target_type":"website","surface":"venue_detail"}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '00:30') at time zone 'Asia/Taipei', a, 'outbound_click', v_real, '{"target_type":"website","surface":"venue_detail"}', 'ios', '1.0.0', 1),
    -- 同一人同週再點兩次（只算一次）
    ((v_w::timestamp + time '12:00') at time zone 'Asia/Taipei', a, 'outbound_click', v_real, '{"target_type":"contact_phone","surface":"venue_detail"}', 'ios', '1.0.0', 1),
    (((v_w + 6)::timestamp + time '23:59') at time zone 'Asia/Taipei', a, 'outbound_click', v_real, '{"target_type":"navigate_apple","surface":"venue_detail"}', 'ios', '1.0.0', 1),
    -- 下週一 00:00 整：屬於下一週，不算 W
    (((v_w + 7)::timestamp) at time zone 'Asia/Taipei', d, 'outbound_click', v_real, '{"target_type":"website","surface":"venue_detail"}', 'web', '1.0.0', 1),
    -- b：網頁版，有點擊
    ((v_w::timestamp + time '09:00') at time zone 'Asia/Taipei', b, 'outbound_click', v_real, '{"target_type":"apply_url","surface":"venue_detail"}', 'web', '1.0.0', 1),
    -- c：只點示意場地（不計入北極星）
    ((v_w::timestamp + time '10:00') at time zone 'Asia/Taipei', c, 'outbound_click', v_demo, '{"target_type":"website","surface":"venue_detail"}', 'android', '1.0.0', 1),
    -- 開啟與場地頁
    ((v_w::timestamp + time '08:00') at time zone 'Asia/Taipei', a, 'app_open', null, '{"first_open":false,"id_rotated":false}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '08:05') at time zone 'Asia/Taipei', a, 'app_open', null, '{"first_open":false,"id_rotated":false}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '08:00') at time zone 'Asia/Taipei', b, 'app_open', null, '{"first_open":false,"id_rotated":false}', 'web', '1.0.0', 1),
    ((v_w::timestamp + time '08:00') at time zone 'Asia/Taipei', c, 'app_open', null, '{"first_open":true,"id_rotated":false}', 'android', '1.0.0', 1),
    ((v_w::timestamp + time '08:10') at time zone 'Asia/Taipei', a, 'venue_viewed', v_real, '{"source":"find"}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '08:10') at time zone 'Asia/Taipei', b, 'venue_viewed', v_real, '{"source":"map"}', 'web', '1.0.0', 1),
    ((v_w::timestamp + time '08:10') at time zone 'Asia/Taipei', c, 'venue_viewed', v_real, '{"source":"search"}', 'android', '1.0.0', 1),
    ((v_w::timestamp + time '08:10') at time zone 'Asia/Taipei', e, 'venue_viewed', v_real, '{"source":"link"}', 'web', '1.0.0', 1),
    -- 找攤位：3 次，1 次 0 筆；搜尋：4 次，2 次 0 筆；回報、收藏
    ((v_w::timestamp + time '09:00') at time zone 'Asia/Taipei', a, 'find_filter_applied', null, '{"filters":{},"result_count_first_page":0,"has_more":false}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '09:01') at time zone 'Asia/Taipei', a, 'find_filter_applied', null, '{"filters":{},"result_count_first_page":20,"has_more":true}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '09:02') at time zone 'Asia/Taipei', b, 'find_filter_applied', null, '{"filters":{},"result_count_first_page":3,"has_more":false}', 'web', '1.0.0', 1),
    ((v_w::timestamp + time '09:00') at time zone 'Asia/Taipei', a, 'search_performed', null, '{"place_results":0,"venue_results":0,"selected":"none","truncated":false}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '09:01') at time zone 'Asia/Taipei', a, 'search_performed', null, '{"place_results":2,"venue_results":0,"selected":"county","truncated":false}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '09:02') at time zone 'Asia/Taipei', b, 'search_performed', null, '{"place_results":0,"venue_results":1,"selected":"venue","truncated":false}', 'web', '1.0.0', 1),
    ((v_w::timestamp + time '09:03') at time zone 'Asia/Taipei', b, 'search_performed', null, '{"place_results":0,"venue_results":0,"selected":"none","truncated":true}', 'web', '1.0.0', 1),
    ((v_w::timestamp + time '09:00') at time zone 'Asia/Taipei', a, 'report_opened', v_real, '{"entry":"venue_detail"}', 'ios', '1.0.0', 1),
    ((v_w::timestamp + time '09:00') at time zone 'Asia/Taipei', b, 'favorite_added', v_real, '{}', 'web', '1.0.0', 1);

  -- W4：分群週 C 有 4 個新安裝（週一、週日各兩個）
  --   p：C 週一首次開啟，第 28 天回來 → 留存；q：C 週一首次開啟，第 35 天才回來 → 不算
  --   r：C 週日首次開啟，第 34 天回來 → 留存；s：C 週日首次開啟，第 27 天回來 → 不算
  insert into private.analytics_events (occurred_at, install_id, event, props, platform, app_version, schema_version)
  select ((x.d)::timestamp + time '10:00') at time zone 'Asia/Taipei', x.id, 'app_open',
         jsonb_build_object('first_open', x.first, 'id_rotated', false), 'ios', '1.0.0', 1
  from (values
    (v_c,          'aaaa1111-0000-4000-8000-000000000001'::uuid, true),
    (v_c + 28,     'aaaa1111-0000-4000-8000-000000000001'::uuid, false),
    (v_c,          'aaaa1111-0000-4000-8000-000000000002'::uuid, true),
    (v_c + 35,     'aaaa1111-0000-4000-8000-000000000002'::uuid, false),
    (v_c + 6,      'aaaa1111-0000-4000-8000-000000000003'::uuid, true),
    (v_c + 6 + 34, 'aaaa1111-0000-4000-8000-000000000003'::uuid, false),
    (v_c + 6,      'aaaa1111-0000-4000-8000-000000000004'::uuid, true),
    (v_c + 6 + 27, 'aaaa1111-0000-4000-8000-000000000004'::uuid, false)
  ) as x(d, id, first);
end
$$;

do $$
declare
  v_w date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date) - 14;
  r jsonb;
begin
  -- 視圖（ADR §8 的北極星 SQL 同一個定義）
  assert (select ns from private.v_analytics_weekly_ns where week_start = v_w and platform = '') = 2,
    'W 的北極星 = a、b（週日 23:30 屬前一週、下週一 00:00 屬下一週、示意場地不計、同人只算一次）';
  assert (select ns from private.v_analytics_weekly_ns where week_start = v_w - 7 and platform = '') = 1, '前一週只有 a 的週日 23:30';
  assert (select ns from private.v_analytics_weekly_ns where week_start = v_w + 7 and platform = '') = 1, '下一週只有 d 的週一 00:00';
  assert (select ns from private.v_analytics_weekly_ns where week_start = v_w and platform = 'ios') = 1, 'W 的 iOS 北極星';
  assert (select ns from private.v_analytics_weekly_ns where week_start = v_w and platform = 'web') = 1, 'W 的網頁北極星';
  assert not exists (select 1 from private.v_analytics_weekly_ns where week_start = v_w and platform = 'android'),
    'Android 只點示意場地：沒有北極星';
  -- ADR §8 的原始 SQL 與視圖一致
  assert (select pg_catalog.count(distinct e.install_id)
          from private.analytics_events e
          join public.venues v on v.id = e.venue_id and v.is_demo = false
          where e.event = 'outbound_click'
            and date_trunc('week', e.occurred_at at time zone 'Asia/Taipei')::date = v_w) = 2, 'ADR §8 北極星 SQL';

  select to_jsonb(f) into r from private.v_analytics_weekly_funnel f where f.week_start = v_w;
  assert (r ->> 'wau')::int = 3, 'W 的週活躍安裝 = a、b、c（a 開兩次只算一次）：' || r::text;
  assert (r ->> 'venue_viewers')::int = 4, 'W 的場地頁安裝 = a、b、c、e';
  assert (r ->> 'ns')::int = 2, '漏斗的北極星';
  assert (r ->> 'conversion')::numeric = 0.5, '場地頁 → 可行動轉換率 = 2 / 4';

  select to_jsonb(z) into r from private.v_analytics_weekly_zero_results z where z.week_start = v_w;
  assert (r ->> 'find_applied')::int = 3 and (r ->> 'find_zero')::int = 1, '找攤位 3 次、0 筆 1 次：' || r::text;
  assert round((r ->> 'find_zero_rate')::numeric, 4) = 0.3333, '找攤位零結果率';
  assert (r ->> 'search_performed')::int = 4 and (r ->> 'search_zero')::int = 2, '搜尋 4 次、0 筆 2 次';
  assert (r ->> 'search_zero_rate')::numeric = 0.5, '搜尋零結果率';

  -- 彙總寫入 analytics_weekly
  perform private.analytics_aggregate_week(v_w);
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'ns' and dim = '') = 2, '週彙總：北極星';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'wau' and dim = '') = 3, '週彙總：WAU';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'wau' and dim = 'android') = 1, '週彙總：分平台 WAU';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'venue_viewers' and dim = '') = 4, '週彙總：場地頁安裝';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'outbound_clicks' and dim = 'website') = 1,
    '週彙總：依按鈕的點擊次數（a 的週一 00:30）';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'outbound_clicks' and dim = 'contact_phone') = 1, '電話點擊';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'find_zero' and dim = '') = 1, '週彙總：找攤位 0 筆';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'search_zero' and dim = '') = 2, '週彙總：搜尋 0 筆';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'report_opened' and dim = '') = 1, '週彙總：回報';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'favorite_added' and dim = '') = 1, '週彙總：收藏';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'new_installs' and dim = '') = 1, '週彙總：新安裝（c）';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'aggregated' and dim = '') = 22,
    '彙總完成標記 = 該週事件數（a 7、b 6、c 4、e 1 → 扣掉不在 W 的 a 週日與 d 下週一後共 22 筆）';
  assert not exists (select 1 from private.analytics_weekly where week_start = v_w and metric in ('w4_cohort', 'w4_retained')),
    'W 的 W4 還沒結束，不寫入';

  -- 可以重算：補一筆點擊後重新彙總，數字更新、不會重複列
  insert into private.analytics_events (occurred_at, install_id, event, venue_id, props, platform, app_version, schema_version)
  values ((v_w::timestamp + time '15:00') at time zone 'Asia/Taipei', 'aaaa0000-0000-4000-8000-00000000000e',
          'outbound_click', 'fe000001-0000-4000-a000-000000000001', '{"target_type":"website","surface":"venue_detail"}',
          'web', '1.0.0', 1);
  perform private.analytics_aggregate_week(v_w);
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'ns' and dim = '') = 3, '重算後北極星 = 3';
  assert (select value from private.analytics_weekly where week_start = v_w and metric = 'ns' and dim = 'web') = 2, '重算後網頁 = 2';
  assert (select count(*) from private.analytics_weekly where week_start = v_w and metric = 'ns' and dim = '') = 1, '同一指標只有一列';
  perform vltest.expect_error(format('select private.analytics_aggregate_week(%L::date)', v_w + 1), '22023', '週起點必須是週一');
end
$$;

-- W4 留存：以首次開啟的週分群，第 28–34 天（含）有開啟才算
do $$
declare
  v_c date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date) - 14 - 49;
  v_this date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date);
begin
  -- 彙總 C + 5 週那一週時，順便寫入分群週 C 的 W4（那時第 28–34 天都已結束）
  perform private.analytics_aggregate_week(v_c + 35);
  assert (select value from private.analytics_weekly where week_start = v_c and metric = 'w4_cohort' and dim = '') = 4,
    'W4 分群：C 週 4 個新安裝';
  assert (select value from private.analytics_weekly where week_start = v_c and metric = 'w4_retained' and dim = '') = 2,
    'W4 留存：第 28 天與第 34 天回來的算，第 27 天與第 35 天的不算';
  -- 還沒結束的分群不出現（本週首次開啟的安裝）
  insert into private.analytics_events (occurred_at, install_id, event, props, platform, app_version, schema_version)
  values (now(), 'aaaa1111-0000-4000-8000-000000000009', 'app_open', '{"first_open":true,"id_rotated":false}', 'ios', '1.0.0', 1);
  assert not exists (select 1 from private.analytics_compute(v_this, v_this + 7) c where c.metric like 'w4_%'),
    '本週的分群 W4 還沒結束，不計算';
  delete from private.analytics_events where install_id = 'aaaa1111-0000-4000-8000-000000000009';
end
$$;

-- 異常偵測：單一 ID 單週點擊 > 200 次列入 ns_suspect（仍計入北極星，由人判斷）
do $$
declare
  v_w date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date) - 21;
begin
  insert into private.analytics_events (occurred_at, install_id, event, venue_id, props, platform, app_version, schema_version)
  select (v_w::timestamp + time '12:00') at time zone 'Asia/Taipei', 'aaaa2222-0000-4000-8000-000000000001', 'outbound_click',
         'fe000001-0000-4000-a000-000000000001', '{"target_type":"website","surface":"venue_detail"}', 'web', '1.0.0', 1
  from generate_series(1, 201);
  assert (select c.value from private.analytics_compute(v_w, v_w + 7) c where c.metric = 'ns_suspect') = 1, '點擊 201 次的 ID 列為可疑';
  delete from private.analytics_events where install_id = 'aaaa2222-0000-4000-8000-000000000001';
end
$$;

-- ---------------------------------------------------------------------
-- 管理員讀取：is_admin()（含 aal2）；參數上限
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
begin
  perform vltest.expect_error('select * from public.admin_analytics_weekly(12)', 'PT403', '一般使用者讀週報');
  perform vltest.expect_error($q$select * from public.admin_analytics_export('funnel', '2026-11-01', '2026-11-30')$q$, 'PT403', '一般使用者匯出');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_error('select * from public.admin_analytics_weekly(12)', 'PT403', 'aal1 的管理員讀週報');
  perform vltest.expect_error($q$select * from public.admin_analytics_export('funnel', '2026-11-01', '2026-11-30')$q$, 'PT403', 'aal1 的管理員匯出');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_this date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date);
  v_w date := v_this - 14;
  v_ns bigint;
  v_n1 text[];
  v_n2 text[];
begin
  perform vltest.expect_error('select * from public.admin_analytics_weekly(0)', 'PT400', 'p_weeks = 0');
  perform vltest.expect_error('select * from public.admin_analytics_weekly(105)', 'PT400', 'p_weeks 上限 104');
  perform vltest.expect_error($q$select * from public.admin_analytics_export('raw', '2026-11-01', '2026-11-30')$q$, 'PT400', '不支援的匯出種類');
  perform vltest.expect_error($q$select * from public.admin_analytics_export('funnel', '2026-01-01', '2026-06-01')$q$, 'PT400', '區間超過 120 天');
  perform vltest.expect_error($q$select * from public.admin_analytics_export('funnel', '2026-11-30', '2026-11-01')$q$, 'PT400', '起日晚於迄日');
  perform vltest.expect_error($q$select * from public.admin_analytics_export('funnel', null, '2026-11-01')$q$, 'PT400', '日期為 null');

  -- 週報：已彙總的週標 is_final；未彙總的週（W − 1 週）即時計算
  assert (select w.value from public.admin_analytics_weekly(12) w where w.week_start = v_w and w.metric = 'ns' and w.dim = '' and w.is_final) = 3,
    '已彙總的 W：北極星 3（is_final）';
  assert (select w.value from public.admin_analytics_weekly(12) w where w.week_start = v_w - 7 and w.metric = 'ns' and w.dim = '' and not w.is_final) = 1,
    '未彙總的 W − 1 週：即時計算（is_final = false）';
  assert not exists (select 1 from public.admin_analytics_weekly(1) w where w.week_start < v_this - 7), 'p_weeks = 1 只回本週與上週';

  -- 匯出（漏斗）：該台灣週 outbound_click 的不重複 user_id 數 = 北極星
  select count(distinct x.user_id) into v_ns
  from public.admin_analytics_export('funnel', v_w, v_w + 6) x where x.stage = 'outbound_click';
  assert v_ns = 3, '匯出的 outbound_click 不重複人數 = 該週北極星 3，實際 ' || v_ns;
  assert (select count(distinct x.user_id) from public.admin_analytics_export('funnel', v_w, v_w + 6) x where x.stage = 'app_open') = 3,
    '匯出的 app_open 人數 = WAU';
  assert not exists (select 1 from public.admin_analytics_export('funnel', v_w, v_w + 6) x where x.user_id !~ '^[0-9a-f]{16}$'),
    'user_id 是 16 碼雜湊，不是 install_id';
  -- 每次匯出各自的 salt：兩次匯出的同一批人對不起來
  select array_agg(distinct x.user_id) into v_n1 from public.admin_analytics_export('funnel', v_w, v_w + 6) x;
  select array_agg(distinct x.user_id) into v_n2 from public.admin_analytics_export('funnel', v_w, v_w + 6) x;
  assert not (v_n1 && v_n2), '兩次匯出的 user_id 不得重疊';
  -- 匯出（留存）：cohort_date = 首次開啟的台灣日期
  assert (select count(distinct x.user_id) from public.admin_analytics_export('retention', v_this - 63, v_this - 63 + 41) x) = 4,
    '留存匯出：C 週 4 個新安裝';
  assert (select min(x.cohort_date) from public.admin_analytics_export('retention', v_this - 63, v_this - 63 + 41) x) = v_this - 63,
    '留存匯出的 cohort_date';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 保留期限與清理：每次最多刪 5,000 筆（三張表合計）
-- ---------------------------------------------------------------------
insert into private.analytics_events (occurred_at, received_at, install_id, event, props, platform, app_version, schema_version)
select now() - interval '100 days', now() - interval '100 days', gen_random_uuid(), 'app_open',
       '{"first_open":false,"id_rotated":false}', 'web', '1.0.0', 1
from generate_series(1, 6000);
insert into private.analytics_batches (batch_id, received_at, event_count)
select gen_random_uuid(), now() - interval '49 hours', 1 from generate_series(1, 10);
insert into private.analytics_weekly (week_start, metric, dim, value)
select (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date) - 7 * 60, 'wau', '', 1;

do $$
declare
  v_this date := (date_trunc('week', (now() at time zone 'Asia/Taipei'))::date);
  r jsonb;
  v_left bigint;
begin
  r := private.analytics_maintenance(null);
  assert (r ->> 'deleted_events')::int = 5000, '第一次清理刪 5,000 筆原始事件：' || r::text;
  assert (r ->> 'deleted_batches')::int = 0 and (r ->> 'deleted_weekly')::int = 0, '額度用完，其他表下次再清';
  select count(*) into v_left from private.analytics_events where occurred_at < now() - interval '90 days';
  assert v_left = 1000, '剩 1,000 筆過期事件';
  -- 順手彙總最舊一個「已結束、還沒彙總、原始資料完整」的週（最多往前 11 週）
  assert (r ->> 'aggregated_week')::date = v_this - 77, '彙總最舊的未彙總週：' || r::text;
  assert exists (select 1 from private.analytics_weekly where week_start = v_this - 77 and metric = 'aggregated'), '寫入彙總標記';

  r := private.analytics_maintenance(null);
  assert (r ->> 'deleted_events')::int = 1000 and (r ->> 'deleted_batches')::int = 10 and (r ->> 'deleted_weekly')::int = 1,
    '第二次清完剩下的：' || r::text;
  assert not exists (select 1 from private.analytics_events where occurred_at < now() - interval '90 days'), '過期事件清空';
  assert not exists (select 1 from private.analytics_batches where received_at < now() - interval '48 hours'), '去重紀錄保留 48 小時';
  assert not exists (select 1 from private.analytics_weekly where week_start < public.taipei_today() - 400), '週彙總保留 400 天';
  assert exists (select 1 from private.analytics_weekly where week_start = v_this - 14), '400 天內的週彙總保留';

  -- 單次上限不得超過 5,000（即使傳入更大的數字）
  insert into private.analytics_events (occurred_at, received_at, install_id, event, props, platform, app_version, schema_version)
  select now() - interval '100 days', now() - interval '100 days', gen_random_uuid(), 'app_open',
         '{"first_open":false,"id_rotated":false}', 'web', '1.0.0', 1
  from generate_series(1, 5001);
  r := private.analytics_maintenance(100000);
  assert (r ->> 'deleted_events')::int = 5000, '每次最多 5,000 筆（硬上限）：' || r::text;
  r := private.analytics_maintenance(10);
  assert (r ->> 'deleted_events')::int = 1, '可以指定更小的批量';
end
$$;

-- track_events 內順手清理（沒有 pg_cron 時的後備；機率由 analytics_limits.cleanup_one_in 決定，這裡設 1 = 每次）
insert into private.analytics_events (occurred_at, received_at, install_id, event, props, platform, app_version, schema_version)
select now() - interval '91 days', now() - interval '91 days', gen_random_uuid(), 'app_open',
       '{"first_open":false,"id_rotated":false}', 'web', '1.0.0', 1
from generate_series(1, 30);
update private.app_settings set value = value || '{"cleanup_one_in": 1}'::jsonb where key = 'analytics_limits';
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert vltest.track(gen_random_uuid(), 'bbbbbbbb-0000-4000-8000-000000000007', vltest.analytics_app_opens(1)) = 1,
    '清理不影響這次寫入';
end
$$;
reset role;
do $$
begin
  assert not exists (select 1 from private.analytics_events where occurred_at < now() - interval '90 days'),
    'track_events 內順手清掉過期事件';
  assert exists (select 1 from private.analytics_events where install_id = 'bbbbbbbb-0000-4000-8000-000000000007'), '新事件有寫入';
end
$$;

-- ---------------------------------------------------------------------
-- 資料量斷路器：原始事件表超過 max_table_mb 就暫停收件（PT429），保護整個資料庫不被偽造的事件塞滿
-- ---------------------------------------------------------------------
update private.app_settings set value = value || '{"max_table_mb": 1}'::jsonb where key = 'analytics_limits';
do $$
begin
  assert pg_total_relation_size('private.analytics_events') > 1024 * 1024, '測試前提：事件表已超過 1 MB';
end
$$;
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select vltest.track(gen_random_uuid(), gen_random_uuid(), vltest.analytics_app_opens(1))',
    'PT429', '事件表超過上限時暫停收件');
  assert vltest.track(gen_random_uuid(), gen_random_uuid(), '[]') = 0, '空批次不受影響（不寫入）';
end
$$;
reset role;
update private.app_settings set value = value || '{"max_table_mb": 150}'::jsonb where key = 'analytics_limits';
set local role anon;
do $$
begin
  assert vltest.track(gen_random_uuid(), gen_random_uuid(), vltest.analytics_app_opens(1)) = 1, '門檻調回後恢復收件';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 其他：healthcheck 不受影響；track_events 不讀 JWT、不讀請求標頭
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (public.healthcheck() ->> 'counties')::int = 22, 'healthcheck 照常';
end
$$;
reset role;
do $$
declare
  v_src text;
begin
  select string_agg(p.prosrc, E'\n') into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname = 'public' and p.proname = 'track_events')
      or (n.nspname = 'private' and p.proname like 'analytics%');
  assert v_src is not null, '找得到函式原始碼';
  assert position('auth.' in v_src) = 0, '埋點函式不得讀 auth.uid()／auth.jwt()（P1 埋點只用匿名安裝 ID）';
  assert position('request.headers' in v_src) = 0 and position('request.jwt' in v_src) = 0, '不得讀請求標頭（含 IP）';
end
$$;

rollback;
\o
