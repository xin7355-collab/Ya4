-- =====================================================================
-- 測試 44：分享招商清單用的公告網址 v_recruitment_notices（20261227000002）
--   - 結構：security_invoker；欄位剛好是 App 要的 7 個（多一個就可能把內部欄位公開）；anon 與登入者只能讀
--   - 哪幾筆：現在能報名的（招商中：還沒到截止時刻、報名期間還沒過；常態招商）。截止時刻已到、期間最後一天是昨天、已額滿、
--     已截止、尚未公告、已刪除的招商不列；草稿、暫停營業、已歇業、合併掉、已刪除的場地不列
--   - 和「找攤位 → 只看招商中」（find_venues）同一批場地：匿名者、一般帳號、審核員、管理員都比一次
--   - 內容：報名期間、截止時刻、報名網址照原本的值；來源網址是那一筆招商的來源（不是場地的）；沒有來源 → null
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  v_role text;
  v_priv text;
begin
  assert (select c.reloptions @> array['security_invoker=true'] from pg_class c
          where c.oid = 'public.v_recruitment_notices'::regclass), '必須是 security_invoker';
  assert (select array_agg(a.attname::text order by a.attnum) from pg_attribute a
          where a.attrelid = 'public.v_recruitment_notices'::regclass and a.attnum > 0 and not a.attisdropped)
       = array['id', 'venue_id', 'status', 'apply_window', 'deadline_at', 'apply_url', 'source_url'], '欄位剛好是 App 要的 7 個';
  foreach v_role in array array['anon', 'authenticated'] loop
    assert has_table_privilege(v_role, 'public.v_recruitment_notices', 'SELECT'), v_role || ' 可以讀';
    foreach v_priv in array array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      assert not has_table_privilege(v_role, 'public.v_recruitment_notices', v_priv), v_role || ' 不該有 ' || v_priv;
    end loop;
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- 準備（postgres）：一個已發佈的場地放各種狀態的招商；其他狀態的場地各放一筆常態招商
-- ---------------------------------------------------------------------
insert into public.data_sources (id, kind, title, publisher, url, license, note, created_by)
values
  ('44444444-0000-4000-8000-0000000000d1', 'organizer_notice', '44 招商公告', '44 市場處', 'https://example.com/44/notice',
   'fact_only', 'INTERNAL 44', vltest.admin_id()),
  ('44444444-0000-4000-8000-0000000000d2', 'gov_open_data', '44 場地名冊', '44 市場處', 'https://example.com/44/venue',
   'ogdl_tw_v1', 'INTERNAL 44', vltest.admin_id()),
  ('44444444-0000-4000-8000-0000000000d3', 'organizer_notice', '44 沒有網址的公告', '44 自治會', null,
   'fact_only', 'INTERNAL 44', vltest.admin_id());

insert into public.venues (id, name, location, location_method, status, is_demo, source_id, legal_basis)
values
  ('44444444-0000-4000-8000-000000000001', '44 各種招商市場', 'SRID=4326;POINT(120.6267 24.18305)', 'pin', 'published', true,
   '44444444-0000-4000-8000-0000000000d2', 'public_market'),
  ('44444444-0000-4000-8000-000000000002', '44 合法性未查證市集', 'SRID=4326;POINT(120.6268 24.18306)', 'pin', 'published', true,
   null, 'unknown'),
  ('44444444-0000-4000-8000-000000000003', '44 都不能報名市場', 'SRID=4326;POINT(120.6269 24.18307)', 'pin', 'published', true,
   null, 'public_market'),
  ('44444444-0000-4000-8000-000000000004', '44 草稿市場', 'SRID=4326;POINT(120.6270 24.18308)', 'pin', 'draft', true, null, 'public_market'),
  ('44444444-0000-4000-8000-000000000005', '44 暫停營業市場', 'SRID=4326;POINT(120.6271 24.18309)', 'pin', 'temporarily_closed', true,
   null, 'public_market'),
  ('44444444-0000-4000-8000-000000000006', '44 已歇業市場', 'SRID=4326;POINT(120.6272 24.18310)', 'pin', 'permanently_closed', true,
   null, 'public_market'),
  ('44444444-0000-4000-8000-000000000007', '44 已刪除市場', 'SRID=4326;POINT(120.6273 24.18311)', 'pin', 'published', true,
   null, 'public_market');
insert into public.venues (id, name, location, location_method, status, is_demo, merged_into_id)
values ('44444444-0000-4000-8000-000000000008', '44 合併掉的市場', 'SRID=4326;POINT(120.6274 24.18312)', 'pin', 'merged', true,
        '44444444-0000-4000-8000-000000000001');

