-- =====================================================================
-- 攤販人生 P1 ‧ 20261211000002：場地攤位清單（各攤營業項目／分類攤數）＋「我要賣什麼」查詢（ADR-0020）
--
--   創辦人要的是：「我要賣地瓜球，這裡有沒有人賣？賣的人多不多？還是都沒人賣？」
--   政府開放資料裡有兩種清單可以回答一部分：
--     - 逐攤營業項目（kind = items）：每一攤賣什麼。例：臺中市公有零售市場販賣商品清冊、
--       臺南市已取得許可設置夜市攤位營業項目。完整的逐攤清單才能說「清冊上沒有人賣」。
--     - 分類攤數（kind = categories）：蔬菜幾攤、水產幾攤。例：臺北市、臺南市公有零售市場攤位數。
--       分得不夠細，查「地瓜球」查不到時只能說「不知道」，不能說「沒人賣」。
--
--   資料表
--   - venue_stall_lists：一個場地、一份資料集一列（unique (venue_id, dataset_url)）。同一份資料集出新版時
--     整份換掉（刪掉舊的、新增新的），不同資料集可以並存。
--       as_of：清單的資料日期（不是我們抓下來的日期）；total_stalls：清單上有營業項目的攤數；
--       vacant_stalls：清單上標成空攤的攤數（null＝清單沒寫）；is_complete：清單是不是涵蓋整個場地。
--       來源（source_id）、驗證等級、驗證時間照其他事實表（CLAUDE.md §5、DATABASE.md §6.7）；
--       開放資料寫入時一律是「待驗證」、沒有驗證時間（ADR-0017）。
--   - venue_stall_list_items：清單上的每一種營業項目＋攤數（同一份清單裡，正規化後相同的寫法只能有一列）。
--       label_norm 是 normalize_zh(label)（台／臺、全半形、空白標點都對齊），查詢用子字串比對。
--       ⚠ normalize_zh 以後改版時，要在同一支 migration 重算：update ... set label = label（重算 stored 欄位）。
--   - 不存攤號、攤商姓名、電話（APP_SPEC：第三方不替自然人攤商建檔）；營業項目原文可能含攤名或品牌
--     （例：「蕃薯潘地瓜球」），那是清冊上公開的營業項目文字，照原文顯示、不另外建檔。
--
--   函式
--   - admin_put_stall_lists(p_source, p_lists)：管理員（aal2）寫入一份資料集的多個場地清單（寫入包用，ADR-0017）。
--       來源只收政府開放資料、官方網站、管理或主辦單位公告，而且一定要附網址（直接寫入的規則）。
--       同一個交易：全部檢查通過才寫；內容完全一樣的不寫（unchanged，也不建來源）；
--       有要寫的才建一筆 data_sources（同一次呼叫共用一筆）。
--   - get_venue_stall_lists(p_venue_id)：場地頁「攤位營業項目」區塊用（SECURITY INVOKER，RLS 決定看得到哪些）。
--   - search_stall_items(p_query, p_county_code, p_limit)：「我要賣什麼」查詢（SECURITY INVOKER）。
--       每份清單各自判斷：有符合的營業項目 → sold；完整的逐攤清單沒有符合的 → not_listed；
--       分類攤數或不完整的清單沒有符合的 → 判斷不了。每個場地由「判斷得出來的清單裡資料日期最新的一份」決定
--       （同一天的話有符合的優先、再來逐攤清單優先）；全部判斷不了 → unknown（顯示最新的一份）：
--         sold        有符合的營業項目（回符合的攤數與項目）
--         not_listed  完整的逐攤清單上沒有符合的（「清冊上沒有人賣」，不是「確定沒人賣」）
--         unknown     只有分類攤數，或逐攤清單不完整，又沒有符合的（不知道）
--       例：2018 年的清冊有地瓜球、2025 年的完整清冊沒有 → not_listed（以新的為準）；
--           2025 年的分類攤數沒有、2018 年的清冊有 → sold（分類判斷不了，往舊的看，畫面會顯示 2018）。
--       no_data：範圍內還沒有任何清單的場地數；coverage：各縣市有清單的場地數（查詢範圍以外也列）。
--       只看公開、還在營業（含暫停營業）的場地；已歇業、合併、草稿、刪除的不算。
--
--   權限：管理 RPC 先檢查管理員（沒權限的人不會先看到參數錯誤，測試 46 A3）；錯誤碼 PT400／403／404。
--   公開讀取用欄位層級授權（不含 created_by）；兩張表都有 t99_audit（測試 46 A5）。
-- =====================================================================

