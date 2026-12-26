/**
 * 產生寫入包：npm run data:bundle（docs/DATA_SOURCES.md「直接寫入」）。
 *
 * 為什麼用 Jest 執行：寫入包要用 App 自己的匯入檢查（@/lib/importKinds 等），那些檔案用 @/ 路徑、間接匯入
 * React Native 的東西，一般的 node 跑不起來；Jest 的設定（jest-expo、@/ 對應）和 App 的單元測試相同。
 * 這個檔案不是測試（檔名不是 .test.ts，npm test 不會跑），只由 scripts/data/bundle/jest.config.js 執行。
 *
 * 環境變數：
 *   VL_BUNDLE_IN       轉檔程式的輸出資料夾（npm run data:taichung 的 --out；只讀有編號的子資料夾裡的 CSV）；
 *                      只做位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、
 *                      休市、地址改正、歇業註記、管理單位與電話或攤位費方案結束時可以不填
 *   VL_BUNDLE_LOCATIONS 選填，位置確認檔（JSON 陣列：[{name, district_code, lng, lat, basis}]；bundle.ts BundleLocation）
 *   VL_BUNDLE_LEGAL_BASES 選填，分類調整檔（JSON 陣列：[{name, district_code, from, to, basis}]；bundle.ts BundleLegalBasis）
 *   VL_BUNDLE_VENUE_KINDS 選填，類型調整檔（JSON 陣列：[{name, district_code, from, to, basis}]；bundle.ts BundleVenueKind）
 *   VL_BUNDLE_DISTRICTS 選填，行政區指定檔（JSON 陣列：[{name, from, to, basis}]；bundle.ts BundleDistrict）
 *   VL_BUNDLE_SESSION_REMOVALS 選填，營業時段刪除檔（JSON 陣列：[{name, district_code, session_type, recurrence,
 *                      opens_at, closes_at, reason}]；bundle.ts BundleSessionRemoval）
 *   VL_BUNDLE_ALIASES  選填，別名補充檔（JSON 陣列：[{name, district_code, add, basis}]；bundle.ts BundleAlias）
 *   VL_BUNDLE_DESCRIPTIONS 選填，簡介更新檔（JSON 陣列：[{name, district_code, from, to, url, basis}]；沒有簡介、要拿掉寫
 *                      null；bundle.ts BundleDescription）
 *   VL_BUNDLE_STALL_LISTS 選填，攤位清單檔（JSON 陣列：[{source, kind, is_complete, as_of, venues:[{name, district_code,
 *                      total_stalls, vacant_stalls, items:[[營業項目, 攤數]…]}]}]；bundle.ts BundleStallList）
 *   VL_BUNDLE_RECRUITMENTS 選填，招商檔（JSON 陣列：[{source, venues:[{name, district_code, recruitment:{status,
 *                      apply_start, apply_end, deadline_taipei, …（App 送出的招商欄位，全部都要寫）}}]}]；
 *                      要換掉舊公告寫的那一筆，場地多寫 replaces＝舊公告的網址；bundle.ts BundleRecruitmentNotice）
 *   VL_BUNDLE_CLOSURES 選填，休市檔（JSON 陣列：[{source, periods:[{first_day, last_day, reason, note}],
 *                      venues:[{name, district_code}]}]；日期不一樣的場地寫成另一組；bundle.ts BundleClosureNotice）。
 *                      是「哪幾天不開市」，和下面的歇業註記（VL_BUNDLE_CLOSED，整個場地收掉了）不同
 *   VL_BUNDLE_ADDRESSES 選填，地址改正檔（JSON 陣列：[{name, district_code, from, to, basis}]；bundle.ts BundleAddress）
 *   VL_BUNDLE_CLOSED   選填，歇業註記檔（JSON 陣列：[{name, district_code, source:{kind,title,publisher,url}, basis}]；
 *                      暫停營業多寫 to:"temporarily_closed"、恢復營業多寫 to:"published"；bundle.ts BundleClosedVenue）
 *   VL_BUNDLE_CONTACTS 選填，管理單位與電話檔（JSON 陣列：[{name, district_code, manager_org, contact_phone, url, basis}]；
 *                      沒有電話寫 null；要改正之前寫入包寫錯的電話，多寫 from_phone＝寫錯的那一支；bundle.ts BundleContact）
 *   VL_BUNDLE_FEE_ENDS 選填，攤位費方案結束檔（JSON 陣列：[{name, district_code, plan_label, goods_scope, reason}]；
 *                      新的方案放在同一包的攤位費 CSV；bundle.ts BundleFeeEnd）
 *   VL_BUNDLE_ID       寫入包代碼（例 20261209-taichung-open-data；也是檔名）。寫入順序＝檔名排序：
 *                      確認位置、調整分類或類型、指定行政區的場地是前一包寫入的，代碼要排在那一包後面（__tests__ 會檢查）
 *   VL_BUNDLE_LABEL    說明（稽核紀錄、Actions 紀錄看得到；不要寫個人資料）
 *   VL_BUNDLE_FOLDERS  選填，只收這幾個編號的資料夾（例 1,2）；沒填＝全部
 *   VL_BUNDLE_REPLACE  選填，要換掉的舊草稿名稱（用「、」或逗號分開；bundle.ts replace_drafts）
 *   VL_BUNDLE_SOURCES  選填，資料來源設定檔（JSON：{"資料夾/檔名" 或 "檔名": {kind,title,publisher,url}}）；攤位費、營業時段的
 *                      kind 可以寫 news（新聞報導：publisher 寫媒體名稱，每一列的備註寫哪一天的報導）
 *   VL_BUNDLE_NO_PUBLISH=1  選填，寫入後不發佈（全部留在草稿）
 *   VL_BUNDLE_TODAY    選填，台灣日期 YYYY-MM-DD（預設今天）
 *   VL_BUNDLE_OUT      選填，輸出資料夾（預設 supabase/data）
 * 輸出：<輸出資料夾>/<代碼>.json。已經有同名檔案就停下來、不覆蓋：寫入過正式資料庫的寫入包不能改，要改資料就做新的一包。
 */
