import { describe, expect, it } from '@jest/globals';

import {
  FIND_MAX_LIMIT,
  FIND_MAX_RADIUS_KM,
  findVenues,
  normalizeFindFilters,
  normalizePage,
  todayWeekday,
  venueDailyFee,
  type FindVenueSource,
} from '@/lib/findVenues';
import { groupVenuesByArea } from '@/lib/mapMarkers';
import type { Recurrence, StallFeeComponent, StallFeePlan, VenueSession } from '@/types/domain';

/** 2026-11-30（週一）中午 12:00 台灣時間 */
const NOW = new Date('2026-11-30T04:00:00Z');
const TODAY = '2026-11-30';

let n = 0;
const id = () => `v-${String((n += 1)).padStart(3, '0')}`;

const weekly = (...byday: (1 | 2 | 3 | 4 | 5 | 6 | 7)[]): Recurrence => ({ kind: 'weekly', byday });
const daily = (...exceptByday: (1 | 2 | 3 | 4 | 5 | 6 | 7)[]): Recurrence => ({ kind: 'daily', exceptByday });

function ses(
  sessionType: VenueSession['sessionType'],
  recurrence: Recurrence,
  extra: Partial<Pick<VenueSession, 'validFrom' | 'validUntil'>> = {},
): FindVenueSource['sessions'][number] {
  return { sessionType, recurrence, validFrom: null, validUntil: null, ...extra };
}

function fee(
  component: StallFeeComponent['component'],
  amountMin: number | null,
  amountMax: number | null,
  unit: StallFeeComponent['unit'],
  pct?: [number, number],
): StallFeeComponent {
  return {
    id: `c-${(n += 1)}`,
    component,
    amountMin,
    amountMax,
    pctMin: pct?.[0] ?? null,
    pctMax: pct?.[1] ?? null,
    unit,
    refundable: false,
    note: null,
  };
}

function plan(
  components: StallFeeComponent[],
  extra: Partial<Pick<StallFeePlan, 'goodsScope' | 'validFrom' | 'validUntil'>> = {},
): FindVenueSource['feePlans'][number] {
  return { components, goodsScope: 'any', validFrom: '2026-01-01', validUntil: null, ...extra };
}

function venue(over: Partial<FindVenueSource> = {}): FindVenueSource {
  return {
    id: id(),
    shortId: null,
    name: '場地',
    venueKind: 'public_market',
    legalBasis: 'public_market',
    status: 'published',
    isDemo: false,
    districtCode: '66000020',
    districtName: '東區',
    countyCode: '66000',
    countyName: '臺中市',
    countySort: 9,
    lng: 120.7,
    lat: 24.14,
    description: null,
    sessions: [ses('morning_market', daily())],
    feePlans: [plan([fee('rent', 300, 400, 'per_operating_day')])],
    goods: [],
    recruitments: [],
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-20T10:00:00+08:00',
    freshness: 'fresh',
    ...over,
  };
}

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe('預設條件', () => {
  it('只回已發佈；預設排除合法性未查證', () => {
    const rows = findVenues(
      [
        venue({ name: 'A 公有市場' }),
        venue({ name: 'B 未查證', legalBasis: 'unknown' }),
        venue({ name: 'C 草稿', status: 'draft' }),
        venue({ name: 'D 暫停', status: 'temporarily_closed' }),
      ],
      {},
      {},
      NOW,
    );
    expect(names(rows)).toEqual(['A 公有市場']);
  });

  it('includeUnknownLegal 時納入未查證場地', () => {
    const rows = findVenues(
      [venue({ name: 'A' }), venue({ name: 'B', legalBasis: 'unknown' })],
      { includeUnknownLegal: true },
      {},
      NOW,
    );
    expect(names(rows)).toEqual(['A', 'B']);
  });

  it('沒有座標時不算距離；資料一樣多的照名稱（字碼順序）排', () => {
    const rows = findVenues([venue({ name: '夜市' }), venue({ name: '公有市場' }), venue({ name: '中區' })], {}, {}, NOW);
    expect(names(rows)).toEqual(['中區', '公有市場', '夜市'].sort());
    expect(rows.every((r) => r.distanceM === null)).toBe(true);
  });

  it('同名時以 id 穩定排序', () => {
    const a = venue({ id: 'b-id', name: '同名' });
    const b = venue({ id: 'a-id', name: '同名' });
    expect(findVenues([a, b], {}, {}, NOW).map((r) => r.id)).toEqual(['a-id', 'b-id']);
  });
});

