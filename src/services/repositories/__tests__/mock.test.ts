import { describe, expect, it } from '@jest/globals';

import { DISTRICT_TILE_TYPES, SESSION_TYPE_ORDER } from '@/constants/kinds';
import { DEMO_VENUE_IDS, DEMO_VENUES } from '@/data/demo/venues';
import { classifyApiError } from '@/lib/apiError';
import { MockVenueRepository } from '@/services/repositories/mock';
import { RepositoryError } from '@/services/repositories/types';
import { parseContactPhone } from '@/lib/contactPhone';
import { taipeiToday } from '@/lib/datetime';
import { isFeeGoodsLimited, publicFeePlans, summarizeFeePlan } from '@/lib/fee';
import { districtTileCounts, matchesTile } from '@/lib/mapMarkers';
import type { FindVenuesFilters, Freshness } from '@/types/domain';

const NOW = new Date('2026-11-30T04:00:00Z');
const repo = new MockVenueRepository({ latencyMs: 0, now: () => NOW });

/** 營業中的示意場地：清單、計數、找攤位只會有這些（暫停營業、已歇業照名稱搜得到，或用 id 打開） */
const PUBLISHED = DEMO_VENUES.filter((v) => (v.status ?? 'published') === 'published');
const WURI_PAUSED = DEMO_VENUES.find((v) => v.status === 'temporarily_closed')!;
const QINGSHUI_CLOSED = DEMO_VENUES.find((v) => v.status === 'permanently_closed')!;
const CLOSED_BY_NEWS = DEMO_VENUES.find((v) => v.status === 'permanently_closed' && v.verifiedAt === null)!;
const UNKNOWN_ID = '7b1c4a10-9999-4000-8000-000000009999';

