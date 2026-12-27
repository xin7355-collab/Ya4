/**
 * 網頁版收藏的 localStorage 操作（ADR-0009；與 src/services/storage/favoritesCore.ts 的 WEB_FAVORITES_KEY 相同）。
 * 用來模擬「讀取失敗」（內容損毀）與「寫入失敗」（setItem 丟錯，例如容量已滿）；也可以讀出查詢快取（清除快取的測試）。
 */
import type { Page } from '@playwright/test';

import type { CountyVenueCount, VenueDetail } from '../../src/types/domain';

export const WEB_FAVORITES_KEY = 'vendorlife.favorites.v2';
/** 持久化的查詢快取（src/services/query/queryClient.ts 的 queryPersister key；網頁版存在 localStorage） */
export const WEB_QUERY_CACHE_KEY = 'vendorlife.query-cache.v2';

/** 讀出手機（網頁版：localStorage）上的查詢快取原文；沒有就回傳空字串 */
export async function readQueryCache(page: Page): Promise<string> {
  return page.evaluate((key) => window.localStorage.getItem(key) ?? '', WEB_QUERY_CACHE_KEY);
}

/**
 * 手機上那份查詢快取是什麼時候拍的（persister 每份快照的 timestamp，瀏覽器時間）；沒有或讀不懂回傳 0。
 * 用來確定「某個動作之後，快取真的又寫過一次」，不必猜要等幾秒。
 */
export async function queryCacheTimestamp(page: Page): Promise<number> {
  return page.evaluate((key) => {
    try {
      const raw = window.localStorage.getItem(key);
      const ts = raw ? (JSON.parse(raw) as { timestamp?: unknown }).timestamp : 0;
      return typeof ts === 'number' ? ts : 0;
    } catch {
      return 0;
    }
  }, WEB_QUERY_CACHE_KEY);
}

/**
 * 手機上存的那一種資料是什麼時候讀到的（queryKey 第一段＝root，取最新的一份；瀏覽器時間）；沒有回傳 0。
 * 重開 App 之前要等這個：快取最慢晚 1 秒才存。快照的時間（queryCacheTimestamp）變新，只代表開始讀的時候存過一次，
 * 讀到的資料不一定已經在裡面。
 */
export async function cachedDataUpdatedAt(page: Page, root: string): Promise<number> {
  return page.evaluate(
    ([key, wanted]) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) return 0;
      const saved = JSON.parse(raw) as { clientState: { queries: { queryKey: unknown[]; state: { dataUpdatedAt: number } }[] } };
      return Math.max(0, ...saved.clientState.queries.filter((q) => q.queryKey[0] === wanted).map((q) => q.state.dataUpdatedAt));
    },
    [WEB_QUERY_CACHE_KEY, root] as const,
  );
}

/**
 * 改寫手機上那份查詢快取的內容（逐一把 from 換成 to，每一組都必須至少出現一次）。
 * 用來模擬「手機裡存的是舊版或壞掉的資料」，例如網址不是 https://。回傳每一組換掉幾處。
 */
export async function rewriteQueryCache(page: Page, pairs: readonly (readonly [string, string])[]): Promise<number[]> {
  return page.evaluate(
    ([key, list]) => {
      let raw = window.localStorage.getItem(key) ?? '';
      const counts = list.map(([from, to]) => {
        const n = raw.split(from).length - 1;
        raw = raw.split(from).join(to);
        return n;
      });
      window.localStorage.setItem(key, raw);
      return counts;
    },
    [WEB_QUERY_CACHE_KEY, pairs] as const,
  );
}

/**
 * 之後每次載入頁面，先把手機上那份快取裡的示意資料改成正式資料（is_demo = false），用來看「正式版才有」的畫面。
 * 要和 startAppOfflineOnNextLoad 一起用：App 離線重開只能用手機裡這份，才不會重新讀到示意資料。
 * 在新頁面的程式跑之前才改：前一頁的 persister 可能還有一次寫入在排隊，當場改會被蓋回去。
 * `pairs`：另外要換掉的字（例如把縣市代碼換成別的縣市，看那個縣市的畫面）。
 */
export async function treatCacheAsRealDataOnNextLoad(page: Page, pairs: readonly (readonly [string, string])[] = []) {
  await page.addInitScript(
    ([key, list]) => {
      const raw = window.localStorage.getItem(key);
      if (raw) window.localStorage.setItem(key, list.reduce((text, [from, to]) => text.split(from).join(to), raw));
    },
    [WEB_QUERY_CACHE_KEY, [['"isDemo":true', '"isDemo":false'] as const, ...pairs]] as const,
  );
}

