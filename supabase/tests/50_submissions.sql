-- =====================================================================
-- 測試 50：投稿流程
--   伺服器強制欄位、白名單、去重、patch ≤ 16 KB、evidence_url 只收 https 且 ≤ 2,048 字、
--   座標須在臺灣（private 邊界 1 公里內）、目標必須公開（草稿不可當存在探測器、不能藉投稿發佈草稿）、
--   限流（1 小時 10 筆 / 24 小時 30 筆 / 每人待審 5 筆）、全站待審 ≥ 500 暫停收件、限流 advisory lock、
--   approve_submission（套用、版本 +1、稽核、衝突、legal_basis / 可信度 override 只限 admin、
--   不能審核自己的投稿、目標草稿/刪除時拒絕）、reject_submission、新增場地投稿、
--   審核欄位（reviewer_id / reviewed_at）由 trigger 寫入、狀態變更有稽核
--   錯誤碼：PT404 找不到、PT409 狀態不允許、PT429 限流（PostgREST 轉成同號 HTTP）
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 一般使用者投稿：白名單 / 驗證 / 去重
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;

do $$
declare
  v_ver int := (select version from public.venues where id = 'de000001-0000-4000-a000-000000000001');
  v_id uuid;
begin
  insert into public.submissions (target_table, target_id, op, base_version, patch, evidence_url, note)
  values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', v_ver,
          '{"description":"投稿更新的描述","address":"臺中市東區（投稿地址）"}', 'https://example.com/evidence', '現場看到的')
  returning id into v_id;
  perform set_config('vltest.first_sub', v_id::text, true);
  assert (select status from public.submissions where id = v_id) = 'pending', '狀態為 pending';
  assert (select submitter_id from public.submissions where id = v_id) = vltest.user1_id(), 'submitter_id = 自己';
  perform vltest.expect_error(format('select dedupe_key from public.submissions where id = %L', v_id), '42501',
    'dedupe_key 是內部欄位');

  -- 去重：同樣內容的 pending 投稿不能重複
  perform vltest.expect_error(
    format($q$insert into public.submissions (target_table, target_id, op, base_version, patch)
              values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', %s,
                      '{"description":"投稿更新的描述","address":"臺中市東區（投稿地址）"}')$q$, v_ver),
    '23505', '重複的 pending 投稿');

  -- 白名單：未知或敏感欄位一律拒絕
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"hacker_field":1}')$q$,
    '22023', '未知欄位');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"verification_level":"official_confirmed"}')$q$,
    '22023', '不能投稿修改可信度');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"is_demo":false}')$q$,
    '22023', '不能投稿修改 is_demo');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venue_sessions', 'de000002-0000-4000-a000-000000000001', 'update', 1, '{"venue_id":"de000001-0000-4000-a000-000000000002"}')$q$,
    '22023', '修改時不能改 venue_id');

  -- 型別與規則
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"venue_kind":"spaceport"}')$q$,
    '22023', '列舉值錯誤');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venue_sessions', 'de000002-0000-4000-a000-000000000001', 'update', 1, '{"recurrence":{"kind":"weekly","byday":[9]}}')$q$,
    '22023', 'recurrence 錯誤');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"lng":120.7}')$q$,
    '22023', '只有 lng 沒有 lat');
  -- 網址欄位只收 https（投稿時就以 22023 擋下，不等核准時才撞 CHECK）
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"website_url":"http://example.com"}')$q$,
    '22023', 'website_url 必須 https');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('recruitments', 'de000005-0000-4000-a000-000000000001', 'update', 1, '{"apply_url":"javascript:alert(1)"}')$q$,
    '22023', 'apply_url 必須 https');

  -- 座標必須在臺灣（任一縣市界 1 公里內，用 private 邊界判斷）
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"lng":119.9,"lat":24.0}')$q$,
    '22023', '臺灣海峽中央（粗框內但不在任何縣市 1 公里內）');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"lng":139.69,"lat":35.68}')$q$,
    '22023', '東京');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, op, patch)
       values ('venues', 'create', '{"name":"海上市集","venue_kind":"other","lng":121.0,"lat":22.0}')$q$,
    '22023', '新增場地座標在外海');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"lng":"120.7","lat":"24.1"}')$q$,
    '22023', '座標必須是數字');

  -- patch 大小上限 16 KB（pg_column_size）
  perform vltest.expect_error(
    format($q$insert into public.submissions (target_table, target_id, op, base_version, patch)
              values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, %L::jsonb)$q$,
           jsonb_build_object('description', repeat('攤', 6000))),
    '22023', 'patch 超過 16 KB（約 18 KB）');
  -- 略低於上限可以
  insert into public.submissions (target_table, target_id, op, base_version, patch)
  values ('venues', 'de000001-0000-4000-a000-000000000002', 'update', 1,
          jsonb_build_object('description', repeat('攤', 5000)));
  assert (select octet_length(patch ->> 'description') from public.submissions
          where target_id = 'de000001-0000-4000-a000-000000000002' and submitter_id = vltest.user1_id()) = 15000,
    '約 15 KB 的 patch 可以送出';
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"status":"draft"}')$q$,
    '22023', '不能把場地改成草稿');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', '{"description":"x"}')$q$,
    '22023', 'update 需要 base_version');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, op, patch) values ('venues', 'create', '{"name":"缺座標"}')$q$,
    '22023', 'create 缺必填欄位');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-0000000000ff', 'update', 1, '{"description":"x"}')$q$,
    'PT404', '目標不存在');

  -- evidence_url：只收 https、≤ 2,048 字（證據：50 MB 的 evidence_url 曾被接受）
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch, evidence_url)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"y"}', 'javascript:alert(1)')$q$,
    '23514', 'evidence_url 不能是 javascript:');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch, evidence_url)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"y"}', 'http://example.com/ev')$q$,
    '23514', 'evidence_url 必須 https');
  perform vltest.expect_error(
    format($q$insert into public.submissions (target_table, target_id, op, base_version, patch, evidence_url)
              values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"y"}', %L)$q$,
           'https://a/' || repeat('A', 1024 * 1024)),
    '23514', '證據：超長 evidence_url（1 MB）');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch, status)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"z"}', 'approved')$q$,
    '42501', '不能自訂狀態');
  perform vltest.expect_error(
    $q$insert into public.submissions (submitter_id, target_table, target_id, op, base_version, patch)
       values ('aaaaaaaa-0000-4000-8000-000000000004', 'venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"冒名"}')$q$,
    '42501', '不能替別人投稿');

  -- 只看得到自己的投稿；不能改
  assert (select count(*) from public.submissions) = 2, 'user1 只看到自己 2 筆';
  update public.submissions set status = 'approved';
  assert (select bool_and(status = 'pending') from public.submissions), '一般使用者不能改投稿狀態';
