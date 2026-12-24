-- =====================================================================
-- 測試 63：寫入包寫招商 admin_put_recruitments（20261211000003，ADR-0017 補充二十；20261225000002 多收 replaces，補充三十）
--   - 結構：SECURITY DEFINER、固定 search_path；anon／public 不能執行，authenticated 可呼叫（函式內再檢查管理員）
--   - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--   - 參數錯誤 → PT400／PT404，什麼都沒寫入（來源也沒有）：來源（種類、名稱、發布機關、網址）、陣列（型別、數量）、
--     每一筆（物件、欄位、場地代碼、同一個場地兩次）、招商內容（App 表單的規則，訊息前面加「第 n 筆招商：」）、
--     「招商中」沒有結束日、場地不存在／已刪除／已合併；第二筆錯，第一筆也不寫
--   - 寫入成功：一次呼叫建一筆來源（官方網站：只用事實、沒有授權標示；政府開放資料：授權標示）、招商一律待驗證、
--     沒有確認時間、報名期間結束日含當天、應備文件照順序、文字去空白（含全形）、回傳順序同輸入、稽核記到管理員、
--     有取每個場地的 advisory lock、不改場地本身；內容一樣：不寫、不建來源、沒有稽核；內容不同：同一個場地再加一筆；
--     草稿場地可以寫；App 的新增（admin_add_recruitment）遇到寫入包寫過一樣的 → PT409（同一套重複檢查）
--   - 公開端：anon 看得到公開場地的招商、草稿的看不到；場地卡片的招商狀態變成「招商中」
--   - 換掉舊的（replaces）：同一筆換成新內容與新來源（沒給的欄位清空、代碼與建立者不變、版本號＋1、照舊待驗證）、
--     和原本一樣就不動、和新增混在同一次呼叫；格式不對 → PT400；找不到、別的場地的、刪掉的 → PT404；
--     版本號不符、有人查證過、同場地已經有另一筆一樣的 → PT409（整批不寫）；換成「已額滿」後 anon 看到的卡片也變
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）
-- ---------------------------------------------------------------------
create function vltest.pr(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.pr_' || p_key)::uuid
$$;
-- 新北市的場地（位置取新北第一個區的代表點，一定在區界內）
create function vltest.pr_venue(p_key text, p_name text, p_status public.venue_status)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, source_id)
  values (p_name,
          (select d.centroid from public.districts d where d.county_code = '65000' order by d.code limit 1),
          'pin', p_status, 'public_market', 'public_market',
          (select s.id from public.data_sources s where s.title = '招商寫入測試場地來源'))
  returning id into v;
  perform pg_catalog.set_config('vltest.pr_' || p_key, v::text, true);
  return v;
