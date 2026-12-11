-- =====================================================================
-- 攤販人生 P1 ‧ 20261211000003：寫入包寫招商 admin_put_recruitments（ADR-0017 補充二十）
--
--   為什麼要另一支函式：寫入包（Claude 直接寫入正式資料庫，ADR-0017）一律走 App 的 RPC，但 App 的「新增招商」
--   admin_add_recruitment 是給人用的——確認方式只有電話、現場、官方公告，選官方公告會把可信度標成「官方確認」、
--   寫確認時間。Claude 寫入的資料一律是「待驗證」、沒有確認時間（沒有人打電話或到現場確認過；創辦人看過按
--   「仍正確」才算確認），借用那支會讓沒人確認過的招商看起來確認過。CSV 匯入（import_batches）沒有招商這種資料，
--   要加就得改 import_batches.entity_type 的 CHECK（改既有資料表），所以照 admin_put_stall_lists（20261211000002）
--   的做法另開一支寫入包專用的。
--
--   admin_put_recruitments(p_source, p_items)：管理員（aal2）一次寫入同一份公告裡多個場地的招商。
--     - 來源只收政府開放資料、官方網站、管理或主辦單位公告，而且一定要附網址（直接寫入的規則，同攤位清單）。
--     - 招商內容的欄位規則和 App 的表單完全相同（private.parse_recruitment_input），再多一條：
--       「招商中」一定要有報名結束日或截止時間。App 的表單不強制（人會回來改成「已截止」）；寫入包不會回來改，
--       沒有結束日的「招商中」過了期限還會一直顯示招商中，攤販照著去報名就白跑一趟。
--     - 同一個場地已經有內容完全相同的未刪除招商：不寫（unchanged；和 App 新增時的重複檢查同一支
--       private.recruitment_duplicate_exists）。內容不同的照樣新增：同一個場地可以有好幾次招商，場地層級的狀態
--       依優先序挑一筆（招商中 > 常態招商 > 尚未公告 > 已額滿 > 已截止）。
--     - 全部檢查通過才寫（第二筆錯，第一筆也不寫）；有要寫的才建一筆 data_sources（同一次呼叫共用一筆）。
--     - 一律「待驗證」、沒有確認時間；稽核由既有的 t99_audit 寫入（data_sources、recruitments 都有）。
--     - 取跟 App 新增、更新招商同一把場地 advisory lock（'admin_recruitment:' || 場地 id），重複檢查和寫入之間
--       不會被 App 的新增插隊；好幾個場地依 id 排序取鎖，兩個寫入同時跑也不會互相卡死。
--   權限：先檢查管理員（沒權限的人不會先看到參數錯誤，測試 46 A3）；錯誤碼 PT400 參數錯誤、PT403 權限不足、
--   PT404 找不到場地。只新增函式，不改任何資料表。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_put_recruitments(p_source, p_items) → jsonb
--   p_source：{"kind","title","publisher","url"}（只收 gov_open_data／official_site／organizer_notice，一定要有網址）
--   p_items：1–200 個 {"venue_id","recruitment"}；recruitment 的欄位見 private.parse_recruitment_input
--     （status、apply_start、apply_end、deadline_taipei、result_announce_taipei、apply_method、apply_url、selection、
--      quota、goods_restrictions、food_safety_req、required_documents、contact_note）。同一個場地在一次呼叫只能出現一次。
--   檢查順序：每一筆的格式與內容（第幾筆錯就報第幾筆）→ 依場地 id 取鎖 → 場地還在不在（PT404）→ 重複。
--   回傳：{"source_id"（沒寫任何東西時是 null）,"created","unchanged",
--          "items":[{"venue_id","action","recruitment_id"}]}（順序同 p_items；unchanged 的 recruitment_id 是 null）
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
  v_venue uuid;
  v_venues uuid[] := '{}';
  v_parsed jsonb;
  v_norm jsonb[] := '{}';
  v_msg text;
  v_lock uuid;
  v_action text[] := '{}';
  v_source uuid;
  v_new uuid;
  v_out jsonb := '[]'::jsonb;
  v_created int := 0;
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
    where k not in ('venue_id', 'recruitment');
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
    v_action := pg_catalog.array_append(v_action,
      case when private.recruitment_duplicate_exists(v_venues[v_i], v_norm[v_i], null) then 'unchanged'
           else 'created' end);
  end loop;

  -- 寫入 ----------------------------------------------------------------
  if 'created' = any (v_action) then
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
    'source_id', v_source, 'created', v_created, 'unchanged', v_unchanged, 'items', v_out);
end
$$;
comment on function public.admin_put_recruitments(jsonb, jsonb) is
  '寫入包寫招商：同一份公告的多個場地（管理員＋aal2；內容一樣的不寫；一律待驗證；ADR-0017 補充二十）';

revoke all on function public.admin_put_recruitments(jsonb, jsonb) from public, anon;
grant execute on function public.admin_put_recruitments(jsonb, jsonb) to authenticated, service_role;
