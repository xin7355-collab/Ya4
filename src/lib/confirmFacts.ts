/**
 * 「仍正確」（管理員確認資料內容沒變）：可勾選的清單、檢查、送出內容、回傳解析與逐筆結果（純函式）。
 *
 * 伺服器 public.admin_confirm_fact（migration 20261203000006）一次確認一筆：內容欄位一個都不動，只把
 * 來源、可信度（依確認方式：電話／現場＝本站確認、官方公告＝官方確認）、確認時間換成這次的確認。
 * 版本號和打開畫面時不同（別人改過，或剛剛已經確認過）→ PT409；已經結束的時段、攤位費方案 → PT409。
 *
 * - 一通電話常常同時問到時段、攤位費、招商：畫面一次勾選多筆、選一次確認方式，送出時一筆一筆送。
 *   每筆各自是一個交易：中途失敗不影響已經確認好的，結果逐筆列出（runConfirmBatch）。
 * - 預設一筆都不勾：「仍正確」是在說「我確認過了」，不能因為預設勾選，就確認了沒問到的資料。
 * - 已經結束的時段、攤位費方案不列（不用確認，上線門檻與新鮮度也不算它們；伺服器同樣會擋），
 *   但寫出「已結束的 N 個沒有列出」，不讓人以為資料不見了。
 * - 「要更新」：時段、攤位費、招商用上線門檻的 30 天（與場地管理頁同一條線）；場地基本資料用
 *   freshness_policies 的 venue_core（365 天，與管理首頁「待更新」同一條線，基本資料不算進上線門檻）。
 */
import { CREDIBILITY, LEGAL_BASIS, RECRUITMENT_STATUS, SESSION_TYPES, VENUE_KINDS } from '@/constants/kinds';
import { AdminApiError, adminErrorInfo } from '@/lib/adminError';
import { managedFeePlanRows } from '@/lib/adminFeePlans';
import { managedRecruitmentRows } from '@/lib/adminRecruitments';
import { evidenceUrlError, type ConfirmMethod } from '@/lib/adminVenue';
import { isPeriodEnded, isVerifiedStale, verifiedAgoText } from '@/lib/adminVenueList';
import { formatDate, formatDateRange } from '@/lib/datetime';
import { FEE_COMPONENT_LABEL, formatComponentAmount } from '@/lib/fee';
import { computeFreshness, credibilityLabel } from '@/lib/freshness';
import { formatRecurrence, formatTimeRange, toTaipeiClock } from '@/lib/schedule';
import type { FreshnessFactType, StallFeePlan, VenueDetail } from '@/types/domain';

/** 與伺服器 admin_confirm_fact 的 p_fact_type 相同（freshness_policies 的鍵） */
export type ConfirmFactType = FreshnessFactType;

/** 一次最多送幾筆（每筆會建一個來源；一個場地正常不會超過，超過多半是畫面出錯） */
export const CONFIRM_BATCH_MAX = 30;

export interface ConfirmItem {
  /** `${type}:${id}`：勾選狀態用 */
  key: string;
  type: ConfirmFactType;
  id: string;
  /** 打開畫面時讀到的版本號（送出時比對；見檔頭） */
  version: number;
  title: string;
  /** 標題旁的小字（例：「2026/12/20 起」「資料寫「招商中」」）；沒有是 null */
  badge: string | null;
  /** 內容（照公開頁的寫法；費用列出每一項，不省略） */
  lines: string[];
  /** 「3 天前確認」「45 天前確認（要更新）」 */
  verified: string;
  /** 要更新（警告色） */
  stale: boolean;
}

export interface ConfirmGroup {
  type: ConfirmFactType;
  /** 區段標題：場地基本資料／營業時段／攤位費／招商 */
  label: string;
  /** 什麼情況才勾 */
  hint: string;
  items: ConfirmItem[];
  /** 已結束而沒有列出的筆數（只有時段、攤位費會有） */
  endedCount: number;
  /** 一筆都沒有時的說明 */
  emptyText: string;
}

export function confirmKey(type: ConfirmFactType, id: string): string {
  return `${type}:${id}`;
}

/** 剛確認完的時間差文字：只有超過門檻才加「（要更新）」 */
function verifiedText(verifiedAt: string | null, now: Date, stale: boolean): string {
  const base = verifiedAgoText(verifiedAt, now, false);
  return stale ? `${base}（要更新）` : base;
}

