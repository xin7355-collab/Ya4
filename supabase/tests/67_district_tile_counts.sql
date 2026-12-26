-- =====================================================================
-- 測試 67：鄉鎮市區／縣市頁的分類磚數字、首頁各時段的縣市件數
--   （20261204000004、20261225000007、20261226000001、20261226000003；APP_SPEC §4.1、§4.3 驗收）
--   - v_district_venue_totals.other_venue_count：有任一「其他類」時段（不是早市、黃昏市場、夜市）的場地數
--     · 同一個場地有兩種「其他類」時段（假日市集＋廟會）只算一次——原本 App 把各時段件數相加會算成 2
--     · 另外有早市的場地，「其他」照樣算一次；只有早市／黃昏市場／夜市、或沒有時段的不算
--     · 已結束、已刪除的時段不算；還沒開始的時段算（與 v_venue_cards 的 session_types 相同）
--     · 草稿、暫停營業、已刪除的場地不算
--   - 不變式（每一區、四個磚，anon 身分＝App 看到的）：磚的數字＝點磚後清單的筆數
--     （清單＝v_venue_cards 的 published 場地依 session_types 篩選；早市／黃昏市場／夜市磚用 v_district_venue_counts）
--   - 有資料的場地數（20261225000007；App 寫「另有 N 個場地還不知道是哪一類」、設攤位費上限時說有幾個沒算進來）：
--     · 兩個 view 的 session_venue_count：有任一營業時段的場地，有兩種時段也只算一次；已結束、已刪除的不算
--     · v_county_venue_counts 的 fee_venue_count／goods_venue_count：有任一攤位費方案／可擺類別的場地
--     · v_county_venue_counts 的 open_days_venue_count（20261226000001）：知道營業日的場地；只知道類型的算有時段、
--       不算知道營業日，兩種時段都有的算知道
--     · 不變式（每個縣市、每一區）：和 v_venue_cards 數出來的完全相同——總數減掉它，才會等於篩選時少掉的場地
--   - v_county_venue_counts.session_counts（20261226000003；首頁選「夜市」、點縣市標記不用再逐縣市查）：
--     · 一個場地有兩種時段兩邊都算；同一種時段寫成兩筆（週六、週日時間不同）只算一次；只列 > 0 的類型
--     · 不變式（每個縣市、每一種時段）：和 v_venue_cards 數出來的完全相同；沒有資料的縣市是 {}，不是 null
--   - 審核員（RLS 看得到已刪除的時段與草稿）看到的數字一樣：條件寫在 view 裡，不靠 RLS
--     （創辦人用管理員帳號開 App 時，磚的數字不能比一般人多）
--   - 「其他類」的時段類型清單沒有變（日後 session_type 新增值時這裡會失敗，提醒和 App 的 TILE_SESSION_TYPES 一起歸類）
--   - 既有欄位不變；view 仍是 security_invoker；anon 讀得到新欄位
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- 一個還沒有任何場地的臺中區（示意資料改版也不受影響）
select pg_catalog.set_config('vltest.tile_district',
  (select d.code from public.districts d
    where d.county_code = '66000'
      and not exists (select 1 from public.venues v where v.district_code = d.code)
    order by d.code
    limit 1),
  true);

create function vltest.tile_district() returns text language sql stable as $$
  select pg_catalog.current_setting('vltest.tile_district')
$$;

-- 臺中市原本的數字（示意資料），後面比「多了幾個」
select pg_catalog.set_config('vltest.county_before',
  (select pg_catalog.concat_ws(',', c.venue_count, c.session_venue_count, c.fee_venue_count, c.goods_venue_count,
                               c.open_days_venue_count)
     from public.v_county_venue_counts c where c.county_code = '66000'),
  true);
select pg_catalog.set_config('vltest.types_before',
  (select c.session_counts::text from public.v_county_venue_counts c where c.county_code = '66000'), true);

-- 建好測試場地以後臺中市多了幾個：總數／有營業時段／有攤位費方案／有可擺類別／知道營業日
create function vltest.county_added() returns text language sql stable as $$
  select pg_catalog.concat_ws('/', c.venue_count - b.n[1], c.session_venue_count - b.n[2],
                              c.fee_venue_count - b.n[3], c.goods_venue_count - b.n[4],
                              c.open_days_venue_count - b.n[5])
    from public.v_county_venue_counts c,
         (select pg_catalog.string_to_array(pg_catalog.current_setting('vltest.county_before'), ',')::int[] as n) b
   where c.county_code = '66000'
