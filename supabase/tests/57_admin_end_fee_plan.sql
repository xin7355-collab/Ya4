-- =====================================================================
-- 測試 57：寫入包結束攤位費方案 admin_end_fee_plan（20261225000002，ADR-0017 補充三十）
--   - 結構：SECURITY DEFINER、固定 search_path；anon／public 不能執行，authenticated 可呼叫（函式內再檢查管理員）
--   - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入（全 null 也一樣先擋權限）
--   - PT400：缺方案 id、缺版本號；PT404：方案不存在、已刪除、場地已刪除或已合併；
--     PT409：版本號不符、有人查證過（官方確認、本站查證、使用者回報）、已經結束（昨天以前、今天剛結束）；
--     先後順序：版本號 → 可信度 → 已經結束。失敗時什麼都沒變
--   - 以前就開始的（含開始日無下限、有結束日的）：有效到昨天（[開始, 今天)），舊的留著、費用項目與來源不動、版本號＋1、
--     稽核記到管理員；取和新增、改價、匯入同一把場地鎖；結束之後同名的新方案可以從今天開始；再結束一次 → PT409
--   - 今天才開始、還沒開始的：軟刪除、寫明原因；anon 讀不到；同名的新方案可以從今天開始
--   - 場地本身、同場地別的方案都不動
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
-- ---------------------------------------------------------------------
create function vltest.ep(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.ep_' || p_key)::uuid
$$;
-- 臺南市的場地（位置取第一個區的代表點，一定在區界內）
create function vltest.ep_venue(p_key text, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, source_id)
  values (p_name, (select d.centroid from public.districts d where d.county_code = '67000' order by d.code limit 1),
          'pin', 'published', 'public_market', 'public_market',
          (select s.id from public.data_sources s where s.title = '結束方案測試來源'))
  returning id into v;
  perform pg_catalog.set_config('vltest.ep_' || p_key, v::text, true);
  return v;
end
$$;
-- 一個方案（一個費用項目：每月租金）；預設待驗證、沒有確認時間（Claude 寫入的樣子）
create function vltest.ep_plan(p_key text, p_venue uuid, p_label text, p_range daterange,
                               p_level public.verification_level default 'unverified')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, valid_during, source_id, verification_level, verified_at)
  values (p_venue, p_label, 'any', p_range, (select s.id from public.data_sources s where s.title = '結束方案測試來源'),
          p_level, case when p_level = 'unverified' then null else pg_catalog.now() - interval '30 days' end)
  returning id into v;
  insert into public.stall_fee_components (plan_id, component, amount_min, unit) values (v, 'rent', 2000, 'per_month');
  perform pg_catalog.set_config('vltest.ep_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.ep_row(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(p) from public.stall_fee_plans p where p.id = p_id
$$;
create function vltest.ep_audit(p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = 'stall_fee_plans' and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 方案、費用項目、場地、來源、稽核的完整狀態（失敗時要完全沒變；成功時用來確認別的都沒動）
create function vltest.ep_state(p_except uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'plans', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) order by p.id) from public.stall_fee_plans p
              where p.id is distinct from p_except),
    'components', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.id) from public.stall_fee_components c),
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources))
$$;
create function vltest.ep_n_audit() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from private.audit_log
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變（連稽核都沒有）
create function vltest.expect_ep_error(p_id uuid, p_version int, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ep_state();
  v_audit bigint := vltest.ep_n_audit();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_end_fee_plan(p_id, p_version);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.ep_state() <> v_before or vltest.ep_n_audit() <> v_audit then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（今天＝taipei_today()；期間 [開始, 結束) 不含結束日）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('official_site', '結束方案測試來源');
do $$
declare
  t constant date := public.taipei_today();
  m uuid;
begin
  m := vltest.ep_venue('market', '結束方案測試市場');
  perform vltest.ep_venue('other', '結束方案別的市場');
  perform vltest.ep_venue('merged', '結束方案已合併');
  perform vltest.ep_venue('deleted', '結束方案已刪除');
  perform vltest.ep_plan('old', m, '短期出租', daterange(t - 30, null));
  perform vltest.ep_plan('yesterday', m, '昨天才開始', daterange(t - 1, null));
  perform vltest.ep_plan('bounded', m, '有結束日', daterange(t - 30, t + 10));
  perform vltest.ep_plan('always', m, '一直都有效', daterange(null, null));
  perform vltest.ep_plan('today', m, '今天才開始', daterange(t, null));
  perform vltest.ep_plan('future', m, '下個月開始', daterange(t + 30, null));
  perform vltest.ep_plan('ended', m, '早就結束', daterange(t - 30, t - 5));
  perform vltest.ep_plan('ended_today', m, '今天剛結束', daterange(t - 30, t));
  perform vltest.ep_plan('gone', m, '已經刪除', daterange(t - 30, null));
  perform vltest.ep_plan('official', m, '官方確認過', daterange(t - 30, null), 'official_confirmed');
  perform vltest.ep_plan('staff', m, '本站查證過', daterange(t - 30, null), 'staff_verified');
  perform vltest.ep_plan('community', m, '使用者回報', daterange(t - 30, null), 'community_reported');
  perform vltest.ep_plan('staff_ended', m, '查證過也結束了', daterange(t - 30, t - 5), 'staff_verified');
  perform vltest.ep_plan('in_merged', vltest.ep('merged'), '短期出租', daterange(t - 30, null));
  perform vltest.ep_plan('in_deleted', vltest.ep('deleted'), '短期出租', daterange(t - 30, null));
end
$$;
update public.stall_fee_plans set deleted_at = now(), deleted_reason = '測試' where id = vltest.ep('gone');
update public.venues set status = 'merged', merged_into_id = vltest.ep('market') where id = vltest.ep('merged');
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.ep('deleted');

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_end_fee_plan(uuid,integer)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_end_fee_plan 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), '固定 search_path';
  assert (select p.provolatile from pg_proc p where p.oid = v_fn) = 'v', '會寫資料（volatile，測試 46 的稽核情境會檢查）';
  assert not has_function_privilege('anon', v_fn, 'execute') and not has_function_privilege('public', v_fn, 'execute'),
    'anon／public 不能結束方案';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