set local lock_timeout = '5s';

create type public.stall_list_kind as enum ('items', 'categories');
comment on type public.stall_list_kind is
  'items＝逐攤營業項目（每一攤賣什麼）；categories＝分類攤數（蔬菜幾攤、水產幾攤，分不到單一品項）';

-- ---------------------------------------------------------------------
-- venue_stall_lists
-- ---------------------------------------------------------------------
create table public.venue_stall_lists (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  source_id uuid not null references public.data_sources (id),
  -- 資料集本身的網址（同一份資料集出新版時用來找舊的）；表上只擋最基本的，完整規則在 RPC（private.is_safe_https_url）
  --   不在 CHECK 呼叫 private 函式：管理員直接寫表時沒有 private 的執行權限，CHECK 會變成權限錯誤
  dataset_url text not null check (dataset_url ~ '^https://' and char_length(dataset_url) <= 2048),
  kind public.stall_list_kind not null,
  is_complete boolean not null,
  as_of date not null check (as_of >= date '2000-01-01'),
  total_stalls integer not null check (total_stalls between 1 and 5000),
  vacant_stalls integer check (vacant_stalls between 0 and 5000),
  verification_level public.verification_level not null default 'unverified',
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  constraint venue_stall_lists_venue_dataset_key unique (venue_id, dataset_url)
);
alter table public.venue_stall_lists enable row level security;
comment on table public.venue_stall_lists is
  '場地攤位清單（一個場地、一份資料集一列）：逐攤營業項目或分類攤數，附資料日期與來源（ADR-0020）';
comment on column public.venue_stall_lists.as_of is '清單的資料日期（資料集標示的日期，不是抓取日期）';
comment on column public.venue_stall_lists.total_stalls is '清單上有營業項目的攤數（逐攤清單＝各項攤數加總；分類攤數＝總計）';
comment on column public.venue_stall_lists.vacant_stalls is '清單上標成空攤的攤數；null＝清單沒有寫';
comment on column public.venue_stall_lists.is_complete is
  'true＝清單涵蓋整個場地（逐攤清單才能據此說「清冊上沒有人賣」）；false＝只是部分或舉例';

create index venue_stall_lists_source_idx on public.venue_stall_lists (source_id);

create trigger t99_audit
  after insert or update or delete on public.venue_stall_lists
  for each row execute function private.tg_audit();

create policy venue_stall_lists_select_public on public.venue_stall_lists
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.venues v
      where v.id = venue_stall_lists.venue_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy venue_stall_lists_admin_all on public.venue_stall_lists
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- venue_stall_list_items
-- ---------------------------------------------------------------------
create table public.venue_stall_list_items (
  list_id uuid not null references public.venue_stall_lists (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40 and label !~ '[[:cntrl:]]'),
  label_norm text generated always as (public.normalize_zh(label)) stored,
  stall_count integer not null check (stall_count between 1 and 5000),
  primary key (list_id, label),
  constraint venue_stall_list_items_norm_key unique (list_id, label_norm),
  constraint venue_stall_list_items_norm_chk check (label_norm <> '')
);
alter table public.venue_stall_list_items enable row level security;
comment on table public.venue_stall_list_items is '攤位清單上的營業項目（或分類）與攤數（ADR-0020）';
comment on column public.venue_stall_list_items.label is '清單上的原文（去頭尾空白）；可能含攤名或品牌，照原文顯示';
comment on column public.venue_stall_list_items.label_norm is
  'normalize_zh(label)：查詢用子字串比對；normalize_zh 改版時要重算（update ... set label = label）';

create trigger t99_audit
  after insert or update or delete on public.venue_stall_list_items
  for each row execute function private.tg_audit();

create policy venue_stall_list_items_select_public on public.venue_stall_list_items
  for select to anon, authenticated
  using (
    exists (
      select 1
      from public.venue_stall_lists l
      join public.venues v on v.id = l.venue_id
      where l.id = venue_stall_list_items.list_id and v.deleted_at is null and v.status <> 'draft'
    )
  );

