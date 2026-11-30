/**
 * 伺服器錯誤分類與白話訊息（docs/DATABASE.md §5.7–§5.8、CLAUDE.md §7）。
 *
 * 判斷順序：先看回應 body 的 `code`（PostgREST／SQLSTATE），再看 HTTP 狀態，最後才看錯誤訊息。
 * DB 的自訂錯誤 `PTxyz` 由 PostgREST 轉成 HTTP xyz：
 *   PT429 限流 → rate_limited（不重試，顯示「操作太頻繁，請稍後再試」）
 *   PT404 找不到、PT409 版本衝突 → 用戶端錯誤（不重試）
 * 部分 SQLSTATE 被 PostgREST 轉成 HTTP 500，但語意是用戶端錯誤，也不重試：
 *   P0002 找不到、55000 狀態不允許此操作。
 *
 * 只有「網路錯誤」與「5xx 伺服器錯誤」值得重試（TanStack Query 最多 3 次、指數退避上限 30 秒，
 * 見 src/services/query/queryClient.ts）。取消的請求不重試。
 *
 * 純函式：只看錯誤物件的 name／message／status／code（RepositoryError 符合），不依賴 services。
 */

export type ApiErrorKind =
  /** 請求被取消（換查詢條件、離開畫面）——不是錯誤，不顯示也不重試 */
  | 'aborted'
  /** 太頻繁（PT429／HTTP 429） */
  | 'rate_limited'
  /** 找不到（PT404、P0002、HTTP 404） */
  | 'not_found'
  /** 版本衝突／重複（PT409、23505、23503、HTTP 409） */
  | 'conflict'
  /** 參數錯誤（22xxx、23502、23514、23P01、HTTP 400／422） */
  | 'invalid_input'
  /** 權限不足／未登入（42501、PGRST3xx、HTTP 401／403） */
  | 'forbidden'
  /** 其他用戶端錯誤（其餘 4xx、55000、PostgREST 請求錯誤） */
  | 'client'
  /** 連不上伺服器（fetch 失敗、HTTP 狀態 0） */
  | 'network'
  /** 伺服器暫時錯誤（5xx、PostgREST 連線／schema cache／逾時） */
  | 'server'
  | 'unknown';

/** TanStack Query 最多重試幾次（第一次失敗後） */
export const MAX_QUERY_RETRIES = 3;
/** 重試等待上限 */
export const MAX_RETRY_DELAY_MS = 30 * 1000;

export const RATE_LIMIT_MESSAGE = '操作太頻繁，請稍後再試';

export const API_ERROR_MESSAGES: Readonly<Record<ApiErrorKind, string>> = {
  aborted: '已取消。',
  rate_limited: RATE_LIMIT_MESSAGE,
  not_found: '找不到這筆資料，可能已下架或合併。',
  conflict: '這筆資料已經有更新，請重新載入後再試。',
  invalid_input: '查詢條件不正確，請調整後再試。',
  forbidden: '沒有權限查看這項資料。',
  client: '這個請求無法完成，請重新整理後再試。',
  network: '請檢查網路連線後再試一次。',
  server: '伺服器暫時無法回應，請稍後再試。',
  unknown: '發生未預期的錯誤，請稍後再試。',
};

interface ErrorFields {
  name: string | null;
  message: string;
  status: number | null;
  code: string | null;
}

function fieldsOf(error: unknown): ErrorFields {
  if (!error || typeof error !== 'object') {
    return { name: null, message: typeof error === 'string' ? error : '', status: null, code: null };
  }
  const e = error as { name?: unknown; message?: unknown; status?: unknown; code?: unknown };
  return {
    name: typeof e.name === 'string' ? e.name : null,
    message: typeof e.message === 'string' ? e.message : '',
    status: typeof e.status === 'number' && Number.isFinite(e.status) ? e.status : null,
    // supabase-js 網路錯誤的 code 是空字串：視同沒有
    code: typeof e.code === 'string' && e.code.length > 0 ? e.code : null,
  };
}

/** HTTP 狀態 → 分類 */
function kindOfStatus(status: number): ApiErrorKind | null {
  if (status === 0) return 'network';
  if (status === 429) return 'rate_limited';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 400 || status === 422) return 'invalid_input';
  if (status >= 400 && status < 500) return 'client';
  if (status >= 500 && status < 600) return 'server';
  return null;
}

/** PostgREST／SQLSTATE 的 code → 分類；不認得回 null（改看 HTTP 狀態） */
function kindOfCode(code: string): ApiErrorKind | null {
  // DB 自訂：PTxyz → HTTP xyz
  const pt = /^PT(\d{3})$/.exec(code);
  if (pt) return kindOfStatus(Number(pt[1])) ?? 'client';

  switch (code) {
    case 'P0002': // no_data_found（PostgREST 回 500，但不是暫時性錯誤）
      return 'not_found';
    case '55000': // object_not_in_prerequisite_state（PostgREST 回 500）
      return 'client';
    case '42501':
      return 'forbidden';
    case '23505':
    case '23503':
      return 'conflict';
    case '23502':
    case '23514':
    case '23P01':
      return 'invalid_input';
    // PostgREST 連不上 DB／schema cache 未載入／逾時：暫時性，可重試
    case 'PGRST000':
    case 'PGRST001':
    case 'PGRST002':
    case 'PGRST003':
      return 'server';
    default:
      break;
  }
  if (code.startsWith('22')) return 'invalid_input'; // data_exception（含 22023 參數錯誤）
  if (code.startsWith('PGRST3')) return 'forbidden'; // JWT 相關
  if (code.startsWith('PGRST')) return 'client'; // 請求格式、找不到表／函式、單筆不符…
  if (code.startsWith('42')) return 'client'; // 語法／找不到物件：重試也一樣
  return null;
}

const NETWORK_MESSAGE_RE =
  /^network$|network request failed|failed to fetch|fetch failed|networkerror|network error|load failed|timed? ?out|ECONNRESET|ENOTFOUND|ECONNREFUSED/i;

export function classifyApiError(error: unknown): ApiErrorKind {
  const e = fieldsOf(error);
  if (e.name === 'AbortError' || e.message.startsWith('AbortError')) return 'aborted';

  if (e.code) {
    const byCode = kindOfCode(e.code);
    if (byCode) return byCode;
  }
  if (e.status != null) {
    const byStatus = kindOfStatus(e.status);
    if (byStatus) return byStatus;
  }
  if (e.name === 'TimeoutError' || NETWORK_MESSAGE_RE.test(e.message)) return 'network';
  return 'unknown';
}

/** 只有網路錯誤與 5xx 伺服器錯誤值得重試 */
export function isRetryableError(error: unknown): boolean {
  const kind = classifyApiError(error);
  return kind === 'network' || kind === 'server';
}

/** 第 n 次重試（從 0 起算）前的等待毫秒數：1s、2s、4s…上限 30 秒 */
export function retryDelayMs(attemptIndex: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attemptIndex), MAX_RETRY_DELAY_MS);
}

/**
 * 給使用者看的白話訊息。`overrides` 讓畫面依情境改寫特定分類
 * （例：搜尋頁的 invalid_input 改成「關鍵字太長…」）。
 */
export function userErrorMessage(
  error: unknown,
  overrides: Partial<Record<ApiErrorKind, string>> = {},
): string {
  const kind = classifyApiError(error);
  return overrides[kind] ?? API_ERROR_MESSAGES[kind];
}
