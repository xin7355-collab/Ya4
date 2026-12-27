import { describe, expect, it } from '@jest/globals';

import { RATE_LIMIT_MESSAGE } from '@/lib/apiError';
import {
  OFFLINE_NO_DATA_TEXT,
  STALE_TEXT,
  bannerShowsRetry,
  formatUpdatedAt,
  isOfflineError,
  networkBannerModel,
  networkBannerText,
  oldFilesBannerModel,
  shouldRefetchOnRetry,
  type BannerQuery,
} from '@/lib/networkBanner';
import { RepositoryError } from '@/services/repositories/types';

/** 台灣時間（+08:00）→ 毫秒 */
const tw = (iso: string) => Date.parse(`${iso}+08:00`);
const NOW = new Date(tw('2026-12-04T15:30:00'));

const ok = (at: number): BannerQuery => ({ status: 'success', fetchStatus: 'idle', dataUpdatedAt: at, error: null });
const failedWithData = (at: number, error: unknown): BannerQuery => ({
  status: 'error',
  fetchStatus: 'idle',
  dataUpdatedAt: at,
  error,
});
const failedNoData = (error: unknown): BannerQuery => ({ status: 'error', fetchStatus: 'idle', dataUpdatedAt: 0, error });
const loading: BannerQuery = { status: 'pending', fetchStatus: 'fetching', dataUpdatedAt: 0, error: null };

const NETWORK = new RepositoryError('Network request failed', 0, null);
const SERVER = new RepositoryError('service unavailable', 503, null);
const RATE = new RepositoryError('too many', 429, 'PT429');
const ABORTED = Object.assign(new Error('AbortError'), { name: 'AbortError' });

describe('networkBannerModel：離線', () => {
  it('沒有傳資料（「我的」這類不用網路的頁）：離線、沒有更新時間', () => {
    expect(networkBannerModel(false, [])).toEqual({ kind: 'offline', updatedAt: null });
  });

  it('資料還沒載入：一樣沒有更新時間（不說「顯示上次儲存的資料」）', () => {
    expect(networkBannerModel(false, [loading, failedNoData(NETWORK)])).toEqual({ kind: 'offline', updatedAt: null });
  });

  it('有資料：用資料的更新時間；離線時重新整理失敗也一樣', () => {
    const at = tw('2026-12-04T14:20:00');
    expect(networkBannerModel(false, [ok(at)])).toEqual({ kind: 'offline', updatedAt: at });
    expect(networkBannerModel(false, [failedWithData(at, NETWORK)])).toEqual({ kind: 'offline', updatedAt: at });
  });

  it('好幾份資料：取最舊的那一份（寧可說得舊一點）', () => {
    const older = tw('2026-12-03T09:00:00');
    const newer = tw('2026-12-04T14:20:00');
    expect(networkBannerModel(false, [ok(newer), loading, ok(older)])).toEqual({ kind: 'offline', updatedAt: older });
  });
});

describe('networkBannerModel：有網路', () => {
  it('都正常、或還在載入：不顯示', () => {
    expect(networkBannerModel(true, [])).toBeNull();
    expect(networkBannerModel(true, [ok(tw('2026-12-04T14:20:00')), loading])).toBeNull();
  });

  it('完全沒有資料的失敗：不顯示（交給全頁錯誤，不重複說）', () => {
    expect(networkBannerModel(true, [failedNoData(SERVER)])).toBeNull();
  });

  it('手上有舊資料、重新整理失敗（伺服器暫停、連不上）：資料暫時無法更新', () => {
    const at = tw('2026-12-04T14:20:00');
    expect(networkBannerModel(true, [failedWithData(at, SERVER)])).toEqual({ kind: 'stale', rateLimited: false });
    expect(networkBannerModel(true, [ok(at), failedWithData(at, NETWORK)])).toEqual({
      kind: 'stale',
      rateLimited: false,
    });
  });

  it('限流（PT429）：另外標示', () => {
    const at = tw('2026-12-04T14:20:00');
    expect(networkBannerModel(true, [failedWithData(at, RATE)])).toEqual({ kind: 'stale', rateLimited: true });
    expect(networkBannerModel(true, [failedWithData(at, SERVER), failedWithData(at, RATE)])).toEqual({
      kind: 'stale',
      rateLimited: true,
    });
  });

  it('被取消的請求（換條件、離開畫面）不算失敗', () => {
    expect(networkBannerModel(true, [failedWithData(tw('2026-12-04T14:20:00'), ABORTED)])).toBeNull();
  });

  it('失敗過、正在重讀（恢復連線自動重抓、按了重試）：先不顯示，重讀失敗了再出現', () => {
    const at = tw('2026-12-04T14:20:00');
    const refetching: BannerQuery = { ...failedWithData(at, NETWORK), fetchStatus: 'fetching' };
    expect(networkBannerModel(true, [refetching])).toBeNull();
    expect(networkBannerModel(true, [refetching, failedWithData(at, SERVER)])).toEqual({
      kind: 'stale',
      rateLimited: false,
    });
    // 離線時照樣說離線（重讀一定失敗）
    expect(networkBannerModel(false, [refetching])).toEqual({ kind: 'offline', updatedAt: at });
  });
});

