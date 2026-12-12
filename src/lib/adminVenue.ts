/**
 * App「新增場地」表單：欄位、檢查規則、送出內容與回傳解析（純函式）。
 *
 * 規則與伺服器 public.admin_create_venue（migration 20261203000001）相同，先在手機上擋下，
 * 讓創辦人當場看到哪一欄要改；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 名稱 1–100 字、地址 ≤ 200 字、管理單位 ≤ 100 字：字數用 Unicode 字元算（與 Postgres char_length 相同；
 *   JS 的 length 會把 emoji 算成 2）
 * - 電話選填：管理或主辦單位的一支電話，規則與伺服器 private.parse_contact_phone 相同（src/lib/contactPhone.ts；
 *   migration 20261204000003），送出統一寫法
 * - 位置必填，且在臺灣範圍內；定位方式只有地圖選點（pin）與手機定位（gps）
 * - 確認方式必選（電話／現場／官方公告），官方公告要附 https:// 網址（不收帳號密碼、空白、控制字元）
 * - 合法性「未查證」也可以發佈（ADR-0021，migration 20261212000002）：收錄看的是有沒有管理或主辦單位
 *   （CLAUDE.md §8），合法性照證據標；場地頁標灰色「合法性未查證」，找攤位預設不列
 * - 可信度、驗證時間、來源、示意旗標不在表單裡：由伺服器依確認方式決定
 */
import { parseContactPhone } from '@/lib/contactPhone';
import { isInTaiwanBounds } from '@/lib/geo';
import { roundVenueCoord, type LngLat } from '@/lib/coordsInput';
import type { LegalBasis, VenueKind } from '@/types/domain';

export type ConfirmMethod = 'phone' | 'onsite' | 'official_notice';
export type NewVenueStatus = 'draft' | 'published';
export type PickedLocationMethod = 'pin' | 'gps';

export interface NewVenueForm {
  name: string;
  venueKind: VenueKind | null;
  legalBasis: LegalBasis;
  address: string;
  managerOrg: string;
  contactPhone: string;
  location: LngLat | null;
  locationMethod: PickedLocationMethod;
  method: ConfirmMethod | null;
  evidenceUrl: string;
  status: NewVenueStatus;
}

export const NEW_VENUE_LIMITS = { name: 100, address: 200, managerOrg: 100, url: 2048 } as const;

/** 確認方式的中文（畫面上的選項） */
export const CONFIRM_METHODS: readonly { value: ConfirmMethod; label: string; hint: string }[] = [
  { value: 'phone', label: '電話確認', hint: '打電話問過管理室或主辦單位' },
  { value: 'onsite', label: '現場確認', hint: '自己到現場看過' },
  { value: 'official_notice', label: '官方公告', hint: '主辦或管理單位的公告網頁（要附網址）' },
];

export function emptyNewVenueForm(): NewVenueForm {
  return {
    name: '',
    venueKind: null,
    legalBasis: 'unknown',
    address: '',
    managerOrg: '',
    contactPhone: '',
    location: null,
    locationMethod: 'pin',
    method: null,
    evidenceUrl: '',
    status: 'draft',
  };
}

export type NewVenueField =
  | 'name'
  | 'venueKind'
  | 'location'
  | 'address'
  | 'managerOrg'
  | 'contactPhone'
  | 'method'
  | 'evidenceUrl';

export interface CreateVenueRequest {
  venue: {
    name: string;
    venue_kind: VenueKind;
    legal_basis: LegalBasis;
    lng: number;
    lat: number;
    location_method: PickedLocationMethod;
    status: NewVenueStatus;
    address?: string;
    manager_org?: string;
    /** 統一寫法（04-2222-3333 轉 123）；沒填就不送 */
    contact_phone?: string;
  };
  method: ConfirmMethod;
  evidenceUrl: string | null;
}

export type NewVenueValidation =
  | { ok: true; request: CreateVenueRequest }
  | { ok: false; errors: Partial<Record<NewVenueField, string>> };

/** Unicode 字元數（與 Postgres char_length 相同） */
export function charCount(s: string): number {
  return Array.from(s).length;
}

/**
 * 新增、修改場地的合法性選項底下的說明。合法性未查證也可以發佈（ADR-0021）：收不收看有沒有管理或主辦單位，
 * 合法性照查到的證據選；說出未查證在攤販那邊看起來是什麼樣子，選的人才知道後果。
 */
export const LEGAL_BASIS_HINT =
  '只收錄有管理或主辦單位的地點。查到依據就選；還沒查到選「合法性未查證」：一樣可以發佈，場地頁會標「合法性未查證」，找攤位預設不列。';

function hasControlOrSpace(s: string): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c <= 0x20 || (c >= 0x7f && c <= 0x9f) || /\s/.test(ch)) return true;
  }
  return false;
}

