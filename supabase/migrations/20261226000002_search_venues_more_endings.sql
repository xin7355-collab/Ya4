-- =====================================================================
-- 攤販人生 P1 ‧ 20261226000002：搜尋認得更多平常的叫法——「…早市」「…黃昏市場」「…菜市場」「…攤販集中場」「…直銷中心」「…商場」
--
--   為什麼（2026-12-26，在內容等同正式資料庫的演練資料庫查的，1,153 個公開場地）：
--     1. 早市、黃昏市場是營業時段，名稱多半只寫「市場」：有早市時段的 524 個場地裡 517 個的名稱與別名沒有「早市」。
--        打「台中早市」「板橋早市」「東門早市」「板橋黃昏市場」都是 0 筆，攤販會以為 App 沒有那裡的早市。
--        把 435 個「…市場」的名稱改打「…早市」，435 個都找不到。
--     2. 同一種地方各機關寫法不同：高雄名冊寫「…攤販臨時集中場」，電子地圖與公廁資料寫「…攤販集中場」，別的縣市寫
--        「…攤販集中區」「…攤集區」。照地圖上的標示打：54 個「…攤販臨時集中場」少打「臨時」全部找不到，
--        「集中場」和「集中區」互換 78 個也全部找不到。
--     3. 「…漁港直銷中心」（正式名稱夾著魚貨、漁產品）9 個有 8 個找不到；「公有…商場」（市場處的寫法）13 個都找不到。
--     4. 打「…菜市場」「…傳統市場」也找不到（拆出來的前面是「三民菜」）。
--     5. 區名比到別的字裡面：打「中區市場」「中區夜市」，先列出全國名稱寫「…攤販集中區」的地方（裡面有「中區」），
--        臺中市中區自己的市場排在後面；打「新市市場」先列出木新市場、內新市場、大新市場…，
--        臺南市新市區的那一座排第 7（App 一開始只顯示 5 筆，看不到）。
--
--   怎麼修（只改 search_venues；拆解比對的結尾對照表 endings）：
--     1. 結尾從「最後兩個字」改成樣式（tail），多六種叫法；名稱是不是那一類也改用樣式（word）。
--     2. 「…夜市」「…早市」「…黃昏市場」也看營業時段（session）：有那種還沒結束的時段就確定是（rank 4）。
--        只打縣市或區名（「台中早市」）＝那裡所有早市（rank 5），和「台中夜市」相同。
--        因此有夜市時段、類型不是夜市的 8 個場地（士林市場、樹林保安攤集區…）打「…夜市」也找得到了。
--     3. 市場與攤集區的名稱有前面的字、但不知道是早市還是黃昏市場（沒有時段資料，或整天都開）→「可能是」（rank 5）。
--        已經知道是別種時段的不列：只有黃昏時段的市場不會出現在「…早市」。
--     4. 比「有沒有前面的字」之前先把通用字隔開：「集中區」換成「集中場」（同一種叫法）、「市場」前面加空白
--        （normalize_zh 會去掉空白，關鍵字與名稱裡本來不會有）。整個關鍵字的包含（rank 1–3）不變。
--        縣市／區名後面緊接「路」「街」的是路名，不拆（「大同路攤販集中場」不會先列出大同區的寧夏夜市）。
--     5. 多回傳 aliases（場地的全部別名）：打「武昌市場」找到「南京東路5段59巷27弄攤販集中場」，畫面只有名稱和縣市區名，
--        看的人會以為搜錯。App 拿別名算「又稱「武昌市場」」（要不要寫、寫哪一個都在 App 算：src/lib/venueSearch.ts 的
--        aliasMatcher；示意資料模式用同一個，SQL 不重寫一遍）。有別名的公開場地有 346 個。
--
--   放棄的做法：
--     - 每個場地補別名：幾百個場地要補好幾種寫法，之後新增的場地又會漏。
--     - 「…早市」不看時段、把名稱有那幾個字的市場都列出來：黃昏市場也會混進去，攤販會跑錯時間。
--     - 「…夜市」也列「可能是」的市場：沒有官方資料說是同一處（「瑞豐夜市」不找「瑞豐市場」），維持原本的決定。
--     - 把「又稱…」直接組進 subtitle：App 就分不出縣市區名和別名，寫法也改不了。
--
--   相容：參數、權限、rank 的意思、原本的 7 個回傳欄位都不變，只在最後多一欄 aliases（手機上還沒更新的 App 用欄名讀，不受影響）；
--   原本找得到的都還在，只有「確定是」的會往前；拿掉的只有第 4 點隔開以後不再撞到的外地場地（正式資料的 4,796 個關鍵字裡 5 個）。
--   示意資料模式同一套規則：src/lib/venueSearch.ts。
--   共用案例：src/lib/__tests__/fixtures/search_cases.json（jest：searchShared.test.ts；SQL：supabase/tests/22_search_shared.sql）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- search_venues：下面是整份函式；縣市／區名開頭、路名數字的部分與 20261225000003 相同
-- 回傳欄位變多，create or replace 不能改（42P13），要先 drop；同一個交易裡做，最後重新給權限。沒有 view 或函式相依在它上面
-- （drop 不加 cascade：真的有相依時會停下來，不會跟著刪掉別的東西）
-- ---------------------------------------------------------------------
drop function public.search_venues(text, text, int);

