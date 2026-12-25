/**
 * 場地搜尋（示意資料模式）：與 DB public.search_venues 同一套比對與排序（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的
 * 篩選邏輯」；migration 20261211000004、20261213000001、20261225000003）。
 *
 * 關鍵字先換成每一種路名數字的寫法（延平北路三段＝延平北路3段；roadNumberForms），任一種符合就算。
 *
 * rank（前端；DB 的 rank 減 1，見 supabaseMappers.mapVenueSearchRow）：
 *   0 名稱或別名完全符合、1 名稱開頭、2 名稱／別名／地址包含整個關鍵字；
 *   3 拆解比對：名稱照官方清冊寫（「水仙宮公有零售市場」「六合二路攤販臨時集中場」「廟口」），攤販打的是平常的叫法
 *     （「水仙宮市場」「六合夜市」「基隆廟口」），0–2 都不符合時再看兩種拆法：
 *     a. 開頭是縣市名（全名、簡稱、全名去掉「市／縣」、舊名）、區名（全名；≥ 3 字且結尾是區鄉鎮市時，去掉最後一字的
 *        簡稱）或縣市名＋區名：剩下的字（至少 2 個字）只在那個縣市／區找名稱、別名、地址（ending null）。
 *        「新竹」「嘉義」同時是兩個縣市（市、縣）的開頭，兩個都找（countyStem）。
 *     b. 結尾是「夜市」「市場」「市集」「花市」「玉市」「漁市」（ENDINGS）：前面的字（官方名稱常夾著的「公有」「假日」
 *        「農民」這類不計）在那一類場地的名稱或別名裡。前面的字至少 2 個字（「東夜市」不會列出所有名稱有「東」的
 *        夜市），只比名稱與別名、不比地址（「中山夜市」不該列出開在中山路的夜市）；
 *        跟 a 一起用時可以只剩「夜市」「市場」（weak）。
 *   4 只是「那個縣市／區所有的夜市、市場或市集」（weak；「新化市場」裡新化區其他的市場），或名稱有那幾個字、但沒寫
 *     「市場／市集」的市集場地（「智光黃昏市場」→智光黃昏攤集區）：可能是，排在確定的後面。
 * 排序：rank → 縣市排序 → 名稱字數 → 名稱（字碼順序）→ id，最多 limit 筆（預設 20）。
 *   DB 的名稱比較也用字碼順序（collate "C"，migration 20261211000004 起），兩邊的順序相同。
 *
 * 不做的：「瑞豐夜市」不會找到「瑞豐市場」（市場類、不是夜市類：沒有官方資料說是同一處）——要有官方依據才加別名；
 *   「…夜市」也不對到市集場地（很多攤集區是早市，會誤導）。
 * 共用案例：src/lib/__tests__/fixtures/search_cases.json（jest：searchShared.test.ts；SQL：supabase/tests/22_search_shared.sql）。
 */
import { normalizeZh } from '@/lib/normalizeZh';
import { roadNumberForms } from '@/lib/roadNumberForms';
import { clampSearchQuery } from '@/lib/searchQuery';
import { compareCodePoints } from '@/lib/stallSearch';
import type { SearchResult } from '@/types/domain';

/** 縣市（names：全名、簡稱、全名去掉「市／縣」（countyStem）、舊名；原始字串，這裡才正規化） */
export interface SearchCounty {
  code: string;
  names: readonly string[];
  /** 縣市排序（counties.sort_order；地圖資產的 sort） */
  sort: number;
}

/** 鄉鎮市區（name：官方全名；簡稱由 districtShortName 算） */
export interface SearchDistrict {
  code: string;
  countyCode: string;
  name: string;
}

export interface SearchPlaces {
  counties: readonly SearchCounty[];
  districts: readonly SearchDistrict[];
}

export interface DecomposeTerm {
  /** 只在這個縣市／區找；null＝全國 */
  countyCode: string | null;
  districtCode: string | null;
  /** 結尾的兩個字（ENDINGS）；null＝沒有拆結尾，名稱、別名、地址包含 stem 就算 */
  ending: string | null;
  /** 要找的字（已正規化）；weak 時是空字串 */
  stem: string;
  /** true＝前面沒字，只是那個縣市／區所有的夜市、市場或市集（rank 4） */
  weak: boolean;
}

export interface SearchableVenue {
  id: string;
  name: string;
  aliases: readonly string[];
  address: string | null;
  /** 場地類型（DB venue_kind） */
  venueKind: string;
  /** 只有 published 會出現在結果裡（與 search_venues 相同） */
  status: string;
  countyCode: string;
  districtCode: string;
  countyName: string;
  districtName: string;
  lng: number | null;
  lat: number | null;
  isDemo: boolean;
}

interface Ending {
  /** 這一類的場地類型：名稱沒寫那兩個字也算 */
  kinds: ReadonlySet<string>;
  /** 市集場地（攤集區、攤販集中場、漁港直銷中心）名稱有前面的字也算「可能是」（rank 4） */
  fairToo: boolean;
  /** 前面的字與名稱裡不計的字：官方名稱常夾著，攤販不會打 */
  ignored: RegExp;
}

