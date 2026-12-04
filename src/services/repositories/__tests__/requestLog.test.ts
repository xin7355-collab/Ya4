/**
 * e2e 請求紀錄（requestLog.ts）：只記不改；只包示意資料模式。
 * 防的失敗情境：紀錄改到回傳值或 this（示意資料的私有方法讀不到）、記到取消用的 signal（JSON 化會壞）、
 * 正式模式也被包（正式 App 不該看測試用的全域變數）。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { MockVenueRepository } from '@/services/repositories/mock';
import {
  REQUEST_LOG_KEY,
  readRequestLogHook,
  withRequestLog,
  type RequestLogHook,
} from '@/services/repositories/requestLog';

const g = globalThis as Record<string, unknown>;

afterEach(() => {
  delete g[REQUEST_LOG_KEY];
  jest.resetModules();
});

describe('readRequestLogHook', () => {
  it('沒放、或形狀不對 → null（不記）', () => {
    expect(readRequestLogHook()).toBeNull();
    for (const bad of [null, 0, 'x', {}, { calls: null }, { calls: {} }, { calls: 'a' }]) {
      g[REQUEST_LOG_KEY] = bad;
      expect(readRequestLogHook()).toBeNull();
    }
  });

  it('{ calls: [] } → 回同一個物件（測試讀得到 App 寫進去的）', () => {
    const hook = { calls: [] };
    g[REQUEST_LOG_KEY] = hook;
    expect(readRequestLogHook()).toBe(hook);
  });
});

class Fake {
  private secret = 41;
  label = '不是函式';
  async add(n: number, opts?: { signal?: AbortSignal; extra?: number[] }): Promise<number> {
    return this.secret + n + (opts?.extra?.length ?? 0);
  }
  fail(): never {
    throw new Error('壞了');
  }
  async reject(): Promise<never> {
    throw new Error('非同步壞了');
  }
}

describe('withRequestLog', () => {
  it('記方法名與參數，回傳值與 this 不變', async () => {
    const hook: RequestLogHook = { calls: [] };
    const repo = withRequestLog(new Fake(), hook);
    await expect(repo.add(1)).resolves.toBe(42);
    expect(hook.calls).toEqual([{ method: 'add', args: [1] }]);
  });

  it('不記 signal；undefined 記成 null；參數是複本（之後改原物件不影響紀錄）', async () => {
    const hook: RequestLogHook = { calls: [] };
    const repo = withRequestLog(new Fake(), hook);
    const extra = [1, 2];
    await expect(repo.add(1, { signal: new AbortController().signal, extra })).resolves.toBe(44);
    extra.push(3);
    await repo.add(0, undefined);
    expect(hook.calls).toEqual([
      { method: 'add', args: [1, { extra: [1, 2] }] },
      { method: 'add', args: [0, null] },
    ]);
  });

  it('不是函式的屬性照原樣回傳、不記', () => {
    const hook: RequestLogHook = { calls: [] };
    const repo = withRequestLog(new Fake(), hook);
    expect(repo.label).toBe('不是函式');
    expect(hook.calls).toEqual([]);
  });

  it('原方法丟錯（同步／非同步）照樣丟出，而且有記到這次呼叫', async () => {
    const hook: RequestLogHook = { calls: [] };
    const repo = withRequestLog(new Fake(), hook);
    expect(() => repo.fail()).toThrow('壞了');
    await expect(repo.reject()).rejects.toThrow('非同步壞了');
    expect(hook.calls.map((c) => c.method)).toEqual(['fail', 'reject']);
  });

  it('包示意資料 repository：結果與沒包時一樣，只記外部呼叫（內部的 roundTrip 不算）', async () => {
    const hook: RequestLogHook = { calls: [] };
    const plain = new MockVenueRepository({ latencyMs: 0 });
    const logged = withRequestLog(new MockVenueRepository({ latencyMs: 0 }), hook);
    const ctrl = new AbortController();
    await expect(logged.search('東區', { signal: ctrl.signal })).resolves.toEqual(await plain.search('東區'));
    expect(hook.calls).toEqual([{ method: 'search', args: ['東區', {}] }]);
  });
});

/**
 * 用指定的 supabase client（null＝示意資料模式）重新載入 repositories/index。
 * 兩個 repository 類別也要從同一份隔離的模組表拿（不同模組表的類別不是同一個，方法比對會不相等）。
 */
function loadIndex(sb: unknown) {
  jest.doMock('@/services/supabase/client', () => ({
    getSupabase: () => sb,
    isSupabaseConfigured: sb !== null,
  }));
  let mod!: typeof import('@/services/repositories');
  let mock!: typeof import('@/services/repositories/mock');
  let supa!: typeof import('@/services/repositories/supabase');
  jest.isolateModules(() => {
    mod = jest.requireActual<typeof import('@/services/repositories')>('@/services/repositories');
    mock = jest.requireActual<typeof import('@/services/repositories/mock')>('@/services/repositories/mock');
    supa = jest.requireActual<typeof import('@/services/repositories/supabase')>('@/services/repositories/supabase');
  });
  return { repo: mod.getVenueRepository(), Mock: mock.MockVenueRepository, Supa: supa.SupabaseVenueRepository };
}

describe('getVenueRepository 只在示意資料模式＋有放全域變數時記錄', () => {
  it('示意資料模式＋有全域變數 → 每次呼叫記一筆', async () => {
    const hook: RequestLogHook = { calls: [] };
    g[REQUEST_LOG_KEY] = hook;
    const { repo, Mock } = loadIndex(null);
    expect(repo).toBeInstanceOf(Mock);
    await repo.search('東區');
    await repo.countsByCounty(undefined);
    // 只記實際傳了的參數：沒傳的不補 null，明確傳 undefined 記成 null
    expect(hook.calls).toEqual([
      { method: 'search', args: ['東區'] },
      { method: 'countsByCounty', args: [null] },
    ]);
  });

  it('示意資料模式＋沒有全域變數 → 不包（方法就是原本的）', () => {
    const { repo, Mock } = loadIndex(null);
    expect(repo.search).toBe(Mock.prototype.search);
  });

  it('正式（Supabase）模式＋有全域變數 → 也不包、不記', () => {
    const hook: RequestLogHook = { calls: [] };
    g[REQUEST_LOG_KEY] = hook;
    const { repo, Supa } = loadIndex({ rpc: jest.fn(), from: jest.fn() });
    expect(repo).toBeInstanceOf(Supa);
    expect(repo.search).toBe(Supa.prototype.search);
    expect(hook.calls).toEqual([]);
  });
});
