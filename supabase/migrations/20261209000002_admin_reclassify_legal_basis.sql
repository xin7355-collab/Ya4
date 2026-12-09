-- =====================================================================
-- 攤販人生 P1 ‧ 20261209000002：只調整合法性分類、不算重新確認（admin_reclassify_legal_basis；ADR-0018）
--   - 為什麼：新增「民有市場」（20261209000001）後，原本歸在「私人場地」的民有市場要改過去。場地的事實沒有變
--     （還是同一份官方資料說的那個市場），是本平台把分類分得更細。用「修改基本資料」（admin_update_venue）改的話，
--     每次都會建一筆新的來源、確認時間換成現在、可信度跟著確認方式變：沒有重新確認的資料會看起來比較新
--     （同 20261203000011「只改錯字」的理由）。
--   - admin_reclassify_legal_basis(p_venue_id, p_version, p_legal_basis)：
--       只能在「私人場地」（private_land）和「民有市場」（private_market）之間互換：兩個都是民間經營，差別只在
--       有沒有列管為零售市場。其他的合法性修改（例：私人場地→公有市場、任何→未查證）是實質變更，要用
--       「修改基本資料」選確認方式：要改成其他值 → PT400；場地現在不是這兩個之一 → PT409。
--       只改 legal_basis：來源、可信度、確認時間、狀態都不動（兩個都不是「未查證」，發佈規則不受影響）。
--       分類和原本一樣 → PT400（沒有要改的）。草稿、已發佈、暫停營業、已歇業都可以改。
--   - 誰會用：Claude 的寫入包（supabase/data 的 legal_bases，apply-bundles.sql）。每一項都要寫依據（例：臺中市民有
--     市場概況表列為民有市場），依據寫進 data_sync 稽核紀錄。App 沒有這個按鈕：創辦人改合法性用「修改基本資料」。
--   - 共通規則同其他管理 RPC：權限 public.is_admin()（admin 角色＋aal2，PT403，在檢查參數之前）；
--     參數錯誤 PT400（在鎖資料列之前就回報）；鎖住場地再比版本號（PT409，含連按兩次）；
--     不存在、已刪除、已合併（PT404）。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（改前、改後、操作者）；版本號由
--     t90_bump_version 加 1；legal_basis 不在 t10／t20／t30 trigger 的欄位清單裡，行政區、搜尋字串、公開關聯都不動。
-- =====================================================================

create or replace function public.admin_reclassify_legal_basis(
  p_venue_id uuid,
  p_version integer,
  p_legal_basis text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- 可以直接互換的一組（都是民間經營）；順序不重要
  v_pair constant text[] := array['private_land', 'private_market'];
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
  if p_legal_basis is null or p_legal_basis <> all (v_pair) then
    raise exception '這裡只能在「私人場地」和「民有市場」之間調整分類；其他合法性的修改請用「修改基本資料」（要選確認方式）'
      using errcode = 'PT400';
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
  if v_old.legal_basis::text = p_legal_basis then
    raise exception '分類和原本一樣，沒有要改的地方' using errcode = 'PT400';
  end if;
  if v_old.legal_basis::text <> all (v_pair) then
    raise exception '這個場地的合法性不是「私人場地」或「民有市場」，不能直接調整分類；請用「修改基本資料」並選確認方式'
      using errcode = 'PT409';
  end if;

  -- 只改分類（來源、可信度、確認時間、狀態都不動）
  update public.venues
     set legal_basis = p_legal_basis::public.legal_basis
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'status', v_row.status::text,
    'legal_basis', v_row.legal_basis::text,
    'previous_legal_basis', v_old.legal_basis::text,
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_reclassify_legal_basis(uuid, integer, text) is
  '只在「私人場地」與「民有市場」之間調整合法性分類；來源、可信度、確認時間、狀態都不動（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_reclassify_legal_basis(uuid, integer, text) from public, anon;
grant execute on function public.admin_reclassify_legal_basis(uuid, integer, text) to authenticated, service_role;
