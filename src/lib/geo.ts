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

/** 地圖區域（中心＋經緯度跨度）→ bbox；經緯度取到小數 4 位，避免查詢鍵過度細碎 */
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

/** 是否在台灣範圍內（與 DB CHECK 相同：經度 118.0–122.5、緯度 21.5–26.5） */
export function isInTaiwanBounds(lng: number, lat: number): boolean {
  return lng >= 118 && lng <= 122.5 && lat >= 21.5 && lat <= 26.5;
}

/** 外部地圖連結：Apple 地圖（iOS 原生開啟）與 Google 地圖（通用網址） */
export function externalMapUrls(lat: number, lng: number, label: string) {
  const q = encodeURIComponent(label);
  return {
    apple: `https://maps.apple.com/?ll=${lat},${lng}&q=${q}`,
    google: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
  };
}
