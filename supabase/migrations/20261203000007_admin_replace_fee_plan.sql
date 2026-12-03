-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000007：App 內管理模式「修改攤位費」（改價／更正）
--   - private.normalize_fee_plan(p_plan)：攤位費方案輸入的檢查與整理，從 admin_add_fee_plan 原封不動抽出
--     （錯誤訊息、檢查順序都一樣）。新增與修改共用同一套規則：不會一邊收、一邊擋。
--   - private.insert_fee_components(p_plan_id, p_items)：依送出的順序寫入費用項目，回傳含 id 的項目。
--   - admin_add_fee_plan：改用上面兩個，行為不變（SQL 測試 87 一行都沒改，要全過）。
--   - admin_replace_fee_plan(p_plan_id, p_version, p_mode, p_effective_from, p_plan, p_method, p_evidence_url)：
--       p_mode = 'change'（改價或條件改變）：舊方案的有效期間結束在生效日前一天（存成 [開始, 生效日)），
--         新方案從生效日開始，沿用舊方案的結束日（App 建的方案沒有結束日）與位置等級。舊方案留著當紀錄。
--         生效日要晚於舊方案的開始日（同一天開始＝原本就填錯了，請用更正）、最晚一年內、在舊方案結束之前。
--       p_mode = 'correct'（更正：原本就填錯了）：舊方案軟刪除（deleted_reason 寫「更正」），新方案沿用
--         舊方案的有效期間與位置等級。錯的內容留在稽核紀錄，不再當成「曾經有效」。
--     兩種都在同一個交易：檢查 → 取場地鎖（與 admin_add_fee_plan 同一把）→ 比版本號 → 改舊方案 → 新增方案與項目。
--     新方案的來源依確認方式自動建立、可信度依確認方式、確認時間＝現在。
--   - 為什麼改價不直接改那一列：攤位費要留歷史（資料庫鐵律 7：改價＝關閉舊期間＋新增一列，不直接覆蓋），
--     日後的「歷年攤費」與糾紛查證都靠它；更正則相反：填錯的資料不該留成「曾經有效」的期間。
--   - 權限 public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、
--     PT409 版本號不符（含連按兩次）、方案已經結束、同名同品項的另一個方案期間重疊。
--   - 只新增／替換函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入；版本號由 t90_bump_version 加 1。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.normalize_fee_plan：攤位費方案（不含場地、期間、來源）的檢查與整理
--   規則見 20261203000004 的 admin_add_fee_plan 說明（這裡是同一份程式碼搬過來）。
--   回傳整理好的 jsonb：plan_label、goods_scope、stall_width_m、stall_depth_m、size_note、power_available、
--   water_available、restrictions、note、components（每項 component、amount_min、amount_max、pct_min、pct_max、
--   unit、refundable、note；上限等於下限已改成 null、尺寸已存到小數 1 位）。
-- ---------------------------------------------------------------------
create or replace function private.normalize_fee_plan(p_plan jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_allowed constant text[] := array[
    'plan_label', 'goods_scope', 'stall_width_m', 'stall_depth_m', 'size_note',
    'power_available', 'water_available', 'restrictions', 'note', 'components'];
  v_comp_allowed constant text[] := array[
    'component', 'amount_min', 'amount_max', 'pct_min', 'pct_max', 'unit', 'refundable', 'note'];
  v_max_amount constant numeric := 10000000;
  -- 去頭尾空白用的字元（與 migration 20261203000003 的 restrictions CHECK、App 的 JS trim 相同）
  v_ws constant text := E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  v_bad text[];
  v_label text;
  v_scope public.goods_scope := 'any';
  v_width numeric(4, 1);
  v_depth numeric(4, 1);
  v_size_note text;
  v_power boolean;
  v_water boolean;
  v_restrictions text;
  v_note text;
  v_count int;
  e record;
  v_kind public.fee_component;
  v_amin int;
  v_amax int;
  v_pmin numeric(5, 2);
  v_pmax numeric(5, 2);
  v_unit public.fee_unit;
  v_refundable boolean;
  v_cnote text;
  v_items jsonb := '[]'::jsonb;
begin
  if p_plan is null or pg_catalog.jsonb_typeof(p_plan) <> 'object' then
    raise exception '攤位費資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_plan) as k
  where k <> all (v_allowed);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;

  -- 方案名稱
  if pg_catalog.jsonb_typeof(p_plan -> 'plan_label') is distinct from 'string' then
    raise exception '請填方案名稱（例：一般攤位、固定攤）' using errcode = 'PT400';
  end if;
  v_label := pg_catalog.btrim(p_plan ->> 'plan_label', v_ws);
  if pg_catalog.char_length(v_label) not between 1 and 60 then
    raise exception '方案名稱要 1–60 字' using errcode = 'PT400';
  end if;

  -- 品項範圍
  if pg_catalog.jsonb_typeof(p_plan -> 'goods_scope') not in ('string', 'null') then
    raise exception '品項範圍格式不對' using errcode = 'PT400';
  end if;
  if p_plan ->> 'goods_scope' is not null then
    if (p_plan ->> 'goods_scope') <> all (pg_catalog.enum_range(null::public.goods_scope)::text[]) then
      raise exception '不認得的品項範圍：%', pg_catalog.left(p_plan ->> 'goods_scope', 40) using errcode = 'PT400';
    end if;
    v_scope := (p_plan ->> 'goods_scope')::public.goods_scope;
  end if;

  -- 攤位尺寸（寬、深一起給）
  if pg_catalog.jsonb_typeof(p_plan -> 'stall_width_m') not in ('number', 'null')
     or pg_catalog.jsonb_typeof(p_plan -> 'stall_depth_m') not in ('number', 'null') then
    raise exception '攤位寬、深要是數字（公尺）' using errcode = 'PT400';
  end if;
  if (p_plan ->> 'stall_width_m' is null) <> (p_plan ->> 'stall_depth_m' is null) then
    raise exception '攤位寬、深要一起填（只知道一邊就寫在尺寸說明）' using errcode = 'PT400';
  end if;
  if p_plan ->> 'stall_width_m' is not null then
    if (p_plan ->> 'stall_width_m')::numeric not between 0.1 and 99.9
       or (p_plan ->> 'stall_depth_m')::numeric not between 0.1 and 99.9 then
      raise exception '攤位寬、深要在 0.1–99.9 公尺之間' using errcode = 'PT400';
    end if;
    v_width := (p_plan ->> 'stall_width_m')::numeric;
    v_depth := (p_plan ->> 'stall_depth_m')::numeric;
  end if;

  -- 文字欄位：必須是文字或 null；去前後空白，空的存 null
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.unnest(array['size_note', 'restrictions', 'note']) as k
  where pg_catalog.jsonb_typeof(p_plan -> k) not in ('string', 'null');
  if v_bad is not null then
    raise exception '這些欄位必須是文字：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;
  v_size_note := nullif(pg_catalog.btrim(p_plan ->> 'size_note', v_ws), '');
  v_restrictions := nullif(pg_catalog.btrim(p_plan ->> 'restrictions', v_ws), '');
  v_note := nullif(pg_catalog.btrim(p_plan ->> 'note', v_ws), '');
  if pg_catalog.char_length(v_size_note) > 100 then
    raise exception '尺寸說明最多 100 字' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_restrictions) > 500 then
    raise exception '限制最多 500 字' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_note) > 500 then
    raise exception '備註最多 500 字' using errcode = 'PT400';
  end if;

  -- 有沒有電、水：true／false／null（null＝不知道）
  if pg_catalog.jsonb_typeof(p_plan -> 'power_available') not in ('boolean', 'null')
     or pg_catalog.jsonb_typeof(p_plan -> 'water_available') not in ('boolean', 'null') then
    raise exception '有沒有電、水只能是有（true）、沒有（false）或不知道（null）' using errcode = 'PT400';
  end if;
  v_power := (p_plan ->> 'power_available')::boolean;
  v_water := (p_plan ->> 'water_available')::boolean;

  -- 費用項目
  if pg_catalog.jsonb_typeof(p_plan -> 'components') is distinct from 'array' then
    raise exception '請至少填一個費用項目（例：攤位租金）' using errcode = 'PT400';
  end if;
  v_count := pg_catalog.jsonb_array_length(p_plan -> 'components');
  if v_count = 0 then
    raise exception '請至少填一個費用項目（例：攤位租金）' using errcode = 'PT400';
  end if;
  if v_count > 12 then
    raise exception '費用項目最多 12 項' using errcode = 'PT400';
  end if;

  -- order by：「第 N 項」與寫入、回傳的順序都照送出的順序（不靠函式的實作行為）
  for e in
    select x.value as item, x.ordinality as n
    from pg_catalog.jsonb_array_elements(p_plan -> 'components') with ordinality as x
    order by x.ordinality
  loop
    if pg_catalog.jsonb_typeof(e.item) <> 'object' then
      raise exception '第 % 項費用格式不對', e.n using errcode = 'PT400';
    end if;
    select pg_catalog.array_agg(k order by k) into v_bad
    from pg_catalog.jsonb_object_keys(e.item) as k
    where k <> all (v_comp_allowed);
    if v_bad is not null then
      raise exception '第 % 項費用有不允許的欄位：%', e.n, pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200)
        using errcode = 'PT400';
    end if;

    if pg_catalog.jsonb_typeof(e.item -> 'component') is distinct from 'string'
       or (e.item ->> 'component') <> all (pg_catalog.enum_range(null::public.fee_component)::text[]) then
      raise exception '第 % 項費用請選項目（攤位租金、管理費、清潔費…）', e.n using errcode = 'PT400';
    end if;
    v_kind := (e.item ->> 'component')::public.fee_component;

    -- 型別先全部檢查（null 一律當沒給）
    if pg_catalog.jsonb_typeof(e.item -> 'amount_min') not in ('number', 'null')
       or pg_catalog.jsonb_typeof(e.item -> 'amount_max') not in ('number', 'null')
       or pg_catalog.jsonb_typeof(e.item -> 'pct_min') not in ('number', 'null')
       or pg_catalog.jsonb_typeof(e.item -> 'pct_max') not in ('number', 'null') then
      raise exception '第 % 項費用的金額或百分比要是數字', e.n using errcode = 'PT400';
    end if;
    if pg_catalog.jsonb_typeof(e.item -> 'unit') not in ('string', 'null')
       or pg_catalog.jsonb_typeof(e.item -> 'refundable') not in ('boolean', 'null')
       or pg_catalog.jsonb_typeof(e.item -> 'note') not in ('string', 'null') then
      raise exception '第 % 項費用的單位、可否退還或備註格式不對', e.n using errcode = 'PT400';
    end if;

    v_amin := null; v_amax := null; v_pmin := null; v_pmax := null; v_unit := null;
    if (e.item ->> 'amount_min' is not null) = (e.item ->> 'pct_min' is not null) then
      raise exception '第 % 項費用要填金額或百分比其中一種', e.n using errcode = 'PT400';
    end if;

    if e.item ->> 'amount_min' is not null then
      if e.item ->> 'pct_max' is not null then
        raise exception '第 % 項費用要填金額或百分比其中一種', e.n using errcode = 'PT400';
      end if;
      if (e.item ->> 'amount_min')::numeric <> pg_catalog.trunc((e.item ->> 'amount_min')::numeric)
         or (e.item ->> 'amount_max')::numeric <> pg_catalog.trunc((e.item ->> 'amount_max')::numeric) then
        raise exception '第 % 項費用的金額要是整數（新台幣元）', e.n using errcode = 'PT400';
      end if;
      if (e.item ->> 'amount_min')::numeric not between 0 and v_max_amount
         or (e.item ->> 'amount_max')::numeric not between 0 and v_max_amount then
        raise exception '第 % 項費用的金額要在 0–10,000,000 元之間', e.n using errcode = 'PT400';
      end if;
      -- 經 numeric 轉：3000.0 這種寫法直接轉 int 會失敗（上面已確認是整數）
      v_amin := (e.item ->> 'amount_min')::numeric::int;
      v_amax := (e.item ->> 'amount_max')::numeric::int;
      if v_amax < v_amin then
        raise exception '第 % 項費用的最高金額不能小於最低金額', e.n using errcode = 'PT400';
      end if;
      if v_amax = v_amin then
        v_amax := null; -- 上限 null＝固定金額
      end if;
      if e.item ->> 'unit' is null then
        raise exception '第 % 項費用請選計費單位（每月、每營業日、每檔…）', e.n using errcode = 'PT400';
      end if;
      if (e.item ->> 'unit') <> all (pg_catalog.enum_range(null::public.fee_unit)::text[]) then
        raise exception '第 % 項費用的計費單位不認得：%', e.n, pg_catalog.left(e.item ->> 'unit', 40) using errcode = 'PT400';
      end if;
      v_unit := (e.item ->> 'unit')::public.fee_unit;
    else
      if e.item ->> 'amount_max' is not null then
        raise exception '第 % 項費用要填金額或百分比其中一種', e.n using errcode = 'PT400';
      end if;
      if e.item ->> 'unit' is not null then
        raise exception '第 % 項費用是百分比（營業額比例），不用填計費單位', e.n using errcode = 'PT400';
      end if;
      if (e.item ->> 'pct_min')::numeric not between 0 and 100
         or (e.item ->> 'pct_max')::numeric not between 0 and 100 then
        raise exception '第 % 項費用的百分比要在 0–100 之間', e.n using errcode = 'PT400';
      end if;
      if pg_catalog.scale((e.item ->> 'pct_min')::numeric) > 2 or pg_catalog.scale((e.item ->> 'pct_max')::numeric) > 2 then
        raise exception '第 % 項費用的百分比最多到小數 2 位', e.n using errcode = 'PT400';
      end if;
      v_pmin := (e.item ->> 'pct_min')::numeric;
      v_pmax := (e.item ->> 'pct_max')::numeric;
      if v_pmax < v_pmin then
        raise exception '第 % 項費用的最高百分比不能小於最低百分比', e.n using errcode = 'PT400';
      end if;
      if v_pmax = v_pmin then
        v_pmax := null;
      end if;
    end if;

    v_refundable := coalesce((e.item ->> 'refundable')::boolean, false);
    v_cnote := nullif(pg_catalog.btrim(e.item ->> 'note', v_ws), '');
    if pg_catalog.char_length(v_cnote) > 100 then
      raise exception '第 % 項費用的備註最多 100 字', e.n using errcode = 'PT400';
    end if;

    v_items := v_items || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'component', v_kind, 'amount_min', v_amin, 'amount_max', v_amax, 'pct_min', v_pmin, 'pct_max', v_pmax,
      'unit', v_unit, 'refundable', v_refundable, 'note', v_cnote));
  end loop;

  return pg_catalog.jsonb_build_object(
    'plan_label', v_label,
    'goods_scope', v_scope,
    'stall_width_m', v_width,
    'stall_depth_m', v_depth,
    'size_note', v_size_note,
    'power_available', v_power,
    'water_available', v_water,
    'restrictions', v_restrictions,
    'note', v_note,
    'components', v_items
  );
