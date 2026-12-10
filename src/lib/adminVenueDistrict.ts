/**
 * App「改行政區」（APP_SPEC §4.10 第 6 項「改行政區」；ADR-0014 補充二十一）：伺服器回傳的解析、可以選的區、
 * 「改回依位置自動判定」、送出內容、確認對話框與成功畫面（純函式）。
 *
 * 規則與伺服器 public.admin_venue_district_options、public.admin_set_venue_district（migration 20261204000011）
 * 相同：不能選的區先在手機上灰掉並寫出原因，伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 為什麼要有：行政區由座標自動判定。位置沒錯、但場地實際屬於隔壁的區（夜市或市集跨兩區、港區、河邊，
 *   官方地址寫的是隔壁區）時，區不對，攤販在那一區的清單就找不到這個場地。
 * - 只能選場地位置 2 公里內的區（伺服器回傳的 candidates 與 radius_m）：全臺有 4 個東區，只列附近的就不會選到
 *   別的縣市；要選的區不在清單裡，表示該改的是位置（「改位置」），不是用行政區蓋過去。
 * - 目前的區不能選（伺服器會回「沒有要改的地方」）；系統歸到最近的區、區其實沒錯，該按的是「位置沒錯」。
 * - 可以改到別的縣市（靠近縣界時，2 公里內的區可能在隔壁縣市）：#183 起管理模式可以切換「管理的縣市」，改過去之後
 *   切到那個縣市就找得到。以前管理清單只看臺中市，改過去就找不到、也改不回來，所以擋掉；現在不擋，改成在確認對話框
 *   與成功畫面寫出縣市也會換、「管理的縣市」要選哪裡（countyListLine），管理員才不會以為場地不見了。
 * - 人工指定的場地才有「改回依位置自動判定」，並寫出會變成哪一區（伺服器的 auto，規則和資料庫 trigger 相同）；
 *   位置在區界外超過 500 公尺時判定不出來，要先改位置。
 * - 人工指定＝管理員看過了：「位置要確認」一起清掉；之後改位置也不會自動換區。
 * - 不建來源、不改確認時間與可信度，位置與狀態都不動（確認的是場地歸哪一區，不是場地資料）。
 * - 打開畫面（或在成功畫面再按「改行政區」）一定重新讀選項，只用這一輪讀到的（districtLoadView）：
 *   快取裡的是上次打開時的，版本號與附近的區可能已經過時。
 * - 位置是匯入時估計的、還沒確認（location_estimated，migration 20261206000001）：改行政區不清掉「位置要確認」
 *   （改區不代表位置對了，確認位置之前還是不能發佈），確認對話框與成功畫面照實說；區是照估計的位置判定的，
 *   通常該先改位置。成功畫面的「位置沒錯」由畫面先跳確認對話框（estimatedAcceptConfirmCopy）。
 */
import { AdminApiError } from '@/lib/adminError';
import {
  countyListLine,
  formatMoveDistance,
  locationDistrictNote,
  locationEstimatedNote,
  locationOutsideNote,
  venueLineText,
  type AcceptedLocation,
  type DistrictSource,
  type LocationNote,
} from '@/lib/adminVenueLocation';

/** 「改回依位置自動判定」在單選清單裡的值（行政區代碼都是 8 碼數字，不會和它撞名） */
export const AUTO_DISTRICT = 'auto';

/** 單選清單的值：8 碼行政區代碼，或 AUTO_DISTRICT */
export type DistrictPick = string;

export type AutoDistrictKind = 'covers' | 'nearest';

export interface DistrictCandidate {
  code: string;
  /** 區名（例：東區） */
  name: string;
  countyCode: string;
  countyName: string;
  /** 場地的位置在這一區裡 */
  covers: boolean;
  /** 離區界幾公尺（伺服器四捨五入；位置在區裡是 0） */
  distanceM: number;
}

/** 依目前的位置自動判定會是哪一區（伺服器的 auto） */
export interface AutoDistrict {
  code: string;
  name: string;
  countyName: string;
  /** covers＝位置在這一區裡；nearest＝位置在區界外，500 公尺內最近的區 */
  kind: AutoDistrictKind;
}