$$;

-- 同上，每一種時段各多了幾個（沒有多的不列）
create function vltest.types_added() returns text language sql stable as $$
  select pg_catalog.string_agg(k.type || '+' || k.n, ' ' order by k.type)
    from (
      select coalesce(a.key, b.key) as type, coalesce(a.value::int, 0) - coalesce(b.value::int, 0) as n
        from pg_catalog.jsonb_each_text((select c.session_counts from public.v_county_venue_counts c
                                          where c.county_code = '66000')) a
        full join pg_catalog.jsonb_each_text(pg_catalog.current_setting('vltest.types_before')::jsonb) b on b.key = a.key
    ) k
   where k.n <> 0
$$;

-- 在這一區建一個場地（位置＝區的代表點；trigger 依位置判定行政區）
create function vltest.tile_venue(p_name text, p_status public.venue_status default 'published')
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, is_demo)
  select p_name, d.centroid, 'pin', p_status, 'public_market', true
    from public.districts d
   where d.code = vltest.tile_district()
  returning id into v;
  return v;
end
$$;

create function vltest.tile_session(p_venue uuid, p_type public.session_type,
                                    p_valid daterange default daterange(null, null),
                                    p_rule jsonb default '{"kind":"weekly","byday":[6]}')
returns void language sql as $$
  insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during)
  values (p_venue, p_type, p_rule, p_valid)
$$;

create function vltest.tile_fee(p_venue uuid, p_label text, p_valid daterange default daterange(null, null))
returns void language sql as $$
  insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
  values (p_venue, p_label, p_valid, (select s.id from public.data_sources s order by s.id limit 1))
$$;

create function vltest.tile_goods(p_venue uuid, variadic p_codes text[])
returns void language sql as $$
  insert into public.venue_goods (venue_id, category_code) select p_venue, c from pg_catalog.unnest(p_codes) c
$$;

do $$
declare
  v uuid;
  v_today date := public.taipei_today();
