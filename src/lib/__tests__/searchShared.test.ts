import { describe, expect, it, jest } from '@jest/globals';

import { getDistrict } from '@/features/map/adminAreas';
import { getVenueSearchPlaces } from '@/features/search/venueSearchPlaces';
import { roadNumberForms } from '@/lib/roadNumberForms';
import { searchVenuesLocal, type SearchableVenue } from '@/lib/venueSearch';
import { mapVenueSearchRow } from '@/services/repositories/supabaseMappers';
import type { VenueStatus } from '@/types/domain';

/**
 * 場地搜尋：前端與 DB 共用的案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的篩選邏輯」）。
 * 同一份 JSON 也嵌在 supabase/tests/22_search_shared.sql，由 `npm run db:test` 對 search_venues 跑一次。
 * 改 JSON 後執行 `npm run db:gen-search`。
 *
 * 這裡檢查：
 * 1. SQL 測試裡嵌的就是這份 JSON（忘了重新產生會在這裡失敗）
 * 2. 示意資料模式（searchVenuesLocal）依序回傳的 [代號, rank]＝expected（rank 換成 DB 的寫法比）
 * 3. 路名數字的每一種寫法（roadNumberForms）＝案例的 number_forms（DB 的 road_number_forms 跑同一份）
 * 4. 正式版的 rank 換算（mapVenueSearchRow：DB 1–5 → 前端 0–4）和示意資料模式一致
 * 5. 案例本身還留著這次要防的情況（俗稱、縣市／區名開頭、舊縣市名、只是那裡的夜市、不該找到的…），以免日後改案例時刪掉
 */
// 讀測試資料檔：與 findShared.test.ts 相同，不載入 @types/node，只宣告用到的最小介面
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const join = (...parts: string[]) => parts.join('/');
const FIXTURE_PATH = join(__dirname, 'fixtures', 'search_cases.json');
const SQL_TEST_PATH = join(__dirname, '..', '..', '..', 'supabase', 'tests', '22_search_shared.sql');
const fixtureText = readFileSync(FIXTURE_PATH, 'utf8').replace(/\r\n/g, '\n').trim();

interface FixtureVenue {
  key: string;
  id: string;
  name: string;
  aliases: string[];
  venue_kind: string;
  /** 沒寫＝還沒有營業時間資料 */
  session_types?: string[];
  address: string | null;
  district_code: string;
  lng: number;
  lat: number;
  status: VenueStatus;
}
interface FixtureQuery {
  q: string;
  county?: string;
  limit?: number;
  /** 連暫停營業、已歇業的也列（DB 的 p_include_closed）；沒寫＝不列 */
  include_closed?: true;
  note: string;
  expected: [string, number][];
}
interface FixtureNumberForms {
  text: string;
  forms: string[];
  note: string;
}
const doc = JSON.parse(fixtureText) as { venues: FixtureVenue[]; queries: FixtureQuery[]; number_forms: FixtureNumberForms[] };

const keyById = new Map(doc.venues.map((v) => [v.id, v.key]));

function toSearchable(v: FixtureVenue): SearchableVenue {
  const d = getDistrict(v.district_code);
  if (!d) throw new Error(`案例「${v.key}」的行政區 ${v.district_code} 不在地圖資產裡`);
  return {
    id: v.id,
    name: v.name,
    aliases: v.aliases,
    address: v.address,
    venueKind: v.venue_kind,
    sessionTypes: v.session_types ?? [],
    status: v.status,
    countyCode: d.countyCode,
    districtCode: d.code,
    countyName: d.countyName,
    districtName: d.name,
    lng: v.lng,
    lat: v.lat,
    isDemo: false,
  };
}

const venues = doc.venues.map(toSearchable);

/** 示意資料模式的結果，寫成案例的樣子：[代號, DB 的 rank] */
function localRows(q: FixtureQuery) {
  return searchVenuesLocal(venues, q.q, getVenueSearchPlaces(), {
    countyCode: q.county ?? null,
    limit: q.limit,
    includeClosed: q.include_closed,
  });
}

function localResult(q: FixtureQuery): [string, number][] {
  return localRows(q).map((r) => [keyById.get(r.id) ?? `（不是案例的場地 ${r.id}）`, r.rank + 1]);
}

