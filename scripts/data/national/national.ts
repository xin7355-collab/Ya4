/**
 * 全國開放資料轉檔的共用步驟（npm run data:national；ADR-0019、docs/DATA_SOURCES.md「全國」）。
 *
 * 臺中市的轉檔（scripts/data/taichung）只認得臺中的資料集。全國 22 縣市各有各的清冊格式，所以把
 * 「讀一份資料集」（datasets.ts，每份一個讀法）和共用的步驟分開：
 *   讀 → 合併（同一區、同一個名稱鍵＝同一個場地）→ 換座標（資料集的座標、門牌、估計）→ 營業時段 → CSV。
 * 地址解析、門牌比對、估計位置沿用 taichung/drafts.ts（已改成可以指定縣市）。
 *
 * 和臺中轉檔一樣，輸出的 CSV 要讓 App 自己的匯入檢查全部通過（測試與 build-national.gen.ts 都用
 * prepareVenueImport、prepareSessionImport 驗）；寫入正式資料庫走 ADR-0017 的寫入包（npm run data:bundle）。
 *
 * 個資：這裡只處理場地層級的公開欄位（名稱、地址、管理單位的電話、營業時間）。讀法不讀人名、手機、
 * 攤商名稱的欄位（新北市「樂活名攤」那種攤位層級的資料不用；CLAUDE.md §8）。
 */
import { loadCountyMap } from '@/assets/maps';
import { validateImportSource } from '@/lib/adminImport';
import { parseContactPhone } from '@/lib/contactPhone';
import { decodeCsvBytes } from '@/lib/csvFile';
import { prepareSessionImport } from '@/lib/importSessionCsv';
import { prepareVenueImport } from '@/lib/importVenueCsv';
import { normalizeZh } from '@/lib/normalizeZh';

import {
  type AddressParts,
  type AddressRegion,
  type DoorplateFormat,
  type DoorplateScanResult,
  type Estimate,
  type EstimatePlan,
  type EstimateScan,
  type LngLat,
  type SessionDraft,
  DATASET_COORD_ERROR_M,
  ESTIMATED_VENUE_CSV_HEADER,
  MAX_BASE_SPREAD_M,
  SESSION_CSV_HEADER,
  VENUE_CSV_HEADER,
  addressCandidates,
  cleanAddress,
  cleanText,
  coordText,
  distanceM,
  doorplateKey,
  estimateFromPlan,
  estimatePlan,
  estimateTargets,
  formatWeekdays,
  keyText,
  normalizeText,
  numberLabel,
  parseAddress,
  parseCsvText,
  parseDistrict,
  splitRuralAddress,
  toCsvFile,
} from '../taichung/drafts';

// ---------------------------------------------------------------------------
// 型別
// ---------------------------------------------------------------------------

/** App 匯入認得的場地類型（importVenueCsv 的標籤；這裡只用得到這幾個） */
export type VenueKind = '公有市場' | '民有市場' | '夜市' | '市集場地';
/** App 匯入認得的合法性（kinds.ts LEGAL_BASIS 的標籤；這裡只用得到這幾個） */
/**
 * 寫進 CSV「合法性」欄的值（App 匯入檢查認得的名稱）。「合法性未查證」：有政府來源與管理單位、但沒有可以選的分類
 * （新北市政府市場處的「列管夜市」），照證據標、不猜一個（ADR-0021）
 */
export type LegalBasis = '公有市場' | '攤販集中區' | '合法夜市' | '民有市場' | '合法性未查證';

/** 寫入包的資料來源（bundle.ts BundleSource 的欄位；一份 CSV＝一個來源） */
export interface SourceInfo {
  kind: 'gov_open_data' | 'official_site';
  title: string;
  publisher: string;
  url: string;
}

/** 一份資料集讀出來的一個場地（合併前） */
export interface Candidate {
  /** 資料集代碼（datasets.ts 的 DatasetDef.id） */
  dataset: string;
  /**
   * 這一筆的資料來源（場地頁公開的出處）。資料集是一份檔案的，每筆都是資料集本身；
   * 官方網站一個市場一頁的（臺北市市場處），每筆是那個市場的頁面，場地頁點出處就到那一頁。
   */
  source: SourceInfo;
  name: string;
  /**
   * 合併時拿來比對的名稱（沒有就用 name）：經濟部清單和市府清冊的寫法不同、名稱鍵對不上的
   * （「寧夏路臨時攤販集中場」＝市府的「寧夏夜市」），讀法用對照表指定。
   */
  matchName?: string;
  /** 只補資料、不新增場地：對得上別的資料集的場地才合併（補別名、標成夜市），對不上的列在審核紀錄 */
  enrichOnly?: boolean;
  aliases: string[];
  /** 區名（「松山區」）；資料沒寫、地址也看不出來是 null */
  district: string | null;
  /** 地址原文（可以沒有縣市、區；路段寫法也可以） */
  address: string;
  legal: LegalBasis;
  kind: VenueKind;
  sessions: SessionDraft[];
  /**
   * 資料集自己的座標（WGS84；讀法已經確認落在那一區）。讀法只放精確到幾公尺的座標（度分秒到 0.1 秒、
   * 小數 5 位以上）。寫得再細也只當估計位置（DATASET_COORD_ERROR_M）。
   */
  coords: LngLat | null;
  /** App 電話欄的統一寫法（只放管理單位的電話） */
  phone: string | null;
  /** 列在經濟部的夜市清單上（合併後類型改成夜市） */
  nightMarketListed?: boolean;
}

/** 讀資料集時不收的列（審核紀錄列出原因） */
export interface Skipped {
  dataset: string;
  name: string;
  reason: string;
}

/** 收了、但有事要讓人知道的列（營業時間看不懂、座標不在那一區…；審核紀錄列出） */
export interface ReadNote {
  dataset: string;
  name: string;
  note: string;
}

export interface ReadOutput {
  candidates: Candidate[];
  skipped: Skipped[];
  notes: ReadNote[];
}

// ---------------------------------------------------------------------------
// 縣市設定（行政區名稱、代碼、範圍都從 assets/maps 來，和 App、資料庫同一份）
// ---------------------------------------------------------------------------

export interface CountyDistrict {
  /** 內政部 8 碼 */
  code: string;
  name: string;
  /** [minLng, minLat, maxLng, maxLat] */
  bbox: readonly [number, number, number, number];
}

export interface CountyContext {
  code: string;
  name: string;
  region: AddressRegion;
  districts: readonly CountyDistrict[];
}

/** 升格前的縣名：舊資料的地址還會這樣寫（臺北縣板橋市…） */
const OLD_COUNTY_NAMES: Readonly<Record<string, readonly string[]>> = {
  '64000': ['高雄縣'],
  '65000': ['臺北縣'],
  '66000': ['臺中縣'],
  '67000': ['臺南縣'],
  '68000': ['桃園縣'],
};

export function countyContext(code: string): CountyContext {
  const map = loadCountyMap(code);
  if (!map) throw new Error(`沒有縣市代碼 ${code} 的地圖資產（assets/maps）`);
  const districts = map.districts.map((d) => ({
    code: d.code,
    name: d.name,
    bbox: [d.bbox[0], d.bbox[1], d.bbox[2], d.bbox[3]] as const,
  }));
  return {
    code,
    name: map.name,
    region: {
      county: map.name,
      countyPrefixes: [map.name, ...(OLD_COUNTY_NAMES[code] ?? [])],
      districts: districts.map((d) => d.name),
    },
    districts,
  };
}

