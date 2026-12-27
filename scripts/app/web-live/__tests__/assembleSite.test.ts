import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { DEMO_VENUES } from '@/data/demo/venues';
import { DATA_FILES_FORMAT } from '@/services/repositories/dataFiles';
import { buildDemoDetail } from '@/services/repositories/mock';
import type { VenueDetail } from '@/types/domain';

import { assembleSite } from '../assembleSite';
import type { DataFiles } from '../dataFiles';

const NOW = new Date('2026-12-01T04:00:00Z');
const URL_LIVE = 'https://example-user.github.io/Ya4/app/';
const NOINDEX = '<meta name="robots" content="noindex, nofollow" />';
const PAGE = `<!doctype html><html><head>${NOINDEX}<title>攤販人生</title></head><body></body></html>`;
/** 打包後，設定是包在字串裡的 JSON */
const LIVE_JS = String.raw`var c="{\"extra\":{\"dataFilesUrl\":\"/Ya4/app/data\"}}"; if(u.includes("supabase.co","*.supabase.in"))k.startsWith("sb_publishable_")`;

const venue = (index: number, change: Partial<VenueDetail>): VenueDetail => ({
  ...buildDemoDetail(DEMO_VENUES[index], NOW),
  isDemo: false,
  ...change,
});
const OPEN = venue(1, { shortId: 'abcdef01', name: '甲"市場' });
const PAUSED = venue(0, { shortId: 'abcdef00', name: '乙市場', status: 'temporarily_closed' });

function dataFiles(venues: VenueDetail[]): DataFiles {
  const generatedAt = NOW.toISOString();
  return {
    venues: { format: DATA_FILES_FORMAT, generatedAt, venues },
    stallLists: { format: DATA_FILES_FORMAT, stallLists: [] },
    singles: venues.map((v) => ({ format: DATA_FILES_FORMAT, generatedAt, venue: v, stallLists: [] })),
  };
}

let dir: string;
const site = (path: string) => join(dir, 'site', path);
const read = (path: string) => readFileSync(site(path), 'utf8');
const write = (path: string, content: string) => {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};
const assemble = (change: Partial<Parameters<typeof assembleSite>[0]> = {}) =>
  assembleSite({
    siteDir: join(dir, 'site'),
    appDir: join(dir, 'live'),
    repoDir: resolve(__dirname, '../../../..'),
    url: URL_LIVE,
    files: dataFiles([PAUSED, OPEN]),
    now: NOW,
    ...change,
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'web-live-'));
  for (const build of ['site', 'live']) {
    write(`${build}/index.html`, PAGE);
    write(`${build}/_expo/static/js/web/entry-1.js`, build === 'live' ? LIVE_JS : 'var c="{}"');
    write(`${build}/privacy/index.html`, PAGE);
    write(`${build}/metadata.json`, '{}');
  }
  write('site/404.html', PAGE);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('assembleSite（示意版＋正式版放成一個網站）', () => {
  it('正式版放在 app/，每個場地一頁；示意版的首頁不動，404 會轉到正式版', () => {
    const report = assemble();
    expect(report.venuePages).toBe(2);
    expect(read('index.html')).toBe(PAGE);
    expect(read('404.html')).toContain('"/Ya4/app/"');
    expect(read('app/index.html')).toContain(`<meta property="og:url" content="${URL_LIVE}" />`);
    const page = read('app/venue/abcdef01/index.html');
    expect(page).toContain(`<title>甲&quot;市場（${OPEN.countyName}${OPEN.districtName}）｜攤販人生</title>`);
    expect(page).toContain(`<meta property="og:url" content="${URL_LIVE}venue/abcdef01/" />`);
    expect(read('app/venue/abcdef00/index.html')).toContain('暫停營業');
    expect(JSON.parse(read('app/data/venue/abcdef01.json'))).toMatchObject({ venue: { id: OPEN.id } });
    expect(JSON.parse(read('app/data/venues.json')).venues).toHaveLength(2);
    // 壓縮好的那一份內容一模一樣
    for (const name of ['app/data/venues.json', 'app/data/stall-lists.json']) {
      expect(gunzipSync(readFileSync(site(`${name}.gz`))).toString('utf8')).toBe(read(name));
    }
    // 發佈前後的檢查用：挑的是有在營業的場地
    expect(JSON.parse(read('app/data/meta.json'))).toEqual({
      format: DATA_FILES_FORMAT,
      generatedAt: NOW.toISOString(),
      venues: 2,
      sample: 'abcdef01',
    });
  });

  it('每一頁都有 noindex；隱私權政策與打包資訊不重複放一份', () => {
    assemble();
    for (const page of ['404.html', 'app/index.html', 'app/venue/abcdef00/index.html']) expect(read(page)).toContain(NOINDEX);
    expect(existsSync(site('app/icon.png'))).toBe(true);
    expect(existsSync(site('app/privacy'))).toBe(false);
    expect(existsSync(site('app/metadata.json'))).toBe(false);
  });

  it.each([
    ['正式版沒有帶資料檔的位置', () => write('live/_expo/static/js/web/entry-1.js', 'var c="{}"'), '示意資料'],
    ['兩份打包弄反了', () => write('site/_expo/static/js/web/entry-1.js', LIVE_JS), '弄反了'],
    [
      '正式版裡有資料庫的網址',
      () => write('live/_expo/static/js/web/b.js', 'x("https://abcdefghijklmnopqrst.supabase.co")'),
      '網址或金鑰',
    ],
    ['正式版裡有公開金鑰', () => write('live/_expo/static/js/web/b.js', `k="sb_${'publishable'}_Ab12"`), '網址或金鑰'],
    ['正式版裡有管理用的金鑰', () => write('live/_expo/static/js/web/b.js', `k="sb_${'secret'}_Ab12"`), '網址或金鑰'],
    ['少了 noindex', () => write('live/index.html', PAGE.replace(NOINDEX, '')), 'noindex'],
    ['已經放過一次', () => write('site/app/index.html', PAGE), '已經有正式版'],
  ])('%s：停下來', (_name, breakIt, message) => {
    breakIt();
    expect(() => assemble()).toThrow(message);
  });

  it('網址格式不對、沒有任何公開的場地：停下來', () => {
    expect(() => assemble({ url: 'http://example-user.github.io/Ya4/app/' })).toThrow('網址格式');
    expect(() => assemble({ url: 'https://example-user.github.io/Ya4/app' })).toThrow('網址格式');
    expect(() => assemble({ files: dataFiles([PAUSED]) })).toThrow('沒有任何公開的場地');
  });
});
