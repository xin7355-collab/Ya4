-- =====================================================================
-- 攤販人生 P1 ‧ 20261212000001：CSV 匯出加「總表（比對用）」「縣市摘要」（APP_SPEC §4.10 第 9 項）
--   創辦人要自己隨時匯出全部場地，拿去和其他 AI、政府名冊比對漏了哪些（2026-12-12：「做一個匯出檔案按鈕，
--   不要我每次問你你才給我」）。以前是 Claude 從資料庫手動匯出兩個檔（#231），現在 App 管理模式按一下就有。
--   組 CSV、防公式注入、存檔分享照舊在 App（src/lib/adminExport.ts）；這裡只負責分頁讀出來。
--
--   - admin_export_overview(p_after, p_limit)：一個場地一列，營業時段、攤位清單、攤位費、招商都併在同一列
--     （比對時一眼看完，不用在三個檔之間對代碼）。回傳格式與 20261204000001 的三支相同 {"rows","next","total"}，
--     App 用同一個分頁迴圈。
--       sessions：只列現行與還沒開始的時段（已結束的是歷史紀錄，放進比對用的總表會被當成現在還有）；
--         順序和場地頁、時段匯出相同（開始時間 → 時段類型 → id；沒有時間的排最後）
--       stall_total：最新一份攤位清單（資料日期最新；同一天取攤數多的）的攤數；沒有清單是 null
--       fee_plans：現行與還沒開始的攤位費方案數（和公開場地頁列出的方案相同）
--       open_recruitments：實際狀態是招商中的招商筆數（public.recruitment_effective_status：過了截止就不算，
--         和場地頁、找攤位的判斷相同）
--       location_estimated：估計的位置還沒確認（private.is_estimated_location；這種場地確認前不能發佈）
--       source_publisher：資料來源的發布單位（#231 手動匯出的「資料來源」欄是「標題－發布單位」）
--     排序：縣市（counties.sort_order：臺北市、新北市、基隆市…和 App 縣市清單同順序）→ 行政區代碼 → 名稱 → 代碼。
--       名稱照字元碼比（collate "C"，跟資料庫語系設定無關）；名稱最長 100 字，排序鍵加上前後最多約 125 字，
--       在分頁位置 200 字的上限內（private.admin_export_check）。
--   - admin_export_county_summary(p_after, p_limit)：22 個縣市各一列（0 個場地的縣市也列：比對時才看得出哪裡沒資料）
--       每一欄都數同一群場地（不含已刪除、已合併、示意）；狀態欄把它分開：已發佈＋草稿＋暫停營業＋已歇業＝合計
--       kinds：每種場地類型幾個（所有類型都有，0 也寫）；night_market_any：場地類型是夜市、或有現行／還沒開始的
--       夜市時段（臺北許多夜市登記成攤販集中區，只數類型會漏）；with_sessions／with_fees：有現行或還沒開始的
--       營業時段／攤位費；with_stall_list：有攤位清單；recruiting：有招商中的招商；legal_unknown：合法性未查證；
--       districts_with_venues／district_count：有場地的鄉鎮市區數／全部鄉鎮市區數
--       排序與總表相同（縣市 sort_order）；一頁 22 列，格式一樣是 {"rows","next","total"}（App 共用分頁迴圈）
--   - 篩選、權限、參數檢查與另外三支相同：private.admin_export_check（is_admin()＋aal2 → PT403；
--     每頁 1–500 筆、p_after 1–200 字 → PT400）。只讀：不寫入、不建來源、不寫稽核；只新增函式，不改資料表。
--   - 效能：P1 全國約 830 個場地。總表每一頁都算全部場地的排序鍵再排序（同 20261204000001 的取捨）；
--     時段、攤數、方案數、招商數只算這一頁的場地（lateral 子查詢走 venue_id 索引），不會變成全部×全部。
--     縣市摘要先各自算「哪些場地有」再 join，同 admin_dashboard_stats 的寫法。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_export_overview：總表（比對用）
-- ---------------------------------------------------------------------
create or replace function public.admin_export_overview(p_after text default null, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
  v_today date := public.taipei_today();
begin
  perform private.admin_export_check(p_after, p_limit);

  with base as (
    select v.id, v.short_id, v.name, v.aliases, v.venue_kind, v.legal_basis, v.address, v.status, v.location,
           v.needs_review, v.location_method, v.verification_level, v.verified_at, v.source_id,
           d.name as district_name, c.name as county_name,
           ((pg_catalog.lpad(coalesce(c.sort_order, 99)::text, 2, '0') || ':' || v.district_code || ':'
             || v.name || ':' || v.short_id) collate "C") as sort_key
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
               'aliases', pg_catalog.to_jsonb(x.aliases),
               'venue_kind', x.venue_kind,
               'legal_basis', x.legal_basis,
               'county_name', x.county_name,
               'district_name', x.district_name,
               'address', x.address,
               'status', x.status,
               'location_estimated', private.is_estimated_location(x.needs_review, x.location_method),
               'lng', pg_catalog.round(extensions.st_x(x.location::extensions.geometry)::numeric, 6),
               'lat', pg_catalog.round(extensions.st_y(x.location::extensions.geometry)::numeric, 6),
               'sessions', ss.sessions,
               'stall_total', sl.total_stalls,
               'fee_plans', fp.n,
               'open_recruitments', rc.n,
               'verification_level', x.verification_level,
               'verified_on', pg_catalog.to_char(x.verified_at at time zone 'Asia/Taipei', 'YYYY-MM-DD'),
               'source_title', s.title,
               'source_publisher', s.publisher,
               'source_url', s.url
             ) order by x.sort_key)
      from shown x
      left join public.data_sources s on s.id = x.source_id
      -- 現行與還沒開始的時段（和公開場地頁同一個條件）
      cross join lateral (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                 'session_type', t.session_type,
                 'recurrence', t.recurrence,
                 'opens_at', pg_catalog.left(t.opens_at::text, 5),
                 'closes_at', pg_catalog.left(t.closes_at::text, 5),
                 'closes_next_day', t.closes_next_day,
                 'valid_from', case when pg_catalog.lower_inf(t.valid_during)
                                         or not pg_catalog.isfinite(pg_catalog.lower(t.valid_during)) then null
                                    else pg_catalog.to_char(pg_catalog.lower(t.valid_during), 'YYYY-MM-DD') end,
                 'valid_until', case when pg_catalog.upper_inf(t.valid_during)
                                          or not pg_catalog.isfinite(pg_catalog.upper(t.valid_during)) then null
                                     else pg_catalog.to_char(pg_catalog.upper(t.valid_during), 'YYYY-MM-DD') end
               ) order by coalesce(pg_catalog.left(t.opens_at::text, 5), '99:99') collate "C",
                          pg_catalog.array_position(pg_catalog.enum_range(null::public.session_type), t.session_type),
                          t.id::text collate "C"), '[]'::jsonb) as sessions
        from public.venue_sessions t
        where t.venue_id = x.id
          and t.deleted_at is null
          and (pg_catalog.upper_inf(t.valid_during) or pg_catalog.upper(t.valid_during) > v_today)
      ) ss
      -- 最新一份攤位清單
      left join lateral (
        select l.total_stalls
        from public.venue_stall_lists l
        where l.venue_id = x.id
        order by l.as_of desc, l.total_stalls desc, l.id
        limit 1
      ) sl on true
      cross join lateral (
        select pg_catalog.count(*) as n
        from public.stall_fee_plans p
        where p.venue_id = x.id
          and p.deleted_at is null
          and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > v_today)
      ) fp
      cross join lateral (
        select pg_catalog.count(*) as n
        from public.recruitments r
        where r.venue_id = x.id
          and r.deleted_at is null
          and public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at)
              in ('open'::public.recruitment_status, 'always_open'::public.recruitment_status)
      ) rc
    ), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;
