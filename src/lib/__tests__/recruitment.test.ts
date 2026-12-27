import { describe, expect, it } from '@jest/globals';

import {
  TENDER_DOCUMENTS_NOTE,
  applyPageLabel,
  cardRecruitment,
  effectiveRecruitmentStatus,
  isApplyWindowEnded,
  isAutoClosed,
  isDeadlineReached,
  isRecruiting,
  recruitmentLastDay,
  tenderDocumentsNote,
  venueRecruitmentLastDay,
  venueRecruitmentStatus,
  type RecruitmentTiming,
} from '@/lib/recruitment';
import type { RecruitmentStatus, SelectionMethod } from '@/types/domain';

/** 台灣時間 → Date（台灣固定 UTC+8） */
const tw = (local: string) => new Date(`${local}+08:00`);

const open = (p: Partial<RecruitmentTiming> = {}): RecruitmentTiming => ({
  status: 'open',
  deadlineAt: null,
  applyUntil: null,
  ...p,
});

describe('isRecruiting（find_venues p_recruiting_only）', () => {
  it('open／always_open 才算招商中', () => {
    expect(isRecruiting('open')).toBe(true);
    expect(isRecruiting('always_open')).toBe(true);
    expect(isRecruiting('full')).toBe(false);
    expect(isRecruiting('closed')).toBe(false);
    expect(isRecruiting('not_announced')).toBe(false);
    expect(isRecruiting(null)).toBe(false);
  });
});

describe('applyPageLabel（招商最下面那顆按鈕的字）', () => {
  it('現在能報名才寫「前往報名頁面」；尚未公告、已額滿、已截止寫「看招商說明」', () => {
    const label: Record<RecruitmentStatus, string> = {
      open: '前往報名頁面',
      always_open: '前往報名頁面',
      not_announced: '看招商說明',
      full: '看招商說明',
      closed: '看招商說明',
    };
    for (const [status, text] of Object.entries(label)) {
      expect([status, applyPageLabel(status as RecruitmentStatus)]).toEqual([status, text]);
    }
  });

  it('要用實際狀態算：資料庫寫招商中、但截止時刻已到，就不能再寫「前往報名頁面」', () => {
    const r = open({ deadlineAt: '2026-12-10T17:00:00+08:00' });
    expect(applyPageLabel(effectiveRecruitmentStatus(r, tw('2026-12-10T16:59:59')))).toBe('前往報名頁面');
    expect(applyPageLabel(effectiveRecruitmentStatus(r, tw('2026-12-10T17:00:00')))).toBe('看招商說明');
  });
});

describe('截止時刻（timestamptz，deadline_at <= now()）', () => {
  const r = open({ deadlineAt: '2026-12-10T17:00:00+08:00' });

  it('台灣 17:00 前仍招商中；17:00 整（含）起已截止', () => {
    expect(effectiveRecruitmentStatus(r, tw('2026-12-10T16:59:59'))).toBe('open');
    expect(effectiveRecruitmentStatus(r, tw('2026-12-10T17:00:00'))).toBe('closed');
    expect(effectiveRecruitmentStatus(r, new Date('2026-12-10T09:00:00Z'))).toBe('closed'); // 同一時刻的 UTC 寫法
  });

  it('UTC 寫法的截止時刻也正確比較', () => {
    const utc = open({ deadlineAt: '2026-12-10T09:00:00Z' });
    expect(effectiveRecruitmentStatus(utc, new Date('2026-12-10T08:59:59Z'))).toBe('open');
    expect(effectiveRecruitmentStatus(utc, new Date('2026-12-10T09:00:00Z'))).toBe('closed');
  });

  it('只有日期的截止（不該出現，但要安全）：當天台灣整天有效，不經 new Date("YYYY-MM-DD")', () => {
    const dateOnly = open({ deadlineAt: '2026-12-10' });
    // 若被當成 UTC 午夜，台灣 12/10 08:00 就會被誤判為已截止
    expect(isDeadlineReached('2026-12-10', tw('2026-12-10T08:00:00'))).toBe(false);
    expect(effectiveRecruitmentStatus(dateOnly, tw('2026-12-10T23:59:59'))).toBe('open');
    expect(effectiveRecruitmentStatus(dateOnly, tw('2026-12-11T00:00:00'))).toBe('closed');
  });

  it('無法解析的截止時刻視為沒有', () => {
    expect(isDeadlineReached('not-a-date', tw('2030-01-01T00:00:00'))).toBe(false);
    expect(isDeadlineReached(null, tw('2030-01-01T00:00:00'))).toBe(false);
  });
});

