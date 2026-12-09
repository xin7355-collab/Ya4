-- =====================================================================
-- 攤販人生 P1 ‧ 20261210000002：只調整場地類型、不算重新確認（admin_reclassify_venue_kind；ADR-0018 補充一）
--   - 為什麼：新增「民有市場」類型（20261210000001）後，原本類型是「其他」的民有市場要改過去。場地的事實沒有變，
--     是本平台的分類分得更細。用「修改基本資料」（admin_update_venue）改的話，每次都會建一筆新的來源、確認時間
--     換成現在、可信度跟著確認方式變：沒有重新確認的資料會看起來比較新（同 20261209000002 的理由）。
--   - admin_reclassify_venue_kind(p_venue_id, p_version, p_venue_kind)：
--       可以改成任何一種場地類型：類型只是顯示用的分類（圖示、文字），不是合法性主張，也沒有任何查詢、發佈規則
--       依類型分支（合法性的修改才要有人查證，那是 admin_reclassify_legal_basis 只收一組的原因）。
--       只改 venue_kind：來源、可信度、確認時間、狀態、合法性都不動。
--       不認得的類型、缺類型 → PT400；類型和原本一樣 → PT400（沒有要改的）。草稿、已發佈、暫停營業、已歇業都可以改。
--   - 誰會用：Claude 的寫入包（supabase/data 的 venue_kinds，apply-bundles.sql）。每一項都要寫依據，依據寫進
--     data_sync 稽核紀錄。App 沒有這個按鈕：創辦人改類型用「修改基本資料」。
--   - 共通規則同其他管理 RPC：權限 public.is_admin()（admin 角色＋aal2，PT403，在檢查參數之前）；
--     參數錯誤 PT400（在鎖資料列之前就回報）；鎖住場地再比版本號（PT409，含連按兩次）；
--     不存在、已刪除、已合併（PT404）。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（改前、改後、操作者）；版本號由
--     t90_bump_version 加 1；venue_kind 不在 t10／t20／t30 trigger 的欄位清單裡，行政區、搜尋字串、公開關聯都不動。
-- =====================================================================

create or replace function public.admin_reclassify_venue_kind(
  p_venue_id uuid,
  p_version integer,
  p_venue_kind text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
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
  if p_venue_kind is null then
    raise exception '缺少場地類型' using errcode = 'PT400';
  end if;
  -- 和新增／修改場地相同的檢查（enum_range：之後再加類型也自動認得）
  if p_venue_kind <> all (pg_catalog.enum_range(null::public.venue_kind)::text[]) then
    raise exception '不認得的場地類型：%', pg_catalog.left(p_venue_kind, 40) using errcode = 'PT400';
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
  if v_old.venue_kind::text = p_venue_kind then
    raise exception '類型和原本一樣，沒有要改的地方' using errcode = 'PT400';
  end if;

  -- 只改類型（來源、可信度、確認時間、狀態、合法性都不動）
  update public.venues
     set venue_kind = p_venue_kind::public.venue_kind
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'status', v_row.status::text,
    'venue_kind', v_row.venue_kind::text,
    'previous_venue_kind', v_old.venue_kind::text,
    'legal_basis', v_row.legal_basis::text,
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_reclassify_venue_kind(uuid, integer, text) is
  '只調整場地類型；來源、可信度、確認時間、狀態、合法性都不動（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_reclassify_venue_kind(uuid, integer, text) from public, anon;
grant execute on function public.admin_reclassify_venue_kind(uuid, integer, text) to authenticated, service_role;
