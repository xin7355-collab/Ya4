-- =====================================================================
-- 測試 99：CSV 匯入營業時段與攤位費（20261204000002）
--   結構：private.import_resolve_venue 不對外、stable、固定 search_path；import_allowed_keys 時段 9 個、攤位費 14 個鍵，
--     拿掉的鍵（可信度、確認時間、有效期間、觀察日期、位置等級、跨午夜）不在清單
--   場地對應（經 admin_apply_import_batch）：
--     - 代碼：大小寫、前後空白（含全形）不拘；找不到、已刪除、已合併（說新代碼）→ 錯誤列；
--       同時填名稱要對得上（正式名稱或別名，臺／台、空白不計），對不上 → 錯誤列；venue_id 照舊可用、格式錯 → 錯誤列
--     - 名稱：正式名稱優先、沒有才用別名；同名多個 → 錯誤列並列出代碼（最多 5 個＋…）；行政區（區名、縣市全名＋區名、
--       縣市短名＋區名）縮小範圍，那一區沒有正式名稱相同的才用那一區的別名；不在那一區 → 說在哪些區
--     - 草稿場地可以；沒有場地、型別不是文字、名稱太長、只有標點 → 錯誤列
--   營業時段：與 admin_add_session 同一套整理（星期排序、7 天→每天、空公休→每天、JSON 字串、跨午夜、備註去空白、
--     不定期說明去空白）；類型、時間、備註長度、營業日格式錯 → 中文錯誤列；不支援的鍵 → 錯誤列（列出鍵名）；
--     重複（既有沒整理過的資料、同一個檔案前面的列、備註不同也算）→ 錯誤列＋場地、沒有新增；已結束的時段不算重複；
--     寫入：待驗證、沒有確認時間、批次來源、沒有期間限制；取表單同一把場地鎖
--   攤位費：與 admin_add_fee_plan 同一套（名稱去空白含全形、品項、尺寸、有電有水、項目 1–12、金額整數、金額或百分比）；
--     重複（名稱去空白後相同＋同品項的現行或未來方案、同一個檔案前面的列）→ 錯誤列＋場地；過期的不算、品項不同不算；
--     寫入：從今天起、待驗證、沒有確認時間、沒有觀察日期、批次來源、位置等級 standard、項目照送出的內容；取表單同一把場地鎖
--   新聞報導當來源（20261226000009）：攤位費、營業時段匯入後是待驗證、沒有確認時間；場地頁（get_venue_detail，匿名）
--     看得到方案與時段的來源是「news」、哪一家媒體、哪一篇
--   只能新增（action = update → 錯誤列；skip 照常）；Dashboard 建的時段批次沒有來源 → 錯誤列
--   暫時性的錯誤（取鎖逾時 55P03、deadlock 40P01）：整次呼叫失敗、這次處理的列全部回到還沒處理、批次狀態不變；
--     排除後重送照常
--   批次：即時列數（新增／略過／有問題）、admin_get_import_batch 的錯誤列帶場地
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 測試輔助（交易結束就消失）：繞過 RLS 讀 private 與整列
create function vltest.r99(p_row_no int, p_raw jsonb) returns jsonb
language sql immutable as $$
  select pg_catalog.jsonb_build_object('row_no', p_row_no, 'raw', p_raw)
