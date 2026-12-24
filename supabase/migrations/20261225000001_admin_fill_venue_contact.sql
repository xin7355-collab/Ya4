-- =====================================================================
-- 攤販人生 P1 ‧ 20261225000001：寫入包補「管理單位＋單位電話」admin_fill_venue_contact（ADR-0017 補充二十九）
--
--   為什麼要補：攤販看完場地頁，下一步是打電話問有沒有攤位。1,022 個場地只有 215 個有電話，寫了管理單位的只有 7 個；
--   來源的名冊（經濟部公有零售市場資料…）本來就沒有這兩欄。市場處的市場頁、各公所的總機名單都是公開資料，
--   可是寫入包只能新增場地，沒有辦法把這兩欄補進已經在的場地。
--
--   為什麼要另一支函式：App「修改基本資料」的 admin_update_venue 是給人用的——要選確認方式，會把可信度標成
--   「官方確認」或「本站查證」、確認時間寫成現在、換掉資料來源。Claude 只是照網頁抄，沒有打電話確認過，借用那支會讓整個
--   場地看起來有人查證過（同 20261211000003 招商、20261224000001 歇業的理由）。「只改錯字」的 admin_fix_venue_typo
--   不能改電話，管理單位也只能改原本就有字的。
--
--   admin_fill_venue_contact(p_venue_id, p_version, p_contact)：管理員（aal2）補一個場地空白的管理單位與電話。
--     - 只補空白的：已經有的管理單位、電話一個字都不動；要補的和現有的不一樣（換了單位、換了號碼）整筆不寫（PT409），
--       由人判斷哪個對。臺／台、全形半形、空白標點當成一樣。
--     - 一定要寫管理單位：電話多半是公所或市場處的，不寫清楚，攤販不知道接電話的是誰。
--     - 只收單位的市話與免付費電話，手機（09 開頭）不收：網頁上的手機常是承辦人或攤商自己的（CLAUDE.md §8 不存自然人
--       攤商的電話）。管理單位公開的手機要由人看過，用 App「修改基本資料」填。
--     - 有人查證過的場地（可信度不是「待驗證」）不能用：以查證的為準（PT409）。已歇業的不補：沒有攤位可以問。
--       草稿可以補：發佈之後就看得到。
--     - 可信度、確認時間、資料來源、狀態都不動：補的是另一份資料的內容，不是重新確認這個場地。
--       出處（網址、依據）由寫入包記在稽核紀錄；政府開放資料的授權標示統一列在 App「關於」頁。
--     - 稽核由既有的 t99_audit 寫入（只記改了的欄位）；電話由 t15_contact_phone 再整理一次。
--   權限：先檢查管理員（沒權限的人不會先看到參數錯誤，測試 46 A3）。
--   錯誤碼：PT400 參數錯誤／沒有要補的、PT403 權限不足、PT404 找不到場地、
--           PT409 版本號不符／已歇業／有人查證過／已經有不同的管理單位或電話。
--   只新增函式，不改任何資料表、不加 enum 值。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_fill_venue_contact(p_venue_id, p_version, p_contact) → jsonb
--   p_contact：{"manager_org": 文字（1–100 字）, "contact_phone": 文字或 null（可以不寫）}
--   檢查順序：權限 → 場地 id、版本號 → 內容 → 鎖住場地 → 還在不在（PT404）→ 版本號 → 狀態 → 可信度 →
--             和現有的一不一樣 → 有沒有要補的。
--   回傳：{"id","short_id","name","version","manager_org","contact_phone","filled":["manager_org","contact_phone"]}
-- ---------------------------------------------------------------------
create or replace function public.admin_fill_venue_contact(
  p_venue_id uuid,
  p_version integer,
  p_contact jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bad text[];
  v_org text;
  v_phone text;
  v_old public.venues%rowtype;
  v_old_org text;
  v_old_phone text;
  v_filled text[] := '{}';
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

  -- 內容 -----------------------------------------------------------------
  if p_contact is null or pg_catalog.jsonb_typeof(p_contact) <> 'object' then
    raise exception '缺少管理單位與電話' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_contact) as k
  where k not in ('manager_org', 'contact_phone');
  if v_bad is not null then
    raise exception '不收這些欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.jsonb_each(p_contact) as c
             where pg_catalog.jsonb_typeof(c.value) not in ('string', 'null')) then
    raise exception '管理單位與電話都要是文字' using errcode = 'PT400';
  end if;
  v_org := private.trim_ws(p_contact ->> 'manager_org');
  if v_org is null then
    raise exception '請填管理單位（攤販要知道電話是打給誰）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_org) > 100 or v_org ~ '[[:cntrl:]]' then
    raise exception '管理單位不能超過 100 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  -- 統一寫法（04-2222-3333）；沒寫、只有空白 → null（只補管理單位）
  v_phone := private.require_contact_phone(p_contact ->> 'contact_phone', 'PT400');
  if v_phone like '09%' then
    raise exception '這裡不收手機號碼（可能是個人的電話）；確定是管理單位公開的，請用「修改基本資料」填'
      using errcode = 'PT400';
  end if;

  -- 鎖住這一列再比版本號：檢查與寫入之間別的請求改不了；等鎖之後讀到的是對方存好的最新內容 ----
  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了；請重新整理，看過最新內容再修改' using errcode = 'PT409';
  end if;
  if v_old.status = 'permanently_closed' then
    raise exception '這個場地已經是「已歇業」了，不用補電話' using errcode = 'PT409';
  end if;
  if v_old.verification_level <> 'unverified' then
    raise exception '這個場地有人查證過，不能只照資料補；請向管理單位確認後用「修改基本資料」' using errcode = 'PT409';
  end if;

  -- 只有空白的當成沒有；和現有的不一樣就不動（哪一個對要由人判斷） ----------------------
  v_old_org := private.trim_ws(v_old.manager_org);
  v_old_phone := private.trim_ws(v_old.contact_phone);
  if v_old_org is not null and public.normalize_zh(v_old_org) <> public.normalize_zh(v_org) then
    raise exception '這個場地已經有不同的管理單位；要換請用「修改基本資料」' using errcode = 'PT409';
  end if;
  if v_old_phone is not null and v_phone is not null and v_old_phone <> v_phone then
    raise exception '這個場地已經有不同的電話；要換請用「修改基本資料」' using errcode = 'PT409';
  end if;
  if v_old_org is null then
    v_filled := pg_catalog.array_append(v_filled, 'manager_org');
  end if;
  if v_old_phone is null and v_phone is not null then
    v_filled := pg_catalog.array_append(v_filled, 'contact_phone');
  end if;
  if pg_catalog.cardinality(v_filled) = 0 then
    raise exception '管理單位和電話都已經有了，沒有要補的' using errcode = 'PT400';
  end if;

  update public.venues
     set manager_org = case when 'manager_org' = any (v_filled) then v_org else manager_org end,
         contact_phone = case when 'contact_phone' = any (v_filled) then v_phone else contact_phone end
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'manager_org', v_row.manager_org,
    'contact_phone', v_row.contact_phone,
    'filled', pg_catalog.to_jsonb(v_filled)
  );
end
$$;
comment on function public.admin_fill_venue_contact(uuid, integer, jsonb) is
  '寫入包補管理單位與單位電話：只補空白的、還沒有人查證過的場地；手機不收；可信度、確認時間、資料來源不動'
  '（管理員＋aal2；ADR-0017 補充二十九）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_fill_venue_contact(uuid, integer, jsonb) from public, anon;
grant execute on function public.admin_fill_venue_contact(uuid, integer, jsonb) to authenticated, service_role;
