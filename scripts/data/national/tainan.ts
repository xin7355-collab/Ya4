/**
 * 臺南市（67000）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場名冊（53576）＞民有市場名冊（53577）＞已取得設置許可夜市名冊（53634）＞
 * 市場處列管集合攤販名冊（tainan-roster；檔案後半）＞經濟部夜市清單（95760，只補資料、不新增）。
 * - 53576 的地址分成「里」與「街路門牌」兩欄，鄉下的市場只寫「1號」「佳里興457號」：接成「南洲里1號」，
 *   這種沒有路名的地址由 addressCandidates（drafts.ts）拆成「里＋地區」「只有地區」「只有里」幾組去對門牌，
 *   同號的門牌分散太遠（兩個聚落都有）就不算，改用整個里估計位置。資料集有兩個 CSV（電話寫法不同），
 *   用第一個（res1；永樂市場的地址
 *   「國華街三段123-234號」第二個寫成「234號」，234 是攤位數，看起來是打錯）。
 * - 53634 的營業時間只寫星期（「每周三六」），經濟部清單有時間，合併時換成經濟部的（upgradesUntimed）。
 *   許可路段是很長的路段說明，地址取第一段（路名、起訖）。
 * - 經濟部的公有零售市場清單（59855）是 2017 年的，比市府名冊舊，不用。
 */
import { cleanText } from '../taichung/drafts';

import { type DatasetDef, cell, defineDataset, moeaNightMarkets, nightMarketDays, session } from './datasets';
import {
  type CountyContext,
  type ReadOutput,
  type VenueKind,
  districtOf,
  districtOfDoorplateCode,
  officePhone,
  splitNameAliases,
} from './national';

/** 公有市場名冊的「里」＋「街路門牌」→ 地址（門牌欄已經寫了里的不重複） */
export function tainanMarketAddress(village: string, street: string): string {
  const v = cleanText(village);
  const s = cleanText(street);
  if (!v || s.startsWith(v)) return s;
  return `${v}${s}`;
}

export const TAINAN_MARKETS = defineDataset(
  {
    id: '53576',
    file: '53576.csv',
    source: {
      kind: 'gov_open_data',
      title: '臺南市公有零售市場名冊',
      publisher: '臺南市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/53576',
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = splitNameAliases(cell(r, '市集名稱'));
      if (!name) continue;
      const status = cell(r, '營業狀況');
      if (status !== '營業中') {
        out.skipped.push({ dataset: info.id, name, reason: `營業狀況是「${status || '空白'}」，不是營業中` });
        continue;
      }
      const district = districtOfDoorplateCode(ctx, cell(r, 'AreaCode'));
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `看不懂行政區代碼「${cell(r, 'AreaCode')}」` });
        continue;
      }
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: tainanMarketAddress(cell(r, 'Village'), cell(r, 'StreetDoorPlate')),
        legal: '公有市場',
        kind: '公有市場',
        sessions: [],
        coords: null,
        phone: officePhone(cell(r, '連絡電話')),
      });
    }
    return out;
  },
);

