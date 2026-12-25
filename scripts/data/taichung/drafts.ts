/**
 * 臺中市政府開放資料 → App「CSV 匯入」用的草稿（純函式；讀檔、寫檔、逐行讀門牌檔在 build-drafts.mjs）。
 *
 * 為什麼有這支程式（docs/DATA_SOURCES.md「你決定之後的步驟」，創辦人 2026-12-05 同意）：
 *   市場類開放資料只有名稱、地址、電話、營業時間，沒有座標；臺中市 GIS 門牌檔（每月一份、約 134 萬筆）有每個門牌的
 *   經緯度。這裡把幾份資料合併去重、用門牌換座標，產生 App 匯入範本格式的 CSV。匯入後一律是草稿、待驗證
 *   （伺服器決定），創辦人電話確認後才發佈。這支程式不連任何資料庫。
 *
 * 刻意不做的事：
 *   - 不讀自然人的姓名電話：委託經營清冊的「承租人姓名」、七處集中區的自治會長（CLAUDE.md §8）。讀檔時只取用得到的欄位，
 *     七處集中區那份整份不讀。
 *   - 不用觀光景點資料的 Google 地點 ID（ROADMAP「建資料」禁止 Google Places）。
 *   - 門牌對不到的，不當成確切的位置：用附近的門牌或觀光景點的座標估計（「估計的位置」一節），另外輸出成填「估計經度」
 *     「估計緯度」的匯入檔；匯入後是「位置要確認」，確認之前伺服器不讓發佈（ADR-0014 補充二十四）。估計也做不到的才列進「要手動新增」。
 *     錯的座標混在確切的位置裡，比沒有座標更難發現，所以兩種永遠分開輸出。
 *   - 不寫死年份：優良市集同一個市場有很多年的紀錄，用年度最新的那一列。
 *
 * 只用 Node 內建的型別剝除就能執行（node build-drafts.mjs）：所以這個檔案不 import 任何東西、不用 enum。
 * 輸出格式和 App 的匯入檢查一致，由 __tests__/drafts.test.ts 用 App 自己的 prepareVenueImport、prepareSessionImport 驗證。
 */

// ---------------------------------------------------------------------------
// 資料集
// ---------------------------------------------------------------------------

export type SourceKey = 'public_markets' | 'awards' | 'commissioned' | 'night_markets' | 'tourist_spots';

export interface DatasetInfo {
  key: SourceKey;
  /** 資料集名稱（匯入時填在「資料名稱」） */
  title: string;
  /** 發布機關（匯入時填在「發布單位」，場地頁的出處會寫） */
  publisher: string;
  url: string;
  /** 在這支程式裡拿來做什麼（審核頁顯示） */
  role: string;
}

/**
 * 資料集名稱、發布機關、授權（政府資料開放授權條款-第1版）都和 data.gov.tw 的資料集頁核對過（2026-12-05）。
 * 匯入後會變成場地頁公開的出處，改之前先到網址確認。
 */
export const DATASETS: Readonly<Record<SourceKey, DatasetInfo>> = {
  public_markets: {
    key: 'public_markets',
    title: '臺中市公有零售市場地址及聯絡電話',
    publisher: '臺中市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/85003',
    role: '場地：名稱、地址、電話',
  },
  awards: {
    key: 'awards',
    title: '臺中市優良市集獲獎名單',
    publisher: '臺中市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/146991',
    role: '場地與營業時段（用每個市場年度最新的一列）',
  },
  commissioned: {
    key: 'commissioned',
    title: '臺中市公有市場委託經營清冊',
    publisher: '臺中市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/84958',
    role: '補名單：只取市場名稱與地址（承租人姓名不讀）',
  },
  night_markets: {
    key: 'night_markets',
    title: '臺中市列管夜市',
    publisher: '臺中市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/85028',
    role: '核對名單、補別名',
  },
  tourist_spots: {
    key: 'tourist_spots',
    title: '臺中市觀光景點',
    publisher: '臺中市政府觀光旅遊局',
    url: 'https://data.gov.tw/dataset/85008',
    role: '門牌對不到時的座標（只取名稱、行政區、經緯度）',
  },
};

/** 輸入資料夾裡各資料集的檔名＝data.gov.tw 的資料集代號（下載方法見 docs/DATA_SOURCES.md） */
export const INPUT_FILES: Readonly<Record<SourceKey, string>> = {
  public_markets: '85003.csv',
  awards: '146991.csv',
  commissioned: '84958.csv',
  night_markets: '85028.csv',
  tourist_spots: '85008.csv',
};

/** 名稱、發布機關和臺中市資料開放平臺的資料集頁核對過（2026-12-05）；門牌只用來換座標，不會變成場地的出處 */
export const DOORPLATE_DATASET = {
  title: '臺中市115年1月至各月份GIS門牌資料',
  publisher: '臺中市政府數位發展局',
  url: 'https://opendata.taichung.gov.tw/search/5020689c-1667-4e2d-ab3f-8ffba6da4803',
} as const;

export const OPEN_DATA_LICENSE = '政府資料開放授權條款第1版';

// ---------------------------------------------------------------------------
// 行政區
// ---------------------------------------------------------------------------

/** 內政部代碼順序（66000010 中區 … 66000290 和平區）；門牌檔的 6600100 是第 1 個 */
export const TAICHUNG_DISTRICTS = [
  '中區',
  '東區',
  '南區',
  '西區',
  '北區',
  '西屯區',
  '南屯區',
  '北屯區',
  '豐原區',
  '東勢區',
  '大甲區',
  '清水區',
  '沙鹿區',
  '梧棲區',
  '后里區',
  '神岡區',
  '潭子區',
  '大雅區',
  '新社區',
  '石岡區',
  '外埔區',
  '大安區',
  '烏日區',
  '大肚區',
  '龍井區',
  '霧峰區',
  '太平區',
  '大里區',
  '和平區',
] as const;

/**
 * 地址解析用的縣市設定。臺中市的轉檔不用傳（預設 TAICHUNG_REGION）；全國轉檔（scripts/data/national）照
 * assets/maps 的縣市資料建立，鄉鎮市區的名稱和 App 的行政區一致。
 */
export interface AddressRegion {
  /** 縣市名稱（輸出地址的開頭，例：臺中市） */
  county: string;
  /** 地址開頭可能寫的縣市名稱（「臺」的寫法；比對時台、臺當成一樣）：比對前拿掉 */
  countyPrefixes: readonly string[];
  /** 鄉鎮市區名稱 */
  districts: readonly string[];
}

export const TAICHUNG_REGION: AddressRegion = {
  county: '臺中市',
  countyPrefixes: ['臺中市', '臺中縣'],
  districts: TAICHUNG_DISTRICTS,
};

/** 長的先比（「南屯區」不會被當成「南區」開頭）；每個縣市設定只排一次 */
const LONGEST_FIRST = new WeakMap<AddressRegion, { districts: string[]; prefixes: string[] }>();
function longestFirst(region: AddressRegion): { districts: string[]; prefixes: string[] } {
  let sorted = LONGEST_FIRST.get(region);
  if (!sorted) {
    sorted = {
      districts: [...region.districts].sort((a, b) => b.length - a.length),
      prefixes: [...region.countyPrefixes].sort((a, b) => b.length - a.length),
    };
    LONGEST_FIRST.set(region, sorted);
  }
  return sorted;
}

/** 拿掉開頭的縣市名稱。比對時台、臺當成一樣（一個字換一個字，所以原文可以照同樣的長度切） */
function stripCounty(t: string, region: AddressRegion): string {
  const n = t.replace(/台/g, '臺');
  const prefix = longestFirst(region).prefixes.find((p) => n.startsWith(p));
  return prefix ? t.slice(prefix.length) : t;
}

/** 開頭的鄉鎮市區（臺西鄉寫成台西鄉也算）；沒有回傳 null */
function leadingDistrict(t: string, region: AddressRegion): { district: string; rest: string } | null {
  const n = t.replace(/台/g, '臺');
  const district = longestFirst(region).districts.find((d) => n.startsWith(d));
  return district ? { district, rest: t.slice(district.length) } : null;
}

/** 門牌檔的鄉鎮市區代碼（例：6600100）→ 區名；不是臺中市的代碼回傳 null */
export function districtFromDoorplateCode(code: string): string | null {
  const m = /^66(\d{3})00$/.exec(code.trim());
  if (!m) return null;
  return TAICHUNG_DISTRICTS[Number(m[1]) - 1] ?? null;
}

/** 區名 → App 資料庫用的內政部 8 碼（66000010）；不是臺中市的區回傳 null */
export function districtCode(district: string): string | null {
  const i = (TAICHUNG_DISTRICTS as readonly string[]).indexOf(district);
  return i < 0 ? null : `66000${String((i + 1) * 10).padStart(3, '0')}`;
}

/**
 * 開放資料的區欄位（「西屯區」「西屯」「臺中市西屯區」；其他縣市「竹北」「新竹縣竹北市」）→ 區名；看不懂回傳 null。
 * 只寫一個字的（「中」）也認得：臺中市的資料就這樣寫，而且只跟整格比，不會誤認。
 */
export function parseDistrict(raw: string, region: AddressRegion = TAICHUNG_REGION): string | null {
  const t = stripCounty(normalizeText(raw), region);
  for (const d of longestFirst(region).districts) {
    if (t === d || t === d.replace(/[區鄉鎮市]$/, '')) return d;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 文字正規化（只用在比對用的鍵；輸出的地址、名稱保留原文）
// ---------------------------------------------------------------------------

/**
 * 看不到的格式字元（零寬空白、左右方向標記…）。觀光景點資料的地址就夾著 U+200E；
 * App 匯入時會擋有控制字元的格子（整列不匯入），所以輸出前一律拿掉。
 */
const INVISIBLE_RE = /[­​-‏‪-‮⁠-⁤﻿]/g;

/** 輸出用：去掉看不到的字元與頭尾空白，連續空白合成一個（名稱、別名、地址都用這個） */
export function cleanText(s: string): string {
  return s.replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim();
}

/** 全形英數轉半形（NFKC）、台→臺、去掉看不到的字元與所有空白 */
export function normalizeText(s: string): string {
  return s.normalize('NFKC').replace(INVISIBLE_RE, '').replace(/台/g, '臺').replace(/\s+/g, '');
}

const ZH_DIGITS: Readonly<Record<string, number>> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const ZH_UNITS: Readonly<Record<string, number>> = { 十: 10, 百: 100 };

/** 一段國字數字（十一、二十、一百零五）→ 數值；不是數字回傳 null */
export function zhNumberValue(run: string): number | null {
  if (!run) return null;
  let total = 0;
  let digit = -1;
  for (const ch of run) {
    const d = ZH_DIGITS[ch];
    if (d !== undefined) {
      digit = digit < 0 ? d : digit * 10 + d;
      continue;
    }
    const u = ZH_UNITS[ch];
    if (u === undefined) return null;
    total += (digit < 0 ? 1 : digit) * u;
    digit = -1;
  }
  return digit < 0 ? total : total + digit;
}

/**
 * 字串裡的國字數字都換成阿拉伯數字（「三民路二段」→「3民路2段」、「大墩十一街」→「大墩11街」）。
 * 門牌檔的路名一律寫國字，市場資料常寫阿拉伯數字（大墩11街、三民路2段）；兩邊都換過才比得到。
 * 路名本身的字（三民、五權）也會被換掉，但兩邊換法一樣，只影響比對用的鍵，不影響輸出。
 */
export function zhNumeralsToDigits(s: string): string {
  return s.replace(/[零〇一二三四五六七八九十百]+/g, (run) => {
    const v = zhNumberValue(run);
    return v === null ? run : String(v);
  });
}

/** 比對用的鍵：半形、台→臺、去空白、國字數字換成阿拉伯數字 */
export function keyText(s: string): string {
  return zhNumeralsToDigits(normalizeText(s));
}

// ---------------------------------------------------------------------------
// 地址 → 門牌
// ---------------------------------------------------------------------------

export interface AddressParts {
  district: string | null;
  /** 街路段（比對用的鍵，例：3民路2段） */
  street: string;
  /** 沒有號碼的巷名（門牌檔的「地區」欄，例：福上巷）；沒有是空字串 */
  area: string;
  /** 巷（數字）；沒有是空字串 */
  lane: string;
  /** 弄（例：50之2）；沒有是空字串 */
  alley: string;
  /**
   * 號（例：50之2、97號之1）；沒有號碼是空字串（只寫路段、地號的地址）。
   * 「97號之1」和「97之1號」是兩個不同的門牌（臺南市的門牌檔兩種都有），所以「號之」原樣留著。
   */
  number: string;
  /**
   * 只有沒有路名的鄉下地址（「北門里北門287號」）才有：里名（例：北門里）。比對鍵用「里＋地區」或只用「里」，
   * 見 ruralAddressParts／doorplateKeys。有路名的地址不看里（門牌檔有路名的門牌也不看）。
   */
  village?: string;
}

const STREET_RE = /^(.+?(?:路|街|大道))(\d+段)?/;
const NEIGHBORHOOD_RE = /^[\d零〇一二三四五六七八九十百]+鄰/;
// 里名可以有「街」「路」（頂街里、新路里），所以這裡只排除數字與巷弄號段；真正的檢查是拿掉後還有像樣的路名
const VILLAGE_NAME_RE = /^[^\d\s巷弄號段()]+$/;

/** 像樣的路名：路、街、大道前面至少兩個字（「大里路」不能被拆成「大里」里＋「路」） */
function hasStreet(t: string): boolean {
  const m = STREET_RE.exec(zhNumeralsToDigits(t));
  return Boolean(m && m[1] && m[1].replace(/(?:路|街|大道)$/, '').length >= 2);
}

/** 村里名的最後一個字：鎮、市、區叫「里」，鄉叫「村」（苗栗縣三義鄉廣盛村） */
const isVillageEnd = (ch: string | undefined) => ch === '里' || ch === '村';

/**
 * 拿掉開頭的「○○里」「○○村」「○鄰」（市場資料常寫，門牌檔把村里、鄰放在別的欄位）。
 * 里名從長的試到短的，拿掉後還要有像樣的路名才算：「后里里復興街」的里名是「后里」不是「后」，
 * 「大里路100號」「新村路10號」根本沒有里名。要在國字數字換成阿拉伯數字之前做（「三民里」的「三」不是門牌數字）。
 * 「中興新村光明一路」也會拿掉「中興新村」（地名，不是村，但門牌檔一樣不寫，拿掉才對得到門牌）。
 */
export function dropVillage(t: string): string {
  for (let n = 4; n >= 1; n -= 1) {
    if (!isVillageEnd(t[n]) || !VILLAGE_NAME_RE.test(t.slice(0, n))) continue;
    const remain = t.slice(n + 1).replace(NEIGHBORHOOD_RE, '');
    if (hasStreet(remain)) return remain;
  }
  return t.replace(NEIGHBORHOOD_RE, '');
}

/**
 * 地址 → 門牌各段。看不出路名回傳 null。
 * districtHint：地址沒寫區時用（委託經營清冊的地址從里開始寫，區在另一欄）。
 * region：哪個縣市的地址（預設臺中市）。
 */
export function parseAddress(
  raw: string,
  districtHint: string | null = null,
  region: AddressRegion = TAICHUNG_REGION,
): AddressParts | null {
  let t = stripCounty(
    normalizeText(raw)
      .replace(/\([^)]*\)/g, '')
      .replace(/(\d)[-‐‑–—―−](\d)/g, '$1之$2'),
    region,
  );
  const lead = leadingDistrict(t, region);
  let district = lead ? lead.district : null;
  if (lead) t = lead.rest;
  if (!district) district = districtHint ? parseDistrict(districtHint, region) : null;
  t = zhNumeralsToDigits(dropVillage(t));

  const street = STREET_RE.exec(t);
  if (!street || !street[1]) return null;
  let rest = t.slice(street[0].length);
  const parts: AddressParts = {
    district,
    street: street[1] + (street[2] ?? ''),
    area: '',
    lane: '',
    alley: '',
    number: '',
  };
  const area = /^([^\d巷弄號]+巷)/.exec(rest);
  if (area && area[1]) {
    parts.area = area[1];
    rest = rest.slice(area[1].length);
  }
  const lane = /^(\d+(?:之\d+)?)巷/.exec(rest);
  if (lane && lane[1]) {
    parts.lane = lane[1];
    rest = rest.slice(lane[0].length);
  }
  const alley = /^(\d+(?:之\d+)?)弄/.exec(rest);
  if (alley && alley[1]) {
    parts.alley = alley[1];
    rest = rest.slice(alley[0].length);
  }
  parts.number = addressNumber(rest) ?? '';
  return parts;
}

/**
 * 地址裡的號碼（開頭就是號碼）：「50之2號」→「50之2」、「1號之49」→「1號之49」；沒有回傳 null。
 * 「124、125號」這種一次寫好幾個號碼的，用第一個（「號之」只跟著單一個號碼）。
 * 「97號之1三樓」換成阿拉伯數字後是「97號之13樓」，分不出之幾，「號之」就不要（退成 97，比對時再看主號）。
 */
function addressNumber(rest: string): string | null {
  const m = /^(\d+(?:之\d+)*)((?:[、,]\d+(?:之\d+)*)*)號(?:之(\d+)(?!\d*樓))?/.exec(rest);
  if (!m || !m[1]) return null;
  return m[3] && !m[2] ? `${m[1]}號之${m[3]}` : m[1];
}

/** 號碼的主號（「50之2」「50號之2」→「50」）：門牌檔沒有那個「之」號時，退一步用主號的位置 */
export function baseNumber(n: string): string {
  return n.split(/號?之/)[0] ?? '';
}

/** 顯示用的號碼（「50之2」→「50之2號」；「97號之1」本來就有「號」） */
export function numberLabel(n: string): string {
  return n.includes('號') ? n : `${n}號`;
}

/** 門牌比對的鍵（沒有號碼回傳 null）；base＝號碼只取主號 */
export function doorplateKey(p: AddressParts, base = false): string | null {
  if (!p.district || !p.number) return null;
  const n = base ? baseNumber(p.number) : p.number;
  // 鄉下地址沒有路名：路名的位置放「里:里名」（只看里、或里＋地區）或空白（只看地區）。路名不會是空白、
  // 也不會以「里:」開頭，所以和有路名的鍵不會撞
  const street = p.street || (p.village ? `里:${p.village}` : '');
  return [p.district, street, p.area, p.lane, p.alley, n].join('|');
}

/** 沒有路名的地址拆開：區（地址有寫才有）、里＋地區連在一起的那一段、巷、弄、號（見 ruralAddressParts） */
export interface RuralAddress {
  district: string | null;
  /** 號碼前面的地名（「北門里北門」「頂洲」）：已經是比對用的寫法（keyText） */
  prefix: string;
  lane: string;
  alley: string;
  number: string;
}

/**
 * 沒有路名的地址 → 各段；有路名、沒有地名、沒有號碼回傳 null（區不知道也可以：新竹市門牌檔的地址欄沒有區）。
 * 地名可以是有名字的巷（「市場巷20之2號」：南投縣名間鄉的門牌檔地區欄寫「市場巷」）；數字後面的「巷」才是巷號。
 */
export function splitRuralAddress(raw: string, region: AddressRegion = TAICHUNG_REGION): RuralAddress | null {
  let t = stripCounty(
    normalizeText(raw)
      .replace(/\([^)]*\)/g, '')
      .replace(/(\d)[-‐‑–—―−](\d)/g, '$1之$2'),
    region,
  );
  const lead = leadingDistrict(t, region);
  if (lead) t = lead.rest;
  if (hasStreet(t)) return null;
  t = zhNumeralsToDigits(t).replace(/\d+鄰/g, '');
  const m = /^([^\d巷弄號段]+?(?:巷(?=\d))?)(?:(\d+(?:之\d+)?)巷)?(?:(\d+(?:之\d+)?)弄)?(?=\d)/.exec(t);
  const prefix = m?.[1] ?? '';
  const number = m ? addressNumber(t.slice(m[0].length)) : null;
  if (!m || !prefix || !number) return null;
  return { district: lead?.district ?? null, prefix, lane: m[2] ?? '', alley: m[3] ?? '', number };
}

