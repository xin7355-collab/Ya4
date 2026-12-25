-- =====================================================================
-- 測試 20：純函式（normalize_zh / is_valid_recurrence / gen_short_id / freshness_of）
--          與查詢 RPC（search_places / venues_in_bbox / venues_nearby）— 以 anon 身分執行
--          公開 RPC 的輸入上限：search_places q ≤ 100 字、代碼格式、陣列 ≤ 50 個值；venues_in_bbox p_limit ≤ 300
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);
set local role anon;

-- ---------------------------------------------------------------------
-- normalize_zh（規則需與前端 src/lib/normalizeZh.ts 一致）
-- ---------------------------------------------------------------------
do $$
begin
  assert public.normalize_zh('臺中') = '台中', '臺→台';
  assert public.normalize_zh('臺中市') = public.normalize_zh('台中市'), '台/臺互通';
  assert public.normalize_zh('ＡＢＣ') = 'abc', '全形英文 → 半形小寫';
  assert public.normalize_zh('１２３') = '123', '全形數字 → 半形';
  assert public.normalize_zh(' 臺 中　市 ') = '台中市', '去除半形/全形空白';
  assert public.normalize_zh('峯舘') = '峰館', '峯→峰、舘→館';
  assert public.normalize_zh('【示意】東區（第一）市場・夜市') = '示意東區第一市場夜市', '去除常見標點';
  assert public.normalize_zh('Taichung City') = 'taichungcity', '英文小寫且去空白';
  assert public.normalize_zh('A-B_C/D') = 'abcd', '去除 - _ /';
  assert public.normalize_zh('') = '', '空字串';
  assert public.normalize_zh(null) is null, 'null → null';
  -- 輸入上限 10,000 字（anon 可直接呼叫的 RPC）
  assert char_length(public.normalize_zh(repeat('臺', 10000))) = 10000, '剛好 10,000 字可以';
  perform vltest.expect_error(format('select public.normalize_zh(%L)', repeat('臺', 10001)), '22023', 'normalize_zh 10,001 字');
end
$$;

-- 證據：normalize_zh(7 MB) 曾讓單一 anon 請求耗 1.8 秒；現在立即以 22023 拒絕
do $$
declare
  v_t0 timestamptz := clock_timestamp();
begin
  perform vltest.expect_error(format('select length(public.normalize_zh(%L))', repeat('臺 中、市。', 1000000)),
    '22023', '證據：normalize_zh 超長輸入');
  assert clock_timestamp() - v_t0 < interval '1 second', '超長輸入立即拒絕：' || (clock_timestamp() - v_t0)::text;
end
$$;

