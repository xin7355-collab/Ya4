/**
 * 環境部「全國公廁建檔資料」（data.gov.tw 30794）換場地座標（ADR-0017 補充九；docs/DATA_SOURCES.md「公廁資料」）。
 *
 * 為什麼：高雄、基隆、宜蘭、嘉義縣、屏東、澎湖、連江的門牌檔下載不到或沒有，市場換不到座標。公有市場與不少民有市場
 * 在環境部的公廁資料裡有登記（「岡山區文賢市場-男廁」，地址就是市場的地址，附經緯度）：市場裡的公廁就在市場裡。
 *
 * 規則（2026-12-10 用寫入包裡已有確切位置的 528 個場地核對過：門牌定位或對照底圖確認的；數字見 ADR-0017 補充九）：
 * - 公廁名稱去掉「-女廁」「1F混合廁所」「(北鳳)」這種字之後是場所名稱；同一區、同一個場所名稱的公廁是一組。
 * - 名稱鍵（toiletNameKey）相同，而且地址的門牌（完整或主號）相同 → 確切位置。
 *   核對：171 個（同一組的公廁彼此在 100 公尺內的），和已知位置的距離中位數 14 公尺、95% 在 72 公尺內、
 *   最遠 251 公尺（3 個超過 150 公尺：公廁在市場旁邊的另一棟）。
 * - 名稱對不上、但地址的門牌完全相同，而且公廁的場所名稱看得出是市場（市場、市集、攤販、夜市…）→ 確切位置。
 *   核對：18 個，中位數 22 公尺、最遠 102 公尺（同一棟樓的另一個名稱：岡山第二公有零售市場的公廁叫「文賢市場」）。
 * - 只有名稱鍵相同（地址對不上）→ 估計位置，誤差至少 500 公尺，要對照底圖確認才能發佈。
 *   核對：86 個，中位數 40 公尺，但 6 個超過 300 公尺、最遠 1.8 公里（公廁登記在市場外的另一處、或座標登錯）。
 * - 對到的公廁彼此超過 100 公尺：有公廁的座標登錯或分在兩處，不當確切位置，改成估計位置（誤差＝彼此的距離）。
 *   核對時 8 個這種的有 4 個離已知位置 300 公尺以上（霧峰市場的三間公廁相距 2.3 公里）。
 * - 名稱只是互相包含（「南苗」對「南苗公有零售市場」）不用：核對時會對到隔壁的另一個場地。
 * - 區不知道的場地（基隆的經濟部資料地址沒寫區）：全縣市找，對到的組都要在同一區；區用公廁登記的區。
 *
 * 記憶體：API 一頁 1000 筆存成一個檔，轉檔一頁一頁讀，只留這個縣市的（高雄最多，約 4,200 筆）。
 */
import {
  type LngLat,
  addressCandidates,
  cleanText,
  distanceM,
  doorplateKey,
  errorMeters,
  keyText,
  normalizeText,
} from '../taichung/drafts';

import {
  type CountyContext,
  type NationalEstimate,
  type NationalLocated,
  type NationalVenue,
  inDistrictBox,
} from './national';

/** 資料集的名稱、提供機關（照資料集頁；「關於」頁的座標出處列表要有這一份，Jest 檢查） */
export const TOILET_SOURCE = {
  publisher: '環境部環境管理署',
  title: '全國公廁建檔資料',
  url: 'https://data.gov.tw/dataset/30794',
} as const;

/** 對到的公廁彼此在這個距離內，才當確切位置（核對見檔頭） */
export const TOILET_MAX_SPREAD_M = 100;

/**
 * 只有名稱對上（地址對不上）的估計誤差下限：核對時 86 個有 6 個超過 300 公尺、5 個超過 500 公尺，
 * 取 500 公尺（和門牌只估得到整個里的 COARSE_ESTIMATE_M 一樣粗），讓人一看就知道要對照底圖確認
 */
export const TOILET_NAME_ONLY_ERROR_M = 500;

/**
 * 公廁資料的名稱、地址把「市」寫成「巿」（U+5DFF，字形很像的另一個字；2026-12 全國 74 間，高雄市 35 間：
 * 「哈囉公有巿場」）。NFKC 不會換，比對前換回「市」
 */
export function fixLookalikes(s: string): string {
  return s.replace(/巿/g, '市');
}

