import { describe, expect, it } from '@jest/globals';

import {
  applyPageLabel,
  effectiveRecruitmentStatus,
  isApplyWindowEnded,
  isAutoClosed,
  isDeadlineReached,
  isRecruiting,
  venueRecruitmentStatus,
  type RecruitmentTiming,
} from '@/lib/recruitment';
import type { RecruitmentStatus } from '@/types/domain';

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
