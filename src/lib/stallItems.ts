/**
 * 攤位營業項目的畫面文字（ADR-0020）：場地頁「攤位營業項目」區塊與「我要賣什麼」查詢共用。
 *
 * 寫法的原則（為什麼這樣寫）：
 * - 清冊是政府公開資料「某一天」的情形，不是現況：每份清單都寫資料日期；滿一年加「現況可能不同」。
 *   臺中市的清冊是 2018 年的，不寫年紀的話，攤販會以為是今天的樣子。
 * - 「清冊上沒有寫到」不是「沒人賣」：有些攤只寫「小吃」「其他」「雜貨」。分類攤數（蔬菜幾攤）與不完整的清單
 *   查不到時只能說「看不出來」。
 * - 營業項目照清冊原文顯示（可能含攤名或品牌，例：「蕃薯潘地瓜球」），純文字，不另外建檔。
 */
import { formatDate, formatSpokenDate, isDateOnly, taipeiToday } from '@/lib/datetime';
import { venueRowView, type VenueRowView } from '@/lib/venueRow';
import { closedStatusOf } from '@/lib/venueStatus';
import type {
  SourceLicense,
  StallListItem,
  StallListKind,
  StallListSource,
  StallListSummary,
  StallSearchGroup,
  StallSearchResult,
  StallSearchVenue,
} from '@/types/domain';

/** 清單種類的名稱 */
export const STALL_LIST_KIND_LABEL: Readonly<Record<StallListKind, string>> = {
  items: '逐攤營業項目',
  categories: '分類攤數',
};

/** 場地頁先列幾項營業項目（其餘按「顯示全部」） */
export const STALL_ITEMS_COLLAPSED = 10;

/** 查詢結果每個場地最多列幾個符合的營業項目原文（其餘寫「等 N 種」） */
export const MATCHED_ITEMS_SHOWN = 3;

/** 畫面上引用查詢字時最多顯示幾個字（超過的用「…」） */
export const STALL_QUERY_SHOWN_CHARS = 20;

/** asOf 到 today 滿幾年（'YYYY-MM-DD' 字串比較；asOf 在今天之後（手機時間不準）算 0） */
export function fullYearsBetween(asOf: string, today: string): number {
  if (!isDateOnly(asOf) || !isDateOnly(today) || asOf >= today) return 0;
  const years = Number(today.slice(0, 4)) - Number(asOf.slice(0, 4));
  // 還沒到今年的同一天就少算一年（2/29 的清單：平年 3/1 才算滿一年）
  return today.slice(5) < asOf.slice(5) ? years - 1 : years;
}

/** 清單滿一年就提醒「現況可能不同」 */
export function isStallListOld(asOf: string, today: string): boolean {
  return fullYearsBetween(asOf, today) >= 1;
}

function ageText(asOf: string, today: string): string | null {
  const years = fullYearsBetween(asOf, today);
  return years >= 1 ? `${years} 年前，現況可能不同` : null;
}

/** 「資料日期 2018/04/09・8 年前，現況可能不同」；不滿一年只寫日期 */
export function stallListDateLine(asOf: string, today: string): string {
  const age = ageText(asOf, today);
  return `資料日期 ${formatDate(asOf)}${age ? `・${age}` : ''}`;
}

/** 給 VoiceOver 念的版本（「2018/04/09」念出來是一串數字與斜線） */
export function stallListDateSpoken(asOf: string, today: string): string {
  const age = ageText(asOf, today);
  return `資料日期 ${isDateOnly(asOf) ? formatSpokenDate(asOf) : asOf}${age ? `，${age}` : ''}`;
}

/** 「清單上 265 攤，另有空攤 21 攤」／「清單只列出 3 攤（不是全部）」／「共 300 攤」 */
export function stallListCountLine(list: StallListSummary): string {
  const vacant = list.vacantStalls != null && list.vacantStalls > 0 ? `，另有空攤 ${list.vacantStalls} 攤` : '';
  if (list.kind === 'categories') return `共 ${list.totalStalls} 攤${vacant}`;
  if (!list.isComplete) return `清單只列出 ${list.totalStalls} 攤（不是全部）${vacant}`;
  return `清單上 ${list.totalStalls} 攤${vacant}`;
}

/** 清單看不出「沒人賣」時的說明；完整的逐攤清單是 null */
export function stallListNote(list: Pick<StallListSummary, 'kind' | 'isComplete'>): string | null {
  if (list.kind === 'categories') {
    return '這份資料只有分類攤數（例：蔬菜幾攤），分不到單一品項：查不到某一項，不代表沒有人賣。';
  }
  if (!list.isComplete) return '這份清單只列出部分攤位：沒列到的，不代表沒有人賣。';
  return null;
}

/** 「通訊行 32 攤」 */
export function stallItemLine(item: StallListItem): string {
  return `${item.label} ${item.stallCount} 攤`;
}

