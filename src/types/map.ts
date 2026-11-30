/**
 * 地圖資產型別（對應 scripts/map/build-map-assets.mjs 的輸出格式）
 * schemaVersion 變動時，產生器與此檔必須同步修改。
 */

/** [lng, lat]，WGS84 (EPSG:4326) */
export type LngLat = [number, number];
/** [west, south, east, north]，WGS84 */
export type LngLatBBox = [number, number, number, number];
/** SVG 平面座標 [x, y] */
export type SvgPoint = [number, number];

export type RegionKey = 'north' | 'central' | 'south' | 'east' | 'islands';

export interface MapSource {
  package: string;
  attribution: string;
}

export interface TaiwanMapCounty {
  /** 內政部縣市代碼（5 碼，例：66000 = 臺中市） */
  code: string;
  /** 官方全名（臺字），例：臺中市 */
  name: string;
  /** 地圖標籤用短名，例：台中 */
  shortName: string;
  nameEn: string;
  region: RegionKey;
  sort: number;
  districtCount: number;
  /** 若位於插圖框內（金門、馬祖）則為插圖框 id */
  inset: string | null;
  labelPoint: SvgPoint;
  centroid: LngLat;
  bbox: LngLatBBox;
  /** SVG path data */
  d: string;
}

export interface TaiwanMapInset {
  id: string;
  label: string;
  /** [x, y, width, height]（SVG 座標） */
  frame: [number, number, number, number];
  countyCode: string;
}

export interface TaiwanMapAsset {
  schemaVersion: 1;
  source: MapSource;
  viewBox: [number, number, number, number];
  outline: string;
  insets: TaiwanMapInset[];
  counties: TaiwanMapCounty[];
}

export interface CountyMapDistrict {
  /** 內政部鄉鎮市區代碼（8 碼，例：66000020 = 臺中市東區） */
  code: string;
  name: string;
  nameEn: string;
  labelPoint: SvgPoint;
  centroid: LngLat;
  bbox: LngLatBBox;
  d: string;
}

export interface CountyMapAsset {
  schemaVersion: 1;
  source: MapSource;
  code: string;
  name: string;
  shortName: string;
  viewBox: [number, number, number, number];
  insets: { label: string; frame: [number, number, number, number] }[];
  districts: CountyMapDistrict[];
}
