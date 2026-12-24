-- =====================================================================
-- 攤販人生 P1 ‧ 20261225000002：寫入包更新自己寫過的攤位費與招商（ADR-0017 補充三十）
--
--   為什麼要補：市場處的空攤表每個月換新版（臺北、基隆…）。寫入包只能新增：同名的攤位費方案會被當成重複而略過，
--   招商內容不同就多一筆。「常態招商」又沒有截止日，舊的不換掉，租出去的攤位會一直顯示在招商，攤販白跑一趟。
--
--   為什麼不借用 App 的「改價」「更新這筆」：那兩支（admin_replace_fee_plan、admin_update_recruitment）是給人用的，
--   要選確認方式，會標成官方確認或本站查證、把確認時間寫成現在。Claude 只是照新版的公告抄，沒有打電話確認過
--   （同 20261211000003 招商、20261224000001 歇業、20261225000001 電話的理由）。
--
--   1. admin_end_fee_plan(p_plan_id, p_version)：結束一個還沒有人查證過的攤位費方案。
--      - 有效期間結束在昨天（存成 [開始, 今天)）：舊的留著當紀錄（資料庫鐵律 7：改價＝關閉舊期間＋新增一列），
--        場地頁只列現行與未來的方案，所以不再顯示。新的方案由同一個寫入包的攤位費檔案匯入，從今天開始。
--      - 今天才開始、或還沒開始的方案沒有「有效過」的期間（空的期間資料表不收）：改成軟刪除，寫明原因。
--      - 有人查證過（可信度不是「待驗證」）的不能結束（PT409）：以查證的為準；已經結束的也不能再結束（PT409）。
--   2. admin_put_recruitments 的每一筆多收一個選填的 replaces（{"id","version"}）：把那一筆換成新內容、新來源，
--      不是多加一筆。只換「同一個場地、沒刪除、還是待驗證」的；換完照舊是待驗證、沒有確認時間。
--      內容和原本一樣就不動（unchanged）。沒有 replaces 的照舊（內容一樣的不寫，其他新增）。
--      舊的內容留在稽核紀錄（t99_audit）。空攤都租出去了：換成狀態「已額滿」的內容，不刪除（攤販看得到為什麼沒有）。
--
--   錯誤碼照 .claude/rules/database.md：PT403 權限不足、PT400 參數錯誤、PT404 找不到、
--   PT409 版本號不符／有人查證過／已經結束。只新增、替換函式，不改任何資料表。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_end_fee_plan(p_plan_id, p_version) → jsonb
--   檢查順序：權限 → id、版本號 → 取場地鎖（和新增、改價、匯入同一把）→ 鎖住這一列重讀 → 還在不在（PT404）→
--             版本號 → 可信度 → 已經結束。
--   回傳：{"id","venue_id","version","plan_label","goods_scope","mode":"ended"|"deleted","valid_until"}
--     （valid_until＝不含的那一天，和 admin_replace_fee_plan 相同；軟刪除的是 null）
-- ---------------------------------------------------------------------
create or replace function public.admin_end_fee_plan(p_plan_id uuid, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.taipei_today();
  v_venue uuid;
  v_old public.stall_fee_plans%rowtype;
  v_row public.stall_fee_plans%rowtype;
  v_mode text;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_plan_id is null then
    raise exception '缺少攤位費方案 id' using errcode = 'PT400';
  end if;
  if p_version is null or p_version < 1 then
    raise exception '缺少版本號（請重新整理後再修改）' using errcode = 'PT400';
  end if;

  select p.venue_id into v_venue from public.stall_fee_plans p where p.id = p_plan_id;
  if v_venue is null then
    raise exception '找不到這個攤位費方案（可能已經刪除）' using errcode = 'PT404';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_add_fee_plan:' || v_venue::text, 0));
  select p.* into v_old from public.stall_fee_plans p where p.id = p_plan_id for update;
  if not found or v_old.deleted_at is not null then
    raise exception '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）' using errcode = 'PT404';
  end if;
  if not exists (
    select 1 from public.venues v
    where v.id = v_old.venue_id and v.deleted_at is null and v.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個攤位費方案在你打開之後被改過了；請重新整理，看過最新內容再修改' using errcode = 'PT409';
  end if;
  if v_old.verification_level <> 'unverified' then
    raise exception '這個攤位費方案有人查證過，不能只照新的資料結束；請用「修改這個方案」' using errcode = 'PT409';
  end if;
  if not pg_catalog.upper_inf(v_old.valid_during) and pg_catalog.upper(v_old.valid_during) <= v_today then
    raise exception '這個方案已經在 % 結束了',
      pg_catalog.to_char(pg_catalog.upper(v_old.valid_during) - 1, 'YYYY-MM-DD') using errcode = 'PT409';
  end if;

  -- 開始日是空的（一直都有效）也算「以前就開始了」
  if pg_catalog.lower_inf(v_old.valid_during) or pg_catalog.lower(v_old.valid_during) < v_today then
    v_mode := 'ended';
    update public.stall_fee_plans
       set valid_during = pg_catalog.daterange(pg_catalog.lower(v_old.valid_during), v_today)
     where id = p_plan_id
    returning * into v_row;
  else
    v_mode := 'deleted';
    update public.stall_fee_plans
       set deleted_at = pg_catalog.now(), deleted_reason = '還沒生效過就換成新的資料（寫入包）'
     where id = p_plan_id
    returning * into v_row;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'venue_id', v_row.venue_id,
    'version', v_row.version,
    'plan_label', v_row.plan_label,
    'goods_scope', v_row.goods_scope,
    'mode', v_mode,
    'valid_until', case when v_mode = 'ended' then pg_catalog.upper(v_row.valid_during) end
  );
end
$$;
comment on function public.admin_end_fee_plan(uuid, integer) is
  '寫入包結束自己寫過的攤位費方案：只限還沒有人查證過的；有效到昨天，今天才開始的改成軟刪除'
  '（管理員＋aal2；ADR-0017 補充三十）';

revoke all on function public.admin_end_fee_plan(uuid, integer) from public, anon;
grant execute on function public.admin_end_fee_plan(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- admin_put_recruitments(p_source, p_items) → jsonb（取代 20261211000003 的版本：多收 replaces）
--   p_source：{"kind","title","publisher","url"}（只收 gov_open_data／official_site／organizer_notice，一定要有網址）
--   p_items：1–200 個 {"venue_id","recruitment","replaces"?}；recruitment 的欄位見 private.parse_recruitment_input
--     （status、apply_start、apply_end、deadline_taipei、result_announce_taipei、apply_method、apply_url、selection、
--      quota、goods_restrictions、food_safety_req、required_documents、contact_note）。同一個場地在一次呼叫只能出現一次。
--     replaces：{"id","version"}＝要換掉的那一筆招商（同一個場地、沒刪除、還是待驗證、版本號相同）。
--   檢查順序：每一筆的格式與內容（第幾筆錯就報第幾筆）→ 依場地 id 取鎖 → 場地還在不在（PT404）→
--             要換掉的那一筆（不在 PT404；版本號不符、有人查證過、別筆已經一樣 PT409）→ 重複。
--   回傳：{"source_id"（沒寫任何東西時是 null）,"created","replaced","unchanged",
--          "items":[{"venue_id","action":"created"|"replaced"|"unchanged","recruitment_id"}]}
--     （順序同 p_items；unchanged 的 recruitment_id 是 null）
-- ---------------------------------------------------------------------
create or replace function public.admin_put_recruitments(p_source jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bad text[];
  v_kind public.source_kind;
  v_title text;
  v_publisher text;
  v_url text;
  v_n int;
  v_i int;
  e jsonb;
  r jsonb;
  v_venue uuid;
  v_venues uuid[] := '{}';
  v_parsed jsonb;
  v_norm jsonb[] := '{}';
  -- 要換掉的招商（沒有的是 null）：和 v_venues 同一個順序
  v_old_ids uuid[] := '{}';
  v_old_versions int[] := '{}';
  v_old public.recruitments%rowtype;
  v_msg text;
  v_lock uuid;
  v_action text[] := '{}';
  v_source uuid;
  v_new uuid;
  v_out jsonb := '[]'::jsonb;
  v_created int := 0;
  v_replaced int := 0;
  v_unchanged int := 0;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;

  -- 來源（規則同 admin_put_stall_lists） ---------------------------------
  if p_source is null or pg_catalog.jsonb_typeof(p_source) <> 'object' then
    raise exception '缺少資料來源' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_source) as k
  where k not in ('kind', 'title', 'publisher', 'url');
  if v_bad is not null then
    raise exception '資料來源不收這些欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.jsonb_each(p_source) as s
             where pg_catalog.jsonb_typeof(s.value) not in ('string', 'null')) then
    raise exception '資料來源的欄位都要是文字' using errcode = 'PT400';
  end if;
  v_kind := case p_source ->> 'kind'
              when 'gov_open_data' then 'gov_open_data'::public.source_kind
              when 'official_site' then 'official_site'::public.source_kind
              when 'organizer_notice' then 'organizer_notice'::public.source_kind
            end;
  if v_kind is null then
    raise exception '招商的來源只能是政府開放資料、官方網站，或管理／主辦單位公告' using errcode = 'PT400';
  end if;
  v_title := private.trim_ws(p_source ->> 'title');
  if v_title is null then
    raise exception '請填公告名稱（例：115年12月現代化市場攤位招商公告）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_title) > 200 or v_title ~ '[[:cntrl:]]' then
    raise exception '公告名稱不能超過 200 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  v_publisher := private.trim_ws(p_source ->> 'publisher');
  if v_publisher is not null and (pg_catalog.char_length(v_publisher) > 100 or v_publisher ~ '[[:cntrl:]]') then
    raise exception '發布單位不能超過 100 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  if v_kind = 'gov_open_data' and v_publisher is null then
    raise exception '政府開放資料要填發布機關（會寫在場地頁的出處）' using errcode = 'PT400';
  end if;
  v_url := private.trim_ws(p_source ->> 'url');
  if v_url is null then
    raise exception '招商一定要附公告的網址' using errcode = 'PT400';
  end if;
  if not private.is_safe_https_url(v_url) then
    raise exception '網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;

  -- 招商：全部先檢查（有一筆不對就整批不寫） -------------------------------
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception '缺少招商資料（要是陣列）' using errcode = 'PT400';
  end if;
  v_n := pg_catalog.jsonb_array_length(p_items);
  if v_n < 1 or v_n > 200 then
    raise exception '一次寫 1–200 個場地的招商（收到 % 個）', v_n using errcode = 'PT400';
  end if;

  for v_i in 0 .. v_n - 1 loop
    e := p_items -> v_i;
    if pg_catalog.jsonb_typeof(e) is distinct from 'object' then
      raise exception '第 % 筆招商要是物件', v_i + 1 using errcode = 'PT400';
    end if;
    select pg_catalog.array_agg(k order by k) into v_bad
    from pg_catalog.jsonb_object_keys(e) as k
    where k not in ('venue_id', 'recruitment', 'replaces');
    if v_bad is not null then
      raise exception '第 % 筆招商不收這些欄位：%', v_i + 1, pg_catalog.array_to_string(v_bad, ', ')
        using errcode = 'PT400';
    end if;
    if pg_catalog.jsonb_typeof(e -> 'venue_id') is distinct from 'string'
       or (e ->> 'venue_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception '第 % 筆招商的場地代碼不對', v_i + 1 using errcode = 'PT400';
    end if;
    v_venue := (e ->> 'venue_id')::uuid;
    if v_venue = any (v_venues) then
      raise exception '第 % 筆招商：同一個場地在這次寫入出現兩次', v_i + 1 using errcode = 'PT400';
    end if;
    v_venues := v_venues || v_venue;

    -- 要換掉的那一筆：剛好 id、version 兩個欄位（少一個或型別不對都不猜）；沒有這個鍵＝新增
    r := e -> 'replaces';
    if r is not null then
      if pg_catalog.jsonb_typeof(r) <> 'object'
         or (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(r) as k)
            is distinct from array['id', 'version']
         or pg_catalog.jsonb_typeof(r -> 'id') <> 'string'
         or (r ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or pg_catalog.jsonb_typeof(r -> 'version') <> 'number'
         or (r ->> 'version') !~ '^[1-9][0-9]{0,8}$' then
        raise exception '第 % 筆招商：要換掉的那一筆要寫代碼與版本號', v_i + 1 using errcode = 'PT400';
      end if;
    end if;
    v_old_ids := pg_catalog.array_append(v_old_ids, (r ->> 'id')::uuid);
    v_old_versions := pg_catalog.array_append(v_old_versions, (r ->> 'version')::int);

    -- 欄位規則和 App 的表單相同；訊息前面加上第幾筆（寫入包的報告要指得出是哪一個場地）
    begin
      v_parsed := private.parse_recruitment_input(e -> 'recruitment');
    exception
      when sqlstate 'PT400' then
        get stacked diagnostics v_msg = message_text;
        raise exception '第 % 筆招商：%', v_i + 1, v_msg using errcode = 'PT400';
    end;
    if v_parsed ->> 'status' = 'open'
       and v_parsed ->> 'deadline_at' is null
       and pg_catalog.upper((v_parsed ->> 'apply_window')::daterange) is null then
      raise exception '第 % 筆招商：「招商中」要寫報名結束日或截止時間（不然過了期限還會一直顯示招商中）', v_i + 1
        using errcode = 'PT400';
    end if;
    v_norm := pg_catalog.array_append(v_norm, v_parsed);
  end loop;

  -- 依場地 id 排序取鎖（和 App 的新增、更新招商同一把），再確認場地還在、是不是已經有一樣的 ----
  for v_lock in select x from pg_catalog.unnest(v_venues) as x order by x loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_recruitment:' || v_lock::text, 0));
  end loop;
  for v_i in 1 .. v_n loop
    if not exists (select 1 from public.venues v
                   where v.id = v_venues[v_i] and v.deleted_at is null and v.status <> 'merged') then
      raise exception '第 % 筆招商：找不到場地（可能已刪除或合併）', v_i using errcode = 'PT404';
    end if;
    if v_old_ids[v_i] is null then
      v_action := pg_catalog.array_append(v_action,
        case when private.recruitment_duplicate_exists(v_venues[v_i], v_norm[v_i], null) then 'unchanged'
             else 'created' end);
      continue;
    end if;
    -- 要換掉的：鎖住再比版本號（檢查與寫入之間別人改不了）
    select x.* into v_old from public.recruitments x where x.id = v_old_ids[v_i] for update;
    if not found or v_old.deleted_at is not null or v_old.venue_id <> v_venues[v_i] then
      raise exception '第 % 筆招商：找不到要換掉的那一筆（可能已經刪除，或不是這個場地的）', v_i using errcode = 'PT404';
    end if;
    if v_old.version <> v_old_versions[v_i] then
      raise exception '第 % 筆招商：要換掉的那一筆被改過了，要看過最新內容再換', v_i using errcode = 'PT409';
    end if;
    if v_old.verification_level <> 'unverified' then
      raise exception '第 % 筆招商：要換掉的那一筆有人查證過，以查證的為準', v_i using errcode = 'PT409';
    end if;
    -- 別筆已經是這個內容：換完會變成兩筆一樣的；悄悄略過的話，舊的那筆又會一直掛著，所以停下來讓人看
    if private.recruitment_duplicate_exists(v_venues[v_i], v_norm[v_i], v_old.id) then
      raise exception '第 % 筆招商：這個場地已經有另一筆內容一樣的招商，不能再換成一樣的', v_i using errcode = 'PT409';
    end if;
    -- 和自己一樣：沒有要改的
    v_action := pg_catalog.array_append(v_action,
      case when private.recruitment_duplicate_exists(v_venues[v_i], v_norm[v_i], null) then 'unchanged'
           else 'replaced' end);
  end loop;

  -- 寫入 ----------------------------------------------------------------
  if v_action && array['created', 'replaced'] then
    insert into public.data_sources (kind, title, publisher, url, license, attribution_text, may_redistribute, retrieved_at)
    values (
      v_kind, v_title, v_publisher, v_url,
      case when v_kind = 'gov_open_data' then 'ogdl_tw_v1'::public.source_license else 'fact_only'::public.source_license end,
      case when v_kind = 'gov_open_data'
           then pg_catalog.format('%s「%s」，依政府資料開放授權條款第1版提供', v_publisher, v_title) end,
      v_kind = 'gov_open_data',
      pg_catalog.now())
    returning id into v_source;
  end if;

  for v_i in 1 .. v_n loop
    if v_action[v_i] = 'unchanged' then
      v_unchanged := v_unchanged + 1;
      v_out := v_out || pg_catalog.jsonb_build_object(
        'venue_id', v_venues[v_i], 'action', 'unchanged', 'recruitment_id', null);
      continue;
    end if;
    e := v_norm[v_i];
    if v_action[v_i] = 'replaced' then
      -- 整筆換掉（沒給的欄位清成空的，同 admin_update_recruitment）；可信度本來就是待驗證、沒有確認時間
      update public.recruitments x
      set status = (e ->> 'status')::public.recruitment_status,
          apply_window = (e ->> 'apply_window')::daterange,
          deadline_at = (e ->> 'deadline_at')::timestamptz,
          result_announce_at = (e ->> 'result_announce_at')::timestamptz,
          apply_method = (e ->> 'apply_method')::public.apply_method,
          apply_url = e ->> 'apply_url',
          selection = (e ->> 'selection')::public.selection_method,
          quota = (e ->> 'quota')::int,
          goods_restrictions = e ->> 'goods_restrictions',
          food_safety_req = e ->> 'food_safety_req',
          required_documents = array(select pg_catalog.jsonb_array_elements_text(e -> 'required_documents')),
          contact_note = e ->> 'contact_note',
          source_id = v_source,
          verified_at = null
      where x.id = v_old_ids[v_i];
      v_replaced := v_replaced + 1;
      v_out := v_out || pg_catalog.jsonb_build_object(
        'venue_id', v_venues[v_i], 'action', 'replaced', 'recruitment_id', v_old_ids[v_i]);
      continue;
    end if;
    insert into public.recruitments (
      venue_id, status, apply_window, deadline_at, result_announce_at, apply_method, apply_url, selection, quota,
      goods_restrictions, food_safety_req, required_documents, contact_note, source_id, verification_level, verified_at
    )
    values (
      v_venues[v_i],
      (e ->> 'status')::public.recruitment_status,
      (e ->> 'apply_window')::daterange,
      (e ->> 'deadline_at')::timestamptz,
      (e ->> 'result_announce_at')::timestamptz,
      (e ->> 'apply_method')::public.apply_method,
      e ->> 'apply_url',
      (e ->> 'selection')::public.selection_method,
      (e ->> 'quota')::int,
      e ->> 'goods_restrictions',
      e ->> 'food_safety_req',
      array(select pg_catalog.jsonb_array_elements_text(e -> 'required_documents')),
      e ->> 'contact_note',
      v_source,
      'unverified',
      null
    )
    returning id into v_new;
    v_created := v_created + 1;
    v_out := v_out || pg_catalog.jsonb_build_object(
      'venue_id', v_venues[v_i], 'action', 'created', 'recruitment_id', v_new);
  end loop;

  return pg_catalog.jsonb_build_object(
    'source_id', v_source, 'created', v_created, 'replaced', v_replaced, 'unchanged', v_unchanged, 'items', v_out);
end
$$;
comment on function public.admin_put_recruitments(jsonb, jsonb) is
  '寫入包寫招商：同一份公告的多個場地（管理員＋aal2；內容一樣的不寫；可以換掉還沒有人查證過的那一筆；一律待驗證；'
  'ADR-0017 補充二十、三十）';

revoke all on function public.admin_put_recruitments(jsonb, jsonb) from public, anon;
grant execute on function public.admin_put_recruitments(jsonb, jsonb) to authenticated, service_role;
