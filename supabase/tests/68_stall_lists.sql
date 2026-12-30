-- =====================================================================
-- 測試 68：場地攤位清單與「我要賣什麼」查詢（20261211000002、20261231000001，ADR-0020）
--   - 結構：兩張表開 RLS、有 t99_audit；created_by 不公開；admin_put_stall_lists 是 SECURITY DEFINER、
--     固定 search_path、anon 不能執行；兩支公開查詢是 SECURITY INVOKER、anon 可以執行
--   - 寫入權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--   - 寫入參數錯誤 → PT400／PT404，什麼都沒寫入（第二筆錯，第一筆也不寫）
--   - 寫入成功：新增（建一筆來源：授權與出處文字照政府開放資料）、內容一樣不寫（不建來源、沒有稽核）、
--     同一份資料集新版整份換掉、不同資料集並存、同一次呼叫共用一筆來源、草稿場地可以寫、
--     文字去頭尾空白（含全形）、一律待驗證、稽核記到管理員
--   - 公開端：anon 只看得到公開場地的清單（草稿、刪除的看不到）；get_venue_stall_lists 的形狀與排序
--   - search_stall_items：參數檢查；有人賣／清冊上沒有／不知道＋沒有清單的數量；台／臺、全半形正規化；
--     縣市範圍；只算公開、還在營業的場地（暫停營業算、已歇業、草稿、刪除不算）；
--     判斷得出來的最新清單說了算；每組上限與總數；各縣市有清單的場地數；anon 與管理員結果相同
--   - 現在能報名的排前面（「沒有寫到」「看不出來」兩組）、每組有幾個；刪掉的、過了截止日的、暫停營業的不算
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）
-- ---------------------------------------------------------------------
create function vltest.sl(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.sl_' || p_key)::uuid
$$;
-- 臺南市的場地（位置取臺南第一個區的代表點，一定在區界內）
create function vltest.sl_venue(p_key text, p_name text, p_status public.venue_status)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, source_id)
  values (p_name,
          (select d.centroid from public.districts d where d.county_code = '67000' order by d.code limit 1),
          'pin', p_status, 'licensed_night_market', 'night_market',
          (select s.id from public.data_sources s where s.title = '攤位清單測試場地來源'))
  returning id into v;
  perform pg_catalog.set_config('vltest.sl_' || p_key, v::text, true);
  return v;
end
$$;
-- 清單、營業項目、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.sl_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'lists', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) order by l.id) from public.venue_stall_lists l),
    'items', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) order by i.list_id, i.label)
                from public.venue_stall_list_items i),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.sl_n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.sl_n_audit() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from private.audit_log
$$;
-- 稽核紀錄（private 只有 SECURITY DEFINER 讀得到）
create function vltest.sl_audit(p_table text, p_action text) returns table (row_id uuid, actor_id uuid, diff jsonb)
language sql stable security definer set search_path = '' as $$
  select l.row_id, l.actor_id, l.diff from private.audit_log l where l.table_name = p_table and l.action::text = p_action
$$;
create function vltest.sl_row(p_list uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(l) from public.venue_stall_lists l where l.id = p_list
$$;
create function vltest.sl_items(p_list uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(i.label, i.stall_count) order by i.label collate "C"), '[]')
  from public.venue_stall_list_items i where i.list_id = p_list
