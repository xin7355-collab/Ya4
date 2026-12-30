import { describe, expect, it, jest } from '@jest/globals';

import { getCounty } from '@/features/map/adminAreas';
import { venueRecruitmentLastDay, venueRecruitmentStatus } from '@/lib/recruitment';
import {
  checkStallSearchInput,
  compareCodePoints,
  parseStallQuery,
  searchStallItemsLocal,
  StallSearchInputError,
  type StallSearchListRow,
  type StallSearchVenueRow,
} from '@/lib/stallSearch';
import { mapStallSearchResult, toSearchStallItemsRpcParams } from '@/services/repositories/supabaseMappers';
import type { RecruitmentStatus, StallListKind, StallSearchGroup, StallSearchResult, VenueStatus } from '@/types/domain';

/**
 * 「我要賣什麼」：前端與 DB 共用的案例（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的邏輯」、ADR-0020）。
 * 同一份 JSON 也嵌在 supabase/tests/64_stall_search_shared.sql，由 `npm run db:test` 對 search_stall_items 跑一次。
 * 改 JSON 後執行 `npm run db:gen-stall`。
 *
 * 這裡檢查：
 * 1. 案例的參數就是 App 會送出的參數（toSearchStallItemsRpcParams）；成功的查詢 parseStallQuery 判斷可以送、送的就是這個字
 *    → SQL 那邊測到的，就是正式版會收到的請求
 * 2. 示意資料模式（searchStallItemsLocal）的結果＝expected：三組依序、各有幾個現在能報名、決定結果的清單、符合的攤數與項目、
 *    no_data、coverage；每個場地的招商狀態、最後一天、說明照案例
 * 3. 錯誤的查詢：丟出 StallSearchInputError，訊息＝DB 的 PT400 訊息（畫面送出前的 parseStallQuery 也擋得下來）
 * 4. Supabase 的 mapper：照 DB 形狀組出來的結果轉回來＝示意資料模式的結果（DB 形狀的欄位由 SQL 測試 64 逐一核對）
 * 5. 案例還留著這次要防的情況（多份清單的挑法、字碼排序會對調的名稱與營業項目、草稿／歇業／刪除、能報名的排前面），
 *    以免日後改案例時刪掉
 */
// 讀測試資料檔：與 findShared.test.ts 相同，不載入 @types/node，只宣告用到的最小介面
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const join = (...parts: string[]) => parts.join('/');
const FIXTURE_PATH = join(__dirname, 'fixtures', 'stall_search_cases.json');
const SQL_TEST_PATH = join(__dirname, '..', '..', '..', 'supabase', 'tests', '64_stall_search_shared.sql');
const fixtureText = readFileSync(FIXTURE_PATH, 'utf8').replace(/\r\n/g, '\n').trim();

interface FixtureVenue {
  key: string;
  id: string;
  name: string;
  district_code: string;
  status: VenueStatus;
  deleted?: true;
  description?: string;
  /** 沒寫＝沒有招商 */
  recruitments?: { status: RecruitmentStatus; apply_from?: string; apply_until?: string; deadline_at?: string }[];
  expected?: { recruitment_status: RecruitmentStatus; recruitment_last_day: string | null };
}
interface FixtureList {
  key: string;
  venue: string;
  id: string;
  kind: StallListKind;
  is_complete: boolean;
  as_of: string;
  total_stalls: number;
  vacant_stalls: number | null;
  items: [string, number][];
}
/** [場地代號, 清單代號, 符合攤數, 符合項目] */
type ExpectedRow = [string, string, number, [string, number][]];
interface ExpectedGroup {
  total: number;
  recruiting: number;
  venues: ExpectedRow[];
}
interface Expected {
  sold: ExpectedGroup;
  not_listed: ExpectedGroup;
  unknown: ExpectedGroup;
  no_data: number;
  coverage: [string, number][];
}
interface FixtureQuery {
  name: string;
  params: { p_query: string; p_county_code?: string; p_limit?: number };
  expected?: Expected;
  error?: string;
}
const shared = JSON.parse(fixtureText) as { venues: FixtureVenue[]; lists: FixtureList[]; queries: FixtureQuery[] };

