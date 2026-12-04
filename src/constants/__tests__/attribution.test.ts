/**
 * 圖資出處的文字（CLAUDE.md §8、APP_SPEC §4.9「圖資標示文字與 attribution.ts 完全一致」）。
 * 分兩層驗：畫面上的字＝attribution.ts 的常數（e2e about.spec.ts、home-map.spec.ts 直接匯入常數比對）；
 * 這裡釘住常數本身是規定的寫法。政府資料開放授權條款要求標示提供機關與條款版本，改字前要先確認條款，不能順手改。
 */
import { describe, expect, it } from '@jest/globals';

import {
  MAP_ATTRIBUTION_FULL,
  MAP_ATTRIBUTION_SHORT,
  MAP_SOURCE_PACKAGE,
  OGDL_LICENSE_NAME,
  OGDL_LICENSE_URL,
} from '@/constants/attribution';

describe('圖資出處（attribution.ts）', () => {
  it('地圖下方與「關於」頁的短標示＝CLAUDE.md §8 規定的文字', () => {
    expect(MAP_ATTRIBUTION_SHORT).toBe('行政區界：內政部國土測繪中心（政府資料開放授權條款第1版）');
  });

  it('短標示裡的條款名稱與「關於」頁授權條款按鈕的字相同', () => {
    expect(OGDL_LICENSE_NAME).toBe('政府資料開放授權條款第1版');
    expect(MAP_ATTRIBUTION_SHORT).toContain(`（${OGDL_LICENSE_NAME}）`);
  });

  it('授權條款連結是政府資料開放平臺的 https 網址', () => {
    expect(OGDL_LICENSE_URL).toBe('https://data.gov.tw/license');
  });

  it('完整標示（地圖產生器輸出）寫出提供機關、資料集與條款，並註明轉製來源', () => {
    expect(MAP_ATTRIBUTION_FULL).toContain('內政部國土測繪中心');
    expect(MAP_ATTRIBUTION_FULL).toContain('鄉鎮市區界線');
    expect(MAP_ATTRIBUTION_FULL).toContain(OGDL_LICENSE_NAME);
    expect(MAP_SOURCE_PACKAGE).toMatch(/^taiwan-atlas@\d/);
  });
});
