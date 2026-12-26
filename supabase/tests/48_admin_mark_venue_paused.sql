-- =====================================================================
-- 測試 48：寫入包標「暫停營業」「恢復營業」admin_mark_venue_paused（20261226000007，ADR-0017 補充四十二）
--   - 結構：SECURITY DEFINER、固定 search_path；anon／public 不能執行，authenticated 可呼叫（函式內再檢查管理員）
--   - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入（全 null 也一樣先擋權限）
--   - 參數錯誤 → PT400，什麼都沒寫入（兩個方向同一套）：場地 id、版本號、暫停還是恢復、來源；檢查的先後順序
--   - PT404：場地不存在、已刪除、已合併；PT409：版本號不符、草稿、已經是這個狀態、有人查證過（兩個方向都不能動）
--   - 暫停：只換狀態、來源、版本號；可信度還是待驗證、沒有確認時間；營業時段與它的來源不動；稽核查得到原本的來源；
--     anon 用 id 讀得到，找攤位、地圖、搜尋、縣市件數都不列
--   - 恢復：又列得出來，來源換成說它又開了的那一筆
--   - 寫入包標過「已歇業」的，也能改成暫停或恢復營業；暫停的能再標成已歇業
--   - 創辦人在 App「下架」改過的（有人確認過），寫入包兩個方向都動不到
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
-- ---------------------------------------------------------------------
create function vltest.mp(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.mp_' || p_key)::uuid
$$;
-- 苗栗縣的場地（位置取第一個鄉鎮市的代表點，一定在區界內）；可信度預設待驗證、沒有確認時間（Claude 寫入的樣子）
create function vltest.mp_venue(p_key text, p_name text, p_status public.venue_status,
                                p_level public.verification_level default 'unverified')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, aliases, location, location_method, status, legal_basis, venue_kind, manager_org,
                             source_id, verification_level, verified_at)
  values (p_name, array[p_name || '別名'],
          (select d.centroid from public.districts d where d.county_code = '10005' order by d.code limit 1),
          'pin', p_status, 'public_market', 'public_market', '暫停測試鎮公所',
          (select s.id from public.data_sources s where s.title = '暫停測試場地來源'), p_level,
          case when p_level = 'unverified' then null else pg_catalog.now() - interval '30 days' end)
  returning id into v;
  perform pg_catalog.set_config('vltest.mp_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.mp_row(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = vltest.mp(p_key)
$$;
create function vltest.mp_ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.mp(p_key)
$$;
create function vltest.mp_source(p_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id::uuid
$$;
create function vltest.mp_n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.mp_sessions(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) order by s.id) from public.venue_sessions s where s.venue_id = vltest.mp(p_key)
$$;
create function vltest.mp_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 場地、時段、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.mp_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sessions', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) order by s.id) from public.venue_sessions s),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_mp_error(p_id uuid, p_version int, p_paused boolean, p_source jsonb,
                                       p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.mp_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_mark_venue_paused(p_id, p_version, p_paused, p_source);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.mp_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料：苗栗縣的場地
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '暫停測試場地來源'), ('official_site', '暫停測試時段來源');
do $$
begin
  perform vltest.mp_venue('main', '暫停測試市場', 'published');
  perform vltest.mp_venue('paused', '暫停中的市場', 'temporarily_closed');
  perform vltest.mp_venue('closed', '暫停已歇業甲', 'permanently_closed');
  perform vltest.mp_venue('closed2', '暫停已歇業乙', 'permanently_closed');
  perform vltest.mp_venue('draft', '暫停草稿市場', 'draft');
  perform vltest.mp_venue('open', '暫停對照市場', 'published');
  perform vltest.mp_venue('verified', '暫停官方確認', 'published', 'official_confirmed');
  perform vltest.mp_venue('staff', '暫停本站查證', 'published', 'staff_verified');
  perform vltest.mp_venue('community', '暫停使用者回報', 'published', 'community_reported');
  perform vltest.mp_venue('staffpaused', '暫停人工暫停', 'temporarily_closed', 'staff_verified');
  perform vltest.mp_venue('staffclosed', '暫停人工歇業', 'permanently_closed', 'official_confirmed');
  perform vltest.mp_venue('merged', '暫停已合併', 'published');
  perform vltest.mp_venue('deleted', '暫停已刪除', 'published');
