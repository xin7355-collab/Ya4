/**
 * 首頁地圖驗收（APP_SPEC §4.1、DESIGN §6.1）：兩個裝置專案（390／320）都跑。
 * - 名稱：畫出來的每個縣市／區名稱，每一個字點下去都進那個縣市／區
 *   （以前「新北」的中心落在臺北市、「嘉義縣」整個壓在嘉義市上、縣市圖的「大甲區」落在大安區）
 * - 小縣市：嘉義市、新竹市、基隆市、澎湖縣在代表點周圍 20pt 內、離自己代表點較近的地方都點得到
 *   （以前 320pt 寬時基隆市只有 8pt）；金門、馬祖點插圖框
 * - 名稱看得清楚：每個縣市名稱先畫一圈對比色再畫字（澎湖的島比字小，字有一半落在海上），淺色與深色都測
 * - 縣市 chip：22 個、每個 ≥ 44pt、VoiceOver 名稱、沒資料的顯示「建置中」（有資料的不是「已選取」由 Jest 守）
 * - 出處標示、減少動態效果、離線又沒有快取（件數查不到不說「沒有」，地圖照常可點）
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { MAP_ATTRIBUTION_SHORT } from '../src/constants/attribution';
import { expect, test } from './fixtures';
import { contrastRatio, type Rgb } from './support/color';
import { DAJIA_TEMPLE, DEMO_COUNTY } from './support/demo';
import { patchCachedCountyCountsOnNextLoad, readQueryCache } from './support/storage';

interface CountyAsset {
  code: string;
  name: string;
  shortName: string;
  inset: string | null;
  labelPoint: [number, number];
}
interface InsetAsset {
  id: string;
  label: string;
  countyCode: string;
}
const readJson = <T>(...p: string[]): T => JSON.parse(readFileSync(path.resolve(__dirname, '..', ...p), 'utf8')) as T;
const taiwan = readJson<{ counties: CountyAsset[]; insets: InsetAsset[] }>('assets', 'maps', 'taiwan.json');
const taichung = readJson<{ districts: { code: string; name: string }[] }>('assets', 'maps', 'counties', `${DEMO_COUNTY.code}.json`);

const COUNTY_BY_SHORT: Record<string, string> = Object.fromEntries(taiwan.counties.map((c) => [c.shortName, c.name]));
const countyByName = (name: string) => taiwan.counties.find((c) => c.name === name) as CountyAsset;
/** 本島的小縣市（DESIGN §6.1 SMALL_COUNTY_CODES 去掉在插圖框的金門、馬祖） */
const SMALL_MAIN = ['嘉義市', '新竹市', '基隆市', '澎湖縣'];
/** 取樣半徑（pt）：比 22pt 小一點，避開多邊形近似圓的誤差 */
const PROBE_RADIUS = 20;

interface CharTarget {
  label: string;
  index: number;
  /** 那個字的中心點下去，最上層元素（或它的祖先）的 aria-label；落在按鈕（標記）上記 (button) */
  hit: string;
}

/**
 * 地圖上每個名稱的每一個字的中心，點下去會落在哪個元素（elementFromPoint）。
 * 名稱本身不接點擊（pointer-events: none），所以落點是名稱底下最上層的點擊範圍——就是真人點下去的地方。
 */
function labelCharTargets(page: Page, testId: string, labels: readonly string[]): Promise<CharTarget[]> {
  return page.getByTestId(testId).evaluate((root, labels) => {
    // 按鈕（地圖上的標記）先認：標記的名稱也是「縣市名，…」，不能跟縣市色塊的名稱混在一起
    const targetName = (x: number, y: number): string => {
      let el = document.elementFromPoint(x, y);
      while (el) {
        if (el.getAttribute('role') === 'button') return '(button)';
        const name = el.getAttribute('aria-label');
        if (name) return name;
        el = el.parentElement;
      }
      return '(none)';
    };
    const out: CharTarget[] = [];
    const seen = new Set<string>();
    for (const t of Array.from(root.querySelectorAll('svg text'))) {
      const label = t.textContent ?? '';
      // 縣市圖的名稱有光暈與本體兩層（同樣的字）：每個名稱量一次
      if (!labels.includes(label) || seen.has(label)) continue;
      seen.add(label);
      t.scrollIntoView({ block: 'center', inline: 'center' });
      const r = t.getBoundingClientRect();
      for (let i = 0; i < label.length; i += 1) {
        out.push({ label, index: i, hit: targetName(r.left + (r.width * (i + 0.5)) / label.length, r.top + r.height / 2) });
      }
    }
    return out;
  }, labels);
}

