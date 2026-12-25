/// <reference types="node" />
// ↑ TypeScript 6 預設不載入 @types/node；這個測試要讀 seed 檔（node:fs），在這裡明確引用
/**
 * 縣市頁＋鄉鎮市區頁驗收（APP_SPEC §4.2、§4.3）：
 * - 臺中市 29 區，名稱與 supabase/seed/01_admin_areas.sql 一致（地圖資產與 seed 由同一支產生器產生，不一致＝資產過期）
 * - 有資料的區依場地數排前面；0 筆的區預設收合成「其他 N 區尚無資料」，展開後列出、再按收合
 * - 點區名或地圖區塊都能進鄉鎮市區頁；收合起來的 0 筆區，從展開的清單或地圖都進得去
 * - 分類磚的數字＝點磚後的清單筆數：縣市頁是各區件數加總，鄉鎮市區頁是場地卡片數
 * - 「其他」以不重複場地計數：中區綠川文創市集有「假日市集」＋「日間市場」兩個時段，中區的「其他」是 1 不是 2
 *
 * 修好之前的樣子：29 區全部列出（有資料的區被一長串「尚無收錄場地」夾著）；「其他」磚把四種其他類時段相加，
 * 同一場地有兩種其他類時段時磚上的數字比點下去的清單多。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from './fixtures';
import type { TileLabel } from './pages/CountyPage';
import { EAST_DISTRICT, DEMO_COUNTY } from './support/demo';

const TILES: readonly TileLabel[] = ['早市', '黃昏市場', '夜市', '其他'];

/** 中區：綠川文創市集同時有「假日市集」與「日間市場」兩個時段（都算「其他」磚；src/data/demo/venues.ts） */
const CENTRAL = { code: '66000010', name: '中區' } as const;

/** seed 裡某縣市的各區（代碼、名稱），依代碼排序 */
function seedDistricts(countyCode: string): { code: string; name: string }[] {
  const sql = readFileSync(path.resolve(__dirname, '..', 'supabase', 'seed', '01_admin_areas.sql'), 'utf8');
  const re = new RegExp(`\\('(${countyCode}\\d{3})', '${countyCode}', '([^']+)'`, 'g');
  return Array.from(sql.matchAll(re), (m) => ({ code: m[1], name: m[2] }));
}

const SEED = seedDistricts(DEMO_COUNTY.code);

test.describe(`縣市頁（${DEMO_COUNTY.name}）：鄉鎮市區清單`, () => {
  test('29 區名稱與 seed 一致；有資料的區依場地數排前面，0 筆的區預設收合，展開後列出、再按收合', async ({ county }) => {
    expect(SEED, 'seed 的臺中市區數').toHaveLength(DEMO_COUNTY.districtCount);

    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);

    const toggle = county.emptyDistrictsToggle;
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const listed = await county.districtRowEntries();

    await test.step('預設只列有資料的區，依場地數多到少', async () => {
      expect(listed.length).toBeGreaterThan(0);
      for (const row of listed) expect(row.count, `${row.name}：${row.detail}`).toBeGreaterThan(0);
      const counts = listed.map((r) => r.count ?? 0);
      expect(counts).toEqual([...counts].sort((a, b) => b - a));
    });

    await test.step('收合列的「其他 N 區」＋列出的區＝29 區', async () => {
      const hidden = Number((await toggle.textContent())?.match(/^其他 (\d+) 區尚無資料$/)?.[1]);
      expect(listed.length + hidden).toBe(DEMO_COUNTY.districtCount);
    });

    await test.step('展開：29 區全部列出，名稱與 seed 一致；新出現的都是「尚無收錄場地」', async () => {
      await toggle.tap();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(county.districtRows).toHaveCount(DEMO_COUNTY.districtCount);
      const all = await county.districtRowEntries();
      expect(all.map((r) => r.name).sort()).toEqual(SEED.map((d) => d.name).sort());
      expect(all.slice(0, listed.length)).toEqual(listed);
      for (const row of all.slice(listed.length)) expect(row.detail, row.name).toBe('尚無收錄場地');
    });

    await test.step('再按一次收合', async () => {
      await toggle.tap();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(county.districtRows).toHaveCount(listed.length);
    });
  });

  test('點區名或地圖區塊都能進鄉鎮市區頁；收合起來的 0 筆區，從展開的清單或地圖也進得去', async ({
    page,
    county,
    district,
  }) => {
    const heping = SEED.find((d) => d.name === '和平區');
    const xinshe = SEED.find((d) => d.name === '新社區');
    if (!heping || !xinshe) throw new Error('seed 找不到和平區或新社區');

    await test.step(`清單：點「${EAST_DISTRICT.name}」`, async () => {
      await county.goto(DEMO_COUNTY.code);
      await county.openDistrict(EAST_DISTRICT.name);
      await expect(page).toHaveURL(new RegExp(`/district/${EAST_DISTRICT.code}$`));
      await expect(district.heading(EAST_DISTRICT.name)).toBeVisible();
    });

    await test.step(`清單：展開 0 筆的區，點「${xinshe.name}」`, async () => {
      await county.goto(DEMO_COUNTY.code);
      await county.emptyDistrictsToggle.tap();
      await county.openDistrict(xinshe.name);
      await expect(page).toHaveURL(new RegExp(`/district/${xinshe.code}$`));
      await expect(district.heading(xinshe.name)).toBeVisible();
      await expect(page.getByText('這一區還沒有收錄場地', { exact: true })).toBeVisible();
    });

    await test.step(`地圖：點「${heping.name}」的區塊（清單上它收合著）`, async () => {
      await county.goto(DEMO_COUNTY.code);
      await county.expectLoaded(DEMO_COUNTY.name);
      await county.tapMapDistrict(heping.name);
      await expect(page).toHaveURL(new RegExp(`/district/${heping.code}$`));
      await expect(district.heading(heping.name)).toBeVisible();
    });
  });

  test(`「在${DEMO_COUNTY.name}找攤位」→ 找攤位分頁`, async ({ page, county, find }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await page.getByRole('button', { name: `在${DEMO_COUNTY.name}找攤位`, exact: true }).tap();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(find.filterChip('星期')).toBeVisible();
    // 帶入縣市篩選（ADR-0019）：chip 與狀態文字都說只看這個縣市
    await expect(find.filterChip('縣市')).toHaveAccessibleName(`縣市，${DEMO_COUNTY.name}，已選取`);
    await expect(find.status).toHaveText(new RegExp(`^${DEMO_COUNTY.name}・`));
    expect(await find.resultCount()).toBeGreaterThan(0);
  });
});