// 案例的截止日不是 2020 年就是 2099 年，今天是哪一天都一樣（gen-stall-cases.mjs 檢查）
const NOW = new Date('2026-12-31T04:00:00Z');
const venueRows: StallSearchVenueRow[] = shared.venues.map((v) => {
  // 示意資料模式（local.ts currentFields）也是這樣算
  const recruitments = (v.recruitments ?? []).map((r) => ({
    status: r.status,
    deadlineAt: r.deadline_at ?? null,
    applyUntil: r.apply_until ?? null,
  }));
  return {
    id: v.id,
    shortId: null,
    name: v.name,
    districtCode: v.district_code,
    status: v.status,
    isDemo: false,
    recruitmentStatus: venueRecruitmentStatus(recruitments, NOW),
    recruitmentLastDay: venueRecruitmentLastDay(recruitments, NOW),
    description: v.description ?? null,
    deleted: v.deleted === true,
  };
});
const venueKeyById = new Map(shared.venues.map((v) => [v.id, v.key]));
const venueById = new Map(shared.venues.map((v) => [v.id, v]));
const venueIdByKey = new Map(shared.venues.map((v) => [v.key, v.id]));
const listRows: StallSearchListRow[] = shared.lists.map((l) => ({
  id: l.id,
  venueId: venueIdByKey.get(l.venue) as string,
  kind: l.kind,
  isComplete: l.is_complete,
  asOf: l.as_of,
  totalStalls: l.total_stalls,
  vacantStalls: l.vacant_stalls,
  items: l.items.map(([label, stallCount]) => ({ label, stallCount })),
}));

/** 示意資料模式查縣市代碼的方式（Mock 資料層也這樣查） */
const countyExists = (code: string) => getCounty(code) !== null;

/** 結果 → 案例的寫法（清單用種類、完整、日期、總攤數、空攤數對回代號：與 SQL 測試相同的作法） */
function compactGroup(g: StallSearchGroup): ExpectedGroup {
  return {
    total: g.total,
    recruiting: g.recruiting,
    venues: g.venues.map((v) => {
      const vk = venueKeyById.get(v.venueId) ?? '（不是案例的場地）';
      const lists = shared.lists.filter(
        (l) =>
          l.venue === vk &&
          l.kind === v.list.kind &&
          l.is_complete === v.list.isComplete &&
          l.as_of === v.list.asOf &&
          l.total_stalls === v.list.totalStalls &&
          l.vacant_stalls === v.list.vacantStalls,
      );
      const lk = lists.length === 1 ? lists[0].key : '（對不到清單）';
      return [vk, lk, v.matchedStalls, v.matchedItems.map((i): [string, number] => [i.label, i.stallCount])];
    }),
  };
}
function compact(r: StallSearchResult): Expected {
  return {
    sold: compactGroup(r.sold),
    not_listed: compactGroup(r.notListed),
    unknown: compactGroup(r.unknown),
    no_data: r.noData,
    coverage: r.coverage.map((c): [string, number] => [c.countyCode, c.venues]),
  };
}

/** 示意資料模式的結果 → DB 回傳的形狀（search_stall_items 的 jsonb；欄位名稱由 SQL 測試 64 核對） */
function toDbShape(r: StallSearchResult) {
  const group = (g: StallSearchGroup) => ({
    total: g.total,
    recruiting: g.recruiting,
    venues: g.venues.map((v) => ({
      venue_id: v.venueId,
      short_id: v.shortId,
      name: v.name,
      district_code: v.districtCode,
      status: v.status,
      is_demo: v.isDemo,
      recruitment_status: v.recruitmentStatus,
      recruitment_last_day: v.recruitmentLastDay,
      description: v.description,
      list: {
        kind: v.list.kind,
        is_complete: v.list.isComplete,
        as_of: v.list.asOf,
        total_stalls: v.list.totalStalls,
        vacant_stalls: v.list.vacantStalls,
      },
      matched_stalls: v.matchedStalls,
      matched_items: v.matchedItems.map((i) => ({ label: i.label, stall_count: i.stallCount })),
    })),
  });
  return {
    sold: group(r.sold),
    not_listed: group(r.notListed),
    unknown: group(r.unknown),
    no_data: r.noData,
    coverage: r.coverage.map((c) => ({ county_code: c.countyCode, venues: c.venues })),
  };
}

