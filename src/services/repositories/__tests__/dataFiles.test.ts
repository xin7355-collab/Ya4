import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { DEMO_STALL_LISTS } from '@/data/demo/stallLists';
import { DEMO_VENUES } from '@/data/demo/venues';
import { classifyApiError, isRetryableError } from '@/lib/apiError';
import {
  DATA_FILES_FORMAT,
  DATA_FILES_REFRESH_MS,
  DataFilesVenueRepository,
  type MetaFile,
  type StallListsFile,
  type VenueFile,
  type VenuesFile,
} from '@/services/repositories/dataFiles';
import { MockVenueRepository, buildDemoDetail } from '@/services/repositories/mock';
import { RepositoryError, type VenueRepository } from '@/services/repositories/types';
import type { FindVenuesFilters, VenueDetail } from '@/types/domain';

const { gzipSync } = jest.requireActual<{ gzipSync(content: string): Uint8Array }>('node:zlib');

const BASE = '/Ya4/app/data';
/** 資料檔凌晨產生，打開網頁是中午 */
const GENERATED = new Date('2026-11-30T20:23:00Z');
const NOW = new Date('2026-12-01T04:00:00Z');

const VENUES: VenueDetail[] = DEMO_VENUES.map((v) => buildDemoDetail(v, GENERATED));
const OPEN = VENUES.find((v) => v.shortId === 'tc-e01')!;

type Reply = object | string | number | Error;

/**
 * 假的網站：路徑 → 內容（數字＝HTTP 狀態、Error＝斷線）；記下每一次讀了什麼。`.gz` 是同一份內容壓縮後的樣子
 * （decodesGz：伺服器標成「傳輸時壓縮」，瀏覽器收到時已經解開）。
 */
function site(overrides: Record<string, Reply> = {}, { decodesGz = false } = {}) {
  const files: Record<string, Reply> = {
    'meta.json': {
      format: DATA_FILES_FORMAT,
      generatedAt: GENERATED.toISOString(),
      venues: VENUES.length,
      sample: 'tc-e01',
    } satisfies MetaFile,
    'venues.json': {
      format: DATA_FILES_FORMAT,
      generatedAt: GENERATED.toISOString(),
      venues: VENUES,
    } satisfies VenuesFile,
    'stall-lists.json': {
      format: DATA_FILES_FORMAT,
      stallLists: [...DEMO_STALL_LISTS],
    } satisfies StallListsFile,
    ...Object.fromEntries(
      VENUES.map((v) => [
        `venue/${v.shortId}.json`,
        {
          format: DATA_FILES_FORMAT,
          generatedAt: GENERATED.toISOString(),
          venue: v,
          stallLists: DEMO_STALL_LISTS.filter((l) => l.venueId === v.id),
        } satisfies VenueFile,
      ]),
    ),
    ...overrides,
  };
  const reads: string[] = [];
  const fetchFile = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const asked = String(input).replace(`${BASE}/`, '');
    reads.push(asked);
    await Promise.resolve();
    if (init?.signal?.aborted) throw new Error('aborted');
    const reply = files[asked.replace(/\.gz$/, '')] ?? 404;
    if (reply instanceof Error) throw reply;
    const status = typeof reply === 'number' ? reply : 200;
    return {
      ok: status === 200,
      status,
      // 真的走一次 JSON 與壓縮：檔案裡不能有 JSON 存不了的東西
      arrayBuffer: async () => {
        const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
        const bytes = asked.endsWith('.gz') && !decodesGz ? gzipSync(text) : new TextEncoder().encode(text);
        return Uint8Array.from(bytes).buffer;
      },
    } as Response;
  }) as typeof fetch;
  return { files, reads, fetchFile };
}

/** 可以往後撥的時鐘 */
function clock(start = NOW) {
  let at = start.getTime();
  return { now: () => new Date(at), advance: (ms: number) => void (at += ms) };
}

const FILTERS: FindVenuesFilters = { includeUnknownLegal: true };

