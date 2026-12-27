/**
 * 推送 App 之前，用 App 自己的讀取程式把正式資料庫的每一種公開讀取各跑一次（App Preview 的「推送前檢查」）。
 *
 * 為什麼：推上去就直接到 iPhone。新版 App 呼叫的函式、讀的欄位正式資料庫還沒有時（migration 忘了先部署、
 * 或資料庫 API 還沒認得新函式），那一頁會整頁打不開。部署後的健康檢查從資料庫裡面看，看不到這種錯；
 * 網頁預覽與 e2e 用示意資料，也看不到。以前只靠「先部署資料庫、再推 App」這條規則，沒有東西會擋。
 * 用 App 同一份程式讀，參數與欄位名稱就是真的會推上去的那一份，不用另外維護清單。
 *
 * 只讀，而且只讀不用登入的部分：不送使用統計、不試管理功能（管理功能壞掉不影響攤販看資料）。
 * 結果會印在公開的 Actions 紀錄：只印項目名稱、HTTP 狀態與錯誤代碼，不印網址、金鑰、場地內容，
 * 也不印錯誤訊息原文（連線錯誤的原文有專案網址）。
 */
import { DEFAULT_FIND_FILTERS, toFindFilters } from '@/features/find/filters';
import { COUNTIES } from '@/features/map/adminAreas';
import { MAX_QUERY_RETRIES, classifyApiError, isRetryableError, retryDelayMs } from '@/lib/apiError';
import type { VenueRepository } from '@/services/repositories/types';

export type ReadMethod = Exclude<keyof VenueRepository, 'mode'>;

/** 每一種讀取用在 App 的哪裡（給看紀錄的人看）。型別要求每個方法都要有，新增讀取方法時會提醒補上 */
export const READ_LABELS: Readonly<Record<ReadMethod, string>> = {
  countsByCounty: '首頁各縣市件數',
  countsByDistrict: '縣市頁各區件數',
  listByDistrict: '鄉鎮市區頁場地清單',
  getVenue: '場地頁',
  getVenueStallLists: '場地頁攤位營業項目',
  venueStatuses: '收藏的場地狀態',
  search: '搜尋場地',
  nearby: '附近的場地',
  inBBox: '地圖範圍內的場地',
  findVenues: '找攤位',
  recruitmentNotices: '分享招商清單的公告網址',
  recentFeePlans: '最近確認的攤位費',
  searchStallItems: '我要賣什麼',
};

/** 同一種讀取、只有某一頁才送的參數：那個參數的 migration 忘了部署，只有那一頁打不開，要另外試 */
export const VARIANT_LABELS = {
  findVenuesByArea: '首頁清單',
} as const;

export type ReadItem = ReadMethod | keyof typeof VARIANT_LABELS;

const LABELS: Readonly<Record<ReadItem, string>> = { ...READ_LABELS, ...VARIANT_LABELS };

/** 前面讀不到、拿不到真的場地時，後面幾項改用這組參數試：至少看得出函式在不在 */
const FALLBACK = {
  county: '66000',
  district: '66000020',
  venue: { id: '00000000-0000-4000-8000-000000000000', name: '市場', lng: 120.684, lat: 24.137 },
};

export interface LiveApiReport {
  ok: boolean;
  /** 一項一行：✓ 讀得到、✗ 讀不到（附 HTTP 狀態與錯誤代碼） */
  lines: string[];
  failed: ReadItem[];
  /** 讀不到的原因是連不上或伺服器暫時錯誤（專案被暫停、故障），不是 App 和資料庫對不上 */
  unreachable: boolean;
}

/** 錯誤 → 可以公開的一句話。只取分類、HTTP 狀態、錯誤代碼 */
export function describeError(error: unknown): string {
  if (classifyApiError(error) === 'network') return '連不上（逾時或連線中斷）';
  const e = (error ?? {}) as { status?: unknown; code?: unknown; name?: unknown };
  const status = typeof e.status === 'number' ? `HTTP ${e.status}` : '';
  const code = typeof e.code === 'string' && /^[A-Z0-9]{3,12}$/.test(e.code) ? e.code : '';
  const known = [status, code].filter(Boolean).join('、');
  // 沒有狀態也沒有代碼：伺服器有回應，是 App 的轉換程式讀不懂（例如少了一定要有的欄位）
  return known || `App 讀不懂回應（${typeof e.name === 'string' && e.name ? e.name : '未知的錯誤'}）`;
}

const most = <T>(rows: readonly T[] | null, count: (row: T) => number): T | undefined =>
  [...(rows ?? [])].sort((a, b) => count(b) - count(a))[0];

