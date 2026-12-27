import { describe, expect, it, jest } from '@jest/globals';

import { GOODS_BY_CODE } from '@/constants/goodsCategories';
import { COUNTIES, getCounty } from '@/features/map/adminAreas';
import { findVenues, type FindVenueSource } from '@/lib/findVenues';
import { mapFeeComponent, mapRecurrence, toFindVenuesRpcParams } from '@/services/repositories/supabaseMappers';
import type {
  FindVenuesFilters,
  FindVenuesPage,
  GoodsScope,
  IsoWeekday,
  LegalBasis,
  RecruitmentStatus,
  SessionType,
  VenueStatus,
} from '@/types/domain';

/**
 * 找攤位查詢：前端與 DB 共用的案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」）。
 * 同一份 JSON 也嵌在 supabase/tests/69_find_shared.sql，由 `npm run db:test` 對 find_venues 跑一次。
 * 改 JSON 後執行 `npm run db:gen-find`。
 *
 * 這裡檢查：
 * 1. 案例的參數就是 App 會送出的參數：把案例參數還原成畫面的篩選條件，toFindVenuesRpcParams 要得到同一組（含預設值）
 *    → SQL 那邊測到的，就是正式版會收到的請求
 * 2. 示意資料模式（findVenues）依序回傳的場地＝expected；距離與 approx_m 相差 ≤ 1%（DB 橢球距離、這裡 haversine）
 * 3. 每個已發佈場地的彙整欄位（時段類型、營業星期、招商狀態、每營業日攤位費、有沒有攤位費方案、是不是只適用部分品項）
 *    ＝expected
 * 4. 案例本身還留著這次要防的情況（排序規則會對調的名稱、同名同點、子類找上層、半徑上限…），以免日後改案例時刪掉
 */
// 讀測試資料檔：與 feeShared.test.ts 相同，不載入 @types/node，只宣告用到的最小介面
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const join = (...parts: string[]) => parts.join('/');
const FIXTURE_PATH = join(__dirname, 'fixtures', 'find_cases.json');
const SQL_TEST_PATH = join(__dirname, '..', '..', '..', 'supabase', 'tests', '69_find_shared.sql');
const ADMIN_AREAS_SEED_PATH = join(__dirname, '..', '..', '..', 'supabase', 'seed', '01_admin_areas.sql');
const fixtureText = readFileSync(FIXTURE_PATH, 'utf8').replace(/\r\n/g, '\n').trim();

interface FixtureVenue {
  key: string;
  id: string;
  name: string;
  district_code: string;
  lng: number;
  lat: number;
  approx_m: number;
  legal_basis: LegalBasis;
  status: VenueStatus;
  sessions: { session_type: SessionType; recurrence: unknown; valid_from?: string; valid_until?: string }[];
  /** goods_scope 沒寫＝不限品項（DB 的預設值） */
  plans: { goods_scope?: GoodsScope; valid_from?: string; valid_until?: string; components: Record<string, unknown>[] }[];
  goods: string[];
  recruitments: { status: RecruitmentStatus; apply_from?: string; apply_until?: string; deadline_at?: string }[];
  expected?: {
    session_types: SessionType[];
    weekdays: IsoWeekday[];
    recruitment_status: RecruitmentStatus | null;
    /** 招商中的最後一天（台灣日期） */
    recruitment_last_day: string | null;
    daily_fee_min: number | null;
    daily_fee_max: number | null;
    has_fee_plan: boolean;
    fee_goods_limited: boolean;
  };
}
interface FixtureParams {
  p_lng?: number;
  p_lat?: number;
  p_radius_km?: number;
  p_weekday?: IsoWeekday;
  p_session_types?: SessionType[];
  p_max_daily_fee?: number;
  p_goods?: string[];
  p_recruiting_only?: boolean;
  p_county_code?: string;
  p_district_code?: string;
  p_include_unknown_legal?: boolean;
  p_limit?: number;
  p_offset?: number;
  p_by_area?: boolean;
}
interface FixtureQuery {
  name: string;
  params: FixtureParams;
  expected: string[];
}
const shared = JSON.parse(fixtureText) as {
  origin: { lng: number; lat: number };
  venues: FixtureVenue[];
  queries: FixtureQuery[];
};

