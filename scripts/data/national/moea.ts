/**
 * 只有經濟部清單的縣市（新竹縣、苗栗縣、彰化縣、南投縣、雲林縣、臺東縣、花蓮縣、金門縣；沒有門牌檔的基隆市、宜蘭縣、
 * 嘉義縣、屏東縣、澎湖縣、連江縣）的讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 這些縣市在 data.gov.tw 找不到縣市政府自己的市場清冊（2026-12 用「公有零售市場」「公有市場」「攤販集中」
 * 「零售市場」「夜市」查過），只能用經濟部的兩份全國清單。合併的優先順序：
 * 經濟部夜市清單（95760，2018 年）＞經濟部公有零售市場清單（59855，2017 年）。
 * 六都、新竹市、嘉義市有自己的清冊，59855 不新增場地（各自的讀法檔有寫原因；新竹市只用 59855 補營業時間，hsinchu.ts）。
 *
 * 59855（創辦人傳來的 data.gov.tw 匯出 JSON；CSV 連結壞掉）：縣市、市集名稱、營業時間、市集地址、備註。
 * - 營業時間大多只寫「早市」「全日」「黃昏市」，沒有時刻：不做營業時段（不猜時間）。寫了時刻的（屏東縣 23 列
 *   「5:00-11:30」「7:00-11:00.15:00-19:00」、雲林縣 3 列「全日(08:00-20:00)」、宜蘭縣 2 列「0500-2200」）做成
 *   營業時段：也沒寫星期，當作每天、備註寫明是 2017 年的資料、請向管理單位確認（經濟部夜市清單只寫時間時也是
 *   這樣；ADR-0017 補充十八、十九）。
 * - 「第一公有零售市場」這種各鄉鎮都有的名稱，前面補上鄉鎮名（原本的寫法當別名）；「台東市…」寫成「臺東市…」。
 * - 地址：改制前的鄉鎮名（頭份鎮→頭份市）、「12鄰.近光路」「75.77.79.81號」「(自為公路至建國路止)」這種寫法
 *   整理成地址解析看得懂的；村里與鄰由地址解析拿掉（dropVillage）。
 * - 類型看名稱：夜市（或營業時間寫「夜市」）、攤販集中、民有、其他是公有市場。
 * - 備註有寫的都列進審核紀錄；不收的（超市、已廢止、名稱看不懂查不到的）由各縣市的對照表指定，寫原因。
 * 2017 年的清單，市場可能已經改建、搬遷或歇業：審核紀錄與 docs/DATA_SOURCES.md 都寫明資料年份。
 */
import { type SessionDraft, cleanText } from '../taichung/drafts';

import {
  type CandidateFix,
  type DatasetDef,
  cell,
  defineDataset,
  districtInAddress,
  moeaNightMarkets,
  sameCounty,
  withCandidateFixes,
} from './datasets';
import {
  type CountyContext,
  type LegalBasis,
  type ReadOutput,
  type SourceInfo,
  type VenueKind,
  parseTimeRanges,
  sessionOf,
  splitNameAliases,
} from './national';

export const MOEA_MARKETS_SOURCE: SourceInfo = {
  kind: 'gov_open_data',
  title: '公有零售市場基本資料（2017 年）',
  publisher: '經濟部商業發展署',
  url: 'https://data.gov.tw/dataset/59855',
};

/**
 * 地址裡要換掉的字：縣市的錯字（花蓮縣豐濱鄉那一列寫成「花年縣」；縣市欄是對的）、
 * 改制前的鄉鎮名（2017 年的清單還這樣寫：頭份鎮 2015 年改制為頭份市；彰化縣員林市那幾列已經寫「員林市」，不用換）
 */
export const MOEA_ADDRESS_RENAMES: Readonly<Record<string, string>> = { 花年縣: '花蓮縣', 頭份鎮: '頭份市' };

/**
 * 各鄉鎮都有的名稱：前面要補鄉鎮名，全國搜尋才分得出是哪裡的。「公有」可以不寫：花蓮縣玉里鎮那一列只寫
 * 「第一零售市場」（2026-12 核對：整份 59855 只有這一列沒寫「公有」，其他縣市的名稱不受影響）
 */
