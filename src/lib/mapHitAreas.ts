/**
 * 地圖的點擊範圍（DESIGN §6.1）：讓「點到哪裡就進哪裡」跟畫面上看到的一致。
 *
 * 1. 名稱的點擊範圍（labelBox）：畫出來的縣市／區名稱，整個字的範圍都進那個名稱的縣市／區。
 *    名稱的寬度常超出自己的範圍——窄長的區、海岸線旁的縣市——只靠字底下的色塊判斷，
 *    點到名稱邊上的字會進隔壁。名稱避讓（placeLabels）用的也是這個框，
 *    所以畫出來的名稱彼此不重疊，點擊範圍也不會重疊。
 * 2. 小縣市放大點擊區（nearestCircleCell）：嘉義市、新竹市、基隆市、澎湖縣在 iPhone 上只有幾 pt，
 *    在代表點（labelPoint）加一個螢幕半徑至少 22pt（直徑 44pt，HIG 最小觸控）的圓；
 *    和別的縣市重疊時，離哪個縣市的代表點近就算哪個——圓只保留「離自己的代表點比離其他代表點近」的部分
 *    （Voronoi 區）。以前是固定 SVG 半徑的整個圓：320pt 寬時基隆市只有 8pt 半徑，
 *    嘉義市的圓又整個蓋住嘉義縣名稱的中心，點「嘉義縣」會進嘉義市。
 *
 * 全部是純函式（Jest：src/lib/__tests__/mapHitAreas.test.ts）。
 */
import type { SvgBox } from './svgPath';

export type Point = readonly [number, number];

/** 小縣市放大點擊區的最小螢幕半徑（pt）：直徑 44pt＝HIG 最小觸控目標 */
export const MIN_HIT_RADIUS_PT = 22;

/** 圓用幾邊形近似（外切：多邊形整個包住圓，邊的中點也不會小於半徑） */
const CIRCLE_SEGMENTS = 48;

/**
 * 名稱所佔的範圍：以代表點為中心，寬＝字數 × 字級，高＝字級 × heightFactor。
 * 全台圖與縣市圖的名稱都是 textAnchor middle、基線在代表點下方 0.35 個字級，
 * 中日韓字的字身大約是基線上 0.88、下 0.12 個字級，所以這個置中的框剛好蓋住字。
 */
export function labelBox(point: Point, chars: number, size: number, heightFactor = 1): SvgBox {
  const width = Math.max(0, chars) * size;
  const height = size * heightFactor;
  return { x: point[0] - width / 2, y: point[1] - height / 2, width, height };
}

/**
 * 換算到螢幕是 minPt 的 SVG 長度。pxPerUnit＝每個 SVG 單位在螢幕上幾 pt（地圖寬 ÷ viewBox 寬）；
 * 還沒量到寬度（0、NaN）時回傳 0：呼叫端就不畫放大點擊區，不會畫出一個巨大的圓。
 */
export function hitRadiusUnits(pxPerUnit: number, minPt = MIN_HIT_RADIUS_PT): number {
  if (!Number.isFinite(pxPerUnit) || pxPerUnit <= 0) return 0;
  return minPt / pxPerUnit;
}

/** 兩個框是否有重疊（只碰到邊不算） */
export function boxesOverlap(a: SvgBox, b: SvgBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export interface CodedBox {
  code: string;
  box: SvgBox;
}

/**
 * 被蓋住的名稱（例：被縣市標記蓋住）：回傳名稱的代碼。被蓋住的名稱不畫、也不給點擊範圍——
 * 字被蓋掉一半看起來像錯字，點下去又會點到上面的標記。
 * 同一個代碼的不算：縣市標記本來就指著自己的名稱，而且放在名稱上緣之上。
 */
export function labelsCoveredBy(labels: readonly CodedBox[], covers: readonly CodedBox[]): Set<string> {
  const out = new Set<string>();
  for (const l of labels) {
    if (covers.some((c) => c.code !== l.code && boxesOverlap(l.box, c.box))) out.add(l.code);
  }
  return out;
}

/**
 * 以 center 為圓心、radius 為半徑的圓，只留下「離 center 比離每個 competitors 都近（或一樣近）」的部分。
 * 回傳多邊形頂點（順時針或逆時針都可）；半徑不合理時回傳空陣列。
 * - 和 center 同一點的競爭者略過（分不出遠近，也不該把自己整個切掉）
 * - 距離 ≥ 2 × 半徑的競爭者略過：二等分線在圓外，切不到
 */
export function nearestCircleCell(center: Point, radius: number, competitors: readonly Point[]): Point[] {
  if (!Number.isFinite(radius) || radius <= 0) return [];
  // 外切多邊形：頂點放在 r / cos(π/n)，邊的中點剛好在半徑 r 上
  const outer = radius / Math.cos(Math.PI / CIRCLE_SEGMENTS);
  let poly: Point[] = [];
  for (let i = 0; i < CIRCLE_SEGMENTS; i += 1) {
    const a = (2 * Math.PI * i) / CIRCLE_SEGMENTS;
    poly.push([center[0] + outer * Math.cos(a), center[1] + outer * Math.sin(a)]);
  }
  for (const o of competitors) {
    const dx = o[0] - center[0];
    const dy = o[1] - center[1];
    const d2 = dx * dx + dy * dy;
    if (d2 === 0 || d2 >= 4 * outer * outer) continue;
    const mx = (center[0] + o[0]) / 2;
    const my = (center[1] + o[1]) / 2;
    // 保留 (p − 中點)·(o − center) ≤ 0 的一側＝離 center 比較近的一側
    poly = clipHalfPlane(poly, (p) => (p[0] - mx) * dx + (p[1] - my) * dy);
    if (poly.length === 0) break;
  }
  return poly;
}

/** Sutherland–Hodgman：留下 side(p) ≤ 0 的部分 */
function clipHalfPlane(poly: readonly Point[], side: (p: Point) => number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = side(a);
    const fb = side(b);
    if (fa <= 0) out.push(a);
    if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) {
      const t = fa / (fa - fb);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  return out;
}

/** 多邊形 → SVG path（絕對座標 M/L/Z，小數 digits 位；空多邊形回傳空字串） */
export function polygonPath(poly: readonly Point[], digits = 1): string {
  if (poly.length < 3) return '';
  const f = (n: number) => String(Number(n.toFixed(digits)));
  return `M${poly.map((p) => `${f(p[0])} ${f(p[1])}`).join('L')}Z`;
}
