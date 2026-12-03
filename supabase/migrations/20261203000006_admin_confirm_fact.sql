-- =====================================================================
-- 攤販人生 P1 ‧ 20261203000006：App 內管理模式「仍正確」
--   - admin_confirm_fact(p_fact_type, p_fact_id, p_version, p_method, p_evidence_url)：管理員打電話、到現場
--     或看到官方公告，確認一筆資料「仍正確」。內容欄位一律不動，只換成這次確認的來源、可信度依確認方式、
--     確認時間＝現在（新鮮度與上線門檻的「30 天內確認」重新計算）。
--   - p_fact_type 用 freshness_policies 的鍵：venue_core（場地基本資料）、venue_session（營業時段）、
--     stall_fee（攤位費方案）、recruitment（招商）。
--   為什麼可信度跟著確認方式改（DATABASE.md §11.2 原本寫「待確認」）：來源換成這次的確認，可信度描述的是
--   「最近一次怎麼確認的」。留著舊的「官方確認」卻掛電話確認的來源，場地頁會寫「官方確認」、來源卻是電話，
--   對攤販是誤導；反過來，使用者回報的資料經管理員打電話確認，也應該變成「本站確認」。
--   與 admin_create_venue、admin_add_session、admin_add_fee_plan、admin_*_recruitment 同一條規則。
--   為什麼要版本號：管理員確認的是「打開畫面時看到的內容」；別人在中間改過，確認的就不是同一份內容 → PT409。
--   同一筆連按兩次，第二次的版本號已經舊了 → PT409，訊息寫明「剛剛按過的話，就是已經確認好了」。
--   已經結束的營業時段、攤位費方案（valid_during 的上界 <= 台灣今天）不用確認：上線門檻與新鮮度都不算它們 → PT409。
--   - 權限：public.is_admin()（admin 角色＋aal2）；錯誤碼照 .claude/rules/database.md：
--     PT403 權限不足、PT400 參數錯誤、PT404 找不到、PT409 版本不符或已經結束。
--   - 只新增函式，不改任何資料表；稽核由既有的 t99_audit trigger 寫入（data_sources 與四張事實表都有）；
--     版本號由既有的 t90_bump_version 加 1（確認時間與來源有變）。
-- =====================================================================