/** admin_venue_district_options 的回傳 */
export interface VenueDistrictOptions {
  id: string;
  shortId: string | null;
  name: string;
  version: number;
  lng: number;
  lat: number;
  districtCode: string;
  districtName: string;
  countyName: string;
  districtSource: DistrictSource;
  needsReview: boolean;
  /** 位置是匯入時估計的、還沒確認（舊版伺服器沒有這一欄＝false） */
  locationEstimated: boolean;
  /** 可以指定的範圍（公尺） */
  radiusM: number;
  /** 依伺服器的順序：位置在區裡的 → 離得近的 → 代碼小的 */
  candidates: DistrictCandidate[];
  /** null＝位置在區界外超過 500 公尺，不能改回自動判定 */
  auto: AutoDistrict | null;
}

/** admin_set_venue_district 的回傳 */
export interface VenueDistrictResult {
  id: string;
  shortId: string | null;
  name: string;
  version: number;
  districtCode: string;
  districtName: string;
  countyName: string;
  previousDistrictCode: string;
  previousDistrictName: string;
  previousCountyName: string;
  previousDistrictSource: DistrictSource;
  districtSource: DistrictSource;
  needsReview: boolean;
}

export interface SetVenueDistrictRequest {
  venueId: string;
  /** 打開畫面時讀到的場地版本號 */
  version: number;
  /** 8 碼代碼＝人工指定；null＝改回依位置自動判定 */
  districtCode: string | null;
}

export class VenueDistrictFormatError extends Error {
  constructor() {
    super('改行政區的回傳格式不對');
    this.name = 'VenueDistrictFormatError';
  }
}

// ---------------------------------------------------------------------------
// 回傳解析（格式不對就丟錯，不拿猜的資料畫畫面）
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DISTRICT_CODE_RE = /^[0-9]{8}$/;
const COUNTY_CODE_RE = /^[0-9]{5}$/;
const SOURCES: Readonly<Record<DistrictSource, true>> = { auto: true, nearest: true, manual: true };
const KINDS: Readonly<Record<AutoDistrictKind, true>> = { covers: true, nearest: true };
const isKey = <T extends string>(set: Readonly<Record<T, unknown>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isCode = (v: unknown): v is string => typeof v === 'string' && DISTRICT_CODE_RE.test(v);
const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isCoord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isMeters = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
/** null → null；字串 → 字串；其他（含沒有這個鍵）→ undefined（格式錯） */
const optText = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined);

function parseCandidate(raw: unknown): DistrictCandidate | null {
  const r = asRecord(raw);
  if (
    !r ||
    !isCode(r.code) ||
    !isText(r.name) ||
    typeof r.county_code !== 'string' ||
    !COUNTY_CODE_RE.test(r.county_code) ||
    !isText(r.county_name) ||
    typeof r.covers !== 'boolean' ||
    !isMeters(r.distance_m)
  ) {
    return null;
  }
  return {
    code: r.code,
    name: r.name,
    countyCode: r.county_code,
    countyName: r.county_name,
    covers: r.covers,
    distanceM: r.distance_m,
  };
}

function parseAuto(raw: unknown): AutoDistrict | null | undefined {
  if (raw === null) return null;
  const r = asRecord(raw);
  if (!r || !isCode(r.code) || !isText(r.name) || !isText(r.county_name) || !isKey(KINDS, r.kind)) return undefined;
  return { code: r.code, name: r.name, countyName: r.county_name, kind: r.kind };
}

export function parseVenueDistrictOptions(raw: unknown): VenueDistrictOptions {
  const r = asRecord(raw);
  if (!r) throw new VenueDistrictFormatError();
  const shortId = optText(r.short_id);
  const auto = parseAuto(r.auto);
  const candidates = Array.isArray(r.candidates) ? r.candidates.map(parseCandidate) : null;
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    !isText(r.name) ||
    !isVersion(r.version) ||
    !isCoord(r.lng) ||
    !isCoord(r.lat) ||
    !isCode(r.district_code) ||
    !isText(r.district_name) ||
    !isText(r.county_name) ||
    !isKey(SOURCES, r.district_source) ||
    typeof r.needs_review !== 'boolean' ||
    !(r.location_estimated === undefined || typeof r.location_estimated === 'boolean') ||
    !isMeters(r.radius_m) ||
    r.radius_m === 0 ||
    !candidates ||
    candidates.some((c) => c === null) ||
    auto === undefined
  ) {
    throw new VenueDistrictFormatError();
  }
  return {
    id: r.id,
    shortId,
    name: r.name,
    version: r.version,
    lng: r.lng,
    lat: r.lat,
    districtCode: r.district_code,
    districtName: r.district_name,
    countyName: r.county_name,
    districtSource: r.district_source,
    needsReview: r.needs_review,
    locationEstimated: r.location_estimated === true,
    radiusM: r.radius_m,
    candidates: candidates as DistrictCandidate[],
    auto,
  };
}

