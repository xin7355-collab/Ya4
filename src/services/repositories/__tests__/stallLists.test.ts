import { describe, expect, it, jest } from '@jest/globals';
import type { SupabaseClient } from '@supabase/supabase-js';

import { DEMO_STALL_LISTS } from '@/data/demo/stallLists';
import { DEMO_VENUE_IDS, DEMO_VENUES } from '@/data/demo/venues';
import { classifyApiError } from '@/lib/apiError';
import { RequestQueue } from '@/lib/requestQueue';
import { compareStallItems } from '@/lib/stallSearch';
import { MockVenueRepository } from '@/services/repositories/mock';
import { SupabaseVenueRepository } from '@/services/repositories/supabase';
import { mapVenueStallLists } from '@/services/repositories/supabaseMappers';
import { RepositoryError } from '@/services/repositories/types';

/**
 * 攤位營業項目的資料層（ADR-0020）：
 * - 示意資料模式與 seed 03 的示意清單內容相同（e2e 與 iPhone 示意版看到的，和本機資料庫一樣）
 * - 示意資料模式的兩個方法：排序、看不到的場地、離線、參數錯誤（與 DB 同訊息、PT400、不重試）
 * - Supabase 版：呼叫哪個 RPC、送什麼參數、short_id 不送、結果怎麼轉
 * 查詢規則本身由共用案例（stallSearchShared.test.ts＋SQL 測試 64）檢查。
 */

declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const SEED_PATH = [__dirname, '..', '..', '..', '..', 'supabase', 'seed', '03_demo_taichung.sql'].join('/');

const repo = new MockVenueRepository({ latencyMs: 0 });

describe('示意攤位清單＝seed 03 的示意清單', () => {
  /** 從 seed 03 讀出四份清單（依 id 順序）與各自的營業項目 */
  function seedLists() {
    const sql = readFileSync(SEED_PATH, 'utf8');
    const listBlock = /insert into public\.venue_stall_lists[\s\S]*?values([\s\S]*?)on conflict do nothing;/.exec(sql)?.[1] ?? '';
    const itemBlock = /insert into public\.venue_stall_list_items[^\n]*values([\s\S]*?)on conflict do nothing;/.exec(sql)?.[1] ?? '';
    const lists = [
      ...listBlock.matchAll(
        /\('([0-9a-f-]{36})', '[0-9a-f-]{36}',\s*'[0-9a-f-]{36}', '([^']+)', '(items|categories)', (true|false), '(\d{4}-\d{2}-\d{2})', (\d+), (\d+|null)\)/g,
      ),
    ].map((m) => ({
      id: m[1],
      datasetUrl: m[2],
      kind: m[3],
      isComplete: m[4] === 'true',
      asOf: m[5],
      totalStalls: Number(m[6]),
      vacantStalls: m[7] === 'null' ? null : Number(m[7]),
    }));
    const items = [...itemBlock.matchAll(/\('([0-9a-f-]{36})', '([^']+)', (\d+)\)/g)].map((m) => ({
      listId: m[1],
      label: m[2],
      stallCount: Number(m[3]),
    }));
    return lists.map((l) => ({
      ...l,
      items: items
        .filter((i) => i.listId === l.id)
        .map(({ label, stallCount }) => ({ label, stallCount }))
        .sort(compareStallItems),
    }));
  }

  it('四份清單的種類、是否完整、資料日期、攤數、營業項目都相同', () => {
    const seed = seedLists();
    expect(seed).toHaveLength(4);
    expect(seed.flatMap((l) => l.items).length).toBe(28);
    const app = DEMO_STALL_LISTS.map((l) => ({
      datasetUrl: l.datasetUrl,
      kind: l.kind,
      isComplete: l.isComplete,
      asOf: l.asOf,
      totalStalls: l.totalStalls,
      vacantStalls: l.vacantStalls,
      items: [...l.items].sort(compareStallItems),
    }));
    expect(app).toEqual(seed.map(({ id: _id, ...rest }) => rest));
  });

  it('每份清單屬於一個示意場地、總攤數＝各項加總、營業項目不重複', () => {
    const ids = new Set(DEMO_VENUES.map((v) => v.id));
    for (const l of DEMO_STALL_LISTS) {
      expect(ids.has(l.venueId)).toBe(true);
      expect(l.items.reduce((n, i) => n + i.stallCount, 0)).toBe(l.totalStalls);
      expect(new Set(l.items.map((i) => i.label)).size).toBe(l.items.length);
      expect(l.datasetUrl.startsWith('https://')).toBe(true);
    }
    expect(new Set(DEMO_STALL_LISTS.map((l) => l.id)).size).toBe(DEMO_STALL_LISTS.length);
  });
});

