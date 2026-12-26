-- =====================================================================
-- 攤販人生 — 20261226000009 攤位費、營業時段可以用新聞報導當出處（#319，ADR-0017 補充四十三）
--
--   為什麼要：很多公有市場的租金，公所網站上沒有寫，只有新聞報導引用公所的說法
--   （例：中央社 2025-10-30「花蓮市公所市場管理所統計…使用費…每月約新台幣2000多元至4000多元不等」）。
--   匯入的來源以前只有政府開放資料、管理或主辦單位提供、官方網站、自己整理四種：硬寫成「官方網站」是假的出處，
--   寫成「自己整理」場地頁看不出是哪一篇報導，所以那幾座市場的攤位費一直空著。
--
--   改什麼（只換 public.admin_start_import，其他行為與 20261203000014 相同）：
--     - kind 多收 news（新聞報導）；
--     - 只有攤位費（stall_fee_plans）、營業時段（venue_sessions）可以；場地清單（venues）不行（PT400）：
--       場地本身要有政府、管理或主辦單位的資料（ADR-0021），不能因為一篇報導提到就收；
--     - 一定要寫是哪一家媒體（publisher）、一定要附網址：場地頁的「資料來源」會寫「新聞報導」和那篇的標題，讓人點開查證；
--     - 授權照舊記 fact_only（只引用事實、不能再散布、沒有出處文字）。
--   誰會用：寫入包（Claude 直接寫入）。App 的「CSV 匯入」選單沒有這一項，行為不變。
--   匯入的資料一律「待驗證」，不會因為有報導就變成有人確認過。
--   只換函式本體，不改任何資料表、不加 enum 值（news 在 20261130000004 建立 source_kind 時就有）。
-- =====================================================================

create or replace function public.admin_start_import(p_entity_type text, p_file_name text, p_source jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_file text;
  v_bad text[];
  v_kind public.source_kind;
  v_title text;
  v_publisher text;
  v_url text;
  v_source uuid;
  v_batch uuid;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;
  if p_entity_type is null or p_entity_type not in ('venues', 'venue_sessions', 'stall_fee_plans') then
    raise exception '資料類型只能是場地、營業時段或攤位費' using errcode = 'PT400';
  end if;

  v_file := private.trim_ws(p_file_name);
  if v_file is not null and (pg_catalog.char_length(v_file) > 200 or v_file ~ '[[:cntrl:]]') then
    raise exception '檔名不能超過 200 字，也不能有換行等控制字元' using errcode = 'PT400';
  end if;

  if p_source is null or pg_catalog.jsonb_typeof(p_source) <> 'object' then
    raise exception '缺少資料來源' using errcode = 'PT400';
  end if;
  select pg_catalog.array_agg(k order by k) into v_bad
  from pg_catalog.jsonb_object_keys(p_source) as k
  where k not in ('kind', 'title', 'publisher', 'url');
  if v_bad is not null then
    raise exception '資料來源不收這些欄位：%', pg_catalog.array_to_string(v_bad, ', ') using errcode = 'PT400';
  end if;
  if exists (select 1 from pg_catalog.jsonb_each(p_source) as e
             where pg_catalog.jsonb_typeof(e.value) not in ('string', 'null')) then
    raise exception '資料來源的欄位都要是文字' using errcode = 'PT400';
  end if;

  v_kind := case p_source ->> 'kind'
              when 'gov_open_data' then 'gov_open_data'::public.source_kind
              when 'organizer_notice' then 'organizer_notice'::public.source_kind
              when 'official_site' then 'official_site'::public.source_kind
              when 'news' then 'news'::public.source_kind
              when 'other' then 'other'::public.source_kind
            end;
  if v_kind is null then
    raise exception '資料來源只能是政府開放資料、管理或主辦單位提供、官方網站、新聞報導或自己整理' using errcode = 'PT400';
  end if;
  if v_kind = 'news' and p_entity_type = 'venues' then
    raise exception '新聞報導只能當營業時段、攤位費的來源；場地清單要用政府、管理或主辦單位的資料' using errcode = 'PT400';
  end if;

  v_title := private.trim_ws(p_source ->> 'title');
  if v_title is null then
    raise exception '請填資料名稱（例：臺中市公有零售市場一覽表）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_title) > 200 or v_title ~ '[[:cntrl:]]' then
    raise exception '資料名稱不能超過 200 字，也不能有換行等控制字元' using errcode = 'PT400';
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
  if v_url is not null and not private.is_safe_https_url(v_url) then
    raise exception '網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;
  if v_kind in ('gov_open_data', 'official_site') and v_url is null then
    raise exception '政府開放資料與官方網站要附上網址' using errcode = 'PT400';
  end if;
  if v_kind = 'news' and v_url is null then
    raise exception '新聞報導要附上那一篇的網址' using errcode = 'PT400';
  end if;

  insert into public.data_sources (kind, title, publisher, url, license, attribution_text, may_redistribute, retrieved_at)
  values (
    v_kind, v_title, v_publisher, v_url,
    case when v_kind = 'gov_open_data' then 'ogdl_tw_v1'::public.source_license else 'fact_only'::public.source_license end,
    case when v_kind = 'gov_open_data'
         then pg_catalog.format('%s「%s」，依政府資料開放授權條款第1版提供', v_publisher, v_title) end,
    v_kind = 'gov_open_data',
    pg_catalog.now())
  returning id into v_source;

  insert into private.import_batches (uploaded_by, entity_type, file_name, source_id, owns_source)
  values (auth.uid(), p_entity_type, v_file, v_source, true)
  returning id into v_batch;

  return pg_catalog.jsonb_build_object(
    'batch_id', v_batch, 'source_id', v_source, 'entity_type', p_entity_type,
    'file_name', v_file, 'status', 'uploaded');
end
$$;
comment on function public.admin_start_import(text, text, jsonb) is
  '開始匯入：同一交易建立資料來源與匯入批次（管理員＋aal2）；新聞報導只能當營業時段、攤位費的來源';
