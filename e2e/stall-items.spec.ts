/**
 * 我要賣什麼（ADR-0020；APP_SPEC §4.11 驗收）：
 * - 入口：找攤位標題列「我要賣什麼」；場地頁「攤位營業項目」的「查查看哪裡有人賣」帶入那個縣市
 * - 搜「地瓜球」：清冊上有人賣／清冊上沒有寫到／資料看不出來（預設收合）／還沒有清單，四種情況分開說，固定免責
 * - 現在能報名的：摘要下面先說在哪一組、有幾個；展開後排最前面、快截止的先，寫招商狀態與截止日；都截止了就不說
 * - 送出：停 350ms 才送、只送最後一次；空白、只有標點、超過 40 字不送；改寫法（台／臺、前後空白）不重送；換縣市才再送
 * - 查詢字不存進手機（query key 'stall-search' 不持久化）
 * - 離線：說明要連上網路；連上後自己查
 * - 場地頁：有清單的列出營業項目（超過 10 項先列 10 項＋「顯示全部」）；沒有清單的場地整塊不出現
 * 版面（390／320 不溢出）、深淺色對比、每個控制項有名稱、大字體：support/routes.ts 的主要頁面清單。
 * （示意資料模式數「資料層呼叫」＝正式版的 RPC 次數，見 support/requestLog.ts）
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { DAJIA_TEMPLE, EAST_MARKET, NANTUN_EVENING, NORTH_NIGHT, STALL_SEARCH_DEMO, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow } from './support/layout';
import { installRequestLog, loggedCalls } from './support/requestLog';
import { queryCacheTimestamp, readQueryCache } from './support/storage';
import { escapeRegExp } from './support/text';

/**
 * 假時鐘走完 debounce 之後，畫面重畫與開始查詢不靠計時器（React 用 MessageChannel 排程）：
 * 等一小段真實時間再數送了幾次。「不該送」的檢查少了這一步，送出還沒發生就數，會誤判通過。
 */
const settle = (page: Page) => page.waitForTimeout(300);

/** 依序送出的「我要賣什麼」查詢：[查詢字, 縣市代碼（null＝全國）] */
async function stallQueries(page: Page): Promise<[string, string | null][]> {
  return (await loggedCalls(page, 'searchStallItems')).map((c) => [
    String(c.args[0]),
    ((c.args[1] as { countyCode?: string | null } | null)?.countyCode ?? null) as string | null,
  ]);
}

