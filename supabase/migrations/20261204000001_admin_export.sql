-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000001：App 內管理模式「CSV 匯出」（ROADMAP 第一階段、SPEC_V1_RECONCILIATION §4.2）
--   管理員把場地、營業時段、攤位費匯出成 CSV：這裡只負責「分頁讀出來」，組 CSV、防公式注入、存檔分享在 App
--   （src/lib/adminExport.ts）。
--
--   - admin_export_venues(p_after, p_limit)、admin_export_sessions(p_after, p_limit)、admin_export_fee_plans(p_after, p_limit)
--     都回傳 {"rows": [...], "next": 文字或 null, "total": 整數}：
--       rows＝這一頁；next＝下一頁從哪裡接（null＝已經是最後一頁）；total＝全部幾筆（App 顯示進度用）。
--       攤位費一列是一個方案，費用項目放在 components 陣列（App 展開成一個項目一列）。
--   - 為什麼用排序鍵分頁（keyset）、不用 offset：匯出到一半有人新增或刪除資料時，offset 會跳過或重複某幾筆；
--     排序鍵（行政區代碼:場地代碼:…:id）每筆都不一樣，照字元碼比較（collate "C"，跟資料庫語系設定無關），
--     下一頁從上一頁最後一筆之後接著讀，不會重複也不會漏掉（匯出途中才新增、排在已讀範圍前面的那筆除外）。
--     排序：同一區的場地排在一起（內政部代碼順序）；時段依場地、開始時間、時段類型；攤位費依場地、適用起日（舊的在前）。
--     排序鍵是算出來的（沒有索引）：每一頁都掃過全部資料再排序。P1 只有臺中（幾百到幾千筆）一頁不到 0.1 秒；
--     到幾萬筆再改成依縣市匯出或加索引。
--   - 只回 App 看得到、改得到的欄位：給創辦人備份、用 Excel 核對。不回內部欄位（created_by、deleted_reason、
--     data_sources.note、審核者）、不回 id（App 用場地代碼對應）。來源只回名稱與網址（App 場地頁本來就顯示）。
--     座標四捨五入到小數 6 位（場地是公開位置，ADR-0014）；確認時間換成台灣日期（verified_on，'YYYY-MM-DD'）。
--     適用期間拆成 valid_from（含）與 valid_until（不含，同 daterange 的上界；App 顯示成「迄日」＝前一天）。
--   - 不匯出：已刪除的場地（含它底下的時段與攤位費）、已合併的場地、示意資料（is_demo；正式資料庫本來就不該有，
--     測試資料庫有，順便證明排除了）、已刪除的時段與攤位費方案。
--     要匯出：草稿、暫停營業、已歇業（都是管理中的資料，App 匯出檔有「狀態」欄）、已結束的時段與方案（歷史紀錄）。
--   - 權限：public.is_admin()（admin 角色＋aal2，PT403）。參數錯誤 PT400：每頁 1–500 筆；p_after 是上一頁回傳的
--     next，1–200 字（空字串、太長都不收）。
--   - 只讀：不寫入、不建來源、不寫稽核；只新增函式，不改資料表。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 共用檢查：權限與分頁參數（三支匯出函式呼叫；只給 SECURITY DEFINER 函式內部使用，用戶端不能直接呼叫）
-- ---------------------------------------------------------------------
create or replace function private.admin_export_check(p_after text, p_limit integer)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception '每頁要 1–500 筆' using errcode = 'PT400';
  end if;
  if p_after is not null and pg_catalog.char_length(p_after) not between 1 and 200 then
    raise exception '分頁位置的格式不對，請重新匯出' using errcode = 'PT400';
  end if;
end
$$;
comment on function private.admin_export_check(text, integer) is
  'CSV 匯出共用檢查：is_admin()（PT403）、每頁 1–500 筆、p_after 1–200 字（PT400）';
