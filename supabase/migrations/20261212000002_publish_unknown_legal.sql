-- =====================================================================
-- 攤販人生 P1 ‧ 20261212000002：「合法性未查證」的場地可以發佈（ADR-0021）
--   - 為什麼：創辦人 2026-12-12：「我覺得你做的太嚴格了，很多都不收」。以前合法性查不到設置依據的地點
--     （新北市場處的列管夜市、集合攤販名冊、觀光網站介紹的夜市等）只能存草稿、使用者看不到，等於沒收。
--     收錄標準改成「有政府來源、有管理單位或主辦單位」就收，合法性照證據標；證據不夠的標「合法性未查證」，
--     而且可以公開。App 本來就照這個狀態設計：場地頁灰色徽章＋固定提醒「擺攤前請先向主管機關確認」，
--     「找攤位」預設不列（find_venues 的 p_include_unknown_legal 不變），地圖、清單、搜尋照常列出。
--     CSV 匯入本來就能直接公開未查證的場地（admin_apply_import_batch 沒有擋），這裡讓其他路徑一致。
--   - 改了什麼（四支函式各拿掉一個檢查，create or replace；參數、回傳、其他檢查與錯誤碼的先後順序都不變，
--     函式本體從原本的 migration 原樣複製，只刪那一段）：
--       admin_create_venue（20261204000003）：合法性未查證也可以直接存成已發佈（原本 PT400）
--       admin_update_venue（20261204000003）：已公開的場地也可以改成未查證（原本 PT400 要先改回草稿）——
--         查到原本的依據不成立時，不用先讓場地從地圖消失
--       admin_set_venue_status（20261206000001）：合法性未查證也可以發佈（原本 PT409）；
--         admin_publish_venues 逐一呼叫它，所以一次發佈與寫入包的發佈也跟著放寬
--       admin_set_venue_operating_status（20261203000012）：合法性未查證也可以恢復營業（原本 PT409）
--   - 沒有改的：估計的位置還沒確認仍然不能發佈；上層場地沒公開仍然不能發佈；find_venues 預設仍排除未查證；
--     管理首頁「上線門檻」仍然只算查證過的類別（admin_dashboard_stats 的 published_unknown_legal 照舊回傳，
--     App 把提醒改成說明，不再是紅燈）。
--   - 只改函式，不改任何資料表；權限再設一次（create or replace 本來就保留權限，寫明比較不會漏）。
--   - 要還原：新 migration 把這四段檢查加回去，再把未查證的已發佈場地改回草稿（不會刪資料）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_create_venue：與 20261204000003 相同，只拿掉「合法性未查證只能存草稿」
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
  -- 合法性未查證也可以直接發佈（ADR-0021）：場地頁標灰色「合法性未查證」、找攤位預設不列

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
  'App「新增場地」：同一交易內建立來源與場地；可信度由確認方式決定；合法性未查證也可以發佈（ADR-0021）；'
  '電話選填、存成統一寫法（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_update_venue：與 20261204000003 相同，只拿掉「已公開的場地不能改回未查證」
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
  -- 已公開的場地也可以改成「合法性未查證」（ADR-0021）：查到原本的依據不成立時，不用先改回草稿讓它從地圖消失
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
  '來源與可信度依確認方式；已公開的場地也可以改成未查證（ADR-0021）；同區同名擋下（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_set_venue_status：與 20261206000001 相同，只拿掉「合法性未查證不能發佈」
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
    -- 合法性未查證也可以發佈（ADR-0021）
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
  'App「發佈這個場地」「改回草稿」：只在草稿與已發佈之間切換；發佈要估計的位置已確認、上層場地已公開'
  '（合法性未查證也可以發佈，ADR-0021）；不改確認時間（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_set_venue_operating_status：與 20261203000012 相同，只拿掉「合法性未查證不能恢復營業」
-- ---------------------------------------------------------------------
create or replace function public.admin_set_venue_operating_status(
  p_venue_id uuid,
  p_version integer,
  p_status text,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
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
  if p_status is null or p_status not in ('published', 'temporarily_closed', 'permanently_closed') then
    raise exception '營業狀態只能是恢復營業（published）、暫停營業（temporarily_closed）或已歇業（permanently_closed）'
      using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次，含公告網址）：在鎖資料列之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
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
  if v_old.status = 'draft' then
    raise exception '草稿還沒公開，不用暫停營業或歇業；要公開請按「發佈這個場地」，建錯了請用「刪除（建錯了）」'
      using errcode = 'PT409';
  end if;
  if v_old.status::text = p_status then
    raise exception '這個場地已經是「%」了',
      case p_status when 'published' then '營業中' when 'temporarily_closed' then '暫停營業' else '已歇業' end
      using errcode = 'PT409';
  end if;
  -- 合法性未查證也可以恢復營業（ADR-0021）

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  update public.venues
     set status = p_status::public.venue_status,
         source_id = v_source,
         verification_level = v_level,
         verified_at = pg_catalog.now()
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'previous_status', v_old.status::text,
    'status', v_row.status::text,
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_set_venue_operating_status(uuid, integer, text, text, text) is
  'App「下架」：營業中、暫停營業、已歇業之間切換；確認方式必選、自動建來源、確認時間＝現在；'
  '草稿不能用；合法性未查證也可以恢復營業（ADR-0021）（管理員＋aal2）';

comment on function public.admin_publish_venues(jsonb) is
  'App「一次發佈草稿」：最多 50 個場地，每個照「發佈這個場地」的規則（版本號、估計的位置、上層場地）各自成功或失敗；'
  '同一批的上層先發佈；回傳每個場地的結果（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()（與原本相同，再寫一次）
-- ---------------------------------------------------------------------
revoke all on function public.admin_create_venue(jsonb, text, text) from public, anon;
grant execute on function public.admin_create_venue(jsonb, text, text) to authenticated, service_role;
revoke all on function public.admin_update_venue(uuid, integer, jsonb, text, text) from public, anon;
grant execute on function public.admin_update_venue(uuid, integer, jsonb, text, text) to authenticated, service_role;
revoke all on function public.admin_set_venue_status(uuid, integer, text) from public, anon;
grant execute on function public.admin_set_venue_status(uuid, integer, text) to authenticated, service_role;
revoke all on function public.admin_set_venue_operating_status(uuid, integer, text, text, text) from public, anon;
grant execute on function public.admin_set_venue_operating_status(uuid, integer, text, text, text) to authenticated, service_role;
