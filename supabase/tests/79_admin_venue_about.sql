-- =====================================================================
-- 測試 79：App 內「別名與簡介」（20261204000007）admin_update_venue_about
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）；
--       private.clean_alias_list 誰都不能直接呼叫
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入：缺 id、缺版本號（null、0）、別名清單是 null、多維陣列、送進來超過 200 個、
--       有 null、整理後超過 20 個、有逗號／頓號／分號（半形與全形）／全形逗號／換行／tab、101 字；簡介 1001 字；
--       檢查的先後順序
--     - PT404：場地不存在、已刪除、已合併（找不到在版本號之前）；PT409：版本號不符（含連按兩次）
--     - 內容和原本一樣 → PT400（頭尾空白、全形空白、空的與重複的別名、舊資料的頭尾空白與重複別名都不算差別）
--     - 成功：別名整理後寫入（去頭尾空白、拿掉空的、重複的留第一個、順序照送來的）、簡介去頭尾空白（中間換行保留）、
--       版本號＋1；來源、可信度、確認時間、名稱、地址、狀態、位置、電話都不變；沒有新來源；search_norm 跟著別名；
--       稽核記到管理員、只記改了的欄位；連按兩次 PT409、改好之後同樣內容 PT400；只改別名、只改簡介、別名換順序都算有改；
--       清空（空清單＋null）；20 個 100 字的別名＋1000 字的簡介剛好可以；21 個但有重複（整理後 20 個）可以；
--       草稿、暫停營業、已歇業都可以改（狀態不變）；沒有來源、沒確認過的舊資料回傳的來源與確認時間是 null
--     - 公開端：anon 用新別名搜得到已發佈的場地（search_venues）、看得到新簡介；草稿搜不到
--     - 之後用「修改基本資料」（admin_update_venue）或「只改錯字」改別的欄位，別名與簡介不會被洗掉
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
  select s.id from public.data_sources s where s.title = '別名簡介測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.about_' || p_key)::uuid
