-- =====================================================================
-- 攤販人生 P1 ‧ 20261213000001：搜尋開頭打「新竹」「嘉義」也會拆開（search_venues 縣市名多一種寫法）
--
--   為什麼：20261211000004 的拆解比對認得「開頭是縣市名」，縣市名用的是全名、簡稱、舊名。但新竹市、新竹縣、
--   嘉義市、嘉義縣在 counties 的簡稱就是全名（兩個縣市同名，簡稱不能只寫「新竹」），連江縣的簡稱是「馬祖」，
--   所以攤販打「新竹竹蓮市場」「嘉義文化路夜市」「連江…」時開頭對不到任何縣市，整串字只能當成一個名稱去找，0 筆。
--   證據（2026-12-13，演練資料庫＝正式資料庫的內容＋第一百零六包）：「新竹竹蓮市場」0 筆，但「新竹市竹蓮市場」
--   「竹蓮市場」都找得到竹蓮公有零售市場；「嘉義文化路夜市」0 筆，「嘉義市文化路夜市」找得到文化路夜市。
--   臺中、臺南沒有這個問題（「台中」「台南」是簡稱）。第一百零五包的文件把它列為已知問題。
--   套用這個 migration 後同一批查詢：「新竹竹蓮市場」「嘉義文化路夜市」各 1 筆（rank 4），其他結果不變
--   （「台北新莊第一市場」仍是 0 筆、「臺北縣新莊」仍只列新北市新莊區）。
--
--   怎麼修：縣市名多一種寫法——官方全名（≥ 3 字）去掉最後的「市」或「縣」：新竹市、新竹縣→新竹，嘉義市、嘉義縣
--   →嘉義，連江縣→連江。其他縣市去字後就是原本的簡稱（臺北市→臺北＝台北、宜蘭縣→宜蘭），不會多出新的拆法。
--   「新竹」同時是新竹市和新竹縣的開頭：兩個縣市都找（「新竹夜市」列出新竹市和新竹縣的夜市），排序照舊
--   （rank → 縣市排序 → 名稱字數 → 名稱），新竹市（排序 5）在新竹縣（6）前面。
--   只拿官方全名去字、舊名不去：新北市的舊名「臺北縣」去字是「臺北」，「台北新莊第一市場」就會被拆成
--   「新北市裡的新莊第一市場」——臺北市的人打「台北…」不該跑出新北市的場地（共用案例有這一題，結果要是 0 筆）。
--   其他部分（比對方式、rank、排序、權限）和 20261211000004 完全相同，下面是整份函式（create or replace）。
--
--   放棄的做法：
--     - 在 counties.aliases 加「新竹」「嘉義」：01 行政區 seed 是 npm run map:build 產生的（禁止手改），
--       02 參考資料的舊名是「以前的正式名稱」，「新竹」不是任何一個縣市的舊名；而且要另寫 migration 改正式資料。
--     - 只讓「新竹」對到新竹市：猜不出攤販要的是市還是縣（竹北的夜市在新竹縣），兩個都列、交給排序比較誠實。
--   代價：開頭是「新竹」「嘉義」時多一組拆法（每次搜尋多幾列 county_prefix，毫秒級）。
--
--   相容：參數、回傳欄位、權限都不變（App 不用改；舊版 App 照伺服器的順序顯示）。
--   示意資料模式同一條規則：src/lib/venueSearch.ts 的 countyStem（src/features/search/venueSearchPlaces.ts 用它）。
--   測試：supabase/tests/22_search_shared.sql（共用案例 src/lib/__tests__/fixtures/search_cases.json 新增
--   新竹竹蓮市場、新竹夜市、新竹市場、嘉義文化路夜市、台北新莊第一市場）；原本的行為照舊由 21、22 驗證。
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
    -- 開頭的縣市名（全名、簡稱、全名去掉最後的「市／縣」、舊名）；另外一列 pn = '' 代表「沒有縣市名」，
    -- 讓區名也可以直接開頭。去字只拿官方全名（c.name）算、舊名（c.aliases）不去：臺北縣→「臺北」會把「台北…」
    -- 誤拆到新北市。「新竹」「嘉義」同時是市和縣的開頭，兩個縣市都找（兩列 county_prefix）。
    -- 先比第一個字再正規化：縣市與區名只有中文字，normalize_zh 對它們只做「臺峯舘→台峰館」（測試 21 檢查過），
    -- 不用每次搜尋都把 390 個名稱全部正規化一遍。
    select null::text as county_code, ''::text as pn
    from params p
    union
    select c.code, x.pn
    from params p
    cross join public.counties c
    cross join lateral pg_catalog.unnest(
      array[c.name, c.short_name,
            case when pg_catalog.char_length(c.name) >= 3 and pg_catalog.right(c.name, 1) in ('市', '縣')
                 then pg_catalog.left(c.name, -1) end] || c.aliases) as nm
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
  '4=拆解比對（開頭是縣市（含全名去掉市／縣：新竹、嘉義）／區名時只在那裡找剩下的字；'
  '「…夜市」找夜市類、「…市場」找市場類的名稱或別名，'
  '觀光／公有／民有／零售不計）5=只符合那個縣市／區的所有夜市或市場；q ≤ 100 字；p_limit 1–50';

revoke all on function public.search_venues(text, text, int) from public;
grant execute on function public.search_venues(text, text, int) to anon, authenticated, service_role;
