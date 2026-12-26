-- =====================================================================
-- 20261226000003 縣市計數視圖多一欄：各時段類型各有幾個場地（首頁一次查完）
--
-- 問題：首頁選「夜市」、或點地圖上的縣市標記時，要知道每個縣市的夜市有幾個。以前的做法是「有資料的每個縣市」
--   各查一次鄉鎮市區件數（兩個視圖），再由 App 加總。只有臺中有資料時是 2 個請求；全國開放（2026-12-10）以後
--   22 個縣市＝44 個。App 一次只送 2 個，摘要卡要列的場地排在最後面：每個請求 0.4 秒時，點了標記要等 9.6 秒
--   才列得出場地（2026-12-26 用正式資料的副本量到）。
-- 作法：首頁本來就讀 v_county_venue_counts（一次 22 列，存在手機上，離線也看得到）→ 在最後加 session_counts，
--   選時段不用再查，點標記只剩「列出這個縣市的場地」那一個請求。
--   - 件數從 v_district_venue_counts 加總（一個場地只屬於一個鄉鎮市區，相加不會重複算）：和鄉鎮市區頁的分類磚
--     是同一條線（已發佈、未刪除、時段還沒結束），兩邊改一個地方就好，不會各算各的。
--   - 只列 > 0 的類型；沒有場地的縣市是空物件 {}。類型用 session_type 的代碼，日後新增類型不用再改這個視圖。
--   - 每一種「有幾個」照舊不能相加成總數：同時有早市和黃昏市場的場地兩邊都算。總數看 venue_count、
--     知道是哪一種市場的看 session_venue_count。
-- create or replace view 只能在最後加欄位，授權（anon、authenticated 可讀整個視圖）會保留。
-- =====================================================================
create or replace view public.v_county_venue_counts
with (security_invoker = true)
as
select
  c.code as county_code,
  pg_catalog.count(v.id)::int as venue_count,
  (pg_catalog.count(v.id) filter (where s.has_session))::int as session_venue_count,
  (pg_catalog.count(v.id) filter (where x.has_fee_plan))::int as fee_venue_count,
  (pg_catalog.count(v.id) filter (where x.has_goods))::int as goods_venue_count,
  (pg_catalog.count(v.id) filter (where s.has_open_days))::int as open_days_venue_count,
  coalesce(k.session_counts, '{}'::jsonb) as session_counts
from public.counties c
left join public.districts d on d.county_code = c.code
left join public.venues v
  on v.district_code = d.code
 and v.deleted_at is null
 and v.status = 'published'
left join lateral (
  select
    pg_catalog.count(*) > 0 as has_session,
    pg_catalog.bool_or(t.recurrence ->> 'kind' <> 'unknown') as has_open_days
  from public.venue_sessions t
  where t.venue_id = v.id
    and t.deleted_at is null
    and (upper_inf(t.valid_during) or upper(t.valid_during) > public.taipei_today())
) s on v.id is not null
left join lateral (
  select
    exists (
      select 1 from public.stall_fee_plans fp
      where fp.venue_id = v.id
        and fp.deleted_at is null
        and (upper_inf(fp.valid_during) or upper(fp.valid_during) > public.taipei_today())
    ) as has_fee_plan,
    exists (
      select 1 from public.venue_goods vg
      where vg.venue_id = v.id
    ) as has_goods
) x on v.id is not null
-- 全部縣市一次算好再接上（不是每個縣市各算一次）
left join (
  select t.county_code, pg_catalog.jsonb_object_agg(t.session_type, t.n) as session_counts
  from (
    select dc.county_code, dc.session_type, pg_catalog.sum(dc.venue_count)::int as n
    from public.v_district_venue_counts dc
    group by dc.county_code, dc.session_type
  ) t
  group by t.county_code
) k on k.county_code = c.code
group by c.code, k.session_counts;

comment on column public.v_county_venue_counts.session_counts is
  '各時段類型的 published 場地數，例 {"night_market": 12, "morning_market": 30}；只列 > 0 的類型，沒有就是 {}。'
  '＝v_district_venue_counts 依縣市加總；一個場地有兩種時段兩邊都算，所以不能相加成總數';
