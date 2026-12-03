-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000003：攤位費方案加「有沒有電、有沒有水、限制」
--   SPEC_V1_RECONCILIATION §4.1、ROADMAP P1「資料」驗收條件。
--   - stall_fee_plans 新增三欄：
--       power_available boolean、water_available boolean：null＝未知（畫面顯示「未提供資料」，不能當成「沒有」）；
--       restrictions text：純文字、最多 500 字、不可只有空白（例：「不可用明火」「限非食品」）。
--     不設預設值：舊資料一律是「未知」，不會被誤標成「沒有電」。
--     三欄是方案的一部分：改價＝關閉舊期間＋新增一列，舊列的三欄原封不動；來源與確認時間沿用方案的來源三件組。
--   - 欄位層級授權：anon / authenticated 可讀三欄（012 只授權列出的欄位，新欄位要另外授權，否則 App 讀不到）；
--     寫入仍只有管理員（表層級 insert/update 授權＋RLS is_admin()）。
--   - 投稿白名單：這次**不加**這三欄。approve_submission 是原地更新整列，核准時會把方案的可信度改成
--     community_reported、確認時間改成現在（來源仍是原本的）；只回報「有電」就會讓舊的租金看起來像今天剛確認過。
--     等核准流程能套用「只改屬性、不動可信度欄位」的投稿再加（DATABASE.md §12 #19、ROADMAP P1b 前置條件）。
--   - 「只有空白」的判斷用與 App（JS String.prototype.trim）相同的空白字元：半形空白、tab、換行、
--     不換行空白、全形空白（iPhone 注音常打出來）等；預設的 btrim 只去半形空白，「　」會被當成有內容。
--   - CSV 匯入：攤位費批次接受 power_available、water_available、restrictions 三個鍵。
--     可用鍵清單抽成 private.import_allowed_keys()，admin_apply_import_batch 改呼叫它；
--     函式本體與 011 完全相同，只有取可用鍵那一行不同。之後加欄位只要換掉這個小函式。
--   只增不改：不修改任何已部署的 migration；三欄是可為 null 的新欄位，加欄位不重寫整張表。
--   lock_timeout：加欄位要拿整張表的排他鎖；碰上長時間的讀取（例：每晚備份的 pg_dump）時，與其排隊並擋住
--   所有攤位費讀取，不如 5 秒後放棄、讓部署失敗（重跑即可）。
-- =====================================================================

set local lock_timeout = '5s';

alter table public.stall_fee_plans
  add column power_available boolean,
  add column water_available boolean,
  add column restrictions text;

-- 長度用原字串算（尾端空白也算字數，存進去的就是這個長度）；只有空白的字串當成打錯，不收。
-- 空白字元與 JS trim 相同（admin_add_fee_plan 去頭尾空白也用同一組）
alter table public.stall_fee_plans
  add constraint stall_fee_plans_restrictions_chk
  check (restrictions is null or (
    char_length(restrictions) <= 500
    and btrim(restrictions, E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff') <> ''
  ));

comment on column public.stall_fee_plans.power_available is
  '有沒有供電：true 有、false 沒有、null 未知（畫面顯示「未提供資料」，不可當成沒有）';
comment on column public.stall_fee_plans.water_available is
  '有沒有供水：true 有、false 沒有、null 未知（畫面顯示「未提供資料」，不可當成沒有）';
comment on column public.stall_fee_plans.restrictions is
  '擺攤限制（公開說明，純文字 ≤ 500 字，例：不可用明火、限非食品）；null＝沒有提供';

-- 公開讀取（012 的欄位清單不含新欄位）
grant select (power_available, water_available, restrictions) on public.stall_fee_plans to anon, authenticated;

-- ---------------------------------------------------------------------
-- import_allowed_keys：各種匯入批次 raw 可用的鍵（以 _ 開頭的備註鍵在呼叫端先去掉）
--   venues          : name, aliases, venue_kind, legal_basis, parent_venue_id, address, description, manager_org,
--                     contact_phone, website_url, social_url, status, verification_level, verified_at,
--                     location_accuracy_m, district_code, lng, lat
--   venue_sessions  : venue_id 或 venue_short_id, session_type, recurrence, opens_at, closes_at,
--                     closes_next_day, valid_during, note, verification_level, verified_at
--   stall_fee_plans : venue_id 或 venue_short_id, plan_label, location_tier, goods_scope, stall_width_m,
--                     stall_depth_m, size_note, valid_during, observed_at, verified_at, verification_level,
--                     note, power_available, water_available, restrictions, components（陣列）
--   其他批次類型 → null（admin_create_import_batch 已只允許上面三種）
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
      'venue_id', 'venue_short_id', 'session_type', 'recurrence', 'opens_at', 'closes_at',
      'closes_next_day', 'valid_during', 'note', 'verification_level', 'verified_at']
    when 'stall_fee_plans' then array[
      'venue_id', 'venue_short_id', 'plan_label', 'location_tier', 'goods_scope', 'stall_width_m',
      'stall_depth_m', 'size_note', 'valid_during', 'observed_at', 'verified_at', 'verification_level',
      'note', 'power_available', 'water_available', 'restrictions', 'components']
  end
$$;
comment on function private.import_allowed_keys(text) is
  '匯入批次 raw 可用的鍵（admin_apply_import_batch 用）；加欄位時只換掉這個函式';
revoke all on function private.import_allowed_keys(text) from public;

-- ---------------------------------------------------------------------
-- admin_apply_import_batch(p_batch_id, p_max_rows)
--   與 20261130000011 相同（每次 ≤ 200 列、單列錯誤記錄後跳過、座標伺服器端轉 4326），
--   只有可用鍵改由 private.import_allowed_keys() 提供（攤位費多了三個鍵）。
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

        v_data := v_raw - array['lng', 'lat'];
        if pg_catalog.jsonb_typeof(v_data -> 'aliases') = 'string' then
          v_data := v_data || pg_catalog.jsonb_build_object('aliases',
            pg_catalog.to_jsonb(array(
              select pg_catalog.btrim(a)
              from pg_catalog.regexp_split_to_table(v_data ->> 'aliases', '[,、;；，]') as a
              where pg_catalog.btrim(a) <> '')));
        end if;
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
                     '疑似重複：150 公尺內已有同名場地（%s），未自動新增；確認後請用 admin_resolve_import_row 改為 update 或 skip',
                     v_dup.short_id)
             where id = r.id;
            v_errors := v_errors + 1;
            continue;
          end if;
          v_data := v_data || pg_catalog.jsonb_build_object('source_id', b.source_id);
          v_new_id := private.insert_from_jsonb('venues', pg_catalog.jsonb_strip_nulls(v_data));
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
  '套用匯入批次（admin）：每次 ≤ 200 列、座標伺服器端轉 4326、錯誤列記錄後跳過';
