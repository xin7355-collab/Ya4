import { describe, expect, it, jest } from '@jest/globals';

import { taipeiToday } from '@/lib/datetime';
import { ESTIMATE_BLOCKED_REASONS, planHasCommission, summarizeFeePlan, type EstimateBlockedReason } from '@/lib/fee';
import { findVenues, venueDailyFee, type FindVenueSource } from '@/lib/findVenues';
import { isSessionValidOn } from '@/lib/schedule';
import { mapFeeComponent, mapRecurrence } from '@/services/repositories/supabaseMappers';

/**
 * 攤位費估算：前端與 DB 共用的案例（對抗式審查 ADV-03 防漂移）。
 * 同一份 JSON 也嵌在 supabase/tests/65_fee_shared.sql，由 `npm run db:test` 對
 * stall_fee_daily_estimate／v_stall_fee_plan_summary／venue_daily_fee_range／find_venues 跑一次。
 * 改 JSON 後執行 `npm run db:gen-fee`。
 *
 * 前端這邊走的路徑與正式模式相同：元件資料先經 mapFeeComponent（DB 列 → 領域型別，含 amount_max 為 null＝固定值），
 * 時段經 mapRecurrence；詳情頁用 summarizeFeePlan（只給目前有效的時段），卡片與篩選用 findVenues／venueDailyFee。
 */
// 讀測試資料檔：與 normalizeZh.test.ts 相同，不載入 @types/node，只宣告用到的最小介面
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const join = (...parts: string[]) => parts.join('/');
const FIXTURE_PATH = join(__dirname, 'fixtures', 'fee_cases.json');
const SQL_TEST_PATH = join(__dirname, '..', '..', '..', 'supabase', 'tests', '65_fee_shared.sql');
const fixtureText = readFileSync(FIXTURE_PATH, 'utf8').replace(/\r\n/g, '\n').trim();

interface FixtureEstimate {
  daily_min: number | null;
  daily_max: number | null;
  has_commission: boolean;
}
interface FixtureCase {
  name: string;
  sessions: { recurrence: unknown; valid_from?: string; valid_until?: string }[];
  plans: {
    valid_from?: string;
    valid_until?: string;
    components: Record<string, unknown>[];
    expected: FixtureEstimate & { blocked: EstimateBlockedReason | null; reason?: string };
  }[];
  expected: FixtureEstimate;
}
const shared = JSON.parse(fixtureText) as { cases: FixtureCase[] };

/** 與 65_fee_shared.sql 第 3 段的上限清單相同（兩邊必須同步） */
const FEE_CAPS = [0, 49, 50, 99, 100, 114, 115, 229, 230, 299, 300, 459, 460, 500, 561, 690, 800, 1000, 100000];

const NOW = new Date();
const TODAY = taipeiToday(NOW);

function toSource(c: FixtureCase, index: number): FindVenueSource {
  const no = String(index + 1).padStart(2, '0');
  return {
    id: `fee-case-${no}`,
    shortId: null,
    name: `共用費用案例 ${no}`,
    venueKind: 'public_market',
    legalBasis: 'public_market',
    status: 'published',
    isDemo: false,
    districtCode: '66000290',
    districtName: '和平區',
    countyCode: '66000',
    countyName: '臺中市',
    countySort: 9,
    lng: 121.2,
    lat: 24.2,
    description: null,
    sessions: c.sessions.map((s) => ({
      sessionType: 'other',
      recurrence: mapRecurrence(s.recurrence),
      validFrom: s.valid_from ?? null,
      validUntil: s.valid_until ?? null,
    })),
    feePlans: c.plans.map((p, j) => ({
      goodsScope: 'any',
      components: p.components.map((x, k) => mapFeeComponent({ id: `c${index}-${j}-${k}`, ...x })),
      validFrom: p.valid_from ?? null,
      validUntil: p.valid_until ?? null,
    })),
    goods: [],
    recruitments: [],
    verificationLevel: 'staff_verified',
    verifiedAt: null,
    freshness: 'fresh',
  };
}

const sources = shared.cases.map(toSource);
const byName = shared.cases.map((c, i) => [c.name, c, sources[i]] as const);

describe('與 DB 共用的攤位費案例（fee_cases.json）：每個方案', () => {
  it.each(byName)('%s', (_name, c, source) => {
    const recurrences = source.sessions.filter((s) => isSessionValidOn(s, TODAY)).map((s) => s.recurrence);
    c.plans.forEach((p, j) => {
      const plan = source.feePlans[j];
      const s = summarizeFeePlan(plan, recurrences);
      const want = p.expected.daily_min == null ? null : { min: p.expected.daily_min, max: p.expected.daily_max };
      expect({ plan: j + 1, estimate: s.dailyEstimate, blocked: s.estimateBlocked }).toEqual({
        plan: j + 1,
        estimate: want,
        blocked: p.expected.blocked,
      });
      expect({ plan: j + 1, hasCommission: planHasCommission(plan) }).toEqual({
        plan: j + 1,
        hasCommission: p.expected.has_commission,
      });
      // 估算（或無法估算）一定附「怎麼算的」說明（APP_SPEC §4.4 驗收）：詳情頁估算區下面至少一行
      expect({ plan: j + 1, hasAssumption: s.assumptions.length > 0 }).toEqual({ plan: j + 1, hasAssumption: true });
      if (p.expected.reason) {
        // 說明文字與 DB estimate_assumptions.reason 一字不差（畫面上的假設說明以它開頭）
        expect({ plan: j + 1, assumption: s.assumptions[0] }).toEqual({
          plan: j + 1,
          assumption: `${p.expected.reason}，請以租金原始金額評估成本。`,
        });
      }
    });
  });
});

