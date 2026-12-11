/**
 * E2E 共用 fixture：
 * - `consoleGuard`（自動套用）：收集每個測試期間所有分頁的 console.error 與未攔截的例外（pageerror），
 *   測試結束時若有任何一筆就讓測試失敗，並把內容附在報告裡。
 *   「沒有 console 錯誤」是每一頁都要守的底線，不需要在每個 spec 自己寫。
 * - 頁面物件（Page Object）統一由這裡建立，spec 只描述使用者行為。
 */
import { test as base, expect, type ConsoleMessage, type Page } from '@playwright/test';

import { CountyPage } from './pages/CountyPage';
import { DemoBanner } from './pages/DemoBanner';
import { DistrictPage } from './pages/DistrictPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { FindPage } from './pages/FindPage';
import { HomePage } from './pages/HomePage';
import { NetworkBanner } from './pages/NetworkBanner';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { StallItemsPage } from './pages/StallItemsPage';
import { VenuePage } from './pages/VenuePage';

interface Fixtures {
  consoleGuard: void;
  home: HomePage;
  county: CountyPage;
  district: DistrictPage;
  venue: VenuePage;
  find: FindPage;
  search: SearchPage;
  stallItems: StallItemsPage;
  favorites: FavoritesPage;
  profile: ProfilePage;
  network: NetworkBanner;
  demoBanner: DemoBanner;
}

function describeConsole(msg: ConsoleMessage, page: Page): string {
  const loc = msg.location();
  const where = loc.url ? ` @ ${loc.url}:${loc.lineNumber}` : '';
  return `[console.error] ${page.url()}\n${msg.text()}${where}`;
}

export const test = base.extend<Fixtures>({
  consoleGuard: [
    async ({ context }, provide, testInfo) => {
      const problems: string[] = [];
      const watch = (page: Page) => {
        page.on('console', (msg) => {
          if (msg.type() === 'error') problems.push(describeConsole(msg, page));
        });
        page.on('pageerror', (err) => problems.push(`[pageerror] ${page.url()}\n${err.stack ?? err.message}`));
      };
      context.pages().forEach(watch);
      context.on('page', watch);

      await provide();

      if (problems.length > 0) {
        await testInfo.attach('console-errors.txt', { body: problems.join('\n\n'), contentType: 'text/plain' });
      }
      expect(problems, `瀏覽過的頁面出現 ${problems.length} 筆 console 錯誤／未攔截例外`).toEqual([]);
    },
    { auto: true },
  ],
  // 頁面物件 fixture：Playwright 傳進來的第二個參數習慣叫 `use`，但 eslint-plugin-react-hooks 會把
  // 名為 `use` 的呼叫當成 React 19 的 use() Hook，在 home、county… 這些函式裡報 rules-of-hooks。
  // 參數名稱 Playwright 不在意，所以改叫 `provide`，不用關掉規則。
  home: async ({ page }, provide) => provide(new HomePage(page)),
  county: async ({ page }, provide) => provide(new CountyPage(page)),
  district: async ({ page }, provide) => provide(new DistrictPage(page)),
  venue: async ({ page }, provide) => provide(new VenuePage(page)),
  find: async ({ page }, provide) => provide(new FindPage(page)),
  search: async ({ page }, provide) => provide(new SearchPage(page)),
  stallItems: async ({ page }, provide) => provide(new StallItemsPage(page)),
  favorites: async ({ page }, provide) => provide(new FavoritesPage(page)),
  profile: async ({ page }, provide) => provide(new ProfilePage(page)),
  network: async ({ page }, provide) => provide(new NetworkBanner(page)),
  demoBanner: async ({ page }, provide) => provide(new DemoBanner(page)),
});

export { expect };
