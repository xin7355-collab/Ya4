/**
 * 嘉義市（10020）的資料集讀法（npm run data:national；共用的讀法工具在 datasets.ts，共用步驟在 national.ts）。
 *
 * 合併的優先順序：公有零售市場（52299）＞建設處的設攤路段與攤販集中場（chiayi-zones）＞經濟部夜市清單（95760）。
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
 * - 嘉義市政府建設處網站的「各公告設攤路段」與「湖美商展嘉義夜市攤販集中場」核准設置的消息（CHIAYI_CITY_ZONES；
 *   docs/DATA_SOURCES.md「嘉義市政府建設處的設攤路段與湖美夜市」）：官方網頁不是開放資料，只引用事實、附網址
 *   （ADR-0017 補充二）。
 */
import { type SessionDraft } from '../taichung/drafts';

import { type DatasetDef, cell, defineDataset, moeaNightMarkets, nightMarketSessions, withCandidateFixes } from './datasets';
import { type LegalBasis, type ReadOutput, type VenueKind, inDistrictBox, splitNameAliases } from './national';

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

/** 經濟部夜市清單（照經濟部的新增），套上 CHIAYI_NIGHT_MARKET_FIX；對照表對不到資料時轉檔會停 */
export const CHIAYI_NIGHT_MARKETS: DatasetDef = withCandidateFixes(
  moeaNightMarkets(),
  '經濟部夜市名稱、地址對照表（CHIAYI_NIGHT_MARKET_FIX）',
  CHIAYI_NIGHT_MARKET_FIX,
);

// ---------------------------------------------------------------------------
// 嘉義市政府建設處：公告設攤路段、核准設置的攤販集中場
// ---------------------------------------------------------------------------
//
// 輸入是兩個頁面整理成的 JSON（chiayi-city-zones.json：[{name, range, hours, stalls, manager, basis, updated,
// title, url}]，頁面上的原文不改；怎麼取得見 docs/DATA_SOURCES.md「嘉義市政府建設處的設攤路段與湖美夜市」）。
// - 「各公告設攤路段」：市府 89 年 9 月 4 日公告的 6 處暫准開放設攤路段。有攤數、營業時段、管理單位的 4 處：
//   文化路 App 已經有（經濟部夜市清單寫入的文化路夜市），新增共和路、永和街、南田路；蘭井街、向榮街只列了範圍
//   （CHIAYI_ZONE_SKIP，原因寫進審核紀錄）。
// - 「嘉義市湖美商展嘉義夜市攤販集中場」核准設置（2023-12-28）：市府核准的第一個民營攤販集中場，名稱用
//   湖美夜市（原名當別名）。
// 頁面上的設攤範圍是一串「路名：自某路口起至某路口止」，地址整理成「路名(起點至終點)」寫在對照表
// （CHIAYI_ZONE_FIX）；範圍是一整段路，位置用標定檔（VL_NAT_PINS）。

export const CHIAYI_CONSTRUCTION_DEPT = '嘉義市政府建設處';
/** 建設處網站「各公告設攤路段」 */
export const CHIAYI_ZONES_URL = 'https://economic.chiayi.gov.tw/cp.aspx?n=1056';
// 建設處網站的內容頁（cp.aspx?n=…）與最新消息（News_Content.aspx?n=…&sms=…&s=…）
const CHIAYI_PAGE_RE =
  /^https:\/\/economic\.chiayi\.gov\.tw\/(?:cp\.aspx\?n=\d{1,6}|News_Content\.aspx\?n=\d{1,6}&sms=\d{1,6}&s=\d{1,9})$/;

/** 頁面上的一處 → App 的寫法 */
export interface ChiayiZoneFix {
  /** App 的名稱（沒寫＝頁面上的名稱；改了名的，頁面上的名稱當別名） */
  name?: string;
  district: string;
  /** 設攤範圍整理成的地址（路名(起點至終點)，200 字以內） */
  address: string;
  legal: LegalBasis;
  kind: VenueKind;
  /** 頁面上的營業時間不寫成營業時段的原因（沒寫＝照頁面寫） */
  noSessions?: string;
}

export const CHIAYI_ZONE_FIX: Readonly<Record<string, ChiayiZoneFix>> = {
  // 頁面寫「湖美七路」，門牌與國土測繪中心底圖都是「湖美七街」（嘉義市沒有湖美七路的門牌）
  嘉義市湖美商展嘉義夜市攤販集中場: {
    name: '湖美夜市',
    district: '西區',
    address: '湖美八路、湖美七街、健康二路、健康三路之間',
    legal: '合法夜市',
    kind: '夜市',
    noSessions:
      '這是 2023 年核准設置時寫的營業時間；報導說 2025 年颱風停業後重新開幕時改了營業日，市府沒有新的公告。' +
      '營業日寫錯比沒寫糟（攤販會白跑一趟），不寫營業時段',
  },
  共和路設攤區段: {
    district: '東區',
    address:
      '共和路(民族路至公明路)、文昌街(民族路至公明路)、忠孝路(延平街至公明路)、中正路(忠孝路至文昌街)、' +
      '光彩街(忠孝路至文昌街)、蘭井街(忠孝路至文昌街)、延平街(共和路至文昌街)',
    legal: '攤販集中區',
    kind: '市集場地',
  },
  永和街設攤區段: {
    district: '西區',
    address: '永和街(垂楊路至民族路)、康樂街(廣寧街至新民路)、廣寧街(垂楊路至康樂街)',
    legal: '攤販集中區',
    kind: '市集場地',
  },
  南田路設攤區段: { district: '東區', address: '南田路(宣信街至興業東路)', legal: '攤販集中區', kind: '市集場地' },
};