end
$$;
reset role;
do $$
begin
  assert (select dedupe_key from public.submissions where id = current_setting('vltest.first_sub')::uuid) ~ '^[0-9a-f]{32}$',
    'dedupe_key 已計算';
end
$$;
-- 大 patch 投稿用完即刪（後面的測試以「user1 的第一筆」為核准對象）
delete from public.submissions where target_id = 'de000001-0000-4000-a000-000000000002' and submitter_id = vltest.user1_id();

-- ---------------------------------------------------------------------
-- 伺服器強制欄位：submitter_id = auth.uid()、status = pending、審核欄位清空、created_at = now()
--   （以 postgres 身分直接寫入也一樣；column 權限之外的第二道防線）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
do $$
declare
  r record;
begin
  insert into public.submissions (submitter_id, target_table, target_id, op, base_version, patch,
                                  status, reviewer_id, reviewed_at, review_note, created_at)
  values (vltest.user2_id(), 'venues', 'de000001-0000-4000-a000-000000000003', 'update', 1, '{"description":"強制欄位測試"}',
          'approved', vltest.admin_id(), now() - interval '1 day', '自己核准', now() - interval '2 days')
  returning * into r;
  assert r.submitter_id = vltest.user1_id(), 'submitter_id 強制為 auth.uid()';
  assert r.status = 'pending' and r.reviewer_id is null and r.reviewed_at is null and r.review_note is null, '審核欄位清空';
  assert r.created_at > now() - interval '1 minute', 'created_at 強制為 now()';
  delete from public.submissions where id = r.id;
end
$$;
-- 沒有登入身分（SQL/系統寫入）：submitter_id 為 null、不受限流
select set_config('request.jwt.claims', '', true);
do $$
declare
  r record;
begin
  insert into public.submissions (submitter_id, target_table, target_id, op, base_version, patch)
  values (vltest.user2_id(), 'venues', 'de000001-0000-4000-a000-000000000003', 'update', 1, '{"description":"系統寫入"}')
  returning * into r;
  assert r.submitter_id is null, '無登入身分時 submitter_id = null（不能冒名）';
  delete from public.submissions where id = r.id;
