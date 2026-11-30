-- =====================================================================
-- 測試 50：投稿流程
--   伺服器強制欄位、白名單、去重、patch ≤ 16 KB、座標須在臺灣（private 邊界 1 公里內）、
--   限流（1 小時 10 筆 / 24 小時 30 筆）、全站待審 ≥ 500 暫停收件、
--   approve_submission（套用、版本 +1、稽核、衝突、legal_basis override）、reject_submission、新增場地投稿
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
  assert (select status from public.submissions where id = v_id) = 'pending', '狀態為 pending';
  assert (select submitter_id from public.submissions where id = v_id) = vltest.user1_id(), 'submitter_id = 自己';
  assert (select dedupe_key from public.submissions where id = v_id) ~ '^[0-9a-f]{32}$', 'dedupe_key 已計算';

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
    '23503', '目標不存在');
  perform vltest.expect_error(
    $q$insert into public.submissions (target_table, target_id, op, base_version, patch, evidence_url)
       values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"y"}', 'javascript:alert(1)')$q$,
    '23514', 'evidence_url 必須 http(s)');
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
-- 限流：1 小時內第 11 筆被擋（PT429 → HTTP 429）
-- ---------------------------------------------------------------------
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
select vltest.set_claims(vltest.mod_id());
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

-- ---------------------------------------------------------------------
-- 審核：approve_submission 套用 patch、版本 +1、寫稽核；過期 base_version → conflict
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.mod_id());
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where submitter_id = vltest.user1_id() limit 1);
  v_before int := (select version from public.venues where id = 'de000001-0000-4000-a000-000000000001');
  v_res jsonb;
  v_venue record;
begin
  v_res := public.approve_submission(v_sub);
  assert v_res ->> 'status' = 'approved', 'approve 結果：' || v_res::text;
  assert (v_res ->> 'version')::int = v_before + 1, '版本 +1：' || v_res::text;

  select * into v_venue from public.venues where id = 'de000001-0000-4000-a000-000000000001';
  assert v_venue.description = '投稿更新的描述', 'patch 已套用';
  assert v_venue.address = '臺中市東區（投稿地址）', 'patch 已套用（地址）';
  assert v_venue.version = v_before + 1, 'venues.version +1';
  assert v_venue.verification_level = 'community_reported', '可信度改為 community_reported';
  assert v_venue.source_id = 'de000000-0000-4000-a000-000000000001', '更新不改原來源';
  assert v_venue.search_norm like '%台中市東區投稿地址%', 'search_norm 跟著更新';

  assert (select status from public.submissions where id = v_sub) = 'approved', '投稿 → approved';
  assert (select reviewer_id from public.submissions where id = v_sub) = vltest.mod_id(), 'reviewer_id';

  -- 已核准不能再核准
  perform vltest.expect_error(format('select public.approve_submission(%L)', v_sub), '55000', '重複核准');
  -- 不存在
  perform vltest.expect_error($q$select public.approve_submission('00000000-0000-4000-8000-000000000000')$q$, 'P0002', '不存在的投稿');
end
$$;
reset role;

-- 稽核紀錄帶 submission_id（admin 經 admin_audit_log 讀）
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where submitter_id = vltest.user1_id() limit 1);
  a record;
begin
  select * into a from public.admin_audit_log(p_submission_id => v_sub, p_table_name => 'venues');
  assert found, '稽核紀錄應帶 submission_id';
  assert a.actor_id = vltest.mod_id(), '稽核 actor = 審核員';
  assert a.diff -> 'description' ->> 'new' = '投稿更新的描述', '稽核 diff';
  assert a.diff ? 'version', '稽核含 version 變更';
end
$$;
reset role;

-- 過期版本 → conflict（回傳 diff，不套用）
select vltest.set_claims(vltest.user1_id());
set local role authenticated;
insert into public.submissions (target_table, target_id, op, base_version, patch)
values ('venues', 'de000001-0000-4000-a000-000000000001', 'update', 1, '{"description":"根據舊版本的修改"}');
reset role;