describe('資料檔版（ADR-0022）：答案和其他版本一樣', () => {
  const mock = new MockVenueRepository({ latencyMs: 0, now: () => NOW });
  const open = () => new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: site().fetchFile });

  const QUESTIONS: [name: string, ask: (r: VenueRepository) => Promise<unknown>][] = [
    ['各縣市件數', (r) => r.countsByCounty()],
    ['各區件數', (r) => r.countsByDistrict('66000')],
    ['一個區的清單', (r) => r.listByDistrict(OPEN.districtCode)],
    ['找攤位', (r) => r.findVenues(FILTERS)],
    ['只看招商中', (r) => r.findVenues({ ...FILTERS, recruitingOnly: true })],
    ['搜尋', (r) => r.search('夜市')],
    ['附近', (r) => r.nearby(OPEN.lng, OPEN.lat, 5000)],
    ['地圖範圍', (r) => r.inBBox({ minLng: 120, minLat: 23, maxLng: 122, maxLat: 25 })],
    ['最近確認的攤位費', (r) => r.recentFeePlans(5)],
    ['招商公告', (r) => r.recruitmentNotices([OPEN.id])],
    ['收藏的狀態', (r) => r.venueStatuses(VENUES.map((v) => v.id))],
    ['場地頁', (r) => r.getVenue(OPEN.id)],
    ['攤位清單', (r) => r.getVenueStallLists(DEMO_STALL_LISTS[0].venueId)],
    ['我要賣什麼', (r) => r.searchStallItems('地瓜球')],
  ];

  it.each(QUESTIONS)('%s', async (_name, ask) => {
    const answer = await ask(open());
    expect(answer).toEqual(await ask(mock));
    // 比到空的等於沒比
    expect(JSON.stringify(answer).length).toBeGreaterThan(20);
  });

  it('招商有沒有截止照現在的時間算，不用產生檔案當時的結果', async () => {
    const deadline = OPEN.recruitments[0].deadlineAt!;
    expect(OPEN.recruitmentStatus).toBe('open');
    const after = new Date(new Date(deadline).getTime() + 60_000);
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => after, fetch: site().fetchFile });
    const venue = await repo.getVenue(OPEN.id);
    expect(venue?.recruitmentStatus).toBe('closed');
    expect(venue?.recruitmentLastDay).toBeNull();
    const recruiting = await repo.findVenues({ ...FILTERS, recruitingOnly: true });
    expect(recruiting.map((v) => v.id)).not.toContain(OPEN.id);
    // 小檔也一樣要重算
    const single = new DataFilesVenueRepository({ baseUrl: BASE, now: () => after, fetch: site().fetchFile });
    expect((await single.getVenue('tc-e01'))?.recruitmentStatus).toBe('closed');
  });

  it('頁面一直開著，跨過截止時間以後再查就不是招商中了', async () => {
    const deadline = new Date(OPEN.recruitments[0].deadlineAt!).getTime();
    const time = clock(new Date(deadline - 60_000));
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: time.now, fetch: site().fetchFile });
    const status = async () => (await repo.listByDistrict(OPEN.districtCode)).find((v) => v.id === OPEN.id)?.recruitmentStatus;
    expect(await status()).toBe('open');
    time.advance(2 * 60_000);
    expect(await status()).toBe('closed');
  });
});

