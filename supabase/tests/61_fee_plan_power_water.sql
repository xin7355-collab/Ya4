-- =====================================================================
-- 測試 61：攤位費方案的「有沒有電、有沒有水、限制」（20261203000003）
--   - 結構：三欄型別、可為 null、沒有預設值（舊資料＝未知）；restrictions 的 CHECK
--   - 權限：anon / authenticated 讀得到三欄（欄位層級授權），整表 select 仍不開放；
--     匯入函式換掉後權限與屬性不變；import_allowed_keys 不對外
--   - restrictions：500 字可以、501 字拒絕；空字串、只有空白（含全形空白、tab、換行、不換行空白）拒絕；null 可以
--   - 改價（關閉舊期間＋新增一列）：舊列三欄原樣保留，新列可沿用或改值；不關舊期間就新增 → 期間重疊被擋
--   - CSV 匯入：攤位費批次接受三個鍵（JSON 布林、'true'/'false' 字串，PostgreSQL 的 yes／no、1／0 也收）；沒給 → null；
--     超過 500 字、看不懂的布林值、空字串（CSV 空白格要在 App 端略過）、不支援的鍵 → 只有該列錯誤，其他列照常；
--     舊的鍵照常可用
--   - 投稿：三欄刻意不在白名單（approve_submission 核准時會把整列的可信度改成 community_reported、
--     確認時間改成現在，只回報「有電」就會讓舊租金看起來剛確認過）→ 投稿這三欄 22023；其他欄位照常可投稿
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）
create function vltest.fvid() returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = '水電測試市場'
$$;
create function vltest.fsrc() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '水電測試來源'
$$;
-- 依方案名稱讀整列（繞過 RLS 與欄位權限，只用來檢查結果）
create function vltest.plan_row(p_label text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(p) from public.stall_fee_plans p where p.plan_label = p_label and p.deleted_at is null
$$;
grant execute on all functions in schema vltest to anon, authenticated;

insert into public.data_sources (kind, title) values ('field_visit', '水電測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, verification_level, verified_at)
values ('水電測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', 'staff_verified', now());

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  c text;
  v_keys constant regprocedure := 'private.import_allowed_keys(text)'::regprocedure;
  v_apply constant regprocedure := 'public.admin_apply_import_batch(uuid,integer)'::regprocedure;
begin
  assert (select data_type from information_schema.columns
          where table_schema = 'public' and table_name = 'stall_fee_plans' and column_name = 'power_available') = 'boolean',
    'power_available 是 boolean';
  assert (select data_type from information_schema.columns
          where table_schema = 'public' and table_name = 'stall_fee_plans' and column_name = 'water_available') = 'boolean',
    'water_available 是 boolean';
  assert (select data_type from information_schema.columns
          where table_schema = 'public' and table_name = 'stall_fee_plans' and column_name = 'restrictions') = 'text',
    'restrictions 是 text';
  assert (select pg_catalog.count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'stall_fee_plans'
            and column_name in ('power_available', 'water_available', 'restrictions')
            and is_nullable = 'YES' and column_default is null) = 3,
    '三欄可為 null、沒有預設值（舊資料是「未知」，不會被當成「沒有」）';
  assert exists (select 1 from pg_constraint
                 where conname = 'stall_fee_plans_restrictions_chk' and conrelid = 'public.stall_fee_plans'::regclass),
    'restrictions 有 CHECK';
  assert (select pg_catalog.count(*) from public.stall_fee_plans
          where power_available is not null or water_available is not null or restrictions is not null) = 0,
    '既有方案（示意資料）三欄都是未知';

  foreach c in array array['power_available', 'water_available', 'restrictions'] loop
    assert has_column_privilege('anon', 'public.stall_fee_plans', c, 'select'), 'anon 可讀 ' || c;
    assert has_column_privilege('authenticated', 'public.stall_fee_plans', c, 'select'), 'authenticated 可讀 ' || c;
    assert not has_column_privilege('anon', 'public.stall_fee_plans', c, 'update'), 'anon 不可改 ' || c;
    assert not has_column_privilege('anon', 'public.stall_fee_plans', c, 'insert'), 'anon 不可新增 ' || c;
  end loop;
  assert not has_table_privilege('anon', 'public.stall_fee_plans', 'select'), 'anon 仍然沒有整表 select';
  assert not has_table_privilege('authenticated', 'public.stall_fee_plans', 'select'), 'authenticated 仍然沒有整表 select';
  assert not has_column_privilege('anon', 'public.stall_fee_plans', 'created_by', 'select'), '內部欄位仍讀不到';

  -- 匯入函式：create or replace 後屬性與權限不變
  assert (select p.prosecdef from pg_proc p where p.oid = v_apply), 'admin_apply_import_batch 仍是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_apply), 'admin_apply_import_batch 固定 search_path';
  assert not has_function_privilege('anon', v_apply, 'execute'), 'anon 仍不可匯入';
  assert has_function_privilege('authenticated', v_apply, 'execute'), 'authenticated 可呼叫（函式內檢查管理員）';

  -- 可用鍵清單
  assert (select p.provolatile = 'i' from pg_proc p where p.oid = v_keys), 'import_allowed_keys 是 immutable';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_keys), 'import_allowed_keys 固定 search_path';
  assert not has_function_privilege('anon', v_keys, 'execute'), 'anon 不可直接呼叫 import_allowed_keys';
  assert not has_function_privilege('authenticated', v_keys, 'execute'), 'authenticated 不可直接呼叫 import_allowed_keys';
  assert private.import_allowed_keys('stall_fee_plans') @> array['power_available', 'water_available', 'restrictions'],
    '攤位費批次接受三個新鍵';
  assert pg_catalog.cardinality(private.import_allowed_keys('stall_fee_plans')) = 17, '攤位費批次：原本 14 個鍵＋3';
  assert pg_catalog.cardinality(private.import_allowed_keys('venues')) = 18, '場地批次的鍵不變';
  assert pg_catalog.cardinality(private.import_allowed_keys('venue_sessions')) = 11, '時段批次的鍵不變';
  assert not (private.import_allowed_keys('venue_sessions') && array['power_available', 'water_available', 'restrictions']),
    '時段批次不接受這三個鍵';
  assert private.import_allowed_keys('photos') is null, '不支援的批次類型 → null';

  -- 投稿白名單：刻意不加（見檔頭）
  assert (select pg_catalog.count(*) from public.submission_field_whitelist
          where target_table = 'stall_fee_plans' and field in ('power_available', 'water_available', 'restrictions')) = 0,
    '三欄不在投稿白名單';
  assert (select pg_catalog.count(*) from public.submission_field_whitelist) = 44, '白名單其他列不變（44 列）';
end
$$;

-- ---------------------------------------------------------------------
-- restrictions 長度與空白
-- ---------------------------------------------------------------------
do $$
begin
  insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
  values (vltest.fvid(), '長度 500', vltest.fsrc(), pg_catalog.repeat('火', 500));
  assert pg_catalog.char_length(vltest.plan_row('長度 500') ->> 'restrictions') = 500, '剛好 500 字可以';

  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '長度 501', %L, pg_catalog.repeat('火', 501))$q$, vltest.fvid(), vltest.fsrc()), '23514', '501 字被拒');
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '空字串', %L, '')$q$, vltest.fvid(), vltest.fsrc()), '23514', '空字串被拒（沒有就留 null）');
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '只有空白', %L, '   ')$q$, vltest.fvid(), vltest.fsrc()), '23514', '只有空白被拒');
  -- 預設的 btrim 只去半形空白；iPhone 注音常打出全形空白，也要當成沒有內容
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '空白 1', %L, E'\u3000')$q$, vltest.fvid(), vltest.fsrc()), '23514', '只有全形空白被拒');
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '空白 2', %L, E'\t')$q$, vltest.fvid(), vltest.fsrc()), '23514', '只有 tab 被拒');
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '空白 3', %L, E'\n\r\n')$q$, vltest.fvid(), vltest.fsrc()), '23514', '只有換行被拒');
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '空白 4', %L, E'\u00a0')$q$, vltest.fvid(), vltest.fsrc()), '23514', '只有不換行空白被拒');
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
       values (%L, '空白 5', %L, E' \u3000\t\ufeff')$q$, vltest.fvid(), vltest.fsrc()), '23514', '混合空白被拒');
  -- 有內容、前後帶全形空白：CHECK 只擋「只有空白」，不改內容（去空白由寫入端負責）
  insert into public.stall_fee_plans (venue_id, plan_label, source_id, restrictions)
  values (vltest.fvid(), '前後全形空白', vltest.fsrc(), '　不可用明火　');
  assert vltest.plan_row('前後全形空白') ->> 'restrictions' = '　不可用明火　', '有內容就收，原樣保存';
  perform vltest.expect_error(pg_catalog.format(
    $q$update public.stall_fee_plans set restrictions = pg_catalog.repeat('火', 501) where venue_id = %L$q$, vltest.fvid()),
    '23514', '改成 501 字也被拒');

  insert into public.stall_fee_plans (venue_id, plan_label, source_id) values (vltest.fvid(), '沒有限制', vltest.fsrc());
  assert (vltest.plan_row('沒有限制') -> 'restrictions') = 'null'::jsonb, 'null 可以';
  assert (vltest.plan_row('沒有限制') -> 'power_available') = 'null'::jsonb, '沒給有沒有電 → 未知（null），不是 false';
