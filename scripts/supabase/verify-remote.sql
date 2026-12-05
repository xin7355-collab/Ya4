-- 部署後健康檢查（唯讀）：由 scripts/supabase/verify-remote.sh 以 `db query --read-only` 執行，只回傳一列。
-- 這裡只負責「數」，預期值與判斷寫在 verify-remote.sh（改種子資料時兩邊一起看）。
select
  (select count(*) from public.counties)                              as counties,
  (select count(*) from public.districts)                             as districts,
  (select count(*) from public.districts where county_code = '66000') as taichung,
  (select count(*) from private.admin_area_boundaries)                as boundaries,
  (select count(*) from public.freshness_policies)                    as freshness_policies,
  (select count(*) from public.goods_categories)                      as goods_categories,
  (select count(*) from public.submission_field_whitelist)            as field_whitelist,
  -- 示意資料（03_demo_taichung.sql）只能出現在本機／開發環境
  (select count(*) from public.venues where is_demo)                  as demo_venues,
  -- 正式場地數（只報數字、不判對錯）：創辦人從 App 看到「沒資料」時，分得出是還沒匯入、
  -- 匯入了還是草稿（App 不顯示），還是真的有公開卻看不到。不含示意資料、已刪除與合併掉的
  (select count(*) from public.venues
    where not is_demo and deleted_at is null and status = 'published')  as published_venues,
  (select count(*) from public.venues
    where not is_demo and deleted_at is null and status = 'draft')      as draft_venues,
  (select count(*) from public.venues
    where not is_demo and deleted_at is null
      and status in ('temporarily_closed', 'permanently_closed'))       as closed_venues,
  -- Supabase 會把 public 的表開放給 anon／authenticated；沒開 RLS 等於整張表公開
  (select count(*) from pg_catalog.pg_tables
    where schemaname = 'public' and not rowsecurity)                  as tables_without_rls,
  has_schema_privilege('anon', 'private', 'USAGE')                    as anon_private,
  has_schema_privilege('authenticated', 'private', 'USAGE')           as authenticated_private;
