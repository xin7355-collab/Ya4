/**
 * SVG path 幾何工具（地圖資產的 path 只使用絕對座標 M/L/Z 指令）。
 */

export interface SvgBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 計算 path 的外框（只解析絕對座標數字對，適用 M/L/Z 組成的 path） */
export function pathBBox(d: string): SvgBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const re = /(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** 外框加上留白 */
export function padBox(box: SvgBox, pad: number): SvgBox {
  return {
    x: box.x - pad,
    y: box.y - pad,
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
}

/** 合併多個外框 */
export function unionBoxes(boxes: readonly SvgBox[]): SvgBox {
  if (boxes.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export interface LabelCandidate {
  id: string;
  /** 標籤中心點 */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 越大越優先放置（通常用面積） */
  priority: number;
}

/**
 * 貪婪式標籤避讓：依優先度由高到低放置，與已放置標籤重疊（含 gap 間距）者略過。
 * 回傳可顯示的標籤 id。
 */
export function placeLabels(candidates: readonly LabelCandidate[], gap = 0): Set<string> {
  const placed: SvgBox[] = [];
  const out = new Set<string>();
  const sorted = [...candidates].sort((a, b) => b.priority - a.priority);
  for (const c of sorted) {
    const box: SvgBox = { x: c.x - c.width / 2, y: c.y - c.height / 2, width: c.width, height: c.height };
    const hit = placed.some(
      (p) =>
        box.x < p.x + p.width + gap &&
        box.x + box.width + gap > p.x &&
        box.y < p.y + p.height + gap &&
        box.y + box.height + gap > p.y,
    );
    if (!hit) {
      placed.push(box);
      out.add(c.id);
    }
  }
  return out;
}
