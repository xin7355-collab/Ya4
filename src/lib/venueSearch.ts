/**
 * 場地搜尋（示意資料模式）：與 DB public.search_venues 同一套比對與排序（APP_SPEC §3.4「Mock 必須實作與 SQL 相同的
 * 篩選邏輯」；migration 20261211000004、20261213000001、20261225000003、20261226000002、20261226000008）。
 *
 * 關鍵字先換成每一種路名數字的寫法（延平北路三段＝延平北路3段；roadNumberForms），任一種符合就算。
 *
 * rank（前端；DB 的 rank 減 1，見 supabaseMappers.mapVenueSearchRow）：
 *   0 名稱或別名完全符合、1 名稱開頭、2 名稱／別名／地址包含整個關鍵字；
 *   3 拆解比對：名稱照官方清冊寫（「水仙宮公有零售市場」「六合二路攤販臨時集中場」「廟口」），攤販打的是平常的叫法
 *     （「水仙宮市場」「六合夜市」「基隆廟口」），0–2 都不符合時再看兩種拆法：
 *     a. 開頭是縣市名（全名、簡稱、全名去掉「市／縣」、舊名）、區名（全名；≥ 3 字且結尾是區鄉鎮市時，去掉最後一字的
 *        簡稱）或縣市名＋區名：剩下的字（至少 2 個字）只在那個縣市／區找名稱、別名、地址（ending null）。
 *        「新竹」「嘉義」同時是兩個縣市（市、縣）的開頭，兩個都找（countyStem）。後面緊接「路」「街」的是路名，不拆。
 *     b. 結尾是「夜市」「早市」「黃昏市場」「市場」「市集」「攤販集中場」「直銷中心」…（ENDINGS）：前面的字（官方名稱
 *        常夾著的「公有」「假日」「農民」這類不計）在那一類場地的名稱或別名裡。夜市、早市、黃昏市場是營業時段
 *        （名稱多半只寫「市場」），有那種時段的場地也算。前面的字至少 2 個字（「東夜市」不會列出所有名稱有「東」的
 *        夜市），只比名稱與別名、不比地址（「中山夜市」不該列出開在中山路的夜市）；
 *        跟 a 一起用時可以只剩「夜市」「早市」「市場」（weak）。
 *   4 只是「那個縣市／區所有的夜市、早市、市場或市集」（weak；「新化市場」裡新化區其他的市場），或名稱有那幾個字、
 *     但不確定是那一類（「智光市場」→智光黃昏攤集區；打「…早市」時還不知道是早市還是黃昏的市場）：排在確定的後面。
 * 排序：營業中的在前面 → rank → 縣市排序 → 名稱字數 → 名稱（字碼順序）→ id，最多 limit 筆（預設 20）。
 *   DB 的名稱比較也用字碼順序（collate "C"，migration 20261211000004 起），兩邊的順序相同。
 *
 * 暫停營業、已歇業（includeClosed，DB 的 p_include_closed）：打得出名字才列，一律排在全部營業中的後面，結果帶 status
 *   讓畫面標「暫停營業」「已歇業」。只打縣市或區名＋「夜市」「市場」（weak）是在找那裡能去的，不列。
 *   草稿、已合併的一律不列。
 *
 * 拆解比對時，名稱裡的「集中區」「市場」先隔開（splitWords）：前後兩個詞連在一起會湊出別的地名——
 *   「…攤販集中區」裡有「中區」、「大新市場」裡有「新市」，「中區市場」「新市市場」會先列出外地的場地。
 *
 * 不做的：「瑞豐夜市」不會找到「瑞豐市場」（市場類、不是夜市類：沒有官方資料說是同一處）——要有官方依據才加別名；
 *   「…夜市」也不對到市集場地（很多攤集區是早市，會誤導）。
 * 共用案例：src/lib/__tests__/fixtures/search_cases.json（jest：searchShared.test.ts；SQL：supabase/tests/22_search_shared.sql）。
 */
