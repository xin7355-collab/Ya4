-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000002：場地清單＋新增營業時段（App 內管理模式第二批，ADR-0014）
--   - admin_list_venues(...)：管理員的場地清單（含草稿）。每個場地標出營業時段、攤位費、招商三項是
--     「沒有」「超過 30 天沒確認」或「30 天內確認過」，定義與 admin_dashboard_stats 的上線門檻一致，
--     創辦人看清單就知道哪些場地還擋著門檻；也能只列「缺某一項」的場地（篩選在分頁之前做）。
--   - admin_add_session(p_venue_id, p_session, p_method, p_evidence_url)：新增一個營業時段；
--     來源依確認方式自動建立（共用 private.create_staff_source），確認時間＝現在。
--   - private.normalize_recurrence(rule)：營業日整理成固定寫法（新增與重複檢查共用）。
--   - 權限：public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、PT409 重複。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（data_sources、venue_sessions 都有）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- normalize_recurrence：營業日的固定寫法（輸入必須已通過 public.is_valid_recurrence）
--   - 星期、農曆日由小到大、去掉小數寫法（2.0 → 2）
--   - 每週 7 天全選 → 每天；每天但公休清單是空的 → 每天
--   - 不定期的說明去掉前後空白
--   同一個規則不論勾選順序或寫法都得到同一個 JSON：新增時存這個寫法，重複檢查也拿既有資料的這個寫法比
--   （匯入或舊資料沒整理過也比得到）。
-- ---------------------------------------------------------------------
create or replace function private.normalize_recurrence(p_rule jsonb)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_rule ->> 'kind'
    when 'weekly' then
      case when pg_catalog.jsonb_array_length(p_rule -> 'byday') = 7 then '{"kind":"daily"}'::jsonb
           else pg_catalog.jsonb_build_object('kind', 'weekly', 'byday',
                  (select pg_catalog.jsonb_agg(e::numeric::int order by e::numeric)
                   from pg_catalog.jsonb_array_elements_text(p_rule -> 'byday') as e))
      end
    when 'daily' then
      case when coalesce(pg_catalog.jsonb_array_length(p_rule -> 'except_byday'), 0) = 0 then '{"kind":"daily"}'::jsonb
           else pg_catalog.jsonb_build_object('kind', 'daily', 'except_byday',
                  (select pg_catalog.jsonb_agg(e::numeric::int order by e::numeric)
                   from pg_catalog.jsonb_array_elements_text(p_rule -> 'except_byday') as e))
      end
    when 'lunar_monthly' then
      pg_catalog.jsonb_build_object('kind', 'lunar_monthly', 'days',
        (select pg_catalog.jsonb_agg(e::numeric::int order by e::numeric)
         from pg_catalog.jsonb_array_elements_text(p_rule -> 'days') as e))
    when 'irregular' then
      pg_catalog.jsonb_build_object('kind', 'irregular', 'note', pg_catalog.btrim(p_rule ->> 'note'))
    else p_rule
  end
$$;
comment on function private.normalize_recurrence(jsonb) is
  '營業日固定寫法（排序、7 天→每天、空公休→每天、說明去空白）；輸入須已通過 is_valid_recurrence';
revoke all on function private.normalize_recurrence(jsonb) from public;