import { expect, test } from '@jest/globals';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { CSV_MAX_BYTES } from '@/lib/csvFile';
import { taipeiToday } from '@/lib/datetime';

import {
  type BundleAddress,
  type BundleAlias,
  type BundleClosedVenue,
  type BundleClosureNotice,
  type BundleContact,
  type BundleDescription,
  type BundleDistrict,
  type BundleFeeEnd,
  type BundleFileSourceForm,
  type BundleInputFile,
  type BundleLegalBasis,
  type BundleLocation,
  type BundleRecruitmentNotice,
  type BundleSessionRemoval,
  type BundleStallList,
  type BundleVenueKind,
  buildBundle,
  bundleCounts,
  folderOrder,
  formatBundle,
} from './bundle';

const ROOT = resolve(__dirname, '../../..');

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`請設定環境變數 ${name}（用法見 scripts/data/bundle/make-bundle.gen.ts 開頭）`);
  return v;
}

function readInputFiles(inDir: string, only: ReadonlySet<number> | null): BundleInputFile[] {
  const files: BundleInputFile[] = [];
  for (const folder of readdirSync(inDir)) {
    const dir = join(inDir, folder);
    if (!statSync(dir).isDirectory()) continue;
    const n = folderOrder(folder);
    if (n === Number.MAX_SAFE_INTEGER || (only && !only.has(n))) continue;
    for (const fileName of readdirSync(dir)) {
      if (!/\.csv$/i.test(fileName)) continue;
      const path = join(dir, fileName);
      const size = statSync(path).size;
      if (size > CSV_MAX_BYTES) throw new Error(`${folder}/${fileName} 超過 ${CSV_MAX_BYTES} bytes（App 也不收）`);
      files.push({ folder, fileName, bytes: new Uint8Array(readFileSync(path)) });
    }
  }
  return files;
}

