/**
 * 商品分類（與 supabase/seed/02_reference_data.sql 的 goods_categories 一致）。
 * Mock 模式直接使用；Supabase 模式從 venue_goods → goods_categories 取得。
 */
import type { GoodsCategory } from '@/types/domain';

type Row = [code: string, parentCode: string | null, name: string, icon: string];

const ROWS: Row[] = [
  ['food', null, '食品', 'utensils'],
  ['fried', 'food', '炸物', 'flame'],
  ['grill', 'food', '燒烤', 'beef'],
  ['snack', 'food', '小吃', 'soup'],
  ['dessert', 'food', '甜點', 'cake-slice'],
  ['staple', 'food', '主食', 'wheat'],
  ['drink', null, '飲品', 'cup-soda'],
  ['tea', 'drink', '茶飲', 'coffee'],
  ['juice', 'drink', '果汁', 'citrus'],
  ['ice', 'drink', '冰品', 'ice-cream-cone'],
  ['apparel', null, '服飾', 'shirt'],
  ['clothing', 'apparel', '衣服', 'shirt'],
  ['shoes', 'apparel', '鞋子', 'footprints'],
  ['accessories', 'apparel', '飾品配件', 'gem'],
  ['games', null, '遊戲', 'gamepad-2'],
  ['daily_goods', null, '日用品', 'shopping-basket'],
  ['crafts', null, '手作文創', 'palette'],
  ['creative', 'crafts', '文創', 'palette'],
  ['handmade', 'crafts', '手作', 'scissors'],
  ['agri', null, '農產', 'sprout'],
  ['produce', 'agri', '蔬果', 'carrot'],
  ['flowers', 'agri', '花卉', 'flower'],
  ['services', null, '服務', 'hand-helping'],
  ['other', null, '其他', 'package'],
];

export const GOODS_CATEGORIES: readonly GoodsCategory[] = ROWS.map(
  ([code, parentCode, name, icon], i) => ({ code, parentCode, name, icon, sortOrder: (i + 1) * 10 }),
);

export const GOODS_BY_CODE: ReadonlyMap<string, GoodsCategory> = new Map(
  GOODS_CATEGORIES.map((g) => [g.code, g]),
);
