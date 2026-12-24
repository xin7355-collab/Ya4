/**
 * 場地頁「資料來源」區（APP_SPEC §4.4「列出每筆來源：類型、發布單位、標題、擷取日期、連結、授權標示」）。
 *
 * 場地頁上每一段資料各有自己的來源：場地基本資料、營業時段、休市、攤位費方案、招商。同一個來源只列一次，後面寫
 * 「用於：攤位費、招商」，攤販才分得出哪一段是從哪裡來的（以前只列場地本身那一筆：攤位費明明抄自另一份招商公告，
 * 頁面上也看不出來，攤販要查證不知道去哪裡查）。
 * - 只算畫面上列出來的資料：已結束的時段與方案不顯示（與 publicSessions／publicFeePlans 同一條線）、
 *   休市只列今天起 60 天內的（upcomingClosures），其他的來源也不列，免得攤販去看一份已經不適用的舊公告。
 * - 順序：照頁面由上到下第一次用到的先後（場地基本資料 → 營業時段 → 休市 → 攤位費 → 招商）。
 * - 連結只給 https://（CLAUDE.md §6）：資料表允許 http://，這種來源照樣列出標題與發布單位，只是不給點。
 * - null（沒有記錄來源）與 undefined（這次沒讀來源，例如這版之前存在手機裡的快取）都略過：
 *   列得出來的才列，不寫「沒有來源」冤枉那筆資料。
 */
import { upcomingClosures } from '@/lib/closures';
import { formatDate, isDateOnly, type Period } from '@/lib/datetime';
import { publicFeePlans } from '@/lib/fee';
import { formatDateTw } from '@/lib/freshness';
import { publicSessions } from '@/lib/schedule';
import { isHttpsLink } from '@/lib/venueActions';
import type { DataSourceRef, SourceKind, StallFeePlan, VenueSession } from '@/types/domain';

/** 來源類型（data_sources.kind）的顯示文字 */
export const SOURCE_KIND_LABEL: Readonly<Record<SourceKind, string>> = {
  gov_open_data: '政府開放資料',
  official_site: '官方網站',
  official_social: '官方社群',
  organizer_notice: '主辦單位公告',
  news: '新聞報導',
  field_visit: '實地訪查',
  phone_call: '電話確認',
  user_submission: '使用者投稿',
  partner: '合作夥伴',
  other: '其他',
};

/** 來源用在場地頁的哪一段（順序＝頁面由上到下） */
export type SourceUse = 'venue_core' | 'venue_session' | 'venue_closure' | 'stall_fee' | 'recruitment';

export const SOURCE_USE_LABEL: Readonly<Record<SourceUse, string>> = {
  venue_core: '場地基本資料',
  venue_session: '營業時段',
  venue_closure: '休市',
  stall_fee: '攤位費',
  recruitment: '招商',
};

export interface VenueSourceEntry {
  id: string;
  /** 來源標題（data_sources.title） */
  title: string;
  /** 「主辦單位公告・臺中市某某自治會」；沒有發布單位就只有類型 */
  kindLine: string;
  /** 「用於：營業時段、攤位費」 */
  usedFor: string;
  /** 「擷取日期：2026/11/18」；沒有記錄是 null */
  retrievedLine: string | null;
  /** 授權標示（data_sources.attribution_text）；沒有是 null */
  attribution: string | null;
  /** 來源網頁；只有 https:// 才有，其餘 null（不給點） */
  url: string | null;
}

interface WithSource {
  source?: DataSourceRef | null;
}

export interface VenueSourcesInput {
  /** 場地基本資料的來源 */
  source: DataSourceRef | null;
  sessions: readonly (Pick<VenueSession, 'validFrom' | 'validUntil'> & WithSource)[];
  /** 例外休市；undefined＝這次沒讀到休市（舊快取），一筆都不算 */
  closures?: readonly (Period & WithSource)[];
  feePlans: readonly (Pick<StallFeePlan, 'validFrom' | 'validUntil'> & WithSource)[];
  /** 招商全部都會顯示（RecruitmentSection 不篩），來源也全部算 */
  recruitments: readonly WithSource[];
}

