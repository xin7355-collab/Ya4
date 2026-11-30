-- =====================================================================
-- 攤販人生 seed 02：參考資料（正式環境也要載入）
--   - goods_categories（商品分類樹，icon = lucide 圖示名稱 kebab-case）
--   - freshness_policies（時效政策）
--   - 離島 UI 分組（districts.is_outlying）
--   - 縣市舊名別名（counties.aliases，供搜尋）
--   - submission_field_whitelist（投稿可修改欄位）
-- 需先載入 01_admin_areas.sql。可重複執行（on conflict / 冪等 update）。
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 商品分類（先父後子）
-- ---------------------------------------------------------------------
insert into public.goods_categories (code, parent_code, name, icon, sort_order) values
  ('food',        null, '小吃美食', 'utensils',        10),
  ('drink',       null, '飲料',     'cup-soda',        20),
  ('apparel',     null, '服飾配件', 'shirt',           30),
  ('games',       null, '遊戲娛樂', 'dices',           40),
  ('daily_goods', null, '生活百貨', 'shopping-basket', 50),
  ('crafts',      null, '手作文創', 'palette',         60),
  ('agri',        null, '農產花卉', 'sprout',          70),
  ('services',    null, '服務',     'hand-helping',    80),
  ('other',       null, '其他',     'package',         90)
on conflict (code) do update
  set parent_code = excluded.parent_code, name = excluded.name, icon = excluded.icon, sort_order = excluded.sort_order;

insert into public.goods_categories (code, parent_code, name, icon, sort_order) values
  ('food_fried',          'food',    '炸物',     'drumstick',      11),
  ('food_grill',          'food',    '燒烤',     'flame',          12),
  ('food_snack',          'food',    '小吃點心', 'popcorn',        13),
  ('food_dessert',        'food',    '甜點冰品', 'ice-cream-cone', 14),
  ('food_staple',         'food',    '主食熱食', 'soup',           15),
  ('drink_tea',           'drink',   '茶飲',     'coffee',         21),
  ('drink_juice',         'drink',   '果汁',     'citrus',         22),
  ('drink_ice',           'drink',   '冰品飲料', 'snowflake',      23),
  ('apparel_clothing',    'apparel', '服飾',     'shirt',          31),
  ('apparel_shoes',       'apparel', '鞋類',     'footprints',     32),
  ('apparel_accessories', 'apparel', '飾品配件', 'gem',            33),
  ('crafts_creative',     'crafts',  '文創商品', 'sparkles',       61),
  ('crafts_handmade',     'crafts',  '手作',     'scissors',       62),
  ('agri_produce',        'agri',    '蔬果農產', 'carrot',         71),
  ('agri_flowers',        'agri',    '花卉植栽', 'flower-2',       72)
on conflict (code) do update
  set parent_code = excluded.parent_code, name = excluded.name, icon = excluded.icon, sort_order = excluded.sort_order;

-- ---------------------------------------------------------------------
-- 時效政策（天數）：fresh < stale_after ≤ aging < alert_after ≤ stale < historical_after ≤ historical
-- ---------------------------------------------------------------------
insert into public.freshness_policies (fact_type, stale_after, alert_after, historical_after) values
  ('venue_core',    interval '365 days', interval '730 days', interval '1095 days'),
  ('venue_session', interval '90 days',  interval '180 days', interval '365 days'),
  ('stall_fee',     interval '30 days',  interval '90 days',  interval '180 days'),
  ('recruitment',   interval '14 days',  interval '30 days',  interval '90 days')
on conflict (fact_type) do update
  set stale_after = excluded.stale_after,
      alert_after = excluded.alert_after,
      historical_after = excluded.historical_after;

-- ---------------------------------------------------------------------
-- 離島 UI 分組：澎湖縣、金門縣、連江縣全部 + 屏東縣琉球鄉、臺東縣綠島鄉、蘭嶼鄉
-- （「離島」只是 UI 分組，不是行政層級）
-- ---------------------------------------------------------------------
update public.districts
   set is_outlying = (
         county_code in ('10016', '09020', '09007')
         or code in ('10013220', '10014110', '10014160')
       )
 where is_outlying is distinct from (
         county_code in ('10016', '09020', '09007')
         or code in ('10013220', '10014110', '10014160')
       );

-- ---------------------------------------------------------------------
-- 縣市別名（2010 年改制前的舊名；台/臺 由 normalize_zh 處理，不必重複）
-- ---------------------------------------------------------------------
update public.counties c
   set aliases = a.aliases
  from (values
    ('65000', array['臺北縣']),
    ('68000', array['桃園縣']),
    ('66000', array['臺中縣']),
    ('67000', array['臺南縣']),
    ('64000', array['高雄縣']),
    ('09007', array['馬祖'])
  ) as a(code, aliases)
 where c.code = a.code
   and c.aliases is distinct from a.aliases;

-- ---------------------------------------------------------------------
-- 投稿白名單（虛擬欄位：venues.lng / venues.lat、stall_fee_plans.components）
-- 不在此表的欄位（status 以外的審核/可信度/來源/刪除欄位、venues.legal_basis 等）一律不能由使用者投稿修改；
-- legal_basis 由審核員核准時以 p_overrides 或管理員以 admin_upsert_venue 設定。
-- ---------------------------------------------------------------------
insert into public.submission_field_whitelist (target_table, field) values
  ('venues', 'name'),
  ('venues', 'aliases'),
  ('venues', 'venue_kind'),
  ('venues', 'address'),
  ('venues', 'description'),
  ('venues', 'manager_org'),
  ('venues', 'contact_phone'),
  ('venues', 'website_url'),
  ('venues', 'social_url'),
  ('venues', 'status'),
  ('venues', 'lng'),
  ('venues', 'lat'),
  ('venue_sessions', 'venue_id'),
  ('venue_sessions', 'session_type'),
  ('venue_sessions', 'recurrence'),
  ('venue_sessions', 'opens_at'),
  ('venue_sessions', 'closes_at'),
  ('venue_sessions', 'closes_next_day'),
  ('venue_sessions', 'valid_during'),
  ('venue_sessions', 'note'),
  ('stall_fee_plans', 'venue_id'),
  ('stall_fee_plans', 'plan_label'),
  ('stall_fee_plans', 'location_tier'),
  ('stall_fee_plans', 'goods_scope'),
  ('stall_fee_plans', 'stall_width_m'),
  ('stall_fee_plans', 'stall_depth_m'),
  ('stall_fee_plans', 'size_note'),
  ('stall_fee_plans', 'valid_during'),
  ('stall_fee_plans', 'observed_at'),
  ('stall_fee_plans', 'note'),
  ('stall_fee_plans', 'components'),
  ('recruitments', 'venue_id'),
  ('recruitments', 'status'),
  ('recruitments', 'apply_window'),
  ('recruitments', 'deadline_at'),
  ('recruitments', 'result_announce_at'),
  ('recruitments', 'apply_method'),
  ('recruitments', 'apply_url'),
  ('recruitments', 'selection'),
  ('recruitments', 'quota'),
  ('recruitments', 'goods_restrictions'),
  ('recruitments', 'food_safety_req'),
  ('recruitments', 'required_documents'),
  ('recruitments', 'contact_note')
on conflict do nothing;

commit;
