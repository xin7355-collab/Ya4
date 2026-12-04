/**
 * 畫面上的「現在」會自己更新（共用時鐘 src/lib/clock.ts、src/hooks/useClock.ts）。以前畫面裡的 new Date() 被
 * React Compiler 記成常數，畫面開著或從背景回來都停在打開的那一刻：
 * - 場地頁開著跨過招商截止：不用重新整理，行動列的「報名」換成「官網」，招商模組顯示「已截止」。
 * - App 在背景放到隔天、回到前景：找攤位的「今天（週X）」和查詢結果立刻換成新的一天。
 *   iOS 在背景會暫停計時器，不能等下一個整分鐘。網頁版的「回到前景」是分頁切回來（visibilitychange），
 *   react-native-web 的 AppState 用的就是它。
 * 時間由 Playwright 的假時鐘控制：先讓頁面照常載入，再暫停（pauseAt）。之後只有測試推進時間或切回前景，畫面才會更新。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { BEITUN_WEEKDAY_NIGHT, XITUN_FAIR } from './support/demo';
import { escapeRegExp } from './support/text';

/** 模擬切到背景／切回前景：改 document.visibilityState 並送出 visibilitychange（瀏覽器切分頁時就是這樣） */
async function setVisibility(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
    Object.defineProperty(document, 'hidden', { value: s === 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

test.describe('畫面上的時間會自己更新', () => {
  test('場地頁開著跨過招商截止（12/10 17:00）：不用重新整理，「報名」換成「官網」、招商顯示已截止', async ({
    page,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2026-12-10T16:58:00+08:00') });
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.actionBar).toBeVisible();
    await page.clock.pauseAt(new Date('2026-12-10T16:59:30+08:00'));

    await expect(venue.barButton('報名')).toBeVisible();
    await expect(page.getByText('已截止', { exact: true })).toHaveCount(0);

    // 再過一分鐘：17:00 整分鐘的通知觸發，畫面重畫
    await page.clock.runFor('01:00');
    await expect(venue.barButton('官網')).toBeVisible();
    await expect(venue.barButton('報名')).toHaveCount(0);
    await expect(page.getByText('已截止', { exact: true }).first()).toBeVisible();
  });

  test('找攤位選「今天」，App 在背景放到隔天早上：回到前景立刻換成新的一天（週四→週五），結果也跟著換', async ({
    page,
    find,
  }) => {
    // 2026-12-03 是週四；北屯週間夜市只在週一、四營業
    await page.clock.install({ time: new Date('2026-12-03T23:50:00+08:00') });
    await find.goto();
    await find.chooseOption('星期', '今天（週四）');
    await find.waitForSettled();
    await page.clock.pauseAt(new Date('2026-12-03T23:55:00+08:00'));
    const beitun = page.getByRole('button', { name: new RegExp(`^${escapeRegExp(BEITUN_WEEKDAY_NIGHT.name)}，`) });
    await expect(beitun).toBeVisible();

    await setVisibility(page, 'hidden');
    // 在背景過了一夜：系統時間往前跳，但計時器沒有跑（iOS 會暫停背景 App 的計時器）
    await page.clock.setSystemTime(new Date('2026-12-04T08:00:00+08:00'));
    // 還沒回到前景：畫面維持原樣（確認下面的更新是「回到前景」造成的，不是計時器）
    await expect(find.filterChip('星期')).toHaveAccessibleName('星期，今天（週四），已選取');

    await setVisibility(page, 'visible');
    await expect(find.filterChip('星期')).toHaveAccessibleName('星期，今天（週五），已選取');
    // 讓時間照常走，新的查詢（示意資料也模擬網路延遲）才跑得完
    await page.clock.resume();
    await find.waitForSettled();
    await expect(beitun).toHaveCount(0);
  });
});
