/**
 * 模仿 GitHub Pages 的靜態檔案伺服器（只用 Node 內建模組、只聽 127.0.0.1）：發佈前先在本機打開看（open-site.mjs）。
 *
 * e2e/serve.mjs 找不到檔案時一律回首頁，GitHub Pages 不是這樣，差別剛好就是正式資料的網頁版最容易壞的地方：
 * - 網站放在子路徑（/Ya4/）底下；資料夾沒有結尾斜線會轉到有斜線的網址（301）
 * - 找不到的網址，回最上層的 404.html，狀態是 404
 * - 文字類的檔案壓縮後再傳
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
};
const COMPRESSED = new Set(['.html', '.js', '.css', '.json', '.svg']);

/**
 * @param {{ root: string; basePath: string }} site 網站的資料夾、放在哪個子路徑（例：/Ya4/）
 * @returns {Promise<{ origin: string; close: () => void }>}
 */
export function servePages({ root, basePath }) {
  const dir = resolve(root);
  const send = (res, status, file) => {
    const type = extname(file).toLowerCase();
    const body = readFileSync(file);
    const headers = { 'Content-Type': TYPES[type] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' };
    if (COMPRESSED.has(type)) res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip' }).end(gzipSync(body));
    else res.writeHead(status, headers).end(body);
  };
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const inside = pathname.startsWith(basePath) ? join(dir, decodeURIComponent(pathname.slice(basePath.length))) : null;
    const file = inside === dir || inside?.startsWith(dir + sep) ? inside : null;
    if (file && existsSync(file)) {
      if (statSync(file).isFile()) return send(res, 200, file);
      const index = join(file, 'index.html');
      if (existsSync(index)) {
        return pathname.endsWith('/') ? send(res, 200, index) : res.writeHead(301, { Location: `${pathname}/` }).end();
      }
    }
    return send(res, 404, join(dir, '404.html'));
  });
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      done({ origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() });
    });
  });
}