interface SmallCountyProbe {
  name: string;
  /** 代表點本身點下去落在哪 */
  center: string;
  /** 代表點周圍 PROBE_RADIUS 的取樣點（只取「離自己代表點比離別人近 2pt 以上」、不在名稱框或按鈕上、在地圖內的） */
  samples: { x: number; y: number; hit: string }[];
}

/**
 * 本島小縣市的放大點擊區：用地圖資產的代表點換算成畫面座標（SVG 的 getScreenCTM），在周圍取樣。
 * 每個縣市先捲到畫面中間再量，所以回傳的座標只對「最後量的那個」仍然有效——要點的話只量那一個。
 */
function probeSmallCounties(page: Page, names: readonly string[] = SMALL_MAIN): Promise<SmallCountyProbe[]> {
  const main = taiwan.counties.filter((c) => c.inset === null);
  return page.getByTestId('taiwan-map').evaluate(
    (root, { main, small, radius }) => {
      const targetName = (x: number, y: number): string => {
        let el = document.elementFromPoint(x, y);
        while (el) {
          const name = el.getAttribute('aria-label');
          if (name) return name;
          el = el.parentElement;
        }
        return '(none)';
      };
      const svg = root.querySelector('svg') as SVGSVGElement;
      const out: SmallCountyProbe[] = [];
      for (const name of small) {
        (root.querySelector(`path[aria-label="${name}"]`) as Element).scrollIntoView({ block: 'center', inline: 'center' });
        const ctm = svg.getScreenCTM() as DOMMatrix;
        const toScreen = ([x, y]: [number, number]) => new DOMPoint(x, y).matrixTransform(ctm);
        const own = toScreen((main.find((c) => c.name === name) as { labelPoint: [number, number] }).labelPoint);
        const others = main.filter((c) => c.name !== name).map((c) => toScreen(c.labelPoint));
        // 名稱的點擊範圍（rect）與地圖上的按鈕（縣市標記）在最上層：那些地方本來就該進名稱的縣市或開標記。
        // 邊上 2pt 也略過：命中判斷的座標會取整，剛好在邊上的點兩邊都可能
        const EDGE = 2;
        const blockers = Array.from(root.querySelectorAll('rect[aria-label], [role="button"]')).map((e) => e.getBoundingClientRect());
        const mapRect = root.getBoundingClientRect();
        const samples: SmallCountyProbe['samples'] = [];
        for (let k = 0; k < 72; k += 1) {
          const a = (k * Math.PI) / 36;
          const x = own.x + radius * Math.cos(a);
          const y = own.y + radius * Math.sin(a);
          const nearestOther = Math.min(...others.map((o) => Math.hypot(x - o.x, y - o.y)));
          const blocked = blockers.some((r) => x >= r.left - EDGE && x <= r.right + EDGE && y >= r.top - EDGE && y <= r.bottom + EDGE);
          const inMap = x > mapRect.left && x < mapRect.right && y > mapRect.top && y < mapRect.bottom;
          if (nearestOther - radius < 2 || blocked || !inMap) continue;
          samples.push({ x, y, hit: targetName(x, y) });
        }
        out.push({ name, center: targetName(own.x, own.y), samples });
      }
      return out;
    },
    { main, small: names, radius: PROBE_RADIUS },
  );
}