export function parseVenueDistrictResult(raw: unknown): VenueDistrictResult {
  const r = asRecord(raw);
  if (!r) throw new VenueDistrictFormatError();
  const shortId = optText(r.short_id);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    !isText(r.name) ||
    !isVersion(r.version) ||
    !isCode(r.district_code) ||
    !isText(r.district_name) ||
    !isText(r.county_name) ||
    !isCode(r.previous_district_code) ||
    !isText(r.previous_district_name) ||
    !isText(r.previous_county_name) ||
    !isKey(SOURCES, r.previous_district_source) ||
    !isKey(SOURCES, r.district_source) ||
    typeof r.needs_review !== 'boolean'
  ) {
    throw new VenueDistrictFormatError();
  }
  return {
    id: r.id,
    shortId,
    name: r.name,
    version: r.version,
    districtCode: r.district_code,
    districtName: r.district_name,
    countyName: r.county_name,
    previousDistrictCode: r.previous_district_code,
    previousDistrictName: r.previous_district_name,
    previousCountyName: r.previous_county_name,
    previousDistrictSource: r.previous_district_source,
    districtSource: r.district_source,
    needsReview: r.needs_review,
  };
}

// ---------------------------------------------------------------------------
// 畫面：目前的區、可以選的區、改回依位置自動判定
// ---------------------------------------------------------------------------

/** 內政部代碼：鄉鎮市區 8 碼的前 5 碼就是縣市代碼（同 features/map/adminAreas 的 countyCodeOfDistrict） */
const countyOf = (districtCode: string) => districtCode.slice(0, 5);

/** 「2」「1.5」（公里） */
const km = (m: number) => String(Number((m / 1000).toFixed(1)));

export const AUTO_DISTRICT_TITLE = '改回依位置自動判定';

export const DISTRICT_MESSAGES = {
  pick: '請選要改成哪一區。',
  current: '目前的區',
  currentNeedsReview: '目前的區。區沒錯的話，回場地管理頁按「位置沒錯」。',
  autoUnavailable: '位置在行政區界外超過 500 公尺，判定不出來',
  autoBlocked: '請先回場地管理頁按「改位置」，位置改對了才能改回自動判定。',
  /** 每一區都不能選（只有目前的區）：不放送出按鈕，原因寫在那一區下面 */
  none: '沒有可以改成的區（原因寫在每一區下面）。',
  /** 位置是估計的、還沒確認，行政區不是人工指定的 */
  estimated:
    '位置是匯入時估計的、還沒確認，行政區是照估計的位置判定的。位置不對的話，請先回場地管理頁按「改位置」：位置改對了，行政區會自動跟著換。',
} as const;

/** 確認對話框：估計的位置改行政區之後還是要確認位置 */
const ESTIMATED_KEEPS_REVIEW_LINE = '位置是估計的：改行政區不會清掉「位置要確認」，確認位置之前還是不能發佈。';

function currentLineOf(o: Pick<VenueDistrictOptions, 'countyName' | 'districtName' | 'districtSource' | 'needsReview'>) {
  const full = `${o.countyName}${o.districtName}`;
  if (o.districtSource === 'manual') return `${full}（人工指定）`;
  if (o.districtSource === 'nearest') {
    return o.needsReview
      ? `${full}（位置在區界外，系統先歸到最近的區，還沒確認）`
      : `${full}（位置在區界外，已確認是這一區）`;
  }
  return `${full}（依位置自動判定）`;
}