end
$$;
update public.venues set status = 'merged', merged_into_id = vltest.mp('main') where id = vltest.mp('merged');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.mp('deleted');
-- 要暫停的場地有營業時段，時段的來源和場地不同筆
insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, source_id)
values (vltest.mp('main'), 'morning_market', '{"kind":"daily","except_byday":[1]}', '06:00', '12:00', false,
        (select s.id from public.data_sources s where s.title = '暫停測試時段來源'));

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_mark_venue_paused(uuid,integer,boolean,jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_mark_venue_paused 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), '固定 search_path';
  assert (select p.provolatile from pg_proc p where p.oid = v_fn) = 'v', '會寫資料（volatile，測試 46 的稽核情境會檢查）';
  assert not has_function_privilege('anon', v_fn, 'execute') and not has_function_privilege('public', v_fn, 'execute'),
    'anon／public 不能改營業狀態';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

-- ---------------------------------------------------------------------
-- 權限：沒有權限的人什麼都寫不進去（全 null 參數也一樣先擋權限）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select public.admin_mark_venue_paused(null, null, null, null)', '42501', 'anon 標暫停營業');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_mp_error(null, null, null, null, 'PT403', '需要管理員權限%', '一般帳號（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_mp_error(null, null, null, null, 'PT403', '需要管理員權限%', '審核員（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_mp_error(null, null, null, null, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（全 null）');
  perform vltest.expect_mp_error(vltest.mp('main'), 1, true,
    '{"kind":"news","title":"暫停權限測試","publisher":"測試日報","url":"https://news.example.org/1"}',
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（參數都對）');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：參數錯誤、找不到、版本號、狀態與可信度規則
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  m constant uuid := vltest.mp('main');
  v_ghost constant uuid := '00000000-0000-4000-8000-0000000000ad';
  src constant jsonb := '{"kind":"news","title":"暫停測試市場拆除重建動工","publisher":"測試日報","url":"https://news.example.org/2026/11/rebuild"}';
  v_paused boolean;
  v_at text;
  v_bad text;
begin
  -- 兩個方向（暫停、恢復）同一套參數檢查
  foreach v_paused in array array[true, false] loop
    v_at := case when v_paused then '（暫停）' else '（恢復）' end;
    -- 場地 id、版本號
    perform vltest.expect_mp_error(null, 1, v_paused, src, 'PT400', '缺少場地 id', '缺 id' || v_at);
    perform vltest.expect_mp_error(m, null, v_paused, src, 'PT400', '缺少版本號%', '缺版本號' || v_at);
    perform vltest.expect_mp_error(m, 0, v_paused, src, 'PT400', '缺少版本號%', '版本號 0' || v_at);
    -- 來源：型別與欄位
    perform vltest.expect_mp_error(m, 1, v_paused, null, 'PT400', '缺少資料來源%', '沒有來源' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, 'null'::jsonb, 'PT400', '缺少資料來源%', '來源是 JSON null' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, pg_catalog.jsonb_build_array(src), 'PT400', '缺少資料來源%', '來源是陣列' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || '{"license":"x","note":"y"}', 'PT400',
      '資料來源不收這些欄位：license, note', '來源多欄位' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || '{"title":1}', 'PT400', '資料來源的欄位都要是文字', '標題不是文字' || v_at);
    -- 來源：種類（使用者投稿、電話、現場是有人確認過的，用 App「下架」）
    foreach v_bad in array array['other', 'official_social', 'phone_call', 'field_visit', 'user_submission', 'partner', 'NEWS', ''] loop
      perform vltest.expect_mp_error(m, 1, v_paused, src || pg_catalog.jsonb_build_object('kind', v_bad), 'PT400',
        '暫停或恢復營業的來源只能是%', '不收的來源種類：' || v_bad || v_at);
    end loop;
    perform vltest.expect_mp_error(m, 1, v_paused, src - 'kind', 'PT400', '暫停或恢復營業的來源只能是%', '沒有來源種類' || v_at);
    -- 來源：標題
    perform vltest.expect_mp_error(m, 1, v_paused, src - 'title', 'PT400', '請填來源的標題%', '沒有標題' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || '{"title":"　 "}', 'PT400', '請填來源的標題%', '標題只有空白' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || pg_catalog.jsonb_build_object('title', pg_catalog.repeat('題', 201)), 'PT400',
      '來源的標題不能超過 200 字%', '標題 201 字' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || pg_catalog.jsonb_build_object('title', E'拆除\n重建'), 'PT400',
      '%不能有換行等控制字元', '標題有換行' || v_at);
    -- 來源：發布單位
    perform vltest.expect_mp_error(m, 1, v_paused, src - 'publisher', 'PT400', '新聞報導要填是哪一家媒體%', '新聞沒寫媒體' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || '{"kind":"gov_open_data","publisher":null}', 'PT400',
      '政府開放資料要填發布機關%', '開放資料沒寫機關' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || pg_catalog.jsonb_build_object('publisher', pg_catalog.repeat('報', 101)), 'PT400',
      '發布單位不能超過 100 字%', '發布單位 101 字' || v_at);
    -- 來源：網址
    perform vltest.expect_mp_error(m, 1, v_paused, src - 'url', 'PT400', '標暫停或恢復營業一定要附來源的網址', '沒有網址' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || '{"url":" "}', 'PT400', '標暫停或恢復營業一定要附來源的網址', '網址只有空白' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || '{"url":"http://news.example.org/1"}', 'PT400',
      '網址要以 https:// 開頭%', 'http 網址' || v_at);
    perform vltest.expect_mp_error(m, 1, v_paused, src || '{"url":"https://user:pw@news.example.org/1"}', 'PT400',
      '網址要以 https:// 開頭%', '網址有帳號密碼' || v_at);
    -- 找不到（在版本號之前）、版本號（在狀態之前）、草稿
    perform vltest.expect_mp_error(v_ghost, 1, v_paused, src, 'PT404', '找不到這個場地%', '不存在的場地' || v_at);
    perform vltest.expect_mp_error(vltest.mp('deleted'), 99, v_paused, src, 'PT404', '找不到這個場地%', '已刪除的場地' || v_at);
    perform vltest.expect_mp_error(vltest.mp('merged'), 99, v_paused, src, 'PT404', '找不到這個場地%', '已合併的場地' || v_at);
    perform vltest.expect_mp_error(vltest.mp('draft'), 99, v_paused, src, 'PT409', '這個場地在你打開之後被改過了%', '版本號先於狀態' || v_at);
    perform vltest.expect_mp_error(vltest.mp('draft'), vltest.mp_ver('draft'), v_paused, src, 'PT409', '草稿還沒公開%',
      '草稿不能標（恢復營業不能當成發佈）' || v_at);
    -- 有人查證過：不管現在是營業中、暫停還是歇業，都不能改（目標和現在一樣的先說「已經是…」）
    foreach v_bad in array case when v_paused then array['verified', 'staff', 'community', 'staffclosed']
                                else array['staffpaused', 'staffclosed'] end loop
      perform vltest.expect_mp_error(vltest.mp(v_bad), vltest.mp_ver(v_bad), v_paused, src, 'PT409',
        '這個場地有人查證過，不能只照資料改營業狀態%', '有人查證過：' || v_bad || v_at);
    end loop;
  end loop;

  -- 沒說是暫停還是恢復；先後順序：id → 版本號 → 暫停還是恢復 → 來源 → 找場地
  perform vltest.expect_mp_error(m, 1, null, src, 'PT400', '要寫是暫停營業（true）還是恢復營業（false）', '沒說是暫停還是恢復');
  perform vltest.expect_mp_error(null, null, null, null, 'PT400', '缺少場地 id', '順序：缺 id 最先');
  perform vltest.expect_mp_error(m, null, null, null, 'PT400', '缺少版本號%', '順序：版本號先於暫停還是恢復');
  perform vltest.expect_mp_error(m, 1, null, null, 'PT400', '要寫是暫停營業%', '順序：暫停還是恢復先於來源');
  perform vltest.expect_mp_error(v_ghost, 1, true, src - 'url', 'PT400', '標暫停或恢復營業一定要附來源的網址', '順序：來源先於找場地');

  -- 已經是這個狀態
  perform vltest.expect_mp_error(vltest.mp('paused'), vltest.mp_ver('paused'), true, src, 'PT409', '這個場地已經是「暫停營業」了', '已經暫停');
  perform vltest.expect_mp_error(m, vltest.mp_ver('main'), false, src, 'PT409', '這個場地已經是「營業中」了', '本來就在營業');
end
$$;

-- ---------------------------------------------------------------------
-- 暫停營業（公開的場地；來源是新聞）
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.mp('main');
  v_before constant jsonb := vltest.mp_row('main');
  v_sessions constant jsonb := vltest.mp_sessions('main');
  v_n constant bigint := vltest.mp_n_sources();
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  assert v_before ->> 'verification_level' = 'unverified' and v_before -> 'verified_at' = 'null'::jsonb, '前提：待驗證、沒有確認時間';
  assert pg_catalog.jsonb_array_length(v_sessions) = 1, '前提：有一個營業時段';

  v_res := public.admin_mark_venue_paused(m, 1, true,
    '{"kind":"news","title":"　暫停測試市場拆除重建動工 ","publisher":" 測試日報　","url":" https://news.example.org/2026/11/rebuild "}');
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id' and v_res ->> 'name' = '暫停測試市場',
    '回傳場地 id、代碼、名稱';
  assert (v_res ->> 'version')::int = 2 and v_res ->> 'previous_status' = 'published' and v_res ->> 'status' = 'temporarily_closed',
    '回傳版本號、原本與現在的狀態：' || v_res::text;

  -- 來源：新聞只用事實、不能再散布、沒有授權標示；文字去頭尾空白（含全形）
  assert vltest.mp_n_sources() = v_n + 1, '建了一個來源';
  v_src := vltest.mp_source(v_res ->> 'source_id');
  assert v_src ->> 'kind' = 'news' and v_src ->> 'title' = '暫停測試市場拆除重建動工' and v_src ->> 'publisher' = '測試日報'
     and v_src ->> 'url' = 'https://news.example.org/2026/11/rebuild' and v_src ->> 'license' = 'fact_only'
     and not (v_src ->> 'may_redistribute')::boolean and v_src -> 'attribution_text' = 'null'::jsonb
     and v_src ->> 'retrieved_at' is not null, '新聞的來源：' || v_src::text;

  -- 場地：只有狀態、來源、版本號變了
  v_row := vltest.mp_row('main');
  assert v_row ->> 'status' = 'temporarily_closed' and v_row ->> 'source_id' = v_res ->> 'source_id', '狀態與來源';
  assert (v_row - 'status' - 'source_id' - 'version' - 'updated_at') = (v_before - 'status' - 'source_id' - 'version' - 'updated_at'),
    '可信度（待驗證）、確認時間（沒有）、名稱、位置、分類、管理單位…都不動';
  assert vltest.mp_sessions('main') = v_sessions, '營業時段（和它自己的來源）不動';

  -- 稽核：記到管理員、只記改了的欄位、查得到原本的來源
  v_audit := vltest.mp_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['source_id', 'status', 'version'], '稽核只記狀態、來源、版本號：' || v_keys::text;
  assert v_audit -> 'diff' -> 'source_id' -> 'old' = v_before -> 'source_id', '稽核查得到原本的來源';
  assert (vltest.mp_audit('data_sources', (v_res ->> 'source_id')::uuid) ->> 'actor')::uuid = vltest.admin_id(), '來源的稽核記到管理員';

  -- 再送一次：舊的版本號、新的版本號都不行，也不會多建來源
  perform vltest.expect_mp_error(m, 1, true, '{"kind":"news","title":"再一次","publisher":"測試日報","url":"https://news.example.org/2"}',
    'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_mp_error(m, 2, true, '{"kind":"news","title":"再一次","publisher":"測試日報","url":"https://news.example.org/2"}',
    'PT409', '這個場地已經是「暫停營業」了', '已經標過');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：暫停時用 id 讀得到，找攤位、地圖、搜尋、縣市件數都不列；恢復之後又列得出來
-- ---------------------------------------------------------------------
create function vltest.mp_listed(p_key text) returns text
language plpgsql stable as $$
declare
  v_id constant uuid := vltest.mp(p_key);
  v_lng constant double precision := (select v.lng from public.v_venue_cards v where v.id = vltest.mp('open'));
  v_lat constant double precision := (select v.lat from public.v_venue_cards v where v.id = vltest.mp('open'));
begin
  return pg_catalog.concat_ws('/',
    (select pg_catalog.count(*) from public.find_venues(p_include_unknown_legal => true, p_county_code => '10005', p_limit => 50) f
      where f.id = v_id),
    (select pg_catalog.count(*) from public.venues_in_bbox(v_lng - 0.01, v_lat - 0.01, v_lng + 0.01, v_lat + 0.01) b where b.id = v_id),
    (select pg_catalog.count(*) from public.search_venues('暫停測試市場') r where r.id = v_id),
    (select pg_catalog.count(*) from public.search_venues('暫停測試市場別名') r where r.id = v_id));
end
$$;
grant execute on function vltest.mp_listed(text) to anon, authenticated;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  m constant uuid := vltest.mp('main');
begin
  assert (select v.status::text from public.venues v where v.id = m) = 'temporarily_closed', 'anon 用 id 讀得到，狀態是暫停營業';
  assert (select s.kind::text || '|' || s.publisher from public.venues v join public.data_sources s on s.id = v.source_id
           where v.id = m) = 'news|測試日報', 'anon 讀得到憑什麼說暫停（來源）';
  assert (public.get_venue_detail(m::text) -> 'venue' ->> 'status') = 'temporarily_closed', '場地頁讀得到（一次讀完的那支）';
  assert (select pg_catalog.count(*) from public.venue_sessions s where s.venue_id = m) = 1, '營業時段還在（暫停前的資料）';
  assert vltest.mp_listed('main') = '0/0/0/0', '找攤位、地圖、搜尋（名稱、別名）都不列：' || vltest.mp_listed('main');
  assert (select c.venue_count from public.v_county_venue_counts c where c.county_code = '10005')
         = (select pg_catalog.count(*) from public.venues v
             where v.status = 'published' and v.district_code like '10005%'), '縣市件數不算暫停的';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 恢復營業（來源是官方網站）；寫入包標過歇業的也能改成暫停、恢復；暫停的能再標成歇業
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_before constant jsonb := vltest.mp_row('main');
  v_sessions constant jsonb := vltest.mp_sessions('main');
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
begin
  -- 官方網站：沒有發布單位也可以；只用事實。標題剛好 200 字可以
  v_res := public.admin_mark_venue_paused(vltest.mp('main'), 2, false, pg_catalog.jsonb_build_object(
    'kind', 'official_site', 'title', pg_catalog.repeat('題', 200), 'publisher', null, 'url', 'https://www.example.gov.tw/reopen'));
  assert (v_res ->> 'version')::int = 3 and v_res ->> 'previous_status' = 'temporarily_closed' and v_res ->> 'status' = 'published',
    '恢復營業：' || v_res::text;
  v_src := vltest.mp_source(v_res ->> 'source_id');
  assert v_src ->> 'kind' = 'official_site' and v_src -> 'publisher' = 'null'::jsonb and pg_catalog.char_length(v_src ->> 'title') = 200
     and v_src ->> 'license' = 'fact_only' and v_src ->> 'url' = 'https://www.example.gov.tw/reopen', '官方網站：' || v_src::text;
  v_row := vltest.mp_row('main');
  assert v_row ->> 'source_id' = v_res ->> 'source_id' and v_row ->> 'source_id' <> v_before ->> 'source_id', '來源換成說它又開了的那一筆';
  assert (v_row - 'status' - 'source_id' - 'version' - 'updated_at') = (v_before - 'status' - 'source_id' - 'version' - 'updated_at'),
    '恢復營業也只動狀態、來源、版本號（還是待驗證、沒有確認時間）';
  assert vltest.mp_sessions('main') = v_sessions, '營業時段不動';

  -- 已歇業（寫入包標的）→ 暫停營業；政府開放資料：授權標示照政府資料開放授權條款
  v_res := public.admin_mark_venue_paused(vltest.mp('closed'), vltest.mp_ver('closed'), true,
    '{"kind":"gov_open_data","title":"市場改建清單","publisher":"苗栗縣政府","url":"https://data.gov.tw/dataset/999997"}');
  v_src := vltest.mp_source(v_res ->> 'source_id');
  assert v_res ->> 'previous_status' = 'permanently_closed' and v_res ->> 'status' = 'temporarily_closed', '已歇業可以改成暫停營業';
  assert v_src ->> 'license' = 'ogdl_tw_v1' and (v_src ->> 'may_redistribute')::boolean
     and v_src ->> 'attribution_text' = '苗栗縣政府「市場改建清單」，依政府資料開放授權條款第1版提供', '政府開放資料：' || v_src::text;
  -- 已歇業（寫入包標的）→ 恢復營業；發布單位剛好 100 字可以
  v_res := public.admin_mark_venue_paused(vltest.mp('closed2'), vltest.mp_ver('closed2'), false, pg_catalog.jsonb_build_object(
    'kind', 'organizer_notice', 'title', '重新開幕公告', 'publisher', pg_catalog.repeat('會', 100), 'url', 'https://www.example.org/reopen'));
  assert v_res ->> 'previous_status' = 'permanently_closed' and v_res ->> 'status' = 'published'
     and pg_catalog.char_length(vltest.mp_source(v_res ->> 'source_id') ->> 'publisher') = 100, '已歇業可以改成恢復營業';
  -- 暫停營業 → 已歇業（後來確定不蓋了）：照舊用 admin_mark_venue_closed
  v_res := public.admin_mark_venue_closed(vltest.mp('paused'), vltest.mp_ver('paused'),
    '{"kind":"news","title":"不蓋了","publisher":"測試日報","url":"https://news.example.org/3"}');
  assert v_res ->> 'previous_status' = 'temporarily_closed' and v_res ->> 'status' = 'permanently_closed', '暫停的能再標成已歇業';
end
$$;
reset role;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert vltest.mp_listed('main') = '1/1/1/1', '恢復營業之後又列得出來：' || vltest.mp_listed('main');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 創辦人在 App「下架」改過的，寫入包兩個方向都動不到
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  src constant jsonb := '{"kind":"news","title":"舊聞","publisher":"測試日報","url":"https://news.example.org/old"}';
  v_res jsonb;
begin
  v_res := public.admin_set_venue_operating_status(vltest.mp('main'), vltest.mp_ver('main'), 'temporarily_closed', 'phone');
  assert v_res ->> 'status' = 'temporarily_closed', '前提：App 標暫停';
  perform vltest.expect_mp_error(vltest.mp('main'), vltest.mp_ver('main'), false, src, 'PT409',
    '這個場地有人查證過%', 'App 標的暫停，寫入包不能改成恢復營業');
  v_res := public.admin_set_venue_operating_status(vltest.mp('main'), vltest.mp_ver('main'), 'published', 'onsite');
  perform vltest.expect_mp_error(vltest.mp('main'), vltest.mp_ver('main'), true, src, 'PT409',
    '這個場地有人查證過%', 'App 確認恢復營業之後，寫入包不能再標暫停');
end
$$;
reset role;

rollback;
\o
