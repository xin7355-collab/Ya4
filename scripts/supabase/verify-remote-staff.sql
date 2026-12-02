-- 部署後健康檢查的「工作人員帳號」部分（唯讀）：由 scripts/supabase/verify-remote.sh 以 `db query --read-only` 執行，只回傳一列。
-- 只回傳人數：Actions 紀錄在公開 repo 人人看得到，不讀 Email、ID，也不讀登入時間。
-- 兩步驟驗證只算 status = 'verified'：Supabase 要本人輸入正確的 6 位數才會把因子改成 verified，
-- 只按了「開始設定」、沒有完成的因子是 unverified，不算數（ADR-0004：沒有完成的工作人員沒有任何管理權限）。
-- 與主要檢查（verify-remote.sql）分開查：auth schema 的權限由 Supabase 平台管理、不是我們的 migration 決定的，
-- 萬一讀不到，只讓這一段亮黃燈，不拖垮整個健康檢查。
-- 自我測試：supabase/tests/86_verify_remote_staff.sql（npm run db:test）
select
  (select pg_catalog.count(*) from private.user_roles where role = 'admin')     as admins,
  (select pg_catalog.count(*) from private.user_roles where role = 'moderator') as moderators,
  (select pg_catalog.count(distinct r.user_id) from private.user_roles r)       as staff,
  (select pg_catalog.count(distinct r.user_id)
     from private.user_roles r
     join auth.mfa_factors f on f.user_id = r.user_id
    where f.factor_type = 'totp' and f.status = 'verified')                     as staff_with_totp;
