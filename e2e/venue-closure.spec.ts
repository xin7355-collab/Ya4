/**
 * 暫停營業／已歇業（APP_SPEC §4.4「狀態處理」）：地圖、清單、找攤位都不列；照名稱搜得到，標狀態、排在營業中的後面
 * （ADR-0014 補充二十七），也能從收藏或舊連結打開。
 * 打開後最上面要講清楚，不能照營業時段標「營業中」，已歇業的招商不能還有「前往報名頁面」。
 * 照新聞報導標的歇業（ADR-0017 補充二十六）沒有人確認過：橫幅寫憑哪一份報導，不寫確認日期。
 * 示意資料：src/data/demo/venues.ts 的烏日（暫停營業）、清水（已歇業）、梧棲（照新聞報導標的已歇業）。
 */
import { expect, test } from './fixtures';
import { findHorizontalOverflow } from './support/layout';
import { FEE_DISCLAIMER } from './pages/VenuePage';
import { QINGSHUI_CLOSED, WUQI_CLOSED_BY_NEWS, WURI_PAUSED } from './support/demo';

test.describe('暫停營業／已歇業的場地頁', () => {
  test('暫停營業：橫幅說明＋確認日期、徽章；不標營業中；招商上面加提醒、報名按鈕保留', async ({ page, venue }) => {
    await venue.goto(WURI_PAUSED.id);
    await expect(venue.heading(WURI_PAUSED.name)).toBeVisible();

    const banner = venue.closureBanner('暫停營業');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('地圖與找攤位暫時不會列出');
    await expect(banner).toContainText(WURI_PAUSED.confirmedLine);
    await expect(venue.availabilityBadge('暫停營業')).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);

    await expect(page.getByText('場地暫停營業中，下面的招商可能已經不適用；報名或付款前，請先向管理單位確認。')).toBeVisible();
    await expect(venue.applyButton).toHaveCount(1);
    // 攤位費與招商的免責照常顯示（CLAUDE.md §8）
    await expect(page.getByText(new RegExp(`^${FEE_DISCLAIMER}`)).first()).toBeVisible();
  });

  test('已歇業：橫幅說明「保留作歷史參考」；不標營業中；招商只剩紀錄，沒有「前往報名頁面」', async ({ page, venue }) => {
    await venue.goto(QINGSHUI_CLOSED.id);
    await expect(venue.heading(QINGSHUI_CLOSED.name)).toBeVisible();

    const banner = venue.closureBanner('已歇業');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('保留作歷史參考');
    await expect(banner).toContainText(QINGSHUI_CLOSED.confirmedLine);
    await expect(venue.availabilityBadge('已歇業')).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);

    await expect(page.getByText('場地已歇業，下面的招商只是歷史紀錄，請不要報名或付款。')).toBeVisible();
    await expect(page.getByText('常態招商', { exact: true })).toBeVisible();
    await expect(venue.applyButton).toHaveCount(0);
    await expect(venue.recruitmentInfoButton).toHaveCount(0);
  });

  test('照新聞報導標的已歇業（還沒有人確認）：橫幅寫憑哪一份報導、不寫確認日期；資料來源列出那則報導與連結', async ({
    page,
    venue,
  }) => {
    await venue.goto(WUQI_CLOSED_BY_NEWS.id);
    await expect(venue.heading(WUQI_CLOSED_BY_NEWS.name)).toBeVisible();

    const banner = venue.closureBanner('已歇業');
    await expect(banner).toBeVisible();
    await expect(banner.getByText(WUQI_CLOSED_BY_NEWS.basisLine, { exact: true })).toBeVisible();
    // VoiceOver 一次念完整塊：無障礙名稱也要有依據
    expect(await banner.getAttribute('aria-label')).toContain(WUQI_CLOSED_BY_NEWS.basisLine);
    await expect(banner).not.toContainText('確認已歇業');
    await expect(venue.availabilityBadge('已歇業')).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);

    // 場地本身的來源就是那則報導：列在「資料來源」第一筆，有「開啟來源網頁」（開對網址在 venue-sources.spec.ts 驗）
    const { source } = WUQI_CLOSED_BY_NEWS;
    const item = venue.sourceItems().first();
    for (const line of [source.title, source.kindLine, '用於：場地基本資料', source.retrieved]) {
      await expect(item.getByText(line, { exact: true })).toBeVisible();
    }
    await expect(venue.sourceLink(source.title)).toBeVisible();

    // 沒有攤位費資料：已經不能去擺了，不再請人提供收費方式（營業中的場地才寫「歡迎到「投稿」分頁提供」）
    await expect(page.getByText('尚無攤位費資料。', { exact: true })).toBeVisible();
    await expect(page.getByText(/知道收費方式嗎/)).toHaveCount(0);
  });

  test('用代碼（short_id）的舊連結也打得開', async ({ venue }) => {
    await venue.goto(WURI_PAUSED.shortId);
    await expect(venue.heading(WURI_PAUSED.name)).toBeVisible();
    await expect(venue.closureBanner('暫停營業')).toBeVisible();
  });

  test('鄉鎮市區清單不列（只有營業中的場地）', async ({ page, district }) => {
    await district.goto(WURI_PAUSED.district.code);
    await expect(district.heading(WURI_PAUSED.district.name)).toBeVisible();
    await expect(page.getByText('這一區還沒有收錄場地', { exact: true })).toBeVisible();
    await expect(district.venueCard(WURI_PAUSED.name)).toHaveCount(0);

    // 照報導標的已歇業也一樣不列
    await district.goto(WUQI_CLOSED_BY_NEWS.district.code);
    await expect(district.heading(WUQI_CLOSED_BY_NEWS.district.name)).toBeVisible();
    await expect(page.getByText('這一區還沒有收錄場地', { exact: true })).toBeVisible();
    await expect(district.venueCard(WUQI_CLOSED_BY_NEWS.name)).toHaveCount(0);
  });

  test('照名稱搜得到：標「暫停營業」「已歇業」、念完名稱就念狀態，點進去是寫著橫幅的場地頁', async ({ page, search, venue }) => {
    // 以前打「清水港區夜市」是「找不到」＋「沒收錄？看投稿說明」：攤販會以為 App 漏收，照舊跑一趟，或再投稿一次
    await search.goto();
    await search.searchFor('清水港區夜市');
    const closed = search.closedVenueResult(QINGSHUI_CLOSED.name, '已歇業');
    await expect(closed).toHaveAccessibleName(
      `${QINGSHUI_CLOSED.name}，已歇業，臺中市${QINGSHUI_CLOSED.district.name}，示意資料，非真實場地`,
    );
    await expect(closed).toContainText('已歇業');
    await expect(search.statusBadge('已歇業')).toBeVisible();
    await expect(search.venueRows).toHaveCount(1);
    await expect(search.emptyTitle('清水港區夜市')).toHaveCount(0);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    await search.searchFor('烏日河濱');
    const paused = search.closedVenueResult(WURI_PAUSED.name, '暫停營業');
    await expect(paused).toBeVisible();
    await expect(search.statusBadge('暫停營業')).toBeVisible();
    await paused.tap();
    await expect(venue.heading(WURI_PAUSED.name)).toBeVisible();
    await expect(venue.closureBanner('暫停營業')).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);
  });

  test('搜尋時排在全部營業中的後面；「台中夜市」是在找能去的，不列已歇業的', async ({ search }) => {
    await search.goto();
    await search.searchFor('示意');
    await search.showAllButton('場地').tap();
    const names = await search.venueRows.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent ?? ''));
    const isClosed = names.map((n) => /，(暫停營業|已歇業)，/.test(n));
    expect(isClosed.filter(Boolean)).toHaveLength(3);
    expect(isClosed.slice(0, -3).some(Boolean), `營業中的要全部在前面：${names.join('／')}`).toBe(false);

    await search.searchFor('台中夜市');
    await expect(search.venueRows.first()).toBeVisible();
    await expect(search.statusBadge('已歇業')).toHaveCount(0);
    await expect(search.statusBadge('暫停營業')).toHaveCount(0);
  });

  test('營業中的場地沒有橫幅與狀態徽章', async ({ venue }) => {
    await venue.goto('7b1c4a10-0001-4000-8000-000000000001');
    await expect(venue.heading('【示意】東區公有零售市場')).toBeVisible();
    await expect(venue.closureBanner('暫停營業')).toHaveCount(0);
    await expect(venue.closureBanner('已歇業')).toHaveCount(0);
    await expect(venue.availabilityBadge('暫停營業')).toHaveCount(0);
  });
});
