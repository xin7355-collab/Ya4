import { describe, expect, it } from '@jest/globals';

import {
  addDays,
  diffDays,
  firstOfNextMonth,
  formatDate,
  formatDateRange,
  formatDeadline,
  formatShortDate,
  formatSpokenDate,
  formatTaipeiDate,
  formatTaipeiDateTime,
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
