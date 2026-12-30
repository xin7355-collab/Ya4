-- =====================================================================
-- 測試 21：search_venues（只搜場地；App 的縣市與鄉鎮市區在手機上搜尋）— 以 anon 身分執行
--   為什麼有這支函式（migration 20261204000005）：search_places 把縣市、鄉鎮市區排在場地前面、最多 50 筆，
--   搜「市」「區」這種常見字時 50 筆全是縣市與區名，App 只取場地，結果一個場地都沒有。
--   這裡驗證：常見字拿得到全部符合的場地；沒被擠掉時與 search_places 的場地部分完全相同；
--   排序、只回 published、縣市篩選、is_demo、空白與萬用字元、輸入與筆數上限、權限；
--   p_include_closed（migration 20261226000008）：暫停營業、已歇業的也列、排在後面；草稿、已合併、已刪除的不管哪一種身分都不列；
--   招商狀態、截止日、場地說明（migration 20261230000001）：和 v_venue_cards 一樣。
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
declare
  v_q text;
  v_expected int;
  v_got int;
begin
  -- 1) 常見字：符合的 published 場地全部拿得到（以前 search_places 的 50 筆被縣市與區名佔滿，場地 0 個）
  foreach v_q in array array['市', '區', '中', '台中', '臺中市'] loop
    select count(*) into v_expected
    from public.venues v
    where v.status = 'published' and v.deleted_at is null
      and v.search_norm like '%' || public.normalize_zh(v_q) || '%';
    select count(*) into v_got from public.search_venues(v_q, null, 50);
    assert v_expected >= 9 and v_got = v_expected,
      format('search_venues(%s) 應回全部 %s 個符合的場地，實際 %s', v_q, v_expected, v_got);
  end loop;

  -- 2) 沒被擠掉的查詢：與 search_places 的場地部分完全相同（同樣的場地、順序、rank、副標題、座標）
  foreach v_q in array array['夜市', '東區', '東一市場', '台中', '北屯市集', '示意西屯', '觀光夜市', '市集', '示意'] loop
    assert (
      select coalesce(array_agg(format('%s|%s|%s|%s|%s|%s', s.id, s.title, s.subtitle, s.rank, s.lng, s.lat) order by s.ord), '{}')
      from public.search_venues(v_q, null, 50) with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)
    ) = (
      select coalesce(array_agg(format('%s|%s|%s|%s|%s|%s', p.id_or_code, p.title, p.subtitle, p.rank, p.lng, p.lat) order by p.ord), '{}')
      from public.search_places(v_q, null, 50) with ordinality as p(kind, id_or_code, title, subtitle, lng, lat, rank, legal_basis, ord)
      where p.kind = 'venue'
    ), format('search_venues(%s) 應與 search_places 的場地部分相同', v_q);
  end loop;
  -- 上面的比對不是空對空
  assert (select count(*) from public.search_venues('夜市')) = 2, 'search_venues(夜市) 2 個場地';
  assert (select count(*) from public.search_venues('示意')) = 9, 'search_venues(示意) 9 個場地';

  -- 3) rank：名稱或別名完全符合＝1、名稱開頭＝2、其他包含（含地址）＝3；副標題＝縣市＋區
  assert (select s.rank from public.search_venues('東一市場') s where s.id = 'de000001-0000-4000-a000-000000000001') = 1,
    '別名完全符合 → rank 1';
  assert (select s.rank from public.search_venues('【示意】西屯觀光夜市') s where s.id = 'de000001-0000-4000-a000-000000000003') = 1,
    '名稱完全符合（標點、台／臺不計）→ rank 1';
  assert (select s.rank from public.search_venues('示意西屯') s where s.id = 'de000001-0000-4000-a000-000000000003') = 2,
    '名稱開頭 → rank 2';
  assert (select s.rank from public.search_venues('觀光夜市') s where s.id = 'de000001-0000-4000-a000-000000000003') = 3,
    '名稱中間 → rank 3';
  assert (select s.rank from public.search_venues('非真實地址') s where s.id = 'de000001-0000-4000-a000-000000000001') = 3,
    '地址包含 → rank 3';
  assert (select s.subtitle from public.search_venues('東一市場') s limit 1) = '臺中市東區', '副標題＝縣市名＋區名';
  -- aliases＝場地的全部別名（migration 20261226000002；App 用來寫「又稱…」），和場地本身的一樣；沒有別名是空陣列、不是 null
  assert (select s.aliases @> array['東一市場'] from public.search_venues('東一市場') s limit 1), '回傳別名';
  assert (select count(*) = 9 and bool_and(s.aliases = v.aliases) and bool_or(v.aliases = '{}') and bool_or(v.aliases <> '{}')
          from public.search_venues('示意', null, 50) s join public.venues v on v.id = s.id), '每個場地的別名都和資料表相同';

  -- 4) 縣市篩選
  assert (select count(*) from public.search_venues('夜市', '66000')) = 2, '臺中市的夜市';
  assert (select count(*) from public.search_venues('夜市', '63000')) = 0, '臺北市沒有示意夜市';

  -- 5) is_demo：示意場地都是 true（畫面標「示意」）
  assert (select bool_and(s.is_demo) and count(*) = 9 from public.search_venues('示意') s), '示意場地 is_demo = true';

  -- 6) 空白、null、LIKE 特殊字元不會變成「全部」
  assert (select count(*) from public.search_venues('   ')) = 0, '空白查詢回傳 0 筆';
  assert (select count(*) from public.search_venues(null)) = 0, 'null 回傳 0 筆';
  assert (select count(*) from public.search_venues('%')) = 0, '% 不應變成萬用字元';
  assert (select count(*) from public.search_venues('\')) = 0, '\ 不應出錯或變成萬用字元';

  -- 7) 輸入上限：q ≤ 100 字（在正規化之前就擋）、代碼格式；p_limit 下限 1
  assert (select count(*) from public.search_venues(repeat('區', 100))) >= 0, '剛好 100 字可以';
  perform vltest.expect_error(format('select * from public.search_venues(%L)', repeat('區', 101)), '22023', 'q 101 字');
  perform vltest.expect_error($q$select * from public.search_venues('夜市', 'not-a-code')$q$, '22023', 'p_county_code 格式');
  assert (select count(*) from public.search_venues('市', null, 5)) = 5, 'p_limit 5';
  assert (select count(*) from public.search_venues('市', null, 0)) = 1, 'p_limit 0 → 夾到 1';
  assert (select count(*) from public.search_venues('市', null, -3)) = 1, 'p_limit 負數 → 夾到 1';

  -- 8) 權限：anon、authenticated 可執行；SECURITY INVOKER（RLS 照舊）；search_path 固定
  assert has_function_privilege('anon', 'public.search_venues(text,text,integer,boolean)', 'execute'), 'anon 可執行 search_venues';
  assert has_function_privilege('authenticated', 'public.search_venues(text,text,integer,boolean)', 'execute'), 'authenticated 可執行';
  assert not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.search_venues(text,text,integer,boolean)'::regprocedure),
    'search_venues 必須是 SECURITY INVOKER';
  assert (select p.proconfig @> array['search_path=""'] from pg_catalog.pg_proc p
          where p.oid = 'public.search_venues(text,text,integer,boolean)'::regprocedure), 'search_path 固定為空';
  assert not exists (
    select 1 from pg_catalog.pg_proc p cross join lateral pg_catalog.aclexplode(p.proacl) a
     where p.oid = 'public.search_venues(text,text,integer,boolean)'::regprocedure and a.grantee = 0
  ), 'PUBLIC 的預設執行權已撤銷';
  -- 只能有一支：舊的三個參數那一支要是還在，PostgREST 分不出 App 要叫哪一支（PGRST203）
  assert (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'search_venues') = 1,
    'search_venues 只能有一支';
