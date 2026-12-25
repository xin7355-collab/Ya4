/**
 * 全國轉檔：讀檔、資料集定義的共用工具，與臺北市、新北市、經濟部清單的讀法（npm run data:national；
 * 共用步驟在 national.ts；其他縣市的讀法各一個檔案：taoyuan.ts、tainan.ts…）。
 *
 * 每份資料集一個 DatasetDef（輸入檔名、資料來源、讀法）；counties.ts 的 COUNTY_DATASETS 依合併的優先順序
 * 列出每個縣市用哪幾份。
 * 讀法只取場地層級的公開欄位：名稱、地址、區、類型、管理單位的電話、營業時間。資料集裡的人名、手機、
 * 攤商名稱一律不讀（CLAUDE.md §8）。
 *
 * 臺北市（63000）：市場處網站的公有市場（每個市場一頁）＞民有市場（132159）＞攤販集中場（121594）。
 *   經濟部夜市清單（95760）的臺北市 11 列都是攤販集中場：只把對得上的標成夜市、補上別名，不另外新增。
 *   市府的「公有零售市場」資料集（130556）是 108 年的，市場改建、搬遷後沒更新（南門市場還寫中繼市場），
 *   改用市場處網站的現況。
 * 新北市（65000）：公有攤販集中場清冊（125838）＞公有市場及超市清冊（125863，超市、店家不收）＞市場處網站「迺夜市」
 *   （newtaipei.ts，只收合法夜市）＞市場處網站「公有零售市場」（newtaipei.ts，只補營業時段）＞經濟部夜市清單
 *   （市場處列為「列管夜市」的興仁夜市不收）。
 * 經濟部的公有零售市場清單（59855）是 2017 年的，比兩市自己的清冊舊，兩市都不用。
 */
import { TextDecoder } from 'node:util';

import {
  type LngLat,
  type SessionDraft,
  cleanText,
  csvRecords,
  formatWeekdays,
  keyText,
  normalizeText,
  parseAddress,
} from '../taichung/drafts';

import {
  type Candidate,
  type CountyContext,
  type DistrictBoundary,
  type LegalBasis,
  type ReadOutput,
  type SourceInfo,
  type TimeRange,
  type VenueKind,
  districtOf,
  districtOfDoorplateCode,
  inDistrictBox,
  officePhone,
  parseTimeRanges,
  recurrenceFromClosedDays,
  sessionOf,
  sessionTypeOf,
  splitNameAliases,
} from './national';

// ---------------------------------------------------------------------------
// 讀檔：位元組 → 文字 → 「欄名 → 值」
// ---------------------------------------------------------------------------

// App 顯示不出來、或表示編碼讀錯的字：C1 控制字元、私人使用區（Big5 造字區）、U+FFFD（來源本身已經壞了）。
// Node 的 Big5 解碼器（ICU 的 windows-950 對照）就算 fatal: true 也不擋所有不合法的位元組：0x80 照搬成 U+0080、
// 0xFF 變成 U+F8F8、0xFEFE 這種造字區變成私人使用區的字（實測 Node 22）。只靠 fatal 會讓亂碼、豆腐字悄悄進資料。
const UNDISPLAYABLE_RE = /[\u0080-\u009f\ue000-\uf8ff\ufffd]/;

function undisplayableAt(text: string): string | null {
  const m = UNDISPLAYABLE_RE.exec(text);
  if (!m) return null;
  const line = text.slice(0, m.index).split('\n').length;
  const code = (m[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');
  return `第 ${line} 行有 App 顯示不出來的字（U+${code}）`;
}

export type DecodedDataset = { text: string; encoding: 'UTF-8' | 'Big5' } | { problem: string };

/**
 * 檔案位元組 → 文字：先試 UTF-8（開頭的 BOM 拿掉），不是再試 Big5（臺北市資料大平臺的 CSV 是 Big5）。
 * 解不開、或解出 App 顯示不出來的字（造字、讀錯編碼）回傳 problem：寧可停下來給人看，也不要讓亂碼進正式資料。
 * 這裡是轉檔程式（只在 Node 跑），可以用 Node 的 TextDecoder（App 不能用，見 src/lib/csvFile.ts）；
 * 明確從 node:util 匯入，不靠 Jest 環境有沒有全域的 TextDecoder。
 */
export function decodeDatasetBytes(bytes: Uint8Array): DecodedDataset {
  const tryDecode = (label: 'utf-8' | 'big5'): string | null => {
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
    } catch {
      return null;
    }
  };
  const utf8 = tryDecode('utf-8');
  if (utf8 !== null) {
    const bad = undisplayableAt(utf8);
    return bad ? { problem: `是 UTF-8，但${bad}` } : { text: utf8, encoding: 'UTF-8' };
  }
  const big5 = tryDecode('big5');
  if (big5 === null) return { problem: '不是 UTF-8 也不是 Big5，可能下載壞了' };
  const bad = undisplayableAt(big5);
  return bad ? { problem: `不是 UTF-8；當成 Big5 讀，${bad}：可能是 Big5 造字，或根本不是 Big5` } : { text: big5, encoding: 'Big5' };
}

const XML_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXmlText(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e.startsWith('#x') || e.startsWith('#X')) return String.fromCodePoint(Number.parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(Number(e.slice(1)));
    return XML_ENTITIES[e.toLowerCase()] ?? whole;
  });
}

