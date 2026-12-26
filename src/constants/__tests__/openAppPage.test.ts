/**
 * 在 iPhone 打開 App 的固定入口頁（public/open/index.html；ADR-0013 補充：固定連結）。
 * 為什麼要測：靜態頁沒有 JavaScript，按鈕的連結是寫死的。它們要和 app.json、推送腳本一致，
 * 否則按鈕會打開「找不到相容的更新」或別的頻道——創辦人只會看到「打不開」或舊版，看不出原因。
 * - 專案 ID＝app.json extra.eas.projectId。
 * - 一個 Expo SDK 用一個 runtime（ADR-0013 補充：Expo Go 換版）：專案現在的 SDK（package.json）在頁面上要有按鈕，
 *   那顆按鈕的 runtime-version＝app.json version（runtimeVersion 是 appVersion 規則）。
 *   升級 SDK 忘了換 version、或換了 version 沒改這頁，測試會失敗。
 * - 頻道＝推送腳本 scripts/app/eas-update.sh 推的兩個頻道，而且腳本用 --channel 推送、組的固定連結格式和這頁一樣
 *   （改回 --branch 時，頻道不保證指到剛推的分支）。
 * - 頁面上引號裡的 App 文字（示意資料橫幅）要真的是 App 上的字。
 * - 頁面本身：noindex、手機寬度、沒有 JavaScript 與外部資源（與 contentPolicy.test.ts 同一套規則）。
 * 版面、按鈕大小與對比度在真的瀏覽器裡由 e2e/open-app.spec.ts 檢查；推送腳本的行為（固定連結驗證、紅燈條件）
 * 由 scripts/app/eas-update.test.sh 檢查。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { DEMO_MODE_BANNER } from '@/constants/attribution';
import { PRIVACY_POLICY_URL } from '@/constants/policies';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');

const PAGE_FILE = ['public', 'open', 'index.html'] as const;
const HTML = read(...PAGE_FILE);
const SCRIPT = read('scripts', 'app', 'eas-update.sh');
const WORKFLOW = read('.github', 'workflows', 'app-preview.yml');

interface AppJson {
  expo: {
    version: string;
    runtimeVersion?: { policy?: string } | string;
    updates?: { url?: string };
    extra?: { eas?: { projectId?: string } };
  };
}
const APP = (JSON.parse(read('app.json')) as AppJson).expo;
const PROJECT_ID = APP.extra?.eas?.projectId ?? '';
/** 專案現在的 Expo SDK 主版本（「~58.1.0」→「58」） */
const PROJECT_SDK = /^[~^]?(\d+)\./.exec(
  (JSON.parse(read('package.json')) as { dependencies: Record<string, string> }).dependencies.expo ?? '',
)?.[1];

/** 使用者讀得到的字：去掉 HTML 註解、style 與標籤，拿掉空白（HTML 換行會把一句中文切成兩行） */
const TEXT = HTML.replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/<[^>]+>/g, '')
  .replace(/\s+/g, '');

/** 頁面上每個 <a>：網址（&amp; 還原成 &）、是給哪一版 Expo Go 的（data-sdk）、按鈕文字 */
const LINKS = [...HTML.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
  url: new URL((/\bhref="([^"]*)"/.exec(m[1] ?? '')?.[1] ?? '').replace(/&amp;/g, '&')),
  sdk: /\bdata-sdk="(\d+)"/.exec(m[1] ?? '')?.[1],
  label: (m[2] ?? '').replace(/<[^>]+>/g, '').trim(),
}));
const channelOf = (l: (typeof LINKS)[number]) => l.url.searchParams.get('channel-name');
const runtimeOf = (l: (typeof LINKS)[number]) => l.url.searchParams.get('runtime-version');

describe('入口頁本身（public/open/index.html）', () => {
  it('繁體中文、手機寬度、不給搜尋引擎收錄、跟著系統切換深色', () => {
    expect(HTML).toMatch(/<html lang="zh-Hant-TW">/);
    expect(HTML).toMatch(/<meta charset="utf-8"/);
    expect(HTML).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1/);
    expect(HTML).toMatch(/<meta name="robots" content="noindex, nofollow"/);
    expect(HTML).toMatch(/@media \(prefers-color-scheme: dark\)/);
    expect(HTML).toContain('<title>打開攤販人生</title>');
  });

  it('沒有 JavaScript、不載入任何外部資源；連結只有三個按鈕', () => {
    const lower = HTML.toLowerCase();
    for (const banned of ['<script', '<link', '<img', '<iframe', ' src=', '@import', 'url(', 'http://']) {
      expect(lower).not.toContain(banned);
    }
    expect(LINKS.map((l) => l.label)).toEqual(['打開最新版', 'Expo Go 更新後按這個', '打開示意資料版']);
  });

  it('發佈位置：和隱私權政策同一個網站的 /Ya4/open/（推送摘要與文件給的入口頁網址）', () => {
    expect(existsSync(join(ROOT, ...PAGE_FILE))).toBe(true);
    // public/ 原樣複製到網頁打包輸出：public/open/index.html → <子路徑>/open/
    expect(new URL('../open/', PRIVACY_POLICY_URL).href).toBe('https://xin7355-collab.github.io/Ya4/open/');
    // 推送腳本用 GITHUB_REPOSITORY 組同一個網址（帳號轉小寫；行為由 eas-update.test.sh 檢查）
    expect(SCRIPT).toContain('pages_url="https://${owner,,}.github.io/${GITHUB_REPOSITORY#*/}/open/"');
  });
});