create policy venue_stall_list_items_admin_all on public.venue_stall_list_items
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- 授權（20261130000012 的規則：Supabase 會把新表的 ALL 給 anon／authenticated，先收回再逐一授權）
-- ---------------------------------------------------------------------
revoke all on table public.venue_stall_lists, public.venue_stall_list_items from anon, authenticated;

grant select (
  id, venue_id, source_id, dataset_url, kind, is_complete, as_of, total_stalls, vacant_stalls,
  verification_level, verified_at, created_at
) on public.venue_stall_lists to anon, authenticated;                 -- 不含 created_by
grant select on public.venue_stall_list_items to anon, authenticated;  -- 沒有內部欄位

-- 管理員可直接編輯（RLS 只放行 is_admin()）；平常經 admin_put_stall_lists
grant insert, update, delete on public.venue_stall_lists, public.venue_stall_list_items to authenticated;

-- ---------------------------------------------------------------------
-- admin_put_stall_lists(p_source, p_lists) → jsonb
--   p_source：{"kind","title","publisher","url"}（規則同 admin_start_import，但只收 gov_open_data／official_site／
--             organizer_notice，而且一定要有網址：直接寫入只收找得到出處的資料）
--   p_lists：1–200 個 {"venue_id","kind","is_complete","as_of","total_stalls","vacant_stalls","items"}
--     items：1–1000 個 ["營業項目", 攤數]；營業項目去頭尾空白後 1–40 字、不能有控制字元、正規化後不能是空的、
--            同一份清單裡正規化後不能重複；攤數 1–5000 的整數。
--     total_stalls：逐攤清單要等於各項攤數加總；分類攤數要 ≥ 加總（有些攤沒有分類）。
--     vacant_stalls：沒有就不給（或 null）；0–5000。
--     as_of：'YYYY-MM-DD'，不能是未來的日期。
--   回傳：{"source_id"（沒寫任何東西時是 null）,"created","replaced","unchanged",
--          "lists":[{"venue_id","action","list_id"}]}（順序同 p_lists）
-- ---------------------------------------------------------------------
create or replace function public.admin_put_stall_lists(p_source jsonb, p_lists jsonb)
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
  v_n int;
  v_i int;
  e jsonb;
  v_label text;
  v_venue uuid;
  v_venues uuid[] := '{}';
  v_list_kind public.stall_list_kind;
  v_complete boolean;
  v_as_of date;
  v_total int;
  v_vacant int;
  v_items jsonb;
  v_m int;
  v_pos bigint;
  v_txt text;
  v_sum bigint;
  v_norm_items jsonb;
  v_norm jsonb[] := '{}';
  v_existing uuid[] := '{}';
  v_action text[] := '{}';
  v_old record;
  v_source uuid;
  v_new uuid;
  v_out jsonb := '[]'::jsonb;
  v_created int := 0;
  v_replaced int := 0;
  v_unchanged int := 0;
