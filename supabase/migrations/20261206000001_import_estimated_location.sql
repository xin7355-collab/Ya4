-- =====================================================================
-- 攤販人生 P1 ‧ 20261206000001：用估計的位置匯入場地，確認位置之前不能發佈（ADR-0014 補充二十四）
--
-- 問題：臺中市政府的市場清冊有 21 個場地在門牌資料裡找不到完全相同的門牌（地址只寫到路口、只寫路名或里名、
--   門牌已經改編），轉檔程式算不出確定的座標。匯入一定要有座標，這 21 個只能請創辦人在 iPhone 上一個一個
--   「新增場地」、在地圖上找位置、打字輸入名稱地址電話——很花時間，也容易打錯。
--   轉檔程式其實可以從同一份門牌資料估出大概的位置（兩條路的交叉口、同一條路前後的門牌、整條路或整個里的中心），
--   但估計的位置可能差幾十公尺到 2 公里，不能和一般匯入的座標一樣直接發佈：攤販會照著地圖過去。
--
-- 怎麼修（只改函式，不改資料表）：
--   - 匯入列可以標「位置是估計的」：raw 的 location_estimated＝true（JSON 布林；null、false＝一般的座標）。
--     App 的 CSV 用另一組欄位名稱（估計經度、估計緯度）：舊版 App 讀到會說缺少經度欄、整個檔案不匯入，
--     不會把估計的位置當成一般座標匯入。
--     - 只能新增（action＝insert）、要有座標、狀態只能是草稿（沒填＝草稿）；違反 → 這一列錯誤（22023），其他列照常。
--     - 寫入：location_method＝geocode（地理編碼：用政府的門牌資料換算，不是 Google）、needs_review＝true（位置要確認）。
--       行政區照常由 t10_assign_district 依位置判定（估計的位置可能落在隔壁區，這也是要確認的原因之一）。
--     - 疑似重複：估計的位置可能偏很多，同名場地的範圍從 150 公尺放寬到 3 公里（訊息說明這一列的位置是估計的）；
--       同一區同名照舊由唯一索引擋下。
--   - location_accuracy_m（位置誤差，公尺）：匯入時檢查是 JSON 數字、0–50000 的整數（原本沒檢查，寫錯是資料庫的
--     英文錯誤）。估計位置的列用它記下轉檔程式算的估計誤差，App 在場地管理頁顯示，創辦人可以先處理誤差大的。
--   - 「估計的位置還沒確認」＝needs_review 且 location_method＝geocode（private.is_estimated_location，全部用這一支）。
--     清掉的方法和其他「位置要確認」相同：改位置（定位方式換成 pin／gps，needs_review 重新判定）、位置沒錯（只清 needs_review）。
--     改行政區（admin_set_venue_district）原本會清掉 needs_review：估計的位置不清（改區不代表位置對了），其他照舊。
--   - 發佈（admin_set_venue_status → published；一次發佈 admin_publish_venues 也是呼叫它）：
--     估計的位置還沒確認 → PT409。合法性的檢查在前面（訊息與順序不變）。
--     為什麼只擋估計的、不擋所有「位置要確認」：區界外 500 公尺內（nearest）的場地位置是準的、只是區不確定，
--     原本就可以發佈（20261203000013），不改。
--     其他會讓場地公開的路徑本來就到不了這裡：暫停營業／已歇業不能用在草稿（20261203000012），
--     恢復營業只能從暫停／歇業（已經公開過）回來；匯入的估計位置只能是草稿（上面）。
--   - 管理員畫面要分得出來：admin_list_venues 每個場地多回傳 location_estimated（一次發佈不能勾、清單說明）；
--     admin_dashboard_stats 多回傳 needs_review_estimated（位置要確認的場地裡，估計的位置有幾個）；
--     admin_venue_district_options 多回傳 location_estimated（改行政區畫面說明改區之後仍要確認位置）。
--
-- 影響：admin_apply_import_batch 的時段／攤位費分支、錯誤碼、回傳格式、批次狀態規則都不變；
--   import_allowed_keys('venues') 從 18 個變 19 個（測試 61 跟著改）。create or replace 保留原本的擁有者與 execute 授權；
--   新的 private 輔助函式不對外。
--   已經在資料庫裡的場地不受影響：App 與匯入原本都不會寫入 geocode（只有 Dashboard 的 admin_upsert_venue 可以，
--   創辦人沒有用）。Dashboard 的 admin_upsert_venue、admin_set_venue_location 照舊不檢查（Claude 修資料用的後門，
--   同合法性的先例）。
--   只增不改：不修改任何已部署的 migration，不改資料表。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.is_estimated_location(needs_review, location_method)：估計的位置還沒確認
--   所有判斷都用這一支（發佈、改行政區、清單、首頁、改行政區畫面），App 的判斷寫法相同（src/lib/adminVenueLocation.ts）。
--   geocode＝匯入時用門牌資料估計的位置；位置沒錯（admin_accept_venue_location）清掉 needs_review、
--   改位置（admin_update_venue_location）把定位方式換成 pin／gps，兩種都會讓它變成 false。
-- ---------------------------------------------------------------------
create or replace function private.is_estimated_location(
  p_needs_review boolean,
  p_location_method public.location_method
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(p_needs_review, false) and p_location_method is not distinct from 'geocode'::public.location_method
$$;
comment on function private.is_estimated_location(boolean, public.location_method) is
  '估計的位置還沒確認＝needs_review 且 location_method＝geocode（20261206000001）';
revoke all on function private.is_estimated_location(boolean, public.location_method) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- import_allowed_keys：場地批次多一個 location_estimated（其餘與 20261204000002 相同）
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
      'location_accuracy_m', 'district_code', 'lng', 'lat', 'location_estimated']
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
  '匯入批次 raw 可用的鍵（admin_apply_import_batch 用）；場地多 location_estimated（20261206000001）';
