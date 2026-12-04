/**
 * Supabase 的兩個公開設定（EXPO_PUBLIC_SUPABASE_URL、EXPO_PUBLIC_SUPABASE_ANON_KEY）與「有沒有連正式資料」。
 *
 * - 兩個值都是「可公開」的（publishable key 設計上就公開，資料安全靠 RLS）；伺服器端金鑰永遠不可出現在前端（CLAUDE.md §6）
 * - 必須用 `process.env.EXPO_PUBLIC_*` 直接存取，Expo 才會在建置時內嵌
 * - **這個檔不 import 任何東西**（Jest 檢查）：本機資料庫的檔名（src/services/storage/kv.ts）也要看現在是正式資料
 *   還是示意資料。要是從 client.ts 拿，日後 client.ts 間接 import 到 kv.ts 就會形成循環，kv.ts 先執行時讀到
 *   undefined，正式版會悄悄改開示意資料的檔——使用者看起來就是收藏全部不見。沒有 import 的檔不可能形成循環。
 */
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** 兩個值都有才算連正式資料；少一個就用示意資料（App 照常運作，不會半連線） */
export const isSupabaseConfigured = SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0;
