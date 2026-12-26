/**
 * 地圖標記（純函式）：全台縣市彙總標記、縣市圖場地標記的群聚與縮放、時段篩選、清單分組、VoiceOver 文字。
 *
 * 設計（DESIGN §地圖頁「地點標記」「選取地點後呈現底部資訊卡」；ADR-0001 SVG 架構不變）：
 * - 全台圖：每個「有符合條件場地」的縣市一個標記，件數沿用 counts.ts 的規則（< 10 不顯示數字）。
 *   件數來源是 DB 彙總 view（v_county_venue_counts、v_district_venue_counts），前端只把各區的列加總成縣市，
 *   不撈場地明細自己數（.claude/rules/database.md 第 10 條）。
 * - 縣市圖：每個場地一個標記，但觸控目標要 ≥ 44pt；市中心的場地在整張縣市圖上常只差幾個像素，
 *   所以距離 < 44pt 的標記先合成「群聚」標記（顯示件數），點群聚就放大地圖到那一帶，放大到上限仍分不開
 *   （同一棟建物裡的兩個市集）才在底部資訊卡列出清單。這樣每個可點的東西都 ≥ 44pt、不會互相蓋住。
 */
import { displayCount } from '@/lib/counts';
import type { DistrictTileType } from '@/constants/kinds';
import type { DistrictVenueCount, SessionType } from '@/types/domain';
import type { SvgPoint } from '@/types/map';
import type { SvgBox } from '@/lib/svgPath';

// ---------------------------------------------------------------- 時段分類

/** 區域頁／縣市頁分類磚（DistrictTileType）對應的 session_type（「其他」合併假日市集、廟會、日間市場、其他） */
export const TILE_SESSION_TYPES: Readonly<Record<DistrictTileType, readonly SessionType[]>> = {
  morning_market: ['morning_market'],
  evening_market: ['evening_market'],
  night_market: ['night_market'],
  other: ['weekend_fair', 'temple_fair', 'daytime_market', 'other'],
};

/** 分類磚 → 查詢用的 session_type 陣列；null（全部）→ null（不限） */
export function sessionTypesOfTile(tile: DistrictTileType | null): SessionType[] | null {
  return tile ? [...TILE_SESSION_TYPES[tile]] : null;
}

/** 場地的時段是否落在分類磚裡；null（全部）一律符合 */
export function matchesTile(sessionTypes: readonly SessionType[], tile: DistrictTileType | null): boolean {
  if (!tile) return true;
  const wanted = TILE_SESSION_TYPES[tile];
  return sessionTypes.some((t) => wanted.includes(t));
}

const positive = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/**
 * 一個區的四個分類磚數字（APP_SPEC §4.3「磚數字＝點磚後的清單筆數」）：
 * - 早市／黃昏市場／夜市：各自只對應一種時段，直接用該時段的件數（v_district_venue_counts）
 * - 其他：用不重複場地數 otherVenueCount（v_district_venue_totals.other_venue_count）。
 *   不能把假日市集、廟會、日間市場、其他四種時段的件數相加：同一個場地有兩種會被算兩次，
 *   磚上寫 2、點下去的清單只有 1 筆（supabase/tests/67_district_tile_counts.sql 逐區比對磚與清單）
 * 0 與無效值不列（SessionTypeTiles 把沒列的當 0）。
 */
export function districtTileCounts(row: DistrictVenueCount | undefined): Partial<Record<DistrictTileType, number>> {
  const out: Partial<Record<DistrictTileType, number>> = {};
  if (!row) return out;
  for (const tile of ['morning_market', 'evening_market', 'night_market'] as const) {
    const n = row.bySession[tile];
    if (positive(n)) out[tile] = n;
  }
  if (positive(row.otherVenueCount)) out.other = row.otherVenueCount;
  return out;
}

/** 縣市頁的分類磚：各區相加（一個場地只屬於一個區，相加不會重複計算） */
export function countyTileCounts(rows: readonly DistrictVenueCount[]): Partial<Record<DistrictTileType, number>> {
  const out: Partial<Record<DistrictTileType, number>> = {};
  for (const row of rows) {
    for (const [tile, n] of Object.entries(districtTileCounts(row)) as [DistrictTileType, number][]) {
      out[tile] = (out[tile] ?? 0) + n;
    }
  }
  return out;
}

/**
 * 這個縣市有幾個場地（選了分類時只算那一類）；各區件數還沒取得＝undefined。
 * 縣市頁用它在標記載完之前就知道地圖畫不畫得完（上限 MAX_MAP_MARKERS），說明一次就位、不等載完才多一段。
 */
export function countyVenueTotal(
  rows: readonly DistrictVenueCount[] | undefined,
  tile: DistrictTileType | null,
): number | undefined {
  if (rows === undefined) return undefined;
  return tile ? (countyTileCounts(rows)[tile] ?? 0) : rows.reduce((n, r) => n + r.total, 0);
}

// ---------------------------------------------------------------- 全台縣市標記