describe('星期篩選', () => {
  const sat = venue({ name: '週六市集', sessions: [ses('weekend_fair', weekly(6))] });
  const daily1 = venue({ name: '每天但週一公休', sessions: [ses('morning_market', daily(1))] });
  const lunar = venue({ name: '農曆初一十五', sessions: [ses('temple_fair', { kind: 'lunar_monthly', days: [1, 15] })] });
  const irregular = venue({ name: '不定期', sessions: [ses('other', { kind: 'irregular', note: '另行公告' })] });
  const all = [sat, daily1, lunar, irregular];

  it('weekly：byday 含該日才符合', () => {
    expect(names(findVenues(all, { weekday: 6 }, {}, NOW))).toEqual(
      expect.arrayContaining(['週六市集', '每天但週一公休']),
    );
    expect(names(findVenues(all, { weekday: 5 }, {}, NOW))).not.toContain('週六市集');
  });

  it('daily：except_byday 的那天不符合，其他天符合', () => {
    expect(names(findVenues(all, { weekday: 1 }, {}, NOW))).not.toContain('每天但週一公休');
    for (const d of [2, 3, 4, 5, 6, 7] as const) {
      expect(names(findVenues(all, { weekday: d }, {}, NOW))).toContain('每天但週一公休');
    }
  });

  it('農曆與不定期永遠不符合任何星期（但不篩星期時照常出現，weekdays 為空）', () => {
    for (const d of [1, 2, 3, 4, 5, 6, 7] as const) {
      const got = names(findVenues(all, { weekday: d }, {}, NOW));
      expect(got).not.toContain('農曆初一十五');
      expect(got).not.toContain('不定期');
    }
    const rows = findVenues(all, {}, {}, NOW);
    expect(rows.find((r) => r.name === '農曆初一十五')?.weekdays).toEqual([]);
    expect(rows.find((r) => r.name === '不定期')?.weekdays).toEqual([]);
  });

  it('closes_next_day 與星期無關：週六 17:00–翌日 01:00 只算週六', () => {
    const night = venue({
      name: '週六夜市',
      sessions: [{ ...ses('night_market', weekly(6)) }],
    });
    // closesNextDay 不在篩選輸入中：凌晨收攤仍屬開市那天
    expect(names(findVenues([night], { weekday: 6 }, {}, NOW))).toEqual(['週六夜市']);
    expect(findVenues([night], { weekday: 7 }, {}, NOW)).toEqual([]);
  });

  it('時段類型與星期必須落在同一個時段', () => {
    const mixed = venue({
      name: '早市每天、夜市只有週六',
      sessions: [ses('morning_market', daily()), ses('night_market', weekly(6))],
    });
    expect(findVenues([mixed], { sessionTypes: ['night_market'], weekday: 1 }, {}, NOW)).toEqual([]);
    expect(findVenues([mixed], { sessionTypes: ['night_market'], weekday: 6 }, {}, NOW)).toHaveLength(1);
    expect(findVenues([mixed], { sessionTypes: ['morning_market'], weekday: 1 }, {}, NOW)).toHaveLength(1);
  });

  it('已結束的時段不列入；尚未開始的時段仍列入', () => {
    const ended = venue({
      name: '已結束',
      sessions: [ses('night_market', weekly(3), { validUntil: '2026-11-01' })],
    });
    const future = venue({
      name: '下月起',
      sessions: [ses('night_market', weekly(3), { validFrom: '2026-12-01' })],
    });
    expect(names(findVenues([ended, future], { weekday: 3 }, {}, NOW))).toEqual(['下月起']);
    expect(findVenues([ended], {}, {}, NOW)[0].sessionTypes).toEqual([]);
  });

  it('weekdays 為所有時段星期的聯集（排序）；sessionTypes 依 DB enum 順序', () => {
    const v = venue({
      sessions: [ses('night_market', weekly(6, 3)), ses('morning_market', weekly(1))],
    });
    const [row] = findVenues([v], {}, {}, NOW);
    expect(row.weekdays).toEqual([1, 3, 6]);
    expect(row.sessionTypes).toEqual(['morning_market', 'night_market']);
  });
});

