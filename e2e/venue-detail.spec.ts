/**
 * 場地詳情驗收（APP_SPEC §4.4「驗收」）。每一項在哪裡驗：
 * - 押金與抽成另列、不算進每營業日估算；估算一定附「怎麼算的」→ 本檔（jest：fee.test.ts、feeShared.test.ts）
 * - 跨午夜寫「翌日」、台灣時間 00:30 判斷營業中 → 本檔（手機設成別的時區也一樣）＋jest schedule.test.ts
 * - 農曆不判斷營業中 → 本檔；不定期 → jest schedule.test.ts（示意資料沒有不定期的場地）
 * - 招商截止後「已截止」＋說明、與清單卡片一致 → 本檔（含 App 放在背景跨過截止時刻）
 * - 攤位費與招商都有固定免責 → 本檔
 * - 合法性、可信度徽章是圖示＋文字＋顏色 → 本檔
 * - 非 https:// 的網址不當成連結 → 本檔（把手機裡的快取改成 http:// 等網址再打開）
 * - 「地點與聯絡」寫出管理或主辦單位（沒有電話也寫），標頭只寫縣市・區 → 本檔
 * - 飛航模式下打開看過的場地 → 本檔（重新開 App）；App 開著時斷網 → offline.spec.ts
 * - outbound_click → analytics.spec.ts；底部行動列 → venue-action-bar.spec.ts；租金無法換算 → fee.spec.ts；
 *   示意標籤 → demo-banner.spec.ts
 *
 * 時間用 Playwright 的假時鐘（台灣時間 UTC+8）：2026-12-02 週三、12-03 週四、12-04 週五、12-05 週六、12-06 週日。
 */
import type { Locator } from '@playwright/test';

import { expect, test } from './fixtures';
import { setVisibility, startAppOfflineOnNextLoad } from './support/appLifecycle';
import {
  DAJIA_TEMPLE,
  DALI_NIGHT,
  EAST_FARMERS,
  EAST_MARKET,
  FENGYUAN_DISTRICT,
  NANTUN_EVENING,
  TAIPING_MORNING,
  XITUN_FAIR,
} from './support/demo';
import { readQueryCache, rewriteQueryCache } from './support/storage';

/** 徽章長什麼樣：裡面有幾個圖示、文字、代表色（實心徽章看底色，外框徽章看框線顏色） */
async function badgeLook(badge: Locator) {
  await expect(badge).toBeVisible();
  return badge.evaluate((el) => {
    const style = getComputedStyle(el);
    const bg = style.backgroundColor;
    const transparent = bg === 'transparent' || /^rgba\(.*,\s*0\)$/.test(bg);
    return {
      icons: el.querySelectorAll('svg').length,
      text: (el.textContent ?? '').trim(),
      color: transparent ? style.borderTopColor : bg,
    };
  });
}

/** a 整個在 b 的上方 */
async function expectAbove(a: Locator, b: Locator) {
  const boxA = await a.boundingBox();
  const boxB = await b.boundingBox();
  expect(boxA, '上面那個沒有畫出來').not.toBeNull();
  expect(boxB, '下面那個沒有畫出來').not.toBeNull();
  expect(boxA!.y + boxA!.height).toBeLessThanOrEqual(boxB!.y + 1);
}

