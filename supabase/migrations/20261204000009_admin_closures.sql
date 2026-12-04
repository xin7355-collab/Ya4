-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000009：App 內管理模式「休市」——新增、取消例外休市（春節、颱風、整修、節慶）
--   - 場地頁從 2026-12-04 起列出今天起 60 天內的休市（venue_closures，APP_SPEC §4.4），但 App 沒有地方建資料，
--     只能請 Claude 改資料庫。春節前幾週、颱風前一天才公告的休市，要能在 iPhone 上馬上登錄，攤販才不會白跑一趟。
--   - admin_add_closure(p_venue_id, p_closure, p_method, p_evidence_url)：新增一段休市。
--     p_closure 只收四個鍵：
--       first_day：休市第一天（必填，'YYYY-MM-DD'）；
--       last_day：最後一天（含當天）。這個鍵一定要給，null＝恢復日期未定；少了這個鍵不當成未定——
--                 App 漏送欄位不能變成「一直休市」（場地頁每天都說今天休市，攤販就不去了）；
--       reason：lunar_new_year（春節）／typhoon（颱風）／renovation（整修）／festival（節慶）／other（其他），
--               必填、不預設；
--       note：公開說明（選填，去頭尾空白含全形空白後最多 200 字；場地頁以純文字顯示）。
--     存成 [第一天, 最後一天＋1) 的 daterange（與 venue_closures 既有的資料、App 的 parseClosureRange 相同）。
--   - 日期規則（App 用同一套，src/lib/adminClosure.ts）：
--       最後一天不早於第一天；
--       已經過了（最後一天早於今天）不收：場地頁不列已結束的休市，補登沒有用，多半是年份打錯；
--       第一天在 365 天以後不收：多半是年份打錯（明年春節最晚兩個多月前就能登）；
--       一段超過 366 天（恢復日期未定的，從第一天算到今天）不收：場地長期不開請用「下架」→「暫停營業」
--       （地圖與搜尋不列）。
--     已經開始（第一天在今天以前）的休市可以登：颱風當天才知道、整修已經開始。「今天」一律 public.taipei_today()。
--   - 和同一場地還沒結束的休市重疊 → PT409，訊息寫出重疊的那一段：場地頁一段一行，重疊會列兩次、期間互相矛盾；
--     要改日期，先取消那一段再新增。已經結束的不比：場地頁不列、也不能取消（留著當紀錄），比了會卡住
--     「從昨天開始、還在休」的新增。前後相接（1/5 是最後一天、1/6 開始）不算重疊。
--   - 怎麼確認的：電話／現場／官方公告（附 https 網址），用 private.create_staff_source 建來源（場地頁「資料來源」區
--     列出「用於：休市」）。休市沒有可信度與確認時間欄位，不算進資料新鮮度。
--   - admin_delete_closure(p_closure_id)：取消一段休市（颱風轉向照常營業、日期登錯、要改日期）。直接刪除那一列：
--     venue_closures 沒有 deleted_at 欄位，這裡不改資料表；稽核由既有的 t99_audit trigger 記下整列舊內容與操作者。
--     已經結束的休市不能取消（留著當紀錄，場地頁本來就不列）→ PT400。
--     不帶版本號：休市一建立內容就不會再改（沒有修改的 RPC，要改＝取消再新增），同一個 id 永遠是同一段內容，
--     畫面上看到的就是會刪掉的；連按兩次，第二次 → PT404「可能已經取消了」。
--   - 同一場地的新增一次只跑一個（advisory lock）：重疊檢查與寫入之間不會被另一個請求插隊。
--   - 權限：public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到（場地已刪除或合併、休市不存在）、PT409 重疊。
--   - 只新增函式，不改任何資料表。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 錯誤訊息用的文字：原因與期間（與 App 的 CLOSURE_REASONS、日期寫法 2026/11/02 相同；Jest 會比對原因的字）
-- ---------------------------------------------------------------------
create or replace function private.closure_reason_label(p_reason public.closure_reason)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_reason
           when 'lunar_new_year' then '春節休市'
           when 'typhoon' then '颱風休市'
           when 'renovation' then '整修休市'
           when 'festival' then '節慶休市'
           else '休市'
         end
$$;
comment on function private.closure_reason_label(public.closure_reason) is
  '休市原因的中文（與 src/constants/kinds.ts 的 CLOSURE_REASONS 相同）';

