/**
 * App「下架」（APP_SPEC §4.10 第 5 項）：暫停營業／已歇業／恢復營業與刪除建錯的場地——能選哪些、檢查規則、
 * 確認對話框文字、送出內容與回傳解析（純函式）。
 *
 * 規則與伺服器 public.admin_set_venue_operating_status、public.admin_delete_venue（migration 20261203000012）相同：
 * 先在手機上擋，讓創辦人當場看到哪裡要補；伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 能選什麼看「打開畫面時」的狀態（takedownChoices）：
 *   營業中 → 暫停營業／已歇業／刪除；暫停營業 → 恢復營業／已歇業／刪除；已歇業 → 恢復營業／暫停營業／刪除；
 *   草稿 → 只能刪除（草稿改成暫停營業會變成公開，等於繞過「合法性查證後才能發佈」；要公開請發佈）；
 *   已合併 → 都不行。合法性還沒查證的不給恢復營業（恢復後會出現在地圖與搜尋，規則同發佈），寫原因與下一步。
 *   不預選：三種狀態的後果差很多（暫停＝之後會再開、歇業＝不會再開、刪除＝當作沒建過），一定要自己選。
 * - 暫停營業、已歇業、恢復營業是現場的事實（攤販看到「暫停營業」就不會去），所以和「修改基本資料」一樣要選
 *   怎麼確認的、官方公告要附網址（checkConfirmMethod 同一套）；伺服器依確認方式建來源，確認時間＝現在，
 *   場地頁寫得出「某天確認暫停營業」。
 * - 刪除是更正我們自己的資料（重複建立、資料建錯、不符合收錄條件），不是歇業：不選確認方式，要寫原因
 *   （去頭尾空白後 1–200 字，字數用 Unicode 字元算，與伺服器 private.trim_ws＋char_length 相同）。
 *   原因只有管理員看得到（deleted_reason 是內部欄位）。App 裡不能復原，刪錯了請 Claude 把 deleted_at 清掉。
 * - 送出的版本號是「打開畫面時」讀到的：別人先改過、剛剛其實已經改好（連按兩次），伺服器都會擋下（PT409）。
 * - 按下去之前一定再確認一次（takedownConfirmCopy；恢復營業以外都是破壞性樣式），刪除的確認對話框把原因也念一次。
 */
import { canPublish, charCount, type ConfirmMethod } from '@/lib/adminVenue';
import { updatedVenueTrustLine } from '@/lib/adminVenueEdit';
import { venueLineText } from '@/lib/adminVenueLocation';
import { checkConfirmMethod } from '@/lib/sessionInput';
import type { LegalBasis, VenueStatus, VerificationLevel } from '@/types/domain';

/** 「下架」能設定的營業狀態（草稿、已合併不在這裡） */
export type OperatingStatus = 'published' | 'temporarily_closed' | 'permanently_closed';
export type TakedownAction = 'pause' | 'close' | 'reopen' | 'delete';

/** 刪除原因的字數上限（與伺服器 admin_delete_venue 相同） */
export const TAKEDOWN_REASON_MAX = 200;

const ACTION_STATUS: Readonly<Record<Exclude<TakedownAction, 'delete'>, OperatingStatus>> = {
  pause: 'temporarily_closed',
  close: 'permanently_closed',
  reopen: 'published',
};

export interface TakedownOption {
  value: TakedownAction;
  label: string;
  /** 選了之後顯示在選項底下（也給 VoiceOver 當提示） */
  hint: string;
}

const OPTION: Readonly<Record<TakedownAction, TakedownOption>> = {
  pause: { value: 'pause', label: '暫停營業', hint: '整修、休市、主辦單位公告暫停，之後會再開。' },
  close: { value: 'close', label: '已歇業', hint: '確定不會再開了；資料保留作歷史參考。' },
  reopen: { value: 'reopen', label: '恢復營業', hint: '重新開始營業，重新出現在地圖、搜尋與找攤位。' },
  delete: {
    value: 'delete',
    label: '刪除（建錯了）',
    hint: '重複建立、資料建錯、不符合收錄條件才用；真的關了請選「已歇業」。',
  },
};

export interface TakedownChoices {
  options: readonly TakedownOption[];
  /** 少了哪個選項（或什麼都不能做）的原因與下一步 */
  note: string | null;
}

type TakedownVenue = { status: VenueStatus; legalBasis: LegalBasis };

const REOPEN_BLOCKED_NOTE =
  '合法性還沒查證，不能恢復營業（恢復後會出現在地圖與搜尋）：先回場地管理頁按「修改基本資料」選合法性依據。';

