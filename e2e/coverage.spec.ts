/**
 * 沒有營業時段、攤位費、可擺類別資料的場地：計數與篩選看不到它們，畫面要說清楚（APP_SPEC §4.1～4.3、§4.5）。
 *
 * 2026-12-25 用正式資料走查才發現：公開的 1,153 個場地裡 651 個沒有營業時間、1,071 個沒有攤位費、沒有一個登記可擺類別。
 * 彰化縣 36 個場地，頁面卻寫「夜市 0 個場地」；臺中市設了攤位費上限就只說「沒有符合條件的場地」；可擺類別選哪一類都是 0 筆。
 * 示意資料裡「沙鹿黃昏市場」一個營業時段都沒有（不知道是哪一類）；「太平早市」只知道是早市，不知道哪幾天、幾點
 * （ADR-0017 補充三十八：名冊只寫「早市」「夜市」的）。其他情況改寫手機裡的快取來看。
 */
import { expect, test } from './fixtures';
import type { TileLabel } from './pages/CountyPage';
import { startAppOfflineOnNextLoad } from './support/appLifecycle';
import { DEMO_COUNTY, EAST_DISTRICT, SHALU_BARE, TAIPING_MORNING } from './support/demo';
import { findHorizontalOverflow } from './support/layout';
import { patchCachedCountyCountsOnNextLoad, readQueryCache } from './support/storage';

const TILES: readonly TileLabel[] = ['早市', '黃昏市場', '夜市', '其他'];
/** 示意資料：13 個場地裡 1 個（沙鹿）不知道是哪一類、沒有攤位費；2 個（沙鹿、太平）不知道哪幾天營業 */
const TILES_NOTE = '另有 1 個場地還不知道是哪一類，沒有算在這四類裡。';
const FIND_SESSION_NOTE = '全台有 1 個場地還不知道是哪一類市場，不會出現。';
const FIND_DAY_NOTE = '全台有 2 個場地還沒有營業日資料，不會出現。';
const FIND_FEE_NOTE = '全台有 1 個場地還沒有攤位費資料，不會出現。';
/** 這一批說明的任何一句（清單最下面原本就有的「…未提供或無法換算攤費的場地不會出現」不算） */
const ANY_NOTE = /還沒有(營業日|攤位費|可擺類別)資料|還不知道是哪一類/;

test.describe('時段分類磚：說有幾個場地沒算進來', () => {
  test('縣市頁：磚下面寫有幾個；選了分類，0 筆的區寫「沒有「夜市」的資料」，不寫「沒有夜市」', async ({ page, county }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    const note = page.getByText(TILES_NOTE, { exact: true });
    await expect(note).toBeVisible();
    const tile = (await county.sessionTile('其他').boundingBox())!;
    const box = (await note.boundingBox())!;
    expect(box.y, '說明在分類磚下面').toBeGreaterThanOrEqual(tile.y + tile.height);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    await county.sessionTile('夜市').tap();
    await expect(county.emptyDistrictsToggle).toHaveText(/^其他 \d+ 區沒有「夜市」的資料$/);
    await county.emptyDistrictsToggle.tap();
    await expect(county.districtRow(SHALU_BARE.district.name)).toHaveAccessibleName(
      `${SHALU_BARE.district.name}，沒有「夜市」的資料`,
    );
  });

  test('鄉鎮市區頁：唯一的場地不知道是哪一類 → 四類都是 0 並說明；選了分類說可能就在裡面，「看全部場地」回到清單', async ({
    page,
    district,
  }) => {
    await district.goto(SHALU_BARE.district.code);
    const card = district.venueCard(SHALU_BARE.name);
    await expect(card).toBeVisible();
    for (const label of TILES) expect(await district.sessionTileCount(label), label).toBe(0);
    await expect(page.getByText('這個場地還不知道是哪一類，所以四類都是 0。', { exact: true })).toBeVisible();

    await district.filterBySession('黃昏市場');
    await expect(card).toHaveCount(0);
    await expect(page.getByText('這一區還沒有「黃昏市場」的資料', { exact: true })).toBeVisible();
    await expect(page.getByText('可能就在還不知道是哪一類的 1 個場地裡。', { exact: true })).toBeVisible();
    // 場地已經收錄了，缺的是營業時段：不請人投稿新場地
    await expect(page.getByRole('button', { name: '我要投稿', exact: true })).toHaveCount(0);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    await page.getByRole('button', { name: '看全部場地', exact: true }).tap();
    await expect(card).toBeVisible();
    await expect(district.sessionTile('黃昏市場')).toHaveAccessibleName('黃昏市場，0 個場地');
  });

  test('鄉鎮市區頁：每個場地都知道是哪一類 → 不多說；選 0 筆的分類照舊請人投稿', async ({ page, district }) => {
    await district.goto(EAST_DISTRICT.code);
    await expect(district.venueCards.first()).toBeVisible();
    await expect(page.getByText(ANY_NOTE)).toHaveCount(0);
    await district.filterBySession('夜市');
    await expect(page.getByText('這一區還沒有「夜市」的資料', { exact: true })).toBeVisible();
    await expect(page.getByText('資料建置中，歡迎投稿。只收錄有管理單位或合法招商的地點。', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '我要投稿', exact: true })).toBeVisible();
  });
});

