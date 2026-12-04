-- =====================================================================
-- 測試 67：鄉鎮市區／縣市頁的分類磚數字（20261204000004；APP_SPEC §4.3 驗收）
--   - v_district_venue_totals.other_venue_count：有任一「其他類」時段（不是早市、黃昏市場、夜市）的場地數
--     · 同一個場地有兩種「其他類」時段（假日市集＋廟會）只算一次——原本 App 把各時段件數相加會算成 2
--     · 另外有早市的場地，「其他」照樣算一次；只有早市／黃昏市場／夜市、或沒有時段的不算
--     · 已結束、已刪除的時段不算；還沒開始的時段算（與 v_venue_cards 的 session_types 相同）
--     · 草稿、暫停營業、已刪除的場地不算
--   - 不變式（每一區、四個磚，anon 身分＝App 看到的）：磚的數字＝點磚後清單的筆數
--     （清單＝v_venue_cards 的 published 場地依 session_types 篩選；早市／黃昏市場／夜市磚用 v_district_venue_counts）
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
                                    p_valid daterange default daterange(null, null))
returns void language sql as $$
  insert into public.venue_sessions (venue_id, session_type, recurrence, valid_during)
  values (p_venue, p_type, '{"kind":"weekly","byday":[6]}', p_valid)
$$;

do $$
declare
  v uuid;
  v_today date := public.taipei_today();
begin
  assert vltest.tile_district() is not null, '找得到沒有場地的臺中區';

  -- A：假日市集＋廟會（兩種「其他類」）→ 其他 1
  v := vltest.tile_venue('【示意】磚 A 假日＋廟會');
  perform vltest.tile_session(v, 'weekend_fair');
  perform vltest.tile_session(v, 'temple_fair');
  -- B：早市＋日間市場 → 早市 1、其他 1
  v := vltest.tile_venue('【示意】磚 B 早市＋日間');
  perform vltest.tile_session(v, 'morning_market');
  perform vltest.tile_session(v, 'daytime_market');
  -- C：只有夜市 → 其他 0
  v := vltest.tile_venue('【示意】磚 C 夜市');
  perform vltest.tile_session(v, 'night_market');
  -- D：沒有時段 → 只算在總數
  perform vltest.tile_venue('【示意】磚 D 沒有時段');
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
  -- K：時段類型「其他」→ 其他 1
  v := vltest.tile_venue('【示意】磚 K 其他');
  perform vltest.tile_session(v, 'other');
  -- 不公開的場地：草稿、暫停營業、已刪除 → 都不算
  v := vltest.tile_venue('【示意】磚 H 草稿', 'draft');
  perform vltest.tile_session(v, 'weekend_fair');
  v := vltest.tile_venue('【示意】磚 I 暫停營業', 'temporarily_closed');
  perform vltest.tile_session(v, 'weekend_fair');
  v := vltest.tile_venue('【示意】磚 J 已刪除');
  perform vltest.tile_session(v, 'weekend_fair');
  update public.venues set deleted_at = pg_catalog.now() where id = v;

  assert (select count(*) from public.venues where district_code = vltest.tile_district()) = 11,
    '11 個測試場地都落在同一區';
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
  assert t.venue_count = 8, '總數：A B C D E F G K（不含草稿、暫停、刪除）：' || t.venue_count;
  assert t.other_venue_count = 4, '其他：A B F K，A 的兩種時段只算一次：' || t.other_venue_count;
  -- 原本 App 的算法（各「其他類」時段件數相加）會多算 A 一次
  select sum(c.venue_count) into v_sum_other_types
    from public.v_district_venue_counts c
   where c.district_code = vltest.tile_district()
     and c.session_type in ('weekend_fair', 'temple_fair', 'daytime_market', 'other');
  assert v_sum_other_types = 5, '各時段件數相加＝5（重複計算的情境確實存在）：' || v_sum_other_types;
  assert (select venue_count from public.v_district_venue_counts
           where district_code = vltest.tile_district() and session_type = 'morning_market') = 1, '早市：B';
  assert (select venue_count from public.v_district_venue_counts
           where district_code = vltest.tile_district() and session_type = 'evening_market') = 1, '黃昏市場：E';
  assert (select venue_count from public.v_district_venue_counts
           where district_code = vltest.tile_district() and session_type = 'night_market') = 1, '夜市：C';
  -- 點「其他」磚之後的清單：同一個場地只出現一次
  assert (select count(*) from public.v_venue_cards c
           where c.district_code = vltest.tile_district() and c.status = 'published'
             and c.session_types && array['weekend_fair', 'temple_fair', 'daytime_market', 'other']::text[]) = 4,
    '其他磚的清單 4 筆';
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
  assert t.venue_count = 8, '審核員看到的總數也是 8：' || t.venue_count;
  assert t.other_venue_count = 4, '審核員看到的「其他」也是 4（不算已刪除的時段、草稿）：' || t.other_venue_count;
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
       = array['district_code', 'county_code', 'venue_count', 'other_venue_count'],
    '欄位順序：既有欄位不變、新欄位在最後';
  assert (select c.reloptions @> array['security_invoker=true']
            from pg_class c where c.oid = 'public.v_district_venue_totals'::regclass),
    'v_district_venue_totals 仍是 security_invoker';
  assert has_table_privilege('anon', 'public.v_district_venue_totals', 'select'), 'anon 可讀';
  assert has_column_privilege('anon', 'public.v_district_venue_totals', 'other_venue_count', 'select'), 'anon 可讀新欄位';
end
$$;

rollback;
