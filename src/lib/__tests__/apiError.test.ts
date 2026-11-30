import { describe, expect, it } from '@jest/globals';

import {
  MAX_RETRY_DELAY_MS,
  RATE_LIMIT_MESSAGE,
  classifyApiError,
  isRetryableError,
  retryDelayMs,
  userErrorMessage,
} from '@/lib/apiError';

/** 與 RepositoryError 同形狀的錯誤（lib 不依賴 services） */
function pgError(status: number | null, code: string | null, message = 'x') {
  return Object.assign(new Error(message), { name: 'RepositoryError', status, code });
}

describe('classifyApiError：先看 code，再看 HTTP 狀態', () => {
  it('PT429 → 限流（不論 HTTP 狀態）；HTTP 429 也是', () => {
    expect(classifyApiError(pgError(429, 'PT429'))).toBe('rate_limited');
    expect(classifyApiError(pgError(500, 'PT429'))).toBe('rate_limited');
    expect(classifyApiError(pgError(429, null))).toBe('rate_limited');
  });

  it('PT404／PT409 → 用戶端錯誤', () => {
    expect(classifyApiError(pgError(404, 'PT404'))).toBe('not_found');
    expect(classifyApiError(pgError(409, 'PT409'))).toBe('conflict');
    expect(classifyApiError(pgError(400, 'PT400'))).toBe('invalid_input');
    expect(classifyApiError(pgError(418, 'PT418'))).toBe('client');
  });

  it('PostgREST 回 500 但語意是用戶端錯誤：P0002 找不到、55000 狀態不允許', () => {
    expect(classifyApiError(pgError(500, 'P0002'))).toBe('not_found');
    expect(classifyApiError(pgError(500, '55000'))).toBe('client');
  });

  it('SQLSTATE：22023 參數錯誤、42501 權限、23505 重複', () => {
    expect(classifyApiError(pgError(400, '22023'))).toBe('invalid_input');
    expect(classifyApiError(pgError(401, '42501'))).toBe('forbidden');
    expect(classifyApiError(pgError(403, '42501'))).toBe('forbidden');
    expect(classifyApiError(pgError(409, '23505'))).toBe('conflict');
    expect(classifyApiError(pgError(400, '23514'))).toBe('invalid_input');
  });

  it('PostgREST 自己的錯誤：連線／schema cache 是伺服器暫時錯誤，其他是用戶端錯誤', () => {
    expect(classifyApiError(pgError(503, 'PGRST001'))).toBe('server');
    expect(classifyApiError(pgError(503, 'PGRST002'))).toBe('server');
    expect(classifyApiError(pgError(404, 'PGRST205'))).toBe('client'); // 找不到視圖（新 migration 還沒套用）
    expect(classifyApiError(pgError(406, 'PGRST116'))).toBe('client');
    expect(classifyApiError(pgError(401, 'PGRST301'))).toBe('forbidden');
  });

  it('沒有 code：依 HTTP 狀態；status 0 是網路錯誤', () => {
    expect(classifyApiError(pgError(0, null, '讀取失敗：TypeError: Network request failed'))).toBe('network');
    expect(classifyApiError(pgError(500, null))).toBe('server');
    expect(classifyApiError(pgError(502, null))).toBe('server');
    expect(classifyApiError(pgError(503, null))).toBe('server');
    expect(classifyApiError(pgError(404, null))).toBe('not_found');
    expect(classifyApiError(pgError(400, null))).toBe('invalid_input');
    expect(classifyApiError(pgError(401, null))).toBe('forbidden');
  });

  it('不明 SQLSTATE 時退回看 HTTP 狀態（例：57014 statement timeout → 500）', () => {
    expect(classifyApiError(pgError(500, '57014'))).toBe('server');
  });

  it('空字串 code（supabase-js 網路錯誤）視同沒有', () => {
    expect(classifyApiError(pgError(0, ''))).toBe('network');
  });

  it('沒有狀態的一般錯誤：依訊息判斷網路錯誤，其餘 unknown', () => {
    expect(classifyApiError(new TypeError('Network request failed'))).toBe('network');
    expect(classifyApiError(new TypeError('Failed to fetch'))).toBe('network');
    expect(classifyApiError(new Error('network'))).toBe('network');
    expect(classifyApiError(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toBe('network');
    expect(classifyApiError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe('unknown');
    expect(classifyApiError(null)).toBe('unknown');
    expect(classifyApiError('boom')).toBe('unknown');
  });

  it('取消的請求', () => {
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(classifyApiError(abort)).toBe('aborted');
    expect(classifyApiError(pgError(0, null, 'AbortError: The operation was aborted.'))).toBe('aborted');
  });
});

describe('isRetryableError：只重試網路錯誤與 5xx', () => {
  it('重試', () => {
    expect(isRetryableError(pgError(0, null))).toBe(true);
    expect(isRetryableError(pgError(500, null))).toBe(true);
    expect(isRetryableError(pgError(503, 'PGRST002'))).toBe(true);
    expect(isRetryableError(new TypeError('Network request failed'))).toBe(true);
  });

  it('不重試', () => {
    for (const e of [
      pgError(429, 'PT429'),
      pgError(429, null),
      pgError(404, 'PT404'),
      pgError(409, 'PT409'),
      pgError(400, '22023'),
      pgError(401, '42501'),
      pgError(500, 'P0002'),
      pgError(500, '55000'),
      pgError(404, 'PGRST205'),
      new TypeError('x is not a function'),
    ]) {
      expect(isRetryableError(e)).toBe(false);
    }
    const abort = new Error('x');
    abort.name = 'AbortError';
    expect(isRetryableError(abort)).toBe(false);
  });
});

describe('retryDelayMs：指數退避，上限 30 秒', () => {
  it('1s、2s、4s、8s… ≤ 30s', () => {
    expect([0, 1, 2, 3].map(retryDelayMs)).toEqual([1000, 2000, 4000, 8000]);
    expect(retryDelayMs(5)).toBe(MAX_RETRY_DELAY_MS);
    expect(retryDelayMs(50)).toBe(30000);
  });
});

describe('userErrorMessage', () => {
  it('限流：「操作太頻繁，請稍後再試」', () => {
    expect(RATE_LIMIT_MESSAGE).toBe('操作太頻繁，請稍後再試');
    expect(userErrorMessage(pgError(429, 'PT429'))).toBe('操作太頻繁，請稍後再試');
  });

  it('網路與伺服器錯誤有各自的白話訊息，不顯示原始錯誤字串', () => {
    expect(userErrorMessage(pgError(0, null, '讀取失敗：TypeError: Network request failed'))).toBe(
      '請檢查網路連線後再試一次。',
    );
    const server = userErrorMessage(pgError(503, null, 'upstream connect error'));
    expect(server).not.toContain('upstream');
  });

  it('可依畫面情境改寫特定分類', () => {
    expect(userErrorMessage(pgError(400, '22023'), { invalid_input: '關鍵字太長' })).toBe('關鍵字太長');
    expect(userErrorMessage(pgError(429, 'PT429'), { invalid_input: '關鍵字太長' })).toBe(RATE_LIMIT_MESSAGE);
  });
});
