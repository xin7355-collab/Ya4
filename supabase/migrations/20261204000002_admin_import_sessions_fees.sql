-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000002：CSV 匯入營業時段與攤位費（APP_SPEC §4.10 第 7 項的後半）
--
--   問題：時段與攤位費的匯入是 Dashboard 時代的通用寫法（20261130000011：欄位原樣寫進資料表），
--   和 App 的「新增營業時段／新增攤位費」表單是兩套規則，App 開放匯入前必須先統一：
--     - 匯入可以直接寫可信度（例：官方確認）、確認時間、有效期間、觀察日期、位置等級：沒有證據也能標成「官方確認」。
--       規格是匯入的資料一律先是「待驗證」，確認後用「確認資料仍正確」更新（APP_SPEC §4.10 匯入流程第 5 點）。
--     - 沒有重複檢查：同一個檔案匯入兩次，時段變成兩份；攤位費撞到資料表的 EXCLUDE，錯誤是英文。
--     - 沒有整理：跨午夜要自己填 closes_next_day（填錯是英文的 CHECK 錯誤）；「每週一到日」和「每天」存成兩種寫法。
--     - 攤位費可以沒有任何費用項目（場地頁出現空的方案）；「有電」收 'yes'／'1' 字串，表單只收 true／false；
--       尺寸說明、備註沒有長度上限。
--     - 場地只能用代碼或 uuid 指定；從 Excel 整理的名單通常只有名稱。
--
--   怎麼修：admin_apply_import_batch 的時段／攤位費分支改成和表單同一套（場地分支與 20261203000014 一字不差）：
--     - 內容：private.normalize_session／private.normalize_fee_plan（表單用的同一支，錯誤訊息一樣是中文）。
--       營業日可以是 JSON 字串（Dashboard 的舊寫法），其他鍵的型別照表單規則（「有電」只收 JSON 的 true／false）。
--     - 重複：先取表單的同一把 advisory lock（'admin_add_session:'／'admin_add_fee_plan:' || 場地 id），
--       再做表單的重複檢查（時段：目前或未來有效、類型／營業日／時間都相同；攤位費：名稱去空白後相同、同品項的現行或未來方案）。
--       重複 → 不新增，錯誤列寫中文並記下場地（match_venue_id），App 可以直接打開那個場地。
--       同一個檔案裡前面的列已經新增的也算（重新匯入同一個檔案不會變兩份）。
--     - 寫入：來源＝批次的來源、可信度＝待驗證、確認時間＝空；時段沒有期間限制、攤位費從今天起有效（都與表單相同）。
--       批次沒有來源（只有 Dashboard 建的時段批次可能）→ 錯誤列。
--     - 場地：private.import_resolve_venue，用場地代碼（venue_short_id，大小寫、前後空白不拘）或
--       場地名稱（venue_name）＋選填的行政區（district_name：「西屯區」「臺中市西屯區」「台中西屯區」都可以）找。
--       兩個都填時以代碼為準，名稱拿來核對（Excel 複製貼上錯列時擋下）。名稱比對用 normalize_zh（臺／台、全半形、
--       空白標點不計），先比正式名稱、沒有才比別名；同名不只一個 → 要填行政區或改填代碼。
--       已刪除、已合併的場地不算（合併的告訴他新代碼）；草稿可以（剛匯入的場地是草稿）。venue_id（uuid）照舊可用。
--     - 可用鍵（private.import_allowed_keys）：時段 9 個＝場地 4 個（venue_id、venue_short_id、venue_name、district_name）
--       ＋表單 5 個；攤位費 14 個＝場地 4 個＋表單 10 個。拿掉 verification_level、verified_at、valid_during、observed_at、
--       location_tier、closes_next_day（理由見上；舊檔案帶這些鍵 → 該列「不支援的欄位」，其他列照常）。
--     - 暫時性的錯誤（deadlock、取鎖逾時）不再記成錯誤列：整次呼叫失敗、交易回復，App 重送就好。
--       原本會被當成這一列的永久錯誤，App 沒有辦法重試（只能到 Dashboard 手動重設）。匯入現在會取場地鎖，才有這個可能。
--
--   影響：Dashboard 的時段／攤位費匯入跟著變嚴（DATABASE.md §6.7 已更新）；測試 70、61 的匯入預期跟著改
--   （ADR-0014 補充）。權限、錯誤碼、回傳格式、批次狀態規則都不變；create or replace 保留原本的擁有者與 execute 授權。
--   效能：名稱比對先用 search_norm 的 trigram 索引縮小範圍，不對每個場地算 normalize_zh。
--   只增不改：不修改任何已部署的 migration，不改資料表。
-- =====================================================================

