/**
 * 底圖標定的位置（VL_NAT_PINS；docs/DATA_SOURCES.md「全國」第五十包起、ADR-0017 補充十）。
 *
 * 為什麼要有：沒有門牌檔的縣市（高雄的門牌檔下載不到；基隆、宜蘭、嘉義縣、屏東、澎湖、連江沒有或下載不到），
 * 對不到公廁資料的場地，轉檔只能列「要手動」、不寫入（2026-12-10 共 164 個）。這些場地對照國土測繪中心
 * 臺灣通用電子地圖，找到同一個場地的標示、或依地址寫的路口與路段標定之後，把點記在標定檔（JSON），
 * 轉檔把它當成這個場地的估計位置輸出（3 估計位置的場地），同時輸出一份位置確認檔（寫入包的 VL_BUNDLE_LOCATIONS）。
 * 寫入時先建成估計位置、下一包再用同一個點確認並發佈：位置是怎麼來的（依據）會留在稽核紀錄，和之前確認過的
 * 估計位置一樣；直接當確切位置寫入，就看不出這個點是人對照底圖標的。
 *
 * 給了標定檔就只輸出標定的場地：其他場地之前的轉檔已經寫入正式資料庫，再輸出一次會變成重複的寫入包。
 *
 * 避開的失敗情境（都停下來，不默默略過）：
 * - 名稱打錯、區寫錯：標定點對不到場地
 * - 兩個標定點是同一個場地、兩個場地同名同區分不出來
 * - 資料改版後這個場地已經對得到門牌或公廁資料：標定點不用（不蓋掉資料的位置），要從標定檔拿掉；
 *   標定點比資料的位置準、要取代它時，標定點要寫 replaces（為什麼），審核紀錄列出資料原本的位置和相距幾公尺
 * - 標定點落在別的縣市、離寫的區太遠（多半是經緯度抄錯一位）
 */
import { isInTaiwanBounds } from '@/lib/geo';
import { normalizeZh } from '@/lib/normalizeZh';

import { distanceM } from '../taichung/drafts';
import {
  type CountyContext,
  type DistrictBoundary,
  type NationalEstimate,
  type NationalLocated,
  type NationalOutcome,
  type NationalVenue,
  type ReadNote,
  districtAt,
  inDistrictBox,
} from './national';

/** 標定檔的一個點（JSON 陣列的一項；欄位名稱和寫入包的位置確認一致，多了 district、error_m） */
export interface NationalPin {
  /** 場地名稱：和審核紀錄「要手動」那張表的名稱一字不差（轉檔合併後的名稱） */
  name: string;
  /** 區名：資料上的區；資料沒寫區的（基隆）寫標定點所在的區 */
  district: string;
  lng: number;
  lat: number;
  /** 估計誤差（公尺）：看得到標示的寫 30 左右；依路段標定的寫路段長度的一半 */
  error_m: number;
  /** 位置依據（寫入後的位置確認也用這句，稽核紀錄看得到） */
  basis: string;
  /**
   * 選填：資料自己找得到位置（門牌、公廁資料），但標定點比較準、要取代它時，寫為什麼（一行）。
   * 新北市場處的夜市營業範圍是一段路：門牌比對只對到範圍一端的門牌（南雅夜市），或兩條路的路口
   * （龍鳳夜市「鳳鳴路、龍三路與龍五路間」，估的點離底圖標示約 200 公尺）。
   * 沒寫的照原本的規則：資料找得到位置就不用標定點（pinOutcomeProblems 請你從標定檔拿掉）。
   */
  replaces?: string;
}

export const PIN_KEYS = ['name', 'district', 'lng', 'lat', 'error_m', 'basis'] as const;
/** 可以不寫的欄位 */
export const PIN_OPTIONAL_KEYS = ['replaces'] as const;

export const PIN_LIMITS = {
  /** 一份標定檔最多幾個點（寫入包一包最多確認 100 個位置，多的分兩包） */
  count: 200,
  /** 誤差（公尺，整數）：路段最長 800 公尺，一半是 400；超過 500 的不算標定，留給人工 */
  errorMin: 10,
  errorMax: 500,
  /** 依據的字數（和寫入包位置確認的 basis 相同）；replaces 也是這個上限 */
  basis: 200,
  /** 名稱的字數（和匯入相同） */
  name: 100,
} as const;

