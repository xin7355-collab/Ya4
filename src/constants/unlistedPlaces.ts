/**
 * 大家常找、App 沒有收錄的地方：搜尋找不到時說明為什麼（APP_SPEC §4.6）。
 *
 * 為什麼要有：搜「師大夜市」「一中街」「墾丁大街」只看到「找不到」，會以為 App 漏收，或是名字打錯一直換字試。
 *
 * 規則：
 * - 只寫查得到的事，依據與查的日期逐筆記在 docs/DATA_SOURCES.md「搜尋時說明為什麼沒收的地方」；理由會過期，要照那裡重看
 *   （墾丁大街原本記的是「政府沒辦法納管」，2025 年恆春鎮已經通過攤位的自治條例，照舊理由寫就是錯的）。
 * - 不說那裡違法、可以隨便擺，也不寫沒查到的事：沒查到就寫沒查到。
 * - 收進資料庫的，同一次就要從這裡拿掉（搜得到以後這裡不會顯示，留著只會讓人誤會）。
 */

export interface UnlistedPlace {
  /** 平常的叫法。前面加縣市名、區名也認得（「臺中一中街」），不用另外列 */
  names: readonly string[];
  /** 在哪個鄉鎮市區（內政部代碼）：按鈕帶去看那一區有哪些場地 */
  districtCode: string;
  reason: string;
}

/** 名稱以「老街」「商圈」結尾、又不在下面清單裡的 */
export const SHOP_STREET_REASON = '老街、商圈以店面為主。App 收的是有管理單位的市場、夜市、市集。';

const NO_APPROVAL_FOUND = '沒有找到政府核准設攤的資料，也查不到攤位由誰管理，所以沒有收錄。';

export const UNLISTED_PLACES: readonly UnlistedPlace[] = [
  {
    names: ['墾丁大街', '墾丁夜市', '墾丁大街夜市', '墾丁街', '墾丁'],
    districtCode: '10013040',
    reason: '墾丁大街的攤位現在由誰管理還在確認，確認以後就會收進來。想擺攤請先問恆春鎮公所。',
  },
  {
    names: ['師大夜市', '師大商圈', '師大路夜市', '師大'],
    districtCode: '63000030',
    reason: '這一帶以店家為主，臺北市的攤販集中場名單沒有列，也查不到攤位由誰管理，所以沒有收錄。',
  },
  {
    names: ['一中街', '一中夜市', '一中街夜市', '一中商圈', '一中街商圈', '一中'],
    districtCode: '66000050',
    reason: `這一帶以店家為主，${NO_APPROVAL_FOUND}`,
  },
  {
    names: ['東海夜市', '東海別墅夜市', '東海別墅', '東海商圈', '東海別墅商圈'],
    districtCode: '66000250',
    reason: NO_APPROVAL_FOUND,
  },
  { names: ['大里夜市'], districtCode: '66000280', reason: NO_APPROVAL_FOUND },
  {
    names: ['中原夜市', '中原商圈', '中原大學夜市'],
    districtCode: '68000020',
    reason: '桃園市的觀光夜市名單沒有列，也查不到攤位由誰管理，所以沒有收錄。',
  },
  {
    names: ['新莊廟街', '新莊廟街夜市', '新莊老街', '新莊夜市'],
    districtCode: '65000050',
    reason: '新北市的列管夜市和集合攤販名冊都沒有列，也查不到攤位由誰管理，所以沒有收錄。',
  },
  {
    names: ['興南夜市'],
    districtCode: '65000030',
    reason: '新北市的列管夜市和集合攤販名冊都沒有列，也查不到攤位由誰管理，所以沒有收錄。',
  },
  {
    names: ['樹林頭夜市', '樹林頭觀光夜市', '樹林頭'],
    districtCode: '10018020',
    reason: '2026 年 1 月底結束營業（土地要還給國防部），市府說會找新的地點，還沒有查到開在哪裡。',
  },
  {
    names: ['灣裡夜市'],
    districtCode: '67000330',
    reason: '夜市登記的地址就是灣裡市場，市場 2026 年 11 月開始改建，還查不到夜市現在在哪裡擺。',
  },
  {
    names: ['龍潭夜市', '龍潭觀光夜市'],
    districtCode: '68000090',
    reason: '看起來已經結束營業：市府的市場總表沒有列，2024 年的空拍圖也看不到攤棚了。',
  },
  // 老街名稱認不出在哪一區的（名稱開頭就是區名的，例「深坑老街」，程式自己認得）
  { names: ['九份老街', '九份'], districtCode: '65000120', reason: SHOP_STREET_REASON },
  { names: ['十分老街'], districtCode: '65000240', reason: SHOP_STREET_REASON },
  { names: ['內灣老街'], districtCode: '10004080', reason: SHOP_STREET_REASON },
  { names: ['三坑老街'], districtCode: '68000090', reason: SHOP_STREET_REASON },
  // 開頭剛好是別的區名：斗六的太平老街不在臺中市太平區
  { names: ['太平老街'], districtCode: '10009010', reason: SHOP_STREET_REASON },
];