import { normalizeZh } from '@/lib/normalizeZh';
import { roadNumberForms } from '@/lib/roadNumberForms';
import { clampSearchQuery } from '@/lib/searchQuery';
import { compareCodePoints } from '@/lib/stallSearch';
import { closedStatusOf } from '@/lib/venueStatus';
import type { SearchResult, VenueStatus, VenueStatusInfo } from '@/types/domain';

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
  /** 結尾是哪一種叫法（ENDINGS 的鍵）；null＝沒有拆結尾，名稱、別名、地址包含 stem 就算 */
  ending: string | null;
  /** 要找的字（已正規化）；weak 時是空字串 */
  stem: string;
  /** true＝前面沒字，只是那個縣市／區所有的夜市、早市、市場或市集（rank 4） */
  weak: boolean;
}

/** 招商、截止日、場地說明只是帶到結果裡給畫面寫，不影響比對與排序 */
export interface SearchableVenue extends Partial<Omit<VenueStatusInfo, 'status'>> {
  id: string;
  name: string;
  aliases: readonly string[];
  address: string | null;
  /** 場地類型（DB venue_kind） */
  venueKind: string;
  /** 還沒結束的營業時段類型（DB session_type；與 VenueCard.sessionTypes 相同）；空的＝還沒有營業時間資料 */
  sessionTypes: readonly string[];
  /** 只有營業中的會出現在結果裡；要連暫停營業、已歇業的也列時用 includeClosed（與 search_venues 相同） */
  status: VenueStatus;
  countyCode: string;
  districtCode: string;
  countyName: string;
  districtName: string;
  lng: number | null;
  lat: number | null;
  isDemo: boolean;
}

interface Ending {
  /** 關鍵字的結尾：去掉它，剩下的就是前面的字（不加 g：test 會記住上次比到哪裡） */
  tail: RegExp;
  /** 名稱或別名寫著這個：確定是這一類 */
  word: RegExp;
  /** 這一類的場地類型：名稱沒寫也確定是 */
  kinds: ReadonlySet<string>;
  /** 有這種還沒結束的營業時段：名稱沒寫也確定是（null＝這種叫法和時段無關） */
  session: string | null;
  /** 這些類型的場地，名稱有前面的字就算「可能是」（rank 4） */
  maybe: ReadonlySet<string>;
  /** 前面的字與名稱裡不計的字：官方名稱常夾著，攤販不會打 */
  ignored: RegExp;
}

const NONE: ReadonlySet<string> = new Set();
const MARKET: ReadonlySet<string> = new Set(['public_market', 'private_market']);
const FAIR: ReadonlySet<string> = new Set(['fair_ground']);
const MARKET_OR_FAIR: ReadonlySet<string> = new Set([...MARKET, ...FAIR]);
const MARKET_IGNORED = /公有|民有|零售/g;
const FAIR_IGNORED = /假日|週末|周末|觀光|創意|文創|農夫|農民|小農|有機/g;
const fairEnding = (tail: RegExp, word: RegExp): Ending => ({
  tail,
  word,
  kinds: NONE,
  session: null,
  maybe: FAIR,
  ignored: FAIR_IGNORED,
});

/**
 * 拆解比對的結尾：一列是一種平常的叫法（與 search_venues 的 endings 相同，欄位的意思見 Ending）。
 * 一個關鍵字可以同時符合兩列（「智光黃昏市場」：黃昏市場、市場），取最好的一級。
 */
