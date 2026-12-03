/**
 * 場地管理頁的招商清單：實際狀態排序、期限已過的「招商中」、摘要文字、要不要標「要更新」、上線門檻的下一步。
 */
import { describe, expect, it } from '@jest/globals';

import { managedRecruitmentRows, recruitmentGateHint } from '@/lib/adminRecruitments';
import type { Recruitment } from '@/types/domain';

const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00
const RECENT = '2026-12-01T04:00:00Z'; // 2 天前
const OLD = '2026-10-01T04:00:00Z'; // 63 天前

function rec(id: string, patch: Partial<Recruitment> = {}): Recruitment {
  return {
    id,
    venueId: 'v1',
    status: 'open',
    applyFrom: null,
    applyUntil: null,
    applyMethod: null,
    applyUrl: null,
    selection: null,
    quota: null,
    goodsRestrictions: null,
    foodSafetyReq: null,
    requiredDocuments: [],
    contactNote: null,
    deadlineAt: null,
    resultAnnounceAt: null,
    verificationLevel: 'staff_verified',
    verifiedAt: RECENT,
    version: 1,
    ...patch,
  };
}

describe('managedRecruitmentRows', () => {
  it('依實際狀態排序（招商中 → 常態 → 尚未公告 → 額滿 → 截止），同一組保持原順序', () => {
    const rows = managedRecruitmentRows(
      [
        rec('closed', { status: 'closed' }),
        rec('full', { status: 'full' }),
        rec('expired', { status: 'open', applyUntil: '2026-11-01' }), // 資料庫寫招商中，但已過期
        rec('open1'),
        rec('na', { status: 'not_announced' }),
        rec('always', { status: 'always_open' }),
        rec('open2'),
      ],
      NOW,
    );
    expect(rows.map((r) => r.id)).toEqual(['open1', 'open2', 'always', 'na', 'full', 'closed', 'expired']);
    expect(rows.map((r) => r.status)).toEqual(['open', 'open', 'always_open', 'not_announced', 'full', 'closed', 'closed']);
    expect(rows.map((r) => r.autoClosed)).toEqual([false, false, false, false, false, false, true]);
  });

  it('摘要：報名期間（結束日含當天）、截止倒數、報名方式・甄選・名額', () => {
    const [row] = managedRecruitmentRows(
      [
        rec('a', {
          applyFrom: '2026-12-10',
          applyUntil: '2027-01-01',
          deadlineAt: '2026-12-31T09:00:00Z',
          applyMethod: 'online_form',
          selection: 'lottery',
          quota: 30,
        }),
      ],
      NOW,
    );
    expect(row).toMatchObject({
      period: '報名 2026/12/10 至 2026/12/31',
      deadline: '12/31（四）17:00 截止，還剩 28 天',
      meta: '線上表單・抽籤・名額 30 攤',
      verified: '2 天前確認',
      stale: false,
    });
    const [empty] = managedRecruitmentRows([rec('b', { status: 'not_announced' })], NOW);
    expect(empty).toMatchObject({ period: null, deadline: null, meta: null });
  });

  it('超過 30 天沒確認：還沒結束的那一期標「要更新」；已截止、已額滿的不用再確認', () => {
    const rows = managedRecruitmentRows(
      [
        rec('open', { verifiedAt: OLD }),
        rec('na', { status: 'not_announced', verifiedAt: OLD }),
        rec('full', { status: 'full', verifiedAt: OLD }),
        rec('expired', { applyUntil: '2026-11-01', verifiedAt: OLD }),
      ],
      NOW,
    );
    expect(rows.map((r) => [r.id, r.verified, r.stale])).toEqual([
      ['open', '63 天前確認（要更新）', true],
      ['na', '63 天前確認（要更新）', true],
      ['full', '63 天前確認', false],
      ['expired', '63 天前確認', false],
    ]);
  });
});

describe('recruitmentGateHint', () => {
  it('沒有資料、太久沒確認：說下一步；已達到門檻不說', () => {
    expect(recruitmentGateHint('missing')).toContain('尚未公告');
    expect(recruitmentGateHint('stale')).toContain('更新這筆');
    expect(recruitmentGateHint('stale')).toContain('確認資料仍正確');
    expect(recruitmentGateHint('ok')).toBeNull();
  });
});
