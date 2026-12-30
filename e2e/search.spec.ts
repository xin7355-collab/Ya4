/**
 * 搜尋（APP_SPEC §4.6 驗收）：
 * - 「台中」「臺中」「台中市」「台 中」「台　中」（全形空白）都找到臺中市且排第一
 * - 「東區」每筆結果都標所屬縣市；每組先 5 筆＋「顯示全部 N 個…」
 * - 找不到：「找不到「關鍵字」」＋建議＋兩個去處；常找但沒收錄的地方說明為什麼，認得出是哪一區的帶去看那一區
 * - 用平常的叫法（「台中東區市場」「霧峰市場」）也找得到清冊名稱「…公有零售市場」的場地（拆解比對）
 * - 用別名找到、名稱看不出來的場地：結果列寫「又稱「…」」，點進去場地頁也看得到同一個名字
 * - 場地的結果列寫出招商中、哪天截止、說明的開頭；暫停營業的不寫招商，已歇業的只有徽章
 * - 送出：快速輸入只送最後一次、只有空白不送、超過 100 字只送前 100 字、搜尋字不存進手機
 *   （示意資料模式數「資料層呼叫」＝正式版的 RPC 次數，見 support/requestLog.ts）
 * 飛航模式下可搜縣市與鄉鎮：offline.spec.ts。
 */
/// <reference types="node" />
// ↑ TypeScript 6 預設不載入 @types/node；這個測試要讀地圖資產（node:fs），在這裡明確引用
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from './fixtures';
import {
  BEITUN_WEEKDAY_NIGHT,
  DEMO_COUNTY,
  EAST_MARKET,
  NANTUN_EVENING,
  QINGSHUI_CLOSED,
  WUFENG_MARKET,
  WURI_PAUSED,
  XITUN_FAIR,
} from './support/demo';
import { emulateFontScale, findTruncatedText, installFontScale, LARGEST_ACCESSIBILITY_SCALE } from './support/fontScale';
import { findHorizontalOverflow } from './support/layout';
import { installRequestLog, searchedQueries } from './support/requestLog';
import { queryCacheTimestamp, readQueryCache } from './support/storage';
import { escapeRegExp } from './support/text';

/** 全台鄉鎮市區名稱（從產生的地圖資產讀，不手抄數字） */
const COUNTY_DIR = path.resolve(__dirname, '..', 'assets', 'maps', 'counties');
const ALL_DISTRICT_NAMES: string[] = readdirSync(COUNTY_DIR)
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => (JSON.parse(readFileSync(path.join(COUNTY_DIR, f), 'utf8')) as { districts: { name: string }[] }).districts)
  .map((d) => d.name);

const TAICHUNG_QUERIES = [
  { q: '台中', label: '台中', tapThrough: true },
  { q: '臺中', label: '臺中', tapThrough: true },
  { q: '台中市', label: '台中市', tapThrough: false },
  { q: '台 中', label: '台 中（半形空白）', tapThrough: false },
  { q: '台　中', label: '台　中（全形空白）', tapThrough: false },
];