/** 代表點的畫面座標（捲到畫面中間之後） */
function screenPointOf(page: Page, county: CountyAsset): Promise<{ x: number; y: number }> {
  return page.getByTestId('taiwan-map').evaluate(
    (root, { name, point }) => {
      (root.querySelector(`path[aria-label="${name}"]`) as Element).scrollIntoView({ block: 'center', inline: 'center' });
      const p = new DOMPoint(point[0], point[1]).matrixTransform((root.querySelector('svg') as SVGSVGElement).getScreenCTM() as DOMMatrix);
      return { x: p.x, y: p.y };
    },
    { name: county.name, point: county.labelPoint },
  );
}

/**
 * 等地圖上的標記載入、彈出動畫（0.6→1.08→1 倍，約 0.24 秒）結束再量：縮放中的觸控範圍大小不對。
 * 縮放在按鈕外層（Animated.View）；看縮放是不是 1，不看寬度——縣市標記依字數有寬有窄，不一定是 44pt。
 * 標記是非同步載入的：縣市圖的區名被標記蓋到就不畫，全台圖的標記蓋住小縣市點擊區的一角——
 * 標記出現前後量到的名稱與點擊範圍不一樣。
 */
async function waitForSettledMarkers(markers: Locator) {
  await expect(markers.first()).toBeVisible();
  await expect
    .poll(() =>
      markers.evaluateAll(
        (els) =>
          els.length > 0 &&
          els.every((e) => ['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle(e.parentElement as Element).transform)),
      ),
    )
    .toBe(true);
}

/** 監看「點縣市」的高亮放大圖層有沒有出現過（App 內導覽不換頁，監看會一直有效） */
async function watchPressHighlight(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __pressHighlightSeen?: boolean };
    w.__pressHighlightSeen = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="county-press-highlight"]')) w.__pressHighlightSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const pressHighlightSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pressHighlightSeen?: boolean }).__pressHighlightSeen === true);

test.describe('首頁地圖：點到哪裡就進哪裡', () => {
  test('畫出來的每個縣市名稱，每一個字點下去都進那個縣市（不會落到隔壁、也不會點到標記）', async ({ page, home }) => {
    await home.goto();
    await waitForSettledMarkers(home.mapMarkers);
    const targets = await labelCharTargets(page, 'taiwan-map', Object.keys(COUNTY_BY_SHORT));
    const labels = new Set(targets.map((t) => t.label));
    // 名稱放得下、也沒有標記的縣市（小縣市、插圖框裡的金門與馬祖不放）：至少 15 個；台北、新北、嘉義縣一定在。
    // 有標記的臺中市名稱寫在泡泡裡，地圖上不再畫一次
    expect(labels.size).toBeGreaterThanOrEqual(15);
    for (const must of ['台北', '新北', '嘉義縣']) expect(labels).toContain(must);
    expect(labels).not.toContain(DEMO_COUNTY.mapLabel);
    await expect(home.marker(DEMO_COUNTY.name)).toHaveText(`${DEMO_COUNTY.mapLabel} 13`);
    const wrong = targets.filter((t) => t.hit !== COUNTY_BY_SHORT[t.label]);
    expect(wrong).toEqual([]);
  });

  test('名稱跨過邊界時照樣進對的縣市：點「新北」左右兩端、「嘉義縣」的第一個字', async ({ page, home }) => {
    await home.goto();
    const cases: { label: string; at: 'first' | 'last'; code: string }[] = [
      { label: '新北', at: 'first', code: '65000' },
      { label: '新北', at: 'last', code: '65000' },
      { label: '嘉義縣', at: 'first', code: '10010' },
    ];
    for (const c of cases) {
      await test.step(`「${c.label}」的${c.at === 'first' ? '第一個' : '最後一個'}字 → /county/${c.code}`, async () => {
        const text = home.taiwanMap.getByText(c.label, { exact: true }).last();
        await text.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
        const box = await text.boundingBox();
        if (!box) throw new Error(`地圖上找不到「${c.label}」`);
        const charW = box.width / c.label.length;
        const x = c.at === 'first' ? box.x + charW / 2 : box.x + box.width - charW / 2;
        await page.touchscreen.tap(x, box.y + box.height / 2);
        await expect(page).toHaveURL(new RegExp(`/county/${c.code}$`));
        await page.goBack();
        await expect(home.title).toBeVisible();
      });
    }
  });

  test('本島小縣市：代表點與周圍 20pt 內（離自己代表點較近的地方）都進那個縣市', async ({ page, home }) => {
    await home.goto();
    await waitForSettledMarkers(home.mapMarkers);
    const probes = await probeSmallCounties(page);
    expect(probes.map((p) => p.name)).toEqual(SMALL_MAIN);
    for (const p of probes) {
      expect([p.name, p.center]).toEqual([p.name, p.name]);
      // 20pt 外圈至少有幾個點是自己的（嘉義市被嘉義縣、雲林縣、臺南市的代表點切掉最多：320pt 寬時約剩 1/5 圈）
      expect([p.name, p.samples.length >= 3]).toEqual([p.name, true]);
      expect(p.samples.filter((s) => s.hit !== p.name)).toEqual([]);
    }
  });

  test('APP_SPEC §4.1：連江縣、金門縣、嘉義市、新竹市在地圖上一次點中（再加 20pt 外圍的基隆市）', async ({ page, home }) => {
    await home.goto();
    await waitForSettledMarkers(home.mapMarkers);
    for (const name of ['嘉義市', '新竹市']) {
      await test.step(`${name}：點代表點`, async () => {
        const c = countyByName(name);
        const p = await screenPointOf(page, c);
        await page.touchscreen.tap(p.x, p.y);
        await expect(page).toHaveURL(new RegExp(`/county/${c.code}$`));
        await page.goBack();
        await expect(home.title).toBeVisible();
      });
    }
    await test.step('基隆市：點代表點外 20pt（以前 320pt 寬時點擊區半徑只有 8pt）', async () => {
      const [probe] = await probeSmallCounties(page, ['基隆市']);
      const s = probe?.samples[0];
      if (!s) throw new Error('基隆市沒有可點的取樣點');
      await page.touchscreen.tap(s.x, s.y);
      await expect(page).toHaveURL(/\/county\/10017$/);
      await page.goBack();
      await expect(home.title).toBeVisible();
    });
    for (const inset of taiwan.insets) {
      await test.step(`插圖框「${inset.label}」→ /county/${inset.countyCode}`, async () => {
        const frame = home.taiwanMap.locator(`rect[aria-label="${inset.label}"]`);
        await frame.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
        const box = await frame.boundingBox();
        if (!box) throw new Error(`找不到插圖框「${inset.label}」`);
        // 框的右下方（左上角是框標題；標題文字本身也在框裡，但避開比較像真人點島的位置）
        await page.touchscreen.tap(box.x + box.width * 0.7, box.y + box.height * 0.7);
        await expect(page).toHaveURL(new RegExp(`/county/${inset.countyCode}$`));
        await page.goBack();
        await expect(home.title).toBeVisible();
      });
    }
  });

  test(`縣市圖（${DEMO_COUNTY.name}）：每個區名的每一個字點下去都進那個區；真的點區名左右兩端（390pt 寬點「大甲區」）`, async ({
    page,
    county,
  }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await waitForSettledMarkers(county.mapMarkers);
    const names = taichung.districts.map((d) => d.name);
    const targets = await labelCharTargets(page, 'county-map', names);
    // 縣市圖只畫有資料的區的名稱，放不下的、被場地標記蓋到的不畫（DESIGN §6.1）：
    // 數量依寬度與標記而定（示意資料 320pt 寬只剩 4 個），至少 3 個這個測試才有意義
    const labels = [...new Set(targets.map((t) => t.label))];
    expect(labels.length).toBeGreaterThanOrEqual(3);
    // 場地標記的 44pt 觸控範圍在最上層：區名的字落在標記觸控範圍裡時會開標記（標記優先），不算錯；
    // 錯的是「進了別的區」
    const wrong = targets.filter((t) => t.hit !== t.label && t.hit !== '(button)');
    expect(wrong).toEqual([]);
    expect(targets.filter((t) => t.hit === t.label).length).toBeGreaterThanOrEqual(targets.length * 0.8);

    // 以前「大甲區」的名稱畫在大安區、點下去進大安區；390pt 寬一定畫得出來。
    // 320pt 寬大甲區比名稱窄、依規則不畫（放不下就隱藏，不縮小字級），改點第一個「每個字都沒被標記蓋到」的區名
    const wide = (page.viewportSize()?.width ?? 0) >= 390;
    if (wide) expect(labels).toContain(DAJIA_TEMPLE.district.name);
    const clear = (name: string) => targets.filter((t) => t.label === name).every((t) => t.hit === name);
    const tapName = labels.includes(DAJIA_TEMPLE.district.name) ? DAJIA_TEMPLE.district.name : labels.find(clear);
    const tapCode = taichung.districts.find((d) => d.name === tapName)?.code;
    if (!tapName || !tapCode) throw new Error('縣市地圖上沒有可以點的區名');
    for (const at of ['first', 'last'] as const) {
      await test.step(`「${tapName}」的${at === 'first' ? '第一個' : '最後一個'}字 → /district/${tapCode}`, async () => {
        const label = page.getByTestId('county-map').getByText(tapName, { exact: true }).last();
        await label.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
        const box = await label.boundingBox();
        if (!box) throw new Error(`縣市地圖上找不到「${tapName}」`);
        const charW = box.width / tapName.length;
        await page.touchscreen.tap(at === 'first' ? box.x + charW / 2 : box.x + box.width - charW / 2, box.y + box.height / 2);
        await expect(page).toHaveURL(new RegExp(`/district/${tapCode}$`));
        await page.goBack();
        await county.expectLoaded(DEMO_COUNTY.name);
      });
    }
  });
});

interface LabelLayer {
  label: string;
  fill: Rgb;
  /** 沒有描邊＝null */
  stroke: Rgb | null;
  strokeWidth: number;
}

/** 全台圖上每個縣市名稱畫了哪幾層字（依畫的順序；先畫的在下面） */
function labelLayers(page: Page): Promise<LabelLayer[]> {
  return page.getByTestId('taiwan-map').evaluate((root, labels) => {
    const rgb = (s: string) => (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as [number, number, number];
    return Array.from(root.querySelectorAll('svg text'))
      .filter((t) => labels.includes(t.textContent ?? ''))
      .map((t) => {
        const style = getComputedStyle(t);
        const stroke = style.stroke === 'none' ? null : rgb(style.stroke);
        return { label: t.textContent ?? '', fill: rgb(style.fill), stroke, strokeWidth: parseFloat(style.strokeWidth) };
      });
  }, Object.keys(COUNTY_BY_SHORT));
}

test.describe('首頁地圖：縣市名稱看得清楚', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(scheme, () => {
      test.use({ colorScheme: scheme });

      test('名稱先畫一圈對比色再畫字：澎湖有場地、沒有夜市時，字有一半落在海上也看得到', async ({ page, home }) => {
        await home.goto();
        await expect.poll(() => readQueryCache(page)).toContain('"sessionCounts"');
        // 示意資料只有臺中市：把手機裡存的那一列換成澎湖縣，才是正式資料會出現的樣子（深色的島、白色的字）
        await patchCachedCountyCountsOnNextLoad(page, {
          countyCode: '10016',
          venueCount: 12,
          sessionVenueCount: 12,
          sessionCounts: { morning_market: 12 },
        });
        await page.reload();
        // 有標記時名稱寫在標記裡，地圖上不畫；選「夜市」以後沒有標記，才換成地圖上的名稱
        await expect(home.marker('澎湖縣')).toHaveText('澎湖 12');
        await home.categoryChip('夜市').tap();
        await expect(home.mapMarkers).toHaveCount(0);

        const layers = await labelLayers(page);
        const names = [...new Set(layers.map((l) => l.label))];
        expect(names).toContain('澎湖');
        expect(names.length).toBeGreaterThanOrEqual(15);
        for (const name of names) {
          const [halo, text, ...rest] = layers.filter((l) => l.label === name);
          expect(rest, name).toHaveLength(0);
          expect(halo.strokeWidth, `${name} 的描邊寬度`).toBeGreaterThan(4);
          expect(halo.stroke, `${name} 的描邊`).toEqual(halo.fill);
          expect(text?.stroke, `${name} 的字疊在描邊上面`).toBeNull();
          expect(contrastRatio(halo.fill, text.fill), `${name} 的字和描邊的對比`).toBeGreaterThanOrEqual(4.5);
        }
      });
    });
  }
});