export interface ToiletRecord {
  /** 區名（公廁登記的區碼換的） */
  district: string;
  name: string;
  address: string;
  lng: number;
  lat: number;
}

/**
 * API 的一頁（JSON 陣列）→ 這個縣市的公廁。區碼不是這個縣市的區、座標不是數字、座標不在那一區的範圍附近
 * （0,0 或經緯度寫反的）不收，回傳數量（審核紀錄寫出來，不要默默少收）。
 */
export function parseToiletPage(text: string, ctx: CountyContext): { records: ToiletRecord[]; skipped: number } {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('公廁資料的一頁不是 JSON 陣列（API 的回應格式可能改了）');
  const records: ToiletRecord[] = [];
  let skipped = 0;
  for (const item of data) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    if (String(r.county ?? '').trim() !== ctx.code) continue;
    const district = ctx.districts.find((d) => d.code === String(r.areacode ?? '').trim())?.name;
    const lat = Number(r.latitude);
    const lng = Number(r.longitude);
    const name = fixLookalikes(cleanText(String(r.name ?? '')));
    if (!district || !name || !Number.isFinite(lat) || !Number.isFinite(lng) || !inDistrictBox(ctx, district, { lng, lat })) {
      skipped += 1;
      continue;
    }
    records.push({ district, name, address: fixLookalikes(cleanText(String(r.address ?? ''))), lng, lat });
  }
  return { records, skipped };
}

/** 場所名稱在最後一個市場字之後截斷（「新營第一公有零售市場復興路女廁」→「新營第一公有零售市場」） */
const CUT_AFTER_MARKET_RE = /^(.*(?:市場|市集|攤販臨時集中場|攤販集中場|攤販集中區|攤集場|攤集區|夜市|菜市仔|商場))/;

/** 括號裡的別名要看得出是市場 */
const MARKET_WORD_RE = /市場|市集|攤販|攤集|夜市|菜市|商場/;

/**
 * 公廁本身的說明（整段都是，不是場所名稱的一段）：「女廁」「無障礙廁所」「性別友善廁」「1F」「B1」「2樓男廁」「1」。
 * 整段比對：「惠民市場公廁」不是（市場名稱連著「公廁」，由截斷處理）
 */
const TOILET_PART_RE =
  /^(?:[A-Z]?\d*F|B\d+|\d+樓|[左右東西南北前後]側)?(?:男女|男|女|混合|無障礙|親子|性別友善|身障|哺乳)?(?:廁所?|公廁|化妝室)?\d*$/;

/** 一段名稱尾巴的公廁說明（沒有市場字、沒有連字號的「中正公園男廁」） */
const TOILET_TAIL_RE = /(?:\d+F|B\d+|\d+樓)?(?:男女|男|女|混合|無障礙|親子|性別友善)?(?:廁所?|公廁)$/;

/** 截斷後只剩這些字的不算市場名稱（「市場及商業發展科1F-男廁」是市府的辦公室，截斷後只剩「市場」） */
const GENERIC_PLACE: ReadonlySet<string> = new Set(['市場', '市集', '夜市', '商場', '公有市場', '零售市場', '公有零售市場', '菜市場']);

/** 一段 → 截斷在最後一個市場字的場所名稱；不是市場名稱回傳 null */
function marketPart(seg: string): string | null {
  const cut = CUT_AFTER_MARKET_RE.exec(seg)?.[1] ?? null;
  return cut && !GENERIC_PLACE.has(cut) ? cut : null;
}

/**
 * 公廁名稱 → 場所名稱＋別名，marketish：場所名稱看得出是市場。
 * - 開頭的括號（「(北鳳)」「(三西)」：管理單位的分區）拿掉；其他括號裡看得出是市場名稱的（「(瑞豐大市場)」
 *   「(哈瑪星菜市仔)」）當別名，其餘（「(1-2)」「(東南側)」）拿掉。
 * - 用連字號分段：公廁本身的說明（「女廁」「1F」）拿掉；只寫區名的那段（「梓官區-第一公有市場」）接到下一段。
 * - 第一個有市場字的段，在最後一個市場字後面截斷是場所名稱；其他有市場字的段當別名（「鼓山第三公有零售市場-內惟市場」）。
 * - 都沒有市場字的（公園、車站），第一段去掉尾巴的「男廁」是場所名稱（只會用在名稱對上的比對）。
 */
