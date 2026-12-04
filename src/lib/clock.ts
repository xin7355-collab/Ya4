/**
 * 共用時鐘：畫面上的「現在」。這裡是不依賴 React 的部分（方便測試）；畫面用 src/hooks/useClock.ts。
 *
 * 為什麼要有：React Compiler 會把畫面裡沒有依賴的 `new Date()` 記成常數——第一次畫出來時算一次，之後一直重用
 * （2026-12-04 看過編譯輸出）。場地頁開著過了招商截止、或 App 在背景放到隔天再打開，「營業中」「今天」「報名」
 * 都停在打開畫面的那一刻；找攤位的「今天」會查成前一天的星期。畫面改從這個時鐘拿時間：
 * - 有畫面在用時，每跨過一個整分鐘通知一次；沒有畫面在用就不計時。
 * - App 回到前景立刻通知一次：iOS 在背景會暫停計時器，回來時不能等下一個整分鐘。
 * - 'minute'：取到整分鐘，同一分鐘內回傳同一個 Date。useSyncExternalStore 要求快照不變，否則會一直重畫。
 * - 'day'：台灣日期換日才換新。值是當天第一次讀到的時刻，只適合看「哪一天、星期幾、幾天前」。
 *   只看日期的畫面（清單卡片、找攤位）因此一天只重畫一次。
 * 讀取時一律重讀系統時間，不靠計時器準時：計時器晚到或被暫停，下一次重畫拿到的還是正確的時間。
 */
import { taipeiToday } from './datetime';

export type ClockGranularity = 'minute' | 'day';

export interface ClockDeps {
  /** 現在的毫秒數（Date.now） */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** App 回到前景時呼叫 fn；回傳取消訂閱 */
  onResume(fn: () => void): () => void;
}

export interface Clock {
  /** 時間可能變了就通知；回傳取消訂閱。最後一個取消時停止計時 */
  subscribe(listener: () => void): () => void;
  read(granularity: ClockGranularity): Date;
}

export const MINUTE_MS = 60_000;
/** 整分鐘後多等一點才觸發：計時器偶爾會早幾毫秒，早到的話讀到的還是上一分鐘 */
export const TICK_SLACK_MS = 50;

/** 從 nowMs 到下一個整分鐘（再加 TICK_SLACK_MS）要等幾毫秒 */
export function msUntilNextMinute(nowMs: number): number {
  const intoMinute = ((nowMs % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  return MINUTE_MS - intoMinute + TICK_SLACK_MS;
}

export function createClock(deps: ClockDeps): Clock {
  const listeners = new Set<() => void>();
  let timer: unknown = null;
  let stopResume: (() => void) | null = null;
  let minuteSnap: Date | null = null;
  let daySnap: Date | null = null;

  const notify = () => {
    // 先複製：通知途中有畫面取消訂閱（換頁）也不會漏掉其他畫面
    for (const listener of [...listeners]) listener();
  };
  const schedule = () => {
    if (timer !== null) deps.clearTimeout(timer);
    timer = deps.setTimeout(onTick, msUntilNextMinute(deps.now()));
  };
  function onTick() {
    timer = null;
    schedule();
    notify();
  }
  const onResume = () => {
    // 背景期間的計時器可能還要等很久（或早就過期）：重新對準下一個整分鐘
    schedule();
    notify();
  };

  const readMinute = (): Date => {
    const floored = Math.floor(deps.now() / MINUTE_MS) * MINUTE_MS;
    if (minuteSnap === null || minuteSnap.getTime() !== floored) minuteSnap = new Date(floored);
    return minuteSnap;
  };
  const readDay = (): Date => {
    const current = readMinute();
    // 用台灣日期比，不用 UTC 日期：台灣的換日在 UTC 16:00
    if (daySnap === null || taipeiToday(daySnap) !== taipeiToday(current)) daySnap = current;
    return daySnap;
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        schedule();
        stopResume = deps.onResume(onResume);
      }
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return;
        if (timer !== null) deps.clearTimeout(timer);
        timer = null;
        stopResume?.();
        stopResume = null;
      };
    },
    read: (granularity) => (granularity === 'minute' ? readMinute() : readDay()),
  };
}
