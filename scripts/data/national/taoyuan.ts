/**
 * 桃園市（68000）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場（26075）＞觀光夜市（25965）＞經濟部夜市清單（95760，只補資料、不新增）。
 * - 26075 只有名稱、地址、休市日、介紹，沒有營業時間與電話；只有新明市場的介紹寫了各樓層的營業時間。
 * - 25965 有營業週期（星期）、沒有幾點到幾點；經濟部清單有時間，合併時換成經濟部的（upgradesUntimed）。
 * - 經濟部的公有零售市場清單（59855）是 2017 年的，比 26075 舊，不用（和臺北市、新北市一樣）。
 */
import { type SessionDraft, cleanText, normalizeText } from '../taichung/drafts';

import { type DatasetDef, type SessionSpec, cell, defineDataset, moeaNightMarkets, nightMarketDays, session } from './datasets';
import { type ReadOutput, districtOf, officePhone, splitNameAliases } from './national';

const MON_OFF = '每天（週一公休）';

/**
 * 委外經營的市場（名稱後面寫「-委外」）：多半是租給連鎖超市，不是攤販擺攤的市場。逐筆看過市府的介紹再決定，
 * null＝收（介紹寫的是攤商、美食街），文字＝不收的原因（審核紀錄列出）。新出現、不在表上的委外市場先不收。
 */
export const TYCG_OUTSOURCED: Readonly<Record<string, string | null>> = {
  樂善公有零售市場: '委外經營的生鮮超市（介紹：生鮮超級市場），不是攤販擺攤的市場',
  新路公有零售市場: '委外經營的生鮮超市（介紹：生鮮超級市場），不是攤販擺攤的市場',
  大竹公有零售市場: '委外經營的連鎖超市（介紹：全聯福利中心），不是攤販擺攤的市場',
  公有僑愛市場: '委外經營的連鎖超市（介紹：全聯福利中心），不是攤販擺攤的市場',
  平鎮第一公有零售市場: '委外、還在規劃（介紹：規劃中），沒有在營業',
  新富公有零售市場: '委外經營的生鮮超市（介紹：生鮮超級市場、停車場），不是攤販擺攤的市場',
  東門公有零售市場: null,
  中壢第一公有零售市場: null,
  三和公有零售市場: null,
};

/** 介紹裡寫了營業時間的市場（照原文整理；備註寫哪一層） */
export const TYCG_SESSIONS: Readonly<Record<string, readonly SessionSpec[]>> = {
  新明公有零售市場: [
    ['07:00', '13:00', MON_OFF, '1 樓傳統市場'],
    ['08:00', '17:00', MON_OFF, '2 樓文創市集'],
  ],
};

/**
 * 市場名稱：拿掉「-委外」；「第一公有零售市場」這種各區都有的名稱前面補上區名（楊梅第一公有零售市場），
 * 原本的寫法當別名。不補的話，楊梅、新屋、大溪的「第一公有零售市場」在全國搜尋裡分不出來。
 */
export function tycgMarketName(raw: string, district: string): { name: string; aliases: string[]; outsourced: boolean } {
  const text = cleanText(raw.normalize('NFKC'));
  const outsourced = /[-－]\s*委外$/.test(text);
  const base = splitNameAliases(text.replace(/[-－]\s*委外$/, ''));
  if (!/^第[一二三四五六七八九十]+/.test(base.name)) return { name: base.name, aliases: base.aliases, outsourced };
  return { name: `${district.replace(/區$/, '')}${base.name}`, aliases: [base.name, ...base.aliases], outsourced };
}

/** 地址的「龍潭村」「三石村」：升格後已經改成里（地址比對、估計位置都認「里」） */
export function tycgAddress(raw: string): string {
  return cleanText(raw).replace(/(?<=區)(\p{Script=Han}{1,3})村(?=\p{Script=Han})/u, '$1里');
}

export const TYCG_MARKETS = defineDataset(
  {
    id: '26075',
    file: '26075.csv',
    source: {
      kind: 'gov_open_data',
      title: '桃園市內公有零售市場',
      publisher: '桃園市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/26075',
    },
    overrides: {
      label: '委外市場對照表與營業時間對照表（TYCG_OUTSOURCED、TYCG_SESSIONS）',
      names: [...Object.keys(TYCG_OUTSOURCED), ...Object.keys(TYCG_SESSIONS)],
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const rawName = cell(r, '市場名稱');
      if (!rawName) continue;
      const district = districtOf(cell(r, '各區'), ctx);
      if (!district) {
        out.skipped.push({ dataset: info.id, name: rawName, reason: `看不懂行政區「${cell(r, '各區')}」` });
        continue;
      }
      const { name, aliases, outsourced } = tycgMarketName(rawName, district);
      if (outsourced) {
        const decision = TYCG_OUTSOURCED[name];
        if (decision !== null) {
          out.skipped.push({
            dataset: info.id,
            name,
            reason: decision ?? '委外經營、還沒確認是不是攤販擺攤的市場（看過市府的介紹、加進 TYCG_OUTSOURCED 後再收）',
          });
          continue;
        }
      }
      const specs = TYCG_SESSIONS[name];
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: tycgAddress(cell(r, '地址')),
        legal: '公有市場',
        kind: '公有市場',
        sessions: specs ? specs.map((s) => session(...s)) : [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

/** 夜市的營業週期（「每日」「每週二、五、六、日」）→ 只有營業日、沒有時間的時段；看不懂回傳 null */
export function tycgNightSessions(raw: string): SessionDraft[] | null {
  const days = nightMarketDays(normalizeText(raw));
  return days ? [session('', '', days.recurrence, days.note, '夜市')] : null;
}

export const TYCG_NIGHT_MARKETS = defineDataset(
  {
    id: '25965',
    file: '25965.csv',
    source: {
      kind: 'gov_open_data',
      title: '桃園市內觀光夜市',
      publisher: '桃園市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/25965',
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = splitNameAliases(cell(r, '夜市名稱'));
      if (!name) continue;
      const district = districtOf(cell(r, '鄉鎮市區'), ctx);
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `看不懂行政區「${cell(r, '鄉鎮市區')}」` });
        continue;
      }
      const sessions = tycgNightSessions(cell(r, '營業週期'));
      if (!sessions) out.notes.push({ dataset: info.id, name, note: `營業週期「${cell(r, '營業週期')}」看不懂，沒有營業時段` });
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: cell(r, '營業地點'),
        legal: '合法夜市',
        kind: '夜市',
        sessions: sessions ?? [],
        coords: null,
        // 管理員的聯絡電話是夜市管理單位的市話（03-4271801#2203）；手機不收（officePhone 擋掉）
        phone: officePhone(cell(r, '管理員聯絡電話')),
      });
    }
    return out;
  },
);

/** 經濟部夜市清單的桃園市名稱 → 市府清冊（25965）的寫法 */
export const TYCG_NIGHT_MARKET_MATCH: Readonly<Record<string, string>> = {
  桃園觀光夜市: '桃園市觀光夜市',
};

export const TAOYUAN_DATASETS: readonly DatasetDef[] = [
  TYCG_MARKETS,
  TYCG_NIGHT_MARKETS,
  moeaNightMarkets({ enrichOnly: true, matchNames: TYCG_NIGHT_MARKET_MATCH }),
];