describe('時段類型篩選', () => {
  it('任一時段為所選類型即符合', () => {
    const rows = findVenues(
      [
        venue({ name: '早市', sessions: [ses('morning_market', daily())] }),
        venue({ name: '夜市', sessions: [ses('night_market', daily())] }),
        venue({ name: '廟會', sessions: [ses('temple_fair', daily())] }),
      ],
      { sessionTypes: ['night_market', 'temple_fair'] },
      {},
      NOW,
    );
    expect(names(rows).sort()).toEqual(['夜市', '廟會'].sort());
  });
});

describe('距離（haversine）', () => {
  const origin = { lng: 120.6982, lat: 24.1381 };
  const near = venue({ name: '近', lng: 120.6982, lat: 24.1471 }); // 往北約 1.0 公里
  const mid = venue({ name: '中', lng: 120.6982, lat: 24.1831 }); // 約 5.0 公里
  const far = venue({ name: '遠', lng: 120.6982, lat: 24.4081 }); // 約 30 公里

  it('依距離排序並回傳 distanceM（公尺，整數）', () => {
    const rows = findVenues([far, mid, near], { near: origin }, {}, NOW);
    expect(names(rows)).toEqual(['近', '中', '遠']);
    expect(rows[0].distanceM).toBeGreaterThan(950);
    expect(rows[0].distanceM).toBeLessThan(1050);
    expect(Number.isInteger(rows[0].distanceM)).toBe(true);
  });

  it('半徑篩選（公里）', () => {
    expect(names(findVenues([far, mid, near], { near: origin, radiusKm: 5.1 }, {}, NOW))).toEqual(['近', '中']);
    expect(names(findVenues([far, mid, near], { near: origin, radiusKm: 2 }, {}, NOW))).toEqual(['近']);
  });

  it('沒有座標時忽略半徑', () => {
    expect(findVenues([far, mid, near], { radiusKm: 1 }, {}, NOW)).toHaveLength(3);
  });

  it('半徑上限 300 公里（與 SQL 相同）：查詢時超過的一律當 300 公里，送出的參數照原樣', () => {
    expect(FIND_MAX_RADIUS_KM).toBe(300);
    expect(normalizeFindFilters({ near: origin, radiusKm: 1000 }).radiusKm).toBe(1000);
    // 往北約 333 公里（緯度 +3°）：半徑 1000 也找不到；不設半徑就找得到
    const veryFar = venue({ name: '很遠', lng: 120.6982, lat: 27.1381 });
    expect(names(findVenues([near, veryFar], { near: origin, radiusKm: 1000 }, {}, NOW))).toEqual(['近']);
    expect(names(findVenues([near, veryFar], { near: origin }, {}, NOW))).toEqual(['近', '很遠']);
  });

  it('距離相同時依名稱排序', () => {
    const a = venue({ name: '乙', lng: 120.7, lat: 24.2 });
    const b = venue({ name: '甲', lng: 120.7, lat: 24.2 });
    expect(names(findVenues([a, b], { near: { lng: 120.7, lat: 24.1 } }, {}, NOW))).toEqual(['乙', '甲'].sort());
  });

  it('座標先四捨五入到小數 3 位再計算', () => {
    expect(normalizeFindFilters({ near: { lng: 120.698249, lat: 24.138151 } }).near).toEqual({
      lng: 120.698,
      lat: 24.138,
    });
  });
});

