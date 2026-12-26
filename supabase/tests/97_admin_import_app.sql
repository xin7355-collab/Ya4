-- =====================================================================
-- 測試 97：App 內 CSV 匯入（20261203000014）
--   admin_start_import：同一交易建立資料來源與匯入批次
--     - 結構：三支新 RPC 都是 SECURITY DEFINER、固定 search_path；anon 不能執行
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入：資料類型、檔名（長度、控制字元）、來源（不是物件、多的鍵、不是文字、
--       類型、名稱、發布單位、政府開放資料缺發布機關或網址、官方網站缺網址、網址規則）
--     - 新聞報導（20261226000009）：場地清單不能用（場地要有政府、管理或主辦單位的資料）；營業時段、攤位費可以，
--       但要寫是哪一家媒體、附網址 → 否則 PT400；成功時 fact_only、沒有出處文字、不能再散布
--     - 成功：政府開放資料＝ogdl_tw_v1＋出處文字＋可再散布；其他＝fact_only、沒有出處文字；
--       去頭尾空白（含全形）、空的發布單位與檔名存 null；批次 uploaded、owns_source、上傳者
--   admin_list_import_batches：新到舊、筆數上限（取最新的）、即時列數（新增／略過／有問題／還沒處理，
--     不讀批次上存的統計）、來源名稱、不回傳上傳者
--   admin_cancel_import_batch：
--     - 還沒處理過任何一列 → 批次與列刪掉、自己建的來源刪掉；外部來源、還有資料用到的來源留著
--     - 只處理過錯誤列（沒有新增任何資料）也算沒處理過 → 刪掉
--     - 套用到一半 → 剩下的列標成略過、批次結束（applied）、從列重算批次統計；已新增的場地留著
--     - 已結束 → PT409；不存在、已放棄 → PT404；缺 id → PT400
--   admin_apply_import_batch（換掉的版本）：
--     - 場地文字欄位：去頭尾空白（含全形）、名稱／地址／管理單位／簡介／電話上限、網址規則、別名拆開去重複、
--       別名個數與長度、不是文字 → 中文的錯誤列；空的欄位不寫
--     - 同一區已有同名場地（150 公尺外）→ 中文錯誤列＋既有場地（不指到已合併的場地）；
--       疑似重複（150 公尺內）的說明是中文、有代碼
--     - 匯入的場地：草稿、待驗證、來源＝批次的來源、定位方式 import
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀 private 與整列
create function vltest.imp_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'batches', (select pg_catalog.count(*) from private.import_batches),
    'rows', (select pg_catalog.count(*) from private.import_rows),
    'venues', (select pg_catalog.count(*) from public.venues))
