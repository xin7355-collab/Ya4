import { describe, expect, it } from '@jest/globals';

import {
  addDays,
  diffDays,
  formatDate,
  formatDateRange,
  formatDeadline,
  formatShortDate,
  formatTaipeiDateTime,
  isDateOnly,
  taipeiDaysUntil,
  taipeiToday,
  toTaipei,
  weekdayOfDate,
} from '@/lib/datetime';
import { effectiveRecruitmentStatus, isRecruiting, venueRecruitmentStatus } from '@/lib/recruitment';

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

describe('招商狀態', () => {
  it('isRecruiting：open／always_open', () => {
    expect(isRecruiting('open')).toBe(true);
    expect(isRecruiting('always_open')).toBe(true);
    expect(isRecruiting('full')).toBe(false);
    expect(isRecruiting(null)).toBe(false);
  });

  it('venueRecruitmentStatus 取優先者', () => {
    expect(venueRecruitmentStatus([{ status: 'closed' }, { status: 'always_open' }])).toBe('always_open');
    expect(venueRecruitmentStatus([])).toBeNull();
  });

  it('招商中但截止時刻已過 → maybe_closed（台灣時間）', () => {
    const r = { status: 'open' as const, deadlineAt: '2026-12-10T17:00:00+08:00', applyUntil: null };
    expect(effectiveRecruitmentStatus(r, new Date('2026-12-10T08:59:00Z'))).toBe('open');
    expect(effectiveRecruitmentStatus(r, new Date('2026-12-10T09:00:00Z'))).toBe('maybe_closed');
  });

  it('沒有截止時刻時以報名期間上界（不含）判斷', () => {
    const r = { status: 'open' as const, deadlineAt: null, applyUntil: '2026-12-11' };
    expect(effectiveRecruitmentStatus(r, new Date('2026-12-10T15:59:00Z'))).toBe('open'); // 台灣 12/10 23:59
    expect(effectiveRecruitmentStatus(r, new Date('2026-12-10T16:00:00Z'))).toBe('maybe_closed'); // 台灣 12/11 00:00
  });

  it('其他狀態原樣回傳', () => {
    expect(effectiveRecruitmentStatus({ status: 'full', deadlineAt: null, applyUntil: null })).toBe('full');
  });
});
