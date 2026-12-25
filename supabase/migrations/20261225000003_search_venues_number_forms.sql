-- =====================================================================
-- 攤販人生 P1 ‧ 20261225000003：搜尋認得路名數字的兩種寫法，也拆「…市集」「…花市」（search_venues、admin_list_venues）
--
--   為什麼（2026-12-25，在內容等同正式資料庫的演練資料庫查的，1,080 個公開場地）：
--     1. 地址與名稱裡的「幾段、幾路、幾街」各機關寫法不同（延平北路3段攤販集中場、重新路二段、大墩11街、光華2路），
--        攤販打另一種寫法就找不到：地址有「數字＋段／路／街」的 298 個公開場地，把那個數字換一種寫法去搜，297 個找不到。
--     2. 市集的正式名稱中間常有「農民、創意、假日」：打「花博市集」「興大市集」「西門紅樓市集」「公館市集」「建國玉市」
--        都是 0 筆（App 裡是臺北花博農民市集、興大有機農夫市集…）。拆解比對只認得「…夜市」「…市場」結尾。
--     3. 公開的 333 個市集場地有 220 個的名稱與別名沒有「市集」「市場」「夜市」（多數叫…攤集區、…攤販集中場），
--        攤販平常叫它「…市場」：「智光黃昏市場」0 筆，App 裡是「智光黃昏攤集區」。
--
--   怎麼修：
--     1. 新函式 public.road_number_forms(text)：把「數字＋段／路／街」「第＋數字」（1–99）換成另一種寫法，回傳原本的字
--        加上其他寫法（最多 5 種）。search_venues 用每一種寫法一起比（完全符合、開頭、包含、拆解都比），
--        admin_list_venues（管理模式的場地清單搜尋）也一樣。沒有這種數字的關鍵字只有 1 種寫法。
--     2. 拆解比對的結尾改成一張對照表（endings），多四種：「…市集」「…花市」「…玉市」「…漁市」。
--        前面的字（假日、農民、創意這類不計）在名稱或別名裡，名稱或別名也有那兩個字 → rank 4。
--     3. 「…市場」「…市集」（和花市、玉市、漁市）前面有字時，也找名稱或別名有那些字的市集場地（攤集區、攤販集中場、
--        漁港直銷中心）。沒寫「市場」「市集」的只是「可能是」→ rank 5，排在原本找得到的後面，原本的順序不變。
--        前面沒字（「鳳山市場」拆成鳳山區＋市場）時照舊只列市場，不把那一區的攤集區全列出來。
--
--   放棄的做法：
--     - 改 normalize_zh／normalizeZh 把數字統一：會動到唯一索引與 search_norm，全部要重算；而且「西園路二」這種打到一半的字
--       會變成找不到（資料已經換成 2 段、關鍵字還沒打到「段」），現在是找得到的。
--     - 補別名：這些場地都要補一份，之後新增的場地又會漏。
--     - 「巷、弄、號」也換：App 的資料幾乎都是阿拉伯數字，攤販也是這樣打，沒有必要。
--     - 「…夜市」也對到市集場地：很多攤集區是早市，會誤導（「瑞豐夜市」不找「瑞豐市場」是同樣的理由）。
--
--   相容：search_venues、admin_list_venues 的參數、回傳欄位、權限都不變（App 不用改）。
--   示意資料模式同一套規則：src/lib/roadNumberForms.ts、src/lib/venueSearch.ts。
--   共用案例：src/lib/__tests__/fixtures/search_cases.json（jest：searchShared.test.ts；SQL：supabase/tests/22_search_shared.sql）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- road_number_forms：路名數字的兩種寫法
-- ---------------------------------------------------------------------
create or replace function public.road_number_forms(p_text text)
returns text[]
language plpgsql
immutable
strict
parallel safe
set search_path = ''
as $$
declare
  c_han constant text[] := array['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  m text[];
  v_num text;        -- 這一段的數字（原本的寫法）
  v_int int;
  v_arabic text;
  v_chinese text;
  v_other text[];    -- 四種組合在這一段各自要接的字
  -- 四種組合：（段, 路街第）＝（阿拉伯, 阿拉伯）、（阿拉伯, 中文）、（中文, 阿拉伯）、（中文, 中文）。
  -- 分成兩組，是因為常見「四維三路2段」這種路名用中文、段用阿拉伯數字的寫法
  v_forms text[] := array['', '', '', ''];
  v_out text[] := array[p_text];
  i int;
begin
  -- 對外的函式都有長度上限（與 normalize_zh 相同）；search_venues 的關鍵字 ≤ 100 字，碰不到
  if pg_catalog.char_length(p_text) > 10000 then
    raise exception 'road_number_forms 輸入過長（上限 10,000 字，收到 % 字）', pg_catalog.char_length(p_text)
      using errcode = '22023';
  end if;
  -- 大部分的關鍵字沒有這種數字：直接回傳原本的字
  if p_text !~ '[0-9一二三四五六七八九十][段路街]|第[0-9一二三四五六七八九十]' then
    return v_out;
  end if;

  for m in
    select pg_catalog.regexp_matches(
      p_text,
      '([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九]|[0-9]+)([段路街])'
      || '|第([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九]|[0-9]+)'
      || '|(.)', 'g')
  loop
    if m[4] is not null then
      v_other := array[m[4], m[4], m[4], m[4]];
    else
      v_num := coalesce(m[1], m[3]);
      if v_num ~ '^[0-9]' then
        -- 100 路、05 街不換（沒有這種寫法；太長的數字也不能轉成 int）
        v_int := case when v_num ~ '^[1-9][0-9]?$' then v_num::int end;
      elsif pg_catalog.strpos(v_num, '十') > 0 then
        v_int := 10 * coalesce(pg_catalog.array_position(c_han, nullif(pg_catalog.split_part(v_num, '十', 1), '')), 1)
                 + coalesce(pg_catalog.array_position(c_han, nullif(pg_catalog.split_part(v_num, '十', 2), '')), 0);
      else
        v_int := pg_catalog.array_position(c_han, v_num);
      end if;
      if v_int is null then
        v_arabic := v_num;
        v_chinese := v_num;
      else
        v_arabic := v_int::text;
        v_chinese := case
          when v_int < 10 then c_han[v_int]
          else case when v_int >= 20 then c_han[v_int / 10] else '' end || '十'
               || case when v_int % 10 > 0 then c_han[v_int % 10] else '' end
        end;
      end if;
      v_other := case
        when m[3] is not null then array['第' || v_arabic, '第' || v_chinese, '第' || v_arabic, '第' || v_chinese]
        when m[2] = '段' then array[v_arabic || '段', v_arabic || '段', v_chinese || '段', v_chinese || '段']
        else array[v_arabic || m[2], v_chinese || m[2], v_arabic || m[2], v_chinese || m[2]]
      end;
    end if;
    for i in 1..4 loop
      v_forms[i] := v_forms[i] || v_other[i];
    end loop;
  end loop;

  for i in 1..4 loop
    if not (v_forms[i] = any (v_out)) then
      v_out := v_out || v_forms[i];
    end if;
  end loop;
  return v_out;
end
$$;
comment on function public.road_number_forms(text) is
  '搜尋用：「數字＋段／路／街」「第＋數字」（1–99）的另一種寫法（三段↔3段、大墩11街↔大墩十一街、第1市場↔第一市場）；'
  '第一個是原本的字，最多 5 種；輸入要先 normalize_zh；與前端 src/lib/roadNumberForms.ts 同一套規則';

revoke all on function public.road_number_forms(text) from public;
-- search_venues 是 security invoker，匿名使用者要能執行它呼叫的函式
grant execute on function public.road_number_forms(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- search_venues：每一種寫法一起比；拆解比對的結尾改成對照表，多「市集」「花市」「玉市」「漁市」，
-- 「…市場」「…市集」也對到市集場地（rank 5）。縣市／區名開頭的拆法與 20261213000001 相同，下面是整份函式
-- ---------------------------------------------------------------------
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
declare
  -- 市集名稱裡常夾著、攤販不會打的字（花博市集＝臺北花博農民市集、建國玉市＝建國假日玉市）
  c_fair_ignored constant text := '假日|週末|周末|觀光|創意|文創|農夫|農民|小農|有機';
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
    -- 整個關鍵字（全國），或開頭是縣市／區名時剩下的字（只在那個縣市／區裡找；至少剩 2 個字）
    select null::text as county_code, null::text as district_code, p.n as rest, false as scoped
    from needles p
    union
    select pp.county_code, pp.district_code, pg_catalog.substr(p.n, pg_catalog.char_length(pp.pn) + 1), true
    from needles p
    cross join place_prefix pp
    where pg_catalog.char_length(p.n) >= pg_catalog.char_length(pp.pn) + 2
      and pg_catalog.left(p.n, pg_catalog.char_length(pp.pn)) = pp.pn
  ),
  endings (word, kinds, fair_too, ignored) as (
    -- 結尾的兩個字；kinds＝這一類的場地類型（名稱沒寫那兩個字也算）；fair_too＝市集場地（攤集區、攤販集中場…）名稱有前面的字
    -- 也算「可能是」；ignored＝前面的字裡不計的（官方名稱常夾著，攤販不會打）
    values
      ('夜市', array['night_market']::public.venue_kind[], false, '觀光'),
      ('市場', array['public_market', 'private_market']::public.venue_kind[], true, '公有|民有|零售'),
      ('市集', array[]::public.venue_kind[], true, c_fair_ignored),
      ('花市', array[]::public.venue_kind[], true, c_fair_ignored),
      ('玉市', array[]::public.venue_kind[], true, c_fair_ignored),
      ('漁市', array[]::public.venue_kind[], true, c_fair_ignored)
  ),
  terms as (
    -- word 是空的：名稱、別名、地址包含剩下的字（只在開頭是縣市／區名時；整個關鍵字的包含就是 rank 3）。
    --   剩下的只有「夜市」「市場」時不用：交給下面的「那裡所有的夜市／市場」（weak，rank 5）。
    select s.county_code, s.district_code, s.rest as stem, false as weak,
           null::text as word, null::public.venue_kind[] as kinds, false as fair_too, null::text as ignored
    from scopes s
    where s.scoped and s.rest not in ('夜市', '市場')
    union all
    -- 「…夜市」「…市場」「…市集」…：前面的字至少 2 個，只比名稱與別名、不比地址；
    --   前面沒字＝那個縣市／區所有的夜市、市場或市集（weak；這時不把攤集區全列出來）
    select s.county_code, s.district_code, x.stem, x.stem = '', e.word, e.kinds, e.fair_too and x.stem <> '', e.ignored
    from scopes s
    join endings e on e.word = pg_catalog.right(s.rest, 2)
    cross join lateral (
      select pg_catalog.regexp_replace(pg_catalog.left(s.rest, -2), e.ignored, '', 'g') as stem) as x
    where pg_catalog.char_length(x.stem) >= 2 or (s.scoped and x.stem = '')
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
      coalesce(c.sort_order, 999) as sort_key
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    cross join params p
    -- 拆解比對：符合的拆法裡最好的一級；都不符合＝null。
    --   4＝有那幾個字、也確定是那一類；5＝只是那個縣市／區的夜市、市場或市集（weak），或名稱沒寫市場／市集的攤集區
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
        select t.word is null or v.venue_kind = any (t.kinds) or pg_catalog.strpos(nm.names, t.word) > 0 as sure
      ) as k
      where (t.county_code is null or t.county_code = d.county_code)
        and (t.district_code is null or t.district_code = v.district_code)
        and (k.sure or (t.fair_too and v.venue_kind = 'fair_ground'))
        and case when t.word is null then pg_catalog.strpos(v.search_norm, t.stem) > 0
                 else pg_catalog.strpos(pg_catalog.regexp_replace(nm.names, t.ignored, '', 'g'), t.stem) > 0 end
    ) as dm on true
    where v.deleted_at is null
      and v.status = 'published'
      and (p_county_code is null or d.county_code = p_county_code)
      and (v.search_norm like any (p.holds) or dm.dr is not null)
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
  '「…夜市」「…市場」「…市集」「…花市」「…玉市」「…漁市」找那一類的名稱或別名，觀光／公有／民有／零售／假日／農民這類字不計）'
  '5=只是那個縣市／區的夜市、市場或市集，或名稱有那幾個字但沒寫市場／市集的市集場地（攤集區）；'
  '路名數字的兩種寫法（三段＝3段）都比（road_number_forms）；q ≤ 100 字；p_limit 1–50';

