-- =====================================================================
-- 攤販人生 P1 ‧ 20261225000007：計數視圖多「有資料的場地數」（APP_SPEC §4.1–§4.3、§4.5）
--   - 為什麼：時段分類磚、首頁的時段篩選、找攤位的星期／時段／攤位費上限，都只算得到有那種資料的場地，沒有的
--     默默不見。正式資料 1,153 個公開場地裡 651 個沒有營業時間、1,071 個沒有攤位費：彰化縣 36 個場地只有 3 個
--     有營業時間，縣市頁寫「夜市 0 個場地」，看起來像真的沒有夜市；臺中市 119 個場地都沒有攤位費，設了攤位費上限
--     一定 0 筆，看起來像沒有便宜的攤位。App 只拿得到總數和各時段的件數：一個場地可以有好幾種時段，
--     總數減各時段算不出「沒有營業時間的有幾個」，要由資料庫算。
--   - 怎麼修：
--     · v_district_venue_totals 最後加 session_venue_count：有任一營業時段的場地數
--     · v_county_venue_counts 最後加 session_venue_count、fee_venue_count、goods_venue_count：
--       有任一營業時段／攤位費方案／可擺類別的場地數
--     一個場地各算一次。條件和清單、篩選用的完全相同，「總數 − 有資料的」才會等於篩選時少掉的場地：
--     時段＝v_venue_cards.session_types 不是空的（未刪除，沒有結束日或 upper(valid_during) > taipei_today()；還沒開始的也算）、
--     攤位費＝v_venue_cards.has_fee_plan（同一條線）、可擺類別＝find_venues 的 p_goods 查的 venue_goods。
--   - 相容：create or replace view 只能在最後加欄位、既有欄位不變；舊版 App 只選原本的欄位，照常運作。
--     新版 App 會選新欄位：先部署資料庫、再推 App。
--   - 授權：20261130000012 對整個 view grant select（anon、authenticated），新欄位自動涵蓋；security_invoker 照舊。
--   - 只換掉兩個 view；不改資料表、不改資料。
-- =====================================================================

create or replace view public.v_county_venue_counts
with (security_invoker = true)
as
select
  c.code as county_code,
  pg_catalog.count(v.id)::int as venue_count,
  (pg_catalog.count(v.id) filter (where x.has_session))::int as session_venue_count,
  (pg_catalog.count(v.id) filter (where x.has_fee_plan))::int as fee_venue_count,
  (pg_catalog.count(v.id) filter (where x.has_goods))::int as goods_venue_count
from public.counties c
left join public.districts d on d.county_code = c.code
left join public.venues v
  on v.district_code = d.code
 and v.deleted_at is null
 and v.status = 'published'
left join lateral (
  select
    exists (
      select 1 from public.venue_sessions s
      where s.venue_id = v.id
        and s.deleted_at is null
        and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
    ) as has_session,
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
group by c.code;

comment on view public.v_county_venue_counts is
  '各縣市 published 場地總數（每個縣市一列，0 也列出；security_invoker）＋其中有營業時段／攤位費方案／可擺類別資料的場地數';
comment on column public.v_county_venue_counts.session_venue_count is
  '有任一營業時段（目前有效或還沒開始）的 published 場地數，一個場地只算一次；venue_count 減掉它＝用星期、時段篩選時一定不會出現的';
comment on column public.v_county_venue_counts.fee_venue_count is
  '有任一攤位費方案（目前有效或未來生效，同 v_venue_cards.has_fee_plan）的 published 場地數；和算不算得出每營業日金額無關';
comment on column public.v_county_venue_counts.goods_venue_count is
  '登記了可擺類別（venue_goods）的 published 場地數；全部縣市都是 0 時 App 不顯示「可擺類別」篩選';

create or replace view public.v_district_venue_totals
with (security_invoker = true)
as
select
  d.code as district_code,
  d.county_code,
  pg_catalog.count(v.id)::int as venue_count,
  pg_catalog.count(o.venue_id)::int as other_venue_count,
  (pg_catalog.count(v.id) filter (where x.has_session))::int as session_venue_count
from public.districts d
left join public.venues v
  on v.district_code = d.code
 and v.deleted_at is null
 and v.status = 'published'
-- 每個場地最多一列（limit 1）：有好幾個「其他類」時段也只算一次
left join lateral (
  select s.venue_id
  from public.venue_sessions s
  where s.venue_id = v.id
    and s.deleted_at is null
    and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
    and s.session_type not in ('morning_market', 'evening_market', 'night_market')
  limit 1
) o on true
left join lateral (
  select exists (
    select 1 from public.venue_sessions s
    where s.venue_id = v.id
      and s.deleted_at is null
      and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
  ) as has_session
) x on v.id is not null
group by d.code, d.county_code;

comment on view public.v_district_venue_totals is
  '各鄉鎮市區 published 場地總數（每區一列，0 也列出；security_invoker）＋「其他」分類磚的不重複場地數＋有營業時段資料的場地數';
comment on column public.v_district_venue_totals.session_venue_count is
  '有任一營業時段（目前有效或還沒開始）的 published 場地數，一個場地只算一次；'
  'venue_count 減掉它＝四個分類磚都沒算到的場地（App 寫「另有 N 個場地還沒有營業時間資料」）';
