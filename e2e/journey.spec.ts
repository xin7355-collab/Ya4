/**
 * 主要探索路徑：台灣地圖 → 縣市 → 鄉鎮市區 → 營業時段 → 場地 → 攤位費。
 */
import { expect, test } from './fixtures';
import { EAST_DISTRICT, EAST_MARKET, DEMO_COUNTY } from './support/demo';

test.describe('地圖探索路徑', () => {
  test('點地圖「台中」→ 29 區 → 東區 → 同一市場同時屬於早市與黃昏市場 → 場地攤位費估算與免責聲明', async ({
    page,
    home,
    county,
    district,
    venue,
    demoBanner,
  }) => {
    await test.step('首頁：示意資料模式、全台地圖', async () => {
      await home.goto();
      // 示意資料橫幅：看不到代表打包設定錯了（E2E 一律用示意資料打包）
      await expect(demoBanner.root).toBeVisible();
      await expect(home.taiwanMap).toBeVisible();
    });

    await test.step(`在地圖上點「${DEMO_COUNTY.mapLabel}」`, async () => {
      await home.tapMapLabel(DEMO_COUNTY.mapLabel);
      await expect(page).toHaveURL(new RegExp(`/county/${DEMO_COUNTY.code}$`));
      await county.expectLoaded(DEMO_COUNTY.name);
    });

    await test.step(`縣市頁：${DEMO_COUNTY.districtCount} 個鄉鎮市區，沒有資料的區收合在最後一列，展開後全部列出`, async () => {
      expect(await county.districtCountFromSummary()).toBe(DEMO_COUNTY.districtCount);
      await expect(county.emptyDistrictsToggle).toHaveAttribute('aria-expanded', 'false');
      await county.emptyDistrictsToggle.tap();
      await expect(county.districtRows).toHaveCount(DEMO_COUNTY.districtCount);
    });

    await test.step(`進入${EAST_DISTRICT.name}`, async () => {
      await county.openDistrict(EAST_DISTRICT.name);
      await expect(page).toHaveURL(new RegExp(`/district/${EAST_DISTRICT.code}$`));
      await expect(district.heading(EAST_DISTRICT.name)).toBeVisible();
      // 清單／地圖切換在網頁版也要輸出選取狀態（E2E.md 發現 1）
      await expect(district.listTab).toHaveAttribute('aria-selected', 'true');
      await expect(district.mapTab).toHaveAttribute('aria-selected', 'false');
    });

    const card = district.venueCard(EAST_MARKET.name);

    await test.step('時段分類磚：同一市場在「早市」與「黃昏市場」都找得到', async () => {
      await expect(district.sessionTile('早市')).toBeVisible();
      await expect(district.sessionTile('黃昏市場')).toBeVisible();

      await district.filterBySession('早市');
      await expect(card).toBeVisible();
      await expect(card).toHaveAccessibleName(/早市、黃昏市場/);

      await district.filterBySession('黃昏市場');
      await expect(district.sessionTile('早市')).not.toHaveAccessibleName(/已篩選/);
      await expect(card).toBeVisible();
      await expect(card).toHaveAccessibleName(/早市、黃昏市場/);
    });

    await test.step('打開場地：攤位費模組有「營業日」估算與免責聲明', async () => {
      await card.tap();
      await expect(page).toHaveURL(new RegExp(`/venue/${EAST_MARKET.id}$`));
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
      await venue.expectFeeModuleWithEstimate();
    });
  });
});
