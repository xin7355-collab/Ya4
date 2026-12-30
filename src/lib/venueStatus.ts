/**
 * 場地的營業狀態怎麼給攤販看：場地頁的橫幅與徽章、收藏清單與搜尋結果的標示。純函式，jest：__tests__/venueStatus.test.ts。
 *
 * 為什麼要有：地圖、找攤位、各區數量只列營業中（published）的場地；暫停營業、已歇業的場地照名稱搜得到
 * （標狀態、排最後，ADR-0014 補充二十七），也能從收藏或連結打開（RLS 讀得到，APP_SPEC §4.4「狀態處理」）。
 * 打開了卻看到「營業中」、招商的「前往報名」，攤販會白跑一趟或先匯款，所以場地頁一定要在最上面講清楚。
 *
 * 收藏清單（APP_SPEC §4.7）：只有「線上查詢成功」的那幾個才標狀態；查詢失敗或還沒查的不標——
 * 把「沒查到」說成「已下架」，會讓人把還在的場地刪掉。
 */
import type { VenueStatus, VenueStatusLookup } from '@/types/domain';

import { formatTaipeiDate } from './datetime';

export type ClosedVenueStatus = 'temporarily_closed' | 'permanently_closed';

const VENUE_STATUSES: ReadonlySet<string> = new Set<VenueStatus>([
  'draft',
  'published',
  'temporarily_closed',
  'permanently_closed',
  'merged',
]);

/** 伺服器回來的 status 是不是認得的值（不認得的不猜，當成沒查到） */
export function isVenueStatus(x: unknown): x is VenueStatus {
  return typeof x === 'string' && VENUE_STATUSES.has(x);
}

/** 暫停營業或已歇業；營業中、草稿、已合併、沒有狀態（搜尋結果的縣市與鄉鎮市區）回 null */
export function closedStatusOf(status: VenueStatus | null | undefined): ClosedVenueStatus | null {
  return status === 'temporarily_closed' || status === 'permanently_closed' ? status : null;
}

export interface VenueClosureNotice {
  status: ClosedVenueStatus;
  /** 徽章與橫幅的標題 */
  label: string;
  /** 橫幅內文 */
  body: string;
  /** 招商區塊最上面的提醒 */
  recruitmentNote: string;
  /** 已歇業不能再報名：招商的「前往報名頁面」按鈕不顯示 */
  hideApply: boolean;
}

/** 暫停營業、已歇業才有；營業中、草稿、已合併回 null（草稿與合併的場地攤販打不開，不在這裡處理） */
export function venueClosureNotice(status: VenueStatus): VenueClosureNotice | null {
  switch (status) {
    case 'temporarily_closed':
      return {
        status,
        label: '暫停營業',
        body:
          '這個場地目前暫停營業，地圖與找攤位暫時不會列出。下面是暫停前的資料；要去擺攤前，請先向管理單位確認恢復營業了沒有。',
        recruitmentNote: '場地暫停營業中，下面的招商可能已經不適用；報名或付款前，請先向管理單位確認。',
        hideApply: false,
      };
    case 'permanently_closed':
      return {
        status,
        label: '已歇業',
        body: '這個場地已歇業，資料保留作歷史參考，已經不能來擺攤。',
        recruitmentNote: '場地已歇業，下面的招商只是歷史紀錄，請不要報名或付款。',
        hideApply: true,
      };
    default:
      return null;
  }
}

/**
 * 橫幅最後一行：「2026/11/28 確認暫停營業」（台灣日期，DESIGN.md 的日期寫法）。下架一定附確認方式、確認時間就是那一天
 * （admin_set_venue_operating_status）；之後「仍正確」也會更新確認時間，意思是「那天確認還是暫停」。
 * 沒有確認時間不寫（不寫「— 確認」這種看不懂的字）。
 */
export function closureConfirmedLine(notice: VenueClosureNotice, verifiedAt: string | null): string | null {
  return verifiedAt ? `${formatTaipeiDate(verifiedAt)} 確認${notice.label}` : null;
}

