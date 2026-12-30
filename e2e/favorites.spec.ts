/**
 * 收藏：存在本機（網頁版 localStorage），重新整理後仍在；移除後也要持久。
 * 失敗情況（ADR-0009、APP_SPEC §4.7）：讀取失敗不可顯示成「還沒有收藏」、要能重試；寫入失敗要顯示規格原文並還原按鈕。
 * 驗收（APP_SPEC §4.7）：收藏／取消收藏不發任何請求；重開 App、飛航模式下收藏仍在；
 * 收藏彈跳在「減少動態效果」時停用（DESIGN §7 第 4 項）；網頁版（localStorage）行為相同＝這個檔案的每一個測試。
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { startAppOfflineOnNextLoad } from './support/appLifecycle';
import { EAST_MARKET, GONE_VENUE, QINGSHUI_CLOSED, WUFENG_MARKET, WURI_PAUSED, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow } from './support/layout';
import { installRequestLog, loggedCalls } from './support/requestLog';
import {
  corruptFavoritesOnLoad,
  failFavoriteWrites,
  readFavoriteIds,
  readQueryCache,
  writeFavorites,
} from './support/storage';

const tab = (page: Page, name: '找攤位' | '收藏') => page.getByRole('tab', { name, exact: true });

/** 背景網路請求（頁面程式、字型、圖片等靜態檔不算）。示意資料模式下 App 一個都不該送 */
const NETWORK_TYPES = new Set(['fetch', 'xhr', 'eventsource', 'websocket']);

/** 等瀏覽器再畫幾個畫面：要證明「沒有發生」時，給 App 足夠的時間反應（以畫面數計，不猜幾毫秒） */
async function waitFrames(page: Page, frames: number) {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    frames,
  );
}

/** 收藏鈕圖示外層（Animated.View，彈跳的縮放加在這一層）目前的倍率 */
async function iconScale(button: Locator): Promise<number> {
  return button
    .locator('svg')
    .first()
    .evaluate((svg) => {
      const t = getComputedStyle(svg.parentElement as HTMLElement).transform;
      return t === 'none' ? 1 : new DOMMatrixReadOnly(t).a;
    });
}

/**
 * 按收藏鈕，量圖示的縮放：每畫一個畫面讀一次圖示外層的 transform，直到按鈕的無障礙名稱變成 labelAfter 之後，
 * 再量 afterMs 毫秒、而且至少 20 個畫面（放大 120ms＋彈回約 300ms 都涵蓋；以時間計，不受瀏覽器每秒畫幾張影響）。
 * 回傳量到的最大／最小倍率與按鈕有沒有真的切換。
 */