end
$$;

-- ---------------------------------------------------------------------
-- 改價（管理員）：關閉舊期間＋新增一列；舊列三欄保留
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_old uuid;
  v_new uuid;
begin
  insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id, verification_level, verified_at,
                                      power_available, water_available, restrictions)
  values (vltest.fvid(), '改價測試', daterange(public.taipei_today() - 100, null), vltest.fsrc(), 'staff_verified',
          now() - interval '100 days', true, false, '不可用明火')
  returning id into v_old;
  insert into public.stall_fee_components (plan_id, component, amount_min, unit) values (v_old, 'rent', 3000, 'per_month');

  -- 不關舊期間就新增同名方案 → 期間重疊（EXCLUDE）
  perform vltest.expect_error(pg_catalog.format(
    $q$insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
       values (%L, '改價測試', daterange(public.taipei_today(), null), %L)$q$, vltest.fvid(), vltest.fsrc()),
    '23P01', '沒關閉舊期間不能新增');

  -- 改價：舊方案到今天為止（不含），新方案今天開始；有沒有水與限制沿用，電改成沒有
  update public.stall_fee_plans
     set valid_during = daterange(lower(valid_during), public.taipei_today())
   where id = v_old;
  insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id, verification_level, verified_at,
                                      power_available, water_available, restrictions)
  select p.venue_id, p.plan_label, daterange(public.taipei_today(), null), p.source_id, 'staff_verified', now(),
         false, p.water_available, p.restrictions
  from public.stall_fee_plans p where p.id = v_old
  returning id into v_new;
  insert into public.stall_fee_components (plan_id, component, amount_min, unit) values (v_new, 'rent', 3500, 'per_month');

  assert (select p.power_available from public.stall_fee_plans p where p.id = v_old) is true, '舊方案仍是有電';
  assert (select p.water_available from public.stall_fee_plans p where p.id = v_old) is false, '舊方案仍是沒有水';
  assert (select p.restrictions from public.stall_fee_plans p where p.id = v_old) = '不可用明火', '舊方案的限制保留';
  assert (select upper(p.valid_during) from public.stall_fee_plans p where p.id = v_old) = public.taipei_today(),
    '舊方案到今天為止';
  assert (select p.version from public.stall_fee_plans p where p.id = v_old) = 2, '舊方案只改了期間（版本 +1）';
  assert (select p.power_available from public.stall_fee_plans p where p.id = v_new) is false, '新方案改成沒有電';
  assert (select p.water_available from public.stall_fee_plans p where p.id = v_new) is false, '新方案沿用有沒有水';
  assert (select p.restrictions from public.stall_fee_plans p where p.id = v_new) = '不可用明火', '新方案沿用限制';
  assert (select pg_catalog.count(*) from public.stall_fee_plans p
          where p.venue_id = vltest.fvid() and p.plan_label = '改價測試' and p.deleted_at is null) = 2,
    '舊方案保留（歷史），新舊兩列並存';
