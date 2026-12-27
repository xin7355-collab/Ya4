/**
 * 找攤位驗收（APP_SPEC §4.5）：定位、篩選狀態保留與重設、卡片攤費＝場地頁估算。
 *
 * - 送了幾次、送了什麼：示意資料模式沒有真的網路請求，用請求紀錄數資料層呼叫（一次＝正式版一個 find_venues RPC，
 *   參數對應由 Jest findShared 驗證）。
 * - 向瀏覽器要位置的次數：包一層 navigator.geolocation，數 getCurrentPosition／watchPosition
 *   （網頁版 expo-location 只有這兩個會跳出權限視窗；只查權限的 permissions.query 不算）。
 * - Playwright 的 Chromium 沒有給權限時，要位置一律被拒（等同使用者按「不允許」）；
 *   允許的情境用 permissions＋geolocation 設定一個臺中的位置。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { installRequestLog, loggedCalls } from './support/requestLog';
import { escapeRegExp } from './support/text';

const GEO_COUNTER_KEY = '__VENDORLIFE_GEO_CALLS_E2E__';

/** 臺中市政府附近；故意給 6 位小數：送出去的座標只能有 3 位（CLAUDE.md §6） */
const HERE = { latitude: 24.161917, longitude: 120.646816 };
const HERE_ROUNDED = { lng: 120.647, lat: 24.162 };

/** 場地頁攤位費方案的每營業日估算（「約 NT$192–249／營業日」「約 NT$350／營業日」） */
const ESTIMATE = /^約 NT\$([\d,]+)(?:–([\d,]+))?／營業日$/;

interface LoggedFindFilters {
  near: { lng: number; lat: number } | null;
  radiusKm: number | null;
}

async function installGeoCounter(page: Page) {
  await page.addInitScript((key) => {
    const w = window as unknown as Record<string, number>;
    w[key] = 0;
    const geo = navigator.geolocation;
    const getCurrent = geo.getCurrentPosition.bind(geo);
    const watch = geo.watchPosition.bind(geo);
    geo.getCurrentPosition = (...args: Parameters<Geolocation['getCurrentPosition']>) => {
      w[key] += 1;
      getCurrent(...args);
    };
    geo.watchPosition = (...args: Parameters<Geolocation['watchPosition']>) => {
      w[key] += 1;
      return watch(...args);
    };
  }, GEO_COUNTER_KEY);
}

async function geoCalls(page: Page): Promise<number> {
  return page.evaluate((key) => (window as unknown as Record<string, number>)[key] ?? -1, GEO_COUNTER_KEY);
}

/** 每次找攤位查詢送出的條件（資料層第一個參數＝正規化後的條件） */
async function findFilters(page: Page): Promise<LoggedFindFilters[]> {
  return (await loggedCalls(page, 'findVenues')).map((c) => c.args[0] as LoggedFindFilters);
}

