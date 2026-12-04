-- =====================================================================
-- 測試 75：App 內管理模式「改行政區」（20261204000011）
--   admin_venue_district_options：場地目前的區、位置 2 公里內可以指定的區、依位置自動判定會是哪一區（唯讀）
--   admin_set_venue_district：人工指定（manual、清掉位置要確認）／傳 null 改回依位置自動判定
--     - 結構：兩支都是 SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）；
--       private 的輔助函式 anon、authenticated 都不能執行
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 讀：缺 id → PT400；不存在、已刪除、已合併 → PT404；候選區的順序、距離、covers、縣市；auto（區界內、
--       區界外 500 公尺內、超過 500 公尺）；草稿也讀得到；讀完什麼都沒變
--     - 寫：參數錯誤 PT400（缺 id、版本號、代碼格式、找不到這個區）與檢查先後；PT404 在版本號之前；PT409 版本號；
--       選的區和目前一樣（自動判定／系統歸到最近的區還沒確認／人工指定，訊息各不同）→ PT400；
--       不是人工指定卻要改回自動 → PT400；離場地超過 2 公里（含別的縣市的同名「東區」）→ PT400；
--       改回自動但位置在區界外超過 500 公尺 → PT400；那一區已有同名場地（人工指定、改回自動都會）→ PT409，什麼都沒寫入
--     - 成功：district_code／district_source／needs_review 照規則寫入；位置、來源、可信度、確認時間、狀態不動、
--       不建來源；稽核只記改到的欄位與版本號；連按兩次 PT409；改回自動的結果＝讀的時候 auto 說的那一區
--       （區界內 → auto；區界外 → nearest＋位置要確認）；「位置要確認」篩選跟著少一個；anon 讀到新的區
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
create function vltest.row_of(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = p_id
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '改行政區測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.dist_' || p_key)::uuid
$$;
-- 建一個場地（預設在東區內一點 E；類型公有市場；確認時間 200 天前、官方確認）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status default 'published',
                                p_point extensions.geography default 'SRID=4326;POINT(120.69703 24.13733)')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             source_id, verification_level, verified_at)
  values (p_name, p_point, 'pin', p_status, 'public_market', 'public_market', '臺中市改行政區路1號', '改行政區測試管理委員會',
          vltest.src(), 'official_confirmed', pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.dist_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.v(p_key)
$$;
-- 場地、來源、稽核的完整狀態（失敗或唯讀時要完全沒變）
create function vltest.ven_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
create function vltest.last_audit(p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = 'venues' and a.row_id = p_row
  order by a.id desc limit 1
$$;
create function vltest.audit_keys(p_row uuid) returns text[]
language sql stable as $$
  select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(vltest.last_audit(p_row) -> 'diff') as k
$$;
-- 候選區的代碼（依回傳順序）
create function vltest.cand_codes(p_res jsonb) returns text[]
language sql immutable as $$
  select coalesce(pg_catalog.array_agg(c ->> 'code' order by o), '{}')
  from pg_catalog.jsonb_array_elements(p_res -> 'candidates') with ordinality as t(c, o)
$$;
create function vltest.cand(p_res jsonb, p_code text) returns jsonb
language sql immutable as $$
  select c from pg_catalog.jsonb_array_elements(p_res -> 'candidates') as t(c) where c ->> 'code' = p_code
$$;
-- 呼叫的 SQL
create function vltest.sd_sql(p_id uuid, p_version int, p_code text)
returns text language sql immutable as $$
  select pg_catalog.format('select public.admin_set_venue_district(%L::uuid, %L::int, %L::text)', p_id, p_version, p_code)
$$;
create function vltest.opt_sql(p_id uuid)
returns text language sql immutable as $$
  select pg_catalog.format('select public.admin_venue_district_options(%L::uuid)', p_id)
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_dist_error(p_sql text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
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
    if vltest.ven_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入或改到場地', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料
--   E＝東區內一點 (120.69703, 24.13733)：2 公里內有東區（在區裡）、太平區（約 1014 公尺）、中區、北區、大里區、
--     南區、西區；西屯區超過 2 公里
--   W＝西屯區內一點 (120.6267, 24.18305)：2 公里內只有西屯區
--   P＝東區內、離中區約 263 公尺的一點 (120.688181, 24.137603)：在東區裡，但 500 公尺內還有中區
--     （「在區裡的優先」寫反的話，自動判定會變成中區）
--   梧棲區外海 200 公尺的一點（做法同 96）：最近的區是梧棲區（200 公尺），龍井區約 960 公尺；
--   同一處外海 700 公尺的一點：區界外超過 500 公尺（只有人工指定的場地能放在這裡）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '改行政區測試來源');
do $$
declare
  v_c extensions.geography;
  v_j extensions.geography;
begin
  select extensions.st_closestpoint(b.boundary, extensions.st_setsrid(extensions.st_makepoint(120.40, 24.28), 4326))::extensions.geography
    into v_c
    from private.admin_area_boundaries b where b.code = '66000140';

  perform vltest.mk_venue('main', '改行政區測試市場');
  perform vltest.mk_venue('pub', '改行政區公開市場');
  perform vltest.mk_venue('draft', '改行政區草稿', 'draft');
  perform vltest.mk_venue('closed', '改行政區已歇業', 'permanently_closed');
  perform vltest.mk_venue('deleted', '改行政區已刪除');
  perform vltest.mk_venue('merge_target', '改行政區合併目標');
  perform vltest.mk_venue('merged', '改行政區已合併');
  perform vltest.mk_venue('west', '改行政區西屯市場', 'published', 'SRID=4326;POINT(120.6267 24.18305)');
  perform vltest.mk_venue('dup_east', '改行政區同名市場');
  perform vltest.mk_venue('dup_taiping', '改行政區同名市場', 'published',
    (select d.centroid from public.districts d where d.code = '66000270'));
  perform vltest.mk_venue('same_manual', '改行政區人工指定東區');
  perform vltest.mk_venue('revert_dup', '改行政區回復同名');
  perform vltest.mk_venue('odd_manual', '改行政區人工指定西屯');
  perform vltest.mk_venue('coast', '改行政區海邊市場', 'published', extensions.st_project(v_c, 200, radians(270)));
  perform vltest.mk_venue('coast_ok', '改行政區海邊已確認', 'published', extensions.st_project(v_c, 200, radians(270)));
  perform vltest.mk_venue('border', '改行政區交界市場', 'published', 'SRID=4326;POINT(120.688181 24.137603)');
  -- 梧棲／龍井交界外海 200 公尺（做法同 30：從 (120.40, 24.27) 找梧棲區最近的岸再往外推）：離龍井區約 186 公尺、
  -- 梧棲區 200 公尺，兩區都在 500 公尺內 →「最近的區」要取近的那一個（取遠的話會變梧棲區）
  select extensions.st_closestpoint(b.boundary, extensions.st_setsrid(extensions.st_makepoint(120.40, 24.27), 4326))::extensions.geography
    into v_j
    from private.admin_area_boundaries b where b.code = '66000140';
  perform vltest.mk_venue('junction', '改行政區兩區交界海邊', 'published', extensions.st_project(v_j, 200, radians(270)));
  perform vltest.mk_venue('far', '改行政區外海市場', 'published', extensions.st_project(v_c, 200, radians(270)));
  perform pg_catalog.set_config('vltest.dist_far_point',
    extensions.st_asewkt(extensions.st_project(v_c, 700, radians(270))), true);
end
$$;
-- 特殊狀態（超級使用者直接改；trigger 照常檢查）
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');
-- 海邊、系統歸到最近的梧棲區，已經按過「位置沒錯」
update public.venues set needs_review = false where id = vltest.v('coast_ok');
-- 位置在東區、人工指定也是東區（改回自動判定，區不會變）
update public.venues set district_source = 'manual', district_code = '66000020' where id = vltest.v('same_manual');
-- 位置在東區、人工指定西屯區（超過 2 公里；Dashboard 直接寫才會這樣）
update public.venues set district_source = 'manual', district_code = '66000060' where id = vltest.v('odd_manual');
-- 位置在東區、人工指定太平區；東區另有同名場地 → 改回自動判定會撞同區同名
update public.venues set district_source = 'manual', district_code = '66000270' where id = vltest.v('revert_dup');
select vltest.mk_venue('revert_dup_east', '改行政區回復同名');
-- 人工指定梧棲區、位置在外海 700 公尺（人工指定的場地不受區界檢查；Dashboard 直接寫才會這樣）
update public.venues set district_source = 'manual', district_code = '66000140',
                         location = pg_catalog.current_setting('vltest.dist_far_point')::extensions.geography
 where id = vltest.v('far');

do $$
begin
  assert (select v.district_code = '66000020' and v.district_source = 'auto' and not v.needs_review
            from public.venues v where v.id = vltest.v('main')), '測試資料：E 在東區、自動判定';
  assert (select v.district_code = '66000140' and v.district_source = 'nearest' and v.needs_review
            from public.venues v where v.id = vltest.v('coast')), '測試資料：外海 200 公尺 → 梧棲區＋位置要確認';
  assert (select v.district_code = '66000270' from public.venues v where v.id = vltest.v('dup_taiping')), '測試資料：太平區的同名場地';
  assert (select v.district_code = '66000060' from public.venues v where v.id = vltest.v('west')), '測試資料：W 在西屯區';
  assert (select v.district_code = '66000020' and v.district_source = 'auto' from public.venues v where v.id = vltest.v('border')),
    '測試資料：P 在東區、自動判定（trigger 也是在區裡的優先）';
  assert (select v.district_code = '66000140' and v.district_source = 'manual'
            from public.venues v where v.id = vltest.v('far')), '測試資料：外海 700 公尺、人工指定梧棲區';
  assert not exists (select 1 from private.admin_area_boundaries b
                      where extensions.st_dwithin(b.boundary::extensions.geography,
                              (select v.location from public.venues v where v.id = vltest.v('far')), 500)),
    '測試資料：外海 700 公尺的點離所有區界都超過 500 公尺';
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
    'public.admin_venue_district_options(uuid)'::regprocedure,
    'public.admin_set_venue_district(uuid,integer,text)'::regprocedure
  ] loop
    assert (select p.prosecdef from pg_proc p where p.oid = v_fn), v_fn::text || ' 是 SECURITY DEFINER';
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫 ' || v_fn::text || '（函式內再檢查管理員）';
  end loop;
  assert (select p.provolatile = 's' from pg_proc p where p.oid = 'public.admin_venue_district_options(uuid)'::regprocedure),
    '讀的 RPC 是 stable（不寫入）';
  foreach v_fn in array array[
    'private.venue_district_radius_m()'::regprocedure,
    'private.venue_district_candidates(extensions.geography)'::regprocedure,
    'private.venue_auto_district(extensions.geography)'::regprocedure,
    'private.district_full_name(text)'::regprocedure
  ] loop
    assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可執行 ' || v_fn::text;
    assert not has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 不可執行 ' || v_fn::text;
    assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), v_fn::text || ' 固定 search_path';
  end loop;
  assert private.venue_district_radius_m() = 2000, '可以指定的範圍是 2 公里';
