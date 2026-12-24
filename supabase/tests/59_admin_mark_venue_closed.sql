-- =====================================================================
-- 測試 59：寫入包標「已歇業」admin_mark_venue_closed（20261224000001，ADR-0017 補充二十六）
--   - 結構：SECURITY DEFINER、固定 search_path；anon／public 不能執行，authenticated 可呼叫（函式內再檢查管理員）
--   - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入（全 null 也一樣先擋權限）
--   - 參數錯誤 → PT400，什麼都沒寫入：場地 id、版本號、來源（型別、多的欄位、種類、標題、發布單位、網址）；
--     新聞與政府開放資料要填發布單位；檢查的先後順序（來源在找場地之前、找不到在版本號之前、版本號在狀態之前、
--     狀態在可信度之前）
--   - PT404：場地不存在、已刪除、已合併；PT409：版本號不符、草稿、已經歇業（連按兩次）、有人查證過
--   - 成功：四種來源（新聞、官方網站、主辦單位公告、政府開放資料）的授權與標示；公開與暫停營業的場地都可以標；
--     狀態、資料來源換新，可信度還是待驗證、確認時間還是沒有；名稱、位置、分類、營業時段與它的來源都不動；
--     稽核只記狀態、來源、版本號，記到管理員（查得到原本的來源）
--   - 標了之後：anon 用 id 讀得到（狀態、來源、營業時段都在），找攤位、地圖、搜尋、縣市件數都不列；
--     標錯了可以用 App「下架」的「恢復營業」改回來
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
-- ---------------------------------------------------------------------
create function vltest.mc(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.mc_' || p_key)::uuid
$$;
-- 屏東縣的場地（位置取屏東第一個區的代表點，一定在區界內）；可信度預設待驗證、沒有確認時間（Claude 寫入的樣子）
create function vltest.mc_venue(p_key text, p_name text, p_status public.venue_status,
                                p_level public.verification_level default 'unverified')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, aliases, location, location_method, status, legal_basis, venue_kind, manager_org,
                             source_id, verification_level, verified_at)
  values (p_name, array[p_name || '別名'],
          (select d.centroid from public.districts d where d.county_code = '10013' order by d.code limit 1),
          'pin', p_status, 'licensed_night_market', 'night_market', '歇業測試管理委員會',
          (select s.id from public.data_sources s where s.title = '歇業測試場地來源'), p_level,
          case when p_level = 'unverified' then null else pg_catalog.now() - interval '30 days' end)
  returning id into v;
  perform pg_catalog.set_config('vltest.mc_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.mc_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = p_id
$$;
create function vltest.mc_ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.mc(p_key)
$$;
create function vltest.mc_source(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
create function vltest.mc_n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
-- 場地的營業時段（含來源），標歇業前後要一模一樣
create function vltest.mc_sessions(p_venue uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) order by s.id) from public.venue_sessions s where s.venue_id = p_venue
$$;
create function vltest.mc_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 場地、時段、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.mc_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sessions', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) order by s.id) from public.venue_sessions s),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_mc_error(p_id uuid, p_version int, p_source jsonb, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.mc_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_mark_venue_closed(p_id, p_version, p_source);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.mc_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料：屏東縣的場地
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '歇業測試場地來源'), ('official_site', '歇業測試時段來源');
do $$
begin
  perform vltest.mc_venue('main', '歇業測試夜市', 'published');
  perform vltest.mc_venue('site', '歇業官網夜市', 'published');
  perform vltest.mc_venue('notice', '歇業公告夜市', 'published');
  perform vltest.mc_venue('gov', '歇業開放資料夜市', 'temporarily_closed');
  perform vltest.mc_venue('draft', '歇業草稿夜市', 'draft');
  perform vltest.mc_venue('closed', '歇業已經歇業', 'permanently_closed');
  perform vltest.mc_venue('verified', '歇業官方確認', 'published', 'official_confirmed');
  perform vltest.mc_venue('staff', '歇業本站查證', 'published', 'staff_verified');
  perform vltest.mc_venue('community', '歇業使用者回報', 'published', 'community_reported');
  perform vltest.mc_venue('merged', '歇業已合併', 'published');
  perform vltest.mc_venue('deleted', '歇業已刪除', 'published');