/** 某縣市各區的時段件數加總成縣市（一個場地只屬於一個區，所以各區相加不會重複計算） */
export function sumSessionCounts(rows: readonly DistrictVenueCount[]): Partial<Record<SessionType, number>> {
  const out: Partial<Record<SessionType, number>> = {};
  for (const row of rows) {
    for (const [t, n] of Object.entries(row.bySession) as [SessionType, number | undefined][]) {
      if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[t] = (out[t] ?? 0) + n;
    }
  }
  return out;
}

/**
 * 標記要用的各縣市件數：
 * - 不分時段（sessionType = null）：v_county_venue_counts 的件數
 * - 指定時段：該縣市各區 bySession 加總；該縣市的區件數還沒回來（undefined）就先不列（不顯示錯的 0）
 * 回傳只含件數 ≥ 1 的縣市。
 */
export function countyCountsForSession(
  totals: Readonly<Record<string, number>>,
  districtRows: Readonly<Record<string, readonly DistrictVenueCount[] | undefined>>,
  sessionType: SessionType | null,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [code, total] of Object.entries(totals)) {
    if (!(total > 0)) continue;
    if (!sessionType) {
      out[code] = total;
      continue;
    }
    const rows = districtRows[code];
    if (!rows) continue;
    const n = sumSessionCounts(rows)[sessionType] ?? 0;
    if (n > 0) out[code] = n;
  }
  return out;
}

export interface CountyMarkerInput {
  code: string;
  name: string;
  labelPoint: SvgPoint;
}

export interface CountyMarker {
  code: string;
  name: string;
  /** SVG 座標（縣市代表點）；畫面上泡泡的位置由 countyMarkerLayout.ts 排，彼此不重疊 */
  point: SvgPoint;
  count: number;
  /** 標記上顯示的數字；null ＝不顯示數字（件數 < 10，counts.ts 規則） */
  badge: number | null;
  accessibilityLabel: string;
}

/**
 * VoiceOver：「臺北市，13 個場地」「臺北市，夜市，13 個場地」「臺北市，夜市」「臺北市，已有資料」
 * （不足 10 不唸數字，counts.ts 規則）。標記只畫在有場地的縣市，所以不會有「資料建置中」。
 */
export function countyMarkerAccessibilityLabel(name: string, count: number, sessionLabel: string | null): string {
  const shown = displayCount(count);
  if (shown != null) return [name, sessionLabel, `${shown} 個場地`].filter(Boolean).join('，');
  return sessionLabel ? `${name}，${sessionLabel}` : `${name}，已有資料`;
}

/** 每個件數 ≥ 1 的縣市一個標記，依縣市清單順序；件數 ≥ 10 才在標記上顯示數字 */
export function buildCountyMarkers(
  counties: readonly CountyMarkerInput[],
  counts: Readonly<Record<string, number>>,
  opts: { sessionLabel?: string | null } = {},
): CountyMarker[] {
  const out: CountyMarker[] = [];
  for (const c of counties) {
    const n = counts[c.code] ?? 0;
    if (!(n >= 1)) continue;
    out.push({
      code: c.code,
      name: c.name,
      point: c.labelPoint,
      count: n,
      badge: displayCount(n),
      accessibilityLabel: countyMarkerAccessibilityLabel(c.name, n, opts.sessionLabel ?? null),
    });
  }
  return out;
}

// ---------------------------------------------------------------- 縣市圖場地標記

export interface ScreenPoint {
  id: string;
  x: number;
  y: number;
}

export interface MarkerCluster {
  /** 成員 id 排序後串接，當 React key 用（成員不變就不會重新掛載、不重播彈出動畫） */
  key: string;
  /** 群心（成員平均，畫面座標） */
  x: number;
  y: number;
  /** 依輸入順序 */
  ids: string[];
}

/**
 * 群聚：反覆把距離最近、且 < radius 的兩群合併（群心取成員平均），直到任兩群都 ≥ radius。
 * 同距離時以先出現者優先，結果可重現；n ≤ 150 時 O(n³) 也只要幾毫秒。
 * 合併後群心會移動，所以要反覆檢查，不能一次掃過就結束（否則兩個群聚的觸控目標仍可能重疊）。
 */
export function clusterScreenPoints(points: readonly ScreenPoint[], radius: number): MarkerCluster[] {
  type Group = { x: number; y: number; ids: string[] };
  const groups: Group[] = points
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ x: p.x, y: p.y, ids: [p.id] }));
  const r2 = radius * radius;
  for (;;) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (let i = 0; i < groups.length; i += 1) {
      for (let j = i + 1; j < groups.length; j += 1) {
        const dx = groups[i].x - groups[j].x;
        const dy = groups[i].y - groups[j].y;
        const d = dx * dx + dy * dy;
        if (d < r2 && d < bestD) {
          bestD = d;
          best = [i, j];
        }
      }
    }
    if (!best) break;
    const [i, j] = best;
    const a = groups[i];
    const b = groups[j];
    const n = a.ids.length + b.ids.length;
    groups[i] = {
      x: (a.x * a.ids.length + b.x * b.ids.length) / n,
      y: (a.y * a.ids.length + b.y * b.ids.length) / n,
      ids: [...a.ids, ...b.ids],
    };
    groups.splice(j, 1);
  }
  return groups.map((g) => ({ key: [...g.ids].sort().join('|'), x: g.x, y: g.y, ids: g.ids }));
}

