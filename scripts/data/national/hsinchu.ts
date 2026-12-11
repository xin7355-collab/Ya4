/**
 * 新竹市（10018）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場名冊（67539）＞攤販市集名冊（67541）＞經濟部公有零售市場清單（59855，只補營業時間）。
 * 兩份名冊都是市府產業發展處 2026-04 更新的。
 * - 下載：資料集頁的檔案放在新竹市的平臺（odws.hccg.gov.tw），從雲端連線會被對方切斷（2026-12-10），
 *   用 data.gov.tw 品質檢測留的 JSON 副本（同一份資料集），存成 67539.json、67541.json。59855 和其他縣市用同一份
 *   59855.json，放在同一個資料夾（少了轉檔會停下來，說找不到哪個檔）。
 * - 營業時間（ADR-0017 補充十九）：67539 的「營業週期」只寫「每周二~日」、67541 只寫「例假日」，都沒有幾點到幾點；
 *   經濟部的 59855 是 2017 年的，新竹市 15 列都寫了幾點到幾點、沒寫星期。兩份名冊上也有的 10 個（HCCG_MOEA_HOURS）：
 *   營業日照名冊、時間照 59855，做成一個時段，備註寫兩份的出處；名冊的營業週期或區和對照表不一樣就停下來
 *   （不拿舊的營業日配 59855 的時間）。不在名冊上的竹蓮、新源、中正、龍山、後火車站夜市照「縣市自己的資料優先」
 *   不收（HCCG_MOEA_HOURS_SKIP）。
 * - 67541 只有「體育場假日花市攤集區」（公辦民營）：例假日營業；地址「體育場周邊土地」沒有門牌，轉檔會列在要手動。
 * - 名稱開頭的「新竹市」拿掉（同一個縣市裡不需要），原本的寫法當別名。
 */
import { type SessionDraft } from '../taichung/drafts';

import { type DatasetInfo, cell, defineDataset, nightMarketDays, sameCounty, session, type DatasetDef } from './datasets';
import { MOEA_MARKETS_SOURCE } from './moea';
import { type ReadOutput, districtOfDoorplateCode, parseTimeRanges, sessionOf, splitNameAliases } from './national';

/** 「新竹市東門公有零售市場」→ 東門公有零售市場（原名當別名）；沒有「新竹市」開頭的照舊 */
export function hccgName(raw: string): { name: string; aliases: string[] } {
  const base = splitNameAliases(raw);
  const name = base.name.replace(/^新竹市/, '');
  if (name === base.name || name.length < 2) return base;
  return { name, aliases: [base.name, ...base.aliases.filter((a) => a !== name)] };
}

/** 59855 補營業時間的一個場地：營業日出自哪一份市府名冊、名冊上的區與營業週期原文 */
export interface HccgMoeaHours {
  /** 營業日出自的市府名冊（67539 公有零售市場、67541 攤販市集） */
  list: '67539' | '67541';
  /** 名冊上的區（59855 的地址沒寫區，例「新竹市仁德街63號」，合併要區） */
  district: string;
  /** 名冊的營業週期原文（讀名冊時核對；營業日照 nightMarketDays 換成 App 的寫法） */
  days: string;
}

/**
 * 59855 補營業時間的場地（ADR-0017 補充十九）：名稱照讀法整理後的寫法（拿掉「新竹市」）。
 * 2026-12-11 核對兩份名冊：9 個公有零售市場都寫「每周二~日」，體育場假日花市寫「例假日」。
 */
