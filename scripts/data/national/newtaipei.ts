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
  { district: '新店區', title: '中央公有零售市場', reason: supermarket('「店家」與「超市」') },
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