create or replace function public.admin_confirm_fact(
  p_fact_type text,
  p_fact_id uuid,
  p_version integer,
  p_method text,
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text;
  v_venue uuid;
  v_current int;
  v_until date;          -- 營業時段、攤位費方案有效期間的上界（不含）；null＝沒有結束日
  v_source uuid;
  v_level public.verification_level;
  v_version int;
  v_verified_at timestamptz;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  v_label := case p_fact_type
               when 'venue_core' then '場地'
               when 'venue_session' then '營業時段'
               when 'stall_fee' then '攤位費方案'
               when 'recruitment' then '招商資訊'
             end;
  if v_label is null then
    raise exception '資料種類只能是場地（venue_core）、營業時段（venue_session）、攤位費（stall_fee）或招商（recruitment）'
      using errcode = 'PT400';
  end if;
  if p_fact_id is null then
    raise exception '缺少資料 id' using errcode = 'PT400';
  end if;
  if p_version is null or p_version < 1 then
    raise exception '缺少版本號（請重新整理後再確認）' using errcode = 'PT400';
  end if;
  -- 確認方式先檢查（create_staff_source 會再檢查一次，含公告網址）：在鎖資料列之前就回報表單錯誤
  if p_method is null or p_method not in ('phone', 'onsite', 'official_notice') then
    raise exception '確認方式只能是電話（phone）、現場（onsite）或官方公告（official_notice）' using errcode = 'PT400';
  end if;

  -- 讀版本並鎖住這一列（for update）：檢查版本與寫入之間，別的請求改不了這一列；
  -- 等鎖之後讀到的是對方存好的最新內容，版本對不上就擋下
  if p_fact_type = 'venue_core' then
    select v.id, v.version into v_venue, v_current
    from public.venues v
    where v.id = p_fact_id and v.deleted_at is null and v.status <> 'merged'
    for update;
  elsif p_fact_type = 'venue_session' then
    select s.venue_id, s.version, pg_catalog.upper(s.valid_during) into v_venue, v_current, v_until
    from public.venue_sessions s
    where s.id = p_fact_id and s.deleted_at is null
    for update;
  elsif p_fact_type = 'stall_fee' then
    select f.venue_id, f.version, pg_catalog.upper(f.valid_during) into v_venue, v_current, v_until
    from public.stall_fee_plans f
    where f.id = p_fact_id and f.deleted_at is null
    for update;
  else
    select r.venue_id, r.version into v_venue, v_current
    from public.recruitments r
    where r.id = p_fact_id and r.deleted_at is null
    for update;
  end if;

  if v_venue is null then
    raise exception '找不到這個%（可能已經刪除%）', v_label,
      case when p_fact_type = 'venue_core' then '或合併' else '' end
      using errcode = 'PT404';
  end if;
  if p_fact_type <> 'venue_core' and not exists (
    select 1 from public.venues x
    where x.id = v_venue and x.deleted_at is null and x.status <> 'merged'
  ) then
    raise exception '找不到這個場地（可能已經刪除或合併）' using errcode = 'PT404';
  end if;
  -- 已經結束的先講（比「被改過了」有用：結束本身就是別人改的）
  if v_until is not null and v_until <= public.taipei_today() then
    raise exception '這個%已經結束（有效到 %），不用確認', v_label, pg_catalog.to_char(v_until - 1, 'YYYY-MM-DD')
      using errcode = 'PT409';
  end if;
  if v_current <> p_version then
    raise exception '這個%在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再確認', v_label
      using errcode = 'PT409';
  end if;

  v_source := private.create_staff_source(p_method, p_evidence_url);
  v_level := case when p_method = 'official_notice' then 'official_confirmed' else 'staff_verified' end;

  -- 只改來源、可信度、確認時間；內容欄位一個都不動
  if p_fact_type = 'venue_core' then
    update public.venues v
    set source_id = v_source, verification_level = v_level, verified_at = pg_catalog.now()
    where v.id = p_fact_id
    returning v.version, v.verified_at into v_version, v_verified_at;
  elsif p_fact_type = 'venue_session' then
    update public.venue_sessions s
    set source_id = v_source, verification_level = v_level, verified_at = pg_catalog.now()
    where s.id = p_fact_id
    returning s.version, s.verified_at into v_version, v_verified_at;
  elsif p_fact_type = 'stall_fee' then
    update public.stall_fee_plans f
    set source_id = v_source, verification_level = v_level, verified_at = pg_catalog.now()
    where f.id = p_fact_id
    returning f.version, f.verified_at into v_version, v_verified_at;
  else
    update public.recruitments r
    set source_id = v_source, verification_level = v_level, verified_at = pg_catalog.now()
    where r.id = p_fact_id
    returning r.version, r.verified_at into v_version, v_verified_at;
  end if;

  return pg_catalog.jsonb_build_object(
    'fact_type', p_fact_type,
    'id', p_fact_id,
    'venue_id', v_venue,
    'version', v_version,
    'source_id', v_source,
    'verification_level', v_level,
    'verified_at', v_verified_at
  );
end
$$;
comment on function public.admin_confirm_fact(text, uuid, integer, text, text) is
  'App「仍正確」：版本號相同才把來源、可信度、確認時間換成這次的確認（內容不動），同一交易內建立來源（管理員＋aal2）';

-- ---------------------------------------------------------------------
-- 權限：不給 anon；authenticated 可呼叫但函式第一行檢查 is_admin()。
-- ---------------------------------------------------------------------
revoke all on function public.admin_confirm_fact(text, uuid, integer, text, text) from public, anon;
grant execute on function public.admin_confirm_fact(text, uuid, integer, text, text) to authenticated, service_role;