export function toiletPlace(name: string, ctx: CountyContext): { place: string; aliases: string[]; marketish: boolean } {
  let t = normalizeText(name).replace(/^\([^)]*\)/, '');
  const aliases: string[] = [];
  for (const m of t.matchAll(/\(([^)]*)\)/g)) {
    const inner = m[1] ?? '';
    if (/^[一-鿿]{2,}$/.test(inner) && MARKET_WORD_RE.test(inner) && !GENERIC_PLACE.has(inner)) aliases.push(inner);
  }
  t = t.replace(/\([^)]*\)/g, '');
  const districtNames = new Set(ctx.districts.map((d) => d.name));
  const parts = t
    .split(/[-－_]/)
    .map((s) => s.trim())
    .filter((s) => s && !TOILET_PART_RE.test(s));
  const segs: string[] = [];
  let carry = '';
  for (const seg of parts) {
    // 只寫區名的那段接到下一段（最後一段就是區名的，照原樣當一段）
    if (districtNames.has(seg) && !carry) {
      carry = seg;
      continue;
    }
    segs.push(`${carry}${seg}`);
    carry = '';
  }
  if (carry) segs.push(carry);
  const marketSegs = segs.map(marketPart);
  const first = marketSegs.findIndex((s) => s !== null);
  if (first < 0) {
    const head = segs[0] ?? '';
    return { place: head.replace(TOILET_TAIL_RE, '') || head, aliases, marketish: aliases.length > 0 };
  }
  const place = marketSegs[first] ?? '';
  for (const s of marketSegs.slice(first + 1)) if (s) aliases.push(s);
  return { place, aliases: [...new Set(aliases)].filter((a) => a !== place), marketish: true };
}

/** 名稱鍵拿掉的字（同一個場地在公廁資料與清冊的寫法不同：「公有永吉市場」＝「永吉市場」、「鳳山第一公有市場」＝「鳳山第一公有零售市場」） */
const TOILET_KEY_DROP = [
  '臨時攤販集中場',
  '臨時攤販集中區',
  '攤販臨時集中場',
  '攤販集中市場',
  '攤販集中場',
  '攤販集中區',
  '攤集場',
  '攤集區',
  '公有零售',
  '零售',
  '公有',
  '民有',
];

/** 拿掉開頭的區名後只剩這些，就不拿區名（「萬巒公有零售市場」的鍵是「萬巒市場」，不是「市場」） */
const GENERIC_REST: ReadonlySet<string> = new Set(['市場', '夜市', '市集', '商場']);

/**
 * 比對公廁與場地用的名稱鍵：拿掉縣市、開頭的「公有」「民有」、類型字；開頭的區名一律換成短的寫法再拿掉
 * （「萬巒鄉公有零售市場」「萬巒公有零售市場」→「萬巒市場」；「梓官區第一公有市場」「梓官第一公有零售市場」→「第1市場」），
 * 拿掉後只剩「市場」這種的保留區名。半形、台→臺、國字數字換數字（keyText）。
 */
export function toiletNameKey(name: string, ctx: CountyContext): string {
  let t = fixLookalikes(normalizeText(name)).replace(/\([^)]*\)/g, '');
  for (const p of ctx.region.countyPrefixes) {
    const n = normalizeText(p);
    if (t.startsWith(n)) {
      t = t.slice(n.length);
      break;
    }
  }
  t = t.replace(/^(?:公有|民有)/, '');
  const leads = ctx.districts
    .map((d) => ({ full: d.name, short: d.name.replace(/[區鄉鎮市]$/, '') }))
    .sort((a, b) => b.full.length - a.full.length);
  for (const { full, short } of leads) {
    if (short.length >= 2 && t.startsWith(full) && t.length > full.length) {
      t = `${short}${t.slice(full.length)}`;
      break;
    }
  }
  for (const w of TOILET_KEY_DROP) t = t.split(w).join('');
  const lead = leads.map((l) => l.short).find((s) => s.length >= 2 && t.startsWith(s) && t.length > s.length);
  if (lead && !GENERIC_REST.has(t.slice(lead.length))) t = t.slice(lead.length);
  return keyText(t);
}

