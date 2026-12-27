/**
 * 圖資與資料來源標示（顯示於「關於」頁與縣市地圖角落）。
 */
import { taiwanMap } from '@/assets/maps';

/** 地圖角落短標示 */
export const MAP_ATTRIBUTION_SHORT = '行政區界：內政部國土測繪中心（政府資料開放授權條款第1版）';

/** 完整標示（來自地圖產生器輸出） */
export const MAP_ATTRIBUTION_FULL: string = taiwanMap.source.attribution;

export const MAP_SOURCE_PACKAGE: string = taiwanMap.source.package;

export const OGDL_LICENSE_NAME = '政府資料開放授權條款第1版';
export const OGDL_LICENSE_URL = 'https://data.gov.tw/license';

/**
 * 場地座標換算用的政府開放資料（「關於」頁「場地資料來源」，一行一份）。
 * 轉檔程式用這些資料把地址換成經緯度：臺中市的門牌與觀光景點（scripts/data/taichung）、其他縣市的門牌檔，
 * 沒有門牌檔的縣市用環境部的公廁資料（scripts/data/national；docs/DATA_SOURCES.md「座標」「全國」）。
 * 它們不是場地資料本身的出處（場地頁的「資料來源」只列場地資料），但換出來的座標公開在地圖與場地頁，
 * 政府資料開放授權條款要求標示提供機關與資料名稱，所以統一標在「關於」頁。
 * 順序照 App 的縣市順序（地圖資產的 sort），全國的公廁資料放最後。名稱、提供機關和轉檔程式相同、不多不少
 * （scripts/data/national/__tests__/counties.test.ts 比對整份；臺中的兩份另由 drafts.test.ts 檢查）；改字前先到資料集頁核對。
 */
export const COORDINATE_SOURCE_DATASETS: readonly { publisher: string; title: string }[] = [
  { publisher: '臺北市政府民政局', title: '臺北市門牌位置數值資料' },
  { publisher: '新北市政府民政局', title: '新北市門牌位置數值資料' },
  { publisher: '桃園市政府民政局', title: '桃園市門牌位置坐標資料' },
  { publisher: '新竹市政府民政處', title: '新竹市門牌坐標資料-僅供參考' },
  { publisher: '新竹縣政府民政處', title: '新竹縣門牌位置' },
  { publisher: '苗栗縣政府', title: '苗栗縣迄115年6月30日門牌點位維護系統門牌座標資料' },
  { publisher: '臺中市政府數位發展局', title: '臺中市115年1月至各月份GIS門牌資料' },
  { publisher: '臺中市政府觀光旅遊局', title: '臺中市觀光景點' },
  { publisher: '彰化縣政府民政處', title: '彰化縣門牌點位資料' },
  { publisher: '南投縣政府', title: '南投縣門牌座標資料' },
  { publisher: '雲林縣政府', title: '雲林縣門牌座標資料' },
  { publisher: '嘉義市政府', title: '嘉義市門牌位置' },
  { publisher: '臺南市政府民政局', title: '臺南市門牌坐標資料-僅供參考' },
  { publisher: '花蓮縣政府', title: '花蓮縣門牌點位資料' },
  { publisher: '臺東縣政府', title: '臺東縣市門牌坐標資料' },
  { publisher: '金門縣政府民政處', title: '金門縣門牌位置數值資料' },
  { publisher: '環境部環境管理署', title: '全國公廁建檔資料' },
];

/** 「關於」頁一行一份：提供機關「資料名稱」 */
export const COORDINATE_SOURCE_LINES: readonly string[] = COORDINATE_SOURCE_DATASETS.map(
  (d) => `${d.publisher}「${d.title}」`,
);

/**
 * 標定場地位置時對照的國土測繪中心圖資（2026-12-09 起）：門牌換不到座標、用估計位置寫入的場地，Claude 對照這兩份
 * 圖資上的標示找到確切位置，再用寫入包的「位置確認」改好（ADR-0017 補充、docs/DATA_SOURCES.md「位置確認」）。
 * 不是轉檔程式用的資料，所以和 COORDINATE_SOURCE_DATASETS（Jest 會和轉檔程式比對）分開列。
 */
export const COORDINATE_REFERENCE_MAPS: readonly { publisher: string; title: string }[] = [
  { publisher: '內政部國土測繪中心', title: '臺灣通用電子地圖' },
  { publisher: '內政部國土測繪中心', title: '正射影像圖（通用版）' },
];

