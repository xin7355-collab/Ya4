-- =====================================================================
-- 攤販人生 P1 ‧ 20261204000008：App 內管理模式「刪除（建錯了）」——營業時段、攤位費方案、招商
--   - admin_delete_fact(p_fact_type, p_fact_id, p_version, p_reason)：管理員把建錯的一筆資料軟刪除
--     （deleted_at＝現在、deleted_reason＝原因）。以前 App 只能「結束」時段、「改價／更正」方案、「更新」招商，
--     建到別的場地、重複建立、根本不存在的時段／方案／招商只能請 Claude 改資料庫（APP_SPEC §4.10 的已知限制）。
--   - p_fact_type 用 freshness_policies 的鍵（與 admin_confirm_fact 相同）：venue_session（營業時段）、
--     stall_fee（攤位費方案）、recruitment（招商）。場地（venue_core）不在這裡刪：場地有自己的「下架」流程
--     （admin_delete_venue 會擋還有公開子場地的情況）→ PT400 指到「下架」。
--   - 和「結束這個時段」「改價」不同：刪除＝當作沒建過（不留成「曾經有效」的期間），是更正我們自己的資料；
--     真的不開了、價錢真的改了，請用結束／改價（留歷史）。所以不選確認方式、不建來源、確認時間不動，
--     要寫原因（去頭尾空白後 1–200 字，規則與 admin_delete_venue 相同）；原因是內部欄位（deleted_reason 不對
--     anon／authenticated 開放），只有管理員從稽核紀錄看得到。App 裡不能復原，刪錯了請 Claude 把 deleted_at 清掉。
--   - 不處理前後接著的期間：「從某天起改」「改價」建的新時段／方案刪掉之後，前一段不會自動延長（還是到生效日
--     前一天為止）。App 刪除畫面會把前後接著的那一段與日期講清楚；只是內容填錯請用「更正」。
--     為什麼不自動接回：資料表沒有記「誰接在誰後面」，靠日期相鄰去猜，可能把真的結束（結束營業、另外新增）
--     的那一段接回來；要接回請 Claude 處理（與「結束營業只能提早、要延後請找 Claude」同一條規則）。
--   - 為什麼要版本號：刪除的是「打開畫面時看到的那一筆」；別人在中間改過（例：剛按過確認仍正確、剛更新過招商），
--     要看過最新內容再決定 → PT409。連按兩次：第二次那一筆已經刪掉 → PT404「可能已經刪除」
--     （時段、方案另加「或剛剛更正過了」：更正也會把舊的那一筆軟刪除）。
--   - 已經結束的時段、方案也可以刪（建錯的歷史也不該留）；場地是草稿、暫停營業、已歇業都可以；
--     場地已刪除或已合併 → PT404（與其他 admin_* 相同）。
--   - 攤位費方案的費用項目（stall_fee_components）不用另外刪：公開讀取的規則已經要求方案沒刪除
--     （20261130000006 的 policy），方案一刪，費用項目跟著看不到；留著當稽核的對照。
--   - 只鎖那一筆（for update，與 admin_confirm_fact 相同）：刪除不會產生重複的時段或方案，不用場地鎖。
--   - 權限：public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到（含已刪除、場地已刪除或合併）、PT409 版本號不符。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入；版本號由 t90_bump_version 加 1。
-- =====================================================================

create or replace function public.admin_delete_fact(
  p_fact_type text,
  p_fact_id uuid,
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
  v_label text;
  v_venue uuid;
  v_current int;
  v_version int;
  v_deleted_at timestamptz;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_fact_type = 'venue_core' then
    raise exception '場地請用場地管理頁的「下架」→「刪除（建錯了）」' using errcode = 'PT400';
  end if;
  v_label := case p_fact_type
               when 'venue_session' then '營業時段'
               when 'stall_fee' then '攤位費方案'
               when 'recruitment' then '招商資訊'
             end;
  if v_label is null then
    raise exception '資料種類只能是營業時段（venue_session）、攤位費（stall_fee）或招商（recruitment）'
      using errcode = 'PT400';
  end if;
  if p_fact_id is null then
    raise exception '缺少資料 id' using errcode = 'PT400';
  end if;
  if p_version is null or p_version < 1 then
    raise exception '缺少版本號（請重新整理後再刪除）' using errcode = 'PT400';
  end if;
  if v_reason is null then
    raise exception '請寫刪除原因（例：建到別的場地、重複建立）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_reason) > 200 then
    raise exception '刪除原因最多 200 字' using errcode = 'PT400';
  end if;

  -- 讀版本並鎖住這一列（for update）：檢查版本與寫入之間，別的請求改不了這一列；
  -- 等鎖之後讀到的是對方存好的最新內容（對方剛刪掉就找不到、剛改過版本號就對不上）
  if p_fact_type = 'venue_session' then
    select s.venue_id, s.version into v_venue, v_current
    from public.venue_sessions s
    where s.id = p_fact_id and s.deleted_at is null
    for update;
  elsif p_fact_type = 'stall_fee' then
    select f.venue_id, f.version into v_venue, v_current
    from public.stall_fee_plans f
    where f.id = p_fact_id and f.deleted_at is null
    for update;
  else
    select r.venue_id, r.version into v_venue, v_current
    from public.recruitments r
    where r.id = p_fact_id and r.deleted_at is null
    for update;
  end if;

  -- 時段、方案「更正」時舊的那一筆也是軟刪除：別人剛更正過，這一筆就找不到了（新的一筆在場地管理頁）
  if v_venue is null then
    raise exception '找不到這個%（可能已經刪除%）', v_label,
      case when p_fact_type = 'recruitment' then '' else '，或剛剛更正過了' end
      using errcode = 'PT404';
  end if;
  if not exists (
    select 1 from public.venues x
    where x.id = v_venue and x.deleted_at is null and x.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  if v_current <> p_version then
    raise exception '這個%在你打開之後被改過了；請重新整理，看過最新內容再決定要不要刪除', v_label
      using errcode = 'PT409';
  end if;

  -- 只寫刪除時間與原因；內容、來源、可信度、確認時間都不動（稽核紀錄看得到刪掉的是什麼）
  if p_fact_type = 'venue_session' then
    update public.venue_sessions s
    set deleted_at = pg_catalog.now(), deleted_reason = v_reason
    where s.id = p_fact_id
    returning s.version, s.deleted_at into v_version, v_deleted_at;
  elsif p_fact_type = 'stall_fee' then
    update public.stall_fee_plans f
    set deleted_at = pg_catalog.now(), deleted_reason = v_reason
    where f.id = p_fact_id
    returning f.version, f.deleted_at into v_version, v_deleted_at;
  else
    update public.recruitments r
    set deleted_at = pg_catalog.now(), deleted_reason = v_reason
    where r.id = p_fact_id
    returning r.version, r.deleted_at into v_version, v_deleted_at;
  end if;

  return pg_catalog.jsonb_build_object(
    'fact_type', p_fact_type,
    'id', p_fact_id,
    'venue_id', v_venue,
    'version', v_version,
    'deleted_at', v_deleted_at,
    'deleted_reason', v_reason
  );
end
$$;
comment on function public.admin_delete_fact(text, uuid, integer, text) is
  'App「刪除（建錯了）」：營業時段、攤位費方案、招商軟刪除＋原因（必填 ≤ 200 字）；版本號相同才刪；'
  '不建來源、前後接著的期間不自動延長（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()。
-- ---------------------------------------------------------------------
revoke all on function public.admin_delete_fact(text, uuid, integer, text) from public, anon;
grant execute on function public.admin_delete_fact(text, uuid, integer, text) to authenticated, service_role;
