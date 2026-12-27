import { describe, expect, it } from '@jest/globals';

import {
  formatRecurrence,
  formatSessionWhen,
  formatTimeRange,
  formatWeekdays,
  isOpenNow,
  isSessionOpenAt,
  isSessionValidOn,
  isTypeOnlySession,
  normalizeTime,
  operatesOnWeekday,
  openWeekdays,
  operatingDaysPerMonth,
  publicSessions,
  sessionOpenStatus,
  sharedSessionNote,
  sharedSessionNoteText,
  toTaipeiClock,
  venueOpenStatus,
  weekdaysOf,
} from '@/lib/schedule';
import type { IsoWeekday, VenueSession } from '@/types/domain';

/** 以台灣當地時間建立 Date */
const tw = (iso: string) => new Date(`${iso}+08:00`);

function session(p: Partial<VenueSession>): VenueSession {
  return {
    id: 's',
    sessionType: 'night_market',
    recurrence: { kind: 'daily' },
    opensAt: '17:00',
    closesAt: '23:00',
    closesNextDay: false,
    validFrom: null,
    validUntil: null,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: null,
    version: 1,
    ...p,
  };
}

describe('時間格式', () => {
  it('營業時間與跨午夜', () => {
    expect(formatTimeRange('06:00:00', '12:00:00')).toBe('06:00–12:00');
    expect(formatTimeRange('17:00', '01:00', true)).toBe('17:00–翌日01:00');
    expect(formatTimeRange('17:00', null)).toBe('17:00 起');
    expect(formatTimeRange(null, null)).toBe('時間未提供');
    expect(normalizeTime('7:05')).toBe('07:05');
    expect(normalizeTime('bad')).toBeNull();
  });

  it('星期清單', () => {
    expect(formatWeekdays([1, 2, 3, 4, 5])).toBe('週一至週五');
    expect(formatWeekdays([6, 7])).toBe('每週六、日');
    expect(formatWeekdays([7, 6, 6])).toBe('每週六、日');
    expect(formatWeekdays([1, 3, 5])).toBe('每週一、三、五');
    expect(formatWeekdays([1, 2, 3, 5, 6, 7])).toBe('週一至週三、週五至週日');
    expect(formatWeekdays([1, 2, 3, 4, 5, 6, 7])).toBe('每天');
  });

  it('週期', () => {
    expect(formatRecurrence({ kind: 'weekly', byday: [3, 6] })).toBe('每週三、六');
    expect(formatRecurrence({ kind: 'daily' })).toBe('每天');
    expect(formatRecurrence({ kind: 'daily', exceptByday: [1] })).toBe('每天（週一公休）');
    expect(formatRecurrence({ kind: 'lunar_monthly', days: [15, 1] })).toBe('農曆每月初一、十五');
    expect(formatRecurrence({ kind: 'irregular', note: '依公告' })).toBe('不定期（依公告）');
    expect(formatRecurrence({ kind: 'irregular' })).toBe('不定期');
    expect(formatRecurrence({ kind: 'unknown' })).toBe('營業日未提供');
  });
});