/** 授權的顯示名稱（attribution_text 沒寫時用） */
const LICENSE_TEXT: Readonly<Partial<Record<SourceLicense, string>>> = {
  ogdl_tw_v1: '依政府資料開放授權條款第1版提供',
  cc_by: '依 CC BY 授權提供',
};

/**
 * 出處一行：有授權標示（attribution_text）就照寫——政府資料開放授權條款要求顯示的就是這段；
 * 沒有的話組成「發布單位「標題」」＋授權。
 */
export function stallListSourceLine(source: StallListSource | null): string | null {
  if (!source) return null;
  if (source.attributionText) return source.attributionText;
  const who = source.publisher ? `${source.publisher}「${source.title}」` : `「${source.title}」`;
  const license = LICENSE_TEXT[source.license];
  return license ? `${who}，${license}` : who;
}

/** 開得了的資料網址：只給 https://（CLAUDE.md §6）；來源網址優先，沒有再用資料集網址 */
export function stallListLink(list: { source: StallListSource | null; datasetUrl: string }): string | null {
  const isHttps = (u: string | null | undefined): u is string => typeof u === 'string' && /^https:\/\/\S+$/i.test(u);
  if (isHttps(list.source?.url)) return list.source.url;
  return isHttps(list.datasetUrl) ? list.datasetUrl : null;
}

/** 畫面上引用的查詢字：「地瓜球」；超過 20 字截短加「…」（以 code point 計，不切半個 emoji） */
export function stallQueryShown(text: string): string {
  const chars = Array.from(text.trim());
  return chars.length > STALL_QUERY_SHOWN_CHARS ? `${chars.slice(0, STALL_QUERY_SHOWN_CHARS).join('').trimEnd()}…` : chars.join('');
}

export type StallSearchGroupKey = 'sold' | 'notListed' | 'unknown';

/** 三組的標題（順序＝畫面由上到下） */
export const STALL_SEARCH_GROUPS: readonly { key: StallSearchGroupKey; title: string }[] = [
  { key: 'sold', title: '清冊上有人賣' },
  { key: 'notListed', title: '清冊上沒有寫到' },
  { key: 'unknown', title: '資料看不出來' },
];

/** 摘要裡的短說法（「10 個場地的清冊上有人賣、33 個沒有寫到、103 個看不出來」） */
const SUMMARY_WORD: Readonly<Record<StallSearchGroupKey, string>> = {
  sold: '有人賣',
  notListed: '沒有寫到',
  unknown: '看不出來',
};

/** 每組標題下的說明。沒有寫到、看不出來那兩組，現在能報名的排在最前面，有才說 */
export function stallSearchGroupNote(
  key: StallSearchGroupKey,
  queryText: string,
  { recruiting }: Pick<StallSearchGroup, 'recruiting'>,
): string {
  const q = stallQueryShown(queryText);
  const first = recruiting > 0 ? `其中 ${recruiting} 個現在能報名，排在最前面。` : '';
  switch (key) {
    case 'sold':
      return `依清冊上賣「${q}」的攤數排序。營業項目照清冊原文列出，可能含攤名。`;
    case 'notListed':
      return `這些場地的完整清冊上沒有寫到「${q}」，可能是機會，也可能只是寫法不同：有些攤只寫「小吃」「其他」「雜貨」。可以換個說法、或只打關鍵的兩三個字再查（例：地瓜球→地瓜）。${first}`;
    default:
      return `這些場地只有分類攤數（例：蔬菜幾攤），或清單只列出部分攤位，看不出有沒有人賣。${first}`;
  }
}

/** 查詢結果第一句：「「地瓜球」：8 個場地的清冊上有人賣、35 個沒有寫到、100 個看不出來。」 */
export function stallSearchSummary(queryText: string, r: StallSearchResult): string {
  const q = stallQueryShown(queryText);
  const listed = r.sold.total + r.notListed.total + r.unknown.total;
  if (listed === 0) {
    return r.noData > 0
      ? `這個範圍的 ${r.noData} 個場地都還沒有攤位清單，看不出有沒有人賣「${q}」。`
      : '這個範圍還沒有場地。';
  }
  return `「${q}」：${r.sold.total} 個場地的清冊上有人賣、${r.notListed.total} 個沒有寫到、${r.unknown.total} 個看不出來。`;
}

/**
 * 摘要下面一句：現在能報名的有幾個、在哪一組；都沒有是 null。
 * 正式資料在招攤位的多半只有分類攤數，落在最下面、預設收合的「資料看不出來」，不先說就不會有人往下找。
 */
