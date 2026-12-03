-- =====================================================================
-- 測試 81：待更新清單（20261203000008）
--   private.stale_due／private.stale_facts（待更新的唯一定義）、admin_stale_facts、admin_dashboard_stats 的 to_update
--     - 結構：清單是 SECURITY DEFINER＋stable＋固定 search_path；兩個 private 函式 anon／登入者不能直接呼叫
--     - 權限：anon 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 PT403
--     - 參數：縣市不存在或空白 PT404；類別不對、分頁超出範圍 PT400（完整訊息）
--     - 線：場地基本資料 365 天、營業時段與攤位費 30 天（新鮮度 90／30 與上線門檻 30 取短）、招商 14 天；
--       剛好在線上算還新、多 1 秒就要更新；沒有確認時間一定要更新
--     - 範圍：該縣市已發佈、非示意、未刪除的場地；已結束、已刪除的時段與方案不列，未來才開始的列
--     - 招商：還在進行的（招商中、常態招商、尚未公告）超過 14 天列出；已截止（含「招商中」但已過截止）、
--       已額滿的不列；場地只剩已截止、已額滿的招商且最近一次確認超過 30 天（或都沒有確認時間）→ 列出最近
--       確認的那一筆（latest_closed，線 30 天）
--     - 排序（沒有確認時間最前、由舊到新、同時間依類別與 id）、篩選、分頁（每頁 1 筆、4 筆接起來＝一次全拿；
--       每頁 1 筆才抓得到「同時間沒依類別排」：每頁 4 筆時同時間的幾筆剛好在同一頁）、四類數量不受篩選與分頁影響
--     - 每一列的欄位：場地代碼、名稱、行政區、新鮮度（場地頁的說法）、線、原因、清單一行字要的細節；不回傳其他欄位
--     - 與管理首頁一致：to_update 等於清單的四類數量；場地清單標「要更新」的每一項，待更新清單都有那一類
--     - 確認之後就從清單消失，首頁的待更新數同步少 1
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '待更新測試來源'
$$;
-- 清單結果的「類別:id」（依回傳順序），只取本檔建立的資料（id 開頭 5a1e0000-），不受其他資料影響
create function vltest.keys(p_res jsonb) returns text[]
language sql immutable as $$
  select coalesce(pg_catalog.array_agg((e.value ->> 'fact_type') || ':' || pg_catalog.right(e.value ->> 'id', 4)
                                       order by e.ordinality), '{}')
  from pg_catalog.jsonb_array_elements(p_res -> 'items') with ordinality as e
  where e.value ->> 'id' like '5a1e0000-%'
$$;
-- 所有列的「類別:id」（含不是本檔建立的），分頁接起來比對用
create function vltest.all_keys(p_res jsonb) returns text[]
language sql immutable as $$
  select coalesce(pg_catalog.array_agg((e.value ->> 'fact_type') || ':' || (e.value ->> 'id') order by e.ordinality), '{}')
  from pg_catalog.jsonb_array_elements(p_res -> 'items') with ordinality as e
$$;
create function vltest.item(p_res jsonb, p_id text) returns jsonb
language sql immutable as $$
  select e.value from pg_catalog.jsonb_array_elements(p_res -> 'items') as e
  where e.value ->> 'id' = '5a1e0000-0000-4000-8000-00000000' || p_id
