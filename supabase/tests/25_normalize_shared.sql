-- =====================================================================
-- 測試 25：normalize_zh 與前端 normalizeZh 共用測試字串（ADV-07；CLAUDE.md §5 第 5 條）
--          ＋ migration 20261201000001（零寬字元）的 search_norm 重算與唯一索引
--
--   共用字串在 src/lib/__tests__/fixtures/normalize_cases.json；下方標記之間的區塊由
--   scripts/db/gen-normalize-cases.mjs 產生（npm run db:gen-normalize），jest 會檢查它與 JSON 原文一致。
--   標記以外的部分是手寫的，可以直接修改。
-- =====================================================================
\o /dev/null
begin;

select set_config('request.jwt.claims', '', true);

-- >>> normalize_cases.json
-- 由 scripts/db/gen-normalize-cases.mjs 從 src/lib/__tests__/fixtures/normalize_cases.json 產生，勿手改（改 JSON 後執行 npm run db:gen-normalize）
create temporary table normalize_cases on commit drop as
select c ->> 'name' as name, c ->> 'input' as input, c ->> 'expected' as expected
  from pg_catalog.jsonb_array_elements($cases$
{
  "$comment": "normalizeZh（前端）與 public.normalize_zh（DB）共用的測試字串（ADV-07；CLAUDE.md §5 第 5 條：兩邊規則必須一致）。jest：src/lib/__tests__/normalizeZh.test.ts；SQL：supabase/tests/25_normalize_shared.sql（改完本檔執行 npm run db:gen-normalize 同步，jest 會檢查兩邊一致）。看不見的字元一律寫成 \\uXXXX。只放兩邊都必須相同的情況：null（前端回空字串、DB 回 null）與 10,000 字上限（只有 DB 有）各自另外測試。",
  "cases": [
    { "name": "臺→台", "input": "臺中市", "expected": "台中市" },
    { "name": "台不變（台臺互通）", "input": "台中市", "expected": "台中市" },
    { "name": "峯→峰", "input": "玉山主峯", "expected": "玉山主峰" },
    { "name": "舘→館", "input": "圖書舘", "expected": "圖書館" },
    { "name": "全形英數轉半形並轉小寫", "input": "ＡＢＣ１２３", "expected": "abc123" },
    { "name": "英文去空白轉小寫", "input": "Night Market", "expected": "nightmarket" },
    { "name": "NFKC：圈號數字", "input": "第①市場", "expected": "第1市場" },
    { "name": "全形空白與全形括號", "input": "臺中　第二市場（早市）", "expected": "台中第二市場早市" },
    { "name": "【】與中間點", "input": "【示意】東區・公有市場", "expected": "示意東區公有市場" },
    { "name": "「」、。", "input": "「大里」夜市、黃昏市場。", "expected": "大里夜市黃昏市場" },
    { "name": "- _ / \\ | ~ 〜", "input": "A-B_C/D\\E|F~G〜H", "expected": "abcdefgh" },
    { "name": "半形標點與空白", "input": " a . b , c ; d : e ! f ? ", "expected": "abcdef" },
    { "name": "各種括號與引號", "input": "《書》〈篇〉〔註〕『引』“雙”‘單’<x>[y]", "expected": "書篇註引雙單xy" },
    { "name": "破折號與間隔號", "input": "一–二—三‧四·五", "expected": "一二三四五" },
    { "name": "地址：空白與數字", "input": "臺中市 西屯區 測試路 1 號", "expected": "台中市西屯區測試路1號" },
    { "name": "Tab 與換行", "input": "北屯\t\n夜市", "expected": "北屯夜市" },
    { "name": "不換行空格 U+00A0（NFKC 轉成空白後移除）", "input": "Taichung City", "expected": "taichungcity" },
    { "name": "全形空白 U+3000", "input": "北屯　夜市", "expected": "北屯夜市" },
    { "name": "不在清單內的符號保留：&", "input": "7&8", "expected": "7&8" },
    { "name": "不在清單內的符號保留：%", "input": "100%", "expected": "100%" },
    { "name": "不在清單內的格式字元保留：軟連字號 U+00AD", "input": "a\u00ADb", "expected": "a\u00ADb" },
    { "name": "空字串", "input": "", "expected": "" },
    { "name": "ADV-07：字中間的 BOM U+FEFF（Excel／CSV 複製）", "input": "台中﻿市", "expected": "台中市" },
    { "name": "ADV-07：開頭的 BOM U+FEFF", "input": "﻿臺中市", "expected": "台中市" },
    { "name": "零寬空格 U+200B", "input": "臺​中", "expected": "台中" },
    { "name": "零寬不連字 U+200C", "input": "東‌區", "expected": "東區" },
    { "name": "零寬連字 U+200D", "input": "夜‍市", "expected": "夜市" },
    { "name": "字連接符 U+2060", "input": "市⁠場", "expected": "市場" },
    { "name": "只有零寬字元 → 空字串", "input": "​‌‍⁠﻿", "expected": "" },
    { "name": "零寬字元夾在全形空白與標點之間", "input": "【​示意﻿】　東區‍市場", "expected": "示意東區市場" }
  ]
}
$cases$::jsonb -> 'cases') as c;
-- <<< normalize_cases.json