const FAIR_ENDING: Ending = {
  kinds: new Set(),
  fairToo: true,
  ignored: /假日|週末|周末|觀光|創意|文創|農夫|農民|小農|有機/g,
};
/** 拆解比對的結尾（與 search_venues 的 endings 相同） */
const ENDINGS: ReadonlyMap<string, Ending> = new Map([
  ['夜市', { kinds: new Set(['night_market']), fairToo: false, ignored: /觀光/g }],
  ['市場', { kinds: new Set(['public_market', 'private_market']), fairToo: true, ignored: /公有|民有|零售/g }],
  ['市集', FAIR_ENDING],
  ['花市', FAIR_ENDING],
  ['玉市', FAIR_ENDING],
  ['漁市', FAIR_ENDING],
]);
const FAIR_KIND = 'fair_ground';
const DISTRICT_SUFFIXES: ReadonlySet<string> = new Set(['區', '鄉', '鎮', '市']);
const COUNTY_SUFFIXES: ReadonlySet<string> = new Set(['市', '縣']);

/** 字數（code point；與 SQL 的 char_length 相同，罕用字不會算成 2 個字） */
function charLength(s: string): number {
  return Array.from(s).length;
}

/** 區名的簡稱：≥ 3 字、結尾是區鄉鎮市 → 去掉最後一字（新莊區→新莊、臺東市→臺東）；東區、中區這種 2 字的沒有簡稱 */
export function districtShortName(name: string): string | null {
  const chars = Array.from(name);
  const last = chars[chars.length - 1];
  if (chars.length >= 3 && last !== undefined && DISTRICT_SUFFIXES.has(last)) return chars.slice(0, -1).join('');
  return null;
}

/**
 * 縣市全名去掉最後的「市／縣」（≥ 3 字才去）：新竹市、新竹縣→新竹，嘉義市、嘉義縣→嘉義，連江縣→連江。
 * 為什麼：這幾個縣市的簡稱就是全名（連江縣的簡稱是馬祖），攤販打「新竹竹蓮市場」「嘉義文化路夜市」時拆不開、0 筆。
 * 只拿官方全名算、不拿舊名：臺北縣（新北市的舊名）去字會變成「臺北」，「台北…」就會被誤拆到新北市。
 * 其他縣市去字後就是原本的簡稱（臺北市→臺北＝台北），不會多出新的拆法。DB 端同一條規則在 search_venues。
 */
export function countyStem(name: string): string | null {
  const chars = Array.from(name);
  const last = chars[chars.length - 1];
  if (chars.length >= 3 && last !== undefined && COUNTY_SUFFIXES.has(last)) return chars.slice(0, -1).join('');
  return null;
}

interface Scope {
  countyCode: string | null;
  districtCode: string | null;
  rest: string;
  scoped: boolean;
}