end
$$;
comment on function private.normalize_fee_plan(jsonb) is
  '攤位費方案輸入的檢查與整理（admin_add_fee_plan、admin_replace_fee_plan 共用）；不合就 PT400';

-- ---------------------------------------------------------------------
-- private.insert_fee_components：依送出的順序寫入費用項目（一項一項寫，最多 12 項），回傳含 id 的項目
-- ---------------------------------------------------------------------
create or replace function private.insert_fee_components(p_plan_id uuid, p_items jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_item jsonb;
  v_comp_id uuid;
  v_out jsonb := '[]'::jsonb;
begin
  for v_item in
    select x.value from pg_catalog.jsonb_array_elements(p_items) with ordinality as x (value, n) order by x.n
  loop
    insert into public.stall_fee_components (plan_id, component, amount_min, amount_max, pct_min, pct_max, unit, refundable, note)
    values (
      p_plan_id,
      (v_item ->> 'component')::public.fee_component,
      (v_item ->> 'amount_min')::int,
      (v_item ->> 'amount_max')::int,
      (v_item ->> 'pct_min')::numeric,
      (v_item ->> 'pct_max')::numeric,
      (v_item ->> 'unit')::public.fee_unit,
      (v_item ->> 'refundable')::boolean,
      v_item ->> 'note'
    )
    returning id into v_comp_id;
    v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_comp_id) || v_item);
  end loop;
  return v_out;
