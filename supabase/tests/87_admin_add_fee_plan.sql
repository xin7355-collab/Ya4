-- =====================================================================
-- 測試 87：App 內管理模式「新增攤位費」（20261203000004）
--   admin_add_fee_plan
--     - 結構：SECURITY DEFINER、固定 search_path；anon 不能執行，authenticated 可呼叫（函式內檢查管理員）
--     - 權限：anon → 42501；一般帳號、審核員、沒完成兩步驟驗證的管理員 → PT403，什麼都沒寫入
--     - 表單以外的欄位（可信度、確認時間、來源、有效期間、位置等級…）送不進來；方案名稱、品項範圍、尺寸、
--       有沒有電／水、限制、備註、費用項目（項目、金額或百分比、單位、可退還、備註）、確認方式、公告網址不合
--       → PT400，而且什麼都沒寫入（來源也沒有）
--     - 場地不存在、已刪除、已合併 → PT404
--     - 成功：來源同時建立、可信度依確認方式、確認時間＝現在、有效期間從今天開始、名稱與文字去空白
--       （空白與 App 的 JS trim 相同：含全形空白、tab、換行、不換行空白）、
--       空字串存 null、上限等於下限存 null、尺寸存到小數 1 位、費用項目依送出順序回傳、草稿場地也能加、
--       稽核操作者是管理員、有取這個場地的 advisory lock、不改場地本身；anon 讀得到新方案（已發佈場地）；
--       場地清單的「攤位費」狀態變成 ok
--     - 同名（去空白後，含全形空白）同品項的現行方案 → PT409，來源也退回；品項不同、名稱不同、舊方案已結束或已刪除 → 可以新增
--     - 百分比項目帶單位 → PT400（不默默丟掉）
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 計數與讀整列，讓「什麼都沒寫入」的檢查不受讀取權限影響
create function vltest.n(p_table text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v bigint;
begin
  execute pg_catalog.format('select pg_catalog.count(*) from %s', p_table) into v;
  return v;
end
$$;
create function vltest.row_of(p_table text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  execute pg_catalog.format('select pg_catalog.to_jsonb(t) from %s t where t.id = $1', p_table) into v using p_id;
  return v;
end
$$;
create function vltest.audit_actors(p_table text, p_row uuid) returns uuid[]
language sql security definer set search_path = '' as $$
  select pg_catalog.array_agg(distinct a.actor_id) from private.audit_log a
  where a.table_name = p_table and a.row_id = p_row
$$;
create function vltest.vid(p_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.venues v where v.name = p_name
$$;
create function vltest.src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '攤費測試來源'
$$;
-- 三張表的筆數（失敗時要完全沒寫入：方案、費用項目、來源）
create function vltest.fee_counts() returns bigint[]
language sql stable security definer set search_path = '' as $$
  select array[(select pg_catalog.count(*) from public.stall_fee_plans),
               (select pg_catalog.count(*) from public.stall_fee_components),
               (select pg_catalog.count(*) from public.data_sources)]
$$;
-- 預期失敗：錯誤碼、訊息，並確認什麼都沒寫入
create function vltest.expect_fee_error(p_venue uuid, p_plan jsonb, p_method text, p_url text,
                                        p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before bigint[] := vltest.fee_counts();
  v_state text;
  v_msg text;
begin
  begin
    perform public.admin_add_fee_plan(p_venue, p_plan, p_method, p_url);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.fee_counts() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入（%→%）', p_label, v_before, vltest.fee_counts();
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 最小可成功的方案（各案例在上面改一個欄位）
create function vltest.base_plan() returns jsonb language sql immutable as $$
  select '{"plan_label":"一般攤位","components":[{"component":"rent","amount_min":3000,"unit":"per_month"}]}'::jsonb
$$;
-- 換掉第一個費用項目的某些欄位
create function vltest.comp(p_patch jsonb) returns jsonb language sql immutable as $$
  select pg_catalog.jsonb_set(vltest.base_plan(), '{components,0}',
                              (vltest.base_plan() #> '{components,0}') || p_patch)
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- ---------------------------------------------------------------------
-- 測試資料
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '攤費測試來源');
insert into public.venues (name, location, location_method, status, legal_basis, verification_level, verified_at,
                           updated_at, deleted_at, deleted_reason)
values
  ('攤費測試市場', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('攤費測試草稿', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', 'staff_verified', now(),
   now() - interval '1 day', null, null),
  ('攤費測試已刪除', 'SRID=4326;POINT(120.68178 24.13955)', 'pin', 'draft', 'unknown', 'staff_verified', now(),
   now() - interval '1 day', now(), '測試');
insert into public.venues (name, location, location_method, status, merged_into_id, legal_basis, verification_level, verified_at)
select '攤費測試已合併', 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'merged', v.id, 'public_market', 'staff_verified', now()
from public.venues v where v.name = '攤費測試市場';

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'public.admin_add_fee_plan(uuid,jsonb,text,text)'::regprocedure;
begin
  assert (select p.prosecdef from pg_proc p where p.oid = v_fn), 'admin_add_fee_plan 是 SECURITY DEFINER';
  assert (select 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = v_fn), 'admin_add_fee_plan 固定 search_path';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不可新增攤位費';
  assert has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 可呼叫（函式內再檢查管理員）';
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform vltest.expect_error(pg_catalog.format('select public.admin_add_fee_plan(%L, %L, %L)',
    vltest.vid('攤費測試市場'), vltest.base_plan(), 'onsite'), '42501', 'anon 新增攤位費');
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_fee_error(vltest.vid('攤費測試市場'), vltest.base_plan(), 'onsite', null, 'PT403', '%管理員%', '一般帳號');
end
$$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  perform vltest.expect_fee_error(vltest.vid('攤費測試市場'), vltest.base_plan(), 'onsite', null, 'PT403', '%管理員%', '審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal1');
set local role authenticated;
do $$
begin
  perform vltest.expect_fee_error(vltest.vid('攤費測試市場'), vltest.base_plan(), 'onsite', null, 'PT403', '%兩步驟驗證%',
    '沒完成兩步驟驗證的管理員');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 參數錯誤（管理員 aal2）：一律 PT400，什麼都沒寫入
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('攤費測試市場');
  b jsonb := vltest.base_plan();
begin
  perform vltest.expect_fee_error(null, b, 'onsite', null, 'PT400', '缺少場地 id', '沒有場地 id');
  perform vltest.expect_fee_error(v, null, 'onsite', null, 'PT400', '%JSON 物件%', 'p_plan 是 null');
  perform vltest.expect_fee_error(v, '[]', 'onsite', null, 'PT400', '%JSON 物件%', 'p_plan 不是物件');
  perform vltest.expect_fee_error(v, b, null, null, 'PT400', '確認方式只能是%', '沒有確認方式');
  perform vltest.expect_fee_error(v, b, 'email', null, 'PT400', '確認方式只能是%', '不認得的確認方式');
  perform vltest.expect_fee_error(v, b, 'official_notice', null, 'PT400', '%要附上公告網址%', '官方公告沒附網址');
  perform vltest.expect_fee_error(v, b, 'official_notice', 'http://example.com/a', 'PT400', '%https://%', 'http 網址');

  -- 表單以外的欄位
  perform vltest.expect_fee_error(v, b || '{"verification_level":"official_confirmed"}', 'onsite', null, 'PT400',
    '不允許的欄位：verification_level', '不能自己指定可信度');
  perform vltest.expect_fee_error(v, b || '{"verified_at":"2020-01-01T00:00:00Z","source_id":null}', 'onsite', null, 'PT400',
    '不允許的欄位：source_id, verified_at', '不能自己指定來源與確認時間');
  perform vltest.expect_fee_error(v, b || '{"valid_during":"[2020-01-01,)","location_tier":"corner"}', 'onsite', null, 'PT400',
    '不允許的欄位：location_tier, valid_during', '不能自己指定有效期間與位置等級');
  perform vltest.expect_fee_error(v, b || '{"venue_id":"00000000-0000-4000-8000-000000000000"}', 'onsite', null, 'PT400',
    '不允許的欄位：venue_id', '不能在資料裡換場地');

  -- 方案名稱
  perform vltest.expect_fee_error(v, b - 'plan_label', 'onsite', null, 'PT400', '請填方案名稱%', '沒有方案名稱');
  perform vltest.expect_fee_error(v, b || '{"plan_label":"   "}', 'onsite', null, 'PT400', '方案名稱要 1–60 字', '只有空白');
  -- 預設的 btrim 只去半形空白；全形空白（iPhone 注音常打出來）、tab、換行、不換行空白也要去掉
  perform vltest.expect_fee_error(v, b || '{"plan_label":"\u3000\u3000"}', 'onsite', null, 'PT400',
    '方案名稱要 1–60 字', '只有全形空白');
  perform vltest.expect_fee_error(v, b || '{"plan_label":" \t\n\u00a0\ufeff"}', 'onsite', null, 'PT400',
    '方案名稱要 1–60 字', '只有 tab、換行、不換行空白');
  perform vltest.expect_fee_error(v, b || pg_catalog.jsonb_build_object('plan_label', pg_catalog.repeat('攤', 61)), 'onsite',
    null, 'PT400', '方案名稱要 1–60 字', '61 字');
  perform vltest.expect_fee_error(v, b || '{"plan_label":123}', 'onsite', null, 'PT400', '請填方案名稱%', '名稱不是文字');

  -- 品項範圍
  perform vltest.expect_fee_error(v, b || '{"goods_scope":"meat"}', 'onsite', null, 'PT400', '不認得的品項範圍：meat', '不認得的品項');
  perform vltest.expect_fee_error(v, b || '{"goods_scope":1}', 'onsite', null, 'PT400', '品項範圍格式不對', '品項不是文字');

  -- 尺寸
  perform vltest.expect_fee_error(v, b || '{"stall_width_m":2}', 'onsite', null, 'PT400', '攤位寬、深要一起填%', '只有寬');
  perform vltest.expect_fee_error(v, b || '{"stall_depth_m":2}', 'onsite', null, 'PT400', '攤位寬、深要一起填%', '只有深');
  perform vltest.expect_fee_error(v, b || '{"stall_width_m":0,"stall_depth_m":2}', 'onsite', null, 'PT400',
    '攤位寬、深要在 0.1–99.9 公尺之間', '寬 0');
  perform vltest.expect_fee_error(v, b || '{"stall_width_m":2,"stall_depth_m":100}', 'onsite', null, 'PT400',
    '攤位寬、深要在 0.1–99.9 公尺之間', '深 100');
  perform vltest.expect_fee_error(v, b || '{"stall_width_m":"2","stall_depth_m":2}', 'onsite', null, 'PT400',
    '攤位寬、深要是數字%', '寬是字串');
  perform vltest.expect_fee_error(v, b || pg_catalog.jsonb_build_object('size_note', pg_catalog.repeat('尺', 101)), 'onsite',
    null, 'PT400', '尺寸說明最多 100 字', '尺寸說明 101 字');

  -- 有沒有電、水
  perform vltest.expect_fee_error(v, b || '{"power_available":"yes"}', 'onsite', null, 'PT400', '有沒有電、水只能是%', '電是字串');
  perform vltest.expect_fee_error(v, b || '{"water_available":1}', 'onsite', null, 'PT400', '有沒有電、水只能是%', '水是數字');

  -- 限制、備註
  perform vltest.expect_fee_error(v, b || pg_catalog.jsonb_build_object('restrictions', pg_catalog.repeat('限', 501)), 'onsite',
    null, 'PT400', '限制最多 500 字', '限制 501 字');
  perform vltest.expect_fee_error(v, b || '{"restrictions":["不可用明火"]}', 'onsite', null, 'PT400',
    '這些欄位必須是文字：restrictions', '限制不是文字');
  perform vltest.expect_fee_error(v, b || pg_catalog.jsonb_build_object('note', pg_catalog.repeat('備', 501)), 'onsite',
    null, 'PT400', '備註最多 500 字', '備註 501 字');

  -- 費用項目：整體
  perform vltest.expect_fee_error(v, b - 'components', 'onsite', null, 'PT400', '請至少填一個費用項目%', '沒有費用項目');
  perform vltest.expect_fee_error(v, b || '{"components":[]}', 'onsite', null, 'PT400', '請至少填一個費用項目%', '費用項目是空的');
  perform vltest.expect_fee_error(v, b || '{"components":{"component":"rent"}}', 'onsite', null, 'PT400',
    '請至少填一個費用項目%', '費用項目不是陣列');
  perform vltest.expect_fee_error(v, b || pg_catalog.jsonb_build_object('components',
      (select pg_catalog.jsonb_agg(b #> '{components,0}') from pg_catalog.generate_series(1, 13))),
    'onsite', null, 'PT400', '費用項目最多 12 項', '13 項');
  perform vltest.expect_fee_error(v, b || '{"components":["rent"]}', 'onsite', null, 'PT400', '第 1 項費用格式不對', '項目不是物件');

  -- 費用項目：單項（vltest.comp 換掉第 1 項的欄位）
  perform vltest.expect_fee_error(v, vltest.comp('{"plan_id":"00000000-0000-4000-8000-000000000000"}'), 'onsite', null, 'PT400',
    '第 1 項費用有不允許的欄位：plan_id', '項目不能指定方案');
  perform vltest.expect_fee_error(v, vltest.comp('{"component":"tip"}'), 'onsite', null, 'PT400', '第 1 項費用請選項目%', '不認得的項目');
  perform vltest.expect_fee_error(v, (vltest.base_plan() #- '{components,0,component}'), 'onsite', null, 'PT400',
    '第 1 項費用請選項目%', '沒有項目');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":null}'), 'onsite', null, 'PT400',
    '第 1 項費用要填金額或百分比其中一種', '金額、百分比都沒填');
  perform vltest.expect_fee_error(v, vltest.comp('{"pct_min":5}'), 'onsite', null, 'PT400',
    '第 1 項費用要填金額或百分比其中一種', '金額、百分比都填');
  perform vltest.expect_fee_error(v, vltest.comp('{"pct_max":5}'), 'onsite', null, 'PT400',
    '第 1 項費用要填金額或百分比其中一種', '金額＋百分比上限');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":"3000"}'), 'onsite', null, 'PT400',
    '第 1 項費用的金額或百分比要是數字', '金額是字串');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":-1}'), 'onsite', null, 'PT400',
    '第 1 項費用的金額要在 0–10,000,000 元之間', '負的金額');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":10000001}'), 'onsite', null, 'PT400',
    '第 1 項費用的金額要在 0–10,000,000 元之間', '超過一千萬');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":1e20}'), 'onsite', null, 'PT400',
    '第 1 項費用的金額要在 0–10,000,000 元之間', '超大數字不會讓轉型出錯');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":100.5}'), 'onsite', null, 'PT400',
    '第 1 項費用的金額要是整數%', '有小數的金額');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_max":2999}'), 'onsite', null, 'PT400',
    '第 1 項費用的最高金額不能小於最低金額', '上限小於下限');
  perform vltest.expect_fee_error(v, vltest.comp('{"unit":null}'), 'onsite', null, 'PT400',
    '第 1 項費用請選計費單位%', '金額沒有單位');
  perform vltest.expect_fee_error(v, vltest.comp('{"unit":"per_hour"}'), 'onsite', null, 'PT400',
    '第 1 項費用的計費單位不認得：per_hour', '不認得的單位');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":null,"unit":null,"pct_min":101}'), 'onsite', null, 'PT400',
    '第 1 項費用的百分比要在 0–100 之間', '百分比 101');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":null,"unit":null,"pct_min":5.125}'), 'onsite', null, 'PT400',
    '第 1 項費用的百分比最多到小數 2 位', '百分比 3 位小數');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":null,"unit":null,"pct_min":8,"pct_max":5}'), 'onsite', null, 'PT400',
    '第 1 項費用的最高百分比不能小於最低百分比', '百分比上限小於下限');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":null,"unit":null,"pct_min":5,"amount_max":100}'), 'onsite', null, 'PT400',
    '第 1 項費用要填金額或百分比其中一種', '百分比＋金額上限');
  -- 百分比給了單位：不默默丟掉（以前只檢查型別，連不認得的單位也會被收下再丟掉）
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":null,"pct_min":5,"unit":"per_month"}'), 'onsite', null, 'PT400',
    '第 1 項費用是百分比（營業額比例），不用填計費單位', '百分比帶單位');
  perform vltest.expect_fee_error(v, vltest.comp('{"amount_min":null,"pct_min":5,"unit":"per_hour"}'), 'onsite', null, 'PT400',
    '第 1 項費用是百分比（營業額比例），不用填計費單位', '百分比帶不認得的單位');
  perform vltest.expect_fee_error(v, vltest.comp('{"refundable":"yes"}'), 'onsite', null, 'PT400',
    '第 1 項費用的單位、可否退還或備註格式不對', '可退還不是布林');
  perform vltest.expect_fee_error(v, vltest.comp(pg_catalog.jsonb_build_object('note', pg_catalog.repeat('註', 101))), 'onsite',
    null, 'PT400', '第 1 項費用的備註最多 100 字', '項目備註 101 字');
  -- 第 2 項錯：訊息指出是第幾項，第 1 項也不會被寫入
  perform vltest.expect_fee_error(v, b || '{"components":[{"component":"rent","amount_min":3000,"unit":"per_month"},
                                                         {"component":"deposit","amount_min":5000}]}', 'onsite', null, 'PT400',
    '第 2 項費用請選計費單位%', '第 2 項錯');

  -- 找不到場地
  perform vltest.expect_fee_error('00000000-0000-4000-8000-000000000000', b, 'onsite', null, 'PT404', '找不到這個場地%', '不存在的場地');
  perform vltest.expect_fee_error(vltest.vid('攤費測試已刪除'), b, 'onsite', null, 'PT404', '找不到這個場地%', '已刪除的場地');
  perform vltest.expect_fee_error(vltest.vid('攤費測試已合併'), b, 'onsite', null, 'PT404', '找不到這個場地%', '已合併的場地');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 成功：完整的方案（現場確認）
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('攤費測試市場');
  v_venue_before jsonb := vltest.row_of('public.venues', v);
  v_res jsonb;
  v_plan jsonb;
  v_src jsonb;
  v_c jsonb;
