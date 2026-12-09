-- =====================================================================
-- 攤販人生 P1 ‧ 20261210000001：場地類型新增「民有市場」（venue_kind 'private_market'；ADR-0018 補充一）
--   - 為什麼：創辦人 2026-12-10「民有市場新增分類」。合法性已經有「民有市場」（20261209000001），但場地類型
--     只有公有市場、夜市、商圈…「其他」：臺中 11 處民有零售市場的類型是「其他」，場地頁的類型文字、清單與
--     找攤位卡片都看不出它是市場。
--   - 只做一件事：enum 加一個值（放在 public_market 後面，和 App kinds.ts 的選項順序一致）。
--     為什麼單獨一支 migration：PostgreSQL 新增的 enum 值要等交易提交後才能用，Supabase CLI 每支 migration
--     是一個交易（同 20261209000001）；用到 'private_market' 的函式（admin_reclassify_venue_kind）放在下一支。
--   - 不用改其他函式：新增／修改場地、匯入、匯出都用 enum_range(null::public.venue_kind) 檢查，自動認得新值；
--     沒有任何查詢或 trigger 依場地類型分支（區域頁的分類磚看營業時段類型，不看場地類型）。
--   - 舊版 App 不認得新類型（拿類型去查圖示會出錯）：新版 App 先上線（不認得的類型一律當「其他」），
--     再部署這支 migration 與改類型的寫入包（順序見 docs/DATA_SOURCES.md 第六包）。
--   - 場地類型和合法性是兩件事：類型是「這是什麼地方」（顯示用），合法性是「憑什麼可以擺攤」（有查證依據）。
--     民有市場兩個都是 private_market，但改類型不會動到合法性，反之亦然。
-- =====================================================================

alter type public.venue_kind add value if not exists 'private_market' after 'public_market';

comment on column public.venues.venue_kind is
  '場地類型（顯示用的分類，不是合法性）：public_market 公有市場 / private_market 民有市場 / night_market 夜市 / '
  'shopping_district 商圈 / fair_ground 市集場地 / temple 宮廟 / tourist_spot 觀光景點 / event_ground 活動場地 / '
  'other 其他。早市、黃昏市場、夜市的「營業時段」在 venue_sessions.session_type';
