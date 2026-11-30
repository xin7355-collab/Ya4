-- =====================================================================
-- 攤販人生 P1 ‧ 001：擴充套件與共用函式
--
-- 規範（全部 migration 共用）：
--   - PostGIS / pg_trgm / btree_gist 安裝於 extensions schema（Supabase 慣例），
--     SQL 內一律以 extensions.* 前綴呼叫（search_path 可能不含 extensions）。
--   - SECURITY DEFINER 函式一律 `set search_path = ''` 並完整限定所有物件名稱。
--   - 內部函式（trigger、通用寫入）與內部表（角色、稽核、匯入 staging、行政區邊界、設定）
--     放在 private schema：PostgREST 不會對外公開，anon / authenticated 沒有任何權限。
--   - 本檔一經合併進主線不得修改，只能新增 migration。
-- =====================================================================

create extension if not exists postgis with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists btree_gist with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon, authenticated;
comment on schema private is
  '攤販人生內部 schema（trigger/工具函式、角色、稽核、匯入 staging、行政區邊界、系統設定）；'
  '不對 anon/authenticated 開放，只能經 SECURITY DEFINER RPC 或 SQL 存取';

-- ---------------------------------------------------------------------
-- 台灣當地日期（Supabase 伺服器時區為 UTC，「今天」一律以 Asia/Taipei 計）
-- ---------------------------------------------------------------------
create or replace function public.taipei_today()
returns date
language sql
stable
parallel safe
set search_path = ''
as $$
  select (pg_catalog.now() at time zone 'Asia/Taipei')::date
$$;
comment on function public.taipei_today() is '台灣當地（Asia/Taipei）今天日期';

-- ---------------------------------------------------------------------
-- normalize_zh：搜尋正規化（必須與前端 src/lib/normalizeZh.ts 規則一致）
--   1. Unicode NFKC（全形英數/標點 → 半形，全形空白 → 半形空白）
--   2. lower()
--   3. 異體字：臺→台、峯→峰、舘→館
--   4. 移除空白與常見標點：
--      空白 · ・ ‧ . , 。 、 ; : ! ? ' " ‘ ’ “ ” 「 」 『 』 ( ) [ ] 【 】 〔 〕 < > 《 》 〈 〉
--      - – — _ ~ 〜 / \ |
--   NULL 輸入回傳 NULL（STRICT）。
--   輸入上限 10,000 字（超過 → 22023）：本函式也是 anon 可直接呼叫的 RPC，
--   不設上限時數 MB 的輸入可讓單一請求耗用數秒 CPU（安全審查 #8）。正常用途（名稱 ≤ 100、
--   搜尋字 ≤ 100、別名、地址）遠低於此上限。plpgsql 版本（會快取正規表示式）實測比 SQL 版本快。
-- ---------------------------------------------------------------------
create or replace function public.normalize_zh(p_text text)
returns text
language plpgsql
immutable
strict
parallel safe
set search_path = ''
as $$
begin
  if pg_catalog.char_length(p_text) > 10000 then
    raise exception 'normalize_zh 輸入過長（上限 10,000 字，收到 % 字）', pg_catalog.char_length(p_text)
      using errcode = '22023';
  end if;
  return pg_catalog.regexp_replace(
           pg_catalog.translate(pg_catalog.lower(normalize(p_text, NFKC)), '臺峯舘', '台峰館'),
           '[[:space:]·・‧.,。、;:!?''"‘’“”「」『』()\[\]【】〔〕<>《》〈〉\-–—_~〜/\\|]+',
           '',
           'g');
end
$$;
comment on function public.normalize_zh(text) is
  '搜尋正規化：NFKC → lower → 臺峯舘→台峰館 → 去空白與常見標點（與前端 normalizeZh 一致）；輸入上限 10,000 字';

-- ---------------------------------------------------------------------
-- gen_short_id：8 碼短代碼（分享連結用），排除易混淆字元 0 1 i l o
-- ---------------------------------------------------------------------
create or replace function public.gen_short_id()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := '23456789abcdefghjkmnpqrstuvwxyz';
  v_bytes bytea := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
  v_out text := '';
  i int;
begin
  -- 取 uuid v4 的隨機位元組（避開第 6、8 位元組的版本/變體位元）
  foreach i in array array[0, 1, 2, 3, 4, 9, 10, 11] loop
    v_out := v_out || pg_catalog.substr(v_alphabet, (pg_catalog.get_byte(v_bytes, i) % 31) + 1, 1);
  end loop;
  return v_out;
end
$$;
comment on function public.gen_short_id() is '產生 8 碼短代碼（字元集 23456789abcdefghjkmnpqrstuvwxyz）';

-- ---------------------------------------------------------------------
-- is_valid_recurrence：營業規則 jsonb 驗證（venue_sessions.recurrence 的 CHECK）
--   允許四種格式（不得有其他鍵）：
--     {"kind":"weekly","byday":[1..7]}          ISO 星期：1=週一 … 7=週日，至少 1 個、不重複
--     {"kind":"daily"} 或 {"kind":"daily","except_byday":[1]}   except_byday 可為空陣列，不得 7 天全排除
--     {"kind":"lunar_monthly","days":[1,15]}    農曆日 1..30，至少 1 個、不重複
--     {"kind":"irregular","note":"..."}         note 為非空字串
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
  '驗證營業規則 jsonb：weekly(byday) / daily(except_byday) / lunar_monthly(days) / irregular(note)';

-- ---------------------------------------------------------------------
-- 共用 trigger：updated_at（無版本欄位的表）
-- ---------------------------------------------------------------------
create or replace function private.tg_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end
$$;

-- ---------------------------------------------------------------------
-- 共用 trigger：可編輯實體的 version + updated_at
--   - INSERT：version 固定為 1
--   - UPDATE：內容（不含 version/updated_at/created_by）有變更才 version+1、更新 updated_at；
--             無實際變更時維持原值（避免無意義的版本跳號）。呼叫端無法自行竄改 version。
--             created_by 是內部追蹤欄位：delete_my_account 清除它時不應讓待審投稿的 base_version 失效。
-- ---------------------------------------------------------------------
create or replace function private.tg_bump_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.updated_at := coalesce(new.updated_at, pg_catalog.now());
    return new;
  end if;
  if (pg_catalog.to_jsonb(new) - array['version', 'updated_at', 'created_by'])
     = (pg_catalog.to_jsonb(old) - array['version', 'updated_at', 'created_by']) then
    new.version := old.version;
    new.updated_at := old.updated_at;
  else
    new.version := old.version + 1;
    new.updated_at := pg_catalog.now();
  end if;
  return new;
end
$$;

revoke execute on function private.tg_set_updated_at() from public;
revoke execute on function private.tg_bump_version() from public;