test.describe('我要賣什麼：查詢結果', () => {
  test('從找攤位標題列進來：先說明用途，還沒輸入不送查詢、不放範圍選項', async ({ page, find, stallItems }) => {
    await installRequestLog(page);
    await find.goto();
    const entry = page.getByRole('button', { name: '我要賣什麼', exact: true });
    // 觸控目標至少 44pt（HIG）
    expect((await entry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await entry.tap();
    await expect(page).toHaveURL(/\/stall-items$/);
    await expect(stallItems.idle).toBeVisible();
    await expect(stallItems.chip('全國')).toHaveCount(0);
    expect(await stallQueries(page)).toEqual([]);
  });

  test('搜「地瓜球」：有人賣、沒有寫到、看不出來、還沒有清單，四種情況分開說', async ({ page, stallItems, venue }) => {
    await stallItems.goto();
    await stallItems.searchFor(STALL_SEARCH_DEMO.query);
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);

    // 清冊上有人賣：依攤數；列出清冊原文（地瓜球、黃金地瓜球）
    const sold = stallItems.groupHeading('清冊上有人賣', 1);
    await expect(sold).toBeVisible();
    const north = stallItems.venueRow(NORTH_NIGHT.name);
    await expect(north).toHaveAccessibleName(new RegExp(escapeRegExp(STALL_SEARCH_DEMO.soldLine)));
    await expect(north).toHaveAccessibleName(new RegExp(escapeRegExp(STALL_SEARCH_DEMO.soldMatched)));

    // 清冊上沒有寫到：不說成「沒人賣」（說明裡提醒有些攤只寫「小吃」「其他」）
    const notListed = stallItems.groupHeading('清冊上沒有寫到', 1);
    await expect(notListed).toBeVisible();
    await expect(stallItems.venueRow(NANTUN_EVENING.name)).toHaveAccessibleName(
      new RegExp(escapeRegExp(STALL_SEARCH_DEMO.notListedLine)),
    );
    await expect(page.getByText(/^這些場地的完整清冊上沒有寫到「地瓜球」，可能是機會，也可能只是寫法不同/)).toBeVisible();
    await expect(page.getByText(/沒人賣/)).toHaveCount(0);

    // 資料看不出來：預設收合，按了才列出（分類攤數、不完整的清單）
    const unknown = stallItems.groupHeading('資料看不出來', 2);
    await expect(unknown).toBeVisible();
    await expect(stallItems.venueRow(XITUN_FAIR.name)).toHaveCount(0);
    const toggle = stallItems.unknownToggle();
    await expect(toggle).toHaveAccessibleName('顯示這 2 個場地');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.tap();
    await expect(toggle).toHaveAccessibleName('收合');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(stallItems.venueRow(XITUN_FAIR.name)).toHaveAccessibleName(/清單只列出 3 攤（不是全部）/);
    await expect(stallItems.venueRow(EAST_MARKET.name)).toHaveAccessibleName(/只有分類攤數（共 40 攤）/);

    // 還沒有清單的場地數＋哪些縣市有清單；固定免責
    await expect(stallItems.noDataLine).toHaveText(STALL_SEARCH_DEMO.noDataLine);
    await expect(stallItems.disclaimer).toBeVisible();

    // 由上到下：有人賣 → 沒有寫到 → 看不出來
    const y = async (l: Locator) => (await l.boundingBox())?.y ?? Number.NaN;
    expect(await y(sold)).toBeLessThan(await y(notListed));
    expect(await y(notListed)).toBeLessThan(await y(unknown));

    // 點場地打開場地頁，看得到完整的營業項目
    await north.tap();
    await expect(page).toHaveURL(new RegExp(`/venue/${NORTH_NIGHT.id}$`));
    await expect(venue.sectionHeading('攤位營業項目')).toBeVisible();
  });

  test('換縣市：只查那個縣市；還沒有清單的縣市說不出有沒有人賣', async ({ page, stallItems }) => {
    await installRequestLog(page);
    await stallItems.goto();
    await stallItems.searchFor(STALL_SEARCH_DEMO.query);
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);
    // 有清單的縣市後面寫幾個場地
    const taichung = stallItems.chip('臺中市');
    await expect(taichung).toHaveAccessibleName('臺中市 4 個場地');
    await taichung.tap();
    await expect(page.getByText('範圍：臺中市', { exact: true })).toBeVisible();
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);
    expect(await stallQueries(page)).toEqual([
      ['地瓜球', null],
      ['地瓜球', '66000'],
    ]);

    // 回到全國：剛查過，不重送
    await stallItems.chip('全國').tap();
    await expect(page.getByText('範圍：臺中市', { exact: true })).toHaveCount(0);
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);
    expect(await stallQueries(page)).toHaveLength(2);

    // 網址帶的縣市沒有清單（屏東縣）：說這個範圍的場地都還沒有清單，不說「沒人賣」
    await stallItems.goto({ q: STALL_SEARCH_DEMO.query, county: '10013' });
    await expect(page.getByText(/^這個範圍(的 \d+ 個場地都還沒有攤位清單，看不出有沒有人賣「地瓜球」|還沒有場地)。$/)).toBeVisible();
    await expect(stallItems.chip('屏東縣')).toHaveAccessibleName('屏東縣 還沒有清單');
    await expect(stallItems.anyGroupHeading('清冊上有人賣')).toHaveCount(0);

    // 網址帶的縣市代碼不對：當成全國，不送錯的代碼
    await stallItems.goto({ q: STALL_SEARCH_DEMO.query, county: '99999' });
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);
    await expect(page.getByText(/^範圍：/)).toHaveCount(0);
  });
});