describe('報名期間上界（daterange，不含；upper <= taipei_today()）', () => {
  it('[2026-11-15,2026-12-31)：最後一天 12/30，台灣 12/31 00:00 起截止', () => {
    const r = open({ applyUntil: '2026-12-31' });
    expect(effectiveRecruitmentStatus(r, tw('2026-12-30T23:59:59'))).toBe('open');
    expect(effectiveRecruitmentStatus(r, tw('2026-12-31T00:00:00'))).toBe('closed');
  });

  it('以台灣日期判斷，不是 UTC 日期', () => {
    const r = open({ applyUntil: '2026-12-11' });
    // UTC 12/10 15:59 = 台灣 12/10 23:59 → 仍可報名
    expect(effectiveRecruitmentStatus(r, new Date('2026-12-10T15:59:00Z'))).toBe('open');
    // UTC 12/10 16:00 = 台灣 12/11 00:00 → 截止（UTC 日期仍是 12/10）
    expect(effectiveRecruitmentStatus(r, new Date('2026-12-10T16:00:00Z'))).toBe('closed');
  });

  it('無上界（null）或格式不對 → 不算結束', () => {
    expect(isApplyWindowEnded(null, tw('2099-01-01T00:00:00'))).toBe(false);
    expect(isApplyWindowEnded('2026/12/11', tw('2099-01-01T00:00:00'))).toBe(false);
    expect(effectiveRecruitmentStatus(open(), tw('2099-01-01T00:00:00'))).toBe('open');
  });
});

describe('effectiveRecruitmentStatus 與 DB recruitment_effective_status 相同', () => {
  it('截止時刻未到但報名期間已結束 → closed（兩個條件是「或」）', () => {
    const r = open({ deadlineAt: '2027-01-31T17:00:00+08:00', applyUntil: '2026-12-11' });
    expect(effectiveRecruitmentStatus(r, tw('2026-12-11T09:00:00'))).toBe('closed');
  });

  it('報名期間未結束但截止時刻已過 → closed', () => {
    const r = open({ deadlineAt: '2026-12-10T17:00:00+08:00', applyUntil: '2027-01-01' });
    expect(effectiveRecruitmentStatus(r, tw('2026-12-10T18:00:00'))).toBe('closed');
  });

  it('只改寫 open：其他狀態即使日期已過也原樣回傳', () => {
    const past = { deadlineAt: '2020-01-01T00:00:00+08:00', applyUntil: '2020-01-02' };
    const now = tw('2026-12-01T12:00:00');
    for (const status of ['closed', 'full', 'always_open', 'not_announced'] as RecruitmentStatus[]) {
      expect(effectiveRecruitmentStatus({ status, ...past }, now)).toBe(status);
    }
  });

  it('isAutoClosed：只有「DB 寫 open、實際已截止」才是 true', () => {
    const r = open({ deadlineAt: '2026-12-10T17:00:00+08:00' });
    expect(isAutoClosed(r, tw('2026-12-10T16:00:00'))).toBe(false);
    expect(isAutoClosed(r, tw('2026-12-10T17:00:00'))).toBe(true);
    expect(isAutoClosed({ status: 'closed', deadlineAt: null, applyUntil: null }, tw('2026-12-10T17:00:00'))).toBe(false);
  });
});

describe('venueRecruitmentStatus（v_venue_cards.recruitment_status：先算實際狀態再取優先者）', () => {
  const now = tw('2026-12-15T12:00:00');
  const expired = open({ deadlineAt: '2026-12-10T17:00:00+08:00' });

  it('優先序 open > always_open > not_announced > full > closed', () => {
    expect(venueRecruitmentStatus([{ status: 'closed' }, { status: 'always_open' }], now)).toBe('always_open');
    expect(venueRecruitmentStatus([{ status: 'full' }, { status: 'not_announced' }], now)).toBe('not_announced');
    expect(venueRecruitmentStatus([{ status: 'always_open' }, open()], now)).toBe('open');
    expect(venueRecruitmentStatus([], now)).toBeNull();
  });

  it('已過截止的 open 不再勝出', () => {
    expect(venueRecruitmentStatus([expired], now)).toBe('closed');
    expect(venueRecruitmentStatus([expired, { status: 'full' }], now)).toBe('full');
    expect(venueRecruitmentStatus([expired, { status: 'always_open' }], now)).toBe('always_open');
    expect(isRecruiting(venueRecruitmentStatus([expired], now))).toBe(false);
  });
});

