/**
 * e2e 用的「請求紀錄」（只在示意資料模式）：測試在頁面載入前放了
 * `globalThis.__VENDORLIFE_REQUESTS_E2E__ = { calls: [] }`，App 就把每次資料層呼叫的名稱與參數
 * 複製一份放進 calls。示意資料模式下一次資料層呼叫＝一次模擬的網路請求；**不連任何網路、不改回傳值**。
 *
 * 選填 `delayMs: { 方法名: 毫秒 }`：那個方法晚一點才開始，用來測「幾個請求回來的先後不一樣」。示意資料每個請求都是
 * 固定 120 毫秒，一起送就同時回來；正式環境一次只送 2 個，後面的區塊常常晚好幾百毫秒（場地頁的攤位清單曾因此
 * 把「打電話」往下推，示意資料幾乎看不出來）。
 *
 * 為什麼需要：APP_SPEC §4.6 與 ROADMAP「地圖模式」的驗收都是「送了幾次、送了什麼」——
 * 快速輸入只送最後一次、空字串不送、貼上超過 100 字只送前 100 字、切換清單／地圖不發新請求。
 * 示意資料模式沒有真的網路請求，Playwright 攔不到。正式（Supabase）模式不看這個全域變數
 * （src/services/repositories/index.ts 只包示意資料的 repository）；「一次資料層呼叫＝一個 RPC」
 * 由 Supabase repository 的 Jest 測試驗證。做法同匿名統計的 __VENDORLIFE_ANALYTICS_E2E__。
 */

export const REQUEST_LOG_KEY = '__VENDORLIFE_REQUESTS_E2E__';

export interface RequestLogEntry {
  /** repository 的方法名稱，例：search、findVenues、listByDistrict */
  method: string;
  /** 呼叫當下的參數（JSON 複製；取消用的 signal 不記，undefined 記成 null） */
  args: unknown[];
}

export interface RequestLogHook {
  calls: RequestLogEntry[];
  /** 方法名 → 晚幾毫秒才開始（選填） */
  delayMs?: Record<string, number>;
}

/** 讀測試放的全域變數；沒有、或形狀不對（calls 不是陣列）都當成沒有 */
export function readRequestLogHook(): RequestLogHook | null {
  const h = (globalThis as Record<string, unknown>)[REQUEST_LOG_KEY];
  if (!h || typeof h !== 'object' || !Array.isArray((h as { calls?: unknown }).calls)) return null;
  return h as RequestLogHook;
}

/** 參數複製一份：之後呼叫端改了物件也不影響紀錄；AbortSignal 不是請求內容，也複製不了 */
function snapshotArg(arg: unknown): unknown {
  if (arg === undefined) return null;
  return JSON.parse(JSON.stringify(arg, (key, value: unknown) => (key === 'signal' ? undefined : value))) as unknown;
}

/**
 * 包一層 Proxy：呼叫任何方法前先記一筆，再原封不動交給原本的物件（this 仍是原物件，回傳值不變；有指定 delayMs 的晚一點）。
 * 不是函式的屬性照原樣回傳。
 */
export function withRequestLog<T extends object>(repo: T, hook: RequestLogHook): T {
  return new Proxy(repo, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || typeof prop !== 'string') return value;
      const fn = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        hook.calls.push({ method: prop, args: args.map(snapshotArg) });
        const wait = hook.delayMs?.[prop];
        if (!wait) return fn.apply(target, args);
        return new Promise((resolve) => setTimeout(resolve, wait)).then(() => fn.apply(target, args));
      };
    },
  });
}
