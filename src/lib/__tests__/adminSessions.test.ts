/**
 * 場地管理頁的營業時段清單：排序（目前有效 → 還沒開始 → 已結束）、徽章、期間、幾天前確認、能不能修改。
 */
import { describe, expect, it } from '@jest/globals';

import { managedSessionRows } from '@/lib/adminSessions';
import type { VenueSession } from '@/types/domain';

const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

function session(patch: Partial<VenueSession> = {}): VenueSession {
  return {
    id: 's',
    sessionType: 'night_market',
    recurrence: { kind: 'weekly', byday: [6, 7] },
    opensAt: '17:00',
    closesAt: '01:00',
    closesNextDay: true,
    validFrom: null,
    validUntil: null,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: ago(3 * DAY),
    version: 1,
    ...patch,
  };
}

describe('managedSessionRows', () => {
  it('一般的時段：營業日・時間、沒有期間、幾天前確認、可以修改', () => {
    expect(managedSessionRows([session({ note: '雨天照常' })], NOW)).toEqual([
      {
        id: 's',
        sessionType: 'night_market',
        schedule: '每週六、日・17:00–翌日01:00',
        note: '雨天照常',
        badge: null,
        period: null,
        verified: '3 天前確認',
        stale: false,
        editable: true,
      },
    ]);
  });

  it('排序：目前有效 → 還沒開始 → 已結束（同一組保持原本順序）', () => {
    const rows = managedSessionRows(
      [
        session({ id: 'ended', validUntil: '2026-12-01' }),
        session({ id: 'future', validFrom: '2027-01-01' }),
        session({ id: 'now-a', validUntil: '2027-01-01' }),
        session({ id: 'now-b' }),
      ],
      NOW,
    );
    expect(rows.map((r) => [r.id, r.badge?.label ?? null, r.period, r.editable])).toEqual([
      ['now-a', null, '期間：至 2026/12/31', true],
      ['now-b', null, null, true],
      ['future', '還沒開始', '期間：2027/01/01 起', true],
      ['ended', '已結束', '期間：至 2026/11/30', false],
    ]);
  });

  it('今天結束（結束日不含）＝已結束；明天才結束＝今天還有效', () => {
    expect(managedSessionRows([session({ validUntil: '2026-12-03' })], NOW)[0]?.badge?.kind).toBe('ended');
    expect(managedSessionRows([session({ validUntil: '2026-12-04' })], NOW)[0]?.badge).toBeNull();
  });

  it('超過 30 天沒確認：目前有效、還沒開始的要更新；已結束的不用', () => {
    const old = ago(45 * DAY);
    const [now, future, ended] = managedSessionRows(
      [
        session({ id: 'now', verifiedAt: old }),
        session({ id: 'future', validFrom: '2027-01-01', verifiedAt: old }),
        session({ id: 'ended', validUntil: '2026-12-01', verifiedAt: old }),
      ],
      NOW,
    );
    expect([now?.verified, now?.stale]).toEqual(['45 天前確認（要更新）', true]);
    expect([future?.verified, future?.stale]).toEqual(['45 天前確認（要更新）', true]);
    expect([ended?.verified, ended?.stale]).toEqual(['45 天前確認', false]);
  });

  it('只有空白的備註當成沒有', () => {
    expect(managedSessionRows([session({ note: '   ' })], NOW)[0]?.note).toBeNull();
  });
});