/** 位置確認檔的一項（寫入包 bundle.ts 的 BundleLocation；欄位順序固定，git diff 穩定） */
export interface PinLocation {
  name: string;
  district_code: string;
  lng: number;
  lat: number;
  basis: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 字數（「𥚃」這種擴充區的字算一個；和寫入包的算法相同） */
function charCount(s: string): number {
  return [...s].length;
}

/** JSON 數字的小數位數；科學記號（1e-7）當成不合格（寫入包的位置確認也是這樣算） */
function decimals(n: number): number {
  const s = String(n);
  if (/e/i.test(s)) return Number.POSITIVE_INFINITY;
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

const pinKey = (name: string, district: string) => `${normalizeZh(name)}|${district}`;

/** basis、replaces：1–200 個字、一行、前後沒有空白 */
const isOneLine = (s: unknown): s is string =>
  typeof s === 'string' && s.trim() !== '' && s.trim() === s && !/[\r\n]/.test(s) && charCount(s) <= PIN_LIMITS.basis;

/**
 * 讀標定檔（JSON 陣列）並逐項檢查；有問題回傳問題清單（白話，第幾項、哪一欄），pins 是空的。
 * 經緯度要 4–6 位小數（寫入包的位置確認同一條規則：不到 4 位不夠準，超過 6 位伺服器只存 6 位），
 * 而且要在寫的那一區的範圍內（區界外 500 公尺內也算，和伺服器的緩衝一致）。
 */
export function parsePins(text: string, ctx: CountyContext): { pins: NationalPin[]; problems: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { pins: [], problems: ['標定檔不是 JSON（存檔時被改壞了？）'] };
  }
  if (!Array.isArray(value) || value.length === 0 || value.length > PIN_LIMITS.count) {
    return { pins: [], problems: [`標定檔要是 1–${PIN_LIMITS.count} 個點的 JSON 陣列`] };
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  value.forEach((item: unknown, i) => {
    const at = `第 ${i + 1} 個點`;
    const keys = isObject(item) ? Object.keys(item) : [];
    const optional: readonly string[] = PIN_OPTIONAL_KEYS;
    if (
      !isObject(item) ||
      PIN_KEYS.some((k) => !keys.includes(k)) ||
      keys.some((k) => !(PIN_KEYS as readonly string[]).includes(k) && !optional.includes(k))
    ) {
      problems.push(`${at}的欄位要剛好是 ${PIN_KEYS.join('、')}（可以多一欄 ${PIN_OPTIONAL_KEYS.join('、')}）`);
      return;
    }
    const { name, district, lng, lat, error_m: errorM, basis, replaces } = item;
    const label = typeof name === 'string' && name ? `${at}（${name}）` : at;
    if (typeof name !== 'string' || !name || name.trim() !== name || charCount(name) > PIN_LIMITS.name) {
      problems.push(`${label}的 name 要是 1–${PIN_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    }
    const districtOk = typeof district === 'string' && ctx.districts.some((d) => d.name === district);
    if (!districtOk) problems.push(`${label}的 district「${String(district)}」不是${ctx.name}的區`);
    const coordsOk =
      typeof lng === 'number' && typeof lat === 'number' && Number.isFinite(lng) && Number.isFinite(lat) && isInTaiwanBounds(lng, lat);
    if (!coordsOk) {
      problems.push(`${label}的經緯度不在臺灣（經度 118–122.5、緯度 21.5–26.5）`);
    } else if ([lng, lat].some((n) => decimals(n) < 4 || decimals(n) > 6)) {
      problems.push(`${label}的經緯度小數要 4–6 位`);
    } else if (districtOk && !inDistrictBox(ctx, district, { lng, lat })) {
      problems.push(`${label}的經緯度不在${String(district)}的範圍裡（經緯度抄錯？區寫錯？）`);
    }
    if (
      typeof errorM !== 'number' ||
      !Number.isInteger(errorM) ||
      errorM < PIN_LIMITS.errorMin ||
      errorM > PIN_LIMITS.errorMax
    ) {
      problems.push(`${label}的 error_m 要是 ${PIN_LIMITS.errorMin}–${PIN_LIMITS.errorMax} 的整數（公尺）`);
    }
    if (!isOneLine(basis)) {
      problems.push(`${label}的 basis 要寫位置依據（1–${PIN_LIMITS.basis} 個字、一行、前後不能有空白）`);
    }
    if (replaces !== undefined && !isOneLine(replaces)) {
      problems.push(`${label}的 replaces 要寫為什麼不用資料的位置（1–${PIN_LIMITS.basis} 個字、一行、前後不能有空白）`);
    }
    if (typeof name === 'string' && typeof district === 'string') {
      const key = pinKey(name, district);
      if (seen.has(key)) problems.push(`${label}重複了（同一個場地只能標一個點）`);
      seen.add(key);
    }
  });
  return problems.length > 0 ? { pins: [], problems } : { pins: value as NationalPin[], problems: [] };
}

/**
 * 標定點 → 場地（名稱用 normalizeZh 比，「臺」「台」算同一個字；區要相同，資料沒寫區的場地只比名稱）。
 * 每個點都要剛好對到一個場地，否則列問題（不默默略過：打錯字的點會讓那個場地少寫入，卻沒人發現）。
 */
export function matchPins(
  pins: readonly NationalPin[],
  venues: readonly NationalVenue[],
): { byVenue: Map<string, NationalPin>; problems: string[] } {
  const byVenue = new Map<string, NationalPin>();
  const problems: string[] = [];
  for (const pin of pins) {
    const key = normalizeZh(pin.name);
    const hits = venues.filter((v) => normalizeZh(v.name) === key && (v.district === pin.district || v.district === null));
    if (hits.length === 0) {
      problems.push(`標定點「${pin.name}」（${pin.district}）對不到場地：名稱要和審核紀錄「要手動」那張表一字不差`);
      continue;
    }
    if (hits.length > 1) {
      problems.push(`標定點「${pin.name}」（${pin.district}）對到 ${hits.length} 個場地（${hits.map((v) => v.id).join('、')}），分不出是哪一個`);
      continue;
    }
    const v = hits[0];
    if (!v) continue;
    if (byVenue.has(v.id)) {
      problems.push(`「${v.name}」（${v.id}）有兩個標定點`);
      continue;
    }
    byVenue.set(v.id, pin);
  }
  return { byVenue, problems };
}

/** 標定點 → 估計位置（地址用場地自己的第一個地址；區用標定點寫的區：基隆這種資料沒寫區的才用得到） */
export function pinEstimate(pin: NationalPin, v: NationalVenue): NationalEstimate {
  return {
    method: 'pin',
    lng: pin.lng,
    lat: pin.lat,
    errorM: pin.error_m,
    basis: pin.basis,
    address: v.addresses[0] ?? '',
    district: v.district ?? pin.district,
  };
}

/**
 * 估計位置加上標定點：沒有標定點的場地照資料估；有標定點的，資料估不出來、或資料估的點落在縣市的區界外
 * （澎湖赤崁：三間公廁有一間登在 5 公里外，平均落在海上，轉檔列「要手動」、沒有寫入）才用標定點。
 * 資料估得出來、又在區界內的不換成標定點：那個場地之前的轉檔已經寫入，pinOutcomeProblems 會請你從標定檔拿掉。
 * 標定點寫了 replaces 的一律用標定點（確切位置也不用：locateWithPins）。
 */
export function estimateWithPins(
  dataEstimate: (v: NationalVenue) => NationalEstimate | null,
  byVenue: ReadonlyMap<string, NationalPin>,
  boundaries: readonly DistrictBoundary[],
): (v: NationalVenue) => NationalEstimate | null {
  return (v) => {
    const pin = byVenue.get(v.id);
    if (pin?.replaces) return pinEstimate(pin, v);
    const e = dataEstimate(v);
    if (!pin || (e && districtAt(boundaries, e) !== null)) return e;
    return pinEstimate(pin, v);
  };
}

/** 確切位置加上標定點：標定點寫了 replaces 的不用資料的確切位置（改用標定點估計，下一包確認） */
export function locateWithPins(
  dataLocate: (v: NationalVenue) => NationalLocated | null,
  byVenue: ReadonlyMap<string, NationalPin>,
): (v: NationalVenue) => NationalLocated | null {
  return (v) => (byVenue.get(v.id)?.replaces ? null : dataLocate(v));
}

const LOCATED_LABEL: Readonly<Record<NationalLocated['method'], string>> = {
  dataset: '資料集座標',
  doorplate_exact: '門牌',
  doorplate_base: '主號門牌',
  toilet: '公廁資料',
};

/**
 * 標定點取代了資料的哪個位置（審核紀錄的備註）：資料原本的位置、離標定點幾公尺、為什麼取代。
 * 資料本來就找不到位置的 replaces 是多寫的（照原本的規則標定點就會用上）：列問題，請你拿掉，標定檔才不會越寫越亂。
 */
export function pinReplacements(
  venues: readonly NationalVenue[],
  byVenue: ReadonlyMap<string, NationalPin>,
  dataLocate: (v: NationalVenue) => NationalLocated | null,
  dataEstimate: (v: NationalVenue) => NationalEstimate | null,
): { notes: ReadNote[]; problems: string[] } {
  const notes: ReadNote[] = [];
  const problems: string[] = [];
  for (const v of venues) {
    const pin = byVenue.get(v.id);
    if (!pin?.replaces) continue;
    const located = dataLocate(v);
    const estimate = located ? null : dataEstimate(v);
    const at = located ?? estimate;
    if (!at) {
      problems.push(`「${v.name}」（${v.id}）資料本來就找不到位置，標定點的 replaces 用不到：請拿掉 replaces`);
      continue;
    }
    const what = located
      ? `${LOCATED_LABEL[located.method]}確切位置${located.address ? `（${located.address}）` : ''}`
      : `估計位置（誤差約 ${estimate?.errorM ?? '?'} 公尺）`;
    const meters = Math.round(distanceM(at, pin));
    notes.push({ dataset: v.dataset, name: v.name, note: `標定點取代資料的${what}，相距 ${meters} 公尺：${pin.replaces}` });
  }
  return { notes, problems };
}

export const isPinned = (o: NationalOutcome): boolean => o.group === 'estimated' && o.estimate?.method === 'pin';

/**
 * 分類之後的檢查：有標定點的場地，位置一定要是用標定點估的。
 * 不是的話：資料已經對得到門牌或公廁資料（標定點不用，從標定檔拿掉），或標定點落在縣市的區界外。
 */
export function pinOutcomeProblems(outcomes: readonly NationalOutcome[], byVenue: ReadonlyMap<string, NationalPin>): string[] {
  const out: string[] = [];
  for (const o of outcomes) {
    const pin = byVenue.get(o.venue.id);
    if (!pin || isPinned(o)) continue;
    if (o.group === 'manual') {
      out.push(`標定點「${pin.name}」${o.reason ? `：${o.reason}` : '用不上'}`);
    } else {
      const how = o.located ? '確切位置' : '估計位置';
      out.push(`「${o.venue.name}」（${o.venue.id}）資料已經找得到${how}，標定點不用：請從標定檔拿掉`);
    }
  }
  return out;
}

/**
 * 位置確認檔（寫入包的 VL_BUNDLE_LOCATIONS）：只有標定的場地；區代碼用伺服器會判的區
 * （時段 CSV 也是這樣找場地），經緯度和依據照標定點，和估計位置 CSV 寫的是同一個點。
 */
export function pinLocations(outcomes: readonly NationalOutcome[], ctx: CountyContext): PinLocation[] {
  return outcomes.filter(isPinned).map((o) => {
    const code = ctx.districts.find((d) => d.name === o.serverDistrict)?.code;
    if (!code || !o.estimate) throw new Error(`「${o.venue.name}」沒有伺服器會判的區`);
    return { name: o.venue.name, district_code: code, lng: o.estimate.lng, lat: o.estimate.lat, basis: o.estimate.basis };
  });
}
