-- =====================================================================
-- 攤販人生 P1 ‧ 20261224000001：寫入包標「已歇業」admin_mark_venue_closed（ADR-0017 補充二十六）
--
--   為什麼要標：有的場地已經結束營業，App 還照經濟部 2018 年的夜市清單公開著（例：屏東市瑞光夜市）。攤販照著去
--   就白跑一趟。寫入包原本只能新增、改位置與分類，沒有辦法讓場地從地圖、搜尋、找攤位消失。
--
--   為什麼要另一支函式：App「下架」的 admin_set_venue_operating_status 是給人用的——確認方式只有電話、現場、
--   官方公告，會把可信度標成「官方確認」或「本站查證」、確認時間寫成現在。Claude 寫入的資料沒有人打電話或到現場
--   確認過，借用那支會讓沒人確認過的歇業看起來確認過（同 20261211000003 招商的理由）。刪除場地（admin_delete_venue）
--   是給「建錯了」用的：收藏、舊連結會打不開，也看不到為什麼不見。
--
--   admin_mark_venue_closed(p_venue_id, p_version, p_source)：管理員（aal2）把一個公開（或暫停營業）的場地標成已歇業。
--     - 只能標「已歇業」。「暫停營業」不開放：寫入包不會回來改成恢復營業，暫停完了場地還是找不到；
--       恢復營業是「查證過的判斷」，用 App「下架」畫面的「恢復營業」（標錯了也用它改回來）。
--     - 一定要有來源與 https 網址。除了政府開放資料、官方網站、管理或主辦單位公告，多收「新聞報導」：新聞在本平台只拿來
--       判斷「近年還在辦」（ADR-0017 補充二），「已經結束營業」是同一種判斷；私人經營的夜市收掉，通常不會有官方公告。
--       新聞一律只用事實（fact_only）、不能再散布，而且要寫是哪一家媒體。
--     - 有人查證過的場地（可信度不是「待驗證」）不能用：有人打電話或到現場確認過還在營業，以查證的為準（PT409）。
--     - 場地的資料來源換成這一筆（場地頁「資料來源」看得到憑什麼說它歇業）：原本的來源就是那份寫它還在營業的舊清單，
--       留著等於自己打自己；原本是哪一筆記在稽核紀錄，營業時段、攤位費自己的來源都不動。
--     - 可信度還是「待驗證」、確認時間不動（沒有就是沒有）；名稱、位置、分類、營業時段都不動。
--     - 稽核由既有的 t99_audit 寫入（data_sources、venues 都有）。
--   權限：先檢查管理員（沒權限的人不會先看到參數錯誤，測試 46 A3）。
--   錯誤碼：PT400 參數錯誤、PT403 權限不足、PT404 找不到場地、PT409 版本號不符／草稿／已經歇業／有人查證過。
--   只新增函式，不改任何資料表、不加 enum 值。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_mark_venue_closed(p_venue_id, p_version, p_source) → jsonb
--   p_source：{"kind","title","publisher","url"}；kind 只收 gov_open_data／official_site／organizer_notice／news，
--     一定要有網址；政府開放資料要填發布機關、新聞要填媒體名稱。
--   檢查順序：權限 → 場地 id、版本號 → 來源 → 鎖住場地 → 還在不在（PT404）→ 版本號 → 狀態 → 可信度。
--   回傳：{"id","short_id","name","version","previous_status","status","source_id"}
-- ---------------------------------------------------------------------
create or replace function public.admin_mark_venue_closed(
  p_venue_id uuid,
  p_version integer,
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

  -- 來源（規則同 admin_put_recruitments，多收新聞） -------------------------
  if p_source is null or pg_catalog.jsonb_typeof(p_source) <> 'object' then
    raise exception '缺少資料來源（標已歇業一定要寫依據）' using errcode = 'PT400';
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
    raise exception '歇業的來源只能是政府開放資料、官方網站、管理／主辦單位公告，或新聞報導' using errcode = 'PT400';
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
    raise exception '標已歇業一定要附來源的網址' using errcode = 'PT400';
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
    raise exception '草稿還沒公開，不用標已歇業；不收錄的話請用「刪除（建錯了）」' using errcode = 'PT409';
  end if;
  if v_old.status = 'permanently_closed' then
    raise exception '這個場地已經是「已歇業」了' using errcode = 'PT409';
  end if;
  if v_old.verification_level <> 'unverified' then
    raise exception '這個場地有人查證過，不能只照資料標已歇業；請向管理單位確認後用「下架」修改' using errcode = 'PT409';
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
     set status = 'permanently_closed',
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
comment on function public.admin_mark_venue_closed(uuid, integer, jsonb) is
  '寫入包標「已歇業」：公開或暫停營業、還沒有人查證過的場地；來源（含新聞）一定要附網址，換成場地的資料來源；'
  '可信度與確認時間不動（管理員＋aal2；ADR-0017 補充二十六）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_mark_venue_closed(uuid, integer, jsonb) from public, anon;
grant execute on function public.admin_mark_venue_closed(uuid, integer, jsonb) to authenticated, service_role;