comment on function public.admin_export_overview(text, integer) is
  'CSV 匯出：總表（比對用；一個場地一列，含現行營業時段、最新攤位清單攤數、現行攤位費方案數、招商中筆數；'
  '不含已刪除、已合併、示意）。{"rows","next","total"}；排序鍵分頁；需 is_admin()（PT403），參數錯誤 PT400';

-- ---------------------------------------------------------------------
-- admin_export_county_summary：縣市摘要（22 縣市各一列）
-- ---------------------------------------------------------------------
create or replace function public.admin_export_county_summary(p_after text default null, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
  v_today date := public.taipei_today();
begin
  perform private.admin_export_check(p_after, p_limit);

  with vs as (
    select v.id, v.status, v.venue_kind, v.legal_basis, v.district_code, d.county_code,
           private.is_estimated_location(v.needs_review, v.location_method) as estimated
    from public.venues v
    join public.districts d on d.code = v.district_code
    where v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
  ),
  -- 先各自算「哪些場地有」再 join（不用逐列子查詢）
  sess as (
    select s.venue_id, pg_catalog.bool_or(s.session_type = 'night_market') as night
    from public.venue_sessions s
    join vs on vs.id = s.venue_id
    where s.deleted_at is null
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
    group by s.venue_id
  ),
  fees as (
    select distinct p.venue_id
    from public.stall_fee_plans p
    join vs on vs.id = p.venue_id
    where p.deleted_at is null
      and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > v_today)
  ),
  lists as (
    select distinct l.venue_id
    from public.venue_stall_lists l
    join vs on vs.id = l.venue_id
  ),
  recruit as (
    select distinct r.venue_id
    from public.recruitments r
    join vs on vs.id = r.venue_id
    where r.deleted_at is null
      and public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at)
          in ('open'::public.recruitment_status, 'always_open'::public.recruitment_status)
  ),
  per_venue as (
    select vs.*,
           (sess.venue_id is not null) as with_sessions,
           (vs.venue_kind = 'night_market' or coalesce(sess.night, false)) as night_any,
           (fees.venue_id is not null) as with_fees,
           (lists.venue_id is not null) as with_list,
           (recruit.venue_id is not null) as recruiting
    from vs
    left join sess on sess.venue_id = vs.id
    left join fees on fees.venue_id = vs.id
    left join lists on lists.venue_id = vs.id
    left join recruit on recruit.venue_id = vs.id
  ),
  -- 每個縣市 × 每種場地類型（0 也有一格，App 才不用猜「沒寫＝0 還是漏了」）
  kinds as (
    select c.code as county_code,
           pg_catalog.jsonb_object_agg(k.kind::text, coalesce(n.n, 0)) as kinds
    from public.counties c
    cross join pg_catalog.unnest(pg_catalog.enum_range(null::public.venue_kind)) as k(kind)
    left join (
      select vs.county_code, vs.venue_kind, pg_catalog.count(*) as n
      from vs
      group by vs.county_code, vs.venue_kind
    ) n on n.county_code = c.code and n.venue_kind = k.kind
    group by c.code
  ),
  dcount as (
    select d.county_code, pg_catalog.count(*) as n
    from public.districts d
    group by d.county_code
  ),
  base as (
    select c.code, c.name,
           ((pg_catalog.lpad(coalesce(c.sort_order, 99)::text, 2, '0') || ':' || c.code) collate "C") as sort_key,
           pg_catalog.count(p.id) as total,
           pg_catalog.count(*) filter (where p.status = 'published') as published,
           pg_catalog.count(*) filter (where p.status = 'draft') as draft,
           pg_catalog.count(*) filter (where p.status = 'temporarily_closed') as temporarily_closed,
           pg_catalog.count(*) filter (where p.status = 'permanently_closed') as permanently_closed,
           pg_catalog.count(*) filter (where p.estimated) as location_estimated,
           pg_catalog.count(*) filter (where p.night_any) as night_market_any,
           pg_catalog.count(*) filter (where p.with_sessions) as with_sessions,
           pg_catalog.count(*) filter (where p.with_list) as with_stall_list,
           pg_catalog.count(*) filter (where p.with_fees) as with_fees,
           pg_catalog.count(*) filter (where p.recruiting) as recruiting,
           pg_catalog.count(*) filter (where p.legal_basis = 'unknown') as legal_unknown,
           pg_catalog.count(distinct p.district_code) as districts_with_venues
    from public.counties c
    left join per_venue p on p.county_code = c.code
    group by c.code, c.name, c.sort_order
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
               'county_code', x.code,
               'county_name', x.name,
               'total', x.total,
               'published', x.published,
               'draft', x.draft,
               'temporarily_closed', x.temporarily_closed,
               'permanently_closed', x.permanently_closed,
               'location_estimated', x.location_estimated,
               'kinds', k.kinds,
               'night_market_any', x.night_market_any,
               'with_sessions', x.with_sessions,
               'with_stall_list', x.with_stall_list,
               'with_fees', x.with_fees,
               'recruiting', x.recruiting,
               'legal_unknown', x.legal_unknown,
               'districts_with_venues', x.districts_with_venues,
               'district_count', coalesce(dc.n, 0)
             ) order by x.sort_key)
      from shown x
      join kinds k on k.county_code = x.code
      left join dcount dc on dc.county_code = x.code
    ), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;
comment on function public.admin_export_county_summary(text, integer) is
  'CSV 匯出：縣市摘要（22 縣市各一列，0 個場地也列；狀態、類型、營業時段／攤位清單／攤位費／招商完整度、'
  '有場地的鄉鎮數）。{"rows","next","total"}；需 is_admin()（PT403），參數錯誤 PT400';

-- ---------------------------------------------------------------------
-- 權限：anon、PUBLIC 不能執行；登入者可以呼叫（函式內檢查管理員＋兩步驟驗證）
-- ---------------------------------------------------------------------
revoke all on function public.admin_export_overview(text, integer) from public, anon;
grant execute on function public.admin_export_overview(text, integer) to authenticated, service_role;
revoke all on function public.admin_export_county_summary(text, integer) from public, anon;
grant execute on function public.admin_export_county_summary(text, integer) to authenticated, service_role;
