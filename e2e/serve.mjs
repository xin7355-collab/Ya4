#!/usr/bin/env node
/**
 * E2E 用的靜態檔案伺服器（只用 Node 內建模組，不裝任何套件）。
 *
 * - 提供 `npm run e2e:build` 打包出的 dist-e2e（expo export --platform web，output: single）。
 * - SPA 後備：路徑沒有副檔名、又找不到檔案時回 index.html，
 *   讓 /county/66000、/venue/xxx 這種深層連結重新整理後仍能由 Expo Router 處理。
 * - 只聽 127.0.0.1；拒絕跳出根目錄的路徑（../）。
 * - 快取：檔名含內容雜湊的檔案可以長快取，其他（index.html…）一律 no-store（見 cacheControl）。
 *
 * 用法：node e2e/serve.mjs [根目錄=dist-e2e]，埠號用環境變數 E2E_PORT（預設 4173）。
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, extname, join, normalize, resolve, sep } from 'node:path';

const root = resolve(process.argv[2] ?? 'dist-e2e');
const port = Number(process.env.E2E_PORT ?? 4173);
const host = '127.0.0.1';

if (!existsSync(join(root, 'index.html'))) {
  console.error(`[e2e/serve] 找不到 ${join(root, 'index.html')}，請先執行 npm run e2e:build`);
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * expo export 的檔名內容雜湊：back-icon.<32 碼>.png、[code]-<32 碼>.js、close-icon.<32 碼>@2x.png。
 * 內容變了檔名就變，所以可以長快取，不會讀到舊版。
 */
const HASHED_NAME = /[.-][0-9a-f]{32}(@\d+(\.\d+)?x)?\.[a-z0-9]+$/i;

/**
 * 為什麼有雜湊的檔案要能快取：離線 e2e 要測的是 App 的行為——手機 App 的圖檔打包在 App 裡、
 * GitHub Pages 也會快取。以前一律 no-store，斷網後重新打開的頁面要重抓返回鍵圖示而失敗（console 錯誤），
 * 測到的是測試伺服器的設定。沒有雜湊的檔案（index.html）維持 no-store：重新打包後立刻生效。
 * 每個測試是新的瀏覽器 context（快取是空的），快取不會跨測試。
 */
function cacheControl(file) {
  return HASHED_NAME.test(basename(file)) ? 'public, max-age=31536000, immutable' : 'no-store';
}

/** 把網址路徑轉成根目錄內的檔案路徑；跳出根目錄回 null */
function toFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const p = resolve(root, '.' + normalize('/' + decoded));
  return p === root || p.startsWith(root + sep) ? p : null;
}

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function send(res, status, file) {
  res.writeHead(status, {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': cacheControl(file),
  });
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const urlPath = new URL(req.url ?? '/', `http://${host}`).pathname;
  const file = toFile(urlPath);
  if (file === null) {
    res.writeHead(400).end('bad path');
    return;
  }
  if (isFile(file)) return send(res, 200, file);
  if (isFile(join(file, 'index.html'))) return send(res, 200, join(file, 'index.html'));
  // 有副檔名卻找不到 → 真的 404（避免把缺檔的 JS 回成 HTML，錯誤更難看懂）
  if (extname(urlPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  return send(res, 200, join(root, 'index.html'));
});

server.listen(port, host, () => {
  console.log(`[e2e/serve] http://${host}:${port}/ → ${root}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
