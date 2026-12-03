-- =====================================================================
-- 測試 84：App 內管理模式「招商」（20261203000005）
--   admin_add_recruitment、admin_update_recruitment
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）；
--       private 的輔助函式 anon、authenticated 都不能直接呼叫
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 表單以外的欄位（可信度、確認時間、來源、場地、版本、原始的 apply_window／deadline_at）送不進來；
--       狀態、報名期間、截止與結果公告（台灣時間、24:00、2/30、年份、前後順序）、常態招商不能有截止、
--       報名方式、甄選方式、報名網址（https、空白、全形空白、帳號密碼、長度）、名額、文字長度、應備文件
--       （型別、項數、空的、太長、換行）、確認方式、公告網址不合 → PT400，而且什麼都沒寫入（來源也沒有）
--     - 新增：場地不存在、已刪除、已合併 → PT404；草稿場地可以加
--     - 成功：台灣時間換算正確（17:00 → 09:00 UTC）、報名期間結束日含當天、文字與網址去空白（含全形空白）、
--       空字串存 null、應備文件依送出順序、可信度依確認方式、確認時間＝現在、版本 1、稽核操作者是管理員、
--       有取這個場地的 advisory lock、不改場地本身、場地清單的「招商」變成 ok、anon 讀得到（已發佈場地）
--     - 重複：內容完全相同（文字去空白後，含匯入的舊資料）→ PT409，來源也退回；任一欄不同、舊的已刪除 → 可以
--     - 更新：原地更新（id 不變）、整筆換成送來的內容（沒給的清空）、版本 +1、來源換新、建立者不變、
--       稽核記下改之前的狀態；場地卡片的招商狀態從「招商中」變成「已額滿」（只能新增時做不到的事）；
--       用舊版本號重送 → PT409（訊息完整比對）；內容沒變也能送（重新確認：確認時間更新，清單從要更新變成 ok）；
--       改成跟另一筆一樣 → PT409；找不到、已刪除、場地已刪除或合併 → PT404；不能換場地
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 計數與讀整列，讓「什麼都沒寫入」的檢查不受讀取權限影響
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.audit_actors(p_table text, p_row uuid) returns uuid[]
language sql security definer set search_path = '' as $$
  select pg_catalog.array_agg(distinct a.actor_id) from private.audit_log a
  where a.table_name = p_table and a.row_id = p_row
