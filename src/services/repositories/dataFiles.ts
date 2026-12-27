/**
 * 正式資料放成檔案的網頁版（ADR-0022）：不連資料庫，公開資料整份下載一次，之後都在手機上查（規則在 local.ts）。
 *
 * - 檔案由 scripts/app/web-live 產生：`venues.json`（全部場地）、`stall-lists.json`，兩個大的另外各有一份壓縮好的 `.gz`；
 *   `venue/<短代碼>.json`（一個場地一個小檔，約 1 KB）、`meta.json`（整理時間，不到 1 KB）
 * - 從分享的連結直接打開場地頁：先只讀那一個場地的小檔，不等整份下載完；到別的畫面才下載整份
 * - 會跟著時間變的欄位（招商中、現行攤位費…）照手機的時間重算，不用產生檔案當時的結果；同一分鐘內只算一次
 * - 手上的資料超過 30 分鐘：先用手上的，同時在背景下載新的（瀏覽器會問伺服器有沒有變，沒變就不重傳）；
 *   下載失敗就繼續用手上的。第一次就下載失敗才丟錯，畫面照平常寫「連不上」、可以重試
 */
import type { VenueDetail, VenueStallList } from '@/types/domain';

import { LocalVenueRepository, currentFields, stallListsOf, type LocalStallList } from './local';
import { RepositoryError, RequestAbortedError, type RequestOptions } from './types';

/** 檔案格式的版本：形狀變了就加 1。看不懂的版本當成讀不到，不拿看不懂的資料硬畫 */
export const DATA_FILES_FORMAT = 1;

/** 手上的資料用多久以後，在背景重新下載 */
export const DATA_FILES_REFRESH_MS = 30 * 60 * 1000;
/** 背景重新下載失敗後，隔多久才再試（不要每按一下就重連一次） */
const RETRY_AFTER_MS = 60 * 1000;
/** 壓縮後整份約 360 KB：訊號很差（約 100 Kbps）也下載得完，真的卡住時才放棄 */
const TIMEOUT_MS = 40 * 1000;
/** 分享連結上的短代碼（venues.short_id 是 8 個英數字，示意資料是 tc-e01 這種）；uuid 有 36 個字，不會符合 */
const SHORT_ID_RE = /^[a-z0-9-]{4,16}$/;

export interface VenuesFile {
  format: typeof DATA_FILES_FORMAT;
  /** 產生時間（ISO） */
  generatedAt: string;
  venues: VenueDetail[];
}

export interface StallListsFile {
  format: typeof DATA_FILES_FORMAT;
  stallLists: LocalStallList[];
}

export interface MetaFile {
  format: typeof DATA_FILES_FORMAT;
  generatedAt: string;
  /** 幾個場地；隨便一個有資料的場地代碼（發佈前後的檢查用） */
  venues: number;
  sample: string;
}

export interface VenueFile {
  format: typeof DATA_FILES_FORMAT;
  generatedAt: string;
  venue: VenueDetail;
  stallLists: LocalStallList[];
}

interface Loaded {
  at: number;
  venues: readonly VenueDetail[];
  stallLists: readonly LocalStallList[];
}

/**
 * 用網址字串要一個檔案。不直接寫 typeof fetch：本機有 Expo 產生的 expo-env.d.ts、CI 沒有，兩邊的 fetch 型別不一樣，
 * 本機通過的寫法到 CI 會變成型別錯誤。
 */
export type FetchFile = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export interface DataFilesOptions {
  /** 檔案放在哪裡，例：/Ya4/app/data（結尾不加斜線） */
  baseUrl: string;
  now?: () => Date;
  fetch?: FetchFile;
}

/** 等 promise，取消時不等了（下載照樣繼續：別的畫面也在等同一份） */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new RequestAbortedError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new RequestAbortedError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

const withCurrentFields = (v: VenueDetail, now: Date): VenueDetail => ({ ...v, ...currentFields(v, now) });

/**
 * 大的檔案讀我們自己壓縮好的 .gz：GitHub Pages 傳 JSON 時會不會壓縮，官方沒有寫、查到的說法不一，
 * 沒壓縮第一次打開要下載 3 MB 以上。瀏覽器不會解壓縮（iOS 16.4 以前的 Safari）才讀原本的 .json。
 */
const largeFileName = (name: string) => (typeof DecompressionStream === 'undefined' ? name : `${name}.gz`);

