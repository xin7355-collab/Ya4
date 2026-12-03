-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000008：App 內管理模式「待更新清單」
--   - private.stale_due()：每一類事實「多久沒確認就要更新」（待更新的線，唯一一份）。
--   - private.stale_facts(p_county_code)：該縣市已發佈場地裡，該重新確認的每一筆事實（待更新的唯一定義）。
--   - admin_stale_facts(p_fact_type, p_county_code, p_limit, p_offset)：待更新清單。以事實為單位、
--     最久沒確認的在前（沒有確認時間的最前面）、分頁；另回傳四類的數量與每一類的線（App 不寫死第二份）。
--   - admin_dashboard_stats：只把 to_update（待更新數）改成數 private.stale_facts，其他欄位一個字都不動。
--     首頁的「待更新 N」與清單的筆數來自同一個定義，不會一邊 3 筆、一邊 5 筆。
--
--   待更新的線（新鮮度期限與上線門檻的 30 天取短的；確認時間剛好在線上算還新，與場地清單相同）：
--     場地基本資料 venue_core：freshness_policies 的期限（365 天）。基本資料不算進上線門檻。
--     營業時段、攤位費：還沒結束的（目前或未來有效），期限與 30 天取短（時段 90 → 30、攤位費 30）。
--       場地清單的「時段／攤費要更新」＝最新一次確認超過 30 天，所以那些時段、方案一定都在這份清單裡。
--     招商：還在進行的（實際狀態是招商中、常態招商、尚未公告），期限與 30 天取短（14 天）。
--       已截止、已額滿的那一期內容不會再變，不用定期確認（與場地管理頁相同）；但一個場地只剩已截止、
--       已額滿的招商，而且最近一次確認超過 30 天時（場地清單的「招商要更新」），列出最近確認的那一筆
--       （why = latest_closed），提醒打電話問有沒有新的一期。
--   範圍與首頁相同：該縣市、未刪除、非示意、已發佈的場地；時段、方案、招商都排除已刪除的。
--   為什麼改首頁的待更新數：原本依新鮮度期限算（時段 90 天才算），場地清單卻是 30 天就標「時段要更新」，
--     首頁說時段待更新 0、清單卻有「時段要更新」，兩邊對不起來；招商則相反，已截止很久的每一期都算進去。
--   只新增／替換函式，不改任何資料表；權限 public.is_admin()（admin 角色＋aal2）；錯誤碼照
--   .claude/rules/database.md：PT403 權限不足、PT404 縣市不存在、PT400 參數錯誤。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.stale_due：每一類事實的「待更新的線」
--   venue_core 用 freshness_policies 的 stale_after；營業時段、攤位費、招商再與上線門檻的 30 天取短。
--   找不到政策的類別不回傳（stale_facts 也就不列那一類）；政策由 seed 02 建立，四類都有。
-- ---------------------------------------------------------------------
create or replace function private.stale_due()
returns table (fact_type text, due interval)
language sql
stable
set search_path = ''
as $$
  select fp.fact_type,
         case when fp.fact_type in ('venue_session', 'stall_fee', 'recruitment')
              then least(fp.stale_after, interval '30 days')  -- least 是 SQL 語法（不是函式），不能加 pg_catalog.
              else fp.stale_after
         end
  from public.freshness_policies fp
  where fp.fact_type in ('venue_core', 'venue_session', 'stall_fee', 'recruitment')
$$;
comment on function private.stale_due() is
  '待更新的線：venue_core 用新鮮度期限，時段、攤位費、招商再與上線門檻 30 天取短（只給 stale_facts、admin_stale_facts 用）';

