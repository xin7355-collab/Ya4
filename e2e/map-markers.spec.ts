/**
 * 地圖標記與底部資訊卡（DESIGN §地圖頁：類別篩選、地點標記、底部資訊卡、地圖／清單切換；動畫尊重減少動態效果）。
 * 兩個裝置專案（390／320）都會跑；示意資料只有臺中市有場地（13 個；夜市 3 個、「其他」0 個）。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { startAppOfflineOnNextLoad } from './support/appLifecycle';
import { DAJIA_TEMPLE, EAST_DISTRICT, EAST_MARKET, DEMO_COUNTY } from './support/demo';
import { findHorizontalOverflow } from './support/layout';
import { installRequestLog, loggedCalls } from './support/requestLog';
import { patchCachedCountyCountsOnNextLoad, readQueryCache } from './support/storage';

/** 地圖標記名稱（aria-label）清單 */
async function markerNames(page: Page): Promise<string[]> {
  return page
    .getByTestId('taiwan-map')
    .getByRole('button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
}

test.describe('首頁：縣市標記與摘要卡', () => {
  test('時段篩選改變標記：全部 13 個寫「台中 13」；夜市 3 個只寫名稱；「其他」沒有標記；回到全部恢復', async ({ page, home }) => {
    await home.goto();
    await expect(home.mapMarkers).toHaveCount(1);
    expect(await markerNames(page)).toEqual([`${DEMO_COUNTY.name}，13 個場地`]);
    await expect(home.marker(DEMO_COUNTY.name)).toHaveText(`${DEMO_COUNTY.mapLabel} 13`);

    await test.step('夜市：標記還在，但件數不足 10 不顯示數字、名稱不唸數字', async () => {
      await home.categoryChip('夜市').tap();
      await expect.poll(() => markerNames(page)).toEqual([`${DEMO_COUNTY.name}，夜市`]);
      await expect(home.marker(DEMO_COUNTY.name)).toHaveText(DEMO_COUNTY.mapLabel);
      await expect(home.modeCaption).toHaveText('地圖標記：有收錄「夜市」的縣市，點標記看摘要');
    });

    await test.step('「其他」：沒有任何縣市有，標記消失並說明', async () => {
      await home.categoryChip('其他').tap();
      await expect(home.mapMarkers).toHaveCount(0);
      await expect(home.modeCaption).toHaveText('目前沒有縣市有「其他」的資料');
    });

    await test.step('全部時段：恢復', async () => {
      await home.categoryChip('全部時段').tap();
      await expect.poll(() => markerNames(page)).toEqual([`${DEMO_COUNTY.name}，13 個場地`]);
    });
  });

  test('點臺中標記 → 底部摘要卡（焦點移到標題、各時段件數、前 3 個場地）→ 關閉後焦點回到標記 →「看臺中市」進縣市頁', async ({
    page,
    home,
    county,
  }) => {
    await home.goto();
    const marker = home.marker(DEMO_COUNTY.name);
    await marker.tap();

    await expect(home.bottomCard).toBeVisible();
    const heading = home.cardHeading();
    await expect(heading).toHaveAccessibleName(`${DEMO_COUNTY.name}，全部時段`);
    await expect(heading).toBeFocused();
    await expect(marker).toHaveAttribute('aria-selected', 'true');
    await expect(home.bottomCard.getByLabel(/^夜市 3 個場地/)).toBeVisible();
    await expect(home.bottomCard.getByRole('button', { name: /^【示意】/ })).toHaveCount(3);
    await expect(home.bottomCard.getByText('資訊僅供參考，擺攤前請向主管機關或管理單位確認。', { exact: false })).toBeVisible();
    // 整張卡片都在視窗內（320 寬也不溢出）
    const report = await findHorizontalOverflow(page);
    expect(report.offenders).toEqual([]);

    await test.step('關閉：卡片消失、焦點回到標記', async () => {
      await home.closeCardButton.tap();
      await expect(home.bottomCard).toHaveCount(0);
      await expect(marker).toBeFocused();
    });

    await test.step('抓取條往下拖曳也能關閉（拖不到 80pt 會彈回）', async () => {
      await marker.tap();
      await expect(home.bottomCard).toBeVisible();
      // 等滑入動畫停了才量拖曳起點（原因見 cardHeadingRestingBox）
      const rest = await home.cardHeadingRestingBox();
      const x = rest.x + 20;
      const y = rest.y + rest.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 30, { steps: 5 });
      // 卡片跟著手指往下：確定抓到的是抓取條＋標題列（起點落在內容區時，原本這一步拖了沒反應也照樣通過）
      await expect.poll(() => home.cardHeadingY()).toBeGreaterThan(rest.y + 10);
      await page.mouse.up();
      await expect(home.bottomCard).toBeVisible();
      // 拖不到 80pt：彈回原位，再開始下一次拖曳
      await expect.poll(() => home.cardHeadingY()).toBeCloseTo(rest.y, 0);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 160, { steps: 10 });
      await page.mouse.up();
      await expect(home.bottomCard).toHaveCount(0);
    });

    await test.step('網頁版按 Esc 也能關閉', async () => {
      await marker.tap();
      await expect(home.bottomCard).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(home.bottomCard).toHaveCount(0);
    });

    await test.step('「看臺中市」→ 縣市頁', async () => {
      await marker.tap();
      await home.bottomCard.getByRole('button', { name: `看${DEMO_COUNTY.name}`, exact: true }).tap();
      await expect(page).toHaveURL(new RegExp(`/county/${DEMO_COUNTY.code}$`));
      await county.expectLoaded(DEMO_COUNTY.name);
    });
  });

  test('篩選「夜市」時打開摘要卡：只列夜市；「看臺中市」帶著篩選進縣市頁', async ({ page, home }) => {
    await home.goto();
    await home.categoryChip('夜市').tap();
    await home.marker(DEMO_COUNTY.name).tap();
    await expect(home.cardHeading()).toHaveAccessibleName(`${DEMO_COUNTY.name}，只看「夜市」`);
    const rows = home.bottomCard.getByRole('button', { name: /^【示意】/ });
    await expect(rows).toHaveCount(3);
    for (const name of await rows.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))) {
      expect(name).toContain('夜市');
    }
    await home.bottomCard.getByRole('button', { name: `看${DEMO_COUNTY.name}`, exact: true }).tap();
    await expect(page).toHaveURL(new RegExp(`/county/${DEMO_COUNTY.code}\\?session=night_market$`));
    // 縣市頁的時段 chip 與分類磚同一個狀態
    await expect(page.getByRole('button', { name: /^夜市，\d+ 個場地，已篩選$/ })).toBeVisible();
  });

  test('摘要卡裡的場地 → 場地頁', async ({ page, home, venue }) => {
    await home.goto();
    await home.marker(DEMO_COUNTY.name).tap();
    const first = home.bottomCard.getByRole('button', { name: /^【示意】/ }).first();
    const label = (await first.getAttribute('aria-label')) ?? '';
    const name = label.split('，')[0];
    await first.tap();
    await expect(page).toHaveURL(/\/venue\/[0-9a-f-]{36}$/);
    await expect(venue.heading(name)).toBeVisible();
  });

  test('地圖／清單切換：清單依縣市、鄉鎮市區分組，篩選「夜市」只剩夜市', async ({ page, home }) => {
    await home.goto();
    await home.listModeTab.tap();
    await expect(home.listModeTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: DEMO_COUNTY.name, exact: true })).toBeVisible();
    await expect(page.getByText(EAST_DISTRICT.name, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: new RegExp(`^${EAST_MARKET.name.replace(/[【】]/g, '.')}`) })).toBeVisible();
    await expect(page.getByText(/^已顯示 13 筆/)).toBeVisible();

    await home.categoryChip('夜市').tap();
    await expect(page.getByText(/^已顯示 3 筆/)).toBeVisible();
    const cards = page.getByRole('button', { name: /^【示意】/ });
    for (const name of await cards.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))) {
      expect(name).toContain('夜市');
    }

    await home.mapModeTab.tap();
    await expect(home.taiwanMap).toBeVisible();
    await expect.poll(() => markerNames(page)).toEqual([`${DEMO_COUNTY.name}，夜市`]);
  });

  // 以前每個有資料的縣市各查一次：全國開放後選一次時段 44 個請求、點一次標記 45 個，摘要卡要等前面的都回來才有場地。
  // 示意資料只有一個縣市，畫面上看不出來，所以數請求
  test('選時段不送請求；點縣市標記只送 1 個（前 3 個場地）', async ({ page, home }) => {
    await installRequestLog(page);
    await home.goto();
    await expect(home.mapMarkers).toHaveCount(1);
    // 縣市件數、搜尋列下面的「招商中 N 處」
    const opened = ['countsByCounty', 'findVenues'];
    await expect(home.recruitingShortcut).toHaveAccessibleName(/^招商中 /);
    expect((await loggedCalls(page)).map((c) => c.method).sort()).toEqual(opened);

    for (const label of ['早市', '黃昏市場', '夜市']) {
      await home.categoryChip(label).tap();
      await expect(home.modeCaption).toHaveText(`地圖標記：有收錄「${label}」的縣市，點標記看摘要`);
      await expect.poll(() => markerNames(page)).toEqual([`${DEMO_COUNTY.name}，${label}`]);
    }
    await home.categoryChip('全部時段').tap();
    await expect.poll(() => markerNames(page)).toEqual([`${DEMO_COUNTY.name}，13 個場地`]);
    expect(await loggedCalls(page)).toHaveLength(opened.length);

    await home.marker(DEMO_COUNTY.name).tap();
    // 各時段件數打開就有，不用等
    await expect(home.bottomCard.getByLabel(/^夜市 3 個場地/)).toBeVisible();
    await expect(home.bottomCard.getByRole('button', { name: /^【示意】/ })).toHaveCount(3);
    expect((await loggedCalls(page)).slice(opened.length).map((c) => c.method)).toEqual(['findVenues']);
  });

  test('第一次打開、件數還在讀：寫「載入中」，不寫「場地數未取得」（那是讀不到才說的）；件數回來就換掉', async ({ page, home }) => {
    await installRequestLog(page, { delayMs: { countsByCounty: 1500 } });
    await home.goto();
    await expect(home.modeCaption).toHaveText('地圖標記載入中…');
    await expect(home.mapMarkers).toHaveCount(0);
    await expect(home.modeCaption).toHaveText('地圖標記：有收錄場地的縣市，點標記看摘要');
    await expect(home.mapMarkers).toHaveCount(1);
  });

  test('手機裡是舊版 App 存的件數（沒有各時段）→ 有網路就馬上重抓、選「夜市」照常；離線時說「場地數未取得」，不說沒有', async ({
    page,
    home,
  }) => {
    await installRequestLog(page);
    await home.goto();
    await expect(home.mapMarkers).toHaveCount(1);
    await expect.poll(() => readQueryCache(page)).toContain('"sessionCounts"');

    await test.step('對照組：新版存的件數，馬上重開不重抓', async () => {
      await page.reload();
      await expect(home.mapMarkers).toHaveCount(1);
      await home.categoryChip('夜市').tap();
      await expect.poll(() => markerNames(page)).toEqual([`${DEMO_COUNTY.name}，夜市`]);
      expect(await loggedCalls(page, 'countsByCounty')).toHaveLength(0);
    });

    await patchCachedCountyCountsOnNextLoad(page, { sessionCounts: undefined });
    await test.step('有網路：不等 5 分鐘就重抓，選「夜市」有標記', async () => {
      await page.reload();
      await home.categoryChip('夜市').tap();
      await expect.poll(() => markerNames(page)).toEqual([`${DEMO_COUNTY.name}，夜市`]);
      expect(await loggedCalls(page, 'countsByCounty')).toHaveLength(1);
    });

    await startAppOfflineOnNextLoad(page);
    await test.step('離線：全部時段照舊有標記；選「夜市」不知道，不說「沒有」；摘要卡不寫各時段件數', async () => {
      await page.reload();
      await expect(home.marker(DEMO_COUNTY.name)).toHaveText(`${DEMO_COUNTY.mapLabel} 13`);
      await home.categoryChip('夜市').tap();
      await expect(home.modeCaption).toHaveText('地圖標記：場地數未取得，地圖仍可點選縣市');
      await expect(home.mapMarkers).toHaveCount(0);
      await expect(page.getByText(/目前沒有/)).toHaveCount(0);

      await home.categoryChip('全部時段').tap();
      await home.marker(DEMO_COUNTY.name).tap();
      await expect(home.bottomCard).toBeVisible();
      await expect(home.bottomCard.getByLabel(/個場地/)).toHaveCount(0);
    });
  });

  test.describe('附近', () => {
    test.use({ geolocation: { longitude: 120.6982, latitude: 24.1381 }, permissions: ['geolocation'] });

    test('「附近」的結果出現在同一張底部卡，不離開首頁；點場地進場地頁', async ({ page, home }) => {
      await home.goto();
      await page.getByRole('button', { name: '附近', exact: true }).tap();
      await expect(home.cardHeading()).toHaveAccessibleName('附近的場地，目前位置 10 公里內');
      const row = home.bottomCard.getByRole('button', { name: new RegExp(`^${EAST_MARKET.name.replace(/[【】]/g, '.')}，距離約`) });
      await expect(row).toBeVisible();
      await expect(page).toHaveURL(/\/$/);
      await row.tap();
      await expect(page).toHaveURL(new RegExp(`/venue/${EAST_MARKET.id}$`));
    });
  });
});

