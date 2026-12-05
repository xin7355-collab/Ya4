-- =====================================================================
-- 攤販人生 P1 ‧ 20261205000001：一次發佈多個草稿（App「一次發佈草稿」；ADR-0014 補充二十二）
--
-- 問題：CSV 匯入的場地都是草稿，公開的 App 看不到；要一個一個打開場地管理頁、按「發佈這個場地」再確認。
--   臺中第一批 45 個場地就要點一百多下，中間漏掉哪一個也看不出來；試點目標 150 個場地，之後每次匯入都一樣。
--
-- admin_list_venues（同一個簽章，其餘行為與 20261204000010 相同）：每個場地多回傳 version（版本號）。
--   一次發佈要把清單上的版本號送回伺服器比對：列出清單之後場地被改過（另一台手機、Claude 整理資料）→
--   那一個不發佈，請重新整理、看過最新內容再選；和單一場地的「發佈這個場地」同一條規則。
--
-- admin_publish_venues(p_items)：p_items＝[{"id": 場地 id, "version": 版本號}, …]，1–50 個、不能重複。
--   - 每個場地都用 admin_set_venue_status(id, version, 'published') 發佈（同一套檢查：合法性要查證、
--     上層場地要公開、版本號要對、只能從草稿發佈；不改確認時間與可信度），各自成功或失敗，一個失敗不影響其他的。
--   - 失敗的原因就是那支函式的錯誤碼與訊息（PT400／PT404／PT409，訊息本來就是寫給 App 顯示的）。
--     其他錯誤（不該發生的，例如資料庫限制）整批不發佈、照原樣回報，不默默略過。
--   - 同一批裡有上下層場地（parent_venue_id）時不管勾選的順序：下層因為上層還沒公開而失敗的，
--     等上層在這一批發佈之後再試一次（多層就多一輪；每個場地最多試兩次）。
--   - 依場地 id 的順序鎖資料列：兩台手機同時一次發佈、選到同一批場地時，不會互相卡住（deadlock）。
--   - 回傳 {published, failed, results}：results 照送來的順序，成功的是
--     {id, ok: true, short_id, name, version, status}，失敗的是 {id, ok: false, code, message}。
--   - 一次最多 50 個：和場地清單一頁的上限相同；也讓一次交易裡的子交易（每個場地一個）少於 64 個，
--     不會拖慢資料庫其他查詢。
--   - 參數錯誤（不是陣列、空的、超過 50 個、格式不對、同一個場地兩次）→ PT400，一個都不發佈；
--     權限 public.is_admin()（admin 角色＋aal2，PT403）在參數檢查之前。
--
-- 只新增函式、多回傳一個欄位，不改任何資料表；稽核由既有的 t99_audit trigger 寫入
-- （每個場地一筆，和一個一個發佈完全一樣），版本號由 t90_bump_version 加 1。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_list_venues：管理員的場地清單（與 20261204000010 相同，只多回傳 version）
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
    select v.id, v.short_id, v.name, v.status, v.legal_basis, v.needs_review, v.updated_at, v.version,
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
          'version', x.version,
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
  '管理員的場地清單（含草稿）：搜尋、狀態、缺資料與位置要確認篩選、分頁；每個場地標出時段／攤費／招商是 missing／stale／ok，'
  '並回傳版本號（一次發佈用；管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_publish_venues：一次發佈多個草稿（說明見本檔開頭）
