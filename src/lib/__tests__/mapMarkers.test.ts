import { describe, expect, it } from '@jest/globals';

import { FontScaleCap } from '@/constants/fontScale';
import { DISTRICT_TILE_TYPES, SESSION_TYPE_ORDER, tileOfSession } from '@/constants/kinds';
import { MIN_TOUCH, Typography } from '@/constants/theme';
import {
  CLUSTER_DOT,
  TILE_SESSION_TYPES,
  buildCountyMarkers,
  clusterAccessibilityLabel,
  clusterDotWidth,
  clusterScreenPoints,
  countyCountsForSession,
  countyMarkerAccessibilityLabel,
  countyTileCounts,
  countyVenueTotal,
  districtTileCounts,
  groupVenuesByArea,
  matchesTile,
  sessionTypesOfTile,
  svgToScreen,
  venueMarkerAccessibilityLabel,
  zoomBoxFor,
  type AreaVenue,
  type ScreenPoint,
} from '@/lib/mapMarkers';
import type { CountyVenueCount, DistrictVenueCount } from '@/types/domain';

const TAICHUNG = '66000';

describe('時段分類磚 ↔ session_type', () => {
  it('每個 session_type 恰好屬於 tileOfSession 指的那一個分類磚（與縣市頁、區域頁同一套語意）', () => {
    for (const t of SESSION_TYPE_ORDER) {
      const tiles = DISTRICT_TILE_TYPES.filter((tile) => TILE_SESSION_TYPES[tile].includes(t));
      expect(tiles).toEqual([tileOfSession(t)]);
    }
  });

  it('sessionTypesOfTile：null＝不限；回傳新陣列（呼叫端可放心排序）', () => {
    expect(sessionTypesOfTile(null)).toBeNull();
    expect(sessionTypesOfTile('night_market')).toEqual(['night_market']);
    const other = sessionTypesOfTile('other');
    expect(other).toEqual(['weekend_fair', 'temple_fair', 'daytime_market', 'other']);
    other?.pop();
    expect(TILE_SESSION_TYPES.other).toHaveLength(4);
  });

  it('matchesTile：全部一律符合；同一市場有早市與黃昏市場兩種時段，兩個分類都符合', () => {
    expect(matchesTile([], null)).toBe(true);
    expect(matchesTile(['morning_market', 'evening_market'], 'morning_market')).toBe(true);
    expect(matchesTile(['morning_market', 'evening_market'], 'evening_market')).toBe(true);
    expect(matchesTile(['morning_market', 'evening_market'], 'night_market')).toBe(false);
    expect(matchesTile(['temple_fair'], 'other')).toBe(true);
    expect(matchesTile([], 'other')).toBe(false);
  });
});