function venueCoreItem(v: VenueDetail, now: Date): ConfirmItem {
  const stale = computeFreshness(v.verifiedAt, 'venue_core', now) !== 'fresh';
  const legal = v.legalBasis === 'unknown' ? LEGAL_BASIS.unknown.label : `合法性：${LEGAL_BASIS[v.legalBasis].label}`;
  const lines = [
    `${VENUE_KINDS[v.venueKind].label}・${legal}`,
    v.districtName ? `${v.districtName}${v.address ? `・${v.address}` : ''}` : v.address,
    v.managerOrg ? `管理或主辦：${v.managerOrg}` : null,
    v.contactPhone ? `電話：${v.contactPhone}` : null,
    v.websiteUrl ? `網站：${v.websiteUrl}` : null,
    v.socialUrl ? `社群：${v.socialUrl}` : null,
  ].filter((s): s is string => Boolean(s));
  return {
    key: confirmKey('venue_core', v.id),
    type: 'venue_core',
    id: v.id,
    version: v.version,
    title: v.name,
    badge: null,
    lines,
    verified: verifiedText(v.verifiedAt, now, stale),
    stale,
  };
}

function sessionItems(v: VenueDetail, now: Date): { items: ConfirmItem[]; endedCount: number } {
  const today = toTaipeiClock(now).date;
  const live = v.sessions.filter((s) => !isPeriodEnded(s, now));
  const items = live.map((s): ConfirmItem => {
    const stale = isVerifiedStale(s.verifiedAt, now);
    const period = s.validUntil !== null ? formatDateRange(s.validFrom, s.validUntil) : null;
    return {
      key: confirmKey('venue_session', s.id),
      type: 'venue_session',
      id: s.id,
      version: s.version,
      title: SESSION_TYPES[s.sessionType].label,
      badge: s.validFrom !== null && s.validFrom > today ? `${formatDate(s.validFrom)} 起` : null,
      lines: [
        `${formatRecurrence(s.recurrence)}・${formatTimeRange(s.opensAt, s.closesAt, s.closesNextDay)}`,
        period ? `適用期間：${period}` : null,
        s.note ? `備註：${s.note}` : null,
      ].filter((x): x is string => Boolean(x)),
      verified: verifiedText(s.verifiedAt, now, stale),
      stale,
    };
  });
  return { items, endedCount: v.sessions.length - live.length };
}

/**
 * 費用一項一行：金額寫法與公開場地頁的攤位費模組相同；押金寫可不可以退（沒寫「可退還」不代表能退，
 * 確認時要問清楚，所以「不退還」也寫出來）、項目備註用「・」接在後面（金額已經有括號，不再套一層）。
 */
function feeLines(plan: StallFeePlan): string[] {
  if (plan.components.length === 0) return ['沒有費用項目'];
  return plan.components.map((c) =>
    [
      `${FEE_COMPONENT_LABEL[c.component]} ${formatComponentAmount(c)}`,
      c.component === 'deposit' ? (c.refundable ? '可退還' : '不退還') : null,
      c.note,
    ]
      .filter(Boolean)
      .join('・'),
  );
}

function feeItems(v: VenueDetail, now: Date): { items: ConfirmItem[]; endedCount: number } {
  const byId = new Map(v.feePlans.map((p) => [p.id, p]));
  const items: ConfirmItem[] = [];
  for (const r of managedFeePlanRows(v.feePlans, now)) {
    const plan = byId.get(r.id);
    if (!plan || r.badge?.kind === 'ended') continue;
    // 同營業時段：未來的徽章寫「幾號起」；有結束日才寫適用期間（改價後現行的方案會到某天為止，確認時要看得到）
    const period = plan.validUntil !== null ? formatDateRange(plan.validFrom, plan.validUntil) : null;
    items.push({
      key: confirmKey('stall_fee', plan.id),
      type: 'stall_fee',
      id: plan.id,
      version: plan.version,
      title: r.title,
      badge: r.badge?.kind === 'future' ? `${formatDate(plan.validFrom)} 起` : null,
      lines: [
        r.meta || null,
        period ? `適用期間：${period}` : null,
        ...feeLines(plan),
        r.utilities,
        r.restrictions ? `限制：${r.restrictions}` : null,
        plan.note ? `備註：${plan.note}` : null,
      ].filter((x): x is string => Boolean(x)),
      verified: r.verified,
      stale: r.stale,
    });
  }
  return { items, endedCount: v.feePlans.filter((p) => isPeriodEnded(p, now)).length };
}

