/**
 * 「關於」頁的排序與贊助政策（APP_SPEC §4.9、§6.7：App 內公開「排序與贊助政策」）。
 *
 * 寫的是 P1 **實際**的排序方式；改任何一個排序時，要一起改這裡（不然就是對使用者說謊）：
 * - 找攤位：SQL `find_venues`（order by 距離, 第幾段, 招商最後一天 nulls last, 名稱）、Mock 版 src/lib/findVenues.ts：有位置依距離；
 *   沒有位置照 src/lib/venueOrder.ts：能報名（快截止的在前）→ 有攤位費 → 知道每週哪幾天營業 → 其他，同一段依名稱
 * - 首頁清單：同一個 `find_venues`，加上 p_by_area（先照 counties.sort_order、再照鄉鎮市區代碼，同一區照上面的順序）。
 *   首頁縣市卡片的前 3 筆、縣市地圖場地超過 150 個時畫哪些，也是這個順序
 * - 鄉鎮市區頁的場地清單：repositories 的 listByDistrict，也照 src/lib/venueOrder.ts（一次讀完整區，在手機上排）
 * - 縣市頁的鄉鎮市區：src/lib/countyDistricts.ts（依場地數由多到少）
 * - 搜尋：SQL `search_venues` 的 rank（名稱或別名完全相同 → 名稱開頭相同 → 名稱包含 → 拆解：縣市／區名開頭、夜市／市場結尾的平常叫法
 *   → 只是那個縣市／區的夜市或市場），示意資料模式 src/lib/venueSearch.ts；下面那句「依名稱相符的程度、完全相同的排最前面」仍然成立
 * - 我要賣什麼：SQL `search_stall_items`、示意資料模式 src/lib/stallSearch.ts。有人賣的依攤數；沒有寫到的、看不出來的，
 *   能報名的在前（快截止的先），再依總攤數（沒有寫到）或名稱（看不出來）
 * 贊助：P5 前不做；做了也只放在標明「贊助」的固定版位，自然排序與篩選永不 join 贊助表（§6.7、DATABASE §11.7）。
 */
export const SORTING_POLICY: readonly string[] = [
  '排序只看資料本身：「找攤位」有開定位時由近到遠；沒開定位時，現在能報名的排最前面（快截止的先），再來是有攤位費的、知道每週哪幾天營業的，其他在後面，條件一樣的依名稱。首頁的清單先分縣市、鄉鎮市區，同一區裡也照這個順序；鄉鎮市區的場地清單也是；縣市頁的鄉鎮市區依場地數由多到少；搜尋結果依名稱相符的程度，名稱完全相同的排最前面。「我要賣什麼」裡，清冊上有人賣的依攤數由多到少；沒有寫到、看不出來的，現在能報名的排最前面（快截止的先），其他依攤數或名稱。',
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

/**
 * 內容政策的網址（APP_SPEC §4.8.1、§4.9「政策連結」、§6：收錄哪些地點、資料怎麼確認、不刊登什麼、資料有錯與下架）。
 * 頁面是靜態檔 `public/content-policy/index.html`，發佈方式與隱私權政策相同；「我的 → 關於」與投稿頁都連到這裡。
 * jest `src/constants/__tests__/contentPolicy.test.ts` 檢查網址與檔案位置對得上、頁面寫的事實與程式一致；
 * 每次網頁部署後 pages.yml 的 verify job 實際讀這個網址。
 */
export const CONTENT_POLICY_URL = 'https://xin7355-collab.github.io/Ya4/content-policy/';