-- ---------------------------------------------------------------------
-- admin_list_venues：管理員的場地清單
--   範圍：該縣市、未刪除、非示意、不是「已合併」的場地；p_status 只收 draft／published（null＝全部）。
--   搜尋：search_norm（名稱、別名、地址的 normalize_zh，台／臺互通）包含搜尋字，或短代碼完全相同；
--         用 strpos 不用 LIKE，搜尋字裡的 % 不會變成萬用字元（_ 會被 normalize_zh 去掉）。
--   三項狀態（session／fee／recruitment）：
--     missing＝沒有目前或未來有效的資料；stale＝有，但最新一次確認超過 30 天（或沒有確認時間）；ok＝30 天內確認過。
--     時段、攤費看 valid_during 目前或未來有效；招商看未刪除的。與 admin_dashboard_stats 的 complete 相同。
--   p_needs：只列某一項不是 ok 的場地（any＝任一項、session、fee、recruitment；null＝不篩）。
--     篩選在分頁之前做，total 是篩選後的數量（在 App 端篩只會篩到目前這一頁，總數也會錯）。
--   排序：最近更新的場地在前（新建的在最上面）。補時段不會改場地的更新時間，清單順序不會在操作中跳動。
--   成本：一個縣市的場地數（試點臺中目標 150）× 三次分組聚合，不逐列子查詢。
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
  if p_needs is not null and p_needs not in ('any', 'session', 'fee', 'recruitment') then
    raise exception '缺資料篩選只能是任一項（any）、營業時段（session）、攤位費（fee）或招商（recruitment）'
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
  '管理員的場地清單（含草稿）：搜尋、狀態與缺資料篩選、分頁；每個場地標出時段／攤費／招商是 missing／stale／ok（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_add_session：新增營業時段（App「新增營業時段」）