begin
  assert vltest.tile_district() is not null, '找得到沒有場地的臺中區';

  -- A：假日市集＋廟會（兩種「其他類」）→ 其他 1；兩個攤位費方案、兩個可擺類別 → 各算一次
  v := vltest.tile_venue('【示意】磚 A 假日＋廟會');
  perform vltest.tile_session(v, 'weekend_fair');
  perform vltest.tile_session(v, 'temple_fair');
  perform vltest.tile_fee(v, '小攤');
  perform vltest.tile_fee(v, '大攤');
  perform vltest.tile_goods(v, 'food', 'drink');
  -- B：早市＋日間市場 → 早市 1、其他 1
  v := vltest.tile_venue('【示意】磚 B 早市＋日間');
  perform vltest.tile_session(v, 'morning_market');
  perform vltest.tile_session(v, 'daytime_market');
  --    攤位費方案昨天結束 → 不算有攤位費
  perform vltest.tile_fee(v, '舊方案', daterange('2024-01-01', v_today));
  -- C：只有夜市，週六、週日各寫一筆 → 其他 0、夜市只算一次；攤位費方案 10 天後才開始 → 算有（場地頁看得到）
  v := vltest.tile_venue('【示意】磚 C 夜市');
  perform vltest.tile_session(v, 'night_market');
  perform vltest.tile_session(v, 'night_market', p_rule => '{"kind":"weekly","byday":[7]}');
  perform vltest.tile_fee(v, '還沒開始的方案', daterange(v_today + 10, null));
  -- D：沒有時段 → 只算在總數；攤位費方案已刪除 → 不算；一個可擺類別
  v := vltest.tile_venue('【示意】磚 D 沒有時段');
  perform vltest.tile_fee(v, '建錯的方案');
  update public.stall_fee_plans set deleted_at = pg_catalog.now(), deleted_reason = '測試' where venue_id = v;
  perform vltest.tile_goods(v, 'food');
  -- E：假日市集昨天結束（期間上限不含當天）＋現行黃昏市場 → 黃昏市場 1、其他 0
  v := vltest.tile_venue('【示意】磚 E 假日已結束');
  perform vltest.tile_session(v, 'weekend_fair', daterange(null, v_today));
  perform vltest.tile_session(v, 'evening_market');
  -- F：廟會 10 天後才開始 → 其他 1（清單也列，與 v_venue_cards 相同）
  v := vltest.tile_venue('【示意】磚 F 廟會未開始');
  perform vltest.tile_session(v, 'temple_fair', daterange(v_today + 10, null));
  -- G：假日市集已刪除（場地仍公開）→ 只算在總數
  v := vltest.tile_venue('【示意】磚 G 時段已刪除');
  perform vltest.tile_session(v, 'weekend_fair');
  update public.venue_sessions set deleted_at = pg_catalog.now() where venue_id = v;
  -- K：時段類型「其他」、營業日不定期 → 其他 1；不定期也是「知道營業日」（只是沒辦法用星期比）
  v := vltest.tile_venue('【示意】磚 K 其他');
  perform vltest.tile_session(v, 'other', p_rule => '{"kind":"irregular","note":"依公告"}');
  -- L：唯一的時段（夜市）昨天結束 → 只算在總數，和沒有時段一樣
  v := vltest.tile_venue('【示意】磚 L 夜市已結束');
  perform vltest.tile_session(v, 'night_market', daterange(null, v_today));
  -- M：只知道是黃昏市場、不知道哪幾天 → 黃昏市場 1；算有營業時段、不算知道營業日
  v := vltest.tile_venue('【示意】磚 M 只知道類型');
  perform vltest.tile_session(v, 'evening_market', p_rule => '{"kind":"unknown"}');
  -- N：早市每週六＋假日市集只知道類型 → 早市 1、其他 1；有一個時段知道營業日就算知道
  v := vltest.tile_venue('【示意】磚 N 早市＋只知道類型');
  perform vltest.tile_session(v, 'morning_market');
  perform vltest.tile_session(v, 'weekend_fair', p_rule => '{"kind":"unknown"}');
  -- O：每週六夜市昨天結束、之後只知道是夜市 → 夜市 1；算有營業時段、不算知道營業日
  v := vltest.tile_venue('【示意】磚 O 結束後只知道類型');
  perform vltest.tile_session(v, 'night_market', daterange(null, v_today));
  perform vltest.tile_session(v, 'night_market', p_rule => '{"kind":"unknown"}');
  -- P：每週六夜市已刪除、只剩「知道是夜市」→ 和 O 一樣（審核員看得到已刪除的那筆，也不能算進去）
  v := vltest.tile_venue('【示意】磚 P 刪除後只知道類型');
  perform vltest.tile_session(v, 'night_market');
  update public.venue_sessions set deleted_at = pg_catalog.now() where venue_id = v;
  perform vltest.tile_session(v, 'night_market', p_rule => '{"kind":"unknown"}');
  -- 不公開的場地：草稿、暫停營業、已刪除 → 都不算（資料齊全也一樣）
  v := vltest.tile_venue('【示意】磚 H 草稿', 'draft');
  perform vltest.tile_session(v, 'weekend_fair');
  perform vltest.tile_fee(v, '草稿的方案');
  perform vltest.tile_goods(v, 'food');
  v := vltest.tile_venue('【示意】磚 I 暫停營業', 'temporarily_closed');
  perform vltest.tile_session(v, 'weekend_fair');
  perform vltest.tile_fee(v, '暫停營業的方案');
  perform vltest.tile_goods(v, 'food');
  v := vltest.tile_venue('【示意】磚 J 已刪除');
  perform vltest.tile_session(v, 'weekend_fair');
  perform vltest.tile_fee(v, '已刪除場地的方案');
  perform vltest.tile_goods(v, 'food');
  update public.venues set deleted_at = pg_catalog.now() where id = v;

  assert (select count(*) from public.venues where district_code = vltest.tile_district()) = 16,
    '16 個測試場地都落在同一區';
end
$$;

-- ---------------------------------------------------------------------
-- 這一區的數字（anon）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
declare
  t record;
  v_sum_other_types int;
