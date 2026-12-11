/**
 * 攤位清單轉檔：npm run data:stalls（docs/DATA_SOURCES.md「攤位清單」；ADR-0020）。
 *
 * 為什麼用 Jest 執行：和寫入包產生器（scripts/data/bundle/make-bundle.gen.ts）一樣，要用 App 的 normalizeZh、
 * CSV 解析（@/ 路徑），一般的 node 跑不起來。這個檔案不是測試（檔名不是 .test.ts，npm test 不會跑），
 * 只由 scripts/data/stalls/jest.config.js 執行。
 *
 * 環境變數：
 *   VL_STALL_IN     輸入資料夾：放下載下來的四個檔案，檔名照 STALL_INPUT_FILES（少一個就停下來）
 *   VL_STALL_OUT    輸出資料夾：不存在或是空的，而且不能在專案裡（原始資料、審核紀錄不進 repo）
 *   VL_STALL_TODAY  選填，台灣日期 YYYY-MM-DD（資料日期不能晚於這天；預設今天）
 * 輸出：
 *   攤位清單.json：寫入包的 VL_BUNDLE_STALL_LISTS（npm run data:bundle）
 *   審核紀錄.md：每份資料集寫了幾個場地、不寫的與原因、空攤與重複列的數字（不列營業項目原文）
 * 對照表沒有的名稱、讀不懂的攤數、過不了寫入包檢查（checkStallLists）的，就停下來、不輸出。
 */
import { expect, test } from '@jest/globals';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { parseCsv } from '@/lib/csvParse';
import { taipeiToday } from '@/lib/datetime';

import { checkStallLists } from '../bundle/bundle';
import { decodeDatasetBytes } from '../national/datasets';

import {
  type StallDatasetResult,
  StallDataError,
  convertTaichungGoods,
  convertTainanCategories,
  convertTainanNight,
  convertTaipeiCategories,
} from './stalls';

const ROOT = resolve(__dirname, '../../..');

/** 輸入檔名（data.gov.tw 的資料集編號；142894 是「114年底」那一份 CSV） */
export const STALL_INPUT_FILES = {
  taichung: '84927.json',
  tainanNight: '128848.csv',
  taipei: '130555.csv',
  tainanMarkets: '142894.csv',
} as const;

/** CSV 最多讀幾列（四份都在 2000 列以下；多很多代表下載錯檔） */
const MAX_ROWS = 10000;

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`請設定環境變數 ${name}（用法見 scripts/data/stalls/build-stalls.gen.ts 開頭）`);
  return v;
}

function readText(dir: string, file: string): string {
  const path = join(dir, file);
  if (!existsSync(path)) throw new StallDataError(`${dir} 裡沒有 ${file}`);
  const decoded = decodeDatasetBytes(new Uint8Array(readFileSync(path)));
  if ('problem' in decoded) throw new StallDataError(`${file}：${decoded.problem}`);
  return decoded.text;
}

function readCsv(dir: string, file: string): { header: string[]; rows: string[][] } {
  const parsed = parseCsv(readText(dir, file), MAX_ROWS);
  if (!parsed.ok) throw new StallDataError(`${file} 讀不懂（${parsed.problem}）`);
  return { header: parsed.header, rows: parsed.rows.map((r) => r.cells) };
}

function readJsonRecords(dir: string, file: string): Record<string, unknown>[] {
  const value: unknown = JSON.parse(readText(dir, file));
  if (!Array.isArray(value) || !value.every((r) => typeof r === 'object' && r !== null && !Array.isArray(r))) {
    throw new StallDataError(`${file} 不是一筆一筆的 JSON 陣列`);
  }
  return value as Record<string, unknown>[];
}

function reviewMarkdown(results: readonly (readonly [string, StallDatasetResult])[], today: string): string {
  const lines = [`# 攤位清單轉檔審核紀錄（${today}）`, ''];
  for (const [title, r] of results) {
    lines.push(`## ${title}`, '');
    if (r.list) {
      const stalls = r.list.venues.reduce((n, v) => n + v.total_stalls, 0);
      lines.push(
        `- 網址：${r.list.source.url}`,
        `- 種類：${r.list.kind === 'items' ? '逐攤營業項目' : '分類攤數'}；資料日期 ${r.list.as_of}`,
        `- 寫 ${r.list.venues.length} 個場地、合計 ${stalls} 攤`,
      );
    } else {
      lines.push('- 沒有場地可寫');
    }
    for (const n of r.notes) lines.push(`- ${n}`);
    if (r.skipped.length) {
      lines.push('', '不寫的：', '');
      for (const s of r.skipped) lines.push(`- ${s.name}：${s.reason}`);
    }
    if (r.list) {
      lines.push('', '| 行政區 | 場地 | 攤數 | 空攤 | 營業項目種類 |', '| --- | --- | --- | --- | --- |');
      for (const v of r.list.venues) {
        lines.push(`| ${v.district_code} | ${v.name} | ${v.total_stalls} | ${v.vacant_stalls ?? '—'} | ${v.items.length} |`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

test('產生攤位清單', () => {
  const inDir = resolve(need('VL_STALL_IN'));
  const outDir = resolve(need('VL_STALL_OUT'));
  const today = process.env.VL_STALL_TODAY?.trim() || taipeiToday(new Date());
  if (!relative(ROOT, outDir).startsWith('..')) throw new Error('VL_STALL_OUT 不能在專案裡（原始資料、審核紀錄不進 repo）');
  if (existsSync(outDir) && readdirSync(outDir).length > 0) throw new Error(`${outDir} 不是空的`);

  const taipei = readCsv(inDir, STALL_INPUT_FILES.taipei);
  const tainanNight = readCsv(inDir, STALL_INPUT_FILES.tainanNight);
  const tainanMarkets = readCsv(inDir, STALL_INPUT_FILES.tainanMarkets);
  const results: [string, StallDatasetResult][] = [
    ['臺中市公有零售市場販賣商品清冊（84927）', convertTaichungGoods(readJsonRecords(inDir, STALL_INPUT_FILES.taichung))],
    ['臺南市已取得許可設置夜市攤位營業項目（128848）', convertTainanNight(tainanNight.header, tainanNight.rows)],
    ['臺北市各區公有零售市(商)場攤位數（130555）', convertTaipeiCategories(taipei.header, taipei.rows)],
    ['臺南市各區公有零售市場攤位數（142894，114 年底）', convertTainanCategories(tainanMarkets.header, tainanMarkets.rows)],
  ];
  const lists = results.flatMap(([, r]) => (r.list ? [r.list] : []));
  // 和寫入包產生時同一套檢查：過不了就不輸出
  expect(checkStallLists(lists, today)).toEqual([]);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, '攤位清單.json'), `${JSON.stringify(lists, null, 2)}\n`);
  writeFileSync(join(outDir, '審核紀錄.md'), reviewMarkdown(results, today));
  const venues = lists.reduce((n, g) => n + g.venues.length, 0);
  console.log(`攤位清單：${lists.length} 組、${venues} 個場地 → ${outDir}`);
});
