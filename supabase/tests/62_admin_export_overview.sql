-- =====================================================================
-- 測試 62：CSV 匯出「總表（比對用）」「縣市摘要」（20261212000001）
--   admin_export_overview／admin_export_county_summary
--     - 結構：兩支都是 SECURITY DEFINER、固定 search_path；anon 不能執行、authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403（訊息提到兩步驟驗證）
--     - 參數錯誤 → PT400（與另外三支匯出共用 private.admin_export_check）
--     - 總表：只有約定的欄位；營業時段只列現行與還沒開始的（已結束、已刪除的不列），順序＝開始時間 → 類型 → id，
--       沒有時間的最後；跨午夜的時段 closes_next_day＝true；攤數取最新一份清單（同一天取攤數多的）、沒有清單是 null；
--       攤位費方案數只數現行與還沒開始的（已結束、已刪除不算）；招商只數實際狀態是招商中的（過了截止、已刪除、
--       已結束不算；長期招商算）；估計位置還沒確認＝location_estimated；來源含發布單位；確認時間是台灣日期
--     - 排序：縣市照 sort_order（臺北市在臺中市前面）→ 行政區代碼 → 名稱（字元碼）→ 代碼，和建立順序無關
--     - 排除：已刪除、已合併、示意場地（測試資料庫有示意資料，先確認有，排除才有意義）
--     - 縣市摘要：22 個縣市都列（0 個場地也列、全部都是 0），照 sort_order；狀態欄加起來＝合計；類型 9 種都有；
--       夜市（類型或現行時段）、有營業時段（含還沒開始的）、有攤位清單、有攤位費、招商中、未查證、有場地的鄉鎮數、
--       鄉鎮總數；已刪除、已合併、示意場地與只有已結束時段／方案的不算
--     - 分頁：每頁 1、2 筆接著讀到底，和一次讀完一樣；最後面之後是空的一頁；total 每一頁都是全部筆數
--     - 只讀：呼叫後資料來源、稽核紀錄的數量不變；內部備註、刪除原因不會出現在匯出內容
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '總表測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.ovw_' || p_key)::uuid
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
  perform pg_catalog.set_config('vltest.ovw_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.mk_session(p_venue uuid, p_type public.session_type, p_rule jsonb,
                                  p_open time default null, p_close time default null,
                                  p_range daterange default '(,)')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, valid_during)
  values (p_venue, p_type, p_rule, p_open, p_close, coalesce(p_close <= p_open, false), p_range)
  returning id into v;
  return v;
end
$$;
create function vltest.mk_plan(p_venue uuid, p_label text, p_range daterange)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, valid_during, source_id)
  values (p_venue, p_label, 'any', p_range, vltest.src())
  returning id into v;
  return v;
end
$$;
create function vltest.mk_list(p_venue uuid, p_url text, p_as_of date, p_total int)
returns void language sql security definer set search_path = '' as $$
  insert into public.venue_stall_lists (venue_id, source_id, dataset_url, kind, is_complete, as_of, total_stalls)
  values (p_venue, vltest.src(), p_url, 'items', true, p_as_of, p_total)
$$;
create function vltest.mk_recruit(p_venue uuid, p_status public.recruitment_status, p_window daterange default null,
                                  p_deadline timestamptz default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.recruitments (venue_id, status, apply_window, deadline_at, source_id)
  values (p_venue, p_status, p_window, p_deadline, vltest.src())
  returning id into v;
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
create function vltest.n_demo() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.venues where is_demo and deleted_at is null
$$;
create function vltest.n_counties() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.counties
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料（臺中東區 E＝(120.6970349, 24.1373351)、西屯區 W＝(120.6267, 24.18305)、臺北中山區 T＝(121.52433, 25.06444)）
--   會匯出：戊（臺北中山區、已發佈）、丁（東區、草稿、估計位置）、丙（東區、暫停營業、夜市）、
--           甲（東區、已發佈、欄位都有）、乙（西屯區、草稿、未查證）、辛（西屯區、已歇業）
--   不會：己（已刪除）、庚（已合併到甲）、示意場地
--   東區三個的名稱字元碼順序：丁 U+4E01 < 丙 U+4E19 < 甲 U+7532（建立順序故意是甲、丙、丁）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title, publisher, url, note)
values ('field_visit', '總表測試來源', '總表測試發布單位', 'https://example.gov.tw/overview', '內部備註：不能匯出');
do $$
declare
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
  v_e uuid;
  v_x uuid;
  v_f uuid;
  v_m uuid;
  v_today date := public.taipei_today();
  v_del uuid;
