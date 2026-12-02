/**
 * 網頁版（與預設）：一律回傳 null，不顯示任何管理入口。
 * 管理員只在 iOS／Android 登入（ADR-0003：GitHub Pages 無法設定 CSP，管理員 session 不放網頁）；
 * iOS／Android 版見 useUserRole.native.ts（以 my_roles() 判斷，且必須完成兩步驟驗證）。
 */
export type UserRole = 'admin' | 'moderator';

export function useUserRole(): UserRole | null {
  return null;
}