revoke all on function private.admin_export_check(text, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- admin_export_venues：場地（App 匯出檔的前 10 欄與 CSV 匯入範本相同，後面再加代碼、行政區、狀態等參考欄）
-- ---------------------------------------------------------------------
create or replace function public.admin_export_venues(p_after text default null, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform private.admin_export_check(p_after, p_limit);

  with base as (
    select v.short_id, v.name, v.venue_kind, v.legal_basis, v.address, v.manager_org, v.location, v.aliases,
           v.website_url, v.social_url, v.status, v.verification_level, v.verified_at, v.source_id,
           d.name as district_name, c.name as county_name,
           ((v.district_code || ':' || v.short_id) collate "C") as sort_key
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    where v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
  ),
  -- 多讀一筆：讀得到第 p_limit + 1 筆才有下一頁
  page as (
    select b.* from base b
    where p_after is null or b.sort_key > (p_after collate "C")
    order by b.sort_key
    limit p_limit + 1
  ),
  shown as (
    select p.* from page p order by p.sort_key limit p_limit
  )
  select pg_catalog.jsonb_build_object(
    'total', (select pg_catalog.count(*) from base),
    'next', case when (select pg_catalog.count(*) from page) > p_limit
                 then (select pg_catalog.max(x.sort_key) from shown x) end,
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'short_id', x.short_id,
               'name', x.name,
               'venue_kind', x.venue_kind,
               'legal_basis', x.legal_basis,
               'address', x.address,
               'manager_org', x.manager_org,
               'lng', pg_catalog.round(extensions.st_x(x.location::extensions.geometry)::numeric, 6),
               'lat', pg_catalog.round(extensions.st_y(x.location::extensions.geometry)::numeric, 6),
               'aliases', pg_catalog.to_jsonb(x.aliases),
               'website_url', x.website_url,
               'social_url', x.social_url,
               'county_name', x.county_name,
               'district_name', x.district_name,
               'status', x.status,
               'verification_level', x.verification_level,
               'verified_on', pg_catalog.to_char(x.verified_at at time zone 'Asia/Taipei', 'YYYY-MM-DD'),
               'source_title', s.title,
               'source_url', s.url
             ) order by x.sort_key)
      from shown x
      left join public.data_sources s on s.id = x.source_id
    ), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;
comment on function public.admin_export_venues(text, integer) is
  'CSV 匯出：場地（不含已刪除、已合併、示意）。{"rows","next","total"}；排序鍵分頁；需 is_admin()（PT403），參數錯誤 PT400';

-- ---------------------------------------------------------------------
-- admin_export_sessions：營業時段（一列一個時段）
-- ---------------------------------------------------------------------
create or replace function public.admin_export_sessions(p_after text default null, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform private.admin_export_check(p_after, p_limit);

  with base as (
    select s.session_type, s.recurrence, s.opens_at, s.closes_at, s.valid_during, s.note,
           s.verification_level, s.verified_at, s.source_id,
           v.short_id, v.name as venue_name, d.name as district_name,
           -- 同一個場地裡：開始時間（與場地頁的順序相同；沒填的排最後）→ 時段類型（早市、黃昏市場、夜市…的定義順序）→ id
           ((v.district_code || ':' || v.short_id || ':'
             || coalesce(pg_catalog.left(s.opens_at::text, 5), '99:99') || ':'
             || pg_catalog.lpad(pg_catalog.array_position(pg_catalog.enum_range(null::public.session_type),
                                                          s.session_type)::text, 2, '0')
             || ':' || s.id::text) collate "C") as sort_key
    from public.venue_sessions s
    join public.venues v on v.id = s.venue_id
    join public.districts d on d.code = v.district_code
    where s.deleted_at is null
      and v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
  ),
  page as (
    select b.* from base b
    where p_after is null or b.sort_key > (p_after collate "C")
    order by b.sort_key
    limit p_limit + 1
  ),
  shown as (
    select p.* from page p order by p.sort_key limit p_limit
  )
  select pg_catalog.jsonb_build_object(
    'total', (select pg_catalog.count(*) from base),
    'next', case when (select pg_catalog.count(*) from page) > p_limit
                 then (select pg_catalog.max(x.sort_key) from shown x) end,
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'venue_short_id', x.short_id,
               'venue_name', x.venue_name,
               'district_name', x.district_name,
               'session_type', x.session_type,
               'recurrence', x.recurrence,
               'opens_at', pg_catalog.left(x.opens_at::text, 5),
               'closes_at', pg_catalog.left(x.closes_at::text, 5),
               'valid_from', case when pg_catalog.lower_inf(x.valid_during)
                                       or not pg_catalog.isfinite(pg_catalog.lower(x.valid_during)) then null
                                  else pg_catalog.to_char(pg_catalog.lower(x.valid_during), 'YYYY-MM-DD') end,
               'valid_until', case when pg_catalog.upper_inf(x.valid_during)
                                        or not pg_catalog.isfinite(pg_catalog.upper(x.valid_during)) then null
                                   else pg_catalog.to_char(pg_catalog.upper(x.valid_during), 'YYYY-MM-DD') end,
               'note', x.note,
               'verification_level', x.verification_level,
               'verified_on', pg_catalog.to_char(x.verified_at at time zone 'Asia/Taipei', 'YYYY-MM-DD'),
               'source_title', s.title,
               'source_url', s.url
             ) order by x.sort_key)
      from shown x
      left join public.data_sources s on s.id = x.source_id
    ), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;
comment on function public.admin_export_sessions(text, integer) is
  'CSV 匯出：營業時段（不含已刪除，及已刪除、已合併、示意場地的時段）。{"rows","next","total"}；需 is_admin()（PT403），參數錯誤 PT400';

