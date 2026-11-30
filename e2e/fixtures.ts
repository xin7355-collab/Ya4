/**
 * E2E 共用 fixture：
 * - `consoleGuard`（自動套用）：收集每個測試期間所有分頁的 console.error 與未攔截的例外（pageerror），
 *   測試結束時若有任何一筆就讓測試失敗，並把內容附在報告裡。
 *   「沒有 console 錯誤」是每一頁都要守的底線，不需要在每個 spec 自己寫。
 * - 頁面物件（Page Object）統一由這裡建立，spec 只描述使用者行為。
 */
import { test as base, expect, type ConsoleMessage, type Page } from '@playwright/test';

import { CountyPage } from './pages/CountyPage';
import { DistrictPage } from './pages/DistrictPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { FindPage } from './pages/FindPage';
import { HomePage } from './pages/HomePage';
import { SearchPage } from './pages/SearchPage';
import { VenuePage } from './pages/VenuePage';

interface Fixtures {
  consoleGuard: void;
  home: HomePage;
  county: CountyPage;
  district: DistrictPage;
  venue: VenuePage;
  find: FindPage;
  search: SearchPage;
  favorites: FavoritesPage;
}

function describeConsole(msg: ConsoleMessage, page: Page): string {
  const loc = msg.location();
  const where = loc.url ? ` @ ${loc.url}:${loc.lineNumber}` : '';
  return `[console.error] ${page.url()}\n${msg.text()}${where}`;
}

export const test = base.extend<Fixtures>({
  consoleGuard: [
    async ({ context }, use, testInfo) => {
      const problems: string[] = [];
      const watch = (page: Page) => {
        page.on('console', (msg) => {
          if (msg.type() === 'error') problems.push(describeConsole(msg, page));
        });
        page.on('pageerror', (err) => problems.push(`[pageerror] ${page.url()}\n${err.stack ?? err.message}`));
      };
      context.pages().forEach(watch);
      context.on('page', watch);

      await use();

      if (problems.length > 0) {
        await testInfo.attach('console-errors.txt', { body: problems.join('\n\n'), contentType: 'text/plain' });
      }
      expect(problems, `瀏覽過的頁面出現 ${problems.length} 筆 console 錯誤／未攔截例外`).toEqual([]);
    },
    { auto: true },
  ],
  home: async ({ page }, use) => use(new HomePage(page)),
  county: async ({ page }, use) => use(new CountyPage(page)),
  district: async ({ page }, use) => use(new DistrictPage(page)),
  venue: async ({ page }, use) => use(new VenuePage(page)),
  find: async ({ page }, use) => use(new FindPage(page)),
  search: async ({ page }, use) => use(new SearchPage(page)),
  favorites: async ({ page }, use) => use(new FavoritesPage(page)),
});

export { expect };
