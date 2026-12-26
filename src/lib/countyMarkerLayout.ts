/**
 * 全台圖縣市標記的排版（純函式；DESIGN §6.1「縣市標記」、APP_SPEC §4.1）。
 *
 * 為什麼要排版：示意資料只有臺中市有標記，正式資料 22 個縣市都有。每個標記都照自己的代表點放時，
 * 390pt 寬的手機上基隆市的泡泡蓋掉臺北市的三分之一、嘉義縣蓋掉嘉義市的三成，數字被切掉；
 * 縣市名稱也幾乎都被標記擋住，看不出哪個數字是哪個縣市（2026-12-25 用正式資料的副本發現）。
 *
 * 作法：
 * 1. 泡泡裡寫「名稱＋件數」（台中 119；不到 10 個只寫名稱），有標記的縣市地圖上不再另外畫名稱。
 * 2. 泡泡先放在代表點正上方，互相蓋到的推開到至少隔 COUNTY_MARKER_GAP，同時用彈簧往原位拉——只移動需要的距離。
 * 3. 尾巴從泡泡指回代表點，移開了也看得出指的是哪裡；代表點被自己的泡泡蓋住時不畫尾巴。
 * 4. 觸控範圍盡量 44pt；旁邊有別的標記時在兩個泡泡中間切開，點到哪個泡泡就開哪個縣市。
 *    密的地方會小於 44pt：地圖下方的縣市清單是等價的路徑（22 個都在、每個 ≥ 44pt）。
 * 5. 金門、馬祖在插圖框裡：框上已經有名稱，泡泡只放件數或圓點，放在框裡、不蓋到框名。
 */
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH } from '@/constants/theme';

import { boxesOverlap } from './mapHitAreas';
import type { SvgBox } from './svgPath';

/**
 * 泡泡裡的字級與行高（pt）。DESIGN §3.1「最小 13pt」的例外：用 13pt 時 390pt 寬的臺北市要多移開 8pt、
 * 320pt 寬移最遠的泡泡離代表點 89pt（12pt 是 51pt），看不出指的是哪個縣市。
 */
export const COUNTY_MARKER_FONT_SIZE = 12;
export const COUNTY_MARKER_LINE_HEIGHT = 16;
/** 泡泡描邊寬度（pt） */
export const COUNTY_MARKER_BORDER = 2;
/** 泡泡下緣到代表點的距離（pt） */
export const COUNTY_MARKER_TAIL = 6;
/** 兩個泡泡之間至少隔多少（pt） */
export const COUNTY_MARKER_GAP = 2;
/** 字與描邊之間的左右內距（pt） */
const PAD_X = 4;
/** 離地圖或插圖框邊緣至少多少（pt） */
const EDGE = 1;
/** 尾巴在泡泡裡那一端的半寬（pt） */
const TAIL_HALF_WIDTH = 4;
/** 每一輪往原位拉回的比例、拉推交替的輪數 */
const SPRING = 0.08;
const RELAX_ROUNDS = 240;
/** 最後只推開、不再拉回：先照原本的方向推；還分不開就改往上下推（輪數上限） */
const SETTLE_ROUNDS = 120;
const SETTLE_VERTICAL_ROUNDS = 600;
/** 數字、名稱與件數之間空格的寬度（字級的倍數；寧可估寬一點，泡泡多 1–2pt，也不要字貼到邊） */
const DIGIT_EM = 0.66;
const SPACE_EM = 0.3;

export interface ScreenXY {
  x: number;
  y: number;
}

export interface CountyMarkerSpot {
  code: string;
  /** 寫在泡泡裡的短名（台中、嘉義市）；null＝不寫（插圖框上已經有名稱） */
  label: string | null;
  /** 件數；null＝不顯示（不到 10 個，counts.ts 的規則） */
  badge: number | null;
  /** 代表點（畫面座標） */
  anchor: ScreenXY;
  /** 在插圖框裡：框與框名的範圍（畫面座標） */
  inset?: { frame: SvgBox; title: SvgBox } | null;
}

