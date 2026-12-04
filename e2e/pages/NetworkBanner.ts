/**
 * 每一頁上方的網路橫幅（ADR-0016、DESIGN §5.10）。
 *
 * 只抓「目前這一頁」的橫幅：沒在前面的分頁還留在 DOM 裡、被 React Navigation 網頁版標成 inert（讀螢幕軟體也讀不到），
 * 堆疊下層的頁面則是隱藏的；它們的橫幅跟著連線狀態一起變，直接用 getByRole 會一次抓到好幾個。
 */
import type { Locator, Page } from '@playwright/test';

export class NetworkBanner {
  readonly page: Page;
  readonly root: Locator;
  readonly retry: Locator;

  constructor(page: Page) {
    this.page = page;
    this.root = page.locator('[data-testid="network-banner"]:not([inert] *)').filter({ visible: true });
    this.retry = this.root.getByRole('button', { name: '重試', exact: true });
  }
}