/** 收藏的場地現在怎麼了；unknown＝沒查到（查詢失敗或還沒查），不標 */
export type FavoriteAvailability = 'open' | ClosedVenueStatus | 'unlisted' | 'unknown';

export function favoriteAvailability(id: string, lookup: VenueStatusLookup | undefined): FavoriteAvailability {
  // 查詢時 id 一律轉小寫（normalizeVenueIds），這裡用同一個寫法比對，大小寫不同也不會誤判成已下架
  const key = id.toLowerCase();
  if (!lookup || !lookup.checked.has(key)) return 'unknown';
  const status = lookup.statuses.get(key)?.status;
  if (status === undefined) return 'unlisted';
  if (status === 'published') return 'open';
  // 草稿（管理員登入時讀得到）、已合併：都已經不是公開的獨立場地
  return closedStatusOf(status) ?? 'unlisted';
}

export const FAVORITE_AVAILABILITY_LABEL: Readonly<Record<ClosedVenueStatus | 'unlisted', string>> = {
  temporarily_closed: '暫停營業',
  permanently_closed: '已歇業',
  unlisted: '已下架',
};

/** 收藏卡片要掛哪一種狀態徽章；營業中與沒查到的不標 */
export function favoriteBadgeStatus(a: FavoriteAvailability): ClosedVenueStatus | 'unlisted' | null {
  return a === 'open' || a === 'unknown' ? null : a;
}

/** 收藏卡片上的標示文字；營業中與沒查到的不標 */
export function favoriteAvailabilityLabel(a: FavoriteAvailability): string | null {
  const badge = favoriteBadgeStatus(a);
  return badge ? FAVORITE_AVAILABILITY_LABEL[badge] : null;
}

/** 卡片要不要變灰（APP_SPEC §4.7：已歇業、已下架；暫停營業之後可能恢復，不變灰） */
export function isFavoriteDimmed(a: FavoriteAvailability): boolean {
  return a === 'permanently_closed' || a === 'unlisted';
}

/** 部分查詢失敗時的說明：說出幾個沒讀到、那幾個現在怎麼顯示（不默默失敗）；畫面旁邊附「重新讀取」 */
export function favoriteStatusFailureText(failed: number): string | null {
  if (!Number.isFinite(failed) || failed <= 0) return null;
  return `有 ${failed} 個收藏沒讀到最新狀態（可能是網路不穩），這幾個看不出有沒有停業、有沒有在招商。`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 批次查詢一次幾個 id：50 個 uuid 的網址約 2 KB，遠低於網址長度上限；收藏上限 200 → 最多 4 次 */
export const VENUE_STATUS_CHUNK = 50;

/**
 * 只留 uuid 格式（其他格式送進 in() 會讓整批 22P02）、轉小寫（資料庫回傳的 uuid 是小寫；
 * 兩邊寫法不同的話，查到了也對不上，會被誤判成已下架）、去重。
 */
export function normalizeVenueIds(ids: readonly string[]): string[] {
  return Array.from(new Set(ids.filter((id) => UUID_RE.test(id)).map((id) => id.toLowerCase())));
}

/** normalizeVenueIds 之後切成一批一批 */
export function venueStatusChunks(ids: readonly string[], size: number = VENUE_STATUS_CHUNK): string[][] {
  const unique = normalizeVenueIds(ids);
  const step = Math.max(1, Math.floor(size));
  const out: string[][] = [];
  for (let i = 0; i < unique.length; i += step) out.push(unique.slice(i, i + step));
  return out;
}

/**
 * 收藏狀態查詢要用哪些 id（也是 query key）：只有「多了還沒查過的 id」才換一組重查。
 * 為什麼：移除收藏時如果跟著重查，每移除一個就多一次請求，離線時剛查到的標示還會跟著消失；
 * 移除後剩下的都已經查過，沿用上一組（previous，同一個陣列）就好。
 * 排序過：同一組收藏不管順序都是同一個 key。
 */
export function venueStatusQueryIds(ids: readonly string[], previous: readonly string[] | null): readonly string[] {
  const valid = normalizeVenueIds(ids).sort();
  if (previous) {
    const known = new Set(previous);
    if (valid.every((id) => known.has(id))) return previous;
  }
  return valid;
}
