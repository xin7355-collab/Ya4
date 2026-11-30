/**
 * Playwright E2E 設定（網頁版，手機尺寸）。
 *
 * 流程：`npm run e2e:build`（expo export --platform web → dist-e2e，示意資料模式）
 *      → `npm run e2e`（webServer 用 e2e/serve.mjs 提供 dist-e2e，SPA 後備到 index.html）。
 *
 * - 兩個裝置：iPhone 13（390×664）與 320px 寬的 iPhone SE（最窄的支援寬度），都用 Chromium。
 * - 只有 CI 會重試（retries: 2）；本機 0 次重試，才看得出不穩定的測試。
 * - 失敗時保留截圖、影片與 trace（CI 只在第一次重試錄 trace，省時間與空間）。
 * - 時區固定 Asia/Taipei、語系 zh-TW（CLAUDE.md §5.1：台灣固定 UTC+8）。
 */
import { defineConfig, devices } from '@playwright/test';

const isCI = Boolean(process.env.CI);
const PORT = Number(process.env.E2E_PORT ?? 4173);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts$/,
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 2 : undefined,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: isCI
    ? [['list'], ['github'], ['html', { outputFolder: 'playwright-report', open: 'never' }]]
    : [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: isCI ? 'on-first-retry' : 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'iphone-13',
      use: { ...devices['iPhone 13'], browserName: 'chromium' },
    },
    {
      name: 'iphone-se-320',
      use: {
        browserName: 'chromium',
        userAgent: devices['iPhone SE'].userAgent,
        viewport: { width: 320, height: 568 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: 'node e2e/serve.mjs dist-e2e',
    url: baseURL,
    env: { E2E_PORT: String(PORT) },
    reuseExistingServer: !isCI,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
