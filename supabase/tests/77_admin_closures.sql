-- =====================================================================
-- 測試 77：App 內「休市」——新增、取消例外休市（20261204000009）admin_add_closure／admin_delete_closure
--     - 結構：兩支都是 SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）；
--       private 的兩個輔助函式 anon／authenticated 都不能執行
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403（在所有參數檢查之前），什麼都沒寫入
--     - 新增的參數錯誤 → PT400，什麼都沒寫入：缺場地 id、不是 JSON 物件、多的欄位、確認方式、第一天（沒給、格式、
--       不存在的日期、年份）、最後一天（沒給這個鍵、格式、早於第一天）、已經過了、一年以後、超過一年（含恢復日期
--       未定的從第一天算到今天）、原因（沒給、不是文字、不認得）、公開說明（不是文字、201 字、201 個 emoji）、
--       公告網址；檢查的先後順序
--     - 邊界：今天結束、第一天剛好 365 天後、剛好 366 天、恢復日期未定從 365 天前開始都可以
--     - PT404：場地不存在、已刪除、已合併；PT409：和還沒結束的休市重疊（訊息寫出那一段，含恢復日期未定的）；
--       前後相接、和已結束的重疊、別的場地的休市都不算
--     - 成功：回傳欄位、存成 [第一天, 最後一天＋1)、公開說明去頭尾空白（含全形）、剛好 200 字、三種確認方式建的來源、
--       建立者、稽核、場地鎖；只休一天、恢復日期未定、已經開始的、草稿與暫停營業場地都可以
--     - 公開端：anon 讀得到已發佈場地的休市（讀不到建立者），讀不到草稿場地的
--     - 取消：缺 id、不存在、場地已刪除或合併、已經結束的（留著當紀錄）；成功時整列刪掉、只刪那一筆、
--       來源留著、稽核記下舊內容與管理員；連按兩次 → PT404；取消後同一段可以重新新增；今天是最後一天的、
--       恢復日期未定的、草稿場地的都可以取消
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列與計數，讓「什麼都沒寫入」的檢查不受讀取權限影響
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '休市測試來源'
$$;
create function vltest.n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.closure_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(c) from public.venue_closures c where c.id = p_id
$$;
create function vltest.source_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.data_sources s where s.id = p_id
$$;
-- 這一筆以外的每一筆休市（只動指定的那一筆）
create function vltest.other_closures(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.id) from public.venue_closures c where c.id <> p_id
$$;
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 休市、來源、場地、稽核的完整狀態（失敗時要完全沒變）
create function vltest.cl_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'closures', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.id) from public.venue_closures c),
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 名稱 → 測試資料的 id（set_config 存在交易設定裡）
create function vltest.id(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.cl_' || p_key)::uuid
$$;
-- 期望的日期寫法 2026/12/30（不用 to_char，獨立算一次）
create function vltest.ymd(p_date date) returns text language sql immutable as $$
  select pg_catalog.format('%s/%s/%s', pg_catalog.date_part('year', p_date)::int,
    pg_catalog.lpad(pg_catalog.date_part('month', p_date)::int::text, 2, '0'),
    pg_catalog.lpad(pg_catalog.date_part('day', p_date)::int::text, 2, '0'))
$$;
-- 新增用的 JSON（日期用 'YYYY-MM-DD'；p_last 是 null＝恢復日期未定）
create function vltest.cl(p_first date, p_last date, p_reason text, p_note text default null) returns jsonb
language sql immutable as $$
  select pg_catalog.jsonb_build_object('first_day', p_first, 'last_day', p_last, 'reason', p_reason, 'note', p_note)
$$;
-- 預期新增失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_add_error(p_venue uuid, p_closure jsonb, p_method text, p_url text,
                                        p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.cl_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_add_closure(p_venue, p_closure, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.cl_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 預期取消失敗
create function vltest.expect_del_error(p_id uuid, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.cl_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_delete_closure(p_id);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.cl_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（臺中市東區）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '休市測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, source_id, verification_level,
                           verified_at, deleted_at, deleted_reason)
values
  ('休市測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', vltest.src(),
   'official_confirmed', now() - interval '10 days', null, null),
  ('休市測試別的市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', vltest.src(),
   'official_confirmed', now() - interval '10 days', null, null),
  ('休市測試邊界甲', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', vltest.src(),
   'official_confirmed', now() - interval '10 days', null, null),
  ('休市測試邊界乙', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', vltest.src(),
   'official_confirmed', now() - interval '10 days', null, null),
  ('休市測試草稿', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', vltest.src(),
   'unverified', null, null, null),
  ('休市測試暫停', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'temporarily_closed', 'public_market', vltest.src(),
   'staff_verified', now() - interval '10 days', null, null),
  ('休市測試已刪除', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', vltest.src(),
   'unverified', null, now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, source_id,
                           verification_level, verified_at)
select '休市測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', vltest.src(),
       'staff_verified', now() - interval '10 days'
from public.venues v where v.name = '休市測試市場';

-- 已經有的休市：市場有春節（10 天後起 5 天）、已結束的颱風（昨天是最後一天）、40 天後起的整修（恢復日期未定）；
--               別的市場 20 天後起 5 天；已刪除、已合併場地各一筆
insert into public.venue_closures (venue_id, during, reason, note, source_id)
values
  (vltest.vid('休市測試市場'), daterange(public.taipei_today() + 10, public.taipei_today() + 15), 'lunar_new_year',
   '除夕到初四休市', vltest.src()),
  (vltest.vid('休市測試市場'), daterange(public.taipei_today() - 10, public.taipei_today()), 'typhoon', null, vltest.src()),
  (vltest.vid('休市測試市場'), daterange(public.taipei_today() + 40, null), 'renovation', '屋頂整修', vltest.src()),
  (vltest.vid('休市測試別的市場'), daterange(public.taipei_today() + 20, public.taipei_today() + 25), 'other', null,
   vltest.src()),
  (vltest.vid('休市測試已刪除'), daterange(public.taipei_today() + 5, public.taipei_today() + 6), 'other', null,
   vltest.src()),
  (vltest.vid('休市測試已合併'), daterange(public.taipei_today() + 5, public.taipei_today() + 6), 'other', null,
   vltest.src());
select set_config('vltest.cl_spring', (select c.id::text from public.venue_closures c
  where c.venue_id = vltest.vid('休市測試市場') and c.reason = 'lunar_new_year'), true);
select set_config('vltest.cl_ended', (select c.id::text from public.venue_closures c
  where c.venue_id = vltest.vid('休市測試市場') and c.reason = 'typhoon'), true);
select set_config('vltest.cl_open', (select c.id::text from public.venue_closures c
  where c.venue_id = vltest.vid('休市測試市場') and c.reason = 'renovation'), true);
select set_config('vltest.cl_of_deleted_venue', (select c.id::text from public.venue_closures c
  where c.venue_id = vltest.vid('休市測試已刪除')), true);
select set_config('vltest.cl_of_merged_venue', (select c.id::text from public.venue_closures c
  where c.venue_id = vltest.vid('休市測試已合併')), true);

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_fn regprocedure;
begin
  foreach v_fn in array array['public.admin_add_closure(uuid,jsonb,text,text)'::regprocedure,
                              'public.admin_delete_closure(uuid)'::regprocedure] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text;
  end loop;
  foreach v_fn in array array['private.closure_reason_label(public.closure_reason)'::regprocedure,
                              'private.closure_period_label(daterange)'::regprocedure] loop
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert not has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 不可執行 ' || v_fn::text;
  end loop;
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_add_closure(%L, %L, %L)',
    vltest.vid('休市測試市場'), vltest.cl(public.taipei_today() + 1, public.taipei_today() + 1, 'typhoon'), 'phone'),
    '42501', 'anon 新增休市');
  perform vltest.expect_error(pg_catalog.format('select public.admin_delete_closure(%L)', vltest.id('spring')),
    '42501', 'anon 取消休市');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_add_error(vltest.vid('休市測試市場'),
    vltest.cl(public.taipei_today() + 1, public.taipei_today() + 1, 'typhoon'), 'phone', null, 'PT403', '%管理員%',
    '一般帳號新增');
  perform vltest.expect_add_error(null, null, null, null, 'PT403', '%管理員%', '一般帳號（權限在所有參數檢查之前）');
  perform vltest.expect_del_error(vltest.id('spring'), 'PT403', '%管理員%', '一般帳號取消');
  perform vltest.expect_del_error(null, 'PT403', '%管理員%', '一般帳號取消（權限在參數檢查之前）');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_add_error(vltest.vid('休市測試市場'),
    vltest.cl(public.taipei_today() + 1, public.taipei_today() + 1, 'typhoon'), 'phone', null, 'PT403', '%管理員%',
    '審核員新增');
  perform vltest.expect_del_error(vltest.id('spring'), 'PT403', '%管理員%', '審核員取消');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_add_error(vltest.vid('休市測試市場'),
    vltest.cl(public.taipei_today() + 1, public.taipei_today() + 1, 'typhoon'), 'phone', null, 'PT403',
    '%兩步驟驗證%', '沒完成兩步驟驗證的管理員新增');
  perform vltest.expect_del_error(vltest.id('spring'), 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員取消');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增：參數錯誤、找不到、重疊（管理員 aal2）——什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  t constant date := public.taipei_today();
  m constant uuid := vltest.vid('休市測試市場');
  ok constant jsonb := vltest.cl(public.taipei_today() + 1, public.taipei_today() + 1, 'typhoon');
begin
  -- 場地 id、JSON 物件、多的欄位、確認方式
  perform vltest.expect_add_error(null, ok, 'phone', null, 'PT400', '缺少場地 id', '缺場地 id');
  perform vltest.expect_add_error(m, null, 'phone', null, 'PT400', '休市資料必須是 JSON 物件', '休市資料是 null');
  perform vltest.expect_add_error(m, '[]', 'phone', null, 'PT400', '休市資料必須是 JSON 物件', '休市資料是陣列');
  perform vltest.expect_add_error(m, '"2027-02-05"', 'phone', null, 'PT400', '休市資料必須是 JSON 物件',
    '休市資料是字串');
  perform vltest.expect_add_error(m, ok || '{"until":"2027-02-10","from":"2027-02-05"}', 'phone', null, 'PT400',
    '不允許的欄位：from, until', '多的欄位（照字母排）');
  perform vltest.expect_add_error(m, ok, null, null, 'PT400',
    '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）', '確認方式是 null');
  perform vltest.expect_add_error(m, ok, 'email', null, 'PT400', '確認方式只能是%', '不認得的確認方式');

  -- 第一天
  perform vltest.expect_add_error(m, ok - 'first_day', 'phone', null, 'PT400', '請填休市第一天', '沒給第一天');
  perform vltest.expect_add_error(m, ok || '{"first_day":null}', 'phone', null, 'PT400', '請填休市第一天', '第一天是 null');
  perform vltest.expect_add_error(m, ok || '{"first_day":"2027/02/05"}', 'phone', null, 'PT400',
    '休市第一天要寫成 2026-12-30 這樣的日期', '第一天用斜線');
  perform vltest.expect_add_error(m, ok || '{"first_day":20270205}', 'phone', null, 'PT400',
    '休市第一天要寫成 2026-12-30 這樣的日期', '第一天是數字');
  perform vltest.expect_add_error(m, ok || '{"first_day":"2027-02-30"}', 'phone', null, 'PT400',
    '休市第一天不是有效的日期：2027-02-30', '第一天不存在');
  perform vltest.expect_add_error(m, ok || '{"first_day":"2100-01-01"}', 'phone', null, 'PT400',
    '休市第一天的年份要在 2000–2099 之間', '第一天的年份打錯');

  -- 最後一天
  perform vltest.expect_add_error(m, ok - 'last_day', 'phone', null, 'PT400',
    '請填最後一天（不知道哪天恢復，要明確選「恢復日期未定」）', '沒給最後一天這個鍵（不當成恢復日期未定）');
  perform vltest.expect_add_error(m, ok || '{"last_day":"明天"}', 'phone', null, 'PT400',
    '最後一天要寫成 2026-12-30 這樣的日期', '最後一天格式不對');
  perform vltest.expect_add_error(m, vltest.cl(t + 3, t + 2, 'typhoon'), 'phone', null, 'PT400',
    '最後一天不能早於第一天（只休一天就填同一天）', '最後一天早於第一天');
  perform vltest.expect_add_error(m, vltest.cl(t - 3, t - 1, 'typhoon'), 'phone', null, 'PT400',
    pg_catalog.format('這段休市已經過了（最後一天是 %s），不用登錄；請確認年份', vltest.ymd(t - 1)), '已經過了（昨天是最後一天）');
  perform vltest.expect_add_error(m, vltest.cl(t - 400, t - 380, 'typhoon'), 'phone', null, 'PT400',
    '這段休市已經過了%', '年份打錯成去年');
  perform vltest.expect_add_error(m, vltest.cl(t + 366, t + 366, 'lunar_new_year'), 'phone', null, 'PT400',
    pg_catalog.format('休市第一天（%s）在一年以後，請確認年份', vltest.ymd(t + 366)), '第一天在 366 天後');
  perform vltest.expect_add_error(m, vltest.cl(t + 400, null, 'renovation'), 'phone', null, 'PT400',
    '休市第一天（%）在一年以後%', '恢復日期未定的第一天也不能在一年以後');
  perform vltest.expect_add_error(vltest.vid('休市測試邊界甲'), vltest.cl(t, t + 366, 'renovation'), 'phone', null,
    'PT400', '休市超過一年：場地長期不開，請用「下架」→「暫停營業」', '一段 367 天');
  perform vltest.expect_add_error(vltest.vid('休市測試邊界甲'), vltest.cl(t - 366, null, 'renovation'), 'phone', null,
    'PT400', '休市超過一年%', '恢復日期未定、從 366 天前開始（到今天 367 天）');

  -- 原因
  perform vltest.expect_add_error(m, ok - 'reason', 'phone', null, 'PT400', '請選休市原因（春節、颱風、整修、節慶、其他）',
    '沒給原因（不預設）');
  perform vltest.expect_add_error(m, ok || '{"reason":null}', 'phone', null, 'PT400', '請選休市原因%', '原因是 null');
  perform vltest.expect_add_error(m, ok || '{"reason":1}', 'phone', null, 'PT400', '請選休市原因%', '原因是數字');
  perform vltest.expect_add_error(m, ok || '{"reason":"earthquake"}', 'phone', null, 'PT400', '不認得的休市原因：earthquake',
    '不認得的原因');

  -- 公開說明
  perform vltest.expect_add_error(m, ok || '{"note":3}', 'phone', null, 'PT400', '公開說明必須是文字', '公開說明是數字');
  perform vltest.expect_add_error(m, ok || jsonb_build_object('note', repeat('休', 201)), 'phone', null, 'PT400',
    '公開說明最多 200 字', '公開說明 201 字');
  perform vltest.expect_add_error(m, ok || jsonb_build_object('note', repeat('🙂', 201)), 'phone', null, 'PT400',
    '公開說明最多 200 字', '公開說明 201 個 emoji（用 Unicode 字元算）');

  -- 公告網址（與新增營業時段同一套：create_staff_source）
  perform vltest.expect_add_error(m, ok, 'official_notice', null, 'PT400', '選「官方公告」時要附上公告網址',
    '官方公告沒附網址');
  perform vltest.expect_add_error(m, ok, 'official_notice', 'http://www.taichung.gov.tw/a', 'PT400',
    '公告網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字', '公告網址是 http');

  -- 先後順序：權限 → 場地 id → JSON 物件 → 多的欄位 → 確認方式 → 第一天 → 最後一天 → 日期規則 → 原因 → 說明
  --           → 找場地 → 重疊
  perform vltest.expect_add_error(null, null, null, null, 'PT400', '缺少場地 id', '順序：場地 id 最先');
  perform vltest.expect_add_error(m, '[]', null, null, 'PT400', '休市資料必須是 JSON 物件', '順序：JSON 物件在確認方式之前');
  perform vltest.expect_add_error(m, '{"x":1}', null, null, 'PT400', '不允許的欄位：x', '順序：多的欄位在確認方式之前');
  perform vltest.expect_add_error(m, '{}', null, null, 'PT400', '確認方式只能是%', '順序：確認方式在第一天之前');
  perform vltest.expect_add_error(m, '{}', 'phone', null, 'PT400', '請填休市第一天', '順序：第一天在最後一天之前');
  perform vltest.expect_add_error(m, jsonb_build_object('first_day', t), 'phone', null, 'PT400', '請填最後一天%',
    '順序：最後一天在原因之前');
  perform vltest.expect_add_error(m, jsonb_build_object('first_day', t, 'last_day', t - 1), 'phone', null, 'PT400',
    '最後一天不能早於第一天%', '順序：日期規則在原因之前');
  perform vltest.expect_add_error(m, jsonb_build_object('first_day', t, 'last_day', t, 'note', repeat('休', 201)),
    'phone', null, 'PT400', '請選休市原因%', '順序：原因在公開說明之前');
  perform vltest.expect_add_error(pg_catalog.gen_random_uuid(), ok || jsonb_build_object('note', repeat('休', 201)),
    'phone', null, 'PT400', '公開說明最多 200 字', '順序：表單錯誤在找場地之前');

  -- 找不到場地：不存在、已刪除、已合併
  perform vltest.expect_add_error(pg_catalog.gen_random_uuid(), ok, 'phone', null, 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_add_error(vltest.vid('休市測試已刪除'), ok, 'phone', null, 'PT404', '找不到這個場地%', '場地已刪除');
  perform vltest.expect_add_error(vltest.vid('休市測試已合併'), ok, 'phone', null, 'PT404', '找不到這個場地%', '場地已合併');

  -- 重疊：和春節（10 天後起 5 天）、整修（40 天後起，恢復日期未定）
  perform vltest.expect_add_error(m, vltest.cl(t + 14, t + 14, 'typhoon'), 'phone', null, 'PT409',
    pg_catalog.format('和已經登錄的休市重疊：%s–%s 春節休市。要改日期，請先在場地管理頁取消那一段再新增',
      vltest.ymd(t + 10), vltest.ymd(t + 14)), '和春節的最後一天重疊');
  perform vltest.expect_add_error(m, vltest.cl(t + 5, t + 30, 'festival'), 'phone', null, 'PT409',
    '和已經登錄的休市重疊：%春節休市%', '整段包住春節');
  perform vltest.expect_add_error(m, vltest.cl(t + 100, t + 100, 'typhoon'), 'phone', null, 'PT409',
    pg_catalog.format('和已經登錄的休市重疊：%s 起（恢復日期未定） 整修休市%%', vltest.ymd(t + 40)),
    '和恢復日期未定的整修重疊');
  perform vltest.expect_add_error(m, vltest.cl(t + 12, null, 'renovation'), 'phone', null, 'PT409',
    pg_catalog.format('和已經登錄的休市重疊：%s–%s 春節休市%%', vltest.ymd(t + 10), vltest.ymd(t + 14)),
    '恢復日期未定的新休市：重疊好幾段時寫最早的那一段');
end
$$;

-- ---------------------------------------------------------------------
-- 新增成功
-- ---------------------------------------------------------------------
-- 官方公告：回傳、存的期間、說明去頭尾空白、來源、建立者、稽核、場地鎖
do $$
declare
  t constant date := public.taipei_today();
  m constant uuid := vltest.vid('休市測試市場');
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  -- 別的市場 20 天後起也有休市：別的場地的不算重疊
  v_res := public.admin_add_closure(m, vltest.cl(t + 20, t + 22, 'festival', E'  媽祖遶境，\n市場停三天　'),
    'official_notice', 'https://www.taichung.gov.tw/notice/77');
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_res) as k;
  assert v_keys = array['created_at', 'first_day', 'id', 'last_day', 'note', 'reason', 'source_id', 'venue_id'],
    '回傳欄位：' || v_keys::text;
  assert v_res ->> 'venue_id' = m::text and v_res ->> 'first_day' = (t + 20)::text and v_res ->> 'last_day' = (t + 22)::text
     and v_res ->> 'reason' = 'festival', '回傳場地、第一天、最後一天、原因：' || v_res::text;
  assert v_res ->> 'note' = E'媽祖遶境，\n市場停三天', '公開說明去頭尾空白（含全形），中間換行保留：' || (v_res ->> 'note');
  v_row := vltest.closure_row((v_res ->> 'id')::uuid);
  assert (v_row ->> 'during')::daterange = daterange(t + 20, t + 23, '[)'), '存成 [第一天, 最後一天＋1)：' || (v_row ->> 'during');
  assert v_row ->> 'reason' = 'festival' and v_row ->> 'note' = E'媽祖遶境，\n市場停三天', '資料表的原因與說明';
  assert (v_row ->> 'created_by')::uuid = vltest.admin_id(), '建立者是管理員';
  assert (v_row ->> 'created_at')::timestamptz = (v_res ->> 'created_at')::timestamptz, '回傳的建立時間與資料表一致';
  assert v_row ->> 'source_id' = v_res ->> 'source_id', '回傳的來源與資料表一致';
  assert vltest.n_sources() = v_n + 1, '建了一個來源';
  v_src := vltest.source_row((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'title' = 'www.taichung.gov.tw'
     and v_src ->> 'url' = 'https://www.taichung.gov.tw/notice/77' and v_src ->> 'license' = 'fact_only',
    '官方公告的來源（主辦單位公告、標題是網址的主機名稱）：' || v_src::text;
  v_audit := vltest.last_audit('venue_closures', (v_res ->> 'id')::uuid);
  assert v_audit ->> 'action' = 'insert' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  assert vltest.holds_advisory_lock('admin_closure:' || m::text), '新增時取同一場地的鎖（重疊檢查不被插隊）';

  -- 前後相接不算重疊：春節是 10 天後起到 14 天後
  v_res := public.admin_add_closure(m, vltest.cl(t + 15, t + 15, 'other'), 'phone');
  assert (vltest.closure_row((v_res ->> 'id')::uuid) ->> 'during')::daterange = daterange(t + 15, t + 16),
    '緊接在春節後面（只休一天）可以';
  v_src := vltest.source_row((v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'phone_call' and v_src ->> 'title' = '攤販人生' and v_src ->> 'url' is null, '電話確認的來源';
  -- 只休一天的那一段：重疊訊息寫一個日期；原因「其他」寫「休市」
  perform vltest.expect_add_error(m, vltest.cl(t + 15, t + 16, 'typhoon'), 'phone', null, 'PT409',
    pg_catalog.format('和已經登錄的休市重疊：%s 休市。要改日期，請先在場地管理頁取消那一段再新增', vltest.ymd(t + 15)),
    '和只休一天的那一段重疊');
  v_res := public.admin_add_closure(m, vltest.cl(t + 8, t + 9, 'typhoon', '   '), 'onsite');
  assert v_res -> 'note' = 'null'::jsonb and vltest.closure_row((v_res ->> 'id')::uuid) -> 'note' = 'null'::jsonb,
    '只有空白的說明存成 null';
  assert vltest.source_row((v_res ->> 'source_id')::uuid) ->> 'kind' = 'field_visit', '現場確認的來源';
  -- 和已結束的颱風（10 天前到昨天）重疊、從前天開始到今天：已結束的不比，可以登
  v_res := public.admin_add_closure(m, vltest.cl(t - 2, t, 'typhoon'), 'phone');
  assert (vltest.closure_row((v_res ->> 'id')::uuid) ->> 'during')::daterange = daterange(t - 2, t + 1),
    '已經開始、今天結束的休市可以登（不和已結束的比）';
  perform set_config('vltest.cl_today_last', v_res ->> 'id', true);
end
$$;

-- 恢復日期未定、草稿與暫停營業場地、邊界
do $$
declare
  t constant date := public.taipei_today();
  v_res jsonb;
begin
  -- 公開說明剛好 200 字（中文 600 bytes：用 Unicode 字元算，不是 bytes）
  v_res := public.admin_add_closure(vltest.vid('休市測試草稿'), vltest.cl(t, null, 'renovation', repeat('整', 200)), 'onsite');
  assert v_res -> 'last_day' = 'null'::jsonb, '恢復日期未定：回傳的最後一天是 null';
  assert pg_catalog.char_length(v_res ->> 'note') = 200, '公開說明剛好 200 字可以';
  assert pg_catalog.upper_inf((vltest.closure_row((v_res ->> 'id')::uuid) ->> 'during')::daterange)
     and pg_catalog.lower((vltest.closure_row((v_res ->> 'id')::uuid) ->> 'during')::daterange) = t,
    '恢復日期未定：期間沒有結束日';
  perform set_config('vltest.cl_draft_open', v_res ->> 'id', true);
  v_res := public.admin_add_closure(vltest.vid('休市測試暫停'), vltest.cl(t - 3, t + 1, 'typhoon'), 'phone');
  assert v_res ->> 'venue_id' = vltest.vid('休市測試暫停')::text
     and (select v.status from public.venues v where v.id = vltest.vid('休市測試暫停')) = 'temporarily_closed',
    '暫停營業場地可以登休市（場地狀態不變）';

  -- 邊界：第一天剛好 365 天後、剛好 366 天、恢復日期未定從 365 天前開始（到今天剛好 366 天）
  v_res := public.admin_add_closure(vltest.vid('休市測試別的市場'), vltest.cl(t + 365, t + 365, 'lunar_new_year'), 'phone');
  assert v_res ->> 'first_day' = (t + 365)::text, '第一天剛好 365 天後可以';
  v_res := public.admin_add_closure(vltest.vid('休市測試邊界甲'), vltest.cl(t, t + 365, 'renovation'), 'phone');
  assert (vltest.closure_row((v_res ->> 'id')::uuid) ->> 'during')::daterange = daterange(t, t + 366), '剛好 366 天可以';
  v_res := public.admin_add_closure(vltest.vid('休市測試邊界乙'), vltest.cl(t - 365, null, 'renovation'), 'phone');
  assert v_res ->> 'first_day' = (t - 365)::text, '恢復日期未定、從 365 天前開始（到今天 366 天）可以';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：已發佈場地的休市讀得到（讀不到建立者）；草稿場地的讀不到
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select count(*) from public.venue_closures c
          where c.venue_id = vltest.vid('休市測試市場') and c.reason = 'festival') = 1,
    'anon 讀得到剛新增的休市（已發佈場地）';
  assert (select count(*) from public.venue_closures c where c.venue_id = vltest.vid('休市測試草稿')) = 0,
    'anon 讀不到草稿場地的休市';
  perform vltest.expect_error('select created_by from public.venue_closures limit 1', '42501', 'anon 讀不到建立者');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 取消
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  t constant date := public.taipei_today();
begin
  perform vltest.expect_del_error(null, 'PT400', '缺少休市 id', '缺 id');
  perform vltest.expect_del_error(pg_catalog.gen_random_uuid(), 'PT404', '找不到這段休市（可能已經取消了）', '休市不存在');
  perform vltest.expect_del_error(vltest.id('of_deleted_venue'), 'PT404', '找不到這個場地（可能已經刪除或合併）',
    '場地已刪除');
  perform vltest.expect_del_error(vltest.id('of_merged_venue'), 'PT404', '找不到這個場地%', '場地已合併');
  perform vltest.expect_del_error(vltest.id('ended'), 'PT400',
    pg_catalog.format('這段休市已經結束了（%s–%s），留著當紀錄，不用取消', vltest.ymd(t - 10), vltest.ymd(t - 1)),
    '已經結束的（昨天是最後一天）不能取消');
end
$$;

-- 成功：整列刪掉、只刪那一筆、來源留著、稽核記下舊內容
do $$
declare
  t constant date := public.taipei_today();
  c constant uuid := vltest.id('spring');
  v_others jsonb := vltest.other_closures(vltest.id('spring'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  v_res := public.admin_delete_closure(c);
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_res) as k;
  assert v_keys = array['first_day', 'id', 'last_day', 'note', 'reason', 'venue_id'], '回傳欄位：' || v_keys::text;
  assert v_res ->> 'id' = c::text and v_res ->> 'venue_id' = vltest.vid('休市測試市場')::text
     and v_res ->> 'first_day' = (t + 10)::text and v_res ->> 'last_day' = (t + 14)::text
     and v_res ->> 'reason' = 'lunar_new_year' and v_res ->> 'note' = '除夕到初四休市', '回傳取消的那一段：' || v_res::text;
  assert vltest.closure_row(c) is null, '整列刪掉';
  assert vltest.other_closures(c) = v_others, '只刪指定的那一筆';
  assert vltest.n_sources() = v_n and vltest.source_row(vltest.src()) is not null, '來源留著';
  v_audit := vltest.last_audit('venue_closures', c);
  assert v_audit ->> 'action' = 'delete' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  assert v_audit #>> '{diff,note,old}' = '除夕到初四休市' and v_audit #>> '{diff,reason,old}' = 'lunar_new_year'
     and (v_audit #>> '{diff,during,old}')::daterange = daterange(t + 10, t + 15), '稽核記下取消的內容：' || v_audit::text;

  -- 連按兩次：第二次找不到
  perform vltest.expect_del_error(c, 'PT404', '找不到這段休市（可能已經取消了）', '連按兩次');
  -- 取消之後同一段可以重新新增（要改日期＝取消再新增）
  v_res := public.admin_add_closure(vltest.vid('休市測試市場'), vltest.cl(t + 10, t + 13, 'lunar_new_year', '除夕到初三'),
    'phone');
  assert v_res ->> 'last_day' = (t + 13)::text, '取消後可以重新新增改過的日期';
end
$$;

-- 今天是最後一天的、恢復日期未定的、草稿場地的都可以取消
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_delete_closure(vltest.id('today_last'));
  assert v_res ->> 'last_day' = public.taipei_today()::text, '今天是最後一天的還沒結束，可以取消';
  v_res := public.admin_delete_closure(vltest.id('open'));
  assert v_res -> 'last_day' = 'null'::jsonb and v_res ->> 'first_day' = (public.taipei_today() + 40)::text,
    '恢復日期未定的可以取消（回傳最後一天是 null）';
  v_res := public.admin_delete_closure(vltest.id('draft_open'));
  assert v_res ->> 'venue_id' = vltest.vid('休市測試草稿')::text, '草稿場地的休市可以取消';
end
$$;
reset role;

rollback;
\o