-- ---------------------------------------------------------------------
-- import_allowed_keys：各種匯入批次 raw 可用的鍵（以 _ 開頭的備註鍵在呼叫端先去掉）
--   venues 與 20261203000003 相同；時段、攤位費＝場地 4 個鍵＋表單的鍵（private.normalize_session／normalize_fee_plan）
-- ---------------------------------------------------------------------
create or replace function private.import_allowed_keys(p_entity_type text)
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_entity_type
    when 'venues' then array[
      'name', 'aliases', 'venue_kind', 'legal_basis', 'parent_venue_id', 'address', 'description', 'manager_org',
      'contact_phone', 'website_url', 'social_url', 'status', 'verification_level', 'verified_at',
      'location_accuracy_m', 'district_code', 'lng', 'lat']
    when 'venue_sessions' then array[
      'venue_id', 'venue_short_id', 'venue_name', 'district_name',
      'session_type', 'recurrence', 'opens_at', 'closes_at', 'note']
    when 'stall_fee_plans' then array[
      'venue_id', 'venue_short_id', 'venue_name', 'district_name',
      'plan_label', 'goods_scope', 'stall_width_m', 'stall_depth_m', 'size_note',
      'power_available', 'water_available', 'restrictions', 'note', 'components']
  end
$$;
comment on function private.import_allowed_keys(text) is
  '匯入批次 raw 可用的鍵（admin_apply_import_batch 用）；時段、攤位費＝場地 4 個鍵＋表單的鍵（20261204000002）';
