-- =====================================================================
-- 攤販人生 P1 ‧ 20261225000004：寫入包改正「自己寫錯的電話」admin_correct_venue_phone（ADR-0017 補充三十四）
--
--   為什麼要有：寫入包補電話時抄錯了 12 個場地。縣府名單裡「屏東市國民年金服務據點」那一列寫了電話加分機，看起來像
--   屏東市公所的總機，那一列的地址其實是縣政府；東港鎮、三義鄉的也不是公所的門牌。攤販照著打，接電話的不是管理單位。
--   admin_fill_venue_contact（20261225000001）只補空白的，已經有的電話一個字都不改，寫錯了改不回來。
--
--   為什麼要另一支函式：App「修改基本資料」的 admin_update_venue 會把場地標成有人確認過、換掉資料來源（見 20261225000001）。
--   改正只是把抄錯的換成對的，一樣沒有人打電話確認過。
--
--   admin_correct_venue_phone(p_venue_id, p_version, p_from, p_to)：管理員（aal2）把一個場地的電話從 p_from 改成 p_to。
--     - 一定要寫原本那一支（p_from）：和現在的不一樣（創辦人改過、清掉了）就不動（PT409），以資料庫的為準。
--     - 只收單位的市話與免付費電話，手機不收（同 20261225000001）。
--     - 有人查證過的場地（可信度不是「待驗證」）不能用（PT409）。已歇業的不改：沒有攤位可以問。
--     - 管理單位、可信度、確認時間、資料來源、狀態都不動。
--     - 「是不是寫入包自己寫的、之後有沒有人改過」由 scripts/data/apply-bundles.sql 從稽核紀錄看，不是的不會呼叫這裡；
--       改正的原因（網址、依據）也由寫入包記在稽核紀錄。
--     - 稽核由既有的 t99_audit 寫入（只記改了的欄位）；電話由 t15_contact_phone 再整理一次。
--   權限：先檢查管理員（沒權限的人不會先看到參數錯誤，測試 46 A3）。
--   錯誤碼：PT400 參數錯誤、PT403 權限不足、PT404 找不到場地、
--           PT409 版本號不符／已歇業／有人查證過／現在的電話不是 p_from。
--   只新增函式，不改任何資料表、不加 enum 值。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_correct_venue_phone(p_venue_id, p_version, p_from, p_to) → jsonb
--   p_from：現在寫錯的那一支；p_to：正確的（兩個都會先整理成統一寫法再比）
--   檢查順序：權限 → 場地 id、版本號 → 兩支電話 → 鎖住場地 → 還在不在（PT404）→ 版本號 → 狀態 → 可信度 →
--             現在的電話是不是 p_from。
--   回傳：{"id","short_id","name","version","manager_org","previous_contact_phone","contact_phone"}
-- ---------------------------------------------------------------------
create or replace function public.admin_correct_venue_phone(
  p_venue_id uuid,
  p_version integer,
  p_from text,
  p_to text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text;
  v_to text;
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

  -- 兩支電話（統一寫法：04-2222-3333）；沒寫、只有空白 → null ---------------------------
  v_from := private.require_contact_phone(p_from, 'PT400');
  if v_from is null then
    raise exception '請寫原本寫錯的電話（確定改的是同一支）' using errcode = 'PT400';
  end if;
  v_to := private.require_contact_phone(p_to, 'PT400');
  if v_to is null then
    raise exception '請寫正確的電話' using errcode = 'PT400';
  end if;
  if v_to like '09%' then
    raise exception '這裡不收手機號碼（可能是個人的電話）；確定是管理單位公開的，請用「修改基本資料」填'
      using errcode = 'PT400';
  end if;
  if v_from = v_to then
    raise exception '正確的電話和原本的一樣，沒有要改的' using errcode = 'PT400';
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
    raise exception '這個場地已經是「已歇業」了，不用改電話' using errcode = 'PT409';
  end if;
  if v_old.verification_level <> 'unverified' then
    raise exception '這個場地有人查證過，不能只照資料改；請向管理單位確認後用「修改基本資料」' using errcode = 'PT409';
  end if;
  -- 沒有電話（null）也算不一樣：有人把寫錯的清掉了，不能又寫回去
  if v_old.contact_phone is distinct from v_from then
    raise exception '這個場地現在的電話不是要改的那一支；要換請用「修改基本資料」' using errcode = 'PT409';
  end if;

  update public.venues set contact_phone = v_to where id = p_venue_id returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'manager_org', v_row.manager_org,
    'previous_contact_phone', v_old.contact_phone,
    'contact_phone', v_row.contact_phone
  );
end
$$;
comment on function public.admin_correct_venue_phone(uuid, integer, text, text) is
  '寫入包改正自己寫錯的電話：現在的電話要剛好是寫錯的那一支、還沒有人查證過；手機不收；管理單位、可信度、確認時間、'
  '資料來源不動（管理員＋aal2；ADR-0017 補充三十四）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_correct_venue_phone(uuid, integer, text, text) from public, anon;
grant execute on function public.admin_correct_venue_phone(uuid, integer, text, text) to authenticated, service_role;
