/**
 * 分享出去的文字（src/lib/shareText.ts；APP_SPEC §4.4、§4.5）。畫面上按得到、真的送出這段字：e2e `share.spec.ts`。
 *
 * 收到的人只看得到這段字，而且常常過幾天才看到：先用兩則完整的例子逐字比對（多一行、少一行都看得出來），
 * 再一條一條測規則。
 */
import { describe, expect, it } from '@jest/globals';

import { DEMO_SHARE_NOTICE, DISCLAIMER_FEE_RECRUITMENT, LEGAL_UNKNOWN_NOTICE } from '@/constants/attribution';
import {
  recruitingListText,
  venueLinkSummary,
  venueShareText,
  webVenueUrl,
  type SharedListVenue,
  type SharedVenue,
} from '@/lib/shareText';
import type {
  DataSourceRef,
  Recruitment,
  RecruitmentNotice,
  StallFeePlan,
  VenueClosure,
  VenueSession,
} from '@/types/domain';

/** 台灣時間 → Date（台灣固定 UTC+8） */
const tw = (local: string) => new Date(`${local}+08:00`);
const NOW = tw('2026-12-27T11:00:00');

const NOTICE_URL = 'https://www.tcma.gov.taipei/notice/1';

function src(over: Partial<DataSourceRef> = {}): DataSourceRef {
  return {
    id: 's1',
    kind: 'gov_open_data',
    title: '新北市公有市場及超市清冊',
    publisher: '新北市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/125863',
    license: 'ogdl_tw_v1',
    attributionText: null,
    retrievedAt: null,
    ...over,
  };
}

function session(over: Partial<VenueSession> = {}): VenueSession {
  return {
    id: 'ses',
    sessionType: 'morning_market',
    recurrence: { kind: 'weekly', byday: [2, 3, 4, 5, 6, 7] },
    opensAt: '06:00',
    closesAt: '13:00',
    closesNextDay: false,
    validFrom: null,
    validUntil: null,
    note: null,
    verificationLevel: 'unverified',
    verifiedAt: null,
    version: 1,
    ...over,
  };
}

function closure(from: string | null, until: string | null, over: Partial<VenueClosure> = {}): VenueClosure {
  return { id: `${from}`, from, until, reason: 'other', note: null, ...over };
}

function recruitment(over: Partial<Recruitment> = {}): Recruitment {
  return {
    id: 'r1',
    venueId: 'v1',
    status: 'open',
    applyFrom: null,
    applyUntil: null,
    applyMethod: null,
    applyUrl: NOTICE_URL,
    selection: null,
    quota: null,
    goodsRestrictions: null,
    foodSafetyReq: null,
    requiredDocuments: [],
    contactNote: null,
    deadlineAt: null,
    resultAnnounceAt: null,
    verificationLevel: 'unverified',
    verifiedAt: null,
    version: 1,
    ...over,
  };
}

function plan(over: Partial<StallFeePlan> = {}): StallFeePlan {
  return {
    id: 'p1',
    venueId: 'v1',
    planLabel: '一般攤位',
    locationTier: '',
    goodsScope: 'any',
    stallWidthM: null,
    stallDepthM: null,
    sizeNote: null,
    validFrom: null,
    validUntil: null,
    observedAt: null,
    verifiedAt: null,
    verificationLevel: 'unverified',
    source: null,
    note: null,
    powerAvailable: null,
    waterAvailable: null,
    restrictions: null,
    components: [],
    version: 1,
    ...over,
  };
}

/** 只有名稱、地址、管理單位與電話的公有市場 */
const VENUE: SharedVenue = {
  shortId: 'jy96zr5g',
  name: '水源市場',
  venueKind: 'public_market',
  countyCode: '63000',
  countyName: '臺北市',
  districtCode: '63000050',
  districtName: '中正區',
  address: '臺北市中正區羅斯福路四段92號',
  lng: 121.53501,
  lat: 25.013761,
  status: 'published',
  isDemo: false,
  legalBasis: 'public_market',
  description: null,
  sessions: [],
  closures: [],
  feePlans: [],
  rentMin: null,
  rentMax: null,
  rentUnit: null,
  recruitments: [],
  managerOrg: '臺北市市場處',
  contactPhone: '02-2365-0797',
  websiteUrl: null,
  socialUrl: null,
  source: null,
};

const text = (over: Partial<SharedVenue> = {}, now: Date = NOW) => venueShareText({ ...VENUE, ...over }, now);
const lines = (over: Partial<SharedVenue> = {}, now: Date = NOW) => text(over, now).split('\n');
/** 開頭是這幾個字的那幾行 */
const linesOf = (prefix: string, over: Partial<SharedVenue> = {}, now: Date = NOW) =>
  lines(over, now).filter((l) => l.startsWith(prefix));