$$;
create function vltest.last_update_diff(p_row uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select a.diff from private.audit_log a
  where a.table_name = 'recruitments' and a.row_id = p_row and a.action = 'update'
  order by a.id desc limit 1
$$;
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '招商測試來源'
$$;
-- 招商、來源的筆數（失敗時要完全沒寫入）
create function vltest.rec_counts() returns bigint[]
language sql stable security definer set search_path = '' as $$
  select array[(select pg_catalog.count(*) from public.recruitments),
               (select pg_catalog.count(*) from public.data_sources)]
$$;
-- 台灣今天 + n 天的 'YYYY-MM-DD'（測試不綁死日期：報名期間、截止都要在未來才會是「招商中」）
create function vltest.d(p_days int) returns text
language sql stable as $$
  select pg_catalog.to_char(public.taipei_today() + p_days, 'YYYY-MM-DD')
$$;
-- 場地卡片的招商狀態（實際狀態，依優先序挑一筆）
create function vltest.card_status(p_venue uuid) returns text
language sql stable security definer set search_path = '' as $$
  select c.recruitment_status from public.v_venue_cards c where c.id = p_venue
$$;
-- 場地清單的「招商」狀態（missing／stale／ok）
create function vltest.list_state(p_name text) returns text
language sql security definer set search_path = '' as $$
  select x ->> 'recruitment'
  from pg_catalog.jsonb_array_elements(public.admin_list_venues(p_query => p_name) -> 'items') as x
  where x ->> 'name' = p_name
$$;
-- 新增預期失敗：錯誤碼、訊息，並確認什麼都沒寫入
create function vltest.expect_add_error(p_venue uuid, p_rec jsonb, p_method text, p_url text,
                                        p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before bigint[] := vltest.rec_counts();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_add_recruitment(p_venue, p_rec, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.rec_counts() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入（%→%）', p_label, v_before, vltest.rec_counts();
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 更新預期失敗：錯誤碼、訊息，並確認什麼都沒寫入、那一筆也沒變
create function vltest.expect_update_error(p_id uuid, p_version int, p_rec jsonb, p_method text, p_url text,
                                           p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before bigint[] := vltest.rec_counts();
  v_row jsonb := vltest.row_of('public.recruitments', p_id);
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_update_recruitment(p_id, p_version, p_rec, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.rec_counts() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入（%→%）', p_label, v_before, vltest.rec_counts();
    end if;
    if vltest.row_of('public.recruitments', p_id) is distinct from v_row then
      raise exception 'TEST FAIL [%]: 失敗了那一筆卻被改了', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 最小可成功的招商（各案例在上面改欄位）
create function vltest.base_rec() returns jsonb language sql immutable as $$
  select '{"status":"open"}'::jsonb
$$;
-- 完整的招商（成功案例與「內容完全相同」用）：報名期間 +10～+40 天，+40 天 17:00 截止，+45 天 10:30 公告
create function vltest.full_rec() returns jsonb language sql stable as $$
  select $j${
      "status": "open",
      "apply_method": "online_form",
      "apply_url": "\u3000 https://www.example.org/apply?id=1 \t",
      "selection": "lottery",
      "quota": 30,
      "goods_restrictions": "\u3000不收活體動物\n",
      "food_safety_req": "  ",
      "required_documents": ["\u3000身分證影本", "食品業者登錄字號\t", "近三個月照片"],
      "contact_note": "\u00a0市場管理處 04-2222-3333（上班時間）\u3000"
    }$j$::jsonb
    || pg_catalog.jsonb_build_object(
         'apply_start', vltest.d(10), 'apply_end', vltest.d(40),
         'deadline_taipei', vltest.d(40) || ' 17:00', 'result_announce_taipei', vltest.d(45) || ' 10:30')
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '招商測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, verification_level, verified_at,
                           updated_at, deleted_at, deleted_reason)
values
  ('招商測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('招商測試夜市', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'published', 'public_market', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('招商測試商圈', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'published', 'public_market', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('招商測試草稿', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('招商測試已刪除', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', 'staff_verified', now(),
   now() - interval '1 day', now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, verification_level, verified_at)
select '招商測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', 'staff_verified', now()
from public.venues v where v.name = '招商測試市場';

-- 匯入的舊資料（不是經 RPC 寫的，created_by 是 null）：40 天前確認、尚未公告 → 場地清單是「要更新」
insert into public.recruitments (venue_id, status, goods_restrictions, required_documents, source_id,
                                 verification_level, verified_at)
values (vltest.vid('招商測試商圈'), 'not_announced', '限文創商品', '{身分證影本}', vltest.src(), 'unverified',
        now() - interval '40 days');
select set_config('vltest.legacy', (select r.id::text from public.recruitments r
                                    where r.venue_id = vltest.vid('招商測試商圈')), true);
-- 已刪除的招商、所屬場地已刪除或合併的招商（更新時都要 PT404）
insert into public.recruitments (venue_id, status, source_id, deleted_at, deleted_reason)
values (vltest.vid('招商測試市場'), 'open', vltest.src(), now(), '測試');
select set_config('vltest.deleted_rec', (select r.id::text from public.recruitments r
                                         where r.venue_id = vltest.vid('招商測試市場') and r.deleted_at is not null), true);
insert into public.recruitments (venue_id, status, source_id)
values (vltest.vid('招商測試已刪除'), 'open', vltest.src()), (vltest.vid('招商測試已合併'), 'open', vltest.src());
select set_config('vltest.rec_of_deleted_venue', (select r.id::text from public.recruitments r
                                                  where r.venue_id = vltest.vid('招商測試已刪除')), true);
select set_config('vltest.rec_of_merged_venue', (select r.id::text from public.recruitments r
                                                 where r.venue_id = vltest.vid('招商測試已合併')), true);

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_add constant regprocedure := 'public.admin_add_recruitment(uuid,jsonb,text,text)'::regprocedure;
  v_upd constant regprocedure := 'public.admin_update_recruitment(uuid,integer,jsonb,text,text)'::regprocedure;
  v_fn regprocedure;
begin
  foreach v_fn in array array[v_add, v_upd] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text || '（函式內再檢查管理員）';
  end loop;
  foreach v_fn in array array[
    'private.trim_ws(text)'::regprocedure,
    'private.parse_taipei_date(jsonb,text)'::regprocedure,
    'private.parse_taipei_datetime(jsonb,text)'::regprocedure,
    'private.parse_recruitment_input(jsonb)'::regprocedure,
    'private.recruitment_duplicate_exists(uuid,jsonb,uuid)'::regprocedure,
    'private.recruitment_json(uuid)'::regprocedure
  ] loop
    assert not has_function_privilege('anon', v_fn, 'execute')
           and not has_function_privilege('authenticated', v_fn, 'execute'), v_fn::text || ' 不能直接呼叫';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
  end loop;
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_add_recruitment(%L, %L, %L)',
    vltest.vid('招商測試市場'), vltest.base_rec(), 'onsite'), '42501', 'anon 新增招商');
  perform vltest.expect_error(pg_catalog.format('select public.admin_update_recruitment(%L, 1, %L, %L)',
    current_setting('vltest.legacy'), vltest.base_rec(), 'onsite'), '42501', 'anon 更新招商');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_legacy uuid := current_setting('vltest.legacy')::uuid;
begin
  perform vltest.expect_add_error(vltest.vid('招商測試市場'), vltest.base_rec(), 'onsite', null, 'PT403', '%管理員%', '一般帳號新增');
  perform vltest.expect_update_error(v_legacy, 1, vltest.base_rec(), 'onsite', null, 'PT403', '%管理員%', '一般帳號更新');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_legacy uuid := current_setting('vltest.legacy')::uuid;
begin
  perform vltest.expect_add_error(vltest.vid('招商測試市場'), vltest.base_rec(), 'onsite', null, 'PT403', '%管理員%', '審核員新增');
  perform vltest.expect_update_error(v_legacy, 1, vltest.base_rec(), 'onsite', null, 'PT403', '%管理員%', '審核員更新');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
declare
  v_legacy uuid := current_setting('vltest.legacy')::uuid;
begin
  perform vltest.expect_add_error(vltest.vid('招商測試市場'), vltest.base_rec(), 'onsite', null, 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員新增');
  perform vltest.expect_update_error(v_legacy, 1, vltest.base_rec(), 'onsite', null, 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員更新');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增的參數錯誤（管理員 aal2）：一律 PT400，什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('招商測試市場');
  b jsonb := vltest.base_rec();
begin
  perform vltest.expect_add_error(null, b, 'onsite', null, 'PT400', '缺少場地 id', '沒有場地 id');
  perform vltest.expect_add_error(v, null, 'onsite', null, 'PT400', '%JSON 物件%', '資料是 null');
  perform vltest.expect_add_error(v, '[]', 'onsite', null, 'PT400', '%JSON 物件%', '資料不是物件');
  perform vltest.expect_add_error(v, b, null, null, 'PT400', '確認方式只能是%', '沒有確認方式');
  perform vltest.expect_add_error(v, b, 'email', null, 'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_add_error(v, b, 'official_notice', null, 'PT400', '%要附上公告網址%', '官方公告沒附網址');
  perform vltest.expect_add_error(v, b, 'official_notice', 'http://example.com/a', 'PT400', '%https://%', 'http 公告網址');

  -- 表單以外的欄位
  perform vltest.expect_add_error(v, b || '{"verification_level":"official_confirmed"}', 'onsite', null, 'PT400',
    '不允許的欄位：verification_level', '不能自己指定可信度');
  perform vltest.expect_add_error(v, b || '{"verified_at":"2020-01-01T00:00:00Z","source_id":null}', 'onsite', null, 'PT400',
    '不允許的欄位：source_id, verified_at', '不能自己指定來源與確認時間');
  perform vltest.expect_add_error(v, b || '{"venue_id":"00000000-0000-4000-8000-000000000000","version":3}', 'onsite', null,
    'PT400', '不允許的欄位：venue_id, version', '不能指定場地與版本');
  perform vltest.expect_add_error(v, b || '{"apply_window":"[2026-12-01,2026-12-31)","deadline_at":"2026-12-30T09:00:00Z"}',
    'onsite', null, 'PT400', '不允許的欄位：apply_window, deadline_at', '不收原始的期間與時刻（時區、含不含當天會搞錯）');

  -- 狀態
  perform vltest.expect_add_error(v, b - 'status', 'onsite', null, 'PT400', '請選招商狀態%', '沒有狀態');
  perform vltest.expect_add_error(v, '{"status":"paused"}', 'onsite', null, 'PT400', '請選招商狀態%', '不認得的狀態');
  perform vltest.expect_add_error(v, '{"status":1}', 'onsite', null, 'PT400', '請選招商狀態%', '狀態不是文字');

  -- 報名期間
  perform vltest.expect_add_error(v, b || '{"apply_start":"2026/12/01"}', 'onsite', null, 'PT400',
    '報名開始日要寫成 2026-12-30 這樣的日期', '斜線日期');
  perform vltest.expect_add_error(v, b || '{"apply_start":"2026-12-1"}', 'onsite', null, 'PT400',
    '報名開始日要寫成 2026-12-30 這樣的日期', '日沒補零');
  perform vltest.expect_add_error(v, b || '{"apply_start":20261201}', 'onsite', null, 'PT400',
    '報名開始日要寫成 2026-12-30 這樣的日期', '日期是數字');
  perform vltest.expect_add_error(v, b || '{"apply_end":"2026-02-30"}', 'onsite', null, 'PT400',
    '報名結束日不是有效的日期：2026-02-30', '2 月 30 日');
  perform vltest.expect_add_error(v, b || '{"apply_end":"2026-13-01"}', 'onsite', null, 'PT400',
    '報名結束日不是有效的日期：2026-13-01', '13 月');
  perform vltest.expect_add_error(v, b || '{"apply_start":"1999-12-31"}', 'onsite', null, 'PT400',
    '報名開始日的年份要在 2000–2099 之間', '1999 年');
  perform vltest.expect_add_error(v, b || '{"apply_end":"2100-01-01"}', 'onsite', null, 'PT400',
    '報名結束日的年份要在 2000–2099 之間', '2100 年');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('apply_start', vltest.d(10), 'apply_end', vltest.d(9)),
    'onsite', null, 'PT400', '報名結束日不能早於開始日', '結束日早於開始日');

  -- 截止、結果公告
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2026-12-30"}', 'onsite', null, 'PT400',
    '截止時間要寫成 2026-12-30 17:00 這樣的台灣時間（24 小時制）', '截止沒有時間');
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2026-12-30 24:00"}', 'onsite', null, 'PT400',
    '截止時間要寫成%', '24:00（PostgreSQL 會當成隔天 0 點）');
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2026-12-30 17:60"}', 'onsite', null, 'PT400',
    '截止時間要寫成%', '60 分');
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2026-12-30T17:00"}', 'onsite', null, 'PT400',
    '截止時間要寫成%', 'ISO 的 T');
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2026-12-30 7:00"}', 'onsite', null, 'PT400',
    '截止時間要寫成%', '時沒補零');
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2026-12-30 17:00+00"}', 'onsite', null, 'PT400',
    '截止時間要寫成%', '帶時區（只收台灣時間）');
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2026-02-30 10:00"}', 'onsite', null, 'PT400',
    '截止時間不是有效的日期：2026-02-30 10:00', '截止 2 月 30 日');
  perform vltest.expect_add_error(v, b || '{"deadline_taipei":"2100-01-01 00:00"}', 'onsite', null, 'PT400',
    '截止時間的年份要在 2000–2099 之間', '截止 2100 年');
  perform vltest.expect_add_error(v, b || '{"result_announce_taipei":"2026/12/30 10:00"}', 'onsite', null, 'PT400',
    '結果公告時間要寫成%', '結果公告斜線日期');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('apply_start', vltest.d(10),
      'deadline_taipei', vltest.d(9) || ' 17:00'), 'onsite', null, 'PT400', '截止時間不能早於報名開始日', '截止早於開始日');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('apply_end', vltest.d(20),
      'deadline_taipei', vltest.d(21) || ' 09:00'), 'onsite', null, 'PT400',
    '截止時間要在報名期間內（截止那天就是報名期間的最後一天）', '截止晚於結束日');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('deadline_taipei', vltest.d(20) || ' 17:00',
      'result_announce_taipei', vltest.d(20) || ' 16:59'), 'onsite', null, 'PT400',
    '結果公告時間不能早於截止時間', '公告早於截止');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('apply_start', vltest.d(10),
      'result_announce_taipei', vltest.d(9) || ' 10:00'), 'onsite', null, 'PT400',
    '結果公告時間不能早於報名開始日', '公告早於開始日');
  perform vltest.expect_add_error(v, pg_catalog.jsonb_build_object('status', 'always_open', 'apply_end', vltest.d(20)),
    'onsite', null, 'PT400', '常態招商沒有截止日；有截止日請選「招商中」', '常態招商有結束日');
  perform vltest.expect_add_error(v, pg_catalog.jsonb_build_object('status', 'always_open',
      'deadline_taipei', vltest.d(20) || ' 17:00'), 'onsite', null, 'PT400', '常態招商沒有截止日%', '常態招商有截止時間');

  -- 報名方式、甄選方式
  perform vltest.expect_add_error(v, b || '{"apply_method":"fax"}', 'onsite', null, 'PT400', '不認得的報名方式：fax', '傳真');
  perform vltest.expect_add_error(v, b || '{"apply_method":1}', 'onsite', null, 'PT400', '不認得的報名方式：1', '報名方式是數字');
  perform vltest.expect_add_error(v, b || '{"selection":"auction"}', 'onsite', null, 'PT400', '不認得的甄選方式：auction', '拍賣');

  -- 報名網址
  perform vltest.expect_add_error(v, b || '{"apply_url":"http://example.org/a"}', 'onsite', null, 'PT400',
    '報名網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字', 'http');
  perform vltest.expect_add_error(v, b || '{"apply_url":"javascript:alert(1)"}', 'onsite', null, 'PT400',
    '報名網址要以 https://%', 'javascript:');
  perform vltest.expect_add_error(v, b || '{"apply_url":"https://"}', 'onsite', null, 'PT400', '報名網址要以 https://%', '沒有主機');
  perform vltest.expect_add_error(v, b || '{"apply_url":"https://exa mple.org/"}', 'onsite', null, 'PT400',
    '報名網址要以 https://%', '中間有空白');
  perform vltest.expect_add_error(v, b || '{"apply_url":"https://example.org/a\u3000b"}', 'onsite', null, 'PT400',
    '報名網址要以 https://%', '中間有全形空白');
  -- 零寬的 BOM：[:space:]、[:cntrl:] 都不認得（全形空白在某些語系也不認得），要靠與 JS trim 相同的空白字元集擋下
  perform vltest.expect_add_error(v, b || '{"apply_url":"https://example.org/a\ufeffb"}', 'onsite', null, 'PT400',
    '報名網址要以 https://%', '中間有零寬的 BOM');
  perform vltest.expect_add_error(v, b || '{"apply_url":"https://user:pw@example.org/"}', 'onsite', null, 'PT400',
    '報名網址要以 https://%', '帳號密碼');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('apply_url',
      'https://example.org/' || pg_catalog.repeat('a', 2029)), 'onsite', null, 'PT400', '報名網址要以 https://%', '2049 字');
  perform vltest.expect_add_error(v, b || '{"apply_url":123}', 'onsite', null, 'PT400', '報名網址必須是文字', '網址是數字');

  -- 名額
  perform vltest.expect_add_error(v, b || '{"quota":0}', 'onsite', null, 'PT400', '名額要是 1–10000 的整數', '名額 0');
  perform vltest.expect_add_error(v, b || '{"quota":10001}', 'onsite', null, 'PT400', '名額要是 1–10000 的整數', '名額 10001');
  perform vltest.expect_add_error(v, b || '{"quota":-1}', 'onsite', null, 'PT400', '名額要是 1–10000 的整數', '負的名額');
  perform vltest.expect_add_error(v, b || '{"quota":1.5}', 'onsite', null, 'PT400', '名額要是 1–10000 的整數', '有小數的名額');
  perform vltest.expect_add_error(v, b || '{"quota":1e20}', 'onsite', null, 'PT400', '名額要是 1–10000 的整數',
    '超大數字不會讓轉型出錯');
  perform vltest.expect_add_error(v, b || '{"quota":"30"}', 'onsite', null, 'PT400', '名額要是數字', '名額是字串');

  -- 文字欄位
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('goods_restrictions', pg_catalog.repeat('限', 501)),
    'onsite', null, 'PT400', '品項限制最多 500 字', '品項限制 501 字');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('food_safety_req', pg_catalog.repeat('食', 501)),
    'onsite', null, 'PT400', '食安要求最多 500 字', '食安要求 501 字');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('contact_note', pg_catalog.repeat('聯', 501)),
    'onsite', null, 'PT400', '聯絡說明最多 500 字', '聯絡說明 501 字');
  perform vltest.expect_add_error(v, b || '{"goods_restrictions":["不收活體動物"]}', 'onsite', null, 'PT400',
    '這些欄位必須是文字：goods_restrictions', '品項限制不是文字');
  perform vltest.expect_add_error(v, b || '{"contact_note":123,"food_safety_req":true}', 'onsite', null, 'PT400',
    '這些欄位必須是文字：contact_note, food_safety_req', '兩個欄位不是文字');

  -- 應備文件
  perform vltest.expect_add_error(v, b || '{"required_documents":"身分證影本"}', 'onsite', null, 'PT400',
    '應備文件要是清單（一項一個）', '應備文件不是陣列');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('required_documents',
      (select pg_catalog.jsonb_agg('文件' || g) from pg_catalog.generate_series(1, 21) as g)), 'onsite', null, 'PT400',
    '應備文件最多 20 項', '21 項');
  perform vltest.expect_add_error(v, b || '{"required_documents":[1]}', 'onsite', null, 'PT400',
    '第 1 項應備文件要是文字', '文件是數字');
  perform vltest.expect_add_error(v, b || '{"required_documents":[null]}', 'onsite', null, 'PT400',
    '第 1 項應備文件要是文字', '文件是 null');
  perform vltest.expect_add_error(v, b || '{"required_documents":["身分證影本","  "]}', 'onsite', null, 'PT400',
    '第 2 項應備文件要 1–100 字', '第 2 項是空白');
  perform vltest.expect_add_error(v, b || '{"required_documents":["\u3000"]}', 'onsite', null, 'PT400',
    '第 1 項應備文件要 1–100 字', '只有全形空白');
  perform vltest.expect_add_error(v, b || pg_catalog.jsonb_build_object('required_documents',
      pg_catalog.jsonb_build_array(pg_catalog.repeat('文', 101))), 'onsite', null, 'PT400', '第 1 項應備文件要 1–100 字', '101 字');
  perform vltest.expect_add_error(v, b || '{"required_documents":["身分證\n影本"]}', 'onsite', null, 'PT400',
    '第 1 項應備文件不能換行（一項寫一行）', '項目中間換行');
  perform vltest.expect_add_error(v, b || '{"required_documents":["身分證\u2028影本"]}', 'onsite', null, 'PT400',
    '第 1 項應備文件不能換行%', '項目中間有 Unicode 換行');

  -- 找不到場地
  perform vltest.expect_add_error('00000000-0000-4000-8000-000000000000', b, 'onsite', null, 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_add_error(vltest.vid('招商測試已刪除'), b, 'onsite', null, 'PT404', '找不到這個場地%', '已刪除的場地');
  perform vltest.expect_add_error(vltest.vid('招商測試已合併'), b, 'onsite', null, 'PT404', '找不到這個場地%', '已合併的場地');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增成功：完整的招商（現場確認）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('招商測試市場');
  v_venue_before jsonb := vltest.row_of('public.venues', v);
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
begin
  assert vltest.list_state('招商測試市場') = 'missing', '新增前場地清單的招商是「缺」';
  assert not vltest.holds_advisory_lock('admin_recruitment:' || v::text), '新增前沒有這個場地的鎖（失敗的請求退回時一起放掉）';
  v_res := public.admin_add_recruitment(v, vltest.full_rec(), 'onsite', '   ');
  perform set_config('vltest.rec_full', v_res ->> 'id', true);

  -- 回傳值
  assert v_res ->> 'venue_id' = v::text, '回傳場地 id';
  assert v_res ->> 'status' = 'open', '狀態';
  assert v_res ->> 'apply_window' = pg_catalog.format('[%s,%s)', vltest.d(10), vltest.d(41)),
    '報名期間結束日含當天：存成 [開始, 結束隔天)';
  assert (v_res ->> 'deadline_at')::timestamptz = (vltest.d(40) || ' 09:00:00+00')::timestamptz,
    '截止 17:00（台灣）＝ 09:00 UTC';
  assert (v_res ->> 'result_announce_at')::timestamptz = (vltest.d(45) || ' 02:30:00+00')::timestamptz,
    '公告 10:30（台灣）＝ 02:30 UTC';
  assert v_res ->> 'apply_method' = 'online_form' and v_res ->> 'selection' = 'lottery', '報名、甄選方式';
  assert v_res ->> 'apply_url' = 'https://www.example.org/apply?id=1', '報名網址去頭尾空白（含全形空白、tab）';
  assert (v_res ->> 'quota')::int = 30, '名額';
  assert v_res ->> 'goods_restrictions' = '不收活體動物', '品項限制去空白（全形空白、換行）';
  assert v_res -> 'food_safety_req' = 'null'::jsonb, '只有空白的食安要求存 null';
  assert v_res -> 'required_documents' = '["身分證影本", "食品業者登錄字號", "近三個月照片"]'::jsonb,
    '應備文件去空白、依送出順序';
  assert v_res ->> 'contact_note' = '市場管理處 04-2222-3333（上班時間）', '聯絡說明去空白（不換行空白、全形空白）';
  assert v_res ->> 'verification_level' = 'staff_verified', '現場確認 → staff_verified';
  assert (v_res ->> 'verified_at')::timestamptz = now(), '確認時間＝現在（同一交易）';
  assert (v_res ->> 'version')::int = 1, '新列版本 1';

  -- 資料庫裡的值與回傳一致
  v_row := vltest.row_of('public.recruitments', (v_res ->> 'id')::uuid);
  assert v_row ->> 'apply_window' = v_res ->> 'apply_window', '期間一致';
  assert v_row -> 'required_documents' = v_res -> 'required_documents', '應備文件一致';
  assert v_row ->> 'source_id' = v_res ->> 'source_id', '來源一致';
  assert v_row ->> 'created_by' = vltest.admin_id()::text, '建立者是管理員';
  assert v_row -> 'deleted_at' = 'null'::jsonb, '沒有被刪除';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'field_visit' and v_src ->> 'title' = '攤販人生' and v_src -> 'url' = 'null'::jsonb,
    '現場確認的來源（只有空白的網址當成沒給）';

  -- 稽核、鎖、場地本身不變
  assert vltest.audit_actors('recruitments', (v_res ->> 'id')::uuid) = array[vltest.admin_id()], '招商稽核操作者是管理員';
  assert vltest.audit_actors('data_sources', (v_res ->> 'source_id')::uuid) = array[vltest.admin_id()], '來源稽核操作者是管理員';
  assert vltest.holds_advisory_lock('admin_recruitment:' || v::text), '有取這個場地的 advisory lock';
  assert vltest.row_of('public.venues', v) = v_venue_before, '場地本身沒有被改（更新時間不變，清單順序不跳動）';

  -- 場地清單：招商變成 ok；場地卡片：招商中
  assert vltest.list_state('招商測試市場') = 'ok', '場地清單的招商狀態變成 ok';
  assert vltest.card_status(v) = 'open', '場地卡片顯示招商中';
end
$$;
reset role;

-- anon 讀得到新招商（已發佈場地）
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.recruitments r
          where r.id = current_setting('vltest.rec_full')::uuid and r.status = 'open' and r.quota = 30
            and r.required_documents = '{身分證影本,食品業者登錄字號,近三個月照片}') = 1, 'anon 讀得到新招商';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 確認方式、草稿場地、最少欄位、重複
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('招商測試市場');
  v_res jsonb;
  v_src jsonb;
