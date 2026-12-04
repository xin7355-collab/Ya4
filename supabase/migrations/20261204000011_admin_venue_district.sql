-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000011：App 內管理模式「改行政區」（行政區人工指定；ADR-0014 補充二十一）
--
-- 問題：場地的行政區由座標自動判定（venues 的 t10_assign_district：區界內＝auto；區界外 500 公尺內＝
--   最近的區 nearest，並標「位置要確認」）。位置沒錯、但場地實際屬於隔壁的區時（夜市或市集跨兩區、港區、
--   河邊，官方地址寫的是隔壁區），App 改不了，只能請 Claude 用 admin_upsert_venue 指定
--   （APP_SPEC §4.10「改位置」的已知限制）。場地列在哪一區、各區的數量、場地頁寫的區都看 district_code，
--   區不對，攤販在那一區就找不到這個場地。
--
-- admin_venue_district_options(p_venue_id)：「改行政區」畫面要用的資料（唯讀）
--   - 場地目前的區（含縣市名）、判定方式（auto／nearest／manual）、位置要確認、座標、版本號
--   - candidates：場地位置 2 公里內的鄉鎮市區（別的縣市的也列），依「位置在區裡」→ 距離 → 代碼排序，
--     最多 20 個；每個區給縣市、距離（公尺，四捨五入；位置在區裡是 0）與 covers
--   - auto：依目前的位置自動判定會是哪一區，規則和 t10_assign_district 相同（位置在區裡 → 代碼最小的那一區；
--     否則 500 公尺內最近的區、距離一樣取代碼小的 → kind = nearest；都沒有 → null，不能改回自動判定）。
--     App 用它寫「改回依位置自動判定」會變成哪一區；SQL 測試 75 比對改回之後 trigger 真的判定的區。
--   為什麼限 2 公里：全臺有 4 個東區、2 個北區…，只列附近的區就不會選到別的縣市的同名區；位置離那一區
--   超過 2 公里，該改的是位置（「改位置」），不是用改行政區蓋過去。2 公里涵蓋跨兩區的夜市與市集、
--   港區與河邊（位置要確認的場地離最近的區都在 500 公尺內）。
--
-- admin_set_venue_district(p_venue_id, p_version, p_district_code)
--   - p_district_code 是 8 碼代碼：人工指定（district_source = manual）。只能指定場地位置 2 公里內的區
--     （伺服器用同一個函式重算，不信任 App 送來的清單）；needs_review 清成 false（管理員明確選了區＝看過了）；
--     之後改位置也不會自動換區（t10_assign_district 不碰 manual 的場地）。
--   - p_district_code 是 null：改回依位置自動判定（district_source = auto，交給 t10_assign_district 重新判定）。
--     只有人工指定的場地可以；區界外 500 公尺內 → 最近的區並標回「位置要確認」；超過 500 公尺 → PT400，
--     請先改位置（人工指定的場地不受區界檢查，可能是 Dashboard 放在外海的）。
--   - 不建來源、不改確認時間與可信度（同「位置沒錯」：確認的是場地歸哪一區，不是場地資料）；位置不動。
--   - 選的區和目前一樣 → PT400（沒有要改的；系統歸到最近的區又選同一區 → 請按「位置沒錯」）。
--   - 那一區已經有同名的場地（同區同名唯一索引）→ PT409，說出是哪一區。
--   - 草稿、已發佈、暫停營業、已歇業都可以改（狀態不變）。
--   - 共通：鎖住場地再比版本號（PT409，含連按兩次）；不存在、已刪除、已合併（PT404）；
--     權限 public.is_admin()（admin 角色＋aal2，PT403）；參數錯誤 PT400（在鎖資料列之前就回報）。
--
-- 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（只記改到的欄位），版本號由 t90_bump_version 加 1。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 可以指定的範圍（公尺）：兩支 RPC 與 App 的說明都用這個數字（App 讀 options 回傳的 radius_m）
-- ---------------------------------------------------------------------
create or replace function private.venue_district_radius_m()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 2000
$$;
comment on function private.venue_district_radius_m() is '改行政區：只能指定場地位置這個距離（公尺）內的鄉鎮市區';