/**
 * App 沒設定時送出的值（toFindVenuesRpcParams）；SQL 測試沒寫的參數也用這組（第 1 段的 coalesce）。
 * p_by_area 不在這裡：要照縣市排才送（資料庫還沒更新時，其他查詢照樣叫得到）
 */
const DEFAULT_PARAMS = {
  p_lng: null,
  p_lat: null,
  p_radius_km: null,
  p_weekday: null,
  p_session_types: null,
  p_max_daily_fee: null,
  p_goods: null,
  p_recruiting_only: false,
  p_county_code: null,
  p_district_code: null,
  p_include_unknown_legal: false,
  p_limit: 20,
  p_offset: 0,
};

// 案例的日期都在 2020-01-01 以前或 2099-01-01 以後（gen-find-cases.mjs 會擋），用真正的現在與 SQL 一致
const NOW = new Date();

function toSource(v: FixtureVenue): FindVenueSource {
  return {
    id: v.id,
    shortId: null,
    name: v.name,
    venueKind: 'other',
    legalBasis: v.legal_basis,
    status: v.status,
    isDemo: false,
    districtCode: v.district_code,
    districtName: v.district_code,
    // 內政部代碼：鄉鎮市區 8 碼的前 5 碼就是縣市（DB 由 districts.county_code 取得）
    countyCode: v.district_code.slice(0, 5),
    countyName: v.district_code.slice(0, 5),
    // DB 用 counties.sort_order；兩份都由 npm run map:build 產生
    countySort: getCounty(v.district_code.slice(0, 5))?.sort ?? 0,
    lng: v.lng,
    lat: v.lat,
    description: null,
    sessions: v.sessions.map((s) => ({
      sessionType: s.session_type,
      recurrence: mapRecurrence(s.recurrence),
      validFrom: s.valid_from ?? null,
      validUntil: s.valid_until ?? null,
    })),
    feePlans: v.plans.map((p, j) => ({
      goodsScope: p.goods_scope ?? 'any',
      components: p.components.map((x, k) => mapFeeComponent({ id: `${v.key}-${j}-${k}`, ...x })),
      validFrom: p.valid_from ?? null,
      validUntil: p.valid_until ?? null,
    })),
    // 與正式模式相同：場地的分類帶著上層代碼（DB 由 goods_categories 取得）
    goods: v.goods.map((code) => {
      const g = GOODS_BY_CODE.get(code);
      if (!g) throw new Error(`案例「${v.key}」的分類代碼 ${code} 不在 goods_categories`);
      return { code, parentCode: g.parentCode };
    }),
    recruitments: v.recruitments.map((r) => ({
      status: r.status,
      deadlineAt: r.deadline_at ?? null,
      applyUntil: r.apply_until ?? null,
    })),
    verificationLevel: 'staff_verified',
    verifiedAt: null,
    freshness: 'fresh',
  };
}

/** 案例參數（DB 名稱）→ 畫面的篩選條件與分頁 */
function toFilters(p: FixtureParams): { filters: FindVenuesFilters; page: FindVenuesPage } {
  return {
    filters: {
      near: p.p_lng !== undefined && p.p_lat !== undefined ? { lng: p.p_lng, lat: p.p_lat } : null,
      radiusKm: p.p_radius_km ?? null,
      weekday: p.p_weekday ?? null,
      sessionTypes: p.p_session_types ?? null,
      maxDailyFee: p.p_max_daily_fee ?? null,
      goods: p.p_goods ?? null,
      recruitingOnly: p.p_recruiting_only ?? false,
      countyCode: p.p_county_code ?? null,
      districtCode: p.p_district_code ?? null,
      includeUnknownLegal: p.p_include_unknown_legal ?? false,
      byArea: p.p_by_area,
    },
    page: { limit: p.p_limit, offset: p.p_offset },
  };
}

