-- =====================================================================
-- 攤販人生 P1 ‧ 20261201000003：匿名使用統計（埋點）與北極星（ADR-0008）
--
-- 資料表（全部在 private schema：PostgREST 不暴露、anon／authenticated 沒有任何權限、開 RLS 不寫政策）
--   private.analytics_events ：原始事件（保留 90 天）。不存使用者 id、IP、座標、搜尋字；
--                               venue_id 不加外鍵（不影響場地刪除，彙總時才 join）。
--   private.analytics_batches：批次去重（保留 48 小時）。event_count 是這批實際寫入筆數，
--                               全站天花板用它計數（不必為了計數在原始事件表多建 received_at 索引）。
--   private.analytics_weekly ：每週彙總（保留 400 天，供「去年同週」比較），不含 install_id。
--
-- 寫入只有一個入口：public.track_events（SECURITY DEFINER，**刻意公開**給 anon／authenticated）
--   1. 整批參數檢查，不合格整批拒收 PT400（用戶端丟棄不重試）：
--      batch_id／install_id 必填、platform ∈ ios／android／web、app_version 為 x.y.z 且 ≤ 20 字、
--      schema_version = 1、p_events 是陣列且 ≤ 50 筆、整批 ≤ 16 KB（16,384 bytes）。
--   2. 去重：同一 batch_id 第二次送來回 0（用戶端遇到 5xx／網路錯誤會用同一個 batch_id 重送）。
--   3. 逐筆白名單（事件名、屬性鍵、型別、列舉值、範圍；未知的鍵＝整筆略過），不合格的那一筆略過、其餘照寫。
--      座標、搜尋字、自由文字、聯絡資料、網址、裝置指紋一律不在白名單內 → 不可能被寫入。
--   4. 限流（先取 pg_advisory_xact_lock 再計數，併發不能一起超量）→ PT429（用戶端丟棄並暫停 10 分鐘）：
--        同一 install_id 每小時 ≤ 600 筆；全站每分鐘 ≤ 6,000 筆（安全天花板，不合格或空的批次也算 1 筆）。
--      門檻在 private.app_settings.analytics_limits（private.setting_int 讀取）。
--      另加資料量斷路器：private.analytics_events（含索引）超過 max_table_mb（預設 150 MB）就暫停收件（PT429）。
--      install_id 可以偽造，攻擊者在全站天花板下每小時可寫入約 87 MB，不到 6 小時就能塞滿免費方案的 500 MB；
--      斷路器讓最壞情況停在「統計暫停」，不會拖垮整個資料庫（ADR-0008「何時重新評估」的 100 MB 再加緩衝）。
--   5. occurred_at 夾在 [now() − 24 小時, now()]（用戶端時鐘可能錯，佇列只在記憶體，不該有更舊的事件）。
--   6. 不讀 auth.uid()／JWT、不讀請求標頭、不寫 IP（P1 埋點只用匿名安裝 ID）。
--
-- 彙總與清理（ADR-0008 §7）：
--   private.analytics_compute(from, to)：唯一的指標定義（北極星、WAU、轉換率、零結果率、W4 留存…），
--     三個計算視圖與週彙總都用它，避免兩份 SQL 算出不同的數字。週一律用台灣週界：
--     date_trunc('week', occurred_at at time zone 'Asia/Taipei')（台灣週一 00:00–07:59 在 UTC 還是週日）。
--   private.analytics_aggregate_week(週一)：把一週寫進 analytics_weekly（可重算）；同時寫入 5 週前分群的 W4。
--   private.analytics_maintenance(批量)：彙總最舊一個「已結束、未彙總、原始資料完整」的週，再清過期列；
--     三張表合計每次最多刪 5,000 筆（避免 WAL 暴增）。
--   排程：Supabase Cron（pg_cron）在免費方案能否使用待確認，所以本檔不建排程；改在 track_events 內
--     以 1/200 的機率順手執行一次（analytics_limits.cleanup_one_in）。日後確定可用 pg_cron 時，
--     以 SQL 排程每天 `select private.analytics_maintenance(null)` 即可（週一 01:10 台灣＝週日 17:10 UTC）。
--     順手執行失敗只記 WARNING（Postgres log），不影響事件寫入；未彙總的週在管理員週報顯示 is_final = false。
--
-- 讀取只給管理員（public.is_admin()，已含 MFA aal2；不符 PT403）：
--   admin_analytics_weekly(p_weeks ≤ 104)：已彙總的週＋未彙總的週即時計算。
--   admin_analytics_export(kind, from, to ≤ 120 天)：install_id 換成「每次匯出各自隨機 salt 的 md5 前 16 碼」，
--     不同次匯出的檔案無法互相對應同一支手機（給 metrics_calculator.py 交叉驗證用）。
--
-- 本檔只新增物件，不修改既有表；之後要改事件目錄 = 改 schema_version＋新 migration（ADR-0008 §2）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 設定
-- ---------------------------------------------------------------------
insert into private.app_settings (key, value) values
  ('analytics_limits',
   '{"per_install_per_hour":600,"global_per_minute":6000,"cleanup_one_in":200,"cleanup_max_rows":5000,"suspect_clicks_per_week":200,"max_table_mb":150}'::jsonb)
on conflict (key) do nothing;
comment on table private.app_settings is
  '系統設定（只能以 SQL 修改）：admin_require_mfa、submission_limits、county_interest_limits、report_limits、photo_limits、'
  'analytics_limits（per_install_per_hour／global_per_minute／cleanup_one_in／cleanup_max_rows／suspect_clicks_per_week／max_table_mb）';

