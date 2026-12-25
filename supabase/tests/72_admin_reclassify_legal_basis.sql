-- =====================================================================
-- 測試 72：合法性依據「民有市場」（20261209000001）＋只調整分類的 admin_reclassify_legal_basis
--   （20261209000002；20261211000001 多開放「待驗證的公有市場 → 民有市場」，ADR-0018 補充二；
--     20261212000003 多開放「待驗證的合法夜市 → 合法性未查證」，ADR-0021 補充一；
--     20261225000005 多開放「待驗證的攤販集中區 → 合法性未查證」，ADR-0021 補充十三）
--     - enum 有 private_market（排在 private_land 後面）；新增／修改場地的伺服器檢查自動認得新值
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 參數錯誤 → PT400，什麼都沒寫入：缺 id、缺版本號（null、0）、缺分類、要改成私人場地、民有市場、
--       合法性未查證以外的值（公有市場、合法夜市、不存在的值、空字串、大小寫不同）；檢查的先後順序
--     - PT404：場地不存在、已刪除、已合併（找不到在版本號之前）；PT409：版本號不符（含連按兩次）、
--       不能直接這樣改（公有市場→私人場地、未查證→任何分類、合法夜市或攤販集中區→民有市場、私人場地或公有市場→
--       未查證，連待驗證的也不行）、已經有人查證過的公有市場→民有市場、合法夜市或攤販集中區→未查證（官方確認、
--       本站查證、使用者回報）
--     - 分類和原本一樣 → PT400
--     - 成功：私人場地 → 民有市場、民有市場 → 私人場地、待驗證的公有市場 → 民有市場、待驗證的合法夜市或攤販集中區 →
--       合法性未查證；版本號＋1；只改分類：來源、可信度（還是待驗證）、確認時間、狀態（已發佈的還是已發佈）、
--       名稱、位置、行政區、搜尋字串都不變；沒有新來源；稽核記到管理員、只記分類與版本號；
--       草稿、暫停營業、已歇業都可以改（狀態不變）
--     - 公開端：anon 看得到已發佈場地的新分類；民有市場和其他已查證的依據一樣，find_venues 不帶參數就列出；
--       改成合法性未查證的，find_venues 沒送 p_include_unknown_legal 時不列、送 true 才列
--       （App 的找攤位 2026-12-24 起平常送 true，ADR-0021 補充八；函式的預設值沒變，這裡驗的是函式）
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀整列
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '分類調整測試來源'
$$;
create function vltest.v(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.reclass_' || p_key)::uuid
$$;
-- 建一個場地（東區；類型公有市場；確認時間 200 天前、官方確認）
create function vltest.mk_venue(p_key text, p_name text, p_status public.venue_status, p_legal public.legal_basis)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             source_id, verification_level, verified_at)
  values (p_name, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', p_status, p_legal, 'public_market',
          '臺中市東區分類路1號', '分類測試管理委員會', vltest.src(), 'official_confirmed',
          pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.reclass_' || p_key, v::text, true);
  return v;
end
$$;
create function vltest.ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.v(p_key)
$$;
create function vltest.n_sources() returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.data_sources
$$;
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.ven_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
create function vltest.last_audit(p_table text, p_row uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('action', a.action, 'actor', a.actor_id, 'diff', a.diff)
  from private.audit_log a where a.table_name = p_table and a.row_id = p_row
  order by a.id desc limit 1
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒變
create function vltest.expect_reclass_error(p_id uuid, p_version int, p_legal text,
                                            p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ven_state();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_reclassify_legal_basis(p_id, p_version, p_legal);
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
-- 測試資料（都在東區）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('gov_open_data', '分類調整測試來源');
do $$
begin
  perform vltest.mk_venue('main', '分類測試民有市場', 'published', 'private_land');
  perform vltest.mk_venue('back', '分類測試改回私人場地', 'published', 'private_market');
  perform vltest.mk_venue('draft', '分類測試草稿', 'draft', 'private_land');
  perform vltest.mk_venue('closed', '分類測試暫停營業', 'temporarily_closed', 'private_land');
  perform vltest.mk_venue('closed2', '分類測試已歇業', 'permanently_closed', 'private_land');
  perform vltest.mk_venue('public', '分類測試公有市場', 'published', 'public_market');
  perform vltest.mk_venue('unknown', '分類測試未查證', 'draft', 'unknown');
  perform vltest.mk_venue('deleted', '分類測試已刪除', 'draft', 'private_land');
  perform vltest.mk_venue('merge_target', '分類測試合併目標', 'published', 'private_land');
  perform vltest.mk_venue('merged', '分類測試已合併', 'draft', 'private_land');
  -- 公有市場：待驗證（開放資料寫入、沒人查證過）的可以改成民有市場；有人查證過的不行
  perform vltest.mk_venue('pub_unv', '分類測試待驗證公有市場', 'published', 'public_market');
  perform vltest.mk_venue('pub_unv2', '分類測試待驗證公有市場二', 'published', 'public_market');
  perform vltest.mk_venue('pub_unv_draft', '分類測試待驗證公有市場草稿', 'draft', 'public_market');
  perform vltest.mk_venue('pub_staff', '分類測試本站查證公有市場', 'published', 'public_market');
  perform vltest.mk_venue('pub_comm', '分類測試使用者回報公有市場', 'published', 'public_market');
  perform vltest.mk_venue('unknown_unv', '分類測試待驗證未查證', 'draft', 'unknown');
  -- 合法夜市（20261212000003）：待驗證（經濟部夜市清單照抄）的可以改成合法性未查證；有人查證過的不行
  perform vltest.mk_venue('night_unv', '分類測試待驗證合法夜市', 'published', 'licensed_night_market');
  perform vltest.mk_venue('night_unv2', '分類測試待驗證合法夜市二', 'published', 'licensed_night_market');
  perform vltest.mk_venue('night_unv_draft', '分類測試待驗證合法夜市草稿', 'draft', 'licensed_night_market');
  perform vltest.mk_venue('night_off', '分類測試官方確認合法夜市', 'published', 'licensed_night_market');
  perform vltest.mk_venue('night_staff', '分類測試本站查證合法夜市', 'published', 'licensed_night_market');
  perform vltest.mk_venue('land_unv', '分類測試待驗證私人場地', 'published', 'private_land');
  -- 攤販集中區（20261225000005）：待驗證（臺北市「攤販集中場」開放資料照抄）的可以改成合法性未查證；有人查證過的不行
  perform vltest.mk_venue('zone_unv', '分類測試待驗證攤販集中區', 'published', 'vendor_zone');
  perform vltest.mk_venue('zone_unv2', '分類測試待驗證攤販集中區二', 'published', 'vendor_zone');
  perform vltest.mk_venue('zone_unv_draft', '分類測試待驗證攤販集中區草稿', 'draft', 'vendor_zone');
  perform vltest.mk_venue('zone_off', '分類測試官方確認攤販集中區', 'published', 'vendor_zone');
  perform vltest.mk_venue('zone_staff', '分類測試本站查證攤販集中區', 'published', 'vendor_zone');
  perform vltest.mk_venue('zone_comm', '分類測試使用者回報攤販集中區', 'published', 'vendor_zone');
end
$$;
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = vltest.v('deleted');
update public.venues set status = 'merged', merged_into_id = vltest.v('merge_target') where id = vltest.v('merged');
update public.venues set verification_level = 'unverified', verified_at = null
 where id in (vltest.v('pub_unv'), vltest.v('pub_unv2'), vltest.v('pub_unv_draft'), vltest.v('unknown_unv'),
              vltest.v('night_unv'), vltest.v('night_unv2'), vltest.v('night_unv_draft'), vltest.v('land_unv'),
              vltest.v('zone_unv'), vltest.v('zone_unv2'), vltest.v('zone_unv_draft'));
update public.venues set verification_level = 'staff_verified'
 where id in (vltest.v('pub_staff'), vltest.v('night_staff'), vltest.v('zone_staff'));
update public.venues set verification_level = 'community_reported' where id in (vltest.v('pub_comm'), vltest.v('zone_comm'));

-- ---------------------------------------------------------------------
-- enum 與結構、權限設定
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_reclassify_legal_basis(uuid,integer,text)'::regprocedure;
  v_labels text[] := pg_catalog.enum_range(null::public.legal_basis)::text[];
begin
  assert pg_catalog.array_position(v_labels, 'private_market') = pg_catalog.array_position(v_labels, 'private_land') + 1,
    'private_market 排在 private_land 後面：' || v_labels::text;
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_reclassify_legal_basis 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn),
    'admin_reclassify_legal_basis 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可調整分類';
  assert not has_function_privilege('public', v_fn, 'execute'), 'public 不可調整分類';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_reclassify_legal_basis(%L, 1, %L)',
    vltest.v('main'), 'private_market'), '42501', 'anon 調整分類');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_reclass_error(vltest.v('main'), 1, 'private_market', 'PT403', '%管理員%', '一般帳號');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_reclass_error(vltest.v('main'), 1, 'private_market', 'PT403', '%管理員%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_reclass_error(vltest.v('main'), 1, 'private_market', 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤、找不到、衝突、分類沒改（管理員 aal2）：什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  m constant uuid := vltest.v('main');
  x constant uuid := pg_catalog.gen_random_uuid();
  v_bad text;
begin
  perform vltest.expect_reclass_error(null, 1, 'private_market', 'PT400', '缺少場地 id', '缺 id');
  perform vltest.expect_reclass_error(m, null, 'private_market', 'PT400', '缺少版本號%', '缺版本號');
  perform vltest.expect_reclass_error(m, 0, 'private_market', 'PT400', '缺少版本號（請重新整理後再修改）', '版本號 0');
  -- 私人場地、民有市場、合法性未查證以外的值（改成公有市場、合法夜市也是）：實質變更要用「修改基本資料」選確認方式
  foreach v_bad in array array['public_market', 'vendor_zone', 'licensed_night_market', 'event_permit',
                               'private_markets', '', 'PRIVATE_MARKET', ' private_market', 'UNKNOWN', 'unknown '] loop
    perform vltest.expect_reclass_error(m, 1, v_bad, 'PT400',
      '這裡只能改成「私人場地」「民有市場」或「合法性未查證」；其他合法性的修改請用「修改基本資料」（要選確認方式）',
      '改成這一組以外的值：' || pg_catalog.to_jsonb(v_bad)::text);
  end loop;
  perform vltest.expect_reclass_error(m, 1, null, 'PT400', '這裡只能改成「私人場地」「民有市場」或「合法性未查證」%', '缺分類');
  -- 反方向（民有市場 → 公有市場）不開放：「是政府設的市場」是查證過的判斷
  perform vltest.expect_reclass_error(vltest.v('back'), vltest.ver('back'), 'public_market', 'PT400',
    '這裡只能改成%', '民有市場改成公有市場');
  -- 未查證改成合法夜市也不開放（改掉等於查證）
  perform vltest.expect_reclass_error(vltest.v('unknown_unv'), vltest.ver('unknown_unv'), 'licensed_night_market', 'PT400',
    '這裡只能改成%', '待驗證的未查證改成合法夜市');

  -- 先後順序：id → 版本號 → 分類 → 找場地 → 版本號 → 分類沒改 → 不能這樣改 → 有人查證過
  perform vltest.expect_reclass_error(null, null, null, 'PT400', '缺少場地 id', '順序：id 最先');
  perform vltest.expect_reclass_error(m, null, 'public_market', 'PT400', '缺少版本號%', '順序：版本號在分類之前');
  perform vltest.expect_reclass_error(x, 1, 'public_market', 'PT400', '這裡只能改成%', '順序：分類在找場地之前');
  perform vltest.expect_reclass_error(x, 1, 'private_market', 'PT404', '找不到這個場地（可能已經刪除或合併）', '場地不存在');
  perform vltest.expect_reclass_error(vltest.v('deleted'), 99, 'private_market', 'PT404', '找不到這個場地%',
    '場地已刪除（順序：找不到在版本號之前）');
  perform vltest.expect_reclass_error(vltest.v('merged'), vltest.ver('merged'), 'private_market', 'PT404',
    '找不到這個場地%', '場地已合併');
  perform vltest.expect_reclass_error(m, 2, 'private_land', 'PT409', '這個場地在你打開之後被改過了%',
    '順序：版本號在分類沒改之前');
  perform vltest.expect_reclass_error(m, 2, 'private_market', 'PT409',
    '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改', '版本號不符');
  perform vltest.expect_reclass_error(m, 1, 'private_land', 'PT400', '分類和原本一樣，沒有要改的地方', '分類和原本一樣');
  -- 不能直接這樣改：公有市場 → 私人場地（連待驗證的也不行）、未查證 → 任何分類（未查證的不能發佈，改掉等於查證）
  perform vltest.expect_reclass_error(vltest.v('pub_unv2'), vltest.ver('pub_unv2'), 'private_land', 'PT409',
    '這個場地的合法性不能直接這樣調整（只能私人場地↔民有市場、待驗證的公有市場→民有市場、待驗證的合法夜市或攤販集中區→合法性未查證）；請用「修改基本資料」並選確認方式',
    '待驗證的公有市場改成私人場地');
  -- 改成未查證只開放合法夜市、攤販集中區兩種（其他分類 → 未查證目前沒有這種資料錯誤，連待驗證的也不行）
  perform vltest.expect_reclass_error(vltest.v('pub_unv2'), vltest.ver('pub_unv2'), 'unknown', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '待驗證的公有市場改成未查證');
  perform vltest.expect_reclass_error(vltest.v('land_unv'), vltest.ver('land_unv'), 'unknown', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '待驗證的私人場地改成未查證');
  perform vltest.expect_reclass_error(vltest.v('back'), vltest.ver('back'), 'unknown', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '民有市場改成未查證');
  -- 合法夜市只能改成未查證（改成民有市場、私人場地是實質變更）
  perform vltest.expect_reclass_error(vltest.v('night_unv2'), vltest.ver('night_unv2'), 'private_market', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '待驗證的合法夜市改成民有市場');
  perform vltest.expect_reclass_error(vltest.v('night_unv2'), vltest.ver('night_unv2'), 'private_land', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '待驗證的合法夜市改成私人場地');
  -- 攤販集中區也只能改成未查證（20261225000005）；未查證改成攤販集中區等於查證，不開放
  perform vltest.expect_reclass_error(vltest.v('zone_unv2'), vltest.ver('zone_unv2'), 'private_market', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '待驗證的攤販集中區改成民有市場');
  perform vltest.expect_reclass_error(vltest.v('zone_unv2'), vltest.ver('zone_unv2'), 'private_land', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '待驗證的攤販集中區改成私人場地');
  perform vltest.expect_reclass_error(vltest.v('unknown_unv'), vltest.ver('unknown_unv'), 'vendor_zone', 'PT400',
    '這裡只能改成%', '待驗證的未查證改成攤販集中區');
  perform vltest.expect_reclass_error(vltest.v('unknown'), vltest.ver('unknown'), 'private_land', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '未查證改成私人場地（未查證要查證後再改）');
  perform vltest.expect_reclass_error(vltest.v('unknown_unv'), vltest.ver('unknown_unv'), 'private_market', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '待驗證的未查證改成民有市場');
  -- 有人查證過的公有市場（官方確認、本站查證、使用者回報）：那是查證過的判斷，要用「修改基本資料」
  perform vltest.expect_reclass_error(vltest.v('public'), vltest.ver('public'), 'private_market', 'PT409',
    '這個場地已經有人查證過（可信度不是「待驗證」），公有市場不能直接改成民有市場；請用「修改基本資料」並選確認方式',
    '官方確認的公有市場改成民有市場');
  perform vltest.expect_reclass_error(vltest.v('pub_staff'), vltest.ver('pub_staff'), 'private_market', 'PT409',
    '這個場地已經有人查證過%', '本站查證的公有市場改成民有市場');
  perform vltest.expect_reclass_error(vltest.v('pub_comm'), vltest.ver('pub_comm'), 'private_market', 'PT409',
    '這個場地已經有人查證過%', '使用者回報的公有市場改成民有市場');
  -- 有人查證過的合法夜市：那是查證過的判斷（20261212000002 起「修改基本資料」可以改成未查證，要選確認方式）
  perform vltest.expect_reclass_error(vltest.v('night_off'), vltest.ver('night_off'), 'unknown', 'PT409',
    '這個場地已經有人查證過（可信度不是「待驗證」），合法夜市不能直接改成合法性未查證；請用「修改基本資料」並選確認方式',
    '官方確認的合法夜市改成未查證');
  perform vltest.expect_reclass_error(vltest.v('night_staff'), vltest.ver('night_staff'), 'unknown', 'PT409',
    '這個場地已經有人查證過%', '本站查證的合法夜市改成未查證');
  -- 有人查證過的攤販集中區（官方確認、本站查證、使用者回報）也一樣；訊息說得出是哪一種分類
  perform vltest.expect_reclass_error(vltest.v('zone_off'), vltest.ver('zone_off'), 'unknown', 'PT409',
    '這個場地已經有人查證過（可信度不是「待驗證」），攤販集中區不能直接改成合法性未查證；請用「修改基本資料」並選確認方式',
    '官方確認的攤販集中區改成未查證');
  perform vltest.expect_reclass_error(vltest.v('zone_staff'), vltest.ver('zone_staff'), 'unknown', 'PT409',
    '這個場地已經有人查證過%', '本站查證的攤販集中區改成未查證');
  perform vltest.expect_reclass_error(vltest.v('zone_comm'), vltest.ver('zone_comm'), 'unknown', 'PT409',
    '這個場地已經有人查證過%', '使用者回報的攤販集中區改成未查證');
  -- 順序：不能這樣改，在有人查證過之前（官方確認的公有市場改成私人場地，說的是「不能這樣改」）
  perform vltest.expect_reclass_error(vltest.v('public'), vltest.ver('public'), 'private_land', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '順序：不能這樣改在有人查證過之前');
  -- 順序：版本號在有人查證過之前
  perform vltest.expect_reclass_error(vltest.v('public'), vltest.ver('public') + 1, 'private_market', 'PT409',
    '這個場地在你打開之後被改過了%', '順序：版本號在有人查證過之前');
end
$$;

-- ---------------------------------------------------------------------
-- 成功：只改分類，來源、可信度、確認時間、狀態都不動
-- ---------------------------------------------------------------------
do $$
declare
  m constant uuid := vltest.v('main');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('main'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
  v_key text;
  v_st jsonb;
begin
  v_res := public.admin_reclassify_legal_basis(m, 1, 'private_market');
  assert v_res ->> 'id' = m::text and v_res ->> 'short_id' = v_before ->> 'short_id'
     and v_res ->> 'name' = '分類測試民有市場', '回傳場地 id、代碼、名稱';
  assert (v_res ->> 'version')::int = 2, '版本號＋1';
  assert v_res ->> 'legal_basis' = 'private_market' and v_res ->> 'previous_legal_basis' = 'private_land',
    '回傳新舊分類：' || v_res::text;
  assert v_res ->> 'status' = 'published', '狀態不變';
  assert v_res ->> 'source_id' = vltest.src()::text and v_res ->> 'verification_level' = 'official_confirmed'
     and (v_res ->> 'verified_at')::timestamptz = (v_before ->> 'verified_at')::timestamptz,
    '回傳的來源、可信度、確認時間是原本的';
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_row := vltest.row_of('public.venues', m);
  assert v_row ->> 'legal_basis' = 'private_market', '寫入場地';
  -- 除了分類、版本號、更新時間以外，整列一模一樣
  assert (v_row - 'legal_basis' - 'version' - 'updated_at') = (v_before - 'legal_basis' - 'version' - 'updated_at'),
    '只改分類：來源、可信度、確認時間、狀態、名稱、位置、行政區、搜尋字串都不變';
  assert (v_row ->> 'verified_at')::timestamptz < pg_catalog.now() - interval '199 days', '確認時間還是 200 天前';
  v_audit := vltest.last_audit('venues', m);
  assert v_audit ->> 'action' = 'update' and (v_audit ->> 'actor')::uuid = vltest.admin_id(), '稽核記到管理員';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['legal_basis', 'version'], '稽核只記分類與版本號：' || v_keys::text;
  assert v_audit -> 'diff' -> 'legal_basis' ->> 'old' = 'private_land'
     and v_audit -> 'diff' -> 'legal_basis' ->> 'new' = 'private_market', '稽核記下改前與改後：' || (v_audit -> 'diff')::text;

  -- 連按兩次（舊版本號）、改好之後同樣分類再送一次（新版本號）
  perform vltest.expect_reclass_error(m, 1, 'private_market', 'PT409', '這個場地在你打開之後被改過了%', '連按兩次');
  perform vltest.expect_reclass_error(m, 2, 'private_market', 'PT400', '分類和原本一樣%', '改好之後分類一樣');

  -- 民有市場 → 私人場地（反方向，例：之後查到不再列管）
  v_res := public.admin_reclassify_legal_basis(vltest.v('back'), vltest.ver('back'), 'private_land');
  assert v_res ->> 'legal_basis' = 'private_land' and v_res ->> 'previous_legal_basis' = 'private_market'
     and (v_res ->> 'version')::int = 2, '民有市場改回私人場地';

  -- 草稿、暫停營業、已歇業都可以改（狀態不變）
  foreach v_key in array array['draft', 'closed', 'closed2'] loop
    v_st := vltest.row_of('public.venues', vltest.v(v_key));
    v_res := public.admin_reclassify_legal_basis(vltest.v(v_key), vltest.ver(v_key), 'private_market');
    assert v_res ->> 'legal_basis' = 'private_market' and v_res ->> 'status' = v_st ->> 'status'
       and vltest.row_of('public.venues', vltest.v(v_key)) ->> 'status' = v_st ->> 'status',
      v_key || '：可以改分類、狀態不變';
  end loop;
end
$$;

-- 待驗證的公有市場 → 民有市場（20261211000001）：只改分類，還是待驗證、沒有確認時間、沒有新來源
do $$
declare
  p constant uuid := vltest.v('pub_unv');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('pub_unv'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  v_res := public.admin_reclassify_legal_basis(p, vltest.ver('pub_unv'), 'private_market');
  assert v_res ->> 'legal_basis' = 'private_market' and v_res ->> 'previous_legal_basis' = 'public_market',
    '待驗證的公有市場改成民有市場：' || v_res::text;
  assert (v_res ->> 'version')::int = (v_before ->> 'version')::int + 1, '版本號＋1';
  assert v_res ->> 'verification_level' = 'unverified' and v_res -> 'verified_at' = 'null'::jsonb
     and v_res ->> 'status' = 'published' and v_res ->> 'source_id' = vltest.src()::text,
    '還是待驗證、沒有確認時間、狀態與來源不變：' || v_res::text;
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_row := vltest.row_of('public.venues', p);
  assert (v_row - 'legal_basis' - 'version' - 'updated_at') = (v_before - 'legal_basis' - 'version' - 'updated_at'),
    '只改分類：來源、可信度、確認時間、狀態、名稱、位置、行政區、搜尋字串都不變';
  v_audit := vltest.last_audit('venues', p);
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['legal_basis', 'version'] and (v_audit ->> 'actor')::uuid = vltest.admin_id(),
    '稽核記到管理員、只記分類與版本號：' || v_audit::text;
  assert v_audit -> 'diff' -> 'legal_basis' ->> 'old' = 'public_market'
     and v_audit -> 'diff' -> 'legal_basis' ->> 'new' = 'private_market', '稽核記下改前與改後';

  -- 改好之後：同樣的再送一次（分類一樣）、改回公有市場（不開放）
  perform vltest.expect_reclass_error(p, vltest.ver('pub_unv'), 'private_market', 'PT400', '分類和原本一樣%',
    '改好之後分類一樣');
  perform vltest.expect_reclass_error(p, vltest.ver('pub_unv'), 'public_market', 'PT400', '這裡只能改成%',
    '改好之後不能改回公有市場');

  -- 草稿也可以（狀態不變）
  v_res := public.admin_reclassify_legal_basis(vltest.v('pub_unv_draft'), vltest.ver('pub_unv_draft'), 'private_market');
  assert v_res ->> 'legal_basis' = 'private_market' and v_res ->> 'status' = 'draft'
     and v_res ->> 'verification_level' = 'unverified', '待驗證的公有市場草稿：' || v_res::text;
end
$$;

-- 待驗證的合法夜市 → 合法性未查證（20261212000003）：只改分類，已發佈的還是已發佈、還是待驗證、沒有新來源
do $$
declare
  n constant uuid := vltest.v('night_unv');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('night_unv'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  v_res := public.admin_reclassify_legal_basis(n, vltest.ver('night_unv'), 'unknown');
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'previous_legal_basis' = 'licensed_night_market',
    '待驗證的合法夜市改成未查證：' || v_res::text;
  assert (v_res ->> 'version')::int = (v_before ->> 'version')::int + 1, '版本號＋1';
  assert v_res ->> 'verification_level' = 'unverified' and v_res -> 'verified_at' = 'null'::jsonb
     and v_res ->> 'status' = 'published' and v_res ->> 'source_id' = vltest.src()::text,
    '還是待驗證、沒有確認時間、還是已發佈、來源不變：' || v_res::text;
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_row := vltest.row_of('public.venues', n);
  assert (v_row - 'legal_basis' - 'version' - 'updated_at') = (v_before - 'legal_basis' - 'version' - 'updated_at'),
    '只改分類：來源、可信度、確認時間、狀態、名稱、位置、行政區、搜尋字串都不變';
  v_audit := vltest.last_audit('venues', n);
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['legal_basis', 'version'] and (v_audit ->> 'actor')::uuid = vltest.admin_id(),
    '稽核記到管理員、只記分類與版本號：' || v_audit::text;
  assert v_audit -> 'diff' -> 'legal_basis' ->> 'old' = 'licensed_night_market'
     and v_audit -> 'diff' -> 'legal_basis' ->> 'new' = 'unknown', '稽核記下改前與改後';

  -- 改好之後：同樣的再送一次（分類一樣）、改回合法夜市（不開放：改掉未查證等於查證）
  perform vltest.expect_reclass_error(n, vltest.ver('night_unv'), 'unknown', 'PT400', '分類和原本一樣%',
    '改好之後分類一樣');
  perform vltest.expect_reclass_error(n, vltest.ver('night_unv'), 'licensed_night_market', 'PT400', '這裡只能改成%',
    '改好之後不能改回合法夜市');
  perform vltest.expect_reclass_error(n, vltest.ver('night_unv'), 'private_market', 'PT409',
    '這個場地的合法性不能直接這樣調整%', '改好之後不能改成民有市場');

  -- 草稿也可以（狀態不變）
  v_res := public.admin_reclassify_legal_basis(vltest.v('night_unv_draft'), vltest.ver('night_unv_draft'), 'unknown');
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'status' = 'draft'
     and v_res ->> 'verification_level' = 'unverified', '待驗證的合法夜市草稿：' || v_res::text;
end
$$;

-- 待驗證的攤販集中區 → 合法性未查證（20261225000005）：只改分類，已發佈的還是已發佈、還是待驗證、沒有新來源
do $$
declare
  z constant uuid := vltest.v('zone_unv');
  v_before jsonb := vltest.row_of('public.venues', vltest.v('zone_unv'));
  v_n bigint := vltest.n_sources();
  v_res jsonb;
  v_row jsonb;
  v_audit jsonb;
  v_keys text[];
begin
  v_res := public.admin_reclassify_legal_basis(z, vltest.ver('zone_unv'), 'unknown');
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'previous_legal_basis' = 'vendor_zone',
    '待驗證的攤販集中區改成未查證：' || v_res::text;
  assert (v_res ->> 'version')::int = (v_before ->> 'version')::int + 1, '版本號＋1';
  assert v_res ->> 'verification_level' = 'unverified' and v_res -> 'verified_at' = 'null'::jsonb
     and v_res ->> 'status' = 'published' and v_res ->> 'source_id' = vltest.src()::text,
    '還是待驗證、沒有確認時間、還是已發佈、來源不變：' || v_res::text;
  assert vltest.n_sources() = v_n, '沒有建立來源';
  v_row := vltest.row_of('public.venues', z);
  assert (v_row - 'legal_basis' - 'version' - 'updated_at') = (v_before - 'legal_basis' - 'version' - 'updated_at'),
    '只改分類：來源、可信度、確認時間、狀態、名稱、位置、行政區、搜尋字串都不變';
  v_audit := vltest.last_audit('venues', z);
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(v_audit -> 'diff') as k;
  assert v_keys = array['legal_basis', 'version'] and (v_audit ->> 'actor')::uuid = vltest.admin_id(),
    '稽核記到管理員、只記分類與版本號：' || v_audit::text;
  assert v_audit -> 'diff' -> 'legal_basis' ->> 'old' = 'vendor_zone'
     and v_audit -> 'diff' -> 'legal_basis' ->> 'new' = 'unknown', '稽核記下改前與改後';

  -- 改好之後：同樣的再送一次（分類一樣）、改回攤販集中區（不開放：改掉未查證等於查證）
  perform vltest.expect_reclass_error(z, vltest.ver('zone_unv'), 'unknown', 'PT400', '分類和原本一樣%',
    '攤販集中區改好之後分類一樣');
  perform vltest.expect_reclass_error(z, vltest.ver('zone_unv'), 'vendor_zone', 'PT400', '這裡只能改成%',
    '改好之後不能改回攤販集中區');

  -- 草稿也可以（狀態不變）
  v_res := public.admin_reclassify_legal_basis(vltest.v('zone_unv_draft'), vltest.ver('zone_unv_draft'), 'unknown');
  assert v_res ->> 'legal_basis' = 'unknown' and v_res ->> 'status' = 'draft'
     and v_res ->> 'verification_level' = 'unverified', '待驗證的攤販集中區草稿：' || v_res::text;
end
$$;

-- 「修改基本資料」（查證後修改）也能直接選民有市場（伺服器用 enum_range 檢查，自動認得新值）
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_update_venue(vltest.v('public'), vltest.ver('public'), pg_catalog.jsonb_build_object(
    'name', '分類測試公有市場', 'venue_kind', 'public_market', 'legal_basis', 'private_market',
    'address', '臺中市東區分類路1號', 'manager_org', '分類測試管理委員會', 'website_url', null, 'social_url', null),
    'phone', null);
  assert v_res ->> 'legal_basis' = 'private_market' and v_res ->> 'verification_level' = 'staff_verified',
    '修改基本資料可以改成民有市場（要選確認方式、確認時間換成現在）：' || v_res::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 公開端：anon 看得到新分類；民有市場和其他已查證的依據一樣，「找攤位」預設會列出
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select v.legal_basis::text from public.venues v where v.id = vltest.v('main')) = 'private_market',
    'anon 看得到已發佈場地的新分類';
  assert not exists (select 1 from public.venues v where v.id = vltest.v('draft')), '草稿還是看不到';
  assert exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_limit => 50) f
    where f.id = vltest.v('main') and f.legal_basis = 'private_market'),
    '找攤位預設會列出民有市場（只排除未查證）';
  assert (select v.legal_basis::text || ':' || v.verification_level::text from public.venues v
          where v.id = vltest.v('pub_unv')) = 'private_market:unverified',
    'anon 看得到公有市場改成的民有市場（還是待驗證）';
  assert exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_limit => 50) f
    where f.id = vltest.v('pub_unv') and f.legal_basis = 'private_market'),
    '公有市場改成民有市場之後，找攤位預設照樣列出（兩個都是查證過的類別）';
  -- 合法夜市改成未查證（20261212000003）：還是公開，場地頁標「合法性未查證」；find_venues 沒送 p_include_unknown_legal 時不列，送 true 才列
  assert (select v.legal_basis::text || ':' || v.verification_level::text || ':' || v.status::text from public.venues v
          where v.id = vltest.v('night_unv')) = 'unknown:unverified:published',
    'anon 看得到合法夜市改成的未查證（還是待驗證、還是已發佈）';
  assert not exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_limit => 50) f where f.id = vltest.v('night_unv')),
    '改成未查證之後，find_venues 沒送 p_include_unknown_legal 時不列';
  assert exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_include_unknown_legal => true, p_limit => 50) f
    where f.id = vltest.v('night_unv') and f.legal_basis = 'unknown'),
    '送 p_include_unknown_legal => true 才列出';
  assert exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_limit => 50) f where f.id = vltest.v('night_unv2')),
    '對照：沒改的待驗證合法夜市，找攤位預設照樣列出';
  -- 攤販集中區改成未查證（20261225000005）：一樣還是公開、送 p_include_unknown_legal 才列
  assert (select v.legal_basis::text || ':' || v.verification_level::text || ':' || v.status::text from public.venues v
          where v.id = vltest.v('zone_unv')) = 'unknown:unverified:published',
    'anon 看得到攤販集中區改成的未查證（還是待驗證、還是已發佈）';
  assert not exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_limit => 50) f where f.id = vltest.v('zone_unv'))
    and exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_include_unknown_legal => true, p_limit => 50) f
    where f.id = vltest.v('zone_unv') and f.legal_basis = 'unknown'),
    '攤販集中區改成未查證之後，find_venues 送 p_include_unknown_legal => true 才列出';
  assert exists (
    select 1 from public.find_venues(p_district_code => '66000020', p_limit => 50) f where f.id = vltest.v('zone_unv2')),
    '對照：沒改的待驗證攤販集中區，find_venues 預設照樣列出';
end
$$;
reset role;

rollback;
\o
