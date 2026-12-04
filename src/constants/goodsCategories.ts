/**
 * 商品分類（兩層）：與 supabase/seed/02_reference_data.sql 的 goods_categories 一字不差
 * （代碼、上層、名稱、圖示、排序；src/constants/__tests__/goodsCategories.test.ts 直接讀 seed 比對）。
 *
 * 為什麼放在 constants、不放 src/data/demo：
 * - 找攤位的「可擺類別」篩選（正式畫面）用這份清單；示意資料上線前會整包移除，正式畫面不能依賴它。
 * - 名稱要和資料庫一樣：以前這裡寫「食品」、資料庫是「小吃美食」，正式版的篩選與場地頁講的是不同的字；
 *   子類代碼也不同（fried 與 food_fried），Mock 與資料庫的篩選結果對不起來。
 * - Mock 的 findVenues 用這份清單找「所選子類的上層」（與 SQL 查 goods_categories 相同）。
 */
import type { GoodsCategory } from '@/types/domain';

type Row = [code: string, parentCode: string | null, name: string, icon: string, sortOrder: number];

const ROWS: readonly Row[] = [
  ['food', null, '小吃美食', 'utensils', 10],
  ['drink', null, '飲料', 'cup-soda', 20],
  ['apparel', null, '服飾配件', 'shirt', 30],
  ['games', null, '遊戲娛樂', 'dices', 40],
  ['daily_goods', null, '生活百貨', 'shopping-basket', 50],
  ['crafts', null, '手作文創', 'palette', 60],
  ['agri', null, '農產花卉', 'sprout', 70],
  ['services', null, '服務', 'hand-helping', 80],
  ['other', null, '其他', 'package', 90],
  ['food_fried', 'food', '炸物', 'drumstick', 11],
  ['food_grill', 'food', '燒烤', 'flame', 12],
  ['food_snack', 'food', '小吃點心', 'popcorn', 13],
  ['food_dessert', 'food', '甜點冰品', 'ice-cream-cone', 14],
  ['food_staple', 'food', '主食熱食', 'soup', 15],
  ['drink_tea', 'drink', '茶飲', 'coffee', 21],
  ['drink_juice', 'drink', '果汁', 'citrus', 22],
  ['drink_ice', 'drink', '冰品飲料', 'snowflake', 23],
  ['apparel_clothing', 'apparel', '服飾', 'shirt', 31],
  ['apparel_shoes', 'apparel', '鞋類', 'footprints', 32],
  ['apparel_accessories', 'apparel', '飾品配件', 'gem', 33],
  ['crafts_creative', 'crafts', '文創商品', 'sparkles', 61],
  ['crafts_handmade', 'crafts', '手作', 'scissors', 62],
  ['agri_produce', 'agri', '蔬果農產', 'carrot', 71],
  ['agri_flowers', 'agri', '花卉植栽', 'flower-2', 72],
];

/** 依 seed 的寫法：先列第一層，再列子類（畫面要排序時用 sortOrder） */
export const GOODS_CATEGORIES: readonly GoodsCategory[] = ROWS.map(([code, parentCode, name, icon, sortOrder]) => ({
  code,
  parentCode,
  name,
  icon,
  sortOrder,
}));

export const GOODS_BY_CODE: ReadonlyMap<string, GoodsCategory> = new Map(GOODS_CATEGORIES.map((g) => [g.code, g]));

/** 第一層分類（找攤位的「可擺類別」只列這一層，APP_SPEC §4.5），依 sortOrder */
export const TOP_GOODS_CATEGORIES: readonly GoodsCategory[] = GOODS_CATEGORIES.filter((g) => g.parentCode === null)
  .slice()
  .sort((a, b) => a.sortOrder - b.sortOrder);