test.describe('搜尋結果', () => {
  for (const { q, label, tapThrough } of TAICHUNG_QUERIES) {
    test(`「${label}」找到${DEMO_COUNTY.name}且排第一`, async ({ page, home, search, county }) => {
      if (tapThrough) {
        await home.goto();
        await home.searchEntry.tap();
        await expect(search.input).toBeVisible();
      } else {
        await search.goto();
      }
      await search.searchFor(q);
      const row = search.countyResult(DEMO_COUNTY.name);
      await expect(row).toHaveAccessibleName(`${DEMO_COUNTY.name} ${DEMO_COUNTY.districtCount} 個鄉鎮市區`);
      // 排第一：縣市組在最上面，而且只有這一筆（鄉鎮市區、場地都排在它下面）
      await expect(search.countyRows).toHaveCount(1);
      await expect(search.groupHeading('鄉鎮市區')).toBeVisible();
      await search.expectAbove(row, search.groupHeading('鄉鎮市區'));
      await expect(search.groupHeading('場地')).toBeVisible();
      await search.expectAbove(row, search.groupHeading('場地'));

      if (tapThrough) {
        await row.tap();
        await expect(page).toHaveURL(new RegExp(`/county/${DEMO_COUNTY.code}$`));
        await county.expectLoaded(DEMO_COUNTY.name);
      }
    });
  }

  test('「東區」：每一筆都標所屬縣市（同名的區分得出來）', async ({ search }) => {
    await search.goto();
    await search.searchFor('東區');
    await expect(search.venueResult(EAST_MARKET.name)).toBeVisible();

    const rows = await search.districtRows.all();
    expect(rows.length, '全台有好幾個東區').toBeGreaterThan(1);
    const counties = new Set<string>();
    for (const row of rows) {
      await expect(row).toHaveAccessibleName(/^東區 \S+[縣市]$/);
      counties.add(((await row.textContent()) ?? '').replace(/^東區/, '').trim());
    }
    expect(counties.size, '每個東區的縣市都不同').toBe(rows.length);
    expect(counties.has(DEMO_COUNTY.name)).toBe(true);
    // 4 個以內不用「顯示全部」
    await expect(search.showAllButton('鄉鎮市區')).toHaveCount(0);

    // 場地列的副標也有縣市
    const venues = await search.venueRows.all();
    expect(venues.length).toBeGreaterThan(0);
    for (const v of venues) await expect(v).toHaveAccessibleName(new RegExp(`，${DEMO_COUNTY.name}東區(，|$)`));
  });

  test('用平常的叫法也找得到：「台中東區市場」「霧峰市場」找到清冊名稱是「…公有零售市場」「…公有市場」的場地', async ({ search }) => {
    // 名稱照官方清冊寫，攤販打的是「縣市＋區＋市場」這種叫法（search_venues 的拆解比對，示意資料模式同一套：src/lib/venueSearch.ts）。
    // 舊寫法只比「整串字有沒有出現在名稱、別名、地址裡」，這兩個都是「找不到」，看起來像沒有這個市場。
    await search.goto();
    await search.searchFor('台中東區市場');
    await expect(search.venueRows.first()).toHaveAccessibleName(new RegExp(`^${escapeRegExp(EAST_MARKET.name)}，`));
    await expect(search.emptyTitle('台中東區市場')).toHaveCount(0);

    await search.searchFor('霧峰市場');
    await expect(search.venueRows.first()).toHaveAccessibleName(new RegExp(`^${escapeRegExp(WUFENG_MARKET.name)}，`));
    await expect(search.emptyTitle('霧峰市場')).toHaveCount(0);
  });

  test('用別名找到的場地：結果列寫出「又稱「…」」，點進去場地頁也寫著同一個名字；名稱看得出來時不寫', async ({ page, search, venue }) => {
    // 正式資料的名冊名稱常是路名（「南京東路5段59巷27弄攤販集中場」），攤販打的是「武昌市場」：
    // 以前那一列只有名冊名稱，看起來像搜錯了；場地頁也從來沒寫別名，點進去還是不知道是不是同一個地方。
    await search.goto();
    await search.searchFor('樹下市場');
    const row = search.venueResult(NANTUN_EVENING.name);
    await expect(row).toHaveAccessibleName(
      `${NANTUN_EVENING.name}，示意資料，${NANTUN_EVENING.area}・又稱「${NANTUN_EVENING.alias}」，${NANTUN_EVENING.cardNote}`,
    );
    await expect(search.venueRows).toHaveCount(1);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    // 打的字名稱裡就有：不用再寫別名
    await search.searchFor('南屯黃昏市場');
    await expect(row).toHaveAccessibleName(`${NANTUN_EVENING.name}，示意資料，${NANTUN_EVENING.area}，${NANTUN_EVENING.cardNote}`);

    await search.searchFor('台中樹下市場');
    await expect(row).toHaveAccessibleName(new RegExp(`・又稱「${escapeRegExp(NANTUN_EVENING.alias)}」，`));
    await row.tap();
    await expect(venue.heading(NANTUN_EVENING.name)).toBeVisible();
    await expect(venue.aliasLine).toHaveText(`又稱：${NANTUN_EVENING.alias}`);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
  });

  test('不用點進去就知道：招商中的寫哪天截止、有說明的寫開頭；暫停營業的不寫招商，已歇業的只有徽章', async ({ page, search }) => {
    // 以前只有名稱和地區：搜到好幾個同名的市場，要一個一個點進去才知道哪一個在招攤位、哪一個正在改建。
    // 西屯的招商 12/10 截止：日期要固定，不然過了那天這條測試就會紅
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });
    await search.goto();
    await search.searchFor('西屯假日');
    const fair = search.venueResult(XITUN_FAIR.name);
    await expect(fair.getByText('招商中', { exact: true })).toBeVisible();
    await expect(fair.getByText('12/10（四）截止', { exact: true })).toBeVisible();
    await expect(fair).toHaveAccessibleName(new RegExp(`^${XITUN_FAIR.name}，示意資料，臺中市西屯區，招商中，2026 年 12 月 10 日截止，`));

    await search.searchFor('霧峰市場');
    const market = search.venueResult(WUFENG_MARKET.name);
    await expect(market.getByText(WUFENG_MARKET.cardNote, { exact: true })).toBeVisible();
    await expect(market).toHaveAccessibleName(`${WUFENG_MARKET.name}，示意資料，臺中市霧峰區，${WUFENG_MARKET.cardNote}`);

    // 這兩個在示意資料裡都有「常態招商」：寫出來會讓人以為現在能報名
    await search.searchFor('烏日河濱');
    const paused = search.closedVenueResult(WURI_PAUSED.name, '暫停營業');
    await expect(paused).toContainText('週六、日營業的河濱市集');
    await expect(paused).not.toContainText('招商');
    await search.searchFor('清水港區夜市');
    const closed = search.closedVenueResult(QINGSHUI_CLOSED.name, '已歇業');
    await expect(closed).toHaveAccessibleName(`${QINGSHUI_CLOSED.name}，已歇業，示意資料，臺中市清水區`);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    // 點那一列開場地頁
    await search.searchFor('西屯假日');
    await fair.tap();
    await expect(page).toHaveURL(new RegExp(`/venue/${XITUN_FAIR.id}$`));
  });

  test('每組先顯示 5 筆＋「顯示全部 N 個…」；換關鍵字又收回 5 筆', async ({ search }) => {
    await search.goto();
    await search.searchFor('區');
    await expect(search.showAllButton('鄉鎮市區')).toBeVisible();
    await expect(search.districtRows).toHaveCount(5);
    // N 是真的總數：名稱含「區」的全部鄉鎮市區（以前本機結果截到 80 筆，按鈕會寫「顯示全部 80 個」）
    const districtTotal = await search.showAllCount('鄉鎮市區');
    expect(districtTotal).toBe(ALL_DISTRICT_NAMES.filter((n) => n.includes('區')).length);
    expect(districtTotal).toBeGreaterThan(80);

    await expect(search.showAllButton('場地')).toBeVisible();
    await expect(search.venueRows).toHaveCount(5);
    const venueTotal = await search.showAllCount('場地');
    expect(venueTotal).toBeGreaterThan(5);
    expect(venueTotal, '不到 50 筆（資料庫上限）才能寫「全部」').toBeLessThan(50);

    await search.showAllButton('鄉鎮市區').tap();
    await expect(search.districtRows).toHaveCount(districtTotal);
    await expect(search.showAllButton('鄉鎮市區')).toHaveCount(0);
    // 另一組不受影響
    await expect(search.venueRows).toHaveCount(5);

    await search.showAllButton('場地').tap();
    await expect(search.venueRows).toHaveCount(venueTotal);
    await expect(search.showAllButton('場地')).toHaveCount(0);

    await search.searchFor('中');
    await expect(search.showAllButton('鄉鎮市區')).toBeVisible();
    await expect(search.districtRows).toHaveCount(5);
  });
});