end
$$;


-- user2 看不到 user1 的投稿
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
do $$ begin assert (select count(*) from public.submissions) = 0, 'user2 看不到 user1 的投稿'; end $$;
reset role;

-- ---------------------------------------------------------------------
-- 草稿不可當存在探測器、不能藉投稿發佈草稿（審查證據）
--   草稿場地、草稿場地的時段、以草稿為 venue_id 的新增 → 與「不存在」回相同錯誤（PT404 + 相同訊息）
-- ---------------------------------------------------------------------
insert into public.venues (id, name, location, location_method, status, is_demo, description)
values ('dddddddd-0000-4000-8000-000000000001', '【示意】秘密草稿市場', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'draft', true,
        'INTERNAL: not yet verified, owner Mr. Wang 0912-345-678');
insert into public.venue_sessions (id, venue_id, session_type, recurrence)
values ('dddddddd-0000-4000-8000-0000000000e1', 'dddddddd-0000-4000-8000-000000000001', 'night_market', '{"kind":"daily"}');
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
do $$
declare
  v_state text;
  v_msg text;
  v_msgs text[] := '{}';
  v_sql text;
begin
  assert (select count(*) from public.venues where id = 'dddddddd-0000-4000-8000-000000000001') = 0, '攻擊者看不到草稿';
  foreach v_sql in array array[
    -- 草稿場地本身（證據：曾被接受成 pending，之後由審核員核准即發佈）
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'dddddddd-0000-4000-8000-000000000001', 'update', 1, '{"status":"published"}')$q$,
    -- 隨機 uuid（對照組）
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'dddddddd-0000-4000-8000-0000000000ff', 'update', 1, '{"status":"published"}')$q$,
    -- 草稿場地的時段
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venue_sessions', 'dddddddd-0000-4000-8000-0000000000e1', 'close', 1, '{}')$q$,
    -- 以草稿場地為 venue_id 新增子資料
    $q$insert into public.submissions (target_table, op, patch)
       values ('venue_sessions', 'create', '{"venue_id":"dddddddd-0000-4000-8000-000000000001","session_type":"night_market","recurrence":{"kind":"daily"}}')$q$,
    -- 回報錯誤也一樣
    $q$insert into public.submissions (target_table, target_id, op, patch)
       values ('venues', 'dddddddd-0000-4000-8000-000000000001', 'report_error', '{}')$q$
  ] loop
    begin
      execute v_sql;
      raise exception 'TEST FAIL: 對草稿/不存在目標的投稿應被拒絕：%', v_sql;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      if v_state <> 'PT404' then
        raise exception 'TEST FAIL: 預期 PT404，實際 % (%)：%', v_state, v_msg, v_sql;
      end if;
      v_msgs := v_msgs || v_msg;
    end;
  end loop;
  assert (select count(distinct m) from unnest(v_msgs) m) = 1, '草稿與不存在的錯誤訊息必須相同（不洩漏存在與否）：' || v_msgs::text;
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 限流：1 小時內第 11 筆被擋（PT429 → HTTP 429）
--   （先放寬「每人待審上限」，單獨測每小時/每日上限；每人待審上限在後面另測）
-- ---------------------------------------------------------------------
update private.app_settings set value = value || '{"max_pending_per_user":1000}' where key = 'submission_limits';
select vltest.set_claims(vltest.user2_id());
set local role authenticated;
do $$
declare
  i int;
begin
  for i in 1..10 loop
    insert into public.submissions (target_table, target_id, op, base_version, patch)
    values ('venues', 'de000001-0000-4000-a000-000000000002', 'update', 1,
            jsonb_build_object('description', '限流測試 ' || i));
  end loop;
  assert (select count(*) from public.submissions) = 10, '前 10 筆成功';
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000002', 'update', 1, '{"description":"第 11 筆"}')$q$,
    'PT429', '1 小時內第 11 筆應被限流');
end
$$;
reset role;

-- 24 小時 30 筆：審核員分三批各投 10 筆，每批投完後（以 postgres）把時間往前調到 1 小時以前；
-- 第 31 筆（1 小時內 0 筆、24 小時內 30 筆）應被擋；超過 24 小時的不算
select vltest.set_claims(vltest.mod_id(), 'aal2');
do $$
declare
  b int;
  i int;
