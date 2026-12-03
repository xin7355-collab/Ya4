-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000004：App 內管理模式「新增攤位費」
--   - admin_add_fee_plan(p_venue_id, p_plan, p_method, p_evidence_url)：新增一個攤位費方案與它的費用項目；
--     來源依確認方式自動建立（共用 private.create_staff_source），確認時間＝現在，有效期間從今天開始、不設結束。
--   - 權限：public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、PT409 重複。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入
--     （data_sources、stall_fee_plans、stall_fee_components 都有）。
--   - 改價（關閉舊期間＋新增一列）不在這支：同名方案已經有效時回 PT409，請用之後的改價功能。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_add_fee_plan：新增攤位費方案（App「新增攤位費」）
--   p_plan 只收：plan_label、goods_scope、stall_width_m、stall_depth_m、size_note、
--               power_available、water_available、restrictions、note、components。
--   - plan_label 必填（去前後空白後 1–60 字）；goods_scope 沒給＝不限品項（any）；位置等級固定 standard。
--   - 攤位尺寸：寬、深要一起給（0.1–99.9 公尺，存到小數 1 位）；尺寸說明最多 100 字。
--   - 有沒有電／水：true、false 或 null（null＝不知道，畫面顯示「未提供資料」）；限制最多 500 字；備註最多 500 字。
--     文字去前後空白，空字串存成 null。「空白」與 App（JS trim）相同：半形空白、tab、換行、不換行空白、
--     全形空白（iPhone 注音常打出來）等；預設的 btrim 只去半形空白，「固定攤　」會躲過重複檢查。
--   - components：1–12 項；每項只收 component、amount_min、amount_max、pct_min、pct_max、unit、refundable、note。
--       金額與百分比擇一（與表的 CHECK 相同）；金額是 0–10,000,000 的整數（新台幣元）且要有單位；
--       百分比 0–100、最多小數 2 位，不收單位（給了就 PT400，不默默丟掉）；
--       上限等於下限時存 null（DB 契約：上限 null＝固定金額）；上限小於下限不收；
--       refundable 沒給＝false（押金要不要退由 App 明確送出）；項目備註最多 100 字。
--   - 同一場地已有「方案名稱（去空白後）、品項範圍都相同」且目前或未來有效的方案 → PT409
--     （網路斷線後重送不會建出兩筆，也避開表的 EXCLUDE 期間重疊）。檢查前先取這個場地的 advisory lock。
--   - 可信度由確認方式決定：官方公告 → official_confirmed，電話、現場 → staff_verified；verified_at＝現在。
--   - 場地不存在、已刪除或已合併 → PT404（草稿也可以加：場地要先補齊資料才發佈）。
--   回傳存好的方案（含費用項目，依送出的順序），App 直接顯示伺服器實際存的值。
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
  v_item jsonb;
  v_source uuid;
  v_level public.verification_level;
  v_id uuid;
  v_version int;
  v_verified_at timestamptz;
  v_valid daterange;
  v_comp_id uuid;
  v_out jsonb := '[]'::jsonb;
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

  -- 同一場地的新增一次只跑一個（重複檢查與寫入之間不會被另一個請求插隊）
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
      p_venue_id, v_label, v_scope, v_width, v_depth, v_size_note,
      v_power, v_water, v_restrictions, v_note,
      pg_catalog.daterange(public.taipei_today(), null), v_source, v_level, pg_catalog.now()
    )
    returning id, version, verified_at, valid_during into v_id, v_version, v_verified_at, v_valid;
  exception when exclusion_violation then
    -- 上面已檢查過；這裡防的是不取同一把鎖的寫入（例：匯入）剛好同時建了同名方案
    raise exception '這個場地已經有「%」（同樣品項範圍）的現行方案，不能重複新增；如果是另一種方案，請換一個方案名稱', v_label
      using errcode = 'PT409';
  end;

  -- 一項一項寫（最多 12 項）：回傳的順序就是送出的順序
  for v_item in
    select x.value from pg_catalog.jsonb_array_elements(v_items) with ordinality as x (value, n) order by x.n
  loop
    insert into public.stall_fee_components (plan_id, component, amount_min, amount_max, pct_min, pct_max, unit, refundable, note)
    values (
      v_id,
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

  return pg_catalog.jsonb_build_object(
    'id', v_id,
    'venue_id', p_venue_id,
    'version', v_version,
    'plan_label', v_label,
    'goods_scope', v_scope,
    'stall_width_m', v_width,
    'stall_depth_m', v_depth,
    'size_note', v_size_note,
    'power_available', v_power,
    'water_available', v_water,
    'restrictions', v_restrictions,
    'note', v_note,
    'valid_from', pg_catalog.lower(v_valid),
    'source_id', v_source,
    'verification_level', v_level,
    'verified_at', v_verified_at,
    'components', v_out
  );
end
$$;
comment on function public.admin_add_fee_plan(uuid, jsonb, text, text) is
  'App「新增攤位費」：同一交易內建立來源、方案與費用項目；同名同品項的現行方案不重複建立（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_add_fee_plan(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_add_fee_plan(uuid, jsonb, text, text) to authenticated, service_role;
