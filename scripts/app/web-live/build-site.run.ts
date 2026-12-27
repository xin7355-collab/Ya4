/**
 * 做出正式資料的網頁版（ADR-0022）：npm run app:web-live。
 * 讀正式資料庫 → 做成檔案 → 拿真的資料核對查詢規則 → 放進示意版的網站裡。發佈由 .github/workflows/pages.yml 負責。
 *
 * 這個檔案不是測試（檔名不是 .test.ts，npm test 不會跑），只由同資料夾的 jest.config.js 執行；
 * 用 Jest 執行的理由和 scripts/app/live-api/check-live-api.run.ts 一樣。
 *
 * 環境變數：
 *   EXPO_PUBLIC_SUPABASE_URL、EXPO_PUBLIC_SUPABASE_ANON_KEY   兩個公開值（scripts/app/public-env.sh 產生）
 *   WEB_LIVE_SITE        示意版的打包輸出（已加 noindex、有 404.html），正式版會放進它的 app/
 *   WEB_LIVE_APP         正式版的打包輸出（已加 noindex）
 *   WEB_LIVE_BUILD_URL   正式版的網址，例：https://xin7355-collab.github.io/Ya4/app/
 * 有任何一步不對：印 ::error、結束碼不是 0，後面就不會發佈，網站維持上一版。
 * 紀錄是公開的：只印數字與項目名稱，不印網址、金鑰、場地內容，也不印連線錯誤的原文（裡面有專案網址）。
 */
import { test } from '@jest/globals';
import { createClient } from '@supabase/supabase-js';
import { resolve } from 'node:path';

import { SupabaseVenueRepository } from '@/services/repositories/supabase';
import { DB_REQUEST_TIMEOUT_MS } from '@/services/supabase/client';

import { nodeFetch } from '../live-api/nodeFetch';
import { assembleSite } from './assembleSite';
import { compareWithDatabase, listVenues, publicMessage, readDataFiles } from './dataFiles';

/** 不用 console.log：Jest 會在每一行後面加上呼叫位置，GitHub 的 ::error 也要在行首才認得 */
const print = (line: string) => process.stdout.write(`${line}\n`);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// 名稱用變數：寫成 process.env.EXPO_PUBLIC_… 會被 Expo 的 babel 設定在轉檔時換成固定值（還會進 Jest 的快取）
function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`沒有設定 ${name}`);
  return value;
}

test(
  '做出正式資料的網頁版',
  async () => {
    try {
      const started = Date.now();
      const client = createClient(required('EXPO_PUBLIC_SUPABASE_URL'), required('EXPO_PUBLIC_SUPABASE_ANON_KEY'), {
        db: { retry: false, timeout: DB_REQUEST_TIMEOUT_MS },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: nodeFetch },
      });
      const repo = new SupabaseVenueRepository(client);
      const listed = await listVenues(client, sleep);
      const files = await readDataFiles({ listed, repo, now: new Date(started), sleep });
      print(`讀到 ${files.singles.length} 個場地、${files.stallLists.stallLists.length} 份攤位清單（${Math.round((Date.now() - started) / 1000)} 秒）`);

      const { asked, different } = await compareWithDatabase(files, repo, { now: () => new Date(), sleep });
      if (different.length > 0) {
        throw new Error(
          `網頁版和資料庫的答案不一樣：${different.join('、')}。剛好在寫入資料的話重跑一次就好；一直不一樣，是查詢規則改了、src/services/repositories/local.ts 沒有跟著改。`,
        );
      }
      print(`拿 ${asked} 個問題問資料庫和網頁版（每一區、找攤位每一頁都問），加上每個場地頁，答案都一樣`);

      const report = assembleSite({
        siteDir: resolve(required('WEB_LIVE_SITE')),
        appDir: resolve(required('WEB_LIVE_APP')),
        repoDir: resolve(__dirname, '../../..'),
        url: required('WEB_LIVE_BUILD_URL'),
        files,
        now: new Date(started),
      });
      print(`場地頁 ${report.venuePages} 頁，第一次打開要下載的資料 ${Math.round(report.dataBytes / 1024)} KB（壓縮後）`);
    } catch (error) {
      const message = publicMessage(error);
      print(`::error title=正式資料的網頁版沒有做出來::${message} 網站維持上一版，沒有發佈。`);
      throw new Error(message);
    }
  },
  // 比 workflow 那一步的上限短：真的卡住時由這裡結束，紀錄看得到停在哪裡
  15 * 60_000,
);
