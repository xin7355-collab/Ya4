import { describe, expect, it } from '@jest/globals';

import {
  RENT_UNIT_LABEL,
  cardFeeDisplay,
  formatComponentAmount,
  formatDailyEstimate,
  formatPctRange,
  formatRentShort,
  formatThousands,
  formatTwdRange,
  perOperatingDay,
  planHasCommission,
  summarizeFeePlan,
} from '@/lib/fee';
import { WEEKS_PER_MONTH } from '@/lib/schedule';
import type { StallFeeComponent } from '@/types/domain';

let n = 0;
function comp(p: Partial<StallFeeComponent> & Pick<StallFeeComponent, 'component' | 'unit'>): StallFeeComponent {
  n += 1;
  return { id: `c${n}`, amountMin: null, amountMax: null, pctMin: null, pctMax: null, refundable: false, note: null, ...p };
}

describe('金額格式', () => {
  it('千分位與區間', () => {
    expect(formatThousands(1200)).toBe('1,200');
    expect(formatThousands(1234567)).toBe('1,234,567');
    expect(formatTwdRange(800, 1200)).toBe('NT$800–1,200');
    expect(formatTwdRange(500, 500)).toBe('NT$500');
    expect(formatTwdRange(800, null)).toBe('NT$800 起');
    expect(formatTwdRange(null, 1200)).toBe('最高 NT$1,200');
    expect(formatTwdRange(null, null)).toBe('未提供');
  });

  it('組成項目＋單位：「NT$800–1,200／日」', () => {
    expect(formatComponentAmount(comp({ component: 'rent', unit: 'per_operating_day', amountMin: 800, amountMax: 1200 }))).toBe(
      'NT$800–1,200／日',
    );
    expect(formatComponentAmount(comp({ component: 'rent', unit: 'per_month', amountMin: 4500, amountMax: 6000 }))).toBe(
      'NT$4,500–6,000／月',
    );
    expect(formatComponentAmount(comp({ component: 'electricity', unit: 'per_lamp', amountMin: 50, amountMax: 50 }))).toBe('NT$50／燈');
    expect(formatComponentAmount(comp({ component: 'deposit', unit: 'one_time', amountMin: 10000, amountMax: 10000 }))).toBe(
      'NT$10,000（一次）',
    );
    expect(formatComponentAmount(comp({ component: 'commission', unit: 'per_month', pctMin: 5, pctMax: 8 }))).toBe('營業額 5–8%');
    expect(formatPctRange(10, 10)).toBe('10%');
    expect(formatRentShort(800, 1200, 'per_operating_day')).toBe('NT$800–1,200／日');
    expect(formatRentShort(null, null, null)).toBeNull();
  });
});

describe('perOperatingDay', () => {
  it('依單位換算', () => {
    expect(perOperatingDay(600, 'per_operating_day', null)).toBe(600);
    expect(perOperatingDay(3000, 'per_month', 20)).toBe(150);
    expect(perOperatingDay(9000, 'per_quarter', 25)).toBe(120);
    expect(perOperatingDay(1200, 'per_week', WEEKS_PER_MONTH * 6)).toBeCloseTo(200);
    expect(perOperatingDay(300, 'per_calendar_day', 365.25 / 12)).toBeCloseTo(300);
    expect(perOperatingDay(3000, 'per_month', null)).toBeNull();
    expect(perOperatingDay(1500, 'per_event', 10)).toBeNull();
  });
});