$$;
create function vltest.ver(p_table text, p_id text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v integer;
begin
  execute pg_catalog.format('select t.version from %s t where t.id = $1', p_table)
    into v using ('5a1e0000-0000-4000-8000-00000000' || p_id)::uuid;
  return v;
end
$$;
create function vltest.uid(p_id text) returns uuid
language sql immutable as $$ select ('5a1e0000-0000-4000-8000-00000000' || p_id)::uuid $$;
-- 失敗時一併檢查錯誤碼與訊息
create function vltest.expect_msg(p_sql text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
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
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（直接寫入，才能控制確認時間；id 固定，後四碼當代號）
--   場地 a001 甲（已發佈、今天確認）、a002 乙（已發佈、沒有確認時間）、a003 丙（已發佈、400 天前）、
--        a004 丁（已發佈、剛好 365 天前）、a00a 庚（已發佈、今天確認）、
--        a005 草稿、a006 示意、a007 已刪除、a009 已合併（都沒有確認時間，不該出現）、a008 臺北（沒有確認時間）
--   營業時段（甲）：b001 今天、b002 31 天前、b003 剛好 30 天前、b004 已結束（100 天前）、b005 已刪除（100 天前）、
--        b006 10 天後才開始（40 天前確認）、b007 沒有確認時間（夜市，跨午夜）、b011 30 天又 1 秒前；
--        b008 草稿、b009 示意、b010 臺北、b012 庚 45 天前
--   攤位費（甲）：c001 29 天前、c002 31 天前（食品攤）、c003 已結束、c004 已刪除、c005 剛好 30 天前；c006 庚 45 天前
--   招商：甲 d001 招商中 15 天前（有報名期間與截止）、d002 招商中 13 天前、d003「招商中」但已過截止 100 天前、
--        d004 常態招商 20 天前、d005 尚未公告剛好 14 天前；
--        乙 d006 已截止 40 天前、d007 已額滿 35 天前（只剩已截止／已額滿 → 列最近的 d007）；
--        丙 d008 已截止 20 天前（最近一次在 30 天內 → 不列）；
--        丁 d009、d00a 已截止、都沒有確認時間（列 id 小的 d009）；庚 d00b 尚未公告、沒有確認時間
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '待更新測試來源');

insert into public.venues (id, name, location, location_method, status, legal_basis, is_demo,
                           verification_level, verified_at, deleted_at, deleted_reason)
values
  (vltest.uid('a001'), '待更新測試甲市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', false,
   'staff_verified', now(), null, null),
  (vltest.uid('a002'), '待更新測試乙市場', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'published', 'public_market', false,
   'unverified', null, null, null),
  (vltest.uid('a003'), '待更新測試丙市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', false,
   'staff_verified', now() - interval '400 days', null, null),
  (vltest.uid('a004'), '待更新測試丁市場', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'published', 'public_market', false,
   'staff_verified', now() - interval '365 days', null, null),
  (vltest.uid('a00a'), '待更新測試庚市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', false,
   'staff_verified', now(), null, null),
  (vltest.uid('a005'), '待更新測試草稿', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'draft', 'unknown', false,
   'unverified', null, null, null),
  (vltest.uid('a006'), '待更新測試示意', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', true,
   'unverified', null, null, null),
  (vltest.uid('a007'), '待更新測試已刪除', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', false,
   'unverified', null, now(), '測試'),
  (vltest.uid('a008'), '待更新測試臺北', 'SRID=4326;POINT(121.51358 25.02897)', 'pin', 'published', 'public_market', false,
   'unverified', null, null, null);
insert into public.venues (id, name, location, location_method, status, merged_into_id, legal_basis, verification_level, verified_at)
values (vltest.uid('a009'), '待更新測試已合併', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'merged', vltest.uid('a001'),
        'public_market', 'unverified', null);

insert into public.venue_sessions (id, venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, valid_during,
                                   source_id, verified_at, deleted_at, deleted_reason)
values
  (vltest.uid('b001'), vltest.uid('a001'), 'morning_market', '{"kind":"daily"}', '06:00', '12:00', false, daterange(null, null),
   vltest.src(), now(), null, null),
  (vltest.uid('b002'), vltest.uid('a001'), 'evening_market', '{"kind":"weekly","byday":[6]}', null, null, false,
   daterange(null, null), vltest.src(), now() - interval '31 days', null, null),
  (vltest.uid('b003'), vltest.uid('a001'), 'daytime_market', '{"kind":"daily"}', null, null, false, daterange(null, null),
   vltest.src(), now() - interval '30 days', null, null),
  (vltest.uid('b004'), vltest.uid('a001'), 'night_market', '{"kind":"daily"}', null, null, false,
   daterange(public.taipei_today() - 30, public.taipei_today()), vltest.src(), now() - interval '100 days', null, null),
  (vltest.uid('b005'), vltest.uid('a001'), 'night_market', '{"kind":"weekly","byday":[5]}', null, null, false,
   daterange(null, null), vltest.src(), now() - interval '100 days', now(), '測試'),
  (vltest.uid('b006'), vltest.uid('a001'), 'weekend_fair', '{"kind":"weekly","byday":[6,7]}', null, null, false,
   daterange(public.taipei_today() + 10, null), vltest.src(), now() - interval '40 days', null, null),
  (vltest.uid('b007'), vltest.uid('a001'), 'night_market', '{"kind":"weekly","byday":[2,5]}', '17:00', '01:00', true,
   daterange(null, null), vltest.src(), null, null, null),
  (vltest.uid('b011'), vltest.uid('a001'), 'temple_fair', '{"kind":"lunar_monthly","days":[1,15]}', null, null, false,
   daterange(null, null), vltest.src(), now() - interval '30 days 1 second', null, null),
  (vltest.uid('b008'), vltest.uid('a005'), 'morning_market', '{"kind":"daily"}', null, null, false, daterange(null, null),
   vltest.src(), null, null, null),
  (vltest.uid('b009'), vltest.uid('a006'), 'morning_market', '{"kind":"daily"}', null, null, false, daterange(null, null),
   vltest.src(), null, null, null),
  (vltest.uid('b010'), vltest.uid('a008'), 'morning_market', '{"kind":"daily"}', null, null, false, daterange(null, null),
   vltest.src(), null, null, null),
  (vltest.uid('b012'), vltest.uid('a00a'), 'morning_market', '{"kind":"daily"}', null, null, false, daterange(null, null),
   vltest.src(), now() - interval '45 days', null, null);

insert into public.stall_fee_plans (id, venue_id, plan_label, goods_scope, valid_during, source_id, verified_at,
                                    deleted_at, deleted_reason)
values
  (vltest.uid('c001'), vltest.uid('a001'), '一般攤位', 'any', daterange(public.taipei_today(), null), vltest.src(),
   now() - interval '29 days', null, null),
  (vltest.uid('c002'), vltest.uid('a001'), '一般攤位', 'food', daterange(public.taipei_today(), null), vltest.src(),
   now() - interval '31 days', null, null),
  (vltest.uid('c003'), vltest.uid('a001'), '一般攤位', 'any', daterange(public.taipei_today() - 60, public.taipei_today()),
   vltest.src(), now() - interval '100 days', null, null),
  (vltest.uid('c004'), vltest.uid('a001'), '舊攤位', 'any', daterange(public.taipei_today(), null), vltest.src(),
   now() - interval '100 days', now(), '測試'),
  (vltest.uid('c005'), vltest.uid('a001'), '角落攤位', 'any', daterange(public.taipei_today(), null), vltest.src(),
   now() - interval '30 days', null, null),
  (vltest.uid('c006'), vltest.uid('a00a'), '一般攤位', 'any', daterange(public.taipei_today(), null), vltest.src(),
   now() - interval '45 days', null, null);

insert into public.recruitments (id, venue_id, status, apply_window, deadline_at, source_id, verified_at)
values
  (vltest.uid('d001'), vltest.uid('a001'), 'open', daterange(public.taipei_today() - 5, public.taipei_today() + 10),
   now() + interval '5 days', vltest.src(), now() - interval '15 days'),
  (vltest.uid('d002'), vltest.uid('a001'), 'open', null, null, vltest.src(), now() - interval '13 days'),
  (vltest.uid('d003'), vltest.uid('a001'), 'open', null, now() - interval '1 day', vltest.src(), now() - interval '100 days'),
  (vltest.uid('d004'), vltest.uid('a001'), 'always_open', null, null, vltest.src(), now() - interval '20 days'),
  (vltest.uid('d005'), vltest.uid('a001'), 'not_announced', null, null, vltest.src(), now() - interval '14 days'),
  (vltest.uid('d006'), vltest.uid('a002'), 'closed', null, null, vltest.src(), now() - interval '40 days'),
  (vltest.uid('d007'), vltest.uid('a002'), 'full', null, null, vltest.src(), now() - interval '35 days'),
  (vltest.uid('d008'), vltest.uid('a003'), 'closed', null, null, vltest.src(), now() - interval '20 days'),
  (vltest.uid('d009'), vltest.uid('a004'), 'closed', null, null, vltest.src(), null),
  (vltest.uid('d00a'), vltest.uid('a004'), 'closed', null, null, vltest.src(), null),
  (vltest.uid('d00b'), vltest.uid('a00a'), 'not_announced', null, null, vltest.src(), null);

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_list constant regprocedure := 'public.admin_stale_facts(text,text,integer,integer)'::regprocedure;
  v_facts constant regprocedure := 'private.stale_facts(text)'::regprocedure;
  v_due constant regprocedure := 'private.stale_due()'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_list), 'admin_stale_facts 是 SECURITY DEFINER';
  assert (select p.provolatile = 's' from pg_proc p where p.oid = v_list), 'admin_stale_facts 是 stable（只讀）';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_list), 'admin_stale_facts 固定 search_path';
  assert (select not p.prosecdef and p.provolatile = 's' and 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_facts),
    'stale_facts 是一般權限、stable、固定 search_path（只在 DEFINER 函式裡用）';
  assert (select not p.prosecdef and p.provolatile = 's' and 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_due),
    'stale_due 是一般權限、stable、固定 search_path';
  assert not has_function_privilege('anon', v_list, 'execute'), 'anon 不可讀待更新清單';
  assert has_function_privilege('authenticated', v_list, 'execute'), 'authenticated 可呼叫待更新清單（函式內再檢查管理員）';
  assert not has_function_privilege('anon', v_facts, 'execute'), 'anon 不可直接呼叫 stale_facts';
  assert not has_function_privilege('authenticated', v_facts, 'execute'), 'authenticated 不可直接呼叫 stale_facts';
  assert not has_function_privilege('anon', v_due, 'execute'), 'anon 不可直接呼叫 stale_due';
  assert not has_function_privilege('authenticated', v_due, 'execute'), 'authenticated 不可直接呼叫 stale_due';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error($q$select public.admin_stale_facts()$q$, '42501', 'anon 待更新清單');
  perform vltest.expect_error($q$select * from private.stale_facts('66000')$q$, '42501', 'anon 直接呼叫 stale_facts');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_msg($q$select public.admin_stale_facts()$q$, 'PT403', '需要管理員權限%', '一般帳號');
  perform vltest.expect_error($q$select * from private.stale_facts('66000')$q$, '42501', '登入者直接呼叫 stale_facts');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_msg($q$select public.admin_stale_facts()$q$, 'PT403', '需要管理員權限%', '審核員'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_msg($q$select public.admin_stale_facts()$q$, 'PT403', '需要管理員權限%', '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, '99999')$q$, 'PT404', '找不到縣市代碼：99999', '縣市不存在');
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, null)$q$, 'PT404', '找不到縣市代碼：（空白）', '縣市空白');
  perform vltest.expect_msg($q$select public.admin_stale_facts('session')$q$, 'PT400',
    '資料類別只能是場地基本資料（venue_core）、營業時段（venue_session）、攤位費（stall_fee）或招商（recruitment）', '類別不對');
  perform vltest.expect_msg($q$select public.admin_stale_facts('')$q$, 'PT400', '資料類別只能是%', '類別空字串');
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, '66000', 0)$q$, 'PT400',
    '分頁參數超出範圍（每頁 1–50 筆、最多略過 10000 筆）', '每頁 0 筆');
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, '66000', 51)$q$, 'PT400', '分頁參數超出範圍%', '每頁 51 筆');
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, '66000', null)$q$, 'PT400', '分頁參數超出範圍%', '每頁空白');
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, '66000', 30, -1)$q$, 'PT400', '分頁參數超出範圍%', '略過 -1');
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, '66000', 30, 10001)$q$, 'PT400', '分頁參數超出範圍%', '略過 10001');
  perform vltest.expect_msg($q$select public.admin_stale_facts(null, '66000', 30, null)$q$, 'PT400', '分頁參數超出範圍%', '略過空白');
  -- 邊界值可以
  perform public.admin_stale_facts(null, '66000', 1, 0);
  perform public.admin_stale_facts(null, '66000', 50, 10000);