$$;
create function vltest.irow(p_batch uuid, p_row_no int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(r) from private.import_rows r where r.batch_id = p_batch and r.row_no = p_row_no
$$;
create function vltest.ierr(p_batch uuid, p_row_no int) returns text
language sql stable security definer set search_path = '' as $$
  select r.error from private.import_rows r where r.batch_id = p_batch and r.row_no = p_row_no
$$;
create function vltest.bstatus(p_batch uuid) returns text
language sql stable security definer set search_path = '' as $$
  select b.status::text from private.import_batches b where b.id = p_batch
$$;
-- 依備註讀時段整列（每個測試列的備註都不同）
create function vltest.sess(p_note text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(s) from public.venue_sessions s where s.note = p_note and s.deleted_at is null
$$;
create function vltest.n_sess(p_venue uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.venue_sessions s where s.venue_id = p_venue and s.deleted_at is null
$$;
-- 匯入的方案（從今天起有效、沒有結束日）
create function vltest.plan99(p_venue uuid, p_label text, p_scope text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(p) from public.stall_fee_plans p
  where p.venue_id = p_venue and p.plan_label = p_label and p.goods_scope::text = p_scope and p.deleted_at is null
    and pg_catalog.lower(p.valid_during) = public.taipei_today() and pg_catalog.upper_inf(p.valid_during)
$$;
create function vltest.n_plans(p_venue uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from public.stall_fee_plans p where p.venue_id = p_venue and p.deleted_at is null
$$;
-- 方案的費用項目：依項目、金額排成一行文字（沒有排序欄位，用內容比對）
create function vltest.comps99(p_plan uuid) returns text
language sql stable security definer set search_path = '' as $$
  select pg_catalog.string_agg(
           pg_catalog.concat_ws('/', c.component, c.amount_min, c.amount_max, c.pct_min, c.pct_max, c.unit, c.refundable, c.note),
           ' | ' order by c.component, c.amount_min, c.pct_min)
  from public.stall_fee_components c where c.plan_id = p_plan
$$;
-- 改匯入列的備註（模擬暫時性錯誤用）
create function vltest.set_row_note(p_batch uuid, p_row_no int, p_note text) returns void
language sql security definer set search_path = '' as $$
  update private.import_rows r set raw = r.raw || pg_catalog.jsonb_build_object('note', p_note)
  where r.batch_id = p_batch and r.row_no = p_row_no
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- 場地：東區兩個（其中一個和西屯區的同名）、南區一個（別名是那個名稱）、草稿、六區同名、已合併、已刪除
insert into public.data_sources (id, kind, title)
values ('99000000-0000-4000-8000-0000000000a1', 'field_visit', '匯入時段攤費測試既有來源');
insert into public.venues (id, short_id, name, aliases, location, location_method, status, legal_basis, venue_kind, source_id)
select v.id::uuid, v.short_id, v.name, v.aliases::text[], d.centroid, 'pin'::public.location_method,
       v.status::public.venue_status, 'public_market'::public.legal_basis, 'public_market'::public.venue_kind,
       '99000000-0000-4000-8000-0000000000a1'::uuid
from (values
  ('99000000-0000-4000-8000-000000000001', 'imp99one', '匯入時段測試市場', '{時段測試別名,臺中時段別名}', '66000020', 'published'),
  ('99000000-0000-4000-8000-000000000002', 'imp99two', '匯入同名市場', '{}', '66000020', 'published'),
  ('99000000-0000-4000-8000-000000000003', 'imp99thr', '匯入同名市場', '{}', '66000060', 'published'),
  ('99000000-0000-4000-8000-000000000004', 'imp99fou', '匯入別名對象', '{匯入同名市場,匯入別名專用}', '66000030', 'published'),
  ('99000000-0000-4000-8000-000000000007', 'imp99sev', '匯入草稿市場', '{}', '66000050', 'draft'),
  ('99000000-0000-4000-8000-000000000011', 'imp99s01', '匯入六個同名', '{}', '66000010', 'published'),
  ('99000000-0000-4000-8000-000000000012', 'imp99s02', '匯入六個同名', '{}', '66000020', 'published'),
  ('99000000-0000-4000-8000-000000000013', 'imp99s03', '匯入六個同名', '{}', '66000030', 'published'),
  ('99000000-0000-4000-8000-000000000014', 'imp99s04', '匯入六個同名', '{}', '66000040', 'published'),
  ('99000000-0000-4000-8000-000000000015', 'imp99s05', '匯入六個同名', '{}', '66000050', 'published'),
  ('99000000-0000-4000-8000-000000000016', 'imp99s06', '匯入六個同名', '{}', '66000060', 'published')
) as v(id, short_id, name, aliases, district, status)
join public.districts d on d.code = v.district;
insert into public.venues (id, short_id, name, location, location_method, status, legal_basis, venue_kind, source_id,
                           merged_into_id)
select '99000000-0000-4000-8000-000000000005'::uuid, 'imp99fiv', '匯入已合併市場', d.centroid, 'pin'::public.location_method,
       'merged'::public.venue_status, 'public_market'::public.legal_basis, 'public_market'::public.venue_kind,
       '99000000-0000-4000-8000-0000000000a1'::uuid, '99000000-0000-4000-8000-000000000001'::uuid
from public.districts d where d.code = '66000010';
insert into public.venues (id, short_id, name, location, location_method, status, legal_basis, venue_kind, source_id,
                           deleted_at, deleted_reason)
select '99000000-0000-4000-8000-000000000006'::uuid, 'imp99six', '匯入已刪除市場', d.centroid, 'pin'::public.location_method,
       'published'::public.venue_status, 'public_market'::public.legal_basis, 'public_market'::public.venue_kind,
       '99000000-0000-4000-8000-0000000000a1'::uuid, now(), '測試：建錯了'
from public.districts d where d.code = '66000040';

-- 「匯入時段測試市場」既有的時段與方案
insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, note, source_id,
                                   valid_during)
values
  -- 沒整理過的舊資料（星期沒排序）：整理後一樣的時段要算重複
  ('99000000-0000-4000-8000-000000000001', 'evening_market', '{"kind":"weekly","byday":[7,6]}', '15:00', '18:00', false,
   '既有黃昏市場', '99000000-0000-4000-8000-0000000000a1', daterange(null, null)),
  -- 已結束的舊時段：一樣的時段可以再匯入
  ('99000000-0000-4000-8000-000000000001', 'night_market', '{"kind":"weekly","byday":[5]}', '18:00', '23:00', false,
   '已結束夜市', '99000000-0000-4000-8000-0000000000a1', daterange(null, public.taipei_today()));
insert into public.stall_fee_plans (venue_id, plan_label, goods_scope, valid_during, source_id)
values
  ('99000000-0000-4000-8000-000000000001', '既有方案', 'any', daterange(public.taipei_today() - 30, null),
   '99000000-0000-4000-8000-0000000000a1'),
  ('99000000-0000-4000-8000-000000000001', '過期方案', 'any',
   daterange(public.taipei_today() - 60, public.taipei_today() - 30), '99000000-0000-4000-8000-0000000000a1'),
  ('99000000-0000-4000-8000-000000000001', '未來方案', 'any', daterange(public.taipei_today() + 30, null),
   '99000000-0000-4000-8000-0000000000a1'),
  -- 舊資料的名稱前後有全形空白（U+3000）：去空白後一樣也算重複
  ('99000000-0000-4000-8000-000000000001', pg_catalog.chr(12288) || '帶空白方案' || pg_catalog.chr(12288), 'any',
   daterange(public.taipei_today() - 30, null), '99000000-0000-4000-8000-0000000000a1');

-- ---------------------------------------------------------------------
-- 結構
-- ---------------------------------------------------------------------
do $$
declare
  v_fn constant regprocedure := 'private.import_resolve_venue(jsonb)'::regprocedure;
begin
  assert (select p.provolatile = 's' from pg_catalog.pg_proc p where p.oid = v_fn), 'import_resolve_venue 是 stable';
  assert (select 'search_path=""' = any (p.proconfig) from pg_catalog.pg_proc p where p.oid = v_fn),
    'import_resolve_venue 固定 search_path';
  assert not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = v_fn),
    'import_resolve_venue 不是 SECURITY DEFINER（只由套用函式呼叫）';
  assert not has_function_privilege('anon', v_fn, 'execute'), 'anon 不能直接呼叫 import_resolve_venue';
  assert not has_function_privilege('authenticated', v_fn, 'execute'), 'authenticated 不能直接呼叫 import_resolve_venue';
  assert private.import_allowed_keys('venue_sessions') = array[
    'venue_id', 'venue_short_id', 'venue_name', 'district_name',
    'session_type', 'recurrence', 'opens_at', 'closes_at', 'note'], '時段可用鍵：場地 4 個＋表單 5 個';
  assert private.import_allowed_keys('stall_fee_plans') = array[
    'venue_id', 'venue_short_id', 'venue_name', 'district_name',
    'plan_label', 'goods_scope', 'stall_width_m', 'stall_depth_m', 'size_note',
    'power_available', 'water_available', 'restrictions', 'note', 'components'], '攤位費可用鍵：場地 4 個＋表單 10 個';
  assert not (private.import_allowed_keys('venue_sessions')
              && array['verification_level', 'verified_at', 'valid_during', 'closes_next_day']), '時段：拿掉的鍵';
  assert not (private.import_allowed_keys('stall_fee_plans')
              && array['verification_level', 'verified_at', 'valid_during', 'observed_at', 'location_tier']), '攤位費：拿掉的鍵';
end
$$;

-- ---------------------------------------------------------------------
-- 營業時段
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_one constant uuid := '99000000-0000-4000-8000-000000000001';
  v_start jsonb;
  v_b uuid;
  v_res jsonb;
  v_s jsonb;
  v_list jsonb;
  v_where text;
begin
  v_start := public.admin_start_import('venue_sessions', '營業時段.csv',
    '{"kind":"organizer_notice","title":"自治會提供的營業時段"}');
  v_b := (v_start ->> 'batch_id')::uuid;
  perform pg_catalog.set_config('vltest.s_source', v_start ->> 'source_id', true);

  assert public.admin_import_rows(v_b, pg_catalog.jsonb_build_array(
    -- 1 代碼大寫、前後有全形與半形空白＋名稱核對；星期沒排序 → 整理；備註去空白
    vltest.r99(1, pg_catalog.jsonb_build_object(
      'venue_short_id', pg_catalog.chr(12288) || 'IMP99ONE ', 'venue_name', '匯入時段測試市場',
      'session_type', 'morning_market', 'recurrence', '{"kind":"weekly","byday":[7,6]}'::jsonb,
      'opens_at', '06:00', 'closes_at', '12:00', 'note', '  第1列  ')),
    -- 2 只有名稱（中間有空白也找得到）；每天、空的公休 → 每天；跨午夜
    vltest.r99(2, '{"venue_name":"匯入 時段測試市場","session_type":"night_market","recurrence":{"kind":"daily","except_byday":[]},"opens_at":"17:00","closes_at":"01:00","note":"第2列"}'),
    -- 3 別名（臺／台不計）；7 天全選 → 每天
    vltest.r99(3, '{"venue_name":"台中時段別名","session_type":"daytime_market","recurrence":{"kind":"weekly","byday":[1,2,3,4,5,6,7]},"opens_at":"09:00","closes_at":"15:00","note":"第3列"}'),
    -- 4 營業日是 JSON 字串（Dashboard 的舊寫法）；農曆日排序；沒有時間
    vltest.r99(4, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'session_type', 'temple_fair',
      'recurrence', '{"kind":"lunar_monthly","days":[15,1]}'::text, 'note', '第4列')),
    -- 5 和既有（沒整理過）的黃昏市場一樣 → 重複
    vltest.r99(5, '{"venue_name":"匯入時段測試市場","session_type":"evening_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"15:00","closes_at":"18:00","note":"第5列"}'),
    -- 6 和第 1 列一樣（同一個檔案；備註不同也算）→ 重複
    vltest.r99(6, '{"venue_short_id":"imp99one","session_type":"morning_market","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"06:00","closes_at":"12:00","note":"第6列"}'),
    -- 7 和已結束的舊時段一樣 → 可以新增
    vltest.r99(7, '{"venue_short_id":"imp99one","session_type":"night_market","recurrence":{"kind":"weekly","byday":[5]},"opens_at":"18:00","closes_at":"23:00","note":"第7列"}'),
    vltest.r99(8, '{"venue_short_id":"imp99one","session_type":"flea_market","recurrence":{"kind":"weekly","byday":[1]},"note":"第8列"}'),
    vltest.r99(9, '{"venue_short_id":"imp99one","session_type":"other","recurrence":{"kind":"weekly","byday":[1]},"opens_at":"25:00","note":"第9列"}'),
    vltest.r99(10, '{"venue_short_id":"imp99one","session_type":"other","recurrence":{"kind":"weekly","byday":[1]},"opens_at":"10:00","closes_at":"10:00","note":"第10列"}'),
    vltest.r99(11, '{"venue_short_id":"imp99one","session_type":"other","recurrence":{"kind":"weekly","byday":[2]},"verification_level":"official_confirmed","note":"第11列"}'),
    vltest.r99(12, '{"venue_short_id":"imp99one","session_type":"other","recurrence":{"kind":"weekly","byday":[2]},"valid_during":"[2026-01-01,)","closes_next_day":true,"note":"第12列"}'),
    vltest.r99(13, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'session_type', 'other',
      'recurrence', '{"kind":"weekly","byday":[3]}'::jsonb, 'note', pg_catalog.repeat('長', 201))),
    vltest.r99(14, '{"venue_short_id":"imp99one","session_type":"other","recurrence":"每週六","note":"第14列"}'),
    vltest.r99(15, '{"venue_short_id":"zzzz9999","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第15列"}'),
    vltest.r99(16, '{"venue_short_id":"imp99two","venue_name":"匯入時段測試市場","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第16列"}'),
    -- 17 代碼＋別名也對得上
    vltest.r99(17, '{"venue_short_id":"imp99fou","venue_name":"匯入別名專用","session_type":"other","recurrence":{"kind":"weekly","byday":[3]},"opens_at":"08:00","closes_at":"10:00","note":"第17列"}'),
    vltest.r99(18, '{"venue_short_id":"imp99fiv","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第18列"}'),
    vltest.r99(19, '{"venue_short_id":"imp99six","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第19列"}'),
    -- 20 同名兩個（南區那個的別名也是這個名稱，但有正式名稱相同的就不看別名）
    vltest.r99(20, '{"venue_name":"匯入同名市場","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第20列"}'),
    vltest.r99(21, '{"venue_name":"匯入同名市場","district_name":"西屯區","session_type":"evening_market","recurrence":{"kind":"weekly","byday":[2]},"opens_at":"16:00","closes_at":"19:00","note":"第21列"}'),
    vltest.r99(22, '{"venue_name":"匯入同名市場","district_name":"台中市 東區","session_type":"evening_market","recurrence":{"kind":"weekly","byday":[2]},"opens_at":"16:00","closes_at":"19:00","note":"第22列"}'),
    vltest.r99(23, '{"venue_name":"匯入同名市場","district_name":"台中東區","session_type":"morning_market","recurrence":{"kind":"weekly","byday":[3]},"opens_at":"07:00","closes_at":"11:00","note":"第23列"}'),
    -- 24 南區沒有正式名稱相同的 → 用南區的別名
    vltest.r99(24, '{"venue_name":"匯入同名市場","district_name":"南區","session_type":"night_market","recurrence":{"kind":"weekly","byday":[6]},"opens_at":"18:00","closes_at":"23:00","note":"第24列"}'),
    vltest.r99(25, '{"venue_name":"匯入同名市場","district_name":"北屯區","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第25列"}'),
    vltest.r99(26, '{"venue_name":"匯入六個同名","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第26列"}'),
    vltest.r99(27, '{"session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第27列"}'),
    vltest.r99(28, '{"venue_name":123,"session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第28列"}'),
    vltest.r99(29, pg_catalog.jsonb_build_object('venue_name', pg_catalog.repeat('名', 101), 'session_type', 'other',
      'recurrence', '{"kind":"weekly","byday":[4]}'::jsonb, 'note', '第29列')),
    -- 30 草稿場地也可以（剛匯入的場地是草稿）
    vltest.r99(30, '{"venue_name":"匯入草稿市場","session_type":"weekend_fair","recurrence":{"kind":"weekly","byday":[6,7]},"opens_at":"09:00","closes_at":"17:00","note":"第30列"}'),
    -- 31 venue_id（Dashboard 的寫法）；不定期的說明去空白
    vltest.r99(31, '{"venue_id":"99000000-0000-4000-8000-000000000007","session_type":"other","recurrence":{"kind":"irregular","note":"  依公告  "},"note":"第31列"}'),
    vltest.r99(32, '{"venue_id":"not-a-uuid","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第32列"}'),
    pg_catalog.jsonb_build_object('row_no', 33, 'action', 'update', 'raw',
      '{"venue_short_id":"imp99one","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第33列"}'::jsonb),
    pg_catalog.jsonb_build_object('row_no', 34, 'action', 'skip', 'raw',
      '{"venue_short_id":"imp99one","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第34列"}'::jsonb),
    vltest.r99(35, '{"venue_name":"「」","session_type":"other","recurrence":{"kind":"weekly","byday":[4]},"note":"第35列"}'),
    -- 36 只知道是哪一種市場（營業日未提供、沒有時間）；37 同一種市場再寫一次 → 重複
    vltest.r99(36, '{"venue_short_id":"imp99one","session_type":"evening_market","recurrence":{"kind":"unknown"},"note":"第36列"}'),
    vltest.r99(37, '{"venue_name":"匯入時段測試市場","session_type":"evening_market","recurrence":{"kind":"unknown"},"note":"第37列"}')
  )) = 37, '寫入 37 列';

  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'processed')::int = 37, '處理 37 列：' || v_res::text;
  assert (v_res ->> 'applied')::int = 13, '新增 13 列：' || v_res::text;
  assert (v_res ->> 'errors')::int = 23, '23 列有問題：' || v_res::text;
  assert (v_res ->> 'remaining')::int = 0 and v_res ->> 'batch_status' = 'applied', '全部處理完：' || v_res::text;

  -- 寫入的內容
  v_s := vltest.sess('第1列');
  assert v_s ->> 'venue_id' = v_one::text, '第 1 列：代碼大寫、前後空白（含全形）也找得到；備註去空白';
  assert v_s -> 'recurrence' = '{"kind":"weekly","byday":[6,7]}', '第 1 列：星期排序';
  assert v_s ->> 'opens_at' = '06:00:00' and v_s ->> 'closes_at' = '12:00:00', '第 1 列：時間';
  assert (v_s ->> 'closes_next_day')::boolean is false, '第 1 列：當天收攤';
  assert v_s ->> 'verification_level' = 'unverified', '匯入的時段一律待驗證';
  assert v_s -> 'verified_at' = 'null'::jsonb, '匯入的時段沒有確認時間';
  assert v_s ->> 'source_id' = current_setting('vltest.s_source'), '來源是這次匯入建立的來源';
  assert v_s ->> 'valid_during' = '(,)', '沒有期間限制（與表單相同）';
  assert vltest.irow(v_b, 1) ->> 'match_venue_id' = v_one::text and vltest.irow(v_b, 1) ->> 'applied_at' is not null,
    '第 1 列：記下場地、標記已處理';
  assert vltest.sess('第2列') -> 'recurrence' = '{"kind":"daily"}' and (vltest.sess('第2列') ->> 'closes_next_day')::boolean,
    '第 2 列：名稱（空白不計）、空的公休 → 每天、跨午夜';
  assert vltest.sess('第3列') ->> 'venue_id' = v_one::text and vltest.sess('第3列') -> 'recurrence' = '{"kind":"daily"}',
    '第 3 列：別名（臺／台不計）、7 天 → 每天';
  assert vltest.sess('第4列') -> 'recurrence' = '{"kind":"lunar_monthly","days":[1,15]}', '第 4 列：JSON 字串、農曆日排序';
  assert vltest.sess('第4列') -> 'opens_at' = 'null'::jsonb, '第 4 列：沒有時間';
  assert vltest.sess('第5列') is null and vltest.sess('第6列') is null, '重複的沒有新增';
  assert vltest.ierr(v_b, 5) = '這個場地（代碼 imp99one）已經有一樣的時段（類型、營業日、時間都相同），沒有新增；不用處理',
    '第 5 列：和既有沒整理過的時段一樣 → 重複';
  assert vltest.irow(v_b, 5) ->> 'match_venue_id' = v_one::text, '重複：記下場地（App 可以打開）';
  assert vltest.ierr(v_b, 6) like '這個場地（代碼 imp99one）已經有一樣的時段%', '第 6 列：同一個檔案前面的列 → 重複（備註不同也算）';
  assert vltest.sess('第7列') is not null, '第 7 列：和已結束的時段一樣可以新增';
  assert vltest.ierr(v_b, 8) = '不認得的時段類型：flea_market', '第 8 列：時段類型';
  assert vltest.ierr(v_b, 9) like '開始時間要寫成 HH:MM%', '第 9 列：時間格式';
  assert vltest.ierr(v_b, 10) = '開始和結束時間不能一樣', '第 10 列：開始＝結束';
  assert vltest.ierr(v_b, 11) = '不支援的欄位：verification_level', '第 11 列：不能自己指定可信度';
  assert vltest.ierr(v_b, 12) = '不支援的欄位：closes_next_day, valid_during', '第 12 列：期間、跨午夜不能自己指定';
  assert vltest.ierr(v_b, 13) = '備註最多 200 字', '第 13 列：備註長度';
  assert vltest.ierr(v_b, 14) like '營業日的格式不對%', '第 14 列：營業日不是 JSON';
  assert vltest.ierr(v_b, 15) = '找不到場地代碼「zzzz9999」：可能打錯了，或場地已經刪除', '第 15 列：找不到代碼';
  assert vltest.ierr(v_b, 16)
         = '場地代碼「imp99two」是「匯入同名市場」，和這一列的場地名稱「匯入時段測試市場」對不上；請確認是哪一個場地',
    '第 16 列：代碼和名稱對不上';
  assert vltest.sess('第17列') ->> 'venue_id' = '99000000-0000-4000-8000-000000000004', '第 17 列：代碼＋別名對得上';
  assert vltest.ierr(v_b, 18) = '場地代碼「imp99fiv」已經合併到另一個場地（代碼 imp99one），請改填新的代碼', '第 18 列：已合併';
  assert vltest.ierr(v_b, 19) = '場地代碼「imp99six」的場地已經刪除', '第 19 列：已刪除';
  assert vltest.ierr(v_b, 20) = '名稱是「匯入同名市場」的場地有 2 個（代碼 imp99thr、imp99two），請填「行政區」或改填場地代碼',
    '第 20 列：同名兩個（別名相同的不算）';
  assert vltest.sess('第21列') ->> 'venue_id' = '99000000-0000-4000-8000-000000000003', '第 21 列：區名';
  assert vltest.sess('第22列') ->> 'venue_id' = '99000000-0000-4000-8000-000000000002', '第 22 列：縣市全名＋區名（台、空白不計）';
  assert vltest.sess('第23列') ->> 'venue_id' = '99000000-0000-4000-8000-000000000002', '第 23 列：縣市短名＋區名';
  assert vltest.sess('第24列') ->> 'venue_id' = '99000000-0000-4000-8000-000000000004',
    '第 24 列：那一區沒有正式名稱相同的 → 用那一區的別名';
  assert vltest.ierr(v_b, 25) like
    '名稱或別名是「匯入同名市場」的場地不在「北屯區」（在：%）；請確認行政區（例：西屯區、臺中市西屯區），或改填場地代碼',
    '第 25 列：不在那一區';
  v_where := pg_catalog.substring(vltest.ierr(v_b, 25), '（在：([^）]*)）');
  assert (select pg_catalog.array_agg(t order by t) from pg_catalog.unnest(pg_catalog.string_to_array(v_where, '、')) as t)
         = (select pg_catalog.array_agg(t order by t) from pg_catalog.unnest(array['東區', '西屯區', '南區']) as t),
    '第 25 列：說名稱或別名相同的場地在哪些區：' || coalesce(v_where, '');
  assert vltest.ierr(v_b, 26)
         = '名稱是「匯入六個同名」的場地有 6 個（代碼 imp99s01、imp99s02、imp99s03、imp99s04、imp99s05…），請填「行政區」或改填場地代碼',
    '第 26 列：代碼最多列 5 個';
  assert vltest.ierr(v_b, 27) = '缺少場地：請填「場地代碼」或「場地名稱」', '第 27 列：沒有場地';
  assert vltest.ierr(v_b, 28) = '場地代碼、場地名稱、行政區要是文字', '第 28 列：名稱不是文字';
  assert vltest.ierr(v_b, 29) = '場地名稱不能超過 100 字', '第 29 列：名稱太長';
  assert vltest.sess('第30列') ->> 'venue_id' = '99000000-0000-4000-8000-000000000007', '第 30 列：草稿場地';
  assert vltest.sess('第31列') -> 'recurrence' = '{"kind":"irregular","note":"依公告"}', '第 31 列：venue_id、不定期說明去空白';
  assert vltest.ierr(v_b, 32) = '場地 id 格式不對（要是 uuid）', '第 32 列：id 格式';
  assert vltest.ierr(v_b, 33) = '營業時段、攤位費的匯入只能新增', '第 33 列：不能更新';
  assert vltest.irow(v_b, 34) ->> 'applied_at' is not null and vltest.ierr(v_b, 34) is null
         and vltest.sess('第34列') is null, '第 34 列：略過';
  assert vltest.ierr(v_b, 35) = '場地名稱「「」」只有空白或標點，找不到場地', '第 35 列：只有標點';
  assert vltest.sess('第36列') -> 'recurrence' = '{"kind":"unknown"}' and vltest.sess('第36列') -> 'opens_at' = 'null'::jsonb,
    '第 36 列：營業日未提供；這個場地原本有寫了星期的黃昏市場，不算同一個時段';
  assert vltest.ierr(v_b, 37) like '這個場地（代碼 imp99one）已經有一樣的時段%', '第 37 列：同一種市場、營業日都未提供 → 重複';
  assert vltest.n_sess(v_one) = 8, '「匯入時段測試市場」：既有 2 個＋新增 6 個';

  -- 與表單同一把場地鎖（交易結束才放）
  assert vltest.holds_advisory_lock('admin_add_session:' || v_one::text), '取了表單同一把場地鎖（新增時段）';
  assert vltest.holds_advisory_lock('admin_add_session:99000000-0000-4000-8000-000000000004'), '用別名找到的場地也取鎖';
  assert not vltest.holds_advisory_lock('admin_add_session:99000000-0000-4000-8000-000000000006'), '已刪除的場地不取鎖';
  assert not vltest.holds_advisory_lock('admin_add_fee_plan:' || v_one::text), '時段匯入不取攤位費的鎖';

  -- 批次列表與錯誤列
  v_list := public.admin_list_import_batches(5) -> 0;
  assert v_list ->> 'id' = v_b::text and v_list ->> 'entity_type' = 'venue_sessions', '最近的匯入：這個批次';
  assert (v_list ->> 'applied_rows')::int = 13 and (v_list ->> 'skipped_rows')::int = 1
         and (v_list ->> 'error_rows')::int = 23 and (v_list ->> 'pending_rows')::int = 0, '最近的匯入：即時列數';
  assert exists (select 1 from pg_catalog.jsonb_array_elements(public.admin_get_import_batch(v_b) -> 'errors') as e
                 where (e ->> 'row_no')::int = 5 and e ->> 'match_venue_id' = v_one::text), '錯誤列帶場地（重複）';
  assert exists (select 1 from pg_catalog.jsonb_array_elements(public.admin_get_import_batch(v_b) -> 'errors') as e
                 where (e ->> 'row_no')::int = 15 and e -> 'match_venue_id' = 'null'::jsonb), '找不到場地的錯誤列沒有場地';