/**
 * 門牌檔的區代碼 → 區名。認得三種寫法（其他寫法回傳 null，不要猜）：
 * - 內政部 8 碼：臺北市、新北市（63000010）
 * - 直轄市 7 碼「縣市 2 碼＋區序 3 碼＋00」：桃園市 6800100＝桃園區（68000010）、臺南市 6703700＝中西區
 * - 市 7 碼「縣市 5 碼＋區序 2 碼」：新竹市 1001801＝東區（10018010）、嘉義市 1002002＝西區
 * 換算規則 2026-12 用門牌檔各區碼的平均座標核對過（桃園 13 區、臺南 37 區、新竹市 3 區、嘉義市 2 區，
 * 平均點都落在換算出來那一區的範圍裡）。別的縣市的代碼（區序對得上、縣市對不上）回傳 null：
 * 門牌檔混到別的縣市時不能算進來。
 */
export function districtOfDoorplateCode(ctx: CountyContext, raw: string): string | null {
  const t = raw.trim();
  const code = /^\d{8}$/.test(t) ? t : eightDigitDistrictCode(ctx.code, t);
  return code ? (ctx.districts.find((d) => d.code === code)?.name ?? null) : null;
}

/**
 * 門牌檔的區欄寫區名（南投縣：「南投市」「草屯鎮」）→ 區名。只認這個縣市的區名全名（台／臺都可以），
 * 其他寫法回傳 null，和區代碼一樣不要猜：門牌檔混到別的縣市時不能算進來。
 */
export function districtOfDoorplateName(ctx: CountyContext, raw: string): string | null {
  const name = raw.trim().replace(/台/g, '臺');
  return ctx.districts.find((d) => d.name === name)?.name ?? null;
}

function eightDigitDistrictCode(county: string, t: string): string | null {
  const seq = (n: string) => String(Number(n) * 10).padStart(3, '0');
  const municipal = /^(\d{2})(\d{3})00$/.exec(t);
  if (municipal?.[2] && /^\d{2}000$/.test(county) && municipal[1] === county.slice(0, 2)) return `${county}${seq(municipal[2])}`;
  const city = /^(\d{5})(\d{2})$/.exec(t);
  if (city?.[2] && city[1] === county) return `${county}${seq(city[2])}`;
  return null;
}

/** 門牌檔的第一列（比較好幾個門牌檔是不是同一種格式用；開頭的 BOM、頭尾空白不算） */
export function doorplateHeaderKey(line: string): string {
  return line.replace(/^\uFEFF+/, '').trim();
}

/** 門牌檔一行 → 各格（有引號才用完整的 CSV 解析） */
function csvCells(line: string): string[] {
  return line.includes('"') ? (parseCsvText(line)[0] ?? []) : line.split(',');
}

function csvLine(cells: readonly string[]): string {
  return cells.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',');
}

/** 「一欄地址」的門牌檔拆出來的五欄（欄名照臺北市、桃園市門牌檔的寫法） */
export const SPLIT_ADDRESS_COLUMNS = ['街路段', '地區', '巷', '弄', '號'] as const;

/**
 * 門牌檔只有一欄完整地址的（新竹市：「中華路四段２２６巷１２號」，沒有街路段、巷、弄、號分開的欄）：
 * 逐行改寫成分欄的格式，再交給 createDoorplateMatcher／createEstimateCollector。地址用 parseAddress 拆，
 * 和場地地址同一套拆法，兩邊的比對鍵才一樣。沒有路名的（「古賢1號」）地名放進地區欄（splitRuralAddress）。
 * 拆不開的五欄都空白：那一列不能比對門牌，但村里與座標還在，照樣可以用整個里估計位置。
 * 標題列找不到地址欄時原樣回傳，讓門牌比對器報「找不到欄位」。
 */
export function createAddressSplitter(addressColumn: string, region: AddressRegion): (line: string) => string {
  let at: number | null = null;
  return (line) => {
    const cells = csvCells(line);
    if (at === null) {
      const header = cells.map((h) => doorplateHeaderKey(h));
      at = header.indexOf(addressColumn);
      return at < 0 ? line : csvLine([...header.slice(0, at), ...SPLIT_ADDRESS_COLUMNS, ...header.slice(at + 1)]);
    }
    if (at < 0 || line.trim() === '') return line;
    const cell = cells[at] ?? '';
    const p = parseAddress(cell, null, region);
    // 沒有路名的（「古賢1號」）地名放地區欄，和臺南、桃園分欄的門牌檔一樣（地址欄沒有里，里在村里欄）
    const r = p ? null : splitRuralAddress(cell, region);
    const parts = p
      ? [p.street, p.area, p.lane ? `${p.lane}巷` : '', p.alley ? `${p.alley}弄` : '', p.number ? numberLabel(p.number) : '']
      : r
        ? ['', r.prefix, r.lane ? `${r.lane}巷` : '', r.alley ? `${r.alley}弄` : '', numberLabel(r.number)]
        : ['', '', '', '', ''];
    return csvLine([...cells.slice(0, at), ...parts, ...cells.slice(at + 1)]);
  };
}

/**
 * 門牌檔某一欄的固定錯字，逐行換掉（每次從頭讀都要一個新的：要記得標題列在第幾欄）。
 * 新竹縣的門牌檔「號」全部寫成「I-」（26 萬列沒有一個「號」字：「１３９I-二樓」＝139 號二樓、
 * 「１８０I-之３」＝180 號之 3），不換就一個門牌都對不到。找不到那一欄時原樣回傳，讓門牌比對器報「找不到欄位」。
 */
export function createCellReplacer(columns: readonly string[], from: string, to: string): (line: string) => string {
  let at: number | null = null;
  return (line) => {
    const cells = csvCells(line);
    if (at === null) {
      const header = cells.map((h) => doorplateHeaderKey(h));
      at = columns.map((c) => header.indexOf(c)).find((i) => i >= 0) ?? -1;
      return line;
    }
    const cell = cells[at];
    if (at < 0 || cell === undefined || !cell.includes(from)) return line;
    return csvLine([...cells.slice(0, at), cell.split(from).join(to), ...cells.slice(at + 1)]);
  };
}

/** 門牌檔欄位設定（每個縣市各一份；欄名照官方檔案第一列） */
export type DoorplateColumns = Omit<DoorplateFormat, 'label' | 'districtOf'> & {
  /**
   * 只有一欄完整地址的門牌檔（新竹市）：那一欄的欄名。讀的時候先用 createAddressSplitter 拆成
   * SPLIT_ADDRESS_COLUMNS 五欄，columns 的 street／area／lane／alley／number 寫那五個欄名。
   */
  addressColumn?: string;
  /** 區欄寫的是區名不是代碼（南投縣）；不寫＝代碼（districtOfDoorplateCode） */
  districtBy?: 'name';
  /** 「號」欄的固定錯字（新竹縣的「I-」＝「號」）：讀之前逐行換掉（createCellReplacer） */
  numberFix?: { from: string; to: string };
};

export function doorplateFormat(ctx: CountyContext, columns: DoorplateColumns): DoorplateFormat {
  return {
    columns: columns.columns,
    villageColumns: columns.villageColumns,
    crs: columns.crs,
    label: ctx.name,
    districtOf:
      columns.districtBy === 'name'
        ? (name) => districtOfDoorplateName(ctx, name)
        : (code) => districtOfDoorplateCode(ctx, code),
  };
}