/**
 * data.gov.tw 資料集頁「匯出 XML」的格式：<row><Col1 name='欄名'>值</Col1>…</row>（經濟部 59855、95760 的
 * CSV 連結壞掉，只能用匯出的 XML／JSON；docs/DATA_SOURCES.md）。值可以有換行；空值可能寫成 <Col6 name='備註'/>。
 */
export function exportXmlRecords(text: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const row of text.matchAll(/<row>([\s\S]*?)<\/row>/g)) {
    const rec: Record<string, string> = {};
    for (const c of (row[1] ?? '').matchAll(/<(Col\d+) name=(['"])(.*?)\2\s*(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
      const key = decodeXmlText(c[3] ?? '').trim();
      if (key) rec[key] = decodeXmlText(c[4] ?? '').trim();
    }
    out.push(rec);
  }
  return out;
}

/** JSON 陣列（data.gov.tw「匯出 JSON」、市場處網站整理出來的清單）→ 每個值都轉成字串 */
export function jsonRecords(text: string): Record<string, string>[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('JSON 不是陣列');
  return data.map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error('JSON 陣列裡有不是物件的東西');
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).map(([k, v]) => [
        k.trim(),
        typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v),
      ]),
    );
  });
}

/** 依副檔名讀成「欄名 → 值」 */
export function datasetRecords(fileName: string, text: string): Record<string, string>[] {
  if (/\.csv$/i.test(fileName)) return csvRecords(text);
  if (/\.xml$/i.test(fileName)) return exportXmlRecords(text);
  if (/\.json$/i.test(fileName)) return jsonRecords(text);
  throw new Error(`${fileName}：只認得 .csv、.xml、.json`);
}

// ---------------------------------------------------------------------------
// 資料集定義
// ---------------------------------------------------------------------------

export interface ReadContext {
  ctx: CountyContext;
  boundaries: readonly DistrictBoundary[];
}

export interface DatasetInfo {
  /** 資料集代碼（data.gov.tw 的編號；官方網站整理的用英文代號） */
  id: string;
  /** 輸入資料夾裡的檔名（怎麼取得見 docs/DATA_SOURCES.md「全國」） */
  file: string;
  /** 寫入包的資料來源（一份 CSV＝一個來源；讀法可以每筆給自己的來源，例：市場處每個市場一頁） */
  source: SourceInfo;
  /**
   * 讀法裡的對照表（名稱 → 特殊處理）：每個名稱都要對到這份資料的某一筆。官網或資料集改了寫法、
   * 對照表對不到時，build-national.gen.ts 停下來（staleOverrides），不讓特殊處理默默失效。
   */
  overrides?: { label: string; names: readonly string[] };
}

export interface DatasetDef extends DatasetInfo {
  read(records: readonly Record<string, string>[], rc: ReadContext): ReadOutput;
}

export type Reader = (records: readonly Record<string, string>[], rc: ReadContext, info: DatasetInfo) => ReadOutput;

/** 資料集定義：讀法拿到自己的代碼與來源（不用 this，拆開呼叫也不會錯） */
export function defineDataset(info: DatasetInfo, reader: Reader): DatasetDef {
  return { ...info, read: (records, rc) => reader(records, rc, info) };
}

/** 讀一格：去掉看不到的字元與頭尾空白；第一個有的欄名 */
export function cell(r: Readonly<Record<string, string>>, ...keys: string[]): string {
  for (const k of keys) {
    const v = r[k];
    if (v !== undefined) return cleanText(v);
  }
  return '';
}

export const unique = (list: readonly string[]) => [...new Set(list)];

/** 地址開頭的區（拿掉縣市後；台／臺都可以）；沒有回傳 null */
export function districtInAddress(address: string, ctx: CountyContext): string | null {
  const parsed = parseAddress(address, null, ctx.region);
  if (parsed?.district) return parsed.district;
  let t = normalizeText(address);
  for (const p of ctx.region.countyPrefixes) {
    const n = normalizeText(p);
    if (t.startsWith(n)) {
      t = t.slice(n.length);
      break;
    }
  }
  return [...ctx.region.districts].sort((a, b) => b.length - a.length).find((d) => t.startsWith(d)) ?? null;
}

/** 同一個縣市（「臺北市」「台北市」；「桃園」「宜蘭」這種省略的也算，「嘉義」「新竹」分不出市、縣不算） */
const AMBIGUOUS_COUNTY_SHORT: ReadonlySet<string> = new Set(['嘉義', '新竹']);
export function sameCounty(raw: string, ctx: CountyContext): boolean {
  const n = normalizeText(raw);
  if (!n) return false;
  if (ctx.region.countyPrefixes.some((p) => normalizeText(p) === n)) return true;
  const short = ctx.name.replace(/[市縣]$/, '');
  return n === short && !AMBIGUOUS_COUNTY_SHORT.has(short);
}

/** 一個時段（時間空白＝資料沒寫時刻，類型要指定） */
export function session(opensAt: string, closesAt: string, recurrence: string, note = '', sessionType?: string): SessionDraft {
  if (!opensAt || !closesAt) return { sessionType: sessionType ?? '其他', recurrence, opensAt: '', closesAt: '', note };
  const s = sessionOf({ opensAt, closesAt }, recurrence, note);
  return sessionType ? { ...s, sessionType } : s;
}