export const HCCG_MOEA_HOURS: Readonly<Record<string, HccgMoeaHours>> = {
  東門公有零售市場: { list: '67539', district: '東區', days: '每周二~日' },
  南門公有零售市場: { list: '67539', district: '東區', days: '每周二~日' },
  關東公有零售市場: { list: '67539', district: '東區', days: '每周二~日' },
  西門公有零售市場: { list: '67539', district: '北區', days: '每周二~日' },
  北門公有零售市場: { list: '67539', district: '北區', days: '每周二~日' },
  中央公有零售市場: { list: '67539', district: '北區', days: '每周二~日' },
  中央商場: { list: '67539', district: '北區', days: '每周二~日' },
  南寮公有零售市場: { list: '67539', district: '北區', days: '每周二~日' },
  士林公有零售市場: { list: '67539', district: '北區', days: '每周二~日' },
  體育場假日花市攤集區: { list: '67541', district: '東區', days: '例假日' },
};

const NOT_IN_CITY_LIST = '市府 2026 年的公有零售市場名冊沒有這個市場：照「縣市自己的資料優先」不收（ADR-0017 補充五）';

/** 59855 新竹市不補的列（原因寫進審核紀錄） */
export const HCCG_MOEA_HOURS_SKIP: Readonly<Record<string, string>> = {
  竹蓮公有零售市場: NOT_IN_CITY_LIST,
  新源市場: NOT_IN_CITY_LIST,
  中正市場: NOT_IN_CITY_LIST,
  公有龍山超級市場綜合大樓: NOT_IN_CITY_LIST,
  後火車站夜市攤集區: '市府 2026 年的攤販市集名冊沒有這個攤集區：照「縣市自己的資料優先」不收（ADR-0017 補充五）',
};

export const HCCG_MOEA_HOURS_LABEL = '新竹市經濟部營業時間對照表（HCCG_MOEA_HOURS、HCCG_MOEA_HOURS_SKIP）';

const HCCG_LIST_TITLES: Readonly<Record<HccgMoeaHours['list'], string>> = {
  '67539': '公有零售市場名冊',
  '67541': '攤販市集名冊',
};

/** 營業日、時間各出自哪一份（場地頁的備註；出處另外列 59855） */
export function hccgHoursNote(plan: HccgMoeaHours): string {
  return `營業日照新竹市政府的${HCCG_LIST_TITLES[plan.list]}（「${plan.days}」），時間照經濟部 2017 年的公有零售市場清單，請向管理單位確認`;
}

/**
 * 名冊的一列有在對照表上：區與營業週期要和對照表一樣，不一樣就停下來。59855 的時間配的是對照表寫的營業日，
 * 名冊改了（例如改成每天營業）還照舊合併，App 會顯示錯的營業日；要先核對名冊、更新對照表再轉檔。
 */
function checkHoursPlan(info: DatasetInfo, name: string, district: string, days: string): void {
  const plan = HCCG_MOEA_HOURS[name];
  if (!plan) return;
  if (plan.list !== info.id || plan.district !== district || plan.days !== days) {
    throw new Error(
      `${HCCG_MOEA_HOURS_LABEL}：「${name}」對照表寫 ${plan.list} 的${plan.district}「${plan.days}」，` +
        `${info.id} 現在是${district}「${days}」（名冊改了：核對後更新 HCCG_MOEA_HOURS，不補的移到 HCCG_MOEA_HOURS_SKIP）`,
    );
  }
}

