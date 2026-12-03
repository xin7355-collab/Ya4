import { describe, expect, it } from '@jest/globals';

import { COORDS_MESSAGES, formatLatLng, parsePastedCoords, roundVenueCoord } from '@/lib/coordsInput';

const ok = (lat: number, lng: number, coarse = false) => ({ ok: true, lat, lng, coarse });
const fail = (error: string) => ({ ok: false, error });

describe('parsePastedCoords：一般經緯度', () => {
  it('Google 地圖長按複製的格式（緯度在前）', () => {
    expect(parsePastedCoords('24.13716, 120.69786')).toEqual(ok(24.13716, 120.69786));
  });
  it('經度在前也認得（臺灣的經緯度範圍不重疊）', () => {
    expect(parsePastedCoords('120.69786 24.13716')).toEqual(ok(24.13716, 120.69786));
    expect(parsePastedCoords('120.69786,24.13716')).toEqual(ok(24.13716, 120.69786));
  });
  it('全形數字、全形逗號、括號、前後空白', () => {
    expect(parsePastedCoords('  （２４．１３７１６，１２０．６９７８６）  ')).toEqual(ok(24.13716, 120.69786));
  });
  it('Apple 地圖的「24.13716° N, 120.69786° E」', () => {
    expect(parsePastedCoords('24.13716° N, 120.69786° E')).toEqual(ok(24.13716, 120.69786));
  });
  it('存到小數 6 位', () => {
    expect(parsePastedCoords('24.1371604999, 120.6978605001')).toEqual(ok(24.13716, 120.697861));
  });
  it('小數不到 4 位 → coarse（提醒在地圖上微調）', () => {
    expect(parsePastedCoords('24.137, 120.6979')).toEqual(ok(24.137, 120.6979, true));
    expect(parsePastedCoords('24.1372, 120.6979')).toEqual(ok(24.1372, 120.6979, false));
  });
  it('前面有日期也不會被切成座標', () => {
    expect(parsePastedCoords('2024.12.03 現場 24.13716,120.69786')).toEqual(ok(24.13716, 120.69786));
  });
  it('數字整段取：不會從「2024.24」切出 24.24 當緯度', () => {
    expect(parsePastedCoords('2024.24 120.69786')).toEqual(fail(COORDS_MESSAGES.notFound));
  });
});

describe('parsePastedCoords：度分秒', () => {
  it('Google 地圖顯示的 24°08\'13.8"N 120°41\'52.3"E', () => {
    expect(parsePastedCoords('24°08\'13.8"N 120°41\'52.3"E')).toEqual(
      ok(roundVenueCoord(24 + 8 / 60 + 13.8 / 3600), roundVenueCoord(120 + 41 / 60 + 52.3 / 3600)),
    );
  });
  it('用 ′ ″ 符號（NFKC 會把 ″ 拆成兩個 ′）、經度寫在前面', () => {
    expect(parsePastedCoords('120°41′52.3″E 24°08′13.8″N')).toEqual(
      ok(roundVenueCoord(24 + 8 / 60 + 13.8 / 3600), roundVenueCoord(120 + 41 / 60 + 52.3 / 3600)),
    );
  });
  it('不在臺灣 → outside', () => {
    expect(parsePastedCoords('35°41\'22"N 139°41\'30"E')).toEqual(fail(COORDS_MESSAGES.outside));
  });
  it('分或秒 ≥ 60 不算度分秒', () => {
    expect(parsePastedCoords('24°68\'13"N 120°41\'52"E')).toEqual(fail(COORDS_MESSAGES.notFound));
  });
});

describe('parsePastedCoords：網址', () => {
  it('Google 地圖地點網址：用 !3d!4d（地點本身），不用 @ 後面的畫面中心', () => {
    const url =
      'https://www.google.com/maps/place/%E5%B8%82%E5%A0%B4/@24.1371,120.6978,17z/data=!3m1!4b1!4m6!3m5!1s0x34693d:0x1!8m2!3d24.1372161!4d120.6979304';
    expect(parsePastedCoords(url)).toEqual(ok(24.137216, 120.69793));
  });
  it('Google 地圖只有 @緯度,經度,縮放', () => {
    expect(parsePastedCoords('https://www.google.com/maps/@24.1371,120.6978,17z')).toEqual(ok(24.1371, 120.6978));
    expect(parsePastedCoords('https://www.google.com/maps/@24.14,120.70,15.25z')).toEqual(ok(24.14, 120.7, true));
  });
  it('Apple 地圖 ll=緯度,經度', () => {
    expect(parsePastedCoords('https://maps.apple.com/?ll=24.137160,120.697860&q=%E5%B8%82%E5%A0%B4')).toEqual(
      ok(24.13716, 120.69786),
    );
  });
  it('Google 短網址裡沒有座標 → 說明怎麼複製座標', () => {
    expect(parsePastedCoords('https://maps.app.goo.gl/AbCdEf123')).toEqual(fail(COORDS_MESSAGES.shortLink));
    expect(parsePastedCoords('https://goo.gl/maps/xyz789')).toEqual(fail(COORDS_MESSAGES.shortLink));
  });
});

describe('parsePastedCoords：錯誤', () => {
  it('空白 → empty', () => {
    expect(parsePastedCoords('')).toEqual(fail(COORDS_MESSAGES.empty));
    expect(parsePastedCoords('   ')).toEqual(fail(COORDS_MESSAGES.empty));
  });
  it('沒有座標 → notFound', () => {
    expect(parsePastedCoords('臺中市東區某某路 1 號')).toEqual(fail(COORDS_MESSAGES.notFound));
    expect(parsePastedCoords('24.13716')).toEqual(fail(COORDS_MESSAGES.notFound));
  });
  it('臺灣以外 → outside', () => {
    expect(parsePastedCoords('35.6895, 139.6917')).toEqual(fail(COORDS_MESSAGES.outside));
    expect(parsePastedCoords('-24.13716, 120.69786')).toEqual(fail(COORDS_MESSAGES.outside));
  });
});

describe('formatLatLng', () => {
  const a = { lng: 120.69786, lat: 24.13716 };
  it('緯度在前、固定 6 位小數', () => {
    expect(formatLatLng(a)).toBe('24.137160, 120.697860');
  });
});
