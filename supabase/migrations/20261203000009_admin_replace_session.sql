-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000009：App 內管理模式「修改／結束營業時段」
--   - private.normalize_session(p_session)：營業時段輸入的檢查與整理，從 admin_add_session 原封不動抽出
--     （錯誤訊息、檢查順序都一樣）。新增與修改共用同一套規則：不會一邊收、一邊擋。
--   - admin_add_session：改用上面的函式，行為不變（SQL 測試 89 一行都沒改，要全過）。
--   - admin_replace_session(p_session_id, p_version, p_mode, p_effective_from, p_session, p_method, p_evidence_url)：
--       p_mode = 'change'（從某天起改了：時間、營業日、類型或備註）：舊時段的有效期間結束在生效日前一天
--         （存成 [開始, 生效日)），新時段從生效日開始，沿用舊時段的結束日（App 建的時段沒有結束日）。
--         舊時段留著當紀錄、沿用自己的來源（與修改攤位費相同）。生效日要晚於舊時段的開始日（同一天＝原本就填錯了，
--         請用更正）、一年前到一年內、在舊時段結束之前。
--       p_mode = 'correct'（原本就填錯了）：舊時段軟刪除（deleted_reason 寫「更正」），新時段沿用舊時段的有效期間。
--         錯的內容留在稽核紀錄，不再當成「曾經有效」。
--       p_mode = 'end'（不再營業）：p_effective_from＝不再營業的第一天（App 問「最後一天營業」再加 1 天）；
--         這個時段的期間結束在那一天（存成 [開始, 那一天)），沒有新時段。結束日期是這一列的新資料，
--         所以來源、可信度、確認時間改成這次的確認（結束的證據只能放在這一列；舊來源留在稽核紀錄）。
--         最後一天營業要在一年前到一年內、不早於時段的開始日；只能提早，不能延後原本設定的結束日。
--     三種都在同一個交易：檢查 → 取場地鎖（與 admin_add_session 同一把）→ 鎖住這一列、比版本號 → 寫入。
--     change／correct 的新時段：內容與新增同一套規則；來源依確認方式自動建立、可信度依確認方式、確認時間＝現在；
--     內容與原本一模一樣 → PT400（請改用「確認資料仍正確」）；與同場地另一個目前或未來有效、類型／營業日／時間都相同
--     的時段期間重疊 → PT409（與新增的重複檢查相同；已結束的舊時段是歷史，不算）。
--   - 為什麼改時間不直接改那一列：營業時段也要留歷史（哪一天起改的、改之前是什麼），與攤位費改價同一個做法；
--     更正則相反：填錯的資料不該留成「曾經有效」的期間。
--   - 權限 public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、
--     PT409 版本號不符（含連按兩次）、時段已經結束、一樣的時段期間重疊。
--   - 只新增／替換函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入；版本號由 t90_bump_version 加 1。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.normalize_session：營業時段（不含場地、期間、來源）的檢查與整理
--   規則見 20261203000002 的 admin_add_session 說明（這裡是同一份程式碼搬過來）。
--   回傳整理好的 jsonb：session_type、recurrence（固定寫法）、opens_at／closes_at（'HH:MM' 或 null）、
--   closes_next_day（兩個時間都有且收攤時間早於開始時間＝隔天收攤）、note（去前後空白，空的是 null）。
-- ---------------------------------------------------------------------
create or replace function private.normalize_session(p_session jsonb)
returns jsonb
language plpgsql
stable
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
begin
  if p_session is null or pg_catalog.jsonb_typeof(p_session) <> 'object' then
    raise exception '時段資料必須是 JSON 物件' using errcode = 'PT400';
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

  return pg_catalog.jsonb_build_object(
    'session_type', v_type,
    'recurrence', v_rule,
    'opens_at', pg_catalog.to_char(v_open, 'HH24:MI'),
    'closes_at', pg_catalog.to_char(v_close, 'HH24:MI'),
    'closes_next_day', v_next_day,
    'note', v_note
  );
