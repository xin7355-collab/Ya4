-- =====================================================================
-- 攤販人生 — 20261226000007 寫入包標「暫停營業」與「恢復營業」admin_mark_venue_paused（#317，ADR-0017 補充四十二）
--
--   為什麼要：有的市場整座拆掉重建、要一兩年才蓋好，也沒有中繼市場（例：頭份市中山公有零售市場 2026 年 11 月動工拆除）。
--   標「已歇業」不對（蓋好會再開）；只在簡介寫現況，地圖、搜尋、找攤位照樣列出來，攤販會白跑一趟。
--
--   補充二十六決定寫入包只能標「已歇業」，理由是「寫入包不會回來改成恢復營業，暫停完了場地還是找不到」。
--   所以這支兩個方向都做：暫停時把「什麼時候要回來看」記進 docs/DATA_SOURCES.md「到期要重看」，蓋好了用下一包改回來。
--
--   admin_mark_venue_paused(p_venue_id, p_version, p_paused, p_source)：管理員（aal2）；p_paused＝true 標暫停營業、false 標恢復營業。
--     - 來源的規則、檢查順序、寫入的欄位都和 admin_mark_venue_closed 相同：一定要有 https 網址、新聞要寫是哪一家媒體；
--       只換狀態與資料來源，可信度還是「待驗證」、沒有確認時間；名稱、位置、分類、營業時段都不動。
--     - 有人查證過的場地（可信度不是「待驗證」）不能用：App「下架」的暫停、歇業、恢復營業都會標成有人確認過，
--       所以創辦人自己改的狀態，寫入包動不到（PT409）。
--     - 反過來，公開而且還是「待驗證」的場地，狀態只可能是寫入包標的，所以標過「已歇業」的也能改成暫停或恢復營業
--       （標錯了、原址蓋好又開了，不用請創辦人進 App 改）。
--     - 草稿不能用：恢復營業不是「發佈」，不能繞過發佈前的檢查（位置要確認、上層場地要先公開）。
--     - 稽核由既有的 t99_audit 寫入（data_sources、venues 都有）。
--   權限：先檢查管理員（沒權限的人不會先看到參數錯誤，測試 46 A3）。
--   錯誤碼：PT400 參數錯誤、PT403 權限不足、PT404 找不到場地、PT409 版本號不符／草稿／已經是這個狀態／有人查證過。
--   只新增函式，不改任何資料表、不加 enum 值。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_mark_venue_paused(p_venue_id, p_version, p_paused, p_source) → jsonb
--   p_source：{"kind","title","publisher","url"}；kind 只收 gov_open_data／official_site／organizer_notice／news，
--     一定要有網址；政府開放資料要填發布機關、新聞要填媒體名稱。
--   檢查順序：權限 → 場地 id、版本號、暫停還是恢復 → 來源 → 鎖住場地 → 還在不在（PT404）→ 版本號 → 狀態 → 可信度。
--   回傳：{"id","short_id","name","version","previous_status","status","source_id"}（同 admin_mark_venue_closed）
-- ---------------------------------------------------------------------
create or replace function public.admin_mark_venue_paused(
  p_venue_id uuid,
  p_version integer,
  p_paused boolean,
  p_source jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bad text[];
  v_kind public.source_kind;
  v_title text;
  v_publisher text;
  v_url text;
  v_target public.venue_status;
  v_old public.venues%rowtype;
  v_source uuid;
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
  if p_paused is null then
    raise exception '要寫是暫停營業（true）還是恢復營業（false）' using errcode = 'PT400';
  end if;
  v_target := case when p_paused then 'temporarily_closed'::public.venue_status else 'published'::public.venue_status end;

  -- 來源（規則同 admin_mark_venue_closed） ----------------------------------
  if p_source is null or pg_catalog.jsonb_typeof(p_source) <> 'object' then
    raise exception '缺少資料來源（標暫停或恢復營業一定要寫依據）' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_source) as k
  where k not in ('kind', 'title', 'publisher', 'url');
  if v_bad is not null then
    raise exception '資料來源不收這些欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.jsonb_each(p_source) as s
             where pg_catalog.jsonb_typeof(s.value) not in ('string', 'null')) then
    raise exception '資料來源的欄位都要是文字' using errcode = 'PT400';
  end if;
  v_kind := case p_source ->> 'kind'
              when 'gov_open_data' then 'gov_open_data'::public.source_kind
              when 'official_site' then 'official_site'::public.source_kind
              when 'organizer_notice' then 'organizer_notice'::public.source_kind
              when 'news' then 'news'::public.source_kind
            end;
  if v_kind is null then
    raise exception '暫停或恢復營業的來源只能是政府開放資料、官方網站、管理／主辦單位公告，或新聞報導' using errcode = 'PT400';
  end if;
  v_title := private.trim_ws(p_source ->> 'title');
  if v_title is null then
    raise exception '請填來源的標題（例：公告或報導的標題）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_title) > 200 or v_title ~ '[[:cntrl:]]' then
    raise exception '來源的標題不能超過 200 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  v_publisher := private.trim_ws(p_source ->> 'publisher');
  if v_publisher is not null and (pg_catalog.char_length(v_publisher) > 100 or v_publisher ~ '[[:cntrl:]]') then
    raise exception '發布單位不能超過 100 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  if v_kind = 'gov_open_data' and v_publisher is null then
    raise exception '政府開放資料要填發布機關（會寫在場地頁的出處）' using errcode = 'PT400';
  end if;
  if v_kind = 'news' and v_publisher is null then
    raise exception '新聞報導要填是哪一家媒體（會寫在場地頁的出處）' using errcode = 'PT400';
  end if;
  v_url := private.trim_ws(p_source ->> 'url');
  if v_url is null then
    raise exception '標暫停或恢復營業一定要附來源的網址' using errcode = 'PT400';
  end if;
  if not private.is_safe_https_url(v_url) then
    raise exception '網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;

  -- 鎖住這一列再比版本號：檢查與寫入之間別的請求改不了；等鎖之後讀到的是對方存好的最新內容 ----
  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了；請重新整理，看過最新內容再修改' using errcode = 'PT409';
  end if;
  if v_old.status = 'draft' then
    raise exception '草稿還沒公開，不能標暫停或恢復營業；要公開請用「發佈這個場地」' using errcode = 'PT409';
  end if;
  if v_old.status = v_target then
    raise exception '這個場地已經是「%」了', case when p_paused then '暫停營業' else '營業中' end using errcode = 'PT409';
  end if;
  if v_old.verification_level <> 'unverified' then
    raise exception '這個場地有人查證過，不能只照資料改營業狀態；請向管理單位確認後用「下架」修改' using errcode = 'PT409';
  end if;

  -- 寫入 ----------------------------------------------------------------
  insert into public.data_sources (kind, title, publisher, url, license, attribution_text, may_redistribute, retrieved_at)
  values (
    v_kind, v_title, v_publisher, v_url,
    case when v_kind = 'gov_open_data' then 'ogdl_tw_v1'::public.source_license else 'fact_only'::public.source_license end,
    case when v_kind = 'gov_open_data'
         then pg_catalog.format('%s「%s」，依政府資料開放授權條款第1版提供', v_publisher, v_title) end,
    v_kind = 'gov_open_data',
    pg_catalog.now())
  returning id into v_source;

  update public.venues
     set status = v_target,
         source_id = v_source
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'previous_status', v_old.status::text,
    'status', v_row.status::text,
    'source_id', v_row.source_id
  );
end
$$;
comment on function public.admin_mark_venue_paused(uuid, integer, boolean, jsonb) is
  '寫入包標「暫停營業」（true）或「恢復營業」（false）：公開、暫停或已歇業、還沒有人查證過的場地；來源（含新聞）一定要附網址，'
  '換成場地的資料來源；可信度與確認時間不動（管理員＋aal2；ADR-0017 補充四十二）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_mark_venue_paused(uuid, integer, boolean, jsonb) from public, anon;
grant execute on function public.admin_mark_venue_paused(uuid, integer, boolean, jsonb) to authenticated, service_role;
