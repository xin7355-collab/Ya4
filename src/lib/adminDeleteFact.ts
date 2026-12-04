/**
 * App「刪除（建錯了）」——營業時段、攤位費方案、招商（APP_SPEC §4.10「刪除建錯的資料」）：要刪哪一筆、
 * 會發生什麼、原因檢查、確認對話框、送出內容與回傳解析（純函式）。
 *
 * 規則與伺服器 public.admin_delete_fact（migration 20261204000008）相同：先在手機上擋，讓創辦人當場看到哪裡要補；
 * 伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 刪除＝當作沒建過（建到別的場地、重複建立、根本沒有這個時段／方案／招商）；真的不開了、價錢真的改了、
 *   招商結束了，要用「修改／結束這個時段」「修改這個方案」「更新這筆」（留歷史）。畫面上把這兩種講清楚。
 * - 不選確認方式（刪除是更正我們自己的資料，不是新的事實），要寫原因：去頭尾空白後 1–200 字，字數用 Unicode
 *   字元算（與伺服器 private.trim_ws＋char_length 相同；JS 的 trim 與 trim_ws 是同一組空白字元）。
 *   原因只有管理員看得到（deleted_reason 是內部欄位）。App 裡不能復原，刪錯了請 Claude 把 deleted_at 清掉。
 * - 送出的版本號是「打開畫面時」讀到的：別人先改過（例：剛按過確認仍正確），伺服器擋下（PT409）；
 *   連按兩次，第二次那一筆已經刪掉，伺服器回「找不到」（PT404）。
 * - 前後接著的期間（deleteFactWarnings）：「從某天起改」「改價」會把前一段結束在生效日、新的一段從生效日開始。
 *   刪掉新的一段，前一段不會自動延長（伺服器不猜誰接在誰後面），畫面要先講清楚那一段到哪天為止、
 *   只是內容填錯請改用「原本就填錯了」（更正）。這裡用日期相接（前一段的結束日＝這一段的開始日）找出來，只拿來提醒，不會改任何資料。
 * - 刪掉之後這個場地就沒有現行的同類資料（上線門檻少一項、場地清單顯示「缺」）也先講。
 */
import { RECRUITMENT_STATUS, SESSION_TYPES } from '@/constants/kinds';
import { managedFeePlanRows } from '@/lib/adminFeePlans';
import { managedRecruitmentRows } from '@/lib/adminRecruitments';
import { managedSessionRows } from '@/lib/adminSessions';
import { charCount } from '@/lib/adminVenue';
import { isPeriodEnded } from '@/lib/adminVenueList';
import { addDays, formatDate } from '@/lib/datetime';
import type { Recruitment, StallFeePlan, VenueDetail, VenueSession } from '@/types/domain';

/** 與伺服器 admin_delete_fact 的 p_fact_type 相同（場地 venue_core 不在這裡刪，走「下架」） */
export type DeletableFactType = 'venue_session' | 'stall_fee' | 'recruitment';

/** 刪除原因的字數上限（與伺服器 admin_delete_fact 相同） */
export const DELETE_FACT_REASON_MAX = 200;

const TYPES: Readonly<Record<DeletableFactType, true>> = { venue_session: true, stall_fee: true, recruitment: true };

/** 網址參數 → 資料種類；不認得是 null（畫面顯示「找不到這筆資料」） */
export function parseDeletableFactType(v: unknown): DeletableFactType | null {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(TYPES, v) ? (v as DeletableFactType) : null;
}

interface TypeCopy {
  /** 畫面標題 */
  screenTitle: string;
  /** 「這個時段」「這個方案」「這筆招商」 */
  thisOne: string;
  /** 什麼時候用刪除、什麼時候用修改（畫面最上面） */
  when: string;
  /** 攤販那邊會怎樣 */
  publicEffect: string;
  /** 刪掉最後一筆現行的：場地清單會怎樣 */
  lastOne: string;
}

