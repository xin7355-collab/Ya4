/**
 * 指數退避重試（ADR-0006 §1：SQLite 讀寫包 3 次重試，100ms → 200ms → 400ms）。
 * 等待函式可注入，測試不必真的等待。
 */

export interface RetryOptions {
  /** 第一次失敗後最多再試幾次（預設 3） */
  retries?: number;
  /** 第一次重試前的等待（毫秒，預設 100；之後每次加倍） */
  baseDelayMs?: number;
  /** 測試用：取代 setTimeout 的等待 */
  sleep?: (ms: number) => Promise<void>;
  /** 回傳 false 表示不必重試（例如資料格式錯誤） */
  shouldRetry?: (error: unknown, attempt: number) => boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 第 n 次重試（從 0 起算）前的等待毫秒數 */
export function backoffDelay(retryIndex: number, baseDelayMs = 100): number {
  return baseDelayMs * 2 ** retryIndex;
}

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const base = opts.baseDelayMs ?? 100;
  const sleep = opts.sleep ?? defaultSleep;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      if (attempt === retries) break;
      if (opts.shouldRetry && !opts.shouldRetry(e, attempt)) break;
      await sleep(backoffDelay(attempt, base));
    }
  }
  throw lastError;
}
