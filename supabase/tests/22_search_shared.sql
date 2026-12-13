-- =====================================================================
-- 測試 22：場地搜尋——前端與 DB 共用案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」）
--          ＋ migration 20261211000004_search_venues_decompose（俗稱也找得到：拆解比對，rank 4／5）
--          ＋ migration 20261213000001_search_venues_county_stem（開頭打「新竹」「嘉義」也會拆開：縣市全名去掉市／縣）
--
--   案例在 src/lib/__tests__/fixtures/search_cases.json；下方標記之間的區塊由
--   scripts/db/gen-search-cases.mjs 產生（npm run db:gen-search），jest（src/lib/__tests__/searchShared.test.ts）
--   會檢查它與 JSON 原文一致，並用同一份案例跑 src/lib/venueSearch.ts（示意資料模式）。
--   標記以外的部分是手寫的，可以直接修改。
--
--   作法：交易裡先把既有場地（示意資料）都標成已刪除，再照案例建場地（行政區照案例手動指定），
--   讓 search_venues 看到的場地和 jest 交給 searchVenuesLocal 的完全相同。之後以 anon 身分比對：
--     1. 每個查詢依序回傳的 [代號, rank]＝案例的 expected（含縣市篩選與筆數上限）
--     2. 拆解比對靠的前提：縣市與區名的 normalize_zh 只換「臺峯舘」（search_venues 先比第一個字再正規化）
--   結束時 rollback，資料庫不留任何東西。
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);