/**
 * 之後每次載入頁面，先把手機上那份快取裡某個場地的欄位換掉（整個欄位換成 patch 裡的值），用來看「示意資料沒有、
 * 正式資料常見」的內容（很長的備註、沒有確認日期…）。和 treatCacheAsRealDataOnNextLoad 一樣要離線重開 App 才看得到；
 * 兩個一起用時先呼叫哪一個都可以。
 */
export async function patchCachedVenueOnNextLoad(page: Page, venueId: string, patch: Partial<VenueDetail>) {
  await page.addInitScript(
    ([key, id, fields]) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const cache = JSON.parse(raw) as { clientState?: { queries?: { queryKey?: unknown[]; state?: { data?: unknown } }[] } };
      for (const q of cache.clientState?.queries ?? []) {
        const data = q.state?.data as { id?: string } | null | undefined;
        if (q.queryKey?.[0] === 'venue' && data?.id === id) Object.assign(data, fields);
      }
      window.localStorage.setItem(key, JSON.stringify(cache));
    },
    [WEB_QUERY_CACHE_KEY, venueId, patch] as const,
  );
}

/**
 * 之後每次載入頁面，先把手機上那份快取裡「各縣市件數」每一列的欄位換掉（undefined＝那個欄位不存在，像舊版 App 存的快取）。
 * 用來看「沒有一個場地登記可擺類別」「整個縣市都沒有攤位費」這種示意資料沒有、正式資料就是這樣的情況。
 * 要離線重開 App 才看得到（同 patchCachedVenueOnNextLoad）。
 */
export async function patchCachedCountyCountsOnNextLoad(page: Page, patch: Partial<CountyVenueCount>) {
  // 傳進瀏覽器的參數會轉成 JSON，值是 undefined 的欄位直接不見：要刪掉的欄位另外傳名稱
  const removed = Object.entries(patch).flatMap(([field, value]) => (value === undefined ? [field] : []));
  await page.addInitScript(
    ([key, fields, dropped]) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const cache = JSON.parse(raw) as { clientState?: { queries?: { queryKey?: unknown[]; state?: { data?: unknown } }[] } };
      for (const q of cache.clientState?.queries ?? []) {
        if (q.queryKey?.[0] === 'county-counts' && Array.isArray(q.state?.data)) {
          for (const row of q.state.data as Record<string, unknown>[]) {
            Object.assign(row, fields);
            for (const field of dropped) delete row[field];
          }
        }
      }
      window.localStorage.setItem(key, JSON.stringify(cache));
    },
    [WEB_QUERY_CACHE_KEY, patch, removed] as const,
  );
}

/**
 * 手機上（網頁版：localStorage）存的收藏場地 id，依存放順序；沒有或讀不懂回傳 null。
 * 用來確定「按了收藏，真的寫進手機了」，不必猜要等幾秒。
 */
export async function readFavoriteIds(page: Page): Promise<string[] | null> {
  return page.evaluate((key) => {
    try {
      const list: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
      return Array.isArray(list) ? list.map((item) => String((item as { id?: unknown }).id)) : null;
    } catch {
      return null;
    }
  }, WEB_FAVORITES_KEY);
}

/** 每次載入頁面前把收藏內容弄壞（JSON 解析失敗 → store 的 status 變成 error） */
export async function corruptFavoritesOnLoad(page: Page) {
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, '{壞掉的 JSON');
  }, WEB_FAVORITES_KEY);
}

/** 直接寫入收藏內容（模擬「修好了」）；items 為 null 時寫入空清單 */
export async function writeFavorites(page: Page, items: Record<string, unknown>[] | null) {
  await page.evaluate(([key, json]) => window.localStorage.setItem(key, json), [WEB_FAVORITES_KEY, JSON.stringify(items ?? [])] as const);
}

/**
 * 讓收藏的寫入失敗（只擋收藏那個 key，快取照常）。`on = false` 恢復正常。
 * 用 <html data-e2e-fail-favorites> 當開關，不在 window 上掛全域變數。
 */
export async function failFavoriteWrites(page: Page, on: boolean) {
  await page.evaluate(
    ([key, enable]) => {
      const root = document.documentElement;
      if (root.dataset.e2eFailFavoritesPatched !== '1') {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function setItem(this: Storage, k: string, v: string) {
          if (k === key && root.dataset.e2eFailFavorites === '1') {
            throw new DOMException('E2E 模擬寫入失敗', 'QuotaExceededError');
          }
          original.call(this, k, v);
        };
        root.dataset.e2eFailFavoritesPatched = '1';
      }
      root.dataset.e2eFailFavorites = enable ? '1' : '0';
    },
    [WEB_FAVORITES_KEY, on] as const,
  );
}
