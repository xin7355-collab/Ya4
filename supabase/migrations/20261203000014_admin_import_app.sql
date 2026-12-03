-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000014：App 內 CSV 匯入（APP_SPEC §4.10 第 7 項）
--   既有的 admin_create_import_batch／admin_import_rows／admin_apply_import_batch（20261130000011、
--   20261203000003）是給 Dashboard 用的：來源要先在別處建好、錯誤訊息有給工程師看的字。
--   App 從 iPhone 匯入還缺三件事，這支 migration 補上：
--
--   - admin_start_import(p_entity_type, p_file_name, p_source)：同一個交易建立「資料來源」與匯入批次。
--       每筆易變事實都要有來源（CLAUDE.md、DATABASE.md §6.7）；App 沒有地方另外建來源，分兩次呼叫的話
--       中間斷線會留下沒有批次的來源。p_source 只收 kind、title、publisher、url 四個鍵：
--       - kind：gov_open_data（政府開放資料）／organizer_notice（管理或主辦單位提供的名單）／
--         official_site（官方網站）／other（自己整理）。電話、現場不在這裡：那是一筆一筆確認的方式，
--         匯入的資料一律先是「待驗證」，確認後用「確認資料仍正確」更新來源（APP_SPEC §4.10 匯入流程第 5 點）。
--       - title 1–200 字、publisher ≤ 100 字（去頭尾空白含全形，不能有控制字元）；政府開放資料一定要有
--         發布機關（場地頁的出處要寫是誰的資料）。
--       - url：政府開放資料、官方網站必填；網址規則同 private.is_safe_https_url（公開顯示、也可能被點開）。
--       - 授權：政府開放資料記成「政府資料開放授權條款第1版」（ogdl_tw_v1，可再散布，出處文字自動產生，
--         場地頁顯示）；其他一律 fact_only（只用事實＋附出處）。不讓 App 選授權：選錯的後果是違反授權，
--         而臺灣政府開放資料平臺都用這一版；不是的話請選「自己整理」並在名稱寫清楚。
--       批次標記 owns_source = true：放棄批次時只刪「這個批次自己建的」來源，不會刪到 Dashboard 預先建好、
--       之後要重複使用的來源。
--   - admin_list_import_batches(p_limit)：最近的匯入批次（新到舊），列數依處理結果即時計算
--       （新增／略過／有問題／還沒處理），給 App 的「最近的匯入」與中斷後繼續用。
--   - admin_cancel_import_batch(p_batch_id)：放棄一個沒有完成的匯入。
--       - 還沒有任何一列處理過（上傳到一半斷線、或上傳完還沒開始套用）：整個批次刪掉（列跟著刪），
--         這個批次自己建的來源也刪掉（沒有任何資料用到它的話）。場地一筆都還沒寫，刪掉最乾淨。
--       - 已經開始套用（有些列已經新增）：已處理的不動，還沒處理的列全部標成「略過」，批次結束。
--         不提供「復原已新增的場地」：新增的都是草稿，個別用「刪除建錯的場地」處理（下架）。
--       - 已經結束（applied／failed）→ PT409；錯誤列仍可用 admin_resolve_import_row（Dashboard）處理。
--   - admin_apply_import_batch 換掉（其他行為與 20261203000003 相同）：
--       1. 場地列的文字欄位在伺服器再檢查一次並去頭尾空白（含全形）：名稱 1–100 字、地址 ≤ 200、
--          管理或主辦單位 ≤ 100、簡介 ≤ 1000、電話 ≤ 30、別名 ≤ 20 個且每個 ≤ 100 字、
--          官方網站與社群專頁用 private.is_safe_https_url。長度上限與 App 的新增場地相同；
--          原本只靠資料表的 CHECK（英文訊息）或完全沒有上限（地址、管理單位）。
--       2. 同一區已有同名場地（唯一索引 venues_district_name_uidx）：原本整句英文的 unique_violation 記在錯誤列，
--          現在寫成中文並記下既有場地（match_venue_id），與 150 公尺內同名的「疑似重複」一樣，App 可以直接打開那個場地。
--       3. 「疑似重複」的說明不再叫人用 admin_resolve_import_row（給工程師看的字），改成管理員下一步能做什麼。
--
--   權限：與其他 App 管理 RPC 相同，管理員（aal2）以外 → PT403；參數錯誤 → PT400；找不到 → PT404；
--   狀態不對 → PT409（App 只顯示 PT4xx 的中文訊息）。既有四支匯入 RPC 的錯誤碼不動（Dashboard 與測試 70 依賴）。
--   只增不改：不修改任何已部署的 migration；import_batches 加的欄位有預設值，不重寫資料表。
-- =====================================================================