-- >>> search_cases.json
-- 由 scripts/db/gen-search-cases.mjs 從 src/lib/__tests__/fixtures/search_cases.json 產生，勿手改（改 JSON 後執行 npm run db:gen-search）
create temporary table search_cases_doc on commit drop as
select $cases$
{
  "$comment": "場地搜尋：前端（src/lib/venueSearch.ts searchVenuesLocal，示意資料模式）與 DB（public.search_venues）共用的測試案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」；migration 20261211000004 的拆解比對、20261213000001 的縣市全名去掉市／縣（新竹、嘉義））。jest：src/lib/__tests__/searchShared.test.ts；SQL：supabase/tests/22_search_shared.sql（改完本檔執行 npm run db:gen-search 同步，jest 會檢查兩邊一致）。兩邊看到的場地完全相同：SQL 測試先在交易裡把其他場地都標成已刪除（結束時 rollback），jest 只把這些場地交給 searchVenuesLocal。venues[].key 是案例裡的代號（名稱可以重複，代號不行）；queries[].expected 是依序應回傳的 [代號, rank]，rank 用 DB 的寫法（1 名稱或別名完全符合、2 名稱開頭、3 名稱／別名／地址包含、4 拆解比對、5 只是那個縣市／區的夜市或市場；前端的 rank 是這個減 1）。county、limit 是 search_venues 的 p_county_code、p_limit，沒寫＝不限、20。名稱是照真實的官方名稱與俗稱挑的（這次要修的就是「名稱照清冊寫、攤販打俗稱」），所在的區與類型只為了測試方便，不代表真實資料。排序：同 rank 先比縣市排序、再比名稱字數；兩邊只有「同 rank、同縣市、同字數、不同名稱」時，DB 的預設排序規則與前端的字碼順序可能對調，產生器會擋下這種案例；同名的場地（新莊、瑞芳的第一公有市場）依 id 排。",
  "venues": [
    { "key": "水仙宮公有", "id": "2c5e0000-0000-4000-a000-000000000001", "name": "水仙宮公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000370", "lng": 120.19928, "lat": 22.99312, "status": "published" },
    { "key": "水仙宮民有", "id": "2c5e0000-0000-4000-a000-000000000002", "name": "水仙宮民有市場", "aliases": [], "venue_kind": "private_market", "address": null, "district_code": "67000370", "lng": 120.1995, "lat": 22.9933, "status": "published" },
    { "key": "地址在中山路", "id": "2c5e0000-0000-4000-a000-000000000003", "name": "測地址夜市", "aliases": [], "venue_kind": "night_market", "address": "臺南市中西區中山路1號", "district_code": "67000370", "lng": 120.201, "lat": 22.995, "status": "published" },
    { "key": "東區夜市", "id": "2c5e0000-0000-4000-a000-000000000004", "name": "東區夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "67000370", "lng": 120.202, "lat": 22.99, "status": "published" },
    { "key": "開元公有草稿", "id": "2c5e0000-0000-4000-a000-000000000005", "name": "開元公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000370", "lng": 120.21, "lat": 23.0, "status": "draft" },
    { "key": "開元民有", "id": "2c5e0000-0000-4000-a000-000000000006", "name": "開元民有市場", "aliases": [], "venue_kind": "private_market", "address": null, "district_code": "67000370", "lng": 120.2105, "lat": 23.0005, "status": "published" },
    { "key": "新化公有", "id": "2c5e0000-0000-4000-a000-000000000007", "name": "新化公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000180", "lng": 120.33193, "lat": 23.03546, "status": "published" },
    { "key": "正新黃昏", "id": "2c5e0000-0000-4000-a000-000000000008", "name": "正新黃昏市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "67000180", "lng": 120.333, "lat": 23.036, "status": "published" },
    { "key": "六合", "id": "2c5e0000-0000-4000-a000-000000000009", "name": "六合二路攤販臨時集中場", "aliases": ["六合觀光夜市"], "venue_kind": "night_market", "address": null, "district_code": "64000060", "lng": 120.30679, "lat": 22.6281, "status": "published" },
    { "key": "南華", "id": "2c5e0000-0000-4000-a000-000000000010", "name": "南華路攤販臨時集中場", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "64000060", "lng": 120.304, "lat": 22.626, "status": "published" },
    { "key": "瑞豐", "id": "2c5e0000-0000-4000-a000-000000000011", "name": "瑞豐市場", "aliases": [], "venue_kind": "private_market", "address": null, "district_code": "64000060", "lng": 120.307, "lat": 22.629, "status": "published" },
    { "key": "廟口", "id": "2c5e0000-0000-4000-a000-000000000012", "name": "廟口", "aliases": [], "venue_kind": "night_market", "address": "基隆市仁愛區愛四路1號", "district_code": "10017040", "lng": 121.74396, "lat": 25.12287, "status": "published" },
    { "key": "新莊第一", "id": "2c5e0000-0000-4000-a000-000000000013", "name": "第一公有市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "65000050", "lng": 121.43961, "lat": 25.03161, "status": "published" },
    { "key": "瑞芳第一", "id": "2c5e0000-0000-4000-a000-000000000014", "name": "第一公有市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "65000120", "lng": 121.80364, "lat": 25.08926, "status": "published" },
    { "key": "東區第一", "id": "2c5e0000-0000-4000-a000-000000000015", "name": "東區第一公有零售市場", "aliases": [], "venue_kind": "public_market", "address": null, "district_code": "66000020", "lng": 120.695, "lat": 24.135, "status": "published" },
    { "key": "旱溪", "id": "2c5e0000-0000-4000-a000-000000000016", "name": "旱溪夜市攤販集中區", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000020", "lng": 120.7, "lat": 24.14, "status": "published" },
    { "key": "中華路", "id": "2c5e0000-0000-4000-a000-000000000017", "name": "中華路夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000010", "lng": 120.68, "lat": 24.141, "status": "published" },
    { "key": "台東觀光", "id": "2c5e0000-0000-4000-a000-000000000018", "name": "台東觀光夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10014010", "lng": 121.1505, "lat": 22.756, "status": "published" },
    { "key": "四維", "id": "2c5e0000-0000-4000-a000-000000000019", "name": "四維夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10014010", "lng": 121.145, "lat": 22.754, "status": "published" },
    { "key": "大寫B", "id": "2c5e0000-0000-4000-a000-000000000020", "name": "搜尋案例B夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000010", "lng": 120.681, "lat": 24.142, "status": "published" },
    { "key": "小寫a", "id": "2c5e0000-0000-4000-a000-000000000021", "name": "搜尋案例a夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "66000010", "lng": 120.682, "lat": 24.143, "status": "published" },
    { "key": "竹蓮公有", "id": "2c5e0000-0000-4000-a000-000000000022", "name": "竹蓮公有零售市場", "aliases": ["竹蓮市場"], "venue_kind": "public_market", "address": null, "district_code": "10018020", "lng": 120.9585, "lat": 24.8205, "status": "published" },
    { "key": "竹北夜市", "id": "2c5e0000-0000-4000-a000-000000000023", "name": "竹北夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10004010", "lng": 120.993, "lat": 24.8335, "status": "published" },
    { "key": "文化路", "id": "2c5e0000-0000-4000-a000-000000000024", "name": "文化路夜市", "aliases": [], "venue_kind": "night_market", "address": null, "district_code": "10020010", "lng": 120.4497, "lat": 23.4806, "status": "published" }
  ],
  "queries": [
    { "q": "水仙宮市場", "note": "「…市場」：前面的字在市場類場地的名稱裡（公有、民有、零售不計）；同 rank 名稱短的在前", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "台南水仙宮市場", "note": "縣市簡稱開頭＋俗稱", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "臺南市中西區水仙宮市場", "note": "縣市全名＋區名開頭（臺／台互通）", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "水仙宮市場", "county": "66000", "note": "縣市篩選照舊：限臺中市就沒有", "expected": [] },
    { "q": "水仙宮市場", "county": "67000", "note": "限臺南市", "expected": [["水仙宮民有", 4], ["水仙宮公有", 4]] },
    { "q": "開元市場", "note": "草稿不會因為拆解比對而出現", "expected": [["開元民有", 4]] },
    { "q": "新化市場", "note": "名稱有「新化」的排 4；新化區其他的市場排 5", "expected": [["新化公有", 4], ["正新黃昏", 5]] },
    { "q": "六合夜市", "note": "「…夜市」：前面的字在夜市類場地的名稱或別名裡（觀光不計）", "expected": [["六合", 4]] },
    { "q": "六合觀光夜市", "note": "別名完全符合仍是 1", "expected": [["六合", 1]] },
    { "q": "六合", "note": "名稱開頭是 2（不是縣市／區名、也不是夜市／市場結尾：不拆）", "expected": [["六合", 2]] },
    { "q": "六合觀光", "note": "別名開頭不算 2（DB 只有名稱開頭算 2），是包含 3", "expected": [["六合", 3]] },
    { "q": "高雄六合夜市", "note": "縣市簡稱＋俗稱", "expected": [["六合", 4]] },
    { "q": "南華夜市", "note": "夜市類看場地類型：名稱沒有「夜市」也算", "expected": [["南華", 4]] },
    { "q": "新興區夜市", "note": "區名＋夜市＝那個區所有的夜市（5），名稱短的在前", "expected": [["南華", 5], ["六合", 5]] },
    { "q": "瑞豐夜市", "note": "瑞豐市場是市場類、名稱沒有夜市：不會找到（沒有官方資料說是同一處）", "expected": [] },
    { "q": "中山夜市", "note": "「…夜市」只比名稱與別名、不比地址：地址在中山路的夜市不算", "expected": [] },
    { "q": "東夜市", "note": "前面只有 1 個字不拆", "expected": [] },
    { "q": "觀光夜市", "note": "前面的字去掉「觀光」後是空的、又沒有縣市／區名：不拆，只有包含", "expected": [["六合", 3], ["台東觀光", 3]] },
    { "q": "基隆廟口", "note": "縣市簡稱開頭：剩下的字在那個縣市的名稱裡", "expected": [["廟口", 4]] },
    { "q": "廟口夜市", "note": "夜市類的名稱是「廟口」", "expected": [["廟口", 4]] },
    { "q": "基隆廟口夜市", "note": "縣市＋夜市", "expected": [["廟口", 4]] },
    { "q": "廟口", "note": "名稱完全符合仍是 1", "expected": [["廟口", 1]] },
    { "q": "基隆愛四路", "note": "縣市名開頭時剩下的字也比地址", "expected": [["廟口", 4]] },
    { "q": "愛四路", "note": "地址包含是 3", "expected": [["廟口", 3]] },
    { "q": "基隆廟", "note": "縣市名後面不到 2 個字不拆", "expected": [] },
    { "q": "新莊第一市場", "note": "同名的市場用區名分開", "expected": [["新莊第一", 4]] },
    { "q": "新莊第一公有零售市場", "note": "公有、零售不計", "expected": [["新莊第一", 4]] },
    { "q": "瑞芳第一市場", "note": "同名的另一個", "expected": [["瑞芳第一", 4]] },
    { "q": "新北市新莊區第一市場", "note": "縣市全名＋區全名", "expected": [["新莊第一", 4]] },
    { "q": "台北縣新莊第一市場", "note": "縣市舊名（臺北縣＝新北市）＋區簡稱", "expected": [["新莊第一", 4]] },
    { "q": "台南新莊第一市場", "note": "區名對、縣市不對：不算", "expected": [] },
    { "q": "第一公有市場", "note": "原本的結果（1）一定在拆解比對（4）前面；同名依 id", "expected": [["新莊第一", 1], ["瑞芳第一", 1], ["東區第一", 4]] },
    { "q": "第一市場", "note": "同 rank 依縣市排序（新北在臺中前面）", "expected": [["新莊第一", 4], ["瑞芳第一", 4], ["東區第一", 4]] },
    { "q": "東區第一市場", "note": "區名開頭與俗稱兩種拆法都符合，取最好的一級", "expected": [["東區第一", 4]] },
    { "q": "東區市場", "note": "名稱有「東區」的市場排 4（東區夜市不是市場類）", "expected": [["東區第一", 4]] },
    { "q": "台中夜市", "note": "縣市＋夜市＝那個縣市所有的夜市（5）", "expected": [["中華路", 5], ["大寫B", 5], ["小寫a", 5], ["旱溪", 5]] },
    { "q": "臺中縣夜市", "note": "縣市舊名", "expected": [["中華路", 5], ["大寫B", 5], ["小寫a", 5], ["旱溪", 5]] },
    { "q": "搜尋案例", "note": "同 rank、同縣市、同字數依名稱字碼順序：B（U+0042）在 a（U+0061）前面；資料庫預設的排序規則是 en_US 時會不分大小寫而對調", "expected": [["大寫B", 2], ["小寫a", 2]] },
    { "q": "台中夜市", "limit": 1, "note": "筆數上限照舊", "expected": [["中華路", 5]] },
    { "q": "台中東區夜市", "note": "縣市＋區＋夜市＝那個區的夜市", "expected": [["旱溪", 5]] },
    { "q": "台東夜市", "note": "名稱有「台東」的夜市排 4（觀光不計）；臺東其他的夜市排 5", "expected": [["台東觀光", 4], ["四維", 5]] },
    { "q": "臺東觀光夜市", "note": "完全符合排第一；「台東＋觀光夜市」也會列出臺東其他的夜市（5，排在後面）", "expected": [["台東觀光", 1], ["四維", 5]] },
    { "q": "夜市", "county": "64000", "note": "只打「夜市」不拆（不會列出所有夜市類場地）：南華路攤販臨時集中場名稱沒有夜市", "expected": [["六合", 3]] },
    { "q": "市場", "county": "64000", "note": "只打「市場」不拆", "expected": [["瑞豐", 3]] },
    { "q": "新竹竹蓮市場", "note": "「新竹」是新竹市、新竹縣共同的開頭：這兩個縣市的簡稱就是全名，全名去掉市／縣才拆得開（20261213000001）", "expected": [["竹蓮公有", 4]] },
    { "q": "新竹夜市", "note": "新竹＋夜市＝新竹市、新竹縣所有的夜市（5）", "expected": [["竹北夜市", 5]] },
    { "q": "新竹市場", "note": "新竹＋市場＝新竹市、新竹縣所有的市場（5）；照全名「新竹市」拆只剩「場」一個字，不拆", "expected": [["竹蓮公有", 5]] },
    { "q": "嘉義文化路夜市", "note": "「嘉義」是嘉義市、嘉義縣共同的開頭", "expected": [["文化路", 4]] },
    { "q": "台北新莊第一市場", "note": "只有官方全名去掉市／縣，舊名不去字：臺北縣（新北市的舊名）不會變成「臺北」，台北只拆到臺北市", "expected": [] }
  ]
}
$cases$::jsonb as doc;
-- <<< search_cases.json

-- 只留案例的場地：既有場地（seed 的示意資料）在交易裡標成已刪除
update public.venues set deleted_at = pg_catalog.now() where deleted_at is null;

create temporary table search_case_venues on commit drop as
select v ->> 'key' as key, (v ->> 'id')::uuid as venue_id, v as doc
  from search_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'venues') as v;

create temporary table search_case_queries on commit drop as
select q.ord::integer as query_no, q.e as doc
  from search_cases_doc d
 cross join lateral pg_catalog.jsonb_array_elements(d.doc -> 'queries') with ordinality as q(e, ord);

-- ---------------------------------------------------------------------
-- 建資料（postgres 身分，交易結束後回復）
-- ---------------------------------------------------------------------
do $$
begin
  insert into public.venues (id, name, aliases, venue_kind, address, location, location_method,
                             district_code, district_source, status)
  select c.venue_id, c.doc ->> 'name',
         array(select pg_catalog.jsonb_array_elements_text(c.doc -> 'aliases')),
         (c.doc ->> 'venue_kind')::public.venue_kind, c.doc ->> 'address',
         extensions.st_setsrid(
           extensions.st_makepoint((c.doc ->> 'lng')::double precision, (c.doc ->> 'lat')::double precision), 4326
         )::extensions.geography,
         'pin', c.doc ->> 'district_code', 'manual', (c.doc ->> 'status')::public.venue_status
    from search_case_venues c;

  -- 防止「沒建到資料＝全部通過」，也確認示意資料真的不在了
  assert (select count(*) from public.venues where deleted_at is null) = (select count(*) from search_case_venues),
    '未刪除的場地應該只剩案例的場地';
  assert (select count(*) from search_case_venues) >= 15, '案例場地太少（JSON 沒有正確嵌入？）';
  -- 行政區照案例（district_source = manual，不由座標判斷）：jest 那邊也是照案例的代碼
  assert not exists (
    select 1 from public.venues v join search_case_venues c on c.venue_id = v.id
     where v.district_code is distinct from c.doc ->> 'district_code'
  ), '案例場地的行政區應照 JSON 指定';
end
$$;

grant select on search_cases_doc, search_case_venues, search_case_queries to anon;

set local role anon;

-- ---------------------------------------------------------------------
-- 1. 每個查詢：依序回傳的 [代號, rank]＝expected（county、limit 沒寫＝不限、20）
-- ---------------------------------------------------------------------
do $$
declare
  q record;
  v_got text[];
  v_want text[];
  v_n integer := 0;
begin
  for q in select * from search_case_queries order by query_no loop
    select coalesce(pg_catalog.array_agg(coalesce(c.key, '（不是案例的場地）') || ':' || s.rank order by s.ord), '{}')
      into v_got
      from public.search_venues(q.doc ->> 'q', q.doc ->> 'county', coalesce((q.doc ->> 'limit')::integer, 20))
           with ordinality as s(id, title, subtitle, lng, lat, rank, is_demo, ord)
      left join search_case_venues c on c.venue_id = s.id;
    select coalesce(pg_catalog.array_agg((e ->> 0) || ':' || (e ->> 1) order by t.ord), '{}')
      into v_want
      from pg_catalog.jsonb_array_elements(q.doc -> 'expected') with ordinality as t(e, ord);
    if v_got is distinct from v_want then
      raise exception '查詢 %「%」（county=%、limit=%；%）應為 %，實際 %', q.query_no, q.doc ->> 'q',
        coalesce(q.doc ->> 'county', '不限'), coalesce(q.doc ->> 'limit', '20'), q.doc ->> 'note', v_want, v_got;
    end if;
    v_n := v_n + 1;
  end loop;
  assert v_n >= 30, '查詢只有 ' || v_n || ' 個（JSON 沒有正確嵌入？）';
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- 2. 縣市與區名只有中文字：normalize_zh 對它們只做「臺峯舘→台峰館」。search_venues 先用這個比第一個字再正規化
--    （不用每次搜尋都把 390 個名稱正規化一遍）；名稱裡要是出現英數、空白或標點，這個前提就不成立、比對會漏掉。
-- ---------------------------------------------------------------------
do $$
declare
  v_bad text;
begin
  select pg_catalog.string_agg(x.nm, '、')
    into v_bad
    from (
      select d.name as nm from public.districts d
      union all select a from public.districts d cross join lateral pg_catalog.unnest(d.aliases) as a
      union all select c.name from public.counties c
      union all select c.short_name from public.counties c
      -- 全名去掉「市／縣」（migration 20261213000001）：和 search_venues 同一個條件
      union all select pg_catalog.left(c.name, -1) from public.counties c
       where pg_catalog.char_length(c.name) >= 3 and pg_catalog.right(c.name, 1) in ('市', '縣')
      union all select a from public.counties c cross join lateral pg_catalog.unnest(c.aliases) as a
    ) as x
   where public.normalize_zh(x.nm) is distinct from pg_catalog.translate(x.nm, '臺峯舘', '台峰館');
  assert v_bad is null, '這些縣市或區名的 normalize_zh 不只換「臺峯舘」，search_venues 的第一個字比對要改：' || v_bad;
  assert (select count(*) from public.districts) >= 368 and (select count(*) from public.counties) = 22,
    '行政區沒有載入（seed 01）：前提檢查等於沒做';
end
$$;

rollback;
\o