$$;
create function vltest.sl_source(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_put_error(p_source jsonb, p_lists jsonb, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.sl_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_put_stall_lists(p_source, p_lists);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.sl_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
create function vltest.expect_search_error(p_query text, p_county text, p_limit int, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_state text;
  v_msg text;
begin
  begin
    perform public.search_stall_items(p_query, p_county, p_limit);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> 'PT400' or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 PT400 「%」，實際 % 「%」', p_label, p_msg_like, v_state, v_msg;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 一組結果裡的場地名稱（照回傳順序）
create function vltest.sl_names(p_res jsonb, p_group text) returns text[] language sql immutable as $$
  select coalesce(pg_catalog.array_agg(x.v ->> 'name' order by x.o), '{}')
  from pg_catalog.jsonb_array_elements(p_res -> p_group -> 'venues') with ordinality as x(v, o)
$$;
create function vltest.sl_entry(p_res jsonb, p_group text, p_name text) returns jsonb language sql immutable as $$
  select x.v from pg_catalog.jsonb_array_elements(p_res -> p_group -> 'venues') as x(v) where x.v ->> 'name' = p_name
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料：臺南市的場地（示意資料在臺中市：北區民俗夜市、南屯黃昏市場、西屯觀光夜市、東區第一市場有清單）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '攤位清單測試場地來源');
do $$
begin
  perform vltest.sl_venue('a', '清單測試甲夜市', 'published');
  perform vltest.sl_venue('b', '清單測試乙夜市', 'temporarily_closed');
  perform vltest.sl_venue('c', '清單測試丙市場', 'published');
  perform vltest.sl_venue('d', '清單測試丁市場', 'published');
  perform vltest.sl_venue('e', '清單測試戊已歇業', 'permanently_closed');
  perform vltest.sl_venue('f', '清單測試己草稿', 'draft');
  perform vltest.sl_venue('g', '清單測試庚之後刪除', 'published');
  perform vltest.sl_venue('h', '清單測試辛已合併', 'draft');
  perform vltest.sl_venue('i', '清單測試壬已刪除', 'published');
  perform vltest.sl_venue('n', '清單測試癸沒有清單', 'published');
end
$$;
update public.venues set status = 'merged', merged_into_id = vltest.sl('a') where id = vltest.sl('h');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.sl('i');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_put constant regprocedure := 'public.admin_put_stall_lists(jsonb,jsonb)'::regprocedure;
  v_get constant regprocedure := 'public.get_venue_stall_lists(uuid)'::regprocedure;
  v_find constant regprocedure := 'public.search_stall_items(text,text,integer)'::regprocedure;
  t text;
begin
  foreach t in array array['venue_stall_lists', 'venue_stall_list_items'] loop
    assert (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass), t || '：要開 RLS';
    assert exists (select 1 from pg_trigger tg where tg.tgrelid = ('public.' || t)::regclass and tg.tgname = 't99_audit'
                     and tg.tgfoid = 'private.tg_audit'::regproc and tg.tgtype = 29), t || '：要有 t99_audit';
    assert not has_table_privilege('anon', 'public.' || t, 'INSERT') and not has_table_privilege('anon', 'public.' || t, 'DELETE'),
      t || '：anon 不能寫';
  end loop;
  assert not has_column_privilege('anon', 'public.venue_stall_lists', 'created_by', 'SELECT')
     and not has_column_privilege('authenticated', 'public.venue_stall_lists', 'created_by', 'SELECT'),
    'created_by 不公開';
  assert has_column_privilege('anon', 'public.venue_stall_lists', 'as_of', 'SELECT')
     and has_column_privilege('anon', 'public.venue_stall_list_items', 'label_norm', 'SELECT'), '公開欄位可以讀';

  assert (select p.prosecdef from pg_proc p where p.oid = v_put), 'admin_put_stall_lists 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_put), 'admin_put_stall_lists 固定 search_path';
  assert not has_function_privilege('anon', v_put, 'execute') and not has_function_privilege('public', v_put, 'execute'),
    'anon／public 不能寫入攤位清單';
  assert has_function_privilege('authenticated', v_put, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
  assert not (select p.prosecdef from pg_proc p where p.oid = v_get) and not (select p.prosecdef from pg_proc p where p.oid = v_find),
    '公開查詢是 SECURITY INVOKER（RLS 照樣過濾）';
  assert (select p.provolatile from pg_proc p where p.oid = v_get) = 's' and (select p.provolatile from pg_proc p where p.oid = v_find) = 's',
    '公開查詢是 stable';
  assert has_function_privilege('anon', v_get, 'execute') and has_function_privilege('anon', v_find, 'execute'),
    'anon 可以查';
end
$$;

-- ---------------------------------------------------------------------
-- 寫入權限：沒有權限的人什麼都寫不進去（全 null 參數也一樣先擋權限）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select public.admin_put_stall_lists(null, null)', '42501', 'anon 寫入攤位清單');
  perform vltest.expect_error('insert into public.venue_stall_lists (venue_id, source_id, dataset_url, kind, is_complete, as_of, total_stalls) '
    || 'select venue_id, source_id, dataset_url, kind, is_complete, as_of, total_stalls from public.venue_stall_lists limit 1',
    '42501', 'anon 直接寫表');
  perform vltest.expect_error('select created_by from public.venue_stall_lists', '42501', 'anon 讀 created_by');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_put_error(null, null, 'PT403', '%管理員%', '一般帳號（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_put_error(null, null, 'PT403', '%管理員%', '審核員（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_put_error(null, null, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（全 null）');
  perform vltest.expect_put_error(
    '{"kind":"gov_open_data","title":"權限測試","publisher":"臺南市政府","url":"https://data.gov.tw/dataset/1"}',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('venue_id', vltest.sl('a'), 'kind', 'items',
      'is_complete', true, 'as_of', '2025-06-10', 'total_stalls', 1, 'items', '[["地瓜球",1]]'::jsonb)),
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  src constant jsonb := '{"kind":"gov_open_data","title":"臺南市已取得許可設置夜市攤位營業項目","publisher":"臺南市政府經濟發展局","url":"https://data.gov.tw/dataset/128848"}';
  a constant uuid := vltest.sl('a');
  ok jsonb;
  big jsonb;
begin
  ok := pg_catalog.jsonb_build_object('venue_id', a, 'kind', 'items', 'is_complete', true, 'as_of', '2025-06-10',
                                      'total_stalls', 3, 'items', '[["地瓜球",2],["雞排",1]]'::jsonb);
  -- 來源
  perform vltest.expect_put_error(null, pg_catalog.jsonb_build_array(ok), 'PT400', '缺少資料來源', '沒有來源');
  perform vltest.expect_put_error('[]', pg_catalog.jsonb_build_array(ok), 'PT400', '缺少資料來源', '來源不是物件');
  perform vltest.expect_put_error(src || '{"license":"x"}', pg_catalog.jsonb_build_array(ok), 'PT400', '%不收這些欄位：license', '來源多欄位');
  perform vltest.expect_put_error(src || '{"title":1}', pg_catalog.jsonb_build_array(ok), 'PT400', '%都要是文字', '來源欄位不是文字');
  perform vltest.expect_put_error(src || '{"kind":"other"}', pg_catalog.jsonb_build_array(ok), 'PT400', '%只能是政府開放資料%', '自己整理不行');
  perform vltest.expect_put_error(src - 'kind', pg_catalog.jsonb_build_array(ok), 'PT400', '%只能是政府開放資料%', '沒有來源種類');
  perform vltest.expect_put_error(src || '{"title":"　 "}', pg_catalog.jsonb_build_array(ok), 'PT400', '請填資料名稱%', '空白名稱');
  perform vltest.expect_put_error(src || pg_catalog.jsonb_build_object('title', pg_catalog.repeat('名', 201)),
    pg_catalog.jsonb_build_array(ok), 'PT400', '資料名稱不能超過 200 字%', '名稱太長');
  perform vltest.expect_put_error(src - 'publisher', pg_catalog.jsonb_build_array(ok), 'PT400', '政府開放資料要填發布機關%', '沒有發布機關');
  perform vltest.expect_put_error(src - 'url', pg_catalog.jsonb_build_array(ok), 'PT400', '攤位清單一定要附資料的網址', '沒有網址');
  perform vltest.expect_put_error(src || '{"url":"http://data.gov.tw/dataset/128848"}', pg_catalog.jsonb_build_array(ok),
    'PT400', '網址要以 https:// 開頭%', 'http 網址');
  -- 清單陣列
  perform vltest.expect_put_error(src, null, 'PT400', '缺少攤位清單%', '沒有清單');
  perform vltest.expect_put_error(src, ok, 'PT400', '缺少攤位清單%', '清單不是陣列');
  perform vltest.expect_put_error(src, '[]', 'PT400', '一次寫 1–200 個場地%', '空陣列');
  select pg_catalog.jsonb_agg(ok) into big from pg_catalog.generate_series(1, 201);
  perform vltest.expect_put_error(src, big, 'PT400', '一次寫 1–200 個場地的攤位清單（收到 201 個）', '超過 200 個');
  perform vltest.expect_put_error(src, '["x"]', 'PT400', '第 1 筆清單要是物件', '不是物件');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"note":"x"}'), 'PT400', '第 1 筆清單不收這些欄位：note', '多欄位');
  -- 場地
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"venue_id":"abc"}'), 'PT400', '第 1 筆清單的場地代碼不對', '代碼格式');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok - 'venue_id'), 'PT400', '第 1 筆清單的場地代碼不對', '沒有場地');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('venue_id', gen_random_uuid())),
    'PT404', '第 1 筆清單：找不到場地%', '不存在的場地');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('venue_id', vltest.sl('i'))),
    'PT404', '第 1 筆清單：找不到場地%', '已刪除的場地');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('venue_id', vltest.sl('h'))),
    'PT404', '第 1 筆清單：找不到場地%', '已合併的場地');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok, ok), 'PT400', '第 2 筆清單：同一個場地在這次寫入出現兩次', '重複場地');
  -- 種類、完整、日期
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"kind":"stalls"}'), 'PT400', '第 1 筆清單的種類只能是%', '種類不對');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"kind":["items"]}'), 'PT400', '第 1 筆清單的種類只能是%', '種類不是文字');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok - 'is_complete'), 'PT400', '%is_complete%', '沒寫完整');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"is_complete":"true"}'), 'PT400', '%is_complete%', '完整是文字');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok - 'as_of'), 'PT400', '第 1 筆清單要有資料日期', '沒有日期');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"as_of":"2025/06/10"}'), 'PT400', '第 1 筆清單的資料日期要寫成%', '日期格式');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"as_of":"2025-02-30"}'), 'PT400', '第 1 筆清單的資料日期不是有效的日期%', '不存在的日期');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"as_of":"1999-12-31"}'), 'PT400', '%年份要在 2000–2099 之間', '太早');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('as_of', public.taipei_today() + 1)),
    'PT400', '第 1 筆清單的資料日期不能是未來的日期', '未來的日期');
  -- 攤數
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok - 'total_stalls'), 'PT400', '第 1 筆清單的總攤數要是 1–5000 的整數', '沒有總攤數');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"total_stalls":"3"}'), 'PT400', '%總攤數要是 1–5000 的整數', '總攤數是文字');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"total_stalls":0}'), 'PT400', '%總攤數要是 1–5000 的整數', '總攤數 0');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"total_stalls":5001}'), 'PT400', '%總攤數要是 1–5000 的整數', '總攤數太多');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"total_stalls":2.5}'), 'PT400', '%總攤數要是 1–5000 的整數', '總攤數有小數');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"vacant_stalls":-1}'), 'PT400', '第 1 筆清單的空攤數要是 0–5000 的整數', '空攤負數');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"vacant_stalls":"1"}'), 'PT400', '%空攤數要是 0–5000 的整數', '空攤是文字');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"total_stalls":4}'), 'PT400',
    '第 1 筆清單是逐攤營業項目：總攤數（4）要等於各項攤數加總（3）', '逐攤總數不合');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"kind":"categories","total_stalls":2}'), 'PT400',
    '第 1 筆清單的各分類攤數加總（3）比總攤數（2）多', '分類加總太多');
  -- 營業項目
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok - 'items'), 'PT400', '第 1 筆清單沒有營業項目%', '沒有項目');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":{}}'), 'PT400', '第 1 筆清單沒有營業項目%', '項目不是陣列');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[]}'), 'PT400', '第 1 筆清單的營業項目要 1–1000 種（收到 0 種）', '空項目');
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array('項目' || g, 1)) into big from pg_catalog.generate_series(1, 1001) g;
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('items', big, 'total_stalls', 1001)),
    'PT400', '第 1 筆清單的營業項目要 1–1000 種（收到 1001 種）', '超過 1000 種');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球",2],"雞排"]}'), 'PT400',
    '第 1 筆清單的第 2 個營業項目要寫成%', '項目不是陣列');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球"]]}'), 'PT400', '%第 1 個營業項目要寫成%', '少攤數');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球",1,2]]}'), 'PT400', '%第 1 個營業項目要寫成%', '多一個值');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球","3"]]}'), 'PT400', '%第 1 個營業項目要寫成%', '攤數是文字');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球",1.5]]}'), 'PT400', '%第 1 個營業項目要寫成%', '攤數有小數');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球",0]]}'), 'PT400', '%第 1 個營業項目要寫成%', '攤數 0');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球",-1]]}'), 'PT400', '%第 1 個營業項目要寫成%', '攤數負數');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["地瓜球",5001]]}'), 'PT400', '%第 1 個營業項目要寫成%', '攤數太多');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[[1,3]]}'), 'PT400', '%第 1 個營業項目要寫成%', '項目不是文字');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["　 ",3]]}'), 'PT400',
    '第 1 筆清單的第 1 個營業項目要 1–40 字%', '空白項目');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["、、。",3]]}'), 'PT400',
    '%第 1 個營業項目要 1–40 字、不能只有標點%', '只有標點');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('items',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array('雞排', 2), pg_catalog.jsonb_build_array(pg_catalog.repeat('球', 41), 1)))),
    'PT400', '%第 2 個營業項目要 1–40 字%', '項目太長');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('items',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(pg_catalog.repeat('球', 20000), 3)))),
    'PT400', '%第 1 個營業項目要 1–40 字%', '超長項目（不能丟給 normalize_zh）');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('items',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(E'地瓜\n球', 3)))), 'PT400', '%第 1 個營業項目要 1–40 字%', '中間換行');
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok || '{"items":[["台式香腸",2],["臺式 香腸",1]]}'), 'PT400',
    '第 1 筆清單的營業項目重複了%', '正規化後重複');
  -- 整批不寫：第一筆對、第二筆錯
  perform vltest.expect_put_error(src, pg_catalog.jsonb_build_array(ok,
    ok || pg_catalog.jsonb_build_object('venue_id', vltest.sl('c'), 'as_of', '2025-13-01')), 'PT400',
    '第 2 筆清單的資料日期不是有效的日期%', '第二筆錯整批不寫');