const GENERIC_MARKET_NAME_RE = /^(?:第[一二三四五六七八九十\d]+)?(?:公有)?(?:零售)?市場$/;

/**
 * 59855 的地址 → 地址解析看得懂的寫法（地址原文的其他部分不動）：
 * - 縣市的錯字、改制前的鄉鎮名換成現在的（MOEA_ADDRESS_RENAMES）
 * - 「12鄰.近光路」：鄰後面的點拿掉（不然村里拿掉後剩「.近光路」）
 * - 「75.77.79.81號」「米市街.文昌街」「中華路68號.和平路87-5號」：點換成頓號（同一條路好幾個號碼、好幾條路）
 * - 「(自為公路至建國路止)」：拿掉「自」「止」，括號裡才是「A至B」的路段
 */
export function moeaAddress(raw: string): string {
  let t = cleanText(raw.normalize('NFKC'));
  for (const [from, to] of Object.entries(MOEA_ADDRESS_RENAMES)) t = t.split(from).join(to);
  return t
    .replace(/(\d+鄰)[.、,，]/g, '$1')
    .replace(/\./g, '、')
    .replace(/\(自/g, '(')
    .replace(/止\)/g, ')');
}

/** 名稱開頭是縣市、鄉鎮名的「台」寫法（「台東市第一公有零售市場」）→ 正式寫法「臺」 */
export function officialPlaceName(name: string, ctx: CountyContext): string {
  const forms = [ctx.name, ...ctx.region.districts.flatMap((d) => [d, d.replace(/[鄉鎮市區]$/, '')])]
    .filter((f) => f.includes('臺'))
    .sort((a, b) => b.length - a.length);
  for (const form of forms) {
    const loose = form.replace(/臺/g, '台');
    if (name.startsWith(loose)) return `${form}${name.slice(loose.length)}`;
  }
  return name;
}

/**
 * 59855 營業時間的備註：清單只寫幾點到幾點、沒寫星期幾。2017 年的資料，營業時間也可能改了，寫進備註，
 * 場地頁看得到（出處的標題也寫了 2017 年）。
 */
export const MOEA_MARKET_NO_DAYS_NOTE =
  '經濟部 2017 年的公有零售市場清單只寫營業時間、沒寫營業日（本站當作每天），請向管理單位確認';

/**
 * 59855 的營業時間 → 營業時段（ADR-0017 補充十八）。
 * - 只收寫了幾點到幾點的：「5:00-11:30」、一天兩段的「7:00-11:00.15:00-19:00」（兩個時段）、「全日(08:00-20:00)」
 *   （取括號裡的時間）、四位數沒有冒號的「0500-2200」（宜蘭縣羅東鎮）。
 * - 「早市」「全日」「黃昏市」「早市.晚市」沒有時刻：不做營業時段（補充七：不猜時間）。
 * - 沒寫星期：當作每天，備註 MOEA_MARKET_NO_DAYS_NOTE（經濟部夜市清單只寫時間時也是這樣：nightMarketSessions）。
 * - 類型照時間分（早市、黃昏市場、日間市場、夜市；和其他縣市同一套規則：sessionTypeOf）。
 */
export function moeaMarketSessions(raw: string): SessionDraft[] {
  return parseTimeRanges(raw).map((r) => sessionOf(r, '每天', MOEA_MARKET_NO_DAYS_NOTE));
}

/** 名稱 → 合法性與場地類型（營業時間寫「夜市」的攤販集中區也算夜市：花蓮縣東大門、宜蘭縣東門） */
export function moeaMarketKind(name: string, hours: string): { legal: LegalBasis; kind: VenueKind } {
  const stallZone = /攤販|攤集/.test(name);
  const night = name.includes('夜市') || hours.trim() === '夜市';
  const legal: LegalBasis = stallZone ? '攤販集中區' : night ? '合法夜市' : name.includes('民有') ? '民有市場' : '公有市場';
  const kind: VenueKind = night ? '夜市' : stallZone ? '市集場地' : legal === '民有市場' ? '民有市場' : '公有市場';
  return { legal, kind };
}

