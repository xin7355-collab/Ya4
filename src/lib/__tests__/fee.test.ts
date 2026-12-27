import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import {
  FEE_UNIT_LABEL,
  RENT_UNIT_LABEL,
  cardFeeDisplay,
  currentRent,
  describeDailyEstimate,
  formatComponentAmount,
  formatDailyEstimate,
  formatPctRange,
  formatRawRent,
  formatRentShort,
  formatThousands,
  formatTwdRange,
  isFeeGoodsLimited,
  perOperatingDay,
  planHasCommission,
  planNote,
  planRestrictions,
  planUtilities,
  publicFeePlans,
  sharedPlanNote,
  summarizeFeePlan,
  utilityDisplay,
  utilityState,
} from '@/lib/fee';
import { WEEKS_PER_MONTH } from '@/lib/schedule';
import type { FeeUnit, GoodsScope, Recurrence, StallFeeComponent } from '@/types/domain';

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

  // 正式資料 1,153 個公開場地有 1,071 個沒有攤位費方案（2026-12-25）：以前全部寫「攤位費見詳情」，點進去卻什麼都沒有
  it('沒有任何方案 →「尚無攤位費資料」，不叫攤販點進去看；有方案但沒有數字可寫 → 照舊「見詳情」', () => {
    expect(cardFeeDisplay({ hasFeePlan: false })).toEqual({
      lines: [],
      goodsNote: null,
      estimateNote: null,
      commissionNote: null,
      fallback: '尚無攤位費資料',
    });
    // 只收管理費、只有抽成：沒有租金，但場地頁有方案可看
    expect(cardFeeDisplay({ hasFeePlan: true }).fallback).toBe('攤位費見詳情');
  });

  it('不知道有沒有方案（這版之前存在手機裡的快取、還沒更新的資料庫）→ 照舊「見詳情」，不說沒有', () => {
    expect(cardFeeDisplay({}).fallback).toBe('攤位費見詳情');
    expect(cardFeeDisplay({ hasFeePlan: null }).fallback).toBe('攤位費見詳情');
    expect(cardFeeDisplay({ hasFeePlan: undefined }).fallback).toBe('攤位費見詳情');
  });

  it('寫得出金額就只寫金額：有沒有方案都不加這句', () => {
    for (const hasFeePlan of [true, false, null]) {
      expect(cardFeeDisplay({ dailyFeeMin: 600, dailyFeeMax: 600, hasFeePlan }).fallback).toBeNull();
      expect(cardFeeDisplay({ rentMin: 600, rentMax: 600, rentUnit: 'per_month', hasFeePlan }).fallback).toBeNull();
    }
  });

  // 正式資料 108 個有現行攤位費的公開場地裡 25 個只查得到某種攤位的價錢（2026-12-26）：彰化市的市場只有豬肉攤，
  // 卡片只寫「月租 NT$2,000–6,000」，賣別的東西的攤販會以為自己也是這個價錢
  it('方案全部限定品項 → 金額旁邊寫「只適用部分品項」；兩種金額都一樣', () => {
    const rent = cardFeeDisplay({ rentMin: 2000, rentMax: 6000, rentUnit: 'per_month', feeGoodsLimited: true });
    expect(rent.goodsNote).toBe('只適用部分品項');
    // 只多這一句，金額照舊
    expect(rent.lines.map((l) => l.text)).toEqual(['月租 NT$2,000–6,000']);
    expect(cardFeeDisplay({ dailyFeeMin: 400, dailyFeeMax: 600, feeGoodsLimited: true }).goodsNote).toBe('只適用部分品項');
  });

  it('有不限品項的方案、或不知道（舊快取、還沒更新的資料庫）→ 不寫；沒有金額可寫時也不寫', () => {
    for (const feeGoodsLimited of [false, null, undefined]) {
      expect(cardFeeDisplay({ rentMin: 600, rentMax: 600, rentUnit: 'per_month', feeGoodsLimited }).goodsNote).toBeNull();
    }
    // 「攤位費見詳情」後面接「只適用部分品項」會讀不懂：點進去每個方案都寫了品項
    expect(cardFeeDisplay({ hasFeePlan: true, feeGoodsLimited: true })).toMatchObject({ fallback: '攤位費見詳情', goodsNote: null });
  });
});