test.describe('我要賣什麼：哪裡現在能報名', () => {
  /** 示意資料：西屯假日創意市集 12/10 17:00 截止、東區公有零售市場 12/31 12:00 截止；照名稱是東區在前 */
  const at = (page: Page, local: string) => page.clock.install({ time: new Date(`${local}+08:00`) });

  test('摘要下面先說在哪一組、有幾個；展開後快截止的排最前面，每列寫招商狀態、哪天截止、清單多舊、現況', async ({ page, stallItems }) => {
    await at(page, '2026-12-04T12:00:00');
    await stallItems.goto({ q: STALL_SEARCH_DEMO.query });
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);
    await expect(stallItems.recruitingLine).toHaveText('其中 2 個現在能報名擺攤，都在「資料看不出來」那一組。');
    await expect(page.getByText(/看不出有沒有人賣。其中 2 個現在能報名，排在最前面。$/)).toBeVisible();
    // 已額滿：照樣寫狀態，不算能報名
    await expect(stallItems.venueRow(NORTH_NIGHT.name)).toHaveAccessibleName(
      `${NORTH_NIGHT.name}，示意資料，臺中市北區，${STALL_SEARCH_DEMO.soldLine}，${STALL_SEARCH_DEMO.soldMatched}，` +
        '2026 年 10 月 1 日的清單，已額滿，學生客群為主，營業到午夜過後',
    );

    await stallItems.unknownToggle().tap();
    const rows = stallItems.rows('資料看不出來');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveAccessibleName(
      `${XITUN_FAIR.name}，示意資料，臺中市西屯區，清單只列出 3 攤（不是全部），2026 年 8 月 1 日的清單，` +
        '招商中，2026 年 12 月 10 日截止，週末文創市集，每月報名、抽籤分配攤位',
    );
    await expect(rows.nth(1)).toHaveAccessibleName(
      new RegExp(`^${EAST_MARKET.name}，示意資料，臺中市東區，只有分類攤數（共 40 攤），2026 年 6 月 30 日的清單，招商中，2026 年 12 月 31 日截止`),
    );
    // 看得到的字：徽章和截止日都在這一列裡；換日期格式只給 VoiceOver 念
    for (const text of ['招商中', '12/10（四）截止', '2026/08/01 的清單', '示意']) {
      await expect(rows.nth(0).getByText(text, { exact: true }).first()).toBeVisible();
    }
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders, `超出 ${overflow.viewportWidth}px 視窗的元素`).toEqual([]);
  });

  test('都截止了：不說現在能報名，寫「已截止」，照名稱排', async ({ page, stallItems }) => {
    await at(page, '2027-01-05T12:00:00');
    await stallItems.goto({ q: STALL_SEARCH_DEMO.query });
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);
    await stallItems.unknownToggle().tap();
    const rows = stallItems.rows('資料看不出來');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveAccessibleName(new RegExp(`^${EAST_MARKET.name}，.*，已截止(，|$)`));
    await expect(rows.nth(1)).toHaveAccessibleName(new RegExp(`^${XITUN_FAIR.name}，.*，已截止(，|$)`));
    await expect(page.getByText(/現在能報名/)).toHaveCount(0);
  });
});

test.describe('我要賣什麼：送出的查詢', () => {
  test('停 350ms 才送、只送最後一次；空白、只有標點不送；改寫法不重送', async ({ page, stallItems }) => {
    await installRequestLog(page);
    await page.clock.install();
    await stallItems.goto();
    // 讓頁面時間停住：打字中間不會有計時器偷跑（測試機再慢也一樣），每打一個字再讓時間走 300ms
    await page.clock.pauseAt(Date.now() + 1000);
    for (const ch of Array.from('地瓜球')) {
      await stallItems.input.pressSequentially(ch);
      await page.clock.runFor(300);
    }
    await expect(stallItems.input).toHaveValue('地瓜球');
    expect(await stallQueries(page), '每個字之間不到 350ms：一次都還不送').toEqual([]);

    await page.clock.runFor(100); // 最後一個字後滿 350ms → 送出
    await expect.poll(() => stallQueries(page)).toEqual([['地瓜球', null]]);
    await page.clock.runFor(500); // 示意資料的模擬延遲
    await expect(stallItems.summary('地瓜球')).toBeVisible();

    // 前後空白（半形、全形）：同一個查詢，不重送
    await stallItems.searchFor(' 地瓜球　');
    await page.clock.runFor(900);
    await settle(page);
    expect(await stallQueries(page)).toHaveLength(1);

    // 台／臺互通：「台式香腸」找得到「臺式香腸」；改成「臺式香腸」不重送。
    // 分兩段走時間：debounce 到期後畫面重畫、開始查詢（不靠計時器），確定送出了再走示意資料的模擬延遲
    await stallItems.searchFor('台式香腸');
    await page.clock.runFor(400);
    await expect.poll(() => stallQueries(page)).toHaveLength(2);
    await page.clock.runFor(500);
    await expect(stallItems.summary('台式香腸')).toBeVisible();
    await expect(stallItems.venueRow(NORTH_NIGHT.name)).toHaveAccessibleName(/清冊上寫：臺式香腸 1 攤/);
    await stallItems.searchFor('臺式香腸');
    await page.clock.runFor(900);
    await settle(page);
    expect(await stallQueries(page)).toEqual([
      ['地瓜球', null],
      ['台式香腸', null],
    ]);

    // 只有標點：提示怎麼寫，不送；只有空白：回到說明，不提示也不送
    await stallItems.searchFor('！！');
    await expect(stallItems.punctuationHint).toBeVisible();
    await page.clock.runFor(900);
    await expect(stallItems.idle).toBeVisible();
    await stallItems.searchFor(' 　 ');
    await expect(stallItems.punctuationHint).toHaveCount(0);
    await page.clock.runFor(900);
    await expect(stallItems.idle).toBeVisible();
    await settle(page);
    expect(await stallQueries(page)).toHaveLength(2);
  });

  test('超過 40 字：提示寫短一點，不送；改短就送', async ({ page, stallItems }) => {
    await installRequestLog(page);
    await stallItems.goto();
    await stallItems.searchFor('地瓜球'.repeat(14)); // 42 字
    await expect(stallItems.tooLongHint).toBeVisible();
    await expect(stallItems.idle).toBeVisible();
    await page.waitForTimeout(800); // 超過 debounce：該送的話這時已經送了
    expect(await stallQueries(page)).toEqual([]);

    await stallItems.searchFor('地瓜球');
    await expect(stallItems.tooLongHint).toHaveCount(0);
    await expect(stallItems.summary('地瓜球')).toBeVisible();
    expect(await stallQueries(page)).toEqual([['地瓜球', null]]);
  });

  test('查詢字不存進手機（查詢快取不含要賣的東西）', async ({ page, stallItems }) => {
    await stallItems.goto();
    const before = await page.evaluate(() => Date.now());
    const secret = '只在這次測試出現的品項';
    await stallItems.searchFor(secret);
    await expect(stallItems.summary(secret)).toBeVisible();
    // 查詢快取每次變動後最多 1 秒寫回手機（queryClient.ts throttleTime）；等它寫過再檢查內容
    await expect.poll(() => queryCacheTimestamp(page), { timeout: 5000 }).toBeGreaterThan(before);
    await page.waitForTimeout(1500);
    const cache = await readQueryCache(page);
    expect(cache.length).toBeGreaterThan(0);
    expect(cache).not.toContain(secret);
  });

  test('離線：說明要連上網路才能查，不轉圈、不說載入失敗；連上後自己查', async ({ page, context, stallItems }) => {
    // 網頁預覽離線後打不開新頁面（ADR-0016 已知限制）：先在有網路時打開這一頁
    await stallItems.goto();
    await context.setOffline(true);
    await stallItems.searchFor(STALL_SEARCH_DEMO.query);
    await expect(stallItems.offlineNote).toBeVisible();
    await expect(page.getByText('資料載入失敗', { exact: true })).toHaveCount(0);
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveCount(0);

    await context.setOffline(false);
    await expect(stallItems.summary(STALL_SEARCH_DEMO.query)).toHaveText(STALL_SEARCH_DEMO.summary);
    await expect(stallItems.offlineNote).toHaveCount(0);
  });
});

