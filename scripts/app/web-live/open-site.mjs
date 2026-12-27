/**
 * 發佈前，用手機大小的瀏覽器把做好的網站打開一次（ADR-0022）：示意版與正式版放在同一個資料夾、同一個網域底下，
 * 各自對不對，只有真的打開才知道。網址路徑、404 轉址、資料檔、示意版有沒有被換掉，任何一項不對就不發佈。
 *
 * 用法：node scripts/app/web-live/open-site.mjs <網站資料夾> <正式版的網址> [chromium|webkit]
 *   例：node scripts/app/web-live/open-site.mjs dist-pages https://xin7355-collab.github.io/Ya4/app/ webkit
 * GitHub 上用 webkit（Safari 的核心）：攤販多半用 iPhone 打開，其他測試（e2e/）用的是 Chromium。
 * 紀錄是公開的：只印檢查的項目，不印場地名稱。結束碼：0 都對、1 有一項不對、2 參數不對。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { chromium, devices, webkit } from '@playwright/test';

import { servePages } from './pages-server.mjs';

const [siteDir, url, browserName = 'chromium'] = process.argv.slice(2);
const engine = { chromium, webkit }[browserName];
if (!siteDir || !url || !/^https:\/\/[^/]+\/[^/]+\/app\/$/.test(url) || !engine) {
  console.error('用法：node scripts/app/web-live/open-site.mjs <網站資料夾> <正式版的網址（https://…/app/）> [chromium|webkit]');
  process.exit(2);
}
const appPath = new URL(url).pathname;
const basePath = appPath.replace(/app\/$/, '');
const readJson = (name) => JSON.parse(readFileSync(join(siteDir, 'app/data', name), 'utf8'));
const { sample, venues: total } = readJson('meta.json');
const { venue } = readJson(`venue/${sample}.json`);

const site = await servePages({ root: siteDir, basePath });
const browser = await engine.launch();

/** 每一項都用新的瀏覽器開（沒有快取、沒有上一頁），回報錯誤與連到哪裡 */
async function check(name, path, run) {
  const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const requests = [];
  const errors = [];
  page.on('request', (r) => requests.push(new URL(r.url())));
  page.on('pageerror', (e) => errors.push(e.name));
  let reason = null;
  try {
    await page.goto(`${site.origin}${path}`);
    await run(page, requests.map((r) => r.pathname));
    const outside = requests.filter((r) => r.protocol.startsWith('http') && r.origin !== site.origin).length;
    if (outside > 0) reason = `連到網站以外的地方 ${outside} 次（這一版不應該連資料庫）`;
    else if (errors.length > 0) reason = `程式出錯（${errors[0]}）`;
  } catch (error) {
    // Playwright 的錯誤會把網頁上的字一起印出來：只留第一行的種類
    reason = String(error?.message ?? error).split('\n')[0].replace(/「[^」]*」|"[^"]*"|'[^']*'/g, '…').slice(0, 120);
  }
  await context.close();
  console.log(reason === null ? `✓ ${name}` : `✗ ${name}：${reason}`);
  return reason === null;
}

const expect = (ok, reason) => {
  if (!ok) throw new Error(reason);
};
/** 從網址直接打開縣市頁時，底下還疊著（看不到的）首頁：只看畫面上那一條 */
const demoBanner = (page) => page.getByTestId('demo-mode-banner').filter({ visible: true });

const results = [
  await check('正式版首頁：各縣市都有件數，不是示意資料', appPath, async (page) => {
    await page.getByText('臺北市').first().waitFor();
    expect((await demoBanner(page).count()) === 0, '出現「目前顯示示意資料」');
  }),
  await check('從分享的連結打開場地頁：直接看到那個場地，不用先下載整份資料', `${appPath}venue/${sample}/`, async (page, paths) => {
    await page.getByRole('heading', { name: venue.name, exact: true }).first().waitFor();
    expect(!paths.some((p) => p.endsWith('/venues.json')), '下載了整份資料');
  }),
  await check('重新整理縣市頁：404.html 轉回正式版的同一頁', `${appPath}county/63000`, async (page) => {
    await page.waitForURL((u) => u.pathname === `${appPath}county/63000`);
    await page.getByRole('heading', { name: '臺北市', exact: true }).first().waitFor();
  }),
  await check('我的：寫著正式資料與整理時間，沒有不會動的統計開關', `${appPath}?to=profile`, async (page) => {
    await page.getByText('正式資料', { exact: true }).first().waitFor();
    await page.getByText(/^資料整理時間：\d{4}\/\d{2}\/\d{2}/).waitFor();
    expect((await page.getByLabel('分享匿名使用統計').count()) === 0, '出現統計開關');
  }),
  await check('每天的整理停了好幾天：每一頁都說資料是哪一天的', appPath, async (page) => {
    const old = page.getByText(/整理的，之後的變動還沒有更新進來$/).filter({ visible: true });
    await page.getByText('臺北市').first().waitFor();
    expect((await old.count()) === 0, '資料是剛剛整理的，不應該出現');
    await page.clock.setFixedTime(Date.now() + 4 * 24 * 60 * 60 * 1000);
    await page.reload();
    await old.waitFor();
  }),
  await check('收藏：正式版和示意版分開存', `${appPath}venue/${sample}/`, async (page) => {
    await page.getByRole('button', { name: '加入收藏', exact: true }).click();
    await page.getByRole('button', { name: '取消收藏', exact: true }).waitFor();
    await page.goto(`${site.origin}${appPath}?to=favorites`);
    await page.getByText(venue.name, { exact: true }).first().waitFor();
    await page.goto(`${site.origin}${basePath}favorites`);
    await page.getByText('還沒有收藏', { exact: true }).waitFor();
  }),
  await check('示意版還在原本的網址，標著示意資料', basePath, async (page) => {
    await demoBanner(page).waitFor();
  }),
  await check('示意版重新整理縣市頁，還是示意版', `${basePath}county/66000`, async (page) => {
    await demoBanner(page).waitFor();
    expect(new URL(page.url()).pathname === `${basePath}county/66000`, '網址被換掉了');
  }),
];
await browser.close();
site.close();
const failed = results.filter((ok) => !ok).length;
if (failed > 0) {
  console.log(`::error title=網站打開來不對，沒有發佈::${results.length} 項裡有 ${failed} 項不對（上面打 ✗ 的）。網站維持上一版。`);
  process.exit(1);
}
console.log(`${results.length} 項都對（正式版 ${total} 個場地）`);