function decimals(n: number): number {
  const s = String(n);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

/** 卡片地區後面的距離（「臺中市・北屯區・1.2 公里」「…・850 公尺」）換成公尺；沒有距離回 null */
function cardDistanceM(label: string): number | null {
  const m = label.match(/，臺中市・[^・，]+・([\d.]+) (公里|公尺)，/);
  if (!m) return null;
  return m[2] === '公里' ? Number(m[1]) * 1000 : Number(m[1]);
}

type TabName = '地圖' | '找攤位' | '收藏' | '我的';
const TAB_TITLE: Record<TabName, string> = { 地圖: '攤販人生', 找攤位: '找攤位', 收藏: '收藏', 我的: '我的' };

/**
 * 只認前景畫面：切走的分頁還掛在背景（React Navigation 網頁版加上 inert，使用者點不到、讀螢幕軟體也念不到），
 * 下層的堆疊頁被藏起來，但 Playwright 的 getByRole／getByText 照樣找得到（同 DemoBanner、ProfilePage 的說明）
 */
const foreground = (page: Page) => page.locator(':not([inert] *)');

/** 點底部分頁，等那一頁的標題真的到前景（只點不等的話，背景裡的舊畫面會讓後面的檢查「剛好通過」） */
async function switchTab(page: Page, name: TabName) {
  await page.getByRole('tab', { name, exact: true }).tap();
  await expect(page.getByRole('heading', { name: TAB_TITLE[name], exact: true }).and(foreground(page))).toBeVisible();
}

test.describe('拒絕定位（APP_SPEC §4.5）', () => {
  test('進來不跳權限視窗；按「使用我的位置」被拒 → 距離 chip 不出現、不照距離排、之後不再要位置；送出的查詢都沒有座標', async ({
    page,
    find,
  }) => {
    await installRequestLog(page);
    await installGeoCounter(page);
    await find.goto();

    await test.step('進入畫面：只查權限，不向瀏覽器要位置；沒有距離 chip、不照距離排', async () => {
      await expect(find.locateButton).toBeVisible();
      expect(await geoCalls(page)).toBe(0);
      await expect(find.filterChip('距離')).toHaveCount(0);
      await expect(find.status).toContainText('全台・能報名、有攤位費的優先');
    });

    await test.step('按「使用我的位置」→ 被拒：說明「未開啟定位，已隱藏距離篩選」，距離 chip 仍然沒有', async () => {
      await find.locateButton.tap();
      await expect(find.locationOffHint).toBeVisible();
      expect(await geoCalls(page)).toBe(1);
      await expect(find.locateButton).toHaveCount(0);
      await expect(find.filterChip('距離')).toHaveCount(0);
      await expect(find.status).toContainText('全台・能報名、有攤位費的優先');
    });

    await test.step('之後換條件、切到別的分頁再回來：不再向瀏覽器要位置', async () => {
      await find.chooseOption('星期', '週六');
      await find.waitForSettled();
      await switchTab(page, '收藏');
      await switchTab(page, '找攤位');
      await expect(find.locationOffHint).toBeVisible();
      await find.chooseOption('攤位費上限', 'NT$2,000 以內');
      await find.waitForSettled();
      expect(await geoCalls(page)).toBe(1);
    });

    await test.step('送出的每一次查詢都沒有座標、沒有距離', async () => {
      const sent = await findFilters(page);
      expect(sent.length).toBeGreaterThan(0);
      for (const f of sent) {
        expect(f.near).toBeNull();
        expect(f.radiusKm).toBeNull();
      }
    });

    await test.step('重新整理（＝重開 App）：一樣不會自己跳權限視窗', async () => {
      await page.reload();
      await expect(find.title).toBeVisible();
      await find.waitForSettled();
      expect(await geoCalls(page)).toBe(0);
      await expect(find.filterChip('距離')).toHaveCount(0);
    });
  });
});

test.describe('允許定位（APP_SPEC §4.5）', () => {
  test.use({ permissions: ['geolocation'], geolocation: HERE });

  test('已允許：距離 chip 出現、依距離排序；送出的座標只有小數 3 位；選 5 公里後每一筆都在 5 公里內', async ({
    page,
    find,
  }) => {
    await installRequestLog(page);
    await find.goto();

    await test.step('依距離排序，距離 chip 出現，不顯示「使用我的位置」', async () => {
      await expect(find.status).toContainText('依距離排序');
      await expect(find.filterChip('距離')).toHaveAccessibleName('距離，不限');
      await expect(find.locateButton).toHaveCount(0);
    });

    await test.step('卡片列出距離，由近到遠', async () => {
      const labels = await find.venueCardLabels();
      expect(labels.length).toBeGreaterThan(1);
      const distances = labels.map(cardDistanceM);
      for (const [i, d] of distances.entries()) expect(d, `卡片沒有距離：${labels[i]}`).not.toBeNull();
      const meters = distances as number[];
      expect(meters).toEqual([...meters].sort((a, b) => a - b));
    });

    await test.step('送出的座標：四捨五入到小數 3 位（精確位置不離開這支手機）', async () => {
      const withNear = (await findFilters(page)).filter((f) => f.near !== null);
      expect(withNear.length).toBeGreaterThan(0);
      for (const f of withNear) {
        expect(f.near).toEqual(HERE_ROUNDED);
        expect(decimals(f.near!.lng)).toBeLessThanOrEqual(3);
        expect(decimals(f.near!.lat)).toBeLessThanOrEqual(3);
      }
    });

    await test.step('選「5 公里內」：送出半徑 5、每一筆都在 5 公里內', async () => {
      const before = await find.resultCount();
      await find.chooseOption('距離', '5 公里內');
      await expect(find.filterChip('距離')).toHaveAccessibleName('距離，5 公里內，已選取');
      await expect(find.status).toContainText('5 公里內・依距離排序');
      const after = await find.resultCount();
      expect(after).toBeGreaterThan(0);
      expect(after).toBeLessThan(before);
      for (const label of await find.venueCardLabels()) {
        const d = cardDistanceM(label);
        expect(d, label).not.toBeNull();
        expect(d as number, label).toBeLessThanOrEqual(5000);
      }
      const last = (await findFilters(page)).at(-1);
      expect(last).toMatchObject({ near: HERE_ROUNDED, radiusKm: 5 });
    });
  });
});

test.describe('篩選狀態（APP_SPEC §4.5）', () => {
  test('切到別的分頁再回來：條件與結果都還在、不重查；重新整理（＝重開 App）：全部重設', async ({ page, find }) => {
    await installRequestLog(page);
    await find.goto();
    const all = await find.resultCount();

    await find.chooseOption('星期', '週六');
    await find.chooseOption('攤位費上限', 'NT$1,000 以內');
    await expect.poll(() => find.resultCount(), { message: '篩選後應該變少' }).toBeLessThan(all);
    const filtered = await find.resultCount();
    const callsBefore = (await loggedCalls(page, 'findVenues')).length;

    for (const other of ['地圖', '收藏', '我的'] as const) {
      await test.step(`切到「${other}」再回來`, async () => {
        await switchTab(page, other);
        await expect(find.title.and(foreground(page)), '找攤位應該退到背景').toHaveCount(0);
        await switchTab(page, '找攤位');
        await expect(find.filterChip('星期')).toHaveAccessibleName('星期，週六，已選取');
        await expect(find.filterChip('攤位費上限')).toHaveAccessibleName('攤位費上限，≤ NT$1,000／日，已選取');
        expect(await find.resultCount()).toBe(filtered);
      });
    }
    expect((await loggedCalls(page, 'findVenues')).length, '切分頁不應該重新查詢').toBe(callsBefore);

    await test.step('重新整理：條件重設成不限、筆數回到全部', async () => {
      await page.reload();
      await expect(find.title).toBeVisible();
      await expect(find.filterChip('星期')).toHaveAccessibleName('星期，不限');
      await expect(find.filterChip('攤位費上限')).toHaveAccessibleName('攤位費上限，不限');
      expect(await find.resultCount()).toBe(all);
    });
  });
});

test.describe('卡片攤費＝場地頁估算（APP_SPEC §4.5）', () => {
  test('每一張卡片的「每營業日約…」＝場地頁各方案估算的最低到最高；卡片沒有估算的，場地頁也沒有', async ({
    page,
    find,
    venue,
  }) => {
    test.setTimeout(120_000);
    // 示意資料一頁就放得下：畫面拉高，清單一次畫出全部卡片（清單是虛擬化的，矮畫面只畫看得到的幾張）。
    // 寬度沿用各專案的手機寬度：寫死 390 的話 320 那組其實也是在 390 寬跑，窄螢幕換行與截字就沒測到
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 390, height: 4000 });
    await find.goto();
    const count = await find.resultCount();
    const labels = await find.venueCardLabels();
    expect(labels, '每一張卡片都要畫出來（畫面不夠高時要調高）').toHaveLength(count);

    let compared = 0;
    for (const label of labels) {
      const name = label.split('，')[0];
      await test.step(name, async () => {
        const m = label.match(/每營業日約 (\d+)(?: 到 (\d+))? 元（估算）/);
        const card = m ? { min: Number(m[1]), max: Number(m[2] ?? m[1]) } : null;

        await page
          .getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}，`) })
          .and(foreground(page))
          .tap();
        await expect(venue.heading(name)).toBeVisible();
        await expect(venue.sectionHeading('攤位費')).toBeVisible();
        // 示意資料沒有「自某日起調整」的未來方案；有了的話卡片（只看現行方案）與這裡不能直接比
        await expect(page.getByText(/起調整$/).and(foreground(page)).filter({ visible: true })).toHaveCount(0);

        // 只數場地頁上看得到的：找攤位清單還掛在下層（被藏起來），卡片上也是同樣格式的「約 NT$…／營業日」，
        // 不排除的話會把十幾張卡片的估算一起算進來（第一次寫這個測試時就是這樣失敗的）
        const texts = await page
          .getByText(ESTIMATE)
          .and(foreground(page))
          .filter({ visible: true })
          .allTextContents();
        const plans = texts.map((t) => {
          const [, lo, hi] = t.match(ESTIMATE) as RegExpMatchArray;
          const n = (s: string) => Number(s.replace(/,/g, ''));
          return { min: n(lo), max: n(hi ?? lo) };
        });

        if (card === null) {
          expect(plans, `${name}：卡片沒有估算，場地頁也不該有`).toEqual([]);
        } else {
          expect(plans.length, `${name}：卡片有估算，場地頁至少要有一個方案的估算`).toBeGreaterThan(0);
          expect({ min: Math.min(...plans.map((p) => p.min)), max: Math.max(...plans.map((p) => p.max)) }).toEqual(card);
          compared += 1;
        }

        await page.goBack();
        await expect(find.title).toBeVisible();
        await find.waitForSettled();
      });
    }
    // 至少比到幾個有估算的（示意資料大部分場地都有），避免全部走「沒有估算」那條路也算通過
    expect(compared).toBeGreaterThanOrEqual(5);
  });
});
