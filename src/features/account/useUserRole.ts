/**
 * 使用者角色（admin / moderator）。
 * P1 尚未開放登入：一律回傳 null，管理入口不顯示。
 * P1b：登入後呼叫 RPC `my_roles()` 取得（角色表在 private schema，App 無法直接讀取）；
 * 管理員還需 MFA（aal2）才會被 `is_admin()` 承認，未完成 TOTP 驗證時應導向 MFA 畫面。
 * 絕不讀 user_metadata 判斷權限（使用者可自改）。
 */
export type UserRole = 'admin' | 'moderator';

export function useUserRole(): UserRole | null {
  return null;
}
