/**
 * 「我要賣什麼」查詢（ADR-0020）：要查的字怎麼檢查、示意資料模式怎麼算。
 *
 * - parseStallQuery：畫面送出前先檢查（與 DB search_stall_items 同一套上限：原文 ≤ 100 字、正規化後 1–40 字），
 *   不合格的不送：DB 會回 PT400，畫面只會看到一句籠統的「查詢條件不正確」。
 * - searchStallItemsLocal：示意資料模式的查詢，**必須與 DB public.search_stall_items 完全相同**
 *   （APP_SPEC §3.4「Mock 必須實作與 SQL 相同的邏輯」）。同一份案例
 *   src/lib/__tests__/fixtures/stall_search_cases.json 由 Jest（stallSearchShared.test.ts）跑這裡、
 *   由 supabase/tests/64_stall_search_shared.sql 跑 DB，兩邊結果一樣才算過。
 *
 * 判斷規則（與 migration 20261211000002 的註解相同）：
 *   每份清單各自判斷：有符合的營業項目 → sold；完整的逐攤清單沒有符合的 → not_listed；
 *   分類攤數或不完整的清單沒有符合的 → 判斷不了。每個場地挑一份清單：判斷得出來的優先、資料日期新的優先、
 *   同一天有符合的優先、再來逐攤清單優先、最後依 id；全部判斷不了 → unknown（顯示最新的一份）。
 *   「清冊上沒有寫到」不是「確定沒人賣」：清冊上有些攤只寫「小吃」「其他」。
 * 先後（migration 20261231000001）：有人賣的依攤數；沒有寫到、看不出來的，現在能報名的排最前面、快截止的先，
 * 再依總攤數／名稱。改這裡要一起改公開的排序政策（src/constants/policies.ts）。
 * 排序一律用字碼順序（PostgreSQL collate "C"）：不依賴執行環境的中文排序表，Hermes、瀏覽器、Node 結果相同。
 */
import { normalizeZh } from '@/lib/normalizeZh';
import { isRecruiting } from '@/lib/recruitment';
import { charLength } from '@/lib/searchQuery';
import { compareClosing } from '@/lib/venueOrder';
import type {
  StallListItem,
  StallListSummary,
  StallSearchGroup,
  StallSearchOptions,
  StallSearchResult,
  StallSearchVenue,
  VenueStatusInfo,
} from '@/types/domain';

/** 要查的字：原文上限（DB：char_length(p_query) > 100 → PT400） */
export const STALL_QUERY_MAX_RAW = 100;
/** 要查的字：正規化後上限（營業項目最長 40 字，更長的不可能比對到；DB 同） */
export const STALL_QUERY_MAX_NORM = 40;
/** 每組最多列幾個場地：DB 的預設與上限 */
export const STALL_SEARCH_DEFAULT_LIMIT = 30;
export const STALL_SEARCH_MAX_LIMIT = 50;

export type StallQuery =
  /** 沒打字，或只有空白、標點（正規化後是空的） */
  | { kind: 'empty' }
  /** 太長（原文超過 100 字，或正規化後超過 40 字） */
  | { kind: 'too_long' }
  /** text：要送出的原文（去頭尾空白）；norm：正規化後的字（查詢快取的 key 用這個：寫法不同、結果相同的共用一份） */
  | { kind: 'ok'; text: string; norm: string };

/** 畫面輸入 → 要不要查、查什麼（與 DB 的檢查同順序） */
export function parseStallQuery(raw: string | null | undefined): StallQuery {
  const text = (raw ?? '').trim();
  if (charLength(text) > STALL_QUERY_MAX_RAW) return { kind: 'too_long' };
  const norm = normalizeZh(text);
  if (norm === '') return { kind: 'empty' };
  if (charLength(norm) > STALL_QUERY_MAX_NORM) return { kind: 'too_long' };
  return { kind: 'ok', text, norm };
}

/** 參數不合格（訊息與 DB search_stall_items 的 PT400 訊息一字不差，示意資料模式回同樣的錯誤） */
export class StallSearchInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StallSearchInputError';
  }
}

export interface CheckedStallSearch {
  norm: string;
  countyCode: string | null;
  limit: number;
}

/**
 * 參數檢查（DB search_stall_items 的同一串檢查、同順序、同訊息）；不合格丟 StallSearchInputError。
 * countyExists：縣市代碼是不是真的有（DB 查 public.counties；示意資料模式查地圖資產的縣市清單）。
 */
