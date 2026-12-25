import { describe, expect, it } from '@jest/globals';

import { askFirst, type AskFirstVenue } from '../askFirst';

/** 嘉義縣民雄鄉、沒有電話、也查不到管理單位的公開場地 */
const VENUE: AskFirstVenue = {
  contactPhone: null,
  managerOrg: null,
  isDemo: false,
  status: 'published',
  countyCode: '10010',
  countyName: '嘉義縣',
  districtCode: '10010050',
  districtName: '民雄鄉',
};
const TAINAN = { countyCode: '67000', countyName: '臺南市', districtCode: '67000310', districtName: '永康區' };

describe('askFirst：沒有電話時可以先問誰', () => {
  it('縣：場地所在的鄉鎮市公所；查不到管理單位時說清楚去問什麼，不說它就是管理單位', () => {
    const ask = askFirst(VENUE);
    expect(ask?.office).toBe('嘉義縣民雄鄉公所');
    expect(ask?.phone).toMatchObject({ number: '05-226-2101', ext: null, telUrl: 'tel:052262101', mobile: false });
    expect(ask?.intro).toBe('還沒查到這裡歸誰管。可以先打給下面的機關，問管理單位是誰、能不能擺攤。');
    expect(ask?.note).toBe('電話取自政府公開資料（2026/12/25 查）。');
  });

  it('有管理單位、只是沒有電話：說沒查到這個場地的電話', () => {
    expect(askFirst({ ...VENUE, managerOrg: '民雄觀光夜市管理委員會' })?.intro).toBe(
      '還沒查到這個場地的電話。可以先打給下面的機關，問要找誰、怎麼申請擺攤。',
    );
  });

  it('六都與三個市：市政府管市場的單位，不管哪一區都同一支', () => {
    expect(askFirst({ ...VENUE, ...TAINAN })).toMatchObject({ office: '臺南市市場處', phone: { number: '06-279-6269' } });
    expect(askFirst({ ...VENUE, ...TAINAN, districtCode: '67000370', districtName: '中西區' })?.office).toBe('臺南市市場處');
  });

  it('公所電話沒有把握的鄉鎮市：改問縣政府；連縣政府那支都沒有把握的不列', () => {
    expect(askFirst({ ...VENUE, districtCode: '10010120', districtName: '水上鄉' })).toMatchObject({
      office: '嘉義縣政府',
      phone: { number: '05-362-0123' },
    });
    const matsu = { countyCode: '09007', countyName: '連江縣', districtCode: '09007010', districtName: '南竿鄉' };
    expect(askFirst({ ...VENUE, ...matsu })).toMatchObject({ office: '連江縣政府', phone: { telUrl: 'tel:083622381' } });
    const lieyu = { countyCode: '09020', countyName: '金門縣', districtCode: '09020050', districtName: '烈嶼鄉' };
    expect(askFirst({ ...VENUE, ...lieyu })).toBeNull();
    // 沒看過的代碼（行政區改制）：不列，不要猜
    expect(askFirst({ ...VENUE, countyCode: '99999', districtCode: '99999010' })).toBeNull();
  });

  it('場地有撥得出去的電話就不列；看不懂的舊資料等於沒有電話，照列', () => {
    expect(askFirst({ ...VENUE, contactPhone: '05-226-2101 轉 150' })).toBeNull();
    expect(askFirst({ ...VENUE, contactPhone: '0912-345-678' })).toBeNull();
    expect(askFirst({ ...VENUE, contactPhone: '請洽管理室' })?.office).toBe('嘉義縣民雄鄉公所');
  });

  it('示意資料、已歇業不列（會有人白打）；暫停營業照列', () => {
    expect(askFirst({ ...VENUE, isDemo: true })).toBeNull();
    expect(askFirst({ ...VENUE, status: 'permanently_closed' })).toBeNull();
    expect(askFirst({ ...VENUE, status: 'temporarily_closed' })?.office).toBe('嘉義縣民雄鄉公所');
  });
});