describe('oldFilesBannerModel（網頁版的資料檔太久沒有換新）', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = NOW.getTime();

  it('三天內都不說；滿三天才說是哪一天整理的，不放重試（按了一樣是舊的）', () => {
    expect(oldFilesBannerModel(now - 3 * DAY + 1, NOW)).toBeNull();
    const model = oldFilesBannerModel(now - 3 * DAY, NOW);
    expect(model).toEqual({ kind: 'oldFiles', generatedAt: now - 3 * DAY });
    expect(networkBannerText(model!, NOW)).toMatch(/^這裡的資料是 12\/1 \d\d:\d\d 整理的，之後的變動還沒有更新進來$/);
    expect(bannerShowsRetry(model!)).toBe(false);
  });

  it('其他版本（沒有整理時間）、手機時間比整理時間早：不說', () => {
    expect(oldFilesBannerModel(null, NOW)).toBeNull();
    expect(oldFilesBannerModel(now + DAY, NOW)).toBeNull();
  });
});

describe('formatUpdatedAt（台灣時間）', () => {
  it.each<[string, string]>([
    ['2026-12-04T14:20:00', '今天 14:20'],
    ['2026-12-04T00:00:00', '今天 00:00'],
    ['2026-12-03T23:59:00', '昨天 23:59'],
    ['2026-12-03T00:05:00', '昨天 00:05'],
    ['2026-12-02T09:00:00', '12/2 09:00'],
    ['2026-01-01T08:00:00', '1/1 08:00'],
    ['2025-12-31T23:00:00', '2025/12/31'],
  ])('%s → %s', (at, text) => {
    expect(formatUpdatedAt(tw(at), NOW)).toBe(text);
  });

  it('換日看台灣日期，不看 UTC：UTC 同一天、台灣已經是隔天', () => {
    // 台灣 12/4 00:30＝UTC 12/3 16:30；現在台灣 12/4 01:00＝UTC 12/3 17:00
    const now = new Date(tw('2026-12-04T01:00:00'));
    expect(formatUpdatedAt(tw('2026-12-04T00:30:00'), now)).toBe('今天 00:30');
    expect(formatUpdatedAt(tw('2026-12-03T23:30:00'), now)).toBe('昨天 23:30');
  });

  it('跨年：1/1 看 12/31 是「昨天」', () => {
    expect(formatUpdatedAt(tw('2026-12-31T22:00:00'), new Date(tw('2027-01-01T08:00:00')))).toBe('昨天 22:00');
  });
});

describe('networkBannerText', () => {
  it('離線、有資料：說明顯示的是上次儲存的資料與更新時間', () => {
    expect(networkBannerText({ kind: 'offline', updatedAt: tw('2026-12-04T14:20:00') }, NOW)).toBe(
      '目前離線，顯示上次儲存的資料（更新於 今天 14:20）',
    );
  });

  it('離線、沒有資料', () => {
    expect(networkBannerText({ kind: 'offline', updatedAt: null }, NOW)).toBe(OFFLINE_NO_DATA_TEXT);
    expect(OFFLINE_NO_DATA_TEXT).toBe('目前離線，連上網路後會自動更新');
  });

  it('資料暫時無法更新；限流', () => {
    expect(networkBannerText({ kind: 'stale', rateLimited: false }, NOW)).toBe(STALE_TEXT);
    expect(STALE_TEXT).toBe('資料暫時無法更新，顯示上次儲存的資料');
    expect(networkBannerText({ kind: 'stale', rateLimited: true }, NOW)).toBe(RATE_LIMIT_MESSAGE);
  });
});

describe('bannerShowsRetry：限流時不放重試', () => {
  it.each<[string, Parameters<typeof bannerShowsRetry>[0], boolean]>([
    ['離線', { kind: 'offline', updatedAt: null }, true],
    ['資料暫時無法更新', { kind: 'stale', rateLimited: false }, true],
    ['限流', { kind: 'stale', rateLimited: true }, false],
  ])('%s → %s', (_label, model, shown) => {
    expect(bannerShowsRetry(model)).toBe(shown);
  });
});

describe('isOfflineError：全頁錯誤要不要改說「目前離線」', () => {
  it('連不上伺服器、而且手機確實離線', () => {
    expect(isOfflineError(NETWORK, false)).toBe(true);
    expect(isOfflineError(new TypeError('Failed to fetch'), false)).toBe(true);
  });

  it('有網路卻連不上（伺服器的問題）：照舊說請檢查連線', () => {
    expect(isOfflineError(NETWORK, true)).toBe(false);
  });

  it('其他錯誤（伺服器錯誤、限流、找不到）不改', () => {
    expect(isOfflineError(SERVER, false)).toBe(false);
    expect(isOfflineError(RATE, false)).toBe(false);
    expect(isOfflineError(new RepositoryError('gone', 404, 'PT404'), false)).toBe(false);
  });
});

describe('shouldRefetchOnRetry：按「重試」時重讀哪些查詢', () => {
  it('讀過的（成功、失敗，不論手上有沒有資料）重讀', () => {
    expect(shouldRefetchOnRetry(ok(tw('2026-12-04T14:20:00')))).toBe(true);
    expect(shouldRefetchOnRetry(failedWithData(tw('2026-12-04T14:20:00'), NETWORK))).toBe(true);
    expect(shouldRefetchOnRetry(failedNoData(NETWORK))).toBe(true);
  });

  it('pending 的不重讀（正在讀，或還沒啟用：refetch 會無視 enabled 拿空條件去打 API）', () => {
    expect(shouldRefetchOnRetry(loading)).toBe(false);
  });
});