describe('攤位費上限（每營業日估算的最低值）', () => {
  const perDay = venue({ name: '日租 800–1,200', feePlans: [plan([fee('rent', 800, 1200, 'per_operating_day')])] });
  const monthly = venue({
    name: '月租 3,000（每天營業）',
    sessions: [ses('evening_market', daily())],
    feePlans: [plan([fee('rent', 3000, 3000, 'per_month')])],
  });
  const perEvent = venue({ name: '按檔計費', feePlans: [plan([fee('rent', 1500, 1500, 'per_event')])] });
  const commissionOnly = venue({
    name: '只有抽成',
    feePlans: [plan([fee('commission', null, null, 'per_month', [10, 15])])],
  });
  const irregularMonthly = venue({
    name: '不定期但月租',
    sessions: [ses('other', { kind: 'irregular' })],
    feePlans: [plan([fee('rent', 3000, 3000, 'per_month')])],
  });
  const noPlan = venue({ name: '沒有攤位費', feePlans: [] });
  const all = [perDay, monthly, perEvent, commissionOnly, irregularMonthly, noPlan];

  it('用 min 判斷：800 ≤ 1,000 符合、800 > 500 不符合', () => {
    expect(names(findVenues(all, { maxDailyFee: 1000 }, {}, NOW))).toContain('日租 800–1,200');
    expect(names(findVenues(all, { maxDailyFee: 500 }, {}, NOW))).not.toContain('日租 800–1,200');
  });

  it('月租依營業時段換算（3,000 ÷ 30.44 ≈ 99）', () => {
    const [row] = findVenues([monthly], {}, {}, NOW);
    expect(row.dailyFeeMin).toBe(99);
    expect(names(findVenues(all, { maxDailyFee: 100 }, {}, NOW))).toContain('月租 3,000（每天營業）');
  });

  it('設定上限時排除無法估算者；不設上限時照常出現（費用為 null）', () => {
    const capped = names(findVenues(all, { maxDailyFee: 2000 }, {}, NOW));
    expect(capped.sort()).toEqual(['日租 800–1,200', '月租 3,000（每天營業）'].sort());
    const uncapped = findVenues(all, {}, {}, NOW);
    expect(uncapped).toHaveLength(6);
    for (const name of ['按檔計費', '只有抽成', '不定期但月租', '沒有攤位費']) {
      const r = uncapped.find((x) => x.name === name);
      expect(r?.dailyFeeMin).toBeNull();
      expect(r?.dailyFeeMax).toBeNull();
    }
  });

  // 改期望值（2026-11-30）：創辦人核准保守規則——租金按檔無法換算每營業日，估算為 null，
  // 設定費用上限時排除（以前只用清潔費估成 50，會被「≤ NT$100」篩進來）。DB 同步：migration 20261201000002。
  it('按檔租金＋清潔 50／營業日：無法估算，費用上限 100 不回傳（與 DB find_venues 相同，ADV-03 情境 B）', () => {
    const perEventWithCleaning = venue({
      name: '按檔＋清潔',
      sessions: [ses('night_market', weekly(2, 4, 6))],
      feePlans: [plan([fee('rent', 1500, 1500, 'per_event'), fee('cleaning', 50, 50, 'per_operating_day')])],
    });
    const [row] = findVenues([perEventWithCleaning], {}, {}, NOW);
    expect(row).toMatchObject({ dailyFeeMin: null, dailyFeeMax: null });
    expect(names(findVenues([perEventWithCleaning], { maxDailyFee: 100 }, {}, NOW))).toEqual([]);
    expect(names(findVenues([perEventWithCleaning], { maxDailyFee: 100000 }, {}, NOW))).toEqual([]);
  });

  it('百分比計價的管理費不算「抽成」（DB has_commission 只看 component = commission）', () => {
    const pctManagement = venue({
      name: '管理費抽 3%',
      feePlans: [plan([fee('rent', 300, 300, 'per_operating_day'), fee('management', null, null, 'per_month', [3, 3])])],
    });
    expect(findVenues([pctManagement], {}, {}, NOW)[0].hasCommission).toBe(false);
  });

  it('抽成另以 hasCommission 標示', () => {
    const rows = findVenues(all, {}, {}, NOW);
    expect(rows.find((r) => r.name === '只有抽成')?.hasCommission).toBe(true);
    expect(rows.find((r) => r.name === '日租 800–1,200')?.hasCommission).toBe(false);
  });

  it('多個方案取最低 min 與最高 max；已結束的方案不計', () => {
    const v = venue({
      feePlans: [
        plan([fee('rent', 600, 700, 'per_operating_day')]),
        plan([fee('rent', 300, 350, 'per_operating_day')]),
        plan([fee('rent', 100, 100, 'per_operating_day')], { validUntil: '2026-06-01' }),
        plan([fee('rent', 50, 50, 'per_operating_day')], { validFrom: '2027-01-01' }),
      ],
    });
    const [row] = findVenues([v], {}, {}, NOW);
    expect(row.dailyFeeMin).toBe(300);
    expect(row.dailyFeeMax).toBe(700);
  });

  it('hasFeePlan＝場地頁列得出攤位費方案（與 DB 的 has_fee_plan 相同）：算不出金額也算有；已結束的不算、未來生效的算', () => {
    const rows = findVenues(all, {}, {}, NOW);
    expect(rows.find((r) => r.name === '只有抽成')).toMatchObject({ hasFeePlan: true, dailyFeeMin: null });
    expect(rows.find((r) => r.name === '按檔計費')).toMatchObject({ hasFeePlan: true, dailyFeeMin: null });
    expect(rows.find((r) => r.name === '沒有攤位費')).toMatchObject({ hasFeePlan: false, dailyFeeMin: null });

    const rent = [fee('rent', 500, 500, 'per_operating_day')];
    const flag = (validFrom: string | null, validUntil: string | null) =>
      findVenues([venue({ feePlans: [plan(rent, { validFrom, validUntil })] })], {}, {}, NOW)[0].hasFeePlan;
    // 結束日不含：今天就是結束日 → 已結束；明天才結束 → 今天還有效
    expect(flag('2026-01-01', TODAY)).toBe(false);
    expect(flag('2026-01-01', '2026-12-01')).toBe(true);
    expect(flag('2027-01-01', null)).toBe(true);
    expect(flag(null, null)).toBe(true);
  });

  it('feeGoodsLimited＝目前有效的方案全部限定品項（與 DB 的 fee_goods_limited 相同）；不影響估算出來的金額', () => {
    const rent = [fee('rent', 500, 500, 'per_operating_day')];
    const row = (...plans: FindVenueSource['feePlans']) => findVenues([venue({ feePlans: plans })], {}, {}, NOW)[0];
    expect(row(plan(rent, { goodsScope: 'food' }))).toMatchObject({ feeGoodsLimited: true, dailyFeeMin: 500, dailyFeeMax: 500 });
    expect(row(plan(rent)).feeGoodsLimited).toBe(false);
    expect(row(plan(rent, { goodsScope: 'food' }), plan(rent)).feeGoodsLimited).toBe(false);
    expect(row().feeGoodsLimited).toBe(false);
  });

  it('venueDailyFee 只用目前有效的時段推算營業日', () => {
    const fee2 = venueDailyFee(
      [plan([fee('rent', 2600, 2600, 'per_month')])],
      [ses('morning_market', weekly(1, 2, 3, 4, 5, 6)), ses('night_market', daily(), { validFrom: '2027-01-01' })],
      TODAY,
    );
    // 每週 6 天 × 4.348 ≈ 26.09 天 → 2,600 ÷ 26.09 ≈ 100
    expect(fee2.min).toBe(100);
  });
});