set local lock_timeout = '5s';

alter table private.import_batches
  add column owns_source boolean not null default false;
comment on column private.import_batches.owns_source is
  'true＝來源是 admin_start_import 為這個批次建的（放棄批次時可以一起刪）；false＝外部提供的來源，不刪';

-- ---------------------------------------------------------------------
-- admin_start_import(p_entity_type, p_file_name, p_source) → jsonb
--   {"batch_id","source_id","entity_type","file_name","status":"uploaded"}
-- ---------------------------------------------------------------------
create or replace function public.admin_start_import(p_entity_type text, p_file_name text, p_source jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_file text;
  v_bad text[];
  v_kind public.source_kind;
  v_title text;
  v_publisher text;
  v_url text;
  v_source uuid;
  v_batch uuid;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_entity_type is null or p_entity_type not in ('venues', 'venue_sessions', 'stall_fee_plans') then
    raise exception '資料類型只能是場地、營業時段或攤位費' using errcode = 'PT400';
  end if;

  v_file := private.trim_ws(p_file_name);
  if v_file is not null and (pg_catalog.char_length(v_file) > 200 or v_file ~ '[[:cntrl:]]') then
    raise exception '檔名不能超過 200 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;

  if p_source is null or pg_catalog.jsonb_typeof(p_source) <> 'object' then
    raise exception '缺少資料來源' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_source) as k
  where k not in ('kind', 'title', 'publisher', 'url');
  if v_bad is not null then
    raise exception '資料來源不收這些欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.jsonb_each(p_source) as e
             where pg_catalog.jsonb_typeof(e.value) not in ('string', 'null')) then
    raise exception '資料來源的欄位都要是文字' using errcode = 'PT400';
  end if;

  v_kind := case p_source ->> 'kind'
              when 'gov_open_data' then 'gov_open_data'::public.source_kind
              when 'organizer_notice' then 'organizer_notice'::public.source_kind
              when 'official_site' then 'official_site'::public.source_kind
              when 'other' then 'other'::public.source_kind
            end;
  if v_kind is null then
    raise exception '資料來源只能是政府開放資料、管理或主辦單位提供、官方網站或自己整理' using errcode = 'PT400';
  end if;

  v_title := private.trim_ws(p_source ->> 'title');
  if v_title is null then
    raise exception '請填資料名稱（例：臺中市公有零售市場一覽表）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_title) > 200 or v_title ~ '[[:cntrl:]]' then
    raise exception '資料名稱不能超過 200 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;

  v_publisher := private.trim_ws(p_source ->> 'publisher');
  if v_publisher is not null and (pg_catalog.char_length(v_publisher) > 100 or v_publisher ~ '[[:cntrl:]]') then
    raise exception '發布單位不能超過 100 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  if v_kind = 'gov_open_data' and v_publisher is null then
    raise exception '政府開放資料要填發布機關（會寫在場地頁的出處）' using errcode = 'PT400';
  end if;

  v_url := private.trim_ws(p_source ->> 'url');
  if v_url is not null and not private.is_safe_https_url(v_url) then
    raise exception '網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;
  if v_kind in ('gov_open_data', 'official_site') and v_url is null then
    raise exception '政府開放資料與官方網站要附上網址' using errcode = 'PT400';
  end if;

  insert into public.data_sources (kind, title, publisher, url, license, attribution_text, may_redistribute, retrieved_at)
  values (
    v_kind, v_title, v_publisher, v_url,
    case when v_kind = 'gov_open_data' then 'ogdl_tw_v1'::public.source_license else 'fact_only'::public.source_license end,
    case when v_kind = 'gov_open_data'
         then pg_catalog.format('%s「%s」，依政府資料開放授權條款第1版提供', v_publisher, v_title) end,
    v_kind = 'gov_open_data',
    pg_catalog.now())
  returning id into v_source;

  insert into private.import_batches (uploaded_by, entity_type, file_name, source_id, owns_source)
  values (auth.uid(), p_entity_type, v_file, v_source, true)
  returning id into v_batch;

  return pg_catalog.jsonb_build_object(
    'batch_id', v_batch, 'source_id', v_source, 'entity_type', p_entity_type,
    'file_name', v_file, 'status', 'uploaded');
