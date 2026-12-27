/**
 * 隱私權政策（public/privacy/index.html；APP_SPEC §4.9「政策連結」、§6.4、ADR-0008 §9）寫的每件事都要是真的。
 * 這裡把頁面上的數字與按鈕名稱對照程式與 SQL：改了保留天數、編號輪替、位置精度、快取天數、備份保存天數或按鈕名稱，
 * 卻忘了改政策（或「我的」頁的說明），測試就會失敗——政策說錯就是對使用者說謊，也違反個資法第 8 條的告知。
 * 也檢查頁面本身：noindex（CLAUDE.md §0.2）、手機寬度、沒有 JavaScript 與外部資源（看這頁不會讓任何第三方知道）。
 * 測不到的外部事實（Supabase 免費方案連線紀錄保存 1 天、GitHub Pages 記錄造訪者 IP）的出處寫在 ADR-0008 實作紀錄。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { PRIVACY_POLICY_URL } from '@/constants/policies';
import { INSTALL_ID_ROTATE_AFTER_DAYS } from '@/lib/analyticsInstallId';
import { COORD_DECIMALS } from '@/lib/geo';
import { CLEAR_CACHE_TITLE, CLEAR_FAVORITES_TITLE } from '@/lib/localData';
import { PERSIST_MAX_AGE_MS } from '@/services/query/queryClient';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');

const POLICY_FILE = ['public', 'privacy', 'index.html'] as const;
const HTML = read(...POLICY_FILE);

/** 拿掉所有空白：HTML 換行會把一句中文切成兩行，比對前先接回去 */
const squash = (s: string) => s.replace(/\s+/g, '');

/** 使用者讀得到的字：去掉 HTML 註解、style 與標籤（檔頭註解提到的事不算「政策有寫」） */
const TEXT = squash(
  HTML.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ''),
);