end
$$;

-- 回傳欄位（App 讀的要和這裡一樣：src/services/repositories/__tests__/venueCardContract.test.ts）
do $$
declare
  v_out text[];
begin
  select array_agg(a.name || ' ' || format_type(a.typ, null) order by a.ord) filter (where a.mode = 't') into v_out
  from pg_proc p,
       unnest(p.proallargtypes, p.proargmodes::text[], p.proargnames) with ordinality as a(typ, mode, name, ord)
  where p.oid = 'public.search_venues(text,text,integer,boolean)'::regprocedure;
  assert v_out = array[
    'id uuid', 'title text', 'subtitle text', 'lng double precision', 'lat double precision', 'rank integer', 'is_demo boolean',
    'aliases text[]', 'status venue_status', 'recruitment_status text', 'recruitment_last_day date', 'description text'],
    '回傳欄位：' || v_out::text;
end
$$;

-- 證據：數 MB 的 q 立即以 22023 拒絕（不先跑 normalize_zh）
do $$
declare
  v_t0 timestamptz := clock_timestamp();
begin
  perform vltest.expect_error(format('select count(*) from public.search_venues(%L)', repeat('東區市場夜', 200000)),
    '22023', '3 MB 的 q');
  assert clock_timestamp() - v_t0 < interval '1 second', '超長 q 立即拒絕：' || (clock_timestamp() - v_t0)::text;
end
$$;
reset role;
rollback;