end
$$;

-- ---------------------------------------------------------------------
-- 攤位費
-- ---------------------------------------------------------------------
do $$
declare
  v_one constant uuid := '99000000-0000-4000-8000-000000000001';
  v_rent constant jsonb := '[{"component":"rent","amount_min":1000,"unit":"per_month"}]';
  v_start jsonb;
  v_b uuid;
  v_res jsonb;
  v_p jsonb;
begin
  v_start := public.admin_start_import('stall_fee_plans', '攤位費.csv',
    '{"kind":"official_site","title":"市場官網的攤位費","url":"https://example.org/fees"}');
  v_b := (v_start ->> 'batch_id')::uuid;

  assert public.admin_import_rows(v_b, pg_catalog.jsonb_build_array(
    -- 1 名稱前後空白（含全形）、品項、尺寸、有電沒水、限制、三個費用項目
    vltest.r99(1, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one',
      'plan_label', pg_catalog.chr(12288) || '一般攤位 ', 'goods_scope', 'food', 'stall_width_m', 2.5, 'stall_depth_m', 2,
      'size_note', '轉角位', 'power_available', true, 'water_available', false, 'restrictions', '不可用明火',
      'note', '方案備註',
      'components', '[{"component":"rent","amount_min":3000,"unit":"per_month","note":"月租"},
                      {"component":"management","amount_min":500,"amount_max":800,"unit":"per_month"},
                      {"component":"deposit","amount_min":6000,"unit":"one_time","refundable":true}]'::jsonb)),
    -- 2 和第 1 列同名同品項（同一個檔案）→ 重複
    vltest.r99(2, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '一般攤位', 'goods_scope', 'food',
      'components', v_rent)),
    -- 3 同名、品項不同 → 另一個方案
    vltest.r99(3, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '一般攤位',
      'goods_scope', 'non_food', 'components', v_rent)),
    -- 4 和既有的現行方案同名（品項沒填＝不限）→ 重複
    vltest.r99(4, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '既有方案', 'components', v_rent)),
    -- 5 和已經過期的方案同名 → 可以新增
    vltest.r99(5, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '過期方案', 'components', v_rent)),
    -- 6 和還沒開始的方案同名 → 重複（期間會重疊）
    vltest.r99(6, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '未來方案', 'components', v_rent)),
    -- 7 既有方案的名稱前後有全形空白 → 去空白後一樣，重複
    vltest.r99(7, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '帶空白方案', 'components', v_rent)),
    vltest.r99(8, '{"venue_short_id":"imp99one","plan_label":"沒有項目"}'),
    vltest.r99(9, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '字串有電', 'power_available', 'yes',
      'components', v_rent)),
    vltest.r99(10, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '十三項',
      'components', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                'component', 'rent', 'amount_min', n * 100, 'unit', 'per_month') order by n)
                     from pg_catalog.generate_series(1, 13) as n))),
    vltest.r99(11, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '金額又百分比',
      'components', '[{"component":"commission","amount_min":100,"pct_min":5,"unit":"per_month"}]'::jsonb)),
    vltest.r99(12, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '百分比有單位',
      'components', '[{"component":"commission","pct_min":5,"unit":"per_month"}]'::jsonb)),
    vltest.r99(13, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '位置等級',
      'location_tier', 'premium', 'components', v_rent)),
    vltest.r99(14, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '自己指定期間',
      'valid_during', '[2026-01-01,)', 'observed_at', '2026-01-01', 'verification_level', 'official_confirmed',
      'verified_at', '2026-01-01T00:00:00+08:00', 'components', v_rent)),
    -- 15 抽成（百分比、範圍）
    vltest.r99(15, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '抽成方案',
      'components', '[{"component":"commission","pct_min":5,"pct_max":8.5,"note":"依營業額"}]'::jsonb)),
    vltest.r99(16, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '只有寬', 'stall_width_m', 2,
      'components', v_rent)),
    -- 17 剛好 12 項
    vltest.r99(17, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '十二項',
      'components', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                'component', 'rent', 'amount_min', n * 100, 'unit', 'per_month') order by n)
                     from pg_catalog.generate_series(1, 12) as n))),
    -- 18 名稱＋行政區
    vltest.r99(18, pg_catalog.jsonb_build_object('venue_name', '匯入同名市場', 'district_name', '西屯區',
      'plan_label', '西屯方案', 'components', v_rent)),
    vltest.r99(19, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', pg_catalog.repeat('名', 61),
      'components', v_rent)),
    vltest.r99(20, pg_catalog.jsonb_build_object('venue_short_id', 'imp99one', 'plan_label', '小數金額',
      'components', '[{"component":"rent","amount_min":3000.5,"unit":"per_month"}]'::jsonb))
  )) = 20, '寫入 20 列';

  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'applied')::int = 6, '新增 6 個方案：' || v_res::text;
  assert (v_res ->> 'errors')::int = 14, '14 列有問題：' || v_res::text;
  assert v_res ->> 'batch_status' = 'applied', '全部處理完：' || v_res::text;

  v_p := vltest.plan99(v_one, '一般攤位', 'food');
  assert v_p is not null, '第 1 列：名稱去頭尾空白（含全形）';
  assert (v_p ->> 'stall_width_m')::numeric = 2.5 and (v_p ->> 'stall_depth_m')::numeric = 2.0, '第 1 列：尺寸';
  assert v_p ->> 'size_note' = '轉角位' and v_p ->> 'restrictions' = '不可用明火' and v_p ->> 'note' = '方案備註',
    '第 1 列：文字欄位';
  assert (v_p ->> 'power_available')::boolean is true and (v_p ->> 'water_available')::boolean is false, '第 1 列：有電、沒有水';
  assert v_p ->> 'location_tier' = 'standard', '位置等級固定 standard（與表單相同）';
  assert v_p ->> 'verification_level' = 'unverified' and v_p -> 'verified_at' = 'null'::jsonb,
    '匯入的方案一律待驗證、沒有確認時間';
  assert v_p -> 'observed_at' = 'null'::jsonb, '沒有觀察日期';
  assert v_p ->> 'source_id' = (v_start ->> 'source_id'), '來源是這次匯入建立的來源';
  assert vltest.comps99((v_p ->> 'id')::uuid)
         = 'rent/3000/per_month/f/月租 | management/500/800/per_month/f | deposit/6000/one_time/t',
    '第 1 列：三個費用項目照送出的內容：' || coalesce(vltest.comps99((v_p ->> 'id')::uuid), '（沒有）');
  assert vltest.ierr(v_b, 2) = '這個場地（代碼 imp99one）已經有「一般攤位」（同樣品項範圍）的現行方案，沒有新增；'
                               || '要改價請到場地管理頁修改那個方案，另一種方案請換一個方案名稱',
    '第 2 列：同一個檔案前面的列 → 重複';
  assert vltest.irow(v_b, 2) ->> 'match_venue_id' = v_one::text, '重複：記下場地';
  assert vltest.plan99(v_one, '一般攤位', 'non_food') is not null, '第 3 列：品項不同 → 另一個方案';
  assert vltest.ierr(v_b, 4) like '這個場地（代碼 imp99one）已經有「既有方案」%', '第 4 列：既有的現行方案 → 重複';
  assert vltest.plan99(v_one, '過期方案', 'any') is not null, '第 5 列：過期的同名方案不算重複';
  assert vltest.ierr(v_b, 6) like '這個場地（代碼 imp99one）已經有「未來方案」%', '第 6 列：還沒開始的同名方案 → 重複';
  assert vltest.ierr(v_b, 7) like '這個場地（代碼 imp99one）已經有「帶空白方案」%', '第 7 列：既有名稱去空白後一樣 → 重複';
  assert vltest.ierr(v_b, 8) = '請至少填一個費用項目（例：攤位租金）', '第 8 列：沒有費用項目';
  assert vltest.ierr(v_b, 9) = '有沒有電、水只能是有（true）、沒有（false）或不知道（null）', '第 9 列：字串的有電';
  assert vltest.ierr(v_b, 10) = '費用項目最多 12 項', '第 10 列：13 項';
  assert vltest.ierr(v_b, 11) = '第 1 項費用要填金額或百分比其中一種', '第 11 列：金額又百分比';
  assert vltest.ierr(v_b, 12) = '第 1 項費用是百分比（營業額比例），不用填計費單位', '第 12 列：百分比有單位';
  assert vltest.ierr(v_b, 13) = '不支援的欄位：location_tier', '第 13 列：位置等級';
  assert vltest.ierr(v_b, 14) = '不支援的欄位：observed_at, valid_during, verification_level, verified_at',
    '第 14 列：期間、可信度不能自己指定';
  assert vltest.comps99((vltest.plan99(v_one, '抽成方案', 'any') ->> 'id')::uuid) = 'commission/5.00/8.50/f/依營業額',
    '第 15 列：抽成範圍：' || coalesce(vltest.comps99((vltest.plan99(v_one, '抽成方案', 'any') ->> 'id')::uuid), '（沒有）');
  assert vltest.ierr(v_b, 16) = '攤位寬、深要一起填（只知道一邊就寫在尺寸說明）', '第 16 列：只有寬';
  assert pg_catalog.array_length(pg_catalog.string_to_array(
           vltest.comps99((vltest.plan99(v_one, '十二項', 'any') ->> 'id')::uuid), ' | '), 1) = 12, '第 17 列：剛好 12 項可以';
  assert vltest.plan99('99000000-0000-4000-8000-000000000003', '西屯方案', 'any') is not null, '第 18 列：名稱＋行政區';
  assert vltest.ierr(v_b, 19) = '方案名稱要 1–60 字', '第 19 列：名稱太長';
  assert vltest.ierr(v_b, 20) = '第 1 項費用的金額要是整數（新台幣元）', '第 20 列：小數金額';
  assert vltest.n_plans(v_one) = 9, '「匯入時段測試市場」：既有 4 個＋新增 5 個';

  assert vltest.holds_advisory_lock('admin_add_fee_plan:' || v_one::text), '取了表單同一把場地鎖（新增攤位費）';
  assert vltest.holds_advisory_lock('admin_add_fee_plan:99000000-0000-4000-8000-000000000003'), '用名稱找到的場地也取鎖';
