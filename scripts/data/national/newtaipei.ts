/**
 * 新北市（65000）市場處網站的讀法：「迺夜市」與「公有零售市場」（npm run data:national；共用的讀法工具在
 * datasets.ts，共用步驟在 national.ts；新北市的兩份清冊讀法在 datasets.ts）。「公有零售市場」的說明在檔案後半。
 *
 * 「迺夜市」：輸入是市場處網站的夜市清單與每個夜市的頁面整理成的 JSON（ntpc-night-markets.json：
 * [{title, hours, range, stalls, basis, updated, url}]，頁面上的原文不改；怎麼取得見 docs/DATA_SOURCES.md
 * 「新北市政府市場處的夜市」）。
 * - 標題「板橋區新興夜市（合法夜市）」：開頭是區，括號是市場處的分類。
 * - 「合法夜市」（市場處寫核准設置或公告在案的）收成合法夜市。
 * - 「列管夜市」是市場處列冊管理、沒有取得設置許可的夜市（新北市集合攤販管理辦法要申請營業許可），不是合法夜市。
 *   2026-12-11 不收；2026-12-12 起收、標「合法性未查證」（ADR-0021：有政府來源、有管理單位就收，合法性照證據標，
 *   沒有可以選的分類時不猜一個；「政府列管」要不要新增分類等創辦人決定）。市場處的分類寫進審核紀錄。
 * - 地址＝新北市＋區＋營業範圍（「南雅東路1至87號、2至120號」；營業範圍自己寫了區的不重複）。營業範圍是一段路，
 *   門牌比對換不到一個點：位置用標定檔（VL_NAT_PINS）。
 * - 一個夜市一個資料來源（那個夜市的頁面），場地頁點出處直接到那一頁；時段的出處也是那一頁。
 * - 營業時間照夜市清單的讀法（nightMarketSessions；「每日下午4時至凌晨12時」「每週二、五、六下午4時30分至
 *   晚間9時30分」「每周三、五、六及日…」），推定的備註寫「市場處資料」，不寫成經濟部。
 * - 攤數、核准文號、頁面更新日只寫進審核紀錄（notes），不進 App（App 沒有對應的欄位）。
 */
import { type SessionDraft, cleanText } from '../taichung/drafts';

import {
  type SessionSpec,
  MON_OFF,
  cell,
  defineDataset,
  districtInAddress,
  nightMarketSessions,
  session,
  withCandidateFixes,
} from './datasets';
import {
  type CountyContext,
  type LegalBasis,
  type ReadOutput,
  type SourceInfo,
  parseTimeRanges,
  recurrenceFromClosedDays,
  sessionOf,
} from './national';

export const NTPC_MARKET_OFFICE = '新北市政府市場處';
/** 市場處網站「迺夜市」的清單頁（全市，分頁） */
export const NTPC_NIGHT_LIST_URL = 'https://www.newtaipeimarket.ntpc.gov.tw/tc/mapNight.aspx?mid=26&id=74';
// 夜市頁、市場頁（同一種頁面）：清單頁的連結後面還有「&param=…」（記錄從哪一頁點進來），拿掉也開得到同一頁：
// App 的出處用短的
const NTPC_DETAIL_PAGE_RE =
  /^https:\/\/www\.newtaipeimarket\.ntpc\.gov\.tw\/tc\/mapDetail\.aspx\?mid=26&id=\d{1,6}&chk=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// NFKC 會把全形括號換成半形，兩種都認
const NTPC_NIGHT_TITLE_RE = /^(.+?)[（(](合法夜市|列管夜市)[）)]$/;

export type NtpcNightStatus = '合法夜市' | '列管夜市';

/** 標題「板橋區新興夜市（合法夜市）」→ 區、名稱、市場處的分類；看不懂（沒有區、分類不是這兩種）回傳 null */
export function ntpcNightTitle(
  title: string,
  ctx: CountyContext,
): { district: string; name: string; status: NtpcNightStatus } | null {
  const m = NTPC_NIGHT_TITLE_RE.exec(cleanText(title.normalize('NFKC')).replace(/\s+/g, ''));
  if (!m?.[1] || !m[2]) return null;
  const rest = m[1];
  const district = districtInAddress(rest, ctx);
  if (!district || !rest.startsWith(district)) return null;
  const name = rest.slice(district.length);
  if (name.length < 2) return null;
  return { district, name, status: m[2] as NtpcNightStatus };
}

/** 市場處的分類 → App 的合法性：列管夜市沒有取得設置許可，App 沒有對應的分類，標未查證（ADR-0021） */
export const NTPC_NIGHT_LEGAL: Readonly<Record<NtpcNightStatus, LegalBasis>> = {
  合法夜市: '合法夜市',
  列管夜市: '合法性未查證',
};

/**
 * 營業範圍當地址。營業範圍自己寫了區（「淡水區沙崙路181巷6弄」）：不重複寫區。
 * 分單雙號寫的（民安街夜市「單號：民安街…；雙號：…」）不是路名開頭：整段放括號，免得變成「新北市中和區單號：…」
 */
export function ntpcNightAddress(district: string, range: string): string {
  const r = range.trim();
  if (/^[單雙]號[:：]/.test(r)) return `新北市${district}（${r}）`;
  return `新北市${district}${r.startsWith(district) ? r.slice(district.length) : r}`;
}

/**
 * 市場處網站「迺夜市」。App 已經有的三個是經濟部夜市清單（2018 年）寫入的：名稱照 App 的（市場處的名稱當別名；
 * 改了名稱就是另一個場地），營業時段換成市場處寫明營業日的。湳雅、樂華是合法夜市；興仁（市場處寫「興仁花園夜市」）
 * 市場處列為列管夜市，App 那一筆的分類用寫入包的分類調整改成合法性未查證（ADR-0021 補充一）。
 */
