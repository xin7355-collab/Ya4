-- =====================================================================
-- 攤販人生 P1 ‧ 003：行政區（縣市 22、鄉鎮市區 368）
--   資料由 supabase/seed/01_admin_areas.sql 載入（scripts/map/build-map-assets.mjs 產生），
--   欄位名稱必須與該 seed 完全一致。
--   圖資：內政部國土測繪中心（政府資料開放授權條款第1版），簡化邊界僅供示意與自動判定。
--
--   - public.counties / public.districts 只放輕量欄位（名稱、代碼、代表點），可公開讀取。
--   - 邊界（MultiPolygon）放 private.admin_area_boundaries，不經 API 暴露：
--     避免 select * 造成大量 egress；App 端使用 assets/maps 的同源 SVG。
--   - 代表點 centroid 由 seed 01 以 ST_PointOnSurface(邊界) 設定（保證落在自己的區界內）。
-- =====================================================================

create table public.counties (
  code text primary key check (code ~ '^\d{5}$'),
  name text not null,
  short_name text not null,
  name_en text,
  region text check (region in ('north', 'central', 'south', 'east', 'islands')),
  sort_order int,
  district_count int,
  centroid extensions.geography(Point, 4326),
  aliases text[] not null default '{}'
);
alter table public.counties enable row level security;
comment on table public.counties is '縣市（22）。官方名稱用「臺」；short_name 為地圖標籤用短名；邊界在 private.admin_area_boundaries';
comment on column public.counties.centroid is '代表點（ST_PointOnSurface，保證在縣市界內），供搜尋結果定位';

create table public.districts (
  code text primary key check (code ~ '^\d{8}$'),
  county_code text not null references public.counties (code),
  name text not null,
  name_en text,
  centroid extensions.geography(Point, 4326),
  is_outlying boolean not null default false,
  aliases text[] not null default '{}',
  constraint districts_code_prefix_chk check (substr(code, 1, 5) = county_code)
);
alter table public.districts enable row level security;
comment on table public.districts is '鄉鎮市區（368）。is_outlying 只是 UI「離島」分組，不是行政層級；邊界在 private.admin_area_boundaries';
comment on column public.districts.centroid is '代表點（ST_PointOnSurface，保證在區界內），供搜尋結果定位';

create index districts_county_idx on public.districts (county_code);

create policy counties_select_public on public.counties
  for select to anon, authenticated
  using (true);

create policy districts_select_public on public.districts
  for select to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------
-- private.admin_area_boundaries：縣市與鄉鎮市區的簡化邊界（不對外）
--   level = 'county'（5 碼）或 'district'（8 碼）。
--   使用者：private.tg_venues_assign_district（自動判定行政區）、private.point_in_taiwan（臺灣範圍檢查）。
-- ---------------------------------------------------------------------
create table private.admin_area_boundaries (
  code text primary key,
  level text not null check (level in ('county', 'district')),
  boundary extensions.geometry(MultiPolygon, 4326) not null,
  constraint admin_area_boundaries_code_chk check (
    (level = 'county' and code ~ '^\d{5}$') or (level = 'district' and code ~ '^\d{8}$')
  )
);
alter table private.admin_area_boundaries enable row level security;
comment on table private.admin_area_boundaries is
  '行政區簡化邊界（內政部國土測繪中心，政府資料開放授權條款第1版）；只供伺服器端自動判定，不經 API 暴露';

create index admin_area_boundaries_gix on private.admin_area_boundaries using gist (boundary);
create index admin_area_boundaries_level_idx on private.admin_area_boundaries (level);

-- ---------------------------------------------------------------------
-- private.point_in_taiwan(lng, lat, buffer_m)：座標是否在任一縣市邊界 buffer_m 公尺內
--   先以經緯度粗框（118.0–122.5、21.5–26.5）快速排除，再用 private 邊界精確判斷。
--   SECURITY DEFINER：由投稿驗證、admin RPC 呼叫（呼叫端無 private 權限也能用）。
-- ---------------------------------------------------------------------
create or replace function private.point_in_taiwan(
  p_lng double precision,
  p_lat double precision,
  p_buffer_m double precision default 1000
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with pt as (
    select extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326) as g
  )
  select coalesce(
    p_lng between 118.0 and 122.5
    and p_lat between 21.5 and 26.5
    and exists (
      select 1
      from private.admin_area_boundaries b, pt
      where b.level = 'county'
        -- 粗框：1 度緯度約 111 km；除以 80 km 留足餘裕
        and b.boundary operator(extensions.&&)
            extensions.st_expand(pt.g, greatest(coalesce(p_buffer_m, 0), 0) / 80000.0 + 0.0001)
        and extensions.st_dwithin(b.boundary::extensions.geography, pt.g::extensions.geography,
                                  greatest(coalesce(p_buffer_m, 0), 0))
    ),
    false)
$$;
revoke execute on function private.point_in_taiwan(double precision, double precision, double precision) from public;
comment on function private.point_in_taiwan(double precision, double precision, double precision) is
  '座標是否在臺灣任一縣市邊界的 buffer 公尺內（預設 1 公里）；null 座標回傳 false';
