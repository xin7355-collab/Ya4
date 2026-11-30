/**
 * 請求逾時（對抗式審查 ADV-02、ADV-02b 的回歸測試）。
 *
 * - supabase-js 要設定 db.timeout：卡住的連線（Android OkHttp 預設不逾時）不能永久佔住全域佇列的名額
 * - postgrest-js 的逾時是用不帶原因的 controller.abort() 中止，回來的錯誤訊息是「AbortError: …」、status 0。
 *   只有**呼叫端的 signal 確實已取消**才算「使用者取消」（不重試）；否則是逾時 → network → 會重試。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { SupabaseClient } from '@supabase/supabase-js';

import { classifyApiError, isRetryableError, userErrorMessage, API_ERROR_MESSAGES } from '@/lib/apiError';
import { RequestQueue } from '@/lib/requestQueue';
import { createQueryClient } from '@/services/query/queryClient';
import { SupabaseVenueRepository, unwrap } from '@/services/repositories/supabase';
import { RepositoryError } from '@/services/repositories/types';

/** postgrest-js 在 fetch 被 abort（逾時或取消）時回的形狀（index.mjs 的 catch 分支） */
const ABORTED_RESPONSE = {
  data: null,
  error: { message: 'AbortError: signal is aborted without reason', code: '' },
  status: 0,
};

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('沒有丟錯');
}

describe('supabase client 的逾時設定', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    jest.resetModules();
  });

  it('createClient 帶 db.timeout（15 秒）且仍關閉內建重試', () => {
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_test';
    const createClient = jest.fn((..._args: unknown[]) => ({
      auth: { startAutoRefresh: jest.fn(), stopAutoRefresh: jest.fn(), onAuthStateChange: jest.fn() },
    }));
    jest.doMock('@supabase/supabase-js', () => ({ createClient }));
    let mod!: typeof import('@/services/supabase/client');
    jest.isolateModules(() => {
      mod = jest.requireActual<typeof import('@/services/supabase/client')>('@/services/supabase/client');
    });
    expect(mod.getSupabase()).not.toBeNull();
    const options = createClient.mock.calls[0][2] as { db: { retry: boolean; timeout?: number } };
    expect(options.db.retry).toBe(false);
    expect(options.db.timeout).toBe(mod.DB_REQUEST_TIMEOUT_MS);
    expect(mod.DB_REQUEST_TIMEOUT_MS).toBe(15_000);
  });
});

describe('unwrap：逾時與取消要分開', () => {
  it('收到 AbortError、但呼叫端沒有取消（沒有 signal）→ 逾時：network、會重試', () => {
    const e = thrown(() => unwrap(ABORTED_RESPONSE, '找攤位'));
    expect(e).toBeInstanceOf(RepositoryError);
    expect((e as RepositoryError).status).toBe(0);
    expect((e as RepositoryError).message).toContain('逾時');
    expect(classifyApiError(e)).toBe('network');
    expect(isRetryableError(e)).toBe(true);
    expect(userErrorMessage(e)).toBe(API_ERROR_MESSAGES.network);
  });

  it('呼叫端有 signal 但沒有取消 → 仍是逾時', () => {
    const e = thrown(() => unwrap(ABORTED_RESPONSE, '找攤位', new AbortController().signal));
    expect(classifyApiError(e)).toBe('network');
    expect(isRetryableError(e)).toBe(true);
  });

  it('呼叫端確實已取消 → aborted、不重試', () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const e = thrown(() => unwrap(ABORTED_RESPONSE, '找攤位', ctrl.signal));
    expect(classifyApiError(e)).toBe('aborted');
    expect(isRetryableError(e)).toBe(false);
  });
});

/** 假 client：每個請求都「卡住到逾時」才回 AbortError（模擬 db.timeout 觸發） */
function timingOutClient(delayMs = 5) {
  let sent = 0;
  const builder = (): unknown => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'abortSignal']) b[m] = () => b;
    b.then = (onOk: (v: unknown) => unknown, onErr: (e: unknown) => unknown) => {
      sent += 1;
      return new Promise((r) => setTimeout(() => r(ABORTED_RESPONSE), delayMs)).then(onOk, onErr);
    };
    return b;
  };
  const client = { rpc: () => builder(), from: () => builder() } as unknown as SupabaseClient;
  return { client, sent: () => sent };
}

describe('逾時後佇列名額會釋放、TanStack 會重試', () => {
  it('兩個逾時的請求結束後，第三個請求可以開始（不會永久排隊）', async () => {
    const queue = new RequestQueue(2);
    const f = timingOutClient();
    const repo = new SupabaseVenueRepository(f.client, queue);
    const a = repo.findVenues({}).catch((e: unknown) => e);
    const b = repo.findVenues({}).catch((e: unknown) => e);
    const c = repo.findVenues({}).catch((e: unknown) => e);
    expect(queue.active).toBe(2);
    expect(queue.pending).toBe(1);
    const results = await Promise.all([a, b, c]);
    expect(queue.active).toBe(0);
    expect(f.sent()).toBe(3);
    for (const e of results) expect(isRetryableError(e)).toBe(true);
  });

  it('QueryClient：逾時共試 4 次（1＋重試 3），不是當成取消只試 1 次', async () => {
    const f = timingOutClient(1);
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const client = createQueryClient();
    await client
      .query({ queryKey: ['timeout-test'], queryFn: ({ signal }) => repo.findVenues({}, undefined, { signal }), retryDelay: 0 })
      .catch(() => undefined);
    client.clear();
    expect(f.sent()).toBe(4);
  });
});