begin
  for b in 1..3 loop
    for i in 1..10 loop
      insert into public.submissions (target_table, target_id, op, base_version, patch)
      values ('venues', 'de000001-0000-4000-a000-000000000003', 'update', 1,
              jsonb_build_object('description', format('每日限流 %s-%s', b, i)));
    end loop;
    update public.submissions set created_at = now() - make_interval(hours => 1 + b)
     where submitter_id = vltest.mod_id() and created_at > now() - interval '1 hour';
  end loop;
  assert (select count(*) from public.submissions where submitter_id = vltest.mod_id()) = 30, '審核員已有 30 筆';
end
$$;
set local role authenticated;
do $$
begin
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000003', 'update', 1, '{"description":"第 31 筆"}')$q$,
    'PT429', '24 小時內第 31 筆應被限流');
end
$$;
reset role;
-- 把最早的 10 筆移到 25 小時前 → 24 小時內只剩 20 筆，可以再投
update public.submissions set created_at = now() - interval '25 hours'
 where submitter_id = vltest.mod_id() and patch ->> 'description' like '每日限流 3-%';
set local role authenticated;
do $$
begin
  insert into public.submissions (target_table, target_id, op, base_version, patch)
  values ('venues', 'de000001-0000-4000-a000-000000000003', 'update', 1, '{"description":"超過 24 小時後可再投"}');
end
$$;
reset role;
update private.app_settings set value = value || '{"max_pending_per_user":5}' where key = 'submission_limits';

-- ---------------------------------------------------------------------
-- 每人待審上限 5 筆（證據：50 個免費帳號各 10 筆即可塞滿全站 500 筆佇列）
-- ---------------------------------------------------------------------
insert into auth.users (id, email) values ('aaaaaaaa-0000-4000-8000-000000000005', 'user3@test.invalid');
select vltest.set_claims('aaaaaaaa-0000-4000-8000-000000000005');
set local role authenticated;
do $$
declare
  i int;
begin
  for i in 1..5 loop
    insert into public.submissions (target_table, target_id, op, base_version, patch)
    values ('venues', 'de000001-0000-4000-a000-000000000005', 'update', 1, jsonb_build_object('description', '待審上限 ' || i));
  end loop;
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000005', 'update', 1, '{"description":"待審上限 6"}')$q$,
    'PT429', '每人第 6 筆待審應被擋');
end
$$;
reset role;
-- 其中一筆審完（不再 pending）→ 可以再投
update public.submissions set status = 'rejected'
 where id = (select id from public.submissions where patch ->> 'description' = '待審上限 1');
set local role authenticated;
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000005', 'update', 1, '{"description":"待審上限 6"}');
reset role;

-- ---------------------------------------------------------------------
-- 審核：approve_submission 套用 patch、版本 +1、寫稽核；過期 base_version → conflict
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_sub uuid := current_setting('vltest.first_sub')::uuid;
  v_before int := (select version from public.venues where id = 'de000001-0000-4000-a000-000000000001');
  v_res jsonb;
  v_venue record;
begin
  v_res := public.approve_submission(v_sub);
  assert v_res ->> 'status' = 'approved', 'approve 結果：' || v_res::text;
  assert (v_res ->> 'version')::int = v_before + 1, '版本 +1：' || v_res::text;

  select v.description, v.address, v.version, v.verification_level, v.source_id, v.search_norm into v_venue
    from public.venues v where v.id = 'de000001-0000-4000-a000-000000000001';
  assert v_venue.description = '投稿更新的描述', 'patch 已套用';
  assert v_venue.address = '臺中市東區（投稿地址）', 'patch 已套用（地址）';
  assert v_venue.version = v_before + 1, 'venues.version +1';
  assert v_venue.verification_level = 'community_reported', '可信度改為 community_reported';
  assert v_venue.source_id = 'de000000-0000-4000-a000-000000000001', '更新不改原來源';
  assert v_venue.search_norm like '%台中市東區投稿地址%', 'search_norm 跟著更新';

  assert (select status from public.submissions where id = v_sub) = 'approved', '投稿 → approved';
  perform vltest.expect_error(format('select reviewer_id from public.submissions where id = %L', v_sub), '42501',
    '審核員身分不開放讀取（連工作人員經 API 也不行）');

  -- 已核准不能再核准
  perform vltest.expect_error(format('select public.approve_submission(%L)', v_sub), 'PT409', '重複核准');
  -- 不存在
  perform vltest.expect_error($q$select public.approve_submission('00000000-0000-4000-8000-000000000000')$q$, 'PT404', '不存在的投稿');
