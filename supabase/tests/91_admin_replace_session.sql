-- =====================================================================
-- 測試 91：App 內管理模式「修改／結束營業時段」（20261203000009）
--   admin_replace_session（從某天起改 change／更正 correct／結束 end），以及從 admin_add_session 抽出來共用的
--   private.normalize_session（admin_add_session 的行為由測試 89 原封不動驗證）
--     - 結構：RPC 是 SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）；
--       private 輔助函式 anon／authenticated 都不能直接呼叫
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入、舊時段沒變：缺 id、缺版本號、不認得的修改方式、日期與修改方式不搭、
--       結束卻送了時段內容、時段內容不合（與新增同一套規則，抽樣）、確認方式或公告網址不合、檢查的先後順序、
--       從某天起改的日期（不晚於開始日、一年前、一年內、不早於結束日）、結束的最後一天（早於開始日、一年前、一年內、
--       不能延後或同一天）、內容和原本一樣（含舊資料沒整理過、沒有時間）
--     - PT404：時段不存在、已刪除（含剛更正過＝連按兩次）、場地已刪除或已合併
--     - PT409：版本號不符（含連按兩次）、時段已經結束（含昨天是最後一天）、同場地另一個一樣的時段期間重疊
--     - 從某天起改成功：舊時段期間結束在生效日（不含）、確認時間與內容不變、版本號＋1、稽核記到管理員；
--       新時段從生效日開始、沿用舊時段的結束日；來源、可信度依確認方式；有取這個場地的鎖；場地本身沒變；
--       待更新清單：生效日在過去 → 新舊都不列，在未來 → 舊時段照舊列；連續修改期間接續不重疊；
--       最後一天是今天的時段從今天改、一年前與一年後的邊界都可以
--     - 更正成功：舊時段軟刪除（刪除原因「更正」）、新時段沿用舊時段的期間；只改類型、營業日、開始時間、
--       結束時間或備註其中一項都算有改；已結束的一樣時段、期間不重疊的一樣時段、別的場地的一樣時段、
--       只差類型／營業日／開始時間／結束時間其中一項的時段都不算重複
--     - 結束成功：同一列的期間結束在不再營業的第一天、內容不變、來源與確認時間換成這次的、沒有新增時段；
--       可以再提早、不能延後；過去的日期馬上結束；只營業一天、一年前與一年後的邊界都可以；結束之後還能從某天起改
--     - anon：從某天起改的新舊時段、結束的時段都讀得到（App 依期間決定要不要列），更正掉的讀不到
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列，讓「什麼都沒寫入」的檢查不受讀取權限影響
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '改時段測試來源'
$$;
-- 測試資料的時段 id（建立時存在交易設定裡）
create function vltest.s(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.ses_' || p_key)::uuid
$$;
-- 建一個時段（確認時間 200 天前）；跨午夜旗標照表的 CHECK 算
create function vltest.mk_session(p_key text, p_venue uuid, p_type public.session_type, p_rule jsonb,
                                  p_open time, p_close time, p_range daterange, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, note,
                                     valid_during, source_id, verification_level, verified_at)
  values (p_venue, p_type, p_rule, p_open, p_close, coalesce(p_close <= p_open, false), p_note,
          p_range, vltest.src(), 'staff_verified', pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.ses_' || p_key, v::text, true);
  return v;
end
$$;
-- 時段、來源、稽核的完整狀態（失敗時要完全沒變：沒有新列、舊時段也沒被改）
create function vltest.ses_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'sessions', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) order by s.id) from public.venue_sessions s),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.n_sessions() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.venue_sessions
$$;
-- 某列最後一筆稽核（動作、操作者、改了哪些欄位）
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 某場地某類型未刪除時段的期間（依開始日；deleted_at 不開放給 authenticated 讀，所以繞過權限）
create function vltest.ranges(p_venue uuid, p_type public.session_type) returns text[]
language sql stable security definer set search_path = '' as $$
  select pg_catalog.array_agg(s.valid_during::text order by pg_catalog.lower(s.valid_during) nulls first)
  from public.venue_sessions s where s.venue_id = p_venue and s.session_type = p_type and s.deleted_at is null