function recruitmentItems(v: VenueDetail, now: Date): ConfirmItem[] {
  const byId = new Map(v.recruitments.map((r) => [r.id, r]));
  const items: ConfirmItem[] = [];
  for (const row of managedRecruitmentRows(v.recruitments, now)) {
    const r = byId.get(row.id);
    if (!r) continue;
    items.push({
      key: confirmKey('recruitment', r.id),
      type: 'recruitment',
      id: r.id,
      version: r.version,
      title: RECRUITMENT_STATUS[row.status].label,
      // 資料庫寫「招商中」但期限已過：公開頁顯示「已截止」，確認前要知道存的其實是「招商中」
      badge: row.autoClosed ? '資料寫「招商中」' : null,
      lines: [row.period, row.deadline, row.meta, r.contactNote ? `聯絡：${r.contactNote}` : null].filter(
        (x): x is string => Boolean(x),
      ),
      verified: row.verified,
      stale: row.stale,
    });
  }
  return items;
}

/** 場地管理頁的資料 → 「仍正確」畫面的四個區段（順序：基本資料 → 時段 → 攤位費 → 招商） */
export function confirmGroupsOf(venue: VenueDetail, now: Date = new Date()): ConfirmGroup[] {
  const sessions = sessionItems(venue, now);
  const fees = feeItems(venue, now);
  const endedNote = (n: number, what: string) => (n > 0 ? `已結束的 ${n} 個${what}不用確認，沒有列出。` : '');
  return [
    {
      type: 'venue_core',
      label: '場地基本資料',
      hint: '名稱、類型、合法性、地址、管理單位、電話、地圖上的位置都沒變才勾。',
      items: [venueCoreItem(venue, now)],
      endedCount: 0,
      emptyText: '',
    },
    {
      type: 'venue_session',
      label: '營業時段',
      hint: `營業日、時間都沒變才勾。${endedNote(sessions.endedCount, '時段')}`,
      items: sessions.items,
      endedCount: sessions.endedCount,
      emptyText: sessions.endedCount > 0 ? '目前沒有有效的營業時段。' : '還沒有營業時段。',
    },
    {
      type: 'stall_fee',
      label: '攤位費',
      hint: `每一項費用、有沒有電和水、限制都沒變才勾。${endedNote(fees.endedCount, '方案')}`,
      items: fees.items,
      endedCount: fees.endedCount,
      emptyText: fees.endedCount > 0 ? '目前沒有有效的攤位費方案。' : '還沒有攤位費。',
    },
    {
      type: 'recruitment',
      label: '招商',
      hint: '狀態、日期、報名方式都沒變才勾；內容有變請按那一筆的「更新這筆」，有新的一期請「新增招商資訊」。',
      items: recruitmentItems(venue, now),
      endedCount: 0,
      emptyText: '還沒有招商資訊。',
    },
  ];
}

export function confirmItemsOf(groups: readonly ConfirmGroup[]): ConfirmItem[] {
  return groups.flatMap((g) => g.items);
}

/** 勾選／取消一筆（回傳新的陣列） */
export function toggleConfirmKey(selected: readonly string[], key: string): string[] {
  return selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
}

// ---------- 表單檢查與送出內容 ----------