begin
  select * into t from public.v_district_venue_totals where district_code = vltest.tile_district();
  assert t.venue_count = 13, '總數：A B C D E F G K L M N O P（不含草稿、暫停、刪除）：' || t.venue_count;
  assert t.other_venue_count = 5, '其他：A B F K N，A 的兩種時段只算一次、N 只知道類型也算：' || t.other_venue_count;
  assert t.session_venue_count = 10, '有營業時段：A B C E F K M N O P（D 沒有、G 已刪除、L 已結束），有兩種也只算一次：'
    || t.session_venue_count;
  -- 原本 App 的算法（各「其他類」時段件數相加）會多算 A 一次
  select sum(c.venue_count) into v_sum_other_types
    from public.v_district_venue_counts c
   where c.district_code = vltest.tile_district()
     and c.session_type in ('weekend_fair', 'temple_fair', 'daytime_market', 'other');
  assert v_sum_other_types = 6, '各時段件數相加＝6（重複計算的情境確實存在）：' || v_sum_other_types;
  assert (select venue_count from public.v_district_venue_counts
           where district_code = vltest.tile_district() and session_type = 'morning_market') = 2, '早市：B N';
  assert (select venue_count from public.v_district_venue_counts
           where district_code = vltest.tile_district() and session_type = 'evening_market') = 2, '黃昏市場：E M（M 只知道類型）';
  assert (select venue_count from public.v_district_venue_counts
           where district_code = vltest.tile_district() and session_type = 'night_market') = 3, '夜市：C O P（C 寫成兩筆、O P 只知道類型，都只算一次）';
  -- 點「其他」磚之後的清單：同一個場地只出現一次
  assert (select count(*) from public.v_venue_cards c
           where c.district_code = vltest.tile_district() and c.status = 'published'
             and c.session_types && array['weekend_fair', 'temple_fair', 'daytime_market', 'other']::text[]) = 5,
    '其他磚的清單 5 筆';
  -- 縣市的數字：總數 A–G K–P＝13；時段同上＝10；攤位費 A C＝2（B 已結束、D 已刪除）；可擺類別 A D＝2；
  -- 知道營業日 A B C E F K N＝7（M O P 只知道類型：O 的週六夜市已結束、P 的已刪除）
  assert vltest.county_added() = '13/10/2/2/7', '臺中市多了（總數/時段/攤位費/可擺類別/營業日）：' || vltest.county_added();
  -- 各時段：日間 B；黃昏 E M；早市 B N；夜市 C O P（C 寫成兩筆，只算一次）；其他 K；廟會 A F；假日 A N。
  -- 加起來 13 個，比「知道是哪一類」的 10 個多：A、B、N 各有兩種
  assert vltest.types_added() = 'daytime_market+1 evening_market+2 morning_market+2 night_market+3 other+1 temple_fair+2 weekend_fair+2',
    '臺中市各時段多了：' || vltest.types_added();
end
$$;

-- ---------------------------------------------------------------------
-- 不變式：每一區、四個磚，磚的數字＝點磚後清單的筆數（anon＝App 看到的；含示意資料與上面的測試場地）
-- ---------------------------------------------------------------------
do $$
declare
  v_bad text;