end
$$;

-- ---------------------------------------------------------------------
-- 權限：anon、一般帳號、審核員、沒完成兩步驟驗證的管理員
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(vltest.opt_sql(vltest.v('main')), '42501', 'anon 讀改行政區');
  perform vltest.expect_error(vltest.sd_sql(vltest.v('main'), 1, '66000270'), '42501', 'anon 改行政區');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_dist_error(vltest.opt_sql(vltest.v('main')), 'PT403', '需要管理員權限%', '一般帳號讀');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('main'), 1, '66000270'), 'PT403', '需要管理員權限%', '一般帳號改');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('same_manual'), 2, null), 'PT403', '需要管理員權限%', '一般帳號改回自動');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_dist_error(vltest.opt_sql(vltest.v('main')), 'PT403', '需要管理員權限%', '審核員讀');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('main'), 1, '66000270'), 'PT403', '需要管理員權限%', '審核員改');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_dist_error(vltest.opt_sql(vltest.v('main')), 'PT403', '%兩步驟驗證%', '沒完成兩步驟驗證的管理員讀');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('main'), 1, '66000270'), 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員改');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：讀
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

do $$
declare
  v_before jsonb := vltest.ven_state();
  r jsonb;
  c jsonb;
begin
  perform vltest.expect_dist_error(vltest.opt_sql(null), 'PT400', '缺少場地 id', '讀：缺 id');
  perform vltest.expect_dist_error(vltest.opt_sql('00000000-0000-4000-8000-0000000000cc'), 'PT404', '找不到這個場地%', '讀：不存在');
  perform vltest.expect_dist_error(vltest.opt_sql(vltest.v('deleted')), 'PT404', '找不到這個場地%', '讀：已刪除');
  perform vltest.expect_dist_error(vltest.opt_sql(vltest.v('merged')), 'PT404', '找不到這個場地%', '讀：已合併');

  -- E（東區、自動判定）
  r := public.admin_venue_district_options(vltest.v('main'));
  assert r ->> 'id' = vltest.v('main')::text and r ->> 'name' = '改行政區測試市場' and (r ->> 'version')::int = 1
     and r ->> 'short_id' = (vltest.row_of(vltest.v('main')) ->> 'short_id'), '讀：場地 id、名稱、代碼、版本號';
  assert (r ->> 'lng')::numeric = 120.69703 and (r ->> 'lat')::numeric = 24.13733, '讀：座標';
  assert r ->> 'district_code' = '66000020' and r ->> 'district_name' = '東區' and r ->> 'county_name' = '臺中市'
     and r ->> 'district_source' = 'auto' and r -> 'needs_review' = 'false'::jsonb, '讀：目前的區與判定方式';
  assert (r ->> 'radius_m')::int = 2000, '讀：範圍 2000 公尺';
  assert vltest.cand_codes(r) = array['66000020', '66000270', '66000010', '66000050', '66000280', '66000030', '66000040'],
    '讀：E 的候選區依「在區裡 → 距離」排（東區、太平、中區、北區、大里、南區、西區）：' || vltest.cand_codes(r)::text;
  c := r -> 'candidates' -> 0;
  assert c = '{"code":"66000020","name":"東區","county_code":"66000","county_name":"臺中市","covers":true,"distance_m":0}'::jsonb,
    '讀：第一個是位置所在的東區（距離 0）：' || c::text;
  c := vltest.cand(r, '66000270');
  assert c ->> 'name' = '太平區' and c -> 'covers' = 'false'::jsonb and (c ->> 'distance_m')::int between 1000 and 1030
     and pg_catalog.jsonb_typeof(c -> 'distance_m') = 'number' and (c ->> 'distance_m') !~ '\.',
    '讀：太平區約 1014 公尺（整數公尺）：' || c::text;
  assert vltest.cand(r, '66000060') is null, '讀：西屯區超過 2 公里，不列';
  assert (select pg_catalog.bool_and((x ->> 'distance_m')::int <= 2000 and (x ->> 'covers')::boolean = ((x ->> 'distance_m')::int = 0))
            from pg_catalog.jsonb_array_elements(r -> 'candidates') x), '讀：每個候選區都在 2 公里內；只有在區裡的距離是 0';
  assert r -> 'auto' = '{"code":"66000020","name":"東區","county_name":"臺中市","kind":"covers"}'::jsonb,
    '讀：依位置自動判定＝東區（在區裡）：' || (r -> 'auto')::text;

  -- P（東區裡、離中區約 263 公尺）：在區裡的東區排第一；自動判定是東區，不是 500 公尺內的中區
  r := public.admin_venue_district_options(vltest.v('border'));
  assert (vltest.cand_codes(r))[1:2] = array['66000020', '66000010'], '讀：P 先東區、再中區：' || vltest.cand_codes(r)::text;
  assert (vltest.cand(r, '66000010') ->> 'distance_m')::int between 250 and 280, '讀：P 離中區約 263 公尺';
  assert r -> 'auto' ->> 'code' = '66000020' and r -> 'auto' ->> 'kind' = 'covers', '讀：P 自動判定＝東區（在區裡的優先）';

  -- 梧棲／龍井交界外海：兩區都在 500 公尺內，自動判定＝距離最近的那一區（和 trigger 寫進去的一樣）
  r := public.admin_venue_district_options(vltest.v('junction'));
  assert r ->> 'district_source' = 'nearest'
     and (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(r -> 'candidates') x where (x ->> 'distance_m')::int <= 500) = 2,
    '讀：交界外海有兩個區在 500 公尺內：' || (r -> 'candidates')::text;
  assert r -> 'auto' ->> 'code' = r ->> 'district_code' and r -> 'auto' ->> 'kind' = 'nearest'
     and r -> 'auto' ->> 'code' = r -> 'candidates' -> 0 ->> 'code'
     and (r -> 'candidates' -> 0 ->> 'distance_m')::int < (r -> 'candidates' -> 1 ->> 'distance_m')::int,
    '讀：交界外海的自動判定＝最近的區＝trigger 寫進去的區：' || r::text;
  assert r ->> 'district_code' = '66000250', '讀：交界外海離龍井區比較近（186 公尺）';

  -- W（西屯區）：附近 2 公里沒有別的區
  r := public.admin_venue_district_options(vltest.v('west'));
  assert vltest.cand_codes(r) = array['66000060'], '讀：W 只有西屯區：' || vltest.cand_codes(r)::text;

  -- 外海 200 公尺（梧棲區、位置要確認）
  r := public.admin_venue_district_options(vltest.v('coast'));
  assert r ->> 'district_code' = '66000140' and r ->> 'district_source' = 'nearest' and r -> 'needs_review' = 'true'::jsonb,
    '讀：海邊場地是系統歸到最近的梧棲區、位置要確認';
  assert (vltest.cand_codes(r))[1:2] = array['66000140', '66000250'], '讀：海邊場地先梧棲區、再龍井區：' || vltest.cand_codes(r)::text;
  assert (vltest.cand(r, '66000140') ->> 'distance_m')::int between 195 and 205
     and vltest.cand(r, '66000140') -> 'covers' = 'false'::jsonb, '讀：離梧棲區約 200 公尺、不在區裡';
  assert (vltest.cand(r, '66000250') ->> 'distance_m')::int between 900 and 1000, '讀：離龍井區約 960 公尺';
  assert r -> 'auto' = '{"code":"66000140","name":"梧棲區","county_name":"臺中市","kind":"nearest"}'::jsonb,
    '讀：依位置自動判定＝梧棲區（區界外、最近的區）：' || (r -> 'auto')::text;

  -- 外海 700 公尺、人工指定梧棲區：不能改回自動判定（auto 是 null），候選區照樣列 2 公里內的
  r := public.admin_venue_district_options(vltest.v('far'));
  assert r ->> 'district_source' = 'manual' and r ->> 'district_code' = '66000140', '讀：外海 700 公尺是人工指定的梧棲區';
  assert r -> 'auto' = 'null'::jsonb, '讀：區界外超過 500 公尺，auto 是 null：' || (r -> 'auto')::text;
  assert (vltest.cand_codes(r))[1:2] = array['66000140', '66000250'], '讀：外海 700 公尺的候選區';
  assert (vltest.cand(r, '66000140') ->> 'distance_m')::int between 695 and 705, '讀：離梧棲區約 700 公尺';

  -- 人工指定的區離位置超過 2 公里：目前的區照樣回傳，但不在候選區裡
  r := public.admin_venue_district_options(vltest.v('odd_manual'));
  assert r ->> 'district_code' = '66000060' and r ->> 'district_name' = '西屯區' and r ->> 'district_source' = 'manual',
    '讀：人工指定的西屯區';
  assert vltest.cand(r, '66000060') is null and (vltest.cand_codes(r))[1] = '66000020'
     and r -> 'auto' ->> 'code' = '66000020', '讀：西屯區不在候選區裡；位置所在的東區排第一、自動判定也是東區';

  -- 草稿也讀得到
  r := public.admin_venue_district_options(vltest.v('draft'));
  assert r ->> 'district_code' = '66000020', '讀：草稿也讀得到';

  assert vltest.ven_state() = v_before, '讀：什麼都沒寫入（版本號、稽核都不變）';
