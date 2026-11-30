-- =====================================================================
-- 測試 15：private schema 隔離、行政區邊界、healthcheck、系統設定、county_interest、資料來源授權欄位
--   - anon / authenticated 對 private schema 內任何表/序列/函式都沒有權限（逐一檢查 pg_class / pg_proc）
--   - public.counties / districts 不再有 boundary 欄位；邊界在 private.admin_area_boundaries
--   - healthcheck() anon 可呼叫、唯讀、回傳 {now, counties}
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- private schema：權限逐一檢查（以 postgres 身分查目錄）
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_role text;
  v_tables int := 0;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    assert not has_schema_privilege(v_role, 'private', 'usage'), v_role || ' 不可使用 private schema';
    assert not has_schema_privilege(v_role, 'private', 'create'), v_role || ' 不可在 private 建物件';

    for r in
      select c.oid, c.relname, c.relkind
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'private' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    loop
      if r.relkind = 'S' then
        assert not has_sequence_privilege(v_role, r.oid, 'usage, select, update'),
          format('%s 不應有序列 private.%s 的權限', v_role, r.relname);
      else
        v_tables := v_tables + 1;
        assert not has_table_privilege(v_role, r.oid, 'select'),
          format('%s 不應能 SELECT private.%s', v_role, r.relname);
        assert not has_table_privilege(v_role, r.oid, 'insert, update, delete, truncate, references, trigger'),
          format('%s 不應能寫入 private.%s', v_role, r.relname);
      end if;
    end loop;

    for r in
      select p.oid::regprocedure::text as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private'
    loop
      assert not has_function_privilege(v_role, r.sig, 'execute'),
        format('%s 不應能執行 %s', v_role, r.sig);
    end loop;
  end loop;

  -- 預期在 private 的 6 張表（每個角色各算一次）
  assert v_tables >= 2 * 6, 'private 表數量不足：' || v_tables;
  assert (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'private' and c.relkind = 'r'
            and c.relname in ('user_roles', 'audit_log', 'import_batches', 'import_rows', 'app_settings',
                              'admin_area_boundaries')) = 6, 'private 應有 6 張指定的表';
  -- private 表也開 RLS（縱深防禦）
  assert not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                     where n.nspname = 'private' and c.relkind = 'r' and not c.relrowsecurity),
    'private 表都應開 RLS';
end
$$;

-- 實際以 anon / authenticated 身分讀每一張 private 表都要被拒（42501）
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  t text;
begin
  foreach t in array array['user_roles', 'audit_log', 'import_batches', 'import_rows', 'app_settings',
                           'admin_area_boundaries'] loop
    perform vltest.expect_error(format('select * from private.%I limit 1', t), '42501', 'anon 讀 private.' || t);
  end loop;
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  t text;
begin
  -- 即使是已完成 MFA 的 admin，經 API（authenticated 角色）也碰不到 private 表
  foreach t in array array['user_roles', 'audit_log', 'import_batches', 'import_rows', 'app_settings',
                           'admin_area_boundaries'] loop
    perform vltest.expect_error(format('select * from private.%I limit 1', t), '42501', 'authenticated 讀 private.' || t);
  end loop;
  perform vltest.expect_error(
    $q$insert into private.user_roles (user_id, role) values ('aaaaaaaa-0000-4000-8000-000000000003', 'admin')$q$,
    '42501', '不能經 API 自封 admin');
  perform vltest.expect_error($q$select private.point_in_taiwan(120.7, 24.1)$q$, '42501', '不能呼叫 private 函式');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 行政區：public 表沒有邊界欄位；邊界在 private 且完整；代表點都在自己的區界內
-- ---------------------------------------------------------------------
do $$
declare
  v_bad text;
