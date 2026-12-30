/** 收藏、搜尋結果的一列寫什麼（APP_SPEC §4.6、§4.7）。收藏怎麼查、搜尋怎麼對到這裡，各自的測試在 features 底下。 */
import { describe, expect, it } from '@jest/globals';

import { venueRowView, type VenueRowSource } from '@/lib/venueRow';

const TODAY = new Date('2026-12-30T10:00:00+08:00');
const BASE: VenueRowSource = {
  name: '水源市場',
  area: '臺北市中正區',
  isDemo: false,
  availability: 'open',
  now: { recruitmentStatus: 'open', recruitmentLastDay: '2026-12-31', description: '市場正在改建，攤商先搬到中繼市場。' },
};
const NOTE = '市場正在改建，攤商先搬到中繼市場';

describe('venueRowView：現在能不能去，決定寫不寫招商與說明', () => {
  it.each([
    ['open', { badge: null, dimmed: false, recruiting: '明天截止', note: NOTE }],
    ['temporarily_closed', { badge: 'temporarily_closed', dimmed: false, recruiting: null, note: NOTE }],
    ['permanently_closed', { badge: 'permanently_closed', dimmed: true, recruiting: null, note: null }],
    ['unlisted', { badge: 'unlisted', dimmed: true, recruiting: null, note: null }],
    ['unknown', { badge: null, dimmed: false, recruiting: null, note: null }],
  ] as const)('%s', (availability, want) => {
    const { badge, dimmed, recruitment, note } = venueRowView({ ...BASE, availability }, TODAY);
    expect({ badge, dimmed, recruiting: recruitment?.deadline ?? null, note }).toEqual(want);
  });

  it('VoiceOver：名稱、狀態、示意資料、哪一區、招商、哪天截止、說明，照這個順序', () => {
    const label = (v: Partial<VenueRowSource>) => venueRowView({ ...BASE, ...v }, TODAY).accessibilityLabel;
    expect(label({ isDemo: true })).toBe(`水源市場，示意資料，臺北市中正區，招商中，明天截止，${NOTE}`);
    expect(label({ availability: 'temporarily_closed' })).toBe(`水源市場，暫停營業，臺北市中正區，${NOTE}`);
    expect(label({ availability: 'permanently_closed', isDemo: true })).toBe('水源市場，已歇業，示意資料，臺北市中正區');
    // 沒有地區時不會留下多的「，」
    expect(label({ area: '', now: undefined })).toBe('水源市場');
  });

  it('資料少了招商或說明（伺服器還沒更新）：只是不寫，不會出錯', () => {
    for (const now of [undefined, {}, { recruitmentStatus: null, recruitmentLastDay: null, description: null }]) {
      expect(venueRowView({ ...BASE, now }, TODAY)).toMatchObject({ recruitment: null, note: null, accessibilityLabel: '水源市場，臺北市中正區' });
    }
    expect(venueRowView({ ...BASE, now: { recruitmentStatus: 'open' } }, TODAY).recruitment).toMatchObject({ status: 'open', deadline: null });
  });
});
