/**
 * 全台圖縣市標記的排版（DESIGN §6.1）：用真的地圖資產、正式資料的件數驗證 22 個標記不會互相蓋住。
 * 示意資料只有臺中市有標記，網頁預覽與 e2e 看不到重疊——所以這裡一定要用 22 縣市的情境測。
 */
import { describe, expect, it } from '@jest/globals';

import { taiwanMap } from '@/assets/maps';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, Spacing } from '@/constants/theme';

import {
  COUNTY_MARKER_GAP,
  COUNTY_MARKER_TAIL,
  countyMarkerFontScale,
  countyMarkerSize,
  countyMarkerText,
  layoutCountyMarkers,
  nearbyButtonFitsOnMap,
  type CountyMarkerPlacement,
} from '../countyMarkerLayout';
import { displayCount } from '../counts';
import { boxesOverlap } from '../mapHitAreas';
import type { SvgBox } from '../svgPath';
import { boxToScreen, buildTaiwanGeometry, countyMarkerSpots, insetFrame, insetTitle } from '../taiwanMapGeometry';

const geometry = buildTaiwanGeometry(taiwanMap);
const { viewBox, counties } = geometry;
const nameOf = new Map(counties.map((c) => [c.code, c.name]));
const codeOf = (name: string) => counties.find((c) => c.name === name)?.code as string;

/** 2026-12-25 正式資料的公開場地數（澎湖、金門、連江不到 10 個，畫面上不顯示數字） */
const PRODUCTION: Record<string, number> = {
  '63000': 118, '65000': 184, '10017': 24, '68000': 41, '10018': 16, '10004': 17, '10002': 24, '10005': 32,
  '66000': 119, '10007': 36, '10008': 22, '10009': 39, '10020': 11, '10010': 24, '67000': 163, '64000': 195,
  '10013': 38, '10015': 26, '10014': 12, '10016': 6, '09020': 3, '09007': 1,
};
/** 每個縣市都三位數：泡泡最寬的情況 */
const WIDEST = Object.fromEntries(counties.map((c) => [c.code, 999]));

/** 手機寬度（iPhone SE 放大顯示 320、SE／mini 375、一般 390／393／402、Plus／Pro Max 430／440）與平板上限 720 */
const SCREENS = [320, 375, 390, 393, 402, 430, 440, 720];
const mapSize = (screen: number) => {
  const width = screen - Spacing.lg * 2;
  return { width, height: (viewBox.height * width) / viewBox.width, pxPerUnit: width / viewBox.width };
};

function layout(counts: Record<string, number>, screen: number, fontScale = 1): CountyMarkerPlacement[] {
  const { width, height, pxPerUnit } = mapSize(screen);
  const markers = counties
    .filter((c) => (counts[c.code] ?? 0) > 0)
    .map((c) => ({ code: c.code, point: c.labelPoint, badge: displayCount(counts[c.code]) }));
  const obstacles = taiwanMap.insets.map((i) => boxToScreen(insetFrame(i), viewBox, pxPerUnit));
  return layoutCountyMarkers(countyMarkerSpots(geometry, taiwanMap.insets, markers, pxPerUnit), { width, height, obstacles }, fontScale);
}

const contains = (outer: SvgBox, inner: SvgBox, slack = 0.01) =>
  inner.x >= outer.x - slack &&
  inner.y >= outer.y - slack &&
  inner.x + inner.width <= outer.x + outer.width + slack &&
  inner.y + inner.height <= outer.y + outer.height + slack;