export interface ToiletGroup {
  district: string;
  place: string;
  aliases: string[];
  /** 名稱鍵（場所名稱與別名的） */
  keys: ReadonlySet<string>;
  /** 地址的門牌鍵：完整的、只取主號的（drafts.doorplateKey） */
  exact: ReadonlySet<string>;
  base: ReadonlySet<string>;
  points: readonly LngLat[];
  /** 場所名稱或別名看得出是市場 */
  marketish: boolean;
}

function addressKeys(address: string, district: string, ctx: CountyContext): { exact: Set<string>; base: Set<string> } {
  const exact = new Set<string>();
  const base = new Set<string>();
  for (const p of addressCandidates(address, district, ctx.region)) {
    if (p.district !== district) continue;
    const k = doorplateKey(p);
    const kb = doorplateKey(p, true);
    if (k) exact.add(k);
    if (kb) base.add(kb);
  }
  return { exact, base };
}

/** 同一區、同一個場所名稱的公廁是一組 */
export function groupToilets(records: readonly ToiletRecord[], ctx: CountyContext): ToiletGroup[] {
  const byPlace = new Map<
    string,
    { district: string; place: string; aliases: Set<string>; records: ToiletRecord[]; marketish: boolean }
  >();
  for (const r of records) {
    const { place, aliases, marketish } = toiletPlace(r.name, ctx);
    if (!place) continue;
    const k = `${r.district}|${place}`;
    let g = byPlace.get(k);
    if (!g) {
      g = { district: r.district, place, aliases: new Set(), records: [], marketish: false };
      byPlace.set(k, g);
    }
    for (const a of aliases) g.aliases.add(a);
    g.marketish ||= marketish;
    g.records.push(r);
  }
  return [...byPlace.values()].map((g) => {
    const aliases = [...g.aliases];
    const exact = new Set<string>();
    const base = new Set<string>();
    for (const r of g.records) {
      const keys = addressKeys(r.address, g.district, ctx);
      for (const k of keys.exact) exact.add(k);
      for (const k of keys.base) base.add(k);
    }
    return {
      district: g.district,
      place: g.place,
      aliases,
      keys: new Set([g.place, ...aliases].map((n) => toiletNameKey(n, ctx)).filter((k) => k.length >= 2)),
      exact,
      base,
      points: g.records.map((r) => ({ lng: r.lng, lat: r.lat })),
      marketish: g.marketish,
    };
  });
}

/** 幾個點的中心與最遠的點離中心多遠（公尺） */
export function centerAndSpread(points: readonly LngLat[]): { center: LngLat; spreadM: number } {
  const n = points.length;
  if (n === 0) throw new Error('沒有點');
  const center = {
    lng: points.reduce((s, p) => s + p.lng, 0) / n,
    lat: points.reduce((s, p) => s + p.lat, 0) / n,
  };
  let spreadM = 0;
  for (const p of points) spreadM = Math.max(spreadM, distanceM(center, p));
  return { center, spreadM };
}

/** name_address：名稱＋地址；address：只有地址（完全相同、公廁看得出是市場）；name：只有名稱 */
export type ToiletTier = 'name_address' | 'address' | 'name';

export interface ToiletMatch {
  tier: ToiletTier;
  groups: readonly ToiletGroup[];
  center: LngLat;
  spreadM: number;
  /** 對到的組所在的區（場地的區不知道時用這個） */
  district: string;
  /** 用場地的哪一個地址對到的（只有名稱對到的是第一個地址） */
  address: string;
}

const TIER_ORDER: readonly ToiletTier[] = ['name_address', 'address', 'name'];

/**
 * 場地 → 對到的公廁（規則見檔頭）。對不到、或對到的分在不同區（區不知道的場地）回傳 null 與原因。
 * 區知道的場地只找那一區的公廁；不知道的全縣市找。
 */