end
$$;
reset role;
do $$
begin
  assert (select reviewer_id from public.submissions where id = current_setting('vltest.first_sub')::uuid) = vltest.mod_id(),
    'reviewer_id = 實際核准的審核員';
end
$$;

-- 稽核紀錄帶 submission_id（admin 經 admin_audit_log 讀）
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_sub uuid := current_setting('vltest.first_sub')::uuid;
  a record;
begin
  select * into a from public.admin_audit_log(p_submission_id => v_sub, p_table_name => 'venues');
  assert found, '稽核紀錄應帶 submission_id';
  assert a.actor_id = vltest.mod_id(), '稽核 actor = 審核員';
  assert a.diff -> 'description' ->> 'new' = '投稿更新的描述', '稽核 diff';
  assert a.diff ? 'version', '稽核含 version 變更';
  -- 投稿本身的狀態變更也有稽核（AFTER UPDATE，只記 diff）
  select * into a from public.admin_audit_log(p_submission_id => v_sub, p_table_name => 'submissions');
  assert found and a.action = 'update' and a.diff -> 'status' ->> 'new' = 'approved' and a.actor_id = vltest.mod_id(),
    '投稿狀態變更有稽核';
  assert not (a.diff ? 'patch'), '投稿稽核只記變更欄位，不複製 patch';
end
$$;
reset role;

-- 過期版本 → conflict（回傳 diff，不套用）
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"根據舊版本的修改"}');
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where patch ->> 'description' = '根據舊版本的修改');
  v_cur int := (select version from public.venues where id = 'de000001-0000-4000-a000-000000000001');
  v_res jsonb;
begin
  v_res := public.approve_submission(v_sub);
  assert v_res ->> 'status' = 'conflict', '應為 conflict：' || v_res::text;
  assert (v_res ->> 'base_version')::int = 1 and (v_res ->> 'current_version')::int = v_cur, '回傳版本資訊';
  assert v_res -> 'diff' -> 'description' ->> 'current' = '投稿更新的描述', 'diff.current';
  assert v_res -> 'diff' -> 'description' ->> 'proposed' = '根據舊版本的修改', 'diff.proposed';
  assert (select status from public.submissions where id = v_sub) = 'conflict', '投稿 → conflict';
  assert (select description from public.venues where id = 'de000001-0000-4000-a000-000000000001') = '投稿更新的描述', '衝突時不套用';
  assert (select version from public.venues where id = 'de000001-0000-4000-a000-000000000001') = v_cur, '衝突時版本不變';

  -- 衝突的投稿可以駁回
  v_res := public.reject_submission(v_sub, '版本衝突，請重新投稿');
  assert v_res ->> 'status' = 'rejected', 'reject 結果';
  assert (select review_note from public.submissions where id = v_sub) = '版本衝突，請重新投稿', 'review_note';
  perform vltest.expect_error(format('select public.reject_submission(%L, %L)', v_sub, 'x'), 'PT409', '已駁回不能再駁回');
  perform vltest.expect_error($q$select public.reject_submission('00000000-0000-4000-8000-000000000000', 'x')$q$, 'PT404', '駁回不存在的投稿');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增場地投稿 → 核准後建立 published 場地（座標自動判定行政區、建立投稿來源）
-- 結束時段投稿、攤位費組成投稿
--   可信度 official_confirmed / staff_verified 與 legal_basis 只限 admin（審核員 → 42501）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.submissions (target_table, op, patch, evidence_url)
values ('venues', 'create',
        '{"name":"投稿新夜市","venue_kind":"night_market","lng":120.6267,"lat":24.18305,"address":"臺中市西屯區（投稿）"}',
        'https://example.com/new-market');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venue_sessions', 'de000002-0000-4000-a000-000000000003', 'close', 1, '{}');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('stall_fee_plans', 'de000003-0000-4000-a000-000000000006', 'update', 1,
        '{"note":"漲價了","components":[{"component":"rent","amount_min":4500,"amount_max":5500,"unit":"per_month"},{"component":"deposit","amount_min":3000,"unit":"one_time","refundable":true}]}');
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where op = 'create' and patch ->> 'name' = '投稿新夜市');
  v_close uuid := (select id from public.submissions where target_table = 'venue_sessions' and op = 'close');