describe('isFeeGoodsLimited（與 DB 的 fee_goods_limited 同一條線）', () => {
  const TODAY = '2026-12-03';
  const p = (goodsScope: GoodsScope, validFrom: string | null = null, validUntil: string | null = null) => ({
    goodsScope,
    validFrom,
    validUntil,
  });

  it('目前有效的方案沒有一個「不限品項」→ true；限的品項不一樣也算', () => {
    expect(isFeeGoodsLimited([p('food')], TODAY)).toBe(true);
    expect(isFeeGoodsLimited([p('food'), p('non_food'), p('drink'), p('other')], TODAY)).toBe(true);
    expect(isFeeGoodsLimited([p('any')], TODAY)).toBe(false);
    expect(isFeeGoodsLimited([p('food'), p('any')], TODAY)).toBe(false);
  });

  it('還沒開始、已經結束的不看；結束日不含（今天結束＝已結束）、今天開始的算', () => {
    expect(isFeeGoodsLimited([p('food'), p('any', '2027-01-01')], TODAY)).toBe(true);
    expect(isFeeGoodsLimited([p('any'), p('food', '2027-01-01')], TODAY)).toBe(false);
    expect(isFeeGoodsLimited([p('food'), p('any', null, TODAY)], TODAY)).toBe(true);
    expect(isFeeGoodsLimited([p('food'), p('any', null, '2026-12-04')], TODAY)).toBe(false);
    expect(isFeeGoodsLimited([p('food'), p('any', TODAY)], TODAY)).toBe(false);
  });

  it('沒有現行方案 → false（不是「只適用部分品項」，是沒有資料）', () => {
    expect(isFeeGoodsLimited([], TODAY)).toBe(false);
    expect(isFeeGoodsLimited([p('food', '2027-01-01')], TODAY)).toBe(false);
    expect(isFeeGoodsLimited([p('food', '2025-01-01', '2026-01-01')], TODAY)).toBe(false);
  });
});

