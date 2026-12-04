-- =====================================================================
-- 測試 98：App 內管理模式「CSV 匯出」（20261204000001）
--   admin_export_venues／admin_export_sessions／admin_export_fee_plans
--     - 結構：三支都是 SECURITY DEFINER、固定 search_path；anon 不能執行、authenticated 可呼叫（函式內檢查管理員）；
--       共用檢查 private.admin_export_check 用戶端（anon、authenticated）都不能直接呼叫
--     - 權限：anon → 42501；一般帳號、審核員 → PT403；沒完成兩步驟驗證的管理員 → PT403（訊息提到兩步驟驗證）
--     - 參數錯誤 → PT400：每頁 null、0、負數、501 筆；p_after 空字串、超過 200 字（剛好 200 字可以）
--     - 內容：只有約定的欄位（不含 id、created_by、deleted_reason、來源的內部備註）；座標四捨五入到小數 6 位；
--       確認時間換成台灣日期（UTC 16:30 是台灣隔天）；適用期間拆成起日（含）與迄日（不含）；費用項目照定義順序
--     - 排除：已刪除、已合併、示意場地（測試資料庫有示意資料，先確認有，排除才有意義）與它們的時段、攤位費；
--       已刪除的時段與方案。要匯出：草稿、暫停營業、已結束的時段與方案、沒有費用項目的方案（components＝[]）
--     - 排序：同一區的場地在一起（東區 66000020 在西屯區 66000060 前面）；時段依類型（早市在夜市前）、
--       攤位費依適用起日（舊方案在前）
--     - 分頁：每頁 1、2 筆接著讀到底，和一次讀完的內容、順序完全一樣（不重複、不漏）；最後一頁 next＝null；
--       每頁筆數剛好等於全部筆數 → 一頁讀完、next＝null；從最後面之後讀 → rows＝[]；total 每一頁都是全部筆數
--     - 只讀：呼叫後資料來源、稽核紀錄的數量不變
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '匯出測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.exp_' || p_key)::uuid
$$;
create function vltest.sid(p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select v.short_id from public.venues v where v.id = vltest.v(p_key)
$$;
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status, p_point extensions.geography,
                                p_legal public.legal_basis default 'public_market',
                                p_kind public.venue_kind default 'public_market')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind)
  values (p_name, p_point, 'pin', p_status, p_legal, p_kind)
  returning id into v;
  perform pg_catalog.set_config('vltest.exp_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.mk_session(p_venue uuid, p_type public.session_type, p_rule jsonb,
                                  p_open time default null, p_close time default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day)
  values (p_venue, p_type, p_rule, p_open, p_close, coalesce(p_close <= p_open, false))
  returning id into v;
  return v;
end
$$;
create function vltest.mk_plan(p_key text, p_venue uuid, p_label text, p_range daterange,
                               p_goods public.goods_scope default 'any', p_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.stall_fee_plans (id, venue_id, plan_label, goods_scope, valid_during, source_id)
  values (coalesce(p_id, pg_catalog.gen_random_uuid()), p_venue, p_label, p_goods, p_range, vltest.src())
  returning id into v;
  perform pg_catalog.set_config('vltest.exp_' || p_key, v::text, true);
  return v;
end
$$;
-- 一頁
create function vltest.page(p_fn text, p_after text, p_limit int) returns jsonb
language plpgsql as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select public.%I(%L, %s)', p_fn, p_after, p_limit) into v;
  return v;
end
$$;
-- 每頁 p_limit 筆接著讀到底：{"rows": 全部的列接起來, "pages": 讀了幾頁, "totals": 每一頁的 total}
create function vltest.read_all(p_fn text, p_limit int) returns jsonb
language plpgsql as $$
declare
  v_after text := null;
  v_page jsonb;
  v_rows jsonb := '[]';
  v_pages int := 0;
  v_totals jsonb := '[]';
begin
  loop
    v_page := vltest.page(p_fn, v_after, p_limit);
    v_pages := v_pages + 1;
    if v_pages > 100 then
      raise exception 'TEST FAIL [%]: 讀了 100 頁還沒結束（next 沒有往後走）', p_fn;
    end if;
    if pg_catalog.jsonb_array_length(v_page -> 'rows') > p_limit then
      raise exception 'TEST FAIL [%]: 一頁超過 % 筆', p_fn, p_limit;
    end if;
    v_rows := v_rows || (v_page -> 'rows');
    v_totals := v_totals || pg_catalog.jsonb_build_array(v_page -> 'total');
    exit when v_page ->> 'next' is null;
    if pg_catalog.jsonb_array_length(v_page -> 'rows') <> p_limit then
      raise exception 'TEST FAIL [%]: 還有下一頁時這一頁應該是滿的（% 筆）', p_fn, p_limit;
    end if;
    v_after := v_page ->> 'next';
  end loop;
  return pg_catalog.jsonb_build_object('rows', v_rows, 'pages', v_pages, 'totals', v_totals);
end
$$;
create function vltest.keys_of(p_obj jsonb) returns text[]
language sql immutable as $$
  select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_obj) as k