export function matchToilets(
  v: Pick<NationalVenue, 'name' | 'aliases' | 'district' | 'addresses'>,
  groups: readonly ToiletGroup[],
  ctx: CountyContext,
): { match: ToiletMatch | null; problem: string | null } {
  const names = new Set([v.name, ...v.aliases].map((n) => toiletNameKey(n, ctx)).filter((k) => k.length >= 2));
  const pool = v.district ? groups.filter((g) => g.district === v.district) : groups;
  const keysByDistrict = new Map<string, { address: string; exact: Set<string>; base: Set<string> }[]>();
  const venueKeys = (district: string) => {
    let list = keysByDistrict.get(district);
    if (!list) {
      list = v.addresses.map((a) => ({ address: a, ...addressKeys(a, district, ctx) }));
      keysByDistrict.set(district, list);
    }
    return list;
  };
  const hits: { tier: ToiletTier; group: ToiletGroup; address: string }[] = [];
  for (const g of pool) {
    const nameHit = [...g.keys].some((k) => names.has(k));
    let addr: { kind: 'exact' | 'base'; address: string } | null = null;
    for (const a of venueKeys(g.district)) {
      if ([...a.exact].some((k) => g.exact.has(k))) {
        addr = { kind: 'exact', address: a.address };
        break;
      }
      if (!addr && [...a.base].some((k) => g.base.has(k))) addr = { kind: 'base', address: a.address };
    }
    if (nameHit && addr) hits.push({ tier: 'name_address', group: g, address: addr.address });
    else if (!nameHit && addr?.kind === 'exact' && g.marketish) hits.push({ tier: 'address', group: g, address: addr.address });
    else if (nameHit) hits.push({ tier: 'name', group: g, address: v.addresses[0] ?? '' });
  }
  for (const tier of TIER_ORDER) {
    const best = hits.filter((h) => h.tier === tier);
    const first = best[0];
    if (!first) continue;
    const districts = new Set(best.map((h) => h.group.district));
    if (districts.size > 1) {
      return {
        match: null,
        problem: `公廁資料在${[...districts].join('、')}都有對到（${best.map((h) => h.group.place).join('、')}），分不出是哪一個`,
      };
    }
    const { center, spreadM } = centerAndSpread(best.flatMap((h) => h.group.points));
    return {
      match: { tier, groups: best.map((h) => h.group), center, spreadM, district: first.group.district, address: first.address },
      problem: null,
    };
  }
  return { match: null, problem: null };
}

/** 對到的公廁的白話說明（審核紀錄、估計位置的依據） */
export function toiletBasis(m: ToiletMatch): string {
  const count = m.groups.reduce((n, g) => n + g.points.length, 0);
  const how = m.tier === 'name_address' ? '名稱與地址都對上' : m.tier === 'address' ? '地址的門牌相同' : '名稱對上、地址對不上';
  const spread = count > 1 ? `，彼此相距 ${Math.round(m.spreadM)} 公尺內` : '';
  return `公廁資料「${m.groups.map((g) => g.place).join('、')}」${count} 間（${how}${spread}）`;
}

/** 對到的公廁 → 確切位置（名稱＋地址或地址相同，而且彼此夠近）或估計位置；估計誤差見檔頭 */
export function toiletPlacement(m: ToiletMatch): { exact: boolean; errorM: number } {
  if (m.tier !== 'name' && m.spreadM <= TOILET_MAX_SPREAD_M) return { exact: true, errorM: 0 };
  return { exact: false, errorM: errorMeters(m.tier === 'name' ? Math.max(TOILET_NAME_ONLY_ERROR_M, m.spreadM) : m.spreadM) };
}

/** 一個場地用公廁資料定位的結果（build-national.gen.ts 先算好，換座標與估計位置共用） */
export interface ToiletResult {
  match: ToiletMatch | null;
  /** 確切位置（名稱＋地址或地址相同，而且對到的公廁彼此在 100 公尺內） */
  located: NationalLocated | null;
  /** 估計位置（只有名稱對上，或對到的公廁彼此太遠） */
  estimate: NationalEstimate | null;
  /** 對不到的原因（對到好幾區、分不出是哪一個）；單純沒對到是 null */
  problem: string | null;
}

export function toiletResult(
  v: Pick<NationalVenue, 'name' | 'aliases' | 'district' | 'addresses'>,
  groups: readonly ToiletGroup[],
  ctx: CountyContext,
): ToiletResult {
  const { match, problem } = matchToilets(v, groups, ctx);
  if (!match) return { match: null, located: null, estimate: null, problem };
  const { exact, errorM } = toiletPlacement(match);
  const { lng, lat } = match.center;
  if (exact) {
    return {
      match,
      located: { lng, lat, method: 'toilet', address: match.address || null, district: match.district },
      estimate: null,
      problem: null,
    };
  }
  return {
    match,
    located: null,
    estimate: { lng, lat, method: 'toilet', errorM, basis: toiletBasis(match), address: match.address, district: match.district },
    problem: null,
  };
}
