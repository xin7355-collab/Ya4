/**
 * 「一次發佈草稿」的規則（純函式；ADR-0014 補充二十二，伺服器 admin_publish_venues，migration 20261205000001）。
 *
 * - 清單：場地清單的草稿篩選（admin_list_venues，一次 50 個）。合法性沒查證的不能勾：伺服器一定會擋
 *   （與「發佈這個場地」同一條規則，canPublish），先在清單上寫原因，讓人打開場地修改。
 *   位置是估計的、還沒確認的也不能勾（伺服器同樣會擋，migration 20261206000001）。
 * - 勾選：一次最多 50 個（伺服器一次的上限）。預設一個都不勾：發佈＝對外公開，要自己看過、自己勾。
 * - 送出：[{id, version}]，版本號是清單上讀到的；列出之後被改過的那一個，伺服器擋下（PT409），其他照常發佈。
 * - 結果：每個場地各自成功或失敗，失敗的原因是伺服器寫的中文（原樣顯示）。
 * - 斷線、逾時、看不懂回傳：不知道伺服器做了沒，不自動重送；請他重新整理清單看
 *   （發佈了的不會再出現在草稿裡；同一批再送一次，已經發佈的會被擋下，不會重複發佈）。
 */
import { canPublish } from '@/lib/adminVenue';
import { adminErrorInfo, type AdminErrorInfo } from '@/lib/adminError';
import { VENUE_STATUS_LABELS, type AdminVenueListItem } from '@/lib/adminVenueList';

/** 一次最多發佈幾個（與伺服器 admin_publish_venues 的上限相同） */
export const BULK_PUBLISH_MAX = 50;
/** 草稿清單一頁幾個（伺服器 admin_list_venues 的上限；全選一頁剛好是一次能送的量） */
export const BULK_PUBLISH_PAGE_SIZE = 50;

export const BULK_PUBLISH_BLOCKED_LEGAL = '合法性還沒查證，不能發佈：按「打開」，在「修改基本資料」選合法性依據。';
export const BULK_PUBLISH_BLOCKED_ESTIMATED =
  '位置是估計的，還沒確認，不能發佈：按「打開」，在「位置」用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」。';

export interface PublishCandidate {
  item: AdminVenueListItem;
  /** null＝可以勾；否則是不能發佈的原因 */
  blockedReason: string | null;
}

/** 清單上的每個場地能不能勾、不能的原因 */
export function publishCandidates(items: readonly AdminVenueListItem[]): PublishCandidate[] {
  return items.map((item) => ({ item, blockedReason: blockedReasonOf(item) }));
}

function blockedReasonOf(item: AdminVenueListItem): string | null {
  // 清單是伺服器篩過的草稿；這之間被別的手機改過狀態、清單還沒重新整理時，不讓它被送出去
  if (item.status !== 'draft') {
    return `這個場地目前是「${VENUE_STATUS_LABELS[item.status]}」，不是草稿；下拉重新整理清單。`;
  }
  if (!canPublish(item.legalBasis)) return BULK_PUBLISH_BLOCKED_LEGAL;
  if (item.locationEstimated) return BULK_PUBLISH_BLOCKED_ESTIMATED;
  return null;
}

export const isPublishable = (c: PublishCandidate): boolean => c.blockedReason === null;

/** 已勾選、而且現在清單上還能發佈的那幾個（照清單順序）；送出的、按鈕上寫的數量都用這個 */
export function pickedCandidates(
  candidates: readonly PublishCandidate[],
  selected: readonly string[],
): PublishCandidate[] {
  const set = new Set(selected);
  return candidates.filter((c) => isPublishable(c) && set.has(c.item.id));
}

/**
 * 勾選／取消一個。已經勾滿 50 個時不能再勾（回傳原本的勾選，畫面上那幾列也會變成不能按）；
 * 不能發佈的、清單上沒有的不會被勾進去。
 */
export function togglePublishPick(
  candidates: readonly PublishCandidate[],
  selected: readonly string[],
  id: string,
  max: number = BULK_PUBLISH_MAX,
): readonly string[] {
  if (selected.includes(id)) return selected.filter((s) => s !== id);
  const target = candidates.find((c) => c.item.id === id);
  if (!target || !isPublishable(target)) return selected;
  if (pickedCandidates(candidates, selected).length >= max) return selected;
  return [...selected, id];
}

/**
 * 「全選可以發佈的」：已經勾的留著，再照清單順序補到 50 個為止。
 * 回傳照清單順序（送出順序與畫面一致）。
 */
export function selectAllPublishable(
  candidates: readonly PublishCandidate[],
  selected: readonly string[],
  max: number = BULK_PUBLISH_MAX,
): string[] {
  const keep = new Set(pickedCandidates(candidates, selected).map((c) => c.item.id));
  for (const c of candidates) {
    if (keep.size >= max) break;
    if (isPublishable(c)) keep.add(c.item.id);
  }
  return candidates.filter((c) => keep.has(c.item.id)).map((c) => c.item.id);
}