end
$$;

-- ---------------------------------------------------------------------
-- 寫入成功（管理員 aal2）
-- ---------------------------------------------------------------------
do $$
declare
  src constant jsonb := '{"kind":"gov_open_data","title":"  臺南市已取得許可設置夜市攤位營業項目 ","publisher":"臺南市政府經濟發展局","url":"https://data.gov.tw/dataset/128848"}';
  src_old constant jsonb := '{"kind":"official_site","title":"舊版清冊","url":"https://data.gov.tw/dataset/84927"}';
  src_cat constant jsonb := '{"kind":"gov_open_data","title":"臺南市各區公有零售市場攤位數","publisher":"臺南市政府經濟發展局","url":"https://data.gov.tw/dataset/142894"}';
  src_part constant jsonb := '{"kind":"organizer_notice","title":"招商公告","publisher":"丁市場自治會","url":"https://example.org/notice"}';
  a_list jsonb;
  r jsonb;
  v_n_src bigint;
  v_n_audit bigint;
  v_list uuid;
  v_list2 uuid;
  v_s jsonb;
begin
  a_list := pg_catalog.jsonb_build_object('venue_id', vltest.sl('a'), 'kind', 'items', 'is_complete', true,
    'as_of', '2025-06-10', 'total_stalls', 10, 'vacant_stalls', 2,
    'items', '[["　地瓜球 ",5],["黃金地瓜球",2],["雞排",3]]'::jsonb);

  -- 新增：甲夜市（全形空白去掉）、己草稿、庚（之後刪除）、戊已歇業
  v_n_src := vltest.sl_n_sources();
  r := public.admin_put_stall_lists(src, pg_catalog.jsonb_build_array(
    a_list,
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('f'), 'kind', 'items', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 9, 'items', '[["地瓜球",9]]'::jsonb),
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('g'), 'kind', 'items', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 9, 'items', '[["地瓜球",9]]'::jsonb),
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('e'), 'kind', 'items', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 9, 'items', '[["地瓜球",9]]'::jsonb)));
  assert (r ->> 'created')::int = 4 and (r ->> 'replaced')::int = 0 and (r ->> 'unchanged')::int = 0, '新增 4 份：' || r::text;
  assert vltest.sl_n_sources() = v_n_src + 1, '同一次呼叫只建一筆來源';
  assert pg_catalog.jsonb_array_length(r -> 'lists') = 4
     and r -> 'lists' -> 0 ->> 'venue_id' = vltest.sl('a')::text and r -> 'lists' -> 3 ->> 'venue_id' = vltest.sl('e')::text
     and r -> 'lists' -> 0 ->> 'action' = 'created', '回傳順序同輸入：' || r::text;
  v_list := (r -> 'lists' -> 0 ->> 'list_id')::uuid;
  v_s := vltest.sl_source((r ->> 'source_id')::uuid);
  assert v_s ->> 'kind' = 'gov_open_data' and v_s ->> 'title' = '臺南市已取得許可設置夜市攤位營業項目'
     and v_s ->> 'publisher' = '臺南市政府經濟發展局' and v_s ->> 'url' = 'https://data.gov.tw/dataset/128848'
     and v_s ->> 'license' = 'ogdl_tw_v1' and (v_s ->> 'may_redistribute')::boolean
     and v_s ->> 'attribution_text' = '臺南市政府經濟發展局「臺南市已取得許可設置夜市攤位營業項目」，依政府資料開放授權條款第1版提供',
    '來源：' || v_s::text;
  v_s := vltest.sl_row(v_list);
  assert v_s ->> 'venue_id' = vltest.sl('a')::text and v_s ->> 'source_id' = r ->> 'source_id'
     and v_s ->> 'dataset_url' = 'https://data.gov.tw/dataset/128848' and v_s ->> 'kind' = 'items'
     and (v_s ->> 'is_complete')::boolean and v_s ->> 'as_of' = '2025-06-10' and (v_s ->> 'total_stalls')::int = 10
     and (v_s ->> 'vacant_stalls')::int = 2 and v_s ->> 'verification_level' = 'unverified' and v_s ->> 'verified_at' is null
     and v_s ->> 'created_by' = vltest.admin_id()::text, '清單：' || v_s::text;
  assert vltest.sl_items(v_list) = '[["地瓜球",5],["雞排",3],["黃金地瓜球",2]]'::jsonb,
    '營業項目（去掉全形空白，依字碼排）：' || vltest.sl_items(v_list)::text;
  -- 稽核：新增清單與營業項目都記到管理員
  assert (select pg_catalog.count(*) from vltest.sl_audit('venue_stall_lists', 'insert') l
           where l.row_id = v_list and l.actor_id = vltest.admin_id()) = 1, '清單新增有稽核';
  assert (select pg_catalog.count(*) from vltest.sl_audit('venue_stall_list_items', 'insert') l
           where l.actor_id = vltest.admin_id() and l.diff -> 'list_id' ->> 'new' = v_list::text) = 3, '營業項目新增有稽核';

  -- 內容一樣（來源名稱不同也一樣）：不寫、不建來源、沒有稽核
  v_n_src := vltest.sl_n_sources();
  v_n_audit := vltest.sl_n_audit();
  r := public.admin_put_stall_lists(src || '{"title":"換個名稱"}', pg_catalog.jsonb_build_array(
    a_list || '{"items":[["雞排",3],["地瓜球",5],["黃金地瓜球",2]]}'));
  assert (r ->> 'unchanged')::int = 1 and (r ->> 'created')::int = 0 and (r ->> 'replaced')::int = 0
     and r -> 'source_id' = 'null'::jsonb and r -> 'lists' -> 0 ->> 'list_id' = v_list::text
     and r -> 'lists' -> 0 ->> 'action' = 'unchanged', '內容一樣：' || r::text;
  assert vltest.sl_n_sources() = v_n_src and vltest.sl_n_audit() = v_n_audit, '內容一樣：不建來源、沒有稽核';

  -- 同一份資料集出新版：整份換掉（舊的連營業項目一起刪掉、有稽核）
  r := public.admin_put_stall_lists(src, pg_catalog.jsonb_build_array(
    a_list || '{"total_stalls":11,"items":[["地瓜球",6],["黃金地瓜球",2],["雞排",3]]}'));
  assert (r ->> 'replaced')::int = 1 and r -> 'lists' -> 0 ->> 'action' = 'replaced', '新版：' || r::text;
  v_list2 := (r -> 'lists' -> 0 ->> 'list_id')::uuid;
  assert v_list2 <> v_list and vltest.sl_row(v_list) is null and vltest.sl_items(v_list) = '[]'::jsonb, '舊的刪掉';
  assert vltest.sl_n_sources() = v_n_src + 1 and (vltest.sl_row(v_list2) ->> 'total_stalls')::int = 11, '新的一份';
  assert (select pg_catalog.count(*) from vltest.sl_audit('venue_stall_list_items', 'delete') l
           where l.diff -> 'list_id' ->> 'old' = v_list::text) = 3, '舊的營業項目刪除有稽核';
  -- 只改空攤數也算新版
  r := public.admin_put_stall_lists(src, pg_catalog.jsonb_build_array(
    a_list || '{"total_stalls":11,"vacant_stalls":null,"items":[["地瓜球",6],["黃金地瓜球",2],["雞排",3]]}'));
  assert (r ->> 'replaced')::int = 1, '空攤數變了：' || r::text;
  assert (select (vltest.sl_row(l.id) ->> 'vacant_stalls') is null from public.venue_stall_lists l
           where l.venue_id = vltest.sl('a')), '空攤數變成沒寫';

  -- 乙（暫停營業）：全形英文字
  r := public.admin_put_stall_lists(src, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('b'), 'kind', 'items', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 3, 'items', '[["ＱＱ地瓜球",1],["炸雞",2]]'::jsonb)));
  assert (r ->> 'created')::int = 1, '乙：' || r::text;
  -- 丙：舊清冊（另一份資料集，並存）有地瓜球；新清冊沒有
  r := public.admin_put_stall_lists(src_old, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('c'), 'kind', 'items', 'is_complete', true, 'as_of', '2018-04-09',
      'total_stalls', 3, 'items', '[["地瓜球",1],["水果",2]]'::jsonb)));
  assert (r ->> 'created')::int = 1 and (vltest.sl_source((r ->> 'source_id')::uuid) ->> 'license') = 'fact_only'
     and vltest.sl_source((r ->> 'source_id')::uuid) ->> 'attribution_text' is null, '官方網站的來源只用事實：' || r::text;
  r := public.admin_put_stall_lists(src, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('c'), 'kind', 'items', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 3, 'items', '[["水果",3]]'::jsonb)));
  assert (r ->> 'created')::int = 1, '丙新清冊：' || r::text;
  assert (select pg_catalog.count(*) from public.venue_stall_lists l where l.venue_id = vltest.sl('c')) = 2, '不同資料集並存';
  -- 丁：分類攤數（2025）＋不完整的逐攤清單（2024）
  r := public.admin_put_stall_lists(src_cat, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('d'), 'kind', 'categories', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 20, 'items', '[["蔬菜",10],["熟食",5]]'::jsonb)));
  assert (r ->> 'created')::int = 1, '丁分類：' || r::text;
  r := public.admin_put_stall_lists(src_part, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('d'), 'kind', 'items', 'is_complete', false, 'as_of', '2024-01-01',
      'total_stalls', 1, 'items', '[["蚵仔煎",1]]'::jsonb)));
  assert (r ->> 'created')::int = 1, '丁舉例清單：' || r::text;

  -- 混合：一份一樣、一份新的 → 只建一筆來源
  v_n_src := vltest.sl_n_sources();
  r := public.admin_put_stall_lists(src_cat, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('d'), 'kind', 'categories', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 20, 'items', '[["熟食",5],["蔬菜",10]]'::jsonb),
    pg_catalog.jsonb_build_object('venue_id', vltest.sl('n'), 'kind', 'categories', 'is_complete', true, 'as_of', '2025-06-10',
      'total_stalls', 1, 'items', '[["水果",1]]'::jsonb)));
  assert (r ->> 'unchanged')::int = 1 and (r ->> 'created')::int = 1 and vltest.sl_n_sources() = v_n_src + 1, '混合：' || r::text;
  -- 癸其實沒有清單：直接刪掉（管理員可以直接寫表）
  delete from public.venue_stall_lists where venue_id = vltest.sl('n');
  assert not exists (select 1 from public.venue_stall_list_items i
                      where not exists (select 1 from public.venue_stall_lists l where l.id = i.list_id)), '營業項目跟著刪';
