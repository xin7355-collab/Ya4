-- =====================================================================
-- 攤販人生 P1 ‧ 20261201000001：normalize_zh 移除零寬字元（對抗式審查 ADV-07；CLAUDE.md §5 第 5 條）
--
-- 問題：前端 normalizeZh 的 \s 含 U+FEFF（BOM），DB 的 [[:space:]] 不含。從 Excel／CSV（BOM）或網頁複製貼上
--       「台中﻿市」時，前端得到「台中市」、DB 得到「台中﻿市」，兩邊不一致，搜尋與重複檢查會漏。
-- 修法：兩邊都「明確列出」要移除的零寬字元，不依賴各自對「空白」的定義：
--       U+200B 零寬空格、U+200C 零寬不連字、U+200D 零寬連字、U+2060 字連接符、U+FEFF 零寬不換行空格（BOM）。
--       前端同步修改 src/lib/normalizeZh.ts 的 STRIP_PATTERN；兩邊共用的測試字串在
--       src/lib/__tests__/fixtures/normalize_cases.json，由 jest 與 supabase/tests/25_normalize_shared.sql 各跑一次。
--
-- 其餘規則與 20261130000001 完全相同：NFKC → lower → 臺峯舘→台峰館 → 去空白與常見標點；
-- plpgsql、immutable、strict、parallel safe、search_path = ''、輸入上限 10,000 字（22023）；
-- 權限沿用 20261130000012：公開給 anon / authenticated / service_role（create or replace 會保留原本的權限，這裡再明列一次）。
--
-- 函式是 immutable，而且有兩處「存下來的結果」要跟著重算：
--   1. venues.search_norm（trigger t20_search_norm 維護）→ private.refresh_venues_search_norm()
--   2. 唯一索引 venues_district_name_uidx（district_code, normalize_zh(name)）→ reindex
-- 若既有資料有「只差零寬字元」的同區同名場地，重算時會以 23505 失敗，代表資料本來就重複，要先人工合併。
-- 本檔每一步都可以重跑（create or replace、重算、reindex），中途失敗修正後再跑一次即可。
-- =====================================================================

create or replace function public.normalize_zh(p_text text)
returns text
language plpgsql
immutable
strict
parallel safe
set search_path = ''
as $$
begin
  if pg_catalog.char_length(p_text) > 10000 then
    raise exception 'normalize_zh 輸入過長（上限 10,000 字，收到 % 字）', pg_catalog.char_length(p_text)
      using errcode = '22023';
  end if;
  -- 零寬字元用 \uXXXX 跳脫寫在 [] 裡（肉眼看不見的字元不直接寫進原始碼）
  return pg_catalog.regexp_replace(
           pg_catalog.translate(pg_catalog.lower(normalize(p_text, NFKC)), '臺峯舘', '台峰館'),
           '[[:space:]​‌‍⁠﻿·・‧.,。、;:!?''"‘’“”「」『』()\[\]【】〔〕<>《》〈〉\-–—_~〜/\\|]+',
           '',
           'g');
end
$$;
comment on function public.normalize_zh(text) is
  '搜尋正規化：NFKC → lower → 臺峯舘→台峰館 → 去空白、零寬字元（U+200B–U+200D、U+2060、U+FEFF）與常見標點'
  '（與前端 normalizeZh 一致；共用測試 src/lib/__tests__/fixtures/normalize_cases.json）；輸入上限 10,000 字';

grant execute on function public.normalize_zh(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 重算 venues.search_norm（之後再改 normalize_zh 也用這支）
--   - 直接沿用 trigger 的算法：對每一列做 `set name = name`，讓 t20_search_norm 重新計算，不另寫一份公式。
--   - search_norm 是衍生欄位，重算不是內容變更：
--       t90_bump_version 會因為 search_norm 改變而把 version +1、更新 updated_at，
--       會讓審核中投稿的 base_version 全部失效（誤判衝突），所以重算期間停用它；
--       t99_audit 本來就忽略 search_norm（v_ignore），name 沒變 → diff 為空 → 不寫稽核，保持啟用。
--       其他 trigger（t10 行政區、t30 參照）只在特定欄位更新時觸發，不受影響。
--   - ALTER TABLE … DISABLE TRIGGER 取得 SHARE ROW EXCLUSIVE 鎖：重算期間其他寫入會等待，
--     不會有別人的更新在 version trigger 停用時寫進來。整支函式是一個陳述式，失敗時連同停用一起回復。
--   - 只有資料表擁有者（migration 的 postgres）能執行；對 anon / authenticated / public 全部收回。
--   回傳 search_norm 實際改變的列數。
-- ---------------------------------------------------------------------
create or replace function private.refresh_venues_search_norm()
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_changed integer;
begin
  alter table public.venues disable trigger t90_bump_version;

  with before as (
    select v.id, v.search_norm from public.venues as v
  ), touched as (
    update public.venues as v
       set name = v.name
     returning v.id, v.search_norm
  )
  select pg_catalog.count(*)::integer
    into v_changed
    from touched as t
    join before as b on b.id = t.id
   where t.search_norm is distinct from b.search_norm;

  alter table public.venues enable trigger t90_bump_version;
  return v_changed;
end
$$;
comment on function private.refresh_venues_search_norm() is
  '依 trigger t20_search_norm 重算全部場地的 search_norm（改了 normalize_zh 之後執行）；不跳版本號、不寫稽核；回傳實際改變的列數';
revoke all on function private.refresh_venues_search_norm() from public, anon, authenticated;

select private.refresh_venues_search_norm();

-- normalize_zh 是 immutable，索引裡存的是舊規則算出的值：重建
reindex index public.venues_district_name_uidx;