begin
  if not public.is_admin() then
    raise exception '需要管理員權限（並完成兩步驟驗證）' using errcode = 'PT403';
  end if;

  -- 來源 -------------------------------------------------------------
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
    raise exception '攤位清單的來源只能是政府開放資料、官方網站，或管理／主辦單位公告' using errcode = 'PT400';
  end if;
  v_title := private.trim_ws(p_source ->> 'title');
  if v_title is null then
    raise exception '請填資料名稱（例：臺中市公有零售市場販賣商品清冊）' using errcode = 'PT400';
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
  v_url := private.trim_ws(p_source ->> 'url');
  if v_url is null then
    raise exception '攤位清單一定要附資料的網址' using errcode = 'PT400';
  end if;
  if not private.is_safe_https_url(v_url) then
    raise exception '網址要以 https:// 開頭、不能有空白或帳號密碼，且不超過 2048 字' using errcode = 'PT400';
  end if;

  -- 清單：全部先檢查（有一筆不對就整批不寫） ---------------------------
  if p_lists is null or pg_catalog.jsonb_typeof(p_lists) <> 'array' then
    raise exception '缺少攤位清單（要是陣列）' using errcode = 'PT400';
  end if;
  v_n := pg_catalog.jsonb_array_length(p_lists);
  if v_n < 1 or v_n > 200 then
    raise exception '一次寫 1–200 個場地的攤位清單（收到 % 個）', v_n using errcode = 'PT400';
  end if;

  -- 同一份資料集同時只有一個寫入（「內容一樣就不寫」的判斷和寫入之間不會被插隊）
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_put_stall_lists', 0));

  for v_i in 0 .. v_n - 1 loop
    e := p_lists -> v_i;
    if pg_catalog.jsonb_typeof(e) is distinct from 'object' then
      raise exception '第 % 筆清單要是物件', v_i + 1 using errcode = 'PT400';
    end if;
    select pg_catalog.array_agg(k order by k) into v_bad
    from pg_catalog.jsonb_object_keys(e) as k
    where k not in ('venue_id', 'kind', 'is_complete', 'as_of', 'total_stalls', 'vacant_stalls', 'items');
    if v_bad is not null then
      raise exception '第 % 筆清單不收這些欄位：%', v_i + 1, pg_catalog.array_to_string(v_bad, ', ')
        using errcode = 'PT400';
    end if;

    -- 場地
    if pg_catalog.jsonb_typeof(e -> 'venue_id') is distinct from 'string'
       or (e ->> 'venue_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception '第 % 筆清單的場地代碼不對', v_i + 1 using errcode = 'PT400';
    end if;
    v_venue := (e ->> 'venue_id')::uuid;
    if not exists (select 1 from public.venues v
                   where v.id = v_venue and v.deleted_at is null and v.status <> 'merged') then
      raise exception '第 % 筆清單：找不到場地（可能已刪除或合併）', v_i + 1 using errcode = 'PT404';
    end if;
    if v_venue = any (v_venues) then
      raise exception '第 % 筆清單：同一個場地在這次寫入出現兩次', v_i + 1 using errcode = 'PT400';
    end if;
    v_venues := v_venues || v_venue;

    -- 種類、完整、日期
    v_list_kind := case e ->> 'kind'
                     when 'items' then 'items'::public.stall_list_kind
                     when 'categories' then 'categories'::public.stall_list_kind
                   end;
    if v_list_kind is null or pg_catalog.jsonb_typeof(e -> 'kind') <> 'string' then
      raise exception '第 % 筆清單的種類只能是逐攤營業項目（items）或分類攤數（categories）', v_i + 1
        using errcode = 'PT400';
    end if;
    if pg_catalog.jsonb_typeof(e -> 'is_complete') is distinct from 'boolean' then
      raise exception '第 % 筆清單要寫明是不是涵蓋整個場地（is_complete：true／false）', v_i + 1
        using errcode = 'PT400';
    end if;
    v_complete := (e -> 'is_complete')::boolean;
    v_as_of := private.parse_taipei_date(e -> 'as_of', pg_catalog.format('第 %s 筆清單的資料日期', v_i + 1));
    if v_as_of is null then
      raise exception '第 % 筆清單要有資料日期', v_i + 1 using errcode = 'PT400';
    end if;
    if v_as_of > public.taipei_today() then
      raise exception '第 % 筆清單的資料日期不能是未來的日期', v_i + 1 using errcode = 'PT400';
    end if;

    -- 攤數
    if pg_catalog.jsonb_typeof(e -> 'total_stalls') is distinct from 'number'
       or (e ->> 'total_stalls') !~ '^[0-9]{1,4}$'
       or (e ->> 'total_stalls')::int not between 1 and 5000 then
      raise exception '第 % 筆清單的總攤數要是 1–5000 的整數', v_i + 1 using errcode = 'PT400';
    end if;
    v_total := (e ->> 'total_stalls')::int;
    v_vacant := null;
    if pg_catalog.jsonb_typeof(e -> 'vacant_stalls') is not null and pg_catalog.jsonb_typeof(e -> 'vacant_stalls') <> 'null' then
      if pg_catalog.jsonb_typeof(e -> 'vacant_stalls') <> 'number'
         or (e ->> 'vacant_stalls') !~ '^[0-9]{1,4}$'
         or (e ->> 'vacant_stalls')::int > 5000 then
        raise exception '第 % 筆清單的空攤數要是 0–5000 的整數', v_i + 1 using errcode = 'PT400';
      end if;
      v_vacant := (e ->> 'vacant_stalls')::int;
    end if;

    -- 營業項目
    v_items := e -> 'items';
    if pg_catalog.jsonb_typeof(v_items) is distinct from 'array' then
      raise exception '第 % 筆清單沒有營業項目（items 要是陣列）', v_i + 1 using errcode = 'PT400';
    end if;
    v_m := pg_catalog.jsonb_array_length(v_items);
    if v_m < 1 or v_m > 1000 then
      raise exception '第 % 筆清單的營業項目要 1–1000 種（收到 % 種）', v_i + 1, v_m using errcode = 'PT400';
    end if;
    -- 每一項都要是 ["營業項目", 攤數]。用 CASE 依序檢查：前一關沒過就不會做後面的取長度、轉整數
    --（OR／AND 的順序不保證；CASE 的分支連規劃時的常數折疊都會照順序跳過）
    select x.o into v_pos
    from pg_catalog.jsonb_array_elements(v_items) with ordinality as x(v, o)
    where case when pg_catalog.jsonb_typeof(x.v) <> 'array' then true
               when pg_catalog.jsonb_array_length(x.v) <> 2 then true
               when pg_catalog.jsonb_typeof(x.v -> 0) <> 'string' then true
               when pg_catalog.jsonb_typeof(x.v -> 1) <> 'number' then true
               when (x.v ->> 1) !~ '^[0-9]{1,4}$' then true
               else (x.v ->> 1)::int not between 1 and 5000 end
    order by x.o
    limit 1;
    if found then
      raise exception '第 % 筆清單的第 % 個營業項目要寫成 ["營業項目", 攤數]，攤數是 1–5000 的整數', v_i + 1, v_pos
        using errcode = 'PT400';
    end if;
    -- 文字：去頭尾空白（含全形）後 1–40 字、沒有控制字元、正規化後不是空的
    --（超長的字先擋掉，才不會把幾萬字丟給 normalize_zh）
    select x.o, x.v ->> 0 into v_pos, v_txt
    from pg_catalog.jsonb_array_elements(v_items) with ordinality as x(v, o)
    where case when private.trim_ws(x.v ->> 0) is null then true
               when pg_catalog.char_length(private.trim_ws(x.v ->> 0)) > 40 then true
               when private.trim_ws(x.v ->> 0) ~ '[[:cntrl:]]' then true
               else public.normalize_zh(private.trim_ws(x.v ->> 0)) = '' end
    order by x.o
    limit 1;
    if found then
      raise exception '第 % 筆清單的第 % 個營業項目要 1–40 字、不能只有標點或換行：「%」', v_i + 1, v_pos,
        pg_catalog.left(coalesce(v_txt, ''), 50) using errcode = 'PT400';
    end if;
    -- 正規化後重複（例：「台式香腸」和「臺式 香腸」）
    select pg_catalog.min(private.trim_ws(x.v ->> 0)) into v_label
    from pg_catalog.jsonb_array_elements(v_items) as x(v)
    group by public.normalize_zh(private.trim_ws(x.v ->> 0))
    having pg_catalog.count(*) > 1
    limit 1;
    if v_label is not null then
      raise exception '第 % 筆清單的營業項目重複了（寫法只差空白、標點或台／臺）：「%」', v_i + 1, v_label
        using errcode = 'PT400';
    end if;

    select pg_catalog.sum((x.v ->> 1)::int),
           pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(private.trim_ws(x.v ->> 0), (x.v ->> 1)::int)
                                order by private.trim_ws(x.v ->> 0) collate "C")
      into v_sum, v_norm_items
    from pg_catalog.jsonb_array_elements(v_items) as x(v);
    if v_list_kind = 'items' and v_sum <> v_total then
      raise exception '第 % 筆清單是逐攤營業項目：總攤數（%）要等於各項攤數加總（%）', v_i + 1, v_total, v_sum
        using errcode = 'PT400';
    end if;
    if v_list_kind = 'categories' and v_sum > v_total then
      raise exception '第 % 筆清單的各分類攤數加總（%）比總攤數（%）多', v_i + 1, v_sum, v_total
        using errcode = 'PT400';
    end if;

    -- 跟現有的同一份資料集比：內容完全一樣就不寫
    select l.id, l.kind, l.is_complete, l.as_of, l.total_stalls, l.vacant_stalls,
           (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(i.label, i.stall_count) order by i.label collate "C")
              from public.venue_stall_list_items i where i.list_id = l.id) as items
      into v_old
    from public.venue_stall_lists l
    where l.venue_id = v_venue and l.dataset_url = v_url;

    v_norm := pg_catalog.array_append(v_norm, pg_catalog.jsonb_build_object(
      'venue_id', v_venue, 'kind', v_list_kind, 'is_complete', v_complete, 'as_of', v_as_of,
      'total_stalls', v_total, 'vacant_stalls', v_vacant, 'items', v_norm_items));
    v_existing := pg_catalog.array_append(v_existing, v_old.id);
    v_action := pg_catalog.array_append(v_action,
      case when v_old.id is null then 'created'
           when v_old.kind = v_list_kind and v_old.is_complete = v_complete and v_old.as_of = v_as_of
                and v_old.total_stalls = v_total and v_old.vacant_stalls is not distinct from v_vacant
                and v_old.items is not distinct from v_norm_items then 'unchanged'
           else 'replaced' end);
  end loop;

  -- 寫入 ----------------------------------------------------------------
  if 'created' = any (v_action) or 'replaced' = any (v_action) then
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

  for v_i in 1 .. v_n loop
    e := v_norm[v_i];
    if v_action[v_i] = 'unchanged' then
      v_unchanged := v_unchanged + 1;
      v_out := v_out || pg_catalog.jsonb_build_object(
        'venue_id', e ->> 'venue_id', 'action', 'unchanged', 'list_id', v_existing[v_i]);
      continue;
    end if;
    if v_action[v_i] = 'replaced' then
      delete from public.venue_stall_lists where id = v_existing[v_i];   -- 營業項目跟著刪（on delete cascade，有稽核）
      v_replaced := v_replaced + 1;
    else
      v_created := v_created + 1;
    end if;
    insert into public.venue_stall_lists
      (venue_id, source_id, dataset_url, kind, is_complete, as_of, total_stalls, vacant_stalls,
       verification_level, verified_at)
    values ((e ->> 'venue_id')::uuid, v_source, v_url, (e ->> 'kind')::public.stall_list_kind,
            (e ->> 'is_complete')::boolean, (e ->> 'as_of')::date, (e ->> 'total_stalls')::int,
            (e ->> 'vacant_stalls')::int, 'unverified', null)
    returning id into v_new;
    insert into public.venue_stall_list_items (list_id, label, stall_count)
    select v_new, x.v ->> 0, (x.v ->> 1)::int
    from pg_catalog.jsonb_array_elements(e -> 'items') as x(v);
    v_out := v_out || pg_catalog.jsonb_build_object(
      'venue_id', e ->> 'venue_id', 'action', v_action[v_i], 'list_id', v_new);
  end loop;

  return pg_catalog.jsonb_build_object(
    'source_id', v_source, 'created', v_created, 'replaced', v_replaced, 'unchanged', v_unchanged,
    'lists', v_out);