describe('currentRent（與 DB v_venue_cards 的 rent_min／rent_max／rent_unit 同一個算法）', () => {
  const TODAY = '2026-12-03';
  const rent = (amountMin: number | null, unit: FeeUnit = 'per_month', amountMax: number | null = null) =>
    comp({ component: 'rent', unit, amountMin, amountMax });
  const plan = (components: StallFeeComponent[], validFrom: string | null = null, validUntil: string | null = null) => ({
    components,
    validFrom,
    validUntil,
  });

  it('好幾個方案：寫最低到最高，不是只拿其中一個', () => {
    // 北斗鎮公有零售市場：一樓兩種、二樓店鋪一種
    const plans = [plan([rent(1100)]), plan([rent(1700)]), plan([rent(3840)])];
    expect(currentRent(plans, TODAY)).toEqual({ rentMin: 1100, rentMax: 3840, rentUnit: 'per_month' });
    expect(currentRent([...plans].reverse(), TODAY)).toEqual({ rentMin: 1100, rentMax: 3840, rentUnit: 'per_month' });
  });

  it('方案自己就是一個範圍；沒寫最高的當作同一個數字', () => {
    expect(currentRent([plan([rent(500, 'per_month', 2000)])], TODAY)).toMatchObject({ rentMin: 500, rentMax: 2000 });
    expect(currentRent([plan([rent(600)])], TODAY)).toMatchObject({ rentMin: 600, rentMax: 600 });
    expect(currentRent([plan([rent(500, 'per_month', 900)]), plan([rent(1200)])], TODAY)).toMatchObject({ rentMin: 500, rentMax: 1200 });
  });

  it('單位不一樣：用最多方案用的那一種；一樣多時照資料庫的順序。一個方案裡同一種單位寫兩筆，只算一個方案', () => {
    const monthly = plan([rent(2000)]);
    const daily = plan([rent(300, 'per_calendar_day')]);
    expect(currentRent([monthly, daily, daily], TODAY)).toEqual({ rentMin: 300, rentMax: 300, rentUnit: 'per_calendar_day' });
    expect(currentRent([monthly, monthly, daily], TODAY).rentUnit).toBe('per_month');
    expect(currentRent([monthly, daily], TODAY).rentUnit).toBe('per_calendar_day');
    const twice = plan([rent(2000), rent(2500)]);
    expect(currentRent([twice, daily], TODAY).rentUnit).toBe('per_calendar_day');
  });

  it('還沒開始、已經結束的不看；沒有現行的租金就沒有（不拿舊的價錢來寫）', () => {
    const none = { rentMin: null, rentMax: null, rentUnit: null };
    const [past, future] = [plan([rent(900)], '2025-01-01', TODAY), plan([rent(1500)], '2027-01-01')];
    expect(currentRent([past, plan([rent(1000)], TODAY), future], TODAY)).toMatchObject({ rentMin: 1000, rentMax: 1000 });
    expect(currentRent([past, future], TODAY)).toEqual(none);
    expect(currentRent([], TODAY)).toEqual(none);
    // 只有清潔費、或租金只寫了百分比：沒有金額可寫
    const cleaning = comp({ component: 'cleaning', unit: 'per_month', amountMin: 100, amountMax: 100 });
    expect(currentRent([plan([cleaning]), plan([rent(null)])], TODAY)).toEqual(none);
  });

  it('單位的順序和資料庫的 enum 一樣（順序不同，兩種單位一樣多時就會挑到不同的）', () => {
    const migration = join(__dirname, '../../../supabase/migrations/20261130000006_fees_recruitments.sql');
    const [, body] = /create type public\.fee_unit as enum \(([^)]*)\)/.exec(readFileSync(migration, 'utf8'))!;
    expect(Object.keys(FEE_UNIT_LABEL)).toEqual(body.match(/'([a-z_]+)'/g)!.map((unit) => unit.slice(1, -1)));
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

  // 改期望值（2026-11-30）：創辦人核准保守規則——租金無法換算每營業日時估算為 null，不再只用清潔費估成 50–50
  // （migration 20261201000002_fee_estimate_rule 同步修改 DB；共用案例 fixtures/fee_cases.json「ADV-03 情境 B」）。
  it('情境 B：按檔租金＋清潔 50／營業日（每週二四六）→ null（不只用清潔費估算），說明租金按檔無法換算', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_event', amountMin: 1500, amountMax: 1500 }),
          comp({ component: 'cleaning', unit: 'per_operating_day', amountMin: 50, amountMax: 50 }),
        ],
      },
      [{ kind: 'weekly', byday: [2, 4, 6] }],
    );
    expect(s.dailyEstimate).toBeNull();
    expect(s.estimateBlocked).toBe('rent_not_convertible');
    expect(s.assumptions.join()).toContain('租金按檔');
    expect(s.assumptions.join()).toContain('無法換算每營業日');
  });

  // has_commission 的定義（2026-11-30 對齊 DB）：component = commission 且以百分比計價
  it('has_commission：百分比計價的 commission 才算（與 find_venues、v_stall_fee_plan_summary 相同）', () => {
    expect(
      planHasCommission({ components: [comp({ component: 'commission', unit: 'per_month', pctMin: 5, pctMax: 8 })] }),
    ).toBe(true);
    // 管理費以營業額百分比計：畫面仍另列「營業額 x%」，但 DB 的 has_commission 為 false
    expect(
      planHasCommission({ components: [comp({ component: 'management', unit: 'per_month', pctMin: 3, pctMax: 3 })] }),
    ).toBe(false);
    // 金額計價的 commission（不是依營收）不算
    expect(
      planHasCommission({ components: [comp({ component: 'commission', unit: 'per_event', amountMin: 500, amountMax: 500 })] }),
    ).toBe(false);
  });
});

/**
 * 保守規則的畫面文案（2026-11-30 創辦人核准）：租金無法換算時，不只寫「無法估算」，
 * 要列出原始租金與單位（例：「按檔 NT$9,000／檔」）並說明「無法換算每營業日」。
 */
