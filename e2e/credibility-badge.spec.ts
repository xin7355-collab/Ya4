/**
 * 可信度徽章（APP_SPEC §5.4、DESIGN.md §5.6）：徽章旁寫確認日期（「11/25 確認」），VoiceOver 念完整日期
 * （「可信度：官方確認，2026 年 11 月 25 日確認」）；場地頁的徽章點得開說明（等級意義、誰確認的、確認日期、
 * 這段資料的來源、多久算過時）。兩種寬度（iphone-13 390、iphone-se-320）都跑；文字規則的單元測試在
 * src/lib/__tests__/credibilityInfo.test.ts。
 *
 * 時間固定在 2026-12-04 12:00（台灣）：日期與時效（有一段時間未確認、資料可能過時）才不會隨跑測試的日子變。
 * - 西屯市集（官方確認、11/25）：標頭按鈕的名稱與字；點開說明的每一行；「知道了」、Esc 關閉後焦點回到按鈕
 * - 南屯黃昏市場（使用者回報、2025/12/01）：不是今年的日期寫出年份；滿 1 年加「有一段時間未確認」；攤位費已過時
 * - 大里夜市：營業時段、攤位費、招商的徽章各自點得開，來源是那一段自己的（電話確認、招商公告）
 * - 清單卡片上的可信度不是按鈕，但卡片念的名稱有完整日期
 * - 320 寬：說明整個在畫面裡、不左右溢出，「知道了」不被切到；按鈕 ≥ 44pt
 *
 * 說明文字在這裡逐字寫一份（src/constants/kinds.ts 會載入 React Native 的圖示，Playwright 的 Node 環境載不了）：
 * 改了說明文字，這裡會失敗，提醒確認文字是不是真的要改。
 */
import type { Page } from '@playwright/test';

import { DISCLAIMER_SHORT } from '../src/constants/attribution';
import { expect, test } from './fixtures';
import { DALI_NIGHT, DEMO_SOURCES, NANTUN_EVENING, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow, stillBox } from './support/layout';

const NOW = new Date('2026-12-04T12:00:00+08:00');

/** 「多久算過時」那一行（與 DB freshness_policies 同一組門檻） */
const RULE = {
  venue_core: '場地基本資料確認後滿 1 年，會加上「有一段時間未確認」；滿 2 年改成「資料可能過時」。',
  venue_session: '營業時段確認後滿 90 天，會加上「有一段時間未確認」；滿 180 天改成「資料可能過時」。',
  stall_fee: '攤位費確認後滿 30 天，會加上「有一段時間未確認」；滿 90 天改成「資料可能過時」。',
  recruitment: '招商確認後滿 14 天，會加上「有一段時間未確認」；滿 30 天改成「資料可能過時」。',
} as const;

/** 說明裡的一行（「誰確認的」＋內容，VoiceOver 一次念完） */
function sheetRow(page: Page, label: string, value: string) {
  return page.getByRole('dialog').getByLabel(`${label}：${value}`, { exact: true });
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: NOW });
});