describe('示意資料完整性', () => {
  it('≥ 10 個場地，全部在臺中市、名稱有【示意】前綴', () => {
    expect(DEMO_VENUES.length).toBeGreaterThanOrEqual(10);
    for (const v of DEMO_VENUES) {
      expect(v.name.startsWith('【示意】')).toBe(true);
      expect(v.districtCode.startsWith('66000')).toBe(true);
      expect(v.lng).toBeGreaterThan(120.4);
      expect(v.lng).toBeLessThan(121.5);
      expect(v.lat).toBeGreaterThan(23.9);
      expect(v.lat).toBeLessThan(24.5);
    }
    expect(new Set(DEMO_VENUES.map((v) => v.districtCode)).size).toBeGreaterThanOrEqual(8);
    expect(new Set(DEMO_VENUES.map((v) => v.id)).size).toBe(DEMO_VENUES.length);
  });

  it('包含：同一公有市場的早市＋黃昏市場、跨午夜夜市、押金、電費按燈、抽成、招商', () => {
    const both = DEMO_VENUES.find(
      (v) =>
        v.venueKind === 'public_market' &&
        v.sessions.some((s) => s.sessionType === 'morning_market') &&
        v.sessions.some((s) => s.sessionType === 'evening_market'),
    );
    expect(both).toBeDefined();
    expect(DEMO_VENUES.some((v) => v.sessions.some((s) => s.closesNextDay))).toBe(true);
    const comps = DEMO_VENUES.flatMap((v) => v.feePlans.flatMap((p) => p.components));
    expect(comps.some((c) => c.component === 'deposit')).toBe(true);
    expect(comps.some((c) => c.unit === 'per_lamp')).toBe(true);
    expect(comps.some((c) => c.component === 'commission')).toBe(true);
    expect(comps.some((c) => c.unit === 'per_month' && c.component === 'rent')).toBe(true);
    expect(DEMO_VENUES.some((v) => v.recruitments.some((r) => r.status === 'open'))).toBe(true);
  });

  it('同時有新鮮與過時的確認日期', async () => {
    // 依序查詢，不用 Promise.all + map：CLAUDE.md §7 的「全域併發上限」在測試裡也照守，
    // 示意資料變多時才不會一次丟出 N 個請求（guardrails 規則 unbounded-promise-all）。
    const fresh: Freshness[] = [];
    for (const v of DEMO_VENUES) {
      const card = await repo.getVenue(v.id);
      if (card) fresh.push(card.freshness);
    }
    expect(fresh).toHaveLength(DEMO_VENUES.length);
    expect(fresh).toContain('fresh');
    expect(fresh.some((f) => f === 'stale' || f === 'historical' || f === 'aging')).toBe(true);
  });

  it('電話：至少一個場地有（測場地頁的「打電話」），都是統一寫法、撥不通的示意號碼', async () => {
    const withPhone = DEMO_VENUES.filter((v) => v.contactPhone !== undefined);
    expect(withPhone.length).toBeGreaterThan(0);
    for (const v of withPhone) {
      const r = parseContactPhone(v.contactPhone);
      if (r.kind !== 'ok') throw new Error(`${v.name} 的電話看不懂`);
      expect(r.phone.text).toBe(v.contactPhone);
      // 區碼後面的用戶號碼以 0 開頭的號碼不存在：網頁預覽有人按下去也不會打到真的人
      expect(r.phone.number.split('-')[1]?.startsWith('0')).toBe(true);
      expect(r.phone.mobile).toBe(false);
    }
    // 至少一個有分機（場地頁要顯示「接通後請轉分機」）
    expect(withPhone.some((v) => parseContactPhone(v.contactPhone).kind === 'ok' && v.contactPhone?.includes('轉'))).toBe(
      true,
    );
    const detail = await repo.getVenue(withPhone[0].id);
    expect(detail?.contactPhone).toBe(withPhone[0].contactPhone);
    const noPhone = DEMO_VENUES.find((v) => v.contactPhone === undefined)!;
    expect((await repo.getVenue(noPhone.id))?.contactPhone).toBeNull();
  });

  it('位置誤差：有寫的場地照樣給，沒寫的是 null（場地頁靠它決定要不要寫「大概位置」）', async () => {
    const estimated = DEMO_VENUES.filter((v) => v.locationAccuracyM !== undefined);
    expect(estimated.map((v) => v.shortId)).toEqual(['tc-n01', 'tc-q02']);
    for (const v of estimated) expect((await repo.getVenue(v.id))?.locationAccuracyM).toBe(v.locationAccuracyM);
    const exact = DEMO_VENUES.find((v) => v.locationAccuracyM === undefined)!;
    expect((await repo.getVenue(exact.id))?.locationAccuracyM).toBeNull();
  });

  it('每個攤位費方案都能產生摘要', () => {
    for (const v of DEMO_VENUES) {
      for (const p of v.feePlans) {
        const s = summarizeFeePlan(p, v.sessions.map((x) => x.recurrence));
        expect(s.rentText.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('MockVenueRepository', () => {
  it('countsByCounty：只有臺中市有資料；其中知道哪一類、哪幾天、有攤位費、可擺類別的各有幾個（沙鹿都沒有、太平只知道是早市）、各時段各有幾個', async () => {
    const rows = await repo.countsByCounty();
    const n = PUBLISHED.length;
    expect(rows).toEqual([
      {
        countyCode: '66000',
        venueCount: n,
        sessionVenueCount: n - 1,
        openDaysVenueCount: n - 2,
        feeVenueCount: n - 1,
        goodsVenueCount: n - 1,
        // 一個場地可以有兩種時段（東區公有市場：早市＋黃昏市場），加起來比場地數多
        sessionCounts: {
          morning_market: 3,
          evening_market: 2,
          night_market: 3,
          weekend_fair: 3,
          temple_fair: 1,
          daytime_market: 2,
        },
      },
    ]);
  });

  it('countsByCounty 的各時段件數＝各區相加＝選那個時段列得出來的場地數（首頁標記、摘要卡和點進去的清單對得上）', async () => {
    const [county] = await repo.countsByCounty();
    const districts = await repo.countsByDistrict('66000');
    for (const t of SESSION_TYPE_ORDER) {
      const listed = await repo.findVenues({ countyCode: '66000', sessionTypes: [t], includeUnknownLegal: true }, { limit: 50 });
      const added = districts.reduce((n, d) => n + (d.bySession[t] ?? 0), 0);
      expect({ type: t, county: county.sessionCounts?.[t] ?? 0, added }).toEqual({ type: t, county: listed.length, added: listed.length });
    }
  });

  it('有資料的場地數：已結束的時段、已結束的方案不算，還沒開始的算（和 v_county_venue_counts、v_district_venue_totals 同一條線）', async () => {
    const base = PUBLISHED[0];
    const from = (over: { validFrom?: string | null; validUntil?: string | null }, n: number) => ({
      ...base,
      id: `cover-${n}`,
      shortId: `cover-${n}`,
      sessions: [{ ...base.sessions[0], ...over }],
      feePlans: [{ ...base.feePlans[0], ...over }],
      goods: [],
    });
    const venues = [
      from({ validFrom: '2026-01-01', validUntil: null }, 1),
      from({ validFrom: '2026-01-01', validUntil: '2026-11-01' }, 2),
      from({ validFrom: '2027-01-01', validUntil: null }, 3),
    ];
    const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW, venues });
    expect(await r.countsByCounty()).toEqual([
      {
        countyCode: '66000',
        venueCount: 3,
        sessionVenueCount: 2,
        openDaysVenueCount: 2,
        feeVenueCount: 2,
        goodsVenueCount: 0,
        sessionCounts: { [base.sessions[0].sessionType]: 2 },
      },
    ]);
    expect(await r.countsByDistrict('66000')).toMatchObject([{ total: 3, sessionVenueCount: 2 }]);
  });

  it('知道哪幾天的場地數：只有「營業日未提供」的不算；農曆、不定期算；同一個場地有一筆知道就算；已結束的不算', async () => {
    const base = PUBLISHED[0];
    const s = base.sessions[0];
    const unknown = { ...s, recurrence: { kind: 'unknown' } as const, opensAt: null, closesAt: null };
    const count = async (...sessions: (typeof s)[]) => {
      const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW, venues: [{ ...base, sessions }] });
      const [row] = await r.countsByCounty();
      return [row.sessionVenueCount, row.openDaysVenueCount];
    };
    expect(await count(unknown)).toEqual([1, 0]);
    expect(await count({ ...s, recurrence: { kind: 'lunar_monthly', days: [1, 15] } })).toEqual([1, 1]);
    expect(await count({ ...s, recurrence: { kind: 'irregular', note: '依公告' } })).toEqual([1, 1]);
    expect(await count(unknown, s)).toEqual([1, 1]);
    // 原本知道哪幾天的那一筆已經結束、現在只剩「只知道是哪一類」
    expect(await count(unknown, { ...s, validUntil: '2026-11-01' })).toEqual([1, 0]);
    expect(await count()).toEqual([0, 0]);
  });

  it('countsByDistrict：東區公有市場同時算進早市與黃昏市場', async () => {
    const rows = await repo.countsByDistrict('66000');
    const east = rows.find((r) => r.districtCode === '66000020');
    expect(east?.total).toBe(2);
    expect(east?.bySession.morning_market).toBe(1);
    expect(east?.bySession.evening_market).toBe(1);
    expect(east?.bySession.weekend_fair).toBe(1);
    // 「其他」磚：東區假日農夫市集（假日市集）＝1；與 listByDistrict 篩「其他」的筆數一致
    expect(east?.otherVenueCount).toBe(1);
    expect(await repo.countsByDistrict('63000')).toEqual([]);
  });

  it('countsByDistrict：「其他」磚以不重複場地計數（中區綠川文創市集有假日市集＋日間市場兩種時段，只算一次）', async () => {
    const rows = await repo.countsByDistrict('66000');
    const central = rows.find((r) => r.districtCode === '66000010');
    expect(central?.bySession.weekend_fair).toBe(1);
    expect(central?.bySession.daytime_market).toBe(1);
    // 兩種其他類時段相加會是 2；磚上要是 1，和點「其他」磚後的清單筆數一樣
    expect(central?.otherVenueCount).toBe(1);
    expect(districtTileCounts(central).other).toBe(1);
    const list = await repo.listByDistrict('66000010');
    expect(list.filter((v) => matchesTile(v.sessionTypes, 'other'))).toHaveLength(1);
  });

  it('listByDistrict：依 session_type 篩選（不是 venue_kind）', async () => {
    const all = await repo.listByDistrict('66000020');
    expect(all).toHaveLength(2);
    const evening = await repo.listByDistrict('66000020', 'evening_market');
    expect(evening.map((v) => v.name)).toEqual(['【示意】東區公有零售市場']);
    expect(evening[0].countyName).toBe('臺中市');
    expect(evening[0].districtName).toBe('東區');
    // 月租、日租各一個方案：和 v_venue_cards 一樣，方案數一樣多時照單位順序取日租（src/lib/fee.ts currentRent）
    expect(evening[0].rentUnit).toBe('per_operating_day');
    expect([evening[0].rentMin, evening[0].rentMax]).toEqual([300, 400]);
  });

  it('listByDistrict 和找攤位選那一區：場地、先後、每週哪幾天營業都一樣', async () => {
    // 示意資料一區最多兩個場地，看不出先後：全部搬到同一區
    const venues = PUBLISHED.map((v) => ({ ...v, districtCode: '66000020' }));
    const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW, venues });
    const cards = await r.listByDistrict('66000020');
    const found = await r.findVenues({ districtCode: '66000020', includeUnknownLegal: true }, { limit: 50 });
    expect(cards.map((c) => [c.name, c.weekdays])).toEqual(found.map((v) => [v.name, v.weekdays]));
    expect(cards).toHaveLength(PUBLISHED.length);
    // 確定比得出來：不是剛好照名稱；知道和不知道哪幾天的都有
    const names = cards.map((c) => c.name);
    expect(names).not.toEqual([...names].sort());
    expect(new Set(cards.map((c) => c.weekdays!.length > 0)).size).toBe(2);
  });

  it('hasFeePlan：清單卡片、詳情、找攤位三處一致，而且等於場地頁列不列得出方案；有和沒有兩種都有示意', async () => {
    const today = taipeiToday(NOW);
    const seen = new Set<boolean>();
    for (const v of PUBLISHED) {
      const want = publicFeePlans(v.feePlans, today).length > 0;
      seen.add(want);
      expect((await repo.getVenue(v.id))?.hasFeePlan).toBe(want);
      const card = (await repo.listByDistrict(v.districtCode)).find((c) => c.id === v.id);
      expect(card?.hasFeePlan).toBe(want);
      const found = (await repo.findVenues({ districtCode: v.districtCode, includeUnknownLegal: true }, {})).find((f) => f.id === v.id);
      expect(found?.hasFeePlan).toBe(want);
    }
    expect([...seen].sort()).toEqual([false, true]);
  });

  it('feeGoodsLimited：清單卡片、詳情、找攤位三處一致；全部限定、沒有限定、一限一不限三種都有示意', async () => {
    const today = taipeiToday(NOW);
    const seen = new Set<string>();
    for (const v of PUBLISHED) {
      const want = isFeeGoodsLimited(v.feePlans, today);
      const scopes = new Set(v.feePlans.map((p) => p.goodsScope === 'any'));
      seen.add(scopes.size === 2 ? '一限一不限' : scopes.has(false) ? '全部限定' : scopes.has(true) ? '不限' : '沒有方案');
      expect((await repo.getVenue(v.id))?.feeGoodsLimited).toBe(want);
      const card = (await repo.listByDistrict(v.districtCode)).find((c) => c.id === v.id);
      expect(card?.feeGoodsLimited).toBe(want);
      const found = (await repo.findVenues({ districtCode: v.districtCode, includeUnknownLegal: true }, {})).find((f) => f.id === v.id);
      expect(found?.feeGoodsLimited).toBe(want);
    }
    expect([...seen].sort()).toEqual(['一限一不限', '不限', '全部限定', '沒有方案'].sort());
  });

  it('getVenue：uuid 或 short_id；找不到回 null', async () => {
    const byId = await repo.getVenue('7b1c4a10-0002-4000-8000-000000000002');
    expect(byId?.name).toBe('【示意】北區學區夜市');
    expect(byId?.isDemo).toBe(true);
    expect(byId?.sessions[0].closesNextDay).toBe(true);
    expect((await repo.getVenue('tc-n01'))?.id).toBe(byId?.id);
    expect(await repo.getVenue('nope')).toBeNull();
  });

  it('getVenue：攤位費方案帶有電／有水／限制，三種狀態（有、沒有、不知道）都有示意', async () => {
    const east = await repo.getVenue('7b1c4a10-0001-4000-8000-000000000001');
    const fixed = east?.feePlans.find((p) => p.planLabel === '早市固定攤位');
    expect(fixed).toMatchObject({ powerAvailable: true, waterAvailable: true, restrictions: '攤位內不可使用桶裝瓦斯' });
    const farmers = await repo.getVenue('7b1c4a10-0013-4000-8000-000000000013');
    expect(farmers?.feePlans[0]).toMatchObject({ powerAvailable: false, waterAvailable: null });
    // 沒有寫的示意方案預設「不知道」（與正式資料庫新欄位的預設一致），不是 false
    const all = DEMO_VENUES.flatMap((v) => v.feePlans);
    expect(all.some((p) => p.powerAvailable === null)).toBe(true);
    expect(all.every((p) => p.powerAvailable === null || typeof p.powerAvailable === 'boolean')).toBe(true);
  });

  it('getVenue：每段資料都有來源；同一個來源 id 內容一致（場地頁資料來源區依 id 去重，內容不同會藏掉一筆）', async () => {
    const seen = new Map<string, string>();
    let distinct = 0;
    for (const v of DEMO_VENUES) {
      const detail = await repo.getVenue(v.id);
      const sources = [
        detail?.source,
        ...(detail?.sessions ?? []).map((x) => x.source),
        ...(detail?.feePlans ?? []).map((x) => x.source),
        ...(detail?.recruitments ?? []).map((x) => x.source),
        // 休市可以沒有來源（示意：霧峰市場的清潔消毒日，測「沒有來源」不列）；有的話一樣要一致
        ...(detail?.closures ?? []).map((x) => x.source).filter((x) => x !== null),
      ];
      for (const src of sources) {
        expect(src).toBeTruthy();
        if (!src) continue;
        const json = JSON.stringify(src);
        const prev = seen.get(src.id);
        if (prev === undefined) {
          seen.set(src.id, json);
          distinct += 1;
        } else {
          expect(json).toBe(prev);
        }
      }
    }
    // 示意資料至少要有：沒有網址、https://、http:// 三種來源，畫面上的三種狀況 e2e 才測得到
    expect(distinct).toBeGreaterThanOrEqual(4);
    const all = [...seen.values()].map((j) => JSON.parse(j) as { url: string | null; title: string });
    expect(all.some((x) => x.url === null)).toBe(true);
    expect(all.some((x) => x.url?.startsWith('https://'))).toBe(true);
    expect(all.some((x) => x.url?.startsWith('http://'))).toBe(true);
    // 示意來源也要標【示意】或寫明示意（不能看起來像真的公告）
    for (const x of all) expect(x.title).toMatch(/示意/);
  });

  it('getVenue：休市（示意：霧峰市場）期間正確、說明標示意；有來源的與沒有的都有；5 月兩段說明一字不差；其他場地沒有休市（空陣列，不是 undefined）', async () => {
    const wufeng = await repo.getVenue('7b1c4a10-0011-4000-8000-000000000011');
    const closures = wufeng?.closures ?? [];
    expect(closures.map((c) => [c.from, c.until, c.reason])).toEqual([
      ['2026-02-16', '2026-02-21', 'lunar_new_year'], // 去年春節：已結束，場地頁不列
      ['2027-01-20', '2027-01-21', 'other'],
      ['2027-02-05', '2027-02-10', 'lunar_new_year'], // 與 seed 03 的示意休市同一段日期
      ['2027-05-12', '2027-05-13', 'other'], // 這兩段說明一樣：場地頁只在最後寫一次
      ['2027-05-26', '2027-05-27', 'other'],
    ]);
    for (const c of closures) {
      expect(c.note).toMatch(/^示意：/);
      expect(c.from !== null && c.until !== null && c.from < c.until).toBe(true);
    }
    expect(new Set(closures.map((c) => c.id)).size).toBe(closures.length);
    expect(closures[1].source).toBeNull();
    expect(closures[2].source).toMatchObject({ kind: 'organizer_notice', url: 'https://example.com/demo-wufeng-closure' });
    expect(closures[2].source?.title).toMatch(/^【示意】/);
    expect(closures[4].note).toBe(closures[3].note);
    expect(closures[4].source).toEqual(closures[3].source);
    expect((await repo.getVenue('7b1c4a10-0001-4000-8000-000000000001'))?.closures).toEqual([]);
  });

  it('search：台/臺互通、完全/前綴/包含排序', async () => {
    const r1 = await repo.search('東區公有');
    expect(r1[0].title).toBe('【示意】東區公有零售市場');
    const r2 = await repo.search('臺中市東區示意路');
    expect(r2.some((r) => r.id === '7b1c4a10-0001-4000-8000-000000000001')).toBe(true);
    const r3 = await repo.search('台中市東區示意路');
    expect(r3.map((r) => r.id)).toEqual(r2.map((r) => r.id));
    expect(await repo.search('   ')).toEqual([]);
    expect((await repo.search('夜市', { limit: 2 })).length).toBe(2);
  });

  it('nearby：依距離排序並套用半徑', async () => {
    const rows = await repo.nearby(120.6982, 24.1381, 3000);
    expect(rows[0].name).toBe('【示意】東區公有零售市場');
    expect(rows[0].distanceM).toBeLessThan(50);
    expect(rows.every((r, i) => i === 0 || r.distanceM >= rows[i - 1].distanceM)).toBe(true);
    expect(rows.every((r) => r.distanceM <= 3000)).toBe(true);
  });

  it('inBBox：範圍與時段篩選', async () => {
    const box = { minLng: 120.6, minLat: 24.1, maxLng: 120.75, maxLat: 24.2 };
    const all = await repo.inBBox(box);
    expect(all.length).toBeGreaterThan(3);
    const night = await repo.inBBox(box, { sessionTypes: ['night_market'] });
    expect(night.every((v) => v.sessionTypes.includes('night_market'))).toBe(true);
    expect((await repo.inBBox(box, { limit: 2 })).length).toBe(2);
  });

  it('recentFeePlans：依確認日期新到舊', async () => {
    const rows = await repo.recentFeePlans(5);
    expect(rows).toHaveLength(5);
    const dates = rows.map((r) => r.verifiedAt ?? '');
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it('inBBox：limit 超過 300 也只回 300（與 Supabase 版相同的上限）', async () => {
    const base = DEMO_VENUES[0];
    const many = Array.from({ length: 400 }, (_, i) => ({ ...base, id: `bulk-${i}`, shortId: `bulk-${i}` }));
    const bulk = new MockVenueRepository({ latencyMs: 0, now: () => NOW, venues: many });
    const box = { minLng: 119, minLat: 21, maxLng: 123, maxLat: 26 };
    expect(await bulk.inBBox(box, { limit: 1000 })).toHaveLength(300);
    expect(await bulk.inBBox(box)).toHaveLength(300);
    expect(await bulk.inBBox(box, { limit: 120 })).toHaveLength(120);
  });

  it('search：預設最多 20 筆（與 Supabase 版 search_venues 相同）', async () => {
    const base = DEMO_VENUES[0];
    const many = Array.from({ length: 45 }, (_, i) => ({ ...base, id: `bulk-${i}`, shortId: `bulk-${i}`, name: `大量場地${i}` }));
    const bulk = new MockVenueRepository({ latencyMs: 0, now: () => NOW, venues: many });
    expect(await bulk.search('大量場地')).toHaveLength(20);
    expect(await bulk.search('大量場地', { limit: 40 })).toHaveLength(40);
  });

  it('search：超過 100 字只用前 100 字比對，不丟錯', async () => {
    const q = `東區公有${'x'.repeat(200)}`;
    await expect(repo.search(q)).resolves.toEqual([]);
    const ok = await repo.search(`東區公有${' '.repeat(200)}`);
    expect(ok[0]?.title).toBe('【示意】東區公有零售市場');
  });

  it('AbortSignal 取消時丟出 AbortError', async () => {
    const slow = new MockVenueRepository({ latencyMs: 50 });
    const ctrl = new AbortController();
    const p = slow.countsByCounty({ signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('MockVenueRepository.findVenues（示意資料）', () => {
  const nameSet = (rows: { name: string }[]) => rows.map((r) => r.name.replace('【示意】', '')).sort();

  it('示意資料：多數已查證合法性，至少一筆未查證', () => {
    expect(DEMO_VENUES.some((v) => v.legalBasis === 'unknown')).toBe(true);
    const known = DEMO_VENUES.filter((v) => v.legalBasis !== 'unknown').length;
    expect(known / DEMO_VENUES.length).toBeGreaterThan(0.5);
  });

  it('預設排除合法性未查證；能報名的在前（快截止的先），再來是有攤位費的、其他，同一段依名稱', async () => {
    const rows = await repo.findVenues({});
    const unknown = PUBLISHED.filter((v) => v.legalBasis === 'unknown').length;
    expect(rows).toHaveLength(PUBLISHED.length - unknown);
    expect(rows.every((r) => r.legalBasis !== 'unknown')).toBe(true);
    expect(rows.map((r) => r.name.replace('【示意】', ''))).toEqual([
      // 現在能報名：西屯 12/10、東區公有 12/31 截止，其他沒寫截止或是常態招商
      '西屯假日創意市集',
      '東區公有零售市場',
      '中區綠川文創市集',
      '北屯週間夜市',
      '大里週三週六夜市',
      '東區假日農夫市集',
      // 有攤位費
      '北區學區夜市',
      '大甲宮前廟會市集',
      '太平早市',
      '霧峰公有市場',
      // 攤位費、營業日都沒有
      '沙鹿黃昏市場',
    ]);
  });

  it('週六＋每營業日 NT$1,000 以內', async () => {
    const rows = await repo.findVenues({ weekday: 6, maxDailyFee: 1000 });
    expect(nameSet(rows)).toEqual(
      [
        '東區公有零售市場',
        '東區假日農夫市集',
        '北區學區夜市',
        '西屯假日創意市集',
        '大里週三週六夜市',
        '中區綠川文創市集',
        '霧峰公有市場',
      ].sort(),
    );
  });

  it('只知道是早市、不知道哪幾天的場地（太平）：選早市找得到；選星期、攤位費上限都不列（換算不成每營業日多少）', async () => {
    expect(nameSet(await repo.findVenues({ sessionTypes: ['morning_market'] }))).toContain('太平早市');
    for (const weekday of [1, 2, 3, 4, 5, 6, 7] as const) {
      expect({ weekday, names: nameSet(await repo.findVenues({ weekday })) }).toEqual({
        weekday,
        names: expect.not.arrayContaining(['太平早市']),
      });
    }
    expect(nameSet(await repo.findVenues({ maxDailyFee: 100_000 }))).not.toContain('太平早市');
    const taiping = (await repo.findVenues({})).find((r) => r.name.includes('太平早市'));
    expect(taiping).toMatchObject({ sessionTypes: ['morning_market'], dailyFeeMin: null, dailyFeeMax: null, hasFeePlan: true });
  });

  it('沒有營業時間、攤位費、可擺類別的場地（沙鹿）：不設條件照常列出；設了其中一種條件就不列（不知道符不符合）', async () => {
    expect(nameSet(await repo.findVenues({}))).toContain('沙鹿黃昏市場');
    for (const filters of [
      { weekday: 6 },
      { sessionTypes: ['evening_market'] },
      { maxDailyFee: 100_000 },
      { goods: ['food_snack'] },
    ] as FindVenuesFilters[]) {
      expect({ filters, names: nameSet(await repo.findVenues(filters)) }).toEqual({
        filters,
        names: expect.not.arrayContaining(['沙鹿黃昏市場']),
      });
    }
  });

  it('攤費上限 NT$500：北區夜市（約 933 起）被排除', async () => {
    const rows = await repo.findVenues({ maxDailyFee: 500 });
    expect(nameSet(rows)).not.toContain('北區學區夜市');
    const east = rows.find((r) => r.name.includes('東區公有零售市場'));
    expect(east?.dailyFeeMin).toBe(192);
    expect(east?.dailyFeeMax).toBe(450);
  });

  it('卡片攤費與詳情頁估算一致（同一套 src/lib/fee.ts）', async () => {
    const [row] = await repo.findVenues({ districtCode: '66000050' });
    const detail = await repo.getVenue(row.id);
    const est = summarizeFeePlan(
      detail!.feePlans[0],
      detail!.sessions.map((s) => s.recurrence),
    ).dailyEstimate;
    expect(row.dailyFeeMin).toBe(est?.min);
    expect(row.dailyFeeMax).toBe(est?.max);
  });

  it('只看招商中＋可擺類別（飲料第一層涵蓋茶飲）', async () => {
    const rows = await repo.findVenues({ recruitingOnly: true, goods: ['drink'] });
    expect(nameSet(rows)).toEqual(['北屯週間夜市']);
  });

  it('包含未查證時，未查證場地照常出現', async () => {
    const rows = await repo.findVenues({ includeUnknownLegal: true });
    expect(rows).toHaveLength(PUBLISHED.length);
  });

  it('距離排序（座標先四捨五入到小數 3 位）', async () => {
    const rows = await repo.findVenues({ near: { lng: 120.69821234, lat: 24.13812345 }, radiusKm: 5 });
    expect(rows[0].name).toContain('東區公有零售市場');
    expect(rows.every((r) => (r.distanceM ?? Infinity) <= 5000)).toBe(true);
    const ds = rows.map((r) => r.distanceM ?? 0);
    expect([...ds].sort((a, b) => a - b)).toEqual(ds);
  });

  it('分頁：limit／offset', async () => {
    const p1 = await repo.findVenues({}, { limit: 5 });
    const p2 = await repo.findVenues({}, { limit: 5, offset: 5 });
    expect(p1).toHaveLength(5);
    expect(p2[0].id).not.toBe(p1[4].id);
  });

  it('照縣市、鄉鎮市區排：縣市照地圖的順序，不是代碼的大小', async () => {
    const at = (id: string, name: string, districtCode: string) => ({
      ...PUBLISHED[0],
      id,
      shortId: id,
      name,
      districtCode,
      countyCode: districtCode.slice(0, 5),
    });
    const r = new MockVenueRepository({
      latencyMs: 0,
      now: () => NOW,
      venues: [at('a1', '甲', '09007010'), at('a2', '乙', '66000020'), at('a3', '丙', '66000010'), at('a4', '丁', '63000010')],
    });
    const rows = await r.findVenues({ byArea: true, includeUnknownLegal: true });
    expect(rows.map((v) => v.name)).toEqual(['丁', '丙', '乙', '甲']);
  });
});

describe('Mock 與 DB 視圖語意一致', () => {
  const east = DEMO_VENUES.find((v) => v.name === '【示意】東區公有零售市場')!;
  const xitun = DEMO_VENUES.find((v) => v.name === '【示意】西屯假日創意市集')!;

  it('countsByDistrict：total 一個場地算一次（v_district_venue_totals）；已結束的時段不算進 bySession（v_district_venue_counts）', async () => {
    const ended = {
      ...east,
      id: 'ended-1',
      shortId: 'ended-1',
      sessions: east.sessions.map((s) =>
        s.sessionType === 'evening_market' ? { ...s, validUntil: '2026-11-01' } : s,
      ),
    };
    const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW, venues: [ended] });
    const [row] = await r.countsByDistrict('66000');
    expect(row.total).toBe(1);
    expect(row.bySession.morning_market).toBe(1);
    expect(row.bySession.evening_market).toBeUndefined();
    const [card] = await r.listByDistrict(ended.districtCode);
    expect(card.sessionTypes).toEqual(['morning_market']);
  });

  it('每一區每一個分類磚：磚數＝點磚後的清單筆數（SQL 測試 67 的同一個不變式）', async () => {
    const rows = await repo.countsByDistrict('66000');
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      const list = await repo.listByDistrict(row.districtCode);
      const tiles = districtTileCounts(row);
      for (const tile of DISTRICT_TILE_TYPES) {
        const listed = list.filter((v) => matchesTile(v.sessionTypes, tile)).length;
        // 失敗時訊息帶區碼與分類，才知道是哪一格錯
        expect({ district: row.districtCode, tile, count: tiles[tile] ?? 0 }).toEqual({
          district: row.districtCode,
          tile,
          count: listed,
        });
      }
    }
  });

  it('countsByCounty（v_county_venue_counts）與 countsByDistrict 的總數一致；每一區「知道是哪一類的」＝卡片寫得出時段的筆數', async () => {
    const [county] = await repo.countsByCounty();
    const districts = await repo.countsByDistrict('66000');
    expect(districts.reduce((n, d) => n + d.total, 0)).toBe(county.venueCount);
    expect(districts.reduce((n, d) => n + (d.sessionVenueCount ?? 0), 0)).toBe(county.sessionVenueCount);
    for (const d of districts) {
      const cards = await repo.listByDistrict(d.districtCode);
      expect({ district: d.districtCode, n: d.sessionVenueCount }).toEqual({
        district: d.districtCode,
        n: cards.filter((c) => c.sessionTypes.length > 0).length,
      });
    }
  });

  it('招商實際狀態：open 但已過截止 → 卡片與找攤位都是 closed（v_venue_cards／find_venues）', async () => {
    // 西屯：open，截止 2026-12-10 17:00（台灣）
    const before = new MockVenueRepository({ latencyMs: 0, now: () => new Date('2026-12-10T08:59:00Z') });
    const after = new MockVenueRepository({ latencyMs: 0, now: () => new Date('2026-12-10T09:00:00Z') });
    expect((await before.getVenue(xitun.id))?.recruitmentStatus).toBe('open');
    expect((await after.getVenue(xitun.id))?.recruitmentStatus).toBe('closed');
    const [foundBefore] = await before.findVenues({ districtCode: xitun.districtCode });
    const [foundAfter] = await after.findVenues({ districtCode: xitun.districtCode });
    expect(foundBefore.recruitmentStatus).toBe('open');
    expect(foundAfter.recruitmentStatus).toBe('closed');
    const recruiting = await after.findVenues({ recruitingOnly: true, includeUnknownLegal: true });
    expect(recruiting.some((v) => v.id === xitun.id)).toBe(false);
  });

  it('招商中的最後一天：場地頁、鄉鎮市區卡片、找攤位都一樣；只看招商中時快截止的在前，沒有截止日的在後', async () => {
    const mock = new MockVenueRepository({ latencyMs: 0, now: () => new Date('2026-12-04T04:00:00Z') });
    const rows = await mock.findVenues({ recruitingOnly: true, includeUnknownLegal: true });
    // 西屯 12/10 17:00；東區公有 12/31 12:00；其他是沒寫截止、常態招商（同一段，照名稱）
    expect(rows.slice(0, 2).map((r) => [r.name, r.recruitmentLastDay])).toEqual([
      ['【示意】西屯假日創意市集', '2026-12-10'],
      ['【示意】東區公有零售市場', '2026-12-31'],
    ]);
    const rest = rows.slice(2);
    expect(rest.length).toBeGreaterThan(1);
    expect(rest.every((r) => r.recruitmentLastDay === null)).toBe(true);
    expect(rest.map((r) => r.name)).toEqual(rest.map((r) => r.name).sort());
    for (const r of rows) {
      const card = (await mock.listByDistrict(r.districtCode)).find((c) => c.id === r.id);
      const detail = await mock.getVenue(r.id);
      expect([r.name, card?.recruitmentLastDay, detail?.recruitmentLastDay]).toEqual([r.name, r.recruitmentLastDay, r.recruitmentLastDay]);
    }
  });
});

describe('場地說明：卡片寫得出現況', () => {
  it('找攤位、鄉鎮市區清單的卡片和場地頁拿到同一段，每個公開場地都有（示意資料都寫了說明）', async () => {
    const mock = new MockVenueRepository({ latencyMs: 0, now: () => new Date('2026-12-04T04:00:00Z') });
    const rows = await mock.findVenues({ includeUnknownLegal: true });
    expect(rows.length).toBeGreaterThan(10);
    for (const r of rows) {
      const card = (await mock.listByDistrict(r.districtCode)).find((c) => c.id === r.id);
      const detail = await mock.getVenue(r.id);
      expect(r.description).toBeTruthy();
      expect([r.name, card?.description, detail?.description]).toEqual([r.name, r.description, r.description]);
    }
  });
});

describe('recruitmentNotices：分享招商清單要附的截止時刻與公告網址（同 v_recruitment_notices）', () => {
  const at = (iso: string) => new MockVenueRepository({ latencyMs: 0, now: () => new Date(iso) });
  const ALL_IDS = DEMO_VENUES.map((v) => v.id);
  /** 招商中，2026-12-10 17:00 截止 */
  const XITUN = DEMO_VENUE_IDS.xitunFair;

  it('給的場地和「只看招商中」列出來的一樣：暫停營業、已歇業、已額滿、尚未公告的都不給', async () => {
    const r = at('2026-12-04T04:00:00Z');
    const listed = await r.findVenues({ recruitingOnly: true, includeUnknownLegal: true }, { limit: 50 });
    const notices = await r.recruitmentNotices(ALL_IDS);
    expect(listed.length).toBeGreaterThan(3);
    expect(new Set(notices.map((n) => n.venueId))).toEqual(new Set(listed.map((v) => v.id)));
    expect(new Set(notices.map((n) => n.status))).toEqual(new Set(['open', 'always_open']));
  });

  it('截止時刻一到就不給；欄位和資料庫版一樣', async () => {
    const [before] = await at('2026-12-10T08:59:00Z').recruitmentNotices([XITUN]);
    expect(before).toEqual({
      venueId: XITUN,
      status: 'open',
      applyUntil: '2026-12-11',
      deadlineAt: '2026-12-10T17:00:00+08:00',
      applyUrl: 'https://example.com/demo-apply',
      sourceUrl: null,
    });
    expect(await at('2026-12-10T09:00:00Z').recruitmentNotices([XITUN])).toEqual([]);
  });

  it('只給問到的場地；沒有場地回空的', async () => {
    const r = at('2026-12-04T04:00:00Z');
    expect((await r.recruitmentNotices([XITUN, UNKNOWN_ID])).map((n) => n.venueId)).toEqual([XITUN]);
    expect(await r.recruitmentNotices([])).toEqual([]);
  });
});

describe('暫停營業／已歇業（APP_SPEC §4.4「狀態處理」）', () => {
  it('示意資料各有一筆暫停營業與已歇業，招商都附報名網址（測場地頁的提醒與按鈕）', () => {
    expect(WURI_PAUSED).toBeDefined();
    expect(QINGSHUI_CLOSED).toBeDefined();
    for (const v of [WURI_PAUSED, QINGSHUI_CLOSED]) {
      expect(v.recruitments.some((r) => r.applyUrl?.startsWith('https://'))).toBe(true);
    }
  });

  it('getVenue：用 uuid 或 short_id 打得開，帶著狀態（收藏、舊連結要能看到「暫停營業」）', async () => {
    expect((await repo.getVenue(WURI_PAUSED.id))?.status).toBe('temporarily_closed');
    expect((await repo.getVenue(WURI_PAUSED.shortId))?.id).toBe(WURI_PAUSED.id);
    expect((await repo.getVenue(QINGSHUI_CLOSED.id))?.status).toBe('permanently_closed');
    expect((await repo.getVenue(PUBLISHED[0].id))?.status).toBe('published');
  });

  it('照新聞報導標的已歇業（沒有人確認過）：場地的來源是那則報導、沒有確認時間（橫幅寫依據要用）', async () => {
    expect(CLOSED_BY_NEWS).toBeDefined();
    const v = await repo.getVenue(CLOSED_BY_NEWS.id);
    expect(v).toMatchObject({ status: 'permanently_closed', verificationLevel: 'unverified', verifiedAt: null });
    expect(v?.source).toMatchObject({ kind: 'news', publisher: '【示意】地方日報' });
    expect(v?.source?.url).toMatch(/^https:/);
  });

  it('地圖、清單、計數、附近、找攤位、最近攤費都不列（只算營業中）', async () => {
    const closedIds = new Set([WURI_PAUSED.id, QINGSHUI_CLOSED.id, CLOSED_BY_NEWS.id]);
    const none = (rows: { id: string }[]) => rows.every((r) => !closedIds.has(r.id));

    expect(await repo.listByDistrict(WURI_PAUSED.districtCode)).toEqual([]);
    expect(await repo.listByDistrict(QINGSHUI_CLOSED.districtCode)).toEqual([]);
    const districts = await repo.countsByDistrict('66000');
    expect(districts.map((d) => d.districtCode)).not.toContain(WURI_PAUSED.districtCode);
    expect(districts.map((d) => d.districtCode)).not.toContain(QINGSHUI_CLOSED.districtCode);
    expect(none(await repo.nearby(WURI_PAUSED.lng, WURI_PAUSED.lat, 2000))).toBe(true);
    expect(none(await repo.inBBox({ minLng: 119, minLat: 21, maxLng: 123, maxLat: 26 }))).toBe(true);
    expect(none(await repo.findVenues({ includeUnknownLegal: true }, { limit: 50 }))).toBe(true);
    const fees = await repo.recentFeePlans(50);
    expect(fees.every((f) => !closedIds.has(f.venueId))).toBe(true);
  });

  it('搜尋：照名稱找得到、帶著狀態，排在營業中的後面；只打縣市名＋「夜市」是在找那裡能去的，不列', async () => {
    const got = async (q: string, limit = 50) => (await repo.search(q, { limit })).map((r) => [r.id, r.status]);
    expect(await got('河濱假日市集')).toEqual([[WURI_PAUSED.id, 'temporarily_closed']]);
    expect(await got('清水港區')).toEqual([[QINGSHUI_CLOSED.id, 'permanently_closed']]);
    expect(await got('梧棲海堤夜市')).toEqual([[CLOSED_BY_NEWS.id, 'permanently_closed']]);
    // 「台中夜市」是在找臺中能去的夜市：有營業中的、沒有清水那個已歇業的
    const taichung = await got('台中夜市');
    expect(taichung.length).toBeGreaterThan(0);
    expect(taichung.every(([, status]) => status === 'published')).toBe(true);
    expect(await got('台中清水港區夜市')).toEqual([[QINGSHUI_CLOSED.id, 'permanently_closed']]);

    const all = await got('示意');
    const firstClosed = all.findIndex(([, status]) => status !== 'published');
    expect(all).toHaveLength(DEMO_VENUES.length);
    expect(firstClosed).toBe(PUBLISHED.length);
    expect(all.slice(firstClosed).map(([id]) => id).sort()).toEqual([WURI_PAUSED.id, QINGSHUI_CLOSED.id, CLOSED_BY_NEWS.id].sort());
    // 筆數上限先給營業中的
    expect((await got('示意', 5)).every(([, status]) => status === 'published')).toBe(true);
  });

  it('venueStatuses：查得到的帶狀態、查不到的＝讀不到（已下架）、不是 uuid 的不查、大寫轉小寫', async () => {
    const east = PUBLISHED[0];
    const lookup = await repo.venueStatuses([
      east.id,
      WURI_PAUSED.id,
      QINGSHUI_CLOSED.id.toUpperCase(),
      UNKNOWN_ID,
      'tc-e01',
    ]);
    expect([...lookup.checked].sort()).toEqual([east.id, WURI_PAUSED.id, QINGSHUI_CLOSED.id, UNKNOWN_ID].sort());
    expect(lookup.statuses.get(east.id)?.status).toBe('published');
    expect(lookup.statuses.get(WURI_PAUSED.id)?.status).toBe('temporarily_closed');
    expect(lookup.statuses.get(QINGSHUI_CLOSED.id)?.status).toBe('permanently_closed');
    expect(lookup.statuses.has(UNKNOWN_ID)).toBe(false);
    expect(lookup.failed).toBe(0);
  });

  it('venueStatuses：招商、截止日、說明和清單卡片一模一樣（收藏頁和找攤位不能寫得不同）', async () => {
    const { statuses } = await repo.venueStatuses(PUBLISHED.map((v) => v.id));
    const cards = (await Promise.all([...new Set(PUBLISHED.map((v) => v.districtCode))].map((code) => repo.listByDistrict(code)))).flat();
    expect(cards).toHaveLength(PUBLISHED.length);
    for (const { id, status, recruitmentStatus, recruitmentLastDay, description } of cards) {
      expect([id, statuses.get(id)]).toEqual([id, { status, recruitmentStatus, recruitmentLastDay, description }]);
    }
    // 對照：示意資料裡真的有哪天截止的招商，不是全部空的
    expect([...statuses.values()].some((s) => s.recruitmentStatus === 'open' && s.recruitmentLastDay)).toBe(true);
  });

  it('搜尋：招商、截止日、說明和收藏清單查到的一模一樣（暫停營業、已歇業的也一樣，要不要寫由畫面決定）', async () => {
    const rows = await repo.search('示意', { limit: 50 });
    const { statuses } = await repo.venueStatuses(rows.map((r) => r.id));
    expect(rows).toHaveLength(DEMO_VENUES.length);
    for (const { id, status, recruitmentStatus, recruitmentLastDay, description } of rows) {
      expect([id, { status, recruitmentStatus, recruitmentLastDay, description }]).toEqual([id, statuses.get(id)]);
    }
    expect(rows.some((r) => r.recruitmentStatus === 'open' && r.recruitmentLastDay && r.description)).toBe(true);
  });

  it('venueStatuses：沒有收藏 → 空的結果；取消時丟出 AbortError', async () => {
    expect(await repo.venueStatuses([])).toEqual({ checked: new Set(), statuses: new Map(), failed: 0 });
    const slow = new MockVenueRepository({ latencyMs: 50 });
    const ctrl = new AbortController();
    const p = slow.venueStatuses([WURI_PAUSED.id], { signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('離線（ADR-0016 §4：示意資料也要看得到離線畫面）', () => {
  it('預設一律有網路（沒傳 isOnline 的既有測試不受影響）', async () => {
    const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW });
    expect((await r.countsByCounty()).length).toBeGreaterThan(0);
  });

  it('離線時每一種讀取都回「連不上伺服器」（status 0、分類 network，和 Supabase 版一樣）', async () => {
    const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW, isOnline: () => false });
    const id = DEMO_VENUES[0].id;
    const calls: [string, () => Promise<unknown>][] = [
      ['listByDistrict', () => r.listByDistrict(DEMO_VENUES[0].districtCode)],
      ['countsByCounty', () => r.countsByCounty()],
      ['countsByDistrict', () => r.countsByDistrict(DEMO_VENUES[0].districtCode.slice(0, 5))],
      ['getVenue', () => r.getVenue(id)],
      ['search', () => r.search('市場')],
      ['nearby', () => r.nearby(120.68, 24.14, 5000)],
      ['inBBox', () => r.inBBox({ minLng: 120, minLat: 23.9, maxLng: 121.5, maxLat: 24.5 })],
      ['recentFeePlans', () => r.recentFeePlans(10)],
      ['findVenues', () => r.findVenues({})],
      ['recruitmentNotices', () => r.recruitmentNotices([id])],
    ];
    for (const [name, call] of calls) {
      let caught: unknown = null;
      try {
        await call();
      } catch (e) {
        caught = e;
      }
      expect([name, caught instanceof RepositoryError]).toEqual([name, true]);
      expect([name, (caught as RepositoryError).status]).toEqual([name, 0]);
      expect([name, classifyApiError(caught)]).toEqual([name, 'network']);
    }
  });

  it('venueStatuses 離線時和 Supabase 版一樣不丟錯：全部算沒讀到（failed），不會被當成已下架', async () => {
    const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW, isOnline: () => false });
    const lookup = await r.venueStatuses([DEMO_VENUES[0].id, DEMO_VENUES[1].id, 'tc-e01']);
    expect(lookup.failed).toBe(2);
    expect(lookup.checked.size).toBe(0);
    expect(lookup.statuses.size).toBe(0);
  });

  it('每次請求當下才看連線：恢復連線後同一個 repository 就讀得到', async () => {
    let online = false;
    const r = new MockVenueRepository({ latencyMs: 0, now: () => NOW, isOnline: () => online });
    await expect(r.getVenue(DEMO_VENUES[0].id)).rejects.toBeInstanceOf(RepositoryError);
    online = true;
    expect((await r.getVenue(DEMO_VENUES[0].id))?.id).toBe(DEMO_VENUES[0].id);
  });

  it('離線時取消請求：一樣是取消（AbortError），不是連線錯誤', async () => {
    const r = new MockVenueRepository({ latencyMs: 50, isOnline: () => false });
    const ctrl = new AbortController();
    const p = r.countsByCounty({ signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
