/**
 * 清單的先後（純函式）：沒有照距離排的時候，對攤販最有用的排前面。
 *
 * 誰在用：「找攤位」沒開定位時、首頁的清單（同一區裡）、鄉鎮市區頁的清單。與 DB `public.find_venues` 是同一套規則，
 * 共用案例 fixtures/find_cases.json 兩邊一起跑；公開的排序政策在 src/constants/policies.ts，改這裡要一起改。
 *
 * 分四段，同一段照名稱（字碼順序），同名再照 id：
 * - 0 現在能報名（招商中、常態招商）：快截止的在前，沒有截止日的在後
 * - 1 有攤位費（場地頁列得出來的方案）
 * - 2 知道每週哪幾天營業
 * - 3 其他
 *
 * 以前只照名稱：正式資料 1,160 個場地，第一頁 20 筆裡沒有一個在招商、只有 3 個有攤位費（2026-12-27）。
 * 只看資料有沒有，不看合法性類別與可信度，也沒有付費排序。
 */
import { isRecruiting } from '@/lib/recruitment';
import type { FoundVenue } from '@/types/domain';

/** 決定先後要用到的欄位；選填的沒有值＝不知道（還沒更新的資料庫、手機裡存的舊清單），當成沒有 */
export type VenueOrderFields = Pick<FoundVenue, 'id' | 'name' | 'recruitmentStatus' | 'recruitmentLastDay' | 'hasFeePlan'> &
  Partial<Pick<FoundVenue, 'weekdays'>>;

/** 排在第幾段（0 最前面） */
export function venueRank(v: Omit<VenueOrderFields, 'id' | 'name'>): 0 | 1 | 2 | 3 {
  if (isRecruiting(v.recruitmentStatus)) return 0;
  if (v.hasFeePlan) return 1;
  return v.weekdays && v.weekdays.length > 0 ? 2 : 3;
}

/** 字碼順序比較（與 PostgreSQL C collation 一致；不依賴執行環境的中文排序表） */
export function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 快截止的在前；沒有截止日的（常態招商、沒寫截止）在後 */
export function compareClosing(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return compareCodePoint(a, b);
}

/** 給 Array.sort 用：a 在前是負數 */
export function compareVenues(a: VenueOrderFields, b: VenueOrderFields): number {
  return (
    venueRank(a) - venueRank(b) ||
    // 只有招商中才有最後一天，其他段都是 null，不影響順序
    compareClosing(a.recruitmentLastDay, b.recruitmentLastDay) ||
    compareCodePoint(a.name, b.name) ||
    compareCodePoint(a.id, b.id)
  );
}