end
$$;

-- ---------------------------------------------------------------------
-- 清單內容：範圍、線、排序、欄位
-- ---------------------------------------------------------------------
do $$
declare
  v jsonb := public.admin_stale_facts(null, '66000', 50, 0);
  v_keys text[] := vltest.keys(v);
  i jsonb;
begin
  assert v ?& array['county_code', 'total', 'limit', 'offset', 'counts', 'due_days', 'items'] and
         (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v)) = 7, '回傳欄位：' || pg_catalog.left(v::text, 200);
  assert v ->> 'county_code' = '66000' and (v ->> 'limit')::int = 50 and (v ->> 'offset')::int = 0, '回傳縣市與分頁參數';
  assert (v ->> 'total')::int <= 50, '這份測試資料一頁放得下（排序比對才完整）：' || (v ->> 'total');
  assert v -> 'due_days' = '{"venue_core":365,"venue_session":30,"stall_fee":30,"recruitment":14}'::jsonb,
    '待更新的線：場地 365、時段 30（90 與 30 取短）、攤費 30、招商 14：' || (v -> 'due_days')::text;

  -- 沒有確認時間的最前面（同為空時依類別、id），其他由舊到新（同時間依類別）
  assert v_keys = array[
      'recruitment:d009', 'recruitment:d00b', 'venue_core:a002', 'venue_session:b007',
      'venue_core:a003', 'stall_fee:c006', 'venue_session:b012', 'venue_session:b006', 'recruitment:d007',
      'stall_fee:c002', 'venue_session:b002', 'venue_session:b011', 'recruitment:d004', 'recruitment:d001'],
    '待更新清單（範圍、線、排序）：' || v_keys::text;

  -- 每一列的欄位只有這些（不回傳建立者、刪除原因等內部欄位）
  for i in select e.value from pg_catalog.jsonb_array_elements(v -> 'items') e loop
    assert (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(i) k) =
           array['detail', 'district_name', 'due_days', 'fact_type', 'freshness', 'id', 'venue_id', 'venue_name',
                 'venue_short_id', 'verified_at', 'why'],
      '列的欄位：' || i::text;
  end loop;

  -- 場地基本資料：沒有確認時間＝歷史、400 天＝老化；細節是 null
  i := vltest.item(v, 'a002');
  assert i ->> 'venue_id' = vltest.uid('a002')::text and i ->> 'venue_name' = '待更新測試乙市場'
         and i ->> 'venue_short_id' = (select x.short_id from public.venues x where x.id = vltest.uid('a002'))
         and i ->> 'district_name' = (select d.name from public.venues x join public.districts d on d.code = x.district_code
                                       where x.id = vltest.uid('a002')),
    '場地代碼、名稱、行政區：' || i::text;
  assert i -> 'verified_at' = 'null'::jsonb and i ->> 'freshness' = 'historical' and (i ->> 'due_days')::int = 365
         and i ->> 'why' = 'overdue' and i -> 'detail' = 'null'::jsonb, '從沒確認過的場地：' || i::text;
  assert vltest.item(v, 'a003') ->> 'freshness' = 'aging', '400 天前確認的場地基本資料＝老化';

  -- 營業時段：31 天前確認，場地頁還是「近期確認」（新鮮度 90 天），但超過上線門檻 30 天要更新
  i := vltest.item(v, 'b002');
  assert i ->> 'freshness' = 'fresh' and (i ->> 'due_days')::int = 30 and i ->> 'why' = 'overdue',
    '31 天前的時段：場地頁仍新鮮、但列入待更新：' || i::text;
  assert (i ->> 'verified_at')::timestamptz = now() - interval '31 days', '回傳確認時間';
  i := vltest.item(v, 'b007');
  assert i -> 'detail' = '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[2,5]},
                           "opens_at":"17:00","closes_at":"01:00","closes_next_day":true}'::jsonb,
    '時段的細節（類型、營業日、時間 HH:MM、跨午夜）：' || (i -> 'detail')::text;
  assert vltest.item(v, 'b011') -> 'detail' ->> 'opens_at' is null and vltest.item(v, 'b011') -> 'detail' ? 'opens_at',
    '沒有時間的時段：opens_at 是 null';

  -- 攤位費：31 天前＝老化（新鮮度 30 天），細節是方案名稱與品項
  i := vltest.item(v, 'c002');
  assert i ->> 'freshness' = 'aging' and (i ->> 'due_days')::int = 30
         and i -> 'detail' = '{"plan_label":"一般攤位","goods_scope":"food"}'::jsonb, '攤位費的列：' || i::text;

  -- 招商：還在進行的超過 14 天；細節是實際狀態、報名期間結束（不含）、截止
  i := vltest.item(v, 'd001');
  assert i ->> 'freshness' = 'aging' and (i ->> 'due_days')::int = 14 and i ->> 'why' = 'overdue', '招商中 15 天前：' || i::text;
  assert i -> 'detail' ->> 'status' = 'open' and i -> 'detail' ->> 'apply_until' = (public.taipei_today() + 10)::text
         and (i -> 'detail' ->> 'deadline_at')::timestamptz = now() + interval '5 days', '招商的細節：' || (i -> 'detail')::text;
  assert vltest.item(v, 'd004') -> 'detail' ->> 'status' = 'always_open', '常態招商 20 天前要更新';
  -- 場地只剩已截止／已額滿：列最近確認的那一筆，線是 30 天
  i := vltest.item(v, 'd007');
  assert i ->> 'why' = 'latest_closed' and (i ->> 'due_days')::int = 30 and i ->> 'freshness' = 'stale'
         and i -> 'detail' = '{"status":"full","apply_until":null,"deadline_at":null}'::jsonb,
    '只剩已截止／已額滿、最近一次 35 天前：' || i::text;
  i := vltest.item(v, 'd009');
  assert i ->> 'why' = 'latest_closed' and i -> 'verified_at' = 'null'::jsonb, '都沒有確認時間：列 id 小的那一筆：' || i::text;
  assert vltest.item(v, 'd00b') ->> 'why' = 'overdue', '尚未公告、沒有確認時間＝還在進行、要更新';

  -- 四類數量（不受篩選、分頁影響）
  assert (v -> 'counts' ->> 'total')::int = (v ->> 'total')::int, '沒篩選時 total 等於四類合計';
  assert (v -> 'counts' ->> 'total')::int = (v -> 'counts' ->> 'venue_core')::int + (v -> 'counts' ->> 'venue_session')::int
         + (v -> 'counts' ->> 'stall_fee')::int + (v -> 'counts' ->> 'recruitment')::int, '合計＝四類相加';
  perform pg_catalog.set_config('vltest.counts', (v -> 'counts')::text, true);
  perform pg_catalog.set_config('vltest.full', pg_catalog.array_to_string(vltest.all_keys(v), ','), true);