export function checkStallSearchInput(
  query: string | null | undefined,
  opts: StallSearchOptions,
  countyExists: (code: string) => boolean,
): CheckedStallSearch {
  if (query == null || charLength(query) > STALL_QUERY_MAX_RAW) {
    throw new StallSearchInputError('要查的營業項目請寫 1–100 字');
  }
  const norm = normalizeZh(query);
  if (norm === '') throw new StallSearchInputError('請輸入要查的營業項目（例：地瓜球）');
  if (charLength(norm) > STALL_QUERY_MAX_NORM) {
    throw new StallSearchInputError('營業項目最長 40 字，請寫短一點（例：地瓜球）');
  }
  const countyCode = opts.countyCode ?? null;
  if (countyCode !== null && (!/^[0-9]{5}$/.test(countyCode) || !countyExists(countyCode))) {
    throw new StallSearchInputError('縣市代碼不對');
  }
  const limit = opts.limit ?? STALL_SEARCH_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > STALL_SEARCH_MAX_LIMIT) {
    throw new StallSearchInputError('每組一次列 1–50 個場地');
  }
  return { norm, countyCode, limit };
}

/**
 * 字碼順序（與 PostgreSQL collate "C" 一致：UTF-8 逐位元組比較＝Unicode code point 順序）。
 * 不能直接用 `a < b`：JS 比的是 UTF-16 單位，罕用字（U+20000 以上，例：部分地名用字）會排到全形標點（U+FF08）前面，
 * 與 DB 相反。
 */