test.describe('攤位費', () => {
  test('押金自己一組、標「可退還」，不算進每營業日估算；估算下面一定有「怎麼算的」', async ({ venue }) => {
    await venue.goto(DALI_NIGHT.id);
    await venue.expectFeeModuleWithEstimate();

    const deposits = venue.feeGroup('押金／保證金（另列）');
    await expect(deposits.getByText('押金／保證金', { exact: true })).toBeVisible();
    await expect(deposits.getByText('可退還', { exact: true })).toBeVisible();
    await expect(deposits.getByText('NT$5,000（一次）', { exact: true })).toBeVisible();
    await expect(deposits.getByText('NT$700–900／日', { exact: true })).toHaveCount(0);
    await expect(venue.feeGroup('定期費用').getByText('NT$700–900／日', { exact: true })).toBeVisible();

    // 押金算進去會變成好幾千；估算只算日租
    await expect(venue.feeSection.getByText(DALI_NIGHT.estimate, { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText('估算含租金與管理、清潔等定期費用。', { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText('押金／保證金另列，未列入每日成本。', { exact: true })).toBeVisible();
  });

  test('抽成另列「營業額 5–8%」、報名費列在一次性費用，兩者都不算進估算', async ({ venue }) => {
    await venue.goto(XITUN_FAIR.id);
    await venue.expectFeeModuleWithEstimate();

    const commissions = venue.feeGroup('抽成（另列）');
    await expect(commissions.getByText('營業額抽成', { exact: true })).toBeVisible();
    await expect(commissions.getByText('營業額 5–8%', { exact: true })).toBeVisible();
    await expect(commissions.getByText('依當日營業額', { exact: true })).toBeVisible();
    await expect(venue.feeGroup('一次性費用').getByText('NT$200（一次）', { exact: true })).toBeVisible();
    await expect(venue.feeGroup('定期費用').getByText('NT$600／日', { exact: true })).toBeVisible();

    // 只有日租 600；報名費或抽成算進去就不會是 600
    await expect(venue.feeSection.getByText(XITUN_FAIR.estimate, { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText('營業額抽成依實際營收計算，未列入估算。', { exact: true })).toBeVisible();
    // 沒有押金就沒有押金那一組
    await expect(venue.feeSection.getByText('押金／保證金（另列）', { exact: true })).toHaveCount(0);
  });
});

test.describe('營業時段（手機設成美國時區也用台灣時間判斷）', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('跨午夜寫「翌日」：週四 00:20 還是週三那一場、00:30 收攤；週五凌晨不算（週四沒開）；週六 17:30 開市', async ({
    page,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2026-12-03T00:20:00+08:00') });
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    await page.clock.pauseAt(new Date('2026-12-03T00:29:30+08:00'));

    await expect(page.getByText(DALI_NIGHT.scheduleText, { exact: true })).toBeVisible();
    // 營業中時標題列與營業時段列各一個；不營業時標題列不放，只有時段列說「非營業時間」
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);

    await page.clock.runFor('01:00'); // 週四 00:30:30
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);

    await page.clock.pauseAt(new Date('2026-12-04T00:20:00+08:00')); // 週五凌晨：前一天週四沒開
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);

    await page.clock.pauseAt(new Date('2026-12-05T17:29:30+08:00')); // 週六開市前
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);
    await page.clock.runFor('01:00'); // 17:30:30
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);

    await page.clock.pauseAt(new Date('2026-12-06T00:29:00+08:00')); // 週日凌晨：週六那一場還沒收
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);
  });

  test('農曆的時段不判斷營業中（P1 沒有農曆對照表），改提醒以主辦單位公告為準', async ({ page, venue }) => {
    // 早上 10:00：只看時間（08:00–17:00）會被當成營業中
    await page.clock.install({ time: new Date('2026-12-04T10:00:00+08:00') });
    await venue.goto(DAJIA_TEMPLE.id);
    await expect(page.getByText(DAJIA_TEMPLE.scheduleText, { exact: true })).toBeVisible();
    await expect(page.getByText('農曆日期請以主辦單位公告為準。', { exact: true })).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);
  });
});

