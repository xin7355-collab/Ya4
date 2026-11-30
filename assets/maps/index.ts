/* 由 scripts/map/build-map-assets.mjs 自動產生，請勿手動修改 */
import type { CountyMapAsset, TaiwanMapAsset } from '@/types/map';

/** 全台縣市圖（約 59 KB），首頁立即需要，直接載入。 */
export const taiwanMap: TaiwanMapAsset = require('./taiwan.json');

/** 各縣市鄉鎮市區圖：以函式包裝 require，呼叫時才解析 JSON，避免啟動時一次載入 22 縣市。 */
const loaders: Record<string, () => CountyMapAsset> = {
  '09007': () => require('./counties/09007.json'),
  '09020': () => require('./counties/09020.json'),
  '10002': () => require('./counties/10002.json'),
  '10004': () => require('./counties/10004.json'),
  '10005': () => require('./counties/10005.json'),
  '10007': () => require('./counties/10007.json'),
  '10008': () => require('./counties/10008.json'),
  '10009': () => require('./counties/10009.json'),
  '10010': () => require('./counties/10010.json'),
  '10013': () => require('./counties/10013.json'),
  '10014': () => require('./counties/10014.json'),
  '10015': () => require('./counties/10015.json'),
  '10016': () => require('./counties/10016.json'),
  '10017': () => require('./counties/10017.json'),
  '10018': () => require('./counties/10018.json'),
  '10020': () => require('./counties/10020.json'),
  '63000': () => require('./counties/63000.json'),
  '64000': () => require('./counties/64000.json'),
  '65000': () => require('./counties/65000.json'),
  '66000': () => require('./counties/66000.json'),
  '67000': () => require('./counties/67000.json'),
  '68000': () => require('./counties/68000.json'),
};

export const COUNTY_CODES = ["09007","09020","10002","10004","10005","10007","10008","10009","10010","10013","10014","10015","10016","10017","10018","10020","63000","64000","65000","66000","67000","68000"] as const;

export function loadCountyMap(countyCode: string): CountyMapAsset | null {
  const loader = loaders[countyCode];
  return loader ? loader() : null;
}
