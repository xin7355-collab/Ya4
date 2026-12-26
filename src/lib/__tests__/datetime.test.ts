import { describe, expect, it } from '@jest/globals';

import {
  addDays,
  diffDays,
  firstOfNextMonth,
  formatDate,
  formatDateRange,
  formatDeadline,
  formatNearDate,
  formatNearRange,
  formatShortDate,
  formatSpokenDate,
  formatTaipeiDate,
  formatTaipeiDateTime,
  isDateInPeriods,
  isDateOnly,
  lastOfMonth,
  taipeiDaysUntil,
  taipeiToday,
  toTaipei,
  weekdayOfDate,
} from '@/lib/datetime';

describe('全天性日期（字串運算，不經 new Date("YYYY-MM-DD")）', () => {
  it('isDateOnly', () => {
    expect(isDateOnly('2026-12-10')).toBe(true);
    expect(isDateOnly('2026-12-10T17:00:00+08:00')).toBe(false);
    expect(isDateOnly(null)).toBe(false);
  });

  it('addDays 跨月、跨年、閏年', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-11-30', 0)).toBe('2026-11-30');
  });

  it('weekdayOfDate（ISO：週一 1 … 週日 7）', () => {
    expect(weekdayOfDate('2026-11-30')).toBe(1);
    expect(weekdayOfDate('2026-12-06')).toBe(7);
  });

  it('diffDays', () => {
    expect(diffDays('2026-11-30', '2026-12-10')).toBe(10);
    expect(diffDays('2026-12-10', '2026-11-30')).toBe(-10);
  });

  it('formatDate／formatShortDate', () => {
    expect(formatDate('2026-12-10')).toBe('2026/12/10');
    expect(formatDate(null)).toBe('—');
    expect(formatShortDate('2026-12-15')).toBe('12/15（二）');
  });

  it('formatSpokenDate：VoiceOver 念的日期「2026 年 11 月 2 日」（月、日不補零）', () => {
    expect(formatSpokenDate('2026-11-02')).toBe('2026 年 11 月 2 日');
    expect(formatSpokenDate('2027-01-01')).toBe('2027 年 1 月 1 日');
    expect(formatSpokenDate('2026-12-31')).toBe('2026 年 12 月 31 日');
    expect(() => formatSpokenDate('2026/11/02')).toThrow('不是 YYYY-MM-DD');
  });

  it('formatDateRange：上界不含，顯示最後一天', () => {
    expect(formatDateRange('2026-11-15', '2027-01-01')).toBe('2026/11/15 至 2026/12/31');
    expect(formatDateRange('2026-11-15', null)).toBe('2026/11/15 起');
    expect(formatDateRange(null, '2026-12-11')).toBe('至 2026/12/10');
    expect(formatDateRange(null, null)).toBeNull();
  });
});

describe('時刻（timestamptz）以台灣時間顯示', () => {
  it('UTC 09:00 = 台灣 17:00；跨日', () => {
    expect(toTaipei('2026-12-10T09:00:00Z')).toEqual({ date: '2026-12-10', time: '17:00', weekday: 4 });
    expect(toTaipei('2026-12-10T16:30:00Z')).toEqual({ date: '2026-12-11', time: '00:30', weekday: 5 });
  });

  it('帶 +08:00 位移的字串', () => {
    expect(formatTaipeiDateTime('2026-12-10T17:00:00+08:00')).toBe('2026/12/10（四）17:00');
    expect(formatTaipeiDateTime('2026-12-10T17:00:00+08:00', { short: true })).toBe('12/10（四）17:00');
  });

  it('全天性日期字串不當時刻解析', () => {
    expect(toTaipei('2026-12-10')).toBeNull();
    expect(formatTaipeiDateTime('2026-12-10')).toBe('2026-12-10');
  });

  it('formatTaipeiDate：timestamptz → 台灣日期「2026/11/18」（DESIGN.md 日期格式）', () => {
    expect(formatTaipeiDate('2026-11-18T10:00:00+08:00')).toBe('2026/11/18');
    // 台灣 11/18 00:30（UTC 還是 11/17）算 11/18；台灣 11/17 23:59:59 還是 11/17
    expect(formatTaipeiDate('2026-11-17T16:30:00Z')).toBe('2026/11/18');
    expect(formatTaipeiDate('2026-11-17T15:59:59Z')).toBe('2026/11/17');
    // 全天性日期只換格式，不當 UTC 午夜解析（海外時區也不會差一天）
    expect(formatTaipeiDate('2026-11-18')).toBe('2026/11/18');
  });

  it('formatTaipeiDate：沒有是「—」；看不懂原樣回傳（不顯示 NaN/NaN/NaN）', () => {
    expect(formatTaipeiDate(null)).toBe('—');
    expect(formatTaipeiDate(undefined)).toBe('—');
    expect(formatTaipeiDate('')).toBe('—');
    expect(formatTaipeiDate('上個月')).toBe('上個月');
  });

  it('taipeiToday 在台灣 00:00 換日', () => {
    expect(taipeiToday(new Date('2026-11-30T15:59:59Z'))).toBe('2026-11-30');
    expect(taipeiToday(new Date('2026-11-30T16:00:00Z'))).toBe('2026-12-01');
  });
});

