/**
 * 這一版的資料從哪裡來（打包時就決定，執行中不會變）：
 * - `files`：正式資料放成檔案的網頁版（ADR-0022）。app.config.ts 把檔案的位置放進 extra.dataFilesUrl
 * - `supabase`：正式資料庫（iPhone 的 Expo Go）。兩個公開設定都有才算
 * - `mock`：示意資料（網頁預覽、本機開發、測試）
 *
 * 本機儲存（kv.web.ts）也要用，所以這裡只 import 套件與 config.ts（它不 import 任何東西），不會形成循環。
 */
import Constants from 'expo-constants';

import type { DataMode } from '@/types/domain';

import { isSupabaseConfigured } from './supabase/config';

const url: unknown = Constants.expoConfig?.extra?.dataFilesUrl;

/** 資料檔放在哪裡，例：/Ya4/app/data（結尾沒有斜線）；其他版本是 null */
export const dataFilesUrl: string | null = typeof url === 'string' && url !== '' ? url : null;

export const dataMode: DataMode = dataFilesUrl ? 'files' : isSupabaseConfigured ? 'supabase' : 'mock';