describe('分類磚的數字（APP_SPEC §4.3：磚數字＝點磚後的清單筆數）', () => {
  // 同一區：A＝假日市集＋廟會（兩種「其他類」）、B＝早市＋日間市場、C＝夜市
  // v_district_venue_counts 是「區 × 時段」的不重複數，所以 weekend_fair 1、temple_fair 1、daytime_market 1；
  // v_district_venue_totals.other_venue_count＝2（A、B 各算一次）
  const row: DistrictVenueCount = {
    districtCode: '66000010',
    total: 3,
    bySession: { weekend_fair: 1, temple_fair: 1, morning_market: 1, daytime_market: 1, night_market: 1 },
    otherVenueCount: 2,
  };

  it('districtTileCounts：「其他」用不重複場地數，不把四種其他類時段相加（相加會把 A 算兩次＝3）', () => {
    expect(districtTileCounts(row)).toEqual({ morning_market: 1, night_market: 1, other: 2 });
    // 對照：舊算法（各時段件數依分類磚相加）在同一份資料上會得到 3
    const summed = Object.entries(row.bySession)
      .filter(([t]) => tileOfSession(t as keyof typeof row.bySession) === 'other')
      .reduce((a, [, n]) => a + (n ?? 0), 0);
    expect(summed).toBe(3);
  });

  it('districtTileCounts：沒有資料、0、非數字都不列（SessionTypeTiles 當 0）', () => {
    expect(districtTileCounts(undefined)).toEqual({});
    expect(
      districtTileCounts({
        districtCode: 'x',
        total: 1,
        bySession: { morning_market: 0, evening_market: Number.NaN, night_market: -2 },
        otherVenueCount: Number.NaN,
      }),
    ).toEqual({});
  });

  it('countyTileCounts：各區相加（一個場地只屬於一個區，相加不重複）；沒有區＝空', () => {
    const other: DistrictVenueCount = {
      districtCode: '66000020',
      total: 2,
      bySession: { morning_market: 1, evening_market: 1, weekend_fair: 1 },
      otherVenueCount: 1,
    };
    expect(countyTileCounts([row, other])).toEqual({ morning_market: 2, evening_market: 1, night_market: 1, other: 3 });
    expect(countyTileCounts([])).toEqual({});
  });

  it('countyVenueTotal：全部時段用場地總數（還不知道是哪一類的也算）、選了分類用那一類；件數還沒取得＝undefined，不是 0', () => {
    const untyped: DistrictVenueCount = { districtCode: '66000030', total: 5, bySession: {}, otherVenueCount: 0 };
    expect(countyVenueTotal([row, untyped], null)).toBe(row.total + 5);
    expect(countyVenueTotal([row, untyped], 'other')).toBe(countyTileCounts([row, untyped]).other);
    expect(countyVenueTotal([untyped], 'night_market')).toBe(0);
    expect(countyVenueTotal([], null)).toBe(0);
    expect(countyVenueTotal(undefined, null)).toBeUndefined();
    expect(countyVenueTotal(undefined, 'other')).toBeUndefined();
  });
});