describe('資料檔版：下載', () => {
  it('同時好幾個查詢，整份只下載一次；之後不再下載', async () => {
    const { reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    await Promise.all([repo.countsByCounty(), repo.findVenues(FILTERS), repo.search('市場')]);
    await repo.getVenue('tc-e01');
    expect(reads.sort()).toEqual(['stall-lists.json.gz', 'venues.json.gz']);
  });

  it('從分享的連結打開：只讀那一個場地的小檔，攤位清單也用它；到別的畫面才下載整份', async () => {
    const { reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    const withList = VENUES.find((v) => v.id === DEMO_STALL_LISTS[0].venueId)!;
    const venue = await repo.getVenue(withList.shortId!);
    expect(venue?.name).toBe(withList.name);
    const lists = await repo.getVenueStallLists(venue!.id);
    expect(lists).toHaveLength(DEMO_STALL_LISTS.filter((l) => l.venueId === withList.id).length);
    expect(lists[0]).not.toHaveProperty('venueId');
    expect(reads).toEqual([`venue/${withList.shortId}.json`]);
    await repo.countsByCounty();
    expect(reads).toContain('venues.json.gz');
  });

  it('沒有那個小檔（已下架、代碼打錯）：改從整份找，找不到回 null，不是讀取失敗', async () => {
    const { reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    await expect(repo.getVenue('zzzzzzzz')).resolves.toBeNull();
    expect(reads).toEqual(['venue/zzzzzzzz.json', 'venues.json.gz', 'stall-lists.json.gz']);
  });

  it('奇怪的代碼不會拿去組網址', async () => {
    const { reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    await expect(repo.getVenue('../../index')).resolves.toBeNull();
    expect(reads).toEqual(['venues.json.gz', 'stall-lists.json.gz']);
  });

  it('超過 30 分鐘：先用手上的回答，同時在背景下載新的', async () => {
    const time = clock();
    const { files, reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: time.now, fetch: fetchFile });
    const before = await repo.countsByCounty();
    files['venues.json'] = { format: DATA_FILES_FORMAT, generatedAt: '2026-12-01T05:00:00.000Z', venues: [OPEN] };
    time.advance(DATA_FILES_REFRESH_MS - 1);
    await repo.countsByCounty();
    expect(reads).toHaveLength(2);
    time.advance(1);
    expect(await repo.countsByCounty()).toEqual(before);
    expect(reads).toHaveLength(4);
    // 背景下載與解壓縮完就換成新的（等到換了為止，最多等 1 秒）
    const count = async () => (await repo.countsByCounty())[0].venueCount;
    for (let i = 0; i < 100 && (await count()) !== 1; i += 1) await new Promise((done) => setTimeout(done, 10));
    expect(await count()).toBe(1);
  });

  it('背景下載失敗：繼續用手上的，隔一分鐘才再試', async () => {
    const time = clock();
    const { files, reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: time.now, fetch: fetchFile });
    const before = await repo.countsByCounty();
    files['venues.json'] = new TypeError('Failed to fetch');
    time.advance(DATA_FILES_REFRESH_MS);
    for (let i = 0; i < 3; i += 1) {
      expect(await repo.countsByCounty()).toEqual(before);
      await new Promise((done) => setTimeout(done, 0));
    }
    expect(reads.filter((r) => r === 'venues.json.gz')).toHaveLength(2);
    time.advance(60_000);
    expect(await repo.countsByCounty()).toEqual(before);
    expect(reads.filter((r) => r === 'venues.json.gz')).toHaveLength(3);
  });

  it('伺服器先把 .gz 解開了才給：照樣讀得懂', async () => {
    const { fetchFile } = site({}, { decodesGz: true });
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    expect(await repo.findVenues(FILTERS)).not.toHaveLength(0);
  });

  it('不會解壓縮的舊瀏覽器：改讀沒有壓縮的那一份', async () => {
    const original = globalThis.DecompressionStream;
    try {
      Reflect.deleteProperty(globalThis, 'DecompressionStream');
      const { reads, fetchFile } = site();
      const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
      expect(await repo.findVenues(FILTERS)).not.toHaveLength(0);
      expect(reads.sort()).toEqual(['stall-lists.json', 'venues.json']);
    } finally {
      globalThis.DecompressionStream = original;
    }
  });

  it('資料是什麼時候整理的：每一頁都會問，只讀 meta.json，不為了這個下載整份', async () => {
    const { files, reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    expect(await repo.generatedAt()).toBe(GENERATED.getTime());
    expect(reads).toEqual(['meta.json']);
    files['meta.json'] = { format: DATA_FILES_FORMAT, generatedAt: '壞掉', venues: 1, sample: 'tc-e01' };
    expect(await repo.generatedAt()).toBeNull();
    files['meta.json'] = 503;
    await expect(repo.generatedAt()).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe('資料檔版：讀不到', () => {
  it('第一次就斷線：和連不上資料庫一樣的錯誤（會自動重試），網路好了就讀得到', async () => {
    const { files, fetchFile } = site({ 'venues.json': new TypeError('Failed to fetch') });
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    const error = await repo.countsByCounty().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RepositoryError);
    expect(classifyApiError(error)).toBe('network');
    expect(isRetryableError(error)).toBe(true);
    files['venues.json'] = site().files['venues.json'];
    await expect(repo.countsByCounty()).resolves.not.toHaveLength(0);
  });

  it.each([
    ['網站暫時錯誤 503', 503, true],
    ['檔案不見 404', 404, false],
    ['看不懂的版本', { format: 999, venues: [] }, false],
    ['內容只收到一半', '{"format":1,"venues":[', true],
  ] as const)('%s', async (_name, reply, retryable) => {
    const { fetchFile } = site({ 'venues.json': reply });
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    const error = await repo.findVenues(FILTERS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RepositoryError);
    expect(isRetryableError(error)).toBe(retryable);
  });

  it('收藏頁：讀不到時不說「已下架」，照樣說幾個沒讀到', async () => {
    const { fetchFile } = site({ 'venues.json': 503 });
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    const result = await repo.venueStatuses([OPEN.id]);
    expect(result.failed).toBe(1);
    expect(result.checked.size).toBe(0);
  });

  it('取消一個查詢：那一個不等了，下載照樣給別的畫面用', async () => {
    const { reads, fetchFile } = site();
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: fetchFile });
    const controller = new AbortController();
    const cancelled = repo.countsByCounty({ signal: controller.signal }).catch((e: Error) => e.name);
    const other = repo.findVenues(FILTERS);
    controller.abort();
    expect(await cancelled).toBe('AbortError');
    expect((await other).length).toBeGreaterThan(0);
    expect(reads.sort()).toEqual(['stall-lists.json.gz', 'venues.json.gz']);
    const already = await repo.countsByCounty({ signal: controller.signal }).catch((e: Error) => e.name);
    expect(already).toBe('AbortError');
  });
});

describe('資料檔版：卡住', () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  it('40 秒還沒下載完就放棄，當成連不上（畫面可以重試），不會一直轉', async () => {
    const stuck = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    const repo = new DataFilesVenueRepository({ baseUrl: BASE, now: () => NOW, fetch: stuck });
    const result = repo.countsByCounty().catch((e: unknown) => classifyApiError(e));
    await jest.advanceTimersByTimeAsync(39_000);
    await expect(Promise.race([result, Promise.resolve('還在等')])).resolves.toBe('還在等');
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toBe('network');
  });
});