begin
  select string_agg(format('%s %s：磚 %s、清單 %s', x.district_code, x.tile, x.tile_n, x.list_n), '；')
    into v_bad
    from (
      select d.code as district_code, m.tile,
             case when m.tile = 'other'
                  then (select t.other_venue_count from public.v_district_venue_totals t where t.district_code = d.code)
                  else coalesce((select c.venue_count from public.v_district_venue_counts c
                                  where c.district_code = d.code and c.session_type = m.tile), 0)
             end as tile_n,
             (select count(*) from public.v_venue_cards v
               where v.district_code = d.code and v.status = 'published'
                 and v.session_types && m.types)::int as list_n
        from public.districts d
       cross join (values
         ('morning_market', array['morning_market']::text[]),
         ('evening_market', array['evening_market']::text[]),
         ('night_market', array['night_market']::text[]),
         ('other', array['weekend_fair', 'temple_fair', 'daytime_market', 'other']::text[])
       ) m(tile, types)
       where d.county_code = '66000'
    ) x
   where x.tile_n <> x.list_n;
  assert v_bad is null, '磚的數字要等於清單筆數：' || coalesce(v_bad, '');
  -- 有測到東西：臺中市各磚加總 > 0
  assert (select sum(other_venue_count) from public.v_district_venue_totals where county_code = '66000') >= 4,
    '其他磚有資料';

  -- 有資料的場地數＝從卡片數出來的：總數減掉它，就是用星期、時段（攤位費上限、可擺類別）篩選時少掉的場地
  select string_agg(format('%s：%s／%s，應為 %s／%s', t.district_code, t.venue_count, t.session_venue_count, k.n, k.s), '；')
    into v_bad
    from public.v_district_venue_totals t
    left join lateral (
      select count(*)::int as n, (count(*) filter (where cardinality(c.session_types) > 0))::int as s
        from public.v_venue_cards c where c.district_code = t.district_code and c.status = 'published') k on true
   where (t.venue_count, t.session_venue_count) is distinct from (k.n, k.s);
  assert v_bad is null, '各區有營業時段的場地數要和卡片一致：' || v_bad;
  select string_agg(format('%s：%s／%s／%s／%s，應為 %s／%s／%s／%s', t.county_code, t.venue_count, t.session_venue_count,
                           t.fee_venue_count, t.goods_venue_count, k.n, k.s, k.f, k.g), '；')
    into v_bad
    from public.v_county_venue_counts t
    left join lateral (
      select count(*)::int as n,
             (count(*) filter (where cardinality(c.session_types) > 0))::int as s,
             (count(*) filter (where c.has_fee_plan))::int as f,
             (count(*) filter (where exists (select 1 from public.venue_goods g where g.venue_id = c.id)))::int as g
        from public.v_venue_cards c where c.county_code = t.county_code and c.status = 'published') k on true
   where (t.venue_count, t.session_venue_count, t.fee_venue_count, t.goods_venue_count) is distinct from (k.n, k.s, k.f, k.g);
  assert v_bad is null, '各縣市有資料的場地數要和卡片一致：' || v_bad;
  -- 知道營業日的場地數：App 用星期篩選時說「這個範圍有 N 個場地還沒有營業日資料」，N＝總數減掉它。
  -- 所以反過來查：不管選星期幾都不會出現的場地，只能是「沒有營業日資料」或「只有農曆、不定期的」
  select string_agg(format('%s：知道營業日 %s、只有農曆或不定期 %s、任一星期找得到 %s', x.county_code, x.known, x.no_week, x.found), '；')
    into v_bad
    from (
      select t.county_code, t.open_days_venue_count as known,
             (select count(*) from public.v_venue_cards c
               where c.county_code = t.county_code and c.status = 'published'
                 and exists (select 1 from public.venue_sessions s
                              where s.venue_id = c.id and s.deleted_at is null
                                and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
                                and s.recurrence ->> 'kind' in ('lunar_monthly', 'irregular'))
                 and not exists (select 1 from public.venue_sessions s
                              where s.venue_id = c.id and s.deleted_at is null
                                and (upper_inf(s.valid_during) or upper(s.valid_during) > public.taipei_today())
                                and s.recurrence ->> 'kind' in ('weekly', 'daily'))) as no_week,
             (select count(distinct f.id)
                from pg_catalog.generate_series(1, 7) g(d)
               cross join lateral public.find_venues(p_weekday => g.d::smallint, p_county_code => t.county_code,
                                                     p_include_unknown_legal => true, p_limit => 50) f) as found
        from public.v_county_venue_counts t
       where t.venue_count between 1 and 50
    ) x
   where x.known <> x.no_week + x.found;
  assert v_bad is null, '知道營業日的場地數＝任一星期找得到的＋只有農曆或不定期的：' || v_bad;
  -- 首頁選時段、縣市摘要卡的件數（session_counts）：每個縣市、每一種時段＝從卡片數出來的；0 的不列
  select string_agg(format('%s %s：視圖 %s、卡片 %s', x.county_code, x.session_type, x.view_n, x.card_n), '；')
    into v_bad
    from (
      select c.county_code, e.session_type,
             (c.session_counts ->> e.session_type)::int as view_n,
             nullif((select count(*) from public.v_venue_cards v
                      where v.county_code = c.county_code and v.status = 'published'
                        and e.session_type = any (v.session_types)), 0)::int as card_n
        from public.v_county_venue_counts c
       cross join unnest(enum_range(null::public.session_type)::text[]) e(session_type)
    ) x
   where x.view_n is distinct from x.card_n;
  assert v_bad is null, '各縣市各時段的場地數要和卡片一致（0 的不列）：' || v_bad;
  assert not exists (select 1 from public.v_county_venue_counts c
                      where c.session_counts is null or (c.session_venue_count = 0) <> (c.session_counts = '{}'::jsonb)),
    '沒有營業時段資料的縣市是空物件 {}，不是 null；有資料的不會是空的';
  assert (select count(*) from public.v_county_venue_counts c where c.session_counts = '{}'::jsonb) = 21,
    '有測到沒有場地的縣市（臺中市以外 21 個）';
  assert exists (
    select 1 from public.v_county_venue_counts c
     where c.county_code = '66000'
       and c.session_venue_count between 1 and c.venue_count - 1
       and c.fee_venue_count between 1 and c.venue_count - 1
       and c.goods_venue_count between 1 and c.venue_count - 1
       and c.open_days_venue_count between 1 and c.session_venue_count - 1
       and c.venue_count <= 50
  ), '有測到東西：臺中市有的場地有資料、有的沒有；有的只知道類型';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 審核員：RLS 看得到已刪除的時段（G）與草稿（H），數字仍和一般人一樣
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.mod_id(), 'aal2');
set local role authenticated;
do $$
declare
  t record;
