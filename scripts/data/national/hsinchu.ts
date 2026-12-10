/**
 * 新竹市（10018）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場名冊（67539）＞攤販市集名冊（67541）。兩份都是市府產業發展處 2026-04 更新的。
 * - 下載：資料集頁的檔案放在新竹市的平臺（odws.hccg.gov.tw），從雲端連線會被對方切斷（2026-12-10），
 *   用 data.gov.tw 品質檢測留的 JSON 副本（同一份資料集），存成 67539.json、67541.json。
 * - 67539 的「營業週期」只寫「每周二~日」、沒有幾點到幾點：不做營業時段（和臺南、桃園的公有市場一樣，
 *   時間不明就不寫，不猜早市或全日）。
 * - 經濟部的公有零售市場清單（59855）是 2017 年的：新竹市 15 列，其中竹蓮、新源、中正、龍山、後火車站夜市
 *   不在市府的名冊，照「縣市自己的資料優先」不收；59855 的營業時間比市府名冊舊 9 年，也不用。
 * - 67541 只有「體育場假日花市攤集區」（公辦民營）：例假日營業；地址「體育場周邊土地」沒有門牌，轉檔會列在要手動。
 * - 名稱開頭的「新竹市」拿掉（同一個縣市裡不需要），原本的寫法當別名。
 */
import { cell, defineDataset, nightMarketDays, session, type DatasetDef } from './datasets';
import { type ReadOutput, districtOfDoorplateCode, splitNameAliases } from './national';

/** 「新竹市東門公有零售市場」→ 東門公有零售市場（原名當別名）；沒有「新竹市」開頭的照舊 */
export function hccgName(raw: string): { name: string; aliases: string[] } {
  const base = splitNameAliases(raw);
  const name = base.name.replace(/^新竹市/, '');
  if (name === base.name || name.length < 2) return base;
  return { name, aliases: [base.name, ...base.aliases.filter((a) => a !== name)] };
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
      // 「例假日」→ 每週六、日（備註照寫資料的原文）；只有營業日、沒有時間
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

export const HSINCHU_CITY_DATASETS: readonly DatasetDef[] = [HCCG_MARKETS, HCCG_STALL_MARKETS];
