/**
 * 「我的 → 本機資料」的清除快取、清除收藏（APP_SPEC §4.9：各自確認；清除快取不會清掉收藏）。
 * 網頁版「存在手機上的資料」是 localStorage：查詢快取一個 key、收藏一個 key（e2e/support/storage.ts）。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { EAST_MARKET } from './support/demo';
import { failFavoriteWrites, queryCacheTimestamp, readQueryCache, writeFavorites } from './support/storage';

const EAST_MARKET_RECORD = {
  id: EAST_MARKET.id,
  name: EAST_MARKET.name,
  countyName: '臺中市',
  districtName: '東區',
  isDemo: true,
  addedAt: '2026-11-30T08:00:00.000Z',
};

const tab = (page: Page, name: '收藏' | '我的') => page.getByRole('tab', { name });

test.describe('我的 → 本機資料', () => {
  test('清除快取：手機上的場地資料被清掉、之後也不會被寫回去；收藏還在；場地頁重新讀得到', async ({
    page,
    venue,
    favorites,
    profile,
  }) => {
    await test.step('看過一個場地並加入收藏：場地資料存進手機', async () => {
      await venue.goto(EAST_MARKET.id);
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
      await venue.addFavorite.tap();
      await expect(venue.removeFavorite).toBeVisible();
      await expect.poll(() => readQueryCache(page)).toContain(EAST_MARKET.id);
    });

    await test.step('我的 → 清除快取：先展開確認，按了「清除快取」才清', async () => {
      // 重新載入：App 會先從手機讀回快取（讀完前不能按），清除時記憶體裡也有那個場地
      await profile.goto();
      await expect(profile.clearCacheRow).toBeEnabled();
      await profile.clearCacheRow.tap();
      await expect(profile.confirmQuestion('確定要清除快取嗎？')).toBeVisible();
      await expect(profile.clearCacheRow).toHaveAttribute('aria-expanded', 'true');
      await profile.confirmButton('清除快取').tap();
      await expect(page.getByText('已清除快取，正在重新讀取最新資料。', { exact: true })).toBeVisible();
      await expect(profile.confirmQuestion('確定要清除快取嗎？')).toBeHidden();
    });

    await test.step('手機上的快取沒有那個場地了', async () => {
      await expect.poll(() => readQueryCache(page)).not.toContain(EAST_MARKET.id);
    });

    await test.step('切到收藏分頁：收藏還在；快取又寫了一次，舊的場地資料也沒有被寫回去', async () => {
      // 收藏分頁會查場地狀態：這個查詢本身不存進手機，但會讓 persister 把整個記憶體快取再寫一次。
      // 只刪手機上的那份、沒清記憶體的話，舊的場地資料就是在這一次被寫回去的
      const before = await page.evaluate(() => Date.now());
      await tab(page, '收藏').tap();
      await expect(favorites.item(EAST_MARKET.name)).toBeVisible();
      await expect.poll(() => queryCacheTimestamp(page), { message: '切到收藏分頁後，快取應該再寫一次' }).toBeGreaterThan(before);
      expect(await readQueryCache(page)).not.toContain(EAST_MARKET.id);
    });

    await test.step('點進去場地頁重新讀得到', async () => {
      await favorites.item(EAST_MARKET.name).tap();
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    });
  });

  test('清除收藏：沒有收藏不能按；先問一次，取消不會清，確認後清空，重新整理後仍是空的', async ({
    page,
    favorites,
    profile,
  }) => {
    await test.step('沒有收藏：「清除收藏」不能按，並說明還沒有收藏', async () => {
      await profile.goto();
      await expect(profile.clearFavoritesRow).toBeDisabled();
      await expect(profile.clearFavoritesRow).toContainText('這支手機上還沒有收藏。');
    });

    await test.step('有 1 個收藏：可以按，說明清除後不能復原', async () => {
      await writeFavorites(page, [EAST_MARKET_RECORD]);
      await profile.goto();
      await expect(profile.clearFavoritesRow).toBeEnabled();
      await expect(profile.clearFavoritesRow).toContainText('清除這支手機上的 1 個收藏，清除後不能復原。');
    });

    await test.step('按了先問；按「取消」收起來，收藏還在', async () => {
      await profile.clearFavoritesRow.tap();
      await expect(profile.confirmQuestion('確定要清除 1 個收藏嗎？')).toBeVisible();
      await profile.cancelButton.tap();
      await expect(profile.confirmQuestion('確定要清除 1 個收藏嗎？')).toBeHidden();
      await expect(profile.clearFavoritesRow).toHaveAttribute('aria-expanded', 'false');
      await expect(profile.clearFavoritesRow).toContainText('1 個收藏');
    });

    await test.step('再按一次並確認：清除完成，列變成不能按', async () => {
      await profile.clearFavoritesRow.tap();
      await profile.confirmButton('清除 1 個收藏').tap();
      await expect(page.getByText('已清除 1 個收藏。', { exact: true })).toBeVisible();
      await expect(profile.clearFavoritesRow).toBeDisabled();
      await expect(profile.clearFavoritesRow).toContainText('這支手機上還沒有收藏。');
    });

    await test.step('收藏分頁（重新載入）是空的', async () => {
      await favorites.goto();
      await expect(favorites.emptyState).toBeVisible();
    });
  });

  test('清除收藏寫入失敗：說明收藏都還在、可以再按一次；切到收藏分頁不會再跳一次「沒有存成功」', async ({
    page,
    favorites,
    profile,
  }) => {
    await profile.goto();
    await writeFavorites(page, [EAST_MARKET_RECORD]);
    await profile.goto();
    await expect(profile.clearFavoritesRow).toContainText('1 個收藏');

    await test.step('寫入失敗：收藏放回去，說明原因', async () => {
      await failFavoriteWrites(page, true);
      await profile.clearFavoritesRow.tap();
      await profile.confirmButton('清除 1 個收藏').tap();
      await expect(page.getByText('收藏沒有清除成功，收藏都還在，請再按一次。', { exact: true })).toBeVisible();
      await expect(profile.clearFavoritesRow).toContainText('清除這支手機上的 1 個收藏');
    });

    await test.step('切到收藏分頁：收藏還在，也沒有重複的「沒有存成功」訊息', async () => {
      await failFavoriteWrites(page, false);
      await tab(page, '收藏').tap();
      await expect(favorites.item(EAST_MARKET.name)).toBeVisible();
      // 收藏的訊息是分頁取得焦點後才取用（useFavoritesNotice），出現後 6 秒自己消失：
      // 等一下再「只看一次」。不能用會自動重試的 toHaveCount(0)，它會一直等到訊息消失而誤判通過
      await page.waitForTimeout(500);
      expect(await page.getByText(/收藏沒有存成功/).count()).toBe(0);
    });

    await test.step('恢復正常後再按一次：清除成功', async () => {
      await tab(page, '我的').tap();
      await profile.clearFavoritesRow.tap();
      await profile.confirmButton('清除 1 個收藏').tap();
      await expect(page.getByText('已清除 1 個收藏。', { exact: true })).toBeVisible();
      await expect(page.getByText('收藏沒有清除成功，收藏都還在，請再按一次。', { exact: true })).toBeHidden();
    });
  });
});