insert into public.recruitments (id, venue_id, status, apply_window, deadline_at, apply_url, source_id, deleted_at, deleted_reason)
values
  -- 能報名的 6 筆
  ('44444444-0000-4000-8000-000000000101', '44444444-0000-4000-8000-000000000001', 'open',
   daterange(public.taipei_today() - 5, public.taipei_today() + 1), now() + interval '1 minute', 'https://example.com/44/apply',
   '44444444-0000-4000-8000-0000000000d1', null, null),
  ('44444444-0000-4000-8000-000000000102', '44444444-0000-4000-8000-000000000001', 'open', null, null, null,
   '44444444-0000-4000-8000-0000000000d1', null, null),
  ('44444444-0000-4000-8000-000000000103', '44444444-0000-4000-8000-000000000001', 'always_open', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000104', '44444444-0000-4000-8000-000000000001', 'always_open', null, null, null,
   '44444444-0000-4000-8000-0000000000d3', null, null),
  -- 期間沒寫到哪天；還沒開始收件的也算（最後一天還沒過）
  ('44444444-0000-4000-8000-000000000105', '44444444-0000-4000-8000-000000000001', 'open',
   daterange(public.taipei_today() + 3, null), null, null, '44444444-0000-4000-8000-0000000000d1', null, null),
  ('44444444-0000-4000-8000-000000000106', '44444444-0000-4000-8000-000000000002', 'always_open', null, null,
   'https://example.com/44/unknown', null, null, null),
  -- 不能報名的
  ('44444444-0000-4000-8000-000000000201', '44444444-0000-4000-8000-000000000001', 'open', null, now(), null, null, null, null),
  ('44444444-0000-4000-8000-000000000202', '44444444-0000-4000-8000-000000000001', 'open',
   daterange(public.taipei_today() - 5, public.taipei_today()), null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000203', '44444444-0000-4000-8000-000000000003', 'full', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000204', '44444444-0000-4000-8000-000000000003', 'closed', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000205', '44444444-0000-4000-8000-000000000003', 'not_announced', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000206', '44444444-0000-4000-8000-000000000003', 'always_open', null, null, null, null, now(), '44 建錯'),
  -- 場地不公開或沒在營業的
  ('44444444-0000-4000-8000-000000000304', '44444444-0000-4000-8000-000000000004', 'always_open', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000305', '44444444-0000-4000-8000-000000000005', 'always_open', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000306', '44444444-0000-4000-8000-000000000006', 'always_open', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000307', '44444444-0000-4000-8000-000000000007', 'always_open', null, null, null, null, null, null),
  ('44444444-0000-4000-8000-000000000308', '44444444-0000-4000-8000-000000000008', 'always_open', null, null, null, null, null, null);
update public.venues set deleted_at = now(), deleted_reason = '44 建錯' where id = '44444444-0000-4000-8000-000000000007';

-- ---------------------------------------------------------------------
-- 每一種身分看到的都一樣（審核員、管理員讀得到草稿和已刪除的招商，這裡還是不能列）
-- ---------------------------------------------------------------------
create function vltest.rn_check(p_who text) returns void language plpgsql as $$
declare
  v_ids text[];
  v_find uuid[];
begin
  select array_agg(right(n.id::text, 3) order by n.id) into v_ids
  from public.v_recruitment_notices n where n.id::text like '44444444-%';
  assert v_ids = array['101', '102', '103', '104', '105', '106'], format('[%s] 列出的招商不對：%s', p_who, v_ids);

  -- 一頁最多 50 個場地：這裡的資料要放得進一頁，兩邊才比得完整
  select array_agg(f.id order by f.id) into v_find
  from public.find_venues(p_recruiting_only => true, p_include_unknown_legal => true, p_limit => 50) f;
  assert cardinality(v_find) between 3 and 49, format('[%s] 只看招商中有 %s 個場地', p_who, cardinality(v_find));
  assert v_find = (select array_agg(distinct n.venue_id) from public.v_recruitment_notices n),
    format('[%s] 和「只看招商中」不是同一批場地', p_who);
end
$$;
grant execute on function vltest.rn_check(text) to anon, authenticated;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  r record;
begin
  perform vltest.rn_check('匿名者');

  select * into r from public.v_recruitment_notices where id = '44444444-0000-4000-8000-000000000101';
  assert r.venue_id = '44444444-0000-4000-8000-000000000001' and r.status = 'open'
     and r.apply_window = daterange(public.taipei_today() - 5, public.taipei_today() + 1)
     and r.deadline_at = now() + interval '1 minute' and r.apply_url = 'https://example.com/44/apply', '內容照原本的值';
  assert r.source_url = 'https://example.com/44/notice', '來源是這一筆招商的公告，不是場地的名冊：' || coalesce(r.source_url, 'null');

  select * into r from public.v_recruitment_notices where id = '44444444-0000-4000-8000-000000000103';
  assert r.id is not null and r.source_url is null and r.apply_url is null and r.deadline_at is null and r.apply_window is null,
    '沒有來源的照樣列，網址是 null';
  select * into r from public.v_recruitment_notices where id = '44444444-0000-4000-8000-000000000104';
  assert r.id is not null and r.source_url is null, '來源沒有網址也照樣列';
end
$$;
reset role;

select vltest.set_claims(vltest.user1_id());
set local role authenticated;
do $$ begin perform vltest.rn_check('一般帳號'); end $$;
reset role;

select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
begin
  assert exists (select 1 from public.recruitments where id = '44444444-0000-4000-8000-000000000304'), '前提：審核員直接查得到草稿場地的招商';
  perform vltest.rn_check('審核員');
end
$$;
reset role;

select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$ begin perform vltest.rn_check('管理員'); end $$;
reset role;

rollback;
\o
