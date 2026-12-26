/**
 * 春節提醒（src/lib/newYear.ts，APP_SPEC §4.4、§4.5）。徽章怎麼判斷在 schedule.test.ts；
 * 畫面真的這樣顯示：e2e `new-year.spec.ts`。
 */
import { describe, expect, it } from '@jest/globals';

import { LUNAR_NEW_YEAR_DAYS } from '@/constants/lunarNewYear';
import { addDays, diffDays, isDateOnly } from '@/lib/datetime';
import {
  NEW_YEAR_FIND_DAYS,
  NEW_YEAR_NOTICE_DAYS,
  nearNewYear,
  newYearFindNote,
  newYearNotice,
  newYearToConfirm,
} from '@/lib/newYear';
import type { ClosureReason } from '@/types/domain';

/** 2027 年：除夕 2/5（五）到初五 2/10（三） */
const NY2027 = { from: '2027-02-05', until: '2027-02-11' };

const closure = (from: string | null, until: string | null, reason: ClosureReason = 'other') => ({ from, until, reason });
const hours = (validFrom: string | null, validUntil: string | null) => ({ validFrom, validUntil });
/** 平常的時段（沒有起訖日期）一定有一個：提醒的就是它 */
const venue = (closures: ReturnType<typeof closure>[], special: ReturnType<typeof hours>[] = []) => ({
  closures,
  sessions: [hours(null, null), ...special],
});

describe('正月初一的國曆日期（中央氣象署日曆資料）', () => {
  it('2027 到 2050 年每年一天、照順序，都是真的日期', () => {
    expect(LUNAR_NEW_YEAR_DAYS.map((d) => Number(d.slice(0, 4)))).toEqual(Array.from({ length: 24 }, (_, i) => 2027 + i));
    for (const d of LUNAR_NEW_YEAR_DAYS) {
      expect([d, isDateOnly(d) && addDays(d, 0) === d]).toEqual([d, true]);
      // 正月初一在 1/21 到 2/20 之間；抄錯月份、打錯日子多半會跑出去
      expect([d, d.slice(5) >= '01-21' && d.slice(5) <= '02-20']).toEqual([d, true]);
    }
  });

  it('前後兩年差 12 或 13 個農曆月（354、355 或 383～385 天）：抄錯一天以上會對不上', () => {
    for (let i = 1; i < LUNAR_NEW_YEAR_DAYS.length; i += 1) {
      const gap = diffDays(LUNAR_NEW_YEAR_DAYS[i - 1]!, LUNAR_NEW_YEAR_DAYS[i]!);
      expect([LUNAR_NEW_YEAR_DAYS[i], [353, 354, 355, 383, 384, 385].includes(gap)]).toEqual([LUNAR_NEW_YEAR_DAYS[i], true]);
    }
  });

  it('2027 年和辦公日曆表相同：除夕 2/5、初一 2/6；和臺北市公有市場公布的春節休市（2/6–2/10）最後一天相同', () => {
    expect(LUNAR_NEW_YEAR_DAYS[0]).toBe('2027-02-06');
    expect(nearNewYear('2027-02-06', 0)).toEqual(NY2027);
  });
});

describe('nearNewYear：今天要提醒的那一次春節', () => {
  it('除夕前 30 天（1/6）起，到初六當天', () => {
    expect(nearNewYear('2027-01-05', NEW_YEAR_NOTICE_DAYS)).toBeNull();
    expect(nearNewYear('2027-01-06', NEW_YEAR_NOTICE_DAYS)).toEqual(NY2027);
    expect(nearNewYear('2027-02-05', NEW_YEAR_NOTICE_DAYS)).toEqual(NY2027);
    expect(nearNewYear('2027-02-11', NEW_YEAR_NOTICE_DAYS)).toEqual(NY2027);
    expect(nearNewYear('2027-02-12', NEW_YEAR_NOTICE_DAYS)).toBeNull();
    expect(nearNewYear('2027-08-01', NEW_YEAR_NOTICE_DAYS)).toBeNull();
  });

  it('春節早的年份從前一年 12 月就開始提醒（2028 年初一是 1/26）', () => {
    expect(nearNewYear('2027-12-25', NEW_YEAR_NOTICE_DAYS)).toBeNull();
    expect(nearNewYear('2027-12-26', NEW_YEAR_NOTICE_DAYS)).toEqual({ from: '2028-01-25', until: '2028-01-31' });
  });

  it('沒有資料的年份回 null，照平常時段算，不會出錯', () => {
    expect(nearNewYear('2051-02-11', NEW_YEAR_NOTICE_DAYS)).toBeNull();
    expect(newYearToConfirm(venue([]), '2051-02-11')).toBeNull();
    expect(newYearFindNote('2051-02-11')).toBeNull();
  });
});