begin
  -- 官方公告：可信度 official_confirmed、來源標題是網址主機名稱；只給狀態 → 其他都是空的
  v_res := public.admin_add_recruitment(v, '{"status":"not_announced"}', 'official_notice', 'https://www.taichung.gov.tw/notice/9');
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告 → official_confirmed';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'title' = 'www.taichung.gov.tw', '公告來源';
  assert v_res -> 'apply_window' = 'null'::jsonb and v_res -> 'deadline_at' = 'null'::jsonb
         and v_res -> 'result_announce_at' = 'null'::jsonb and v_res -> 'apply_method' = 'null'::jsonb
         and v_res -> 'apply_url' = 'null'::jsonb and v_res -> 'quota' = 'null'::jsonb
         and v_res -> 'contact_note' = 'null'::jsonb, '沒給的欄位都是空的';
  assert v_res -> 'required_documents' = '[]'::jsonb, '沒給應備文件 → 空清單';

  -- 電話：staff_verified；草稿場地也可以加；只給開始日 → [開始,)；常態招商可以有開始日
  v_res := public.admin_add_recruitment(vltest.vid('招商測試草稿'),
    pg_catalog.jsonb_build_object('status', 'always_open', 'apply_start', vltest.d(0)), 'phone', null);
  perform set_config('vltest.rec_draft', v_res ->> 'id', true);
  assert v_res ->> 'verification_level' = 'staff_verified', '電話 → staff_verified';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'phone_call', '電話來源';
  assert v_res ->> 'apply_window' = pg_catalog.format('[%s,)', vltest.d(0)), '只給開始日 → 沒有結束';

  -- 只給結束日 → (,結束隔天)；截止就在結束日當天 23:59 → 可以；年份邊界 2099 可以
  v_res := public.admin_add_recruitment(vltest.vid('招商測試草稿'), pg_catalog.jsonb_build_object('status', 'open',
    'apply_end', vltest.d(5), 'deadline_taipei', vltest.d(5) || ' 23:59', 'result_announce_taipei', '2099-12-31 23:59'),
    'onsite', null);
  assert v_res ->> 'apply_window' = pg_catalog.format('(,%s)', vltest.d(6)), '只給結束日 → 沒有開始';
  assert (v_res ->> 'deadline_at')::timestamptz = (vltest.d(5) || ' 15:59:00+00')::timestamptz, '23:59（台灣）＝ 15:59 UTC';

  -- 重複：內容完全相同 → PT409，來源也退回。第一個案例比對完整訊息：
  -- App 的網路錯誤說明靠這段字讓人知道其實已經成功；訊息只寫事實（migration 推上去後改不了）
  perform vltest.expect_add_error(v, vltest.full_rec(), 'onsite', null, 'PT409',
    '這個場地已經有一筆內容完全相同的招商資訊（剛剛送出過的話，就是已經存好了），不用重複新增', '完全相同（重送）');
  perform vltest.expect_add_error(v, vltest.full_rec(), 'official_notice', 'https://www.taichung.gov.tw/notice/1', 'PT409',
    '這個場地已經有一筆內容完全相同的招商資訊%', '確認方式不同也算重複（內容一樣）');
  perform vltest.expect_add_error(v, vltest.full_rec() || '{"goods_restrictions":"不收活體動物\u3000\u3000",
      "contact_note":"市場管理處 04-2222-3333（上班時間）"}', 'phone', null, 'PT409',
    '這個場地已經有一筆內容完全相同的招商資訊%', '頭尾空白不算差別');
  -- 任一欄不同 → 可以
  perform public.admin_add_recruitment(v, vltest.full_rec() || '{"quota":31}', 'onsite', null);
  perform public.admin_add_recruitment(v, vltest.full_rec() || '{"required_documents":["近三個月照片","身分證影本","食品業者登錄字號"]}',
    'onsite', null);
  perform public.admin_add_recruitment(v, vltest.full_rec() || '{"apply_url":null}', 'onsite', null);

  -- 匯入的舊資料文字帶空白：看起來一樣也算重複；已刪除的不算
  insert into public.recruitments (venue_id, status, goods_restrictions, contact_note, required_documents, source_id)
  values (v, 'full', E'\u3000限手作 ', null, array[' 報名表'], vltest.src());
  perform vltest.expect_add_error(v, '{"status":"full","goods_restrictions":"限手作","required_documents":["報名表"]}',
    'onsite', null, 'PT409', '這個場地已經有一筆內容完全相同的招商資訊%', '舊資料帶空白');
  perform public.admin_add_recruitment(v, '{"status":"open"}', 'onsite', null);
  perform vltest.expect_add_error(v, '{"status":"open"}', 'onsite', null, 'PT409', '這個場地已經有一筆內容完全相同的招商資訊%',
    '只有狀態也會擋重送');
  update public.recruitments set deleted_at = now(), deleted_reason = '測試'
  where venue_id = v and status = 'open' and apply_window is null and quota is null and deleted_at is null;
  perform public.admin_add_recruitment(v, '{"status":"open"}', 'onsite', null);
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 更新的參數錯誤、找不到、版本衝突
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_legacy uuid := current_setting('vltest.legacy')::uuid;
  b jsonb := vltest.base_rec();