/**
 * 門牌檔逐行讀之前要先做的改寫，照順序：「一欄地址」拆成分欄（新竹市）→「號」欄的固定錯字（新竹縣）。
 * 每次從頭讀門牌檔都要呼叫一次拿新的（改寫要記得標題列在第幾欄）；不用改寫回傳 null。
 */
export function doorplateLineTransform(columns: DoorplateColumns, region: AddressRegion): ((line: string) => string) | null {
  const steps = [
    columns.addressColumn ? createAddressSplitter(columns.addressColumn, region) : null,
    columns.numberFix ? createCellReplacer(columns.columns.number, columns.numberFix.from, columns.numberFix.to) : null,
  ].filter((step): step is (line: string) => string => step !== null);
  return steps.length === 0 ? null : (line) => steps.reduce((l, step) => step(l), line);
}

// ---------------------------------------------------------------------------
// 行政區界（判斷座標在哪一區；和資料庫 tg_venues_assign_district 同一份邊界）
// ---------------------------------------------------------------------------
//
// 場地的行政區是伺服器用座標判斷的（supabase/seed/01_admin_areas.sql 的簡化邊界，落在區外 500 公尺內
// 歸最近的區）。營業時段 CSV 用「縣市＋區名＋場地名稱」找場地，所以這裡要用同一份邊界算出伺服器會判的區，
// 不能用地址上的區：靠近區界的市場，地址寫 A 區、座標可能落在 B 區，時段就會找不到場地。

type Ring = readonly (readonly [number, number])[];
type Polygon = readonly Ring[];

export interface DistrictBoundary {
  code: string;
  polygons: readonly Polygon[];
  bbox: readonly [number, number, number, number];
}

const BOUNDARY_ROW_RE = /\('(\d{8})', 'district', .*?st_geomfromgeojson\('(\{[^']*\})'\)/g;

/** 從 seed 01 的 SQL 讀出指定縣市的區界（只讀 GeoJSON MultiPolygon） */
export function parseDistrictBoundaries(seedSql: string, countyCode: string): DistrictBoundary[] {
  const out: DistrictBoundary[] = [];
  for (const m of seedSql.matchAll(BOUNDARY_ROW_RE)) {
    const code = m[1];
    const json = m[2];
    if (!code || !json || !code.startsWith(countyCode)) continue;
    const geo = JSON.parse(json) as { type: string; coordinates: number[][][][] };
    if (geo.type !== 'MultiPolygon') continue;
    const polygons: Polygon[] = geo.coordinates.map((poly) =>
      poly.map((ring) => ring.map((pt) => [Number(pt[0]), Number(pt[1])] as const)),
    );
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const poly of polygons) {
      for (const [lng, lat] of poly[0] ?? []) {
        minLng = Math.min(minLng, lng);
        minLat = Math.min(minLat, lat);
        maxLng = Math.max(maxLng, lng);
        maxLat = Math.max(maxLat, lat);
      }
    }
    out.push({ code, polygons, bbox: [minLng, minLat, maxLng, maxLat] });
  }
  return out;
}

