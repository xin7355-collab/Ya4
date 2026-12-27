import { describe, expect, it } from '@jest/globals';

import { compareVenues, venueRank, type VenueOrderFields } from '@/lib/venueOrder';

let n = 0;
const v = (name: string, over: Partial<VenueOrderFields> = {}): VenueOrderFields => ({
  id: `v-${String((n += 1)).padStart(3, '0')}`,
  name,
  recruitmentStatus: null,
  recruitmentLastDay: null,
  hasFeePlan: false,
  weekdays: [],
  ...over,
});

describe('venueRank（排在第幾段）', () => {
  it('招商中、常態招商在最前面；尚未公告、額滿、截止都不算現在能報名', () => {
    expect(venueRank(v('a', { recruitmentStatus: 'open' }))).toBe(0);
    expect(venueRank(v('a', { recruitmentStatus: 'always_open' }))).toBe(0);
    for (const recruitmentStatus of ['not_announced', 'full', 'closed', null] as const) {
      expect({ recruitmentStatus, rank: venueRank(v('a', { recruitmentStatus })) }).toEqual({ recruitmentStatus, rank: 3 });
    }
  });

  it('再來是有攤位費的、知道每週哪幾天營業的；有攤位費就不必知道哪幾天', () => {
    expect(venueRank(v('a', { hasFeePlan: true }))).toBe(1);
    expect(venueRank(v('a', { weekdays: [6] }))).toBe(2);
    expect(venueRank(v('a', { hasFeePlan: true, weekdays: [6] }))).toBe(1);
    expect(venueRank(v('a'))).toBe(3);
  });

  it('不知道有沒有（還沒更新的資料庫、手機裡存的舊清單）當成沒有，不會排到前面', () => {
    expect(venueRank({ recruitmentStatus: null, hasFeePlan: undefined })).toBe(3);
    expect(venueRank({ recruitmentStatus: null, hasFeePlan: null, weekdays: undefined })).toBe(3);
  });
});

describe('compareVenues（清單的先後）', () => {
  const inOrder = [
    v('9 明天截止', { recruitmentStatus: 'open', recruitmentLastDay: '2026-12-28' }),
    v('7 年底截止', { recruitmentStatus: 'open', recruitmentLastDay: '2026-12-31' }),
    v('8 年底截止', { recruitmentStatus: 'open', recruitmentLastDay: '2026-12-31', hasFeePlan: true }),
    v('5 常態招商', { recruitmentStatus: 'always_open' }),
    v('6 沒寫截止', { recruitmentStatus: 'open' }),
    v('4 有攤位費', { hasFeePlan: true }),
    v('3 知道哪幾天', { weekdays: [1, 2, 3] }),
    v('1 只有名稱', { recruitmentStatus: 'closed' }),
    v('2 同名'),
    v('2 同名'),
  ];

  it('段落 → 快截止的在前（沒有截止日的在後）→ 名稱 → id；和拿到的順序無關', () => {
    // 倒過來、輪轉、交錯：每一種開頭都要排回同一個順序
    for (let shift = 0; shift < inOrder.length; shift += 1) {
      const rotated = [...inOrder.slice(shift), ...inOrder.slice(0, shift)];
      for (const start of [rotated, [...rotated].reverse(), [...rotated.filter((_, i) => i % 2), ...rotated.filter((_, i) => !(i % 2))]]) {
        expect([...start].sort(compareVenues).map((x) => `${x.name} ${x.id}`)).toEqual(inOrder.map((x) => `${x.name} ${x.id}`));
      }
    }
  });

  it('名稱照字碼順序，不照執行環境的中文排序表', () => {
    const rows = [v('臺中市場'), v('一中市場'), v('a 市場'), v('B 市場')];
    expect(rows.sort(compareVenues).map((x) => x.name)).toEqual(['B 市場', 'a 市場', '一中市場', '臺中市場']);
  });
});
