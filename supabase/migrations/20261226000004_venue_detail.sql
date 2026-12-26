-- =====================================================================
-- 攤販人生 — 20261226000004 場地頁一次讀完（#314，ADR-0006 補充一）
--
-- 為什麼：場地頁的資料分散在 7 個地方（場地、營業時段、休市、攤位費、招商、可擺類別、資料來源），App 要送 7 個請求：
--   先讀場地拿到 id 與來源編號，其他 6 個才能送；App 一次只送 2 個。每個請求延遲 0.4 秒時，直接打開場地頁約 1.7 秒、
--   從搜尋結果點進去約 2.1 秒才看得到內容。攤販常在訊號差的市場裡打開這一頁。
--
-- 做法：get_venue_detail(p_ref) 一次回傳 App 要的全部欄位。
--   - 每一段的欄位名稱與內容和原本各自查詢（PostgREST）的一樣，App 用同一套轉換程式；只給 App 有讀的欄位
--   - SECURITY INVOKER：看得到哪些場地、哪些欄位，照呼叫者的 RLS 與欄位層級權限（內部欄位沒有開放，列進來會直接失敗）
--   - 原本的表與視圖照舊可以查：手機上還沒更新的 App 不受影響
--   - 排序：時段依開始時間（沒有的在最後）、攤位費依確認時間新到舊，和原本一樣；同值再依建立先後（同一包寫進來的建立時間
--     相同，沒有別的欄位可以分，照舊由資料庫給次序）。招商與費用項目原本沒有指定順序：招商依建立先後，費用項目依種類
--     （租金在最前面）
-- =====================================================================

-- ---------------------------------------------------------------------
-- get_venue_detail(p_ref) → jsonb；找不到（或看不到）是 null
--   p_ref：網址上的代碼——uuid（App 裡點進來）或 short_id（分享連結）。其他寫法一律當作沒有這個場地，不丟錯：
--   畫面照樣寫「找不到這個場地」，和原本用這個字去查、查不到一樣。
--   {"venue":{…},"source":{…}|null,"sessions":[…],"closures":[…],"fee_plans":[…],"recruitments":[…],"goods":[…]}
-- ---------------------------------------------------------------------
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
      -- 休市會一直累積（每年春節一筆），畫面只列今天起 60 天內的：依期間由新到舊只給最近 20 筆
      'closures', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.during desc, x.id)
        from (
          select k.id, k.during, k.reason, k.note,
                 (select d.doc from src d where d.source_id = k.source_id) as source
          from public.venue_closures k
          where k.venue_id = c.id
          order by k.during desc, k.id
          limit 20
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