describe('按鈕的固定連結＝app.json＋package.json 的 SDK＋推送腳本的頻道', () => {
  it('app.json：有 EAS 專案、推送網址是這個專案、runtime 用 appVersion 規則（runtime＝version）', () => {
    expect(PROJECT_ID).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(APP.updates?.url).toBe(`https://u.expo.dev/${PROJECT_ID}`);
    // 換成 fingerprint 等規則時 runtime 不再等於 version，這頁寫死的 runtime-version 就會錯：要一起改設計
    expect(APP.runtimeVersion).toEqual({ policy: 'appVersion' });
    expect(APP.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('每個按鈕：exp://u.expo.dev/<專案 ID>?runtime-version=<runtime>&channel-name=<頻道>，頻道依序是正式版兩顆、示意資料版', () => {
    for (const { url, sdk } of LINKS) {
      expect(url.protocol).toBe('exp:');
      expect(url.host).toBe('u.expo.dev');
      expect(url.pathname).toBe(`/${PROJECT_ID}`);
      expect([...url.searchParams.keys()]).toEqual(['runtime-version', 'channel-name']);
      expect(url.searchParams.get('runtime-version')).toMatch(/^\d+\.\d+\.\d+$/);
      expect(sdk).toMatch(/^\d+$/);
    }
    expect(LINKS.map(channelOf)).toEqual(['preview', 'preview', 'preview-demo']);
  });

  it('一個 SDK 用一個 runtime：專案現在的 SDK 在頁面上有按鈕，而且 runtime＝app.json 的 version', () => {
    // 這裡失敗多半是升級了 Expo SDK：app.json 的 version 也要換（新 SDK 用新的 runtime），入口頁要有給那一版 Expo Go 的按鈕。
    // 不換就推上去，新 SDK 的版本會蓋掉「打開最新版」，手機上還沒更新的 Expo Go 馬上打不開（步驟見 DEVELOPMENT §9.6）
    expect(PROJECT_SDK).toMatch(/^\d+$/);
    const mine = LINKS.filter((l) => l.sdk === PROJECT_SDK && channelOf(l) === 'preview');
    expect(mine.map(runtimeOf)).toEqual([APP.version]);
    // 同一個 SDK 的按鈕（正式版、示意資料版）runtime 相同；不同 SDK 的一定不同
    const runtimes = new Map(LINKS.map((l) => [l.sdk, runtimeOf(l)]));
    expect(LINKS.map(runtimeOf)).toEqual(LINKS.map((l) => runtimes.get(l.sdk)));
    expect(new Set(runtimes.values()).size).toBe(runtimes.size);
  });

  it('兩顆正式版的按鈕給不同的 Expo Go；第二顆說清楚什麼時候按：引用的英文就是 Expo Go 的錯誤訊息', () => {
    const [now, next] = LINKS;
    expect(now?.sdk).not.toBe(next?.sdk);
    // 字句照 Expo 官方說明（docs.expo.dev「Expo Go version mismatch」），創辦人才對得起來
    expect(TEXT).toContain('ProjectisincompatiblewiththisversionofExpoGo');
    expect(TEXT).toContain('請跟Claude說「ExpoGo換版了，請升級App」');
  });

  it('推送腳本：用 --channel 推送、頻道只有這兩個、組出的固定連結格式和按鈕一樣', () => {
    expect(SCRIPT).toMatch(/update --channel "\$branch"/);
    // 不能再用 --branch：頻道不一定指到那個分支，固定連結就不保證是剛推的版本
    expect(SCRIPT).not.toMatch(/update[^\n]*--branch/);
    expect(SCRIPT).toMatch(/^\s+preview\) ;;$/m);
    expect(SCRIPT).toMatch(/^\s+preview-demo\)$/m);
    expect(SCRIPT).toContain(
      'stable_url="exp://u.expo.dev/$project_id?runtime-version=$runtime&channel-name=$branch"',
    );
    // 工作流程依資料模式選頻道：示意資料→preview-demo，其他（正式資料、自動推送）→preview
    expect(WORKFLOW).toContain("EAS_BRANCH: ${{ env.DATA == '示意資料' && 'preview-demo' || 'preview' }}");
    expect(WORKFLOW).toContain('DATA: ${{ matrix.data }}');
  });

  it('自動推送兩版都推（示意資料版曾經只有手動才推，停在舊版兩個多星期）；推完逐一確認每顆按鈕打得開', () => {
    expect(WORKFLOW).toContain(`|| '["正式資料","示意資料"]') }}`);
    expect(WORKFLOW).toMatch(/fail-fast: false/);
    const push = WORKFLOW.indexOf('run: bash scripts/app/eas-update.sh');
    const check = WORKFLOW.indexOf('run: bash scripts/app/check-entry-links.sh');
    expect(push).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(push);
  });
});

describe('頁面上說到 App 的地方是真的', () => {
  it('示意資料版的分辨方法：引號裡的字是示意資料橫幅的開頭', () => {
    expect(TEXT).toContain('每一頁上方有「目前顯示示意資料」');
    expect(DEMO_MODE_BANNER.startsWith('目前顯示示意資料')).toBe(true);
  });

  it('示意資料版不能登入管理員：管理員登入畫面在示意資料模式只顯示「示意資料模式不能登入」', () => {
    expect(TEXT).toContain('不能登入管理員');
    expect(read('src', 'features', 'admin', 'screens', 'StaffScreen.native.tsx')).toContain('title="示意資料模式不能登入"');
  });

  it('舊連結的警告日期＝推送腳本摘要裡的日期（兩邊說同一件事）', () => {
    expect(TEXT).toContain('2026年12月11日以前給的連結');
    expect(SCRIPT).toContain('2026-12-11 以前給的連結只會打開當時那一版');
  });
});
