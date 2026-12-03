-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000010：App 內管理模式「修改基本資料」與「發佈／改回草稿」
--   - admin_update_venue(p_venue_id, p_version, p_venue, p_method, p_evidence_url)：
--       改場地名稱、場地類型、合法性依據、地址、管理或主辦單位、官方網站、社群專頁。七個欄位整份送（沒有的送 null），
--       不是只送改了的：「沒送」和「清空」分得清楚，舊版 App 少送一個欄位也不會被當成清空。
--       位置、行政區、狀態、示意旗標、別名、簡介、電話不在這裡改（位置之後由「拖曳 pin」處理；狀態用下面的
--       admin_set_venue_status；電話不收，CLAUDE.md §8）。
--       來源依確認方式自動建立、可信度依確認方式、確認時間＝現在（與新增場地相同：基本資料是這次確認的）。
--       擋下：內容和原本一樣（PT400，請用「確認資料仍正確」，舊資料的頭尾空白不算差別）；已公開（已發佈、
--       暫停營業、已結束營業）的場地把合法性從已查證改回「未查證」（PT400，要先改回草稿：內容政策只公開查證過的
--       地點，CLAUDE.md §8；匯入時本來就是未查證的公開場地維持原樣可以存，不會因此改不了地址）；
--       同一區已有同名場地（正規化後台／臺相同，PT409）；版本號不符（PT409，含連按兩次）；
--       場地不存在、已刪除、已合併（PT404）。
--   - admin_set_venue_status(p_venue_id, p_version, p_status)：草稿 ↔ 已發佈（App「發佈這個場地」「改回草稿」）。
--       發佈要合法性已查證；上層場地（parent_venue_id）沒有公開的不能發佈；還有公開場地以它為上層或合併到它的
--       不能改回草稿（t30_visibility_refs 本來就會擋，這裡先用看得懂、說得出下一步的訊息擋）。
--       暫停營業、已結束營業不在這裡改（之後的「下架」處理）。只改狀態：不建立來源、不改確認時間與可信度
--       （發佈不是確認資料）；稽核紀錄寫下誰改的。
--   - private.is_safe_https_url：公開網址的檢查（與 create_staff_source、招商報名網址同一套規則：https://、
--     主機名稱以英數字開頭、不能帶帳號密碼、沒有空白與控制字元（含全形空白）、不超過 2048 字）。
--   - 權限 public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、PT409 版本號不符、同名、狀態不允許。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入；版本號由 t90_bump_version 加 1；
--     search_norm 由 t20_search_norm 跟著名稱、地址更新。
-- =====================================================================

