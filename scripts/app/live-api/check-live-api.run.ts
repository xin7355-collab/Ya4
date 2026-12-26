/**
 * 推送 App 之前的檢查：npm run app:check-api（說明見 checkLiveApi.ts）。
 *
 * 這個檔案不是測試（檔名不是 .test.ts，npm test 不會跑），只由 scripts/app/live-api/jest.config.js 執行；
 * 用 Jest 執行的理由和 scripts/data/bundle/make-bundle.gen.ts 一樣。
 *
 * 環境變數（scripts/app/public-env.sh 產生，兩個都是公開值）：
 *   EXPO_PUBLIC_SUPABASE_URL、EXPO_PUBLIC_SUPABASE_ANON_KEY
 *   沒設定：印 ::notice、當作通過（那樣打包出來的是示意資料版，不連資料庫）
 * 有任何一項讀不到：印 ::error（寫明下一步）、結束碼不是 0，後面的「推送到 Expo Go」就不會執行。
 */
import { test } from '@jest/globals';
import { createClient } from '@supabase/supabase-js';

import { SupabaseVenueRepository } from '@/services/repositories/supabase';
import { DB_REQUEST_TIMEOUT_MS } from '@/services/supabase/client';

import { checkLiveApi, failureAdvice } from './checkLiveApi';
import { nodeFetch } from './nodeFetch';

/** 不用 console.log：Jest 會在每一行後面加上呼叫位置，GitHub 的 ::error 也要在行首才認得 */
const print = (line: string) => process.stdout.write(`${line}\n`);

// 名稱用變數：寫成 process.env.EXPO_PUBLIC_… 會被 Expo 的 babel 設定在轉檔時換成固定值（還會進 Jest 的快取）
const env = (name: string): string => process.env[name]?.trim() ?? '';

test(
  '正式資料庫讀得到 App 要的資料',
  async () => {
    const url = env('EXPO_PUBLIC_SUPABASE_URL');
    const key = env('EXPO_PUBLIC_SUPABASE_ANON_KEY');
    if (!url || !key) {
      print('::notice title=推送前檢查略過::沒有設定正式資料庫的公開值，這一版用示意資料，不連資料庫。');
      return;
    }
    const client = createClient(url, key, {
      db: { retry: false, timeout: DB_REQUEST_TIMEOUT_MS },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: nodeFetch },
    });
    const report = await checkLiveApi(new SupabaseVenueRepository(client), {
      now: new Date(),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    });
    report.lines.forEach(print);
    if (report.ok) {
      print(`${report.lines.length} 項都讀得到，可以推送。`);
      return;
    }
    const { title, body } = failureAdvice(report);
    print(`::error title=${title}::${body}`);
    throw new Error(title);
  },
  // 比 workflow 那一步的上限短：真的卡住時由這裡結束，紀錄看得到停在哪一項
  4 * 60_000,
);
