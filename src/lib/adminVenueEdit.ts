/**
 * App「修改基本資料」與「發佈／改回草稿」：表單帶入、檢查規則、送出內容與回傳解析（純函式）。
 *
 * 規則與伺服器 public.admin_update_venue、public.admin_set_venue_status（migration 20261203000010）相同：
 * 先在手機上擋，讓創辦人當場看到哪一欄要改；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 七個欄位整份送（名稱、類型、合法性、地址、管理單位、官方網站、社群專頁），空白的送 null（＝清空）：
 *   伺服器分得出「沒送」與「清空」，少送一個鍵會被擋（PT400），不會悄悄保留舊值。
 *   位置、行政區、狀態不在表單裡：位置要改請找 Claude；發佈／改回草稿在場地管理頁。
 * - 名稱 1–100 字、地址 ≤ 200、管理單位 ≤ 100（與新增場地相同，字數用 Unicode 字元算）；
 *   文字去頭尾空白（JS 的 trim 與伺服器 private.trim_ws 是同一組字元，含全形空白）。
 * - 官方網站、社群專頁：isSafeHttpsUrl（https://、主機名稱英數字開頭、沒有帳號密碼、沒有空白與控制字元、
 *   ≤ 2048 字），與伺服器 private.is_safe_https_url 同一套；場地頁會直接開這個網址，所以比資料表的 CHECK 嚴格。
 * - 已公開（已發佈、暫停營業、已結束營業）的場地不能把合法性從已查證改回未查證：「找攤位」預設排除未查證的
 *   場地，公開中的場地不能用這個方法悄悄消失；已發佈的要先改回草稿。匯入時本來就未查證的公開場地維持未查證
 *   可以存（不會因此連地址都改不了）。
 * - 內容跟原本一模一樣：擋下，請人改用「確認資料仍正確」（不然只是白白換掉來源與確認時間）；舊資料頭尾空白
 *   不算差別。
 * - 確認方式必選，官方公告要附網址（checkConfirmMethod，與新增、修改營業時段同一套）。
 * - 送出的版本號是「打開表單時」讀到的：別人先改過、剛剛其實已經改好、或剛按過「確認資料仍正確」，伺服器都會
 *   擋下（PT409），不會蓋掉較新的內容。
 * - 發佈／改回草稿只在這兩個狀態之間切換；發佈要合法性已查證。上層場地沒公開、還有公開的下層或合併到它的場地，
 *   由伺服器擋（App 不知道上下層關係，直接顯示伺服器寫好的中文訊息，裡面有那個場地的名稱與代碼）。
 */
import { LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import { NEW_VENUE_LIMITS, canPublish, charCount, isSafeHttpsUrl, type ConfirmMethod } from '@/lib/adminVenue';
import { VENUE_STATUS_LABELS } from '@/lib/adminVenueList';
import { checkConfirmMethod } from '@/lib/sessionInput';
import type { LegalBasis, VenueDetail, VenueKind, VenueStatus, VerificationLevel } from '@/types/domain';

/** 「修改基本資料」的七個欄位（場地詳細資料與 admin_update_venue 的回傳都有） */
export interface VenueBasics {
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  address: string | null;
  managerOrg: string | null;
  websiteUrl: string | null;
  socialUrl: string | null;
}

/** 打開表單時的場地：送出的版本號、合法性能不能改回未查證都看它 */
export type EditableVenue = VenueBasics & Pick<VenueDetail, 'id' | 'version' | 'status'>;

export interface EditVenueForm {
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  address: string;
  managerOrg: string;
  websiteUrl: string;
  socialUrl: string;
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

export type EditVenueField =
  | 'name'
  | 'legalBasis'
  | 'address'
  | 'managerOrg'
  | 'websiteUrl'
  | 'socialUrl'
  | 'method'
  | 'evidenceUrl'
  | 'content';
export type EditVenueErrors = Partial<Record<EditVenueField, string>>;

/** 送給 admin_update_venue 的 p_venue：七個鍵都要有，沒有的送 null */
export interface UpdateVenuePayload {
  name: string;
  venue_kind: VenueKind;
  legal_basis: LegalBasis;
  address: string | null;
  manager_org: string | null;
  website_url: string | null;
  social_url: string | null;
}

export interface UpdateVenueRequest {
  venueId: string;
  /** 打開表單時讀到的場地版本號 */
  version: number;
  venue: UpdateVenuePayload;
  method: ConfirmMethod;
  evidenceUrl: string | null;
}

export type EditVenueValidation = { ok: true; request: UpdateVenueRequest } | { ok: false; errors: EditVenueErrors };

/** 成功畫面「改了哪些」用的欄位名稱（順序＝表單順序） */
export const VENUE_BASICS_LABELS: Readonly<Record<keyof VenueBasics, string>> = {
  name: '名稱',
  venueKind: '場地類型',
  legalBasis: '合法性',
  address: '地址',
  managerOrg: '管理單位',
  websiteUrl: '官方網站',
  socialUrl: '社群專頁',
};
const BASICS_KEYS = Object.keys(VENUE_BASICS_LABELS) as (keyof VenueBasics)[];

/** 去頭尾空白，空字串當 null（與伺服器 private.trim_ws 相同） */
function clean(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  return t === '' ? null : t;
}

/** 把場地帶進表單；確認方式每次都要重選（這次是怎麼確認的，不沿用上一次） */
export function venueToEditForm(v: VenueBasics): EditVenueForm {
  return {
    name: clean(v.name) ?? '',
    venueKind: v.venueKind,
    legalBasis: v.legalBasis,
    address: clean(v.address) ?? '',
    managerOrg: clean(v.managerOrg) ?? '',
    websiteUrl: clean(v.websiteUrl) ?? '',
    socialUrl: clean(v.socialUrl) ?? '',
    method: null,
    evidenceUrl: '',
  };
}

/** 兩份基本資料哪些欄位不同（去頭尾空白後比；空字串與 null 一樣），依表單順序 */
export function changedVenueFields(before: VenueBasics, after: VenueBasics): (keyof VenueBasics)[] {
  return BASICS_KEYS.filter((k) => clean(before[k]) !== clean(after[k]));
}

const URL_EXAMPLE: Readonly<Record<'websiteUrl' | 'socialUrl', string>> = {
  websiteUrl: 'https://www.taichung.gov.tw/…',
  socialUrl: 'https://www.facebook.com/…',
};

/** 官方網站、社群專頁的錯誤訊息；空白（＝清空）或沒問題回傳 null */
export function venueUrlError(field: 'websiteUrl' | 'socialUrl', raw: string): string | null {
  const url = raw.trim();
  if (!url) return null;
  if (charCount(url) > NEW_VENUE_LIMITS.url) return `網址最多 ${NEW_VENUE_LIMITS.url} 個字。`;
  if (!isSafeHttpsUrl(url)) return `網址要以 https:// 開頭、不能有空白或帳號密碼（例：${URL_EXAMPLE[field]}）。`;
  return null;
}

/**
 * 選了會被伺服器擋的合法性：已公開的場地從已查證改回未查證（條件與伺服器相同）。沒問題回傳 null。
 * 選了就會被擋，所以畫面不等按送出就顯示。
 */
export function legalBasisError(original: Pick<EditableVenue, 'status' | 'legalBasis'>, legalBasis: LegalBasis): string | null {
  if (original.status === 'draft' || legalBasis !== 'unknown' || original.legalBasis === 'unknown') return null;
  if (original.status === 'published') {
    return '已發佈的場地不能把合法性改回「未查證」：要先在場地管理頁按「改回草稿」，再來改合法性。';
  }
  return `「${VENUE_STATUS_LABELS[original.status]}」的場地不能把合法性改回「未查證」（要處理請找 Claude）。`;
}

/** 合法性選項底下的說明（依打開時的狀態；選了會被擋的組合另外由 legalBasisError 立即顯示） */
export function legalBasisHint(original: Pick<EditableVenue, 'status' | 'legalBasis'>): string {
  if (original.status === 'draft') return '只收錄有管理或主辦單位的地點；合法性未查證的場地不能發佈。';
  if (original.legalBasis === 'unknown') {
    return '這個場地匯入時就沒查證。查證後選依據；選了之後就不能再改回未查證。';
  }
  return original.status === 'published'
    ? '已發佈的場地不能改回「合法性未查證」（要先改回草稿）。'
    : `「${VENUE_STATUS_LABELS[original.status]}」的場地不能改回「合法性未查證」。`;
}

/** 標紅色的欄位有幾個（「內容和原本一樣」不是哪一欄的錯，另外顯示） */
export function countEditVenueFieldErrors(errors: EditVenueErrors): number {
  return Object.keys(errors).filter((k) => k !== 'content').length;
}

export function validateEditVenue(original: EditableVenue, form: EditVenueForm): EditVenueValidation {
  const errors: EditVenueErrors = {};
  const name = clean(form.name);
  const payload: UpdateVenuePayload = {
    name: name ?? '',
    venue_kind: form.venueKind,
    legal_basis: form.legalBasis,
    address: clean(form.address),
    manager_org: clean(form.managerOrg),
    website_url: clean(form.websiteUrl),
    social_url: clean(form.socialUrl),
  };

  if (!name) errors.name = '請輸入場地名稱。';
  else if (charCount(name) > NEW_VENUE_LIMITS.name) errors.name = `名稱最多 ${NEW_VENUE_LIMITS.name} 個字。`;
  const legal = legalBasisError(original, form.legalBasis);
  if (legal) errors.legalBasis = legal;
  if (payload.address && charCount(payload.address) > NEW_VENUE_LIMITS.address) {
    errors.address = `地址最多 ${NEW_VENUE_LIMITS.address} 個字。`;
  }
  if (payload.manager_org && charCount(payload.manager_org) > NEW_VENUE_LIMITS.managerOrg) {
    errors.managerOrg = `管理單位最多 ${NEW_VENUE_LIMITS.managerOrg} 個字。`;
  }
  const web = venueUrlError('websiteUrl', form.websiteUrl);
  if (web) errors.websiteUrl = web;
  const social = venueUrlError('socialUrl', form.socialUrl);
  if (social) errors.socialUrl = social;
  if (name && changedVenueFields(original, payloadToBasics(payload)).length === 0) {
    errors.content = '內容和原本一樣，沒有要改的地方。資料都還正確的話，請回場地管理頁按「確認資料仍正確」。';
  }
  const confirm = checkConfirmMethod(form);
  if (!confirm.ok) Object.assign(errors, confirm.errors);

  if (!confirm.ok || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: {
      venueId: original.id,
      version: original.version,
      venue: payload,
      method: confirm.method,
      evidenceUrl: confirm.evidenceUrl,
    },
  };
}

function payloadToBasics(p: UpdateVenuePayload): VenueBasics {
  return {
    name: p.name,
    venueKind: p.venue_kind,
    legalBasis: p.legal_basis,
    address: p.address,
    managerOrg: p.manager_org,
    websiteUrl: p.website_url,
    socialUrl: p.social_url,
  };
}

/** admin_update_venue 的回傳（成功畫面顯示伺服器實際存下來的內容） */
export interface UpdatedVenue extends VenueBasics {
  id: string;
  shortId: string | null;
  version: number;
  status: VenueStatus;
  districtName: string | null;
  verificationLevel: VerificationLevel;
  verifiedAt: string;
}

export class UpdatedVenueFormatError extends Error {
  constructor() {
    super('修改場地基本資料的回傳格式不對');
    this.name = 'UpdatedVenueFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;

export function parseUpdatedVenue(raw: unknown): UpdatedVenue {
  if (!raw || typeof raw !== 'object') throw new UpdatedVenueFormatError();
  const r = raw as Record<string, unknown>;
  const shortId = optText(r.short_id);
  const address = optText(r.address);
  const managerOrg = optText(r.manager_org);
  const websiteUrl = optText(r.website_url);
  const socialUrl = optText(r.social_url);
  const districtName = optText(r.district_name);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    !isVersion(r.version) ||
    typeof r.name !== 'string' ||
    r.name.length === 0 ||
    !isKey(VENUE_KINDS, r.venue_kind) ||
    !isKey(LEGAL_BASIS, r.legal_basis) ||
    address === undefined ||
    managerOrg === undefined ||
    websiteUrl === undefined ||
    socialUrl === undefined ||
    !isKey(VENUE_STATUS_LABELS, r.status) ||
    districtName === undefined ||
    !isKey(LEVELS, r.verification_level) ||
    typeof r.verified_at !== 'string' ||
    r.verified_at.length === 0
  ) {
    throw new UpdatedVenueFormatError();
  }
  return {
    id: r.id,
    shortId,
    version: r.version,
    name: r.name,
    venueKind: r.venue_kind,
    legalBasis: r.legal_basis,
    address,
    managerOrg,
    websiteUrl,
    socialUrl,
    status: r.status,
    districtName,
    verificationLevel: r.verification_level,
    verifiedAt: r.verified_at,
  };
}

/** 成功畫面的說明：改了哪些、大家看不看得到 */
export function updatedVenueOutcomeLines(before: VenueBasics, after: UpdatedVenue): string[] {
  const changed = changedVenueFields(before, after).map((k) => VENUE_BASICS_LABELS[k]);
  const lines = changed.length > 0 ? [`改了：${changed.join('、')}。`] : [];
  if (after.status === 'published') {
    lines.push('場地頁、地圖與搜尋會顯示新的內容。');
  } else if (after.status === 'draft') {
    lines.push(
      canPublish(after.legalBasis)
        ? '這個場地還是草稿，只有管理員看得到；資料齊了就在場地管理頁按「發佈這個場地」。'
        : '這個場地還是草稿，只有管理員看得到；合法性查證後才能發佈。',
    );
  } else {
    lines.push(`這個場地目前是「${VENUE_STATUS_LABELS[after.status]}」，場地頁會顯示新的內容。`);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 發佈／改回草稿
// ---------------------------------------------------------------------------

export type ToggleableStatus = 'draft' | 'published';

export interface SetVenueStatusRequest {
  venueId: string;
  /** 管理頁讀到的場地版本號 */
  version: number;
  status: ToggleableStatus;
}

/** 場地管理頁底下的按鈕：可以發佈、可以改回草稿，或為什麼不行 */
export type VenueStatusAction =
  | { kind: 'publish'; request: SetVenueStatusRequest }
  | { kind: 'unpublish'; request: SetVenueStatusRequest }
  | { kind: 'blocked'; reason: string };

export function venueStatusAction(v: Pick<VenueDetail, 'id' | 'version' | 'status' | 'legalBasis'>): VenueStatusAction {
  switch (v.status) {
    case 'draft':
      return canPublish(v.legalBasis)
        ? { kind: 'publish', request: { venueId: v.id, version: v.version, status: 'published' } }
        : { kind: 'blocked', reason: '合法性還沒查證，不能發佈：先按上面的「修改基本資料」選合法性依據。' };
    case 'published':
      return { kind: 'unpublish', request: { venueId: v.id, version: v.version, status: 'draft' } };
    case 'merged':
      return { kind: 'blocked', reason: '這個場地已經合併到別的場地，不能發佈或改回草稿。' };
    default:
      return {
        kind: 'blocked',
        reason: `這個場地目前是「${VENUE_STATUS_LABELS[v.status]}」，不能在這裡發佈或改回草稿（要恢復營業請找 Claude）。`,
      };
  }
}

/** 按下去之前的確認對話框（發佈與改回草稿都會改變攤販看不看得到） */
export interface StatusConfirmCopy {
  title: string;
  message: string;
  confirmLabel: string;
  /** 改回草稿：iOS 用紅字按鈕（會讓攤販看不到） */
  destructive: boolean;
}

export function statusConfirmCopy(kind: 'publish' | 'unpublish', venueName: string): StatusConfirmCopy {
  return kind === 'publish'
    ? {
        title: '發佈這個場地？',
        message: `發佈後所有人都看得到「${venueName}」：地圖、搜尋與場地頁都會出現。`,
        confirmLabel: '發佈',
        destructive: false,
      }
    : {
        title: '改回草稿？',
        message: `改回草稿後只有管理員看得到「${venueName}」：地圖、搜尋與場地頁都不會再出現。`,
        confirmLabel: '改回草稿',
        destructive: true,
      };
}

/** admin_set_venue_status 的回傳 */
export interface VenueStatusResult {
  id: string;
  shortId: string | null;
  name: string;
  version: number;
  status: ToggleableStatus;
}

export class VenueStatusFormatError extends Error {
  constructor() {
    super('發佈／改回草稿的回傳格式不對');
    this.name = 'VenueStatusFormatError';
  }
}

export function parseVenueStatusResult(raw: unknown): VenueStatusResult {
  if (!raw || typeof raw !== 'object') throw new VenueStatusFormatError();
  const r = raw as Record<string, unknown>;
  const shortId = optText(r.short_id);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    typeof r.name !== 'string' ||
    r.name.length === 0 ||
    !isVersion(r.version) ||
    (r.status !== 'draft' && r.status !== 'published')
  ) {
    throw new VenueStatusFormatError();
  }
  return { id: r.id, shortId, name: r.name, version: r.version, status: r.status };
}

/** 改好之後管理頁上的一句話 */
export function venueStatusDoneText(r: VenueStatusResult): string {
  return r.status === 'published'
    ? `已發佈「${r.name}」：所有人都看得到了。`
    : `已改回草稿：「${r.name}」現在只有管理員看得到。`;
}
