-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000003：場地電話（場地頁「打電話」，APP_SPEC §4.4；ADR-0014 補充十六）
--   - 為什麼：攤販要問攤位、問招商，最直接的是打給管理或主辦單位。venues.contact_phone 欄位一開始就有
--     （20261130000005，anon 可讀、v_venue_cards 有輸出），但沒有任何 App 畫面能填，
--     「修改基本資料」（20261203000010）也寫著「電話不收」。
--     那句話的依據是 CLAUDE.md §8「不存自然人攤商的電話」——指的是個人攤商；管理或主辦單位公開的電話不在此限
--     （APP_SPEC 的場地欄位本來就寫「contact_phone 只有組織市話或官方窗口」）。這支 migration 開放管理員填單位電話，
--     手機號碼照收（不少市場自治會公開的就是手機），App 會提醒「要是單位公開的電話」。
--   - 規則：private.parse_contact_phone，與 App 的 src/lib/contactPhone.ts 完全相同（共用測試案例
--     src/lib/__tests__/fixtures/phone_cases.json，jest 與 supabase/tests/66_contact_phone.sql 都跑）：
--     只收一支、國內寫法、從區碼寫起，分機寫在後面（#、轉、分機、ext 都認得）；存成統一寫法
--     （04-2222-3333、0912-345-678、04-2222-3333 轉 123）。看不懂 → 中文訊息（private.contact_phone_message）。
--     為什麼不是自由文字：場地頁的按鈕要撥得出去（tel: 只能放數字），而且只能撥一支。
--   - 寫入時一律整理（trigger t15_contact_phone，BEFORE INSERT／UPDATE OF contact_phone）：不管從哪條路寫進來
--     （下面的 App RPC、admin_upsert_venue、CSV 匯入、投稿核准），存進去的都是統一寫法，看不懂的寫不進去（22023）。
--     只在電話有變時檢查：這支 migration 之前存進去的舊值（目前沒有任何畫面寫過）改別的欄位時不會被擋；
--     App 解析不了舊值就不顯示按鈕，管理頁標出來讓管理員改。
--     SECURITY DEFINER（同 t10_assign_district）：管理員經 API 直接寫 venues 時，呼叫者沒有 private 的權限。
--   - App RPC 接上電話（create or replace，簽章不變，保留原本的 execute 授權）：
--     · admin_create_venue：p_venue 多收一個選填的 contact_phone（文字或 null），看不懂 → PT400。
--     · admin_update_venue：七個必填鍵不變，另外多收一個選填的 contact_phone。沒送＝不改電話（舊版 App 只送七個鍵，
--       不會因此清掉電話）；送 null 或空字串＝清空。改電話跟改其他欄位一樣要選確認方式、會換掉來源與確認時間。
--       「內容和原本一樣」的比較包含電話（舊值整理成統一寫法再比）。回傳多一個 contact_phone。
--     · admin_fix_venue_typo：不能改電話（改電話是實質變更，要選確認方式），只在回傳多一個 contact_phone
--       （App 用同一個解析讀兩支 RPC 的結果）。函式內容其餘與 20261203000011 相同。
--     · private.import_clean_venue（CSV 匯入）：電話改用同一套檢查並存成統一寫法；原本是「≤ 30 字的自由文字」。
--       錯誤是中文的 22023，記在錯誤列（同其他欄位）。
--     · admin_export_venues：rows 多一個 contact_phone（App 匯出檔的「電話」欄，匯出再匯入資料不變）。
--   - 相容：舊版 App 讀到多出來的 contact_phone 鍵會略過（解析只檢查需要的鍵）；先部署資料庫、再推 App。
--   - 還沒做：投稿（P1b）送出時還不檢查電話格式（private.check_submission_patch 沒改），看不懂的電話會在核准時
--     被 trigger 擋下（22023，中文訊息）；做投稿畫面時再在送出時就檢查。
--   - 只新增與換掉函式、新增一個 trigger；不改任何資料表結構、不改既有資料。
--     錯誤碼照 .claude/rules/database.md：App RPC 用 PT400，匯入與 trigger 用 22023（admin_create_venue 本來就會把
--     admin_upsert_venue 的 22023 轉成 PT400）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.contact_phone_message：原因代碼 → 給管理員看的訊息（與 App 的 CONTACT_PHONE_MESSAGES 相同；
--   66_contact_phone.sql 比對共用測試檔的 messages）
-- ---------------------------------------------------------------------
create or replace function private.contact_phone_message(p_problem text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_problem
    when 'too_long' then '電話太長了：只填一支電話的號碼，分機寫在後面（例：04-2222-3333 轉 123）。'
    when 'multiple' then '電話只能填一支：請留管理或主辦單位最主要的那一支。'
    when 'international' then '電話請用國內的寫法：+886 換成 0（例：+886-4-2222-3333 寫成 04-2222-3333）。'
    when 'format' then '電話看不懂：只填號碼、不加說明文字（例：04-2222-3333、0912-345-678，分機寫成 04-2222-3333 轉 123）。'
    when 'area_code' then '電話要從區碼寫起（例：04-2222-3333）；手機寫成 0912-345-678。'
    when 'length' then '電話的位數不對：市話連區碼是 9 或 10 碼（例：04-2222-3333），手機是 10 碼（例：0912-345-678）。'
    when 'ext' then '電話的分機要是 1 到 6 位數字（例：04-2222-3333 轉 123）。'
  end
$$;
comment on function private.contact_phone_message(text) is
  '場地電話看不懂的原因 → 中文訊息（與 App src/lib/contactPhone.ts 相同）';

-- ---------------------------------------------------------------------
-- private.parse_contact_phone(p_raw) → (phone, problem)
--   phone：統一寫法；problem：看不懂的原因（too_long／multiple／international／format／area_code／length／ext）。
--   兩個都是 null：沒有電話（null、空字串、只有空白）。每一步都與 App 的 parseContactPhone 對應：
--   1. 原始超過 100 字 → too_long（不再處理）
--   2. NFKC（全形 → 半形）、拿掉零寬字元、各種破折號與減號 → '-'、空白（同 JS 的 \s）→ 一個半形空白、去頭尾
--   3. 超過 40 字 → too_long
--   4. 分機寫法統一成 #：「轉分機」「分機」「轉」、ext／ext.／extension（不分大小寫）
--   5. 號碼、分機、分隔符號以外的字（說明文字）→ format；有分隔兩支電話的符號 → multiple
--      （先看說明文字：「04-2222-3333（平日 9:00~17:00）」是加了說明，不是兩支）
--   6. 主號碼：+ 開頭、00、886 → international；不是從 0 開始 → area_code；超過 12 碼 → multiple（空白隔開的兩支）；
--      01 → area_code；09、080 開頭要 10 碼，其他 9 到 10 碼 → 否則 length
--   7. 分機：1 到 6 位數字（前面可以有一個冒號）→ 否則 ext
--   8. 區碼 4 碼（09、080、0826、0836）／3 碼（037、049、082、089）／2 碼；號碼 8 碼分 4-4、6 到 7 碼分 3-其餘、5 碼不分
-- ---------------------------------------------------------------------
create or replace function private.parse_contact_phone(p_raw text, out phone text, out problem text)
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  s text;
  v_hash integer;
  v_main text;
  v_ext text;
  v_digits text;
  v_plen integer;
  v_sub text;
begin
  if p_raw is null then
    return;
  end if;
  if pg_catalog.char_length(p_raw) > 100 then
    problem := 'too_long';
    return;
  end if;

  -- 看不見的字元用 U& 跳脫寫（肉眼看不見的字元不直接寫進原始碼）：
  --   零寬 U+200B–U+200D、U+2060、U+FEFF；破折號 U+2010–U+2015、減號 U+2212；
  --   空白 U+0009–U+000D、U+00A0、U+1680、U+2000–U+200A、U+2028、U+2029、U+202F、U+205F、U+3000（＝ JS 的 \s 扣掉 U+FEFF）
  s := normalize(p_raw, NFKC);
  s := pg_catalog.regexp_replace(s, U&'[\200B-\200D\2060\FEFF]', '', 'g');
  s := pg_catalog.regexp_replace(s, U&'[\2010-\2015\2212]', '-', 'g');
  s := pg_catalog.regexp_replace(s, U&'[ \0009-\000D\00A0\1680\2000-\200A\2028\2029\202F\205F\3000]+', ' ', 'g');
  s := pg_catalog.btrim(s);
  if s = '' then
    return;
  end if;
  if pg_catalog.char_length(s) > 40 then
    problem := 'too_long';
    return;
  end if;

  -- 分機寫法統一成 #（先換長的：「轉分機」不能先被「轉」換掉一半）
  s := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(s, '轉分機', '#'), '分機', '#'), '轉', '#');
  s := pg_catalog.regexp_replace(s, 'ext(?:ension)?\.?', '#', 'gi');
  if s !~ '^[0-9 ().#:+、,;/|~〜&或及和與-]+$' then
    problem := 'format';
    return;
  end if;
  if s ~ '[、,;/|~〜&或及和與]' then
    problem := 'multiple';
    return;
  end if;

  v_hash := pg_catalog.strpos(s, '#');
  if v_hash > 0 then
    v_main := pg_catalog.btrim(pg_catalog.left(s, v_hash - 1));
    v_ext := pg_catalog.substr(s, v_hash + 1);
  else
    v_main := s;
  end if;
  if pg_catalog.left(v_main, 1) = '+' then
    problem := 'international';
    return;
  end if;
  if v_main !~ '^[0-9 ().-]+$' then
    problem := 'format';
    return;
  end if;
  v_digits := pg_catalog.regexp_replace(v_main, '[^0-9]', '', 'g');
  if v_digits = '' then
    problem := 'format';
    return;
  end if;
  if pg_catalog.left(v_digits, 2) = '00' or pg_catalog.left(v_digits, 3) = '886' then
    problem := 'international';
    return;
  end if;
  if pg_catalog.left(v_digits, 1) <> '0' then
    problem := 'area_code';
    return;
  end if;
  if pg_catalog.char_length(v_digits) > 12 then
    problem := 'multiple';
    return;
  end if;
  if pg_catalog.substr(v_digits, 2, 1) = '1' then
    problem := 'area_code';
    return;
  end if;
  if pg_catalog.left(v_digits, 2) = '09' or pg_catalog.left(v_digits, 3) = '080' then
    if pg_catalog.char_length(v_digits) <> 10 then
      problem := 'length';
      return;
    end if;
  elsif pg_catalog.char_length(v_digits) not between 9 and 10 then
    problem := 'length';
    return;
  end if;

  if v_ext is not null then
    v_ext := pg_catalog.btrim(v_ext);
    if pg_catalog.left(v_ext, 1) = ':' then
      v_ext := pg_catalog.btrim(pg_catalog.substr(v_ext, 2));
    end if;
    if v_ext !~ '^[0-9]{1,6}$' then
      problem := 'ext';
      return;
    end if;
  end if;

  v_plen := case
    when v_digits ~ '^(09|080|0826|0836)' then 4
    when v_digits ~ '^(037|049|082|089)' then 3
    else 2
  end;
  v_sub := pg_catalog.substr(v_digits, v_plen + 1);
  phone := pg_catalog.left(v_digits, v_plen) || '-'
    || case
         when pg_catalog.char_length(v_sub) = 8 then pg_catalog.left(v_sub, 4) || '-' || pg_catalog.substr(v_sub, 5)
         when pg_catalog.char_length(v_sub) >= 6 then pg_catalog.left(v_sub, 3) || '-' || pg_catalog.substr(v_sub, 4)
         else v_sub
       end
    || case when v_ext is null then '' else ' 轉 ' || v_ext end;
