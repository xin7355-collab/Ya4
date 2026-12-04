#!/usr/bin/env node
// inject-noindex.mjs — 網頁預覽（GitHub Pages）發佈前的後處理，只用 Node 標準函式庫。
//
// 為什麼需要：app.json 的 web.output 是 "single"（單頁應用），Expo Router 的 src/app/+html.tsx
// 只在 static 輸出時生效，所以 noindex 只能在打包後補進 dist/index.html。
// 預覽站是試點用、資料是示意，不能被搜尋引擎收錄（公開 repo 的 Pages 網址很容易被爬到）。
//
// 處理輸出資料夾裡「所有」.html，含子資料夾（public/ 複製過來的靜態頁，例如隱私權政策 privacy/index.html）。
//
// 用法：
//   node scripts/quality/inject-noindex.mjs <輸出資料夾> [--spa-404]
//     --spa-404  另存一份 404.html（GitHub Pages 找不到路徑時回這個檔，讓 /Ya4/county/66000 這類深層連結也能開）
//
// 結束碼：0 成功；1 找不到 index.html 或任何一頁沒有 <head>（不交出一個沒有 noindex 的站）；2 參數錯誤。
// 離線自我測試：bash scripts/quality/inject-noindex.test.sh（CI 的 app job 也會跑）。
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const META = '<meta name="robots" content="noindex, nofollow" />';
const HAS_ROBOTS = /<meta[^>]+name=["']robots["'][^>]*noindex/i;

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const spa404 = args.includes('--spa-404');
if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) {
  console.error('用法：node scripts/quality/inject-noindex.mjs <輸出資料夾> [--spa-404]');
  process.exit(2);
}

/** 在 <head …> 之後插入 noindex；已經有就不重複插（可重複執行）。 */
function injectNoindex(html) {
  if (HAS_ROBOTS.test(html)) return html;
  const m = /<head(\s[^>]*)?>/i.exec(html);
  if (!m) return null;
  const at = m.index + m[0].length;
  return `${html.slice(0, at)}\n    ${META}${html.slice(at)}`;
}

const index = join(dir, 'index.html');
if (!existsSync(index)) {
  console.error(`inject-noindex：找不到 ${index}，拒絕發佈沒有 noindex 的網站`);
  process.exit(1);
}

/**
 * 輸出資料夾裡所有的 .html（含子資料夾），回傳相對路徑。
 * 為什麼要往下找：public/ 會原樣複製進輸出，像隱私權政策 privacy/index.html 這種靜態頁在子資料夾裡；
 * 以前只看最上層，子資料夾的頁面就算漏了 noindex 也照樣發佈。
 */
function listHtml(rel = '') {
  const found = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const p = rel ? join(rel, e.name) : e.name;
    if (e.isDirectory()) found.push(...listHtml(p));
    else if (e.name.toLowerCase().endsWith('.html')) found.push(p);
  }
  return found;
}

const htmlFiles = listHtml();
for (const f of htmlFiles) {
  const p = join(dir, f);
  const out = injectNoindex(readFileSync(p, 'utf8'));
  if (out === null) {
    console.error(`inject-noindex：${p} 沒有 <head>，無法加入 noindex`);
    process.exit(1);
  }
  writeFileSync(p, out);
  console.log(`inject-noindex：${f} 已含 noindex`);
}

if (spa404) {
  copyFileSync(index, join(dir, '404.html'));
  console.log('inject-noindex：已複製 index.html → 404.html（深層連結用）');
}

// 最後再讀一次確認，避免「以為加了其實沒加」。
for (const f of [...htmlFiles, ...(spa404 ? ['404.html'] : [])]) {
  if (!HAS_ROBOTS.test(readFileSync(join(dir, f), 'utf8'))) {
    console.error(`inject-noindex：${f} 驗證失敗，仍沒有 noindex`);
    process.exit(1);
  }
}
