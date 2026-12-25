/**
 * 全台縣市圖的幾何（TaiwanMap.tsx 畫圖用；Jest 拿真的地圖資產驗證：src/lib/__tests__/taiwanMapGeometry.test.ts）。
 *
 * - viewBox：本島外框＋插圖框的外框，四周留 12 單位（依螢幕寬度縮放時不留多餘空白）
 * - 名稱：面積夠大才放，再做重疊避讓（大縣市優先）；金門、馬祖在插圖框裡，框上已有名稱
 * - 名稱的點擊範圍與小縣市放大點擊區：規則在 mapHitAreas.ts，這裡套上全台圖的資料
 * - 縣市標記的排版輸入（countyMarkerSpots）：排版規則在 countyMarkerLayout.ts
 */
import type { RegionKey, SvgPoint, TaiwanMapAsset } from '@/types/map';

import type { CountyMarkerSpot } from './countyMarkerLayout';
import type { CountyMarker } from './mapMarkers';
import { MIN_HIT_RADIUS_PT, hitRadiusUnits, labelBox, nearestCircleCell, polygonPath, type Point } from './mapHitAreas';
import { padBox, pathBBox, placeLabels, unionBoxes, type SvgBox } from './svgPath';

/** 縣市名稱字級（SVG 單位）：在 iPhone 寬度約等於 10–11pt */
export const TAIWAN_LABEL_SIZE = 28;
/** 插圖框標題字級（SVG 單位） */
export const INSET_TITLE_SIZE = 25;

export interface TaiwanCountyGeom {
  code: string;
  name: string;
  shortName: string;
  region: RegionKey;
  d: string;
  box: SvgBox;
  labelPoint: SvgPoint;
  /** 在插圖框（金門、馬祖）裡：插圖框 id */
  inset: string | null;
  /** 名稱放得下、也沒跟別的名稱重疊（被縣市標記蓋住的另外算，見 mapHitAreas.labelsCoveredBy） */
  showLabel: boolean;
}

export interface TaiwanGeometry {
  viewBox: SvgBox;
  counties: TaiwanCountyGeom[];
}

export function buildTaiwanGeometry(asset: TaiwanMapAsset): TaiwanGeometry {
  const base = asset.counties.map((c) => ({ c, box: pathBBox(c.d) }));
  const fits = base.filter(
    ({ c, box }) =>
      c.inset === null &&
      box.width >= c.shortName.length * TAIWAN_LABEL_SIZE * 0.95 &&
      box.height >= TAIWAN_LABEL_SIZE * 1.6,
  );
  const shown = placeLabels(
    fits.map(({ c, box }) => ({
      id: c.code,
      x: c.labelPoint[0],
      y: c.labelPoint[1],
      width: c.shortName.length * TAIWAN_LABEL_SIZE,
      height: TAIWAN_LABEL_SIZE,
      priority: box.width * box.height,
    })),
    0,
  );
  const counties = base.map(({ c, box }) => ({
    code: c.code,
    name: c.name,
    shortName: c.shortName,
    region: c.region,
    d: c.d,
    box,
    labelPoint: c.labelPoint,
    inset: c.inset,
    showLabel: shown.has(c.code),
  }));
  const frames = asset.insets.map(insetFrame);
  const viewBox = padBox(unionBoxes([pathBBox(asset.outline), ...frames]), 12);
  return { viewBox, counties };
}

/** 縣市名稱佔的範圍（SVG 座標）＝名稱的點擊範圍；和名稱避讓用的是同一個框 */
export function countyLabelBox(c: Pick<TaiwanCountyGeom, 'labelPoint' | 'shortName'>): SvgBox {
  return labelBox(c.labelPoint, c.shortName.length, TAIWAN_LABEL_SIZE);
}

export interface SmallCountyHitArea {
  code: string;
  name: string;
  /** 點擊區多邊形（SVG 座標） */
  polygon: Point[];
  d: string;
}

