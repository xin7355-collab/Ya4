-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000012：App 內管理模式「下架」（APP_SPEC §4.10 第 5 項）
--   暫停營業／已歇業／恢復營業（admin_set_venue_operating_status）與刪除建錯的場地（admin_delete_venue）。
--
--   - admin_set_venue_operating_status(p_venue_id, p_version, p_status, p_method, p_evidence_url)：
--       在「營業中（published）」「暫停營業（temporarily_closed）」「已歇業（permanently_closed）」之間切換。
--       為什麼要選確認方式：暫停、歇業、恢復營業是現場的事實（攤販看到「暫停營業」就不會去），和名稱、地址一樣要有
--       來源（.claude/rules/database.md 第 8 條）；所以與「修改基本資料」相同：來源依確認方式自動建立、可信度依確認
--       方式（官方公告＝官方確認，電話、現場＝近期確認）、確認時間＝現在。場地頁的「資料來源」「確認日期」就是
--       這次確認的，攤販看得出「幾天前確認暫停營業」。發佈／改回草稿（admin_set_venue_status）不是確認資料，
--       所以不建來源；這兩支分開，各自的規則才清楚。
--       - 草稿不能用（PT409）：草稿改成暫停營業會變成公開（t30_visibility_refs 把「非草稿」都當公開），
--         等於繞過「合法性查證後才能發佈」；草稿要公開請發佈，建錯了請刪除。
--       - 恢復營業（→ published）要合法性已查證（PT409）：恢復後會出現在地圖與搜尋，規則同發佈。
--         上層場地不用再檢查：暫停／歇業的場地本來就算公開，上層一定是公開的（t30 保證）。
--       - 已經是那個狀態（PT409）；三種狀態之間都可以互換（例：暫停後確定歇業、以為歇業其實只是暫停）。
--       - 營業時段、攤位費、招商都不動：歇業的場地「保留作歷史參考」（APP_SPEC §4.4），場地頁自己標示；
--         地圖、搜尋、找攤位、縣市與區的數量本來就只算 published，暫停與歇業自動不出現。
--   - admin_delete_venue(p_venue_id, p_version, p_reason)：建錯的場地（重複建立、資料建錯、不符合收錄條件）
--       軟刪除：deleted_at＝現在、deleted_reason＝原因（必填、去頭尾空白、≤ 200 字；內部欄位，anon／登入者讀不到，
--       42_column_privacy）。草稿、已發佈、暫停、歇業都可以刪。
--       - 不建來源、不改確認時間：刪除是更正我們自己的資料，不是現場的事實。
--       - 還有公開場地以它為上層或合併到它（PT409，說出是哪一個）：刪了公開資料會指向不存在的場地
--         （t30_visibility_refs 本來就會擋，這裡先用說得出下一步的訊息擋）。草稿子場地不擋（之後要發佈時
--         admin_set_venue_status 會說上層不在了）。
--       - 營業時段、攤位費、招商不跟著刪：場地被刪後，公開讀取（RLS 檢查上層場地）、管理清單、待更新清單、
--         首頁統計都已經以場地 deleted_at 排除；要復原時只要把場地的 deleted_at 清掉（請 Claude 處理，App 不提供），
--         不用猜哪些子資料是一起刪的。
--       - 同一區同名的唯一索引只看沒刪除的場地：刪掉重複的那一筆後，原本那一筆不受影響，名稱也可以再用。
--   - 為什麼不用 DATABASE.md §11.2 建議的 admin_upsert_venue：它的版本號是選填、錯誤碼是內建的（42501、22023），
--     什麼欄位都能改（含示意旗標、可信度）；App 的寫入一律用專用 RPC（同 20261203000010、11）：版本號必填、
--     錯誤訊息說得出下一步、送不進不相關的欄位。admin_upsert_venue 留給 Dashboard／匯入。
--   - 共通：鎖住場地再比版本號（PT409，含連按兩次）；不存在、已刪除、已合併（PT404）；
--     權限 public.is_admin()（admin 角色＋aal2，PT403）；參數錯誤 PT400（在鎖資料列之前就回報）。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（誰、改了哪些欄位）；
--     版本號由 t90_bump_version 加 1。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_set_venue_operating_status：暫停營業／已歇業／恢復營業（App「下架」）
-- ---------------------------------------------------------------------
create or replace function public.admin_set_venue_operating_status(
  p_venue_id uuid,
  p_version integer,
  p_status text,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.venues%rowtype;
  v_source uuid;
  v_level public.verification_level;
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
  if p_status is null or p_status not in ('published', 'temporarily_closed', 'permanently_closed') then
    raise exception '營業狀態只能是恢復營業（published）、暫停營業（temporarily_closed）或已歇業（permanently_closed）'
      using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次，含公告網址）：在鎖資料列之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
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
  if v_old.status = 'draft' then
    raise exception '草稿還沒公開，不用暫停營業或歇業；要公開請按「發佈這個場地」，建錯了請用「刪除（建錯了）」'
      using errcode = 'PT409';
  end if;
  if v_old.status::text = p_status then
    raise exception '這個場地已經是「%」了',
      case p_status when 'published' then '營業中' when 'temporarily_closed' then '暫停營業' else '已歇業' end
      using errcode = 'PT409';
  end if;
  if p_status = 'published' and v_old.legal_basis = 'unknown' then
    raise exception '合法性還沒查證的場地不能恢復營業（恢復後會出現在地圖與搜尋）；請先在「修改基本資料」選合法性依據'
      using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  update public.venues
     set status = p_status::public.venue_status,
         source_id = v_source,
         verification_level = v_level,
         verified_at = pg_catalog.now()
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'previous_status', v_old.status::text,
    'status', v_row.status::text,
    'source_id', v_row.source_id,
    'verification_level', v_row.verification_level::text,
    'verified_at', v_row.verified_at
  );