describe('租金無法換算每營業日的畫面文字', () => {
  const weekendOnly: Recurrence[] = [{ kind: 'weekly', byday: [6, 7] }];

  it('formatRawRent：時間單位用名稱（月租），非時間單位在金額後面加上單位', () => {
    expect(formatRawRent(6000, 9000, 'per_month')).toBe('月租 NT$6,000–9,000');
    expect(formatRawRent(9000, 9000, 'per_event')).toBe('按檔 NT$9,000／檔');
    expect(formatRawRent(50, 50, 'per_lamp')).toBe('按燈 NT$50／燈');
    expect(formatRawRent(5, 5, 'per_kwh')).toBe('按度 NT$5／度');
    expect(formatRawRent(20000, 20000, 'one_time')).toBe('一次性 NT$20,000');
    expect(formatRawRent(500, null, null)).toBe('租金 NT$500 起');
  });

  it('詳情頁：按檔租金 → 大字「無法換算每營業日」＋「租金：按檔 NT$9,000／檔」', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_event', amountMin: 9000, amountMax: 9000 }),
          comp({ component: 'cleaning', unit: 'per_operating_day', amountMin: 50, amountMax: 50 }),
        ],
      },
      weekendOnly,
    );
    expect(describeDailyEstimate(s)).toEqual({ headline: '無法換算每營業日', rentLine: '租金：按檔 NT$9,000／檔' });
    expect(s.unconvertibleRent.map((c) => c.unit)).toEqual(['per_event']);
    expect(s.assumptions[0]).toBe('租金按檔計價，無法換算每營業日，請以租金原始金額評估成本。');
    // 清潔費仍列在定期費用裡（只是不拿來湊估算）
    expect(s.otherComponents.map((c) => c.component)).toEqual(['cleaning']);
  });

  it('詳情頁：多筆無法換算的租金全部列出；按營業額比例的租金顯示百分比', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'per_event', amountMin: 3000, amountMax: 3000 }),
          comp({ component: 'rent', unit: 'per_month', pctMin: 10, pctMax: 10 }),
        ],
      },
      weekendOnly,
    );
    expect(describeDailyEstimate(s)).toEqual({ headline: '無法換算每營業日', rentLine: '租金：按檔 NT$3,000／檔；營業額 10%' });
    // 按營業額比例的租金只列在租金，不重複列進「抽成（另列）」群組，也不算 has_commission
    expect(s.commissions).toEqual([]);
    expect(planHasCommission({ components: s.rentComponents })).toBe(false);
  });

  it('一次性租金只列在租金，不重複列進「一次性費用」；報名費照列', () => {
    const s = summarizeFeePlan(
      {
        components: [
          comp({ component: 'rent', unit: 'one_time', amountMin: 20000, amountMax: 20000 }),
          comp({ component: 'application', unit: 'one_time', amountMin: 200, amountMax: 200 }),
        ],
      },
      weekendOnly,
    );
    expect(s.rentComponents.map((c) => c.unit)).toEqual(['one_time']);
    expect(s.oneTimeFees.map((c) => c.component)).toEqual(['application']);
    expect(describeDailyEstimate(s)).toEqual({ headline: '無法換算每營業日', rentLine: '租金：一次性 NT$20,000' });
  });

  it('多筆無法換算的租金：說明依固定優先序（按檔優先於一次性），與資料順序無關', () => {
    const a = comp({ component: 'rent', unit: 'one_time', amountMin: 20000, amountMax: 20000 });
    const b = comp({ component: 'rent', unit: 'per_event', amountMin: 1500, amountMax: 1500 });
    for (const components of [[a, b], [b, a]]) {
      expect(summarizeFeePlan({ components }, weekendOnly).assumptions[0]).toBe(
        '租金按檔計價，無法換算每營業日，請以租金原始金額評估成本。',
      );
    }
  });

  it('App 還不認得的單位（DB 日後新增）：顯示「租金 NT$x」，不出現 undefined', () => {
    const unknownUnit = 'per_season' as unknown as FeeUnit;
    expect(formatRawRent(800, 800, unknownUnit)).toBe('租金 NT$800');
    const d = cardFeeDisplay({ rentMin: 800, rentMax: 800, rentUnit: unknownUnit });
    expect(d.lines[0]).toEqual({ kind: 'rent', text: '租金 NT$800', spoken: '租金 800 元' });
    // 不認得的單位也不能換算：保守地說明無法換算
    expect(d.estimateNote).toBe('無法換算每營業日');
  });

  it('詳情頁：其他原因無法估算 → 「無法估算」、沒有租金列；可估算 → 「約 NT$x／營業日」', () => {
    const irregular = summarizeFeePlan(
      { components: [comp({ component: 'rent', unit: 'per_month', amountMin: 3000, amountMax: 3000 })] },
      [{ kind: 'irregular' }],
    );
    expect(irregular.estimateBlocked).toBe('operating_days_unknown');
    expect(describeDailyEstimate(irregular)).toEqual({ headline: '無法估算', rentLine: null });

    const depositOnly = summarizeFeePlan(
      { components: [comp({ component: 'deposit', unit: 'one_time', amountMin: 10000, amountMax: 10000 })] },
      weekendOnly,
    );
    expect(depositOnly.estimateBlocked).toBe('no_recurring_fee');
    expect(depositOnly.assumptions.join()).toContain('沒有可換算成每營業日的定期費用');
    expect(describeDailyEstimate(depositOnly)).toEqual({ headline: '無法估算', rentLine: null });

    const daily = summarizeFeePlan(
      { components: [comp({ component: 'rent', unit: 'per_operating_day', amountMin: 800, amountMax: 800 })] },
      weekendOnly,
    );
    expect(daily.estimateBlocked).toBeNull();
    expect(daily.unconvertibleRent).toEqual([]);
    expect(describeDailyEstimate(daily)).toEqual({ headline: '約 NT$800／營業日', rentLine: null });
  });

  it('卡片：按檔租金顯示「按檔 NT$9,000／檔」與「無法換算每營業日」；VoiceOver 唸「每檔租金」', () => {
    const d = cardFeeDisplay({ rentMin: 9000, rentMax: 9000, rentUnit: 'per_event' });
    expect(d.lines).toEqual([{ kind: 'rent', text: '按檔 NT$9,000／檔', spoken: '每檔租金 9000 元' }]);
    expect(d.estimateNote).toBe('無法換算每營業日');
    expect(d.fallback).toBeNull();
    expect(cardFeeDisplay({ rentMin: 50, rentMax: 50, rentUnit: 'per_lamp' }).estimateNote).toBe('無法換算每營業日');
    expect(cardFeeDisplay({ rentMin: 20000, rentMax: 20000, rentUnit: 'one_time' }).estimateNote).toBe('無法換算每營業日');
  });

  it('卡片：時間單位的租金、已有估算、或沒有租金時，不顯示「無法換算每營業日」', () => {
    expect(cardFeeDisplay({ rentMin: 6000, rentMax: 9000, rentUnit: 'per_month' }).estimateNote).toBeNull();
    expect(
      cardFeeDisplay({ dailyFeeMin: 300, dailyFeeMax: 700, rentMin: 9000, rentMax: 9000, rentUnit: 'per_event' }).estimateNote,
    ).toBeNull();
    expect(cardFeeDisplay({ rentMin: 500, rentMax: 500, rentUnit: null }).estimateNote).toBeNull();
    expect(cardFeeDisplay({}).estimateNote).toBeNull();
  });
});

