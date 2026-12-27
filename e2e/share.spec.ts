/**
 * 分享到 LINE：場地頁右上角「分享」、找攤位打開「只看招商中」後的「分享招商清單」（APP_SPEC §4.4、§4.5）。
 * 文字怎麼寫的規則在 src/lib/shareText.ts（jest 測邊界）；這裡在真的瀏覽器、兩種手機寬度（390、320）確認：
 * 按鈕按得到、交給系統分享表單的就是那段字、寫的是按下去那一刻的招商狀態；沒有分享功能、讀不到公告時畫面會說。
 *
 * 無頭 Chromium 的分享功能每個平臺不一樣（Linux 沒有）：一律換成假的，記下 App 交給它的文字。
 * 示意招商有截止日（西屯 12/10 17:00、東區 12/31 12:00）：固定瀏覽器的「現在」，過了那天測試結果才不會變。
 */
import type { BrowserContext, Page } from '@playwright/test';

import { DEMO_SHARE_NOTICE } from '../src/constants/attribution';
import { expect, test } from './fixtures';
import { FEE_RECRUITMENT_DISCLAIMER, TENDER_NOTE } from './pages/VenuePage';
import { EAST_MARKET, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow } from './support/layout';
import { installRequestLog, loggedCalls } from './support/requestLog';

/**
 * 系統的分享表單：ok＝選了 LINE；closed＝沒選就關掉；blocked＝瀏覽器不給開（讀完資料才開，不算使用者按的）；
 * none＝這個瀏覽器沒有分享功能。
 */
type ShareSheet = 'ok' | 'closed' | 'blocked' | 'none';

async function installShareSheet(page: Page, sheet: ShareSheet) {
  await page.addInitScript((sheet) => {
    const shared: string[] = [];
    Object.assign(window, { __shared: shared });
    const share = async (data: ShareData) => {
      if (sheet === 'blocked') throw new DOMException('Must be handling a user gesture', 'NotAllowedError');
      shared.push(data.text ?? '');
      if (sheet === 'closed') throw new DOMException('Share canceled', 'AbortError');
    };
    Object.defineProperty(navigator, 'share', { configurable: true, value: sheet === 'none' ? undefined : share });
  }, sheet);
}

/** 等 App 把文字交給分享表單，回傳第 n 次的那一段 */
async function sharedText(page: Page, n = 1): Promise<string> {
  const read = () => page.evaluate(() => (window as unknown as { __shared: string[] }).__shared);
  await expect.poll(async () => (await read()).length, { message: '交給分享表單的次數' }).toBe(n);
  return (await read())[n - 1];
}

const allowClipboard = (context: BrowserContext) => context.grantPermissions(['clipboard-read', 'clipboard-write']);
const clipboardText = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

const shareButton = (page: Page) => page.getByRole('button', { name: '分享', exact: true });
const shareListButton = (page: Page) => page.getByRole('button', { name: '分享招商清單', exact: true });
const copiedNote = (page: Page) => page.getByRole('alert').filter({ hasText: '已拷貝，可以貼到 LINE 或其他地方。' });

async function expectNoOverflow(page: Page) {
  const { offenders, viewportWidth } = await findHorizontalOverflow(page);
  expect(offenders, `超出 ${viewportWidth}px 視窗的元素`).toEqual([]);
}