const grow = (b: SvgBox, by: number): SvgBox => ({ x: b.x - by, y: b.y - by, width: b.width + by * 2, height: b.height + by * 2 });
const center = (b: SvgBox) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** 違反規則的清單（空的才對）：回傳文字，失敗時直接看得出是哪兩個縣市 */
function problems(placed: readonly CountyMarkerPlacement[], screen: number): string[] {
  const { width, height, pxPerUnit } = mapSize(screen);
  const area: SvgBox = { x: 0, y: 0, width, height };
  const insets = taiwanMap.insets.map((i) => ({
    id: i.id,
    label: i.label,
    frame: boxToScreen(insetFrame(i), viewBox, pxPerUnit),
    title: boxToScreen(insetTitle(i).box, viewBox, pxPerUnit),
  }));
  const out: string[] = [];
  placed.forEach((a, i) => {
    const n = nameOf.get(a.code);
    if (!contains(area, a.bubble)) out.push(`${n}：泡泡超出地圖`);
    if (!contains(a.hit, a.bubble)) out.push(`${n}：觸控範圍沒有包住泡泡`);
    if (!contains(area, a.hit)) out.push(`${n}：觸控範圍超出地圖`);
    const home = counties.find((c) => c.code === a.code)?.inset ?? null;
    for (const inset of insets) {
      if (inset.id === home) {
        if (!contains(inset.frame, a.bubble)) out.push(`${n}：泡泡超出插圖框`);
        if (boxesOverlap(inset.title, a.bubble)) out.push(`${n}：泡泡蓋到框名「${inset.label}」`);
      } else if (boxesOverlap(inset.frame, a.bubble)) out.push(`${n}：泡泡蓋到插圖框「${inset.label}」`);
    }
    for (const b of placed.slice(i + 1)) {
      // 至少隔 GAP（留 0.05pt 給浮點誤差）
      if (boxesOverlap(grow(a.bubble, (COUNTY_MARKER_GAP - 0.05) / 2), grow(b.bubble, (COUNTY_MARKER_GAP - 0.05) / 2))) {
        out.push(`${n}和${nameOf.get(b.code)}：泡泡太近或重疊`);
      }
      if (boxesOverlap(grow(a.hit, -0.01), grow(b.hit, -0.01))) out.push(`${n}和${nameOf.get(b.code)}：觸控範圍重疊`);
    }
  });
  return out;
}

describe('泡泡的字與大小', () => {
  it('名稱＋件數；不到 10 個只寫名稱；插圖框裡只寫件數，沒有件數就畫圓點', () => {
    expect(countyMarkerText('台中', 119)).toBe('台中 119');
    expect(countyMarkerText('澎湖', null)).toBe('澎湖');
    expect(countyMarkerText(null, 12)).toBe('12');
    expect(countyMarkerText(null, null)).toBeNull();
  });

  it('字愈多愈寬、至少是圓的；字級放大時一起變大，上限和標記的字一樣', () => {
    const h = countyMarkerSize(null, 1);
    expect(h.width).toBe(h.height);
    expect(countyMarkerSize('1', 1).width).toBeGreaterThanOrEqual(h.height);
    expect(countyMarkerSize('台中 119', 1).width).toBeGreaterThan(countyMarkerSize('台中 11', 1).width);
    expect(countyMarkerSize('嘉義市 11', 1).width).toBeGreaterThan(countyMarkerSize('嘉義 11', 1).width);
    expect(countyMarkerSize('台中 119', 1.2).width).toBeGreaterThan(countyMarkerSize('台中 119', 1).width);
    expect(countyMarkerSize('台中 119', 3)).toEqual(countyMarkerSize('台中 119', FontScaleCap.mapMarker));
    // 系統字級調小、或讀不到：泡泡不縮小
    expect([0.8, 0, Number.NaN].map(countyMarkerFontScale)).toEqual([1, 1, 1]);
  });
});

