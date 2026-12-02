/**
 * 網頁版（與預設）：不保存任何登入 session。
 * 網頁版不提供管理員登入（ADR-0003：GitHub Pages 無法設定 CSP，管理員 session 不放網頁），
 * 一般使用者在 P1 也不登入，所以這裡刻意不給儲存。iOS／Android 版見 sessionStorage.native.ts。
 */
import type { SupportedStorage } from '@supabase/supabase-js';

export { STAFF_SESSION_KEY } from './staffSessionKey';

export const staffSessionStorage: SupportedStorage | undefined = undefined;
