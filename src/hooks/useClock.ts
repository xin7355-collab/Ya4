/**
 * 畫面上的「現在」：共用時鐘（規則與為什麼見 src/lib/clock.ts）。
 *
 * 畫面（元件、hook 本體）不要直接 `new Date()`：React Compiler 會把它記成常數，畫面開著或從背景回來都不會更新；
 * src/hooks/__tests__/renderClock.test.ts 會擋。
 * - useClock('minute')：營業中、招商截止這種「幾點幾分」的判斷；每跨過整分鐘重畫一次。
 * - useClock('day')：今天、星期幾、幾天前確認；只在台灣換日時重畫。值是當天第一次讀到的時刻，不要拿來比幾點幾分。
 * 按下按鈕、送出表單「當下」要的時間，在事件處理函式裡照常 `new Date()`。
 */
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { createClock, type ClockGranularity } from '@/lib/clock';

const clock = createClock({
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  onResume: (fn) => {
    // 網頁版：react-native-web 用 visibilitychange（分頁切回來＝active）
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') fn();
    });
    // react-native-web 在沒有 document 的環境不訂閱、回傳 undefined
    return () => sub?.remove();
  },
});

export function useClock(granularity: ClockGranularity): Date {
  const read = () => clock.read(granularity);
  return useSyncExternalStore(clock.subscribe, read, read);
}