test.describe('首頁縣市清單與出處', () => {
  // 「有資料的 chip 不是已選取」網頁版量不到（react-native-web 0.21 不輸出 accessibilityState）：由 Jest countyChipView 守
  test('22 個縣市 chip 都在、每個 ≥ 44pt；有資料的唸件數；沒資料的顯示並唸「建置中」', async ({ page, home }) => {
    await home.goto();
    // 件數是非同步載入的：等有資料的 chip 唸出件數，再一次讀全部 chip
    await expect(page.getByRole('button', { name: `${DEMO_COUNTY.name}，13 個場地`, exact: true }).first()).toBeVisible();
    const chips = await page.locator('[role="button"][aria-label]').evaluateAll((els) =>
      els
        // 地圖上的縣市標記名稱格式相同（「臺中市，13 個場地」），不算 chip
        .filter(
          (e) =>
            !e.closest('[data-testid="taiwan-map"]') &&
            /^\S+[市縣]，(\d+ 個場地|已有資料|資料建置中)$/.test(e.getAttribute('aria-label') ?? ''),
        )
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { name: e.getAttribute('aria-label') ?? '', text: e.textContent ?? '', w: r.width, h: r.height };
        }),
    );
    expect(chips.map((c) => c.name.split('，')[0]).sort()).toEqual(taiwan.counties.map((c) => c.name).sort());
    for (const c of chips) {
      expect([c.name, c.w >= 44 && c.h >= 44]).toEqual([c.name, true]);
      const county = c.name.split('，')[0];
      if (county === DEMO_COUNTY.name) {
        expect(c.name).toBe(`${DEMO_COUNTY.name}，13 個場地`);
        expect(c.text).toBe(`${DEMO_COUNTY.name} 13`);
      } else {
        expect(c.name).toBe(`${county}，資料建置中`);
        expect(c.text).toBe(`${county}建置中`);
      }
    }
  });

  test('APP_SPEC §4.1：連江縣、金門縣、嘉義市、新竹市的 chip 一次點中', async ({ page, home }) => {
    await home.goto();
    for (const name of ['連江縣', '金門縣', '嘉義市', '新竹市']) {
      await test.step(name, async () => {
        await page.getByRole('button', { name: `${name}，資料建置中`, exact: true }).tap();
        await expect(page).toHaveURL(new RegExp(`/county/${countyByName(name).code}$`));
        await page.goBack();
        await expect(home.title).toBeVisible();
      });
    }
  });

  test('地圖出處：首頁與縣市頁的地圖下方都有，11pt，不被「附近」按鈕擋住', async ({ page, home, county }) => {
    // 與 src/constants/attribution.ts 完全一致（APP_SPEC §4.9；常數本身由 jest attribution.test.ts 釘住）
    const text = MAP_ATTRIBUTION_SHORT;
    await home.goto();
    const attribution = page.getByText(text, { exact: true });
    await attribution.scrollIntoViewIfNeeded();
    await expect(attribution).toBeVisible();
    expect(await attribution.evaluate((el) => getComputedStyle(el).fontSize)).toBe('11px');
    const attr = await attribution.boundingBox();
    const map = await page.getByTestId('taiwan-map').boundingBox();
    const nearby = await page.getByRole('button', { name: '附近', exact: true }).boundingBox();
    if (!attr || !map || !nearby) throw new Error('找不到出處、地圖或「附近」按鈕');
    expect(attr.y).toBeGreaterThanOrEqual(map.y + map.height - 1);
    expect(attr.y).toBeGreaterThanOrEqual(nearby.y + nearby.height - 1);

    // 縣市頁疊在首頁上面（網頁版首頁仍留在 DOM 裡、看不到）：只算看得到的那一份
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    const countyAttribution = page.getByText(text, { exact: true }).filter({ visible: true });
    await countyAttribution.scrollIntoViewIfNeeded();
    await expect(countyAttribution).toBeVisible();
    const countyMap = await page.getByTestId('county-map').boundingBox();
    const countyAttr = await countyAttribution.boundingBox();
    if (!countyMap || !countyAttr) throw new Error('縣市頁找不到地圖或出處');
    expect(countyAttr.y).toBeGreaterThanOrEqual(countyMap.y + countyMap.height - 1);
  });
});

