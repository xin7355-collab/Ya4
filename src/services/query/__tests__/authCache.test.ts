/**
 * 登入狀態與持久化快取（對抗式審查 ADV-08；ADR-0006 §2「不持久化管理員查詢」）。
 *
 * - 有登入 session 時（P1 只有管理員會登入），任何查詢都不寫進手機的持久化快取
 * - 登出或換人時清空記憶體快取並刪除持久化快取：管理員看過的草稿不能留給下一個用這支手機的人
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { Query } from '@tanstack/react-query';

import { bindCacheToAuth, createQueryClient, shouldPersistQuery, type AuthLike } from '@/services/query/queryClient';

type Cb = (event: string, session: { user?: { id?: string } } | null) => void;

function fakeAuth() {
  let cb: Cb = () => undefined;
  const unsubscribe = jest.fn();
  const auth: AuthLike = {
    onAuthStateChange(callback: Cb) {
      cb = callback;
      return { data: { subscription: { unsubscribe } } };
    },
  };
  return { auth, emit: (event: string, userId: string | null) => cb(event, userId ? { user: { id: userId } } : null), unsubscribe };
}

const venueQuery = {
  queryKey: ['venue', 'x'],
  meta: { persist: true },
  state: { status: 'success', data: { id: 'x', status: 'published' } },
} as unknown as Pick<Query, 'queryKey' | 'meta' | 'state'>;

let unbind: (() => void) | null = null;
afterEach(() => {
  unbind?.();
  unbind = null;
});

describe('bindCacheToAuth', () => {
  it('匿名啟動（INITIAL_SESSION 沒有 session）不清快取、照常持久化', () => {
    const a = fakeAuth();
    const client = { clear: jest.fn() };
    const persister = { removeClient: jest.fn(async () => undefined) };
    unbind = bindCacheToAuth(a.auth, client, persister);
    a.emit('INITIAL_SESSION', null);
    expect(client.clear).not.toHaveBeenCalled();
    expect(persister.removeClient).not.toHaveBeenCalled();
    expect(shouldPersistQuery(venueQuery)).toBe(true);
  });

  it('登入期間一律不持久化；token 更新不清快取', () => {
    const a = fakeAuth();
    const client = { clear: jest.fn() };
    const persister = { removeClient: jest.fn(async () => undefined) };
    unbind = bindCacheToAuth(a.auth, client, persister);
    a.emit('SIGNED_IN', 'admin-1');
    expect(shouldPersistQuery(venueQuery)).toBe(false);
    a.emit('TOKEN_REFRESHED', 'admin-1');
    expect(client.clear).not.toHaveBeenCalled();
  });

  it('登出 → 清空記憶體快取、刪除持久化快取，之後恢復持久化', () => {
    const a = fakeAuth();
    const client = { clear: jest.fn() };
    const persister = { removeClient: jest.fn(async () => undefined) };
    unbind = bindCacheToAuth(a.auth, client, persister);
    a.emit('SIGNED_IN', 'admin-1');
    a.emit('SIGNED_OUT', null);
    expect(client.clear).toHaveBeenCalledTimes(1);
    expect(persister.removeClient).toHaveBeenCalledTimes(1);
    expect(shouldPersistQuery(venueQuery)).toBe(true);
  });

  it('換成另一個帳號 → 也要清空', () => {
    const a = fakeAuth();
    const client = { clear: jest.fn() };
    const persister = { removeClient: jest.fn(async () => undefined) };
    unbind = bindCacheToAuth(a.auth, client, persister);
    a.emit('SIGNED_IN', 'admin-1');
    a.emit('SIGNED_IN', 'moderator-2');
    expect(client.clear).toHaveBeenCalledTimes(1);
    expect(persister.removeClient).toHaveBeenCalledTimes(1);
  });

  it('刪除持久化快取失敗不影響 App（只記錄）', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const a = fakeAuth();
    const client = { clear: jest.fn() };
    const persister = { removeClient: jest.fn(async () => Promise.reject(new Error('SQLITE_BUSY'))) };
    unbind = bindCacheToAuth(a.auth, client, persister);
    a.emit('SIGNED_IN', 'admin-1');
    a.emit('SIGNED_OUT', null);
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('解除綁定時取消訂閱並恢復持久化', () => {
    const a = fakeAuth();
    const u = bindCacheToAuth(a.auth, { clear: jest.fn() }, { removeClient: jest.fn(async () => undefined) });
    a.emit('SIGNED_IN', 'admin-1');
    u();
    expect(a.unsubscribe).toHaveBeenCalled();
    expect(shouldPersistQuery(venueQuery)).toBe(true);
  });
});

describe('createQueryClient 自動綁定登入狀態', () => {
  it('傳入 auth 時會訂閱；登出時清空這個 QueryClient', () => {
    const a = fakeAuth();
    const client = createQueryClient({ auth: a.auth });
    try {
      client.setQueryData(['venue', 'draft-1'], { id: 'draft-1', status: 'draft' });
      a.emit('SIGNED_IN', 'admin-1');
      a.emit('SIGNED_OUT', null);
      expect(client.getQueryData(['venue', 'draft-1'])).toBeUndefined();
    } finally {
      client.clear(); // 不留 gcTime 計時器讓 jest 卡住
      a.emit('SIGNED_OUT', null);
    }
  });
});