create function public.search_venues(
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
  is_demo boolean,
  aliases text[]
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- 官方名稱裡常夾著、攤販不會打的字：市場（水仙宮市場＝水仙宮公有零售市場）、市集（花博市集＝臺北花博農民市集）
  c_market_ignored constant text := '公有|民有|零售';
  c_fair_ignored constant text := '假日|週末|周末|觀光|創意|文創|農夫|農民|小農|有機';
  c_none constant public.venue_kind[] := '{}';
  c_market constant public.venue_kind[] := '{public_market,private_market}';
  c_fair constant public.venue_kind[] := '{fair_ground}';
  c_market_or_fair constant public.venue_kind[] := '{public_market,private_market,fair_ground}';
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
    -- forms：關鍵字的每一種寫法（延平北路三段、延平北路3段）；沒有路名數字時只有一種
    -- LIKE 的跳脫：\ 與 % 當一般字元（_ 已被 normalize_zh 去掉）；「%」不會變成萬用字元
    select f.forms,
           array(select pg_catalog.replace(pg_catalog.replace(u, '\', '\\'), '%', '\%') || '%'
                 from pg_catalog.unnest(f.forms) as u) as starts,
           array(select '%' || pg_catalog.replace(pg_catalog.replace(u, '\', '\\'), '%', '\%') || '%'
                 from pg_catalog.unnest(f.forms) as u) as holds
    from (select public.normalize_zh(q) as n) as x
    cross join lateral (select public.road_number_forms(x.n) as forms) as f
    where x.n is not null and x.n <> ''
  ),
  needles as (
    select u as n from params p cross join lateral pg_catalog.unnest(p.forms) as u
  ),
  county_prefix as (
    -- 開頭的縣市名（全名、簡稱、全名去掉最後的「市／縣」、舊名）；另外一列 pn = '' 代表「沒有縣市名」，
    -- 讓區名也可以直接開頭。去字只拿官方全名（c.name）算、舊名（c.aliases）不去：臺北縣→「臺北」會把「台北…」
    -- 誤拆到新北市。「新竹」「嘉義」同時是市和縣的開頭，兩個縣市都找（兩列 county_prefix）。
    -- 先比第一個字再正規化：縣市與區名只有中文字，normalize_zh 對它們只做「臺峯舘→台峰館」（測試 22 檢查過），
    -- 不用每次搜尋都把 390 個名稱全部正規化一遍。
    select null::text as county_code, ''::text as pn
    from needles p
    union
    select c.code, x.pn
    from needles p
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
    from needles p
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
    -- 整個關鍵字（全國），或開頭是縣市／區名時剩下的字（只在那個縣市／區裡找；至少剩 2 個字）。
    -- 後面緊接「路」「街」的是路名，不是區名：「大同路攤販集中場」不拆成臺北市大同區的「路攤販集中場」
    select null::text as county_code, null::text as district_code, p.n as rest, false as scoped
    from needles p
    union
    select pp.county_code, pp.district_code, pg_catalog.substr(p.n, pg_catalog.char_length(pp.pn) + 1), true
    from needles p
    cross join place_prefix pp
    where pg_catalog.char_length(p.n) >= pg_catalog.char_length(pp.pn) + 2
      and pg_catalog.left(p.n, pg_catalog.char_length(pp.pn)) = pp.pn
      and pg_catalog.substr(p.n, pg_catalog.char_length(pp.pn) + 1) !~ '^(路|街|巷|弄|大道)'
  ),
  endings (tail, word, kinds, session, maybe, ignored) as (
    -- 一列是一種平常的叫法。符合任何一項就「確定是」（rank 4）：名稱或別名寫著 word、類型在 kinds 裡、有 session 這種時段；
    -- maybe＝這些類型的場地名稱有前面的字就算「可能是」（rank 5）。
    --   tail＝關鍵字的結尾（去掉它剩下的就是前面的字）；ignored＝前面的字與名稱裡都不計的字。
    -- 一個關鍵字可以同時符合兩列（「智光黃昏市場」：黃昏市場、市場），取最好的一級
    values
      ('夜市$', '夜市', '{night_market}'::public.venue_kind[], 'night_market'::public.session_type, c_none, '觀光'),
      ('早市$', '早市', c_none, 'morning_market', c_market_or_fair, c_market_ignored),
      ('黃昏市場$', '黃昏', c_none, 'evening_market', c_market_or_fair, c_market_ignored),
      ('市場$', '市場', c_market, null, c_fair, c_market_ignored),
      ('菜市[場仔]?$|傳統市場$', '市場', c_market, null, c_fair, c_market_ignored || '|傳統'),
      ('市集$', '市集', c_none, null, c_fair, c_fair_ignored),
      ('花市$', '花市', c_none, null, c_fair, c_fair_ignored),
      ('玉市$', '玉市', c_none, null, c_fair, c_fair_ignored),
      ('漁市$', '漁市', c_none, null, c_fair, c_fair_ignored),
      -- 攤販集中場、攤販臨時集中場、臨時攤販集中場、攤販集中區、集中場、攤集區、攤集場：同一種地方，各機關寫法不同
      ('((臨時)?攤販)?(臨時)?集中[場區]$|攤集[場區]$', '集中[場區]|攤集[場區]', c_none, null,
       '{fair_ground,night_market}', c_market_ignored || '|觀光|市場'),
      ('直銷(中心|賣場)$', '直銷', c_none, null, c_fair, '觀光|魚貨|漁貨|漁產品|漁產|魚產品|魚產'),
      ('商場$', '商場', c_none, null, c_market_or_fair, c_market_ignored)
  ),
  terms as (
    -- word 是空的：名稱、別名、地址包含剩下的字（只在開頭是縣市／區名時；整個關鍵字的包含就是 rank 3）。
    --   剩下的只有「夜市」「市場」時不用：交給下面的「那裡所有的夜市／市場」（weak，rank 5）。
    -- stem 和被比的字都先把通用字隔開（集中區→集中場、市場前面加空白），區名才不會比到「集中區」「…新市場」裡面
    select s.county_code, s.district_code,
           pg_catalog.replace(pg_catalog.replace(s.rest, '集中區', '集中場'), '市場', ' 市場') as stem, false as weak,
           null::text as word, null::public.venue_kind[] as kinds, null::public.session_type as session,
           null::public.venue_kind[] as maybe, null::text as ignored
    from scopes s
    where s.scoped and s.rest not in ('夜市', '市場')
    union all
    -- 「…夜市」「…早市」「…市場」「…市集」…：前面的字至少 2 個，只比名稱與別名、不比地址；
    --   前面沒字＝那個縣市／區所有的夜市、早市、市場或市集（weak；這時只列確定是的，不把「可能是」的攤集區全列出來）
    select s.county_code, s.district_code,
           pg_catalog.replace(pg_catalog.replace(x.stem, '集中區', '集中場'), '市場', ' 市場'), x.stem = '', e.word, e.kinds, e.session,
           case when x.stem <> '' then e.maybe else c_none end, e.ignored
    from scopes s
    join endings e on s.rest ~ e.tail
    cross join lateral (
      select pg_catalog.regexp_replace(pg_catalog.regexp_replace(s.rest, e.tail, ''), e.ignored, '', 'g') as stem) as x
    where pg_catalog.char_length(x.stem) >= 2 or (s.scoped and x.stem = '')
  ),
  session_types as (
    -- 每個場地還沒結束的時段類型（與 v_venue_cards.session_types 同一個條件）；
    -- 只有「…夜市」「…早市」「…黃昏市場」的拆法要看，其他關鍵字不查時段表
    select s.venue_id, pg_catalog.array_agg(distinct s.session_type) as types
    from public.venue_sessions s
    where s.deleted_at is null
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > public.taipei_today())
      and exists (select 1 from terms t where t.session is not null)
    group by s.venue_id
  ),
  hits as (
    select
      v.id as venue_id,
      v.name as venue_name,
      c.name || d.name as place,
      extensions.st_x(v.location::extensions.geometry) as x,
      extensions.st_y(v.location::extensions.geometry) as y,
      case
        when public.normalize_zh(v.name) = any (p.forms)
          or array(select public.normalize_zh(a) from pg_catalog.unnest(v.aliases) as a) && p.forms then 1
        when public.normalize_zh(v.name) like any (p.starts) then 2
        when v.search_norm like any (p.holds) then 3
        else dm.dr
      end as r,
      v.is_demo as demo,
      v.aliases as venue_aliases,
      coalesce(c.sort_order, 999) as sort_key
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    cross join params p
    left join session_types st on st.venue_id = v.id
    -- 拆解比對：符合的拆法裡最好的一級；都不符合＝null。
    --   4＝有那幾個字、也確定是那一類；5＝只是那個縣市／區的夜市、早市、市場或市集（weak），或「可能是」的
    left join lateral (
      select pg_catalog.min(case when t.weak or not k.sure then 5 else 4 end) as dr
      from terms t
      -- 名稱＋別名（不含地址）：只有這種結尾的拆法才要算；offset 0 讓它對每個場地只算一次（下面用到兩次）
      cross join lateral (
        select case when t.word is not null then pg_catalog.concat_ws('|',
                 public.normalize_zh(v.name),
                 pg_catalog.array_to_string(
                   array(select public.normalize_zh(a) from pg_catalog.unnest(v.aliases) as a), '|')) end as names
        offset 0
      ) as nm
      cross join lateral (
        -- 沒有時段資料時 st.types 是 null：補成 false，不然 sure 會變成 null、下面的 case 會把「可能是」算成 4
        select t.word is null or v.venue_kind = any (t.kinds) or nm.names ~ t.word
               or coalesce(t.session = any (st.types), false) as sure
      ) as k
      where (t.county_code is null or t.county_code = d.county_code)
        and (t.district_code is null or t.district_code = v.district_code)
        -- 「可能是」：打「…早市」「…黃昏市場」時，已經知道是別種時段的不列；不知道是哪一種、或整天都開（日間市場）的才算
        and (k.sure or (v.venue_kind = any (t.maybe)
                        and (t.session is null or st.types is null or 'daytime_market' = any (st.types))))
        and pg_catalog.strpos(
              pg_catalog.replace(pg_catalog.replace(
                case when t.word is null then v.search_norm else pg_catalog.regexp_replace(nm.names, t.ignored, '', 'g') end,
                '集中區', '集中場'), '市場', ' 市場'),
              t.stem) > 0
    ) as dm on true
    where v.deleted_at is null
      and v.status = 'published'
      and (p_county_code is null or d.county_code = p_county_code)
      and (v.search_norm like any (p.holds) or dm.dr is not null)
  )
  select h.venue_id, h.venue_name, h.place, h.x, h.y, h.r, h.demo, h.venue_aliases
  from hits h
  order by h.r, h.sort_key, pg_catalog.char_length(h.venue_name), h.venue_name collate pg_catalog."C", h.venue_id
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
end
$$;
comment on function public.search_venues(text, text, int) is
  '只搜場地（App 的縣市與鄉鎮市區在手機上搜尋）；rank 1=名稱或別名完全符合 2=名稱開頭 3=名稱／別名／地址包含 '
  '4=拆解比對（開頭是縣市（含全名去掉市／縣：新竹、嘉義）／區名時只在那裡找剩下的字；'
  '「…夜市」「…早市」「…黃昏市場」「…市場」「…菜市場」「…市集」「…花市」「…玉市」「…漁市」「…攤販集中場（集中區、攤集區）」'
  '「…直銷中心」「…商場」找那一類的名稱或別名，夜市、早市、黃昏市場也看營業時段；公有／零售／觀光／假日／農民這類字不計）'
  '5=只是那個縣市／區的夜市、早市、市場或市集，或名稱有那幾個字但不確定是那一類（攤集區、不知道是早市還是黃昏的市場）；'
  '路名數字的兩種寫法（三段＝3段）都比（road_number_forms）；aliases＝場地的全部別名（App 用來寫「又稱…」）；'
  'q ≤ 100 字；p_limit 1–50';

revoke all on function public.search_venues(text, text, int) from public;
grant execute on function public.search_venues(text, text, int) to anon, authenticated, service_role;