const sources = shared.venues.map(toSource);
const keyById = new Map(shared.venues.map((v) => [v.id, v.key]));
const venueByKey = new Map(shared.venues.map((v) => [v.key, v]));
const queries = shared.queries.map((q) => [q.name, q] as const);

describe('與 DB 共用的找攤位案例（find_cases.json）：每個查詢', () => {
  it.each(queries)('%s', (_name, q) => {
    const { filters, page } = toFilters(q.params);
    // 1. App 送出的參數＝案例的參數（沒寫的是預設值）
    expect(toFindVenuesRpcParams(filters, page)).toEqual({ ...DEFAULT_PARAMS, ...q.params });

    // 2. 示意資料模式回傳的場地與順序
    const rows = findVenues(sources, filters, page, NOW);
    expect(rows.map((r) => keyById.get(r.id))).toEqual(q.expected);
    for (const r of rows) {
      const v = venueByKey.get(keyById.get(r.id) ?? '') as FixtureVenue;
      if (q.params.p_lng === undefined) {
        expect({ key: v.key, distanceM: r.distanceM }).toEqual({ key: v.key, distanceM: null });
      } else {
        const off = Math.abs((r.distanceM ?? Number.NaN) - v.approx_m);
        expect({ key: v.key, withinOnePercent: off <= Math.max(v.approx_m * 0.01, 1) }).toEqual({
          key: v.key,
          withinOnePercent: true,
        });
      }
    }
  });
});

describe('與 DB 共用的找攤位案例（find_cases.json）：每個已發佈場地的彙整欄位', () => {
  const all = findVenues(sources, { includeUnknownLegal: true }, { limit: 50 }, NOW);
  const published = shared.venues.filter((v) => v.status === 'published');

  it('已發佈的都出現（含未查證）、未發佈的都不出現', () => {
    expect(all.map((r) => keyById.get(r.id)).sort()).toEqual(published.map((v) => v.key).sort());
  });

  it.each(published.map((v) => [v.key, v] as const))('%s', (_key, v) => {
    const row = all.find((r) => r.id === v.id);
    expect(row).toBeDefined();
    expect({
      session_types: row?.sessionTypes,
      weekdays: row?.weekdays,
      recruitment_status: row?.recruitmentStatus,
      recruitment_last_day: row?.recruitmentLastDay,
      daily_fee_min: row?.dailyFeeMin,
      daily_fee_max: row?.dailyFeeMax,
      has_fee_plan: row?.hasFeePlan,
      fee_goods_limited: row?.feeGoodsLimited,
    }).toEqual(v.expected);
  });
});

