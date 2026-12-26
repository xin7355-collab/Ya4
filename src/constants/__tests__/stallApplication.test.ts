/**
 * 各縣市「公有市場的攤位怎麼申請」的資料規則（src/constants/stallApplication.ts）。
 * 這些字直接給攤販看，沒有人審核：網址寫錯、放了承辦人電話、出處沒留下來，都要在這裡擋。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { taiwanMap } from '@/assets/maps';
import { CITY_MARKET_OFFICES } from '@/constants/localOffices';
import {
  CITY_STALL_GUIDES,
  RETAIL_MARKET_ACT,
  STALL_GUIDE_CHECKED_ON,
  type CityStallGuide,
} from '@/constants/stallApplication';

// 讀文件。刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');

const ENTRIES = Object.entries(CITY_STALL_GUIDES);
const DATA_SOURCES = readFileSync(`${__dirname}/../../../docs/DATA_SOURCES.md`, 'utf8');

/** 一個縣市畫面上會出現的每一段字 */
function texts(g: CityStallGuide): string[] {
  return [g.announce, g.who, g.how, g.bring, g.pick, g.discount, ...(g.ways ?? []).map((w) => w.text)].filter(
    (t): t is string => t !== undefined,
  );
}

describe('各縣市公有市場的攤位怎麼申請', () => {
  it('六都加基隆、嘉義市都有；鍵是真的縣市代碼，機關名稱是那個縣市的', () => {
    expect(ENTRIES.map(([code]) => code).sort()).toEqual([
      '10017',
      '10020',
      '63000',
      '64000',
      '65000',
      '66000',
      '67000',
      '68000',
    ]);
    for (const [code, g] of ENTRIES) {
      const county = taiwanMap.counties.find((c) => c.code === code);
      expect(county).toBeDefined();
      expect(g.agency.startsWith(county!.name)).toBe(true);
      // 和「可以先問的機關」是同一個市政府的單位，不會一頁寫兩個不同的機關
      expect(CITY_MARKET_OFFICES[code]!.name.startsWith(county!.name)).toBe(true);
    }
  });

  it('文字：每段以句號結尾、不換行、沒有電話或信箱、年份寫西元', () => {
    for (const [, g] of ENTRIES) {
      for (const t of texts(g)) {
        expect(t).toMatch(/。$/);
        expect(t).not.toMatch(/\s{2}|[\n\r\t]/);
        expect(t).not.toMatch(/\d{2,4}-\d{3,4}|\d{7,}|@|https?:/);
        // 民國年攤販還要自己換算；「1 年內」「第 1 年」這種長度與順序不算
        expect(t).not.toMatch(/(^|[^\d])1[01]\d ?年/);
      }
    }
  });

  it('申請方式分好幾種的（臺北）不再另寫一行申請資格與怎麼決定，欄名四個字以內', () => {
    for (const [, g] of ENTRIES) {
      if (!g.ways) continue;
      expect(g.ways.length).toBeGreaterThan(1);
      expect(g.who).toBeUndefined();
      expect(g.pick).toBeUndefined();
      for (const w of g.ways) expect(w.label.length).toBeLessThanOrEqual(4);
    }
    expect(CITY_STALL_GUIDES['63000']!.ways).toHaveLength(3);
  });

  it('按鈕：一到兩個、都是「看…」、https 的政府網站，同一個縣市不重複', () => {
    for (const [, g] of ENTRIES) {
      expect(g.links.length).toBeGreaterThanOrEqual(1);
      expect(g.links.length).toBeLessThanOrEqual(2);
      expect(new Set(g.links.map((l) => l.url)).size).toBe(g.links.length);
      expect(new Set(g.links.map((l) => l.label)).size).toBe(g.links.length);
      for (const l of g.links) {
        expect(l.label).toMatch(/^看/);
        expect(l.url).toMatch(/^https:\/\/[\w.-]+\.gov\.(tw|taipei)\//);
      }
    }
    expect(RETAIL_MARKET_ACT.url).toMatch(/^https:\/\/laws\.gov\.taipei\//);
  });

  it('每一個出處與按鈕的網址都寫在 docs/DATA_SOURCES.md：重查時才知道要看哪幾頁', () => {
    const urls = [RETAIL_MARKET_ACT.url, ...ENTRIES.flatMap(([, g]) => [...g.sources, ...g.links.map((l) => l.url)])];
    expect(urls.filter((u) => !DATA_SOURCES.includes(u))).toEqual([]);
    for (const [, g] of ENTRIES) expect(g.sources.length).toBeGreaterThan(0);
  });

  it('查的日期是真的日期，文件也寫同一天', () => {
    expect(STALL_GUIDE_CHECKED_ON).toMatch(/^20\d{2}-\d{2}-\d{2}$/);
    expect(DATA_SOURCES).toContain(`公有市場的攤位怎麼申請（${STALL_GUIDE_CHECKED_ON}）`);
  });
});
