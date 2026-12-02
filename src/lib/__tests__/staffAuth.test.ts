import { describe, expect, it } from '@jest/globals';

import {
  nextStaffStep,
  normalizeTotpCode,
  parseMyRoles,
  staffAuthErrorMessage,
  staleUnverifiedTotpIds,
  type FactorLike,
} from '@/lib/staffAuth';

const verified: FactorLike = { id: 'f-ok', factor_type: 'totp', status: 'verified' };
const pending: FactorLike = { id: 'f-half', factor_type: 'totp', status: 'unverified' };
const phone: FactorLike = { id: 'f-phone', factor_type: 'phone', status: 'verified' };

describe('nextStaffStep', () => {
  it('沒登入 → signed-out（不管 aal 與 factors）', () => {
    expect(nextStaffStep({ signedIn: false, currentLevel: 'aal2', factors: [verified] })).toEqual({ kind: 'signed-out' });
  });
  it('aal2 → ready', () => {
    expect(nextStaffStep({ signedIn: true, currentLevel: 'aal2', factors: [verified] })).toEqual({ kind: 'ready' });
  });
  it('aal1 且有已驗證的 TOTP → challenge（帶 factorId）', () => {
    expect(nextStaffStep({ signedIn: true, currentLevel: 'aal1', factors: [pending, verified] })).toEqual({
      kind: 'challenge',
      factorId: 'f-ok',
    });
  });
  it('aal1 且只有設定到一半的 TOTP → enroll（不能拿 unverified 的去 challenge）', () => {
    expect(nextStaffStep({ signedIn: true, currentLevel: 'aal1', factors: [pending] })).toEqual({ kind: 'enroll' });
  });
  it('aal1 且只有其他類型（簡訊）的驗證 → enroll（P1 只用 TOTP）', () => {
    expect(nextStaffStep({ signedIn: true, currentLevel: 'aal1', factors: [phone] })).toEqual({ kind: 'enroll' });
  });
  it('aal 未知（null）視同 aal1', () => {
    expect(nextStaffStep({ signedIn: true, currentLevel: null, factors: [] })).toEqual({ kind: 'enroll' });
  });
});

describe('staleUnverifiedTotpIds', () => {
  it('只挑 unverified 的 TOTP，已驗證的與其他類型都不動', () => {
    expect(staleUnverifiedTotpIds([verified, pending, phone, { id: 'f-half2', factor_type: 'totp', status: 'unverified' }])).toEqual([
      'f-half',
      'f-half2',
    ]);
  });
  it('沒有就回空陣列', () => {
    expect(staleUnverifiedTotpIds([verified])).toEqual([]);
  });
});

describe('normalizeTotpCode', () => {
  it.each([
    ['123456', '123456'],
    [' 123 456 ', '123456'],
    ['123-456', '123456'],
    ['１２３４５６', '123456'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeTotpCode(input)).toBe(expected);
  });
  it.each(['12345', '1234567', 'abcdef', '', '12a456'])('格式不對：%s', (input) => {
    expect(normalizeTotpCode(input)).toBeNull();
  });
});

describe('staffAuthErrorMessage', () => {
  it.each([
    ['invalid_credentials', 'Email 或密碼不對'],
    ['mfa_verification_failed', '驗證碼不對或已過期'],
    ['mfa_challenge_expired', '驗證已逾時'],
    ['over_request_rate_limit', '嘗試太多次'],
    ['mfa_totp_enroll_not_enabled', '沒有開啟兩步驟驗證'],
    ['email_not_confirmed', '自動確認'],
    ['session_not_found', '重新登入'],
  ])('%s → 包含「%s」', (code, text) => {
    expect(staffAuthErrorMessage({ code })).toContain(text);
  });
  it('HTTP 429 沒有 code 也認得', () => {
    expect(staffAuthErrorMessage({ status: 429 })).toContain('嘗試太多次');
  });
  it('網路錯誤', () => {
    expect(staffAuthErrorMessage({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' })).toContain('網路連不上');
    expect(staffAuthErrorMessage({ message: 'Network request failed' })).toContain('網路連不上');
  });
  it('其他錯誤：不顯示英文原文，給下一步', () => {
    const msg = staffAuthErrorMessage({ code: 'something_new', message: 'Database error granting user' });
    expect(msg).not.toContain('Database');
    expect(msg).toContain('截圖');
  });
  it('null 也有訊息', () => {
    expect(staffAuthErrorMessage(null)).toContain('稍後再試');
  });
});

describe('parseMyRoles', () => {
  it('正常回傳', () => {
    expect(
      parseMyRoles({ roles: ['admin'], aal: 'aal2', is_admin: true, is_moderator: true, admin_requires_mfa: true }),
    ).toEqual({ roles: ['admin'], aal: 'aal2', isAdmin: true, isModerator: true, adminRequiresMfa: true });
  });
  it('有角色但還沒過 MFA：is_admin 以資料庫為準（false）', () => {
    expect(parseMyRoles({ roles: ['admin'], aal: 'aal1', is_admin: false, is_moderator: false })).toMatchObject({
      roles: ['admin'],
      isAdmin: false,
    });
  });
  it('格式不符一律當成沒有權限', () => {
    const none = { roles: [], aal: null, isAdmin: false, isModerator: false, adminRequiresMfa: true };
    expect(parseMyRoles(null)).toEqual(none);
    expect(parseMyRoles('admin')).toEqual(none);
    expect(parseMyRoles({ roles: 'admin', is_admin: 'true' })).toEqual(none);
  });
  it('不認得的角色名稱丟掉', () => {
    expect(parseMyRoles({ roles: ['admin', 'superuser'], is_admin: true }).roles).toEqual(['admin']);
  });
  it('admin_requires_mfa 只有明確 false 才是 false', () => {
    expect(parseMyRoles({ admin_requires_mfa: false }).adminRequiresMfa).toBe(false);
    expect(parseMyRoles({}).adminRequiresMfa).toBe(true);
  });
});