describe('有沒有電、有沒有水、限制（SPEC_V1 §4.1：不知道不能顯示成「無」）', () => {
  it('三態：只有 true／false 算知道', () => {
    expect(utilityState(true)).toBe('yes');
    expect(utilityState(false)).toBe('no');
    expect(utilityState(null)).toBe('unknown');
    expect(utilityState(undefined)).toBe('unknown');
  });

  it('畫面文字：有電／無電／未提供資料，水同理', () => {
    expect(utilityDisplay('power', true).label).toBe('有電');
    expect(utilityDisplay('power', false).label).toBe('無電');
    expect(utilityDisplay('power', null).label).toBe('電：未提供資料');
    expect(utilityDisplay('water', true).label).toBe('有水');
    expect(utilityDisplay('water', false).label).toBe('無水');
    expect(utilityDisplay('water', null).label).toBe('水：未提供資料');
  });

  it('未知的文字裡沒有「無」，也不會被當成沒有', () => {
    for (const kind of ['power', 'water'] as const) {
      const d = utilityDisplay(kind, null);
      expect(d.state).toBe('unknown');
      expect(d.label).not.toMatch(/無|沒有/);
      expect(d.label).toContain('未提供資料');
    }
  });

  it('方案的兩項固定先電後水', () => {
    const [power, water] = planUtilities({ powerAvailable: false, waterAvailable: null });
    expect(power).toEqual({ kind: 'power', state: 'no', label: '無電' });
    expect(water).toEqual({ kind: 'water', state: 'unknown', label: '水：未提供資料' });
  });

  it('限制：去前後空白，空字串或只有空白當成沒有', () => {
    expect(planRestrictions({ restrictions: '  不可用明火 ' })).toBe('不可用明火');
    expect(planRestrictions({ restrictions: '' })).toBeNull();
    expect(planRestrictions({ restrictions: '   ' })).toBeNull();
    expect(planRestrictions({ restrictions: null })).toBeNull();
  });
});