grant select on normalize_cases to anon;

-- ---------------------------------------------------------------------
-- 共用字串：以 anon 身分（normalize_zh 是公開 RPC）逐組比對
-- ---------------------------------------------------------------------
set local role anon;

do $$
declare
  c record;
  v_actual text;
  v_n integer := 0;
begin
  for c in select * from normalize_cases loop
    v_actual := public.normalize_zh(c.input);
    assert v_actual is not distinct from c.expected,
      format('共用案例「%s」：normalize_zh(%L) 應為 %L，實際 %L', c.name, c.input, c.expected, v_actual);
    v_n := v_n + 1;
  end loop;
  -- 防止 JSON 解析成空表時「沒有斷言＝通過」
  assert v_n >= 25, '共用案例只有 ' || v_n || ' 組（JSON 沒有正確嵌入？）';
  assert exists (select 1 from normalize_cases where input like '%' || U&'\FEFF' || '%'), '共用案例要包含 U+FEFF（ADV-07）';
  assert exists (select 1 from normalize_cases where input like '%' || U&'\200B' || '%'), '共用案例要包含 U+200B';
end
$$;

-- ADV-07 的情境：從 CSV／網頁複製、夾著 BOM 的「臺中﻿市」也找得到臺中市
do $$
declare
  r record;
begin
  select * into r from public.search_places(U&'臺中\FEFF市') limit 1;
  assert r.kind = 'county' and r.id_or_code = '66000',
    'search_places(臺中+BOM+市) 第一筆應為臺中市，實際：' || coalesce(r.title, 'null');
  select * into r from public.search_places(U&'台\200B中\2060東區') limit 1;
  assert r.kind = 'district' and r.id_or_code = '66000020',
    'search_places(台+ZWSP+中+WJ+東區) 應找到東區，實際：' || coalesce(r.title, 'null');
end
$$;

-- 上限與零寬字元：10,000 個零寬字元可以（結果為空字串），10,001 個拒絕（22023）
do $$
begin
  assert public.normalize_zh(repeat(U&'\200B', 10000)) = '', '10,000 個零寬字元 → 空字串';
  perform vltest.expect_error(format('select public.normalize_zh(%L)', repeat(U&'\FEFF', 10001)), '22023',
    'normalize_zh 10,001 個 BOM');
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- 函式屬性沒有因為 create or replace 而改變（與 20261130000001／012 相同）
-- ---------------------------------------------------------------------
do $$
declare
  p record;
begin
  select pr.provolatile, pr.proisstrict, pr.proparallel, pr.prosecdef, pr.proconfig, l.lanname
    into p
    from pg_proc pr join pg_language l on l.oid = pr.prolang
   where pr.oid = 'public.normalize_zh(text)'::regprocedure;
  assert p.provolatile = 'i', 'normalize_zh 仍是 immutable';
  assert p.proisstrict, 'normalize_zh 仍是 strict';
  assert p.proparallel = 's', 'normalize_zh 仍是 parallel safe';
  assert not p.prosecdef, 'normalize_zh 不是 security definer';
  assert p.lanname = 'plpgsql', 'normalize_zh 仍是 plpgsql';
  assert p.proconfig = array['search_path=""'], 'normalize_zh 的 search_path 仍為空：' || coalesce(p.proconfig::text, 'null');
  assert has_function_privilege('anon', 'public.normalize_zh(text)', 'execute'), 'anon 可執行 normalize_zh';
  assert has_function_privilege('authenticated', 'public.normalize_zh(text)', 'execute'), 'authenticated 可執行 normalize_zh';
  assert has_function_privilege('service_role', 'public.normalize_zh(text)', 'execute'), 'service_role 可執行 normalize_zh';
  assert obj_description('public.normalize_zh(text)'::regprocedure, 'pg_proc') like '%U+FEFF%', '註解寫明零寬字元';

  -- 重算函式：只有擁有者能用
  select pr.prosecdef, pr.proconfig into p
    from pg_proc pr where pr.oid = 'private.refresh_venues_search_norm()'::regprocedure;
  assert not p.prosecdef, 'refresh_venues_search_norm 不是 security definer（以執行者身分改表）';
  assert p.proconfig = array['search_path=""'], 'refresh_venues_search_norm 的 search_path 為空';
  assert not has_function_privilege('anon', 'private.refresh_venues_search_norm()', 'execute'), 'anon 不可執行重算';
  assert not has_function_privilege('authenticated', 'private.refresh_venues_search_norm()', 'execute'),
    'authenticated 不可執行重算';