describe('可擺類別（代碼＝seed 的 goods_categories）', () => {
  const food = venue({ name: '炸物攤', goods: [{ code: 'food_fried', parentCode: 'food' }] });
  const crafts = venue({ name: '文創', goods: [{ code: 'crafts_creative', parentCode: 'crafts' }] });
  const foodOnly = venue({ name: '只標小吃美食', goods: [{ code: 'food', parentCode: null }] });
  const none = venue({ name: '未提供類別', goods: [] });
  const all = [food, crafts, foodOnly, none];

  it('選第一層（food）涵蓋其子類別與只標第一層的場地', () => {
    expect(names(findVenues(all, { goods: ['food'] }, {}, NOW)).sort()).toEqual(['只標小吃美食', '炸物攤'].sort());
  });

  it('直接選子類別也可以；多選為「任一符合」', () => {
    expect(names(findVenues(all, { goods: ['crafts_creative', 'food_fried'] }, {}, NOW)).sort()).toEqual(
      ['只標小吃美食', '炸物攤', '文創'].sort(),
    );
  });

  it('選子類別時，只標它上層的場地也符合（SQL：場地分類＝所選子類的上層）；標其他子類的不符合', () => {
    const grill = venue({ name: '燒烤攤', goods: [{ code: 'food_grill', parentCode: 'food' }] });
    expect(names(findVenues([...all, grill], { goods: ['food_fried'] }, {}, NOW)).sort()).toEqual(
      ['只標小吃美食', '炸物攤'].sort(),
    );
  });

  it('沒有命中就排除；不認得的代碼不會連帶命中任何上層', () => {
    expect(findVenues(all, { goods: ['apparel'] }, {}, NOW)).toEqual([]);
    expect(findVenues(all, { goods: ['no_such_code'] }, {}, NOW)).toEqual([]);
  });
});

