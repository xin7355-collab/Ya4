import type { ImportMapPoint } from '@/lib/importVenueCsv';

export interface ImportPreviewMapProps {
  /** 可以匯入、有經緯度的列（importMapPoints：最多 150 個） */
  points: readonly ImportMapPoint[];
  height: number;
}