test.describe('場地頁的「分享」', () => {
  test('在右上角、夠大；交給分享表單的是這個場地的重點，和畫面上寫的一樣', async ({ page, venue }) => {
    await installShareSheet(page, 'ok');
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();

    const box = await shareButton(page).boundingBox();
    if (!box) throw new Error('「分享」沒有畫出來');
    const { width } = page.viewportSize()!;
    expect(box.width, '觸控目標寬度').toBeGreaterThanOrEqual(44);
    expect(box.height, '觸控目標高度').toBeGreaterThanOrEqual(44);
    expect(box.x, '在畫面右半邊').toBeGreaterThan(width / 2);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await expectNoOverflow(page);

    await shareButton(page).tap();
    const text = await sharedText(page);
    const lines = text.split('\n');
    expect(lines.slice(0, 3)).toEqual([
      DEMO_SHARE_NOTICE,
      `${XITUN_FAIR.name}（臺中市西屯區）`,
      `地址：${XITUN_FAIR.address}`,
    ]);
    expect(lines).toContain('招商中：12/10（四）17:00 截止');
    expect(lines).toContain(`詳情：${XITUN_FAIR.applyUrl}`);
    expect(lines).toContain(`管理或主辦單位：${XITUN_FAIR.managerOrg}（${XITUN_FAIR.phone.number} 轉 ${XITUN_FAIR.phone.ext}）`);
    expect(lines).toContain(`地圖：${XITUN_FAIR.googleMapsUrl}`);
    expect(lines.slice(-2)).toEqual([FEE_RECRUITMENT_DISCLAIMER, '（2026/12/04 從「攤販人生」App 分享）']);
    // 分享表單已經打開過了，畫面不用再說什麼
    await expect(copiedNote(page)).toHaveCount(0);
  });

  test('頁面開著的時候截止了：分享的是按下去那一刻，不寫「招商中」', async ({ page, venue }) => {
    await installShareSheet(page, 'ok');
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await venue.goto(XITUN_FAIR.id);
    await expect(shareButton(page)).toBeVisible();

    await page.clock.setFixedTime(XITUN_FAIR.afterDeadline);
    await shareButton(page).tap();
    const text = await sharedText(page);
    expect(text).not.toContain('招商中');
    expect(text).not.toContain(XITUN_FAIR.applyUrl);
    expect(text).toContain(`官方網站：${XITUN_FAIR.websiteUrl}`);
    expect(text).toContain('（2026/12/11 從「攤販人生」App 分享）');
  });

  test('瀏覽器沒有分享功能：改成拷貝，行動列上方說「已拷貝」（不然像是按了沒反應）', async ({ page, context, venue }) => {
    await allowClipboard(context);
    await installShareSheet(page, 'none');
    await venue.goto(EAST_MARKET.id);
    await shareButton(page).tap();
    await expect(copiedNote(page)).toBeVisible();
    expect(await clipboardText(page)).toContain(`${EAST_MARKET.name}（臺中市東區）`);

    const [note, bar] = await Promise.all([copiedNote(page).boundingBox(), venue.actionBar.boundingBox()]);
    if (!note || !bar) throw new Error('提示或行動列沒有畫出來');
    expect(note.y + note.height, '在按鈕列上方').toBeLessThanOrEqual(bar.y);
    await expectNoOverflow(page);
  });

  test('打開分享表單又關掉：不算錯，不說話，也不改成拷貝', async ({ page, context, venue }) => {
    await allowClipboard(context);
    await installShareSheet(page, 'closed');
    await venue.goto(EAST_MARKET.id);
    await page.evaluate(() => navigator.clipboard.writeText('原本拷貝的東西'));
    await shareButton(page).tap();
    await sharedText(page);
    // 再按一次還是打得開：上一次關掉沒有把按鈕弄壞
    await shareButton(page).tap();
    await sharedText(page, 2);
    await expect(copiedNote(page)).toHaveCount(0);
    expect(await clipboardText(page)).toBe('原本拷貝的東西');
  });
});

