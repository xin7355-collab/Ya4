/**
 * 搜尋：「台」與「臺」互通（normalizeZh），兩種寫法都要找到官方名稱「臺中市」。
 */
import { expect, test } from './fixtures';
import { PILOT } from './support/demo';

for (const query of ['台中', '臺中']) {
  test(`搜尋「${query}」找得到${PILOT.name}，點下去進縣市頁`, async ({ page, home, search, county }) => {
    await home.goto();
    await home.searchEntry.tap();
    await expect(search.input).toBeVisible();

    await search.searchFor(query);
    await expect(search.countySection).toBeVisible();
    const result = search.countyResult(PILOT.name);
    await expect(result).toBeVisible();
    await expect(result).toHaveAccessibleName(`${PILOT.name} ${PILOT.districtCount} 個鄉鎮市區`);

    await result.tap();
    await expect(page).toHaveURL(new RegExp(`/county/${PILOT.code}$`));
    await county.expectLoaded(PILOT.name);
  });
}
