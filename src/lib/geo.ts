/**
 * 地理小工具（WGS84）。
 */
import type { BBox } from '@/types/domain';

const EARTH_RADIUS_M = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;

/** 兩點大圓距離（公尺） */
export function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** 「350 公尺」「2.4 公里」 */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} 公尺`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} 公里`;
}

/** 位置誤差到多少公尺才寫出來：50 公尺以內，走到地圖上的點就看得到攤位 */
export const LOCATION_RANGE_MIN_M = 60;

/**
 * 攤位可能在地圖上那個點的周圍多遠：「約 320 公尺」。不用寫的回 null。
 * 沿著一整條路擺的攤集區、夜市，點標在路段中間（或照地址推估），攤販照著導航走到那個點會以為沒有市場。
 * 誤差是資料庫的 location_accuracy_m：門牌、官方座標、人工標的點沒有誤差；undefined＝舊的快取沒有這一欄。
 * 無條件進位到 10 公尺，不會寫得比實際小。
 */
export function locationRange(accuracyM: number | null | undefined): string | null {
  if (accuracyM == null || !Number.isFinite(accuracyM) || accuracyM < LOCATION_RANGE_MIN_M) return null;
  return `約 ${formatDistance(Math.ceil(accuracyM / 10) * 10)}`;
}

/**
 * 送往伺服器的使用者座標一律四捨五入到小數 3 位（約 100 公尺），query key 用同一個值
 * （CLAUDE.md §6、ADR-0006 §6：精確位置不進伺服器 log）。
 */
export const COORD_DECIMALS = 3;

export function roundCoord(n: number, decimals = COORD_DECIMALS): number {
  const f = 10 ** decimals;
  // 加 Number.EPSILON 修正 1.0005 這類浮點邊界；-0 一律回傳 0
  const r = Math.round((n + Math.sign(n) * Number.EPSILON) * f) / f;
  return r === 0 ? 0 : r;
}

export function roundLngLat<T extends { lng: number; lat: number }>(p: T): { lng: number; lat: number } {
  return { lng: roundCoord(p.lng), lat: roundCoord(p.lat) };
}

/**
 * bbox 量化（ADR-0006 §5：小數 2 位，約 1 公里）：相近範圍共用快取與查詢鍵。
 * 往外取整（min 無條件捨去、max 無條件進位），量化後的範圍一定涵蓋原本的可視範圍。
 */
export function quantizeBBox(b: BBox, decimals = 2): BBox {
  const f = 10 ** decimals;
  const down = (n: number) => Math.floor(n * f + 1e-9) / f;
  const up = (n: number) => Math.ceil(n * f - 1e-9) / f;
  return { minLng: down(b.minLng), minLat: down(b.minLat), maxLng: up(b.maxLng), maxLat: up(b.maxLat) };
}

/** 地圖區域（中心＋經緯度跨度）→ bbox；經緯度取到小數 4 位，避免查詢鍵過度細碎 */
/**
 * venues_in_bbox 的 p_limit 上限：App 一律 ≤ 300（ADR-0007；DB 雖接受到 1000，畫面只畫 150 個標記）。
 */
export const BBOX_MAX_LIMIT = 300;

/** 呼叫端給的 limit → 1…300 的整數；未給或不是有限數字用 300 */
export function clampBBoxLimit(limit: number | null | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return BBOX_MAX_LIMIT;
  return Math.min(BBOX_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

export function regionToBBox(r: {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}): BBox {
  const round = (n: number) => Math.round(n * 1e4) / 1e4;
  return {
    minLng: round(r.longitude - r.longitudeDelta / 2),
    maxLng: round(r.longitude + r.longitudeDelta / 2),
    minLat: round(r.latitude - r.latitudeDelta / 2),
    maxLat: round(r.latitude + r.latitudeDelta / 2),
  };
}

/** 一組點的 bbox；空陣列回傳 null */
export function bboxOfPoints(points: readonly { lng: number; lat: number }[]): BBox | null {
  if (points.length === 0) return null;
  return {
    minLng: Math.min(...points.map((p) => p.lng)),
    maxLng: Math.max(...points.map((p) => p.lng)),
    minLat: Math.min(...points.map((p) => p.lat)),
    maxLat: Math.max(...points.map((p) => p.lat)),
  };
}

export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/**
 * 框住一組點的地圖範圍：四周各留 20%（跨度 × 1.4），只有一個點或點很集中時至少 minDelta（預設 0.01 度，約 1 公里見方）。
 * 空陣列回傳 null（由呼叫端決定預設中心）。
 */
export function regionForPoints(points: readonly { lng: number; lat: number }[], minDelta = 0.01): MapRegion | null {
  const box = bboxOfPoints(points);
  if (!box) return null;
  return {
    latitude: (box.minLat + box.maxLat) / 2,
    longitude: (box.minLng + box.maxLng) / 2,
    latitudeDelta: Math.max(minDelta, (box.maxLat - box.minLat) * 1.4),
    longitudeDelta: Math.max(minDelta, (box.maxLng - box.minLng) * 1.4),
  };
}

/** 是否在台灣範圍內（與 DB CHECK 相同：經度 118.0–122.5、緯度 21.5–26.5） */
export function isInTaiwanBounds(lng: number, lat: number): boolean {
  return lng >= 118 && lng <= 122.5 && lat >= 21.5 && lat <= 26.5;
}

/** 場地頁小地圖的跨度（度）：約 600 公尺見方，看得到周邊街道與路口，又不會小到只剩一條路 */
export const VENUE_MINI_MAP_DELTA = 0.006;

/**
 * 場地頁小地圖（APP_SPEC §4.4 位置）的範圍：以場地為中心。
 * 座標不在臺灣範圍（含 NaN、經緯度寫反）回 null，畫面就不畫地圖：資料庫的 CHECK 已經擋過，
 * 這裡是畫面上的最後一道——寧可不畫，也不要畫出一片海或非洲外海（0, 0）讓攤販以為場地在那裡。
 */
export function venueMiniMapRegion(lat: number, lng: number): MapRegion | null {
  // NaN、Infinity 跟任何數字比都是 false，isInTaiwanBounds 一併擋掉
  if (!isInTaiwanBounds(lng, lat)) return null;
  return { latitude: lat, longitude: lng, latitudeDelta: VENUE_MINI_MAP_DELTA, longitudeDelta: VENUE_MINI_MAP_DELTA };
}

/** 外部地圖連結：Apple 地圖（iOS 原生開啟）與 Google 地圖（通用網址） */
export function externalMapUrls(lat: number, lng: number, label: string) {
  const q = encodeURIComponent(label);
  return {
    apple: `https://maps.apple.com/?ll=${lat},${lng}&q=${q}`,
    google: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
  };
}