end
$$;
comment on function public.admin_start_import(text, text, jsonb) is
  'App「CSV 匯入」：同一交易建立資料來源與匯入批次（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_list_import_batches(p_limit) → jsonb 陣列（新到舊）
--   [{"id","entity_type","file_name","status","source_title","total_rows","applied_rows","skipped_rows",
--     "error_rows","pending_rows","created_at","updated_at"}]
--   列數即時從 import_rows 算：批次上只存了總列數、新增、有問題三個數字（上傳與每次套用結束時更新），
--   沒有略過與還沒處理的列數；全部從列算，就不會有哪個數字和列對不上。
--   不回傳 uploaded_by（內部欄位）。
-- ---------------------------------------------------------------------
create or replace function public.admin_list_import_batches(p_limit integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception '一次列 1–50 個批次' using errcode = 'PT400';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(x.item order by x.created_at desc, x.id)
    from (
      select b.id, b.created_at,
             pg_catalog.jsonb_build_object(
               'id', b.id, 'entity_type', b.entity_type, 'file_name', b.file_name, 'status', b.status,
               'source_title', ds.title,
               'total_rows', c.total_rows, 'applied_rows', c.applied_rows, 'skipped_rows', c.skipped_rows,
               'error_rows', c.error_rows, 'pending_rows', c.pending_rows,
               'created_at', b.created_at, 'updated_at', b.updated_at) as item
      from private.import_batches b
      left join public.data_sources ds on ds.id = b.source_id
      cross join lateral (
        select pg_catalog.count(*) as total_rows,
               pg_catalog.count(*) filter (where r.applied_at is not null and r.error is null
                                             and r.action is distinct from 'skip') as applied_rows,
               pg_catalog.count(*) filter (where r.applied_at is not null and r.error is null
                                             and r.action = 'skip') as skipped_rows,
               pg_catalog.count(*) filter (where r.error is not null) as error_rows,
               pg_catalog.count(*) filter (where r.applied_at is null and r.error is null) as pending_rows
        from private.import_rows r
        where r.batch_id = b.id
      ) as c
      order by b.created_at desc, b.id
      limit p_limit
    ) as x
  ), '[]'::jsonb);
end
$$;
comment on function public.admin_list_import_batches(integer) is
  'App「最近的匯入」：最近的匯入批次與即時列數（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_cancel_import_batch(p_batch_id) → jsonb