$$;
-- 待更新清單上的營業時段 id（以呼叫者身分執行：要是管理員）
create function vltest.stale_session_ids() returns uuid[]
language sql as $$
  select coalesce(pg_catalog.array_agg((x ->> 'id')::uuid), '{}')
  from pg_catalog.jsonb_array_elements(public.admin_stale_facts('venue_session', '66000', 50, 0) -> 'items') as x
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_replace_error(p_id uuid, p_version int, p_mode text, p_from date, p_body jsonb,
                                            p_method text, p_url text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ses_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_replace_session(p_id, p_version, p_mode, p_from, p_body, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.ses_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入或改到舊時段', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 一份可成功的新內容（預設是「每天 17:00–23:00 夜市」）
create function vltest.body(p_extra jsonb default '{}') returns jsonb
language sql immutable as $$
  select '{"session_type":"night_market","recurrence":{"kind":"daily"},"opens_at":"17:00","closes_at":"23:00"}'::jsonb || p_extra
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（今天＝taipei_today()；期間 [開始, 結束) 不含結束日；App 建的時段沒有開始日與結束日）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '改時段測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, verification_level, verified_at,
                           updated_at, deleted_at, deleted_reason)
values
  ('改時段測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('改時段測試二號', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'published', 'public_market', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('改時段測試已刪除', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', 'staff_verified', now(),
   now() - interval '1 day', now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, verification_level, verified_at)
select '改時段測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', 'staff_verified', now()
from public.venues v where v.name = '改時段測試市場';

do $$
declare
  v uuid := vltest.vid('改時段測試市場');
  w uuid := vltest.vid('改時段測試二號');
  t date := public.taipei_today();
begin
  perform vltest.mk_session('main', v, 'night_market', '{"kind":"daily"}', '17:00', '23:00', daterange(null, null));
  perform vltest.mk_session('future', v, 'evening_market', '{"kind":"weekly","byday":[6,7]}', '15:00', '19:00',
                            daterange(t - 50, t + 200));
  perform vltest.mk_session('correct', v, 'morning_market', '{"kind":"daily"}', '06:00', '12:00', daterange(t - 20, null), '舊備註');
  perform vltest.mk_session('end', v, 'daytime_market', '{"kind":"weekly","byday":[1,2,3]}', '09:00', '17:00',
                            daterange(null, null), '平日白天');
  perform vltest.mk_session('end_past', v, 'temple_fair', '{"kind":"lunar_monthly","days":[1,15]}', '08:00', '14:00',
                            daterange(null, null));
  perform vltest.mk_session('end_edge', v, 'other', '{"kind":"irregular","note":"看天氣"}', null, null, daterange(t - 50, null));
  perform vltest.mk_session('end_year', v, 'other', '{"kind":"weekly","byday":[1]}', null, null, daterange(null, null));
  perform vltest.mk_session('end_year2', v, 'other', '{"kind":"weekly","byday":[2]}', null, null, daterange(null, null));
  perform vltest.mk_session('twin_a', v, 'weekend_fair', '{"kind":"weekly","byday":[6,7]}', '10:00', '18:00', daterange(null, null));
  perform vltest.mk_session('twin_b', v, 'weekend_fair', '{"kind":"weekly","byday":[6]}', '10:00', '18:00', daterange(null, null));
  perform vltest.mk_session('solo_target', v, 'weekend_fair', '{"kind":"weekly","byday":[7]}', '08:00', '12:00', daterange(null, null));
  perform vltest.mk_session('twin_c', v, 'weekend_fair', '{"kind":"weekly","byday":[7]}', '10:00', '18:00', daterange(null, null));
  -- 只差開始或結束時間：time_a 是比對對象
  perform vltest.mk_session('time_a', v, 'daytime_market', '{"kind":"weekly","byday":[3]}', '06:00', '11:00', daterange(null, null));
  perform vltest.mk_session('time_b', v, 'daytime_market', '{"kind":"weekly","byday":[3]}', '07:00', '12:00', daterange(null, null));
  perform vltest.mk_session('time_c', v, 'daytime_market', '{"kind":"weekly","byday":[3]}', '07:30', '12:30', daterange(null, null));
  perform vltest.mk_session('type_only', v, 'daytime_market', '{"kind":"weekly","byday":[4]}', '10:00', '14:00', daterange(null, null));
  -- 匯入的舊資料：營業日沒整理過（[7,6]）、備註前後有空白
  perform vltest.mk_session('legacy', v, 'night_market', '{"kind":"weekly","byday":[7,6]}', '18:00', '23:30',
                            daterange(null, null), '  夜市 ');
  perform vltest.mk_session('ended', v, 'night_market', '{"kind":"weekly","byday":[5]}', '18:00', '23:00', daterange(t - 60, t - 10));
  perform vltest.mk_session('ends_today', v, 'night_market', '{"kind":"weekly","byday":[4]}', '18:00', '23:00', daterange(t - 30, t));
  perform vltest.mk_session('last_day', v, 'night_market', '{"kind":"weekly","byday":[3]}', '18:00', '23:00', daterange(t - 30, t + 1));
  perform vltest.mk_session('deleted', v, 'night_market', '{"kind":"weekly","byday":[2]}', '18:00', '23:00', daterange(null, null));
  update public.venue_sessions set deleted_at = now(), deleted_reason = '測試' where id = vltest.s('deleted');
  -- 期間重疊：k_future 100 天後才開始；r2 在那之前就結束，r3 沒有結束日
  perform vltest.mk_session('k_future', v, 'morning_market', '{"kind":"weekly","byday":[6]}', '05:00', '09:00', daterange(t + 100, null));
  perform vltest.mk_session('r2', v, 'morning_market', '{"kind":"weekly","byday":[5]}', '05:00', '09:00', daterange(null, t + 50));
  perform vltest.mk_session('r3', v, 'morning_market', '{"kind":"weekly","byday":[4]}', '05:00', '09:00', daterange(null, null));
  -- 二號場地：只改備註的時段、一樣內容但已結束的歷史、別的場地的一樣時段
  perform vltest.mk_session('note_only', w, 'evening_market', '{"kind":"daily"}', '16:00', '20:00', daterange(null, null), 'A');
  perform vltest.mk_session('hist', w, 'evening_market', '{"kind":"daily"}', '16:00', '20:00', daterange(t - 100, t - 20));
  perform vltest.mk_session('solo', w, 'weekend_fair', '{"kind":"weekly","byday":[6]}', '08:00', '12:00', daterange(null, null));
  perform vltest.mk_session('dv', vltest.vid('改時段測試已刪除'), 'night_market', '{"kind":"daily"}', '17:00', '23:00',
                            daterange(null, null));
  perform vltest.mk_session('mv', vltest.vid('改時段測試已合併'), 'night_market', '{"kind":"daily"}', '17:00', '23:00',
                            daterange(null, null));
end
$$;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_replace_session(uuid,integer,text,date,jsonb,text,text)'::regprocedure;
  v_norm constant regprocedure := 'private.normalize_session(jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_replace_session 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), 'admin_replace_session 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可修改營業時段';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
  assert not has_function_privilege('anon', v_norm, 'execute') and not has_function_privilege('authenticated', v_norm, 'execute'),
    '時段檢查函式只給 admin_* RPC 內部用';
  assert (select 'search_path=""' = any (p.proconfig) and not p.prosecdef and p.provolatile = 's' from pg_proc p where p.oid = v_norm),
    '輔助函式固定 search_path、不是 SECURITY DEFINER（只在 admin_* 內以擁有者身分執行）、只讀';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_replace_session(%L, 1, %L, null, %L, %L)',
    vltest.s('main'), 'correct', vltest.body('{"opens_at":"16:00"}'), 'onsite'), '42501', 'anon 修改營業時段');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_replace_error(vltest.s('main'), 1, 'correct', null, vltest.body('{"opens_at":"16:00"}'), 'onsite', null,
    'PT403', '%管理員%', '一般帳號');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_replace_error(vltest.s('main'), 1, 'end', public.taipei_today() + 1, null, 'onsite', null,
    'PT403', '%管理員%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_replace_error(vltest.s('main'), 1, 'correct', null, vltest.body('{"opens_at":"16:00"}'), 'onsite', null,
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤、找不到、衝突（管理員 aal2）：什麼都沒寫入、舊時段沒變
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  m uuid := vltest.s('main');
  t date := public.taipei_today();
  b jsonb := vltest.body('{"opens_at":"16:00"}');
begin
  -- 呼叫參數
  perform vltest.expect_replace_error(null, 1, 'correct', null, b, 'onsite', null, 'PT400', '缺少營業時段 id', '沒有時段 id');
  perform vltest.expect_replace_error(m, null, 'correct', null, b, 'onsite', null, 'PT400',
    '缺少版本號（請重新整理後再修改）', '沒有版本號');
  perform vltest.expect_replace_error(m, 0, 'correct', null, b, 'onsite', null, 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_replace_error(m, 1, null, null, b, 'onsite', null, 'PT400',
    '修改方式只能是從某天起改（change）、更正（correct）或結束營業（end）', '沒有修改方式');
  perform vltest.expect_replace_error(m, 1, 'delete', null, b, 'onsite', null, 'PT400', '修改方式只能是%', '不認得的修改方式');
  perform vltest.expect_replace_error(m, 1, 'change', null, b, 'onsite', null, 'PT400',
    '從某天起改要填新的時段從哪一天開始', '從某天起改沒給日期');
  perform vltest.expect_replace_error(m, 1, 'correct', t, b, 'onsite', null, 'PT400',
    '更正不用填日期（沿用原本時段的期間）', '更正給了日期');
  perform vltest.expect_replace_error(m, 1, 'end', null, null, 'onsite', null, 'PT400',
    '結束營業要填從哪一天起不再營業', '結束沒給日期');
  perform vltest.expect_replace_error(m, 1, 'end', t + 1, b, 'onsite', null, 'PT400',
    '結束營業不用填時段內容', '結束卻送了時段內容');
  perform vltest.expect_replace_error(m, 1, 'end', t + 1, '{}', 'onsite', null, 'PT400',
    '結束營業不用填時段內容', '結束送了空物件');
  perform vltest.expect_replace_error(m, 1, 'change', t, null, 'onsite', null, 'PT400', '時段資料必須是 JSON 物件', '內容是 null');
  perform vltest.expect_replace_error(m, 1, 'correct', null, '[]', 'onsite', null, 'PT400', '時段資料必須是 JSON 物件', '內容不是物件');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b, null, null, 'PT400', '確認方式只能是%', '沒有確認方式');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b, 'email', null, 'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_replace_error(m, 1, 'end', t + 1, null, 'email', null, 'PT400', '確認方式只能是%', '結束也要確認方式');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b, 'official_notice', null, 'PT400',
    '選「官方公告」時要附上公告網址', '官方公告沒附網址');
  perform vltest.expect_replace_error(m, 1, 'end', t + 1, null, 'official_notice', 'http://example.com/a', 'PT400',
    '%https://%', 'http 網址');

  -- 檢查的先後：日期與修改方式先、確認方式再、內容最後（表單錯誤在取鎖、查時段之前就回報）
  perform vltest.expect_replace_error(m, 1, 'change', null, '[]', 'email', null, 'PT400', '從某天起改要填%', '日期比內容、確認方式先');
  perform vltest.expect_replace_error(m, 1, 'correct', null, '{}', 'email', null, 'PT400', '確認方式只能是%', '確認方式比內容先');
  perform vltest.expect_replace_error('00000000-0000-4000-8000-000000000000', 1, 'correct', null, '{}', 'onsite', null, 'PT400',
    '請選時段類型%', '內容比查時段先');

  -- 時段內容：與新增同一套規則（完整案例在測試 89；這裡抽樣確認修改也走同一套）
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"valid_during":"[2020-01-01,)"}', 'onsite', null, 'PT400',
    '不允許的欄位：valid_during', '不能自己指定有效期間');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"venue_id":"00000000-0000-4000-8000-000000000000"}', 'onsite',
    null, 'PT400', '不允許的欄位：venue_id', '不能把時段搬到別的場地');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"closes_next_day":true}', 'onsite', null, 'PT400',
    '不允許的欄位：closes_next_day', '跨日由伺服器判斷');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b - 'session_type', 'onsite', null, 'PT400',
    '請選時段類型%', '沒有類型');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"recurrence":{"kind":"weekly","byday":[]}}', 'onsite', null,
    'PT400', '營業日的格式不對%', '每週沒選星期');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"opens_at":"24:00"}', 'onsite', null, 'PT400',
    '開始時間要寫成 HH:MM%', '24:00');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"closes_at":"16:00"}', 'onsite', null, 'PT400',
    '開始和結束時間不能一樣', '時間一樣');
  perform vltest.expect_replace_error(m, 1, 'change', t, b || pg_catalog.jsonb_build_object('note', pg_catalog.repeat('備', 201)),
    'onsite', null, 'PT400', '備註最多 200 字', '備註 201 字');

  -- 從某天起改的日期
  perform vltest.expect_replace_error(vltest.s('future'), 1, 'change', t - 50, b, 'onsite', null, 'PT400',
    pg_catalog.format('新的時段開始日要晚於原本時段的開始日（%s）；原本就填錯了請選「更正」', pg_catalog.to_char(t - 50, 'YYYY-MM-DD')),
    '生效日等於舊時段開始日');
  perform vltest.expect_replace_error(vltest.s('future'), 1, 'change', t - 51, b, 'onsite', null, 'PT400',
    '新的時段開始日要晚於原本時段的開始日%', '生效日早於舊時段開始日');
  perform vltest.expect_replace_error(m, 1, 'change', t - 366, b, 'onsite', null, 'PT400',
    '新的時段開始日最早只能是一年前', '生效日超過一年前');
  perform vltest.expect_replace_error(m, 1, 'change', t + 366, b, 'onsite', null, 'PT400',
    '新的時段開始日最晚只能是一年內', '生效日超過一年後');
  perform vltest.expect_replace_error(vltest.s('future'), 1, 'change', t + 200, b, 'onsite', null, 'PT400',
    pg_catalog.format('新的時段開始日要在這個時段結束（%s）之前；那之後的營業時間請新增時段', pg_catalog.to_char(t + 199, 'YYYY-MM-DD')),
    '生效日在舊時段結束之後');

  -- 結束的最後一天（送的是不再營業的第一天＝最後一天＋1）
  perform vltest.expect_replace_error(vltest.s('end_edge'), 1, 'end', t - 50, null, 'onsite', null, 'PT400',
    pg_catalog.format('最後一天營業不能早於這個時段的開始日（%s）', pg_catalog.to_char(t - 50, 'YYYY-MM-DD')),
    '最後一天早於開始日');
  perform vltest.expect_replace_error(vltest.s('end_year'), 1, 'end', t - 365, null, 'onsite', null, 'PT400',
    '最後一天營業最早只能是一年前', '最後一天超過一年前');
  perform vltest.expect_replace_error(vltest.s('end_year2'), 1, 'end', t + 367, null, 'onsite', null, 'PT400',
    '最後一天營業最晚只能是一年內', '最後一天超過一年後');
  perform vltest.expect_replace_error(vltest.s('future'), 1, 'end', t + 201, null, 'onsite', null, 'PT400',
    pg_catalog.format('這個時段原本就設定最後一天是 %s；只能改成更早的日期（要延後請找 Claude）', pg_catalog.to_char(t + 199, 'YYYY-MM-DD')),
    '不能延後原本的結束日');
  perform vltest.expect_replace_error(vltest.s('future'), 1, 'end', t + 200, null, 'onsite', null, 'PT400',
    '這個時段原本就設定最後一天是%', '與原本的結束日同一天');

  -- 內容和原本一樣：完整訊息一次，其餘比對開頭
  perform vltest.expect_replace_error(m, 1, 'correct', null, vltest.body(), 'onsite', null, 'PT400',
    '內容和原本一樣，沒有要改的地方；資料仍正確請用「確認資料仍正確」', '更正成一樣的內容');
  perform vltest.expect_replace_error(m, 1, 'change', t - 5, vltest.body('{"note":"  "}'), 'onsite', null, 'PT400',
    '內容和原本一樣%', '從某天起改成一樣的內容（空白備註＝沒有備註）');
  perform vltest.expect_replace_error(m, 1, 'correct', null,
    vltest.body('{"recurrence":{"kind":"weekly","byday":[1,2,3,4,5,6,7]}}'), 'onsite', null, 'PT400',
    '內容和原本一樣%', '每週 7 天＝每天');
  perform vltest.expect_replace_error(vltest.s('legacy'), 1, 'correct', null,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"18:00","closes_at":"23:30","note":"夜市"}',
    'onsite', null, 'PT400', '內容和原本一樣%', '舊資料沒整理過（營業日順序、備註空白）也比得到');
  perform vltest.expect_replace_error(vltest.s('end_year'), 1, 'correct', null,
    '{"session_type":"other","recurrence":{"kind":"weekly","byday":[1]},"opens_at":null}', 'onsite', null, 'PT400',
    '內容和原本一樣%', '沒有時間也比得到');

  -- 找不到
  perform vltest.expect_replace_error('00000000-0000-4000-8000-000000000000', 1, 'correct', null, b, 'onsite', null, 'PT404',
    '找不到這個營業時段（可能已經刪除）', '不存在的時段');
  perform vltest.expect_replace_error(vltest.s('deleted'), 1, 'correct', null, b, 'onsite', null, 'PT404',
    '找不到這個營業時段（可能已經刪除，或剛剛更正過了）', '已刪除的時段');
  perform vltest.expect_replace_error(vltest.s('dv'), 1, 'correct', null, b, 'onsite', null, 'PT404',
    '找不到這個場地（可能已經刪除或合併）', '場地已刪除');
  perform vltest.expect_replace_error(vltest.s('mv'), 1, 'end', t + 1, null, 'onsite', null, 'PT404',
    '找不到這個場地%', '場地已合併');

  -- 版本號不符：完整訊息（App 靠「剛剛按過的話，就是已經改好了」讓重送的人知道其實成功了）
  perform vltest.expect_replace_error(m, 2, 'correct', null, b, 'onsite', null, 'PT409',
    '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改', '版本號不符');
  perform vltest.expect_replace_error(m, 2, 'end', t + 1, null, 'onsite', null, 'PT409',
    '這個營業時段在你打開之後被改過了%', '結束也比版本號');

  -- 已經結束的時段（含昨天是最後一天：期間不含結束日）
  perform vltest.expect_replace_error(vltest.s('ended'), 1, 'change', t, b, 'onsite', null, 'PT409',
    pg_catalog.format('這個時段已經在 %s 結束，不能再修改；現在的營業時間請修改現行的時段，或新增時段', pg_catalog.to_char(t - 11, 'YYYY-MM-DD')),
    '已結束的時段');
  perform vltest.expect_replace_error(vltest.s('ends_today'), 1, 'end', t - 5, null, 'onsite', null, 'PT409',
    pg_catalog.format('這個時段已經在 %s 結束%%', pg_catalog.to_char(t - 1, 'YYYY-MM-DD')), '昨天是最後一天的時段');

  -- 同場地另一個一樣（類型、營業日、時間）的時段期間重疊：完整訊息一次，其餘比對開頭
  perform vltest.expect_replace_error(vltest.s('twin_b'), 1, 'change', t - 5,
    '{"session_type":"weekend_fair","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"10:00","closes_at":"18:00"}',
    'onsite', null, 'PT409',
    '這個場地已經有另一個一樣的時段（類型、營業日、時間都相同），期間會重疊；請改那一個時段，或把這一個結束', '改成另一個時段的內容');
  perform vltest.expect_replace_error(vltest.s('twin_b'), 1, 'correct', null,
    '{"session_type":"weekend_fair","recurrence":{"kind":"weekly","byday":[7,6]},"opens_at":"10:00","closes_at":"18:00","note":"不同備註"}',
    'onsite', null, 'PT409', '這個場地已經有另一個一樣的時段%', '營業日寫法、備註不同也算一樣');
  perform vltest.expect_replace_error(vltest.s('r3'), 1, 'correct', null,
    '{"session_type":"morning_market","recurrence":{"kind":"weekly","byday":[6]},"opens_at":"05:00","closes_at":"09:00"}',
    'onsite', null, 'PT409', '這個場地已經有另一個一樣的時段%', '與未來才開始的一樣時段期間重疊');
  perform vltest.expect_replace_error(vltest.s('r3'), 1, 'change', t + 120,
    '{"session_type":"morning_market","recurrence":{"kind":"weekly","byday":[6]},"opens_at":"05:00","closes_at":"09:00"}',
    'onsite', null, 'PT409', '這個場地已經有另一個一樣的時段%', '從未來某天起改，與那時已開始的一樣時段重疊');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 從某天起改成功（生效日在過去：舊時段結束、新時段現行）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('改時段測試市場');
  m uuid := vltest.s('main');
  d date := public.taipei_today() - 10;
  v_body constant jsonb :=
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[7,6]},"opens_at":"17:00","closes_at":"01:00","note":"  週末延長到凌晨 "}';
  v_venue_before jsonb := vltest.row_of('public.venues', v);
  v_old_before jsonb := vltest.row_of('public.venue_sessions', m);
  v_res jsonb;
  v_old jsonb;
  v_new jsonb;
  v_audit jsonb;
