-- =====================================================================
-- 攤販人生 ‧ 20261231000001：「我要賣什麼」多給招商狀態、截止日、場地說明；現在能報名的排前面
--
-- 問題：查「地瓜球」，看得到哪裡有人賣、哪裡沒有寫到，看不出哪裡現在在招攤位。正式資料有攤位清單的 146 個場地裡 12 個
--       常態招商，12 個都是分類攤數，全部落在「資料看不出來」那一組：依名稱排，前 30 個只有其中 3 個，其他的根本列不出來。
-- 根本原因：search_stall_items（20261211000002）比清單卡片的招商欄位早寫，沒有給，也沒有拿來排。
-- 怎麼修：
--   1. 每個場地多給 recruitment_status、recruitment_last_day、description（值和 v_venue_cards 一樣）與 is_demo
--   2. 每組多給 recruiting：現在能報名的有幾個（算整組，不是只算列出來的；暫停營業的不算）
--   3. 「清冊上沒有寫到」「資料看不出來」：現在能報名的排最前面，快截止的先，其他照舊。
--      「清冊上有人賣」照舊依攤數排：那一組回答的是競爭有多大
--
-- 其餘內容（參數、檢查、怎麼分組、挑哪一份清單、權限）和 20261211000002 一樣。回傳型別還是 jsonb，舊版 App 不認得多出來的
-- 欄位、照樣能用。這幾欄本來就開放給 anon 讀，沒有多開權限。
-- 驗證：supabase/tests/64_stall_search_shared.sql（和示意資料模式同一份案例：順序、每組幾個能報名、欄位和 v_venue_cards 一樣）、
--       68_stall_lists.sql（刪掉的、過期的、暫停營業的不算；anon 與不受 RLS 限制的身分結果相同）、
--       src/services/repositories/__tests__/venueCardContract.test.ts（App 讀的和函式給的一樣）。
-- 本檔可以重跑。
-- =====================================================================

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
      select v.id, v.short_id, v.name, v.district_code, v.status, v.is_demo, v.description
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
    -- 場地層級的招商（與 v_venue_cards 同一套）：好幾筆時取能報名的；最後一天取最早截止的
    rec as (
      select distinct on (r.venue_id) r.venue_id, es.status
      from public.recruitments r
      cross join lateral (
        select public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at) as status
      ) es
      where r.deleted_at is null and r.venue_id in (select l.venue_id from lst l)
      order by r.venue_id,
               case es.status when 'open' then 1 when 'always_open' then 2 when 'not_announced' then 3
                              when 'full' then 4 else 5 end,
               r.updated_at desc
    ),
    closing as (
      select r.venue_id,
             pg_catalog.min(public.recruitment_last_day(r.status, r.apply_window, r.deadline_at)) as last_day
      from public.recruitments r
      where r.deleted_at is null and r.venue_id in (select l.venue_id from lst l)
      group by r.venue_id
    ),
    judged as (
      select c.id, c.name, p.total_stalls, coalesce(p.matched_stalls, 0) as matched_stalls,
             coalesce(p.verdict, 'unknown') as verdict,
             -- 現在能報名：暫停營業的不算（場地頁有招商，上面附提醒）
             coalesce(c.status = 'published' and rec.status in ('open', 'always_open'), false) as recruiting,
             k.last_day,
             pg_catalog.jsonb_build_object(
               'venue_id', c.id, 'short_id', c.short_id, 'name', c.name, 'district_code', c.district_code,
               'status', c.status, 'is_demo', c.is_demo, 'description', c.description,
               'recruitment_status', rec.status, 'recruitment_last_day', k.last_day,
               'list', pg_catalog.jsonb_build_object(
                 'kind', p.kind, 'is_complete', p.is_complete, 'as_of', p.as_of,
                 'total_stalls', p.total_stalls, 'vacant_stalls', p.vacant_stalls),
               'matched_stalls', coalesce(p.matched_stalls, 0),
               'matched_items', coalesce(p.matched_items, '[]'::jsonb)) as item
      from pick p
      join cand c on c.id = p.venue_id
      left join rec on rec.venue_id = c.id
      left join closing k on k.venue_id = c.id
    )
    select pg_catalog.jsonb_build_object(
      'sold', pg_catalog.jsonb_build_object(
        'total', (select pg_catalog.count(*) from judged j where j.verdict = 'sold'),
        'recruiting', (select pg_catalog.count(*) from judged j where j.verdict = 'sold' and j.recruiting),
        'venues', coalesce((
          select pg_catalog.jsonb_agg(x.item order by x.matched_stalls desc, x.name collate "C", x.id)
          from (select j.item, j.matched_stalls, j.name, j.id from judged j where j.verdict = 'sold'
                order by j.matched_stalls desc, j.name collate "C", j.id limit p_limit) as x), '[]'::jsonb)),
      'not_listed', pg_catalog.jsonb_build_object(
        'total', (select pg_catalog.count(*) from judged j where j.verdict = 'not_listed'),
        'recruiting', (select pg_catalog.count(*) from judged j where j.verdict = 'not_listed' and j.recruiting),
        'venues', coalesce((
          select pg_catalog.jsonb_agg(x.item order by x.n)
          from (select j.item, pg_catalog.row_number() over (
                         order by j.recruiting desc, case when j.recruiting then j.last_day end, j.total_stalls desc,
                                  j.name collate "C", j.id) as n
                from judged j where j.verdict = 'not_listed' order by n limit p_limit) as x), '[]'::jsonb)),
      'unknown', pg_catalog.jsonb_build_object(
        'total', (select pg_catalog.count(*) from judged j where j.verdict = 'unknown'),
        'recruiting', (select pg_catalog.count(*) from judged j where j.verdict = 'unknown' and j.recruiting),
        'venues', coalesce((
          select pg_catalog.jsonb_agg(x.item order by x.n)
          from (select j.item, pg_catalog.row_number() over (
                         order by j.recruiting desc, case when j.recruiting then j.last_day end,
                                  j.name collate "C", j.id) as n
                from judged j where j.verdict = 'unknown' order by n limit p_limit) as x), '[]'::jsonb)),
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
  '「我要賣什麼」：依攤位清單分成有人賣／清冊上沒有／不知道，各附現在能報名的有幾個、每個場地的招商與說明；另列沒有清單的場地數（ADR-0020）';

revoke all on function public.search_stall_items(text, text, integer) from public;
grant execute on function public.search_stall_items(text, text, integer) to anon, authenticated, service_role;