export interface CountyMarkerPlacement {
  code: string;
  /** 泡泡裡的字；null＝只畫圓點 */
  text: string | null;
  /** 畫出來的泡泡 */
  bubble: SvgBox;
  /** 觸控範圍（包住泡泡；標記之間不重疊） */
  hit: SvgBox;
  /** 尾巴的三個頂點（最後一個是代表點）；null＝代表點被自己的泡泡蓋住 */
  tail: readonly [ScreenXY, ScreenXY, ScreenXY] | null;
}

/** 標記字的放大倍率（和 <AppText maxFontSizeMultiplier> 同一個上限；比 1 小時泡泡不縮小，才點得到） */
export function countyMarkerFontScale(fontScale: number): number {
  if (!Number.isFinite(fontScale) || fontScale <= 1) return 1;
  return Math.min(fontScale, FontScaleCap.mapMarker);
}

/** 地圖至少這麼寬（360pt 的螢幕），標記和「附近」按鈕都放大到上限也碰不到 */
const ROOMY_MAP_WIDTH = 328;
/** 比這窄的地圖（320pt 的螢幕），字級到這裡為止碰不到（iOS 的字級是 1、1.118、1.235…） */
const TIGHT_MAP_MAX_SCALE = 1.15;

/**
 * 首頁的「附近」按鈕能不能疊在地圖右下角。320pt 寬、字級 1.235 倍以上時不行：標記變大、互相推開，
 * 最下面的屏東縣、臺東縣會被推到按鈕底下（把按鈕當成障礙物也排不開，整張圖已經滿了），改放在地圖下面一行。
 */
export function nearbyButtonFitsOnMap(mapWidth: number, fontScale: number): boolean {
  return mapWidth >= ROOMY_MAP_WIDTH || fontScale <= TIGHT_MAP_MAX_SCALE;
}

export function countyMarkerText(label: string | null, badge: number | null): string | null {
  const parts = [label, badge == null ? null : String(badge)].filter((p): p is string => !!p);
  return parts.length > 0 ? parts.join(' ') : null;
}

/** 泡泡大小：依字數估計（畫的時候就用這個寬度，排版算過不重疊，畫出來就不會重疊） */
export function countyMarkerSize(text: string | null, fontScale: number): { width: number; height: number } {
  const scale = countyMarkerFontScale(fontScale);
  const height = Math.ceil(COUNTY_MARKER_LINE_HEIGHT * scale) + (COUNTY_MARKER_BORDER + 1) * 2;
  if (!text) return { width: height, height };
  let em = 0;
  for (const ch of text) em += ch === ' ' ? SPACE_EM : /\d/.test(ch) ? DIGIT_EM : 1;
  const width = Math.ceil(em * COUNTY_MARKER_FONT_SIZE * scale) + (COUNTY_MARKER_BORDER + PAD_X) * 2;
  return { width: Math.max(width, height), height };
}

