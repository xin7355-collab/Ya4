/**
 * 匿名使用統計（ADR-0008）：檢查「真正會送出去的內容」，不需要後端。
 *
 * E2E 一律是示意資料模式（沒有 Supabase）：App 平常完全不送統計。測試在頁面載入前放
 * `window.__VENDORLIFE_ANALYTICS_E2E__ = { sent: [] }`，App 就改用「記在記憶體」的送出方式
 * （src/services/analytics/transport.ts），把本來要送給 RPC track_events 的參數原樣複製一份，不連任何網路。
 * 佇列、白名單、去重、30 秒計時、批次大小、開關都走正式程式碼。
 *
 * 全程只用 App 內的導覽（點按、瀏覽器上一頁），不重新載入頁面：佇列只在記憶體，重新載入就是「重開 App」。
 * 外部地圖連結的 window.open 換成記錄器，不真的開新分頁。
 * 打電話在網頁版是把網址換成 tel:（react-native-web 的 Linking），蓋不掉；無頭 Chromium 只發出一個 tel: 請求、
 * 不會離開頁面，所以用 page.on('request') 記下撥號網址。
 */
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { startAppOfflineOnNextLoad } from './support/appLifecycle';
import { EAST_MARKET, TAICHUNG_STALL_GUIDE, TAIPING_MORNING, XITUN_FAIR } from './support/demo';
import { readQueryCache, treatCacheAsRealDataOnNextLoad } from './support/storage';
import { escapeRegExp } from './support/text';

const HOOK = '__VENDORLIFE_ANALYTICS_E2E__';

interface WireEvent {
  event: string;
  occurred_at: string;
  props: Record<string, unknown>;
}
interface Payload {
  p_batch_id: string;
  p_install_id: string;
  p_platform: string;
  p_app_version: string;
  p_schema_version: number;
  p_events: WireEvent[];
}
interface Snapshot {
  enabled: boolean;
  sending: boolean;
  queued: number;
  installId: string | null;
  sent: number;
  dropped: number;
}
interface Hook {
  sent: Payload[];
  flush?: () => Promise<void>;
  state?: () => Snapshot;
  /** 測試自己加的：window.open 被呼叫時記下網址與當下已接收的事件數 */
  opened: { url: string; accepted: number }[];
}

/** 示意場地的座標（src/data/demo/venues.ts）：送出的內容裡不能出現 */
const EAST_MARKET_COORDS = ['120.6982', '24.1381', '120.698', '24.138'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** ADR-0008 §3 禁止的屬性（座標、搜尋字、自由文字、使用者 id、聯絡資料、網址） */
const FORBIDDEN_KEYS = [
  'lat',
  'lng',
  'latitude',
  'longitude',
  'coords',
  'bbox',
  'address',
  'distance_m',
  'query',
  'q',
  'text',
  'user_id',
  'uid',
  'email',
  'phone',
  'url',
  'ip',
];

async function installHook(page: Page) {
  await page.addInitScript((key) => {
    const w = window as unknown as Record<string, unknown>;
    const hook = { sent: [], opened: [] as { url: string; accepted: number }[] } as unknown as Hook;
    w[key] = hook;
    // 外部連結（Apple／Google 地圖）不真的開新分頁；記下開啟當下追蹤器已接收幾筆事件
    window.open = ((url?: string | URL) => {
      const s = hook.state?.();
      hook.opened.push({ url: String(url ?? ''), accepted: s ? s.queued + s.sent : -1 });
      return null;
    }) as typeof window.open;
  }, HOOK);
}

// page.evaluate 的函式在瀏覽器裡執行，只能用傳進去的參數（這裡是 hook 的全域變數名稱）
const sentPayloads = (page: Page) =>
  page.evaluate((key) => (window as unknown as Record<string, Hook>)[key].sent, HOOK);
const snapshot = (page: Page) =>
  page.evaluate((key) => (window as unknown as Record<string, Hook>)[key].state?.() ?? null, HOOK);
const openedLinks = (page: Page) =>
  page.evaluate((key) => (window as unknown as Record<string, Hook>)[key].opened, HOOK);
/** 不等 30 秒，直接要求送出一輪（仍走正式的 flush：開關、佇列、批次規則都照常） */
const forceFlush = (page: Page) =>
  page.evaluate((key) => (window as unknown as Record<string, Hook>)[key].flush?.(), HOOK);
const accepted = async (page: Page) => {
  const s = await snapshot(page);
  if (!s) throw new Error('追蹤器還沒啟動（hook.state 不存在）');
  return s.queued + s.sent;
};

/** 逐層收集所有物件鍵（用子字串比對會誤判：p_platform 含 lat） */
function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  }
  return out;
}

