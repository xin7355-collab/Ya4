import { describe, expect, it } from '@jest/globals';

import { padBox, pathBBox, placeLabels, unionBoxes } from '@/lib/svgPath';
import { formatDistance, haversineMeters, regionToBBox, externalMapUrls } from '@/lib/geo';

describe('svgPath', () => {
  it('pathBBox 解析絕對座標', () => {
    expect(pathBBox('M10,20L30,5L25.5,40Z')).toEqual({ x: 10, y: 5, width: 20, height: 35 });
    expect(pathBBox('')).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
  it('padBox / unionBoxes', () => {
    expect(padBox({ x: 0, y: 0, width: 10, height: 10 }, 2)).toEqual({ x: -2, y: -2, width: 14, height: 14 });
    expect(unionBoxes([{ x: 0, y: 0, width: 1, height: 1 }, { x: 5, y: -1, width: 1, height: 1 }])).toEqual({
      x: 0,
      y: -1,
      width: 6,
      height: 2,
    });
  });
});

describe('geo', () => {
  it('haversine：臺中車站到臺中市政府約 5 公里', () => {
    const d = haversineMeters(120.6869, 24.1372, 120.6466, 24.1618);
    expect(d).toBeGreaterThan(4500);
    expect(d).toBeLessThan(5200);
  });
  it('距離文字', () => {
    expect(formatDistance(347)).toBe('350 公尺');
    expect(formatDistance(2400)).toBe('2.4 公里');
    expect(formatDistance(15000)).toBe('15 公里');
  });
  it('regionToBBox', () => {
    expect(regionToBBox({ latitude: 24, longitude: 120.6, latitudeDelta: 0.2, longitudeDelta: 0.1 })).toEqual({
      minLng: 120.55,
      maxLng: 120.65,
      minLat: 23.9,
      maxLat: 24.1,
    });
  });
  it('外部地圖連結（Apple 地圖 ll + q）', () => {
    const u = externalMapUrls(24.1, 120.6, '東區 市場');
    expect(u.apple).toBe('https://maps.apple.com/?ll=24.1,120.6&q=%E6%9D%B1%E5%8D%80%20%E5%B8%82%E5%A0%B4');
    expect(u.google).toBe('https://www.google.com/maps/search/?api=1&query=24.1,120.6');
  });
});

describe('placeLabels', () => {
  it('重疊的標籤只保留優先度高者', () => {
    const shown = placeLabels([
      { id: 'big', x: 0, y: 0, width: 40, height: 10, priority: 100 },
      { id: 'small', x: 10, y: 2, width: 40, height: 10, priority: 1 },
      { id: 'far', x: 200, y: 0, width: 40, height: 10, priority: 1 },
    ]);
    expect([...shown].sort()).toEqual(['big', 'far']);
  });
  it('gap 間距也算重疊', () => {
    const a = { id: 'a', x: 0, y: 0, width: 10, height: 10, priority: 2 };
    const b = { id: 'b', x: 12, y: 0, width: 10, height: 10, priority: 1 };
    expect(placeLabels([a, b]).size).toBe(2);
    expect(placeLabels([a, b], 4).size).toBe(1);
  });
});
