/**
 * 全國開放資料轉檔：npm run data:national（docs/DATA_SOURCES.md「全國」；ADR-0019）。
 *
 * 為什麼用 Jest 執行：和寫入包產生器（scripts/data/bundle/make-bundle.gen.ts）一樣，要用 App 自己的
 * 匯入檢查、電話格式、地圖資產（@/ 路徑），一般的 node 跑不起來。這個檔案不是測試（檔名不是 .test.ts，
 * npm test 不會跑），只由 scripts/data/national/jest.config.js 執行。
 *
 * 環境變數：
 *   VL_NAT_COUNTY     縣市代碼（63000 臺北市、65000 新北市…；有哪些縣市見 counties.ts 的 COUNTY_DATASETS）
 *   VL_NAT_IN         輸入資料夾：放 COUNTY_DATASETS 列的那幾個檔案（檔名照 DatasetDef.file）
 *   VL_NAT_DOORPLATE  這個縣市的門牌檔（CSV，UTF-8；逐行讀，不整份載入）。新竹市這種一區一個檔的，
 *                     用逗號隔開列出全部（第一列要一樣，接起來當成同一份讀）。沒有門牌檔的縣市不給
 *   VL_NAT_TOILETS    環境部全國公廁資料（data.gov.tw 30794）下載下來的資料夾：API 一頁一個 page-*.json
 *                     （JSON 陣列；一頁一頁讀，只留這個縣市的）。沒有門牌檔的縣市用這個換座標（toilets.ts）；
 *                     VL_NAT_DOORPLATE、VL_NAT_TOILETS 至少要給一個
 *   VL_NAT_PINS       選填，標定檔（JSON 陣列：[{name, district, lng, lat, error_m, basis}]；pins.ts）：對照國土測繪中心
 *                     底圖標定的點，給門牌、公廁資料都對不到的場地用。給了就只輸出標定的場地（其他場地之前的轉檔
 *                     已經寫入），另外輸出位置確認.json（寫入包的 VL_BUNDLE_LOCATIONS，下一包確認並發佈）。
 *                     資料找得到位置、但標定點比較準的，那一點多寫 replaces（為什麼），標定點取代資料的位置
 *   VL_NAT_OUT        輸出資料夾：不存在或是空的，而且不能在專案裡（原始資料、審核紀錄不進 repo）
 *   VL_NAT_TODAY      選填，台灣日期 YYYY-MM-DD（營業時段的匯入檢查用；預設今天）
 * 輸出：
 *   1 場地／2 營業時段／3 估計位置的場地／4 估計位置場地的營業時段 的 CSV（npm run data:bundle 的輸入）
 *   sources.json：每份 CSV 的資料來源（npm run data:bundle 的 VL_BUNDLE_SOURCES）
 *   審核紀錄.md：數字、要手動的場地與原因、不收的列、合併了哪些資料集、伺服器判的區和資料不同的場地
 *   位置確認.json：只有給了標定檔才有（標定的場地的名稱、伺服器會判的區代碼、經緯度、依據）
 * 任何一份 CSV 過不了 App 的匯入檢查、會被伺服器當成重複、對照表對不到資料、標定點對不到場地，就停下來、不輸出。
 */
import { expect, test } from '@jest/globals';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';

import { taipeiToday } from '@/lib/datetime';

import {
  REPLACEMENT_CHAR,
  createDoorplateMatcher,
  createEstimateCollector,
  estimateTargets,
  toCsvFile,
} from '../taichung/drafts';

import { type DoorplateScanResult, type EstimateScan } from '../taichung/drafts';