end
$$;
reset role;

-- 庚寫好清單之後才刪除
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.sl('g');

-- ---------------------------------------------------------------------
-- 公開端：anon 只看得到公開場地的清單；get_venue_stall_lists 的形狀與排序
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  r jsonb;
begin
  assert (select pg_catalog.count(*) from public.venue_stall_lists l where l.venue_id = vltest.sl('a')) = 1, 'anon 看得到公開場地的清單';
  assert (select pg_catalog.count(*) from public.venue_stall_lists l where l.venue_id in (vltest.sl('f'), vltest.sl('g'))) = 0,
    'anon 看不到草稿與已刪除場地的清單';
  assert (select pg_catalog.count(*) from public.venue_stall_list_items i
           join public.venue_stall_lists l on l.id = i.list_id where l.venue_id = vltest.sl('a')) = 3, 'anon 看得到營業項目';
  assert public.get_venue_stall_lists(vltest.sl('f')) = '[]'::jsonb and public.get_venue_stall_lists(vltest.sl('g')) = '[]'::jsonb,
    '草稿、已刪除：空陣列';
  assert public.get_venue_stall_lists(null) = '[]'::jsonb, '沒給場地：空陣列';

  r := public.get_venue_stall_lists(vltest.sl('a'));
  assert pg_catalog.jsonb_array_length(r) = 1, '甲一份：' || r::text;
  assert (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(r -> 0) k)
       = array['as_of', 'dataset_url', 'id', 'is_complete', 'items', 'kind', 'source', 'total_stalls', 'vacant_stalls',
               'verification_level', 'verified_at'], '欄位：' || (r -> 0)::text;
  assert r -> 0 -> 'items' = '[{"label":"地瓜球","stall_count":6},{"label":"雞排","stall_count":3},{"label":"黃金地瓜球","stall_count":2}]'::jsonb,
    '營業項目依攤數多到少：' || (r -> 0 -> 'items')::text;
  assert r -> 0 -> 'source' ->> 'publisher' = '臺南市政府經濟發展局' and r -> 0 -> 'source' ->> 'license' = 'ogdl_tw_v1'
     and r -> 0 -> 'source' ->> 'attribution_text' like '%依政府資料開放授權條款第1版提供'
     and r -> 0 -> 'source' ? 'retrieved_at', '來源：' || (r -> 0 -> 'source')::text;
  assert r -> 0 ->> 'as_of' = '2025-06-10' and r -> 0 ->> 'kind' = 'items' and (r -> 0 ->> 'total_stalls')::int = 11
     and r -> 0 -> 'vacant_stalls' = 'null'::jsonb and r -> 0 ->> 'verification_level' = 'unverified', '清單：' || (r -> 0)::text;

  -- 兩份清單：逐攤清單在前、再依資料日期新到舊
  r := public.get_venue_stall_lists(vltest.sl('d'));
  assert pg_catalog.jsonb_array_length(r) = 2 and r -> 0 ->> 'kind' = 'items' and r -> 1 ->> 'kind' = 'categories', '丁：' || r::text;
  r := public.get_venue_stall_lists(vltest.sl('c'));
  assert r -> 0 ->> 'as_of' = '2025-06-10' and r -> 1 ->> 'as_of' = '2018-04-09', '丙：新的在前';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- search_stall_items：參數檢查
