/**
 * 內容政策（public/content-policy/index.html；APP_SPEC §4.8.1、§4.9「政策連結」、§6）寫的每件事都要是真的。
 * 頁面上寫到 App 行為的地方，逐一對照程式、常數與 SQL：改了合法性類別與說明、可信度標籤與過時天數、固定提醒文字、
 * 投稿頁的「我們不收什麼」、排序與贊助、只開 https 連結、合法性未查證的地點照樣公開（ADR-0021）、不顯示照片，卻忘了改政策，
 * 測試就會失敗——政策說的和 App 做的不一樣，就是對使用者說謊。
 * 也檢查頁面本身（與隱私權政策頁同一套規則，privacyPolicy.test.ts）：noindex、手機寬度、沒有 JavaScript 與外部資源。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import {
  DISCLAIMER_FEE_RECRUITMENT,
  DISCLAIMER_FULL,
  DISCLAIMER_SHORT,
  LEGAL_BASIS_AUTHORITY_NOTE,
  LEGAL_UNKNOWN_NOTICE,
  MAP_ATTRIBUTION_SHORT,
} from '@/constants/attribution';
import { CREDIBILITY, LEGAL_BASIS } from '@/constants/kinds';
import { CONTENT_POLICY_URL, PRIVACY_POLICY_URL, SORTING_POLICY } from '@/constants/policies';
import { SUBMIT_REJECTS } from '@/constants/submitGuide';
import { DEFAULT_FIND_FILTERS, toFindFilters } from '@/features/find/filters';
import { isSafeHttpsUrl } from '@/lib/adminVenue';
import { stalenessRule } from '@/lib/credibilityInfo';
import { FRESHNESS_POLICIES } from '@/lib/freshness';
import { prepareVenueImport, VENUE_IMPORT_TEMPLATE_HEADER } from '@/lib/importVenueCsv';
import { isHttpsLink } from '@/lib/venueActions';
import type { CredibilityLabel, FreshnessFactType, LegalBasis } from '@/types/domain';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');

const POLICY_FILE = ['public', 'content-policy', 'index.html'] as const;
const HTML = read(...POLICY_FILE);

/** 拿掉所有空白：HTML 換行會把一句中文切成兩行，比對前先接回去 */
const squash = (s: string) => s.replace(/\s+/g, '');

/** 使用者讀得到的字：去掉 HTML 註解、style 與標籤（檔頭註解提到的事不算「政策有寫」） */
const VISIBLE = HTML.replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/gi, '');
const TEXT = squash(VISIBLE.replace(/<[^>]+>/g, ''));

/**
 * 每個段落（<p>）與清單項目（<li>）各自的完整文字。App 的固定文字要「整段相同」，不能只是「包含在頁面某處」：
 * 程式裡的句子被截短（「本站不經手訂金或頂讓金」改成「本站不經手訂金」）時，短的那句仍包含在政策的長句裡，
 * 只比對「包含」抓不到兩邊已經不一樣。
 */
const BLOCKS = [...VISIBLE.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => squash((m[2] ?? '').replace(/<[^>]+>/g, '')));

/** 頁面上有一個段落或清單項目，完整文字＝expected */
function expectBlock(expected: string) {
  expect(BLOCKS).toContain(squash(expected));
}

