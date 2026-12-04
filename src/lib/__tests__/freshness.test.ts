import { describe, expect, it } from '@jest/globals';

import {
  CREDIBILITY_TEXT,
  FRESHNESS_POLICIES,
  computeFreshness,
  credibilityLabel,
  daysSince,
  formatDateTw,
  formatVerifiedAgo,
  verifiedAgo,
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
  it('「今天／N 天前」用台灣日曆日，與畫面上的確認日期一致（ADV-06）', () => {
    const morning = new Date('2026-11-30T08:00:00+08:00');
    // 昨晚 23:00 確認、今早 08:00 查看：日期是 11/29，不能說「今天確認」
    expect(formatDateTw('2026-11-29T23:00:00+08:00')).toBe('2026-11-29');
    expect(formatVerifiedAgo('2026-11-29T23:00:00+08:00', morning)).toBe('1 天前確認');
    // 前天 23:00 確認：日曆上是 2 天前
    expect(formatVerifiedAgo('2026-11-28T23:00:00+08:00', morning)).toBe('2 天前確認');
    // 今天 00:05 確認、23:55 查看：仍是今天
    expect(formatVerifiedAgo('2026-11-30T00:05:00+08:00', new Date('2026-11-30T23:55:00+08:00'))).toBe('今天確認');
    // UTC 已跨日但台灣仍是同一天（UTC 15:59 = 台灣 23:59）
    expect(formatVerifiedAgo('2026-11-30T00:10:00+08:00', new Date('2026-11-30T15:59:00Z'))).toBe('今天確認');
    // 全天性日期字串也能用；時鐘誤差造成的未來時間視為今天；無法解析視為尚未確認
    expect(formatVerifiedAgo('2026-11-27', morning)).toBe('3 天前確認');
    expect(formatVerifiedAgo('2026-11-30T09:00:00+08:00', morning)).toBe('今天確認');
    expect(formatVerifiedAgo('not-a-date', morning)).toBe('尚未確認');
  });

  it('verifiedAgo：只有「多久以前」（可信度說明寫「2026/11/02（9 天前）」）；沒有或看不懂是 null', () => {
    expect(verifiedAgo(daysAgo(0), NOW)).toBe('今天');
    expect(verifiedAgo(daysAgo(9), NOW)).toBe('9 天前');
    expect(verifiedAgo(daysAgo(65), NOW)).toBe('約 2 個月前');
    expect(verifiedAgo(daysAgo(800), NOW)).toBe('約 2 年前');
    expect(verifiedAgo(null, NOW)).toBeNull();
    expect(verifiedAgo(undefined, NOW)).toBeNull();
    expect(verifiedAgo('not-a-date', NOW)).toBeNull();
  });

  it('台灣日期（UTC+8 跨日）', () => {
    expect(formatDateTw('2026-11-30T17:00:00Z')).toBe('2026-12-01');
    expect(formatDateTw(null)).toBe('—');
  });
});
