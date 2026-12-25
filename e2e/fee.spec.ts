/**
 * 攤位費保守規則（創辦人核准；ADV-03）：租金按檔計價時不給每營業日估算，
 * 改顯示原始租金與「無法換算每營業日」，不能只用清潔費等小項湊出「約 NT$x／營業日」。
 */
import { expect, test } from './fixtures';
import { FEE_DISCLAIMER } from './pages/VenuePage';
import { DAJIA_TEMPLE, DALI_NIGHT, EAST_MARKET, NANTUN_EVENING, NORTH_NIGHT, SHALU_BARE } from './support/demo';

test.describe('攤位費：租金按檔計價', () => {
  test('場地頁：估算區顯示「無法換算每營業日」與原始租金，沒有「約 NT$…／營業日」', async ({ venue }) => {
    await venue.goto(DAJIA_TEMPLE.id);
    await expect(venue.heading(DAJIA_TEMPLE.name)).toBeVisible();
    await expect(venue.feeSection).toBeVisible();
    await expect(venue.feeSection.getByText('無法換算每營業日', { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText(`租金：${DAJIA_TEMPLE.rawRent}`, { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText('租金按檔計價，無法換算每營業日，請以租金原始金額評估成本。')).toBeVisible();
    await expect(venue.feeSection.getByText(/^約 NT\$[\d,]+(–[\d,]+)?／營業日$/)).toHaveCount(0);
    await expect(venue.feeSection.getByText(new RegExp(`^${FEE_DISCLAIMER}`))).toBeVisible();
  });

  test('鄉鎮市區清單的卡片：「按檔 NT$1,500／檔」＋「無法換算每營業日」，VoiceOver 唸「每檔租金」', async ({ district }) => {
    await district.goto(DAJIA_TEMPLE.district.code);
    const card = district.venueCard(DAJIA_TEMPLE.name);
    await expect(card).toBeVisible();
    await expect(card.getByText(DAJIA_TEMPLE.rawRent, { exact: true })).toBeVisible();
    await expect(card.getByText('無法換算每營業日', { exact: true })).toBeVisible();
    await expect(card).toHaveAccessibleName(/每檔租金 1500 元，無法換算每營業日/);
  });
});

test.describe('沒有攤位費資料的場地（正式資料九成以上是這樣）', () => {
  // 2026-12-25 以前卡片一律寫「攤位費見詳情」，點進去卻什麼都沒有：攤販要一家一家點開才知道白跑
  test('清單卡片直接寫「尚無攤位費資料」，點進去的說法一樣；整區沒有「攤位費見詳情」', async ({ page, district, venue }) => {
    await district.goto(SHALU_BARE.district.code);
    const card = district.venueCard(SHALU_BARE.name);
    await expect(card.getByText('尚無攤位費資料', { exact: true })).toBeVisible();
    await expect(card, 'VoiceOver 也唸得到').toHaveAccessibleName(/，尚無攤位費資料/);
    await expect(page.getByText('攤位費見詳情')).toHaveCount(0);

    await card.tap();
    await expect(venue.heading(SHALU_BARE.name)).toBeVisible();
    await expect(venue.sectionHeading('攤位費')).toBeVisible();
    await expect(page.getByText('尚無攤位費資料。知道收費方式嗎？歡迎到「投稿」分頁提供。', { exact: true })).toBeVisible();
  });

  test('找攤位的卡片也一樣；設了攤位費上限就不列（不知道貴不貴）', async ({ page, find }) => {
    // 清單是虛擬化的：畫面拉高，一次畫出全部卡片
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 390, height: 4000 });
    await find.goto();
    const card = find.venueCard(SHALU_BARE.name);
    await expect(card).toHaveAccessibleName(/，尚無攤位費資料/);
    // 有方案、只是換算不出每營業日的（大甲：按檔）照舊請攤販進詳情看
    await expect(find.venueCard(DAJIA_TEMPLE.name)).toHaveAccessibleName(/，攤位費見詳情/);

    await find.chooseOption('攤位費上限', 'NT$2,000 以內');
    await find.waitForSettled();
    await expect(card).toHaveCount(0);
  });
});

test.describe('攤位費方案的來源與日期', () => {
  // DESIGN.md 的日期寫法是「2026/11/02」：以前確認日期是 2026-11-18、觀察日期是 2026/11/18，同一行兩種寫法
  test('方案最下面寫出方案自己的來源與確認日期（2026/11/18 寫法）', async ({ venue }) => {
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    await expect(venue.feeSection.getByText(DALI_NIGHT.feeCaption, { exact: true })).toBeVisible();
  });

  test('確認日期與觀察日期同一種寫法；舊寫法 YYYY-MM-DD 不出現在攤位費區', async ({ venue }) => {
    await venue.goto(NANTUN_EVENING.id);
    await expect(venue.heading(NANTUN_EVENING.name)).toBeVisible();
    await expect(venue.feeSection.getByText(NANTUN_EVENING.feeCaption, { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText(/\d{4}-\d{2}-\d{2}/)).toHaveCount(0);
  });
});

test.describe('攤位費方案的備註', () => {
  // 備註是給攤販看的（申請資格、金額依攤位不同、可能已經租出去）。2026-12-25 以前資料有抓、畫面沒畫出來，
  // 正式資料 71 個方案的備註攤販全都看不到。
  test('只有一個方案：備註寫在方案卡裡，不寫「都適用」', async ({ venue }) => {
    await venue.goto(NORTH_NIGHT.id);
    await expect(venue.heading(NORTH_NIGHT.name)).toBeVisible();
    await expect(venue.feeSection.getByText(`備註：${NORTH_NIGHT.feeNote}`, { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText(/個方案都適用/)).toHaveCount(0);
  });

  test('每個方案的備註都一樣：只在最後一張卡後面寫一次，寫明幾個方案都適用', async ({ venue }) => {
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    const shared = venue.feeSection.getByText(`備註（以上 ${EAST_MARKET.feePlanCount} 個方案都適用）：${EAST_MARKET.feeNote}`, {
      exact: true,
    });
    await expect(shared).toBeVisible();
    await expect(venue.feeSection.getByText(EAST_MARKET.feeNote)).toHaveCount(1);
    const lastPlan = await venue.feeSection.getByText(EAST_MARKET.lastFeePlanLabel, { exact: true }).boundingBox();
    const note = await shared.boundingBox();
    const disclaimer = await venue.feeSection.getByText(new RegExp(`^${FEE_DISCLAIMER}`)).boundingBox();
    expect(note!.y, '寫在最後一張方案卡後面').toBeGreaterThan(lastPlan!.y);
    expect(note!.y, '寫在免責前面').toBeLessThan(disclaimer!.y);
  });

  test('沒有備註的方案不出現空的「備註」', async ({ venue }) => {
    await venue.goto(DAJIA_TEMPLE.id);
    await expect(venue.heading(DAJIA_TEMPLE.name)).toBeVisible();
    await expect(venue.feeSection.getByText(/備註/)).toHaveCount(0);
  });
});
