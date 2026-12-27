/**
 * 正式資料的網頁版（ADR-0022）：把公開資料整份讀出來，做成 App 讀的檔案（src/services/repositories/dataFiles.ts）。
 *
 * - 用 App 自己的讀取程式讀（同一個請求佇列，同時最多 2 個），欄位和 iPhone 上看到的一樣，不另外寫一套查詢
 * - 只有「匿名看得到的」：草稿、已刪除的，資料庫本來就不會給
 * - 寧可不發佈，也不要發佈缺一塊的：有一個場地讀不到（重試後）、有示意場地、短代碼不對，就整個停下來
 * - 做完再拿同樣的問題問資料庫和這些檔案（compareWithDatabase），答案不一樣也停下來：網頁版的查詢規則是另一份程式，
 *   資料庫那邊改了、這邊忘了改，只有拿真的資料比才看得出來
 *
 * 結果會印在公開的 Actions 紀錄：錯誤訊息只寫第幾個、哪一項，不寫場地名稱、網址與金鑰。
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { MAX_QUERY_RETRIES, isRetryableError, retryDelayMs } from '@/lib/apiError';
import {
  DATA_FILES_FORMAT,
  DataFilesVenueRepository,
  type StallListsFile,
  type VenueFile,
  type VenuesFile,
} from '@/services/repositories/dataFiles';
import { unwrap } from '@/services/repositories/supabase';
import type { VenueRepository } from '@/services/repositories/types';

import { describeError } from '../live-api/checkLiveApi';

/** 資料庫裡一個匿名看得到的場地（含暫停營業、已歇業） */
export interface ListedVenue {
  id: string;
  shortId: string;
}

export interface DataFiles {
  venues: VenuesFile;
  stallLists: StallListsFile;
  /** 一個場地一個小檔（從分享的連結打開時只讀它） */
  singles: VenueFile[];
}

/** 資料庫產生的短代碼（public.gen_short_id）；要拿來當資料夾名稱，不是這個樣子就不用 */
const SHORT_ID = /^[a-z0-9]{8}$/;

type Sleep = (ms: number) => Promise<void>;

/** 重試規則和 App 一樣：連不上與 5xx 才重試，4xx 重試也不會好 */
async function withRetry<T>(call: () => Promise<T>, sleep: Sleep): Promise<T> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await call();
    } catch (error) {
      if (!isRetryableError(error) || retry >= MAX_QUERY_RETRIES) throw error;
      await sleep(retryDelayMs(retry));
    }
  }
}

/** 紀錄是公開的：這裡自己丟的錯誤照原文寫，連線、資料庫丟的只寫狀態與代碼（原文裡有專案網址） */
export function publicMessage(error: unknown): string {
  return error instanceof Error && error.name === 'Error' ? error.message : describeError(error);
}

/** 一次要幾列。伺服器自己也有上限（Supabase 預設 1000），給得比較少也不會漏：一直讀到沒有為止 */
const PAGE_SIZE = 1000;

/** 資料庫裡匿名看得到的全部場地：公開的，加上暫停營業、已歇業的（照名稱搜得到） */
export async function listVenues(client: SupabaseClient, sleep: Sleep): Promise<ListedVenue[]> {
  const listed: ListedVenue[] = [];
  for (;;) {
    // 從上一頁最後一個 id 往下讀，不用「第幾筆到第幾筆」：讀到一半剛好多一筆、少一筆，也不會漏掉或重複
    const last = listed.at(-1)?.id;
    const rows = await withRetry(async () => {
      const cards = client.from('v_venue_cards').select('id, short_id');
      const page = await (last ? cards.gt('id', last) : cards).order('id').limit(PAGE_SIZE);
      return unwrap<{ id: string; short_id: string }[]>(page, '讀取場地清單');
    }, sleep);
    if (rows.length === 0) return listed;
    if (last && rows[0].id <= last) throw new Error('場地清單沒有往下一頁走，停下來（不然會一直讀下去）');
    listed.push(...rows.map((row) => ({ id: row.id, shortId: row.short_id })));
  }
}