const ENDINGS: ReadonlyMap<string, Ending> = new Map([
  ['夜市', { tail: /夜市$/, word: /夜市/, kinds: new Set(['night_market']), session: 'night_market', maybe: NONE, ignored: /觀光/g }],
  ['早市', { tail: /早市$/, word: /早市/, kinds: NONE, session: 'morning_market', maybe: MARKET_OR_FAIR, ignored: MARKET_IGNORED }],
  [
    '黃昏市場',
    { tail: /黃昏市場$/, word: /黃昏/, kinds: NONE, session: 'evening_market', maybe: MARKET_OR_FAIR, ignored: MARKET_IGNORED },
  ],
  ['市場', { tail: /市場$/, word: /市場/, kinds: MARKET, session: null, maybe: FAIR, ignored: MARKET_IGNORED }],
  [
    '菜市場',
    { tail: /菜市[場仔]?$|傳統市場$/, word: /市場/, kinds: MARKET, session: null, maybe: FAIR, ignored: /公有|民有|零售|傳統/g },
  ],
  ['市集', fairEnding(/市集$/, /市集/)],
  ['花市', fairEnding(/花市$/, /花市/)],
  ['玉市', fairEnding(/玉市$/, /玉市/)],
  ['漁市', fairEnding(/漁市$/, /漁市/)],
  [
    // 攤販集中場、攤販臨時集中場、臨時攤販集中場、攤販集中區、集中場、攤集區、攤集場：同一種地方，各機關寫法不同
    '攤販集中場',
    {
      tail: /((臨時)?攤販)?(臨時)?集中[場區]$|攤集[場區]$/,
      word: /集中[場區]|攤集[場區]/,
      kinds: NONE,
      session: null,
      maybe: new Set(['fair_ground', 'night_market']),
      ignored: /公有|民有|零售|觀光|市場/g,
    },
  ],
  [
    '直銷中心',
    {
      tail: /直銷(中心|賣場)$/,
      word: /直銷/,
      kinds: NONE,
      session: null,
      maybe: FAIR,
      ignored: /觀光|魚貨|漁貨|漁產品|漁產|魚產品|魚產/g,
    },
  ],
  ['商場', { tail: /商場$/, word: /商場/, kinds: NONE, session: null, maybe: MARKET_OR_FAIR, ignored: MARKET_IGNORED }],
]);
/** 縣市／區名後面緊接這些字：整個是路名 */
const ROAD_REST = /^(路|街|巷|弄|大道)/;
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
    // 後面緊接「路」「街」：是路名，不是區名（「大同路攤販集中場」不拆成臺北市大同區的「路攤販集中場」）
    if (ROAD_REST.test(rest)) continue;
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
    for (const [key, e] of ENDINGS) {
      if (!e.tail.test(s.rest)) continue;
      const stem = s.rest.replace(e.tail, '').replace(e.ignored, '');
      if (charLength(stem) >= 2 || (s.scoped && stem === '')) terms.push({ ...at, ending: key, stem, weak: stem === '' });
    }
  }
  return terms;
}

type DecomposeTarget = Pick<
  SearchableVenue,
  'name' | 'aliases' | 'address' | 'venueKind' | 'sessionTypes' | 'countyCode' | 'districtCode'
>;

/** 有前面的字、但不確定是不是這一類：打「…早市」「…黃昏市場」時，已經知道是別種時段的不算；不知道的、整天都開的才算 */
function maybeIs(v: DecomposeTarget, e: Ending): boolean {
  if (!e.maybe.has(v.venueKind)) return false;
  return e.session === null || v.sessionTypes.length === 0 || v.sessionTypes.includes('daytime_market');
}

/**
 * 比「有沒有前面的字」之前先把通用字隔開，區名才不會比到別的字裡面：「攤販集中區」裡有「中區」、「大新市場」裡有「新市」。
 * 沒有這一步時，打「中區市場」先列出全國名稱寫「…攤販集中區」的地方，臺中市中區自己的市場排在後面；
 * 打「新市市場」先列出木新、內新、大新市場…，臺南市新市區的那一座排第 7（一開始只顯示 5 筆，看不到）。
 * 「集中區」換成「集中場」（同一種叫法），「市場」前面加空白（normalizeZh 會去掉空白，關鍵字與名稱裡本來不會有）。
 */
function splitWords(s: string): string {
  return s.replace(/集中區/g, '集中場').replace(/市場/g, ' 市場');
}

/**
 * 場地符合拆解比對的 rank：3（有那幾個字、也確定是那一類）、4（只是那裡的夜市、早市、市場或市集，或「可能是」的）；
 * 都不符合 → -1
 */
