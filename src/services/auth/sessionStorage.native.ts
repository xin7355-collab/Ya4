/**
 * iOS／Android：管理員登入 session 加密保存（LargeSecureStore，ADR-0004）。
 * 網頁版見 sessionStorage.ts（不保存）。
 */
import type { SupportedStorage } from '@supabase/supabase-js';

import { largeSecureStore } from './largeSecureStore';

export { STAFF_SESSION_KEY } from './staffSessionKey';

export const staffSessionStorage: SupportedStorage | undefined = largeSecureStore;
