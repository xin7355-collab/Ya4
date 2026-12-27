/**
 * 卡片寫出現況（APP_SPEC §4.0；src/lib/cardNote.ts）：場地說明的開頭約兩行，點進去看得到全文。
 *
 * 為什麼：市場正在改建、這裡是中繼市場、只有特定身分才能申請，都寫在場地說明裡，以前要點進場地頁才看得到；
 * 卡片和一般市場長得一樣，攤販會照卡片白跑一趟。
 * 示意資料：霧峰公有市場的說明有兩句，卡片放不下，只寫第一句。
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { DEMO_COUNTY, EAST_MARKET, WUFENG_MARKET } from './support/demo';
import { emulateFontScale, findTruncatedText, installFontScale, LARGEST_ACCESSIBILITY_SCALE } from './support/fontScale';
import { findHorizontalOverflow } from './support/layout';

const { cardNote, description, district: WUFENG, name } = WUFENG_MARKET;
/** 東區公有零售市場的說明只有一句，放得下（結尾的句號不寫） */
const EAST_NOTE = '同一棟市場早上是早市、傍晚是黃昏市場，兩個時段的攤位分開出租';

/** 那段字畫出來了、沒有被切掉，讀螢幕軟體也念得到；上緣在名稱下面、下緣在攤位費上面 */
async function expectNoteOnCard(card: Locator) {
  await expect(card.getByText(cardNote, { exact: true })).toBeVisible();
  await expect(card).toHaveAccessibleName(new RegExp(`^${name}，.*，${cardNote}，`));
  const title = await card.getByText(name, { exact: true }).boundingBox();
  const note = await card.getByText(cardNote, { exact: true }).boundingBox();
  const fee = await card.getByText(/^(約 |[月季日]租 )?NT\$/).first().boundingBox();
  if (!title || !note || !fee) throw new Error('卡片上看不到名稱、現況或攤位費');
  expect(note.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(fee.y).toBeGreaterThanOrEqual(note.y + note.height);
}

async function expectNoOverflow(page: Page) {
  const overflow = await findHorizontalOverflow(page);
  expect(overflow.offenders, `超出 ${overflow.viewportWidth}px 視窗的元素`).toEqual([]);
}

test.describe('卡片寫出現況', () => {
  test('找攤位、首頁的清單：放得下的整段寫，太長的斷在標點加「…」', async ({ page, find, home }) => {
    // 清單是虛擬化的：畫面拉高，一次畫出全部卡片
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 390, height: 7000 });
    await find.goto();
    await expect(find.venueCards()).toHaveCount(13);
    await expectNoteOnCard(find.venueCard(name));
    await expect(find.venueCard(EAST_MARKET.name).getByText(EAST_NOTE, { exact: true })).toBeVisible();
    await expectNoOverflow(page);

    await home.goto();
    await home.listModeTab.tap();
    await expectNoteOnCard(page.getByRole('button', { name: new RegExp(`^${name}，`) }));
  });

  test('鄉鎮市區頁：卡片同一段字；點進去看得到全文', async ({ page, district }) => {
    await district.goto(WUFENG.code);
    const card = district.venueCard(name);
    await expectNoteOnCard(card);
    await expectNoOverflow(page);
    await card.tap();
    await expect(page.getByText(description, { exact: true })).toBeVisible();
  });

  test('縣市頁的地圖摘要卡：同一段字', async ({ page, county }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await county.openVenueMarker(EAST_MARKET.name);
    await expect(county.bottomCard.getByText(EAST_NOTE, { exact: true })).toBeVisible();
  });

  test('字放到最大：現況整段看得到，沒有被畫面再切一次', async ({ page, district }) => {
    await installFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    await district.goto(WUFENG.code);
    await expect(district.venueCard(name).getByText(cardNote, { exact: true })).toBeVisible();
    await emulateFontScale(page, LARGEST_ACCESSIBILITY_SCALE);
    expect(await findTruncatedText(page), '被截成「…」的字').toEqual([]);
    await expectNoOverflow(page);
  });
});