end
$$;

-- 篩選與分頁
do $$
declare
  v_counts jsonb := pg_catalog.current_setting('vltest.counts')::jsonb;
  v_full text := pg_catalog.current_setting('vltest.full');
  v jsonb;
  v_pages text[];
  v_off int;
  v_size int;
begin
  v := public.admin_stale_facts('recruitment');
  assert vltest.keys(v) = array['recruitment:d009', 'recruitment:d00b', 'recruitment:d007', 'recruitment:d004', 'recruitment:d001'],
    '只看招商：' || vltest.keys(v)::text;
  assert (v ->> 'total')::int = (v_counts ->> 'recruitment')::int, '篩選後的 total＝招商的數量';
  assert v -> 'counts' = v_counts, '四類數量不受篩選影響';
  assert (select bool_and(e.value ->> 'fact_type' = 'recruitment') from pg_catalog.jsonb_array_elements(v -> 'items') e),
    '篩選後只有招商（含其他資料）';
  v := public.admin_stale_facts('venue_core');
  assert vltest.keys(v) = array['venue_core:a002', 'venue_core:a003'], '只看場地基本資料：' || vltest.keys(v)::text;
  v := public.admin_stale_facts('stall_fee');
  assert vltest.keys(v) = array['stall_fee:c006', 'stall_fee:c002'], '只看攤位費：' || vltest.keys(v)::text;
  v := public.admin_stale_facts('venue_session');
  assert vltest.keys(v) = array['venue_session:b007', 'venue_session:b012', 'venue_session:b006', 'venue_session:b002',
                                'venue_session:b011'], '只看營業時段：' || vltest.keys(v)::text;

  -- 每頁 1 筆、4 筆接起來＝一次全拿（順序穩定、不重複不遺漏）。
  -- 每頁 1 筆時，頁與頁的先後完全由分頁的排序決定（回傳陣列的排序只管同一頁之內）：
  -- 同一交易建立的資料確認時間相同（now() 不變），要靠「類別、id」才排得穩，否則換頁會重複或遺漏。
  foreach v_size in array array[1, 4] loop
    v_pages := '{}';
    v_off := 0;
    loop
      v := public.admin_stale_facts(null, '66000', v_size, v_off);
      assert (v ->> 'total')::int = (v_counts ->> 'total')::int and v -> 'counts' = v_counts, '分頁不影響 total 與數量';
      assert (v ->> 'limit')::int = v_size and (v ->> 'offset')::int = v_off, '回傳這一頁的分頁參數';
      exit when pg_catalog.jsonb_array_length(v -> 'items') = 0;
      assert pg_catalog.jsonb_array_length(v -> 'items') <= v_size, '一頁最多 ' || v_size || ' 筆';
      v_pages := v_pages || vltest.all_keys(v);
      v_off := v_off + v_size;
    end loop;
    assert pg_catalog.array_to_string(v_pages, ',') = v_full,
      '每頁 ' || v_size || ' 筆接起來與一次全拿相同：'
      || (select pg_catalog.string_agg(pg_catalog.split_part(u.k, ':', 1) || ':' || pg_catalog.right(u.k, 4), ',' order by u.o)
          from pg_catalog.unnest(v_pages) with ordinality as u(k, o));
    assert v -> 'items' = '[]'::jsonb, '超過最後一頁：空陣列';
  end loop;