/** 最新一版（檔名排序最後）定義 public.<name> 的 migration 裡，這個函式的本體（到 $$; 為止） */
function latestFunctionSql(name: string): string {
  const dir = join(ROOT, 'supabase', 'migrations');
  const head = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`, 'i');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .filter((f) => head.test(read('supabase', 'migrations', f)));
  const last = files.at(-1);
  if (!last) throw new Error(`找不到定義 public.${name} 的 migration`);
  const sql = read('supabase', 'migrations', last);
  const start = sql.search(head);
  const end = sql.indexOf('$$;', start);
  if (end < 0) throw new Error(`public.${name} 的本體沒有以 $$; 結束（改了寫法要一起改這個測試）`);
  return sql.slice(start, end);
}

/** src 底下（不含 __tests__）的所有 .ts／.tsx，回傳 [相對路徑, 內容] */
function sourceFiles(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== '__tests__') walk(rel);
      } else if (/\.tsx?$/.test(e.name)) {
        out.push([rel, read(rel)]);
      }
    }
  };
  walk('src');
  return out;
}

describe('內容政策頁本身（public/content-policy/index.html）', () => {
  it('繁體中文、手機寬度、不給搜尋引擎收錄、跟著系統切換深色', () => {
    expect(HTML).toMatch(/<html lang="zh-Hant-TW">/);
    expect(HTML).toMatch(/<meta charset="utf-8"/);
    expect(HTML).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1/);
    expect(HTML).toMatch(/<meta name="robots" content="noindex, nofollow"/);
    expect(HTML).toMatch(/@media \(prefers-color-scheme: dark\)/);
    expect(HTML).toContain('<title>內容政策｜攤販人生</title>');
  });

  it('沒有 JavaScript、不載入任何外部資源；唯一的連結是 App 用的那個隱私權政策網址', () => {
    const lower = HTML.toLowerCase();
    for (const banned of ['<script', '<link', '<img', '<iframe', ' src=', '@import', 'url(']) {
      expect(lower).not.toContain(banned);
    }
    // 內文會提到「http://」（第七段：不收非 https 連結），所以只擋屬性值裡的 http://
    expect(lower).not.toMatch(/=\s*["']?http:\/\//);
    const hrefs = [...HTML.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '');
    // 隱私權政策的網址改了（換網域）卻忘了改這頁，讀者會開到舊網址
    expect(hrefs).toEqual([PRIVACY_POLICY_URL]);
  });

  it('App 開的網址就是這個檔案發佈後的位置（GitHub Pages 的 /Ya4 子路徑下 /content-policy/），和隱私權政策同一個網站', () => {
    const url = new URL(CONTENT_POLICY_URL);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toMatch(/\.github\.io$/);
    // public/ 會原樣複製到網頁打包輸出：public/content-policy/index.html → <子路徑>/content-policy/
    expect(url.pathname).toBe('/Ya4/content-policy/');
    expect(existsSync(join(ROOT, ...POLICY_FILE))).toBe(true);
    expect(new URL(PRIVACY_POLICY_URL).origin).toBe(url.origin);
  });

  it('還有「待補」時，頁面上方一定要標「草稿」（不能拿掉草稿標示卻留著沒填的項目）', () => {
    if (TEXT.includes('待補')) expect(TEXT).toContain('草稿：本頁內容尚未經律師確認');
  });

  it('「72 小時內先隱藏」是內部目標（APP_SPEC §6.6），公開承諾時限要創辦人決定：頁面上不寫', () => {
    expect(TEXT).not.toMatch(/72小時/);
  });
});

describe('收錄哪些地點：合法性類別＝App 的徽章與說明', () => {
  const verified = (Object.keys(LEGAL_BASIS) as LegalBasis[]).filter((k) => LEGAL_BASIS[k].verified);

  it('每個查證過的類別都列出，名稱與說明和場地頁點徽章看到的一字不差', () => {
    expect(verified.length).toBeGreaterThanOrEqual(5);
    for (const k of verified) expectBlock(`${LEGAL_BASIS[k].label}：${LEGAL_BASIS[k].description}`);
  });

  it('合法性未查證：說明和場地頁徽章下方的提醒一樣；「找攤位」也會列出，只看已查證的篩選名稱寫對', () => {
    expect(LEGAL_BASIS.unknown.verified).toBe(false);
    expect(LEGAL_BASIS.unknown.description).toBe(LEGAL_UNKNOWN_NOTICE);
    // 提醒夾在段落中間：前後的字一起比對，提醒被截短或加長都會失敗
    expect(TEXT).toContain(
      squash(
        `灰色的「${LEGAL_BASIS.unknown.label}」：${LEGAL_UNKNOWN_NOTICE}「找攤位」也會列出這類地點；只想看查到依據的，打開「只看合法性已查證」篩選。`,
      ),
    );
    // 預設真的都列出：看送給 find_venues 的條件，不是看畫面狀態
    expect(toFindFilters(DEFAULT_FIND_FILTERS, { coords: null, now: new Date('2026-12-24T04:00:00Z') }).includeUnknownLegal).toBe(true);
    expect(read('src', 'components', 'find', 'FindFilterBar.tsx')).toContain('label="只看合法性已查證"');
  });

  it('「合法性還沒查到依據的地點也會放上來、標灰色」：把場地公開的管理路徑都不擋未查證（ADR-0021）', () => {
    expect(TEXT).toContain(squash('合法性還沒查到依據的地點，只要有管理單位或主辦單位、也有官方出處，一樣會放上來，標示灰色的「合法性未查證」'));
    // 政策不能再說「先存成草稿、不公開」（20261212000002 之前的規則）
    expect(TEXT).not.toContain(squash('先存成草稿、不公開'));
    // 新增場地、草稿 → 發佈、恢復營業、修改基本資料：最新一版都不再因為合法性未查證擋下
    for (const fn of ['admin_create_venue', 'admin_set_venue_status', 'admin_set_venue_operating_status', 'admin_update_venue']) {
      const sql = latestFunctionSql(fn);
      expect(sql).toContain('ADR-0021');
      expect(sql).not.toMatch(/raise exception '[^']*合法性(還沒|未)查證/);
      expect(sql).not.toContain('不能把合法性改回');
    }
  });

  it('CSV 匯入的場地：檔案裡多加「狀態」「可信度」欄也不會送出（伺服器沒給就是草稿、待驗證）', () => {
    const header = `${VENUE_IMPORT_TEMPLATE_HEADER},狀態,status,可信度,verification_level,verified_at`;
    const row =
      '第二市場,公有市場,公有市場,臺中市中區三民路二段87號,臺中市政府,04-2222-3333,120.684400,24.147700,,,,' +
      'published,published,官方確認,official_confirmed,2026-12-01';
    const result = prepareVenueImport(`${header}\n${row}\n`);
    if (!result.ok) throw new Error(result.message);
    expect(result.plan.issues).toEqual([]);
    expect(result.plan.rows).toHaveLength(1);
    const keys = Object.keys(result.plan.rows[0]?.raw ?? {});
    for (const banned of ['status', 'verification_level', 'verified_at']) expect(keys).not.toContain(banned);
    expect(result.plan.ignoredColumns).toEqual(expect.arrayContaining(['狀態', 'status', '可信度', 'verification_level']));
  });

  it('合法性類別只是本平台整理的結果：附上和場地頁說明一樣的「以主管機關公告為準」', () => {
    expectBlock(LEGAL_BASIS_AUTHORITY_NOTE);
  });
});

describe('資料來源、可信度與過時天數＝App 的標示', () => {
  it('場地頁真的有「資料來源」區；圖資出處的寫法和地圖上的一樣；示意資料的說明和免責全文一樣', () => {
    expect(TEXT).toContain(squash('每個場地頁的「資料來源」區列出這個場地的每一筆來源'));
    expect(read('src', 'app', 'venue', '[id].tsx')).toContain('<SectionHeader title="資料來源" />');
    // 出處夾在括號裡：「」一起比對，被截短也會失敗
    expect(TEXT).toContain(squash(`「${MAP_ATTRIBUTION_SHORT}」`));
    const demo = DISCLAIMER_FULL.find((p) => p.includes('示意'));
    expect(demo).toBeDefined();
    expectBlock(demo ?? '');
  });

  it('四種可信度標籤的名稱與意義＝徽章點開的說明', () => {
    for (const k of Object.keys(CREDIBILITY) as CredibilityLabel[]) {
      expectBlock(`${CREDIBILITY[k].label}：${CREDIBILITY[k].description}`);
    }
  });

  it('每一類資料多久算過時＝徽章點開時「多久算過時」那一句（天數與資料庫 freshness_policies 相同）', () => {
    for (const t of Object.keys(FRESHNESS_POLICIES) as FreshnessFactType[]) expectBlock(stalenessRule(t));
  });
});

describe('攤位費與招商、不收錄的內容、排序＝App 上的固定文字', () => {
  it('攤位費與招商的固定提醒一字不差，而且兩個區塊真的都有顯示；一般頁尾的提醒也一樣', () => {
    expectBlock(DISCLAIMER_FEE_RECRUITMENT);
    expect(read('src', 'components', 'venue', 'FeeModule.tsx')).toContain('<Disclaimer />');
    expect(read('src', 'components', 'venue', 'RecruitmentSection.tsx')).toContain('<Disclaimer />');
    expect(read('src', 'components', 'venue', 'Disclaimer.tsx')).toContain('text = DISCLAIMER_FEE_RECRUITMENT');
    expectBlock(DISCLAIMER_SHORT);
  });

  it('投稿頁「我們不收什麼」的每一條都在政策裡，寫法一樣（兩邊說的不能不一樣）', () => {
    for (const t of SUBMIT_REJECTS) expectBlock(t);
  });

  it('「只開啟 https:// 開頭的連結」：場地頁的按鈕與管理輸入的網址檢查都擋 http:// 與 javascript:', () => {
    expect(TEXT).toContain(squash('本服務只開啟 https:// 開頭的連結'));
    for (const bad of ['http://example.com', 'javascript:alert(1)', 'HTTP://EXAMPLE.COM']) {
      expect(isHttpsLink(bad)).toBe(false);
      expect(isSafeHttpsUrl(bad)).toBe(false);
    }
    expect(isHttpsLink('https://www.taichung.gov.tw/')).toBe(true);
    expect(isSafeHttpsUrl('https://www.taichung.gov.tw/')).toBe(true);
  });

  it('排序與贊助：和「關於」頁的排序與贊助政策逐段相同（寫的是實際的排序）', () => {
    for (const p of SORTING_POLICY) expectBlock(p);
  });
});

describe('聯絡方式與照片', () => {
  it('不放個人的電話：管理表單輸入手機號碼時，提醒要是單位公開的電話', () => {
    expect(TEXT).toContain(squash('不放攤商或其他個人的手機、LINE 或住址'));
    expect(read('src', 'lib', 'contactPhoneAdmin.ts')).toContain('不能放個人攤商的電話');
  });

  it('「目前不顯示照片」：App 沒有任何顯示圖片的元件，也沒有讀照片的程式（開始做照片就要先改政策第八段）', () => {
    expect(TEXT).toContain(squash('目前不顯示照片'));
    const offenders = sourceFiles()
      .filter(([, src]) => /from ['"]expo-image['"]|<Image(Background)?\b|\bphotos?\b|venue_photos|photos-public/i.test(src))
      .map(([rel]) => rel);
    expect(offenders).toEqual([]);
  });
});