describe('與 DB 共用的攤位費案例（fee_cases.json）：每個場地（venueDailyFee／findVenues）', () => {
  it.each(byName)('%s', (_name, c, source) => {
    const want = { min: c.expected.daily_min, max: c.expected.daily_max, hasCommission: c.expected.has_commission };
    expect(venueDailyFee(source.feePlans, source.sessions, TODAY)).toEqual(want);
    const rows = findVenues([source], {}, {}, NOW);
    expect(rows).toHaveLength(1);
    expect({ min: rows[0].dailyFeeMin, max: rows[0].dailyFeeMax, hasCommission: rows[0].hasCommission }).toEqual(want);
  });

  it.each(FEE_CAPS)('費用上限 %i：Mock 回傳的場地＝期望 daily_min ≤ 上限的案例（無法估算者排除）', (cap) => {
    const got = findVenues(sources, { maxDailyFee: cap }, { limit: 50 }, NOW).map((r) => r.id).sort();
    const want = shared.cases
      .map((c, i) => [c, sources[i].id] as const)
      .filter(([c]) => c.expected.daily_min != null && c.expected.daily_min <= cap)
      .map(([, id]) => id)
      .sort();
    expect(got).toEqual(want);
  });
});

describe('共用案例本身', () => {
  const plans = shared.cases.flatMap((c) => c.plans);
  const comps = plans.flatMap((p) => p.components);

  it('涵蓋審查要求的情境與每一種「無法估算」原因', () => {
    expect(shared.cases.length).toBeGreaterThanOrEqual(30);
    for (const reason of ESTIMATE_BLOCKED_REASONS) {
      expect(plans.some((p) => p.expected.blocked === reason)).toBe(true);
    }
    // 租金的每一種非時間單位都有案例（按檔、一次性、按度、按燈）＋按營業額比例的租金
    for (const unit of ['per_event', 'one_time', 'per_kwh', 'per_lamp']) {
      expect(comps.some((x) => x.component === 'rent' && x.unit === unit)).toBe(true);
    }
    expect(comps.some((x) => x.component === 'rent' && x.pct_min !== undefined)).toBe(true);
    // ADV-03 情境 A、B，農曆、不定期，多方案，抽成
    expect(shared.cases.some((c) => c.name.startsWith('ADV-03 情境 A'))).toBe(true);
    expect(shared.cases.some((c) => c.name.startsWith('ADV-03 情境 B'))).toBe(true);
    expect(shared.cases.some((c) => c.sessions.some((s) => (s.recurrence as { kind: string }).kind === 'lunar_monthly'))).toBe(true);
    expect(shared.cases.some((c) => c.sessions.some((s) => (s.recurrence as { kind: string }).kind === 'irregular'))).toBe(true);
    expect(shared.cases.some((c) => c.plans.length >= 3)).toBe(true);
    expect(shared.cases.some((c) => c.expected.has_commission)).toBe(true);
  });

  it('費用上限清單同時有「剛好等於」與「差 1 元」的邊界', () => {
    const mins = shared.cases.map((c) => c.expected.daily_min).filter((v): v is number => v != null);
    expect(mins.some((m) => FEE_CAPS.includes(m) && FEE_CAPS.includes(m - 1))).toBe(true);
  });

  it('SQL 測試嵌入的內容與 JSON 原文一致（沒忘記執行 npm run db:gen-fee）', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8').replace(/\r\n/g, '\n');
    const m = /^-- >>> fee_cases\.json\n[\s\S]*?\$cases\$\n([\s\S]*?)\n\$cases\$::jsonb -> 'cases'\) with ordinality as o\(c, ord\);\n-- <<< fee_cases\.json$/m.exec(sql);
    expect(m).not.toBeNull();
    expect((m as RegExpExecArray)[1]).toBe(fixtureText);
  });

  it('SQL 測試的費用上限清單與這裡的 FEE_CAPS 相同', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8');
    const m = /foreach v_cap in array array\[([\d,\s]+)\] loop/.exec(sql);
    expect(m).not.toBeNull();
    const caps = (m as RegExpExecArray)[1].split(',').map((s) => Number(s.trim()));
    expect(caps).toEqual(FEE_CAPS);
  });
});