export const TAINAN_PRIVATE_MARKETS = defineDataset(
  {
    id: '53577',
    file: '53577.csv',
    source: {
      kind: 'gov_open_data',
      title: '臺南市民有市場名冊',
      publisher: '臺南市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/53577',
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      // 「崇義黃昏市場(公辦民營)」：括號是經營方式，不是別名
      const { name, aliases } = splitNameAliases(cell(r, '市場名稱'));
      if (!name) continue;
      const district = districtOf(cell(r, '區域'), ctx);
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `看不懂行政區「${cell(r, '區域')}」` });
        continue;
      }
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: cell(r, '地點'),
        legal: '民有市場',
        kind: '民有市場',
        sessions: [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

/**
 * 許可路段（「(一)星期三：臺南市民族路和台3 線交叉路口至…(雙側)止、…」）→ 地址：拿掉開頭的「(一)星期三：」
 * 與「臺南市」，取第一段（頓號、句號、分號、逗號之前）。整段說明有幾百字，場地頁的地址只放第一段的路名與起訖。
 */
export function tainanNightAddress(raw: string): string {
  const t = cleanText(raw)
    .replace(/\s+/g, '')
    .replace(/^[(（][一二三四五六七八九十]+[)）]/, '')
    .replace(/^星期[一二三四五六日]+[：:]/, '')
    .replace(/^(?:臺南市|台南市)/, '');
  const first = t.split(/[、。；;，,]/)[0] ?? '';
  // 「金和路：北側(…)」這種：冒號只是分隔，拿掉
  return first.replace(/[：:]/g, '').replace(/止$/, '');
}

export const TAINAN_NIGHT_MARKETS = defineDataset(
  {
    id: '53634',
    file: '53634.csv',
    source: {
      kind: 'gov_open_data',
      title: '臺南市已取得設置許可夜市名冊',
      publisher: '臺南市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/53634',
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = splitNameAliases(cell(r, '夜市名稱'));
      if (!name) continue;
      const district = districtOfDoorplateCode(ctx, cell(r, '地址-行政區域代碼'));
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `看不懂行政區代碼「${cell(r, '地址-行政區域代碼')}」` });
        continue;
      }
      const days = nightMarketDays(cell(r, '營業時間'));
      if (!days) out.notes.push({ dataset: info.id, name, note: `營業時間「${cell(r, '營業時間')}」看不懂，沒有營業時段` });
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: tainanNightAddress(cell(r, '許可路段或區域')),
        legal: '合法夜市',
        kind: '夜市',
        sessions: days ? [session('', '', days.recurrence, days.note, '夜市')] : [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

/** 經濟部夜市清單的臺南市名稱 → 市府夜市名冊（53634）的寫法 */
export const TAINAN_NIGHT_MARKET_MATCH: Readonly<Record<string, string>> = {
  學甲傳統夜市: '學甲夜市',
};

// ---------------------------------------------------------------------------
// 市場處「臺南市列管集合攤販名冊」
// ---------------------------------------------------------------------------
//
// 輸入是名冊 PDF（115 年 11 月更新；2026-12-01 放上市場處網站「市場夜市名冊」）的表格整理成的 JSON
// （tainan-vendor-roster.json：[{no, area, name, address, hours}]，原文不改，只把儲存格裡的換行接起來）。
// - 名冊 46 處：32 處是已取得設置許可夜市名冊（53634）的夜市（名稱一樣，或 TAINAN_ROSTER_MATCH 寫明），合併時
//   53634 優先（名稱、合法性、地址、時段照 53634），名冊的名稱當別名；另外 14 處是市場處列管、沒有取得設置
//   許可的：臺南市攤販管理自治條例（2026-10-01 修正施行）讓 102 年 7 月 8 日前就營業、經市場處列管、但拿不到
//   設置許可的集合攤販申請「納管」，列管不等於許可。收、標「合法性未查證」（ADR-0021），類型「夜市」
//   （府中街市集是「市集場地」）。
// - 「區別」欄是合併儲存格：PDF 抽出來的區名印在合併範圍的中間那一列（第 1 列大東東夜市是空的、區名在第 2 列），
//   所以區看營業地址開頭的「臺南市○○區」，地址沒寫區的由 TAINAN_ROSTER_FIXES 寫。區別欄有寫、但和地址的區
//   不同的不收（表格抽錯了）。
// - 營業時間只寫星期（「每週四、日」）：做成沒有時刻的夜市時段（和 53634 一樣；經濟部清單有時刻的會換成經濟部的）。
// - 對照表看著營業地址寫的（地址改寫、不收的原因），記下當時的地址：名冊改了地址，那一列不收、轉檔會停。

/** 市場處網站「市場夜市名冊」頁（名冊 PDF 的下載網址每次更新都會變，場地頁的出處放這一頁） */
export const TAINAN_ROSTER_PAGE_URL = 'https://marketoffice.tainan.gov.tw/News.aspx?n=24453&sms=18848';

/** 名冊的名稱、地址比對用的寫法：全形轉半形、拿掉空白 */
export const tainanRosterKey = (raw: string) => cleanText(raw.normalize('NFKC')).replace(/\s+/g, '');

/** 地址開頭的「(一)」「星期三：」「臺南市」（玉井夜市：「(一)星期三：臺南市玉井區民族路…」） */
function tainanRosterBody(raw: string): string {
  return cleanText(raw)
    .replace(/\s+/g, '')
    .replace(/^[(（][一二三四五六七八九十]+[)）]/, '')
    .replace(/^星期[一二三四五六日]+[：:]/, '')
    .replace(/^(?:臺南市|台南市)/, '');
}

/** 營業地址開頭的區（「臺南市安平區郡平路…」→ 安平區）；沒寫區回傳 null */
export function tainanRosterDistrict(address: string, ctx: CountyContext): string | null {
  const body = tainanRosterBody(address);
  const byLength = [...ctx.region.districts].sort((a, b) => b.length - a.length);
  return byLength.find((d) => body.startsWith(d)) ?? null;
}

/** 地址上限（App 匯入的地址最多 200 字） */
const ROSTER_ADDRESS_MAX = 200;

/**
 * 營業地址 → App 的地址：臺南市＋區＋地址（地址自己寫了區的不重複），標點照名冊原文、只拿掉空白。
 * 分好幾段寫（「(一)…。(二)…」）或超過 200 字的（仁和夜市、玉井夜市，都是 53634 的夜市，地址照 53634）
 * 只留第一段，和 tainanNightAddress 一樣。
 */
export function tainanRosterAddress(raw: string, district: string): string {
  const body = tainanRosterBody(raw);
  const rest = body.startsWith(district) ? body.slice(district.length) : body;
  const full = `臺南市${district}${rest}`;
  if (!/[(（][二三四五六七八九十][)）]/.test(rest) && [...full].length <= ROSTER_ADDRESS_MAX) return full;
  const first = tainanNightAddress(raw);
  return `臺南市${first.startsWith(district) ? first : `${district}${first}`}`;
}

/** 名冊上的名稱 → 53634（App）的寫法（同一個夜市，名冊寫法不同的；合併時名冊的名稱變成別名） */
export const TAINAN_ROSTER_MATCH: Readonly<Record<string, string>> = {
  鄭仔寮花園夜市: '花園夜市',
  下營夜市: '新下營夜市',
  安中傳統夜市: '安中夜市',
  學甲傳統夜市: '學甲夜市',
};

/** 名冊的一列要怎麼收（不寫＝照名冊） */
export interface TainanRosterFix {
  /** 名冊的名稱 */
  roster: string;
  /** 名冊的營業地址（原文）：名冊改了地址，這一列不收、轉檔會停 */
  address: string;
  /** 營業地址沒寫區的 */
  district?: string;
  /** App 的地址（名冊寫錯的） */
  fixAddress?: string;
  kind?: VenueKind;
  /** 營業時段的備註（名冊的營業時間還寫了星期以外的事） */
  sessionNote?: string;
  /** 審核紀錄要寫的話（為什麼這樣收） */
  note?: string;
}

/** 名冊上不收的一列 */
export interface TainanRosterSkip {
  roster: string;
  /** 名冊的營業地址（原文）：原因是看著地址寫的，名冊改了地址時轉檔會停 */
  address: string;
  /** 原因（寫進審核紀錄「不收的列」） */
  reason: string;
}

/** 名冊的區、地址、類型要改的（2026-12-12 逐列看過；名冊改版對不到時轉檔會停） */
export const TAINAN_ROSTER_FIXES: readonly TainanRosterFix[] = [
  {
    roster: '中洲寮夜市',
    address: '臺南市安昌街174巷、安昌街174巷79弄、長和路二段12巷261弄及府城客運停車場所圍之區域',
    district: '安南區',
  },
  {
    roster: '太子廟夜市',
    address: '臺南市長興四街和太子路交叉口至太子南路和太子路交叉口(北側)、太子南路和太子路交叉口至太子路517號(南側)',
    district: '仁德區',
  },
  {
    roster: '禹帝宮鹽行夜市',
    address:
      '臺南市鹽行路(仁愛街至鹽行路100巷61弄巷口之部分路段)、鹽洲一街(鹽行路至鹽洲一街63巷巷口)、' +
      '鹽洲二街(鹽洲一街63巷巷口至鹽洲二街111巷之部分路段)',
    district: '永康區',
  },
  {
    roster: '土城聖母廟夜市',
    address: '臺南市安南區城北路160號(正統鹿耳門聖母廟廣場)',
    fixAddress: '臺南市安南區城安路160號(正統鹿耳門聖母廟廣場)',
    note:
      '名冊寫「城北路160號(正統鹿耳門聖母廟廣場)」：城北路158、162號離聖母廟約 460 公尺；門牌檔的城安路160號' +
      '就在國土測繪中心底圖標的正統鹿耳門聖母廟，地址改寫城安路160號',
  },
  {
    roster: '府中街市集',
    address: '臺南市中西區府中街（南門路至開山路）',
    kind: '市集場地',
    sessionNote: '名冊寫「每周六、日及有連續休假之國定假日」：連假的國定假日也有，請向管理單位確認',
    note: '名稱是市集、不是夜市：類型「市集場地」；名冊沒寫時刻，時段類型「其他」',
  },
];

/** 名冊上不收的（2026-12-12；名冊改版對不到時轉檔會停） */
export const TAINAN_ROSTER_SKIP: readonly TainanRosterSkip[] = [
  {
    roster: '灣裡夜市',
    address: '臺南市南區灣裡路209號',
    reason:
      '營業地址就是 App 的「灣裡市場」（民有市場，灣裡路209號）：市府 2026-11-25 灣裡市場新建工程動土（預計 117 年完工），' +
      '夜市施工期間在不在原地、搬到哪裡查不到，先不收',
  },
];

const TAINAN_ROSTER_FIX_BY_NAME = new Map(TAINAN_ROSTER_FIXES.map((f) => [tainanRosterKey(f.roster), f]));
const TAINAN_ROSTER_SKIP_BY_NAME = new Map(TAINAN_ROSTER_SKIP.map((s) => [tainanRosterKey(s.roster), s]));

export const TAINAN_VENDOR_ROSTER = defineDataset(
  {
    id: 'tainan-roster',
    file: 'tainan-vendor-roster.json',
    source: {
      kind: 'official_site',
      title: '臺南市列管集合攤販名冊（115 年 11 月更新，市場處網站「市場夜市名冊」）',
      publisher: '臺南市市場處',
      url: TAINAN_ROSTER_PAGE_URL,
    },
    overrides: {
      label: '臺南市列管集合攤販名冊對照表（TAINAN_ROSTER_FIXES、TAINAN_ROSTER_SKIP、TAINAN_ROSTER_MATCH）',
      names: [
        ...TAINAN_ROSTER_FIXES.map((f) => tainanRosterKey(f.roster)),
        ...TAINAN_ROSTER_SKIP.map((s) => tainanRosterKey(s.roster)),
        ...Object.keys(TAINAN_ROSTER_MATCH),
      ],
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const name = tainanRosterKey(cell(r, 'name'));
      if (!name) continue;
      const address = cell(r, 'address');
      const fix = TAINAN_ROSTER_FIX_BY_NAME.get(name);
      const skip = TAINAN_ROSTER_SKIP_BY_NAME.get(name);
      const expected = fix?.address ?? skip?.address;
      if (expected !== undefined && tainanRosterKey(expected) !== tainanRosterKey(address)) {
        // 名稱加上「（地址改了）」：對照表那一列就對不到任何一筆，轉檔會停（staleOverrides），不讓舊的地址默默留著
        out.skipped.push({
          dataset: info.id,
          name: `${name}（地址改了）`,
          reason: `名冊的營業地址和對照表記的不一樣（記的是「${expected}」，現在是「${address || '空白'}」）：要重新看 TAINAN_ROSTER_FIXES、TAINAN_ROSTER_SKIP`,
        });
        continue;
      }
      if (skip) {
        out.skipped.push({ dataset: info.id, name, reason: skip.reason });
        continue;
      }
      const district = tainanRosterDistrict(address, ctx) ?? fix?.district ?? null;
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `營業地址「${address || '空白'}」看不出區：要在 TAINAN_ROSTER_FIXES 寫區` });
        continue;
      }
      const area = tainanRosterKey(cell(r, 'area'));
      if (area && area !== district) {
        out.skipped.push({
          dataset: info.id,
          name,
          reason: `區別欄寫「${area}」、營業地址是${district}：名冊的表格可能抽錯了，要重新看`,
        });
        continue;
      }
      const hours = cell(r, 'hours');
      const days = nightMarketDays(hours);
      if (!days) out.notes.push({ dataset: info.id, name, note: `營業時間「${hours || '空白'}」看不懂，沒有營業時段` });
      const kind = fix?.kind ?? '夜市';
      const note = [days?.note, fix?.sessionNote].filter(Boolean).join('；');
      out.notes.push({ dataset: info.id, name, note: `名冊第 ${cell(r, 'no') || '?'} 列營業地址：${address}` });
      if (fix?.note) out.notes.push({ dataset: info.id, name, note: fix.note });
      const matchName = TAINAN_ROSTER_MATCH[name];
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        ...(matchName ? { matchName } : {}),
        aliases: [],
        district,
        address: fix?.fixAddress ?? tainanRosterAddress(address, district),
        legal: '合法性未查證',
        kind,
        sessions: days ? [session('', '', days.recurrence, note, kind === '夜市' ? '夜市' : undefined)] : [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

export const TAINAN_DATASETS: readonly DatasetDef[] = [
  TAINAN_MARKETS,
  TAINAN_PRIVATE_MARKETS,
  TAINAN_NIGHT_MARKETS,
  TAINAN_VENDOR_ROSTER,
  moeaNightMarkets({ enrichOnly: true, matchNames: TAINAN_NIGHT_MARKET_MATCH }),
];