$$;
create function vltest.n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.n_audit() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from private.audit_log
$$;
create function vltest.n_demo(p_what text) returns bigint
language sql stable security definer set search_path = '' as $$
  select case p_what
    when 'venues' then (select pg_catalog.count(*) from public.venues where is_demo and deleted_at is null)
    when 'sessions' then (select pg_catalog.count(*) from public.venue_sessions s join public.venues v on v.id = s.venue_id
                          where v.is_demo and s.deleted_at is null)
    when 'plans' then (select pg_catalog.count(*) from public.stall_fee_plans p join public.venues v on v.id = p.venue_id
                       where v.is_demo and p.deleted_at is null)
  end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（東區內 E＝(120.69703, 24.13733)、西屯區內 W＝(120.6267, 24.18305)）
--   甲（已發佈、東區、欄位都有）、乙（草稿、西屯區、只有必填）、丙（暫停營業、東區）會匯出；
--   丁（已刪除）、戊（已合併到甲）不會
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title, url, note)
values ('field_visit', '匯出測試來源', 'https://example.gov.tw/export', '內部備註：不能匯出');
do $$
declare
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
  v_m uuid;
  v_new uuid;
begin
  v_a := vltest.mk_venue('a', '匯出測試甲市場', 'published', 'SRID=4326;POINT(120.6970349 24.1373351)');
  v_b := vltest.mk_venue('b', '匯出測試乙廟口', 'draft', 'SRID=4326;POINT(120.6267 24.18305)', 'unknown', 'other');
  v_c := vltest.mk_venue('c', '匯出測試丙夜市', 'temporarily_closed', 'SRID=4326;POINT(120.69603 24.13633)',
                         'licensed_night_market', 'night_market');
  v_d := vltest.mk_venue('d', '匯出測試丁已刪除', 'published', 'SRID=4326;POINT(120.69703 24.13733)');
  v_m := vltest.mk_venue('m', '匯出測試戊已合併', 'published', 'SRID=4326;POINT(120.69703 24.13733)');

  update public.venues
     set aliases = array['甲市', '甲場'], address = '臺中市東區匯出路1號', manager_org = '甲市場管理委員會',
         website_url = 'https://example.gov.tw/a', social_url = 'https://www.facebook.com/a',
         verification_level = 'official_confirmed', verified_at = '2026-11-30 16:30:00+00', source_id = vltest.src()
   where id = v_a;

  -- 時段：甲的夜市先建（順序要靠排序鍵，不是建立順序）
  perform vltest.mk_session(v_a, 'night_market', '{"kind":"weekly","byday":[5,6]}', '17:00', '01:00');
  update public.venue_sessions
     set valid_during = '[2026-01-01,2026-12-01)', note = '週五、六晚上', verification_level = 'staff_verified',
         verified_at = '2026-11-01 02:00:00+00', source_id = vltest.src()
   where venue_id = v_a and session_type = 'night_market';
  perform vltest.mk_session(v_a, 'morning_market', '{"kind":"daily"}', '06:00', '12:00');
  perform vltest.mk_session(v_a, 'evening_market', '{"kind":"weekly","byday":[3]}', '15:00', '18:00');
  update public.venue_sessions set deleted_at = now(), deleted_reason = '內部刪除原因：不能匯出'
   where venue_id = v_a and session_type = 'evening_market';
  perform vltest.mk_session(v_b, 'temple_fair', '{"kind":"irregular","note":"依廟方公告"}');
  -- 丙：時間順序和類型順序不一樣（夜市的類型排在假日市集前面，但 17:00 比 10:00 晚）；
  -- 同樣 10:00 的兩筆，id 的順序故意和類型順序相反（日間市場的 id 比較小），看得出有照類型排
  insert into public.venue_sessions (id, venue_id, session_type, recurrence, opens_at, closes_at)
  values ('ffffffff-0000-4000-8000-0000000000d2', v_c, 'weekend_fair', '{"kind":"weekly","byday":[6,7]}', '10:00', '16:00'),
         ('00000000-0000-4000-8000-0000000000d1', v_c, 'daytime_market', '{"kind":"daily"}', '10:00', '14:00');
  perform vltest.mk_session(v_c, 'night_market', '{"kind":"weekly","byday":[5]}', '17:00', '23:00');
  perform vltest.mk_session(v_c, 'other', '{"kind":"irregular","note":"看主辦公告"}');
  perform vltest.mk_session(v_d, 'morning_market', '{"kind":"daily"}', '06:00', '12:00');
  perform vltest.mk_session(v_m, 'morning_market', '{"kind":"daily"}', '06:00', '12:00');

  -- 攤位費：甲的新方案先建、id 比舊方案小（排序要靠適用起日，不是建立順序或 id），
  -- 費用項目故意照「抽成、押金、租金」的順序建
  v_new := vltest.mk_plan('p_new', v_a, '一般攤位', '[2026-01-01,)', 'any', '00000000-0000-4000-8000-0000000000e1');
  update public.stall_fee_plans
     set stall_width_m = 1.5, stall_depth_m = 2.0, size_note = '含走道', power_available = true,
         restrictions = '不可用明火', note = '月租含清潔', verification_level = 'official_confirmed',
         verified_at = '2026-12-03 16:00:00+00'
   where id = v_new;
  insert into public.stall_fee_components (plan_id, component, pct_min, pct_max)
  values (v_new, 'commission', 5, 8);
  insert into public.stall_fee_components (plan_id, component, amount_min, unit, refundable, note)
  values (v_new, 'deposit', 5000, 'one_time', true, '退租時退還');
  insert into public.stall_fee_components (plan_id, component, amount_min, amount_max, unit)
  values (v_new, 'rent', 3000, 3500, 'per_month');
  perform vltest.mk_plan('p_old', v_a, '一般攤位', '[2025-01-01,2026-01-01)', 'any', 'ffffffff-0000-4000-8000-0000000000e2');
  insert into public.stall_fee_components (plan_id, component, amount_min, unit)
  values (vltest.v('p_old'), 'rent', 2500, 'per_month');
  perform vltest.mk_plan('p_del', v_a, '已刪除方案', '[2026-01-01,)');
  update public.stall_fee_plans set deleted_at = now(), deleted_reason = '內部刪除原因：不能匯出'
   where id = vltest.v('p_del');
  perform vltest.mk_plan('p_b', v_b, '廟會攤位', '[2026-03-01,2026-03-03)', 'food');
  perform vltest.mk_plan('p_d', v_d, '丁的方案', '[2026-01-01,)');
  perform vltest.mk_plan('p_m', v_m, '戊的方案', '[2026-01-01,)');