export function stallRecruitingLine(r: Pick<StallSearchResult, StallSearchGroupKey>): string | null {
  const groups = STALL_SEARCH_GROUPS.filter((g) => r[g.key].recruiting > 0);
  if (groups.length === 0) return null;
  const n = groups.reduce((sum, g) => sum + r[g.key].recruiting, 0);
  // 只在一組：寫那一組的標題，往下捲找得到；好幾組：各寫幾個，用語和上面的摘要一樣
  const where =
    groups.length === 1
      ? `，${n > 1 ? '都' : ''}在「${groups[0].title}」那一組`
      : `：${groups.map((g) => `${SUMMARY_WORD[g.key]} ${r[g.key].recruiting} 個`).join('、')}`;
  return `其中 ${n} 個現在能報名擺攤${where}。`;
}

/**
 * 沒有清單的場地數＋哪些縣市有清單：「另有 649 個場地還沒有攤位清單。目前有攤位清單的：臺北市 43、臺中市 35、臺南市 65 個場地。」
 * 全部的場地都沒有清單時，摘要已經講過，這裡不重複；全國都沒有清單時不列縣市。
 */
export function stallNoDataLine(
  r: Pick<StallSearchResult, 'sold' | 'notListed' | 'unknown' | 'noData' | 'coverage'>,
  countyName: (code: string) => string,
): string | null {
  const listed = r.sold.total + r.notListed.total + r.unknown.total;
  const parts: string[] = [];
  if (r.noData > 0 && listed > 0) parts.push(`另有 ${r.noData} 個場地還沒有攤位清單。`);
  if (r.coverage.length > 0) {
    parts.push(`目前有攤位清單的：${r.coverage.map((c) => `${countyName(c.countyCode)} ${c.venues}`).join('、')} 個場地。`);
  }
  return parts.length > 0 ? parts.join('') : null;
}

/** 符合的營業項目原文：「Q哥地瓜球 1 攤、蕃薯潘地瓜球 1 攤」；超過 3 種加「等 5 種」 */
export function matchedItemsLine(items: readonly StallListItem[]): string | null {
  if (items.length === 0) return null;
  const shown = items.slice(0, MATCHED_ITEMS_SHOWN).map(stallItemLine).join('、');
  return items.length > MATCHED_ITEMS_SHOWN ? `${shown}等 ${items.length} 種` : shown;
}

/** 查詢結果每個場地的主要一句（依所在的組） */
export function stallSearchVenueLine(key: StallSearchGroupKey, v: StallSearchVenue): string {
  const vacant = v.list.vacantStalls != null && v.list.vacantStalls > 0 ? `，空攤 ${v.list.vacantStalls} 攤` : '';
  switch (key) {
    case 'sold':
      return `${v.matchedStalls} 攤有賣（清單上共 ${v.list.totalStalls} 攤${vacant}）`;
    case 'notListed':
      return `清單上 ${v.list.totalStalls} 攤都沒有寫到${vacant}`;
    default:
      return v.list.kind === 'categories'
        ? `只有分類攤數（共 ${v.list.totalStalls} 攤）`
        : `清單只列出 ${v.list.totalStalls} 攤（不是全部）`;
  }
}

/** 資料日期的簡短版（查詢結果每列用）：「2018/04/09 的清單・8 年前，現況可能不同」 */
export function stallSearchDateLine(asOf: string, today: string): string {
  const age = ageText(asOf, today);
  return `${formatDate(asOf)} 的清單${age ? `・${age}` : ''}`;
}

/** 給 VoiceOver 念的版本：「2018 年 4 月 9 日的清單，8 年前，現況可能不同」 */
export function stallSearchDateSpoken(asOf: string, today: string): string {
  const age = ageText(asOf, today);
  return `${isDateOnly(asOf) ? formatSpokenDate(asOf) : asOf}的清單${age ? `，${age}` : ''}`;
}

/**
 * 查詢結果的一列：和收藏、搜尋結果同一套（src/lib/venueRow.ts），中間多寫幾攤有賣、清冊怎麼寫、清單多舊。
 * 結果只會有營業中與暫停營業的場地（search_stall_items）。
 */
export function stallSearchRowView(key: StallSearchGroupKey, v: StallSearchVenue, area: string, now: Date): VenueRowView {
  const matched = key === 'sold' ? matchedItemsLine(v.matchedItems) : null;
  const today = taipeiToday(now);
  return venueRowView(
    {
      name: v.name,
      area,
      isDemo: v.isDemo,
      availability: closedStatusOf(v.status) ?? 'open',
      now: v,
      lines: [
        { text: stallSearchVenueLine(key, v), tone: 'main' },
        ...(matched ? [{ text: `清冊上寫：${matched}` }] : []),
        {
          text: stallSearchDateLine(v.list.asOf, today),
          spoken: stallSearchDateSpoken(v.list.asOf, today),
          ...(isStallListOld(v.list.asOf, today) ? { tone: 'alert' as const } : {}),
        },
      ],
    },
    now,
  );
}