-- ---------------------------------------------------------------------
do $$
begin
  perform vltest.expect_search_error(null, null, 30, '要查的營業項目請寫 1–100 字', 'null');
  perform vltest.expect_search_error(pg_catalog.repeat('球', 101), null, 30, '要查的營業項目請寫 1–100 字', '超過 100 字');
  perform vltest.expect_search_error('', null, 30, '請輸入要查的營業項目%', '空字串');
  perform vltest.expect_search_error('　、。 ', null, 30, '請輸入要查的營業項目%', '只有空白標點');
  perform vltest.expect_search_error(pg_catalog.repeat('球', 41), null, 30, '營業項目最長 40 字%', '正規化後太長');
  perform vltest.expect_search_error('地瓜球', '6600', 30, '縣市代碼不對', '縣市代碼格式');
  perform vltest.expect_search_error('地瓜球', '99999', 30, '縣市代碼不對', '不存在的縣市');
  perform vltest.expect_search_error('地瓜球', null, 0, '每組一次列 1–50 個場地', 'limit 0');
  perform vltest.expect_search_error('地瓜球', null, 51, '每組一次列 1–50 個場地', 'limit 51');
  perform vltest.expect_search_error('地瓜球', null, null, '每組一次列 1–50 個場地', 'limit null');
end
$$;

