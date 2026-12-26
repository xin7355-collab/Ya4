/**
 * 場地頁「近期休市」與「今天休市」（venue_closures；APP_SPEC §4.4 營業時段模組「未來 60 天內的休市：1/25–2/2 春節休市」）。
 * 兩種寬度（iphone-13 390、iphone-se-320）都跑；哪幾筆要列、怎麼寫、VoiceOver 念什麼的規則在 jest `closures.test.ts`，
 * 營業中／今天休市的判斷（含跨午夜）在 jest `schedule.test.ts`。
 *
 * 示意資料：霧峰公有市場（每天、週一公休，06:00–13:00），休市五筆：
 * 2026 春節（已結束）、2027/01/20 清潔消毒（沒有記錄來源）、2027/02/05–02/09 春節（有來源）、
 * 2027/05/12 與 05/26 清潔日（同一份公告、說明一字不差）。
 *
 * - 2026/12/04：只列 60 天內的 1/20（不是今年，寫年份）；春節還太遠不列；沒有來源的休市不出現在資料來源區
 * - 2027/01/10：兩筆照日期排（今年，只寫月日）；春節公告列在資料來源區「用於：休市」
 * - 春節期間：標題列與時段列都標「今天休市」（琥珀色），不標「營業中」也不標「非營業時間」
 * - 停在頁面上跨過午夜進到休市第一天：徽章自己換成「今天休市」（共用時鐘每分鐘更新）
 * - 2027/02/10：休市都結束了，整塊不出現，回到「營業中」
 * - 2027/05/01：兩段的說明一樣，只在日期後面寫一次、VoiceOver 念每一段時不重複念；來源也只列一筆
 * - 舊版快取沒有休市欄位：頁面照常打開，不出現「近期休市」；不知道有沒有春節公告，過年期間標「春節請先確認」
 */
import type { Locator } from '@playwright/test';

import { expect, test } from './fixtures';
import { startAppOfflineOnNextLoad } from './support/appLifecycle';
import { DEMO_SOURCES, WUFENG_MARKET } from './support/demo';
import { findHorizontalOverflow, visualLineCount } from './support/layout';
import { readQueryCache, rewriteQueryCache } from './support/storage';

/** 今天休市與「暫停營業」同一個琥珀色 #B45309（src/constants/kinds.ts OPEN_STATUS.holiday） */
const HOLIDAY_AMBER = 'rgb(180, 83, 9)';

/** a 整個在 b 的上方 */
async function expectAbove(a: Locator, b: Locator) {
  const boxA = await a.boundingBox();
  const boxB = await b.boundingBox();
  expect(boxA, '上面那個沒有畫出來').not.toBeNull();
  expect(boxB, '下面那個沒有畫出來').not.toBeNull();
  expect(boxA!.y + boxA!.height).toBeLessThanOrEqual(boxB!.y + 1);
}

