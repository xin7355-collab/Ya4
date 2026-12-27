import { describe, expect, it, jest } from '@jest/globals';
import type { SupabaseClient } from '@supabase/supabase-js';

import { DEMO_STALL_LISTS } from '@/data/demo/stallLists';
import { DEMO_VENUES } from '@/data/demo/venues';
import { buildDemoDetail } from '@/services/repositories/mock';
import { RepositoryError, type VenueRepository } from '@/services/repositories/types';
import type { VenueDetail } from '@/types/domain';

import { compareWithDatabase, listVenues, openDataFiles, publicMessage, readDataFiles, type ListedVenue } from '../dataFiles';

const NOW = new Date('2026-12-01T04:00:00Z');
const noSleep = async () => {};

/** 示意資料改成像正式資料：不是示意、短代碼 8 個英數字 */
const REAL: VenueDetail[] = DEMO_VENUES.map((v, i) => ({
  ...buildDemoDetail(v, NOW),
  isDemo: false,
  shortId: `abcdef${String(i).padStart(2, '0')}`,
}));
const LISTED: ListedVenue[] = REAL.map((v) => ({ id: v.id, shortId: v.shortId as string }));

/** 假的資料庫：只有產生檔案時會用到的兩個讀取 */
function database(override: Partial<Record<'getVenue' | 'getVenueStallLists', unknown>> = {}): VenueRepository {
  return {
    getVenue: async (id: string) => REAL.find((v) => v.id === id) ?? null,
    getVenueStallLists: async (id: string) =>
      DEMO_STALL_LISTS.filter((l) => l.venueId === id).map(({ venueId: _venueId, ...list }) => list),
    ...override,
  } as unknown as VenueRepository;
}

const build = (repo: VenueRepository = database(), listed = LISTED) =>
  readDataFiles({ listed, repo, now: NOW, sleep: noSleep });