-- ---------------------------------------------------------------------
-- private.stale_facts：該縣市已發佈場地裡，該重新確認的每一筆事實
--   fact_type：venue_core（fact_id＝場地 id）／venue_session／stall_fee／recruitment
--   due_days：這一筆的線（天）；why：overdue＝超過線沒確認、latest_closed＝場地只剩已截止或已額滿的招商，
--   最近確認的那一筆也超過 30 天（見本檔開頭）。
--   成本：一個縣市的場地數（試點臺中目標 150）× 四類，各一次掃描；不逐列呼叫 freshness_of。
-- ---------------------------------------------------------------------
create or replace function private.stale_facts(p_county_code text)
returns table (fact_type text, fact_id uuid, venue_id uuid, verified_at timestamptz, due_days integer, why text)
language sql
stable
set search_path = ''
as $$
  with due as (
    select d.fact_type, d.due, pg_catalog.now() - d.due as since,
           (pg_catalog.date_part('epoch', d.due) / 86400)::integer as days
    from private.stale_due() d
  ),
  pub as (
    select v.id, v.verified_at
    from public.venues v
    join public.districts dt on dt.code = v.district_code
    where dt.county_code = p_county_code
      and v.deleted_at is null
      and not v.is_demo
      and v.status = 'published'
  ),
  rec as (
    select r.id, r.venue_id, r.verified_at,
           public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at)
             not in ('closed', 'full') as live
    from public.recruitments r
    join pub on pub.id = r.venue_id
    where r.deleted_at is null
  ),
  -- 只剩已截止、已額滿招商的場地：最近確認的那一筆（全部都沒有確認時間就取 id 最小的）
  latest_closed as (
    select distinct on (rec.venue_id) rec.id, rec.venue_id, rec.verified_at
    from rec
    where not exists (select 1 from rec l where l.venue_id = rec.venue_id and l.live)
    order by rec.venue_id, rec.verified_at desc nulls last, rec.id
  )
  select 'venue_core'::text, pub.id, pub.id, pub.verified_at, due.days, 'overdue'::text
  from pub
  join due on due.fact_type = 'venue_core'
  where pub.verified_at is null or pub.verified_at < due.since
  union all
  select 'venue_session'::text, s.id, s.venue_id, s.verified_at, due.days, 'overdue'::text
  from public.venue_sessions s
  join pub on pub.id = s.venue_id
  join due on due.fact_type = 'venue_session'
  where s.deleted_at is null
    and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > public.taipei_today())
    and (s.verified_at is null or s.verified_at < due.since)
  union all
  select 'stall_fee'::text, p.id, p.venue_id, p.verified_at, due.days, 'overdue'::text
  from public.stall_fee_plans p
  join pub on pub.id = p.venue_id
  join due on due.fact_type = 'stall_fee'
  where p.deleted_at is null
    and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > public.taipei_today())
    and (p.verified_at is null or p.verified_at < due.since)
  union all
  select 'recruitment'::text, rec.id, rec.venue_id, rec.verified_at, due.days, 'overdue'::text
  from rec
  join due on due.fact_type = 'recruitment'
  where rec.live
    and (rec.verified_at is null or rec.verified_at < due.since)
  union all
  select 'recruitment'::text, lc.id, lc.venue_id, lc.verified_at, 30, 'latest_closed'::text
  from latest_closed lc
  where lc.verified_at is null or lc.verified_at < pg_catalog.now() - interval '30 days'
$$;
comment on function private.stale_facts(text) is
  '待更新的唯一定義：該縣市已發佈場地裡該重新確認的事實（admin_stale_facts 列出、admin_dashboard_stats 計數）';