/** 鄉下地址各種切法的優先順序裡，「里名當成地區」排最後（見 ruralAddressParts） */
const RURAL_VILLAGE_SUFFIX_RE = /[里村]$/;

/**
 * 沒有路名的鄉下地址（「北門里北門287號」「篤農里小脚腿229之2號」「安定里131號」「頂洲28號」）→
 * 門牌比對用的候選各段，排在前面的先用。有路名（交給 parseAddress）、沒有號碼、不知道是哪一區，回傳空陣列。
 *
 * 門牌檔這種門牌的街路段是空白，地點寫在「地區」欄（聚落名，例：北門、小脚腿），里在「村里」欄。地址把里和地區
 * 連在一起寫、中間沒有分隔，里名又可以有「村」「里」（新村里），所以每一種切法都產生一組，交給門牌檔決定對不對得上：
 * 1. 里＋地區（最精確）
 * 2. 只有地區：里名可能是合併前的舊名（臺南市 2018 年整編過里，「將軍區西華里」現在是西甲里的「西華」）
 * 3. 整段當地區：地址沒寫里，或地區名本身有「里」「村」
 * 4. 只有里：地址沒寫地區（「安定區安定里131號」，門牌檔是「安定里 安定 131號」）
 * 5. 里名（去掉里、村）當地區：里已經合併、地址又沒寫地區（「西華里23號」→ 地區「西華」）
 * 只看地區或只看里的鍵，可能兩個地方剛好同號（同一個里的兩個聚落都有 43號）：比對時同一個鍵的門牌分散超過
 * MAX_BASE_SPREAD_M 就不用，而且不再往下試（見 scripts/data/national 的 locateNational）。
 */
