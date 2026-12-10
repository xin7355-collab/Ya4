/**
 * 嘉義市（10020）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場（52299）＞經濟部夜市清單（95760）。
 * - 52299（嘉義市政府，2024-10 更新）4 處，有經緯度、沒有營業時間；沒有區欄，地點也沒寫區：區照經濟部公有零售
 *   市場清單（59855）的地址（4 處都寫了「嘉義市西區…」「嘉義市東區…」，整理成 CHIAYI_MARKET_DISTRICTS），
 *   經緯度要落在那一區的範圍才用，不然改用地點找位置。東公有零售市場的經度看起來打錯一位（120.464429；離地點寫的
 *   中正路、忠孝路、光彩街 450–980 公尺，120.454429 才在城隍廟北邊）：轉檔的資料集座標核對（DATASET_COORD_MAX_STREET_M）
 *   會自動不用，改用地點估計位置、留在草稿，再用位置確認寫入包對照底圖確認（ADR-0017 補充一）。
 * - 59855 嘉義市另外 2 處（竹圍市場大樓、港坪大樓）備註寫全聯、里仁超市，不是攤販擺攤的市場；其餘 4 處的營業時間
 *   只寫「早市」「全日」，做不成營業時段：59855 不用（和臺北市、新北市一樣）。
 * - 市府沒有夜市清冊：經濟部清單的「文化路設攤區路段」照經濟部的新增。說明寫它是「本市最具代表性的夜市」，名稱用
 *   文化路夜市（原名當別名）；設攤範圍「自中正路口…至垂楊路口…」沒寫路名，地址補成「文化路(中正路至垂楊路)」，
 *   估計位置取兩個路口之間（segment）。這一段（文化路 1–170 號）雙號在東區、單號在西區，夜市跨兩區：
 *   區照伺服器用位置判的區（CHIAYI_NIGHT_MARKET_FIX；本機資料庫演練會比對）。
 */
import { type DatasetDef, cell, defineDataset, moeaNightMarkets } from './datasets';
import { type Candidate, type ReadOutput, inDistrictBox, splitNameAliases } from './national';

/** 52299 的市場 → 區（經濟部 59855 的地址寫的區） */
export const CHIAYI_MARKET_DISTRICTS: Readonly<Record<string, string>> = {
  北興公有零售市場: '西區',
  西公有零售市場: '西區',
  東公有零售市場: '東區',
  保安攤販集中場: '西區',
};

/** 「23.483295」→ 數字；不是數字回傳 null */
function degree(raw: string): number | null {
  const t = raw.normalize('NFKC').trim();
  if (!/^-?\d{1,3}\.\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export const CHIAYI_MARKETS = defineDataset(
  {
    id: '52299',
    file: '52299.csv',
    source: {
      kind: 'gov_open_data',
      title: '嘉義市公有零售市場',
      publisher: '嘉義市政府',
      url: 'https://data.gov.tw/dataset/52299',
    },
    overrides: { label: '區對照表（CHIAYI_MARKET_DISTRICTS）', names: Object.keys(CHIAYI_MARKET_DISTRICTS) },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = splitNameAliases(cell(r, '市場名稱'));
      if (!name) continue;
      const district = CHIAYI_MARKET_DISTRICTS[name];
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: '不在區對照表（CHIAYI_MARKET_DISTRICTS），不知道在哪一區' });
        continue;
      }
      const lat = degree(cell(r, '緯度'));
      const lng = degree(cell(r, '經度'));
      const point = lat !== null && lng !== null ? { lng, lat } : null;
      const coords = point && inDistrictBox(ctx, district, point) ? point : null;
      if (!coords) {
        // 三種情況分開寫：空白、看不懂、不在這一區（經緯度寫反也會落在這裡）
        const raw = [cell(r, '經度'), cell(r, '緯度')].filter(Boolean).join(', ');
        const why = point ? `經緯度（${raw}）不在${district}` : raw ? `經緯度「${raw}」看不懂` : '沒有經緯度';
        out.notes.push({ dataset: info.id, name, note: `${why}，改用地點找位置` });
      }
      const legal = name.includes('攤販集中') ? '攤販集中區' : '公有市場';
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        // 「位於中正路、忠孝路、光彩街…」：「位於」不是地址，拿掉才拆得出路名（估計位置用前兩條路的路口）
        address: cell(r, '地點').replace(/^位於/, ''),
        legal,
        kind: legal === '公有市場' ? '公有市場' : '市集場地',
        sessions: [],
        coords,
        phone: null,
      });
    }
    return out;
  },
);

/** 經濟部夜市清單的嘉義市列：名稱、地址、區（原名當別名） */
export const CHIAYI_NIGHT_MARKET_FIX: Readonly<Record<string, { name: string; address: string; district: string }>> = {
  文化路設攤區路段: { name: '文化路夜市', address: '文化路(中正路至垂楊路)', district: '東區' },
};

const MOEA_NIGHT_MARKETS = moeaNightMarkets();

/** 經濟部夜市清單（照經濟部的新增），套上 CHIAYI_NIGHT_MARKET_FIX；對照表對不到資料時轉檔會停 */
export const CHIAYI_NIGHT_MARKETS: DatasetDef = {
  ...MOEA_NIGHT_MARKETS,
  overrides: {
    label: '經濟部夜市名稱、地址對照表（CHIAYI_NIGHT_MARKET_FIX）',
    names: Object.values(CHIAYI_NIGHT_MARKET_FIX).map((f) => f.name),
  },
  read: (records, rc) => {
    const out = MOEA_NIGHT_MARKETS.read(records, rc);
    const fix = (c: Candidate): Candidate => {
      const f = CHIAYI_NIGHT_MARKET_FIX[c.name];
      if (!f) return c;
      return { ...c, name: f.name, aliases: [c.name, ...c.aliases.filter((a) => a !== f.name)], address: f.address, district: f.district };
    };
    return { ...out, candidates: out.candidates.map(fix) };
  },
};

export const CHIAYI_CITY_DATASETS: readonly DatasetDef[] = [CHIAYI_MARKETS, CHIAYI_NIGHT_MARKETS];
