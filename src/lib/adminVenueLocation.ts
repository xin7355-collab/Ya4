/**
 * App「改位置」（APP_SPEC §4.10 第 6 項「拖曳 pin」）：表單、檢查規則、移動距離、確認對話框、送出內容、
 * 回傳解析、成功畫面與場地管理頁的「位置」說明（純函式）。
 *
 * 規則與伺服器 public.admin_update_venue_location、public.admin_accept_venue_location（migration 20261203000013）
 * 相同：先在手機上擋，讓創辦人當場看到哪裡要補；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 修改方式一定要選、不預選（同「修改基本資料」的查證後修改／只改錯字）：
 *   查證後修改＝場地搬家了，或到現場、打電話、看公告確認了新位置：要選怎麼確認的，確認時間換成現在；
 *   只修正標記＝場地沒有搬，是標記原本就放錯了：不算重新確認，來源與確認時間維持原本的。
 *   選錯的後果：沒查證過的位置看起來比較新，或查證過的新位置沒有來源，所以不替他選。
 * - 新位置：地圖點選或拖動、用目前位置、貼上座標（VenueLocationField），存小數 6 位（場地公開位置，ADR-0014）。
 *   和原本的位置也是四捨五入到 6 位後比（與伺服器相同），一樣的話不送（伺服器也會擋，PT400）。
 *   臺灣範圍在手機上只比經緯度框；鄉鎮市區界 500 公尺緩衝由伺服器判斷（超出時回「請重新選擇位置」）。
 * - 移動距離寫在表單與確認對話框：手指在地圖上點一下標記就會跑走，多遠一看就知道；超過 1 公里另外提醒。
 * - 送出的版本號是「打開畫面時」讀到的：別人先改過、剛剛其實已經改好（連按兩次），伺服器都會擋下（PT409）。
 * - 行政區由伺服器依新位置重新判定：區界內＝自動；區界外 500 公尺內＝最近的區並標「位置要確認」
 *   （成功畫面與場地管理頁有「位置沒錯」可以清掉）；人工指定行政區的場地不會跟著改。
 *   位置沒錯、區不對時用「改行政區」（src/lib/adminVenueDistrict.ts）。
 * - 稽核紀錄對位置只存 md5，記不到原本的座標：成功畫面寫出原本的座標（可以選取複製），改錯了照著貼回去。
 * - 估計的位置（CSV 匯入時用門牌估計，migration 20261206000001、ADR-0014 補充二十四）：位置要確認＋定位方式 geocode，
 *   確認之前不能發佈。「改位置」存成地圖選點或手機定位＝確認了；「位置沒錯」先跳確認對話框（按下去就能發佈，
 *   攤販會照這個位置導航過去），定位方式不變、只清掉位置要確認。場地詳細資料的視圖沒有定位方式，管理頁另外讀
 *   （parseVenueLocationInfo），還沒讀到時說明用不分情況的那一句。
 */
import type { ConfirmMethod, PickedLocationMethod } from '@/lib/adminVenue';
import { updatedVenueTrustLine } from '@/lib/adminVenueEdit';
import { formatLatLng, roundVenueCoord, type LngLat } from '@/lib/coordsInput';
import { formatDistance, haversineMeters, isInTaiwanBounds } from '@/lib/geo';
import { checkConfirmMethod } from '@/lib/sessionInput';
import type { LocationMethod, VerificationLevel } from '@/types/domain';

export type LocationEditMode = 'verified' | 'fix';

export const LOCATION_EDIT_MODE_OPTIONS: readonly { value: LocationEditMode; label: string; hint: string }[] = [
  {
    value: 'verified',
    label: '查證後修改',
    hint: '場地搬家了，或到現場、打電話、看公告確認了新位置：要選怎麼確認的，確認時間換成現在',
  },
  {
    value: 'fix',
    label: '只修正標記',
    hint: '場地沒有搬，是原本的標記放錯或放歪了：不算重新確認，來源與確認時間維持原本的',
  },
];

export const PICKED_METHOD_LABELS: Readonly<Record<PickedLocationMethod, string>> = {
  pin: '地圖選點',
  gps: '手機定位',
};

/** 移動超過這個距離（公尺）就在表單與確認對話框多提醒一句 */
export const FAR_MOVE_M = 1000;