export function decomposeRank(v: DecomposeTarget, terms: readonly DecomposeTerm[]): number {
  let best = -1;
  let names: string | null = null;
  for (const t of terms) {
    if (t.countyCode !== null && t.countyCode !== v.countyCode) continue;
    if (t.districtCode !== null && t.districtCode !== v.districtCode) continue;
    let hit: boolean;
    // sure：名稱或別名寫著那一類、類型就是那一類，或有那種營業時段
    let sure = true;
    const e = t.ending === null ? undefined : ENDINGS.get(t.ending);
    const stem = splitWords(t.stem);
    if (!e) {
      hit = [v.name, ...v.aliases, v.address].some((s) => splitWords(normalizeZh(s)).includes(stem));
    } else {
      // 名稱＋別名（不含地址），以「|」分開：要找的字不會有「|」（normalizeZh 會去掉），不會跨兩個名稱比對成功
      names ??= [v.name, ...v.aliases].map(normalizeZh).join('|');
      sure = e.word.test(names) || e.kinds.has(v.venueKind) || (e.session !== null && v.sessionTypes.includes(e.session));
      hit = (sure || (!t.weak && maybeIs(v, e))) && splitWords(names.replace(e.ignored, '')).includes(stem);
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
  /** 連暫停營業、已歇業的也列（search_venues 的 p_include_closed，預設不列） */
  includeClosed?: boolean;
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
  // 暫停營業、已歇業的不比「那裡所有的夜市／市場」：打得出名字才列
  const namedTerms = terms.filter((t) => !t.weak);
  const countySort = new Map(places.counties.map((c) => [c.code, c.sort]));
  const hits: { v: SearchableVenue; closed: boolean; rank: number; sort: number; length: number }[] = [];
  for (const v of venues) {
    const closed = closedStatusOf(v.status) !== null;
    if (v.status !== 'published' && !(closed && opts?.includeClosed)) continue;
    if (opts?.countyCode && v.countyCode !== opts.countyCode) continue;
    let rank = directRank(v, forms);
    if (rank < 0) rank = decomposeRank(v, closed ? namedTerms : terms);
    if (rank < 0) continue;
    hits.push({ v, closed, rank, sort: countySort.get(v.countyCode) ?? 999, length: charLength(v.name) });
  }
  return hits
    .sort(
      (a, b) =>
        Number(a.closed) - Number(b.closed) ||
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
      aliases: v.aliases,
      status: v.status,
      recruitmentStatus: v.recruitmentStatus,
      recruitmentLastDay: v.recruitmentLastDay,
      description: v.description,
    }));
}

/**
 * 搜尋結果要不要寫「又稱「…」」：名稱看不出為什麼找到它、某個別名看得出來時，回傳那個別名；不用寫就是 null。
 * 先用關鍵字建好比對（拆縣市／區名只做一次），再拿每一列的名稱與別名來問。示意資料與正式資料共用。
 *
 * 為什麼：打「武昌市場」找到「南京東路5段59巷27弄攤販集中場」、打「高雄夜市」列出「六合二路攤販臨時集中場」，
 * 只有名稱和縣市區名時，看的人會以為搜錯。
 * 名稱與每個別名各算一個分數：
 *   5 有整個關鍵字、4 有去掉縣市／區名後剩下的字、3 有前面的字而且寫著那一類、2 只有前面的字、
 *   1 只寫著那一類（打的是縣市或區名＋「夜市」）、0 都沒有。
 * 名稱有 3 以上：看得出來，不寫。否則寫分數比名稱高的別名：剛好就是關鍵字的優先，同分取字少的（最接近平常的叫法）。
 */
export function aliasMatcher(
  q: string,
  places: SearchPlaces,
): (name: string, aliases: readonly string[]) => string | null {
  const needle = normalizeZh(clampSearchQuery(q));
  const forms = needle ? roadNumberForms(needle) : [];
  const terms = forms
    .flatMap((f) => decomposeQuery(f, places))
    .map((t) => ({ e: t.ending === null ? undefined : ENDINGS.get(t.ending), stem: splitWords(t.stem), weak: t.weak }));
  const score = (text: string): number => {
    const n = normalizeZh(text);
    if (forms.some((f) => n.includes(f))) return 5;
    let best = 0;
    for (const { e, stem, weak } of terms) {
      if (e === undefined) {
        if (splitWords(n).includes(stem)) best = Math.max(best, 4);
      } else if (weak) {
        if (e.word.test(n)) best = Math.max(best, 1);
      } else if (splitWords(n.replace(e.ignored, '')).includes(stem)) {
        best = Math.max(best, e.word.test(n) ? 3 : 2);
      }
    }
    return best;
  };
  return (name, aliases) => {
    let best = score(name);
    if (best >= 3) return null;
    let picked: string | null = null;
    for (const a of aliases) {
      const s = forms.includes(normalizeZh(a)) ? 6 : score(a);
      if (s > best || (s === best && picked !== null && charLength(a) < charLength(picked))) {
        best = s;
        picked = a;
      }
    }
    return picked;
  };
}