export interface ConfirmForm {
  selected: readonly string[];
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

export type ConfirmField = 'selected' | 'method' | 'evidenceUrl';
export type ConfirmErrors = Partial<Record<ConfirmField, string>>;

export interface ConfirmFactRequest {
  key: string;
  factType: ConfirmFactType;
  id: string;
  version: number;
  method: ConfirmMethod;
  /** 只有官方公告送網址 */
  evidenceUrl: string | null;
}

export type ConfirmValidation = { ok: true; requests: ConfirmFactRequest[] } | { ok: false; errors: ConfirmErrors };

export function emptyConfirmForm(): ConfirmForm {
  return { selected: [], method: null, evidenceUrl: '' };
}

/**
 * 勾選、確認方式、公告網址的檢查（與伺服器同一套網址規則）。
 * 送出順序依畫面順序（不是勾選順序），結果才會和畫面對得上；畫面上已經沒有的勾選（資料重新整理後
 * 消失或已結束）不送。
 */
export function validateConfirmForm(groups: readonly ConfirmGroup[], form: ConfirmForm): ConfirmValidation {
  const errors: ConfirmErrors = {};
  const chosen = new Set(form.selected);
  const items = confirmItemsOf(groups).filter((i) => chosen.has(i.key));
  if (items.length === 0) errors.selected = '請勾選確認過、內容沒變的資料（至少一筆）。';
  else if (items.length > CONFIRM_BATCH_MAX) errors.selected = `一次最多確認 ${CONFIRM_BATCH_MAX} 筆，請分兩次送出。`;
  if (!form.method) errors.method = '請選這次是怎麼確認的。';
  else if (form.method === 'official_notice') {
    const urlError = evidenceUrlError(form.evidenceUrl);
    if (urlError) errors.evidenceUrl = urlError;
  }
  const method = form.method;
  if (Object.keys(errors).length > 0 || !method) return { ok: false, errors };
  // 切換確認方式後藏起來的網址欄位不會被偷偷送出
  const evidenceUrl = method === 'official_notice' ? form.evidenceUrl.trim() : null;
  return {
    ok: true,
    requests: items.map((i) => ({ key: i.key, factType: i.type, id: i.id, version: i.version, method, evidenceUrl })),
  };
}

export function countConfirmErrors(errors: ConfirmErrors): number {
  return Object.values(errors).filter(Boolean).length;
}

// ---------- 伺服器回傳 ----------

export interface ConfirmedFact {
  factType: ConfirmFactType;
  id: string;
  venueId: string;
  /** 確認後的新版本號 */
  version: number;
  sourceId: string;
  verificationLevel: 'official_confirmed' | 'staff_verified';
  /** ISO 時間 */
  verifiedAt: string;
}

export class ConfirmedFactFormatError extends Error {
  constructor() {
    super('確認結果的回傳格式不對');
    this.name = 'ConfirmedFactFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Record 而不是陣列：新增種類時，TypeScript 會要求這裡一起補上
const FACT_TYPE_SET: Readonly<Record<ConfirmFactType, true>> = {
  venue_core: true,
  venue_session: true,
  stall_fee: true,
  recruitment: true,
};
const isFactType = (v: unknown): v is ConfirmFactType =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(FACT_TYPE_SET, v);
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

/** admin_confirm_fact 的回傳（格式不對就丟錯：寧可說看不懂，也不顯示成「確認好了」） */
export function parseConfirmedFact(raw: unknown): ConfirmedFact {
  if (!raw || typeof raw !== 'object') throw new ConfirmedFactFormatError();
  const r = raw as Record<string, unknown>;
  const level = r.verification_level;
  if (
    !isFactType(r.fact_type) ||
    !isUuid(r.id) ||
    !isUuid(r.venue_id) ||
    !isUuid(r.source_id) ||
    !Number.isInteger(r.version) ||
    (r.version as number) < 1 ||
    (level !== 'official_confirmed' && level !== 'staff_verified') ||
    typeof r.verified_at !== 'string' ||
    Number.isNaN(Date.parse(r.verified_at))
  ) {
    throw new ConfirmedFactFormatError();
  }
  return {
    factType: r.fact_type,
    id: r.id,
    venueId: r.venue_id,
    version: r.version as number,
    sourceId: r.source_id,
    verificationLevel: level,
    verifiedAt: r.verified_at,
  };
}

// ---------- 逐筆送出與結果 ----------

export type ConfirmOutcome =
  | { key: string; status: 'confirmed'; result: ConfirmedFact }
  | { key: string; status: 'failed'; error: unknown }
  | { key: string; status: 'not_sent' };

/**
 * 這筆失敗只跟這筆有關（找不到、被改過、已結束：我們自己的 PT404／PT409），其他筆照樣送。
 * 其他錯誤（沒有權限、斷線、限流、伺服器錯誤、還沒部署、回傳看不懂）後面每一筆都會一樣失敗，
 * 而且斷線時伺服器可能其實已經確認了：停下來，剩下的標「沒有送出」，不連續撞錯。
 */
export function isPerItemConfirmError(error: unknown): boolean {
  return error instanceof AdminApiError && (error.code === 'PT404' || error.code === 'PT409');
}

/** 一筆一筆送（不平行：結果順序固定，也不會同時佔滿請求佇列）；不會丟錯，每筆結果都在回傳裡 */
export async function runConfirmBatch(
  requests: readonly ConfirmFactRequest[],
  confirmOne: (req: ConfirmFactRequest) => Promise<ConfirmedFact>,
): Promise<ConfirmOutcome[]> {
  const outcomes: ConfirmOutcome[] = [];
  let stopped = false;
  for (const req of requests) {
    if (stopped) {
      outcomes.push({ key: req.key, status: 'not_sent' });
      continue;
    }
    try {
      const result = await confirmOne(req);
      // 回傳的不是送出的那一筆＝看不懂的回傳（不顯示成確認好了）
      if (result.id !== req.id || result.factType !== req.factType) throw new ConfirmedFactFormatError();
      outcomes.push({ key: req.key, status: 'confirmed', result });
    } catch (error) {
      outcomes.push({ key: req.key, status: 'failed', error });
      if (!isPerItemConfirmError(error)) stopped = true;
    }
  }
  return outcomes;
}

export interface ConfirmSummary {
  confirmed: number;
  failed: number;
  notSent: number;
  /** 結果卡的標題 */
  title: string;
  allConfirmed: boolean;
}

export function summarizeConfirmOutcomes(outcomes: readonly ConfirmOutcome[]): ConfirmSummary {
  const confirmed = outcomes.filter((o) => o.status === 'confirmed').length;
  const failed = outcomes.filter((o) => o.status === 'failed').length;
  const notSent = outcomes.length - confirmed - failed;
  const allConfirmed = confirmed > 0 && confirmed === outcomes.length;
  const title = allConfirmed
    ? confirmed === 1
      ? '已確認仍正確'
      : `${confirmed} 筆都已確認仍正確`
    : confirmed > 0
      ? `已確認 ${confirmed} 筆，${failed + notSent} 筆沒有成功`
      : '沒有確認成功';
  return { confirmed, failed, notSent, title, allConfirmed };
}

/** 再試一次時要勾回去的：沒有成功的（失敗＋沒有送出）那幾筆，記下當時送出的版本號 */
export interface CarriedPick {
  key: string;
  version: number;
}

export function unconfirmedPicks(
  outcomes: readonly ConfirmOutcome[],
  requests: readonly ConfirmFactRequest[],
): CarriedPick[] {
  const failed = new Set(outcomes.filter((o) => o.status !== 'confirmed').map((o) => o.key));
  return requests.filter((r) => failed.has(r.key)).map((r) => ({ key: r.key, version: r.version }));
}

/**
 * 重新整理後要勾回去的：版本號沒變的才勾。版本號變了＝斷線前其實已經確認好了，或別人剛改過：
 * 不幫忙勾，讓人看過最新的確認日期與內容再決定（避免重複確認，也避免確認到沒看過的新內容）。
 */
export function carriedSelection(groups: readonly ConfirmGroup[], picks: readonly CarriedPick[]): string[] {
  const current = new Map(confirmItemsOf(groups).map((i) => [i.key, i.version]));
  return picks.filter((p) => current.get(p.key) === p.version).map((p) => p.key);
}

/** 結果卡的一列 */
export interface ConfirmResultRow {
  key: string;
  /** 區段名稱（場地基本資料／營業時段…） */
  group: string;
  title: string;
  status: ConfirmOutcome['status'];
  /** 已確認：「已確認，可信度：近期確認」；失敗：管理員下一步能做什麼；沒有送出：為什麼 */
  text: string;
  /** 權限錯誤：結果卡要提供「重新登入」 */
  signOut: boolean;
}

export const NOT_SENT_TEXT = '沒有送出：前一筆遇到的問題要先解決（看上面那一筆的說明）。';

/** 每筆結果 → 結果卡的列（標題用打開畫面時的快照，和勾選時看到的一樣） */
export function confirmResultRows(
  outcomes: readonly ConfirmOutcome[],
  groups: readonly ConfirmGroup[],
): ConfirmResultRow[] {
  const byKey = new Map(groups.flatMap((g) => g.items.map((i) => [i.key, { group: g.label, title: i.title }] as const)));
  return outcomes.map((o): ConfirmResultRow => {
    const meta = byKey.get(o.key) ?? { group: '', title: o.key };
    if (o.status === 'confirmed') {
      // 剛確認過＝fresh：官方公告 → 官方確認；電話、現場 → 近期確認（與場地頁的徽章同一套規則）
      const level = CREDIBILITY[credibilityLabel(o.result.verificationLevel, 'fresh')].label;
      return { key: o.key, ...meta, status: o.status, text: `已確認，可信度：${level}`, signOut: false };
    }
    if (o.status === 'failed') {
      const info = adminErrorInfo(o.error, 'confirm');
      return { key: o.key, ...meta, status: o.status, text: info.message, signOut: info.signOut };
    }
    return { key: o.key, ...meta, status: o.status, text: NOT_SENT_TEXT, signOut: false };
  });
}