/** 頁面上有、但不收的（原因寫進審核紀錄） */
export const CHIAYI_ZONE_SKIP: Readonly<Record<string, string>> = {
  文化路設攤區段:
    'App 已經有：文化路夜市（經濟部夜市清單的「文化路設攤區路段」寫入）；市府頁的設攤範圍、營業時間（下午5時起至翌日上午6時止）和 App 的一樣',
  蘭井街設攤區段:
    '市府頁只列設攤範圍（文化路口至興中街口），沒寫攤數、營業時間；和文化路同一個自治會管理，但沒寫是不是文化路夜市的一部分',
  向榮街設攤區段: '市府頁只寫「五顯帝廟旁」，沒寫攤數、營業時間、管理單位',
};

export const CHIAYI_CITY_ZONES = defineDataset(
  {
    id: 'chiayi-zones',
    file: 'chiayi-city-zones.json',
    source: {
      kind: 'official_site',
      title: `${CHIAYI_CONSTRUCTION_DEPT}：各公告設攤路段`,
      publisher: CHIAYI_CONSTRUCTION_DEPT,
      url: CHIAYI_ZONES_URL,
    },
    // 對照表檢查比的是讀出來的名稱：改了名的（湖美夜市）用 App 的名稱，不收的用頁面上的名稱
    overrides: {
      label: '設攤路段對照表（CHIAYI_ZONE_FIX、CHIAYI_ZONE_SKIP）',
      names: [...Object.entries(CHIAYI_ZONE_FIX).map(([raw, f]) => f.name ?? raw), ...Object.keys(CHIAYI_ZONE_SKIP)],
    },
  },
  (records, _rc, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const raw = cell(r, 'name');
      if (!raw) continue;
      const skip = CHIAYI_ZONE_SKIP[raw];
      if (skip) {
        out.skipped.push({ dataset: info.id, name: raw, reason: skip });
        continue;
      }
      const fix = CHIAYI_ZONE_FIX[raw];
      if (!fix) {
        out.skipped.push({ dataset: info.id, name: raw, reason: '不在對照表（CHIAYI_ZONE_FIX）：不知道在哪一區、設攤範圍怎麼寫成地址' });
        continue;
      }
      const url = cell(r, 'url');
      const title = cell(r, 'title');
      if (!CHIAYI_PAGE_RE.test(url) || !title) {
        out.skipped.push({ dataset: info.id, name: raw, reason: `頁面網址不是嘉義市政府建設處網站的頁面，或沒有頁面標題（${url || '網址空白'}）` });
        continue;
      }
      const name = fix.name ?? raw;
      const hours = cell(r, 'hours');
      let sessions: SessionDraft[] = [];
      if (fix.noSessions) {
        out.notes.push({ dataset: info.id, name, note: `市府頁的營業時間「${hours}」沒有寫成營業時段：${fix.noSessions}` });
      } else {
        const parsed = nightMarketSessions(hours, name, '市府資料');
        if (parsed.problem) out.notes.push({ dataset: info.id, name, note: `${parsed.problem}，沒有營業時段` });
        // 「營業時段約自早上7時至13時」：時間是大約的，備註寫出來（攤販才知道開收市不是準時）
        const approx = /約/.test(hours) ? '市府資料寫的是大約時間' : '';
        sessions = parsed.sessions.map((s) => ({ ...s, note: [s.note, approx].filter(Boolean).join('；') }));
      }
      const facts = ['stalls', 'manager', 'basis']
        .map((k) => cell(r, k))
        .filter(Boolean)
        .concat(cell(r, 'updated') ? [`頁面日期 ${cell(r, 'updated')}`] : []);
      if (facts.length > 0) {
        out.notes.push({ dataset: info.id, name, note: `市府頁面：${facts.join('；')}（App 沒有對應欄位，只記在這裡）` });
      }
      out.candidates.push({
        dataset: info.id,
        source: { kind: 'official_site', title: `${CHIAYI_CONSTRUCTION_DEPT}：${title}`, publisher: CHIAYI_CONSTRUCTION_DEPT, url },
        name,
        aliases: name === raw ? [] : [raw],
        district: fix.district,
        address: fix.address,
        legal: fix.legal,
        kind: fix.kind,
        sessions,
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

export const CHIAYI_CITY_DATASETS: readonly DatasetDef[] = [CHIAYI_MARKETS, CHIAYI_CITY_ZONES, CHIAYI_NIGHT_MARKETS];