/** 最新一版（檔名排序最後）定義 private.analytics_maintenance 的 migration：清理規則以它為準 */
function latestAnalyticsMaintenanceSql(): string {
  const dir = join(ROOT, 'supabase', 'migrations');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const defining = files.filter((f) =>
    /create\s+or\s+replace\s+function\s+private\.analytics_maintenance\s*\(/i.test(read('supabase', 'migrations', f)),
  );
  const last = defining.at(-1);
  if (!last) throw new Error('找不到定義 private.analytics_maintenance 的 migration');
  return read('supabase', 'migrations', last);
}

function captureNumber(sql: string, re: RegExp, what: string): number {
  const m = re.exec(sql);
  if (!m?.[1]) throw new Error(`在清理規則裡找不到${what}（改了寫法要一起改這個測試）`);
  return Number(m[1]);
}

describe('隱私權政策頁本身（public/privacy/index.html）', () => {
  it('繁體中文、手機寬度、不給搜尋引擎收錄、跟著系統切換深色', () => {
    expect(HTML).toMatch(/<html lang="zh-Hant-TW">/);
    expect(HTML).toMatch(/<meta charset="utf-8"/);
    expect(HTML).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1/);
    expect(HTML).toMatch(/<meta name="robots" content="noindex, nofollow"/);
    expect(HTML).toMatch(/@media \(prefers-color-scheme: dark\)/);
  });

  it('沒有 JavaScript、不載入任何外部資源；連結只能是 https、mailto 或頁內錨點', () => {
    const lower = HTML.toLowerCase();
    for (const banned of ['<script', '<link', '<img', '<iframe', ' src=', '@import', 'url(', 'http://']) {
      expect(lower).not.toContain(banned);
    }
    const hrefs = [...HTML.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '');
    for (const href of hrefs) expect(href).toMatch(/^(https:\/\/|mailto:|#)/);
  });

  it('App 開的網址就是這個檔案發佈後的位置（GitHub Pages 的 /Ya4 子路徑下 /privacy/）', () => {
    const url = new URL(PRIVACY_POLICY_URL);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toMatch(/\.github\.io$/);
    // public/ 會原樣複製到網頁打包輸出：public/privacy/index.html → <子路徑>/privacy/
    expect(url.pathname).toBe('/Ya4/privacy/');
    expect(existsSync(join(ROOT, ...POLICY_FILE))).toBe(true);
    // 子路徑 /Ya4 是 pages.yml 打包時給的 EXPO_BASE_URL（repo 名稱）
    expect(read('.github', 'workflows', 'pages.yml')).toContain('EXPO_BASE_URL="/${GITHUB_REPOSITORY#*/}" npx expo export');
  });

  it('還有「待補」時，頁面上方一定要標「草稿」（不能拿掉草稿標示卻留著沒填的項目）', () => {
    if (TEXT.includes('待補')) expect(TEXT).toContain('草稿：本頁內容尚未經律師確認');
  });
});

describe('政策寫的事實＝程式與資料庫實際的行為', () => {
  const maintenance = latestAnalyticsMaintenanceSql();
  const rawDays = captureNumber(
    maintenance,
    /occurred_at\s*<\s*now\(\)\s*-\s*interval\s*'(\d+)\s+days'/i,
    '原始事件的保存天數',
  );
  const weeklyDays = captureNumber(
    maintenance,
    /week_start\s*<\s*public\.taipei_today\(\)\s*-\s*(\d+)/i,
    '每週彙總的保存天數',
  );

  it('原始使用紀錄與每週彙總的保存天數＝資料庫清理規則', () => {
    expect(TEXT).toContain(squash(`原始紀錄保存 ${rawDays} 天`));
    expect(TEXT).toContain(squash(`每週彙總的數字（不含匿名編號）保存 ${weeklyDays} 天`));
  });

  it('「每天的例行清理」：每日排程的 workflow 有清理 job，備份失敗也照跑，不靠 App 流量', () => {
    expect(TEXT).toContain(squash(`原始紀錄保存 ${rawDays} 天，超過的在每天的例行清理時刪除`));
    const yml = read('.github', 'workflows', 'db-backup.yml');
    expect(yml).toMatch(/cron:\s*'\d+ \d+ \* \* \*'/); // 每天都跑的排程
    // maintenance job：排在備份之後，但不因備份失敗而跳過（只有取消才不跑）
    const job = /\n {2}maintenance:\n([\s\S]*?)(?=\n {2}[a-z][\w-]*:\n|$)/.exec(yml)?.[1] ?? '';
    expect(job).toMatch(/\n {4}needs: backup\n/);
    expect(job).toMatch(/\n {4}if: \$\{\{ !cancelled\(\) \}\}\n/);
    expect(job).toContain('run: bash scripts/ops/analytics-maintenance.sh "$RUNNER_TEMP/db-url"');
    // 每天的排程走 backup 模式，清理 job 只在 backup 模式做事
    expect(yml).toMatch(/\n {2}MODE: .*'restore-drill' \|\| 'backup'\) \}\}\n/);
    expect(job).toContain('if [ "$MODE" != backup ]; then');
    // 腳本呼叫的就是定義保存天數的那個清理函式
    expect(read('scripts', 'ops', 'analytics-maintenance.sh')).toContain(
      '"select private.analytics_maintenance(null) as r"',
    );
  });

  it('匿名編號的輪替天數＝程式；「我的」頁開關下的說明也一樣', () => {
    expect(TEXT).toContain(squash(`匿名編號使用滿 ${INSTALL_ID_ROTATE_AFTER_DAYS} 天後會自動換新`));
    const settings = squash(read('src', 'components', 'profile', 'AnalyticsSettings.tsx'));
    expect(settings).toContain(squash(`編號每 ${INSTALL_ID_ROTATE_AFTER_DAYS} 天自動更換，原始紀錄保留 ${rawDays} 天。`));
  });

  it('送到伺服器前的位置精度＝程式四捨五入的小數位數（3 位約 100 公尺）', () => {
    expect(TEXT).toContain(squash(`四捨五入到小數第 ${COORD_DECIMALS} 位（約 100 公尺）`));
    expect(COORD_DECIMALS).toBe(3); // 「約 100 公尺」只對 3 位成立；改位數要一起改這句話
  });

  it('場地資料在手機上的暫存天數＝持久化快取的上限', () => {
    const days = PERSIST_MAX_AGE_MS / (24 * 60 * 60 * 1000);
    expect(Number.isInteger(days)).toBe(true);
    expect(TEXT).toContain(squash(`最多暫存 ${days} 天`));
    expect(TEXT).toContain(squash(`暫存的場地資料最多 ${days} 天`));
  });

  it('資料庫備份：每天一次、每份保存天數與備份中斷時至少留的份數＝備份清理規則（ADR-0012）', () => {
    const prune = read('scripts', 'backup', 'prune-plan.sh');
    const keepDays = captureNumber(prune, /keep_days="\$\{2:-(\d+)\}"/, '備份保存天數的預設值');
    const keepMin = captureNumber(prune, /keep_min="\$\{3:-(\d+)\}"/, '備份至少保留份數的預設值');
    // r2.sh 清理時只傳「現在時間」，用的就是上面的預設值；改成另外傳天數或份數時，這裡與政策要一起改
    expect(read('scripts', 'backup', 'r2.sh')).toMatch(/prune-plan\.sh" "\$\(date -u \+%s\)"\)/);
    expect(TEXT).toContain(squash(`每份保存 ${keepDays} 天後刪除`));
    expect(TEXT).toContain(squash(`會多保留最近的 ${keepMin} 份`));
    // 「每天」：db-backup.yml 有一個每天都跑的備份排程（分 時 * * *）
    expect(read('.github', 'workflows', 'db-backup.yml')).toMatch(/cron:\s*'\d+ \d+ \* \* \*'\s*#[^\n]*備份/);
    expect(TEXT).toContain('每天把資料庫加密備份一次');
    // 存放備份的業者要列在「提供給誰」
    expect(TEXT).toContain(squash('Cloudflare（存放加密的資料庫備份）'));
  });

  it('政策叫使用者去按的按鈕，App 裡真的有這些名稱', () => {
    expect(TEXT).toContain(`「${CLEAR_CACHE_TITLE}」`);
    expect(TEXT).toContain(`「${CLEAR_FAVORITES_TITLE}」`);

    const settings = read('src', 'components', 'profile', 'AnalyticsSettings.tsx');
    expect(TEXT).toContain('「分享匿名使用統計」');
    expect(settings).toContain('accessibilityLabel="分享匿名使用統計"');
    expect(TEXT).toContain(squash('「重設統計 ID」'));
    expect(settings).toContain('title="重設統計 ID"');

    // 政策說只有這兩個地方會請求定位（管理員的選點是工作人員，另外寫在政策的管理員段落）
    expect(TEXT).toContain('地圖頁的「附近」');
    expect(read('src', 'app', '(tabs)', 'index.tsx')).toContain('label="附近"');
    expect(TEXT).toContain('「找攤位」使用「距離」篩選');
    expect(read('src', 'components', 'find', 'FindFilterBar.tsx')).toContain('label="距離"');
  });

  it('用到定位的程式只有政策寫到的那幾處：新增一處就要先改政策的「位置」一段', () => {
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name !== '__tests__') walk(rel);
        } else if (/\.tsx?$/.test(e.name) && /from '(expo-location|@\/services\/location)'/.test(read(rel))) {
          users.push(rel);
        }
      }
    };
    walk('src');
    expect(users.sort()).toEqual([
      'src/components/admin/VenueLocationField.tsx', // 管理員選點（政策「管理員帳號」一段）
      'src/features/find/useFindLocation.ts', // 找攤位的「距離」
      'src/features/map/useNearby.ts', // 地圖頁的「附近」
      'src/services/location/index.ts', // 定位服務本身（四捨五入到小數 3 位）
    ]);
  });
});