describe('場地搜尋共用案例（search_cases.json）', () => {
  it('SQL 測試 22 嵌的就是這份 JSON（改 JSON 後要執行 npm run db:gen-search）', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8').replace(/\r\n/g, '\n');
    const m = /-- >>> search_cases\.json\n[\s\S]*?\nselect \$cases\$\n([\s\S]*?)\n\$cases\$::jsonb as doc;\n-- <<< search_cases\.json/.exec(sql);
    expect(m?.[1]).toBe(fixtureText);
  });

  it.each(
    doc.queries.map(
      (q) =>
        [`${q.q}${q.county ? `（限 ${q.county}）` : ''}${q.limit ? `（${q.limit} 筆）` : ''}${q.include_closed ? '（含暫停與歇業）' : ''}`, q] as const,
    ),
  )('示意資料模式：%s', (_label, q) => {
    expect(localResult(q)).toEqual(q.expected);
  });

  it('含暫停與歇業（include_closed）：營業中的結果一筆不差、一律在前面，每一筆都帶對的營業狀態', () => {
    const statusById = new Map(doc.venues.map((v) => [v.id, v.status]));
    let withClosed = 0;
    for (const q of doc.queries) {
      const open = localRows({ ...q, limit: 50, include_closed: undefined });
      const all = localRows({ ...q, limit: 50, include_closed: true });
      expect(open.every((r) => r.status === 'published')).toBe(true);
      expect(all.slice(0, open.length)).toEqual(open);
      const rest = all.slice(open.length);
      expect(rest.every((r) => r.status === 'temporarily_closed' || r.status === 'permanently_closed')).toBe(true);
      for (const r of all) expect(r.status).toBe(statusById.get(r.id));
      if (rest.length > 0) withClosed += 1;
    }
    expect(withClosed).toBeGreaterThanOrEqual(8);
  });

  it.each(doc.number_forms.map((f) => [f.text, f] as const))('路名數字的每一種寫法：%s', (_text, f) => {
    expect(roadNumberForms(f.text)).toEqual(f.forms);
  });

  it('正式版的 rank 換算與示意資料模式一致：DB 1–5 → 前端 0–4', () => {
    for (const r of [1, 2, 3, 4, 5]) expect(mapVenueSearchRow({ id: 'v', rank: r }).rank).toBe(r - 1);
  });

  it('案例還涵蓋這次要防的情況', () => {
    const qs = doc.queries;
    const ranks = new Set(qs.flatMap((q) => q.expected.map(([, r]) => r)));
    // 五種 rank 都有
    expect([...ranks].sort()).toEqual([1, 2, 3, 4, 5]);
    // 創辦人轉來的比對裡被當成「缺漏」的俗稱
    for (const q of ['六合夜市', '水仙宮市場', '開元市場', '新化市場', '基隆廟口', '廟口夜市', '新莊第一市場']) {
      expect(qs.find((x) => x.q === q)?.expected.length ?? 0).toBeGreaterThan(0);
    }
    // 不該找到的：沒有官方依據的俗名、地址、太短
    for (const q of ['瑞豐夜市', '中山夜市', '東夜市', '基隆廟']) expect(qs.find((x) => x.q === q)?.expected).toEqual([]);
    // 暫停營業、已歇業（20261226000008）：沒帶 include_closed 不列；帶了照名稱找得到、排在營業中的後面；縣市＋夜市不列
    const closedKeys = new Set(doc.venues.filter((v) => v.status !== 'published' && v.status !== 'draft').map((v) => v.key));
    expect(new Set(doc.venues.map((v) => v.status)).size).toBe(4);
    expect(qs.some((q) => !q.include_closed && q.expected.some(([k]) => closedKeys.has(k)))).toBe(false);
    expect(qs.find((x) => x.q === '頭份中山市場' && x.include_closed)?.expected).toEqual([['頭份中山暫停', 4]]);
    const firstMarket = qs.find((x) => x.q === '第一市場' && x.include_closed && !x.limit && !x.county)?.expected ?? [];
    expect(firstMarket.findIndex(([k]) => closedKeys.has(k))).toBe(firstMarket.filter(([k]) => !closedKeys.has(k)).length);
    expect(qs.find((x) => x.q === '屏東夜市' && x.include_closed)?.expected.some(([k]) => closedKeys.has(k))).toBe(false);
    // 縣市篩選、筆數上限、舊縣市名、草稿
    expect(qs.some((q) => q.county !== undefined && q.expected.length === 0)).toBe(true);
    expect(qs.some((q) => q.limit !== undefined)).toBe(true);
    expect(qs.some((q) => q.q.startsWith('臺中縣') || q.q.startsWith('台北縣'))).toBe(true);
    expect(doc.venues.some((v) => v.status !== 'published')).toBe(true);
    // 原本的結果（1–3）和拆解比對（4–5）同時出現時，原本的在前面
    expect(qs.some((q) => q.expected.some(([, r]) => r <= 3) && q.expected.some(([, r]) => r >= 4))).toBe(true);
    // 新竹、嘉義（簡稱就是全名）去掉市／縣也拆得開（20261213000001）；舊名不去字
    for (const q of ['新竹竹蓮市場', '嘉義文化路夜市']) {
      expect(qs.find((x) => x.q === q)?.expected.length ?? 0).toBeGreaterThan(0);
    }
    expect(qs.find((x) => x.q === '台北新莊第一市場')?.expected).toEqual([]);
    // 路名數字的兩種寫法、市集的平常叫法（20261225000003）
    for (const q of ['延平北路三段', '大墩11街', '六合2路夜市', '花博市集', '建國玉市']) {
      expect(qs.find((x) => x.q === q)?.expected.length ?? 0).toBeGreaterThan(0);
    }
    // 攤集區只是「可能是」市場：一定排最後一級；「…夜市」不對到攤集區；只打「假日市集」不會列出全部
    expect(qs.find((x) => x.q === '智光市場')?.expected).toEqual([['智光', 5]]);
    for (const q of ['智光夜市', '假日市集', '大墩1街']) expect(qs.find((x) => x.q === q)?.expected).toEqual([]);
    // 早市、黃昏市場、夜市看營業時段（20261226000002）：確定是 4、不知道或整天都開 5、已經知道是別種時段的不列
    expect(qs.find((x) => x.q === '南州早市')?.expected).toEqual([['南州公有', 4]]);
    for (const q of ['崁頂早市', '新園早市', '新園黃昏市場']) expect(qs.find((x) => x.q === q)?.expected[0]?.[1]).toBe(5);
    expect(qs.find((x) => x.q === '林邊早市')?.expected).toEqual([]);
    expect(new Set(doc.venues.flatMap((v) => v.session_types ?? ['沒有'])).size).toBeGreaterThanOrEqual(5);
    // 同一種地方的不同寫法：攤販集中場／集中區／攤集區、直銷中心、商場、菜市場
    for (const q of ['港埔路攤販集中場', '永大攤集區', '中芸漁港直銷中心', '公有中洲商場', '林邊菜市場']) {
      expect(qs.find((x) => x.q === q)?.expected[0]?.[1]).toBe(4);
    }
    // 區名不比到別的字裡面：「攤販集中區」的「中區」、「大新市場」的「新市」
    expect(doc.venues.some((v) => v.name.includes('集中區')) && doc.venues.some((v) => v.name === '大新市場')).toBe(true);
    for (const q of ['中區夜市', '台中中區夜市']) expect(qs.find((x) => x.q === q)?.expected.map(([k]) => k)).not.toContain('旱溪');
    expect(qs.find((x) => x.q === '新市市場')?.expected).toEqual([['新市公有', 4]]);
    // 區名後面接「路」是路名：不拆
    expect(qs.find((x) => x.q === '大同路3段攤販集中場')?.expected).toEqual([]);
    expect(qs.find((x) => x.q === '大同延平北路攤販集中場')?.expected).toEqual([['延三', 4]]);
  });

  it('縣市名稱清單（示意資料模式）：新竹、嘉義的市與縣都有去掉市／縣的開頭；舊名不去字、名稱不重複', () => {
    const byCode = new Map(getVenueSearchPlaces().counties.map((c) => [c.code, c.names]));
    for (const [code, stem] of [
      ['10018', '新竹'],
      ['10004', '新竹'],
      ['10020', '嘉義'],
      ['10010', '嘉義'],
      ['09007', '連江'],
    ] as const) {
      expect(byCode.get(code)).toContain(stem);
    }
    // 新北市的舊名臺北縣不會變成「臺北」（那是臺北市的開頭）
    expect(byCode.get('65000')).toContain('臺北縣');
    expect(byCode.get('65000')).not.toContain('臺北');
    for (const names of byCode.values()) expect(new Set(names).size).toBe(names.length);
  });
});
