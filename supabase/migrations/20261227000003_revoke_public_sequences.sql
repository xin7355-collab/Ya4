-- =====================================================================
-- 攤販人生 ‧ 20261227000003：收回平臺自動給的序列權限
--
-- 問題：Supabase 會把 public schema 新物件的全部權限自動給 anon／authenticated。20261130000012 收回了表、視圖與函式的，
--       漏了序列：county_interest 的流水號（county_interest_id_seq）兩個角色都還有 USAGE、SELECT、UPDATE。
-- 影響：沒有實際風險——API（PostgREST）叫不到 nextval／setval，也不會列出序列。照最小權限收回，
--       scripts/db/test-local.sh 才能要求「平臺自動給的權限全部收回」，不必替它開例外。
-- 不影響「希望優先開放」按鈕：id 是 identity 欄位，新增一列不需要序列的權限（supabase/tests/15_private_schema.sql 以 anon 新增過）。
-- 本檔可以重跑。
-- =====================================================================

revoke all on all sequences in schema public from anon, authenticated;