-- ---------------------------------------------------------------------
-- is_valid_recurrence：五種合法格式與各種垃圾
-- ---------------------------------------------------------------------
do $$
begin
  -- 合法
  assert public.is_valid_recurrence('{"kind":"weekly","byday":[1,3,5]}'), 'weekly';
  assert public.is_valid_recurrence('{"kind":"weekly","byday":[7]}'), 'weekly 週日';
  assert public.is_valid_recurrence('{"kind":"daily"}'), 'daily';
  assert public.is_valid_recurrence('{"kind":"daily","except_byday":[1]}'), 'daily except 週一';
  assert public.is_valid_recurrence('{"kind":"daily","except_byday":[]}'), 'daily except 空陣列';
  assert public.is_valid_recurrence('{"kind":"lunar_monthly","days":[1,15]}'), 'lunar_monthly';
  assert public.is_valid_recurrence('{"kind":"irregular","note":"依公告"}'), 'irregular';
  assert public.is_valid_recurrence('{"kind":"unknown"}'), 'unknown（知道是哪一種市場、不知道哪幾天）';

  -- 不合法
  assert not public.is_valid_recurrence(null), 'null';
  assert not public.is_valid_recurrence('[]'), '陣列';
  assert not public.is_valid_recurrence('"weekly"'), '字串';
  assert not public.is_valid_recurrence('{}'), '空物件';
  assert not public.is_valid_recurrence('{"kind":"monthly","days":[1]}'), '未知 kind';
  assert not public.is_valid_recurrence('{"kind":1}'), 'kind 非字串';
  assert not public.is_valid_recurrence('{"kind":"weekly"}'), 'weekly 缺 byday';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":[]}'), 'weekly 空陣列';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":[0]}'), 'weekly 0';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":[8]}'), 'weekly 8';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":[1,1]}'), 'weekly 重複';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":[1.5]}'), 'weekly 小數';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":["1"]}'), 'weekly 字串數字';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":"1,2"}'), 'weekly 非陣列';
  assert not public.is_valid_recurrence('{"kind":"weekly","byday":[1],"extra":true}'), '多餘鍵';
  assert not public.is_valid_recurrence('{"kind":"daily","except_byday":[1,2,3,4,5,6,7]}'), 'daily 全排除';
  assert not public.is_valid_recurrence('{"kind":"daily","except_byday":[9]}'), 'daily except 超出範圍';
  assert not public.is_valid_recurrence('{"kind":"lunar_monthly","days":[31]}'), '農曆 31 日';
  assert not public.is_valid_recurrence('{"kind":"lunar_monthly","days":[]}'), '農曆空陣列';
  assert not public.is_valid_recurrence('{"kind":"irregular","note":"  "}'), 'irregular 空白 note';
  assert not public.is_valid_recurrence('{"kind":"irregular"}'), 'irregular 缺 note';
  assert not public.is_valid_recurrence('{"kind":"irregular","note":5}'), 'irregular note 非字串';
  -- 營業日未提供時不能順便帶別的鍵：說明寫在時段的備註，帶了星期就是知道營業日
  assert not public.is_valid_recurrence('{"kind":"unknown","note":"名冊只寫早市"}'), 'unknown 帶 note';
  assert not public.is_valid_recurrence('{"kind":"unknown","byday":[6]}'), 'unknown 帶 byday';
  assert not public.is_valid_recurrence('{"kind":"unknown","except_byday":[]}'), 'unknown 帶 except_byday';
  assert not public.is_valid_recurrence('{"kind":"Unknown"}'), 'kind 大小寫要一致';
end
$$;

-- ---------------------------------------------------------------------
-- gen_short_id / freshness_of
-- ---------------------------------------------------------------------
do $$
declare
  v_ids text[];
begin
  select array_agg(public.gen_short_id()) into v_ids from generate_series(1, 200);
  assert (select bool_and(x ~ '^[23456789abcdefghjkmnpqrstuvwxyz]{8}$') from unnest(v_ids) x), 'short_id 格式';
  assert (select count(distinct x) from unnest(v_ids) x) = 200, 'short_id 不應重複';

  assert public.freshness_of(now() - interval '10 days', 'venue_core') = 'fresh', 'fresh';
  assert public.freshness_of(now() - interval '400 days', 'venue_core') = 'aging', 'aging';
  assert public.freshness_of(now() - interval '800 days', 'venue_core') = 'stale', 'stale';
  assert public.freshness_of(now() - interval '1200 days', 'venue_core') = 'historical', 'historical';
  assert public.freshness_of(null, 'venue_core') = 'historical', 'null → historical（與前端一致）';
  assert public.freshness_of(now() - interval '20 days', 'recruitment') = 'aging', 'recruitment 20 天 → aging';
  assert public.freshness_of(now(), 'no_such_type') is null, '未知 fact_type → null';
end
$$;

