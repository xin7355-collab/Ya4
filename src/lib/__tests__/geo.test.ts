import { describe, expect, it } from '@jest/globals';

import { countyAccessibilityLabel, countyDataStatus, countyStatusText, displayCount } from '@/lib/counts';
import {
  LOCATION_RANGE_MIN_M,
  VENUE_MINI_MAP_DELTA,
  haversineMeters,
  locationRange,
  quantizeBBox,
  regionForPoints,
  roundCoord,
  roundLngLat,
  venueMiniMapRegion,
} from '@/lib/geo';

describe('roundCoord（定位隱私：小數 3 位）', () => {
  it('四捨五入到小數 3 位', () => {
    expect(roundCoord(120.698249)).toBe(120.698);
    expect(roundCoord(24.1385)).toBe(24.139);
    expect(roundCoord(-0.0004)).toBe(0);
  });

  it('結果的小數位數 ≤ 3', () => {
    for (const v of [120.6981234, 24.13849999, 121.0005, 23.9999999]) {
      const decimals = String(roundCoord(v)).split('.')[1] ?? '';
      expect(decimals.length).toBeLessThanOrEqual(3);
    }
  });

  it('roundLngLat 只保留經緯度', () => {
    expect(roundLngLat({ lng: 120.12345, lat: 24.98765, accuracyM: 5 } as { lng: number; lat: number })).toEqual({
      lng: 120.123,
      lat: 24.988,
    });
  });
});

describe('quantizeBBox（bbox 量化到小數 2 位）', () => {
  it('往外取整，一定涵蓋原範圍', () => {
    const b = { minLng: 120.6512, minLat: 24.1199, maxLng: 120.7301, maxLat: 24.1801 };
    expect(quantizeBBox(b)).toEqual({ minLng: 120.65, minLat: 24.11, maxLng: 120.74, maxLat: 24.19 });
  });

  it('相近範圍得到相同的 key', () => {
    const a = quantizeBBox({ minLng: 120.6512, minLat: 24.1201, maxLng: 120.7299, maxLat: 24.1799 });
    const b = quantizeBBox({ minLng: 120.6555, minLat: 24.1234, maxLng: 120.7211, maxLat: 24.1711 });
    expect(a).toEqual(b);
  });

  it('剛好落在格線上時不額外擴大', () => {
    expect(quantizeBBox({ minLng: 120.65, minLat: 24.1, maxLng: 120.7, maxLat: 24.2 })).toEqual({
      minLng: 120.65,
      minLat: 24.1,
      maxLng: 120.7,
      maxLat: 24.2,
    });
  });
});

describe('locationRange（地圖上的點是大概位置時，攤位可能在周圍多遠）', () => {
  it('60 公尺以上才寫；往上進位到 10 公尺，不會寫得比實際小', () => {
    expect(LOCATION_RANGE_MIN_M).toBe(60);
    expect(locationRange(60)).toBe('約 60 公尺');
    expect(locationRange(61)).toBe('約 70 公尺');
    expect(locationRange(176)).toBe('約 180 公尺');
    expect(locationRange(304)).toBe('約 310 公尺');
    expect(locationRange(500)).toBe('約 500 公尺');
  });

  it('差很遠的用公里（匯入時誤差最多 50 公里；990 以下還是公尺）', () => {
    expect(locationRange(990)).toBe('約 990 公尺');
    expect(locationRange(991)).toBe('約 1.0 公里');
    expect(locationRange(1850)).toBe('約 1.9 公里');
  });

  it('差不到 60 公尺：走到那裡就看得到，不寫', () => {
    for (const m of [0, 30, 50, 59]) expect(locationRange(m)).toBeNull();
  });

  it('沒有誤差（門牌、官方座標、人工標的點）、舊快取沒有這一欄、壞掉的值：不寫', () => {
    for (const m of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, -300]) expect(locationRange(m)).toBeNull();
  });
});

describe('haversineMeters', () => {
  it('緯度 0.009° 約 1 公里', () => {
    const d = haversineMeters(120.7, 24.1, 120.7, 24.109);
    expect(d).toBeGreaterThan(990);
    expect(d).toBeLessThan(1010);
  });
});

