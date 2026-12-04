/**
 * 「關於」頁的排序與贊助政策（APP_SPEC §4.9、§6.7：App 內公開「排序與贊助政策」）。
 *
 * 寫的是 P1 **實際**的排序方式；改任何一個排序時，要一起改這裡（不然就是對使用者說謊）：
 * - 找攤位：SQL `find_venues`（order by 距離 nulls last, 名稱）、Mock 版 src/lib/findVenues.ts：有位置依距離，沒有依名稱
 * - 鄉鎮市區頁的場地清單：repositories 的 listByDistrict（依名稱）
 * - 縣市頁的鄉鎮市區：src/lib/countyDistricts.ts（依場地數由多到少）
 * - 搜尋：SQL `search_venues` 的 rank（名稱或別名完全相同 → 名稱開頭相同 → 名稱包含）
 * 贊助：P5 前不做；做了也只放在標明「贊助」的固定版位，自然排序與篩選永不 join 贊助表（§6.7、DATABASE §11.7）。
 */
export const SORTING_POLICY: readonly string[] = [
  '排序只看資料本身：「找攤位」有開定位時由近到遠，沒開定位時依名稱；鄉鎮市區的場地清單依名稱；縣市頁的鄉鎮市區依場地數由多到少；搜尋結果依名稱相符的程度，名稱完全相同的排最前面。',
  '目前沒有任何贊助或付費排序。可信度標籤只看資料怎麼確認、多久以前確認，不能付費取得。',
  '日後如果開放贊助，只會放在標明「贊助」的固定位置，不會改變上面的排序、篩選結果與可信度標籤。',
];

/**
 * 隱私權政策的網址（APP_SPEC §4.9「政策連結」、§6.4；App Store 5.1.1(i) 上架必備）。
 * 頁面本身是靜態檔 `public/privacy/index.html`：expo export 會把 public/ 原樣複製到網頁打包輸出，
 * pages.yml 隨網頁預覽一起發佈（ADR-0003：政策這類純靜態頁可以放 GitHub Pages）；/Ya4 是 pages.yml 的
 * EXPO_BASE_URL（＝repo 名稱）。jest `src/constants/__tests__/privacyPolicy.test.ts` 檢查網址與檔案位置對得上。
 * 換網址（例如改用自己的網域）時，這裡與 App Store Connect 的「隱私權政策網址」一起改。
 */
export const PRIVACY_POLICY_URL = 'https://xin7355-collab.github.io/Ya4/privacy/';