begin
  -- legal_basis 只能用於場地投稿
  perform vltest.expect_error(
    format('select public.approve_submission(%L, %L)', v_close, '{"legal_basis":"public_market"}'),
    '22023', 'legal_basis override 只能用於 venues');
  -- 審核員不能設高可信度或 legal_basis
  perform vltest.expect_error(format('select public.approve_submission(%L, %L)', v_sub, '{"verification_level":"official_confirmed"}'),
    '42501', '審核員不能設 official_confirmed');
  perform vltest.expect_error(format('select public.approve_submission(%L, %L)', v_sub, '{"verification_level":"staff_verified"}'),
    '42501', '審核員不能設 staff_verified');
  perform vltest.expect_error(format('select public.approve_submission(%L, %L)', v_sub, '{"legal_basis":"licensed_night_market"}'),
    '42501', '審核員不能設 legal_basis');
  -- override 也受白名單限制
  perform vltest.expect_error(format('select public.approve_submission(%L, %L)', v_close, '{"is_demo":false}'),
    '22023', 'override 也要過白名單');
  assert (select status from public.submissions where id = v_sub) = 'pending', '被拒的核准沒有改變投稿';
end
$$;
reset role;

-- admin（aal2）核准新增場地，設定可信度與 legal_basis
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where op = 'create' and patch ->> 'name' = '投稿新夜市');
  v_res jsonb;
  v record;
begin
  v_res := public.approve_submission(v_sub, '{"verification_level":"staff_verified","description":"審核員補充說明","legal_basis":"licensed_night_market"}');
  assert v_res ->> 'status' = 'approved', 'create approve：' || v_res::text;
  select vv.name, vv.status, vv.legal_basis, vv.district_code, vv.district_source, vv.verification_level,
         vv.description, vv.source_id, vv.id
    into v from public.venues vv where vv.id = (v_res ->> 'target_id')::uuid;
  assert v.name = '投稿新夜市' and v.status = 'published', '新增場地已發佈';
  assert v.legal_basis = 'licensed_night_market', 'admin 可設定 legal_basis';
  assert v.district_code = '66000060' and v.district_source = 'auto', '新場地自動判定為西屯區';
  assert v.verification_level = 'staff_verified', 'override 可信度';
  assert v.description = '審核員補充說明', 'override 欄位';
  assert (select kind from public.data_sources where id = v.source_id) = 'user_submission', '建立投稿來源';
  assert (select url from public.data_sources where id = v.source_id) = 'https://example.com/new-market', '來源網址 = evidence_url';
  assert (select target_id from public.submissions where id = v_sub) = v.id, '投稿回填 target_id';
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  -- close 時段：valid_during 結束於今天
  v_res := public.approve_submission((select id from public.submissions where target_table = 'venue_sessions' and op = 'close'));
  assert v_res ->> 'status' = 'approved', 'close approve：' || v_res::text;
  assert upper((select valid_during from public.venue_sessions where id = 'de000002-0000-4000-a000-000000000003')) = public.taipei_today(),
    '時段在今天結束';

  -- 攤位費：組成整組取代（審核員可設 community_reported）
  v_res := public.approve_submission((select id from public.submissions where target_table = 'stall_fee_plans'),
                                     '{"verification_level":"community_reported"}');
  assert v_res ->> 'status' = 'approved', 'fee approve：' || v_res::text;
  assert (select count(*) from public.stall_fee_components where plan_id = 'de000003-0000-4000-a000-000000000006') = 2, '組成取代為 2 筆';
  assert (select amount_max from public.stall_fee_components where plan_id = 'de000003-0000-4000-a000-000000000006' and component = 'rent') = 5500, '新租金';
  assert (select note from public.stall_fee_plans where id = 'de000003-0000-4000-a000-000000000006') = '漲價了', '方案備註';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 目標在投稿後變成草稿 / 被刪除 → 核准拒絕（PT409），只能駁回
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000007', 'update', 1, '{"description":"之後變草稿"}');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venue_sessions', 'de000002-0000-4000-a000-000000000009', 'close', 1, '{}');
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('recruitments', (select id from public.recruitments where venue_id = 'de000001-0000-4000-a000-000000000009' limit 1),
        'close', 1, '{}');