end
$$;
-- 特殊狀態（超級使用者直接改；trigger 照常檢查）
update public.venues set deleted_at = now(), deleted_reason = '內部刪除原因：不能匯出' where id = vltest.v('d');
update public.venues set status = 'merged', merged_into_id = vltest.v('a') where id = vltest.v('m');

do $$
begin
  -- 示意資料要有，「排除示意資料」才測得到東西
  assert vltest.n_demo('venues') > 0, '測試資料庫有示意場地';
  assert vltest.n_demo('sessions') > 0, '測試資料庫有示意場地的營業時段';
  assert vltest.n_demo('plans') > 0, '測試資料庫有示意場地的攤位費';
  -- 排序的前提：甲、丙在東區，乙在西屯區
  assert (select v.district_code from public.venues v where v.id = vltest.v('a')) = '66000020', '甲在東區';
  assert (select v.district_code from public.venues v where v.id = vltest.v('c')) = '66000020', '丙在東區';
  assert (select v.district_code from public.venues v where v.id = vltest.v('b')) = '66000060', '乙在西屯區';
end
$$;

-- ---------------------------------------------------------------------
-- 結構與權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn regprocedure;
begin
  foreach v_fn in array array[
    'public.admin_export_venues(text,integer)'::regprocedure,
    'public.admin_export_sessions(text,integer)'::regprocedure,
    'public.admin_export_fee_plans(text,integer)'::regprocedure
  ] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text || '（函式內再檢查管理員）';
  end loop;
  assert not has_function_privilege('authenticated', 'private.admin_export_check(text,integer)', 'execute'),
    '登入者不能直接呼叫共用檢查';
  assert not has_function_privilege('anon', 'private.admin_export_check(text,integer)', 'execute'),
    'anon 不能直接呼叫共用檢查';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select public.admin_export_venues()', '42501', 'anon 匯出場地');
  perform vltest.expect_error('select public.admin_export_sessions()', '42501', 'anon 匯出時段');
  perform vltest.expect_error('select public.admin_export_fee_plans()', '42501', 'anon 匯出攤位費');
