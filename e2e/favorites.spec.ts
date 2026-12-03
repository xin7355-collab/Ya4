/**
 * 收藏：存在本機（網頁版 localStorage），重新整理後仍在；移除後也要持久。
 * 失敗情況（ADR-0009、APP_SPEC §4.7）：讀取失敗不可顯示成「還沒有收藏」、要能重試；寫入失敗要顯示規格原文並還原按鈕。
 */
import { expect, test } from './fixtures';
import { EAST_MARKET, GONE_VENUE, QINGSHUI_CLOSED, WURI_PAUSED } from './support/demo';
import { corruptFavoritesOnLoad, failFavoriteWrites, writeFavorites } from './support/storage';

const EAST_MARKET_RECORD = {
  id: EAST_MARKET.id,
  name: EAST_MARKET.name,
  countyName: '臺中市',
  districtName: '東區',
  isDemo: true,
  addedAt: '2026-11-30T08:00:00.000Z',
};

test.describe('收藏', () => {
  test('加入收藏 → 重新整理仍在 → 收藏分頁看得到 → 移除後重新整理仍是空的', async ({ page, venue, favorites }) => {
    await test.step('一開始沒有收藏', async () => {
      await favorites.goto();
      await expect(favorites.emptyState).toBeVisible();
    });

    await test.step('在場地頁加入收藏', async () => {
      await venue.goto(EAST_MARKET.id);
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
      await venue.addFavorite.tap();
      await expect(venue.removeFavorite).toBeVisible();
    });

    await test.step('重新整理場地頁：仍是已收藏', async () => {
      await page.reload();
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
      await expect(venue.removeFavorite).toBeVisible();
    });

    await test.step('收藏分頁（重新載入）列出該場地，點了回到場地頁', async () => {
      await favorites.goto();
      await expect(favorites.item(EAST_MARKET.name)).toBeVisible();
      await favorites.item(EAST_MARKET.name).tap();
      await expect(page).toHaveURL(new RegExp(`/venue/${EAST_MARKET.id}$`));
    });

    await test.step('移除收藏後重新整理：回到空狀態', async () => {
      await favorites.goto();
      await favorites.removeButton(EAST_MARKET.name).tap();
      await expect(favorites.emptyState).toBeVisible();
      await page.reload();
      await expect(favorites.title).toBeVisible();
      await expect(favorites.emptyState).toBeVisible();
    });
  });

  test('最新狀態：暫停營業、已歇業、已下架各自標示（已歇業、已下架變灰），已下架的可以移除', async ({ page, favorites }) => {
    const record = (v: { id: string; name: string }, districtName: string, addedAt: string) => ({
      id: v.id,
      name: v.name,
      countyName: '臺中市',
      districtName,
      isDemo: true,
      addedAt,
    });
    await favorites.goto();
    await writeFavorites(page, [
      record(GONE_VENUE, '中區', '2026-12-01T08:00:00.000Z'),
      record(QINGSHUI_CLOSED, QINGSHUI_CLOSED.district.name, '2026-11-30T09:00:00.000Z'),
      record(WURI_PAUSED, WURI_PAUSED.district.name, '2026-11-30T08:30:00.000Z'),
      EAST_MARKET_RECORD,
    ]);
    await page.reload();

    const badge = (label: string) => page.getByLabel(`營業狀態：${label}`, { exact: true });
    await expect(favorites.item(EAST_MARKET.name)).toBeVisible();
    await expect(badge('已下架')).toHaveCount(1);
    await expect(badge('已歇業')).toHaveCount(1);
    await expect(badge('暫停營業')).toHaveCount(1);
    // 狀態念在名稱後面（VoiceOver）；營業中的不加
    await expect(favorites.item(GONE_VENUE.name)).toHaveAccessibleName(new RegExp(`^${GONE_VENUE.name}，已下架，`));
    await expect(favorites.item(QINGSHUI_CLOSED.name)).toHaveAccessibleName(new RegExp(`^${QINGSHUI_CLOSED.name}，已歇業，`));
    await expect(favorites.item(WURI_PAUSED.name)).toHaveAccessibleName(new RegExp(`^${WURI_PAUSED.name}，暫停營業，`));
    await expect(favorites.item(EAST_MARKET.name)).not.toHaveAccessibleName(/已下架|已歇業|暫停營業/);
    // 示意資料不會查詢失敗：不顯示「沒讀到最新狀態」
    await expect(page.getByText(/沒讀到最新狀態/)).toHaveCount(0);

    await favorites.removeButton(GONE_VENUE.name).tap();
    await expect(favorites.item(GONE_VENUE.name)).toHaveCount(0);
    await expect(badge('已下架')).toHaveCount(0);
    // 移除後其他標示照舊
    await expect(badge('已歇業')).toHaveCount(1);
    await expect(badge('暫停營業')).toHaveCount(1);
    await page.reload();
    await expect(favorites.item(QINGSHUI_CLOSED.name)).toBeVisible();
    await expect(favorites.item(GONE_VENUE.name)).toHaveCount(0);
  });

  test('讀取失敗：收藏分頁顯示「收藏讀取失敗」與重試，不顯示「還沒有收藏」；修好後按重試就列出來', async ({ page, favorites }) => {
    await corruptFavoritesOnLoad(page);
    await favorites.goto();
    await expect(favorites.loadError).toBeVisible();
    await expect(page.getByText('收藏暫時無法讀取，請稍後再試。', { exact: true })).toBeVisible();
    await expect(favorites.emptyState).toBeHidden();

    await writeFavorites(page, [EAST_MARKET_RECORD]);
    await favorites.retryButton.tap();
    await expect(favorites.item(EAST_MARKET.name)).toBeVisible();
    await expect(favorites.loadError).toBeHidden();
  });

  test('讀取失敗：場地頁收藏按鈕停用並說明原因；按「重試」讀到後恢復可按', async ({ page, venue }) => {
    await corruptFavoritesOnLoad(page);
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect(venue.addFavorite).toBeDisabled();
    await expect(venue.favoriteLoadFailed).toBeVisible();

    await writeFavorites(page, null);
    await venue.favoriteRetry.tap();
    await expect(venue.addFavorite).toBeEnabled();
    await expect(venue.favoriteLoadFailed).toBeHidden();
  });

  test('寫入失敗：顯示「收藏沒有存成功，請再試一次」、按鈕還原；恢復後再按就存好', async ({ page, venue }) => {
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect(venue.addFavorite).toBeEnabled();

    await failFavoriteWrites(page, true);
    await venue.addFavorite.tap();
    await expect(venue.favoriteSaveFailed).toBeVisible();
    await expect(venue.addFavorite).toBeVisible();
    await expect(venue.removeFavorite).toHaveCount(0);

    await failFavoriteWrites(page, false);
    await venue.addFavorite.tap();
    await expect(venue.removeFavorite).toBeVisible();
    await page.reload();
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect(venue.removeFavorite).toBeVisible();
  });
});