revoke all on function private.import_allowed_keys(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- admin_apply_import_batch(p_batch_id, p_max_rows)：換掉 20261204000002 的版本
--   場地分支多了估計的位置（location_estimated）、位置誤差檢查、估計位置的疑似重複範圍（見檔頭）；
--   時段／攤位費分支一字不差。每次 ≤ 200 列、單列錯誤記錄後跳過、回傳格式、批次狀態、錯誤碼都不變。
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
  v_estimated boolean;   -- 這一列的位置是估計的（location_estimated）
  v_accuracy numeric;    -- 位置誤差（公尺）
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

        -- 位置是估計的（location_estimated，JSON 布林；null 當沒填）：只能新增、要有座標、只能是草稿（見檔頭）
        v_estimated := false;
        if v_raw ? 'location_estimated' then
          if pg_catalog.jsonb_typeof(v_raw -> 'location_estimated') = 'boolean' then
            v_estimated := (v_raw ->> 'location_estimated')::boolean;
          elsif pg_catalog.jsonb_typeof(v_raw -> 'location_estimated') <> 'null' then
            raise exception '「位置是估計的」要是 true 或 false' using errcode = '22023';
          end if;
        end if;
        if v_estimated then
          if v_action <> 'insert' then
            raise exception '估計的位置只能用在新增場地；要改已經有的場地位置，請到場地管理頁「改位置」'
              using errcode = '22023';
          end if;
          if v_pt is null then
            raise exception '缺少估計的座標（估計經度、估計緯度）' using errcode = '22023';
          end if;
          -- JSON null 的狀態＝沒填（草稿）；其他狀態（含暫停營業、已歇業）都是公開的，不行
          if coalesce(v_raw ->> 'status', 'draft') <> 'draft' then
            raise exception '位置是估計的場地只能先存成草稿（確認位置之後才能發佈）' using errcode = '22023';
          end if;
        end if;

        -- 位置誤差（公尺）：JSON 數字、0–50000 的整數（原本沒檢查，寫錯是資料庫的英文錯誤）。
        -- 先確定是數字再轉型：不在同一個條件式裡判斷，避免先執行轉型、把文字轉成數字的英文錯誤記成這一列的錯誤
        if v_raw ? 'location_accuracy_m' and pg_catalog.jsonb_typeof(v_raw -> 'location_accuracy_m') <> 'null' then
          if pg_catalog.jsonb_typeof(v_raw -> 'location_accuracy_m') <> 'number' then
            raise exception '位置誤差要是 0 到 50000 的整數（公尺）' using errcode = '22023';
          end if;
          v_accuracy := (v_raw ->> 'location_accuracy_m')::numeric;
          if v_accuracy < 0 or v_accuracy > 50000 or v_accuracy <> pg_catalog.trunc(v_accuracy) then
            raise exception '位置誤差要是 0 到 50000 的整數（公尺）' using errcode = '22023';
          end if;
        end if;

        -- 文字欄位檢查與整理（含別名字串拆開）
        v_data := private.import_clean_venue(v_raw - array['lng', 'lat', 'location_estimated']);
        if v_pt is not null then
          -- 估計的位置記成 geocode（用門牌資料換算）＋位置要確認：發佈前一定要確認（private.is_estimated_location）
          v_data := v_data || pg_catalog.jsonb_build_object(
            'location', extensions.st_asewkt(v_pt),
            'location_method', case when v_estimated then 'geocode' else 'import' end);
        end if;
        if v_estimated then
          v_data := v_data || '{"needs_review":true}'::jsonb;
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
          -- 重複偵測：150 m 內同名（normalize 後）→ 視為 update 候選，不自動新增。
          -- 估計的位置可能差到 2 公里以上：放寬到 3 公里，免得同一個場地因為估計的位置偏掉而建出第二個
          select v.id, v.short_id into v_dup
          from public.venues v
          where v.deleted_at is null
            and public.normalize_zh(v.name) = public.normalize_zh(v_data ->> 'name')
            and extensions.st_dwithin(v.location, v_pt::extensions.geography, case when v_estimated then 3000 else 150 end)
          order by v.location operator(extensions.<->) v_pt::extensions.geography
          limit 1;
          if found then
            update private.import_rows
               set match_venue_id = v_dup.id,
                   error = case
                     when v_estimated then pg_catalog.format(
                       '疑似重複：3 公里內已有同名場地（代碼 %s；這一列的位置是估計的，可能有點偏），沒有新增；'
                       '是同一個地方的話不用處理，要改資料請到那個場地的管理頁',
                       v_dup.short_id)
                     else pg_catalog.format(
                       '疑似重複：150 公尺內已有同名場地（代碼 %s），沒有新增；是同一個地方的話不用處理，要改資料請到那個場地的管理頁',
                       v_dup.short_id)
                   end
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
  '套用匯入批次（admin）：每次 ≤ 200 列；場地：座標轉 4326、文字欄位檢查、疑似重複、估計的位置（草稿＋位置要確認）；'
  '時段／攤位費：與 App 表單同一套檢查、場地鎖與重複檢查、待驗證＋批次來源；單列錯誤記錄後跳過（20261206000001）';

-- ---------------------------------------------------------------------
-- admin_set_venue_status：與 20261203000010 相同，發佈多一個檢查——估計的位置還沒確認 → PT409
--   （合法性的檢查在前面；一次發佈 admin_publish_venues 呼叫這一支，所以也擋）
-- ---------------------------------------------------------------------
create or replace function public.admin_set_venue_status(
  p_venue_id uuid,
  p_version integer,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.venues%rowtype;
  v_ref record;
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
  if p_status is null or p_status not in ('draft', 'published') then
    raise exception '狀態只能是草稿（draft）或發佈（published）' using errcode = 'PT400';
  end if;

  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  if v_old.status not in ('draft', 'published') then
    raise exception '這個場地目前是「%」，不能在這裡改成草稿或發佈（要恢復營業請找 Claude）',
      case v_old.status when 'temporarily_closed' then '暫停營業' else '已結束營業' end
      using errcode = 'PT409';
  end if;
  if v_old.status::text = p_status then
    raise exception '這個場地已經是%了', case p_status when 'draft' then '草稿' else '已發佈' end using errcode = 'PT409';
  end if;

  if p_status = 'published' then
    if v_old.legal_basis = 'unknown' then
      raise exception '合法性還沒查證的場地不能發佈；請先在「修改基本資料」選合法性依據' using errcode = 'PT409';
    end if;
    -- 估計的位置（匯入時用門牌資料估的，可能差到 2 公里）還沒確認：攤販會照著地圖過去，不能公開
    if private.is_estimated_location(v_old.needs_review, v_old.location_method) then
      raise exception '這個場地的位置是估計的，還沒確認，不能發佈；請先用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」'
        using errcode = 'PT409';
    end if;
    -- 公開資料不能指向沒有公開的場地（t30_visibility_refs 的規則；合併到別處的場地不會走到這裡）
    select p.name, p.short_id into v_ref
    from public.venues p
    where p.id = v_old.parent_venue_id and not (p.deleted_at is null and p.status <> 'draft');
    if found then
      raise exception '這個場地屬於「%」（代碼 %），那個場地還沒公開；請先發佈它（已刪除的話請找 Claude）',
        v_ref.name, v_ref.short_id using errcode = 'PT409';
    end if;
  else
    -- 改回草稿：公開場地不能以它為上層或合併到它（否則公開資料會指向草稿）
    select c.name, c.short_id, c.status into v_ref
    from public.venues c
    where (c.parent_venue_id = p_venue_id or c.merged_into_id = p_venue_id)
      and c.id <> p_venue_id
      and c.deleted_at is null and c.status <> 'draft'
    order by c.short_id
    limit 1;
    if found then
      if v_ref.status = 'merged' then
        raise exception '場地「%」（代碼 %）已經合併到這個場地，不能改回草稿（要處理請找 Claude）',
          v_ref.name, v_ref.short_id using errcode = 'PT409';
      end if;
      raise exception '還有公開的場地「%」（代碼 %）屬於這個場地；請先把它改回草稿',
        v_ref.name, v_ref.short_id using errcode = 'PT409';
    end if;
  end if;

  update public.venues set status = p_status::public.venue_status where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'status', v_row.status::text
  );
end
$$;
comment on function public.admin_set_venue_status(uuid, integer, text) is
  'App「發佈這個場地」「改回草稿」：只在草稿與已發佈之間切換；發佈要合法性已查證、估計的位置已確認；'
  '不改確認時間（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_set_venue_district：與 20261204000011 相同，只有估計的位置還沒確認時不清 needs_review
-- ---------------------------------------------------------------------
create or replace function public.admin_set_venue_district(
  p_venue_id uuid,
  p_version integer,
  p_district_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.venues%rowtype;
  v_row public.venues%rowtype;
  v_target text;       -- 寫入之後會是哪一區（人工指定＝選的區；改回自動＝依位置判定的區）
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
  if p_district_code is not null then
    if p_district_code !~ '^[0-9]{8}$' then
      raise exception '行政區代碼要是 8 碼數字' using errcode = 'PT400';
    end if;
    if not exists (select 1 from public.districts d where d.code = p_district_code) then
      raise exception '找不到這個行政區' using errcode = 'PT400';
    end if;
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

  if p_district_code is null then
    if v_old.district_source <> 'manual' then
      raise exception '行政區已經是依位置自動判定的，沒有要改的地方' using errcode = 'PT400';
    end if;
    select a.code into v_target from private.venue_auto_district(v_old.location) a;
    if v_target is null then
      raise exception '場地的位置在行政區界外超過 500 公尺，不能依位置自動判定；請先「改位置」' using errcode = 'PT400';
    end if;
  else
    if p_district_code = v_old.district_code then
      if v_old.district_source = 'manual' then
        raise exception '行政區已經是人工指定的「%」，沒有要改的地方', private.district_full_name(v_old.district_code)
          using errcode = 'PT400';
      elsif v_old.district_source = 'nearest' and v_old.needs_review then
        -- 系統歸到最近的區、還沒確認：區沒錯就是「位置沒錯」（只清掉提醒，之後改位置仍會自動換區）
        raise exception '行政區已經是「%」（系統歸到最近的區）；位置和行政區都沒錯的話，請按「位置沒錯」',
          private.district_full_name(v_old.district_code) using errcode = 'PT400';
      end if;
      raise exception '行政區已經是「%」，沒有要改的地方', private.district_full_name(v_old.district_code)
        using errcode = 'PT400';
    end if;
    if not exists (select 1 from private.venue_district_candidates(v_old.location) c where c.code = p_district_code) then
      raise exception '「%」離場地的位置超過 % 公里，不能指定；場地的位置不對的話，請先「改位置」',
        private.district_full_name(p_district_code), private.venue_district_radius_m() / 1000
        using errcode = 'PT400';
    end if;
    v_target := p_district_code;
  end if;

  -- 寫入失敗時換成說得出下一步的錯誤再丟出（整個呼叫一起退回）
  begin
    update public.venues
       set district_source = case when p_district_code is null then 'auto' else 'manual' end::public.district_source,
           -- 改回自動時 t10_assign_district 會依位置重新填 district_code（這裡沿用原本的值，不靠 trigger 補 null）
           district_code = coalesce(p_district_code, district_code),
           -- 人工指定＝管理員看過區了；改回自動時先清掉，區界外的 t10_assign_district 會再標回 true。
           -- 估計的位置還沒確認時不清（改區不代表位置對了；SET 裡的欄位是改之前的值）
           needs_review = private.is_estimated_location(needs_review, location_method)
     where id = p_venue_id
    returning * into v_row;
  exception
    when unique_violation then
      raise exception '「%」已經有同名的場地「%」，請確認是不是重複建立（重複的話請刪除其中一個）',
        private.district_full_name(v_target), v_old.name using errcode = 'PT409';
    when invalid_parameter_value then
      -- 行政區 trigger 用 22023（區界外超過 500 公尺）；上面已經先擋，留著防 venue_auto_district 與 trigger 不一致
      raise exception '場地的位置在行政區界外超過 500 公尺，不能依位置自動判定；請先「改位置」' using errcode = 'PT400';
  end;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'district_code', v_row.district_code,
    'district_name', (select d.name from public.districts d where d.code = v_row.district_code),
    'county_name', (select k.name from public.districts d join public.counties k on k.code = d.county_code
                     where d.code = v_row.district_code),
    'previous_district_code', v_old.district_code,
    'previous_district_name', (select d.name from public.districts d where d.code = v_old.district_code),
    'previous_county_name', (select k.name from public.districts d join public.counties k on k.code = d.county_code
                              where d.code = v_old.district_code),
    'previous_district_source', v_old.district_source::text,
    'district_source', v_row.district_source::text,
    'needs_review', v_row.needs_review
  );
end
$$;
comment on function public.admin_set_venue_district(uuid, integer, text) is
  'App「改行政區」：人工指定場地位置 2 公里內的區（manual、清掉位置要確認；估計的位置還沒確認時不清），'
  '或傳 null 改回依位置自動判定；不建來源、不改確認時間（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_venue_district_options：與 20261204000011 相同，多回傳 location_estimated
-- ---------------------------------------------------------------------
create or replace function public.admin_venue_district_options(p_venue_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.venues%rowtype;
  v_candidates jsonb;
  v_auto jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue_id is null then
    raise exception '缺少場地 id' using errcode = 'PT400';
  end if;

  select x.* into v from public.venues x where x.id = p_venue_id;
  if not found or v.deleted_at is not null or v.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;

  select coalesce(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_build_object(
             'code', o.code,
             'name', o.name,
             'county_code', o.county_code,
             'county_name', o.county_name,
             'covers', o.covers,
             'distance_m', case when o.covers then 0 else pg_catalog.round(o.distance_m)::integer end
           ) order by o.covers desc, case when o.covers then 0 else o.distance_m end, o.code
         ), '[]'::jsonb)
    into v_candidates
    from (
      select c.code, c.covers, c.distance_m, d.name, d.county_code, k.name as county_name
        from private.venue_district_candidates(v.location) c
        join public.districts d on d.code = c.code
        join public.counties k on k.code = d.county_code
       order by c.covers desc, case when c.covers then 0 else c.distance_m end, c.code
       limit 20
    ) o;

  select pg_catalog.jsonb_build_object(
           'code', a.code,
           'name', d.name,
           'county_name', k.name,
           'kind', case when a.covers then 'covers' else 'nearest' end
         )
    into v_auto
    from private.venue_auto_district(v.location) a
    join public.districts d on d.code = a.code
    join public.counties k on k.code = d.county_code;

  return pg_catalog.jsonb_build_object(
    'id', v.id,
    'short_id', v.short_id,
    'name', v.name,
    'version', v.version,
    'lng', extensions.st_x(v.location::extensions.geometry),
    'lat', extensions.st_y(v.location::extensions.geometry),
    'district_code', v.district_code,
    'district_name', (select d.name from public.districts d where d.code = v.district_code),
    'county_name', (select k.name from public.districts d join public.counties k on k.code = d.county_code
                     where d.code = v.district_code),
    'district_source', v.district_source::text,
    'needs_review', v.needs_review,
    'location_estimated', private.is_estimated_location(v.needs_review, v.location_method),
    'radius_m', private.venue_district_radius_m(),
    'candidates', v_candidates,
    'auto', v_auto
  );
end
$$;
comment on function public.admin_venue_district_options(uuid) is
  'App「改行政區」：場地目前的區、位置 2 公里內可以指定的區、依位置自動判定會是哪一區、位置是不是估計的'
  '（管理員＋aal2，唯讀）';

-- ---------------------------------------------------------------------
-- admin_list_venues：與 20261205000001 相同，每個場地多回傳 location_estimated（一次發佈不能勾、清單說明）
-- ---------------------------------------------------------------------
create or replace function public.admin_list_venues(
  p_county_code text default '66000',
  p_status text default null,
  p_needs text default null,
  p_query text default null,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := pg_catalog.now() - interval '30 days';
  v_today date := public.taipei_today();
  v_q text := nullif(pg_catalog.btrim(p_query), '');
  v_q_norm text;
  v_total bigint;
  v_items jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_county_code is null or not exists (select 1 from public.counties c where c.code = p_county_code) then
    raise exception '找不到縣市代碼：%', pg_catalog.left(coalesce(p_county_code, '（空白）'), 20) using errcode = 'PT404';
  end if;
  if p_status is not null and p_status not in ('draft', 'published') then
    raise exception '狀態篩選只能是草稿（draft）或已發佈（published）' using errcode = 'PT400';
  end if;
  if p_needs is not null and p_needs not in ('any', 'session', 'fee', 'recruitment', 'location') then
    raise exception '缺資料篩選只能是任一項（any）、營業時段（session）、攤位費（fee）、招商（recruitment）或位置要確認（location）'
      using errcode = 'PT400';
  end if;
  if v_q is not null and pg_catalog.char_length(v_q) > 50 then
    raise exception '搜尋文字最多 50 字' using errcode = 'PT400';
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 10000 then
    raise exception '分頁參數超出範圍（每頁 1–50 筆、最多略過 10000 筆）' using errcode = 'PT400';
  end if;
  v_q_norm := public.normalize_zh(v_q);

  with base as (
    select v.id, v.short_id, v.name, v.status, v.legal_basis, v.needs_review, v.location_method, v.updated_at, v.version,
           d.name as district_name
    from public.venues v
    join public.districts d on d.code = v.district_code
    where d.county_code = p_county_code
      and v.deleted_at is null
      and not v.is_demo
      and v.status <> 'merged'
      and (p_status is null or v.status::text = p_status)
      and (v_q is null
           or (v_q_norm <> '' and pg_catalog.strpos(v.search_norm, v_q_norm) > 0)
           or v.short_id = pg_catalog.lower(v_q))
  ),
  -- 三項事實先各自分組取最新確認時間（條件與 admin_dashboard_stats 相同），再接回場地
  s as (
    select x.venue_id, pg_catalog.max(x.verified_at) as m
    from public.venue_sessions x
    join base b on b.id = x.venue_id
    where x.deleted_at is null
      and (pg_catalog.upper_inf(x.valid_during) or pg_catalog.upper(x.valid_during) > v_today)
    group by x.venue_id
  ),
  f as (
    select x.venue_id, pg_catalog.max(x.verified_at) as m
    from public.stall_fee_plans x
    join base b on b.id = x.venue_id
    where x.deleted_at is null
      and (pg_catalog.upper_inf(x.valid_during) or pg_catalog.upper(x.valid_during) > v_today)
    group by x.venue_id
  ),
  r as (
    select x.venue_id, pg_catalog.max(x.verified_at) as m
    from public.recruitments x
    join base b on b.id = x.venue_id
    where x.deleted_at is null
    group by x.venue_id
  ),
  stated as (
    select b.*,
      case when s.venue_id is null then 'missing' when s.m >= v_since then 'ok' else 'stale' end as session_state,
      case when f.venue_id is null then 'missing' when f.m >= v_since then 'ok' else 'stale' end as fee_state,
      case when r.venue_id is null then 'missing' when r.m >= v_since then 'ok' else 'stale' end as recruitment_state
    from base b
    left join s on s.venue_id = b.id
    left join f on f.venue_id = b.id
    left join r on r.venue_id = b.id
  ),
  filtered as (
    select t.*
    from stated t
    where case p_needs
            when 'any' then t.session_state <> 'ok' or t.fee_state <> 'ok' or t.recruitment_state <> 'ok'
            when 'session' then t.session_state <> 'ok'
            when 'fee' then t.fee_state <> 'ok'
            when 'recruitment' then t.recruitment_state <> 'ok'
            -- 位置要確認：與管理首頁的 needs_review 同一群場地（範圍見 base：未刪除、非示意、非合併）
            when 'location' then t.needs_review
            else true
          end
  ),
  page as (
    select t.*
    from filtered t
    order by t.updated_at desc, t.id
    limit p_limit offset p_offset
  )
  select
    (select pg_catalog.count(*) from filtered),
    coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', x.id,
          'short_id', x.short_id,
          'name', x.name,
          'status', x.status,
          'district_name', x.district_name,
          'legal_basis', x.legal_basis,
          'needs_review', x.needs_review,
          'location_estimated', private.is_estimated_location(x.needs_review, x.location_method),
          'updated_at', x.updated_at,
          'version', x.version,
          'session', x.session_state,
          'fee', x.fee_state,
          'recruitment', x.recruitment_state
        )
        order by x.updated_at desc, x.id
      ),
      '[]'::jsonb
    )
  into v_total, v_items
  from page x;

  return pg_catalog.jsonb_build_object(
    'total', v_total,
    'limit', p_limit,
    'offset', p_offset,
    'items', v_items
  );
