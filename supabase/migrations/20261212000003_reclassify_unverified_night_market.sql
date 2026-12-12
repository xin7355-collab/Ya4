-- =====================================================================
-- 攤販人生 P1 ‧ 20261212000003：分類調整多一種改法「待驗證的合法夜市 → 合法性未查證」
--   （admin_reclassify_legal_basis 新版本；ADR-0021 補充一）
--   - 為什麼：經濟部「各縣市夜市基本資料」（2018 年，data.gov.tw 95760）的說明只寫「夜市基本資料」，沒寫合不合法，
--     轉檔一律標成「合法夜市」，是本平台猜的分類（ROADMAP #237；ADR-0021 決策 1「不為了公開去猜一個類別」）。
--     例：新北市樹林區興仁夜市，新北市政府市場處把它列為「列管夜市」（沒有取得設置許可）；另外 19 個找不到縣府或
--     公所寫明設置依據的網頁（DATA_SOURCES.md「新北市政府市場處的夜市」）。這些場地都還是「待驗證」：沒有人查證過，
--     改回「合法性未查證」也不是新的查證。用「修改基本資料」（admin_update_venue）改的話，會建新的來源、確認時間
--     換成現在、可信度變成「官方確認」或「本站查證」：沒有人查證過的資料會看起來查證過，而且場地頁會同時出現
--     「官方確認」與「合法性未查證」（同 20261211000001 的理由）。
--   - 改了什麼（同一個函式、同樣的參數，create or replace；其他規則、錯誤碼的先後順序都和 20261211000001 相同）：
--       要改成的分類（v_targets）多一個 unknown；可以直接改的組合（v_moves）多一組
--         licensed_night_market > unknown（只限可信度是「待驗證」的場地，見 v_unverified_only）
--       * 已經有人查證過（官方確認、本站查證、使用者回報）的合法夜市：那是查證過的判斷，要用「修改基本資料」
--         選確認方式（PT409；20261212000002 起「修改基本資料」可以把已公開的場地改成未查證）。寫入包遇到這種場地
--         不動、只回報數量（apply-bundles.sql vl_apply_reclassify）。
--       * 其他分類 → 合法性未查證沒有開放：目前沒有這種資料錯誤，要改時再評估（PT409）。
--       * 「合法性未查證」改成任何分類都不開放（改掉等於查證，要有人確認依據；ADR-0018 補充二、ADR-0021 決策 2）：
--         改成合法夜市、公有市場是 PT400（要改成的分類不在這一組）；改成私人場地、民有市場是 PT409。
--       只改 legal_basis：來源、可信度、確認時間、狀態都不動。20261212000002 起未查證的場地可以公開，所以已發佈的
--       場地改完還是已發佈：場地頁顯示灰色的「合法性未查證」徽章與提醒，「找攤位」預設不列（find_venues 的
--       p_include_unknown_legal），地圖、縣市頁、鄉鎮頁、搜尋照常列出。
--   - 錯誤訊息：PT400、PT409 的說明多寫這一種改法；「有人查證過」的訊息照現在的分類寫（公有市場、合法夜市）。
--   - 為什麼不另外建一支函式：規則一樣（找場地、版本號、只改分類），多一支要多一份權限、稽核、測試；寫入包也只要
--     多認得一組 from > to（apply-bundles.sql 的 vl_check_reclass 用同一張表，Jest 比對兩邊一致）。
--   - 只改函式，不改任何資料表、不加 enum 值；權限再設一次（create or replace 本來就保留權限，寫明比較不會漏）。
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
  -- 要改成的分類只能是這幾個（改成公有市場、合法夜市這些「查得到設置依據」的類別都是查證過的判斷）
  v_targets constant text[] := array['private_land', 'private_market', 'unknown'];
  -- 可以直接改的組合（現在的分類>要改成的分類）
  v_moves constant text[] := array['private_land>private_market', 'private_market>private_land', 'public_market>private_market', 'licensed_night_market>unknown'];
  -- 只限可信度是「待驗證」的場地才能直接改的組合
  v_unverified_only constant text[] := array['public_market>private_market', 'licensed_night_market>unknown'];
  -- 錯誤訊息用的分類名稱（App 的標籤，src/constants/legalBasis.ts）
  v_labels constant jsonb := '{"public_market":"公有市場","licensed_night_market":"合法夜市","private_market":"民有市場","unknown":"合法性未查證"}';
  v_old public.venues%rowtype;
  v_row public.venues%rowtype;
  v_move text;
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
  if p_legal_basis is null or p_legal_basis <> all (v_targets) then
    raise exception '這裡只能改成「私人場地」「民有市場」或「合法性未查證」；其他合法性的修改請用「修改基本資料」（要選確認方式）'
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
  v_move := v_old.legal_basis::text || '>' || p_legal_basis;
  if v_move <> all (v_moves) then
    raise exception '這個場地的合法性不能直接這樣調整（只能私人場地↔民有市場、待驗證的公有市場→民有市場、待驗證的合法夜市→合法性未查證）；請用「修改基本資料」並選確認方式'
      using errcode = 'PT409';
  end if;
  if v_move = any (v_unverified_only) and v_old.verification_level <> 'unverified' then
    raise exception '這個場地已經有人查證過（可信度不是「待驗證」），%不能直接改成%；請用「修改基本資料」並選確認方式',
      v_labels ->> v_old.legal_basis::text, v_labels ->> p_legal_basis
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
  '只調整合法性分類：私人場地↔民有市場、待驗證的公有市場→民有市場、待驗證的合法夜市→合法性未查證；來源、可信度、確認時間、狀態都不動（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_reclassify_legal_basis(uuid, integer, text) from public, anon;
grant execute on function public.admin_reclassify_legal_basis(uuid, integer, text) to authenticated, service_role;