/** SVG 座標 → 地圖元件內的畫面座標（pt） */
export function svgToScreen(p: SvgPoint, view: SvgBox, pxPerUnit: number): { x: number; y: number } {
  return { x: (p[0] - view.x) * pxPerUnit, y: (p[1] - view.y) * pxPerUnit };
}

export interface ZoomOptions {
  /** 相對整張圖的最大放大倍率 */
  maxZoom: number;
  /** 群聚外框四周各留的比例（0.35 ＝ 外框寬高各多 35%） */
  padding?: number;
  /** 最少要放大到幾倍（點擊群聚至少要有明顯變化） */
  minZoom?: number;
}

/**
 * 放大到一群點：回傳新的可視範圍（與整張圖同長寬比，所以畫面大小不變）與相對整張圖的倍率。
 * 倍率夾在 [minZoom, maxZoom]；範圍中心對準這群點，但不超出整張圖。
 */
export function zoomBoxFor(points: readonly SvgPoint[], full: SvgBox, opts: ZoomOptions): { box: SvgBox; zoom: number } {
  const valid = points.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (valid.length === 0 || full.width <= 0 || full.height <= 0) return { box: full, zoom: 1 };
  const xs = valid.map((p) => p[0]);
  const ys = valid.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = 1 + 2 * (opts.padding ?? 0.35);
  const needW = Math.max((maxX - minX) * pad, 1e-6);
  const needH = Math.max((maxY - minY) * pad, 1e-6);
  const fit = Math.min(full.width / needW, full.height / needH);
  const zoom = Math.max(opts.minZoom ?? 1, Math.min(opts.maxZoom, fit));
  const width = full.width / zoom;
  const height = full.height / zoom;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  return {
    box: {
      x: clamp(cx - width / 2, full.x, full.x + full.width - width),
      y: clamp(cy - height / 2, full.y, full.y + full.height - height),
      width,
      height,
    },
    zoom,
  };
}

/** 單一場地標記的 VoiceOver：「{場地名}，{區}，{時段}」；沒有有效時段時「時段未提供」 */
export function venueMarkerAccessibilityLabel(
  name: string,
  districtName: string | null | undefined,
  sessionLabels: readonly string[],
): string {
  const sessions = sessionLabels.length > 0 ? sessionLabels.join('、') : '時段未提供';
  return [name, districtName || null, sessions].filter(Boolean).join('，');
}

/** 群聚標記的 VoiceOver：「這一帶有 3 個場地：甲、乙、丙」（最多唸 5 個名稱，其餘「等」） */
export function clusterAccessibilityLabel(names: readonly string[]): string {
  const shown = names.slice(0, 5).join('、');
  return `這一帶有 ${names.length} 個場地：${shown}${names.length > 5 ? '等' : ''}`;
}

// ---------------------------------------------------------------- 清單分組（首頁清單模式）

export interface AreaVenue {
  id: string;
  name: string;
  countyCode: string;
  countyName: string;
  districtCode: string;
  districtName: string;
}

export type AreaListRow<V extends AreaVenue> =
  | { type: 'county'; key: string; countyCode: string; title: string }
  | { type: 'district'; key: string; districtCode: string; title: string }
  | { type: 'venue'; key: string; venue: V };

/**
 * 依「縣市 → 鄉鎮市區 → 場地名」分組成扁平列（FlashList 的 getItemType 用 type 區分）。
 * 縣市依 countyOrder（地圖資產的 sort），鄉鎮市區依代碼，場地依名稱（zh-Hant）；重複 id 只留第一筆（翻頁重疊時）。
 */
export function groupVenuesByArea<V extends AreaVenue>(
  venues: readonly V[],
  countyOrder: (countyCode: string) => number,
): AreaListRow<V>[] {
  const seen = new Set<string>();
  const unique = venues.filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)));
  const sorted = [...unique].sort(
    (a, b) =>
      countyOrder(a.countyCode) - countyOrder(b.countyCode) ||
      a.countyCode.localeCompare(b.countyCode) ||
      a.districtCode.localeCompare(b.districtCode) ||
      a.name.localeCompare(b.name, 'zh-Hant') ||
      a.id.localeCompare(b.id),
  );
  const rows: AreaListRow<V>[] = [];
  let county: string | null = null;
  let district: string | null = null;
  for (const v of sorted) {
    if (v.countyCode !== county) {
      county = v.countyCode;
      district = null;
      rows.push({ type: 'county', key: `c-${v.countyCode}`, countyCode: v.countyCode, title: v.countyName });
    }
    if (v.districtCode !== district) {
      district = v.districtCode;
      rows.push({ type: 'district', key: `d-${v.districtCode}`, districtCode: v.districtCode, title: v.districtName });
    }
    rows.push({ type: 'venue', key: `v-${v.id}`, venue: v });
  }
  return rows;
}