const COPY: Readonly<Record<DeletableFactType, TypeCopy>> = {
  venue_session: {
    screenTitle: '刪除營業時段',
    thisOne: '這個時段',
    when: '建到別的場地、重複建立、根本沒有這個時段才刪除。時間改了、不開了或只是內容填錯，請改用「修改／結束這個時段」，不要刪掉重建。',
    publicEffect: '攤販在場地頁、地圖與找攤位都不會再看到這個時段，也不會留成「曾經有效」的紀錄。',
    lastOne: '刪掉之後這個場地就沒有營業時段了（已結束的不算），資料完整度會變成還要補營業時段。',
  },
  stall_fee: {
    screenTitle: '刪除攤位費方案',
    thisOne: '這個方案',
    when: '建到別的場地、重複建立、根本沒有這種攤位才刪除。價錢改了或只是內容填錯，請改用「修改這個方案」，不要刪掉重建。',
    publicEffect: '攤販在場地頁與找攤位都不會再看到這個方案和它的每一項費用，攤位費估算也不再算它。',
    lastOne: '刪掉之後這個場地就沒有攤位費了（已結束的不算），資料完整度會變成還要補攤位費。',
  },
  recruitment: {
    screenTitle: '刪除招商資訊',
    thisOne: '這筆招商',
    when: '建到別的場地、重複建立、根本沒有這一期招商才刪除。狀態或日期改了、已經截止或額滿，請改用「更新這筆」。',
    publicEffect: '攤販在場地頁與找攤位都不會再看到這筆招商。',
    lastOne: '刪掉之後這個場地就沒有招商資料了，資料完整度會變成還要補招商。',
  },
};

export function deleteFactScreenTitle(type: DeletableFactType): string {
  return COPY[type].screenTitle;
}

export function deleteFactWhenToUse(type: DeletableFactType): string {
  return COPY[type].when;
}

/** 送出按鈕：「刪除這個時段」「刪除這個方案」「刪除這筆招商」 */
export function deleteFactSubmitLabel(type: DeletableFactType): string {
  return `刪除${COPY[type].thisOne}`;
}

// ---------------------------------------------------------------------------
// 要刪哪一筆
// ---------------------------------------------------------------------------

export type DeleteTarget =
  | { type: 'venue_session'; item: VenueSession }
  | { type: 'stall_fee'; item: StallFeePlan }
  | { type: 'recruitment'; item: Recruitment };

type FactLists = Pick<VenueDetail, 'sessions' | 'feePlans' | 'recruitments'>;

/** 在場地管理頁讀到的資料裡找這一筆；找不到（已經刪掉、更正過、網址不對）是 null */
export function findDeleteTarget(venue: FactLists, type: DeletableFactType, id: string | null | undefined): DeleteTarget | null {
  if (!id) return null;
  switch (type) {
    case 'venue_session': {
      const item = venue.sessions.find((s) => s.id === id);
      return item ? { type, item } : null;
    }
    case 'stall_fee': {
      const item = venue.feePlans.find((p) => p.id === id);
      return item ? { type, item } : null;
    }
    default: {
      const item = venue.recruitments.find((r) => r.id === id);
      return item ? { type, item } : null;
    }
  }
}

/** 畫面上「要刪除的是這一筆」的摘要（與場地管理頁清單同一套寫法，認得出是哪一筆） */
export interface DeleteTargetSummary {
  /** 「夜市」「一般攤位」「招商中」 */
  title: string;
  /** 「已結束」「還沒開始」；目前有效是 null */
  badge: string | null;
  lines: string[];
}

export function deleteTargetSummary(t: DeleteTarget, now: Date): DeleteTargetSummary {
  if (t.type === 'venue_session') {
    const [r] = managedSessionRows([t.item], now);
    return {
      title: SESSION_TYPES[t.item.sessionType].label,
      badge: r.badge?.label ?? null,
      lines: [r.schedule, r.period, r.note ? `備註：${r.note}` : null, r.verified].filter((x): x is string => Boolean(x)),
    };
  }
  if (t.type === 'stall_fee') {
    const [r] = managedFeePlanRows([t.item], now);
    return {
      title: r.title,
      badge: r.badge?.label ?? null,
      lines: [r.meta || null, r.period, r.fees, r.verified].filter((x): x is string => Boolean(x)),
    };
  }
  const [r] = managedRecruitmentRows([t.item], now);
  return {
    title: RECRUITMENT_STATUS[r.status].label,
    badge: r.autoClosed ? '資料寫「招商中」' : null,
    lines: [
      r.period,
      r.deadline,
      r.meta,
      t.item.contactNote ? `聯絡：${t.item.contactNote}` : null,
      r.verified,
    ].filter((x): x is string => Boolean(x)),
  };
}