-- ---------------------------------------------------------------------
-- search_places
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  v_count int;
begin
  -- 「台中」第一筆是 臺中市（縣市、完全符合）
  select * into r from public.search_places('台中') limit 1;
  assert r.kind = 'county' and r.id_or_code = '66000' and r.title = '臺中市' and r.rank = 1,
    'search_places(台中) 第一筆應為臺中市，實際：' || coalesce(r.title, 'null');
  assert r.lng between 120 and 122 and r.lat between 23.5 and 24.6, '縣市座標';

  -- 「臺中」也一樣
  select * into r from public.search_places('臺中') limit 1;
  assert r.id_or_code = '66000', 'search_places(臺中)';

  -- 舊縣名別名
  select * into r from public.search_places('台北縣') limit 1;
  assert r.id_or_code = '65000', '台北縣 → 新北市';

  -- 「台中東區」→ 臺中市東區
  select * into r from public.search_places('台中東區') limit 1;
  assert r.kind = 'district' and r.id_or_code = '66000020', 'search_places(台中東區)';

  -- 場地（包含）
  select count(*) into v_count from public.search_places('夜市') where kind = 'venue';
  assert v_count >= 2, 'search_places(夜市) 至少 2 個場地';

  -- 場地別名完全符合 → rank 1
  select * into r from public.search_places('東一市場') where kind = 'venue' limit 1;
  assert r.id_or_code = 'de000001-0000-4000-a000-000000000001' and r.rank = 1, '別名完全符合';

  -- 縣市篩選
  select count(*) into v_count from public.search_places('東區', '66000');
  assert v_count >= 1 and not exists (
    select 1 from public.search_places('東區', '66000') s where s.kind = 'district' and s.id_or_code not like '66000%'),
    'p_county_code 篩選';

  -- p_limit 與空查詢
  assert (select count(*) from public.search_places('區', null, 5)) = 5, 'p_limit';
  assert (select count(*) from public.search_places('區', null, 1000)) <= 50, 'p_limit 上限 50';
  assert (select count(*) from public.search_places('   ')) = 0, '空白查詢回傳 0 筆';
  assert (select count(*) from public.search_places('%')) = 0, '% 不應變成萬用字元';

  -- 輸入上限：q ≤ 100 字（在正規化之前就擋）
  assert (select count(*) from public.search_places(repeat('區', 100))) >= 0, '剛好 100 字可以';
  perform vltest.expect_error(format('select * from public.search_places(%L)', repeat('區', 101)), '22023', 'q 101 字');
  perform vltest.expect_error($q$select * from public.search_places('東區', 'not-a-code')$q$, '22023', 'p_county_code 格式');
end
$$;

-- 證據：數 MB 的 q 曾讓單一 anon 請求耗 1.7–8.5 秒；現在立即以 22023 拒絕
do $$
declare
  v_t0 timestamptz := clock_timestamp();
begin
  perform vltest.expect_error(format('select count(*) from public.search_places(%L)', repeat('東區市場夜', 200000)),
    '22023', '證據：3 MB 的 q');
  assert clock_timestamp() - v_t0 < interval '1 second', '超長 q 立即拒絕：' || (clock_timestamp() - v_t0)::text;
end
$$;

-- ---------------------------------------------------------------------
-- venues_in_bbox / venues_nearby
-- ---------------------------------------------------------------------
do $$
declare
  v_count int;
  r record;