begin
  v_a := vltest.mk_venue('a', '總表測試甲市場', 'published', 'SRID=4326;POINT(120.6970349 24.1373351)');
  v_c := vltest.mk_venue('c', '總表測試丙夜市', 'temporarily_closed', 'SRID=4326;POINT(120.69603 24.13633)',
                         'licensed_night_market', 'night_market');
  v_d := vltest.mk_venue('d', '總表測試丁估計', 'draft', 'SRID=4326;POINT(120.69653 24.13683)');
  v_b := vltest.mk_venue('b', '總表測試乙廟口', 'draft', 'SRID=4326;POINT(120.6267 24.18305)', 'unknown', 'other');
  v_x := vltest.mk_venue('x', '總表測試辛歇業', 'permanently_closed', 'SRID=4326;POINT(120.6268 24.18315)');
  v_e := vltest.mk_venue('e', '總表測試戊臺北', 'published', 'SRID=4326;POINT(121.52433 25.06444)',
                         'vendor_zone', 'fair_ground');
  v_f := vltest.mk_venue('f', '總表測試己已刪除', 'published', 'SRID=4326;POINT(120.69703 24.13733)');
  v_m := vltest.mk_venue('m', '總表測試庚已合併', 'published', 'SRID=4326;POINT(120.69703 24.13733)',
                         'licensed_night_market', 'night_market');

  update public.venues
     set aliases = array['甲市', '甲場'], address = '臺中市東區總表路1號',
         verification_level = 'official_confirmed', verified_at = '2026-11-30 16:30:00+00', source_id = vltest.src()
   where id = v_a;
  update public.venues set needs_review = true, location_method = 'geocode' where id = v_d;

  -- 甲的時段（建立順序故意和匯出順序不同）
  perform vltest.mk_session(v_a, 'night_market', '{"kind":"weekly","byday":[5,6]}', '17:00', '01:00');
  perform vltest.mk_session(v_a, 'other', '{"kind":"irregular","note":"看主辦公告"}');
  perform vltest.mk_session(v_a, 'weekend_fair', '{"kind":"weekly","byday":[6,7]}', '06:00', '10:00');
  perform vltest.mk_session(v_a, 'morning_market', '{"kind":"daily","except_byday":[1]}', '06:00', '12:00');
  perform vltest.mk_session(v_a, 'daytime_market', '{"kind":"daily"}', '08:00', '14:00',
                            pg_catalog.daterange(v_today + 10, null));                       -- 還沒開始：要列
  perform vltest.mk_session(v_a, 'evening_market', '{"kind":"weekly","byday":[3]}', '15:00', '18:00',
                            pg_catalog.daterange(v_today - 30, v_today));                    -- 昨天結束：不列
  v_del := vltest.mk_session(v_a, 'temple_fair', '{"kind":"irregular","note":"已刪除"}');
  update public.venue_sessions set deleted_at = now(), deleted_reason = '內部刪除原因：不能匯出' where id = v_del;
  -- 乙：只有還沒開始的時段（縣市摘要「有營業時段」要算）
  perform vltest.mk_session(v_b, 'temple_fair', '{"kind":"lunar_monthly","days":[1,15]}', '09:00', '12:00',
                            pg_catalog.daterange(v_today + 1, v_today + 60));
  -- 辛：只有已結束的夜市時段（不算有營業時段、不算夜市）
  perform vltest.mk_session(v_x, 'night_market', '{"kind":"weekly","byday":[6]}', '18:00', '23:00',
                            pg_catalog.daterange(v_today - 90, v_today - 10));
  -- 已刪除、已合併場地的時段（不能讓它們的場地出現）
  perform vltest.mk_session(v_f, 'morning_market', '{"kind":"daily"}', '06:00', '12:00');
  perform vltest.mk_session(v_m, 'night_market', '{"kind":"daily"}', '18:00', '23:00');

  -- 攤位清單：甲有三份；最新的那天有兩份（取攤數多的 90）
  perform vltest.mk_list(v_a, 'https://example.gov.tw/list-2025', date '2025-01-01', 100);
  perform vltest.mk_list(v_a, 'https://example.gov.tw/list-2026a', date '2026-06-01', 80);
  perform vltest.mk_list(v_a, 'https://example.gov.tw/list-2026b', date '2026-06-01', 90);
  perform vltest.mk_list(v_f, 'https://example.gov.tw/list-deleted', date '2026-06-01', 50);

  -- 攤位費：甲現行＋還沒開始＝2（已結束、已刪除不算）；辛只有已結束的
  perform vltest.mk_plan(v_a, '現行方案', pg_catalog.daterange(v_today - 100, null));
  perform vltest.mk_plan(v_a, '下個月的新方案', pg_catalog.daterange(v_today + 30, null));
  perform vltest.mk_plan(v_a, '舊方案', pg_catalog.daterange(v_today - 400, v_today - 100));
  v_del := vltest.mk_plan(v_a, '已刪除方案', pg_catalog.daterange(v_today - 10, null));
  update public.stall_fee_plans set deleted_at = now(), deleted_reason = '內部刪除原因：不能匯出' where id = v_del;
  perform vltest.mk_plan(v_x, '辛的舊方案', pg_catalog.daterange(v_today - 400, v_today - 100));

  -- 招商：甲 招商中（期間內）＋長期招商＝2；已結束、已刪除不算。丙只有「招商中但截止時刻已過」＝實際已截止
  perform vltest.mk_recruit(v_a, 'open', pg_catalog.daterange(v_today - 5, v_today + 5));
  perform vltest.mk_recruit(v_a, 'always_open');
  perform vltest.mk_recruit(v_a, 'closed');
  v_del := vltest.mk_recruit(v_a, 'open', pg_catalog.daterange(v_today - 5, v_today + 5));
  update public.recruitments set deleted_at = now(), deleted_reason = '內部刪除原因：不能匯出' where id = v_del;
  perform vltest.mk_recruit(v_c, 'open', null, now() - interval '1 hour');
