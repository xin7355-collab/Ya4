/**
 * Supabase client（只在設定了 EXPO_PUBLIC_SUPABASE_URL 與 EXPO_PUBLIC_SUPABASE_ANON_KEY 時建立）。
 *
 * - 兩個值都是「可公開」的（anon/publishable key 設計上就公開，資料安全靠 RLS）
 * - service_role / secret key 永遠不可出現在前端或 repo
 * - 必須用 `process.env.EXPO_PUBLIC_*` 直接存取，Expo 才會在建置時內嵌
 *
 * 登入（ADR-0004）：
 * - auth.flowType = 'pkce'（OAuth／magic link 一律 PKCE，不用 implicit flow）
 * - P1 一般使用者免登入，全部以 anon 讀取；登入 session 只對管理員有意義
 * - P1b 才加 Sign in with Apple，session 改存 LargeSecureStore（expo-secure-store 加密金鑰＋
 *   加密後的 session），屆時再開 persistSession；**不可**把 session 存進快取用的 SQLite kv 或 AsyncStorage
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export const isSupabaseConfigured = SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0;

/**
 * PostgREST 請求逾時（毫秒，ADV-02）。Android 的 OkHttp 預設完全不逾時，訊號差時 TCP 卡住又沒收到 RST，
 * 請求會永遠不結束，並一直佔住全域佇列（同時 2 個）的名額，之後整個 App 的請求都排不到。
 * 15 秒：find_venues 篩費用在 3,000 筆時約 0.8 秒（DATABASE.md §5.2），留足餘裕。
 * 逾時由 postgrest-js 以 AbortError 回報，repositories/supabase.ts 的 unwrap 會判斷成「網路錯誤」並重試。
 */
export const DB_REQUEST_TIMEOUT_MS = 15_000;

let client: SupabaseClient | null = null;
let appStateBound = false;

/** 取得 Supabase client；未設定環境變數時回傳 null（App 改用示意資料） */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      // 關閉 supabase-js 內建的 PostgREST 重試（GET 遇網路錯誤／503／520 會自己再試 3 次）：
      // 重試統一由 TanStack Query 決定（只重試網路錯誤與 5xx，最多 3 次，見 src/lib/apiError.ts），
      // 否則兩層相乘，一次失敗最多會打 16 次請求。
      // timeout：見 DB_REQUEST_TIMEOUT_MS
      db: { retry: false, timeout: DB_REQUEST_TIMEOUT_MS },
      auth: {
        flowType: 'pkce',
        // P1 沒有一般使用者登入：不持久化 session（P1b 換成 LargeSecureStore 後再開）
        persistSession: false,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    bindAutoRefresh(client);
  }
  return client;
}

/** App 回到前景才自動更新 token（Supabase 對 React Native 的建議做法） */
function bindAutoRefresh(c: SupabaseClient) {
  if (appStateBound || Platform.OS === 'web') return;
  appStateBound = true;
  AppState.addEventListener('change', (state) => {
    if (state === 'active') c.auth.startAutoRefresh();
    else c.auth.stopAutoRefresh();
  });
}
