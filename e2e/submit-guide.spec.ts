/**
 * 投稿說明頁（APP_SPEC §4.8.1，P1）：
 * - 說明文字和 src/constants/submitGuide.ts 一字不差（收什麼、不收什麼、下一版怎麼回報）；文字本身的收錄規則由
 *   jest `src/constants/__tests__/submitGuide.test.ts` 釘住
 * - **不寫入任何資料**：從分頁點進來、捲到底、再讓時間走一分鐘（快取存檔與統計送出的計時器都跑過），
 *   資料層 0 次呼叫（＝正式版 0 個 RPC）、手機儲存（localStorage）一個字都沒變、瀏覽器沒有送出任何 GET 以外的請求；
 *   唯一送出的是匿名使用統計 report_opened（ADR-0008；示意資料模式由測試的 hook 記在記憶體，不連網路）
 * - 相關政策：「內容政策」「隱私權政策」開的是 policies.ts 的網址（政策頁本身見 content-policy.spec.ts、privacy-policy.spec.ts）
 * - 「從場地頁進來時，外部連結帶入場地名與 short_id」：等創辦人決定聯絡管道（ROADMAP「決策待辦」第 7 項），這裡先不測
 */
import type { Page } from '@playwright/test';

import {
  SUBMIT_ACCEPTS,
  SUBMIT_ACCEPTS_NOTE,
  SUBMIT_COMING_SOON_BODY,
  SUBMIT_COMING_SOON_TITLE,
  SUBMIT_REJECTS,
  SUBMIT_STEPS,
} from '../src/constants/submitGuide';
import { CONTENT_POLICY_URL, PRIVACY_POLICY_URL } from '../src/constants/policies';
import { expect, test } from './fixtures';
import { installRequestLog, loggedCalls } from './support/requestLog';
import { readQueryCache } from './support/storage';

const HOOK = '__VENDORLIFE_ANALYTICS_E2E__';
const OPENED = '__VENDORLIFE_OPENED_E2E__';

interface SentPayload {
  p_events: { event: string; props: Record<string, unknown> }[];
}
interface Hook {
  sent: SentPayload[];
  flush?: () => Promise<void>;
  state?: () => { installId: string | null };
}

/** 匿名統計改成「記在記憶體」的送出方式（App 讀到這個全域變數才會用），測試讀得到送了什麼 */
async function installAnalyticsHook(page: Page) {
  await page.addInitScript((key) => {
    (window as unknown as Record<string, unknown>)[key] = { sent: [] };
  }, HOOK);
}
const sentEvents = (page: Page) =>
  page.evaluate(
    (key) => (window as unknown as Record<string, Hook>)[key].sent.flatMap((p) => p.p_events.map((e) => ({ event: e.event, props: e.props }))),
    HOOK,
  );
const flushAnalytics = (page: Page) => page.evaluate((key) => (window as unknown as Record<string, Hook>)[key].flush?.(), HOOK);
const installId = (page: Page) =>
  page.evaluate((key) => (window as unknown as Record<string, Hook>)[key].state?.().installId ?? null, HOOK);

/** localStorage 的全部內容（鍵與值） */
const storageSnapshot = (page: Page) =>
  page.evaluate(() => {
    const out: Record<string, string | null> = {};
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k !== null) out[k] = localStorage.getItem(k);
    }
    return out;
  });

const lastStep = () => `${SUBMIT_STEPS.length}. ${SUBMIT_STEPS[SUBMIT_STEPS.length - 1]}`;