import { COUNTY_DATASETS, DOORPLATE_COLUMNS } from './counties';
import { datasetRecords, decodeDatasetBytes, staleOverrides } from './datasets';
import {
  type Candidate,
  type ReadNote,
  type Skipped,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  coordCheckPlans,
  coordStreetDistances,
  coordsFarFromStreets,
  countyContext,
  doorplateFormat,
  doorplateHeaderKey,
  doorplateLineTransform,
  duplicateProblems,
  estimateNational,
  locateNational,
  mergeCandidates,
  nationalDoorplateTargets,
  nationalPlans,
  parseDistrictBoundaries,
} from './national';
import {
  type NationalPin,
  estimateWithPins,
  isPinned,
  locateWithPins,
  matchPins,
  parsePins,
  pinLocations,
  pinOutcomeProblems,
  pinReplacements,
} from './pins';
import { reviewMarkdown } from './report';
import { type ToiletRecord, type ToiletResult, groupToilets, parseToiletPage, toiletResult } from './toilets';

const ROOT = resolve(__dirname, '../../..');
const SEED_SQL = join(ROOT, 'supabase/seed/01_admin_areas.sql');

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`請設定環境變數 ${name}（用法見 scripts/data/national/build-national.gen.ts 開頭）`);
  return v;
}

/** 逐行讀門牌檔（不整份載入；臺北市 124 MB、新北市 193 MB）；consume 回傳 false 就停 */
async function eachLine(path: string, consume: (line: string) => boolean): Promise<void> {
  const input = createReadStream(path, { encoding: 'utf8' });
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) if (!consume(line)) break;
  } finally {
    rl.close();
    input.destroy();
  }
}

/**
 * 好幾個門牌檔接成一份逐行讀（新竹市一區一個檔）：第二個檔起的第一列要和第一個檔一模一樣（同一種格式），
 * 然後跳過，只把資料列接下去。transform：讀之前的改寫（doorplateLineTransform：「一欄地址」拆欄、「號」欄錯字）。
 */
async function eachDoorplateLine(
  paths: readonly string[],
  transform: ((line: string) => string) | null,
  consume: (line: string) => boolean,
): Promise<void> {
  let header: string | null = null;
  for (const path of paths) {
    let first = true;
    let stopped = false;
    let problem: string | null = null;
    await eachLine(path, (raw) => {
      if (first) {
        first = false;
        const key = doorplateHeaderKey(raw);
        if (header !== null) {
          if (key !== header) problem = `門牌檔 ${path} 的第一列和 ${paths[0] ?? ''} 不一樣，不能接成同一份讀`;
          return problem === null;
        }
        header = key;
      }
      if (!consume(transform ? transform(raw) : raw)) stopped = true;
      return !stopped;
    });
    if (problem) throw new Error(problem);
    if (stopped) return;
  }
}