end
$$;
update public.venues set status = 'merged', merged_into_id = vltest.mc('main') where id = vltest.mc('merged');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.mc('deleted');
-- 要標歇業的場地有營業時段，時段的來源和場地不同筆
insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, source_id)
values (vltest.mc('main'), 'night_market', '{"kind":"weekly","byday":[3,6]}', '17:00', '23:30', false,
        (select s.id from public.data_sources s where s.title = '歇業測試時段來源'));

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_mark_venue_closed(uuid,integer,jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_mark_venue_closed 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), '固定 search_path';
  assert (select p.provolatile from pg_proc p where p.oid = v_fn) = 'v', '會寫資料（volatile，測試 46 的稽核情境會檢查）';
  assert not has_function_privilege('anon', v_fn, 'execute') and not has_function_privilege('public', v_fn, 'execute'),
    'anon／public 不能標歇業';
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
  perform vltest.expect_error('select public.admin_mark_venue_closed(null, null, null)', '42501', 'anon 標歇業');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_mc_error(null, null, null, 'PT403', '需要管理員權限%', '一般帳號（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_mc_error(null, null, null, 'PT403', '需要管理員權限%', '審核員（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_mc_error(null, null, null, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（全 null）');
  perform vltest.expect_mc_error(vltest.mc('main'), 1,
    '{"kind":"news","title":"歇業權限測試","publisher":"測試日報","url":"https://news.example.org/1"}',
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
  m constant uuid := vltest.mc('main');
  v_ghost constant uuid := '00000000-0000-4000-8000-0000000000ac';
  src constant jsonb := '{"kind":"news","title":"歇業測試夜市走入歷史","publisher":"測試日報","url":"https://news.example.org/2021/03/closed"}';
  v_bad text;
begin
  -- 場地 id、版本號
  perform vltest.expect_mc_error(null, 1, src, 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_mc_error(m, null, src, 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_mc_error(m, 0, src, 'PT400', '缺少版本號%', '版本號 0');
  -- 來源：型別與欄位
  perform vltest.expect_mc_error(m, 1, null, 'PT400', '缺少資料來源%', '沒有來源');
  perform vltest.expect_mc_error(m, 1, 'null'::jsonb, 'PT400', '缺少資料來源%', '來源是 JSON null');
  perform vltest.expect_mc_error(m, 1, pg_catalog.jsonb_build_array(src), 'PT400', '缺少資料來源%', '來源是陣列');
  perform vltest.expect_mc_error(m, 1, src || '{"license":"x","note":"y"}', 'PT400', '資料來源不收這些欄位：license, note', '來源多欄位');
  perform vltest.expect_mc_error(m, 1, src || '{"title":1}', 'PT400', '資料來源的欄位都要是文字', '標題不是文字');
  -- 來源：種類（使用者投稿、電話、現場是有人確認過的，用 App「下架」）
  foreach v_bad in array array['other', 'official_social', 'phone_call', 'field_visit', 'user_submission', 'partner', 'NEWS', ''] loop
    perform vltest.expect_mc_error(m, 1, src || pg_catalog.jsonb_build_object('kind', v_bad), 'PT400',
      '歇業的來源只能是%', '不收的來源種類：' || v_bad);
  end loop;
  perform vltest.expect_mc_error(m, 1, src - 'kind', 'PT400', '歇業的來源只能是%', '沒有來源種類');
  -- 來源：標題
  perform vltest.expect_mc_error(m, 1, src - 'title', 'PT400', '請填來源的標題%', '沒有標題');
  perform vltest.expect_mc_error(m, 1, src || '{"title":"　 "}', 'PT400', '請填來源的標題%', '標題只有空白');
  perform vltest.expect_mc_error(m, 1, src || pg_catalog.jsonb_build_object('title', pg_catalog.repeat('題', 201)), 'PT400',
    '來源的標題不能超過 200 字%', '標題 201 字');
  perform vltest.expect_mc_error(m, 1, src || pg_catalog.jsonb_build_object('title', E'走入\n歷史'), 'PT400',
    '%不能有換行等控制字元', '標題有換行');
  -- 來源：發布單位
  perform vltest.expect_mc_error(m, 1, src - 'publisher', 'PT400', '新聞報導要填是哪一家媒體%', '新聞沒寫媒體');
  perform vltest.expect_mc_error(m, 1, src || '{"publisher":"　"}', 'PT400', '新聞報導要填是哪一家媒體%', '新聞的媒體只有空白');
  perform vltest.expect_mc_error(m, 1, src || '{"kind":"gov_open_data","publisher":null}', 'PT400',
    '政府開放資料要填發布機關%', '開放資料沒寫機關');
  perform vltest.expect_mc_error(m, 1, src || pg_catalog.jsonb_build_object('publisher', pg_catalog.repeat('報', 101)), 'PT400',
    '發布單位不能超過 100 字%', '發布單位 101 字');
  -- 來源：網址
  perform vltest.expect_mc_error(m, 1, src - 'url', 'PT400', '標已歇業一定要附來源的網址', '沒有網址');
  perform vltest.expect_mc_error(m, 1, src || '{"url":" "}', 'PT400', '標已歇業一定要附來源的網址', '網址只有空白');
  perform vltest.expect_mc_error(m, 1, src || '{"url":"http://news.example.org/1"}', 'PT400', '網址要以 https:// 開頭%', 'http 網址');
  perform vltest.expect_mc_error(m, 1, src || '{"url":"https://user:pw@news.example.org/1"}', 'PT400',
    '網址要以 https:// 開頭%', '網址有帳號密碼');
  -- 先後順序：id 先於版本號；版本號先於來源；來源先於找場地
  perform vltest.expect_mc_error(null, null, null, 'PT400', '缺少場地 id', '順序：缺 id 最先');
  perform vltest.expect_mc_error(m, null, null, 'PT400', '缺少版本號%', '順序：版本號先於來源');
  perform vltest.expect_mc_error(v_ghost, 1, src - 'url', 'PT400', '標已歇業一定要附來源的網址', '順序：來源先於找場地');

  -- 找不到（在版本號之前）
  perform vltest.expect_mc_error(v_ghost, 1, src, 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_mc_error(vltest.mc('deleted'), 99, src, 'PT404', '找不到這個場地%', '已刪除的場地（版本號也不對）');
  perform vltest.expect_mc_error(vltest.mc('merged'), 99, src, 'PT404', '找不到這個場地%', '已合併的場地（版本號也不對）');
  -- 版本號（在狀態之前）
  perform vltest.expect_mc_error(m, 2, src, 'PT409', '這個場地在你打開之後被改過了%', '版本號不符');
  perform vltest.expect_mc_error(vltest.mc('draft'), 99, src, 'PT409', '這個場地在你打開之後被改過了%', '順序：版本號先於狀態');
  -- 狀態
  perform vltest.expect_mc_error(vltest.mc('draft'), vltest.mc_ver('draft'), src, 'PT409', '草稿還沒公開%', '草稿不能標歇業');
  perform vltest.expect_mc_error(vltest.mc('closed'), vltest.mc_ver('closed'), src, 'PT409', '這個場地已經是「已歇業」了', '已經歇業');
  -- 有人查證過（官方確認、本站查證、使用者回報）
  foreach v_bad in array array['verified', 'staff', 'community'] loop
    perform vltest.expect_mc_error(vltest.mc(v_bad), vltest.mc_ver(v_bad), src, 'PT409',
      '這個場地有人查證過，不能只照資料標已歇業%', '有人查證過：' || v_bad);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- 成功：新聞（公開的場地）
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.mc('main');
  v_before constant jsonb := vltest.mc_row(m);
  v_sessions constant jsonb := vltest.mc_sessions(m);
  v_n constant bigint := vltest.mc_n_sources();
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  assert v_before ->> 'verification_level' = 'unverified' and v_before -> 'verified_at' = 'null'::jsonb, '前提：待驗證、沒有確認時間';
  assert pg_catalog.jsonb_array_length(v_sessions) = 1, '前提：有一個營業時段';

  v_res := public.admin_mark_venue_closed(m, 1, '{"kind":"news","title":"　歇業測試夜市走入歷史 ","publisher":" 測試日報　","url":" https://news.example.org/2021/03/closed "}');
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id' and v_res ->> 'name' = '歇業測試夜市',
    '回傳場地 id、代碼、名稱';
  assert (v_res ->> 'version')::int = 2 and v_res ->> 'previous_status' = 'published' and v_res ->> 'status' = 'permanently_closed',
    '回傳版本號、原本與現在的狀態：' || v_res::text;

  -- 來源：新聞只用事實、不能再散布、沒有授權標示；文字去頭尾空白（含全形）
  assert vltest.mc_n_sources() = v_n + 1, '建了一個來源';
  v_src := vltest.mc_source((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'news' and v_src ->> 'title' = '歇業測試夜市走入歷史' and v_src ->> 'publisher' = '測試日報'
     and v_src ->> 'url' = 'https://news.example.org/2021/03/closed' and v_src ->> 'license' = 'fact_only'
     and not (v_src ->> 'may_redistribute')::boolean and v_src -> 'attribution_text' = 'null'::jsonb
     and v_src ->> 'retrieved_at' is not null, '新聞的來源：' || v_src::text;

  -- 場地：只有狀態、來源、版本號變了
  v_row := vltest.mc_row(m);
  assert v_row ->> 'status' = 'permanently_closed' and v_row ->> 'source_id' = v_res ->> 'source_id', '狀態與來源';
  assert (v_row - 'status' - 'source_id' - 'version' - 'updated_at') = (v_before - 'status' - 'source_id' - 'version' - 'updated_at'),
    '可信度（待驗證）、確認時間（沒有）、名稱、位置、分類、管理單位、沒有刪除…都不動';
  assert vltest.mc_sessions(m) = v_sessions, '營業時段（和它自己的來源）不動';

  -- 稽核：記到管理員、只記改了的欄位、查得到原本的來源（要改回來時用）
  v_audit := vltest.mc_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['source_id', 'status', 'version'], '稽核只記狀態、來源、版本號：' || v_keys::text;
  assert v_audit -> 'diff' -> 'source_id' -> 'old' = v_before -> 'source_id', '稽核查得到原本的來源';
  assert (vltest.mc_audit('data_sources', (v_res ->> 'source_id')::uuid) ->> 'actor')::uuid = vltest.admin_id(), '來源的稽核記到管理員';

  -- 再送一次：舊的版本號、新的版本號都不行，也不會多建來源
  perform vltest.expect_mc_error(m, 1, '{"kind":"news","title":"再一次","publisher":"測試日報","url":"https://news.example.org/2"}',
    'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_mc_error(m, 2, '{"kind":"news","title":"再一次","publisher":"測試日報","url":"https://news.example.org/2"}',
    'PT409', '這個場地已經是「已歇業」了', '已經標過');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：官方網站、主辦單位公告、政府開放資料（暫停營業的場地）
-- ---------------------------------------------------------------------
do $$
declare
  v_res jsonb;
  v_src jsonb;
begin
  -- 官方網站：沒有發布單位也可以；只用事實。標題剛好 200 字、發布單位剛好 100 字可以
  v_res := public.admin_mark_venue_closed(vltest.mc('site'), vltest.mc_ver('site'), pg_catalog.jsonb_build_object(
    'kind', 'official_site', 'title', pg_catalog.repeat('題', 200), 'publisher', null, 'url', 'https://www.example.gov.tw/closed'));
  v_src := vltest.mc_source((v_res ->> 'source_id')::uuid);
  assert v_res ->> 'status' = 'permanently_closed' and v_src ->> 'kind' = 'official_site' and v_src -> 'publisher' = 'null'::jsonb
     and pg_catalog.char_length(v_src ->> 'title') = 200 and v_src ->> 'license' = 'fact_only'
     and not (v_src ->> 'may_redistribute')::boolean, '官方網站：' || v_src::text;

  v_res := public.admin_mark_venue_closed(vltest.mc('notice'), vltest.mc_ver('notice'), pg_catalog.jsonb_build_object(
    'kind', 'organizer_notice', 'title', '結束營業公告', 'publisher', pg_catalog.repeat('會', 100), 'url', 'https://www.example.org/bye'));
  v_src := vltest.mc_source((v_res ->> 'source_id')::uuid);
  assert v_res ->> 'status' = 'permanently_closed' and v_src ->> 'kind' = 'organizer_notice'
     and pg_catalog.char_length(v_src ->> 'publisher') = 100 and v_src ->> 'license' = 'fact_only', '主辦單位公告：' || v_src::text;

  -- 暫停營業 → 已歇業；政府開放資料：授權標示照政府資料開放授權條款
  v_res := public.admin_mark_venue_closed(vltest.mc('gov'), vltest.mc_ver('gov'),
    '{"kind":"gov_open_data","title":"廢止市場清單","publisher":"屏東縣政府","url":"https://data.gov.tw/dataset/999998"}');
  v_src := vltest.mc_source((v_res ->> 'source_id')::uuid);
  assert v_res ->> 'previous_status' = 'temporarily_closed' and v_res ->> 'status' = 'permanently_closed', '暫停營業可以標成已歇業';
  assert v_src ->> 'license' = 'ogdl_tw_v1' and (v_src ->> 'may_redistribute')::boolean
     and v_src ->> 'attribution_text' = '屏東縣政府「廢止市場清單」，依政府資料開放授權條款第1版提供', '政府開放資料：' || v_src::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：用 id 讀得到（狀態、來源、營業時段；收藏與舊連結靠這個），找攤位、地圖、搜尋、縣市件數都不列
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  m constant uuid := vltest.mc('main');
  -- 對照組：同一個地點、還在營業的場地都找得到（證明下面的「不列」不是查詢本來就找不到）
  ok constant uuid := vltest.mc('verified');
  v_lng constant double precision := (select v.lng from public.v_venue_cards v where v.id = vltest.mc('verified'));
  v_lat constant double precision := (select v.lat from public.v_venue_cards v where v.id = vltest.mc('verified'));
begin
  assert (select v.status::text from public.venues v where v.id = m) = 'permanently_closed', 'anon 用 id 讀得到，狀態是已歇業';
  assert (select c.status::text from public.v_venue_cards c where c.id = m) = 'permanently_closed', '場地頁讀的 view 狀態也是已歇業';
  assert (select s.kind::text || '|' || s.publisher from public.venues v join public.data_sources s on s.id = v.source_id
           where v.id = m) = 'news|測試日報', 'anon 讀得到憑什麼說歇業（來源）';
  assert (select pg_catalog.count(*) from public.venue_sessions s where s.venue_id = m) = 1, '營業時段還在（歷史參考）';

  assert not exists (select 1 from public.find_venues(p_include_unknown_legal => true, p_county_code => '10013', p_limit => 50) f
                      where f.id = m), '找攤位不列';
  assert exists (select 1 from public.find_venues(p_include_unknown_legal => true, p_county_code => '10013', p_limit => 50) f
                  where f.id = ok), '對照：營業中的找攤位找得到';
  assert not exists (select 1 from public.venues_in_bbox(v_lng - 0.01, v_lat - 0.01, v_lng + 0.01, v_lat + 0.01) b where b.id = m),
    '地圖不列';
  assert exists (select 1 from public.venues_in_bbox(v_lng - 0.01, v_lat - 0.01, v_lng + 0.01, v_lat + 0.01) b where b.id = ok),
    '對照：營業中的地圖找得到';
  assert not exists (select 1 from public.search_venues('歇業測試夜市') r where r.id = m), '搜尋（名稱）不列';
  assert not exists (select 1 from public.search_venues('歇業測試夜市別名') r where r.id = m), '搜尋（別名）不列';
  assert exists (select 1 from public.search_venues('歇業官方確認別名') r where r.id = ok), '對照：營業中的搜尋（別名）找得到';
  -- 縣市件數：屏東縣只剩還在營業的 3 個（官方確認、本站查證、使用者回報）
  assert (select c.venue_count from public.v_county_venue_counts c where c.county_code = '10013')
         = (select pg_catalog.count(*) from public.venues v
             where v.status = 'published' and v.district_code like '10013%'), '縣市件數不算已歇業的';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 標錯了：App「下架」的「恢復營業」改得回來
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_set_venue_operating_status(vltest.mc('main'), vltest.mc_ver('main'), 'published', 'phone');
  assert v_res ->> 'previous_status' = 'permanently_closed' and v_res ->> 'status' = 'published', '恢復營業：' || v_res::text;
end
$$;
reset role;

rollback;
\o