revoke all on function public.search_venues(text, text, int) from public;
grant execute on function public.search_venues(text, text, int) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- admin_list_venues：搜尋文字的每一種寫法一起比（其他部分與 20261206000001 相同，下面是整份函式）
-- ---------------------------------------------------------------------
create or replace function public.admin_list_venues(
  p_county_code text default '66000',
  p_status text default null,
  p_needs text default null,
  p_query text default null,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := pg_catalog.now() - interval '30 days';
  v_today date := public.taipei_today();
  v_q text := nullif(pg_catalog.btrim(p_query), '');
  v_q_norm text;
  v_q_forms text[];
  v_total bigint;
  v_items jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_county_code is null or not exists (select 1 from public.counties c where c.code = p_county_code) then
    raise exception '找不到縣市代碼：%', pg_catalog.left(coalesce(p_county_code, '（空白）'), 20) using errcode = 'PT404';
  end if;
  if p_status is not null and p_status not in ('draft', 'published') then
    raise exception '狀態篩選只能是草稿（draft）或已發佈（published）' using errcode = 'PT400';
  end if;
  if p_needs is not null and p_needs not in ('any', 'session', 'fee', 'recruitment', 'location') then
    raise exception '缺資料篩選只能是任一項（any）、營業時段（session）、攤位費（fee）、招商（recruitment）或位置要確認（location）'
      using errcode = 'PT400';
  end if;
  if v_q is not null and pg_catalog.char_length(v_q) > 50 then
    raise exception '搜尋文字最多 50 字' using errcode = 'PT400';
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 10000 then
    raise exception '分頁參數超出範圍（每頁 1–50 筆、最多略過 10000 筆）' using errcode = 'PT400';
  end if;
  v_q_norm := public.normalize_zh(v_q);
  v_q_forms := public.road_number_forms(v_q_norm);

  with base as (
    select v.id, v.short_id, v.name, v.status, v.legal_basis, v.needs_review, v.location_method, v.updated_at, v.version,
           d.name as district_name
    from public.venues v
    join public.districts d on d.code = v.district_code
    where d.county_code = p_county_code
      and v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
      and (p_status is null or v.status::text = p_status)
      and (v_q is null
           or (v_q_norm <> '' and exists (
                 select 1 from pg_catalog.unnest(v_q_forms) as f where pg_catalog.strpos(v.search_norm, f) > 0))
           or v.short_id = pg_catalog.lower(v_q))
  ),
  -- 三項事實先各自分組取最新確認時間（條件與 admin_dashboard_stats 相同），再接回場地
  s as (
    select x.venue_id, pg_catalog.max(x.verified_at) as m
    from public.venue_sessions x
    join base b on b.id = x.venue_id
    where x.deleted_at is null
      and (pg_catalog.upper_inf(x.valid_during) or pg_catalog.upper(x.valid_during) > v_today)
    group by x.venue_id
  ),
  f as (
    select x.venue_id, pg_catalog.max(x.verified_at) as m
    from public.stall_fee_plans x
    join base b on b.id = x.venue_id
    where x.deleted_at is null
      and (pg_catalog.upper_inf(x.valid_during) or pg_catalog.upper(x.valid_during) > v_today)
    group by x.venue_id
  ),
  r as (
    select x.venue_id, pg_catalog.max(x.verified_at) as m
    from public.recruitments x
    join base b on b.id = x.venue_id
    where x.deleted_at is null
    group by x.venue_id
  ),
  stated as (
    select b.*,
      case when s.venue_id is null then 'missing' when s.m >= v_since then 'ok' else 'stale' end as session_state,
      case when f.venue_id is null then 'missing' when f.m >= v_since then 'ok' else 'stale' end as fee_state,
      case when r.venue_id is null then 'missing' when r.m >= v_since then 'ok' else 'stale' end as recruitment_state
    from base b
    left join s on s.venue_id = b.id
    left join f on f.venue_id = b.id
    left join r on r.venue_id = b.id
  ),
  filtered as (
    select t.*
    from stated t
    where case p_needs
            when 'any' then t.session_state <> 'ok' or t.fee_state <> 'ok' or t.recruitment_state <> 'ok'
            when 'session' then t.session_state <> 'ok'
            when 'fee' then t.fee_state <> 'ok'
            when 'recruitment' then t.recruitment_state <> 'ok'
            -- 位置要確認：與管理首頁的 needs_review 同一群場地（範圍見 base：未刪除、非示意、非合併）
            when 'location' then t.needs_review
            else true
          end
  ),
  page as (
    select t.*
    from filtered t
    order by t.updated_at desc, t.id
    limit p_limit offset p_offset
  )
  select
    (select pg_catalog.count(*) from filtered),
    coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', x.id,
          'short_id', x.short_id,
          'name', x.name,
          'status', x.status,
          'district_name', x.district_name,
          'legal_basis', x.legal_basis,
          'needs_review', x.needs_review,
          'location_estimated', private.is_estimated_location(x.needs_review, x.location_method),
          'updated_at', x.updated_at,
          'version', x.version,
          'session', x.session_state,
          'fee', x.fee_state,
          'recruitment', x.recruitment_state
        )
        order by x.updated_at desc, x.id
      ),
      '[]'::jsonb
    )
  into v_total, v_items
  from page x;

  return pg_catalog.jsonb_build_object(
    'total', v_total,
    'limit', p_limit,
    'offset', p_offset,
    'items', v_items
  );
end
$$;
comment on function public.admin_list_venues(text, text, text, text, integer, integer) is
  '管理員的場地清單（含草稿）：搜尋（路名數字的兩種寫法都比）、狀態、缺資料與位置要確認篩選、分頁；每個場地標出時段／攤費／招商是 missing／stale／ok，'
  '並回傳版本號（一次發佈用）與位置是不是估計的（管理員＋aal2）';