test.describe('招商截止：場地頁與清單卡片同一個狀態', () => {
  test('截止前：卡片與場地頁都是「招商中」，截止時間寫還剩幾天', async ({ page, district, venue }) => {
    await page.clock.install({ time: XITUN_FAIR.beforeDeadline });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，招商中，/);

    await card.tap();
    await expect(venue.recruitmentStatus('招商中')).toBeVisible();
    await expect(page.getByText(XITUN_FAIR.deadlineBefore, { exact: true })).toBeVisible();
    await expect(venue.recruitmentStatus('已截止')).toHaveCount(0);
    await expect(venue.autoClosedNote).toHaveCount(0);
  });

  test('截止後：卡片與場地頁都是「已截止」，場地頁加說明，不再出現「招商中」', async ({ page, district, venue }) => {
    await page.clock.install({ time: XITUN_FAIR.afterDeadline });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，已截止，/);
    await expect(card).not.toHaveAccessibleName(/招商中/);

    await card.tap();
    await expect(venue.recruitmentStatus('已截止')).toBeVisible();
    await expect(venue.autoClosedNote).toBeVisible();
    await expect(page.getByText(XITUN_FAIR.deadlineAfter, { exact: true })).toBeVisible();
    await expect(venue.recruitmentStatus('招商中')).toHaveCount(0);
  });

  test('清單開著、App 放到背景跨過截止時刻：回到前景後卡片也換成「已截止」，和場地頁一樣', async ({
    page,
    district,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2026-12-10T16:30:00+08:00') });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，招商中，/);
    await page.clock.pauseAt(new Date('2026-12-10T16:31:00+08:00'));

    await setVisibility(page, 'hidden');
    // 在背景放了一個半小時（iOS 會暫停背景 App 的計時器：系統時間往前跳，計時器沒有跑）
    await page.clock.setSystemTime(new Date('2026-12-10T18:00:00+08:00'));
    await setVisibility(page, 'visible');
    // 讓時間照常走，重新讀取（示意資料也模擬網路延遲）才跑得完
    await page.clock.resume();

    await expect(card).toHaveAccessibleName(/，已截止，/);
    await card.tap();
    await expect(venue.recruitmentStatus('已截止')).toBeVisible();
    await expect(venue.autoClosedNote).toBeVisible();
  });
});

test.describe('免責文字', () => {
  test('攤位費與招商兩個區塊都有整段免責（含「請勿先匯款」）；沒有招商資料時也有', async ({ venue }) => {
    for (const v of [XITUN_FAIR, TAIPING_MORNING]) {
      await venue.goto(v.id);
      await expect(venue.heading(v.name)).toBeVisible();
      await expect(venue.disclaimers).toHaveCount(2);
      // 一段在「攤位費」與「招商」之間，一段在「招商」與「常見攤販種類」之間
      await expectAbove(venue.sectionHeading('攤位費'), venue.disclaimers.nth(0));
      await expectAbove(venue.disclaimers.nth(0), venue.sectionHeading('招商'));
      await expectAbove(venue.sectionHeading('招商'), venue.disclaimers.nth(1));
      await expectAbove(venue.disclaimers.nth(1), venue.sectionHeading('常見攤販種類'));
    }
    await expect(venue.page.getByText('尚無招商資訊。', { exact: true })).toBeVisible();
  });
});

test.describe('徽章', () => {
  test('合法性、可信度徽章都有圖示＋文字＋顏色，不同類別顏色不同（顏色有意義，不只是裝飾）', async ({
    page,
    venue,
  }) => {
    // 豐原廟東商圈 2024-05-01 確認：到 2026-12-04 是 947 天（730–1094 天＝可能過時）
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });

    await venue.goto(XITUN_FAIR.id);
    const legalVerified = await badgeLook(venue.legalBadge);
    const official = await badgeLook(venue.venueCredibility);
    expect(legalVerified).toMatchObject({ icons: 1, text: '活動許可' });
    expect(official).toMatchObject({ icons: 1, text: '官方確認' });

    await venue.goto(FENGYUAN_DISTRICT.id);
    await expect(venue.heading(FENGYUAN_DISTRICT.name)).toBeVisible();
    const legalUnknown = await badgeLook(venue.legalBadge);
    const outdated = await badgeLook(venue.venueCredibility);
    expect(legalUnknown).toMatchObject({ icons: 1, text: '合法性未查證' });
    expect(outdated).toMatchObject({ icons: 1, text: '資料可能過時' });

    expect(legalUnknown.color).not.toBe(legalVerified.color);
    expect(outdated.color).not.toBe(official.color);
  });
});

