/**
 * App「修改基本資料」與「發佈／改回草稿」：表單帶入、檢查規則、送出內容與回傳解析（純函式）。
 *
 * 規則與伺服器 public.admin_update_venue、public.admin_set_venue_status（migration 20261203000010）相同：
 * 先在手機上擋，讓創辦人當場看到哪一欄要改；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 八個欄位整份送（名稱、類型、合法性、地址、管理單位、電話、官方網站、社群專頁），空白的送 null（＝清空）：
 *   伺服器分得出「沒送」與「清空」，少送七個必填鍵中的一個會被擋（PT400），不會悄悄保留舊值。
 *   電話是 20261204000003 才加的選填鍵（舊版 App 沒送＝不改電話）；新版 App 一律送。
 *   位置、行政區、狀態不在表單裡：位置在「改位置」（src/lib/adminVenueLocation.ts）；發佈／改回草稿在場地管理頁。
 * - 名稱 1–100 字、地址 ≤ 200、管理單位 ≤ 100（與新增場地相同，字數用 Unicode 字元算）；
 *   文字去頭尾空白（JS 的 trim 與伺服器 private.trim_ws 是同一組字元，含全形空白）。
 * - 官方網站、社群專頁：isSafeHttpsUrl（https://、主機名稱英數字開頭、沒有帳號密碼、沒有空白與控制字元、
 *   ≤ 2048 字），與伺服器 private.is_safe_https_url 同一套；場地頁會直接開這個網址，所以比資料表的 CHECK 嚴格。
 * - 電話：管理或主辦單位的一支電話（src/lib/contactPhone.ts，與伺服器 private.parse_contact_phone 同一套），
 *   送統一寫法。比較「有沒有改」用 contactPhoneKey：0422223333 與 04-2222-3333 是同一支。
 *   20261204000003 之前存的看不懂的舊值：帶進表單會在按送出時標紅，要改成看得懂的或清空才能存。
 * - 已公開（已發佈、暫停營業、已歇業）的場地不能把合法性從已查證改回未查證：「找攤位」預設排除未查證的
 *   場地，公開中的場地不能用這個方法悄悄消失；已發佈的要先改回草稿。匯入時本來就未查證的公開場地維持未查證
 *   可以存（不會因此連地址都改不了）。
 * - 內容跟原本一模一樣：擋下，請人改用「確認資料仍正確」（不然只是白白換掉來源與確認時間）；舊資料頭尾空白
 *   不算差別。
 * - 確認方式必選，官方公告要附網址（checkConfirmMethod，與新增、修改營業時段同一套）。
 * - 送出的版本號是「打開表單時」讀到的：別人先改過、剛剛其實已經改好、或剛按過「確認資料仍正確」，伺服器都會
 *   擋下（PT409），不會蓋掉較新的內容。
 * - 發佈／改回草稿只在這兩個狀態之間切換；發佈要合法性已查證。暫停營業、已歇業、恢復營業與刪除在「下架」畫面
 *   （src/lib/adminTakedown.ts），這裡只說去哪裡按。上層場地沒公開、還有公開的下層或合併到它的場地，
 *   由伺服器擋（App 不知道上下層關係，直接顯示伺服器寫好的中文訊息，裡面有那個場地的名稱與代碼）。
 *
 * 「只改錯字（不算重新確認）」（public.admin_fix_venue_typo，migration 20261203000011）：APP_SPEC §5.3
 * 「只有『仍正確』或附來源的實質變更會更新 verified_at；改錯字不會」。修改前一定要先選怎麼改（不預選）：
 * - 查證後修改：上面那一套（七個欄位、確認方式必選、確認時間換成現在）。
 * - 只改錯字：只送名稱、地址、管理單位三個鍵；來源、可信度、確認時間維持原本的。地址、管理單位原本有的不能清空、
 *   原本沒有的不能填上（多一項或少一項資料是資料有變，不是錯字）；類型、合法性、電話、網址不能改
 *   （電話打錯一碼就是撥到別人，要查證過才改）。
 *   切換修改方式不清掉已經打的字：在「查證後修改」改過類型、網址等，切到「只改錯字」會立即列出來（typoConflicts），
 *   由人選擇改回原本的或改選「查證後修改」——那些格子在只改錯字看不到，不能悄悄丟掉，也不能悄悄送出。
 * - 錯字由管理員判斷（伺服器與 App 都不用編輯距離之類的規則假裝分得出「市埸→市場」與「第五→第六」）。
 */
