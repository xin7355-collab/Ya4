-- =====================================================================
-- 攤販人生 — 20261226000006 場地頁的休市改成給「還沒結束的」（#316，ADR-0006 補充二）
--
-- 為什麼：get_venue_detail（20261226000004）的休市照 App 原本的查詢，依期間由新到舊只給 20 筆——那時想的是每年春節一筆，
--   最近的 20 筆一定涵蓋今天起 60 天。市場處公布的一整年休市日，一座市場就有 31 段（20261226000005 admin_put_closures）：
--   由新到舊取 20 筆是 5 月 20 日以後的，最先遇到的 11 段（1 月 7 日～5 月 6 日）反而看不到。
--
-- 做法：只給還沒結束的（畫面、管理頁都不列已經結束的），依期間由近到遠，最多 60 段（一整年約 30 段，留到兩年份）。
--   其他每一段都和 20261226000004 一樣；欄位、權限不變，手機上的 App 不用更新（App 自己會再排序、再挑 60 天內的）。
-- =====================================================================

create or replace function public.get_venue_detail(p_ref text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_ref is null or pg_catalog.char_length(p_ref) > 64 then
    return null;
  end if;
  if p_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := p_ref::uuid;
  else
    select v.id into v_id from public.venues v where v.short_id = p_ref and v.deleted_at is null;
  end if;
  if v_id is null then
    return null;
  end if;

  return (
    with src as not materialized (
      select d.id as source_id,
             pg_catalog.jsonb_build_object(
               'id', d.id, 'kind', d.kind, 'title', d.title, 'publisher', d.publisher, 'url', d.url,
               'license', d.license, 'attribution_text', d.attribution_text, 'retrieved_at', d.retrieved_at) as doc
      from public.data_sources d
    )
    select pg_catalog.jsonb_build_object(
      'venue', pg_catalog.to_jsonb(c) - 'source_id',
      'source', (select d.doc from src d where d.source_id = c.source_id),
      'sessions', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) - 'created_at' order by x.opens_at nulls last, x.created_at)
        from (
          select s.id, s.session_type, s.recurrence, s.opens_at, s.closes_at, s.closes_next_day, s.valid_during, s.note,
                 s.verification_level, s.verified_at, s.version, s.created_at,
                 (select d.doc from src d where d.source_id = s.source_id) as source
          from public.venue_sessions s
          where s.venue_id = c.id and s.deleted_at is null
        ) as x), '[]'::jsonb),
      -- 休市：只給還沒結束的，依期間由近到遠（沒有開始日的最前面），最多 60 段。畫面只列今天起 60 天內的，這裡多給：
      -- 手機上存的這一份最多用 7 天，管理頁也要列出還沒到的
      'closures', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.during, x.id)
        from (
          select k.id, k.during, k.reason, k.note,
                 (select d.doc from src d where d.source_id = k.source_id) as source
          from public.venue_closures k
          where k.venue_id = c.id
            and (pg_catalog.upper_inf(k.during) or pg_catalog.upper(k.during) > public.taipei_today())
          order by k.during, k.id
          limit 60
        ) as x), '[]'::jsonb),
      'fee_plans', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) - 'created_at' order by x.verified_at desc nulls last, x.created_at)
        from (
          select p.id, p.venue_id, p.plan_label, p.location_tier, p.goods_scope, p.stall_width_m, p.stall_depth_m,
                 p.size_note, p.valid_during, p.observed_at, p.verified_at, p.verification_level, p.note,
                 p.power_available, p.water_available, p.restrictions, p.version, p.created_at,
                 (select d.doc from src d where d.source_id = p.source_id) as source,
                 coalesce((
                   select pg_catalog.jsonb_agg(
                            pg_catalog.jsonb_build_object(
                              'id', f.id, 'component', f.component, 'amount_min', f.amount_min, 'amount_max', f.amount_max,
                              'pct_min', f.pct_min, 'pct_max', f.pct_max, 'unit', f.unit, 'refundable', f.refundable,
                              'note', f.note)
                            order by f.component, f.id)
                   from public.stall_fee_components f
                   where f.plan_id = p.id), '[]'::jsonb) as components
          from public.stall_fee_plans p
          where p.venue_id = c.id and p.deleted_at is null
        ) as x), '[]'::jsonb),
      'recruitments', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) - 'created_at' order by x.created_at, x.id)
        from (
          select r.id, r.venue_id, r.status, r.apply_window, r.deadline_at, r.result_announce_at, r.apply_method, r.apply_url,
                 r.selection, r.quota, r.goods_restrictions, r.food_safety_req, r.required_documents, r.contact_note,
                 r.verification_level, r.verified_at, r.version, r.created_at,
                 (select d.doc from src d where d.source_id = r.source_id) as source
          from public.recruitments r
          where r.venue_id = c.id and r.deleted_at is null
        ) as x), '[]'::jsonb),
      'goods', coalesce((
        select pg_catalog.jsonb_agg(
                 pg_catalog.jsonb_build_object(
                   'code', gc.code, 'parent_code', gc.parent_code, 'name', gc.name, 'icon', gc.icon, 'sort_order', gc.sort_order)
                 order by gc.sort_order, gc.code)
        from public.venue_goods g
        join public.goods_categories gc on gc.code = g.category_code
        where g.venue_id = c.id), '[]'::jsonb)
    )
    from (
      select v.id, v.short_id, v.name, v.venue_kind, v.legal_basis, v.status, v.is_demo, v.county_code, v.county_name,
             v.district_code, v.district_name, v.address, v.lng, v.lat, v.session_types, v.rent_min, v.rent_max, v.rent_unit,
             v.has_fee_plan, v.recruitment_status, v.verification_level, v.verified_at, v.freshness, v.aliases, v.description,
             v.manager_org, v.website_url, v.social_url, v.contact_phone, v.source_id, v.version, v.needs_review
      from public.v_venue_cards v
      where v.id = v_id
    ) as c
  );
end
$$;
comment on function public.get_venue_detail(text) is
  '場地頁一次讀完：場地＋來源、營業時段、休市、攤位費、招商、可擺類別（ADR-0006 補充一）；p_ref 是 uuid 或 short_id，找不到回 null';
revoke all on function public.get_venue_detail(text) from public;
grant execute on function public.get_venue_detail(text) to anon, authenticated, service_role;
