/**
 * 「我的」與「關於」（APP_SPEC §4.9）：
 * - 圖資出處與 src/constants/attribution.ts **完全一致**：直接匯入常數比對畫面上的字（地圖下方的出處見 home-map.spec.ts）；
 *   常數本身是不是法定的寫法，由 jest `src/constants/__tests__/attribution.test.ts` 釘住。
 * - 授權條款按鈕開的是 attribution.ts 的網址（網頁版 Linking.openURL＝window.open，換成記錄器，不真的開新分頁）。
 * - 排序與贊助政策（§6.7）、免責全文、版本號都在「關於」頁。
 * - 「我的」的「隱私權政策」「內容政策」開的是 policies.ts 的 PRIVACY_POLICY_URL、CONTENT_POLICY_URL
 *   （政策頁本身見 privacy-policy.spec.ts、content-policy.spec.ts）。
 * - 資料模式的「最後成功更新」：沒讀過說「還沒有讀過場地資料」；讀到後是讀到的時間（取最新一份）；
 *   重開 App 仍是當初的時間（不是重開的時間）；清除快取後回到「還沒有」，再讀到資料又更新。
 * 「管理員登入」只在 iOS／Android 的最底部：網頁版沒有入口（admin-web.spec.ts），位置由 jest staffAccess.test.ts 檢查。
 */
import type { Page } from '@playwright/test';

import {
  CONTACT_SOURCE_LINES,
  CONTACT_SOURCES_ATTRIBUTION,
  COORDINATE_SOURCE_LINES,
  COORDINATE_SOURCES_ATTRIBUTION,
  DISCLAIMER_FULL,
  LUNAR_CALENDAR_ATTRIBUTION,
  MAP_ATTRIBUTION_FULL,
  MAP_ATTRIBUTION_SHORT,
  MAP_SOURCE_PACKAGE,
  OGDL_LICENSE_NAME,
  OGDL_LICENSE_URL,
} from '../src/constants/attribution';
import { CONTENT_POLICY_URL, PRIVACY_POLICY_URL, SORTING_POLICY } from '../src/constants/policies';
import { expect, test } from './fixtures';
import { cachedDataUpdatedAt, readQueryCache } from './support/storage';

const OPENED = '__VENDORLIFE_OPENED_E2E__';

/** window.open 換成記錄器：記下網址，不真的開新分頁 */
async function recordWindowOpen(page: Page) {
  await page.addInitScript((key) => {
    const w = window as unknown as Record<string, unknown>;
    const opened: string[] = [];
    w[key] = opened;
    window.open = ((url?: string | URL) => {
      opened.push(String(url ?? ''));
      return null;
    }) as typeof window.open;
  }, OPENED);
}
const openedUrls = (page: Page) => page.evaluate((key) => (window as unknown as Record<string, string[]>)[key], OPENED);

const TAB_PATHS = { 地圖: /\/$/, 找攤位: /\/explore$/, 我的: /\/profile$/ } as const;

/** 點分頁並等到真的換過去（網址變了）：分頁切走後內容還掛在背景，只看畫面上的字會在還沒換過去時就過關 */
async function openTab(page: Page, name: keyof typeof TAB_PATHS) {
  await page.getByRole('tab', { name }).tap();
  await expect(page).toHaveURL(TAB_PATHS[name]);
}

