import { describe, expect, it } from '@jest/globals';

import { roadNumberForms } from '@/lib/roadNumberForms';

/**
 * src/lib/roadNumberForms.ts 的邊界情況。與 DB public.road_number_forms 的比較在 searchShared.test.ts
 * （共用案例 search_cases.json 的 number_forms，SQL 測試 22 跑同一份）。
 */
describe('roadNumberForms', () => {
  it('段、路、街前面的數字兩種寫法都有，第一個是原本的字', () => {
    expect(roadNumberForms('延平北路三段')).toEqual(['延平北路三段', '延平北路3段']);
    expect(roadNumberForms('延平北路3段')).toEqual(['延平北路3段', '延平北路三段']);
    expect(roadNumberForms('光華2路')).toEqual(['光華2路', '光華二路']);
    expect(roadNumberForms('大墩11街')).toEqual(['大墩11街', '大墩十一街']);
    expect(roadNumberForms('大墩十一街88號')).toEqual(['大墩十一街88號', '大墩11街88號']);
  });

  it('1–99 兩個方向換來換去都一樣', () => {
    const han = ['一', '九', '十', '十一', '十九', '二十', '二十一', '三十', '九十九'];
    const num = [1, 9, 10, 11, 19, 20, 21, 30, 99];
    han.forEach((h, i) => {
      expect(roadNumberForms(`中山${h}街`)).toEqual([`中山${h}街`, `中山${num[i]}街`]);
      expect(roadNumberForms(`中山${num[i]}街`)).toEqual([`中山${num[i]}街`, `中山${h}街`]);
    });
    // 全部 1–99：換過去再換回來是原本的字
    for (let n = 1; n <= 99; n += 1) {
      const [, other] = roadNumberForms(`甲${n}路`);
      expect(other).toBeDefined();
      expect(roadNumberForms(other ?? '')[1]).toBe(`甲${n}路`);
    }
  });

  it('路和段各自一組：路名用國字、段用阿拉伯數字的寫法也有；最多 5 種、不重複', () => {
    expect(roadNumberForms('四維三路2段')).toEqual(['四維三路2段', '四維3路2段', '四維3路二段', '四維三路二段']);
    // 原本的字兩段寫法不一致（少見）：原本的字＋四種組合＝5 種
    const mixed = roadNumberForms('中山一段二街3街');
    expect(mixed).toHaveLength(5);
    expect(new Set(mixed).size).toBe(5);
    expect(mixed[0]).toBe('中山一段二街3街');
  });

  it('「第」後面的數字也換', () => {
    expect(roadNumberForms('第一公有市場')).toEqual(['第一公有市場', '第1公有市場']);
    expect(roadNumberForms('第1市場')).toEqual(['第1市場', '第一市場']);
    expect(roadNumberForms('第十二市場')).toEqual(['第十二市場', '第12市場']);
  });

  it('不換的：路名本身的數字、巷弄號、還沒打完、100 以上、0 開頭、沒有數字', () => {
    for (const q of ['三民路', '五權南路', '四維', '延平北路三', '29巷', '二十九巷', '3弄', '88號', '100路', '05街', '夜市', '一中街', '']) {
      expect(roadNumberForms(q)).toEqual([q]);
    }
  });

  it('超過一位的國字連寫只換最後一個數字（一二三街不是 123 街）', () => {
    expect(roadNumberForms('中港一二三街')).toEqual(['中港一二三街', '中港一二3街']);
  });
});
