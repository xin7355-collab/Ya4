import { describe, expect, it } from '@jest/globals';

import {
  formatRecurrence,
  formatTimeRange,
  formatWeekdays,
  isOpenNow,
  isSessionOpenAt,
  isSessionValidOn,
  normalizeTime,
  operatingDaysPerMonth,
  publicSessions,
  toTaipeiClock,
} from '@/lib/schedule';
import type { VenueSession } from '@/types/domain';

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
});