// ---------------------------------------------------------------------------
// 臺北市：市場處網站「傳統市(商)場」（每個市場一頁）
// ---------------------------------------------------------------------------
//
// 輸入是 47 個市場頁面整理成的 JSON（[{title, name, address, closed, hours, url}]；頁面上的市場名稱、地址、
// 休市日、營業時間，原文不改；頁面上自治會會長的姓名、電話沒有整理進來）。一個市場一個資料來源：場地頁點出處
// 直接到那個市場的頁面。

export const TCMA_LIST_URL = 'https://www.tcma.gov.taipei/News.aspx?n=1A4C7120ABFD0F9F&sms=26C5BF03E7963F4E';
const TCMA_PAGE_RE = /^https:\/\/www\.tcma\.gov\.taipei\/News_Content\.aspx\?[\w=&]+$/;
const TCMA_PREFIX_RE = /^(?:臺北市|台北市|臺北|台北)(?:公有)?/;
/** 每週一休市（公有市場最常見的寫法；各縣市的讀法共用） */
export const MON_OFF = '每天（週一公休）';

export type SessionSpec = readonly [opensAt: string, closesAt: string, recurrence: string, note?: string, sessionType?: string];

/**
 * 營業時間各樓層不同、休市日寫法特殊的市場：照頁面的文字整理成時段（備註寫哪一層、哪幾攤）。
 * 其他市場照「營業時間」「休市日」兩欄自動轉（parseTimeRanges、recurrenceFromClosedDays）。
 * 頁面改了寫法、這裡的名稱對不到任何市場時，build-national.gen.ts 會停下來（不讓舊的對照表默默失效）。
 */
export const TCMA_SESSIONS: Readonly<Record<string, readonly SessionSpec[]>> = {
  西門商場: [
    ['10:00', '02:00', '每天', '成都路第1至36攤'],
    ['07:00', '00:00', '每天', '內江街第37至57攤'],
  ],
  西寧市場: [
    ['05:40', '20:00', MON_OFF, '一樓'],
    ['04:00', '12:00', MON_OFF, '地下一樓'],
  ],
  士林市場: [
    ['06:00', '12:00', MON_OFF, '一樓早市'],
    ['17:00', '00:00', '每天', '一樓夜市'],
    ['15:00', '00:00', '每週一、二、三、四、五', '地下美食街（各攤自行排休）'],
    ['12:00', '00:00', '每週六、日', '地下美食街，國定假日同週末時間（各攤自行排休）', '日間市場'],
  ],
  華山市場: [
    ['09:00', '19:00', '每週二、三、四、五、六', '一樓、二樓百貨攤'],
    ['05:00', '14:00', '每週二、三、四、五、六', '二樓飲食攤'],
    ['09:00', '14:00', '每週日', '一樓、二樓'],
  ],
  永樂市場: [
    ['08:00', '16:00', MON_OFF, '一樓；遇農曆初一、十五、初二、十六不休市'],
    ['09:00', '18:00', '每天（週日公休）', '二、三樓'],
  ],
  士東市場: [
    ['07:00', '18:30', MON_OFF, '一樓'],
    ['07:30', '21:00', MON_OFF, '二樓'],
  ],
  中崙市場: [
    ['06:00', '12:30', MON_OFF, '一樓'],
    ['10:00', '22:30', '每天', '二樓'],
  ],
  西湖市場: [
    ['07:00', '13:00', '每天', '一樓；生鮮蔬果週一休市'],
    ['11:00', '20:00', '每天', '二樓'],
  ],
  龍山商場: [
    ['10:00', '22:00', '每天', '地下一樓、二樓、三樓'],
    ['10:30', '19:00', '每天', '一樓飲食部；每月最後一週的週日休市'],
  ],
  光華數位新天地: [['11:00', '21:00', '每天', '每月最後一個週二公休']],
  中研市場: [['07:00', '14:00', '每天', '隔週週一休市；115年12月15日重新開市']],
  直興市場: [['08:00', '15:00', '每天', '部分攤商週一休市']],
  雙連市場: [['', '', MON_OFF, '24 小時營業', '其他']],
};

/** 市場處的名稱：拿掉「臺北市公有」；括號裡是另一個名稱（「(原東門市場)」「（成功中繼市場）」）當別名 */
export function tcmaNames(rawName: string, rawTitle: string): { name: string; aliases: string[] } {
  const strip = (s: string) => s.replace(TCMA_PREFIX_RE, '');
  const own = splitNameAliases(rawName, () => true);
  const title = splitNameAliases(rawTitle, () => true);
  const name = strip(own.name);
  const aliases = unique([...own.aliases, title.name, ...title.aliases].map(strip)).filter(
    (a) => a.length >= 2 && a !== name,
  );
  return { name, aliases };
}

/** 營業時間、休市日兩欄 → 時段；看不懂回傳 null */
export function tcmaSessions(hours: string, closed: string): SessionDraft[] | null {
  const ranges = parseTimeRanges(hours);
  const recurrence = recurrenceFromClosedDays(closed);
  if (ranges.length === 0 || !recurrence) return null;
  return ranges.map((r) => sessionOf(r, recurrence));
}