end
$$;
-- 招商、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.pr_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'recruitments', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) order by r.id) from public.recruitments r),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.pr_n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.pr_n_audit() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from private.audit_log
$$;
create function vltest.pr_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(r) from public.recruitments r where r.id = p_id
$$;
create function vltest.pr_source(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
create function vltest.pr_n_rec(p_venue uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.recruitments r where r.venue_id = p_venue and r.deleted_at is null
$$;
create function vltest.pr_audit_actors(p_table text, p_row uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select pg_catalog.array_agg(distinct a.actor_id) from private.audit_log a
  where a.table_name = p_table and a.row_id = p_row
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_put_rec_error(p_source jsonb, p_items jsonb, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.pr_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_put_recruitments(p_source, p_items);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.pr_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料：新北市的場地
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '招商寫入測試場地來源');
do $$
begin
  perform vltest.pr_venue('a', '招商寫入甲市場', 'published');
  perform vltest.pr_venue('b', '招商寫入乙市場', 'published');
  perform vltest.pr_venue('c', '招商寫入丙草稿', 'draft');
  perform vltest.pr_venue('m', '招商寫入丁已合併', 'draft');
  perform vltest.pr_venue('d', '招商寫入戊已刪除', 'published');
end
$$;
update public.venues set status = 'merged', merged_into_id = vltest.pr('a') where id = vltest.pr('m');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.pr('d');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_put constant regprocedure := 'public.admin_put_recruitments(jsonb,jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_put), 'admin_put_recruitments 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_put), '固定 search_path';
  assert (select p.provolatile from pg_proc p where p.oid = v_put) = 'v', '會寫資料（volatile，測試 46 的稽核情境會檢查）';
  assert not has_function_privilege('anon', v_put, 'execute') and not has_function_privilege('public', v_put, 'execute'),
    'anon／public 不能寫入招商';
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
  perform vltest.expect_error('select public.admin_put_recruitments(null, null)', '42501', 'anon 寫入招商');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_put_rec_error(null, null, 'PT403', '%管理員%', '一般帳號（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_put_rec_error(null, null, 'PT403', '%管理員%', '審核員（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_put_rec_error(null, null, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（全 null）');
  perform vltest.expect_put_rec_error(
    '{"kind":"official_site","title":"權限測試","url":"https://www.example.org/notice"}',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('venue_id', vltest.pr('a'),
      'recruitment', '{"status":"not_announced"}'::jsonb)),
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
  t constant date := public.taipei_today();
  src constant jsonb := '{"kind":"official_site","title":"115年12月現代化市場攤位招商公告","publisher":"新北市政府市場處","url":"https://www.example.org/notice/207"}';
  a constant uuid := vltest.pr('a');
  rec jsonb;
  ok jsonb;
  big jsonb;
begin
  rec := pg_catalog.jsonb_build_object('status', 'open',
    'apply_start', pg_catalog.to_char(t - 7, 'YYYY-MM-DD'), 'apply_end', pg_catalog.to_char(t + 10, 'YYYY-MM-DD'));
  ok := pg_catalog.jsonb_build_object('venue_id', a, 'recruitment', rec);
  -- 來源
  perform vltest.expect_put_rec_error(null, pg_catalog.jsonb_build_array(ok), 'PT400', '缺少資料來源', '沒有來源');
  perform vltest.expect_put_rec_error('[]', pg_catalog.jsonb_build_array(ok), 'PT400', '缺少資料來源', '來源不是物件');
  perform vltest.expect_put_rec_error(src || '{"license":"x"}', pg_catalog.jsonb_build_array(ok), 'PT400',
    '%不收這些欄位：license', '來源多欄位');
  perform vltest.expect_put_rec_error(src || '{"title":1}', pg_catalog.jsonb_build_array(ok), 'PT400', '%都要是文字', '來源欄位不是文字');
  perform vltest.expect_put_rec_error(src || '{"kind":"other"}', pg_catalog.jsonb_build_array(ok), 'PT400',
    '招商的來源只能是%', '其他來源不行');
  perform vltest.expect_put_rec_error(src - 'kind', pg_catalog.jsonb_build_array(ok), 'PT400', '招商的來源只能是%', '沒有來源種類');
  perform vltest.expect_put_rec_error(src || '{"title":"　 "}', pg_catalog.jsonb_build_array(ok), 'PT400', '請填公告名稱%', '空白名稱');
  perform vltest.expect_put_rec_error(src || pg_catalog.jsonb_build_object('title', pg_catalog.repeat('名', 201)),
    pg_catalog.jsonb_build_array(ok), 'PT400', '公告名稱不能超過 200 字%', '名稱太長');
  perform vltest.expect_put_rec_error(src || '{"kind":"gov_open_data","publisher":null}', pg_catalog.jsonb_build_array(ok),
    'PT400', '政府開放資料要填發布機關%', '開放資料沒有發布機關');
  perform vltest.expect_put_rec_error(src - 'url', pg_catalog.jsonb_build_array(ok), 'PT400', '招商一定要附公告的網址', '沒有網址');
  perform vltest.expect_put_rec_error(src || '{"url":"http://www.example.org/notice/207"}', pg_catalog.jsonb_build_array(ok),
    'PT400', '網址要以 https:// 開頭%', 'http 網址');
  -- 陣列
  perform vltest.expect_put_rec_error(src, null, 'PT400', '缺少招商資料%', '沒有招商');
  perform vltest.expect_put_rec_error(src, ok, 'PT400', '缺少招商資料%', '招商不是陣列');
  perform vltest.expect_put_rec_error(src, '[]', 'PT400', '一次寫 1–200 個場地的招商（收到 0 個）', '空陣列');
  select pg_catalog.jsonb_agg(ok) into big from pg_catalog.generate_series(1, 201);
  perform vltest.expect_put_rec_error(src, big, 'PT400', '一次寫 1–200 個場地的招商（收到 201 個）', '超過 200 個');
  -- 每一筆
  perform vltest.expect_put_rec_error(src, '["x"]', 'PT400', '第 1 筆招商要是物件', '不是物件');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok || '{"note":"x"}'), 'PT400',
    '第 1 筆招商不收這些欄位：note', '多欄位');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok || '{"venue_id":"abc"}'), 'PT400',
    '第 1 筆招商的場地代碼不對', '代碼格式');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok - 'venue_id'), 'PT400', '第 1 筆招商的場地代碼不對', '沒有場地');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok, ok), 'PT400',
    '第 2 筆招商：同一個場地在這次寫入出現兩次', '重複場地');
  -- 招商內容：App 表單的規則，訊息前面加第幾筆
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok - 'recruitment'), 'PT400',
    '第 1 筆招商：招商資料必須是 JSON 物件', '沒有招商內容');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok || '{"recruitment":{"status":"recruiting"}}'), 'PT400',
    '第 1 筆招商：請選招商狀態%', '狀態不對');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || pg_catalog.jsonb_build_object('recruitment', rec || '{"verification_level":"official_confirmed"}')), 'PT400',
    '第 1 筆招商：不允許的欄位：verification_level', '可信度送不進來');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || pg_catalog.jsonb_build_object('recruitment', rec || '{"apply_end":"2026/12/21"}')), 'PT400',
    '第 1 筆招商：報名結束日%', '日期格式');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || pg_catalog.jsonb_build_object('recruitment', rec || '{"apply_url":"http://www.example.org/apply"}')), 'PT400',
    '第 1 筆招商：報名網址要以 https:// 開頭%', '報名網址');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || pg_catalog.jsonb_build_object('recruitment', rec || '{"quota":0}')), 'PT400', '第 1 筆招商：名額要是 1–10000 的整數', '名額');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || pg_catalog.jsonb_build_object('recruitment', rec || '{"required_documents":["申請表","  "]}')), 'PT400',
    '第 1 筆招商：第 2 項應備文件要 1–100 字', '應備文件');
  -- 招商中一定要有結束（寫入包不會回來改成已截止）
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || '{"recruitment":{"status":"open"}}'), 'PT400', '第 1 筆招商：「招商中」要寫報名結束日或截止時間%', '招商中沒有結束');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || pg_catalog.jsonb_build_object('recruitment', rec - 'apply_end')), 'PT400',
    '第 1 筆招商：「招商中」要寫報名結束日或截止時間%', '招商中只有開始日');
  -- 場地不存在、已刪除、已合併
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('venue_id', gen_random_uuid())),
    'PT404', '第 1 筆招商：找不到場地%', '不存在的場地');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('venue_id', vltest.pr('d'))),
    'PT404', '第 1 筆招商：找不到場地%', '已刪除的場地');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('venue_id', vltest.pr('m'))),
    'PT404', '第 1 筆招商：找不到場地%', '已合併的場地');
  -- 要換掉的那一筆（replaces）：格式不對、不存在
  foreach big in array array[
    'null', '"x"', '[]', '{}', '{"id":"abc","version":1}', '{"id":"00000000-0000-4000-8000-0000000000aa"}',
    '{"id":"00000000-0000-4000-8000-0000000000aa","version":0}', '{"id":"00000000-0000-4000-8000-0000000000aa","version":"1"}',
    '{"id":"00000000-0000-4000-8000-0000000000aa","version":1.5}',
    '{"id":"00000000-0000-4000-8000-0000000000aa","version":1,"note":"x"}']::jsonb[] loop
    perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok || pg_catalog.jsonb_build_object('replaces', big)),
      'PT400', '第 1 筆招商：要換掉的那一筆要寫代碼與版本號', 'replaces 格式 ' || big::text);
  end loop;
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    ok || '{"replaces":{"id":"00000000-0000-4000-8000-0000000000aa","version":1}}'), 'PT404',
    '第 1 筆招商：找不到要換掉的那一筆%', '要換掉的不存在');
  -- 整批不寫：第一筆對、第二筆錯
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok,
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('b'), 'recruitment', rec || '{"quota":-1}')), 'PT400',
    '第 2 筆招商：名額要是 1–10000 的整數', '第二筆錯整批不寫');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(ok,
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('d'), 'recruitment', rec)), 'PT404',
    '第 2 筆招商：找不到場地%', '第二筆場地刪掉了整批不寫');