function inRing(ring: Ring, lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) continue;
    if (a[1] > lat !== b[1] > lat && lng < ((b[0] - a[0]) * (lat - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function inPolygon(poly: Polygon, lng: number, lat: number): boolean {
  const [outer, ...holes] = poly;
  if (!outer || !inRing(outer, lng, lat)) return false;
  return !holes.some((h) => inRing(h, lng, lat));
}

/** 點到線段的距離（公尺；區界很小，用等距近似就夠） */
function segmentDistanceM(p: LngLat, a: readonly [number, number], b: readonly [number, number]): number {
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110540;
  const ax = (a[0] - p.lng) * kx;
  const ay = (a[1] - p.lat) * ky;
  const bx = (b[0] - p.lng) * kx;
  const by = (b[1] - p.lat) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** 伺服器容許落在區外的距離（tg_venues_assign_district 的 500 公尺緩衝） */
export const DISTRICT_BUFFER_M = 500;

/**
 * 座標 → 伺服器會判的區代碼：落在區界裡（代碼小的優先，和伺服器的 order by 相同）；都不在就找
 * 500 公尺內最近的區；再沒有回傳 null（伺服器會拒收這一列）。
 */
export function districtAt(boundaries: readonly DistrictBoundary[], p: LngLat): string | null {
  const sorted = [...boundaries].sort((a, b) => a.code.localeCompare(b.code));
  for (const b of sorted) {
    if (p.lng < b.bbox[0] || p.lng > b.bbox[2] || p.lat < b.bbox[1] || p.lat > b.bbox[3]) continue;
    if (b.polygons.some((poly) => inPolygon(poly, p.lng, p.lat))) return b.code;
  }
  let best: { code: string; d: number } | null = null;
  for (const b of sorted) {
    // 0.01 度（約 1 公里）外的區不用算
    if (p.lng < b.bbox[0] - 0.01 || p.lng > b.bbox[2] + 0.01 || p.lat < b.bbox[1] - 0.01 || p.lat > b.bbox[3] + 0.01) {
      continue;
    }
    for (const poly of b.polygons) {
      for (const ring of poly) {
        for (let i = 1; i < ring.length; i += 1) {
          const a = ring[i - 1];
          const c = ring[i];
          if (!a || !c) continue;
          const d = segmentDistanceM(p, a, c);
          if (d <= DISTRICT_BUFFER_M && (!best || d < best.d)) best = { code: b.code, d };
        }
      }
    }
  }
  return best?.code ?? null;
}

// ---------------------------------------------------------------------------
// 名稱：括號裡的別名、合併用的名稱鍵
// ---------------------------------------------------------------------------

const BRACKET_RE = /[(（〈《]([^)）〉》]*)[)）〉》]/g;

/**
 * 名稱裡的括號 → 名稱＋別名。
 * - 「(俗稱萬華夜市)」「(原東門市場)」「(原:忠厚)」→ 別名（「原:忠厚」補上括號後面的字：忠厚公有市場）
 * - 「(松山市場)」這種重複名稱、「(攤集區)」這種類型標記、單位名稱、地標 → 不要
 * keepParen：讀法認得是別名的括號（例：只寫另一個名稱）時回傳 true
 */
export function splitNameAliases(
  raw: string,
  keepParen: (inner: string, name: string) => boolean = () => false,
): { name: string; aliases: string[] } {
  const text = cleanText(raw.normalize('NFKC'));
  const aliases: string[] = [];
  const name = cleanText(text.replace(BRACKET_RE, ' ')).replace(/\s+/g, '');
  for (const m of text.matchAll(BRACKET_RE)) {
    const inner = cleanText(m[1] ?? '');
    const after = text.slice((m.index ?? 0) + m[0].length).replace(BRACKET_RE, '').trim();
    const nick = /^俗稱(.+)$/.exec(inner);
    const former = /^原[:：]?(.+)$/.exec(inner);
    if (nick?.[1]) aliases.push(nick[1]);
    else if (former?.[1]) aliases.push(after && !former[1].endsWith(after) ? `${former[1]}${after}` : former[1]);
    else if (keepParen(inner, name)) aliases.push(...inner.split(/[/／、]/).map((s) => s.trim()));
  }
  const unique = [...new Set(aliases.map((a) => a.replace(/\s+/g, '')).filter((a) => a.length >= 2 && a !== name))];
  return { name, aliases: unique };
}

// 名稱鍵拿掉的字：同一個地方在不同清冊的寫法（公有市場清冊寫「攤販集中區」、攤集區清冊寫「攤集區」、
// 經濟部夜市清單寫「臨時攤販集中場」、市府清冊寫「觀光夜市」；「○○公有零售市場」＝「○○市場」）。長的先拿。
// 「市場」不拿：「景美市場」（公有市場）和「景美夜市」（攤販集中場）是兩個地方，拿掉就會被合成一個。
const KEY_DROP = [
  '臨時攤販集中場',
  '臨時攤販集中區',
  '攤販臨時集中場',
  '攤販集中市場',
  '攤販集中場',
  '攤販集中區',
  '攤集場',
  '攤集區',
  '觀光夜市',
  '夜市',
  '公有零售',
  '零售',
  '公有',
];

// 拿掉開頭的區名後只剩這些字，就不拿區名：「士林市場」「松山市場」「信義市場」拿掉區名都變成「市場」，
// 同一區的「市場」會被合成一個（「信義市場」在大安區，和大安區別的「○○市場」不是同一個）
const GENERIC_KEYS: ReadonlySet<string> = new Set(['市場', '夜市', '市集', '商場', '商圈', '中繼市場', '大樓']);

function dropKeyWords(t: string): string {
  let core = t;
  for (const w of KEY_DROP) {
    const next = core.split(w).join('');
    if (next.length >= 2) core = next;
  }
  return core;
}

/**
 * 合併用的名稱鍵：拿掉縣市、開頭的區名、括號、類型字，半形、台→臺、國字數字換數字。
 * 拿完剩不到 2 個字就保留那個字（「觀光攤販集中區」不能變成空字串、吃掉同區所有沒名字的東西）。
 * 開頭的區名（「汐止林森攤集區」＝「林森攤販集中區」）只在拿掉後還有可以分辨的字時才拿（GENERIC_KEYS）。
 */
export function nameKey(name: string, ctx: CountyContext): string {
  let t = normalizeText(name).replace(BRACKET_RE, '');
  for (const p of ctx.region.countyPrefixes) {
    const n = p.replace(/台/g, '臺');
    if (t.startsWith(n)) t = t.slice(n.length);
  }
  const lead = [...ctx.region.districts]
    .flatMap((d) => [d, d.replace(/[區鄉鎮市]$/, '')])
    .filter((d) => d.length >= 2)
    .sort((a, b) => b.length - a.length)
    .find((d) => t.startsWith(d) && t.length > d.length + 1);
  if (lead) {
    const stripped = dropKeyWords(t.slice(lead.length));
    if (!GENERIC_KEYS.has(stripped)) return keyText(stripped);
  }
  return keyText(dropKeyWords(t));
}

// ---------------------------------------------------------------------------
// 營業時段
// ---------------------------------------------------------------------------

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * 開始、結束時間 → App 的時段類型。
 * 夜市：15 點以後開、開到 23 點以後或過午夜；只有週末營業、又不是夜市的是假日市集（週末晚上的夜市還是夜市）；
 * 黃昏市場：13 點以後開；早市：15 點前收；其他是日間市場。
 */
export function sessionTypeOf(opensAt: string, closesAt: string, weekendOnly = false): string {
  const o = toMinutes(opensAt);
  const c = toMinutes(closesAt);
  const overnight = c <= o;
  if (o >= 15 * 60 && (overnight || c >= 23 * 60)) return '夜市';
  if (weekendOnly) return '假日市集';
  if (o >= 13 * 60) return '黃昏市場';
  if (!overnight && c <= 15 * 60) return '早市';
  return '日間市場';
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 時、分 → 「HH:MM」（24 點＝00:00）；不合理回傳 null */
function hhmm(h: number, m: number): string | null {
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m > 0)) {
    return null;
  }
  return `${pad2(h === 24 ? 0 : h)}:${pad2(m)}`;
}

// 「下」是官網漏字（「上午5時至下6時」）；長的寫在前面，「下午」不會被當成「下」。
// 「晚間」：新北市市場處的夜市頁寫「下午4時30分至晚間9時30分」，沒有它會整段看不懂、沒有營業時段
const ZH_PERIOD = '凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|晚間|夜間|下';
// 「翌日凌晨3時」「次日凌晨1時」「隔天12時」：隔天只表示過了午夜，時刻照後面的寫法
const ZH_NEXT_DAY = '隔天|隔日|翌日|次日';
const ZH_TIME = `(?:${ZH_NEXT_DAY})?(${ZH_PERIOD})?(\\d{1,2})[時點](?:(\\d{1,2})分?|分|半)?`;
const ZH_RANGE_RE = new RegExp(`${ZH_TIME}(?:起)?[至到~～\\-－]${ZH_TIME}`, 'g');
// 「06:00-12:00」「0800~1600」「1700-0200」（四位數的只認 ~ 與 -，前後不能再接數字）
const DIGIT_RANGE_RE = /(\d{1,2})[:：](\d{2})\s*[~～\-－至到]\s*(\d{1,2})[:：](\d{2})|\b(\d{2})(\d{2})\s*[~～\-－]\s*(\d{2})(\d{2})\b/g;

const PM_PERIODS: ReadonlySet<string> = new Set(['下午', '傍晚', '晚上', '晚間', '夜間', '下']);

/** 「下午 3 時」→ 15；「凌晨 12 時」→ 0；「下 6 時」（官網漏字）當下午 */
function zhHour(period: string | undefined, h: number): number {
  if (period && PM_PERIODS.has(period)) return h < 12 ? h + 12 : h === 12 ? 24 : h;
  if (period === '凌晨') return h === 12 ? 0 : h;
  return h;
}

export interface TimeRange {
  opensAt: string;
  closesAt: string;
}

/**
 * 營業時間的文字 → 所有時間範圍（依出現順序）。認得：
 * 「上午7時至下午3時」「上午8時30分至下午10時」「上午6時分至下午2時」（官網少了數字，當整點）、
 * 「凌晨2時至隔天12時」「上午7時至12時，下午5時至凌晨12時」「下午5時至翌日凌晨3時」、
 * 「下午6時至12時」（後面沒寫上下午、又比前面早：跟著前面的下午，12 時是午夜）、
 * 「下午4時30分至晚間9時30分」、「06:00-12:00」「0800~1600」「1700-0200」。
 */
export function parseTimeRanges(raw: string): TimeRange[] {
  const t = raw.normalize('NFKC').replace(/\s+/g, '');
  const found: { at: number; range: TimeRange }[] = [];
  for (const m of t.matchAll(ZH_RANGE_RE)) {
    const minute = (s: string | undefined, half: boolean) => (half ? 30 : s ? Number(s) : 0);
    const half1 = /半$/.test(m[0].split(/[至到~～\-－]/)[0] ?? '');
    const h1 = zhHour(m[1], Number(m[2]));
    const h2Raw = Number(m[5]);
    const inheritPm = !m[4] && m[1] !== undefined && PM_PERIODS.has(m[1]) && h2Raw <= 12 && h2Raw + 12 > h1;
    const h2 = inheritPm ? zhHour(m[1], h2Raw) : zhHour(m[4], h2Raw);
    const o = hhmm(h1, minute(m[3], half1));
    const c = hhmm(h2, minute(m[6], /半$/.test(m[0])));
    if (o && c) found.push({ at: m.index ?? 0, range: { opensAt: o, closesAt: c } });
  }
  for (const m of t.matchAll(DIGIT_RANGE_RE)) {
    const [h1, m1, h2, m2] = m[1] !== undefined ? [m[1], m[2], m[3], m[4]] : [m[5], m[6], m[7], m[8]];
    const o = hhmm(Number(h1), Number(m1));
    const c = hhmm(Number(h2), Number(m2));
    if (o && c) found.push({ at: m.index ?? 0, range: { opensAt: o, closesAt: c } });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.range);
}

const WEEKDAY = ['一', '二', '三', '四', '五', '六', '日'] as const;

/**
 * 休市日的文字 → App 的營業日寫法；看不懂（隔週、部分攤商、各樓層不同）回傳 null，交給讀法另外處理。
 * 「週一休市」「星期一 休市」→ 每天（週一公休）；「無休市」→ 每天；「週六及週日休市」→ 每週一、二、三、四、五
 */
export function recurrenceFromClosedDays(raw: string): string | null {
  const t = raw.normalize('NFKC').replace(/\s+/g, '').replace(/[。.]$/, '').replace(/星期|禮拜|周/g, '週');
  if (/^(?:無休市|全年無休|無公休|每日營業)$/.test(t)) return '每天';
  const m = /^(?:每)?週([一二三四五六日])(?:及週([一二三四五六日]))?(?:休市|公休)$/.exec(t);
  if (!m?.[1]) return null;
  const days = new Set([0, 1, 2, 3, 4, 5, 6]);
  for (const d of [m[1], m[2]]) {
    if (d) days.delete(WEEKDAY.indexOf(d as (typeof WEEKDAY)[number]));
  }
  return formatWeekdays(days);
}

/** 同一個時段（類型、營業日、時間都一樣）的鍵 */
export function sessionSignature(s: SessionDraft): string {
  return [s.sessionType, s.recurrence, s.opensAt, s.closesAt].join('|');
}

/** 一個時段（時段類型從時間判斷） */
export function sessionOf(range: TimeRange, recurrence: string, note = ''): SessionDraft {
  return {
    sessionType: sessionTypeOf(range.opensAt, range.closesAt, recurrence === '每週六、日'),
    recurrence,
    opensAt: range.opensAt,
    closesAt: range.closesAt,
    note,
  };
}

// ---------------------------------------------------------------------------
// 電話
// ---------------------------------------------------------------------------

/** 管理單位的電話 → App 電話欄的寫法（用 App 自己的 parseContactPhone）；看不懂或是手機回傳 null */
export function officePhone(raw: string): string | null {
  const r = parseContactPhone(raw.replace(/[()（）]/g, (c) => (c === '(' || c === '（' ? '' : '-')));
  return r.kind === 'ok' && !r.phone.mobile ? r.phone.text : null;
}

// ---------------------------------------------------------------------------
// 合併
// ---------------------------------------------------------------------------

export interface NationalVenue {
  /** 審核紀錄用的編號（N001…） */
  id: string;
  name: string;
  aliases: string[];
  district: string | null;
  /** 地址候選（依資料集優先順序；第一個是輸出用的） */
  addresses: string[];
  legal: LegalBasis;
  kind: VenueKind;
  sessions: SessionDraft[];
  coords: LngLat | null;
  phone: string | null;
  /** 優先順序最高的資料集（名稱、類型、地址取這一份） */
  dataset: string;
  /** 場地放進哪一份 CSV（＝場地頁的出處）：優先順序最高那一筆的來源 */
  source: SourceInfo;
  /** 營業時段來自哪一份資料集（同一份的另一列可以補時段）；沒有時段是 null */
  sessionDataset: string | null;
  /** 營業時段 CSV 的來源；沒有時段是 null */
  sessionSource: SourceInfo | null;
  /** 出現在哪些資料集 */
  datasets: string[];
}

export interface MergeResult {
  venues: NationalVenue[];
  /** 只補資料的那幾筆（enrichOnly）對不上任何場地的：不新增，審核紀錄列出來 */
  unmatched: Candidate[];
}

/**
 * 另一份資料集的時段比現在的完整：現在的都沒寫幾點到幾點、新的都有，而且營業日一模一樣。
 * 臺南市夜市名冊、桃園市夜市總表只寫星期幾，經濟部夜市清單有營業時間：市府的清冊優先順序在前、
 * 先佔了時段，但經濟部的比較完整就換過去（時段的出處也跟著換）。營業日不一樣的不換：兩份對不起來時，
 * 寧可留市府的、少寫時間，也不要把可能是舊的星期混進來。
 */
export function upgradesUntimed(current: readonly SessionDraft[], next: readonly SessionDraft[]): boolean {
  if (current.length === 0 || next.length === 0) return false;
  if (current.some((s) => s.opensAt || s.closesAt) || next.some((s) => !s.opensAt || !s.closesAt)) return false;
  const days = (list: readonly SessionDraft[]) => [...new Set(list.map((s) => s.recurrence))].sort().join('|');
  return days(current) === days(next);
}

/**
 * 依資料集優先順序合併：同一區、同一個名稱鍵是同一個場地（區不知道的用名稱鍵單獨比）。
 * 名稱、合法性、類型、地址取優先的那一份；別名累加；時段取第一份有時段的資料集（同一份的另一列可以補時段；
 * 只有星期、沒有時間的，換成別份營業日相同、有時間的：upgradesUntimed）；
 * 經濟部夜市清單上的場地類型改成夜市（攤販集中區清冊不分夜市與早市）。
 */
export function mergeCandidates(candidates: readonly Candidate[], order: readonly string[], ctx: CountyContext): MergeResult {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  const sorted = [...candidates].sort((a, b) => rank(a.dataset) - rank(b.dataset));
  const byKey = new Map<string, NationalVenue>();
  const venues: NationalVenue[] = [];
  const unmatched: Candidate[] = [];
  for (const c of sorted) {
    const key = `${c.district ?? '?'}|${nameKey(c.matchName ?? c.name, ctx)}`;
    const v = byKey.get(key);
    if (!v) {
      if (c.enrichOnly) {
        unmatched.push(c);
        continue;
      }
      const nv: NationalVenue = {
        id: '',
        name: c.name,
        aliases: [...c.aliases],
        district: c.district,
        addresses: c.address ? [c.address] : [],
        legal: c.legal,
        kind: c.nightMarketListed && c.kind === '市集場地' ? '夜市' : c.kind,
        sessions: [...c.sessions],
        coords: c.coords,
        phone: c.phone,
        dataset: c.dataset,
        source: c.source,
        sessionDataset: c.sessions.length > 0 ? c.dataset : null,
        sessionSource: c.sessions.length > 0 ? c.source : null,
        datasets: [c.dataset],
      };
      byKey.set(key, nv);
      venues.push(nv);
      continue;
    }
    if (!v.datasets.includes(c.dataset)) v.datasets.push(c.dataset);
    for (const a of [c.name, ...c.aliases]) {
      if (a !== v.name && !v.aliases.includes(a)) v.aliases.push(a);
    }
    if (c.address && !v.addresses.includes(c.address)) v.addresses.push(c.address);
    if (!v.coords && c.coords) v.coords = c.coords;
    if (!v.phone && c.phone) v.phone = c.phone;
    if (c.nightMarketListed && v.kind === '市集場地') v.kind = '夜市';
    if (c.sessions.length === 0) continue;
    if (v.sessionDataset === null || (v.sessionDataset !== c.dataset && upgradesUntimed(v.sessions, c.sessions))) {
      v.sessions = [...c.sessions];
      v.sessionDataset = c.dataset;
      v.sessionSource = c.source;
    } else if (v.sessionDataset === c.dataset) {
      // 同一份資料集的另一列（「臨江街日市」併進「臨江街」）：補上不重複的時段。別的資料集的時段不混進來：
      // 一份時段 CSV 只有一個資料來源，經濟部的「17-24」和市府的「17:00-00:00」也只是同一個時段的兩種寫法
      const seen = new Set(v.sessions.map(sessionSignature));
      v.sessions.push(...c.sessions.filter((s) => !seen.has(sessionSignature(s))));
    }
  }
  venues.forEach((v, i) => {
    v.id = `N${String(i + 1).padStart(3, '0')}`;
  });
  return { venues, unmatched };
}

// ---------------------------------------------------------------------------
// 換座標
// ---------------------------------------------------------------------------

/** 區不知道時，門牌比對要試哪些區（全部）；知道就只試那一區 */
function districtsToTry(v: NationalVenue, ctx: CountyContext): string[] {
  return v.district ? [v.district] : ctx.districts.map((d) => d.name);
}

/**
 * 所有候選地址的門牌各段（給 createDoorplateMatcher；區不知道的每一區都試）。
 * 沒有路名的鄉下地址一個地址有好幾組（addressCandidates），全部都要找。
 */
export function nationalDoorplateTargets(venues: readonly NationalVenue[], ctx: CountyContext): AddressParts[] {
  const out: AddressParts[] = [];
  for (const v of venues) {
    for (const a of v.addresses) {
      for (const d of districtsToTry(v, ctx)) {
        out.push(...addressCandidates(a, d, ctx.region).filter((p) => p.district === d || v.district));
      }
    }
  }
  return out;
}

/**
 * 確切位置只有門牌換得到（完全相同的門牌、主號相同的門牌）。資料集自己的座標、環境部公廁資料的座標一律是估計位置，
 * 對照底圖確認之後才發佈（ADR-0017 補充三十六：以前直接當確切位置發佈，2026-12-25 逐一核對時釘錯了四十幾處）。
 */
export type LocateMethod = 'doorplate_exact' | 'doorplate_base';

export interface NationalLocated extends LngLat {
  method: LocateMethod;
  /** 用哪一個地址換到的 */
  address: string;
  /** 門牌所在的區（場地的區原本不知道時，用這個區） */
  district: string | null;
}

/**
 * 一個地址在一區裡對到的門牌：候選各段（addressCandidates）照順序試，第一個對到的就用。
 * 主號對照、以及沒有路名的鄉下地址（只看地區或只看里，可能兩個地方同號），同一個鍵的門牌分散超過
 * MAX_BASE_SPREAD_M 就不用，而且不再往下試：比較精確的寫法都分不出是哪一個，比較粗的更不可能（「菁寮里43號」
 * 菁寮和後廍兩個聚落都有 43號、相距 450 公尺，不能因為「里名當地區」對到菁寮就當成確切位置）。
 */
function hitInDistrict(
  a: string,
  d: string,
  v: NationalVenue,
  scan: Pick<DoorplateScanResult, 'exact' | 'base'>,
  ctx: CountyContext,
  base: boolean,
): NationalLocated | null {
  for (const p of addressCandidates(a, d, ctx.region)) {
    if (!v.district && p.district !== d) continue;
    const key = doorplateKey(p, base);
    const hit = key ? (base ? scan.base : scan.exact).get(key) : undefined;
    if (!hit) continue;
    if ((base || !p.street) && hit.maxSpreadM > MAX_BASE_SPREAD_M) return null;
    return {
      lng: hit.lng,
      lat: hit.lat,
      method: base ? 'doorplate_base' : 'doorplate_exact',
      address: a,
      district: p.district,
    };
  }
  return null;
}

/**
 * 換座標：照地址順序找完全相同的門牌、主號相同的門牌（之號分散不超過 100 公尺）。
 * 區不知道的地址每一區都試，剛好一區對到才算（兩區都有同名的路就不猜）。
 */
export function locateNational(
  v: NationalVenue,
  scan: Pick<DoorplateScanResult, 'exact' | 'base'>,
  ctx: CountyContext,
): NationalLocated | null {
  for (const base of [false, true]) {
    for (const a of v.addresses) {
      const hits = districtsToTry(v, ctx)
        .map((d) => hitInDistrict(a, d, v, scan, ctx, base))
        .filter((h): h is NationalLocated => h !== null);
      if (hits.length === 1 && hits[0]) return hits[0];
    }
  }
  return null;
}

/** 估計位置的計畫（區不知道就不估：估計要知道是哪一區的路） */
export function nationalPlans(v: NationalVenue, ctx: CountyContext): { address: string; plan: EstimatePlan }[] {
  if (!v.district) return [];
  const out: { address: string; plan: EstimatePlan }[] = [];
  for (const a of v.addresses) {
    const plan = estimatePlan(a, v.district, ctx.region);
    if (plan) out.push({ address: a, plan });
  }
  return out;
}

/**
 * 資料集座標離地址拆得出的每一條路（估計位置用的同一組路，門牌檔裡找得到的）都超過這個距離：座標可能打錯，
 * 不用，改用地址找位置。
 * 嘉義市東市場（52299）的經度差一位，離地址寫的中正路、忠孝路、光彩街 450–980 公尺；臺北市攤販集中場的 45 個
 * 座標離地址的路都在 150 公尺內（夜市、攤集區是一段路或一整個街廓，座標放在中間也不會離路太遠）。
 */
export const DATASET_COORD_MAX_STREET_M = 300;

/** 有資料集座標的場地，地址裡要核對的路（估計計畫的路；給第二次讀門牌一起收） */
export function coordCheckPlans(venues: readonly NationalVenue[], ctx: CountyContext): EstimatePlan[] {
  return venues.filter((v) => v.coords).flatMap((v) => nationalPlans(v, ctx).map((p) => p.plan));
}

/**
 * 資料集座標到地址拆得出的每一條路（估計位置用的同一組：路口取前兩條）最近的門牌（公尺，四捨五入）。門牌檔裡沒有的路不列；
 * 回傳空陣列＝沒辦法核對（地址沒寫路，或路名對不到門牌檔），照用資料集座標。
 */
export function coordStreetDistances(
  v: NationalVenue,
  scan: Pick<EstimateScan, 'streets'>,
  ctx: CountyContext,
): { street: string; meters: number }[] {
  const coords = v.coords;
  if (!coords) return [];
  const out: { street: string; meters: number }[] = [];
  for (const key of estimateTargets(nationalPlans(v, ctx).map((p) => p.plan)).streets) {
    const points = scan.streets.get(key) ?? [];
    // 一條路可能有上萬個門牌：用迴圈取最小值（展開成 Math.min 的參數會超過呼叫堆疊）
    let best = Infinity;
    for (const p of points) best = Math.min(best, distanceM(coords, p));
    if (Number.isFinite(best)) out.push({ street: key.slice(key.indexOf('|') + 1), meters: Math.round(best) });
  }
  return out;
}

/** 有路可以核對，而且每一條都太遠：座標不用 */
export function coordsFarFromStreets(checks: readonly { meters: number }[]): boolean {
  return checks.length > 0 && checks.every((c) => c.meters > DATASET_COORD_MAX_STREET_M);
}

/**
 * 估計位置：資料集自己的座標、門牌估的（drafts.Estimate）、公廁資料的座標（toilets.ts），
 * 或對照底圖標定的（pins.ts：標定檔的點，寫入後用同一個點確認）。
 * address：用哪一個地址估的（輸出的地址）；district：公廁或標定點所在的區（場地的區原本不知道時，用這個區）
 */
export type NationalEstimate = (Estimate | (LngLat & { method: 'dataset' | 'toilet' | 'pin'; errorM: number; basis: string })) & {
  address: string;
  district?: string | null;
};

/** 資料集自己的座標優先（為什麼先用它，見 DATASET_COORD_ERROR_M）；沒有的照地址順序，第一個估得出來的 */
export function estimateNational(v: NationalVenue, scan: EstimateScan, ctx: CountyContext): NationalEstimate | null {
  if (v.coords) {
    return { ...v.coords, method: 'dataset', errorM: DATASET_COORD_ERROR_M, basis: '資料集自己的座標', address: v.addresses[0] ?? '' };
  }
  for (const { address, plan } of nationalPlans(v, ctx)) {
    const e = estimateFromPlan(plan, scan);
    if (e) return { ...e, address };
  }
  return null;
}

/** 兩種資料都估得出位置（門牌與公廁資料）：用誤差小的，一樣大用前面的 */
export function closerEstimate(a: NationalEstimate | null, b: NationalEstimate | null): NationalEstimate | null {
  if (!a || !b) return a ?? b;
  return b.errorM < a.errorM ? b : a;
}

// ---------------------------------------------------------------------------
// 輸出
// ---------------------------------------------------------------------------

/** 輸出資料夾（和臺中轉檔、寫入包產生器的編號相同；5 是手動清單，不寫入） */
export const NATIONAL_FOLDERS = {
  located: '1 場地',
  locatedSessions: '2 營業時段',
  estimated: '3 估計位置的場地',
  estimatedSessions: '4 估計位置場地的營業時段',
} as const;

export interface NationalFile {
  folder: string;
  fileName: string;
  /** 這份 CSV 的資料來源（寫入包的 sources；一份 CSV＝一個來源） */
  source: SourceInfo;
  rows: string[][];
}

export interface NationalOutcome {
  venue: NationalVenue;
  /** located：確切位置；estimated：估計位置；manual：換不到座標（不寫入） */
  group: 'located' | 'estimated' | 'manual';
  located: NationalLocated | null;
  estimate: NationalEstimate | null;
  /** 伺服器會判的區（區界判斷）；manual 是 null */
  serverDistrict: string | null;
  /** 為什麼要手動（manual 才有） */
  reason: string | null;
}

/**
 * 一串門牌只留第一個（「7號、9號」→「7號」）；門牌範圍不動：「永平路1號至187號、2號至194號」（新北市市場處的
 * 夜市營業範圍）原本會被當成「187號、2號」兩個門牌，縮成「1號至187號至194號」，地址變成錯的。
 * 前面接「至」或數字（範圍的結尾、數字的中間）、後面接「至」（下一段範圍的開頭）的都不算一串門牌。
 */
const DOORPLATE_LIST_RE = /(?<![至\d])(\d+(?:之\d+)?號)(?:[、,，]\d+(?:之\d+)?號(?!至))+/;

/** 輸出用的地址：補縣市與區、去掉里鄰；多個門牌只留第一個（DOORPLATE_LIST_RE） */
export function outputAddress(v: NationalVenue, located: NationalLocated | null, ctx: CountyContext): string {
  const raw = located?.address ?? v.addresses[0] ?? '';
  const first = raw.split(/\r?\n/)[0] ?? '';
  const single = first.replace(DOORPLATE_LIST_RE, '$1');
  return cleanAddress(single, located?.district ?? v.district, ctx.region);
}

/**
 * 依座標判斷伺服器會放的區，再決定每個場地放哪個資料夾。
 * 伺服器的區和資料上的區不同時照伺服器的（時段 CSV 用伺服器的區找場地），審核紀錄列出來。
 * refs：換座標用了什麼（要手動的原因寫「對不到門牌」還是「對不到公廁資料」；沒有門牌檔的縣市用公廁資料）
 */
export function classifyOutcomes(
  venues: readonly NationalVenue[],
  locate: (v: NationalVenue) => NationalLocated | null,
  estimate: (v: NationalVenue) => NationalEstimate | null,
  boundaries: readonly DistrictBoundary[],
  ctx: CountyContext,
  refs: { doorplate: boolean; toilets: boolean } = { doorplate: true, toilets: false },
): NationalOutcome[] {
  const refText = [refs.doorplate ? '門牌' : '', refs.toilets ? '公廁資料' : ''].filter(Boolean).join('或') || '門牌';
  const nameOf = (code: string | null) => ctx.districts.find((d) => d.code === code)?.name ?? null;
  return venues.map((venue) => {
    const located = locate(venue);
    if (located) {
      const serverDistrict = nameOf(districtAt(boundaries, located));
      if (!serverDistrict) {
        return { venue, group: 'manual', located, estimate: null, serverDistrict: null, reason: '座標不在本縣市的區界內' };
      }
      return { venue, group: 'located', located, estimate: null, serverDistrict, reason: null };
    }
    const e = estimate(venue);
    if (e) {
      const serverDistrict = nameOf(districtAt(boundaries, e));
      if (serverDistrict) return { venue, group: 'estimated', located: null, estimate: e, serverDistrict, reason: null };
      // 估得出來、但落在區界外（公廁座標登錯：澎湖赤崁的三間公廁有一間在 5 公里外，平均落在海上）：
      // 照實寫原因，不要寫成「對不到」
      return { venue, group: 'manual', located: null, estimate: null, serverDistrict: null, reason: '估計位置不在本縣市的區界內' };
    }
    const reason = !venue.district
      ? `資料沒寫區，地址也對不到${refText}`
      : venue.addresses.length === 0
        ? refs.toilets
          ? '沒有地址，名稱也對不到公廁資料'
          : '沒有地址'
        : `地址對不到${refText}，也估不出位置`;
    return { venue, group: 'manual', located: null, estimate: null, serverDistrict: null, reason };
  });
}

/** 檔名：資料來源的標題（寫入包、稽核紀錄看到的就是這個）；檔名不能用的字換掉 */
export function fileNameOf(title: string): string {
  return `${title.replace(/[\\/:*?"<>|]/g, '－')}.csv`;
}

/**
 * 輸出的 CSV：每個資料來源一份場地檔＋一份時段檔（一份 CSV＝一個資料來源）。
 * 時段 CSV 的「行政區」寫「縣市＋區」：各縣市都有「第一公有市場」「中正區」，只寫區名會找錯縣市。
 * 不同的來源檔名一定不同（標題不同）；同一個標題卻是不同來源的，是讀法寫錯，直接停下來。
 */
export function buildNationalFiles(outcomes: readonly NationalOutcome[], ctx: CountyContext): NationalFile[] {
  const files = new Map<string, NationalFile>();
  const fileFor = (folder: string, source: SourceInfo, header: readonly string[]) => {
    const fileName = fileNameOf(source.title);
    const k = `${folder}/${fileName}`;
    let f = files.get(k);
    if (!f) {
      f = { folder, fileName, source, rows: [[...header]] };
      files.set(k, f);
    } else if (f.source.url !== source.url || f.source.publisher !== source.publisher || f.source.kind !== source.kind) {
      throw new Error(`兩個不同的資料來源用了同一個標題「${source.title}」（${f.source.url}、${source.url}）`);
    }
    return f;
  };
  for (const o of outcomes) {
    const v = o.venue;
    if (o.group === 'manual' || !o.serverDistrict) continue;
    const address = outputAddress(v, o.located, ctx);
    if (o.group === 'located' && o.located) {
      fileFor(NATIONAL_FOLDERS.located, v.source, VENUE_CSV_HEADER).rows.push([
        v.name,
        v.kind,
        v.legal,
        address,
        '',
        v.phone ?? '',
        coordText(o.located.lng),
        coordText(o.located.lat),
        v.aliases.join('、'),
        '',
        '',
      ]);
    } else if (o.group === 'estimated' && o.estimate) {
      fileFor(NATIONAL_FOLDERS.estimated, v.source, ESTIMATED_VENUE_CSV_HEADER).rows.push([
        v.name,
        v.kind,
        v.legal,
        outputAddress({ ...v, addresses: [o.estimate.address], district: o.estimate.district ?? v.district }, null, ctx),
        '',
        v.phone ?? '',
        coordText(o.estimate.lng),
        coordText(o.estimate.lat),
        String(o.estimate.errorM),
        v.aliases.join('、'),
        '',
        '',
      ]);
    }
    if (v.sessions.length > 0 && v.sessionSource) {
      const folder = o.group === 'located' ? NATIONAL_FOLDERS.locatedSessions : NATIONAL_FOLDERS.estimatedSessions;
      // 時段 CSV 的來源是時段出自的那一份（可能和場地的來源不同：場地出自市府清冊、時段出自經濟部清單）
      const f = fileFor(folder, v.sessionSource, SESSION_CSV_HEADER);
      for (const s of v.sessions) {
        f.rows.push(['', v.name, `${ctx.name}${o.serverDistrict}`, s.sessionType, s.recurrence, s.opensAt, s.closesAt, s.note]);
      }
    }
  }
  return [...files.values()].sort((a, b) => a.folder.localeCompare(b.folder) || a.fileName.localeCompare(b.fileName));
}

/** 區名欄（「萬華」「萬華區」「臺北市萬華區」）→ 區名 */
export function districtOf(raw: string, ctx: CountyContext): string | null {
  return raw.trim() ? parseDistrict(raw, ctx.region) : null;
}

/**
 * 座標落在指定區的 bbox 裡（資料集的座標先用這個粗篩；精確的區由 districtAt 判斷）。
 * 邊界外留 0.005 度（約 500 公尺），和伺服器的緩衝一致。
 */
export function inDistrictBox(ctx: CountyContext, district: string, p: LngLat): boolean {
  const d = ctx.districts.find((x) => x.name === district);
  if (!d) return false;
  const pad = 0.005;
  return p.lng >= d.bbox[0] - pad && p.lng <= d.bbox[2] + pad && p.lat >= d.bbox[1] - pad && p.lat <= d.bbox[3] + pad;
}

// ---------------------------------------------------------------------------
// 寫入前的檢查（build-national.gen.ts 與測試共用）
// ---------------------------------------------------------------------------

/** 伺服器判斷「疑似重複」的距離（admin_import_apply：確切位置 150 公尺、估計位置 3 公里內同名就不新增） */
export const DUPLICATE_WITHIN_M = { located: 150, estimated: 3000 } as const;

/**
 * 會被伺服器當成重複、不新增的場地（寫入時才失敗太晚：時段也會跟著對不到場地）。
 * 伺服器的規則：同一區同名（venues_district_name_uidx，名稱用 normalize_zh 比），或同名、距離在
 * 150 公尺內（估計位置 3 公里內）。名稱用 App 的 normalizeZh（和資料庫的 normalize_zh 同一套規則，有共用測試）。
 */
export function duplicateProblems(outcomes: readonly NationalOutcome[]): string[] {
  const placed = outcomes
    .filter((o) => o.group !== 'manual' && o.serverDistrict)
    .map((o) => ({
      o,
      key: normalizeZh(o.venue.name),
      at: (o.located ?? o.estimate) as LngLat,
      estimated: o.group === 'estimated',
    }));
  const out: string[] = [];
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      const a = placed[i];
      const b = placed[j];
      if (!a || !b || a.key !== b.key) continue;
      const d = distanceM(a.at, b.at);
      const limit = a.estimated || b.estimated ? DUPLICATE_WITHIN_M.estimated : DUPLICATE_WITHIN_M.located;
      if (a.o.serverDistrict === b.o.serverDistrict) {
        out.push(`「${a.o.venue.name}」在${a.o.serverDistrict}有兩個（${a.o.venue.id}、${b.o.venue.id}），伺服器只會收第一個`);
      } else if (d <= limit) {
        out.push(`「${a.o.venue.name}」兩個同名場地相距 ${Math.round(d)} 公尺（${a.o.venue.id}、${b.o.venue.id}），伺服器會當成重複`);
      }
    }
  }
  return out;
}

