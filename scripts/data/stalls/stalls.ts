/**
 * 攤位清單轉檔（ADR-0020；docs/DATA_SOURCES.md「攤位清單」）：政府開放資料的攤位營業項目／分類攤數 →
 * 寫入包的 stall_lists（scripts/data/bundle/bundle.ts 的 BundleStallList）。由 build-stalls.gen.ts 執行。
 *
 * 四份資料集，兩種粒度：
 *   - 逐攤營業項目（kind items）：臺中市公有零售市場販賣商品清冊（84927）、臺南市已取得許可設置夜市攤位營業項目（128848）。
 *   - 分類攤數（kind categories）：臺北市各區公有零售市(商)場攤位數（130555）、臺南市各區公有零售市場攤位數（142894）。
 *
 * 只寫「場地＋營業項目＋攤數」：攤號、攤商姓名、電話、地址都不讀出來（APP_SPEC：第三方不替自然人攤商建檔）。
 *
 * 場地對照：資料集的市場名稱常是全名或舊名，和正式資料庫的場地名稱不同。每份資料集都有一張明列的對照表
 * （資料集裡的名稱 → 場地名稱＋行政區）；不寫的列在另一張表並寫原因。兩張表都沒有的名稱：整批停下來，
 * 不默默略過（資料集改版多了市場時要有人看過再決定）。對照錯了，伺服器找不到場地也會整包不寫（vl_apply_stall_lists）。
 */
import { type ImportSource } from '@/lib/adminImport';
import { toHalfWidth } from '@/lib/halfWidth';
import { normalizeZh } from '@/lib/normalizeZh';

import { type BundleStallList, type BundleStallListVenue, BUNDLE_LIMITS } from '../bundle/bundle';

/** 寫入目標：正式資料庫的場地名稱＋行政區（內政部 8 碼） */
export type VenueTarget = readonly [name: string, districtCode: string];

/** 一份資料集轉出來的結果 */
export interface StallDatasetResult {
  /** 寫入包的一組；沒有場地可寫時是 null */
  list: BundleStallList | null;
  /** 對照表標成不寫的（資料集裡的名稱與原因） */
  skipped: { name: string; reason: string }[];
  /** 給審核紀錄看的數字（例：「空攤 21 攤」） */
  notes: string[];
}

/** 讀不懂、對照表沒有的：整批停下來，不默默略過 */
export class StallDataError extends Error {}

// ---------------------------------------------------------------------------
// 共用
// ---------------------------------------------------------------------------

/** 換行等控制字元（和 bundle.ts 的檢查一樣從嚴） */
function hasControlChar(s: string): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

/**
 * 營業項目原文整理：去頭尾空白、中間連續空白變一個。太長、有控制字元的停下來（寫入包和伺服器都會擋，
 * 在這裡先講清楚是哪一列）。只有標點或空白的回 null（當成沒寫營業項目）。
 */
export function cleanLabel(raw: string, where: string): string | null {
  const label = raw.replace(/\s+/g, ' ').trim();
  if (!label || normalizeZh(label) === '') return null;
  if (hasControlChar(label)) throw new StallDataError(`${where}：營業項目「${label}」有控制字元`);
  if (Array.from(label).length > BUNDLE_LIMITS.stallLabel) {
    throw new StallDataError(`${where}：營業項目「${label}」超過 ${BUNDLE_LIMITS.stallLabel} 個字`);
  }
  return label;
}

