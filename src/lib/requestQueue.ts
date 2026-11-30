/**
 * 請求佇列（ADR-0006 §4）：所有 repository 的網路呼叫都經過這裡，**同時最多 2 個**，
 * 其餘依先進先出排隊。
 *
 * - 可取消：排隊中的工作收到 AbortSignal 就直接移出佇列並以 AbortError 結束，不佔名額；
 *   執行中的工作由工作本身處理 signal（例如 PostgREST 的 abortSignal），結束後才釋放名額。
 * - 純 JS、不依賴 React Native，可直接用 jest 測試。
 * - `createLatestOnly()`：同一類請求只保留最新一個（地圖 bbox：新的進來就取消舊的）。
 */

/** 與 fetch 取消時相同的錯誤名稱，TanStack Query 與 shouldRetry 依此判斷不重試 */
export class QueueAbortError extends Error {
  constructor(message = '請求已取消') {
    super(message);
    this.name = 'AbortError';
  }
}

export type QueueTask<T> = (signal?: AbortSignal) => PromiseLike<T> | T;

interface Pending {
  start: () => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

export class RequestQueue {
  private running = 0;
  private readonly waiting: Pending[] = [];

  constructor(readonly concurrency = 2) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new Error('concurrency 必須是 ≥ 1 的整數');
    }
  }

  /** 執行中的工作數 */
  get active(): number {
    return this.running;
  }

  /** 排隊中的工作數 */
  get pending(): number {
    return this.waiting.length;
  }

  /**
   * 排入一個工作。signal 已取消 → 立即以 AbortError 結束；
   * 排隊中被取消 → 移出佇列；執行中被取消 → 交給工作自己處理。
   */
  run<T>(task: QueueTask<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(new QueueAbortError());

    return new Promise<T>((resolve, reject) => {
      const entry: Pending = {
        signal,
        start: () => {
          if (entry.onAbort) signal?.removeEventListener('abort', entry.onAbort);
          this.running += 1;
          let result: PromiseLike<T> | T;
          try {
            result = task(signal);
          } catch (e) {
            this.release();
            reject(e);
            return;
          }
          Promise.resolve(result).then(
            (v) => {
              this.release();
              resolve(v);
            },
            (e: unknown) => {
              this.release();
              reject(e);
            },
          );
        },
      };

      if (this.running < this.concurrency) {
        entry.start();
        return;
      }

      if (signal) {
        entry.onAbort = () => {
          const i = this.waiting.indexOf(entry);
          if (i >= 0) this.waiting.splice(i, 1);
          reject(new QueueAbortError());
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      this.waiting.push(entry);
    });
  }

  private release() {
    this.running -= 1;
    const next = this.waiting.shift();
    if (next) next.start();
  }
}

/** 全域佇列：同時最多 2 個網路請求 */
export const requestQueue = new RequestQueue(2);

/**
 * 把多個 AbortSignal 合併成一個：任一個取消，合併後的也取消。
 * 回傳 cleanup 以移除監聽（工作結束時呼叫，避免累積監聽器）。
 */
export function linkSignals(...signals: (AbortSignal | undefined)[]): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const listeners: [AbortSignal, () => void][] = [];
  for (const s of signals) {
    if (!s) continue;
    if (s.aborted) {
      controller.abort();
      break;
    }
    const onAbort = () => controller.abort();
    s.addEventListener('abort', onAbort, { once: true });
    listeners.push([s, onAbort]);
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const [s, fn] of listeners) s.removeEventListener('abort', fn);
    },
  };
}

/**
 * 「只保留最新一個」：每次呼叫 next() 會取消上一次發出的 signal。
 * 用於地圖 bbox 查詢（同時只允許 1 個，新的進來就取消舊的）。
 */
export function createLatestOnly() {
  let current: AbortController | null = null;
  return {
    next(outer?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
      current?.abort();
      const own = new AbortController();
      current = own;
      const linked = linkSignals(outer, own.signal);
      return {
        signal: linked.signal,
        cleanup: () => {
          linked.cleanup();
          if (current === own) current = null;
        },
      };
    },
    /** 取消目前執行中的那一個（若有） */
    cancel() {
      current?.abort();
      current = null;
    },
  };
}