describe('縣市件數（全台標記）', () => {
  const rows: CountyVenueCount[] = [
    { countyCode: '66000', venueCount: 13, sessionCounts: { morning_market: 6, night_market: 1 } },
    { countyCode: '63000', venueCount: 4, sessionCounts: { morning_market: 2 } },
    { countyCode: '10002', venueCount: 0, sessionCounts: {} },
  ];

  it('不分時段：場地總數（還不知道是哪一類的也算），只列 ≥ 1', () => {
    expect(countyCountsForSession(rows, null)).toEqual({ '66000': 13, '63000': 4 });
  });

  it('指定時段：那一種時段的場地數；沒列的類型＝0、不列（不畫「0」的標記）', () => {
    expect(countyCountsForSession(rows, 'morning_market')).toEqual({ '66000': 6, '63000': 2 });
    expect(countyCountsForSession(rows, 'night_market')).toEqual({ '66000': 1 });
    expect(countyCountsForSession(rows, 'temple_fair')).toEqual({});
  });

  it('各時段件數不知道的縣市（舊版 App 存的快取沒有這一欄、null）：選了時段先不列，全部時段照常列', () => {
    const old: CountyVenueCount[] = [rows[0], { countyCode: '64000', venueCount: 9 }, { countyCode: '65000', venueCount: 8, sessionCounts: null }];
    expect(countyCountsForSession(old, 'night_market')).toEqual({ '66000': 1 });
    expect(countyCountsForSession(old, null)).toEqual({ '66000': 13, '64000': 9, '65000': 8 });
  });

  it('件數還沒取得＝沒有標記；不是正數的略過', () => {
    expect(countyCountsForSession(undefined, null)).toEqual({});
    expect(countyCountsForSession(undefined, 'night_market')).toEqual({});
    const odd: CountyVenueCount[] = [
      { countyCode: '66000', venueCount: Number.NaN, sessionCounts: { night_market: Number.NaN, other: -1, daytime_market: 0 } },
    ];
    expect(countyCountsForSession(odd, null)).toEqual({});
    for (const t of ['night_market', 'other', 'daytime_market'] as const) expect(countyCountsForSession(odd, t)).toEqual({});
  });

  it('countyMarkerAccessibilityLabel：< 10 不唸數字（counts.ts 規則），有時段篩選時插入時段名稱；不分縣市', () => {
    expect(countyMarkerAccessibilityLabel('臺中市', 13, null)).toBe('臺中市，13 個場地');
    expect(countyMarkerAccessibilityLabel('臺中市', 13, '夜市')).toBe('臺中市，夜市，13 個場地');
    expect(countyMarkerAccessibilityLabel('臺中市', 3, '夜市')).toBe('臺中市，夜市');
    expect(countyMarkerAccessibilityLabel('臺中市', 9, null)).toBe('臺中市，已有資料');
    expect(countyMarkerAccessibilityLabel('臺北市', 40, '早市')).toBe('臺北市，早市，40 個場地');
  });

  it('buildCountyMarkers：只有件數 ≥ 1 的縣市；≥ 10 才顯示數字（每個縣市同一套規則），其餘不顯示數字', () => {
    const counties = [
      { code: '63000', name: '臺北市', labelPoint: [1, 2] as [number, number] },
      { code: TAICHUNG, name: '臺中市', labelPoint: [3, 4] as [number, number] },
      { code: '64000', name: '高雄市', labelPoint: [5, 6] as [number, number] },
    ];
    const all = buildCountyMarkers(counties, { [TAICHUNG]: 13, '64000': 12, '63000': 4 });
    expect(all.map((m) => [m.code, m.badge, m.point])).toEqual([
      ['63000', null, [1, 2]],
      [TAICHUNG, 13, [3, 4]],
      ['64000', 12, [5, 6]],
    ]);
    const night = buildCountyMarkers(counties, { [TAICHUNG]: 3 }, { sessionLabel: '夜市' });
    expect(night).toHaveLength(1);
    expect(night[0].badge).toBeNull();
    expect(night[0].accessibilityLabel).toBe('臺中市，夜市');
    expect(buildCountyMarkers(counties, {})).toEqual([]);
    expect(buildCountyMarkers(counties, { [TAICHUNG]: 0.5 })).toEqual([]);
  });
});

describe('clusterScreenPoints', () => {
  const pt = (id: string, x: number, y: number): ScreenPoint => ({ id, x, y });

  it('彼此距離 ≥ 半徑的點各自一群（位置不變）', () => {
    const out = clusterScreenPoints([pt('a', 0, 0), pt('b', 44, 0), pt('c', 0, 50)], 44);
    expect(out.map((c) => [c.ids, c.x, c.y])).toEqual([
      [['a'], 0, 0],
      [['b'], 44, 0],
      [['c'], 0, 50],
    ]);
  });

  it('距離 < 半徑的合併，群心取平均，key 與輸入順序無關', () => {
    const out = clusterScreenPoints([pt('b', 10, 0), pt('a', 0, 0)], 44);
    expect(out).toHaveLength(1);
    expect(out[0].ids).toEqual(['b', 'a']);
    expect(out[0].key).toBe('a|b');
    expect(out[0].x).toBe(5);
  });

  it('合併後群心移動，碰到第三個點要再合併：最後任兩群距離都 ≥ 半徑', () => {
    // a、b 先合併（距離 30），群心 (15,0)；c 在 (55,0)：與 b 距離 26 但與群心 40 → 再合併
    const pts = [pt('a', 0, 0), pt('b', 30, 0), pt('c', 56, 0), pt('far', 300, 300)];
    const out = clusterScreenPoints(pts, 44);
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        expect(Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y)).toBeGreaterThanOrEqual(44);
      }
    }
    expect(out.find((c) => c.ids.includes('far'))?.ids).toEqual(['far']);
    expect(out.flatMap((c) => c.ids).sort()).toEqual(['a', 'b', 'c', 'far']);
  });

  it('隨機 150 點：所有點都被分到恰好一群、任兩群距離 ≥ 半徑（觸控目標不重疊）', () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pts = Array.from({ length: 150 }, (_, i) => pt(`v${i}`, rand() * 360, rand() * 180));
    const out = clusterScreenPoints(pts, 44);
    expect(out.flatMap((c) => c.ids).sort()).toEqual(pts.map((p) => p.id).sort());
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        expect(Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y)).toBeGreaterThanOrEqual(44);
      }
    }
  });

  it('同一位置的兩個場地（同一棟建物）合成一群；NaN 座標略過；空輸入回傳空陣列', () => {
    expect(clusterScreenPoints([pt('a', 10, 10), pt('b', 10, 10)], 44)[0].ids).toEqual(['a', 'b']);
    expect(clusterScreenPoints([pt('a', Number.NaN, 0), pt('b', 1, 1)], 44).map((c) => c.ids)).toEqual([['b']]);
    expect(clusterScreenPoints([], 44)).toEqual([]);
  });
});

