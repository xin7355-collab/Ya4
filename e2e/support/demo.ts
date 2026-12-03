/**
 * E2E 依賴的示意資料（src/data/demo/venues.ts）與行政區代碼。
 * E2E 一律在 Mock 模式打包（沒有 Supabase 設定），所以這些資料是固定的；
 * 示意資料改版時只要改這一個檔案。
 */
export const PILOT = {
  code: '66000',
  name: '臺中市',
  /** 地圖上的縣市標籤用簡稱 */
  mapLabel: '台中',
  districtCount: 29,
} as const;

export const EAST_DISTRICT = { code: '66000020', name: '東區' } as const;

/** 同一棟市場有「早市」與「黃昏市場」兩個營業時段（session_type），兩個分類都要找得到它 */
export const EAST_MARKET = {
  id: '7b1c4a10-0001-4000-8000-000000000001',
  name: '【示意】東區公有零售市場',
} as const;

/**
 * 租金按檔計價（每檔 NT$1,500，農曆初一、十五）的廟會市集：保守規則下每營業日估算為 null，
 * 畫面要顯示原始租金「按檔 NT$1,500／檔」與「無法換算每營業日」（src/lib/fee.ts）
 */
export const DAJIA_TEMPLE = {
  id: '7b1c4a10-0006-4000-8000-000000000006',
  name: '【示意】大甲宮前廟會市集',
  district: { code: '66000110', name: '大甲區' },
  rawRent: '按檔 NT$1,500／檔',
} as const;

/** 有官方網站與社群專頁的假日市集：場地頁兩個外部按鈕都要出現、點了都要記 outbound_click */
export const XITUN_FAIR = {
  id: '7b1c4a10-0003-4000-8000-000000000003',
  name: '【示意】西屯假日創意市集',
  websiteUrl: 'https://example.com/demo-market',
  socialUrl: 'https://example.com/demo-social',
} as const;

/** 只在週一、四營業的夜市：篩「週六」時一定不能出現 */
export const BEITUN_WEEKDAY_NIGHT = { name: '【示意】北屯週間夜市' } as const;

/** 非試點縣市：屏東縣（33 個鄉鎮市），畫面上不能出現「0」 */
export const NON_PILOT = { code: '10013', name: '屏東縣', districtCount: 33 } as const;