-- ---------------------------------------------------------------------
-- 資料表
-- ---------------------------------------------------------------------
create table private.analytics_events (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  occurred_at timestamptz not null,
  install_id uuid not null,
  event text not null check (event in ('app_open', 'venue_viewed', 'outbound_click', 'find_filter_applied',
                                       'favorite_added', 'search_performed', 'report_opened')),
  venue_id uuid,
  props jsonb not null default '{}'::jsonb
    check (pg_catalog.jsonb_typeof(props) = 'object' and pg_catalog.pg_column_size(props) <= 512),
  platform text not null check (platform in ('ios', 'android', 'web')),
  app_version text not null check (app_version ~ '^\d{1,3}\.\d{1,3}\.\d{1,3}$'),
  schema_version smallint not null check (schema_version >= 1)
);
alter table private.analytics_events enable row level security;
comment on table private.analytics_events is
  '匿名使用事件（ADR-0008；保留 90 天）。只經 public.track_events 寫入；不含使用者 id、IP、座標、搜尋字';
create index analytics_events_occurred_at_idx on private.analytics_events (occurred_at);
create index analytics_events_install_received_idx on private.analytics_events (install_id, received_at);

create table private.analytics_batches (
  batch_id uuid primary key,
  received_at timestamptz not null default now(),
  event_count integer not null default 0 check (event_count between 0 and 50)
);
alter table private.analytics_batches enable row level security;
comment on table private.analytics_batches is
  '埋點批次去重（保留 48 小時）；event_count 供全站每分鐘天花板計數';
create index analytics_batches_received_at_idx on private.analytics_batches (received_at);

create table private.analytics_weekly (
  week_start date not null check (extract(isodow from week_start) = 1),
  metric text not null check (metric ~ '^[a-z][a-z0-9_]{0,39}$'),
  dim text not null default '' check (pg_catalog.char_length(dim) <= 40),
  value bigint not null check (value >= 0),
  computed_at timestamptz not null default now(),
  primary key (week_start, metric, dim)
);
alter table private.analytics_weekly enable row level security;
comment on table private.analytics_weekly is
  '埋點每週彙總（台灣週一起算；保留 400 天）；不含 install_id。metric = aggregated 是該週已彙總的標記（值＝事件數）';

-- ---------------------------------------------------------------------
-- 小工具：台灣週一、整數範圍、物件鍵白名單、uuid 字串
-- ---------------------------------------------------------------------
create or replace function private.analytics_week_of(p_ts timestamptz)
returns date
language sql
immutable
parallel safe
set search_path = ''
as $$
  select pg_catalog.date_trunc('week', p_ts at time zone 'Asia/Taipei')::date
$$;
comment on function private.analytics_week_of(timestamptz) is '時刻所在的台灣週一（不是 UTC 週界）';

create or replace function private.analytics_int_between(p_value jsonb, p_min int, p_max int)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  -- JSON 數字、整數、在範圍內（字串 "0"、1.5 都不算）。
  -- 用 CASE 保證先判斷型別再轉型：AND 不保證求值順序，字串轉 numeric 會直接丟錯。
  select case
           when pg_catalog.jsonb_typeof(p_value) = 'number'
             then p_value::numeric = pg_catalog.trunc(p_value::numeric) and p_value::numeric between p_min and p_max
           else false
         end
$$;

create or replace function private.analytics_keys_ok(p_obj jsonb, p_allowed text[], p_required text[])
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  -- 每個鍵都在白名單內，且必填鍵都在（CASE：不是物件就不呼叫 jsonb_object_keys，否則會丟錯）
  select case
           when pg_catalog.jsonb_typeof(p_obj) = 'object'
             then not exists (select 1 from pg_catalog.jsonb_object_keys(p_obj) k where k <> all (p_allowed))
                  and p_obj ?& p_required
           else false
         end
$$;