end
$$;
-- 特殊狀態（超級使用者直接改；trigger 照常檢查）
update public.venues set deleted_at = now(), deleted_reason = '內部刪除原因：不能匯出' where id = vltest.v('f');
update public.venues set status = 'merged', merged_into_id = vltest.v('a') where id = vltest.v('m');

do $$
begin
  assert vltest.n_demo() > 0, '測試資料庫有示意場地（「排除示意資料」才測得到東西）';
  assert vltest.n_counties() = 22, '縣市表有 22 個縣市';
  assert (select v.district_code from public.venues v where v.id = vltest.v('a')) = '66000020', '甲在東區';
  assert (select v.district_code from public.venues v where v.id = vltest.v('c')) = '66000020', '丙在東區';
  assert (select v.district_code from public.venues v where v.id = vltest.v('d')) = '66000020', '丁在東區';
  assert (select v.district_code from public.venues v where v.id = vltest.v('b')) = '66000060', '乙在西屯區';
  assert (select v.district_code from public.venues v where v.id = vltest.v('x')) = '66000060', '辛在西屯區';
  assert (select v.district_code from public.venues v where v.id = vltest.v('e')) = '63000040', '戊在臺北市中山區';
  assert (select c.sort_order from public.counties c where c.code = '63000')
         < (select c.sort_order from public.counties c where c.code = '66000'), '縣市順序：臺北市在臺中市前面';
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
    'public.admin_export_overview(text,integer)'::regprocedure,
    'public.admin_export_county_summary(text,integer)'::regprocedure
  ] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert (select p.provolatile = 's' from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 stable（只讀）';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text || '（函式內再檢查管理員）';
  end loop;
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error('select public.admin_export_overview()', '42501', 'anon 匯出總表');
  perform vltest.expect_error('select public.admin_export_county_summary()', '42501', 'anon 匯出縣市摘要');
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
    foreach v_fn in array array['admin_export_overview', 'admin_export_county_summary'] loop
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
  foreach v_fn in array array['admin_export_overview', 'admin_export_county_summary'] loop
    perform vltest.expect_error(pg_catalog.format('select public.%I(null, null)', v_fn), 'PT400', v_fn || ' 每頁 null 筆');
    perform vltest.expect_error(pg_catalog.format('select public.%I(null, 0)', v_fn), 'PT400', v_fn || ' 每頁 0 筆');
    perform vltest.expect_error(pg_catalog.format('select public.%I(null, 501)', v_fn), 'PT400', v_fn || ' 每頁 501 筆');
    perform vltest.expect_error(pg_catalog.format('select public.%I(%L, 10)', v_fn, ''), 'PT400', v_fn || ' p_after 空字串');
    perform vltest.expect_error(pg_catalog.format('select public.%I(%L, 10)', v_fn, pg_catalog.repeat('a', 201)),
      'PT400', v_fn || ' p_after 201 字');
    -- 剛好 200 字可以（排序鍵都是數字開頭，'a…' 排在全部後面 → 空的一頁）
    assert vltest.page(v_fn, pg_catalog.repeat('a', 200), 10) -> 'rows' = '[]'::jsonb, v_fn || ' p_after 200 字可以';
  end loop;
  assert (select (public.admin_export_overview()) ? 'rows'), '總表不給參數也能呼叫（每頁預設 500 筆）';
  assert (select (public.admin_export_county_summary()) ? 'rows'), '縣市摘要不給參數也能呼叫';
end
$$;

-- 總表
do $$
declare
  v_page jsonb := public.admin_export_overview();
  v_rows jsonb := v_page -> 'rows';
  v_a jsonb;
  v_b jsonb;
  v_c jsonb;
  v_d jsonb;
  v_x jsonb;
  v_today date := public.taipei_today();
  v_sess jsonb;
begin
  assert vltest.keys_of(v_page) = array['next', 'rows', 'total'], '回傳 rows、next、total';
  assert (v_page ->> 'total')::int = 6, '總表共 6 筆（不含已刪除、已合併、示意），實際 ' || (v_page ->> 'total');
  assert v_page -> 'next' = 'null'::jsonb and pg_catalog.jsonb_array_length(v_rows) = 6, '一頁讀完';

  -- 排序：臺北市（戊）→ 臺中東區（丁、丙、甲：照名稱，不是建立順序）→ 臺中西屯區（乙、辛）
  assert (select pg_catalog.array_agg(r ->> 'short_id' order by o)
            from pg_catalog.jsonb_array_elements(v_rows) with ordinality as t(r, o))
         = array[vltest.sid('e'), vltest.sid('d'), vltest.sid('c'), vltest.sid('a'), vltest.sid('b'), vltest.sid('x')],
    '順序：縣市 → 行政區 → 名稱，實際 '
    || (select pg_catalog.string_agg(r ->> 'name', '、' order by o)
          from pg_catalog.jsonb_array_elements(v_rows) with ordinality as t(r, o));

  v_d := v_rows -> 1;
  v_c := v_rows -> 2;
  v_a := v_rows -> 3;
  v_b := v_rows -> 4;
  v_x := v_rows -> 5;
  assert vltest.keys_of(v_a) = array['address', 'aliases', 'county_name', 'district_name', 'fee_plans', 'lat',
                                     'legal_basis', 'lng', 'location_estimated', 'name', 'open_recruitments',
                                     'sessions', 'short_id', 'source_publisher', 'source_title', 'source_url',
                                     'stall_total', 'status', 'venue_kind', 'verification_level', 'verified_on'],
    '總表只有約定的欄位（沒有 id、created_by、deleted_reason、內部備註）：' || vltest.keys_of(v_a)::text;

  -- 甲：欄位都有
  assert v_a ->> 'name' = '總表測試甲市場' and v_a -> 'aliases' = '["甲市", "甲場"]'::jsonb, '甲：名稱、別名';
  assert v_a ->> 'venue_kind' = 'public_market' and v_a ->> 'legal_basis' = 'public_market', '甲：類型、合法性';
  assert v_a ->> 'county_name' = '臺中市' and v_a ->> 'district_name' = '東區', '甲：縣市、行政區';
  assert v_a ->> 'address' = '臺中市東區總表路1號' and v_a ->> 'status' = 'published', '甲：地址、狀態';
  assert v_a -> 'location_estimated' = 'false'::jsonb, '甲：位置不是估計的';
  assert (v_a -> 'lng')::numeric = 120.697035 and (v_a -> 'lat')::numeric = 24.137335,
    '甲：座標四捨五入到小數 6 位，實際 ' || (v_a ->> 'lng') || ',' || (v_a ->> 'lat');
  assert v_a ->> 'verification_level' = 'official_confirmed' and v_a ->> 'verified_on' = '2026-12-01',
    '甲：可信度、確認日（UTC 11/30 16:30＝台灣 12/1），實際 ' || (v_a ->> 'verified_on');
  assert v_a ->> 'source_title' = '總表測試來源' and v_a ->> 'source_publisher' = '總表測試發布單位'
         and v_a ->> 'source_url' = 'https://example.gov.tw/overview', '甲：來源名稱、發布單位、網址';
  assert (v_a -> 'stall_total')::int = 90, '甲：攤數取最新一份清單（同一天取攤數多的），實際 ' || (v_a ->> 'stall_total');
  assert (v_a -> 'fee_plans')::int = 2, '甲：攤位費方案數＝現行＋還沒開始（已結束、已刪除不算），實際 ' || (v_a ->> 'fee_plans');
  assert (v_a -> 'open_recruitments')::int = 2,
    '甲：招商中＝期間內＋長期招商（已結束、已刪除不算），實際 ' || (v_a ->> 'open_recruitments');

  -- 甲的時段：06:00 早市 → 06:00 假日市集（同時間照類型）→ 08:00 日間市場（還沒開始）→ 17:00 夜市 → 沒有時間的其他
  v_sess := v_a -> 'sessions';
  assert (select pg_catalog.array_agg(s ->> 'session_type' order by o)
            from pg_catalog.jsonb_array_elements(v_sess) with ordinality as t(s, o))
         = array['morning_market', 'weekend_fair', 'daytime_market', 'night_market', 'other'],
    '甲：時段只列現行與還沒開始的，照開始時間、類型排，實際 '
    || (select pg_catalog.string_agg(s ->> 'session_type', '、' order by o)
          from pg_catalog.jsonb_array_elements(v_sess) with ordinality as t(s, o));
  assert vltest.keys_of(v_sess -> 0) = array['closes_at', 'closes_next_day', 'opens_at', 'recurrence', 'session_type',
                                             'valid_from', 'valid_until'],
    '時段只有約定的欄位：' || vltest.keys_of(v_sess -> 0)::text;
  assert v_sess -> 0 -> 'recurrence' = '{"kind":"daily","except_byday":[1]}'::jsonb
         and v_sess -> 0 ->> 'opens_at' = '06:00' and v_sess -> 0 ->> 'closes_at' = '12:00'
         and v_sess -> 0 -> 'closes_next_day' = 'false'::jsonb
         and v_sess -> 0 -> 'valid_from' = 'null'::jsonb and v_sess -> 0 -> 'valid_until' = 'null'::jsonb,
    '早市：營業日、時間、沒有限定期間';
  assert v_sess -> 2 ->> 'valid_from' = pg_catalog.to_char(v_today + 10, 'YYYY-MM-DD')
         and v_sess -> 2 -> 'valid_until' = 'null'::jsonb, '還沒開始的日間市場：起日';
  assert v_sess -> 3 ->> 'opens_at' = '17:00' and v_sess -> 3 ->> 'closes_at' = '01:00'
         and v_sess -> 3 -> 'closes_next_day' = 'true'::jsonb, '夜市：跨午夜 closes_next_day＝true';
  assert v_sess -> 4 -> 'opens_at' = 'null'::jsonb and v_sess -> 4 -> 'closes_at' = 'null'::jsonb
         and v_sess -> 4 -> 'recurrence' = '{"kind":"irregular","note":"看主辦公告"}'::jsonb, '其他：沒有時間、不定期';

  -- 乙：草稿、未查證、只有一個還沒開始的時段、其他都沒有
  assert v_b ->> 'status' = 'draft' and v_b ->> 'legal_basis' = 'unknown' and v_b ->> 'venue_kind' = 'other', '乙：草稿、未查證、其他';
  assert v_b -> 'aliases' = '[]'::jsonb and v_b -> 'address' = 'null'::jsonb, '乙：沒有別名是空陣列、沒有地址是 null';
  assert v_b -> 'verified_on' = 'null'::jsonb and v_b -> 'source_title' = 'null'::jsonb
         and v_b -> 'source_publisher' = 'null'::jsonb and v_b -> 'source_url' = 'null'::jsonb, '乙：沒有確認、沒有來源';
  assert pg_catalog.jsonb_array_length(v_b -> 'sessions') = 1
         and v_b -> 'sessions' -> 0 -> 'recurrence' = '{"kind":"lunar_monthly","days":[1,15]}'::jsonb
         and v_b -> 'sessions' -> 0 ->> 'valid_from' = pg_catalog.to_char(v_today + 1, 'YYYY-MM-DD')
         and v_b -> 'sessions' -> 0 ->> 'valid_until' = pg_catalog.to_char(v_today + 60, 'YYYY-MM-DD'),
    '乙：還沒開始的廟會（起日含、迄日不含）';
  assert v_b -> 'stall_total' = 'null'::jsonb and (v_b -> 'fee_plans')::int = 0 and (v_b -> 'open_recruitments')::int = 0,
    '乙：沒有攤位清單是 null、方案 0、招商 0';
  -- 丙：暫停營業也列；招商截止時刻已過＝不算招商中
  assert v_c ->> 'status' = 'temporarily_closed' and v_c ->> 'legal_basis' = 'licensed_night_market', '丙：暫停營業、合法夜市';
  assert (v_c -> 'open_recruitments')::int = 0, '丙：招商中但截止時刻已過，不算';
  assert v_c -> 'sessions' = '[]'::jsonb, '丙：沒有時段是空陣列';
  -- 丁：估計位置還沒確認
  assert v_d ->> 'status' = 'draft' and v_d -> 'location_estimated' = 'true'::jsonb, '丁：估計位置還沒確認';
  -- 辛：已歇業也列；只有已結束的時段與方案
  assert v_x ->> 'status' = 'permanently_closed' and v_x -> 'sessions' = '[]'::jsonb and (v_x -> 'fee_plans')::int = 0,
    '辛：已歇業；已結束的時段、方案不列也不算';
  assert v_rows -> 0 ->> 'county_name' = '臺北市' and v_rows -> 0 ->> 'district_name' = '中山區', '戊：臺北市中山區';

  assert pg_catalog.strpos(v_page::text, '不能匯出') = 0, '總表不含內部備註、刪除原因';
  assert pg_catalog.strpos(v_page::text, '總表測試己已刪除') = 0, '已刪除的場地不匯出';
  assert pg_catalog.strpos(v_page::text, '總表測試庚已合併') = 0, '已合併的場地不匯出';
  assert pg_catalog.strpos(v_page::text, '【示意】') = 0, '示意場地不匯出';
  assert pg_catalog.strpos(v_page::text, 'evening_market') = 0, '已結束的時段不列';
  assert pg_catalog.strpos(v_page::text, '已刪除') = 0, '已刪除的時段不列';
end
$$;

-- 縣市摘要
do $$
declare
  v_page jsonb := public.admin_export_county_summary();
  v_rows jsonb := v_page -> 'rows';
  v_tc jsonb;
  v_tp jsonb;
  v_lj jsonb;
  r jsonb;
begin
  assert vltest.keys_of(v_page) = array['next', 'rows', 'total'], '回傳 rows、next、total';
  assert (v_page ->> 'total')::int = 22 and pg_catalog.jsonb_array_length(v_rows) = 22 and v_page -> 'next' = 'null'::jsonb,
    '22 個縣市都列、一頁讀完';
  -- 照縣市 sort_order
  assert (select pg_catalog.array_agg(x ->> 'county_code' order by o)
            from pg_catalog.jsonb_array_elements(v_rows) with ordinality as t(x, o))
         = (select pg_catalog.array_agg(c.code order by c.sort_order) from public.counties c),
    '縣市照 sort_order 排';
  assert v_rows -> 0 ->> 'county_name' = '臺北市', '第一列是臺北市';

  select x into v_tc from pg_catalog.jsonb_array_elements(v_rows) as x where x ->> 'county_code' = '66000';
  select x into v_tp from pg_catalog.jsonb_array_elements(v_rows) as x where x ->> 'county_code' = '63000';
  select x into v_lj from pg_catalog.jsonb_array_elements(v_rows) as x where x ->> 'county_code' = '09007';
  assert vltest.keys_of(v_tc) = array['county_code', 'county_name', 'district_count', 'districts_with_venues', 'draft',
                                      'kinds', 'legal_unknown', 'location_estimated', 'night_market_any',
                                      'permanently_closed', 'published', 'recruiting', 'temporarily_closed', 'total',
                                      'with_fees', 'with_sessions', 'with_stall_list'],
    '縣市摘要只有約定的欄位：' || vltest.keys_of(v_tc)::text;
  assert vltest.keys_of(v_tc -> 'kinds') = (select pg_catalog.array_agg(k::text order by k::text)
                                              from pg_catalog.unnest(pg_catalog.enum_range(null::public.venue_kind)) as k),
    '類型：每一種都有一格';

  -- 臺中：甲（已發佈）、乙（草稿）、丙（暫停營業）、丁（草稿、估計位置）、辛（已歇業）；己、庚、示意不算
  assert v_tc ->> 'county_name' = '臺中市', '臺中市';
  assert (v_tc ->> 'total')::int = 5, '臺中合計 5（不含已刪除、已合併、示意），實際 ' || (v_tc ->> 'total');
  assert (v_tc ->> 'published')::int = 1 and (v_tc ->> 'draft')::int = 2 and (v_tc ->> 'temporarily_closed')::int = 1
         and (v_tc ->> 'permanently_closed')::int = 1, '臺中狀態：已發佈 1、草稿 2、暫停 1、歇業 1：' || v_tc::text;
  assert (v_tc ->> 'location_estimated')::int = 1, '臺中估計位置 1（丁）';
  assert v_tc -> 'kinds' = '{"public_market": 3, "private_market": 0, "night_market": 1, "shopping_district": 0,
                             "fair_ground": 0, "temple": 0, "tourist_spot": 0, "event_ground": 0, "other": 1}'::jsonb,
    '臺中類型：公有市場 3、夜市 1、其他 1：' || (v_tc -> 'kinds')::text;
  assert (v_tc ->> 'night_market_any')::int = 2,
    '臺中夜市（類型或現行時段）＝丙（類型）＋甲（夜市時段）；辛的夜市時段已結束不算，實際 ' || (v_tc ->> 'night_market_any');
  assert (v_tc ->> 'with_sessions')::int = 2, '臺中有營業時段＝甲＋乙（還沒開始的也算）；辛只有已結束的不算';
  assert (v_tc ->> 'with_stall_list')::int = 1, '臺中有攤位清單＝甲（已刪除場地的清單不算）';
  assert (v_tc ->> 'with_fees')::int = 1, '臺中有攤位費＝甲（辛只有已結束的方案）';
  assert (v_tc ->> 'recruiting')::int = 1, '臺中招商中＝甲（丙的已過截止）';
  assert (v_tc ->> 'legal_unknown')::int = 1, '臺中未查證＝乙';
  assert (v_tc ->> 'districts_with_venues')::int = 2 and (v_tc ->> 'district_count')::int = 29,
    '臺中有場地的鄉鎮 2（東區、西屯區）／全部 29';

  -- 臺北：只有戊
  assert (v_tp ->> 'total')::int = 1 and (v_tp ->> 'published')::int = 1 and (v_tp -> 'kinds' ->> 'fair_ground')::int = 1
         and (v_tp ->> 'districts_with_venues')::int = 1 and (v_tp ->> 'district_count')::int = 12, '臺北：戊一個';
  -- 0 個場地的縣市也列，全部是 0
  assert v_lj ->> 'county_name' = '連江縣' and (v_lj ->> 'district_count')::int = 4, '連江縣也列，鄉鎮 4';
  assert (v_lj ->> 'total')::int = 0 and (v_lj ->> 'published')::int = 0 and (v_lj ->> 'with_sessions')::int = 0
         and (v_lj ->> 'districts_with_venues')::int = 0 and (v_lj ->> 'night_market_any')::int = 0,
    '0 個場地的縣市：全部是 0';
  assert not exists (select 1 from pg_catalog.jsonb_each_text(v_lj -> 'kinds') as k where k.value::int <> 0), '連江縣類型全 0';

  -- 每一列：狀態加起來＝合計；類型加起來＝合計
  for r in select x from pg_catalog.jsonb_array_elements(v_rows) as x loop
    assert (r ->> 'published')::int + (r ->> 'draft')::int + (r ->> 'temporarily_closed')::int
           + (r ->> 'permanently_closed')::int = (r ->> 'total')::int, (r ->> 'county_name') || '：狀態加起來＝合計';
    assert (select pg_catalog.sum(k.value::int) from pg_catalog.jsonb_each_text(r -> 'kinds') as k) = (r ->> 'total')::int,
      (r ->> 'county_name') || '：類型加起來＝合計';
  end loop;
  assert (select pg_catalog.sum((x ->> 'total')::int) from pg_catalog.jsonb_array_elements(v_rows) as x) = 6,
    '全部縣市合計＝總表筆數 6';