revoke all on function private.import_allowed_keys(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- private.import_resolve_venue(p_raw) → 場地 id：時段／攤位費匯入列對應到哪個場地
--   p_raw 的 venue_id、venue_short_id、venue_name、district_name（都要是文字，空的當沒填）：
--   1. venue_id 或 venue_short_id（venue_id 優先）：找不到、已刪除、已合併 → 錯誤（合併的告訴他新代碼）；
--      同時有 venue_name 時要是這個場地的名稱或別名（normalize_zh 後相同），否則錯誤（複製貼上錯列）。
--   2. 只有 venue_name：沒刪除、沒合併的場地裡，正式名稱相同的；沒有才找別名相同的
--      （A 的正式名稱剛好是 B 的別名時，寫 A 的名稱就是 A）。
--      有 district_name 時只看那個行政區（d.name、縣市全名＋區名、縣市短名＋區名，normalize_zh 後比對）：
--      先看那一區正式名稱相同的，沒有才看那一區別名相同的。
--      0 個 → 錯誤；超過 1 個 → 錯誤並列出代碼（最多 5 個），請他填行政區或改填代碼。
--   錯誤都是中文的 22023（admin_apply_import_batch 記在錯誤列，App 照原文顯示）。
-- ---------------------------------------------------------------------
create or replace function private.import_resolve_venue(p_raw jsonb)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_id_text text;
  v_code text;
  v_name text;
  v_district text;
  v_label text;
  v_norm text;
  v_like text;
  v_dnorm text;
  v record;
  v_by_name uuid[];
  v_by_alias uuid[];
  v_name_in uuid[];
  v_alias_in uuid[];
  v_ids uuid[];
  v_match text;
  v_codes text;
begin
  if exists (select 1 from pg_catalog.unnest(array['venue_id', 'venue_short_id', 'venue_name', 'district_name']) as k
             where pg_catalog.jsonb_typeof(p_raw -> k) not in ('string', 'null')) then
    raise exception '場地代碼、場地名稱、行政區要是文字' using errcode = '22023';
  end if;
  v_id_text := private.trim_ws(p_raw ->> 'venue_id');
  v_code := pg_catalog.lower(private.trim_ws(p_raw ->> 'venue_short_id'));
  v_name := private.trim_ws(p_raw ->> 'venue_name');
  v_district := private.trim_ws(p_raw ->> 'district_name');
  if pg_catalog.char_length(v_name) > 100 then
    raise exception '場地名稱不能超過 100 字' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_district) > 40 then
    raise exception '行政區不能超過 40 字（例：西屯區、臺中市西屯區）' using errcode = '22023';
  end if;

  -- 1. 用代碼（或 uuid）
  if v_id_text is not null or v_code is not null then
    if v_id_text is not null then
      if v_id_text !~ v_uuid_re then
        raise exception '場地 id 格式不對（要是 uuid）' using errcode = '22023';
      end if;
      v_label := v_id_text;
      select x.id, x.name, x.aliases, x.deleted_at, x.status, x.merged_into_id into v
      from public.venues x where x.id = v_id_text::uuid;
    else
      -- 太長的一定不是代碼（訊息只顯示前 40 字）
      v_label := pg_catalog.left(v_code, 40);
      select x.id, x.name, x.aliases, x.deleted_at, x.status, x.merged_into_id into v
      from public.venues x where x.short_id = v_code;
    end if;
    if not found then
      raise exception '找不到場地代碼「%」：可能打錯了，或場地已經刪除', v_label using errcode = '22023';
    end if;
    if v.deleted_at is not null then
      raise exception '場地代碼「%」的場地已經刪除', v_label using errcode = '22023';
    end if;
    if v.status = 'merged' then
      -- 不自動改用合併後的場地：資料會默默掛到另一個名稱的場地上；告訴他新代碼，讓他自己確認
      raise exception '場地代碼「%」已經合併到另一個場地（代碼 %），請改填新的代碼', v_label,
        coalesce((select m.short_id from public.venues m where m.id = v.merged_into_id), '不明')
        using errcode = '22023';
    end if;
    if v_name is not null then
      v_norm := public.normalize_zh(v_name);
      if v_norm <> public.normalize_zh(v.name)
         and not exists (select 1 from pg_catalog.unnest(v.aliases) as a where public.normalize_zh(a) = v_norm) then
        raise exception '場地代碼「%」是「%」，和這一列的場地名稱「%」對不上；請確認是哪一個場地', v_label, v.name, v_name
          using errcode = '22023';
      end if;
    end if;
    return v.id;
  end if;

  -- 2. 用名稱（＋行政區）
  if v_name is null then
    raise exception '缺少場地：請填「場地代碼」或「場地名稱」' using errcode = '22023';
  end if;
  v_norm := public.normalize_zh(v_name);
  if v_norm = '' then
    raise exception '場地名稱「%」只有空白或標點，找不到場地', v_name using errcode = '22023';
  end if;
  -- search_norm（trigger 維護，含 normalize_zh 後的名稱與別名）有 trigram 索引：先用它縮小範圍，
  -- 再對剩下的少數場地做精確比對（不對每個場地算 normalize_zh；一次套用最多 200 列）
  v_like := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_norm, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  select pg_catalog.array_agg(x.id order by x.short_id) filter (where public.normalize_zh(x.name) = v_norm),
         pg_catalog.array_agg(x.id order by x.short_id) filter (where public.normalize_zh(x.name) <> v_norm)
    into v_by_name, v_by_alias
  from public.venues x
  where x.deleted_at is null and x.status <> 'merged'
    and x.search_norm like v_like
    and (public.normalize_zh(x.name) = v_norm
         or exists (select 1 from pg_catalog.unnest(x.aliases) as a where public.normalize_zh(a) = v_norm));
  if v_by_name is null and v_by_alias is null then
    raise exception '找不到名稱或別名是「%」的場地（已刪除、已合併的不算）；請確認名稱，或改填場地代碼', v_name
      using errcode = '22023';
  end if;

  if v_district is not null then
    v_dnorm := public.normalize_zh(v_district);
    select pg_catalog.array_agg(x.id order by x.short_id) filter (where x.id = any (v_by_name)),
           pg_catalog.array_agg(x.id order by x.short_id) filter (where x.id = any (v_by_alias))
      into v_name_in, v_alias_in
    from public.venues x
    join public.districts d on d.code = x.district_code
    join public.counties c on c.code = d.county_code
    where (x.id = any (v_by_name) or x.id = any (v_by_alias))
      and v_dnorm in (public.normalize_zh(d.name), public.normalize_zh(c.name || d.name),
                      public.normalize_zh(c.short_name || d.name));
    if v_name_in is null and v_alias_in is null then
      raise exception '名稱或別名是「%」的場地不在「%」（在：%）；請確認行政區（例：西屯區、臺中市西屯區），或改填場地代碼',
        v_name, v_district,
        (select pg_catalog.string_agg(distinct d.name, '、' order by d.name)
         from public.venues x join public.districts d on d.code = x.district_code
         where x.id = any (v_by_name) or x.id = any (v_by_alias))
        using errcode = '22023';
    end if;
    v_ids := coalesce(v_name_in, v_alias_in);
    v_match := case when v_name_in is not null then '名稱' else '別名' end;
  else
    v_ids := coalesce(v_by_name, v_by_alias);
    v_match := case when v_by_name is not null then '名稱' else '別名' end;
  end if;

  if pg_catalog.cardinality(v_ids) > 1 then
    -- 代碼最多列 5 個（訊息記在錯誤列，上限 500 字）
    select pg_catalog.string_agg(t.short_id, '、' order by t.short_id)
           || case when pg_catalog.cardinality(v_ids) > 5 then '…' else '' end
      into v_codes
    from (select x.short_id from public.venues x where x.id = any (v_ids) order by x.short_id limit 5) as t;
    if v_district is null then
      raise exception '%是「%」的場地有 % 個（代碼 %），請填「行政區」或改填場地代碼', v_match, v_name,
        pg_catalog.cardinality(v_ids), v_codes
        using errcode = '22023';
    end if;
    raise exception '「%」裡%是「%」的場地有 % 個（代碼 %），請改填場地代碼', v_district, v_match, v_name,
      pg_catalog.cardinality(v_ids), v_codes
      using errcode = '22023';
  end if;
  return v_ids[1];
