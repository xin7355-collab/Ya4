-- =====================================================================
-- 測試 82：App 內管理模式「修改攤位費」（20261203000007）
--   admin_replace_fee_plan（改價 change／更正 correct），以及從 admin_add_fee_plan 抽出來共用的
--   private.normalize_fee_plan、private.insert_fee_components（admin_add_fee_plan 的行為由測試 87 原封不動驗證）
--     - 結構：RPC 是 SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）；
--       兩個 private 輔助函式 anon／authenticated 都不能直接呼叫
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入、舊方案沒變：缺 id、缺版本號、不認得的修改方式、改價沒給日期、更正給了日期、
--       方案內容不合（與新增同一套規則，抽樣）、確認方式或公告網址不合、
--       改價日期不晚於舊方案開始日／超過一年／不早於舊方案結束日
--     - PT404：方案不存在、已刪除（含剛更正過＝連按兩次）、場地已刪除或已合併
--     - PT409：版本號不符（含連按兩次）、方案已經結束（含今天剛結束）、同名（去空白後）同品項的另一個方案期間重疊
--     - 改價成功：舊方案期間結束在生效日（不含）、確認時間與費用項目不變、版本號＋1、稽核記到管理員；
--       新方案從生效日開始、沿用舊方案的結束日與位置等級；來源、可信度依確認方式；有取這個場地的鎖；場地本身沒變；
--       anon 讀得到新舊兩個方案；場地清單的攤位費從 stale 變成 ok；
--       未來生效、連續改價不重疊；開始日無下限的舊資料、最後一天是今天的方案、一年後生效都可以改價
--     - 更正成功：舊方案軟刪除（刪除原因「更正」）、新方案沿用舊方案的期間與位置等級；anon 讀不到舊方案
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列與計數，讓「什麼都沒寫入」的檢查不受讀取權限影響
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
  select s.id from public.data_sources s where s.title = '改費測試來源'
$$;
-- 測試資料的方案 id（建立時存在交易設定裡）
create function vltest.p(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.fee_' || p_key)::uuid
$$;
-- 建一個方案（一個費用項目：每月租金），確認時間 200 天前
create function vltest.mk_plan(p_key text, p_venue uuid, p_label text, p_scope public.goods_scope, p_range daterange,
                               p_tier text default 'standard', p_amount int default 2000)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, location_tier, valid_during, source_id,
                                      verification_level, verified_at)
  values (p_venue, p_label, p_scope, p_tier, p_range, vltest.src(), 'staff_verified', pg_catalog.now() - interval '200 days')
  returning id into v;
  insert into public.stall_fee_components (plan_id, component, amount_min, unit) values (v, 'rent', p_amount, 'per_month');
  perform pg_catalog.set_config('vltest.fee_' || p_key, v::text, true);
  return v;
end
$$;
-- 方案、費用項目、來源的完整狀態（失敗時要完全沒變：沒有新列、舊方案也沒被改）
create function vltest.fee_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'plans', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) order by p.id) from public.stall_fee_plans p),
    'components', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.id) from public.stall_fee_components c),
    'sources', (select pg_catalog.count(*) from public.data_sources))
$$;
-- 某列最後一筆稽核（動作、操作者、改了哪些欄位）
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 某方案的費用項目金額（由小到大：同一交易內建立的列分不出先後）
create function vltest.amounts(p_plan uuid) returns int[]
language sql stable security definer set search_path = '' as $$
  select pg_catalog.array_agg(c.amount_min order by c.amount_min) from public.stall_fee_components c where c.plan_id = p_plan