export interface MoeaMarketsOptions {
  /** 不收的列：讀法整理後的名稱（補了鄉鎮名的）→ 原因（審核紀錄列出） */
  skip?: Readonly<Record<string, string>>;
  /** 名稱的錯字：資料的名稱 → 正確的名稱（錯字不當別名）。改完不要是各鄉鎮都有的名稱（會再補鄉鎮名，對照表就對不到） */
  rename?: Readonly<Record<string, string>>;
  /**
   * 地址的錯字、少寫的鄉鎮：名稱（不能是各鄉鎮都有的名稱）→ [地址原文裡的字, 換成]。
   * 地址裡找不到要換的字（資料集改了寫法）時轉檔停下來。
   */
  addressFix?: Readonly<Record<string, readonly [from: string, to: string]>>;
  /** 和別筆是同一個地方：讀法整理後的名稱 → 合併時比對的名稱（同地址的攤販集中場併進市場；經濟部夜市清單的寫法） */
  matchNames?: Readonly<Record<string, string>>;
  /**
   * 地址看不出是哪個鄉鎮市區的列照收（區是 null），換座標時由公廁資料補區（toilets.ts：全縣市找，對到的公廁都在
   * 同一區才用）。基隆市的經濟部資料地址幾乎都沒寫區（「基隆市信二路204號」）；沒有門牌檔，對不到公廁就列成要手動
   */
  keepUnknownDistrict?: boolean;
}

export const MOEA_MARKETS_LABEL = '經濟部公有零售市場對照表（不收、改名、地址、合併）';

/** 經濟部公有零售市場清單（59855）的一個縣市 */
export function moeaMarkets(options: MoeaMarketsOptions = {}): DatasetDef {
  const { skip = {}, rename = {}, addressFix = {}, matchNames = {}, keepUnknownDistrict = false } = options;
  const names = [...Object.keys(skip), ...Object.values(rename), ...Object.keys(addressFix), ...Object.keys(matchNames)];
  return defineDataset(
    {
      id: '59855',
      file: '59855.json',
      source: MOEA_MARKETS_SOURCE,
      ...(names.length > 0 ? { overrides: { label: MOEA_MARKETS_LABEL, names } } : {}),
    },
    (records, { ctx }, info) => {
      const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
      for (const r of records) {
        if (!sameCounty(cell(r, '縣市'), ctx)) continue;
        const own = splitNameAliases(cell(r, '市集名稱'));
        if (!own.name) continue;
        const dataName = officialPlaceName(own.name, ctx);
        const fixedName = rename[dataName] ?? dataName;
        let address = moeaAddress(cell(r, '市集地址'));
        const fix = addressFix[fixedName];
        if (fix) {
          if (!address.includes(fix[0])) {
            throw new Error(`${MOEA_MARKETS_LABEL}：「${fixedName}」的地址「${address}」裡沒有「${fix[0]}」（資料集可能改了寫法，請更新對照表）`);
          }
          address = address.replace(fix[0], fix[1]);
        }
        const district = districtInAddress(address, ctx);
        const generic = GENERIC_MARKET_NAME_RE.test(fixedName);
        const name = generic && district ? `${district.replace(/[鄉鎮市區]$/, '')}${fixedName}` : fixedName;
        const reason = skip[name];
        if (reason !== undefined) {
          out.skipped.push({ dataset: info.id, name, reason });
          continue;
        }
        if (!district && !keepUnknownDistrict) {
          out.skipped.push({ dataset: info.id, name, reason: `地址看不出是哪個鄉鎮市區（${address || '空白'}）` });
          continue;
        }
        if (!district) out.notes.push({ dataset: info.id, name, note: `地址沒寫區（${address || '空白'}），區用公廁資料所在的區` });
        const remark = cell(r, '備註');
        if (remark) out.notes.push({ dataset: info.id, name, note: `備註：${remark}` });
        const aliases = [...new Set([...(name === fixedName ? [] : [fixedName]), ...own.aliases])].filter((a) => a !== name);
        const matchName = matchNames[name];
        out.candidates.push({
          dataset: info.id,
          source: info.source,
          name,
          aliases,
          district,
          address,
          ...moeaMarketKind(name, cell(r, '營業時間')),
          sessions: moeaMarketSessions(cell(r, '營業時間')),
          coords: null,
          phone: null,
          ...(matchName ? { matchName } : {}),
        });
      }
      return out;
    },
  );
}