test.describe('場地頁近期休市（APP_SPEC §4.4）', () => {
  test('2026/12/04：只列 60 天內的 1/20（不是今年，寫年份）；春節還太遠不列；在營業時段卡片最下面', async ({
    page,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();

    const { cleaning, lunarNewYear } = WUFENG_MARKET;
    await expect(venue.closureHeading).toBeVisible();
    await expect(page.getByText(cleaning.textOtherYear, { exact: true })).toBeVisible();
    await expect(page.getByText(cleaning.note, { exact: true })).toBeVisible();
    // VoiceOver 一次念完（日期念成「2027 年 1 月 20 日」，不念「2027/01/20」）
    await expect(page.getByLabel(cleaning.spoken, { exact: true })).toBeVisible();
    // 春節（2/5 起）超過 60 天：還不列；去年春節已結束：不列
    await expect(page.getByText(/春節休市/)).toHaveCount(0);
    await expect(page.getByText(lunarNewYear.note, { exact: true })).toHaveCount(0);

    // 今天照常：營業中（標題列＋時段列）
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);

    // 位置：營業時段那一列下面、攤位費上面（營業時段卡片的最下面）
    const scheduleRow = page.getByText(WUFENG_MARKET.scheduleText, { exact: true });
    await expectAbove(scheduleRow, venue.closureHeading);
    await expectAbove(page.getByText(cleaning.note, { exact: true }), venue.sectionHeading('攤位費'));

    // 這筆休市沒有記錄來源：資料來源區不多一筆、不寫「用於：休市」
    await expect(venue.sourceItems()).toHaveCount(1);
    await expect(page.getByText(/用於：.*休市/)).toHaveCount(0);
  });

  test('2027/01/10：兩筆照日期排（今年，只寫月日）；春節公告列在資料來源區「用於：休市」', async ({
    page,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2027-01-10T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();

    const { cleaning, lunarNewYear } = WUFENG_MARKET;
    const first = page.getByText(cleaning.textSameYear, { exact: true });
    const second = page.getByText(lunarNewYear.text, { exact: true });
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    await expect(page.getByText(lunarNewYear.note, { exact: true })).toBeVisible();
    await expect(page.getByLabel(lunarNewYear.spoken, { exact: true })).toBeVisible();
    // 照日期排：1/20 在前、春節在後
    await expectAbove(first, second);
    // 今年的日期不寫年份
    await expect(page.getByText(cleaning.textOtherYear, { exact: true })).toHaveCount(0);

    // 資料來源：場地本身那一筆＋春節公告（用於：休市）；清潔消毒沒有來源，不多列
    const items = venue.sourceItems();
    await expect(items).toHaveCount(2);
    const { demo, wufengClosure } = DEMO_SOURCES;
    await expect(items.nth(0).getByText(demo.title, { exact: true })).toBeVisible();
    await expect(items.nth(0).getByText('用於：場地基本資料、營業時段、攤位費', { exact: true })).toBeVisible();
    for (const line of [wufengClosure.title, wufengClosure.kindLine, '用於：休市', wufengClosure.retrieved]) {
      await expect(items.nth(1).getByText(line, { exact: true })).toBeVisible();
    }
    await expect(venue.sourceLink(wufengClosure.title)).toBeVisible();
  });

  test('春節期間：標題列與時段列都標「今天休市」（琥珀色），不標「營業中」也不標「非營業時間」', async ({
    page,
    venue,
  }) => {
    // 2/6（六）早上 8 點：只看營業時間（每天 06:00–13:00）會被當成營業中
    await page.clock.install({ time: new Date('2027-02-06T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();

    await expect(venue.openStatusBadges).toHaveText(['今天休市', '今天休市']);
    const badges = page.getByLabel('今天休市', { exact: true });
    await expect(badges).toHaveCount(2);
    for (const badge of await badges.all()) {
      await expect(badge).toHaveCSS('background-color', HOLIDAY_AMBER);
    }
    // 正在休市的那一段照樣列（1/20 已經過了，不列）
    await expect(page.getByText(WUFENG_MARKET.lunarNewYear.text, { exact: true })).toBeVisible();
    await expect(page.getByText(WUFENG_MARKET.cleaning.textSameYear, { exact: true })).toHaveCount(0);
  });

  test('停在頁面上跨過午夜進到休市第一天：徽章自己換成「今天休市」', async ({ page, venue }) => {
    await page.clock.install({ time: new Date('2027-02-04T23:58:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();
    await page.clock.pauseAt(new Date('2027-02-04T23:59:30+08:00'));
    // 2/4（四）深夜：還沒休市，只是收攤了
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);

    await page.clock.runFor('01:00'); // 2/5（五）00:00:30
    await expect(venue.openStatusBadges).toHaveText(['今天休市', '今天休市']);
  });

  test('2027/02/10：休市都結束了，整塊不出現，回到「營業中」', async ({ page, venue }) => {
    await page.clock.install({ time: new Date('2027-02-10T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();
    await expect(page.getByText(WUFENG_MARKET.scheduleText, { exact: true })).toBeVisible();

    await expect(venue.closureHeading).toHaveCount(0);
    // 登錄了這次的春節休市：照公告走，初五（2/10）也不另外提醒
    await expect(venue.newYearHeading).toHaveCount(0);
    await expect(page.getByText(/休市/)).toHaveCount(0);
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);
  });

  test('2027/05/01：兩段的說明一字不差，只在日期後面寫一次；每一段只念日期；同一份公告的來源只列一筆', async ({
    page,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2027-05-01T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();

    const { note, texts, spoken } = WUFENG_MARKET.cleaningDays;
    const [first, second] = texts.map((t) => page.getByText(t, { exact: true }));
    await expect(first!).toBeVisible();
    await expect(second!).toBeVisible();
    // 說明整頁只有一次，寫明是每一段都適用
    const shared = page.getByText(`說明（以上 2 段都適用）：${note}`, { exact: true });
    await expect(shared).toBeVisible();
    await expect(page.getByText(note)).toHaveCount(1);
    await expectAbove(first!, second!);
    await expectAbove(second!, shared);
    // VoiceOver：每一段只念日期與原因，不把同一句說明各念一遍
    for (const s of spoken) await expect(page.getByLabel(s, { exact: true })).toBeVisible();

    const { wufengCleaningDays } = DEMO_SOURCES;
    const items = venue.sourceItems();
    await expect(items).toHaveCount(2);
    for (const line of [wufengCleaningDays.title, wufengCleaningDays.kindLine, '用於：休市', wufengCleaningDays.retrieved]) {
      await expect(items.nth(1).getByText(line, { exact: true })).toBeVisible();
    }

    const report = await findHorizontalOverflow(page);
    expect(report.documentScrollWidth, '整頁可以左右捲動').toBeLessThanOrEqual(report.viewportWidth);
    expect(report.offenders, `超出畫面的元素（視窗 ${report.viewportWidth}px）`).toEqual([]);
  });

  test('一行放不下時在日期或原因前面換行：「春節休市」和每個日期都不會被拆成兩行', async ({ page, venue }) => {
    // 去年看今年的春節：日期前面有年份，是最長的寫法
    await page.clock.install({ time: new Date('2026-12-26T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();
    const { textOtherYear, unbroken } = WUFENG_MARKET.lunarNewYear;
    const line = page.getByText(textOtherYear, { exact: true });
    await expect(line).toBeVisible();
    for (const part of unbroken) expect(await visualLineCount(line, part), `「${part}」被拆開了`).toBe(1);
  });

  test('休市那幾行在窄螢幕不左右溢出', async ({ page, venue }) => {
    await page.clock.install({ time: new Date('2027-01-10T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();
    const longest = page.getByText(WUFENG_MARKET.lunarNewYear.note, { exact: true });
    await longest.scrollIntoViewIfNeeded();
    await expect(longest).toBeVisible();

    const report = await findHorizontalOverflow(page);
    expect(report.documentScrollWidth, '整頁可以左右捲動').toBeLessThanOrEqual(report.viewportWidth);
    expect(report.offenders, `超出畫面的元素（視窗 ${report.viewportWidth}px）`).toEqual([]);
  });

  test('舊版快取沒有休市欄位：頁面照常打開，不出現「近期休市」；過年期間不說「營業中」，標「春節請先確認」', async ({ page, venue }) => {
    await page.clock.install({ time: new Date('2027-02-06T08:00:00+08:00') });
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();
    await expect(venue.closureHeading).toBeVisible();
    await expect.poll(() => readQueryCache(page)).toContain(WUFENG_MARKET.lunarNewYear.note);

    // 把手機裡那份快取改成「這一版以前」的樣子：場地資料沒有 closures 欄位
    const counts = await rewriteQueryCache(page, [['"closures":', '"closuresFromTheFuture":']]);
    expect(counts[0], '快取裡找不到休市欄位').toBeGreaterThan(0);

    // 離線重新開 App：只能用手機裡那份
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();
    await expect(page.getByText(WUFENG_MARKET.scheduleText, { exact: true })).toBeVisible();
    await expect(venue.closureHeading).toHaveCount(0);
    await expect(page.getByText('資料載入失敗', { exact: true })).toHaveCount(0);
    // 不知道有沒有春節休市：2/6 是初一，照時段算出來的「營業中」不準（new-year.spec.ts）
    await expect(venue.openStatusBadges).toHaveText(['春節請先確認', '春節請先確認']);
  });
});
