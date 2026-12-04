-- =====================================================================
-- 測試 66：場地電話（20261204000003；ADR-0014 補充十六）
--   - 共用案例（src/lib/__tests__/fixtures/phone_cases.json，jest 也跑同一份）：private.parse_contact_phone 的
--     統一寫法與原因代碼；統一寫法再解析不變；private.contact_phone_message 與共用測試檔的 messages 相同；null 輸入
--   - private.require_contact_phone：可以 → 統一寫法；空的、null → null；看不懂 → 指定的錯誤碼與訊息
--   - 結構：三個輔助函式不可變、不是 SECURITY DEFINER、固定 search_path、anon／authenticated 不能直接呼叫；
--     trigger 函式是 SECURITY DEFINER；t15_contact_phone 是 BEFORE INSERT／UPDATE OF contact_phone 的列 trigger；
--     四支 App RPC 仍是 SECURITY DEFINER、anon 不能執行、authenticated 可以
--   - trigger：新增、修改都存成統一寫法；寫法不同但號碼一樣不加版本號；看不懂 → 22023、沒有寫入；空白 → null；
--     舊的看不懂的值：改其他欄位、或 set contact_phone = contact_phone 都不擋；管理員經 API 直接寫表也會整理與擋下
--   - admin_create_venue：選填電話存成統一寫法；null、沒送 → null；看不懂、不是文字 → PT400 且什麼都沒寫入
--   - admin_update_venue：沒送電話＝不改（舊版 App）；送了＝改成統一寫法、null＝清空；只改電話也算有改；
--     號碼一樣只是寫法不同＝內容一樣（PT400）；看不懂、不是文字 → PT400 且沒有寫入；回傳有 contact_phone；
--     舊的看不懂的電話：舊版 App 改名稱照樣可以、電話不變；舊的沒整理過的電話：寫法不同算一樣、一起改時整理好
--   - admin_fix_venue_typo：回傳有 contact_phone（不變）；送電話 → PT400
--   - private.import_clean_venue：統一寫法；只有空白的拿掉；JSON null 留著；不是文字、看不懂 → 22023
--   - admin_export_venues：rows 有 contact_phone（沒有電話是 null）
--   - anon 從 v_venue_cards 讀得到公開場地的電話
-- 下方標記之間的區塊由 scripts/db/gen-phone-cases.mjs 產生（npm run db:gen-phone），jest 會檢查它與 JSON 原文一致。
-- 全部在交易內執行，最後 rollback。
-- =====================================================================
\o /dev/null
begin;

do $$ begin perform vltest.create_users(); end $$;