end
$$;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：寫入失敗
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_ghost constant uuid := '00000000-0000-4000-8000-0000000000cc';
  v_bad text;
begin
  -- 參數錯誤
  perform vltest.expect_dist_error(vltest.sd_sql(null, 1, '66000270'), 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_dist_error(vltest.sd_sql(m, null, '66000270'), 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_dist_error(vltest.sd_sql(m, 0, '66000270'), 'PT400', '缺少版本號%', '版本號 0');
  perform vltest.expect_dist_error(vltest.sd_sql(m, -1, '66000270'), 'PT400', '缺少版本號%', '版本號負數');
  foreach v_bad in array array['6600027', '660002700', 'abcdefgh', '', ' 66000270', '66000270 ', '６６０００２７０', '6600027a',
                               '66000270;', E'66000270\n'] loop
    perform vltest.expect_dist_error(vltest.sd_sql(m, 1, v_bad), 'PT400', '行政區代碼要是 8 碼數字',
      '代碼格式「' || v_bad || '」');
  end loop;
  perform vltest.expect_dist_error(vltest.sd_sql(m, 1, '66000999'), 'PT400', '找不到這個行政區', '沒有這個區');
  perform vltest.expect_dist_error(vltest.sd_sql(m, 1, '00000000'), 'PT400', '找不到這個行政區', '代碼全是 0');
  -- 先後順序：id → 版本號 → 代碼格式 → 有沒有這個區 → 找場地
  perform vltest.expect_dist_error(vltest.sd_sql(null, 0, 'x'), 'PT400', '缺少場地 id', '順序：缺 id 最先');
  perform vltest.expect_dist_error(vltest.sd_sql(m, 0, 'x'), 'PT400', '缺少版本號%', '順序：版本號先於代碼');
  perform vltest.expect_dist_error(vltest.sd_sql(v_ghost, 1, 'x'), 'PT400', '行政區代碼要是 8 碼數字', '順序：代碼格式先於找場地');
  perform vltest.expect_dist_error(vltest.sd_sql(v_ghost, 1, '66000999'), 'PT400', '找不到這個行政區', '順序：有沒有這個區先於找場地');

  -- 找不到（在版本號之前）、版本號
  perform vltest.expect_dist_error(vltest.sd_sql(v_ghost, 1, '66000270'), 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_dist_error(vltest.sd_sql(v_ghost, 1, null), 'PT404', '找不到這個場地%', '不存在的場地（改回自動）');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('deleted'), 99, '66000270'), 'PT404', '找不到這個場地%',
    '已刪除的場地（版本號也不對）');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('merged'), 99, '66000270'), 'PT404', '找不到這個場地%',
    '已合併的場地（版本號也不對）');
  perform vltest.expect_dist_error(vltest.sd_sql(m, 2, '66000270'), 'PT409', '這個場地在你打開之後被改過了%', '版本號不符');
  perform vltest.expect_dist_error(vltest.sd_sql(m, 2, '66000060'), 'PT409', '這個場地在你打開之後被改過了%',
    '版本號比距離先檢查');

  -- 和目前一樣
  perform vltest.expect_dist_error(vltest.sd_sql(m, 1, '66000020'), 'PT400', '行政區已經是「臺中市東區」，沒有要改的地方',
    '自動判定的東區又選東區');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('coast'), vltest.ver('coast'), '66000140'), 'PT400',
    '行政區已經是「臺中市梧棲區」（系統歸到最近的區）；位置和行政區都沒錯的話，請按「位置沒錯」', '位置要確認的梧棲區又選梧棲區');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('coast_ok'), vltest.ver('coast_ok'), '66000140'), 'PT400',
    '行政區已經是「臺中市梧棲區」，沒有要改的地方', '已經按過位置沒錯的梧棲區又選梧棲區（不再叫人按位置沒錯）');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('same_manual'), vltest.ver('same_manual'), '66000020'), 'PT400',
    '行政區已經是人工指定的「臺中市東區」，沒有要改的地方', '人工指定的東區又選東區');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('odd_manual'), vltest.ver('odd_manual'), '66000060'), 'PT400',
    '行政區已經是人工指定的「臺中市西屯區」，沒有要改的地方', '人工指定的區離位置超過 2 公里，又選同一區：先說沒有要改的');
  -- 不是人工指定卻要改回自動
  perform vltest.expect_dist_error(vltest.sd_sql(m, 1, null), 'PT400', '行政區已經是依位置自動判定的，沒有要改的地方',
    '自動判定的改回自動');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('coast'), vltest.ver('coast'), null), 'PT400',
    '行政區已經是依位置自動判定的，沒有要改的地方', '系統歸到最近的區改回自動');

  -- 離場地超過 2 公里（含別的縣市的同名區）
  perform vltest.expect_dist_error(vltest.sd_sql(m, 1, '66000060'), 'PT400',
    '「臺中市西屯區」離場地的位置超過 2 公里，不能指定；場地的位置不對的話，請先「改位置」', '西屯區離 E 超過 2 公里');
  perform vltest.expect_dist_error(vltest.sd_sql(m, 1, '10018010'), 'PT400', '「新竹市東區」離場地的位置超過 2 公里%',
    '選到新竹市的東區');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('west'), vltest.ver('west'), '66000270'), 'PT400',
    '「臺中市太平區」離場地的位置超過 2 公里%', 'W 選太平區');

  -- 改回自動判定，但位置在區界外超過 500 公尺
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('far'), vltest.ver('far'), null), 'PT400',
    '場地的位置在行政區界外超過 500 公尺，不能依位置自動判定；請先「改位置」', '外海 700 公尺改回自動');

  -- 那一區已經有同名的場地
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('dup_east'), vltest.ver('dup_east'), '66000270'), 'PT409',
    '「臺中市太平區」已經有同名的場地「改行政區同名市場」，請確認是不是重複建立（重複的話請刪除其中一個）', '人工指定撞同區同名');
  perform vltest.expect_dist_error(vltest.sd_sql(vltest.v('revert_dup'), vltest.ver('revert_dup'), null), 'PT409',
    '「臺中市東區」已經有同名的場地「改行政區回復同名」%', '改回自動撞同區同名');