--   p_session 只收：session_type、recurrence、opens_at、closes_at、note。
--   - recurrence 先過 is_valid_recurrence，再用 normalize_recurrence 整理成固定寫法後存。
--   - 時間只收 'HH:MM'（00:00–23:59）；兩個都有時由伺服器判斷是否跨午夜（收攤時間 < 開始時間＝隔天收攤，
--     與表的 CHECK 一致）；兩個時間一樣不收（多半是打錯，不當成 24 小時營業）。
--   - 同一場地已有「類型、營業日、時間都相同」的目前或未來有效時段 → PT409（網路斷線後重送不會建出兩筆）；
--     備註不算在內。檢查前先取這個場地的 advisory lock，兩個同時送出的請求不會都通過檢查。
--   - 可信度由確認方式決定：官方公告 → official_confirmed，電話、現場 → staff_verified；verified_at＝現在。
--   - 場地不存在、已刪除或已合併 → PT404（草稿也可以加時段：場地要先補齊資料才發佈）。
-- ---------------------------------------------------------------------
create or replace function public.admin_add_session(
  p_venue_id uuid,
  p_session jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed constant text[] := array['session_type', 'recurrence', 'opens_at', 'closes_at', 'note'];
  v_time_re constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  v_bad text[];
  v_type text;
  v_rule jsonb;
  v_open time;
  v_close time;
  v_next_day boolean := false;
  v_note text;
  v_source uuid;
  v_id uuid;
  v_version int;
  v_verified_at timestamptz;
  v_level public.verification_level;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue_id is null then
    raise exception '缺少場地 id' using errcode = 'PT400';
  end if;
  if p_session is null or pg_catalog.jsonb_typeof(p_session) <> 'object' then
    raise exception '時段資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次）：在取鎖、查場地之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_session) as k
  where k <> all (v_allowed);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;

  -- 時段類型
  if pg_catalog.jsonb_typeof(p_session -> 'session_type') is distinct from 'string' then
    raise exception '請選時段類型（早市、黃昏市場、夜市…）' using errcode = 'PT400';
  end if;
  v_type := p_session ->> 'session_type';
  if v_type <> all (pg_catalog.enum_range(null::public.session_type)::text[]) then
    raise exception '不認得的時段類型：%', pg_catalog.left(v_type, 40) using errcode = 'PT400';
  end if;

  -- 營業日：先驗格式，再整理成固定寫法
  v_rule := p_session -> 'recurrence';
  if not public.is_valid_recurrence(v_rule) then
    raise exception '營業日的格式不對（每週要選至少一天；農曆日是 1–30；不定期要寫說明）' using errcode = 'PT400';
  end if;
  v_rule := private.normalize_recurrence(v_rule);
  if v_rule ->> 'kind' = 'irregular' and pg_catalog.char_length(v_rule ->> 'note') > 100 then
    raise exception '不定期的說明最多 100 字' using errcode = 'PT400';
  end if;

  -- 時間
  if pg_catalog.jsonb_typeof(p_session -> 'opens_at') <> 'null' then
    if pg_catalog.jsonb_typeof(p_session -> 'opens_at') <> 'string' or (p_session ->> 'opens_at') !~ v_time_re then
      raise exception '開始時間要寫成 HH:MM（例：06:00、17:30）' using errcode = 'PT400';
    end if;
    v_open := (p_session ->> 'opens_at')::time;
  end if;
  if pg_catalog.jsonb_typeof(p_session -> 'closes_at') <> 'null' then
    if pg_catalog.jsonb_typeof(p_session -> 'closes_at') <> 'string' or (p_session ->> 'closes_at') !~ v_time_re then
      raise exception '結束時間要寫成 HH:MM（例：12:00、01:00）' using errcode = 'PT400';
    end if;
    v_close := (p_session ->> 'closes_at')::time;
  end if;
  if v_open is not null and v_close is not null then
    if v_open = v_close then
      raise exception '開始和結束時間不能一樣' using errcode = 'PT400';
    end if;
    v_next_day := v_close < v_open;
  end if;

  -- 備註
  if pg_catalog.jsonb_typeof(p_session -> 'note') not in ('string', 'null') then
    raise exception '備註必須是文字' using errcode = 'PT400';
  end if;
  v_note := nullif(pg_catalog.btrim(p_session ->> 'note'), '');
  if pg_catalog.char_length(v_note) > 200 then
    raise exception '備註最多 200 字' using errcode = 'PT400';
  end if;

  -- 同一場地的新增一次只跑一個（重複檢查與寫入之間不會被另一個請求插隊）
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_add_session:' || p_venue_id::text, 0));

  if not exists (
    select 1 from public.venues v
    where v.id = p_venue_id and v.deleted_at is null and v.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;

  if exists (
    select 1 from public.venue_sessions s
    where s.venue_id = p_venue_id
      and s.deleted_at is null
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > public.taipei_today())
      and s.session_type::text = v_type
      and private.normalize_recurrence(s.recurrence) = v_rule
      and s.opens_at is not distinct from v_open
      and s.closes_at is not distinct from v_close
  ) then
    raise exception '這個場地已經有一樣的時段（類型、營業日、時間都相同），不用重複建立' using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  insert into public.venue_sessions (
    venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, note,
    source_id, verification_level, verified_at
  )
  values (
    p_venue_id, v_type::public.session_type, v_rule, v_open, v_close, v_next_day, v_note,
    v_source, v_level, pg_catalog.now()
  )
  returning id, version, verified_at into v_id, v_version, v_verified_at;

  return pg_catalog.jsonb_build_object(
    'id', v_id,
    'venue_id', p_venue_id,
    'version', v_version,
    'session_type', v_type,
    'recurrence', v_rule,
    'opens_at', pg_catalog.to_char(v_open, 'HH24:MI'),
    'closes_at', pg_catalog.to_char(v_close, 'HH24:MI'),
    'closes_next_day', v_next_day,
    'note', v_note,
    'source_id', v_source,
    'verification_level', v_level,
    'verified_at', v_verified_at
  );
end
$$;
comment on function public.admin_add_session(uuid, jsonb, text, text) is
  'App「新增營業時段」：同一交易內建立來源與時段；營業日整理成固定寫法；同樣的時段不重複建立（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：管理類 RPC 不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_list_venues(text, text, text, text, integer, integer) from public, anon;
revoke all on function public.admin_add_session(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_list_venues(text, text, text, text, integer, integer) to authenticated, service_role;
grant execute on function public.admin_add_session(uuid, jsonb, text, text) to authenticated, service_role;