end
$$;
reset role;

-- 一般帳號、審核員、沒完成兩步驟驗證的管理員：PT403
do $$
declare
  v_who record;
  v_fn text;
  v_state text;
  v_msg text;
begin
  for v_who in
    select * from (values (vltest.user1_id(), 'aal2', '一般帳號'), (vltest.mod_id(), 'aal2', '審核員'),
                          (vltest.admin_id(), 'aal1', '沒完成兩步驟驗證的管理員')) as t(id, aal, label)
  loop
    perform vltest.set_claims(v_who.id, v_who.aal);
    set local role authenticated;
    foreach v_fn in array array['admin_export_venues', 'admin_export_sessions', 'admin_export_fee_plans'] loop
      begin
        perform vltest.page(v_fn, null, 500);
        raise exception 'TEST FAIL [%]: % 應該被擋下', v_who.label, v_fn;
      exception when others then
        get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
        assert v_state = 'PT403', v_who.label || ' 呼叫 ' || v_fn || ' 應該是 PT403，實際 ' || v_state || '：' || v_msg;
        assert v_msg like '%兩步驟驗證%', v_who.label || ' 的訊息提到兩步驟驗證：' || v_msg;
      end;
    end loop;
    reset role;
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- 管理員（aal2）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

-- 參數錯誤 → PT400
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array['admin_export_venues', 'admin_export_sessions', 'admin_export_fee_plans'] loop
    perform vltest.expect_error(pg_catalog.format('select public.%I(null, null)', v_fn), 'PT400', v_fn || ' 每頁 null 筆');
    perform vltest.expect_error(pg_catalog.format('select public.%I(null, 0)', v_fn), 'PT400', v_fn || ' 每頁 0 筆');
    perform vltest.expect_error(pg_catalog.format('select public.%I(null, -1)', v_fn), 'PT400', v_fn || ' 每頁 -1 筆');
    perform vltest.expect_error(pg_catalog.format('select public.%I(null, 501)', v_fn), 'PT400', v_fn || ' 每頁 501 筆');
    perform vltest.expect_error(pg_catalog.format('select public.%I(%L, 10)', v_fn, ''), 'PT400', v_fn || ' p_after 空字串');
    perform vltest.expect_error(pg_catalog.format('select public.%I(%L, 10)', v_fn, pg_catalog.repeat('a', 201)),
      'PT400', v_fn || ' p_after 201 字');
    -- 剛好 200 字可以（排序鍵都是數字開頭，'a…' 排在全部後面 → 空的一頁）
    assert vltest.page(v_fn, pg_catalog.repeat('a', 200), 10) -> 'rows' = '[]'::jsonb, v_fn || ' p_after 200 字可以';
  end loop;
  assert (select (public.admin_export_venues(null, 500)) ? 'rows'), '只給一個參數也能呼叫（每頁預設 500 筆）';
end
$$;

-- 場地
do $$
declare
  v_page jsonb := public.admin_export_venues();
  v_rows jsonb := v_page -> 'rows';
  v_a jsonb;
  v_b jsonb;
  v_c jsonb;
  v_east text[];