/** 改到別的縣市：確認對話框多一句「縣市也會改成…」；同一個縣市＝null */
function countyChangeLine(o: Pick<VenueDistrictOptions, 'districtCode'>, targetCode: string, targetCountyName: string) {
  if (countyOf(targetCode) === countyOf(o.districtCode)) return null;
  return `縣市也會改成${targetCountyName}：${countyListLine(targetCountyName)}`;
}

export interface DistrictRow {
  code: string;
  /** 「臺中市太平區」 */
  title: string;
  /** 「位置在這一區裡」「離區界約 270 公尺」 */
  detail: string;
  /** 不能選的原因（目前的區）；null＝可以選。別的縣市的區可以選（見檔頭） */
  blocked: string | null;
  current: boolean;
}

export interface DistrictAutoRow {
  title: string;
  detail: string;
  blocked: string | null;
}

export interface DistrictChoices {
  /** 「臺中市東區（依位置自動判定）」 */
  currentLine: string;
  /** 人工指定的區離位置超過可指定範圍（不在清單裡）時的說明 */
  currentNote: string | null;
  /** 只有人工指定的場地才有 */
  auto: DistrictAutoRow | null;
  rows: DistrictRow[];
  /** 「只列出場地位置 2 公里內的行政區…」 */
  rangeNote: string;
  /** 可以選的項目數（0＝沒有可以改的，畫面不放送出按鈕） */
  selectable: number;
}

export function districtChoices(o: VenueDistrictOptions): DistrictChoices {
  const rows: DistrictRow[] = o.candidates.map((c) => {
    const current = c.code === o.districtCode;
    const currentBlock =
      o.districtSource === 'nearest' && o.needsReview ? DISTRICT_MESSAGES.currentNeedsReview : DISTRICT_MESSAGES.current;
    return {
      code: c.code,
      title: `${c.countyName}${c.name}`,
      detail: c.covers ? '位置在這一區裡' : `離區界${formatMoveDistance(c.distanceM)}`,
      blocked: current ? currentBlock : null,
      current,
    };
  });

  let auto: DistrictAutoRow | null = null;
  if (o.districtSource === 'manual') {
    if (!o.auto) {
      auto = { title: AUTO_DISTRICT_TITLE, detail: DISTRICT_MESSAGES.autoUnavailable, blocked: DISTRICT_MESSAGES.autoBlocked };
    } else {
      const full = `${o.auto.countyName}${o.auto.name}`;
      const detail =
        o.auto.kind === 'covers'
          ? o.auto.code === o.districtCode
            ? `會變成「${full}」（位置在這一區裡），和現在一樣；之後改位置會自動跟著換區`
            : `會變成「${full}」（位置在這一區裡）`
          : `會變成「${full}」（位置在區界外，系統歸到最近的區，首頁會提醒「位置要確認」）`;
      auto = { title: AUTO_DISTRICT_TITLE, detail, blocked: null };
    }
  }

  const inRange = o.candidates.some((c) => c.code === o.districtCode);
  let currentNote: string | null = null;
  if (o.districtSource === 'manual' && !inRange) {
    currentNote = `人工指定的「${o.countyName}${o.districtName}」離場地的位置超過 ${km(o.radiusM)} 公里，不在下面的清單裡。位置不對的話，請先回場地管理頁按「改位置」。`;
  } else if (o.locationEstimated && o.districtSource !== 'manual') {
    currentNote = DISTRICT_MESSAGES.estimated;
  }
  return {
    currentLine: currentLineOf(o),
    currentNote,
    auto,
    rows,
    rangeNote: `只列出場地位置 ${km(o.radiusM)} 公里內的行政區。要選的區不在這裡，表示場地的位置不對：請先回場地管理頁按「改位置」。`,
    selectable: rows.filter((r) => !r.blocked).length + (auto && !auto.blocked ? 1 : 0),
  };
}

/** 送出按鈕的字（也是確認對話框的確認鍵） */
export function districtSubmitLabel(pick: DistrictPick | null): string {
  return pick === AUTO_DISTRICT ? '改回自動判定' : '改行政區';
}

// ---------------------------------------------------------------------------
// 送出：檢查、送出內容、確認對話框
// ---------------------------------------------------------------------------

export interface DistrictConfirmCopy {
  title: string;
  message: string;
  confirmLabel: string;
}