// ---------------------------------------------------------------------------
// 各縣市（名稱都是讀法整理後的：補了鄉鎮名、「台」改成「臺」）
// ---------------------------------------------------------------------------

/** 新竹縣：竹北市的三個攤販集中場和同名的公有零售市場同一個地址，併成一個場地（攤販集中場的名稱當別名） */
export const HSINCHU_COUNTY_MARKETS: MoeaMarketsOptions = {
  matchNames: {
    新社攤販集中場: '新社公有零售市場',
    仁義攤販集中場: '仁義公有零售市場',
    竹北攤販集中場: '竹北公有零售市場',
  },
};

/** 苗栗縣：通霄鎮的市場名稱寫成「通宵」 */
export const MIAOLI_MARKETS: MoeaMarketsOptions = {
  rename: { 通宵公有零售市場: '通霄公有零售市場' },
};

/**
 * 苗栗縣的經濟部夜市清單：三義鄉的地址只寫地標（「水尾溪河川加蓋停車場及周邊區域(三義鄉廣盛村)」），
 * 村名放前面才能用整個廣盛村估計位置（地標還在括號裡）
 */
export const MIAOLI_NIGHT_MARKET_FIX: Readonly<Record<string, CandidateFix>> = {
  三義鄉休閒文化生活圈: { address: '三義鄉廣盛村(水尾溪河川加蓋停車場及周邊區域)' },
};

/**
 * 彰化縣：埔心鄉公有零售市場的營業時間寫「其他」、備註寫「全聯超市」：市場由超市在用，不是攤販擺攤的市場，
 * 不收（新北市清冊的超市也不收）
 */
export const CHANGHUA_MARKETS: MoeaMarketsOptions = {
  skip: { 埔心鄉公有零售市場: '經濟部資料的營業時間寫「其他」、備註寫「全聯超市」：市場由超市在用，不是攤販擺攤的市場' },
};

/**
 * 南投縣：
 * - 「兒十二鐵架市場」（埔里鎮東華路53號）：名稱看起來有錯字，查不到這個市場，不收（旁邊的第三公有零售市場、
 *   南門三市攤販集中區照收）
 * - 中興新村的兩個市場地址沒寫南投市（中興新村在南投市）
 * - 埔里的「市場夜市攤販集中區」和經濟部夜市清單的「魚市場夜市」同一個地址（南盛街88號），併成一個
 */
export const NANTOU_MARKETS: MoeaMarketsOptions = {
  skip: { 兒十二鐵架市場: '名稱看起來有錯字（「兒十二」），查不到這個市場（地址：埔里鎮東華路53號，旁邊的第三公有零售市場照收）' },
  addressFix: {
    中興新村光明市場: ['南投縣中興新村', '南投縣南投市中興新村'],
    中興新村第一市場: ['南投縣中興新村', '南投縣南投市中興新村'],
  },
  matchNames: { 市場夜市攤販集中區: '魚市場夜市' },
};

/**
 * 金門縣：
 * - 「東門臨的原攤販集中區」（金城鎮北堤路上）：名稱看起來有錯字，查不到這個攤販集中區，不收
 * - 地址錯字：「少美市場」＝沙美市場（金沙鎮沙美）、「烈與鄉」＝烈嶼鄉
 */
export const KINMEN_MARKETS: MoeaMarketsOptions = {
  skip: { 東門臨的原攤販集中區: '名稱看起來有錯字（「東門臨的原」），查不到這個攤販集中區（地址只寫「金城鎮北堤路上」）' },
  addressFix: {
    沙美市場: ['少美', '沙美'],
    東林市場: ['烈與鄉', '烈嶼鄉'],
  },
};