export const TAIPEI_MARKETS = defineDataset(
  {
    id: 'tcma',
    file: 'tcma-markets.json',
    source: { kind: 'official_site', title: '臺北市市場處「傳統市(商)場」', publisher: '臺北市市場處', url: TCMA_LIST_URL },
    overrides: { label: '市場處營業時間對照表（TCMA_SESSIONS）', names: Object.keys(TCMA_SESSIONS) },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = tcmaNames(cell(r, 'name'), cell(r, 'title'));
      const url = cell(r, 'url');
      const address = cell(r, 'address');
      if (!name) continue;
      if (!TCMA_PAGE_RE.test(url)) {
        out.skipped.push({ dataset: info.id, name, reason: `頁面網址不是市場處網站的市場頁（${url || '空白'}）` });
        continue;
      }
      const district = districtInAddress(address, ctx);
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `地址看不出是哪一區（${address || '空白'}）` });
        continue;
      }
      const specs = TCMA_SESSIONS[name];
      const sessions = specs ? specs.map((s) => session(...s)) : (tcmaSessions(cell(r, 'hours'), cell(r, 'closed')) ?? []);
      if (sessions.length === 0) {
        out.notes.push({
          dataset: info.id,
          name,
          note: `營業時間「${cell(r, 'hours')}」、休市「${cell(r, 'closed')}」看不懂，沒有營業時段`,
        });
      }
      out.candidates.push({
        dataset: info.id,
        source: { kind: 'official_site', title: `臺北市市場處「傳統市(商)場」：${name}`, publisher: '臺北市市場處', url },
        name,
        aliases,
        district,
        address,
        legal: '公有市場',
        kind: '公有市場',
        sessions,
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

// ---------------------------------------------------------------------------
// 臺北市民有市場（132159）
// ---------------------------------------------------------------------------

export const TAIPEI_PRIVATE_MARKETS = defineDataset(
  {
    id: '132159',
    file: '132159.csv',
    source: { kind: 'gov_open_data', title: '臺北市民有市場', publisher: '臺北市市場處', url: 'https://data.gov.tw/dataset/132159' },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const { name, aliases } = splitNameAliases(cell(r, '市場名稱'));
      if (!name) continue;
      // 地址第二行是「(通訊地址)」，不是市場的位置
      const address = (r['市場地址'] ?? '').split(/\r?\n/)[0]?.trim() ?? '';
      const district = districtOf(cell(r, '行政區'), ctx) ?? districtInAddress(address, ctx);
      const remark = cell(r, '備註');
      if (/程序中/.test(remark)) out.notes.push({ dataset: info.id, name, note: `備註：${remark.replace(/^\d+年開業\s*/, '')}` });
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address,
        legal: '民有市場',
        kind: '民有市場',
        sessions: [],
        coords: null,
        phone: null,
      });
    }
    return out;
  },
);

// ---------------------------------------------------------------------------
// 臺北市攤販集中場（121594）
// ---------------------------------------------------------------------------
//
// 名稱多半只寫路名（「廣州街」），補上「攤販集中場」（資料集名稱）；已經是「○○夜市」「○○市場」這種的不補。
// 括號：「(俗稱萬華夜市)」是別名；「(華西街商圈區協會)」「〈朱崙公園〉」是管理單位、地標，不要。
// 「臨江街日市」是臨江街的白天時段（座標相同），合成同一個場地的兩個時段。
// 座標欄寫成度分秒（121°29'51.4），但有幾列其實是小數（121°49'92.6＝121.49926）：兩種讀法都試，
// 落在資料寫的那一區的才用。

/**
 * 市場處寫明是「無證攤販聚集區」的 11 處：《臺北市攤販管理工作執行試辦計畫》附表三（市府專案納管；
 * https://laws.gov.taipei/Law/File/0000409206），市場處網站各場地頁的標題也這樣寫。
 * 這份資料集把它們和市府公告設置的臨時攤販集中場放在同一張表，沒有欄位可以分；以前全部標成攤販集中區，
 * App 就顯示合法性已經查證，攤販會以為去了就能合法擺（ADR-0021 補充十三，2026-12-25 改正）。
 * 名稱照資料集寫的（括號不算）。附表改版、資料集改名稱時，對不到的會讓轉檔停下來（staleOverrides）。
 */
export const TAIPEI_UNLICENSED_ZONES: readonly string[] = [
  '臨江街日市',
  '民生西路45巷',
  '民族東路410巷',
  '公館夜市',
  '太平市場',
  '艋舺夜市',
  '景美夜市',
  '石牌商城',
  '士林夜市',
  '中坡市場',
  '成德市場外攤',
];

const STALL_NAME_END_RE = /(?:夜市|市場|市集|商圈|玉市|特區|廣場|商城|攤)$/;
const STALL_SUFFIX = '攤販集中場';
const STREET_IN_NAME_RE = /^(.+?(?:路|街|大道)(?:[一二三四五六七八九十\d]+段)?)/;
/** 名稱看不出路名、地址欄只寫起訖路口的：補上路名（地址才看得出在哪條路上） */
const STALL_STREET_FIX: Readonly<Record<string, string>> = { 寧夏夜市: '寧夏路' };

export function stallZoneName(raw: string): {
  name: string;
  base: string;
  aliases: string[];
  daySession: boolean;
  unlicensed: boolean;
} {
  const { name: full, aliases } = splitNameAliases(raw);
  const daySession = full.length > 3 && full.endsWith('日市');
  const base = daySession ? full.slice(0, -2) : full;
  return {
    name: STALL_NAME_END_RE.test(base) ? base : `${base}${STALL_SUFFIX}`,
    base,
    aliases,
    daySession,
    unlicensed: TAIPEI_UNLICENSED_ZONES.includes(full),
  };
}