describe('recruitmentLastDay（還能報名的最後一天；與 DB recruitment_last_day 相同，各種期間的比對在 SQL 測試 90）', () => {
  const now = tw('2026-12-26T12:00:00');
  const day = (p: Partial<RecruitmentTiming>, at = now) => recruitmentLastDay(open(p), at);

  it('截止時刻：當天白天截止＝當天；剛好 00:00 截止＝前一天（那一刻起就不能報名）', () => {
    expect(day({ deadlineAt: '2026-12-28T17:00:00+08:00' })).toBe('2026-12-28');
    expect(day({ deadlineAt: '2026-12-28T00:00:00+08:00' })).toBe('2026-12-27');
    expect(day({ deadlineAt: '2026-12-28T00:00:01+08:00' })).toBe('2026-12-28');
  });

  it('用台灣日期算：UTC 還是前一天、台灣已經是當天', () => {
    // 台灣 12/28 07:59＝UTC 12/27 23:59
    expect(day({ deadlineAt: '2026-12-27T23:59:00Z' })).toBe('2026-12-28');
    // 台灣 12/29 00:30＝UTC 12/28 16:30
    expect(day({ deadlineAt: '2026-12-28T16:30:00Z' })).toBe('2026-12-29');
  });

  it('報名期間的上界不含：到 12/29 → 最後一天 12/28；跨月、跨年也對', () => {
    expect(day({ applyUntil: '2026-12-29' })).toBe('2026-12-28');
    expect(day({ applyUntil: '2027-01-01' })).toBe('2026-12-31');
    expect(day({ applyUntil: '2027-03-01' })).toBe('2027-02-28');
  });

  it('兩個都有取早的，不管哪一個比較早', () => {
    expect(day({ deadlineAt: '2026-12-28T12:00:00+08:00', applyUntil: '2027-01-10' })).toBe('2026-12-28');
    expect(day({ deadlineAt: '2027-01-10T12:00:00+08:00', applyUntil: '2026-12-29' })).toBe('2026-12-28');
  });

  it('沒有截止、讀不懂的截止時刻 → null；只有日期的截止（不該出現）當天都算', () => {
    expect(day({})).toBeNull();
    expect(day({ deadlineAt: 'not-a-date' })).toBeNull();
    expect(day({ applyUntil: '2026/12/29' })).toBeNull();
    expect(day({ deadlineAt: '2026-12-28' })).toBe('2026-12-28');
  });

  it('已經過了、不是招商中 → null', () => {
    expect(day({ deadlineAt: '2026-12-26T11:59:59+08:00' })).toBeNull();
    expect(day({ applyUntil: '2026-12-26' })).toBeNull();
    for (const status of ['always_open', 'not_announced', 'full', 'closed'] as RecruitmentStatus[]) {
      expect(day({ status, deadlineAt: '2026-12-28T17:00:00+08:00' })).toBeNull();
    }
  });

  it('場地有好幾筆：取最早截止的；過期的、沒寫截止的、常態招商不影響', () => {
    const last = (...rs: RecruitmentTiming[]) => venueRecruitmentLastDay(rs, now);
    const d28 = open({ deadlineAt: '2026-12-28T17:00:00+08:00' });
    const d31 = open({ applyUntil: '2027-01-01' });
    const expired = open({ deadlineAt: '2026-12-25T17:00:00+08:00' });
    expect(last(d31, d28)).toBe('2026-12-28');
    expect(last(d28, d31)).toBe('2026-12-28');
    expect(last(expired, d31)).toBe('2026-12-31');
    expect(last(open(), d31, open())).toBe('2026-12-31');
    expect(last({ status: 'always_open' }, d28)).toBe('2026-12-28');
    expect(last(open())).toBeNull();
    expect(last()).toBeNull();
  });
});