$$;
-- 某名稱未刪除方案的期間（依開始日；deleted_at 不開放給 authenticated 讀，所以繞過權限）
create function vltest.ranges(p_label text) returns text[]
language sql stable security definer set search_path = '' as $$
  select pg_catalog.array_agg(p.valid_during::text order by pg_catalog.lower(p.valid_during) nulls first)
  from public.stall_fee_plans p where p.plan_label = p_label and p.deleted_at is null
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_replace_error(p_plan uuid, p_version int, p_mode text, p_from date, p_body jsonb,
                                            p_method text, p_url text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.fee_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_replace_fee_plan(p_plan, p_version, p_mode, p_from, p_body, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.fee_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入或改到舊方案', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 最小可成功的新內容
create function vltest.body(p_label text default '一般攤位', p_extra jsonb default '{}') returns jsonb
language sql immutable as $$
  select pg_catalog.jsonb_build_object('plan_label', p_label,
           'components', '[{"component":"rent","amount_min":2500,"unit":"per_month"}]'::jsonb) || p_extra
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（今天＝taipei_today()；期間 [開始, 結束) 不含結束日）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '改費測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, verification_level, verified_at,
                           updated_at, deleted_at, deleted_reason)
values
  ('改費測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('改費測試已刪除', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', 'staff_verified', now(),
   now() - interval '1 day', now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, verification_level, verified_at)
select '改費測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', 'staff_verified', now()
from public.venues v where v.name = '改費測試市場';

do $$
declare
  v uuid := vltest.vid('改費測試市場');
  t date := public.taipei_today();
begin
  perform vltest.mk_plan('main', v, '一般攤位', 'any', daterange(t - 100, null), 'corner');
  perform vltest.mk_plan('future', v, '固定攤', 'food', daterange(t - 50, t + 200), 'standard', 3000);
  perform vltest.mk_plan('correct', v, '臨時攤', 'non_food', daterange(t - 20, null), 'standard', 500);
  perform vltest.mk_plan('week', v, '週末攤', 'any', daterange(t - 30, null));
  perform vltest.mk_plan('holiday', v, '假日攤', 'any', daterange(t - 30, null));
  perform vltest.mk_plan('weekday', v, '平日攤', 'any', daterange(t - 30, null));
  -- 匯入的舊資料：名稱尾巴帶全形空白（表的 EXCLUDE 比對原字串，抓不到；靠函式自己去空白比對）
  perform vltest.mk_plan('legacy', v, E'週日攤\u3000', 'any', daterange(t - 30, null));
  -- 位置等級不同的同名方案（EXCLUDE 含位置等級，抓不到；App 看不到位置等級，看起來就是同一個方案）
  perform vltest.mk_plan('corner_tier', v, '角間攤', 'any', daterange(t - 30, null), 'corner');
  perform vltest.mk_plan('ended', v, '夜間攤', 'any', daterange(t - 60, t - 10));
  perform vltest.mk_plan('ends_today', v, '午班攤', 'any', daterange(t - 30, t));
  perform vltest.mk_plan('last_day', v, '晚班攤', 'any', daterange(t - 30, t + 1));
  perform vltest.mk_plan('no_lower', v, '舊攤', 'any', daterange(null, null));
  perform vltest.mk_plan('edge', v, '邊界攤', 'any', daterange(t - 1, null));
  perform vltest.mk_plan('deleted', v, '早班攤', 'any', daterange(t - 30, null));
  update public.stall_fee_plans set deleted_at = now(), deleted_reason = '測試' where id = vltest.p('deleted');
  perform vltest.mk_plan('dv', vltest.vid('改費測試已刪除'), '一般攤位', 'any', daterange(t - 30, null));
  perform vltest.mk_plan('mv', vltest.vid('改費測試已合併'), '一般攤位', 'any', daterange(t - 30, null));
end
$$;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_replace_fee_plan(uuid,integer,text,date,jsonb,text,text)'::regprocedure;
  v_norm constant regprocedure := 'private.normalize_fee_plan(jsonb)'::regprocedure;
  v_ins constant regprocedure := 'private.insert_fee_components(uuid,jsonb)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_replace_fee_plan 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), 'admin_replace_fee_plan 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可修改攤位費';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
  assert not has_function_privilege('anon', v_norm, 'execute') and not has_function_privilege('authenticated', v_norm, 'execute'),
    '攤費檢查函式只給 admin_* RPC 內部用';
  assert not has_function_privilege('anon', v_ins, 'execute') and not has_function_privilege('authenticated', v_ins, 'execute'),
    '寫入費用項目的函式只給 admin_* RPC 內部用';
  assert (select 'search_path=""' = any (p.proconfig) and not p.prosecdef from pg_proc p where p.oid = v_norm)
     and (select 'search_path=""' = any (p.proconfig) and not p.prosecdef from pg_proc p where p.oid = v_ins),
    '輔助函式固定 search_path、不是 SECURITY DEFINER（只在 admin_* 內以擁有者身分執行）';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_replace_fee_plan(%L, 1, %L, null, %L, %L)',
    vltest.p('main'), 'correct', vltest.body(), 'onsite'), '42501', 'anon 修改攤位費');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_replace_error(vltest.p('main'), 1, 'correct', null, vltest.body(), 'onsite', null,
    'PT403', '%管理員%', '一般帳號');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_replace_error(vltest.p('main'), 1, 'correct', null, vltest.body(), 'onsite', null,
    'PT403', '%管理員%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_replace_error(vltest.p('main'), 1, 'correct', null, vltest.body(), 'onsite', null,
    'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤、找不到、衝突（管理員 aal2）：什麼都沒寫入、舊方案沒變
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  m uuid := vltest.p('main');
  t date := public.taipei_today();
  b jsonb := vltest.body();
begin
  -- 呼叫參數
  perform vltest.expect_replace_error(null, 1, 'correct', null, b, 'onsite', null, 'PT400', '缺少攤位費方案 id', '沒有方案 id');
  perform vltest.expect_replace_error(m, null, 'correct', null, b, 'onsite', null, 'PT400',
    '缺少版本號（請重新整理後再修改）', '沒有版本號');
  perform vltest.expect_replace_error(m, 0, 'correct', null, b, 'onsite', null, 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_replace_error(m, 1, null, null, b, 'onsite', null, 'PT400',
    '修改方式只能是改價（change）或更正（correct）', '沒有修改方式');
  perform vltest.expect_replace_error(m, 1, 'delete', null, b, 'onsite', null, 'PT400', '修改方式只能是%', '不認得的修改方式');
  perform vltest.expect_replace_error(m, 1, 'change', null, b, 'onsite', null, 'PT400',
    '改價要填新價錢從哪一天開始', '改價沒給日期');
  perform vltest.expect_replace_error(m, 1, 'correct', t, b, 'onsite', null, 'PT400',
    '更正不用填開始日期（沿用原本方案的期間）', '更正給了日期');
  perform vltest.expect_replace_error(m, 1, 'correct', null, null, 'onsite', null, 'PT400', '%JSON 物件%', '內容是 null');
  perform vltest.expect_replace_error(m, 1, 'correct', null, '[]', 'onsite', null, 'PT400', '%JSON 物件%', '內容不是物件');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b, null, null, 'PT400', '確認方式只能是%', '沒有確認方式');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b, 'email', null, 'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b, 'official_notice', null, 'PT400',
    '選「官方公告」時要附上公告網址', '官方公告沒附網址');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b, 'official_notice', 'http://example.com/a', 'PT400',
    '%https://%', 'http 網址');

  -- 方案內容：與新增同一套規則（完整案例在測試 87；這裡抽樣確認修改也走同一套）
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"valid_during":"[2020-01-01,)"}', 'onsite', null, 'PT400',
    '不允許的欄位：valid_during', '不能自己指定有效期間');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"location_tier":"corner"}', 'onsite', null, 'PT400',
    '不允許的欄位：location_tier', '不能自己改位置等級');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"venue_id":"00000000-0000-4000-8000-000000000000"}', 'onsite',
    null, 'PT400', '不允許的欄位：venue_id', '不能把方案搬到別的場地');
  perform vltest.expect_replace_error(m, 1, 'correct', null, vltest.body(E'\u3000 '), 'onsite', null, 'PT400',
    '方案名稱要 1–60 字', '名稱只有全形空白');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"components":[]}', 'onsite', null, 'PT400',
    '請至少填一個費用項目%', '沒有費用項目');
  perform vltest.expect_replace_error(m, 1, 'correct', null, b || '{"components":[{"component":"rent","amount_min":2500,"unit":"per_month"},
                                                                    {"component":"deposit","amount_min":5000}]}', 'onsite', null, 'PT400',
    '第 2 項費用請選計費單位%', '第 2 項錯');

  -- 改價的生效日
  perform vltest.expect_replace_error(m, 1, 'change', t - 100, b, 'onsite', null, 'PT400',
    pg_catalog.format('新價錢的開始日要晚於原本方案的開始日（%s）；原本就填錯了請選「更正」', pg_catalog.to_char(t - 100, 'YYYY-MM-DD')),
    '生效日等於舊方案開始日');
  perform vltest.expect_replace_error(m, 1, 'change', t - 101, b, 'onsite', null, 'PT400',
    '新價錢的開始日要晚於原本方案的開始日%', '生效日早於舊方案開始日');
  perform vltest.expect_replace_error(m, 1, 'change', t + 366, b, 'onsite', null, 'PT400',
    '新價錢的開始日最晚只能是一年內', '生效日超過一年');
  perform vltest.expect_replace_error(vltest.p('future'), 1, 'change', t + 200, vltest.body('固定攤'), 'onsite', null, 'PT400',
    pg_catalog.format('新價錢的開始日要在這個方案結束（%s）之前；那之後的收費請修改或新增那段期間的方案',
                      pg_catalog.to_char(t + 199, 'YYYY-MM-DD')),
    '生效日在舊方案結束之後');

  -- 找不到
  perform vltest.expect_replace_error('00000000-0000-4000-8000-000000000000', 1, 'correct', null, b, 'onsite', null, 'PT404',
    '找不到這個攤位費方案%', '不存在的方案');
  perform vltest.expect_replace_error(vltest.p('deleted'), 1, 'correct', null, b, 'onsite', null, 'PT404',
    '找不到這個攤位費方案%', '已刪除的方案');
  perform vltest.expect_replace_error(vltest.p('dv'), 1, 'correct', null, b, 'onsite', null, 'PT404',
    '找不到這個場地%', '場地已刪除');
  perform vltest.expect_replace_error(vltest.p('mv'), 1, 'correct', null, b, 'onsite', null, 'PT404',
    '找不到這個場地%', '場地已合併');

  -- 版本號不符：完整訊息（App 靠「剛剛按過的話，就是已經改好了」讓重送的人知道其實成功了）
  perform vltest.expect_replace_error(m, 2, 'correct', null, b, 'onsite', null, 'PT409',
    '這個攤位費方案在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改', '版本號不符');

  -- 已經結束的方案（含今天剛結束：期間不含結束日）
  perform vltest.expect_replace_error(vltest.p('ended'), 1, 'change', t, vltest.body('夜間攤'), 'onsite', null, 'PT409',
    pg_catalog.format('這個方案已經在 %s 結束，不能再修改；現在的收費請修改現行的方案，或新增方案', pg_catalog.to_char(t - 11, 'YYYY-MM-DD')),
    '已結束的方案');
  perform vltest.expect_replace_error(vltest.p('ends_today'), 1, 'correct', null, vltest.body('午班攤'), 'onsite', null, 'PT409',
    pg_catalog.format('這個方案已經在 %s 結束%%', pg_catalog.to_char(t - 1, 'YYYY-MM-DD')), '昨天是最後一天的方案');

  -- 同名（去空白後）同品項的另一個方案期間重疊：完整訊息一次，其餘比對開頭
  perform vltest.expect_replace_error(vltest.p('week'), 1, 'change', t - 5, vltest.body('假日攤'), 'onsite', null, 'PT409',
    '這個場地已經有另一個「假日攤」（同樣品項範圍）的方案，期間會重疊；請換一個方案名稱，或改那一個方案', '改價改成別的方案的名稱');
  perform vltest.expect_replace_error(vltest.p('week'), 1, 'correct', null, vltest.body(E' 假日攤\u3000'), 'onsite', null, 'PT409',
    '這個場地已經有另一個「假日攤」%', '名稱前後空白（含全形）不算差別');
  perform vltest.expect_replace_error(vltest.p('week'), 1, 'correct', null, vltest.body('夜間攤'), 'onsite', null, 'PT409',
    '這個場地已經有另一個「夜間攤」%', '已結束的同名方案期間重疊也不行（更正沿用 [開始,) 的期間）');
  perform vltest.expect_replace_error(vltest.p('week'), 1, 'correct', null, vltest.body('週日攤'), 'onsite', null, 'PT409',
    '這個場地已經有另一個「週日攤」%', '舊資料名稱尾巴帶全形空白也算同名');
  perform vltest.expect_replace_error(vltest.p('week'), 1, 'correct', null, vltest.body('角間攤'), 'onsite', null, 'PT409',
    '這個場地已經有另一個「角間攤」%', '位置等級不同的同名方案也算重複');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 改價成功（生效日在過去：舊方案結束、新方案現行）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('改費測試市場');
  m uuid := vltest.p('main');
  t date := public.taipei_today();
  d date := public.taipei_today() - 10;
  v_venue_before jsonb := vltest.row_of('public.venues', v);
  v_old_before jsonb := vltest.row_of('public.stall_fee_plans', m);
  v_res jsonb;
  v_old jsonb;
  v_new jsonb;
  v_audit jsonb;