/** 收到的內容 → 文字。有的伺服器會替 .gz 加上「傳輸時壓縮」，瀏覽器已經先解開了：看開頭兩個位元組才知道還要不要解 */
async function textOf(res: Response): Promise<string> {
  const bytes = await res.arrayBuffer();
  const [first, second] = new Uint8Array(bytes);
  if (first !== 0x1f || second !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'))).text();
}

export class DataFilesVenueRepository extends LocalVenueRepository {
  readonly mode = 'files' as const;
  private readonly baseUrl: string;
  private readonly fetch: FetchFile;
  private loaded: Loaded | null = null;
  private loading: Promise<void> | null = null;
  private failedAt = 0;
  /** 單獨讀過的場地（用 uuid 找，場地頁讀攤位清單時用） */
  private readonly singles = new Map<string, VenueFile>();
  private computed: { of: Loaded; minute: number; venues: readonly VenueDetail[] } | null = null;

  constructor(opts: DataFilesOptions) {
    super(opts.now ?? (() => new Date()));
    this.baseUrl = opts.baseUrl;
    // 包一層：直接存 globalThis.fetch 再呼叫，瀏覽器會丟 Illegal invocation
    this.fetch = opts.fetch ?? ((url, init) => fetch(url, init));
  }

  /** 網站上這份資料是什麼時候整理的（毫秒）。只讀 meta.json：每一頁都會問，不能為了這個下載整份 */
  async generatedAt(opts?: RequestOptions): Promise<number | null> {
    const at = Date.parse((await untilAborted(this.read<MetaFile>('meta.json'), opts?.signal)).generatedAt);
    return Number.isNaN(at) ? null : at;
  }

  protected async ready(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new RequestAbortedError();
    if (!this.loaded) return untilAborted(this.load(), signal);
    const now = this.now().getTime();
    if (now - this.loaded.at >= DATA_FILES_REFRESH_MS && now - this.failedAt >= RETRY_AFTER_MS) {
      this.load().catch(() => {
        this.failedAt = now;
      });
    }
  }

  protected visible(): readonly VenueDetail[] {
    if (!this.loaded) return [];
    const now = this.now();
    // 招商截止以分鐘為單位：同一分鐘內結果一樣，不用每個查詢都把一千多個場地重算一遍
    const minute = Math.floor(now.getTime() / 60_000);
    if (this.computed?.of !== this.loaded || this.computed.minute !== minute) {
      this.computed = { of: this.loaded, minute, venues: this.loaded.venues.map((v) => withCurrentFields(v, now)) };
    }
    return this.computed.venues;
  }

  protected stallLists(): readonly LocalStallList[] {
    return this.loaded?.stallLists ?? [];
  }

  override async getVenue(id: string, opts?: RequestOptions): Promise<VenueDetail | null> {
    if (!this.loaded && SHORT_ID_RE.test(id)) {
      const file = await untilAborted(this.readSingle(id), opts?.signal);
      if (file) return withCurrentFields(file.venue, this.now());
    }
    return super.getVenue(id, opts);
  }

  override async getVenueStallLists(venueId: string, opts?: RequestOptions): Promise<VenueStallList[]> {
    const id = venueId.toLowerCase();
    const single = this.loaded ? undefined : this.singles.get(id);
    if (single) return stallListsOf(single.stallLists, id);
    return super.getVenueStallLists(venueId, opts);
  }

  /** 一個場地的小檔；沒有那個檔（場地下架、代碼打錯）或讀不到 → null，改從整份找 */
  private async readSingle(shortId: string): Promise<VenueFile | null> {
    try {
      const file = await this.read<VenueFile>(`venue/${shortId}.json`);
      this.singles.set(file.venue.id.toLowerCase(), file);
      return file;
    } catch {
      return null;
    }
  }

  /** 下載整份；同時有好幾個查詢在等時只下載一次 */
  private load(): Promise<void> {
    this.loading ??= this.download().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async download(): Promise<void> {
    const [venues, stallLists] = await Promise.all([
      this.read<VenuesFile>(largeFileName('venues.json')),
      this.read<StallListsFile>(largeFileName('stall-lists.json')),
    ]);
    this.loaded = {
      at: this.now().getTime(),
      venues: venues.venues,
      stallLists: stallLists.stallLists,
    };
  }

  private async read<T extends { format: number }>(name: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await this.fetch(`${this.baseUrl}/${name}`, { signal: controller.signal });
      if (!res.ok) throw new RepositoryError(`讀取資料檔失敗（${res.status}）`, res.status, null);
      const file = JSON.parse(await textOf(res)) as T;
      if (file?.format !== DATA_FILES_FORMAT) throw new RepositoryError('資料檔的版本不對，請重新整理網頁', 409, null);
      return file;
    } catch (err) {
      if (err instanceof RepositoryError) throw err;
      // 斷線、逾時、內容讀到一半：和 Supabase 版斷線時一樣（status 0，會自動重試）
      throw new RepositoryError(`讀取資料檔失敗：${err instanceof Error ? err.message : String(err)}`, 0, null);
    } finally {
      clearTimeout(timer);
    }
  }
}