$$;
create function vltest.batch_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(b) from private.import_batches b where b.id = p_id
$$;
create function vltest.source_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
create function vltest.import_row(p_batch uuid, p_row_no int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(r) from private.import_rows r where r.batch_id = p_batch and r.row_no = p_row_no
$$;
create function vltest.venue_by_name(p_name text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.name = p_name and v.deleted_at is null
$$;
create function vltest.venue_in(p_name text, p_district text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v
  where v.name = p_name and v.district_code = p_district and v.deleted_at is null
$$;
create function vltest.n_rows(p_batch uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from private.import_rows r where r.batch_id = p_batch
$$;
-- 預期失敗：錯誤碼、訊息，並確認資料來源、批次、列、場地都沒變
create function vltest.expect_imp_error(p_sql text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.imp_state();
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
    if vltest.imp_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
create function vltest.start_sql(p_entity text, p_file text, p_source jsonb) returns text
language sql immutable as $$
  select pg_catalog.format('select public.admin_start_import(%L, %L, %L::jsonb)', p_entity, p_file, p_source)
$$;
-- 同一個交易裡 now() 都一樣：排序測試要自己把建立時間錯開
create function vltest.set_batch_created(p_id uuid, p_at timestamptz) returns void
language sql security definer set search_path = '' as $$
  update private.import_batches set created_at = p_at where id = p_id
$$;
-- 讓某個場地用到某個來源（模擬來源已經有資料在用）
create function vltest.use_source(p_venue uuid, p_source uuid) returns void
language sql security definer set search_path = '' as $$
  update public.venues set source_id = p_source where id = p_venue
$$;
-- 批次上存的列數只是快取（admin_import_rows／套用時才更新）：故意改成錯的，確認列表不讀它、放棄時會重算
create function vltest.set_batch_counts(p_id uuid, p_total int, p_applied int, p_errors int) returns void
language sql security definer set search_path = '' as $$
  update private.import_batches set total_rows = p_total, applied_rows = p_applied, error_rows = p_errors where id = p_id
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- 既有場地：東區（120.69703, 24.13733）的「匯入同名測試市場」，給同區同名與疑似重複用
insert into public.data_sources (id, kind, title) values ('33333333-0000-4000-8000-0000000000a1', 'field_visit', '匯入 App 測試既有來源');
-- Dashboard 預先建好、還沒有資料用到的外部來源（放棄批次時不能刪）
insert into public.data_sources (id, kind, title) values ('33333333-0000-4000-8000-0000000000a2', 'gov_open_data', '匯入 App 測試外部來源');
insert into public.venues (id, name, location, location_method, status, legal_basis, venue_kind, source_id)
values ('97000000-0000-4000-8000-000000000001', '匯入同名測試市場', 'SRID=4326;POINT(120.69703 24.13733)', 'pin',
        'published', 'public_market', 'public_market', '33333333-0000-4000-8000-0000000000a1');
-- 已合併到上面那個場地的同名場地：離第 3 列約 200 公尺（150 公尺外，比既有場地近）。
-- 唯一索引不含已合併的場地，所以同區同名時要指到上面那個，不能指到它
insert into public.venues (id, name, location, location_method, status, legal_basis, venue_kind, source_id, merged_into_id)
values ('97000000-0000-4000-8000-000000000002', '匯入同名測試市場', 'SRID=4326;POINT(120.6995 24.1413)', 'pin',
        'merged', 'public_market', 'public_market', '33333333-0000-4000-8000-0000000000a1',
        '97000000-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------
-- 結構
-- ---------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array['admin_start_import', 'admin_list_import_batches', 'admin_cancel_import_batch', 'admin_apply_import_batch']
  loop
    assert (select p.prosecdef from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = f), f || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = f), f || ' 固定 search_path';
    assert not has_function_privilege('anon', (select p.oid from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = f), 'execute'), f || ' anon 不能執行';
    assert has_function_privilege('authenticated', (select p.oid from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = f), 'execute'), f || ' authenticated 可以呼叫';
  end loop;
  assert not has_function_privilege('authenticated', 'private.import_clean_venue(jsonb)', 'execute'), '檢查函式不對外';
end
$$;

-- ---------------------------------------------------------------------
-- 權限
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x"}'), '42501', 'anon 建立匯入');
  perform vltest.expect_error('select public.admin_list_import_batches(10)', '42501', 'anon 列出匯入');
  perform vltest.expect_error('select public.admin_cancel_import_batch(gen_random_uuid())', '42501', 'anon 放棄匯入');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x"}'),
    'PT403', '需要管理員權限%', '一般帳號建立匯入');
  perform vltest.expect_imp_error('select public.admin_list_import_batches(10)', 'PT403', '需要管理員權限%', '一般帳號列出匯入');
  perform vltest.expect_imp_error('select public.admin_cancel_import_batch(gen_random_uuid())', 'PT403', '需要管理員權限%', '一般帳號放棄匯入');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x"}'),
    'PT403', '需要管理員權限%', '審核員建立匯入');
  perform vltest.expect_imp_error('select public.admin_list_import_batches(10)', 'PT403', '需要管理員權限%', '審核員列出匯入');
  perform vltest.expect_imp_error('select public.admin_cancel_import_batch(gen_random_uuid())', 'PT403', '需要管理員權限%', '審核員放棄匯入');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x"}'),
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員建立匯入');
  perform vltest.expect_imp_error('select public.admin_list_import_batches(10)', 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員列出');
  perform vltest.expect_imp_error('select public.admin_cancel_import_batch(gen_random_uuid())', 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員放棄');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：建立匯入的參數錯誤
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  ok constant jsonb := '{"kind":"other","title":"自己整理的名單"}';
begin
  perform vltest.expect_imp_error(vltest.start_sql(null, 'a.csv', ok), 'PT400', '資料類型只能是%', '缺資料類型');
  perform vltest.expect_imp_error(vltest.start_sql('recruitments', 'a.csv', ok), 'PT400', '資料類型只能是%', '不支援的資料類型');
  perform vltest.expect_imp_error(vltest.start_sql('venues', repeat('檔', 201), ok), 'PT400', '檔名不能超過 200 字%', '檔名 201 字');
  perform vltest.expect_imp_error(vltest.start_sql('venues', E'a\nb.csv', ok), 'PT400', '檔名不能超過 200 字%', '檔名有換行');
  perform vltest.expect_imp_error(format('select public.admin_start_import(%L, %L, null)', 'venues', 'a.csv'),
    'PT400', '缺少資料來源', '缺來源');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '["other"]'), 'PT400', '缺少資料來源', '來源不是物件');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x","license":"cc_by"}'),
    'PT400', '資料來源不收這些欄位：license', '來源不能自己選授權');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":123}'),
    'PT400', '資料來源的欄位都要是文字', '名稱是數字');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":{"zh":"x"}}'),
    'PT400', '資料來源的欄位都要是文字', '名稱是物件');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"phone_call","title":"x"}'),
    'PT400', '資料來源只能是%', '電話不是匯入的來源');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"title":"x"}'), 'PT400', '資料來源只能是%', '缺來源類型');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other"}'), 'PT400', '請填資料名稱%', '缺名稱');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', jsonb_build_object('kind', 'other', 'title', E' 　 ')),
    'PT400', '請填資料名稱%', '名稱只有空白（含全形）');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', jsonb_build_object('kind', 'other', 'title', repeat('名', 201))),
    'PT400', '資料名稱不能超過 200 字%', '名稱 201 字');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', jsonb_build_object('kind', 'other', 'title', E'第一行\n第二行')),
    'PT400', '資料名稱不能超過 200 字%', '名稱有換行');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv',
      jsonb_build_object('kind', 'other', 'title', 'x', 'publisher', repeat('單', 101))),
    'PT400', '發布單位不能超過 100 字%', '發布單位 101 字');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv',
      jsonb_build_object('kind', 'other', 'title', 'x', 'publisher', E'a\tb')),
    'PT400', '發布單位不能超過 100 字%', '發布單位有 tab');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv',
      '{"kind":"gov_open_data","title":"公有市場一覽","url":"https://data.gov.tw/dataset/1"}'),
    'PT400', '政府開放資料要填發布機關%', '政府開放資料缺發布機關');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv',
      '{"kind":"gov_open_data","title":"公有市場一覽","publisher":"臺中市政府"}'),
    'PT400', '政府開放資料與官方網站要附上網址', '政府開放資料缺網址');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"official_site","title":"市場官網"}'),
    'PT400', '政府開放資料與官方網站要附上網址', '官方網站缺網址');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x","url":"http://example.com"}'),
    'PT400', '網址要以 https:// 開頭%', 'http 網址');
  -- 新聞報導：場地清單不收（資料再完整都不行）；營業時段、攤位費要寫媒體、附網址
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv',
      '{"kind":"news","title":"市場租金報導","publisher":"測試日報","url":"https://news.example.org/rent/1"}'),
    'PT400', '新聞報導只能當營業時段、攤位費的來源%', '場地清單不能用新聞報導');
  perform vltest.expect_imp_error(vltest.start_sql('stall_fee_plans', 'a.csv',
      '{"kind":"news","title":"市場租金報導","url":"https://news.example.org/rent/1"}'),
    'PT400', '新聞報導要填是哪一家媒體%', '攤位費：新聞沒寫媒體');
  perform vltest.expect_imp_error(vltest.start_sql('venue_sessions', 'a.csv',
      jsonb_build_object('kind', 'news', 'title', '市場租金報導', 'publisher', E' 　', 'url', 'https://news.example.org/rent/1')),
    'PT400', '新聞報導要填是哪一家媒體%', '營業時段：媒體只有空白（含全形）');
  perform vltest.expect_imp_error(vltest.start_sql('stall_fee_plans', 'a.csv',
      '{"kind":"news","title":"市場租金報導","publisher":"測試日報"}'),
    'PT400', '新聞報導要附上那一篇的網址', '攤位費：新聞沒附網址');
  perform vltest.expect_imp_error(vltest.start_sql('venue_sessions', 'a.csv',
      '{"kind":"news","title":"市場租金報導","publisher":"測試日報","url":" "}'),
    'PT400', '新聞報導要附上那一篇的網址', '營業時段：新聞的網址只有空白');
  perform vltest.expect_imp_error(vltest.start_sql('stall_fee_plans', 'a.csv',
      '{"kind":"news","title":"市場租金報導","publisher":"測試日報","url":"http://news.example.org/rent/1"}'),
    'PT400', '網址要以 https:// 開頭%', '攤位費：新聞的網址是 http');
  perform vltest.expect_imp_error(vltest.start_sql('stall_fee_plans', 'a.csv',
      '{"kind":"official_social","title":"市場粉絲專頁","publisher":"測試市場","url":"https://social.example.org/1"}'),
    'PT400', '資料來源只能是%', '攤位費：社群貼文還是不收');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x","url":"https://a b.com"}'),
    'PT400', '網址要以 https:// 開頭%', '網址有空白');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv', '{"kind":"other","title":"x","url":"https://u:p@example.com"}'),
    'PT400', '網址要以 https:// 開頭%', '網址帶帳號密碼');
  perform vltest.expect_imp_error(vltest.start_sql('venues', 'a.csv',
      jsonb_build_object('kind', 'other', 'title', 'x', 'url', 'https://example.com/' || repeat('a', 2029))),
    'PT400', '網址要以 https:// 開頭%', '網址 2049 字');
