-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000005：App 內管理模式「招商」
--   - admin_add_recruitment(p_venue_id, p_recruitment, p_method, p_evidence_url)：新增一筆招商資訊。
--   - admin_update_recruitment(p_id, p_version, p_recruitment, p_method, p_evidence_url)：更新一筆招商資訊
--     （招商中 → 已額滿、延長報名、重新確認仍正確…），整筆換成表單送來的內容。
--   為什麼一定要有「更新」：場地層級的招商狀態依優先序挑一筆（招商中 > 常態招商 > 尚未公告 > 已額滿 > 已截止，
--   v_venue_cards／find_venues）。只能新增的話，額滿時新增一筆「已額滿」，舊的「招商中」還在，攤販看到的仍是「招商中」。
--   為什麼原地更新、不是「刪掉舊的再新增」：P3 的截止提醒會用招商 id 綁訂閱（DATABASE.md §11.5 的
--   reminder_subscriptions.recruitment_id），id 一換提醒就斷；改之前的內容由稽核紀錄（t99_audit）保存。
--   - 兩支共用 private.parse_recruitment_input（同一套欄位規則）與同一把場地 advisory lock
--     （新增與更新的重複檢查不會互相插隊）。
--   - 權限：public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、PT409 重複或內容已被改過。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（data_sources、recruitments 都有）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.trim_ws：去頭尾空白，空字串變 null
--   「空白」與 App 的 JS trim 相同：半形空白、tab、換行、不換行空白、全形空白（iPhone 注音常打出來）等；
--   預設的 btrim 只去半形空白，「先到先得　」會躲過重複檢查。字元集與 20261203000003／004 相同。
-- ---------------------------------------------------------------------
create or replace function private.trim_ws(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select nullif(pg_catalog.btrim(p_text,
    E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'),
    '')
$$;
comment on function private.trim_ws(text) is '去頭尾空白（與 JS trim 相同的字元集，含全形空白），空字串回 null';

-- ---------------------------------------------------------------------
-- private.parse_taipei_date：App 送來的台灣日期 'YYYY-MM-DD' → date
--   null（或沒給）→ null；格式不對、不存在的日期（2/30）、年份不在 2000–2099（打錯的年份）→ PT400。
-- ---------------------------------------------------------------------
create or replace function private.parse_taipei_date(p_value jsonb, p_label text)
returns date
language plpgsql
stable
set search_path = ''
as $$
declare
  v date;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if pg_catalog.jsonb_typeof(p_value) <> 'string' or (p_value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception '%要寫成 2026-12-30 這樣的日期', p_label using errcode = 'PT400';
  end if;
  begin
    v := (p_value #>> '{}')::date;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception '%不是有效的日期：%', p_label, p_value #>> '{}' using errcode = 'PT400';
  end;
  if pg_catalog.date_part('year', v) not between 2000 and 2099 then
    raise exception '%的年份要在 2000–2099 之間', p_label using errcode = 'PT400';
  end if;
  return v;
end
$$;
comment on function private.parse_taipei_date(jsonb, text) is '台灣日期 YYYY-MM-DD → date；不合格 PT400（訊息用 p_label 指出是哪一格）';

-- ---------------------------------------------------------------------
-- private.parse_taipei_datetime：App 送來的台灣時間 'YYYY-MM-DD HH:MM'（24 小時制）→ timestamptz
--   時、分要兩位數；24:00 不收（PostgreSQL 會把它當成隔天 0 點，App 畫面卻寫 24:00，兩邊對不上）。
--   台灣沒有日光節約，'Asia/Taipei' 固定 UTC+8。
-- ---------------------------------------------------------------------
create or replace function private.parse_taipei_datetime(p_value jsonb, p_label text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  v timestamp;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if pg_catalog.jsonb_typeof(p_value) <> 'string'
     or (p_value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} ([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception '%要寫成 2026-12-30 17:00 這樣的台灣時間（24 小時制）', p_label using errcode = 'PT400';
  end if;
  begin
    v := (p_value #>> '{}')::timestamp;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception '%不是有效的日期：%', p_label, p_value #>> '{}' using errcode = 'PT400';
  end;
  if pg_catalog.date_part('year', v) not between 2000 and 2099 then
    raise exception '%的年份要在 2000–2099 之間', p_label using errcode = 'PT400';
  end if;
  return v at time zone 'Asia/Taipei';
end
$$;
comment on function private.parse_taipei_datetime(jsonb, text) is
  '台灣時間 YYYY-MM-DD HH:MM → timestamptz；不合格 PT400（訊息用 p_label 指出是哪一格）';

-- ---------------------------------------------------------------------
-- private.parse_recruitment_input：檢查並整理 App 送來的招商資料（新增、更新共用）
--   只收：status、apply_start、apply_end、deadline_taipei、result_announce_taipei、apply_method、apply_url、
--         selection、quota、goods_restrictions、food_safety_req、required_documents、contact_note。
--   可信度、確認時間、來源、場地、版本由伺服器決定，送了就 PT400（不默默丟掉）。
--   - status 必填。
--   - 報名期間：apply_start／apply_end 是台灣日期，結束日「含當天」（存成 daterange '[]'，資料庫正規化成
--     [開始, 結束隔天)）；可以只給一邊；結束日不能早於開始日。
--   - 截止、結果公告：台灣時間 'YYYY-MM-DD HH:MM' → timestamptz。截止那天要落在報名期間內（公告寫
--     「12/30 17:00 截止」，報名期間的最後一天就是 12/30，不然公開頁會同時出現兩個不同的截止日）；
--     結果公告不能早於截止（與表的 CHECK 相同，先在這裡給看得懂的訊息）、也不能早於報名開始日。
--   - 常態招商沒有截止：給了報名結束日或截止時刻 → PT400（「實際狀態」只會把招商中變成已截止，
--     常態招商過了截止仍會顯示「常態招商」）。
--   - 報名網址只收 https://，規則同 private.create_staff_source（不能有空白、帳號密碼，≤ 2048 字）。
--   - 名額 1–10000 的整數（擋掉多打一個 0 這類錯字）。
--   - 品項限制、食安要求、聯絡說明：文字，去頭尾空白，空的存 null，最多 500 字。
--     聯絡說明只放主辦或管理單位的（CLAUDE.md §8 不存自然人攤商的電話／LINE），由 App 提示。
--   - 應備文件：文字陣列，最多 20 項；每項去空白後 1–100 字、不能換行（一項一行）。
--   回傳整理好的值（jsonb；apply_window 是 daterange 的文字、時間是 timestamptz），由呼叫端寫入。
-- ---------------------------------------------------------------------
create or replace function private.parse_recruitment_input(p jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_allowed constant text[] := array[
    'status', 'apply_start', 'apply_end', 'deadline_taipei', 'result_announce_taipei',
    'apply_method', 'apply_url', 'selection', 'quota',
    'goods_restrictions', 'food_safety_req', 'required_documents', 'contact_note'];
  v_ws constant text := E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  v_bad text[];
  v_status public.recruitment_status;
  v_start date;
  v_end date;
  v_window daterange;
  v_deadline timestamptz;
  v_result timestamptz;
  v_method public.apply_method;
  v_url text;
  v_selection public.selection_method;
  v_quota int;
  v_goods text;
  v_food text;
  v_contact text;
  v_docs text[] := '{}';
  v_doc text;
  e record;
begin
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' then
    raise exception '招商資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p) as k
  where k <> all (v_allowed);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;

  -- 狀態（必填）
  if pg_catalog.jsonb_typeof(p -> 'status') is distinct from 'string'
     or (p ->> 'status') <> all (pg_catalog.enum_range(null::public.recruitment_status)::text[]) then
    raise exception '請選招商狀態（招商中、常態招商、尚未公告、已額滿、已截止）' using errcode = 'PT400';
  end if;
  v_status := (p ->> 'status')::public.recruitment_status;

  -- 報名期間、截止、結果公告（比較時 null 一律跳過：只檢查有填的）
  v_start := private.parse_taipei_date(p -> 'apply_start', '報名開始日');
  v_end := private.parse_taipei_date(p -> 'apply_end', '報名結束日');
  if v_end < v_start then
    raise exception '報名結束日不能早於開始日' using errcode = 'PT400';
  end if;
  v_deadline := private.parse_taipei_datetime(p -> 'deadline_taipei', '截止時間');
  v_result := private.parse_taipei_datetime(p -> 'result_announce_taipei', '結果公告時間');
  if (v_deadline at time zone 'Asia/Taipei')::date < v_start then
    raise exception '截止時間不能早於報名開始日' using errcode = 'PT400';
  end if;
  if (v_deadline at time zone 'Asia/Taipei')::date > v_end then
    raise exception '截止時間要在報名期間內（截止那天就是報名期間的最後一天）' using errcode = 'PT400';
  end if;
  if v_result < v_deadline then
    raise exception '結果公告時間不能早於截止時間' using errcode = 'PT400';
  end if;
  if (v_result at time zone 'Asia/Taipei')::date < v_start then
    raise exception '結果公告時間不能早於報名開始日' using errcode = 'PT400';
  end if;
  if v_status = 'always_open' and (v_end is not null or v_deadline is not null) then
    raise exception '常態招商沒有截止日；有截止日請選「招商中」' using errcode = 'PT400';
  end if;
  if v_start is not null or v_end is not null then
    v_window := pg_catalog.daterange(v_start, v_end, '[]');
  end if;

  -- 報名方式、甄選方式
  if pg_catalog.jsonb_typeof(p -> 'apply_method') not in ('string', 'null')
     or (p ->> 'apply_method') <> all (pg_catalog.enum_range(null::public.apply_method)::text[]) then
    raise exception '不認得的報名方式：%', pg_catalog.left(p ->> 'apply_method', 40) using errcode = 'PT400';
  end if;
  v_method := (p ->> 'apply_method')::public.apply_method;
  if pg_catalog.jsonb_typeof(p -> 'selection') not in ('string', 'null')
     or (p ->> 'selection') <> all (pg_catalog.enum_range(null::public.selection_method)::text[]) then
    raise exception '不認得的甄選方式：%', pg_catalog.left(p ->> 'selection', 40) using errcode = 'PT400';
  end if;
  v_selection := (p ->> 'selection')::public.selection_method;

  -- 報名網址：對所有人公開、App 會開啟它，所以比表的 CHECK（只看 https:// 開頭）嚴格
  if pg_catalog.jsonb_typeof(p -> 'apply_url') not in ('string', 'null') then
    raise exception '報名網址必須是文字' using errcode = 'PT400';
  end if;
  v_url := private.trim_ws(p ->> 'apply_url');
  if v_url is not null and (v_url !~* '^https://[a-z0-9][^/?#@[:space:]]*([/?#]|$)'
                            or v_url ~ '[[:space:][:cntrl:]]'
                            or pg_catalog.translate(v_url, v_ws, '') <> v_url  -- 全形空白等（[:space:] 依語系不一定認得）
                            or pg_catalog.char_length(v_url) > 2048) then
    raise exception '報名網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;

  -- 名額
  if pg_catalog.jsonb_typeof(p -> 'quota') not in ('number', 'null') then
    raise exception '名額要是數字' using errcode = 'PT400';
  end if;
  if p ->> 'quota' is not null then
    -- 先用 numeric 檢查範圍再轉 int：1e20 這種數字直接轉 int 會變成 500 錯誤
    if (p ->> 'quota')::numeric <> pg_catalog.trunc((p ->> 'quota')::numeric)
       or (p ->> 'quota')::numeric not between 1 and 10000 then
      raise exception '名額要是 1–10000 的整數' using errcode = 'PT400';
    end if;
    v_quota := (p ->> 'quota')::numeric::int;
  end if;

  -- 文字欄位
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.unnest(array['goods_restrictions', 'food_safety_req', 'contact_note']) as k
  where pg_catalog.jsonb_typeof(p -> k) not in ('string', 'null');
  if v_bad is not null then
    raise exception '這些欄位必須是文字：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;
  v_goods := private.trim_ws(p ->> 'goods_restrictions');
  v_food := private.trim_ws(p ->> 'food_safety_req');
  v_contact := private.trim_ws(p ->> 'contact_note');
  if pg_catalog.char_length(v_goods) > 500 then
    raise exception '品項限制最多 500 字' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_food) > 500 then
    raise exception '食安要求最多 500 字' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_contact) > 500 then
    raise exception '聯絡說明最多 500 字' using errcode = 'PT400';
  end if;

  -- 應備文件（照送出的順序）
  if pg_catalog.jsonb_typeof(p -> 'required_documents') not in ('array', 'null') then
    raise exception '應備文件要是清單（一項一個）' using errcode = 'PT400';
  end if;
  if pg_catalog.jsonb_typeof(p -> 'required_documents') = 'array' then
    if pg_catalog.jsonb_array_length(p -> 'required_documents') > 20 then
      raise exception '應備文件最多 20 項' using errcode = 'PT400';
    end if;
    for e in
      select x.value as item, x.ordinality as n
      from pg_catalog.jsonb_array_elements(p -> 'required_documents') with ordinality as x
      order by x.ordinality
    loop
      if pg_catalog.jsonb_typeof(e.item) <> 'string' then
        raise exception '第 % 項應備文件要是文字', e.n using errcode = 'PT400';
      end if;
      v_doc := private.trim_ws(e.item #>> '{}');
      if v_doc is null or pg_catalog.char_length(v_doc) > 100 then
        raise exception '第 % 項應備文件要 1–100 字', e.n using errcode = 'PT400';
      end if;
      if v_doc ~ '[[:cntrl:]]' or pg_catalog.strpos(v_doc, E'\u2028') > 0 or pg_catalog.strpos(v_doc, E'\u2029') > 0 then
        raise exception '第 % 項應備文件不能換行（一項寫一行）', e.n using errcode = 'PT400';
      end if;
      v_docs := v_docs || v_doc;
    end loop;
  end if;

  return pg_catalog.jsonb_build_object(
    'status', v_status,
    'apply_window', v_window,
    'deadline_at', v_deadline,
    'result_announce_at', v_result,
    'apply_method', v_method,
    'apply_url', v_url,
    'selection', v_selection,
    'quota', v_quota,
    'goods_restrictions', v_goods,
    'food_safety_req', v_food,
    'required_documents', pg_catalog.to_jsonb(v_docs),
    'contact_note', v_contact
  );
end
$$;
comment on function private.parse_recruitment_input(jsonb) is
  'App「招商」表單資料的欄位檢查與整理（admin_add_recruitment、admin_update_recruitment 共用）；不合格 PT400';

-- ---------------------------------------------------------------------
-- private.recruitment_duplicate_exists：同一場地有沒有「內容完全相同」的未刪除招商（p_exclude_id 那筆不算）
--   網路斷線後重送不會建出兩筆。文字欄位去空白後比對：匯入的舊資料若帶空白，畫面上看起來一樣也算重複。
-- ---------------------------------------------------------------------
create or replace function private.recruitment_duplicate_exists(p_venue_id uuid, p_input jsonb, p_exclude_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.recruitments r
    where r.venue_id = p_venue_id
      and r.deleted_at is null
      and r.id is distinct from p_exclude_id
      and r.status = (p_input ->> 'status')::public.recruitment_status
      and r.apply_window is not distinct from (p_input ->> 'apply_window')::daterange
      and r.deadline_at is not distinct from (p_input ->> 'deadline_at')::timestamptz
      and r.result_announce_at is not distinct from (p_input ->> 'result_announce_at')::timestamptz
      and r.apply_method is not distinct from (p_input ->> 'apply_method')::public.apply_method
      and private.trim_ws(r.apply_url) is not distinct from (p_input ->> 'apply_url')
      and r.selection is not distinct from (p_input ->> 'selection')::public.selection_method
      and r.quota is not distinct from (p_input ->> 'quota')::int
      and private.trim_ws(r.goods_restrictions) is not distinct from (p_input ->> 'goods_restrictions')
      and private.trim_ws(r.food_safety_req) is not distinct from (p_input ->> 'food_safety_req')
      and private.trim_ws(r.contact_note) is not distinct from (p_input ->> 'contact_note')
      and array(select private.trim_ws(d) from pg_catalog.unnest(r.required_documents) with ordinality as u (d, n) order by u.n)
          = array(select pg_catalog.jsonb_array_elements_text(p_input -> 'required_documents'))
  )
$$;
comment on function private.recruitment_duplicate_exists(uuid, jsonb, uuid) is
  '同一場地是否已有內容完全相同的未刪除招商（p_input 是 parse_recruitment_input 的結果）';

-- ---------------------------------------------------------------------
-- private.recruitment_json：回傳給 App 的一筆招商（欄位與 App 讀公開資料時相同，另加 version、source_id）
--   App 直接顯示伺服器實際存的值；version 給下一次「更新這筆」用。
-- ---------------------------------------------------------------------
create or replace function private.recruitment_json(p_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', r.id,
    'venue_id', r.venue_id,
    'version', r.version,
    'status', r.status,
    'apply_window', r.apply_window,
    'deadline_at', r.deadline_at,
    'result_announce_at', r.result_announce_at,
    'apply_method', r.apply_method,
    'apply_url', r.apply_url,
    'selection', r.selection,
    'quota', r.quota,
    'goods_restrictions', r.goods_restrictions,
    'food_safety_req', r.food_safety_req,
    'required_documents', pg_catalog.to_jsonb(r.required_documents),
    'contact_note', r.contact_note,
    'source_id', r.source_id,
    'verification_level', r.verification_level,
    'verified_at', r.verified_at
  )
  from public.recruitments r
  where r.id = p_id
$$;
comment on function private.recruitment_json(uuid) is '一筆招商的 JSON（admin_add_recruitment、admin_update_recruitment 的回傳值）';

-- ---------------------------------------------------------------------
-- admin_add_recruitment：新增一筆招商資訊（App「新增招商資訊」）
--   p_recruitment 的欄位見 private.parse_recruitment_input。
--   - 可信度由確認方式決定：官方公告 → official_confirmed，電話、現場 → staff_verified；verified_at＝現在。
--   - 場地不存在、已刪除或已合併 → PT404（草稿也可以加：場地要先補齊資料才發佈）。
--   - 同一場地已有內容完全相同的未刪除招商 → PT409（檢查前先取這個場地的 advisory lock）。
--   回傳存好的那一筆（private.recruitment_json）。
-- ---------------------------------------------------------------------
create or replace function public.admin_add_recruitment(
  p_venue_id uuid,
  p_recruitment jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
  v_source uuid;
  v_level public.verification_level;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue_id is null then
    raise exception '缺少場地 id' using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次）：在取鎖、查場地之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;
  v := private.parse_recruitment_input(p_recruitment);

  -- 同一場地的新增、更新一次只跑一個（重複檢查與寫入之間不會被另一個請求插隊）
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_recruitment:' || p_venue_id::text, 0));

  if not exists (
    select 1 from public.venues x
    where x.id = p_venue_id and x.deleted_at is null and x.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if private.recruitment_duplicate_exists(p_venue_id, v, null) then
    raise exception '這個場地已經有一筆內容完全相同的招商資訊（剛剛送出過的話，就是已經存好了），不用重複新增'
      using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  insert into public.recruitments (
    venue_id, status, apply_window, deadline_at, result_announce_at, apply_method, apply_url, selection, quota,
    goods_restrictions, food_safety_req, required_documents, contact_note, source_id, verification_level, verified_at
  )
  values (
    p_venue_id,
    (v ->> 'status')::public.recruitment_status,
    (v ->> 'apply_window')::daterange,
    (v ->> 'deadline_at')::timestamptz,
    (v ->> 'result_announce_at')::timestamptz,
    (v ->> 'apply_method')::public.apply_method,
    v ->> 'apply_url',
    (v ->> 'selection')::public.selection_method,
    (v ->> 'quota')::int,
    v ->> 'goods_restrictions',
    v ->> 'food_safety_req',
    array(select pg_catalog.jsonb_array_elements_text(v -> 'required_documents')),
    v ->> 'contact_note',
    v_source,
    v_level,
    pg_catalog.now()
  )
  returning id into v_id;

  return private.recruitment_json(v_id);
end
$$;
comment on function public.admin_add_recruitment(uuid, jsonb, text, text) is
  'App「新增招商資訊」：同一交易內建立來源與招商；內容完全相同的不重複建立（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_update_recruitment：更新一筆招商資訊（App「更新這筆」）
--   - 整筆換成 p_recruitment（沒給的欄位清成空的）：表單一定送完整內容，不做部分更新，
--     不會留下「改了狀態、忘了清截止」的混合資料。
--   - p_version＝App 讀到的版本號；跟資料庫現在的不同 → PT409（別人或別台手機先改了，
--     或是剛剛已經送出成功、回應在路上斷了），請回去重新整理看最新內容再改，不會蓋掉別人的修改。
--   - 內容沒變也可以送：等於「重新確認仍正確」，來源與確認時間更新（新鮮度重新計算）。
--   - 改完會跟同場地另一筆未刪除的招商內容完全相同 → PT409。
--   - 找不到、已刪除，或所屬場地已刪除、已合併 → PT404。
--   取同一把場地 advisory lock 後再讀一次（並鎖住這一列），檢查版本與寫入之間不會被插隊。
-- ---------------------------------------------------------------------
create or replace function public.admin_update_recruitment(
  p_id uuid,
  p_version integer,
  p_recruitment jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
  v_venue uuid;
  v_current int;
  v_source uuid;
  v_level public.verification_level;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_id is null then
    raise exception '缺少招商資訊 id' using errcode = 'PT400';
  end if;
  if p_version is null or p_version < 1 then
    raise exception '缺少版本號（請回場地管理頁重新整理後再改）' using errcode = 'PT400';
  end if;
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;
  v := private.parse_recruitment_input(p_recruitment);

  select r.venue_id into v_venue from public.recruitments r where r.id = p_id and r.deleted_at is null;
  if v_venue is null then
    raise exception '找不到這筆招商資訊（可能已經刪除）' using errcode = 'PT404';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_recruitment:' || v_venue::text, 0));

  -- 取鎖後重讀並鎖住這一列：取鎖前讀到的可能已經被別的請求改掉或刪掉
  select r.version into v_current from public.recruitments r where r.id = p_id and r.deleted_at is null for update;
  if not found then
    raise exception '找不到這筆招商資訊（可能已經刪除）' using errcode = 'PT404';
  end if;
  if not exists (
    select 1 from public.venues x
    where x.id = v_venue and x.deleted_at is null and x.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_current <> p_version then
    raise exception '這筆招商資訊在你打開之後被改過了（剛剛送出過的話，就是已經存好了）；請回場地管理頁重新整理，看過最新內容再改'
      using errcode = 'PT409';
  end if;
  if private.recruitment_duplicate_exists(v_venue, v, p_id) then
    raise exception '這個場地已經有另一筆內容完全相同的招商資訊，不用改成一樣的' using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  update public.recruitments r
  set status = (v ->> 'status')::public.recruitment_status,
      apply_window = (v ->> 'apply_window')::daterange,
      deadline_at = (v ->> 'deadline_at')::timestamptz,
      result_announce_at = (v ->> 'result_announce_at')::timestamptz,
      apply_method = (v ->> 'apply_method')::public.apply_method,
      apply_url = v ->> 'apply_url',
      selection = (v ->> 'selection')::public.selection_method,
      quota = (v ->> 'quota')::int,
      goods_restrictions = v ->> 'goods_restrictions',
      food_safety_req = v ->> 'food_safety_req',
      required_documents = array(select pg_catalog.jsonb_array_elements_text(v -> 'required_documents')),
      contact_note = v ->> 'contact_note',
      source_id = v_source,
      verification_level = v_level,
      verified_at = pg_catalog.now()
  where r.id = p_id;

  return private.recruitment_json(p_id);
end
$$;
comment on function public.admin_update_recruitment(uuid, integer, jsonb, text, text) is
  'App「更新這筆」招商：版本號相同才整筆更新（不然 PT409），同一交易內建立新來源（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()。private 的輔助函式誰都不能直接呼叫。
-- ---------------------------------------------------------------------
revoke all on function public.admin_add_recruitment(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_add_recruitment(uuid, jsonb, text, text) to authenticated, service_role;
revoke all on function public.admin_update_recruitment(uuid, integer, jsonb, text, text) from public, anon;
grant execute on function public.admin_update_recruitment(uuid, integer, jsonb, text, text) to authenticated, service_role;

revoke execute on function private.trim_ws(text) from public, anon, authenticated;
revoke execute on function private.parse_taipei_date(jsonb, text) from public, anon, authenticated;
revoke execute on function private.parse_taipei_datetime(jsonb, text) from public, anon, authenticated;
revoke execute on function private.parse_recruitment_input(jsonb) from public, anon, authenticated;
revoke execute on function private.recruitment_duplicate_exists(uuid, jsonb, uuid) from public, anon, authenticated;
revoke execute on function private.recruitment_json(uuid) from public, anon, authenticated;