end
$$;
comment on function private.import_resolve_venue(jsonb) is
  '時段／攤位費匯入列對應場地：代碼（名稱核對）或名稱（＋行政區）；找不到、同名多個 → 中文 22023（20261204000002）';
revoke all on function private.import_resolve_venue(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- admin_apply_import_batch(p_batch_id, p_max_rows)：換掉 20261203000014 的版本
--   場地分支一字不差；時段／攤位費分支改成表單同一套（見檔頭）；暫時性錯誤整次失敗（見檔頭）。
--   與原本相同：每次 ≤ 200 列、單列錯誤記錄後跳過、回傳格式、批次狀態規則、錯誤碼（42501／PT404／PT409）。
-- ---------------------------------------------------------------------
create or replace function public.admin_apply_import_batch(p_batch_id uuid, p_max_rows int default 200)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- 去頭尾空白用的字元（與 admin_add_fee_plan 的重複檢查相同）
  v_ws constant text := E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  b private.import_batches%rowtype;
  r private.import_rows%rowtype;
  v_max int := least(greatest(coalesce(p_max_rows, 200), 1), 200);
  v_allowed text[];
  v_bad text[];
  v_raw jsonb;
  v_data jsonb;
  v_in jsonb;
  v_n jsonb;
  v_pt extensions.geometry;
  v_venue_id uuid;
  v_dup record;
  v_new_id uuid;
  v_label text;
  v_scope public.goods_scope;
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
        -- venue_sessions / stall_fee_plans：只支援新增；內容、重複檢查、場地鎖都與 App 表單相同
        if v_action <> 'insert' then
          raise exception '營業時段、攤位費的匯入只能新增' using errcode = '22023';
        end if;
        if b.source_id is null then
          raise exception '這個匯入批次沒有資料來源（每筆營業時段、攤位費都要有來源），請重新建立批次並指定來源'
            using errcode = '22023';
        end if;
        v_venue_id := private.import_resolve_venue(v_raw);
        v_in := v_raw - array['venue_id', 'venue_short_id', 'venue_name', 'district_name'];

        if b.entity_type = 'venue_sessions' then
          -- 營業日可以是 JSON 字串（Dashboard 的舊寫法）；看不懂的拿掉，交給 normalize_session 回報格式不對
          if pg_catalog.jsonb_typeof(v_in -> 'recurrence') = 'string' then
            begin
              v_in := v_in || pg_catalog.jsonb_build_object('recurrence', (v_in ->> 'recurrence')::jsonb);
            exception when invalid_text_representation then
              v_in := v_in - 'recurrence';
            end;
          end if;
          v_n := private.normalize_session(v_in);

          -- 與 admin_add_session／admin_replace_session 同一把鎖：重複檢查與寫入之間不會被表單或另一個匯入插隊
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_add_session:' || v_venue_id::text, 0));
          if not exists (select 1 from public.venues v
                         where v.id = v_venue_id and v.deleted_at is null and v.status <> 'merged') then
            raise exception '找不到這個場地（可能剛被刪除或合併）' using errcode = '22023';
          end if;
          if exists (
            select 1 from public.venue_sessions s
            where s.venue_id = v_venue_id
              and s.deleted_at is null
              and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > public.taipei_today())
              and s.session_type::text = v_n ->> 'session_type'
              and private.normalize_recurrence(s.recurrence) = v_n -> 'recurrence'
              and s.opens_at is not distinct from (v_n ->> 'opens_at')::time
              and s.closes_at is not distinct from (v_n ->> 'closes_at')::time
          ) then
            update private.import_rows
               set match_venue_id = v_venue_id,
                   error = pg_catalog.format(
                     '這個場地（代碼 %s）已經有一樣的時段（類型、營業日、時間都相同），沒有新增；不用處理',
                     (select v.short_id from public.venues v where v.id = v_venue_id))
             where id = r.id;
            v_errors := v_errors + 1;
            continue;
          end if;

          insert into public.venue_sessions (
            venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, note,
            source_id, verification_level, verified_at
          )
          values (
            v_venue_id, (v_n ->> 'session_type')::public.session_type, v_n -> 'recurrence',
            (v_n ->> 'opens_at')::time, (v_n ->> 'closes_at')::time, (v_n ->> 'closes_next_day')::boolean,
            v_n ->> 'note', b.source_id, 'unverified', null
          );
        else
          v_n := private.normalize_fee_plan(v_in);
          v_label := v_n ->> 'plan_label';
          v_scope := (v_n ->> 'goods_scope')::public.goods_scope;

          -- 與 admin_add_fee_plan／admin_replace_fee_plan 同一把鎖
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_add_fee_plan:' || v_venue_id::text, 0));
          if not exists (select 1 from public.venues v
                         where v.id = v_venue_id and v.deleted_at is null and v.status <> 'merged') then
            raise exception '找不到這個場地（可能剛被刪除或合併）' using errcode = '22023';
          end if;
          if exists (
            select 1 from public.stall_fee_plans p
            where p.venue_id = v_venue_id
              and p.deleted_at is null
              and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > public.taipei_today())
              and pg_catalog.btrim(p.plan_label, v_ws) = v_label
              and p.goods_scope = v_scope
          ) then
            update private.import_rows
               set match_venue_id = v_venue_id,
                   error = pg_catalog.format(
                     '這個場地（代碼 %s）已經有「%s」（同樣品項範圍）的現行方案，沒有新增；要改價請到場地管理頁修改那個方案，另一種方案請換一個方案名稱',
                     (select v.short_id from public.venues v where v.id = v_venue_id), v_label)
             where id = r.id;
            v_errors := v_errors + 1;
            continue;
          end if;

          begin
            insert into public.stall_fee_plans (
              venue_id, plan_label, goods_scope, stall_width_m, stall_depth_m, size_note,
              power_available, water_available, restrictions, note,
              valid_during, source_id, verification_level, verified_at
            )
            values (
              v_venue_id, v_label, v_scope, (v_n ->> 'stall_width_m')::numeric, (v_n ->> 'stall_depth_m')::numeric,
              v_n ->> 'size_note', (v_n ->> 'power_available')::boolean, (v_n ->> 'water_available')::boolean,
              v_n ->> 'restrictions', v_n ->> 'note',
              pg_catalog.daterange(public.taipei_today(), null), b.source_id, 'unverified', null
            )
            returning id into v_new_id;
          exception when exclusion_violation then
            -- 上面已檢查過；這裡防的是不取同一把鎖的寫入（例：其他位置等級的舊資料）剛好期間重疊
            update private.import_rows
               set match_venue_id = v_venue_id,
                   error = pg_catalog.format(
                     '這個場地（代碼 %s）已經有「%s」（同樣品項範圍）的現行方案，沒有新增；要改價請到場地管理頁修改那個方案，另一種方案請換一個方案名稱',
                     (select v.short_id from public.venues v where v.id = v_venue_id), v_label)
             where id = r.id;
            v_errors := v_errors + 1;
            continue;
          end;
          perform private.insert_fee_components(v_new_id, v_n -> 'components');
        end if;
        update private.import_rows set applied_at = pg_catalog.now(), match_venue_id = v_venue_id where id = r.id;
      end if;

      v_applied := v_applied + 1;
    exception
      -- 暫時性的錯誤：整次呼叫失敗、交易回復（這一列還是「還沒處理」），App 重送就好；不記成這一列的永久錯誤
      when deadlock_detected or lock_not_available then
        raise;
      when others then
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
  '套用匯入批次（admin）：每次 ≤ 200 列；場地：座標轉 4326、文字欄位檢查、疑似重複；時段／攤位費：與 App 表單同一套檢查、'
  '場地鎖與重複檢查、待驗證＋批次來源；單列錯誤記錄後跳過（20261204000002）';