describe('clusterDotWidth（群聚圓多寬）', () => {
  /** 數字的寬度約字級的 0.66 倍（和 countyMarkerLayout.ts 估的一樣；網頁版實測 0.65） */
  const textWidth = (count: number) => String(count).length * 0.66 * Typography.captionStrong.fontSize * FontScaleCap.mapMarker;

  it('字放大到上限時一行放得下（扣掉左右描邊 4pt），也不比群聚之間的最小距離寬', () => {
    for (const count of [2, 9, 10, 99, 100, 107, 112, 130, 999]) {
      const width = clusterDotWidth(count);
      expect([count, textWidth(count) <= width - 4]).toEqual([count, true]);
      expect(width).toBeLessThanOrEqual(MIN_TOUCH);
    }
  });

  it('兩位數以內維持圓形；三位數放不進圓，要加寬', () => {
    expect([2, 10, 99].map(clusterDotWidth)).toEqual([CLUSTER_DOT, CLUSTER_DOT, CLUSTER_DOT]);
    expect(textWidth(100)).toBeGreaterThan(CLUSTER_DOT - 4);
    expect(clusterDotWidth(100)).toBeGreaterThan(CLUSTER_DOT);
  });
});

describe('zoomBoxFor／svgToScreen', () => {
  const full = { x: 0, y: 0, width: 1000, height: 500 };

  it('放大到一群點：同長寬比、包含所有點、倍率夾在上下限', () => {
    const pts: [number, number][] = [
      [240, 300],
      [260, 330],
    ];
    const { box, zoom } = zoomBoxFor(pts, full, { maxZoom: 8, minZoom: 2 });
    expect(zoom).toBe(8);
    expect(box.width / box.height).toBeCloseTo(2, 9);
    for (const [x, y] of pts) {
      expect(x).toBeGreaterThanOrEqual(box.x);
      expect(x).toBeLessThanOrEqual(box.x + box.width);
      expect(y).toBeGreaterThanOrEqual(box.y);
      expect(y).toBeLessThanOrEqual(box.y + box.height);
    }
  });

  it('點分散時倍率小，但至少 minZoom；範圍不超出整張圖', () => {
    const { box, zoom } = zoomBoxFor(
      [
        [10, 10],
        [900, 480],
      ],
      full,
      { maxZoom: 8, minZoom: 2 },
    );
    expect(zoom).toBe(2);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1000);
    expect(box.y + box.height).toBeLessThanOrEqual(500);
  });

  it('角落的點：範圍貼齊整張圖邊界，不會露出圖外的空白', () => {
    const { box } = zoomBoxFor([[995, 495]], full, { maxZoom: 4 });
    expect(box.x + box.width).toBeCloseTo(1000, 9);
    expect(box.y + box.height).toBeCloseTo(500, 9);
  });

  it('沒有有效點：維持整張圖', () => {
    expect(zoomBoxFor([], full, { maxZoom: 8 })).toEqual({ box: full, zoom: 1 });
    expect(zoomBoxFor([[Number.NaN, 1]], full, { maxZoom: 8 })).toEqual({ box: full, zoom: 1 });
  });

  it('svgToScreen：扣掉可視範圍原點再乘縮放', () => {
    expect(svgToScreen([150, 80], { x: 100, y: 50, width: 200, height: 100 }, 2)).toEqual({ x: 100, y: 60 });
  });
});