test('首頁：選了時段才說有幾個沒算進來（地圖、清單各有說法；選了沒有場地的區域不說），縣市摘要卡也說', async ({
  page,
  home,
}) => {
  const mapNote = page.getByText('另有 1 個場地還不知道是哪一類，沒有算進來。', { exact: true });
  const listNote = page.getByText('另有 1 個場地還不知道是哪一類，沒有列在這裡。', { exact: true });
  await home.goto();
  await expect(home.marker(DEMO_COUNTY.name)).toBeVisible();
  await expect(page.getByText(ANY_NOTE)).toHaveCount(0);

  await home.categoryChip('黃昏市場').tap();
  await expect(mapNote).toBeVisible();
  const caption = (await home.modeCaption.boundingBox())!;
  const box = (await mapNote.boundingBox())!;
  expect(box.y, '說明在切換列下面').toBeGreaterThanOrEqual(caption.y + caption.height);
  expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

  await home.listModeTab.tap();
  await expect(listNote).toBeVisible();
  await expect(mapNote).toHaveCount(0);
  await home.mapModeTab.tap();
  await expect(mapNote).toBeVisible();

  // 地圖只畫北部：那裡一個場地都沒有，不能把臺中那 1 個算進來
  await page.getByRole('button', { name: '北部', exact: true }).tap();
  await expect(mapNote).toHaveCount(0);
  await page.getByRole('button', { name: '全部區域', exact: true }).tap();
  await expect(mapNote).toBeVisible();

  await home.categoryChip('全部時段').tap();
  await expect(mapNote).toHaveCount(0);
  await home.marker(DEMO_COUNTY.name).tap();
  await expect(home.bottomCard.getByText('另有 1 個場地還不知道是哪一類', { exact: true })).toBeVisible();
});

