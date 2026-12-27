/**
 * 圖資出處的文字（CLAUDE.md §8、APP_SPEC §4.9「圖資標示文字與 attribution.ts 完全一致」）。
 * 分兩層驗：畫面上的字＝attribution.ts 的常數（e2e about.spec.ts、home-map.spec.ts 直接匯入常數比對）；
 * 這裡釘住常數本身是規定的寫法。政府資料開放授權條款要求標示提供機關與條款版本，改字前要先確認條款，不能順手改。
 */
import { describe, expect, it } from '@jest/globals';

import { taiwanMap } from '@/assets/maps';
import {
  CONTACT_SOURCE_DATASETS,
  CONTACT_SOURCE_LINES,
  CONTACT_SOURCE_LISTED_ABOVE,
  CONTACT_SOURCES_ATTRIBUTION,
  COORDINATE_SOURCE_DATASETS,
  COORDINATE_SOURCE_LINES,
  COORDINATE_SOURCES_ATTRIBUTION,
  LUNAR_CALENDAR_ATTRIBUTION,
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

  it('場地座標換算與標定用的資料（「關於」頁）：開頭一句寫標定用的底圖與條款版本，換算用的資料一行一份寫出提供機關與資料名稱', () => {
    // 換算用的資料（名稱、提供機關、不多不少）和轉檔程式一致，由 scripts/data/national/__tests__/counties.test.ts
    // 比對整份（臺中的兩份另由 scripts/data/taichung/__tests__/drafts.test.ts 檢查）；
    // 標定用的國土測繪中心圖資是寫入包「位置確認」對照的底圖（docs/DATA_SOURCES.md「位置確認」）
    expect(COORDINATE_SOURCES_ATTRIBUTION).toBe(
      '部分場地的經緯度是用下列政府開放資料換算，' +
        '或對照內政部國土測繪中心「臺灣通用電子地圖」、「正射影像圖（通用版）」標定，都依政府資料開放授權條款第1版提供：',
    );
    expect(COORDINATE_SOURCE_LINES).toEqual(COORDINATE_SOURCE_DATASETS.map((d) => `${d.publisher}「${d.title}」`));
    expect(COORDINATE_SOURCE_LINES).toContain('臺中市政府數位發展局「臺中市115年1月至各月份GIS門牌資料」');
    expect(COORDINATE_SOURCE_LINES.at(-1)).toBe('環境部環境管理署「全國公廁建檔資料」');
    expect(new Set(COORDINATE_SOURCE_LINES).size).toBe(COORDINATE_SOURCE_LINES.length);
    // 每一行都寫得出機關與資料名稱（空字串會變成「「」」這種看不出來源的行）
    for (const d of COORDINATE_SOURCE_DATASETS) {
      expect(d.publisher.trim()).not.toBe('');
      expect(d.title.trim()).not.toBe('');
    }
  });

  it('春節日期的出處：寫出機關、資料名稱與條款版本（授權條款要求）', () => {
    expect(LUNAR_CALENDAR_ATTRIBUTION).toBe(
      '場地頁的春節日期，和市場農曆休市日換成的國曆日期，取自交通部中央氣象署「日曆資料」（依政府資料開放授權條款第1版提供）。',
    );
  });

  it('管理單位與電話用的資料（「關於」頁）：開頭一句寫條款版本，一行一份寫出縣市機關與資料名稱、照縣市順序', () => {
    // 不多不少＝寫入包與 localOffices.ts 引用的資料集，由 scripts/data/bundle/__tests__/bundle.test.ts 用編號比對
    expect(CONTACT_SOURCES_ATTRIBUTION).toBe(
      '部分場地的管理單位與電話、沒有電話時列出的詢問機關，取自市場處、公所等機關的網站、上面列的「全國公廁建檔資料」，' +
        '或下列政府開放資料（依政府資料開放授權條款第1版提供）：',
    );
    // 「上面列的」真的列在同一張卡片上面（座標出處那張清單），而且下面不再列一次
    const { dataset, publisher, title } = CONTACT_SOURCE_LISTED_ABOVE;
    expect(COORDINATE_SOURCE_LINES).toContain(`${publisher}「${title}」`);
    expect(CONTACT_SOURCE_DATASETS.map((d) => d.dataset)).not.toContain(dataset);
    expect(CONTACT_SOURCE_LINES).toEqual(CONTACT_SOURCE_DATASETS.map((d) => `${d.publisher}「${d.title}」`));
    expect(CONTACT_SOURCE_LINES).toContain('屏東縣政府社會處「國民年金服務據點」');
    // 每一行都不同：很多縣市的資料名稱一樣（「鄉鎮市區公所」），靠機關全名分辨；也不和座標換算那一段重複
    expect(new Set([...CONTACT_SOURCE_LINES, ...COORDINATE_SOURCE_LINES]).size).toBe(
      CONTACT_SOURCE_LINES.length + COORDINATE_SOURCE_LINES.length,
    );
    expect(new Set(CONTACT_SOURCE_DATASETS.map((d) => d.dataset)).size).toBe(CONTACT_SOURCE_DATASETS.length);
    // 平臺的搜尋結果有時只寫「社會處」，看不出是哪個縣市：一定要寫出縣市，而且照 App 的縣市順序
    const order = [...taiwanMap.counties].sort((a, b) => a.sort - b.sort).map((c) => c.name);
    // 中央機關的資料排在各縣市的後面：全國一份的在前；公司與商業登記一份只收一個縣市，自己也照縣市順序
    // （資料名稱寫「台」，比對時換成「臺」）。是不是中央機關要列出來，不用「開頭不是縣市」判斷，漏寫縣市的才擋得住
    const NATIONWIDE = ['內政部役政司', '環境部資源循環署', '教育部統計處', '交通部觀光署'];
    const at = CONTACT_SOURCE_DATASETS.map((d) => {
      if (NATIONWIDE.includes(d.publisher)) return order.length;
      const central = d.publisher === '經濟部商業發展署';
      const county = order.findIndex((name) => (central ? d.title.replace('台', '臺') : d.publisher).startsWith(name));
      return central && county >= 0 ? order.length + 1 + county : county;
    });
    expect(at).not.toContain(-1);
    expect(CONTACT_SOURCE_LINES).toContain('內政部役政司「全國役政單位資料」');
    expect(CONTACT_SOURCE_LINES).toContain('經濟部商業發展署「高雄市公司登記資料-F零售、批發及餐飲業」');
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});