-- ---------------------------------------------------------------------
-- search_stall_items：結果（anon；管理員結果相同）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  r jsonb;
  e jsonb;
  v_anon_all jsonb;
begin
  -- 臺南：甲（7 攤）、乙（暫停營業，1 攤）有人賣；丙（新清冊沒有）；丁（分類＋舉例清單，不知道）；
  --       癸沒有清單；戊已歇業、己草稿、庚已刪除、辛已合併、壬已刪除都不算
  r := public.search_stall_items('地瓜球', '67000', 30);
  assert vltest.sl_names(r, 'sold') = array['清單測試甲夜市', '清單測試乙夜市'], 'sold：' || r::text;
  assert (r -> 'sold' ->> 'total')::int = 2 and (r -> 'not_listed' ->> 'total')::int = 1 and (r -> 'unknown' ->> 'total')::int = 1
     and (r ->> 'no_data')::int = 1, '各組數量：' || r::text;
  e := vltest.sl_entry(r, 'sold', '清單測試甲夜市');
  assert (e ->> 'matched_stalls')::int = 8
     and e -> 'matched_items' = '[{"label":"地瓜球","stall_count":6},{"label":"黃金地瓜球","stall_count":2}]'::jsonb
     and e ->> 'status' = 'published' and e ->> 'venue_id' = vltest.sl('a')::text and e ? 'short_id'
     and pg_catalog.left(e ->> 'district_code', 5) = '67000'
     and e -> 'list' = '{"kind":"items","is_complete":true,"as_of":"2025-06-10","total_stalls":11,"vacant_stalls":null}'::jsonb,
    '甲：' || e::text;
  e := vltest.sl_entry(r, 'sold', '清單測試乙夜市');
  assert (e ->> 'matched_stalls')::int = 1 and e ->> 'status' = 'temporarily_closed'
     and e -> 'matched_items' = '[{"label":"ＱＱ地瓜球","stall_count":1}]'::jsonb, '乙（暫停營業也算）：' || e::text;
  e := vltest.sl_entry(r, 'not_listed', '清單測試丙市場');
  assert e -> 'list' ->> 'as_of' = '2025-06-10' and (e ->> 'matched_stalls')::int = 0 and e -> 'matched_items' = '[]'::jsonb,
    '丙：新的完整清冊沒有，以新的為準：' || e::text;
  e := vltest.sl_entry(r, 'unknown', '清單測試丁市場');
  assert e -> 'list' ->> 'kind' = 'categories' and e -> 'list' ->> 'as_of' = '2025-06-10', '丁：顯示最新的一份：' || e::text;

  -- 分類攤數查得到分類名稱；不完整的清單查得到裡面寫的
  r := public.search_stall_items('蔬菜', '67000', 30);
  e := vltest.sl_entry(r, 'sold', '清單測試丁市場');
  assert (e ->> 'matched_stalls')::int = 10 and e -> 'list' ->> 'kind' = 'categories', '丁 蔬菜：' || r::text;
  r := public.search_stall_items('蚵仔煎', '67000', 30);
  e := vltest.sl_entry(r, 'sold', '清單測試丁市場');
  assert (e ->> 'matched_stalls')::int = 1 and e -> 'list' ->> 'as_of' = '2024-01-01'
     and not (e -> 'list' ->> 'is_complete')::boolean, '丁 蚵仔煎（分類判斷不了，往舊的看）：' || r::text;
  -- 丙：水果在新清冊（3 攤），不是舊清冊的 2 攤
  r := public.search_stall_items('水果', '67000', 30);
  e := vltest.sl_entry(r, 'sold', '清單測試丙市場');
  assert (e ->> 'matched_stalls')::int = 3 and e -> 'list' ->> 'as_of' = '2025-06-10', '丙 水果：' || r::text;

  -- 正規化：全形／大小寫、台／臺、空白標點
  r := public.search_stall_items('qq地瓜球', '67000', 30);
  assert vltest.sl_names(r, 'sold') = array['清單測試乙夜市'], '小寫 qq 對到全形 ＱＱ：' || r::text;
  r := public.search_stall_items(' 台式 香腸 ', null, 30);
  assert vltest.sl_names(r, 'sold') = array['【示意】北區民俗夜市'], '台式香腸對到臺式香腸：' || r::text;

  -- 全國（含示意資料：北區民俗夜市有人賣、南屯黃昏市場清冊上沒有、西屯觀光夜市與東區第一市場不知道）
  r := public.search_stall_items('地瓜球', null, 30);
  assert vltest.sl_names(r, 'sold') = array['清單測試甲夜市', '【示意】北區民俗夜市', '清單測試乙夜市'], '全國 sold（依符合攤數）：' || r::text;
  assert (vltest.sl_entry(r, 'sold', '【示意】北區民俗夜市') ->> 'matched_stalls')::int = 3, '北區：地瓜球 2＋黃金地瓜球 1';
  assert vltest.sl_names(r, 'not_listed') = array['【示意】南屯黃昏市場', '清單測試丙市場'], '全國 not_listed（依總攤數）：' || r::text;
  assert vltest.sl_names(r, 'unknown') = (select pg_catalog.array_agg(n order by n collate "C")
                                            from pg_catalog.unnest(array['清單測試丁市場', '【示意】西屯觀光夜市', '【示意】東區第一公有零售市場']) n),
    '全國 unknown（依名稱字碼）：' || r::text;
  assert (r ->> 'no_data')::int = (select pg_catalog.count(*) from public.venues v
                                    where v.deleted_at is null and v.status in ('published', 'temporarily_closed')
                                      and not exists (select 1 from public.venue_stall_lists l where l.venue_id = v.id)),
    '全國沒有清單的場地數：' || r::text;
  assert r -> 'coverage' = '[{"county_code":"66000","venues":4},{"county_code":"67000","venues":4}]'::jsonb,
    '各縣市有清單的場地數（已歇業、草稿、刪除不算）：' || (r -> 'coverage')::text;
  v_anon_all := r;

  -- 每組上限：只列前 p_limit 筆，total 是全部
  r := public.search_stall_items('地瓜球', null, 1);
  assert vltest.sl_names(r, 'sold') = array['清單測試甲夜市'] and (r -> 'sold' ->> 'total')::int = 3
     and pg_catalog.jsonb_array_length(r -> 'unknown' -> 'venues') = 1 and (r -> 'unknown' ->> 'total')::int = 3, '上限：' || r::text;
  -- 臺中（縣市範圍）
  r := public.search_stall_items('地瓜球', '66000', 30);
  assert vltest.sl_names(r, 'sold') = array['【示意】北區民俗夜市'] and vltest.sl_names(r, 'not_listed') = array['【示意】南屯黃昏市場']
     and (r -> 'unknown' ->> 'total')::int = 2, '臺中：' || r::text;
  -- 沒有人寫過的東西：全部判斷結果照清單種類分
  r := public.search_stall_items('不存在的東西', '66000', 30);
  assert (r -> 'sold' ->> 'total')::int = 0 and (r -> 'unknown' ->> 'total')::int = 2
     and vltest.sl_names(r, 'not_listed') = array['【示意】北區民俗夜市', '【示意】南屯黃昏市場']
     and (r -> 'not_listed' ->> 'recruiting')::int = 1,
    '沒人賣：完整清冊裡常態招商的先（北區 12 攤），再依總攤數（南屯 17 攤）；其他不知道：' || r::text;

  perform pg_catalog.set_config('vltest.sl_anon_all', v_anon_all::text, true);