/** 這個場地現在能做哪些事（依打開畫面時的狀態；與伺服器的條件相同） */
export function takedownChoices(v: TakedownVenue): TakedownChoices {
  const reopen = canPublish(v.legalBasis);
  switch (v.status) {
    case 'published':
      return { options: [OPTION.pause, OPTION.close, OPTION.delete], note: null };
    case 'temporarily_closed':
      return reopen
        ? { options: [OPTION.reopen, OPTION.close, OPTION.delete], note: null }
        : { options: [OPTION.close, OPTION.delete], note: REOPEN_BLOCKED_NOTE };
    case 'permanently_closed':
      return reopen
        ? { options: [OPTION.reopen, OPTION.pause, OPTION.delete], note: null }
        : { options: [OPTION.pause, OPTION.delete], note: REOPEN_BLOCKED_NOTE };
    case 'draft':
      return {
        options: [OPTION.delete],
        note: '草稿還沒公開，不用暫停營業或歇業；要公開請回場地管理頁按「發佈這個場地」。',
      };
    default:
      return { options: [], note: '這個場地已經合併到別的場地，不能下架或刪除（要處理請找 Claude）。' };
  }
}

/** 場地管理頁「公開狀態」卡片上的入口按鈕文字；不能用時是 null */
export function takedownEntryLabel(status: VenueStatus): string | null {
  switch (status) {
    case 'published':
      return '下架（暫停營業、歇業或刪除）';
    case 'temporarily_closed':
      return '恢復營業、改成歇業或刪除';
    case 'permanently_closed':
      return '恢復營業、改成暫停或刪除';
    case 'draft':
      return '刪除（建錯了）';
    default:
      return null;
  }
}

export type VenueVisibilityKind = 'listed' | 'paused' | 'closed' | 'hidden';

/**
 * 場地管理頁「公開狀態」卡片的說明：誰看得到、從哪裡看得到。
 * 暫停營業、已歇業不是「所有人都看得到」也不是「只有管理員看得到」：地圖與搜尋不列，但收藏與舊連結打得開。
 */
export function venueVisibility(status: VenueStatus): { kind: VenueVisibilityKind; text: string } {
  switch (status) {
    case 'published':
      return { kind: 'listed', text: '所有人都看得到這個場地。' };
    case 'temporarily_closed':
      return {
        kind: 'paused',
        text: '暫停營業中：地圖與搜尋不會列出；從收藏或舊連結打開，會看到「暫停營業」。',
      };
    case 'permanently_closed':
      return {
        kind: 'closed',
        text: '已歇業：地圖與搜尋不會列出；從收藏或舊連結打開，會看到「已歇業」，資料保留作歷史參考。',
      };
    case 'draft':
      return { kind: 'hidden', text: '這是草稿，只有管理員看得到。' };
    default:
      return { kind: 'hidden', text: '已經合併到別的場地：地圖與搜尋不會列出這一筆。' };
  }
}

/** 畫面標題：草稿只能刪除、暫停或歇業的主要是恢復營業，標題跟著講實際能做的事 */
export function takedownScreenTitle(status: VenueStatus): string {
  switch (status) {
    case 'draft':
      return '刪除場地';
    case 'temporarily_closed':
    case 'permanently_closed':
      return '營業狀態';
    default:
      return '下架';
  }
}

/** 選了之後「會發生什麼」（成功畫面也用同一份，說法不分前後） */
export function takedownEffects(action: TakedownAction): readonly string[] {
  switch (action) {
    case 'pause':
      return [
        '地圖、搜尋、找攤位和各區的場地數都不會列出這個場地。',
        '從收藏或舊連結打開，場地頁最上面寫「暫停營業」，不標「營業中」。',
        '營業時段、攤位費、招商都保留；恢復營業後照常顯示。',
      ];
    case 'close':
      return [
        '地圖、搜尋、找攤位和各區的場地數都不會列出這個場地。',
        '從收藏或舊連結打開，場地頁最上面寫「已歇業」，招商不顯示「前往報名頁面」。',
        '資料保留作歷史參考；之後發現只是暫停，也可以在這裡改。',
      ];
    case 'reopen':
      return [
        '重新出現在地圖、搜尋、找攤位和各區的場地數。',
        '場地頁拿掉「暫停營業」「已歇業」的標示。',
        '營業時段、攤位費、招商照舊顯示；有變動請另外更新。',
      ];
    default:
      return [
        '所有人都看不到這個場地：地圖、搜尋、場地頁都沒有，收藏的人會看到「已下架」。',
        '營業時段、攤位費、招商跟著看不到。',
        'App 裡不能復原；刪錯了請找 Claude。',
      ];
  }
}