test.describe('管理單位與聯絡', () => {
  test('「地點與聯絡」寫出管理或主辦單位、就在電話上面；沒有電話也寫；沒有資料就不寫；標頭只寫縣市・區', async ({
    page,
    venue,
  }) => {
    // 「地點與聯絡」的內容和地圖按鈕同一次畫出來：地圖按鈕出現了，該有的單位、電話就都在
    const mapButton = page.getByRole('button', { name: 'Apple 地圖', exact: true });

    await test.step('有單位也有電話', async () => {
      await venue.goto(XITUN_FAIR.id);
      await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
      await expect(venue.managerLine).toHaveText(`管理或主辦單位：${XITUN_FAIR.managerOrg}`);
      await expectAbove(venue.sectionHeading('地點與聯絡'), venue.managerLine);
      await expectAbove(venue.managerLine, venue.callButton);
      // 標頭以前把單位接在後面（「臺中市・西屯區・…」），沒有標示、看起來像地名
      await expect(page.getByText(`臺中市・${XITUN_FAIR.district.name}`, { exact: true })).toBeVisible();
      await expect(page.getByText(XITUN_FAIR.managerOrg)).toHaveCount(1);
    });

    await test.step('有單位、沒有電話：照樣寫單位，沒有「打電話」', async () => {
      await venue.goto(EAST_MARKET.id);
      await expect(mapButton).toBeVisible();
      await expect(venue.managerLine).toHaveText(`管理或主辦單位：${EAST_MARKET.managerOrg}`);
      await expect(venue.callButton).toHaveCount(0);
    });

    await test.step('沒有這筆資料：不寫（不留一行空的）', async () => {
      await venue.goto(NANTUN_EVENING.id);
      await expect(mapButton).toBeVisible();
      await expect(venue.managerLine).toHaveCount(0);
    });
  });
});

test.describe('網址只接受 https://', () => {
  test('手機裡存的資料網址不是 https://：官網、社群、報名都不當成連結，行動列也不放', async ({ page, venue }) => {
    // 固定在招商截止前：示意資料的招商 2026-12-10 17:00 截止，沒固定時間的話，
    // 之後每次跑都會變「已截止」、報名按鈕也不出現，測不到「網址不是 https:// 才不放報名」
    await page.clock.install({ time: XITUN_FAIR.beforeDeadline });
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.websiteButton).toBeVisible();
    await expect(venue.applyButton).toBeVisible();
    // 等這個場地存進手機（persister 節流約 1 秒）
    await expect.poll(() => readQueryCache(page)).toContain(XITUN_FAIR.applyUrl);

    const counts = await rewriteQueryCache(page, [
      [XITUN_FAIR.websiteUrl, XITUN_FAIR.websiteUrl.replace('https://', 'http://')],
      [XITUN_FAIR.socialUrl, 'javascript:alert(1)'],
      [XITUN_FAIR.applyUrl, XITUN_FAIR.applyUrl.replace('https://', 'ftp://')],
      // 記號：確定畫面上的是改過的那份快取，不是重新讀到的資料
      [XITUN_FAIR.address, `${XITUN_FAIR.address}（快取）`],
    ]);
    expect(counts.every((n) => n > 0), `快取裡找不到要改的網址：${counts.join(', ')}`).toBe(true);

    // 離線重新開 App：只能用手機裡那份
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(page.getByText(`${XITUN_FAIR.address}（快取）`, { exact: true })).toBeVisible();
    await expect(venue.actionBar).toBeVisible();

    await expect(venue.websiteButton).toHaveCount(0);
    await expect(venue.socialButton).toHaveCount(0);
    await expect(venue.applyButton).toHaveCount(0);
    const names = await venue.barButtonNames();
    expect(names.filter((n) => /報名|官網|社群/.test(n))).toEqual([]);
    // 招商資料本身照常顯示（只是沒有報名按鈕）
    await expect(venue.recruitmentStatus('招商中')).toBeVisible();
  });
});

test.describe('飛航模式', () => {
  test('看過的場地：飛航模式下重新開 App 還打得開（附「更新於」時間）；沒看過的說還沒存過資料', async ({
    page,
    venue,
    network,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T09:00:00+08:00') });
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect.poll(() => readQueryCache(page)).toContain(EAST_MARKET.id);

    // 晚上九點，飛航模式，重新開 App（資料已經放了 12 小時，App 會想重新讀、讀不到）
    await page.clock.setSystemTime(new Date('2026-12-04T21:00:00+08:00'));
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料（更新於 今天 09:00）');
    await expect(venue.feeSection).toBeVisible();
    await expect(venue.actionBar).toBeVisible();
    await expect(page.getByText('資料載入失敗', { exact: true })).toHaveCount(0);

    // 對照：從沒打開過的場地
    await venue.goto(EAST_FARMERS.id);
    await expect(page.getByText('這裡還沒有存過資料，連上網路後會自動載入。', { exact: true })).toBeVisible();
    await expect(venue.heading(EAST_FARMERS.name)).toHaveCount(0);
  });
});