-- ---------------------------------------------------------------------
-- private.is_safe_https_url：公開網址是否安全（null 回 null；呼叫端先去頭尾空白）
--   [:space:] 依資料庫語系不一定認得全形空白，所以另外用 translate 比對 JS trim 的空白字元集（同 private.trim_ws）。
-- ---------------------------------------------------------------------
create or replace function private.is_safe_https_url(p_url text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_url ~* '^https://[a-z0-9][^/?#@[:space:]]*([/?#]|$)'
     and p_url !~ '[[:space:][:cntrl:]]'
     and pg_catalog.translate(p_url,
           E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff',
           '') = p_url
     and pg_catalog.char_length(p_url) <= 2048
$$;
comment on function private.is_safe_https_url(text) is
  '公開網址檢查：https://、主機名稱以英數字開頭、無帳號密碼、無空白與控制字元（含全形空白）、≤ 2048 字';

-- ---------------------------------------------------------------------
-- admin_update_venue：修改場地基本資料（App「修改基本資料」）
--   p_version：打開畫面時讀到的場地版本號（別人先改過、剛剛已經改好、或剛按過「確認資料仍正確」→ PT409）。
--   p_venue：{name, venue_kind, legal_basis, address, manager_org, website_url, social_url}，七個鍵都要有；
--            名稱、類型、合法性是文字，其他是文字或 null；文字去頭尾空白（含全形空白），空字串存成 null。
--   回傳存好的那一列：id、short_id、version、七個欄位、status、district_code、district_name、
--   source_id、verification_level、verified_at。
-- ---------------------------------------------------------------------
create or replace function public.admin_update_venue(
  p_venue_id uuid,
  p_version integer,
  p_venue jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_keys constant text[] := array[
    'name', 'venue_kind', 'legal_basis', 'address', 'manager_org', 'website_url', 'social_url'
  ];
  v_bad text[];
  v_key text;
  v_name text;
  v_kind text;
  v_legal text;
  v_address text;
  v_org text;
  v_web text;
  v_social text;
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
  if p_venue is null or pg_catalog.jsonb_typeof(p_venue) <> 'object' then
    raise exception '場地資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次，含公告網址）：在鎖資料列之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;

  -- 欄位：不多不少。狀態、示意旗標、可信度、來源、位置都送不進來（避免被竄改的請求偷改）
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_venue) as k
  where k <> all (v_keys);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.unnest(v_keys) as k
  where not (p_venue ? k);
  if v_bad is not null then
    raise exception '缺少欄位：%（七個欄位都要送，沒有的送 null）', pg_catalog.array_to_string(v_bad, ', ')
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

  -- 場地類型、合法性依據（不給預設值：整份送，漏掉就是 App 有問題）
  if pg_catalog.jsonb_typeof(p_venue -> 'venue_kind') is distinct from 'string' then
    raise exception '請選場地類型' using errcode = 'PT400';
  end if;
  v_kind := p_venue ->> 'venue_kind';
  if v_kind <> all (pg_catalog.enum_range(null::public.venue_kind)::text[]) then
    raise exception '不認得的場地類型：%', pg_catalog.left(v_kind, 40) using errcode = 'PT400';
  end if;
  if pg_catalog.jsonb_typeof(p_venue -> 'legal_basis') is distinct from 'string' then
    raise exception '請選合法性依據' using errcode = 'PT400';
  end if;
  v_legal := p_venue ->> 'legal_basis';
  if v_legal <> all (pg_catalog.enum_range(null::public.legal_basis)::text[]) then
    raise exception '不認得的合法性依據：%', pg_catalog.left(v_legal, 40) using errcode = 'PT400';
  end if;

  -- 選填的文字欄位
  foreach v_key in array array['address', 'manager_org', 'website_url', 'social_url'] loop
    if pg_catalog.jsonb_typeof(p_venue -> v_key) not in ('string', 'null') then
      raise exception '%必須是文字',
        case v_key when 'address' then '地址' when 'manager_org' then '管理單位'
                   when 'website_url' then '官方網站' else '社群專頁' end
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
  -- 網址對所有人公開、場地頁會開啟它，所以比表的 CHECK（只看 https:// 開頭）嚴格
  v_web := private.trim_ws(p_venue ->> 'website_url');
  if v_web is not null and not private.is_safe_https_url(v_web) then
    raise exception '官方網站要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;
  v_social := private.trim_ws(p_venue ->> 'social_url');
  if v_social is not null and not private.is_safe_https_url(v_social) then
    raise exception '社群專頁要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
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
  if v_old.status <> 'draft' and v_legal = 'unknown' and v_old.legal_basis <> 'unknown' then
    raise exception '已公開的場地不能把合法性改回「未查證」；要先改回草稿，再改合法性' using errcode = 'PT400';
  end if;
  -- 內容一模一樣：等於沒改，卻會換掉來源與確認時間（那是「確認資料仍正確」的工作）；舊資料頭尾空白不算差別
  if v_name = private.trim_ws(v_old.name)
     and v_kind = v_old.venue_kind::text
     and v_legal = v_old.legal_basis::text
     and v_address is not distinct from private.trim_ws(v_old.address)
     and v_org is not distinct from private.trim_ws(v_old.manager_org)
     and v_web is not distinct from private.trim_ws(v_old.website_url)
     and v_social is not distinct from private.trim_ws(v_old.social_url) then
    raise exception '內容和原本一樣，沒有要改的地方；資料仍正確請用「確認資料仍正確」' using errcode = 'PT400';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  -- 例外發生時這個區塊退回，再丟出錯誤讓整個交易（含上面建立的來源）退回
  begin
    update public.venues
       set name = v_name,
           venue_kind = v_kind::public.venue_kind,
           legal_basis = v_legal::public.legal_basis,
           address = v_address,
           manager_org = v_org,
           website_url = v_web,
           social_url = v_social,
           source_id = v_source,
           verification_level = v_level,
           verified_at = pg_catalog.now()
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
comment on function public.admin_update_venue(uuid, integer, jsonb, text, text) is
  'App「修改基本資料」：名稱、類型、合法性、地址、管理單位、官方網站、社群專頁整份換掉；來源與可信度依確認方式；'
  '已公開的場地不能改回未查證；同區同名擋下（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_set_venue_status：草稿 ↔ 已發佈（App「發佈這個場地」「改回草稿」）
--   p_version：打開管理頁時讀到的場地版本號（剛按過或別人先改過 → PT409）。
--   回傳 {id, short_id, name, version, status}。
-- ---------------------------------------------------------------------
create or replace function public.admin_set_venue_status(
  p_venue_id uuid,
  p_version integer,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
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
  if p_status is null or p_status not in ('draft', 'published') then
    raise exception '狀態只能是草稿（draft）或發佈（published）' using errcode = 'PT400';
  end if;

  select v.* into v_old from public.venues v where v.id = p_venue_id for update;
  if not found or v_old.deleted_at is not null or v_old.status = 'merged' then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_old.version <> p_version then
    raise exception '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'
      using errcode = 'PT409';
  end if;
  if v_old.status not in ('draft', 'published') then
    raise exception '這個場地目前是「%」，不能在這裡改成草稿或發佈（要恢復營業請找 Claude）',
      case v_old.status when 'temporarily_closed' then '暫停營業' else '已結束營業' end
      using errcode = 'PT409';
  end if;
  if v_old.status::text = p_status then
    raise exception '這個場地已經是%了', case p_status when 'draft' then '草稿' else '已發佈' end using errcode = 'PT409';
  end if;

  if p_status = 'published' then
    if v_old.legal_basis = 'unknown' then
      raise exception '合法性還沒查證的場地不能發佈；請先在「修改基本資料」選合法性依據' using errcode = 'PT409';
    end if;
    -- 公開資料不能指向沒有公開的場地（t30_visibility_refs 的規則；合併到別處的場地不會走到這裡）
    select p.name, p.short_id into v_ref
    from public.venues p
    where p.id = v_old.parent_venue_id and not (p.deleted_at is null and p.status <> 'draft');
    if found then
      raise exception '這個場地屬於「%」（代碼 %），那個場地還沒公開；請先發佈它（已刪除的話請找 Claude）',
        v_ref.name, v_ref.short_id using errcode = 'PT409';
    end if;
  else
    -- 改回草稿：公開場地不能以它為上層或合併到它（否則公開資料會指向草稿）
    select c.name, c.short_id, c.status into v_ref
    from public.venues c
    where (c.parent_venue_id = p_venue_id or c.merged_into_id = p_venue_id)
      and c.id <> p_venue_id
      and c.deleted_at is null and c.status <> 'draft'
    order by c.short_id
    limit 1;
    if found then
      if v_ref.status = 'merged' then
        raise exception '場地「%」（代碼 %）已經合併到這個場地，不能改回草稿（要處理請找 Claude）',
          v_ref.name, v_ref.short_id using errcode = 'PT409';
      end if;
      raise exception '還有公開的場地「%」（代碼 %）屬於這個場地；請先把它改回草稿',
        v_ref.name, v_ref.short_id using errcode = 'PT409';
    end if;
  end if;

  update public.venues set status = p_status::public.venue_status where id = p_venue_id
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'short_id', v_row.short_id,
    'name', v_row.name,
    'version', v_row.version,
    'status', v_row.status::text
  );
end
$$;
comment on function public.admin_set_venue_status(uuid, integer, text) is
  'App「發佈這個場地」「改回草稿」：只在草稿與已發佈之間切換；發佈要合法性已查證；不改確認時間（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：private 的輔助函式只給 admin_* RPC 內部用；RPC 不給 anon，authenticated 可呼叫但函式第一行檢查 is_admin()
-- ---------------------------------------------------------------------
revoke execute on function private.is_safe_https_url(text) from public, anon, authenticated;
revoke all on function public.admin_update_venue(uuid, integer, jsonb, text, text) from public, anon;
grant execute on function public.admin_update_venue(uuid, integer, jsonb, text, text) to authenticated, service_role;
revoke all on function public.admin_set_venue_status(uuid, integer, text) from public, anon;
grant execute on function public.admin_set_venue_status(uuid, integer, text) to authenticated, service_role;