begin
  assert (select x ->> 'fee' from pg_catalog.jsonb_array_elements(public.admin_list_venues(p_query => '改費測試市場') -> 'items') as x
          where x ->> 'name' = '改費測試市場') = 'stale', '改價前：場地清單的攤位費是 stale（都 200 天前確認）';

  v_res := public.admin_replace_fee_plan(m, 1, 'change', d, $j${
      "plan_label": "\u3000一般攤位 ",
      "power_available": true,
      "components": [
        {"component": "rent", "amount_min": 2500, "unit": "per_month"},
        {"component": "cleaning", "amount_min": 50, "amount_max": 80, "unit": "per_operating_day"}
      ]
    }$j$::jsonb, 'phone', null);
  perform set_config('vltest.fee_main_new', v_res ->> 'id', true);

  -- 回傳值
  assert v_res ->> 'mode' = 'change' and v_res ->> 'replaced_id' = m::text, '回傳修改方式與被取代的方案';
  assert (v_res ->> 'replaced_until')::date = d, '舊方案到生效日為止（不含）';
  assert (v_res ->> 'valid_from')::date = d and v_res -> 'valid_until' = 'null'::jsonb, '新方案從生效日開始、沒有結束日';
  assert v_res ->> 'venue_id' = v::text and (v_res ->> 'version')::int = 1, '場地 id、新列版本 1';
  assert v_res ->> 'plan_label' = '一般攤位', '名稱去空白（含全形空白）';
  assert (v_res ->> 'power_available')::boolean is true and v_res -> 'water_available' = 'null'::jsonb, '有電、水不知道';
  assert v_res ->> 'verification_level' = 'staff_verified' and (v_res ->> 'verified_at')::timestamptz = now(),
    '電話確認 → staff_verified、確認時間＝現在';
  assert (select pg_catalog.array_agg(x ->> 'component' order by o)
          from pg_catalog.jsonb_array_elements(v_res -> 'components') with ordinality as t(x, o)) = array['rent', 'cleaning'],
    '費用項目依送出順序回傳';
  assert ((v_res -> 'components' -> 1) ->> 'amount_max')::int = 80 and (v_res -> 'components' -> 0) ? 'id', '費用項目含 id 與金額';

  -- 舊方案：只改期間（版本號＋1），確認時間、內容、費用項目都不變
  v_old := vltest.row_of('public.stall_fee_plans', m);
  assert v_old ->> 'valid_during' = pg_catalog.format('[%s,%s)', t - 100, d), '舊方案期間結束在生效日';
  assert (v_old ->> 'version')::int = 2, '舊方案版本號＋1';
  assert v_old -> 'deleted_at' = 'null'::jsonb, '舊方案留著當紀錄（不刪）';
  assert (v_old - array['valid_during', 'version', 'updated_at']) = (v_old_before - array['valid_during', 'version', 'updated_at']),
    '舊方案其他欄位（確認時間、來源、名稱…）都沒變';
  assert vltest.amounts(m) = array[2000], '舊方案的費用項目沒變';
  v_audit := vltest.last_audit('stall_fee_plans', m);
  assert v_audit ->> 'action' = 'update' and v_audit ->> 'actor' = vltest.admin_id()::text and (v_audit -> 'diff') ? 'valid_during',
    '舊方案的稽核：管理員改了期間';

  -- 新方案
  v_new := vltest.row_of('public.stall_fee_plans', (v_res ->> 'id')::uuid);
  assert v_new ->> 'valid_during' = pg_catalog.format('[%s,)', d), '新方案期間 [生效日,)';
  assert v_new ->> 'location_tier' = 'corner', '沿用舊方案的位置等級';
  assert v_new ->> 'source_id' = v_res ->> 'source_id' and v_new ->> 'created_by' = vltest.admin_id()::text, '來源一致、建立者是管理員';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'phone_call', '電話確認的來源';
  assert vltest.amounts((v_res ->> 'id')::uuid) = array[50, 2500], '新方案的費用項目都寫入';
  assert vltest.last_audit('stall_fee_plans', (v_res ->> 'id')::uuid) ->> 'actor' = vltest.admin_id()::text, '新方案的稽核操作者是管理員';

  -- 鎖、場地本身、場地清單
  assert vltest.holds_advisory_lock('admin_add_fee_plan:' || v::text), '取了與新增攤位費同一把場地鎖';
  assert vltest.row_of('public.venues', v) = v_venue_before, '場地本身沒有被改';
  assert (select x ->> 'fee' from pg_catalog.jsonb_array_elements(public.admin_list_venues(p_query => '改費測試市場') -> 'items') as x
          where x ->> 'name' = '改費測試市場') = 'ok', '改價後：場地清單的攤位費變成 ok';

  -- 連按兩次：第二次版本號不符，什麼都沒寫入
  perform vltest.expect_replace_error(m, 1, 'change', d, vltest.body(), 'phone', null, 'PT409',
    '這個攤位費方案在你打開之後被改過了（剛剛按過的話，就是已經改好了）%', '連按兩次（改價）');
  -- 舊方案已經結束（生效日在過去）：用最新版本號也不能再改
  perform vltest.expect_replace_error(m, 2, 'correct', null, vltest.body(), 'phone', null, 'PT409',
    pg_catalog.format('這個方案已經在 %s 結束%%', pg_catalog.to_char(d - 1, 'YYYY-MM-DD')), '改價後的舊方案已結束');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 改價成功（未來生效、連續改價、各種邊界）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  f uuid := vltest.p('future');
  t date := public.taipei_today();
  v_res jsonb;
  v_res2 jsonb;
