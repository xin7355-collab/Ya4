/**
 * 新北市（65000）市場處網站「迺夜市」的讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在
 * national.ts；新北市的兩份清冊讀法在 datasets.ts）。
 *
 * 輸入是市場處網站的夜市清單與每個夜市的頁面整理成的 JSON（ntpc-night-markets.json：
 * [{title, hours, range, stalls, basis, updated, url}]，頁面上的原文不改；怎麼取得見 docs/DATA_SOURCES.md
 * 「新北市政府市場處的夜市」）。
 * - 標題「板橋區新興夜市（合法夜市）」：開頭是區，括號是市場處的分類。
 * - 只收「合法夜市」（市場處寫核准設置或公告在案的）。「列管夜市」是市場處列冊管理、沒有取得設置許可的夜市
 *   （新北市集合攤販管理辦法要申請營業許可），不是合法夜市：列在審核紀錄不收（CLAUDE.md §8；要不要用別的
 *   分類收錄，等創辦人決定）。
 * - 地址＝新北市＋區＋營業範圍（「南雅東路1至87號、2至120號」）。營業範圍是一段路，門牌比對換不到一個點：
 *   位置用標定檔（VL_NAT_PINS）。
 * - 一個夜市一個資料來源（那個夜市的頁面），場地頁點出處直接到那一頁；時段的出處也是那一頁。
 * - 營業時間照夜市清單的讀法（nightMarketSessions；「每日下午4時至凌晨12時」「每週二、五、六下午4時30分至
 *   晚間9時30分」「每周三、五、六及日…」），推定的備註寫「市場處資料」，不寫成經濟部。
 * - 攤數、核准文號、頁面更新日只寫進審核紀錄（notes），不進 App（App 沒有對應的欄位）。
 */
import { cleanText } from '../taichung/drafts';

import { cell, defineDataset, districtInAddress, nightMarketSessions, withCandidateFixes } from './datasets';
import { type CountyContext, type ReadOutput } from './national';

export const NTPC_MARKET_OFFICE = '新北市政府市場處';
/** 市場處網站「迺夜市」的清單頁（全市，分頁） */
export const NTPC_NIGHT_LIST_URL = 'https://www.newtaipeimarket.ntpc.gov.tw/tc/mapNight.aspx?mid=26&id=74';
// 夜市頁：清單頁的連結後面還有「&param=…」（記錄從哪一頁點進來），拿掉也開得到同一頁：App 的出處用短的
const NTPC_NIGHT_PAGE_RE =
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

/**
 * 市場處網站「迺夜市」。App 已經有的兩個（湳雅、樂華）是經濟部夜市清單（2018 年）寫入的：名稱照 App 的
 * （市場處的「湳雅觀光夜市」當別名；改了名稱就是另一個場地），營業時段換成市場處寫明營業日的。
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
      if (status === '列管夜市') {
        out.skipped.push({
          dataset: info.id,
          name,
          reason: '市場處列為「列管夜市」：列冊管理、沒有取得設置許可，不是合法夜市（CLAUDE.md §8；要不要用別的分類收錄，等創辦人決定）',
        });
        continue;
      }
      const url = cell(r, 'url');
      if (!NTPC_NIGHT_PAGE_RE.test(url)) {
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
      out.candidates.push({
        dataset: info.id,
        source: { kind: 'official_site', title: `${info.source.title}：${name}`, publisher: NTPC_MARKET_OFFICE, url },
        name,
        aliases: [],
        district,
        address: `新北市${district}${range}`,
        legal: '合法夜市',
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
});

/**
 * 經濟部夜市清單（95760）新北市不收的（原因寫進審核紀錄）。
 * 興仁夜市：經濟部清單（2018 年）的市集特色寫「105年申請營業許可通過」，但新北市集合攤販管理辦法的營業許可只有
 * 三年，市場處網站（113 年 8 月更新）現在把它（興仁花園夜市）列為「列管夜市」：照市場處目前的分類。
 */
export const NTPC_MOEA_NIGHT_EXCLUDE: Readonly<Record<string, string>> = {
  興仁夜市:
    '新北市政府市場處「迺夜市」（113 年 8 月更新）把它（興仁花園夜市，保安街2段70號）列為「列管夜市」，不是合法夜市。' +
    '經濟部清單（2018 年）寫 105 年申請營業許可通過，但營業許可期間只有三年（新北市集合攤販管理辦法），照市場處目前的分類不收；' +
    '營業日市場處寫每週三、五、六、日，經濟部清單是週三至週日',
};