end
$$;

-- ---------------------------------------------------------------------
-- 寫入成功（管理員 aal2）
-- ---------------------------------------------------------------------
do $$
declare
  t constant date := public.taipei_today();
  src constant jsonb := '{"kind":"official_site","title":" 115年12月現代化市場攤位招商公告　","publisher":"新北市政府市場處","url":"https://www.example.org/notice/207"}';
  src_open constant jsonb := '{"kind":"gov_open_data","title":"市場攤位招商","publisher":"新北市政府","url":"https://data.gov.tw/dataset/999999"}';
  rec_a jsonb;
  rec_b jsonb;
  r jsonb;
  v_row jsonb;
  v_s jsonb;
  v_n_src bigint;
  v_n_audit bigint;
  v_ra uuid;
  v_rb uuid;
  v_ver_a int;
  v_state text;
  v_msg text;
begin
  rec_a := pg_catalog.jsonb_build_object(
    'status', 'open',
    'apply_start', pg_catalog.to_char(t - 7, 'YYYY-MM-DD'),
    'apply_end', pg_catalog.to_char(t + 10, 'YYYY-MM-DD'),
    'apply_method', 'other',
    'apply_url', ' https://www.example.org/notice/207　',
    'selection', 'tender',
    'quota', 8,
    'goods_restrictions', '　飲食類 ',
    'required_documents', '["申請表暨營運規劃書","身分證正反面影本","2吋照片1張"]'::jsonb,
    'contact_note', '郵寄或親送市場處（郵戳為憑）');
  rec_b := pg_catalog.jsonb_build_object(
    'status', 'open',
    'apply_end', pg_catalog.to_char(t + 10, 'YYYY-MM-DD'),
    'deadline_taipei', pg_catalog.to_char(t + 10, 'YYYY-MM-DD') || ' 17:00',
    'quota', 4);
  v_ver_a := (select v.version from public.venues v where v.id = vltest.pr('a'));
  assert not vltest.holds_advisory_lock('admin_recruitment:' || vltest.pr('a')::text), '寫入前沒有甲的鎖';

  -- 新增：甲（完整欄位）、乙（只有截止時刻）、丙（草稿也可以）
  v_n_src := vltest.pr_n_sources();
  r := public.admin_put_recruitments(src, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('a'), 'recruitment', rec_a),
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('b'), 'recruitment', rec_b),
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('c'), 'recruitment', '{"status":"not_announced"}'::jsonb)));
  assert (r ->> 'created')::int = 3 and (r ->> 'unchanged')::int = 0, '新增 3 筆：' || r::text;
  assert vltest.pr_n_sources() = v_n_src + 1, '同一次呼叫只建一筆來源';
  assert pg_catalog.jsonb_array_length(r -> 'items') = 3
     and r -> 'items' -> 0 ->> 'venue_id' = vltest.pr('a')::text and r -> 'items' -> 2 ->> 'venue_id' = vltest.pr('c')::text
     and r -> 'items' -> 0 ->> 'action' = 'created' and r -> 'items' -> 0 ->> 'recruitment_id' is not null,
    '回傳順序同輸入：' || r::text;
  assert vltest.holds_advisory_lock('admin_recruitment:' || vltest.pr('a')::text)
     and vltest.holds_advisory_lock('admin_recruitment:' || vltest.pr('c')::text), '有取每個場地的鎖（和 App 的新增同一把）';
  v_ra := (r -> 'items' -> 0 ->> 'recruitment_id')::uuid;
  v_rb := (r -> 'items' -> 1 ->> 'recruitment_id')::uuid;

  -- 來源：官方網站只用事實（沒有授權標示、不能轉載），名稱去頭尾空白（含全形）
  v_s := vltest.pr_source((r ->> 'source_id')::uuid);
  assert v_s ->> 'kind' = 'official_site' and v_s ->> 'title' = '115年12月現代化市場攤位招商公告'
     and v_s ->> 'publisher' = '新北市政府市場處' and v_s ->> 'url' = 'https://www.example.org/notice/207'
     and v_s ->> 'license' = 'fact_only' and not (v_s ->> 'may_redistribute')::boolean
     and v_s ->> 'attribution_text' is null and v_s ->> 'retrieved_at' is not null, '來源：' || v_s::text;

  -- 甲：欄位、待驗證、沒有確認時間、報名期間結束日含當天、文字去空白、應備文件照順序
  v_row := vltest.pr_row(v_ra);
  assert v_row ->> 'venue_id' = vltest.pr('a')::text and v_row ->> 'source_id' = r ->> 'source_id'
     and v_row ->> 'status' = 'open'
     and v_row ->> 'apply_window' = pg_catalog.format('[%s,%s)', pg_catalog.to_char(t - 7, 'YYYY-MM-DD'), pg_catalog.to_char(t + 11, 'YYYY-MM-DD'))
     and v_row ->> 'deadline_at' is null and v_row ->> 'result_announce_at' is null
     and v_row ->> 'apply_method' = 'other' and v_row ->> 'apply_url' = 'https://www.example.org/notice/207'
     and v_row ->> 'selection' = 'tender' and (v_row ->> 'quota')::int = 8
     and v_row ->> 'goods_restrictions' = '飲食類' and v_row ->> 'food_safety_req' is null
     and v_row -> 'required_documents' = '["申請表暨營運規劃書","身分證正反面影本","2吋照片1張"]'::jsonb
     and v_row ->> 'contact_note' = '郵寄或親送市場處（郵戳為憑）'
     and v_row ->> 'verification_level' = 'unverified' and v_row ->> 'verified_at' is null
     and (v_row ->> 'version')::int = 1 and v_row ->> 'created_by' = vltest.admin_id()::text, '甲：' || v_row::text;
  -- 乙：截止時刻用台灣時間換算（17:00 → 09:00 UTC）
  v_row := vltest.pr_row(v_rb);
  assert (v_row ->> 'deadline_at')::timestamptz = ((t + 10)::timestamp + interval '17 hours') at time zone 'Asia/Taipei'
     and v_row ->> 'apply_window' = pg_catalog.format('(,%s)', pg_catalog.to_char(t + 11, 'YYYY-MM-DD'))
     and (v_row ->> 'quota')::int = 4 and v_row -> 'required_documents' = '[]'::jsonb, '乙：' || v_row::text;
  -- 稽核記到管理員；場地本身沒動
  assert vltest.pr_audit_actors('recruitments', v_ra) = array[vltest.admin_id()], '招商新增的稽核記到管理員';
  assert vltest.pr_audit_actors('data_sources', (r ->> 'source_id')::uuid) = array[vltest.admin_id()], '來源新增的稽核記到管理員';
  assert (select v.version from public.venues v where v.id = vltest.pr('a')) = v_ver_a, '不改場地本身';

  -- 內容一樣（文字空白不同、來源名稱不同也算一樣）：不寫、不建來源、沒有稽核
  v_n_src := vltest.pr_n_sources();
  v_n_audit := vltest.pr_n_audit();
  r := public.admin_put_recruitments(src || '{"title":"換個名稱"}', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('a'), 'recruitment', rec_a || '{"goods_restrictions":"飲食類"}'),
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('b'), 'recruitment', rec_b)));
  assert (r ->> 'unchanged')::int = 2 and (r ->> 'created')::int = 0 and r -> 'source_id' = 'null'::jsonb
     and r -> 'items' -> 0 ->> 'action' = 'unchanged' and r -> 'items' -> 0 -> 'recruitment_id' = 'null'::jsonb,
    '內容一樣：' || r::text;
  assert vltest.pr_n_sources() = v_n_src and vltest.pr_n_audit() = v_n_audit, '內容一樣：不建來源、沒有稽核';

  -- 混合：一筆一樣、一筆內容不同（同一個場地再加一筆）→ 只建一筆來源
  r := public.admin_put_recruitments(src, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('a'), 'recruitment', rec_a),
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('b'), 'recruitment', rec_b || '{"quota":5}')));
  assert (r ->> 'unchanged')::int = 1 and (r ->> 'created')::int = 1 and r -> 'items' -> 1 ->> 'action' = 'created'
     and vltest.pr_n_sources() = v_n_src + 1, '混合：' || r::text;
  assert vltest.pr_n_rec(vltest.pr('b')) = 2, '內容不同：同一個場地有兩筆招商';

  -- 政府開放資料的來源：授權標示照政府資料開放授權條款
  r := public.admin_put_recruitments(src_open, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', vltest.pr('b'), 'recruitment', '{"status":"always_open","quota":2}'::jsonb)));
  v_s := vltest.pr_source((r ->> 'source_id')::uuid);
  assert (r ->> 'created')::int = 1 and v_s ->> 'license' = 'ogdl_tw_v1' and (v_s ->> 'may_redistribute')::boolean
     and v_s ->> 'attribution_text' = '新北市政府「市場攤位招商」，依政府資料開放授權條款第1版提供', '開放資料的來源：' || v_s::text;

  -- App 的新增遇到寫入包寫過一樣的：PT409（同一套重複檢查）
  begin
    perform public.admin_add_recruitment(vltest.pr('a'), rec_a, 'official_notice', 'https://www.example.org/notice/207');
    raise exception 'TEST FAIL: App 新增一樣的招商竟然成功了';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    assert v_state = 'PT409' and v_msg like '這個場地已經有一筆內容完全相同的招商資訊%', 'App 新增一樣的：' || v_state || ' ' || v_msg;
  end;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：anon 看得到公開場地的招商（草稿的看不到）；場地卡片的招商狀態
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.recruitments r where r.venue_id = vltest.pr('a')) = 1, 'anon 看得到甲的招商';
  assert (select pg_catalog.count(*) from public.recruitments r where r.venue_id = vltest.pr('c')) = 0, 'anon 看不到草稿的招商';
  assert (select c.recruitment_status from public.v_venue_cards c where c.id = vltest.pr('a')) = 'open', '甲的卡片：招商中';
  assert (select c.recruitment_status from public.v_venue_cards c where c.id = vltest.pr('b')) = 'open',
    '乙的卡片：招商中（比常態招商優先）';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 換掉舊的（replaces，20261225000002）：空攤表換新版，同一筆換成新內容，不是多加一筆
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  src constant jsonb := '{"kind":"official_site","title":"116年1月空攤明細表","publisher":"新北市政府市場處","url":"https://www.example.org/vacant/202701"}';
  full_ constant jsonb := '{"status":"full","contact_note":"市場處 2027-01-05 版的空攤明細表沒有這座市場了"}';
  a constant uuid := vltest.pr('a');
  b constant uuid := vltest.pr('b');
  c constant uuid := vltest.pr('c');
  r jsonb;
  v_ra uuid;
  v_rb4 uuid;
  v_rb5 uuid;
  v_rc uuid;
  v_old jsonb;
  v_row jsonb;
  v_n_src bigint;
  v_n_audit bigint;
  v_ver_a int;