test.describe('可信度徽章（APP_SPEC §5.4、DESIGN §5.6）', () => {
  test('標頭：「可信度 [官方確認] 11/25 確認」，名稱念完整日期；點開說明逐行都對，「知道了」關閉後焦點回到按鈕', async ({
    page,
    venue,
  }) => {
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
    const button = venue.credibilityButton;
    await expect(button).toHaveAccessibleName('可信度：官方確認，2026 年 11 月 25 日確認');
    await expect(button).toContainText('可信度');
    await expect(button.getByText('11/25 確認', { exact: true })).toBeVisible();
    await expect(venue.venueCredibility).toHaveText('官方確認');
    // 新鮮的資料沒有「有一段時間未確認」；以前標頭下方那句等級說明移到說明裡
    await expect(button.getByText('有一段時間未確認')).toHaveCount(0);
    await expect(page.getByText('主辦或管理單位已確認此資訊。')).toHaveCount(0);
    await expect(venue.credibilitySheet).toHaveCount(0);

    await button.click();
    const sheet = page.getByRole('dialog', { name: '可信度：官方確認', exact: true });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('heading', { name: '可信度：官方確認', exact: true })).toBeVisible();
    // 說明裡也有同一個徽章，讓人知道說的是哪一個
    await expect(sheet.getByLabel('可信度：官方確認，2026 年 11 月 25 日確認', { exact: true })).toHaveText('官方確認');
    await expect(sheet.getByText('主辦或管理單位已確認此資訊。', { exact: true })).toBeVisible();
    await expect(sheetRow(page, '誰確認的', '主辦或管理單位（公告、書面或官方窗口回覆）')).toBeVisible();
    await expect(sheetRow(page, '確認日期', '2026/11/25（9 天前）')).toBeVisible();
    await expect(sheetRow(page, '來源', DEMO_SOURCES.demo.title)).toBeVisible();
    await expect(sheetRow(page, '多久算過時', RULE.venue_core)).toBeVisible();
    await expect(sheet.getByText(DISCLAIMER_SHORT, { exact: true })).toBeVisible();

    await sheet.getByRole('button', { name: '知道了', exact: true }).click();
    await expect(venue.credibilitySheet).toHaveCount(0);
    await expect(button).toBeFocused();

    // Esc 也能關（網頁）；關了可以再打開
    await button.click();
    await expect(venue.credibilitySheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(venue.credibilitySheet).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test('不是今年的日期寫出年份；滿 1 年加「有一段時間未確認」（也念出來）；攤位費與營業時段已過時', async ({
    page,
    venue,
  }) => {
    await venue.goto(NANTUN_EVENING.id);
    await expect(venue.heading(NANTUN_EVENING.name)).toBeVisible();
    const button = venue.credibilityButton;
    await expect(button).toHaveAccessibleName('可信度：待驗證，2025 年 12 月 1 日確認，有一段時間未確認');
    await expect(button.getByText('2025/12/01 確認', { exact: true })).toBeVisible();
    await expect(button.getByText('有一段時間未確認', { exact: true })).toBeVisible();
    await expect(venue.venueCredibility).toHaveText('待驗證');

    // 攤位費 30 天、營業時段 90 天就開始老化：一年多沒確認，已經是「資料可能過時」（不再加小字）
    const fee = venue.sectionCredibilityButtons('攤位費');
    await expect(fee).toHaveCount(1);
    await expect(fee).toHaveAccessibleName('可信度：資料可能過時，2025 年 12 月 1 日確認');
    await expect(fee.getByText('有一段時間未確認')).toHaveCount(0);
    await expect(venue.sectionCredibilityButtons('營業時段')).toHaveAccessibleName(
      '可信度：資料可能過時，2025 年 12 月 1 日確認',
    );

    await fee.click();
    const sheet = page.getByRole('dialog', { name: '可信度：資料可能過時', exact: true });
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByText('距離上次確認已有一段時間，請以主辦／管理單位公告為準。', { exact: true }),
    ).toBeVisible();
    // 徽章只剩「資料可能過時」，說明裡看得出當初是誰確認的、多久以前
    await expect(sheetRow(page, '誰確認的', '使用者回報，經本站審核')).toBeVisible();
    await expect(sheetRow(page, '確認日期', '2025/12/01（約 1 年前）')).toBeVisible();
    await expect(sheetRow(page, '多久算過時', RULE.stall_fee)).toBeVisible();
  });

  test('營業時段、攤位費、招商的徽章各自點得開；來源是那一段自己的（電話確認、招商公告）', async ({ page, venue }) => {
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    // 標頭＋營業時段＋攤位費＋招商，各一個
    await expect(page.getByRole('button', { name: /^可信度：/ })).toHaveCount(4);

    const cases = [
      { section: '營業時段', source: DEMO_SOURCES.daliPhone.title, rule: RULE.venue_session },
      { section: '攤位費', source: DEMO_SOURCES.daliNotice.title, rule: RULE.stall_fee },
      { section: '招商', source: DEMO_SOURCES.daliNotice.title, rule: RULE.recruitment },
    ] as const;
    for (const c of cases) {
      const button = venue.sectionCredibilityButtons(c.section);
      await expect(button).toHaveCount(1);
      await button.scrollIntoViewIfNeeded();
      await button.click();
      await expect(venue.credibilitySheet).toBeVisible();
      await expect(sheetRow(page, '誰確認的', '本站人員（實地走訪或電話詢問）')).toBeVisible();
      await expect(sheetRow(page, '確認日期', '2026/11/18（16 天前）')).toBeVisible();
      await expect(sheetRow(page, '來源', c.source)).toBeVisible();
      await expect(sheetRow(page, '多久算過時', c.rule)).toBeVisible();
      await page.getByRole('dialog').getByRole('button', { name: '知道了', exact: true }).click();
      await expect(venue.credibilitySheet).toHaveCount(0);
      await expect(button).toBeFocused();
    }

    // 招商 14 天就開始老化：16 天前確認的招商加「有一段時間未確認」，營業時段與攤位費還不用
    await expect(venue.sectionCredibilityButtons('招商')).toHaveAccessibleName(
      '可信度：近期確認，2026 年 11 月 18 日確認，有一段時間未確認',
    );
    await expect(venue.sectionCredibilityButtons('攤位費')).toHaveAccessibleName('可信度：近期確認，2026 年 11 月 18 日確認');
  });

  test('清單卡片上的可信度不是按鈕；卡片念的名稱有完整日期（點卡片照樣進場地頁）', async ({ page, district }) => {
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toBeVisible();
    await expect(card.getByText('11/25 確認', { exact: true })).toBeVisible();
    await expect(card).toHaveAccessibleName(/，可信度：官方確認，2026 年 11 月 25 日確認$/);
    await expect(page.getByRole('button', { name: /^可信度：/ })).toHaveCount(0);
    await card.click();
    await expect(page.getByRole('heading', { name: XITUN_FAIR.name, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^可信度：/ }).first()).toBeVisible();
  });

  test('說明整個在畫面裡：不左右溢出，「知道了」在畫面內、≥ 44pt；按鈕本身也 ≥ 44pt', async ({ page, venue }) => {
    // 標頭有「有一段時間未確認」、說明的確認日期與來源比較長的場地
    await venue.goto(NANTUN_EVENING.id);
    await expect(venue.heading(NANTUN_EVENING.name)).toBeVisible();
    const buttonBox = await venue.credibilityButton.boundingBox();
    expect(buttonBox, '可信度按鈕沒有畫出來').not.toBeNull();
    expect(buttonBox!.height).toBeGreaterThanOrEqual(44);
    const pageOverflow = await findHorizontalOverflow(page);
    expect(pageOverflow.offenders).toEqual([]);

    await venue.credibilityButton.click();
    await expect(venue.credibilitySheet).toBeVisible();
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders).toEqual([]);
    expect(overflow.documentScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);
    const viewport = page.viewportSize()!;
    const done = venue.credibilitySheet.getByRole('button', { name: '知道了', exact: true });
    await stillBox(done, '說明一直在動，停不下來');
    const headingBox = await venue.credibilitySheet.getByRole('heading').boundingBox();
    const doneBox = await done.boundingBox();
    expect(headingBox, '說明的標題沒有畫出來').not.toBeNull();
    expect(doneBox, '「知道了」沒有畫出來').not.toBeNull();
    expect(headingBox!.y).toBeGreaterThanOrEqual(0);
    expect(doneBox!.y + doneBox!.height).toBeLessThanOrEqual(viewport.height);
    expect(doneBox!.x).toBeGreaterThanOrEqual(0);
    expect(doneBox!.x + doneBox!.width).toBeLessThanOrEqual(viewport.width);
    expect(doneBox!.height).toBeGreaterThanOrEqual(44);
  });
});