describe('示意資料模式：getVenueStallLists', () => {
  it('有清單的場地：營業項目依攤數多到少、同數依字碼（與 get_venue_stall_lists 相同）', async () => {
    const lists = await repo.getVenueStallLists(DEMO_VENUE_IDS.northNight);
    expect(lists).toHaveLength(1);
    expect(lists[0]).not.toHaveProperty('venueId');
    expect(lists[0].items.map((i) => `${i.label}${i.stallCount}`)).toEqual([
      '雞排3',
      '地瓜球2',
      '珍珠奶茶2',
      '臭豆腐2',
      '烤玉米1',
      '臺式香腸1',
      '黃金地瓜球1',
    ]);
    expect(lists[0]).toMatchObject({ kind: 'items', isComplete: true, asOf: '2026-10-01', totalStalls: 12, vacantStalls: 1 });
  });

  it('大小寫不同的 uuid 也找得到；沒有清單、不認得的場地回空陣列', async () => {
    expect(await repo.getVenueStallLists(DEMO_VENUE_IDS.eastMarket.toUpperCase())).toHaveLength(1);
    expect(await repo.getVenueStallLists(DEMO_VENUE_IDS.wufengMarket)).toEqual([]);
    expect(await repo.getVenueStallLists('7b1c4a10-9999-4000-8000-000000009999')).toEqual([]);
  });

  it('同一個場地多份清單：逐攤清單在前、資料日期新的在前、再依 id', async () => {
    const base = DEMO_STALL_LISTS[0];
    const v = DEMO_VENUE_IDS.northNight;
    const mk = (id: string, kind: 'items' | 'categories', asOf: string) => ({ ...base, id, venueId: v, kind, asOf });
    const r = new MockVenueRepository({
      latencyMs: 0,
      stallLists: [
        mk('00000000-0000-4000-8000-000000000005', 'categories', '2026-12-01'),
        mk('00000000-0000-4000-8000-000000000004', 'items', '2018-04-09'),
        mk('00000000-0000-4000-8000-000000000003', 'items', '2025-01-01'),
        mk('00000000-0000-4000-8000-000000000002', 'items', '2025-01-01'),
      ],
    });
    expect((await r.getVenueStallLists(v)).map((l) => l.id.slice(-1))).toEqual(['2', '3', '4', '5']);
  });

  it('離線：與 Supabase 版相同，回 status 0（網路錯誤，連線回來會重抓）', async () => {
    const offline = new MockVenueRepository({ latencyMs: 0, isOnline: () => false });
    await expect(offline.getVenueStallLists(DEMO_VENUE_IDS.northNight)).rejects.toMatchObject({ status: 0 });
  });
});

