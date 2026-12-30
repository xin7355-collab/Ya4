#!/usr/bin/env node
// check.mjs — 各縣市的招商公告有沒有新的（docs/DATA_SOURCES.md「招商公告有沒有新的」）。
//
// 用法：
//   npm run -s data:notices            讀 8 個縣市的公告清單，列出沒看過的。不改任何檔案
//   npm run -s data:notices -- --mark  新的都處理完以後，把現在清單上的記成看過（改 seen.json，要 commit）
//
// 一次讀一頁、間隔 1 秒。讀不到、或一則公告都認不出來（網站改版？）會列出網址請人打開看，結束碼 1，不會寫成「沒有新的」。
// 網站自己寫沒有公告的（臺北的標租過期就下架，清單會空掉）算讀到，寫「現在沒有公告」。
// 透過 HTTPS_PROXY 上網的環境：package.json 的指令帶 NODE_USE_ENV_PROXY=1。
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { NOTICE_SOURCES, compareNotices, markSeen, parseNotices, readPage, saysNone } from './notices.ts';

const SEEN_FILE = new URL('./seen.json', import.meta.url);
const { values: args } = parseArgs({ options: { mark: { type: 'boolean', default: false } } });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

let seen = JSON.parse(readFileSync(SEEN_FILE, 'utf8'));
const lookAt = [];
let total = 0;
for (const source of NOTICE_SOURCES) {
  const page = await readPage(source.url, fetch, sleep);
  const notices = 'html' in page ? parseNotices(source, page.html) : [];
  const none = 'html' in page && saysNone(source, page.html);
  await sleep(1000);
  if (notices.length === 0 && !none) {
    const why = 'problem' in page ? page.problem : '讀得到，但一則公告都認不出來（真的沒有公告，或網站改版了）';
    lookAt.push(`${source.name}：${why}\n  ${source.url}`);
    continue;
  }
  const last = seen[source.id]?.checkedOn;
  const { fresh, gap } = compareNotices(source, notices, seen);
  total += fresh.length;
  const found = none ? '現在沒有公告' : fresh.length === 0 ? '沒有新的' : `新的 ${fresh.length} 則`;
  console.log(`${source.name}：${found}（${last ? `上次看是 ${last}` : '第一次看'}）`);
  for (const n of fresh) console.log(`  ${source.dateLabel ?? ''}${n.date ?? '沒寫日期'}｜${n.title}\n    ${n.url}`);
  if (gap) console.log('  整頁都沒看過，中間可能漏了，請翻下一頁');
  if (args.mark) seen = markSeen(seen, source, notices, today);
}
const lists = NOTICE_SOURCES.length - lookAt.length;
console.log(`\n讀到 ${lists}／${NOTICE_SOURCES.length} 份清單，共 ${total} 則新的。清單只有標題：截止日與空攤要打開公告讀過才寫進 App。`);
if (args.mark && lists > 0) {
  writeFileSync(SEEN_FILE, `${JSON.stringify(seen, null, 1)}\n`);
  console.log(`讀到的 ${lists} 份已經記成看過（scripts/data/notices/seen.json，要 commit）。`);
}
if (lookAt.length > 0) {
  console.log(`\n沒讀到 ${lookAt.length} 份，請打開看：\n${lookAt.join('\n')}`);
  process.exitCode = 1;
}