describe('VoiceOver 文字', () => {
  it('場地標記：「{場地名}，{區}，{時段}」', () => {
    expect(venueMarkerAccessibilityLabel('【示意】東區公有零售市場', '東區', ['早市', '黃昏市場'])).toBe(
      '【示意】東區公有零售市場，東區，早市、黃昏市場',
    );
    expect(venueMarkerAccessibilityLabel('甲市集', '', [])).toBe('甲市集，時段未提供');
  });

  it('群聚標記：最多唸 5 個名稱', () => {
    expect(clusterAccessibilityLabel(['甲', '乙'])).toBe('這一帶有 2 個場地：甲、乙');
    expect(clusterAccessibilityLabel(['1', '2', '3', '4', '5', '6'])).toBe('這一帶有 6 個場地：1、2、3、4、5等');
  });
});

describe('groupVenuesByArea（清單模式）', () => {
  const v = (id: string, name: string, countyCode: string, districtCode: string, districtName: string): AreaVenue => ({
    id,
    name,
    countyCode,
    countyName: countyCode === TAICHUNG ? '臺中市' : '臺北市',
    districtCode,
    districtName,
  });
  const order = (code: string) => (code === '63000' ? 1 : code === TAICHUNG ? 9 : 99);

  it('縣市（依地圖順序）→ 區（依代碼）→ 同一區照拿到的順序（不另外照名稱排），標題列只出現一次', () => {
    const rows = groupVenuesByArea(
      [
        v('4', '甲市場', TAICHUNG, '66000020', '東區'),
        v('1', '甲早市', TAICHUNG, '66000010', '中區'),
        v('2', '丙市集', '63000', '63000010', '松山區'),
        v('3', '乙夜市', TAICHUNG, '66000020', '東區'),
      ],
      order,
    );
    expect(rows.map((r) => (r.type === 'venue' ? r.venue.name : `${r.type}:${r.title}`))).toEqual([
      'county:臺北市',
      'district:松山區',
      '丙市集',
      'county:臺中市',
      'district:中區',
      '甲早市',
      'district:東區',
      '甲市場',
      '乙夜市',
    ]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });

  it('縣市照地圖順序，不是照行政區代碼（屏東 10013 的代碼比臺北 63000 小，要排在後面）', () => {
    const byMap = (code: string) => ({ '63000': 1, [TAICHUNG]: 9, '10013': 17 })[code] ?? 99;
    const rows = groupVenuesByArea(
      [
        { ...v('1', '屏東夜市', '10013', '10013010', '屏東市'), countyName: '屏東縣' },
        v('2', '甲早市', TAICHUNG, '66000010', '中區'),
        v('3', '丙市集', '63000', '63000010', '松山區'),
      ],
      byMap,
    );
    expect(rows.flatMap((r) => (r.type === 'county' ? [r.title] : []))).toEqual(['臺北市', '臺中市', '屏東縣']);
  });

  it('翻頁重疊的重複 id 只留一筆；空清單回傳空陣列', () => {
    const a = v('1', '甲', TAICHUNG, '66000010', '中區');
    expect(groupVenuesByArea([a, a], order).filter((r) => r.type === 'venue')).toHaveLength(1);
    expect(groupVenuesByArea([], order)).toEqual([]);
  });
});