/** 確認對話框與成功畫面裡怎麼稱呼這一筆：「夜市時段」「「一般攤位」攤位費方案」「招商資訊（招商中）」 */
function targetName(t: DeleteTarget): string {
  if (t.type === 'venue_session') return `「${SESSION_TYPES[t.item.sessionType].label}」時段`;
  if (t.type === 'stall_fee') return `「${t.item.planLabel}」攤位費方案`;
  return '這筆招商資訊';
}

// ---------------------------------------------------------------------------
// 會發生什麼、要先知道的事
// ---------------------------------------------------------------------------

/** 一定會發生的事（選好之前就看得到後果） */
export function deleteFactEffects(type: DeletableFactType): readonly string[] {
  return [COPY[type].publicEffect, '原因只有管理員看得到。', 'App 裡不能復原；刪錯了請找 Claude。'];
}

interface PeriodRow {
  id: string;
  validFrom: string | null;
  validUntil: string | null;
}

/** 前一段不會延長時，接不上的那幾天場地頁少了什麼 */
const GAP_TEXT: Readonly<Record<'venue_session' | 'stall_fee', string>> = {
  venue_session: '場地頁就沒有這兩段的營業時間',
  stall_fee: '場地頁就沒有這兩個方案的價錢',
};

/** 時段或方案的名稱（前後接著的提醒用） */
function periodTitle(type: 'venue_session' | 'stall_fee', row: VenueSession | StallFeePlan): string {
  return type === 'venue_session'
    ? SESSION_TYPES[(row as VenueSession).sessionType].label
    : (row as StallFeePlan).planLabel;
}

/**
 * 依這一筆與場地上其他資料，刪除前要先知道的事（警告色）：
 * - 前一段接著這一段（前一段的結束日＝這一段的開始日）：刪掉不會讓前一段延長；只是內容填錯請改用「原本就填錯了」。
 * - 後一段接著這一段：後一段不會跟著刪除，也不會提早開始。
 * - 刪掉的是最後一筆現行（或還沒開始）的同類資料：場地清單會顯示缺這一項。已結束的不算進上線門檻，刪了也不影響。
 */
