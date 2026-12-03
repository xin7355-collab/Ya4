/**
 * 場地管理頁的攤位費清單：排序（目前有效 → 未來 → 已結束）、徽章、適用期間、費用摘要、有電水文字、幾天前確認、
 * 能不能在 App 修改。
 */
import { describe, expect, it } from '@jest/globals';

import { FEE_SUMMARY_MAX_ITEMS, feeSummaryText, managedFeePlanRows } from '@/lib/adminFeePlans';
import type { StallFeeComponent, StallFeePlan } from '@/types/domain';

const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

function comp(patch: Partial<StallFeeComponent> = {}): StallFeeComponent {
  return {
    id: 'c',
    component: 'rent',
    amountMin: 3000,
    amountMax: 3000,
    pctMin: null,
    pctMax: null,
    unit: 'per_month',
    refundable: false,
    note: null,
    ...patch,
  };
}

function plan(patch: Partial<StallFeePlan> = {}): StallFeePlan {
  return {
    id: 'p',
    venueId: 'v',
    planLabel: '一般攤位',
    locationTier: 'standard',
    goodsScope: 'any',
    stallWidthM: null,
    stallDepthM: null,
    sizeNote: null,
    validFrom: '2026-11-01',
    validUntil: null,
    observedAt: null,
    verifiedAt: ago(3 * DAY),
    verificationLevel: 'staff_verified',
    source: null,
    note: null,
    powerAvailable: null,
    waterAvailable: null,
    restrictions: null,
    components: [comp()],
    version: 1,
    ...patch,
  };
}

describe('feeSummaryText', () => {
  it('列出費用項目（跟公開頁同一套金額寫法）', () => {
    expect(
      feeSummaryText(
        plan({
          components: [
            comp(),
            comp({ id: 'c2', component: 'commission', amountMin: null, amountMax: null, pctMin: 5, pctMax: 8 }),
          ],
        }),
      ),
    ).toBe('攤位租金 NT$3,000／月、營業額抽成 營業額 5–8%');
  });

  it(`超過 ${FEE_SUMMARY_MAX_ITEMS} 項只列前 ${FEE_SUMMARY_MAX_ITEMS} 項，後面寫總數`, () => {
    const many = ['rent', 'management', 'cleaning', 'deposit', 'electricity'].map((k, i) =>
      comp({ id: `c${i}`, component: k as StallFeeComponent['component'], amountMin: 100, amountMax: 100 }),
    );
    const text = feeSummaryText(plan({ components: many }));
    expect(text).toBe('攤位租金 NT$100／月、管理費 NT$100／月、清潔費 NT$100／月 等 5 項');
  });

  it('沒有費用項目', () => {
    expect(feeSummaryText(plan({ components: [] }))).toBe('沒有費用項目');
  });
});

describe('managedFeePlanRows', () => {
  it('排序：目前有效 → 未來才開始 → 已結束（同組保持原順序）', () => {
    const rows = managedFeePlanRows(
      [
        plan({ id: 'ended', validFrom: '2026-01-01', validUntil: '2026-12-03' }),
        plan({ id: 'cur1' }),
        plan({ id: 'future', validFrom: '2026-12-20' }),
        plan({ id: 'cur2', validFrom: null }),
      ],
      NOW,
    );
    expect(rows.map((r) => r.id)).toEqual(['cur1', 'cur2', 'future', 'ended']);
    expect(rows.map((r) => r.badge)).toEqual([
      null,
      null,
      { kind: 'future', label: '還沒開始' },
      { kind: 'ended', label: '已結束' },
    ]);
    // 日期寫在適用期間（結束日不含，顯示到前一天）；徽章只講狀態
    expect(rows.map((r) => r.period)).toEqual([
      '適用期間：2026/11/01 起',
      '適用期間：沒有限定',
      '適用期間：2026/12/20 起',
      '適用期間：2026/01/01 至 2026/12/02',
    ]);
  });

  it('今天開始的方案算目前有效；到今天為止（不含）的算已結束', () => {
    const [today] = managedFeePlanRows([plan({ validFrom: '2026-12-03' })], NOW);
    expect(today?.badge).toBeNull();
    const [ended] = managedFeePlanRows([plan({ validUntil: '2026-12-03' })], NOW);
    expect(ended?.badge?.kind).toBe('ended');
  });

  it('內容：品項、尺寸、有電水（不知道不寫成「無」）、限制', () => {
    const [r] = managedFeePlanRows(
      [
        plan({
          goodsScope: 'food',
          stallWidthM: 2.5,
          stallDepthM: 1.8,
          sizeNote: '含騎樓',
          powerAvailable: true,
          waterAvailable: null,
          restrictions: ' 不可用明火 ',
        }),
      ],
      NOW,
    );
    expect(r).toMatchObject({
      title: '一般攤位',
      meta: '食品攤・2.5×1.8 公尺・含騎樓',
      fees: '攤位租金 NT$3,000／月',
      utilities: '有電・水：未提供資料',
      restrictions: '不可用明火',
      verified: '3 天前確認',
      stale: false,
    });
  });

  it('超過 30 天沒確認：目前有效的要更新；已結束的不用（不加「要更新」、不用警告色）', () => {
    const rows = managedFeePlanRows(
      [
        plan({ id: 'cur', verifiedAt: ago(45 * DAY) }),
        plan({ id: 'ended', validUntil: '2026-11-01', verifiedAt: ago(200 * DAY) }),
        plan({ id: 'future', validFrom: '2027-01-01', verifiedAt: ago(40 * DAY) }),
      ],
      NOW,
    );
    expect(rows.map((r) => [r.id, r.verified, r.stale])).toEqual([
      ['cur', '45 天前確認（要更新）', true],
      ['future', '40 天前確認（要更新）', true],
      ['ended', '200 天前確認', false],
    ]);
  });

  it('沒有確認時間＝要更新', () => {
    const [r] = managedFeePlanRows([plan({ verifiedAt: null })], NOW);
    expect(r).toMatchObject({ verified: '沒有確認時間', stale: true });
  });

  it('修改：現行與未來的可以改；已結束的不給改也不解釋；表單表達不了的寫原因', () => {
    const pctRent = comp({ amountMin: null, amountMax: null, pctMin: 10, pctMax: 10 });
    const rows = managedFeePlanRows(
      [
        plan({ id: 'cur' }),
        plan({ id: 'future', validFrom: '2027-01-01' }),
        plan({ id: 'odd', components: [pctRent] }),
        plan({ id: 'ended', validUntil: '2026-11-01', components: [pctRent] }),
      ],
      NOW,
    );
    expect(rows.map((r) => [r.id, r.editable, r.editNote])).toEqual([
      ['cur', true, null],
      ['odd', false, '「攤位租金」按營業額比例計價，App 的表單還不能修改這種寫法；要修改請 Claude 處理。'],
      ['future', true, null],
      ['ended', false, null],
    ]);
  });

  it('空清單', () => {
    expect(managedFeePlanRows([], NOW)).toEqual([]);
  });
});