begin
  v_res := public.admin_add_fee_plan(v, $j${
      "plan_label": "\u3000 固定攤\t\u3000",
      "goods_scope": "food",
      "stall_width_m": 2.5,
      "stall_depth_m": 1.84,
      "size_note": "\n含騎樓\u00a0",
      "power_available": true,
      "water_available": false,
      "restrictions": "  \u3000不可用明火\r\n",
      "note": "\u3000",
      "components": [
        {"component": "rent", "amount_min": 3000, "amount_max": 3000, "unit": "per_month", "note": "\t月初繳\u3000"},
        {"component": "cleaning", "amount_min": 50, "amount_max": 80.0, "unit": "per_operating_day"},
        {"component": "deposit", "amount_min": 5000, "unit": "one_time", "refundable": true},
        {"component": "commission", "pct_min": 5, "pct_max": 8.5, "unit": null},
        {"component": "electricity", "amount_min": 3000.0, "unit": "per_lamp", "note": "\ufeff"}
      ]
    }$j$::jsonb, 'onsite', '   ');
  perform set_config('vltest.plan1', v_res ->> 'id', true);

  -- 回傳值
  assert v_res ->> 'venue_id' = v::text, '回傳場地 id';
  assert v_res ->> 'plan_label' = '固定攤', '名稱去前後空白（含全形空白、tab）';
  assert v_res ->> 'goods_scope' = 'food', '品項範圍';
  assert (v_res ->> 'stall_width_m')::numeric = 2.5 and (v_res ->> 'stall_depth_m')::numeric = 1.8, '尺寸存到小數 1 位';
  assert v_res ->> 'size_note' = '含騎樓', '尺寸說明去空白（換行、不換行空白）';
  assert (v_res ->> 'power_available')::boolean is true and (v_res ->> 'water_available')::boolean is false, '有電、沒有水';
  assert v_res ->> 'restrictions' = '不可用明火', '限制去空白（全形空白、換行）';
  assert v_res -> 'note' = 'null'::jsonb, '只有全形空白的備註存 null';
  assert (v_res ->> 'valid_from')::date = public.taipei_today(), '有效期間從今天開始';
  assert v_res ->> 'verification_level' = 'staff_verified', '現場確認 → staff_verified';
  assert (v_res ->> 'verified_at')::timestamptz = now(), '確認時間＝現在（同一交易）';
  assert (v_res ->> 'version')::int = 1, '新列版本 1';
  assert pg_catalog.jsonb_array_length(v_res -> 'components') = 5, '5 個費用項目';
  assert (select pg_catalog.array_agg(x ->> 'component' order by o)
          from pg_catalog.jsonb_array_elements(v_res -> 'components') with ordinality as t(x, o))
         = array['rent', 'cleaning', 'deposit', 'commission', 'electricity'], '費用項目依送出順序回傳';
  v_c := v_res -> 'components' -> 0;
  assert (v_c ->> 'amount_min')::int = 3000 and v_c -> 'amount_max' = 'null'::jsonb, '上限等於下限 → 存 null（固定金額）';
  assert v_c ->> 'note' = '月初繳', '項目備註去空白（tab、全形空白）';
  assert (v_c ->> 'refundable')::boolean is false, '沒給可退還 → false';
  v_c := v_res -> 'components' -> 1;
  assert (v_c ->> 'amount_min')::int = 50 and (v_c ->> 'amount_max')::int = 80, '80.0 當成整數 80';
  v_c := v_res -> 'components' -> 2;
  assert (v_c ->> 'refundable')::boolean is true, '押金可退還';
  v_c := v_res -> 'components' -> 3;
  assert (v_c ->> 'pct_min')::numeric = 5 and (v_c ->> 'pct_max')::numeric = 8.5, '百分比區間';
  assert v_c -> 'unit' = 'null'::jsonb and v_c -> 'amount_min' = 'null'::jsonb, '百分比不存單位與金額';
  v_c := v_res -> 'components' -> 4;
  assert (v_c ->> 'amount_min')::int = 3000 and v_c ->> 'unit' = 'per_lamp' and v_c -> 'note' = 'null'::jsonb, '電費按燈';

  -- 資料庫裡的值
  v_plan := vltest.row_of('public.stall_fee_plans', (v_res ->> 'id')::uuid);
  assert v_plan ->> 'location_tier' = 'standard', '位置等級固定 standard';
  assert v_plan ->> 'valid_during' = pg_catalog.format('[%s,)', public.taipei_today()), '有效期間 [今天,)';
  assert v_plan ->> 'source_id' = v_res ->> 'source_id', '來源一致';
  assert v_plan -> 'observed_at' = 'null'::jsonb, '觀察日期不填';
  assert v_plan ->> 'created_by' = vltest.admin_id()::text, '建立者是管理員';
  assert (select pg_catalog.count(*) from public.stall_fee_components c where c.plan_id = (v_res ->> 'id')::uuid) = 5,
    '費用項目都寫入';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'field_visit' and v_src ->> 'title' = '攤販人生' and v_src -> 'url' = 'null'::jsonb,
    '現場確認的來源（只有空白的網址當成沒給）';

  -- 稽核、鎖、場地本身不變
  assert vltest.audit_actors('stall_fee_plans', (v_res ->> 'id')::uuid) = array[vltest.admin_id()], '方案稽核操作者是管理員';
  assert vltest.audit_actors('stall_fee_components', ((v_res -> 'components' -> 0) ->> 'id')::uuid) = array[vltest.admin_id()],
    '費用項目稽核操作者是管理員';
  assert vltest.audit_actors('data_sources', (v_res ->> 'source_id')::uuid) = array[vltest.admin_id()], '來源稽核操作者是管理員';
  assert vltest.holds_advisory_lock('admin_add_fee_plan:' || v::text), '有取這個場地的 advisory lock';
  assert vltest.row_of('public.venues', v) = v_venue_before, '場地本身沒有被改（更新時間不變，清單順序不跳動）';

  -- 場地清單：攤位費變成 ok
  assert (select x ->> 'fee' from pg_catalog.jsonb_array_elements(public.admin_list_venues(p_query => '攤費測試市場') -> 'items') as x
          where x ->> 'name' = '攤費測試市場') = 'ok', '場地清單的攤位費狀態變成 ok';