begin
  -- 未來生效：舊方案到生效日前一天仍是現行；新方案沿用舊方案的結束日
  v_res := public.admin_replace_fee_plan(f, 1, 'change', t + 30, vltest.body('固定攤', '{"goods_scope":"food"}'), 'onsite', null);
  assert (v_res ->> 'valid_from')::date = t + 30 and (v_res ->> 'valid_until')::date = t + 200, '新方案 [生效日, 舊方案結束日)';
  assert vltest.row_of('public.stall_fee_plans', f) ->> 'valid_during' = pg_catalog.format('[%s,%s)', t - 50, t + 30),
    '舊方案到生效日為止';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'field_visit', '現場確認的來源';

  -- 生效日不能在（已縮短的）舊方案結束之後；在那之前可以再改一次，三段期間互不重疊
  perform vltest.expect_replace_error(f, 2, 'change', t + 30, vltest.body('固定攤', '{"goods_scope":"food"}'), 'onsite', null,
    'PT400', pg_catalog.format('新價錢的開始日要在這個方案結束（%s）之前%%', pg_catalog.to_char(t + 29, 'YYYY-MM-DD')),
    '生效日等於舊方案的結束日（不含）');
  v_res2 := public.admin_replace_fee_plan(f, 2, 'change', t + 20, vltest.body('固定攤', '{"goods_scope":"food"}'), 'onsite', null);
  assert (v_res2 ->> 'valid_from')::date = t + 20 and (v_res2 ->> 'valid_until')::date = t + 30, '中間那段 [t+20, t+30)';
  assert vltest.ranges('固定攤')
         = array[pg_catalog.format('[%s,%s)', t - 50, t + 20), pg_catalog.format('[%s,%s)', t + 20, t + 30),
                 pg_catalog.format('[%s,%s)', t + 30, t + 200)], '連續改價：三段期間接續、不重疊';

  -- 開始日無下限的舊資料（匯入）也能改價
  v_res := public.admin_replace_fee_plan(vltest.p('no_lower'), 1, 'change', t - 1000, vltest.body('舊攤'), 'onsite', null);
  assert vltest.row_of('public.stall_fee_plans', vltest.p('no_lower')) ->> 'valid_during' = pg_catalog.format('(,%s)', t - 1000),
    '開始日無下限的舊方案也能結束';
  assert (v_res ->> 'valid_from')::date = t - 1000, '新方案從生效日開始';

  -- 最後一天是今天的方案：可以從今天改價（新方案只有今天一天）
  v_res := public.admin_replace_fee_plan(vltest.p('last_day'), 1, 'change', t, vltest.body('晚班攤'), 'onsite', null);
  assert (v_res ->> 'valid_from')::date = t and (v_res ->> 'valid_until')::date = t + 1, '新方案 [今天, 明天)';

  -- 一年後生效（上限當天）可以
  v_res := public.admin_replace_fee_plan(vltest.p('edge'), 1, 'change', t + 365, vltest.body('邊界攤'), 'onsite', null);
  assert (v_res ->> 'valid_from')::date = t + 365, '一年後生效';

  -- 改價可以順便改名稱、品項：避開已結束的同名方案（新期間不重疊）就可以
  v_res := public.admin_replace_fee_plan(vltest.p('week'), 1, 'change', t - 5, vltest.body('夜間攤'), 'onsite', null);
  assert v_res ->> 'plan_label' = '夜間攤' and (v_res ->> 'valid_from')::date = t - 5, '改名成已結束方案的名稱（期間不重疊）';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 更正成功（官方公告）：舊方案軟刪除、新方案沿用期間
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  c uuid := vltest.p('correct');
  t date := public.taipei_today();
  v_res jsonb;
  v_old jsonb;
  v_src jsonb;
  v_audit jsonb;