describe('示意資料模式：searchStallItems', () => {
  it('「地瓜球」：四種情況各一個（有人賣、沒有寫到、看不出來、沒有清單）', async () => {
    const r = await repo.searchStallItems('地瓜球');
    expect(r.sold.venues.map((v) => v.venueId)).toEqual([DEMO_VENUE_IDS.northNight]);
    expect(r.sold.venues[0].matchedStalls).toBe(3);
    expect(r.sold.venues[0].matchedItems).toEqual([
      { label: '地瓜球', stallCount: 2 },
      { label: '黃金地瓜球', stallCount: 1 },
    ]);
    expect(r.notListed.venues.map((v) => v.venueId)).toEqual([DEMO_VENUE_IDS.nantunEvening]);
    expect(new Set(r.unknown.venues.map((v) => v.venueId))).toEqual(new Set([DEMO_VENUE_IDS.xitunFair, DEMO_VENUE_IDS.eastMarket]));
    // 可查的場地＝營業中＋暫停營業（已歇業的不算），其中 4 個有清單
    const searchable = DEMO_VENUES.filter((v) => (v.status ?? 'published') !== 'permanently_closed').length;
    expect(r.noData).toBe(searchable - 4);
    expect(r.coverage).toEqual([{ countyCode: '66000', venues: 4 }]);
  });

  it('現在能報名的：看不出來那一組快截止的排前面（不照名稱）；過了截止日就不算，照名稱排', async () => {
    const at = async (iso: string) => {
      const r = await new MockVenueRepository({ latencyMs: 0, now: () => new Date(iso) }).searchStallItems('地瓜球');
      return {
        recruiting: [r.sold.recruiting, r.notListed.recruiting, r.unknown.recruiting],
        unknown: r.unknown.venues.map((v) => [v.venueId, v.recruitmentStatus, v.recruitmentLastDay]),
      };
    };
    const { xitunFair, eastMarket } = DEMO_VENUE_IDS;
    expect(await at('2026-12-08T10:00:00+08:00')).toEqual({
      recruiting: [0, 0, 2],
      unknown: [
        [xitunFair, 'open', '2026-12-10'],
        [eastMarket, 'open', '2026-12-31'],
      ],
    });
    expect(await at('2026-12-20T10:00:00+08:00')).toEqual({
      recruiting: [0, 0, 1],
      unknown: [
        [eastMarket, 'open', '2026-12-31'],
        [xitunFair, 'closed', null],
      ],
    });
    // 12/31 中午截止：當天下午就不算了
    expect(await at('2026-12-31T12:00:01+08:00')).toMatchObject({ recruiting: [0, 0, 0] });
  });

  it('每個場地帶著說明與「示意」：和場地頁、收藏寫的是同一份', async () => {
    const r = await repo.searchStallItems('地瓜球');
    for (const v of [...r.sold.venues, ...r.notListed.venues, ...r.unknown.venues]) {
      const venue = DEMO_VENUES.find((x) => x.id === v.venueId);
      expect({ isDemo: v.isDemo, description: v.description }).toEqual({ isDemo: true, description: venue?.description });
      expect(v.description).toBeTruthy();
    }
  });

  it('台／臺互通：「台式香腸」找得到「臺式香腸」', async () => {
    const r = await repo.searchStallItems('台式香腸');
    expect(r.sold.venues.map((v) => v.matchedItems[0]?.label)).toEqual(['臺式香腸']);
  });

  it('縣市條件：別的縣市沒有示意場地 → 四組都空，但 coverage 照樣列出臺中市', async () => {
    const r = await repo.searchStallItems('地瓜球', { countyCode: '63000' });
    expect([r.sold.total, r.notListed.total, r.unknown.total, r.noData]).toEqual([0, 0, 0, 0]);
    expect(r.coverage).toEqual([{ countyCode: '66000', venues: 4 }]);
  });

  it('參數不合格：RepositoryError 400／PT400，訊息與 DB 相同，分類成 invalid_input（不重試）', async () => {
    const cases: [string, { countyCode?: string; limit?: number }, string][] = [
      ['！', {}, '請輸入要查的營業項目（例：地瓜球）'],
      ['地'.repeat(41), {}, '營業項目最長 40 字，請寫短一點（例：地瓜球）'],
      ['地瓜球', { countyCode: '99999' }, '縣市代碼不對'],
      ['地瓜球', { limit: 51 }, '每組一次列 1–50 個場地'],
    ];
    for (const [q, opts, msg] of cases) {
      const err = await repo.searchStallItems(q, opts).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RepositoryError);
      expect(err).toMatchObject({ status: 400, code: 'PT400', message: `查詢營業項目失敗：${msg}` });
      expect(classifyApiError(err)).toBe('invalid_input');
    }
  });

  it('離線：回 status 0', async () => {
    const offline = new MockVenueRepository({ latencyMs: 0, isOnline: () => false });
    await expect(offline.searchStallItems('地瓜球')).rejects.toMatchObject({ status: 0 });
  });
});

/** 只記 rpc 呼叫的假 client */
function fakeRpc(data: unknown, error: { message: string; code?: string } | null = null, status = 200) {
  const calls: { fn: string; params: Record<string, unknown> }[] = [];
  const client = {
    rpc: (fn: string, params: Record<string, unknown>) => {
      const b = {
        abortSignal: () => b,
        then: (onOk: (v: unknown) => unknown, onErr: (e: unknown) => unknown) => {
          calls.push({ fn, params });
          return Promise.resolve({ data, error, status }).then(onOk, onErr);
        },
      };
      return b;
    },
  };
  return { sb: new SupabaseVenueRepository(client as unknown as SupabaseClient, new RequestQueue(2)), calls };
}