end
$$;
comment on function public.admin_put_stall_lists(jsonb, jsonb) is
  '寫入一份資料集的場地攤位清單（管理員＋aal2；同一份資料集新版整份換掉、內容一樣不寫；ADR-0020）';

revoke all on function public.admin_put_stall_lists(jsonb, jsonb) from public, anon;
grant execute on function public.admin_put_stall_lists(jsonb, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- get_venue_stall_lists(p_venue_id) → jsonb 陣列（場地頁）
--   [{"id","kind","is_complete","as_of","total_stalls","vacant_stalls","verification_level","verified_at",
--     "dataset_url","source":{"title","publisher","url","license","attribution_text","retrieved_at"},
--     "items":[{"label","stall_count"}]}]
--   排序：逐攤清單在前、資料日期新的在前；營業項目依攤數多到少、同數依字碼。
--   SECURITY INVOKER：公開讀者只看得到公開場地的清單（RLS）；用到的欄位都在欄位層級授權裡。
-- ---------------------------------------------------------------------
create or replace function public.get_venue_stall_lists(p_venue_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(x.doc order by x.kind_order, x.as_of desc, x.id), '[]'::jsonb)
  from (
    select l.id, l.as_of,
           case l.kind when 'items' then 0 else 1 end as kind_order,
           pg_catalog.jsonb_build_object(
             'id', l.id, 'kind', l.kind, 'is_complete', l.is_complete, 'as_of', l.as_of,
             'total_stalls', l.total_stalls, 'vacant_stalls', l.vacant_stalls,
             'verification_level', l.verification_level, 'verified_at', l.verified_at,
             'dataset_url', l.dataset_url,
             'source', case when ds.id is null then null else pg_catalog.jsonb_build_object(
               'title', ds.title, 'publisher', ds.publisher, 'url', ds.url, 'license', ds.license,
               'attribution_text', ds.attribution_text, 'retrieved_at', ds.retrieved_at) end,
             'items', coalesce((
               select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label', i.label, 'stall_count', i.stall_count)
                                           order by i.stall_count desc, i.label collate "C")
               from public.venue_stall_list_items i
               where i.list_id = l.id), '[]'::jsonb)) as doc
    from public.venue_stall_lists l
    left join public.data_sources ds on ds.id = l.source_id
    where l.venue_id = p_venue_id
  ) as x
