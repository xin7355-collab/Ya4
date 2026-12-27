/**
 * 鄉鎮市區頁沒有場地、或沒有選的那一類時：下面列離這一區最近的場地（APP_SPEC §4.3；規則 src/lib/nearestVenues.ts）。
 *
 * 全國 368 區有 79 區沒有收錄場地（2026-12-27 量），以前點進去只有「我要投稿」，攤販得退回地圖一區一區試。
 */
import { expect, test } from './fixtures';
import { goBackOnline, startAppOfflineOnNextLoad } from './support/appLifecycle';
import { EAST_DISTRICT, EAST_MARKET } from './support/demo';
import { emulateFontScale, findTruncatedText, installFontScale, LARGEST_ACCESSIBILITY_SCALE } from './support/fontScale';
import { findHorizontalOverflow } from './support/layout';
import { installRequestLog, loggedCalls } from './support/requestLog';
import { cachedDataUpdatedAt } from './support/storage';

/** 示意資料一個場地都沒有的區；中心到最近的五個場地 */
const XINSHE = { code: '66000200', name: '新社區' } as const;
/** 30 公里內是海 */
const LANYU = { code: '10014160', name: '蘭嶼鄉', county: '臺東縣' } as const;
const SUBTITLE = '距離從這一區的中心算，是直線距離。';

/** 卡片名稱裡的距離（「…，臺中市・北屯區・9.2 公里，…」）→ 公尺 */
function distanceOf(label: string): number {
  const m = label.match(/・(\d+(?:\.\d+)?) (公里|公尺)/);
  if (!m) throw new Error(`卡片沒有寫距離：${label}`);
  return Number(m[1]) * (m[2] === '公里' ? 1000 : 1);
}

test.describe('這一區沒有場地：列出離這裡最近的', () => {
  test('一個場地都沒有的區：五張卡片、近的在前、寫距離怎麼算；點了進場地頁，返回還在', async ({ page, district }) => {
    await district.goto(XINSHE.code);
    await expect(page.getByText('這一區還沒有收錄場地', { exact: true })).toBeVisible();
    await expect(district.heading('離這裡最近的場地')).toBeVisible();
    await expect(page.getByText(SUBTITLE, { exact: true })).toBeVisible();
    await expect(district.venueCards).toHaveCount(5);

    const labels = await district.venueCards.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
    const distances = labels.map(distanceOf);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(Math.max(...distances)).toBeLessThanOrEqual(30_000);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    const name = labels[0]!.split('，')[0]!;
    await district.venueCard(name).tap();
    await expect(page).toHaveURL(/\/venue\//);
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await page.goBack();
    await expect(district.heading('離這裡最近的場地')).toBeVisible();
    await expect(district.venueCards).toHaveCount(5);
  });

  test('有場地、沒有選的那一類：只列那一類；取消分類就收起來，換到有的分類不列', async ({ page, district }) => {
    await district.goto(EAST_DISTRICT.code);
    await expect(district.venueCards.first()).toBeVisible();
    await expect(page.getByText(SUBTITLE, { exact: true })).toHaveCount(0);

    await district.filterBySession('夜市');
    await expect(page.getByText('這一區還沒有「夜市」的資料', { exact: true })).toBeVisible();
    await expect(district.heading('離這裡最近的夜市')).toBeVisible();
    await expect(district.venueCards.first()).toBeVisible();
    const labels = await district.venueCards.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
    expect(labels.length).toBeLessThanOrEqual(5);
    for (const label of labels) {
      expect(label).toContain('夜市');
      expect(label, '列的是別區的').not.toContain(`・${EAST_DISTRICT.name}・`);
    }

    await district.filterBySession('黃昏市場');
    await expect(district.heading('離這裡最近的夜市')).toHaveCount(0);
    await expect(page.getByText(SUBTITLE, { exact: true })).toHaveCount(0);
  });

  test('換到有場地的分類：結果還沒回來，不先當成沒有（不去查最近的）', async ({ page, district }) => {
    // 手上還是上一個分類的清單，上一個是空的：以前會先閃一下「這一區還沒有「黃昏市場」的資料」
    await installRequestLog(page, { delayMs: { listByDistrict: 700 } });
    await district.goto(EAST_DISTRICT.code);
    await expect(district.venueCards.first()).toBeVisible();
    await district.filterBySession('夜市');
    await expect(district.heading('離這裡最近的夜市')).toBeVisible();
    const before = await loggedCalls(page, 'findVenues');
    await district.filterBySession('黃昏市場');
    await expect(district.venueCard(EAST_MARKET.name)).toBeVisible();
    expect(await loggedCalls(page, 'findVenues')).toEqual(before);
  });

  test('離島 30 公里內沒有場地：說清楚，按鈕帶去那個縣市的找攤位', async ({ page, district, find }) => {
    await district.goto(LANYU.code);
    await expect(page.getByText('這一區還沒有收錄場地', { exact: true })).toBeVisible();
    await expect(page.getByText('30 公里內也沒有收錄場地。', { exact: true })).toBeVisible();
    await expect(page.getByText(SUBTITLE, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: `在${LANYU.county}找攤位`, exact: true }).tap();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(find.filterChip('縣市')).toHaveAccessibleName(`縣市，${LANYU.county}，已選取`);
  });

  test('飛航模式下重新開 App：這一區照樣說沒有場地，最近的場地說目前離線（手機不存），不會一直轉圈', async ({ page, district, network }) => {
    await district.goto(XINSHE.code);
    await expect(district.venueCards).toHaveCount(5);
    await expect.poll(() => cachedDataUpdatedAt(page, 'district-venues')).toBeGreaterThan(0);

    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(page.getByText('這一區還沒有收錄場地', { exact: true })).toBeVisible();
    await expect(page.getByText('目前離線', { exact: true })).toBeVisible();
    await expect(page.getByText('這裡還沒有存過資料，連上網路後會自動載入。', { exact: true })).toBeVisible();
    await expect(network.root).toBeVisible();
    await expect(district.venueCards).toHaveCount(0);
    // 不能說成「30 公里內也沒有」：是讀不到，不是沒有
    await expect(page.getByText('30 公里內也沒有收錄場地。', { exact: true })).toHaveCount(0);

    await goBackOnline(page);
    await expect(district.venueCards).toHaveCount(5);
    await expect(network.root).toHaveCount(0);
  });

  test('字放到最大：標題、說明、卡片整段看得到，沒有左右溢出', async ({ page, district }) => {
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await district.goto(XINSHE.code);
    await expect(district.heading('離這裡最近的場地')).toBeVisible();
    await expect(district.venueCards).toHaveCount(5);
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
    expect(await findTruncatedText(page)).toEqual([]);
  });
});
