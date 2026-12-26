/**
 * 春節（除夕到初五）：沒有登錄這次春節公告的場地不說「營業中」，改標「春節請先確認」，營業時段下面提醒去之前先問
 * （APP_SPEC §4.4、§4.5；2027 年除夕 2/5、初五 2/10）。兩種寬度都跑；日期怎麼算、哪幾種場地要提醒的規則在 jest
 * `newYear.test.ts`，徽章的判斷（含跨午夜）在 `schedule.test.ts`，有登錄春節休市的場地在 `venue-closures.spec.ts`。
 *
 * 示意資料：大里週三週六夜市（每週三、六 17:30–翌日00:30），沒有任何休市紀錄。
 */
import { expect, test } from './fixtures';
import { DALI_NIGHT, TAIPING_MORNING, WUFENG_MARKET, WURI_PAUSED } from './support/demo';
import { findHorizontalOverflow } from './support/layout';

/** 春節請先確認與「今天休市」同一個琥珀色 #B45309（src/constants/kinds.ts OPEN_STATUS） */
const AMBER = 'rgb(180, 83, 9)';
const BODY = '很多市場和夜市會休市或改時間，有的休到初六以後。這裡還沒有這個場地這次春節的公告，去之前先問管理單位。';
const FIND_NOTE = '2/5（五）–2/10（三）是春節，很多市場和夜市會休市或改時間，去之前先問管理單位。';

test.describe('春節請先確認（APP_SPEC §4.4）', () => {
  test('除夕前 31 天還不提醒；前 30 天起在營業時段下面提醒，徽章照平常', async ({ page, venue }) => {
    await page.clock.install({ time: new Date('2027-01-05T23:58:00+08:00') });
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    await expect(page.getByText(DALI_NIGHT.scheduleText, { exact: true })).toBeVisible();
    await expect(venue.newYearHeading).toHaveCount(0);

    // 畫面開著過了午夜（1/6）：提醒自己出現（共用時鐘每分鐘更新）
    await page.clock.pauseAt(new Date('2027-01-05T23:59:30+08:00'));
    await page.clock.runFor('01:00');
    await expect(venue.newYearHeading).toBeVisible();
    await expect(page.getByText('2/5（五）–', { exact: true })).toBeVisible();
    await expect(page.getByText('2/10（三）', { exact: true })).toBeVisible();
    await expect(page.getByText(BODY, { exact: true })).toBeVisible();
    // VoiceOver 一次念完，日期念成「2027 年 2 月 5 日」
    await expect(page.getByLabel(`2027 年 2 月 5 日到 2027 年 2 月 10 日，${BODY}`, { exact: true })).toBeVisible();
    // 還沒過年：徽章照平常（1/6 是週三，凌晨 0 點還沒開市）
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);

    // 位置：在營業時段卡片裡（時段下面、攤位費上面），不左右溢出
    const row = await page.getByText(DALI_NIGHT.scheduleText, { exact: true }).boundingBox();
    const notice = await venue.newYearHeading.boundingBox();
    const fee = await venue.sectionHeading('攤位費').boundingBox();
    expect(row!.y + row!.height).toBeLessThanOrEqual(notice!.y + 1);
    expect(notice!.y + notice!.height).toBeLessThanOrEqual(fee!.y + 1);
    const report = await findHorizontalOverflow(page);
    expect(report.documentScrollWidth, '整頁可以左右捲動').toBeLessThanOrEqual(report.viewportWidth);
    expect(report.offenders, `超出畫面的元素（視窗 ${report.viewportWidth}px）`).toEqual([]);
  });

  test('大年初一晚上（週六，平常有開）：標題列與時段列都標「春節請先確認」（琥珀色），不說「營業中」', async ({
    page,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2027-02-06T19:00:00+08:00') });
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    await expect(venue.openStatusBadges).toHaveText(['春節請先確認', '春節請先確認']);
    const badges = page.getByLabel('春節請先確認', { exact: true });
    await expect(badges).toHaveCount(2);
    for (const badge of await badges.all()) await expect(badge).toHaveCSS('background-color', AMBER);
    await expect(venue.newYearHeading).toBeVisible();
  });

  test('初五晚上開市的那一場，過了午夜還是「春節請先確認」；初六提醒不見，照平常標', async ({ page, venue }) => {
    // 2/10（三）是初五，平常週三 17:30 開到隔天 00:30
    await page.clock.install({ time: new Date('2027-02-10T23:58:00+08:00') });
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    await expect(venue.newYearHeading).toBeVisible();
    await page.clock.pauseAt(new Date('2027-02-10T23:59:30+08:00'));
    await page.clock.runFor('01:00'); // 2/11（四）初六 00:00:30
    await expect(venue.newYearHeading).toHaveCount(0);
    await expect(venue.openStatusBadges).toHaveText(['春節請先確認', '春節請先確認']);
    await page.clock.runFor('31:00'); // 00:31:30，那一場收了
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);
  });

  test('有春節公告、暫停營業、還不知道哪幾天營業的場地：不提醒', async ({ page, venue }) => {
    await page.clock.install({ time: new Date('2027-02-06T09:00:00+08:00') });
    // 登錄了春節休市：照公告標「今天休市」
    await venue.goto(WUFENG_MARKET.id);
    await expect(venue.heading(WUFENG_MARKET.name)).toBeVisible();
    await expect(venue.openStatusBadges).toHaveText(['今天休市', '今天休市']);
    await expect(venue.newYearHeading).toHaveCount(0);
    // 暫停營業：最上面的橫幅說過了，一個徽章都不標
    await venue.goto(WURI_PAUSED.id);
    await expect(venue.heading(WURI_PAUSED.name)).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);
    await expect(venue.newYearHeading).toHaveCount(0);
    // 只知道是早市：沒有時段可以提醒
    await venue.goto(TAIPING_MORNING.id);
    await expect(venue.heading(TAIPING_MORNING.name)).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);
    await expect(venue.newYearHeading).toHaveCount(0);
  });

  test('找攤位：除夕前 7 天到初五，清單上方提醒；清單和地圖模式都有', async ({ page, find }) => {
    const note = page.getByText(FIND_NOTE, { exact: true });
    await page.clock.install({ time: new Date('2027-01-28T10:00:00+08:00') });
    await find.goto();
    await expect(note).toHaveCount(0);

    await page.clock.setSystemTime(new Date('2027-01-29T10:00:00+08:00'));
    await find.goto();
    await expect(note).toBeVisible();
    await find.mapModeTab.tap();
    await expect(find.webMapNotice).toBeVisible();
    await expect(note).toBeVisible();

    await page.clock.setSystemTime(new Date('2027-02-11T10:00:00+08:00'));
    await find.goto();
    await expect(note).toHaveCount(0);
  });
});