describe('只知道是哪一種市場（營業日未提供；ADR-0017 補充三十八）', () => {
  const typeOnly = session({ recurrence: { kind: 'unknown' }, opensAt: null, closesAt: null });

  it('formatSessionWhen：哪幾天・幾點；兩樣都沒有併成一句，只缺一樣就照實寫缺哪一樣', () => {
    expect(formatSessionWhen(session({ recurrence: { kind: 'weekly', byday: [6, 7] } }))).toBe('每週六、日・17:00–23:00');
    expect(formatSessionWhen(session({ closesAt: '01:00', closesNextDay: true }), '\u3000')).toBe('每天\u300017:00–翌日01:00');
    expect(formatSessionWhen(typeOnly)).toBe('營業日、營業時間還沒有資料');
    expect(formatSessionWhen(typeOnly, ' ')).toBe('營業日、營業時間還沒有資料');
    expect(formatSessionWhen(session({ recurrence: { kind: 'unknown' } }))).toBe('營業日未提供・17:00–23:00');
    expect(formatSessionWhen(session({ opensAt: null, closesAt: null }))).toBe('每天・時間未提供');
  });

  it('isTypeOnlySession：營業日未提供，開始、收攤也都沒有才算（寫了任何一個就不是）', () => {
    expect(isTypeOnlySession(typeOnly)).toBe(true);
    expect(isTypeOnlySession({ ...typeOnly, opensAt: '06:00' })).toBe(false);
    expect(isTypeOnlySession({ ...typeOnly, closesAt: '12:00' })).toBe(false);
    for (const recurrence of [{ kind: 'daily' }, { kind: 'irregular' }] as const) {
      expect(isTypeOnlySession({ ...typeOnly, recurrence })).toBe(false);
    }
  });

  it('星期判斷不出來（不是「沒有營業」）：不列入星期、不算每月營業日、不標營業中', () => {
    expect(operatesOnWeekday({ kind: 'unknown' }, 6)).toBeNull();
    expect(weekdaysOf({ kind: 'unknown' })).toBeNull();
    expect(operatingDaysPerMonth([{ kind: 'unknown' }])).toBeNull();
    expect(operatingDaysPerMonth([{ kind: 'unknown' }, { kind: 'weekly', byday: [3] }])).toBeCloseTo(4.3482, 4);
    // 有寫時間、不知道哪幾天：今天開不開也判斷不出來
    expect(isSessionOpenAt(session({ recurrence: { kind: 'unknown' } }), tw('2026-12-01T18:00:00'))).toBeNull();
    const morning = session({ opensAt: '06:00', closesAt: '12:00' });
    expect(isOpenNow([morning, typeOnly], tw('2026-12-01T13:00:00'))).toBeNull();
    expect(isOpenNow([morning, typeOnly], tw('2026-12-01T07:00:00'))).toBe(true);
  });
});

describe('台灣時區', () => {
  it('UTC 轉 UTC+8 會跨日', () => {
    // 2026-11-29 (日) 18:30 UTC = 2026-11-30 (一) 02:30 台灣
    const c = toTaipeiClock(new Date('2026-11-29T18:30:00Z'));
    expect(c).toEqual({ weekday: 1, minutes: 150, date: '2026-11-30' });
  });
});

describe('isSessionOpenAt / isOpenNow', () => {
  it('一般時段', () => {
    const s = session({ recurrence: { kind: 'daily', exceptByday: [1] }, opensAt: '06:00', closesAt: '12:00' });
    expect(isSessionOpenAt(s, tw('2026-12-01T07:00:00'))).toBe(true); // 週二
    expect(isSessionOpenAt(s, tw('2026-12-01T12:00:00'))).toBe(false); // 收攤時間不含
    expect(isSessionOpenAt(s, tw('2026-11-30T07:00:00'))).toBe(false); // 週一公休
  });

  it('跨午夜：17:00–翌日01:00', () => {
    const s = session({ recurrence: { kind: 'weekly', byday: [6] }, opensAt: '17:00', closesAt: '01:00', closesNextDay: true });
    expect(isSessionOpenAt(s, tw('2026-12-05T18:00:00'))).toBe(true); // 週六晚上
    expect(isSessionOpenAt(s, tw('2026-12-06T00:30:00'))).toBe(true); // 週日凌晨（週六場次）
    expect(isSessionOpenAt(s, tw('2026-12-06T01:00:00'))).toBe(false);
    expect(isSessionOpenAt(s, tw('2026-12-06T18:00:00'))).toBe(false); // 週日晚上不營業
    expect(isSessionOpenAt(s, tw('2026-12-05T00:30:00'))).toBe(false); // 週六凌晨（週五無場次）
  });

  it('有效期間', () => {
    const s = session({ validFrom: '2026-12-01', validUntil: '2026-12-31' });
    expect(isSessionOpenAt(s, tw('2026-11-30T18:00:00'))).toBe(false);
    expect(isSessionOpenAt(s, tw('2026-12-01T18:00:00'))).toBe(true);
    expect(isSessionOpenAt(s, tw('2026-12-31T18:00:00'))).toBe(false);
  });

  it('農曆/不定期/缺時間 → null', () => {
    expect(isSessionOpenAt(session({ recurrence: { kind: 'lunar_monthly', days: [1] } }), tw('2026-12-01T18:00:00'))).toBeNull();
    expect(isSessionOpenAt(session({ recurrence: { kind: 'irregular' } }), tw('2026-12-01T18:00:00'))).toBeNull();
    expect(isSessionOpenAt(session({ opensAt: null }), tw('2026-12-01T18:00:00'))).toBeNull();
  });

  it('多時段：任一營業即營業；全部可判斷且皆未營業才是 false', () => {
    const morning = session({ opensAt: '06:00', closesAt: '12:00' });
    const evening = session({ opensAt: '15:30', closesAt: '19:00' });
    expect(isOpenNow([morning, evening], tw('2026-12-01T16:00:00'))).toBe(true);
    expect(isOpenNow([morning, evening], tw('2026-12-01T13:00:00'))).toBe(false);
    expect(isOpenNow([], tw('2026-12-01T13:00:00'))).toBeNull();
  });

  it('沒有時段正在營業、但任一時段無法判斷（農曆）→ null，不說「今天休息」（N1 註解所述）', () => {
    const closedNow = session({ recurrence: { kind: 'daily', exceptByday: [] }, opensAt: '06:00', closesAt: '12:00' });
    const lunar = session({ recurrence: { kind: 'lunar_monthly', days: [1, 15] }, opensAt: '06:00', closesAt: '12:00' });
    expect(isOpenNow([closedNow], tw('2026-12-01T13:00:00'))).toBe(false);
    expect(isOpenNow([closedNow, lunar], tw('2026-12-01T13:00:00'))).toBeNull();
    // 有任一時段正在營業時，無法判斷的時段不影響
    expect(isOpenNow([closedNow, lunar], tw('2026-12-01T07:00:00'))).toBe(true);
  });
});

