/**
 * 搜尋找不到時多說的話（APP_SPEC §4.6）：
 * - 大家常找、App 沒有收錄的地方（師大夜市、一中街、墾丁大街…）：說明為什麼（constants/unlistedPlaces）。
 * - 「…老街」「…商圈」：說明 App 收的是哪一種地方。
 * - 關鍵字開頭認得出是哪個縣市、鄉鎮市區（「平鎮夜市」「深坑老街」）：帶去看那裡有哪些場地。
 *
 * 只在三組都確定沒有結果時用（搜尋頁判斷）。
 */
import { SHOP_STREET_REASON, UNLISTED_PLACES, type UnlistedPlace } from '@/constants/unlistedPlaces';
import { normalizeZh } from '@/lib/normalizeZh';
import { districtShortName, type SearchPlaces } from '@/lib/venueSearch';

export interface NotFoundPlace {
  kind: 'county' | 'district';
  code: string;
}

export interface NotFoundHelp {
  /** 為什麼沒有收錄；null＝不知道，畫面維持原本的建議 */
  reason: string | null;
  /** 帶去看那裡有哪些場地；null＝認不出來，或同名的不只一個 */
  place: NotFoundPlace | null;
}

const SHOP_STREET = /(老街|商圈|徒步區)$/;
/** 區名後面緊接這些字：整個是路名，不是區名（「中正路」「大同街」；venueSearch 同一條規則） */
const ROAD_REST = /^(路|街|巷|弄|大道)/;

interface PlacePrefix extends NotFoundPlace {
  /** 已正規化的寫法：縣市名、區名（全名與簡稱）、縣市名＋區名 */
  key: string;
}

function placePrefixes(places: SearchPlaces): PlacePrefix[] {
  const out: PlacePrefix[] = [];
  const countyKeys = new Map<string, string[]>();
  for (const c of places.counties) {
    const keys = c.names.map(normalizeZh).filter((k) => k !== '');
    countyKeys.set(c.code, keys);
    for (const key of keys) out.push({ kind: 'county', code: c.code, key });
  }
  for (const d of places.districts) {
    for (const name of [d.name, districtShortName(d.name)]) {
      if (!name) continue;
      const own = normalizeZh(name);
      out.push({ kind: 'district', code: d.code, key: own });
      for (const ck of countyKeys.get(d.countyCode) ?? []) out.push({ kind: 'district', code: d.code, key: ck + own });
    }
  }
  return out;
}

/** 開頭最長的那個地名；同樣長的不只一個（「信義」臺北、基隆、南投都有）就不猜 */
function placeAtStart(needle: string, prefixes: readonly PlacePrefix[]): NotFoundPlace | null {
  let best: PlacePrefix[] = [];
  for (const p of prefixes) {
    if (!needle.startsWith(p.key) || ROAD_REST.test(needle.slice(p.key.length))) continue;
    const length = best[0]?.key.length ?? 0;
    if (p.key.length > length) best = [p];
    else if (p.key.length === length) best.push(p);
  }
  // 「花蓮」「臺東」同時是縣和市的簡稱：帶去整個縣市
  const counties = best.filter((p) => p.kind === 'county');
  const codes = new Set((counties.length > 0 ? counties : best).map((p) => p.code));
  const only = codes.size === 1 ? (counties[0] ?? best[0]) : undefined;
  return only ? { kind: only.kind, code: only.code } : null;
}

/** 清單裡的地方：名稱一樣，或前面多打了它所在的縣市、區名（「臺中一中街」「恆春墾丁大街」） */
function unlistedPlace(needle: string, prefixes: readonly PlacePrefix[]): UnlistedPlace | null {
  for (const p of UNLISTED_PLACES) {
    for (const name of p.names) {
      const key = normalizeZh(name);
      if (needle === key) return p;
      if (!needle.endsWith(key)) continue;
      const before = needle.slice(0, needle.length - key.length);
      const at = (x: PlacePrefix) => x.key === before && (x.code === p.districtCode || x.code === p.districtCode.slice(0, 5));
      if (prefixes.some(at)) return p;
    }
  }
  return null;
}

export function searchNotFoundHelp(query: string, places: SearchPlaces): NotFoundHelp {
  const needle = normalizeZh(query);
  if (!needle) return { reason: null, place: null };
  const prefixes = placePrefixes(places);
  const known = unlistedPlace(needle, prefixes);
  if (known) return { reason: known.reason, place: { kind: 'district', code: known.districtCode } };
  return { reason: SHOP_STREET.test(needle) ? SHOP_STREET_REASON : null, place: placeAtStart(needle, prefixes) };
}
