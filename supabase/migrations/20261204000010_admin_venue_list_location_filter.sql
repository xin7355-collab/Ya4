-- =====================================================================
-- 場地清單的「位置要確認」篩選（App「場地清單」；ADR-0014 補充二十）
--
-- 問題：管理首頁寫「N 個場地的位置在行政區界外，系統先歸到最近的區」，但場地清單只能依狀態與缺資料篩選，
--   要一頁一頁找列上的「位置要確認」標示；試點目標 150 個場地、一頁 30 筆，找不完也數不清。
--
-- admin_list_venues（同一個簽章，其餘行為與 20261203000002 相同）：
--   p_needs 多收 'location'＝只列 needs_review（位置要確認）的場地。和其他篩選一樣在分頁之前做
--   （total 是篩選後的數量；在 App 端篩只會篩到目前這一頁），可以和狀態、搜尋一起用。
--   needs_review 變成 true 的地方：區界外 500 公尺內歸到最近的區（venues 的 trigger），或 Claude 用
--   admin_upsert_venue 整理資料時標上；「位置沒錯」或把位置改到區界內就清掉（20261203000013）。
--
-- admin_dashboard_stats（與 20261203000008 相同，只改 needs_review 一項）：
--   不數已合併的場地。已合併的場地不能管理、清單也不列；首頁說 N 個、按過去清單卻少幾個，會以為漏了。
--   目前 App 沒有合併的功能，已合併的場地只會是直接寫資料庫做的，所以正式資料的數字不會變。
--
-- 不改資料表；兩支都是 create or replace，原本的權限（只給 authenticated、service_role 執行，
-- 函式第一行再檢查 is_admin）不變，由 SQL 測試 76 確認。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_list_venues：管理員的場地清單
--   p_needs：any＝時段、攤費、招商任一項不是 ok；session／fee／recruitment＝那一項不是 ok；
--     location＝位置要確認（needs_review）；null＝不篩。其餘說明見 20261203000002。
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

  with base as (
    select v.id, v.short_id, v.name, v.status, v.legal_basis, v.needs_review, v.updated_at,
           d.name as district_name
    from public.venues v
    join public.districts d on d.code = v.district_code
    where d.county_code = p_county_code
      and v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
      and (p_status is null or v.status::text = p_status)
      and (v_q is null
           or (v_q_norm <> '' and pg_catalog.strpos(v.search_norm, v_q_norm) > 0)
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
          'updated_at', x.updated_at,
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
  '管理員的場地清單（含草稿）：搜尋、狀態、缺資料與位置要確認篩選、分頁；每個場地標出時段／攤費／招商是 missing／stale／ok（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_dashboard_stats：與 20261203000008 相同，只有 needs_review 不數已合併的場地（見本檔開頭）
-- ---------------------------------------------------------------------
create or replace function public.admin_dashboard_stats(p_county_code text default '66000')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := pg_catalog.now() - interval '30 days';
  v_today date := public.taipei_today();
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_county_code is null or not exists (select 1 from public.counties c where c.code = p_county_code) then
    raise exception '找不到縣市代碼：%', coalesce(p_county_code, '（空白）') using errcode = 'PT404';
  end if;

  with cv as (
    select v.id, v.status, v.legal_basis, v.source_id, v.needs_review, v.verified_at
    from public.venues v
    join public.districts d on d.code = v.district_code
    where d.county_code = p_county_code
      and v.deleted_at is null
      and not v.is_demo
  ),
  pub as (
    select cv.* from cv where cv.status = 'published'
  ),
  target as (
    select pub.* from pub where pub.legal_basis <> 'unknown'
  ),
  sessions as (
    select s.venue_id, s.verified_at
    from public.venue_sessions s
    join pub on pub.id = s.venue_id
    where s.deleted_at is null
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
  ),
  fees as (
    select p.venue_id, p.verified_at
    from public.stall_fee_plans p
    join pub on pub.id = p.venue_id
    where p.deleted_at is null
      and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > v_today)
  ),
  recruits as (
    select r.venue_id, r.verified_at
    from public.recruitments r
    join pub on pub.id = r.venue_id
    where r.deleted_at is null
  ),
  -- 先各自分組取最新確認時間再 join（不用逐列子查詢：場地變多時不會變成 N×M）
  complete as (
    select t.id
    from target t
    join (select s.venue_id, pg_catalog.max(s.verified_at) as m from sessions s group by s.venue_id) s
      on s.venue_id = t.id
    join (select f.venue_id, pg_catalog.max(f.verified_at) as m from fees f group by f.venue_id) f
      on f.venue_id = t.id
    join (select r.venue_id, pg_catalog.max(r.verified_at) as m from recruits r group by r.venue_id) r
      on r.venue_id = t.id
    where s.m >= v_since and f.m >= v_since and r.m >= v_since
  ),
  -- 待更新數：數 private.stale_facts（與待更新清單 admin_stale_facts 同一個定義，見本檔開頭）
  to_update as (
    select
      pg_catalog.count(*) filter (where sf.fact_type = 'venue_core') as venue_core,
      pg_catalog.count(*) filter (where sf.fact_type = 'venue_session') as venue_session,
      pg_catalog.count(*) filter (where sf.fact_type = 'stall_fee') as stall_fee,
      pg_catalog.count(*) filter (where sf.fact_type = 'recruitment') as recruitment
    from private.stale_facts(p_county_code) sf
  )
  select pg_catalog.jsonb_build_object(
    'county_code', p_county_code,
    'as_of', pg_catalog.now(),
    'targets', pg_catalog.jsonb_build_object('venues', 150, 'complete_ratio', 0.8, 'window_days', 30),
    'published', (select pg_catalog.count(*) from pub),
    'published_unknown_legal', (select pg_catalog.count(*) from pub where pub.legal_basis = 'unknown'),
    'target_venues', (select pg_catalog.count(*) from target),
    'complete_fresh', (select pg_catalog.count(*) from complete),
    'with_source', (select pg_catalog.count(*) from target where target.source_id is not null),
    'drafts', (select pg_catalog.count(*) from cv where cv.status = 'draft'),
    -- 已合併的場地不能管理、場地清單也不列：不數（與清單「位置要確認」篩選後的筆數相同）
    'needs_review', (select pg_catalog.count(*) from cv where cv.needs_review and cv.status <> 'merged'),
    'demo_venues', (select pg_catalog.count(*) from public.venues v where v.is_demo and v.deleted_at is null),
    'to_update', (select pg_catalog.jsonb_build_object(
                    'venue_core', u.venue_core, 'venue_session', u.venue_session,
                    'stall_fee', u.stall_fee, 'recruitment', u.recruitment,
                    'total', u.venue_core + u.venue_session + u.stall_fee + u.recruitment)
                  from to_update u),
    'latest_import', (select pg_catalog.jsonb_build_object(
                        'entity_type', b.entity_type, 'file_name', b.file_name, 'status', b.status,
                        'total_rows', b.total_rows, 'applied_rows', b.applied_rows, 'error_rows', b.error_rows,
                        'created_at', b.created_at)
                      from private.import_batches b
                      order by b.created_at desc, b.id
                      limit 1)
  )
  into v_result;
  return v_result;
end
$$;
comment on function public.admin_dashboard_stats(text) is
  '管理首頁：上線門檻進度、待更新數、草稿、需確認行政區、示意資料、最近匯入（只回傳數量；管理員＋aal2）';
