/**
 * 區域分組（UI 用，不是行政層級）：北部／中部／南部／東部／離島。
 * 縣市所屬區域來自地圖資產（taiwanMap.counties[].region，與 counties.region 一致）。
 * 注意：蘭嶼、綠島屬臺東縣，琉球鄉屬屏東縣；縣市層級仍歸東部/南部，
 * 鄉鎮層級以 districts.is_outlying 標示離島。
 */
import type { RegionKey } from '@/types/map';

export interface RegionMeta {
  key: RegionKey;
  label: string;
}

export const REGIONS: readonly RegionMeta[] = [
  { key: 'north', label: '北部' },
  { key: 'central', label: '中部' },
  { key: 'south', label: '南部' },
  { key: 'east', label: '東部' },
  { key: 'islands', label: '離島' },
];

export const REGION_LABEL: Readonly<Record<RegionKey, string>> = {
  north: '北部',
  central: '中部',
  south: '南部',
  east: '東部',
  islands: '離島',
};

/** 台灣本島中間（找攤位的地圖沒有結果、沒有定位也沒選縣市時的預設中心；ADR-0019 起不再預設試點臺中市） */
export const TAIWAN_CENTER = { lng: 120.97, lat: 23.75 } as const;

/** 小縣市：SVG 點擊區不足 44pt，地圖加透明放大點擊區，並一定出現在下方 chip 清單 */
export const SMALL_COUNTY_CODES: readonly string[] = ['10020', '10018', '10017', '10016', '09020', '09007'];