test.describe('縣市頁：場地標記與摘要卡', () => {
  test(`/county/${DEMO_COUNTY.code}：地圖上有場地標記（單一場地或群聚，都是 ≥ 44pt 的按鈕）`, async ({ county }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await expect(county.mapMarkers.first()).toBeVisible();
    const measure = () =>
      county.mapMarkers.evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          return { w: r.width, h: r.height, label: e.getAttribute('aria-label') ?? '' };
        }),
      );
    // 標記出現時有約 240ms 的彈出動畫（縮放），等動畫結束再量最終的觸控目標大小
    await expect.poll(async () => Math.min(...(await measure()).flatMap((b) => [b.w, b.h]))).toBeGreaterThanOrEqual(44);
    const boxes = await measure();
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) {
      expect(b.w, b.label).toBeGreaterThanOrEqual(44);
      expect(b.h, b.label).toBeGreaterThanOrEqual(44);
    }
    // 群聚的數字加上單一場地 ＝ 13 個場地都有畫到
    const total = boxes.reduce((n, b) => n + (Number(/^這一帶有 (\d+) 個場地/.exec(b.label)?.[1]) || 1), 0);
    expect(total).toBe(13);
  });

  test('點場地標記（必要時先點群聚放大）→ 摘要卡：營業時間、攤位費、合法性、可信度 →「查看詳情」進場地頁', async ({
    page,
    county,
    venue,
  }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await county.openVenueMarker(DAJIA_TEMPLE.name);

    const card = county.bottomCard;
    await expect(card).toBeVisible();
    const heading = card.getByRole('heading').first();
    await expect(heading).toHaveAccessibleName(`${DAJIA_TEMPLE.name}，${DEMO_COUNTY.name}・${DAJIA_TEMPLE.district.name}`);
    await expect(heading).toBeFocused();
    await expect(card.getByLabel(/^廟會，農曆每月初一、十五・\d{2}:\d{2}–/)).toBeVisible();
    await expect(card.getByText(DAJIA_TEMPLE.rawRent, { exact: true })).toBeVisible();
    await expect(card.getByText('無法換算每營業日', { exact: true })).toBeVisible();
    await expect(card.getByLabel(/^合法性(：|未查證)/)).toBeVisible();
    await expect(card.getByLabel(/^可信度：(官方確認|近期確認|待驗證|資料可能過時)，\d{4} 年 \d{1,2} 月 \d{1,2} 日確認/)).toBeVisible();
    await expect(card.getByText(/^資訊僅供參考，擺攤前請向主管機關或管理單位確認。/)).toBeVisible();
    const report = await findHorizontalOverflow(page);
    expect(report.offenders, `超出 ${report.viewportWidth}px 視窗的元素`).toEqual([]);

    await card.getByRole('button', { name: '查看詳情', exact: true }).tap();
    await expect(page).toHaveURL(new RegExp(`/venue/${DAJIA_TEMPLE.id}$`));
    await expect(venue.heading(DAJIA_TEMPLE.name)).toBeVisible();
  });

  test('同一帶分不開的場地：群聚 → 放大 → 放到最大仍分不開時，摘要卡列出清單 → 選一個看摘要', async ({ page, county }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    const steps = await county.openVenueMarker(EAST_MARKET.name);
    // 全縣市圖上東區一帶一定是群聚；東區公有零售市場與東區假日農夫市集相距約 350 公尺，放到最大仍分不開 → 從清單選
    expect(steps[0]).toBe('cluster');
    expect(steps[steps.length - 1]).toBe('list');
    await expect(county.resetZoomButton).toBeVisible();
    await expect(county.bottomCard.getByRole('heading').first()).toHaveAccessibleName(new RegExp(`^${EAST_MARKET.name.replace(/[【】]/g, '.')}，`));
    await expect(county.bottomCard.getByLabel(/^早市，/)).toBeVisible();
    await expect(county.bottomCard.getByLabel(/^黃昏市場，/)).toBeVisible();

    await test.step('看全縣市：回到全圖，標記重新群聚', async () => {
      await county.resetZoomButton.tap();
      await expect(county.resetZoomButton).toHaveCount(0);
      await expect(county.clusterMarkers.first()).toBeVisible();
    });
    expect(page.url()).toMatch(new RegExp(`/county/${DEMO_COUNTY.code}$`));
  });

  test('時段 chip 與分類磚同步；換分類時標記跟著換', async ({ page, county }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await page.getByRole('button', { name: '夜市', exact: true }).tap();
    await expect(page.getByRole('button', { name: /^夜市，\d+ 個場地，已篩選$/ })).toBeVisible();
    await expect(page.getByText(/^地圖上有 3 個場地/)).toBeVisible();
    const labels = await county.mapMarkers.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    const total = labels.reduce((n, l) => n + (Number(/^這一帶有 (\d+) 個場地/.exec(l)?.[1]) || 1), 0);
    expect(total).toBe(3);
    for (const l of labels.filter((x) => !x.startsWith('這一帶'))) expect(l).toMatch(/夜市/);

    // 點分類磚取消 → chip 也回到「全部時段」
    await page.getByRole('button', { name: /^夜市，\d+ 個場地，已篩選$/ }).tap();
    await expect(page.getByText(/^地圖上有 13 個場地/)).toBeVisible();
  });
});

