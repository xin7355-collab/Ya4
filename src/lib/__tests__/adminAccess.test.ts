import { describe, expect, it } from '@jest/globals';

import { adminAccess, rolesAccess, type RolesState } from '@/lib/adminAccess';
import type { StaffStep } from '@/lib/staffAuth';

const ADMIN: RolesState = { pending: false, failed: false, roles: { isAdmin: true } };
const NOT_ADMIN: RolesState = { pending: false, failed: false, roles: { isAdmin: false } };
const ROLES_PENDING: RolesState = { pending: true, failed: false, roles: undefined };
const ROLES_FAILED: RolesState = { pending: false, failed: true, roles: undefined };

const STEPS: (StaffStep['kind'] | undefined)[] = ['signed-out', 'enroll', 'challenge', 'ready', undefined];

describe('rolesAccess（登入完成之後）', () => {
  it('讀取中 → checking', () => {
    expect(rolesAccess(ROLES_PENDING)).toBe('checking');
  });

  it('讀失敗 → roles-error（給重新載入，不說成「不是管理員」）', () => {
    expect(rolesAccess(ROLES_FAILED)).toBe('roles-error');
  });

  it('重讀失敗、手上還有「是管理員」的舊資料 → 仍是 roles-error，不沿用舊權限', () => {
    expect(rolesAccess({ pending: false, failed: true, roles: { isAdmin: true } })).toBe('roles-error');
  });

  it('讀完卻沒有資料 → roles-error', () => {
    expect(rolesAccess({ pending: false, failed: false, roles: undefined })).toBe('roles-error');
  });

  it('不是管理員（例如只有審核員角色）→ not-admin', () => {
    expect(rolesAccess(NOT_ADMIN)).toBe('not-admin');
  });

  it('是管理員 → admin', () => {
    expect(rolesAccess(ADMIN)).toBe('admin');
  });

  it('isAdmin 不是 true（解析壞掉的值）→ not-admin', () => {
    const odd = (v: unknown): RolesState => ({ pending: false, failed: false, roles: { isAdmin: v as boolean } });
    expect(rolesAccess(odd(undefined))).toBe('not-admin');
    expect(rolesAccess(odd('true'))).toBe('not-admin');
    expect(rolesAccess(odd(1))).toBe('not-admin');
  });
});

describe('adminAccess（管理畫面共用的門檻）', () => {
  it('示意資料模式 → demo（不管登入狀態與權限）', () => {
    for (const step of STEPS) {
      for (const roles of [ADMIN, NOT_ADMIN, ROLES_PENDING, ROLES_FAILED]) {
        expect(adminAccess({ configured: false, stepPending: false, step, roles })).toBe('demo');
      }
    }
  });

  it('登入狀態還在讀 → checking', () => {
    expect(adminAccess({ configured: true, stepPending: true, step: undefined, roles: ROLES_PENDING })).toBe('checking');
  });

  it.each<StaffStep['kind'] | undefined>(['signed-out', 'enroll', 'challenge', undefined])(
    '登入沒走完（%s）→ signed-out：即使權限查詢說是管理員也不顯示（aal1 不算）',
    (step) => {
      expect(adminAccess({ configured: true, stepPending: false, step, roles: ADMIN })).toBe('signed-out');
    },
  );

  it('登入完成：照 my_roles() 決定', () => {
    const at = (roles: RolesState) => adminAccess({ configured: true, stepPending: false, step: 'ready', roles });
    expect(at(ROLES_PENDING)).toBe('checking');
    expect(at(ROLES_FAILED)).toBe('roles-error');
    expect(at(NOT_ADMIN)).toBe('not-admin');
    expect(at(ADMIN)).toBe('admin');
  });

  it('窮舉：只有「有雲端、登入完成、權限讀到且是管理員」才是 admin', () => {
    let adminCount = 0;
    for (const configured of [false, true]) {
      for (const stepPending of [false, true]) {
        for (const step of STEPS) {
          for (const pending of [false, true]) {
            for (const failed of [false, true]) {
              for (const roles of [undefined, { isAdmin: false }, { isAdmin: true }]) {
                const access = adminAccess({ configured, stepPending, step, roles: { pending, failed, roles } });
                const expected =
                  configured && !stepPending && step === 'ready' && !pending && !failed && roles?.isAdmin === true;
                expect(access === 'admin').toBe(expected);
                if (access === 'admin') adminCount += 1;
              }
            }
          }
        }
      }
    }
    expect(adminCount).toBe(1);
  });
});