end
$$;

-- 臺北市：只有臺北的場地
do $$
declare
  v jsonb := public.admin_stale_facts(null, '63000');
begin
  assert vltest.keys(v) = array['venue_core:a008', 'venue_session:b010'], '臺北市的待更新：' || vltest.keys(v)::text;
  assert v ->> 'county_code' = '63000', '回傳縣市';
end
$$;

-- ---------------------------------------------------------------------
-- 與管理首頁、場地清單一致
-- ---------------------------------------------------------------------
do $$
declare
  v jsonb := public.admin_stale_facts(null, '66000', 50, 0);
  v_list jsonb := public.admin_list_venues('66000', 'published', null, null, 50, 0);
  e jsonb;
  k text;
  n int := 0;
begin
  assert public.admin_dashboard_stats('66000') -> 'to_update' = v -> 'counts',
    '首頁待更新數＝清單的四類數量：' || (public.admin_dashboard_stats('66000') -> 'to_update')::text || ' vs ' || (v -> 'counts')::text;
  assert public.admin_dashboard_stats('63000') -> 'to_update' = public.admin_stale_facts(null, '63000') -> 'counts',
    '臺北市也一致';
  -- 場地清單標「要更新」（stale）的每一項，待更新清單都有那個場地的那一類
  assert (v_list ->> 'total')::int <= 50, '場地清單一頁放得下';
  for e in select x.value from pg_catalog.jsonb_array_elements(v_list -> 'items') x loop
    foreach k in array array['session', 'fee', 'recruitment'] loop
      if e ->> k = 'stale' then
        n := n + 1;
        assert exists (
          select 1 from pg_catalog.jsonb_array_elements(v -> 'items') s
          where s.value ->> 'venue_id' = e ->> 'id'
            and s.value ->> 'fact_type' = case k when 'session' then 'venue_session' when 'fee' then 'stall_fee' else 'recruitment' end
        ), '場地清單「' || (e ->> 'name') || '」的 ' || k || ' 要更新，待更新清單卻沒有';
      end if;
    end loop;
  end loop;
  assert n >= 4, '這份測試資料有場地清單標「要更新」的項目（乙、丁的招商，庚的時段、攤費）：' || n;
