/**
 * 大字體（DESIGN §3.1「動態字級」、§8「最大字級下不截斷金額、可信度、場地名」）：
 * 網頁版模擬 iPhone「更大的文字」（support/fontScale.ts：每段字的字級與行高乘上倍率、照 iPhone 的規則排），主要頁面在 390 與 320 寬：
 * - 最大的一般字級（1.353 倍）與最大的輔助字級（3.571 倍）：沒有任何字被截成「…」、版面不左右溢出、
 *   字不跑出所在的區塊與按鈕框、日期與金額不從中間換行、沒有字被擠成一條，而且內容區至少還有畫面的四分之一看得到
 *   （放大上限照 iOS：分頁標籤、清單／地圖切換最多 1.5 倍；頁首標題在 iOS 是系統導覽列，不算）
 * - 找攤位：地圖模式切得回清單；篩選選單選得到、按得到「不限」「完成」；場地頁的說明、地圖資訊卡看得到內容、按得到按鈕
 *   （2026-12-27 以前最大字級時：清單只剩 0～15 點、切到地圖就切不回來、選單的選項區是 0、資訊卡的「查看詳情」被切掉）
 * - 平常看不到的春節提醒（場地頁、找攤位，2027-02-06）、有場地的收藏清單與搜尋結果、「我要賣什麼」收合的那一組、
 *   分享招商清單與「已拷貝」的說明也一樣檢查
 * - 版面照字級算的地方：分頁列加高、窄螢幕的「附近」移到地圖下面（不蓋到屏東縣、臺東縣的標記）；一般字級時分類磚左右等寬
 * - 對照組：檢查器抓得到被截斷的字（單行與多行）、跑出按鈕與區塊的字、斷開的日期與金額、擠成一條的字、被擠掉的內容區
 * 程式裡哪裡可以設上限或限制行數由 jest `fontScaling.test.ts` 擋；iPhone 實機（真的系統字級、分頁列加高）見 ROADMAP「iOS 實機驗收」。
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { DAJIA_TEMPLE, DALI_NIGHT, DEMO_COUNTY, EAST_MARKET, STALL_SEARCH_DEMO, WUFENG_MARKET, XITUN_FAIR } from './support/demo';
import {
  emulateFontScale,
  findBrokenNumbers,
  findSpilledText,
  findSqueezedText,
  findTruncatedText,
  installFontScale,
  LARGEST_ACCESSIBILITY_SCALE,
  LARGEST_STANDARD_SCALE,
  visibleScrollRatio,
} from './support/fontScale';
import { findHorizontalOverflow, stillBox } from './support/layout';
import { MAIN_ROUTES } from './support/routes';
import { writeFavorites } from './support/storage';

const SCALES = [
  { name: '最大的一般字級', scale: LARGEST_STANDARD_SCALE },
  { name: '最大的輔助字級（AX5）', scale: LARGEST_ACCESSIBILITY_SCALE },
];

/** 內容區至少要看得到畫面的四分之一：再少就放不下一張場地卡片的名稱與攤位費 */
const MIN_CONTENT_RATIO = 0.25;

/** 整顆按鈕都在畫面裡（沒有被擠到外面、也沒有被切掉）；說明、選單、資訊卡是滑上來的，停好才量 */
async function expectInsideScreen(page: Page, button: Locator, what: string) {
  const box = await stillBox(button, `${what}沒有畫出來，或一直在動`);
  const { width, height } = page.viewportSize()!;
  expect(box.y, `${what}超出畫面上緣`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${what}超出畫面下緣`).toBeLessThanOrEqual(height);
  expect(box.x, `${what}超出畫面左緣`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${what}超出畫面右緣`).toBeLessThanOrEqual(width);
}

/** 字放大後讀得到、讀得對：不跑出所在的區塊與按鈕，日期與金額不從中間換行，也不擠成一條 */
async function expectTextInPlace(page: Page, where: string) {
  expect(await findSpilledText(page), `${where}：左右跑出去的字`).toEqual([]);
  expect(await findBrokenNumbers(page), `${where}：從中間換行的日期、金額`).toEqual([]);
  expect(await findSqueezedText(page), `${where}：擠成一條的字`).toEqual([]);
}