export async function checkLiveApi(
  repo: VenueRepository,
  { now, sleep }: { now: Date; sleep: (ms: number) => Promise<void> },
): Promise<LiveApiReport> {
  const report: LiveApiReport = { ok: true, lines: [], failed: [], unreachable: false };

  /** 讀一項；wrong 回傳字串＝讀得到、但內容不對。重試規則和 App 一樣：連不上與 5xx 才重試，4xx 重試也不會好 */
  const read = async <T>(
    item: ReadItem,
    call: () => Promise<T>,
    wrong: (value: T) => string | null = () => null,
  ): Promise<T | null> => {
    const label = `${LABELS[item]}（${item}）`;
    for (let retry = 0; ; retry += 1) {
      let reason: string;
      let temporary = false;
      try {
        const value = await call();
        const problem = wrong(value);
        if (problem === null) {
          report.lines.push(`✓ ${label}`);
          return value;
        }
        reason = problem;
      } catch (error) {
        reason = describeError(error);
        temporary = isRetryableError(error);
      }
      if (temporary && retry < MAX_QUERY_RETRIES) {
        await sleep(retryDelayMs(retry));
        continue;
      }
      report.lines.push(`✗ ${label}：${reason}`);
      report.failed.push(item);
      report.ok = false;
      report.unreachable ||= temporary;
      return null;
    }
  };

  const counties = await read('countsByCounty', () => repo.countsByCounty(), (rows) =>
    rows.some((r) => r.venueCount > 0) ? null : '讀得到，但一個公開的場地都沒有',
  );
  // 第一項就連不上：後面也一樣，不要每一項都等到逾時
  if (report.unreachable) {
    report.lines.push('其他項目沒有試：連不上資料庫');
    return report;
  }

  // 用真的有場地的縣市、區、場地往下試：件數最多的那一個
  const county = most(counties, (r) => r.venueCount)?.countyCode ?? FALLBACK.county;
  const districts = await read('countsByDistrict', () => repo.countsByDistrict(county));
  const district = most(districts, (r) => r.total)?.districtCode ?? FALLBACK.district;
  const cards = await read('listByDistrict', () => repo.listByDistrict(district));
  const listed = cards?.[0];
  const venue = listed ?? FALLBACK.venue;

  await read('getVenue', () => repo.getVenue(venue.id), (detail) =>
    listed && detail?.id !== listed.id ? '清單上有的場地，打開是空的' : null,
  );
  await read('getVenueStallLists', () => repo.getVenueStallLists(venue.id));
  // 這一個方法讀不到時不會丟錯，是算進 failed
  await read('venueStatuses', () => repo.venueStatuses([venue.id]), (r) => (r.failed > 0 ? '讀不到' : null));
  await read('search', () => repo.search(venue.name, { limit: 1 }));
  await read('nearby', () => repo.nearby(venue.lng, venue.lat, 1000, { limit: 1 }));
  await read('inBBox', () =>
    repo.inBBox(
      { minLng: venue.lng - 0.01, minLat: venue.lat - 0.01, maxLng: venue.lng + 0.01, maxLat: venue.lat + 0.01 },
      { limit: 1 },
    ),
  );
  await read('findVenues', () => repo.findVenues(toFindFilters(DEFAULT_FIND_FILTERS, { coords: null, now }), { limit: 1 }));
  // 首頁清單照縣市往下列：參數送得到還不夠，沒有真的照縣市排的話，縣市底下只列得出一兩個場地
  const withVenues = new Set(counties?.filter((r) => r.venueCount > 0).map((r) => r.countyCode));
  const firstCounty = COUNTIES.find((c) => withVenues.has(c.code))?.code;
  await read(
    'findVenuesByArea',
    () => repo.findVenues({ includeUnknownLegal: true, byArea: true }, { limit: 1 }),
    ([first]) => (firstCounty && first?.countyCode !== firstCounty ? '讀得到，但沒有照縣市排' : null),
  );
  await read('recruitmentNotices', () => repo.recruitmentNotices([venue.id]));
  await read('recentFeePlans', () => repo.recentFeePlans(1));
  await read('searchStallItems', () => repo.searchStallItems('地瓜球', { limit: 1 }));
  return report;
}

/** 讀不到時，Actions 的紅色錯誤要寫的標題與下一步 */
export function failureAdvice(report: LiveApiReport): { title: string; body: string } {
  const which = report.failed.map((item) => LABELS[item]).join('、');
  return report.unreachable
    ? {
        title: '連不上正式資料庫，這一版沒有推到 iPhone',
        body: `讀不到：${which}。請到 Supabase Dashboard 看專案狀態（被暫停就按 Restore），恢復後重新執行這個工作。iPhone 上還是上一版。`,
      }
    : {
        title: 'App 和正式資料庫對不上，這一版沒有推到 iPhone',
        body: `讀不到：${which}。多半是新的 migration 還沒部署：先跑 Supabase Deploy 的 dry-run 與 apply，再重新執行這個工作。iPhone 上還是上一版，不受影響。`,
      };
}