export async function readDataFiles(source: {
  listed: readonly ListedVenue[];
  repo: VenueRepository;
  now: Date;
  sleep: Sleep;
}): Promise<DataFiles> {
  const { listed, repo, sleep } = source;
  const generatedAt = source.now.toISOString();
  if (listed.length === 0) throw new Error('資料庫裡一個公開的場地都沒有');
  const wrong = listed.filter((v) => !SHORT_ID.test(v.shortId)).length;
  if (wrong > 0) throw new Error(`${wrong} 個場地的短代碼格式不對`);
  if (new Set(listed.map((v) => v.shortId)).size !== listed.length) throw new Error('有兩個場地的短代碼一樣');

  const singles: VenueFile[] = [];
  const readOne = async ({ id }: ListedVenue, index: number): Promise<void> => {
    const which = `第 ${index + 1} 個場地（共 ${listed.length} 個）`;
    try {
      const venue = await withRetry(() => repo.getVenue(id), sleep);
      if (!venue) throw new Error('打開是空的，可能剛好在改資料，重跑一次');
      if (venue.isDemo) throw new Error('是示意場地，不可以放進正式資料');
      const lists = await withRetry(() => repo.getVenueStallLists(id), sleep);
      singles[index] = {
        format: DATA_FILES_FORMAT,
        generatedAt,
        venue,
        stallLists: lists.map((list) => ({ ...list, venueId: id })),
      };
    } catch (error) {
      throw new Error(`${which}讀不到：${publicMessage(error)}`);
    }
  };
  // 兩個一起往下讀（請求佇列同時也只放行 2 個）；有一個讀不到，另一個讀完手上的就停
  const queue = listed.entries();
  let stopped = false;
  const worker = async (): Promise<void> => {
    for (const [index, venue] of queue) {
      if (stopped) return;
      try {
        await readOne(venue, index);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  };
  await Promise.all([worker(), worker()]);
  // 同一區的放在一起：地名、管理單位、出處都一樣，壓縮後從 442 KB 變 323 KB，打開網頁少等四分之一
  const areaOf = ({ venue }: VenueFile) => `${venue.districtCode}${venue.id}`;
  singles.sort((a, b) => (areaOf(a) < areaOf(b) ? -1 : 1));

  return {
    venues: { format: DATA_FILES_FORMAT, generatedAt, venues: singles.map((s) => s.venue) },
    stallLists: { format: DATA_FILES_FORMAT, stallLists: singles.flatMap((s) => s.stallLists) },
    singles,
  };
}

/** 檔案的內容 → 可以直接問的 repository（走 App 讀檔的那一段程式，存成 JSON 再讀回來） */
export function openDataFiles(files: DataFiles, now: () => Date): DataFilesVenueRepository {
  const byName: Readonly<Record<string, unknown>> = {
    'data/venues.json': files.venues,
    'data/stall-lists.json': files.stallLists,
  };
  const read = async (input: Parameters<typeof fetch>[0]) => {
    const text = JSON.stringify(byName[String(input).replace(/\.gz$/, '')]);
    return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(text).buffer } as Response;
  };
  return new DataFilesVenueRepository({ baseUrl: 'data', now, fetch: read });
}

/** 內容一樣就一樣：不管欄位的先後，沒有值的欄位（undefined）當作沒有 */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

const byCode = <T>(rows: T[], code: (row: T) => string): T[] => rows.sort((a, b) => (code(a) < code(b) ? -1 : 1));
const ALL = { includeUnknownLegal: true } as const;
/** 找攤位一頁最多幾筆（伺服器上限） */
const FIND_PAGE = 50;

type Ask = (repo: VenueRepository) => Promise<unknown>;

/**
 * 拿同樣的問題問資料庫和檔案；回傳答案不一樣的項目（空的＝全部一樣）。
 * 每一區、找攤位的每一頁都比，不只挑一區：規則只在某些場地才看得出不一樣。第一版只比場地最多的那一區，
 * 卡片上的租金少寫了二樓的價錢（24 個場地），那一區剛好一個都沒有，就這樣過了。
 */
export async function compareWithDatabase(
  files: DataFiles,
  repo: VenueRepository,
  { now, sleep }: { now: () => Date; sleep: Sleep },
): Promise<{ asked: number; different: string[] }> {
  const local = openDataFiles(files, now);
  const { venues } = files.venues;
  const codes = (code: (v: (typeof venues)[number]) => string) => [...new Set(venues.map(code))];
  const pages = Array.from({ length: Math.ceil(venues.length / FIND_PAGE) }, (_, i) => ({ limit: FIND_PAGE, offset: i * FIND_PAGE }));
  const recruiting = venues.filter((v) => v.recruitments.length > 0).map((v) => v.id).slice(0, 50);

  const questions: readonly (readonly [name: string, ...asks: Ask[]])[] = [
    ['首頁各縣市件數', async (r) => byCode(await r.countsByCounty(), (c) => c.countyCode)],
    ['縣市頁各區件數', ...codes((v) => v.countyCode).map((code): Ask => async (r) => byCode(await r.countsByDistrict(code), (d) => d.districtCode))],
    ['鄉鎮市區頁場地清單', ...codes((v) => v.districtCode).map((code): Ask => (r) => r.listByDistrict(code))],
    ['找攤位', ...pages.map((page): Ask => (r) => r.findVenues(ALL, page))],
    ['找攤位（只看招商中）', (r) => r.findVenues({ ...ALL, recruitingOnly: true }, pages[0])],
    ['找攤位（週六、每天 500 元以內）', (r) => r.findVenues({ ...ALL, weekday: 6, maxDailyFee: 500 }, pages[0])],
    ['找攤位（只看夜市）', (r) => r.findVenues({ ...ALL, sessionTypes: ['night_market'] }, pages[0])],
    ['首頁清單（照縣市）', (r) => r.findVenues({ ...ALL, byArea: true }, pages[pages.length - 1])],
    ['搜尋「夜市」', (r) => r.search('夜市', { limit: 50 })],
    ['搜尋「中正市場」', (r) => r.search('中正市場', { limit: 50 })],
    ['我要賣什麼', (r) => r.searchStallItems('豬肉')],
    ['招商公告網址', (r) => r.recruitmentNotices(recruiting)],
    ['收藏的場地狀態', async (r) => [...(await r.venueStatuses(recruiting)).statuses].sort()],
  ];
  const different: string[] = [];
  const report = (name: string, wrong: number, total: number) => {
    if (wrong > 0) different.push(total === 1 ? name : `${name}（${total} 個裡 ${wrong} 個）`);
  };

  // 場地頁裡跟著時間變的欄位（招商狀態、租金範圍…）網頁版會自己重算：和剛讀到的（資料庫算好的）逐個比，不用再問
  let wrongPages = 0;
  for (const venue of venues) if (stable(await local.getVenue(venue.id)) !== stable(venue)) wrongPages += 1;
  report('場地頁', wrongPages, venues.length);

  for (const [name, ...asks] of questions) {
    let wrong = 0;
    for (const ask of asks) {
      const [inDatabase, inFiles] = [await withRetry(() => ask(repo), sleep), await ask(local)];
      if (stable(inDatabase) !== stable(inFiles)) wrong += 1;
    }
    report(name, wrong, asks.length);
  }
  return { asked: questions.reduce((sum, [, ...asks]) => sum + asks.length, 0), different };
}
