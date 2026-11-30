/**
 * 網頁版收藏的 localStorage 操作（ADR-0009；與 src/services/storage/favoritesCore.ts 的 WEB_FAVORITES_KEY 相同）。
 * 用來模擬「讀取失敗」（內容損毀）與「寫入失敗」（setItem 丟錯，例如容量已滿）。
 */
import type { Page } from '@playwright/test';

export const WEB_FAVORITES_KEY = 'vendorlife.favorites.v2';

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
