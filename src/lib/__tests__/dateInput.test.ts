/**
 * 日期、時刻的寬鬆輸入：民國年、沒寫年份、全形、公告常見寫法（「12月30日（三）止」「下午5時」），
 * 以及不能猜的寫法（24:00、上午12時、2/30）一定擋下。
 */
import { describe, expect, it } from '@jest/globals';

import {
  CLOCK_FORMAT_ERROR,
  DATE_FORMAT_ERROR,
  dateParseHint,
  parseClockInput,
  parseDateInput,
  taipeiDateTimeIso,
} from '@/lib/dateInput';

const TODAY = '2026-12-03';
const okDate = (value: string, yearInferred = false) => ({ ok: true, value, yearInferred });

describe('parseDateInput', () => {
  it('空白＝沒有填', () => {
    expect(parseDateInput('', TODAY)).toEqual({ ok: true, value: null, yearInferred: false });
    expect(parseDateInput('   ', TODAY)).toEqual({ ok: true, value: null, yearInferred: false });
  });

  it('西元年的各種寫法（含全形、公告的星期與「止」「起」）', () => {
    for (const s of [
      '2026/12/30',
      '2026-12-30',
      '2026.12.30',
      '2026年12月30日',
      '2026 年 12 月 30 日',
      '２０２６／１２／３０',
      '2026/12/30（三）',
      '2026/12/30(星期三)',
      '2026/12/30 週三',
      '2026年12月30日止',
      '2026/12/30前',
    ]) {
      expect(parseDateInput(s, TODAY)).toEqual(okDate('2026-12-30'));
    }
    expect(parseDateInput('2027/1/5起', TODAY)).toEqual(okDate('2027-01-05'));
  });

  it('民國年（2～3 位數年份）換成西元', () => {
    expect(parseDateInput('115/12/30', TODAY)).toEqual(okDate('2026-12-30'));
    expect(parseDateInput('民國115年12月30日', TODAY)).toEqual(okDate('2026-12-30'));
    expect(parseDateInput('中華民國116年1月5日（二）', TODAY)).toEqual(okDate('2027-01-05'));
    expect(parseDateInput('115.1.5', TODAY)).toEqual(okDate('2026-01-05'));
    // 2000–2099 的邊界（民國 89–188 年）
    expect(parseDateInput('89/1/1', TODAY)).toEqual(okDate('2000-01-01'));
    expect(parseDateInput('188/12/31', TODAY)).toEqual(okDate('2099-12-31'));
  });

  it('沒寫年份：取離今天最近的那一年，並標示是推算的', () => {
    expect(parseDateInput('1/10', TODAY)).toEqual(okDate('2027-01-10', true));
    expect(parseDateInput('12月30日', TODAY)).toEqual(okDate('2026-12-30', true));
    expect(parseDateInput('11/20', TODAY)).toEqual(okDate('2026-11-20', true));
    // 今年 5/1 已過 216 天、明年 5/1 還有 149 天 → 明年；7/1 反過來 → 今年
    expect(parseDateInput('5/1', TODAY)).toEqual(okDate('2027-05-01', true));
    expect(parseDateInput('7/1', TODAY)).toEqual(okDate('2026-07-01', true));
  });

  it('沒寫年份的 2/29：附近三年都沒有就擋下，有閏年才用閏年', () => {
    expect(parseDateInput('2/29', TODAY)).toEqual({ ok: false, error: '沒有這一天（2 月 29 日）' });
    expect(parseDateInput('2/29', '2027-12-03')).toEqual(okDate('2028-02-29', true));
  });

  it('不存在的日期、月份、年份擋下', () => {
    expect(parseDateInput('2026/2/30', TODAY)).toEqual({ ok: false, error: '沒有這一天（2026 年 2 月 30 日）' });
    expect(parseDateInput('2026/2/29', TODAY).ok).toBe(false);
    expect(parseDateInput('2028/2/29', TODAY)).toEqual(okDate('2028-02-29'));
    expect(parseDateInput('2026/13/1', TODAY)).toEqual({ ok: false, error: '月份要在 1–12 之間' });
    expect(parseDateInput('2026/0/1', TODAY)).toEqual({ ok: false, error: '月份要在 1–12 之間' });
    expect(parseDateInput('2026/1/0', TODAY).ok).toBe(false);
    expect(parseDateInput('2026/1/32', TODAY).ok).toBe(false);
    const yearError = { ok: false, error: '年份不對：請寫西元（2026/12/30）或民國（115/12/30）' };
    expect(parseDateInput('1999/12/30', TODAY)).toEqual(yearError);
    expect(parseDateInput('2100/1/1', TODAY)).toEqual(yearError);
    expect(parseDateInput('189/1/1', TODAY)).toEqual(yearError);
    // 兩位數的西元年會被當成民國年（26 → 1937），擋下請人寫完整
    expect(parseDateInput('26/12/30', TODAY)).toEqual(yearError);
  });

  it('看不懂的寫法不猜', () => {
    for (const s of ['abc', '2026/12', '12/30/2026', '20261230', '即日起', '12/', '/12/30', '止']) {
      expect(parseDateInput(s, TODAY)).toEqual({ ok: false, error: DATE_FORMAT_ERROR });
    }
  });
});