end
$$;

-- 分頁：每頁 1、2 筆接著讀到底，和一次讀完一樣；最後面之後是空的一頁
do $$
declare
  v_fn text;
  v_one jsonb;
  v_total int;
  v_all jsonb;
  v_by2 jsonb;
  v_tail jsonb;
  v_sources bigint := vltest.n_sources();
  v_audit bigint := vltest.n_audit();
begin
  foreach v_fn in array array['admin_export_overview', 'admin_export_county_summary'] loop
    v_one := vltest.page(v_fn, null, 500);
    v_total := (v_one ->> 'total')::int;
    assert v_total >= 6 and pg_catalog.jsonb_array_length(v_one -> 'rows') = v_total, v_fn || '：一次讀完';
    v_all := vltest.read_all(v_fn, 1);
    assert v_all -> 'rows' = v_one -> 'rows', v_fn || '：每頁 1 筆接著讀，內容和順序跟一次讀完一樣';
    assert (v_all ->> 'pages')::int = v_total, v_fn || '：每頁 1 筆讀 ' || v_total || ' 頁，實際 ' || (v_all ->> 'pages');
    assert v_all -> 'totals' = (select pg_catalog.jsonb_agg(v_total) from pg_catalog.generate_series(1, v_total)),
      v_fn || '：每一頁的 total 都是全部筆數';
    v_by2 := vltest.read_all(v_fn, 2);
    assert v_by2 -> 'rows' = v_one -> 'rows' and (v_by2 ->> 'pages')::int = (v_total + 1) / 2,
      v_fn || '：每頁 2 筆接著讀，內容一樣';
    -- 先讀全部少 1 筆，再從 next 接著讀 → 只剩最後 1 筆、next 是 null
    v_tail := vltest.page(v_fn, vltest.page(v_fn, null, v_total - 1) ->> 'next', 500);
    assert pg_catalog.jsonb_array_length(v_tail -> 'rows') = 1 and v_tail -> 'next' = 'null'::jsonb
           and v_tail -> 'rows' -> 0 = v_one -> 'rows' -> (v_total - 1), v_fn || '：接著讀只剩最後 1 筆';
    -- 從最後面之後讀（'~' 比數字開頭的排序鍵都大）
    v_tail := vltest.page(v_fn, '~', 500);
    assert v_tail -> 'rows' = '[]'::jsonb and v_tail -> 'next' = 'null'::jsonb and (v_tail ->> 'total')::int = v_total,
      v_fn || '：最後面之後是空的一頁，total 不變';
  end loop;
  -- 只讀
  assert vltest.n_sources() = v_sources, '匯出不建資料來源';
  assert vltest.n_audit() = v_audit, '匯出不寫稽核紀錄';
end
$$;
reset role;

rollback;
\o