/** 關鍵字（已正規化）的拆法；沒有可拆的就是空陣列 */
export function decomposeQuery(needle: string, places: SearchPlaces): DecomposeTerm[] {
  if (!needle) return [];
  // 開頭的縣市名；countyCode null 的那一列＝沒有縣市名（區名直接開頭）
  const countyPrefixes: { countyCode: string | null; pn: string }[] = [{ countyCode: null, pn: '' }];
  for (const c of places.counties) {
    for (const nm of c.names) {
      const pn = normalizeZh(nm);
      if (pn && needle.startsWith(pn)) countyPrefixes.push({ countyCode: c.code, pn });
    }
  }
  const prefixes: { countyCode: string; districtCode: string | null; pn: string }[] = [];
  for (const cp of countyPrefixes) {
    if (cp.countyCode !== null) prefixes.push({ countyCode: cp.countyCode, districtCode: null, pn: cp.pn });
    for (const d of places.districts) {
      if (cp.countyCode !== null && d.countyCode !== cp.countyCode) continue;
      for (const nm of [d.name, districtShortName(d.name)]) {
        if (nm) prefixes.push({ countyCode: d.countyCode, districtCode: d.code, pn: cp.pn + normalizeZh(nm) });
      }
    }
  }

  const needleLength = charLength(needle);
  const scopes: Scope[] = [{ countyCode: null, districtCode: null, rest: needle, scoped: false }];
  const seen = new Set<string>();
  for (const p of prefixes) {
    // 剩下至少 2 個字（「基隆廟」不拆）
    if (needleLength < charLength(p.pn) + 2 || !needle.startsWith(p.pn)) continue;
    const rest = needle.slice(p.pn.length);
    const key = `${p.countyCode}|${p.districtCode ?? ''}|${rest}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scopes.push({ countyCode: p.countyCode, districtCode: p.districtCode, rest, scoped: true });
  }

  const terms: DecomposeTerm[] = [];
  for (const s of scopes) {
    const at = { countyCode: s.countyCode, districtCode: s.districtCode };
    // 剩下的只有「夜市」「市場」時不用：交給下面的「那裡所有的夜市／市場」（weak）
    if (s.scoped && s.rest !== '夜市' && s.rest !== '市場') terms.push({ ...at, ending: null, stem: s.rest, weak: false });
    const word = s.rest.slice(-2);
    const ending = ENDINGS.get(word);
    if (!ending) continue;
    const stem = s.rest.slice(0, -2).replace(ending.ignored, '');
    if (charLength(stem) >= 2 || (s.scoped && stem === '')) terms.push({ ...at, ending: word, stem, weak: stem === '' });
  }
  return terms;
}

type DecomposeTarget = Pick<SearchableVenue, 'name' | 'aliases' | 'address' | 'venueKind' | 'countyCode' | 'districtCode'>;

/**
 * 場地符合拆解比對的 rank：3（有那幾個字、也確定是那一類）、4（只是那裡的夜市、市場或市集，或名稱沒寫市場／市集的
 * 攤集區）；都不符合 → -1
 */
export function decomposeRank(v: DecomposeTarget, terms: readonly DecomposeTerm[]): number {
  let best = -1;
  let names: string | null = null;
  for (const t of terms) {
    if (t.countyCode !== null && t.countyCode !== v.countyCode) continue;
    if (t.districtCode !== null && t.districtCode !== v.districtCode) continue;
    let hit: boolean;
    // sure：名稱或別名寫著那兩個字，或類型就是那一類
    let sure = true;
    const ending = t.ending === null ? undefined : ENDINGS.get(t.ending);
    if (t.ending === null || !ending) {
      hit = [v.name, ...v.aliases, v.address].some((s) => normalizeZh(s).includes(t.stem));
    } else {
      // 名稱＋別名（不含地址），以「|」分開：要找的字不會有「|」（normalizeZh 會去掉），不會跨兩個名稱比對成功
      names ??= [v.name, ...v.aliases].map(normalizeZh).join('|');
      sure = ending.kinds.has(v.venueKind) || names.includes(t.ending);
      const maybe = ending.fairToo && !t.weak && v.venueKind === FAIR_KIND;
      hit = (sure || maybe) && names.replace(ending.ignored, '').includes(t.stem);
    }
    if (!hit) continue;
    const r = t.weak || !sure ? 4 : 3;
    if (best < 0 || r < best) best = r;
  }
  return best;
}

/** 搜尋排序等級：0 完全符合、1 名稱開頭、2 包含（名稱、別名、地址）、-1 不符合（forms 已正規化，任一種寫法符合就算） */
function directRank(v: DecomposeTarget, forms: readonly string[]): number {
  const name = normalizeZh(v.name);
  const aliases = v.aliases.map(normalizeZh);
  if (forms.some((f) => name === f || aliases.includes(f))) return 0;
  if (forms.some((f) => name.startsWith(f))) return 1;
  // 別名開頭不算 1（與 DB 相同：別名只有完全符合與包含）
  const all = [name, ...aliases, normalizeZh(v.address)];
  if (forms.some((f) => all.some((s) => s.includes(f)))) return 2;
  return -1;
}

export interface VenueSearchOptions {
  countyCode?: string | null;
  limit?: number;
}

/** 示意資料模式的 search_venues：比對、拆解、排序（見檔頭） */
export function searchVenuesLocal(
  venues: readonly SearchableVenue[],
  q: string,
  places: SearchPlaces,
  opts?: VenueSearchOptions,
): SearchResult[] {
  // 與 Supabase 版相同：去空白並截到 100 字再比對
  const needle = normalizeZh(clampSearchQuery(q));
  if (!needle) return [];
  const forms = roadNumberForms(needle);
  const terms = forms.flatMap((f) => decomposeQuery(f, places));
  const countySort = new Map(places.counties.map((c) => [c.code, c.sort]));
  const hits: { v: SearchableVenue; rank: number; sort: number; length: number }[] = [];
  for (const v of venues) {
    if (v.status !== 'published') continue;
    if (opts?.countyCode && v.countyCode !== opts.countyCode) continue;
    let rank = directRank(v, forms);
    if (rank < 0) rank = decomposeRank(v, terms);
    if (rank < 0) continue;
    hits.push({ v, rank, sort: countySort.get(v.countyCode) ?? 999, length: charLength(v.name) });
  }
  return hits
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.sort - b.sort ||
        a.length - b.length ||
        compareCodePoints(a.v.name, b.v.name) ||
        compareCodePoints(a.v.id, b.v.id),
    )
    .slice(0, opts?.limit ?? 20)
    .map(({ v, rank }) => ({
      kind: 'venue' as const,
      id: v.id,
      title: v.name,
      subtitle: `${v.countyName}${v.districtName}`,
      lng: v.lng,
      lat: v.lat,
      rank,
      isDemo: v.isDemo,
    }));
}