test.describe('找不到', () => {
  test('「找不到「關鍵字」」＋建議；「去找攤位篩選」切到找攤位分頁', async ({ page, home, search, find }) => {
    await home.goto();
    await home.searchEntry.tap();
    await search.searchFor('沒有這個地方');
    await expect(search.emptyTitle('沒有這個地方')).toBeVisible();
    await expect(search.emptyHint).toBeVisible();
    // 三組都沒有結果時只留一個空狀態，不再列空的「場地」組
    await expect(search.groupHeading('場地')).toHaveCount(0);
    await expect(search.noVenuesNote).toHaveCount(0);

    await search.goFindButton.tap();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(find.title).toBeVisible();
    await expect(search.input).toHaveCount(0);
  });

  test('「沒收錄？看投稿說明」切到投稿分頁', async ({ page, home, search }) => {
    await home.goto();
    await home.searchEntry.tap();
    await search.searchFor('沒有這個地方');
    await search.goSubmitButton.tap();
    await expect(page).toHaveURL(/\/submit$/);
    await expect(search.input).toHaveCount(0);
  });

  test('常找但沒收錄的地方說明為什麼，第一顆按鈕帶去看那一區', async ({ page, search, district }) => {
    await search.goto();
    await search.searchFor('一中街夜市');
    await expect(search.emptyTitle('一中街夜市')).toBeVisible();
    await expect(
      page.getByText('這一帶以店家為主，沒有找到政府核准設攤的資料，也查不到攤位由誰管理，所以沒有收錄。', { exact: true }),
    ).toBeVisible();
    // 知道原因就不再叫人換字試
    await expect(search.emptyHint).toHaveCount(0);
    await expect(search.goSubmitButton).toBeVisible();
    await search.openPlaceButton('臺中市北區').tap();
    await expect(page).toHaveURL(/\/district\/66000050$/);
    await expect(district.heading('北區')).toBeVisible();
  });

  test('老街說明收的是哪一種地方；只認得出地名的帶去那裡；都認不出來的維持原本的建議', async ({ page, search }) => {
    await search.goto();
    await search.searchFor('深坑老街');
    await expect(page.getByText('老街、商圈以店面為主。App 收的是有管理單位的市場、夜市、市集。', { exact: true })).toBeVisible();
    // 示意資料只有臺中市有場地：那一區一個都沒有，就帶去整個縣市，不要按進去是空的
    await expect(search.openPlaceButton('新北市')).toBeVisible();

    await search.searchFor('臺中北屯商圈');
    await expect(search.openPlaceButton('臺中市北屯區')).toBeVisible();

    await search.searchFor('石岡夜市');
    await expect(search.emptyTitle('石岡夜市')).toBeVisible();
    await expect(search.emptyHint).toBeVisible();
    await search.openPlaceButton('臺中市').tap();
    await expect(page).toHaveURL(/\/county\/66000$/);

    await search.goto();

    await search.searchFor('沒有這個地方');
    await expect(search.emptyTitle('沒有這個地方')).toBeVisible();
    await expect(page.getByRole('button', { name: /有哪些場地$/ })).toHaveCount(0);
  });

  test('字放到最大：理由和按鈕整段看得到，沒有左右溢出', async ({ page, search }) => {
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await search.goto();
    await search.searchFor('新莊廟街夜市');
    await expect(search.openPlaceButton('新北市')).toBeVisible();
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    expect(await findTruncatedText(page), '被截成「…」的字').toEqual([]);
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders, `超出 ${overflow.viewportWidth}px 視窗的元素`).toEqual([]);
  });

  test('很長的關鍵字：標題只顯示前 20 字＋「…」', async ({ search }) => {
    await search.goto();
    await search.searchFor('沒有這個地方'.repeat(5));
    await expect(search.emptyTitle(`${'沒有這個地方'.repeat(4).slice(0, 20)}…`)).toBeVisible();
  });

  test('換關鍵字查詢中不先說「找不到」：上一個字沒有結果，不代表這一個也沒有', async ({ page, search }) => {
    await installRequestLog(page);
    await page.clock.install();
    await search.goto();
    // 讓頁面時間停住，才停得在「已送出、還沒回來」那一刻（慢網路時這一刻會有好幾秒）
    await page.clock.pauseAt(Date.now() + 1000);

    await search.searchFor('沒有這個地方');
    await page.clock.runFor(400); // 停滿 350ms → 送出
    await expect.poll(() => searchedQueries(page)).toEqual(['沒有這個地方']);
    await page.clock.runFor(600); // 示意資料的模擬延遲
    await expect(search.emptyTitle('沒有這個地方')).toBeVisible();

    await search.searchFor('夜市');
    await page.clock.runFor(400);
    await expect.poll(() => searchedQueries(page)).toEqual(['沒有這個地方', '夜市']);
    // 「夜市」已送出、還沒回來：顯示載入中，不說找不到（以前沿用上一個字的「沒有」，先閃出「找不到「夜市」」）
    await expect(search.venuesLoading).toBeVisible();
    await expect(search.emptyTitle('夜市')).toHaveCount(0);
    await expect(search.noVenuesNote).toHaveCount(0);

    await page.clock.runFor(600);
    await expect(search.venueRows.first()).toHaveAccessibleName(/夜市/);
    await expect(search.venuesLoading).toHaveCount(0);
    await expect(search.emptyTitle('夜市')).toHaveCount(0);
  });
});