end
$$;
comment on function public.admin_list_venues(text, text, text, text, integer, integer) is
  '管理員的場地清單（含草稿）：搜尋、狀態、缺資料與位置要確認篩選、分頁；每個場地標出時段／攤費／招商是 missing／stale／ok，'
  '並回傳版本號（一次發佈用）與位置是不是估計的（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_dashboard_stats：與 20261204000010 相同，多回傳 needs_review_estimated
-- ---------------------------------------------------------------------
create or replace function public.admin_dashboard_stats(p_county_code text default '66000')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := pg_catalog.now() - interval '30 days';
  v_today date := public.taipei_today();
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_county_code is null or not exists (select 1 from public.counties c where c.code = p_county_code) then
    raise exception '找不到縣市代碼：%', coalesce(p_county_code, '（空白）') using errcode = 'PT404';
  end if;

  with cv as (
    select v.id, v.status, v.legal_basis, v.source_id, v.needs_review, v.location_method, v.verified_at
    from public.venues v
    join public.districts d on d.code = v.district_code
    where d.county_code = p_county_code
      and v.deleted_at is null
      and not v.is_demo
  ),
  pub as (
    select cv.* from cv where cv.status = 'published'
  ),
  target as (
    select pub.* from pub where pub.legal_basis <> 'unknown'
  ),
  sessions as (
    select s.venue_id, s.verified_at
    from public.venue_sessions s
    join pub on pub.id = s.venue_id
    where s.deleted_at is null
      and (pg_catalog.upper_inf(s.valid_during) or pg_catalog.upper(s.valid_during) > v_today)
  ),
  fees as (
    select p.venue_id, p.verified_at
    from public.stall_fee_plans p
    join pub on pub.id = p.venue_id
    where p.deleted_at is null
      and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > v_today)
  ),
  recruits as (
    select r.venue_id, r.verified_at
    from public.recruitments r
    join pub on pub.id = r.venue_id
    where r.deleted_at is null
  ),
  -- 先各自分組取最新確認時間再 join（不用逐列子查詢：場地變多時不會變成 N×M）
  complete as (
    select t.id
    from target t
    join (select s.venue_id, pg_catalog.max(s.verified_at) as m from sessions s group by s.venue_id) s
      on s.venue_id = t.id
    join (select f.venue_id, pg_catalog.max(f.verified_at) as m from fees f group by f.venue_id) f
      on f.venue_id = t.id
    join (select r.venue_id, pg_catalog.max(r.verified_at) as m from recruits r group by r.venue_id) r
      on r.venue_id = t.id
    where s.m >= v_since and f.m >= v_since and r.m >= v_since
  ),
  -- 待更新數：數 private.stale_facts（與待更新清單 admin_stale_facts 同一個定義，見本檔開頭）
  to_update as (
    select
      pg_catalog.count(*) filter (where sf.fact_type = 'venue_core') as venue_core,
      pg_catalog.count(*) filter (where sf.fact_type = 'venue_session') as venue_session,
      pg_catalog.count(*) filter (where sf.fact_type = 'stall_fee') as stall_fee,
      pg_catalog.count(*) filter (where sf.fact_type = 'recruitment') as recruitment
    from private.stale_facts(p_county_code) sf
  )
  select pg_catalog.jsonb_build_object(
    'county_code', p_county_code,
    'as_of', pg_catalog.now(),
    'targets', pg_catalog.jsonb_build_object('venues', 150, 'complete_ratio', 0.8, 'window_days', 30),
    'published', (select pg_catalog.count(*) from pub),
    'published_unknown_legal', (select pg_catalog.count(*) from pub where pub.legal_basis = 'unknown'),
    'target_venues', (select pg_catalog.count(*) from target),
    'complete_fresh', (select pg_catalog.count(*) from complete),
    'with_source', (select pg_catalog.count(*) from target where target.source_id is not null),
    'drafts', (select pg_catalog.count(*) from cv where cv.status = 'draft'),
    -- 已合併的場地不能管理、場地清單也不列：不數（與清單「位置要確認」篩選後的筆數相同）
    'needs_review', (select pg_catalog.count(*) from cv where cv.needs_review and cv.status <> 'merged'),
    -- 其中位置是估計的（發佈前一定要確認）：管理首頁的提醒分得出來
    'needs_review_estimated', (select pg_catalog.count(*) from cv
                                where cv.status <> 'merged'
                                  and private.is_estimated_location(cv.needs_review, cv.location_method)),
    'demo_venues', (select pg_catalog.count(*) from public.venues v where v.is_demo and v.deleted_at is null),
    'to_update', (select pg_catalog.jsonb_build_object(
                    'venue_core', u.venue_core, 'venue_session', u.venue_session,
                    'stall_fee', u.stall_fee, 'recruitment', u.recruitment,
                    'total', u.venue_core + u.venue_session + u.stall_fee + u.recruitment)
                  from to_update u),
    'latest_import', (select pg_catalog.jsonb_build_object(
                        'entity_type', b.entity_type, 'file_name', b.file_name, 'status', b.status,
                        'total_rows', b.total_rows, 'applied_rows', b.applied_rows, 'error_rows', b.error_rows,
                        'created_at', b.created_at)
                      from private.import_batches b
                      order by b.created_at desc, b.id
                      limit 1)
  )
  into v_result;
  return v_result;
end
$$;
comment on function public.admin_dashboard_stats(text) is
  '管理首頁：上線門檻進度、待更新數、草稿、需確認行政區（含估計的位置幾個）、示意資料、最近匯入（只回傳數量；管理員＋aal2）';
