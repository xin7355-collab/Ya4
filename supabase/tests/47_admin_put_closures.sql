-- =====================================================================
-- 測試 47：寫入包寫休市 admin_put_closures（20261226000005，ADR-0017 補充四十一）
--   - 結構：SECURITY DEFINER、固定 search_path；anon／public 不能執行，authenticated 可呼叫（函式內再檢查管理員）
--   - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--   - 參數錯誤 → PT400／PT404，什麼都沒寫入（來源也沒有）：來源（種類、名稱、發布機關、網址）、場地代碼（沒有、太多、
--     空的、重複、二維陣列、不存在、已刪除、已合併，訊息寫第幾個）、每一段（型別、數量、欄位、日期、超過一年、明年以後、
--     兩段重疊、原因、公開說明，訊息寫第幾段）；第二段錯，第一段也不寫
--   - 寫入成功：一次呼叫建一筆來源（官方網站：只用事實；政府開放資料：授權標示）、存成 [第一天, 最後一天＋1)、公開說明
--     去空白、沒寫說明是 null、建立者與稽核都是管理員、有取每個場地的鎖、不改場地本身、草稿場地可以寫、回傳順序同輸入
--   - 已經過了的段：不寫、不算錯；全部都過了：不建來源
--   - 已經有同一段期間：不寫，原因與說明照先登錄的；全部都有了：不建來源、沒有稽核
--   - 和還沒結束的休市重疊：那一段不寫、回報第幾段，其他照寫；恢復日期未定的休市擋掉它之後的全部；已經結束的不擋
--   - 邊界：60 段、剛好 366 天、明年 12 月 31 日、今天是最後一天都可以
--   - 和 App 的休市管理一起用：App 再新增重疊的 → PT409；App 可以一段一段取消；anon 看得到公開場地的休市（草稿的看不到），
--     場地頁（get_venue_detail）列得出來，寫著同一個來源
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）
-- ---------------------------------------------------------------------
create function vltest.pc(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.pc_' || p_key)::uuid
$$;
-- 臺北市的場地（位置取臺北第一個區的代表點，一定在區界內）
create function vltest.pc_venue(p_key text, p_name text, p_status public.venue_status)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, source_id)
  values (p_name,
          (select d.centroid from public.districts d where d.county_code = '63000' order by d.code limit 1),
          'pin', p_status, 'public_market', 'public_market',
          (select s.id from public.data_sources s where s.title = '休市寫入測試場地來源'))
  returning id into v;
  perform pg_catalog.set_config('vltest.pc_' || p_key, v::text, true);
  return v;