export type DistrictSubmit =
  | { ok: true; request: SetVenueDistrictRequest; confirm: DistrictConfirmCopy }
  | { ok: false; error: string };

const UNCHANGED_LINE = '位置、來源與確認時間都不會變。';

export function districtSubmit(o: VenueDistrictOptions, pick: DistrictPick | null): DistrictSubmit {
  const choices = districtChoices(o);
  const currentFull = `${o.countyName}${o.districtName}`;

  if (pick === AUTO_DISTRICT) {
    if (!choices.auto) return { ok: false, error: DISTRICT_MESSAGES.pick };
    if (choices.auto.blocked || !o.auto) return { ok: false, error: choices.auto.blocked ?? DISTRICT_MESSAGES.pick };
    const autoFull = `${o.auto.countyName}${o.auto.name}`;
    const lines = [
      o.auto.code === o.districtCode
        ? `「${o.name}」的行政區還是「${autoFull}」，只是改成依位置自動判定。`
        : `「${o.name}」的行政區會從「${currentFull}」改成依位置判定的「${autoFull}」。`,
      countyChangeLine(o, o.auto.code, o.auto.countyName),
      o.locationEstimated
        ? ESTIMATED_KEEPS_REVIEW_LINE
        : o.auto.kind === 'nearest'
          ? '位置在行政區界外，系統會歸到最近的區，首頁會再提醒「位置要確認」。'
          : null,
      '之後改位置，行政區會自動跟著換。',
      UNCHANGED_LINE,
    ];
    return {
      ok: true,
      request: { venueId: o.id, version: o.version, districtCode: null },
      confirm: {
        title: '改回依位置自動判定？',
        message: lines.filter(Boolean).join('\n'),
        confirmLabel: districtSubmitLabel(pick),
      },
    };
  }

  const row = pick == null ? undefined : choices.rows.find((r) => r.code === pick);
  if (!row) return { ok: false, error: DISTRICT_MESSAGES.pick };
  if (row.blocked) return { ok: false, error: row.blocked };
  const target = o.candidates.find((c) => c.code === row.code);
  const lines = [
    `「${o.name}」的行政區會從「${currentFull}」改成「${row.title}」（人工指定）。`,
    `攤販要在「${row.title}」才找得到它，「${currentFull}」的清單不會再列出。`,
    target ? countyChangeLine(o, target.code, target.countyName) : null,
    o.locationEstimated ? ESTIMATED_KEEPS_REVIEW_LINE : o.needsReview ? '「位置要確認」的提醒會一起清掉。' : null,
    '之後改位置，行政區不會跟著改。',
    UNCHANGED_LINE,
  ];
  return {
    ok: true,
    request: { venueId: o.id, version: o.version, districtCode: row.code },
    confirm: { title: '改行政區？', message: lines.filter(Boolean).join('\n'), confirmLabel: districtSubmitLabel(pick) },
  };
}

// ---------------------------------------------------------------------------
// 成功畫面
// ---------------------------------------------------------------------------

export interface DistrictDone {
  venueId: string;
  venueName: string;
  /** 「位置沒錯」要送的版本號（改好之後的） */
  version: number;
  venueLine: string;
  /** 「行政區：臺中市東區 → 臺中市中區（人工指定）」 */
  changeLine: string;
  /** 換了縣市：「縣市改成彰化縣了：「管理的縣市」要選彰化縣…」；同一個縣市＝null */
  countyLine: string | null;
  note: LocationNote;
  trustLine: string;
  needsReview: boolean;
  /** 位置是估計的、還沒確認：「位置沒錯」要先跳確認對話框（按下去就能發佈） */
  locationEstimated: boolean;
}

export const DISTRICT_TRUST_LINE = '位置、來源、可信度與確認時間都沒有變。';

/**
 * 成功畫面的內容（伺服器實際存下來的，不是畫面上選的）。
 * @param wasEstimated 打開畫面時位置是估計的、還沒確認（改行政區不會改定位方式，「位置要確認」還在就還是估計的）
 */