-- >>> phone_cases.json
-- 由 scripts/db/gen-phone-cases.mjs 從 src/lib/__tests__/fixtures/phone_cases.json 產生，勿手改（改 JSON 後執行 npm run db:gen-phone）
create temporary table phone_fixture on commit drop as
select $cases$
{
  "$comment": "parseContactPhone（App，src/lib/contactPhone.ts）與 private.parse_contact_phone（DB，migration 20261204000003）共用的測試案例（ADR-0014 補充十六）。jest：src/lib/__tests__/contactPhone.test.ts；SQL：supabase/tests/66_contact_phone.sql（改完本檔執行 npm run db:gen-phone 同步，jest 會檢查兩邊一致）。phone 是統一寫法（存進資料庫的值），problem 是原因代碼（訊息在 messages，兩邊都要相同）；兩個都是 null 表示沒有電話（空的）。看不見的字元一律寫成 \\uXXXX。null 輸入（兩邊都回沒有電話）各自另外測試。",
  "messages": {
    "too_long": "電話太長了：只填一支電話的號碼，分機寫在後面（例：04-2222-3333 轉 123）。",
    "multiple": "電話只能填一支：請留管理或主辦單位最主要的那一支。",
    "international": "電話請用國內的寫法：+886 換成 0（例：+886-4-2222-3333 寫成 04-2222-3333）。",
    "format": "電話看不懂：只填號碼、不加說明文字（例：04-2222-3333、0912-345-678，分機寫成 04-2222-3333 轉 123）。",
    "area_code": "電話要從區碼寫起（例：04-2222-3333）；手機寫成 0912-345-678。",
    "length": "電話的位數不對：市話連區碼是 9 或 10 碼（例：04-2222-3333），手機是 10 碼（例：0912-345-678）。",
    "ext": "電話的分機要是 1 到 6 位數字（例：04-2222-3333 轉 123）。"
  },
  "cases": [
    { "name": "臺中市話（連字號）", "input": "04-2222-3333", "phone": "04-2222-3333", "problem": null },
    { "name": "沒有連字號", "input": "0422223333", "phone": "04-2222-3333", "problem": null },
    { "name": "括號區碼", "input": "(04)2222-3333", "phone": "04-2222-3333", "problem": null },
    { "name": "括號後有空白", "input": "(02) 2720-8889", "phone": "02-2720-8889", "problem": null },
    { "name": "全形括號、數字、連字號", "input": "（０４）２２２２－３３３３", "phone": "04-2222-3333", "problem": null },
    { "name": "空白分隔", "input": "04 2222 3333", "phone": "04-2222-3333", "problem": null },
    { "name": "點分隔", "input": "04.2222.3333", "phone": "04-2222-3333", "problem": null },
    { "name": "頭尾全形空白", "input": "\u300004-2222-3333\u3000", "phone": "04-2222-3333", "problem": null },
    { "name": "頭尾 Tab 與換行", "input": "\u000904-2222-3333\u000A", "phone": "04-2222-3333", "problem": null },
    { "name": "破折號（U+2013）", "input": "04–2222–3333", "phone": "04-2222-3333", "problem": null },
    { "name": "減號（U+2212）", "input": "04−2222−3333", "phone": "04-2222-3333", "problem": null },
    { "name": "夾帶零寬空白", "input": "04-22\u200B22-3333", "phone": "04-2222-3333", "problem": null },
    { "name": "開頭 BOM", "input": "\uFEFF04-2222-3333", "phone": "04-2222-3333", "problem": null },
    { "name": "不斷行空白", "input": "04\u00A02222\u00A03333", "phone": "04-2222-3333", "problem": null },
    { "name": "分機 #", "input": "04-2222-3333#123", "phone": "04-2222-3333 轉 123", "problem": null },
    { "name": "分機「轉」（統一寫法本身）", "input": "04-2222-3333 轉 123", "phone": "04-2222-3333 轉 123", "problem": null },
    { "name": "轉分機", "input": "04-2222-3333轉分機123", "phone": "04-2222-3333 轉 123", "problem": null },
    { "name": "分機加全形冒號", "input": "04-2222-3333 分機：88", "phone": "04-2222-3333 轉 88", "problem": null },
    { "name": "ext.", "input": "04-2222-3333 ext. 5", "phone": "04-2222-3333 轉 5", "problem": null },
    { "name": "EXT 大寫", "input": "04-2222-3333 EXT 5", "phone": "04-2222-3333 轉 5", "problem": null },
    { "name": "Extension", "input": "04-2222-3333 Extension 5", "phone": "04-2222-3333 轉 5", "problem": null },
    { "name": "全形＃", "input": "04-2222-3333＃9", "phone": "04-2222-3333 轉 9", "problem": null },
    { "name": "分機 6 位（上限）", "input": "04-2222-3333#123456", "phone": "04-2222-3333 轉 123456", "problem": null },
    { "name": "彰化（04 加 7 碼）", "input": "04-7222151", "phone": "04-722-2151", "problem": null },
    { "name": "臺北（02 加 8 碼）", "input": "02-27208889", "phone": "02-2720-8889", "problem": null },
    { "name": "桃園（03 加 7 碼）", "input": "03-3322101", "phone": "03-332-2101", "problem": null },
    { "name": "苗栗（037 加 6 碼）", "input": "037-322150", "phone": "037-322-150", "problem": null },
    { "name": "南投（049 加 7 碼）", "input": "(049)2222106", "phone": "049-222-2106", "problem": null },
    { "name": "臺東（089 加 6 碼）", "input": "089-326141", "phone": "089-326-141", "problem": null },
    { "name": "金門（082 加 6 碼）", "input": "082318823", "phone": "082-318-823", "problem": null },
    { "name": "馬祖（0836 加 5 碼）", "input": "0836-22381", "phone": "0836-22381", "problem": null },
    { "name": "烏坵（0826 加 5 碼）", "input": "0826-88123", "phone": "0826-88123", "problem": null },
    { "name": "手機", "input": "0912345678", "phone": "0912-345-678", "problem": null },
    { "name": "手機（連字號）", "input": "0912-345-678", "phone": "0912-345-678", "problem": null },
    { "name": "免付費 0800", "input": "0800-123-456", "phone": "0800-123-456", "problem": null },
    { "name": "免付費 0809", "input": "0809091234", "phone": "0809-091-234", "problem": null },
    { "name": "寬鬆：臺中市話少一碼也收（9 碼）", "input": "04-2222-333", "phone": "04-222-2333", "problem": null },
    { "name": "整理後剛好 40 字（上限）", "input": "0 - 4 - 2 - 2 - 2 - 2 - 3 - 3 - 3 - 3 #1", "phone": "04-2222-3333 轉 1", "problem": null },
    { "name": "原始剛好 100 字（上限，頭尾是空白）", "input": "                                            04-2222-3333                                            ", "phone": "04-2222-3333", "problem": null },
    { "name": "空字串", "input": "", "phone": null, "problem": null },
    { "name": "只有空白（含全形空白）", "input": " \u3000 ", "phone": null, "problem": null },
    { "name": "只有零寬字元", "input": "\u200B\uFEFF", "phone": null, "problem": null },
    { "name": "國際碼 +886", "input": "+886-4-2222-3333", "phone": null, "problem": "international" },
    { "name": "國際碼 00886", "input": "00886422223333", "phone": null, "problem": "international" },
    { "name": "國碼 886 沒有加號", "input": "886-4-2222-3333", "phone": null, "problem": "international" },
    { "name": "沒有區碼", "input": "2222-3333", "phone": null, "problem": "area_code" },
    { "name": "短碼 1999", "input": "1999", "phone": null, "problem": "area_code" },
    { "name": "沒有 01 開頭的區碼", "input": "01-2222-3333", "phone": null, "problem": "area_code" },
    { "name": "市話多一碼", "input": "04-2222-33333", "phone": null, "problem": "length" },
    { "name": "太短", "input": "04-222", "phone": null, "problem": "length" },
    { "name": "手機少一碼", "input": "0912-345-67", "phone": null, "problem": "length" },
    { "name": "手機多一碼", "input": "0912-345-6789", "phone": null, "problem": "length" },
    { "name": "0800 少一碼", "input": "0800-123-45", "phone": null, "problem": "length" },
    { "name": "網路電話 070", "input": "070-1234-5678", "phone": null, "problem": "length" },
    { "name": "兩支（頓號）", "input": "04-2222-3333、04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（全形逗號）", "input": "04-2222-3333，0912-345-678", "phone": null, "problem": "multiple" },
    { "name": "兩支（分號）", "input": "04-2222-3333;04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（全形斜線）", "input": "04-2222-3333／4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（直線）", "input": "04-2222-3333|04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "號碼範圍（全形波浪號）", "input": "04-2222-3333～5", "phone": null, "problem": "multiple" },
    { "name": "號碼範圍（〜）", "input": "04-2222-3333〜5", "phone": null, "problem": "multiple" },
    { "name": "兩支（&）", "input": "04-2222-3333 & 04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（或）", "input": "04-2222-3333 或 0912-345-678", "phone": null, "problem": "multiple" },
    { "name": "兩支（及）", "input": "04-2222-3333及04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（和）", "input": "04-2222-3333和04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（與）", "input": "04-2222-3333與04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（空白隔開）", "input": "04-2222-3333 04-2222-4444", "phone": null, "problem": "multiple" },
    { "name": "兩支（換行隔開）", "input": "04-2222-3333\u000A0912-345-678", "phone": null, "problem": "multiple" },
    { "name": "分機後面沒有數字", "input": "04-2222-3333#", "phone": null, "problem": "ext" },
    { "name": "分機 7 位", "input": "04-2222-3333#1234567", "phone": null, "problem": "ext" },
    { "name": "分機有連字號", "input": "04-2222-3333 轉 12-3", "phone": null, "problem": "ext" },
    { "name": "兩個分機", "input": "04-2222-3333 #123 #4", "phone": null, "problem": "ext" },
    { "name": "只有分機", "input": "#123", "phone": null, "problem": "format" },
    { "name": "前面寫「電話：」", "input": "電話：04-2222-3333", "phone": null, "problem": "format" },
    { "name": "後面加說明", "input": "04-2222-3333（管理室）", "phone": null, "problem": "format" },
    { "name": "說明裡有波浪號（不是兩支）", "input": "04-2222-3333（平日 9:00~17:00）", "phone": null, "problem": "format" },
    { "name": "英文字", "input": "04-CALL-NOW", "phone": null, "problem": "format" },
    { "name": "分機有字母", "input": "04-2222-3333 轉 12a", "phone": null, "problem": "format" },
    { "name": "只有符號", "input": "()-", "phone": null, "problem": "format" },
    { "name": "星號", "input": "04-2222-3333*123", "phone": null, "problem": "format" },
    { "name": "整理後 41 字", "input": "0 - 4 - 2 - 2 - 2 - 2 - 3 - 3 - 3 - 3 #12", "phone": null, "problem": "too_long" },
    { "name": "整理後超過 40 字（加了很長的說明）", "input": "04-2222-3333 轉 123（平日上午九點到下午五點，假日請改打管理委員會手機）", "phone": null, "problem": "too_long" },
    { "name": "原始 101 字（大多是空白也不行）", "input": "                                             04-2222-3333                                            ", "phone": null, "problem": "too_long" }
  ]
}
$cases$::jsonb as doc;
-- <<< phone_cases.json

-- ---------------------------------------------------------------------
-- 測試輔助（交易結束就消失）
-- ---------------------------------------------------------------------
insert into public.data_sources (kind, title) values ('field_visit', '電話測試來源');
create function vltest.ph_src() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.data_sources s where s.title = '電話測試來源'
$$;
-- 測試場地的 id（建立時存在交易設定裡：改名之後還找得到）
create function vltest.ph(p_key text) returns uuid language sql stable as $$
  select pg_catalog.current_setting('vltest.ph_' || p_key)::uuid
$$;
-- 建一個東區的公開場地（確認時間 200 天前、官方確認）；電話照 trigger 的規則寫入
create function vltest.ph_mk(p_key text, p_name text, p_phone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  insert into public.venues (name, location, location_method, status, legal_basis, venue_kind, address, manager_org,
                             contact_phone, source_id, verification_level, verified_at)
  values (p_name, 'SRID=4326;POINT(120.69786 24.13716)', 'pin', 'published', 'public_market', 'public_market',
          '臺中市東區電話路1號', '電話測試管理委員會', p_phone, vltest.ph_src(), 'official_confirmed',
          pg_catalog.now() - interval '200 days')
  returning id into v;
  perform pg_catalog.set_config('vltest.ph_' || p_key, v::text, true);
  return v;
end
$$;
-- 繞過 RLS 讀（管理員、anon 身分下也能檢查）
create function vltest.ph_phone_by_id(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select v.contact_phone from public.venues v where v.id = p_id
$$;
create function vltest.ph_phone(p_key text) returns text
language sql stable as $$ select vltest.ph_phone_by_id(vltest.ph(p_key)) $$;
create function vltest.ph_ver(p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select v.version from public.venues v where v.id = vltest.ph(p_key)
$$;
create function vltest.ph_venue(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(v) from public.venues v where v.id = vltest.ph(p_key)
$$;
create function vltest.ph_msg(p_problem text) returns text
language sql stable security definer set search_path = '' as $$
  select private.contact_phone_message(p_problem)
$$;
-- 場地、來源、稽核的完整狀態（失敗時要完全沒變）
create function vltest.ph_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'venues', (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.id) from public.venues v),
    'sources', (select pg_catalog.count(*) from public.data_sources),
    'audit', (select pg_catalog.count(*) from private.audit_log))
$$;
-- 預期失敗：錯誤碼、訊息（like），並確認什麼都沒變
create function vltest.ph_expect(p_sql text, p_state text, p_msg_like text, p_label text)
returns void language plpgsql as $$
declare
  v_before jsonb := vltest.ph_state();
  v_state text;
  v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_state <> p_state or v_msg not like p_msg_like then
      raise exception 'TEST FAIL [%]: 預期 % 「%」，實際 % 「%」', p_label, p_state, p_msg_like, v_state, v_msg;
    end if;
    if vltest.ph_state() <> v_before then
      raise exception 'TEST FAIL [%]: 失敗了卻有寫入', p_label;
    end if;
    return;
  end;
  raise exception 'TEST FAIL [%]: 預期失敗但成功了', p_label;
end
$$;
-- 一份完整的基本資料（預設＝ph_mk 建的內容，只換名稱就是「沒改」；七個鍵，沒有電話＝舊版 App）
create function vltest.ph_body(p_name text, p_extra jsonb default '{}') returns jsonb
language sql stable as $$
  select pg_catalog.jsonb_build_object(
    'name', p_name, 'venue_kind', 'public_market', 'legal_basis', 'public_market', 'address', '臺中市東區電話路1號',
    'manager_org', '電話測試管理委員會', 'website_url', null, 'social_url', null) || p_extra
$$;
-- 新增場地的內容（東區、公開、已查證）
create function vltest.ph_new(p_name text, p_extra jsonb default '{}') returns jsonb
language sql stable as $$
  select pg_catalog.jsonb_build_object(
    'name', p_name, 'venue_kind', 'public_market', 'legal_basis', 'public_market',
    'lng', 120.69786, 'lat', 24.13716, 'status', 'published') || p_extra
$$;
grant execute on all functions in schema vltest to anon, authenticated;

-- 測試場地
do $$
begin
  perform vltest.ph_mk('trig', '電話測試觸發');
  perform vltest.ph_mk('legacy', '電話測試舊資料');
  perform vltest.ph_mk('legacy2', '電話測試舊寫法');
  perform vltest.ph_mk('direct', '電話測試直接寫入');
  perform vltest.ph_mk('upd', '電話測試修改', '04-2222-3333');
  perform vltest.ph_mk('typo', '電話測試錯字', '0800-123-456');
  perform vltest.ph_mk('none', '電話測試沒有電話');
end
$$;
-- 這支 migration 之前存進去的舊值（沒有檢查過）：暫停 trigger 直接寫
alter table public.venues disable trigger t15_contact_phone;
update public.venues set contact_phone = '請洽管理室' where id = vltest.ph('legacy');
update public.venues set contact_phone = '0422223333' where id = vltest.ph('legacy2');
alter table public.venues enable trigger t15_contact_phone;

-- ---------------------------------------------------------------------
-- 共用案例：統一寫法、原因代碼；統一寫法再解析不變
-- ---------------------------------------------------------------------
do $$
declare
  c jsonb;
  r record;
  v_fail text[] := '{}';
  v_n int := 0;
begin
  for c in select e from phone_fixture f, pg_catalog.jsonb_array_elements(f.doc -> 'cases') as e loop
    select p.phone, p.problem into r from private.parse_contact_phone(c ->> 'input') as p;
    if r.phone is distinct from (c ->> 'phone') or r.problem is distinct from (c ->> 'problem') then
      v_fail := v_fail || pg_catalog.format('%s：預期 (%s, %s)，實際 (%s, %s)', c ->> 'name',
        coalesce(c ->> 'phone', 'null'), coalesce(c ->> 'problem', 'null'),
        coalesce(r.phone, 'null'), coalesce(r.problem, 'null'));
    end if;
    if c ->> 'phone' is not null then
      select p.phone, p.problem into r from private.parse_contact_phone(c ->> 'phone') as p;
      if r.phone is distinct from (c ->> 'phone') or r.problem is not null then
        v_fail := v_fail || pg_catalog.format('%s：統一寫法再解析變成 (%s, %s)', c ->> 'name',
          coalesce(r.phone, 'null'), coalesce(r.problem, 'null'));
      end if;
    end if;
    v_n := v_n + 1;
  end loop;
  assert v_n >= 80, '共用案例只有 ' || v_n || ' 組';
  assert pg_catalog.cardinality(v_fail) = 0, '共用案例不符：' || pg_catalog.array_to_string(v_fail, '；');
end
$$;

-- 訊息與共用測試檔相同；null 輸入
do $$
declare
  m record;
  v_n int := 0;
  r record;
begin
  for m in select e.key, e.value from phone_fixture f, pg_catalog.jsonb_each_text(f.doc -> 'messages') as e loop
    assert private.contact_phone_message(m.key) = m.value, '訊息不同：' || m.key;
    v_n := v_n + 1;
  end loop;
  assert v_n = 7, '訊息有 7 種，實際 ' || v_n;
  assert private.contact_phone_message('no_such_problem') is null, '不認得的原因回 null';
  assert not exists (
    select 1 from phone_fixture f, pg_catalog.jsonb_array_elements(f.doc -> 'cases') as e
    where e ->> 'problem' is not null and not (f.doc -> 'messages') ? (e ->> 'problem')), '案例用到的原因都有訊息';
  select p.phone, p.problem into r from private.parse_contact_phone(null) as p;
  assert r.phone is null and r.problem is null, 'null → 沒有電話';
end
$$;

-- require_contact_phone
do $$
declare
  v_state text;
  v_msg text;
begin
  assert private.require_contact_phone('(04)2222-3333#5', 'PT400') = '04-2222-3333 轉 5', '可以 → 統一寫法';
  assert private.require_contact_phone(U&' \3000 ', 'PT400') is null, '只有空白 → null';
  assert private.require_contact_phone(null, 'PT400') is null, 'null → null';

  v_state := null;
  begin
    perform private.require_contact_phone('04-2222-3333、04-2222-4444', 'PT400');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  assert v_state = 'PT400' and v_msg = private.contact_phone_message('multiple'),
    'PT400 與訊息：' || coalesce(v_state, '沒有錯誤') || ' ' || coalesce(v_msg, '');

  v_state := null;
  begin
    perform private.require_contact_phone('1999', '22023');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  assert v_state = '22023' and v_msg = private.contact_phone_message('area_code'),
    '22023 與訊息：' || coalesce(v_state, '沒有錯誤') || ' ' || coalesce(v_msg, '');
end
$$;

-- ---------------------------------------------------------------------
-- 結構與權限
-- ---------------------------------------------------------------------
do $$
declare
  f regprocedure;
  v_attnum int2;
begin
  foreach f in array array['private.parse_contact_phone(text)'::regprocedure,
                           'private.contact_phone_message(text)'::regprocedure,
                           'private.require_contact_phone(text,text)'::regprocedure] loop
    assert (select p.provolatile = 'i' and not p.prosecdef and 'search_path=""' = any (p.proconfig)
              from pg_proc p where p.oid = f), f::text || ' 不可變、不是 SECURITY DEFINER、固定 search_path';
    assert not pg_catalog.has_function_privilege('anon', f, 'execute')
       and not pg_catalog.has_function_privilege('authenticated', f, 'execute'), f::text || ' 不能直接呼叫';
  end loop;

  f := 'private.tg_venues_contact_phone()'::regprocedure;
  assert (select p.prosecdef and 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = f),
    'trigger 函式是 SECURITY DEFINER、固定 search_path';
  assert not pg_catalog.has_function_privilege('anon', f, 'execute')
     and not pg_catalog.has_function_privilege('authenticated', f, 'execute'), 'trigger 函式不能直接呼叫';

  -- tgtype：1 列、2 BEFORE、4 INSERT、8 DELETE、16 UPDATE、32 TRUNCATE、64 INSTEAD
  select a.attnum into v_attnum from pg_attribute a
   where a.attrelid = 'public.venues'::regclass and a.attname = 'contact_phone';
  -- tgattr 是 int2vector（下界 0），轉成陣列後不能直接跟 array[...] 比（下界不同就不相等）
  assert (select t.tgtype = (1 | 2 | 4 | 16) and pg_catalog.cardinality(t.tgattr::int2[]) = 1
              and v_attnum = any (t.tgattr::int2[]) and t.tgenabled = 'O'
              and t.tgfoid = f
            from pg_trigger t
           where t.tgrelid = 'public.venues'::regclass and t.tgname = 't15_contact_phone'),
    't15_contact_phone：BEFORE INSERT／UPDATE OF contact_phone、每列、啟用中';

  foreach f in array array['public.admin_create_venue(jsonb,text,text)'::regprocedure,
                           'public.admin_update_venue(uuid,integer,jsonb,text,text)'::regprocedure,
                           'public.admin_fix_venue_typo(uuid,integer,jsonb)'::regprocedure,
                           'public.admin_export_venues(text,integer)'::regprocedure] loop
    assert (select p.prosecdef and 'search_path=""' = any (p.proconfig) from pg_proc p where p.oid = f),
      f::text || ' 是 SECURITY DEFINER、固定 search_path';
    assert not pg_catalog.has_function_privilege('anon', f, 'execute')
       and pg_catalog.has_function_privilege('authenticated', f, 'execute'), f::text || ' 權限沒變';
  end loop;
  assert not pg_catalog.has_function_privilege('authenticated', 'private.import_clean_venue(jsonb)', 'execute'),
    'import_clean_venue 不能直接呼叫';
end
$$;

-- ---------------------------------------------------------------------
-- trigger（超級使用者直接寫；trigger 照常執行）
-- ---------------------------------------------------------------------
do $$
declare
  v_id uuid := vltest.ph('trig');
  v_ver int;
  v_state text;
  v_msg text;
begin
  assert vltest.ph_mk('trig_new', '電話測試觸發新增', '(04)2222-3333 分機 5') is not null;
  assert vltest.ph_phone('trig_new') = '04-2222-3333 轉 5', '新增時存成統一寫法：' || vltest.ph_phone('trig_new');

  v_ver := vltest.ph_ver('trig');
  update public.venues set contact_phone = '0912345678' where id = v_id;
  assert vltest.ph_phone('trig') = '0912-345-678' and vltest.ph_ver('trig') = v_ver + 1, '修改時存成統一寫法、版本號＋1';

  update public.venues set contact_phone = '0912 345 678' where id = v_id;
  assert vltest.ph_phone('trig') = '0912-345-678' and vltest.ph_ver('trig') = v_ver + 1,
    '寫法不同但號碼一樣：不加版本號';

  v_state := null;
  begin
    update public.venues set contact_phone = '04-2222-3333（管理室）' where id = v_id;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  assert v_state = '22023' and v_msg = private.contact_phone_message('format'),
    'trigger 擋下看不懂的電話：' || coalesce(v_state, '沒有錯誤') || ' ' || coalesce(v_msg, '');
  assert vltest.ph_phone('trig') = '0912-345-678' and vltest.ph_ver('trig') = v_ver + 1, '擋下後沒有改到';

  update public.venues set contact_phone = U&' \3000 ' where id = v_id;
  assert vltest.ph_phone('trig') is null and vltest.ph_ver('trig') = v_ver + 2, '只有空白 → 沒有電話';

  -- 舊的看不懂的值：改其他欄位、或 RPC 那樣把電話原樣寫回去，都不擋
  update public.venues set description = '改別的欄位' where id = vltest.ph('legacy');
  update public.venues set contact_phone = contact_phone, manager_org = '電話測試舊資料管委會'
   where id = vltest.ph('legacy');
  assert vltest.ph_phone('legacy') = '請洽管理室', '舊的看不懂的值留著（App 不顯示按鈕）';
end
$$;

-- 管理員經 API 直接寫表（RLS venues_admin_all）：trigger 是 SECURITY DEFINER，照樣整理與擋下
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
update public.venues set contact_phone = '(04) 2222 3333' where id = vltest.ph('direct');
do $$
begin
  assert vltest.ph_phone('direct') = '04-2222-3333', '管理員直接寫入也整理成統一寫法：' || vltest.ph_phone('direct');
  perform vltest.ph_expect(pg_catalog.format('update public.venues set contact_phone = %L where id = %L',
                                             '+886-4-2222-3333', vltest.ph('direct')),
                           '22023', vltest.ph_msg('international'), '管理員直接寫入國際寫法');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- admin_create_venue
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_create_venue(vltest.ph_new('電話新增一', '{"contact_phone": " (04) 2222-3333 轉分機 12 "}'),
                                     'phone');
  assert vltest.ph_phone_by_id((v_res ->> 'id')::uuid) = '04-2222-3333 轉 12', '新增：存成統一寫法';

  v_res := public.admin_create_venue(vltest.ph_new('電話新增二', '{"contact_phone": null}'), 'phone');
  assert vltest.ph_phone_by_id((v_res ->> 'id')::uuid) is null, '新增：null → 沒有電話';

  v_res := public.admin_create_venue(vltest.ph_new('電話新增三'), 'onsite');
  assert vltest.ph_phone_by_id((v_res ->> 'id')::uuid) is null, '新增：沒送 → 沒有電話';

  v_res := public.admin_create_venue(vltest.ph_new('電話新增四', '{"contact_phone": "0912-345-678"}'), 'phone');
  assert vltest.ph_phone_by_id((v_res ->> 'id')::uuid) = '0912-345-678', '新增：手機照收';

  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_create_venue(%L::jsonb, %L)',
      vltest.ph_new('電話新增錯誤', '{"contact_phone": "04-2222-3333、04-2222-4444"}'), 'phone'),
    'PT400', vltest.ph_msg('multiple'), '新增：兩支電話');
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_create_venue(%L::jsonb, %L)',
      vltest.ph_new('電話新增錯誤', '{"contact_phone": 422223333}'), 'phone'),
    'PT400', '電話必須是文字', '新增：電話不是文字');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- admin_update_venue
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
  v_ver int;
  v_before jsonb;