-- ---------------------------------------------------------------------
create or replace function public.admin_publish_venues(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
  v_item jsonb;
  v_ids uuid[] := '{}';
  v_versions integer[] := '{}';
  v_ok boolean[] := '{}';
  v_out jsonb[] := '{}';
  v_order integer[];
  v_round integer := 1;
  v_last uuid[];   -- 上一輪發佈成功的場地：下一輪只重試以它們為上層的
  v_new uuid[];
  v_i integer;
  v_res jsonb;
  v_state text;
  v_msg text;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' or pg_catalog.jsonb_array_length(p_items) = 0 then
    raise exception '沒有選任何場地' using errcode = 'PT400';
  end if;
  v_n := pg_catalog.jsonb_array_length(p_items);
  if v_n > 50 then
    raise exception '一次最多發佈 50 個場地（這次選了 % 個）', v_n using errcode = 'PT400';
  end if;

  -- 先檢查完全部的格式，再發佈任何一個（格式不對＝App 的錯，整批不做）。
  -- is distinct from／coalesce：少了欄位時比較結果是 null，用 <> 會被當成「沒問題」放過去
  for v_i in 1..v_n loop
    v_item := p_items -> (v_i - 1);
    if pg_catalog.jsonb_typeof(v_item) is distinct from 'object'
       or pg_catalog.jsonb_typeof(v_item -> 'id') is distinct from 'string'
       or coalesce(v_item ->> 'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or pg_catalog.jsonb_typeof(v_item -> 'version') is distinct from 'number'
       or coalesce(v_item ->> 'version', '') !~ '^[1-9][0-9]{0,8}$' then
      raise exception '第 % 個場地的資料格式不對（請重新整理後再選）', v_i using errcode = 'PT400';
    end if;
    if (v_item ->> 'id')::uuid = any (v_ids) then
      raise exception '同一個場地選了兩次（第 % 個）；請重新整理後再選', v_i using errcode = 'PT400';
    end if;
    v_ids := v_ids || (v_item ->> 'id')::uuid;
    v_versions := v_versions || (v_item ->> 'version')::integer;
    v_ok := v_ok || false;
    v_out := v_out || null::jsonb;
  end loop;

  -- 依 id 的順序處理（鎖資料列的順序固定，見本檔開頭）；結果照送來的順序放
  v_order := array(select u.o::integer from pg_catalog.unnest(v_ids) with ordinality as u(id, o) order by u.id);

  loop
    v_new := '{}';
    foreach v_i in array v_order loop
      continue when v_ok[v_i];
      -- 第二輪起只重試「上層在上一輪剛發佈」的；其他失敗的原因沒有變，再試一次結果也一樣
      continue when v_round > 1 and not exists (
        select 1 from public.venues v where v.id = v_ids[v_i] and v.parent_venue_id = any (v_last));
      begin
        v_res := public.admin_set_venue_status(v_ids[v_i], v_versions[v_i], 'published');
        v_ok[v_i] := true;
        v_out[v_i] := v_res || pg_catalog.jsonb_build_object('ok', true);
        v_new := v_new || v_ids[v_i];
      exception when sqlstate 'PT400' or sqlstate 'PT404' or sqlstate 'PT409' then
        -- 只接住 admin_set_venue_status 寫給使用者看的錯誤；這個場地的寫入跟著子交易復原
        get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
        v_out[v_i] := pg_catalog.jsonb_build_object('id', v_ids[v_i], 'ok', false, 'code', v_state, 'message', v_msg);
      end;
    end loop;
    exit when pg_catalog.cardinality(v_new) = 0;
    v_last := v_new;
    v_round := v_round + 1;
  end loop;

  return pg_catalog.jsonb_build_object(
    'published', (select pg_catalog.count(*) from pg_catalog.unnest(v_ok) as o(ok) where o.ok),
    'failed', (select pg_catalog.count(*) from pg_catalog.unnest(v_ok) as o(ok) where not o.ok),
    'results', pg_catalog.to_jsonb(v_out)
  );
end
$$;
comment on function public.admin_publish_venues(jsonb) is
  'App「一次發佈草稿」：最多 50 個場地，每個照「發佈這個場地」的規則（版本號、合法性、上層場地）各自成功或失敗；'
  '同一批的上層先發佈；回傳每個場地的結果（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()（admin_list_venues 是 create or replace，原本的權限不變）
-- ---------------------------------------------------------------------
revoke all on function public.admin_publish_venues(jsonb) from public, anon;
grant execute on function public.admin_publish_venues(jsonb) to authenticated, service_role;