test.describe('關於（APP_SPEC §4.9）', () => {
  test('圖資出處與 attribution.ts 一字不差、授權條款開對網址；排序與贊助、免責全文、版本都在', async ({ page, profile }) => {
    await recordWindowOpen(page);
    await profile.goto();
    await profile.aboutRow.tap();
    await expect(page).toHaveURL(/\/about$/);
    // 「我的」頁也有免責全文：「關於」疊在上面時只算看得到的那一份
    const shown = (text: string) => page.getByText(text, { exact: true }).filter({ visible: true });

    await expect(page.getByRole('heading', { name: '行政區界圖資', exact: true })).toBeVisible();
    await expect(shown(MAP_ATTRIBUTION_SHORT)).toBeVisible();
    await expect(
      shown(`${MAP_ATTRIBUTION_FULL}（${MAP_SOURCE_PACKAGE}）。地圖為簡化後的示意圖，邊界不代表精確測量結果。`),
    ).toBeVisible();

    await page.getByRole('button', { name: OGDL_LICENSE_NAME, exact: true }).tap();
    await expect.poll(() => openedUrls(page)).toEqual([OGDL_LICENSE_URL]);

    // 場地座標換算用的資料（換出來的座標公開在地圖與場地頁，出處標在這裡）：開頭一句＋一行一份
    await expect(page.getByRole('heading', { name: '場地資料來源', exact: true })).toBeVisible();
    await expect(shown(COORDINATE_SOURCES_ATTRIBUTION)).toBeVisible();
    for (const line of COORDINATE_SOURCE_LINES) await expect(shown(line)).toBeVisible();
    // 管理單位、電話用的資料（場地頁的「資料來源」不列，只有這裡寫）
    await expect(shown(CONTACT_SOURCES_ATTRIBUTION)).toBeVisible();
    await expect(shown(LUNAR_CALENDAR_ATTRIBUTION)).toBeVisible();
    for (const line of CONTACT_SOURCE_LINES) await expect(shown(line)).toBeVisible();

    await expect(page.getByRole('heading', { name: '排序與贊助', exact: true })).toBeVisible();
    for (const paragraph of SORTING_POLICY) await expect(shown(paragraph)).toBeVisible();
    await expect(page.getByRole('heading', { name: '免責聲明', exact: true }).filter({ visible: true })).toBeVisible();
    for (const paragraph of DISCLAIMER_FULL) await expect(shown(paragraph)).toBeVisible();
    await expect(page.getByText(/^攤販人生 \d+\.\d+\.\d+（P1）$/).filter({ visible: true })).toBeVisible();
  });

  test('「我的」的「隱私權政策」開的是政策頁的網址，不換頁（App Store 要求 App 內找得到）', async ({ page, profile }) => {
    await recordWindowOpen(page);
    await profile.goto();
    await expect(profile.privacyRow).toBeVisible();
    await profile.privacyRow.tap();
    await expect.poll(() => openedUrls(page)).toEqual([PRIVACY_POLICY_URL]);
    // 外部網頁在新分頁開：App 本身還停在「我的」
    await expect(page).toHaveURL(/\/profile$/);
  });

  test('「我的」的「內容政策」開的是內容政策頁的網址，不換頁；排在隱私權政策下面', async ({ page, profile }) => {
    await recordWindowOpen(page);
    await profile.goto();
    await expect(profile.contentPolicyRow).toBeVisible();
    // 兩個政策列相鄰、隱私權政策在上（同一張「關於」卡片裡）
    const privacyBox = await profile.privacyRow.boundingBox();
    const contentBox = await profile.contentPolicyRow.boundingBox();
    expect(privacyBox && contentBox && contentBox.y > privacyBox.y).toBe(true);
    await profile.contentPolicyRow.tap();
    await expect.poll(() => openedUrls(page)).toEqual([CONTENT_POLICY_URL]);
    await expect(page).toHaveURL(/\/profile$/);
  });
});

test.describe('我的 → 資料模式的「最後成功更新」（APP_SPEC §4.9）', () => {
  test('沒讀過照實說；讀到後是讀到的時間（取最新一份）；重開 App 仍是當初的時間；清除快取後重新計算', async ({
    page,
    home,
    find,
    profile,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T09:00:00+08:00') });

    await test.step('一打開就先到「我的」：還沒有讀過任何場地資料', async () => {
      await profile.goto();
      await expect(profile.lastUpdate).toHaveText('最後成功更新：還沒有讀過場地資料');
    });

    await test.step('九點看地圖（讀到各縣市件數）→ 九點', async () => {
      await openTab(page, '地圖');
      await expect(home.title).toBeVisible();
      await expect.poll(() => readQueryCache(page)).toContain('county-counts');
      await openTab(page, '我的');
      await expect(profile.lastUpdate).toHaveText('最後成功更新：今天 09:00');
    });

    await test.step('九點半打開找攤位（讀到清單）→ 取最新的九點半，不是最舊的九點', async () => {
      await page.clock.setSystemTime(new Date('2026-12-04T09:30:00+08:00'));
      await openTab(page, '找攤位');
      await find.waitForSettled();
      // 首頁「招商中 N 處」九點就存了一份找攤位的清單：要等九點半讀到的這一份存好，下一步才重開 App
      await expect.poll(() => cachedDataUpdatedAt(page, 'find-venues')).toBeGreaterThanOrEqual(Date.parse('2026-12-04T09:30:00+08:00'));
      await openTab(page, '我的');
      await expect(profile.lastUpdate).toHaveText('最後成功更新：今天 09:30');
    });

    await test.step('十點十五分重開 App：從手機讀回的資料仍是九點半讀到的，不會變成「剛剛」', async () => {
      await page.clock.setSystemTime(new Date('2026-12-04T10:15:00+08:00'));
      await page.reload();
      await expect(profile.title).toBeVisible();
      await expect(profile.lastUpdate).toHaveText('最後成功更新：今天 09:30');
    });

    await test.step('清除快取：回到「還沒有讀過」；再看一次地圖 → 十點十五分', async () => {
      await profile.clearCacheRow.tap();
      await profile.confirmButton('清除快取').tap();
      await expect(page.getByText('已清除快取，正在重新讀取最新資料。', { exact: true })).toBeVisible();
      await expect(profile.lastUpdate).toHaveText('最後成功更新：還沒有讀過場地資料');
      await openTab(page, '地圖');
      await expect(home.title).toBeVisible();
      await expect.poll(() => readQueryCache(page)).toContain('county-counts');
      await openTab(page, '我的');
      await expect(profile.lastUpdate).toHaveText('最後成功更新：今天 10:15');
    });
  });
});