describe('venueShareText：場地頁的「分享」', () => {
  it('資料齊全的場地：完整的一則，逐字比對', () => {
    const full: Partial<SharedVenue> = {
      description: '2026 年 9 月起，地下一樓整修。',
      sessions: [
        session({ note: '一樓' }),
        session({ id: 'b', sessionType: 'night_market', recurrence: { kind: 'daily' }, opensAt: '17:00', closesAt: '01:00', closesNextDay: true, note: '二樓；公告沒寫營業日，本站當作每天。' }),
      ],
      closures: [
        closure('2027-02-06', '2027-02-11', { reason: 'lunar_new_year', note: '市場處公布的休市日。' }),
        closure('2027-01-07', '2027-01-08', { note: '市場處公布的休市日。' }),
      ],
      feePlans: [plan()],
      rentMin: 1775,
      rentMax: 2518,
      rentUnit: 'per_month',
      hasFeePlan: true,
      feeGoodsLimited: true,
      recruitments: [
        recruitment({ id: 'r2', status: 'always_open', applyUrl: null, source: src({ url: 'https://www.tcma.gov.taipei/notice/2' }) }),
        recruitment({ applyUntil: '2026-12-29', deadlineAt: '2026-12-28T17:00:00+08:00' }),
      ],
      websiteUrl: 'https://example.com/market',
      socialUrl: 'https://www.facebook.com/market',
      source: src(),
    };
    expect(text(full)).toBe(
      [
        '水源市場（臺北市中正區）',
        '地址：臺北市中正區羅斯福路四段92號',
        '2026 年 9 月起，地下一樓整修。',
        '早市：週二至週日 06:00–13:00',
        '※一樓',
        '夜市：每天 17:00–翌日01:00',
        '※二樓；公告沒寫營業日，本站當作每天。',
        '近期休市：2027/01/07（四）、2027/02/06（六）–02/10（三） 春節休市',
        '※市場處公布的休市日。',
        '攤位費：月租 NT$1,775–2,518（只適用部分品項）',
        '招商中：12/28（一）17:00 截止',
        `詳情：${NOTICE_URL}`,
        '常態招商',
        '詳情：https://www.tcma.gov.taipei/notice/2',
        '管理或主辦單位：臺北市市場處（02-2365-0797）',
        '官方網站：https://example.com/market',
        '社群專頁：https://www.facebook.com/market',
        '地圖：https://www.google.com/maps/search/?api=1&query=25.013761,121.53501',
        '',
        DISCLAIMER_FEE_RECRUITMENT,
        '（2026/12/27 從「攤販人生」App 分享）',
      ].join('\n'),
    );
  });

  it('沒有資料的項目整行不寫：不寫「未提供」「見詳情」，也沒有空白行', () => {
    expect(text({ address: null, managerOrg: null, contactPhone: null, countyCode: '99999', districtCode: '99999010' })).toBe(
      [
        '水源市場（臺北市中正區）',
        '地圖：https://www.google.com/maps/search/?api=1&query=25.013761,121.53501',
        '',
        DISCLAIMER_FEE_RECRUITMENT,
        '（2026/12/27 從「攤販人生」App 分享）',
      ].join('\n'),
    );
  });

  it('只寫日期，不寫隔天就不對的話：今天、明天截止的也一樣', () => {
    const recruitments = [
      recruitment({ id: 'a', deadlineAt: '2026-12-27T17:00:00+08:00' }),
      recruitment({ id: 'b', deadlineAt: '2026-12-28T17:00:00+08:00', applyUrl: 'https://example.com/b' }),
    ];
    const all = text({ recruitments, sessions: [session({ recurrence: { kind: 'daily' } })] });
    expect(all).toContain('招商中：12/27（日）17:00 截止');
    expect(all).toContain('招商中：12/28（一）17:00 截止');
    expect(all).not.toMatch(/今天|明天|後天|還剩|營業中|非營業/);
  });

  it('不是今年的日期寫出年份；隔年分享的截止日也對', () => {
    expect(linesOf('招商中', { recruitments: [recruitment({ applyUntil: '2027-07-28' })] })).toEqual(['招商中：2027/07/27（二）截止']);
    expect(linesOf('招商中', { recruitments: [recruitment({ applyUntil: '2027-07-28' })] }, tw('2027-01-02T09:00:00'))).toEqual([
      '招商中：7/27（二）截止',
    ]);
  });

  describe('幾點截止：那個時刻就在最後一天才寫', () => {
    const deadline = (r: Partial<Recruitment>) => linesOf('招商中', { recruitments: [recruitment(r)] })[0];

    it('報名期間和截止時刻是同一天', () => {
      expect(deadline({ applyUntil: '2026-12-31', deadlineAt: '2026-12-30T12:30:00+08:00' })).toBe('招商中：12/30（三）12:30 截止');
    });

    it('報名期間先結束：截止時刻是別天的，只寫日期', () => {
      expect(deadline({ applyUntil: '2026-12-30', deadlineAt: '2027-01-05T17:00:00+08:00' })).toBe('招商中：12/29（二）截止');
    });

    it('半夜 0 點截止：最後一天是前一天，不寫「12/29 00:00」', () => {
      expect(deadline({ deadlineAt: '2026-12-29T00:00:00+08:00' })).toBe('招商中：12/28（一）截止');
    });

    it('資料庫回的是 UTC：換成台灣時間', () => {
      expect(deadline({ deadlineAt: '2026-12-28T09:00:00+00:00' })).toBe('招商中：12/28（一）17:00 截止');
    });

    it('沒寫哪天截止、常態招商：只寫狀態', () => {
      expect(linesOf('招商中', { recruitments: [recruitment()] })).toEqual(['招商中']);
      expect(linesOf('常態招商', { recruitments: [recruitment({ status: 'always_open' })] })).toEqual(['常態招商']);
    });
  });

  it('現在不能報名的不列：資料庫還寫招商中、但剛剛已經截止的也不列', () => {
    const recruitments = [
      recruitment({ id: 'a', deadlineAt: '2026-12-27T11:00:00+08:00' }),
      recruitment({ id: 'b', applyUntil: '2026-12-27' }),
      recruitment({ id: 'c', status: 'not_announced' }),
      recruitment({ id: 'd', status: 'full' }),
      recruitment({ id: 'e', status: 'closed' }),
    ];
    expect(text({ recruitments })).not.toMatch(/招商|截止|詳情/);
  });

  it('好幾筆招商：快截止的在前（同一天的，有寫幾點的在前），沒寫截止日的在後，常態招商最後', () => {
    const recruitments = [
      recruitment({ id: 'a', status: 'always_open', applyUrl: 'https://example.com/a' }),
      recruitment({ id: 'b', applyUrl: 'https://example.com/b' }),
      recruitment({ id: 'c', applyUntil: '2026-12-31', applyUrl: 'https://example.com/c' }),
      recruitment({ id: 'd', deadlineAt: '2026-12-30T17:00:00+08:00', applyUrl: 'https://example.com/d' }),
      recruitment({ id: 'e', deadlineAt: '2026-12-29T17:00:00+08:00', applyUrl: 'https://example.com/e' }),
    ];
    expect(linesOf('詳情', { recruitments })).toEqual(['e', 'd', 'c', 'b', 'a'].map((id) => `詳情：https://example.com/${id}`));
  });

  it('公開標租：截止時間下面提醒領文件可能更早截止；抽籤、已經截止的不寫', () => {
    const deadlineAt = '2026-12-28T17:00:00+08:00';
    const about = (r: Partial<Recruitment>) => {
      const lines = text({ recruitments: [recruitment(r)] }).split('\n');
      return lines.slice(lines.findIndex((l) => l.startsWith('招商中')), lines.indexOf(`詳情：${NOTICE_URL}`) + 1);
    };
    expect(about({ deadlineAt, selection: 'tender' })).toEqual([
      '招商中：12/28（一）17:00 截止',
      '※公開標租要先領招標文件，領取可能更早截止，請先看公告。',
      `詳情：${NOTICE_URL}`,
    ]);
    expect(about({ deadlineAt, selection: 'lottery' })).toEqual(['招商中：12/28（一）17:00 截止', `詳情：${NOTICE_URL}`]);
    expect(text({ recruitments: [recruitment({ deadlineAt: '2026-12-27T11:00:00+08:00', selection: 'tender' })] })).not.toContain('標租');
  });

  it('公告網址：報名網址優先，沒有就用那筆資料的來源；只收 https://', () => {
    const url = (r: Partial<Recruitment>) => linesOf('詳情', { recruitments: [recruitment(r)] });
    expect(url({ source: src() })).toEqual([`詳情：${NOTICE_URL}`]);
    expect(url({ applyUrl: null, source: src() })).toEqual(['詳情：https://data.gov.tw/dataset/125863']);
    expect(url({ applyUrl: 'http://example.com/form', source: src() })).toEqual(['詳情：https://data.gov.tw/dataset/125863']);
    expect(url({ applyUrl: 'javascript:alert(1)', source: null })).toEqual([]);
    // 手機裡的舊快取沒有來源（undefined）
    expect(url({ applyUrl: null })).toEqual([]);
  });

  describe('暫停營業、已歇業：寫在名稱前面；以前的時段、攤位費、招商、休市都不寫', () => {
    const old: Partial<SharedVenue> = {
      sessions: [session()],
      closures: [closure('2027-01-07', '2027-01-08')],
      feePlans: [plan()],
      rentMin: 3000,
      rentMax: 3000,
      rentUnit: 'per_month',
      recruitments: [recruitment({ status: 'always_open' })],
      contactPhone: null,
      source: src(),
    };
    const OLD_FACTS = /早市|休市|攤位費：|招商|詳情/;

    it('暫停營業：地圖與可以先問的機關照寫（要問什麼時候恢復）', () => {
      const all = text({ ...old, status: 'temporarily_closed', description: '2026 年 11 月動工重建。' });
      expect(all.split('\n')[0]).toBe('【暫停營業】水源市場（臺北市中正區）');
      expect(all).toContain('2026 年 11 月動工重建。');
      expect(all).not.toMatch(OLD_FACTS);
      expect(all).toContain('地圖：');
      expect(all).toContain('可以先問：臺北市市場處');
    });

    it('已歇業：不能去擺攤了，不附地圖，也不叫人打電話去問；附上依據', () => {
      const all = text({ ...old, status: 'permanently_closed' });
      expect(all.split('\n')[0]).toBe('【已歇業】水源市場（臺北市中正區）');
      expect(all).not.toMatch(OLD_FACTS);
      expect(all).not.toMatch(/地圖：|可以先問/);
      expect(all).toContain('資料來源：新北市政府經濟發展局「新北市公有市場及超市清冊」\nhttps://data.gov.tw/dataset/125863');
    });
  });

  it('地圖上的點是大概位置（沿路擺的攤集區、夜市）：寫出攤位可能在周圍多遠；差不多就在那裡的不寫', () => {
    const url = 'https://www.google.com/maps/search/?api=1&query=25.013761,121.53501';
    expect(lines({ locationAccuracyM: 304 })).toContain(`地圖（大概位置，攤位可能在周圍約 310 公尺內）：${url}`);
    for (const locationAccuracyM of [50, null, undefined]) {
      expect(lines({ locationAccuracyM })).toContain(`地圖：${url}`);
    }
    expect(text({ locationAccuracyM: 304, status: 'permanently_closed' })).not.toContain('大概位置');
  });

  it('合法性未查證：照畫面上那句提醒寫；查證過的不寫', () => {
    expect(lines({ legalBasis: 'unknown' })).toContain(LEGAL_UNKNOWN_NOTICE);
    expect(text()).not.toContain(LEGAL_UNKNOWN_NOTICE);
  });

  it('示意資料：第一行就說是示意；也不把真的機關電話附在假場地旁邊', () => {
    const demo = lines({ isDemo: true, managerOrg: null, contactPhone: null });
    expect(demo.slice(0, 2)).toEqual([DEMO_SHARE_NOTICE, '水源市場（臺北市中正區）']);
    expect(demo.join('\n')).not.toContain('可以先問');
    expect(text()).not.toContain('示意');
  });

  it('免責逐字用攤位費與招商區塊那一句；寫出是哪一天分享的（台灣日期）', () => {
    // UTC 還是 12/26，台灣已經 12/27
    expect(lines({}, new Date('2026-12-26T16:30:00Z')).slice(-3)).toEqual([
      '',
      DISCLAIMER_FEE_RECRUITMENT,
      '（2026/12/27 從「攤販人生」App 分享）',
    ]);
  });

  describe('營業時段', () => {
    const weekend = session({ id: 'w', recurrence: { kind: 'weekly', byday: [6, 7] }, closesAt: '14:00' });

    it('備註都一樣的只在最後寫一次，並寫出適用幾個時段；有一個不一樣就各寫各的', () => {
      const same = [session({ note: '休市日問管理室' }), { ...weekend, note: '休市日問管理室' }];
      expect(linesOf('※', { sessions: same })).toEqual(['※說明（以上 2 個時段都適用）：休市日問管理室']);
      expect(linesOf('※', { sessions: [same[0], { ...weekend, note: '含攤販區' }] })).toEqual(['※休市日問管理室', '※含攤販區']);
      expect(linesOf('※', { sessions: [same[0], weekend] })).toEqual(['※休市日問管理室']);
    });

    it('已經結束的不寫；有起訖日的寫出來', () => {
      expect(
        lines({
          sessions: [
            session({ id: 'old', opensAt: '05:00', validUntil: '2026-12-27' }),
            session({ id: 'now', validUntil: '2027-01-01' }),
            session({ id: 'next', opensAt: '07:00', validFrom: '2027-01-01' }),
          ],
        }).filter((l) => l.startsWith('早市')),
      ).toEqual(['早市：週二至週日 06:00–13:00（到 2026/12/31 為止）', '早市：週二至週日 07:00–13:00（自 2027/01/01 起）']);
    });

    it('只知道是哪一種市場、不知道哪幾天幾點的：整行不寫', () => {
      const typeOnly = session({ recurrence: { kind: 'unknown' }, opensAt: null, closesAt: null, note: '名冊只寫早市' });
      expect(text({ sessions: [typeOnly] })).not.toMatch(/早市|※/);
    });

    it('知道哪幾天、不知道幾點的：寫哪幾天', () => {
      expect(linesOf('早市', { sessions: [session({ opensAt: null, closesAt: null })] })).toEqual(['早市：週二至週日 時間未提供']);
    });

    it('照農曆辦的：提醒以主辦單位公告為準', () => {
      const lunar = session({ sessionType: 'night_market', recurrence: { kind: 'lunar_monthly', days: [2, 16] } });
      expect(linesOf('※', { sessions: [lunar] })).toEqual(['※農曆日期請以主辦單位公告為準。']);
    });
  });

  describe('近期休市（今天起 60 天，同場地頁）', () => {
    it('說明不一樣的各寫一行，看得出哪一句是說哪一天；沒有說明的只寫日期', () => {
      const closures = [
        closure('2026-12-29', '2026-12-30', { note: '每月最後一個週二公休' }),
        closure('2027-01-07', '2027-01-08'),
        closure('2027-02-06', '2027-02-11', { reason: 'lunar_new_year', note: '除夕照常' }),
      ];
      expect(lines({ closures }).slice(2, 7)).toEqual([
        '近期休市：12/29（二）',
        '※每月最後一個週二公休',
        '近期休市：2027/01/07（四）',
        '近期休市：2027/02/06（六）–02/10（三） 春節休市',
        '※除夕照常',
      ]);
    });

    it('已經過了的、60 天以後的不寫；還不知道哪天恢復的寫出來', () => {
      const closures = [closure('2026-12-20', '2026-12-27'), closure('2027-02-25', '2027-02-26')];
      expect(linesOf('近期休市', { closures })).toEqual([]);
      expect(linesOf('近期休市', { closures: [closure('2026-12-20', null, { reason: 'renovation' })] })).toEqual([
        '近期休市：12/20（日）起 整修休市，恢復日期未定',
      ]);
    });

    it('手機裡的舊快取沒有休市欄位：照常寫其他的', () => {
      expect(text({ closures: undefined, sessions: [session()] })).toContain('早市：');
    });
  });

  describe('春節還沒公告的場地：後面加一句先問管理單位', () => {
    const beforeNewYear = tw('2027-01-10T09:00:00');
    const has = (over: Partial<SharedVenue>, now: Date) => text(over, now).includes('是春節');

    it('除夕前 30 天起才寫', () => {
      expect(has({ sessions: [session()] }, NOW)).toBe(false);
      expect(has({ sessions: [session()] }, tw('2027-01-05T23:59:00'))).toBe(false);
      expect(has({ sessions: [session()] }, tw('2027-01-06T00:00:00'))).toBe(true);
      expect(has({ sessions: [session()] }, tw('2027-02-10T23:59:00'))).toBe(true);
      expect(has({ sessions: [session()] }, tw('2027-02-11T00:00:00'))).toBe(false);
      expect(lines({ sessions: [session()] }, beforeNewYear)).toContain(
        '2/5（五）–2/10（三）是春節，很多市場和夜市會休市或改時間，去之前先問管理單位。',
      );
    });

    it('已經登錄這次春節休市的、沒有寫哪幾天營業的，不寫', () => {
      const closures = [closure('2027-02-06', '2027-02-11', { reason: 'lunar_new_year' })];
      expect(has({ sessions: [session()], closures }, beforeNewYear)).toBe(false);
      expect(has({ sessions: [] }, beforeNewYear)).toBe(false);
    });
  });

  describe('攤位費：和清單卡片同一個金額', () => {
    const fee = (over: Partial<SharedVenue>) => linesOf('攤位費', { rentMin: 300, rentMax: 300, rentUnit: 'per_operating_day', ...over });

    it('只適用部分品項、另有抽成都要寫', () => {
      const commission = plan({
        components: [
          { id: 'c', component: 'commission', amountMin: null, amountMax: null, pctMin: 10, pctMax: null, unit: 'per_event', refundable: false, note: null },
        ],
      });
      expect(fee({ feePlans: [plan()] })).toEqual(['攤位費：日租 NT$300']);
      expect(fee({ feePlans: [commission], feeGoodsLimited: true })).toEqual(['攤位費：日租 NT$300（只適用部分品項，另有抽成）']);
      // 抽成是下個月才開始的方案：現在的金額不寫「另有抽成」
      expect(fee({ feePlans: [{ ...commission, validFrom: '2027-02-01' }] })).toEqual(['攤位費：日租 NT$300']);
    });

    it('沒有金額的整行不寫（收到的人沒有「見詳情」可以點）', () => {
      expect(fee({ rentMin: null, rentMax: null, rentUnit: null, feePlans: [plan()], hasFeePlan: true })).toEqual([]);
      expect(fee({ rentMin: null, rentMax: null, rentUnit: null, hasFeePlan: false })).toEqual([]);
    });
  });

  describe('聯絡', () => {
    const contact = (over: Partial<SharedVenue>) => lines(over).filter((l) => /^(管理或主辦單位|電話|可以先問)：/.test(l));

    it('沒有電話的：多一行可以先問的機關，不說它就是管理單位', () => {
      expect(contact({ managerOrg: '某某夜市管理委員會', contactPhone: null })).toEqual([
        '管理或主辦單位：某某夜市管理委員會',
        expect.stringMatching(/^可以先問：臺北市市場處（0[\d-]+）$/),
      ]);
      expect(contact({ managerOrg: null, contactPhone: null })).toEqual([expect.stringMatching(/^可以先問：臺北市市場處（/)]);
    });

    it('只有電話、不知道誰管：寫電話；分機照寫', () => {
      expect(contact({ managerOrg: null, contactPhone: '02-2276-5006 轉 1005' })).toEqual(['電話：02-2276-5006 轉 1005']);
    });
  });

  describe('資料來源：沒有招商公告、官網可以附時才寫，每一則至少有一個能查證的網址', () => {
    const source = (over: Partial<SharedVenue>) => {
      const all = lines(over);
      const at = all.findIndex((l) => l.startsWith('資料來源：'));
      return at < 0 ? null : all.slice(at, at + 2);
    };

    it('有招商公告、官網或社群專頁：不寫', () => {
      expect(source({ source: src(), recruitments: [recruitment()] })).toBeNull();
      expect(source({ source: src(), websiteUrl: 'https://example.com' })).toBeNull();
      expect(source({ source: src(), socialUrl: 'https://example.com' })).toBeNull();
    });

    it('招商沒有附公告、官網不是 https：還是要寫', () => {
      const dataset = ['資料來源：新北市政府經濟發展局「新北市公有市場及超市清冊」', 'https://data.gov.tw/dataset/125863'];
      expect(source({ source: src(), recruitments: [recruitment({ applyUrl: null })] })).toEqual(dataset);
      expect(source({ source: src(), websiteUrl: 'http://example.com' })).toEqual(dataset);
      expect(text({ websiteUrl: 'http://example.com', socialUrl: 'http://example.com' })).not.toContain('example.com');
    });

    it('標題已經寫了機關的不再寫一次；標題裡的引號改成內層引號', () => {
      const titled = src({ title: '臺北市市場處「傳統市(商)場」：水源市場', publisher: '臺北市市場處' });
      expect(source({ source: titled })?.[0]).toBe('資料來源：臺北市市場處「傳統市(商)場」：水源市場');
      expect(source({ source: { ...titled, publisher: '臺北市政府' } })?.[0]).toBe(
        '資料來源：臺北市政府「臺北市市場處『傳統市(商)場』：水源市場」',
      );
      expect(source({ source: src({ publisher: null, url: null }) })).toEqual(['資料來源：新北市公有市場及超市清冊', '']);
    });
  });
});