describe('只看招商中', () => {
  const rec = (s: 'open' | 'always_open' | 'not_announced' | 'full' | 'closed') => ({ status: s });
  const all = [
    venue({ name: 'open', recruitments: [rec('open')] }),
    venue({ name: 'always', recruitments: [rec('always_open')] }),
    venue({ name: 'not_announced', recruitments: [rec('not_announced')] }),
    venue({ name: 'full', recruitments: [rec('full')] }),
    venue({ name: 'closed', recruitments: [rec('closed')] }),
    venue({ name: 'none', recruitments: [] }),
    venue({ name: 'mixed', recruitments: [rec('full'), rec('open')] }),
  ];

  it('只留 open 與 always_open（多筆招商取優先者）', () => {
    expect(names(findVenues(all, { recruitingOnly: true }, {}, NOW)).sort()).toEqual(['always', 'mixed', 'open']);
  });

  it('快截止的在前，同一天再照名稱；沒寫截止、常態招商的在後', () => {
    const until = (day: string) => ({ status: 'open' as const, deadlineAt: `${day}T17:00:00+08:00` });
    const list = [
      venue({ name: '1 常態', recruitments: [rec('always_open')] }),
      venue({ name: '2 年底', recruitments: [until('2026-12-31')] }),
      venue({ name: '3 沒寫截止', recruitments: [rec('open')] }),
      venue({ name: '5 月中', recruitments: [rec('always_open'), until('2026-12-31'), until('2026-12-15')] }),
      venue({ name: '4 月中', recruitments: [until('2026-12-15')] }),
      venue({ name: '0 已截止', recruitments: [until('2026-11-01')] }),
    ];
    const rows = findVenues(list, { recruitingOnly: true }, {}, NOW);
    expect(rows.map((r) => [r.name, r.recruitmentLastDay])).toEqual([
      ['4 月中', '2026-12-15'],
      ['5 月中', '2026-12-15'],
      ['2 年底', '2026-12-31'],
      ['1 常態', null],
      ['3 沒寫截止', null],
    ]);
    // 分頁照同一個順序切
    expect(names(findVenues(list, { recruitingOnly: true }, { limit: 2, offset: 2 }, NOW))).toEqual(['2 年底', '1 常態']);
    // 沒開「只看招商中」：能報名的還是照這個順序在前，不能報名的接在後面；有座標照距離（這裡都在同一點，再照名稱）
    expect(names(findVenues(list, {}, {}, NOW))).toEqual(['4 月中', '5 月中', '2 年底', '1 常態', '3 沒寫截止', '0 已截止']);
    expect(names(findVenues(list, { recruitingOnly: true, near: { lng: 120.68, lat: 24.14 } }, {}, NOW))[0]).toBe('1 常態');
  });

  it('recruitmentStatus 依 v_venue_cards 的優先順序', () => {
    const rows = findVenues(all, {}, {}, NOW);
    expect(rows.find((r) => r.name === 'mixed')?.recruitmentStatus).toBe('open');
    expect(rows.find((r) => r.name === 'none')?.recruitmentStatus).toBeNull();
  });
});

describe('縣市／區', () => {
  it('依代碼篩選', () => {
    const a = venue({ name: '東區', districtCode: '66000020' });
    const b = venue({ name: '北區', districtCode: '66000050' });
    const c = venue({ name: '臺北', countyCode: '63000', districtCode: '63000010' });
    expect(names(findVenues([a, b, c], { countyCode: '66000' }, {}, NOW)).sort()).toEqual(['北區', '東區'].sort());
    expect(names(findVenues([a, b, c], { districtCode: '66000050' }, {}, NOW))).toEqual(['北區']);
  });
});

describe('分頁', () => {
  const many = Array.from({ length: 60 }, (_, i) => venue({ name: `場地${String(i).padStart(2, '0')}` }));

  it('預設每頁 20 筆，offset 取下一頁', () => {
    expect(findVenues(many, {}, {}, NOW)).toHaveLength(20);
    const p2 = findVenues(many, {}, { offset: 20 }, NOW);
    expect(p2[0].name).toBe('場地20');
    expect(findVenues(many, {}, { offset: 40 }, NOW)).toHaveLength(20);
    expect(findVenues(many, {}, { offset: 60 }, NOW)).toHaveLength(0);
  });

  it('limit 上限 50、下限 1', () => {
    expect(findVenues(many, {}, { limit: 500 }, NOW)).toHaveLength(FIND_MAX_LIMIT);
    expect(normalizePage({ limit: 0 })).toEqual({ limit: 1, offset: 0 });
    expect(normalizePage({ limit: 20, offset: -5 })).toEqual({ limit: 20, offset: 0 });
  });
});