begin
  assert vltest.keys_of(v_page) = array['next', 'rows', 'total'], '回傳 rows、next、total';
  assert (v_page ->> 'total')::int = 3, '場地共 3 筆（不含已刪除、已合併、示意），實際 ' || (v_page ->> 'total');
  assert v_page -> 'next' = 'null'::jsonb, '一頁讀完 → next 是 null';
  assert pg_catalog.jsonb_array_length(v_rows) = 3, '這一頁 3 筆';

  -- 排序：東區（甲、丙依代碼）在前，西屯區（乙）最後
  select pg_catalog.array_agg(k order by k collate "C") into v_east from unnest(array[vltest.sid('a'), vltest.sid('c')]) as k;
  assert array[v_rows -> 0 ->> 'short_id', v_rows -> 1 ->> 'short_id', v_rows -> 2 ->> 'short_id']
         = v_east || vltest.sid('b'), '東區兩筆照代碼排在前面、西屯區在後';

  select r into v_a from pg_catalog.jsonb_array_elements(v_rows) as r where r ->> 'short_id' = vltest.sid('a');
  select r into v_b from pg_catalog.jsonb_array_elements(v_rows) as r where r ->> 'short_id' = vltest.sid('b');
  select r into v_c from pg_catalog.jsonb_array_elements(v_rows) as r where r ->> 'short_id' = vltest.sid('c');
  assert vltest.keys_of(v_a) = array['address', 'aliases', 'contact_phone', 'county_name', 'district_name', 'lat',
                                     'legal_basis', 'lng', 'manager_org', 'name', 'short_id', 'social_url',
                                     'source_title', 'source_url', 'status', 'venue_kind', 'verification_level',
                                     'verified_on', 'website_url'],
    '場地只有約定的欄位（沒有 id、created_by、deleted_reason、內部備註）：' || vltest.keys_of(v_a)::text;
  assert v_a ->> 'name' = '匯出測試甲市場', '甲：名稱';
  assert v_a ->> 'venue_kind' = 'public_market' and v_a ->> 'legal_basis' = 'public_market', '甲：類型、合法性';
  assert v_a ->> 'address' = '臺中市東區匯出路1號' and v_a ->> 'manager_org' = '甲市場管理委員會', '甲：地址、管理單位';
  assert (v_a -> 'lng')::numeric = 120.697035 and (v_a -> 'lat')::numeric = 24.137335,
    '甲：座標四捨五入到小數 6 位，實際 ' || (v_a ->> 'lng') || ',' || (v_a ->> 'lat');
  assert v_a -> 'aliases' = '["甲市", "甲場"]'::jsonb, '甲：別名（陣列）';
  assert v_a ->> 'website_url' = 'https://example.gov.tw/a' and v_a ->> 'social_url' = 'https://www.facebook.com/a', '甲：網址';
  assert v_a ->> 'county_name' = '臺中市' and v_a ->> 'district_name' = '東區', '甲：縣市、行政區名稱';
  assert v_a ->> 'status' = 'published' and v_a ->> 'verification_level' = 'official_confirmed', '甲：狀態、可信度';
  assert v_a ->> 'verified_on' = '2026-12-01', '甲：確認時間 UTC 11/30 16:30＝台灣 12/1，實際 ' || (v_a ->> 'verified_on');
  assert v_a ->> 'source_title' = '匯出測試來源' and v_a ->> 'source_url' = 'https://example.gov.tw/export', '甲：來源名稱與網址';

  assert v_b ->> 'status' = 'draft', '乙：草稿也匯出';
  assert v_b ->> 'legal_basis' = 'unknown' and v_b ->> 'venue_kind' = 'other', '乙：未查證、其他';
  assert v_b -> 'aliases' = '[]'::jsonb, '乙：沒有別名是空陣列';
  assert v_b -> 'address' = 'null'::jsonb and v_b -> 'manager_org' = 'null'::jsonb and v_b -> 'website_url' = 'null'::jsonb,
    '乙：沒填的欄位是 null';
  assert v_b -> 'verified_on' = 'null'::jsonb and v_b -> 'source_title' = 'null'::jsonb and v_b -> 'source_url' = 'null'::jsonb,
    '乙：沒有確認時間、沒有來源是 null';
  assert v_b ->> 'district_name' = '西屯區', '乙：行政區';
  assert v_c ->> 'status' = 'temporarily_closed', '丙：暫停營業也匯出';

  assert pg_catalog.strpos(v_page::text, '不能匯出') = 0, '場地匯出不含內部備註、刪除原因';
  assert pg_catalog.strpos(v_page::text, '匯出測試丁已刪除') = 0, '已刪除的場地不匯出';
  assert pg_catalog.strpos(v_page::text, '匯出測試戊已合併') = 0, '已合併的場地不匯出';
  assert pg_catalog.strpos(v_page::text, '【示意】') = 0, '示意場地不匯出';
end
$$;

-- 營業時段
do $$
declare
  v_page jsonb := public.admin_export_sessions(null, 500);
  v_rows jsonb := v_page -> 'rows';
  v_a jsonb;
  v_c text[];
  v_morning jsonb;
  v_night jsonb;
  v_fair jsonb;
  v_first_east text;