/** 「機關「資料名稱」」，同一個機關連續的寫在一起：內政部國土測繪中心「甲」、「乙」 */
function citeDatasets(list: readonly { publisher: string; title: string }[]): string {
  return list.map((d, i) => (i > 0 && list[i - 1]!.publisher === d.publisher ? '' : d.publisher) + `「${d.title}」`).join('、');
}

/**
 * 「關於」頁座標出處的開頭一句，下面接 COORDINATE_SOURCE_LINES。17 份寫成一整段在手機上讀不完，所以拆成清單
 * （2026-12-10：全國轉檔用到各縣市的門牌檔與公廁資料之後）
 */
export const COORDINATE_SOURCES_ATTRIBUTION = `部分場地的經緯度是用下列政府開放資料換算，或對照${citeDatasets(
  COORDINATE_REFERENCE_MAPS,
)}標定，都依${OGDL_LICENSE_NAME}提供：`;

/**
 * 場地「管理或主辦單位」與電話、沒有電話時列出的詢問機關（localOffices.ts）用的政府開放資料（「關於」頁「場地資料來源」，
 * 一行一份；2026-12-25，ADR-0017 補充二十九、三十二～三十四，ADR-0014 補充二十六）。
 * 場地頁的「資料來源」只列場地基本資料原本那一筆，後來由寫入包補上的管理單位與電話不換來源，所以出處統一標在這裡
 * （授權條款要求標示提供機關與資料名稱）。`dataset` 是政府資料開放平臺的資料集編號：寫入包「管理單位與電話」和
 * localOffices.ts 引用的資料集，和這份名單加上 CONTACT_SOURCE_LISTED_ABOVE 一樣、不多不少，
 * 由 scripts/data/bundle/__tests__/bundle.test.ts 比對。
 * 順序照 App 的縣市順序，中央機關的放最後（一樣照縣市排）；名稱與提供機關照資料集頁，改字前先核對。
 */
