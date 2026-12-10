/**
 * 高雄市（64000）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場（47007）＞民有零售市場（177856）＞攤集場名冊（47005）＞經濟部夜市清單（95760，只補資料）。
 * 市府有自己的清冊，經濟部的公有零售市場清單（59855）不用（ADR-0017 補充五：2017 年的全國清單比市府的舊）。
 * 三份都是高雄市政府經濟發展局在 data.gov.tw 的 CSV（UTF-8；2026-12 下載）：
 * - 47007（41 列：Seq、行政區域代碼、市場名稱、市場地址、電話）：名稱多半只寫「楠梓」「鼓山第一」，補成
 *   「楠梓公有零售市場」，「楠梓市場」當別名（公廁資料、地方上的叫法）。「前???金」是前金（原檔的字壞成問號；
 *   地址寫前金區）。田寮市場的地址後面寫「(沒住址/旁邊住家→為接水電)」：市場本身沒有門牌，那是旁邊住家的地址，
 *   說明拿掉、寫進審核紀錄。
 * - 177856（51 列：行政區域代碼、市場名稱、市場地址、電話）：「小港第一」補成「小港第一民有零售市場」；
 *   「亞洲高雄城」照原名（清冊就這樣寫，名稱看不出是市場，類型由資料集決定）。三民區、大社區各有一個建興市場，
 *   不同區不會合併。
 * - 47005（75 列：Seq、序號、行政區域代碼、市集名稱、地址）：多數是一段路（「六合二路（中山一路至自立二路）」）。
 *   名稱有「夜市」的類型是夜市，其他是市集場地；名稱沒有攤、市集、夜市、早市、市場的（「觀音山」「五甲國宅」）
 *   補上「攤販臨時集中場」（名冊裡每一筆都是攤集場），原名當別名。
 * - 95760（經濟部夜市清單）高雄 16 列：只補別名與營業時間（市府的名冊沒寫時間），類型改成夜市。名稱寫法和名冊
 *   不同、名稱鍵對不上的三個用對照表（KAOHSIUNG_NIGHT_MARKET_MATCH）。
 * 區：行政區域代碼（內政部 8 碼）換區名，不看地址（47005 後面幾列的地址沒寫區）。
 * 電話：清冊只寫 7 碼（「351-1036」），補區碼 07；寫兩支的取第一支；「無」當沒有。
 * 座標：高雄市門牌檔（177859）下載不到（docs/DATA_SOURCES.md「全國」），用環境部公廁資料（toilets.ts）。
 */
import { type DatasetDef, cell, defineDataset, moeaNightMarkets } from './datasets';
import {
  type LegalBasis,
  type ReadOutput,
  type SourceInfo,
  type VenueKind,
  districtOfDoorplateCode,
  officePhone,
  splitNameAliases,
} from './national';

const PUBLISHER = '高雄市政府經濟發展局';

const source = (id: string, title: string): SourceInfo => ({
  kind: 'gov_open_data',
  title,
  publisher: PUBLISHER,
  url: `https://data.gov.tw/dataset/${id}`,
});

/** 清冊的電話（「351-1036」「588-4660 583-0012」「無」）→ App 的寫法：補區碼 07、只取第一支；看不懂回傳 null */
export function kaohsiungPhone(raw: string): string | null {
  const first = raw.normalize('NFKC').trim().split(/[\s,，、/／]+/)[0] ?? '';
  if (/^0\d/.test(first)) return officePhone(first);
  return /^\d{3,4}-?\d{4}$/.test(first) ? officePhone(`07-${first}`) : null;
}

/** 名稱的錯字：清冊的寫法 → 正確的（錯字不當別名） */
export const KAOHSIUNG_NAME_FIX: Readonly<Record<string, string>> = { '前???金': '前金' };

/**
 * 地址後面的說明（不是地址的一部分）：名稱（整理後的）→ [地址裡的說明原文, 審核紀錄的備註]。
 * 地址裡找不到這段說明（清冊改了寫法）時轉檔停下來。
 */
export const KAOHSIUNG_ADDRESS_NOTES: Readonly<Record<string, readonly [text: string, note: string]>> = {
  田寮市場: [
    '(沒住址/旁邊住家→為接水電)',
    '清冊的地址後面寫「(沒住址/旁邊住家→為接水電)」：市場本身沒有門牌，地址是旁邊住家的（接水電用），位置要確認',
  ],
};

/** 民有零售市場清冊裡要補完整名稱的（各區都可能有「第一」） */
export const KAOHSIUNG_PRIVATE_NAME_FIX: Readonly<Record<string, string>> = { 小港第一: '小港第一民有零售市場' };

/**
 * 經濟部夜市清單的名稱 → 攤集場名冊的名稱（寫法不同、名稱鍵對不上的）。
 * 「三民街」：名稱開頭是區名（三民區），名冊的「三民街攤販臨時集中場」拿掉區名後的名稱鍵和它不一樣
 */
export const KAOHSIUNG_NIGHT_MARKET_MATCH: Readonly<Record<string, string>> = {
  興中路: '興中一路攤販臨時集中場',
  保安宮: '十全保安宮攤販臨時集中場',
  三民街: '三民街攤販臨時集中場',
};

interface MarketListSpec {
  id: string;
  title: string;
  legal: LegalBasis;
  kind: VenueKind;
  /** 清冊的名稱 → 名稱＋別名（補「公有零售市場」這種） */
  names: (raw: string) => { name: string; aliases: string[] };
  overrides: { label: string; names: readonly string[] };
}