begin
  assert (v_page ->> 'total')::int = 7, '時段共 7 筆（不含已刪除時段、已刪除與已合併與示意場地的時段），實際 ' || (v_page ->> 'total');
  assert pg_catalog.jsonb_array_length(v_rows) = 7 and v_page -> 'next' = 'null'::jsonb, '一頁讀完';
  -- 甲的時段（照匯出順序）
  select pg_catalog.jsonb_agg(r order by o) into v_a
    from pg_catalog.jsonb_array_elements(v_rows) with ordinality as t(r, o) where r ->> 'venue_short_id' = vltest.sid('a');
  v_morning := v_a -> 0;
  v_night := v_a -> 1;
  -- 丙的時段類型（照匯出順序）
  select pg_catalog.array_agg(r ->> 'session_type' order by o) into v_c
    from pg_catalog.jsonb_array_elements(v_rows) with ordinality as t(r, o) where r ->> 'venue_short_id' = vltest.sid('c');
  v_fair := v_rows -> 6;
  assert vltest.keys_of(v_night) = array['closes_at', 'district_name', 'note', 'opens_at', 'recurrence', 'session_type',
                                         'source_title', 'source_url', 'valid_from', 'valid_until', 'venue_name',
                                         'venue_short_id', 'verification_level', 'verified_on'],
    '時段只有約定的欄位：' || vltest.keys_of(v_night)::text;
  -- 排序：東區兩個場地（甲、丙依代碼）的時段在前、各自排在一起，西屯區的乙最後
  select k into v_first_east from unnest(array[vltest.sid('a'), vltest.sid('c')]) as k order by k collate "C" limit 1;
  assert v_rows -> 0 ->> 'venue_short_id' = v_first_east, '代碼比較小的東區場地排第一';
  assert (select pg_catalog.array_agg(r ->> 'venue_short_id' order by o)
            from pg_catalog.jsonb_array_elements(v_rows) with ordinality as t(r, o))
         = case when v_first_east = vltest.sid('a')
                then array[vltest.sid('a'), vltest.sid('a'), vltest.sid('c'), vltest.sid('c'), vltest.sid('c'), vltest.sid('c'), vltest.sid('b')]
                else array[vltest.sid('c'), vltest.sid('c'), vltest.sid('c'), vltest.sid('c'), vltest.sid('a'), vltest.sid('a'), vltest.sid('b')] end,
    '同一個場地的時段排在一起，乙（西屯區）最後';
  -- 同一個場地裡：開始時間（早市 06:00 後建，仍排在夜市 17:00 前面）
  assert v_morning ->> 'session_type' = 'morning_market' and v_night ->> 'session_type' = 'night_market', '甲：早市在夜市前面';
  -- 丙：10:00 的假日市集、日間市場在 17:00 的夜市前面（夜市的類型順序比較前面也一樣）；
  -- 同樣 10:00 時照類型（假日市集在日間市場前面，id 的順序相反）；沒有時間的最後
  assert v_c = array['weekend_fair', 'daytime_market', 'night_market', 'other'],
    '丙：先照開始時間、同時間照類型、沒有時間的最後，實際 ' || v_c::text;
  assert v_fair ->> 'session_type' = 'temple_fair' and v_fair ->> 'venue_short_id' = vltest.sid('b'), '最後一筆是乙的廟會';

  assert v_night ->> 'venue_name' = '匯出測試甲市場' and v_night ->> 'district_name' = '東區', '夜市：場地名稱、行政區';
  assert v_night -> 'recurrence' = '{"kind":"weekly","byday":[5,6]}'::jsonb, '夜市：營業日（資料庫格式）';
  assert v_night ->> 'opens_at' = '17:00' and v_night ->> 'closes_at' = '01:00', '夜市：時間是 HH:MM';
  assert v_night ->> 'valid_from' = '2026-01-01' and v_night ->> 'valid_until' = '2026-12-01', '夜市：起日（含）與迄日（不含）';
  assert v_night ->> 'note' = '週五、六晚上', '夜市：備註';
  assert v_night ->> 'verification_level' = 'staff_verified' and v_night ->> 'verified_on' = '2026-11-01', '夜市：可信度、確認日';
  assert v_night ->> 'source_title' = '匯出測試來源', '夜市：來源';
  assert v_morning -> 'recurrence' = '{"kind":"daily"}'::jsonb, '早市：每天';
  assert v_morning -> 'valid_from' = 'null'::jsonb and v_morning -> 'valid_until' = 'null'::jsonb, '早市：沒有限定期間是 null';
  assert v_morning -> 'verified_on' = 'null'::jsonb and v_morning -> 'source_title' = 'null'::jsonb, '早市：沒有確認、沒有來源';
  assert v_fair -> 'opens_at' = 'null'::jsonb and v_fair -> 'closes_at' = 'null'::jsonb, '廟會：沒有時間是 null';
  assert v_fair -> 'recurrence' = '{"kind":"irregular","note":"依廟方公告"}'::jsonb, '廟會：不定期與說明';

  assert pg_catalog.strpos(v_page::text, '不能匯出') = 0, '時段匯出不含內部備註、刪除原因';
  assert pg_catalog.strpos(v_page::text, 'evening_market') = 0, '已刪除的時段不匯出';
end
$$;

-- 攤位費
do $$
declare
  v_page jsonb := public.admin_export_fee_plans(null, 500);
  v_rows jsonb := v_page -> 'rows';
  v_old jsonb := v_page -> 'rows' -> 0;
  v_new jsonb := v_page -> 'rows' -> 1;
  v_b jsonb := v_page -> 'rows' -> 2;
  v_comps jsonb;