end
$$;

-- ---------------------------------------------------------------------
-- 建立匯入：成功
-- ---------------------------------------------------------------------
do $$
declare
  v_res jsonb;
  v_src jsonb;
  v_b jsonb;
  v_type text;
  v_before jsonb := vltest.imp_state();
begin
  -- 政府開放資料：授權、出處文字、可再散布；去頭尾空白（含全形）
  v_res := public.admin_start_import('venues', E'　公有市場.csv ',
    jsonb_build_object('kind', 'gov_open_data', 'title', E' 臺中市公有零售市場一覽表　', 'publisher', '臺中市政府經濟發展局',
                       'url', ' https://opendata.taichung.gov.tw/dataset/1 '));
  assert (select array_agg(k order by k) from jsonb_object_keys(v_res) k)
         = array['batch_id', 'entity_type', 'file_name', 'source_id', 'status'], '回傳的鍵：' || v_res::text;
  assert v_res ->> 'entity_type' = 'venues' and v_res ->> 'file_name' = '公有市場.csv' and v_res ->> 'status' = 'uploaded',
    '回傳內容：' || v_res::text;
  v_src := vltest.source_row((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'gov_open_data' and v_src ->> 'title' = '臺中市公有零售市場一覽表'
     and v_src ->> 'publisher' = '臺中市政府經濟發展局' and v_src ->> 'url' = 'https://opendata.taichung.gov.tw/dataset/1',
    '來源內容：' || v_src::text;
  assert v_src ->> 'license' = 'ogdl_tw_v1' and (v_src ->> 'may_redistribute')::boolean
     and v_src ->> 'attribution_text' = '臺中市政府經濟發展局「臺中市公有零售市場一覽表」，依政府資料開放授權條款第1版提供'
     and v_src ->> 'retrieved_at' is not null and v_src ->> 'note' is null,
    '政府開放資料的授權與出處：' || v_src::text;
  v_b := vltest.batch_of((v_res ->> 'batch_id')::uuid);
  assert v_b ->> 'status' = 'uploaded' and v_b ->> 'entity_type' = 'venues' and (v_b ->> 'owns_source')::boolean
     and (v_b ->> 'source_id')::uuid = (v_res ->> 'source_id')::uuid and (v_b ->> 'uploaded_by')::uuid = vltest.admin_id()
     and (v_b ->> 'total_rows')::int = 0,
    '批次內容：' || v_b::text;
  assert vltest.imp_state() ->> 'sources' = ((v_before ->> 'sources')::int + 1)::text
     and vltest.imp_state() ->> 'batches' = ((v_before ->> 'batches')::int + 1)::text, '多一個來源、一個批次';
  perform set_config('vltest.imp_gov', v_res ->> 'batch_id', true);

  -- 自己整理：fact_only、沒有出處文字、不能再散布；空的發布單位、網址與檔名存 null
  v_res := public.admin_start_import('venues', E' 　 ',
    jsonb_build_object('kind', 'other', 'title', '電話問過的市場', 'publisher', E'　', 'url', ' '));
  v_src := vltest.source_row((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'other' and v_src ->> 'license' = 'fact_only' and not (v_src ->> 'may_redistribute')::boolean
     and v_src ->> 'attribution_text' is null and v_src ->> 'publisher' is null and v_src ->> 'url' is null,
    '自己整理的來源：' || v_src::text;
  assert v_res -> 'file_name' = 'null'::jsonb and vltest.batch_of((v_res ->> 'batch_id')::uuid) -> 'file_name' = 'null'::jsonb,
    '空白檔名存 null：' || v_res::text;
  perform set_config('vltest.imp_other', v_res ->> 'batch_id', true);

  -- 管理或主辦單位提供：不用網址；官方網站：有網址；其他資料類型
  v_res := public.admin_start_import('venue_sessions', 'b.csv', '{"kind":"organizer_notice","title":"自治會名單"}');
  assert vltest.source_row((v_res ->> 'source_id')::uuid) ->> 'kind' = 'organizer_notice'
     and vltest.source_row((v_res ->> 'source_id')::uuid) ->> 'license' = 'fact_only', '主辦單位名單';
  v_res := public.admin_start_import('stall_fee_plans', 'c.csv',
    '{"kind":"official_site","title":"市場官網","url":"https://market.example.com/fees"}');
  assert vltest.source_row((v_res ->> 'source_id')::uuid) ->> 'kind' = 'official_site'
     and vltest.batch_of((v_res ->> 'batch_id')::uuid) ->> 'entity_type' = 'stall_fee_plans', '官方網站、攤位費批次';
  perform set_config('vltest.imp_fee', v_res ->> 'batch_id', true);
  -- 新聞報導：攤位費、營業時段都可以；只引用事實（fact_only）、沒有出處文字、不能再散布；放棄時來源一起刪
  foreach v_type in array array['stall_fee_plans', 'venue_sessions'] loop
    v_res := public.admin_start_import(v_type, 'news.csv',
      jsonb_build_object('kind', 'news', 'title', ' 市場租金報導　', 'publisher', E'　測試日報 ', 'url', ' https://news.example.org/rent/1 '));
    v_src := vltest.source_row((v_res ->> 'source_id')::uuid);
    assert v_src ->> 'kind' = 'news' and v_src ->> 'title' = '市場租金報導' and v_src ->> 'publisher' = '測試日報'
       and v_src ->> 'url' = 'https://news.example.org/rent/1', v_type || ' 的新聞來源：' || v_src::text;
    assert v_src ->> 'license' = 'fact_only' and not (v_src ->> 'may_redistribute')::boolean
       and v_src ->> 'attribution_text' is null, v_type || ' 的新聞授權：' || v_src::text;
    assert vltest.batch_of((v_res ->> 'batch_id')::uuid) ->> 'entity_type' = v_type, v_type || ' 的批次';
    perform public.admin_cancel_import_batch((v_res ->> 'batch_id')::uuid);
    assert vltest.source_row((v_res ->> 'source_id')::uuid) is null, v_type || '：放棄後新聞來源也刪掉';
  end loop;
  -- 名稱剛好 200 字、發布單位 100 字、網址 2048 字
  v_res := public.admin_start_import('venues', repeat('檔', 200),
    jsonb_build_object('kind', 'other', 'title', repeat('名', 200), 'publisher', repeat('單', 100),
                       'url', 'https://example.com/' || repeat('a', 2028)));
  assert char_length(vltest.source_row((v_res ->> 'source_id')::uuid) ->> 'url') = 2048, '網址 2048 字可以';
  perform public.admin_cancel_import_batch((v_res ->> 'batch_id')::uuid);
end
$$;

-- ---------------------------------------------------------------------
-- 列出匯入
-- ---------------------------------------------------------------------
do $$
declare
  v_list jsonb;
  v_first jsonb;
begin
  perform vltest.expect_imp_error('select public.admin_list_import_batches(0)', 'PT400', '一次列 1–50 個批次', '0 筆');
  perform vltest.expect_imp_error('select public.admin_list_import_batches(51)', 'PT400', '一次列 1–50 個批次', '51 筆');
  perform vltest.expect_imp_error('select public.admin_list_import_batches(null)', 'PT400', '一次列 1–50 個批次', 'null 筆');

  -- 同一個交易的建立時間都一樣：把攤位費批次設成最新、政府開放資料的批次設成最舊
  perform vltest.set_batch_created(current_setting('vltest.imp_fee')::uuid, now() + interval '1 minute');
  perform vltest.set_batch_created(current_setting('vltest.imp_gov')::uuid, now() - interval '1 day');
  v_list := public.admin_list_import_batches(50);
  assert jsonb_array_length(v_list) >= 4, '至少 4 個批次：' || v_list::text;
  v_first := v_list -> 0;
  assert (v_first ->> 'id')::uuid = current_setting('vltest.imp_fee')::uuid and v_first ->> 'source_title' = '市場官網',
    '新到舊：' || v_first::text;
  assert (v_list -> (jsonb_array_length(v_list) - 1) ->> 'id')::uuid = current_setting('vltest.imp_gov')::uuid, '最舊的在最後';
  assert not exists (
    select 1 from jsonb_array_elements(v_list) with ordinality a(x, i)
    join jsonb_array_elements(v_list) with ordinality b(y, j) on j = i + 1
    where (a.x ->> 'created_at')::timestamptz < (b.y ->> 'created_at')::timestamptz), '依建立時間新到舊';
  assert (select array_agg(k order by k) from jsonb_object_keys(v_first) k)
         = array['applied_rows', 'created_at', 'entity_type', 'error_rows', 'file_name', 'id', 'pending_rows', 'skipped_rows',
                 'source_title', 'status', 'total_rows', 'updated_at'],
    '鍵（沒有上傳者）：' || v_first::text;
  assert jsonb_array_length(public.admin_list_import_batches(2)) = 2, '筆數上限';
  assert (public.admin_list_import_batches(1) -> 0 ->> 'id')::uuid = current_setting('vltest.imp_fee')::uuid,
    '只列 1 筆時是最新的那個';
end
$$;

-- ---------------------------------------------------------------------
-- 匯入場地（App 送的格式）：文字欄位檢查、同區同名、疑似重複、成功的列
-- ---------------------------------------------------------------------
do $$
declare
  v_b constant uuid := current_setting('vltest.imp_gov')::uuid;
  v_res jsonb;
  v_row jsonb;
  v_ven jsonb;
  v_item jsonb;
begin
  perform public.admin_import_rows(v_b, jsonb_build_array(
    -- 2：成功（去頭尾空白含全形、別名字串拆開去重複、網址去空白）
    jsonb_build_object('row_no', 2, 'raw', jsonb_build_object(
      'name', E'　匯入App測試第一市場 ', 'venue_kind', 'public_market', 'legal_basis', 'public_market',
      'address', E' 臺中市東區測試路1號　', 'manager_org', ' 第一市場自治會 ', 'aliases', '第一市場、一市, 第一市場；',
      'website_url', ' https://market1.example.com ', 'lng', 120.6995, 'lat', 24.1395)),
    -- 3：同一區（東區）已有同名場地，距離約 350 公尺（150 公尺外）；已合併的同名場地（約 200 公尺）不算
    jsonb_build_object('row_no', 3, 'raw', jsonb_build_object('name', ' 匯入同名測試市場', 'lng', 120.6995, 'lat', 24.1395)),
    -- 4：150 公尺內同名 → 疑似重複
    jsonb_build_object('row_no', 4, 'raw', jsonb_build_object('name', '匯入同名測試市場', 'lng', 120.6971, 'lat', 24.1374)),
    -- 5：地址 201 字
    jsonb_build_object('row_no', 5, 'raw', jsonb_build_object('name', '地址太長', 'address', repeat('址', 201), 'lng', 120.7, 'lat', 24.14)),
    -- 6：管理單位 101 字
    jsonb_build_object('row_no', 6, 'raw', jsonb_build_object('name', '單位太長', 'manager_org', repeat('單', 101), 'lng', 120.7, 'lat', 24.14)),
    -- 7：名稱 101 字
    jsonb_build_object('row_no', 7, 'raw', jsonb_build_object('name', repeat('名', 101), 'lng', 120.7, 'lat', 24.14)),
    -- 8：名稱是數字
    jsonb_build_object('row_no', 8, 'raw', jsonb_build_object('name', 123, 'lng', 120.7, 'lat', 24.14)),
    -- 9：官方網站 http
    jsonb_build_object('row_no', 9, 'raw', jsonb_build_object('name', '網址不安全', 'website_url', 'http://a.com', 'lng', 120.7, 'lat', 24.14)),
    -- 10：社群專頁帶帳號密碼
    jsonb_build_object('row_no', 10, 'raw', jsonb_build_object('name', '社群不安全', 'social_url', 'https://u:p@fb.com/x', 'lng', 120.7, 'lat', 24.14)),
    -- 11：別名 21 個
    jsonb_build_object('row_no', 11, 'raw', jsonb_build_object('name', '別名太多',
      'aliases', (select string_agg('別名' || g, '、') from generate_series(1, 21) g), 'lng', 120.7, 'lat', 24.14)),
    -- 12：別名 101 字
    jsonb_build_object('row_no', 12, 'raw', jsonb_build_object('name', '別名太長', 'aliases', jsonb_build_array(repeat('別', 101)), 'lng', 120.7, 'lat', 24.14)),
    -- 13：別名陣列裡有數字
    jsonb_build_object('row_no', 13, 'raw', jsonb_build_object('name', '別名不是文字', 'aliases', jsonb_build_array('甲', 1), 'lng', 120.7, 'lat', 24.14)),
    -- 14：簡介 1001 字
    jsonb_build_object('row_no', 14, 'raw', jsonb_build_object('name', '簡介太長', 'description', repeat('簡', 1001), 'lng', 120.7, 'lat', 24.14)),
    -- 15：電話 101 字（20261204000003 起電話照 private.parse_contact_phone 檢查，原始輸入上限 100 字）
    jsonb_build_object('row_no', 15, 'raw', jsonb_build_object('name', '電話太長', 'contact_phone', repeat('1', 101), 'lng', 120.7, 'lat', 24.14)),
    -- 16：西屯區的同名場地（別區同名可以）；別名陣列去空白、去空的；空的地址不寫
    jsonb_build_object('row_no', 16, 'raw', jsonb_build_object('name', '匯入同名測試市場', 'address', E'　',
      'aliases', jsonb_build_array(' 西屯同名 ', '', '西屯同名'), 'lng', 120.6267, 'lat', 24.18305)),
    -- 17：名稱只有空白 → 缺名稱
    jsonb_build_object('row_no', 17, 'raw', jsonb_build_object('name', E'　 ', 'lng', 120.7, 'lat', 24.14)),
    -- 18：別名是物件
    jsonb_build_object('row_no', 18, 'raw', jsonb_build_object('name', '別名是物件', 'aliases', '{"a":1}'::jsonb, 'lng', 120.7, 'lat', 24.14))
  ));
  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'processed')::int = 17 and (v_res ->> 'applied')::int = 2 and (v_res ->> 'errors')::int = 15
     and (v_res ->> 'remaining')::int = 0 and v_res ->> 'batch_status' = 'applied', '套用結果：' || v_res::text;

  -- 2：成功的列
  v_ven := vltest.venue_by_name('匯入App測試第一市場');
  assert v_ven is not null, '第 2 列新增了場地';
  assert v_ven ->> 'status' = 'draft' and v_ven ->> 'verification_level' = 'unverified' and v_ven ->> 'verified_at' is null
     and v_ven ->> 'location_method' = 'import' and v_ven ->> 'district_code' = '66000020'
     and (v_ven ->> 'source_id')::uuid = (vltest.batch_of(v_b) ->> 'source_id')::uuid,
    '匯入的場地是草稿、待驗證、批次的來源：' || v_ven::text;
  assert v_ven ->> 'address' = '臺中市東區測試路1號' and v_ven ->> 'manager_org' = '第一市場自治會'
     and v_ven ->> 'website_url' = 'https://market1.example.com' and v_ven -> 'aliases' = '["第一市場", "一市"]'::jsonb,
    '文字去頭尾空白、別名拆開去重複：' || v_ven::text;
  assert (vltest.import_row(v_b, 2) ->> 'match_venue_id')::uuid = (v_ven ->> 'id')::uuid, '第 2 列記下新場地';

  -- 3：同區同名（150 公尺外）
  v_row := vltest.import_row(v_b, 3);
  assert v_row ->> 'error' = '疑似重複：同一區已有同名場地（代碼 '
           || (select v.short_id from public.venues v where v.id = '97000000-0000-4000-8000-000000000001')
           || '），沒有新增；是同一個地方的話不用處理，不是的話請改名再匯入這一列'
     and (v_row ->> 'match_venue_id')::uuid = '97000000-0000-4000-8000-000000000001' and v_row ->> 'applied_at' is null,
    '同區同名：' || v_row::text;
  -- 4：150 公尺內同名
  v_row := vltest.import_row(v_b, 4);
  assert v_row ->> 'error' like '疑似重複：150 公尺內已有同名場地（代碼 %），沒有新增；是同一個地方的話不用處理，要改資料請到那個場地的管理頁'
     and (v_row ->> 'match_venue_id')::uuid = '97000000-0000-4000-8000-000000000001', '疑似重複：' || v_row::text;
  -- 文字欄位的錯誤（中文）
  assert vltest.import_row(v_b, 5) ->> 'error' = '地址不能超過 200 字', '地址：' || (vltest.import_row(v_b, 5) ->> 'error');
  assert vltest.import_row(v_b, 6) ->> 'error' = '管理或主辦單位不能超過 100 字', '管理單位：' || (vltest.import_row(v_b, 6) ->> 'error');
  assert vltest.import_row(v_b, 7) ->> 'error' = '名稱不能超過 100 字', '名稱長度：' || (vltest.import_row(v_b, 7) ->> 'error');
  assert vltest.import_row(v_b, 8) ->> 'error' = '名稱要是文字', '名稱型別：' || (vltest.import_row(v_b, 8) ->> 'error');
  assert vltest.import_row(v_b, 9) ->> 'error' like '官方網站要以 https:// 開頭%', '官方網站：' || (vltest.import_row(v_b, 9) ->> 'error');
  assert vltest.import_row(v_b, 10) ->> 'error' like '社群專頁要以 https:// 開頭%', '社群專頁：' || (vltest.import_row(v_b, 10) ->> 'error');
  assert vltest.import_row(v_b, 11) ->> 'error' = '別名最多 20 個', '別名個數：' || (vltest.import_row(v_b, 11) ->> 'error');
  assert vltest.import_row(v_b, 12) ->> 'error' = '每個別名不能超過 100 字', '別名長度：' || (vltest.import_row(v_b, 12) ->> 'error');
  assert vltest.import_row(v_b, 13) ->> 'error' = '別名要是文字', '別名陣列：' || (vltest.import_row(v_b, 13) ->> 'error');
  assert vltest.import_row(v_b, 14) ->> 'error' = '簡介不能超過 1000 字', '簡介：' || (vltest.import_row(v_b, 14) ->> 'error');
  -- 這裡是管理員身分（authenticated），不能呼叫 private 函式：訊息照抄 private.contact_phone_message('too_long')
  assert vltest.import_row(v_b, 15) ->> 'error' = '電話太長了：只填一支電話的號碼，分機寫在後面（例：04-2222-3333 轉 123）。',
    '電話：' || (vltest.import_row(v_b, 15) ->> 'error');
  assert vltest.import_row(v_b, 17) ->> 'error' like '缺少場地名稱%', '名稱只有空白：' || (vltest.import_row(v_b, 17) ->> 'error');
  assert vltest.import_row(v_b, 18) ->> 'error' = '別名要是文字', '別名物件：' || (vltest.import_row(v_b, 18) ->> 'error');
  -- 16：別區同名可以；空的地址不寫
  v_ven := vltest.venue_in('匯入同名測試市場', '66000060');
  assert v_ven is not null and v_ven -> 'address' = 'null'::jsonb and v_ven -> 'aliases' = '["西屯同名"]'::jsonb,
    '別區同名、空的欄位不寫：' || coalesce(v_ven::text, 'null');
  -- 錯誤的列沒有建出場地
  assert not exists (select 1 from public.venues v where v.name in ('地址太長', '單位太長', '網址不安全', '社群不安全', '別名太多',
                     '別名太長', '別名不是文字', '簡介太長', '電話太長', '別名是物件')), '錯誤的列沒有寫入';
  assert (select count(*) from public.venues v where v.name = '匯入同名測試市場' and v.district_code = '66000020'
            and v.status <> 'merged') = 1,
    '同區同名沒有多一筆';

  -- 列表的即時列數（批次上存的統計故意弄錯，列表照樣從列算）
  perform vltest.set_batch_counts(v_b, 99, 99, 99);
  select x into v_item from jsonb_array_elements(public.admin_list_import_batches(50)) x where (x ->> 'id')::uuid = v_b;
  assert (v_item ->> 'total_rows')::int = 17 and (v_item ->> 'applied_rows')::int = 2 and (v_item ->> 'error_rows')::int = 15
     and (v_item ->> 'skipped_rows')::int = 0 and (v_item ->> 'pending_rows')::int = 0 and v_item ->> 'status' = 'applied'
     and v_item ->> 'source_title' = '臺中市公有零售市場一覽表' and v_item ->> 'file_name' = '公有市場.csv',
    '列表的列數：' || v_item::text;

  -- 已結束的批次不能放棄
  perform vltest.expect_imp_error(format('select public.admin_cancel_import_batch(%L)', v_b), 'PT409', '這個匯入已經結束了%', '已結束不能放棄');
end
$$;

-- ---------------------------------------------------------------------
-- 放棄匯入
-- ---------------------------------------------------------------------
do $$
declare
  v_b uuid := current_setting('vltest.imp_other')::uuid;
  v_src uuid := (vltest.batch_of(current_setting('vltest.imp_other')::uuid) ->> 'source_id')::uuid;
  v_res jsonb;
  v_item jsonb;
  v_new jsonb;
begin
  perform vltest.expect_imp_error('select public.admin_cancel_import_batch(null)', 'PT400', '缺少匯入批次 id', '缺 id');
  perform vltest.expect_imp_error('select public.admin_cancel_import_batch(gen_random_uuid())', 'PT404', '找不到這個匯入%', '不存在');

  -- 上傳到一半（還沒套用）→ 批次、列、自己建的來源都刪掉
  perform public.admin_import_rows(v_b, '[{"row_no":2,"raw":{"name":"還沒套用","lng":120.7,"lat":24.14}},
                                          {"row_no":3,"raw":{"name":"還沒套用二","lng":120.7,"lat":24.141}}]');
  -- 上傳中的列數即時計算（還沒處理的列數批次上沒有存）
  select x into v_item from jsonb_array_elements(public.admin_list_import_batches(50)) x where (x ->> 'id')::uuid = v_b;
  assert (v_item ->> 'total_rows')::int = 2 and (v_item ->> 'pending_rows')::int = 2 and v_item ->> 'status' = 'uploaded',
    '上傳中的列數：' || v_item::text;
  v_res := public.admin_cancel_import_batch(v_b);
  assert v_res = jsonb_build_object('batch_id', v_b, 'result', 'deleted', 'skipped_rows', 0, 'batch_status', null),
    '沒套用過 → 刪掉：' || v_res::text;
  assert vltest.batch_of(v_b) is null and vltest.n_rows(v_b) = 0 and vltest.source_row(v_src) is null, '批次、列、來源都刪了';
  assert vltest.venue_by_name('還沒套用') is null, '沒有建出場地';
  perform vltest.expect_imp_error(format('select public.admin_cancel_import_batch(%L)', v_b), 'PT404', '找不到這個匯入%', '再放棄一次');
  perform vltest.expect_imp_error(format('select public.admin_import_rows(%L, %L)', v_b, '[{"raw":{"name":"x"}}]'),
    'PT404', '找不到匯入批次%', '放棄後不能再加列');
  perform vltest.expect_imp_error(format('select public.admin_apply_import_batch(%L)', v_b), 'PT404', '找不到匯入批次%', '放棄後不能套用');

  -- 外部提供、還沒有資料用到的來源（admin_create_import_batch）→ 批次刪掉，來源留著（owns_source = false）
  v_b := public.admin_create_import_batch('venues', '33333333-0000-4000-8000-0000000000a2', 'ext.csv');
  assert not (vltest.batch_of(v_b) ->> 'owns_source')::boolean, '外部來源的批次 owns_source = false';
  v_res := public.admin_cancel_import_batch(v_b);
  assert v_res ->> 'result' = 'deleted' and vltest.batch_of(v_b) is null
     and vltest.source_row('33333333-0000-4000-8000-0000000000a2') is not null, '外部來源留著：' || v_res::text;

  -- 自己建的來源已經有資料用到（外鍵）→ 來源留著
  v_res := public.admin_start_import('venues', 'shared.csv', '{"kind":"other","title":"被用到的來源"}');
  v_b := (v_res ->> 'batch_id')::uuid;
  v_src := (v_res ->> 'source_id')::uuid;
  perform vltest.use_source('97000000-0000-4000-8000-000000000001', v_src);
  v_res := public.admin_cancel_import_batch(v_b);
  assert v_res ->> 'result' = 'deleted' and vltest.batch_of(v_b) is null and vltest.source_row(v_src) is not null,
    '被用到的來源留著：' || v_res::text;

  -- 只處理過錯誤列（沒有新增任何資料）→ 也算沒處理過，刪掉
  v_res := public.admin_start_import('venues', 'bad.csv', '{"kind":"other","title":"全部錯的檔案"}');
  v_b := (v_res ->> 'batch_id')::uuid;
  perform public.admin_import_rows(v_b, '[{"row_no":2,"raw":{"name":"沒有座標"}},{"row_no":3,"raw":{"name":"沒有座標二"}},
                                          {"row_no":4,"raw":{"name":"還沒處理","lng":120.7,"lat":24.14}}]');
  v_res := public.admin_apply_import_batch(v_b, 2);
  assert (v_res ->> 'errors')::int = 2 and v_res ->> 'batch_status' = 'applying', '兩列錯誤、還剩一列：' || v_res::text;
  v_res := public.admin_cancel_import_batch(v_b);
  assert v_res ->> 'result' = 'deleted' and vltest.batch_of(v_b) is null and vltest.venue_by_name('還沒處理') is null,
    '只有錯誤列 → 刪掉：' || v_res::text;

  -- 套用到一半 → 剩下的列標成略過、批次結束；已新增的場地留著
  v_res := public.admin_start_import('venues', 'half.csv', '{"kind":"other","title":"套用到一半"}');
  v_b := (v_res ->> 'batch_id')::uuid;
  perform public.admin_import_rows(v_b, '[{"row_no":2,"raw":{"name":"一半之一","lng":120.70,"lat":24.140}},
                                          {"row_no":3,"raw":{"name":"一半之二"}},
                                          {"row_no":4,"raw":{"name":"一半之三","lng":120.70,"lat":24.142}},
                                          {"row_no":5,"raw":{"name":"一半之四","lng":120.70,"lat":24.143}}]');
  v_res := public.admin_apply_import_batch(v_b, 2);
  assert (v_res ->> 'applied')::int = 1 and (v_res ->> 'errors')::int = 1 and (v_res ->> 'remaining')::int = 2, '先套用兩列：' || v_res::text;
  perform vltest.set_batch_counts(v_b, 0, 0, 0);  -- 放棄時要從列重算批次統計
  v_res := public.admin_cancel_import_batch(v_b);
  assert v_res = jsonb_build_object('batch_id', v_b, 'result', 'stopped', 'skipped_rows', 2, 'batch_status', 'applied'),
    '套用到一半 → 停止：' || v_res::text;
  assert vltest.venue_by_name('一半之一') is not null and vltest.venue_by_name('一半之三') is null
     and vltest.venue_by_name('一半之四') is null, '已新增的留著、剩下的沒有新增';
  assert vltest.import_row(v_b, 4) ->> 'action' = 'skip' and vltest.import_row(v_b, 4) ->> 'applied_at' is not null
     and vltest.import_row(v_b, 3) ->> 'action' is null and vltest.import_row(v_b, 3) ->> 'error' like '缺少座標%',
    '剩下的列標成略過、錯誤列不動';
  v_new := vltest.batch_of(v_b);
  assert v_new ->> 'status' = 'applied' and (v_new ->> 'total_rows')::int = 4 and (v_new ->> 'applied_rows')::int = 1
     and (v_new ->> 'error_rows')::int = 1, '批次統計：' || v_new::text;
  select x into v_item from jsonb_array_elements(public.admin_list_import_batches(50)) x where (x ->> 'id')::uuid = v_b;
  assert (v_item ->> 'applied_rows')::int = 1 and (v_item ->> 'skipped_rows')::int = 2 and (v_item ->> 'error_rows')::int = 1
     and (v_item ->> 'pending_rows')::int = 0, '列表：新增 1、略過 2、有問題 1：' || v_item::text;
  assert vltest.source_row((v_new ->> 'source_id')::uuid) is not null, '有新增資料的來源留著';
  perform vltest.expect_imp_error(format('select public.admin_apply_import_batch(%L)', v_b), 'PT409', '批次狀態為 applied%', '停止後不能再套用');

  -- 已處理的只有略過與錯誤（沒有新增任何資料）→ 停止後 0 列新增又有錯誤 → failed
  v_res := public.admin_start_import('venues', 'fail.csv', '{"kind":"other","title":"停止後失敗"}');
  v_b := (v_res ->> 'batch_id')::uuid;
  perform public.admin_import_rows(v_b, '[{"row_no":2,"raw":{"name":"略過我"},"action":"skip"},
                                          {"row_no":3,"raw":{"name":"錯誤列"}},
                                          {"row_no":4,"raw":{"name":"還沒處理二","lng":120.7,"lat":24.144}}]');
  v_res := public.admin_apply_import_batch(v_b, 2);
  assert (v_res ->> 'errors')::int = 1 and (v_res ->> 'remaining')::int = 1, '略過一列、錯一列：' || v_res::text;
  v_res := public.admin_cancel_import_batch(v_b);
  assert v_res ->> 'result' = 'stopped' and v_res ->> 'batch_status' = 'failed' and (v_res ->> 'skipped_rows')::int = 1,
    '沒有新增又有錯誤 → failed：' || v_res::text;
end
$$;
reset role;

-- staging 仍然只在 private：admin 經 API 也不能直接讀寫新欄位
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error($q$select owns_source from private.import_batches$q$, '42501', 'admin 也不能直接讀 import_batches');
end
$$;
reset role;

rollback;
\o
