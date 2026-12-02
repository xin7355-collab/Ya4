/**
 * iOS／Android：使用者角色（admin／moderator），來源是 `my_roles()`（查 private.user_roles＋aal2）。
 * 只有完成兩步驟驗證（aal2）且資料庫承認（is_admin／has_role）才回傳角色；其餘一律 null。
 * 絕不讀 user_metadata 判斷權限（使用者可自改）。網頁版見 useUserRole.ts（一律 null）。
 */
import { useMyRoles, useStaffStep } from './useStaff';

export type UserRole = 'admin' | 'moderator';

export function useUserRole(): UserRole | null {
  const step = useStaffStep();
  const ready = step.data?.kind === 'ready';
  const roles = useMyRoles(ready);
  if (!ready || !roles.data) return null;
  if (roles.data.isAdmin) return 'admin';
  if (roles.data.isModerator) return 'moderator';
  return null;
}