describe('共用案例本身', () => {
  const published = shared.venues.filter((v) => v.status === 'published');
  /** 沒有座標時排在哪裡（段落＋截止日）；一樣的才會比到名稱。照 expected 另外寫一次，不用 src/lib/venueOrder.ts */
  const slot = ({ expected: e }: FixtureVenue): string => {
    if (e?.recruitment_status === 'open' || e?.recruitment_status === 'always_open') return `0 ${e.recruitment_last_day ?? '沒有截止日'}`;
    if (e?.has_fee_plan) return '1';
    return e !== undefined && e.weekdays.length > 0 ? '2' : '3';
  };
  const pairs = published
    .flatMap((a) => published.filter((b) => slot(a) === slot(b)).map((b) => [a.name, b.name] as const))
    .filter(([a, b]) => a < b);

  it('留著排序規則會對調的名稱（排在同一個位置，只能比名稱）：忽略空白（glibc en_US）與不分大小寫（ICU、en_US）時順序相反', () => {
    const noSpace = (s: string) => s.replace(/ /g, '');
    expect(pairs.some(([a, b]) => noSpace(a) > noSpace(b))).toBe(true);
    expect(pairs.some(([a, b]) => a.toLowerCase() > b.toLowerCase())).toBe(true);
  });

  it('留著「同名同位置」（只能靠 id 排）與「同一點不同名」（靠名稱排）', () => {
    const at = (v: FixtureVenue) => `${v.lng},${v.lat}`;
    expect(published.some((a) => published.some((b) => a !== b && a.name === b.name && at(a) === at(b)))).toBe(true);
    expect(published.some((a) => published.some((b) => a !== b && a.name !== b.name && at(a) === at(b)))).toBe(true);
  });

  it('留著「選子類，也列出只標上層的場地」與「半徑超過 300 公里」的查詢', () => {
    const childPicked = shared.queries.some((q) =>
      (q.params.p_goods ?? []).some((code) => {
        const parent = GOODS_BY_CODE.get(code)?.parentCode;
        return (
          parent != null &&
          q.expected.some((k) => {
            const goods = venueByKey.get(k)?.goods ?? [];
            return goods.includes(parent) && !goods.includes(code);
          })
        );
      }),
    );
    expect(childPicked).toBe(true);
    const capped = shared.queries.find((q) => (q.params.p_radius_km ?? 0) > 300);
    expect(capped).toBeDefined();
    // 300 公里外的場地確實存在，且沒被列出
    const beyond = published.filter((v) => v.approx_m > 300_000).map((v) => v.key);
    expect(beyond.length).toBeGreaterThan(0);
    expect(capped?.expected.filter((k) => beyond.includes(k))).toEqual([]);
  });

  it('14 個參數都有用到；每一種營業規則、未發佈狀態、未查證、已結束與未開始的時段都有', () => {
    const used = new Set(shared.queries.flatMap((q) => Object.keys(q.params)));
    expect([...used].sort()).toEqual([...Object.keys(DEFAULT_PARAMS), 'p_by_area'].sort());
    const kinds = new Set(shared.venues.flatMap((v) => v.sessions.map((s) => (s.recurrence as { kind: string }).kind)));
    expect([...kinds].sort()).toEqual(['daily', 'irregular', 'lunar_monthly', 'unknown', 'weekly']);
    expect(shared.venues.some((v) => v.status === 'draft')).toBe(true);
    expect(shared.venues.some((v) => v.status === 'temporarily_closed')).toBe(true);
    expect(published.some((v) => v.legal_basis === 'unknown')).toBe(true);
    expect(shared.venues.some((v) => v.sessions.some((s) => s.valid_until !== undefined))).toBe(true);
    expect(shared.venues.some((v) => v.sessions.some((s) => s.valid_from !== undefined))).toBe(true);
  });

  it('留著品項範圍會算錯的幾種：還沒開始或已結束的方案把答案反過來、一限一不限、沒有現行方案', () => {
    const isCurrent = (p: FixtureVenue['plans'][number]) => p.valid_from !== '2099-01-01' && p.valid_until !== '2019-01-01';
    const limited = (plans: FixtureVenue['plans']) => plans.length > 0 && plans.every((p) => (p.goods_scope ?? 'any') !== 'any');
    const mixed = published.filter((v) => v.plans.length > 1);
    // 把所有方案都算進去就會答錯的：兩個方向都要有
    const flipped = mixed.filter((v) => limited(v.plans) !== limited(v.plans.filter(isCurrent)));
    expect(flipped.some((v) => v.expected?.fee_goods_limited === true)).toBe(true);
    // 只要「有一個限定」就當成限定會答錯的
    expect(
      mixed.some((v) => v.expected?.fee_goods_limited === false && v.plans.filter(isCurrent).some((p) => (p.goods_scope ?? 'any') !== 'any')),
    ).toBe(true);
    // 目前不限、之後才限定
    expect(
      mixed.some((v) => v.expected?.fee_goods_limited === false && v.plans.some((p) => !isCurrent(p) && p.goods_scope === 'food')),
    ).toBe(true);
    // 只剩已結束的限定方案 → 沒有現行方案，不能說「只適用部分品項」
    expect(published.some((v) => limited(v.plans) && !v.plans.some(isCurrent) && v.expected?.fee_goods_limited === false)).toBe(true);
  });

  it('留著清單先後會排錯的幾種：四段都有、每一段都和名稱順序相反、快過期或還沒開始的資料', () => {
    const full = shared.queries.find((q) => q.name.startsWith('包含未查證'))?.expected ?? [];
    const venuesOf = (n: string) => published.filter((v) => slot(v).startsWith(n));
    // 前一段裡有名稱比較大的 → 只照名稱、或段落的先後對調，順序都會不同
    for (const [front, back] of [['0', '1'], ['1', '2'], ['2', '3']]) {
      expect(venuesOf(front).some((a) => venuesOf(back).some((b) => a.name > b.name))).toBe(true);
    }
    expect(full.map((k) => slot(venueByKey.get(k) as FixtureVenue)[0])).toEqual(full.map((k) => slot(venueByKey.get(k) as FixtureVenue)[0]).sort());
    // 能報名但沒有攤位費：排在有攤位費的前面
    expect(venuesOf('0').some((v) => v.expected?.has_fee_plan === false)).toBe(true);
    // 攤位費只看場地頁列不列得出來：還沒生效的算、已經結束的不算
    expect(venuesOf('1').some((v) => v.plans.length > 0 && v.plans.every((p) => p.valid_from === '2099-01-01'))).toBe(true);
    expect(venuesOf('2').some((v) => v.plans.length > 0 && v.plans.every((p) => p.valid_until === '2019-01-01'))).toBe(true);
    // 知道哪幾天：每週、每天都算，還沒開始的也算；農曆、不定期、沒寫、已經結束的都不算
    const kindsOf = (v: FixtureVenue) => v.sessions.map((s) => (s.recurrence as { kind: string }).kind);
    expect(venuesOf('2').flatMap(kindsOf).sort()).toEqual(expect.arrayContaining(['daily', 'weekly']));
    expect(venuesOf('2').some((v) => v.sessions.every((s) => s.valid_from === '2099-01-01'))).toBe(true);
    expect(venuesOf('3').some((v) => ['irregular', 'lunar_monthly', 'unknown', 'weekly'].every((k) => kindsOf(v).includes(k)))).toBe(true);
  });

  it('留著截止日排序會排錯的幾種：和名稱順序相反、同一天要看名稱、沒有截止日的在最後、有定位時照距離', () => {
    const recruiting = shared.queries.filter((q) => q.params.p_recruiting_only && !q.params.p_offset);
    const byDay = recruiting.find((q) => q.params.p_lng === undefined);
    const byDistance = recruiting.find((q) => q.params.p_lng !== undefined && q.params.p_radius_km === undefined);
    const lastDay = (k: string) => venueByKey.get(k)?.expected?.recruitment_last_day ?? null;
    const days = byDay?.expected.map(lastDay) ?? [];
    // 三種都有：同一天的兩筆、比較晚的、沒有截止日的
    expect(days).toEqual(['2099-06-30', '2099-06-30', '2099-12-31', null, null, null]);
    const nameOf = (k: string) => venueByKey.get(k)?.name ?? '';
    const byName = [...(byDay?.expected ?? [])].sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1));
    expect(byDay?.expected).not.toEqual(byName);
    // 同樣幾個場地，有定位時順序不同，而且不是照截止日
    expect([...(byDistance?.expected ?? [])].sort()).toEqual([...(byDay?.expected ?? [])].sort());
    expect(byDistance?.expected).not.toEqual(byDay?.expected);
    // 一個場地好幾筆招商中、最早截止的不是第一筆（取第一筆或最後一筆都會答錯）；截止時刻剛好台灣 00:00
    const several = published.find((v) => v.recruitments.filter((r) => r.status === 'open').length > 2);
    expect(several?.recruitments[0].deadline_at ?? several?.recruitments[0].apply_until).toBeUndefined();
    expect(several?.expected?.recruitment_last_day).toBe('2099-06-30');
    expect(published.some((v) => v.recruitments.some((r) => r.deadline_at?.endsWith('T16:00:00Z')))).toBe(true);
  });

  it('分頁的頁與頁接得起來：每頁 6 筆的幾頁合起來＝不分頁的結果；同名、同一段的兩個場地剛好切在兩頁', () => {
    const full = shared.queries.find((q) => q.name.startsWith('不篩選'))?.expected ?? [];
    const pages = shared.queries
      .filter((q) => q.name.startsWith('分頁（每頁 6 筆）'))
      .sort((a, b) => (a.params.p_offset ?? 0) - (b.params.p_offset ?? 0))
      .flatMap((q) => q.expected);
    expect(full.length).toBeGreaterThan(12);
    expect(pages).toEqual(full);
    const [before, after] = [11, 12].map((i) => venueByKey.get(full[i]) as FixtureVenue);
    expect([after.name, slot(after)]).toEqual([before.name, slot(before)]);
  });

  it('留著照縣市排會排錯的幾種：縣市代碼的大小與地圖的順序相反、同一個縣市有三區、分頁切在一區的中間', () => {
    const byArea = shared.queries.filter((q) => q.params.p_by_area);
    const full = byArea.find((q) => Object.keys(q.params).length === 3 && q.params.p_limit === 50)?.expected ?? [];
    const district = (k: string) => venueByKey.get(k)?.district_code ?? '';
    const counties = [...new Set(full.map((k) => district(k).slice(0, 5)))];
    expect(counties).toEqual(['63000', '66000', '09007']);
    expect([...counties].sort()).not.toEqual(counties);
    expect(new Set(full.filter((k) => district(k).startsWith('66000')).map(district)).size).toBe(3);
    const second = byArea.find((q) => q.params.p_offset === 6);
    expect(second?.expected).toEqual(full.slice(6, 12));
    expect(district(full[5])).toBe(district(full[6]));
    // 同樣的場地，不照縣市排時順序不同
    const anywhere = shared.queries.find((q) => q.name.startsWith('不篩選'))?.expected ?? [];
    expect(full.filter((k) => anywhere.includes(k))).not.toEqual(anywhere);
  });

  it('縣市順序：DB 的 sort_order 和地圖資產的 sort 相同（清單由 DB 照縣市排，縣市標題由 App 排）', () => {
    const seed = readFileSync(ADMIN_AREAS_SEED_PATH, 'utf8');
    const rows = [...seed.matchAll(/^ {2}\('(\d{5})', (?:'[^']*', ){3}'[a-z]+', (\d+), /gm)];
    expect(rows).toHaveLength(22);
    expect(Object.fromEntries(rows.map((m) => [m[1], Number(m[2])]))).toEqual(Object.fromEntries(COUNTIES.map((c) => [c.code, c.sort])));
  });

  it('SQL 測試嵌入的內容與 JSON 原文一致（沒忘記執行 npm run db:gen-find）', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8').replace(/\r\n/g, '\n');
    const m = /^-- >>> find_cases\.json\n[\s\S]*?\nselect \$cases\$\n([\s\S]*?)\n\$cases\$::jsonb as doc;\n-- <<< find_cases\.json$/m.exec(sql);
    expect(m).not.toBeNull();
    expect((m as RegExpExecArray)[1]).toBe(fixtureText);
  });

  it('SQL 測試沒寫的參數用的預設值與 App 相同（每頁 20、從 0 開始、布林 false）', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8');
    const def = (name: string) => new RegExp(`${name} => coalesce\\(\\(q\\.params ->> '${name}'\\)::\\w+, (\\w+)\\)`).exec(sql)?.[1];
    expect({
      p_limit: Number(def('p_limit')),
      p_offset: Number(def('p_offset')),
      p_recruiting_only: def('p_recruiting_only'),
      p_include_unknown_legal: def('p_include_unknown_legal'),
      p_by_area: def('p_by_area'),
    }).toEqual({
      p_limit: DEFAULT_PARAMS.p_limit,
      p_offset: DEFAULT_PARAMS.p_offset,
      p_recruiting_only: String(DEFAULT_PARAMS.p_recruiting_only),
      p_include_unknown_legal: String(DEFAULT_PARAMS.p_include_unknown_legal),
      p_by_area: 'false',
    });
  });
});
