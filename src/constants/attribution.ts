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

export const DISCLAIMER_SHORT = '資訊僅供參考，實際以主辦／管理單位公告為準。';

export const DISCLAIMER_FULL = [
  '本 App 彙整公有市場、夜市、商圈與活動招商等公開資訊，協助攤販尋找合法的擺攤機會。',
  '所有營業時間、攤位費與招商資訊僅供參考，實際以主辦／管理單位公告為準；資料可能因時間而變動，請留意每筆資料的「確認日期」與可信度標籤。',
  '本站只收錄有管理單位、主辦單位或合法招商的地點，不收錄「路邊空地可以擺」等可能違反道路交通管理處罰條例或各縣市攤販管理自治條例的地點。',
  '標示「示意」的資料為介面展示用的虛構內容，並非真實場地資訊。',
];

export const DEMO_NOTICE = '目前顯示的是「示意資料」，僅供介面展示，並非真實場地資訊。';