begin
  v_res := public.admin_replace_fee_plan(c, 1, 'correct', null, $j${
      "plan_label": "臨時攤位",
      "goods_scope": "non_food",
      "components": [
        {"component": "rent", "amount_min": 600, "unit": "per_operating_day"},
        {"component": "deposit", "amount_min": 1000, "unit": "one_time", "refundable": true}
      ]
    }$j$::jsonb, 'official_notice', 'https://www.taichung.gov.tw/notice/2');
  perform set_config('vltest.fee_correct_new', v_res ->> 'id', true);

  assert v_res ->> 'mode' = 'correct' and v_res ->> 'replaced_id' = c::text and v_res -> 'replaced_until' = 'null'::jsonb,
    '更正：沒有舊方案結束日';
  assert (v_res ->> 'valid_from')::date = t - 20 and v_res -> 'valid_until' = 'null'::jsonb, '新方案沿用舊方案的期間';
  assert v_res ->> 'plan_label' = '臨時攤位' and v_res ->> 'goods_scope' = 'non_food', '名稱可以一起更正';
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告 → official_confirmed';
  assert ((v_res -> 'components' -> 1) ->> 'refundable')::boolean is true, '押金可退還';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'title' = 'www.taichung.gov.tw', '公告來源';

  v_old := vltest.row_of('public.stall_fee_plans', c);
  assert v_old -> 'deleted_at' <> 'null'::jsonb and v_old ->> 'deleted_reason' = '更正（App「修改這個方案」）', '舊方案軟刪除並寫原因';
  assert v_old ->> 'valid_during' = pg_catalog.format('[%s,)', t - 20), '舊方案的期間不變（錯的內容不當成「曾經有效」）';
  assert vltest.amounts(c) = array[500], '舊方案的費用項目留著（稽核查得到）';
  v_audit := vltest.last_audit('stall_fee_plans', c);
  assert v_audit ->> 'action' = 'update' and v_audit ->> 'actor' = vltest.admin_id()::text and (v_audit -> 'diff') ? 'deleted_at',
    '舊方案的稽核：管理員刪除';
  assert vltest.row_of('public.stall_fee_plans', (v_res ->> 'id')::uuid) ->> 'valid_during' = pg_catalog.format('[%s,)', t - 20)
     and vltest.row_of('public.stall_fee_plans', (v_res ->> 'id')::uuid) ->> 'location_tier' = 'standard', '新方案的期間與位置等級';

  -- 連按兩次：舊方案已刪除 → PT404（訊息提到「剛剛更正過了」）
  perform vltest.expect_replace_error(c, 1, 'correct', null, vltest.body('臨時攤位'), 'official_notice',
    'https://www.taichung.gov.tw/notice/2', 'PT404', '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）', '連按兩次（更正）');

  -- 品項不同就不算重複：平日攤更正成「假日攤（食品）」，與現行的「假日攤（不限品項）」並存
  v_res := public.admin_replace_fee_plan(vltest.p('weekday'), 1, 'correct', null,
                                         vltest.body('假日攤', '{"goods_scope":"food"}'), 'onsite', null);
  assert v_res ->> 'plan_label' = '假日攤' and v_res ->> 'goods_scope' = 'food', '同名不同品項可以並存';
  assert vltest.ranges('假日攤') = array[pg_catalog.format('[%s,)', t - 30), pg_catalog.format('[%s,)', t - 30)],
    '兩個「假日攤」期間相同（品項不同）';
end
$$;
reset role;

-- anon：改價的新舊方案都讀得到（舊的當歷史），更正掉的舊方案讀不到
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.stall_fee_plans p
          where p.id in (vltest.p('main'), vltest.p('main_new'))) = 2, 'anon 讀得到改價後的新舊兩個方案';
  assert (select pg_catalog.count(*) from public.stall_fee_components c where c.plan_id = vltest.p('main_new')) = 2,
    'anon 讀得到新方案的費用項目';
  assert (select pg_catalog.count(*) from public.stall_fee_plans p where p.id = vltest.p('correct')) = 0,
    'anon 讀不到更正掉的舊方案';
  assert (select pg_catalog.count(*) from public.stall_fee_plans p where p.id = vltest.p('correct_new')) = 1,
    'anon 讀得到更正後的方案';
end
$$;
reset role;

rollback;
\o