begin
  assert m = any (vltest.stale_session_ids()), '修改前：這個時段在待更新清單上（200 天前確認）';

  v_res := public.admin_replace_session(m, 1, 'change', d, v_body, 'phone', null);
  perform set_config('vltest.ses_main_new', v_res ->> 'id', true);

  -- 回傳值
  assert v_res ?& array['id', 'venue_id', 'version', 'session_type', 'recurrence', 'opens_at', 'closes_at', 'closes_next_day',
                        'note', 'valid_from', 'valid_until', 'source_id', 'verification_level', 'verified_at',
                        'mode', 'replaced_id', 'replaced_until'], '回傳欄位齊全：' || v_res::text;
  assert v_res ->> 'mode' = 'change' and v_res ->> 'replaced_id' = m::text, '回傳修改方式與被取代的時段';
  assert (v_res ->> 'replaced_until')::date = d, '舊時段到生效日為止（不含）';
  assert (v_res ->> 'valid_from')::date = d and v_res -> 'valid_until' = 'null'::jsonb, '新時段從生效日開始、沒有結束日';
  assert v_res ->> 'venue_id' = v::text and (v_res ->> 'version')::int = 1, '場地 id、新列版本 1';
  assert v_res ->> 'session_type' = 'night_market' and v_res -> 'recurrence' = '{"kind":"weekly","byday":[6,7]}',
    '類型、營業日存固定寫法：' || v_res::text;
  assert v_res ->> 'opens_at' = '17:00' and v_res ->> 'closes_at' = '01:00' and (v_res ->> 'closes_next_day')::boolean,
    '時間 HH:MM、收攤早於開始＝隔天收攤';
  assert v_res ->> 'note' = '週末延長到凌晨', '備註去掉前後空白';
  assert v_res ->> 'verification_level' = 'staff_verified' and (v_res ->> 'verified_at')::timestamptz = now(),
    '電話確認 → staff_verified、確認時間＝現在';

  -- 舊時段：只改期間（版本號＋1），確認時間、來源、內容都不變
  v_old := vltest.row_of('public.venue_sessions', m);
  assert v_old ->> 'valid_during' = pg_catalog.format('(,%s)', d), '舊時段期間結束在生效日：' || (v_old ->> 'valid_during');
  assert (v_old ->> 'version')::int = 2, '舊時段版本號＋1';
  assert v_old -> 'deleted_at' = 'null'::jsonb, '舊時段留著當紀錄（不刪）';
  assert (v_old - array['valid_during', 'version', 'updated_at']) = (v_old_before - array['valid_during', 'version', 'updated_at']),
    '舊時段其他欄位（確認時間、來源、內容…）都沒變';
  v_audit := vltest.last_audit('venue_sessions', m);
  assert v_audit ->> 'action' = 'update' and v_audit ->> 'actor' = vltest.admin_id()::text and (v_audit -> 'diff') ? 'valid_during',
    '舊時段的稽核：管理員改了期間';

  -- 新時段
  v_new := vltest.row_of('public.venue_sessions', (v_res ->> 'id')::uuid);
  assert v_new ->> 'valid_during' = pg_catalog.format('[%s,)', d), '新時段期間 [生效日,)';
  assert v_new -> 'recurrence' = '{"kind":"weekly","byday":[6,7]}' and (v_new ->> 'closes_next_day')::boolean
     and v_new ->> 'note' = '週末延長到凌晨', '新時段存整理後的內容';
  assert v_new ->> 'source_id' = v_res ->> 'source_id' and v_new ->> 'created_by' = vltest.admin_id()::text, '來源一致、建立者是管理員';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'phone_call', '電話確認的來源';
  assert vltest.last_audit('venue_sessions', (v_res ->> 'id')::uuid) ->> 'actor' = vltest.admin_id()::text, '新時段的稽核操作者是管理員';

  -- 鎖、場地本身、待更新清單
  assert vltest.holds_advisory_lock('admin_add_session:' || v::text), '取了與新增營業時段同一把場地鎖';
  assert vltest.row_of('public.venues', v) = v_venue_before, '場地本身沒有被改';
  assert not (m = any (vltest.stale_session_ids())) and not ((v_res ->> 'id')::uuid = any (vltest.stale_session_ids())),
    '修改後：舊時段已結束、新時段剛確認，都不在待更新清單';

  -- 連按兩次：第二次版本號不符，什麼都沒寫入
  perform vltest.expect_replace_error(m, 1, 'change', d, v_body, 'phone', null, 'PT409',
    '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）%', '連按兩次（從某天起改）');
  -- 舊時段已經結束（生效日在過去）：用最新版本號也不能再改
  perform vltest.expect_replace_error(m, 2, 'correct', null, vltest.body('{"opens_at":"16:00"}'), 'phone', null, 'PT409',
    pg_catalog.format('這個時段已經在 %s 結束%%', pg_catalog.to_char(d - 1, 'YYYY-MM-DD')), '改了之後舊時段已結束');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 從某天起改成功（未來生效、連續修改、各種邊界）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('改時段測試市場');
  f uuid := vltest.s('future');
  t date := public.taipei_today();
  b constant jsonb := '{"session_type":"evening_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"16:00","closes_at":"20:00"}';
  v_res jsonb;
  v_res2 jsonb;
