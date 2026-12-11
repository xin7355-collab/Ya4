-- =====================================================================
-- 攤販人生 P1 ‧ 20261211000004：搜尋用「俗稱」也找得到場地（search_venues 加拆解比對，rank 4）
--
--   為什麼：場地名稱照官方清冊寫（「水仙宮公有零售市場」「六合二路攤販臨時集中場」「廟口」），攤販搜尋時打的是
--   平常的叫法（「水仙宮市場」「六合夜市」「基隆廟口」）。原本只比「名稱、別名、地址有沒有包含整個關鍵字」，
--   這些都 0 筆，看起來像「資料庫沒有這個市場」。證據（2026-12-11，演練資料庫＝正式資料庫的內容）：
--     六合夜市、水仙宮市場、開元市場、新化市場、基隆廟口、廟口夜市、新莊第一市場 → 都是 0 筆，
--     但這些場地都在（六合的別名是「六合觀光夜市」、基隆的是「廟口」、新莊的是「第一公有市場」）。
--   創辦人轉來的外部比對也把其中幾個當成「缺漏」。
--
--   怎麼修：原本的比對與排序（rank 1 名稱或別名完全符合、2 名稱開頭、3 名稱／別名／地址包含）完全不動；
--   都不符合的場地再看下面三種拆法，符合的排在原本的結果後面（rank 4；只符合「那個縣市／區的所有夜市或市場」的是 rank 5）：
--     1. 開頭是縣市或鄉鎮市區名（含簡稱：「台中」「新莊」「基隆」；區名去掉最後的「區鄉鎮市」，至少剩 2 個字才算；
--        也可以縣市名＋區名：「新北市新莊區」「台南中西區」）：剩下的字（至少 2 個字）只在那個縣市／區裡找名稱、
--        別名、地址。例：基隆廟口 → 基隆市裡有「廟口」的場地；台中夜市 → 臺中市裡的夜市。
--     2. 結尾是「夜市」：前面的字（「觀光」不計）在夜市類場地（場地類型是夜市，或名稱／別名有「夜市」）的
--        名稱或別名裡。例：六合夜市 → 「六合二路攤販臨時集中場」（夜市類，別名六合觀光夜市）。
--     3. 結尾是「市場」：前面的字（「公有」「民有」「零售」不計）在市場類場地（公有或民有市場，或名稱／別名有
--        「市場」）的名稱或別名裡。例：水仙宮市場 → 水仙宮公有零售市場、水仙宮民有市場。
--     2、3 前面的字至少 2 個字（「東夜市」不會把所有名稱有「東」的夜市都列出來）；跟 1 一起用時（「台中夜市」
--     「新化市場」）可以只剩「夜市」「市場」：列出那個縣市／區所有的夜市或市場，排在 rank 5——
--     「新化市場」先列名稱有「新化」的新化公有零售市場（rank 4），新化區其他的市場（正新黃昏市場）排在後面。
--   不做的：「瑞豐夜市」不會找到「瑞豐市場」（市場類、不是夜市類：沒有官方資料說兩者是同一處），「通化街夜市」
--   不會找到「臨江街攤販集中場」（名稱沒有通化）——這兩種要有官方依據才加別名（寫入包的「別名補充」）。
--   2、3 只比名稱與別名、不比地址：「中山夜市」不應該列出開在中山路上的每個夜市。
--
--   放棄的做法：
--     - 把「公有零售」「攤販臨時集中場」等字從 search_norm 拿掉：要改 trigger、重算全部場地（版本號全部 +1），
--       而且「基隆廟口」「廟口夜市」還是找不到。
--     - 用 pg_trgm 相似度：「六合夜市」和「六合二路攤販臨時集中場」只有兩個字一樣，相似度很低；門檻調低又會
--       把不相干的場地混進來，排序也難解釋。
--     - 加一個欄位存寬鬆名稱：要改資料表（CLAUDE.md §9），而且區名、縣市名要跟著場地搬家更新。
--   代價：rank 4、5 每次搜尋要對已發佈場地算一次名稱正規化（只在 2、3 用得到時；約 800 個場地，毫秒級）；
--   可能多列幾個不太相關的場地，但一定排在原本的結果後面，不會把原本找得到的擠掉。
--   App：伺服器排好順序，App 照順序顯示（supabaseMappers 的 rank 只是標記，舊版 App 把 4、5 當成「包含」，順序不變）。
--
--   順便修：同 rank、同縣市、同字數時的名稱排序改用字碼順序（collate "C"）。原本用資料庫預設的排序規則，
--   CI 的 en_US 不分大小寫、本機的 C.UTF-8 分，同一批結果在不同環境順序不同，也和示意資料模式（依字碼）對不上
--   ——和 find_venues 在 20261204000006 修的是同一件事。
--
--   相容：參數、回傳欄位、權限都不變（App 不用改）；search_places 不動（舊版 App 用）。
--   測試：supabase/tests/22_search_shared.sql（前端與 DB 共用案例 src/lib/__tests__/fixtures/search_cases.json，
--   示意資料模式 src/lib/venueSearch.ts 跑同一份）；原本的行為照舊由 21_search_venues.sql 驗證。
-- =====================================================================

