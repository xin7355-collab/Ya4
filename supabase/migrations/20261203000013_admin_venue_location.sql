-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000013：App 內管理模式「改位置」（APP_SPEC §4.10 第 6 項「拖曳 pin」）
--   admin_update_venue_location：把場地的標記移到新位置（地圖點選或拖動、手機定位、貼上座標）。
--   admin_accept_venue_location：位置在行政區界外但沒錯時，清掉「位置要確認」（needs_review）。
--
--   - admin_update_venue_location(p_venue_id, p_version, p_lng, p_lat, p_location_method, p_mode, p_method, p_evidence_url)
--       p_mode 一定要選（同「修改基本資料」的查證後修改／只改錯字，APP_SPEC §5.3）：
--       - verified（查證後修改：場地搬家了、到現場重新定位）：確認方式必選（電話、現場、官方公告＋網址），
--         來源依確認方式自動建立、可信度依確認方式、確認時間＝現在。
--       - fix（只修正標記：場地沒有搬，是標記原本就放錯了）：不建來源，來源、可信度、確認時間都不動；
--         確認方式與公告網址不能送（送了就擋，避免 App 以為有記下確認方式）。
--       為什麼分兩種：位置是場地本體的事實（攤販導航的目的地），換了地方要說得出怎麼確認的；只是把放歪的
--       標記拉正，沒有重新確認任何事，確認時間變成現在會讓沒查證的資料看起來比較新。伺服器分不出是哪一種
--       （同 admin_fix_venue_typo 的「錯字由管理員判斷」），由管理員選；稽核紀錄記下操作者與改了哪些欄位。
--       注意稽核對空間欄位只存 md5（20261130000002，避免稽核表膨脹），存不到原本的座標：原本的座標放在回傳的
--       previous_lng／previous_lat，App 在成功畫面顯示，改錯了可以照著改回去（再早的位置只能從備份找）。
--     - 座標：先比範圍（NaN、無限大、超出經緯度範圍都擋），再四捨五入到小數 6 位（約 0.1 公尺；場地位置是
--       公開位置，ADR-0014 的例外），再用 private.point_in_taiwan 的 500 公尺緩衝（同 admin_create_venue：
--       行政區 trigger 只接受鄉鎮市區界 500 公尺內的點，先在這裡擋，管理員才會看到「重新選位置」）。
--     - 定位方式只收 pin（地圖選點、拖動、貼上座標）與 gps（手機定位）；location_accuracy_m 清成 null
--       （舊的誤差是舊位置的，留著會誤導）。行政區由既有的 t10_assign_district trigger 重新判定：
--       區界內＝auto；區界外 500 公尺內＝最近的區（nearest）並標 needs_review；人工指定（manual）的不會改區，
--       回傳 district_source 讓 App 說清楚。
--     - needs_review：管理員明確存了新位置＝看過了，先設成 false；新位置還是在區界外時 trigger 會再標回 true，
--       App 的成功畫面就提醒「系統先歸到最近的區」，位置沒錯的話按「位置沒錯」（admin_accept_venue_location）。
--     - 位置和原本一樣（四捨五入到 6 位後經緯度都相同）→ PT400：fix 沒有要改的；verified 請用
--       「確認資料仍正確」（admin_confirm_fact 的場地基本資料包含位置）。
--     - 搬到的那一區已經有同名場地（同區同名唯一索引）→ PT409；行政區 trigger 的 22023 統一成 PT400。
--     - 草稿、已發佈、暫停營業、已歇業都可以改位置（狀態不變）。
--   - admin_accept_venue_location(p_venue_id, p_version)：位置在行政區界外（例：港區、河邊、界線附近），
--       系統歸到最近的區（nearest），管理員看過覺得位置與區都對 → needs_review＝false。只改這個旗標：
--       不建來源、不改確認時間（確認的是「系統猜的區」，不是場地資料）。不是「位置要確認」的場地 → PT409。
--       區不對時 App 沒有辦法改（人工指定行政區請 Claude 處理），所以這裡不收行政區。
--   - 為什麼不用既有的 admin_set_venue_location（20261130000011，Dashboard 用）：沒有版本號、連已刪除與合併的
--     場地都會改、錯誤碼是內建的（42501、22023）、不分查證與修正、不清 needs_review。App 一律用專用 RPC
--     （同 20261203000010～12）；admin_set_venue_location 留給 Dashboard，不動。
--   - 共通：鎖住場地再比版本號（PT409，含連按兩次）；不存在、已刪除、已合併（PT404）；
--     權限 public.is_admin()（admin 角色＋aal2，PT403）；參數錯誤 PT400（在鎖資料列之前就回報）。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入；版本號由 t90_bump_version 加 1。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_update_venue_location：改位置（App「改位置」）
-- ---------------------------------------------------------------------
create or replace function public.admin_update_venue_location(
  p_venue_id uuid,
  p_version integer,
  p_lng double precision,
  p_lat double precision,
  p_location_method text,
  p_mode text,
  p_method text default null,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lng_n numeric;
  v_lat_n numeric;
  v_old public.venues%rowtype;
  v_old_lng double precision;
  v_old_lat double precision;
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
  if p_lng is null or p_lat is null then
    raise exception '缺少座標，請在地圖上選位置' using errcode = 'PT400';
  end if;
  -- 先擋 NaN（比任何數都大）、無限大與超出經緯度範圍的值，再四捨五入：point_in_taiwan 的經緯度框也會擋，
  -- 先在這裡擋是不讓這些值進到 numeric 轉換與 PostGIS（PostgreSQL 13 以前無限大轉 numeric 會直接出錯）
  if not (p_lng between -180 and 180) or not (p_lat between -90 and 90) then
    raise exception '座標不在臺灣範圍內，請重新選擇位置' using errcode = 'PT400';
  end if;
  v_lng_n := pg_catalog.round(p_lng::numeric, 6);
  v_lat_n := pg_catalog.round(p_lat::numeric, 6);
  if not private.point_in_taiwan(v_lng_n::double precision, v_lat_n::double precision, 500) then
    raise exception '座標不在臺灣範圍內，請重新選擇位置' using errcode = 'PT400';
  end if;
  if p_location_method is null or p_location_method not in ('pin', 'gps') then
    raise exception '定位方式只能是地圖選點（pin）或手機定位（gps）' using errcode = 'PT400';
  end if;
  if p_mode is null or p_mode not in ('verified', 'fix') then
    raise exception '修改方式只能是查證後修改（verified）或只修正標記（fix）' using errcode = 'PT400';
  end if;
  if p_mode = 'verified' then
    -- create_staff_source 會再檢查一次（含公告網址）；確認方式在鎖資料列之前就回報
    if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
      raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
    end if;
  elsif p_method is not null or p_evidence_url is not null then
    raise exception '只修正標記不算重新確認，不用選確認方式；換了地方請選「查證後修改」' using errcode = 'PT400';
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

  v_old_lng := extensions.st_x(v_old.location::extensions.geometry);
  v_old_lat := extensions.st_y(v_old.location::extensions.geometry);
  if pg_catalog.round(v_old_lng::numeric, 6) = v_lng_n and pg_catalog.round(v_old_lat::numeric, 6) = v_lat_n then
    if p_mode = 'verified' then
      raise exception '位置和原本一樣，沒有要改的地方；位置與其他資料都沒變，請用「確認資料仍正確」' using errcode = 'PT400';
    end if;
    raise exception '位置和原本一樣，沒有要改的地方' using errcode = 'PT400';
  end if;

  if p_mode = 'verified' then
    v_source := private.create_staff_source(p_method, p_evidence_url);
    v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;
  end if;

  -- 寫入失敗時換成說得出下一步的錯誤再丟出：整個呼叫（含上面建立的來源）一起退回，不會留下沒有用到的來源
  begin
    update public.venues
       set location = extensions.st_setsrid(
                        extensions.st_makepoint(v_lng_n::double precision, v_lat_n::double precision), 4326
                      )::extensions.geography,
           location_method = p_location_method::public.location_method,
           location_accuracy_m = null,
           -- 管理員明確存了新位置＝看過了；新位置仍在區界外時 t10_assign_district 會再標回 true
           needs_review = false,
           source_id = case when p_mode = 'verified' then v_source else source_id end,
           verification_level = case when p_mode = 'verified' then v_level else verification_level end,
           verified_at = case when p_mode = 'verified' then pg_catalog.now() else verified_at end
     where id = p_venue_id
    returning * into v_row;
  exception
    when unique_violation then
      raise exception '新位置所在的行政區已經有同名的場地「%」，請確認是不是重複建立（重複的話請刪除其中一個）', v_old.name
        using errcode = 'PT409';
    when invalid_parameter_value then
      -- 行政區 trigger 用 22023；統一成 PT400，App 只需要處理一種「參數錯誤」
      raise exception '%', sqlerrm using errcode = 'PT400';
  end;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'lng', extensions.st_x(v_row.location::extensions.geometry),
    'lat', extensions.st_y(v_row.location::extensions.geometry),
    'location_method', v_row.location_method::text,
    'previous_lng', v_old_lng,
    'previous_lat', v_old_lat,
    'district_code', v_row.district_code,
    'district_name', (select d.name from public.districts d where d.code = v_row.district_code),
    'previous_district_code', v_old.district_code,
    'previous_district_name', (select d.name from public.districts d where d.code = v_old.district_code),
    'district_source', v_row.district_source::text,
    'needs_review', v_row.needs_review,
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_update_venue_location(uuid, integer, double precision, double precision, text, text, text, text) is
  'App「改位置」：查證後修改（確認方式必選、自動建來源、確認時間＝現在）或只修正標記（來源與確認時間不動）；'
  '座標存小數 6 位、行政區由 trigger 重新判定（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_accept_venue_location：位置在行政區界外但沒錯（App「位置沒錯」）
-- ---------------------------------------------------------------------
create or replace function public.admin_accept_venue_location(
  p_venue_id uuid,
  p_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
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

  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再處理'
      using errcode = 'PT409';
  end if;
  if not v_old.needs_review then
    raise exception '這個場地的位置不用確認了' using errcode = 'PT409';
  end if;

  -- 只改旗標（不在 t10_assign_district 的欄位清單裡，行政區不會重新判定）
  update public.venues
     set needs_review = false
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'lng', extensions.st_x(v_row.location::extensions.geometry),
    'lat', extensions.st_y(v_row.location::extensions.geometry),
    'district_code', v_row.district_code,
    'district_name', (select d.name from public.districts d where d.code = v_row.district_code),
    'district_source', v_row.district_source::text,
    'needs_review', v_row.needs_review
  );
end
$$;
comment on function public.admin_accept_venue_location(uuid, integer) is
  'App「位置沒錯」：清掉位置要確認（needs_review）；不建來源、不改確認時間（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_update_venue_location(uuid, integer, double precision, double precision, text, text, text, text)
  from public, anon;
grant execute on function public.admin_update_venue_location(uuid, integer, double precision, double precision, text, text, text, text)
  to authenticated, service_role;
revoke all on function public.admin_accept_venue_location(uuid, integer) from public, anon;
grant execute on function public.admin_accept_venue_location(uuid, integer) to authenticated, service_role;