$$;
-- 建一個場地（東區；類型公有市場；確認時間 200 天前、官方確認；別名一個、簡介一段）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status, p_legal public.legal_basis)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, aliases, description, location, location_method, status, legal_basis, venue_kind,
                             address, manager_org, contact_phone, website_url, source_id, verification_level, verified_at)
  values (p_name, array['原本的別名'], '原本的簡介', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', p_status, p_legal,
          'public_market', '臺中市東區別名路1號', '別名測試管理委員會', '04-2222-3333', 'https://about.example.tw',
          vltest.src(), 'official_confirmed', pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.about_' || p_key, v::text, true);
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
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_about_error(p_id uuid, p_version int, p_aliases text[], p_description text,
                                          p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_update_venue_about(p_id, p_version, p_aliases, p_description);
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
-- n 個不同的別名（「別名01」…），每個補到 p_len 字
create function vltest.many(p_n int, p_len int default 4) returns text[] language sql immutable as $$
  select array(select pg_catalog.rpad('別名' || pg_catalog.lpad(i::text, 2, '0'), p_len, '名')
                 from pg_catalog.generate_series(1, p_n) as i order by i)
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（都在東區）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '別名簡介測試來源');
do $$
begin
  perform vltest.mk_venue('main', '別名簡介測試市場', 'published', 'public_market');
  perform vltest.mk_venue('draft', '別名簡介草稿', 'draft', 'unknown');
  perform vltest.mk_venue('closed', '別名簡介暫停營業', 'temporarily_closed', 'public_market');
  perform vltest.mk_venue('closed2', '別名簡介已歇業', 'permanently_closed', 'public_market');
  perform vltest.mk_venue('deleted', '別名簡介已刪除', 'draft', 'public_market');
  perform vltest.mk_venue('merge_target', '別名簡介合併目標', 'published', 'public_market');
  perform vltest.mk_venue('merged', '別名簡介已合併', 'draft', 'public_market');
  perform vltest.mk_venue('legacy', '別名簡介匯入舊資料', 'published', 'public_market');
  perform vltest.mk_venue('limits', '別名簡介上限', 'published', 'public_market');
  perform vltest.mk_venue('later', '別名簡介之後改別的', 'published', 'public_market');
end
$$;
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');
-- 匯入的舊資料：沒有來源、沒確認過；別名有頭尾空白、空的、重複的；簡介頭尾有全形空白
update public.venues
   set aliases = array[' 舊別名甲 ', '', '舊別名乙', E'舊別名甲　', '  '], description = E'　舊的簡介 ',
       source_id = null, verification_level = 'unverified', verified_at = null
 where id = vltest.v('legacy');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_update_venue_about(uuid,integer,text[],text)'::regprocedure;
  v_clean constant regprocedure := 'private.clean_alias_list(text[])'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_update_venue_about 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn),
    'admin_update_venue_about 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可改別名與簡介';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
  assert not has_function_privilege('anon', v_clean, 'execute')
     and not has_function_privilege('authenticated', v_clean, 'execute'), 'private.clean_alias_list 不開放直接呼叫';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_clean),
    'private.clean_alias_list 固定 search_path';
  -- 整理規則本身
  assert private.clean_alias_list(array[E' 甲　', '', '乙', '甲', E'\t', '丙']) = array['甲', '乙', '丙'],
    'clean_alias_list：去頭尾空白、拿掉空的、重複的留第一個、順序不變';
  assert private.clean_alias_list('{}') = '{}'::text[] and private.clean_alias_list(null) = '{}'::text[],
    'clean_alias_list：空清單、null 都是空清單';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_update_venue_about(%L, 1, %L, %L)',
    vltest.v('main'), array['新別名'], '新簡介'), '42501', 'anon 改別名與簡介');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_about_error(vltest.v('main'), 1, array['新別名'], '新簡介', 'PT403', '%管理員%', '一般帳號');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_about_error(vltest.v('main'), 1, array['新別名'], '新簡介', 'PT403', '%管理員%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_about_error(vltest.v('main'), 1, array['新別名'], '新簡介', 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤、找不到、衝突、內容沒改（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  m constant uuid := vltest.v('main');
  a constant text[] := array['別名測試商圈'];  -- 有改的別名
  x constant uuid := pg_catalog.gen_random_uuid();
  v_sep text;
begin
  -- 缺 id、缺版本號
  perform vltest.expect_about_error(null, 1, a, null, 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_about_error(m, null, a, null, 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_about_error(m, 0, a, null, 'PT400', '缺少版本號（請重新整理後再修改）', '版本號 0');

  -- 別名清單的形狀
  perform vltest.expect_about_error(m, 1, null, '新簡介', 'PT400', '缺少別名清單（沒有別名請送空的清單）', '別名清單是 null');
  perform vltest.expect_about_error(m, 1, '{{甲,乙},{丙,丁}}'::text[], null, 'PT400', '別名清單要是一層的文字清單', '多維陣列');
  perform vltest.expect_about_error(m, 1, array_fill('重複'::text, array[201]), null, 'PT400', '別名最多 20 個',
    '送進來 201 個（還沒整理就擋）');
  perform vltest.expect_about_error(m, 1, array['甲', null, '乙'], null, 'PT400', '別名不能是空值', '陣列裡有 null');

  -- 整理之後的別名
  perform vltest.expect_about_error(m, 1, vltest.many(21), null, 'PT400', '別名最多 20 個', '21 個不同的別名');
  foreach v_sep in array array[',', '、', ';', '；', '，', E'\n', E'\r', E'\t'] loop
    perform vltest.expect_about_error(m, 1, array['逢甲' || v_sep || '商圈'], null, 'PT400',
      '別名不能有逗號、頓號、分號或換行（一個別名一行）', '別名裡有分隔符號：' || pg_catalog.to_jsonb(v_sep)::text);
  end loop;
  perform vltest.expect_about_error(m, 1, array[pg_catalog.repeat('名', 101)], null, 'PT400', '每個別名不能超過 100 字',
    '別名 101 字');
  -- 簡介
  perform vltest.expect_about_error(m, 1, a, pg_catalog.repeat('介', 1001), 'PT400', '簡介最多 1000 字', '簡介 1001 字');

  -- 先後順序：id → 版本號 → 別名 null → 多維 → 送來的個數 → null 元素 → 整理後個數 → 分隔符號 → 字數 → 簡介
  --          → 找場地 → 版本號 → 內容沒改
  perform vltest.expect_about_error(null, null, null, null, 'PT400', '缺少場地 id', '順序：id 最先');
  perform vltest.expect_about_error(m, null, null, null, 'PT400', '缺少版本號%', '順序：版本號在別名之前');
  perform vltest.expect_about_error(m, 1, '{{甲,null},{丙,丁}}'::text[], null, 'PT400', '別名清單要是一層的文字清單',
    '順序：多維在 null 元素之前');
  perform vltest.expect_about_error(m, 1, array_append(array_fill('重複'::text, array[201]), null), null, 'PT400',
    '別名最多 20 個', '順序：送來的個數在 null 元素之前');
  perform vltest.expect_about_error(m, 1, vltest.many(21) || array[null::text], null, 'PT400', '別名不能是空值',
    '順序：null 元素在整理後個數之前');
  perform vltest.expect_about_error(m, 1, vltest.many(20) || array['甲,乙'], null, 'PT400', '別名最多 20 個',
    '順序：整理後個數在分隔符號之前');
  perform vltest.expect_about_error(m, 1, array[pg_catalog.repeat('名', 101) || ','], null, 'PT400', '別名不能有逗號%',
    '順序：分隔符號在字數之前');
  perform vltest.expect_about_error(m, 1, array[pg_catalog.repeat('名', 101)], pg_catalog.repeat('介', 1001), 'PT400',
    '每個別名不能超過 100 字', '順序：別名在簡介之前');
  perform vltest.expect_about_error(x, 1, a, pg_catalog.repeat('介', 1001), 'PT400', '簡介最多 1000 字',
    '順序：簡介在找場地之前');
  perform vltest.expect_about_error(x, 1, a, null, 'PT404', '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_about_error(vltest.v('deleted'), 99, a, null, 'PT404', '找不到這個場地%',
    '場地已刪除（順序：找不到在版本號之前）');
  perform vltest.expect_about_error(vltest.v('merged'), vltest.ver('merged'), a, null, 'PT404', '找不到這個場地%', '場地已合併');
  perform vltest.expect_about_error(m, 2, array['原本的別名'], '原本的簡介', 'PT409', '這個場地在你打開之後被改過了%',
    '順序：版本號在內容沒改之前');
  perform vltest.expect_about_error(m, 2, a, null, 'PT409',
    '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改', '版本號不符');

  -- 內容和原本一樣（頭尾空白、全形空白、空的與重複的別名都不算差別）
  perform vltest.expect_about_error(m, 1, array['原本的別名'], '原本的簡介', 'PT400', '內容和原本一樣，沒有要改的地方',
    '內容一樣');
  perform vltest.expect_about_error(m, 1, array[E'　原本的別名 ', '', '原本的別名', E'\t'], E' 原本的簡介　\n',
    'PT400', '內容和原本一樣%', '只差頭尾空白、空的與重複的別名');
  perform vltest.expect_about_error(vltest.v('legacy'), vltest.ver('legacy'), array['舊別名甲', '舊別名乙'], '舊的簡介',
    'PT400', '內容和原本一樣%', '舊資料的頭尾空白、空的與重複的別名不算差別');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：只改別名與簡介，來源、可信度、確認時間都不動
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
  v_res := public.admin_update_venue_about(m, 1,
    array[E'　別名測試商圈 ', '', '別名測試觀光夜市', '別名測試商圈', E'\t'],
    E'  第一行簡介。\n第二行：以小吃為主。　');
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id', '回傳場地 id 與代碼';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res -> 'aliases' = '["別名測試商圈", "別名測試觀光夜市"]'::jsonb,
    '別名去頭尾空白、拿掉空的、重複的留第一個、順序照送來的：' || (v_res -> 'aliases')::text;
  assert v_res ->> 'description' = E'第一行簡介。\n第二行：以小吃為主。', '簡介去頭尾空白（含全形空白），中間換行保留';
  assert v_res ->> 'name' = '別名簡介測試市場' and v_res ->> 'status' = 'published', '名稱、狀態不變';
  assert v_res ->> 'source_id' = vltest.src()::text, '來源不變';
  assert v_res ->> 'verification_level' = 'official_confirmed', '可信度不變';
  assert (v_res ->> 'verified_at')::timestamptz = (v_before ->> 'verified_at')::timestamptz
     and (v_res ->> 'verified_at')::timestamptz < pg_catalog.now() - interval '199 days', '確認時間不變（還是 200 天前）';
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_row := vltest.row_of('public.venues', m);
  assert v_row -> 'aliases' = '["別名測試商圈", "別名測試觀光夜市"]'::jsonb
     and v_row ->> 'description' = E'第一行簡介。\n第二行：以小吃為主。', '寫入場地';
  assert v_row -> 'source_id' = v_before -> 'source_id' and v_row -> 'verification_level' = v_before -> 'verification_level'
     and v_row -> 'verified_at' = v_before -> 'verified_at', '資料表裡的來源、可信度、確認時間不變';
  assert v_row -> 'name' = v_before -> 'name' and v_row -> 'address' = v_before -> 'address'
     and v_row -> 'manager_org' = v_before -> 'manager_org' and v_row -> 'contact_phone' = v_before -> 'contact_phone'
     and v_row -> 'website_url' = v_before -> 'website_url' and v_row -> 'venue_kind' = v_before -> 'venue_kind'
     and v_row -> 'legal_basis' = v_before -> 'legal_basis', '名稱、地址、管理單位、電話、網址、類型、合法性不變';
  assert v_row -> 'location' = v_before -> 'location' and v_row -> 'district_code' = v_before -> 'district_code'
     and v_row -> 'status' = v_before -> 'status' and v_row -> 'is_demo' = v_before -> 'is_demo'
     and v_row -> 'needs_review' = v_before -> 'needs_review', '位置、行政區、狀態、示意旗標、位置要確認不變';
  assert v_row ->> 'search_norm' = public.normalize_zh('別名簡介測試市場') || '|' || public.normalize_zh('別名測試商圈')
       || '|' || public.normalize_zh('別名測試觀光夜市') || '|' || public.normalize_zh('臺中市東區別名路1號'),
    'search_norm 跟著別名：' || (v_row ->> 'search_norm');
  v_audit := vltest.last_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['aliases', 'description', 'version'], '稽核只記改了的欄位：' || v_keys::text;

  -- 連按兩次（舊版本號）、同樣內容再送一次（新版本號）
  perform vltest.expect_about_error(m, 1, array['別名測試商圈', '別名測試觀光夜市'], E'第一行簡介。\n第二行：以小吃為主。',
    'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_about_error(m, 2, array['別名測試商圈', '別名測試觀光夜市'], E'第一行簡介。\n第二行：以小吃為主。',
    'PT400', '內容和原本一樣%', '改好之後內容一樣');

  -- 別名換順序算有改
  v_res := public.admin_update_venue_about(m, 2, array['別名測試觀光夜市', '別名測試商圈'], E'第一行簡介。\n第二行：以小吃為主。');
  assert (v_res ->> 'version')::int = 3 and v_res -> 'aliases' = '["別名測試觀光夜市", "別名測試商圈"]'::jsonb, '換順序算有改';
  -- 只改簡介
  v_res := public.admin_update_venue_about(m, 3, array['別名測試觀光夜市', '別名測試商圈'], '只改簡介');
  assert (v_res ->> 'version')::int = 4 and v_res ->> 'description' = '只改簡介'
     and v_res -> 'aliases' = '["別名測試觀光夜市", "別名測試商圈"]'::jsonb, '只改簡介';
  -- 只改別名（加一個）
  v_res := public.admin_update_venue_about(m, 4, array['別名測試觀光夜市', '別名測試商圈', '別名測試第三個'], '只改簡介');
  assert (v_res ->> 'version')::int = 5 and pg_catalog.jsonb_array_length(v_res -> 'aliases') = 3, '只改別名';
end
$$;

do $$
declare
  v_res jsonb;
begin
  -- 上限剛好可以：20 個 100 字的別名、1000 字的簡介（頭尾空白不算字數）
  v_res := public.admin_update_venue_about(vltest.v('limits'), vltest.ver('limits'), vltest.many(20, 100),
    ' ' || pg_catalog.repeat('介', 1000) || ' ');
  assert pg_catalog.jsonb_array_length(v_res -> 'aliases') = 20
     and pg_catalog.char_length(v_res -> 'aliases' ->> 19) = 100
     and pg_catalog.char_length(v_res ->> 'description') = 1000, '20 個 100 字的別名、1000 字的簡介剛好可以';
  -- 21 個但有一個重複：整理後 20 個，可以
  v_res := public.admin_update_venue_about(vltest.v('limits'), vltest.ver('limits'), vltest.many(20) || array['別名01'],
    '整理後 20 個');
  assert pg_catalog.jsonb_array_length(v_res -> 'aliases') = 20, '21 個但有重複（整理後 20 個）可以';
  -- 清空：空清單＋null／只有空白的簡介
  v_res := public.admin_update_venue_about(vltest.v('limits'), vltest.ver('limits'), '{}', E'　 ');
  assert v_res -> 'aliases' = '[]'::jsonb and v_res -> 'description' = 'null'::jsonb, '清空別名與簡介';
  assert (vltest.row_of('public.venues', vltest.v('limits')) -> 'aliases') = '[]'::jsonb
     and (vltest.row_of('public.venues', vltest.v('limits')) -> 'description') = 'null'::jsonb, '資料表裡清空';
  perform vltest.expect_about_error(vltest.v('limits'), vltest.ver('limits'), '{}', null, 'PT400', '內容和原本一樣%',
    '已經清空再清一次');

  -- 草稿、暫停營業、已歇業都可以改（狀態不變）
  v_res := public.admin_update_venue_about(vltest.v('draft'), vltest.ver('draft'), array['草稿的別名'], null);
  assert v_res ->> 'status' = 'draft' and v_res -> 'aliases' = '["草稿的別名"]'::jsonb, '草稿可以改';
  v_res := public.admin_update_venue_about(vltest.v('closed'), vltest.ver('closed'), '{}', '整修中');
  assert v_res ->> 'status' = 'temporarily_closed' and v_res ->> 'description' = '整修中', '暫停營業可以改';
  v_res := public.admin_update_venue_about(vltest.v('closed2'), vltest.ver('closed2'), array['已歇業的別名'], '原本的簡介');
  assert v_res ->> 'status' = 'permanently_closed', '已歇業可以改';

  -- 沒有來源、沒確認過的舊資料：來源與確認時間維持 null、可信度維持未驗證；舊的別名一起整理掉
  v_res := public.admin_update_venue_about(vltest.v('legacy'), vltest.ver('legacy'), array['舊別名甲', '舊別名乙', '舊別名丙'],
    '舊的簡介');
  assert v_res -> 'source_id' = 'null'::jsonb and v_res -> 'verified_at' = 'null'::jsonb
     and v_res ->> 'verification_level' = 'unverified', '舊資料：來源、確認時間維持 null，可信度維持未驗證';
  assert v_res -> 'aliases' = '["舊別名甲", "舊別名乙", "舊別名丙"]'::jsonb and v_res ->> 'description' = '舊的簡介',
    '舊資料的別名與簡介整理後寫入';

  -- 之後改別的欄位，別名與簡介不會被洗掉：查證後修改（admin_update_venue）、只改錯字（admin_fix_venue_typo）
  v_res := public.admin_update_venue_about(vltest.v('later'), vltest.ver('later'), array['之後的別名'], '之後的簡介');
  v_res := public.admin_update_venue(vltest.v('later'), vltest.ver('later'), pg_catalog.jsonb_build_object(
    'name', '別名簡介之後改別的', 'venue_kind', 'public_market', 'legal_basis', 'public_market',
    'address', '臺中市東區別名路2號', 'manager_org', '別名測試管理委員會', 'website_url', 'https://about.example.tw',
    'social_url', null), 'phone', null);
  v_res := public.admin_fix_venue_typo(vltest.v('later'), vltest.ver('later'), pg_catalog.jsonb_build_object(
    'name', '別名簡介之後改別的（改）', 'address', '臺中市東區別名路2號', 'manager_org', '別名測試管理委員會'));
  assert (vltest.row_of('public.venues', vltest.v('later')) -> 'aliases') = '["之後的別名"]'::jsonb
     and vltest.row_of('public.venues', vltest.v('later')) ->> 'description' = '之後的簡介',
    '修改基本資料、只改錯字都不會洗掉別名與簡介';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：新別名搜得到已發佈的場地、看得到新簡介；草稿搜不到
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert exists (select 1 from public.search_venues('別名測試第三個') s where s.id = vltest.v('main')),
    'anon 用新別名搜得到已發佈的場地';
  assert exists (select 1 from public.search_venues('別名測試觀光夜市') s where s.id = vltest.v('main')),
    'anon 用另一個新別名也搜得到';
  assert not exists (select 1 from public.search_venues('原本的別名') s where s.id = vltest.v('main')),
    '換掉的舊別名搜不到這個場地';
  assert not exists (select 1 from public.search_venues('草稿的別名') s where s.id = vltest.v('draft')),
    '草稿的別名搜不到（草稿不公開）';
  assert (select v.description from public.venues v where v.id = vltest.v('main')) = '只改簡介',
    'anon 看得到已發佈場地的新簡介';
end
$$;
reset role;

rollback;
\o
