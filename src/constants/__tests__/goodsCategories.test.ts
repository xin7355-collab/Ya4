/**
 * 商品分類常數＝supabase/seed/02_reference_data.sql 的 goods_categories（一字不差）。
 *
 * 防的是這次驗收找到的漂移：舊的示意清單寫「食品／飲品」、子類代碼 fried／snack，資料庫是
 * 「小吃美食／飲料」、food_fried／food_snack——正式版的找攤位篩選與場地頁講不同的字，
 * Mock 與資料庫的篩選結果也對不起來。改分類時兩邊一起改，這裡會擋住只改一邊。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { GOODS_BY_CODE, GOODS_CATEGORIES, TOP_GOODS_CATEGORIES } from '@/constants/goodsCategories';
import { DEMO_VENUES } from '@/data/demo/venues';

const SEED = join(__dirname, '..', '..', '..', 'supabase', 'seed', '02_reference_data.sql');

/** seed 裡 goods_categories 的每一列（依出現順序） */
function seedRows() {
  const sql = readFileSync(SEED, 'utf8');
  const blocks = [...sql.matchAll(/insert into public\.goods_categories \(code, parent_code, name, icon, sort_order\) values\n([\s\S]*?)\non conflict/g)];
  const rows = blocks.flatMap((b) =>
    [...b[1].matchAll(/\('([a-z][a-z0-9_]*)',\s*(?:null|'([a-z][a-z0-9_]*)'),\s*'([^']+)',\s*'([a-z0-9-]+)',\s*(\d+)\)/g)].map((m) => ({
      code: m[1],
      parentCode: m[2] ?? null,
      name: m[3],
      icon: m[4],
      sortOrder: Number(m[5]),
    })),
  );
  return { blocks: blocks.length, rows, lineCount: blocks.reduce((n, b) => n + b[1].split('\n').length, 0) };
}

describe('商品分類（goodsCategories.ts）', () => {
  it('與 seed 02 一字不差：代碼、上層、名稱、圖示、排序，順序也相同', () => {
    const seed = seedRows();
    // 兩段 insert（先父後子）；每一行都要被解析到，否則 regex 漏抓一列也會「通過」
    expect(seed.blocks).toBe(2);
    expect(seed.rows).toHaveLength(seed.lineCount);
    expect(seed.rows.length).toBeGreaterThanOrEqual(20);
    expect(GOODS_CATEGORIES).toEqual(seed.rows);
  });

  it('只有兩層：子類的上層存在且本身是第一層', () => {
    for (const g of GOODS_CATEGORIES) {
      if (g.parentCode === null) continue;
      expect(GOODS_BY_CODE.get(g.parentCode)?.parentCode).toBeNull();
    }
    expect(GOODS_BY_CODE.size).toBe(GOODS_CATEGORIES.length);
  });

  it('找攤位的「可擺類別」只列第一層，依排序：小吃美食在最前、其他在最後', () => {
    expect(TOP_GOODS_CATEGORIES.every((g) => g.parentCode === null)).toBe(true);
    expect(TOP_GOODS_CATEGORIES).toHaveLength(GOODS_CATEGORIES.filter((g) => g.parentCode === null).length);
    expect(TOP_GOODS_CATEGORIES[0]).toMatchObject({ code: 'food', name: '小吃美食' });
    expect(TOP_GOODS_CATEGORIES[TOP_GOODS_CATEGORIES.length - 1]).toMatchObject({ code: 'other', name: '其他' });
    const orders = TOP_GOODS_CATEGORIES.map((g) => g.sortOrder);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it('示意場地用的分類代碼都存在（Mock 遇到不認得的代碼會直接略過，打錯字不會有人發現）', () => {
    const used = DEMO_VENUES.flatMap((v) => v.goods);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((code) => !GOODS_BY_CODE.has(code))).toEqual([]);
  });
});