describe('summarizeFeePlan', () => {
  it('月租換算每營業日並附假設；押金、抽成另列；電費不列入', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_month', amountMin: 4500, amountMax: 6000 }),
          comp({ component: 'management', unit: 'per_month', amountMin: 500, amountMax: 500 }),
          comp({ component: 'electricity', unit: 'per_lamp', amountMin: 30, amountMax: 30 }),
          comp({ component: 'deposit', unit: 'one_time', amountMin: 10000, amountMax: 10000, refundable: true }),
          comp({ component: 'commission', unit: 'per_month', pctMin: 5, pctMax: 8 }),
        ],
      },
      [{ kind: 'daily', exceptByday: [1] }], // 每月約 26.09 個營業日
    );
    expect(s.rentText).toBe('NT$4,500–6,000／月');
    expect(s.deposits).toHaveLength(1);
    expect(s.commissions).toHaveLength(1);
    expect(s.otherComponents.map((c) => c.component)).toEqual(['management', 'electricity']);
    // (4500+500)/26.0893 ≈ 191.6 → 192；(6000+500)/26.0893 ≈ 249.1 → 249（與 DB 估算相同）
    expect(s.dailyEstimate).toEqual({ min: 192, max: 249 });
    expect(formatDailyEstimate(s.dailyEstimate)).toBe('約 NT$192–249／營業日');
    expect(s.assumptions[0]).toContain('每月約 26.1 個營業日');
    expect(s.assumptions.join()).toContain('電費');
    expect(s.assumptions.join()).toContain('押金');
    expect(s.assumptions.join()).toContain('抽成');
  });

  it('日租不需要營業日假設', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_operating_day', amountMin: 800, amountMax: 1200 }),
          comp({ component: 'cleaning', unit: 'per_operating_day', amountMin: 100, amountMax: 100 }),
        ],
      },
      [{ kind: 'irregular' }],
    );
    expect(s.dailyEstimate).toEqual({ min: 900, max: 1300 });
    expect(s.assumptions.join()).not.toContain('營業日估算');
  });

  it('月租電費（時間單位）列入估算；按燈電費不列入', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_operating_day', amountMin: 500, amountMax: 500 }),
          comp({ component: 'electricity', unit: 'per_operating_day', amountMin: 50, amountMax: 50 }),
          comp({ component: 'electricity', unit: 'per_lamp', amountMin: 30, amountMax: 30 }),
        ],
      },
      [{ kind: 'daily' }],
    );
    expect(s.dailyEstimate).toEqual({ min: 550, max: 550 });
  });

  it('營業日無法推算時，月租無法估算', () => {
    const s = summarizeFeePlan(
      { components: [comp({ component: 'rent', unit: 'per_month', amountMin: 3000, amountMax: 3000 })] },
      [{ kind: 'irregular' }],
    );
    expect(s.dailyEstimate).toBeNull();
    expect(formatDailyEstimate(s.dailyEstimate)).toBe('無法估算');
    expect(s.assumptions[0]).toContain('營業日不固定');
  });

  it('按檔計費無法換算', () => {
    const s = summarizeFeePlan(
      { components: [comp({ component: 'rent', unit: 'per_event', amountMin: 1500, amountMax: 1500 })] },
      [{ kind: 'lunar_monthly', days: [1, 15] }],
    );
    expect(s.dailyEstimate).toBeNull();
    expect(s.assumptions[0]).toContain('無法換算');
  });

  it('一次性報名費另列', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_operating_day', amountMin: 600, amountMax: 600 }),
          comp({ component: 'application', unit: 'one_time', amountMin: 200, amountMax: 200 }),
        ],
      },
      [{ kind: 'weekly', byday: [6, 7] }],
    );
    expect(s.oneTimeFees.map((c) => c.component)).toEqual(['application']);
    expect(s.dailyEstimate).toEqual({ min: 600, max: 600 });
  });
});