begin
  assert not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name in ('counties', 'districts')
                       and column_name = 'boundary'), 'public.counties/districts 不應有 boundary 欄位';
  -- public 的任何表/視圖都不應暴露多邊形（MultiPolygon/Polygon）欄位
  select string_agg(format('%s.%s', c.relname, a.attname), ', ') into v_bad
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'v', 'm') and a.attnum > 0 and not a.attisdropped
    and (a.attname = 'boundary' or format_type(a.atttypid, a.atttypmod) ilike '%polygon%');
  assert v_bad is null, 'public 不應有邊界欄位：' || coalesce(v_bad, '');

  assert (select count(*) from private.admin_area_boundaries where level = 'county') = 22, '縣市邊界 22';
  assert (select count(*) from private.admin_area_boundaries where level = 'district') = 368, '鄉鎮市區邊界 368';
  assert not exists (select 1 from public.districts d
                     where not exists (select 1 from private.admin_area_boundaries b
                                       where b.code = d.code and b.level = 'district')), '每個區都有邊界';
  assert not exists (select 1 from public.counties c
                     where not exists (select 1 from private.admin_area_boundaries b
                                       where b.code = c.code and b.level = 'county')), '每個縣市都有邊界';
  assert exists (select 1 from pg_indexes where schemaname = 'private' and tablename = 'admin_area_boundaries'
                 and indexdef ilike '%using gist (boundary)%'), '邊界有 GIST 索引';

  select string_agg(d.code || d.name, ', ') into v_bad
  from public.districts d
  join private.admin_area_boundaries b on b.code = d.code
  where not extensions.st_covers(b.boundary, d.centroid::extensions.geometry);
  assert v_bad is null, '區代表點應在自己的區界內：' || coalesce(v_bad, '');
  select string_agg(c.code || c.name, ', ') into v_bad
  from public.counties c
  join private.admin_area_boundaries b on b.code = c.code
  where not extensions.st_covers(b.boundary, c.centroid::extensions.geometry);
  assert v_bad is null, '縣市代表點應在自己的縣市界內：' || coalesce(v_bad, '');

  -- 臺灣範圍判定（private 邊界、1 公里緩衝）
  assert private.point_in_taiwan(120.69903, 24.13833), '臺中東區在臺灣';
  assert private.point_in_taiwan(118.37736, 24.46128), '金門在臺灣';
  assert private.point_in_taiwan(119.95, 26.16), '馬祖附近在臺灣';
  assert not private.point_in_taiwan(119.9, 24.0), '臺灣海峽中央不在臺灣';
  assert not private.point_in_taiwan(121.0, 22.0), '粗框內的外海不在臺灣';
  assert not private.point_in_taiwan(117.0, 24.0), '粗框外';
  assert not private.point_in_taiwan(null, 24.0), 'null 座標';
end
$$;

-- 緩衝：梧棲海岸線外 500 m → 1 公里內算臺灣；外 3 公里 → 不算
do $$
declare
  v_coast extensions.geography;
  v_500 extensions.geometry;
  v_3k extensions.geometry;
begin
  select extensions.st_closestpoint(b.boundary, extensions.st_setsrid(extensions.st_makepoint(120.40, 24.27), 4326))::extensions.geography
    into v_coast
  from private.admin_area_boundaries b where b.code = '66000140';
  v_500 := extensions.st_project(v_coast, 500, radians(270))::extensions.geometry;
  v_3k := extensions.st_project(v_coast, 3000, radians(270))::extensions.geometry;
  assert private.point_in_taiwan(extensions.st_x(v_500), extensions.st_y(v_500), 1000), '岸外 500 m 在 1 km 緩衝內';
  assert not private.point_in_taiwan(extensions.st_x(v_3k), extensions.st_y(v_3k), 1000), '岸外 3 km 不在 1 km 緩衝內';
end
$$;

-- ---------------------------------------------------------------------
-- 系統設定預設值
-- ---------------------------------------------------------------------
do $$
begin
  assert (select value from private.app_settings where key = 'admin_require_mfa') = 'true'::jsonb, 'admin_require_mfa 預設 true';
  assert (select value ->> 'per_hour' from private.app_settings where key = 'submission_limits') = '10', '每小時 10 筆';
  assert (select value ->> 'per_day' from private.app_settings where key = 'submission_limits') = '30', '每天 30 筆';
  assert (select value ->> 'max_pending' from private.app_settings where key = 'submission_limits') = '500', '全站待審上限 500';
  assert (select value ->> 'max_pending_per_user' from private.app_settings where key = 'submission_limits') = '5', '每人待審上限 5';
  assert (select value ->> 'per_county_per_10min' from private.app_settings where key = 'county_interest_limits') = '10000',
    '縣市意願只有安全天花板 10,000 / 10 分鐘';
  assert (select value from private.app_settings where key = 'report_limits') = '{"per_hour":10,"per_day":30}'::jsonb, '檢舉限流';
  assert (select value from private.app_settings where key = 'photo_limits') = '{"per_day":20,"max_pending_objects":50}'::jsonb, '照片限流';
  assert private.setting_int('submission_limits', 'per_hour', 99) = 10, 'setting_int 讀設定';
  assert private.setting_int('no_such_key', 'x', 7) = 7, 'setting_int 預設值';
end
$$;

-- ---------------------------------------------------------------------
-- healthcheck：anon 可呼叫、SECURITY DEFINER、STABLE、回傳 {now, counties}
-- ---------------------------------------------------------------------
do $$
begin
  assert (select prosecdef and provolatile = 's' from pg_proc where oid = 'public.healthcheck()'::regprocedure),
    'healthcheck 應為 SECURITY DEFINER + STABLE（唯讀）';
end
$$;
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  v jsonb := public.healthcheck();
begin
  assert (select array_agg(k order by k) from jsonb_object_keys(v) k) = array['counties', 'now'], '鍵只有 now / counties：' || v::text;
  assert (v ->> 'counties')::int = 22, 'counties = 22';
  assert abs(extract(epoch from (v ->> 'now')::timestamptz - now())) < 60, 'now 為伺服器時間';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- data_sources 授權欄位預設保守
-- ---------------------------------------------------------------------
do $$
declare
  v_id uuid;