/** 排版用：泡泡中心、大小與原位（x0, y0） */
interface Body extends ScreenXY {
  width: number;
  height: number;
  x0: number;
  y0: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const boxAt = (b: Pick<Body, 'x' | 'y' | 'width' | 'height'>): SvgBox => ({
  x: b.x - b.width / 2,
  y: b.y - b.height / 2,
  width: b.width,
  height: b.height,
});

function keepInside(b: Body, area: SvgBox): void {
  b.x = clamp(b.x, area.x + b.width / 2 + EDGE, area.x + area.width - b.width / 2 - EDGE);
  b.y = clamp(b.y, area.y + b.height / 2 + EDGE, area.y + area.height - b.height / 2 - EDGE);
}

/**
 * 把互相蓋到的兩兩推開一次；回傳這一輪還有幾對蓋到。
 * 方向：比「蓋到自己的幾成」，不比幾 pt——泡泡又寬又扁，比 pt 幾乎都往上下推，西部一整排會愈推愈遠。
 * vertical＝true 時一律往上下推：320pt 寬、件數都三位數時，澎湖、嘉義市、嘉義縣、花蓮排成一列放不下，
 * 只往左右推永遠分不開。
 */
function pushApart(bodies: readonly Body[], area: SvgBox, obstacles: readonly SvgBox[], vertical = false): number {
  let overlapping = 0;
  for (let i = 0; i < bodies.length; i += 1) {
    for (let j = i + 1; j < bodies.length; j += 1) {
      const a = bodies[i];
      const b = bodies[j];
      const spanX = (a.width + b.width) / 2;
      const spanY = (a.height + b.height) / 2;
      const ox = spanX + COUNTY_MARKER_GAP - Math.abs(b.x - a.x);
      const oy = spanY + COUNTY_MARKER_GAP - Math.abs(b.y - a.y);
      if (ox <= 0.01 || oy <= 0.01) continue;
      overlapping += 1;
      if (!vertical && ox / spanX < oy / spanY) {
        const s = ((b.x >= a.x ? 1 : -1) * ox) / 2;
        a.x -= s;
        b.x += s;
      } else {
        const s = ((b.y >= a.y ? 1 : -1) * oy) / 2;
        a.y -= s;
        b.y += s;
      }
      keepInside(a, area);
      keepInside(b, area);
    }
  }
  // 插圖框不會動：蓋到框的泡泡整個退到框外
  for (const b of bodies) {
    for (const o of obstacles) {
      const dx = b.x - (o.x + o.width / 2);
      const dy = b.y - (o.y + o.height / 2);
      const ox = (b.width + o.width) / 2 + COUNTY_MARKER_GAP - Math.abs(dx);
      const oy = (b.height + o.height) / 2 + COUNTY_MARKER_GAP - Math.abs(dy);
      if (ox <= 0.01 || oy <= 0.01) continue;
      overlapping += 1;
      if (ox < oy) b.x += dx >= 0 ? ox : -ox;
      else b.y += dy >= 0 ? oy : -oy;
      keepInside(b, area);
    }
  }
  return overlapping;
}

/** 插圖框裡：優先放代表點上方；會蓋到框名就放右邊（馬祖的框名很長，下面就是南竿島） */
function placeInInset(b: Body, anchor: ScreenXY, inset: NonNullable<CountyMarkerSpot['inset']>): void {
  keepInside(b, inset.frame);
  if (!boxesOverlap(boxAt(b), inset.title)) return;
  b.x = anchor.x + COUNTY_MARKER_TAIL + b.width / 2;
  b.y = anchor.y;
  keepInside(b, inset.frame);
}

/** 觸控範圍：先放大到 44pt（夾在地圖裡），再把互相重疊的在兩個泡泡中間切開 */
function hitBoxes(bubbles: readonly SvgBox[], area: SvgBox): SvgBox[] {
  const hits = bubbles.map((b) => {
    const width = Math.max(MIN_TOUCH, b.width);
    const height = Math.max(MIN_TOUCH, b.height);
    return {
      x: clamp(b.x + b.width / 2 - width / 2, area.x, area.x + area.width - width),
      y: clamp(b.y + b.height / 2 - height / 2, area.y, area.y + area.height - height),
      width,
      height,
    };
  });
  /** 沿一個軸切開：low 是座標小的那個；切在兩個泡泡中間的空隙 */
  const cut = (axis: 'x' | 'y', size: 'width' | 'height', low: number, high: number) => {
    const at = (bubbles[low][axis] + bubbles[low][size] + bubbles[high][axis]) / 2;
    hits[low][size] = Math.min(hits[low][size], at - hits[low][axis]);
    const end = hits[high][axis] + hits[high][size];
    hits[high][axis] = Math.max(hits[high][axis], at);
    hits[high][size] = end - hits[high][axis];
  };
  for (let i = 0; i < hits.length; i += 1) {
    for (let j = i + 1; j < hits.length; j += 1) {
      if (!boxesOverlap(hits[i], hits[j])) continue;
      const a = bubbles[i];
      const b = bubbles[j];
      // 泡泡彼此不重疊，所以至少有一個方向是分開的；挑分得比較開的方向切
      const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
      const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
      if (gapX >= gapY) cut('x', 'width', a.x <= b.x ? i : j, a.x <= b.x ? j : i);
      else cut('y', 'height', a.y <= b.y ? i : j, a.y <= b.y ? j : i);
    }
  }
  return hits;
}

/** 尾巴：從泡泡中心往代表點收成一點的三角形（泡泡畫在上面，只露出外面那一段） */
function tailOf(bubble: SvgBox, anchor: ScreenXY): CountyMarkerPlacement['tail'] {
  const inside =
    anchor.x >= bubble.x && anchor.x <= bubble.x + bubble.width && anchor.y >= bubble.y && anchor.y <= bubble.y + bubble.height;
  if (inside) return null;
  const cx = bubble.x + bubble.width / 2;
  const cy = bubble.y + bubble.height / 2;
  const length = Math.hypot(anchor.x - cx, anchor.y - cy);
  const nx = (-(anchor.y - cy) / length) * TAIL_HALF_WIDTH;
  const ny = ((anchor.x - cx) / length) * TAIL_HALF_WIDTH;
  return [{ x: cx + nx, y: cy + ny }, { x: cx - nx, y: cy - ny }, anchor];
}

/**
 * 排好所有縣市標記（順序不變）；地圖寬度還沒量到（0）時回傳空陣列。
 * map.obstacles：本島的泡泡不能蓋到的範圍（插圖框；沒有標記的框也要避開，框裡有名稱和島）。
 */
export function layoutCountyMarkers(
  spots: readonly CountyMarkerSpot[],
  map: { width: number; height: number; obstacles: readonly SvgBox[] },
  fontScale: number,
): CountyMarkerPlacement[] {
  if (!(map.width > 0) || !(map.height > 0)) return [];
  const area: SvgBox = { x: 0, y: 0, width: map.width, height: map.height };
  const texts = spots.map((s) => countyMarkerText(s.label, s.badge));
  const bodies: Body[] = spots.map((s, i) => {
    const { width, height } = countyMarkerSize(texts[i], fontScale);
    const x0 = s.anchor.x;
    const y0 = s.anchor.y - COUNTY_MARKER_TAIL - height / 2;
    return { width, height, x0, y0, x: x0, y: y0 };
  });

  // 插圖框裡的固定不動；其餘一起推開
  const free: Body[] = [];
  spots.forEach((s, i) => {
    if (s.inset) placeInInset(bodies[i], s.anchor, s.inset);
    else free.push(bodies[i]);
  });
  for (const b of free) keepInside(b, area);
  for (let round = 0; round < RELAX_ROUNDS; round += 1) {
    for (const b of free) {
      b.x += (b.x0 - b.x) * SPRING;
      b.y += (b.y0 - b.y) * SPRING;
      // 基隆的原位超出地圖右緣：往回拉之後一定要夾回來，不能只在推開時夾
      keepInside(b, area);
    }
    pushApart(free, area, map.obstacles);
  }
  for (let round = 0; round < SETTLE_ROUNDS + SETTLE_VERTICAL_ROUNDS; round += 1) {
    if (pushApart(free, area, map.obstacles, round >= SETTLE_ROUNDS) === 0) break;
  }

  const bubbles = bodies.map(boxAt);
  const hits = hitBoxes(bubbles, area);
  return spots.map((s, i) => ({
    code: s.code,
    text: texts[i],
    bubble: bubbles[i],
    hit: hits[i],
    tail: tailOf(bubbles[i], s.anchor),
  }));
}