describe('cardFeeDisplay（卡片：原始租金與每營業日估算絕不混用）', () => {
  it('v_venue_cards 原始租金：單位當名稱，例「月租 NT$6,000–9,000」', () => {
    const d = cardFeeDisplay({ rentMin: 6000, rentMax: 9000, rentUnit: 'per_month' });
    expect(d.lines).toEqual([{ kind: 'rent', text: '月租 NT$6,000–9,000', spoken: '月租 6000 到 9000 元' }]);
    expect(d.fallback).toBeNull();
    expect(cardFeeDisplay({ rentMin: 800, rentMax: 1200, rentUnit: 'per_operating_day' }).lines[0].text).toBe(
      '日租 NT$800–1,200',
    );
    expect(cardFeeDisplay({ rentMin: 3000, rentMax: 3000, rentUnit: 'per_quarter' }).lines[0].text).toBe('季租 NT$3,000');
    expect(cardFeeDisplay({ rentMin: 500, rentMax: null, rentUnit: null }).lines[0].text).toBe('租金 NT$500 起');
  });

  it('find_venues 每營業日估算：「約 NT$x／營業日」', () => {
    const d = cardFeeDisplay({ dailyFeeMin: 690, dailyFeeMax: 1035 });
    expect(d.lines).toEqual([
      { kind: 'daily_estimate', text: '約 NT$690–1,035／營業日', spoken: '每營業日約 690 到 1035 元（估算）' },
    ]);
  });

  it('同樣的數字，原始租金與估算的文字也不同', () => {
    const rent = cardFeeDisplay({ rentMin: 800, rentMax: 800, rentUnit: 'per_operating_day' }).lines[0].text;
    const est = cardFeeDisplay({ dailyFeeMin: 800, dailyFeeMax: 800 }).lines[0].text;
    expect(rent).toBe('日租 NT$800');
    expect(est).toBe('約 NT$800／營業日');
    expect(rent).not.toBe(est);
    // 原始租金的文字不出現「營業日」與「約」，避免被讀成估算
    for (const unit of Object.keys(RENT_UNIT_LABEL) as (keyof typeof RENT_UNIT_LABEL)[]) {
      const t = cardFeeDisplay({ rentMin: 100, rentMax: 200, rentUnit: unit }).lines[0].text;
      expect(t).not.toContain('營業日');
      expect(t.startsWith('約')).toBe(false);
    }
  });

  it('兩者都有：估算在前、租金在後，各自標示', () => {
    const d = cardFeeDisplay({ dailyFeeMin: 690, dailyFeeMax: 1035, rentMin: 6000, rentMax: 9000, rentUnit: 'per_month' });
    expect(d.lines.map((l) => l.text)).toEqual(['約 NT$690–1,035／營業日', '月租 NT$6,000–9,000']);
  });

  it('有抽成顯示「另有抽成」；都沒有顯示「攤位費見詳情」', () => {
    expect(cardFeeDisplay({ dailyFeeMin: 600, dailyFeeMax: 600, hasCommission: true }).commissionNote).toBe('另有抽成');
    expect(cardFeeDisplay({ dailyFeeMin: 600, dailyFeeMax: 600, hasCommission: false }).commissionNote).toBeNull();
    const none = cardFeeDisplay({ hasCommission: true });
    expect(none.lines).toEqual([]);
    expect(none.fallback).toBe('攤位費見詳情');
    expect(none.commissionNote).toBe('另有抽成');
  });
});

/**
 * 與 DB public.stall_fee_daily_estimate 一致（ADV-03；DATABASE.md §6.3）。
 * 期望值是對抗式審查在本機 PostGIS 實際執行 SQL 得到的結果。
 */
describe('每營業日估算與 DB 一致（ADV-03）', () => {
  it('情境 A：日租＋清潔（每營業日）＋管理費（月）、營業日推算不出 → null（不默默略過管理費）', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_operating_day', amountMin: 800, amountMax: 1200 }),
          comp({ component: 'cleaning', unit: 'per_operating_day', amountMin: 50, amountMax: 50 }),
          comp({ component: 'management', unit: 'per_month', amountMin: 300, amountMax: 300 }),
        ],
      },
      [{ kind: 'irregular' }],
    );
    expect(s.dailyEstimate).toBeNull();
    expect(s.assumptions.join()).toContain('營業日不固定');
  });

  it('情境 A 變形：沒有租金、只有月繳管理費且營業日不固定 → null 並說明原因', () => {
    const s = summarizeFeePlan(
      { components: [comp({ component: 'management', unit: 'per_month', amountMin: 300, amountMax: 300 })] },
      [{ kind: 'irregular' }],
    );
    expect(s.dailyEstimate).toBeNull();
    expect(s.assumptions.join()).toContain('營業日不固定');
  });

  it('情境 B：按檔租金＋清潔 50／營業日（每週二四六）→ 50–50（按檔租金不計入），並提醒租金未列入', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_event', amountMin: 1500, amountMax: 1500 }),
          comp({ component: 'cleaning', unit: 'per_operating_day', amountMin: 50, amountMax: 50 }),
        ],
      },
      [{ kind: 'weekly', byday: [2, 4, 6] }],
    );
    expect(s.dailyEstimate).toEqual({ min: 50, max: 50 });
    expect(s.assumptions.join()).toContain('租金按檔');
    expect(s.assumptions.join()).toContain('未列入');
  });

  it('has_commission 只看 component = commission（與 find_venues 相同）', () => {
    expect(
      planHasCommission({ components: [comp({ component: 'commission', unit: 'per_month', pctMin: 5, pctMax: 8 })] }),
    ).toBe(true);
    // 管理費以營業額百分比計：畫面仍另列「營業額 x%」，但 DB 的 has_commission 為 false
    expect(
      planHasCommission({ components: [comp({ component: 'management', unit: 'per_month', pctMin: 3, pctMax: 3 })] }),
    ).toBe(false);
  });
});