/**
 * 場地頁「資料來源」區要列的來源（去重、照頁面順序）。
 * today：台灣日期 'YYYY-MM-DD'，與營業時段、攤位費模組用同一個（場地頁的 toTaipeiClock(now).date）。
 */
export function venueSourceEntries(venue: VenueSourcesInput, today: string): VenueSourceEntry[] {
  // Map 依加入順序列舉：第一次用到的先後就是頁面順序
  const byId = new Map<string, { source: DataSourceRef; uses: Set<SourceUse> }>();
  const add = (source: DataSourceRef | null | undefined, use: SourceUse) => {
    if (!source) return;
    const seen = byId.get(source.id);
    if (seen) {
      seen.uses.add(use);
      return;
    }
    byId.set(source.id, { source, uses: new Set([use]) });
  };

  add(venue.source, 'venue_core');
  for (const { session } of publicSessions(venue.sessions, today)) add(session.source, 'venue_session');
  for (const closure of upcomingClosures(venue.closures ?? [], today)) add(closure.source, 'venue_closure');
  for (const { plan } of publicFeePlans(venue.feePlans, today)) add(plan.source, 'stall_fee');
  for (const r of venue.recruitments) add(r.source, 'recruitment');

  return Array.from(byId.values(), ({ source, uses }) => toEntry(source, uses));
}

/**
 * 「暫停營業／已歇業」橫幅的最後一行，沒有確認時間的時候用：
 * 「依據：新聞報導「某某夜市結束營業」（某某日報）。還沒有人打電話或到現場確認。」
 *
 * 為什麼要有：歇業可能是照新聞報導或官方公告標的（寫入包的歇業註記，ADR-0017 補充二十六），沒有人打電話或到現場
 * 確認過，所以沒有確認時間。只寫「已歇業」，攤販會以為有人確認過；寫出憑哪一份、還沒人確認，才知道要不要再問一次。
 * 標歇業時場地的資料來源就換成那一份，所以直接用場地的來源；全文連結在下面的「資料來源」區。
 * - 有確認時間（App「下架」、「仍正確」）回 null：橫幅寫哪天確認的（venueStatus 的 closureConfirmedLine）。
 * - 沒讀到來源（這版之前存在手機裡的快取）也回 null：不寫說不出是哪一份的「依據」。
 */
export function closureBasisLine(source: DataSourceRef | null | undefined, verifiedAt: string | null): string | null {
  if (verifiedAt || !source) return null;
  const kind = SOURCE_KIND_LABEL[source.kind] ?? SOURCE_KIND_LABEL.other;
  // 報導標題常有「」：放進「」裡面要換成『』
  const title = source.title.trim().replace(/「/g, '『').replace(/」/g, '』');
  const publisher = source.publisher?.trim();
  return `依據：${kind}${title ? `「${title}」` : ''}${publisher ? `（${publisher}）` : ''}。還沒有人打電話或到現場確認。`;
}

function toEntry(source: DataSourceRef, uses: ReadonlySet<SourceUse>): VenueSourceEntry {
  // 資料庫的 kind 是 enum，但讀回來沒有逐一檢查：認不得的值當成「其他」，不顯示 undefined
  const kind = SOURCE_KIND_LABEL[source.kind] ?? SOURCE_KIND_LABEL.other;
  const publisher = source.publisher?.trim() || null;
  const retrieved = source.retrievedAt ? formatDateTw(source.retrievedAt) : null;
  // 固定照頁面順序寫（不依賴加入的先後）：同一個來源用在攤位費與招商，一律寫「攤位費、招商」
  const usedFor = (Object.keys(SOURCE_USE_LABEL) as SourceUse[])
    .filter((u) => uses.has(u))
    .map((u) => SOURCE_USE_LABEL[u])
    .join('、');
  return {
    id: source.id,
    // 資料表 title 必填；讀回來是空字串（欄位缺漏）時寫成「未命名的來源」，不留一行空白
    title: source.title.trim() || '未命名的來源',
    kindLine: publisher ? `${kind}・${publisher}` : kind,
    usedFor: `用於：${usedFor}`,
    retrievedLine: retrieved && isDateOnly(retrieved) ? `擷取日期：${formatDate(retrieved)}` : null,
    attribution: source.attributionText?.trim() || null,
    url: isHttpsLink(source.url) ? source.url : null,
  };
}