begin
  assert exists (select 1 from public.venue_sessions s
                  where s.deleted_at is not null
                    and s.venue_id in (select v.id from public.venues v where v.district_code = vltest.tile_district())),
    '前提：審核員看得到已刪除的時段';
  select * into t from public.v_district_venue_totals where district_code = vltest.tile_district();
  assert t.venue_count = 13, '審核員看到的總數也是 13：' || t.venue_count;
  assert t.other_venue_count = 5, '審核員看到的「其他」也是 5（不算已刪除的時段、草稿）：' || t.other_venue_count;
  assert t.session_venue_count = 10, '審核員看到的「有營業時段」也是 10：' || t.session_venue_count;
  assert exists (select 1 from public.stall_fee_plans p where p.deleted_at is not null and p.plan_label = '建錯的方案'),
    '前提：審核員看得到已刪除的攤位費方案';
  assert vltest.county_added() = '13/10/2/2/7', '審核員看到的縣市數字也一樣（P 已刪除的週六夜市不算）：' || vltest.county_added();
  assert vltest.types_added() = 'daytime_market+1 evening_market+2 morning_market+2 night_market+3 other+1 temple_fair+2 weekend_fair+2',
    '審核員看到的各時段件數也一樣（G 已刪除的假日市集不算）：' || vltest.types_added();
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- 結構：「其他類」的時段類型沒有變、既有欄位不變、security_invoker
-- ---------------------------------------------------------------------
do $$
begin
  assert (select array_agg(e::text order by e::text)
            from unnest(enum_range(null::public.session_type)) e
           where e::text not in ('morning_market', 'evening_market', 'night_market'))
       = array['daytime_market', 'other', 'temple_fair', 'weekend_fair'],
    'session_type 有新值：要決定它屬於哪個分類磚，並同步 App 的 TILE_SESSION_TYPES（src/lib/mapMarkers.ts）';
  assert (select array_agg(a.attname::text order by a.attnum)
            from pg_attribute a
           where a.attrelid = 'public.v_district_venue_totals'::regclass and a.attnum > 0 and not a.attisdropped)
       = array['district_code', 'county_code', 'venue_count', 'other_venue_count', 'session_venue_count'],
    '欄位順序：既有欄位不變、新欄位在最後';
  assert (select array_agg(a.attname::text order by a.attnum)
            from pg_attribute a
           where a.attrelid = 'public.v_county_venue_counts'::regclass and a.attnum > 0 and not a.attisdropped)
       = array['county_code', 'venue_count', 'session_venue_count', 'fee_venue_count', 'goods_venue_count',
               'open_days_venue_count', 'session_counts'],
    '縣市計數的欄位順序：既有欄位不變、新欄位在最後';
  assert (select c.reloptions @> array['security_invoker=true']
            from pg_class c where c.oid = 'public.v_district_venue_totals'::regclass),
    'v_district_venue_totals 仍是 security_invoker';
  assert (select c.reloptions @> array['security_invoker=true']
            from pg_class c where c.oid = 'public.v_county_venue_counts'::regclass),
    'v_county_venue_counts 仍是 security_invoker';
  assert has_table_privilege('anon', 'public.v_district_venue_totals', 'select'), 'anon 可讀';
  assert has_column_privilege('anon', 'public.v_district_venue_totals', 'other_venue_count', 'select'), 'anon 可讀新欄位';
  assert has_column_privilege('anon', 'public.v_district_venue_totals', 'session_venue_count', 'select')
     and has_column_privilege('anon', 'public.v_county_venue_counts', 'session_venue_count', 'select')
     and has_column_privilege('anon', 'public.v_county_venue_counts', 'fee_venue_count', 'select')
     and has_column_privilege('anon', 'public.v_county_venue_counts', 'goods_venue_count', 'select')
     and has_column_privilege('anon', 'public.v_county_venue_counts', 'open_days_venue_count', 'select')
     and has_column_privilege('anon', 'public.v_county_venue_counts', 'session_counts', 'select'), 'anon 可讀有資料的場地數';
end
$$;

rollback;