create or replace function public.search_venues(
  q text,
  p_county_code text default null,
  p_limit int default 20
)
returns table (
  id uuid,
  title text,
  subtitle text,
  lng double precision,
  lat double precision,
  rank int,
  is_demo boolean
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- 超長輸入在正規化之前就擋（數 MB 的 q 會讓 normalize_zh 耗掉好幾秒，見 20_functions_search.sql 的證據）
  if q is not null and pg_catalog.char_length(q) > 100 then
    raise exception '搜尋字串過長（上限 100 字，收到 % 字）', pg_catalog.char_length(q) using errcode = '22023';
  end if;
  if p_county_code is not null and p_county_code !~ '^[0-9]{5}$' then
    raise exception 'p_county_code 必須是 5 碼縣市代碼' using errcode = '22023';
  end if;

  return query
  with params as (
    -- LIKE 的跳脫：\ 與 % 當一般字元（_ 已被 normalize_zh 去掉）；「%」不會變成萬用字元
    select x.n, pg_catalog.replace(pg_catalog.replace(x.n, '\', '\\'), '%', '\%') as e
    from (select public.normalize_zh(q) as n) as x
    where x.n is not null and x.n <> ''
  ),
  county_prefix as (
    -- 開頭的縣市名（全名、簡稱、舊名）；另外一列 pn = '' 代表「沒有縣市名」，讓區名也可以直接開頭。
    -- 先比第一個字再正規化：縣市與區名只有中文字，normalize_zh 對它們只做「臺峯舘→台峰館」（測試 21 檢查過），
    -- 不用每次搜尋都把 390 個名稱全部正規化一遍。
    select null::text as county_code, ''::text as pn
    from params p
    union
    select c.code, x.pn
    from params p
    cross join public.counties c
    cross join lateral pg_catalog.unnest(array[c.name, c.short_name] || c.aliases) as nm
    cross join lateral (select public.normalize_zh(nm) as pn) as x
    where nm is not null
      and pg_catalog.translate(pg_catalog.left(nm, 1), '臺峯舘', '台峰館') = pg_catalog.left(p.n, 1)
      and x.pn <> ''
      and pg_catalog.left(p.n, pg_catalog.char_length(x.pn)) = x.pn
  ),
  place_prefix as (
    -- 縣市名開頭（基隆、台中市）
    select cp.county_code, null::text as district_code, cp.pn
    from county_prefix cp
    where cp.county_code is not null
    union
    -- 區名開頭（新莊、中西區），或縣市名＋區名（新北市新莊區、台南中西區）。
    -- 區名：全名，以及去掉最後的「區鄉鎮市」後至少 2 個字的簡稱
    select d.county_code, d.code, cp.pn || public.normalize_zh(nm)
    from params p
    cross join county_prefix cp
    join public.districts d on cp.county_code is null or d.county_code = cp.county_code
    cross join lateral pg_catalog.unnest(
      array[d.name,
            case when pg_catalog.char_length(d.name) >= 3 and pg_catalog.right(d.name, 1) in ('區', '鄉', '鎮', '市')
                 then pg_catalog.left(d.name, -1) end] || d.aliases) as nm
    where nm is not null
      and pg_catalog.translate(pg_catalog.left(nm, 1), '臺峯舘', '台峰館')
          = pg_catalog.substr(p.n, pg_catalog.char_length(cp.pn) + 1, 1)
  ),
  scopes as (
    -- 整個關鍵字（全國），或開頭是縣市／區名時剩下的字（只在那個縣市／區裡找；至少剩 2 個字）
    select null::text as county_code, null::text as district_code, p.n as rest, false as scoped
    from params p
    union
    select pp.county_code, pp.district_code, pg_catalog.substr(p.n, pg_catalog.char_length(pp.pn) + 1), true
    from params p
    cross join place_prefix pp
    where pg_catalog.char_length(p.n) >= pg_catalog.char_length(pp.pn) + 2
      and pg_catalog.left(p.n, pg_catalog.char_length(pp.pn)) = pp.pn
  ),
  terms as (
    -- any：名稱、別名、地址包含剩下的字（只在開頭是縣市／區名時；整個關鍵字的包含就是 rank 3）。
    --   剩下的只有「夜市」「市場」時不用：交給下面 night／market 的「那裡所有的夜市／市場」（rank 5）。
    select s.county_code, s.district_code, 'any'::text as kind, s.rest as stem, false as weak
    from scopes s
    where s.scoped and s.rest not in ('夜市', '市場')
    union all
    -- night：「…夜市」→ 夜市類場地的名稱或別名包含前面的字（「觀光」不計）；前面沒字＝那個縣市／區所有的夜市
    select s.county_code, s.district_code, 'night', x.stem, x.stem = ''
    from scopes s
    cross join lateral (select pg_catalog.replace(pg_catalog.left(s.rest, -2), '觀光', '') as stem) as x
    where pg_catalog.right(s.rest, 2) = '夜市'
      and (pg_catalog.char_length(x.stem) >= 2 or (s.scoped and x.stem = ''))
    union all
    -- market：「…市場」→ 市場類場地的名稱或別名包含前面的字（「公有」「民有」「零售」不計）；前面沒字＝所有的市場
    select s.county_code, s.district_code, 'market', x.stem, x.stem = ''
    from scopes s
    cross join lateral (
      select pg_catalog.regexp_replace(pg_catalog.left(s.rest, -2), '公有|民有|零售', '', 'g') as stem) as x
    where pg_catalog.right(s.rest, 2) = '市場'
      and (pg_catalog.char_length(x.stem) >= 2 or (s.scoped and x.stem = ''))
  ),
  hits as (
    select
      v.id as venue_id,
      v.name as venue_name,
      c.name || d.name as place,
      extensions.st_x(v.location::extensions.geometry) as x,
      extensions.st_y(v.location::extensions.geometry) as y,
      case
        when public.normalize_zh(v.name) = p.n
          or p.n = any (array(select public.normalize_zh(a) from pg_catalog.unnest(v.aliases) as a)) then 1
        when public.normalize_zh(v.name) like p.e || '%' then 2
        when v.search_norm like '%' || p.e || '%' then 3
        else dm.dr
      end as r,
      v.is_demo as demo,
      coalesce(c.sort_order, 999) as sort_key
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    cross join params p
    -- 拆解比對：符合的拆法裡最好的一級（4＝名稱有那幾個字、5＝只是那個縣市／區的夜市或市場）；都不符合＝null
    left join lateral (
      select pg_catalog.min(case when t.weak then 5 else 4 end) as dr
      from terms t
      -- 名稱＋別名（不含地址）只在 night／market 才算：沒有這兩種拆法時不會對每個場地做正規化
      cross join lateral (
        select case when t.kind = 'any' then null else pg_catalog.concat_ws('|',
                 public.normalize_zh(v.name),
                 pg_catalog.array_to_string(
                   array(select public.normalize_zh(a) from pg_catalog.unnest(v.aliases) as a), '|')) end as names
      ) as nm
      where (t.county_code is null or t.county_code = d.county_code)
        and (t.district_code is null or t.district_code = v.district_code)
        and case t.kind
              when 'any' then pg_catalog.strpos(v.search_norm, t.stem) > 0
              when 'night' then
                (v.venue_kind = 'night_market' or pg_catalog.strpos(nm.names, '夜市') > 0)
                and pg_catalog.strpos(pg_catalog.replace(nm.names, '觀光', ''), t.stem) > 0
              when 'market' then
                (v.venue_kind in ('public_market', 'private_market') or pg_catalog.strpos(nm.names, '市場') > 0)
                and pg_catalog.strpos(pg_catalog.regexp_replace(nm.names, '公有|民有|零售', '', 'g'), t.stem) > 0
              else false
            end
    ) as dm on true
    where v.deleted_at is null
      and v.status = 'published'
      and (p_county_code is null or d.county_code = p_county_code)
      and (v.search_norm like '%' || p.e || '%' or dm.dr is not null)
  )
  select h.venue_id, h.venue_name, h.place, h.x, h.y, h.r, h.demo
  from hits h
  order by h.r, h.sort_key, pg_catalog.char_length(h.venue_name), h.venue_name collate pg_catalog."C", h.venue_id
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
end
$$;
comment on function public.search_venues(text, text, int) is
  '只搜場地（App 的縣市與鄉鎮市區在手機上搜尋）；rank 1=名稱或別名完全符合 2=名稱開頭 3=名稱／別名／地址包含 '
  '4=拆解比對（開頭是縣市／區名時只在那裡找剩下的字；「…夜市」找夜市類、「…市場」找市場類的名稱或別名，'
  '觀光／公有／民有／零售不計）5=只符合那個縣市／區的所有夜市或市場；q ≤ 100 字；p_limit 1–50';

revoke all on function public.search_venues(text, text, int) from public;
grant execute on function public.search_venues(text, text, int) to anon, authenticated, service_role;