-- ---------------------------------------------------------------------
-- 場地位置附近的鄉鎮市區：代碼、位置在不在區裡、距離（公尺，geography 球面距離，和 t10_assign_district 相同）
--   只給 admin_* 的 SECURITY DEFINER 函式用（讀 private 邊界）；不排序、不限筆數，由呼叫端決定
-- ---------------------------------------------------------------------
create or replace function private.venue_district_candidates(p_location extensions.geography)
returns table (code text, covers boolean, distance_m double precision)
language sql
stable
set search_path = ''
as $$
  select b.code,
         extensions.st_covers(b.boundary, p_location::extensions.geometry),
         extensions.st_distance(b.boundary::extensions.geography, p_location)
    from private.admin_area_boundaries b
   where b.level = 'district'
     -- 粗框（同 point_in_taiwan：1 度緯度約 111 km、經度在臺灣約 100 km；除以 80 km 留足餘裕）再算精確距離
     and b.boundary operator(extensions.&&)
         extensions.st_expand(p_location::extensions.geometry, private.venue_district_radius_m() / 80000.0 + 0.0001)
     and extensions.st_dwithin(b.boundary::extensions.geography, p_location, private.venue_district_radius_m())
$$;
comment on function private.venue_district_candidates(extensions.geography) is
  '改行政區：場地位置 venue_district_radius_m() 公尺內的鄉鎮市區（代碼、covers、距離）';

-- ---------------------------------------------------------------------
-- 依位置自動判定會是哪一區（和 t10_assign_district 同一套規則）；回傳 null＝區界外超過 500 公尺
-- ---------------------------------------------------------------------
create or replace function private.venue_auto_district(p_location extensions.geography)
returns table (code text, covers boolean)
language sql
stable
set search_path = ''
as $$
  select c.code, c.covers
    from private.venue_district_candidates(p_location) c
   where c.covers or c.distance_m <= 500
   -- 在區裡的先（多個區都包含這一點時取代碼最小的，同 trigger 的 order by b.code）；
   -- 都不在區裡才比距離，距離一樣取代碼小的（同 trigger 的 order by st_distance, b.code）
   order by c.covers desc, case when c.covers then 0 else c.distance_m end, c.code
   limit 1
$$;
comment on function private.venue_auto_district(extensions.geography) is
  '改行政區：依位置自動判定的區（區界內＝covers；500 公尺內最近＝nearest），規則同 tg_venues_assign_district';

-- ---------------------------------------------------------------------
-- 「縣市＋區」名稱（例：臺中市西屯區），給錯誤訊息用；找不到回 null
-- ---------------------------------------------------------------------
create or replace function private.district_full_name(p_code text)
returns text
language sql
stable
set search_path = ''
as $$
  select k.name || d.name
    from public.districts d
    join public.counties k on k.code = d.county_code
   where d.code = p_code
$$;

-- ---------------------------------------------------------------------
-- admin_venue_district_options：改行政區畫面的資料（唯讀）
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
    'radius_m', private.venue_district_radius_m(),
    'candidates', v_candidates,
    'auto', v_auto
  );
end
$$;
comment on function public.admin_venue_district_options(uuid) is
  'App「改行政區」：場地目前的區、位置 2 公里內可以指定的區、依位置自動判定會是哪一區（管理員＋aal2，唯讀）';

-- ---------------------------------------------------------------------
-- admin_set_venue_district：人工指定行政區，或改回依位置自動判定（p_district_code = null）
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
           -- 人工指定＝管理員看過了；改回自動時先清掉，區界外的 t10_assign_district 會再標回 true
           needs_review = false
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
  'App「改行政區」：人工指定場地位置 2 公里內的區（manual、清掉位置要確認），或傳 null 改回依位置自動判定；'
  '不建來源、不改確認時間（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：private 的輔助函式只給 SECURITY DEFINER 的 RPC 用；RPC 不給 anon，authenticated 可呼叫但第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function private.venue_district_radius_m() from public, anon, authenticated;
revoke all on function private.venue_district_candidates(extensions.geography) from public, anon, authenticated;
revoke all on function private.venue_auto_district(extensions.geography) from public, anon, authenticated;
revoke all on function private.district_full_name(text) from public, anon, authenticated;
revoke all on function public.admin_venue_district_options(uuid) from public, anon;
grant execute on function public.admin_venue_district_options(uuid) to authenticated, service_role;
revoke all on function public.admin_set_venue_district(uuid, integer, text) from public, anon;
grant execute on function public.admin_set_venue_district(uuid, integer, text) to authenticated, service_role;