end
$$;
-- 休市、來源、場地、稽核的完整狀態（失敗時要完全沒變）
create function vltest.pc_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'closures', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.id) from public.venue_closures c),
    'venues', (select pg_catalog.jsonb_agg(v.version order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.pc_source(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
-- 這個場地的休市（整列，含不公開的建立者），依期間
create function vltest.pc_rows(p_venue uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.during, c.id) from public.venue_closures c where c.venue_id = p_venue
$$;
create function vltest.pc_audit_actors(p_table text, p_since bigint) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select pg_catalog.array_agg(distinct a.actor_id) from private.audit_log a where a.table_name = p_table and a.id > p_since
$$;
create function vltest.pc_last_audit() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.max(a.id), 0) from private.audit_log a
$$;
-- 一段休市（p_first、p_last 是和今天差幾天）
create function vltest.cd(p_first int, p_last int, p_reason text default 'other', p_note text default null)
returns jsonb language sql stable as $$
  select pg_catalog.jsonb_build_object(
    'first_day', pg_catalog.to_char(public.taipei_today() + p_first, 'YYYY-MM-DD'),
    'last_day', pg_catalog.to_char(public.taipei_today() + p_last, 'YYYY-MM-DD'), 'reason', p_reason, 'note', p_note)
$$;
-- 資料庫存的期間：[第一天, 最後一天＋1)
create function vltest.during(p_first int, p_last int) returns text language sql stable as $$
  select pg_catalog.format('[%s,%s)', pg_catalog.to_char(public.taipei_today() + p_first, 'YYYY-MM-DD'),
                           pg_catalog.to_char(public.taipei_today() + p_last + 1, 'YYYY-MM-DD'))
$$;
create function vltest.pc_src() returns jsonb language sql immutable as $$
  select '{"kind":"official_site","title":"116年公有市場休市日","publisher":"臺北市市場處","url":"https://www.example.org/close/116"}'::jsonb
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_put_error(p_source jsonb, p_venues uuid[], p_closures jsonb, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.pc_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_put_closures(p_source, p_venues, p_closures);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.pc_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料：臺北市的場地
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '休市寫入測試場地來源');
do $$
begin
  perform vltest.pc_venue('a', '休市寫入甲市場', 'published');
  perform vltest.pc_venue('b', '休市寫入乙市場', 'published');
  perform vltest.pc_venue('c', '休市寫入丙草稿', 'draft');
  perform vltest.pc_venue('e', '休市寫入戊市場', 'published');
  perform vltest.pc_venue('f', '休市寫入己市場', 'published');
  perform vltest.pc_venue('m', '休市寫入丁已合併', 'draft');
  perform vltest.pc_venue('d', '休市寫入庚已刪除', 'published');
end
$$;
update public.venues set status = 'merged', merged_into_id = vltest.pc('a') where id = vltest.pc('m');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.pc('d');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_put constant regprocedure := 'public.admin_put_closures(jsonb,uuid[],jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_put), 'admin_put_closures 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_put), '固定 search_path';
  assert (select p.provolatile from pg_proc p where p.oid = v_put) = 'v', '會寫資料（volatile，測試 46 的稽核情境會檢查）';
  assert not has_function_privilege('anon', v_put, 'execute') and not has_function_privilege('public', v_put, 'execute'),
    'anon／public 不能寫入休市';
  assert has_function_privilege('authenticated', v_put, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

-- ---------------------------------------------------------------------
-- 寫入權限：沒有權限的人什麼都寫不進去（全 null 參數也一樣先擋權限）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select public.admin_put_closures(null, null, null)', '42501', 'anon 寫入休市');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_put_error(null, null, null, 'PT403', '需要管理員權限%', '一般帳號：參數全 null 也先擋權限');
  perform vltest.expect_put_error(vltest.pc_src(), array[vltest.pc('a')], jsonb_build_array(vltest.cd(5, 5)),
    'PT403', '需要管理員權限%', '一般帳號');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_put_error(vltest.pc_src(), array[vltest.pc('a')], jsonb_build_array(vltest.cd(5, 5)),
    'PT403', '需要管理員權限%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_put_error(vltest.pc_src(), array[vltest.pc('a')], jsonb_build_array(vltest.cd(5, 5)),
    'PT403', '需要管理員權限%', '管理員沒完成兩步驟驗證');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤（管理員）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  src constant jsonb := vltest.pc_src();
  a constant uuid[] := array[vltest.pc('a')];
  ok constant jsonb := jsonb_build_array(vltest.cd(5, 6));
  y constant int := date_part('year', public.taipei_today())::int;
  x record;
begin
  -- 來源
  for x in
    select * from (values
      (null::jsonb, '缺少資料來源', '沒有來源'),
      ('[]'::jsonb, '缺少資料來源', '來源是陣列'),
      (src || '{"license":"cc_by"}', '資料來源不收這些欄位：license', '來源多了欄位'),
      (src || '{"title":116}', '資料來源的欄位都要是文字', '名稱不是文字'),
      (src || '{"kind":"news"}', '休市的來源只能是%', '新聞'),
      (src || '{"kind":"phone_call"}', '休市的來源只能是%', '電話'),
      (src - 'kind', '休市的來源只能是%', '沒寫種類'),
      (src - 'title', '請填公告名稱%', '沒有名稱'),
      (src || '{"title":" 　 "}', '請填公告名稱%', '名稱只有空白'),
      (src || jsonb_build_object('title', repeat('休', 201)), '公告名稱不能超過 200 字%', '名稱 201 字'),
      (src || jsonb_build_object('title', E'116年\n休市日'), '公告名稱不能超過 200 字%', '名稱有換行'),
      (src || jsonb_build_object('publisher', repeat('市', 101)), '發布單位不能超過 100 字%', '發布單位 101 字'),
      (src || '{"kind":"gov_open_data","publisher":null}', '政府開放資料要填發布機關%', '開放資料沒有發布機關'),
      (src - 'url', '休市一定要附公告的網址', '沒有網址'),
      (src || '{"url":"http://www.example.org/close/116"}', '網址要以 https:// 開頭%', 'http 網址')
    ) as t(source, msg, label)
  loop
    perform vltest.expect_put_error(x.source, a, ok, 'PT400', x.msg, x.label);
  end loop;

  -- 場地代碼
  perform vltest.expect_put_error(src, null, ok, 'PT400', '一次寫 1–200 個場地的休市（收到 0 個）', '沒有場地');
  perform vltest.expect_put_error(src, '{}', ok, 'PT400', '一次寫 1–200 個場地的休市（收到 0 個）', '場地是空的');
  perform vltest.expect_put_error(src, (select array_agg(gen_random_uuid()) from generate_series(1, 201)), ok,
    'PT400', '一次寫 1–200 個場地的休市（收到 201 個）', '201 個場地');
  perform vltest.expect_put_error(src, array[array[vltest.pc('a')], array[vltest.pc('b')]], ok,
    'PT400', '一次寫 1–200 個場地的休市%', '二維陣列');
  perform vltest.expect_put_error(src, array[vltest.pc('a'), null], ok, 'PT400', '場地代碼不能是空的', '有一個是 null');
  perform vltest.expect_put_error(src, array[vltest.pc('a'), vltest.pc('b'), vltest.pc('a')], ok,
    'PT400', '同一個場地在這次寫入出現兩次', '場地重複');
  perform vltest.expect_put_error(src, array[vltest.pc('a'), '00000000-0000-4000-8000-000000000000'::uuid], ok,
    'PT404', '第 2 個場地找不到%', '場地不存在');
  perform vltest.expect_put_error(src, array[vltest.pc('b'), vltest.pc('a'), vltest.pc('d')], ok, 'PT404', '第 3 個場地找不到%', '已刪除');
  perform vltest.expect_put_error(src, array[vltest.pc('m')], ok, 'PT404', '第 1 個場地找不到%', '已合併');

  -- 每一段（第一段都是對的，錯的放第二段：第一段也不能寫進去）
  perform vltest.expect_put_error(src, a, null, 'PT400', '缺少休市日%', '沒有休市日');
  perform vltest.expect_put_error(src, a, vltest.cd(5, 6), 'PT400', '缺少休市日%', '不是陣列');
  perform vltest.expect_put_error(src, a, '[]', 'PT400', '一次寫 1–60 段休市（收到 0 段）', '0 段');
  perform vltest.expect_put_error(src, a, (select jsonb_agg(vltest.cd(5 + n * 2, 5 + n * 2)) from generate_series(0, 60) n),
    'PT400', '一次寫 1–60 段休市（收到 61 段）', '61 段');
  for x in
    select * from (values
      ('"2027-01-07"'::jsonb, '第 2 段休市要是物件', '不是物件'),
      (vltest.cd(9, 9) || '{"venue_id":"x"}', '第 2 段休市不收這些欄位：venue_id', '多了欄位'),
      (vltest.cd(9, 9) - 'first_day', '第 2 段休市要寫第一天', '沒有第一天'),
      (vltest.cd(9, 9) || '{"first_day":"2027/1/7"}', '第 2 段休市的第一天要寫成 2026-12-30 這樣的日期', '第一天格式'),
      (vltest.cd(9, 9) || '{"first_day":"2027-02-30"}', '第 2 段休市的第一天不是有效的日期%', '不存在的日期'),
      (vltest.cd(9, 9) - 'last_day', '第 2 段休市要寫最後一天%', '沒有最後一天'),
      (vltest.cd(9, 9) || '{"last_day":null}', '第 2 段休市要寫最後一天%', '恢復日期未定'),
      (vltest.cd(9, 9) || '{"last_day":20270107}', '第 2 段休市的最後一天要寫成%', '最後一天是數字'),
      (vltest.cd(9, 8), '第 2 段休市的最後一天不能早於第一天', '最後一天早於第一天'),
      (vltest.cd(9, 9) || jsonb_build_object('first_day', (y + 2) || '-01-01', 'last_day', (y + 2) || '-01-01'),
       '第 2 段休市的日期（' || (y + 2) || '/01/01）在明年以後，請確認年份', '後年'),
      (vltest.cd(-360, 6), '第 2 段休市的日期超過一年%', '367 天'),
      (vltest.cd(6, 6), '第 2 段休市的日期和第 1 段重疊', '和第一段的最後一天重疊'),
      (vltest.cd(4, 5), '第 2 段休市的日期和第 1 段重疊', '和第一段的第一天重疊'),
      (vltest.cd(9, 9) - 'reason', '第 2 段休市要寫原因', '沒有原因'),
      (vltest.cd(9, 9) || '{"reason":3}', '第 2 段休市要寫原因', '原因是數字'),
      (vltest.cd(9, 9, '春節'), '第 2 段休市的原因不認得：春節', '不認得的原因'),
      (vltest.cd(9, 9) || '{"note":["x"]}', '第 2 段休市的公開說明必須是文字', '說明是陣列'),
      (vltest.cd(9, 9, 'other', repeat('休', 201)), '第 2 段休市的公開說明最多 200 字', '說明 201 字')
    ) as t(closure, msg, label)
  loop
    perform vltest.expect_put_error(src, a, ok || jsonb_build_array(x.closure), 'PT400', x.msg, x.label);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- 寫入成功
-- ---------------------------------------------------------------------
do $$
declare
  src constant jsonb := vltest.pc_src();
  a constant uuid := vltest.pc('a');
  b constant uuid := vltest.pc('b');
  c constant uuid := vltest.pc('c');
  year_ constant jsonb := jsonb_build_array(
    vltest.cd(-9, -8), vltest.cd(5, 5), vltest.cd(20, 24, 'lunar_new_year', '　部分市場略有不同，請先問自治會 '), vltest.cd(-1, 0));
  r jsonb;
  s jsonb;
  v_since bigint;
  v_before jsonb;
  v_ver int;
begin
  v_ver := (select v.version from public.venues v where v.id = a);
  v_since := vltest.pc_last_audit();
  assert not vltest.holds_advisory_lock('admin_closure:' || a::text), '寫入前沒有甲的鎖';
  -- 乙放前面：回傳順序照輸入，不是照 id
  r := public.admin_put_closures(src, array[b, a, c], year_);
  assert (r ->> 'created')::int = 9 and (r ->> 'past')::int = 1 and (r ->> 'unchanged')::int = 0 and (r ->> 'overlapping')::int = 0,
    '3 個場地 × 3 段（過了的那一段不寫）：' || r::text;
  assert (select jsonb_agg(x -> 'venue_id') from jsonb_array_elements(r -> 'items') x) = jsonb_build_array(b, a, c)
     and r -> 'items' -> 0 = jsonb_build_object('venue_id', b, 'created', 3, 'unchanged', 0, 'overlaps', '[]'::jsonb),
    '每個場地各自的數量，順序同輸入：' || r::text;
  assert vltest.holds_advisory_lock('admin_closure:' || a::text) and vltest.holds_advisory_lock('admin_closure:' || c::text),
    '有取每個場地的鎖（和 App 的新增休市同一把）';

  -- 來源：整次呼叫一筆；官方網站只用事實（沒有授權標示、不能轉載）
  s := vltest.pc_source((r ->> 'source_id')::uuid);
  assert s ->> 'kind' = 'official_site' and s ->> 'title' = '116年公有市場休市日' and s ->> 'publisher' = '臺北市市場處'
     and s ->> 'url' = 'https://www.example.org/close/116' and s ->> 'license' = 'fact_only'
     and not (s ->> 'may_redistribute')::boolean and s ->> 'attribution_text' is null and s ->> 'retrieved_at' is not null,
    '來源：' || s::text;

  -- 甲：期間、原因、說明（去空白、沒寫是 null）、來源、建立者
  s := vltest.pc_rows(a);
  assert (select jsonb_agg(jsonb_build_array(x -> 'during', x -> 'reason', x -> 'note')) from jsonb_array_elements(s) x)
       = jsonb_build_array(
           jsonb_build_array(vltest.during(-1, 0), 'other', null),
           jsonb_build_array(vltest.during(5, 5), 'other', null),
           jsonb_build_array(vltest.during(20, 24), 'lunar_new_year', '部分市場略有不同，請先問自治會')), '甲的休市：' || s::text;
  assert (select bool_and(x ->> 'source_id' = r ->> 'source_id' and x ->> 'created_by' = vltest.admin_id()::text)
          from jsonb_array_elements(s || vltest.pc_rows(b) || vltest.pc_rows(c)) x), '三個場地都是同一筆來源、建立者是管理員';
  assert vltest.pc_audit_actors('venue_closures', v_since) = array[vltest.admin_id()]
     and vltest.pc_audit_actors('data_sources', v_since) = array[vltest.admin_id()], '稽核記到管理員';
  assert (select v.version from public.venues v where v.id = a) = v_ver, '不改場地本身';

  -- 全部都已經有了（原因、說明不同也算；以先登錄的為準）、其他的過了：不寫、不建來源、沒有稽核
  v_before := vltest.pc_state();
  r := public.admin_put_closures(src || '{"title":"換個名稱"}', array[a, b],
    jsonb_build_array(vltest.cd(5, 5, 'renovation', '別的說明'), vltest.cd(20, 24), vltest.cd(-9, -8)));
  assert r - 'items' = '{"source_id":null,"created":0,"unchanged":4,"overlapping":0,"past":1}'::jsonb, '都已經有了：' || r::text;
  assert vltest.pc_state() = v_before, '都已經有了：什麼都沒寫';
  r := public.admin_put_closures(src, array[a], jsonb_build_array(vltest.cd(-9, -8), vltest.cd(-3, -1)));
  assert r - 'items' = '{"source_id":null,"created":0,"unchanged":0,"overlapping":0,"past":2}'::jsonb and vltest.pc_state() = v_before,
    '全部都過了：什麼都沒寫：' || r::text;

  -- 重疊：那一段不寫、回報是第幾段，其他照寫（甲、乙有 5、20–24；戊什麼都沒有）
  r := public.admin_put_closures(src, array[a, vltest.pc('e')],
    jsonb_build_array(vltest.cd(18, 20), vltest.cd(30, 30), vltest.cd(5, 5), vltest.cd(24, 26)));
  assert (r ->> 'created')::int = 5 and (r ->> 'unchanged')::int = 1 and (r ->> 'overlapping')::int = 2
     and r -> 'items' -> 0 = jsonb_build_object('venue_id', a, 'created', 1, 'unchanged', 1, 'overlaps', '[1, 4]'::jsonb)
     and (r -> 'items' -> 1 ->> 'created')::int = 4, '重疊的不寫、回報第幾段：' || r::text;
  assert (select jsonb_agg(x -> 'during') from jsonb_array_elements(vltest.pc_rows(a)) x)
       = jsonb_build_array(vltest.during(-1, 0), vltest.during(5, 5), vltest.during(20, 24), vltest.during(30, 30)), '甲只多了 30 那一段';

  -- App 登的「恢復日期未定」：它之後的都不寫；它之前的照寫。已經結束的休市不擋（從昨天開始、還在休的那一段寫得進去）
  perform public.admin_add_closure(vltest.pc('f'), jsonb_build_object('first_day', public.taipei_today() + 10, 'last_day', null,
    'reason', 'renovation'), 'phone');
  r := public.admin_put_closures(src, array[vltest.pc('f')], jsonb_build_array(vltest.cd(-2, 1), vltest.cd(9, 9), vltest.cd(40, 41), vltest.cd(12, 12)));
  assert (r ->> 'created')::int = 2 and r -> 'items' -> 0 -> 'overlaps' = '[3, 4]'::jsonb, '恢復日期未定：' || r::text;
end
$$;

-- 已經結束的休市不擋：昨天是最後一天的那一段還在，從三天前開始、還在休的寫得進去
reset role;
insert into public.venue_closures (venue_id, during, reason)
values (vltest.pc('b'), daterange(public.taipei_today() - 5, public.taipei_today() - 1), 'typhoon');
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  src constant jsonb := vltest.pc_src();
  y constant int := date_part('year', public.taipei_today())::int;
  v_mid int;
  r jsonb;
  s jsonb;
begin
  r := public.admin_put_closures(src || '{"kind":"gov_open_data"}', array[vltest.pc('b')], jsonb_build_array(vltest.cd(-3, -2), vltest.cd(-3 + 5, 3)));
  assert (r ->> 'created')::int = 1 and (r ->> 'past')::int = 1, '乙：' || r::text;
  s := vltest.pc_source((r ->> 'source_id')::uuid);
  assert s ->> 'license' = 'ogdl_tw_v1' and (s ->> 'may_redistribute')::boolean
     and s ->> 'attribution_text' = '臺北市市場處「116年公有市場休市日」，依政府資料開放授權條款第1版提供', '開放資料的來源：' || s::text;
  delete from public.venue_closures where venue_id = vltest.pc('b') and lower(during) = public.taipei_today() - 1;
  r := public.admin_put_closures(src, array[vltest.pc('b')], jsonb_build_array(vltest.cd(-4, 0)));
  assert (r ->> 'created')::int = 1 and (r ->> 'overlapping')::int = 0, '和已經結束的休市重疊：不擋：' || r::text;

  -- 邊界：60 段、明年 12 月 31 日、剛好 366 天、今天是最後一天
  r := public.admin_put_closures(src, array[vltest.pc('c')],
    (select jsonb_agg(vltest.cd(31 + n * 2, 31 + n * 2)) from generate_series(0, 59) n));
  assert (r ->> 'created')::int = 60, '60 段：' || (r - 'items')::text;
  v_mid := (make_date(y + 1, 12, 31) - public.taipei_today())::int;
  r := public.admin_put_closures(src, array[vltest.pc('e')], jsonb_build_array(vltest.cd(v_mid, v_mid)));
  assert (r ->> 'created')::int = 1, '明年 12 月 31 日：' || r::text;
  delete from public.venue_closures where venue_id = vltest.pc('e');
  r := public.admin_put_closures(src, array[vltest.pc('e')], jsonb_build_array(vltest.cd(-365, 0)));
  assert (r ->> 'created')::int = 1, '剛好 366 天、今天是最後一天：' || r::text;
end
$$;

-- ---------------------------------------------------------------------
-- 和 App 的休市管理一起用
-- ---------------------------------------------------------------------
do $$
declare
  a constant uuid := vltest.pc('a');
  v_id uuid;
  v_state text;
  v_msg text;
  r jsonb;
begin
  begin
    perform public.admin_add_closure(a, vltest.cd(22, 23, 'typhoon'), 'phone');
    raise exception 'TEST FAIL: App 新增重疊的休市竟然成功了';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    assert v_state = 'PT409' and v_msg like '和已經登錄的休市重疊%', 'App 新增重疊的：' || v_state || ' ' || v_msg;
  end;
  -- App 取消其中一段：只少那一段
  v_id := (select c.id from public.venue_closures c where c.venue_id = a and c.reason = 'lunar_new_year');
  r := public.admin_delete_closure(v_id);
  assert r ->> 'reason' = 'lunar_new_year' and jsonb_array_length(vltest.pc_rows(a)) = 3, '取消一段：' || r::text;
  -- 取消後登自己問到的日期（比公告休得久）
  r := public.admin_add_closure(a, vltest.cd(19, 26, 'lunar_new_year', '自治會說的'), 'phone');
  assert (r ->> 'id') is not null, '取消後登自己問到的：' || r::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：anon 看得到公開場地的休市（草稿的看不到），場地頁列得出來、寫著同一個來源
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  r jsonb;
begin
  assert (select count(*) from public.venue_closures c where c.venue_id = vltest.pc('a')) = 4, 'anon 看得到甲的休市';
  assert (select count(*) from public.venue_closures c where c.venue_id = vltest.pc('c')) = 0, 'anon 看不到草稿的休市';
  r := public.get_venue_detail(vltest.pc('a')::text) -> 'closures';
  assert (select jsonb_agg(x -> 'during') from jsonb_array_elements(r) x)
       = jsonb_build_array(vltest.during(-1, 0), vltest.during(5, 5), vltest.during(19, 26), vltest.during(30, 30)), '場地頁：' || r::text;
  assert r -> 1 -> 'source' ->> 'title' = '116年公有市場休市日' and r -> 1 -> 'source' = r -> 0 -> 'source', '同一份公告是同一個來源';
end
$$;
reset role;

rollback;
\o