describe.each(SCREENS)('22 個縣市都有標記（螢幕寬 %ipt）', (screen) => {
  it.each([
    ['正式資料的件數', PRODUCTION, 1],
    ['正式資料的件數，系統字級放到最大', PRODUCTION, 3.5],
    ['每個縣市都三位數', WIDEST, 1],
    ['每個縣市都三位數，系統字級放到最大', WIDEST, 3.5],
  ] as const)('%s：泡泡與觸控範圍都不重疊、不超出地圖、不蓋到插圖框的名稱', (_label, counts, fontScale) => {
    const placed = layout(counts, screen, fontScale);
    expect(placed).toHaveLength(22);
    expect(problems(placed, screen)).toEqual([]);
  });

  it('每個標記都點得到：觸控範圍不比泡泡小、不超過 44pt 或泡泡寬', () => {
    for (const p of layout(PRODUCTION, screen)) {
      expect([nameOf.get(p.code), p.hit.width >= p.bubble.width - 0.01, p.hit.height >= p.bubble.height - 0.01]).toEqual([
        nameOf.get(p.code),
        true,
        true,
      ]);
      expect(p.hit.width).toBeLessThanOrEqual(Math.max(MIN_TOUCH, p.bubble.width) + 0.01);
      expect(p.hit.height).toBeLessThanOrEqual(MIN_TOUCH + 0.01);
    }
  });

  it('相鄰縣市的相對位置沒有弄反', () => {
    const at = new Map(layout(PRODUCTION, screen).map((p) => [p.code, center(p.bubble)]));
    const of = (name: string) => at.get(codeOf(name)) as { x: number; y: number };
    expect(of('新竹市').x).toBeLessThan(of('新竹縣').x);
    expect(of('嘉義市').x).toBeLessThan(of('嘉義縣').x);
    expect(of('臺北市').x).toBeLessThan(of('基隆市').x);
    expect(of('臺北市').y).toBeLessThan(of('新北市').y);
    expect(of('臺南市').x).toBeLessThan(of('高雄市').x);
    expect(of('高雄市').x).toBeLessThan(of('臺東縣').x);
    const west = ['苗栗縣', '臺中市', '彰化縣', '雲林縣', '臺南市'].map((n) => of(n).y);
    expect([...west].sort((a, b) => a - b)).toEqual(west);
  });
});

describe('只移動需要的距離', () => {
  /** 泡泡離原位（代表點正上方）多遠 */
  const moved = (placed: readonly CountyMarkerPlacement[], screen: number) => {
    const { pxPerUnit } = mapSize(screen);
    return placed.map((p) => {
      const c = counties.find((x) => x.code === p.code)!;
      const anchor = { x: (c.labelPoint[0] - viewBox.x) * pxPerUnit, y: (c.labelPoint[1] - viewBox.y) * pxPerUnit };
      return Math.hypot(center(p.bubble).x - anchor.x, center(p.bubble).y - (anchor.y - COUNTY_MARKER_TAIL - p.bubble.height / 2));
    });
  };

  it('只有臺中市：就在代表點正上方、觸控範圍 44pt 高、尾巴往下指到代表點', () => {
    const [p] = layout({ '66000': 119 }, 390);
    expect(moved([p], 390)[0]).toBeCloseTo(0, 5);
    expect(p.text).toBe('台中 119');
    expect(p.hit.height).toBeCloseTo(MIN_TOUCH, 5);
    expect(p.hit.width).toBeCloseTo(Math.max(MIN_TOUCH, p.bubble.width), 5);
    const [a, b, tip] = p.tail!;
    expect(tip.y).toBeCloseTo(p.bubble.y + p.bubble.height + COUNTY_MARKER_TAIL, 5);
    expect((a.x + b.x) / 2).toBeCloseTo(tip.x, 5);
  });

  it('390pt 寬、正式資料：平均移動不到 13pt、最多 45pt；旁邊沒有標記的屏東不動', () => {
    const placed = layout(PRODUCTION, 390);
    const d = moved(placed, 390);
    const main = placed.map((p, i) => ({ p, d: d[i] })).filter(({ p }) => !counties.find((c) => c.code === p.code)?.inset);
    expect(Math.max(...main.map((m) => m.d))).toBeLessThan(45);
    expect(main.reduce((sum, m) => sum + m.d, 0) / main.length).toBeLessThan(13);
    expect(main.find((m) => m.p.code === codeOf('屏東縣'))!.d).toBeLessThan(1);
  });

  it('尾巴的尖端就是代表點；代表點被自己的泡泡蓋住時沒有尾巴', () => {
    for (const screen of SCREENS) {
      const { pxPerUnit } = mapSize(screen);
      for (const p of layout(PRODUCTION, screen)) {
        const c = counties.find((x) => x.code === p.code)!;
        const anchor = { x: (c.labelPoint[0] - viewBox.x) * pxPerUnit, y: (c.labelPoint[1] - viewBox.y) * pxPerUnit };
        const covered = contains(p.bubble, { ...anchor, width: 0, height: 0 }, 0);
        expect([c.name, p.tail === null]).toEqual([c.name, covered]);
        if (p.tail) expect([p.tail[2].x, p.tail[2].y]).toEqual([anchor.x, anchor.y]);
      }
    }
  });
});

