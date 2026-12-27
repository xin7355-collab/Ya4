/**
 * 模擬 App 的生命週期：切到背景／回到前景、在飛航模式下重新開 App。
 */
import type { Page } from '@playwright/test';

/**
 * 切到背景／切回前景：改 document.visibilityState 並送出 visibilitychange（瀏覽器切分頁時就是這樣）。
 * react-native-web 的 AppState 聽 document 上的事件；TanStack Query 的 focusManager 聽 window 上的，
 * 真的瀏覽器送的這個事件會冒泡到 window（bubbles），所以這裡也要冒泡，兩邊才都收得到。
 */
export async function setVisibility(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
    Object.defineProperty(document, 'hidden', { value: s === 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  }, state);
}

/**
 * 之後每次載入頁面，App 一開始就是離線（navigator.onLine = false，App 讀的就是它；示意資料模式離線時回「連不上伺服器」）。
 * 模擬「飛航模式下重新開 App」。網頁預覽不能用 setOffline 做這件事：頁面程式是從網路下載的，斷網後整頁打不開；
 * iPhone 上 App 的程式在手機裡，飛航模式照樣打得開，所以只讓 App 以為沒有網路，頁面程式照常下載。
 */
export async function startAppOfflineOnNextLoad(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false });
  });
}

/** 用 startAppOfflineOnNextLoad 打開以後連上網路：瀏覽器改報有網路，並送出 online 事件（App 聽的是這個） */
export async function goBackOnline(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => true });
    window.dispatchEvent(new Event('online'));
  });
}
