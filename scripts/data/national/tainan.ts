/**
 * 臺南市（67000）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場名冊（53576）＞民有市場名冊（53577）＞已取得設置許可夜市名冊（53634）＞
 * 經濟部夜市清單（95760，只補資料、不新增）。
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
import { type ReadOutput, districtOf, districtOfDoorplateCode, officePhone, splitNameAliases } from './national';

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

export const TAINAN_DATASETS: readonly DatasetDef[] = [
  TAINAN_MARKETS,
  TAINAN_PRIVATE_MARKETS,
  TAINAN_NIGHT_MARKETS,
  moeaNightMarkets({ enrichOnly: true, matchNames: TAINAN_NIGHT_MARKET_MATCH }),
];