const okQueries = shared.queries.filter((q) => q.expected !== undefined);
const errorQueries = shared.queries.filter((q) => q.error !== undefined);

describe('「我要賣什麼」共用案例：成功的查詢', () => {
  it.each(okQueries.map((q) => [q.name, q] as const))('%s', (_name, q) => {
    const { p_query, p_county_code, p_limit } = q.params;
    // 1. 畫面送得出這個字，送的就是它；App 送出的參數＝案例的參數（全國送 null、沒指定每組幾個就不送）
    const parsed = parseStallQuery(p_query);
    expect(parsed).toEqual({ kind: 'ok', text: p_query, norm: expect.any(String) });
    const opts = { countyCode: p_county_code ?? null, ...(p_limit !== undefined ? { limit: p_limit } : {}) };
    expect(toSearchStallItemsRpcParams(parsed.kind === 'ok' ? parsed.text : '', opts)).toEqual({
      p_query,
      p_county_code: p_county_code ?? null,
      ...(p_limit !== undefined ? { p_limit } : {}),
    });

    // 2. 示意資料模式的結果＝expected
    const result = searchStallItemsLocal(venueRows, listRows, p_query, opts, countyExists);
    expect(compact(result)).toEqual(q.expected);
    // 場地的其他欄位照案例
    for (const v of [...result.sold.venues, ...result.notListed.venues, ...result.unknown.venues]) {
      const fx = venueById.get(v.venueId);
      expect(fx).toBeDefined();
      expect({
        name: v.name,
        districtCode: v.districtCode,
        status: v.status,
        recruitmentStatus: v.recruitmentStatus,
        recruitmentLastDay: v.recruitmentLastDay,
        description: v.description,
      }).toEqual({
        name: fx?.name,
        districtCode: fx?.district_code,
        status: fx?.status,
        recruitmentStatus: fx?.expected?.recruitment_status ?? null,
        recruitmentLastDay: fx?.expected?.recruitment_last_day ?? null,
        description: fx?.description ?? null,
      });
    }

    // 4. Supabase 的 mapper：DB 形狀 → 同一個結果
    expect(mapStallSearchResult(JSON.parse(JSON.stringify(toDbShape(result))))).toEqual(result);
  });
});

describe('「我要賣什麼」共用案例：錯誤的查詢', () => {
  it.each(errorQueries.map((q) => [q.name, q] as const))('%s', (_name, q) => {
    const { p_query, p_county_code, p_limit } = q.params;
    const opts = { countyCode: p_county_code ?? null, ...(p_limit !== undefined ? { limit: p_limit } : {}) };
    // 3. 與 DB 同一句訊息（示意資料模式回同樣的錯誤）
    expect(() => checkStallSearchInput(p_query, opts, countyExists)).toThrow(new StallSearchInputError(q.error as string));
    expect(() => searchStallItemsLocal(venueRows, listRows, p_query, opts, countyExists)).toThrow(StallSearchInputError);
    // 查詢字的錯誤：畫面送出前就擋下（不會送出去才收到籠統的「查詢條件不正確」）
    if (q.error !== '縣市代碼不對' && q.error !== '每組一次列 1–50 個場地') {
      expect(parseStallQuery(p_query).kind).not.toBe('ok');
    }
  });
});