/** 公有、民有零售市場清冊（同一種格式：行政區域代碼、市場名稱、市場地址、電話） */
function marketList(spec: MarketListSpec): DatasetDef {
  return defineDataset(
    { id: spec.id, file: `${spec.id}.csv`, source: source(spec.id, spec.title), overrides: spec.overrides },
    (records, { ctx }, info) => {
      const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
      for (const r of records) {
        const raw = cell(r, '市場名稱');
        if (!raw) continue;
        const { name, aliases } = spec.names(raw);
        const district = districtOfDoorplateCode(ctx, cell(r, '行政區域代碼'));
        if (!district) {
          out.skipped.push({ dataset: info.id, name, reason: `行政區域代碼「${cell(r, '行政區域代碼')}」不是高雄市的區` });
          continue;
        }
        let address = cell(r, '市場地址');
        const fix = KAOHSIUNG_ADDRESS_NOTES[name];
        if (fix) {
          if (!address.includes(fix[0])) {
            throw new Error(`高雄市地址說明對照表：「${name}」的地址「${address}」裡沒有「${fix[0]}」（清冊可能改了寫法，請更新對照表）`);
          }
          address = address.replace(fix[0], '').trim();
          out.notes.push({ dataset: info.id, name, note: fix[1] });
        }
        if (KAOHSIUNG_NAME_FIX[raw] !== undefined) {
          out.notes.push({ dataset: info.id, name, note: `清冊的名稱寫「${raw}」（字壞了），照地址的區改成「${name}」` });
        }
        out.candidates.push({
          dataset: info.id,
          source: info.source,
          name,
          aliases,
          district,
          address,
          legal: spec.legal,
          kind: spec.kind,
          sessions: [],
          coords: null,
          phone: kaohsiungPhone(cell(r, '電話')),
        });
      }
      return out;
    },
  );
}

/** 公有零售市場的名稱：「楠梓」→「楠梓公有零售市場」（「楠梓市場」當別名）；「旗后觀光市場」照原名 */
export function kaohsiungPublicName(raw: string): { name: string; aliases: string[] } {
  const own = splitNameAliases(KAOHSIUNG_NAME_FIX[raw] ?? raw);
  if (!own.name || own.name.endsWith('市場')) return own;
  return { name: `${own.name}公有零售市場`, aliases: [`${own.name}市場`, ...own.aliases] };
}

/** 民有零售市場的名稱：只有對照表裡的補名稱（「小港第一」），其他照原名（「亞洲高雄城」） */
export function kaohsiungPrivateName(raw: string): { name: string; aliases: string[] } {
  const own = splitNameAliases(raw);
  const full = KAOHSIUNG_PRIVATE_NAME_FIX[own.name];
  if (!full) return own;
  return { name: full, aliases: [`${own.name}市場`, ...own.aliases] };
}

export const KAOHSIUNG_PUBLIC_MARKETS = marketList({
  id: '47007',
  title: '高雄市公有零售市場',
  legal: '公有市場',
  kind: '公有市場',
  names: kaohsiungPublicName,
  overrides: {
    label: '高雄市公有零售市場對照表（名稱錯字、地址說明）',
    names: [...Object.values(KAOHSIUNG_NAME_FIX).map((n) => kaohsiungPublicName(n).name), ...Object.keys(KAOHSIUNG_ADDRESS_NOTES)],
  },
});

export const KAOHSIUNG_PRIVATE_MARKETS = marketList({
  id: '177856',
  title: '高雄市民有零售市場',
  legal: '民有市場',
  kind: '民有市場',
  names: kaohsiungPrivateName,
  overrides: { label: '高雄市民有零售市場名稱對照表', names: Object.values(KAOHSIUNG_PRIVATE_NAME_FIX) },
});

/** 攤集場名冊的名稱沒有這些字的，補上「攤販臨時集中場」 */
const STALL_NAME_RE = /攤|市集|夜市|早市|市場/;

/** 攤集場名冊的名稱：「觀音山」→「觀音山攤販臨時集中場」（原名當別名）；名稱有「夜市」的類型是夜市 */
export function kaohsiungStallZone(raw: string): { name: string; aliases: string[]; kind: VenueKind; schedule: string | null } {
  const text = raw.normalize('NFKC');
  // 「德昌夜市(週二場)」：括號寫的是哪一天的場次，不是別名；寫進審核紀錄
  const schedule = /\((週[一二三四五六日](?:[、,]?[一二三四五六日])*場)\)/.exec(text)?.[1] ?? null;
  const own = splitNameAliases(text);
  const name = STALL_NAME_RE.test(own.name) ? own.name : `${own.name}攤販臨時集中場`;
  const aliases = name === own.name ? own.aliases : [own.name, ...own.aliases];
  return { name, aliases, kind: name.includes('夜市') ? '夜市' : '市集場地', schedule };
}

export const KAOHSIUNG_STALL_ZONES = defineDataset(
  { id: '47005', file: '47005.csv', source: source('47005', '高雄市攤集場名冊') },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const raw = cell(r, '市集名稱');
      if (!raw) continue;
      const { name, aliases, kind, schedule } = kaohsiungStallZone(raw);
      const district = districtOfDoorplateCode(ctx, cell(r, '行政區域代碼'));
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `行政區域代碼「${cell(r, '行政區域代碼')}」不是高雄市的區` });
        continue;
      }
      if (schedule) out.notes.push({ dataset: info.id, name, note: `名稱寫「${schedule}」；名冊沒寫營業時間，沒有營業時段` });
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: cell(r, '地址'),
        legal: '攤販集中區',
        kind,
        sessions: [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

export const KAOHSIUNG_DATASETS: readonly DatasetDef[] = [
  KAOHSIUNG_PUBLIC_MARKETS,
  KAOHSIUNG_PRIVATE_MARKETS,
  KAOHSIUNG_STALL_ZONES,
  moeaNightMarkets({ enrichOnly: true, matchNames: KAOHSIUNG_NIGHT_MARKET_MATCH }),
];