describe('例外休市（venue_closures）', () => {
  /** 春節休市：2027/2/5（五）到 2/9（二），2/10 起照常（結束日不含） */
  const lunarNewYear = [{ from: '2027-02-05', until: '2027-02-10' }];

  it('休市期間的那幾天不營業；結束日（不含）當天照常', () => {
    const s = session({ opensAt: '06:00', closesAt: '12:00' });
    expect(isSessionOpenAt(s, tw('2027-02-04T07:00:00'), lunarNewYear)).toBe(true);
    expect(isSessionOpenAt(s, tw('2027-02-05T07:00:00'), lunarNewYear)).toBe(false);
    expect(isSessionOpenAt(s, tw('2027-02-09T07:00:00'), lunarNewYear)).toBe(false);
    expect(isSessionOpenAt(s, tw('2027-02-10T07:00:00'), lunarNewYear)).toBe(true);
    // 沒給休市（舊呼叫端）照舊
    expect(isSessionOpenAt(s, tw('2027-02-05T07:00:00'))).toBe(true);
  });

  it('跨午夜看「那一場開市的日子」：休市前一晚那一場開到休市第一天凌晨照常；休市最後一晚不開，隔天凌晨也不算營業', () => {
    const s = session({ opensAt: '17:00', closesAt: '01:00', closesNextDay: true });
    expect(isSessionOpenAt(s, tw('2027-02-05T00:30:00'), lunarNewYear)).toBe(true); // 2/4 晚上開的那一場
    expect(isSessionOpenAt(s, tw('2027-02-05T18:00:00'), lunarNewYear)).toBe(false);
    expect(isSessionOpenAt(s, tw('2027-02-10T00:30:00'), lunarNewYear)).toBe(false); // 2/9 晚上沒開
    expect(isSessionOpenAt(s, tw('2027-02-10T18:00:00'), lunarNewYear)).toBe(true);
  });

  it('沒有開始日、沒有結束日的休市一樣算', () => {
    const s = session({ opensAt: '06:00', closesAt: '12:00' });
    expect(isSessionOpenAt(s, tw('2027-02-05T07:00:00'), [{ from: null, until: '2027-02-06' }])).toBe(false);
    expect(isSessionOpenAt(s, tw('2027-02-06T07:00:00'), [{ from: null, until: '2027-02-06' }])).toBe(true);
    expect(isSessionOpenAt(s, tw('2030-01-01T07:00:00'), [{ from: '2027-02-05', until: null }])).toBe(false);
  });

  it('isOpenNow：所有時段都看休市', () => {
    const morning = session({ opensAt: '06:00', closesAt: '12:00' });
    const evening = session({ opensAt: '15:30', closesAt: '19:00' });
    expect(isOpenNow([morning, evening], tw('2027-02-06T16:00:00'), lunarNewYear)).toBe(false);
    expect(isOpenNow([morning, evening], tw('2027-02-10T16:00:00'), lunarNewYear)).toBe(true);
  });

  it('sessionOpenStatus：今天在休市期間標「今天休市」，不標「非營業時間」（會以為晚一點就開）', () => {
    const s = session({ opensAt: '17:00', closesAt: '23:00' });
    expect(sessionOpenStatus(s, tw('2027-02-04T18:00:00'), lunarNewYear, null)).toBe('open');
    expect(sessionOpenStatus(s, tw('2027-02-04T10:00:00'), lunarNewYear, null)).toBe('closed');
    expect(sessionOpenStatus(s, tw('2027-02-05T18:00:00'), lunarNewYear, null)).toBe('holiday');
    expect(sessionOpenStatus(s, tw('2027-02-09T23:59:00'), lunarNewYear, null)).toBe('holiday');
    expect(sessionOpenStatus(s, tw('2027-02-10T10:00:00'), lunarNewYear, null)).toBe('closed');
    expect(sessionOpenStatus(s, tw('2027-02-05T18:00:00'), [], null)).toBe('open');
  });

  it('sessionOpenStatus：休市前一晚的跨午夜場次還沒收，照樣標「營業中」；收了才標「今天休市」', () => {
    const s = session({ opensAt: '17:00', closesAt: '01:00', closesNextDay: true });
    expect(sessionOpenStatus(s, tw('2027-02-05T00:30:00'), lunarNewYear, null)).toBe('open');
    expect(sessionOpenStatus(s, tw('2027-02-05T01:00:00'), lunarNewYear, null)).toBe('holiday');
    // 休市結束後第一天凌晨：最後一晚沒開，算「非營業時間」，不是休市
    expect(sessionOpenStatus(s, tw('2027-02-10T00:30:00'), lunarNewYear, null)).toBe('closed');
  });

  it('sessionOpenStatus：農曆、不定期、沒有時間的時段平常不標；今天休市一樣標', () => {
    const lunar = session({ recurrence: { kind: 'lunar_monthly', days: [1, 15] } });
    const irregular = session({ recurrence: { kind: 'irregular' } });
    expect(sessionOpenStatus(lunar, tw('2027-02-04T18:00:00'), lunarNewYear, null)).toBeNull();
    expect(sessionOpenStatus(lunar, tw('2027-02-06T18:00:00'), lunarNewYear, null)).toBe('holiday');
    expect(sessionOpenStatus(irregular, tw('2027-02-06T18:00:00'), lunarNewYear, null)).toBe('holiday');
    expect(sessionOpenStatus(session({ opensAt: null }), tw('2027-02-06T18:00:00'), lunarNewYear, null)).toBe('holiday');
  });

  it('venueOpenStatus（標題列）：營業中 → open；今天休市 → holiday；其他不標（標題列不寫「非營業時間」）', () => {
    const evening = session({ opensAt: '17:00', closesAt: '23:00' });
    const night = session({ opensAt: '17:00', closesAt: '01:00', closesNextDay: true });
    expect(venueOpenStatus([evening], tw('2027-02-04T18:00:00'), lunarNewYear, null)).toBe('open');
    expect(venueOpenStatus([evening], tw('2027-02-04T10:00:00'), lunarNewYear, null)).toBeNull();
    expect(venueOpenStatus([evening], tw('2027-02-06T18:00:00'), lunarNewYear, null)).toBe('holiday');
    // 前一晚的場次還沒收：營業中優先
    expect(venueOpenStatus([night], tw('2027-02-05T00:30:00'), lunarNewYear, null)).toBe('open');
    // 沒有時段也一樣說今天休市（場地今天不開，與時段的寫法無關）
    expect(venueOpenStatus([], tw('2027-02-06T18:00:00'), lunarNewYear, null)).toBe('holiday');
    expect(venueOpenStatus([], tw('2027-02-10T18:00:00'), lunarNewYear, null)).toBeNull();
  });

  it('台灣日期：UTC 還是 2/4 晚上、台灣已經是 2/5 早上，算休市', () => {
    const s = session({ opensAt: '06:00', closesAt: '12:00' });
    const at = new Date('2027-02-04T23:30:00Z'); // 台灣 2/5 07:30
    expect(isSessionOpenAt(s, at, lunarNewYear)).toBe(false);
    expect(sessionOpenStatus(s, at, lunarNewYear, null)).toBe('holiday');
  });
});