begin
  -- 舊版 App（七個鍵）：電話不變
  v_ver := vltest.ph_ver('upd');
  v_res := public.admin_update_venue(vltest.ph('upd'), v_ver, vltest.ph_body('電話測試修改甲'), 'phone');
  assert vltest.ph_phone('upd') = '04-2222-3333' and v_res ->> 'contact_phone' = '04-2222-3333',
    '沒送電話＝不改：' || v_res::text;
  assert (v_res ->> 'version')::int = v_ver + 1, '版本號＋1';

  -- 只改電話也算有改：換來源、確認時間＝現在
  v_before := vltest.ph_venue('upd');
  v_res := public.admin_update_venue(vltest.ph('upd'), (v_res ->> 'version')::int,
                                     vltest.ph_body('電話測試修改甲', '{"contact_phone": "0912345678"}'), 'phone');
  assert vltest.ph_phone('upd') = '0912-345-678' and v_res ->> 'contact_phone' = '0912-345-678', '只改電話：' || v_res::text;
  -- 同一個交易裡 now() 不變（上一步已經把確認時間改成現在），所以看來源有沒有換
  assert (v_res ->> 'source_id') is distinct from (v_before ->> 'source_id')
     and (v_res ->> 'verified_at')::timestamptz = pg_catalog.now(), '換了來源、確認時間是現在';

  -- 號碼一樣只是寫法不同、沒送電話且其他沒改 → 內容一樣
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_update_venue(%L, %s, %L::jsonb, %L)', vltest.ph('upd'), vltest.ph_ver('upd'),
      vltest.ph_body('電話測試修改甲', '{"contact_phone": "0912 345 678"}'), 'phone'),
    'PT400', '內容和原本一樣%', '修改：電話寫法不同算一樣');
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_update_venue(%L, %s, %L::jsonb, %L)', vltest.ph('upd'), vltest.ph_ver('upd'),
      vltest.ph_body('電話測試修改甲'), 'phone'),
    'PT400', '內容和原本一樣%', '修改：舊版 App 什麼都沒改');

  -- 看不懂、不是文字、不允許的鍵 → PT400，什麼都沒寫入
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_update_venue(%L, %s, %L::jsonb, %L)', vltest.ph('upd'), vltest.ph_ver('upd'),
      vltest.ph_body('電話測試修改乙', '{"contact_phone": "04-CALL-NOW"}'), 'phone'),
    'PT400', vltest.ph_msg('format'), '修改：看不懂的電話');
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_update_venue(%L, %s, %L::jsonb, %L)', vltest.ph('upd'), vltest.ph_ver('upd'),
      vltest.ph_body('電話測試修改乙', '{"contact_phone": ["0912345678"]}'), 'phone'),
    'PT400', '電話必須是文字', '修改：電話不是文字');
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_update_venue(%L, %s, %L::jsonb, %L)', vltest.ph('upd'), vltest.ph_ver('upd'),
      vltest.ph_body('電話測試修改乙', '{"phone": "0912345678"}'), 'phone'),
    'PT400', '不允許的欄位：phone', '修改：不認得的鍵');

  -- null＝清空
  v_res := public.admin_update_venue(vltest.ph('upd'), vltest.ph_ver('upd'),
                                     vltest.ph_body('電話測試修改甲', '{"contact_phone": null}'), 'onsite');
  assert vltest.ph_phone('upd') is null and v_res ? 'contact_phone' and v_res -> 'contact_phone' = 'null'::jsonb,
    'null＝清空：' || v_res::text;

  -- 舊的看不懂的電話：舊版 App 改名稱照樣可以、電話不變；新版 App 原樣送回 → 訊息說看不懂
  v_res := public.admin_update_venue(vltest.ph('legacy'), vltest.ph_ver('legacy'), vltest.ph_body('電話測試舊資料改名'),
                                     'phone');
  assert vltest.ph_phone('legacy') = '請洽管理室' and v_res ->> 'contact_phone' = '請洽管理室', '舊的電話留著';
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_update_venue(%L, %s, %L::jsonb, %L)', vltest.ph('legacy'),
      vltest.ph_ver('legacy'), vltest.ph_body('電話測試舊資料改名', '{"contact_phone": "請洽管理室"}'), 'phone'),
    'PT400', vltest.ph_msg('format'), '修改：舊的看不懂的電話原樣送回');

  -- 舊的沒整理過的電話（0422223333）：寫法不同算一樣；跟名稱一起改時整理成統一寫法
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_update_venue(%L, %s, %L::jsonb, %L)', vltest.ph('legacy2'),
      vltest.ph_ver('legacy2'), vltest.ph_body('電話測試舊寫法', '{"contact_phone": "04-2222-3333"}'), 'phone'),
    'PT400', '內容和原本一樣%', '修改：舊電話整理後一樣');
  v_res := public.admin_update_venue(vltest.ph('legacy2'), vltest.ph_ver('legacy2'),
                                     vltest.ph_body('電話測試舊寫法改名', '{"contact_phone": "04-2222-3333"}'), 'phone');
  assert vltest.ph_phone('legacy2') = '04-2222-3333', '一起改時整理好：' || coalesce(vltest.ph_phone('legacy2'), 'null');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- admin_fix_venue_typo：回傳有電話（不變）；不能改電話
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_res jsonb;
begin
  v_res := public.admin_fix_venue_typo(vltest.ph('typo'), vltest.ph_ver('typo'),
    pg_catalog.jsonb_build_object('name', '電話測試錯字改', 'address', '臺中市東區電話路1號', 'manager_org', '電話測試管理委員會'));
  assert v_res ->> 'contact_phone' = '0800-123-456' and vltest.ph_phone('typo') = '0800-123-456', '只改錯字：電話不變';
  perform vltest.ph_expect(
    pg_catalog.format('select public.admin_fix_venue_typo(%L, %s, %L::jsonb)', vltest.ph('typo'), vltest.ph_ver('typo'),
      pg_catalog.jsonb_build_object('name', '電話測試錯字再改', 'address', '臺中市東區電話路1號',
                                    'manager_org', '電話測試管理委員會', 'contact_phone', '0800-123-457')),
    'PT400', '只改錯字只能改名稱、地址、管理單位%', '只改錯字：送電話');
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- private.import_clean_venue（CSV 匯入的場地列）
-- ---------------------------------------------------------------------
do $$
declare
  v_state text;
  v_msg text;