-- ---------------------------------------------------------------------
-- admin_export_fee_plans：攤位費方案（一列一個方案，費用項目在 components；App 展開成一個項目一列）
-- ---------------------------------------------------------------------
create or replace function public.admin_export_fee_plans(p_after text default null, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform private.admin_export_check(p_after, p_limit);

  with base as (
    select p.id, p.plan_label, p.goods_scope, p.stall_width_m, p.stall_depth_m, p.size_note,
           p.power_available, p.water_available, p.restrictions, p.note, p.valid_during,
           p.verification_level, p.verified_at, p.source_id,
           v.short_id, v.name as venue_name, d.name as district_name,
           -- 同一個場地裡：適用起日（舊的在前，改價後的新方案排在舊方案後面；沒有起日的排最前）→ id。
           -- 起日是 -infinity 時 to_char 不是 8 碼數字：一樣當成沒有起日，排序鍵才不會變成 null（null 比不出大小，
           -- 那一筆和後面的資料會被跳過）
           ((v.district_code || ':' || v.short_id || ':'
             || case when pg_catalog.lower_inf(p.valid_during)
                          or not pg_catalog.isfinite(pg_catalog.lower(p.valid_during)) then '00000000'
                     else pg_catalog.to_char(pg_catalog.lower(p.valid_during), 'YYYYMMDD') end
             || ':' || p.id::text) collate "C") as sort_key
    from public.stall_fee_plans p
    join public.venues v on v.id = p.venue_id
    join public.districts d on d.code = v.district_code
    where p.deleted_at is null
      and v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
  ),
  page as (
    select b.* from base b
    where p_after is null or b.sort_key > (p_after collate "C")
    order by b.sort_key
    limit p_limit + 1
  ),
  shown as (
    select p.* from page p order by p.sort_key limit p_limit
  )
  select pg_catalog.jsonb_build_object(
    'total', (select pg_catalog.count(*) from base),
    'next', case when (select pg_catalog.count(*) from page) > p_limit
                 then (select pg_catalog.max(x.sort_key) from shown x) end,
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'venue_short_id', x.short_id,
               'venue_name', x.venue_name,
               'district_name', x.district_name,
               'plan_label', x.plan_label,
               'goods_scope', x.goods_scope,
               'stall_width_m', x.stall_width_m,
               'stall_depth_m', x.stall_depth_m,
               'size_note', x.size_note,
               'power_available', x.power_available,
               'water_available', x.water_available,
               'restrictions', x.restrictions,
               'note', x.note,
               'valid_from', case when pg_catalog.lower_inf(x.valid_during)
                                       or not pg_catalog.isfinite(pg_catalog.lower(x.valid_during)) then null
                                  else pg_catalog.to_char(pg_catalog.lower(x.valid_during), 'YYYY-MM-DD') end,
               'valid_until', case when pg_catalog.upper_inf(x.valid_during)
                                        or not pg_catalog.isfinite(pg_catalog.upper(x.valid_during)) then null
                                   else pg_catalog.to_char(pg_catalog.upper(x.valid_during), 'YYYY-MM-DD') end,
               'verification_level', x.verification_level,
               'verified_on', pg_catalog.to_char(x.verified_at at time zone 'Asia/Taipei', 'YYYY-MM-DD'),
               'source_title', s.title,
               'source_url', s.url,
               -- 費用項目照定義順序（租金、管理費、清潔費…押金、抽成），同一種再依 id（固定順序）
               'components', coalesce((
                 select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                          'component', c.component,
                          'amount_min', c.amount_min,
                          'amount_max', c.amount_max,
                          'pct_min', c.pct_min,
                          'pct_max', c.pct_max,
                          'unit', c.unit,
                          'refundable', c.refundable,
                          'note', c.note
                        ) order by c.component, c.id)
                 from public.stall_fee_components c
                 where c.plan_id = x.id
               ), '[]'::jsonb)
             ) order by x.sort_key)
      from shown x
      left join public.data_sources s on s.id = x.source_id
    ), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;
comment on function public.admin_export_fee_plans(text, integer) is
  'CSV 匯出：攤位費方案＋費用項目（不含已刪除，及已刪除、已合併、示意場地的方案）。{"rows","next","total"}；需 is_admin()（PT403），參數錯誤 PT400';

revoke all on function public.admin_export_venues(text, integer) from public, anon;
grant execute on function public.admin_export_venues(text, integer) to authenticated, service_role;
revoke all on function public.admin_export_sessions(text, integer) from public, anon;
grant execute on function public.admin_export_sessions(text, integer) to authenticated, service_role;
revoke all on function public.admin_export_fee_plans(text, integer) from public, anon;
grant execute on function public.admin_export_fee_plans(text, integer) to authenticated, service_role;