describe('newYearToConfirm：這個場地要不要先確認', () => {
  it('沒有任何休市紀錄：要', () => {
    expect(newYearToConfirm(venue([]), '2027-01-05')).toBeNull();
    expect(newYearToConfirm(venue([]), '2027-01-06')).toEqual(NY2027);
    expect(newYearToConfirm(venue([]), '2027-02-08')).toEqual(NY2027);
  });

  it('登錄了這次的春節休市：照公告走，不提醒；去年春節的不算', () => {
    expect(newYearToConfirm(venue([closure('2027-02-06', '2027-02-11', 'lunar_new_year')]), '2027-01-10')).toBeNull();
    expect(newYearToConfirm(venue([closure('2027-02-06', '2027-02-07', 'lunar_new_year')]), '2027-02-09')).toBeNull();
    expect(newYearToConfirm(venue([closure('2026-02-16', '2026-02-21', 'lunar_new_year')]), '2027-01-10')).toEqual(NY2027);
  });

  it('登錄了只在春節的特別營業時間（公告照常營業的夜市沒有休市可以登錄）：照公告走，不提醒', () => {
    expect(newYearToConfirm(venue([], [hours('2027-02-05', '2027-02-11')]), '2027-02-06')).toBeNull();
    // 公告常連小年夜前、初六以後一起寫：前後各 14 天以內都算
    expect(newYearToConfirm(venue([], [hours('2027-01-22', '2027-02-25')]), '2027-02-06')).toBeNull();
    // 再長的是平常的時段；只寫一邊日期的（從某天起改、到某天為止）也是
    expect(newYearToConfirm(venue([], [hours('2027-01-21', '2027-02-11')]), '2027-02-06')).toEqual(NY2027);
    expect(newYearToConfirm(venue([], [hours('2027-02-05', '2027-02-26')]), '2027-02-06')).toEqual(NY2027);
    expect(newYearToConfirm(venue([], [hours('2026-07-01', '2027-07-01')]), '2027-02-06')).toEqual(NY2027);
    expect(newYearToConfirm(venue([], [hours('2027-02-01', null)]), '2027-02-06')).toEqual(NY2027);
    expect(newYearToConfirm(venue([], [hours(null, '2027-02-20')]), '2027-02-06')).toEqual(NY2027);
    // 年貨市集開到除夕前一天、初六才開始的：春節那幾天還是不知道
    expect(newYearToConfirm(venue([], [hours('2027-01-25', '2027-02-05')]), '2027-01-28')).toEqual(NY2027);
    expect(newYearToConfirm(venue([], [hours('2027-02-11', '2027-02-15')]), '2027-01-28')).toEqual(NY2027);
  });

  it('別的原因的休市（清潔日、每月公休）不是春節公告：還是要先確認', () => {
    expect(newYearToConfirm(venue([closure('2027-02-08', '2027-02-09')]), '2027-02-07')).toEqual(NY2027);
    expect(newYearToConfirm(venue([closure('2027-02-01', '2027-02-08', 'renovation')]), '2027-02-07')).toEqual(NY2027);
  });

  it('整段春節都在別的休市裡（整修到三月、恢復日期未定）：本來就不開，不用再提醒', () => {
    expect(newYearToConfirm(venue([closure('2027-01-15', '2027-03-01', 'renovation')]), '2027-01-10')).toBeNull();
    expect(newYearToConfirm(venue([closure('2027-02-05', '2027-02-11')]), '2027-01-10')).toBeNull();
    expect(newYearToConfirm(venue([closure(null, null, 'renovation')]), '2027-02-06')).toBeNull();
    // 少一天都不算整段
    expect(newYearToConfirm(venue([closure('2027-02-06', '2027-02-11')]), '2027-01-10')).toEqual(NY2027);
    expect(newYearToConfirm(venue([closure('2027-02-05', '2027-02-10')]), '2027-01-10')).toEqual(NY2027);
  });
});

describe('newYearNotice：場地頁那一塊寫什麼', () => {
  it('日期、說明、VoiceOver 念的', () => {
    const notice = newYearNotice(NY2027, '2027-01-06');
    expect(notice).toEqual({
      title: '春節營業時間',
      parts: ['2/5（五）–', '2/10（三）'],
      body: '很多市場和夜市會休市或改時間，有的休到初六以後。這裡還沒有這個場地這次春節的公告，去之前先問管理單位。',
      spoken:
        '2027 年 2 月 5 日到 2027 年 2 月 10 日，很多市場和夜市會休市或改時間，有的休到初六以後。這裡還沒有這個場地這次春節的公告，去之前先問管理單位。',
    });
  });

  it('前一年 12 月看：寫年份，同一年只寫一次', () => {
    expect(newYearNotice({ from: '2028-01-25', until: '2028-01-31' }, '2027-12-26')?.parts).toEqual([
      '2028/01/25（二）–',
      '01/30（日）',
    ]);
  });

  it('到初五為止；初六起不提醒；不用提醒的場地沒有這一塊', () => {
    expect(newYearNotice(NY2027, '2027-02-10')).not.toBeNull();
    expect(newYearNotice(NY2027, '2027-02-11')).toBeNull();
    expect(newYearNotice(null, '2027-02-06')).toBeNull();
  });
});

describe('newYearFindNote：找攤位清單上方那一句', () => {
  it('除夕前 7 天到初五才出現：篩「週六」最遠看到 7 天後', () => {
    expect(NEW_YEAR_FIND_DAYS).toBe(7);
    expect(newYearFindNote('2027-01-28')).toBeNull();
    expect(newYearFindNote('2027-01-29')).toBe(
      '2/5（五）–2/10（三）是春節，很多市場和夜市會休市或改時間，去之前先問管理單位。',
    );
    expect(newYearFindNote('2027-02-10')).not.toBeNull();
    expect(newYearFindNote('2027-02-11')).toBeNull();
  });
});