end
$$;

-- ---------------------------------------------------------------------
-- 確認之後就從清單消失，首頁同步
-- ---------------------------------------------------------------------
do $$
declare
  v0 jsonb := public.admin_stale_facts(null, '66000', 50, 0);
  v jsonb;
begin
  perform public.admin_confirm_fact('venue_session', vltest.uid('b002'), vltest.ver('public.venue_sessions', 'b002'), 'phone');
  perform public.admin_confirm_fact('recruitment', vltest.uid('d007'), vltest.ver('public.recruitments', 'd007'), 'phone');
  perform public.admin_confirm_fact('venue_core', vltest.uid('a002'), vltest.ver('public.venues', 'a002'), 'onsite');
  v := public.admin_stale_facts(null, '66000', 50, 0);
  assert not (vltest.keys(v) && array['venue_session:b002', 'recruitment:d007', 'venue_core:a002', 'recruitment:d006']),
    '確認過的不在清單裡（乙的招商最近一次剛確認，已截止的 d006 也不列）：' || vltest.keys(v)::text;
  assert (v -> 'counts' ->> 'venue_session')::int = (v0 -> 'counts' ->> 'venue_session')::int - 1
         and (v -> 'counts' ->> 'recruitment')::int = (v0 -> 'counts' ->> 'recruitment')::int - 1
         and (v -> 'counts' ->> 'venue_core')::int = (v0 -> 'counts' ->> 'venue_core')::int - 1
         and (v -> 'counts' ->> 'total')::int = (v0 -> 'counts' ->> 'total')::int - 3, '四類數量各少 1：' || (v -> 'counts')::text;
  assert public.admin_dashboard_stats('66000') -> 'to_update' = v -> 'counts', '首頁待更新數同步';
end
$$;
reset role;

-- 已截止的招商重新打開（另一筆招商中、今天確認）：只剩已截止 → 還在進行，丁的 d009 不再列
update public.recruitments set status = 'open', verified_at = now() where id = vltest.uid('d00a');

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v jsonb := public.admin_stale_facts('recruitment');
begin
  assert not (vltest.keys(v) && array['recruitment:d009', 'recruitment:d00a']),
    '場地有還在進行、新確認的招商 → 已截止的那一筆不列：' || vltest.keys(v)::text;
end
$$;
reset role;

rollback;