/**
 * 在瀏覽器裡等某個元素出現，之後連續取樣 frames 個畫格的透明度與 transform（不等動畫結束，抓得到動畫中間的狀態）。
 * 回傳最小透明度、是否出現過非單位矩陣的 transform。
 */
function sampleAppearance(
  page: Page,
  selector: string,
  opts: { frames?: number; parent?: boolean } = {},
): Promise<{ minOpacity: number; transformed: boolean }> {
  const frames = opts.frames ?? 12;
  const parent = opts.parent ?? false;
  return page.evaluate(
    ({ selector, frames, parent }) =>
      new Promise<{ minOpacity: number; transformed: boolean }>((resolve) => {
        let minOpacity = 1;
        let transformed = false;
        let seen = 0;
        const deadline = performance.now() + 10_000;
        const tick = () => {
          const found = document.querySelector(selector);
          const el = parent ? found?.parentElement : found;
          if (el) {
            const cs = getComputedStyle(el);
            minOpacity = Math.min(minOpacity, Number(cs.opacity));
            if (cs.transform !== 'none' && cs.transform !== 'matrix(1, 0, 0, 1, 0, 0)') transformed = true;
            seen += 1;
          }
          if (seen >= frames || performance.now() > deadline) resolve({ minOpacity, transformed });
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { selector, frames, parent },
  );
}

const CARD = '[data-testid="map-bottom-card"]';
/** 縣市圖上第一個標記（按鈕）；彈出動畫的縮放與淡入在它的外層（Animated.View），取樣時量 parent */
const FIRST_COUNTY_MARKER = '[data-testid="county-map"] [role="button"]';

test.describe('動畫與減少動態效果', () => {
  test('對照組（一般設定）：摘要卡有滑入、標記有彈出——下一個測試的「沒有動畫」才有意義', async ({ page, home }) => {
    await home.goto();
    const sampling = sampleAppearance(page, CARD);
    await home.marker(DEMO_COUNTY.name).tap();
    const card = await sampling;
    expect(card.minOpacity).toBeLessThan(1);
    expect(card.transformed).toBe(true);

    // 用 App 內導覽（不重新載入頁面），取樣腳本才不會因為換頁而中斷
    const markers = sampleAppearance(page, FIRST_COUNTY_MARKER, { parent: true });
    await home.bottomCard.getByRole('button', { name: `看${DEMO_COUNTY.name}`, exact: true }).tap();
    const slot = await markers;
    expect(slot.minOpacity).toBeLessThan(1);
    expect(slot.transformed).toBe(true);
  });

  test('開啟「減少動態效果」：標記與摘要卡直接出現（不位移、不縮放、不淡入），功能照常', async ({ page, home, county }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await home.goto();
    const sampling = sampleAppearance(page, CARD);
    const marker = home.marker(DEMO_COUNTY.name);
    await marker.tap();
    const card = await sampling;
    expect(card).toEqual({ minOpacity: 1, transformed: false });
    await expect(home.cardHeading()).toBeFocused();

    const markers = sampleAppearance(page, FIRST_COUNTY_MARKER, { parent: true });
    await home.bottomCard.getByRole('button', { name: `看${DEMO_COUNTY.name}`, exact: true }).tap();
    expect(await markers).toEqual({ minOpacity: 1, transformed: false });
    await county.expectLoaded(DEMO_COUNTY.name);
    await county.openVenueMarker(DAJIA_TEMPLE.name);
    await expect(county.bottomCard.getByRole('heading').first()).toBeFocused();
  });
});