describe('tenderDocumentsNote（公開標租要先領招標文件，領取可能更早截止）', () => {
  const note = (p: Partial<RecruitmentTiming>, at: string, selection: SelectionMethod | null = 'tender') =>
    tenderDocumentsNote({ ...open(p), selection }, tw(at));

  it('還能報名、寫了哪天截止的標租才提醒；過了截止時刻就不說', () => {
    const deadlineAt = '2026-12-28T17:00:00+08:00';
    expect(note({ deadlineAt }, '2026-12-27T12:00:00')).toBe(TENDER_DOCUMENTS_NOTE);
    expect(note({ deadlineAt }, '2026-12-28T16:59:59')).toBe(TENDER_DOCUMENTS_NOTE);
    expect(note({ deadlineAt }, '2026-12-28T17:00:00')).toBeNull();
    // 只寫報名期間、沒寫幾點的也算
    expect(note({ applyUntil: '2026-12-29' }, '2026-12-28T12:00:00')).toBe(TENDER_DOCUMENTS_NOTE);
    expect(note({ applyUntil: '2026-12-29' }, '2026-12-29T00:00:00')).toBeNull();
  });

  it('沒寫哪天截止、不是招商中、不是標租：不提醒', () => {
    const deadlineAt = '2026-12-28T17:00:00+08:00';
    expect(note({}, '2026-12-27T12:00:00')).toBeNull();
    for (const status of ['always_open', 'not_announced', 'full', 'closed'] as RecruitmentStatus[]) {
      expect(note({ status, deadlineAt }, '2026-12-27T12:00:00')).toBeNull();
    }
    for (const selection of ['first_come', 'lottery', 'review', 'invitation', null] as (SelectionMethod | null)[]) {
      expect(note({ deadlineAt }, '2026-12-27T12:00:00', selection)).toBeNull();
    }
  });
});

describe('cardRecruitment（清單卡片、地圖摘要卡的招商）', () => {
  const now = tw('2026-12-26T12:00:00');
  const card = (recruitmentStatus: RecruitmentStatus | null, recruitmentLastDay?: string | null, at = now) =>
    cardRecruitment({ recruitmentStatus, recruitmentLastDay }, at);

  it('招商中寫哪天截止：同一年寫月日、跨年寫西元年；VoiceOver 念年月日', () => {
    expect(card('open', '2026-12-28')).toEqual({
      status: 'open',
      deadline: '12/28（一）截止',
      spokenDeadline: '2026 年 12 月 28 日截止',
    });
    expect(card('open', '2027-07-27')).toEqual({
      status: 'open',
      deadline: '2027/07/27（二）截止',
      spokenDeadline: '2027 年 7 月 27 日截止',
    });
  });

  it('今天、明天直接講；以台灣日期判斷，不是 UTC 日期', () => {
    expect(card('open', '2026-12-26')?.deadline).toBe('今天截止');
    expect(card('open', '2026-12-26')?.spokenDeadline).toBe('今天截止');
    expect(card('open', '2026-12-27')?.deadline).toBe('明天截止');
    // 台灣 12/28 00:30（UTC 還是 12/27）：12/28 截止的是「今天」
    expect(card('open', '2026-12-28', new Date('2026-12-27T16:30:00Z'))?.deadline).toBe('今天截止');
  });

  it('手機裡存的清單過了最後一天：拿掉「招商中」，只寫哪天截止了，不掛「已截止」徽章（可能另外有常態招商）', () => {
    expect(card('open', '2026-12-28', tw('2026-12-28T23:59:59'))).toMatchObject({ status: 'open', deadline: '今天截止' });
    expect(card('open', '2026-12-28', tw('2026-12-29T00:00:00'))).toEqual({
      status: null,
      deadline: '12/28（一）已截止',
      spokenDeadline: '2026 年 12 月 28 日已截止',
    });
    expect(card('open', '2026-12-28', tw('2027-01-02T08:00:00'))?.deadline).toBe('2026/12/28（一）已截止');
  });

  it('不知道截止日（舊快取、資料庫還沒更新）、沒寫截止 → 只有狀態', () => {
    expect(card('open')).toEqual({ status: 'open', deadline: null, spokenDeadline: null });
    expect(card('open', null)).toEqual({ status: 'open', deadline: null, spokenDeadline: null });
    expect(card('open', '2026/12/28')).toEqual({ status: 'open', deadline: null, spokenDeadline: null });
  });

  it('不是招商中只寫狀態，就算給了日期也不寫；沒有招商資料 → null', () => {
    for (const status of ['always_open', 'not_announced', 'full', 'closed'] as RecruitmentStatus[]) {
      expect(card(status, '2026-12-28')).toEqual({ status, deadline: null, spokenDeadline: null });
    }
    expect(card(null, '2026-12-28')).toBeNull();
  });
});
