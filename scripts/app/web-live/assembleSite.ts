/**
 * 把正式資料的網頁版（ADR-0022）放進示意版的網站裡，做成 GitHub Pages 要發佈的那一個資料夾。
 * 網站長什麼樣子見 site.ts。這裡只動檔案，不連線。
 *
 * 不對就停下來，不發佈：正式版沒有帶資料檔的位置（會變成示意資料）、正式版裡有資料庫的網址或金鑰
 * （這一版的重點就是不連資料庫）、示意版其實是正式版、任何一頁少了 noindex。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { venueLinkSummary, webVenueUrl } from '@/lib/shareText';
import { DATA_FILES_FORMAT, type MetaFile } from '@/services/repositories/dataFiles';

import type { DataFiles } from './dataFiles';
import { withHandOff, withPageHead, withRestore } from './site';

const HOME_DESCRIPTION = '台灣的市場、夜市、市集擺攤情報：哪裡在招攤位、攤位費多少、什麼時候營業。';
const NOINDEX = '<meta name="robots" content="noindex, nofollow"';

export interface SiteInput {
  /** 示意版的打包輸出（已加 noindex、有 404.html）；正式版會放進它的 app/ */
  siteDir: string;
  /** 正式版的打包輸出（已加 noindex） */
  appDir: string;
  /** 專案根目錄（圖示、public/ 的清單） */
  repoDir: string;
  /** 正式版的網址，例：https://xin7355-collab.github.io/Ya4/app/ */
  url: string;
  files: DataFiles;
  now: Date;
}

export interface SiteReport {
  /** 場地頁幾頁 */
  venuePages: number;
  /** 第一次打開要下載的整份資料有多大（壓縮後的位元組） */
  dataBytes: number;
}

const read = (path: string) => readFileSync(path, 'utf8');

/** 打包出來的全部 JS 接成一個字串 */
function scriptsOf(dir: string): string {
  const js = join(dir, '_expo/static/js/web');
  return readdirSync(js)
    .filter((name) => name.endsWith('.js'))
    .map((name) => read(join(js, name)))
    .join('\n');
}

function assertBuilds(siteDir: string, appDir: string, dataPath: string): void {
  // 設定是包成字串放進程式裡的，引號前面有反斜線
  const dataUrl = new RegExp(`dataFilesUrl\\\\*":\\\\*"${dataPath}\\\\*"`);
  const app = scriptsOf(appDir);
  if (!dataUrl.test(app)) throw new Error('正式版的打包沒有帶資料檔的位置（WEB_DATA_FILES_URL），打開會是示意資料');
  // 金鑰的樣式拆開寫：整段寫出來，CI 的金鑰掃描會把這一行當成真的金鑰擋下
  if (/https:\/\/[a-z]{20}\.supabase\.co|sb_(?:publishable|secret)_[A-Za-z0-9]/.test(app)) {
    throw new Error('正式版的打包裡有資料庫的網址或金鑰：這一版不連資料庫，打包時不可以設定 EXPO_PUBLIC_SUPABASE_*');
  }
  if (dataUrl.test(scriptsOf(siteDir))) throw new Error('示意版的打包帶了正式資料的位置，兩份打包弄反了');
}

export function assembleSite({ siteDir, appDir, repoDir, url, files, now }: SiteInput): SiteReport {
  const appPath = new URL(url).pathname;
  if (!/^https:\/\/[^/]+(\/[A-Za-z0-9._-]+)+\/$/.test(url)) throw new Error('正式版的網址格式不對（要是 https://，結尾有斜線）');
  assertBuilds(siteDir, appDir, `${appPath}data`);

  const outDir = join(siteDir, basename(appPath));
  if (existsSync(outDir)) throw new Error('示意版的打包裡已經有正式版的資料夾');
  // public/ 的靜態頁（隱私權政策、入口頁…）最上層已經有一份，不用再放一份
  const skipped = new Set([...readdirSync(join(repoDir, 'public')), 'metadata.json']);
  for (const name of readdirSync(appDir)) {
    if (!skipped.has(name)) cpSync(join(appDir, name), join(outDir, name), { recursive: true });
  }
  cpSync(join(repoDir, 'assets/images/icon.png'), join(outDir, 'icon.png'));

  const write = (path: string, content: string): void => {
    if (path.endsWith('.html') && !content.includes(NOINDEX)) throw new Error('有一頁沒有 noindex');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };

  const index = read(join(appDir, 'index.html'));
  const image = `${url}icon.png`;
  const home = withPageHead(index, { title: '攤販人生', description: HOME_DESCRIPTION, url, image });
  write(join(outDir, 'index.html'), withRestore(home, appPath));
  write(join(siteDir, '404.html'), withHandOff(read(join(siteDir, '404.html')), appPath));

  const data = join(outDir, 'data');
  let dataBytes = 0;
  for (const [name, content] of [
    ['venues.json', JSON.stringify(files.venues)],
    ['stall-lists.json', JSON.stringify(files.stallLists)],
  ] as const) {
    // 兩份都放：平常讀壓縮好的，舊的 Safari 讀原本的（原因見 src/services/repositories/dataFiles.ts）
    write(join(data, name), content);
    const compressed = gzipSync(content, { level: 9 });
    writeFileSync(join(data, `${name}.gz`), compressed);
    dataBytes += compressed.length;
  }
  for (const single of files.singles) {
    const { venue } = single;
    const shortId = venue.shortId as string;
    write(join(data, 'venue', `${shortId}.json`), JSON.stringify(single));
    write(
      join(outDir, 'venue', shortId, 'index.html'),
      withPageHead(index, {
        title: `${venue.name}（${venue.countyName}${venue.districtName}）｜攤販人生`,
        description: venueLinkSummary(venue, now),
        url: webVenueUrl(url, shortId),
        image,
      }),
    );
  }
  // 部署後檢查（check-pages-live.sh）讀這個：是不是今天的資料、挑哪一個場地頁試
  const { generatedAt } = files.venues;
  const sample = files.singles.find((s) => s.venue.status === 'published')?.venue.shortId;
  if (!sample) throw new Error('沒有任何公開的場地');
  const meta: MetaFile = { format: DATA_FILES_FORMAT, generatedAt, venues: files.singles.length, sample };
  write(join(data, 'meta.json'), JSON.stringify(meta));
  return { venuePages: files.singles.length, dataBytes };
}