describe('「附近」按鈕疊在地圖右下角（nearbyButtonFitsOnMap；src/app/(tabs)/index.tsx）', () => {
  /** iPhone 的字級倍率：一般 7 級、輔助 5 級 */
  const IOS_FONT_SCALES = [0.823, 0.882, 0.941, 1, 1.118, 1.235, 1.353, 1.786, 2.143, 2.643, 3.143, 3.571];
  /** 按鈕的範圍：貼右邊、離地圖底部 8pt；圖示 20＋間距 8＋左右留白 32＋框線 2，字「附近」16pt、行高 24pt 跟著字級放大 */
  const nearbyButton = (screen: number, scale: number): SvgBox => {
    const { width, height } = mapSize(screen);
    const w = 62 + 32 * scale;
    const h = Math.max(MIN_TOUCH + 4, 24 * scale + 18);
    return { x: width - w, y: height - Spacing.sm - h, width: w, height: h };
  };
  /** 被按鈕蓋到的縣市；buttonScale 不給＝照上限放大 */
  const covered = (
    counts: Record<string, number>,
    screen: number,
    fontScale: number,
    buttonScale = Math.min(fontScale, FontScaleCap.mapControl),
  ) =>
    layout(counts, screen, fontScale)
      .filter((p) => boxesOverlap(p.bubble, nearbyButton(screen, buttonScale)))
      .map((p) => nameOf.get(p.code));

  it('說疊得下時不蓋到任何標記；說疊不下的只有 320pt 寬、字級 1.235 倍以上，真的會蓋到屏東縣', () => {
    const wrong: string[] = [];
    const below: string[] = [];
    for (const screen of SCREENS) {
      for (const fontScale of IOS_FONT_SCALES) {
        const fits = nearbyButtonFitsOnMap(mapSize(screen).width, fontScale);
        if (!fits) below.push(`${screen} × ${fontScale}`);
        for (const [name, counts] of [['正式', PRODUCTION], ['都是三位數', WIDEST]] as const) {
          const hit = covered(counts, screen, fontScale);
          if (fits ? hit.length > 0 : !hit.includes('屏東縣')) wrong.push(`${name} ${screen} × ${fontScale}：${hit.join('、') || '沒有蓋到'}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(below).toEqual([1.235, 1.353, 1.786, 2.143, 2.643, 3.143, 3.571].map((s) => `320 × ${s}`));
  });

  it('對照組：按鈕沒有放大上限時，最大的輔助字級在每一種手機寬度都會蓋到屏東縣', () => {
    for (const screen of SCREENS.filter((s) => s <= 440)) {
      expect([screen, covered(PRODUCTION, screen, 3.571, 3.571).includes('屏東縣')]).toEqual([screen, true]);
    }
  });
});

describe('篩選時段後只剩一部分縣市', () => {
  /** 固定種子的亂數：失敗時可以重現 */
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  it('隨機挑 400 組縣市與件數（320 與 390pt 寬）：都不重疊', () => {
    const next = random(20261226);
    const bad: string[] = [];
    for (let n = 0; n < 400; n += 1) {
      const keep = 0.2 + next() * 0.8;
      const counts = Object.fromEntries(counties.filter(() => next() < keep).map((c) => [c.code, 1 + Math.floor(next() * 400)]));
      const screen = n % 2 ? 390 : 320;
      const found = problems(layout(counts, screen, n % 4 < 2 ? 1 : 3), screen);
      if (found.length > 0) bad.push(`第 ${n} 組（${screen}）：${found.join('；')}`);
    }
    expect(bad).toEqual([]);
  });

  it('沒有標記、地圖寬度還沒量到：空陣列', () => {
    expect(layout({}, 390)).toEqual([]);
    expect(layoutCountyMarkers([{ code: 'x', label: '台中', badge: 1, anchor: { x: 0, y: 0 } }], { width: 0, height: 0, obstacles: [] }, 1)).toEqual([]);
  });

  it('同樣的輸入每次結果都一樣（重新整理時標記不會跳）', () => {
    expect(layout(PRODUCTION, 390)).toEqual(layout(PRODUCTION, 390));
  });
});