/** 地址欄只寫起訖（「梧州街至環河南路間」）時，前面補上名稱的路名：「廣州街（梧州街至環河南路間）」 */
export function stallZoneAddress(base: string, address: string): string {
  const street = STALL_STREET_FIX[base] ?? STREET_IN_NAME_RE.exec(base)?.[1];
  if (!street || keyText(address).includes(keyText(street))) return address;
  return `${street}（${address}）`;
}

/** 「121°29'51.4」→ 度分秒的值，與「其實是小數」（121.49514）的值；格式不對都是 null */
export function dmsOrDecimal(raw: string): { dms: number | null; decimal: number | null } {
  const m = /^(\d{2,3})°(\d{1,2})['’′](\d{1,2})(?:\.(\d+))?["”″]?$/.exec(raw.normalize('NFKC').replace(/\s+/g, ''));
  if (!m || !m[1] || !m[2] || !m[3]) return { dms: null, decimal: null };
  const deg = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(`${m[3]}.${m[4] ?? '0'}`);
  const dms = min < 60 && sec < 60 ? deg + min / 60 + sec / 3600 : null;
  const decimal = Number(`${m[1]}.${m[2].padStart(2, '0')}${m[3]}${m[4] ?? ''}`);
  return { dms, decimal: Number.isFinite(decimal) ? decimal : null };
}

/** 座標兩種讀法，落在那一區範圍（外加 500 公尺）裡的才用；都不在回傳 null */
export function stallZoneCoords(lngRaw: string, latRaw: string, district: string, ctx: CountyContext): LngLat | null {
  const lng = dmsOrDecimal(lngRaw);
  const lat = dmsOrDecimal(latRaw);
  const tries: LngLat[] = [];
  if (lng.dms !== null && lat.dms !== null) tries.push({ lng: lng.dms, lat: lat.dms });
  if (lng.decimal !== null && lat.decimal !== null) tries.push({ lng: lng.decimal, lat: lat.decimal });
  return tries.find((p) => inDistrictBox(ctx, district, p)) ?? null;
}

/** 營業日欄：「每日」「日」「六日」 */
function stallZoneRecurrence(raw: string): { recurrence: string; note: string } | null {
  switch (normalizeText(raw)) {
    case '每日':
      return { recurrence: '每天', note: '' };
    case '日':
      // 寫「日」的有景美夜市（每天晚上都開）這種：看起來是「每日」少一個字，不是只有週日
      return { recurrence: '每天', note: '市府資料的營業日只寫「日」（本站當作每天），請向管理單位確認' };
    case '六日':
      return { recurrence: '每週六、日', note: '' };
    default:
      return null;
  }
}

const HHMM_RE = /^(\d{1,2}):(\d{2})$/;
function clockText(raw: string): string | null {
  const m = HHMM_RE.exec(raw.normalize('NFKC').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return `${String(h === 24 ? 0 : h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export const TAIPEI_STALL_ZONES = defineDataset(
  {
    id: '121594',
    file: '121594.csv',
    source: { kind: 'gov_open_data', title: '臺北市攤販集中場', publisher: '臺北市市場處', url: 'https://data.gov.tw/dataset/121594' },
    overrides: {
      label: '無證攤販聚集區名單（TAIPEI_UNLICENSED_ZONES）',
      // 臨江街日市和臨江街（夜市）讀成同一個場地名稱
      names: [...new Set(TAIPEI_UNLICENSED_ZONES.map((n) => stallZoneName(n).name))],
    },
  },
  (records, { ctx }, info) => {
    const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
    for (const r of records) {
      const raw = cell(r, 'xbody');
      if (!raw) continue;
      // 「臨江街日市」是臨江街的白天時段：名稱相同，合併時成為同一個場地的另一個時段
      const { name, base, aliases, unlicensed } = stallZoneName(raw);
      const district = districtOf(cell(r, 'stitle'), ctx);
      if (!district) {
        out.skipped.push({ dataset: info.id, name, reason: `看不懂行政區「${cell(r, 'stitle')}」` });
        continue;
      }
      const coords = stallZoneCoords(cell(r, 'GTag_longitude'), cell(r, 'GTag_latitude'), district, ctx);
      if (!coords) {
        out.notes.push({
          dataset: info.id,
          name,
          note: `座標（${cell(r, 'GTag_longitude')}, ${cell(r, 'GTag_latitude')}）兩種讀法都不在${district}，改用地址找位置`,
        });
      }
      const rec = stallZoneRecurrence(cell(r, 'xcreatedDate'));
      const opensAt = clockText(cell(r, 'xstartTime'));
      const closesAt = clockText(cell(r, 'xendTime'));
      const sessions: SessionDraft[] = [];
      if (rec && opensAt && closesAt && opensAt !== closesAt) {
        sessions.push(session(opensAt, closesAt, rec.recurrence, rec.note));
      } else {
        out.notes.push({
          dataset: info.id,
          name,
          note: `營業日「${cell(r, 'xcreatedDate')}」、時間「${cell(r, 'xstartTime')}–${cell(r, 'xendTime')}」看不懂，沒有營業時段`,
        });
      }
      const isNight = name.includes('夜市') || sessions.some((s) => s.sessionType === '夜市');
      out.candidates.push({
        dataset: info.id,
        source: info.source,
        name,
        aliases,
        district,
        address: stallZoneAddress(base, cell(r, 'xAddress')),
        // 臨江街的日市是無證聚集區、夜市是公告設置的：合成一個場地，照夜市那一列（清冊裡排在前面，合併取第一筆）
        legal: unlicensed ? '合法性未查證' : '攤販集中區',
        kind: isNight ? '夜市' : '市集場地',
        sessions,
        coords,
        phone: null,
      });
    }
    return out;
  },
);

// ---------------------------------------------------------------------------
// 新北市：公有市場及超市清冊（125863）、公有攤販集中場清冊（125838）
// ---------------------------------------------------------------------------
//
// 兩份同樣的欄位（名稱欄名不同）；沒有營業時間（只有早市、黃昏市場這種類型，沒有星期與時刻，做不成營業時段）。
// 電話是區公所或市場管理單位的市話（(02)26101533）。超市、店家不是攤販擺攤的市場，不收。

const NTPC_SKIP_TYPES: ReadonlySet<string> = new Set(['超市', '店家']);

function readNtpcList(
  def: DatasetInfo,
  records: readonly Record<string, string>[],
  ctx: CountyContext,
  nameColumns: readonly string[],
  allStallZones: boolean,
): ReadOutput {
  const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
  for (const r of records) {
    const rawName = cell(r, ...nameColumns);
    if (!rawName) continue;
    const { name, aliases } = splitNameAliases(rawName);
    const types = cell(r, 'types');
    if (NTPC_SKIP_TYPES.has(types)) {
      out.skipped.push({ dataset: def.id, name, reason: `清冊的類型是「${types}」，不是攤販擺攤的市場` });
      continue;
    }
    const district = districtOfDoorplateCode(ctx, cell(r, 'areacode')) ?? districtOf(cell(r, 'town'), ctx);
    // 「新北市林口區林口區麗園一街35號」：區名重複
    const address = cell(r, 'address').replace(/([^\s市縣]{1,3}[區鄉鎮市])\1/, '$1');
    const stallZone = allStallZones || /攤販集中|攤集/.test(rawName);
    const legal: LegalBasis = stallZone ? '攤販集中區' : '公有市場';
    const kind: VenueKind = types === '夜市' ? '夜市' : stallZone ? '市集場地' : '公有市場';
    out.candidates.push({
      dataset: def.id,
      source: def.source,
      name,
      aliases,
      district,
      address,
      legal,
      kind,
      sessions: [],
      coords: null,
      phone: officePhone(cell(r, 'phone')),
    });
  }
  return out;
}

export const NTPC_MARKETS = defineDataset(
  {
    id: '125863',
    file: '125863.csv',
    source: {
      kind: 'gov_open_data',
      title: '新北市公有市場及超市清冊',
      publisher: '新北市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/125863',
    },
  },
  (records, { ctx }, info) => readNtpcList(info, records, ctx, ['name'], false),
);

export const NTPC_STALL_ZONES = defineDataset(
  {
    id: '125838',
    file: '125838.csv',
    source: {
      kind: 'gov_open_data',
      title: '新北市公有攤販集中場清冊',
      publisher: '新北市政府經濟發展局',
      url: 'https://data.gov.tw/dataset/125838',
    },
  },
  (records, { ctx }, info) => {
    // 名稱欄的標題是「public_open－air_market」（全形的減號），寫法變了也找得到
    const nameColumns = [...new Set(records.flatMap((r) => Object.keys(r)))].filter((k) => /market/i.test(k));
    return readNtpcList(info, records, ctx, nameColumns, true);
  },
);

// ---------------------------------------------------------------------------
// 經濟部夜市清單（95760，2018 年，全國 73 個）
// ---------------------------------------------------------------------------

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const dayIndex = (ch: string) => WEEKDAYS.indexOf(ch as (typeof WEEKDAYS)[number]);
const ALL_DAYS = () => new Set([0, 1, 2, 3, 4, 5, 6]);

// 星期的清單：「、」「,」「及」「和」分開，後面可以再寫一次「週」（新北市市場處「每周三、五、六及日」、
// 「週六及週日」）。只認「、」時「及日」的週日會漏掉，時段少一天
const DAY_LIST = '[一二三四五六日](?:[、,及和]?週?[一二三四五六日])*';
const EXCEPT_DAYS_RE = new RegExp(`除週?(${DAY_LIST})`);
const LIST_DAYS_RE = new RegExp(`週(${DAY_LIST})`);

/** 營業時間裡的星期 → App 的營業日；沒寫星期回傳 null */
export function nightMarketDays(raw: string): { recurrence: string; note: string } | null {
  const s = raw.normalize('NFKC').replace(/\s+/g, '').replace(/星期|禮拜|周/g, '週');
  if (/例假日/.test(s)) return { recurrence: '每週六、日', note: '資料寫「例假日」' };
  const days = (list: string) => new Set([...list].map(dayIndex).filter((i) => i >= 0));
  // 「週四至週日」「每周二~日」（新竹市公有零售市場名冊）：「~」也是範圍。只認「至」時「~」後面的日會漏掉，
  // 變成只有週二一天
  const range = /週([一二三四五六日])[至到~～\-－]週?([一二三四五六日])/.exec(s);
  if (range?.[1] && range[2]) {
    const out = new Set<number>();
    for (let i = dayIndex(range[1]); ; i = (i + 1) % 7) {
      out.add(i);
      if (i === dayIndex(range[2]) || out.size === 7) break;
    }
    const r = formatWeekdays(out);
    return r ? { recurrence: r, note: '' } : null;
  }
  const except = EXCEPT_DAYS_RE.exec(s) ?? /週([一二三四五六日])(?:休市|公休|休)/.exec(s);
  if (except?.[1]) {
    const open = ALL_DAYS();
    for (const d of days(except[1])) open.delete(d);
    const r = formatWeekdays(open);
    return r ? { recurrence: r, note: '' } : null;
  }
  const list = LIST_DAYS_RE.exec(s);
  if (list?.[1]) {
    const r = formatWeekdays(days(list[1]));
    return r ? { recurrence: r, note: '' } : null;
  }
  if (/每[日天]/.test(s)) return { recurrence: '每天', note: '' };
  return null;
}

/** 只寫鐘點的「16-24」「5-24」「下午17時23時」（漏了「至」） */
function bareHourRanges(s: string): TimeRange[] {
  const m = /(?<![\d:])(\d{1,2})\s*[-~～－]\s*(\d{1,2})(?![\d:時點])/.exec(s) ?? /(?<!\d)(\d{1,2})時(\d{1,2})時/.exec(s);
  if (!m) return [];
  const [h1, h2] = [Number(m[1]), Number(m[2])];
  if (h1 > 24 || h2 > 24 || h1 === h2) return [];
  const t = (h: number) => `${String(h === 24 ? 0 : h).padStart(2, '0')}:00`;
  return [{ opensAt: t(h1), closesAt: t(h2) }];
}

const NIGHT_LATE_MIN = 21 * 60;
const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * 夜市清單的營業時間 → 時段。夜市清單上的都是夜市：開到 21 點以後或過午夜的算夜市（「1000~2400」的羅東夜市也是）；
 * 早一點收的照時間判斷。沒寫星期的看名稱（「瑞穗週二夜市」只寫「0800-2100」），名稱也沒有就當作每天，
 * 兩種都在備註寫清楚是推定的。label 是備註裡的資料名稱（新北市市場處的夜市頁也用這個讀法，備註不能寫成經濟部）。
 */
export function nightMarketSessions(
  raw: string,
  name = '',
  label = '經濟部資料',
): { sessions: SessionDraft[]; problem: string | null } {
  const t = raw
    .normalize('NFKC')
    .replace(/(\d{1,2}:\d{2})\s*(?:AM|PM)/gi, '$1')
    .replace(/\s*\|\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return { sessions: [], problem: '沒寫營業時間' };
  const own = nightMarketDays(t);
  const fromName = own ? null : nightMarketDays(name);
  const days = own ?? fromName;
  const recurrence = days?.recurrence ?? '每天';
  const notes = [
    days?.note ?? '',
    own
      ? ''
      : fromName
        ? `${label}的營業時間沒寫營業日（本站照名稱當作${fromName.recurrence}），請向管理單位確認`
        : `${label}只寫營業時間、沒寫營業日（本站當作每天），請向管理單位確認`,
  ];
  const note = notes.filter(Boolean).join('；');
  let ranges = parseTimeRanges(t);
  if (ranges.length === 0) ranges = bareHourRanges(t);
  if (ranges.length > 0) {
    return {
      sessions: ranges.map((r) => {
        const late = minutesOf(r.closesAt) <= minutesOf(r.opensAt) || minutesOf(r.closesAt) >= NIGHT_LATE_MIN;
        const type = late ? '夜市' : sessionTypeOf(r.opensAt, r.closesAt, recurrence === '每週六、日');
        return { ...sessionOf(r, recurrence, note), sessionType: type };
      }),
      problem: null,
    };
  }
  if (/24小時/.test(t.replace(/\s+/g, ''))) return { sessions: [session('', '', recurrence, ['24 小時營業', ...notes].filter(Boolean).join('；'), '夜市')], problem: null };
  // 「每週三晚上」：有星期、沒有時刻
  if (days && /晚上|夜間/.test(t)) return { sessions: [session('', '', recurrence, note, '夜市')], problem: null };
  if (days && !/\d/.test(t)) return { sessions: [session('', '', recurrence, note, '夜市')], problem: null };
  return { sessions: [], problem: `營業時間「${raw.replace(/\s+/g, ' ').trim()}」看不懂` };
}

export interface NightMarketOptions {
  /** 這個縣市自己的清冊已經涵蓋：只把對得上的標成夜市、補別名，對不上的列出來，不新增 */
  enrichOnly?: boolean;
  /** 經濟部的名稱 → 市府清冊的名稱（寫法不同、名稱鍵對不上的） */
  matchNames?: Readonly<Record<string, string>>;
  /**
   * 不收的夜市（經濟部的名稱 → 原因；審核紀錄列出）。經濟部清單每一列都被當成合法夜市，資料集說明卻只寫
   * 「各縣市夜市基本資料」；地方政府較新的官方資料寫明不是合法夜市的（新北市市場處列為「列管夜市」的興仁夜市），
   * 照地方政府的不收。名稱對不到任何一列時轉檔會停（staleOverrides），不讓排除默默失效。
   */
  exclude?: Readonly<Record<string, string>>;
}

export function moeaNightMarkets(options: NightMarketOptions = {}): DatasetDef {
  const tables = [
    ...(options.matchNames ? [{ label: '經濟部夜市名稱對照表', names: Object.keys(options.matchNames) }] : []),
    ...(options.exclude ? [{ label: '經濟部夜市排除名單', names: Object.keys(options.exclude) }] : []),
  ];
  return defineDataset(
    {
      id: '95760',
      file: '95760.xml',
      source: { kind: 'gov_open_data', title: '夜市資料（2018 年）', publisher: '經濟部商業發展署', url: 'https://data.gov.tw/dataset/95760' },
      ...(tables.length > 0
        ? { overrides: { label: tables.map((t) => t.label).join('、'), names: tables.flatMap((t) => t.names) } }
        : {}),
    },
    (records, { ctx }, info) => {
      const out: ReadOutput = { candidates: [], skipped: [], notes: [] };
      for (const r of records) {
        const rawName = cell(r, '夜市名稱');
        if (!rawName || !sameCounty(cell(r, '縣市'), ctx)) continue;
        const { name, aliases } = splitNameAliases(rawName);
        const excluded = options.exclude?.[name];
        if (excluded) {
          out.skipped.push({ dataset: info.id, name, reason: excluded });
          continue;
        }
        const address = cell(r, '地址');
        const district = districtOf(cell(r, '鄉鎮市區'), ctx) ?? districtInAddress(address, ctx);
        const hours = nightMarketSessions(r['營業時間'] ?? '', name);
        if (hours.problem && !options.enrichOnly) out.notes.push({ dataset: info.id, name, note: `${hours.problem}，沒有營業時段` });
        const candidate: Candidate = {
          dataset: info.id,
          source: info.source,
          name,
          aliases,
          district,
          address,
          legal: '合法夜市',
          kind: '夜市',
          sessions: hours.sessions,
          coords: null,
          phone: null,
          nightMarketListed: true,
        };
        const matchName = options.matchNames?.[name];
        out.candidates.push({ ...candidate, ...(matchName ? { matchName } : {}), ...(options.enrichOnly ? { enrichOnly: true } : {}) });
      }
      return out;
    },
  );
}

/** 讀法讀出來的一筆要改的名稱、地址、區（不寫＝不改） */
export interface CandidateFix {
  name?: string;
  address?: string;
  district?: string;
}

/**
 * 讀法讀出來之後逐筆套上修正：經濟部夜市清單這種全國共用的讀法，個別縣市要改名稱、地址、區
 * （嘉義市的「文化路設攤區路段」、苗栗縣三義夜市的地址）。對照表用讀法讀出來的名稱找；改了名的，原名當別名。
 * 對照表的名稱（改名後的）要對到資料的某一筆，不然轉檔會停（staleOverrides），不讓修正默默失效。
 */
export function withCandidateFixes(def: DatasetDef, label: string, fixes: Readonly<Record<string, CandidateFix>>): DatasetDef {
  const names = Object.entries(fixes).map(([from, f]) => f.name ?? from);
  const fix = (c: Candidate): Candidate => {
    const f = fixes[c.name];
    if (!f) return c;
    const name = f.name ?? c.name;
    return {
      ...c,
      name,
      aliases: name === c.name ? c.aliases : [c.name, ...c.aliases.filter((a) => a !== name)],
      address: f.address ?? c.address,
      district: f.district ?? c.district,
    };
  };
  return {
    ...def,
    overrides: def.overrides
      ? { label: `${def.overrides.label}、${label}`, names: [...def.overrides.names, ...names] }
      : { label, names },
    read: (records, rc) => {
      const out = def.read(records, rc);
      return { ...out, candidates: out.candidates.map(fix) };
    },
  };
}

/** 經濟部清單的臺北市攤販集中場 → 市府清冊（121594）的寫法 */
export const TAIPEI_NIGHT_MARKET_MATCH: Readonly<Record<string, string>> = {
  寧夏路臨時攤販集中場: '寧夏夜市',
  延三臨時攤販集中場: '延平北路3段',
};

// ---------------------------------------------------------------------------
// 對照表檢查（各縣市用哪幾份資料集在 counties.ts）
// ---------------------------------------------------------------------------

/**
 * 對照表裡對不到任何一筆資料的名稱（DatasetInfo.overrides；有的話 build-national.gen.ts 停下來）。
 * rows 要包含不收的列（Skipped）：「這一筆不收」的對照表（桃園市的委外市場）對的就是不收的那些。
 * 對照表的名稱可以是讀出來的名稱，或「區＋名稱」（有區的那幾筆）。
 */
export function staleOverrides(
  rows: readonly (Pick<Candidate, 'dataset' | 'name'> & { district?: string | null })[],
  datasets: readonly DatasetDef[],
): string[] {
  const out: string[] = [];
  for (const d of datasets) {
    if (!d.overrides) continue;
    const names = new Set<string>();
    for (const c of rows) {
      if (c.dataset !== d.id) continue;
      names.add(c.name);
      // 「區＋名稱」也算：同一個縣市有兩個同名的場地（新北市新莊區、瑞芳區都有「第一公有市場」），只寫名稱的話
      // 其中一個對不到也看不出來，對照表可以寫「新莊區第一公有市場」
      if (c.district) names.add(`${c.district}${c.name}`);
    }
    for (const n of d.overrides.names) {
      if (!names.has(n)) out.push(`${d.overrides.label}的「${n}」對不到 ${d.id} 的任何一筆`);
    }
  }
  return out;
}