end
$$;
reset role;

-- 管理員（看得到草稿）查詢結果與 anon 相同：只算公開、還在營業的場地
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert public.search_stall_items('地瓜球', null, 30) = pg_catalog.current_setting('vltest.sl_anon_all')::jsonb,
    '管理員與 anon 結果相同';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 現在能報名的（20261231000001）：天數從今天起算，null＝沒有截止日
-- ---------------------------------------------------------------------
insert into public.recruitments (venue_id, status, deadline_at, source_id, deleted_at, deleted_reason)
select vltest.sl(x.venue), x.status::public.recruitment_status,
       (public.taipei_today() + x.days + time '17:00') at time zone 'Asia/Taipei',
       (select s.id from public.data_sources s where s.title = '攤位清單測試場地來源'),
       case when x.gone then now() end, case when x.gone then '測試' end
from (values
  ('b', 'always_open', null::integer, false),
  ('c', 'open', 9, false),
  ('c', 'open', 4, false),
  ('c', 'open', 1, true),
  ('d', 'open', -1, false),
  ('d', 'open', 3, true)
) as x(venue, status, days, gone);

-- 同一組檢查跑兩種身分：anon（RLS 本來就看不到刪掉的招商）、資料庫擁有者（不受 RLS 限制，靠函式自己排除）
create function vltest.check_stall_recruiting(p_who text) returns void language plpgsql as $$
declare
  r jsonb := public.search_stall_items('地瓜球', null, 30);
  e jsonb;
