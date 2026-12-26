/**
 * 地圖標籤配色（DESIGN §6.1）：標籤色依「底下的填色」切換，不可固定用 mapLabel
 * （暗色 mapLabel #F5E6C8 在「已有資料」填色 #86C5AE 上只有 1.61:1）。
 * 從候選色中挑對比最高者；外光暈（halo）用另一個候選色，標籤跨越不同底色時仍清楚。
 */
import { contrastRatio } from '@/lib/contrast';

/** 候選色中與 fill 對比最高者 */
export function pickLabelColor(fill: string, candidates: readonly string[]): string {
  let best = candidates[0];
  let bestRatio = -1;
  for (const c of candidates) {
    const r = contrastRatio(c, fill);
    if (r > bestRatio) {
      best = c;
      bestRatio = r;
    }
  }
  return best;
}

export interface MapLabelTokens {
  mapLabel: string;
  mapLabelHalo: string;
  mapStroke: string;
}

/** 光暈的線寬是字級的幾倍（縣市圖的區名、台灣地圖的縣市名稱同一個寬度） */
export const MAP_LABEL_HALO_RATIO = 0.22;

/** 地圖標籤的文字色與光暈色 */
export function mapLabelColors(fill: string, t: MapLabelTokens): { fill: string; halo: string } {
  const text = pickLabelColor(fill, [t.mapLabel, t.mapStroke]);
  return { fill: text, halo: text === t.mapLabel ? t.mapLabelHalo : t.mapLabel };
}
