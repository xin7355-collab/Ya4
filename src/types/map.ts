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

/** d3 geoMercator 的投影參數（center [0,0]、rotate 0；公式見 src/lib/mapProjection.ts） */
export interface MapProjectionParams {
  /** projection.scale()：SVG 單位／弧度 */
  scale: number;
  /** projection.translate()：[tx, ty]（SVG 單位） */
  translate: [number, number];
}

/**
 * 一個投影群組：同一張 SVG 上用同一組參數畫的圖形（全台主圖、馬祖／金門／烏坵插圖框、各縣市圖、金門縣的烏坵插圖）。
 * 插圖框是另外放大的，所以同一張圖上可能有好幾組參數；畫座標點前要先挑對群組。
 */
export interface MapProjectionGroup extends MapProjectionParams {
  /** 'main' | 'matsu' | 'kinmen' | 'wuqiu' */
  id: string;
  /** 這一組圖形的 WGS84 範圍 */
  bbox: LngLatBBox;
  /** 用這一組投影畫的縣市代碼（全台圖）或鄉鎮市區代碼（縣市圖），已排序 */
  codes: string[];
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
  schemaVersion: 2;
  source: MapSource;
  viewBox: [number, number, number, number];
  outline: string;
  insets: TaiwanMapInset[];
  /** 主圖＋各插圖框的投影參數（schemaVersion 2 起） */
  projections: MapProjectionGroup[];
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
  schemaVersion: 2;
  source: MapSource;
  code: string;
  name: string;
  shortName: string;
  viewBox: [number, number, number, number];
  insets: { label: string; frame: [number, number, number, number] }[];
  /** 縣市圖的投影參數：一般只有 'main'；金門縣另有烏坵插圖 'wuqiu'（schemaVersion 2 起） */
  projections: MapProjectionGroup[];
  districts: CountyMapDistrict[];
}