begin
  assert (v_page ->> 'total')::int = 3, '攤位費共 3 個方案（不含已刪除方案、已刪除與已合併與示意場地的方案），實際 ' || (v_page ->> 'total');
  assert pg_catalog.jsonb_array_length(v_rows) = 3 and v_page -> 'next' = 'null'::jsonb, '一頁讀完';
  assert vltest.keys_of(v_new) = array['components', 'district_name', 'goods_scope', 'note', 'plan_label', 'power_available',
                                       'restrictions', 'size_note', 'source_title', 'source_url', 'stall_depth_m',
                                       'stall_width_m', 'valid_from', 'valid_until', 'venue_name', 'venue_short_id',
                                       'verification_level', 'verified_on', 'water_available'],
    '方案只有約定的欄位：' || vltest.keys_of(v_new)::text;
  -- 排序：甲的舊方案（2025 起，後建）在新方案（2026 起，先建）前面，乙最後
  assert v_old ->> 'valid_from' = '2025-01-01' and v_old ->> 'valid_until' = '2026-01-01', '第 1 筆是甲的舊方案（已結束也匯出）';
  assert v_new ->> 'valid_from' = '2026-01-01' and v_new -> 'valid_until' = 'null'::jsonb, '第 2 筆是甲的新方案（沒有迄日）';
  assert v_b ->> 'venue_short_id' = vltest.sid('b') and v_b ->> 'plan_label' = '廟會攤位', '第 3 筆是乙的方案';

  assert v_new ->> 'venue_short_id' = vltest.sid('a') and v_new ->> 'venue_name' = '匯出測試甲市場', '新方案：場地';
  assert v_new ->> 'plan_label' = '一般攤位' and v_new ->> 'goods_scope' = 'any', '新方案：名稱、品項';
  assert (v_new -> 'stall_width_m')::numeric = 1.5 and (v_new -> 'stall_depth_m')::numeric = 2.0, '新方案：攤位寬深';
  assert v_new ->> 'size_note' = '含走道' and v_new ->> 'restrictions' = '不可用明火' and v_new ->> 'note' = '月租含清潔',
    '新方案：尺寸說明、限制、備註';
  assert v_new -> 'power_available' = 'true'::jsonb and v_new -> 'water_available' = 'null'::jsonb,
    '新方案：有電＝true、有水不知道＝null';
  assert v_new ->> 'verification_level' = 'official_confirmed' and v_new ->> 'verified_on' = '2026-12-04',
    '新方案：確認時間 UTC 12/3 16:00＝台灣 12/4 00:00，實際 ' || (v_new ->> 'verified_on');
  assert v_new ->> 'source_title' = '匯出測試來源' and v_new ->> 'source_url' = 'https://example.gov.tw/export', '新方案：來源';

  v_comps := v_new -> 'components';
  assert pg_catalog.jsonb_array_length(v_comps) = 3, '新方案：3 個費用項目';
  assert vltest.keys_of(v_comps -> 0) = array['amount_max', 'amount_min', 'component', 'note', 'pct_max', 'pct_min',
                                              'refundable', 'unit'],
    '費用項目只有約定的欄位（沒有 id、plan_id）：' || vltest.keys_of(v_comps -> 0)::text;
  assert array[v_comps -> 0 ->> 'component', v_comps -> 1 ->> 'component', v_comps -> 2 ->> 'component']
         = array['rent', 'deposit', 'commission'], '費用項目照定義順序（租金、押金、抽成），不是建立順序';
  assert (v_comps -> 0 -> 'amount_min')::int = 3000 and (v_comps -> 0 -> 'amount_max')::int = 3500
         and v_comps -> 0 ->> 'unit' = 'per_month', '租金 3000–3500／月';
  assert (v_comps -> 1 -> 'amount_min')::int = 5000 and v_comps -> 1 -> 'amount_max' = 'null'::jsonb
         and v_comps -> 1 ->> 'unit' = 'one_time' and v_comps -> 1 -> 'refundable' = 'true'::jsonb
         and v_comps -> 1 ->> 'note' = '退租時退還', '押金 5000 一次性、可退還、備註';
  assert (v_comps -> 2 -> 'pct_min')::numeric = 5 and (v_comps -> 2 -> 'pct_max')::numeric = 8
         and v_comps -> 2 -> 'amount_min' = 'null'::jsonb and v_comps -> 2 -> 'unit' = 'null'::jsonb
         and v_comps -> 2 -> 'refundable' = 'false'::jsonb, '抽成 5–8%（沒有金額、沒有單位）';
  assert pg_catalog.jsonb_array_length(v_old -> 'components') = 1 and (v_old -> 'components' -> 0 -> 'amount_min')::int = 2500,
    '舊方案：租金 2500';
  assert v_b -> 'components' = '[]'::jsonb, '沒有費用項目的方案：components 是空陣列';
  assert v_b ->> 'goods_scope' = 'food' and v_b ->> 'valid_until' = '2026-03-03', '乙的方案：食品攤、迄日（不含）';

  assert pg_catalog.strpos(v_page::text, '不能匯出') = 0, '攤位費匯出不含內部備註、刪除原因';
  assert pg_catalog.strpos(v_page::text, '已刪除方案') = 0, '已刪除的方案不匯出';
  assert pg_catalog.strpos(v_page::text, '丁的方案') = 0 and pg_catalog.strpos(v_page::text, '戊的方案') = 0,
    '已刪除、已合併場地的方案不匯出';