-- daterange 一律正規化成 [)：最後一天＝上界減一天
create or replace function private.closure_period_label(p_during daterange)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
           when pg_catalog.lower_inf(p_during) and pg_catalog.upper_inf(p_during) then '恢復日期未定'
           when pg_catalog.upper_inf(p_during)
             then pg_catalog.to_char(pg_catalog.lower(p_during), 'YYYY/MM/DD') || ' 起（恢復日期未定）'
           when pg_catalog.lower_inf(p_during)
             then '到 ' || pg_catalog.to_char(pg_catalog.upper(p_during) - 1, 'YYYY/MM/DD') || ' 為止'
           when pg_catalog.upper(p_during) - pg_catalog.lower(p_during) = 1
             then pg_catalog.to_char(pg_catalog.lower(p_during), 'YYYY/MM/DD')
           else pg_catalog.to_char(pg_catalog.lower(p_during), 'YYYY/MM/DD') || '–'
                || pg_catalog.to_char(pg_catalog.upper(p_during) - 1, 'YYYY/MM/DD')
         end
$$;
comment on function private.closure_period_label(daterange) is
  '休市期間寫成「2027/02/05–2027/02/09」「2027/02/05」「2027/02/05 起（恢復日期未定）」（錯誤訊息用）';

-- ---------------------------------------------------------------------
-- admin_add_closure：新增一段休市（App「新增休市」）
-- ---------------------------------------------------------------------
create or replace function public.admin_add_closure(
  p_venue_id uuid,
  p_closure jsonb,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed constant text[] := array['first_day', 'last_day', 'reason', 'note'];
  v_today date := public.taipei_today();
  v_bad text[];
  v_first date;
  v_last date;
  v_reason text;
  v_note text;
  v_during daterange;
  v_other_during daterange;
  v_other_reason public.closure_reason;
  v_source uuid;
  v_id uuid;
  v_created_at timestamptz;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_venue_id is null then
    raise exception '缺少場地 id' using errcode = 'PT400';
  end if;
  if p_closure is null or pg_catalog.jsonb_typeof(p_closure) <> 'object' then
    raise exception '休市資料必須是 JSON 物件' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_closure) as k
  where k <> all (v_allowed);
  if v_bad is not null then
    raise exception '不允許的欄位：%', pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200) using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次）：在取鎖、查場地之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;

  -- 期間
  v_first := private.parse_taipei_date(p_closure -> 'first_day', '休市第一天');
  if v_first is null then
    raise exception '請填休市第一天' using errcode = 'PT400';
  end if;
  if not (p_closure ? 'last_day') then
    raise exception '請填最後一天（不知道哪天恢復，要明確選「恢復日期未定」）' using errcode = 'PT400';
  end if;
  v_last := private.parse_taipei_date(p_closure -> 'last_day', '最後一天');
  if v_last is not null and v_last < v_first then
    raise exception '最後一天不能早於第一天（只休一天就填同一天）' using errcode = 'PT400';
  end if;
  if v_last is not null and v_last < v_today then
    raise exception '這段休市已經過了（最後一天是 %），不用登錄；請確認年份', pg_catalog.to_char(v_last, 'YYYY/MM/DD')
      using errcode = 'PT400';
  end if;
  if v_first > v_today + 365 then
    raise exception '休市第一天（%）在一年以後，請確認年份', pg_catalog.to_char(v_first, 'YYYY/MM/DD')
      using errcode = 'PT400';
  end if;
  if coalesce(v_last, v_today) - v_first + 1 > 366 then
    raise exception '休市超過一年：場地長期不開，請用「下架」→「暫停營業」' using errcode = 'PT400';
  end if;

  -- 原因（必選、不預設）
  if pg_catalog.jsonb_typeof(p_closure -> 'reason') is distinct from 'string' then
    raise exception '請選休市原因（春節、颱風、整修、節慶、其他）' using errcode = 'PT400';
  end if;
  v_reason := p_closure ->> 'reason';
  if v_reason <> all (pg_catalog.enum_range(null::public.closure_reason)::text[]) then
    raise exception '不認得的休市原因：%', pg_catalog.left(v_reason, 40) using errcode = 'PT400';
  end if;

  -- 公開說明（選填）
  if pg_catalog.jsonb_typeof(p_closure -> 'note') not in ('string', 'null') then
    raise exception '公開說明必須是文字' using errcode = 'PT400';
  end if;
  v_note := private.trim_ws(p_closure ->> 'note');
  if pg_catalog.char_length(v_note) > 200 then
    raise exception '公開說明最多 200 字' using errcode = 'PT400';
  end if;

  -- 最後一天是 null → 上界 null＝沒有結束日（恢復日期未定）
  v_during := pg_catalog.daterange(v_first, v_last + 1, '[)');

  -- 同一場地的新增一次只跑一個（重疊檢查與寫入之間不會被另一個請求插隊）
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_closure:' || p_venue_id::text, 0));

  if not exists (
    select 1 from public.venues v
    where v.id = p_venue_id and v.deleted_at is null and v.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;

  select c.during, c.reason into v_other_during, v_other_reason
  from public.venue_closures c
  where c.venue_id = p_venue_id
    and c.during && v_during
    and (pg_catalog.upper_inf(c.during) or pg_catalog.upper(c.during) > v_today)
  order by c.during
  limit 1;
  if v_other_during is not null then
    raise exception '和已經登錄的休市重疊：% %。要改日期，請先在場地管理頁取消那一段再新增',
      private.closure_period_label(v_other_during), private.closure_reason_label(v_other_reason)
      using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);

  insert into public.venue_closures (venue_id, during, reason, note, source_id)
  values (p_venue_id, v_during, v_reason::public.closure_reason, v_note, v_source)
  returning id, created_at into v_id, v_created_at;

  return pg_catalog.jsonb_build_object(
    'id', v_id,
    'venue_id', p_venue_id,
    'first_day', v_first,
    'last_day', v_last,
    'reason', v_reason,
    'note', v_note,
    'source_id', v_source,
    'created_at', v_created_at
  );