end
$$;
comment on function private.normalize_session(jsonb) is
  '營業時段輸入的檢查與整理（類型、營業日固定寫法、HH:MM、跨午夜、備註）；admin_add_session／admin_replace_session 共用';

-- ---------------------------------------------------------------------
-- admin_add_session：改用共用的檢查（規則、錯誤訊息、回傳都不變；說明見 20261203000002）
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
  v_n jsonb;
  v_type text;
  v_rule jsonb;
  v_open time;
  v_close time;
  v_next_day boolean;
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
  v_n := private.normalize_session(p_session);
  v_type := v_n ->> 'session_type';
  v_rule := v_n -> 'recurrence';
  v_open := (v_n ->> 'opens_at')::time;
  v_close := (v_n ->> 'closes_at')::time;
  v_next_day := (v_n ->> 'closes_next_day')::boolean;
  v_note := v_n ->> 'note';

  -- 同一場地的新增與修改一次只跑一個（重複檢查與寫入之間不會被另一個請求插隊）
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
-- admin_replace_session：修改或結束營業時段（App「修改／結束這個時段」）
--   p_version：打開畫面時讀到的時段版本號（別人先改過，或剛剛已經改好了 → PT409）。
--   p_mode：'change'（要給 p_effective_from＝新時段的第一天、p_session）、'correct'（p_effective_from 要是 null、
--           要給 p_session）、'end'（要給 p_effective_from＝不再營業的第一天、p_session 要是 null）。
--   p_session：新時段的完整內容（與 admin_add_session 同一套規則；整份換掉，不是只送改了的欄位）。
--   回傳結果那一列：change／correct 是新時段，end 是結束的這個時段（格式同 admin_add_session，另加 valid_from、
--   valid_until、mode、replaced_id（被取代的時段；end 是 null）、replaced_until（change 的生效日，其他是 null））。
-- ---------------------------------------------------------------------
create or replace function public.admin_replace_session(
  p_session_id uuid,
  p_version integer,
  p_mode text,
  p_effective_from date,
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
  v_today date := public.taipei_today();
  v_n jsonb;
  v_type text;
  v_rule jsonb;
  v_open time;
  v_close time;
  v_next_day boolean;
  v_note text;
  v_venue uuid;
  v_old public.venue_sessions%rowtype;
  v_range daterange;
  v_source uuid;
  v_level public.verification_level;
  v_row public.venue_sessions%rowtype;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_session_id is null then
    raise exception '缺少營業時段 id' using errcode = 'PT400';
  end if;
  if p_version is null or p_version < 1 then
    raise exception '缺少版本號（請重新整理後再修改）' using errcode = 'PT400';
  end if;
  if p_mode is null or p_mode not in ('change', 'correct', 'end') then
    raise exception '修改方式只能是從某天起改（change）、更正（correct）或結束營業（end）' using errcode = 'PT400';
  end if;
  if p_mode = 'change' and p_effective_from is null then
    raise exception '從某天起改要填新的時段從哪一天開始' using errcode = 'PT400';
  end if;
  if p_mode = 'correct' and p_effective_from is not null then
    raise exception '更正不用填日期（沿用原本時段的期間）' using errcode = 'PT400';
  end if;
  if p_mode = 'end' and p_effective_from is null then
    raise exception '結束營業要填從哪一天起不再營業' using errcode = 'PT400';
  end if;
  if p_mode = 'end' and p_session is not null then
    raise exception '結束營業不用填時段內容' using errcode = 'PT400';
  end if;
  if p_mode <> 'end' and (p_session is null or pg_catalog.jsonb_typeof(p_session) <> 'object') then
    raise exception '時段資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次，含公告網址）：在取鎖、查時段之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;
  if p_mode <> 'end' then
    v_n := private.normalize_session(p_session);
    v_type := v_n ->> 'session_type';
    v_rule := v_n -> 'recurrence';
    v_open := (v_n ->> 'opens_at')::time;
    v_close := (v_n ->> 'closes_at')::time;
    v_next_day := (v_n ->> 'closes_next_day')::boolean;
    v_note := v_n ->> 'note';
  end if;

  -- 先查時段屬於哪個場地，取與 admin_add_session 同一把場地鎖，再鎖住這一列重讀（期間、版本以鎖住後的為準）
  select s.venue_id into v_venue from public.venue_sessions s where s.id = p_session_id;
  if v_venue is null then
    raise exception '找不到這個營業時段（可能已經刪除）' using errcode = 'PT404';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_add_session:' || v_venue::text, 0));
  select s.* into v_old from public.venue_sessions s where s.id = p_session_id for update;
  if not found or v_old.deleted_at is not null then
    raise exception '找不到這個營業時段（可能已經刪除，或剛剛更正過了）' using errcode = 'PT404';
  end if;
  -- 取鎖前讀到的場地與鎖住後的不同（時段剛好被改到別的場地）：鎖的不是要寫的那個場地，不能往下做
  if v_old.venue_id <> v_venue then
    raise exception '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  if not exists (
    select 1 from public.venues v
    where v.id = v_venue and v.deleted_at is null and v.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  if not pg_catalog.upper_inf(v_old.valid_during) and pg_catalog.upper(v_old.valid_during) <= v_today then
    raise exception '這個時段已經在 % 結束，不能再修改；現在的營業時間請修改現行的時段，或新增時段',
      pg_catalog.to_char(pg_catalog.upper(v_old.valid_during) - 1, 'YYYY-MM-DD') using errcode = 'PT409';
  end if;

  if p_mode = 'change' then
    if not pg_catalog.lower_inf(v_old.valid_during) and p_effective_from <= pg_catalog.lower(v_old.valid_during) then
      raise exception '新的時段開始日要晚於原本時段的開始日（%）；原本就填錯了請選「更正」',
        pg_catalog.to_char(pg_catalog.lower(v_old.valid_during), 'YYYY-MM-DD') using errcode = 'PT400';
    end if;
    if p_effective_from < v_today - 365 then
      raise exception '新的時段開始日最早只能是一年前' using errcode = 'PT400';
    end if;
    if p_effective_from > v_today + 365 then
      raise exception '新的時段開始日最晚只能是一年內' using errcode = 'PT400';
    end if;
    if not pg_catalog.upper_inf(v_old.valid_during) and p_effective_from >= pg_catalog.upper(v_old.valid_during) then
      raise exception '新的時段開始日要在這個時段結束（%）之前；那之後的營業時間請新增時段',
        pg_catalog.to_char(pg_catalog.upper(v_old.valid_during) - 1, 'YYYY-MM-DD') using errcode = 'PT400';
    end if;
    v_range := pg_catalog.daterange(p_effective_from, pg_catalog.upper(v_old.valid_during));
  elsif p_mode = 'correct' then
    v_range := v_old.valid_during;
  else
    -- 結束：訊息以「最後一天營業」（p_effective_from 的前一天）說明，與 App 問的一樣
    if not pg_catalog.lower_inf(v_old.valid_during) and p_effective_from <= pg_catalog.lower(v_old.valid_during) then
      raise exception '最後一天營業不能早於這個時段的開始日（%）',
        pg_catalog.to_char(pg_catalog.lower(v_old.valid_during), 'YYYY-MM-DD') using errcode = 'PT400';
    end if;
    if p_effective_from - 1 < v_today - 365 then
      raise exception '最後一天營業最早只能是一年前' using errcode = 'PT400';
    end if;
    if p_effective_from - 1 > v_today + 365 then
      raise exception '最後一天營業最晚只能是一年內' using errcode = 'PT400';
    end if;
    -- 只能提早：延後會跟「從某天起改」接在後面的新時段重疊，App 分不出來是不是同一個時段的延續
    if not pg_catalog.upper_inf(v_old.valid_during) and p_effective_from >= pg_catalog.upper(v_old.valid_during) then
      raise exception '這個時段原本就設定最後一天是 %；只能改成更早的日期（要延後請找 Claude）',
        pg_catalog.to_char(pg_catalog.upper(v_old.valid_during) - 1, 'YYYY-MM-DD') using errcode = 'PT400';
    end if;
  end if;

  if p_mode <> 'end' then
    -- 內容一模一樣：改了等於切出一段一樣的新期間（或刪掉再建一樣的）；舊資料沒整理過也比得到
    if v_old.session_type::text = v_type
       and private.normalize_recurrence(v_old.recurrence) = v_rule
       and v_old.opens_at is not distinct from v_open
       and v_old.closes_at is not distinct from v_close
       and nullif(pg_catalog.btrim(v_old.note), '') is not distinct from v_note then
      raise exception '內容和原本一樣，沒有要改的地方；資料仍正確請用「確認資料仍正確」' using errcode = 'PT400';
    end if;
    -- 同一場地其他時段（不含這一筆）類型、營業日、時間都相同、目前或未來有效、期間重疊 → 擋下
    -- （備註不算，與新增的重複檢查相同；已結束的是歷史，不算）
    if exists (
      select 1 from public.venue_sessions s
      where s.venue_id = v_venue
        and s.id <> p_session_id
        and s.deleted_at is null
        and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
        and s.valid_during && v_range
        and s.session_type::text = v_type
        and private.normalize_recurrence(s.recurrence) = v_rule
        and s.opens_at is not distinct from v_open
        and s.closes_at is not distinct from v_close
    ) then
      raise exception '這個場地已經有另一個一樣的時段（類型、營業日、時間都相同），期間會重疊；請改那一個時段，或把這一個結束'
        using errcode = 'PT409';
    end if;
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  if p_mode = 'end' then
    update public.venue_sessions
       set valid_during = pg_catalog.daterange(pg_catalog.lower(v_old.valid_during), p_effective_from),
           source_id = v_source, verification_level = v_level, verified_at = pg_catalog.now()
     where id = p_session_id
    returning * into v_row;
  else
    if p_mode = 'change' then
      update public.venue_sessions
         set valid_during = pg_catalog.daterange(pg_catalog.lower(v_old.valid_during), p_effective_from)
       where id = p_session_id;
    else
      update public.venue_sessions
         set deleted_at = pg_catalog.now(), deleted_reason = '更正（App 修改營業時段）'
       where id = p_session_id;
    end if;
    insert into public.venue_sessions (
      venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, note,
      valid_during, source_id, verification_level, verified_at
    )
    values (
      v_venue, v_type::public.session_type, v_rule, v_open, v_close, v_next_day, v_note,
      v_range, v_source, v_level, pg_catalog.now()
    )
    returning * into v_row;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'venue_id', v_row.venue_id,
    'version', v_row.version,
    'session_type', v_row.session_type::text,
    'recurrence', v_row.recurrence,
    'opens_at', pg_catalog.to_char(v_row.opens_at, 'HH24:MI'),
    'closes_at', pg_catalog.to_char(v_row.closes_at, 'HH24:MI'),
    'closes_next_day', v_row.closes_next_day,
    'note', v_row.note,
    'valid_from', pg_catalog.lower(v_row.valid_during),
    'valid_until', pg_catalog.upper(v_row.valid_during),
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level,
    'verified_at', v_row.verified_at,
    'mode', p_mode,
    'replaced_id', case when p_mode <> 'end' then p_session_id end,
    'replaced_until', case when p_mode = 'change' then p_effective_from end
  );
end
$$;
comment on function public.admin_replace_session(uuid, integer, text, date, jsonb, text, text) is
  'App「修改／結束這個時段」：從某天起改＝舊時段期間結束在生效日、新增新時段；更正＝舊時段軟刪除、新時段沿用期間；'
  '結束＝期間結束在不再營業的第一天（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：private 的輔助函式只給 admin_* RPC 內部用；RPC 不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke execute on function private.normalize_session(jsonb) from public, anon, authenticated;
revoke all on function public.admin_add_session(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_add_session(uuid, jsonb, text, text) to authenticated, service_role;
revoke all on function public.admin_replace_session(uuid, integer, text, date, jsonb, text, text) from public, anon;
grant execute on function public.admin_replace_session(uuid, integer, text, date, jsonb, text, text) to authenticated, service_role;