$$;
comment on function public.get_venue_stall_lists(uuid) is '場地頁「攤位營業項目」：這個場地的攤位清單與營業項目（ADR-0020）';

revoke all on function public.get_venue_stall_lists(uuid) from public;
grant execute on function public.get_venue_stall_lists(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- search_stall_items(p_query, p_county_code, p_limit) → jsonb
--   {"sold":{"total","venues":[…]},"not_listed":{"total","venues":[…]},"unknown":{"total","venues":[…]},
--    "no_data":n,"coverage":[{"county_code","venues"}]}
--   venues 的每一筆：{"venue_id","short_id","name","district_code","status",
--                     "list":{"kind","is_complete","as_of","total_stalls","vacant_stalls"},
--                     "matched_stalls","matched_items":[{"label","stall_count"}]}
--   排序：sold 依符合的攤數多到少；not_listed 依總攤數多到少（大市場沒人賣比較有參考價值）；unknown 依名稱；
--         同值依名稱字碼、id（固定順序）。每組最多 p_limit 筆，total 是全部的數量。
--   p_query：原文 ≤ 100 字、正規化後 1–40 字（營業項目最長 40 字，更長的不可能比對到）；
--   p_county_code：null＝全國，否則 5 碼縣市代碼；p_limit：1–50。
--   SECURITY INVOKER：RLS 照樣過濾；這裡另外只取公開、還在營業（含暫停營業）的場地。
-- ---------------------------------------------------------------------
create or replace function public.search_stall_items(
  p_query text,
  p_county_code text default null,
  p_limit integer default 30
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_norm text;
begin
  if p_query is null or pg_catalog.char_length(p_query) > 100 then
    raise exception '要查的營業項目請寫 1–100 字' using errcode = 'PT400';
  end if;
  v_norm := public.normalize_zh(p_query);
  if v_norm = '' then
    raise exception '請輸入要查的營業項目（例：地瓜球）' using errcode = 'PT400';
  end if;
  if pg_catalog.char_length(v_norm) > 40 then
    raise exception '營業項目最長 40 字，請寫短一點（例：地瓜球）' using errcode = 'PT400';
  end if;
  if p_county_code is not null
     and (p_county_code !~ '^[0-9]{5}$' or not exists (select 1 from public.counties c where c.code = p_county_code)) then
    raise exception '縣市代碼不對' using errcode = 'PT400';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception '每組一次列 1–50 個場地' using errcode = 'PT400';
  end if;

  return (
    with cand as (
      select v.id, v.short_id, v.name, v.district_code, v.status
      from public.venues v
      where v.deleted_at is null
        and v.status in ('published', 'temporarily_closed')
        and (p_county_code is null or pg_catalog.left(v.district_code, 5) = p_county_code)
    ),
    lst as (
      select l.id, l.venue_id, l.kind, l.is_complete, l.as_of, l.total_stalls, l.vacant_stalls
      from public.venue_stall_lists l
      where l.venue_id in (select c.id from cand c)
    ),
    hit as (
      select i.list_id,
             pg_catalog.sum(i.stall_count)::integer as matched_stalls,
             pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label', i.label, 'stall_count', i.stall_count)
                                  order by i.stall_count desc, i.label collate "C") as matched_items
      from public.venue_stall_list_items i
      where i.list_id in (select l.id from lst l)
        and pg_catalog.strpos(i.label_norm, v_norm) > 0
      group by i.list_id
    ),
    -- 每份清單各自判斷（null＝這份判斷不了：分類攤數或不完整的清單又沒有符合的）
    eval as (
      select l.*, h.matched_stalls, h.matched_items,
             case when h.list_id is not null then 'sold'
                  when l.kind = 'items' and l.is_complete then 'not_listed' end as verdict
      from lst l
      left join hit h on h.list_id = l.id
    ),
    -- 每個場地挑一份：判斷得出來的優先、資料日期新的優先、同一天有符合的優先、再來逐攤清單優先
    pick as (
      select distinct on (e.venue_id) e.*
      from eval e
      order by e.venue_id, (e.verdict is not null) desc, e.as_of desc, (e.verdict = 'sold') desc,
               (e.kind = 'items') desc, e.id
    ),
    judged as (
      select c.id, c.name, p.total_stalls, coalesce(p.matched_stalls, 0) as matched_stalls,
             coalesce(p.verdict, 'unknown') as verdict,
             pg_catalog.jsonb_build_object(
               'venue_id', c.id, 'short_id', c.short_id, 'name', c.name, 'district_code', c.district_code,
               'status', c.status,
               'list', pg_catalog.jsonb_build_object(
                 'kind', p.kind, 'is_complete', p.is_complete, 'as_of', p.as_of,
                 'total_stalls', p.total_stalls, 'vacant_stalls', p.vacant_stalls),
               'matched_stalls', coalesce(p.matched_stalls, 0),
               'matched_items', coalesce(p.matched_items, '[]'::jsonb)) as item
      from pick p
      join cand c on c.id = p.venue_id
    )
    select pg_catalog.jsonb_build_object(
      'sold', pg_catalog.jsonb_build_object(
        'total', (select pg_catalog.count(*) from judged j where j.verdict = 'sold'),
        'venues', coalesce((
          select pg_catalog.jsonb_agg(x.item order by x.matched_stalls desc, x.name collate "C", x.id)
          from (select j.item, j.matched_stalls, j.name, j.id from judged j where j.verdict = 'sold'
                order by j.matched_stalls desc, j.name collate "C", j.id limit p_limit) as x), '[]'::jsonb)),
      'not_listed', pg_catalog.jsonb_build_object(
        'total', (select pg_catalog.count(*) from judged j where j.verdict = 'not_listed'),
        'venues', coalesce((
          select pg_catalog.jsonb_agg(x.item order by x.total_stalls desc, x.name collate "C", x.id)
          from (select j.item, j.total_stalls, j.name, j.id from judged j where j.verdict = 'not_listed'
                order by j.total_stalls desc, j.name collate "C", j.id limit p_limit) as x), '[]'::jsonb)),
      'unknown', pg_catalog.jsonb_build_object(
        'total', (select pg_catalog.count(*) from judged j where j.verdict = 'unknown'),
        'venues', coalesce((
          select pg_catalog.jsonb_agg(x.item order by x.name collate "C", x.id)
          from (select j.item, j.name, j.id from judged j where j.verdict = 'unknown'
                order by j.name collate "C", j.id limit p_limit) as x), '[]'::jsonb)),
      'no_data', (select pg_catalog.count(*) from cand c where not exists (select 1 from lst l where l.venue_id = c.id)),
      'coverage', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('county_code', k.county_code, 'venues', k.n)
                                    order by k.county_code)
        from (select pg_catalog.left(v.district_code, 5) as county_code, pg_catalog.count(distinct v.id) as n
              from public.venues v
              join public.venue_stall_lists l on l.venue_id = v.id
              where v.deleted_at is null and v.status in ('published', 'temporarily_closed')
                and v.district_code is not null
              group by 1) as k), '[]'::jsonb))
  );
end
$$;
comment on function public.search_stall_items(text, text, integer) is
  '「我要賣什麼」：依攤位清單分成有人賣／清冊上沒有／不知道，另列沒有清單的場地數（ADR-0020）';

revoke all on function public.search_stall_items(text, text, integer) from public;
grant execute on function public.search_stall_items(text, text, integer) to anon, authenticated, service_role;