test.describe('投稿說明頁（APP_SPEC §4.8.1）', () => {
  test('說明文字與 submitGuide.ts 一字不差：收什麼、不收什麼（含頂讓／轉租／收訂金）、下一版怎麼回報', async ({ page }) => {
    await page.goto('/submit');
    const shown = (text: string) => page.getByText(text, { exact: true });

    await expect(page.getByRole('heading', { name: '投稿', exact: true })).toBeVisible();
    await expect(shown(SUBMIT_COMING_SOON_TITLE)).toBeVisible();
    await expect(shown(SUBMIT_COMING_SOON_BODY)).toBeVisible();

    await expect(page.getByRole('heading', { name: '我們收什麼', exact: true })).toBeVisible();
    for (const t of SUBMIT_ACCEPTS) await expect(shown(t)).toBeVisible();
    await expect(shown(SUBMIT_ACCEPTS_NOTE)).toBeVisible();

    await expect(page.getByRole('heading', { name: '我們不收什麼', exact: true })).toBeVisible();
    for (const t of SUBMIT_REJECTS) await expect(shown(t)).toBeVisible();

    await expect(page.getByRole('heading', { name: '下一版怎麼回報', exact: true })).toBeVisible();
    for (const [i, t] of SUBMIT_STEPS.entries()) await expect(shown(`${i + 1}. ${t}`)).toBeVisible();
  });

  test('不寫入任何資料：資料層 0 次呼叫、手機儲存不變、沒有 GET 以外的請求；送出的只有一筆匿名統計 report_opened', async ({
    page,
    home,
  }) => {
    await installRequestLog(page);
    await installAnalyticsHook(page);
    await page.clock.install();
    const nonGet: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET') nonGet.push(`${r.method()} ${r.url()}`);
    });

    await test.step('先開首頁，等它讀完、存好、統計送出開場的事件（之後的變化才算投稿頁造成的）', async () => {
      await home.goto();
      await expect(home.title).toBeVisible();
      await expect.poll(() => readQueryCache(page)).toContain('county-counts');
      await expect.poll(() => installId(page)).not.toBeNull();
      // 快取存檔有 1 秒節流：讀完之後可能還有一次排在後面的存檔（內容一樣、只差存檔時間），
      // 不等它寫完就記基準，會把首頁的存檔算到投稿頁頭上；節流最多等兩輪，給 3 秒
      await page.clock.runFor(3_000);
      await flushAnalytics(page);
    });
    const callsBefore = (await loggedCalls(page)).length;
    const storageBefore = await storageSnapshot(page);
    const eventsBefore = (await sentEvents(page)).length;

    await test.step('點「投稿」分頁、捲到最後一段，再讓時間走一分鐘', async () => {
      await page.getByRole('tab', { name: '投稿' }).tap();
      await expect(page).toHaveURL(/\/submit$/);
      const bottom = page.getByText(lastStep(), { exact: true });
      await bottom.scrollIntoViewIfNeeded();
      await expect(bottom).toBeVisible();
      // 快取存檔（1 秒節流）與統計送出（30 秒一輪）的計時器都會在這一分鐘內跑過：有寫入的話一定看得到
      await page.clock.runFor(60_000);
      await flushAnalytics(page);
    });

    expect((await loggedCalls(page)).slice(callsBefore), '投稿頁不應呼叫資料層').toEqual([]);
    expect(await storageSnapshot(page), '投稿頁不應寫入手機儲存').toEqual(storageBefore);
    expect(nonGet, '投稿頁不應送出 GET 以外的請求').toEqual([]);
    expect((await sentEvents(page)).slice(eventsBefore)).toEqual([
      { event: 'report_opened', props: { venue_id: null, entry: 'submit_tab' } },
    ]);
  });

  test('相關政策：「內容政策」「隱私權政策」開的是 App 設定的網址，App 留在投稿頁', async ({ page }) => {
    // window.open 換成記錄器：記下網址，不真的開新分頁（網頁版 Linking.openURL＝window.open）
    await page.addInitScript((key) => {
      const opened: string[] = [];
      (window as unknown as Record<string, unknown>)[key] = opened;
      window.open = ((url?: string | URL) => {
        opened.push(String(url ?? ''));
        return null;
      }) as typeof window.open;
    }, OPENED);
    const opened = () => page.evaluate((key) => (window as unknown as Record<string, string[]>)[key], OPENED);

    await page.goto('/submit');
    await expect(page.getByRole('heading', { name: '相關政策', exact: true })).toBeVisible();
    const content = page.getByRole('button', { name: /^內容政策/ });
    const privacy = page.getByRole('button', { name: /^隱私權政策/ });
    await content.scrollIntoViewIfNeeded();
    await expect(content).toBeVisible();
    await content.tap();
    await expect.poll(opened).toEqual([CONTENT_POLICY_URL]);
    await privacy.tap();
    await expect.poll(opened).toEqual([CONTENT_POLICY_URL, PRIVACY_POLICY_URL]);
    await expect(page).toHaveURL(/\/submit$/);
  });
});