reset role;
update public.venues set status = 'draft' where id = 'de000001-0000-4000-a000-000000000007';
update public.venues set deleted_at = now(), deleted_reason = '測試' where id = 'de000001-0000-4000-a000-000000000009';
select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_error(
    format('select public.approve_submission(%L)', (select id from public.submissions where patch ->> 'description' = '之後變草稿')),
    'PT409', '目標場地已是草稿');
  perform vltest.expect_error(
    format('select public.approve_submission(%L)', (select id from public.submissions
                                                     where target_id = 'de000002-0000-4000-a000-000000000009')),
    'PT409', '時段所屬場地已是草稿');
  perform vltest.expect_error(
    format('select public.approve_submission(%L)', (select id from public.submissions
                                                     where target_table = 'recruitments' and op = 'close')),
    'PT409', '招商所屬場地已刪除');
  -- 可以駁回
  assert public.reject_submission((select id from public.submissions where patch ->> 'description' = '之後變草稿'), '場地未公開')
         ->> 'status' = 'rejected', '可以駁回';
end
$$;
reset role;
do $$
begin
  assert (select status from public.venues where id = 'de000001-0000-4000-a000-000000000007') = 'draft', '草稿沒有被投稿發佈';
end
$$;

-- ---------------------------------------------------------------------
-- 不能審核自己的投稿（審核員與 admin 都一樣）；審核員也不能直接改自己投稿的狀態
--   證據：審核員投稿把官網改成釣魚網址並以 official_confirmed 自己核准
-- ---------------------------------------------------------------------
-- （審核員在每日限流測試留下 31 筆待審，先清掉，否則會撞到每人待審上限）
update public.submissions set status = 'rejected' where submitter_id = vltest.mod_id() and status = 'pending';
select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_own uuid;
begin
  insert into public.submissions (target_table, target_id, op, base_version, patch)
  values ('venues', 'de000001-0000-4000-a000-000000000004', 'update', 1,
          '{"website_url":"https://phish.example/login","contact_phone":"0900-000-000"}')
  returning id into v_own;
  perform set_config('vltest.mod_own', v_own::text, true);
  perform vltest.expect_error(
    format('select public.approve_submission(%L, %L)', v_own, '{"verification_level":"official_confirmed","legal_basis":"public_market"}'),
    '42501', '證據：審核員自己核准＋官方確認');
  perform vltest.expect_error(format('select public.approve_submission(%L)', v_own), '42501', '審核員不能核准自己的投稿');
  perform vltest.expect_error(format('select public.reject_submission(%L, %L)', v_own, '自己駁回'), '42501', '審核員不能駁回自己的投稿');
  update public.submissions set status = 'superseded' where id = v_own;  -- RLS：0 列
  assert (select status from public.submissions where id = v_own) = 'pending', '審核員不能直接改自己投稿的狀態';
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_own uuid;
begin
  insert into public.submissions (target_table, target_id, op, base_version, patch)
  values ('venues', 'de000001-0000-4000-a000-000000000004', 'update', 1, '{"description":"admin 自己的投稿"}')
  returning id into v_own;
  perform vltest.expect_error(format('select public.approve_submission(%L)', v_own), '42501', 'admin 也不能核准自己的投稿');
  -- 別人的投稿 admin 可以處理（審核員的自投稿交給 admin）
  assert public.approve_submission(current_setting('vltest.mod_own')::uuid) ->> 'status' = 'approved', 'admin 可核准審核員的投稿';
end
$$;
reset role;
do $$
begin
  assert (select verification_level from public.venues where id = 'de000001-0000-4000-a000-000000000004') = 'community_reported',
    '未指定可信度 → community_reported';
end
$$;

-- ---------------------------------------------------------------------
-- 審核員直接改狀態：只能標 needs_info / superseded，不能繞過 RPC 直接標 approved；
--   reviewer_id / reviewed_at 由 trigger 寫入，呼叫端不能指定（證據：埋掉投稿並嫁禍給 admin、回填 2020 年）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where submitter_id = vltest.user2_id() and status = 'pending'
                 order by created_at, id limit 1);
  v_sub2 uuid := (select id from public.submissions where submitter_id = vltest.user2_id() and status = 'pending'
                  order by created_at, id offset 1 limit 1);