begin
  -- 未來生效：舊時段到生效日前一天仍是現行；新時段沿用舊時段的結束日
  v_res := public.admin_replace_session(f, 1, 'change', t + 30, b, 'onsite', null);
  assert (v_res ->> 'valid_from')::date = t + 30 and (v_res ->> 'valid_until')::date = t + 200, '新時段 [生效日, 舊時段結束日)';
  assert vltest.row_of('public.venue_sessions', f) ->> 'valid_during' = pg_catalog.format('[%s,%s)', t - 50, t + 30),
    '舊時段到生效日為止';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'field_visit', '現場確認的來源';
  assert f = any (vltest.stale_session_ids()), '未來才生效：舊時段在那之前還在營業，沿用原本的確認時間，照舊要確認';

  -- 生效日不能在（已縮短的）舊時段結束之後；在那之前可以再改一次，三段期間互不重疊
  perform vltest.expect_replace_error(f, 2, 'change', t + 30, b || '{"opens_at":"15:30"}', 'onsite', null,
    'PT400', pg_catalog.format('新的時段開始日要在這個時段結束（%s）之前%%', pg_catalog.to_char(t + 29, 'YYYY-MM-DD')),
    '生效日等於舊時段的結束日（不含）');
  v_res2 := public.admin_replace_session(f, 2, 'change', t + 20, b || '{"opens_at":"15:30"}', 'onsite', null);
  assert (v_res2 ->> 'valid_from')::date = t + 20 and (v_res2 ->> 'valid_until')::date = t + 30, '中間那段 [t+20, t+30)';
  assert vltest.ranges(v, 'evening_market')
         = array[pg_catalog.format('[%s,%s)', t - 50, t + 20), pg_catalog.format('[%s,%s)', t + 20, t + 30),
                 pg_catalog.format('[%s,%s)', t + 30, t + 200)], '連續修改：三段期間接續、不重疊';

  -- 最後一天是今天的時段：可以從今天改（新時段只有今天一天）
  v_res := public.admin_replace_session(vltest.s('last_day'), 1, 'change', t,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[3]},"opens_at":"18:00","closes_at":"23:30"}', 'onsite', null);
  assert (v_res ->> 'valid_from')::date = t and (v_res ->> 'valid_until')::date = t + 1, '新時段 [今天, 明天)';

  -- 一年後生效（上限當天）、一年前生效（下限當天）都可以
  v_res := public.admin_replace_session(vltest.s('legacy'), 1, 'change', t + 365,
    '{"session_type":"night_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"18:00","closes_at":"23:59"}', 'onsite', null);
  assert (v_res ->> 'valid_from')::date = t + 365, '一年後生效';
  v_res := public.admin_replace_session(vltest.s('r3'), 1, 'change', t - 365,
    '{"session_type":"morning_market","recurrence":{"kind":"weekly","byday":[4]},"opens_at":"05:00","closes_at":"09:30"}', 'onsite', null);
  assert (v_res ->> 'valid_from')::date = t - 365
     and vltest.row_of('public.venue_sessions', vltest.s('r3')) ->> 'valid_during' = pg_catalog.format('(,%s)', t - 365),
    '一年前生效：沒有開始日的舊時段結束在那一天';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 更正成功（官方公告）：舊時段軟刪除、新時段沿用期間；不算重複的情況
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  c uuid := vltest.s('correct');
  t date := public.taipei_today();
  v_body constant jsonb :=
    '{"session_type":"morning_market","recurrence":{"kind":"weekly","byday":[5,4,3,2,1]},"opens_at":"05:30","closes_at":"11:30","note":null}';
  v_res jsonb;
  v_old jsonb;
  v_src jsonb;
  v_audit jsonb;