-- ---------------------------------------------------------------------
-- 權限：沒有權限的人什麼都改不了（全 null 參數也一樣先擋權限）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select public.admin_end_fee_plan(null, null)', '42501', 'anon 結束方案');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_ep_error(null, null, 'PT403', '需要管理員權限%', '一般帳號（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.expect_ep_error(null, null, 'PT403', '需要管理員權限%', '審核員（全 null）'); end $$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_ep_error(null, null, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（全 null）');
  perform vltest.expect_ep_error(vltest.ep('old'), 1, 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員（參數都對）');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：參數錯誤、找不到、版本號、有人查證過、已經結束
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
begin
  perform vltest.expect_ep_error(null, 1, 'PT400', '缺少攤位費方案 id', '缺 id');
  perform vltest.expect_ep_error(vltest.ep('old'), null, 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_ep_error(vltest.ep('old'), 0, 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_ep_error('00000000-0000-4000-8000-0000000000ed', 1, 'PT404', '找不到這個攤位費方案%', '不存在的方案');
  perform vltest.expect_ep_error(vltest.ep('gone'), 2, 'PT404', '找不到這個攤位費方案%', '已刪除的方案');
  perform vltest.expect_ep_error(vltest.ep('in_merged'), 1, 'PT404', '找不到這個場地%', '場地已合併');
  perform vltest.expect_ep_error(vltest.ep('in_deleted'), 1, 'PT404', '找不到這個場地%', '場地已刪除');
  perform vltest.expect_ep_error(vltest.ep('old'), 2, 'PT409', '%打開之後被改過了%', '版本號不符');
  -- 有人查證過的：不管是誰確認的都以查證的為準
  perform vltest.expect_ep_error(vltest.ep('official'), 1, 'PT409', '這個攤位費方案有人查證過%', '官方確認');
  perform vltest.expect_ep_error(vltest.ep('staff'), 1, 'PT409', '這個攤位費方案有人查證過%', '本站查證');
  perform vltest.expect_ep_error(vltest.ep('community'), 1, 'PT409', '這個攤位費方案有人查證過%', '使用者回報');
  perform vltest.expect_ep_error(vltest.ep('ended'), 1, 'PT409', '這個方案已經在 % 結束了', '早就結束');
  perform vltest.expect_ep_error(vltest.ep('ended_today'), 1, 'PT409', '這個方案已經在 % 結束了', '今天剛結束');
  -- 先後順序：版本號 → 可信度 → 已經結束
  perform vltest.expect_ep_error(vltest.ep('staff_ended'), 9, 'PT409', '%打開之後被改過了%', '版本號先於可信度');
  perform vltest.expect_ep_error(vltest.ep('staff_ended'), 1, 'PT409', '這個攤位費方案有人查證過%', '可信度先於已經結束');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：以前就開始的 → 有效到昨天
-- ---------------------------------------------------------------------
do $$
declare
  t constant date := public.taipei_today();
  r jsonb;
  v_before jsonb;
  v_rest jsonb;
  v_row jsonb;
  v_a jsonb;
  v_new jsonb;
begin
  assert not vltest.holds_advisory_lock('admin_add_fee_plan:' || vltest.ep('market')::text), '結束前沒有這個場地的鎖';
  v_before := vltest.ep_row(vltest.ep('old'));
  v_rest := vltest.ep_state(vltest.ep('old'));
  r := public.admin_end_fee_plan(vltest.ep('old'), 1);
  assert r ->> 'id' = vltest.ep('old')::text and r ->> 'venue_id' = vltest.ep('market')::text and (r ->> 'version')::int = 2
     and r ->> 'plan_label' = '短期出租' and r ->> 'goods_scope' = 'any' and r ->> 'mode' = 'ended'
     and r ->> 'valid_until' = to_char(t, 'YYYY-MM-DD'), '結束的回傳：' || r::text;
  assert vltest.holds_advisory_lock('admin_add_fee_plan:' || vltest.ep('market')::text), '取了和新增、改價、匯入同一把鎖';

  -- 只改了有效期間與版本號（更新時間由 trigger 寫）：確認時間、來源、內容都不動，沒有刪除
  v_row := vltest.ep_row(vltest.ep('old'));
  assert v_row ->> 'valid_during' = pg_catalog.format('[%s,%s)', to_char(t - 30, 'YYYY-MM-DD'), to_char(t, 'YYYY-MM-DD')),
    '有效到昨天：' || (v_row ->> 'valid_during');
  assert v_row - 'valid_during' - 'version' - 'updated_at' = v_before - 'valid_during' - 'version' - 'updated_at',
    '其他欄位不動：' || v_row::text;
  assert vltest.ep_state(vltest.ep('old')) = v_rest, '費用項目、別的方案、場地、來源都不動';
  v_a := vltest.ep_audit(vltest.ep('old'));
  assert v_a ->> 'action' = 'update' and v_a ->> 'actor' = vltest.admin_id()::text and v_a -> 'diff' ? 'valid_during',
    '稽核記到管理員：' || v_a::text;

  -- 再結束一次：版本號不符；拿新的版本號 → 已經結束了
  perform vltest.expect_ep_error(vltest.ep('old'), 1, 'PT409', '%打開之後被改過了%', '連按兩次');
  perform vltest.expect_ep_error(vltest.ep('old'), 2, 'PT409', '這個方案已經在 % 結束了', '已經結束再結束');

  -- 同名的新方案可以從今天開始（期間不重疊）
  v_new := public.admin_add_fee_plan(vltest.ep('market'),
    '{"plan_label":"短期出租","goods_scope":"any","components":[{"component":"rent","amount_min":2500,"unit":"per_month"}]}',
    'official_notice', 'https://www.example.org/vacant/202701');
  assert v_new ->> 'valid_from' = to_char(t, 'YYYY-MM-DD'), '新方案從今天開始：' || v_new::text;

  -- 昨天才開始的：只有效過昨天一天
  r := public.admin_end_fee_plan(vltest.ep('yesterday'), 1);
  assert r ->> 'mode' = 'ended' and vltest.ep_row(vltest.ep('yesterday')) ->> 'valid_during'
         = pg_catalog.format('[%s,%s)', to_char(t - 1, 'YYYY-MM-DD'), to_char(t, 'YYYY-MM-DD')), '昨天才開始：' || r::text;
  -- 本來有結束日、開始日無下限的
  r := public.admin_end_fee_plan(vltest.ep('bounded'), 1);
  assert r ->> 'mode' = 'ended' and vltest.ep_row(vltest.ep('bounded')) ->> 'valid_during'
         = pg_catalog.format('[%s,%s)', to_char(t - 30, 'YYYY-MM-DD'), to_char(t, 'YYYY-MM-DD')), '有結束日的提早結束：' || r::text;
  r := public.admin_end_fee_plan(vltest.ep('always'), 1);
  assert r ->> 'mode' = 'ended' and vltest.ep_row(vltest.ep('always')) ->> 'valid_during'
         = pg_catalog.format('(,%s)', to_char(t, 'YYYY-MM-DD')), '開始日無下限：' || r::text;
end
$$;

-- ---------------------------------------------------------------------
-- 成功：今天才開始、還沒開始的 → 沒有有效過，軟刪除
-- ---------------------------------------------------------------------
do $$
declare
  t constant date := public.taipei_today();
  r jsonb;
  k text;
  v_before jsonb;
  v_row jsonb;
  v_new jsonb;
begin
  foreach k in array array['today', 'future'] loop
    v_before := vltest.ep_row(vltest.ep(k));
    r := public.admin_end_fee_plan(vltest.ep(k), 1);
    assert r ->> 'mode' = 'deleted' and r -> 'valid_until' = 'null'::jsonb and (r ->> 'version')::int = 2, k || '：' || r::text;
    v_row := vltest.ep_row(vltest.ep(k));
    assert v_row ->> 'deleted_at' is not null and v_row ->> 'deleted_reason' like '還沒生效過%', k || ' 寫明原因：' || v_row::text;
    assert v_row - 'deleted_at' - 'deleted_reason' - 'version' - 'updated_at'
         = v_before - 'deleted_at' - 'deleted_reason' - 'version' - 'updated_at', k || ' 其他欄位不動（期間也不動）：' || v_row::text;
    perform vltest.expect_ep_error(vltest.ep(k), 2, 'PT404', '找不到這個攤位費方案%', k || ' 刪掉後再結束');
  end loop;
  v_new := public.admin_add_fee_plan(vltest.ep('market'),
    '{"plan_label":"今天才開始","goods_scope":"any","components":[{"component":"rent","amount_min":2600,"unit":"per_month"}]}',
    'official_notice', 'https://www.example.org/vacant/202701');
  assert v_new ->> 'valid_from' = to_char(t, 'YYYY-MM-DD'), '同一天換新的也可以：' || v_new::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：anon 現行的方案只剩新的那幾個與查證過的；結束的讀得到期間（當紀錄），刪掉的讀不到
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  t constant date := public.taipei_today();
  v_want constant text[] := array['短期出租', '今天才開始', '官方確認過', '本站查證過', '使用者回報'];
  v_now text[];
begin
  select pg_catalog.array_agg(p.plan_label) into v_now
  from public.stall_fee_plans p
  where p.venue_id = vltest.ep('market') and p.valid_during @> t;
  assert v_now @> v_want and v_want @> v_now and pg_catalog.cardinality(v_now) = 5, '現行的方案：' || v_now::text;
  assert (select count(*) from public.stall_fee_plans p where p.id = vltest.ep('old')) = 1, '結束的舊方案留著當紀錄';
  assert (select count(*) from public.stall_fee_plans p where p.id in (vltest.ep('today'), vltest.ep('future'))) = 0,
    '刪掉的讀不到';
end
$$;
reset role;

rollback;
\o