describe('件數顯示（< 10 不顯示）', () => {
  it('displayCount', () => {
    expect(displayCount(9)).toBeNull();
    expect(displayCount(0)).toBeNull();
    expect(displayCount(undefined)).toBeNull();
    expect(displayCount(10)).toBe(10);
    expect(displayCount(13)).toBe(13);
  });

  it('VoiceOver 標籤：有資料唸件數（不足 10 唸「已有資料」）、確定沒有唸「資料建置中」、件數還沒取得只唸名稱', () => {
    expect(countyAccessibilityLabel('臺中市', 'data', 13)).toBe('臺中市，13 個場地');
    expect(countyAccessibilityLabel('臺北市', 'data', 3)).toBe('臺北市，已有資料');
    expect(countyAccessibilityLabel('臺北市', 'empty', 25)).toBe('臺北市，資料建置中');
    expect(countyAccessibilityLabel('臺北市', 'unknown', 25)).toBe('臺北市');
  });

  it('countyDataStatus：件數還沒取得是 unknown（不說成「建置中」）；0、缺漏、非數字都算沒有', () => {
    expect(countyDataStatus(undefined, '63000')).toBe('unknown');
    expect(countyDataStatus({}, '63000')).toBe('empty');
    expect(countyDataStatus({ '63000': 0 }, '63000')).toBe('empty');
    expect(countyDataStatus({ '63000': Number.NaN }, '63000')).toBe('empty');
    expect(countyDataStatus({ '63000': 1 }, '63000')).toBe('data');
    expect(countyDataStatus({ '66000': 80 }, '63000')).toBe('empty');
  });

  it('countyStatusText：找攤位「縣市」選單的小字', () => {
    expect(countyStatusText('data', 80)).toBe('80 個場地');
    expect(countyStatusText('data', 9)).toBe('已有資料');
    expect(countyStatusText('empty', null)).toBe('資料建置中');
    expect(countyStatusText('unknown', 80)).toBeNull();
  });

  it('countyStatusText：件數只算某個時段時，0 個不說「建置中」', () => {
    expect(countyStatusText('data', 32, '夜市')).toBe('32 個場地');
    expect(countyStatusText('data', 1, '夜市')).toBe('已有資料');
    expect(countyStatusText('empty', null, '夜市')).toBe('沒有「夜市」的資料');
    expect(countyStatusText('unknown', null, '夜市')).toBeNull();
  });
});

describe('regionForPoints：框住一組點的地圖範圍', () => {
  it('沒有點 → null（呼叫端用預設中心）', () => {
    expect(regionForPoints([])).toBeNull();
  });
  it('一個點或點很集中 → 至少 0.01 度（約 1 公里見方）', () => {
    expect(regionForPoints([{ lng: 120.6844, lat: 24.1477 }])).toEqual({
      latitude: 24.1477,
      longitude: 120.6844,
      latitudeDelta: 0.01,
      longitudeDelta: 0.01,
    });
    expect(regionForPoints([{ lng: 120.6844, lat: 24.1477 }], 0.05)?.latitudeDelta).toBe(0.05);
  });
  it('多個點 → 中心在中間、跨度四周各留 20%', () => {
    const r = regionForPoints([
      { lng: 120.6, lat: 24.1 },
      { lng: 120.8, lat: 24.3 },
      { lng: 120.7, lat: 24.2 },
    ]);
    expect(r?.latitude).toBeCloseTo(24.2);
    expect(r?.longitude).toBeCloseTo(120.7);
    expect(r?.latitudeDelta).toBeCloseTo(0.28);
    expect(r?.longitudeDelta).toBeCloseTo(0.28);
  });
});

describe('venueMiniMapRegion：場地頁小地圖（APP_SPEC §4.4 位置）', () => {
  it('以場地為中心、約 600 公尺見方', () => {
    expect(venueMiniMapRegion(24.1477, 120.6844)).toEqual({
      latitude: 24.1477,
      longitude: 120.6844,
      latitudeDelta: 0.006,
      longitudeDelta: 0.006,
    });
    expect(VENUE_MINI_MAP_DELTA).toBe(0.006);
    // 0.006 度緯度約 667 公尺：看得到周邊路口，又不是整個區
    expect(haversineMeters(120.6844, 24.1477, 120.6844, 24.1477 + VENUE_MINI_MAP_DELTA)).toBeGreaterThan(500);
    expect(haversineMeters(120.6844, 24.1477, 120.6844, 24.1477 + VENUE_MINI_MAP_DELTA)).toBeLessThan(800);
  });

  it('臺灣範圍的邊界（與資料庫 CHECK 相同）算在裡面', () => {
    expect(venueMiniMapRegion(21.5, 118)).not.toBeNull();
    expect(venueMiniMapRegion(26.5, 122.5)).not.toBeNull();
  });

  it('不在臺灣範圍 → null（不畫地圖）：0,0、剛好超出邊界、經緯度寫反', () => {
    expect(venueMiniMapRegion(0, 0)).toBeNull();
    expect(venueMiniMapRegion(21.49, 120)).toBeNull();
    expect(venueMiniMapRegion(24, 122.51)).toBeNull();
    expect(venueMiniMapRegion(120.6844, 24.1477)).toBeNull();
  });

  it('不是數字 → null（NaN、Infinity）', () => {
    expect(venueMiniMapRegion(Number.NaN, 120.6844)).toBeNull();
    expect(venueMiniMapRegion(24.1477, Number.NaN)).toBeNull();
    expect(venueMiniMapRegion(Number.POSITIVE_INFINITY, 120.6844)).toBeNull();
    expect(venueMiniMapRegion(24.1477, Number.NEGATIVE_INFINITY)).toBeNull();
  });
});
