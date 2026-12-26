import { describe, expect, it } from '@jest/globals';

import { countyOptions } from '@/features/find/countyOptions';
import { COUNTIES } from '@/features/map/adminAreas';

const hintOf = (counts: Record<string, number> | undefined, code: string, sessionLabel?: string) =>
  countyOptions(counts, sessionLabel).find((o) => o.value === code)?.hint;

describe('countyOptions（找攤位、首頁清單的「縣市」選單）', () => {
  it('22 個縣市都列出來，照縣市清單的順序；沒有場地的也在（找不到會以為 App 漏了那個縣市）', () => {
    const options = countyOptions({ '66000': 118 });
    expect(options.map((o) => [o.value, o.label])).toEqual(COUNTIES.map((c) => [c.code, c.name]));
    expect(options).toHaveLength(22);
  });

  it('小字：10 個以上寫幾個，不到 10 個只說有資料，0 個說建置中', () => {
    const counts = { '66000': 118, '10016': 6 };
    expect(hintOf(counts, '66000')).toBe('118 個場地');
    expect(hintOf(counts, '10016')).toBe('已有資料');
    expect(hintOf(counts, '09007')).toBe('資料建置中');
  });

  it('只算某個時段：0 個不說「建置中」（那個縣市有場地，只是沒有這一類）', () => {
    const nightMarkets = { '67000': 32, '10016': 1 };
    expect(hintOf(nightMarkets, '67000', '夜市')).toBe('32 個場地');
    expect(hintOf(nightMarkets, '10016', '夜市')).toBe('已有資料');
    expect(hintOf(nightMarkets, '63000', '夜市')).toBe('沒有「夜市」的資料');
  });

  it('件數還沒取得：不寫小字（不知道≠沒有）', () => {
    for (const label of [undefined, '夜市']) {
      expect(countyOptions(undefined, label).every((o) => o.hint === undefined)).toBe(true);
    }
  });
});