/**
 * 臺東縣的經濟部夜市清單：四維夜市的地址只寫「台東縣台東市四維路段」，同一列的介紹寫「從中華路至臨海路，
 * 總長約三百五十公尺」。臺東縣門牌檔裡四維路分一、二、三段，只有一段同時接到中華路一段與臨海路一段
 * （2026-12 核對：路口兩邊的門牌相距 8–12 公尺），寫成路段才估得出位置（不寫路段只能手動）
 */
export const TAITUNG_NIGHT_MARKET_FIX: Readonly<Record<string, CandidateFix>> = {
  四維夜市: { address: '臺東縣臺東市四維路一段(中華路一段至臨海路一段)' },
};

/**
 * 花蓮縣：慶豐市場的地址寫「吉安鄉慶豐村中山路473號」，沒寫路段。吉安鄉的中山路分一到四段，門牌檔裡
 * 慶豐村的中山路全部是三段（584 個門牌），三段 473 號也在慶豐村（2026-12 核對），補上「三段」才對得到門牌
 * （不補只能用整個慶豐村估計，誤差約 1 公里）
 */
export const HUALIEN_MARKETS: MoeaMarketsOptions = {
  addressFix: { 慶豐市場: ['中山路473號', '中山路三段473號'] },
};

/**
 * 花蓮縣的經濟部夜市清單：瑞穗週二夜市的地址只寫「瑞穗鄉瑞美村中強路」，同一列的介紹寫「每週二…於本鄉
 * 中強路上與民權東路交叉口南側」。寫成路口才估得出位置（只寫中強路只能用整條路估計）；估計位置留在草稿
 */
export const HUALIEN_NIGHT_MARKET_FIX: Readonly<Record<string, CandidateFix>> = {
  瑞穗週二夜市: { address: '瑞穗鄉瑞美村中強路(民權東路口)' },
};

/**
 * 基隆市：
 * - 地址幾乎都沒寫區：照收，由公廁資料補區（keepUnknownDistrict）
 * - 果菜批發市場（麥金路127巷8號）是批發市場，不是攤販擺攤的零售市場，不收
 */
export const KEELUNG_MARKETS: MoeaMarketsOptions = {
  keepUnknownDistrict: true,
  skip: { 果菜批發市場: '批發市場（果菜批發），不是攤販擺攤的零售市場' },
};

/**
 * 宜蘭縣：
 * - 五結、壯圍公有零售市場的備註寫「喜互惠」：市場由超市在用，不是攤販擺攤的市場，不收（彰化縣埔心鄉的全聯同理）
 * - 「東門夜間臨時攤販集中區」和經濟部夜市清單的「東門觀光夜市」同一個地址（宜蘭市聖後街31號），併成一個
 */
export const YILAN_MARKETS: MoeaMarketsOptions = {
  skip: {
    五結公有零售市場: '經濟部資料的備註寫「喜互惠」：市場由超市在用，不是攤販擺攤的市場',
    壯圍公有零售市場: '經濟部資料的備註寫「喜互惠」：市場由超市在用，不是攤販擺攤的市場',
  },
  matchNames: { 東門夜間臨時攤販集中區: '東門觀光夜市' },
};

/**
 * 嘉義縣：蒜頭公有零售市場的地址寫「嘉義縣蒜頭村111號」，沒寫鄉。蒜頭村在六腳鄉（環境部公廁資料的「蒜頭市場」
 * 登記在「嘉義縣六腳鄉蒜頭村111號」，2026-12 核對），補上六腳鄉
 */
export const CHIAYI_COUNTY_MARKETS: MoeaMarketsOptions = {
  addressFix: { 蒜頭公有零售市場: ['嘉義縣蒜頭村', '嘉義縣六腳鄉蒜頭村'] },
};

/** 屏東縣：潮州第三公有零售市場的備註寫「家具行」：市場由家具行在用，不是攤販擺攤的市場，不收 */
export const PINGTUNG_MARKETS: MoeaMarketsOptions = {
  skip: { 潮州第三公有零售市場: '經濟部資料的備註寫「家具行」：市場由家具行在用，不是攤販擺攤的市場' },
};

