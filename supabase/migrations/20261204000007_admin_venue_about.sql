-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000007：App 內「別名與簡介」（不算重新確認）
--   - 為什麼：別名（搜尋用的其他叫法）與簡介（場地頁標題下方的一段說明）只能用 CSV 匯入或請 Claude 改資料庫
--     （APP_SPEC §4.10「修改基本資料」的已知限制）。在 App 新增的場地完全沒有地方填別名：攤販搜「逢甲商圈」
--     找不到只建了「逢甲夜市」的場地；簡介寫錯也改不掉。
--   - admin_update_venue_about(p_venue_id, p_version, p_aliases text[], p_description text)：
--       整份換掉別名清單與簡介。兩個都要送：沒有別名送空陣列（null → PT400，免得少送一個參數就把別名清光），
--       簡介送 null 或空字串＝沒有簡介。
--   - 不算重新確認：來源、可信度、確認時間都不動（APP_SPEC §5.3）。別名是搜尋用的叫法、簡介是補充說明，攤販判斷
--     要不要去看的營業時段、攤位費、招商各有自己的確認日期；改這兩樣就把場地的確認時間換成現在，沒查證的場地會
--     看起來比較新（同 admin_fix_venue_typo 的理由）。
--   - 規則與 CSV 匯入（private.import_clean_venue）相同：別名去頭尾空白（含全形空白）、空的拿掉、一模一樣的只留第一個、
--     最多 20 個、每個 ≤ 100 字；簡介去頭尾空白、≤ 1000 字。
--     另外擋：別名裡有逗號、頓號、分號（, 、 ; ； ，）、換行或 tab——匯入用這幾個符號切別名，匯出再匯入會被切成兩個；
--     陣列裡有 null、多維陣列；送進來超過 200 個（還沒去重複就明顯超過，不浪費時間整理）。
--   - 其他規則同 admin_fix_venue_typo：鎖住場地、比版本號（PT409）；不存在、已刪除、已合併（PT404）；
--     內容和原本一樣（PT400；舊資料頭尾的空白、空的與重複的別名不算差別；別名換順序算有改）。
--     草稿、已發佈、暫停營業、已歇業都可以改（狀態不變）。
--   - 權限 public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md。
--   - 只新增函式，不改資料表、不改匯入；稽核由既有的 t99_audit trigger 寫入；版本號由 t90_bump_version 加 1；
--     search_norm 由 t20_search_norm 跟著別名更新（公開搜尋、場地清單的搜尋馬上找得到新別名）。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.clean_alias_list：別名清單整理（去頭尾空白、拿掉空的、一模一樣的只留第一個，順序照原本）
--   與 private.import_clean_venue 的整理方式相同；這裡另外拿來整理舊資料再比「內容有沒有改」
-- ---------------------------------------------------------------------
create or replace function private.clean_alias_list(p_aliases text[])
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(array(
    select a.t from (
      select private.trim_ws(x.elem) as t, pg_catalog.min(x.ord) as ord
      from pg_catalog.unnest(p_aliases) with ordinality as x(elem, ord)
      group by 1
    ) as a
    where a.t is not null
    order by a.ord), '{}')
$$;
comment on function private.clean_alias_list(text[]) is
  '別名清單整理：去頭尾空白（含全形空白）、拿掉空的、一模一樣的只留第一個（admin_update_venue_about 用；與匯入相同）';
revoke all on function private.clean_alias_list(text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- public.admin_update_venue_about
-- ---------------------------------------------------------------------
create or replace function public.admin_update_venue_about(
  p_venue_id uuid,
  p_version integer,
  p_aliases text[],
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aliases text[];
  v_description text;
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

  -- 別名：先看送進來的形狀，再整理
  if p_aliases is null then
    raise exception '缺少別名清單（沒有別名請送空的清單）' using errcode = 'PT400';
  end if;
  if pg_catalog.array_ndims(p_aliases) > 1 then
    raise exception '別名清單要是一層的文字清單' using errcode = 'PT400';
  end if;
  if pg_catalog.cardinality(p_aliases) > 200 then
    raise exception '別名最多 20 個' using errcode = 'PT400';
  end if;
  if pg_catalog.array_position(p_aliases, null) is not null then
    raise exception '別名不能是空值' using errcode = 'PT400';
  end if;
  v_aliases := private.clean_alias_list(p_aliases);
  if pg_catalog.cardinality(v_aliases) > 20 then
    raise exception '別名最多 20 個' using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.unnest(v_aliases) as a where a ~ E'[,、;；，\r\n\t]') then
    raise exception '別名不能有逗號、頓號、分號或換行（一個別名一行）' using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.unnest(v_aliases) as a where pg_catalog.char_length(a) > 100) then
    raise exception '每個別名不能超過 100 字' using errcode = 'PT400';
  end if;

  -- 簡介（null 或只有空白＝沒有）
  v_description := private.trim_ws(p_description);
  if pg_catalog.char_length(v_description) > 1000 then
    raise exception '簡介最多 1000 字' using errcode = 'PT400';
  end if;

  -- 鎖住這一列再比版本號（同 admin_fix_venue_typo）
  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  -- 內容一模一樣：等於沒改（舊資料頭尾的空白、空的與重複的別名不算差別）
  if v_aliases = private.clean_alias_list(v_old.aliases)
     and v_description is not distinct from private.trim_ws(v_old.description) then
    raise exception '內容和原本一樣，沒有要改的地方' using errcode = 'PT400';
  end if;

  -- 只寫這兩欄：來源、可信度、確認時間、名稱、地址、狀態、位置都不動
  update public.venues
     set aliases = v_aliases,
         description = v_description
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'version', v_row.version,
    'name', v_row.name,
    'aliases', pg_catalog.to_jsonb(v_row.aliases),
    'description', v_row.description,
    'status', v_row.status::text,
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_update_venue_about(uuid, integer, text[], text) is
  'App「別名與簡介」：整份換掉別名清單與簡介（規則同 CSV 匯入）；來源、可信度、確認時間不動（APP_SPEC §5.3）；'
  '版本號不符 PT409（管理員＋aal2）';

-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
revoke all on function public.admin_update_venue_about(uuid, integer, text[], text) from public, anon;
grant execute on function public.admin_update_venue_about(uuid, integer, text[], text) to authenticated, service_role;