end
$$;

-- 分頁：每頁 1、2 筆接著讀到底，和一次讀完完全一樣；每頁筆數剛好＝全部 → 一頁讀完；從最後面之後讀 → 空的
do $$
declare
  v_fn text;
  v_one jsonb;
  v_total int;
  v_all jsonb;
  v_by2 jsonb;
  v_exact jsonb;
  v_tail jsonb;
  v_sources bigint := vltest.n_sources();
  v_audit bigint := vltest.n_audit();
begin
  foreach v_fn in array array['admin_export_venues', 'admin_export_sessions', 'admin_export_fee_plans'] loop
    v_one := vltest.page(v_fn, null, 500);
    v_total := (v_one ->> 'total')::int;
    assert v_total >= 3 and pg_catalog.jsonb_array_length(v_one -> 'rows') = v_total, v_fn || '：一次讀完';
    v_all := vltest.read_all(v_fn, 1);
    assert v_all -> 'rows' = v_one -> 'rows', v_fn || '：每頁 1 筆接著讀，內容和順序跟一次讀完一樣';
    assert (v_all ->> 'pages')::int = v_total, v_fn || '：每頁 1 筆讀 ' || v_total || ' 頁，實際 ' || (v_all ->> 'pages');
    assert v_all -> 'totals' = (select pg_catalog.jsonb_agg(v_total) from pg_catalog.generate_series(1, v_total)),
      v_fn || '：每一頁的 total 都是全部筆數';
    v_by2 := vltest.read_all(v_fn, 2);
    assert v_by2 -> 'rows' = v_one -> 'rows' and (v_by2 ->> 'pages')::int = (v_total + 1) / 2,
      v_fn || '：每頁 2 筆接著讀，內容一樣';
    v_exact := vltest.read_all(v_fn, v_total);
    assert v_exact -> 'rows' = v_one -> 'rows' and (v_exact ->> 'pages')::int = 1, v_fn || '：每頁筆數剛好＝全部，一頁讀完';
    -- 先讀全部少 1 筆，再從 next 接著讀 → 只剩最後 1 筆、next 是 null
    v_tail := vltest.page(v_fn, vltest.page(v_fn, null, v_total - 1) ->> 'next', 500);
    assert pg_catalog.jsonb_array_length(v_tail -> 'rows') = 1 and v_tail -> 'next' = 'null'::jsonb
           and v_tail -> 'rows' -> 0 = v_one -> 'rows' -> (v_total - 1), v_fn || '：接著讀只剩最後 1 筆';
    -- 從最後面之後讀（排序鍵都是數字開頭，'9' 比所有鍵大）
    v_tail := vltest.page(v_fn, '9', 500);
    assert v_tail -> 'rows' = '[]'::jsonb and v_tail -> 'next' = 'null'::jsonb and (v_tail ->> 'total')::int = v_total,
      v_fn || '：最後面之後是空的一頁，total 不變';
  end loop;
  -- 西屯區（66000060）之後只剩乙：p_after 不一定要是之前回傳的 next，排序鍵比它大的都算
  assert (vltest.page('admin_export_venues', '66000060', 500) -> 'rows' -> 0 ->> 'short_id') = vltest.sid('b')
         and pg_catalog.jsonb_array_length(vltest.page('admin_export_venues', '66000060', 500) -> 'rows') = 1,
    '從西屯區開始讀只剩乙';
  -- 只讀
  assert vltest.n_sources() = v_sources, '匯出不建資料來源';
  assert vltest.n_audit() = v_audit, '匯出不寫稽核紀錄';
end
$$;
reset role;

rollback;
\o