-- ---------------------------------------------------------------------
-- 排序、只回 published、筆數上限：另開交易建測試場地（臺中市內的點，行政區由 trigger 判定）
-- ---------------------------------------------------------------------
begin;
insert into public.venues (id, name, aliases, location, location_method, status, is_demo)
values
  ('21000000-0000-4000-8000-000000000001', '測排序市場', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published', false),
  ('21000000-0000-4000-8000-000000000002', '測排序市場二館', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published', false),
  ('21000000-0000-4000-8000-000000000003', '測排序市場一', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published', false),
  ('21000000-0000-4000-8000-000000000004', '舊測排序市場', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published', false),
  ('21000000-0000-4000-8000-000000000005', '老街', '{測排序市場}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published', false),
  ('21000000-0000-4000-8000-000000000006', '測排序市場草稿', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'draft', false),
  ('21000000-0000-4000-8000-000000000007', '測排序市場暫停', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'temporarily_closed', false),
  ('21000000-0000-4000-8000-000000000008', '測排序市場已刪除', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published', false),
  ('21000000-0000-4000-8000-000000000009', '測排序市場歇業後刪除', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'permanently_closed', false),
  ('21000000-0000-4000-8000-000000000010', '停業的舊市場', '{測排序市場}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'permanently_closed', false);
update public.venues set deleted_at = now(), deleted_reason = '測試'
 where id in ('21000000-0000-4000-8000-000000000008', '21000000-0000-4000-8000-000000000009');
insert into public.venues (id, name, aliases, location, location_method, status, merged_into_id, is_demo)
values ('21000000-0000-4000-8000-000000000011', '測排序市場已合併', '{}', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'merged',
        '21000000-0000-4000-8000-000000000001', false);
-- 招商：好幾筆時挑最相關的、截止日取最早的；過了截止日、已刪除的不算招商中。天數從今天起算，null＝沒有截止日
insert into public.recruitments (venue_id, status, deadline_at, source_id, deleted_at, deleted_reason)
select ('21000000-0000-4000-8000-' || x.venue)::uuid, x.status::public.recruitment_status,
       (public.taipei_today() + x.days + time '17:00') at time zone 'Asia/Taipei',
       (select d.id from public.data_sources d order by d.id limit 1),
       case when x.gone then now() end, case when x.gone then '測試' end
from (values
  ('000000000001', 'always_open', null::integer, false),
  ('000000000001', 'open', 9, false),
  ('000000000001', 'open', 4, false),
  ('000000000001', 'open', 2, true),
  ('000000000002', 'open', -1, false),
  ('000000000003', 'not_announced', null, false),
  ('000000000005', 'open', 3, true),
  ('000000000007', 'open', 6, false)
) as x(venue, status, days, gone);
update public.venues set description = '說明：' || name
 where id in ('21000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000010');
-- 60 個名稱都含「測上限」的場地：驗證預設 20 筆、上限 50 筆
insert into public.venues (name, location, location_method, status, is_demo)
select '測上限場地' || g, 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published', false
from generate_series(1, 60) g;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  -- rank 1（名稱完全符合、別名完全符合）→ rank 2（名稱開頭，短的在前）→ rank 3（包含）；草稿、暫停、已刪除都不出現
  assert (
    select array_agg(s.title || ':' || s.rank order by s.ord)
    from public.search_venues('測排序市場') with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)
  ) = array['老街:1', '測排序市場:1', '測排序市場一:2', '測排序市場二館:2', '舊測排序市場:3'],
    '排序：' || coalesce((
      select array_agg(s.title || ':' || s.rank order by s.ord)::text
      from public.search_venues('測排序市場') with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)), 'null');
  assert (select bool_and(not s.is_demo) from public.search_venues('測排序市場') s), '非示意場地 is_demo = false';

  -- 筆數：預設 20（明確傳 null 也一樣）、上限 50
  assert (select count(*) from public.search_venues('測上限')) = 20, '預設 20 筆';
  assert (select count(*) from public.search_venues('測上限', null, null)) = 20, 'p_limit null → 20 筆';
  assert (select count(*) from public.search_venues('測上限', null, 1000)) = 50, 'p_limit 1000 → 夾到 50';
  assert (select count(*) from public.search_venues('測上限', null, 50)) = 50, 'p_limit 50';

  -- 含暫停與歇業（p_include_closed）：營業中的原樣在前面；別名完全符合的歇業場地（rank 1）也排在 rank 3 的營業中場地後面
  assert (
    select array_agg(s.title || ':' || s.rank || ':' || s.status order by s.ord)
    from public.search_venues('測排序市場', null, 20, true) with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)
  ) = array['老街:1:published', '測排序市場:1:published', '測排序市場一:2:published', '測排序市場二館:2:published', '舊測排序市場:3:published',
            '停業的舊市場:1:permanently_closed', '測排序市場暫停:2:temporarily_closed'],
    '含暫停與歇業的排序：' || coalesce((
      select array_agg(s.title || ':' || s.rank || ':' || s.status order by s.ord)::text
      from public.search_venues('測排序市場', null, 20, true) with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)), 'null');
  -- 招商狀態、哪天截止（距今天幾天）、場地說明；暫停營業、已歇業的照樣給，寫不寫由 App 決定
  assert (
    select array_agg(pg_catalog.concat_ws(':', s.title, coalesce(s.recruitment_status, '-'),
                                          coalesce((s.recruitment_last_day - public.taipei_today())::text, '-'), coalesce(s.description, '-')) order by s.ord)
    from public.search_venues('測排序市場', null, 20, true) with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, aliases, status, recruitment_status, recruitment_last_day, description, ord)
  ) = array['老街:-:-:-', '測排序市場:open:4:-', '測排序市場一:not_announced:-:-', '測排序市場二館:closed:-:說明：測排序市場二館', '舊測排序市場:-:-:-',
            '停業的舊市場:-:-:說明：停業的舊市場', '測排序市場暫停:open:6:-'],
    '招商、截止日、說明：' || coalesce((
      select array_agg(pg_catalog.concat_ws(':', s.title, s.recruitment_status, s.recruitment_last_day, s.description))::text
      from public.search_venues('測排序市場', null, 20, true) s), 'null');
  -- 和清單卡片、收藏讀的 v_venue_cards 一樣（上面 7 個加 9 個示意場地）
  assert (
    select count(*) = 16 and bool_and(
      (s.recruitment_status, s.recruitment_last_day, s.description) is not distinct from (c.recruitment_status, c.recruitment_last_day, c.description))
    from (select * from public.search_venues('測排序市場', null, 50, true) union all select * from public.search_venues('示意', null, 50, true)) s
    join public.v_venue_cards c on c.id = s.id
  ), '招商、截止日、說明要和 v_venue_cards 一樣';
  -- 筆數上限先給營業中的；false 與 null 都是不含
  assert (select bool_and(s.status = 'published') and count(*) = 5 from public.search_venues('測排序市場', null, 5, true) s), '上限先給營業中的';
  assert (select bool_and(s.status = 'published') and count(*) = 5 from public.search_venues('測排序市場', null, 20, false) s), 'false → 不含';
  assert (select bool_and(s.status = 'published') and count(*) = 5 from public.search_venues('測排序市場', null, 20, null) s), 'null → 不含';
end
$$;
reset role;

-- 已刪除、草稿、已合併的場地不靠 RLS 也不會出現：service_role 看得到全部的列（bypassrls），函式本身要擋
set local role service_role;
do $$
begin
  assert (select count(*) from public.venues where id in (
    '21000000-0000-4000-8000-000000000006', '21000000-0000-4000-8000-000000000007', '21000000-0000-4000-8000-000000000008',
    '21000000-0000-4000-8000-000000000009', '21000000-0000-4000-8000-000000000010', '21000000-0000-4000-8000-000000000011')) = 6,
    'service_role 看得到草稿、暫停、歇業、已合併、已刪除（前提）';
  assert (
    select array_agg(s.title order by s.title) from public.search_venues('測排序市場') s
  ) = array['測排序市場', '測排序市場一', '測排序市場二館', '老街', '舊測排序市場'],
    'service_role 也只拿到 published 且未刪除：' || coalesce((
      select array_agg(s.title order by s.title)::text from public.search_venues('測排序市場') s), 'null');
  assert (
    select array_agg(s.title order by s.title) from public.search_venues('測排序市場', null, 50, true) s where s.status <> 'published'
  ) = array['停業的舊市場', '測排序市場暫停'],
    '含暫停與歇業：草稿、已合併、已刪除的（刪除前是歇業也一樣）都不列：' || coalesce((
      select array_agg(s.title order by s.title)::text from public.search_venues('測排序市場', null, 50, true) s where s.status <> 'published'), 'null');
  -- 刪掉的招商也一樣不靠 RLS：老街只有一筆、已經刪掉；測排序市場最早截止的那一筆（2 天後）刪掉了，要用 4 天後的
  assert (
    select array_agg(pg_catalog.concat_ws(':', s.title, coalesce(s.recruitment_status, '-'),
                                          coalesce((s.recruitment_last_day - public.taipei_today())::text, '-')) order by s.title)
    from public.search_venues('測排序市場') s where s.title in ('老街', '測排序市場')
  ) = array['測排序市場:open:4', '老街:-:-'], '刪掉的招商不算';
end
$$;
reset role;
rollback;
\o
