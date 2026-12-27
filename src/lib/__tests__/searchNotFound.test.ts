import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';

import { SHOP_STREET_REASON, UNLISTED_PLACES } from '@/constants/unlistedPlaces';
import { getCounty, getDistrict } from '@/features/map/adminAreas';
import { getVenueSearchPlaces } from '@/features/search/venueSearchPlaces';
import { normalizeZh } from '@/lib/normalizeZh';
import { searchNotFoundHelp } from '@/lib/searchNotFound';

const help = (q: string) => searchNotFoundHelp(q, getVenueSearchPlaces());
/** 「臺北市大安區」；認不出來是 null */
const placeOf = (q: string): string | null => {
  const p = help(q).place;
  if (!p) return null;
  if (p.kind === 'county') return getCounty(p.code)?.name ?? '沒有這個代碼';
  const d = getDistrict(p.code);
  return d ? `${d.countyName}${d.name}` : '沒有這個代碼';
};

describe('常找、沒有收錄的地方', () => {
  it.each([
    ['墾丁大街', '恆春鎮公所', '屏東縣恆春鎮'],
    ['師大夜市', '臺北市的攤販集中場名單沒有列', '臺北市大安區'],
    ['一中街', '以店家為主', '臺中市北區'],
    ['東海別墅夜市', '沒有找到政府核准設攤的資料', '臺中市龍井區'],
    ['中原夜市', '桃園市的觀光夜市名單沒有列', '桃園市中壢區'],
    ['新莊廟街', '列管夜市和集合攤販名冊都沒有列', '新北市新莊區'],
    ['樹林頭夜市', '2026 年 1 月底結束營業', '新竹市北區'],
    ['灣裡夜市', '還查不到夜市現在在哪裡擺', '臺南市南區'],
    ['九份老街', '以店面為主', '新北市瑞芳區'],
  ])('「%s」說明為什麼，帶去看那一區', (q, part, place) => {
    expect(help(q).reason).toContain(part);
    expect(placeOf(q)).toBe(place);
  });

  it('前面多打縣市、區名，或打台、空白、全形，都是同一個地方', () => {
    for (const q of ['台中一中街', '臺中市一中街', '臺中市北區一中街', '北區一中街', ' 一 中 街 ', '「一中街」']) {
      expect(help(q)).toEqual(help('一中街'));
    }
    expect(help('恆春墾丁大街')).toEqual(help('墾丁大街'));
    expect(help('台北師大夜市')).toEqual(help('師大夜市'));
  });

  it('別的地方不會套到：彰師大不是師大、高雄沒有師大夜市', () => {
    expect(help('彰師大夜市')).toEqual({ reason: null, place: null });
    expect(help('高雄師大夜市').reason).toBeNull();
    expect(placeOf('高雄師大夜市')).toBe('高雄市');
  });

  it('太平老街在斗六，不是臺中市太平區；明寫臺中的才是', () => {
    expect(placeOf('太平老街')).toBe('雲林縣斗六市');
    expect(placeOf('斗六太平老街')).toBe('雲林縣斗六市');
    expect(placeOf('臺中太平老街')).toBe('臺中市太平區');
  });
});

describe('「…老街」「…商圈」與認得出來的地名', () => {
  it.each([
    ['深坑老街', '新北市深坑區'],
    ['鹿港老街', '彰化縣鹿港鎮'],
    ['旗山老街商圈', '高雄市旗山區'],
    // 花蓮、臺東同時是縣和市的簡稱：帶去整個縣
    ['花蓮老街', '花蓮縣'],
    ['台中商圈', '臺中市'],
  ])('「%s」說明收的是哪一種地方，帶去 %s', (q, place) => {
    expect(help(q).reason).toBe(SHOP_STREET_REASON);
    expect(placeOf(q)).toBe(place);
  });

  it('只認得出地名的：不編理由，只帶去那裡', () => {
    for (const [q, place] of [
      ['平鎮夜市', '桃園市平鎮區'],
      ['桃園平鎮夜市', '桃園市平鎮區'],
      ['竹北夜市', '新竹縣竹北市'],
      ['澎湖夜市', '澎湖縣'],
    ] as const) {
      expect(help(q).reason).toBeNull();
      expect(placeOf(q)).toBe(place);
    }
  });

  it('同名的地方不只一個就不猜', () => {
    // 信義：臺北、基隆、南投；新竹：市、縣
    for (const q of ['信義商圈', '東區商圈', '新竹老街', '沒有這個地方', '', '　']) {
      expect(help(q).place).toBeNull();
    }
    expect(placeOf('台北信義商圈')).toBe('臺北市信義區');
  });

  it('路名不是區名：只有一個清水區、一個豐原區，也不能把別縣市的清水路帶去臺中', () => {
    for (const q of ['清水路', '清水路夜市', '清水街攤販', '豐原大道夜市']) expect(help(q).place).toBeNull();
    expect(placeOf('清水夜市')).toBe('臺中市清水區');
    expect(placeOf('豐原假日夜市')).toBe('臺中市豐原區');
  });
});

describe('清單本身', () => {
  it('行政區代碼都存在，名稱不重複，理由一兩句、句號結尾', () => {
    const names = UNLISTED_PLACES.flatMap((p) => p.names.map(normalizeZh));
    expect(new Set(names).size).toBe(names.length);
    for (const p of UNLISTED_PLACES) {
      expect(getDistrict(p.districtCode)).not.toBeNull();
      expect(p.reason).toMatch(/。$/);
      expect(Array.from(p.reason).length).toBeLessThanOrEqual(55);
    }
  });

  it('不說那裡違法、不放電話與網址', () => {
    for (const p of UNLISTED_PLACES) expect(p.reason).not.toMatch(/違法|違規|非法|占用|佔用|取締|https?:|\d{2,4}-\d{3,4}/);
  });

  it('每一個理由的依據都記在 docs/DATA_SOURCES.md（理由會過期，要照那裡重看）', () => {
    const doc = readFileSync('docs/DATA_SOURCES.md', 'utf8');
    const section = doc.split('\n## 搜尋時說明為什麼沒收的地方')[1]?.split('\n## ')[0] ?? '';
    for (const p of UNLISTED_PLACES) {
      if (p.reason !== SHOP_STREET_REASON) expect(section).toContain(`| ${p.names[0]} |`);
    }
  });
});
