/**
 * 請求紀錄（App 端：src/services/repositories/requestLog.ts）。示意資料模式沒有真的網路請求，
 * Playwright 攔不到；頁面載入前放 `window.__VENDORLIFE_REQUESTS_E2E__ = { calls: [] }`，
 * App 就把每次資料層呼叫（＝正式版的一個 RPC，Jest 驗證）的方法名與參數記進 calls。
 * 用來驗「送了幾次、送了什麼」：快速輸入只送最後一次、空白不送、超過 100 字只送前 100 字、
 * 切換清單／地圖不發新請求。
 */
import type { Page } from '@playwright/test';

/** 與 App 的 REQUEST_LOG_KEY 相同 */
export const REQUEST_LOG_KEY = '__VENDORLIFE_REQUESTS_E2E__';

export interface LoggedCall {
  method: string;
  args: unknown[];
}

/**
 * 每次載入頁面前放好空的紀錄（App 第一次用到資料層時讀取；重新載入頁面會從空的開始）。
 * delayMs：讓某些方法晚一點才回來（例：`{ getVenueStallLists: 800 }`），模擬正式環境裡比較慢的那個請求。
 */
export async function installRequestLog(page: Page, opts: { delayMs?: Record<string, number> } = {}) {
  await page.addInitScript(
    ([key, delayMs]) => {
      (window as unknown as Record<string, unknown>)[key] = { calls: [], delayMs };
    },
    [REQUEST_LOG_KEY, opts.delayMs ?? {}] as const,
  );
}

/** 目前為止的資料層呼叫（可只看某個方法）。沒裝紀錄就丟錯，免得「0 次」其實是沒在記 */
export async function loggedCalls(page: Page, method?: string): Promise<LoggedCall[]> {
  const calls = await page.evaluate(
    (key) => (window as unknown as Record<string, { calls: LoggedCall[] } | undefined>)[key]?.calls ?? null,
    REQUEST_LOG_KEY,
  );
  if (calls === null) throw new Error('請求紀錄沒裝：先 installRequestLog(page) 再開頁面');
  return method ? calls.filter((c) => c.method === method) : calls;
}

/** findVenues 的條件（只列測試用得到的） */
export interface FindArgs {
  countyCode: string | null;
  byArea: boolean;
  recruitingOnly: boolean;
}

/** 找攤位、首頁清單送了什麼條件；不算首頁「招商中 N 處」自己讀的那一份（一切到首頁就會送） */
export async function listedFinds(page: Page): Promise<FindArgs[]> {
  return (await loggedCalls(page, 'findVenues')).map((c) => c.args[0] as FindArgs).filter((f) => !f.recruitingOnly);
}

/** 依序送出的搜尋關鍵字 */
export async function searchedQueries(page: Page): Promise<string[]> {
  return (await loggedCalls(page, 'search')).map((c) => String(c.args[0]));
}