async function iconScaleWhileToggling(page: Page, button: Locator, labelAfter: string, afterMs = 700) {
  const icon = await button.locator('svg').first().elementHandle();
  if (!icon) throw new Error('收藏按鈕裡找不到圖示');
  const sampling = page.evaluate(
    ([svg, label, ms]) =>
      new Promise<{ max: number; min: number; toggled: boolean }>((resolve) => {
        const wrapper = (svg as Element).parentElement as HTMLElement;
        const pressable = wrapper.closest('[role="button"]') as HTMLElement;
        let max = 1;
        let min = 1;
        let toggledAt: number | null = null;
        let framesAfter = 0;
        const deadline = performance.now() + 10_000;
        const tick = (now: number) => {
          const t = getComputedStyle(wrapper).transform;
          const scale = t === 'none' ? 1 : new DOMMatrixReadOnly(t).a;
          max = Math.max(max, scale);
          min = Math.min(min, scale);
          if (toggledAt === null && pressable.getAttribute('aria-label') === label) toggledAt = now;
          if (toggledAt !== null) framesAfter += 1;
          const done = toggledAt !== null && now - toggledAt >= ms && framesAfter >= 20;
          if (done || now > deadline) resolve({ max, min, toggled: toggledAt !== null });
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    [icon, labelAfter, afterMs] as const,
  );
  await button.tap();
  return sampling;
}

const record = (v: { id: string; name: string }, districtName: string, addedAt: string) => ({
  id: v.id,
  name: v.name,
  countyName: '臺中市',
  districtName,
  isDemo: true,
  addedAt,
});
const EAST_MARKET_RECORD = record(EAST_MARKET, '東區', '2026-11-30T08:00:00.000Z');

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

  test('不用點進去就知道：招商中的寫哪天截止、有說明的寫開頭；暫停營業的不寫招商，已歇業的只剩徽章', async ({ page, favorites }) => {
    // 西屯的招商 12/10 截止：日期要固定，不然過了那天這條測試就會紅
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });
    await favorites.goto();
    await writeFavorites(page, [
      record(XITUN_FAIR, XITUN_FAIR.district.name, '2026-12-04T03:00:00.000Z'),
      record(WUFENG_MARKET, WUFENG_MARKET.district.name, '2026-12-03T03:00:00.000Z'),
      record(WURI_PAUSED, WURI_PAUSED.district.name, '2026-12-02T03:00:00.000Z'),
      record(QINGSHUI_CLOSED, QINGSHUI_CLOSED.district.name, '2026-12-01T03:00:00.000Z'),
    ]);
    await page.reload();

    const fair = favorites.item(XITUN_FAIR.name);
    await expect(fair.getByText('招商中', { exact: true })).toBeVisible();
    await expect(fair.getByText('12/10（四）截止', { exact: true })).toBeVisible();
    await expect(fair).toHaveAccessibleName(new RegExp(`^${XITUN_FAIR.name}，示意資料，臺中市西屯區，招商中，2026 年 12 月 10 日截止，`));

    const market = favorites.item(WUFENG_MARKET.name);
    await expect(market.getByText(WUFENG_MARKET.cardNote, { exact: true })).toBeVisible();
    await expect(market).toHaveAccessibleName(`${WUFENG_MARKET.name}，示意資料，臺中市霧峰區，${WUFENG_MARKET.cardNote}`);

    // 這兩個在示意資料裡都有「常態招商」：寫出來會讓人以為現在能報名
    const paused = favorites.item(WURI_PAUSED.name);
    await expect(paused).toContainText('週六、日營業的河濱市集');
    await expect(paused).not.toContainText('招商');
    const closed = favorites.item(QINGSHUI_CLOSED.name);
    await expect(closed).toContainText('已歇業');
    await expect(closed).toHaveAccessibleName(`${QINGSHUI_CLOSED.name}，已歇業，示意資料，臺中市清水區`);

    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
    await fair.tap();
    await expect(page).toHaveURL(new RegExp(`/venue/${XITUN_FAIR.id}$`));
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

test.describe('收藏只存在這支手機（APP_SPEC §4.7 驗收）', () => {
  test('收藏、取消收藏都不發請求（收藏分頁開著也一樣）；回到收藏分頁只查這一個的最新狀態，移除不重查', async ({
    page,
    favorites,
    find,
    venue,
  }) => {
    await installRequestLog(page);
    const requests: string[] = [];
    page.on('request', (r) => {
      if (NETWORK_TYPES.has(r.resourceType())) requests.push(`${r.method()} ${r.url()}`);
    });

    await test.step('先打開收藏分頁（之後一直開在背景）：頂部說明與空狀態照規格，按「去找攤位」切到找攤位', async () => {
      await favorites.goto();
      await expect(favorites.storageNote).toBeVisible();
      await expect(favorites.emptyState).toBeVisible();
      await expect(favorites.emptyMessage).toBeVisible();
      await favorites.emptyAction.tap();
      await expect(find.title).toBeVisible();
      await find.waitForSettled();
    });

    // 從清單點第一個場地進場地頁（App 內切換，收藏分頁一直開著）
    const card = find.venueCards().first();
    const name = ((await card.getAttribute('aria-label')) ?? '').split('，')[0];
    await card.tap();
    await expect(venue.heading(name)).toBeVisible();
    const id = new URL(page.url()).pathname.split('/').pop() ?? '';
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    const callsBefore = await loggedCalls(page);
    const requestsBefore = requests.length;
    const expectNothingSent = async () => {
      await waitFrames(page, 10);
      expect(await loggedCalls(page)).toEqual(callsBefore);
      expect(requests.slice(requestsBefore)).toEqual([]);
    };

    await test.step('加入收藏：寫進手機，沒有任何請求', async () => {
      await venue.addFavorite.tap();
      await expect(venue.removeFavorite).toBeVisible();
      await expect.poll(() => readFavoriteIds(page)).toEqual([id]);
      await expectNothingSent();
    });

    await test.step('取消收藏：從手機刪掉，也沒有任何請求', async () => {
      await venue.removeFavorite.tap();
      await expect(venue.addFavorite).toBeVisible();
      await expect.poll(() => readFavoriteIds(page)).toEqual([]);
      await expectNothingSent();
    });

    await test.step('再加入、回到收藏分頁：顯示清單時才查最新狀態，只查這一個、查一次', async () => {
      await venue.addFavorite.tap();
      await expect.poll(() => readFavoriteIds(page)).toEqual([id]);
      await expectNothingSent();
      await page.goBack();
      await expect(find.title).toBeVisible();
      await tab(page, '收藏').tap();
      await expect(favorites.item(name)).toBeVisible();
      await expect.poll(async () => (await loggedCalls(page, 'venueStatuses')).map((c) => c.args[0])).toEqual([[id]]);
    });

    await test.step('在收藏分頁移除：不重查最新狀態，也沒有其他請求', async () => {
      const callsBeforeRemove = await loggedCalls(page);
      await favorites.removeButton(name).tap();
      await expect(favorites.emptyState).toBeVisible();
      await expect.poll(() => readFavoriteIds(page)).toEqual([]);
      await waitFrames(page, 10);
      expect(await loggedCalls(page)).toEqual(callsBeforeRemove);
      expect(requests.slice(requestsBefore)).toEqual([]);
    });
  });

  test('重開 App、飛航模式下收藏仍在：照收藏時存的名稱與地區列出，說最新狀態沒讀到；點進去是手機裡存的場地頁', async ({
    page,
    venue,
    favorites,
    network,
  }) => {
    // 這個場地 2026-12-31 中午以前在招商：連得上時寫「招商中」，離線時不能寫
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await venue.addFavorite.tap();
    await expect.poll(() => readFavoriteIds(page)).toEqual([EAST_MARKET.id]);
    // 場地頁也存進手機了（persister 節流約 1 秒），等一下離線時才點得開
    await expect.poll(() => readQueryCache(page)).toContain(EAST_MARKET.id);

    await test.step('重開 App：收藏仍在', async () => {
      await favorites.goto();
      await expect(favorites.item(EAST_MARKET.name)).toContainText('招商中');
      await expect(favorites.reloadStatuses).toHaveCount(0);
    });

    await test.step('飛航模式下重開 App：收藏仍在（名稱、地區是收藏時存的），最新狀態沒讀到就照實說', async () => {
      await startAppOfflineOnNextLoad(page);
      await favorites.goto();
      await expect(network.root).toContainText('目前離線');
      await expect(favorites.item(EAST_MARKET.name)).toBeVisible();
      await expect(favorites.item(EAST_MARKET.name)).toContainText('臺中市東區');
      await expect(
        page.getByText('有 1 個收藏沒讀到最新狀態（可能是網路不穩），這幾個看不出有沒有停業、有沒有在招商。', { exact: true }),
      ).toBeVisible();
      await expect(favorites.reloadStatuses).toBeVisible();
      // 沒讀到不等於已下架：不標任何營業狀態，也不寫上次看到的招商
      await expect(page.getByLabel(/^營業狀態：/)).toHaveCount(0);
      await expect(favorites.item(EAST_MARKET.name)).toHaveAccessibleName(`${EAST_MARKET.name}，示意資料，臺中市東區`);
    });

    await test.step('點收藏進場地頁：顯示手機裡存的那份，仍是已收藏', async () => {
      await favorites.item(EAST_MARKET.name).tap();
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
      await expect(venue.removeFavorite).toBeVisible();
      await expect(page.getByText('資料載入失敗', { exact: false })).toHaveCount(0);
    });
  });
});

test.describe('收藏按鈕的彈跳（DESIGN §7 第 4 項）', () => {
  test('對照組（一般設定）：加入收藏時圖示放大到約 1.25 倍再彈回；取消收藏只換圖示、不彈跳', async ({ page, venue }) => {
    await venue.goto(EAST_MARKET.id);
    await expect(venue.addFavorite).toBeEnabled();

    const add = await iconScaleWhileToggling(page, venue.addFavorite, '取消收藏');
    expect(add.toggled).toBe(true);
    expect(add.max).toBeGreaterThan(1.2);
    expect(add.max).toBeLessThan(1.3);

    // 等彈跳完全停下（彈簧停住時會剛好回到 1），再量取消收藏，免得量到上一次的尾巴
    await expect.poll(() => iconScale(venue.removeFavorite)).toBe(1);
    const remove = await iconScaleWhileToggling(page, venue.removeFavorite, '加入收藏');
    expect(remove).toEqual({ max: 1, min: 1, toggled: true });
  });

  test('開啟「減少動態效果」：加入收藏只換成實心圖示與「已收藏」，圖示完全不縮放', async ({ page, venue }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await venue.goto(EAST_MARKET.id);
    await expect(venue.addFavorite).toBeEnabled();

    const add = await iconScaleWhileToggling(page, venue.addFavorite, '取消收藏');
    expect(add).toEqual({ max: 1, min: 1, toggled: true });
    await expect(venue.removeFavorite).toContainText('已收藏');
    await expect.poll(() => readFavoriteIds(page)).toEqual([EAST_MARKET.id]);
  });
});