import { CREDIBILITY, LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import { NEW_VENUE_LIMITS, canPublish, charCount, isSafeHttpsUrl, type ConfirmMethod } from '@/lib/adminVenue';
import { parseContactPhone } from '@/lib/contactPhone';
import { contactPhoneKey } from '@/lib/contactPhoneAdmin';
import { VENUE_STATUS_LABELS } from '@/lib/adminVenueList';
import { credibilityLabel, formatVerifiedAgo } from '@/lib/freshness';
import { checkConfirmMethod } from '@/lib/sessionInput';
import type { LegalBasis, VenueDetail, VenueKind, VenueStatus, VerificationLevel } from '@/types/domain';

/** 「修改基本資料」的八個欄位（場地詳細資料與 admin_update_venue 的回傳都有） */
export interface VenueBasics {
  name: string;
  venueKind: VenueKind;
  legalBasis: LegalBasis;
  address: string | null;
  managerOrg: string | null;
  contactPhone: string | null;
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
  contactPhone: string;
  websiteUrl: string;
  socialUrl: string;
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

/** mode：還沒選修改方式，或只改錯字存不了的修改（typoConflicts） */
export type EditVenueField =
  | 'mode'
  | 'name'
  | 'legalBasis'
  | 'address'
  | 'managerOrg'
  | 'contactPhone'
  | 'websiteUrl'
  | 'socialUrl'
  | 'method'
  | 'evidenceUrl'
  | 'content';
export type EditVenueErrors = Partial<Record<EditVenueField, string>>;

/** 送給 admin_update_venue 的 p_venue：八個鍵都送，沒有的送 null（contact_phone 伺服器是選填，新版 App 一律送） */
export interface UpdateVenuePayload {
  name: string;
  venue_kind: VenueKind;
  legal_basis: LegalBasis;
  address: string | null;
  manager_org: string | null;
  /** 統一寫法（04-2222-3333 轉 123）；null＝沒有電話（清空） */
  contact_phone: string | null;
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
  contactPhone: '電話',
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
    contactPhone: clean(v.contactPhone) ?? '',
    websiteUrl: clean(v.websiteUrl) ?? '',
    socialUrl: clean(v.socialUrl) ?? '',
    method: null,
    evidenceUrl: '',
  };
}

/**
 * 兩份基本資料哪些欄位不同（去頭尾空白後比；空字串與 null 一樣），依表單順序。
 * 電話比是不是同一支（contactPhoneKey：寫法不同的同一支不算改），與伺服器相同。
 */
export function changedVenueFields(before: VenueBasics, after: VenueBasics): (keyof VenueBasics)[] {
  return BASICS_KEYS.filter((k) =>
    k === 'contactPhone'
      ? contactPhoneKey(before.contactPhone) !== contactPhoneKey(after.contactPhone)
      : clean(before[k]) !== clean(after[k]),
  );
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
  const phone = parseContactPhone(form.contactPhone);
  const payload: UpdateVenuePayload = {
    name: name ?? '',
    venue_kind: form.venueKind,
    legal_basis: form.legalBasis,
    address: clean(form.address),
    manager_org: clean(form.managerOrg),
    contact_phone: phone.kind === 'ok' ? phone.phone.text : null,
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
  if (phone.kind === 'invalid') errors.contactPhone = phone.message;
  const web = venueUrlError('websiteUrl', form.websiteUrl);
  if (web) errors.websiteUrl = web;
  const social = venueUrlError('socialUrl', form.socialUrl);
  if (social) errors.socialUrl = social;
  // 電話看不懂時 payload 的電話是 null，不能拿來判斷「內容一樣」（會把「改成看不懂的」當成「清空」）
  if (name && phone.kind !== 'invalid' && changedVenueFields(original, payloadToBasics(payload)).length === 0) {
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
    contactPhone: p.contact_phone,
    websiteUrl: p.website_url,
    socialUrl: p.social_url,
  };
}

// ---------------------------------------------------------------------------
// 怎麼改：查證後修改／只改錯字
// ---------------------------------------------------------------------------

/**
 * 修改方式。一定要選、不預選（同修改攤位費、營業時段）：選錯了紀錄就不對——打錯字選了「查證後修改」，
 * 沒有重新確認的資料會看起來比較新；查證後的新內容選了「只改錯字」，新內容就沒有來源。
 */
export type VenueEditMode = 'verified' | 'typo';

export const VENUE_EDIT_MODE_OPTIONS: readonly { value: VenueEditMode; label: string; hint: string }[] = [
  {
    value: 'verified',
    label: '查證後修改',
    hint: '打電話、到現場或看了公告，內容要換（含類型、合法性、電話、網址）：要選怎麼確認的，確認時間換成現在',
  },
  {
    value: 'typo',
    label: '只改錯字',
    hint: '名稱、地址、管理單位打錯字：不算重新確認，來源與確認時間維持原本的',
  },
];

/** 送給 admin_fix_venue_typo 的 p_venue：剛好三個鍵，沒有的送 null */
export interface FixVenueTypoPayload {
  name: string;
  address: string | null;
  manager_org: string | null;
}

export interface FixVenueTypoRequest {
  venueId: string;
  /** 打開表單時讀到的場地版本號 */
  version: number;
  venue: FixVenueTypoPayload;
}

export type FixVenueTypoValidation = { ok: true; request: FixVenueTypoRequest } | { ok: false; errors: EditVenueErrors };

/** 只改錯字存不了、表單上卻改過的欄位（地址、管理單位只算「原本沒有、卻填上」） */
export type TypoConflict =
  | 'venueKind'
  | 'legalBasis'
  | 'address'
  | 'managerOrg'
  | 'contactPhone'
  | 'websiteUrl'
  | 'socialUrl';

const TYPO_CONFLICT_LABELS: Readonly<Record<TypoConflict, string>> = {
  venueKind: '場地類型',
  legalBasis: '合法性',
  address: '新增地址',
  managerOrg: '新增管理單位',
  contactPhone: '電話',
  websiteUrl: '官方網站',
  socialUrl: '社群專頁',
};

/**
 * 只改錯字看得到哪幾格：名稱一定有；地址、管理單位原本有才顯示（只能改字，不能新增；
 * 匯入的舊資料只有空白的算沒有，與伺服器相同）。
 */
export function typoEditableFields(original: Pick<VenueBasics, 'address' | 'managerOrg'>): {
  address: boolean;
  managerOrg: boolean;
} {
  return { address: clean(original.address) !== null, managerOrg: clean(original.managerOrg) !== null };
}

/** 「只改錯字」那一段底下的說明：能改什麼、其他的要選哪一個 */
export function typoModeNote(original: Pick<VenueBasics, 'address' | 'managerOrg'>): string {
  const shown = typoEditableFields(original);
  const missing = [shown.address ? null : '地址', shown.managerOrg ? null : '管理單位'].filter(
    (s): s is string => s !== null,
  );
  const base = '只能改字，不能新增或清空；類型、合法性、電話、網址要改，請改選「查證後修改」。';
  return missing.length > 0 ? `${base}原本沒有${missing.join('、')}，要補上也請改選「查證後修改」。` : base;
}

/**
 * 只改錯字存不了、但表單上改過的欄位，依表單順序：類型、合法性、原本沒有卻填上的地址與管理單位、電話、網址。
 * 電話比是不是同一支（只換寫法不算改）。
 * 只會出現在「先在查證後修改改了，再切到只改錯字」：這些格子在只改錯字看不到，所以要列出來讓人決定。
 * 原本有、被清空的地址與管理單位不算在這裡：那兩格在只改錯字也看得到，錯誤直接標在格子上。
 */
export function typoConflicts(original: VenueBasics, form: EditVenueForm): TypoConflict[] {
  const out: TypoConflict[] = [];
  if (form.venueKind !== original.venueKind) out.push('venueKind');
  if (form.legalBasis !== original.legalBasis) out.push('legalBasis');
  if (clean(original.address) === null && clean(form.address) !== null) out.push('address');
  if (clean(original.managerOrg) === null && clean(form.managerOrg) !== null) out.push('managerOrg');
  if (contactPhoneKey(form.contactPhone) !== contactPhoneKey(original.contactPhone)) out.push('contactPhone');
  if (clean(form.websiteUrl) !== clean(original.websiteUrl)) out.push('websiteUrl');
  if (clean(form.socialUrl) !== clean(original.socialUrl)) out.push('socialUrl');
  return out;
}

export function typoConflictMessage(conflicts: readonly TypoConflict[]): string {
  const list = conflicts.map((k) => TYPO_CONFLICT_LABELS[k]).join('、');
  return `只改錯字存不了剛剛的修改：${list}。要保留就改選「查證後修改」；不要的話按「改回原本的」。`;
}

/** 「改回原本的」：只把列出來的欄位換回打開時的內容（格子上看得到的錯字修改不動） */
export function typoRevertPatch(original: VenueBasics, conflicts: readonly TypoConflict[]): Partial<EditVenueForm> {
  const back = venueToEditForm(original);
  return Object.fromEntries(conflicts.map((k) => [k, back[k]])) as Partial<EditVenueForm>;
}

/**
 * 「只改錯字」的檢查（與伺服器 admin_fix_venue_typo 相同）：名稱 1–100 字；地址 ≤ 200、管理單位 ≤ 100；
 * 原本有的地址、管理單位不能清空（標在格子上）；類型、合法性、電話、網址、原本沒有的地址與管理單位不能改（typoConflicts）；
 * 三格都和原本一樣擋下（頭尾空白不算差別）。不用選確認方式：表單上的確認方式與公告網址不送。
 */
export function validateFixVenueTypo(original: EditableVenue, form: EditVenueForm): FixVenueTypoValidation {
  const errors: EditVenueErrors = {};
  const name = clean(form.name);
  const address = clean(form.address);
  const managerOrg = clean(form.managerOrg);
  const shown = typoEditableFields(original);

  if (!name) errors.name = '請輸入場地名稱。';
  else if (charCount(name) > NEW_VENUE_LIMITS.name) errors.name = `名稱最多 ${NEW_VENUE_LIMITS.name} 個字。`;
  if (shown.address) {
    if (!address) errors.address = '只改錯字不能清空地址；要拿掉地址，請改選「查證後修改」。';
    else if (charCount(address) > NEW_VENUE_LIMITS.address) errors.address = `地址最多 ${NEW_VENUE_LIMITS.address} 個字。`;
  }
  if (shown.managerOrg) {
    if (!managerOrg) errors.managerOrg = '只改錯字不能清空管理單位；要拿掉管理單位，請改選「查證後修改」。';
    else if (charCount(managerOrg) > NEW_VENUE_LIMITS.managerOrg) {
      errors.managerOrg = `管理單位最多 ${NEW_VENUE_LIMITS.managerOrg} 個字。`;
    }
  }
  const conflicts = typoConflicts(original, form);
  if (conflicts.length > 0) {
    errors.mode = typoConflictMessage(conflicts);
  } else if (
    name &&
    name === clean(original.name) &&
    address === clean(original.address) &&
    managerOrg === clean(original.managerOrg)
  ) {
    errors.content = '名稱、地址、管理單位都和原本一樣，沒有要改的錯字。';
  }

  if (!name || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: {
      venueId: original.id,
      version: original.version,
      venue: { name, address, manager_org: managerOrg },
    },
  };
}

export type VenueEditSubmit =
  | { mode: 'verified'; request: UpdateVenueRequest }
  | { mode: 'typo'; request: FixVenueTypoRequest };

export type VenueEditValidation = { ok: true; submit: VenueEditSubmit } | { ok: false; errors: EditVenueErrors };

/** 依修改方式檢查。還沒選不能送（畫面在選之前不顯示欄位與送出按鈕，這裡再擋一次） */
export function validateVenueEdit(
  original: EditableVenue,
  form: EditVenueForm,
  mode: VenueEditMode | null,
): VenueEditValidation {
  if (mode === null) return { ok: false, errors: { mode: '請先選怎麼改：查證後修改，還是只改錯字。' } };
  if (mode === 'typo') {
    const r = validateFixVenueTypo(original, form);
    return r.ok ? { ok: true, submit: { mode, request: r.request } } : r;
  }
  const r = validateEditVenue(original, form);
  return r.ok ? { ok: true, submit: { mode, request: r.request } } : r;
}

/** admin_update_venue／admin_fix_venue_typo 的回傳（成功畫面顯示伺服器實際存下來的內容） */
export interface UpdatedVenue extends VenueBasics {
  id: string;
  shortId: string | null;
  version: number;
  status: VenueStatus;
  districtName: string | null;
  verificationLevel: VerificationLevel;
  /** 查證後修改＝現在；只改錯字＝原本的（匯入後沒確認過的舊資料是 null） */
  verifiedAt: string | null;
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

/** admin_update_venue 的回傳：確認時間一定是現在（沒有就是格式不對） */
export function parseUpdatedVenue(raw: unknown): UpdatedVenue {
  return parseVenueResult(raw, 'verified');
}

/** admin_fix_venue_typo 的回傳：確認時間是原本的，匯入後沒確認過的舊資料是 null */
export function parseFixedVenueTypo(raw: unknown): UpdatedVenue {
  return parseVenueResult(raw, 'typo');
}

function parseVenueResult(raw: unknown, mode: VenueEditMode): UpdatedVenue {
  if (!raw || typeof raw !== 'object') throw new UpdatedVenueFormatError();
  const r = raw as Record<string, unknown>;
  const shortId = optText(r.short_id);
  const address = optText(r.address);
  const managerOrg = optText(r.manager_org);
  const contactPhone = optText(r.contact_phone);
  const websiteUrl = optText(r.website_url);
  const socialUrl = optText(r.social_url);
  const districtName = optText(r.district_name);
  const verifiedAt = optText(r.verified_at);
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
    contactPhone === undefined ||
    websiteUrl === undefined ||
    socialUrl === undefined ||
    !isKey(VENUE_STATUS_LABELS, r.status) ||
    districtName === undefined ||
    !isKey(LEVELS, r.verification_level) ||
    verifiedAt === undefined ||
    verifiedAt === '' ||
    (mode === 'verified' && verifiedAt === null)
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
    contactPhone,
    websiteUrl,
    socialUrl,
    status: r.status,
    districtName,
    verificationLevel: r.verification_level,
    verifiedAt,
  };
}

/**
 * 成功畫面最後一行：可信度與確認時間。查證後修改＝依確認方式、剛確認過；只改錯字＝都維持原本的，
 * 寫出上次確認是多久以前（沒確認過的舊資料寫「尚未確認」），不讓人以為改完錯字資料就變新了。
 */
export function updatedVenueTrustLine(
  v: Pick<UpdatedVenue, 'verificationLevel' | 'verifiedAt'>,
  mode: VenueEditMode,
  now: Date,
): string {
  if (mode === 'verified') {
    // 剛確認過＝fresh
    return `可信度：${CREDIBILITY[credibilityLabel(v.verificationLevel, 'fresh')].label}・確認時間是現在`;
  }
  return `不算重新確認：來源、可信度與確認時間都維持原本的（${formatVerifiedAgo(v.verifiedAt, now)}）`;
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

/** 估計的位置還沒確認時不能發佈（與伺服器 admin_set_venue_status 相同，migration 20261206000001） */
export const PUBLISH_BLOCKED_ESTIMATED =
  '位置是估計的，還沒確認，不能發佈：先在上面的「位置」用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」。';

/**
 * 能不能發佈／改回草稿。條件的順序與伺服器相同：合法性先擋，再擋估計的位置。
 * @param locationEstimated 位置是估計的、還沒確認（isEstimatedLocation；還沒讀到定位方式時傳 false，伺服器仍會擋）
 */
export function venueStatusAction(
  v: Pick<VenueDetail, 'id' | 'version' | 'status' | 'legalBasis'>,
  locationEstimated: boolean,
): VenueStatusAction {
  switch (v.status) {
    case 'draft':
      if (!canPublish(v.legalBasis)) {
        return { kind: 'blocked', reason: '合法性還沒查證，不能發佈：先按上面的「修改基本資料」選合法性依據。' };
      }
      if (locationEstimated) return { kind: 'blocked', reason: PUBLISH_BLOCKED_ESTIMATED };
      return { kind: 'publish', request: { venueId: v.id, version: v.version, status: 'published' } };
    case 'published':
      return { kind: 'unpublish', request: { venueId: v.id, version: v.version, status: 'draft' } };
    case 'merged':
      return { kind: 'blocked', reason: '這個場地已經合併到別的場地，不能發佈或改回草稿。' };
    default:
      return {
        kind: 'blocked',
        reason: `這個場地目前是「${VENUE_STATUS_LABELS[v.status]}」，不能在這裡發佈或改回草稿；要恢復營業、改營業狀態或刪除，請按最下面的按鈕。`,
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