end
$$;
comment on function public.admin_add_closure(uuid, jsonb, text, text) is
  'App「新增休市」：第一天、最後一天（null＝恢復日期未定）、原因、公開說明；同一交易建立來源；'
  '不能和同一場地還沒結束的休市重疊（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- admin_delete_closure：取消一段還沒結束的休市（App 場地管理頁「取消這段休市」）
-- ---------------------------------------------------------------------
create or replace function public.admin_delete_closure(p_closure_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_venue uuid;
  v_during daterange;
  v_reason public.closure_reason;
  v_note text;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_closure_id is null then
    raise exception '缺少休市 id' using errcode = 'PT400';
  end if;

  -- 鎖住這一列：同時按兩次，第二個等第一個刪完，讀到的是「找不到」
  select c.venue_id, c.during, c.reason, c.note into v_venue, v_during, v_reason, v_note
  from public.venue_closures c
  where c.id = p_closure_id
  for update;
  if v_venue is null then
    raise exception '找不到這段休市（可能已經取消了）' using errcode = 'PT404';
  end if;
  if not exists (
    select 1 from public.venues x
    where x.id = v_venue and x.deleted_at is null and x.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if not pg_catalog.upper_inf(v_during) and pg_catalog.upper(v_during) <= public.taipei_today() then
    raise exception '這段休市已經結束了（%），留著當紀錄，不用取消', private.closure_period_label(v_during)
      using errcode = 'PT400';
  end if;

  delete from public.venue_closures c where c.id = p_closure_id;

  return pg_catalog.jsonb_build_object(
    'id', p_closure_id,
    'venue_id', v_venue,
    'first_day', pg_catalog.lower(v_during),
    'last_day', case when pg_catalog.upper_inf(v_during) then null else pg_catalog.upper(v_during) - 1 end,
    'reason', v_reason,
    'note', v_note
  );
end
$$;
comment on function public.admin_delete_closure(uuid) is
  'App「取消這段休市」：刪除一段還沒結束的休市（稽核紀錄留下整列舊內容；已結束的留著當紀錄）（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()。private 的輔助函式只給 RPC 內部用。
-- ---------------------------------------------------------------------
revoke all on function private.closure_reason_label(public.closure_reason) from public, anon, authenticated;
revoke all on function private.closure_period_label(daterange) from public, anon, authenticated;
revoke all on function public.admin_add_closure(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_add_closure(uuid, jsonb, text, text) to authenticated, service_role;
revoke all on function public.admin_delete_closure(uuid) from public, anon;
grant execute on function public.admin_delete_closure(uuid) to authenticated, service_role;