export function compareCodePoints(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n) {
    const ca = a.codePointAt(i) as number;
    const cb = b.codePointAt(i) as number;
    if (ca !== cb) return ca < cb ? -1 : 1;
    // 同一個字：兩邊佔的 UTF-16 單位數一樣，一起往後跳
    i += ca > 0xffff ? 2 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/** 營業項目的固定順序：攤數多到少、同數依字碼（get_venue_stall_lists 與 search_stall_items 都這樣排） */
export function compareStallItems(a: StallListItem, b: StallListItem): number {
  return b.stallCount - a.stallCount || compareCodePoints(a.label, b.label);
}

/** 示意資料模式的場地（只用到查詢需要的欄位）；招商已經照「現在」算好（和 v_venue_cards 相同，local.ts currentFields） */
export interface StallSearchVenueRow extends VenueStatusInfo {
  id: string;
  shortId: string | null;
  name: string;
  districtCode: string;
  isDemo: boolean;
  /** deleted_at 不是 null（示意資料沒有，共用案例用來測「刪除的不算」） */
  deleted?: boolean;
}

/** 示意資料模式的一份清單 */
export interface StallSearchListRow extends StallListSummary {
  id: string;
  venueId: string;
  items: readonly StallListItem[];
}

type Verdict = 'sold' | 'not_listed' | null;

interface Evaluated {
  list: StallSearchListRow;
  verdict: Verdict;
  matchedStalls: number;
  matchedItems: StallListItem[];
}

/** 公開、還在營業（含暫停營業）的場地才算；已歇業、合併、草稿、刪除的不算 */
function isSearchable(v: StallSearchVenueRow): boolean {
  return !v.deleted && (v.status === 'published' || v.status === 'temporarily_closed');
}

/** 每個場地挑一份清單的順序（DB：order by (verdict is not null) desc, as_of desc, (verdict = 'sold') desc, (kind = 'items') desc, id） */
function comparePick(a: Evaluated, b: Evaluated): number {
  const judged = Number(b.verdict !== null) - Number(a.verdict !== null);
  if (judged !== 0) return judged;
  if (a.list.asOf !== b.list.asOf) return a.list.asOf < b.list.asOf ? 1 : -1;
  const sold = Number(b.verdict === 'sold') - Number(a.verdict === 'sold');
  if (sold !== 0) return sold;
  const items = Number(b.list.kind === 'items') - Number(a.list.kind === 'items');
  if (items !== 0) return items;
  // uuid：DB 依 16 個位元組比較＝小寫十六進位字串的順序
  return compareCodePoints(a.list.id.toLowerCase(), b.list.id.toLowerCase());
}

/** 現在能報名：暫停營業的不算（DB：status = 'published' and 招商狀態 in ('open', 'always_open')） */
function canApply(v: StallSearchVenue): boolean {
  return v.status === 'published' && isRecruiting(v.recruitmentStatus);
}

/** 現在能報名的在前，快截止的先（DB：recruiting desc, case when recruiting then last_day end） */
function compareCanApply(a: StallSearchVenue, b: StallSearchVenue): number {
  const [x, y] = [canApply(a), canApply(b)];
  return x && y ? compareClosing(a.recruitmentLastDay, b.recruitmentLastDay) : Number(y) - Number(x);
}

function group(rows: { venue: StallSearchVenue; id: string }[], compare: (a: StallSearchVenue, b: StallSearchVenue) => number, limit: number): StallSearchGroup {
  const sorted = [...rows].sort(
    (a, b) => compare(a.venue, b.venue) || compareCodePoints(a.venue.name, b.venue.name) || compareCodePoints(a.id, b.id),
  );
  return {
    total: rows.length,
    recruiting: rows.filter((r) => canApply(r.venue)).length,
    venues: sorted.slice(0, limit).map((r) => r.venue),
  };
}

/**
 * 示意資料模式的「我要賣什麼」（與 DB search_stall_items 相同；參數不合格丟 StallSearchInputError）。
 * venues：所有場地（含草稿、已歇業：這裡依狀態篩，與 DB 一樣）；lists：所有清單。
 */
export function searchStallItemsLocal(
  venues: readonly StallSearchVenueRow[],
  lists: readonly StallSearchListRow[],
  query: string | null | undefined,
  opts: StallSearchOptions,
  countyExists: (code: string) => boolean,
): StallSearchResult {
  const { norm, countyCode, limit } = checkStallSearchInput(query, opts, countyExists);

  const cand = venues.filter((v) => isSearchable(v) && (countyCode === null || v.districtCode.slice(0, 5) === countyCode));
  const candIds = new Set(cand.map((v) => v.id));

  const byVenue = new Map<string, Evaluated[]>();
  for (const list of lists) {
    if (!candIds.has(list.venueId)) continue;
    const hits = list.items.filter((i) => normalizeZh(i.label).includes(norm));
    const verdict: Verdict = hits.length > 0 ? 'sold' : list.kind === 'items' && list.isComplete ? 'not_listed' : null;
    const e: Evaluated = {
      list,
      verdict,
      matchedStalls: hits.reduce((s, i) => s + i.stallCount, 0),
      matchedItems: hits.map((i) => ({ label: i.label, stallCount: i.stallCount })).sort(compareStallItems),
    };
    const arr = byVenue.get(list.venueId);
    if (arr) arr.push(e);
    else byVenue.set(list.venueId, [e]);
  }

  const sold: { venue: StallSearchVenue; id: string }[] = [];
  const notListed: { venue: StallSearchVenue; id: string }[] = [];
  const unknown: { venue: StallSearchVenue; id: string }[] = [];
  let noData = 0;
  for (const v of cand) {
    const evaluated = byVenue.get(v.id);
    if (!evaluated) {
      noData += 1;
      continue;
    }
    const pick = [...evaluated].sort(comparePick)[0];
    const l = pick.list;
    const venue: StallSearchVenue = {
      venueId: v.id,
      shortId: v.shortId,
      name: v.name,
      districtCode: v.districtCode,
      status: v.status,
      isDemo: v.isDemo,
      recruitmentStatus: v.recruitmentStatus,
      recruitmentLastDay: v.recruitmentLastDay,
      description: v.description,
      list: { kind: l.kind, isComplete: l.isComplete, asOf: l.asOf, totalStalls: l.totalStalls, vacantStalls: l.vacantStalls },
      matchedStalls: pick.matchedStalls,
      matchedItems: pick.matchedItems,
    };
    const row = { venue, id: v.id.toLowerCase() };
    if (pick.verdict === 'sold') sold.push(row);
    else if (pick.verdict === 'not_listed') notListed.push(row);
    else unknown.push(row);
  }

  // 各縣市有清單的場地數：不受縣市條件影響（畫面用來列「哪些縣市有資料」）
  const withLists = new Set(lists.map((l) => l.venueId));
  const perCounty = new Map<string, number>();
  for (const v of venues) {
    if (!isSearchable(v) || !withLists.has(v.id)) continue;
    const c = v.districtCode.slice(0, 5);
    perCounty.set(c, (perCounty.get(c) ?? 0) + 1);
  }
  const coverage = [...perCounty.entries()]
    .sort(([a], [b]) => compareCodePoints(a, b))
    .map(([code, n]) => ({ countyCode: code, venues: n }));

  return {
    sold: group(sold, (a, b) => b.matchedStalls - a.matchedStalls, limit),
    notListed: group(notListed, (a, b) => compareCanApply(a, b) || b.list.totalStalls - a.list.totalStalls, limit),
    unknown: group(unknown, compareCanApply, limit),
    noData,
    coverage,
  };
}