describe('網頁版公開以後（src/constants/webLive.ts 有網址）', () => {
  const WEB = 'https://example.com/Ya4/app/';

  it('場地：名稱下一行就是網頁連結；還沒公開（現在）沒有這一行', () => {
    const shared = venueShareText(VENUE, NOW, WEB).split('\n');
    expect(shared.slice(0, 2)).toEqual(['水源市場（臺北市中正區）', `${WEB}venue/jy96zr5g/`]);
    expect(shared.filter((l) => l !== `${WEB}venue/jy96zr5g/`).join('\n')).toBe(venueShareText(VENUE, NOW, null));
  });

  it('示意場地、沒有短代碼的：不附（網頁版上沒有那一頁）', () => {
    expect(venueShareText({ ...VENUE, isDemo: true }, NOW, WEB)).not.toContain(WEB);
    expect(venueShareText({ ...VENUE, shortId: null }, NOW, WEB)).not.toContain(WEB);
  });

  it('招商清單：最後附上網頁版的網址', () => {
    const venue: SharedListVenue = { ...VENUE, id: 'a' };
    const notice: RecruitmentNotice = {
      venueId: 'a',
      status: 'always_open',
      applyUntil: null,
      deadlineAt: null,
      applyUrl: NOTICE_URL,
      sourceUrl: null,
    };
    expect(recruitingListText([venue], [notice], NOW, WEB)).toContain(`\n\n更多擺攤地點：${WEB}\n\n`);
    expect(recruitingListText([venue], [notice], NOW, null)).not.toContain('更多擺攤地點');
  });

  it('網址結尾有斜線：GitHub Pages 上那一頁是資料夾', () => {
    expect(webVenueUrl(WEB, 'jy96zr5g')).toBe('https://example.com/Ya4/app/venue/jy96zr5g/');
  });

  describe('連結預覽的說明（貼到 LINE 時標題下面那一行）', () => {
    const summary = (over: Partial<SharedVenue> = {}) => venueLinkSummary({ ...VENUE, ...over }, NOW);

    it('類型、招商截止日、攤位費、什麼時候開；只寫日期', () => {
      const all = summary({
        recruitments: [recruitment({ deadlineAt: '2026-12-28T17:00:00+08:00' })],
        hasFeePlan: true,
        rentMin: 6000,
        rentMax: 9000,
        rentUnit: 'per_month',
        sessions: [session()],
      });
      expect(all).toBe('公有市場｜招商中：12/28（一）17:00 截止｜攤位費：月租 NT$6,000–9,000｜早市：週二至週日 06:00–13:00');
      expect(all).not.toMatch(/明天|今天|營業中/);
    });

    it('沒有的項目不寫；已經截止的不寫招商中', () => {
      expect(summary()).toBe('公有市場');
      expect(summary({ recruitments: [recruitment({ applyUntil: '2026-12-20' })] })).toBe('公有市場');
    });

    it('暫停營業、已歇業：只說狀態，以前的時段與招商不寫', () => {
      const old = { sessions: [session()], recruitments: [recruitment({ status: 'always_open' })] };
      expect(summary({ ...old, status: 'temporarily_closed' })).toBe('公有市場｜暫停營業');
      expect(summary({ ...old, status: 'permanently_closed' })).toBe('公有市場｜已歇業');
    });

    it('合法性未查證、示意資料要寫出來', () => {
      expect(summary({ legalBasis: 'unknown' })).toBe('公有市場｜合法性未查證');
      expect(summary({ isDemo: true }).startsWith(DEMO_SHARE_NOTICE)).toBe(true);
    });
  });
});

