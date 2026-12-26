-- =====================================================================
-- 攤販人生 — 20261226000005 寫入包寫休市 admin_put_closures（#316，ADR-0017 補充四十一）
--
--   為什麼要另一支函式：市場處會公布一整年的休市日（例：臺北市 116 年公有市場休市日，30 座市場、每座 31 段）。App 的
--   「新增休市」admin_add_closure 是給人一段一段登的——確認方式只有電話、現場、官方公告，而且每叫一次就建一筆資料來源，
--   照用會建出九百多筆一模一樣的來源。CSV 匯入也沒有休市這種資料。所以照攤位清單、招商的做法另開一支寫入包專用的。
--
--   admin_put_closures(p_source, p_venue_ids, p_closures)：管理員（aal2）把同一份公告的同一組休市日，寫到好幾個場地。
--     - 來源只收政府開放資料、官方網站、管理或主辦單位公告，而且一定要附網址（直接寫入的規則，同攤位清單、招商）。
--     - 每一段的規則同 App 的「新增休市」，三個地方不一樣：
--       一定要有最後一天：寫入包不會回來改，「恢復日期未定」會讓場地頁一直標「今天休市」；
--       最晚寫到明年年底（App 是 365 天內）：明年的年曆年底前就會公布，明年 12 月的休市日會超過 365 天。年份打成後年照樣擋下；
--       同一次呼叫裡的各段不能互相重疊（多半是抄錯）。
--     - 已經過了的段不寫、不算錯（past）：晚幾天才寫入，或之後在新的資料庫重跑同一包，不會因為第一段過了就整包寫不進去。
--     - 場地已經有同一段期間：不寫（unchanged；原因與說明以先登錄的為準）。
--     - 和還沒結束的休市重疊、期間又不一樣：不寫，回報第幾個場地的第幾段（overlaps）。場地頁一段一行，重疊會列兩次、期間
--       互相矛盾；先登錄的可能是創辦人打電話問到的，以那一段為準。
--     - 全部檢查通過才寫（第二段錯，第一段也不寫）；有要寫的才建一筆 data_sources（同一次呼叫共用一筆）。
--     - 稽核由既有的 t99_audit 寫入（data_sources、venue_closures 都有）。休市沒有可信度與確認時間欄位，不用另外標待驗證；
--       場地頁「資料來源」區列出這份公告「用於：休市」。
--     - 取跟 App 新增休市同一把場地 advisory lock（'admin_closure:' || 場地 id），重疊檢查和寫入之間不會被 App 的新增插隊；
--       好幾個場地依 id 排序取鎖，兩個寫入同時跑也不會互相卡死。
--   權限：先檢查管理員（沒權限的人不會先看到參數錯誤，測試 46 A3）；錯誤碼 PT400 參數錯誤、PT403 權限不足、
--   PT404 找不到場地。只新增函式，不改任何資料表。
-- =====================================================================

