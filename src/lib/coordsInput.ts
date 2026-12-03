/**
 * 管理員「貼上座標」：從 Google 地圖、Apple 地圖複製的文字或網址讀出場地的經緯度（純函式）。
 *
 * 支援：
 * - 「24.13716, 120.69786」（Google 地圖長按位置後複製的格式，緯度在前）、「120.69786 24.13716」（經度在前）、
 *   「24.13716° N, 120.69786° E」（Apple 地圖），全形數字與標點（NFKC 轉半形）
 * - 度分秒：24°08'13.8"N 120°41'52.3"E（Google 地圖點座標時顯示的格式）
 * - 網址：Google 地圖的 `!3d緯度!4d經度`（地點本身，優先）與 `@緯度,經度`（畫面中心）、Apple 地圖的 `ll=緯度,經度`
 *
 * 順序不用猜：臺灣的緯度（21.5–26.5）與經度（118–122.5）範圍不重疊，看數字落在哪個範圍就知道是哪一個。
 * 不支援 maps.app.goo.gl 短網址：裡面沒有座標，要連到 Google 展開，管理模式不為此連外部網站。
 *
 * 場地座標不四捨五入到小數 3 位：那條規則（CLAUDE.md §6）保護的是「使用者自己的位置」；
 * 這裡是場地本身公開的位置，要公尺級精度才能在地圖上標對攤位（存到小數 6 位，約 0.1 公尺）。
 */
import { roundCoord } from '@/lib/geo';

export interface LngLat {
  lng: number;
  lat: number;
}

export type CoordsParseResult =
  | {
      ok: true;
      lng: number;
      lat: number;
      /** 小數不到 4 位（誤差可能超過 10 公尺）：提醒在地圖上微調 */
      coarse: boolean;
    }
  | { ok: false; error: string };

/** 場地座標存到小數 6 位（約 0.1 公尺） */
export const VENUE_COORD_DECIMALS = 6;

export function roundVenueCoord(n: number): number {
  return roundCoord(n, VENUE_COORD_DECIMALS);
}

export const COORDS_MESSAGES = {
  empty: '請先貼上座標。',
  shortLink:
    'Google 地圖的短網址裡沒有座標。請在 Google 地圖長按攤位的位置，點上方出現的座標數字（會自動複製），再回來貼上。',
  notFound: '看不出座標。請貼上像「24.13716, 120.69786」的經緯度，或 Google 地圖、Apple 地圖的網址。',
  outside: '這組座標不在臺灣範圍內，請確認是不是複製錯了。',
} as const;

const isLat = (n: number) => n >= 21.5 && n <= 26.5;
const isLng = (n: number) => n >= 118 && n <= 122.5;

const SHORT_LINK_RE = /maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs/i;
/** Google 地圖地點網址裡「地點本身」的座標（@ 後面的是畫面中心，可能偏離地點） */
const PLACE_RE = /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/;
/** 度分秒：24°08'13.8"N；秒的符號可省略，NFKC 會把 ″ 拆成兩個 ′ */
const DMS_RE = /(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*(?:"|''|′′|”)?\s*([NSEW])/gi;
/** 數字（整段取出，避免從「2024.12.03」這種日期中間切出看起來像座標的片段） */
const NUMBER_RE = /-?\d+(?:\.\d+)?/g;

/** NFKC；執行環境不支援 normalize 時，至少把全形英數與標點轉半形（同 normalizeZh 的退路） */
function toHalfWidth(s: string): string {
  try {
    return s.normalize('NFKC');
  } catch {
    return s.replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ');
  }
}

function decimalsOf(token: string): number {
  const dot = token.indexOf('.');
  return dot < 0 ? 0 : token.length - dot - 1;
}

function result(lat: number, lng: number, coarse: boolean): CoordsParseResult {
  return { ok: true, lng: roundVenueCoord(lng), lat: roundVenueCoord(lat), coarse };
}

/** 把一對數字依範圍判斷成 (緯度, 經度)；兩個都不在臺灣範圍回 null */
function pairToLatLng(a: number, b: number): { lat: number; lng: number } | null {
  if (isLat(a) && isLng(b)) return { lat: a, lng: b };
  if (isLng(a) && isLat(b)) return { lat: b, lng: a };
  return null;
}

function parseDms(text: string): CoordsParseResult | null {
  let lat: number | null = null;
  let lng: number | null = null;
  for (const m of text.matchAll(DMS_RE)) {
    const [, d, mi, s, hemi] = m;
    const minutes = Number(mi);
    const seconds = Number(s);
    if (minutes >= 60 || seconds >= 60) continue;
    const abs = Number(d) + minutes / 60 + seconds / 3600;
    const h = hemi.toUpperCase();
    const value = h === 'S' || h === 'W' ? -abs : abs;
    if ((h === 'N' || h === 'S') && lat === null) lat = value;
    if ((h === 'E' || h === 'W') && lng === null) lng = value;
  }
  if (lat === null || lng === null) return null;
  if (!isLat(lat) || !isLng(lng)) return { ok: false, error: COORDS_MESSAGES.outside };
  return result(lat, lng, false);
}

export function parsePastedCoords(input: string): CoordsParseResult {
  const text = toHalfWidth(input ?? '').trim();
  if (!text) return { ok: false, error: COORDS_MESSAGES.empty };

  const place = PLACE_RE.exec(text);
  if (place) {
    const pair = pairToLatLng(Number(place[1]), Number(place[2]));
    if (pair) return result(pair.lat, pair.lng, decimalsOf(place[1]) < 4 || decimalsOf(place[2]) < 4);
  }

  const dms = parseDms(text);
  if (dms) return dms;

  // 只看有小數點、整數部分 1–3 位的數字：座標一定有小數；整數（縮放層級 17z、門牌）不算
  const tokens = (text.match(NUMBER_RE) ?? []).filter((t) => /^-?\d{1,3}\.\d+$/.test(t));
  for (let i = 0; i + 1 < tokens.length; i += 1) {
    const pair = pairToLatLng(Number(tokens[i]), Number(tokens[i + 1]));
    if (pair) return result(pair.lat, pair.lng, decimalsOf(tokens[i]) < 4 || decimalsOf(tokens[i + 1]) < 4);
  }

  if (SHORT_LINK_RE.test(text)) return { ok: false, error: COORDS_MESSAGES.shortLink };
  if (tokens.length >= 2) return { ok: false, error: COORDS_MESSAGES.outside };
  return { ok: false, error: COORDS_MESSAGES.notFound };
}

/** 「24.137160, 120.697860」（緯度在前，和 Google 地圖相同，方便對照） */
export function formatLatLng(p: LngLat): string {
  return `${p.lat.toFixed(VENUE_COORD_DECIMALS)}, ${p.lng.toFixed(VENUE_COORD_DECIMALS)}`;
}