end
$$;
reset role;

-- anon 讀得到新方案（已發佈場地），含三個新欄位與費用項目
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select pg_catalog.count(*) from public.stall_fee_plans p
          where p.id = current_setting('vltest.plan1')::uuid and p.plan_label = '固定攤'
            and p.power_available and not p.water_available and p.restrictions = '不可用明火') = 1,
    'anon 讀得到新方案';
  assert (select pg_catalog.count(*) from public.stall_fee_components c
          where c.plan_id = current_setting('vltest.plan1')::uuid) = 5, 'anon 讀得到費用項目';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 確認方式、草稿場地、重複
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v uuid := vltest.vid('攤費測試市場');
  v_draft uuid := vltest.vid('攤費測試草稿');
  v_res jsonb;
  v_src jsonb;
  v_old uuid;
begin
  -- 官方公告：可信度 official_confirmed、來源標題是網址主機名稱
  v_res := public.admin_add_fee_plan(v, vltest.base_plan() || '{"plan_label":"臨時攤","goods_scope":"non_food"}',
                                     'official_notice', 'https://www.taichung.gov.tw/notice/1');
  assert v_res ->> 'verification_level' = 'official_confirmed', '官方公告 → official_confirmed';
  v_src := vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid);
  assert v_src ->> 'kind' = 'organizer_notice' and v_src ->> 'title' = 'www.taichung.gov.tw', '公告來源';
  assert v_res -> 'power_available' = 'null'::jsonb and v_res -> 'water_available' = 'null'::jsonb
         and v_res -> 'restrictions' = 'null'::jsonb, '沒給有沒有電、水、限制 → 未知（null）';
  assert v_res ->> 'goods_scope' = 'non_food', '非食品';

  -- 電話：staff_verified；草稿場地也可以加
  v_res := public.admin_add_fee_plan(v_draft, vltest.base_plan(), 'phone', null);
  assert v_res ->> 'verification_level' = 'staff_verified', '電話 → staff_verified';
  assert vltest.row_of('public.data_sources', (v_res ->> 'source_id')::uuid) ->> 'kind' = 'phone_call', '電話來源';
  assert v_res ->> 'goods_scope' = 'any', '沒給品項 → 不限品項';

  -- 重複：同名同品項 → PT409（名稱前後空白不算差別），來源也退回。
  -- 第一個案例比對完整訊息：App 的網路錯誤說明靠「已經有…的現行方案」這段字讓人知道其實已經成功，
  -- 訊息也不能寫「等改價功能」這類功能上線後就過時的話（migration 推上去後改不了）
  perform vltest.expect_fee_error(v, vltest.base_plan() || '{"plan_label":"固定攤","goods_scope":"food"}', 'onsite', null,
    'PT409', '這個場地已經有「固定攤」（同樣品項範圍）的現行方案，不能重複新增；如果是另一種方案，請換一個方案名稱', '同名同品項');
  perform vltest.expect_fee_error(v, vltest.base_plan() || '{"plan_label":" 固定攤 ","goods_scope":"food"}', 'phone', null,
    'PT409', '這個場地已經有「固定攤」%', '名稱前後空白不算差別');
  perform vltest.expect_fee_error(v, vltest.base_plan() || '{"plan_label":"固定攤\u3000","goods_scope":"food"}', 'phone', null,
    'PT409', '這個場地已經有「固定攤」%', '名稱後面的全形空白不算差別');
  -- 品項不同、名稱不同 → 可以
  perform public.admin_add_fee_plan(v, vltest.base_plan() || '{"plan_label":"固定攤","goods_scope":"drink"}', 'onsite', null);
  perform public.admin_add_fee_plan(v, vltest.base_plan() || '{"plan_label":"固定攤（角間）","goods_scope":"food"}', 'onsite', null);

  -- 匯入的舊資料名稱帶空白：看起來一樣也算重複
  insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, source_id)
  values (v, '週末攤 ', 'any', vltest.src()), (v, E'\u3000假日攤', 'any', vltest.src());
  perform vltest.expect_fee_error(v, vltest.base_plan() || '{"plan_label":"週末攤"}', 'onsite', null,
    'PT409', '這個場地已經有「週末攤」%', '舊資料名稱帶空白');
  perform vltest.expect_fee_error(v, vltest.base_plan() || '{"plan_label":"假日攤"}', 'onsite', null,
    'PT409', '這個場地已經有「假日攤」%', '舊資料名稱帶全形空白');

  -- 舊方案已結束（到今天為止）或已刪除 → 不算重複
  insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
  values (v, '夜間攤', daterange(public.taipei_today() - 30, public.taipei_today()), vltest.src())
  returning id into v_old;
  insert into public.stall_fee_plans (venue_id, plan_label, source_id, deleted_at, deleted_reason)
  values (v, '早班攤', vltest.src(), now(), '測試');
  perform public.admin_add_fee_plan(v, vltest.base_plan() || '{"plan_label":"夜間攤"}', 'onsite', null);
  perform public.admin_add_fee_plan(v, vltest.base_plan() || '{"plan_label":"早班攤"}', 'onsite', null);
  assert (select pg_catalog.upper(p.valid_during) from public.stall_fee_plans p where p.id = v_old) = public.taipei_today(),
    '已結束的舊方案原樣保留';

  -- 未來才開始的同名方案也算重複（期間會重疊）
  insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
  values (v, '明年攤', daterange(public.taipei_today() + 30, null), vltest.src());
  perform vltest.expect_fee_error(v, vltest.base_plan() || '{"plan_label":"明年攤"}', 'onsite', null,
    'PT409', '這個場地已經有「明年攤」%', '未來才開始的同名方案');
end
$$;
reset role;

rollback;
\o
