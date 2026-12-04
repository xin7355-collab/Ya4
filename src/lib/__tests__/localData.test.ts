/**
 * 「我的 → 本機資料」清除快取、清除收藏的文字與狀態（APP_SPEC §4.9：各自確認；清除快取不會清掉收藏）。
 */
import { describe, expect, it } from '@jest/globals';

import {
  CLEAR_CACHE_TITLE,
  CLEAR_FAVORITES_TITLE,
  clearCacheResult,
  clearCacheView,
  clearFavoritesResult,
  clearFavoritesView,
} from '@/lib/localData';

describe('清除快取', () => {
  it('平常可以按；說明會刪什麼、收藏不會被清除', () => {
    const v = clearCacheView(false);
    expect(v.disabled).toBe(false);
    expect(v.subtitle).toContain('場地資料');
    expect(v.subtitle).toContain('收藏不會被清除');
    expect(v.confirmDetail).toContain('收藏不會被清除');
  });

  it('確認區提醒沒有網路的後果；確認按鈕和標題同一個詞', () => {
    const v = clearCacheView(false);
    expect(v.confirmTitle).toBe('確定要清除快取嗎？');
    expect(v.confirmDetail).toContain('沒有網路');
    expect(v.confirmLabel).toBe(CLEAR_CACHE_TITLE);
  });

  it('還在從手機讀出上次的資料：先不給按，並說明原因（不是壞掉）', () => {
    const v = clearCacheView(true);
    expect(v.disabled).toBe(true);
    expect(v.subtitle).toContain('稍候');
  });

  it('結果：成功說明正在重新讀取；失敗請使用者再按一次', () => {
    expect(clearCacheResult(true)).toEqual({ ok: true, message: '已清除快取，正在重新讀取最新資料。' });
    const failed = clearCacheResult(false);
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain('再按一次');
  });
});

describe('清除收藏', () => {
  it('有收藏：可以按，說明有幾個、不能復原；確認按鈕寫出數量', () => {
    const v = clearFavoritesView('ready', 3);
    expect(v.disabled).toBe(false);
    expect(v.subtitle).toBe('清除這支手機上的 3 個收藏，清除後不能復原。');
    expect(v.confirmTitle).toBe('確定要清除 3 個收藏嗎？');
    expect(v.confirmDetail).toContain('不能復原');
    expect(v.confirmLabel).toBe('清除 3 個收藏');
  });

  it('沒有收藏：不能按，說「還沒有收藏」', () => {
    const v = clearFavoritesView('ready', 0);
    expect(v.disabled).toBe(true);
    expect(v.subtitle).toBe('這支手機上還沒有收藏。');
  });

  it('數量異常（負數）也當成沒有收藏', () => {
    expect(clearFavoritesView('ready', -1).disabled).toBe(true);
  });

  it('讀取中、讀取失敗：不能按，而且說明原因；讀取失敗不能說成「沒有收藏」（ADR-0009）', () => {
    const loading = clearFavoritesView('loading', 0);
    expect(loading.disabled).toBe(true);
    expect(loading.subtitle).toContain('讀取中');

    const error = clearFavoritesView('error', 0);
    expect(error.disabled).toBe(true);
    expect(error.subtitle).toContain('重試');
    expect(error.subtitle).not.toContain('還沒有收藏');
  });

  it('讀取中、讀取失敗時，就算記憶體裡有數量也不能按', () => {
    expect(clearFavoritesView('loading', 5).disabled).toBe(true);
    expect(clearFavoritesView('error', 5).disabled).toBe(true);
  });

  it('結果：成功寫出清除幾個；寫入失敗說收藏都還在', () => {
    expect(clearFavoritesResult(true, 3)).toEqual({ ok: true, message: '已清除 3 個收藏。' });
    const failed = clearFavoritesResult(false, 3, 'save_failed');
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain('收藏都還在');
    expect(failed.message).toContain('再按一次');
  });

  it('結果：還不能清（讀取中、讀取失敗）各自說明；不明原因當成寫入失敗', () => {
    expect(clearFavoritesResult(false, 0, 'not_ready').message).toContain('讀取中');
    expect(clearFavoritesResult(false, 0, 'load_failed').message).toContain('重試');
    expect(clearFavoritesResult(false, 2, null).message).toBe(clearFavoritesResult(false, 2, 'save_failed').message);
    expect(clearFavoritesResult(false, 2).message).toBe(clearFavoritesResult(false, 2, 'save_failed').message);
  });

  it('用詞一致：標題、按鈕、結果都說「清除」，不混用刪除、移除', () => {
    const texts = [
      CLEAR_CACHE_TITLE,
      CLEAR_FAVORITES_TITLE,
      ...Object.values(clearFavoritesView('ready', 2)).filter((x): x is string => typeof x === 'string'),
      clearFavoritesResult(true, 2).message,
      clearFavoritesResult(false, 2, 'save_failed').message,
      clearCacheView(false).confirmLabel,
      clearCacheResult(true).message,
    ];
    for (const t of texts) {
      expect(t).not.toMatch(/刪除|移除/);
    }
    expect(CLEAR_FAVORITES_TITLE).toBe('清除收藏');
  });
});