/** 澎湖縣：湖西攤販集中場的地址欄寫「說明湖西攤販己廢掉現由農會超市租用」：已廢止，不收 */
export const PENGHU_MARKETS: MoeaMarketsOptions = {
  skip: { 湖西攤販集中場: '經濟部資料的地址欄寫「說明湖西攤販己廢掉現由農會超市租用」：已廢止，現在是農會超市' },
};

/** 只有經濟部清單的縣市：縣市代碼 → 資料集（夜市清單在前：同一個地方的名稱、類型取夜市清單的） */
export const MOEA_ONLY_DATASETS: Readonly<Record<string, readonly DatasetDef[]>> = {
  '10004': [moeaNightMarkets(), moeaMarkets(HSINCHU_COUNTY_MARKETS)],
  '10005': [
    withCandidateFixes(moeaNightMarkets(), '經濟部夜市地址對照表（MIAOLI_NIGHT_MARKET_FIX）', MIAOLI_NIGHT_MARKET_FIX),
    moeaMarkets(MIAOLI_MARKETS),
  ],
  // 彰化縣：夜市清單沒有彰化縣的列。秀水鄉福安公有零售市場的地址「秀水鄉中正巷15號」沒有路名，門牌檔的中正巷
  // 在下崙村、沒有 15 號，轉檔列成要手動（2026-12 查不到官方寫的地址，不猜）
  '10007': [moeaNightMarkets(), moeaMarkets(CHANGHUA_MARKETS)],
  '10008': [moeaNightMarkets(), moeaMarkets(NANTOU_MARKETS)],
  // 雲林縣：不用對照表。斗南鎮中興夜市（地址「明昌中興段」）、雲林溪攤販臨時集中場（地址「雲林溪」）對不到門牌，
  // 轉檔列成要手動，不猜位置（中興夜市後來在第六十六～七十九包對照底圖標定；雲林溪在第一百二十七包照經濟部輔導頁的地址寫入）
  '10009': [moeaNightMarkets(), moeaMarkets()],
  '10014': [
    withCandidateFixes(moeaNightMarkets(), '經濟部夜市地址對照表（TAITUNG_NIGHT_MARKET_FIX）', TAITUNG_NIGHT_MARKET_FIX),
    moeaMarkets(),
  ],
  // 花蓮縣：慢城公園美食街（地址「鳳林鎮鎮民廣場旁」）、玉水圳臨時攤販集中區（地址「玉里鎮玉水圳上」）對不到門牌，
  // 轉檔列成要手動（2026-12 查不到官方寫的位置，不猜）
  '10015': [
    withCandidateFixes(moeaNightMarkets(), '經濟部夜市地址對照表（HUALIEN_NIGHT_MARKET_FIX）', HUALIEN_NIGHT_MARKET_FIX),
    moeaMarkets(HUALIEN_MARKETS),
  ],
  '09020': [moeaNightMarkets(), moeaMarkets(KINMEN_MARKETS)],
  // 以下沒有門牌檔（docs/DATA_SOURCES.md「全國」：基隆、宜蘭、連江找不到；嘉義縣、屏東、澎湖下載不到），座標用環境部公廁資料
  '10017': [moeaNightMarkets(), moeaMarkets(KEELUNG_MARKETS)],
  '10002': [moeaNightMarkets(), moeaMarkets(YILAN_MARKETS)],
  '10010': [moeaNightMarkets(), moeaMarkets(CHIAYI_COUNTY_MARKETS)],
  '10013': [moeaNightMarkets(), moeaMarkets(PINGTUNG_MARKETS)],
  '10016': [moeaNightMarkets(), moeaMarkets(PENGHU_MARKETS)],
  // 連江縣：只有 1 列（介壽獅子公有零售市場臨時市場，地址只寫「南竿鄉介壽村」）
  '09007': [moeaNightMarkets(), moeaMarkets()],
};