describe('normalizeFindFilters（query key 用）', () => {
  it('順序不同、重複值的條件正規化後相同', () => {
    const a = normalizeFindFilters({ goods: ['food', 'crafts', 'food'], sessionTypes: ['night_market', 'morning_market'] });
    const b = normalizeFindFilters({ sessionTypes: ['morning_market', 'night_market'], goods: ['crafts', 'food'] });
    expect(a).toEqual(b);
  });

  it('空陣列、無效值一律視為不限', () => {
    expect(
      normalizeFindFilters({ goods: [], sessionTypes: [], weekday: 9 as never, maxDailyFee: -1, radiusKm: 10 }),
    ).toEqual({
      near: null,
      radiusKm: null,
      weekday: null,
      sessionTypes: null,
      maxDailyFee: null,
      goods: null,
      recruitingOnly: false,
      countyCode: null,
      districtCode: null,
      includeUnknownLegal: false,
      byArea: false,
    });
  });

  it('照縣市排是另一份清單（query key 不同，不會拿照名稱排的來用）', () => {
    expect(normalizeFindFilters({ byArea: true })).toEqual({ ...normalizeFindFilters({}), byArea: true });
  });
});

describe('照縣市、鄉鎮市區排（byArea，首頁的清單）', () => {
  const at = (name: string, countySort: number, districtCode: string, over: Partial<FindVenueSource> = {}) =>
    venue({ name, countySort, districtCode, countyCode: districtCode.slice(0, 5), ...over });
  // 連江縣代碼最小、排最後；故意不照順序給
  const source = [
    at('甲', 22, '09007010'),
    at('丁', 9, '66000020'),
    at('乙', 9, '66000020'),
    at('丙', 9, '66000010'),
    at('戊', 1, '63000120'),
  ];

  it('縣市照地圖的順序、鄉鎮市區照代碼、同一區照名稱；沒要求時照名稱', () => {
    expect(names(findVenues(source, { byArea: true }, {}, NOW))).toEqual(['戊', '丙', '丁', '乙', '甲']);
    expect(names(findVenues(source, {}, {}, NOW))).toEqual(['丁', '丙', '乙', '戊', '甲']);
  });

  it('分頁接得起來；縣市條件照樣有用', () => {
    const page = (offset: number) => names(findVenues(source, { byArea: true }, { limit: 2, offset }, NOW));
    expect([...page(0), ...page(2), ...page(4)]).toEqual(['戊', '丙', '丁', '乙', '甲']);
    expect(names(findVenues(source, { byArea: true, countyCode: '66000' }, {}, NOW))).toEqual(['丙', '丁', '乙']);
  });

  it('首頁清單往下捲：新的一頁只會接在後面，已經看過的（連同縣市、區的標題）一列都不會變', () => {
    // 名稱和縣市交錯：照名稱拿的話，每一頁都散在四個縣市
    const sorts = new Map([['63000', 1], ['65000', 2], ['66000', 9], ['67000', 15]]);
    const many = Array.from({ length: 60 }, (_, i) => {
      const [countyCode, countySort] = [...sorts][i % 4];
      return at(`場地${String(i).padStart(2, '0')}`, countySort, `${countyCode}0${(i % 3) + 1}0`);
    });
    const rowsAfter = (pages: number, byArea: boolean) =>
      groupVenuesByArea(
        Array.from({ length: pages }, (_, p) => findVenues(many, { byArea }, { limit: 20, offset: p * 20 }, NOW)).flat(),
        (code) => sorts.get(code) ?? 99,
      ).map((r) => r.key);

    for (const pages of [1, 2]) {
      const seen = rowsAfter(pages, true);
      expect(rowsAfter(pages + 1, true).slice(0, seen.length)).toEqual(seen);
    }
    // 對照：照名稱拿，下一頁會插到已經看過的中間（2026-12-27 前就是這樣）
    const seenByName = rowsAfter(1, false);
    expect(rowsAfter(2, false).slice(0, seenByName.length)).not.toEqual(seenByName);
  });
});

describe('todayWeekday（台灣時間 00:00 切換）', () => {
  it('UTC 15:59:59 仍是台灣的週日；16:00 起是週一', () => {
    expect(todayWeekday(new Date('2026-11-29T15:59:59Z'))).toBe(7);
    expect(todayWeekday(new Date('2026-11-29T16:00:00Z'))).toBe(1);
  });
});