describe('報名截止文字', () => {
  const deadline = '2026-12-10T17:00:00+08:00';

  it('還剩 N 天（以台灣日曆天計）', () => {
    expect(formatDeadline(deadline, new Date('2026-11-30T04:00:00Z'))).toBe('12/10（四）17:00 截止，還剩 10 天');
    expect(taipeiDaysUntil(deadline, new Date('2026-12-09T23:00:00Z'))).toBe(0); // 台灣 12/10 07:00
  });

  it('當天尚未過時刻 → 今天截止；過了 → 已截止', () => {
    expect(formatDeadline(deadline, new Date('2026-12-10T01:00:00Z'))).toBe('12/10（四）17:00 截止，今天截止');
    expect(formatDeadline(deadline, new Date('2026-12-10T09:00:01Z'))).toBe('12/10（四）17:00 截止（已截止）');
  });

  it('跨年時顯示年份', () => {
    expect(formatDeadline('2027-01-05T12:00:00+08:00', new Date('2026-12-20T04:00:00Z'))).toBe(
      '2027/01/05（二）12:00 截止，還剩 16 天',
    );
  });
});

// periodsOverlap 的測試在 feeReplace.test.ts（最早為攤位費寫的）

describe('formatNearRange：一段日子（最後一天含）', () => {
  it.each([
    ['今年', '2027-02-05', '2027-02-10', '2027-01-06', '2/5（五）–2/10（三）'],
    ['不是今年：同一年的年份只寫一次', '2028-01-25', '2028-01-30', '2027-12-26', '2028/01/25（二）–01/30（日）'],
    ['從今年跨到明年：各寫各的', '2027-12-31', '2028-01-01', '2027-12-26', '12/31（五）–2028/01/01（六）'],
    ['只有一天', '2027-01-20', '2027-01-20', '2027-01-06', '1/20（三）'],
  ])('%s', (_name, from, last, today, expected) => {
    expect(formatNearRange(from, last, today)).toBe(expected);
  });
});

describe('formatNearDate：今年寫月日、不是今年寫年份（與報名截止同一種寫法）', () => {
  it.each([
    ['2027-02-05', '2027-01-10', '2/5（五）'],
    ['2026-12-31', '2026-12-04', '12/31（四）'],
    ['2027-01-20', '2026-12-04', '2027/01/20（三）'],
    // 去年的日期也寫年份（正在休市、從去年開始的）
    ['2026-12-28', '2027-01-03', '2026/12/28（一）'],
  ])('%s（今天 %s）→ %s', (date, today, expected) => {
    expect(formatNearDate(date, today)).toBe(expected);
  });
});

describe('isDateInPeriods（開始日含、結束日不含，與 SQL daterange @> date 相同）', () => {
  const periods = [
    { from: '2027-02-05', until: '2027-02-10' },
    { from: '2027-03-01', until: '2027-03-02' },
  ];
  it.each([
    ['2027-02-04', false],
    ['2027-02-05', true],
    ['2027-02-09', true],
    ['2027-02-10', false],
    ['2027-03-01', true],
    ['2027-03-02', false],
  ])('%s → %s', (date, expected) => {
    expect(isDateInPeriods(periods, date)).toBe(expected);
  });

  it('沒有開始日／沒有結束日／兩個都沒有；沒有期間就不在任何期間裡', () => {
    expect(isDateInPeriods([{ from: null, until: '2027-02-10' }], '1999-01-01')).toBe(true);
    expect(isDateInPeriods([{ from: null, until: '2027-02-10' }], '2027-02-10')).toBe(false);
    expect(isDateInPeriods([{ from: '2027-02-05', until: null }], '2099-12-31')).toBe(true);
    expect(isDateInPeriods([{ from: '2027-02-05', until: null }], '2027-02-04')).toBe(false);
    expect(isDateInPeriods([{ from: null, until: null }], '2027-02-04')).toBe(true);
    expect(isDateInPeriods([], '2027-02-05')).toBe(false);
  });
});

describe('firstOfNextMonth／lastOfMonth（字串運算）', () => {
  it.each([
    ['2026-12-03', '2027-01-01', '2026-12-31'],
    ['2026-01-31', '2026-02-01', '2026-01-31'],
    ['2026-02-10', '2026-03-01', '2026-02-28'],
    ['2028-02-10', '2028-03-01', '2028-02-29'],
    ['2026-04-30', '2026-05-01', '2026-04-30'],
  ])('%s → 下個月 1 日 %s、月底 %s', (date, next, last) => {
    expect(firstOfNextMonth(date)).toBe(next);
    expect(lastOfMonth(date)).toBe(last);
  });
});
