-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000005：只搜場地的 search_venues（APP_SPEC §4.6 搜尋驗收）
--   - 為什麼：App 的「縣市」「鄉鎮市區」兩組在手機上用地圖資料搜尋（離線也能搜），只向伺服器要「場地」。
--     原本呼叫 search_places：它把縣市、鄉鎮市區、場地合在一起排序（rank 相同時縣市 > 鄉鎮 > 場地），
--     最多回 50 筆，App 再丟掉縣市與鄉鎮、只留場地。搜一個常見的字時，前 50 筆全是縣市與區名，場地一個都拿不到。
--     證據（本機示意資料庫，9 個 published 場地全部符合）：搜「市」回 9 個縣市＋41 個區、0 個場地；
--     搜「區」回 50 個區、0 個場地；搜「中」是 1 個縣市＋39 個區先佔掉 40 筆，9 個場地剛好塞進剩下的 10 筆。
--     正式資料的場地一多，常見字（中、東、山、區名的一部分）就會開始少場地，而且畫面看不出少了。
--   - 怎麼修：新增 search_venues，只查場地；條件與排序和 search_places 的場地部分完全相同：
--       normalize_zh(q)（台／臺互通、去空白標點）；published 且未刪除；search_norm 包含關鍵字；
--       rank 1＝名稱或別名完全符合、2＝名稱開頭符合、3＝其他包含（含地址）；
--       同 rank 依縣市 sort_order、名稱長度、名稱、id 排序（結果固定，不會每次順序不同）。
--     副標題同 search_places：「縣市名＋區名」（例：臺中市東區），同名的區也分得出是哪個縣市。
--     多回 is_demo：畫面要標「示意」（CLAUDE.md §8），search_places 沒有這一欄。
--   - 輸入上限同 search_places：q ≤ 100 字（正規化之前就擋，22023）、p_county_code 必須是 5 碼（22023）、
--     p_limit 夾在 1–50（預設 20，App 的場地組也是最多 20 筆）。
--   - 相容：search_places 不動，舊版 App 照常可用。新版 App 改呼叫 search_venues：先部署資料庫、再推 App。
--   - 權限：SECURITY INVOKER（以呼叫者身分讀 venues，RLS 與欄位權限照舊；用到的欄位 anon 本來就看得到）；
--     撤銷 public 的執行權，明確開放 anon、authenticated、service_role（與 search_places 相同）。
--   - 只新增一個函式；不改資料表、不改資料。測試：supabase/tests/21_search_venues.sql。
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
        else 3
      end as r,
      v.is_demo as demo,
      coalesce(c.sort_order, 999) as sort_key
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    cross join params p
    where v.deleted_at is null
      and v.status = 'published'
      and v.search_norm like '%' || p.e || '%'
      and (p_county_code is null or d.county_code = p_county_code)
  )
  select h.venue_id, h.venue_name, h.place, h.x, h.y, h.r, h.demo
  from hits h
  order by h.r, h.sort_key, pg_catalog.char_length(h.venue_name), h.venue_name, h.venue_id
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
end
$$;

comment on function public.search_venues(text, text, int) is
  '只搜場地（App 的縣市與鄉鎮市區在手機上搜尋）；條件與排序同 search_places 的場地部分；rank 1=名稱或別名完全符合 2=名稱開頭 3=包含；q ≤ 100 字；p_limit 1–50';

revoke all on function public.search_venues(text, text, int) from public;
grant execute on function public.search_venues(text, text, int) to anon, authenticated, service_role;