select vltest.set_claims(vltest.mod_id());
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
  perform vltest.expect_error(format('select public.reject_submission(%L, %L)', v_sub, 'x'), '55000', '已駁回不能再駁回');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 新增場地投稿 → 核准後建立 published 場地（座標自動判定行政區、建立投稿來源）
-- 結束時段投稿、攤位費組成投稿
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

select vltest.set_claims(vltest.mod_id());
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where op = 'create' and patch ->> 'name' = '投稿新夜市');
  v_res jsonb;
  v record;
begin
  -- legal_basis 只能用於場地投稿
  perform vltest.expect_error(
    format('select public.approve_submission(%L, %L)',
           (select id from public.submissions where target_table = 'venue_sessions' and op = 'close'),
           '{"legal_basis":"public_market"}'),
    '22023', 'legal_basis override 只能用於 venues');
  v_res := public.approve_submission(v_sub, '{"verification_level":"staff_verified","description":"審核員補充說明","legal_basis":"licensed_night_market"}');
  assert v_res ->> 'status' = 'approved', 'create approve：' || v_res::text;
  select * into v from public.venues where id = (v_res ->> 'target_id')::uuid;
  assert v.name = '投稿新夜市' and v.status = 'published', '新增場地已發佈';
  assert v.legal_basis = 'licensed_night_market', '審核員可設定 legal_basis';
  assert v.district_code = '66000060' and v.district_source = 'auto', '新場地自動判定為西屯區';
  assert v.verification_level = 'staff_verified', 'override 可信度';
  assert v.description = '審核員補充說明', 'override 欄位';
  assert (select kind from public.data_sources where id = v.source_id) = 'user_submission', '建立投稿來源';
  assert (select url from public.data_sources where id = v.source_id) = 'https://example.com/new-market', '來源網址 = evidence_url';
  assert (select target_id from public.submissions where id = v_sub) = v.id, '投稿回填 target_id';

  -- override 也受白名單限制
  perform vltest.expect_error(
    format('select public.approve_submission(%L, %L)',
           (select id from public.submissions where target_table = 'venue_sessions' and op = 'close'),
           '{"is_demo":false}'),
    '22023', 'override 也要過白名單');

  -- close 時段：valid_during 結束於今天
  v_res := public.approve_submission((select id from public.submissions where target_table = 'venue_sessions' and op = 'close'));
  assert v_res ->> 'status' = 'approved', 'close approve：' || v_res::text;
  assert upper((select valid_during from public.venue_sessions where id = 'de000002-0000-4000-a000-000000000003')) = public.taipei_today(),
    '時段在今天結束';

  -- 攤位費：組成整組取代
  v_res := public.approve_submission((select id from public.submissions where target_table = 'stall_fee_plans'));
  assert v_res ->> 'status' = 'approved', 'fee approve：' || v_res::text;
  assert (select count(*) from public.stall_fee_components where plan_id = 'de000003-0000-4000-a000-000000000006') = 2, '組成取代為 2 筆';
  assert (select amount_max from public.stall_fee_components where plan_id = 'de000003-0000-4000-a000-000000000006' and component = 'rent') = 5500, '新租金';
  assert (select note from public.stall_fee_plans where id = 'de000003-0000-4000-a000-000000000006') = '漲價了', '方案備註';
end
$$;
reset role;

-- 審核員直接改狀態：只能標 needs_info / superseded，不能繞過 RPC 直接標 approved
select vltest.set_claims(vltest.mod_id());
set local role authenticated;
do $$
declare
  v_sub uuid := (select id from public.submissions where submitter_id = vltest.user2_id() order by created_at, id limit 1);
begin
  update public.submissions set status = 'needs_info', review_note = '請補照片' where id = v_sub;
  assert (select status from public.submissions where id = v_sub) = 'needs_info', '審核員可標 needs_info';
  perform vltest.expect_error(
    format($q$update public.submissions set status = 'approved' where id = %L$q$, v_sub), '42501', '不能直接標 approved');
  -- needs_info 仍可走 RPC 核准
  assert public.approve_submission(v_sub) ->> 'status' in ('approved', 'conflict'), 'needs_info 可核准';
end
$$;
reset role;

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
\o