begin
  perform vltest.expect_update_error(null, 1, b, 'onsite', null, 'PT400', '缺少招商資訊 id', '沒有 id');
  perform vltest.expect_update_error(v_legacy, null, b, 'onsite', null, 'PT400', '缺少版本號%', '沒有版本號');
  perform vltest.expect_update_error(v_legacy, 0, b, 'onsite', null, 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_update_error(v_legacy, 1, b, 'line', null, 'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_update_error(v_legacy, 1, null, 'onsite', null, 'PT400', '%JSON 物件%', '資料是 null');
  perform vltest.expect_update_error(v_legacy, 1, b || pg_catalog.jsonb_build_object('venue_id', vltest.vid('招商測試市場')),
    'onsite', null, 'PT400', '不允許的欄位：venue_id', '不能把招商搬到別的場地');
  perform vltest.expect_update_error(v_legacy, 1, pg_catalog.jsonb_build_object('status', 'always_open',
      'deadline_taipei', vltest.d(3) || ' 17:00'), 'onsite', null, 'PT400', '常態招商沒有截止日%', '更新也套用同一套欄位規則');
  perform vltest.expect_update_error(v_legacy, 1, b, 'official_notice', null, 'PT400', '%要附上公告網址%', '官方公告沒附網址');

  perform vltest.expect_update_error('00000000-0000-4000-8000-000000000000', 1, b, 'onsite', null, 'PT404',
    '找不到這筆招商資訊（可能已經刪除）', '不存在的招商');
  perform vltest.expect_update_error(current_setting('vltest.deleted_rec')::uuid, 1, b, 'onsite', null, 'PT404',
    '找不到這筆招商資訊%', '已刪除的招商');
  perform vltest.expect_update_error(current_setting('vltest.rec_of_deleted_venue')::uuid, 1, b, 'onsite', null, 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '場地已刪除');
  perform vltest.expect_update_error(current_setting('vltest.rec_of_merged_venue')::uuid, 1, b, 'onsite', null, 'PT404',
    '找不到這個場地%', '場地已合併');

  -- 版本不同：完整比對訊息（App 靠「已經存好了」讓斷線重送的人知道其實成功了）
  perform vltest.expect_update_error(v_legacy, 2, b, 'onsite', null, 'PT409',
    '這筆招商資訊在你打開之後被改過了（剛剛送出過的話，就是已經存好了）；請回場地管理頁重新整理，看過最新內容再改',
    '版本號不同');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 更新成功：招商中 → 已額滿（場地卡片跟著變）、重送、稽核
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('招商測試夜市');
  v_add jsonb;
  v_res jsonb;
  v_row jsonb;
  v_diff jsonb;
begin
  v_add := public.admin_add_recruitment(v, pg_catalog.jsonb_build_object('status', 'open', 'apply_end', vltest.d(30),
    'quota', 20, 'apply_method', 'onsite'), 'onsite', null);
  assert vltest.card_status(v) = 'open', '更新前場地卡片是招商中';

  v_res := public.admin_update_recruitment((v_add ->> 'id')::uuid, 1, '{"status":"full","contact_note":"夜市自治會"}', 'phone', null);
  assert v_res ->> 'id' = v_add ->> 'id', '原地更新：id 不變（之後的截止提醒綁得住）';
  assert (v_res ->> 'version')::int = 2, '版本 +1';
  assert v_res ->> 'status' = 'full', '狀態改成已額滿';
  assert v_res -> 'apply_window' = 'null'::jsonb and v_res -> 'quota' = 'null'::jsonb and v_res -> 'apply_method' = 'null'::jsonb,
    '整筆換成送來的內容：沒給的欄位清空';
  assert v_res ->> 'contact_note' = '夜市自治會', '新的聯絡說明';
  assert v_res ->> 'source_id' <> v_add ->> 'source_id', '來源換新';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'phone_call', '新來源是電話確認';
  assert v_res ->> 'verification_level' = 'staff_verified', '電話 → staff_verified';
  assert vltest.card_status(v) = 'full', '場地卡片從招商中變成已額滿（只能新增時做不到）';
  assert vltest.holds_advisory_lock('admin_recruitment:' || v::text), '更新也取同一把場地 advisory lock';

  v_row := vltest.row_of('public.recruitments', (v_res ->> 'id')::uuid);
  assert v_row ->> 'created_by' = vltest.admin_id()::text, '建立者不變';
  v_diff := vltest.last_update_diff((v_res ->> 'id')::uuid);
  assert v_diff -> 'status' ->> 'old' = 'open' and v_diff -> 'status' ->> 'new' = 'full', '稽核記下改之前的狀態';
  assert (v_diff -> 'quota' ->> 'old')::int = 20, '稽核記下被清掉的名額';
  assert vltest.audit_actors('recruitments', (v_res ->> 'id')::uuid) = array[vltest.admin_id()], '更新的稽核操作者是管理員';

  -- 回應在路上斷了、App 用舊版本號重送 → PT409，不會再改一次
  perform vltest.expect_update_error((v_res ->> 'id')::uuid, 1, '{"status":"full","contact_note":"夜市自治會"}', 'phone', null,
    'PT409', '這筆招商資訊在你打開之後被改過了%', '舊版本號重送');
  -- 用新版本號可以再改（已額滿 → 已截止）
  v_res := public.admin_update_recruitment((v_res ->> 'id')::uuid, 2, '{"status":"closed"}', 'onsite', null);
  assert (v_res ->> 'version')::int = 3 and vltest.card_status(v) = 'closed', '再改一次：已截止';

  -- 草稿場地的招商也能更新
  v_res := public.admin_update_recruitment(current_setting('vltest.rec_draft')::uuid, 1, '{"status":"not_announced"}', 'phone', null);
  assert v_res ->> 'status' = 'not_announced' and (v_res ->> 'version')::int = 2, '草稿場地的招商也能更新';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 重新確認（內容沒變）、改成跟另一筆一樣
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_legacy uuid := current_setting('vltest.legacy')::uuid;
  v_full uuid := current_setting('vltest.rec_full')::uuid;
  v_res jsonb;
begin
  -- 匯入的舊資料 40 天前確認 → 要更新；表單帶出原本的內容再送 → 確認時間＝現在，清單變成 ok
  assert vltest.list_state('招商測試商圈') = 'stale', '舊資料：場地清單的招商是「要更新」';
  -- 這個場地在這個交易裡還沒被新增過（舊資料是直接寫入的）：鎖一定是這次更新取的
  assert not vltest.holds_advisory_lock('admin_recruitment:' || vltest.vid('招商測試商圈')::text), '更新前沒有這個場地的鎖';
  v_res := public.admin_update_recruitment(v_legacy, 1,
    '{"status":"not_announced","goods_restrictions":"限文創商品","required_documents":["身分證影本"]}', 'onsite', null);
  assert (v_res ->> 'verified_at')::timestamptz = now(), '重新確認：確認時間＝現在';
  assert vltest.holds_advisory_lock('admin_recruitment:' || vltest.vid('招商測試商圈')::text),
    '更新取的是跟新增同一把場地鎖（新增、更新的重複檢查不會互相插隊）';
  assert v_res ->> 'verification_level' = 'staff_verified', '可信度依這次的確認方式';
  assert (v_res ->> 'version')::int = 2, '來源與確認時間換了，版本 +1';
  assert vltest.list_state('招商測試商圈') = 'ok', '重新確認後場地清單變成 ok';
  assert vltest.row_of('public.recruitments', v_legacy) -> 'created_by' = 'null'::jsonb, '匯入資料的建立者保持空的';
  assert (select pg_catalog.count(*) from public.recruitments r where r.venue_id = vltest.vid('招商測試商圈')) = 1,
    '沒有多出一筆';

  -- 完整的那一筆原樣重新確認 → 可以（不跟自己比重複）
  v_res := public.admin_update_recruitment(v_full, 1, vltest.full_rec(), 'official_notice', 'https://www.taichung.gov.tw/notice/2');
  assert (v_res ->> 'version')::int = 2 and v_res ->> 'verification_level' = 'official_confirmed', '原樣重新確認（官方公告）';

  -- 把「名額 31」那一筆改成跟完整的那一筆一模一樣 → PT409
  perform vltest.expect_update_error(
    (select r.id from public.recruitments r where r.venue_id = vltest.vid('招商測試市場') and r.quota = 31 and r.deleted_at is null),
    1, vltest.full_rec(), 'onsite', null, 'PT409', '這個場地已經有另一筆內容完全相同的招商資訊，不用改成一樣的', '改成跟另一筆一樣');
end
$$;
reset role;

rollback;
\o
