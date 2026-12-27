/**
 * 首頁「招商中 N 處／最快哪天截止」（src/lib/homeShortcuts.ts）：寫什麼字、什麼時候不放、並排還是上下排。
 */
import { describe, expect, it } from '@jest/globals';

import { Spacing } from '@/constants/theme';
import {
  DEADLINE_SOON_DAYS,
  FIND_SHORTCUT_LABEL,
  FIND_SHORTCUT_TWO_LINES,
  homeShortcutLayout,
  recruitingShortcut,
} from '@/lib/homeShortcuts';
import type { RecruitmentStatus } from '@/types/domain';

/** 台灣時間 */
const tw = (local: string) => new Date(`${local}+08:00`);
const NOW = tw('2026-12-27T16:00:00');
const open = (recruitmentLastDay: string | null = null) => ({ recruitmentStatus: 'open' as RecruitmentStatus, recruitmentLastDay });
const always = { recruitmentStatus: 'always_open' as RecruitmentStatus, recruitmentLastDay: null };

describe('招商中幾處', () => {
  it('算招商中＋常態招商；後面還有的寫「20+」，不說剛好 20 處', () => {
    expect(recruitingShortcut([open('2026-12-28'), always, always], false, NOW)).toEqual({ label: '招商中 3 處', detail: '最快明天截止' });
    expect(recruitingShortcut(Array.from({ length: 20 }, () => always), true, NOW)?.label).toBe('招商中 20+ 處');
    expect(recruitingShortcut([always], false, NOW)?.label).toBe('招商中 1 處');
  });

  it('還不知道（第一次打開、離線又沒有快取）：不寫件數，照樣可以按', () => {
    expect(recruitingShortcut(undefined, false, NOW)).toEqual({ label: '只看招商中', detail: '現在可以報名' });
  });

  it('知道一處都沒有：不放（按進去是空的）', () => {
    expect(recruitingShortcut([], false, NOW)).toBeNull();
  });

  it('手機裡存的清單：過了最後一天的不算；全部過期而且後面沒有了＝不放，後面還有＝不知道幾處', () => {
    const later = tw('2026-12-30T09:00:00');
    expect(recruitingShortcut([open('2026-12-28'), open('2026-12-29'), always], false, later)).toEqual({
      label: '招商中 1 處',
      detail: '現在可以報名',
    });
    expect(recruitingShortcut([open('2026-12-28'), open('2026-12-29')], false, later)).toBeNull();
    expect(recruitingShortcut([open('2026-12-28'), open('2026-12-29')], true, later)).toEqual({
      label: '只看招商中',
      detail: '現在可以報名',
    });
  });

  it('已截止、已額滿、尚未公告的不算（示意資料、舊快取裡可能有）', () => {
    const others = (['closed', 'full', 'not_announced'] as const).map((s) => ({ recruitmentStatus: s, recruitmentLastDay: null }));
    expect(recruitingShortcut([...others, { recruitmentStatus: null, recruitmentLastDay: null }], false, NOW)).toBeNull();
    expect(recruitingShortcut([...others, always], false, NOW)?.label).toBe('招商中 1 處');
  });
});

describe('最快哪天截止', () => {
  const detail = (days: (string | null)[], now = NOW) => recruitingShortcut(days.map(open), false, now)?.detail;

  it('今天、明天直接說；其他寫月日，不看清單的順序，取最早的', () => {
    expect(detail(['2026-12-27', '2026-12-28'])).toBe('最快今天截止');
    expect(detail(['2026-12-29', '2026-12-28'])).toBe('最快明天截止');
    expect(detail(['2027-07-27', null, '2026-12-31'])).toBe('最快 12/31 截止');
    // 跨年也只寫月日：30 天內不會弄錯是哪一年
    expect(detail(['2027-01-08'])).toBe('最快 1/8 截止');
  });

  it(`超過 ${DEADLINE_SOON_DAYS} 天的不寫；剛好 ${DEADLINE_SOON_DAYS} 天要寫`, () => {
    expect(detail(['2027-01-26'])).toBe('最快 1/26 截止');
    expect(detail(['2027-01-27'])).toBe('現在可以報名');
    expect(detail(['2027-07-27', null])).toBe('現在可以報名');
  });

  it('照台灣的日期算「今天」：台灣 12/28 凌晨（UTC 還是 12/27）', () => {
    expect(detail(['2026-12-28'], tw('2026-12-28T00:30:00'))).toBe('最快今天截止');
    expect(detail(['2026-12-28'], tw('2026-12-27T23:30:00'))).toBe('最快明天截止');
  });

  it('不知道截止日的（舊快取沒有這一欄）只算件數', () => {
    expect(recruitingShortcut([{ recruitmentStatus: 'open', recruitmentLastDay: undefined }], false, NOW)).toEqual({
      label: '招商中 1 處',
      detail: '現在可以報名',
    });
  });
});

describe('並排還是上下排', () => {
  /** 內容寬＝螢幕寬扣掉左右留白 */
  const at = (screen: number, scale = 1) => homeShortcutLayout(screen - Spacing.lg * 2, scale);

  it('一般字級：iPhone 每一種寬度都並排；375 以上左邊一行放得下，320 斷成兩行', () => {
    for (const w of [375, 390, 393, 402, 414, 430, 440]) expect([w, at(w).beside, at(w).twoLines]).toEqual([w, true, false]);
    expect(at(320)).toMatchObject({ beside: true, twoLines: true });
  });

  it('字放大：先斷成兩行，再放不下就上下排', () => {
    expect(at(390, 1.118)).toMatchObject({ beside: true, twoLines: true });
    expect(at(390, 1.353)).toMatchObject({ beside: true, twoLines: true });
    expect(at(390, 1.786).beside).toBe(false);
    expect(at(390, 3.571)).toMatchObject({ beside: false, twoLines: false });
    expect(at(320, 1.118)).toMatchObject({ beside: false, twoLines: false });
  });

  it('右邊那顆留的寬度跟著字級放大（留白與框線不放大）', () => {
    expect(at(390).recruitingWidth).toBe(132);
    expect(at(390, 1.353).recruitingWidth).toBe(170);
  });

  it('斷行的位置不改字：拿掉換行就是同一句', () => {
    expect(FIND_SHORTCUT_TWO_LINES.replace('\n', '')).toBe(FIND_SHORTCUT_LABEL);
    expect(FIND_SHORTCUT_TWO_LINES.split('\n').map((l) => l.length)).toEqual([5, 4]);
  });
});
