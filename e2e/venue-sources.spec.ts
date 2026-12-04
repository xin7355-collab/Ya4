/**
 * 場地頁「資料來源」區（APP_SPEC §4.4「列出每筆來源：類型、發布單位、標題、擷取日期、連結、授權標示」）。
 * 兩種寬度（iphone-13 390、iphone-se-320）都跑；列哪些來源、順序、每行寫什麼的規則在 jest `venueSources.test.ts`。
 *
 * - 大里夜市：場地本身、營業時段（電話確認）、攤位費＋招商（同一份公告，只列一次）三筆，照頁面順序
 * - 只有 https:// 的來源有「開啟來源網頁」，按了開那個網址，而且不記 outbound_click（統計只算去擺攤的動作）
 * - 東區市場：攤位費的來源網址是 http://：照樣列出標題、發布單位與授權標示，但沒有按鈕、也不顯示網址
 * - 每段都用同一個來源的場地：只列一筆，四段都寫出來
 * - 320 寬：來源標題很長也不左右溢出，按鈕在畫面內、≥ 44pt
 * - 卡片底下的「場地基本資料確認日期」與擷取日期同一種日期寫法（2026/11/18，DESIGN.md）
 *
 * 示意來源的文字逐字寫在 e2e/support/demo.ts（src/data/demo/venues.ts 改了，這裡會失敗，提醒確認）。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { DALI_NIGHT, DEMO_SOURCES, EAST_MARKET, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow } from './support/layout';

/** 統計的 e2e 掛勾（src/services/analytics/transport.ts）：放了它，App 會把事件記在記憶體，測試數得到 */
const HOOK = '__VENDORLIFE_ANALYTICS_E2E__';

interface Hook {
  sent: unknown[];
  state?: () => { queued: number; sent: number };
  /** 測試自己加的：window.open 收到的網址 */
  opened: string[];
}

/** window.open 換成記錄器（不真的開新分頁；網頁版 Linking.openURL＝window.open），並打開統計的記憶體送出方式 */
async function installRecorders(page: Page) {
  await page.addInitScript((key) => {
    const hook = { sent: [], opened: [] as string[] };
    (window as unknown as Record<string, unknown>)[key] = hook;
    window.open = ((url?: string | URL) => {
      hook.opened.push(String(url ?? ''));
      return null;
    }) as typeof window.open;
  }, HOOK);
}

const openedLinks = (page: Page) =>
  page.evaluate((key) => (window as unknown as Record<string, Hook>)[key].opened, HOOK);

/** 追蹤器已接收的事件數（佇列＋已送出）；追蹤器還沒啟動是 -1 */
const acceptedEvents = (page: Page) =>
  page.evaluate((key) => {
    const s = (window as unknown as Record<string, Hook>)[key].state?.();
    return s ? s.queued + s.sent : -1;
  }, HOOK);

test.describe('場地頁資料來源區（APP_SPEC §4.4）', () => {
  test('大里夜市：三筆來源照頁面順序（場地 → 營業時段 → 攤位費＋招商）；同一份公告只列一次', async ({
    page,
    venue,
  }) => {
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    const items = venue.sourceItems();
    await expect(items).toHaveCount(3);

    const { demo, daliPhone, daliNotice } = DEMO_SOURCES;
    const expected: string[][] = [
      [demo.title, demo.kindLine, '用於：場地基本資料', demo.retrieved, demo.attribution],
      [daliPhone.title, daliPhone.kindLine, '用於：營業時段', daliPhone.retrieved],
      [daliNotice.title, daliNotice.kindLine, '用於：攤位費、招商', daliNotice.retrieved],
    ];
    for (const [i, lines] of expected.entries()) {
      for (const line of lines) await expect(items.nth(i).getByText(line, { exact: true })).toBeVisible();
    }
    // 沒有網址的兩筆沒有按鈕；公告那一筆（https://）有一顆
    await expect(items.nth(0).getByRole('button')).toHaveCount(0);
    await expect(items.nth(1).getByRole('button')).toHaveCount(0);
    await expect(items.nth(2).getByRole('button')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^開啟來源網頁/ })).toHaveCount(1);
    await expect(venue.sourceLink(daliNotice.title)).toBeVisible();
    // 好幾筆來源時，確認日期寫清楚是哪一段的；日期與上面的擷取日期同一種寫法（DESIGN.md「2026/11/02」）
    await expect(page.getByText('場地基本資料確認日期：2026/11/18', { exact: true })).toBeVisible();
  });

  test('「開啟來源網頁」開的是那筆來源的網址；不記 outbound_click（統計只算去擺攤的動作）', async ({
    page,
    venue,
  }) => {
    await installRecorders(page);
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    // 開 App（app_open）與看場地（venue_viewed）都記下了才開始數，免得把它們算成按鈕記的
    await expect.poll(() => acceptedEvents(page)).toBeGreaterThanOrEqual(2);
    const before = await acceptedEvents(page);

    const link = venue.sourceLink(DEMO_SOURCES.daliNotice.title);
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await expect.poll(() => openedLinks(page)).toEqual([DEMO_SOURCES.daliNotice.url]);
    expect(await acceptedEvents(page)).toBe(before);
  });

  test('東區市場：攤位費來源的網址是 http://，照樣列出標題、發布單位與授權標示，但沒有按鈕、不顯示網址', async ({
    page,
    venue,
  }) => {
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    const items = venue.sourceItems();
    await expect(items).toHaveCount(2);

    const { demo, eastFeeTable } = DEMO_SOURCES;
    await expect(items.nth(0).getByText(demo.title, { exact: true })).toBeVisible();
    await expect(items.nth(0).getByText('用於：場地基本資料、營業時段、招商', { exact: true })).toBeVisible();
    for (const line of [
      eastFeeTable.title,
      eastFeeTable.kindLine,
      '用於：攤位費',
      eastFeeTable.retrieved,
      eastFeeTable.attribution,
    ]) {
      await expect(items.nth(1).getByText(line, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: /^開啟來源網頁/ })).toHaveCount(0);
    await expect(page.getByText(/example\.com\/demo-fee-table/)).toHaveCount(0);
  });

  test('每段資料都用同一個來源：只列一筆，四段都寫出來', async ({ venue }) => {
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
    const items = venue.sourceItems();
    await expect(items).toHaveCount(1);
    await expect(items.first().getByText(DEMO_SOURCES.demo.title, { exact: true })).toBeVisible();
    await expect(
      items.first().getByText('用於：場地基本資料、營業時段、攤位費、招商', { exact: true }),
    ).toBeVisible();
  });

  test('來源標題很長也不左右溢出；「開啟來源網頁」在畫面內、≥ 44pt', async ({ page, venue }) => {
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    const link = venue.sourceLink(DEMO_SOURCES.daliNotice.title);
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeVisible();

    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders).toEqual([]);
    expect(overflow.documentScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);
    const viewport = page.viewportSize()!;
    const box = await link.boundingBox();
    expect(box, '「開啟來源網頁」沒有畫出來').not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  });
});