end
$$;
comment on function private.parse_contact_phone(text) is
  '場地電話 → (統一寫法, 看不懂的原因)；規則與 App src/lib/contactPhone.ts 相同（共用測試 phone_cases.json）';

-- ---------------------------------------------------------------------
-- private.require_contact_phone(p_raw, p_errcode)：看不懂就用 p_errcode 丟出中文訊息；可以的回統一寫法，
--   沒有電話回 null。App RPC 用 PT400，匯入與 trigger 用 22023。
-- ---------------------------------------------------------------------
create or replace function private.require_contact_phone(p_raw text, p_errcode text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  r record;
begin
  select p.phone, p.problem into r from private.parse_contact_phone(p_raw) as p;
  if r.problem is not null then
    raise exception '%', private.contact_phone_message(r.problem) using errcode = p_errcode;
  end if;
  return r.phone;
end
$$;
comment on function private.require_contact_phone(text, text) is
  '場地電話：看不懂 → 以指定錯誤碼丟出中文訊息；可以 → 統一寫法；沒有 → null';

-- ---------------------------------------------------------------------
-- t15_contact_phone：寫進 venues 的電話一律是統一寫法（任何寫入路徑）
--   只在新增、或電話跟原本不同時檢查：舊的看不懂的值，改其他欄位時不會被擋。
--   觸發順序依名稱：t10 行政區 → t15 電話 → t20 搜尋字 → t30 公開參照 → t90 版本號（電話整理成跟原本一樣時不加版本號）。
-- ---------------------------------------------------------------------
create or replace function private.tg_venues_contact_phone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.contact_phone is null
     or (tg_op = 'UPDATE' and new.contact_phone is not distinct from old.contact_phone) then
    return new;
  end if;
  new.contact_phone := private.require_contact_phone(new.contact_phone, '22023');
  return new;
end
$$;
comment on function private.tg_venues_contact_phone() is
  'venues.contact_phone 寫入前整理成統一寫法、看不懂丟 22023（SECURITY DEFINER：管理員直接寫表時也能呼叫 private 函式）';

create trigger t15_contact_phone
  before insert or update of contact_phone on public.venues
  for each row execute function private.tg_venues_contact_phone();

-- ---------------------------------------------------------------------
-- admin_create_venue：多收一個選填的 contact_phone（其餘與 20261203000001 相同）
-- ---------------------------------------------------------------------
create or replace function public.admin_create_venue(p_venue jsonb, p_method text, p_evidence_url text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed constant text[] := array[
    'name', 'venue_kind', 'legal_basis', 'lng', 'lat', 'location_method', 'address', 'manager_org', 'status',
    'contact_phone'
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
  v_phone text;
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
  -- 電話（選填）：文字或 null；整理成統一寫法，看不懂 → PT400（中文訊息與 App 相同）
  if pg_catalog.jsonb_typeof(p_venue -> 'contact_phone') not in ('string', 'null') then
    raise exception '電話必須是文字' using errcode = 'PT400';
  end if;
  v_phone := private.require_contact_phone(p_venue ->> 'contact_phone', 'PT400');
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
    'contact_phone', v_phone,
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
  'App「新增場地」：同一交易內建立來源與場地；可信度由確認方式決定；合法性未查證只能存草稿；'
  '電話選填、存成統一寫法（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_update_venue：七個必填鍵不變，另外多收一個選填的 contact_phone（其餘與 20261203000010 相同）
--   p_venue：{name, venue_kind, legal_basis, address, manager_org, website_url, social_url[, contact_phone]}
--   contact_phone 沒送＝不改；null 或空字串＝清空；文字整理成統一寫法，看不懂 → PT400。
--   回傳多一個 contact_phone。
-- ---------------------------------------------------------------------
create or replace function public.admin_update_venue(
  p_venue_id uuid,
  p_version integer,
  p_venue jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_keys constant text[] := array[
    'name', 'venue_kind', 'legal_basis', 'address', 'manager_org', 'website_url', 'social_url'
  ];
  v_optional constant text[] := array['contact_phone'];
  v_bad text[];
  v_key text;
  v_name text;
  v_kind text;
  v_legal text;
  v_address text;
  v_org text;
  v_web text;
  v_social text;
  v_has_phone boolean;
  v_phone text;
  v_old public.venues%rowtype;
  v_source uuid;
  v_level public.verification_level;
  v_row public.venues%rowtype;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue_id is null then
    raise exception '缺少場地 id' using errcode = 'PT400';
  end if;
  if p_version is null or p_version < 1 then
    raise exception '缺少版本號（請重新整理後再修改）' using errcode = 'PT400';
  end if;
  if p_venue is null or pg_catalog.jsonb_typeof(p_venue) <> 'object' then
    raise exception '場地資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次，含公告網址）：在鎖資料列之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;

  -- 欄位：七個必填鍵＋選填的電話。狀態、示意旗標、可信度、來源、位置都送不進來（避免被竄改的請求偷改）
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_venue) as k
  where k <> all (v_keys || v_optional);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.unnest(v_keys) as k
  where not (p_venue ? k);
  if v_bad is not null then
    raise exception '缺少欄位：%（七個欄位都要送，沒有的送 null）', pg_catalog.array_to_string(v_bad, ', ')
      using errcode = 'PT400';
  end if;

  -- 名稱
  if pg_catalog.jsonb_typeof(p_venue -> 'name') is distinct from 'string' then
    raise exception '場地名稱要 1 到 100 個字' using errcode = 'PT400';
  end if;
  v_name := private.trim_ws(p_venue ->> 'name');
  if v_name is null or pg_catalog.char_length(v_name) > 100 then
    raise exception '場地名稱要 1 到 100 個字' using errcode = 'PT400';
  end if;

  -- 場地類型、合法性依據（不給預設值：整份送，漏掉就是 App 有問題）
  if pg_catalog.jsonb_typeof(p_venue -> 'venue_kind') is distinct from 'string' then
    raise exception '請選場地類型' using errcode = 'PT400';
  end if;
  v_kind := p_venue ->> 'venue_kind';
  if v_kind <> all (pg_catalog.enum_range(null::public.venue_kind)::text[]) then
    raise exception '不認得的場地類型：%', pg_catalog.left(v_kind, 40) using errcode = 'PT400';
  end if;
  if pg_catalog.jsonb_typeof(p_venue -> 'legal_basis') is distinct from 'string' then
    raise exception '請選合法性依據' using errcode = 'PT400';
  end if;
  v_legal := p_venue ->> 'legal_basis';
  if v_legal <> all (pg_catalog.enum_range(null::public.legal_basis)::text[]) then
    raise exception '不認得的合法性依據：%', pg_catalog.left(v_legal, 40) using errcode = 'PT400';
  end if;

  -- 選填的文字欄位
  foreach v_key in array array['address', 'manager_org', 'website_url', 'social_url'] loop
    if pg_catalog.jsonb_typeof(p_venue -> v_key) not in ('string', 'null') then
      raise exception '%必須是文字',
        case v_key when 'address' then '地址' when 'manager_org' then '管理單位'
                   when 'website_url' then '官方網站' else '社群專頁' end
        using errcode = 'PT400';
    end if;
  end loop;
  v_address := private.trim_ws(p_venue ->> 'address');
  if pg_catalog.char_length(v_address) > 200 then
    raise exception '地址最多 200 字' using errcode = 'PT400';
  end if;
  v_org := private.trim_ws(p_venue ->> 'manager_org');
  if pg_catalog.char_length(v_org) > 100 then
    raise exception '管理單位最多 100 字' using errcode = 'PT400';
  end if;
  -- 網址對所有人公開、場地頁會開啟它，所以比表的 CHECK（只看 https:// 開頭）嚴格
  v_web := private.trim_ws(p_venue ->> 'website_url');
  if v_web is not null and not private.is_safe_https_url(v_web) then
    raise exception '官方網站要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;
  v_social := private.trim_ws(p_venue ->> 'social_url');
  if v_social is not null and not private.is_safe_https_url(v_social) then
    raise exception '社群專頁要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;
  -- 電話（選填的鍵）：沒送＝不改（舊版 App 只送七個鍵）；null 或空字串＝清空；看不懂 → PT400
  v_has_phone := p_venue ? 'contact_phone';
  if v_has_phone then
    if pg_catalog.jsonb_typeof(p_venue -> 'contact_phone') not in ('string', 'null') then
      raise exception '電話必須是文字' using errcode = 'PT400';
    end if;
    v_phone := private.require_contact_phone(p_venue ->> 'contact_phone', 'PT400');
  end if;

  -- 鎖住這一列再比版本號：檢查與寫入之間別的請求改不了；等鎖之後讀到的是對方存好的最新內容
  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  if v_old.status <> 'draft' and v_legal = 'unknown' and v_old.legal_basis <> 'unknown' then
    raise exception '已公開的場地不能把合法性改回「未查證」；要先改回草稿，再改合法性' using errcode = 'PT400';
  end if;
  -- 內容一模一樣：等於沒改，卻會換掉來源與確認時間（那是「確認資料仍正確」的工作）；舊資料頭尾空白不算差別，
  -- 舊電話先整理成統一寫法再比（看不懂的舊值只去頭尾空白）
  if v_name = private.trim_ws(v_old.name)
     and v_kind = v_old.venue_kind::text
     and v_legal = v_old.legal_basis::text
     and v_address is not distinct from private.trim_ws(v_old.address)
     and v_org is not distinct from private.trim_ws(v_old.manager_org)
     and v_web is not distinct from private.trim_ws(v_old.website_url)
     and v_social is not distinct from private.trim_ws(v_old.social_url)
     and (not v_has_phone
          or v_phone is not distinct from coalesce((private.parse_contact_phone(v_old.contact_phone)).phone,
                                                   private.trim_ws(v_old.contact_phone))) then
    raise exception '內容和原本一樣，沒有要改的地方；資料仍正確請用「確認資料仍正確」' using errcode = 'PT400';
  end if;
  if not v_has_phone then
    v_phone := v_old.contact_phone;
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  -- 例外發生時這個區塊退回，再丟出錯誤讓整個交易（含上面建立的來源）退回
  begin
    update public.venues
       set name = v_name,
           venue_kind = v_kind::public.venue_kind,
           legal_basis = v_legal::public.legal_basis,
           address = v_address,
           manager_org = v_org,
           website_url = v_web,
           social_url = v_social,
           contact_phone = v_phone,
           source_id = v_source,
           verification_level = v_level,
           verified_at = pg_catalog.now()
     where id = p_venue_id
    returning * into v_row;
  exception
    when unique_violation then
      raise exception '同一區已經有同名的場地「%」，請換一個名稱，或確認是不是同一個地方建了兩筆', v_name
        using errcode = 'PT409';
  end;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'version', v_row.version,
    'name', v_row.name,
    'venue_kind', v_row.venue_kind::text,
    'legal_basis', v_row.legal_basis::text,
    'address', v_row.address,
    'manager_org', v_row.manager_org,
    'website_url', v_row.website_url,
    'social_url', v_row.social_url,
    'contact_phone', v_row.contact_phone,
    'status', v_row.status::text,
    'district_code', v_row.district_code,
    'district_name', (select d.name from public.districts d where d.code = v_row.district_code),
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_update_venue(uuid, integer, jsonb, text, text) is
  'App「修改基本資料」：名稱、類型、合法性、地址、管理單位、官方網站、社群專頁整份換掉，電話選填（沒送不改）；'
  '來源與可信度依確認方式；已公開的場地不能改回未查證；同區同名擋下（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_fix_venue_typo：回傳多一個 contact_phone；其餘與 20261203000011 相同（電話不能在這裡改）
-- ---------------------------------------------------------------------
create or replace function public.admin_fix_venue_typo(
  p_venue_id uuid,
  p_version integer,
  p_venue jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_keys constant text[] := array['name', 'address', 'manager_org'];
  v_bad text[];
  v_key text;
  v_name text;
  v_address text;
  v_org text;
  v_old public.venues%rowtype;
  v_row public.venues%rowtype;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue_id is null then
    raise exception '缺少場地 id' using errcode = 'PT400';
  end if;
  if p_version is null or p_version < 1 then
    raise exception '缺少版本號（請重新整理後再修改）' using errcode = 'PT400';
  end if;
  if p_venue is null or pg_catalog.jsonb_typeof(p_venue) <> 'object' then
    raise exception '場地資料必須是 JSON 物件' using errcode = 'PT400';
  end if;

  -- 欄位：剛好三個。類型、合法性、網址、電話改了是實質變更（要選確認方式）；狀態、可信度、來源送不進來
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_venue) as k
  where k <> all (v_keys);
  if v_bad is not null then
    raise exception '只改錯字只能改名稱、地址、管理單位（不允許的欄位：%）；類型、合法性、網址改了請選確認方式',
      pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.unnest(v_keys) as k
  where not (p_venue ? k);
  if v_bad is not null then
    raise exception '缺少欄位：%（三個欄位都要送，沒有的送 null）', pg_catalog.array_to_string(v_bad, ', ')
      using errcode = 'PT400';
  end if;

  -- 名稱
  if pg_catalog.jsonb_typeof(p_venue -> 'name') is distinct from 'string' then
    raise exception '場地名稱要 1 到 100 個字' using errcode = 'PT400';
  end if;
  v_name := private.trim_ws(p_venue ->> 'name');
  if v_name is null or pg_catalog.char_length(v_name) > 100 then
    raise exception '場地名稱要 1 到 100 個字' using errcode = 'PT400';
  end if;

  -- 地址、管理單位（文字或 null）
  foreach v_key in array array['address', 'manager_org'] loop
    if pg_catalog.jsonb_typeof(p_venue -> v_key) not in ('string', 'null') then
      raise exception '%必須是文字', case v_key when 'address' then '地址' else '管理單位' end
        using errcode = 'PT400';
    end if;
  end loop;
  v_address := private.trim_ws(p_venue ->> 'address');
  if pg_catalog.char_length(v_address) > 200 then
    raise exception '地址最多 200 字' using errcode = 'PT400';
  end if;
  v_org := private.trim_ws(p_venue ->> 'manager_org');
  if pg_catalog.char_length(v_org) > 100 then
    raise exception '管理單位最多 100 字' using errcode = 'PT400';
  end if;

  -- 鎖住這一列再比版本號（同 admin_update_venue）
  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  -- 只能改字：多一項或少一項資料是資料有變（要有來源），不是錯字；舊資料只有空白的算沒有
  if (v_address is null) <> (private.trim_ws(v_old.address) is null) then
    raise exception '只改錯字不能新增或清空地址；要補上或拿掉地址，請選確認方式（電話、現場或官方公告）'
      using errcode = 'PT400';
  end if;
  if (v_org is null) <> (private.trim_ws(v_old.manager_org) is null) then
    raise exception '只改錯字不能新增或清空管理單位；要補上或拿掉管理單位，請選確認方式（電話、現場或官方公告）'
      using errcode = 'PT400';
  end if;
  -- 內容一模一樣：等於沒改（舊資料頭尾空白不算差別）
  if v_name = private.trim_ws(v_old.name)
     and v_address is not distinct from private.trim_ws(v_old.address)
     and v_org is not distinct from private.trim_ws(v_old.manager_org) then
    raise exception '內容和原本一樣，沒有要改的地方' using errcode = 'PT400';
  end if;

  -- 只寫這三欄：來源、可信度、確認時間、類型、合法性、網址、電話、狀態都不動
  begin
    update public.venues
       set name = v_name,
           address = v_address,
           manager_org = v_org
     where id = p_venue_id
    returning * into v_row;
  exception
    when unique_violation then
      raise exception '同一區已經有同名的場地「%」，請換一個名稱，或確認是不是同一個地方建了兩筆', v_name
        using errcode = 'PT409';
  end;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'version', v_row.version,
    'name', v_row.name,
    'venue_kind', v_row.venue_kind::text,
    'legal_basis', v_row.legal_basis::text,
    'address', v_row.address,
    'manager_org', v_row.manager_org,
    'website_url', v_row.website_url,
    'social_url', v_row.social_url,
    'contact_phone', v_row.contact_phone,
    'status', v_row.status::text,
    'district_code', v_row.district_code,
    'district_name', (select d.name from public.districts d where d.code = v_row.district_code),
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_fix_venue_typo(uuid, integer, jsonb) is
  'App「修改基本資料」的「只改錯字」：只改名稱、地址、管理單位的錯字，不能新增或清空；'
  '來源、可信度、確認時間不動（APP_SPEC §5.3）；同區同名擋下（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- private.import_clean_venue：電話改用 private.require_contact_phone（存成統一寫法）；其餘與 20261203000014 相同
--   - 文字欄位（名稱、地址、管理或主辦單位、簡介）要是 JSON 字串；去頭尾空白（含全形，private.trim_ws），
--     空的拿掉（新增＝用預設值、更新＝不改）；超過上限 → 22023（中文，記在錯誤列）
--   - 電話：要是 JSON 字串；規則同 App 與「修改基本資料」；空的拿掉；看不懂 → 22023（訊息同 App）
--   - 官方網站、社群專頁：去頭尾空白後要通過 private.is_safe_https_url
--   - 別名：陣列或以 , 、 ; ； ， 分隔的字串 → 去空白、去掉空的與重複的；≤ 20 個、每個 ≤ 100 字
-- ---------------------------------------------------------------------
create or replace function private.import_clean_venue(p_data jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb := p_data;
  f record;
  v_text text;
  v_aliases text[];
begin
  for f in
    select * from (values
      ('name', '名稱', 100), ('address', '地址', 200), ('manager_org', '管理或主辦單位', 100),
      ('description', '簡介', 1000),
      ('website_url', '官方網站', 2048), ('social_url', '社群專頁', 2048)
    ) as t(k, label, max_len)
  loop
    continue when not (v ? f.k) or pg_catalog.jsonb_typeof(v -> f.k) = 'null';
    if pg_catalog.jsonb_typeof(v -> f.k) <> 'string' then
      raise exception '%要是文字', f.label using errcode = '22023';
    end if;
    v_text := private.trim_ws(v ->> f.k);
    if v_text is null then
      v := v - f.k;
      continue;
    end if;
    if f.k in ('website_url', 'social_url') then
      if not private.is_safe_https_url(v_text) then
        raise exception '%要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字', f.label using errcode = '22023';
      end if;
    elsif pg_catalog.char_length(v_text) > f.max_len then
      raise exception '%不能超過 % 字', f.label, f.max_len using errcode = '22023';
    end if;
    v := v || pg_catalog.jsonb_build_object(f.k, v_text);
  end loop;

  -- 電話：同 App 的規則，存成統一寫法；空的拿掉（JSON null 照其他欄位的作法留著）
  if v ? 'contact_phone' and pg_catalog.jsonb_typeof(v -> 'contact_phone') <> 'null' then
    if pg_catalog.jsonb_typeof(v -> 'contact_phone') <> 'string' then
      raise exception '電話要是文字' using errcode = '22023';
    end if;
    v_text := private.require_contact_phone(v ->> 'contact_phone', '22023');
    if v_text is null then
      v := v - 'contact_phone';
    else
      v := v || pg_catalog.jsonb_build_object('contact_phone', v_text);
    end if;
  end if;

  if v ? 'aliases' and pg_catalog.jsonb_typeof(v -> 'aliases') <> 'null' then
    if pg_catalog.jsonb_typeof(v -> 'aliases') = 'string' then
      v_aliases := array(
        select a.t from (
          select private.trim_ws(x.part) as t, pg_catalog.min(x.ord) as ord
          from pg_catalog.regexp_split_to_table(v ->> 'aliases', '[,、;；，]') with ordinality as x(part, ord)
          group by 1
        ) as a
        where a.t is not null
        order by a.ord);
    elsif pg_catalog.jsonb_typeof(v -> 'aliases') = 'array' then
      if exists (select 1 from pg_catalog.jsonb_array_elements(v -> 'aliases') as e
                 where pg_catalog.jsonb_typeof(e) <> 'string') then
        raise exception '別名要是文字' using errcode = '22023';
      end if;
      v_aliases := array(
        select a.t from (
          select private.trim_ws(x.elem) as t, pg_catalog.min(x.ord) as ord
          from pg_catalog.jsonb_array_elements_text(v -> 'aliases') with ordinality as x(elem, ord)
          group by 1
        ) as a
        where a.t is not null
        order by a.ord);
    else
      raise exception '別名要是文字' using errcode = '22023';
    end if;
    if pg_catalog.cardinality(v_aliases) > 20 then
      raise exception '別名最多 20 個' using errcode = '22023';
    end if;
    if exists (select 1 from pg_catalog.unnest(v_aliases) as a where pg_catalog.char_length(a) > 100) then
      raise exception '每個別名不能超過 100 字' using errcode = '22023';
    end if;
    v := v || pg_catalog.jsonb_build_object('aliases', pg_catalog.to_jsonb(v_aliases));
  end if;
  return v;
end
$$;
comment on function private.import_clean_venue(jsonb) is
  '場地匯入列的文字欄位檢查與整理（admin_apply_import_batch 用；電話存成統一寫法；錯誤是中文的 22023，記在錯誤列）';

-- ---------------------------------------------------------------------
-- admin_export_venues：rows 多一個 contact_phone；其餘與 20261204000001 相同
-- ---------------------------------------------------------------------
create or replace function public.admin_export_venues(p_after text default null, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform private.admin_export_check(p_after, p_limit);

  with base as (
    select v.short_id, v.name, v.venue_kind, v.legal_basis, v.address, v.manager_org, v.location, v.aliases,
           v.website_url, v.social_url, v.contact_phone, v.status, v.verification_level, v.verified_at, v.source_id,
           d.name as district_name, c.name as county_name,
           ((v.district_code || ':' || v.short_id) collate "C") as sort_key
    from public.venues v
    join public.districts d on d.code = v.district_code
    join public.counties c on c.code = d.county_code
    where v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
  ),
  -- 多讀一筆：讀得到第 p_limit + 1 筆才有下一頁
  page as (
    select b.* from base b
    where p_after is null or b.sort_key > (p_after collate "C")
    order by b.sort_key
    limit p_limit + 1
  ),
  shown as (
    select p.* from page p order by p.sort_key limit p_limit
  )
  select pg_catalog.jsonb_build_object(
    'total', (select pg_catalog.count(*) from base),
    'next', case when (select pg_catalog.count(*) from page) > p_limit
                 then (select pg_catalog.max(x.sort_key) from shown x) end,
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'short_id', x.short_id,
               'name', x.name,
               'venue_kind', x.venue_kind,
               'legal_basis', x.legal_basis,
               'address', x.address,
               'manager_org', x.manager_org,
               'lng', pg_catalog.round(extensions.st_x(x.location::extensions.geometry)::numeric, 6),
               'lat', pg_catalog.round(extensions.st_y(x.location::extensions.geometry)::numeric, 6),
               'aliases', pg_catalog.to_jsonb(x.aliases),
               'website_url', x.website_url,
               'social_url', x.social_url,
               'contact_phone', x.contact_phone,
               'county_name', x.county_name,
               'district_name', x.district_name,
               'status', x.status,
               'verification_level', x.verification_level,
               'verified_on', pg_catalog.to_char(x.verified_at at time zone 'Asia/Taipei', 'YYYY-MM-DD'),
               'source_title', s.title,
               'source_url', s.url
             ) order by x.sort_key)
      from shown x
      left join public.data_sources s on s.id = x.source_id
    ), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;
comment on function public.admin_export_venues(text, integer) is
  'CSV 匯出：場地（不含已刪除、已合併、示意；含電話）。{"rows","next","total"}；排序鍵分頁；需 is_admin()（PT403），參數錯誤 PT400';

-- ---------------------------------------------------------------------
-- 權限：電話的輔助函式與 trigger 函式只給伺服器內部用（create or replace 的 RPC 保留原本的 execute 授權）
-- ---------------------------------------------------------------------
revoke all on function private.contact_phone_message(text) from public, anon, authenticated;
revoke all on function private.parse_contact_phone(text) from public, anon, authenticated;
revoke all on function private.require_contact_phone(text, text) from public, anon, authenticated;
revoke all on function private.tg_venues_contact_phone() from public, anon, authenticated;