export function ruralAddressParts(
  raw: string,
  districtHint: string | null = null,
  region: AddressRegion = TAICHUNG_REGION,
): AddressParts[] {
  const r = splitRuralAddress(raw, region);
  const district = r?.district ?? (districtHint ? parseDistrict(districtHint, region) : null);
  if (!r || !district) return [];
  const { prefix, lane, alley, number } = r;
  const base = { district, street: '', lane, alley, number };
  // 里名 1–6 個字（原住民族地區的里名比較長：達卡努瓦里）＋里或村；長的先試（「新村里新村」的里是「新村里」）
  const splits: { village: string; area: string }[] = [];
  for (let i = Math.min(prefix.length - 1, 6); i >= 1; i -= 1) {
    if (prefix[i] === '里' || prefix[i] === '村') splits.push({ village: prefix.slice(0, i + 1), area: prefix.slice(i + 1) });
  }
  const out: AddressParts[] = [
    ...splits.filter((s) => s.area).map((s) => ({ ...base, area: s.area, village: s.village })),
    ...splits.filter((s) => s.area).map((s) => ({ ...base, area: s.area })),
    { ...base, area: prefix },
    ...splits.filter((s) => !s.area).map((s) => ({ ...base, area: '', village: s.village })),
    ...splits
      .filter((s) => !s.area && s.village.length > 2)
      .map((s) => ({ ...base, area: s.village.replace(RURAL_VILLAGE_SUFFIX_RE, '') })),
  ];
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = doorplateKey(p) ?? '';
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * 地址 → 門牌比對用的候選各段（排在前面的先用）：有路名的地址一組（parseAddress），沒有路名的鄉下地址
 * 好幾組（ruralAddressParts）。沒有號碼回傳空陣列。
 */
export function addressCandidates(
  raw: string,
  districtHint: string | null = null,
  region: AddressRegion = TAICHUNG_REGION,
): AddressParts[] {
  const p = parseAddress(raw, districtHint, region);
  if (p) return p.number ? [p] : [];
  return ruralAddressParts(raw, districtHint, region);
}

// ---------------------------------------------------------------------------
// CSV 讀寫（RFC 4180；寫法和 App 的 csvParse.ts 相同）
// ---------------------------------------------------------------------------

/** CSV 文字 → 列（開頭的 BOM 拿掉；引號裡可以有逗號、換行、兩個雙引號） */
export function parseCsvText(text: string): string[][] {
  const s = text.replace(/^﻿+/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** 列 → 以標題為鍵的物件（標題去 BOM 與空白、每格去頭尾空白） */
export function csvRecords(text: string): Record<string, string>[] {
  const [header, ...body] = parseCsvText(text);
  if (!header) return [];
  const keys = header.map((h) => h.replace(/^﻿+/, '').trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

/** 和 App 的 csvParse.ts 一樣：防公式注入（= + - @ 開頭加 '），需要時加雙引號 */
const FORMULA_START_RE = /^'*(?:[\t\r]|\s*[=+\-@])/;
export function csvCell(value: string): string {
  const v = FORMULA_START_RE.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** 多列 → CSV 文字（CRLF 換行、開頭加 BOM：iPhone 的 Numbers、Excel 打開中文才不會亂碼） */
export function toCsvFile(rows: readonly (readonly string[])[]): string {
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// 門牌檔（逐行比對；不整份載入）
// ---------------------------------------------------------------------------

export interface DoorplateHit {
  lng: number;
  lat: number;
  /** 同一個鍵有幾筆門牌（同一棟的各樓層、之號） */
  count: number;
  /** 同一個鍵的門牌離第一筆最遠幾公尺（太遠表示鍵不夠精確） */
  maxSpreadM: number;
}

export interface DoorplateScanResult {
  exact: Map<string, DoorplateHit>;
  base: Map<string, DoorplateHit>;
  /** 讀過的資料列數 */
  rows: number;
  /** 讀不懂而略過的列數（座標不是數字、不是臺中市的區、沒有號） */
  skipped: number;
  /** 找不到需要的欄位時的說明；正常是 null */
  headerProblem: string | null;
}

export interface DoorplateMatcher {
  /** 餵一行（第一行是標題）；回傳 false 表示標題看不懂，後面不用再餵 */
  consume(line: string): boolean;
  result(): DoorplateScanResult;
}

/** 兩點距離（公尺；Haversine） */
export function distanceM(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

type DoorplateColumn = 'districtCode' | 'street' | 'area' | 'lane' | 'alley' | 'number' | 'lng' | 'lat';

/**
 * 各縣市門牌檔的格式（欄名、座標系統、區碼）。臺中市的轉檔不用傳（預設 TAICHUNG_DOORPLATE）；
 * 臺北市、新北市…的格式在 scripts/data/national。
 */
export interface DoorplateFormat {
  /** 錯誤訊息用的縣市名稱（「可能是臺中市改了格式」） */
  label: string;
  /** 每一欄可以接受的標題（用第一個找得到的）。lng／lat：crs 是 twd97／twd97-119 時放橫座標／縱座標 */
  columns: Readonly<Record<DoorplateColumn, readonly string[]>>;
  /** 村里欄的標題（找不到也可以，只是不能用整個里估計位置） */
  villageColumns: readonly string[];
  /**
   * 座標系統，用到的門牌才換成經緯度：
   * - wgs84＝經緯度
   * - twd97＝TWD97 二度分帶的 121 度帶（EPSG:3826，公尺；臺灣本島）
   * - twd97-119＝TWD97 二度分帶的 119 度帶（EPSG:3825，公尺；金門縣的門牌檔用這個，澎湖、連江的還沒拿到，
   *   用之前先看座標是哪一帶。當成 121 度帶算會差到 2 度經度，整批落在海上）
   */
  crs: 'wgs84' | 'twd97' | 'twd97-119';
  /** 門牌檔的鄉鎮市區代碼 → 區名（不是這個縣市的回傳 null） */
  districtOf(code: string): string | null;
}

export const TAICHUNG_DOORPLATE: DoorplateFormat = {
  label: '臺中市',
  columns: {
    districtCode: ['鄉鎮市區代碼'],
    street: ['街、路段'],
    area: ['地區'],
    lane: ['巷'],
    alley: ['弄'],
    number: ['號'],
    lng: ['WGS84經度'],
    lat: ['WGS84緯度'],
  },
  villageColumns: ['村里'],
  crs: 'wgs84',
  districtOf: districtFromDoorplateCode,
};

/**
 * TWD97 二度分帶（TM2）→ 經緯度。centralMeridian：中央經線，臺灣本島 121（EPSG:3826，臺北市、新北市…的門牌檔），
 * 金門、澎湖 119（EPSG:3825）。兩個帶的公式一樣，只差中央經線（橫座標的 250000 公尺都是中央經線上）。
 * Krüger 級數（GRS80 橢球；TWD97 和 WGS84 差不到 1 公尺，App 也當成一樣）；離中央經線 3000 公里內誤差約 1 公釐，
 * 測試和 PostGIS 的 ST_Transform(…, 3826／3825 → 4326) 算出來的點核對。
 */
export function twd97ToWgs84(x: number, y: number, centralMeridian = 121): LngLat {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const k0 = 0.9999;
  const n = f / (2 - f);
  const scale = k0 * (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const beta = [n / 2 - (2 * n ** 2) / 3 + (37 * n ** 3) / 96, n ** 2 / 48 + n ** 3 / 15, (17 * n ** 3) / 480];
  const delta = [2 * n - (2 * n ** 2) / 3 - 2 * n ** 3, (7 * n ** 2) / 3 - (8 * n ** 3) / 5, (56 * n ** 3) / 15];
  const xi = y / scale;
  const eta = (x - 250000) / scale;
  let xi1 = xi;
  let eta1 = eta;
  beta.forEach((b, i) => {
    const j = 2 * (i + 1);
    xi1 -= b * Math.sin(j * xi) * Math.cosh(j * eta);
    eta1 -= b * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  const phi = delta.reduce((p, d, i) => p + d * Math.sin(2 * (i + 1) * chi), chi);
  const deg = 180 / Math.PI;
  return { lng: centralMeridian + Math.atan2(Math.sinh(eta1), Math.cos(xi1)) * deg, lat: phi * deg };
}

/** 門牌檔的「巷」「弄」格子（「３９巷」「５０之２弄」）→ 數字部分；空白回傳空字串 */
function laneValue(cell: string, suffix: '巷' | '弄'): string {
  return keyText(cell).replace(new RegExp(`${suffix}$`), '');
}

/**
 * 地區＋巷。有名字的巷（正隆巷）臺中市放在「地區」欄，新北市、臺北市放在「巷」欄；
 * 地址那邊 parseAddress 把沒有號碼的巷名當成地區，所以這裡也一樣，兩邊的鍵才對得上。
 */
function areaAndLane(areaCell: string, laneCell: string): { area: string; lane: string } {
  const area = keyText(areaCell);
  const lane = laneValue(laneCell, '巷');
  return lane && !/^\d/.test(lane) ? { area: `${area}${lane}巷`, lane: '' } : { area, lane };
}

/**
 * 門牌檔的「號」格子（「５１號十樓之１」「２之３之２號」「９７號之１」）→ 號碼（樓層不要）；沒有「號」回傳 null。
 * 「號之」要在國字數字換成阿拉伯數字之前看：「８號之１０三樓」換完是「8號之103樓」，就分不出是之10。
 */
export function doorplateNumber(cell: string): string | null {
  const sub = /^(\d+(?:之\d+)*)號之(\d+)/.exec(normalizeText(cell));
  if (sub && sub[1] && sub[2]) return `${sub[1]}號之${sub[2]}`;
  const m = /^(\d+(?:之\d+)*)號/.exec(keyText(cell));
  return m && m[1] ? m[1] : null;
}

/**
 * 「號」格子在號碼後面還寫了樓層（「１２１號二樓之２」「９號地下一層」）：不是一樓的正門牌。樓層門牌的座標可能標在
 * 同一塊地後面的另一棟（后里第一市場：「四村路１２１號二樓之２」離「１２１號」45 公尺）。
 */
export function isFloorPlate(cell: string): boolean {
  return doorplateNumber(cell) !== null && !/^\d+(?:之\d+)*號(?:之\d+)?$/.test(normalizeText(cell));
}

/**
 * 門牌檔一列 → 比對用的門牌各段；讀不懂回傳 null。
 * 沒有路名的鄉下門牌（街路段空白、地點寫在「地區」：「北門里 北門 287號」）也讀，街路段是空字串；
 * 連地區都沒有的不讀（只有「里＋號」的門牌，臺南市 84 萬列裡只有 1 列）。
 */
export function doorplateParts(
  get: (c: DoorplateColumn) => string,
  format: DoorplateFormat = TAICHUNG_DOORPLATE,
): AddressParts | null {
  const district = format.districtOf(get('districtCode'));
  const number = doorplateNumber(get('number'));
  const street = keyText(get('street'));
  if (!district || !number) return null;
  const parts = { district, street, ...areaAndLane(get('area'), get('lane')), alley: laneValue(get('alley'), '弄'), number };
  return street || parts.area ? parts : null;
}

/**
 * 一個門牌要記在哪些比對鍵下（地址那邊的寫法見 ruralAddressParts）。有路名：一個。沒有路名的鄉下門牌：
 * 「里＋地區」「只有地區」「只有里」各一個；村里欄沒有或空白就只有「只有地區」。
 */
export function doorplateKeys(p: AddressParts, villageCell: string, base = false): string[] {
  const keys = p.street
    ? [doorplateKey(p, base)]
    : (() => {
        const village = keyText(villageCell);
        const areaOnly = { ...p, street: '' };
        return village
          ? [doorplateKey({ ...areaOnly, village }, base), doorplateKey(areaOnly, base), doorplateKey({ ...areaOnly, area: '', village }, base)]
          : [doorplateKey(areaOnly, base)];
      })();
  return keys.filter((k): k is string => k !== null);
}

/** 單行 CSV（門牌檔目前沒有引號；萬一有，用完整的解析） */
function splitLine(line: string): string[] {
  return line.includes('"') ? (parseCsvText(line)[0] ?? []) : line.split(',');
}

interface DoorplateHeader {
  index: Record<DoorplateColumn, number>;
  /** 村里欄；沒有是 -1 */
  village: number;
}

/** 門牌檔的標題列 → 各欄的位置；少了必要的欄回傳說明文字 */
function readDoorplateHeader(line: string, format: DoorplateFormat): DoorplateHeader | string {
  const header = splitLine(line.replace(/^﻿+/, '')).map((h) => h.trim());
  const at = (labels: readonly string[]) => labels.map((l) => header.indexOf(l)).find((i) => i >= 0) ?? -1;
  const found: Partial<Record<DoorplateColumn, number>> = {};
  const missing: string[] = [];
  for (const [k, labels] of Object.entries(format.columns) as [DoorplateColumn, readonly string[]][]) {
    const i = at(labels);
    if (i < 0) missing.push(labels.join('／'));
    else found[k] = i;
  }
  if (missing.length > 0) {
    return `門牌檔找不到這些欄位：${missing.join('、')}（可能是${format.label}改了格式，請看第一列）`;
  }
  return { index: found as Record<DoorplateColumn, number>, village: at(format.villageColumns) };
}

/** 一列的座標數字（空白或不是數字回傳 null；還沒換成經緯度） */
function rawPoint(get: (c: DoorplateColumn) => string): { x: number; y: number } | null {
  const xs = get('lng');
  const ys = get('lat');
  const x = Number(xs);
  const y = Number(ys);
  return xs === '' || ys === '' || !Number.isFinite(x) || !Number.isFinite(y) ? null : { x, y };
}

function toLngLat(p: { x: number; y: number }, format: DoorplateFormat): LngLat {
  if (format.crs === 'wgs84') return { lng: p.x, lat: p.y };
  return twd97ToWgs84(p.x, p.y, format.crs === 'twd97-119' ? 119 : 121);
}

/**
 * 建立門牌比對器：只記下要找的那些地址（targets），其他門牌讀過就丟，記憶體用量和門牌檔大小無關。
 * 同一個鍵有很多筆（各樓層）時用沒有樓層的正門牌的座標（沒有正門牌就用先讀到的那一筆），並記下最遠差幾公尺。
 * format：哪個縣市的門牌檔（預設臺中市）。
 */
export function createDoorplateMatcher(
  targets: Iterable<AddressParts>,
  format: DoorplateFormat = TAICHUNG_DOORPLATE,
): DoorplateMatcher {
  const wantExact = new Set<string>();
  const wantBase = new Set<string>();
  for (const p of targets) {
    const e = doorplateKey(p);
    const b = doorplateKey(p, true);
    if (e) wantExact.add(e);
    if (b) wantBase.add(b);
  }
  const exact = new Map<string, DoorplateHit>();
  const base = new Map<string, DoorplateHit>();
  let header: DoorplateHeader | null = null;
  let headerProblem: string | null = null;
  let rows = 0;
  let skipped = 0;

  // 座標用哪一筆：rank 大的（正門牌；主號對照找不到 50之2號、改用 50號時是「50號」，不是剛好先讀到的「50之1號」），
  // 一樣大的用先讀到的
  const rankOf = new Map<DoorplateHit, number>();
  const record = (map: Map<string, DoorplateHit>, key: string, pt: { lng: number; lat: number }, rank: number) => {
    const hit = map.get(key);
    if (!hit) {
      const first = { lng: pt.lng, lat: pt.lat, count: 1, maxSpreadM: 0 };
      map.set(key, first);
      rankOf.set(first, rank);
      return;
    }
    hit.count += 1;
    hit.maxSpreadM = Math.max(hit.maxSpreadM, distanceM(hit, pt));
    if (rank > (rankOf.get(hit) ?? 0)) {
      hit.lng = pt.lng;
      hit.lat = pt.lat;
      rankOf.set(hit, rank);
    }
  };

  return {
    consume(line: string): boolean {
      if (headerProblem) return false;
      if (!header) {
        const h = readDoorplateHeader(line, format);
        if (typeof h === 'string') {
          headerProblem = h;
          return false;
        }
        header = h;
        return true;
      }
      if (line.trim() === '') return true;
      rows += 1;
      const cells = splitLine(line);
      const idx = header.index;
      const get = (c: DoorplateColumn) => (cells[idx[c]] ?? '').trim();
      const parts = doorplateParts(get, format);
      const raw = rawPoint(get);
      if (!parts || !raw) {
        skipped += 1;
        return true;
      }
      const villageCell = parts.street || header.village < 0 ? '' : (cells[header.village] ?? '').trim();
      const es = doorplateKeys(parts, villageCell).filter((k) => wantExact.has(k));
      const bs = doorplateKeys(parts, villageCell, true).filter((k) => wantBase.has(k));
      if (es.length === 0 && bs.length === 0) return true;
      // 用得到的門牌才換座標（新北市的門牌檔有 200 萬列，大部分用不到）
      const pt = toLngLat(raw, format);
      const ground = isFloorPlate(get('number')) ? 0 : 1;
      for (const e of es) record(exact, e, pt, ground);
      for (const b of bs) record(base, b, pt, parts.number.includes('之') ? 0 : 1 + ground);
      return true;
    },
    result(): DoorplateScanResult {
      return { exact, base, rows, skipped, headerProblem };
    },
  };
}

// ---------------------------------------------------------------------------
// 各資料集 → 候選場地（只取用得到的欄位）
// ---------------------------------------------------------------------------

/**
 * 解碼時讀不懂的位元組會變成 U+FFFD（市府的檔案被截斷、或夾著不是 UTF-8 的位元組；優良市集那份最後一列就是）。
 * App 匯入時有這個字的檔案會整份拒收，錯字也不該進正式資料：名稱、行政區、地址這種會原樣進匯入檔、
 * 或決定「是哪個場地」的欄位有這個字，那一筆就不用，列在審核頁讓人判斷要不要手動新增。
 */
export const REPLACEMENT_CHAR = '\uFFFD';

/** 原始資料裡讀不懂、沒有用的一筆（審核頁列出） */
export interface UnreadableRow {
  source: SourceKey;
  /** 第幾筆資料（標題列不算，從 1 算） */
  index: number;
  /** 名稱原文（可能夾著 U+FFFD；只給人看，不進匯入檔） */
  name: string;
  district: string | null;
  /** 哪些欄位有讀不懂的字 */
  columns: string[];
}

/** 讀一份資料集的結果：用得到的資料＋讀不懂、沒有用的 */
export interface ReadResult<T> {
  items: T[];
  unreadable: UnreadableRow[];
}

/** 這幾欄裡有讀不懂的字的（欄位名稱） */
function unreadableColumns(r: Readonly<Record<string, string>>, columns: readonly string[]): string[] {
  return columns.filter((c) => (r[c] ?? '').includes(REPLACEMENT_CHAR));
}

interface RowSpec {
  source: SourceKey;
  nameColumn: string;
  districtColumn: string;
  /** 會原樣進匯入檔、或決定是哪個場地的欄位：有讀不懂的字就不用那一筆 */
  keyColumns: readonly string[];
  /** 名稱看得出用不到的（委託經營清冊的超市、觀光景點的公園）直接略過，讀不懂也不列，免得審核頁一堆無關的 */
  relevant: (name: string) => boolean;
}

/** 逐筆讀：名稱空白、用不到的略過；keyColumns 有讀不懂的字的不用、記下來；toItem 回傳 null 的略過（例：沒有座標） */
function readRows<T>(
  records: readonly Record<string, string>[],
  spec: RowSpec,
  toItem: (r: Readonly<Record<string, string>>, name: string, district: string | null) => T | null,
): ReadResult<T> {
  const items: T[] = [];
  const unreadable: UnreadableRow[] = [];
  records.forEach((r, i) => {
    const name = cleanText(r[spec.nameColumn] ?? '');
    if (!name || !spec.relevant(name)) return;
    const district = parseDistrict(r[spec.districtColumn] ?? '');
    const columns = unreadableColumns(r, spec.keyColumns);
    if (columns.length > 0) {
      unreadable.push({ source: spec.source, index: i + 1, name, district, columns });
      return;
    }
    const item = toItem(r, name, district);
    if (item !== null) items.push(item);
  });
  return { items, unreadable };
}

export interface AwardVenue {
  name: string;
  district: string | null;
  /** 民國年 */
  year: number;
  /** 市場性質：早市、夜市、黃昏市場、全日 */
  nature: string;
  address: string;
  hours: string;
  days: string;
  closed: boolean;
  /** 營業時段用的欄位（市場性質、營運時間、營業/休市日）有讀不懂的字：場地照樣用，營業時段不轉 */
  sessionUnreadable: boolean;
}

/** 優良市集決定「是哪個場地、用哪一年」的欄位 */
const AWARD_KEY_COLUMNS = ['市場名稱', '區', '年度', '市場地址'] as const;
const AWARD_SESSION_COLUMNS = ['市場性質', '營運時間', '營業/休市日'] as const;

/**
 * 優良市集：每個市場只留年度最新的一列；已停業的標起來（不匯入，審核頁列出）。
 * 名稱、區、年度、地址讀不懂的那一筆不用，改用同一個市場前一年的（審核頁會標「不是最新年度」）；
 * 讀不懂的那一筆比用到的那一年還舊的就不列出來（本來就用不到）。
 */
export function readAwards(records: readonly Record<string, string>[]): ReadResult<AwardVenue> {
  const latest = new Map<string, AwardVenue>();
  const skipped: { row: UnreadableRow; year: number | null }[] = [];
  records.forEach((r, i) => {
    const name = cleanText(r['市場名稱'] ?? '');
    if (!name) return;
    const year = Number(normalizeText(r['年度'] ?? '').replace(/\D/g, '')) || 0;
    const district = parseDistrict(r['區'] ?? '');
    const columns = unreadableColumns(r, AWARD_KEY_COLUMNS);
    if (columns.length > 0) {
      // 名稱或年度讀不懂就不知道是哪個市場、哪一年，一律列出
      const known = !columns.includes('市場名稱') && !columns.includes('年度');
      skipped.push({ row: { source: 'awards', index: i + 1, name, district, columns }, year: known ? year : null });
      return;
    }
    const hours = cleanText(r['營運時間'] ?? '');
    const days = cleanText(r['營業/休市日'] ?? '');
    const v: AwardVenue = {
      name,
      district,
      year,
      nature: normalizeText(r['市場性質'] ?? ''),
      address: cleanText(r['市場地址'] ?? ''),
      hours,
      days,
      closed: /停業/.test(hours + days),
      sessionUnreadable: unreadableColumns(r, AWARD_SESSION_COLUMNS).length > 0,
    };
    const prev = latest.get(name);
    if (!prev || year >= prev.year) latest.set(name, v);
  });
  const unreadable = skipped
    .filter(({ row, year }) => {
      const used = latest.get(row.name);
      return !(used && year !== null && year < used.year);
    })
    .map(({ row }) => row);
  return { items: [...latest.values()], unreadable };
}

export interface PublicMarket {
  name: string;
  district: string | null;
  address: string;
  phone: string;
}

/** 公有市場名冊：名稱、行政區、地址讀不懂的那一筆不用（電話讀不懂只是不放進 CSV，審核頁標出） */
export function readPublicMarkets(records: readonly Record<string, string>[]): ReadResult<PublicMarket> {
  return readRows(
    records,
    {
      source: 'public_markets',
      nameColumn: '市場名稱',
      districtColumn: '行政區',
      keyColumns: ['市場名稱', '行政區', '地址'],
      relevant: () => true,
    },
    (r, name, district) => ({ name, district, address: cleanText(r['地址'] ?? ''), phone: cleanText(r['電話'] ?? '') }),
  );
}

export interface CommissionedMarket {
  name: string;
  district: string | null;
  address: string;
  /** 租約迄日（民國，原文） */
  leaseEnd: string;
}

/**
 * 委託經營清冊：只留「○○市場」（超市、建物、停車空間不是擺攤場地），只取名稱、區、地址、租約迄日。
 * 「承租人姓名」欄刻意不讀：有些是公司，但不能保證不是自然人（CLAUDE.md §8）。
 * 名稱讀不懂就看不出是不是市場，一律列在審核頁（這份只有幾十筆，而且只在這份出現的市場會新增成場地）。
 */
export function readCommissioned(records: readonly Record<string, string>[]): ReadResult<CommissionedMarket> {
  return readRows(
    records,
    {
      source: 'commissioned',
      nameColumn: '市場名稱',
      districtColumn: '區',
      keyColumns: ['市場名稱', '區', '地址'],
      relevant: (name) => name.includes(REPLACEMENT_CHAR) || (/市場$/.test(name) && !/停車/.test(name)),
    },
    (r, name, district) => {
      const addr = cleanText(r['地址'] ?? '');
      return {
        name,
        district,
        address: addr && district && !normalizeText(addr).startsWith('臺中市') ? `臺中市${district}${addr}` : addr,
        leaseEnd: normalizeText(r['租賃迄日'] ?? ''),
      };
    },
  );
}

export interface NamedPlace {
  name: string;
  district: string | null;
}

/** 列管夜市（只拿來核對名單、補別名） */
export function readNightMarkets(records: readonly Record<string, string>[]): ReadResult<NamedPlace> {
  return readRows(
    records,
    { source: 'night_markets', nameColumn: '名稱', districtColumn: '行政區', keyColumns: ['名稱', '行政區'], relevant: () => true },
    (_r, name, district) => ({ name, district }),
  );
}

export interface TouristSpot extends NamedPlace {
  lng: number;
  lat: number;
}

const LAT_COLUMNS = ['地理座標（緯度）', '地理座標(緯度)'] as const;
const LNG_COLUMNS = ['地理座標（經度）', '地理座標(經度)'] as const;

/**
 * 觀光景點：只留名稱像市場、夜市、市集，而且有座標的；只取名稱、行政區、經緯度。
 * 名稱讀不懂、看不出是市場的直接略過：觀光景點只用來補座標與別名，不會新增場地，列出來只是一堆無關的景點。
 */
export function readTouristSpots(records: readonly Record<string, string>[]): ReadResult<TouristSpot> {
  return readRows(
    records,
    {
      source: 'tourist_spots',
      nameColumn: '名稱',
      districtColumn: '鄉鎮',
      keyColumns: ['名稱', '鄉鎮', ...LAT_COLUMNS, ...LNG_COLUMNS],
      relevant: (name) => /夜市|市場|市集/.test(name),
    },
    (r, name, district) => {
      const lat = Number(normalizeText(r[LAT_COLUMNS[0]] ?? r[LAT_COLUMNS[1]] ?? ''));
      const lng = Number(normalizeText(r[LNG_COLUMNS[0]] ?? r[LNG_COLUMNS[1]] ?? ''));
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return null;
      return { name, district, lng, lat };
    },
  );
}

/** 5 份資料集的原始資料（csvRecords 的結果） */
export type DatasetRecords = Readonly<Record<SourceKey, readonly Record<string, string>[]>>;

/** 讀 5 份資料集：合併用的資料＋讀不懂、沒有用的（依資料集順序） */
export function readDatasets(records: DatasetRecords): { input: MergeInput; unreadable: UnreadableRow[] } {
  const pm = readPublicMarkets(records.public_markets);
  const aw = readAwards(records.awards);
  const cm = readCommissioned(records.commissioned);
  const nm = readNightMarkets(records.night_markets);
  const ts = readTouristSpots(records.tourist_spots);
  return {
    input: { publicMarkets: pm.items, awards: aw.items, commissioned: cm.items, nightMarkets: nm.items, touristSpots: ts.items },
    unreadable: [...pm.unreadable, ...aw.unreadable, ...cm.unreadable, ...nm.unreadable, ...ts.unreadable],
  };
}

// ---------------------------------------------------------------------------
// 合併去重
// ---------------------------------------------------------------------------

/**
 * 名稱比對用的鍵（同一區內）：「大甲第二公有零售市場」「大甲第二市場」→「第二市場」；
 * 「中華路觀光夜市攤販集中區」「中華路夜市」→「中華路夜市」。開頭的區名只有兩個字以上才拿掉（「中華路」不是中區）。
 */
export function nameKey(name: string, district: string | null): string {
  let n = normalizeText(name).replace(/^臺中市/, '');
  if (district) {
    const short = district.replace(/區$/, '');
    if (n.startsWith(district)) n = n.slice(district.length);
    else if (short.length >= 2 && n.startsWith(short) && n.length > short.length) n = n.slice(short.length);
  }
  n = n
    .replace(/公有零售市場$/, '市場')
    .replace(/零售市場$/, '市場')
    .replace(/攤販集中區$/, '')
    .replace(/觀光/g, '');
  return `${district ?? ''}|${n}`;
}

export type VenueKindLabel = '公有市場' | '夜市' | '市集場地' | '其他';
export type LegalLabel = '公有市場' | '攤販集中區';

export interface CandidateAddress {
  text: string;
  source: SourceKey;
}

export interface MergedVenue {
  /** 審核頁用的編號（V01…） */
  id: string;
  name: string;
  aliases: string[];
  district: string | null;
  venueKind: VenueKindLabel;
  legalBasis: LegalLabel | null;
  /** 這個場地要放進哪一份匯入檔（一份匯入檔＝一個資料來源） */
  primarySource: 'public_markets' | 'awards' | 'commissioned';
  /** 出現在哪些資料集 */
  sources: SourceKey[];
  /** 依可信順序（公有市場、優良市集、委託經營） */
  addresses: CandidateAddress[];
  /** 統一寫法；沒有是 null */
  phone: string | null;
  /** 電話是市府總機轉分機（可以用，但不是市場自己的電話） */
  phoneSwitchboard: boolean;
  /** 原始電話看不懂（不放進 CSV，審核頁列出） */
  phoneRaw: string | null;
  award: AwardVenue | null;
  commissioned: CommissionedMarket | null;
  tourist: TouristSpot | null;
}

export interface MergeInput {
  publicMarkets: readonly PublicMarket[];
  awards: readonly AwardVenue[];
  commissioned: readonly CommissionedMarket[];
  nightMarkets: readonly NamedPlace[];
  touristSpots: readonly TouristSpot[];
}

export interface MergeResult {
  venues: MergedVenue[];
  /** 不匯入的（已停業）：審核頁列出 */
  excluded: { name: string; district: string | null; reason: string }[];
}

type Member =
  | { kind: 'public_markets'; v: PublicMarket }
  | { kind: 'awards'; v: AwardVenue }
  | { kind: 'commissioned'; v: CommissionedMarket };

const PHONE_SWITCHBOARD = '0422289111';

/**
 * 臺中市話（含分機）→ App 電話欄的統一寫法（04-2222-3333、04-2222-3333 轉 123）；看不懂回傳 null。
 * 只處理開放資料裡出現的寫法：(04)22241440、(04)22289111分機31537、(04)22289111轉31546。
 * 輸出必須和 App 的 parseContactPhone 一字不差（測試裡比對），匯入時才不會整列被擋。
 */
export function normalizeTaichungPhone(raw: string): { text: string; switchboard: boolean } | null {
  const t = normalizeText(raw);
  if (!t) return null;
  const m = /^(.*?)(?:(?:分機|轉|#|ext\.?)(\d{1,6}))?$/i.exec(t);
  if (!m) return null;
  const main = (m[1] ?? '').replace(/[()\-.]/g, '');
  if (!/^\d+$/.test(main)) return null;
  let text: string;
  if (/^04\d{8}$/.test(main)) text = `04-${main.slice(2, 6)}-${main.slice(6)}`;
  else if (/^04\d{7}$/.test(main)) text = `04-${main.slice(2, 5)}-${main.slice(5)}`;
  else return null;
  if (m[2]) text += ` 轉 ${m[2]}`;
  return { text, switchboard: main === PHONE_SWITCHBOARD };
}

/** 優良市集的名稱 → 類型、合法性 */
function awardKind(a: AwardVenue): { kind: VenueKindLabel; legal: LegalLabel | null } {
  if (/公有零售市場|市場$/.test(a.name)) return { kind: '公有市場', legal: '公有市場' };
  if (/攤販集中區$/.test(a.name)) return { kind: a.nature === '夜市' ? '夜市' : '市集場地', legal: '攤販集中區' };
  return { kind: '其他', legal: null };
}

/** 名稱的常見叫法（只拿來當別名，方便搜尋）：「逢甲觀光夜市攤販集中區」→「逢甲觀光夜市」「逢甲夜市」 */
export function derivedAliases(name: string): string[] {
  const out: string[] = [];
  const zone = name.replace(/攤販集中區$/, '');
  if (zone !== name && zone.length >= 2) {
    out.push(zone);
    if (zone.includes('觀光夜市')) out.push(zone.replace('觀光夜市', '夜市'));
  }
  const market = name.replace(/公有零售市場$/, '市場');
  if (market !== name) out.push(market);
  return out;
}

/** 地址比對的鍵（到完整號碼）：「50之1號」和「50之3號」是不同的地方，不能只比主號 */
function addressKeyOf(text: string, district: string | null): string | null {
  const p = parseAddress(text, district);
  return p ? doorplateKey(p) : null;
}

/**
 * 合併：同一區內名稱鍵相同、或地址（到主號）相同的算同一個場地。
 * 名稱、電話以「公有零售市場地址及聯絡電話」為準（市府的正式名冊、名稱是平常的叫法：建國市場），
 * 營業時段只有優良市集有；委託經營清冊只補前兩份都沒有的市場。
 */
export function mergeVenues(input: MergeInput): MergeResult {
  const excluded: MergeResult['excluded'] = [];
  const members: Member[] = [
    ...input.publicMarkets.map((v) => ({ kind: 'public_markets' as const, v })),
    ...input.awards
      .filter((v) => {
        if (!v.closed) return true;
        // 環中夜市：優良市集名單寫已停業，列管夜市名單卻還列著（兩份資料更新時間不同），要人確認
        const nk = nameKey(v.name, v.district);
        const listed = input.nightMarkets.some((n) => nameKey(n.name, n.district ?? v.district) === nk);
        excluded.push({
          name: v.name,
          district: v.district,
          reason: `優良市集名單寫「已停業」（${v.year} 年）${listed ? '；但列管夜市名單還列著，請電話確認是不是恢復營業' : ''}`,
        });
        return false;
      })
      .map((v) => ({ kind: 'awards' as const, v })),
    ...input.commissioned.map((v) => ({ kind: 'commissioned' as const, v })),
  ];

  // union-find
  const parent = members.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    let c = i;
    while (parent[c] !== r) {
      const next = parent[c] ?? r;
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const byKey = new Map<string, number>();
  members.forEach((m, i) => {
    const keys = [`n:${nameKey(m.v.name, m.v.district)}`];
    const a = addressKeyOf(m.v.address, m.v.district);
    if (a) keys.push(`a:${a}`);
    for (const k of keys) {
      const j = byKey.get(k);
      if (j === undefined) byKey.set(k, i);
      else union(i, j);
    }
  });

  const groups = new Map<number, Member[]>();
  members.forEach((m, i) => {
    const r = find(i);
    const g = groups.get(r) ?? [];
    g.push(m);
    groups.set(r, g);
  });

  const venues: MergedVenue[] = [];
  for (const g of groups.values()) {
    const pm = g.find((m): m is Extract<Member, { kind: 'public_markets' }> => m.kind === 'public_markets')?.v ?? null;
    const aw = g.find((m): m is Extract<Member, { kind: 'awards' }> => m.kind === 'awards')?.v ?? null;
    const cm = g.find((m): m is Extract<Member, { kind: 'commissioned' }> => m.kind === 'commissioned')?.v ?? null;
    const main = pm ?? aw ?? cm;
    if (!main) continue;
    const district = pm?.district ?? aw?.district ?? cm?.district ?? null;
    const primarySource: MergedVenue['primarySource'] = pm ? 'public_markets' : aw ? 'awards' : 'commissioned';

    let venueKind: VenueKindLabel = '公有市場';
    let legalBasis: LegalLabel | null = '公有市場';
    if (!pm && aw) {
      const k = awardKind(aw);
      venueKind = k.kind;
      legalBasis = k.legal;
    }

    const sources = new Set<SourceKey>(g.map((m) => m.kind));
    const nk = nameKey(main.name, district);
    const nightMarket = input.nightMarkets.find((n) => nameKey(n.name, n.district ?? district) === nk) ?? null;
    if (nightMarket) sources.add('night_markets');
    const tourist =
      input.touristSpots.find((t) => (t.district ?? district) === district && nameKey(t.name, district) === nk) ?? null;
    if (tourist) sources.add('tourist_spots');

    const aliasPool = [
      ...g.map((m) => m.v.name),
      ...derivedAliases(main.name),
      ...(aw && aw !== main ? derivedAliases(aw.name) : []),
      ...(nightMarket ? [nightMarket.name] : []),
      ...(tourist ? [tourist.name] : []),
    ];
    const seen = new Set([normalizeText(main.name)]);
    const aliases: string[] = [];
    for (const a of aliasPool) {
      const k = normalizeText(a);
      if (!a || seen.has(k)) continue;
      seen.add(k);
      aliases.push(a);
    }

    const addresses: CandidateAddress[] = [];
    if (pm?.address) addresses.push({ text: pm.address, source: 'public_markets' });
    if (aw?.address) addresses.push({ text: aw.address, source: 'awards' });
    if (cm?.address) addresses.push({ text: cm.address, source: 'commissioned' });

    const phone = pm?.phone ? normalizeTaichungPhone(pm.phone) : null;
    venues.push({
      id: '',
      name: main.name,
      aliases: aliases.slice(0, 20),
      district,
      venueKind,
      legalBasis,
      primarySource,
      sources: [...sources],
      addresses,
      phone: phone?.text ?? null,
      phoneSwitchboard: phone?.switchboard ?? false,
      phoneRaw: pm?.phone && !phone ? pm.phone : null,
      award: aw,
      commissioned: cm,
      tourist,
    });
  }

  venues.sort(
    (a, b) =>
      districtOrder(a.district) - districtOrder(b.district) ||
      a.name.localeCompare(b.name, 'zh-Hant-TW'),
  );
  venues.forEach((v, i) => {
    v.id = `V${String(i + 1).padStart(2, '0')}`;
  });
  return { venues, excluded };
}

function districtOrder(d: string | null): number {
  const i = d ? (TAICHUNG_DISTRICTS as readonly string[]).indexOf(d) : -1;
  return i < 0 ? 99 : i;
}

// ---------------------------------------------------------------------------
// 座標
// ---------------------------------------------------------------------------

/** 確切位置只有門牌換得到；觀光景點的座標只當估計位置（DATASET_COORD_ERROR_M） */
export type LocateMethod = 'doorplate_exact' | 'doorplate_base';

export interface Located {
  lng: number;
  lat: number;
  method: LocateMethod;
  /** 用哪一個地址換到的 */
  address: CandidateAddress;
  /** 同一個門牌鍵最遠差幾公尺 */
  spreadM: number;
}

/** 所有候選地址的門牌各段（給 createDoorplateMatcher） */
export function doorplateTargets(venues: readonly MergedVenue[]): AddressParts[] {
  const out: AddressParts[] = [];
  for (const v of venues) {
    for (const a of v.addresses) {
      const p = parseAddress(a.text, v.district);
      if (p && p.number) out.push(p);
    }
  }
  return out;
}

/** 主號對照時，同一個主號的門牌最遠可以差幾公尺（超過就當作對不到，改用估計的位置） */
export const MAX_BASE_SPREAD_M = 100;

/**
 * 換座標：照地址順序先找完全相同的門牌，再找主號相同的。都沒有回傳 null（改用估計的位置，見下一節）。
 */
export function locateVenue(v: MergedVenue, scan: Pick<DoorplateScanResult, 'exact' | 'base'>): Located | null {
  for (const base of [false, true]) {
    for (const a of v.addresses) {
      const p = parseAddress(a.text, v.district);
      const key = p ? doorplateKey(p, base) : null;
      const hit = key ? (base ? scan.base : scan.exact).get(key) : undefined;
      // 主號對照：同一個主號的「之」號分散太廣（巷子裡的 23之12號離 23號可能好幾百公尺），換出來的位置不可靠
      if (hit && base && hit.maxSpreadM > MAX_BASE_SPREAD_M) continue;
      if (hit) {
        return {
          lng: hit.lng,
          lat: hit.lat,
          method: base ? 'doorplate_base' : 'doorplate_exact',
          address: a,
          spreadM: hit.maxSpreadM,
        };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 估計的位置（門牌對不到時；ADR-0014 補充二十四）
// ---------------------------------------------------------------------------
//
// 官方清單有一些地址對不到門牌：路口（「A 路、B 街口」）、路段（「A 街（B 街至 C 街段）」）、「某路（某路旁）」、
// 只有路名或里名、地號，或門牌檔剛好沒有那一號（市場的建物常常沒有登記門牌）。原本這些全部列進「要手動新增」，
// 創辦人要在手機上一個一個打字、釘點（2026-12-06 問「不能先把官方全部先匯入嗎？」）。
// 現在用同一份門牌檔裡附近的門牌估計位置，匯入成「位置是估計的」（App 的估計經度、估計緯度欄）：
// 伺服器存成 geocode＋位置要確認，確認位置之前不能發佈，攤販不會照著估計的位置過去。
//
// 估計的方式（由準到粗，前一種做不到才用下一種）：
// - neighbor：同一條路（同一巷弄）、同一邊（單雙號）前後最近的門牌，兩邊都有就照號碼內插；
//   「之」號先找同一個主號的其他之號（巷子裡的之號會離主號很遠）。
// - lane_entrance：巷子裡沒有門牌時，用巷口（和巷號同號的門牌）。
// - intersection：兩條路各取一個門牌、彼此最近的那一對的中點；那一對相距太遠＝路口附近沒有門牌，不用。
// - segment：一條路在兩個路口之間的中點。
// - street：整條路（或那條巷）的門牌裡，最靠近中心的那一個（不用平均點：彎的路平均點可能不在路上）。
// - village：整個里的門牌裡，最靠近中心的那一個。
// - tourist_spot：觀光景點資料的座標（誤差 DATASET_COORD_ERROR_M）；有這個就用它，不用上面門牌估的。
// 每個估計都附誤差（公尺）：App 的場地管理頁寫出來，審核頁也列出來，創辦人先處理誤差大的。

/** 估計誤差的上限（公尺；和 App 的 ESTIMATE_ERROR_MAX_M、伺服器 admin_apply_import_batch 的檢查相同） */
export const ESTIMATE_ERROR_MAX_M = 50000;
/** 路口：兩條路最近的那一對門牌超過這個距離，就當成路口附近沒有門牌（不用路口估計） */
export const MAX_INTERSECTION_GAP_M = 150;
/** 前後的門牌相距超過這個距離就不內插（號碼跳很多、或跨過路口），改用比較近的那一個 */
export const MAX_NEIGHBOR_SPAN_M = 600;
/** 同一邊的門牌號碼差超過這個數，就不算「附近的門牌」 */
export const MAX_NEIGHBOR_NUMBER_GAP = 60;

export type EstimateMethod = 'neighbor' | 'lane_entrance' | 'intersection' | 'segment' | 'street' | 'village' | 'tourist_spot';

/**
 * 資料集自己寫的座標當估計位置時的誤差（公尺；全國轉檔的 national.ts 也用這個）。寫得再細也不是確切位置，對照底圖確認後
 * 才發佈（ADR-0017 補充三十六；以前直接當確切位置，釘錯的就這樣公開了）。對照底圖與門牌的結果：
 * - 臺北市攤販集中場（121594）45 個座標改了 20 個，43 個在 250 公尺內（2026-12-12 改的建國假日玉市 309 公尺、社中街
 *   547 公尺，和 2026-12-25 改的 18 個，差 18–244 公尺）。有的在巷子對面、街廓中間，有的在同一條路、但不在地址寫的
 *   那一段（西昌街、梧州街）。「離地址寫的路近」（national.ts 的 coordStreetDistances）看不出這種錯。
 * - 臺中市觀光景點（85008）用到的 6 個座標改了 1 個（旱溪夜市 241 公尺：釘在北邊的東英三街口）。
 * 有這種座標的，估計位置先用它，不用門牌估的：臺北那 45 個離正確位置超過 100 公尺的有 6 個；拿掉座標改用門牌估，
 * 估得出來的 41 個裡有 13 個（估的是路口或整條路的中間，攤位常在路的另一頭）。旱溪夜市照地址寫的路口估也差 342 公尺。
 */
export const DATASET_COORD_ERROR_M = 250;

/** 地址裡的一條路（和門牌各段一樣；號碼可以是空的） */
export interface StreetPiece {
  parts: AddressParts & { district: string };
  /** 顯示用（審核頁）：原文的路名、巷名（例：復興路五段、中山路田尾巷），不含號碼 */
  label: string;
}

/** 一個對不到門牌的地址，要怎麼估計 */
export type EstimatePlan =
  | { kind: 'numbered'; street: StreetPiece; village: string | null }
  | { kind: 'intersection'; a: StreetPiece; b: StreetPiece; village: string | null }
  | { kind: 'segment'; on: StreetPiece; from: StreetPiece; to: StreetPiece; village: string | null }
  | { kind: 'street'; street: StreetPiece; village: string | null }
  | { kind: 'village'; district: string; village: string };

/** 拆開幾條路：頓號、逗號（後面不是數字：「124、125號」是同一條路的兩個號碼）、與、及 */
const PIECE_SPLIT_RE = /[、,，](?![0-9零〇一二三四五六七八九十百])|與|及/;
/** 路名後面表示位置的字：「自由一街口」「漢口路二段旁」「梨山賓館前」 */
const PLACE_SUFFIX_RE = /(?:口|旁|前|附近|邊)$/;

/**
 * 開頭的「○○里」「○○村」（後面可以接「○鄰」）。里名從長的試到短的；「大里路」「新村路」的「里」「村」
 * 後面是「路」，不是里名。回傳里名（含「里」「村」）與剩下的字；沒有回傳 null。
 */
function leadingVillage(t: string): { village: string; rest: string } | null {
  for (let n = 4; n >= 1; n -= 1) {
    if (!isVillageEnd(t[n]) || !VILLAGE_NAME_RE.test(t.slice(0, n))) continue;
    const rest = t.slice(n + 1);
    if (/^(?:路|街|大道)/.test(rest)) continue;
    return { village: t.slice(0, n + 1), rest: rest.replace(NEIGHBORHOOD_RE, '') };
  }
  return null;
}

/**
 * 顯示用的路名：拿掉號碼（「沙田路一段428巷12號」→「沙田路一段428巷」、「某路124、125號」→「某路」）
 * 與表示位置的字
 */
function streetLabel(piece: string): string {
  return piece
    .replace(/[0-9零〇一二三四五六七八九十百]+(?:[之、,，][0-9零〇一二三四五六七八九十百]+)*號.*$/, '')
    .replace(PLACE_SUFFIX_RE, '')
    .replace(/(?<=[路街道])段$/, '');
}

function streetPiece(text: string, district: string, region: AddressRegion): StreetPiece | null {
  const piece = text.replace(PLACE_SUFFIX_RE, '');
  const parts = piece ? parseAddress(piece, district, region) : null;
  if (!parts) return null;
  return { parts: { ...parts, district }, label: streetLabel(piece) };
}

/**
 * 地址 → 估計的方式。看不出路名也看不出里名、或不知道是哪一區，回傳 null（只能手動）。
 * districtHint：地址沒寫區時用（同 parseAddress）；region：哪個縣市的地址（預設臺中市）。
 * 括號裡是「A 至 B 段」＝路段；是一條路（「漢口路二段旁」）＝路口；其他（「明道中學旁」「梨山賓館前」）是地標，不用。
 */
export function estimatePlan(
  raw: string,
  districtHint: string | null = null,
  region: AddressRegion = TAICHUNG_REGION,
): EstimatePlan | null {
  let t = stripCounty(normalizeText(raw), region);
  const inText = leadingDistrict(t, region);
  let district = inText ? inText.district : null;
  if (inText) t = inText.rest;
  if (!district) district = districtHint ? parseDistrict(districtHint, region) : null;
  if (!district) return null;
  const parens = [...t.matchAll(/\(([^)]*)\)/g)].map((m) => m[1] ?? '');
  t = t.replace(/\([^)]*\)/g, '');
  const lead = leadingVillage(t);
  if (lead) t = lead.rest;
  const village = lead?.village ?? null;
  const d = district;

  const pieces = t
    .split(PIECE_SPLIT_RE)
    .map((s) => streetPiece(s, d, region))
    .filter((p): p is StreetPiece => p !== null);
  let segment: { from: StreetPiece; to: StreetPiece } | null = null;
  let beside: StreetPiece | null = null;
  for (const p of parens) {
    const ends = p.split('至');
    if (ends.length === 2) {
      const from = streetPiece(ends[0] ?? '', d, region);
      const to = streetPiece(ends[1] ?? '', d, region);
      if (from && to) segment ??= { from, to };
    } else {
      beside ??= streetPiece(p, d, region);
    }
  }

  const [first, second] = pieces;
  if (!first) return village ? { kind: 'village', district: d, village } : null;
  if (segment && !second) return { kind: 'segment', on: first, from: segment.from, to: segment.to, village };
  const other = second ?? beside;
  if (other) return { kind: 'intersection', a: first, b: other, village };
  if (first.parts.number) return { kind: 'numbered', street: first, village };
  return { kind: 'street', street: first, village };
}

/** 估計要用到的門牌：哪幾條路（「區|路段」）、哪幾個里（「區|里」） */
export interface EstimateTargets {
  streets: Set<string>;
  villages: Set<string>;
}

const streetKey = (district: string, street: string) => `${district}|${street}`;
const villageKey = (district: string, village: string) => `${district}|${keyText(village)}`;

function planPieces(plan: EstimatePlan): StreetPiece[] {
  switch (plan.kind) {
    case 'numbered':
    case 'street':
      return [plan.street];
    case 'intersection':
      return [plan.a, plan.b];
    case 'segment':
      return [plan.on, plan.from, plan.to];
    case 'village':
      return [];
  }
}

function planVillage(plan: EstimatePlan): { district: string; village: string } | null {
  if (plan.kind === 'village') return { district: plan.district, village: plan.village };
  const first = planPieces(plan)[0];
  return plan.village && first ? { district: first.parts.district, village: plan.village } : null;
}

/** 所有計畫要用到的路與里（給 createEstimateCollector） */
export function estimateTargets(plans: Iterable<EstimatePlan>): EstimateTargets {
  const out: EstimateTargets = { streets: new Set(), villages: new Set() };
  for (const plan of plans) {
    for (const p of planPieces(plan)) out.streets.add(streetKey(p.parts.district, p.parts.street));
    const v = planVillage(plan);
    if (v) out.villages.add(villageKey(v.district, v.village));
  }
  return out;
}

export interface LngLat {
  lng: number;
  lat: number;
}

/** 估計用的一個門牌 */
export interface DoorplatePoint extends LngLat {
  area: string;
  lane: string;
  alley: string;
  /** 號碼（例：50之2） */
  number: string;
}

export interface EstimateScan {
  /** 「區|路段」→ 這條路上的門牌（只記 EstimateTargets 要的路） */
  streets: Map<string, DoorplatePoint[]>;
  /** 「區|里」→ 這個里的門牌座標（只記要的里） */
  villages: Map<string, LngLat[]>;
  rows: number;
  /** 門牌檔沒有「村里」欄：不能用里估計（其他照常） */
  noVillageColumn: boolean;
  headerProblem: string | null;
}

/**
 * 第二次逐行讀門牌檔：只記下要估計的那幾條路、那幾個里的門牌（第一次比對完才知道哪些場地對不到）。
 * 記憶體用量和這幾條路的門牌數有關，和門牌檔大小無關。format：哪個縣市的門牌檔（預設臺中市）。
 */
export function createEstimateCollector(
  targets: EstimateTargets,
  format: DoorplateFormat = TAICHUNG_DOORPLATE,
): {
  consume(line: string): boolean;
  result(): EstimateScan;
} {
  const streets = new Map<string, DoorplatePoint[]>();
  const villages = new Map<string, LngLat[]>();
  let header: DoorplateHeader | null = null;
  let headerProblem: string | null = null;
  let rows = 0;
  return {
    consume(line: string): boolean {
      if (headerProblem) return false;
      if (!header) {
        const h = readDoorplateHeader(line, format);
        if (typeof h === 'string') {
          headerProblem = h;
          return false;
        }
        header = h;
        return true;
      }
      if (line.trim() === '') return true;
      rows += 1;
      const cells = splitLine(line);
      const idx = header.index;
      const villageAt = header.village;
      const get = (c: DoorplateColumn) => (cells[idx[c]] ?? '').trim();
      const district = format.districtOf(get('districtCode'));
      const raw = rawPoint(get);
      if (!district || !raw) return true;
      if (villageAt >= 0 && targets.villages.size > 0) {
        const vk = villageKey(district, (cells[villageAt] ?? '').trim());
        if (targets.villages.has(vk)) {
          const list = villages.get(vk) ?? [];
          list.push(toLngLat(raw, format));
          villages.set(vk, list);
        }
      }
      const sk = streetKey(district, keyText(get('street')));
      if (!targets.streets.has(sk)) return true;
      const number = doorplateNumber(get('number'));
      if (!number) return true;
      const list = streets.get(sk) ?? [];
      list.push({
        ...areaAndLane(get('area'), get('lane')),
        alley: laneValue(get('alley'), '弄'),
        number,
        ...toLngLat(raw, format),
      });
      streets.set(sk, list);
      return true;
    },
    result(): EstimateScan {
      return { streets, villages, rows, noVillageColumn: header !== null && header.village < 0, headerProblem };
    },
  };
}

export interface Estimate extends LngLat {
  method: EstimateMethod;
  /** 估計誤差（公尺，10 的倍數，≤ ESTIMATE_ERROR_MAX_M） */
  errorM: number;
  /** 怎麼估的（白話，審核頁） */
  basis: string;
}

/** 誤差：無條件進位到 10 公尺，至少 30 公尺（門牌點在建物上，不在路上），不超過上限 */
export function errorMeters(m: number): number {
  return Math.min(ESTIMATE_ERROR_MAX_M, Math.max(30, Math.ceil(m / 10) * 10));
}

const meters = (m: number) => `${Math.round(m).toLocaleString('en-US')} 公尺`;

/** 號碼的主號與第一個之號（「23之12」「23號之12」→ [23, 12]；「208」→ [208, null]） */
function numberParts(n: string): [number, number | null] {
  const [main, sub] = n.split(/號?之/);
  return [Number(main), sub === undefined ? null : Number(sub)];
}

/**
 * 在 points 裡找 value 的前後最近的值（每個值取第一個門牌）。
 * 兩邊都有、彼此不太遠：照值內插，誤差＝兩點距離的一半；只有一邊（或太遠）：用最近的那一個，
 * 誤差照那一邊相鄰兩個門牌的間距推算（每差一號大約幾公尺）。都沒有回傳 null。
 */
function bracket(
  points: readonly DoorplatePoint[],
  valueOf: (p: DoorplatePoint) => number | null,
  target: number,
  maxGap: number,
): { pt: LngLat; errorM: number; used: number[] } | null {
  const byValue = new Map<number, DoorplatePoint>();
  for (const p of points) {
    const v = valueOf(p);
    if (v === null || !Number.isFinite(v) || v === target || Math.abs(v - target) > maxGap) continue;
    if (!byValue.has(v)) byValue.set(v, p);
  }
  const values = [...byValue.keys()].sort((a, b) => a - b);
  const below = values.filter((v) => v < target);
  const above = values.filter((v) => v > target);
  const lo = below[below.length - 1];
  const hi = above[0];
  const lp = lo === undefined ? undefined : byValue.get(lo);
  const hp = hi === undefined ? undefined : byValue.get(hi);
  if (lo !== undefined && hi !== undefined && lp && hp) {
    const span = distanceM(lp, hp);
    if (span <= MAX_NEIGHBOR_SPAN_M) {
      const f = (target - lo) / (hi - lo);
      return {
        pt: { lng: lp.lng + (hp.lng - lp.lng) * f, lat: lp.lat + (hp.lat - lp.lat) * f },
        errorM: span / 2,
        used: [lo, hi],
      };
    }
  }
  // 只有一邊、或兩邊太遠：用號碼最近的那一個
  const near = [lo, hi]
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b)[0];
  if (near === undefined) return null;
  const np = byValue.get(near);
  if (!np) return null;
  // 同一邊再往外一個，算每差一號大約幾公尺；沒有就當 10 公尺
  const side = near < target ? below : above;
  const nextValue = near < target ? side[side.length - 2] : side[1];
  const nextPoint = nextValue === undefined ? undefined : byValue.get(nextValue);
  const perNumber = nextValue !== undefined && nextPoint ? distanceM(np, nextPoint) / Math.abs(near - nextValue) : 10;
  return { pt: { lng: np.lng, lat: np.lat }, errorM: perNumber * Math.abs(target - near) + 30, used: [near] };
}

/** 一群門牌裡最靠近中心的那一個，與 95% 的門牌離它多遠 */
function medoid(points: readonly LngLat[]): { pt: LngLat; radiusM: number } | null {
  if (points.length === 0) return null;
  const c = {
    lng: points.reduce((s, p) => s + p.lng, 0) / points.length,
    lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
  };
  let best = points[0] as LngLat;
  let bestD = Infinity;
  for (const p of points) {
    const dd = distanceM(c, p);
    if (dd < bestD) {
      bestD = dd;
      best = p;
    }
  }
  const ds = points.map((p) => distanceM(best, p)).sort((a, b) => a - b);
  const radiusM = ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.95))] ?? 0;
  return { pt: { lng: best.lng, lat: best.lat }, radiusM };
}

type LanePart = Pick<AddressParts, 'area' | 'lane' | 'alley'>;

/**
 * 同一條巷弄。有名字的巷，門牌檔有時記在「地區」欄（福上巷），有時記在「巷」欄（昌平路二段的金谷巷、
 * 沙鹿中山路的田尾巷；新北市全部記在「巷」欄）；讀門牌時都換成地區（areaAndLane），和地址的寫法（parseAddress）一樣，
 * 所以直接比。
 */
function sameLane(q: LanePart, p: LanePart): boolean {
  return q.alley === p.alley && q.area === p.area && q.lane === p.lane;
}

/** 一條路（地址有巷、弄、有名字的巷就只取那一條巷）上的門牌；巷子裡沒有門牌就回傳整條路的 */
function piecePoints(scan: EstimateScan, s: StreetPiece): DoorplatePoint[] {
  const all = scan.streets.get(streetKey(s.parts.district, s.parts.street)) ?? [];
  if (!s.parts.area && !s.parts.lane && !s.parts.alley) return all;
  const inLane = all.filter((p) => sameLane(p, s.parts));
  return inLane.length > 0 ? inLane : all;
}

/** 兩條路彼此最近的一對門牌（太遠回傳 null） */
function intersectionOf(scan: EstimateScan, a: StreetPiece, b: StreetPiece): { pt: LngLat; gapM: number } | null {
  const pa = piecePoints(scan, a);
  const pb = piecePoints(scan, b);
  let best: { p: LngLat; q: LngLat; d: number } | null = null;
  for (const p of pa) {
    for (const q of pb) {
      // 先用經緯度差粗篩（1 度約 100 公里），省掉大部分的三角函數
      if (Math.abs(p.lat - q.lat) > 0.01 || Math.abs(p.lng - q.lng) > 0.01) continue;
      const d = distanceM(p, q);
      if (!best || d < best.d) best = { p, q, d };
    }
  }
  if (!best || best.d > MAX_INTERSECTION_GAP_M) return null;
  return { pt: { lng: (best.p.lng + best.q.lng) / 2, lat: (best.p.lat + best.q.lat) / 2 }, gapM: best.d };
}

function numberedEstimate(scan: EstimateScan, s: StreetPiece): Estimate | null {
  const p = s.parts;
  const all = scan.streets.get(streetKey(p.district, p.street)) ?? [];
  const inLane = all.filter((q) => sameLane(q, p));
  const [main, sub] = numberParts(p.number);
  const where = `${s.label}${numberLabel(p.number)}`;
  if (sub !== null) {
    // 「之」號：同一個主號的其他之號（巷子裡的 23之12號離 23號可能好幾百公尺）
    const siblings = inLane.filter((q) => numberParts(q.number)[0] === main);
    const r = bracket(siblings, (q) => numberParts(q.number)[1], sub, MAX_NEIGHBOR_NUMBER_GAP);
    if (r) {
      return {
        ...r.pt,
        method: 'neighbor',
        errorM: errorMeters(r.errorM),
        basis: `門牌資料沒有${where}；用同一個主號的 ${r.used.map((v) => `${main}之${v}號`).join('、')} 估計`,
      };
    }
  }
  // 同一邊（單雙號）、沒有之號的門牌
  const side = inLane.filter((q) => {
    const [m, sb] = numberParts(q.number);
    return sb === null && m % 2 === main % 2;
  });
  const r = bracket(side, (q) => numberParts(q.number)[0], main, MAX_NEIGHBOR_NUMBER_GAP);
  if (r) {
    return {
      ...r.pt,
      method: 'neighbor',
      errorM: errorMeters(r.errorM),
      basis: `門牌資料沒有${where}；用同一邊的 ${r.used.map((v) => `${v}號`).join('、')} 估計`,
    };
  }
  if (p.lane) {
    // 巷子裡沒有可以用的門牌：用巷口（和巷號同號、在大路上的門牌）。巷子多半不到 200 公尺
    const [laneMain] = numberParts(p.lane);
    const onStreet = all.filter((q) => sameLane(q, { area: p.area, lane: '', alley: '' }));
    const entrance = onStreet.find((q) => q.number === String(laneMain));
    const r2 = entrance
      ? { pt: { lng: entrance.lng, lat: entrance.lat }, errorM: 0, used: [laneMain] }
      : bracket(
          onStreet.filter((q) => numberParts(q.number)[1] === null && numberParts(q.number)[0] % 2 === laneMain % 2),
          (q) => numberParts(q.number)[0],
          laneMain,
          MAX_NEIGHBOR_NUMBER_GAP,
        );
    if (r2) {
      return {
        ...r2.pt,
        method: 'lane_entrance',
        errorM: errorMeters(r2.errorM + 200),
        basis: `${p.lane}巷裡沒有可以用的門牌；用巷口（${r2.used.map((v) => `${v}號`).join('、')}）估計`,
      };
    }
  }
  return null;
}

function streetEstimate(scan: EstimateScan, s: StreetPiece): Estimate | null {
  const pts = piecePoints(scan, s);
  const m = medoid(pts);
  if (!m) return null;
  return {
    ...m.pt,
    method: 'street',
    errorM: errorMeters(m.radiusM),
    basis: `只知道在${s.label}：用這條路 ${pts.length} 個門牌的中間估計（95% 的門牌在 ${meters(m.radiusM)} 內）`,
  };
}

function villageEstimate(scan: EstimateScan, district: string, village: string): Estimate | null {
  const pts = scan.villages.get(villageKey(district, village)) ?? [];
  const m = medoid(pts);
  if (!m) return null;
  return {
    ...m.pt,
    method: 'village',
    errorM: errorMeters(m.radiusM),
    basis: `只知道在${village}：用這個里 ${pts.length} 個門牌的中間估計（95% 的門牌在 ${meters(m.radiusM)} 內）`,
  };
}

function intersectionEstimate(scan: EstimateScan, a: StreetPiece, b: StreetPiece): Estimate | null {
  const x = intersectionOf(scan, a, b);
  if (!x) return null;
  return {
    ...x.pt,
    method: 'intersection',
    errorM: errorMeters(x.gapM / 2 + 30),
    basis: `${a.label}和${b.label}的路口：兩條路最近的兩個門牌相距 ${meters(x.gapM)}，用中間點`,
  };
}

function segmentEstimate(scan: EstimateScan, on: StreetPiece, from: StreetPiece, to: StreetPiece): Estimate | null {
  const x = intersectionOf(scan, on, from);
  const y = intersectionOf(scan, on, to);
  if (!x || !y) return null;
  const span = distanceM(x.pt, y.pt);
  return {
    lng: (x.pt.lng + y.pt.lng) / 2,
    lat: (x.pt.lat + y.pt.lat) / 2,
    method: 'segment',
    errorM: errorMeters(span / 2 + Math.max(x.gapM, y.gapM) / 2 + 30),
    basis: `${on.label}在${from.label}和${to.label}兩個路口之間（兩個路口相距 ${meters(span)}），用中間點`,
  };
}

/** 照計畫估計；做不到就退一步（見本節開頭的順序），都做不到回傳 null */
export function estimateFromPlan(plan: EstimatePlan, scan: EstimateScan): Estimate | null {
  const tries: (() => Estimate | null)[] = [];
  switch (plan.kind) {
    case 'numbered':
      tries.push(() => numberedEstimate(scan, plan.street), () => streetEstimate(scan, plan.street));
      break;
    case 'intersection':
      tries.push(
        () => intersectionEstimate(scan, plan.a, plan.b),
        () => streetEstimate(scan, plan.a),
        () => streetEstimate(scan, plan.b),
      );
      break;
    case 'segment':
      tries.push(
        () => segmentEstimate(scan, plan.on, plan.from, plan.to),
        () => intersectionEstimate(scan, plan.on, plan.from),
        () => intersectionEstimate(scan, plan.on, plan.to),
        () => streetEstimate(scan, plan.on),
      );
      break;
    case 'street':
      tries.push(() => streetEstimate(scan, plan.street));
      break;
    case 'village':
      break;
  }
  const v = planVillage(plan);
  if (v) tries.push(() => villageEstimate(scan, v.district, v.village));
  for (const t of tries) {
    const e = t();
    if (e) return e;
  }
  return null;
}

/**
 * 誤差超過這個數的估計，只知道大概在哪一帶（整條長路、整個里）：審核頁另外列出、要求一定要改位置，
 * 不要只看一眼地圖就按「位置沒錯」。
 */
export const COARSE_ESTIMATE_M = 500;

export interface VenueEstimate extends Estimate {
  /** 用哪一個地址估的（觀光景點的座標：場地的第一個地址） */
  address: CandidateAddress | null;
  /** 誤差超過 COARSE_ESTIMATE_M */
  coarse: boolean;
}

/** 場地每個候選地址的估計計畫（看不懂的地址略過） */
export function venuePlans(v: MergedVenue): { address: CandidateAddress; plan: EstimatePlan }[] {
  return v.addresses.flatMap((address) => {
    const plan = estimatePlan(address.text, v.district);
    return plan ? [{ address, plan }] : [];
  });
}

/**
 * 第一次比對完還沒有座標的場地，估計要用到的路與里（給 createEstimateCollector）。
 * 都有座標就是空的：命令列不用再讀一次門牌檔。
 */
export function estimateTargetsFor(
  venues: readonly MergedVenue[],
  scan: Pick<DoorplateScanResult, 'exact' | 'base'>,
): EstimateTargets {
  return estimateTargets(venues.filter((v) => !locateVenue(v, scan)).flatMap((v) => venuePlans(v).map((p) => p.plan)));
}

/**
 * 場地的估計位置：觀光景點資料有這個場地就用它的座標（為什麼先用它，見 DATASET_COORD_ERROR_M）；沒有的每個候選地址
 * 都估一次，用誤差最小的（一樣就用比較可信的資料集，也就是前面的地址）。
 */
export function estimateVenue(v: MergedVenue, scan: EstimateScan): VenueEstimate | null {
  if (v.tourist) {
    const { lng, lat } = v.tourist;
    const address = v.addresses[0] ?? null;
    return { lng, lat, method: 'tourist_spot', errorM: DATASET_COORD_ERROR_M, basis: '觀光景點資料的座標', address, coarse: false };
  }
  let best: { e: Estimate; address: CandidateAddress } | null = null;
  for (const { address, plan } of venuePlans(v)) {
    const e = estimateFromPlan(plan, scan);
    if (e && (!best || e.errorM < best.e.errorM)) best = { e, address };
  }
  return best ? { ...best.e, address: best.address, coarse: best.e.errorM > COARSE_ESTIMATE_M } : null;
}

// ---------------------------------------------------------------------------
// 營業時段（只有優良市集有）
// ---------------------------------------------------------------------------

export interface SessionDraft {
  /** App 的時段名稱：早市、夜市、黃昏市場、日間市場 */
  sessionType: string;
  /** App 讀得懂的營業日寫法：每天、每天（週一公休）、每週三、五、六、日 */
  recurrence: string;
  opensAt: string;
  closesAt: string;
  note: string;
}

export type SessionConversion =
  | { ok: true; session: SessionDraft; warnings: string[] }
  | { ok: false; reason: string };

const WEEKDAY_ZH = ['一', '二', '三', '四', '五', '六', '日'] as const;
const NATURE_TO_SESSION: Readonly<Record<string, string>> = {
  早市: '早市',
  夜市: '夜市',
  黃昏市場: '黃昏市場',
  全日: '日間市場',
};

const pad2 = (n: number) => String(n).padStart(2, '0');

function hhmm(h: string, m: string): string | null {
  const hh = Number(h);
  const mm = Number(m);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh > 24 || mm > 59 || (hh === 24 && mm !== 0)) return null;
  return `${pad2(hh === 24 ? 0 : hh)}:${pad2(mm)}`;
}

const RANGE_RE = /(\d{1,2}):(\d{2})[-~～至到](\d{1,2}):(\d{2})/;

/** 營運時間 → 開始、結束（「16:00 - 01:00」結束比開始早＝隔天收攤，App 會自己判斷） */
export function parseHours(raw: string): { opensAt: string; closesAt: string; simple: boolean } | null {
  const t = normalizeText(raw);
  const simple = new RegExp(`^${RANGE_RE.source}$`).exec(t);
  // 「攤位:06:00~12:00(飲食攤位10:00~19:30) 鋪位:06:00~21:00」：擺攤看的是攤位的時間，其他寫進備註
  const m = simple ?? /攤位[:：](\d{1,2}):(\d{2})[-~～至到](\d{1,2}):(\d{2})/.exec(t) ?? RANGE_RE.exec(t);
  if (!m || !m[1] || !m[2] || !m[3] || !m[4]) return null;
  const opensAt = hhmm(m[1], m[2]);
  const closesAt = hhmm(m[3], m[4]);
  if (!opensAt || !closesAt) return null;
  return { opensAt, closesAt, simple: simple !== null };
}

function weekdayIndex(ch: string): number {
  return (WEEKDAY_ZH as readonly string[]).indexOf(ch);
}

/** 星期幾的集合 → App 的營業日寫法 */
export function formatWeekdays(days: ReadonlySet<number>): string | null {
  const sorted = [...days].filter((d) => d >= 0 && d < 7).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (sorted.length === 7) return '每天';
  if (sorted.length === 6) {
    const off = [0, 1, 2, 3, 4, 5, 6].find((d) => !days.has(d)) ?? 0;
    return `每天（週${WEEKDAY_ZH[off]}公休）`;
  }
  return `每週${sorted.map((d) => WEEKDAY_ZH[d]).join('、')}`;
}

/** 營業/休市日 → 星期幾的集合（0＝週一）＋括號裡的補充；看不懂回傳 null */
export function parseDays(raw: string): { days: Set<number>; extra: string; simple: boolean } | null {
  const t = normalizeText(raw).replace(/星期|禮拜|周/g, '週');
  const all = () => new Set([0, 1, 2, 3, 4, 5, 6]);
  const paren = /\(([^)]*)\)/.exec(t);
  const extra = paren?.[1]?.trim() ?? '';
  const body = t.replace(/\([^)]*\)/g, '');

  let m = /^每週([一二三四五六日])休市$/.exec(body);
  if (m && m[1]) {
    const d = all();
    d.delete(weekdayIndex(m[1]));
    return { days: d, extra, simple: true };
  }
  if (/^每日營業$/.test(body)) return { days: all(), extra, simple: true };
  m = /^週([一二三四五六日、]+)營業$/.exec(body);
  if (m && m[1]) {
    const d = new Set([...m[1].replace(/、/g, '')].map(weekdayIndex).filter((i) => i >= 0));
    return d.size > 0 ? { days: d, extra, simple: true } : null;
  }
  m = /^週([一二三四五六日])至週([一二三四五六日])$/.exec(body);
  if (m && m[1] && m[2]) {
    const from = weekdayIndex(m[1]);
    const to = weekdayIndex(m[2]);
    const d = new Set<number>();
    for (let i = from; ; i = (i + 1) % 7) {
      d.add(i);
      if (i === to || d.size >= 7) break;
    }
    return { days: d, extra: '', simple: true };
  }
  // 「攤位:每週一休市鋪位:每週日休市」：用攤位的休市日，原文寫進備註
  m = /攤位[:：]每週([一二三四五六日])休市/.exec(body);
  if (m && m[1]) {
    const d = all();
    d.delete(weekdayIndex(m[1]));
    return { days: d, extra: '', simple: false };
  }
  return null;
}

/** 開放資料的時段寫法（市場性質、營運時間、營業/休市日）→ App 的營業時段；轉不了說明原因 */
export function convertSession(a: AwardVenue): SessionConversion {
  // 先看這個：壞掉的字夾在原文裡，下面「看不懂」的訊息會把亂碼印出來，看不出真正的原因
  if (a.sessionUnreadable) {
    return {
      ok: false,
      reason: '市場性質或營業時間的原始資料有壞掉的字（市府的檔案就是這樣），請電話確認後在場地管理頁「新增營業時段」',
    };
  }
  const sessionType = NATURE_TO_SESSION[a.nature];
  if (!sessionType) return { ok: false, reason: `市場性質「${a.nature || '空白'}」對不到 App 的時段` };
  const days = parseDays(a.days);
  if (!days) return { ok: false, reason: `營業日「${a.days || '空白'}」看不懂，請電話確認後手動新增` };
  const recurrence = formatWeekdays(days.days);
  if (!recurrence) return { ok: false, reason: `營業日「${a.days}」看不懂，請電話確認後手動新增` };
  const hours = parseHours(a.hours);
  const warnings: string[] = [];
  const notes: string[] = [];
  if (days.extra && days.extra !== a.nature && days.extra !== sessionType) notes.push(days.extra);
  if (!hours || !hours.simple || !days.simple) {
    notes.push(`開放資料原文：${a.hours}；${a.days}`.slice(0, 200));
    warnings.push('營業時間的寫法比較複雜，只轉了攤位的時間，原文放在備註');
  }
  if (!hours) warnings.push('營運時間看不懂，開始、結束時間留空白');
  if (hours) {
    const openH = Number(hours.opensAt.slice(0, 2));
    if (sessionType === '夜市' && openH < 12) warnings.push(`市場性質是「夜市」，但 ${hours.opensAt} 開始，比較像早市，請確認`);
    if (sessionType === '早市' && openH >= 14) warnings.push(`市場性質是「早市」，但 ${hours.opensAt} 才開始，請確認`);
    // 「HH:MM」字串可以直接比大小；結束比開始早＝隔天收攤，那種不是這個問題
    if (sessionType === '早市' && hours.closesAt > hours.opensAt && Number(hours.closesAt.slice(0, 2)) >= 17) {
      warnings.push(`市場性質是「早市」，但營業到 ${hours.closesAt}，時段可能要改成「日間市場」，請確認`);
    }
  }
  return {
    ok: true,
    session: {
      sessionType,
      recurrence,
      opensAt: hours?.opensAt ?? '',
      closesAt: hours?.closesAt ?? '',
      note: notes.join('；').slice(0, 200),
    },
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 輸出
// ---------------------------------------------------------------------------

/** 和 App 的 VENUE_IMPORT_COLUMNS 標題一樣（測試裡比對） */
export const VENUE_CSV_HEADER = [
  '名稱',
  '類型',
  '合法性',
  '地址',
  '管理或主辦單位',
  '電話',
  '經度',
  '緯度',
  '別名',
  '官方網站',
  '社群專頁',
] as const;

/**
 * 估計位置的場地：座標填在「估計經度」「估計緯度」「估計誤差（公尺）」（App 的 VENUE_ESTIMATE_COLUMNS，不在範本裡），
 * 不能有「經度」「緯度」欄：舊版 App 不認得估計的欄位，找不到經度緯度欄就整份拒收；有的話會把估計的位置當成確切的位置
 * 匯入、可以直接發佈（測試裡用 App 的欄名對應驗證）。
 */
export const ESTIMATED_VENUE_CSV_HEADER = [
  '名稱',
  '類型',
  '合法性',
  '地址',
  '管理或主辦單位',
  '電話',
  '估計經度',
  '估計緯度',
  '估計誤差（公尺）',
  '別名',
  '官方網站',
  '社群專頁',
] as const;

/** 和 App 的 SESSION_IMPORT_COLUMNS 標題一樣（測試裡比對） */
export const SESSION_CSV_HEADER = ['場地代碼', '場地名稱', '行政區', '時段', '營業日', '開始時間', '結束時間', '備註'] as const;

/**
 * 輸出用的地址：全形英數轉半形、去掉里與鄰、拿掉中文與數字之間的空白（「東山路一段 383 號」→「東山路一段383號」），
 * 補上縣市（預設「臺中市」）與區名。地址裡已經寫了區就照地址的，不硬塞欄位上的區（避免變成「西屯區南屯區…」）。
 */
export function cleanAddress(text: string, district: string | null, region: AddressRegion = TAICHUNG_REGION): string {
  let t = stripCounty(
    cleanText(text.normalize('NFKC'))
      .replace(/\s*([()])\s*/g, '$1')
      .replace(/(?<=[㐀-鿿\d])\s+(?=[㐀-鿿\d])/g, ''),
    region,
  );
  const lead = leadingDistrict(t, region);
  if (lead) t = lead.rest;
  return `${region.county}${lead?.district ?? district ?? ''}${dropVillage(t)}`;
}

export interface VenueRowOut {
  venue: MergedVenue;
  located: Located;
  address: string;
}

/**
 * 座標文字：最多 6 位小數（App 存到小數 6 位，ADR-0014），但不補零。觀光景點的座標如果只有 3 位小數，
 * 補成「24.143000」會讓 App 以為很精確、不提醒確認位置（App 看小數位數判斷，不到 4 位會提醒）。
 */
export function coordText(n: number): string {
  const s = String(n);
  const decimals = s.split('.')[1]?.length ?? 0;
  return decimals > 6 ? n.toFixed(6) : s;
}

/** 一個場地 → 場地 CSV 的一列 */
export function venueCsvRow(r: VenueRowOut): string[] {
  const v = r.venue;
  return [
    v.name,
    v.venueKind,
    v.legalBasis ?? '',
    r.address,
    '',
    v.phone ?? '',
    coordText(r.located.lng),
    coordText(r.located.lat),
    v.aliases.join('、'),
    '',
    '',
  ];
}

/** 一個估計位置的場地 → 估計位置的場地 CSV 的一列（ESTIMATED_VENUE_CSV_HEADER） */
export function estimatedVenueCsvRow(r: { venue: MergedVenue; estimate: Estimate; address: string }): string[] {
  const v = r.venue;
  return [
    v.name,
    v.venueKind,
    v.legalBasis ?? '',
    r.address,
    '',
    v.phone ?? '',
    coordText(r.estimate.lng),
    coordText(r.estimate.lat),
    String(r.estimate.errorM),
    v.aliases.join('、'),
    '',
    '',
  ];
}

/** 一個場地的營業時段 → 時段 CSV 的一列 */
export function sessionCsvRow(v: MergedVenue, s: SessionDraft): string[] {
  return ['', v.name, v.district ?? '', s.sessionType, s.recurrence, s.opensAt, s.closesAt, s.note];
}

/** 營業時段的一行摘要（審核頁、手動清單）：早市・每天（週一公休）・07:00–13:00 */
export function sessionSummary(s: SessionDraft): string {
  const time = s.opensAt || s.closesAt ? `${s.opensAt || '?'}–${s.closesAt || '?'}` : '時間不明';
  return `${s.sessionType}・${s.recurrence}・${time}`;
}

/** 「要手動釘點的場地」清單的標題：新增場地表單要填的欄位＋為什麼要手動 */
export const MANUAL_CSV_HEADER = [
  '編號',
  '名稱',
  '類型',
  '合法性',
  '行政區',
  '地址',
  '電話',
  '別名',
  '為什麼要手動',
  '營業時段（新增場地後匯入）',
] as const;

/** 要手動釘點的場地 → 清單的一列 */
export function manualCsvRow(r: VenueReview): string[] {
  const v = r.venue;
  const why = r.flags.find((f) => f.includes('釘點')) ?? '';
  return [
    v.id,
    v.name,
    v.venueKind,
    v.legalBasis ?? '未查證',
    v.district ?? '',
    r.address,
    v.phone ?? '',
    v.aliases.join('、'),
    why,
    r.sessionText ?? '',
  ];
}

export interface VenueReview {
  venue: MergedVenue;
  located: Located | null;
  /** 估計的位置（有確切座標、或估計也做不到是 null） */
  estimate: VenueEstimate | null;
  /** 座標怎麼來的（白話；都沒有是 null） */
  locateLabel: string | null;
  /** 營業時段的一行摘要（沒有或轉不了是 null） */
  sessionText: string | null;
  /** 輸出的地址 */
  address: string;
  session: SessionConversion | null;
  /** 要人看的地方（審核頁） */
  flags: string[];
}

/**
 * 場地分三群，各有自己的匯入檔（資料夾）：
 * located＝有確切座標（門牌）；estimated＝位置是估計的（匯入後位置要確認、確認前不能發佈）；
 * manual＝估計也做不到，要在 App 用「新增場地」手動建立（只有營業時段的匯入檔，場地建好才對得上）。
 */
export type VenueGroup = 'located' | 'estimated' | 'manual';

export interface DraftFile {
  /** 放在哪個資料夾（DRAFT_FOLDERS；資料夾的編號＝匯入順序） */
  folder: string;
  /** 一律是「資料集名稱.csv」 */
  fileName: string;
  /** 匯入時選「場地」還是「營業時段」 */
  kind: 'venues' | 'sessions';
  /** 哪一群場地的檔案（manual 的營業時段要等手動新增的場地建好才能匯入，不然整列失敗） */
  group: VenueGroup;
  /** 匯入時選的資料來源；營業時段的三份都是優良市集 */
  dataset: DatasetInfo;
  rows: string[][];
  /** 這份檔案裡的場地編號（審核頁連結用） */
  venueIds: string[];
}

export interface DraftBuild {
  files: DraftFile[];
  /** 有確切座標的場地（located） */
  reviews: VenueReview[];
  /** 位置是估計的場地（estimated） */
  estimated: VenueReview[];
  /** 要手動新增的場地（manual） */
  manual: VenueReview[];
  /** 「要手動新增的場地」清單（不是匯入檔：新增場地時照著填） */
  manualRows: string[][];
  excluded: MergeResult['excluded'];
  /** 原始資料讀不懂、沒有用的（審核頁列出） */
  unreadable: UnreadableRow[];
  /** 優良市集名單裡最新的年度（民國） */
  latestAwardYear: number;
  stats: {
    venues: number;
    located: number;
    byMethod: Record<LocateMethod, number>;
    estimated: number;
    byEstimateMethod: Record<EstimateMethod, number>;
    /** 其中誤差超過 COARSE_ESTIMATE_M 的 */
    coarseEstimates: number;
    manual: number;
    sessions: number;
    sessionsForEstimated: number;
    sessionsForManual: number;
    sessionProblems: number;
    /** 其中營業時間的原始資料有壞掉的字、沒有轉的場地數 */
    unreadableSessions: number;
  };
}

const FILE_ORDER: readonly MergedVenue['primarySource'][] = ['public_markets', 'awards', 'commissioned'];

/**
 * 匯入檔的檔名＝資料集名稱，不加任何說明：App 匯入時「資料名稱」預設帶檔名（去掉 .csv），場地頁公開的出處
 * 就是這個名稱；檔名若是「1-場地-…」或「…（營業時段）」，沒改就原樣變成出處。
 * 優良市集名單同時是場地和營業時段的來源，好幾份同名的檔案只能靠資料夾分開（資料夾編號＝匯入順序）。
 * 交給創辦人時整包壓成 zip：一個一個存到 iPhone，同名的檔案會被改成「… 2.csv」，資料名稱就錯了。
 * 1、2 和估計位置之前的版本一樣（已經匯入過的人從 3 開始）：所以估計位置的檔案接在後面，不插在中間。
 */
export const DRAFT_FOLDERS = {
  venues: '1 場地',
  sessions: '2 營業時段',
  estimatedVenues: '3 估計位置的場地',
  estimatedSessions: '4 估計位置場地的營業時段',
  manualSessions: '5 手動新增場地之後的營業時段',
} as const;
export const MANUAL_LIST_FILE_NAME = '要手動新增的場地.csv';
export const REVIEW_FILE_NAME = '審核清單.html';

const METHOD_LABEL: Readonly<Record<LocateMethod, string>> = {
  doorplate_exact: '門牌完全相符',
  doorplate_base: '門牌主號相符（「之」號或樓層不同）',
};

/** 估計的方式（白話；審核頁、命令列的統計） */
export const ESTIMATE_METHOD_LABEL: Readonly<Record<EstimateMethod, string>> = {
  neighbor: '附近的門牌',
  lane_entrance: '巷口的門牌',
  intersection: '路口',
  segment: '路段的中間',
  street: '整條路的中間',
  village: '整個里的中間',
  tourist_spot: '觀光景點的座標',
};

/** 換不到座標的原因（白話） */
export function manualReason(v: MergedVenue, scan: Pick<DoorplateScanResult, 'exact' | 'base'>): string {
  const parts = v.addresses.map((a) => parseAddress(a.text, v.district)).filter((p) => p?.number);
  if (parts.length === 0) return '地址只寫路段或地號、沒有門牌號碼';
  const spread = parts
    .map((p) => (p ? doorplateKey(p, true) : null))
    .map((k) => (k ? scan.base.get(k) : undefined))
    .find((h) => h !== undefined);
  if (spread) {
    return `門牌只對到主號，而且同一個主號的門牌分散在 ${Math.round(spread.maxSpreadM)} 公尺內，換出來的位置不可靠`;
  }
  return '門牌資料裡沒有這個地址（市場的建物常常沒有登記門牌）';
}

/** 審核時要看的地方（每個場地） */
function flagsOf(
  v: MergedVenue,
  located: Located | null,
  estimate: VenueEstimate | null,
  session: SessionConversion | null,
  latestAwardYear: number,
  scan: Pick<DoorplateScanResult, 'exact' | 'base'>,
): string[] {
  const flags: string[] = [];
  const keys = new Set(v.addresses.map((a) => addressKeyOf(a.text, v.district) ?? `x:${normalizeText(a.text)}`));
  if (keys.size > 1) {
    flags.push(`各資料集的地址不一樣：${v.addresses.map((a) => `${a.text}（${DATASETS[a.source].title}）`).join('／')}`);
  }
  if (!located && estimate) {
    // 按鈕名稱照 App（場地管理頁「位置」卡片的「改位置」「位置沒錯」）
    const how = estimate.method === 'tourist_spot' ? '位置用觀光景點資料的座標，只當估計的' : '位置是用門牌資料估計的';
    flags.push(
      `${manualReason(v, scan)}，${how}：匯入後標「位置要確認」，確認之前不能發佈。` +
        '請到 App 的場地管理頁「位置」，用「改位置」放到正確的地方；看過地圖、位置確實沒錯才按「位置沒錯」',
    );
    if (estimate.coarse) {
      flags.push(
        `估計的範圍很大（誤差約 ${meters(estimate.errorM)}），只知道大概在哪一帶：請一定要找到場地真正的位置再用「改位置」放好，不要直接按「位置沒錯」`,
      );
    }
  } else if (!located) {
    flags.push(`${manualReason(v, scan)}，請在 App 用「新增場地」在地圖上釘點`);
  } else {
    if (located.method === 'doorplate_base') flags.push('門牌只對到主號（例：50之2號對到 50號），位置可能差幾公尺');
    if (located.spreadM > 50) flags.push(`同一個門牌有好幾筆，最遠差 ${Math.round(located.spreadM)} 公尺，請確認標記位置`);
    if (v.tourist) {
      const d = distanceM(located, v.tourist);
      if (d > 300) flags.push(`門牌位置和觀光景點資料差 ${Math.round(d)} 公尺，請確認`);
    }
  }
  if (v.phoneSwitchboard) flags.push('電話是市府總機轉分機（可以用，但不是市場自己的電話）');
  if (v.phoneRaw) flags.push(`電話「${v.phoneRaw}」看不懂，沒有放進 CSV`);
  // 優良市集名單逐年累積：這個市場最新的一列比名單裡最新的年度舊，表示之後沒再得獎、時間沒人更新
  if (v.award && v.award.year > 0 && v.award.year < latestAwardYear) {
    flags.push(`營業時間是 ${v.award.year} 年的資料（名單最新是 ${latestAwardYear} 年），可能已經改了`);
  }
  if (session && !session.ok) flags.push(`營業時段沒有放進 CSV：${session.reason}`);
  if (session && session.ok) flags.push(...session.warnings);
  if (v.primarySource === 'commissioned' && v.commissioned) {
    flags.push(
      `只出現在委託經營清冊，租約到 ${v.commissioned.leaseEnd || '（沒寫）'} 已過期：請先確認還有沒有在營業`,
    );
  }
  if (v.venueKind === '市集場地') flags.push('類型先填「市集場地」（攤販集中區，不是夜市），請依實際情況確認');
  if (!v.legalBasis) flags.push('看不出合法性（名稱不是公有零售市場或攤販集中區），合法性留空白＝未查證');
  return flags;
}

/**
 * 合併後的場地＋門牌比對結果＋估計用的門牌 → 要輸出的檔案與審核資料。
 * estimates：第二次讀門牌檔收集的（createEstimateCollector；都有座標時是沒讀任何一行的空結果）。
 * unreadable：讀資料集時讀不懂、沒有用的（readDatasets），原樣交給審核頁列出。
 */
export function buildDrafts(
  merged: MergeResult,
  scan: Pick<DoorplateScanResult, 'exact' | 'base'>,
  estimates: EstimateScan,
  unreadable: readonly UnreadableRow[] = [],
): DraftBuild {
  const groups: Record<VenueGroup, VenueReview[]> = { located: [], estimated: [], manual: [] };
  const byMethod: Record<LocateMethod, number> = { doorplate_exact: 0, doorplate_base: 0 };
  const byEstimateMethod: Record<EstimateMethod, number> = {
    neighbor: 0,
    lane_entrance: 0,
    intersection: 0,
    segment: 0,
    street: 0,
    village: 0,
    tourist_spot: 0,
  };
  type Rows = { rows: string[][]; ids: string[] };
  // 場地檔照資料集分（檔名＝資料集名稱）；manual 沒有場地檔（要用「新增場地」建立）
  const venueRows: Record<'located' | 'estimated', Map<MergedVenue['primarySource'], Rows>> = {
    located: new Map(),
    estimated: new Map(),
  };
  const sessionRows: Record<VenueGroup, Rows> = {
    located: { rows: [], ids: [] },
    estimated: { rows: [], ids: [] },
    manual: { rows: [], ids: [] },
  };
  let sessionProblems = 0;
  let unreadableSessions = 0;
  let coarseEstimates = 0;
  const latestAwardYear = merged.venues.reduce((m, v) => Math.max(m, v.award?.year ?? 0), 0);

  for (const v of merged.venues) {
    const located = locateVenue(v, scan);
    const estimate = located ? null : estimateVenue(v, estimates);
    const chosen = located?.address ?? estimate?.address ?? v.addresses[0] ?? null;
    const address = chosen ? cleanAddress(chosen.text, v.district) : '';
    const session = v.award ? convertSession(v.award) : null;
    const flags = flagsOf(v, located, estimate, session, latestAwardYear, scan);
    const locateLabel = located
      ? METHOD_LABEL[located.method]
      : estimate
        ? `估計的位置（用${ESTIMATE_METHOD_LABEL[estimate.method]}）`
        : null;
    const sessionText = session?.ok ? sessionSummary(session.session) : null;
    const review: VenueReview = { venue: v, located, estimate, locateLabel, sessionText, address, session, flags };
    if (session && !session.ok) sessionProblems += 1;
    if (v.award?.sessionUnreadable) unreadableSessions += 1;

    const group: VenueGroup = located ? 'located' : estimate ? 'estimated' : 'manual';
    groups[group].push(review);
    let row: string[] | null = null;
    if (located) {
      byMethod[located.method] += 1;
      row = venueCsvRow({ venue: v, located, address });
    } else if (estimate) {
      byEstimateMethod[estimate.method] += 1;
      if (estimate.coarse) coarseEstimates += 1;
      row = estimatedVenueCsvRow({ venue: v, estimate, address });
    }
    if (row && group !== 'manual') {
      const bucket = venueRows[group].get(v.primarySource) ?? { rows: [], ids: [] };
      bucket.rows.push(row);
      bucket.ids.push(v.id);
      venueRows[group].set(v.primarySource, bucket);
    }
    if (session?.ok) {
      sessionRows[group].rows.push(sessionCsvRow(v, session.session));
      sessionRows[group].ids.push(v.id);
    }
  }

  const files: DraftFile[] = [];
  const pushVenueFiles = (group: 'located' | 'estimated') => {
    for (const src of FILE_ORDER) {
      const b = venueRows[group].get(src);
      if (!b || b.rows.length === 0) continue;
      const header = group === 'located' ? VENUE_CSV_HEADER : ESTIMATED_VENUE_CSV_HEADER;
      files.push({
        folder: group === 'located' ? DRAFT_FOLDERS.venues : DRAFT_FOLDERS.estimatedVenues,
        fileName: `${DATASETS[src].title}.csv`,
        kind: 'venues',
        group,
        dataset: DATASETS[src],
        rows: [[...header], ...b.rows],
        venueIds: b.ids,
      });
    }
  };
  const pushSessionFile = (group: VenueGroup, folder: string) => {
    const b = sessionRows[group];
    if (b.rows.length === 0) return;
    files.push({
      folder,
      fileName: `${DATASETS.awards.title}.csv`,
      kind: 'sessions',
      group,
      dataset: DATASETS.awards,
      rows: [[...SESSION_CSV_HEADER], ...b.rows],
      venueIds: b.ids,
    });
  };
  // 順序＝資料夾編號＝匯入順序（DRAFT_FOLDERS）
  pushVenueFiles('located');
  pushSessionFile('located', DRAFT_FOLDERS.sessions);
  pushVenueFiles('estimated');
  pushSessionFile('estimated', DRAFT_FOLDERS.estimatedSessions);
  pushSessionFile('manual', DRAFT_FOLDERS.manualSessions);

  return {
    files,
    reviews: groups.located,
    estimated: groups.estimated,
    manual: groups.manual,
    manualRows: [[...MANUAL_CSV_HEADER], ...groups.manual.map(manualCsvRow)],
    excluded: merged.excluded,
    unreadable: [...unreadable],
    latestAwardYear,
    stats: {
      venues: merged.venues.length,
      located: groups.located.length,
      byMethod,
      estimated: groups.estimated.length,
      byEstimateMethod,
      coarseEstimates,
      manual: groups.manual.length,
      sessions: sessionRows.located.rows.length,
      sessionsForEstimated: sessionRows.estimated.rows.length,
      sessionsForManual: sessionRows.manual.rows.length,
      sessionProblems,
      unreadableSessions,
    },
  };
}

/**
 * 最後一道檢查：輸出的 CSV 裡夾著 U+FFFD 的檔案（「資料夾／檔名」）。App 匯入時會整份拒收。
 * 正常不會有（讀資料集時就擋掉了）；有的話是讀取規則漏了某個欄位，命令列會停下來、一個檔案都不寫。
 */
export function csvFilesWithUnreadableText(build: DraftBuild): string[] {
  const csvs = [
    ...build.files.map((f) => ({ path: `${f.folder}／${f.fileName}`, rows: f.rows })),
    { path: MANUAL_LIST_FILE_NAME, rows: build.manualRows },
  ];
  return csvs.filter((c) => c.rows.some((r) => r.some((cell) => cell.includes(REPLACEMENT_CHAR)))).map((c) => c.path);
}