export interface LocationForm {
  /** 新位置（null＝還沒選；原本的位置在地圖上用灰色標記另外畫） */
  location: LngLat | null;
  locationMethod: PickedLocationMethod;
  mode: LocationEditMode | null;
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

export function emptyLocationForm(): LocationForm {
  return { location: null, locationMethod: 'pin', mode: null, method: null, evidenceUrl: '' };
}

export type LocationField = 'location' | 'mode' | 'method' | 'evidenceUrl';
export type LocationErrors = Partial<Record<LocationField, string>>;

export interface UpdateVenueLocationRequest {
  venueId: string;
  /** 打開畫面時讀到的場地版本號 */
  version: number;
  /** 已四捨五入到小數 6 位 */
  lng: number;
  lat: number;
  locationMethod: PickedLocationMethod;
  mode: LocationEditMode;
  /** 只有查證後修改送確認方式（只修正標記送了，伺服器會擋） */
  method: ConfirmMethod | null;
  /** 只有官方公告送網址 */
  evidenceUrl: string | null;
}

export interface AcceptVenueLocationRequest {
  venueId: string;
  version: number;
}

export type LocationValidation =
  | { ok: true; request: UpdateVenueLocationRequest; distanceM: number }
  | { ok: false; errors: LocationErrors };

type LocatedVenue = { id: string; version: number } & LngLat;

export const LOCATION_MESSAGES = {
  missing: '請在地圖上點新的位置（也可以用目前位置或貼上座標）。',
  outside: '新位置不在臺灣範圍內，請重新選擇。',
  same: '新位置和原本的一樣，沒有要改的地方：請在地圖上點新的位置。',
  sameVerified: '新位置和原本的一樣。位置沒變、只是確認過的話，請回場地管理頁用「確認資料仍正確」。',
  mode: '請選怎麼改：查證後修改，或只修正標記。',
} as const;

const rounded = (p: LngLat): LngLat => ({ lng: roundVenueCoord(p.lng), lat: roundVenueCoord(p.lat) });

/** 四捨五入到小數 6 位後經緯度都一樣（與伺服器同一個比法；原本的位置也要四捨五入，匯入的資料可能更多位） */
export function sameVenueLocation(a: LngLat, b: LngLat): boolean {
  const ra = rounded(a);
  const rb = rounded(b);
  return ra.lng === rb.lng && ra.lat === rb.lat;
}

/** 兩點距離（公尺，大圓距離） */
export function moveDistanceM(from: LngLat, to: LngLat): number {
  return haversineMeters(from.lng, from.lat, to.lng, to.lat);
}

/** 「不到 1 公尺」「約 8 公尺」「約 350 公尺」「約 2.4 公里」（小距離不四捨五入到 10 公尺：微調常常只差幾公尺） */
export function formatMoveDistance(m: number): string {
  if (!Number.isFinite(m) || m < 1) return '不到 1 公尺';
  if (m < 100) return `約 ${Math.round(m)} 公尺`;
  const tens = Math.round(m / 10) * 10;
  if (tens < 1000) return `約 ${tens} 公尺`;
  return `約 ${(m / 1000).toFixed(m < 9950 ? 1 : 0)} 公里`;
}

/** 表單上的提醒：移動很遠多半是點錯了，或其實是搬家（只修正標記不該差這麼多） */
export function locationMoveWarning(distanceM: number, mode: LocationEditMode | null): string | null {
  if (!(distanceM > FAR_MOVE_M)) return null;
  const head = `新位置離原本${formatMoveDistance(distanceM)}：請確認沒有點錯地方`;
  return mode === 'fix' ? `${head}；場地搬家了請選「查證後修改」。` : `${head}。`;
}

export function validateLocationEdit(original: LocatedVenue, form: LocationForm): LocationValidation {
  const errors: LocationErrors = {};
  let next: LngLat | null = null;
  if (!form.location) {
    errors.location = LOCATION_MESSAGES.missing;
  } else {
    const p = rounded(form.location);
    if (!isInTaiwanBounds(p.lng, p.lat)) errors.location = LOCATION_MESSAGES.outside;
    else if (sameVenueLocation(p, original)) {
      errors.location = form.mode === 'verified' ? LOCATION_MESSAGES.sameVerified : LOCATION_MESSAGES.same;
    } else next = p;
  }

  let method: ConfirmMethod | null = null;
  let evidenceUrl: string | null = null;
  if (!form.mode) errors.mode = LOCATION_MESSAGES.mode;
  else if (form.mode === 'verified') {
    const c = checkConfirmMethod(form);
    if (c.ok) {
      method = c.method;
      evidenceUrl = c.evidenceUrl;
    } else Object.assign(errors, c.errors);
  }
  // 只修正標記：切換前選的確認方式與網址不送（method、evidenceUrl 維持 null）

  if (!next || !form.mode || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    distanceM: moveDistanceM(original, next),
    request: {
      venueId: original.id,
      version: original.version,
      lng: next.lng,
      lat: next.lat,
      locationMethod: form.locationMethod,
      mode: form.mode,
      method,
      evidenceUrl,
    },
  };
}

/** 按下去之前的確認對話框：寫出移動距離與算不算重新確認（手指誤點地圖，標記就跑走了） */
export interface LocationConfirmCopy {
  title: string;
  message: string;
  confirmLabel: string;
}

export function locationConfirmCopy(
  request: Pick<UpdateVenueLocationRequest, 'mode'>,
  venueName: string,
  distanceM: number,
): LocationConfirmCopy {
  const lines = [
    `「${venueName}」的標記會移到新位置（離原本${formatMoveDistance(distanceM)}），地圖與導航都會改到新位置。`,
    request.mode === 'verified'
      ? '這次算重新確認：來源換成這次的確認方式，確認時間是現在。'
      : '只修正標記：來源與確認時間維持原本的。',
    '行政區會依新位置重新判定。',
  ];
  if (distanceM > FAR_MOVE_M) lines.push('移動超過 1 公里，請再確認一次沒有點錯地方。');
  return { title: '儲存新位置？', message: lines.join('\n'), confirmLabel: '儲存新位置' };
}

// ---------------------------------------------------------------------------
// 回傳解析
// ---------------------------------------------------------------------------

export type DistrictSource = 'auto' | 'nearest' | 'manual';

/** admin_update_venue_location 的回傳 */
export interface VenueLocationResult {
  id: string;
  shortId: string | null;
  name: string;
  version: number;
  lng: number;
  lat: number;
  locationMethod: PickedLocationMethod;
  /** 原本的座標（伺服器讀到的，沒有四捨五入） */
  previousLng: number;
  previousLat: number;
  districtCode: string;
  districtName: string;
  previousDistrictCode: string;
  previousDistrictName: string;
  districtSource: DistrictSource;
  needsReview: boolean;
  verificationLevel: VerificationLevel;
  /** 查證後修改＝現在；只修正標記＝原本的（匯入後沒確認過的舊資料是 null） */
  verifiedAt: string | null;
}

/** admin_accept_venue_location 的回傳 */
export interface AcceptedLocation {
  id: string;
  shortId: string | null;
  name: string;
  version: number;
  lng: number;
  lat: number;
  districtCode: string;
  districtName: string;
  districtSource: DistrictSource;
  needsReview: boolean;
}

export class VenueLocationFormatError extends Error {
  constructor() {
    super('改位置的回傳格式不對');
    this.name = 'VenueLocationFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCES: Readonly<Record<DistrictSource, true>> = { auto: true, nearest: true, manual: true };
const METHODS: Readonly<Record<PickedLocationMethod, true>> = { pin: true, gps: true };
const LEVELS: Readonly<Record<VerificationLevel, true>> = {
  official_confirmed: true,
  staff_verified: true,
  community_reported: true,
  unverified: true,
};
const isKey = <T extends string>(set: Readonly<Record<T, unknown>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
/** null → null；字串 → 字串；其他（含沒有這個鍵）→ undefined（格式錯） */
const optText = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isCoord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 兩支共有的欄位；格式不對回傳 null */
function parseCommon(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const shortId = optText(r.short_id);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    !isText(r.name) ||
    !isVersion(r.version) ||
    !isCoord(r.lng) ||
    !isCoord(r.lat) ||
    !isText(r.district_code) ||
    !isText(r.district_name) ||
    !isKey(SOURCES, r.district_source) ||
    typeof r.needs_review !== 'boolean'
  ) {
    return null;
  }
  return {
    r,
    common: {
      id: r.id,
      shortId,
      name: r.name,
      version: r.version,
      lng: r.lng,
      lat: r.lat,
      districtCode: r.district_code,
      districtName: r.district_name,
      districtSource: r.district_source,
      needsReview: r.needs_review,
    },
  };
}

export function parseVenueLocationResult(raw: unknown): VenueLocationResult {
  const parsed = parseCommon(raw);
  if (!parsed) throw new VenueLocationFormatError();
  const { r, common } = parsed;
  const verifiedAt = optText(r.verified_at);
  if (
    !isKey(METHODS, r.location_method) ||
    !isCoord(r.previous_lng) ||
    !isCoord(r.previous_lat) ||
    !isText(r.previous_district_code) ||
    !isText(r.previous_district_name) ||
    !isKey(LEVELS, r.verification_level) ||
    verifiedAt === undefined
  ) {
    throw new VenueLocationFormatError();
  }
  return {
    ...common,
    locationMethod: r.location_method,
    previousLng: r.previous_lng,
    previousLat: r.previous_lat,
    previousDistrictCode: r.previous_district_code,
    previousDistrictName: r.previous_district_name,
    verificationLevel: r.verification_level,
    verifiedAt,
  };
}

export function parseAcceptedLocation(raw: unknown): AcceptedLocation {
  const parsed = parseCommon(raw);
  if (!parsed) throw new VenueLocationFormatError();
  return parsed.common;
}

// ---------------------------------------------------------------------------
// 成功畫面、場地管理頁的「位置」
// ---------------------------------------------------------------------------

export interface LocationNote {
  text: string;
  tone: 'info' | 'warning';
}

/**
 * 位置在行政區界外、還沒確認時的說明（改位置與改行政區的成功畫面、場地管理頁共用；說出下一步在哪裡：
 * 三個按鈕在這三個畫面都有）
 */
export function locationOutsideNote(districtName: string): string {
  return `位置在行政區界外（例：港區、河邊、區界附近），系統先歸到最近的${districtName}。位置和區都沒錯就按「位置沒錯」；位置不對就再改一次位置；位置沒錯、區不對就按「改行政區」。`;
}

/** 存好之後的行政區：自動判定（有沒有換區）、歸到最近的區（要確認）、人工指定（不跟著改） */
export function locationDistrictNote(
  r: Pick<AcceptedLocation, 'districtCode' | 'districtName' | 'districtSource' | 'needsReview'> &
    Partial<Pick<VenueLocationResult, 'previousDistrictCode' | 'previousDistrictName'>>,
): LocationNote {
  if (r.districtSource === 'manual') {
    return { text: `行政區：${r.districtName}（人工指定的，不會跟著位置改；要改請按「改行政區」）`, tone: 'info' };
  }
  if (r.needsReview) return { text: locationOutsideNote(r.districtName), tone: 'warning' };
  if (r.districtSource === 'nearest') {
    return { text: `行政區：${r.districtName}（位置在區界外，已確認沒錯）`, tone: 'info' };
  }
  if (r.previousDistrictCode && r.previousDistrictName && r.previousDistrictCode !== r.districtCode) {
    return { text: `行政區：${r.previousDistrictName} → ${r.districtName}（依新位置自動判定）`, tone: 'info' };
  }
  return { text: `行政區：${r.districtName}（沒有變）`, tone: 'info' };
}

/** 成功畫面的內容（伺服器實際存下來的，不是表單上選的） */
export interface LocationDone {
  venueId: string;
  /** 「位置沒錯」要送的版本號（改好之後的） */
  version: number;
  venueLine: string;
  /** 「24.137600, 120.697500（手機定位）」 */
  newLocation: string;
  /** 「24.137330, 120.697030」：可以選取複製，改錯了用「貼上座標」貼回去 */
  previousLocation: string;
  /** 「相差約 52 公尺」 */
  movedText: string;
  district: LocationNote;
  trustLine: string;
  needsReview: boolean;
}

/** 成功畫面第一行「場地：東區夜市（代碼 V7K2Q9）」（改位置、改行政區共用） */
export const venueLineText = (name: string, shortId: string | null) =>
  `場地：${name}${shortId ? `（代碼 ${shortId}）` : ''}`;

/**
 * 場地在（或換到）別的縣市時要接在後面的一句（改行政區改到隔壁縣市、新增場地點到縣界外）：
 * 管理首頁的數字與場地清單一次只看一個縣市（#183「管理的縣市」），不說的話管理員會以為場地不見了。
 */
export const countyListLine = (countyName: string) => `「管理的縣市」要選${countyName}，場地清單才找得到它。`;

export function locationDone(r: VenueLocationResult, mode: LocationEditMode, now: Date): LocationDone {
  const next = { lng: r.lng, lat: r.lat };
  const prev = { lng: r.previousLng, lat: r.previousLat };
  return {
    venueId: r.id,
    version: r.version,
    venueLine: venueLineText(r.name, r.shortId),
    newLocation: `${formatLatLng(next)}（${PICKED_METHOD_LABELS[r.locationMethod]}）`,
    previousLocation: formatLatLng(prev),
    movedText: `相差${formatMoveDistance(moveDistanceM(prev, next))}`,
    district: locationDistrictNote(r),
    // 只修正標記和「只改錯字」同一句：不算重新確認，來源、可信度與確認時間都維持原本的
    trustLine: updatedVenueTrustLine(r, mode === 'verified' ? 'verified' : 'typo', now),
    needsReview: r.needsReview,
  };
}

/** 在成功畫面按了「位置沒錯」：版本號與行政區說明換成伺服器回傳的 */
export function acceptedLocationDone(done: LocationDone, r: AcceptedLocation): LocationDone {
  return { ...done, version: r.version, district: locationDistrictNote(r), needsReview: r.needsReview };
}

export const ACCEPTED_LOCATION_NOTICE = '已確認位置沒錯：首頁不會再提醒這個場地。';

/**
 * 改位置的成功畫面之後，場地又被改過（例：從成功畫面按「改行政區」改好，再滑回這一頁）：成功畫面寫的是改位置當時的結果，
 * 「位置沒錯」要送的版本號也是那時候的（按了一定被擋下、說被別人改過）。
 * @param latestVersion 重新讀到的場地版本號（場地管理頁的資料，任何管理寫入之後都會重讀）；還沒讀到＝null
 */
export function isLocationDoneSuperseded(done: Pick<LocationDone, 'version'>, latestVersion: number | null): boolean {
  return latestVersion !== null && latestVersion > done.version;
}

export const LOCATION_DONE_SUPERSEDED_NOTICE =
  '這個場地在這之後又改過了（例如改了行政區），上面是改位置當時的結果。最新的狀態請按「回到場地」看。';

// ---------------------------------------------------------------------------
// 估計的位置（見檔頭）
// ---------------------------------------------------------------------------

/** 與伺服器 private.is_estimated_location 相同：位置要確認，而且定位方式是 geocode（匯入時用門牌估計） */
export function isEstimatedLocation(needsReview: boolean, method: LocationMethod | null | undefined): boolean {
  return needsReview && method === 'geocode';
}

/** 場地管理頁另外讀的定位方式與誤差（venues 的 location_method、location_accuracy_m） */
export interface VenueLocationInfo {
  method: LocationMethod;
  /** 位置誤差（公尺）；沒有是 null */
  accuracyM: number | null;
}

const LOCATION_METHODS: Readonly<Record<LocationMethod, true>> = {
  pin: true,
  import: true,
  geocode: true,
  gps: true,
  district_centroid: true,
};

/** venues 的一列 → 定位方式與誤差；讀不到（刪除了、合併了）是 null，格式不對丟錯 */
export function parseVenueLocationInfo(raw: unknown): VenueLocationInfo | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') throw new VenueLocationFormatError();
  const r = raw as Record<string, unknown>;
  const acc = r.location_accuracy_m;
  if (
    !isKey(LOCATION_METHODS, r.location_method) ||
    !(acc === null || (typeof acc === 'number' && Number.isInteger(acc) && acc >= 0))
  ) {
    throw new VenueLocationFormatError();
  }
  return { method: r.location_method, accuracyM: acc };
}

/** 「（匯入時用附近門牌推算，誤差約 300 公尺）」的括號裡面 */
function estimateSourceText(accuracyM: number | null): string {
  return `匯入時用附近門牌推算${accuracyM !== null ? `，誤差約 ${formatDistance(accuracyM)}` : ''}`;
}

/** 估計的位置還沒確認時的說明（場地管理頁、改行政區的成功畫面共用；說出兩個做法） */
export function locationEstimatedNote(accuracyM: number | null): string {
  return `位置是估計的（${estimateSourceText(accuracyM)}），還沒確認，不能發佈。用「改位置」把標記放到正確的地方；看過地圖、位置確實沒錯就按「位置沒錯」。`;
}

/** 還沒讀到是不是估計的位置（讀取中、讀不到）時的說明：兩種情況都適用的說法 */
export const LOCATION_REVIEW_NOTE =
  '位置要確認：位置和區都沒錯就按「位置沒錯」；位置不對就按「改位置」；位置沒錯、區不對就按「改行政區」。';

/**
 * 場地管理頁的「位置」：要不要確認（伺服器的 needs_review）、是哪一種。
 * @param info 另外讀到的定位方式（還沒讀到、讀不到＝undefined 或 null）
 */
export function venueLocationNote(
  v: { districtName: string; needsReview: boolean },
  info: VenueLocationInfo | null | undefined,
): LocationNote | null {
  if (!v.needsReview) return null;
  if (!info) return { text: LOCATION_REVIEW_NOTE, tone: 'warning' };
  if (isEstimatedLocation(v.needsReview, info.method)) return { text: locationEstimatedNote(info.accuracyM), tone: 'warning' };
  return { text: locationOutsideNote(v.districtName), tone: 'warning' };
}

/** 估計的位置按「位置沒錯」之前的確認對話框：按下去就能發佈，要先看過地圖 */
export function estimatedAcceptConfirmCopy(venueName: string, accuracyM: number | null): LocationConfirmCopy {
  return {
    title: '位置真的沒錯？',
    message: [
      `「${venueName}」的位置是估計的（${estimateSourceText(accuracyM)}）。`,
      '請先確認地圖上的標記就在場地上，例如用 Apple 地圖搜尋場地名稱或地址比對。',
      '按「位置沒錯」之後就可以發佈，攤販會照這個位置找過去；位置不對請按「取消」，改用「改位置」。',
    ].join('\n'),
    confirmLabel: '位置沒錯',
  };
}

/**
 * 場地管理頁按「位置沒錯」之前要不要先確認：估計的位置要（按下去就能發佈）；還沒讀到是哪一種（讀取中、讀不到）
 * 也要，因為可能是估計的；在行政區界外的不用（只清掉提醒，位置與行政區都不動，和原本一樣）。
 */
export function acceptLocationConfirmCopy(
  venueName: string,
  needsReview: boolean,
  info: VenueLocationInfo | null | undefined,
): LocationConfirmCopy | null {
  if (!needsReview) return null;
  if (!info) {
    return {
      title: '位置真的沒錯？',
      message: [
        `「${venueName}」的位置要確認。請先確認地圖上的標記就在場地上、行政區也沒錯。`,
        '位置是匯入時估計的話，按「位置沒錯」之後就可以發佈，攤販會照這個位置找過去；位置不對請按「取消」，改用「改位置」。',
      ].join('\n'),
      confirmLabel: '位置沒錯',
    };
  }
  return isEstimatedLocation(needsReview, info.method) ? estimatedAcceptConfirmCopy(venueName, info.accuracyM) : null;
}

export const ACCEPTED_ESTIMATED_LOCATION_NOTICE = '已確認位置沒錯：首頁不會再提醒這個場地，也可以發佈了。';

/**
 * 「改位置」畫面原本的位置的說明：估計的位置改說怎麼找到正確的位置（存好就算確認了）；
 * 其他和場地管理頁同一句（venueLocationNote）。
 */
export function locationEditOriginalNote(
  v: { districtName: string; needsReview: boolean },
  info: VenueLocationInfo | null | undefined,
): LocationNote | null {
  if (info && isEstimatedLocation(v.needsReview, info.method)) {
    return {
      tone: 'warning',
      text: `原本的位置是估計的（${estimateSourceText(info.accuracyM)}）。在地圖上把標記移到場地真正的位置，可以先用 Apple 地圖搜尋場地名稱或地址比對；存好之後位置就算確認了。`,
    };
  }
  return venueLocationNote(v, info);
}
