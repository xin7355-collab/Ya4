/**
 * 管理員登入服務：用假的 Supabase client 驗證每一步呼叫了什麼、錯誤怎麼翻成中文。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  StaffAuthError,
  fetchMyRoles,
  loadStaffStep,
  signInStaff,
  signOutStaff,
  startTotpEnrollment,
  verifyTotp,
} from '@/services/auth/staffAuth';

type Res = { data: unknown; error: unknown };
const mockOk = (data: unknown): Res => ({ data, error: null });
const mockErr = (e: Record<string, unknown>): Res => ({ data: null, error: e });

const mockFake = {
  session: null as unknown,
  aal: mockOk({ currentLevel: 'aal1', nextLevel: 'aal1' }) as Res,
  factors: mockOk({ all: [] }) as Res,
  calls: [] as string[],
  signIn: mockOk({ session: {} }) as Res,
  enroll: mockOk({ id: 'factor-new', totp: { secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x', qr_code: '' } }) as Res,
  verify: mockOk({}) as Res,
  rpc: mockOk({ roles: ['admin'], aal: 'aal2', is_admin: true, is_moderator: true, admin_requires_mfa: true }) as Res,
  signOut: mockOk({}) as Res,
};
let mockConfigured = true;

jest.mock('@/services/supabase/client', () => ({
  getSupabase: () =>
    mockConfigured
      ? {
          auth: {
            getSession: async () => ({ data: { session: mockFake.session }, error: null }),
            signInWithPassword: async (p: { email: string }) => {
              mockFake.calls.push(`signIn:${p.email}`);
              return mockFake.signIn;
            },
            signOut: async (o: { scope: string }) => {
              mockFake.calls.push(`signOut:${o.scope}`);
              return mockFake.signOut;
            },
            mfa: {
              getAuthenticatorAssuranceLevel: async () => {
                mockFake.calls.push('aal');
                return mockFake.aal;
              },
              listFactors: async () => {
                mockFake.calls.push('listFactors');
                return mockFake.factors;
              },
              unenroll: async (p: { factorId: string }) => {
                mockFake.calls.push(`unenroll:${p.factorId}`);
                return mockOk({});
              },
              enroll: async (p: { issuer: string; friendlyName: string }) => {
                mockFake.calls.push(`enroll:${p.issuer}/${p.friendlyName}`);
                return mockFake.enroll;
              },
              challengeAndVerify: async (p: { factorId: string; code: string }) => {
                mockFake.calls.push(`verify:${p.factorId}:${p.code}`);
                return mockFake.verify;
              },
            },
          },
          rpc: async (name: string) => {
            mockFake.calls.push(`rpc:${name}`);
            return mockFake.rpc;
          },
        }
      : null,
}));

const mockStorage = new Map<string, string>();
jest.mock('@/services/auth/sessionStorage', () => ({
  STAFF_SESSION_KEY: 'vl-staff-session',
  staffSessionStorage: {
    getItem: async (k: string) => mockStorage.get(k) ?? null,
    setItem: async (k: string, v: string) => void mockStorage.set(k, v),
    removeItem: async (k: string) => void mockStorage.delete(k),
  },
}));

const mockRun = jest.fn((task: () => unknown) => Promise.resolve(task()));
jest.mock('@/lib/requestQueue', () => ({ requestQueue: { run: (t: () => unknown) => mockRun(t) } }));

beforeEach(() => {
  mockConfigured = true;
  mockFake.session = null;
  mockFake.aal = mockOk({ currentLevel: 'aal1', nextLevel: 'aal1' });
  mockFake.factors = mockOk({ all: [] });
  mockFake.calls = [];
  mockFake.signIn = mockOk({ session: {} });
  mockFake.verify = mockOk({});
  mockFake.signOut = mockOk({});
  mockStorage.clear();
  mockRun.mockClear();
});

describe('loadStaffStep', () => {
  it('沒有 session → signed-out，而且不打網路', async () => {
    await expect(loadStaffStep()).resolves.toEqual({ kind: 'signed-out' });
    expect(mockFake.calls).toEqual([]);
  });
  it('aal2 → ready（不必再列驗證方式）', async () => {
    mockFake.session = {};
    mockFake.aal = mockOk({ currentLevel: 'aal2' });
    await expect(loadStaffStep()).resolves.toEqual({ kind: 'ready' });
    expect(mockFake.calls).toEqual(['aal']);
  });
  it('aal1＋已驗證的 TOTP → challenge', async () => {
    mockFake.session = {};
    mockFake.factors = mockOk({ all: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] });
    await expect(loadStaffStep()).resolves.toEqual({ kind: 'challenge', factorId: 'f1' });
  });
  it('aal1＋沒有 TOTP → enroll', async () => {
    mockFake.session = {};
    await expect(loadStaffStep()).resolves.toEqual({ kind: 'enroll' });
  });
  it('網路錯誤翻成中文', async () => {
    mockFake.session = {};
    mockFake.aal = mockErr({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' });
    await expect(loadStaffStep()).rejects.toThrow('網路連不上');
  });
  it('示意資料模式（沒設定 Supabase）→ 說明不能登入', async () => {
    mockConfigured = false;
    await expect(loadStaffStep()).rejects.toThrow('示意資料模式不能登入');
  });
});

describe('signInStaff', () => {
  it('Email 前後空白會去掉，成功後回傳下一步', async () => {
    mockFake.signIn = mockOk({ session: {} });
    mockFake.session = {};
    await expect(signInStaff('  boss@example.com ', 'pw')).resolves.toEqual({ kind: 'enroll' });
    expect(mockFake.calls[0]).toBe('signIn:boss@example.com');
  });
  it('密碼錯 → 中文訊息、帶錯誤代碼', async () => {
    mockFake.signIn = mockErr({ code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' });
    const e = await signInStaff('boss@example.com', 'wrong').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(StaffAuthError);
    expect((e as StaffAuthError).message).toContain('Email 或密碼不對');
    expect((e as StaffAuthError).code).toBe('invalid_credentials');
  });
  it('沒填就不送出', async () => {
    await expect(signInStaff(' ', '')).rejects.toThrow('請輸入 Email 和密碼');
    expect(mockFake.calls).toEqual([]);
  });
});

describe('startTotpEnrollment', () => {
  it('先清掉設定到一半的，再用固定名稱設定；回傳金鑰與連結', async () => {
    mockFake.factors = mockOk({
      all: [
        { id: 'half', factor_type: 'totp', status: 'unverified' },
        { id: 'ok', factor_type: 'totp', status: 'verified' },
      ],
    });
    await expect(startTotpEnrollment()).resolves.toEqual({
      factorId: 'factor-new',
      secret: 'JBSWY3DPEHPK3PXP',
      uri: 'otpauth://totp/x',
    });
    expect(mockFake.calls).toEqual(['listFactors', 'unenroll:half', 'enroll:攤販人生/攤販人生管理員']);
  });
  it('Supabase 沒開 TOTP → 說明去哪裡開', async () => {
    mockFake.enroll = mockErr({ code: 'mfa_totp_enroll_not_enabled', status: 422 });
    await expect(startTotpEnrollment()).rejects.toThrow('沒有開啟兩步驟驗證');
    mockFake.enroll = mockOk({ id: 'factor-new', totp: { secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x', qr_code: '' } });
  });
});

describe('verifyTotp', () => {
  it('驗證碼格式不對：不打網路', async () => {
    await expect(verifyTotp('f1', '12a')).rejects.toThrow('6 位數字');
    expect(mockFake.calls).toEqual([]);
  });
  it('整理後送出（空白、全形都可以），成功後回到 ready', async () => {
    mockFake.session = {};
    mockFake.aal = mockOk({ currentLevel: 'aal2' });
    await expect(verifyTotp('f1', '１２３ ４５６')).resolves.toEqual({ kind: 'ready' });
    expect(mockFake.calls[0]).toBe('verify:f1:123456');
  });
  it('驗證碼錯 → 中文訊息', async () => {
    mockFake.verify = mockErr({ code: 'mfa_verification_failed', status: 422 });
    await expect(verifyTotp('f1', '000000')).rejects.toThrow('驗證碼不對或已過期');
  });
});

describe('fetchMyRoles', () => {
  it('解析 my_roles()', async () => {
    await expect(fetchMyRoles()).resolves.toMatchObject({ roles: ['admin'], isAdmin: true, aal: 'aal2' });
    expect(mockFake.calls).toEqual(['rpc:my_roles']);
  });
  it('RPC 失敗 → 中文訊息', async () => {
    const saved = mockFake.rpc;
    mockFake.rpc = mockErr({ code: '42501', message: 'permission denied' });
    await expect(fetchMyRoles()).rejects.toThrow('讀不到管理權限');
    mockFake.rpc = saved;
  });
});

describe('signOutStaff', () => {
  it('只登出這支手機', async () => {
    await signOutStaff();
    expect(mockFake.calls).toEqual(['signOut:local']);
  });
  it('網路失敗時自己清掉保存的 session（supabase-js 這時不會清）', async () => {
    mockStorage.set('vl-staff-session', 'encrypted');
    mockStorage.set('vl-staff-session-code-verifier', 'x');
    mockFake.signOut = mockErr({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' });
    await signOutStaff();
    expect(mockStorage.size).toBe(0);
  });
});

it('每個網路呼叫都經過全域請求佇列', async () => {
  mockFake.session = {};
  mockFake.factors = mockOk({ all: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] });
  await loadStaffStep();
  expect(mockRun).toHaveBeenCalledTimes(mockFake.calls.length);
});
