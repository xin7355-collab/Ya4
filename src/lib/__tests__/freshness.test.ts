import { describe, expect, it } from '@jest/globals';

import {
  CREDIBILITY_TEXT,
  FRESHNESS_POLICIES,
  computeFreshness,
  credibilityLabel,
  daysSince,
  formatDateTw,
  formatVerifiedAgo,
} from '@/lib/freshness';

const NOW = new Date('2026-11-30T04:00:00Z'); // 台灣 12:00
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000).toISOString();

describe('政策門檻（與 DB freshness_policies seed 一致）', () => {
  it('天數', () => {
    expect(FRESHNESS_POLICIES.venue_core).toEqual({ staleAfterDays: 365, alertAfterDays: 730, historicalAfterDays: 1095 });
    expect(FRESHNESS_POLICIES.venue_session).toEqual({ staleAfterDays: 90, alertAfterDays: 180, historicalAfterDays: 365 });
    expect(FRESHNESS_POLICIES.stall_fee).toEqual({ staleAfterDays: 30, alertAfterDays: 90, historicalAfterDays: 180 });
    expect(FRESHNESS_POLICIES.recruitment).toEqual({ staleAfterDays: 14, alertAfterDays: 30, historicalAfterDays: 90 });
  });
});

describe('computeFreshness', () => {
  it('stall_fee：30/90/180 天邊界', () => {
    expect(computeFreshness(daysAgo(0), 'stall_fee', NOW)).toBe('fresh');
    expect(computeFreshness(daysAgo(29), 'stall_fee', NOW)).toBe('fresh');
    expect(computeFreshness(daysAgo(30), 'stall_fee', NOW)).toBe('aging');
    expect(computeFreshness(daysAgo(89), 'stall_fee', NOW)).toBe('aging');
    expect(computeFreshness(daysAgo(90), 'stall_fee', NOW)).toBe('stale');
    expect(computeFreshness(daysAgo(179), 'stall_fee', NOW)).toBe('stale');
    expect(computeFreshness(daysAgo(180), 'stall_fee', NOW)).toBe('historical');
  });

  it('venue_core：365/730/1095 天', () => {
    expect(computeFreshness(daysAgo(364), 'venue_core', NOW)).toBe('fresh');
    expect(computeFreshness(daysAgo(365), 'venue_core', NOW)).toBe('aging');
    expect(computeFreshness(daysAgo(730), 'venue_core', NOW)).toBe('stale');
    expect(computeFreshness(daysAgo(1095), 'venue_core', NOW)).toBe('historical');
  });

  it('recruitment：14/30/90 天；venue_session：90/180/365 天', () => {
    expect(computeFreshness(daysAgo(13), 'recruitment', NOW)).toBe('fresh');
    expect(computeFreshness(daysAgo(14), 'recruitment', NOW)).toBe('aging');
    expect(computeFreshness(daysAgo(30), 'recruitment', NOW)).toBe('stale');
    expect(computeFreshness(daysAgo(90), 'recruitment', NOW)).toBe('historical');
    expect(computeFreshness(daysAgo(89), 'venue_session', NOW)).toBe('fresh');
    expect(computeFreshness(daysAgo(180), 'venue_session', NOW)).toBe('stale');
  });

  it('從未確認或日期無效 → historical；未來日期視為今天', () => {
    expect(computeFreshness(null, 'venue_core', NOW)).toBe('historical');
    expect(computeFreshness('not-a-date', 'venue_core', NOW)).toBe('historical');
    expect(computeFreshness('2027-01-01T00:00:00Z', 'stall_fee', NOW)).toBe('fresh');
    expect(daysSince('2027-01-01T00:00:00Z', NOW)).toBe(0);
  });

  it('可直接傳入自訂政策', () => {
    expect(computeFreshness(daysAgo(5), { staleAfterDays: 3, alertAfterDays: 4, historicalAfterDays: 10 }, NOW)).toBe('stale');
  });
});

describe('credibilityLabel（四種前端標籤）', () => {
  it('過時優先於等級', () => {
    expect(credibilityLabel('official_confirmed', 'stale')).toBe('outdated');
    expect(credibilityLabel('official_confirmed', 'historical')).toBe('outdated');
  });
  it('依等級', () => {
    expect(credibilityLabel('official_confirmed', 'fresh')).toBe('official');
    expect(credibilityLabel('official_confirmed', 'aging')).toBe('official');
    expect(credibilityLabel('staff_verified', 'fresh')).toBe('recent');
    expect(credibilityLabel('community_reported', 'fresh')).toBe('unverified');
    expect(credibilityLabel('unverified', 'aging')).toBe('unverified');
  });
  it('中文標籤', () => {
    expect(Object.values(CREDIBILITY_TEXT)).toEqual(['官方確認', '近期確認', '待驗證', '資料可能過時']);
  });
});

describe('格式化', () => {
  it('相對時間', () => {
    expect(formatVerifiedAgo(daysAgo(0), NOW)).toBe('今天確認');
    expect(formatVerifiedAgo(daysAgo(3), NOW)).toBe('3 天前確認');
    expect(formatVerifiedAgo(daysAgo(65), NOW)).toBe('約 2 個月前確認');
    expect(formatVerifiedAgo(daysAgo(800), NOW)).toBe('約 2 年前確認');
    expect(formatVerifiedAgo(null, NOW)).toBe('尚未確認');
  });
  it('台灣日期（UTC+8 跨日）', () => {
    expect(formatDateTw('2026-11-30T17:00:00Z')).toBe('2026-12-01');
    expect(formatDateTw(null)).toBe('—');
  });
});