describe('dateParseHint：日期格底下的說明', () => {
  it('寫出整理後的完整日期；沒寫年份時說明當成哪一年（猜錯一年就差一整年）', () => {
    expect(dateParseHint(parseDateInput('115/12/30', TODAY))).toBe('＝ 2026/12/30（三）');
    expect(dateParseHint(parseDateInput('1/10', TODAY))).toBe('＝ 2027/1/10（日）（沒寫年份，當成 2027 年）');
    expect(dateParseHint({ ok: true, value: '2027-02-05', yearInferred: true })).toBe(
      '＝ 2027/2/5（五）（沒寫年份，當成 2027 年）',
    );
  });

  it('空白、看不懂：沒有說明（錯誤另外寫）', () => {
    expect(dateParseHint(parseDateInput('', TODAY))).toBeNull();
    expect(dateParseHint(parseDateInput('下週', TODAY))).toBeNull();
  });
});

describe('parseClockInput', () => {
  const ok = (value: string) => ({ ok: true, value });

  it('空白＝沒有填', () => {
    expect(parseClockInput('')).toEqual({ ok: true, value: null });
    expect(parseClockInput('  ')).toEqual({ ok: true, value: null });
  });

  it('24 小時制的各種寫法', () => {
    expect(parseClockInput('17:00')).toEqual(ok('17:00'));
    expect(parseClockInput('17.00')).toEqual(ok('17:00'));
    expect(parseClockInput('１７：００')).toEqual(ok('17:00'));
    expect(parseClockInput('1700')).toEqual(ok('17:00'));
    expect(parseClockInput('17')).toEqual(ok('17:00'));
    expect(parseClockInput('530')).toEqual(ok('05:30'));
    expect(parseClockInput('5:30')).toEqual(ok('05:30'));
    expect(parseClockInput('0:00')).toEqual(ok('00:00'));
    expect(parseClockInput('23:59')).toEqual(ok('23:59'));
    expect(parseClockInput('17時')).toEqual(ok('17:00'));
    expect(parseClockInput('17點')).toEqual(ok('17:00'));
    expect(parseClockInput('17時30分')).toEqual(ok('17:30'));
    expect(parseClockInput('17時30')).toEqual(ok('17:30'));
    expect(parseClockInput('17點半')).toEqual(ok('17:30'));
    expect(parseClockInput('5時半')).toEqual(ok('05:30'));
  });

  it('公告的中文時段、英文 am／pm、尾巴的「前」「止」', () => {
    expect(parseClockInput('下午5時')).toEqual(ok('17:00'));
    expect(parseClockInput('下午 5 點半')).toEqual(ok('17:30'));
    expect(parseClockInput('下午5:30')).toEqual(ok('17:30'));
    expect(parseClockInput('下午17:00')).toEqual(ok('17:00'));
    expect(parseClockInput('下午12點')).toEqual(ok('12:00'));
    expect(parseClockInput('晚上7點')).toEqual(ok('19:00'));
    expect(parseClockInput('晚上11:59')).toEqual(ok('23:59'));
    expect(parseClockInput('晚間8時')).toEqual(ok('20:00'));
    expect(parseClockInput('中午12點')).toEqual(ok('12:00'));
    expect(parseClockInput('中午1點')).toEqual(ok('13:00'));
    expect(parseClockInput('上午10時')).toEqual(ok('10:00'));
    expect(parseClockInput('早上9點')).toEqual(ok('09:00'));
    expect(parseClockInput('凌晨2點')).toEqual(ok('02:00'));
    expect(parseClockInput('傍晚6點')).toEqual(ok('18:00'));
    expect(parseClockInput('5pm')).toEqual(ok('17:00'));
    expect(parseClockInput('5:30 PM')).toEqual(ok('17:30'));
    expect(parseClockInput('12pm')).toEqual(ok('12:00'));
    expect(parseClockInput('10a.m.')).toEqual(ok('10:00'));
    expect(parseClockInput('17:00前')).toEqual(ok('17:00'));
    expect(parseClockInput('下午5時止')).toEqual(ok('17:00'));
    expect(parseClockInput('17:00 以前')).toEqual(ok('17:00'));
  });

  it('24:00 不收（不能當成 00:00，否則截止會提早一整天）', () => {
    for (const s of ['24:00', '24', '2400', '24時']) {
      expect(parseClockInput(s)).toEqual({ ok: false, error: '沒有 24:00：當天最後一刻請寫 23:59' });
    }
  });

  it('容易誤會的時段寫法請人改寫，不猜', () => {
    const ambiguous = { ok: false, error: '這個時間容易誤會，請寫成 24 小時制（例：中午 12:00、晚上 23:00）' };
    for (const s of ['上午12時', '晚上12點', '晚上3點', '凌晨6點', '中午5點', '12am', '早上13點']) {
      expect(parseClockInput(s)).toEqual(ambiguous);
    }
  });

  it('看不懂或超出範圍', () => {
    for (const s of ['25:00', '17:60', '5:3', 'abc', '17:00:00', '下午', '前', '十七時']) {
      expect(parseClockInput(s)).toEqual({ ok: false, error: CLOCK_FORMAT_ERROR });
    }
  });
});

describe('taipeiDateTimeIso', () => {
  it('台灣時間 → 帶 +08:00 的 ISO（Date.parse 結果與時區無關）', () => {
    const iso = taipeiDateTimeIso('2026-12-30', '17:00');
    expect(iso).toBe('2026-12-30T17:00:00+08:00');
    expect(Date.parse(iso)).toBe(Date.UTC(2026, 11, 30, 9, 0));
  });
});
