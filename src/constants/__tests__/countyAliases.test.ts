/**
 * 縣市舊名常數＝supabase/seed/02_reference_data.sql 的 counties.aliases（一字不差）。
 *
 * 伺服器的 search_venues 用 seed 那一份判斷「開頭是不是縣市名」，示意資料模式（src/lib/venueSearch.ts）用這一份；
 * 只改一邊，兩種模式搜「臺北縣…」「高雄縣…」的結果就會不同，這裡擋下來。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { COUNTY_ALIASES } from '@/constants/countyAliases';
import { COUNTIES } from '@/features/map/adminAreas';

const SEED = join(__dirname, '..', '..', '..', 'supabase', 'seed', '02_reference_data.sql');

/** seed 裡 update public.counties … set aliases 那一段的每一列 */
function seedAliases() {
  const sql = readFileSync(SEED, 'utf8');
  const blocks = [...sql.matchAll(/update public\.counties c\n\s+set aliases = a\.aliases\n\s+from \(values\n([\s\S]*?)\n\s+\) as a\(code, aliases\)/g)];
  const lines = blocks.flatMap((b) => b[1].split('\n'));
  const rows = lines.flatMap((line) =>
    [...line.matchAll(/\('(\d{5})', array\[((?:'[^']+'(?:, )?)+)\]\)/g)].map((m) => ({
      code: m[1],
      aliases: [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]),
    })),
  );
  return { blocks: blocks.length, lineCount: lines.length, rows };
}

describe('縣市舊名（countyAliases.ts）', () => {
  it('與 seed 02 的 counties.aliases 一字不差（順序不拘）', () => {
    const seed = seedAliases();
    // 只有一段；每一行都要被解析到，否則 regex 漏抓一列也會「通過」
    expect(seed.blocks).toBe(1);
    expect(seed.rows).toHaveLength(seed.lineCount);
    expect(seed.rows.length).toBeGreaterThanOrEqual(5);
    const fromSeed = Object.fromEntries(seed.rows.map((r) => [r.code, r.aliases]));
    expect(COUNTY_ALIASES).toEqual(fromSeed);
  });

  it('代碼都是地圖上的縣市；舊名不會跟別的縣市的全名或簡稱撞名', () => {
    const codes = new Set(COUNTIES.map((c) => c.code));
    const names = new Map<string, string>();
    for (const c of COUNTIES) {
      names.set(c.name, c.code);
      names.set(c.shortName, c.code);
    }
    for (const [code, aliases] of Object.entries(COUNTY_ALIASES)) {
      expect(codes.has(code)).toBe(true);
      for (const a of aliases) expect([undefined, code]).toContain(names.get(a));
    }
  });
});
