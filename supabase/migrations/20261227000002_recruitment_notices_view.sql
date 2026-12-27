-- =====================================================================
-- 攤販人生 ‧ 20261227000002：把招商清單分享出去時要附公告網址 → 新視圖 v_recruitment_notices
--
-- 問題：找攤位打開「只看招商中」後，要能把整份清單整理成一則文字傳到 LINE 群組，每一則附官方公告（ROADMAP Phase 0.5）。
--       清單用的 find_venues 只有招商狀態和最後一天，沒有幾點截止，也沒有公告在哪裡；場地頁的 get_venue_detail 有，
--       但一次只給一個場地，50 個場地就要 50 個請求（App 同時最多送 2 個）。
-- 怎麼修：新視圖，一筆「現在能報名」的招商一列：狀態、報名期間、截止時刻、報名網址、來源網址。App 用場地 id 一次讀完。
--       能不能報名用 recruitment_effective_status，和 find_venues 的「只看招商中」同一個條件；場地只算已發佈、沒有刪除的，
--       條件寫死（工作人員看到的也一樣），和 find_venues、計數視圖同一條線。所以清單上有的場地，這裡一定讀得到公告。
--       不讓 App 直接查 recruitments 表：公開資料一律走視圖與函式，要哪些欄位、濾掉哪些列由資料庫統一決定
--       （docs/DEVELOPMENT.md；Jest 會擋）。
--
-- security_invoker：照呼叫者的 RLS 與欄位權限；用到的欄位本來就開放給 anon（20261130000012），沒有多開放任何資料。
-- 沒有改資料表與資料；還沒更新的 App 不會用到，照樣能用。
-- 驗證：supabase/tests/44_recruitment_notices.sql（和 find_venues 同一批場地、哪些列不能出現）、
--       42_column_privacy.sql（App 要的欄位 anon 讀得到）。
-- 本檔可以重跑。
-- =====================================================================

create or replace view public.v_recruitment_notices
with (security_invoker = true)
as
select
  r.id,
  r.venue_id,
  -- 實際狀態是 open、always_open 時，資料庫寫的狀態也一定是同一個
  r.status,
  r.apply_window,
  r.deadline_at,
  r.apply_url,
  s.url as source_url
from public.recruitments r
join public.venues v on v.id = r.venue_id
left join public.data_sources s on s.id = r.source_id
where r.deleted_at is null
  and v.deleted_at is null
  and v.status = 'published'::public.venue_status
  and public.recruitment_effective_status(r.status, r.apply_window, r.deadline_at)
      in ('open'::public.recruitment_status, 'always_open'::public.recruitment_status);

comment on view public.v_recruitment_notices is
  '現在能報名的招商（實際狀態 open、always_open），一筆一列：狀態、報名期間、截止時刻、報名網址、來源網址。只算已發佈場地；和 find_venues 的「只看招商中」同一批場地。分享招商清單用';

-- Supabase 預設會把新物件的全部權限給 anon／authenticated：先收回，再只給讀（同 20261130000012）
revoke all on public.v_recruitment_notices from anon, authenticated;
grant select on public.v_recruitment_notices to anon, authenticated;