/** 送出按鈕的文字（還沒選不顯示按鈕） */
export function takedownSubmitLabel(action: TakedownAction): string {
  switch (action) {
    case 'pause':
      return '暫停營業';
    case 'close':
      return '改成已歇業';
    case 'reopen':
      return '恢復營業';
    default:
      return '刪除這個場地';
  }
}

export interface TakedownForm {
  action: TakedownAction | null;
  method: ConfirmMethod | null;
  evidenceUrl: string;
  reason: string;
}

export function emptyTakedownForm(): TakedownForm {
  return { action: null, method: null, evidenceUrl: '', reason: '' };
}

export type TakedownField = 'action' | 'method' | 'evidenceUrl' | 'reason';
export type TakedownErrors = Partial<Record<TakedownField, string>>;

export interface SetOperatingStatusRequest {
  venueId: string;
  /** 打開畫面時讀到的場地版本號 */
  version: number;
  status: OperatingStatus;
  method: ConfirmMethod;
  /** 只有官方公告送網址（切換確認方式後藏起來的欄位不送） */
  evidenceUrl: string | null;
}

export interface DeleteVenueRequest {
  venueId: string;
  version: number;
  /** 去頭尾空白後的原因 */
  reason: string;
}

export type TakedownSubmit =
  | { kind: 'status'; request: SetOperatingStatusRequest }
  | { kind: 'delete'; request: DeleteVenueRequest };

export type TakedownValidation = { ok: true; submit: TakedownSubmit } | { ok: false; errors: TakedownErrors };

export function validateTakedown(
  v: TakedownVenue & { id: string; version: number },
  form: TakedownForm,
): TakedownValidation {
  if (!form.action) return { ok: false, errors: { action: '請先選要做什麼。' } };
  // 選項是依打開畫面時的狀態算的；這裡再對一次，不送出伺服器一定會擋的組合
  if (!takedownChoices(v).options.some((o) => o.value === form.action)) {
    return { ok: false, errors: { action: '這個場地現在不能這樣改：請回場地管理頁重新整理後再試。' } };
  }
  if (form.action === 'delete') {
    const reason = form.reason.trim();
    if (!reason) return { ok: false, errors: { reason: '請寫刪除原因（例：重複建立、資料建錯）。' } };
    const n = charCount(reason);
    if (n > TAKEDOWN_REASON_MAX) {
      return { ok: false, errors: { reason: `刪除原因最多 ${TAKEDOWN_REASON_MAX} 字（現在 ${n} 字）。` } };
    }
    return { ok: true, submit: { kind: 'delete', request: { venueId: v.id, version: v.version, reason } } };
  }
  const confirm = checkConfirmMethod(form);
  if (!confirm.ok) return { ok: false, errors: confirm.errors };
  return {
    ok: true,
    submit: {
      kind: 'status',
      request: {
        venueId: v.id,
        version: v.version,
        status: ACTION_STATUS[form.action],
        method: confirm.method,
        evidenceUrl: confirm.evidenceUrl,
      },
    },
  };
}

/** 按下去之前的確認對話框（二次確認，APP_SPEC §4.10） */
export interface TakedownConfirmCopy {
  title: string;
  message: string;
  confirmLabel: string;
  /** iOS 用紅字按鈕：暫停、歇業、刪除都會讓攤販找不到這個場地 */
  destructive: boolean;
}

export function takedownConfirmCopy(submit: TakedownSubmit, venueName: string): TakedownConfirmCopy {
  if (submit.kind === 'delete') {
    return {
      title: '刪除這個場地？',
      message: `「${venueName}」會從 App 消失，所有人都看不到。App 裡不能復原，刪錯了要請 Claude 處理。\n\n原因：${submit.request.reason}`,
      confirmLabel: '刪除',
      destructive: true,
    };
  }
  switch (submit.request.status) {
    case 'temporarily_closed':
      return {
        title: '暫停營業？',
        message: `「${venueName}」會從地圖、搜尋與找攤位消失，場地頁標示「暫停營業」。之後可以在這裡恢復營業。`,
        confirmLabel: '暫停營業',
        destructive: true,
      };
    case 'permanently_closed':
      return {
        title: '改成已歇業？',
        message: `「${venueName}」會從地圖、搜尋與找攤位消失，場地頁標示「已歇業」、招商不能再按報名。資料保留作歷史參考。`,
        confirmLabel: '改成已歇業',
        destructive: true,
      };
    default:
      return {
        title: '恢復營業？',
        message: `「${venueName}」會重新出現在地圖、搜尋與找攤位。`,
        confirmLabel: '恢復營業',
        destructive: false,
      };
  }
}