-- ---------------------------------------------------------------------
-- admin_put_closures(p_source, p_venue_ids, p_closures) → jsonb
--   p_source：{"kind","title","publisher","url"}（只收 gov_open_data／official_site／organizer_notice，一定要有網址）
--   p_venue_ids：1–200 個場地，不能重複
--   p_closures：1–60 段 {"first_day","last_day","reason","note"}；最後一天含當天；reason 同 closure_reason；note 可以沒有
--   檢查順序：來源 → 場地代碼 → 每一段（第幾段錯就報第幾段）→ 依場地 id 取鎖 → 場地還在不在（PT404）
--   回傳：{"source_id"（沒寫任何東西時是 null）,
--          "created","unchanged","overlapping"（場地 × 段的數量）,"past"（已經過了、每個場地都沒寫的段數）,
--          "items":[{"venue_id","created","unchanged","overlaps":[第幾段,…]}]}（順序同 p_venue_ids）
-- ---------------------------------------------------------------------
create or replace function public.admin_put_closures(p_source jsonb, p_venue_ids uuid[], p_closures jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.taipei_today();
  -- 明年的最後一天
  v_latest date := pg_catalog.make_date(pg_catalog.date_part('year', public.taipei_today())::int + 1, 12, 31);
  v_bad text[];
  v_kind public.source_kind;
  v_title text;
  v_publisher text;
  v_url text;
  v_nv int;
  v_np int;
  v_i int;
  v_k int;
  e jsonb;
  v_first date;
  v_last date;
  v_reason text;
  v_note text;
  v_during daterange;
  v_clash int;
  v_periods daterange[] := '{}';
  v_reasons public.closure_reason[] := '{}';
  v_notes text[] := '{}';
  v_lock uuid;
  v_have daterange;
  v_source uuid;
  v_new int;
  v_same int;
  v_overlaps int[];
  v_created int := 0;
  v_unchanged int := 0;
  v_overlapping int := 0;
  v_past int := 0;
  v_items jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;

  -- 來源（規則同 admin_put_recruitments） ---------------------------------
  if p_source is null or pg_catalog.jsonb_typeof(p_source) <> 'object' then
    raise exception '缺少資料來源' using errcode = 'PT400';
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
            end;
  if v_kind is null then
    raise exception '休市的來源只能是政府開放資料、官方網站，或管理／主辦單位公告' using errcode = 'PT400';
  end if;
  v_title := private.trim_ws(p_source ->> 'title');
  if v_title is null then
    raise exception '請填公告名稱（例：116年公有市場休市日）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_title) > 200 or v_title ~ '[[:cntrl:]]' then
    raise exception '公告名稱不能超過 200 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  v_publisher := private.trim_ws(p_source ->> 'publisher');
  if v_publisher is not null and (pg_catalog.char_length(v_publisher) > 100 or v_publisher ~ '[[:cntrl:]]') then
    raise exception '發布單位不能超過 100 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;
  if v_kind = 'gov_open_data' and v_publisher is null then
    raise exception '政府開放資料要填發布機關（會寫在場地頁的出處）' using errcode = 'PT400';
  end if;
  v_url := private.trim_ws(p_source ->> 'url');
  if v_url is null then
    raise exception '休市一定要附公告的網址' using errcode = 'PT400';
  end if;
  if not private.is_safe_https_url(v_url) then
    raise exception '網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;

  -- 場地代碼 --------------------------------------------------------------
  v_nv := coalesce(pg_catalog.cardinality(p_venue_ids), 0);
  if v_nv < 1 or v_nv > 200 or pg_catalog.array_ndims(p_venue_ids) <> 1 then
    raise exception '一次寫 1–200 個場地的休市（收到 % 個）', v_nv using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.unnest(p_venue_ids) as x where x is null) then
    raise exception '場地代碼不能是空的' using errcode = 'PT400';
  end if;
  if (select pg_catalog.count(distinct x) from pg_catalog.unnest(p_venue_ids) as x) <> v_nv then
    raise exception '同一個場地在這次寫入出現兩次' using errcode = 'PT400';
  end if;

  -- 每一段：全部先檢查（有一段不對就整批不寫） -------------------------------
  if p_closures is null or pg_catalog.jsonb_typeof(p_closures) <> 'array' then
    raise exception '缺少休市日（要是陣列）' using errcode = 'PT400';
  end if;
  v_np := pg_catalog.jsonb_array_length(p_closures);
  if v_np < 1 or v_np > 60 then
    raise exception '一次寫 1–60 段休市（收到 % 段）', v_np using errcode = 'PT400';
  end if;
  for v_i in 1 .. v_np loop
    e := p_closures -> (v_i - 1);
    if pg_catalog.jsonb_typeof(e) is distinct from 'object' then
      raise exception '第 % 段休市要是物件', v_i using errcode = 'PT400';
    end if;
    select pg_catalog.array_agg(k order by k) into v_bad
    from pg_catalog.jsonb_object_keys(e) as k
    where k not in ('first_day', 'last_day', 'reason', 'note');
    if v_bad is not null then
      raise exception '第 % 段休市不收這些欄位：%', v_i, pg_catalog.left(pg_catalog.array_to_string(v_bad, ', '), 200)
        using errcode = 'PT400';
    end if;

    -- 期間
    v_first := private.parse_taipei_date(e -> 'first_day', pg_catalog.format('第 %s 段休市的第一天', v_i));
    if v_first is null then
      raise exception '第 % 段休市要寫第一天', v_i using errcode = 'PT400';
    end if;
    v_last := private.parse_taipei_date(e -> 'last_day', pg_catalog.format('第 %s 段休市的最後一天', v_i));
    if v_last is null then
      raise exception '第 % 段休市要寫最後一天（不知道哪天恢復的不要用寫入包寫）', v_i using errcode = 'PT400';
    end if;
    if v_last < v_first then
      raise exception '第 % 段休市的最後一天不能早於第一天', v_i using errcode = 'PT400';
    end if;
    if v_last > v_latest then
      raise exception '第 % 段休市的日期（%）在明年以後，請確認年份', v_i, pg_catalog.to_char(v_last, 'YYYY/MM/DD')
        using errcode = 'PT400';
    end if;
    if v_last - v_first + 1 > 366 then
      raise exception '第 % 段休市的日期超過一年：場地長期不開不是休市', v_i using errcode = 'PT400';
    end if;
    v_during := pg_catalog.daterange(v_first, v_last + 1, '[)');
    select x.n into v_clash
    from pg_catalog.unnest(v_periods) with ordinality as x(during, n)
    where x.during && v_during
    order by x.n limit 1;
    if v_clash is not null then
      raise exception '第 % 段休市的日期和第 % 段重疊', v_i, v_clash using errcode = 'PT400';
    end if;

    -- 原因（一定要寫、不預設）、公開說明（可以沒有）
    if pg_catalog.jsonb_typeof(e -> 'reason') is distinct from 'string' then
      raise exception '第 % 段休市要寫原因', v_i using errcode = 'PT400';
    end if;
    v_reason := e ->> 'reason';
    if v_reason <> all (pg_catalog.enum_range(null::public.closure_reason)::text[]) then
      raise exception '第 % 段休市的原因不認得：%', v_i, pg_catalog.left(v_reason, 40) using errcode = 'PT400';
    end if;
    if pg_catalog.jsonb_typeof(e -> 'note') not in ('string', 'null') then
      raise exception '第 % 段休市的公開說明必須是文字', v_i using errcode = 'PT400';
    end if;
    v_note := private.trim_ws(e ->> 'note');
    if pg_catalog.char_length(v_note) > 200 then
      raise exception '第 % 段休市的公開說明最多 200 字', v_i using errcode = 'PT400';
    end if;

    v_periods := pg_catalog.array_append(v_periods, v_during);
    v_reasons := pg_catalog.array_append(v_reasons, v_reason::public.closure_reason);
    v_notes := pg_catalog.array_append(v_notes, v_note);
    if v_last < v_today then
      v_past := v_past + 1;
    end if;
  end loop;

  -- 依場地 id 排序取鎖（和 App 的新增休市同一把），再確認場地還在 ----------------
  for v_lock in select x from pg_catalog.unnest(p_venue_ids) as x order by x loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_closure:' || v_lock::text, 0));
  end loop;
  for v_i in 1 .. v_nv loop
    if not exists (select 1 from public.venues v
                   where v.id = p_venue_ids[v_i] and v.deleted_at is null and v.status <> 'merged') then
      raise exception '第 % 個場地找不到（可能已刪除或合併）', v_i using errcode = 'PT404';
    end if;
  end loop;

  -- 寫入：每個場地 × 每一段 -------------------------------------------------
  for v_i in 1 .. v_nv loop
    v_new := 0;
    v_same := 0;
    v_overlaps := '{}';
    for v_k in 1 .. v_np loop
      continue when pg_catalog.upper(v_periods[v_k]) <= v_today;   -- 已經過了
      -- 這個場地還沒結束的休市裡，和這一段重疊的（有完全一樣的就先挑那一段）
      select c.during into v_have
      from public.venue_closures c
      where c.venue_id = p_venue_ids[v_i]
        and c.during && v_periods[v_k]
        and (pg_catalog.upper_inf(c.during) or pg_catalog.upper(c.during) > v_today)
      order by (c.during = v_periods[v_k]) desc, c.during
      limit 1;
      if v_have = v_periods[v_k] then
        v_same := v_same + 1;
      elsif v_have is not null then
        v_overlaps := v_overlaps || v_k;
      else
        if v_source is null then
          insert into public.data_sources (kind, title, publisher, url, license, attribution_text, may_redistribute, retrieved_at)
          values (
            v_kind, v_title, v_publisher, v_url,
            case when v_kind = 'gov_open_data' then 'ogdl_tw_v1'::public.source_license else 'fact_only'::public.source_license end,
            case when v_kind = 'gov_open_data'
                 then pg_catalog.format('%s「%s」，依政府資料開放授權條款第1版提供', v_publisher, v_title) end,
            v_kind = 'gov_open_data',
            pg_catalog.now())
          returning id into v_source;
        end if;
        insert into public.venue_closures (venue_id, during, reason, note, source_id)
        values (p_venue_ids[v_i], v_periods[v_k], v_reasons[v_k], v_notes[v_k], v_source);
        v_new := v_new + 1;
      end if;
    end loop;
    v_created := v_created + v_new;
    v_unchanged := v_unchanged + v_same;
    v_overlapping := v_overlapping + pg_catalog.cardinality(v_overlaps);
    v_items := v_items || pg_catalog.jsonb_build_object(
      'venue_id', p_venue_ids[v_i], 'created', v_new, 'unchanged', v_same, 'overlaps', pg_catalog.to_jsonb(v_overlaps));
  end loop;

  return pg_catalog.jsonb_build_object(
    'source_id', v_source, 'created', v_created, 'unchanged', v_unchanged, 'overlapping', v_overlapping, 'past', v_past,
    'items', v_items);
end
$$;
comment on function public.admin_put_closures(jsonb, uuid[], jsonb) is
  '寫入包寫休市：同一份公告的同一組休市日寫到多個場地（管理員＋aal2；已經有的、過了的不寫，和現有休市重疊的不寫並回報；'
  'ADR-0017 補充四十一）';

revoke all on function public.admin_put_closures(jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.admin_put_closures(jsonb, uuid[], jsonb) to authenticated, service_role;