begin
  v_res := public.admin_replace_session(c, 1, 'correct', null, v_body, 'official_notice', 'https://www.taichung.gov.tw/notice/3');
  perform set_config('vltest.ses_correct_new', v_res ->> 'id', true);

  assert v_res ->> 'mode' = 'correct' and v_res ->> 'replaced_id' = c::text and v_res -> 'replaced_until' = 'null'::jsonb,
    '更正：沒有舊時段結束日';
  assert (v_res ->> 'valid_from')::date = t - 20 and v_res -> 'valid_until' = 'null'::jsonb, '新時段沿用舊時段的期間';
  assert v_res -> 'recurrence' = '{"kind":"weekly","byday":[1,2,3,4,5]}' and v_res -> 'note' = 'null'::jsonb
     and (v_res ->> 'closes_next_day')::boolean is false, '營業日固定寫法、備註清掉、當天收攤';
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告 → official_confirmed';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'title' = 'www.taichung.gov.tw', '公告來源';

  v_old := vltest.row_of('public.venue_sessions', c);
  assert v_old -> 'deleted_at' <> 'null'::jsonb and v_old ->> 'deleted_reason' = '更正（App 修改營業時段）', '舊時段軟刪除並寫原因';
  assert v_old ->> 'valid_during' = pg_catalog.format('[%s,)', t - 20) and v_old ->> 'note' = '舊備註',
    '舊時段的期間與內容不變（錯的內容不當成「曾經有效」，只留在稽核）';
  v_audit := vltest.last_audit('venue_sessions', c);
  assert v_audit ->> 'action' = 'update' and v_audit ->> 'actor' = vltest.admin_id()::text and (v_audit -> 'diff') ? 'deleted_at',
    '舊時段的稽核：管理員刪除';
  assert vltest.row_of('public.venue_sessions', (v_res ->> 'id')::uuid) ->> 'valid_during' = pg_catalog.format('[%s,)', t - 20),
    '新時段的期間';

  -- 連按兩次：舊時段已刪除 → PT404（訊息提到「剛剛更正過了」）
  perform vltest.expect_replace_error(c, 1, 'correct', null, v_body, 'official_notice', 'https://www.taichung.gov.tw/notice/3',
    'PT404', '找不到這個營業時段（可能已經刪除，或剛剛更正過了）', '連按兩次（更正）');

  -- 只改備註也算修改；已結束的一樣時段是歷史，期間重疊也不算重複
  v_res := public.admin_replace_session(vltest.s('note_only'), 1, 'correct', null,
    '{"session_type":"evening_market","recurrence":{"kind":"daily"},"opens_at":"16:00","closes_at":"20:00","note":"B"}', 'onsite', null);
  assert v_res ->> 'note' = 'B', '只改備註';
  -- 期間不重疊就不算重複：r2（t+50 結束）更正成 k_future（t+100 起）的內容
  v_res := public.admin_replace_session(vltest.s('r2'), 1, 'correct', null,
    '{"session_type":"morning_market","recurrence":{"kind":"weekly","byday":[6]},"opens_at":"05:00","closes_at":"09:00"}', 'onsite', null);
  assert v_res -> 'valid_from' = 'null'::jsonb and (v_res ->> 'valid_until')::date = t + 50, '一樣的時段、期間不重疊可以並存';
  -- 別的場地的一樣時段不算
  v_res := public.admin_replace_session(vltest.s('solo_target'), 1, 'correct', null,
    '{"session_type":"weekend_fair","recurrence":{"kind":"weekly","byday":[6]},"opens_at":"08:00","closes_at":"12:00"}', 'onsite', null);
  assert v_res -> 'recurrence' = '{"kind":"weekly","byday":[6]}', '別的場地有一樣的時段不算重複';

  -- 只差一項就不算重複（類型、營業日、開始時間、結束時間各一個）；只改那一項也算有改
  v_res := public.admin_replace_session(vltest.s('twin_c'), 1, 'correct', null,
    '{"session_type":"other","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"10:00","closes_at":"18:00"}', 'onsite', null);
  assert v_res ->> 'session_type' = 'other', '類型不同：與 twin_a 不算重複';
  v_res := public.admin_replace_session(vltest.s('twin_b'), 1, 'correct', null,
    '{"session_type":"weekend_fair","recurrence":{"kind":"weekly","byday":[6]},"opens_at":"10:00","closes_at":"18:00","note":"只有星期六"}',
    'onsite', null);
  assert v_res ->> 'note' = '只有星期六', '營業日不同：與 twin_a 不算重複；只改備註也算有改';
  v_res := public.admin_replace_session(vltest.s('time_b'), 1, 'correct', null,
    '{"session_type":"daytime_market","recurrence":{"kind":"weekly","byday":[3]},"opens_at":"06:00","closes_at":"12:00"}', 'onsite', null);
  assert v_res ->> 'opens_at' = '06:00', '只改開始時間：結束時間不同就不算重複';
  v_res := public.admin_replace_session(vltest.s('time_c'), 1, 'correct', null,
    '{"session_type":"daytime_market","recurrence":{"kind":"weekly","byday":[3]},"opens_at":"07:00","closes_at":"11:00"}', 'onsite', null);
  assert v_res ->> 'closes_at' = '11:00', '開始時間不同就不算重複';
  v_res := public.admin_replace_session(vltest.s('time_a'), 1, 'correct', null,
    '{"session_type":"daytime_market","recurrence":{"kind":"weekly","byday":[3,4]},"opens_at":"06:00","closes_at":"11:00"}', 'onsite', null);
  assert v_res -> 'recurrence' = '{"kind":"weekly","byday":[3,4]}', '只改營業日也算有改';
  v_res := public.admin_replace_session(vltest.s('type_only'), 1, 'correct', null,
    '{"session_type":"weekend_fair","recurrence":{"kind":"weekly","byday":[4]},"opens_at":"10:00","closes_at":"14:00"}', 'onsite', null);
  assert v_res ->> 'session_type' = 'weekend_fair', '只改類型也算有改';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 結束成功（未來的最後一天、官方公告）：同一列的期間結束、內容不變、來源換成這次的
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  e uuid := vltest.s('end');
  t date := public.taipei_today();
  v_before jsonb := vltest.row_of('public.venue_sessions', e);
  v_count bigint := vltest.n_sessions();
  v_res jsonb;
  v_row jsonb;
  v_src jsonb;
  v_audit jsonb;