begin
  assert private.import_clean_venue('{"name": "甲", "contact_phone": " (04)2222-3333 #9 "}')
         = '{"name": "甲", "contact_phone": "04-2222-3333 轉 9"}'::jsonb, '匯入：存成統一寫法';
  assert private.import_clean_venue(pg_catalog.jsonb_build_object('name', '甲', 'contact_phone', U&'\3000 '))
         = '{"name": "甲"}'::jsonb, '匯入：只有空白的拿掉';
  assert private.import_clean_venue('{"name": "甲", "contact_phone": null}')
         = '{"name": "甲", "contact_phone": null}'::jsonb, '匯入：JSON null 留著（同其他欄位）';

  v_state := null;
  begin
    perform private.import_clean_venue('{"contact_phone": 422223333}');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  assert v_state = '22023' and v_msg = '電話要是文字', '匯入：不是文字：' || coalesce(v_state, '沒有錯誤');

  v_state := null;
  begin
    perform private.import_clean_venue('{"contact_phone": "04-2222-3333 或 0912-345-678"}');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  assert v_state = '22023' and v_msg = private.contact_phone_message('multiple'),
    '匯入：兩支電話：' || coalesce(v_state, '沒有錯誤') || ' ' || coalesce(v_msg, '');
end
$$;

-- ---------------------------------------------------------------------
-- admin_export_venues：rows 有 contact_phone
-- ---------------------------------------------------------------------
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
do $$
declare
  v_rows jsonb := public.admin_export_venues(null, 500) -> 'rows';
  v_typo jsonb;
  v_none jsonb;
begin
  select e into v_typo from pg_catalog.jsonb_array_elements(v_rows) as e where e ->> 'name' = '電話測試錯字改';
  select e into v_none from pg_catalog.jsonb_array_elements(v_rows) as e where e ->> 'name' = '電話測試沒有電話';
  assert v_typo ->> 'contact_phone' = '0800-123-456', '匯出：有電話：' || coalesce(v_typo::text, 'null');
  assert v_none ? 'contact_phone' and v_none -> 'contact_phone' = 'null'::jsonb, '匯出：沒有電話是 null';
end
$$;
reset role;

-- ---------------------------------------------------------------------
-- anon 從 v_venue_cards 讀得到公開場地的電話（App 場地頁的查詢欄位）
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  assert (select c.contact_phone from public.v_venue_cards c where c.id = vltest.ph('typo')) = '0800-123-456',
    'anon 讀得到電話';
end
$$;
reset role;

rollback;