/**
 * 小縣市放大點擊區（DESIGN §6.1）：以代表點為圓心、螢幕半徑 minPt 的圓，
 * 切掉「離別的縣市代表點比較近」的部分。smallCodes 裡在插圖框的縣市（金門、馬祖）略過——整個插圖框就是點擊區。
 * 寬度還沒量到（pxPerUnit 不合理）時回傳空陣列。
 */
export function smallCountyHitAreas(
  geometry: TaiwanGeometry,
  smallCodes: readonly string[],
  pxPerUnit: number,
  minPt = MIN_HIT_RADIUS_PT,
): SmallCountyHitArea[] {
  const radius = hitRadiusUnits(pxPerUnit, minPt);
  if (radius <= 0) return [];
  const main = geometry.counties.filter((c) => c.inset === null);
  const out: SmallCountyHitArea[] = [];
  for (const c of main) {
    if (!smallCodes.includes(c.code)) continue;
    const others = main.filter((o) => o.code !== c.code).map((o) => o.labelPoint);
    const polygon = nearestCircleCell(c.labelPoint, radius, others);
    if (polygon.length < 3) continue;
    out.push({ code: c.code, name: c.name, polygon, d: polygonPath(polygon) });
  }
  return out;
}

/** SVG 座標的框 → 地圖元件內的畫面座標（pt） */
export function boxToScreen(b: SvgBox, viewBox: SvgBox, pxPerUnit: number): SvgBox {
  return { x: (b.x - viewBox.x) * pxPerUnit, y: (b.y - viewBox.y) * pxPerUnit, width: b.width * pxPerUnit, height: b.height * pxPerUnit };
}

export function insetFrame({ frame: [x, y, width, height] }: Pick<TaiwanMapAsset['insets'][number], 'frame'>): SvgBox {
  return { x, y, width, height };
}

/** 插圖框標題的位置（SVG 座標）：文字起點（左邊、基線）與字佔的範圍 */
export function insetTitle(inset: Pick<TaiwanMapAsset['insets'][number], 'frame' | 'label'>): { x: number; y: number; box: SvgBox } {
  const x = inset.frame[0] + 10;
  const y = inset.frame[1] + 30;
  // 中日韓字的字身大約是基線上 0.88、下 0.12 個字級（和 mapHitAreas.labelBox 同一個假設）
  return { x, y, box: { x, y: y - INSET_TITLE_SIZE * 0.88, width: inset.label.length * INSET_TITLE_SIZE, height: INSET_TITLE_SIZE } };
}

/**
 * 縣市標記的排版輸入：代表點換成畫面座標，附上短名與件數。
 * 金門、馬祖在插圖框裡，框上已經有名稱：不再寫一次，改附上框與框名的範圍（標記放在框裡、不蓋到框名）。
 */
export function countyMarkerSpots(
  geometry: TaiwanGeometry,
  insets: TaiwanMapAsset['insets'],
  markers: readonly Pick<CountyMarker, 'code' | 'point' | 'badge'>[],
  pxPerUnit: number,
): CountyMarkerSpot[] {
  const { viewBox, counties } = geometry;
  const byCode = new Map(counties.map((c) => [c.code, c]));
  return markers.map((m) => {
    const county = byCode.get(m.code);
    const inset = county?.inset ? insets.find((i) => i.id === county.inset) : undefined;
    const anchor = { x: (m.point[0] - viewBox.x) * pxPerUnit, y: (m.point[1] - viewBox.y) * pxPerUnit };
    if (!inset) return { code: m.code, label: county?.shortName ?? null, badge: m.badge, anchor };
    return {
      code: m.code,
      label: null,
      badge: m.badge,
      anchor,
      inset: {
        frame: boxToScreen(insetFrame(inset), viewBox, pxPerUnit),
        title: boxToScreen(insetTitle(inset).box, viewBox, pxPerUnit),
      },
    };
  });
}
