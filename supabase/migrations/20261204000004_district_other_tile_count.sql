-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000004：「其他」分類磚的不重複場地數（APP_SPEC §4.3 驗收「『其他』磚以不重複場地計數」）
--   - 為什麼：鄉鎮市區頁與縣市頁有四個分類磚（早市／黃昏市場／夜市／其他），「其他」合併假日市集、廟會、日間市場、
--     其他四種營業時段。App 原本把 v_district_venue_counts 這四種時段的件數相加：同一個場地同時有兩種
--     （例：假日市集＋廟會）就被算兩次，磚上寫 2，點下去的清單只有 1 筆（清單一個場地一列）——磚和清單對不起來。
--     早市／黃昏市場／夜市各只對應一種時段，v_district_venue_counts 的 count(distinct) 本來就對。
--     示意資料剛好沒有這種場地，所以畫面上看不出來；建真實資料時才會出現。
--   - 怎麼修：v_district_venue_totals 最後加一欄 other_venue_count：這一區有任一「其他類」時段的 published 場地數，
--     一個場地只算一次。時段條件與 v_district_venue_counts、v_venue_cards.session_types 完全相同
--     （未刪除、還沒結束：沒有結束日或 upper(valid_during) > taipei_today()；還沒開始的也算），
--     所以磚的數字＝點磚後的清單筆數（supabase/tests/67_district_tile_counts.sql 逐區、四個磚都比對）。
--   - 「其他類」＝不是早市、黃昏市場、夜市的時段，與 App 的 TILE_SESSION_TYPES.other（src/lib/mapMarkers.ts）相同。
--     測試 67 也檢查 session_type 的值沒有變：日後新增時段類型時測試會失敗，提醒兩邊一起決定歸類。
--   - 相容：create or replace view 只能在最後加欄位、既有欄位不變；舊版 App 只選 district_code、venue_count，照常運作。
--     新版 App 會選 other_venue_count：先部署資料庫、再推 App。
--   - 授權：20261130000012 對整個 view grant select（anon、authenticated），新欄位自動涵蓋；security_invoker 照舊。
--   - 只換掉一個 view；不改資料表、不改資料。
-- =====================================================================

create or replace view public.v_district_venue_totals
with (security_invoker = true)
as
select
  d.code as district_code,
  d.county_code,
  pg_catalog.count(v.id)::int as venue_count,
  pg_catalog.count(o.venue_id)::int as other_venue_count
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
group by d.code, d.county_code;

comment on view public.v_district_venue_totals is
  '各鄉鎮市區 published 場地總數（每區一列，0 也列出；security_invoker）＋「其他」分類磚的不重複場地數';
comment on column public.v_district_venue_totals.other_venue_count is
  '有任一「其他類」營業時段（不是早市、黃昏市場、夜市）的 published 場地數，一個場地只算一次；'
  '時段條件與 v_district_venue_counts 相同（App 鄉鎮市區頁、縣市頁的「其他」磚）';