begin
  insert into public.data_sources (kind, title) values ('other', '測試來源') returning id into v_id;
  assert (select not may_redistribute and not may_rehost_media from public.data_sources where id = v_id),
    'may_redistribute / may_rehost_media 預設 false';
end
$$;

-- ---------------------------------------------------------------------
-- county_interest：anon 只能新增、不能讀；同縣市同 client_hash 一筆；限流
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  insert into public.county_interest (county_code, client_hash) values ('63000', 'abcdef0123456789abcdef0123456789');
  insert into public.county_interest (county_code, client_hash) values ('64000', 'abcdef0123456789abcdef0123456789');
  perform vltest.expect_error(
    $q$insert into public.county_interest (county_code, client_hash) values ('63000', 'abcdef0123456789abcdef0123456789')$q$,
    '23505', '同縣市同 client_hash 只能一筆');
  -- 不指定衝突目標的 on conflict do nothing 可用；指定衝突欄位（PostgREST upsert 的做法）需要 SELECT 權限，
  -- anon 刻意沒有 → App 請用一般 insert，把 23505（HTTP 409）視為「已登記過」
  insert into public.county_interest (county_code, client_hash) values ('63000', 'abcdef0123456789abcdef0123456789')
    on conflict do nothing;
  perform vltest.expect_error(
    $q$insert into public.county_interest (county_code, client_hash) values ('63000', 'abcdef0123456789abcdef0123456789')
       on conflict (county_code, client_hash) do nothing$q$, '42501', 'upsert（指定衝突欄位）需要 SELECT，anon 沒有');
  perform vltest.expect_error($q$select * from public.county_interest$q$, '42501', 'anon 不能讀');
  perform vltest.expect_error($q$select count(*) from public.county_interest$q$, '42501', 'anon 不能計數');
  perform vltest.expect_error(
    $q$insert into public.county_interest (county_code, client_hash) values ('63000', 'short')$q$, '23514', 'client_hash 太短');
  perform vltest.expect_error(
    $q$insert into public.county_interest (county_code, client_hash) values ('63000', 'has space in it 1234567')$q$, '23514', 'client_hash 字元');
  perform vltest.expect_error(
    $q$insert into public.county_interest (county_code, client_hash) values ('99999', 'abcdef0123456789abcdef0123456780')$q$, '23503', '不存在的縣市');
  perform vltest.expect_error(
    $q$insert into public.county_interest (county_code, client_hash, created_at) values ('63000', 'abcdef0123456789abcdef0123456781', now() - interval '1 year')$q$,
    '42501', '不能自訂 created_at');
end
$$;
reset role;

-- 一般使用者也不能讀；admin（aal2）可讀
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
begin
  insert into public.county_interest (county_code, client_hash) values ('66000', 'user1user1user1user1user1');
  assert (select count(*) from public.county_interest) = 0, '一般使用者讀不到（RLS 0 列）';
end
$$;
reset role;
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert (select count(*) from public.county_interest) = 3, 'admin 看得到全部 3 筆';
end
$$;
reset role;

-- 證據（DoS）：攻擊者用 100 個自訂 client_hash 灌票後，真實使用者仍可登記（不再有每縣市 100 筆的硬上限）
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  insert into public.county_interest (county_code, client_hash)
  select '66000', md5('attacker' || g) from generate_series(1, 150) g;
  insert into public.county_interest (county_code, client_hash) values ('66000', 'legitDeviceHash_0001');
end
$$;
reset role;

-- 併發安全：計數前取得該縣市的 advisory lock（證據：3 個併發連線各 100 筆曾超過上限）
do $$ begin assert not vltest.holds_advisory_lock('vl_ci:10017'), '登記前沒有 10017 的鎖'; end $$;
select set_config('request.jwt.claims', '', true);
set local role anon;
insert into public.county_interest (county_code, client_hash) values ('10017', 'lockcheck-000000001');
reset role;
do $$ begin assert vltest.holds_advisory_lock('vl_ci:10017'), '登記後持有該縣市的 advisory lock'; end $$;

-- 安全天花板仍有效：同縣市 10 分鐘內超過上限 → PT429（以設定調低上限測試）
update private.app_settings set value = '{"per_county_per_10min":3}' where key = 'county_interest_limits';
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  insert into public.county_interest (county_code, client_hash) values ('10002', 'throttle-0000000001');
  insert into public.county_interest (county_code, client_hash) values ('10002', 'throttle-0000000002');
  insert into public.county_interest (county_code, client_hash) values ('10002', 'throttle-0000000003');
  perform vltest.expect_error(
    $q$insert into public.county_interest (county_code, client_hash) values ('10002', 'throttle-0000000004')$q$,
    'PT429', '同縣市 10 分鐘內第 4 筆應被限流');
  -- 其他縣市不受影響
  insert into public.county_interest (county_code, client_hash) values ('10005', 'throttle-0000000004');
end
$$;
reset role;

rollback;
\o