end
$$;
comment on function public.admin_set_venue_operating_status(uuid, integer, text, text, text) is
  'App「下架」：營業中、暫停營業、已歇業之間切換；確認方式必選、自動建來源、確認時間＝現在；'
  '草稿不能用；恢復營業要合法性已查證（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_delete_venue：刪除建錯的場地（軟刪除＋原因；App「下架」的「刪除（建錯了）」）
-- ---------------------------------------------------------------------
create or replace function public.admin_delete_venue(
  p_venue_id uuid,
  p_version integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := private.trim_ws(p_reason);
  v_old public.venues%rowtype;
  v_ref record;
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
  if v_reason is null then
    raise exception '請寫刪除原因（例：重複建立、資料建錯）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_reason) > 200 then
    raise exception '刪除原因最多 200 字' using errcode = 'PT400';
  end if;

  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經刪掉了）；請重新整理，看過最新內容再處理'
      using errcode = 'PT409';
  end if;

  -- 公開場地以它為上層或合併到它：刪了公開資料會指向不存在的場地
  select c.name, c.short_id, c.status into v_ref
  from public.venues c
  where (c.parent_venue_id = p_venue_id or c.merged_into_id = p_venue_id)
    and c.id <> p_venue_id
    and c.deleted_at is null and c.status <> 'draft'
  order by c.short_id
  limit 1;
  if found then
    if v_ref.status = 'merged' then
      raise exception '場地「%」（代碼 %）已經合併到這個場地，不能刪除（要處理請找 Claude）',
        v_ref.name, v_ref.short_id using errcode = 'PT409';
    end if;
    raise exception '還有公開的場地「%」（代碼 %）屬於這個場地；請先把它改回草稿或刪除，再刪除這個場地',
      v_ref.name, v_ref.short_id using errcode = 'PT409';
  end if;

  update public.venues
     set deleted_at = pg_catalog.now(),
         deleted_reason = v_reason
   where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'previous_status', v_old.status::text,
    'deleted_at', v_row.deleted_at,
    'deleted_reason', v_row.deleted_reason
  );
end
$$;
comment on function public.admin_delete_venue(uuid, integer, text) is
  'App「下架」的「刪除（建錯了）」：軟刪除＋原因（必填 ≤ 200 字）；還有公開場地以它為上層或合併到它時擋下；'
  '不建來源、子資料不跟著刪（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke all on function public.admin_set_venue_operating_status(uuid, integer, text, text, text) from public, anon;
grant execute on function public.admin_set_venue_operating_status(uuid, integer, text, text, text) to authenticated, service_role;
revoke all on function public.admin_delete_venue(uuid, integer, text) from public, anon;
grant execute on function public.admin_delete_venue(uuid, integer, text) to authenticated, service_role;