describe('春節請先確認（沒有登錄這次春節公告的場地）', () => {
  /** 2027 年除夕 2/5（五）到初五 2/10（三），初六 2/11 起照平常（結束日不含） */
  const newYear = { from: '2027-02-05', until: '2027-02-11' };
  const morning = session({ opensAt: '06:00', closesAt: '12:00' });
  const night = session({ opensAt: '17:00', closesAt: '01:00', closesNextDay: true });

  it('除夕到初五：「營業中」「非營業時間」都改標「春節請先確認」；前後的日子照平常', () => {
    expect(sessionOpenStatus(morning, tw('2027-02-04T07:00:00'), [], newYear)).toBe('open');
    expect(sessionOpenStatus(morning, tw('2027-02-04T15:00:00'), [], newYear)).toBe('closed');
    for (const day of ['05', '06', '07', '08', '09', '10']) {
      expect([day, sessionOpenStatus(morning, tw(`2027-02-${day}T07:00:00`), [], newYear)]).toEqual([day, 'newyear']);
      expect([day, sessionOpenStatus(morning, tw(`2027-02-${day}T15:00:00`), [], newYear)]).toEqual([day, 'newyear']);
    }
    expect(sessionOpenStatus(morning, tw('2027-02-11T07:00:00'), [], newYear)).toBe('open');
    expect(sessionOpenStatus(morning, tw('2027-02-11T15:00:00'), [], newYear)).toBe('closed');
    // 不用提醒（有公告、或不在過年期間）時照舊
    expect(sessionOpenStatus(morning, tw('2027-02-06T07:00:00'), [], null)).toBe('open');
  });

  it('跨午夜看開市那天：除夕前一晚開到凌晨照常營業；初五晚上開市、初六凌晨才收的要先確認', () => {
    expect(sessionOpenStatus(night, tw('2027-02-05T00:30:00'), [], newYear)).toBe('open');
    expect(sessionOpenStatus(night, tw('2027-02-05T01:00:00'), [], newYear)).toBe('newyear');
    expect(sessionOpenStatus(night, tw('2027-02-11T00:30:00'), [], newYear)).toBe('newyear');
    expect(sessionOpenStatus(night, tw('2027-02-11T01:00:00'), [], newYear)).toBe('closed');
    expect(sessionOpenStatus(night, tw('2027-02-11T18:00:00'), [], newYear)).toBe('open');
  });

  it('那幾天有別的休市（清潔日）：那天是確定的「今天休市」，其他天還是要先確認', () => {
    const cleaning = [{ from: '2027-02-08', until: '2027-02-09' }];
    expect(sessionOpenStatus(morning, tw('2027-02-08T07:00:00'), cleaning, newYear)).toBe('holiday');
    expect(sessionOpenStatus(morning, tw('2027-02-07T07:00:00'), cleaning, newYear)).toBe('newyear');
    expect(venueOpenStatus([morning], tw('2027-02-08T07:00:00'), cleaning, newYear)).toBe('holiday');
    expect(venueOpenStatus([morning], tw('2027-02-07T07:00:00'), cleaning, newYear)).toBe('newyear');
  });

  it('本來就不判斷的（農曆、不定期、沒有時間）一樣不標；已經結束的時段不標春節', () => {
    const at = tw('2027-02-06T18:00:00');
    expect(sessionOpenStatus(session({ recurrence: { kind: 'lunar_monthly', days: [1, 15] } }), at, [], newYear)).toBeNull();
    expect(sessionOpenStatus(session({ recurrence: { kind: 'irregular' } }), at, [], newYear)).toBeNull();
    expect(sessionOpenStatus(session({ opensAt: null }), at, [], newYear)).toBeNull();
    expect(sessionOpenStatus(session({ validUntil: '2027-01-01' }), at, [], newYear)).toBe('closed');
  });

  it('venueOpenStatus（標題列）：有一個時段要先確認就標，不看現在幾點；沒有時段、只有不判斷的時段不標', () => {
    expect(venueOpenStatus([morning, night], tw('2027-02-06T07:00:00'), [], newYear)).toBe('newyear');
    expect(venueOpenStatus([morning], tw('2027-02-06T20:00:00'), [], newYear)).toBe('newyear');
    // 除夕前一晚的夜市還沒收：營業中優先
    expect(venueOpenStatus([morning, night], tw('2027-02-05T00:30:00'), [], newYear)).toBe('open');
    expect(venueOpenStatus([], tw('2027-02-06T07:00:00'), [], newYear)).toBeNull();
    expect(venueOpenStatus([session({ recurrence: { kind: 'irregular' } })], tw('2027-02-06T07:00:00'), [], newYear)).toBeNull();
    expect(venueOpenStatus([session({ validUntil: '2027-01-01' })], tw('2027-02-06T18:00:00'), [], newYear)).toBeNull();
    // 提醒期間（除夕前 30 天）照平常標
    expect(venueOpenStatus([morning], tw('2027-01-20T07:00:00'), [], newYear)).toBe('open');
    expect(venueOpenStatus([morning], tw('2027-01-20T20:00:00'), [], newYear)).toBeNull();
  });
});