describe('「我要賣什麼」共用案例：案例涵蓋度（日後改案例時不能把這些刪掉）', () => {
  const groupsOf = (e: Expected) => [e.sold, e.not_listed, e.unknown];
  const listsOfVenue = (vk: string) => shared.lists.filter((l) => l.venue === vk);
  const utf16Flips = (a: string, b: string) => Math.sign(compareCodePoints(a, b)) !== Math.sign(a < b ? -1 : a > b ? 1 : 0);

  it('同一場地多份清單：有一份「不是最新」的清單決定結果（新的判斷不了，往舊的看）', () => {
    const found = okQueries.some((q) =>
      groupsOf(q.expected as Expected).some((g) =>
        g.venues.some(([vk, lk]) => listsOfVenue(vk).some((l) => l.as_of > (shared.lists.find((x) => x.key === lk)?.as_of ?? ''))),
      ),
    );
    expect(found).toBe(true);
  });

  it('同一場地：舊清單有人賣、新清單沒有寫到 → 以新的為準（清冊上沒有寫到）', () => {
    const found = okQueries.some((q) =>
      (q.expected as Expected).not_listed.venues.some(([vk]) => {
        const lists = listsOfVenue(vk);
        return lists.length > 1 && lists.some((l) => l.items.some(([label]) => label.includes(q.params.p_query)));
      }),
    );
    expect(found).toBe(true);
  });

  it('同一天、同一種、都有人賣 → 依清單 id（有一組 id 小的排在案例後面）', () => {
    const v = shared.venues.find((x) => {
      const lists = listsOfVenue(x.key);
      return lists.length === 2 && lists[0].as_of === lists[1].as_of && lists[0].kind === lists[1].kind && lists[0].id > lists[1].id;
    });
    expect(v).toBeDefined();
  });

  it('名稱：同一組裡有 UTF-16 與字碼順序相反的一對，也有空白會被語系排序忽略的一對', () => {
    const names = (rows: ExpectedRow[]) => rows.map(([vk]) => shared.venues.find((v) => v.key === vk)?.name ?? '');
    const pairs = okQueries.flatMap((q) =>
      groupsOf(q.expected as Expected).flatMap((g) => {
        const ns = names(g.venues);
        return ns.flatMap((a, i) => ns.slice(i + 1).map((b) => [a, b] as const));
      }),
    );
    expect(pairs.some(([a, b]) => utf16Flips(a, b))).toBe(true);
    expect(pairs.some(([a, b]) => a.includes(' ') && Math.sign(compareCodePoints(a, b)) !== Math.sign(compareCodePoints(a.replace(/ /g, ''), b)))).toBe(true);
  });

  it('營業項目：同攤數的符合項目裡有 UTF-16 與字碼順序相反的一對', () => {
    const found = okQueries.some((q) =>
      (q.expected as Expected).sold.venues.some(([, , , items]) =>
        items.some(([a, n], i) => items.slice(i + 1).some(([b, m]) => n === m && utf16Flips(a, b))),
      ),
    );
    expect(found).toBe(true);
  });

  it('草稿、已歇業、已刪除的場地都有清單（測得到「不算」），暫停營業的也有清單（測得到「算」）', () => {
    const hasList = (v: FixtureVenue) => shared.lists.some((l) => l.venue === v.key);
    expect(shared.venues.some((v) => v.status === 'draft' && hasList(v))).toBe(true);
    expect(shared.venues.some((v) => v.status === 'permanently_closed' && hasList(v))).toBe(true);
    expect(shared.venues.some((v) => v.deleted === true && hasList(v))).toBe(true);
    expect(shared.venues.some((v) => v.status === 'temporarily_closed' && hasList(v))).toBe(true);
  });

  it('現在能報名的排前面：沒有寫到、看不出來兩組都有不靠名稱與攤數就排到最前面的；有人賣那組沒有跟著動', () => {
    const canApply = (vk: string) => {
      const v = shared.venues.find((x) => x.key === vk);
      return v?.status === 'published' && ['open', 'always_open'].includes(v.expected?.recruitment_status ?? '');
    };
    const lastDay = (vk: string) => shared.venues.find((x) => x.key === vk)?.expected?.recruitment_last_day ?? null;
    const nameOf = (vk: string) => shared.venues.find((x) => x.key === vk)?.name ?? '';
    const stalls = (lk: string) => shared.lists.find((l) => l.key === lk)?.total_stalls ?? 0;
    const e = okQueries.find((q) => q.params.p_query === '地瓜球' && !q.params.p_county_code && !q.params.p_limit)?.expected as Expected;

    // 沒有寫到：前三個能報名（兩個有截止日、一個沒有），第二、三個只有 1 攤，攤數比它們多的排在後面
    expect(e.not_listed.venues.map(([vk]) => canApply(vk))).toEqual([true, true, true, false, false, false, false]);
    expect(e.not_listed.venues.slice(0, 3).map(([vk]) => lastDay(vk) !== null)).toEqual([true, true, false]);
    for (const i of [1, 2]) expect(stalls(e.not_listed.venues[i][1])).toBeLessThan(stalls(e.not_listed.venues[3][1]));
    // 看不出來：前兩個照名稱都該排在第三個後面
    expect(e.unknown.venues.map(([vk]) => canApply(vk))).toEqual([true, true, false, false, false]);
    for (const [vk] of e.unknown.venues.slice(0, 2)) expect(compareCodePoints(nameOf(vk), nameOf(e.unknown.venues[2][0]))).toBeGreaterThan(0);
    // 暫停營業的不算能報名：截止日比誰都早，還是照攤數排在最後
    const paused = shared.venues.find((v) => v.status === 'temporarily_closed' && v.expected?.recruitment_status === 'open');
    expect(paused?.expected?.recruitment_last_day).toMatch(/^2099-01/);
    expect(e.not_listed.venues.at(-1)?.[0]).toBe(paused?.key);
    // 有人賣：能報名的攤數少，還是排在後面
    const sold = okQueries.find((q) => q.params.p_query === '蔬菜')?.expected?.sold.venues ?? [];
    expect(sold.findIndex(([vk]) => canApply(vk))).toBeGreaterThan(0);
    expect(sold.map(([, , n]) => n)).toEqual([...sold.map(([, , n]) => n)].sort((a, b) => b - a));
  });

  it('同一天截止的兩個依總攤數排：有一對照名稱會反過來', () => {
    const venueOf = (row: ExpectedRow) => venueById.get(venueIdByKey.get(row[0]) ?? '') as FixtureVenue;
    const stalls = (row: ExpectedRow) => shared.lists.find((l) => l.key === row[1])?.total_stalls ?? 0;
    const found = okQueries.some((q) => {
      const rows = (q.expected as Expected).not_listed.venues;
      return rows.slice(1).some((b, i) => {
        const a = rows[i];
        const day = venueOf(a).expected?.recruitment_last_day;
        return (
          Boolean(day) &&
          day === venueOf(b).expected?.recruitment_last_day &&
          stalls(a) > stalls(b) &&
          compareCodePoints(venueOf(a).name, venueOf(b).name) > 0
        );
      });
    });
    expect(found).toBe(true);
  });

  it('三組、no_data、縣市條件、每組上限、DB 預設都有被測到', () => {
    expect(okQueries.some((q) => (q.expected as Expected).sold.total > 0)).toBe(true);
    expect(okQueries.some((q) => (q.expected as Expected).not_listed.total > 0)).toBe(true);
    expect(okQueries.some((q) => (q.expected as Expected).unknown.total > 0)).toBe(true);
    expect(okQueries.some((q) => (q.expected as Expected).no_data > 0)).toBe(true);
    expect(okQueries.some((q) => q.params.p_county_code !== undefined)).toBe(true);
    expect(okQueries.some((q) => q.params.p_limit !== undefined && groupsOf(q.expected as Expected).some((g) => g.total > g.venues.length))).toBe(true);
    expect(okQueries.some((q) => q.params.p_limit === undefined)).toBe(true);
  });

  it('五種錯誤訊息都有案例', () => {
    expect(new Set(errorQueries.map((q) => q.error)).size).toBe(5);
  });
});

describe('SQL 測試與 JSON 原文同步', () => {
  it('SQL 測試嵌入的內容與 JSON 原文一致（沒忘記執行 npm run db:gen-stall）', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8').replace(/\r\n/g, '\n');
    const begin = sql.indexOf('-- >>> stall_search_cases.json');
    const end = sql.indexOf('-- <<< stall_search_cases.json');
    expect(begin).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(begin);
    const embedded = sql.slice(begin, end);
    const open = embedded.indexOf('$cases$\n');
    const close = embedded.lastIndexOf('\n$cases$::jsonb');
    expect(open).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(open);
    expect(embedded.slice(open + '$cases$\n'.length, close)).toBe(fixtureText);
  });
});