end
$$;

-- ---------------------------------------------------------------------
-- 管理員（aal2）：成功
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_before jsonb;
  v_opt jsonb;
  v_res jsonb;
  v_row jsonb;
  v_src bigint;
  v_n_loc int;
begin
  -- 1. 東區（自動判定）→ 人工指定太平區
  v_before := vltest.row_of(m);
  v_src := vltest.n_sources();
  v_opt := public.admin_venue_district_options(m);
  v_res := public.admin_set_venue_district(m, 1, '66000270');
  assert v_res ->> 'id' = m::text and v_res ->> 'name' = '改行政區測試市場' and (v_res ->> 'version')::int = 2
     and v_res ->> 'short_id' = v_before ->> 'short_id', '人工指定：回傳 id、名稱、代碼、新版本號';
  assert v_res ->> 'district_code' = '66000270' and v_res ->> 'district_name' = '太平區' and v_res ->> 'county_name' = '臺中市'
     and v_res ->> 'district_source' = 'manual' and v_res -> 'needs_review' = 'false'::jsonb,
    '人工指定：回傳新的區（太平區、人工指定）：' || v_res::text;
  assert v_res ->> 'previous_district_code' = '66000020' and v_res ->> 'previous_district_name' = '東區'
     and v_res ->> 'previous_county_name' = '臺中市' and v_res ->> 'previous_district_source' = 'auto',
    '人工指定：回傳原本的區（東區、自動判定）';
  v_row := vltest.row_of(m);
  assert v_row ->> 'district_code' = '66000270' and v_row ->> 'district_source' = 'manual' and v_row -> 'needs_review' = 'false'::jsonb,
    '人工指定：寫入太平區、manual';
  assert (v_row - 'district_code' - 'district_source' - 'version' - 'updated_at')
       = (v_before - 'district_code' - 'district_source' - 'version' - 'updated_at'),
    '人工指定：位置、來源、可信度、確認時間、狀態、名稱都沒變';
  assert vltest.n_sources() = v_src, '人工指定：不建來源';
  assert vltest.audit_keys(m) = array['district_code', 'district_source', 'version'],
    '人工指定：稽核只記區、判定方式、版本號：' || vltest.audit_keys(m)::text;
  assert vltest.last_audit(m) ->> 'actor' = vltest.admin_id()::text and vltest.last_audit(m) ->> 'action' = 'update',
    '人工指定：稽核記下操作者';
  perform vltest.expect_dist_error(vltest.sd_sql(m, 1, '66000270'), 'PT409', '這個場地在你打開之後被改過了%', '人工指定連按兩次');

  -- 讀：人工指定之後
  v_res := public.admin_venue_district_options(m);
  assert v_res ->> 'district_source' = 'manual' and v_res ->> 'district_code' = '66000270' and v_res ->> 'district_name' = '太平區'
     and (v_res ->> 'version')::int = 2, '讀：人工指定之後';
  assert v_res -> 'candidates' = v_opt -> 'candidates' and v_res -> 'auto' = v_opt -> 'auto',
    '讀：位置沒變，候選區與自動判定的結果都不變';

  -- 2. 改回依位置自動判定 → 東區（讀的時候 auto 說的那一區）
  v_res := public.admin_set_venue_district(m, 2, null);
  assert v_res ->> 'district_code' = v_opt -> 'auto' ->> 'code' and v_res ->> 'district_code' = '66000020'
     and v_res ->> 'district_source' = 'auto' and v_res -> 'needs_review' = 'false'::jsonb and (v_res ->> 'version')::int = 3,
    '改回自動：東區、自動判定（＝讀的時候的 auto）：' || v_res::text;
  assert v_res ->> 'previous_district_code' = '66000270' and v_res ->> 'previous_district_source' = 'manual',
    '改回自動：回傳原本的太平區、人工指定';
  assert vltest.audit_keys(m) = array['district_code', 'district_source', 'version'],
    '改回自動：稽核只記區、判定方式、版本號：' || vltest.audit_keys(m)::text;
  assert (vltest.row_of(m) - 'version' - 'updated_at') = (v_before - 'version' - 'updated_at'),
    '改回自動：整列回到原本的樣子（只有版本號與更新時間不同）';
  perform vltest.expect_dist_error(vltest.sd_sql(m, 2, null), 'PT409', '這個場地在你打開之後被改過了%', '改回自動連按兩次');

  -- 3. 位置要確認的海邊場地（梧棲區）→ 人工指定龍井區：清掉位置要確認、「位置要確認」篩選少一個
  v_n_loc := (public.admin_list_venues(p_needs => 'location') ->> 'total')::int;
  v_opt := public.admin_venue_district_options(vltest.v('coast'));
  v_res := public.admin_set_venue_district(vltest.v('coast'), vltest.ver('coast'), '66000250');
  assert v_res ->> 'district_code' = '66000250' and v_res ->> 'district_name' = '龍井區' and v_res ->> 'district_source' = 'manual'
     and v_res -> 'needs_review' = 'false'::jsonb and v_res ->> 'previous_district_source' = 'nearest',
    '海邊：人工指定龍井區、清掉位置要確認：' || v_res::text;
  assert vltest.audit_keys(vltest.v('coast')) = array['district_code', 'district_source', 'needs_review', 'version'],
    '海邊：稽核記區、判定方式、位置要確認、版本號：' || vltest.audit_keys(vltest.v('coast'))::text;
  assert (public.admin_list_venues(p_needs => 'location') ->> 'total')::int = v_n_loc - 1, '海邊：「位置要確認」篩選少一個';

  -- 4. 海邊改回自動 → 最近的梧棲區、又標位置要確認（＝讀的時候的 auto）
  v_res := public.admin_set_venue_district(vltest.v('coast'), vltest.ver('coast'), null);
  assert v_res ->> 'district_code' = v_opt -> 'auto' ->> 'code' and v_res ->> 'district_code' = '66000140'
     and v_res ->> 'district_source' = 'nearest' and v_res -> 'needs_review' = 'true'::jsonb,
    '海邊改回自動：梧棲區、系統歸到最近的區、又標位置要確認（＝讀的時候的 auto）：' || v_res::text;
  assert (public.admin_list_venues(p_needs => 'location') ->> 'total')::int = v_n_loc, '海邊改回自動：「位置要確認」篩選又多一個';

  -- 4b. P（東區裡、離中區 263 公尺）→ 人工指定中區 → 改回自動：東區（＝讀的時候的 auto，不是最近的中區）
  v_opt := public.admin_venue_district_options(vltest.v('border'));
  v_res := public.admin_set_venue_district(vltest.v('border'), vltest.ver('border'), '66000010');
  assert v_res ->> 'district_code' = '66000010' and v_res ->> 'district_source' = 'manual', 'P：人工指定中區';
  v_res := public.admin_set_venue_district(vltest.v('border'), vltest.ver('border'), null);
  assert v_res ->> 'district_code' = v_opt -> 'auto' ->> 'code' and v_res ->> 'district_code' = '66000020'
     and v_res ->> 'district_source' = 'auto' and v_res -> 'needs_review' = 'false'::jsonb, 'P 改回自動：東區（＝讀的時候的 auto）';

  -- 5. 人工指定的區和位置判定的一樣：改回自動，區不變、只改判定方式
  v_res := public.admin_set_venue_district(vltest.v('same_manual'), vltest.ver('same_manual'), null);
  assert v_res ->> 'district_code' = '66000020' and v_res ->> 'district_source' = 'auto' and v_res -> 'needs_review' = 'false'::jsonb
     and v_res ->> 'previous_district_code' = '66000020', '人工指定東區改回自動：還是東區';
  assert vltest.audit_keys(vltest.v('same_manual')) = array['district_source', 'version'],
    '人工指定東區改回自動：稽核只記判定方式與版本號：' || vltest.audit_keys(vltest.v('same_manual'))::text;

  -- 6. 人工指定改成另一個人工指定（太平區 → 東區附近的中區）：不用先改回自動
  v_res := public.admin_set_venue_district(vltest.v('revert_dup'), vltest.ver('revert_dup'), '66000010');
  assert v_res ->> 'district_code' = '66000010' and v_res ->> 'district_source' = 'manual'
     and v_res ->> 'previous_district_code' = '66000270' and v_res ->> 'previous_district_source' = 'manual',
    '人工指定太平區 → 人工指定中區';

  -- 7. 草稿、已歇業也能改，狀態不變
  v_res := public.admin_set_venue_district(vltest.v('draft'), vltest.ver('draft'), '66000270');
  assert v_res ->> 'district_code' = '66000270' and vltest.row_of(vltest.v('draft')) ->> 'status' = 'draft', '草稿：改好、還是草稿';
  v_res := public.admin_set_venue_district(vltest.v('closed'), vltest.ver('closed'), '66000010');
  assert v_res ->> 'district_code' = '66000010' and vltest.row_of(vltest.v('closed')) ->> 'status' = 'permanently_closed',
    '已歇業：改好、還是已歇業';

  -- 8. 公開的場地人工指定太平區（下面 anon 讀）
  v_res := public.admin_set_venue_district(vltest.v('pub'), vltest.ver('pub'), '66000270');
  assert v_res ->> 'district_code' = '66000270', '公開場地：人工指定太平區';

  -- 9. 人工指定之後改位置（只修正標記、還在東區）：區不跟著改（t10_assign_district 不碰 manual）
  v_res := public.admin_update_venue_location(vltest.v('pub'), vltest.ver('pub'), 120.6971, 24.1374, 'pin', 'fix');
  assert v_res ->> 'district_code' = '66000270' and v_res ->> 'district_source' = 'manual', '人工指定之後改位置：區不跟著改';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- anon：看得到新的區
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select c.district_code from public.v_venue_cards c where c.id = vltest.v('pub')) = '66000270', 'anon 讀到新的區代碼';
  assert (select c.district_name from public.v_venue_cards c where c.id = vltest.v('pub')) = '太平區', 'anon 讀到新的區名';
end
$$;
reset role;

rollback;
\o