end
$$;

-- ---------------------------------------------------------------------
-- trigger 與唯一索引都用新規則：只差零寬字元的同區同名場地視為重複
-- ---------------------------------------------------------------------
do $$
declare
  v record;
begin
  insert into public.venues (id, name, aliases, venue_kind, location, location_method, status)
  values ('25252525-0000-4000-8000-000000000001', U&'測試\200B零寬\FEFF場地', array[U&'臺中\2060別名'],
          'public_market', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published');
  select * into v from public.venues where id = '25252525-0000-4000-8000-000000000001';
  assert v.search_norm = '測試零寬場地|台中別名', 'search_norm 去掉零寬字元：' || v.search_norm;

  perform vltest.expect_error(
    $q$insert into public.venues (name, venue_kind, location, location_method, status)
       values ('測試零寬場地', 'public_market', 'SRID=4326;POINT(120.69703 24.13733)', 'pin', 'published')$q$,
    '23505', '只差零寬字元的同區同名場地');
end
$$;

-- ---------------------------------------------------------------------
-- private.refresh_venues_search_norm()：重算舊資料，不跳版本、不改 updated_at、不寫稽核，trigger 恢復啟用
-- ---------------------------------------------------------------------
do $$
declare
  v_id constant uuid := '25252525-0000-4000-8000-000000000001';
  v_version integer;
  v_updated timestamptz;
  v_audit_total bigint;
  v_version_sum bigint;
  v_n integer;
  v_norm text;
begin
  -- migration 與 seed 之後，所有列都已一致
  assert private.refresh_venues_search_norm() = 0, '全部場地的 search_norm 應已是最新規則';

  -- 模擬「舊規則算出的值」：直接改 search_norm（t20 只在 name／aliases／address 變更時觸發，所以不會被改回）
  update public.venues set search_norm = U&'測試\200B零寬\FEFF場地|臺中\2060別名' where id = v_id;
  select version, updated_at into v_version, v_updated from public.venues where id = v_id;
  select count(*) into v_audit_total from private.audit_log;
  select sum(version) into v_version_sum from public.venues;

  v_n := private.refresh_venues_search_norm();
  assert v_n = 1, '只有 1 列需要重算，實際 ' || v_n;

  select search_norm into v_norm from public.venues where id = v_id;
  assert v_norm = '測試零寬場地|台中別名', '重算後 search_norm：' || v_norm;
  assert (select version from public.venues where id = v_id) = v_version, '重算不跳版本號';
  assert (select updated_at from public.venues where id = v_id) = v_updated, '重算不改 updated_at';
  assert (select sum(version) from public.venues) = v_version_sum, '其他場地的版本號也沒變';
  assert (select count(*) from private.audit_log) = v_audit_total, '重算不寫稽核紀錄';

  -- 停用的 trigger 已恢復
  assert (select tgenabled from pg_trigger where tgrelid = 'public.venues'::regclass and tgname = 't90_bump_version') = 'O',
    't90_bump_version 重算後恢復啟用';
  assert not exists (select 1 from pg_trigger where tgrelid = 'public.venues'::regclass and not tgisinternal and tgenabled <> 'O'),
    'venues 沒有任何 trigger 被留在停用狀態';

  -- 版本號照常運作
  update public.venues set description = '重算後的一般更新' where id = v_id;
  assert (select version from public.venues where id = v_id) = v_version + 1, '重算後一般更新照常 +1';

  -- 重跑沒有變化
  assert private.refresh_venues_search_norm() = 0, '重算可重跑，第二次 0 列';
end
$$;

rollback;
