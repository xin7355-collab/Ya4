/**
 * venue_viewed 的 source（從哪裡打開場地頁）：清單在 router.push 前呼叫 noteVenueSource，
 * 場地頁再用 peekVenueSource 讀。不放在網址參數：網址會被分享出去，收到連結的人不該被算成「從找攤位來的」；
 * 也不改動既有的場地網址。
 *
 * 只在記憶體、只記最後一次；60 秒內、同一個路由 id 才算數。沒有提示（外部連結、重新整理、瀏覽器上一頁）→ 'link'。
 */
import type { VenueViewSource } from '@/lib/analyticsEvents';

const HINT_TTL_MS = 60_000;

let pending: { routeId: string; source: VenueViewSource; at: number } | null = null;

export function noteVenueSource(routeId: string, source: VenueViewSource, now: number = Date.now()): void {
  pending = { routeId, source, at: now };
}

/** 只讀不清（React 可能重複執行 render）；下一次 noteVenueSource 會覆蓋 */
export function peekVenueSource(routeId: string | undefined, now: number = Date.now()): VenueViewSource {
  const p = pending;
  if (!routeId || !p || p.routeId !== routeId) return 'link';
  if (now < p.at || now - p.at > HINT_TTL_MS) return 'link';
  return p.source;
}

/** 測試用 */
export function resetVenueSourceForTesting(): void {
  pending = null;
}
