-- =====================================================================
-- 攤販人生 P1 ‧ 20261226000001：營業日多一種「未提供」（APP_SPEC §4.1–§4.5、ADR-0017 補充三十八）
--   - 為什麼：公開的 1,153 個場地裡 651 個沒有營業時段，早市、黃昏市場、夜市的分類裡完全沒有它們——連瑞豐夜市、
--     虎尾夜市都不在「夜市」裡。官方名冊或名稱其實寫了是哪一種市場，只是沒寫哪幾天、幾點；以前營業日一定要填，
--     填「每天」或「06:00–12:00」都是猜的，所以整筆不寫。
--   - 怎麼修：
--     1. public.is_valid_recurrence 多收一種 {"kind":"unknown"}（只有 kind，不能帶其他鍵）：知道是哪一種市場、
--        不知道哪幾天營業。不用「不定期」代替：那是「有固定的說法、但不是每週同一天」，意思不同。
--     2. v_county_venue_counts 最後加 open_days_venue_count：知道營業日的場地數（每週、每天、農曆固定日、不定期都算，
--        只有「未提供」的不算）。找攤位用星期篩選時，App 要說這個範圍還差幾個；session_venue_count 從現在起
--        也包含只知道類型的場地，拿它算會少算。
--   - 其他函式不用改，行為剛好是要的：
--     · find_venues 的星期條件只比 weekly／daily → 用星期篩選時不列；時段條件照樣列；weekdays 是空的
--     · venue_operating_days_per_month 只算 weekly／daily／lunar_monthly → 月租不換算成每營業日，不會拿猜的天數去除
--     · private.normalize_recurrence 不認得的種類原樣傳回 → 重複檢查照樣比得到
--     · 卡片的 session_types、各區各時段件數（v_district_venue_counts）只看類型 → 算得進分類磚
--   - private.check_submission_patch（投稿，P1b 才開放）用同一支函式檢查，也會收；它的錯誤訊息還只列四種，開放投稿時再改。
--   - 相容：create or replace view 只能在最後加欄位，既有欄位不變。App 看得懂新種類之後才寫入這種時段：
--     舊版 App 把不認得的種類當成「不定期」顯示。
--   - 不改資料表、不改資料；CHECK 只會變寬，現有的列都還是合法。
-- =====================================================================

-- ---------------------------------------------------------------------
-- is_valid_recurrence：營業規則 jsonb 驗證（venue_sessions.recurrence 的 CHECK）
--   允許五種格式（不得有其他鍵）：
--     {"kind":"weekly","byday":[1..7]}          ISO 星期：1=週一 … 7=週日，至少 1 個、不重複
--     {"kind":"daily"} 或 {"kind":"daily","except_byday":[1]}   except_byday 可為空陣列，不得 7 天全排除
--     {"kind":"lunar_monthly","days":[1,15]}    農曆日 1..30，至少 1 個、不重複
--     {"kind":"irregular","note":"..."}         note 為非空字串
--     {"kind":"unknown"}                        知道是哪一種市場、不知道哪幾天營業（說明寫在 venue_sessions.note）
-- ---------------------------------------------------------------------
create or replace function public.is_valid_recurrence(p_rule jsonb)
returns boolean
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_kind text;
  v_keys text[];
  v_arr jsonb;
  v_lo int := 1;
  v_hi int := 7;
  v_allow_empty boolean := false;
  v_elem jsonb;
  v_num numeric;
  v_seen numeric[] := '{}';