test.describe('大字體不截斷、不左右溢出（DESIGN §3.1）', () => {
  for (const route of MAIN_ROUTES) {
    test(route.path, async ({ page }) => {
      for (const { name, scale } of SCALES) {
        await test.step(`${name}（${scale} 倍）`, async () => {
          await installFontScale(page, scale);
          await page.goto(route.path);
          await expect(route.ready(page)).toBeVisible();
          await emulateFontScale(page, scale);
          expect(await findTruncatedText(page), `${name}下被截成「…」的字`).toEqual([]);
          const report = await findHorizontalOverflow(page);
          expect(report.documentScrollWidth, `${name}下整頁寬度超過視窗`).toBeLessThanOrEqual(report.viewportWidth);
          expect(report.offenders, `${name}下超出 ${report.viewportWidth}px 視窗的元素`).toEqual([]);
          await expectTextInPlace(page, `${name}下`);
          expect(await visibleScrollRatio(page), `${name}下內容區看得到的高度佔畫面多少`).toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
        });
      }
    });
  }

  test('收藏清單有場地時：招商、截止日、說明都放得下，「移除」按得到', async ({ page, favorites }) => {
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });
    for (const { name, scale } of SCALES) {
      await test.step(name, async () => {
        await installFontScale(page, scale);
        await favorites.goto();
        await writeFavorites(
          page,
          [XITUN_FAIR, WUFENG_MARKET].map((v) => ({
            id: v.id,
            name: v.name,
            countyName: DEMO_COUNTY.name,
            districtName: v.district.name,
            isDemo: true,
            addedAt: '2026-12-01T03:00:00.000Z',
          })),
        );
        await page.reload();
        await expect(favorites.item(XITUN_FAIR.name)).toContainText('12/10（四）截止');
        await expect(favorites.item(WUFENG_MARKET.name)).toContainText(WUFENG_MARKET.cardNote);
        await emulateFontScale(page, scale);
        expect(await findTruncatedText(page), `${name}下被截成「…」的字`).toEqual([]);
        expect((await findHorizontalOverflow(page)).offenders, `${name}下超出視窗的元素`).toEqual([]);
        await expectTextInPlace(page, `${name}下`);
        const remove = await favorites.removeButton(XITUN_FAIR.name).boundingBox();
        expect(remove!.x + remove!.width, `${name}下「移除」跑出畫面`).toBeLessThanOrEqual(page.viewportSize()!.width);
        expect(Math.min(remove!.width, remove!.height), `${name}下「移除」被擠小`).toBeGreaterThanOrEqual(44);
      });
    }
  });

  test('搜尋結果有場地時：招商、截止日、說明都放得下', async ({ page, search }) => {
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });
    for (const { name, scale } of SCALES) {
      await test.step(name, async () => {
        await installFontScale(page, scale);
        for (const { query, venue, text } of [
          { query: '西屯假日', venue: XITUN_FAIR, text: '12/10（四）截止' },
          { query: '霧峰市場', venue: WUFENG_MARKET, text: WUFENG_MARKET.cardNote },
        ]) {
          await search.goto(); // 每個關鍵字都重新開頁：同一頁放大兩次會變成平方倍
          await search.searchFor(query);
          await expect(search.venueResult(venue.name)).toContainText(text);
          await emulateFontScale(page, scale);
          expect(await findTruncatedText(page), `${name}下搜「${query}」被截成「…」的字`).toEqual([]);
          expect((await findHorizontalOverflow(page)).offenders, `${name}下搜「${query}」超出視窗的元素`).toEqual([]);
          await expectTextInPlace(page, `${name}下搜「${query}」`);
        }
      });
    }
  });

  test('「我要賣什麼」展開看不出來的那一組：招商、截止日、清單日期、說明都放得下', async ({ page, stallItems }) => {
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });
    for (const { name, scale } of SCALES) {
      await test.step(name, async () => {
        await installFontScale(page, scale);
        await stallItems.goto({ q: STALL_SEARCH_DEMO.query });
        await stallItems.unknownToggle().tap();
        await expect(stallItems.venueRow(XITUN_FAIR.name)).toContainText('12/10（四）截止');
        await emulateFontScale(page, scale);
        expect(await findTruncatedText(page), `${name}下被截成「…」的字`).toEqual([]);
        expect((await findHorizontalOverflow(page)).offenders, `${name}下超出視窗的元素`).toEqual([]);
        await expectTextInPlace(page, `${name}下`);
      });
    }
  });

  test('過年那幾天（最大的輔助字級）：場地頁的「春節請先確認」與提醒、找攤位上方那一句，都放得下', async ({ page, venue, find }) => {
    // 2027 年大年初一：徽章是四種狀態裡最長的，提醒是平常看不到的一塊（上面照現在的日期跑，看不到）
    await page.clock.install({ time: new Date('2027-02-06T19:00:00+08:00') });
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.newYearHeading).toBeVisible();
    await expect(venue.openStatusBadges).toHaveText(['春節請先確認', '春節請先確認']);
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    expect(await findTruncatedText(page), '被截成「…」的字').toEqual([]);
    await expectTextInPlace(page, '過年的場地頁');

    await find.goto();
    await expect(page.getByText(/是春節，很多市場和夜市會休市或改時間/)).toBeVisible();
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await expectTextInPlace(page, '過年的找攤位');
    expect(await visibleScrollRatio(page), '過年的找攤位內容區').toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
  });

  test('分享（最大的輔助字級）：找攤位的「分享招商清單」、按了以後的說明都放得下', async ({ page, context, venue, find }) => {
    // 只有打開「只看招商中」、按過分享才看得到，上面逐頁檢查時沒有
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined }));
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    const copied = page.getByRole('alert').filter({ hasText: '已拷貝' });

    await find.goto();
    await page.getByRole('button', { name: /^只看招商中，/ }).tap();
    await page.getByRole('button', { name: '分享招商清單', exact: true }).tap();
    await expect(copied).toBeVisible();
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await expectTextInPlace(page, '找攤位');

    await venue.goto(EAST_MARKET.id);
    const share = page.getByRole('button', { name: '分享', exact: true });
    await share.tap();
    await expect(copied).toBeVisible();
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await expectTextInPlace(page, '場地頁');
    await expectInsideScreen(page, share, '「分享」');
    expect(await visibleScrollRatio(page), '場地頁的內容區').toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
  });

  test('找攤位地圖模式（最大的輔助字級）：看得到內容，也切得回清單', async ({ page, find }) => {
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await find.goto();
    await find.switchTo('map');
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await expectTextInPlace(page, '地圖模式');
    expect(await visibleScrollRatio(page), '地圖模式的內容區').toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
    await expectInsideScreen(page, find.listModeTab, '「清單」切換鈕');
    await find.switchTo('list');
    await expect(find.venueCards().first()).toBeVisible();
  });

  for (const { chip, last, multi } of [
    { chip: '縣市', last: /^連江縣/, multi: false },
    { chip: '星期', last: /^週日$/, multi: false },
    { chip: '攤位費上限', last: /^NT\$2,000 以內$/, multi: false },
    { chip: '時段', last: /^其他/, multi: true },
  ] as const) {
    test(`找攤位的「${chip}」選單（最大的輔助字級）：看得到選項、選得到最後一個`, async ({ page, find }) => {
      await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
      await find.goto();
      await find.filterChip(chip).tap();
      const last_ = page.getByRole(multi ? 'checkbox' : 'radio', { name: last });
      await expect(last_).toBeAttached();
      await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
      await expect.poll(() => visibleScrollRatio(page, '[role="dialog"]'), { message: '選項區看得到的高度' }).toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
      await expectTextInPlace(page, `「${chip}」選單`);
      await expectInsideScreen(page, page.getByRole('button', { name: '不限', exact: true }), '「不限」');
      if (multi) await expectInsideScreen(page, page.getByRole('button', { name: '完成', exact: true }), '「完成」');
      await last_.tap();
      if (multi) await page.getByRole('button', { name: '完成', exact: true }).tap();
      await expect(find.filterChip(chip)).toHaveAccessibleName(/已選取$/);
    });
  }

  test('地圖資訊卡（最大的輔助字級）：看得到內容、按得到下面的按鈕', async ({ page, home, county }) => {
    const card = '[data-testid="map-bottom-card"]';
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await home.goto();
    await home.marker(DEMO_COUNTY.name).tap();
    const openCounty = home.bottomCard.getByRole('button', { name: `看${DEMO_COUNTY.name}`, exact: true });
    await expect(openCounty).toBeVisible();
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await expect.poll(() => visibleScrollRatio(page, card), { message: '縣市資訊卡看得到的高度' }).toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
    await expectTextInPlace(page, '縣市資訊卡');
    await expectInsideScreen(page, openCounty, '「看臺中市」');
    await openCounty.tap();
    await county.expectLoaded(DEMO_COUNTY.name);

    await county.goto(DEMO_COUNTY.code);
    await county.openVenueMarker(DAJIA_TEMPLE.name);
    const openVenue = county.bottomCard.getByRole('button', { name: '查看詳情', exact: true });
    await expect(openVenue).toBeVisible();
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await expect.poll(() => visibleScrollRatio(page, card), { message: '場地資訊卡看得到的高度' }).toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
    await expectTextInPlace(page, '場地資訊卡');
    await expectInsideScreen(page, openVenue, '「查看詳情」');
    await openVenue.tap();
    await expect(page).toHaveURL(new RegExp(`/venue/${DAJIA_TEMPLE.id}`));
  });

  test('場地頁的合法性、可信度說明（最大的輔助字級）：看得到內容、按得到「知道了」', async ({ page, venue }) => {
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await venue.goto(EAST_MARKET.id);
    for (const [name, button] of [
      ['合法性', venue.legalButton],
      ['可信度', venue.credibilityButton],
    ] as const) {
      await test.step(name, async () => {
        await button.tap();
        const done = page.getByRole('button', { name: '知道了', exact: true });
        await expect(done).toBeVisible();
        await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
        await expect.poll(() => visibleScrollRatio(page, '[role="dialog"]'), { message: `${name}說明看得到的高度` }).toBeGreaterThanOrEqual(MIN_CONTENT_RATIO);
        await expectTextInPlace(page, `${name}說明`);
        await expectInsideScreen(page, done, '「知道了」');
        await done.tap();
        await expect(done).toBeHidden();
        await page.reload();
      });
    }
  });

  test('版面照字級算的地方：分頁列加高、窄螢幕的「附近」移到地圖下面，不蓋到標記', async ({ page, home }) => {
    const nearby = page.getByRole('button', { name: '附近', exact: true });
    const measure = async () => {
      await home.goto();
      const map = (await page.getByTestId('taiwan-map').boundingBox())!;
      const button = (await nearby.boundingBox())!;
      const tab = (await page.getByRole('tab', { name: '找攤位' }).boundingBox())!;
      return { onMap: button.y + button.height <= map.y + map.height, belowMap: button.y >= map.y + map.height, tabHeight: Math.round(tab.height) };
    };
    // 一般字級：疊在地圖右下角
    const normal = await measure();
    expect(normal).toMatchObject({ onMap: true, belowMap: false });

    // 最大的輔助字級：320pt 寬的地圖擺不下放大的標記和按鈕（countyMarkerLayout.test.ts 用 22 縣市的正式件數算過）
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    const narrow = page.viewportSize()!.width < 360;
    // 分頁列加高 8pt（標籤最多放大 1.5 倍：16pt 行高的一半，src/lib/tabBarLayout.ts）
    expect(await measure()).toEqual({ onMap: !narrow, belowMap: narrow, tabHeight: normal.tabHeight + 8 });
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await expectTextInPlace(page, '首頁');
    // 按鈕的字最多放大 1.5 倍：再大會蓋住地圖南部
    expect((await nearby.boundingBox())!.width).toBeLessThan(120);
  });

  test('一般字級：分類磚一排兩塊、左右等寬，上下排對齊', async ({ page, county }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    const boxes = await Promise.all(
      ['早市', '黃昏市場', '夜市', '其他'].map(async (name) => (await page.getByRole('button', { name: new RegExp(`^${name}，\\d+ 個場地`) }).boundingBox())!),
    );
    const [morning, evening, night, other] = boxes;
    for (const [left, right] of [[morning, evening], [night, other]]) {
      expect(right.y).toBeCloseTo(left.y, 0);
      expect(right.height).toBeCloseTo(left.height, 0);
      expect(right.width).toBeCloseTo(left.width, 0);
      expect(right.x - (left.x + left.width)).toBeCloseTo(8, 0);
    }
    expect(night.x).toBeCloseTo(morning.x, 0);
    expect(night.width).toBeCloseTo(morning.width, 0);
    expect(night.y).toBeGreaterThan(morning.y + morning.height);
  });

  test('檢查器本身抓得到被截斷的字（對照組，避免檢查形同虛設）', async ({ page }) => {
    await page.goto('/submit');
    await expect(MAIN_ROUTES.find((r) => r.path === '/submit')!.ready(page)).toBeVisible();
    await page.evaluate(() => {
      const one = document.createElement('div');
      one.textContent = '單行截斷探針：這一段字很長很長很長很長很長很長很長很長';
      one.style.cssText = 'width:80px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      const multi = document.createElement('div');
      multi.textContent = '多行截斷探針：這一段字很長很長很長很長很長很長很長很長很長很長很長很長很長很長很長很長';
      multi.style.cssText = 'width:80px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;';
      const fits = document.createElement('div');
      fits.textContent = '放得下';
      fits.style.cssText = 'width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      document.body.prepend(one, multi, fits);
    });
    const cut = await findTruncatedText(page);
    expect(cut.some((t) => t.includes('單行截斷探針'))).toBe(true);
    expect(cut.some((t) => t.includes('多行截斷探針'))).toBe(true);
    expect(cut.some((t) => t.includes('放得下'))).toBe(false);
  });

  test('檢查器本身抓得到跑出按鈕與區塊的字、斷開的數字、擠成一條的字、被擠掉的內容（對照組）', async ({ page }) => {
    await page.goto('/submit');
    await expect(MAIN_ROUTES.find((r) => r.path === '/submit')!.ready(page)).toBeVisible();
    expect(await visibleScrollRatio(page)).toBeGreaterThan(0.5);
    await page.evaluate(() => {
      document.body.innerHTML = `
        <div role="button" style="width:80px;font-size:40px">Google 探針</div>
        <div role="button" style="width:300px;font-size:16px">放得下的按鈕</div>
        <div style="height:40px;overflow-x:hidden;overflow-y:auto">
          <div style="display:flex"><i style="flex:none;width:30px"></i><div style="flex:none;width:100%">多出圖示的探針</div></div>
          <div style="display:flex"><i style="flex:none;width:30px"></i><div style="flex:1;min-width:0">有縮的那一段</div></div>
        </div>
        <div style="width:200px;overflow-x:auto"><div style="width:600px">可以左右捲的探針</div></div>
        <div style="width:60px;overflow-wrap:break-word;font:20px monospace">2026/12/28</div>
        <div style="width:100px;overflow-wrap:break-word;font:20px monospace">NT$4,500–6,000</div>
        <div style="width:60px;font-size:40px">黃昏市場探針</div>
        <div style="width:300px;font-size:40px">整行寬的說明探針</div>
        <div style="position:fixed;inset:0;display:flex;flex-direction:column">
          <div style="height:95vh;flex:none">固定的標題列</div>
          <div style="flex:1;min-height:0;overflow-y:auto"><div style="height:2000px">內容</div></div>
        </div>`;
    });
    const spilled = await findSpilledText(page);
    expect(spilled.some((t) => t.includes('Google 探針'))).toBe(true);
    expect(spilled.some((t) => t.includes('放得下的按鈕'))).toBe(false);
    // 上下捲動的區塊把超出去的字裁掉：整頁沒有變寬，findHorizontalOverflow 看不出來
    expect((await findHorizontalOverflow(page)).offenders.some((o) => JSON.stringify(o).includes('多出圖示的探針'))).toBe(false);
    expect(spilled.some((t) => t.includes('多出圖示的探針'))).toBe(true);
    expect(spilled.some((t) => t.includes('有縮的那一段'))).toBe(false);
    expect(spilled.some((t) => t.includes('可以左右捲的探針'))).toBe(false);
    // 日期斷在中間算；金額在「–」後面換行不算
    const broken = await findBrokenNumbers(page);
    expect(broken.some((t) => t.startsWith('2026/12/28'))).toBe(true);
    expect(broken.some((t) => t.includes('NT$4,500'))).toBe(false);
    const squeezed = await findSqueezedText(page);
    expect(squeezed.some((t) => t.includes('黃昏市場探針'))).toBe(true);
    expect(squeezed.some((t) => t.includes('整行寬的說明探針'))).toBe(false);
    expect(await visibleScrollRatio(page)).toBeLessThan(0.1);
  });
});
