-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000011：App 內「修改基本資料」的「只改錯字（不算重新確認）」
--   - 為什麼：APP_SPEC §5.3「只有『仍正確』或附來源的實質變更會更新 verified_at；改錯字不會」。
--     admin_update_venue（20261203000010）每次都要選確認方式、確認時間換成現在，只改錯字也一樣：
--     沒有重新確認的資料會看起來比較新（場地本體 365 天才算老化，等於多掛一年「新鮮」），
--     選「電話」還會把「官方確認」降成「近期確認」。
--   - admin_fix_venue_typo(p_venue_id, p_version, p_venue)：只改名稱、地址、管理或主辦單位的錯字；
--       來源、可信度、確認時間都不動。
--       p_venue 剛好三個鍵 {name, address, manager_org}（名稱是文字；另外兩個是文字或 null），
--       多了或少了都 PT400：類型、合法性、網址、狀態、可信度、來源送不進來——那些改了是實質變更，
--       要用 admin_update_venue 選確認方式。
--   - 只能「改字」，不能新增或清空：地址、管理單位原本沒有的不能填上、原本有的不能清空（PT400）。
--       多一項或少一項資料是資料有變（要有來源），不是錯字。名稱本來就必填。
--   - 其他規則同 admin_update_venue：名稱 1–100 字、地址 ≤ 200、管理單位 ≤ 100（去頭尾空白，含全形空白）；
--       鎖住場地、比版本號（PT409）；不存在、已刪除、已合併（PT404）；內容和原本一樣（PT400，舊資料的頭尾
--       空白不算差別）；同一區同名（正規化後台／臺相同，PT409）。草稿、已發佈、暫停營業、已結束營業都可以改錯字
--       （狀態不變）。
--   - 錯字由管理員判斷：伺服器分不出「第五市埸→第五市場」（錯字）和「第五市場→第六市場」（換了一個市場），
--       不用編輯距離之類的規則假裝分得出來（距離 1 的也可能是換了一個地方）；稽核紀錄留下改前、改後與操作者，
--       App 在選項上寫清楚什麼時候不能用。
--   - 回傳與 admin_update_venue 相同的欄位（App 用同一個解析）；source_id、verified_at 是原本的值，
--       匯入的舊資料可能是 null。
--   - 權限 public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md。
--   - 只新增函式，不改任何資料表、不改 admin_update_venue；稽核由既有的 t99_audit trigger 寫入；
--     版本號由 t90_bump_version 加 1；search_norm 由 t20_search_norm 跟著名稱、地址更新。
-- =====================================================================

create or replace function public.admin_fix_venue_typo(
  p_venue_id uuid,
  p_version integer,
  p_venue jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_keys constant text[] := array['name', 'address', 'manager_org'];
  v_bad text[];
  v_key text;
  v_name text;
  v_address text;
  v_org text;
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
  if p_venue is null or pg_catalog.jsonb_typeof(p_venue) <> 'object' then
    raise exception '場地資料必須是 JSON 物件' using errcode = 'PT400';
  end if;

  -- 欄位：剛好三個。類型、合法性、網址改了是實質變更（要選確認方式）；狀態、可信度、來源送不進來
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_venue) as k
  where k <> all (v_keys);
  if v_bad is not null then
    raise exception '只改錯字只能改名稱、地址、管理單位（不允許的欄位：%）；類型、合法性、網址改了請選確認方式',
      pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.unnest(v_keys) as k
  where not (p_venue ? k);
  if v_bad is not null then
    raise exception '缺少欄位：%（三個欄位都要送，沒有的送 null）', pg_catalog.array_to_string(v_bad, ', ')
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

  -- 地址、管理單位（文字或 null）
  foreach v_key in array array['address', 'manager_org'] loop
    if pg_catalog.jsonb_typeof(p_venue -> v_key) not in ('string', 'null') then
      raise exception '%必須是文字', case v_key when 'address' then '地址' else '管理單位' end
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

  -- 鎖住這一列再比版本號（同 admin_update_venue）
  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  -- 只能改字：多一項或少一項資料是資料有變（要有來源），不是錯字；舊資料只有空白的算沒有
  if (v_address is null) <> (private.trim_ws(v_old.address) is null) then
    raise exception '只改錯字不能新增或清空地址；要補上或拿掉地址，請選確認方式（電話、現場或官方公告）'
      using errcode = 'PT400';
  end if;
  if (v_org is null) <> (private.trim_ws(v_old.manager_org) is null) then
    raise exception '只改錯字不能新增或清空管理單位；要補上或拿掉管理單位，請選確認方式（電話、現場或官方公告）'
      using errcode = 'PT400';
  end if;
  -- 內容一模一樣：等於沒改（舊資料頭尾空白不算差別）
  if v_name = private.trim_ws(v_old.name)
     and v_address is not distinct from private.trim_ws(v_old.address)
     and v_org is not distinct from private.trim_ws(v_old.manager_org) then
    raise exception '內容和原本一樣，沒有要改的地方' using errcode = 'PT400';
  end if;

  -- 只寫這三欄：來源、可信度、確認時間、類型、合法性、網址、狀態都不動
  begin
    update public.venues
       set name = v_name,
           address = v_address,
           manager_org = v_org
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
    'status', v_row.status::text,
    'district_code', v_row.district_code,
    'district_name', (select d.name from public.districts d where d.code = v_row.district_code),
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_fix_venue_typo(uuid, integer, jsonb) is
  'App「修改基本資料」的「只改錯字」：只改名稱、地址、管理單位的錯字，不能新增或清空；'
  '來源、可信度、確認時間不動（APP_SPEC §5.3）；同區同名擋下（管理員＋aal2）';

-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
revoke all on function public.admin_fix_venue_typo(uuid, integer, jsonb) from public, anon;
grant execute on function public.admin_fix_venue_typo(uuid, integer, jsonb) to authenticated, service_role;