const VENUE_FOLDERS: ReadonlySet<string> = new Set([NATIONAL_FOLDERS.located, NATIONAL_FOLDERS.estimated]);

/**
 * 輸出的 CSV 用 App 自己的匯入檢查（解碼、欄位、每一列）與資料來源檢查驗一次；回傳問題（白話）。
 * 和寫入包產生器、App 的匯入畫面是同一套：這裡過了，寫入包才會過。
 * 也檢查資料夾放對：1 場地不能有估計位置、3 估計位置的場地每列都要是估計位置。
 */
export function checkNationalFiles(files: readonly NationalFile[], today: string): string[] {
  const out: string[] = [];
  for (const f of files) {
    const where = `${f.folder}/${f.fileName}`;
    const source = validateImportSource({ ...f.source });
    if (!source.ok) out.push(`${where}：資料來源不對（${Object.values(source.errors).join(' ')}）`);
    const decoded = decodeCsvBytes(new TextEncoder().encode(toCsvFile(f.rows)));
    if (!decoded.ok) {
      out.push(`${where}：App 讀不了（${decoded.message}）`);
      continue;
    }
    const dataRows = f.rows.length - 1;
    if (VENUE_FOLDERS.has(f.folder)) {
      const r = prepareVenueImport(decoded.text);
      if (!r.ok) {
        out.push(`${where}：${r.message}`);
        continue;
      }
      for (const i of r.plan.issues) out.push(`${where} 第 ${i.rowNo} 列「${i.name}」：${i.message}`);
      if (r.plan.rows.length !== dataRows) out.push(`${where}：${dataRows} 列只有 ${r.plan.rows.length} 列能匯入`);
      if (r.plan.coarseRows > 0) {
        const decimals = (t: string | undefined) => (t ?? '').split('.')[1]?.length ?? 0;
        const names = f.rows.slice(1).filter((row) => decimals(row[6]) < 4 || decimals(row[7]) < 4).map((row) => row[0]);
        out.push(`${where}：${r.plan.coarseRows} 列座標不夠精確（${names.join('、')}）`);
      }
      const wantEstimated = f.folder === NATIONAL_FOLDERS.estimated ? r.plan.rows.length : 0;
      if (r.plan.estimatedRows !== wantEstimated) {
        out.push(`${where}：估計位置 ${r.plan.estimatedRows} 列，應該是 ${wantEstimated} 列`);
      }
    } else {
      const r = prepareSessionImport(decoded.text, today);
      if (!r.ok) {
        out.push(`${where}：${r.message}`);
        continue;
      }
      for (const i of r.plan.issues) out.push(`${where} 第 ${i.rowNo} 列「${i.name}」：${i.message}`);
      if (r.plan.rows.length !== dataRows) out.push(`${where}：${dataRows} 列只有 ${r.plan.rows.length} 列能匯入`);
    }
  }
  return out;
}