--   {"batch_id","result":"deleted"|"stopped","skipped_rows","batch_status"}
--   deleted：還沒有任何一列處理過 → 批次（與自己建的來源）刪掉，batch_status 為 null
--   stopped：已經開始套用 → 還沒處理的列標成略過，批次結束（applied；0 列成功又有錯誤列時 failed）
-- ---------------------------------------------------------------------
create or replace function public.admin_cancel_import_batch(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b private.import_batches%rowtype;
  v_skipped int;
  v_total int;
  v_applied int;
  v_errors int;
  v_status public.import_status;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_batch_id is null then
    raise exception '缺少匯入批次 id' using errcode = 'PT400';
  end if;

  -- 與 admin_import_rows／admin_apply_import_batch 同一把列鎖：正在套用時等它結束再判斷
  select * into b from private.import_batches where id = p_batch_id for update;
  if not found then
    raise exception '找不到這個匯入（可能已經放棄了）' using errcode = 'PT404';
  end if;
  if b.status in ('applied', 'failed') then
    raise exception '這個匯入已經結束了，不能放棄' using errcode = 'PT409';
  end if;

  if not exists (select 1 from private.import_rows r where r.batch_id = b.id and r.applied_at is not null) then
    delete from private.import_batches where id = b.id;
    -- 只刪這個批次自己建的來源；還有資料用到（外鍵擋下）就留著
    if b.owns_source and b.source_id is not null
       and not exists (select 1 from private.import_batches o where o.source_id = b.source_id) then
      begin
        delete from public.data_sources ds where ds.id = b.source_id;
      exception when foreign_key_violation then
        null;
      end;
    end if;
    return pg_catalog.jsonb_build_object(
      'batch_id', b.id, 'result', 'deleted', 'skipped_rows', 0, 'batch_status', null);
  end if;

  update private.import_rows r
     set action = 'skip', applied_at = pg_catalog.now()
   where r.batch_id = b.id and r.applied_at is null and r.error is null;
  get diagnostics v_skipped = row_count;

  select pg_catalog.count(*),
         pg_catalog.count(*) filter (where r.applied_at is not null and r.error is null and r.action is distinct from 'skip'),
         pg_catalog.count(*) filter (where r.error is not null)
    into v_total, v_applied, v_errors
  from private.import_rows r
  where r.batch_id = b.id;

  -- 與 admin_apply_import_batch 的規則相同（這時已經沒有還沒處理的列）
  v_status := case when v_applied = 0 and v_errors > 0 then 'failed' else 'applied' end;
  update private.import_batches
     set status = v_status, total_rows = v_total, applied_rows = v_applied, error_rows = v_errors
   where id = b.id;

  return pg_catalog.jsonb_build_object(
    'batch_id', b.id, 'result', 'stopped', 'skipped_rows', v_skipped, 'batch_status', v_status);
end
$$;
comment on function public.admin_cancel_import_batch(uuid) is
  'App「放棄這次匯入」：沒處理過的批次整個刪掉，套用到一半的把剩下的列標成略過（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- private.import_clean_venue(p_data) → jsonb：場地匯入列的文字欄位檢查與整理
--   - 文字欄位（名稱、地址、管理或主辦單位、簡介、電話）要是 JSON 字串；去頭尾空白（含全形，private.trim_ws），
--     空的拿掉（新增＝用預設值、更新＝不改）；超過上限 → 22023（中文，記在錯誤列）
--   - 官方網站、社群專頁：去頭尾空白後要通過 private.is_safe_https_url
--   - 別名：陣列或以 , 、 ; ； ， 分隔的字串 → 去空白、去掉空的與重複的；≤ 20 個、每個 ≤ 100 字
--   上限與 App 新增場地相同（名稱 100、地址 200、管理單位 100）；簡介、電話 App 還不能填，先給寬鬆的上限。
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
      ('description', '簡介', 1000), ('contact_phone', '電話', 30),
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
  '場地匯入列的文字欄位檢查與整理（admin_apply_import_batch 用；錯誤是中文的 22023，記在錯誤列）';
revoke all on function private.import_clean_venue(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- admin_apply_import_batch(p_batch_id, p_max_rows)：換掉 20261203000003 的版本
--   與原本相同：每次 ≤ 200 列、單列錯誤記錄後跳過、座標伺服器端轉 4326、可用鍵由 private.import_allowed_keys()、
--   回傳格式、批次狀態規則、錯誤碼（42501／PT404／PT409）。
--   不同：場地列先過 private.import_clean_venue；同區同名（唯一索引）寫成中文並記下既有場地；疑似重複的說明改寫。
--   create or replace 保留原本的擁有者與 execute 授權（012：只給 authenticated、service_role）。
-- ---------------------------------------------------------------------
create or replace function public.admin_apply_import_batch(p_batch_id uuid, p_max_rows int default 200)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b private.import_batches%rowtype;
  r private.import_rows%rowtype;
  v_max int := least(greatest(coalesce(p_max_rows, 200), 1), 200);
  v_allowed text[];
  v_bad text[];
  v_raw jsonb;
  v_data jsonb;
  v_pt extensions.geometry;
  v_venue_id uuid;
  v_dup record;
  v_new_id uuid;
  v_action public.import_action;
  v_processed int := 0;
  v_applied int := 0;
  v_errors int := 0;
  v_remaining int;
  v_total int;
  v_applied_total int;
  v_error_total int;
  v_status public.import_status;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限' using errcode = '42501';
  end if;

  select * into b from private.import_batches where id = p_batch_id for update;
  if not found then
    raise exception '找不到匯入批次 %', p_batch_id using errcode = 'PT404';
  end if;
  if b.status in ('applied', 'failed') then
    raise exception '批次狀態為 %，不能再套用', b.status using errcode = 'PT409';
  end if;

  v_allowed := private.import_allowed_keys(b.entity_type);

  update private.import_batches set status = 'applying' where id = p_batch_id;

  for r in
    select * from private.import_rows
    where batch_id = p_batch_id and applied_at is null and error is null
    order by row_no
    limit v_max
    for update
  loop
    v_processed := v_processed + 1;
    begin
      v_action := coalesce(r.action, 'insert');
      if v_action = 'skip' then
        update private.import_rows set applied_at = pg_catalog.now() where id = r.id;
        continue;
      end if;

      -- 去掉 _ 開頭的備註鍵，檢查欄位
      select coalesce(pg_catalog.jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_raw
      from pg_catalog.jsonb_each(r.raw) as e
      where e.key not like '\_%';
      select pg_catalog.array_agg(k order by k) into v_bad
      from pg_catalog.jsonb_object_keys(v_raw) as k
      where k <> all (v_allowed);
      if v_bad is not null then
        raise exception '不支援的欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = '22023';
      end if;

      if b.entity_type = 'venues' then
        -- 座標轉換（伺服器端 ST_Transform → 4326）
        v_pt := null;
        if r.raw_x is not null and r.raw_y is not null then
          v_pt := extensions.st_transform(
                    extensions.st_setsrid(extensions.st_makepoint(r.raw_x::double precision, r.raw_y::double precision), r.source_crs),
                    4326);
        elsif v_raw ? 'lng' and v_raw ? 'lat' then
          v_pt := extensions.st_setsrid(
                    extensions.st_makepoint((v_raw ->> 'lng')::double precision, (v_raw ->> 'lat')::double precision), 4326);
        end if;

        if v_pt is not null and not private.point_in_taiwan(extensions.st_x(v_pt), extensions.st_y(v_pt), 1000) then
          raise exception '座標不在臺灣範圍內（需在任一縣市界 1 公里內），請確認座標系統 source_crs'
            using errcode = '22023';
        end if;

        -- 文字欄位檢查與整理（含別名字串拆開）
        v_data := private.import_clean_venue(v_raw - array['lng', 'lat']);
        if v_pt is not null then
          v_data := v_data || pg_catalog.jsonb_build_object(
            'location', extensions.st_asewkt(v_pt), 'location_method', 'import');
        end if;
        if v_data ? 'district_code' then
          v_data := v_data || '{"district_source":"manual"}'::jsonb;
        end if;

        if v_action = 'insert' then
          if coalesce(pg_catalog.btrim(v_data ->> 'name'), '') = '' then
            raise exception '缺少場地名稱 name' using errcode = '22023';
          end if;
          if v_pt is null then
            raise exception '缺少座標（raw_x/raw_y 或 lng/lat）' using errcode = '22023';
          end if;
          -- 重複偵測：150 m 內同名（normalize 後）→ 視為 update 候選，不自動新增
          select v.id, v.short_id into v_dup
          from public.venues v
          where v.deleted_at is null
            and public.normalize_zh(v.name) = public.normalize_zh(v_data ->> 'name')
            and extensions.st_dwithin(v.location, v_pt::extensions.geography, 150)
          order by v.location operator(extensions.<->) v_pt::extensions.geography
          limit 1;
          if found then
            update private.import_rows
               set match_venue_id = v_dup.id,
                   error = pg_catalog.format(
                     '疑似重複：150 公尺內已有同名場地（代碼 %s），沒有新增；是同一個地方的話不用處理，要改資料請到那個場地的管理頁',
                     v_dup.short_id)
             where id = r.id;
            v_errors := v_errors + 1;
            continue;
          end if;
          v_data := v_data || pg_catalog.jsonb_build_object('source_id', b.source_id);
          begin
            v_new_id := private.insert_from_jsonb('venues', pg_catalog.jsonb_strip_nulls(v_data));
          exception when unique_violation then
            -- 同一區已有同名場地（venues_district_name_uidx；150 公尺外）：找出最近的同名場地給管理員看
            select v.id, v.short_id into v_dup
            from public.venues v
            where v.deleted_at is null
              and v.status <> 'merged'
              and public.normalize_zh(v.name) = public.normalize_zh(v_data ->> 'name')
            order by v.location operator(extensions.<->) v_pt::extensions.geography
            limit 1;
            if not found then
              raise;  -- 不是同名（例：短代碼碰撞），交給外層記下原本的錯誤
            end if;
            update private.import_rows
               set match_venue_id = v_dup.id,
                   error = pg_catalog.format(
                     '疑似重複：同一區已有同名場地（代碼 %s），沒有新增；是同一個地方的話不用處理，不是的話請改名再匯入這一列',
                     v_dup.short_id)
             where id = r.id;
            v_errors := v_errors + 1;
            continue;
          end;
          update private.import_rows set applied_at = pg_catalog.now(), match_venue_id = v_new_id where id = r.id;
        else
          if r.match_venue_id is null then
            raise exception 'action = update 需要 match_venue_id' using errcode = '22023';
          end if;
          if not private.update_from_jsonb('venues', r.match_venue_id, v_data) then
            raise exception '找不到要更新的場地 %', r.match_venue_id using errcode = 'PT404';
          end if;
          update private.import_rows set applied_at = pg_catalog.now() where id = r.id;
        end if;

      else
        -- venue_sessions / stall_fee_plans：只支援新增
        if v_action <> 'insert' then
          raise exception '% 匯入只支援新增（action = insert）', b.entity_type using errcode = '22023';
        end if;
        v_venue_id := null;
        if v_raw ? 'venue_id' then
          select v.id into v_venue_id from public.venues v where v.id = (v_raw ->> 'venue_id')::uuid;
        elsif v_raw ? 'venue_short_id' then
          select v.id into v_venue_id from public.venues v where v.short_id = v_raw ->> 'venue_short_id';
        end if;
        if v_venue_id is null then
          raise exception '找不到對應場地（venue_id / venue_short_id）' using errcode = '22023';
        end if;

        v_data := (v_raw - array['venue_short_id', 'components'])
          || pg_catalog.jsonb_build_object('venue_id', v_venue_id, 'source_id', b.source_id);

        if b.entity_type = 'venue_sessions' then
          if pg_catalog.jsonb_typeof(v_data -> 'recurrence') = 'string' then
            v_data := v_data || pg_catalog.jsonb_build_object('recurrence', (v_data ->> 'recurrence')::jsonb);
          end if;
          if not coalesce(public.is_valid_recurrence(v_data -> 'recurrence'), false) then
            raise exception 'recurrence 格式不正確' using errcode = '22023';
          end if;
          v_new_id := private.insert_from_jsonb('venue_sessions', pg_catalog.jsonb_strip_nulls(v_data));
        else
          if b.source_id is null then
            raise exception '攤位費匯入批次必須指定 source_id' using errcode = '22023';
          end if;
          v_new_id := private.insert_from_jsonb('stall_fee_plans', pg_catalog.jsonb_strip_nulls(v_data));
          if v_raw ? 'components' then
            perform private.replace_fee_components(v_new_id, v_raw -> 'components');
          end if;
        end if;
        update private.import_rows set applied_at = pg_catalog.now(), match_venue_id = v_venue_id where id = r.id;
      end if;

      v_applied := v_applied + 1;
    exception when others then
      update private.import_rows set error = pg_catalog.left(sqlerrm, 500) where id = r.id;
      v_errors := v_errors + 1;
    end;
  end loop;

  select
    pg_catalog.count(*),
    pg_catalog.count(*) filter (where applied_at is not null and error is null and action is distinct from 'skip'),
    pg_catalog.count(*) filter (where error is not null),
    pg_catalog.count(*) filter (where applied_at is null and error is null)
  into v_total, v_applied_total, v_error_total, v_remaining
  from private.import_rows
  where batch_id = p_batch_id;

  v_status := case
    when v_remaining > 0 then 'applying'
    when v_applied_total = 0 and v_error_total > 0 then 'failed'
    else 'applied'
  end;

  update private.import_batches
     set status = v_status,
         total_rows = v_total,
         applied_rows = v_applied_total,
         error_rows = v_error_total
   where id = p_batch_id;

  return pg_catalog.jsonb_build_object(
    'processed', v_processed, 'applied', v_applied, 'errors', v_errors,
    'remaining', v_remaining, 'batch_status', v_status);
end
$$;
comment on function public.admin_apply_import_batch(uuid, int) is
  '套用匯入批次（admin）：每次 ≤ 200 列、座標伺服器端轉 4326、場地文字欄位檢查、錯誤列記錄後跳過（同區同名記下既有場地）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_start_import(text, text, jsonb) from public, anon;
grant execute on function public.admin_start_import(text, text, jsonb) to authenticated, service_role;
revoke all on function public.admin_list_import_batches(integer) from public, anon;
grant execute on function public.admin_list_import_batches(integer) to authenticated, service_role;
revoke all on function public.admin_cancel_import_batch(uuid) from public, anon;
grant execute on function public.admin_cancel_import_batch(uuid) to authenticated, service_role;