begin
  assert e = any (vltest.stale_session_ids()), '結束前：這個時段在待更新清單上';

  v_res := public.admin_replace_session(e, 1, 'end', t + 15, null, 'official_notice', 'https://www.taichung.gov.tw/notice/9');
  assert v_res ?& array['id', 'venue_id', 'version', 'session_type', 'recurrence', 'opens_at', 'closes_at', 'closes_next_day',
                        'note', 'valid_from', 'valid_until', 'source_id', 'verification_level', 'verified_at',
                        'mode', 'replaced_id', 'replaced_until'], '回傳欄位齊全：' || v_res::text;
  assert v_res ->> 'mode' = 'end' and v_res ->> 'id' = e::text, '回傳結束的這個時段';
  assert v_res -> 'replaced_id' = 'null'::jsonb and v_res -> 'replaced_until' = 'null'::jsonb, '結束沒有取代別的時段';
  assert v_res -> 'valid_from' = 'null'::jsonb and (v_res ->> 'valid_until')::date = t + 15, '期間結束在不再營業的第一天';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res ->> 'session_type' = 'daytime_market' and v_res -> 'recurrence' = '{"kind":"weekly","byday":[1,2,3]}'
     and v_res ->> 'opens_at' = '09:00' and v_res ->> 'closes_at' = '17:00' and (v_res ->> 'closes_next_day')::boolean is false
     and v_res ->> 'note' = '平日白天', '回傳原本的內容';
  assert v_res ->> 'verification_level' = 'official_confirmed' and (v_res ->> 'verified_at')::timestamptz = now(),
    '官方公告 → official_confirmed、確認時間＝現在';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'url' = 'https://www.taichung.gov.tw/notice/9', '結束的證據是這次的公告';

  v_row := vltest.row_of('public.venue_sessions', e);
  assert v_row ->> 'valid_during' = pg_catalog.format('(,%s)', t + 15), '期間 (,不再營業的第一天)';
  assert v_row -> 'deleted_at' = 'null'::jsonb and v_row ->> 'source_id' = v_res ->> 'source_id', '沒有刪除、來源換成這次的';
  assert (v_row - array['valid_during', 'version', 'updated_at', 'source_id', 'verification_level', 'verified_at'])
         = (v_before - array['valid_during', 'version', 'updated_at', 'source_id', 'verification_level', 'verified_at']),
    '內容欄位一個都沒動';
  v_audit := vltest.last_audit('venue_sessions', e);
  assert v_audit ->> 'action' = 'update' and v_audit ->> 'actor' = vltest.admin_id()::text
     and (v_audit -> 'diff') ?& array['valid_during', 'source_id', 'verified_at'], '稽核：管理員改了期間與來源（舊來源留在稽核）';
  assert vltest.n_sessions() = v_count, '結束不會新增時段';
  assert not (e = any (vltest.stale_session_ids())), '結束日期剛確認過：不在待更新清單';

  -- 可以再提早；延後、同一天都不行
  v_res := public.admin_replace_session(e, 2, 'end', t + 5, null, 'phone', null);
  assert (v_res ->> 'valid_until')::date = t + 5 and (v_res ->> 'version')::int = 3 and v_res ->> 'verification_level' = 'staff_verified',
    '提早結束';
  perform vltest.expect_replace_error(e, 3, 'end', t + 10, null, 'phone', null, 'PT400',
    pg_catalog.format('這個時段原本就設定最後一天是 %s；只能改成更早的日期%%', pg_catalog.to_char(t + 4, 'YYYY-MM-DD')), '延後結束');
  -- 連按兩次：版本號不符
  perform vltest.expect_replace_error(e, 2, 'end', t + 5, null, 'phone', null, 'PT409',
    '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）%', '連按兩次（結束）');

  -- 結束之前還可以從某天起改：新時段沿用結束日
  v_res := public.admin_replace_session(e, 3, 'change', t + 2,
    '{"session_type":"daytime_market","recurrence":{"kind":"weekly","byday":[1,2,3]},"opens_at":"09:00","closes_at":"16:00"}', 'phone', null);
  assert (v_res ->> 'valid_from')::date = t + 2 and (v_res ->> 'valid_until')::date = t + 5, '新時段 [t+2, 原本的結束日)';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 結束成功（過去的日期、只營業一天、一年前與一年後的邊界）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  t date := public.taipei_today();
  v_res jsonb;
