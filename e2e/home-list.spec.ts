/**
 * 首頁「清單模式」（APP_SPEC §4.1）：照縣市、鄉鎮市區往下列；可以只看一個縣市；換條件時停在原地。
 *
 * 為什麼要能選縣市：全台一千多個場地，一次拿 20 筆，捲到高雄要很久。
 * 示意資料只有臺中市的 13 個場地，一頁就讀完，看不出「第一頁散在很多縣市、下一頁插到上面」那個問題（2026-12-27 前就是這樣）；
 * 那個由 Jest（findVenues.test.ts）、SQL 測試 90 與推送前檢查（scripts/app/live-api）把關。
 */
import { FontScaleCap } from '../src/constants/fontScale';
import { expect, test } from './fixtures';
import { DEMO_COUNTY } from './support/demo';
import { emulateFontScale, findTruncatedText } from './support/fontScale';
import { findHorizontalOverflow } from './support/layout';
import { installRequestLog, loggedCalls } from './support/requestLog';

const NO_DATA_COUNTY = '臺北市';

test.describe('首頁清單', () => {
  test('縣市標題寫共有幾個場地，不到 10 個不寫；同一區的場地排在一起', async ({ page, home }) => {
    await home.goto();
    await home.listModeTab.tap();
    await expect(home.modeCaption).toHaveText('清單：全部時段的場地，依縣市、鄉鎮市區分組');
    const heading = page.getByRole('heading', { name: DEMO_COUNTY.name, exact: true });
    await expect(heading).toBeVisible();
    await expect(heading.locator('..')).toHaveText(`${DEMO_COUNTY.name}13 個場地`);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    // 一路捲到底，記下卡片由上到下是哪一區（清單是虛擬化的，要邊捲邊記）
    const seen: string[] = [];
    const cards = page.getByRole('button', { name: /^【示意】/ });
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 2);
    await expect(async () => {
      const labels = await cards.evaluateAll((els) =>
        els
          .map((e) => ({ label: e.getAttribute('aria-label') ?? '', top: e.getBoundingClientRect().top }))
          .sort((a, b) => a.top - b.top)
          .map((c) => c.label),
      );
      for (const l of labels) if (!seen.includes(l)) seen.push(l);
      await page.mouse.wheel(0, 300);
      expect(seen).toHaveLength(13);
    }).toPass({ intervals: [80] });
    const districts = seen.map((l) => l.split('，')[1]).filter((d, i, all) => d !== all[i - 1]);
    expect(districts, '同一區只出現一段').toEqual([...new Set(districts)]);

    await page.mouse.wheel(0, -9999);
    await home.categoryChip('夜市').tap();
    await expect(home.modeCaption).toHaveText('清單：「夜市」的場地，依縣市、鄉鎮市區分組');
    await expect(page.getByText(/^已顯示 3 筆/)).toBeVisible();
    await expect(heading.locator('..')).toHaveText(DEMO_COUNTY.name);
  });

  test('選一個縣市：說明、件數、空狀態跟著變，只送 1 個請求；「看全台」回到全部；切到地圖再回來還在', async ({ page, home }) => {
    await installRequestLog(page);
    await home.goto();
    await home.listModeTab.tap();
    await expect(page.getByText(/^已顯示 13 筆/)).toBeVisible();
    await expect(home.countyChip).toHaveAccessibleName('縣市，不限');

    await test.step('選單列出 22 個縣市，寫有幾個場地', async () => {
      await home.countyChip.tap();
      await expect(page.getByRole('radio')).toHaveCount(22);
      await expect(home.countyRadio(DEMO_COUNTY.name)).toHaveAccessibleName(`${DEMO_COUNTY.name}，13 個場地`);
      await expect(home.countyRadio(NO_DATA_COUNTY)).toHaveAccessibleName(`${NO_DATA_COUNTY}，資料建置中`);
      await page.getByRole('button', { name: '不限', exact: true }).tap();
      await expect(page.getByRole('radio')).toHaveCount(0);
    });

    const calls = async () => (await loggedCalls(page, 'findVenues')).map((c) => c.args[0] as { countyCode: string | null; byArea: boolean });
    expect((await calls()).map((f) => [f.countyCode, f.byArea])).toEqual([[null, true]]);

    await home.chooseCounty(DEMO_COUNTY.name);
    await expect(home.modeCaption).toHaveText(`清單：${DEMO_COUNTY.name}全部時段的場地，依鄉鎮市區分組`);
    await expect(page.getByText(/^已顯示 13 筆/)).toBeVisible();
    expect((await calls()).map((f) => f.countyCode)).toEqual([null, DEMO_COUNTY.code]);

    await test.step('切到地圖再切回來：還是只看這個縣市', async () => {
      await home.mapModeTab.tap();
      await expect(home.taiwanMap).toBeVisible();
      await expect(home.countyChip).toHaveCount(0);
      await home.listModeTab.tap();
      await expect(home.countyChip).toHaveAccessibleName(`縣市，${DEMO_COUNTY.name}，已選取`);
    });

    await test.step('沒有場地的縣市：說是哪個縣市沒有，按「看全台」回到全部', async () => {
      await home.chooseCounty(NO_DATA_COUNTY);
      await expect(page.getByText(`${NO_DATA_COUNTY}目前沒有收錄場地`, { exact: true })).toBeVisible();
      await home.categoryChip('夜市').tap();
      await expect(page.getByText(`${NO_DATA_COUNTY}目前沒有「夜市」的資料`, { exact: true })).toBeVisible();
      // 選了時段：選單的 0 個不說「建置中」（那個縣市可能有場地，只是沒有這一類）
      await home.countyChip.tap();
      await expect(home.countyRadio(DEMO_COUNTY.name)).toHaveAccessibleName(`${DEMO_COUNTY.name}，已有資料`);
      await expect(home.countyRadio(NO_DATA_COUNTY)).toHaveAccessibleName(`${NO_DATA_COUNTY}，沒有「夜市」的資料`);
      await home.countyRadio(NO_DATA_COUNTY).tap(); // 再按一次已選的＝不限
      await expect(home.countyChip).toHaveAccessibleName('縣市，不限');
      await expect(page.getByText(/^已顯示 3 筆/)).toBeVisible();

      await home.chooseCounty(NO_DATA_COUNTY);
      await page.getByRole('button', { name: '看全台', exact: true }).tap();
      await expect(home.countyChip).toHaveAccessibleName('縣市，不限');
      await expect(page.getByText(/^已顯示 3 筆/)).toBeVisible();
    });
  });

  test('字放到最大：「縣市」和「清單／地圖」不會疊在一起（放不下時切換鈕換到下一行）', async ({ page, home }) => {
    await home.goto();
    await home.listModeTab.tap();
    await home.chooseCounty(DEMO_COUNTY.name);
    await expect(page.getByText(/^已顯示 13 筆/)).toBeAttached();
    await emulateFontScale(page, FontScaleCap.chip); // iPhone 上這兩個最多只放大到這個倍率
    const chip = (await home.countyChip.boundingBox())!;
    const list = (await home.listModeTab.boundingBox())!;
    const sameLine = Math.min(chip.y + chip.height, list.y + list.height) > Math.max(chip.y, list.y);
    if (sameLine) expect(chip.x + chip.width, '在同一行時，縣市要在切換鈕左邊').toBeLessThanOrEqual(list.x);
    expect(await findTruncatedText(page)).toEqual([]);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
  });

  test('選時段、選縣市時畫面停在原地：剛剛按的 chip 沒有跳走', async ({ page, home }) => {
    await home.goto();
    await home.listModeTab.tap();
    await expect(page.getByText(/^已顯示 13 筆/)).toBeVisible();
    const chip = home.categoryChip('夜市');
    await chip.scrollIntoViewIfNeeded(); // 320 寬時這個 chip 在右邊畫面外
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, 120);
    await expect(chip).toBeInViewport();
    await page.waitForTimeout(200);
    const y = async () => (await chip.boundingBox())?.y;
    const before = await y();

    await chip.tap();
    await expect(page.getByText(/^已顯示 3 筆/)).toBeAttached();
    await page.waitForTimeout(400); // 晚一兩格才捲的也要看到
    expect(await y()).toBe(before);
    await home.chooseCounty(DEMO_COUNTY.name);
    await page.waitForTimeout(400);
    expect(await y()).toBe(before);
    await chip.tap();
    await expect(page.getByText(/^已顯示 13 筆/)).toBeAttached();
    await page.waitForTimeout(400);
    expect(await y()).toBe(before);
  });
});