describe('Supabase 版', () => {
  const dbList = {
    id: '5a11e000-0000-4000-9000-000000000001',
    kind: 'items',
    is_complete: true,
    as_of: '2018-04-09',
    total_stalls: 265,
    vacant_stalls: 21,
    verification_level: 'official_confirmed',
    verified_at: '2026-12-10T08:00:00+00:00',
    dataset_url: 'https://data.gov.tw/dataset/84927',
    source: {
      title: '臺中市公有零售市場攤位營業項目',
      publisher: '臺中市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/84927',
      license: 'ogdl_tw_v1',
      attribution_text: '臺中市政府經濟發展局「臺中市公有零售市場攤位營業項目」，依政府資料開放授權條款第1版提供',
      retrieved_at: '2026-12-10T08:00:00+00:00',
    },
    items: [
      { label: '通訊行', stall_count: 32 },
      { label: '蕃薯潘地瓜球', stall_count: 1 },
    ],
  };

  it('getVenueStallLists：呼叫 get_venue_stall_lists(p_venue_id)，結果轉成 VenueStallList', async () => {
    const { sb, calls } = fakeRpc([dbList]);
    const lists = await sb.getVenueStallLists('7B1C4A10-0002-4000-8000-000000000002');
    expect(calls).toEqual([{ fn: 'get_venue_stall_lists', params: { p_venue_id: '7B1C4A10-0002-4000-8000-000000000002' } }]);
    expect(lists).toEqual([
      {
        id: dbList.id,
        kind: 'items',
        isComplete: true,
        asOf: '2018-04-09',
        totalStalls: 265,
        vacantStalls: 21,
        verificationLevel: 'official_confirmed',
        verifiedAt: '2026-12-10T08:00:00+00:00',
        datasetUrl: 'https://data.gov.tw/dataset/84927',
        source: {
          title: dbList.source.title,
          publisher: dbList.source.publisher,
          url: dbList.source.url,
          license: 'ogdl_tw_v1',
          attributionText: dbList.source.attribution_text,
          retrievedAt: dbList.source.retrieved_at,
        },
        items: [
          { label: '通訊行', stallCount: 32 },
          { label: '蕃薯潘地瓜球', stallCount: 1 },
        ],
      },
    ]);
  });

  it('getVenueStallLists：不是 uuid（網址上的 short_id）不送請求，回空陣列', async () => {
    const { sb, calls } = fakeRpc([dbList]);
    expect(await sb.getVenueStallLists('tc-n01')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('searchStallItems：全國送 null、沒指定每組幾個就不送 p_limit；縣市與上限照送', async () => {
    const empty = { sold: { total: 0, venues: [] }, not_listed: { total: 0, venues: [] }, unknown: { total: 0, venues: [] }, no_data: 0, coverage: [] };
    const { sb, calls } = fakeRpc(empty);
    await sb.searchStallItems('地瓜球');
    await sb.searchStallItems('地瓜球', { countyCode: '66000', limit: 50 });
    expect(calls).toEqual([
      { fn: 'search_stall_items', params: { p_query: '地瓜球', p_county_code: null } },
      { fn: 'search_stall_items', params: { p_query: '地瓜球', p_county_code: '66000', p_limit: 50 } },
    ]);
  });

  it('searchStallItems：每組能報名的數量、每個場地的招商與說明照伺服器給的；伺服器還沒更新時只是沒有這幾樣，不出錯', async () => {
    const old = {
      venue_id: '5a11e000-0000-4000-8000-000000000003',
      short_id: 'abc',
      name: '測試市場',
      district_code: '66000010',
      status: 'published',
      list: { kind: 'categories', is_complete: true, as_of: '2025-06-30', total_stalls: 40, vacant_stalls: null },
      matched_stalls: 0,
      matched_items: [],
    };
    const now = { is_demo: false, description: '改建中。', recruitment_status: 'open', recruitment_last_day: '2027-07-27' };
    const none = { total: 0, venues: [] };
    const answer = (unknown: object) => ({ sold: none, not_listed: none, unknown, no_data: 0, coverage: [] });

    const fresh = await fakeRpc(answer({ total: 9, recruiting: 3, venues: [{ ...old, ...now }] })).sb.searchStallItems('地瓜球');
    expect(fresh.unknown.recruiting).toBe(3);
    expect(fresh.unknown.venues[0]).toMatchObject({
      isDemo: false,
      description: '改建中。',
      recruitmentStatus: 'open',
      recruitmentLastDay: '2027-07-27',
    });

    const before = await fakeRpc(answer({ total: 9, venues: [old] })).sb.searchStallItems('地瓜球');
    expect([before.sold.recruiting, before.unknown.recruiting]).toEqual([0, 0]);
    expect(before.unknown.venues[0]).toMatchObject({
      name: '測試市場',
      isDemo: false,
      description: null,
      recruitmentStatus: null,
      recruitmentLastDay: null,
    });
  });

  it('searchStallItems：DB 回 PT400 → RepositoryError 400（invalid_input，不重試）', async () => {
    const { sb } = fakeRpc(null, { message: '縣市代碼不對', code: 'PT400' }, 400);
    const err = await sb.searchStallItems('地瓜球', { countyCode: '99999' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 400, code: 'PT400', message: '查詢營業項目失敗：縣市代碼不對' });
    expect(classifyApiError(err)).toBe('invalid_input');
  });
});

describe('mapVenueStallLists：看不懂或缺的欄位往保守的方向猜', () => {
  it('不認得的種類當分類攤數、沒寫完整當不完整（都不會讓畫面說出「清冊上沒有」）；沒有來源是 null', () => {
    const [l] = mapVenueStallLists([{ id: 'x', kind: 'something', as_of: '2020-01-01', total_stalls: 5, items: null, source: null }]);
    expect(l).toMatchObject({ kind: 'categories', isComplete: false, vacantStalls: null, source: null, items: [] });
    expect(l.verificationLevel).toBe('unverified');
  });

  it('不是陣列 → 空陣列', () => {
    expect(mapVenueStallLists(null)).toEqual([]);
    expect(mapVenueStallLists({})).toEqual([]);
  });
});
