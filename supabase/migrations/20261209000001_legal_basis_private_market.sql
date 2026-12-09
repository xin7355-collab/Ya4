-- =====================================================================
-- 攤販人生 P1 ‧ 20261209000001：合法性依據新增「民有市場」（private_market；ADR-0018）
--   - 為什麼：創辦人 2026-12-09 決定新增。民有市場是依零售市場管理條例、經地方政府核准、由民間設立經營的
--     零售市場（例：臺中市民有市場概況表列的豐銘市場、水湳市場）。之前沒有這個值，只能歸在「私人場地」
--     （private_land，在私人土地上由場地方招商的市集或攤位），攤販看不出「有政府核准、有列管」這件事。
--   - 只做一件事：enum 加一個值（放在 private_land 後面，和 App kinds.ts 的選項順序一致）。
--     為什麼單獨一支 migration：PostgreSQL 新增的 enum 值要等交易提交後才能用，Supabase CLI 每支 migration
--     是一個交易；用到 'private_market' 的函式（admin_reclassify_legal_basis）放在下一支（20261209000002）。
--   - 不用改其他函式：新增／修改場地、匯入、匯出都用 enum_range(null::public.legal_basis) 檢查，自動認得新值；
--     find_venues 只排除 unknown，民有市場和其他已查證的依據一樣預設列出；發佈規則（unknown 不能發佈）不變。
--   - 既有的 11 處民有市場（2026-12-09 第三包寫入時歸在 private_land）由新的寫入包改分類
--     （supabase/data/20261209-taichung-reclassify-private-markets.json，走 admin_reclassify_legal_basis）：
--     資料庫重建時（CI、還原演練）照 migration → 寫入包的順序重放，結果和正式資料庫一樣。
-- =====================================================================

alter type public.legal_basis add value if not exists 'private_market' after 'private_land';

comment on column public.venues.legal_basis is
  '合法依據：public_market 公有市場 / vendor_zone 攤販集中區 / licensed_night_market 合法夜市 / '
  'private_land 私人場地 / private_market 民有市場（零售市場管理條例，地方政府核准、民間經營） / '
  'event_permit 活動臨時許可 / unknown 未查證（find_venues 預設排除）';
