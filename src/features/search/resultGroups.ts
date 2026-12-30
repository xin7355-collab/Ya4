/**
 * 搜尋結果分組顯示（APP_SPEC §4.6）：縣市／鄉鎮市區／場地三組，每組先顯示 5 筆＋「顯示全部 N 個…」。
 *
 * 為什麼每組都要收：搜「台中」會命中 1 個縣市、29 區、十幾個場地。以前只有鄉鎮市區收合（先 6 筆），
 * 場地一次全列；縣市搜「縣」「市」也是一次十幾列，iPhone SE 打開鍵盤後要捲很久才看得到下一組。
 * 按鈕文字寫出總數與種類（不是只寫「看更多」）：VoiceOver 單獨念到按鈕時也知道會展開什麼。
 *
 * 場地是跟資料庫要的，一次最多 SEARCH_VENUE_LIMIT 筆。拿滿了就不知道總數：按鈕寫「顯示前 50 個場地」，下面說明
 * 可能還有、怎麼縮小範圍。以前寫成「顯示全部 20 個場地」，搜「夜市」列出來的全在臺北市，看起來像別的縣市都沒有夜市
 * （2026-12-25 用正式資料走查時發現；示意資料只有十幾個場地，碰不到上限）。
 */
import { SEARCH_VENUE_LIMIT } from '@/lib/searchQuery';
import { venueRowView, type VenueRowView } from '@/lib/venueRow';
import { closedStatusOf } from '@/lib/venueStatus';
import type { SearchResult } from '@/types/domain';

/** 每組先顯示幾筆 */
export const SEARCH_GROUP_PREVIEW = 5;

export type SearchGroupKey = 'county' | 'district' | 'venue';

/** 組標題與「顯示全部」的量詞 */
export const SEARCH_GROUPS: Readonly<Record<SearchGroupKey, { title: string; unit: string }>> = {
  county: { title: '縣市', unit: '個縣市' },
  district: { title: '鄉鎮市區', unit: '個鄉鎮市區' },
  venue: { title: '場地', unit: '個場地' },
};

export interface GroupPreview<T> {
  /** 要畫出來的列 */
  shown: T[];
  /** 「顯示全部 N 個…」（拿滿上限時「顯示前 N 個…」）按鈕文字；不需要按鈕時為 null */
  showAllLabel: string | null;
  /** 拿滿上限時的說明（展開前後都在最下面）；沒有是 null */
  moreHint: string | null;
}

/** 場地拿滿上限時的說明：可能還有更多、怎麼縮小範圍 */
export const VENUE_LIMIT_HINT = `只列最符合的 ${SEARCH_VENUE_LIMIT} 個場地，可能還有更多。加上縣市或區名再找，例如「臺中夜市」「板橋市場」。`;

/**
 * 一組要顯示哪些列：展開了、或總數不超過 limit 就全部顯示；否則顯示前 limit 筆＋「顯示全部」。
 * 只多 1 筆也收（規格是「先顯示 5 筆」）；limit 不合理（≤ 0、NaN）時用預設 5，不會變成一筆都不顯示。
 */
export function previewGroup<T>(
  rows: readonly T[],
  key: SearchGroupKey,
  expanded: boolean,
  limit: number = SEARCH_GROUP_PREVIEW,
): GroupPreview<T> {
  const n = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : SEARCH_GROUP_PREVIEW;
  // 縣市與鄉鎮市區是本機資料，數得到總數；只有場地會拿滿上限
  const capped = key === 'venue' && rows.length >= SEARCH_VENUE_LIMIT;
  const moreHint = capped ? VENUE_LIMIT_HINT : null;
  if (expanded || rows.length <= n) return { shown: [...rows], showAllLabel: null, moreHint };
  return {
    shown: rows.slice(0, n),
    showAllLabel: `顯示${capped ? '前' : '全部'} ${rows.length} ${SEARCH_GROUPS[key].unit}`,
    moreHint,
  };
}

/**
 * 場地那一列寫什麼：和收藏清單同一套（src/lib/venueRow.ts）——有沒有在招商、哪天截止、是不是正在改建，
 * 不用一個一個點進場地頁看；暫停營業、已歇業的掛徽章，不標的話攤販會照名稱跑去一個已經拆掉的市場。
 */
export function searchRowView(r: SearchResult, today: Date): VenueRowView {
  return venueRowView(
    {
      name: r.title,
      area: r.subtitle ?? '',
      isDemo: r.isDemo === true,
      availability: r.status === 'published' ? 'open' : (closedStatusOf(r.status) ?? 'unknown'),
      now: r,
    },
    today,
  );
}

/** 三組都收合（換關鍵字時回到這個狀態） */
export const COLLAPSED_GROUPS: Readonly<Record<SearchGroupKey, boolean>> = { county: false, district: false, venue: false };