test.describe('送出的查詢', () => {
  test('快速輸入只送出最後一次（停 350ms 才送）', async ({ page, search }) => {
    await installRequestLog(page);
    await page.clock.install();
    await search.goto();
    // 讓頁面時間停住：打字中間不會有計時器偷跑（測試機再慢也一樣），每打一個字再讓時間走 300ms
    await page.clock.pauseAt(Date.now() + 1000);
    for (const ch of Array.from('台中市北屯區')) {
      await search.input.pressSequentially(ch);
      await page.clock.runFor(300);
    }
    await expect(search.input).toHaveValue('台中市北屯區');
    expect(await searchedQueries(page), '每個字之間不到 350ms：一次都還不送').toEqual([]);

    await page.clock.runFor(100); // 最後一個字後滿 350ms → 送出
    await page.clock.runFor(500); // 示意資料的模擬延遲
    await expect(search.venueResult(BEITUN_WEEKDAY_NIGHT.name)).toBeVisible();
    expect(await searchedQueries(page)).toEqual(['台中市北屯區']);
  });

  test('只有空白（半形、全形）不送；清除也不送', async ({ page, search }) => {
    await installRequestLog(page);
    await search.goto();
    await expect(search.idle).toBeVisible();

    await search.searchFor('東區');
    await expect(search.venueResult(EAST_MARKET.name)).toBeVisible();

    await search.searchFor(' 　 ');
    // 「想找哪裡？」出現＝空白已經過了 debounce，該送的話這時已經送了
    await expect(search.idle).toBeVisible();

    await search.searchFor('北區');
    await expect(search.page.getByRole('button', { name: /^北區 臺中市$/ })).toBeVisible();
    // 等「北區」的場地真的回來（查詢中會先留著上一個關鍵字的結果）
    await expect(search.venueRows.first()).toHaveAccessibleName(/，臺中市北區(，|$)/);

    await search.page.getByRole('button', { name: '清除搜尋' }).tap();
    await expect(search.idle).toBeVisible();
    expect(await searchedQueries(page)).toEqual(['東區', '北區']);
  });

  test('貼上超過 100 字：顯示提示，只送前 100 字', async ({ page, search }) => {
    await installRequestLog(page);
    await search.goto();
    const pasted = '夜市'.repeat(65); // 130 字
    await search.searchFor(pasted);
    await expect(search.tooLongHint).toBeVisible();
    await expect(search.emptyTitle(`${'夜市'.repeat(10)}…`)).toBeVisible();

    const sent = await searchedQueries(page);
    expect(sent).toEqual(['夜市'.repeat(50)]);
    expect(Array.from(sent[0])).toHaveLength(100);

    await search.searchFor('夜市');
    await expect(search.tooLongHint).toHaveCount(0);
  });

  test('搜尋字不存進手機（查詢快取不含關鍵字）', async ({ page, search }) => {
    await search.goto();
    const before = await page.evaluate(() => Date.now());
    const secret = '只在這次測試出現的字';
    await search.searchFor(secret);
    await expect(search.emptyTitle(secret)).toBeVisible();
    // 查詢快取每次變動後最多 1 秒寫回手機（queryClient.ts throttleTime）；等它寫過再檢查內容
    await expect.poll(() => queryCacheTimestamp(page), { timeout: 5000 }).toBeGreaterThan(before);
    await page.waitForTimeout(1500);
    const cache = await readQueryCache(page);
    expect(cache.length).toBeGreaterThan(0);
    expect(cache).not.toContain(secret);
  });
});
