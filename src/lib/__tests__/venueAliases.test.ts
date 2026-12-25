import { describe, expect, it } from '@jest/globals';

import { getVenueSearchPlaces } from '@/features/search/venueSearchPlaces';
import { shownAliases } from '@/lib/venueAliases';

function shown(name: string, aliases: string[], countyName = '高雄市', districtName = '左營區') {
  return shownAliases(name, aliases, countyName + districtName);
}

describe('shownAliases（「又稱」列哪些別名；場地頁與搜尋結果共用）', () => {
  it('平常的叫法照原本的順序全部列', () => {
    const aliases = ['延平北路夜市', '延三觀光夜市', '大橋頭夜市'];
    expect(shown('延平北路3段攤販集中場', aliases, '臺北市', '大同區')).toEqual(aliases);
    expect(shown('平安市場', ['岡山第一公有零售市場'], '高雄市', '岡山區')).toEqual(['岡山第一公有零售市場']);
    expect(shown('甲市場', [])).toEqual([]);
  });

  it('已經包含在名稱裡的不列（台／臺、空白、標點不計）', () => {
    expect(shown('六合二路攤販臨時集中場', ['六合二路', '六合觀光夜市'])).toEqual(['六合觀光夜市']);
    expect(shown('楊梅第一公有零售市場', ['第一公有零售市場'], '桃園市', '楊梅區')).toEqual([]);
    expect(shown('台中文心玉市天目城', ['臺中文心玉市', '天目城'], '臺中市', '南屯區')).toEqual([]);
    expect(shown('建國市場（建華一街）', ['建國市場', '賊仔市'], '屏東縣', '屏東市')).toEqual(['賊仔市']);
  });

  it('只是在名稱前面加縣市或區名的不列（全名、簡稱、升格前的寫法、縣市加區名）', () => {
    expect(shown('南門公有零售市場', ['新竹市南門公有零售市場'], '新竹市', '東區')).toEqual([]);
    expect(shown('瑞豐夜市', ['左營瑞豐夜市', '高雄瑞豐夜市', '高雄市左營區瑞豐夜市'])).toEqual([]);
    expect(shown('興仁市場', ['中壢市興仁市場', '桃園中壢興仁市場'], '桃園市', '中壢區')).toEqual([]);
    expect(shown('建國市場', ['臺中建國市場', '台中市東區建國市場'], '臺中市', '東區')).toEqual([]);
  });

  it('加的是別的地名、或去掉區名後和名稱不一樣的要列', () => {
    expect(shown('花園夜市', ['鄭仔寮花園夜市'], '臺南市', '北區')).toEqual(['鄭仔寮花園夜市']);
    expect(shown('廟口', ['仁三路廟口夜市'], '基隆市', '仁愛區')).toEqual(['仁三路廟口夜市']);
    expect(shown('大甲蔣公路觀光夜市攤販集中區', ['大甲蔣公路觀光夜市', '大甲夜市'], '臺中市', '大甲區')).toEqual(['大甲夜市']);
    expect(shown('西螺第二公有零售市場', ['第二公有零售市場', '西螺東市場'], '雲林縣', '西螺鎮')).toEqual(['西螺東市場']);
    // 別的縣市或區名不算「所在的」；兩個字的區名（東區）不會只拿「東」去比
    expect(shown('瑞豐夜市', ['鳳山瑞豐夜市'])).toEqual(['鳳山瑞豐夜市']);
    expect(shown('門市場', ['東門市場'], '臺中市', '東區')).toEqual(['東門市場']);
  });

  it('22 個縣市都拆得出縣市名與區名（「嘉義縣太保市」「新竹縣竹北市」的區名也有「市」）', () => {
    const places = getVenueSearchPlaces();
    expect(places.counties).toHaveLength(22);
    for (const c of places.counties) {
      const county = c.names[0] ?? '';
      const district = places.districts.find((d) => d.countyCode === c.code)?.name ?? '';
      expect(shown('甲市場', [`${county}${district}甲市場`, `${county}甲市場`, `${district}甲市場`, '乙市場'], county, district)).toEqual(['乙市場']);
    }
  });

  it('不知道所在的縣市區名時，只略過已經包含在名稱裡的', () => {
    expect(shownAliases('瑞豐夜市', ['左營瑞豐夜市', '瑞豐'], '')).toEqual(['左營瑞豐夜市']);
  });
});