export function districtDone(r: VenueDistrictResult, wasEstimated: boolean): DistrictDone {
  const estimated = wasEstimated && r.needsReview;
  const full = `${r.countyName}${r.districtName}`;
  const prevFull = `${r.previousCountyName}${r.previousDistrictName}`;
  let changeLine: string;
  let note: LocationNote;
  if (r.districtSource === 'manual') {
    changeLine = `行政區：${prevFull} → ${full}（人工指定）`;
    note = estimated
      ? { tone: 'warning', text: `${locationEstimatedNote(null)}行政區是人工指定的，改位置之後不會跟著改。` }
      : { tone: 'info', text: `之後改位置，行政區不會跟著改；要讓系統依位置判定，再按「改行政區」選「${AUTO_DISTRICT_TITLE}」。` };
  } else {
    changeLine =
      r.previousDistrictCode === r.districtCode
        ? `行政區：${full}（改成依位置自動判定，區沒有變）`
        : `行政區：${prevFull} → ${full}（依位置自動判定）`;
    if (estimated) note = { tone: 'warning', text: locationEstimatedNote(null) };
    else if (r.needsReview) note = { tone: 'warning', text: locationOutsideNote(r.districtName) };
    else note = { tone: 'info', text: '之後改位置，行政區會自動跟著換。' };
  }
  return {
    venueId: r.id,
    venueName: r.name,
    version: r.version,
    venueLine: venueLineText(r.name, r.shortId),
    changeLine,
    countyLine:
      countyOf(r.districtCode) === countyOf(r.previousDistrictCode)
        ? null
        : `縣市改成${r.countyName}了：${countyListLine(r.countyName)}`,
    note,
    trustLine: DISTRICT_TRUST_LINE,
    needsReview: r.needsReview,
    locationEstimated: estimated,
  };
}

/** 在成功畫面按了「位置沒錯」：版本號與說明換成伺服器回傳的 */
export function acceptedDistrictDone(done: DistrictDone, r: AcceptedLocation): DistrictDone {
  return {
    ...done,
    version: r.version,
    note: locationDistrictNote(r),
    needsReview: r.needsReview,
    // 「位置沒錯」清掉位置要確認＝確認了（定位方式不變，但不再是「還沒確認的估計位置」）
    locationEstimated: false,
  };
}

// ---------------------------------------------------------------------------
// 載入：只用這一輪讀到的選項
// ---------------------------------------------------------------------------

/**
 * 改行政區畫面讀選項的狀態（畫面從 TanStack Query 的結果取出來）。
 * 「這一輪」＝打開畫面，或在成功畫面按「改行政區」回到選區。
 */
export interface DistrictLoadState {
  /** 這一輪開始時，快取裡的選項是什麼時候讀到的（dataUpdatedAt；沒有快取＝0） */
  since: number;
  /** 現在的選項是什麼時候讀到的（dataUpdatedAt） */
  updatedAt: number;
  hasData: boolean;
  /** 正在讀（含背景重新整理） */
  fetching: boolean;
  /** 最近一次讀取的錯誤；沒有＝null */
  error: unknown;
}

export type DistrictLoadView = 'editor' | 'loading' | 'not_found' | 'error';

/**
 * 改行政區畫面要顯示什麼。
 * - editor：這一輪讀到選項了。快取裡的是上次打開時的：之後改過位置、行政區或按過「位置沒錯」的話，版本號是舊的
 *   （送出一定被擋下、說被別人改過），附近的區也是照舊的位置列的，所以不能拿來選。
 *   這一輪讀到之後，背景重新整理失敗也留在 editor：已經選的區不會不見，送出時伺服器還會用版本號檢查。
 * - loading：還在讀（或還沒開始讀）。
 * - not_found：這一輪還沒讀到就收到 PT404（場地被刪除或合併）。RPC 還沒部署（PGRST202）也是 HTTP 404，
 *   所以看錯誤代碼，不看 HTTP 狀態。
 * - error：這一輪還沒讀到就失敗：給「重新載入」，不退回快取裡上次的選項。
 */
export function districtLoadView(s: DistrictLoadState): DistrictLoadView {
  if (s.hasData && s.updatedAt > s.since) return 'editor';
  if (s.fetching || s.error == null) return 'loading';
  return s.error instanceof AdminApiError && s.error.code === 'PT404' ? 'not_found' : 'error';
}