const tab = (page: Page, name: '地圖' | '找攤位' | '投稿' | '收藏' | '我的') => page.getByRole('tab', { name });

test.describe('匿名使用統計', () => {
  test('批次送出；送出的內容只有白名單：沒有座標、搜尋字、使用者 id', async ({ page, home, search, venue, find }) => {
    await page.clock.install();
    await installHook(page);
    const QUERY = '東區';

    await test.step('開啟 App：記下 app_open，但不會馬上送（批次）', async () => {
      await home.goto();
      await expect.poll(() => accepted(page)).toBe(1);
      expect(await sentPayloads(page)).toEqual([]);
    });

    await test.step('搜尋並點選場地：search_performed 只有結果數與選擇', async () => {
      await home.searchEntry.tap();
      await search.searchFor(QUERY);
      const result = page.getByRole('button', { name: new RegExp(`^${escapeRegExp(EAST_MARKET.name)}`) });
      await result.first().tap();
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    });

    await test.step('場地頁的外部動作：開啟連結「之前」就記下 outbound_click', async () => {
      const before = await accepted(page);
      await page.getByRole('button', { name: 'Apple 地圖', exact: true }).tap();
      await page.getByRole('button', { name: 'Google 地圖', exact: true }).tap();
      const opened = await openedLinks(page);
      expect(opened.map((o) => new URL(o.url).hostname)).toEqual(['maps.apple.com', 'www.google.com']);
      // 呼叫 window.open 的當下，這次點擊的事件已經在追蹤器裡
      expect(opened.map((o) => o.accepted)).toEqual([before + 1, before + 2]);

      await venue.addFavorite.tap();
      await expect(venue.removeFavorite).toBeVisible();
      await page.getByRole('button', { name: '回報錯誤', exact: true }).tap();
    });

    await test.step('找攤位：新的篩選組合第一頁回來時記一次', async () => {
      await page.goBack();
      await expect(home.title).toBeVisible();
      await tab(page, '找攤位').tap();
      await find.waitForSettled();
      await find.chooseOption('星期', '週六');
      await find.waitForSettled();
      await tab(page, '投稿').tap();
      await expect(page.getByRole('heading', { name: '投稿', exact: true })).toBeVisible();
    });

    let payloads: Payload[] = [];
    await test.step('30 秒到：自動送出一批（不必手動呼叫）', async () => {
      await page.clock.fastForward('00:31');
      await expect.poll(async () => (await snapshot(page))?.queued).toBe(0);
      payloads = await sentPayloads(page);
    });

    const events = payloads.flatMap((p) => p.p_events);

    await test.step('批次：一批最多 50 筆、批數遠少於事件數；每批格式正確、同一個匿名 ID', async () => {
      expect(events.length).toBeGreaterThanOrEqual(10);
      expect(payloads.length).toBeLessThan(events.length);
      for (const p of payloads) {
        expect(Object.keys(p).sort()).toEqual(
          ['p_app_version', 'p_batch_id', 'p_events', 'p_install_id', 'p_platform', 'p_schema_version'].sort(),
        );
        expect(p.p_events.length).toBeGreaterThan(0);
        expect(p.p_events.length).toBeLessThanOrEqual(50);
        expect(p.p_batch_id).toMatch(UUID_RE);
        expect(p.p_install_id).toMatch(UUID_RE);
        expect(p.p_platform).toBe('web');
        expect(p.p_app_version).toMatch(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/);
        expect(p.p_schema_version).toBe(1);
        for (const e of p.p_events) {
          expect(Object.keys(e).sort()).toEqual(['event', 'occurred_at', 'props']);
          expect(e.occurred_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        }
      }
      expect(new Set(payloads.map((p) => p.p_install_id)).size).toBe(1);
      expect(new Set(payloads.map((p) => p.p_batch_id)).size).toBe(payloads.length);
    });

    await test.step('事件目錄：每個動作都有對應事件', async () => {
      const find1 = (name: string, props: Record<string, unknown>) =>
        events.filter((e) => e.event === name && Object.entries(props).every(([k, v]) => e.props[k] === v));
      expect(find1('app_open', { first_open: true, id_rotated: false })).toHaveLength(1);
      expect(find1('search_performed', { selected: 'venue', truncated: false })).toHaveLength(1);
      expect(find1('venue_viewed', { venue_id: EAST_MARKET.id, source: 'search' })).toHaveLength(1);
      expect(find1('outbound_click', { venue_id: EAST_MARKET.id, target_type: 'navigate_apple', surface: 'venue_detail' })).toHaveLength(1);
      expect(find1('outbound_click', { venue_id: EAST_MARKET.id, target_type: 'navigate_google', surface: 'venue_detail' })).toHaveLength(1);
      expect(find1('favorite_added', { venue_id: EAST_MARKET.id })).toHaveLength(1);
      expect(find1('report_opened', { venue_id: EAST_MARKET.id, entry: 'venue_detail' })).toHaveLength(1);
      expect(find1('report_opened', { venue_id: null, entry: 'submit_tab' })).toHaveLength(1);
      const finds = events.filter((e) => e.event === 'find_filter_applied');
      expect(finds.map((e) => (e.props.filters as Record<string, unknown>).weekday)).toEqual([null, 6]);
      for (const f of finds) {
        expect(Object.keys(f.props).sort()).toEqual(['filters', 'has_more', 'result_count_first_page']);
        expect(f.props.result_count_first_page).toEqual(expect.any(Number));
      }
      const searchEvent = find1('search_performed', {})[0];
      expect(Object.keys(searchEvent.props).sort()).toEqual(['place_results', 'selected', 'truncated', 'venue_results']);
    });

    await test.step('隱私：沒有禁止的鍵、沒有搜尋字、沒有座標、沒有外部網址', async () => {
      const keys = allKeys(payloads);
      for (const k of FORBIDDEN_KEYS) expect(keys.has(k), `不應出現鍵 ${k}`).toBe(false);
      const json = JSON.stringify(payloads);
      expect(json).not.toContain(QUERY);
      for (const c of EAST_MARKET_COORDS) expect(json, `不應出現座標 ${c}`).not.toContain(c);
      expect(json).not.toContain('maps.apple.com');
      expect(json).not.toContain('google.com');
      // 本機只存匿名安裝 ID 與日期（不是使用者帳號）
      const stored = await page.evaluate(() => localStorage.getItem('vendorlife.analytics.install.v1'));
      expect(JSON.parse(stored ?? '{}')).toEqual({ id: payloads[0].p_install_id, createdDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    });
  });

  test('場地頁的官方網站、社群專頁：開啟連結「之前」就記下 outbound_click，送出的內容沒有網址', async ({ page, venue }) => {
    await page.clock.install();
    await installHook(page);
    await page.goto(`/venue/${XITUN_FAIR.id}`);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
    await expect.poll(() => accepted(page)).toBeGreaterThan(0);

    const before = await accepted(page);
    await page.getByRole('button', { name: '官方網站', exact: true }).tap();
    await page.getByRole('button', { name: '社群專頁', exact: true }).tap();
    const opened = await openedLinks(page);
    expect(opened.map((o) => o.url)).toEqual([XITUN_FAIR.websiteUrl, XITUN_FAIR.socialUrl]);
    expect(opened.map((o) => o.accepted)).toEqual([before + 1, before + 2]);

    await page.clock.fastForward('00:31');
    await expect.poll(async () => (await snapshot(page))?.queued).toBe(0);
    const payloads = await sentPayloads(page);
    const clicks = payloads.flatMap((p) => p.p_events).filter((e) => e.event === 'outbound_click');
    expect(clicks.map((e) => [e.props.target_type, e.props.venue_id, e.props.surface])).toEqual([
      ['website', XITUN_FAIR.id, 'venue_detail'],
      ['social', XITUN_FAIR.id, 'venue_detail'],
    ]);
    expect(JSON.stringify(payloads)).not.toContain('example.com');
  });

  test('場地頁的打電話：撥號網址不含分機、記下 outbound_click、送出的內容沒有電話；沒有電話的場地沒有按鈕', async ({ page, venue }) => {
    await page.clock.install();
    await installHook(page);
    const dialed: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith('tel:')) dialed.push(r.url());
    });

    await test.step('沒有電話的場地：不顯示「打電話」', async () => {
      await page.goto(`/venue/${EAST_MARKET.id}`);
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
      // 「打電話」和地圖按鈕在同一區、同一次畫出來：地圖按鈕出現了，打電話就該出現（如果有的話）
      await expect(page.getByRole('button', { name: 'Apple 地圖', exact: true })).toBeVisible();
      await expect(venue.callButton).toHaveCount(0);
    });

    await test.step('有電話（含分機）的場地：按鈕只有號碼，分機寫在下方', async () => {
      await page.goto(`/venue/${XITUN_FAIR.id}`);
      await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
      await expect.poll(() => accepted(page)).toBeGreaterThan(0);
      await expect(venue.callButton).toHaveAccessibleName(`打電話 ${XITUN_FAIR.phone.number}`);
      await expect(page.getByText(`接通後請轉分機 ${XITUN_FAIR.phone.ext}`, { exact: true })).toBeVisible();
    });

    await test.step('點了：撥 tel:（不含分機）、先記一筆統計、留在場地頁、沒有「不能撥號」的錯誤', async () => {
      const before = await accepted(page);
      await venue.callButton.tap();
      await expect.poll(() => dialed).toEqual([XITUN_FAIR.phone.telUrl]);
      await expect.poll(() => accepted(page)).toBe(before + 1);
      expect(new URL(page.url()).pathname).toBe(`/venue/${XITUN_FAIR.id}`);
      await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
      await expect(page.getByText(/不能直接撥號/)).toHaveCount(0);
    });

    await test.step('送出的是 contact_phone，內容沒有電話號碼', async () => {
      await page.clock.fastForward('00:31');
      await expect.poll(async () => (await snapshot(page))?.queued).toBe(0);
      const payloads = await sentPayloads(page);
      const clicks = payloads.flatMap((p) => p.p_events).filter((e) => e.event === 'outbound_click');
      expect(clicks.map((e) => [e.props.target_type, e.props.venue_id, e.props.surface])).toEqual([
        ['contact_phone', XITUN_FAIR.id, 'venue_detail'],
      ]);
      const json = JSON.stringify(payloads);
      for (const s of ['tel:', XITUN_FAIR.phone.number, XITUN_FAIR.phone.telUrl.slice('tel:'.length)]) {
        expect(json, `送出的內容不應出現「${s}」`).not.toContain(s);
      }
    });
  });

  test('可以先問的機關（正式資料的場地沒有電話時才列）：照樣撥號，但不算 outbound_click——那支不是場地的聯絡方式', async ({
    page,
    venue,
  }) => {
    await page.clock.install();
    await installHook(page);
    const dialed: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith('tel:')) dialed.push(r.url());
    });
    await page.goto(`/venue/${EAST_MARKET.id}`);
    await expect.poll(() => readQueryCache(page)).toContain(`"${EAST_MARKET.id}"`);
    await treatCacheAsRealDataOnNextLoad(page);
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(venue.askFirstButton).toBeVisible();
    await expect.poll(() => accepted(page)).toBeGreaterThan(0);
    const before = await accepted(page);

    await venue.askFirstButton.tap();
    await expect.poll(() => dialed).toHaveLength(1);
    // 對照：接著點地圖，只多這一筆（統計有在記，不是因為離線就不記）
    await page.getByRole('button', { name: 'Google 地圖', exact: true }).tap();
    await expect.poll(() => accepted(page)).toBe(before + 1);

    await forceFlush(page);
    await expect.poll(async () => (await snapshot(page))?.queued).toBe(0);
    const payloads = await sentPayloads(page);
    const clicks = payloads.flatMap((p) => p.p_events).filter((e) => e.event === 'outbound_click');
    expect(clicks.map((e) => e.props.target_type)).toEqual(['navigate_google']);
    expect(JSON.stringify(payloads)).not.toContain(dialed[0].slice('tel:'.length));
  });

  test('公有市場的申請說明：按鈕開市府的說明，但不算 outbound_click——那是整個縣市的公告頁，不是這座市場的報名頁', async ({
    page,
    venue,
  }) => {
    await page.clock.install();
    await installHook(page);
    await page.goto(`/venue/${TAIPING_MORNING.id}`);
    await expect(venue.stallGuideHeading).toBeVisible();
    await expect.poll(() => accepted(page)).toBeGreaterThan(0);
    const before = await accepted(page);

    await page.getByRole('button', { name: TAICHUNG_STALL_GUIDE.link.label, exact: true }).tap();
    await expect.poll(async () => (await openedLinks(page)).map((o) => o.url)).toEqual([TAICHUNG_STALL_GUIDE.link.url]);
    // 對照：接著點地圖，只多這一筆
    await page.getByRole('button', { name: 'Google 地圖', exact: true }).tap();
    await expect.poll(() => accepted(page)).toBe(before + 1);

    await forceFlush(page);
    await expect.poll(async () => (await snapshot(page))?.queued).toBe(0);
    const payloads = await sentPayloads(page);
    const clicks = payloads.flatMap((p) => p.p_events).filter((e) => e.event === 'outbound_click');
    expect(clicks.map((e) => e.props.target_type)).toEqual(['navigate_google']);
    expect(JSON.stringify(payloads)).not.toContain('taichung.gov.tw');
  });

  test('底部行動列：導航（網頁開 Google 地圖）、報名、電話都在開啟「之前」記下 outbound_click；送出的內容沒有網址、座標與電話', async ({
    page,
    venue,
  }) => {
    // 西屯市集的招商 12/10 17:00 截止：從截止前開始走時間，行動列才會有「報名」
    await page.clock.install({ time: XITUN_FAIR.beforeDeadline });
    await installHook(page);
    const dialed: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith('tel:')) dialed.push(r.url());
    });
    await page.goto(`/venue/${XITUN_FAIR.id}`);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
    await expect.poll(() => accepted(page)).toBeGreaterThan(0);

    const before = await accepted(page);
    await test.step('導航、報名：開對的網址，開的當下這次點擊已經記下', async () => {
      await venue.barButton('導航').tap();
      await venue.barButton('報名').tap();
      const opened = await openedLinks(page);
      expect(opened.map((o) => o.url)).toEqual([XITUN_FAIR.googleMapsUrl, XITUN_FAIR.applyUrl]);
      expect(opened.map((o) => o.accepted)).toEqual([before + 1, before + 2]);
    });

    await test.step('電話：撥主號碼（不含分機）、留在場地頁，行動列上方提示分機', async () => {
      await venue.barButton(/^電話 /).tap();
      await expect.poll(() => dialed).toEqual([XITUN_FAIR.phone.telUrl]);
      await expect.poll(() => accepted(page)).toBe(before + 3);
      expect(new URL(page.url()).pathname).toBe(`/venue/${XITUN_FAIR.id}`);
      await expect(page.getByRole('alert').filter({ hasText: `接通後請轉分機 ${XITUN_FAIR.phone.ext}` })).toBeVisible();
      await expect(page.getByText(/不能直接撥號/)).toHaveCount(0);
    });

    await test.step('送出的是 navigate_google、apply_url、contact_phone（surface 都是 venue_detail），沒有網址、座標與電話', async () => {
      await page.clock.fastForward('00:31');
      await expect.poll(async () => (await snapshot(page))?.queued).toBe(0);
      const payloads = await sentPayloads(page);
      const clicks = payloads.flatMap((p) => p.p_events).filter((e) => e.event === 'outbound_click');
      expect(clicks.map((e) => [e.props.target_type, e.props.venue_id, e.props.surface])).toEqual([
        ['navigate_google', XITUN_FAIR.id, 'venue_detail'],
        ['apply_url', XITUN_FAIR.id, 'venue_detail'],
        ['contact_phone', XITUN_FAIR.id, 'venue_detail'],
      ]);
      const json = JSON.stringify(payloads);
      for (const s of ['example.com', 'google.com', '24.1818', '120.6282', 'tel:', XITUN_FAIR.phone.number, '0400000000']) {
        expect(json, `送出的內容不應出現「${s}」`).not.toContain(s);
      }
    });
  });

  test('關閉「分享匿名使用統計」：清空待送、不再送出、重開後仍是關閉；打開後恢復', async ({ page, home, find }) => {
    await page.clock.install();
    await installHook(page);
    const toggle = page.getByRole('switch', { name: '分享匿名使用統計' });

    await test.step('「我的」看得到開關（預設開）與重設 ID', async () => {
      await home.goto();
      await tab(page, '我的').tap();
      await expect(toggle).toBeChecked();
      await expect(page.getByRole('button', { name: /^重設統計 ID/ })).toBeVisible();
      // （e2e 的記錄模式算「會送出」，所以不顯示示意資料模式的「不會送出」說明）
      expect((await snapshot(page))?.queued).toBeGreaterThan(0); // app_open 在佇列裡
    });

    await test.step('關閉：佇列立刻清空', async () => {
      await toggle.tap();
      await expect(toggle).not.toBeChecked();
      await expect(page.getByText(/^已關閉：之後不會再送出/)).toBeVisible();
      await expect.poll(() => snapshot(page)).toMatchObject({ enabled: false, queued: 0 });
    });

    await test.step('關閉後的操作都不記、時間到也不送', async () => {
      await tab(page, '找攤位').tap();
      await find.waitForSettled();
      await tab(page, '投稿').tap();
      await expect(page.getByRole('heading', { name: '投稿', exact: true })).toBeVisible();
      await page.clock.fastForward('00:31');
      await forceFlush(page);
      expect(await sentPayloads(page)).toEqual([]);
      expect((await snapshot(page))?.queued).toBe(0);
    });

    await test.step('重新開啟 App（重新載入）：仍是關閉，連 app_open 都不送', async () => {
      expect(await page.evaluate(() => localStorage.getItem('vendorlife.analytics.enabled.v1'))).toBe('0');
      await home.goto();
      await expect.poll(() => snapshot(page)).toMatchObject({ enabled: false, queued: 0 });
      await page.clock.fastForward('00:31');
      expect(await sentPayloads(page)).toEqual([]);
    });

    await test.step('打開：之後的使用照常記錄與送出', async () => {
      await tab(page, '我的').tap();
      await expect(toggle).not.toBeChecked();
      await toggle.tap();
      await expect(toggle).toBeChecked();
      await expect.poll(() => accepted(page)).toBe(1); // 打開時這次使用算一次開啟（app_open）
      await tab(page, '投稿').tap();
      await expect.poll(() => accepted(page)).toBe(2); // 進投稿頁（report_opened）
      await page.clock.fastForward('00:31');
      await expect.poll(async () => (await sentPayloads(page)).length).toBeGreaterThan(0);
      const events = (await sentPayloads(page)).flatMap((p) => p.p_events.map((e) => e.event));
      expect(events).toContain('app_open');
      expect(events).toContain('report_opened');
    });
  });

  test('重設統計 ID：之後送出的是新的匿名 ID，舊 ID 的待送事件不送', async ({ page, home }) => {
    await page.clock.install();
    await installHook(page);
    await home.goto();
    await expect.poll(() => accepted(page)).toBe(1);
    const oldId = (await snapshot(page))?.installId;
    expect(oldId).toMatch(UUID_RE);

    await tab(page, '我的').tap();
    await page.getByRole('button', { name: /^重設統計 ID/ }).tap();
    await expect(page.getByText(/^已換成新的統計 ID/)).toBeVisible();
    const newId = (await snapshot(page))?.installId;
    expect(newId).toMatch(UUID_RE);
    expect(newId).not.toBe(oldId);
    expect((await snapshot(page))?.queued).toBe(0);

    await tab(page, '投稿').tap();
    await expect.poll(() => accepted(page)).toBe(1); // 重設時清空了舊 ID 的待送事件，這是新 ID 的第一筆
    await page.clock.fastForward('00:31');
    await expect.poll(async () => (await sentPayloads(page)).length).toBeGreaterThan(0);
    const payloads = await sentPayloads(page);
    expect(payloads.every((p) => p.p_install_id === newId)).toBe(true);
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('vendorlife.analytics.install.v1'))) ?? '{}').id).toBe(newId);
  });
});