export const CONTACT_SOURCE_DATASETS: readonly { dataset: number; publisher: string; title: string }[] = [
  { dataset: 132134, publisher: '臺北市政府人事處', title: '臺北市政府各機關學校聯絡資訊' },
  { dataset: 123113, publisher: '新北市政府人事處', title: '新北市政府各機關電話、地址資訊' },
  { dataset: 125797, publisher: '新北市政府農業局', title: '新北市漁會通訊資料' },
  { dataset: 125863, publisher: '新北市政府經濟發展局', title: '新北市公有市場及超市清冊' },
  { dataset: 26113, publisher: '桃園市政府農業局', title: '桃園市漁會通訊資料' },
  { dataset: 67539, publisher: '新竹市政府產業發展處', title: '新竹市公有零售市場名冊' },
  { dataset: 67528, publisher: '新竹市政府民政處', title: '臺閩地區役政單位連絡、傳真電話一覽表' },
  { dataset: 162710, publisher: '新竹縣政府社會處', title: '新竹縣鄉鎮市公所' },
  { dataset: 109277, publisher: '新竹縣政府人事處', title: '新竹縣政府機關通訊錄' },
  { dataset: 85788, publisher: '宜蘭縣政府', title: '宜蘭縣各鄉鎮市公所資訊' },
  { dataset: 173804, publisher: '苗栗縣政府社會處', title: '苗栗縣國民年金服務據點' },
  { dataset: 173930, publisher: '苗栗縣政府社會處', title: '苗栗縣社區活動中心' },
  { dataset: 85005, publisher: '臺中市政府人事處', title: '臺中市政府及所屬各級機關學校基本資訊' },
  { dataset: 83850, publisher: '臺中市政府農業局', title: '臺中市漁會資料' },
  { dataset: 85003, publisher: '臺中市政府經濟發展局', title: '臺中市公有零售市場地址及聯絡電話' },
  { dataset: 84958, publisher: '臺中市政府經濟發展局', title: '臺中市公有市場委託經營清冊' },
  { dataset: 85708, publisher: '彰化縣政府民政處', title: '彰化縣各鄉鎮市公所通訊資料' },
  { dataset: 110050, publisher: '南投縣政府', title: '國民年金服務據點' },
  { dataset: 38381, publisher: '南投縣政府', title: '南投縣文化設施' },
  { dataset: 114356, publisher: '雲林縣政府', title: '鄉鎮市區公所' },
  { dataset: 137452, publisher: '嘉義縣衛生局', title: '嘉義縣依法設置哺集乳室清冊' },
  { dataset: 90375, publisher: '嘉義縣社會局', title: '嘉義縣避難收容處所' },
  { dataset: 133979, publisher: '嘉義縣社會局', title: '嘉義縣物資儲備所' },
  { dataset: 134983, publisher: '屏東縣政府社會處', title: '國民年金服務據點' },
  { dataset: 155914, publisher: '屏東縣政府衛生局', title: '哺集乳室' },
  { dataset: 148075, publisher: '花蓮縣政府', title: '花蓮縣政府暨各鄉鎮公所役政單位聯絡一覽表' },
  { dataset: 159511, publisher: '花蓮縣政府', title: '鄉鎮市區公所' },
  { dataset: 148077, publisher: '花蓮縣政府', title: '花蓮縣公立殯葬設施資訊' },
  { dataset: 148121, publisher: '花蓮縣衛生局', title: '花蓮縣依法應設置哺集乳室清冊' },
  { dataset: 165808, publisher: '臺東縣政府社會處', title: '109年度臺東縣鄉鎮市區公所' },
  { dataset: 113384, publisher: '澎湖縣政府', title: '澎湖縣馬公市颱(洪)災害、地震災害避難收容場所一覽表' },
  { dataset: 113389, publisher: '澎湖縣政府', title: '澎湖縣七美鄉颱(洪)災害、地震災害避難收容場所一覽表' },
  { dataset: 113387, publisher: '澎湖縣政府', title: '澎湖縣西嶼鄉颱(洪)災害、地震災害避難收容場所一覽表' },
  { dataset: 109785, publisher: '金門縣政府社會處', title: '金門縣社區活動中心' },
  { dataset: 8218, publisher: '內政部役政司', title: '全國役政單位資料' },
  { dataset: 6360, publisher: '環境部資源循環署', title: '全國各縣市清潔隊資料' },
  { dataset: 6091, publisher: '教育部統計處', title: '大專校院名錄' },
  { dataset: 7777, publisher: '交通部觀光署', title: '景點 - 觀光資訊資料庫' },
  // 公司與商業登記（ADR-0017 補充三十三）：登記在市場的門牌上、或名稱裡有市場名字的業者。資料名稱照平臺寫「台」
  { dataset: 54293, publisher: '經濟部商業發展署', title: '台北市公司登記資料-F零售、批發及餐飲業' },
  { dataset: 52927, publisher: '經濟部商業發展署', title: '桃園市商業登記資料-F零售、批發及餐飲業' },
  { dataset: 54286, publisher: '經濟部商業發展署', title: '台中市公司登記資料-I專業、科學及技術服務業' },
  { dataset: 52935, publisher: '經濟部商業發展署', title: '台中市商業登記資料-F零售、批發及餐飲業' },
  { dataset: 54298, publisher: '經濟部商業發展署', title: '台南市公司登記資料-F零售、批發及餐飲業' },
  { dataset: 52933, publisher: '經濟部商業發展署', title: '台南市商業登記資料-F零售、批發及餐飲業' },
  { dataset: 54297, publisher: '經濟部商業發展署', title: '高雄市公司登記資料-F零售、批發及餐飲業' },
  { dataset: 52931, publisher: '經濟部商業發展署', title: '高雄市商業登記資料-F零售、批發及餐飲業' },
];

/** 「關於」頁一行一份：提供機關「資料名稱」 */
export const CONTACT_SOURCE_LINES: readonly string[] = CONTACT_SOURCE_DATASETS.map((d) => `${d.publisher}「${d.title}」`);

/**
 * 管理單位也用到、但同一張卡片上面的座標出處已經列過的資料：再列一行就重複了，所以只在開頭一句寫「上面列的」
 * （夜市、民有市場、漁市的管理單位，很多只有公廁登記資料寫得出來）
 */
export const CONTACT_SOURCE_LISTED_ABOVE = { dataset: 30794, publisher: '環境部環境管理署', title: '全國公廁建檔資料' } as const;