begin
  v_ra := (select x.id from public.recruitments x where x.venue_id = a);
  v_rb4 := (select x.id from public.recruitments x where x.venue_id = b and x.quota = 4);
  v_rb5 := (select x.id from public.recruitments x where x.venue_id = b and x.quota = 5);
  v_rc := (select x.id from public.recruitments x where x.venue_id = c);
  v_ver_a := (select v.version from public.venues v where v.id = a);
  v_old := vltest.pr_row(v_ra);
  v_n_src := vltest.pr_n_sources();

  -- 甲換成「已額滿」、乙（原本 4 個名額的那筆）換成 6 個、丙新增一筆：同一次呼叫、只建一筆來源、順序同輸入
  r := public.admin_put_recruitments(src, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', a, 'recruitment', full_,
      'replaces', pg_catalog.jsonb_build_object('id', v_ra, 'version', 1)),
    pg_catalog.jsonb_build_object('venue_id', b, 'recruitment', '{"status":"always_open","quota":6}'::jsonb,
      'replaces', pg_catalog.jsonb_build_object('id', v_rb4, 'version', 1)),
    pg_catalog.jsonb_build_object('venue_id', c, 'recruitment', '{"status":"always_open","quota":1}'::jsonb)));
  assert (r ->> 'replaced')::int = 2 and (r ->> 'created')::int = 1 and (r ->> 'unchanged')::int = 0
     and vltest.pr_n_sources() = v_n_src + 1
     and r -> 'items' -> 0 ->> 'action' = 'replaced' and r -> 'items' -> 0 ->> 'recruitment_id' = v_ra::text
     and r -> 'items' -> 1 ->> 'action' = 'replaced' and r -> 'items' -> 1 ->> 'recruitment_id' = v_rb4::text
     and r -> 'items' -> 2 ->> 'action' = 'created', '換掉與新增混在一起：' || r::text;
  assert vltest.pr_n_rec(a) = 1 and vltest.pr_n_rec(b) = 3, '換掉不會多一筆';

  -- 甲：整筆換掉（沒給的欄位清空）、來源換成新公告、照舊待驗證、版本號＋1；代碼、場地、建立者不變
  v_row := vltest.pr_row(v_ra);
  assert v_row ->> 'status' = 'full' and v_row ->> 'contact_note' = full_ ->> 'contact_note'
     and v_row ->> 'apply_window' is null and v_row ->> 'deadline_at' is null and v_row ->> 'result_announce_at' is null
     and v_row ->> 'apply_method' is null and v_row ->> 'apply_url' is null and v_row ->> 'selection' is null
     and v_row ->> 'quota' is null and v_row ->> 'goods_restrictions' is null and v_row ->> 'food_safety_req' is null
     and v_row -> 'required_documents' = '[]'::jsonb, '整筆換掉：' || v_row::text;
  assert v_row ->> 'source_id' = r ->> 'source_id' and v_row ->> 'source_id' <> v_old ->> 'source_id'
     and v_row ->> 'verification_level' = 'unverified' and v_row ->> 'verified_at' is null
     and (v_row ->> 'version')::int = 2 and v_row ->> 'venue_id' = a::text and v_row ->> 'deleted_at' is null
     and v_row ->> 'created_by' = v_old ->> 'created_by' and v_row ->> 'created_at' = v_old ->> 'created_at',
    '來源、可信度、版本號：' || v_row::text;
  assert vltest.pr_source((v_row ->> 'source_id')::uuid) ->> 'url' = 'https://www.example.org/vacant/202701', '新的來源';
  assert vltest.pr_audit_actors('recruitments', v_ra) = array[vltest.admin_id()], '換掉的稽核記到管理員';
  assert (select v.version from public.venues v where v.id = a) = v_ver_a, '不改場地本身';

  -- 下個月再換一次（版本號 2）：換過的也能再換
  r := public.admin_put_recruitments(src || '{"url":"https://www.example.org/vacant/202702"}', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', b, 'recruitment', '{"status":"always_open","quota":7}'::jsonb,
      'replaces', pg_catalog.jsonb_build_object('id', v_rb4, 'version', 2))));
  assert (r ->> 'replaced')::int = 1 and (vltest.pr_row(v_rb4) ->> 'version')::int = 3
     and (vltest.pr_row(v_rb4) ->> 'quota')::int = 7, '再換一次：' || r::text;

  -- 和原本一樣（文字空白不同也算一樣）：不動、不建來源、沒有稽核
  v_n_src := vltest.pr_n_sources();
  v_n_audit := vltest.pr_n_audit();
  r := public.admin_put_recruitments(src || '{"url":"https://www.example.org/vacant/202703"}', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', a, 'recruitment',
      full_ || pg_catalog.jsonb_build_object('contact_note', '　' || (full_ ->> 'contact_note') || ' '),
      'replaces', pg_catalog.jsonb_build_object('id', v_ra, 'version', 2))));
  assert (r ->> 'unchanged')::int = 1 and (r ->> 'replaced')::int = 0 and r -> 'source_id' = 'null'::jsonb
     and r -> 'items' -> 0 ->> 'action' = 'unchanged' and r -> 'items' -> 0 -> 'recruitment_id' = 'null'::jsonb
     and vltest.pr_n_sources() = v_n_src and vltest.pr_n_audit() = v_n_audit, '和原本一樣：' || r::text;

  -- 擋下（整批不寫）：版本號不符、別的場地的、同場地已經有另一筆一樣的（換了會變兩筆一樣的）
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('venue_id', a,
    'recruitment', '{"status":"not_announced"}'::jsonb, 'replaces', pg_catalog.jsonb_build_object('id', v_ra, 'version', 1))),
    'PT409', '第 1 筆招商：要換掉的那一筆被改過了%', '版本號不符');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('venue_id', a,
    'recruitment', '{"status":"not_announced"}'::jsonb, 'replaces', pg_catalog.jsonb_build_object('id', v_rb5, 'version', 1))),
    'PT404', '第 1 筆招商：找不到要換掉的那一筆%', '別的場地的招商');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('venue_id', b,
    'recruitment', '{"status":"always_open","quota":7}'::jsonb, 'replaces', pg_catalog.jsonb_build_object('id', v_rb5, 'version', 1))),
    'PT409', '第 1 筆招商：這個場地已經有另一筆內容一樣的招商%', '已經有另一筆一樣的');
  -- 有人查證過的：以查證的為準（管理員在 App「更新這筆」之後）
  perform public.admin_update_recruitment(v_rb5, 1, '{"status":"always_open","quota":5}', 'phone', null);
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('venue_id', b,
    'recruitment', full_, 'replaces', pg_catalog.jsonb_build_object('id', v_rb5, 'version', 2))),
    'PT409', '第 1 筆招商：要換掉的那一筆有人查證過%', '有人查證過');
  -- 刪掉的不會因為換新版又長回來
  perform public.admin_delete_fact('recruitment', v_rc, 1, '建到別的場地');
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('venue_id', c,
    'recruitment', full_, 'replaces', pg_catalog.jsonb_build_object('id', v_rc, 'version', 2))),
    'PT404', '第 1 筆招商：找不到要換掉的那一筆%', '刪掉的招商');
  -- 第一筆換得掉、第二筆擋下：第一筆也不換
  perform vltest.expect_put_rec_error(src, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('venue_id', a, 'recruitment', '{"status":"not_announced"}'::jsonb,
      'replaces', pg_catalog.jsonb_build_object('id', v_ra, 'version', 2)),
    pg_catalog.jsonb_build_object('venue_id', b, 'recruitment', full_,
      'replaces', pg_catalog.jsonb_build_object('id', v_rb4, 'version', 9))),
    'PT409', '第 2 筆招商：要換掉的那一筆被改過了%', '第二筆擋下整批不換');
end
$$;
reset role;

-- 公開端：甲換成「已額滿」之後，場地卡片的招商狀態跟著變
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select r.status from public.recruitments r where r.venue_id = vltest.pr('a')) = 'full', 'anon 看到甲已額滿';
  assert (select c.recruitment_status from public.v_venue_cards c where c.id = vltest.pr('a')) = 'full', '甲的卡片：已額滿';
end
$$;
reset role;

rollback;
\o