export function deleteFactWarnings(t: DeleteTarget, venue: FactLists, now: Date): string[] {
  const out: string[] = [];
  if (t.type === 'venue_session' || t.type === 'stall_fee') {
    const list: readonly (VenueSession | StallFeePlan)[] = t.type === 'venue_session' ? venue.sessions : venue.feePlans;
    const self: PeriodRow = t.item;
    const fix = t.type === 'venue_session' ? '「修改／結束這個時段」的「原本就填錯了」' : '「修改這個方案」的「原本就填錯了」';
    for (const other of list) {
      if (other.id === self.id) continue;
      if (self.validFrom !== null && other.validUntil !== null && other.validUntil === self.validFrom) {
        out.push(
          `前一段「${periodTitle(t.type, other)}」只到 ${formatDate(addDays(other.validUntil, -1))} 為止；` +
            `刪掉${COPY[t.type].thisOne}不會讓它延長，${formatDate(self.validFrom)} 以後${GAP_TEXT[t.type]}。` +
            `只是內容填錯請改用${fix}；要讓前一段繼續有效請找 Claude。`,
        );
      }
      if (self.validUntil !== null && other.validFrom !== null && other.validFrom === self.validUntil) {
        out.push(
          `後面接著「${periodTitle(t.type, other)}」（${formatDate(other.validFrom)} 起）：` +
            '不會跟著刪除，也不會提早開始。',
        );
      }
    }
    const live = (row: { validUntil: string | null }) => !isPeriodEnded(row, now);
    if (live(self) && !list.some((other) => other.id !== self.id && live(other))) out.push(COPY[t.type].lastOne);
  } else if (!venue.recruitments.some((r) => r.id !== t.item.id)) {
    out.push(COPY.recruitment.lastOne);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 表單檢查與送出內容
// ---------------------------------------------------------------------------

export interface DeleteFactForm {
  reason: string;
}

export type DeleteFactErrors = Partial<Record<'reason', string>>;

export interface DeleteFactRequest {
  factType: DeletableFactType;
  factId: string;
  /** 打開畫面時讀到的版本號 */
  version: number;
  /** 去頭尾空白後的原因 */
  reason: string;
}

export type DeleteFactValidation = { ok: true; request: DeleteFactRequest } | { ok: false; errors: DeleteFactErrors };

export function validateDeleteFact(t: DeleteTarget, form: DeleteFactForm): DeleteFactValidation {
  const reason = form.reason.trim();
  if (!reason) return { ok: false, errors: { reason: '請寫刪除原因（例：建到別的場地、重複建立）。' } };
  const n = charCount(reason);
  if (n > DELETE_FACT_REASON_MAX) {
    return { ok: false, errors: { reason: `刪除原因最多 ${DELETE_FACT_REASON_MAX} 字（現在 ${n} 字）。` } };
  }
  return { ok: true, request: { factType: t.type, factId: t.item.id, version: t.item.version, reason } };
}

/** 按下去之前的確認對話框（二次確認，APP_SPEC §4.10）；一定是紅字按鈕 */
export interface DeleteFactConfirmCopy {
  title: string;
  message: string;
  confirmLabel: string;
}

export function deleteFactConfirmCopy(t: DeleteTarget, venueName: string, reason: string): DeleteFactConfirmCopy {
  return {
    title: `${deleteFactSubmitLabel(t.type)}？`,
    message:
      `「${venueName}」的${targetName(t)}會從 App 消失，攤販都看不到。App 裡不能復原，刪錯了要請 Claude 處理。` +
      `\n\n原因：${reason}`,
    confirmLabel: '刪除',
  };
}

// ---------------------------------------------------------------------------
// 回傳解析與成功畫面
// ---------------------------------------------------------------------------

/** admin_delete_fact 的回傳 */
export interface DeletedFact {
  factType: DeletableFactType;
  id: string;
  venueId: string;
  version: number;
  deletedAt: string;
  deletedReason: string;
}

export class DeleteFactResultFormatError extends Error {
  constructor() {
    super('刪除資料的回傳格式不對');
    this.name = 'DeleteFactResultFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

export function parseDeletedFact(raw: unknown): DeletedFact {
  if (!raw || typeof raw !== 'object') throw new DeleteFactResultFormatError();
  const r = raw as Record<string, unknown>;
  const factType = parseDeletableFactType(r.fact_type);
  if (
    factType === null ||
    !isUuid(r.id) ||
    !isUuid(r.venue_id) ||
    typeof r.version !== 'number' ||
    !Number.isInteger(r.version) ||
    r.version < 2 ||
    !isText(r.deleted_at) ||
    !isText(r.deleted_reason)
  ) {
    throw new DeleteFactResultFormatError();
  }
  return {
    factType,
    id: r.id,
    venueId: r.venue_id,
    version: r.version,
    deletedAt: r.deleted_at,
    deletedReason: r.deleted_reason,
  };
}

export interface DeleteFactDone {
  venueId: string;
  title: string;
  /** 第一行是原因（伺服器實際存下來的） */
  lines: string[];
}

/** 成功畫面：名稱用打開畫面時的那一筆（伺服器只回 id），原因用伺服器存下來的 */
export function deletedFactDone(t: DeleteTarget, r: DeletedFact): DeleteFactDone {
  return {
    venueId: r.venueId,
    title: `已刪除${targetName(t)}`,
    lines: [`原因：${r.deletedReason}`, COPY[r.factType].publicEffect],
  };
}