test.describe('場地頁：攤位營業項目', () => {
  test('有清單的場地：列出營業項目，超過 10 項先列 10 項，按了顯示全部；按「查查看哪裡有人賣」帶入縣市', async ({
    page,
    venue,
    stallItems,
  }) => {
    await installRequestLog(page);
    await venue.goto(NANTUN_EVENING.id);
    await expect(venue.sectionHeading('攤位營業項目')).toBeVisible();
    const items = page.getByRole('list', { name: `逐攤營業項目，共 ${STALL_SEARCH_DEMO.nantunItems} 項`, exact: true });
    await expect(items.getByRole('listitem')).toHaveCount(10);
    // 攤數多的排前面
    await expect(items.getByRole('listitem').first()).toHaveText(/^蔬菜\s*6 攤$/);
    await expect(page.getByText(/^清單上 27 攤，另有空攤 2 攤$/)).toBeVisible();
    await expect(page.getByLabel(/^注意：攤位清單來自政府公開資料/)).toBeVisible();

    const more = page.getByRole('button', { name: `顯示全部 ${STALL_SEARCH_DEMO.nantunItems} 項`, exact: true });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.tap();
    await expect(items.getByRole('listitem')).toHaveCount(STALL_SEARCH_DEMO.nantunItems);
    const less = page.getByRole('button', { name: '只顯示前 10 項', exact: true });
    await expect(less).toHaveAttribute('aria-expanded', 'true');

    // 只查一次這個場地的清單
    expect((await loggedCalls(page, 'getVenueStallLists')).map((c) => c.args[0])).toEqual([NANTUN_EVENING.id]);

    await page.getByRole('button', { name: '查查看哪裡有人賣', exact: true }).tap();
    await expect(page).toHaveURL(/\/stall-items\?county=66000$/);
    // 還沒查過：只知道選了臺中市，不說它有沒有清單
    await expect(stallItems.chip('臺中市')).toHaveAccessibleName('臺中市');
    await stallItems.searchFor(STALL_SEARCH_DEMO.query);
    await expect(page.getByText('範圍：臺中市', { exact: true })).toBeVisible();
    await expect.poll(() => stallQueries(page)).toEqual([['地瓜球', '66000']]);
  });

  test('沒有清單的場地：整塊不出現（不放空卡片）', async ({ page, venue }) => {
    await installRequestLog(page);
    await venue.goto(DAJIA_TEMPLE.id);
    await expect(venue.heading(DAJIA_TEMPLE.name)).toBeVisible();
    await expect.poll(async () => (await loggedCalls(page, 'getVenueStallLists')).length).toBe(1);
    await page.waitForTimeout(500); // 示意資料的模擬延遲（120ms）過後才算「確定沒有」
    await expect(venue.sectionHeading('攤位營業項目')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '查查看哪裡有人賣' })).toHaveCount(0);
  });
});