const NTPC_NIGHT_MARKETS_RAW = defineDataset(
  {
    id: 'ntpc-night',
    file: 'ntpc-night-markets.json',
    source: { kind: 'official_site', title: '新北市政府市場處「迺夜市」', publisher: NTPC_MARKET_OFFICE, url: NTPC_NIGHT_LIST_URL },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const title = cell(r, 'title');
      if (!title) continue;
      const parsed = ntpcNightTitle(title, ctx);
      if (!parsed) {
        out.skipped.push({ dataset: info.id, name: title, reason: '標題看不出區、名稱或市場處的分類（合法夜市／列管夜市）' });
        continue;
      }
      const { district, name, status } = parsed;
      const url = cell(r, 'url');
      if (!NTPC_DETAIL_PAGE_RE.test(url)) {
        out.skipped.push({ dataset: info.id, name, reason: `頁面網址不是市場處網站的夜市頁（${url || '空白'}）` });
        continue;
      }
      const range = cell(r, 'range');
      if (!range) {
        out.skipped.push({ dataset: info.id, name, reason: '頁面沒寫營業範圍，不知道在哪裡' });
        continue;
      }
      const hours = cell(r, 'hours');
      const parsedHours = nightMarketSessions(hours, name, '市場處資料');
      if (parsedHours.problem) out.notes.push({ dataset: info.id, name, note: `${parsedHours.problem}，沒有營業時段` });
      const facts = [
        cell(r, 'stalls') && `攤數${cell(r, 'stalls')}`,
        cell(r, 'basis') && `設置依據${cell(r, 'basis')}`,
        cell(r, 'updated') && `頁面更新日 ${cell(r, 'updated')}`,
      ].filter(Boolean);
      if (facts.length > 0) out.notes.push({ dataset: info.id, name, note: `市場處頁面：${facts.join('；')}（App 沒有對應欄位，只記在這裡）` });
      if (status === '列管夜市') {
        out.notes.push({
          dataset: info.id,
          name,
          note: '市場處列為「列管夜市」：列冊管理、沒有取得設置許可，不是合法夜市；收錄、標「合法性未查證」（ADR-0021）',
        });
      }
      out.candidates.push({
        dataset: info.id,
        source: { kind: 'official_site', title: `${info.source.title}：${name}`, publisher: NTPC_MARKET_OFFICE, url },
        name,
        aliases: [],
        district,
        address: ntpcNightAddress(district, range),
        legal: NTPC_NIGHT_LEGAL[status],
        kind: '夜市',
        sessions: parsedHours.sessions,
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

export const NTPC_NIGHT_MARKETS = withCandidateFixes(NTPC_NIGHT_MARKETS_RAW, '市場處夜市名稱對照（App 已有的名稱）', {
  湳雅觀光夜市: { name: '板橋湳雅夜市' },
  興仁花園夜市: { name: '興仁夜市' },
});

/**
 * 經濟部夜市清單（95760）新北市不收的（原因寫進審核紀錄）。
 * 興仁夜市：經濟部清單（2018 年）的市集特色寫「105年申請營業許可通過」，但新北市集合攤販管理辦法的營業許可只有
 * 三年，市場處網站（113 年 8 月更新）現在把它（興仁花園夜市）列為「列管夜市」：照市場處目前的分類，用市場處那一頁
 * （合法性未查證，ADR-0021），不用經濟部的這一列。
 */
export const NTPC_MOEA_NIGHT_EXCLUDE: Readonly<Record<string, string>> = {
  興仁夜市:
    '新北市政府市場處「迺夜市」（113 年 8 月更新）把它（興仁花園夜市，保安街2段70號）列為「列管夜市」，不是合法夜市。' +
    '經濟部清單（2018 年）寫 105 年申請營業許可通過，但營業許可期間只有三年（新北市集合攤販管理辦法），照市場處目前的分類' +
    '用市場處那一頁（合法性未查證），不用這一列；營業日市場處寫每週三、五、六、日，經濟部清單是週三至週日',
};

// ---------------------------------------------------------------------------
// 市場處網站「公有零售市場」（每個市場一頁）：營業時間
// ---------------------------------------------------------------------------
//
// 輸入是清單頁（5 頁）與 46 個市場頁整理成的 JSON（ntpc-public-markets.json：[{title, address, stalls, hours, url}]，
// 頁面上的原文不改；怎麼取得見 docs/DATA_SOURCES.md「新北市公有市場的營業時間」）。
// - 兩份開放資料清冊（125863、125838）沒有營業時間，App 的新北公有市場、攤販集中區原本都沒有營業時段。
//   這份只補營業時段（enrichOnly）：場地以清冊為準，頁面對不到 App 場地的不新增（列在審核紀錄）。
// - 頁面標題和清冊的名稱寫法不同（「後埔公有零售市場」＝App 的「後埔公有市場」），一頁也可能是兩個場地
//   （鶯歌公有零售市場：1 樓與地下一樓的早市＝鶯歌公有市場、2 樓＝鶯歌美食廣場）：用對照表指定。
//   頁面用「區＋標題」認，三重區、新店區都有「中央公有零售市場」。
// - 一個市場一個資料來源（那個市場的頁面），場地頁點出處直接到那一頁。
// - 營業時間照頁面自動轉（「上午6點至下午1點，下午4點至下午6點，每週一休市」）；各樓層不同、部分攤位、每月排定
//   休市的照頁面整理在對照表，並記下整理時的原文：頁面改了寫法就不套用舊的整理（審核紀錄列出來）。
// - 頁面把得獎紀錄接在營業時間後面（「榮獲經濟部111年度優良市集 5 星認證」），不是營業時間，不讀。

/** 市場處網站「逛菜市 > 公有市場與集合攤販 > 公有零售市場」的清單頁（全市，分頁） */
export const NTPC_PUBLIC_MARKET_LIST_URL = 'https://www.newtaipeimarket.ntpc.gov.tw/tc/mapList.aspx?mid=26&id=60';

/** 頁面對到的 App 場地 */
export interface NtpcMarketVenue {
  /** App 的場地名稱（開放資料清冊的寫法） */
  name: string;
  /** 營業時間寫法特殊的頁面：照頁面整理的時段（備註寫哪一層、哪些攤）；沒寫＝照頁面的營業時間自動轉 */
  sessions?: readonly SessionSpec[];
}

export interface NtpcMarketPage {
  /** 頁面的區（地址看得出來的就是地址的區） */
  district: string;
  /** 頁面標題（原文） */
  title: string;
  venues: readonly NtpcMarketVenue[];
  /** 有整理時段（sessions）的頁面：整理時頁面的營業時間原文（得獎紀錄不算）。和現在的不一樣就不套用 */
  hoursAsOf?: string;
}

/**
 * 市場處的市場頁 → App 的場地（2026-12-11 逐頁看過地址：和 App 場地的地址相同、或同一處的另一種寫法）。
 * 頁面改了標題、App 的場地改了名稱，這裡對不到時 build-national.gen.ts 會停下來（staleOverrides）。
 */
export const NTPC_PUBLIC_MARKET_PAGES: readonly NtpcMarketPage[] = [
  { district: '板橋區', title: '後埔公有零售市場', venues: [{ name: '後埔公有市場' }] },
  { district: '板橋區', title: '湳興公有零售市場', venues: [{ name: '湳興公有市場' }] },
  {
    district: '三重區',
    title: '中央公有零售市場',
    hoursAsOf:
      '【早市】上午7點至下午1點 生鮮肉品、蔬果、素食、貢丸、衣物、多肉植物等 【外店鋪熟食】上午9點至晚上11點 滷味、甜甜圈、飲品、簡餐等，每周一休市',
    venues: [
      {
        name: '中央公有市場',
        sessions: [
          ['07:00', '13:00', MON_OFF, '早市：生鮮肉品、蔬果、素食、貢丸、衣物、多肉植物等'],
          ['09:00', '23:00', MON_OFF, '外店鋪熟食：滷味、甜甜圈、飲品、簡餐等'],
        ],
      },
    ],
  },
  { district: '三重區', title: '光明公有零售市場', venues: [{ name: '光明公有市場' }] },
  { district: '三重區', title: '重新公有零售市場', venues: [{ name: '重新公有市場' }] },
  { district: '中和區', title: '和平街臨時攤販集中區', venues: [{ name: '和平街攤販集中區' }] },
  { district: '中和區', title: '枋寮公有零售市場', venues: [{ name: '枋寮公有市場' }] },
  { district: '中和區', title: '民享公有零售市場', venues: [{ name: '民享公有市場' }] },
  { district: '永和區', title: '永安公有零售市場', venues: [{ name: '永安公有市場' }] },
  { district: '永和區', title: '溪洲公有零售市場', venues: [{ name: '溪洲公有市場' }] },
  { district: '新莊區', title: '新莊第一公有零售市場', venues: [{ name: '第一公有市場' }] },
  { district: '新店區', title: '碧潭公有零售市場', venues: [{ name: '碧潭公有市場' }] },
  {
    district: '樹林區',
    title: '保安攤販集中區',
    hoursAsOf: '【早市】上午6點至中午12點、【夜市】下午3點至晚上12點，每周一休市',
    venues: [
      {
        name: '樹林保安攤集區',
        sessions: [
          ['06:00', '12:00', MON_OFF, '早市'],
          ['15:00', '00:00', MON_OFF, '夜市'],
        ],
      },
    ],
  },
  {
    district: '鶯歌區',
    title: '鶯歌公有零售市場',
    hoursAsOf: '【2樓美食廣場】上午11點(部分攤位7點) 至晚上8點，每週一休市 【1樓及B1早市】上午8點至下午1點，每週一休市',
    venues: [
      { name: '鶯歌公有市場', sessions: [['08:00', '13:00', MON_OFF, '1 樓及地下一樓早市']] },
      { name: '鶯歌美食廣場', sessions: [['11:00', '20:00', MON_OFF, '2 樓美食廣場；部分攤位上午 7 點開始']] },
    ],
  },
  {
    district: '三峽區',
    title: '三峽區公有零售市場',
    hoursAsOf: '1、2樓上午7點至下午1點，3樓上午7點至下午4點，每週一休市',
    venues: [
      {
        name: '三峽公有市場',
        sessions: [
          ['07:00', '13:00', MON_OFF, '1、2 樓'],
          ['07:00', '16:00', MON_OFF, '3 樓'],
        ],
      },
    ],
  },
  { district: '淡水區', title: '淡水中山公有零售市場', venues: [{ name: '中山公有零售市場' }] },
  {
    district: '淡水區',
    title: '淡水中正美食廣場',
    hoursAsOf: '週一至週五上午11點至下午8點，每週四休市，週六上午11點至下午9點',
    venues: [
      {
        name: '中正美食廣場',
        sessions: [
          ['11:00', '20:00', '每週一、二、三、五', '週四休市；市場處沒寫週日有沒有營業，請向管理單位確認'],
          ['11:00', '21:00', '每週六'],
        ],
      },
    ],
  },
  { district: '汐止區', title: '厚德公有零售市場(原忠厚公有零售市場)', venues: [{ name: '厚德公有市場' }] },
  // 地址「汐止國道高速公路高架橋下（15K+265至15K+397處）」和 125863 一樣；App 的地址照 125838 寫「國道三號舊庄
  // 高架橋下」，兩份清冊合成了同一個場地
  { district: '汐止區', title: '林森攤販集中場', venues: [{ name: '汐止林森攤集區' }] },
  { district: '汐止區', title: '秀豐公有零售市場(原黃昏攤集場)', venues: [{ name: '汐止秀豐市場' }] },
  { district: '汐止區', title: '金龍公有零售市場', venues: [{ name: '金龍公有市場' }] },
  {
    district: '瑞芳區',
    title: '瑞芳美食廣場',
    hoursAsOf: '上午6點至下午9點，每月最後一周的星期一休市',
    venues: [{ name: '瑞芳美食廣場', sessions: [['06:00', '21:00', '每天', '每月最後一週的週一休市']] }],
  },
  { district: '瑞芳區', title: '瑞芳第一公有零售市場', venues: [{ name: '第一公有市場' }] },
  { district: '土城區', title: '土城公有零售市場', venues: [{ name: '土城公有零售市場' }] },
  { district: '蘆洲區', title: '永平公有零售市場', venues: [{ name: '永平公有市場' }] },
  { district: '蘆洲區', title: '蘆洲公有零售市場（蘆洲美食廣場）', venues: [{ name: '蘆洲公有市場' }] },
  { district: '五股區', title: '五股公有零售市場', venues: [{ name: '五股公有零售市場' }] },
  {
    district: '泰山區',
    title: '泰山公有零售市場',
    hoursAsOf: '上午6點至下午4點，每月排定一日(週一)休市',
    venues: [{ name: '泰山公有市場', sessions: [['06:00', '16:00', '每天', '每月排定一個週一休市（哪一天請向管理單位確認）']] }],
  },
  { district: '林口區', title: '林口東勢公有零售市場', venues: [{ name: '東勢公有市場' }] },
  { district: '林口區', title: '林口公有零售市場', venues: [{ name: '林口公有市場' }] },
  { district: '八里區', title: '下庄公有零售市場', venues: [{ name: '下庄公有市場' }] },
  { district: '雙溪區', title: '雙溪公有零售市場', venues: [{ name: '雙溪公有市場' }] },
  { district: '貢寮區', title: '澳底公有零售市場', venues: [{ name: '澳底公有市場' }] },
  { district: '萬里區', title: '萬里公有零售市場', venues: [{ name: '萬里公有市場' }] },
  // 地址「野柳里港東路攤販街2號（野柳風景特定區海洋地質公園前）」沒寫區：野柳里在萬里區，和 App 的地址同一個門牌
  { district: '萬里區', title: '萬里野柳臨時賣店區', venues: [{ name: '萬里野柳攤集區' }] },
];

const supermarket = (types: string) =>
  `開放資料清冊（125863）的類型是${types}，不是攤販擺攤的市場，App 沒有收（營業時間也和超市一樣）`;

/** 市場處有頁面、但不寫營業時段的（原因寫進審核紀錄；對不到頁面時轉檔會停） */
export const NTPC_PUBLIC_MARKET_SKIP: readonly { district: string; title: string; reason: string }[] = [
  {
    district: '新店區',
    title: '中央公有零售市場',
    reason:
      '開放資料清冊（125863）的類型是「店家」與「超市」，轉檔不收。這一頁寫 18 個攤位，經濟部商業發展署 114 年度也有輔導，' +
      '另外用第一百二十七包寫入（場地「新店中央公有零售市場」，時間照經濟部的頁面）',
  },
  { district: '林口區', title: '麗林公有零售市場', reason: supermarket('「超市」') },
  { district: '三峽區', title: '礁溪公有零售市場', reason: supermarket('「超市」') },
  { district: '土城區', title: '頂埔公有零售市場', reason: supermarket('「超市」') },
  { district: '深坑區', title: '深坑公有零售市場', reason: supermarket('「超市」') },
  { district: '新店區', title: '安康公有零售市場', reason: supermarket('「超市」') },
  { district: '蘆洲區', title: '長安公有零售市場', reason: supermarket('「超市」') },
  {
    district: '八里區',
    title: '中庄公有零售市場',
    reason:
      '兩份開放資料清冊（125863、125838）都沒有列，App 沒有這個場地；營業時間（上午 8 點至晚上 11 點）和清冊列為「超市」的' +
      '頂埔、安康、長安、深坑一樣，要新增得先查證是不是攤販擺攤的市場',
  },
  {
    district: '汐止區',
    title: '汐止中正公有零售市場',
    reason:
      'App 的「中正中繼市場」在公園路忠順廟旁（125863），這一頁的地址是中正路206號：可能已經搬回改建好的市場，' +
      '要先查證是不是同一個市場、App 的名稱與地址要不要改，營業時段先不寫',
  },
  {
    district: '金山區',
    title: '金山第一公有零售市場',
    reason:
      'App 的「金山中繼公有市場」在仁愛路50號（125863），這一頁的地址是中山路188號：可能已經搬回改建好的市場，' +
      '要先查證是不是同一個市場、App 的名稱與地址要不要改，營業時段先不寫',
  },
  {
    district: '汐止區',
    title: '汐止觀光攤集區（觀光夜市）',
    reason:
      'App 已經有經濟部夜市清單的營業時段（每天 17:00–23:00、週一公休）；這一頁寫下午5時至晚上11時、沒寫休市日，' +
      '時間一樣，留原本的（有寫休市日）',
  },
];

// 頁面把得獎紀錄接在營業時間後面：從「榮獲」開始的都不是營業時間
const NTPC_AWARD_RE = /榮獲[\s\S]*$/;
// 自動轉會轉錯的寫法：各樓層、各區塊不同（【早市】、2樓）、部分攤位、每月排定、星期範圍（週一至週五）
const NTPC_SPECIAL_HOURS_RE = /[【】]|樓|部分|每月|排定|隔週|單週|雙週|農曆|初一|十五|國定|假日|至週/;
const NTPC_CLOSED_DAY_RE = /每?週([一二三四五六日])(?:休市|公休)/;
const NTPC_NO_CLOSED_DAY_NOTE = '市場處只寫營業時間、沒寫休市日（本站當作每天），請向管理單位確認';

/** 營業時間比對用的寫法：全形轉半形、拿掉得獎紀錄與空白 */
const hoursKey = (raw: string) => raw.normalize('NFKC').replace(NTPC_AWARD_RE, '').replace(/\s+/g, '');

/**
 * 市場頁的營業時間 → 時段。認得「上午7點至下午1點，每週一休市」「上午6點至下午1點，下午4點至下午6點，每週一休市」
 * 「上午5點至下午2點，每週一公休」；沒寫休市日的當作每天（備註寫清楚是推定的）。
 * 各樓層不同、部分攤位、每月排定、星期範圍這種自動轉會錯的回傳問題（要整理進對照表）。
 */
export function ntpcMarketSessions(raw: string): { sessions: SessionDraft[]; problem: string | null } {
  const t = hoursKey(raw).replace(/星期|禮拜|周/g, '週');
  const shown = raw.replace(/\s+/g, ' ').trim();
  if (!t) return { sessions: [], problem: '頁面沒寫營業時間' };
  if (NTPC_SPECIAL_HOURS_RE.test(t)) {
    return { sessions: [], problem: `營業時間「${shown}」各樓層、各攤或各週不同，要照頁面整理進對照表（NTPC_PUBLIC_MARKET_PAGES）` };
  }
  const ranges = parseTimeRanges(t);
  const days = t.match(/週[一二三四五六日]/g) ?? [];
  const closed = NTPC_CLOSED_DAY_RE.exec(t);
  // 星期只能出現在休市日裡；寫了「休」卻不是「每週X休市」的（「週一、四休市」）也不猜
  if (ranges.length === 0 || days.length > 1 || (days.length === 1 && !closed) || (/休/.test(t) && !closed)) {
    return { sessions: [], problem: `營業時間「${shown}」看不懂` };
  }
  const recurrence = closed?.[1] ? recurrenceFromClosedDays(`每週${closed[1]}休市`) : '每天';
  if (!recurrence) return { sessions: [], problem: `營業時間「${shown}」的休市日看不懂` };
  const note = closed ? '' : NTPC_NO_CLOSED_DAY_NOTE;
  return { sessions: ranges.map((r) => sessionOf(r, recurrence, note)), problem: null };
}

/**
 * 頁面的區：地址開頭的區；地址沒寫「○○區」的（「新北市汐止火車站旁台鐵橋下」「汐止國道高速公路高架橋下」
 * 「野柳里港東路攤販街2號」）找地址、再找標題裡只出現一個的區名（不含「區」字）。都看不出來回傳 null。
 */
export function ntpcPageDistrict(address: string, title: string, ctx: CountyContext): string | null {
  const strict = districtInAddress(address, ctx);
  if (strict) return strict;
  for (const text of [address, title]) {
    const t = text.normalize('NFKC');
    const hits = ctx.region.districts.filter((d) => t.includes(d.replace(/[區鄉鎮市]$/, '')));
    if (hits.length === 1) return hits[0] ?? null;
  }
  return null;
}

const ntpcPageKey = (district: string, title: string) => `${district}${cleanText(title.normalize('NFKC')).replace(/\s+/g, '')}`;
const NTPC_PAGES_BY_KEY = new Map(NTPC_PUBLIC_MARKET_PAGES.map((p) => [ntpcPageKey(p.district, p.title), p]));
const NTPC_SKIP_BY_KEY = new Map(NTPC_PUBLIC_MARKET_SKIP.map((s) => [ntpcPageKey(s.district, s.title), s]));

export const NTPC_PUBLIC_MARKETS = defineDataset(
  {
    id: 'ntpc-market',
    file: 'ntpc-public-markets.json',
    source: {
      kind: 'official_site',
      title: '新北市政府市場處「公有零售市場」',
      publisher: NTPC_MARKET_OFFICE,
      url: NTPC_PUBLIC_MARKET_LIST_URL,
    },
    // 對到的寫「區＋App 的名稱」（新莊區、瑞芳區都有「第一公有市場」），不收的寫「區＋頁面標題」
    overrides: {
      label: '市場處公有零售市場對照表（NTPC_PUBLIC_MARKET_PAGES、NTPC_PUBLIC_MARKET_SKIP）',
      names: [
        ...NTPC_PUBLIC_MARKET_PAGES.flatMap((p) => p.venues.map((v) => `${p.district}${v.name}`)),
        ...NTPC_PUBLIC_MARKET_SKIP.map((s) => `${s.district}${s.title}`),
      ],
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const title = cell(r, 'title');
      if (!title) continue;
      const address = cell(r, 'address');
      const district = ntpcPageDistrict(address, title, ctx);
      if (!district) {
        out.skipped.push({ dataset: info.id, name: title, reason: `看不出是哪一區（地址：${address || '空白'}）` });
        continue;
      }
      const key = ntpcPageKey(district, title);
      const skip = NTPC_SKIP_BY_KEY.get(key);
      if (skip) {
        out.skipped.push({ dataset: info.id, name: `${skip.district}${skip.title}`, reason: skip.reason });
        continue;
      }
      const page = NTPC_PAGES_BY_KEY.get(key);
      if (!page) {
        out.skipped.push({
          dataset: info.id,
          name: `${district}${title}`,
          reason:
            '對照表沒有這一頁（新的市場，或市場處改了標題）：確認是哪個 App 場地後加進 NTPC_PUBLIC_MARKET_PAGES，' +
            '不寫的加進 NTPC_PUBLIC_MARKET_SKIP',
        });
        continue;
      }
      const url = cell(r, 'url');
      if (!NTPC_DETAIL_PAGE_RE.test(url)) {
        out.skipped.push({ dataset: info.id, name: `${district}${title}`, reason: `頁面網址不是市場處網站的市場頁（${url || '空白'}）` });
        continue;
      }
      const hours = cell(r, 'hours');
      let sessionsOf: (v: NtpcMarketVenue) => SessionDraft[];
      if (page.hoursAsOf !== undefined) {
        const unchanged = hoursKey(hours) === hoursKey(page.hoursAsOf);
        if (!unchanged) {
          out.notes.push({
            dataset: info.id,
            name: `${district}${title}`,
            note: `營業時間改了（現在：「${hours}」；對照表照的是「${page.hoursAsOf}」），要重新整理對照表，這次沒有營業時段`,
          });
        }
        sessionsOf = (v) => (unchanged ? (v.sessions ?? []).map((s) => session(...s)) : []);
      } else {
        const parsed = ntpcMarketSessions(hours);
        if (parsed.problem) out.notes.push({ dataset: info.id, name: `${district}${title}`, note: `${parsed.problem}，沒有營業時段` });
        sessionsOf = () => parsed.sessions;
      }
      const stalls = cell(r, 'stalls');
      if (stalls) out.notes.push({ dataset: info.id, name: `${district}${title}`, note: `市場處頁面：攤數${stalls}（App 沒有對應欄位，只記在這裡）` });
      const source: SourceInfo = { kind: 'official_site', title: `${info.source.title}：${title}`, publisher: NTPC_MARKET_OFFICE, url };
      for (const v of page.venues) {
        out.candidates.push({
          dataset: info.id,
          source,
          name: v.name,
          aliases: [],
          district,
          address,
          // 只補營業時段（enrichOnly）：合法性、類型以清冊為準，這兩欄合併時不會用到
          legal: '公有市場',
          kind: '公有市場',
          sessions: sessionsOf(v),
          coords: null,
          phone: null,
          enrichOnly: true,
        });
      }
    }
    return out;
  },
);

// ---------------------------------------------------------------------------
// 新北市集合攤販名冊（列管集合攤販清冊）
// ---------------------------------------------------------------------------
//
// 輸入是永和區公所 2025-11-18 公告的附件「參考資料-新北市列管集合攤販清冊」（PDF 標題「新北市集合攤販名冊」，
// 139 列）整理成的 JSON（ntpc-vendor-roster.json：[{no, area, name, range}]，PDF 上的原文不改；第 77 列新興街
// 攤集區 PDF 的範圍格是空的，用同一份 PDF 轉出的文字與 2022 年版都有的「新興街48巷至43巷」）。怎麼取得見
// docs/DATA_SOURCES.md「新北市集合攤販名冊」。
// - 名冊上是市場處列冊管理的集合攤販，沒寫有沒有營業許可（新北市集合攤販管理辦法）：收、標「合法性未查證」、
//   類型「市集場地」（ADR-0021）。
// - 「板橋區-1」的區就是場地的區。
// - 同一個地方列了兩列的（新莊區的早市、黃昏各一列；三蘆攤集區三重區、蘆洲區各一列；中美、美秀同一個地址）：
//   收一列，另一列寫進不收的列、原因寫「合成一個」。名冊改版少了哪一列，對照表就對不到、轉檔會停。
// - 地址＝新北市＋區＋範圍（範圍自己寫了區的不重複）。範圍是一段路或幾條巷，門牌比對換不到一個點：位置用標定檔。
// - 名冊只有力行路集合性攤販寫了時刻；名稱寫早市、黃昏的沒寫時刻，不做時段（和 125863 清冊一樣）。
// - App 已經有的（市場處「迺夜市」、兩份開放資料清冊、經濟部夜市清單寫入的）不重複收：對照表寫原因。
//   早市和 App 已有的夜市範圍一字不差的（中央北路集合攤販＝三和夜市、廟口形象商圈早市＝夜市）也不另建場地：
//   早市是營業時段、不是另一個場地（CLAUDE.md §5），名冊沒寫時刻、做不了時段，名稱由寫入包加成夜市的別名。
// - 地址、時段、不收的原因是看著範圍寫的，對照表記下當時的範圍：名冊改了範圍，那一列不收、轉檔會停。

/** 永和區公所公告的附件（PDF）：場地頁點出處就到這份名冊 */
export const NTPC_VENDOR_ROSTER_URL =
  'https://www.yonghe.ntpc.gov.tw/uploaddowndoc?dis=anounce&file=anounce/202511181514002.pdf' +
  '&filedisplay=%E5%8F%83%E8%80%83%E8%B3%87%E6%96%99-%E6%96%B0%E5%8C%97%E5%B8%82%E5%88%97%E7%AE%A1' +
  '%E9%9B%86%E5%90%88%E6%94%A4%E8%B2%A9%E6%B8%85%E5%86%8A.pdf&flag=doc';

/** 名冊的名稱比對用的寫法：全形轉半形、拿掉空白（「清水街；中山路129巷攤集區」→「清水街;中山路129巷攤集區」） */
export const ntpcRosterKey = (raw: string) => cleanText(raw.normalize('NFKC')).replace(/\s+/g, '');

// 名冊的「區-序號」（只有一列的區沒有序號：「鶯歌區」「三芝區」）
const NTPC_ROSTER_AREA_RE = /^(.+?區)(?:-\d{1,3})?$/;

/** 「板橋區-1」→ 板橋區；不是這個縣市的區回傳 null */
export function ntpcRosterDistrict(area: string, ctx: CountyContext): string | null {
  const m = NTPC_ROSTER_AREA_RE.exec(ntpcRosterKey(area));
  const d = m?.[1];
  return d && ctx.region.districts.includes(d) ? d : null;
}

/**
 * 範圍當地址：新北市＋區＋範圍（範圍自己寫了區的不重複）。範圍開頭不是路名的（「1.中山路2段…」「南端：福德街…」
 * 「雙號：長安街…」）整段放括號，免得變成「新北市板橋區1.中山路…」。
 * 地址照名冊原文的標點（「，」「（）」「；」不轉成半形，App 上看起來和名冊一樣），只拿掉空白（「福德街40 號」）；
 * 開頭的判斷才用全形轉半形後的寫法（「１．」「：」）。
 */
export function ntpcRosterAddress(district: string, range: string): string {
  const r0 = cleanText(range).replace(/\s+/g, '');
  const r = r0.startsWith(district) ? r0.slice(district.length) : r0;
  if (/^(?:\d{1,2}[.、]|[單雙]號:|[東西南北]端:)/.test(r.normalize('NFKC'))) return `新北市${district}（${r}）`;
  return `新北市${district}${r}`;
}

/** 名冊的一列要怎麼收（名稱、別名、區、地址、時段；不寫＝照名冊） */
export interface NtpcRosterFix {
  /** 名冊的區（「板橋區-1」的區） */
  district: string;
  /** 名冊的名稱（原文；比對時全形轉半形、拿掉空白） */
  roster: string;
  /** 名冊的範圍（原文）：地址、時段、備註是看著這段寫的就記下來，名冊改了範圍時這一列不收、轉檔會停 */
  range?: string;
  /** App 的名稱 */
  name?: string;
  aliases?: readonly string[];
  /** 場地的區（三蘆攤集區照位置） */
  moveTo?: string;
  /** 地址（範圍混了營業時間、或跨兩區的） */
  address?: string;
  sessions?: readonly SessionSpec[];
  /** 審核紀錄要寫的話（為什麼這樣收） */
  note?: string;
}

/** 名冊上不收的一列（App 已經有的、和另一列合成一個的、分不出在哪裡的） */
export interface NtpcRosterSkip {
  district: string;
  roster: string;
  /** 原因（寫進審核紀錄「不收的列」） */
  reason: string;
  /** 名冊的範圍（原文）：原因是看著範圍寫的就記下來，名冊改了範圍時轉檔會停 */
  range?: string;
  /**
   * 和另一列合成一個時，收的那一列的 App 名稱。不收的列名稱寫成「區＋名稱（併入○○）」：三蘆攤集區兩列都叫
   * 「蘆洲區三蘆攤集區」，只寫區＋名稱的話，蘆洲區那一列不見了也看不出來（收的那一列也叫這個名字）
   */
  mergedInto?: string;
}

const SANLU_RANGE_SANCHONG = '仁勇街(集勇街至永安北路二段路段)、永安北路二段(重陽公園至仁安街路段)';
const SANLU_RANGE_LUZHOU = '重陽二街、重陽街、永安北路2段56巷~76巷雙號側、集賢路221巷';
const SANLU_ADDRESS =
  '新北市三重區仁勇街（集勇街至永安北路二段）、永安北路二段（重陽公園至仁安街）；' +
  '蘆洲區重陽二街、重陽街、永安北路二段56巷至76巷雙號側、集賢路221巷';
const FENGNIAN_RANGE = '新莊路502、591、595號，豐年街1至55-9號、2至106號';
const XISHENG_RANGE = '西盛街169號至387巷';
const FENGHUANG_RANGE = '四維路125巷至186巷';
const ZHONGMEI_RANGE = '中華路一段186號';
const PUQIAN_RANGE = '中山路二段212巷口到21號(單號)、6號(雙號)';
// 名冊兩列都這樣寫：第 32 列中央北路集合攤販、第 45 列三和夜市；第 133 列廟口形象商圈早市、第 138 列廟口形象商圈夜市
const SANHE_RANGE = '中央北路、長壽街 (三和攤集區) 早市';
const MIAOKOU_RANGE = '成功路、得勝街';
const twoRows = (name: string) =>
  `名冊把${name}分成早市、黃昏兩列（範圍相同）：合成一個（黃昏那一列在不收的列）；兩列都沒寫時刻，不做時段`;
const NO_DAYS = '名冊只寫時刻、沒寫營業日（本站當作每天），請向管理單位確認';

/** 名冊的名稱、地址要改的（2026-12-12 逐列看過；名冊改版對不到時轉檔會停） */
export const NTPC_ROSTER_FIXES: readonly NtpcRosterFix[] = [
  { district: '板橋區', roster: '新翠攤集區(朝陽市場)', name: '新翠攤集區', aliases: ['朝陽市場'] },
  {
    district: '板橋區',
    roster: '九如攤集區',
    range: PUQIAN_RANGE,
    note: '範圍和埔墘攤集區一字不差，2022 年版兩個都沒有：九如照收，埔墘分不出在哪裡、先不收',
  },
  {
    district: '三重區',
    roster: '力行路集合性攤販',
    range: '力行路1段 2:00-5:00批發 7:00-13:00零售',
    address: '新北市三重區力行路1段',
    sessions: [
      ['02:00', '05:00', '每天', `批發；${NO_DAYS}`],
      ['07:00', '13:00', '每天', `零售；${NO_DAYS}`],
    ],
    note: '名冊的範圍寫「力行路1段 2:00-5:00批發 7:00-13:00零售」：地址只留路段，時刻做成兩個時段',
  },
  {
    district: '三重區',
    roster: '三蘆攤集區',
    range: SANLU_RANGE_SANCHONG,
    moveTo: '蘆洲區',
    address: SANLU_ADDRESS,
    aliases: ['水流公攤集區'],
    note:
      '名冊在三重區（仁勇街、永安北路二段）與蘆洲區（重陽二街、重陽街一帶）各列一列（2022 年版兩區都叫「水流公」）：' +
      '同一個攤集區跨兩區，合成一個，地址寫兩區的範圍，區照位置（蘆洲區）',
  },
  { district: '三重區', roster: '仁政街', name: '仁政街集合攤販', note: '名冊的名稱只有路名「仁政街」：加上「集合攤販」，免得看起來是一條路' },
  { district: '三重區', roster: '長壽西街', name: '長壽西街集合攤販', note: '名冊的名稱只有路名「長壽西街」：加上「集合攤販」，免得看起來是一條路' },
  { district: '新莊區', roster: '豐年街攤集區(早市)', range: FENGNIAN_RANGE, name: '豐年街攤集區', note: twoRows('豐年街攤集區') },
  { district: '新莊區', roster: '西盛街攤集區(早市)', range: XISHENG_RANGE, name: '西盛街攤集區', note: twoRows('西盛街攤集區') },
  { district: '新莊區', roster: '鳳凰城攤集區(早市)', range: FENGHUANG_RANGE, name: '鳳凰城攤集區', note: twoRows('鳳凰城攤集區') },
  {
    district: '新莊區',
    roster: '中美攤集場',
    range: ZHONGMEI_RANGE,
    aliases: ['美秀攤集場'],
    note: '美秀攤集場和中美攤集場同一個地址（中華路一段186號，2022 年版也一樣）：合成一個，美秀攤集場當別名',
  },
  { district: '土城區', roster: '清水(明德)黃昏攤集場', name: '清水黃昏攤集場', aliases: ['明德黃昏攤集場'] },
  { district: '淡水區', roster: '清水街；中山路129巷攤集區', name: '清水街、中山路129巷攤集區' },
  { district: '淡水區', roster: '大忠街黃昏攤集區(三友黃昏市場)', name: '大忠街黃昏攤集區', aliases: ['三友黃昏市場'] },
];

const inApp = (name: string) => `App 已經有「${name}」，不重複收`;
/** 和另一列合成一個的（收的那一列在 NTPC_ROSTER_FIXES） */
const merged = (district: string, roster: string, into: string, range: string, why: string): NtpcRosterSkip => ({
  district,
  roster,
  range,
  mergedInto: into,
  reason: `${why}：合成一個「${into}」，這一列不另外收`,
});
/**
 * 和 App 已經有的場地範圍一字不差的（同一個地方的早市與夜市）：不另建場地。
 * 早市、夜市是營業時段、不是另一個場地（CLAUDE.md §5）；名冊沒寫早市的時刻，不做時段，
 * 名稱由寫入包的別名補充加到 App 的場地（docs/DATA_SOURCES.md「新北市集合攤販名冊」）
 */
const sameAsApp = (district: string, roster: string, appName: string, range: string, why: string): NtpcRosterSkip => ({
  district,
  roster,
  range,
  mergedInto: appName,
  reason: `${why}：當作 App 的「${appName}」同一個地方，這一列不另外收（名稱由寫入包加成它的別名；早市沒寫時刻，不做時段）`,
});

/** 名冊上不收的（App 已經有的、和另一列合成一個的、分不出在哪裡的；名冊改版對不到時轉檔會停） */
export const NTPC_ROSTER_SKIP: readonly NtpcRosterSkip[] = [
  {
    district: '板橋區',
    roster: '埔墘攤集區',
    range: PUQIAN_RANGE,
    reason: '範圍和九如攤集區一字不差，2022 年版兩個都沒有：分不出在哪裡，先不收（九如攤集區照收）',
  },
  { district: '板橋區', roster: '裕民街夜市', reason: inApp('裕民街夜市') },
  { district: '板橋區', roster: '莒光路夜市', reason: inApp('莒光路夜市') },
  { district: '板橋區', roster: '板橋湳雅夜市', reason: inApp('板橋湳雅夜市') },
  { district: '板橋區', roster: '新興夜市', reason: inApp('新興夜市') },
  sameAsApp('三重區', '中央北路集合攤販', '三和觀光夜市', SANHE_RANGE, '範圍和三和夜市那一列一字不差'),
  { district: '三重區', roster: '文化北路攤集區', reason: inApp('文化北路攤集區') },
  { district: '三重區', roster: '三和夜市', range: SANHE_RANGE, reason: inApp('三和觀光夜市') },
  { district: '中和區', roster: '民安街夜市', reason: inApp('民安街夜市') },
  { district: '永和區', roster: '樂華觀光夜市', reason: inApp('樂華觀光夜市') },
  merged('新莊區', '豐年街攤集區(黃昏)', '豐年街攤集區', FENGNIAN_RANGE, '和早市那一列範圍相同'),
  merged('新莊區', '西盛街攤集區(黃昏)', '西盛街攤集區', XISHENG_RANGE, '和早市那一列範圍相同'),
  merged('新莊區', '鳳凰城攤集區(黃昏)', '鳳凰城攤集區', FENGHUANG_RANGE, '和早市那一列範圍相同'),
  merged(
    '新莊區',
    '美秀攤集場',
    '中美攤集場',
    ZHONGMEI_RANGE,
    '和中美攤集場同一個地址（中華路一段186號，2022 年版也一樣）；美秀攤集場當別名',
  ),
  { district: '樹林區', roster: '樹林夜市', reason: inApp('樹林夜市') },
  { district: '樹林區', roster: '興仁夜市', reason: inApp('興仁夜市') },
  { district: '鶯歌區', roster: '南雅路夜市', reason: inApp('南雅夜市') },
  { district: '鶯歌區', roster: '龍鳳夜市', reason: inApp('龍鳳夜市') },
  { district: '淡水區', roster: '沙崙夜市', reason: inApp('沙崙夜市') },
  { district: '淡水區', roster: '淡水英專夜市', reason: inApp('英專夜市') },
  { district: '林口區', roster: '林口夜市', reason: inApp('林口夜市') },
  { district: '汐止區', roster: '樟樹灣夜市', reason: inApp('樟樹灣夜市') },
  merged(
    '蘆洲區',
    '三蘆攤集區',
    '三蘆攤集區',
    SANLU_RANGE_LUZHOU,
    '和三重區那一列是同一個攤集區（跨兩區，2022 年版兩區都叫「水流公」）；地址寫兩區的範圍',
  ),
  sameAsApp('蘆洲區', '廟口形象商圈早市', '廟口形象商圈夜市', MIAOKOU_RANGE, '範圍和廟口形象商圈夜市那一列一字不差'),
  { district: '蘆洲區', roster: '蘆洲信義路攤集區', reason: inApp('信義路攤集區') },
  { district: '蘆洲區', roster: '廟口形象商圈夜市', range: MIAOKOU_RANGE, reason: inApp('廟口形象商圈夜市') },
];

const rosterFixKey = (district: string, roster: string) => `${district}${ntpcRosterKey(roster)}`;
/** 不收的列在審核紀錄（與對照表檢查）用的名稱 */
const rosterSkipName = (s: NtpcRosterSkip) =>
  `${rosterFixKey(s.district, s.roster)}${s.mergedInto ? `（併入${s.mergedInto}）` : ''}`;
const NTPC_ROSTER_FIX_BY_KEY = new Map(NTPC_ROSTER_FIXES.map((f) => [rosterFixKey(f.district, f.roster), f]));
const NTPC_ROSTER_SKIP_BY_KEY = new Map(NTPC_ROSTER_SKIP.map((s) => [rosterFixKey(s.district, s.roster), s]));
// 名稱有括號、分號的（「○○攤集區(早市)」）要在對照表決定名稱與別名，不照原文收
const NTPC_ROSTER_ODD_NAME_RE = /[()（）;；]/;

export const NTPC_VENDOR_ROSTER = defineDataset(
  {
    id: 'ntpc-roster',
    file: 'ntpc-vendor-roster.json',
    source: {
      kind: 'official_site',
      title: '新北市列管集合攤販清冊（新北市集合攤販名冊，永和區公所 2025-11-18 公告附件）',
      publisher: '新北市永和區公所',
      url: NTPC_VENDOR_ROSTER_URL,
    },
    overrides: {
      label: '新北市集合攤販名冊對照表（NTPC_ROSTER_FIXES、NTPC_ROSTER_SKIP）',
      names: [
        ...NTPC_ROSTER_FIXES.map((f) => `${f.moveTo ?? f.district}${f.name ?? ntpcRosterKey(f.roster)}`),
        ...NTPC_ROSTER_SKIP.map(rosterSkipName),
      ],
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const rawName = cell(r, 'name');
      if (!rawName) continue;
      const roster = ntpcRosterKey(rawName);
      const area = cell(r, 'area');
      const district = ntpcRosterDistrict(area, ctx);
      if (!district) {
        out.skipped.push({ dataset: info.id, name: roster, reason: `「${area || '空白'}」看不出是新北市的哪一區` });
        continue;
      }
      const key = `${district}${roster}`;
      const range = cell(r, 'range');
      const fix = NTPC_ROSTER_FIX_BY_KEY.get(key);
      const skip = NTPC_ROSTER_SKIP_BY_KEY.get(key);
      const expected = skip?.range ?? fix?.range;
      if (expected !== undefined && ntpcRosterKey(expected) !== ntpcRosterKey(range)) {
        // 名稱加上「（範圍改了）」：對照表那一列就對不到任何一筆，轉檔會停（staleOverrides），不讓舊的地址默默留著
        out.skipped.push({
          dataset: info.id,
          name: `${key}（範圍改了）`,
          reason: `名冊的範圍和對照表記的不一樣（記的是「${expected}」，現在是「${range || '空白'}」）：要重新看 NTPC_ROSTER_FIXES、NTPC_ROSTER_SKIP`,
        });
        continue;
      }
      if (skip) {
        out.skipped.push({ dataset: info.id, name: rosterSkipName(skip), reason: skip.reason });
        continue;
      }
      const name = fix?.name ?? roster;
      if (NTPC_ROSTER_ODD_NAME_RE.test(name)) {
        out.skipped.push({
          dataset: info.id,
          name: key,
          reason: '名稱有括號或分號：要在 NTPC_ROSTER_FIXES 決定 App 的名稱與別名（名冊新增或改了這一列）',
        });
        continue;
      }
      if (!range && !fix?.address) {
        out.skipped.push({ dataset: info.id, name: key, reason: '名冊沒寫範圍，不知道在哪裡' });
        continue;
      }
      out.notes.push({ dataset: info.id, name, note: `名冊第 ${cell(r, 'no') || '?'} 列（${area}）範圍：${range || '空白'}` });
      if (fix?.note) out.notes.push({ dataset: info.id, name, note: fix.note });
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases: [...(fix?.aliases ?? [])],
        district: fix?.moveTo ?? district,
        address: fix?.address ?? ntpcRosterAddress(district, range),
        legal: '合法性未查證',
        kind: '市集場地',
        sessions: (fix?.sessions ?? []).map((s) => session(...s)),
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

// ---------------------------------------------------------------------------
// 市場處網站「集合攤販」（每區一頁清單）：營業時間
// ---------------------------------------------------------------------------
//
// 輸入是各區清單頁整理成的 JSON（ntpc-vendor-pages.json：[{district, name, range, hours, url}]，頁面原文不改）。
// 2026-12-12 只有板橋區（13 處）、新店區（1 處）有資料，寫了「核心營業時間 05:00-14:00（僅供參考）」。
// - 只補營業時段（enrichOnly）：場地以名冊為準，對不到的不新增（列在審核紀錄）。
// - 頁面只寫時刻、沒寫營業日：當作每天，備註寫清楚是推定的，也照寫「核心營業時間（僅供參考）」。

/** 市場處網站「逛菜市 > 公有市場與集合攤販 > 集合攤販」（分區；cid 是區） */
export const NTPC_VENDOR_LIST_URL = 'https://www.newtaipeimarket.ntpc.gov.tw/tc/mapVendor.aspx?mid=26&id=61';
const NTPC_VENDOR_PAGE_RE = /^https:\/\/www\.newtaipeimarket\.ntpc\.gov\.tw\/tc\/mapVendor\.aspx\?mid=26&id=61&cid=\d{1,3}$/;
// 頁面的寫法只有這兩種（2026-12-12）：「核心營業時間 05:00-14:00（僅供參考）」「05:00-14:00」；別的寫法不猜
const NTPC_VENDOR_HOURS_RE = /^(核心營業時間)?\d{1,2}:\d{2}-\d{1,2}:\d{2}(\(僅供參考\))?$/;
const NTPC_CORE_HOURS_NOTE = '市場處寫「核心營業時間（僅供參考）」、沒寫休市日（本站當作每天），請向管理單位確認';

/** 頁面的名稱 → 名冊的寫法（區＋頁面名稱，全形轉半形、拿掉空白） */
export const NTPC_VENDOR_PAGE_NAMES: Readonly<Record<string, string>> = {
  '板橋區新翠攤集區(朝陽市場)': '新翠攤集區',
  // 市場處網頁用「徳」（異體字），名冊寫「華德」
  板橋區華徳攤集區: '華德攤集區',
};

/** 頁面上不補時段的（原因寫進審核紀錄） */
export const NTPC_VENDOR_PAGE_SKIP: readonly { district: string; name: string; reason: string }[] = [
  {
    district: '板橋區',
    name: '新興攤集區',
    reason:
      '就是 App 的「新興夜市」（範圍同樣是新興路9至59、22至72號）：營業時段已經用市場處「迺夜市」那一頁（寫了營業日）',
  },
  { district: '板橋區', name: '板橋湳雅夜市', reason: 'App 的「板橋湳雅夜市」營業時段已經用市場處「迺夜市」那一頁（寫了營業日）' },
];

const NTPC_VENDOR_SKIP_BY_KEY = new Map(NTPC_VENDOR_PAGE_SKIP.map((s) => [rosterFixKey(s.district, s.name), s]));

/**
 * 「核心營業時間 05:00-14:00（僅供參考）」「05:00-14:00」→ 每天一個時段（時刻用共用的 parseTimeRanges：
 * 「16:00-24:00」的 24:00 是午夜 00:00、時段類型從時刻判斷）；看不懂回傳 null
 */
export function ntpcVendorSession(raw: string): SessionDraft | null {
  const t = ntpcRosterKey(raw);
  const m = NTPC_VENDOR_HOURS_RE.exec(t);
  const ranges = m ? parseTimeRanges(t) : [];
  const range = ranges.length === 1 ? ranges[0] : undefined;
  if (!m || !range) return null;
  return sessionOf(range, '每天', m[1] || m[2] ? NTPC_CORE_HOURS_NOTE : NTPC_NO_CLOSED_DAY_NOTE);
}

export const NTPC_VENDOR_PAGES = defineDataset(
  {
    id: 'ntpc-vendor',
    file: 'ntpc-vendor-pages.json',
    source: { kind: 'official_site', title: '新北市政府市場處「集合攤販」', publisher: NTPC_MARKET_OFFICE, url: NTPC_VENDOR_LIST_URL },
    overrides: {
      label: '市場處集合攤販對照表（NTPC_VENDOR_PAGE_NAMES、NTPC_VENDOR_PAGE_SKIP）',
      names: [
        ...Object.entries(NTPC_VENDOR_PAGE_NAMES).map(([k, v]) => `${k.slice(0, k.indexOf('區') + 1)}${v}`),
        ...NTPC_VENDOR_PAGE_SKIP.map((s) => rosterFixKey(s.district, s.name)),
      ],
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const raw = cell(r, 'name');
      if (!raw) continue;
      const district = cell(r, 'district');
      if (!ctx.region.districts.includes(district)) {
        out.skipped.push({ dataset: info.id, name: ntpcRosterKey(raw), reason: `「${district || '空白'}」不是新北市的區` });
        continue;
      }
      const key = rosterFixKey(district, raw);
      const skip = NTPC_VENDOR_SKIP_BY_KEY.get(key);
      if (skip) {
        out.skipped.push({ dataset: info.id, name: key, reason: skip.reason });
        continue;
      }
      const name = NTPC_VENDOR_PAGE_NAMES[key] ?? ntpcRosterKey(raw);
      const url = cell(r, 'url');
      if (!NTPC_VENDOR_PAGE_RE.test(url)) {
        out.skipped.push({ dataset: info.id, name: key, reason: `頁面網址不是市場處網站的集合攤販清單（${url || '空白'}）` });
        continue;
      }
      const hours = cell(r, 'hours');
      const s = ntpcVendorSession(hours);
      if (!s) out.notes.push({ dataset: info.id, name, note: `營業時間「${hours || '空白'}」看不懂，沒有營業時段` });
      out.candidates.push({
        dataset: info.id,
        source: { kind: 'official_site', title: `${info.source.title}：${district}`, publisher: NTPC_MARKET_OFFICE, url },
        name,
        aliases: [],
        district,
        address: ntpcRosterAddress(district, cell(r, 'range')),
        // 只補營業時段（enrichOnly）：合法性、類型以名冊為準，這兩欄合併時不會用到
        legal: '合法性未查證',
        kind: '市集場地',
        sessions: s ? [s] : [],
        coords: null,
        phone: null,
        enrichOnly: true,
      });
    }
    return out;
  },
);