describe('listVenues（一頁一頁讀完全部場地）', () => {
  type Row = { id: string; short_id: string };
  const rows: Row[] = Array.from({ length: 7 }, (_, i) => ({ id: `id-${i}`, short_id: `abcdefg${i}` }));

  /** 假的 PostgREST：一次最多給 cap 列；replies 可以讓第幾次回錯誤 */
  function server(cap: number, { ignoreGt = false, failures = [] as (object | null)[] } = {}) {
    const calls: (string | null)[] = [];
    const client = {
      from: () => {
        let after: string | null = null;
        const query = {
          select: () => query,
          gt: (_column: string, value: string) => {
            after = value;
            return query;
          },
          order: () => query,
          limit: async (count: number) => {
            calls.push(after);
            const failure = failures[calls.length - 1];
            if (failure) return { data: null, ...failure };
            const rest = rows.filter((r) => ignoreGt || after === null || r.id > after);
            return { data: rest.slice(0, Math.min(cap, count)), error: null, status: 200 };
          },
        };
        return query;
      },
    } as unknown as SupabaseClient;
    return { client, calls };
  }

  it('伺服器每次給得比要的少，也一直讀到沒有為止，不漏、不重複', async () => {
    const { client, calls } = server(3);
    const listed = await listVenues(client, noSleep);
    expect(listed.map((v) => v.id)).toEqual(rows.map((r) => r.id));
    expect(listed[0]).toEqual({ id: 'id-0', shortId: 'abcdefg0' });
    expect(calls).toEqual([null, 'id-2', 'id-5', 'id-6']);
  });

  it('伺服器不理會「從哪裡往下」、每次都給同一批：停下來，不會一直讀下去', async () => {
    const { client, calls } = server(3, { ignoreGt: true });
    await expect(listVenues(client, noSleep)).rejects.toThrow('場地清單沒有往下一頁走');
    expect(calls).toHaveLength(2);
  });

  it('讀到一半伺服器忙線：等一下再讀同一頁；沒有權限就不重試', async () => {
    const busy = { error: { message: 'x', code: '', details: '', hint: '' }, status: 503 };
    const sleep = jest.fn(noSleep);
    const { client, calls } = server(4, { failures: [null, busy] });
    expect(await listVenues(client, sleep)).toHaveLength(7);
    expect(calls).toEqual([null, 'id-3', 'id-3', 'id-6']);
    expect(sleep).toHaveBeenCalledTimes(1);
    const denied = { error: { message: 'x', code: '42501', details: '', hint: '' }, status: 401 };
    await expect(listVenues(server(4, { failures: [denied] }).client, noSleep)).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe('readDataFiles（資料庫 → 檔案）', () => {
  it('每個場地都在，同一區的排在一起，攤位清單記著是哪個場地的', async () => {
    const files = await build();
    expect(files.singles).toHaveLength(REAL.length);
    expect(new Set(files.venues.venues.map((v) => v.id))).toEqual(new Set(REAL.map((v) => v.id)));
    const districts = files.venues.venues.map((v) => v.districtCode);
    expect(districts).toEqual([...districts].sort());
    expect(files.stallLists.stallLists).toHaveLength(DEMO_STALL_LISTS.length);
    expect(files.stallLists.stallLists.every((l) => REAL.some((v) => v.id === l.venueId))).toBe(true);
    expect(files.venues.generatedAt).toBe(NOW.toISOString());
  });

  it('示意場地、讀到空的、短代碼不對或重複、一個場地都沒有：整個停下來', async () => {
    await expect(build(database(), [])).rejects.toThrow('一個公開的場地都沒有');
    await expect(build(database(), [{ id: 'x', shortId: '../../x' }])).rejects.toThrow('1 個場地的短代碼格式不對');
    await expect(build(database(), [LISTED[0], { ...LISTED[1], shortId: LISTED[0].shortId }])).rejects.toThrow('短代碼一樣');
    await expect(build(database({ getVenue: async () => null }))).rejects.toThrow(/^第 1 個場地（共 \d+ 個）讀不到：打開是空的/);
    await expect(build(database({ getVenue: async () => ({ ...REAL[0], isDemo: true }) }))).rejects.toThrow('是示意場地');
  });

  it('連線斷一下會重試；一直連不上就停，紀錄只寫第幾個與狀態，不寫場地名稱和網址', async () => {
    let failed = false;
    const flaky = async (id: string) => {
      if (!failed) {
        failed = true;
        throw new RepositoryError('fetch failed https://secret.example', 0, null);
      }
      return REAL.find((v) => v.id === id) ?? null;
    };
    expect((await build(database({ getVenue: flaky }))).singles).toHaveLength(REAL.length);

    const target = REAL[2];
    const broken = async (id: string) => {
      if (id === target.id) throw new RepositoryError(`${target.name} https://secret.example`, 503, null);
      return REAL.find((v) => v.id === id) ?? null;
    };
    const message = await build(database({ getVenue: broken })).catch((e: Error) => e.message);
    expect(message).toMatch(/^第 3 個場地（共 \d+ 個）讀不到：/);
    expect(message).not.toContain('secret.example');
    expect(message).not.toContain(target.name);
  });

  it('有一個讀不到：不再往下讀剩下的（不用讀完一千多個才說不行）', async () => {
    const getVenue = jest.fn(async (_id: string) => null);
    await expect(build(database({ getVenue }))).rejects.toThrow('讀不到');
    expect(getVenue.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe('compareWithDatabase（同樣的問題問兩邊）', () => {
  const clock = { now: () => NOW, sleep: noSleep };

  it('內容一樣：每一題的答案都一樣', async () => {
    const files = await build();
    const result = await compareWithDatabase(files, openDataFiles(await build(), () => NOW), clock);
    expect(result.different).toEqual([]);
    expect(result.asked).toBeGreaterThan(10);
  });

  it('資料庫那邊的規則或資料變了：說出是哪幾題不一樣', async () => {
    const files = await build();
    const changed = await build();
    changed.venues.venues = changed.venues.venues.filter((v) => v.sessionTypes.includes('night_market'));
    const { different } = await compareWithDatabase(files, openDataFiles(changed, () => NOW), clock);
    expect(different).toContain('首頁各縣市件數');
    expect(different).toContain('找攤位');
    expect(different).not.toContain('找攤位（只看夜市）');
    // 每一區都比，寫出幾區不一樣
    expect(different.join('、')).toMatch(/鄉鎮市區頁場地清單（\d+ 個裡 \d+ 個）/);
  });

  it('只有一個場地、而且不在場地最多的那一區不一樣，也看得出來', async () => {
    const files = await build();
    const perDistrict = (code: string) => files.venues.venues.filter((v) => v.districtCode === code).length;
    const target = files.venues.venues.find((v) => v.status === 'published' && v.rentMin !== null && perDistrict(v.districtCode) === 1)!;
    // 資料庫那邊多了一個比較貴的方案（二樓店鋪）
    const [plan] = target.feePlans;
    const rent = { ...plan.components.find((c) => c.component === 'rent')!, amountMin: 99_999, amountMax: null };
    const changed = await build();
    changed.venues.venues = changed.venues.venues.map((v) =>
      v.id === target.id ? { ...v, feePlans: [plan, { ...plan, id: 'second-floor', components: [rent] }] } : v,
    );
    const { different } = await compareWithDatabase(files, openDataFiles(changed, () => NOW), clock);
    expect(different.join('、')).toMatch(/鄉鎮市區頁場地清單（\d+ 個裡 1 個）/);
  });

  it('場地頁：網頁版自己重算的欄位和資料庫給的不一樣，也說出來（不用再問資料庫）', async () => {
    const files = await build();
    const same = await build();
    files.venues.venues[0] = { ...files.venues.venues[0], rentMin: 1, rentMax: 1, rentUnit: 'per_year' };
    const { different } = await compareWithDatabase(files, openDataFiles(same, () => NOW), clock);
    expect(different).toEqual([`場地頁（${REAL.length} 個裡 1 個）`]);
  });
});

describe('publicMessage（印在公開紀錄的錯誤）', () => {
  it('自己寫的原因照寫；連線與資料庫的錯誤不印原文', () => {
    expect(publicMessage(new Error('有兩個場地的短代碼一樣'))).toBe('有兩個場地的短代碼一樣');
    expect(publicMessage(new RepositoryError('https://secret.example 503', 503, 'XX000'))).not.toContain('secret.example');
    expect(publicMessage(new TypeError('fetch https://secret.example'))).not.toContain('secret.example');
  });
});
