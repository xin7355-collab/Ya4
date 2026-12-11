/**
 * 主要頁面清單（版面、深淺色檢查共用）：每一頁附「載入完成」的判斷（內容區的代表元素）。
 */
import type { Locator, Page } from '@playwright/test';

import { EAST_DISTRICT, EAST_MARKET, EMPTY_COUNTY, DEMO_COUNTY } from './demo';

export interface RouteCase {
  path: string;
  /** 這一頁「載入完成」的判斷：內容區的代表元素 */
  ready: (page: Page) => Locator;
}

export const MAIN_ROUTES: RouteCase[] = [
  { path: '/', ready: (p) => p.getByRole('img', { name: /^台灣縣市地圖/ }) },
  { path: '/explore', ready: (p) => p.getByText(/已顯示 \d+ 筆/) },
  { path: '/submit', ready: (p) => p.getByRole('heading', { name: '下一版怎麼回報', exact: true }) },
  { path: '/favorites', ready: (p) => p.getByText('還沒有收藏', { exact: true }) },
  { path: '/profile', ready: (p) => p.getByRole('heading', { name: '免責聲明', exact: true }) },
  { path: '/search', ready: (p) => p.getByRole('textbox', { name: '搜尋關鍵字' }) },
  { path: '/about', ready: (p) => p.getByRole('heading', { name: '行政區界圖資', exact: true }) },
  { path: `/county/${DEMO_COUNTY.code}`, ready: (p) => p.getByRole('button', { name: /^東區，\d+ 個場地$/ }) },
  { path: `/county/${EMPTY_COUNTY.code}`, ready: (p) => p.getByRole('heading', { name: `${EMPTY_COUNTY.name}資料建置中` }) },
  { path: `/district/${EAST_DISTRICT.code}`, ready: (p) => p.getByRole('button', { name: /^【示意】東區公有零售市場，/ }) },
  { path: `/venue/${EAST_MARKET.id}`, ready: (p) => p.getByText('每營業日固定成本估算').first() },
  // 我要賣什麼（ADR-0020）：直接帶查詢字打開，三組結果都畫出來才算載入完成
  { path: '/stall-items?q=地瓜球', ready: (p) => p.getByRole('heading', { name: /^資料看不出來（\d+）$/ }) },
];
