-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000001：管理首頁統計＋新增場地（App 內管理模式第一批，APP_SPEC §4.10 #1 與「新增場地」）
--   - admin_dashboard_stats(p_county_code)：上線門檻進度（APP_SPEC §2.4）、待更新數、草稿、示意、最近匯入
--   - admin_create_venue(p_venue, p_method, p_evidence_url)：同一個交易內建立來源（data_sources）與場地。
--     來源依確認方式自動建立（電話／現場／官方公告），之後的「仍正確」（admin_confirm_fact，DATABASE.md §11.2）
--     共用 private.create_staff_source。
--   - 權限：public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md 用 PT4xx：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、PT409 重複。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（data_sources、venues 都有）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.create_staff_source：管理員親自確認時建立的來源
--   確認方式 → 來源種類：phone → phone_call、onsite → field_visit、official_notice → organizer_notice（必附網址）。
--   標題要讓場地頁讀得通：頁面顯示「標題（種類）」，所以本站確認寫「攤販人生」→「攤販人生（電話確認）」；
--   官方公告用網址的主機名稱（例：「www.taichung.gov.tw（主辦單位公告）」）。
--   網址只收 https://（CLAUDE.md §6；比 data_sources 表本身的 http(s) 規則嚴格，表的規則是給開放資料匯入用的），
--   不收空白與控制字元；授權記 fact_only（只引用事實）。
-- ---------------------------------------------------------------------
create or replace function private.create_staff_source(p_method text, p_evidence_url text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_url text := nullif(pg_catalog.btrim(p_evidence_url), '');
  v_kind public.source_kind;
  v_title text;
  v_publisher text;
  v_id uuid;
begin
  v_kind := case p_method
              when 'phone' then 'phone_call'::public.source_kind
              when 'onsite' then 'field_visit'::public.source_kind
              when 'official_notice' then 'organizer_notice'::public.source_kind
            end;
  if v_kind is null then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;
  -- 主機名稱要以英數字開頭、不能帶帳號密碼（user:pw@）：來源網址對所有人公開，也拿來當來源標題
  if v_url is not null and (v_url !~* '^https://[a-z0-9][^/?#@[:space:]]*([/?#]|$)'
                            or v_url ~ '[[:space:][:cntrl:]]'
                            or pg_catalog.char_length(v_url) > 2048) then
    raise exception '公告網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;
  if p_method = 'official_notice' and v_url is null then
    raise exception '選「官方公告」時要附上公告網址' using errcode = 'PT400';
  end if;

  if p_method = 'official_notice' then
    v_title := pg_catalog.left(pg_catalog.lower(pg_catalog.substring(v_url, '^[A-Za-z]+://([^/?#:]+)')), 200);
  else
    v_title := '攤販人生';
    v_publisher := '攤販人生';
  end if;

  insert into public.data_sources (kind, title, publisher, url, license, retrieved_at)
  values (v_kind, v_title, v_publisher, v_url, 'fact_only', pg_catalog.now())
  returning id into v_id;
  return v_id;
end
$$;
comment on function private.create_staff_source(text, text) is
  '管理員親自確認時建立來源（phone／onsite／official_notice），回傳 data_sources.id；由 admin_* RPC 呼叫';

-- ---------------------------------------------------------------------
-- admin_create_venue：新增場地（App「新增場地」）
--   p_venue 只收 App 表單會送的欄位：name、venue_kind、legal_basis、lng、lat、location_method（pin／gps）、
--   address、manager_org、status（draft／published）。可信度、驗證時間、來源、示意旗標由伺服器決定，
--   App 送不進來（避免表單或被竄改的請求把場地標成「官方確認」或示意資料）。
--   - 確認方式決定可信度：官方公告 → official_confirmed；電話、現場 → staff_verified；verified_at＝現在。
--   - 合法性還沒查證（unknown）只能存草稿：內容政策只收有管理／主辦單位的地點（CLAUDE.md §8），
--     發佈前要先查證。既有的 admin_upsert_venue（Dashboard／匯入用）不受影響。
--   - 實際寫入交給 admin_upsert_venue（同一套座標、行政區判定與欄位檢查）；任何一步失敗整個交易退回，
--     不會留下沒有場地的來源。同一區已有同名場地（normalize_zh 後相同）→ PT409。
-- ---------------------------------------------------------------------
create or replace function public.admin_create_venue(p_venue jsonb, p_method text, p_evidence_url text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed constant text[] := array[
    'name', 'venue_kind', 'legal_basis', 'lng', 'lat', 'location_method', 'address', 'manager_org', 'status'
  ];
  v_bad text[];
  v_name text;
  v_lng double precision;
  v_lat double precision;
  v_status text := coalesce(p_venue ->> 'status', 'draft');
  v_legal text := coalesce(p_venue ->> 'legal_basis', 'unknown');
  v_kind text := coalesce(p_venue ->> 'venue_kind', 'other');
  v_method text := coalesce(p_venue ->> 'location_method', 'pin');
  v_address text := nullif(pg_catalog.btrim(p_venue ->> 'address'), '');
  v_org text := nullif(pg_catalog.btrim(p_venue ->> 'manager_org'), '');
  v_source uuid;
  v_payload jsonb;
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue is null or pg_catalog.jsonb_typeof(p_venue) <> 'object' then
    raise exception '場地資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_venue) as k
  where k <> all (v_allowed);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;

  v_name := pg_catalog.btrim(p_venue ->> 'name');
  if v_name is null or pg_catalog.char_length(v_name) not between 1 and 100 then
    raise exception '場地名稱要 1 到 100 個字' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(coalesce(v_address, '')) > 200 or pg_catalog.char_length(coalesce(v_org, '')) > 100 then
    raise exception '地址最多 200 字、管理單位最多 100 字' using errcode = 'PT400';
  end if;
  if pg_catalog.jsonb_typeof(p_venue -> 'lng') is distinct from 'number'
     or pg_catalog.jsonb_typeof(p_venue -> 'lat') is distinct from 'number' then
    raise exception '座標（lng、lat）必須是數字' using errcode = 'PT400';
  end if;
  -- 先用 numeric 比範圍：極大的數字直接轉 double precision 會變成內建的溢位錯誤
  if (p_venue ->> 'lng')::numeric not between -180 and 180 or (p_venue ->> 'lat')::numeric not between -90 and 90 then
    raise exception '座標不在臺灣範圍內，請重新選擇位置' using errcode = 'PT400';
  end if;
  v_lng := (p_venue ->> 'lng')::double precision;
  v_lat := (p_venue ->> 'lat')::double precision;
  -- 用 500 公尺緩衝（不是 admin_upsert_venue 的 1 公里）：行政區 trigger 只接受鄉鎮市區界 500 公尺內的點，
  -- 先在這裡擋下，管理員才會看到「重新選位置」，而不是 App 做不到的「改為手動指定行政區」。
  if not private.point_in_taiwan(v_lng, v_lat, 500) then
    raise exception '座標不在臺灣範圍內，請重新選擇位置' using errcode = 'PT400';
  end if;

  if v_kind <> all (pg_catalog.enum_range(null::public.venue_kind)::text[]) then
    raise exception '不認得的場地類型：%', v_kind using errcode = 'PT400';
  end if;
  if v_legal <> all (pg_catalog.enum_range(null::public.legal_basis)::text[]) then
    raise exception '不認得的合法性依據：%', v_legal using errcode = 'PT400';
  end if;
  if v_method not in ('pin', 'gps') then
    raise exception '定位方式只能是地圖選點（pin）或手機定位（gps）' using errcode = 'PT400';
  end if;
  if v_status not in ('draft', 'published') then
    raise exception '新增的場地只能存草稿（draft）或發佈（published）' using errcode = 'PT400';
  end if;
  if v_status = 'published' and v_legal = 'unknown' then
    raise exception '合法性還沒查證的場地只能先存草稿' using errcode = 'PT400';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);

  v_payload := pg_catalog.jsonb_build_object(
    'name', v_name,
    'venue_kind', v_kind,
    'legal_basis', v_legal,
    'lng', v_lng,
    'lat', v_lat,
    'location_method', v_method,
    'address', v_address,
    'manager_org', v_org,
    'status', v_status,
    'is_demo', false,
    'source_id', v_source,
    'verification_level', case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end,
    'verified_at', pg_catalog.now()
  );
  -- 例外發生時這個區塊（含上面建立的來源）整個退回，不會留下沒有場地的來源
  begin
    v_result := public.admin_upsert_venue(v_payload);
  exception
    when unique_violation then
      raise exception '同一區已經有同名的場地「%」，請改名或確認是不是已經建立過', v_name using errcode = 'PT409';
    when invalid_parameter_value then
      -- admin_upsert_venue 與行政區 trigger 用 22023；統一成 PT400，App 只需要處理一種「參數錯誤」
      raise exception '%', sqlerrm using errcode = 'PT400';
  end;

  return v_result || pg_catalog.jsonb_build_object(
    'name', v_name,
    'source_id', v_source,
    'district_name', (select d.name from public.districts d where d.code = v_result ->> 'district_code')
  );
end
$$;
comment on function public.admin_create_venue(jsonb, text, text) is
  'App「新增場地」：同一交易內建立來源與場地；可信度由確認方式決定；合法性未查證只能存草稿（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_dashboard_stats：管理首頁（APP_SPEC §2.4 上線門檻、§4.10 #1）
--   只回傳數量，不回傳任何場地內容。範圍：該縣市、未刪除、非示意的場地（示意資料另外整個資料庫計數）。
--   - target：已發佈且合法性已查證（上線門檻的分母，目標 150）
--   - complete_fresh：target 裡營業時段、攤位費、招商三項「各有一筆目前有效的資料在 30 天內確認過」
--     （時段、攤費看 valid_during 目前或未來有效；招商看未刪除的。逐筆的新舊由「待更新清單」處理）
--   - to_update（待更新數）：已發佈場地的各類事實裡，新鮮度（freshness_of，依 freshness_policies）
--     已經「老化」以上（不是 fresh）的筆數，與「待更新清單」（admin_stale_facts）的範圍相同
--   - 門檻數字一併回傳（targets），App 不寫死第二份。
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
  to_update as (
    select
      (select pg_catalog.count(*) from pub
        where public.freshness_of(pub.verified_at, 'venue_core') is distinct from 'fresh') as venue_core,
      (select pg_catalog.count(*) from sessions s
        where public.freshness_of(s.verified_at, 'venue_session') is distinct from 'fresh') as venue_session,
      (select pg_catalog.count(*) from fees f
        where public.freshness_of(f.verified_at, 'stall_fee') is distinct from 'fresh') as stall_fee,
      (select pg_catalog.count(*) from recruits r
        where public.freshness_of(r.verified_at, 'recruitment') is distinct from 'fresh') as recruitment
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
-- 權限：只給登入者執行（函式內再檢查 is_admin）；private 函式不對外
-- ---------------------------------------------------------------------
revoke execute on function private.create_staff_source(text, text) from public, anon, authenticated;
revoke execute on function public.admin_create_venue(jsonb, text, text) from public, anon;
revoke execute on function public.admin_dashboard_stats(text) from public, anon;
grant execute on function public.admin_create_venue(jsonb, text, text) to authenticated, service_role;
grant execute on function public.admin_dashboard_stats(text) to authenticated, service_role;
