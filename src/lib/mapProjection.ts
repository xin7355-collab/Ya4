/**
 * WGS84 經緯度 → 預先產生的 SVG 地圖座標（純函式，不打包 d3）。
 *
 * 地圖資產（assets/maps，scripts/map/build-map-assets.mjs）是用 d3 geoMercator 的 fitExtent 畫的；
 * 產生器把每個投影群組的 scale／translate 輸出成 `projections`（schemaVersion 2）。
 * d3-geo 3.1.2 的公式（node_modules/d3-geo/dist/d3-geo.mjs：mercatorRaw＋scaleTranslate，
 * center [0,0]、rotate 0、angle 0、未反轉；產生器會檢查這幾個值，不是 0 就中止）：
 *
 *   x = translate[0] + scale × λ
 *   y = translate[1] − scale × ln(tan(π/4 + φ/2))        （λ、φ 為弧度）
 *
 * 單點投影不經過 d3 的裁切（clip）與重取樣（resample），所以兩個數字就能完全重現；
 * Jest 用產生器同時輸出的 d3 計算結果（fixtures/projection_cases.json）對照，誤差 ≤ 0.05 SVG 單位。
 *
 * 同一張圖可能有好幾組投影（全台圖的主圖＋馬祖／金門／烏坵插圖框、金門縣圖的烏坵插圖），
 * 畫點之前要先挑對群組：有縣市／鄉鎮代碼就依代碼挑（最可靠），同一代碼對到多組（金門＋烏坵）再依範圍挑；
 * 沒有代碼就依範圍挑，範圍小的（插圖框）優先——烏坵在本島主圖的外框範圍內，不能先比主圖。
 */
import type { MapProjectionGroup, MapProjectionParams, SvgPoint } from '@/types/map';

const DEG = Math.PI / 180;
/** Web Mercator 的有效緯度上限；超過時 ln(tan) 發散，直接當作無效座標 */
export const MAX_MERCATOR_LAT = 85;
/** 依範圍挑群組時的容許誤差（度）：bbox 來自簡化後的圖形，邊界上的點（海岸、離島）可能略為超出 */
export const BBOX_TOLERANCE_DEG = 0.02;

function isFiniteNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/** 經緯度是否可投影（有限數值、經度 ±180、緯度 ±85） */
export function isProjectableLngLat(lng: number, lat: number): boolean {
  return isFiniteNumber(lng) && isFiniteNumber(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= MAX_MERCATOR_LAT;
}

/** d3 geoMercator 的正向投影；座標無效時回傳 null（不要讓 NaN 畫到畫面上） */
export function projectMercator(params: MapProjectionParams, lng: number, lat: number): SvgPoint | null {
  if (!isProjectableLngLat(lng, lat)) return null;
  const [tx, ty] = params.translate;
  const lambda = lng * DEG;
  const phi = lat * DEG;
  return [tx + params.scale * lambda, ty - params.scale * Math.log(Math.tan(Math.PI / 4 + phi / 2))];
}

function bboxContains(g: MapProjectionGroup, lng: number, lat: number, tol: number): boolean {
  const [w, s, e, n] = g.bbox;
  return lng >= w - tol && lng <= e + tol && lat >= s - tol && lat <= n + tol;
}

function bboxArea(g: MapProjectionGroup): number {
  const [w, s, e, n] = g.bbox;
  return (e - w) * (n - s);
}

/** 點到 bbox 的距離平方（度²）；在範圍內為 0 */
function bboxDistance2(g: MapProjectionGroup, lng: number, lat: number): number {
  const [w, s, e, n] = g.bbox;
  const dx = lng < w ? w - lng : lng > e ? lng - e : 0;
  const dy = lat < s ? s - lat : lat > n ? lat - n : 0;
  return dx * dx + dy * dy;
}

/**
 * 挑投影群組：
 * 1. 有代碼：只在 codes 含該代碼的群組裡挑；只有一組就是它；多組時取範圍包含該點者（範圍小的優先），
 *    都不包含就取離得最近的一組（簡化邊界外一點點的海岸座標）。
 * 2. 沒有代碼（或代碼不在任何群組）：範圍包含該點的群組中，面積最小者；都不包含回傳 null
 *    （不在這張圖上，例如外縣市的座標）。
 */
export function pickProjectionGroup(
  groups: readonly MapProjectionGroup[],
  lng: number,
  lat: number,
  code?: string | null,
): MapProjectionGroup | null {
  if (!isProjectableLngLat(lng, lat) || groups.length === 0) return null;
  const bySmallest = [...groups].sort((a, b) => bboxArea(a) - bboxArea(b));
  const candidates = code ? bySmallest.filter((g) => g.codes.includes(code)) : [];
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    const inside = candidates.find((g) => bboxContains(g, lng, lat, BBOX_TOLERANCE_DEG));
    if (inside) return inside;
    return [...candidates].sort((a, b) => bboxDistance2(a, lng, lat) - bboxDistance2(b, lng, lat))[0];
  }
  return bySmallest.find((g) => bboxContains(g, lng, lat, BBOX_TOLERANCE_DEG)) ?? null;
}

/**
 * 把經緯度畫到某張地圖資產上（全台圖或縣市圖）。
 * @param code 該點所屬的縣市（全台圖）或鄉鎮市區（縣市圖）代碼；知道就傳，挑群組最可靠
 * @returns SVG 座標；座標無效或不在這張圖的任何群組範圍內時回傳 null
 */
export function projectToMap(
  asset: { projections: readonly MapProjectionGroup[] },
  lng: number,
  lat: number,
  code?: string | null,
): SvgPoint | null {
  const group = pickProjectionGroup(asset.projections, lng, lat, code);
  return group ? projectMercator(group, lng, lat) : null;
}