describe('方案備註（給攤販看的公開說明）', () => {
  const noted = (note: string | null) => ({ note });

  it('去前後空白，空字串或只有空白當成沒有', () => {
    expect(planNote(noted('  設籍新北市的成年市民可以申請 '))).toBe('設籍新北市的成年市民可以申請');
    expect(planNote(noted(''))).toBeNull();
    expect(planNote(noted(' \n '))).toBeNull();
    expect(planNote(noted(null))).toBeNull();
  });

  it('兩個以上的方案備註一字不差（前後空白不算）才合併成一段', () => {
    expect(sharedPlanNote([noted('全鄉標準'), noted(' 全鄉標準 '), noted('全鄉標準')])).toBe('全鄉標準');
  });

  it('有一個不同、或有一個沒寫，就各寫各的：不能把一個方案的條件說成全部適用', () => {
    expect(sharedPlanNote([noted('固定攤位另計'), noted('臨時攤位免收')])).toBeNull();
    expect(sharedPlanNote([noted('全鄉標準'), noted(null)])).toBeNull();
    expect(sharedPlanNote([noted(null), noted('全鄉標準')])).toBeNull();
  });

  it('只有一個方案寫在自己的卡片裡；都沒寫、沒有方案就沒有', () => {
    expect(sharedPlanNote([noted('全鄉標準')])).toBeNull();
    expect(sharedPlanNote([noted(null), noted('  ')])).toBeNull();
    expect(sharedPlanNote([])).toBeNull();
  });
});

describe('publicFeePlans（公開場地頁：只顯示目前有效與未來生效的方案）', () => {
  const TODAY = '2026-12-03';
  const p = (id: string, validFrom: string | null, validUntil: string | null) => ({
    id,
    validFrom,
    validUntil,
    verifiedAt: '2026-11-20T10:00:00+08:00' as string | null,
    observedAt: null as string | null,
  });

  it('已結束的不顯示（結束日不含：到今天為止＝已結束）；現行在前、未來依開始日由近到遠', () => {
    const rows = publicFeePlans(
      [
        p('old', '2026-01-01', '2026-06-01'),
        p('far', '2027-06-01', null),
        p('cur', '2026-06-01', '2027-01-01'),
        p('endsToday', '2026-01-01', '2026-12-03'),
        p('next', '2027-01-01', '2027-06-01'),
        p('legacy', null, null),
      ],
      TODAY,
    );
    expect(rows.map((r) => [r.plan.id, r.upcoming, r.periodText])).toEqual([
      ['cur', false, '2026/06/01 至 2026/12/31'],
      ['legacy', false, null],
      ['next', true, '自 2027/01/01 起調整'],
      ['far', true, '自 2027/06/01 起調整'],
    ]);
  });

  it('今天開始的算目前有效；今天是最後一天（明天結束）也還顯示', () => {
    const rows = publicFeePlans([p('starts', '2026-12-03', null), p('last', null, '2026-12-04')], TODAY);
    expect(rows.map((r) => [r.plan.id, r.upcoming, r.periodText])).toEqual([
      ['starts', false, '2026/12/03 起適用'],
      ['last', false, '至 2026/12/03'],
    ]);
  });

  it('同一天開始的未來方案保持原本順序；空清單', () => {
    const rows = publicFeePlans([p('b', '2027-01-01', null), p('a', '2027-01-01', null)], TODAY);
    expect(rows.map((r) => r.plan.id)).toEqual(['b', 'a']);
    expect(publicFeePlans([], TODAY)).toEqual([]);
  });

  it('全部都已結束 → 空清單（畫面顯示「尚無攤位費資料」）', () => {
    expect(publicFeePlans([p('x', '2025-01-01', '2026-01-01')], TODAY)).toEqual([]);
  });

  it('沒有人確認過、也沒寫哪天看到的（匯入、寫入包）：開始日只是登錄那天，不寫成「起適用」', () => {
    const recorded = (id: string, from: string | null, until: string | null) => ({ ...p(id, from, until), verifiedAt: null });
    const rows = publicFeePlans(
      [
        recorded('import', '2026-12-01', null),
        // 之後有人改價：匯入的那個方案有了結束日。開始日還是登錄那天，照樣不寫
        recorded('replaced', '2026-12-01', '2027-01-01'),
        recorded('noDates', null, null),
        // 有人寫了哪一天在現場看到這個價錢：不只是登錄
        { ...recorded('observed', '2026-12-01', null), observedAt: '2026-11-18' },
        p('confirmed', '2026-12-01', null),
      ],
      TODAY,
    );
    expect(rows.map((r) => [r.plan.id, r.upcoming, r.periodText])).toEqual([
      ['import', false, '2026/12/01 登錄'],
      ['replaced', false, '至 2026/12/31'],
      ['noDates', false, null],
      ['observed', false, '2026/12/01 起適用'],
      ['confirmed', false, '2026/12/01 起適用'],
    ]);
  });
});
