/**
 * 找攤位：篩選條件會更新結果；清單／地圖共用同一份結果。
 */
import { expect, test } from './fixtures';
import { BEITUN_WEEKDAY_NIGHT } from './support/demo';
import { escapeRegExp } from './support/text';

const MAX_FEE = 1000;

test.describe('找攤位', () => {
  test('套用「週六」＋攤費上限 NT$1,000 → 結果更新；清單／地圖切換不改變筆數', async ({ page, find }) => {
    await find.goto();
    const before = await find.resultCount();
    expect(before).toBeGreaterThan(0);
    // 篩選前，只在週一、四營業的夜市在清單裡（之後要確認它被篩掉）
    await expect(find.page.getByRole('button', { name: new RegExp(`^${escapeRegExp(BEITUN_WEEKDAY_NIGHT.name)}，`) })).toBeVisible();

    await test.step('選星期：週六', async () => {
      await expect(find.listModeTab).toHaveAttribute('aria-selected', 'true');
      await find.chooseOption('星期', '週六');
      await expect(find.filterChip('星期')).toHaveAccessibleName('星期，週六，已選取');
    });

    await test.step('再打開星期選單：網頁版也讀得出哪一天被選取（aria-checked）', async () => {
      await find.filterChip('星期').tap();
      await expect(find.optionRadio('週六')).toBeChecked();
      await expect(find.optionRadio('週日')).not.toBeChecked();
      await find.closeSheet();
      await expect(find.optionRadio('週六')).toBeHidden();
      await expect(find.filterChip('星期')).toHaveAccessibleName('星期，週六，已選取');
    });

    await test.step(`選攤位費上限：NT$${MAX_FEE.toLocaleString('en-US')} 以內`, async () => {
      await find.chooseOption('攤位費上限', 'NT$1,000 以內');
      await expect(find.filterChip('攤位費上限')).toHaveAccessibleName('攤位費上限，≤ NT$1,000／日，已選取');
    });

    let after = 0;
    await test.step('結果更新：筆數變少、仍有結果、每筆都符合條件', async () => {
      await expect.poll(() => find.resultCount(), { message: '篩選後的筆數應該少於篩選前' }).toBeLessThan(before);
      after = await find.resultCount();
      expect(after).toBeGreaterThan(0);

      await expect(page.getByRole('button', { name: new RegExp(`^${escapeRegExp(BEITUN_WEEKDAY_NIGHT.name)}，`) })).toHaveCount(0);

      // 每張卡片的「每營業日約 X（到 Y）元」最低估算都要在上限內
      const names = await find.venueCards().evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) {
        const m = name.match(/每營業日約 ([\d,]+)/);
        expect(m, `卡片缺少每營業日估算：${name}`).not.toBeNull();
        expect(Number((m as RegExpMatchArray)[1].replace(/,/g, '')), name).toBeLessThanOrEqual(MAX_FEE);
      }
    });

    await test.step('切到地圖模式：筆數相同、條件保留、操作列看得到「已顯示 N 筆」', async () => {
      await find.switchTo('map');
      await expect(find.webMapNotice).toBeVisible();
      await expect(find.mapModeVenueLinks).toHaveCount(after);
      // 沒有定位權限時操作列同時有「使用我的位置」提示與筆數（E2E.md 發現 2）
      await expect(page.getByRole('button', { name: /使用我的位置/ })).toBeVisible();
      expect(await find.resultCount()).toBe(after);
      await expect(find.filterChip('星期')).toHaveAccessibleName('星期，週六，已選取');
      await expect(find.filterChip('攤位費上限')).toHaveAccessibleName('攤位費上限，≤ NT$1,000／日，已選取');
    });

    await test.step('切回清單模式：筆數仍相同', async () => {
      await find.switchTo('list');
      expect(await find.resultCount()).toBe(after);
    });
  });
});