test.describe('找攤位：設了條件，說有幾個場地不會出現', () => {
  test('設了時段、攤位費上限才說；0 筆的時候一樣說；換縣市、地圖模式跟著變；清除後不說', async ({ page, find }) => {
    await find.goto();
    await expect(page.getByText(ANY_NOTE)).toHaveCount(0);

    await find.chooseSession('夜市');
    await expect(find.coverageNote(FIND_SESSION_NOTE)).toBeVisible();
    await expect(find.coverageNote(FIND_FEE_NOTE)).toHaveCount(0);

    // 示意資料的夜市都超過 NT$500
    await find.chooseOption('攤位費上限', 'NT$500 以內');
    await expect(page.getByText('沒有符合條件的場地', { exact: true })).toBeVisible();
    expect(await find.resultCount()).toBe(0);
    // 以前說明只在有結果時寫在最下面：最需要說明的 0 筆反而沒說
    await expect(find.coverageNote(FIND_SESSION_NOTE)).toBeVisible();
    await expect(find.coverageNote(FIND_FEE_NOTE)).toBeVisible();

    await find.chooseCounty(DEMO_COUNTY.name);
    await expect(find.coverageNote('臺中市有 1 個場地還沒有攤位費資料，不會出現。')).toBeVisible();
    await expect(find.coverageNote(FIND_FEE_NOTE)).toHaveCount(0);

    await test.step('地圖模式：說明在標題下面、地圖上面，不蓋到篩選列與切換鈕、不超出畫面', async () => {
      await find.mapModeTab.tap();
      const note = find.coverageNote('臺中市有 1 個場地還沒有攤位費資料，不會出現。');
      await expect(note).toBeVisible();
      const box = (await note.boundingBox())!;
      const title = (await find.title.boundingBox())!;
      const map = (await find.webMapNotice.boundingBox())!;
      const chip = (await find.filterChip('縣市').boundingBox())!;
      const toggle = (await find.mapModeTab.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(title.y + title.height);
      expect(box.y + box.height).toBeLessThanOrEqual(map.y);
      expect(map.y).toBeLessThan(chip.y);
      expect(chip.y + chip.height).toBeLessThanOrEqual(toggle.y);
      expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
      await find.listModeTab.tap();
    });

    await find.clearButton.tap();
    await expect(find.clearButton).toHaveCount(0);
    await expect(page.getByText(ANY_NOTE)).toHaveCount(0);
  });

  test('只知道是早市的場地：選「早市」找得到；再選星期就不列，說明改說營業日（2 個，不是 1 個）', async ({ page, find }) => {
    await find.goto();
    await find.chooseSession('早市');
    await expect(find.venueCard(TAIPING_MORNING.name)).toBeVisible();
    await expect(find.coverageNote(FIND_SESSION_NOTE)).toBeVisible();

    // 太平早市不知道哪幾天開：不能當成每天都開；不知道是哪一類的一定也不知道哪幾天，所以只寫營業日這一句
    const before = await find.resultCount();
    await find.chooseOption('星期', '週六');
    await expect(find.coverageNote(FIND_DAY_NOTE)).toBeVisible();
    await expect(find.coverageNote(FIND_SESSION_NOTE)).toHaveCount(0);
    await expect(find.venueCard(TAIPING_MORNING.name)).toHaveCount(0);
    expect(await find.resultCount()).toBeLessThan(before);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
  });

  test('一個場地都沒登記可擺類別 → 不列這個條件；整個範圍都沒有攤位費 → 說所以沒有結果', async ({ page, find }) => {
    await find.goto();
    // 示意資料有登記類別：條件照常列出
    await expect(find.filterChip('可擺類別')).toBeVisible();
    await expect.poll(() => readQueryCache(page)).toContain('"goodsVenueCount"');

    await patchCachedCountyCountsOnNextLoad(page, { goodsVenueCount: 0, feeVenueCount: 0 });
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(find.filterChip('時段')).toBeVisible();
    await expect(find.filterChip('可擺類別')).toHaveCount(0);
    await find.chooseOption('攤位費上限', 'NT$500 以內');
    await expect(find.coverageNote('全台 13 個場地都還沒有攤位費資料，所以沒有結果。')).toBeVisible();
  });

  test('舊版 App 存在手機裡的件數沒有這幾欄 → 不亂說數字：找攤位只說一般的那一句，縣市頁不寫', async ({ page, find, county }) => {
    await county.goto(DEMO_COUNTY.code);
    await expect(page.getByText(TILES_NOTE, { exact: true })).toBeVisible();
    await find.goto();
    await expect.poll(() => readQueryCache(page)).toContain('"sessionVenueCount"');

    await patchCachedCountyCountsOnNextLoad(page, {
      sessionVenueCount: undefined,
      openDaysVenueCount: undefined,
      feeVenueCount: undefined,
      goodsVenueCount: undefined,
    });
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(find.filterChip('時段')).toBeVisible();
    await expect(find.filterChip('可擺類別')).toHaveCount(0);
    await find.chooseOption('星期', '週一');
    await expect(find.coverageNote('還沒有營業日資料的場地不會出現。')).toBeVisible();
    await expect(find.coverageNote(FIND_DAY_NOTE)).toHaveCount(0);
  });
});