begin
  -- 過去的日期：馬上結束，不在待更新清單；已結束就不能再結束
  v_res := public.admin_replace_session(vltest.s('end_past'), 1, 'end', t - 3, null, 'phone', null);
  assert (v_res ->> 'valid_until')::date = t - 3, '期間結束在過去';
  assert not (vltest.s('end_past') = any (vltest.stale_session_ids())), '已結束的時段不在待更新清單';
  perform vltest.expect_replace_error(vltest.s('end_past'), 2, 'end', t - 5, null, 'phone', null, 'PT409',
    pg_catalog.format('這個時段已經在 %s 結束%%', pg_catalog.to_char(t - 4, 'YYYY-MM-DD')), '已結束的不能再結束');

  -- 最後一天＝開始日：只營業一天
  v_res := public.admin_replace_session(vltest.s('end_edge'), 1, 'end', t - 49, null, 'phone', null);
  assert vltest.row_of('public.venue_sessions', vltest.s('end_edge')) ->> 'valid_during'
         = pg_catalog.format('[%s,%s)', t - 50, t - 49), '只營業一天的期間';

  -- 最後一天剛好一年前、剛好一年後
  v_res := public.admin_replace_session(vltest.s('end_year'), 1, 'end', t - 364, null, 'phone', null);
  assert (v_res ->> 'valid_until')::date = t - 364, '最後一天一年前';
  v_res := public.admin_replace_session(vltest.s('end_year2'), 1, 'end', t + 366, null, 'phone', null);
  assert (v_res ->> 'valid_until')::date = t + 366, '最後一天一年後';
end
$$;
reset role;

-- anon：從某天起改的新舊時段、結束的時段都讀得到（App 依期間決定列不列），更正掉的舊時段讀不到
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.venue_sessions s
          where s.id in (vltest.s('main'), vltest.s('main_new'))) = 2, 'anon 讀得到從某天起改的新舊兩個時段';
  assert (select pg_catalog.count(*) from public.venue_sessions s where s.id = vltest.s('correct')) = 0,
    'anon 讀不到更正掉的舊時段';
  assert (select pg_catalog.count(*) from public.venue_sessions s where s.id = vltest.s('correct_new')) = 1,
    'anon 讀得到更正後的時段';
  assert (select pg_catalog.count(*) from public.venue_sessions s where s.id in (vltest.s('end'), vltest.s('end_past'))) = 2,
    'anon 讀得到結束的時段（場地頁由 App 依期間決定要不要列）';
end
$$;
reset role;

rollback;
\o