end
$$;

-- ---------------------------------------------------------------------
-- 新聞報導當來源：從匯入一路到場地頁
-- ---------------------------------------------------------------------
do $$
declare
  v_xitun constant uuid := '99000000-0000-4000-8000-000000000003';
  v_start jsonb;
  v_res jsonb;
  v_p jsonb;
begin
  v_start := public.admin_start_import('stall_fee_plans', '新聞寫的攤位費.csv',
    '{"kind":"news","title":"公有市場豬肉攤免租金一個月","publisher":"測試日報","url":"https://news.example.org/rent/1"}');
  perform public.admin_import_rows((v_start ->> 'batch_id')::uuid, pg_catalog.jsonb_build_array(vltest.r99(1,
    '{"venue_name":"匯入同名市場","district_name":"西屯區","plan_label":"豬肉攤","goods_scope":"food",
      "note":"2025 年 10 月 29 日的報導：每月租金 2000 至 6000 元不等。",
      "components":[{"component":"rent","amount_min":2000,"amount_max":6000,"unit":"per_month"}]}')));
  v_res := public.admin_apply_import_batch((v_start ->> 'batch_id')::uuid);
  assert (v_res ->> 'applied')::int = 1 and v_res ->> 'batch_status' = 'applied', '新聞的攤位費寫得進去：' || v_res::text;
  v_p := vltest.plan99(v_xitun, '豬肉攤', 'food');
  assert v_p ->> 'verification_level' = 'unverified' and v_p -> 'verified_at' = 'null'::jsonb,
    '有報導不等於有人確認過：待驗證、沒有確認時間';
  assert v_p ->> 'source_id' = v_start ->> 'source_id', '來源是那一篇報導';

  v_start := public.admin_start_import('venue_sessions', '新聞寫的營業時段.csv',
    '{"kind":"news","title":"新夜市每週二五營業","publisher":"測試日報","url":"https://news.example.org/hours/1"}');
  perform public.admin_import_rows((v_start ->> 'batch_id')::uuid, pg_catalog.jsonb_build_array(vltest.r99(1,
    '{"venue_name":"匯入同名市場","district_name":"西屯區","session_type":"night_market","recurrence":{"kind":"weekly","byday":[2,5]},
      "opens_at":"17:00","closes_at":"23:00","note":"2026 年 3 月 6 日的報導"}')));
  v_res := public.admin_apply_import_batch((v_start ->> 'batch_id')::uuid);
  assert (v_res ->> 'applied')::int = 1, '新聞的營業時段寫得進去：' || v_res::text;
  assert vltest.sess('2026 年 3 月 6 日的報導') ->> 'verification_level' is not distinct from 'unverified', '時段也是待驗證';
end
$$;
reset role;

-- 攤販（匿名）打開場地頁：看得到是哪一家媒體的哪一篇
select vltest.set_claims(null, 'aal1', 'anon');
set local role anon;
do $$
declare
  v_d constant jsonb := public.get_venue_detail('99000000-0000-4000-8000-000000000003');
  v_fee jsonb;
  v_sess jsonb;
begin
  select f into v_fee from pg_catalog.jsonb_array_elements(v_d -> 'fee_plans') as f where f ->> 'plan_label' = '豬肉攤';
  assert v_fee #>> '{source,kind}' = 'news' and v_fee #>> '{source,publisher}' = '測試日報'
     and v_fee #>> '{source,title}' = '公有市場豬肉攤免租金一個月' and v_fee #>> '{source,url}' = 'https://news.example.org/rent/1',
    '場地頁的攤位費來源：' || coalesce(v_fee::text, '（沒有）');
  assert v_fee ->> 'verification_level' = 'unverified', '場地頁：攤位費待驗證';
  select s into v_sess from pg_catalog.jsonb_array_elements(v_d -> 'sessions') as s where s ->> 'note' = '2026 年 3 月 6 日的報導';
  assert v_sess #>> '{source,kind}' = 'news' and v_sess #>> '{source,title}' = '新夜市每週二五營業',
    '場地頁的營業時段來源：' || coalesce(v_sess::text, '（沒有）');
end
$$;
reset role;
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;

-- ---------------------------------------------------------------------
-- Dashboard 建的時段批次沒有來源 → 錯誤列（每筆易變事實都要有來源）
-- ---------------------------------------------------------------------
do $$
declare
  v_b uuid;
  v_res jsonb;
begin
  v_b := public.admin_create_import_batch('venue_sessions');
  perform public.admin_import_rows(v_b, pg_catalog.jsonb_build_array(vltest.r99(1,
    '{"venue_short_id":"imp99sev","session_type":"other","recurrence":{"kind":"weekly","byday":[1]},"note":"沒有來源"}')));
  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'errors')::int = 1 and v_res ->> 'batch_status' = 'failed', '沒有來源：錯誤列、批次失敗：' || v_res::text;
  assert vltest.ierr(v_b, 1) like '這個匯入批次沒有資料來源%', '沒有來源：說明每筆都要有來源';
  assert vltest.sess('沒有來源') is null, '沒有來源：沒有新增';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 暫時性的錯誤：整次呼叫失敗、交易回復，重送後照常（不記成永久的錯誤列）
--   用 trigger 依備註丟出 55P03（取鎖逾時）或 40P01（deadlock）模擬（單一連線測不出真的 deadlock）
-- ---------------------------------------------------------------------
create function vltest.tg_transient() returns trigger
language plpgsql as $$
begin
  if new.note = '模擬取鎖逾時' then
    raise exception '模擬：取鎖逾時' using errcode = '55P03';
  elsif new.note = '模擬死結' then
    raise exception '模擬：deadlock' using errcode = '40P01';
  end if;
  return new;
end
$$;
create trigger t00_vltest_transient before insert on public.venue_sessions
  for each row execute function vltest.tg_transient();

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_b uuid;
  v_res jsonb;
  v_status text;
begin
  v_b := (public.admin_start_import('venue_sessions', '暫時性.csv', '{"kind":"other","title":"暫時性錯誤測試"}') ->> 'batch_id')::uuid;
  perform public.admin_import_rows(v_b, pg_catalog.jsonb_build_array(
    vltest.r99(1, '{"venue_short_id":"imp99sev","session_type":"other","recurrence":{"kind":"weekly","byday":[1]},"note":"暫時性第1列"}'),
    vltest.r99(2, '{"venue_short_id":"imp99sev","session_type":"other","recurrence":{"kind":"weekly","byday":[2]},"note":"模擬取鎖逾時"}')));
  v_status := vltest.bstatus(v_b);

  begin
    perform public.admin_apply_import_batch(v_b);
    raise exception 'TEST FAIL: 取鎖逾時應該讓整次呼叫失敗';
  exception when lock_not_available then
    null;
  end;
  assert vltest.sess('暫時性第1列') is null, '取鎖逾時：同一次處理的前一列也回復（沒有寫入）';
  assert vltest.irow(v_b, 1) ->> 'applied_at' is null and vltest.ierr(v_b, 1) is null, '取鎖逾時：第 1 列回到還沒處理';
  assert vltest.ierr(v_b, 2) is null, '取鎖逾時：不記成這一列的永久錯誤';
  assert vltest.bstatus(v_b) = v_status, '取鎖逾時：批次狀態不變';

  perform vltest.set_row_note(v_b, 2, '模擬死結');
  begin
    perform public.admin_apply_import_batch(v_b);
    raise exception 'TEST FAIL: deadlock 應該讓整次呼叫失敗';
  exception when deadlock_detected then
    null;
  end;
  assert vltest.ierr(v_b, 2) is null and vltest.irow(v_b, 2) ->> 'applied_at' is null, 'deadlock：不記成這一列的永久錯誤';
  assert vltest.sess('暫時性第1列') is null, 'deadlock：前一列也回復';

  -- 排除後重送：照常新增
  perform vltest.set_row_note(v_b, 2, '暫時性第2列');
  v_res := public.admin_apply_import_batch(v_b);
  assert (v_res ->> 'applied')::int = 2 and v_res ->> 'batch_status' = 'applied', '重送後兩列都新增：' || v_res::text;
  assert vltest.sess('暫時性第1列') is not null and vltest.sess('暫時性第2列') is not null, '重送後寫入';
end
$$;
reset role;

rollback;
\o