end
$$;
reset role;

-- anon 讀得到三欄（已發佈場地的方案）
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.stall_fee_plans p
          where p.venue_id = vltest.fvid() and p.plan_label = '改價測試' and p.power_available is false
            and p.water_available is false and p.restrictions = '不可用明火'
            and (pg_catalog.upper_inf(p.valid_during))) = 1,
    'anon 讀得到新方案的三欄';
  assert (select pg_catalog.count(*) from public.stall_fee_plans p
          where p.venue_id = vltest.fvid() and p.plan_label = '改價測試' and p.power_available is true) = 1,
    'anon 也讀得到舊方案的三欄（歷史）';
  perform vltest.expect_error('select created_by from public.stall_fee_plans limit 1', '42501', 'anon 仍讀不到 created_by');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- CSV 匯入（管理員）：攤位費批次接受三個鍵
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_b uuid;
  v_res jsonb;
begin
  v_b := public.admin_create_import_batch('stall_fee_plans', vltest.fsrc(), '攤位費.csv');
  perform set_config('vltest.fee_batch', v_b::text, true);
  assert public.admin_import_rows(v_b, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('row_no', 1, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入有電', 'power_available', true, 'water_available', false,
      'restrictions', '限非食品', 'verification_level', 'staff_verified',
      'components', '[{"component":"rent","amount_min":500,"unit":"per_operating_day"}]'::jsonb)),
    pg_catalog.jsonb_build_object('row_no', 2, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入字串布林', 'power_available', 'false', 'water_available', 'true')),
    pg_catalog.jsonb_build_object('row_no', 3, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入沒給', 'note', '水電另計', '_備註', '欄位名稱前加底線會被忽略')),
    pg_catalog.jsonb_build_object('row_no', 4, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入太長', 'restrictions', pg_catalog.repeat('長', 501))),
    pg_catalog.jsonb_build_object('row_no', 5, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入看不懂', 'power_available', '有')),
    pg_catalog.jsonb_build_object('row_no', 6, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入未知鍵', 'has_power', true)),
    -- CSV 的空白格要在 App 端略過（不送這個鍵）：送空字串不會變成「未知」，而是錯誤列
    pg_catalog.jsonb_build_object('row_no', 7, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入空白限制', 'restrictions', '')),
    pg_catalog.jsonb_build_object('row_no', 8, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入空白布林', 'power_available', '')),
    -- PostgreSQL 的布林寫法（yes／no、1／0、t／f）也收（DATABASE.md §6.7 有寫）
    pg_catalog.jsonb_build_object('row_no', 9, 'raw', pg_catalog.jsonb_build_object(
      'venue_id', vltest.fvid(), 'plan_label', '匯入其他寫法', 'power_available', 'yes', 'water_available', '0'))
  )) = 9, '寫入 9 列';

  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'applied')::int = 4, '4 列成功：' || v_res::text;
  assert (v_res ->> 'errors')::int = 5, '5 列錯誤：' || v_res::text;
  assert (v_res ->> 'remaining')::int = 0, '全部處理完';
  assert v_res ->> 'batch_status' = 'applied', '有成功列 → applied';

  assert (vltest.plan_row('匯入有電') ->> 'power_available')::boolean is true, '匯入：有電';
  assert (vltest.plan_row('匯入有電') ->> 'water_available')::boolean is false, '匯入：沒有水';
  assert vltest.plan_row('匯入有電') ->> 'restrictions' = '限非食品', '匯入：限制';
  assert vltest.plan_row('匯入有電') ->> 'source_id' = vltest.fsrc()::text, '匯入：來源是批次來源';
  assert (select pg_catalog.count(*) from public.stall_fee_components c
          where c.plan_id = (vltest.plan_row('匯入有電') ->> 'id')::uuid) = 1, '匯入：組成一起建立';
  assert (vltest.plan_row('匯入字串布林') ->> 'power_available')::boolean is false, '字串 false 也看得懂';
  assert (vltest.plan_row('匯入字串布林') ->> 'water_available')::boolean is true, '字串 true 也看得懂';
  assert vltest.plan_row('匯入沒給') -> 'power_available' = 'null'::jsonb, '沒給 → 未知';
  assert vltest.plan_row('匯入沒給') -> 'water_available' = 'null'::jsonb, '沒給 → 未知（水）';
  assert vltest.plan_row('匯入沒給') -> 'restrictions' = 'null'::jsonb, '沒給 → 沒有限制說明';
  assert vltest.plan_row('匯入沒給') ->> 'note' = '水電另計', '舊的鍵照常可用';
  assert vltest.plan_row('匯入太長') is null, '超過 500 字的列沒有建立';
  assert vltest.plan_row('匯入看不懂') is null, '看不懂的布林值沒有建立';
  assert vltest.plan_row('匯入未知鍵') is null, '不支援的鍵沒有建立';
  assert vltest.plan_row('匯入空白限制') is null, '限制給空字串的列沒有建立';
  assert vltest.plan_row('匯入空白布林') is null, '有沒有電給空字串的列沒有建立';
  assert (vltest.plan_row('匯入其他寫法') ->> 'power_available')::boolean is true, 'yes → 有電';
  assert (vltest.plan_row('匯入其他寫法') ->> 'water_available')::boolean is false, '0 → 沒有水';
end
$$;
reset role;

do $$
declare
  v_b uuid := current_setting('vltest.fee_batch')::uuid;
begin
  assert (select r.error from private.import_rows r where r.batch_id = v_b and r.row_no = 4)
           like '%stall_fee_plans_restrictions_chk%', '超過 500 字：錯誤寫明是限制欄位';
  assert (select r.error from private.import_rows r where r.batch_id = v_b and r.row_no = 5) like '%boolean%',
    '看不懂的布林值：錯誤寫明型別';
  assert (select r.error from private.import_rows r where r.batch_id = v_b and r.row_no = 6) = '不支援的欄位：has_power',
    '不支援的鍵：錯誤寫明欄位';
  assert (select r.error from private.import_rows r where r.batch_id = v_b and r.row_no = 7)
           like '%stall_fee_plans_restrictions_chk%', '限制空字串：錯誤寫明是限制欄位';
  assert (select r.error from private.import_rows r where r.batch_id = v_b and r.row_no = 8) like '%boolean%',
    '有沒有電空字串：錯誤寫明型別';
  assert (select pg_catalog.count(*) from private.import_rows r
          where r.batch_id = v_b and r.row_no in (1, 2, 3, 9) and r.applied_at is not null and r.error is null) = 4,
    '成功列標記已處理';
end
$$;

-- ---------------------------------------------------------------------
-- 投稿：三欄不在白名單 → 22023；其他欄位照常可投稿（只是寫進投稿，核准前不改方案）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
declare
  v_plan uuid;
  v_ver int;
  k text;
  v_patch jsonb;
  v_msg text;
begin
  select p.id, p.version into v_plan, v_ver from public.stall_fee_plans p where p.plan_label = '匯入沒給';
  -- 第 4 個：混在白名單欄位（note）裡也一樣整筆被拒，不會只套用一部分
  foreach v_patch in array array[
    '{"power_available":true}', '{"water_available":false}', '{"restrictions":"不可用明火"}',
    '{"note":"水電另計","power_available":true}']::jsonb[] loop
    k := (select pg_catalog.min(x) from pg_catalog.jsonb_object_keys(v_patch) as x where x <> 'note');
    begin
      insert into public.submissions (target_table, target_id, op, base_version, patch)
      values ('stall_fee_plans', v_plan, 'update', v_ver, v_patch);
      raise exception 'TEST FAIL: 投稿 % 應該被拒', v_patch;
    exception when sqlstate '22023' then
      get stacked diagnostics v_msg = message_text;
      -- 錯誤碼 22023 還有別的原因（例：布林值看不懂），要確認是白名單擋的、而且只點名這一欄
      assert v_msg = '不允許投稿修改的欄位（stall_fee_plans）：' || k, '投稿 ' || v_patch::text || ' 被白名單擋：' || v_msg;
    end;
  end loop;

  insert into public.submissions (target_table, target_id, op, base_version, patch)
  values ('stall_fee_plans', v_plan, 'update', v_ver, '{"note":"水電另計，夏天加收"}');
  assert vltest.plan_row('匯入沒給') ->> 'note' = '水電另計', '投稿只是寫進投稿，方案在核准前不變';
end
$$;
reset role;

rollback;
\o
