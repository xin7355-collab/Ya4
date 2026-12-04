/**
 * 攤位費保守規則（創辦人核准；ADV-03）：租金按檔計價時不給每營業日估算，
 * 改顯示原始租金與「無法換算每營業日」，不能只用清潔費等小項湊出「約 NT$x／營業日」。
 */
import { expect, test } from './fixtures';
import { FEE_DISCLAIMER } from './pages/VenuePage';
import { DAJIA_TEMPLE, DALI_NIGHT, NANTUN_EVENING } from './support/demo';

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