export interface SelectionState {
  /** 清單上可以發佈的有幾個 */
  publishable: number;
  /** 勾了幾個（只算現在清單上還能發佈的） */
  picked: number;
  /** 勾滿了（50 個，或清單上可以發佈的全部） */
  full: boolean;
  /** 勾滿 50 個：其他還沒勾的不能再勾 */
  atMax: boolean;
  /** 全選按鈕的字；full 時是「全部取消勾選」 */
  toggleAllLabel: string;
}

export function selectionState(
  candidates: readonly PublishCandidate[],
  selected: readonly string[],
  max: number = BULK_PUBLISH_MAX,
): SelectionState {
  const publishable = candidates.filter(isPublishable).length;
  const picked = pickedCandidates(candidates, selected).length;
  const cap = Math.min(publishable, max);
  const full = publishable > 0 && picked >= cap;
  return {
    publishable,
    picked,
    full,
    atMax: picked >= max,
    toggleAllLabel: full
      ? '全部取消勾選'
      : publishable > max
        ? `勾選前 ${max} 個可以發佈的`
        : `全選可以發佈的（${publishable} 個）`,
  };
}

/** 清單上方的說明：草稿共幾個（還沒全部列出時說列了幾個）、幾個可以發佈、幾個不行 */
export function draftListSummary(total: number, candidates: readonly PublishCandidate[]): string {
  const listed = candidates.length;
  const publishable = candidates.filter(isPublishable).length;
  const blocked = listed - publishable;
  const head = listed < total ? `草稿共 ${total} 個（已列出 ${listed} 個）` : `草稿共 ${total} 個`;
  return `${head}：可以發佈 ${publishable} 個${blocked > 0 ? `、不能發佈 ${blocked} 個（原因寫在那一列）` : ''}`;
}

/** 送出時記下的場地（結果畫面要列名稱；失敗的那幾個伺服器只回傳 id） */
export interface PublishPick {
  id: string;
  version: number;
  name: string;
  shortId: string;
  /** 營業時段、攤位費、招商至少一項還沒有資料 */
  missingFacts: boolean;
  /** 位置在行政區界外，系統先歸到最近的區 */
  needsReview: boolean;
}

export interface PublishItemRequest {
  id: string;
  version: number;
}

export function publishPicks(candidates: readonly PublishCandidate[], selected: readonly string[]): PublishPick[] {
  return pickedCandidates(candidates, selected).map(({ item }) => ({
    id: item.id,
    version: item.version,
    name: item.name,
    shortId: item.shortId,
    missingFacts: item.session === 'missing' || item.fee === 'missing' || item.recruitment === 'missing',
    needsReview: item.needsReview,
  }));
}

export function publishRequest(picks: readonly PublishPick[]): PublishItemRequest[] {
  return picks.map((p) => ({ id: p.id, version: p.version }));
}

export interface BulkPublishConfirmCopy {
  title: string;
  message: string;
  confirmLabel: string;
}

/** 按「發佈 N 個場地」之後的確認對話框：說清楚會公開、哪些還缺資料、發佈錯了怎麼辦 */
export function bulkPublishConfirmCopy(picks: readonly PublishPick[]): BulkPublishConfirmCopy {
  const n = picks.length;
  const missing = picks.filter((p) => p.missingFacts).length;
  const review = picks.filter((p) => p.needsReview).length;
  const lines = [`發佈後所有人都看得到這 ${n} 個場地：地圖、搜尋與場地頁都會出現。`];
  if (missing > 0) lines.push(`其中 ${missing} 個還沒有營業時段、攤位費或招商資料（清單上有標出）。`);
  if (review > 0) lines.push(`其中 ${review} 個的位置還要確認（在行政區界外）。`);
  lines.push('發佈錯了，要一個一個到場地管理頁按「改回草稿」。');
  return { title: `發佈 ${n} 個場地？`, message: lines.join('\n'), confirmLabel: '發佈' };
}

// ---------------------------------------------------------------------------
// 結果
// ---------------------------------------------------------------------------

export type PublishOutcome =
  | { id: string; ok: true; shortId: string | null; name: string; version: number }
  | { id: string; ok: false; code: string; message: string };

export interface BulkPublishResult {
  published: number;
  failed: number;
  /** 與送出的順序相同 */
  results: PublishOutcome[];
}

