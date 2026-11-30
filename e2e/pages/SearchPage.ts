/**
 * 搜尋（modal）：縣市、鄉鎮市區、市場名稱；台／臺互通。
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class SearchPage {
  readonly page: Page;
  readonly input: Locator;
  readonly countySection: Locator;

  constructor(page: Page) {
    this.page = page;
    this.input = page.getByRole('textbox', { name: '搜尋關鍵字' });
    this.countySection = page.getByRole('heading', { name: '縣市', exact: true });
  }

  async goto() {
    await this.page.goto('/search');
    await expect(this.input).toBeVisible();
  }

  async searchFor(query: string) {
    await this.input.fill(query);
    await expect(this.input).toHaveValue(query);
  }

  /** 縣市結果列，例「臺中市 29 個鄉鎮市區」 */
  countyResult(name: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${name} \\d+ 個鄉鎮市區$`) });
  }
}