test('產生寫入包', () => {
  const locationsPath = process.env.VL_BUNDLE_LOCATIONS?.trim();
  // 位置檔的內容由 buildBundle 的 checkLocations 逐項檢查（不是陣列也會被擋），這裡只負責讀
  const locations = locationsPath
    ? (JSON.parse(readFileSync(resolve(locationsPath), 'utf8')) as BundleLocation[])
    : undefined;
  // 分類調整檔：內容由 buildBundle 的 checkLegalBases 逐項檢查，這裡只負責讀
  const legalPath = process.env.VL_BUNDLE_LEGAL_BASES?.trim();
  const legalBases = legalPath
    ? (JSON.parse(readFileSync(resolve(legalPath), 'utf8')) as BundleLegalBasis[])
    : undefined;
  // 類型調整檔：內容由 buildBundle 的 checkVenueKinds 逐項檢查，這裡只負責讀
  const kindsPath = process.env.VL_BUNDLE_VENUE_KINDS?.trim();
  const venueKinds = kindsPath
    ? (JSON.parse(readFileSync(resolve(kindsPath), 'utf8')) as BundleVenueKind[])
    : undefined;
  // 行政區指定檔：內容由 buildBundle 的 checkDistricts 逐項檢查，這裡只負責讀
  const districtsPath = process.env.VL_BUNDLE_DISTRICTS?.trim();
  const districts = districtsPath
    ? (JSON.parse(readFileSync(resolve(districtsPath), 'utf8')) as BundleDistrict[])
    : undefined;
  // 營業時段刪除檔、別名補充檔：內容由 buildBundle 的 checkSessionRemovals、checkAliases 逐項檢查，這裡只負責讀
  const removalsPath = process.env.VL_BUNDLE_SESSION_REMOVALS?.trim();
  const sessionRemovals = removalsPath
    ? (JSON.parse(readFileSync(resolve(removalsPath), 'utf8')) as BundleSessionRemoval[])
    : undefined;
  const aliasesPath = process.env.VL_BUNDLE_ALIASES?.trim();
  const aliases = aliasesPath
    ? (JSON.parse(readFileSync(resolve(aliasesPath), 'utf8')) as BundleAlias[])
    : undefined;
  // 簡介更新檔：內容由 buildBundle 的 checkDescriptions 逐項檢查，這裡只負責讀
  const descriptionsPath = process.env.VL_BUNDLE_DESCRIPTIONS?.trim();
  const descriptions = descriptionsPath
    ? (JSON.parse(readFileSync(resolve(descriptionsPath), 'utf8')) as BundleDescription[])
    : undefined;
  // 攤位清單檔：內容由 buildBundle 的 checkStallLists 逐項檢查（資料日期不能晚於產生日期），這裡只負責讀
  const stallPath = process.env.VL_BUNDLE_STALL_LISTS?.trim();
  const stallLists = stallPath
    ? (JSON.parse(readFileSync(resolve(stallPath), 'utf8')) as BundleStallList[])
    : undefined;
  // 招商檔：內容由 buildBundle 的 checkRecruitments 逐項檢查（招商中的報名結束日不能比產生日期早），這裡只負責讀
  const recruitPath = process.env.VL_BUNDLE_RECRUITMENTS?.trim();
  const recruitments = recruitPath
    ? (JSON.parse(readFileSync(resolve(recruitPath), 'utf8')) as BundleRecruitmentNotice[])
    : undefined;
  // 休市檔：內容由 buildBundle 的 checkClosures 逐項檢查（已經過了的、年份打錯的不收），這裡只負責讀
  const closuresPath = process.env.VL_BUNDLE_CLOSURES?.trim();
  const closures = closuresPath
    ? (JSON.parse(readFileSync(resolve(closuresPath), 'utf8')) as BundleClosureNotice[])
    : undefined;
  // 地址改正檔：內容由 buildBundle 的 checkAddresses 逐項檢查，這裡只負責讀
  const addressesPath = process.env.VL_BUNDLE_ADDRESSES?.trim();
  const addresses = addressesPath
    ? (JSON.parse(readFileSync(resolve(addressesPath), 'utf8')) as BundleAddress[])
    : undefined;
  // 歇業註記檔：內容由 buildBundle 的 checkClosedVenues 逐項檢查，這裡只負責讀
  const closedPath = process.env.VL_BUNDLE_CLOSED?.trim();
  const closedVenues = closedPath
    ? (JSON.parse(readFileSync(resolve(closedPath), 'utf8')) as BundleClosedVenue[])
    : undefined;
  // 管理單位與電話檔：內容由 buildBundle 的 checkContacts 逐項檢查，這裡只負責讀
  const contactsPath = process.env.VL_BUNDLE_CONTACTS?.trim();
  const contacts = contactsPath
    ? (JSON.parse(readFileSync(resolve(contactsPath), 'utf8')) as BundleContact[])
    : undefined;
  // 攤位費方案結束檔：內容由 buildBundle 的 checkFeeEnds 逐項檢查，這裡只負責讀
  const feeEndsPath = process.env.VL_BUNDLE_FEE_ENDS?.trim();
  const feeEnds = feeEndsPath
    ? (JSON.parse(readFileSync(resolve(feeEndsPath), 'utf8')) as BundleFeeEnd[])
    : undefined;
  const inRaw = process.env.VL_BUNDLE_IN?.trim();
  // 只做位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、休市、地址改正、
  // 歇業註記、管理單位與電話或攤位費方案結束時可以不填；都沒填才請他設定 VL_BUNDLE_IN
  const inDir = inRaw
    ? resolve(inRaw)
    : locationsPath ||
        legalPath ||
        kindsPath ||
        districtsPath ||
        removalsPath ||
        aliasesPath ||
        descriptionsPath ||
        stallPath ||
        recruitPath ||
        closuresPath ||
        addressesPath ||
        closedPath ||
        contactsPath ||
        feeEndsPath
      ? null
      : resolve(need('VL_BUNDLE_IN'));
  const id = need('VL_BUNDLE_ID');
  const label = need('VL_BUNDLE_LABEL');
  const folders = process.env.VL_BUNDLE_FOLDERS?.trim();
  const only = folders ? new Set(folders.split(',').map((s) => Number(s.trim()))) : null;
  const replace = (process.env.VL_BUNDLE_REPLACE ?? '').split(/[、,]/).map((s) => s.trim()).filter(Boolean);
  const sourcesPath = process.env.VL_BUNDLE_SOURCES?.trim();
  const sources = sourcesPath
    ? (JSON.parse(readFileSync(resolve(sourcesPath), 'utf8')) as Record<string, BundleFileSourceForm>)
    : undefined;
  const madeOn = process.env.VL_BUNDLE_TODAY?.trim() || taipeiToday(new Date());
  const outDir = resolve(process.env.VL_BUNDLE_OUT?.trim() || join(ROOT, 'supabase/data'));
  const outPath = join(outDir, `${id}.json`);
  if (existsSync(outPath)) {
    throw new Error(
      `${outPath} 已經存在，沒有覆蓋。寫入過正式資料庫的寫入包不能改（要改資料請換一個代碼做新的一包）；還沒寫入的話，先刪掉舊檔再產生。`,
    );
  }

  const result = buildBundle(
    {
      id,
      label,
      madeOn,
      publish: process.env.VL_BUNDLE_NO_PUBLISH !== '1',
      replaceDrafts: replace,
      sources,
      locations,
      legalBases,
      venueKinds,
      districts,
      sessionRemovals,
      aliases,
      descriptions,
      stallLists,
      recruitments,
      closures,
      addresses,
      closedVenues,
      contacts,
      feeEnds,
    },
    inDir ? readInputFiles(inDir, only) : [],
  );
  if (!result.ok) {
    throw new Error(`寫入包沒有產生，有 ${result.problems.length} 個問題：\n- ${result.problems.join('\n- ')}`);
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outPath, formatBundle(result.bundle));
  const c = bundleCounts(result.bundle);
  // 給執行的人看的摘要（Jest 會把 console.log 印出來）
  console.log(
    [
      `已產生 ${outPath}`,
      ...result.lines,
      `合計：場地 ${c.venues}、營業時段 ${c.venue_sessions}、攤位費方案 ${c.stall_fee_plans}、位置確認 ${result.bundle.locations?.length ?? 0}、分類調整 ${result.bundle.legal_bases?.length ?? 0}、類型調整 ${result.bundle.venue_kinds?.length ?? 0}、行政區指定 ${result.bundle.districts?.length ?? 0}、營業時段刪除 ${result.bundle.session_removals?.length ?? 0}、別名補充 ${result.bundle.aliases?.length ?? 0}、簡介更新 ${result.bundle.descriptions?.length ?? 0}、攤位清單 ${(result.bundle.stall_lists ?? []).reduce((n, g) => n + g.venues.length, 0)} 個場地、招商 ${(result.bundle.recruitments ?? []).reduce((n, g) => n + g.venues.length, 0)} 個場地、休市 ${(result.bundle.closures ?? []).reduce((n, g) => n + g.venues.length * g.periods.length, 0)} 段、地址改正 ${result.bundle.addresses?.length ?? 0}、歇業註記 ${result.bundle.closed_venues?.length ?? 0}、管理單位與電話 ${result.bundle.contacts?.length ?? 0}、攤位費方案結束 ${result.bundle.fee_ends?.length ?? 0}`,
      result.bundle.replace_drafts.length > 0 ? `要換掉的舊草稿：${result.bundle.replace_drafts.join('、')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  expect(existsSync(outPath)).toBe(true);
});