/** 攤數多的在前，一樣多的依字碼排（輸出固定，git diff 穩定） */
export function sortItems(items: [string, number][]): [string, number][] {
  return items.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * 逐攤營業項目 → [營業項目, 攤數]。寫法只差臺／台、全半形、空白標點的算同一項（伺服器用 normalize_zh 比對，
 * 寫入包不收重複的）：顯示最多攤用的寫法，一樣多用先出現的。
 */
export function mergeItems(labels: readonly string[]): [string, number][] {
  const groups = new Map<string, { spellings: Map<string, number>; total: number }>();
  for (const label of labels) {
    const key = normalizeZh(label);
    let g = groups.get(key);
    if (!g) {
      g = { spellings: new Map(), total: 0 };
      groups.set(key, g);
    }
    g.spellings.set(label, (g.spellings.get(label) ?? 0) + 1);
    g.total += 1;
  }
  const out: [string, number][] = [];
  for (const g of groups.values()) {
    let best = '';
    let bestN = 0;
    // Map 依加入順序走：一樣多時留先出現的
    for (const [s, n] of g.spellings) {
      if (n > bestN) {
        best = s;
        bestN = n;
      }
    }
    out.push([best, g.total]);
  }
  return sortItems(out);
}

/** 攤數欄：空白算 0、千分位逗號拿掉；其他寫法停下來 */
export function parseCount(raw: string | undefined, where: string): number {
  const s = toHalfWidth(raw ?? '')
    .replace(/,/g, '')
    .trim();
  if (s === '') return 0;
  if (!/^\d+$/.test(s)) throw new StallDataError(`${where}：「${raw}」不是攤數`);
  const n = Number(s);
  if (n > BUNDLE_LIMITS.stalls) throw new StallDataError(`${where}：攤數 ${n} 超過 ${BUNDLE_LIMITS.stalls}`);
  return n;
}

/** CSV 標題列：拿掉每一格開頭的 BOM（臺南的檔案有兩個 BOM，解碼只拿掉第一個）與頭尾空白 */
export function cleanHeader(header: readonly string[]): string[] {
  return header.map((h) => h.replace(/^﻿+/, '').trim());
}

function columnIndex(header: readonly string[], name: string, dataset: string): number {
  const i = header.indexOf(name);
  if (i < 0) throw new StallDataError(`${dataset}：找不到「${name}」欄（標題列：${header.join('、')}）`);
  return i;
}

function venueOf(target: VenueTarget, totalStalls: number, vacant: number | null, items: [string, number][]): BundleStallListVenue {
  return { name: target[0], district_code: target[1], total_stalls: totalStalls, vacant_stalls: vacant, items };
}

/** 依行政區、名稱排（輸出固定，git diff 穩定；同一個場地在一組裡只會有一份，伺服器也會擋） */
function sortVenues(venues: BundleStallListVenue[]): BundleStallListVenue[] {
  return venues.sort((a, b) => (a.district_code < b.district_code ? -1 : a.district_code > b.district_code ? 1 : 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ---------------------------------------------------------------------------
// 臺中市公有零售市場販賣商品清冊（data.gov.tw 84927）：逐攤，2018 年
// ---------------------------------------------------------------------------

export const TAICHUNG_GOODS_SOURCE: ImportSource = {
  kind: 'gov_open_data',
  title: '臺中市公有零售市場販賣商品清冊（2018 年 4 月）',
  publisher: '臺中市政府經濟發展局',
  url: 'https://data.gov.tw/dataset/84927',
};

/** 資料集的檔名寫「1070409(修)」：民國 107 年 4 月 9 日的清冊 */
export const TAICHUNG_GOODS_AS_OF = '2018-04-09';

/**
 * 清冊的市場名稱 → 正式資料庫的場地。清冊用全名或舊名的對到現在的名稱：
 * 新建國市場＝建國市場（東區建成路 500 號）、追分公有市場＝大肚追分市場（沙田路一段 428 巷）、
 * 東勢第一市場＝東勢市場（場地別名有「東勢第一市場」）、第一／第三公有零售市場＝第一／第三市場（別名）。
 */
export const TAICHUNG_GOODS_VENUES: Readonly<Record<string, VenueTarget>> = {
  一心市場: ['一心市場', '66000050'],
  中央市場: ['中央市場', '66000050'],
  中義市場: ['中義市場', '66000060'],
  何厝公有零售市場: ['何厝市場', '66000060'],
  南屯市場: ['南屯市場', '66000070'],
  合作市場: ['合作市場', '66000020'],
  后里第一公有零售市場: ['后里第一市場', '66000150'],
  后里第三公有零售市場: ['后里第三市場', '66000150'],
  大甲第一市場: ['大甲第一市場', '66000110'],
  大甲第二市場: ['大甲第二市場', '66000110'],
  大肚公有市場: ['大肚市場', '66000240'],
  大進市場: ['大進市場', '66000070'],
  大雅市場: ['大雅市場', '66000180'],
  太平市場: ['太平市場', '66000270'],
  小康市場: ['小康市場', '66000070'],
  新建國市場: ['建國市場', '66000020'],
  東光市場: ['東光市場', '66000080'],
  東勢第一市場: ['東勢市場', '66000100'],
  梧棲第一市場: ['梧棲第一市場', '66000140'],
  梧棲第二市場: ['梧棲第二市場', '66000140'],
  沙鹿市場: ['沙鹿市場', '66000130'],
  清水第一市場: ['清水第一市場', '66000120'],
  清水第二市場: ['清水第二市場', '66000120'],
  烏日市場: ['烏日市場', '66000230'],
  神岡市場: ['神岡市場', '66000160'],
  福安市場: ['福安市場', '66000060'],
  第一公有零售市場: ['第一市場', '66000010'],
  第三公有零售市場: ['第三市場', '66000030'],
  第二市場: ['第二市場', '66000010'],
  第五市場: ['第五市場', '66000040'],
  篤行市場: ['篤行市場', '66000040'],
  豐原第一市場: ['豐原第一市場', '66000090'],
  追分公有市場: ['大肚追分市場', '66000240'],
  霧峰市場: ['霧峰市場', '66000260'],
  龍泉公有零售市場: ['龍泉市場', '66000250'],
};

/** 不是攤商的位置（市場自治會的辦公室、社團租用的攤位）：不算攤數、也不算空攤 */
const TAICHUNG_NOT_STALLS = new Set(['自治會辦公室', '青商會租用']);

/**
 * 空攤的寫法：「空攤」「空」「(已空攤)」開頭（後面可能黏著地址），還有「(已退租)」「雜(已退租)」。
 * 退租的以前當成營業項目，場地頁的攤位營業項目會列出「(已退租) 2 攤」（2026-12-27 改）。
 */
function isVacantGoods(goods: string): boolean {
  const g = toHalfWidth(goods).replace(/\s+/g, '');
  return g === '空' || g === '空攤' || g.startsWith('(已空攤)') || g.includes('已退租');
}

/** 「改賣牛肉」「(改賣青菜)」→ 現在賣的東西 */
export function stripSwitchedGoods(goods: string): string {
  const m = /^\(?改賣([^()]+)\)?$/.exec(toHalfWidth(goods).trim());
  return m ? m[1]!.trim() : goods;
}

/** 販售商品後面黏著地址的（例：「蔬菜攤臺中市霧峰區中正路…」）：從縣市名開始切掉 */
export function stripGluedAddress(goods: string): string {
  const m = /(臺中市|台中市)/.exec(goods);
  return m && m.index > 0 ? goods.slice(0, m.index).trim() : goods;
}

function cellText(r: Readonly<Record<string, unknown>>, key: string): string {
  const v = r[key];
  return v === null || v === undefined ? '' : String(v).trim();
}

/**
 * 臺中清冊（JSON 陣列，一攤一列）→ 每個市場一份逐攤清單。
 *   - 完全一樣的列（市場、攤號、備註、販售商品都相同）只算一次：東勢第一市場整段重複了一次；
 *   - 空攤、已退租的記到 vacant_stalls（沒標空攤的市場寫 null），不算營業項目；自治會辦公室、社團租用的兩邊都不算；
 *   - 販售商品後面黏著地址的切掉、「改賣」兩個字拿掉；沒寫販售商品的不算攤數（記在審核紀錄）。
 */
export function convertTaichungGoods(records: readonly Readonly<Record<string, unknown>>[]): StallDatasetResult {
  const ds = '臺中市公有零售市場販賣商品清冊';
  const seen = new Set<string>();
  const byMarket = new Map<string, { labels: string[]; vacant: number; dup: number; noItem: number; notStall: number }>();
  let glued = 0;
  records.forEach((r, i) => {
    const where = `${ds}第 ${i + 1} 筆`;
    const market = cellText(r, '市場名稱');
    if (!market) throw new StallDataError(`${where}：沒有市場名稱`);
    if (!TAICHUNG_GOODS_VENUES[market]) {
      throw new StallDataError(`${where}：對照表沒有「${market}」（請先確認是正式資料庫的哪個場地，加進 TAICHUNG_GOODS_VENUES）`);
    }
    let m = byMarket.get(market);
    if (!m) {
      m = { labels: [], vacant: 0, dup: 0, noItem: 0, notStall: 0 };
      byMarket.set(market, m);
    }
    const goods = cellText(r, '販售商品');
    const key = [market, cellText(r, '攤鋪位編號'), cellText(r, '備註'), goods].join('\u0000');
    if (seen.has(key)) {
      m.dup += 1;
      return;
    }
    seen.add(key);
    if (TAICHUNG_NOT_STALLS.has(goods)) {
      m.notStall += 1;
      return;
    }
    if (isVacantGoods(goods)) {
      m.vacant += 1;
      return;
    }
    const stripped = stripGluedAddress(goods);
    if (stripped !== goods) glued += 1;
    const label = cleanLabel(stripSwitchedGoods(stripped), where);
    if (label === null) {
      m.noItem += 1;
      return;
    }
    m.labels.push(label);
  });

  const venues: BundleStallListVenue[] = [];
  const notes: string[] = [];
  let vacant = 0;
  let dup = 0;
  let noItem = 0;
  let notStall = 0;
  for (const [market, m] of byMarket) {
    vacant += m.vacant;
    dup += m.dup;
    noItem += m.noItem;
    notStall += m.notStall;
    if (m.labels.length === 0) {
      notes.push(`${market}：沒有寫營業項目的攤，不寫`);
      continue;
    }
    // 空攤：清冊有標「空攤」的市場才知道幾攤；沒標的市場寫 null（清單沒寫），不寫 0——攤號有缺號的市場很多，
    // 缺的那些可能是空攤，寫 0 會讓人以為全部租出去了
    venues.push(venueOf(TAICHUNG_GOODS_VENUES[market], m.labels.length, m.vacant > 0 ? m.vacant : null, mergeItems(m.labels)));
  }
  notes.unshift(
    `讀了 ${records.length} 筆、${byMarket.size} 個市場；重複的列 ${dup} 筆不算、空攤 ${vacant} 攤、不是攤商 ${notStall} 筆、沒寫營業項目 ${noItem} 攤、販售商品後面黏著地址切掉 ${glued} 筆`,
  );
  return {
    list: venues.length
      ? { source: TAICHUNG_GOODS_SOURCE, kind: 'items', is_complete: true, as_of: TAICHUNG_GOODS_AS_OF, venues: sortVenues(venues) }
      : null,
    skipped: [],
    notes,
  };
}

// ---------------------------------------------------------------------------
// 臺南市已取得許可設置夜市攤位營業項目（data.gov.tw 128848）：逐攤
// ---------------------------------------------------------------------------

export const TAINAN_NIGHT_SOURCE: ImportSource = {
  kind: 'gov_open_data',
  title: '臺南市已取得許可設置夜市攤位營業項目',
  publisher: '臺南市政府經濟發展局',
  url: 'https://data.gov.tw/dataset/128848',
};

/** data.gov.tw 的資料集更新時間（2025-06-10；資料集本身沒有標資料日期） */
export const TAINAN_NIGHT_AS_OF = '2025-06-10';

/** 清冊的夜市名稱 → 行政區（名稱和正式資料庫的場地相同；清冊的行政區欄要和這裡一樣，不一樣就停下來） */
export const TAINAN_NIGHT_VENUES: Readonly<Record<string, string>> = {
  鹽水夜市: '67000020',
  國泰路夜市: '67000030',
  隆田夜市: '67000100',
  漚汪夜市: '67000160',
  新市傳統夜市: '67000200',
  太子廟夜市: '67000270',
  鍾厝夜市: '67000270',
  仁和夜市: '67000320',
  大東夜市: '67000320',
  武聖夜市: '67000370',
};

/** 臺南夜市清冊（CSV：行政區代碼、夜市名稱、營業項目；一攤一列）→ 每個夜市一份逐攤清單 */
export function convertTainanNight(header: readonly string[], rows: readonly (readonly string[])[]): StallDatasetResult {
  const ds = '臺南市已取得許可設置夜市攤位營業項目';
  const h = cleanHeader(header);
  const iDist = columnIndex(h, '行政區', ds);
  const iName = columnIndex(h, '夜市名稱', ds);
  const iItem = columnIndex(h, '營業項目', ds);
  const byMarket = new Map<string, { labels: string[]; noItem: number }>();
  rows.forEach((r, i) => {
    const where = `${ds}第 ${i + 2} 列`;
    const name = (r[iName] ?? '').trim();
    const code = (r[iDist] ?? '').trim();
    const want = TAINAN_NIGHT_VENUES[name];
    if (!want) throw new StallDataError(`${where}：對照表沒有「${name}」（請先確認是正式資料庫的哪個場地，加進 TAINAN_NIGHT_VENUES）`);
    if (code !== want) throw new StallDataError(`${where}：「${name}」的行政區是 ${code}，對照表寫 ${want}`);
    let m = byMarket.get(name);
    if (!m) {
      m = { labels: [], noItem: 0 };
      byMarket.set(name, m);
    }
    const label = cleanLabel(r[iItem] ?? '', where);
    if (label === null) m.noItem += 1;
    else m.labels.push(label);
  });
  const venues: BundleStallListVenue[] = [];
  let noItem = 0;
  for (const [name, m] of byMarket) {
    noItem += m.noItem;
    if (m.labels.length) venues.push(venueOf([name, TAINAN_NIGHT_VENUES[name]], m.labels.length, null, mergeItems(m.labels)));
  }
  return {
    list: venues.length
      ? { source: TAINAN_NIGHT_SOURCE, kind: 'items', is_complete: true, as_of: TAINAN_NIGHT_AS_OF, venues: sortVenues(venues) }
      : null,
    skipped: [],
    notes: [`讀了 ${rows.length} 列、${byMarket.size} 個夜市；沒寫營業項目 ${noItem} 攤`],
  };
}

// ---------------------------------------------------------------------------
// 分類攤數（臺北 130555、臺南 142894）
// ---------------------------------------------------------------------------

interface CategorySpec {
  dataset: string;
  source: ImportSource;
  asOf: string;
  nameColumn: string;
  totalColumn: string;
  /** 標題 → 分類名稱；不是分類欄回 null */
  categoryLabel: (header: string) => string | null;
  /** 資料集裡的名稱整理（去掉註記） */
  cleanName: (raw: string) => string;
  venues: Readonly<Record<string, VenueTarget>>;
  skips: Readonly<Record<string, string>>;
}

/**
 * 分類攤數 CSV → 每個場地一份分類清單。好幾列對到同一個場地的（臺北永樂市場分兩列）加起來；
 * 0 攤的分類不寫；總攤數比各分類加總少的停下來（資料有問題）。
 */
function convertCategories(spec: CategorySpec, header: readonly string[], rows: readonly (readonly string[])[]): StallDatasetResult {
  const h = cleanHeader(header);
  const iName = columnIndex(h, spec.nameColumn, spec.dataset);
  const iTotal = columnIndex(h, spec.totalColumn, spec.dataset);
  const cats = h.map((col, i) => ({ i, label: i === iName || i === iTotal ? null : spec.categoryLabel(col) }));
  const used = cats.filter((c): c is { i: number; label: string } => c.label !== null);
  if (used.length === 0) throw new StallDataError(`${spec.dataset}：找不到分類欄`);

  const byVenue = new Map<string, { target: VenueTarget; total: number; counts: Map<string, number>; rows: number }>();
  const skipped: { name: string; reason: string }[] = [];
  rows.forEach((r, k) => {
    const where = `${spec.dataset}第 ${k + 2} 列`;
    const raw = r[iName] ?? '';
    const name = spec.cleanName(raw);
    if (spec.skips[name]) {
      skipped.push({ name, reason: spec.skips[name] });
      return;
    }
    const target = spec.venues[name];
    if (!target) throw new StallDataError(`${where}：對照表沒有「${name}」（請先確認是正式資料庫的哪個場地，加進對照表或不寫的表）`);
    const total = parseCount(r[iTotal], `${where}「${name}」的${spec.totalColumn}`);
    let sum = 0;
    const key = `${target[1]}|${target[0]}`;
    let v = byVenue.get(key);
    if (!v) {
      v = { target, total: 0, counts: new Map(), rows: 0 };
      byVenue.set(key, v);
    }
    for (const c of used) {
      const n = parseCount(r[c.i], `${where}「${name}」的「${c.label}」`);
      sum += n;
      if (n > 0) v.counts.set(c.label, (v.counts.get(c.label) ?? 0) + n);
    }
    if (sum > total) throw new StallDataError(`${where}：「${name}」各分類加總 ${sum} 比總攤數 ${total} 多`);
    v.total += total;
    v.rows += 1;
  });

  const venues: BundleStallListVenue[] = [];
  const notes: string[] = [];
  for (const v of byVenue.values()) {
    if (v.rows > 1) notes.push(`${v.target[0]}：資料集有 ${v.rows} 列，加起來寫成一份`);
    if (v.total === 0 || v.counts.size === 0) {
      notes.push(`${v.target[0]}：沒有攤數，不寫`);
      continue;
    }
    if (v.total > BUNDLE_LIMITS.stalls) throw new StallDataError(`${spec.dataset}：「${v.target[0]}」加起來 ${v.total} 攤，超過上限`);
    venues.push(venueOf(v.target, v.total, null, sortItems([...v.counts.entries()])));
  }
  notes.unshift(`讀了 ${rows.length} 列；寫 ${venues.length} 個場地、不寫 ${skipped.length} 列`);
  return {
    list: venues.length
      ? { source: spec.source, kind: 'categories', is_complete: true, as_of: spec.asOf, venues: sortVenues(venues) }
      : null,
    skipped,
    notes,
  };
}

// 臺北市各區公有零售市(商)場攤位數（data.gov.tw 130555）---------------------------------

export const TAIPEI_CATEGORY_SOURCE: ImportSource = {
  kind: 'gov_open_data',
  title: '臺北市各區公有零售市(商)場攤位數',
  publisher: '臺北市市場處',
  url: 'https://data.gov.tw/dataset/130555',
};

/** 臺北市資料開放平臺上這個檔案的最後更新日（data.taipei 的 last_modified 2024-12-18） */
export const TAIPEI_CATEGORY_AS_OF = '2024-12-18';

const CN_DIGITS: Readonly<Record<string, string>> = { '1': '一', '2': '二', '3': '三' };

/** 「 蘭州市場」→「蘭州市場」、「大龍市場(108)」→「大龍市場」、「河濱(1)商場」→「河濱一商場」 */
export function taipeiMarketName(raw: string): string {
  let s = toHalfWidth(raw).trim();
  s = s.replace(/^(.*)\((\d)\)(商場|市場)$/, (whole, a: string, d: string, b: string) => (CN_DIGITS[d] ? `${a}${CN_DIGITS[d]}${b}` : whole));
  return s.replace(/\s*\([^()]*\)$/, '').trim();
}

/**
 * 臺北的市場 → 正式資料庫的場地。名稱寫法不同的：東門市場＝東門中繼市場（大安區杭州南路二段 33 號，
 * 場地別名「東門市場」）、成功中繼市場＝成功市場（別名「成功中繼市場」）；永樂市場分「永樂市場」「永樂市場(1樓)」兩列，加起來。
 */
export const TAIPEI_CATEGORY_VENUES: Readonly<Record<string, VenueTarget>> = {
  東門市場: ['東門中繼市場', '63000030'],
  華山市場: ['華山市場', '63000050'],
  光華數位新天地: ['光華數位新天地', '63000050'],
  新生市場: ['新生市場', '63000050'],
  幸安市場: ['幸安市場', '63000050'],
  水源市場: ['水源市場', '63000050'],
  雙連市場: ['雙連市場', '63000060'],
  大龍市場: ['大龍市場', '63000060'],
  蘭州市場: ['蘭州市場', '63000060'],
  永樂市場: ['永樂市場', '63000060'],
  大直市場: ['大直市場', '63000040'],
  中山大樓: ['中山大樓', '63000040'],
  長春市場: ['長春市場', '63000040'],
  建國市場: ['建國市場', '63000040'],
  中山市場: ['中山市場', '63000040'],
  松江市場: ['松江市場', '63000040'],
  龍城市場: ['龍城市場', '63000010'],
  南松市場: ['南松市場', '63000010'],
  松山市場: ['松山市場', '63000010'],
  中崙市場: ['中崙市場', '63000010'],
  錦安市場: ['錦安市場', '63000030'],
  安東市場: ['安東市場', '63000030'],
  信義市場: ['信義市場', '63000030'],
  成功中繼市場: ['成功市場', '63000030'],
  直興市場: ['直興市場', '63000070'],
  新富市場: ['新富市場', '63000070'],
  河濱二商場: ['河濱二商場', '63000070'],
  龍山商場: ['龍山商場', '63000070'],
  河濱一商場: ['河濱一商場', '63000070'],
  西寧市場: ['西寧市場', '63000070'],
  西門商場: ['西門商場', '63000070'],
  永春市場: ['永春市場', '63000020'],
  光復市場: ['光復市場', '63000020'],
  永吉市場: ['永吉市場', '63000020'],
  士林市場: ['士林市場', '63000110'],
  士東市場: ['士東市場', '63000110'],
  北投中繼市場: ['北投中繼市場', '63000120'],
  西湖市場: ['西湖市場', '63000100'],
  中研市場: ['中研市場', '63000090'],
  成德市場: ['成德市場', '63000090'],
  景美市場: ['景美市場', '63000080'],
  木柵市場: ['木柵市場', '63000080'],
  興隆市場: ['興隆市場', '63000080'],
  木新市場: ['木新市場', '63000080'],
};

/** 臺北不寫的（原因寫事實，給審核紀錄與 DATA_SOURCES） */
export const TAIPEI_CATEGORY_SKIPS: Readonly<Record<string, string>> = {
  行天宮商場: '正式資料庫沒有這個場地（清冊只有 1 攤「其他」）',
  八德市場: '正式資料庫沒有這個場地',
  南門中繼市場: '清冊寫中繼市場，市場處網站現在列的是羅斯福路一段 8 號的「南門市場」；攤數是哪個時期的不確定，先不寫',
  環南中繼市場: '清冊寫中繼市場，市場處網站現在列的是環河南路二段 245 號的「環南市場」；攤數是哪個時期的不確定，先不寫',
};

export function convertTaipeiCategories(header: readonly string[], rows: readonly (readonly string[])[]): StallDatasetResult {
  return convertCategories(
    {
      dataset: '臺北市各區公有零售市(商)場攤位數',
      source: TAIPEI_CATEGORY_SOURCE,
      asOf: TAIPEI_CATEGORY_AS_OF,
      nameColumn: '市場名稱',
      totalColumn: '總計',
      // 「蔬菜（數量）」→「蔬菜」；序號、行政區不是分類
      categoryLabel: (col) => (col === '序號' || col === '行政區' ? null : toHalfWidth(col).replace(/\(數量\)$/, '').trim() || null),
      cleanName: taipeiMarketName,
      venues: TAIPEI_CATEGORY_VENUES,
      skips: TAIPEI_CATEGORY_SKIPS,
    },
    header,
    rows,
  );
}

// 臺南市各區公有零售市場攤位數（data.gov.tw 142894，114 年底）------------------------------

export const TAINAN_CATEGORY_SOURCE: ImportSource = {
  kind: 'gov_open_data',
  title: '臺南市各區公有零售市場攤位數（114 年底）',
  publisher: '臺南市政府經濟發展局',
  url: 'https://data.gov.tw/dataset/142894',
};

/** 資料集的「114年底」那一份：2025-12-31 */
export const TAINAN_CATEGORY_AS_OF = '2025-12-31';

/**
 * 臺南的市場 → 正式資料庫的場地（行政區照臺南市公有零售市場名冊 53576）。名稱寫法不同的：
 * 西門公有零售市場＝西門市場、西門淺草＝西門淺草青春新天地、善化公有零售市場＝善化第一公有零售市場（名冊的
 * 規劃攤位數同樣是 74）、學甲／頂洲公有零售市場＝學甲／頂洲市場公有零售市場（名冊的寫法）、鹽水美食城＝鹽水觀光美食城。
 */
export const TAINAN_CATEGORY_VENUES: Readonly<Record<string, VenueTarget>> = {
  保安公有零售市場: ['保安公有零售市場', '67000370'],
  永康公有零售市場: ['永康公有零售市場', '67000310'],
  友愛公有零售市場: ['友愛公有零售市場', '67000370'],
  永樂公有零售市場: ['永樂公有零售市場', '67000370'],
  東菜市公有零售市場: ['東菜市公有零售市場', '67000370'],
  復興公有零售市場: ['復興公有零售市場', '67000370'],
  新市公有零售市場: ['新市公有零售市場', '67000200'],
  金華公有零售市場: ['金華公有零售市場', '67000330'],
  沙卡里巴公有零售市場: ['沙卡里巴公有零售市場', '67000370'],
  文華公有零售市場: ['文華公有零售市場', '67000330'],
  本淵寮公有零售市場: ['本淵寮公有零售市場', '67000350'],
  西門公有零售市場: ['西門市場', '67000370'],
  西門淺草: ['西門淺草青春新天地', '67000370'],
  崇德公有零售市場: ['崇德公有零售市場', '67000320'],
  虎尾寮公有零售市場: ['虎尾寮公有零售市場', '67000320'],
  和順公有零售市場: ['和順公有零售市場', '67000350'],
  鴨母寮公有零售市場: ['鴨母寮公有零售市場', '67000340'],
  左鎮公有零售市場: ['左鎮公有零售市場', '67000260'],
  土城公有零售市場: ['土城公有零售市場', '67000350'],
  開元公有零售市場: ['開元公有零售市場', '67000340'],
  安平公有零售市場: ['安平公有零售市場', '67000360'],
  水仙宮公有零售市場: ['水仙宮公有零售市場', '67000370'],
  仁德公有零售市場: ['仁德公有零售市場', '67000270'],
  中洲公有零售市場: ['中洲公有零售市場', '67000270'],
  歸仁公有零售市場: ['歸仁公有零售市場', '67000280'],
  新化公有零售市場: ['新化公有零售市場', '67000180'],
  關廟公有零售市場: ['關廟公有零售市場', '67000290'],
  善化公有零售市場: ['善化第一公有零售市場', '67000190'],
  山上公有零售市場: ['山上公有零售市場', '67000220'],
  中營公有零售市場: ['中營公有零售市場', '67000080'],
  下營公有零售市場: ['下營公有零售市場', '67000080'],
  大內公有零售市場: ['大內公有零售市場', '67000110'],
  六甲公有零售市場: ['六甲公有零售市場', '67000090'],
  北門公有零售市場: ['北門公有零售市場', '67000170'],
  玉井公有零售市場: ['玉井公有零售市場', '67000230'],
  白河公有零售市場: ['白河公有零售市場', '67000030'],
  西港公有零售市場: ['西港公有零售市場', '67000140'],
  後營公有零售市場: ['後營公有零售市場', '67000140'],
  中山公有零售市場: ['中山公有零售市場', '67000120'],
  光復公有零售市場: ['光復公有零售市場', '67000120'],
  佳興公有零售市場: ['佳興公有零售市場', '67000120'],
  隆田公有零售市場: ['隆田公有零售市場', '67000100'],
  東山公有零售市場: ['東山公有零售市場', '67000060'],
  安溪公有零售市場: ['安溪公有零售市場', '67000050'],
  菁寮公有零售市場: ['菁寮公有零售市場', '67000050'],
  柳營公有零售市場: ['柳營公有零售市場', '67000040'],
  小腳腿公有零售市場: ['小腳腿公有零售市場', '67000040'],
  漚汪公有零售市場: ['漚汪公有零售市場', '67000160'],
  將軍公有零售市場: ['將軍公有零售市場', '67000160'],
  麻豆市三公有零售市場: ['麻豆市三公有零售市場', '67000070'],
  麻豆市五公有零售市場: ['麻豆市五公有零售市場', '67000070'],
  新營第一公有零售市場: ['新營第一公有零售市場', '67000010'],
  新營第三公有零售市場: ['新營第三公有零售市場', '67000010'],
  學甲公有零售市場: ['學甲市場公有零售市場', '67000130'],
  頂洲公有零售市場: ['頂洲市場公有零售市場', '67000130'],
  鹽水公有零售市場: ['鹽水公有零售市場', '67000020'],
  鹽水美食城: ['鹽水觀光美食城', '67000020'],
};

export const TAINAN_CATEGORY_SKIPS: Readonly<Record<string, string>> = {
  一康公有零售市場: '正式資料庫沒有這個場地（臺南市公有零售市場名冊 53576 也沒有）',
  // 場地 2026-12-13 第一百一十包才建（中繼市場）；攤數不寫的原因見 docs/DATA_SOURCES.md「臺南市場處市場夜市巡禮的營業時間」
  楠西公有零售市場: '攤數像是改建前的數字（111～114 年都是 120 攤左右），和市場處寫的中繼市場 28 攤對不起來',
};

export function convertTainanCategories(header: readonly string[], rows: readonly (readonly string[])[]): StallDatasetResult {
  return convertCategories(
    {
      dataset: '臺南市各區公有零售市場攤位數',
      source: TAINAN_CATEGORY_SOURCE,
      asOf: TAINAN_CATEGORY_AS_OF,
      nameColumn: '市場別',
      totalColumn: '總出租數[統計]',
      // 「水果[攤位數][統計]」→「水果」；序號不是分類
      categoryLabel: (col) => (col === '序號' ? null : col.replace(/\[[^\]]*\]/g, '').trim() || null),
      cleanName: (raw) => raw.trim(),
      venues: TAINAN_CATEGORY_VENUES,
      skips: TAINAN_CATEGORY_SKIPS,
    },
    header,
    rows,
  );
}
