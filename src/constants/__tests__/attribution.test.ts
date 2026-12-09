/**
 * 圖資出處的文字（CLAUDE.md §8、APP_SPEC §4.9「圖資標示文字與 attribution.ts 完全一致」）。
 * 分兩層驗：畫面上的字＝attribution.ts 的常數（e2e about.spec.ts、home-map.spec.ts 直接匯入常數比對）；
 * 這裡釘住常數本身是規定的寫法。政府資料開放授權條款要求標示提供機關與條款版本，改字前要先確認條款，不能順手改。
 */
import { describe, expect, it } from '@jest/globals';

import {
  COORDINATE_SOURCES_ATTRIBUTION,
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

  it('場地座標換算與標定用的資料（「關於」頁）：寫出每份的提供機關、資料名稱與條款版本', () => {
    // 換算用的資料名稱與發布機關和轉檔程式一致，由 scripts/data/taichung/__tests__/drafts.test.ts 檢查；
    // 標定用的國土測繪中心圖資是寫入包「位置確認」對照的底圖（docs/DATA_SOURCES.md「位置確認」）
    expect(COORDINATE_SOURCES_ATTRIBUTION).toBe(
      '部分場地的經緯度是用臺中市政府數位發展局「臺中市115年1月至各月份GIS門牌資料」、' +
        '臺中市政府觀光旅遊局「臺中市觀光景點」換算，' +
        '或對照內政部國土測繪中心「臺灣通用電子地圖」、「正射影像圖（通用版）」標定，依政府資料開放授權條款第1版提供。',
    );
  });
});