describe('openWeekdays（與 v_venue_cards、find_venues 的 weekdays 相同）', () => {
  const TODAY = '2026-12-27';

  it('好幾個時段合起來，由小到大、不重複；還沒開始的也算', () => {
    const sessions = [
      session({ recurrence: { kind: 'weekly', byday: [7, 6] } }),
      session({ recurrence: { kind: 'weekly', byday: [6, 2] }, validFrom: '2027-03-01' }),
    ];
    expect(openWeekdays(sessions, TODAY)).toEqual([2, 6, 7]);
    expect(openWeekdays([session({ recurrence: { kind: 'daily', exceptByday: [1] } })], TODAY)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it('今天就結束的不算、明天才結束的算（上界不含）', () => {
    const weekly = (validUntil: string) => session({ recurrence: { kind: 'weekly', byday: [3] }, validUntil });
    expect(openWeekdays([weekly('2026-12-27')], TODAY)).toEqual([]);
    expect(openWeekdays([weekly('2026-12-28')], TODAY)).toEqual([3]);
  });

  it('農曆、不定期、還沒有資料的不算；一個都沒有就是空的', () => {
    const sessions = [
      session({ recurrence: { kind: 'lunar_monthly', days: [1, 15] } }),
      session({ recurrence: { kind: 'irregular', note: '依公告' } }),
      session({ recurrence: { kind: 'unknown' } }),
    ];
    expect(openWeekdays(sessions, TODAY)).toEqual([]);
    expect(openWeekdays([], TODAY)).toEqual([]);
    expect(openWeekdays([...sessions, session({ recurrence: { kind: 'weekly', byday: [5] } })], TODAY)).toEqual([5]);
  });
});

describe('operatingDaysPerMonth（與 DB venue_operating_days_per_month 相同）', () => {
  it('依週期推算，同一天多時段只算一次', () => {
    expect(operatingDaysPerMonth([{ kind: 'daily' }])).toBeCloseTo(30.4375, 4);
    expect(operatingDaysPerMonth([{ kind: 'weekly', byday: [6, 7] }])).toBeCloseTo(8.6964, 4);
    expect(
      operatingDaysPerMonth([
        { kind: 'daily', exceptByday: [1] },
        { kind: 'daily', exceptByday: [1] },
      ]),
    ).toBeCloseTo(26.0893, 4);
    expect(operatingDaysPerMonth([{ kind: 'lunar_monthly', days: [1, 15] }])).toBe(2);
    // 農曆日直接加總
    expect(
      operatingDaysPerMonth([
        { kind: 'weekly', byday: [6] },
        { kind: 'lunar_monthly', days: [1, 15] },
      ]),
    ).toBeCloseTo(6.3482, 4);
  });
  it('不定期略過；完全無法推算 → null', () => {
    expect(operatingDaysPerMonth([{ kind: 'irregular' }])).toBeNull();
    expect(operatingDaysPerMonth([])).toBeNull();
    expect(operatingDaysPerMonth([{ kind: 'irregular' }, { kind: 'weekly', byday: [3] }])).toBeCloseTo(4.3482, 4);
  });
  it('isSessionValidOn', () => {
    expect(isSessionValidOn({ validFrom: '2026-01-01', validUntil: '2026-12-01' }, '2026-11-30')).toBe(true);
    expect(isSessionValidOn({ validFrom: '2026-01-01', validUntil: '2026-12-01' }, '2026-12-01')).toBe(false);
    expect(isSessionValidOn({ validFrom: null, validUntil: null }, '2030-01-01')).toBe(true);
  });
});

describe('publicSessions（公開頁面只列目前有效與未來才開始的時段）', () => {
  const TODAY = '2026-12-03';

  it('已結束的不列（結束日不含：今天結束＝昨天是最後一天）', () => {
    const list = publicSessions(
      [
        session({ id: 'ended', validUntil: '2026-12-03' }),
        session({ id: 'long-ago', validFrom: '2025-01-01', validUntil: '2025-06-01' }),
        session({ id: 'open' }),
      ],
      TODAY,
    );
    expect(list.map((x) => x.session.id)).toEqual(['open']);
  });

  it('目前有效：有結束日寫「到…為止」（寫最後一天），沒有結束日不寫', () => {
    const list = publicSessions(
      [
        session({ id: 'ending', validFrom: '2026-06-01', validUntil: '2027-01-01' }),
        session({ id: 'started', validFrom: '2026-12-03' }),
        session({ id: 'last-day-today', validUntil: '2026-12-04' }),
      ],
      TODAY,
    );
    expect(list.map((x) => [x.session.id, x.upcoming, x.periodText])).toEqual([
      ['ending', false, '到 2026/12/31 為止'],
      ['started', false, null],
      ['last-day-today', false, '到 2026/12/03 為止'],
    ]);
  });

  it('未來才開始：排在目前有效的後面、依開始日由近到遠，寫「自…起」', () => {
    const list = publicSessions(
      [
        session({ id: 'later', validFrom: '2027-03-01' }),
        session({ id: 'now-a' }),
        session({ id: 'sooner', validFrom: '2027-01-01', validUntil: '2027-03-01' }),
        session({ id: 'now-b', validUntil: '2027-01-01' }),
      ],
      TODAY,
    );
    expect(list.map((x) => [x.session.id, x.upcoming, x.periodText])).toEqual([
      ['now-a', false, null],
      ['now-b', false, '到 2026/12/31 為止'],
      ['sooner', true, '自 2027/01/01 起'],
      ['later', true, '自 2027/03/01 起'],
    ]);
  });

  it('明天才開始也算未來', () => {
    expect(publicSessions([session({ validFrom: '2026-12-04' })], TODAY)[0]?.upcoming).toBe(true);
  });

  it('只知道類型的時段：同一種市場已經有寫了哪幾天或幾點的現行時段就不列；沒有、或那一筆還沒開始就照列', () => {
    const typeOnly = session({ id: 'type-only', recurrence: { kind: 'unknown' }, opensAt: null, closesAt: null });
    const shown = (...list: VenueSession[]) => publicSessions([typeOnly, ...list], TODAY).map((x) => x.session.id);
    expect(shown()).toEqual(['type-only']);
    expect(shown(session({ id: 'full' }))).toEqual(['full']);
    expect(shown(session({ id: 'days-only', opensAt: null, closesAt: null }))).toEqual(['days-only']);
    expect(shown(session({ id: 'time-only', recurrence: { kind: 'unknown' } }))).toEqual(['time-only']);
    // 別種市場不能代替：知道有早市時段，不代表夜市那一筆可以不寫
    expect(shown(session({ id: 'morning', sessionType: 'morning_market' }))).toEqual(['type-only', 'morning']);
    // 還沒開始的、已經結束的都不能代替現在這一筆
    expect(shown(session({ id: 'next-year', validFrom: '2027-01-01' }))).toEqual(['type-only', 'next-year']);
    expect(shown(session({ id: 'ended', validUntil: '2026-12-01' }))).toEqual(['type-only']);
  });

  describe('同一種市場照星期分成好幾個時段：照星期排、平日在前', () => {
    const weekly = (id: string, byday: IsoWeekday[], opensAt: string, p: Partial<VenueSession> = {}) =>
      session({ id, sessionType: 'daytime_market', recurrence: { kind: 'weekly', byday }, opensAt, closesAt: '19:00', ...p });
    // 傳進來的順序＝repository 的順序（依開始時間）
    const order = (...list: VenueSession[]) => publicSessions(list, TODAY).map((x) => x.session.id);

    it('假日比平日早開：平日仍在前（梧棲漁港、北辰市場）；三段的照第一天排（中興新村第三市場）', () => {
      expect(order(weekly('假日', [6, 7], '09:00'), weekly('平日', [1, 2, 3, 4, 5], '10:00'))).toEqual(['平日', '假日']);
      expect(order(weekly('六', [6], '07:00'), weekly('日', [7], '09:00'), weekly('平日', [5, 1, 3, 4], '11:00'))).toEqual([
        '平日',
        '六',
        '日',
      ]);
      // 本來就是這個順序的不變；同一個開始時間的（花市）也照星期
      expect(order(weekly('平日', [1, 2], '09:00'), weekly('假日', [6], '11:00'))).toEqual(['平日', '假日']);
      expect(order(weekly('日', [7], '09:00'), weekly('六', [6], '09:00'))).toEqual(['六', '日']);
    });

    it('同一天有好幾個時段（一樓與二樓、批發與零售）、有一個不是每週固定幾天：照開始時間，不重排', () => {
      expect(order(weekly('一樓', [2, 3, 4], '07:00'), weekly('二樓', [1, 2], '09:00'))).toEqual(['一樓', '二樓']);
      const daily = session({ id: '每天', sessionType: 'daytime_market', opensAt: '07:00' });
      expect(order(daily, weekly('週一', [1], '09:00'))).toEqual(['每天', '週一']);
      const irregular = session({ id: '不定期', sessionType: 'daytime_market', recurrence: { kind: 'irregular' } });
      expect(order(weekly('假日', [6, 7], '09:00'), weekly('平日', [1], '10:00'), irregular)).toEqual(['假日', '平日', '不定期']);
      // 哪幾天是空的（讀不懂的舊資料）：不知道排哪裡，不動
      expect(order(weekly('假日', [6], '09:00'), weekly('空的', [], '10:00'))).toEqual(['假日', '空的']);
    });

    it('別種市場的位置不動；還沒開始的照開始日排在最後，不跟現在的一起照星期排', () => {
      const night = session({ id: '夜市', opensAt: '09:30' });
      expect(order(weekly('假日', [6, 7], '09:00'), night, weekly('平日', [1], '10:00'))).toEqual(['平日', '夜市', '假日']);
      expect(
        order(weekly('新的平日', [1], '08:00', { validFrom: '2027-01-01' }), weekly('假日', [6], '09:00'), weekly('平日', [2], '10:00')),
      ).toEqual(['平日', '假日', '新的平日']);
    });
  });
});

describe('sharedSessionNote：每個時段的備註都一樣時，畫面只在最後寫一次', () => {
  const noted = (note: string | null) => session({ note });

  it('兩個時段同一句（前後空白不算不同）：回傳那句，寫明幾個時段都適用', () => {
    expect(sharedSessionNote([noted('去之前先問'), noted(' 去之前先問 ')])).toBe('去之前先問');
    expect(sharedSessionNoteText('去之前先問', 2)).toBe('說明（以上 2 個時段都適用）：去之前先問');
  });

  it('有一個不同或沒寫、只有一個時段、都沒寫：各寫各的', () => {
    expect(sharedSessionNote([noted('一樓'), noted('二樓')])).toBeNull();
    expect(sharedSessionNote([noted('一樓'), noted(null)])).toBeNull();
    expect(sharedSessionNote([noted('只有一個')])).toBeNull();
    expect(sharedSessionNote([noted(null), noted('  ')])).toBeNull();
    expect(sharedSessionNote([])).toBeNull();
  });
});