const HTTPS_URL_RE = /^https:\/\/[a-z0-9][^/?#@\s]*([/?#]|$)/i;

/**
 * 公開網址（公告、報名頁）是否安全：https://、主機名稱以英數字開頭、沒有帳號密碼、沒有空白與控制字元、
 * 不超過 2048 字。與伺服器 private.create_staff_source、private.parse_recruitment_input 同一套規則。
 * 傳入前先去頭尾空白。
 */
export function isSafeHttpsUrl(url: string): boolean {
  return HTTPS_URL_RE.test(url) && !hasControlOrSpace(url) && charCount(url) <= NEW_VENUE_LIMITS.url;
}

/** 公告網址的錯誤訊息；沒問題回傳 null（與伺服器 private.create_staff_source 同一套規則） */
export function evidenceUrlError(raw: string): string | null {
  const url = raw.trim();
  if (!url) return '選「官方公告」時要附上公告網址。';
  if (!isSafeHttpsUrl(url)) {
    return '網址要以 https:// 開頭、不能有空白或帳號密碼（例：https://www.taichung.gov.tw/…）。';
  }
  return null;
}

export function validateNewVenue(form: NewVenueForm): NewVenueValidation {
  const errors: Partial<Record<NewVenueField, string>> = {};
  const name = form.name.trim();
  const address = form.address.trim();
  const managerOrg = form.managerOrg.trim();

  if (!name) errors.name = '請輸入場地名稱。';
  else if (charCount(name) > NEW_VENUE_LIMITS.name) errors.name = `名稱最多 ${NEW_VENUE_LIMITS.name} 個字。`;
  if (!form.venueKind) errors.venueKind = '請選場地類型。';
  if (charCount(address) > NEW_VENUE_LIMITS.address) errors.address = `地址最多 ${NEW_VENUE_LIMITS.address} 個字。`;
  if (charCount(managerOrg) > NEW_VENUE_LIMITS.managerOrg) {
    errors.managerOrg = `管理單位最多 ${NEW_VENUE_LIMITS.managerOrg} 個字。`;
  }
  const phone = parseContactPhone(form.contactPhone);
  if (phone.kind === 'invalid') errors.contactPhone = phone.message;

  const loc = form.location;
  if (!loc) errors.location = '請在地圖上點選位置，或按「用目前位置」「貼上座標」。';
  else if (!Number.isFinite(loc.lng) || !Number.isFinite(loc.lat) || !isInTaiwanBounds(loc.lng, loc.lat)) {
    errors.location = '位置不在臺灣範圍內，請重新選擇。';
  }

  if (!form.method) errors.method = '請選這筆資料是怎麼確認的。';
  else if (form.method === 'official_notice') {
    const urlError = evidenceUrlError(form.evidenceUrl);
    if (urlError) errors.evidenceUrl = urlError;
  }

  if (Object.keys(errors).length > 0 || !loc || !form.venueKind || !form.method) return { ok: false, errors };

  const venue: CreateVenueRequest['venue'] = {
    name,
    venue_kind: form.venueKind,
    legal_basis: form.legalBasis,
    lng: roundVenueCoord(loc.lng),
    lat: roundVenueCoord(loc.lat),
    location_method: form.locationMethod,
    status: form.status,
  };
  if (address) venue.address = address;
  if (managerOrg) venue.manager_org = managerOrg;
  if (phone.kind === 'ok') venue.contact_phone = phone.phone.text;
  return {
    ok: true,
    request: {
      venue,
      method: form.method,
      // 只有官方公告送網址：切換確認方式後藏起來的欄位不會被偷偷送出
      evidenceUrl: form.method === 'official_notice' ? form.evidenceUrl.trim() : null,
    },
  };
}

/** admin_create_venue 的回傳 */
export interface CreatedVenue {
  id: string;
  shortId: string;
  name: string;
  status: NewVenueStatus;
  districtCode: string | null;
  districtName: string | null;
  /** 座標落在行政區界外（500 公尺內），系統先歸到最近的區，要人確認 */
  needsReview: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class CreatedVenueFormatError extends Error {
  constructor() {
    super('新增場地的回傳格式不對');
    this.name = 'CreatedVenueFormatError';
  }
}

export function parseCreatedVenue(raw: unknown): CreatedVenue {
  if (!raw || typeof raw !== 'object') throw new CreatedVenueFormatError();
  const r = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : null);
  const id = str(r.id);
  const shortId = str(r.short_id);
  const name = str(r.name);
  const status = r.status;
  if (!id || !UUID_RE.test(id) || !shortId || !name || (status !== 'draft' && status !== 'published')) {
    throw new CreatedVenueFormatError();
  }
  if (typeof r.needs_review !== 'boolean') throw new CreatedVenueFormatError();
  return {
    id,
    shortId,
    name,
    status,
    districtCode: str(r.district_code),
    districtName: str(r.district_name),
    needsReview: r.needs_review,
  };
}