test.describe('找攤位的「分享招商清單」', () => {
  const recruitingOnly = (page: Page) => page.getByRole('button', { name: /^只看招商中，/ });

  test('打開「只看招商中」才有，地圖模式沒有；按下去重讀一次，整理成一則附截止日和公告網址的文字', async ({ page, find }) => {
    await installShareSheet(page, 'ok');
    await installRequestLog(page);
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await find.goto();
    await expect(shareListButton(page)).toHaveCount(0);

    await recruitingOnly(page).tap();
    await expect(shareListButton(page)).toBeVisible();
    await expectNoOverflow(page);
    await find.switchTo('map');
    await expect(shareListButton(page)).toHaveCount(0);
    await find.switchTo('list');
    const shown = await find.resultCount();
    const before = (await loggedCalls(page)).length;

    await shareListButton(page).tap();
    const text = await sharedText(page);
    const added = (await loggedCalls(page)).slice(before);
    expect(added.map((c) => c.method), '只多讀這兩次').toEqual(['findVenues', 'recruitmentNotices']);
    expect(added[0].args[1], '一次讀完，不是只有畫面上那一頁').toMatchObject({ limit: 50 });
    expect(added[1].args[0], '讀的是清單上的場地').toHaveLength(shown);

    const blocks = text.split('\n\n');
    expect(blocks.slice(0, 3)).toEqual([
      DEMO_SHARE_NOTICE,
      `正在招攤位的場地（2026/12/04 整理）\n※${TENDER_NOTE}`,
      `【招商中】\n・${XITUN_FAIR.name}（臺中市西屯區）\n12/10（四）17:00 截止\n${XITUN_FAIR.applyUrl}`,
    ]);
    expect(blocks[3], '東區的招商沒有附公告網址').toBe(`・${EAST_MARKET.name}（臺中市東區）\n12/31（四）12:00 截止`);
    expect(text.indexOf('【常態招商】')).toBeGreaterThan(text.indexOf(EAST_MARKET.name));
    expect(blocks.at(-1)).toBe(`${FEE_RECRUITMENT_DISCLAIMER}\n（「攤販人生」App 整理）`);
    await expect(find.status).toContainText(`已顯示 ${shown} 筆`);
  });

  test('公告還在讀的時候不能再按：連點兩下只打開一次分享表單', async ({ page, find }) => {
    await installShareSheet(page, 'ok');
    await installRequestLog(page, { delayMs: { recruitmentNotices: 800 } });
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await find.goto();
    await recruitingOnly(page).tap();
    await find.waitForSettled();

    await shareListButton(page).tap();
    await expect(shareListButton(page)).toBeDisabled();
    await shareListButton(page).tap({ force: true });
    await expect(shareListButton(page), '讀完、分享過就可以再按').toBeEnabled();
    await sharedText(page);
    expect(await loggedCalls(page, 'recruitmentNotices')).toHaveLength(1);
  });

  test('瀏覽器不給開分享表單（讀完資料才開）：改成拷貝並說出來；換了條件，那句話就收起來', async ({ page, context, find }) => {
    await allowClipboard(context);
    await installShareSheet(page, 'blocked');
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await find.goto();
    await recruitingOnly(page).tap();
    await shareListButton(page).tap();
    await expect(copiedNote(page)).toBeVisible();
    expect(await clipboardText(page)).toContain('【招商中】');

    // 新的清單還沒拷貝過，留著「已拷貝」會讓人以為剪貼簿裡是這一份
    await find.chooseOption('星期', '週六');
    await expect(shareListButton(page)).toBeVisible();
    await expect(copiedNote(page)).toHaveCount(0);
  });

  test('離線時按：說沒有讀到公告，不傳出手機裡的舊清單；連上網路再按就好了', async ({ page, context, find, network }) => {
    await installShareSheet(page, 'ok');
    await page.clock.setFixedTime(XITUN_FAIR.beforeDeadline);
    await find.goto();
    await recruitingOnly(page).tap();
    await expect(shareListButton(page)).toBeVisible();
    // 還在讀新條件的清單就斷網的話，整個清單（連同按鈕）會換成「目前離線」
    await find.waitForSettled();

    await context.setOffline(true);
    await expect(network.root).toBeVisible();
    await shareListButton(page).tap();
    const failed = page.getByRole('alert').filter({ hasText: '沒有讀到公告。請檢查網路連線後再試一次。' });
    await expect(failed).toBeVisible();
    await sharedText(page, 0);

    await context.setOffline(false);
    await expect(network.root).toHaveCount(0);
    await shareListButton(page).tap();
    expect(await sharedText(page)).toContain('【招商中】');
    await expect(failed).toHaveCount(0);
  });
});