test(
  '全國轉檔',
  async () => {
    const code = need('VL_NAT_COUNTY');
    const inDir = resolve(need('VL_NAT_IN'));
    const doorplatePaths = (process.env.VL_NAT_DOORPLATE ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => resolve(p));
    const toiletDir = process.env.VL_NAT_TOILETS?.trim() ? resolve(process.env.VL_NAT_TOILETS.trim()) : null;
    const pinsPath = process.env.VL_NAT_PINS?.trim() ? resolve(process.env.VL_NAT_PINS.trim()) : null;
    if (doorplatePaths.length === 0 && !toiletDir) {
      throw new Error('請設定 VL_NAT_DOORPLATE（門牌檔）或 VL_NAT_TOILETS（公廁資料的資料夾），換座標要用（用法見檔案開頭）');
    }
    const outDir = resolve(need('VL_NAT_OUT'));
    const today = process.env.VL_NAT_TODAY?.trim() || taipeiToday(new Date());
    const datasets = COUNTY_DATASETS[code];
    const columns = DOORPLATE_COLUMNS[code];
    if (!datasets) throw new Error(`還沒有縣市代碼 ${code} 的設定（counties.ts 的 COUNTY_DATASETS）`);
    if (doorplatePaths.length > 0 && !columns) {
      throw new Error(`還沒有縣市代碼 ${code} 的門牌檔欄位設定（counties.ts 的 DOORPLATE_COLUMNS）`);
    }
    if (!relative(ROOT, outDir).startsWith('..')) {
      throw new Error(`輸出資料夾 ${outDir} 在專案裡：原始資料與審核紀錄不進 repo，請放在專案外`);
    }
    if (existsSync(outDir) && readdirSync(outDir).length > 0) {
      throw new Error(`輸出資料夾 ${outDir} 不是空的：為了不混到上一次的檔案，請換一個空的資料夾`);
    }
    for (const p of doorplatePaths) if (!existsSync(p) || !statSync(p).isFile()) throw new Error(`找不到門牌檔 ${p}`);
    if (toiletDir && (!existsSync(toiletDir) || !statSync(toiletDir).isDirectory())) {
      throw new Error(`找不到公廁資料的資料夾 ${toiletDir}`);
    }
    if (pinsPath && (!existsSync(pinsPath) || !statSync(pinsPath).isFile())) throw new Error(`找不到標定檔 ${pinsPath}`);

    const ctx = countyContext(code);
    const boundaries = parseDistrictBoundaries(readFileSync(SEED_SQL, 'utf8'), code);
    if (boundaries.length !== ctx.districts.length) {
      throw new Error(`區界 ${boundaries.length} 個、地圖資產的區 ${ctx.districts.length} 個，對不起來（seed 01 與 assets/maps 要同一次產生）`);
    }
    // 標定檔先檢查（格式錯了不用等讀完門牌檔才知道）
    let pins: NationalPin[] | null = null;
    if (pinsPath) {
      const parsed = parsePins(readFileSync(pinsPath, 'utf8'), ctx);
      if (parsed.problems.length > 0) {
        throw new Error(`標定檔有 ${parsed.problems.length} 個問題：\n- ${parsed.problems.join('\n- ')}`);
      }
      pins = parsed.pins;
    }

    // 1. 讀各資料集
    const candidates: Candidate[] = [];
    const skipped: Skipped[] = [];
    const notes: ReadNote[] = [];
    const reads: { id: string; title: string; encoding: string; records: number; candidates: number; skipped: number }[] = [];
    for (const def of datasets) {
      const path = join(inDir, def.file);
      if (!existsSync(path)) throw new Error(`找不到 ${def.file}（${def.source.title}；${def.source.url}）`);
      const decoded = decodeDatasetBytes(new Uint8Array(readFileSync(path)));
      if ('problem' in decoded) throw new Error(`${def.file}（${def.source.title}）：${decoded.problem}`);
      const records = datasetRecords(def.file, decoded.text);
      const out = def.read(records, { ctx, boundaries });
      candidates.push(...out.candidates);
      skipped.push(...out.skipped);
      notes.push(...out.notes);
      reads.push({
        id: def.id,
        title: def.source.title,
        encoding: decoded.encoding,
        records: records.length,
        candidates: out.candidates.length,
        skipped: out.skipped.length,
      });
    }
    const stale = staleOverrides([...candidates, ...skipped], datasets);
    if (stale.length > 0) throw new Error(`對照表對不到資料（官網或資料集可能改了寫法）：\n- ${stale.join('\n- ')}`);

    // 2. 合併
    const merged = mergeCandidates(
      candidates,
      datasets.map((d) => d.id),
      ctx,
    );

    // 標定點對到場地（名稱打錯、區寫錯的點停下來，不默默少寫入一個場地）
    const pinMatch = pins ? matchPins(pins, merged.venues) : null;
    if (pinMatch && pinMatch.problems.length > 0) {
      throw new Error(`標定點對不到場地，有 ${pinMatch.problems.length} 個問題：\n- ${pinMatch.problems.join('\n- ')}`);
    }

    // 3. 門牌：第一次讀完全相同與主號相同的門牌，第二次讀估計位置要用的路與里（沒有門牌檔的縣市跳過，用公廁資料）
    let scan: DoorplateScanResult = { exact: new Map(), base: new Map(), rows: 0, skipped: 0, headerProblem: null };
    let estimates: EstimateScan & { rows: number; noVillageColumn: boolean; headerProblem: string | null } = {
      streets: new Map(),
      villages: new Map(),
      rows: 0,
      noVillageColumn: false,
      headerProblem: null,
    };
    let lostCharLines = 0;
    if (doorplatePaths.length > 0 && columns) {
      const format = doorplateFormat(ctx, columns);
      // 門牌檔讀之前的改寫（「一欄地址」拆欄、「號」欄錯字）：每次逐行讀都要一個新的（記得標題列在第幾欄）
      const transform = () => doorplateLineTransform(columns, ctx.region);
      // 有資料集座標的場地也找門牌：座標核對不過（下面）時改用門牌
      const matcher = createDoorplateMatcher(
        nationalDoorplateTargets(
          merged.venues.map((v) => (v.coords ? { ...v, coords: null } : v)),
          ctx,
        ),
        format,
      );
      let brokenLines = 0;
      // 「?」：門牌檔把少數罕用字寫成「?」（data.gov.tw 的副本與縣府的原檔都有；臺東「土坂村」變「土?村」）；地址不會有「?」，
      // 這些行的路名、村里對不到。不算讀錯編碼（不停下來），數字寫進審核紀錄
      await eachDoorplateLine(doorplatePaths, transform(), (line) => {
        if (line.includes(REPLACEMENT_CHAR)) brokenLines += 1;
        if (line.includes('?')) lostCharLines += 1;
        return matcher.consume(line);
      });
      scan = matcher.result();
      if (scan.headerProblem) throw new Error(scan.headerProblem);
      if (scan.rows === 0) throw new Error('門牌檔沒有資料列');
      if (brokenLines > scan.rows / 100) throw new Error(`門牌檔有 ${brokenLines} 行讀不懂的字，看起來不是 UTF-8`);

      const doorplateScan = scan;
      const unlocated = merged.venues.filter((v) => !locateNational(v, doorplateScan, ctx));
      // 第二次讀門牌：估計位置要用的路與里，加上資料集座標要核對的路
      const targets = estimateTargets([
        ...unlocated.flatMap((v) => nationalPlans(v, ctx).map((p) => p.plan)),
        ...coordCheckPlans(merged.venues, ctx),
      ]);
      const collector = createEstimateCollector(targets, format);
      if (targets.streets.size + targets.villages.size > 0) {
        await eachDoorplateLine(doorplatePaths, transform(), (line) => collector.consume(line));
      }
      estimates = collector.result();
      if (estimates.headerProblem) throw new Error(estimates.headerProblem);
    }

    // 公廁資料：一頁一頁讀，只留這個縣市的；同一區、同一個場所名稱的是一組（toilets.ts）
    let toiletStats: { pages: number; records: number; skipped: number; groups: number } | null = null;
    const toiletResults = new Map<string, ToiletResult>();
    if (toiletDir) {
      const pages = readdirSync(toiletDir)
        .filter((f) => /^page-\d+\.json$/.test(f))
        .sort();
      if (pages.length === 0) throw new Error(`公廁資料的資料夾 ${toiletDir} 裡沒有 page-*.json`);
      const records: ToiletRecord[] = [];
      let skippedToilets = 0;
      for (const f of pages) {
        const page = parseToiletPage(readFileSync(join(toiletDir, f), 'utf8'), ctx);
        records.push(...page.records);
        skippedToilets += page.skipped;
      }
      if (records.length === 0) throw new Error(`公廁資料裡沒有${ctx.name}的公廁（下載的頁數不完整？）`);
      const groups = groupToilets(records, ctx);
      toiletStats = { pages: pages.length, records: records.length, skipped: skippedToilets, groups: groups.length };
      for (const v of merged.venues) {
        if (v.coords) continue;
        const r = toiletResult(v, groups, ctx);
        toiletResults.set(v.id, r);
        if (r.problem) notes.push({ dataset: v.dataset, name: v.name, note: r.problem });
      }
    }

    // 資料集座標核對：離地址寫的每一條路都太遠的（打錯一位這種），座標不用，改用門牌或估計位置（審核紀錄列出）
    for (const v of merged.venues) {
      const checks = coordStreetDistances(v, estimates, ctx);
      if (!coordsFarFromStreets(checks)) continue;
      const far = checks.map((c) => `${c.street} ${c.meters} 公尺`).join('、');
      notes.push({ dataset: v.dataset, name: v.name, note: `資料集座標離地址寫的路太遠（${far}），可能打錯，不用，改用地址找位置` });
      v.coords = null;
    }

    // 4. 分類、輸出前檢查
    // 換座標的順序：資料集座標、門牌（完全相同、主號）→ 公廁確切位置 → 門牌估計 → 公廁估計 → 標定點
    // （資料估的點落在區界外時標定點優先：estimateWithPins；標定點寫了 replaces 的一律用標定點，
    // 資料原本的位置和相距幾公尺記在審核紀錄：pinReplacements）
    const dataLocate = (v: (typeof merged.venues)[number]) =>
      locateNational(v, scan, ctx) ?? toiletResults.get(v.id)?.located ?? null;
    const dataEstimate = (v: (typeof merged.venues)[number]) =>
      estimateNational(v, estimates, ctx) ?? toiletResults.get(v.id)?.estimate ?? null;
    const replaced = pinMatch ? pinReplacements(merged.venues, pinMatch.byVenue, dataLocate, dataEstimate) : null;
    if (replaced) notes.push(...replaced.notes);
    const outcomes = classifyOutcomes(
      merged.venues,
      pinMatch ? locateWithPins(dataLocate, pinMatch.byVenue) : dataLocate,
      pinMatch ? estimateWithPins(dataEstimate, pinMatch.byVenue, boundaries) : dataEstimate,
      boundaries,
      ctx,
      { doorplate: doorplatePaths.length > 0, toilets: toiletDir !== null },
    );
    // 給了標定檔：只輸出標定的場地（其他場地之前已經寫入）；重複的檢查還是看全部（標定的場地和已經寫入的同名就會被擋）
    const files = buildNationalFiles(pinMatch ? outcomes.filter(isPinned) : outcomes, ctx);
    const problems = [
      ...(replaced?.problems ?? []),
      ...(pinMatch ? pinOutcomeProblems(outcomes, pinMatch.byVenue) : []),
      ...duplicateProblems(outcomes),
      ...checkNationalFiles(files, today),
    ];
    if (problems.length > 0) throw new Error(`輸出沒有寫出，有 ${problems.length} 個問題：\n- ${problems.join('\n- ')}`);

    // 5. 寫出
    const sources: Record<string, { kind: string; title: string; publisher: string; url: string }> = {};
    for (const f of files) {
      mkdirSync(join(outDir, f.folder), { recursive: true });
      writeFileSync(join(outDir, f.folder, f.fileName), toCsvFile(f.rows));
      sources[`${f.folder}/${f.fileName}`] = { ...f.source };
    }
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'sources.json'), `${JSON.stringify(sources, null, 2)}\n`);
    if (pinMatch) writeFileSync(join(outDir, '位置確認.json'), `${JSON.stringify(pinLocations(outcomes, ctx), null, 2)}\n`);
    const report = reviewMarkdown({
      ctx,
      today,
      reads,
      merged,
      outcomes,
      files,
      skipped,
      notes,
      doorplate:
        doorplatePaths.length > 0
          ? { rows: scan.rows, skipped: scan.skipped, noVillageColumn: estimates.noVillageColumn, lostChars: lostCharLines }
          : null,
      toilets: toiletStats ? { ...toiletStats, results: toiletResults } : null,
      pins: pins ? { count: pins.length } : null,
    });
    writeFileSync(join(outDir, '審核紀錄.md'), report.markdown);

    // 給執行的人看的摘要（只有數字；Jest 會把 console.log 印出來）
    console.log([`已輸出到 ${outDir}`, ...report.summary].join('\n'));
    // 一份都沒有（連江縣唯一的場地對不到公廁）：審核紀錄已經寫出，這裡講清楚，不要只丟一個看不懂的 expect 失敗
    if (files.length === 0) throw new Error(`沒有可以寫入的場地（${outcomes.length} 個都要手動，原因見 ${join(outDir, '審核紀錄.md')}）`);
    expect(files.length).toBeGreaterThan(0);
  },
  30 * 60 * 1000,
);