// ---------------------------------------------------------------------------
// 回傳解析與成功畫面
// ---------------------------------------------------------------------------

/** admin_set_venue_operating_status 的回傳 */
export interface OperatingStatusResult {
  id: string;
  shortId: string | null;
  name: string;
  version: number;
  previousStatus: OperatingStatus;
  status: OperatingStatus;
  verificationLevel: VerificationLevel;
  /** 確認時間＝現在 */
  verifiedAt: string;
}

/** admin_delete_venue 的回傳 */
export interface DeletedVenue {
  id: string;
  shortId: string | null;
  name: string;
  previousStatus: Exclude<VenueStatus, 'merged'>;
  deletedAt: string;
  deletedReason: string;
}

export class TakedownResultFormatError extends Error {
  constructor() {
    super('下架的回傳格式不對');
    this.name = 'TakedownResultFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATING: Readonly<Record<OperatingStatus, true>> = {
  published: true,
  temporarily_closed: true,
  permanently_closed: true,
};
const DELETABLE: Readonly<Record<Exclude<VenueStatus, 'merged'>, true>> = { ...OPERATING, draft: true };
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

export function parseOperatingStatusResult(raw: unknown): OperatingStatusResult {
  if (!raw || typeof raw !== 'object') throw new TakedownResultFormatError();
  const r = raw as Record<string, unknown>;
  const shortId = optText(r.short_id);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    !isText(r.name) ||
    !isVersion(r.version) ||
    !isKey(OPERATING, r.previous_status) ||
    !isKey(OPERATING, r.status) ||
    !isKey(LEVELS, r.verification_level) ||
    !isText(r.verified_at)
  ) {
    throw new TakedownResultFormatError();
  }
  return {
    id: r.id,
    shortId,
    name: r.name,
    version: r.version,
    previousStatus: r.previous_status,
    status: r.status,
    verificationLevel: r.verification_level,
    verifiedAt: r.verified_at,
  };
}

export function parseDeletedVenue(raw: unknown): DeletedVenue {
  if (!raw || typeof raw !== 'object') throw new TakedownResultFormatError();
  const r = raw as Record<string, unknown>;
  const shortId = optText(r.short_id);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    !isText(r.name) ||
    !isKey(DELETABLE, r.previous_status) ||
    !isText(r.deleted_at) ||
    !isText(r.deleted_reason)
  ) {
    throw new TakedownResultFormatError();
  }
  return {
    id: r.id,
    shortId,
    name: r.name,
    previousStatus: r.previous_status,
    deletedAt: r.deleted_at,
    deletedReason: r.deleted_reason,
  };
}

/** 成功畫面的內容（伺服器實際存下來的，不是表單上打的） */
export interface TakedownDone {
  venueId: string;
  title: string;
  /** 「場地：東區夜市（代碼 V7K2Q9）」：含代碼，畫面用 CODE_TEXT 顯示（不把 x 畫成乘號） */
  venueLine: string;
  lines: readonly string[];
  /** 刪除了：回場地清單（場地管理頁已經打不開） */
  deleted: boolean;
}

const STATUS_DONE_TITLE: Readonly<Record<OperatingStatus, string>> = {
  published: '已恢復營業',
  temporarily_closed: '已暫停營業',
  permanently_closed: '已改成已歇業',
};
const STATUS_ACTION: Readonly<Record<OperatingStatus, Exclude<TakedownAction, 'delete'>>> = {
  published: 'reopen',
  temporarily_closed: 'pause',
  permanently_closed: 'close',
};

export function operatingStatusDone(r: OperatingStatusResult, now: Date): TakedownDone {
  return {
    venueId: r.id,
    title: STATUS_DONE_TITLE[r.status],
    venueLine: venueLineText(r.name, r.shortId),
    lines: [...takedownEffects(STATUS_ACTION[r.status]), updatedVenueTrustLine(r, 'verified', now)],
    deleted: false,
  };
}

export function deletedVenueDone(r: DeletedVenue): TakedownDone {
  return {
    venueId: r.id,
    title: '已刪除',
    venueLine: venueLineText(r.name, r.shortId),
    lines: [`原因：${r.deletedReason}`, ...takedownEffects('delete')],
    deleted: true,
  };
}
