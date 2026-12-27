/**
 * 場地卡片的契約：資料庫給的欄位＝App 讀的欄位（卡片有兩個來源：v_venue_cards 與 find_venues）。
 *
 * 為什麼：少要一欄不會出錯，那一塊只會永遠不見。例：鄉鎮市區清單沒要 fee_goods_limited，卡片就默默不寫「只適用部分品項」，
 * 賣別的東西的攤販會以為自己也是這個價錢。多要一欄沒人讀，每一張卡片都白白多傳。
 *
 * 怎麼比：
 * - 鄉鎮市區清單要什麼：VENUE_CARD_COLUMNS。資料庫有沒有這些欄位由推送前檢查把關（scripts/app/live-api）
 * - 找攤位給什麼：讀 SQL 測試 90 的回傳欄位。那支測試拿資料庫裡真正的函式核對過，這裡不另外抄一份
 * - App 讀什麼：把一列資料包一層 Proxy，跑一次轉換，記下讀過哪些鍵
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { VENUE_CARD_COLUMNS, mapFoundVenue, mapVenueCard } from '@/services/repositories/supabaseMappers';

const SQL_TEST = readFileSync(join(__dirname, '../../../../supabase/tests/90_find_venues.sql'), 'utf8');

/** SQL 測試 90 的 `assert v_out = array['id uuid', 'short_id text', …]` → ['id', 'short_id', …] */
function findVenuesColumns(sql: string): string[] {
  const list = /assert v_out = array\[([^\]]*(?:\[\][^\]]*)*)\],/.exec(sql)?.[1] ?? '';
  return [...list.matchAll(/'([a-z_]+) [^']+'/g)].map((m) => m[1]);
}

/** 跑一次轉換，回傳讀過哪些鍵 */
function keysRead(map: (row: Record<string, unknown>) => unknown): string[] {
  const reads = new Set<string>();
  map(
    new Proxy<Record<string, unknown>>({ id: 'v', name: '測試市場' }, {
      get(target, key) {
        if (typeof key === 'string') reads.add(key);
        return Reflect.get(target, key);
      },
    }),
  );
  return [...reads].sort();
}

describe('場地卡片：資料庫給的欄位＝App 讀的欄位', () => {
  const selected = VENUE_CARD_COLUMNS.split(', ');
  const found = findVenuesColumns(SQL_TEST);

  it('SQL 測試 90 的回傳欄位讀得到（改了寫法要讓這裡跟著看得懂，不能默默比對 0 欄）', () => {
    expect(found.slice(0, 3)).toEqual(['id', 'short_id', 'name']);
    // 型別帶中括號的（text[]）後面還有欄位，要讀到最後
    expect(found).toEqual(expect.arrayContaining(['session_types', 'weekdays', 'is_demo', 'has_fee_plan']));
    expect(new Set(found).size).toBe(found.length);
  });

  it('鄉鎮市區清單（v_venue_cards）：要的欄位和讀的一樣，不多也不少', () => {
    expect([...selected].sort()).toEqual(keysRead(mapVenueCard));
    expect(new Set(selected).size).toBe(selected.length);
  });

  it('找攤位、首頁摘要卡、地圖摘要卡（find_venues）：給的欄位和讀的一樣，不多也不少', () => {
    expect([...found].sort()).toEqual(keysRead(mapFoundVenue));
  });

  it('卡片會寫出來、清單的先後也要看的六件事兩邊都有：現況、每週哪幾天營業、有沒有攤位費方案、限不限品項、招商狀態、招商哪天截止', () => {
    for (const col of ['description', 'weekdays', 'has_fee_plan', 'fee_goods_limited', 'recruitment_status', 'recruitment_last_day']) {
      expect({ col, district: selected.includes(col), find: found.includes(col) }).toEqual({ col, district: true, find: true });
    }
  });
});