begin
  -- 臺中市區 bbox：示意場地全部在內
  select count(*) into v_count from public.venues_in_bbox(120.5, 24.0, 120.8, 24.3);
  assert v_count = 9, 'venues_in_bbox 應回傳 9 個示意場地，實際 ' || v_count;

  -- 參數順序顛倒也可
  select count(*) into v_count from public.venues_in_bbox(120.8, 24.3, 120.5, 24.0);
  assert v_count = 9, 'bbox 角落順序顛倒';

  -- 時段類型篩選：同時有早市與黃昏市場的東區市場
  select count(*) into v_count from public.venues_in_bbox(120.5, 24.0, 120.8, 24.3, array['evening_market']);
  assert v_count = 2, 'evening_market 篩選應為 2（東區、南屯），實際 ' || v_count;
  select * into r from public.venues_in_bbox(120.69, 24.13, 120.71, 24.15) limit 1;
  assert r.short_id = 'tcdemo01' and r.session_types = array['morning_market', 'evening_market'],
    '東區市場同時有早市與黃昏市場';

  -- 臺北：沒有資料
  select count(*) into v_count from public.venues_in_bbox(121.4, 25.0, 121.6, 25.1);
  assert v_count = 0, '臺北 bbox 應為 0';

  -- limit
  select count(*) into v_count from public.venues_in_bbox(120.5, 24.0, 120.8, 24.3, null, 3);
  assert v_count = 3, 'p_limit';
  -- 陣列參數上限
  perform vltest.expect_error(
    format('select * from public.venues_in_bbox(120.5, 24.0, 120.8, 24.3, %L::text[])',
           (select array_agg('night_market'::text) from generate_series(1, 51))), '22023', 'p_session_types 51 個值');

  -- nearby：東區 centroid 5 公里內，依距離排序
  select * into r from public.venues_nearby(120.69703, 24.13733, 5000) limit 1;
  assert r.short_id = 'tcdemo01' and r.distance_m < 500, '最近的是東區市場';
  assert (select bool_and(distance_m <= 5000) from public.venues_nearby(120.69703, 24.13733, 5000)), '半徑內';
  assert (
    select bool_and(d >= prev)
    from (select distance_m d, lag(distance_m, 1, 0::double precision) over (order by ordinality) prev
          from public.venues_nearby(120.69703, 24.13733, 50000) with ordinality) x
  ), 'nearby 依距離遞增';
  select count(*) into v_count from public.venues_nearby(120.69703, 24.13733, 50000);
  assert v_count = 9, '50 公里內 9 個';
  select count(*) into v_count from public.venues_nearby(121.5, 25.05, 5000);
  assert v_count = 0, '臺北附近 0 個';
end
$$;

-- ---------------------------------------------------------------------
-- v_district_venue_counts：district × session_type（只列 > 0 的組合）
-- ---------------------------------------------------------------------
do $$
begin
  assert (select venue_count from public.v_district_venue_counts
          where district_code = '66000020' and session_type = 'morning_market') = 1, '東區早市 1';
  assert (select venue_count from public.v_district_venue_counts
          where district_code = '66000020' and session_type = 'evening_market') = 1, '東區黃昏市場 1（同一市場兩種時段都計入）';
  assert (select sum(venue_count) from public.v_district_venue_counts where session_type = 'night_market') = 3,
    '夜市時段：北區、西屯、沙鹿';
  assert not exists (select 1 from public.v_district_venue_counts where session_type is null or venue_count <= 0),
    '沒有 null 類型或 0 筆的列';
  assert (select count(distinct county_code) from public.v_district_venue_counts) = 1, '只有臺中市有資料';
end
$$;

reset role;
rollback;

-- ---------------------------------------------------------------------
-- venues_in_bbox：p_limit 上限 300（ADR-0002 / ADR-0007）— 另開交易建 310 個場地
-- ---------------------------------------------------------------------
begin;
insert into public.venues (name, location, location_method, status, is_demo)
select '【示意】bbox 上限 ' || g,
       extensions.st_setsrid(extensions.st_makepoint(120.690 + (g % 20) * 0.0005, 24.130 + (g / 20) * 0.0005), 4326)::extensions.geography,
       'pin', 'published', true
from generate_series(1, 310) g;
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select count(*) from public.venues_in_bbox(120.5, 24.0, 120.8, 24.3, null, 1000)) = 300, 'p_limit 1000 → 夾到 300';
  assert (select count(*) from public.venues_in_bbox(120.5, 24.0, 120.8, 24.3)) = 300, '預設 300';
  assert (select count(*) from public.venues_in_bbox(120.5, 24.0, 120.8, 24.3, null, 0)) = 1, 'p_limit 0 → 夾到 1';
end
$$;
reset role;
rollback;
\o