test.describe('分類磚：磚上的數字＝點磚後的清單筆數（APP_SPEC §4.3）', () => {
  test('縣市頁：每個磚的數字＝點磚後清單上各區件數的加總；0 筆的區收合成「其他 N 區沒有「…」的資料」', async ({
    page,
    county,
  }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    for (const label of TILES) {
      await test.step(label, async () => {
        const n = await county.sessionTileCount(label);
        await county.sessionTile(label).tap();
        await expect(county.sessionTile(label)).toHaveAccessibleName(/，已篩選$/);
        await expect(page.getByText(`顯示有「${label}」的場地數`, { exact: true })).toBeVisible();
        await expect
          .poll(async () => (await county.districtRowEntries()).reduce((sum, r) => sum + (r.count ?? 0), 0))
          .toBe(n);
        await expect(county.emptyDistrictsToggle).toHaveText(new RegExp(`區沒有「${label}」的資料$`));
        // 再點一次取消篩選
        await county.sessionTile(label).tap();
        await expect(county.sessionTile(label)).not.toHaveAccessibleName(/已篩選/);
      });
    }
  });

  test('鄉鎮市區頁：每個有資料的區、每個磚的數字＝點磚後的場地卡片數；中區「其他」是 1（同一場地兩種其他類時段只算一次）', async ({
    county,
    district,
  }) => {
    await county.goto(DEMO_COUNTY.code);
    await county.expectLoaded(DEMO_COUNTY.name);
    await expect(county.emptyDistrictsToggle).toBeVisible();
    const withData = await county.districtRowEntries();
    expect(withData.map((r) => r.name)).toContain(CENTRAL.name);

    for (const row of withData) {
      const code = SEED.find((d) => d.name === row.name)?.code;
      if (!code) throw new Error(`seed 找不到「${row.name}」`);
      await test.step(`${row.name}（${row.count} 個場地）`, async () => {
        await district.goto(code);
        await expect(district.heading(row.name)).toBeVisible();
        await expect(district.venueCards).toHaveCount(row.count ?? 0);
        for (const label of TILES) {
          const n = await district.sessionTileCount(label);
          await district.filterBySession(label);
          await expect(district.venueCards, `${row.name}「${label}」`).toHaveCount(n);
          if (row.name === CENTRAL.name && label === '其他') expect(n, '中區「其他」以不重複場地計數').toBe(1);
        }
      });
    }
  });
});