begin
  perform set_config('vltest.needs_info', v_sub::text, true);
  perform set_config('vltest.buried', v_sub2::text, true);
  perform vltest.expect_error(
    format($q$update public.submissions set status = 'superseded', reviewer_id = 'aaaaaaaa-0000-4000-8000-000000000001',
                                            reviewed_at = '2020-01-01', review_note = 'dup' where id = %L$q$, v_sub2),
    '42501', '證據：不能自訂 reviewer_id / reviewed_at');
  update public.submissions set status = 'superseded', review_note = 'dup' where id = v_sub2;

  update public.submissions set status = 'needs_info', review_note = '請補照片' where id = v_sub;
  assert (select status from public.submissions where id = v_sub) = 'needs_info', '審核員可標 needs_info';
  perform vltest.expect_error(
    format($q$update public.submissions set status = 'approved' where id = %L$q$, v_sub), '42501', '不能直接標 approved');
  -- needs_info 仍可走 RPC 核准
  assert public.approve_submission(v_sub) ->> 'status' in ('approved', 'conflict'), 'needs_info 可核准';
end
$$;
reset role;
do $$
declare
  r record;
begin
  select reviewer_id, reviewed_at, status into r from public.submissions where id = current_setting('vltest.buried')::uuid;
  assert r.status = 'superseded' and r.reviewer_id = vltest.mod_id(), 'reviewer_id = 實際操作的審核員（不是 admin）';
  assert r.reviewed_at > now() - interval '1 minute', 'reviewed_at = now()（不能回填）';
  assert exists (select 1 from private.audit_log
                 where table_name = 'submissions' and row_id = current_setting('vltest.buried')::uuid
                   and actor_id = vltest.mod_id() and diff -> 'status' ->> 'new' = 'superseded'),
    '證據：直接改狀態也有稽核（不能悄悄埋掉投稿）';
end
$$;

-- 一般使用者不能核准
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
begin
  perform vltest.expect_error(
    format('select public.approve_submission(%L)', (select id from public.submissions limit 1)), '42501', '一般使用者不能核准');
  perform vltest.expect_error(
    format('select public.reject_submission(%L, %L)', (select id from public.submissions limit 1), 'x'), '42501', '一般使用者不能駁回');
end
$$;
reset role;

rollback;

-- ---------------------------------------------------------------------
-- 全站待審上限：已有 500 筆 pending 時暫停收件（PT429）；降到 499 筆後可再投
-- ---------------------------------------------------------------------
begin;
do $$ begin perform vltest.create_users(); end $$;
select set_config('request.jwt.claims', '', true);
do $$
begin
  -- 以系統身分（無登入、不受限流）補足 500 筆待審
  insert into public.submissions (target_table, target_id, op, base_version, patch)
  select 'venues', 'de000001-0000-4000-a000-000000000004', 'update', 1, jsonb_build_object('description', '待審堆積 ' || g)
  from generate_series(1, 500) g;
  assert (select count(*) from public.submissions where status = 'pending') = 500, '已有 500 筆待審';
end
$$;
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$
begin
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"佇列已滿"}')$q$,
    'PT429', '待審 500 筆時應暫停收件');
end
$$;
reset role;
update public.submissions set status = 'rejected'
 where id = (select id from public.submissions where status = 'pending' order by created_at, id limit 1);
set local role authenticated;
do $$
begin
  insert into public.submissions (target_table, target_id, op, base_version, patch)
  values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"佇列有空位"}');
end
$$;
reset role;
rollback;

-- ---------------------------------------------------------------------
-- 併發安全：投稿 trigger 在計數前取得「同一使用者」與「全站」advisory lock（鎖到交易結束）
--   證據：max_pending = 1 時兩位使用者同時投稿都成功（pending = 2）；有全站鎖後第二筆會等第一筆提交再計數
--   （真正的雙連線併發測試見安全審查報告；這裡確認鎖確實被取得）
-- ---------------------------------------------------------------------
begin;
do $$ begin perform vltest.create_users(); end $$;
do $$
begin
  assert not vltest.holds_advisory_lock('vl_submissions_global'), '投稿前沒有全站鎖';
  assert not vltest.holds_advisory_lock('vl_submissions:' || vltest.user1_id()), '投稿前沒有使用者鎖';
end
$$;
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"鎖測試"}');
reset role;
do $$
begin
  assert vltest.holds_advisory_lock('vl_submissions_global'), '投稿後持有全站 advisory lock（max_pending 計數序列化）';
  assert vltest.holds_advisory_lock('vl_submissions:' || vltest.user1_id()), '投稿後持有該使用者的 advisory lock';
end
$$;
rollback;
\o