begin
  if p_rule is null or pg_catalog.jsonb_typeof(p_rule) <> 'object' then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(p_rule -> 'kind') is distinct from 'string' then
    return false;
  end if;
  v_kind := p_rule ->> 'kind';
  select pg_catalog.array_agg(k order by k) into v_keys from pg_catalog.jsonb_object_keys(p_rule) as k;

  if v_kind = 'weekly' then
    if v_keys <> array['byday', 'kind'] then return false; end if;
    v_arr := p_rule -> 'byday';
  elsif v_kind = 'daily' then
    if v_keys = array['kind'] then return true; end if;
    if v_keys <> array['except_byday', 'kind'] then return false; end if;
    v_arr := p_rule -> 'except_byday';
    v_allow_empty := true;
    if pg_catalog.jsonb_typeof(v_arr) = 'array' and pg_catalog.jsonb_array_length(v_arr) >= 7 then
      return false;  -- 7 天全排除等於沒有營業
    end if;
  elsif v_kind = 'lunar_monthly' then
    if v_keys <> array['days', 'kind'] then return false; end if;
    v_arr := p_rule -> 'days';
    v_hi := 30;
  elsif v_kind = 'irregular' then
    return v_keys = array['kind', 'note']
       and pg_catalog.jsonb_typeof(p_rule -> 'note') = 'string'
       and pg_catalog.length(pg_catalog.btrim(p_rule ->> 'note')) > 0;
  elsif v_kind = 'unknown' then
    return v_keys = array['kind'];
  else
    return false;
  end if;

  -- 檢查整數集合：型別為整數、在範圍內、不重複
  if v_arr is null or pg_catalog.jsonb_typeof(v_arr) <> 'array' then
    return false;
  end if;
  if pg_catalog.jsonb_array_length(v_arr) = 0 then
    return v_allow_empty;
  end if;
  for v_elem in select e from pg_catalog.jsonb_array_elements(v_arr) as e loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'number' then
      return false;
    end if;
    v_num := (v_elem #>> '{}')::numeric;
    if v_num <> pg_catalog.trunc(v_num) or v_num < v_lo or v_num > v_hi or v_num = any (v_seen) then
      return false;
    end if;
    v_seen := v_seen || v_num;
  end loop;
  return true;
end
$$;
comment on function public.is_valid_recurrence(jsonb) is
  '驗證營業規則 jsonb：weekly(byday) / daily(except_byday) / lunar_monthly(days) / irregular(note) / unknown（營業日未提供）';

-- ---------------------------------------------------------------------
-- v_county_venue_counts：最後加 open_days_venue_count
--   條件和其他幾個一樣（未刪除，沒有結束日或 upper(valid_during) > taipei_today()；還沒開始的也算）。
--   一個場地有兩個時段、其中一個知道營業日就算知道：用星期篩選時它會出現。
-- ---------------------------------------------------------------------
create or replace view public.v_county_venue_counts
with (security_invoker = true)
as
select
  c.code as county_code,
  pg_catalog.count(v.id)::int as venue_count,
  (pg_catalog.count(v.id) filter (where s.has_session))::int as session_venue_count,
  (pg_catalog.count(v.id) filter (where x.has_fee_plan))::int as fee_venue_count,
  (pg_catalog.count(v.id) filter (where x.has_goods))::int as goods_venue_count,
  (pg_catalog.count(v.id) filter (where s.has_open_days))::int as open_days_venue_count
from public.counties c
left join public.districts d on d.county_code = c.code
left join public.venues v
  on v.district_code = d.code
 and v.deleted_at is null
 and v.status = 'published'
left join lateral (
  select
    pg_catalog.count(*) > 0 as has_session,
    pg_catalog.bool_or(t.recurrence ->> 'kind' <> 'unknown') as has_open_days
  from public.venue_sessions t
  where t.venue_id = v.id
    and t.deleted_at is null
    and (upper_inf(t.valid_during) or upper(t.valid_during) > public.taipei_today())
) s on v.id is not null
left join lateral (
  select
    exists (
      select 1 from public.stall_fee_plans fp
      where fp.venue_id = v.id
        and fp.deleted_at is null
        and (upper_inf(fp.valid_during) or upper(fp.valid_during) > public.taipei_today())
    ) as has_fee_plan,
    exists (
      select 1 from public.venue_goods vg
      where vg.venue_id = v.id
    ) as has_goods
) x on v.id is not null
group by c.code;

comment on view public.v_county_venue_counts is
  '各縣市 published 場地總數（每個縣市一列，0 也列出；security_invoker）＋其中有營業時段／攤位費方案／可擺類別／營業日資料的場地數';
comment on column public.v_county_venue_counts.session_venue_count is
  '有任一營業時段（目前有效或還沒開始；只知道類型、營業日未提供的也算）的 published 場地數，一個場地只算一次；'
  'venue_count 減掉它＝用時段類型篩選時一定不會出現的。用星期篩選要看 open_days_venue_count';
comment on column public.v_county_venue_counts.open_days_venue_count is
  '有任一知道營業日的時段（recurrence 的 kind 不是 unknown）的 published 場地數；venue_count 減掉它＝用星期篩選時，'
  '因為沒有營業日資料而不會出現的（農曆、不定期的另外說明：它們有資料，只是沒辦法用星期比）';
comment on column public.v_district_venue_totals.session_venue_count is
  '有任一營業時段（目前有效或還沒開始；只知道類型的也算）的 published 場地數，一個場地只算一次；'
  'venue_count 減掉它＝四個分類磚都沒算到、還不知道是哪一類的場地';