-- ---------------------------------------------------------------------
-- admin_stale_facts：待更新清單（App「待更新清單」）
--   p_fact_type：null＝全部，或 venue_core／venue_session／stall_fee／recruitment 其中一類。
--   排序：確認時間由舊到新（沒有確認時間的最前面），同時間依類別、id，分頁穩定。
--   回傳 {county_code, total（篩選後）, limit, offset, counts（四類＋total，不受篩選影響）,
--         due_days（四類的線）, items:[{fact_type, id, venue_id, venue_short_id, venue_name, district_name,
--         verified_at, freshness（新鮮度：場地頁顯示「資料可能過時」的是 stale／historical）, due_days, why, detail}]}
--   detail 只放清單上一行字需要的欄位：
--     venue_session {session_type, recurrence, opens_at, closes_at, closes_next_day}
--     stall_fee {plan_label, goods_scope}
--     recruitment {status（實際狀態）, apply_until（報名期間結束，不含）, deadline_at}
--     venue_core null
--   成本：stale_facts 一次（materialized），再接回分頁那一頁（最多 50 列）的場地與事實。
-- ---------------------------------------------------------------------
create or replace function public.admin_stale_facts(
  p_fact_type text default null,
  p_county_code text default '66000',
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
  v_counts jsonb;
  v_total bigint;
  v_items jsonb;
  v_due jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_county_code is null or not exists (select 1 from public.counties c where c.code = p_county_code) then
    raise exception '找不到縣市代碼：%', pg_catalog.left(coalesce(p_county_code, '（空白）'), 20) using errcode = 'PT404';
  end if;
  if p_fact_type is not null and p_fact_type not in ('venue_core', 'venue_session', 'stall_fee', 'recruitment') then
    raise exception '資料類別只能是場地基本資料（venue_core）、營業時段（venue_session）、攤位費（stall_fee）或招商（recruitment）'
      using errcode = 'PT400';
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 10000 then
    raise exception '分頁參數超出範圍（每頁 1–50 筆、最多略過 10000 筆）' using errcode = 'PT400';
  end if;

  select coalesce(pg_catalog.jsonb_object_agg(d.fact_type, (pg_catalog.date_part('epoch', d.due) / 86400)::integer), '{}'::jsonb)
  into v_due
  from private.stale_due() d;

  with sf as materialized (
    select * from private.stale_facts(p_county_code)
  ),
  filtered as (
    select sf.* from sf where p_fact_type is null or sf.fact_type = p_fact_type
  ),
  page as (
    select f.*
    from filtered f
    order by f.verified_at asc nulls first, f.fact_type, f.fact_id
    limit p_limit offset p_offset
  )
  select
    (select pg_catalog.jsonb_build_object(
              'venue_core', pg_catalog.count(*) filter (where sf.fact_type = 'venue_core'),
              'venue_session', pg_catalog.count(*) filter (where sf.fact_type = 'venue_session'),
              'stall_fee', pg_catalog.count(*) filter (where sf.fact_type = 'stall_fee'),
              'recruitment', pg_catalog.count(*) filter (where sf.fact_type = 'recruitment'),
              'total', pg_catalog.count(*))
     from sf),
    (select pg_catalog.count(*) from filtered),
    coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'fact_type', x.fact_type,
          'id', x.fact_id,
          'venue_id', x.venue_id,
          'venue_short_id', v.short_id,
          'venue_name', v.name,
          'district_name', dt.name,
          'verified_at', x.verified_at,
          'freshness', public.freshness_of(x.verified_at, x.fact_type),
          'due_days', x.due_days,
          'why', x.why,
          'detail', case x.fact_type
            when 'venue_session' then pg_catalog.jsonb_build_object(
              'session_type', s.session_type,
              'recurrence', s.recurrence,
              'opens_at', pg_catalog.to_char(s.opens_at, 'HH24:MI'),
              'closes_at', pg_catalog.to_char(s.closes_at, 'HH24:MI'),
              'closes_next_day', s.closes_next_day)
            when 'stall_fee' then pg_catalog.jsonb_build_object(
              'plan_label', p.plan_label,
              'goods_scope', p.goods_scope)
            when 'recruitment' then pg_catalog.jsonb_build_object(
              'status', public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at),
              'apply_until', case when r.apply_window is null or pg_catalog.upper_inf(r.apply_window) then null
                                  else pg_catalog.upper(r.apply_window) end,
              'deadline_at', r.deadline_at)
            else null
          end
        )
        order by x.verified_at asc nulls first, x.fact_type, x.fact_id
      ),
      '[]'::jsonb
    )
  into v_counts, v_total, v_items
  from page x
  join public.venues v on v.id = x.venue_id
  join public.districts dt on dt.code = v.district_code
  left join public.venue_sessions s on x.fact_type = 'venue_session' and s.id = x.fact_id
  left join public.stall_fee_plans p on x.fact_type = 'stall_fee' and p.id = x.fact_id
  left join public.recruitments r on x.fact_type = 'recruitment' and r.id = x.fact_id;

  return pg_catalog.jsonb_build_object(
    'county_code', p_county_code,
    'total', v_total,
    'limit', p_limit,
    'offset', p_offset,
    'counts', v_counts,
    'due_days', v_due,
    'items', v_items
  );
end
$$;
comment on function public.admin_stale_facts(text, text, integer, integer) is
  '待更新清單：已發佈場地裡該重新確認的事實，最久沒確認的在前、分頁，另回傳四類數量與待更新的線（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_dashboard_stats：與 20261203000001 相同，只有 to_update 改成數 private.stale_facts
--   （待更新清單的同一個定義，見本檔開頭）。上線門檻、草稿、示意、最近匯入的算法都沒有改。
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
    'needs_review', (select pg_catalog.count(*) from cv where cv.needs_review),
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

-- ---------------------------------------------------------------------
-- 權限：只給登入者執行（函式內再檢查 is_admin）；private 函式不對外。
--   admin_dashboard_stats 用 create or replace，原本的權限（authenticated、service_role 可執行）不變。
-- ---------------------------------------------------------------------
revoke execute on function private.stale_due() from public, anon, authenticated;
revoke execute on function private.stale_facts(text) from public, anon, authenticated;
revoke all on function public.admin_stale_facts(text, text, integer, integer) from public, anon;
grant execute on function public.admin_stale_facts(text, text, integer, integer) to authenticated, service_role;
