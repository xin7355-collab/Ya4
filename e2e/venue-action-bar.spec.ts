/**
 * 場地頁底部固定行動列（APP_SPEC §4.4 第 10 項、DESIGN §5.12）：導航｜電話｜報名／官網／社群｜收藏。
 * 哪些按鈕的完整規則在 src/lib/venueActions.ts（jest 測邊界）；這裡在真的瀏覽器、兩種手機寬度（390、320）確認：
 * 一直在畫面底部、不擋住內容、按鈕夠大、依資料出現或隱藏、和頁面內容用同一條招商截止規則。
 * 按下去開哪個網址、記哪一筆統計在 analytics.spec.ts（那裡有攔截 window.open 與統計的工具）。
 *
 * 西屯市集的招商 2026-12-10 17:00 截止：固定瀏覽器的「現在」（setFixedTime；計時器照常跑），
 * 不然過了那天測試結果就變了。
 */
import { expect, test } from './fixtures';
import { EAST_MARKET, QINGSHUI_CLOSED, WURI_PAUSED, XITUN_FAIR } from './support/demo';

const XITUN_CALL = `電話 ${XITUN_FAIR.phone.number}，接通後轉分機 ${XITUN_FAIR.phone.ext}`;

test.describe('場地頁底部行動列', () => {
  test('一直在畫面最下面、每顆按鈕至少 44pt；捲到底，最後的「回報錯誤」在行動列上方、沒被擋住', async ({
    page,
    venue,
  }) => {
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('沒有視窗大小');

    const bar = await venue.actionBar.boundingBox();
    if (!bar) throw new Error('行動列沒有畫出來');
    // 不用捲就看得到：整條在視窗裡，貼著底部（下面只有安全區的留白）
    expect(bar.y + bar.height).toBeLessThanOrEqual(viewport.height);
    expect(viewport.height - (bar.y + bar.height)).toBeLessThanOrEqual(16);
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(viewport.width);

    const buttons = await venue.actionBar.getByRole('button').all();
    expect(buttons).toHaveLength(4);
    for (const b of buttons) {
      const box = await b.boundingBox();
      if (!box) throw new Error('按鈕沒有畫出來');
      expect(box.height, '觸控目標高度').toBeGreaterThanOrEqual(44);
      expect(box.width, '觸控目標寬度').toBeGreaterThanOrEqual(44);
    }

    // 捲到頁面最後一個按鈕：行動列如果是疊在內容上面，這顆會停在行動列底下
    await venue.reportButton.scrollIntoViewIfNeeded();
    const report = await venue.reportButton.boundingBox();
    const barAfter = await venue.actionBar.boundingBox();
    if (!report || !barAfter) throw new Error('畫面元素不見了');
    expect(barAfter.y, '捲動後行動列還在原位').toBeCloseTo(bar.y, 0);
    expect(report.y + report.height, '回報錯誤的底邊在行動列上方').toBeLessThanOrEqual(barAfter.y);
  });

  test('西屯市集：導航｜電話（念號碼與分機）｜報名｜收藏；招商截止後「報名」換成「官網」', async ({ page, venue }) => {
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.actionBar).toBeVisible();
    expect(await venue.barButtonNames()).toEqual(['導航', XITUN_CALL, '報名', '加入收藏']);
    // 畫面上的字與名稱開頭一致（WCAG 2.5.3）：看得到「電話」兩個字，不是號碼
    await expect(venue.barButton(XITUN_CALL)).toHaveText('電話');

    await page.clock.setFixedTime(XITUN_FAIR.afterDeadline);
    await page.reload();
    await expect(venue.actionBar).toBeVisible();
    expect(await venue.barButtonNames()).toEqual(['導航', XITUN_CALL, '官網', '加入收藏']);
    // 頁面裡的招商模組用同一條規則：顯示已截止
    await expect(page.getByText('已截止', { exact: true }).first()).toBeVisible();
  });

  test('沒有資料的不放：東區市場只有導航與收藏；暫停營業不放「報名」（頁面裡的報名按鈕照舊）；已歇業只剩收藏', async ({
    venue,
  }) => {
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    expect(await venue.barButtonNames()).toEqual(['導航', '加入收藏']);

    await venue.goto(WURI_PAUSED.id);
    await expect(venue.closureBanner('暫停營業')).toBeVisible();
    expect(await venue.barButtonNames()).toEqual(['導航', '加入收藏']);
    await expect(venue.applyButton).toHaveCount(1);

    await venue.goto(QINGSHUI_CLOSED.id);
    await expect(venue.closureBanner('已歇業')).toBeVisible();
    expect(await venue.barButtonNames()).toEqual(['加入收藏']);
  });

  test('收藏只在行動列：按了變「已收藏」，重新整理後還在', async ({ page, venue }) => {
    await venue.goto(EAST_MARKET.id);
    await expect(venue.actionBar).toBeVisible();
    await expect(venue.addFavorite).toHaveCount(1);
    await venue.barButton('加入收藏').tap();
    await expect(venue.barButton('取消收藏')).toHaveText('已收藏');
    await page.reload();
    await expect(venue.barButton('取消收藏')).toBeVisible();
  });

  test('「回報錯誤」在頁面最下面，按了在按鈕下面說明什麼時候能回報（網頁版以前按了沒反應）', async ({ page, venue }) => {
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await venue.reportButton.tap();
    await expect(page.getByRole('alert').filter({ hasText: '回報功能將在下一版開放' })).toBeVisible();
  });
});