/** 「關於」頁管理單位與電話出處的開頭一句，下面接 CONTACT_SOURCE_LINES（機關網站引用的是事實，不列網址） */
export const CONTACT_SOURCES_ATTRIBUTION = `部分場地的管理單位與電話、沒有電話時列出的詢問機關，取自市場處、公所等機關的網站、上面列的「${CONTACT_SOURCE_LISTED_ABOVE.title}」，或下列政府開放資料（依${OGDL_LICENSE_NAME}提供）：`;

/**
 * 農曆換國曆的出處：「關於」頁「場地資料來源」。用在春節是哪幾天（src/constants/lunarNewYear.ts），
 * 和市場「農曆每月十七日休市」換成的日期（寫入包 20261231-monthly-closing-days，ADR-0017 補充四十四）。
 */
export const LUNAR_CALENDAR_ATTRIBUTION = `場地頁的春節日期，和市場農曆休市日換成的國曆日期，取自交通部中央氣象署「日曆資料」（依${OGDL_LICENSE_NAME}提供）。`;

export const DISCLAIMER_SHORT = '資訊僅供參考，實際以主辦／管理單位公告為準。';

/**
 * 攤位費與招商區塊固定顯示（不可關閉；CLAUDE.md §8、APP_SPEC §6.3、DESIGN §5.5）。
 * 逐字使用，不要改寫。
 */
export const DISCLAIMER_FEE_RECRUITMENT =
  '資訊僅供參考，擺攤前請向主管機關或管理單位確認。本平台不經手報名與金流，請勿先匯款。';

/**
 * 攤位營業項目（場地頁區塊、「我要賣什麼」查詢）固定顯示（ADR-0020）：清冊是政府公開資料的某一天，
 * 不是現況；有人賣、沒人賣都要攤販自己再確認。
 */
export const DISCLAIMER_STALL_ITEMS =
  '攤位清單來自政府公開資料，是資料日期當時的情形，攤位常有變動；資訊僅供參考，擺攤前請向管理單位確認。';

/** 合法性未查證時，詳情頁徽章下方的說明（DESIGN §5.7） */
export const LEGAL_UNKNOWN_NOTICE = '此地點的合法性尚未查證，擺攤前請先向主管機關確認。';

/**
 * 場地頁點合法性徽章打開的說明，最後一定附這段（APP_SPEC §4.4「以主管機關公告為準」、§6.3）。
 * 合法性類別是本平台整理的結果，不是官方認證；逐字使用，不要改寫。
 */
export const LEGAL_BASIS_AUTHORITY_NOTE =
  '合法性類別由本平台依公開資料與管理單位提供的資訊整理，僅供參考；實際以主管機關公告為準。';

export const DISCLAIMER_FULL = [
  '本 App 彙整公有市場、夜市、商圈與活動招商等公開資訊，協助攤販尋找合法的擺攤機會。',
  '所有營業時間、攤位費與招商資訊僅供參考，實際以主辦／管理單位公告為準；資料可能因時間而變動，請留意每筆資料的「確認日期」與可信度標籤。',
  '本站只收錄有管理單位、主辦單位或合法招商的地點，不收錄「路邊空地可以擺」等可能違反道路交通管理處罰條例或各縣市攤販管理自治條例的地點。',
  // ADR-0021 起未查證的地點也列出來（2026-12-25 約三成）：只寫上一段，會讓人以為列出來的都已經確定合法
  '標示「合法性未查證」的地點，是本站還沒查到設置許可或核准的依據，不代表可以合法擺攤；擺攤前請先向主管機關確認。',
  '標示「示意」的資料為介面展示用的虛構內容，並非真實場地資訊。',
];

export const DEMO_NOTICE = '目前顯示的是「示意資料」，僅供介面展示，並非真實場地資訊。';

/** 分享出去的文字裡有示意場地時，第一行寫這句（收到的人看不到 App 上的橫幅與徽章；src/lib/shareText.ts） */
export const DEMO_SHARE_NOTICE = '【示意資料】僅供介面展示，並非真實場地資訊。';

/**
 * 示意資料模式（沒有設定 Supabase：網頁預覽、本機開發）每一頁最上方常駐的橫幅（APP_SPEC §3.4）。
 * 一行放得下 iPhone SE（320 寬）：不要加長。
 */
export const DEMO_MODE_BANNER = '目前顯示示意資料，並非真實場地資訊';