begin
  e := vltest.sl_entry(r, 'not_listed', '清單測試丙市場');
  assert e ->> 'recruitment_status' = 'open' and (e ->> 'recruitment_last_day')::date = public.taipei_today() + 4,
    p_who || '：丙有三筆，截止日取還在的最早一筆（刪掉的更早也不算）：' || e::text;
  assert vltest.sl_names(r, 'not_listed') = array['清單測試丙市場', '【示意】南屯黃昏市場'] and (r -> 'not_listed' ->> 'recruiting')::int = 1,
    p_who || '：丙攤數比較少，能報名所以排前面：' || (r -> 'not_listed')::text;
  e := vltest.sl_entry(r, 'not_listed', '【示意】南屯黃昏市場');
  assert e -> 'is_demo' = 'true'::jsonb and pg_catalog.starts_with(e ->> 'description', '示意資料：') and e -> 'recruitment_status' = 'null'::jsonb,
    p_who || '：示意資料、說明照場地的寫，沒有招商是 null：' || e::text;
  e := vltest.sl_entry(r, 'unknown', '清單測試丁市場');
  assert e ->> 'recruitment_status' = 'closed' and e -> 'recruitment_last_day' = 'null'::jsonb and (r -> 'unknown' ->> 'recruiting')::int = 0,
    p_who || '：丁昨天截止、另一筆刪掉了，不算能報名：' || e::text;
  -- 有人賣那組：招商狀態照寫，先後照舊依攤數；暫停營業的常態招商（乙）不算能報名，只算北區民俗夜市
  e := vltest.sl_entry(r, 'sold', '清單測試乙夜市');
  assert e ->> 'recruitment_status' = 'always_open' and (r -> 'sold' ->> 'recruiting')::int = 1
     and vltest.sl_names(r, 'sold') = array['清單測試甲夜市', '【示意】北區民俗夜市', '清單測試乙夜市'],
    p_who || '：有人賣那組依攤數，暫停營業的不算能報名：' || (r -> 'sold')::text;
  -- 每組只列 1 個：數量還是整組的，列出來的是能報名的那一個
  r := public.search_stall_items('地瓜球', null, 1);
  assert vltest.sl_names(r, 'not_listed') = array['清單測試丙市場'] and (r -> 'sold' ->> 'recruiting')::int = 1,
    p_who || '：每組上限：' || r::text;
end
$$;
grant execute on function vltest.check_stall_recruiting(text) to anon;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$ begin perform vltest.check_stall_recruiting('anon'); end $$;
reset role;
do $$ begin perform vltest.check_stall_recruiting('資料庫擁有者'); end $$;

rollback;
\o