export const HCCG_MARKETS = defineDataset(
  {
    id: '67539',
    file: '67539.json',
    source: {
      kind: 'gov_open_data',
      title: '新竹市公有零售市場名冊',
      publisher: '新竹市政府產業發展處',
      url: 'https://data.gov.tw/dataset/67539',
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = hccgName(cell(r, '市場名稱'));
      if (!name) continue;
      const district = districtOfDoorplateCode(ctx, cell(r, '地址-行政區域代碼'));
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `看不懂行政區代碼「${cell(r, '地址-行政區域代碼')}」` });
        continue;
      }
      // 營業週期只有星期、沒有時間：時段由 59855 補（HCCG_MOEA_HOURS），這裡只核對
      checkHoursPlan(info, name, district, cell(r, '營業週期'));
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: cell(r, '地址'),
        legal: '公有市場',
        kind: '公有市場',
        sessions: [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

export const HCCG_STALL_MARKETS = defineDataset(
  {
    id: '67541',
    file: '67541.json',
    source: {
      kind: 'gov_open_data',
      title: '新竹市攤販市集名冊',
      publisher: '新竹市政府產業發展處',
      url: 'https://data.gov.tw/dataset/67541',
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = hccgName(cell(r, '市集名稱'));
      if (!name) continue;
      const district = districtOfDoorplateCode(ctx, cell(r, '地址-行政區域代碼'));
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `看不懂行政區代碼「${cell(r, '地址-行政區域代碼')}」` });
        continue;
      }
      checkHoursPlan(info, name, district, cell(r, '營業週期'));
      // 「例假日」→ 每週六、日（備註照寫資料的原文）；只有營業日、沒有時間。59855 有寫時間的，合併時換成
      // 營業日相同、有時間的那一個（national.ts 的 upgradesUntimed）
      const days = nightMarketDays(cell(r, '營業週期'));
      if (!days) out.notes.push({ dataset: info.id, name, note: `營業週期「${cell(r, '營業週期')}」看不懂，沒有營業時段` });
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: cell(r, '地址'),
        legal: '攤販集中區',
        kind: '市集場地',
        sessions: days ? [session('', '', days.recurrence, days.note, '假日市集')] : [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

/**
 * 經濟部公有零售市場清單（59855，2017 年）只補營業時間（ADR-0017 補充十九）：不新增場地（enrichOnly，對不到
 * 名冊場地的列在審核紀錄）。營業日照對照表（＝名冊的營業週期，讀名冊時核對過），時間照 59855；
 * 一天兩段的做兩個時段。59855 的地址沒寫區、號碼也和名冊不同（仁德街63號／87號），不當地址候選。
 */
export const HCCG_MOEA_HOURS_DATASET: DatasetDef = defineDataset(
  {
    id: '59855',
    file: '59855.json',
    source: MOEA_MARKETS_SOURCE,
    overrides: { label: HCCG_MOEA_HOURS_LABEL, names: [...Object.keys(HCCG_MOEA_HOURS), ...Object.keys(HCCG_MOEA_HOURS_SKIP)] },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      if (!sameCounty(cell(r, '縣市'), ctx)) continue;
      const { name } = splitNameAliases(cell(r, '市集名稱'));
      if (!name) continue;
      const skip = HCCG_MOEA_HOURS_SKIP[name];
      if (skip !== undefined) {
        out.skipped.push({ dataset: info.id, name, reason: skip });
        continue;
      }
      const plan = HCCG_MOEA_HOURS[name];
      if (!plan) {
        out.skipped.push({
          dataset: info.id,
          name,
          reason: '對照表沒有這個市場：確認是名冊的哪個場地後加進 HCCG_MOEA_HOURS，不補的加進 HCCG_MOEA_HOURS_SKIP',
        });
        continue;
      }
      const days = nightMarketDays(plan.days);
      if (!days) throw new Error(`${HCCG_MOEA_HOURS_LABEL}：「${name}」的營業週期「${plan.days}」看不懂（對照表寫錯了）`);
      const hours = cell(r, '營業時間');
      const sessions: SessionDraft[] = parseTimeRanges(hours).map((t) => sessionOf(t, days.recurrence, hccgHoursNote(plan)));
      if (sessions.length === 0) out.notes.push({ dataset: info.id, name, note: `營業時間「${hours}」沒有幾點到幾點，沒有營業時段` });
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases: [],
        district: plan.district,
        address: '',
        // 只補營業時段（enrichOnly）：合法性、類型以名冊為準，這兩欄合併時不會用到
        legal: '公有市場',
        kind: '公有市場',
        sessions,
        coords: null,
        phone: null,
        enrichOnly: true,
      });
    }
    return out;
  },
);

export const HSINCHU_CITY_DATASETS: readonly DatasetDef[] = [HCCG_MARKETS, HCCG_STALL_MARKETS, HCCG_MOEA_HOURS_DATASET];