describe('recruitingListText：找攤位的「分享招商清單」', () => {
  const venue = (id: string, name: string, over: Partial<SharedListVenue> = {}): SharedListVenue => ({
    id,
    name,
    countyCode: '63000',
    countyName: '臺北市',
    districtName: '中正區',
    legalBasis: 'public_market',
    isDemo: false,
    ...over,
  });
  const notice = (venueId: string, over: Partial<RecruitmentNotice> = {}): RecruitmentNotice => ({
    venueId,
    status: 'open',
    applyUntil: null,
    deadlineAt: null,
    applyUrl: `https://example.com/${venueId}`,
    sourceUrl: null,
    ...over,
  });
  const LINAN = { countyCode: '10002', countyName: '宜蘭縣', districtName: '冬山鄉' };

  it('完整的一份，逐字比對：招商中在前、快截止的在前；同一份公告的併成一筆', () => {
    const venues = [
      venue('a', '環南市場', { districtName: '萬華區' }),
      venue('b', '水源市場'),
      venue('c', '北斗市場', { countyCode: '10007', countyName: '彰化縣', districtName: '北斗鎮' }),
      venue('d', '林安泰行動餐車攤位', { districtName: '中山區', legalBasis: 'unknown' }),
      venue('e', '冬山市場', LINAN),
    ];
    const shared = 'https://example.com/taipei';
    const notices = [
      notice('a', { status: 'always_open', applyUrl: shared }),
      notice('b', { status: 'always_open', applyUrl: shared }),
      notice('b', { deadlineAt: '2026-12-28T17:00:00+08:00' }),
      notice('c', { applyUntil: '2027-07-28' }),
      notice('d', { status: 'always_open', applyUrl: null, sourceUrl: 'https://laws.gov.taipei/1' }),
      notice('e', { status: 'always_open' }),
    ];
    expect(recruitingListText(venues, notices, NOW)).toBe(
      [
        '正在招攤位的場地（2026/12/27 整理）',
        '※公開標租要先領招標文件，領取可能更早截止，請先看公告。',
        '',
        '【招商中】',
        '・水源市場（臺北市中正區）',
        '12/28（一）17:00 截止',
        'https://example.com/b',
        '',
        '・北斗市場（彰化縣北斗鎮）',
        '2027/07/27（二）截止',
        'https://example.com/c',
        '',
        '【常態招商】',
        '・臺北市：環南市場（萬華區）、水源市場（中正區）',
        shared,
        '',
        '・林安泰行動餐車攤位（臺北市中山區，合法性未查證）',
        'https://laws.gov.taipei/1',
        '',
        '・冬山市場（宜蘭縣冬山鄉）',
        'https://example.com/e',
        '',
        DISCLAIMER_FEE_RECRUITMENT,
        '（「攤販人生」App 整理）',
      ].join('\n'),
    );
  });

  it('按下的那一刻已經截止的不列；一筆都不剩回 null（不送出空的清單）', () => {
    const venues = [venue('a', '甲市場'), venue('b', '乙市場')];
    const notices = [notice('a', { deadlineAt: '2026-12-27T12:00:00+08:00' }), notice('b', { deadlineAt: '2026-12-27T17:00:00+08:00' })];
    expect(recruitingListText(venues, notices, NOW)).toContain('甲市場');
    const noon = recruitingListText(venues, notices, tw('2026-12-27T12:00:00'));
    expect(noon).not.toContain('甲市場');
    expect(noon).toContain('乙市場');
    expect(recruitingListText(venues, notices, tw('2026-12-27T17:00:00'))).toBeNull();
    expect(recruitingListText(venues, [], NOW)).toBeNull();
    expect(recruitingListText([], [], NOW)).toBeNull();
  });

  it('一筆都沒有寫截止時間（都是常態招商）：不提醒領文件', () => {
    const text = recruitingListText([venue('a', '甲市場')], [notice('a', { status: 'always_open' })], NOW);
    expect(text).toContain('【常態招商】');
    expect(text).not.toContain('標租');
  });

  it('公告不屬於清單上的場地：不列', () => {
    expect(recruitingListText([venue('a', '甲市場')], [notice('z')], NOW)).toBeNull();
  });

  it('同一份公告但截止日不同、沒有網址的：不併（看不出是不是同一份）', () => {
    const venues = [venue('a', '甲市場'), venue('b', '乙市場')];
    const url = 'https://example.com/same';
    const count = (notices: RecruitmentNotice[]) => recruitingListText(venues, notices, NOW)?.match(/^・/gm)?.length;
    expect(count([notice('a', { applyUrl: url }), notice('b', { applyUrl: url })])).toBe(1);
    expect(count([notice('a', { applyUrl: url }), notice('b', { applyUrl: url, applyUntil: '2027-01-02' })])).toBe(2);
    expect(count([notice('a', { applyUrl: url }), notice('b', { applyUrl: url, status: 'always_open' })])).toBe(2);
    expect(count([notice('a', { applyUrl: null }), notice('b', { applyUrl: null })])).toBe(2);
  });

  it('併在一起的在不同縣市：每一座都寫縣市；同一座有兩筆一樣的公告只寫一次名字', () => {
    const url = 'https://example.com/same';
    const venues = [venue('a', '甲市場'), venue('b', '乙市場', LINAN)];
    expect(recruitingListText(venues, [notice('a', { applyUrl: url }), notice('b', { applyUrl: url })], NOW)).toContain(
      '・甲市場（臺北市中正區）、乙市場（宜蘭縣冬山鄉）\n',
    );
    expect(recruitingListText(venues, [notice('a'), notice('a')], NOW)).toContain('・甲市場（臺北市中正區）\n');
  });

  it('示意資料：第一行就說是示意', () => {
    expect(recruitingListText([venue('a', '甲市場', { isDemo: true })], [notice('a')], NOW)?.split('\n')[0]).toBe(DEMO_SHARE_NOTICE);
    // 示意的那筆已經截止、沒有列出來：不用說
    const mixed = [venue('a', '甲市場', { isDemo: true }), venue('b', '乙市場')];
    expect(recruitingListText(mixed, [notice('a', { applyUntil: '2026-12-01' }), notice('b')], NOW)).not.toContain('示意');
  });

  it('滿 50 個場地：說可能還有其他的；49 個不用說', () => {
    const MORE = '（一次最多列 50 個場地，可能還有其他的）';
    const venues = Array.from({ length: 50 }, (_, i) => venue(`v${i}`, `第${i}市場`));
    const notices = venues.map((v) => notice(v.id));
    expect(recruitingListText(venues, notices, NOW)).toContain(MORE);
    expect(recruitingListText(venues.slice(1), notices, NOW)).not.toContain(MORE);
  });

  it('不寫使用者的位置：清單帶著離我多遠，也不寫進去', () => {
    const near = { ...venue('a', '甲市場'), distanceM: 1234 };
    expect(recruitingListText([near], [notice('a')], NOW)).not.toMatch(/1234|1\.2|公里|公尺|距離/);
  });
});