end
$$;
comment on function private.insert_fee_components(uuid, jsonb) is
  '依送出的順序寫入費用項目（normalize_fee_plan 整理過的 components），回傳含 id 的項目';

-- ---------------------------------------------------------------------
-- admin_add_fee_plan：改用共用的檢查與寫入（規則、錯誤訊息、回傳都不變；說明見 20261203000004）
-- ---------------------------------------------------------------------
create or replace function public.admin_add_fee_plan(
  p_venue_id uuid,
  p_plan jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws constant text := E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  v_n jsonb;
  v_label text;
  v_scope public.goods_scope;
  v_source uuid;
  v_level public.verification_level;
  v_id uuid;
  v_version int;
  v_verified_at timestamptz;
  v_valid daterange;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue_id is null then
    raise exception '缺少場地 id' using errcode = 'PT400';
  end if;
  if p_plan is null or pg_catalog.jsonb_typeof(p_plan) <> 'object' then
    raise exception '攤位費資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次）：在取鎖、查場地之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;
  v_n := private.normalize_fee_plan(p_plan);
  v_label := v_n ->> 'plan_label';
  v_scope := (v_n ->> 'goods_scope')::public.goods_scope;

  -- 同一場地的新增與修改一次只跑一個（重複檢查與寫入之間不會被另一個請求插隊）
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_add_fee_plan:' || p_venue_id::text, 0));

  if not exists (
    select 1 from public.venues v
    where v.id = p_venue_id and v.deleted_at is null and v.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;

  -- 名稱去空白後比對：匯入的舊資料若帶空白，畫面上看起來一樣的方案也算重複
  if exists (
    select 1 from public.stall_fee_plans p
    where p.venue_id = p_venue_id
      and p.deleted_at is null
      and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > public.taipei_today())
      and pg_catalog.btrim(p.plan_label, v_ws) = v_label
      and p.goods_scope = v_scope
  ) then
    raise exception '這個場地已經有「%」（同樣品項範圍）的現行方案，不能重複新增；如果是另一種方案，請換一個方案名稱', v_label
      using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  begin
    insert into public.stall_fee_plans (
      venue_id, plan_label, goods_scope, stall_width_m, stall_depth_m, size_note,
      power_available, water_available, restrictions, note,
      valid_during, source_id, verification_level, verified_at
    )
    values (
      p_venue_id, v_label, v_scope, (v_n ->> 'stall_width_m')::numeric, (v_n ->> 'stall_depth_m')::numeric,
      v_n ->> 'size_note', (v_n ->> 'power_available')::boolean, (v_n ->> 'water_available')::boolean,
      v_n ->> 'restrictions', v_n ->> 'note',
      pg_catalog.daterange(public.taipei_today(), null), v_source, v_level, pg_catalog.now()
    )
    returning id, version, verified_at, valid_during into v_id, v_version, v_verified_at, v_valid;
  exception when exclusion_violation then
    -- 上面已檢查過；這裡防的是不取同一把鎖的寫入（例：匯入）剛好同時建了同名方案
    raise exception '這個場地已經有「%」（同樣品項範圍）的現行方案，不能重複新增；如果是另一種方案，請換一個方案名稱', v_label
      using errcode = 'PT409';
  end;

  return pg_catalog.jsonb_build_object(
    'id', v_id,
    'venue_id', p_venue_id,
    'version', v_version,
    'plan_label', v_label,
    'goods_scope', v_scope,
    'stall_width_m', v_n -> 'stall_width_m',
    'stall_depth_m', v_n -> 'stall_depth_m',
    'size_note', v_n -> 'size_note',
    'power_available', v_n -> 'power_available',
    'water_available', v_n -> 'water_available',
    'restrictions', v_n -> 'restrictions',
    'note', v_n -> 'note',
    'valid_from', pg_catalog.lower(v_valid),
    'source_id', v_source,
    'verification_level', v_level,
    'verified_at', v_verified_at,
    'components', private.insert_fee_components(v_id, v_n -> 'components')
  );
end
$$;
comment on function public.admin_add_fee_plan(uuid, jsonb, text, text) is
  'App「新增攤位費」：同一交易內建立來源、方案與費用項目；同名同品項的現行方案不重複建立（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_replace_fee_plan：修改攤位費方案（App「修改這個方案」：改價／更正）
--   p_version：打開畫面時讀到的方案版本號（別人先改過，或剛剛已經改好了 → PT409）。
--   p_mode：'change'（改價或條件改變，要給 p_effective_from）或 'correct'（更正，p_effective_from 要是 null）。
--   p_plan：新方案的完整內容（與 admin_add_fee_plan 同一套規則；整份換掉，不是只送改了的欄位）。
--   回傳新方案（格式同 admin_add_fee_plan，另加 valid_until、mode、replaced_id、replaced_until）。
-- ---------------------------------------------------------------------
create or replace function public.admin_replace_fee_plan(
  p_plan_id uuid,
  p_version integer,
  p_mode text,
  p_effective_from date,
  p_plan jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ws constant text := E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  v_today date := public.taipei_today();
  v_n jsonb;
  v_label text;
  v_scope public.goods_scope;
  v_venue uuid;
  v_old public.stall_fee_plans%rowtype;
  v_range daterange;
  v_source uuid;
  v_level public.verification_level;
  v_id uuid;
  v_version int;
  v_verified_at timestamptz;
  v_valid daterange;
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
  if p_mode is null or p_mode not in ('change', 'correct') then
    raise exception '修改方式只能是改價（change）或更正（correct）' using errcode = 'PT400';
  end if;
  if p_mode = 'change' and p_effective_from is null then
    raise exception '改價要填新價錢從哪一天開始' using errcode = 'PT400';
  end if;
  if p_mode = 'correct' and p_effective_from is not null then
    raise exception '更正不用填開始日期（沿用原本方案的期間）' using errcode = 'PT400';
  end if;
  if p_plan is null or pg_catalog.jsonb_typeof(p_plan) <> 'object' then
    raise exception '攤位費資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;
  v_n := private.normalize_fee_plan(p_plan);
  v_label := v_n ->> 'plan_label';
  v_scope := (v_n ->> 'goods_scope')::public.goods_scope;

  -- 先查方案屬於哪個場地，取與 admin_add_fee_plan 同一把場地鎖，再鎖住這一列重讀（期間、版本以鎖住後的為準）
  select p.venue_id into v_venue from public.stall_fee_plans p where p.id = p_plan_id;
  if v_venue is null then
    raise exception '找不到這個攤位費方案（可能已經刪除）' using errcode = 'PT404';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_add_fee_plan:' || v_venue::text, 0));
  select p.* into v_old from public.stall_fee_plans p where p.id = p_plan_id for update;
  if not found or v_old.deleted_at is not null then
    raise exception '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）' using errcode = 'PT404';
  end if;
  -- 取鎖前讀到的場地與鎖住後的不同（方案剛好被改到別的場地）：鎖的不是要寫的那個場地，不能往下做
  if v_old.venue_id <> v_venue then
    raise exception '這個攤位費方案在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  if not exists (
    select 1 from public.venues v
    where v.id = v_venue and v.deleted_at is null and v.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個攤位費方案在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  if not pg_catalog.upper_inf(v_old.valid_during) and pg_catalog.upper(v_old.valid_during) <= v_today then
    raise exception '這個方案已經在 % 結束，不能再修改；現在的收費請修改現行的方案，或新增方案',
      pg_catalog.to_char(pg_catalog.upper(v_old.valid_during) - 1, 'YYYY-MM-DD') using errcode = 'PT409';
  end if;

  if p_mode = 'change' then
    if not pg_catalog.lower_inf(v_old.valid_during) and p_effective_from <= pg_catalog.lower(v_old.valid_during) then
      raise exception '新價錢的開始日要晚於原本方案的開始日（%）；原本就填錯了請選「更正」',
        pg_catalog.to_char(pg_catalog.lower(v_old.valid_during), 'YYYY-MM-DD') using errcode = 'PT400';
    end if;
    if p_effective_from > v_today + 365 then
      raise exception '新價錢的開始日最晚只能是一年內' using errcode = 'PT400';
    end if;
    if not pg_catalog.upper_inf(v_old.valid_during) and p_effective_from >= pg_catalog.upper(v_old.valid_during) then
      raise exception '新價錢的開始日要在這個方案結束（%）之前；那之後的收費請修改或新增那段期間的方案',
        pg_catalog.to_char(pg_catalog.upper(v_old.valid_during) - 1, 'YYYY-MM-DD') using errcode = 'PT400';
    end if;
    v_range := pg_catalog.daterange(p_effective_from, pg_catalog.upper(v_old.valid_during));
  else
    v_range := v_old.valid_during;
  end if;

  -- 同一場地其他方案（不含這一筆）同名（去空白後）同品項、期間重疊 → 擋下（也避開表的 EXCLUDE）
  if exists (
    select 1 from public.stall_fee_plans p
    where p.venue_id = v_venue
      and p.id <> p_plan_id
      and p.deleted_at is null
      and pg_catalog.btrim(p.plan_label, v_ws) = v_label
      and p.goods_scope = v_scope
      and p.valid_during && v_range
  ) then
    raise exception '這個場地已經有另一個「%」（同樣品項範圍）的方案，期間會重疊；請換一個方案名稱，或改那一個方案', v_label
      using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  if p_mode = 'change' then
    update public.stall_fee_plans
       set valid_during = pg_catalog.daterange(pg_catalog.lower(v_old.valid_during), p_effective_from)
     where id = p_plan_id;
  else
    update public.stall_fee_plans
       set deleted_at = pg_catalog.now(), deleted_reason = '更正（App「修改這個方案」）'
     where id = p_plan_id;
  end if;

  begin
    insert into public.stall_fee_plans (
      venue_id, plan_label, location_tier, goods_scope, stall_width_m, stall_depth_m, size_note,
      power_available, water_available, restrictions, note,
      valid_during, source_id, verification_level, verified_at
    )
    values (
      v_venue, v_label, v_old.location_tier, v_scope, (v_n ->> 'stall_width_m')::numeric, (v_n ->> 'stall_depth_m')::numeric,
      v_n ->> 'size_note', (v_n ->> 'power_available')::boolean, (v_n ->> 'water_available')::boolean,
      v_n ->> 'restrictions', v_n ->> 'note',
      v_range, v_source, v_level, pg_catalog.now()
    )
    returning id, version, verified_at, valid_during into v_id, v_version, v_verified_at, v_valid;
  exception when exclusion_violation then
    -- 上面已檢查過；這裡防的是不取同一把鎖的寫入（例：匯入）剛好同時建了同名方案
    raise exception '這個場地已經有另一個「%」（同樣品項範圍）的方案，期間會重疊；請換一個方案名稱，或改那一個方案', v_label
      using errcode = 'PT409';
  end;

  return pg_catalog.jsonb_build_object(
    'id', v_id,
    'venue_id', v_venue,
    'version', v_version,
    'plan_label', v_label,
    'goods_scope', v_scope,
    'stall_width_m', v_n -> 'stall_width_m',
    'stall_depth_m', v_n -> 'stall_depth_m',
    'size_note', v_n -> 'size_note',
    'power_available', v_n -> 'power_available',
    'water_available', v_n -> 'water_available',
    'restrictions', v_n -> 'restrictions',
    'note', v_n -> 'note',
    'valid_from', pg_catalog.lower(v_valid),
    'valid_until', pg_catalog.upper(v_valid),
    'source_id', v_source,
    'verification_level', v_level,
    'verified_at', v_verified_at,
    'components', private.insert_fee_components(v_id, v_n -> 'components'),
    'mode', p_mode,
    'replaced_id', p_plan_id,
    'replaced_until', case when p_mode = 'change' then p_effective_from end
  );
end
$$;
comment on function public.admin_replace_fee_plan(uuid, integer, text, date, jsonb, text, text) is
  'App「修改這個方案」：改價＝舊方案期間結束在生效日、新增新方案；更正＝舊方案軟刪除、新方案沿用期間（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：private 的輔助函式只給 admin_* RPC 內部用；RPC 不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke execute on function private.normalize_fee_plan(jsonb) from public, anon, authenticated;
revoke execute on function private.insert_fee_components(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.admin_add_fee_plan(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_add_fee_plan(uuid, jsonb, text, text) to authenticated, service_role;
revoke all on function public.admin_replace_fee_plan(uuid, integer, text, date, jsonb, text, text) from public, anon;
grant execute on function public.admin_replace_fee_plan(uuid, integer, text, date, jsonb, text, text) to authenticated, service_role;
