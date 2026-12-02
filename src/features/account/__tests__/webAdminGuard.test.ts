/**
 * 網頁版的管理相關檔案（*.tsx／*.ts，iOS／Android 用 *.native.*）一律不顯示、不保存（ADR-0003 §2）。
 * e2e 用示意資料打包，抓不到「有連線雲端才出現」的入口；這裡在「已連線雲端」的前提下直接檢查網頁版檔案。
 * 用明確的副檔名載入（jest.requireActual），避免 jest（預設 iOS 平台）解析到 .native 版本。
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@/services/supabase/client', () => ({ isSupabaseConfigured: true, getSupabase: () => ({}) }));

describe('網頁版不提供管理員登入（即使已連線雲端資料庫）', () => {
  it('「我的」的入口一律不顯示', () => {
    const { StaffEntry } = jest.requireActual<unknown>('@/components/admin/StaffEntry.tsx') as { StaffEntry: () => unknown };
    expect(StaffEntry()).toBeNull();
  });

  it('角色一律 null（不顯示管理模式）', () => {
    const { useUserRole } = jest.requireActual<unknown>('@/features/account/useUserRole.ts') as { useUserRole: () => unknown };
    expect(useUserRole()).toBeNull();
  });

  it('/staff 只導回首頁', () => {
    const Screen = (jest.requireActual<unknown>('@/app/(admin)/staff.tsx') as { default: () => { props: { href: string } } }).default;
    expect(Screen().props.href).toBe('/');
  });

  it('不保存任何登入 session', () => {
    const { staffSessionStorage } = jest.requireActual<unknown>('@/services/auth/sessionStorage.ts') as { staffSessionStorage: unknown };
    expect(staffSessionStorage).toBeUndefined();
  });
});
