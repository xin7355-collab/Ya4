import { describe, expect, it } from '@jest/globals';

import {
  LAST_UPDATE_NONE_TEXT,
  LAST_UPDATE_RESTORING_TEXT,
  lastDataUpdateAt,
  lastDataUpdateText,
  type CachedQuerySummary,
} from '@/lib/lastDataUpdate';

/** 台灣時間（+08:00）→ 毫秒 */
const tw = (iso: string) => Date.parse(`${iso}+08:00`);
const NOW = new Date(tw('2026-12-04T15:30:00'));

const q = (queryKey: readonly unknown[], dataUpdatedAt: number): CachedQuerySummary => ({ queryKey, dataUpdatedAt });
/** 和畫面一樣：管理員查詢（第一段 'staff'）不算 */
const isStaff = (key: readonly unknown[]) => key[0] === 'staff';
const none = () => false;

describe('lastDataUpdateAt：最新一份公開資料的時間', () => {
  it('沒有任何查詢 → null', () => {
    expect(lastDataUpdateAt([], isStaff)).toBeNull();
  });

  it('只有還沒拿到資料的查詢（0）→ null，不是 1970 年', () => {
    expect(lastDataUpdateAt([q(['county-counts'], 0), q(['venue', 'a'], 0)], isStaff)).toBeNull();
  });

  it('取最新的那一份（不是最舊：最舊的是離線橫幅的「更新於」）', () => {
    const queries = [
      q(['county-counts'], tw('2026-12-04T09:00:00')),
      q(['venue', 'a'], tw('2026-12-04T14:20:00')),
      q(['find-venues', {}], tw('2026-12-03T21:00:00')),
    ];
    expect(lastDataUpdateAt(queries, isStaff)).toBe(tw('2026-12-04T14:20:00'));
  });

  it('順序不影響結果', () => {
    const a = q(['county-counts'], tw('2026-12-04T09:00:00'));
    const b = q(['venue', 'a'], tw('2026-12-04T14:20:00'));
    expect(lastDataUpdateAt([a, b], isStaff)).toBe(lastDataUpdateAt([b, a], isStaff));
  });

  it('管理員查詢不算：剛登入管理員不會讓場地資料看起來像剛更新', () => {
    const queries = [
      q(['county-counts'], tw('2026-12-04T09:00:00')),
      q(['staff', 'step'], tw('2026-12-04T15:29:00')),
      q(['staff', 'admin', 'venues'], tw('2026-12-04T15:29:30')),
    ];
    expect(lastDataUpdateAt(queries, isStaff)).toBe(tw('2026-12-04T09:00:00'));
  });

  it('只有管理員查詢有資料 → null', () => {
    expect(lastDataUpdateAt([q(['staff', 'step'], tw('2026-12-04T15:29:00'))], isStaff)).toBeNull();
  });

  it('排除規則由呼叫端決定（不排除時管理員查詢也算）：證明上面的排除不是巧合', () => {
    expect(lastDataUpdateAt([q(['staff', 'step'], tw('2026-12-04T15:29:00'))], none)).toBe(tw('2026-12-04T15:29:00'));
  });

  it('NaN、負數當成沒有資料', () => {
    expect(lastDataUpdateAt([q(['venue', 'a'], Number.NaN), q(['venue', 'b'], -5)], none)).toBeNull();
    expect(lastDataUpdateAt([q(['venue', 'a'], Number.NaN), q(['venue', 'b'], tw('2026-12-04T10:00:00'))], none)).toBe(
      tw('2026-12-04T10:00:00'),
    );
  });
});

describe('lastDataUpdateText', () => {
  it('沒有資料 → 「還沒有讀過場地資料」', () => {
    expect(lastDataUpdateText(null, NOW, false)).toBe(LAST_UPDATE_NONE_TEXT);
    expect(LAST_UPDATE_NONE_TEXT).toBe('最後成功更新：還沒有讀過場地資料');
  });

  it('還在從手機讀出上次的快取 → 「讀取中…」，不先說「還沒有」（讀完才知道有沒有）', () => {
    expect(lastDataUpdateText(null, NOW, true)).toBe(LAST_UPDATE_RESTORING_TEXT);
    expect(LAST_UPDATE_RESTORING_TEXT).toBe('最後成功更新：讀取中…');
  });

  it('讀出快取的同時已經有新讀到的資料 → 直接顯示時間', () => {
    expect(lastDataUpdateText(tw('2026-12-04T15:29:00'), NOW, true)).toBe('最後成功更新：今天 15:29');
  });

  it.each<[string, string]>([
    ['2026-12-04T14:20:00', '最後成功更新：今天 14:20'],
    ['2026-12-03T23:59:00', '最後成功更新：昨天 23:59'],
    // 手機上的快取最多留 7 天：一週前的也要看得懂
    ['2026-11-28T08:05:00', '最後成功更新：11/28 08:05'],
    ['2025-12-31T23:00:00', '最後成功更新：2025/12/31'],
  ])('%s → %s', (at, text) => {
    expect(lastDataUpdateText(tw(at), NOW, false)).toBe(text);
  });

  it('過了午夜，同一個時間從「今天」變「昨天」（畫面用共用時鐘，換日會重算）', () => {
    const at = tw('2026-12-04T22:10:00');
    expect(lastDataUpdateText(at, new Date(tw('2026-12-04T23:59:00')), false)).toBe('最後成功更新：今天 22:10');
    expect(lastDataUpdateText(at, new Date(tw('2026-12-05T00:00:00')), false)).toBe('最後成功更新：昨天 22:10');
  });
});