export class BulkPublishFormatError extends Error {
  constructor() {
    super('一次發佈的回傳格式不對');
    this.name = 'BulkPublishFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function parseOutcome(raw: unknown, expectedId: string): PublishOutcome {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !UUID_RE.test(raw.id)) throw new BulkPublishFormatError();
  // 伺服器照送出的順序回傳；對不上就是看不懂（不能把甲的結果寫在乙的名字下面）
  if (raw.id.toLowerCase() !== expectedId.toLowerCase()) throw new BulkPublishFormatError();
  if (raw.ok === true) {
    if (
      !(raw.short_id === null || typeof raw.short_id === 'string') ||
      typeof raw.name !== 'string' ||
      raw.name.length === 0 ||
      !isVersion(raw.version) ||
      raw.status !== 'published'
    ) {
      throw new BulkPublishFormatError();
    }
    return { id: expectedId, ok: true, shortId: raw.short_id, name: raw.name, version: raw.version };
  }
  if (raw.ok === false) {
    // 失敗的只會是我們自己寫的 PT4xx（伺服器只接住這幾種，其他錯誤整批不發佈、整個請求失敗）
    if (typeof raw.code !== 'string' || !/^PT4\d\d$/.test(raw.code) || typeof raw.message !== 'string' || raw.message.length === 0) {
      throw new BulkPublishFormatError();
    }
    return { id: expectedId, ok: false, code: raw.code, message: raw.message };
  }
  throw new BulkPublishFormatError();
}

/** admin_publish_venues 的回傳（送出的那幾個，同樣順序）；格式不對就丟錯，不猜哪幾個成功了 */
export function parseBulkPublishResult(raw: unknown, sent: readonly PublishItemRequest[]): BulkPublishResult {
  if (!isRecord(raw)) throw new BulkPublishFormatError();
  const { published, failed, results } = raw;
  if (!nonNegInt(published) || !nonNegInt(failed) || !Array.isArray(results) || results.length !== sent.length) {
    throw new BulkPublishFormatError();
  }
  const parsed = results.map((r, i) => parseOutcome(r, sent[i]!.id));
  const ok = parsed.filter((r) => r.ok).length;
  if (ok !== published || parsed.length - ok !== failed) throw new BulkPublishFormatError();
  return { published, failed, results: parsed };
}

export interface BulkPublishSummary {
  title: string;
  message: string;
  allPublished: boolean;
}

export function summarizeBulkPublish(r: Pick<BulkPublishResult, 'published' | 'failed'>): BulkPublishSummary {
  if (r.failed === 0) {
    return {
      title: `已發佈 ${r.published} 個場地`,
      message: '所有人都看得到了：地圖、搜尋與場地頁都會出現。',
      allPublished: true,
    };
  }
  const next = '沒有發佈的，原因寫在那個場地下面；處理好再回草稿清單發佈。';
  if (r.published === 0) {
    return { title: `${r.failed} 個場地都沒有發佈`, message: next, allPublished: false };
  }
  return {
    title: `發佈了 ${r.published} 個，${r.failed} 個沒有發佈`,
    message: `發佈了的所有人都看得到了。${next}`,
    allPublished: false,
  };
}

export interface BulkPublishRow {
  id: string;
  name: string;
  shortId: string;
  ok: boolean;
  /** 成功：「已發佈」；失敗：伺服器寫的原因（原樣） */
  text: string;
  /** 沒有發佈、場地還在（不是「找不到」）：可以打開場地管理頁處理 */
  canOpen: boolean;
}

/** 結果清單：沒發佈的在前（要處理的不會被幾十個「已發佈」淹沒），各自照送出的順序 */
export function bulkPublishRows(r: BulkPublishResult, picks: readonly PublishPick[]): BulkPublishRow[] {
  const byId = new Map(picks.map((p) => [p.id.toLowerCase(), p]));
  const rows = r.results.map((o): BulkPublishRow => {
    // 名稱、代碼用送出時清單上的（就是他勾的那一列）；失敗的伺服器只回傳 id
    const pick = byId.get(o.id.toLowerCase());
    const name = pick?.name ?? (o.ok ? o.name : '（名稱不明）');
    const shortId = pick?.shortId ?? (o.ok ? (o.shortId ?? '') : '');
    return o.ok
      ? { id: o.id, name, shortId, ok: true, text: '已發佈', canOpen: false }
      : { id: o.id, name, shortId, ok: false, text: o.message, canOpen: o.code !== 'PT404' };
  });
  return [...rows.filter((x) => !x.ok), ...rows.filter((x) => x.ok)];
}

export const BULK_PUBLISH_UNSURE_MESSAGE =
  '伺服器有回應，但看不懂回傳的結果，不確定發佈了哪幾個。下拉重新整理清單：發佈了的不會再出現在草稿裡；一直這樣就把畫面截圖給 Claude 看。';

/** 送出失敗（整個請求）時的說明；看不懂回傳＝伺服器可能已經發佈了，不能說成「伺服器暫時無法處理」 */
export function bulkPublishErrorInfo(error: unknown): AdminErrorInfo {
  if (error instanceof BulkPublishFormatError) return { message: BULK_PUBLISH_UNSURE_MESSAGE, signOut: false };
  return adminErrorInfo(error, 'publish_venues');
}