test.describe('首頁地圖：減少動態效果、離線', () => {
  test('對照組（一般設定）：點縣市會先出現高亮放大圖層再進縣市頁——下一個測試的「沒有」才有意義', async ({ page, home, county }) => {
    await home.goto();
    await watchPressHighlight(page);
    await home.tapCountyShape(DEMO_COUNTY.name);
    await county.expectLoaded(DEMO_COUNTY.name);
    expect(await pressHighlightSeen(page)).toBe(true);
  });

  test('開啟「減少動態效果」：點縣市直接進縣市頁，高亮放大圖層一次都沒出現', async ({ page, home, county }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await home.goto();
    await watchPressHighlight(page);
    await home.tapCountyShape(DEMO_COUNTY.name);
    await county.expectLoaded(DEMO_COUNTY.name);
    expect(await pressHighlightSeen(page)).toBe(false);
  });

  test('離線又沒有快取：說「場地數未取得」不說「沒有收錄」、chip 不唸件數也不說「建置中」；地圖照常點得進縣市頁', async ({
    page,
    context,
    home,
    county,
    profile,
    network,
  }) => {
    await home.goto();
    await test.step('有網路時先開過縣市頁（網頁版的畫面是分開下載的；手機 App 全部打包在裡面）', async () => {
      await home.tapCountyShape(DEMO_COUNTY.name);
      await county.expectLoaded(DEMO_COUNTY.name);
      await page.goBack();
      await expect(home.title).toBeVisible();
      await expect(home.modeCaption).toHaveText('地圖標記：有收錄場地的縣市，點標記看摘要');
    });

    await test.step('離線後清除快取，回到地圖', async () => {
      await page.getByRole('tab', { name: '我的', exact: true }).tap();
      await expect(profile.title).toBeVisible();
      await context.setOffline(true);
      await profile.clearCacheRow.tap();
      await profile.confirmButton('清除快取').tap();
      await expect(page.getByText('已清除快取，正在重新讀取最新資料。', { exact: true })).toBeVisible();
      await page.getByRole('tab', { name: '地圖', exact: true }).tap();
      await expect(home.title).toBeVisible();
    });

    await test.step('不知道件數：不說「沒有」、沒有標記、chip 不唸數字，離線橫幅在', async () => {
      await expect(network.root).toBeVisible();
      await expect(home.modeCaption).toHaveText('地圖標記：場地數未取得，地圖仍可點選縣市');
      await expect(page.getByText(/目前沒有/)).toHaveCount(0);
      await expect(home.mapMarkers).toHaveCount(0);
      // 不知道件數時 chip 只唸縣市名：不唸件數，也不把每個縣市說成「建置中」（ADR-0016）
      await expect(page.getByRole('button', { name: DEMO_COUNTY.name, exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /，資料建置中$/ })).toHaveCount(0);
      await expect(page.getByText('建置中', { exact: true })).toHaveCount(0);
    });

    await test.step('點地圖上的「台中」照常進縣市頁（沒有標記，名稱畫在地圖上）', async () => {
      await home.tapMapLabel(DEMO_COUNTY.mapLabel);
      await expect(page).toHaveURL(new RegExp(`/county/${DEMO_COUNTY.code}$`));
      await expect(county.heading(DEMO_COUNTY.name)).toBeVisible();
    });
    await context.setOffline(false);
  });
});
