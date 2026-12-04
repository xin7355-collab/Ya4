-- =====================================================================
-- 測試 93：App 內「修改基本資料」的「只改錯字（不算重新確認）」（20261203000011）admin_fix_venue_typo
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入：缺 id、缺版本號（null、0）、不是 JSON 物件、不允許的欄位（類型、合法性、
--       網址、狀態、可信度、確認時間）、缺欄位、名稱（空字串、只有空白或全形空白、101 字、不是文字、null）、
--       地址與管理單位不是文字、地址 201 字、管理單位 101 字；檢查的先後順序
--     - PT404：場地不存在、已刪除、已合併（找不到在版本號之前）；PT409：版本號不符（含連按兩次）、
--       同一區同名（含台／臺、中間空白）
--     - 只能改字：地址、管理單位原本有的不能清空（null、空字串、只有空白）、原本沒有的不能填上 → PT400；
--       舊資料只有空白的算沒有（地址、管理單位各一筆）；清空與新增的檢查在「內容沒改」之前
--     - 內容和原本一樣 → PT400（頭尾空白、全形空白、舊資料頭尾有空白都不算差別）
--     - 成功：三欄去頭尾空白後寫入、版本號＋1；來源、可信度、確認時間、類型、合法性、網址、狀態、位置、行政區、
--       示意旗標、別名、簡介、電話都不變；沒有新來源；search_norm 跟著名稱與地址；稽核記到管理員、只記改了的欄位；
--       改好之後同樣內容 → PT400；只改其中一欄都算有改；別區同名可以；100／200／100 字的上限剛好可以；
--       草稿、暫停營業、已結束營業都可以改錯字（狀態不變）；沒有來源、沒確認過的舊資料：回傳的來源與確認時間是 null
--     - admin_update_venue 不受影響：改完錯字之後再用確認方式修改，確認時間才換成現在
--     - anon 看得到已發佈場地改過的名稱
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '改錯字測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.typo_' || p_key)::uuid
$$;
-- 建一個場地（東區；類型公有市場；有網址；確認時間 200 天前、官方確認）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status, p_legal public.legal_basis,
                                p_point extensions.geography default 'SRID=4326;POINT(120.69786 24.13716)')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             website_url, social_url, source_id, verification_level, verified_at)
  values (p_name, p_point, 'pin', p_status, p_legal, 'public_market', '臺中市東區測試路1號', '測試管理委員會',
          'https://typo.example.tw', 'https://www.facebook.com/typo',
          vltest.src(), 'official_confirmed', pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.typo_' || p_key, v::text, true);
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
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.ven_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 三欄（預設＝mk_venue 建的地址與管理單位，只給名稱就是「沒改」）
create function vltest.body(p_name text, p_extra jsonb default '{}') returns jsonb
language sql stable as $$
  select pg_catalog.jsonb_build_object('name', p_name, 'address', '臺中市東區測試路1號', 'manager_org', '測試管理委員會')
         || p_extra
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_typo_error(p_id uuid, p_version int, p_body jsonb,
                                         p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_fix_venue_typo(p_id, p_version, p_body);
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
-- 測試資料（除了跨區同名的一筆在中區，其他都在東區）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '改錯字測試來源');
do $$
begin
  perform vltest.mk_venue('main', '台中改錯字測試市埸', 'published', 'public_market');
  perform vltest.mk_venue('dup', '臺中改錯字同名', 'published', 'public_market');
  perform vltest.mk_venue('other_district', '改錯字跨區同名', 'published', 'public_market',
                          'SRID=4326;POINT(120.68178 24.13955)');
  perform vltest.mk_venue('draft', '改錯字草稿', 'draft', 'unknown');
  perform vltest.mk_venue('closed', '改錯字暫停營業', 'temporarily_closed', 'public_market');
  perform vltest.mk_venue('closed2', '改錯字已結束營業', 'permanently_closed', 'public_market');
  perform vltest.mk_venue('deleted', '改錯字已刪除', 'draft', 'public_market');
  perform vltest.mk_venue('merge_target', '改錯字合併目標', 'published', 'public_market');
  perform vltest.mk_venue('merged', '改錯字已合併', 'draft', 'public_market');
  perform vltest.mk_venue('empty', '改錯字沒有地址', 'published', 'public_market');
  perform vltest.mk_venue('legacy', '改錯字匯入舊資料', 'published', 'public_market');
  perform vltest.mk_venue('each', '改錯字逐欄', 'published', 'public_market');
  perform vltest.mk_venue('limits', '改錯字上限', 'published', 'public_market');
  perform vltest.mk_venue('ws_org', '改錯字空白單位', 'published', 'public_market');
end
$$;
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');
-- 沒有地址、沒有管理單位
update public.venues set address = null, manager_org = null where id = vltest.v('empty');
-- 管理單位只有空白（全形＋半形，算沒有）
update public.venues set manager_org = E'\u3000 ' where id = vltest.v('ws_org');
-- 匯入的舊資料：沒有來源、沒確認過；名稱與管理單位頭尾有空白，地址只有全形空白（算沒有）
update public.venues
   set name = ' 改錯字匯入舊資料 ', address = E'\u3000', manager_org = E' 舊單位\u3000',
       source_id = null, verification_level = 'unverified', verified_at = null
 where id = vltest.v('legacy');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_fix_venue_typo(uuid,integer,jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_fix_venue_typo 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), 'admin_fix_venue_typo 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可改錯字';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_fix_venue_typo(%L, 1, %L)',
    vltest.v('main'), vltest.body('臺中改錯字測試市場')), '42501', 'anon 改錯字');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_typo_error(vltest.v('main'), 1, vltest.body('臺中改錯字測試市場'), 'PT403', '%管理員%', '一般帳號改錯字');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_typo_error(vltest.v('main'), 1, vltest.body('臺中改錯字測試市場'), 'PT403', '%管理員%', '審核員改錯字');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_typo_error(vltest.v('main'), 1, vltest.body('臺中改錯字測試市場'), 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員改錯字');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤、找不到、衝突、不能新增或清空、內容沒改（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  m constant uuid := vltest.v('main');
  c constant jsonb := vltest.body('台中改錯字測試市場');  -- 有改的內容（埸 → 場）
  x constant uuid := pg_catalog.gen_random_uuid();
begin
  -- 缺 id、缺版本號、不是 JSON 物件
  perform vltest.expect_typo_error(null, 1, c, 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_typo_error(m, null, c, 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_typo_error(m, 0, c, 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_typo_error(m, 1, null, 'PT400', '場地資料必須是 JSON 物件', '沒有內容');
  perform vltest.expect_typo_error(m, 1, '[]', 'PT400', '場地資料必須是 JSON 物件', '內容是陣列');
  perform vltest.expect_typo_error(m, 1, '"x"', 'PT400', '場地資料必須是 JSON 物件', '內容是字串');

  -- 不允許的欄位：類型、合法性、網址改了是實質變更；狀態、可信度、確認時間送不進來
  perform vltest.expect_typo_error(m, 1, c || '{"venue_kind":"night_market"}', 'PT400',
    '只改錯字只能改名稱、地址、管理單位（不允許的欄位：venue_kind）；類型、合法性、網址改了請選確認方式', '類型送不進來');
  perform vltest.expect_typo_error(m, 1, c || '{"legal_basis":"unknown","website_url":"https://a.tw"}', 'PT400',
    '只改錯字只能改名稱、地址、管理單位（不允許的欄位：legal_basis, website_url）%', '合法性、網址送不進來');
  perform vltest.expect_typo_error(m, 1, c || '{"social_url":null}', 'PT400', '%不允許的欄位：social_url%', '社群專頁送不進來');
  perform vltest.expect_typo_error(m, 1, c || '{"status":"draft","verification_level":"official_confirmed"}', 'PT400',
    '%不允許的欄位：status, verification_level%', '狀態、可信度送不進來');
  perform vltest.expect_typo_error(m, 1, c || '{"verified_at":"2026-12-03T00:00:00+08:00"}', 'PT400',
    '%不允許的欄位：verified_at%', '確認時間送不進來');
  -- 缺欄位
  perform vltest.expect_typo_error(m, 1, c - 'manager_org', 'PT400', '缺少欄位：manager_org（三個欄位都要送，沒有的送 null）',
    '缺管理單位');
  perform vltest.expect_typo_error(m, 1, '{"name":"台中改錯字測試市場"}', 'PT400', '缺少欄位：address, manager_org%', '只送名稱');

  -- 名稱
  perform vltest.expect_typo_error(m, 1, c || '{"name":""}', 'PT400', '場地名稱要 1 到 100 個字', '名稱空字串');
  perform vltest.expect_typo_error(m, 1, c || '{"name":"   "}', 'PT400', '場地名稱要 1 到 100 個字', '名稱只有空白');
  perform vltest.expect_typo_error(m, 1, c || pg_catalog.jsonb_build_object('name', E'\u3000\u3000'), 'PT400',
    '場地名稱要 1 到 100 個字', '名稱只有全形空白');
  perform vltest.expect_typo_error(m, 1, c || pg_catalog.jsonb_build_object('name', pg_catalog.repeat('攤', 101)), 'PT400',
    '場地名稱要 1 到 100 個字', '名稱 101 字');
  perform vltest.expect_typo_error(m, 1, c || '{"name":5}', 'PT400', '場地名稱要 1 到 100 個字', '名稱不是文字');
  perform vltest.expect_typo_error(m, 1, c || '{"name":null}', 'PT400', '場地名稱要 1 到 100 個字', '名稱是 null');
  -- 地址、管理單位
  perform vltest.expect_typo_error(m, 1, c || '{"address":5}', 'PT400', '地址必須是文字', '地址不是文字');
  perform vltest.expect_typo_error(m, 1, c || '{"manager_org":{"a":1}}', 'PT400', '管理單位必須是文字', '管理單位不是文字');
  perform vltest.expect_typo_error(m, 1, c || pg_catalog.jsonb_build_object('address', pg_catalog.repeat('址', 201)), 'PT400',
    '地址最多 200 字', '地址 201 字');
  perform vltest.expect_typo_error(m, 1, c || pg_catalog.jsonb_build_object('manager_org', pg_catalog.repeat('單', 101)), 'PT400',
    '管理單位最多 100 字', '管理單位 101 字');

  -- 先後順序：id → 版本號 → 內容格式 → 多的欄位 → 缺的欄位 → 名稱 → 兩欄的型別 → 地址字數 → 管理單位字數 → 找場地
  --          → 版本號 → 新增或清空 → 內容沒改
  perform vltest.expect_typo_error(null, null, null, 'PT400', '缺少場地 id', '順序：id 最先');
  perform vltest.expect_typo_error(m, null, null, 'PT400', '缺少版本號%', '順序：版本號在內容之前');
  perform vltest.expect_typo_error(m, 1, '[]', 'PT400', '場地資料必須是 JSON 物件', '順序：內容格式在欄位之前');
  perform vltest.expect_typo_error(m, 1, (c - 'address') || '{"venue_kind":"x"}', 'PT400', '%不允許的欄位：venue_kind%',
    '順序：多的欄位在缺的欄位之前');
  perform vltest.expect_typo_error(m, 1, (c - 'address') || '{"name":""}', 'PT400', '缺少欄位：address%',
    '順序：缺的欄位在欄位內容之前');
  perform vltest.expect_typo_error(m, 1, c || '{"name":"", "address":5}', 'PT400', '場地名稱要%', '順序：名稱在地址之前');
  perform vltest.expect_typo_error(m, 1, c || pg_catalog.jsonb_build_object('address', pg_catalog.repeat('址', 201),
    'manager_org', 5), 'PT400', '管理單位必須是文字', '順序：兩欄的型別在字數之前');
  perform vltest.expect_typo_error(m, 1, c || pg_catalog.jsonb_build_object('address', pg_catalog.repeat('址', 201),
    'manager_org', pg_catalog.repeat('單', 101)), 'PT400', '地址最多 200 字', '順序：地址在管理單位之前');
  perform vltest.expect_typo_error(x, 1, c || '{"manager_org":5}', 'PT400', '管理單位必須是文字', '順序：欄位內容在找場地之前');
  perform vltest.expect_typo_error(x, 1, c, 'PT404', '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_typo_error(vltest.v('deleted'), 99, vltest.body('改錯字已刪除（新）'), 'PT404', '找不到這個場地%',
    '場地已刪除（順序：找不到在版本號之前）');
  perform vltest.expect_typo_error(vltest.v('merged'), vltest.ver('merged'), vltest.body('改錯字已合併（新）'), 'PT404',
    '找不到這個場地%', '場地已合併');
  perform vltest.expect_typo_error(m, 2, c || '{"address":null}', 'PT409', '這個場地在你打開之後被改過了%',
    '順序：版本號在清空之前');
  perform vltest.expect_typo_error(m, 1, vltest.body('台中改錯字測試市埸', '{"address":null}'), 'PT400',
    '只改錯字不能新增或清空地址%', '順序：清空在內容沒改之前');

  -- 只能改字：原本有的不能清空（null、空字串、只有空白都算清空）、原本沒有的不能填上
  perform vltest.expect_typo_error(m, 1, c || '{"address":null}', 'PT400',
    '只改錯字不能新增或清空地址；要補上或拿掉地址，請選確認方式（電話、現場或官方公告）', '清空地址（null）');
  perform vltest.expect_typo_error(m, 1, c || '{"address":""}', 'PT400', '只改錯字不能新增或清空地址%', '清空地址（空字串）');
  perform vltest.expect_typo_error(m, 1, c || pg_catalog.jsonb_build_object('address', E' \u3000 '), 'PT400',
    '只改錯字不能新增或清空地址%', '清空地址（只有空白）');
  perform vltest.expect_typo_error(m, 1, c || '{"manager_org":null}', 'PT400',
    '只改錯字不能新增或清空管理單位；要補上或拿掉管理單位，請選確認方式（電話、現場或官方公告）', '清空管理單位');
  perform vltest.expect_typo_error(vltest.v('empty'), vltest.ver('empty'), vltest.body('改錯字沒有地址', '{"address":"臺中市東區新路2號","manager_org":null}'),
    'PT400', '只改錯字不能新增或清空地址%', '原本沒有地址不能填上');
  perform vltest.expect_typo_error(vltest.v('empty'), vltest.ver('empty'), vltest.body('改錯字沒有地址', '{"address":null,"manager_org":"新單位"}'),
    'PT400', '只改錯字不能新增或清空管理單位%', '原本沒有管理單位不能填上');
  perform vltest.expect_typo_error(vltest.v('legacy'), vltest.ver('legacy'), vltest.body('改錯字匯入舊資料', '{"address":"臺中市東區新路2號","manager_org":"舊單位"}'),
    'PT400', '只改錯字不能新增或清空地址%', '舊資料只有全形空白的地址算沒有，不能填上');
  perform vltest.expect_typo_error(vltest.v('ws_org'), vltest.ver('ws_org'), vltest.body('改錯字空白單位', '{"manager_org":"新單位"}'),
    'PT400', '只改錯字不能新增或清空管理單位%', '舊資料只有空白的管理單位算沒有，不能填上');

  -- 內容和原本一樣（頭尾空白、全形空白、舊資料頭尾有空白都不算差別）
  perform vltest.expect_typo_error(m, 1, vltest.body('台中改錯字測試市埸'), 'PT400', '內容和原本一樣，沒有要改的地方', '內容一樣');
  perform vltest.expect_typo_error(m, 1, pg_catalog.jsonb_build_object('name', E'\u3000台中改錯字測試市埸 ',
    'address', E'臺中市東區測試路1號\t', 'manager_org', ' 測試管理委員會'), 'PT400', '內容和原本一樣%', '只差頭尾空白');
  perform vltest.expect_typo_error(vltest.v('empty'), vltest.ver('empty'), vltest.body('改錯字沒有地址', '{"address":"","manager_org":"  "}'),
    'PT400', '內容和原本一樣%', '空字串、只有空白＝沒填，跟原本的 null 一樣');
  perform vltest.expect_typo_error(vltest.v('legacy'), vltest.ver('legacy'), vltest.body('改錯字匯入舊資料', '{"address":null,"manager_org":"舊單位"}'),
    'PT400', '內容和原本一樣%', '舊資料頭尾有空白不算差別');

  -- 同一區同名（正規化後：台／臺、中間空白都一樣）
  perform vltest.expect_typo_error(m, 1, vltest.body('臺中改錯字同名'), 'PT409',
    '同一區已經有同名的場地「臺中改錯字同名」，請換一個名稱，或確認是不是同一個地方建了兩筆', '同區同名');
  perform vltest.expect_typo_error(m, 1, vltest.body('台中改錯字同名'), 'PT409', '同一區已經有同名的場地「台中改錯字同名」%',
    '同區同名（台／臺）');
  perform vltest.expect_typo_error(m, 1, vltest.body('台中 改錯字同名'), 'PT409', '同一區已經有同名的場地%', '同區同名（中間有空白）');
  perform vltest.expect_typo_error(m, 2, c, 'PT409', '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改',
    '版本號不符');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：只改三欄，來源、可信度、確認時間都不動
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('main'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  -- 三欄都改錯字（頭尾空白去掉；台／臺改自己的名稱不算同名）
  v_res := public.admin_fix_venue_typo(m, 1, pg_catalog.jsonb_build_object(
    'name', E'\u3000臺中改錯字測試市場\u3000', 'address', ' 臺中市東區測試路10號 ', 'manager_org', E'測試管理委員會（改）\t'));
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id', '回傳場地 id 與代碼';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res ->> 'name' = '臺中改錯字測試市場', '名稱去頭尾空白（含全形空白）；台／臺改自己的名稱可以';
  assert v_res ->> 'address' = '臺中市東區測試路10號' and v_res ->> 'manager_org' = '測試管理委員會（改）', '地址、管理單位去頭尾空白';
  assert v_res ->> 'venue_kind' = 'public_market' and v_res ->> 'legal_basis' = 'public_market'
     and v_res ->> 'website_url' = 'https://typo.example.tw' and v_res ->> 'social_url' = 'https://www.facebook.com/typo',
    '類型、合法性、網址不變';
  assert v_res ->> 'status' = 'published' and v_res ->> 'district_code' = '66000020' and v_res ->> 'district_name' = '東區',
    '狀態與行政區不變，回傳區名';
  assert v_res ->> 'source_id' = vltest.src()::text, '來源不變';
  assert v_res ->> 'verification_level' = 'official_confirmed', '可信度不變（不會降成近期確認）';
  assert (v_res ->> 'verified_at')::timestamptz = (v_before ->> 'verified_at')::timestamptz
     and (v_res ->> 'verified_at')::timestamptz < pg_catalog.now() - interval '199 days', '確認時間不變（還是 200 天前）';
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_row := vltest.row_of('public.venues', m);
  assert v_row ->> 'name' = '臺中改錯字測試市場' and v_row ->> 'address' = '臺中市東區測試路10號'
     and v_row ->> 'manager_org' = '測試管理委員會（改）', '寫入場地';
  assert v_row -> 'source_id' = v_before -> 'source_id' and v_row -> 'verification_level' = v_before -> 'verification_level'
     and v_row -> 'verified_at' = v_before -> 'verified_at', '資料表裡的來源、可信度、確認時間不變';
  assert v_row -> 'venue_kind' = v_before -> 'venue_kind' and v_row -> 'legal_basis' = v_before -> 'legal_basis'
     and v_row -> 'website_url' = v_before -> 'website_url' and v_row -> 'social_url' = v_before -> 'social_url',
    '資料表裡的類型、合法性、網址不變';
  assert v_row -> 'location' = v_before -> 'location' and v_row -> 'district_code' = v_before -> 'district_code'
     and v_row -> 'status' = v_before -> 'status' and v_row -> 'is_demo' = v_before -> 'is_demo'
     and v_row -> 'aliases' = v_before -> 'aliases' and v_row -> 'description' = v_before -> 'description'
     and v_row -> 'contact_phone' = v_before -> 'contact_phone', '位置、行政區、狀態、示意旗標、別名、簡介、電話不變';
  assert v_row ->> 'search_norm' = public.normalize_zh('臺中改錯字測試市場') || '|' || public.normalize_zh('臺中市東區測試路10號'),
    'search_norm 跟著名稱與地址';
  v_audit := vltest.last_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['address', 'manager_org', 'name', 'version'], '稽核只記改了的欄位：' || v_keys::text;

  -- 連按兩次（舊版本號）、同樣內容再送一次（新版本號）
  perform vltest.expect_typo_error(m, 1, v_res - array['id', 'short_id', 'version', 'venue_kind', 'legal_basis', 'website_url',
    'social_url', 'contact_phone', 'status', 'district_code', 'district_name', 'source_id', 'verification_level',
    'verified_at'],
    'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_typo_error(m, 2, v_res - array['id', 'short_id', 'version', 'venue_kind', 'legal_basis', 'website_url',
    'social_url', 'contact_phone', 'status', 'district_code', 'district_name', 'source_id', 'verification_level',
    'verified_at'],
    'PT400', '內容和原本一樣%', '改好之後內容一樣');

  -- 別區有同名的場地可以
  v_res := public.admin_fix_venue_typo(m, 2, vltest.body('改錯字跨區同名',
    '{"address":"臺中市東區測試路10號","manager_org":"測試管理委員會（改）"}'));
  assert v_res ->> 'name' = '改錯字跨區同名' and (v_res ->> 'version')::int = 3, '別區同名可以';

  -- admin_update_venue 不受影響：用確認方式修改，確認時間才換成現在
  v_res := public.admin_update_venue(m, 3, pg_catalog.jsonb_build_object(
    'name', '改錯字跨區同名', 'venue_kind', 'public_market', 'legal_basis', 'public_market',
    'address', '臺中市東區測試路10號', 'manager_org', '新自治會', 'website_url', 'https://typo.example.tw',
    'social_url', 'https://www.facebook.com/typo'), 'phone', null);
  assert (v_res ->> 'verified_at')::timestamptz = pg_catalog.now() and v_res ->> 'verification_level' = 'staff_verified'
     and vltest.n_sources() = v_n + 1, '用確認方式修改：確認時間＝現在、依確認方式換來源';
end
$$;

do $$
declare
  v_change jsonb;
  v_ver int := vltest.ver('each');
  v_res jsonb;
  v_src_before uuid;
begin
  -- 只改其中一欄都算有改，而且來源、確認時間都不動
  foreach v_change in array array[
    '{"name":"改錯字逐欄（一）"}', '{"address":"臺中市東區測試路1號之1"}', '{"manager_org":"測試管理委員會（二）"}'
  ]::jsonb[] loop
    v_src_before := (vltest.row_of('public.venues', vltest.v('each')) ->> 'source_id')::uuid;
    v_res := public.admin_fix_venue_typo(vltest.v('each'), v_ver,
      pg_catalog.jsonb_build_object(
        'name', vltest.row_of('public.venues', vltest.v('each')) ->> 'name',
        'address', vltest.row_of('public.venues', vltest.v('each')) ->> 'address',
        'manager_org', vltest.row_of('public.venues', vltest.v('each')) ->> 'manager_org') || v_change);
    assert (v_res ->> 'version')::int = v_ver + 1, '只改一欄也算有改：' || v_change::text;
    assert (v_res ->> 'source_id')::uuid = v_src_before and v_res ->> 'verification_level' = 'official_confirmed',
      '只改一欄：來源與可信度不變：' || v_change::text;
    v_ver := v_ver + 1;
  end loop;

  -- 上限剛好可以（名稱前後的空白不算字數）
  v_res := public.admin_fix_venue_typo(vltest.v('limits'), vltest.ver('limits'), pg_catalog.jsonb_build_object(
    'name', ' ' || pg_catalog.repeat('攤', 100) || ' ', 'address', pg_catalog.repeat('址', 200),
    'manager_org', pg_catalog.repeat('單', 100)));
  assert pg_catalog.char_length(v_res ->> 'name') = 100 and pg_catalog.char_length(v_res ->> 'address') = 200
     and pg_catalog.char_length(v_res ->> 'manager_org') = 100, '名稱 100、地址 200、管理單位 100 字剛好可以';

  -- 草稿、暫停營業、已結束營業都可以改錯字（狀態、合法性不變）
  v_res := public.admin_fix_venue_typo(vltest.v('draft'), vltest.ver('draft'), vltest.body('改錯字草稿（新）'));
  assert v_res ->> 'status' = 'draft' and v_res ->> 'legal_basis' = 'unknown', '草稿可以改錯字';
  v_res := public.admin_fix_venue_typo(vltest.v('closed'), vltest.ver('closed'), vltest.body('改錯字暫停營業（新）'));
  assert v_res ->> 'name' = '改錯字暫停營業（新）' and v_res ->> 'status' = 'temporarily_closed', '暫停營業可以改錯字';
  v_res := public.admin_fix_venue_typo(vltest.v('closed2'), vltest.ver('closed2'), vltest.body('改錯字已結束營業（新）'));
  assert v_res ->> 'status' = 'permanently_closed', '已結束營業可以改錯字';

  -- 沒有地址、管理單位的場地只改名稱可以
  v_res := public.admin_fix_venue_typo(vltest.v('empty'), vltest.ver('empty'),
    '{"name":"改錯字沒有地址（新）","address":null,"manager_org":""}');
  assert v_res ->> 'name' = '改錯字沒有地址（新）' and v_res -> 'address' = 'null'::jsonb
     and v_res -> 'manager_org' = 'null'::jsonb, '沒有的欄位維持 null';

  -- 只有空白的管理單位：維持沒有（送 null）可以改名稱，存成 null
  v_res := public.admin_fix_venue_typo(vltest.v('ws_org'), vltest.ver('ws_org'),
    vltest.body('改錯字空白單位（新）', '{"manager_org":null}'));
  assert v_res ->> 'name' = '改錯字空白單位（新）' and v_res -> 'manager_org' = 'null'::jsonb, '只有空白的管理單位存成 null';

  -- 沒有來源、沒確認過的舊資料：回傳的來源與確認時間是 null、可信度還是未驗證；其他欄位一起去掉頭尾空白
  v_res := public.admin_fix_venue_typo(vltest.v('legacy'), vltest.ver('legacy'),
    '{"name":"改錯字匯入舊資料（新）","address":null,"manager_org":"舊單位"}');
  assert v_res -> 'source_id' = 'null'::jsonb and v_res -> 'verified_at' = 'null'::jsonb
     and v_res ->> 'verification_level' = 'unverified', '舊資料：來源、確認時間維持 null，可信度維持未驗證';
  assert v_res ->> 'manager_org' = '舊單位' and v_res -> 'address' = 'null'::jsonb, '舊資料的頭尾空白一起整理掉，只有空白的地址存成 null';
end
$$;
reset role;

-- anon：已發佈場地改過的名稱看得到
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select v.name from public.venues v where v.id = vltest.v('limits')) = pg_catalog.repeat('攤', 100),
    'anon 看得到已發佈場地改過的名稱';
end
$$;
reset role;

rollback;
\o