create or replace function private.analytics_is_uuid(p_value jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
           when pg_catalog.jsonb_typeof(p_value) = 'string'
             then (p_value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           else false
         end
$$;

-- ---------------------------------------------------------------------
-- 逐筆白名單（ADR-0008 §2、§3）：合格回傳 {event, occurred_at, venue_id, props}，不合格回傳 null
--   - 事件物件只能有 event、occurred_at、props 三個鍵
--   - occurred_at：ISO 8601 UTC（YYYY-MM-DDTHH:MM:SS[.ffffff]Z），夾在 [now() − 24h, now()]
--   - venue_id 從 props 抽出存成欄位；props 只留白名單屬性，且 ≤ 512 bytes
-- ---------------------------------------------------------------------
create or replace function private.analytics_clean_event(p_e jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_event text;
  v_ts timestamptz;
  v_props jsonb;
  v_filters jsonb;
  v_venue uuid;
begin
  if p_e is null or pg_catalog.jsonb_typeof(p_e) <> 'object'
     or not private.analytics_keys_ok(p_e, array['event', 'occurred_at', 'props'], array['event', 'occurred_at'])
     or pg_catalog.jsonb_typeof(p_e -> 'event') <> 'string'
     or pg_catalog.jsonb_typeof(p_e -> 'occurred_at') <> 'string'
     or (p_e ->> 'occurred_at') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$' then
    return null;
  end if;
  begin
    v_ts := (p_e ->> 'occurred_at')::timestamptz;
  exception when others then
    return null; -- 格式對但日期不存在（例：2026-13-45）
  end;
  v_ts := greatest(least(v_ts, now()), now() - interval '24 hours');

  v_event := p_e ->> 'event';
  v_props := coalesce(p_e -> 'props', '{}'::jsonb);
  if pg_catalog.jsonb_typeof(v_props) <> 'object' then
    return null;
  end if;

  case v_event
    when 'app_open' then
      if not private.analytics_keys_ok(v_props, array['first_open', 'id_rotated'], array['first_open', 'id_rotated'])
         or pg_catalog.jsonb_typeof(v_props -> 'first_open') <> 'boolean'
         or pg_catalog.jsonb_typeof(v_props -> 'id_rotated') <> 'boolean' then
        return null;
      end if;

    when 'venue_viewed' then
      if not private.analytics_keys_ok(v_props, array['venue_id', 'source'], array['venue_id', 'source'])
         or not private.analytics_is_uuid(v_props -> 'venue_id')
         or (v_props -> 'source') not in ('"map"', '"district_list"', '"find"', '"search"', '"favorites"', '"link"', '"other"') then
        return null;
      end if;

    when 'outbound_click' then
      if not private.analytics_keys_ok(v_props, array['venue_id', 'target_type', 'surface'],
                                       array['venue_id', 'target_type', 'surface'])
         or not private.analytics_is_uuid(v_props -> 'venue_id')
         or (v_props -> 'target_type') not in ('"contact_phone"', '"apply_url"', '"website"', '"navigate_apple"',
                                               '"navigate_google"', '"social"')
         or (v_props -> 'surface') not in ('"venue_detail"', '"venue_card"', '"map_callout"') then
        return null;
      end if;

    when 'find_filter_applied' then
      v_filters := v_props -> 'filters';
      if not private.analytics_keys_ok(v_props, array['filters', 'result_count_first_page', 'has_more'],
                                       array['filters', 'result_count_first_page', 'has_more'])
         or not private.analytics_keys_ok(v_filters,
              array['weekday', 'radius_km', 'max_daily_fee', 'goods', 'session_tiles', 'recruiting_only', 'include_unknown_legal'],
              array[]::text[])
         or not private.analytics_int_between(v_props -> 'result_count_first_page', 0, 20)
         or pg_catalog.jsonb_typeof(v_props -> 'has_more') <> 'boolean' then
        return null;
      end if;
      -- 每個篩選都只能是畫面上 chip 的值（radius_km 是選了哪個距離 chip，不是實際距離）
      if (v_filters ? 'weekday' and not (v_filters -> 'weekday' in ('null', '"today"')
                                          or private.analytics_int_between(v_filters -> 'weekday', 1, 7)))
         or (v_filters ? 'radius_km' and (v_filters -> 'radius_km') not in ('null', '5', '15', '30', '50'))
         or (v_filters ? 'max_daily_fee' and (v_filters -> 'max_daily_fee') not in ('null', '500', '1000', '2000'))
         or (v_filters ? 'recruiting_only' and pg_catalog.jsonb_typeof(v_filters -> 'recruiting_only') <> 'boolean')
         or (v_filters ? 'include_unknown_legal' and pg_catalog.jsonb_typeof(v_filters -> 'include_unknown_legal') <> 'boolean') then
        return null;
      end if;
      -- goods：第一層分類代碼（public.goods_categories 實際存在的），最多 10 個、不重複。
      -- 先確認是陣列、長度在上限內，才展開（分開寫 IF：AND 不保證求值順序，對非陣列展開會丟錯）
      if v_filters ? 'goods' then
        if pg_catalog.jsonb_typeof(v_filters -> 'goods') <> 'array' then
          return null;
        end if;
        if pg_catalog.jsonb_array_length(v_filters -> 'goods') > 10 then
          return null;
        end if;
        if exists (select 1
                   from pg_catalog.jsonb_array_elements(v_filters -> 'goods') g
                   where pg_catalog.jsonb_typeof(g) <> 'string'
                      or not exists (select 1 from public.goods_categories gc
                                     where gc.code = (g #>> '{}') and gc.parent_code is null))
           or (select pg_catalog.count(distinct g) <> pg_catalog.count(*)
               from pg_catalog.jsonb_array_elements(v_filters -> 'goods') g) then
          return null;
        end if;
      end if;
      -- session_tiles：最多 4 個、不重複
      if v_filters ? 'session_tiles' then
        if pg_catalog.jsonb_typeof(v_filters -> 'session_tiles') <> 'array' then
          return null;
        end if;
        if pg_catalog.jsonb_array_length(v_filters -> 'session_tiles') > 4 then
          return null;
        end if;
        if exists (select 1
                   from pg_catalog.jsonb_array_elements(v_filters -> 'session_tiles') t
                   where t not in ('"morning_market"', '"evening_market"', '"night_market"', '"other"'))
           or (select pg_catalog.count(distinct t) <> pg_catalog.count(*)
               from pg_catalog.jsonb_array_elements(v_filters -> 'session_tiles') t) then
          return null;
        end if;
      end if;

    when 'favorite_added' then
      if not private.analytics_keys_ok(v_props, array['venue_id'], array['venue_id'])
         or not private.analytics_is_uuid(v_props -> 'venue_id') then
        return null;
      end if;

    when 'search_performed' then
      -- 不收搜尋字與字數；truncated 只表示是否超過 100 字被截斷
      if not private.analytics_keys_ok(v_props, array['place_results', 'venue_results', 'selected', 'truncated'],
                                       array['place_results', 'venue_results', 'selected', 'truncated'])
         or not private.analytics_int_between(v_props -> 'place_results', 0, 50)
         or not private.analytics_int_between(v_props -> 'venue_results', 0, 20)
         or (v_props -> 'selected') not in ('"none"', '"county"', '"district"', '"venue"')
         or pg_catalog.jsonb_typeof(v_props -> 'truncated') <> 'boolean' then
        return null;
      end if;

    when 'report_opened' then
      if not private.analytics_keys_ok(v_props, array['venue_id', 'entry'], array['venue_id', 'entry'])
         or not ((v_props -> 'venue_id') = 'null'::jsonb or private.analytics_is_uuid(v_props -> 'venue_id'))
         or (v_props -> 'entry') not in ('"venue_detail"', '"submit_tab"') then
        return null;
      end if;

    else
      return null; -- 不在事件目錄內
  end case;

  if private.analytics_is_uuid(v_props -> 'venue_id') then
    v_venue := (v_props ->> 'venue_id')::uuid;
  end if;
  v_props := v_props - 'venue_id';
  if pg_catalog.pg_column_size(v_props) > 512 then
    return null;
  end if;
  return pg_catalog.jsonb_build_object('event', v_event, 'occurred_at', v_ts, 'venue_id', v_venue, 'props', v_props);
end
$$;
comment on function private.analytics_clean_event(jsonb) is
  '埋點逐筆白名單（ADR-0008 §2–§3）：合格回傳正規化後的事件，不合格回傳 null（整筆略過）';

-- ---------------------------------------------------------------------
-- 指標定義（唯一一份）：weeks in [p_from, p_to)（null = 不限），回傳 (week_start, metric, dim, value)
--   dim：'' = 全平台合計；ios／android／web = 分平台；outbound_clicks 的 dim = target_type
--   ns            ：北極星（有 outbound_click 且場地 is_demo = false 的不重複 install_id）
--   wau           ：有 app_open 的不重複 install_id
--   new_installs  ：first_open = true 的不重複 install_id
--   venue_viewers ：有 venue_viewed（非示意場地）的不重複 install_id（轉換率分母）
--   outbound_clicks：非示意場地的點擊次數（依 target_type）
--   find_applied／find_zero、search_performed／search_zero、report_opened、favorite_added：次數
--   ns_suspect    ：單週點擊 > suspect_clicks_per_week（預設 200）的 install_id 數（異常偵測，仍計入 ns）
--   w4_cohort／w4_retained：以首次開啟的台灣週分群；第 28–34 天（含）有 app_open 算留存；
--                   只輸出已結束的分群（分群週一 + 41 天 ≤ 台灣今天）
-- ---------------------------------------------------------------------
create or replace function private.analytics_compute(p_from date, p_to date)
returns table (week_start date, metric text, dim text, value bigint)
language sql
stable
set search_path = ''
as $$
  with bounds as (
    select case when p_from is null then '-infinity'::timestamptz
                else (p_from::timestamp at time zone 'Asia/Taipei') end as lo,
           case when p_to is null then 'infinity'::timestamptz
                else (p_to::timestamp at time zone 'Asia/Taipei') end as hi
  ),
  ev as (
    select e.install_id, e.event, e.venue_id, e.props, e.platform, private.analytics_week_of(e.occurred_at) as week_start
    from private.analytics_events e, bounds b
    where e.occurred_at >= b.lo and e.occurred_at < b.hi
  ),
  real_ev as (
    select ev.* from ev join public.venues v on v.id = ev.venue_id and v.is_demo = false
  ),
  w4_first as (
    select e.install_id, pg_catalog.min((e.occurred_at at time zone 'Asia/Taipei')::date) as cohort_date
    from private.analytics_events e, bounds b
    where e.event = 'app_open' and e.props @> '{"first_open": true}'
      and e.occurred_at >= b.lo and e.occurred_at < b.hi
    group by e.install_id
  ),
  w4 as (
    select pg_catalog.date_trunc('week', f.cohort_date::timestamp)::date as week_start,
           exists (select 1 from private.analytics_events a
                   where a.install_id = f.install_id and a.event = 'app_open'
                     and a.occurred_at >= ((f.cohort_date + 28)::timestamp at time zone 'Asia/Taipei')
                     and a.occurred_at < ((f.cohort_date + 35)::timestamp at time zone 'Asia/Taipei')) as retained
    from w4_first f
    where pg_catalog.date_trunc('week', f.cohort_date::timestamp)::date + 41 <= public.taipei_today()
  )
  select ev.week_start, 'wau', '', pg_catalog.count(distinct ev.install_id) from ev where ev.event = 'app_open' group by 1
  union all
  select ev.week_start, 'wau', ev.platform, pg_catalog.count(distinct ev.install_id) from ev where ev.event = 'app_open' group by 1, 3
  union all
  select ev.week_start, 'new_installs', '', pg_catalog.count(distinct ev.install_id)
  from ev where ev.event = 'app_open' and ev.props @> '{"first_open": true}' group by 1
  union all
  select r.week_start, 'ns', '', pg_catalog.count(distinct r.install_id) from real_ev r where r.event = 'outbound_click' group by 1
  union all
  select r.week_start, 'ns', r.platform, pg_catalog.count(distinct r.install_id)
  from real_ev r where r.event = 'outbound_click' group by 1, 3
  union all
  select r.week_start, 'outbound_clicks', r.props ->> 'target_type', pg_catalog.count(*)
  from real_ev r where r.event = 'outbound_click' group by 1, 3
  union all
  select s.week_start, 'ns_suspect', '', pg_catalog.count(*)
  from (select r.week_start, r.install_id from real_ev r where r.event = 'outbound_click'
        group by 1, 2
        having pg_catalog.count(*) > private.setting_int('analytics_limits', 'suspect_clicks_per_week', 200)) s
  group by 1
  union all
  select r.week_start, 'venue_viewers', '', pg_catalog.count(distinct r.install_id) from real_ev r where r.event = 'venue_viewed' group by 1
  union all
  select ev.week_start, 'find_applied', '', pg_catalog.count(*) from ev where ev.event = 'find_filter_applied' group by 1
  union all
  select ev.week_start, 'find_zero', '', pg_catalog.count(*)
  from ev where ev.event = 'find_filter_applied' and (ev.props ->> 'result_count_first_page')::int = 0 group by 1
  union all
  select ev.week_start, 'search_performed', '', pg_catalog.count(*) from ev where ev.event = 'search_performed' group by 1
  union all
  select ev.week_start, 'search_zero', '', pg_catalog.count(*)
  from ev
  where ev.event = 'search_performed'
    and (ev.props ->> 'place_results')::int + (ev.props ->> 'venue_results')::int = 0
  group by 1
  union all
  select ev.week_start, 'report_opened', '', pg_catalog.count(*) from ev where ev.event = 'report_opened' group by 1
  union all
  select ev.week_start, 'favorite_added', '', pg_catalog.count(*) from ev where ev.event = 'favorite_added' group by 1
  union all
  select w4.week_start, 'w4_cohort', '', pg_catalog.count(*) from w4 group by 1
  union all
  select w4.week_start, 'w4_retained', '', pg_catalog.count(*) filter (where w4.retained) from w4 group by 1
$$;
comment on function private.analytics_compute(date, date) is
  '埋點指標的唯一定義（ADR-0008 §1、§8）：台灣週界、示意場地不計；視圖與週彙總都用它';

-- 計算視圖（ADR-0008 §5；給 SQL 編輯器與管理員 RPC，不對 API 開放）
create view private.v_analytics_weekly_ns
with (security_invoker = true) as
  select c.week_start, c.dim as platform, c.value as ns
  from private.analytics_compute(null, null) c
  where c.metric = 'ns';
comment on view private.v_analytics_weekly_ns is '每週北極星（platform 空字串＝合計；台灣週一起算）';

create view private.v_analytics_weekly_funnel
with (security_invoker = true) as
  select x.week_start, x.wau, x.venue_viewers, x.ns,
         case when x.venue_viewers > 0 then pg_catalog.round(x.ns::numeric / x.venue_viewers, 4) end as conversion
  from (
    select c.week_start,
           coalesce(pg_catalog.max(c.value) filter (where c.metric = 'wau' and c.dim = ''), 0) as wau,
           coalesce(pg_catalog.max(c.value) filter (where c.metric = 'venue_viewers' and c.dim = ''), 0) as venue_viewers,
           coalesce(pg_catalog.max(c.value) filter (where c.metric = 'ns' and c.dim = ''), 0) as ns
    from private.analytics_compute(null, null) c
    group by c.week_start
  ) x;
comment on view private.v_analytics_weekly_funnel is
  '每週漏斗：WAU、場地頁安裝、北極星、場地頁 → 可行動轉換率（ns ÷ venue_viewers）';

create view private.v_analytics_weekly_zero_results
with (security_invoker = true) as
  select x.week_start, x.find_applied, x.find_zero,
         case when x.find_applied > 0 then pg_catalog.round(x.find_zero::numeric / x.find_applied, 4) end as find_zero_rate,
         x.search_performed, x.search_zero,
         case when x.search_performed > 0 then pg_catalog.round(x.search_zero::numeric / x.search_performed, 4) end as search_zero_rate
  from (
    select c.week_start,
           coalesce(pg_catalog.max(c.value) filter (where c.metric = 'find_applied'), 0) as find_applied,
           coalesce(pg_catalog.max(c.value) filter (where c.metric = 'find_zero'), 0) as find_zero,
           coalesce(pg_catalog.max(c.value) filter (where c.metric = 'search_performed'), 0) as search_performed,
           coalesce(pg_catalog.max(c.value) filter (where c.metric = 'search_zero'), 0) as search_zero
    from private.analytics_compute(null, null) c
    group by c.week_start
  ) x;
comment on view private.v_analytics_weekly_zero_results is '每週找攤位與搜尋的零結果率';

-- ---------------------------------------------------------------------
-- 週彙總：寫入 analytics_weekly（可重算：先刪該週非 W4 的列再寫）；同時寫入 5 週前分群的 W4
-- ---------------------------------------------------------------------
create or replace function private.analytics_aggregate_week(p_week date)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_events bigint;
begin
  if p_week is null or extract(isodow from p_week) <> 1 then
    raise exception '週起點必須是週一（收到 %）', p_week using errcode = '22023';
  end if;

  delete from private.analytics_weekly w where w.week_start = p_week and w.metric not like 'w4\_%';
  insert into private.analytics_weekly (week_start, metric, dim, value)
  select c.week_start, c.metric, c.dim, c.value
  from private.analytics_compute(p_week, p_week + 7) c
  where c.week_start = p_week and c.metric not like 'w4\_%';

  -- 分群週 p_week − 35 的第 28–34 天在 p_week 結束前都已過完
  insert into private.analytics_weekly (week_start, metric, dim, value)
  select c.week_start, c.metric, c.dim, c.value
  from private.analytics_compute(p_week - 35, p_week - 28) c
  where c.metric like 'w4\_%'
  on conflict (week_start, metric, dim) do update set value = excluded.value, computed_at = now();

  -- 完成標記（值＝該週事件數；沒有事件也寫 0，代表「已彙總」）
  select pg_catalog.count(*) into v_events
  from private.analytics_events e
  where e.occurred_at >= (p_week::timestamp at time zone 'Asia/Taipei')
    and e.occurred_at < ((p_week + 7)::timestamp at time zone 'Asia/Taipei');
  insert into private.analytics_weekly (week_start, metric, dim, value)
  values (p_week, 'aggregated', '', v_events)
  on conflict (week_start, metric, dim) do update set value = excluded.value, computed_at = now();
end
$$;
comment on function private.analytics_aggregate_week(date) is
  '把一個台灣週（週一）的指標寫進 analytics_weekly（可重算），並寫入 5 週前分群的 W4 留存';

-- ---------------------------------------------------------------------
-- 維護：彙總 1 週＋清理過期列（三張表合計每次最多 5,000 筆）
--   同時只會有一個在跑（try lock；搶不到就跳過，不排隊）。回傳 jsonb 摘要。
-- ---------------------------------------------------------------------
create or replace function private.analytics_maintenance(p_max_rows int default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_budget int := least(greatest(coalesce(p_max_rows,
                                          private.setting_int('analytics_limits', 'cleanup_max_rows', 5000)), 1), 5000);
  v_this_week date := private.analytics_week_of(now());
  v_oldest date;
  v_week date;
  v_del_events int := 0;
  v_del_batches int := 0;
  v_del_weekly int := 0;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('vl_analytics_maintenance', 0)) then
    return pg_catalog.jsonb_build_object('skipped', true);
  end if;

  -- 1. 彙總：最舊一個「已結束、還沒彙總」的週。最多往前 11 週（第 77 天）：再舊的週可能已有原始事件超過 90 天被清掉，
  --    彙總出來會偏低，寧可不寫。從第一筆事件的那一週開始，上線前的週不寫 0。
  select private.analytics_week_of(pg_catalog.min(e.occurred_at)) into v_oldest from private.analytics_events e;
  if v_oldest is not null then
    select g.d::date into v_week
    from pg_catalog.generate_series(greatest(v_oldest, v_this_week - 77)::timestamp,
                                    (v_this_week - 7)::timestamp, interval '7 days') as g(d)
    where not exists (select 1 from private.analytics_weekly w
                      where w.week_start = g.d::date and w.metric = 'aggregated' and w.dim = '')
    order by g.d
    limit 1;
    if v_week is not null then
      perform private.analytics_aggregate_week(v_week);
    end if;
  end if;

  -- 2. 清理（先原始事件，再去重紀錄，最後週彙總；共用同一個額度）
  with d as (
    delete from private.analytics_events e
    where e.id in (select x.id from private.analytics_events x
                   where x.occurred_at < now() - interval '90 days'
                   order by x.occurred_at
                   limit v_budget)
    returning 1
  )
  select pg_catalog.count(*) into v_del_events from d;
  v_budget := v_budget - v_del_events;

  if v_budget > 0 then
    with d as (
      delete from private.analytics_batches b
      where b.batch_id in (select x.batch_id from private.analytics_batches x
                           where x.received_at < now() - interval '48 hours'
                           order by x.received_at
                           limit v_budget)
      returning 1
    )
    select pg_catalog.count(*) into v_del_batches from d;
    v_budget := v_budget - v_del_batches;
  end if;

  if v_budget > 0 then
    with d as (
      delete from private.analytics_weekly w
      where (w.week_start, w.metric, w.dim) in (select x.week_start, x.metric, x.dim from private.analytics_weekly x
                                                where x.week_start < public.taipei_today() - 400
                                                order by x.week_start
                                                limit v_budget)
      returning 1
    )
    select pg_catalog.count(*) into v_del_weekly from d;
  end if;

  return pg_catalog.jsonb_build_object(
    'aggregated_week', v_week,
    'deleted_events', v_del_events,
    'deleted_batches', v_del_batches,
    'deleted_weekly', v_del_weekly);
end
$$;
comment on function private.analytics_maintenance(int) is
  '埋點維護：彙總最舊一個已結束未彙總的週＋清理（原始 90 天、去重 48 小時、週彙總 400 天；合計每次最多 5,000 筆）';

-- ---------------------------------------------------------------------
-- public.track_events：唯一的寫入入口（刻意公開給 anon／authenticated）
-- ---------------------------------------------------------------------
create or replace function public.track_events(
  p_batch_id uuid,
  p_install_id uuid,
  p_platform text,
  p_app_version text,
  p_schema_version smallint,
  p_events jsonb
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count int;
  v_clean jsonb;
  v_valid jsonb := '[]'::jsonb;
  v_n int := 0;
  v_used bigint;
  v_per_install int := private.setting_int('analytics_limits', 'per_install_per_hour', 600);
  v_global int := private.setting_int('analytics_limits', 'global_per_minute', 6000);
  v_one_in int := private.setting_int('analytics_limits', 'cleanup_one_in', 200);
  v_max_mb int := private.setting_int('analytics_limits', 'max_table_mb', 150);
  v_e jsonb;
begin
  -- 1. 整批參數（PT400：用戶端丟棄這批，不重試）
  if p_batch_id is null or p_install_id is null then
    raise exception 'batch_id 與 install_id 必填' using errcode = 'PT400';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android', 'web') then
    raise exception 'platform 只能是 ios、android、web' using errcode = 'PT400';
  end if;
  if p_app_version is null or pg_catalog.char_length(p_app_version) > 20
     or p_app_version !~ '^\d{1,3}\.\d{1,3}\.\d{1,3}$' then
    raise exception 'app_version 必須是 x.y.z（最多 20 字）' using errcode = 'PT400';
  end if;
  if p_schema_version is distinct from 1::smallint then
    raise exception '不支援的 schema_version：%', p_schema_version using errcode = 'PT400';
  end if;
  if p_events is null or pg_catalog.jsonb_typeof(p_events) <> 'array' then
    raise exception 'p_events 必須是陣列' using errcode = 'PT400';
  end if;
  if pg_catalog.octet_length(p_events::text) > 16384 then
    raise exception '一批最多 16 KB' using errcode = 'PT400';
  end if;
  v_count := pg_catalog.jsonb_array_length(p_events);
  if v_count > 50 then
    raise exception '一批最多 50 筆（收到 % 筆）', v_count using errcode = 'PT400';
  end if;
  if v_count = 0 then
    return 0;
  end if;
  -- 資料量斷路器（見檔頭）：只看檔案大小，幾乎不花時間
  if pg_catalog.pg_total_relation_size('private.analytics_events'::regclass) > v_max_mb::bigint * 1024 * 1024 then
    raise exception '使用統計暫停收件：資料量已達上限（% MB）', v_max_mb using errcode = 'PT429';
  end if;

  -- 2. 順手維護（沒有 pg_cron 時的後備）：失敗只記 WARNING，不影響這次寫入
  if pg_catalog.random() * v_one_in < 1 then
    begin
      perform private.analytics_maintenance(null);
    exception when others then
      raise warning 'analytics_maintenance 失敗（%）：%', sqlstate, sqlerrm;
    end;
  end if;

  -- 3. 去重：同一批第二次送來回 0
  insert into private.analytics_batches (batch_id) values (p_batch_id) on conflict (batch_id) do nothing;
  if not found then
    return 0;
  end if;

  -- 4. 逐筆白名單：不合格的那一筆略過
  for v_e in select x.value from pg_catalog.jsonb_array_elements(p_events) as x loop
    v_clean := private.analytics_clean_event(v_e);
    if v_clean is not null then
      v_valid := v_valid || pg_catalog.jsonb_build_array(v_clean);
      v_n := v_n + 1;
    end if;
  end loop;

  -- 5. 限流：先取 advisory lock 再計數（同一安裝 → 全站，順序固定避免死結）
  if v_n > 0 then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_analytics:' || p_install_id::text, 0));
    select pg_catalog.count(*) into v_used
    from private.analytics_events e
    where e.install_id = p_install_id and e.received_at > now() - interval '1 hour';
    if v_used + v_n > v_per_install then
      raise exception '使用統計送太多：同一安裝每小時最多 % 筆', v_per_install using errcode = 'PT429';
    end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_analytics_global', 0));
  select coalesce(pg_catalog.sum(greatest(b.event_count, 1)), 0) into v_used
  from private.analytics_batches b
  where b.received_at > now() - interval '1 minute' and b.batch_id <> p_batch_id;
  if v_used + greatest(v_n, 1) > v_global then
    raise exception '使用統計暫停收件：全站每分鐘最多 % 筆', v_global using errcode = 'PT429';
  end if;

  if v_n = 0 then
    return 0;
  end if;

  -- 6. 寫入（批次參數套到每一筆）
  insert into private.analytics_events (occurred_at, install_id, event, venue_id, props, platform, app_version, schema_version)
  select (x.value ->> 'occurred_at')::timestamptz,
         p_install_id,
         x.value ->> 'event',
         (x.value ->> 'venue_id')::uuid,
         x.value -> 'props',
         p_platform,
         p_app_version,
         p_schema_version
  from pg_catalog.jsonb_array_elements(v_valid) as x;
  update private.analytics_batches b set event_count = v_n where b.batch_id = p_batch_id;
  return v_n;
end
$$;
comment on function public.track_events(uuid, uuid, text, text, smallint, jsonb) is
  '匿名使用統計寫入（ADR-0008 §5）。刻意公開給 anon／authenticated：整批上限 50 筆／16 KB（PT400）、batch_id 去重、'
  '逐筆白名單（不合格的那一筆略過）、同一安裝每小時 600 筆與全站每分鐘 6,000 筆（PT429，先取 advisory lock）；'
  '不讀 JWT 身分、不存 IP。回傳實際寫入筆數';

-- ---------------------------------------------------------------------
-- 管理員讀取
-- ---------------------------------------------------------------------
create or replace function public.admin_analytics_weekly(p_weeks int default 12)
returns table (week_start date, metric text, dim text, value bigint, is_final boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_this_week date := private.analytics_week_of(now());
  v_from date;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成雙重驗證）' using errcode = 'PT403';
  end if;
  if p_weeks is null or p_weeks < 1 or p_weeks > 104 then
    raise exception 'p_weeks 必須在 1 到 104 之間' using errcode = 'PT400';
  end if;
  v_from := v_this_week - 7 * p_weeks;

  return query
    -- 已彙總的週（含之後補寫的 W4）
    select w.week_start, w.metric, w.dim, w.value, true
    from private.analytics_weekly w
    where w.week_start >= v_from
      and w.metric <> 'aggregated'
    union all
    -- 還沒彙總的週（本週、排程還沒跑到的週）：即時計算，原始資料只有 90 天，最多往前 11 週
    select c.week_start, c.metric, c.dim, c.value, false
    from private.analytics_compute(greatest(v_from, v_this_week - 77), v_this_week + 7) c
    where c.week_start >= v_from
      and not exists (select 1 from private.analytics_weekly w
                      where w.week_start = c.week_start and w.metric = 'aggregated' and w.dim = '')
    order by 1 desc, 2, 3;
end
$$;
comment on function public.admin_analytics_weekly(int) is
  '管理員週報（ADR-0008）：最近 p_weeks 週（≤ 104）＋本週；is_final = false 表示即時計算（尚未彙總）。需 is_admin()（aal2）';

create or replace function public.admin_analytics_export(p_kind text, p_from date, p_to date)
returns table (user_id text, stage text, cohort_date date, activity_date date)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- 每次匯出各自的隨機 salt：不同次匯出的 user_id 無法互相對應
  v_salt text := pg_catalog.gen_random_uuid()::text;
  v_lo timestamptz;
  v_hi timestamptz;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成雙重驗證）' using errcode = 'PT403';
  end if;
  if p_kind is null or p_kind not in ('funnel', 'retention') then
    raise exception 'p_kind 只能是 funnel 或 retention' using errcode = 'PT400';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 120 then
    raise exception '日期區間必須是 p_from ≤ p_to 且不超過 120 天' using errcode = 'PT400';
  end if;
  -- 台灣日期 [p_from, p_to]（含）
  v_lo := p_from::timestamp at time zone 'Asia/Taipei';
  v_hi := (p_to + 1)::timestamp at time zone 'Asia/Taipei';

  if p_kind = 'funnel' then
    -- user_id,stage：app_open／venue_viewed／outbound_click（場地事件只算非示意場地，與北極星相同）
    return query
      select distinct pg_catalog.left(pg_catalog.md5(e.install_id::text || v_salt), 16), e.event, null::date, null::date
      from private.analytics_events e
      left join public.venues v on v.id = e.venue_id
      where e.occurred_at >= v_lo and e.occurred_at < v_hi
        and (e.event = 'app_open'
             or (e.event in ('venue_viewed', 'outbound_click') and v.is_demo = false))
      order by 2, 1;
  else
    -- user_id,cohort_date,activity_date：cohort_date = first_open 的台灣日期；activity_date = 每次 app_open 的台灣日期
    return query
      with opens as (
        select e.install_id, (e.occurred_at at time zone 'Asia/Taipei')::date as d,
               e.props @> '{"first_open": true}' as first_open
        from private.analytics_events e
        where e.event = 'app_open' and e.occurred_at >= v_lo and e.occurred_at < v_hi
      ),
      cohorts as (
        select o.install_id, pg_catalog.min(o.d) as cohort_date from opens o where o.first_open group by o.install_id
      )
      select distinct pg_catalog.left(pg_catalog.md5(c.install_id::text || v_salt), 16), null::text, c.cohort_date, o.d
      from cohorts c
      join opens o on o.install_id = c.install_id and o.d >= c.cohort_date
      order by 1, 4;
  end if;
end
$$;
comment on function public.admin_analytics_export(text, date, date) is
  '管理員匯出（ADR-0008 §8，給 metrics_calculator.py 交叉驗證）：funnel → user_id,stage；retention → user_id,cohort_date,activity_date。'
  'user_id = 每次匯出隨機 salt 的 md5 前 16 碼；區間 ≤ 120 天（台灣日期，含頭尾）。需 is_admin()（aal2）';

-- ---------------------------------------------------------------------
-- 權限（比照 20261130000012_grants.sql：private 全部收回；公開 RPC 逐一授權）
-- ---------------------------------------------------------------------
revoke all on table private.analytics_events, private.analytics_batches, private.analytics_weekly
  from public, anon, authenticated;
revoke all on table private.v_analytics_weekly_ns, private.v_analytics_weekly_funnel, private.v_analytics_weekly_zero_results
  from public, anon, authenticated;
revoke all on all sequences in schema private from public, anon, authenticated;

revoke execute on function
  private.analytics_week_of(timestamptz),
  private.analytics_int_between(jsonb, int, int),
  private.analytics_keys_ok(jsonb, text[], text[]),
  private.analytics_is_uuid(jsonb),
  private.analytics_clean_event(jsonb),
  private.analytics_compute(date, date),
  private.analytics_aggregate_week(date),
  private.analytics_maintenance(int)
from public, anon, authenticated;

-- 刻意公開：匿名使用統計的唯一寫入入口（驗證與限流都在函式內）
revoke execute on function public.track_events(uuid, uuid, text, text, smallint, jsonb) from public;
grant execute on function public.track_events(uuid, uuid, text, text, smallint, jsonb) to anon, authenticated, service_role;

-- 管理員讀取：anon 不可執行；authenticated 可呼叫，函式內再檢查 is_admin()（aal2）
revoke execute on function public.admin_analytics_weekly(int) from public, anon;
revoke execute on function public.admin_analytics_export(text, date, date) from public, anon;
grant execute on function public.admin_analytics_weekly(int) to authenticated, service_role;
grant execute on function public.admin_analytics_export(text, date, date) to authenticated, service_role;
