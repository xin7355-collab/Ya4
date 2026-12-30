/**
 * iPhone 實機驗收清單（docs/IPHONE_ACCEPTANCE.md）要跟 App 對得上：引號裡的字、示意場地的事實、CSV 欄位、編號。
 *
 * 為什麼：創辦人只用 iPhone，照清單一項一項找按鈕和文字。UI 改了字、示意資料換了日期，清單卻沒跟著改，他會以為 App 壞了，
 * 或把正常的畫面回報成錯誤，來回白費一輪。寫這個測試時就抓到清單 6 處跟 App 不一樣：找攤位拒絕定位後的提示、距離選項的寫法、
 * 不知道有沒有電水的寫法、明年的休市日期會帶年份、場地 CSV 一定要填經緯度、匯出的場地檔是 19 欄不是 18 欄。
 *
 * 清單裡每個「」（裡面的『』當成「」）一定是下面其中一種，否則失敗：
 * 1. 程式的字串或 JSX 文字裡找得到（註解不算）。「…」是中間省略、「 → 」是一層一層點進去：拆開後每一段都要找得到。
 * 2. COMPUTED：要接上日期、數字、名稱才完整的字。呼叫產生它的函式，或拿程式裡的樣板（`匯出${label}` 記成「匯出{}」）
 *    填入真正的值，結果要對得上；引號裡單獨的 N、X 與「…」代表任意字。
 * 3. NOT_APP_TEXT：不是 App 的字（iOS 的設定選項、驗收時自己輸入的字、其他文件的用語），寫明是什麼；
 *    出自 repo 裡檔案的，那個檔案裡也要真的有這段字。
 * 兩張表的項目在清單不再引用時要刪掉（測試會擋），不留過期的例外。
 * 這個測試只確認字對得上，不確認畫面在哪一頁出現；那是 e2e 與實機驗收的事。
 */
import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import type * as TS from 'typescript';

import { DEMO_VENUES, type DemoVenueRecord } from '@/data/demo/venues';
import { adminCountyName } from '@/features/admin/adminCounty';
import { DISTANCE_OPTIONS_KM, dayLabel } from '@/features/find/filters';
import { NEARBY_RADIUS_M } from '@/features/map/useNearby';
import { withAliasHints } from '@/features/search/aliasHint';
import { bulkPublishConfirmCopy, summarizeBulkPublish, type PublishPick } from '@/lib/adminBulkPublish';
import { closureDateHints, emptyClosureForm, MANAGED_CLOSURES_COLLAPSED } from '@/lib/adminClosure';
import { deleteFactSubmitLabel, deletedFactDone, type DeleteTarget } from '@/lib/adminDeleteFact';
import { EXPORT_HEADERS, EXPORT_KINDS, exportProgressText } from '@/lib/adminExport';
import { importOutcomeSummary, type ImportOutcome } from '@/lib/adminImport';
import { aliasPreview } from '@/lib/adminVenueAbout';
import { updatedVenueTrustLine } from '@/lib/adminVenueEdit';
import { factBadge } from '@/lib/adminVenueList';
import { districtChoices, districtDone, type VenueDistrictOptions, type VenueDistrictResult } from '@/lib/adminVenueDistrict';
import { formatMoveDistance, locationDistrictNote } from '@/lib/adminVenueLocation';
import { closureLines } from '@/lib/closures';
import { contactPhoneHint } from '@/lib/contactPhoneAdmin';
import { countyAccessibilityLabel } from '@/lib/counts';
import { countyCoverage, districtCoverage, filterCoverageNote, tileMaybeNote, tilesCoverageNote, untypedCount } from '@/lib/coverage';
import { credibilityView } from '@/lib/credibilityInfo';
import { describeDailyEstimate, formatDailyEstimate, publicFeePlans, summarizeFeePlan } from '@/lib/fee';
import { FEE_IMPORT_TEMPLATE_HEADER, prepareFeeImport } from '@/lib/importFeeCsv';
import { IMPORT_KINDS } from '@/lib/importKinds';
import { prepareSessionImport, SESSION_IMPORT_TEMPLATE_HEADER } from '@/lib/importSessionCsv';
import { mapVenueHeader, prepareVenueImport, VENUE_IMPORT_TEMPLATE_HEADER } from '@/lib/importVenueCsv';
import { nearestEmptyText, nearestTitle } from '@/lib/nearestVenues';
import { formatSessionWhen, publicSessions, sessionOpenStatus } from '@/lib/schedule';
import { stallRecruitingLine } from '@/lib/stallItems';
import { venueActionBar } from '@/lib/venueActions';
import { shownAliases } from '@/lib/venueAliases';
import { buildDemoDetail, MockVenueRepository } from '@/services/repositories/mock';
import type { CountyVenueCount, DistrictVenueCount } from '@/types/domain';

const ts = jest.requireActual<typeof TS>('typescript');

// 列檔案、讀檔。刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
interface DirEntry {
  name: string;
  isDirectory(): boolean;
}
const { readdirSync, readFileSync } = jest.requireActual<{
  readdirSync(dir: string, options: { withFileTypes: true }): DirEntry[];
  readFileSync(path: string, encoding: 'utf8'): string;
}>('node:fs');
const join = (...parts: string[]) => parts.join('/');

const ROOT = join(__dirname, '..', '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const CHECKLIST_FILE = 'docs/IPHONE_ACCEPTANCE.md';
const CHECKLIST = read(CHECKLIST_FILE);

/** 清單假設的「今天」：2026-12-04（週五）中午，台灣時間 */
const NOW = new Date('2026-12-04T12:00:00+08:00');
const TODAY = '2026-12-04';

// ---------------------------------------------------------------------------
// 程式裡使用者看得到的字
// ---------------------------------------------------------------------------

/** JSX 文字的空白：換行連同前後縮排拿掉（中文不靠空白斷詞），其餘連續空白當一個 */
const squashJsx = (s: string) => s.replace(/\s*\n\s*/g, '').replace(/\s+/g, ' ');

/**
 * 一個檔案裡的字串、樣板字串、JSX 文字（不看註解）。要接值的寫成樣板：`匯出${label}` →「匯出{}」，
 * <AppText>離原本{formatMoveDistance(m)}</AppText> →「離原本{}」。
 */
function uiTexts(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    false,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: string[] = [];
  const visit = (n: TS.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) out.push(n.head.text + n.templateSpans.map((s) => `{}${s.literal.text}`).join(''));
    else if (ts.isJsxText(n)) out.push(squashJsx(n.text).trim());
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      const shape = n.children
        .map((c) => (ts.isJsxText(c) ? squashJsx(c.text) : ts.isJsxExpression(c) ? (c.expression ? '{}' : '') : '<>'))
        .join('')
        .trim();
      if (shape.includes('{}')) out.push(shape);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out.filter((t) => t !== '');
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** 用不會出現在字裡的字元接起來：一段字不會跨兩個字串湊出來 */
const APP_TEXT = sourceFiles(join(ROOT, 'src'))
  .flatMap((f) => uiTexts(f, readFileSync(f, 'utf8')))
  .join('\u0000');
const inApp = (s: string) => APP_TEXT.includes(s);

// ---------------------------------------------------------------------------
// 清單的引號
// ---------------------------------------------------------------------------

/** 清單裡「」引號內的字（不跨行；裡面的『』換回畫面上的「」） */
function quotesOf(md: string): string[] {
  const all = [...md.matchAll(/「([^「」\n]+)」/g)].map((m) => m[1].replace(/『/g, '「').replace(/』/g, '」'));
  return [...new Set(all)];
}
const QUOTES = quotesOf(CHECKLIST);

/** 「…」與「 → 」拆開的每一段 */
const fragments = (q: string) =>
  q
    .split(/…| → /)
    .map((s) => s.trim())
    .filter(Boolean);

/** 引號 → 比對用的規則：「…」與單獨的 N、X（前後不是英數字）代表任意字 */
function quotePattern(q: string): RegExp {
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped.replace(/…/g, '.+?').replace(/(?<![A-Za-z0-9])[NX](?![A-Za-z0-9])/g, '.+?'));
}

function demo(name: string): DemoVenueRecord {
  const v = DEMO_VENUES.find((d) => d.name === name);
  if (!v) throw new Error(`示意資料沒有「${name}」`);
  return v;
}
const WUFENG = demo('【示意】霧峰公有市場');
const TAIPING = demo('【示意】太平早市');
const NANTUN = demo('【示意】南屯黃昏市場');

/** A7-3、B3-3：打別名找到的場地，搜尋結果名稱下面那一行（資料庫給的列是縣市＋區名與全部別名） */
const aliasSubtitle = (q: string, title: string, subtitle: string, aliases: readonly string[]) =>
  withAliasHints([{ kind: 'venue', id: '1', title, subtitle, lng: null, lat: null, rank: 0, aliases }], q)[0].subtitle ?? '';

/** A3-7、A6-8：示意資料的件數。用 App 讀示意資料的同一個 repository 算，不在這裡另寫一套數法 */
let demoCounties: CountyVenueCount[] | undefined;
let demoDistricts: DistrictVenueCount[] | undefined;
beforeAll(async () => {
  const repo = new MockVenueRepository({ latencyMs: 0, now: () => NOW });
  demoCounties = await repo.countsByCounty();
  demoDistricts = await repo.countsByDistrict('66000');
});
/** 沙鹿區只有一個場地，沒有任何營業時段 */
const shaluCoverage = () => districtCoverage(demoDistricts?.filter((r) => r.districtCode === '66000130'));

/** C17：驗收時在 B 新增、當成建錯再刪掉的早市（照「新增營業時段」存下的樣子） */
/** 早市的內容（期間另外寫）：公開頁面判斷要不要列、怎麼寫期間 */
const MORNING = { sessionType: 'morning_market', recurrence: { kind: 'daily' }, opensAt: '06:00', closesAt: '12:00' } as const;

const MORNING_TARGET: DeleteTarget = {
  type: 'venue_session',
  item: {
    id: '00000000-0000-4000-8000-0000000000c1',
    sessionType: 'morning_market',
    recurrence: { kind: 'daily' },
    opensAt: '06:00',
    closesAt: '12:00',
    closesNextDay: false,
    validFrom: null,
    validUntil: null,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-12-04T10:00:00+08:00',
    version: 1,
  },
};

/**
 * C20：A 改到臺中車站東邊（24.1376, 120.6882）之後，「改行政區」讀到的選項。候選區與離區界的距離是用本機 PostGIS
 * 套 seed 01 的區界、跑 private.venue_district_candidates 算出來的（和正式資料庫同一份區界）。
 */
const c20Candidate = (code: string, name: string, distanceM: number) => ({
  code,
  name,
  countyCode: '66000',
  countyName: '臺中市',
  covers: distanceM === 0,
  distanceM,
});
const C20_AUTO: VenueDistrictOptions = {
  id: '00000000-0000-4000-8000-0000000000a0',
  shortId: null,
  name: '【測試】驗收用 A',
  version: 5,
  lng: 120.6882,
  lat: 24.1376,
  districtCode: '66000020',
  districtName: '東區',
  countyName: '臺中市',
  districtSource: 'auto',
  needsReview: false,
  locationEstimated: false,
  radiusM: 2000,
  candidates: [
    c20Candidate('66000020', '東區', 0),
    c20Candidate('66000010', '中區', 265),
    c20Candidate('66000030', '南區', 631),
    c20Candidate('66000040', '西區', 631),
    c20Candidate('66000050', '北區', 653),
    c20Candidate('66000280', '大里區', 1430),
    c20Candidate('66000270', '太平區', 1558),
  ],
  auto: { code: '66000020', name: '東區', countyName: '臺中市', kind: 'covers' },
};
/** C20：改成中區（人工指定）之後再按一次「改行政區」 */
const C20_MANUAL: VenueDistrictOptions = {
  ...C20_AUTO,
  version: 6,
  districtCode: '66000010',
  districtName: '中區',
  districtSource: 'manual',
};
const C20_SET_MANUAL: VenueDistrictResult = {
  id: C20_AUTO.id,
  shortId: null,
  name: C20_AUTO.name,
  version: 6,
  districtCode: '66000010',
  districtName: '中區',
  countyName: '臺中市',
  previousDistrictCode: '66000020',
  previousDistrictName: '東區',
  previousCountyName: '臺中市',
  previousDistrictSource: 'auto',
  districtSource: 'manual',
  needsReview: false,
};
const C20_BACK_TO_AUTO: VenueDistrictResult = {
  ...C20_SET_MANUAL,
  version: 7,
  districtCode: '66000020',
  districtName: '東區',
  previousDistrictCode: '66000010',
  previousDistrictName: '中區',
  previousDistrictSource: 'manual',
  districtSource: 'auto',
};
const c20Rows = (o: VenueDistrictOptions) => districtChoices(o).rows;

/** C21：一次發佈時只勾 B（C3、C4、C5 補過時段、攤位費、招商；位置沒有在區界外） */
const C21_PICK_B: PublishPick = {
  id: '00000000-0000-4000-8000-0000000000b0',
  version: 30,
  name: '【測試】驗收用 B',
  shortId: 'k7p2x9qb',
  missingFacts: false,
  needsReview: false,
};

const outcome = (o: Pick<ImportOutcome, 'entityType' | 'added'>): ImportOutcome => ({
  duplicates: [],
  failed: [],
  blockedBefore: [],
  moreErrors: 0,
  stopped: 0,
  pending: 0,
  ...o,
});

type Computed =
  /** 函式算出來的字（可能好幾個，有一個對得上就好） */
  | { fn: () => string | readonly string[] }
  /** 程式裡的樣板（「匯出{}」）一定要找得到，填入 value 後要對得上 */
  | { template: string; value: string };

/** 要接上日期、數字、名稱才完整的字：引號 → 怎麼算出來 */
const COMPUTED: Readonly<Record<string, Computed>> = {
  // A5-8、A13-5：霧峰的休市（場地頁「近期休市」）
  '2027/01/20（三） 休市': { fn: () => closureLines(WUFENG.closures ?? [], TODAY).map((l) => l.text) },
  '2027/02/05（五）–02/09（二） 春節休市': {
    fn: () => closureLines(WUFENG.closures ?? [], '2026-12-08').map((l) => l.text),
  },
  '2027 年 1 月 20 日': { fn: () => closureLines(WUFENG.closures ?? [], TODAY).map((l) => l.accessibilityLabel) },
  '31 段還沒結束': { template: '{} 段還沒結束', value: '31' },
  '顯示全部 31 段': { template: '顯示全部 {} 段', value: '31' },
  '只顯示前 5 段': { template: '只顯示前 {} 段', value: String(MANAGED_CLOSURES_COLLAPSED) },
  // A5-10：按日估算的寫法（大甲不該出現）
  '約 NT$…／營業日': { fn: () => formatDailyEstimate({ min: 600, max: 600 }) },
  // A5-11：全部方案的備註一樣時只寫一次（FeeModule 的標籤；FeePlanNote 接上「：」與備註）
  '備註（以上 2 個方案都適用）': { template: '備註（以上 {} 個方案都適用）', value: '2' },
  // A6：找攤位的距離選項（FindFilterBar：`${km} 公里內`）、首頁「附近」的資訊卡（NearbyCard）
  '5 公里內': { template: '{} 公里內', value: String(DISTANCE_OPTIONS_KM[0]) },
  '50 公里內': { template: '{} 公里內', value: String(DISTANCE_OPTIONS_KM[DISTANCE_OPTIONS_KM.length - 1]) },
  '目前位置 10 公里內': { template: '目前位置 {} 公里內', value: String(NEARBY_RADIUS_M / 1000) },
  '附近 10 公里內還沒有收錄的場地…': {
    template: '附近 {} 公里內還沒有收錄的場地。可以從地圖或縣市清單找找看。',
    value: String(NEARBY_RADIUS_M / 1000),
  },
  // B3-27：沒有場地的區，下面接離這一區最近的場地
  '離這裡最近的場地': { fn: () => nearestTitle(null) },
  '30 公里內也沒有收錄場地。': { fn: () => nearestEmptyText(null) },
  // A3-6：縣市頁的按鈕（county/[code].tsx：`在${county.name}找攤位`）
  '在臺中市找攤位': { template: '在{}找攤位', value: '臺中市' },
  // A3-7：有場地還不知道是哪一類市場：臺中市頁磚的下面、沙鹿區頁、沙鹿區選了「夜市」
  '另有 1 個場地還不知道是哪一類，沒有算在這四類裡。': {
    fn: () => tilesCoverageNote(countyCoverage(demoCounties, ['66000'])) ?? '',
  },
  '這個場地還不知道是哪一類，所以四類都是 0。': { fn: () => tilesCoverageNote(shaluCoverage()) ?? '' },
  '可能就在還不知道是哪一類的 1 個場地裡。': { fn: () => tileMaybeNote(untypedCount(shaluCoverage()) ?? 0) },
  // A6-8：找攤位選了時段、再選星期，清單上方的那一行（explore.tsx：沒選縣市時範圍寫「全台」）
  '全台有 1 個場地還不知道是哪一類市場，不會出現。': {
    fn: () => filterCoverageNote('session', '全台', countyCoverage(demoCounties)) ?? '',
  },
  '全台有 2 個場地還沒有營業日資料，不會出現。': {
    fn: () => filterCoverageNote('day', '全台', countyCoverage(demoCounties)) ?? '',
  },
  // A7-3：用別名找到的示意場地：搜尋結果的那一列、場地頁標題下面（venue/[id].tsx：又稱：{aliases.join('、')}）
  '臺中市南屯區・又稱「示意樹下市場」': { fn: () => aliasSubtitle('樹下市場', NANTUN.name, '臺中市南屯區', NANTUN.aliases) },
  '又稱：示意樹下市場': { template: '又稱：{}', value: shownAliases(NANTUN.name, NANTUN.aliases, '臺中市南屯區').join('、') },
  // B3-3：正式資料裡名稱是路段、別名是市場名的例子
  '臺北市松山區・又稱「武昌市場」': {
    fn: () => aliasSubtitle('武昌市場', '南京東路5段59巷27弄攤販集中場', '臺北市松山區', ['武昌市場']),
  },
  '又稱：武昌市場': {
    template: '又稱：{}',
    value: shownAliases('南京東路5段59巷27弄攤販集中場', ['武昌市場'], '臺北市松山區').join('、'),
  },
  // A11：找攤位的「今天」
  '今天（週X）': { fn: () => dayLabel('today', NOW) },
  // A13-2：縣市 chip 念法
  '臺中市，N 個場地': { fn: () => countyAccessibilityLabel('臺中市', 'data', 13) },
  '已有資料': { fn: () => countyAccessibilityLabel('臺中市', 'data', 3) },
  '臺北市，資料建置中': { fn: () => countyAccessibilityLabel('臺北市', 'empty', null) },
  // A13-5：可信度念法
  '可信度：官方確認，2026 年 11 月 2 日確認': {
    fn: () => credibilityView('official_confirmed', '2026-11-02T10:00:00+08:00', 'venue_core', NOW).accessibilityLabel,
  },
  // C3：場地清單的徽章
  '時段 ✓': { fn: () => factBadge('session', 'ok').text },
  // C6：電話欄用撥號鍵盤打的分機
  '會存成 04-2222-3333 轉 123。': { fn: () => contactPhoneHint('0422223333#123') },
  // C7、C8：公開場地頁的改價、改時間預告
  '自 X 起調整': {
    fn: () =>
      publicFeePlans(
        [
          { validFrom: null, validUntil: '2027-01-01' },
          { validFrom: '2027-01-01', validUntil: null },
        ],
        TODAY,
      ).map((p) => p.periodText ?? ''),
  },
  '自 X 起': {
    fn: () =>
      publicSessions(
        [
          { ...MORNING, validFrom: null, validUntil: '2027-01-01' },
          { ...MORNING, validFrom: '2027-01-01', validUntil: null },
        ],
        TODAY,
      ).map((s) => s.periodText ?? ''),
  },
  // C9：改位置（LocationFormView：離原本{formatMoveDistance(moved)}）
  '離原本約 N 公尺': { template: '離原本{}', value: formatMoveDistance(120) },
  // C10–C12：CSV 匯出、匯入的按鈕與結果
  '匯出場地': { template: '匯出{}', value: EXPORT_KINDS.venues.label },
  '選擇場地的 CSV 檔': { template: '選擇{}的 CSV 檔', value: IMPORT_KINDS.venues.label },
  '選擇營業時段的 CSV 檔': { template: '選擇{}的 CSV 檔', value: IMPORT_KINDS.venue_sessions.label },
  '新增 1 個時段': { fn: () => importOutcomeSummary(outcome({ entityType: 'venue_sessions', added: 1 })) },
  '新增 1 個方案': { fn: () => importOutcomeSummary(outcome({ entityType: 'stall_fee_plans', added: 1 })) },
  // C27：比對用的匯出（ExportKindCard：`匯出${meta.label}`；進度 exportProgressText）
  '匯出全部場地總表': { template: '匯出{}', value: EXPORT_KINDS.overview.label },
  '匯出縣市摘要': { template: '匯出{}', value: EXPORT_KINDS.counties.label },
  '已讀 N／N 個場地': { fn: () => exportProgressText('overview', { kind: 'overview', done: 822, total: 822, lines: 822 }) },
  // C16：別名欄下方的預覽（頓號自動拆開）
  '會存成 2 個別名：驗收別名甲、驗收別名乙': { fn: () => aliasPreview('驗收別名甲、驗收別名乙') },
  // C17：刪除建錯的早市（送出按鈕、成功畫面的標題）
  '刪除這個時段': { fn: () => deleteFactSubmitLabel(MORNING_TARGET.type) },
  '已刪除「早市」時段': {
    fn: () =>
      deletedFactDone(MORNING_TARGET, {
        factType: MORNING_TARGET.type,
        id: MORNING_TARGET.item.id,
        venueId: '00000000-0000-4000-8000-0000000000b0',
        version: 2,
        deletedAt: '2026-12-04T10:05:00+08:00',
        deletedReason: '驗收測試',
      }).title,
  },
  // C18：新增休市（日期只寫月日時格子下方的說明、場地管理頁「休市」卡片的段數）
  '沒寫年份，當成 X 年': {
    fn: () => closureDateHints({ ...emptyClosureForm(), firstDay: '12/11', lastDay: '12/13' }, TODAY).firstDay ?? '',
  },
  '1 段還沒結束': { template: '{} 段還沒結束', value: '1' },
  // C20：A 改位置到東區（從 C19 的大安區外海），再改行政區（中區，人工指定）、改回依位置自動判定
  '行政區：大安區 → 東區（依新位置自動判定）': {
    fn: () =>
      locationDistrictNote({
        districtCode: '66000020',
        districtName: '東區',
        districtSource: 'auto',
        needsReview: false,
        previousDistrictCode: '66000220',
        previousDistrictName: '大安區',
      }).text,
  },
  '臺中市東區（依位置自動判定）': { fn: () => districtChoices(C20_AUTO).currentLine },
  // 中區可以選（不能選的那幾個 blocked 有原因）
  '臺中市中區': { fn: () => c20Rows(C20_AUTO).flatMap((r) => (r.blocked ? [] : [r.title])) },
  '離區界約 270 公尺': { fn: () => c20Rows(C20_AUTO).flatMap((r) => (r.title === '臺中市中區' ? [r.detail] : [])) },
  '行政區：臺中市東區 → 臺中市中區（人工指定）': { fn: () => districtDone(C20_SET_MANUAL, false).changeLine },
  '會變成「臺中市東區」（位置在這一區裡）': {
    fn: () => districtChoices(C20_MANUAL).auto?.detail ?? '',
  },
  '行政區：臺中市中區 → 臺中市東區（依位置自動判定）': { fn: () => districtDone(C20_BACK_TO_AUTO, false).changeLine },
  // C21：一次發佈草稿（管理首頁提醒的按鈕、底部的發佈按鈕、確認視窗、結果）
  '一次發佈草稿（N 個）': { template: '一次發佈草稿（{} 個）', value: '3' },
  '發佈 1 個場地': { template: '發佈 {} 個場地', value: '1' },
  '發佈 1 個場地？': { fn: () => bulkPublishConfirmCopy([C21_PICK_B]).title },
  '已發佈 1 個場地': { fn: () => summarizeBulkPublish({ published: 1, failed: 0 }).title },
  // C22：估計位置的場地，匯入前的檢查（下面「CSV」確認這個檔案真的是 1 列、位置是估計的）
  '1 列的位置是估計的：匯入後標「位置要確認」…': { template: '{} 列的位置是估計的：匯入後標「位置要確認」，', value: '1' },
  // C24：只改錯字的成功畫面（前一天確認過）
  '不算重新確認…（1 天前確認）': {
    fn: () =>
      updatedVenueTrustLine(
        { verificationLevel: 'official_confirmed', verifiedAt: '2026-12-04T10:00:00+08:00' },
        'typo',
        new Date('2026-12-05T09:00:00+08:00'),
      ),
  },
  // C26：管理的縣市換成臺南市（DashboardPanel：`上線門檻（${countyName}）`）
  '上線門檻（臺南市）': { template: '上線門檻（{}）', value: adminCountyName('67000') },
  // A16：我要賣什麼（StallSearchGroup 的展開列、StallListsSection 的「顯示全部」、查詢畫面的範圍）
  '顯示這 N 個場地': { template: '顯示這 {} 個場地', value: '2' },
  '顯示全部 N 項': { template: '顯示全部 {} 項', value: '13' },
  '範圍：臺中市': { template: '範圍：{}', value: adminCountyName('66000') },
  // B3-33：我要賣什麼，哪一組現在能報名（正式資料 2026-12-30 是看不出來的 12 個，全在臺北）
  '其中 N 個現在能報名擺攤，都在「資料看不出來」那一組。': {
    fn: () =>
      stallRecruitingLine({
        sold: { total: 10, recruiting: 0, venues: [] },
        notListed: { total: 33, recruiting: 0, venues: [] },
        unknown: { total: 103, recruiting: 12, venues: [] },
      }) ?? '',
  },
  '其中 N 個現在能報名，排在最前面。': { template: '其中 {} 個現在能報名，排在最前面。', value: '12' },
};

/** 不是 App 的字：是什麼；出自 repo 裡的檔案就寫檔名（那個檔案裡也要有這段字） */
const NOT_APP_TEXT: Readonly<Record<string, { what: string; file?: string }>> = {
  'iOS 實機驗收（Expo Go）': { what: 'ROADMAP 的項目名稱', file: 'docs/ROADMAP.md' },
  '效能與無障礙驗收': { what: 'ROADMAP 的項目名稱', file: 'docs/ROADMAP.md' },
  '實機待驗': { what: 'APP_SPEC 的用語', file: 'docs/APP_SPEC.md' },
  '驗收': { what: 'APP_SPEC 各頁的段落名稱', file: 'docs/APP_SPEC.md' },
  '需實機驗收': { what: 'HIG_AUDIT 的段落標題', file: 'docs/audits/HIG_AUDIT.md' },
  打開最新版: { what: 'iPhone 入口頁的按鈕（ADR-0013 補充：固定連結）', file: 'public/open/index.html' },
  打開示意資料版: { what: 'iPhone 入口頁的按鈕（ADR-0013 補充：固定連結）', file: 'public/open/index.html' },
  'Expo Go 更新後按這個': { what: 'iPhone 入口頁的按鈕（ADR-0013 補充：Expo Go 換版）', file: 'public/open/index.html' },
  'Expo Go 換版了，請升級 App': { what: '入口頁請創辦人跟 Claude 說的話', file: 'public/open/index.html' },
  '永不': { what: 'iOS 設定的位置權限選項' },
  '使用 App 期間': { what: 'iOS 設定的位置權限選項' },
  '更大的輔助使用字級': { what: 'iOS 設定（輔助使用 → 顯示與文字大小）' },
  '放大文字': { what: 'iOS 設定（螢幕顯示與亮度 → 顯示縮放）' },
  '放大': { what: '舊版 iOS 的顯示縮放選項' },
  '預設': { what: 'iOS 設定（顯示縮放）' },
  '減少動態效果': { what: 'iOS 設定（輔助使用 → 動作）' },
  '【測試】': { what: '驗收時自己取的名稱開頭' },
  '【測試】驗收用 A': { what: '驗收時自己取的場地名稱' },
  '【測試】驗收用 B': { what: '驗收時自己取的場地名稱' },
  '【測試】驗收用 C': { what: '驗收時自己取的場地名稱' },
  '【測試】驗收用 D': { what: '驗收時自己取的場地名稱' },
  '每週六': { what: '驗收時填的營業日（下面「CSV」確認可以匯入）' },
  '每月第二個週六': { what: '驗收時故意填錯的營業日（下面「CSV」確認會被擋下）' },
  '驗收測試': { what: '驗收時自己寫的刪除原因' },
  '驗收別名甲、驗收別名乙': { what: '驗收時自己打的別名（用頓號隔開，看會不會自動拆成兩個）' },
  '驗收別名乙': { what: '驗收時用來搜尋的別名' },
  '雞蛋糕': { what: '驗收時自己輸入的要賣的東西（A16 離線那一項）' },
  '已選取': { what: 'VoiceOver 念選取狀態的用語（App 給的是 accessibilityState，不是這段字）' },
};

function quoteProblems(q: string): string[] {
  const note = NOT_APP_TEXT[q];
  if (note) return note.file && !read(note.file).includes(q) ? [`「${q}」：${note.file} 裡沒有這段字`] : [];
  const c = COMPUTED[q];
  if (c) {
    if ('template' in c && !inApp(c.template)) return [`「${q}」：程式裡找不到樣板「${c.template}」`];
    const actual = 'template' in c ? [c.template.replace('{}', c.value)] : [c.fn()].flat();
    return actual.some((a) => quotePattern(q).test(a)) ? [] : [`「${q}」：算出來的是 ${JSON.stringify(actual)}`];
  }
  const missing = fragments(q).filter((f) => !inApp(f));
  return missing.length > 0 ? [`「${q}」：程式裡找不到 ${missing.map((m) => `「${m}」`).join('')}`] : [];
}

describe('清單引號裡的字跟 App 一致', () => {
  it('抓字的方式：字串、樣板、JSX 文字都抓得到，註解不算', () => {
    const src = [
      '// 註解裡的字',
      "const a = '一般字串';",
      'const b = `匯出${kind}`;',
      '/** 也是註解 */',
      'export const C = () => (',
      '  <Text>',
      '    離原本{formatMoveDistance(moved)}',
      '  </Text>',
      ');',
    ].join('\n');
    const texts = uiTexts('example.tsx', src);
    expect(texts).toEqual(expect.arrayContaining(['一般字串', '匯出{}', '離原本', '離原本{}']));
    expect(texts.join('|')).not.toMatch(/註解/);
  });

  it('比對規則：N、X、… 代表任意字；NT$ 的 N 不算', () => {
    expect(quotePattern('離原本約 N 公尺').test('離原本約 120 公尺')).toBe(true);
    expect(quotePattern('今天（週X）').test('今天（週五）')).toBe(true);
    expect(quotePattern('約 NT$…／營業日').test('約 NT$600／營業日')).toBe(true);
    expect(quotePattern('約 NT$…／營業日').test('約 XT$600／營業日')).toBe(false);
    expect(fragments('我的 → 資料模式')).toEqual(['我的', '資料模式']);
    expect(quotesOf('按「我的」→「清除『快取』」')).toEqual(['我的', '清除「快取」']);
  });

  it('清單有引號（防止讀錯檔案而全部通過）', () => {
    expect(QUOTES.length).toBeGreaterThan(100);
  });

  it('每個引號：程式裡找得到、算得出來，或寫明不是 App 的字', () => {
    expect(QUOTES.flatMap(quoteProblems)).toEqual([]);
  });

  it('例外表沒有清單已經不用的項目，同一段字也不會兩張表都列', () => {
    const keys = [...Object.keys(COMPUTED), ...Object.keys(NOT_APP_TEXT)];
    expect(keys.filter((k) => !QUOTES.includes(k))).toEqual([]);
    expect(Object.keys(COMPUTED).filter((k) => k in NOT_APP_TEXT)).toEqual([]);
  });

  it('列為「不是 App 的字」的，App 裡真的沒有一模一樣的字串（有的話直接比對程式就好）', () => {
    const inside = Object.keys(NOT_APP_TEXT).filter((k) => APP_TEXT.split('\u0000').includes(k));
    expect(inside).toEqual([]);
  });
});

describe('示意場地的事實（A5、A6）', () => {
  it('西屯假日創意市集：導航開 Apple 地圖、電話 04-0000-0000（撥號不含分機 123）、報名；12/10 17:00 後報名換成官網', () => {
    const venue = buildDemoDetail(demo('【示意】西屯假日創意市集'), NOW);
    const bar = venueActionBar(venue, 'ios', NOW);
    expect(bar.navigate?.app).toBe('Apple 地圖');
    expect(bar.call).toMatchObject({ number: '04-0000-0000', ext: '123', telUrl: 'tel:0400000000' });
    expect(bar.link?.label).toBe('報名');
    expect(venueActionBar(venue, 'ios', new Date('2026-12-10T16:59:00+08:00')).link?.label).toBe('報名');
    expect(venueActionBar(venue, 'ios', new Date('2026-12-10T17:00:00+08:00')).link?.label).toBe('官網');
  });

  it('烏日河濱假日市集暫停營業：沒有報名、導航還在；清水港區夜市已歇業：沒有導航也沒有報名', () => {
    const wuri = demo('【示意】烏日河濱假日市集');
    const qingshui = demo('【示意】清水港區夜市');
    expect([wuri.status, qingshui.status]).toEqual(['temporarily_closed', 'permanently_closed']);
    const wuriBar = venueActionBar(buildDemoDetail(wuri, NOW), 'ios', NOW);
    expect(wuriBar.navigate).not.toBeNull();
    expect(wuriBar.link?.label).not.toBe('報名');
    const qingshuiBar = venueActionBar(buildDemoDetail(qingshui, NOW), 'ios', NOW);
    expect(qingshuiBar.navigate).toBeNull();
    expect(qingshuiBar.link?.label).not.toBe('報名');
  });

  it('大甲宮前廟會市集：按檔收費，顯示原本的租金與「無法換算每營業日」', () => {
    const venue = buildDemoDetail(demo('【示意】大甲宮前廟會市集'), NOW);
    expect(venue.feePlans).toHaveLength(1);
    const summary = summarizeFeePlan(
      venue.feePlans[0],
      venue.sessions.map((s) => s.recurrence),
    );
    const shown = describeDailyEstimate(summary);
    expect(shown.headline).toBe('無法換算每營業日');
    expect(shown.rentLine).toContain('1,500');
  });

  it('霧峰公有市場：12/4 起列 1/20 的休市，12/8 起才多出 2/5–2/9 的春節休市', () => {
    const lines = (today: string) => closureLines(WUFENG.closures ?? [], today);
    expect(lines(TODAY).map((l) => l.note)).toEqual(['示意：全場清潔消毒，隔天照常營業']);
    expect(lines('2026-12-07')).toHaveLength(1);
    expect(lines('2026-12-08')).toHaveLength(2);
  });

  it('太平早市（A5-13、A6-8）：只有一個時段、只知道是早市，備註寫了從哪裡知道的，不標營業中／非營業時間', () => {
    const venue = buildDemoDetail(TAIPING, NOW);
    expect(venue.sessionTypes).toEqual(['morning_market']);
    expect(venue.sessions).toHaveLength(1);
    expect(formatSessionWhen(venue.sessions[0])).toBe('營業日、營業時間還沒有資料');
    expect(venue.sessions[0].note).toContain('市場清單只寫「早市」');
    expect(sessionOpenStatus(venue.sessions[0], NOW, venue.closures ?? [], null)).toBeNull();
  });

  it('找攤位的距離選項是 5、15、30、50 公里', () => {
    expect(DISTANCE_OPTIONS_KM).toEqual([5, 15, 30, 50]);
  });
});

/** 標題列＋資料列（照標題的順序填，沒寫的欄位留空）；值都不含逗號與引號 */
function csv(header: string, rows: readonly Readonly<Record<string, string>>[]): string {
  const cols = header.split(',');
  return [cols.join(','), ...rows.map((r) => cols.map((c) => r[c] ?? '').join(','))].join('\r\n') + '\r\n';
}

describe('CSV（C10–C12、C22）', () => {
  it('C10：匯出的場地檔 19 欄；拿去匯入時其中 8 欄不會匯入', () => {
    expect(EXPORT_HEADERS.venues).toHaveLength(19);
    const mapped = mapVenueHeader(EXPORT_HEADERS.venues);
    if (!mapped.ok) throw new Error(mapped.message);
    expect(mapped.map.ignored).toHaveLength(8);
  });

  it('C11：範本只填名稱、電話、經度、緯度的一列可以匯入（經緯度必填）', () => {
    const row = { 名稱: '【測試】驗收用 C', 電話: '04-0000-0000', 經度: '120.6847', 緯度: '24.1477' };
    const ok = prepareVenueImport(csv(VENUE_IMPORT_TEMPLATE_HEADER, [row]));
    if (!ok.ok) throw new Error(ok.message);
    expect(ok.plan.issues).toEqual([]);
    expect(ok.plan.rows).toHaveLength(1);
    const noCoords = prepareVenueImport(csv(VENUE_IMPORT_TEMPLATE_HEADER, [{ 名稱: row.名稱, 電話: row.電話 }]));
    if (!noCoords.ok) throw new Error(noCoords.message);
    expect(noCoords.plan.rows).toHaveLength(0);
  });

  it('C12：營業時段一列正確、一列營業日寫「每月第二個週六」→ 1 列可以匯入、1 列有問題', () => {
    const base = { 場地名稱: '【測試】驗收用 B', 時段: '夜市', 開始時間: '17:00', 結束時間: '23:00' };
    const r = prepareSessionImport(
      csv(SESSION_IMPORT_TEMPLATE_HEADER, [
        { ...base, 營業日: '每週六' },
        { ...base, 營業日: '每月第二個週六' },
      ]),
      TODAY,
    );
    if (!r.ok) throw new Error(r.message);
    expect(r.plan.rows).toHaveLength(1);
    expect(r.plan.issues.map((i) => i.rowNo)).toEqual([3]);
  });

  it('C12：攤位費一個方案寫 2 列（攤位租金、清潔費）→ 1 個方案、2 個費用項目', () => {
    const base = { 場地名稱: '【測試】驗收用 B', 方案: '一般攤位', 單位: '每月' };
    const r = prepareFeeImport(
      csv(FEE_IMPORT_TEMPLATE_HEADER, [
        { ...base, 費用項目: '攤位租金', 最低: '3000' },
        { ...base, 費用項目: '清潔費', 最低: '200' },
      ]),
      TODAY,
    );
    if (!r.ok) throw new Error(r.message);
    expect(r.plan.issues).toEqual([]);
    expect(r.plan.rows).toHaveLength(1);
    expect(r.plan.rows[0].raw.components.map((c) => c.component)).toEqual(['rent', 'cleaning']);
  });

  it('C22：C11 的檔案把標題的「經度」「緯度」改成「估計經度」「估計緯度」、合法性填「公有市場」→ 1 列、位置是估計的', () => {
    const header = VENUE_IMPORT_TEMPLATE_HEADER.split(',')
      .map((h) => (h === '經度' ? '估計經度' : h === '緯度' ? '估計緯度' : h))
      .join(',');
    const row = { 名稱: '【測試】驗收用 D', 合法性: '公有市場', 電話: '04-0000-0000', 估計經度: '120.6847', 估計緯度: '24.1477' };
    const r = prepareVenueImport(csv(header, [row]));
    if (!r.ok) throw new Error(r.message);
    expect(r.plan.issues).toEqual([]);
    expect(r.plan.estimatedRows).toBe(1);
    // 合法性要是已查證的類別：不然「公開狀態」先寫合法性的原因，看不到位置的原因（伺服器先擋合法性、再擋位置）
    expect(r.plan.rows[0].raw).toMatchObject({ location_estimated: true, legal_basis: 'public_market' });
  });
});

describe('編號', () => {
  const lines = CHECKLIST.split('\n');
  const ITEM = /^- \[[ x]\] ([ABC]\d+(?:-\d+)?) /;
  const items = lines.flatMap((l) => {
    const m = ITEM.exec(l);
    return m ? [m[1]] : [];
  });
  const sections = lines.flatMap((l) => {
    const m = /^### (A\d+) /.exec(l);
    return m ? [m[1]] : [];
  });
  const defined = new Set([...items, ...sections, ...items.map((id) => id.split('-')[0])]);
  /** 文字裡提到的編號（A5、A13-6、C18…）：前後不能黏著英數字（ADR-0013 的 A 不算） */
  const refsIn = (text: string) =>
    [...text.matchAll(/(?<![A-Za-z0-9-])([ABC]\d{1,2}(?:-\d{1,2})?)(?![A-Za-z0-9])/g)].map((m) => m[1]);

  it('A 段的小節從 A0 連號；每一項的編號接在所屬小節後面、從 1 連號', () => {
    expect(sections).toEqual(sections.map((_, i) => `A${i}`));
    let section: string | null = null;
    let next = 1;
    const wrong: string[] = [];
    for (const l of lines) {
      const h = /^### (A\d+) /.exec(l);
      if (h) {
        section = h[1];
        next = 1;
        continue;
      }
      const id = ITEM.exec(l)?.[1];
      if (!id?.startsWith('A')) continue;
      if (id !== `${section}-${next}`) wrong.push(`${id}（應該是 ${section}-${next}）`);
      next += 1;
    }
    expect(wrong).toEqual([]);
  });

  it('B 段 B1-1、B1-2、B2-1…；C 段從 C0 連號；全部不重複', () => {
    const b = items.filter((id) => id.startsWith('B'));
    const expectedB = b.map((id, i) => {
      const group = id.split('-')[0];
      const nth = b.slice(0, i + 1).filter((x) => x.startsWith(`${group}-`)).length;
      return `${group}-${nth}`;
    });
    expect(b).toEqual(expectedB);
    const c = items.filter((id) => id.startsWith('C'));
    expect(c).toEqual(c.map((_, i) => `C${i}`));
    expect(new Set(items).size).toBe(items.length);
  });

  it('清單裡提到的編號都存在', () => {
    expect(refsIn(CHECKLIST).filter((id) => !defined.has(id))).toEqual([]);
  });

  it('其他文件連到清單時提到的編號都存在', () => {
    const docs = (dir: string): string[] =>
      readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? docs(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : [],
      );
    const linking = docs('docs').filter((f) => f !== CHECKLIST_FILE);
    const refs = linking.flatMap((f) =>
      read(f)
        .split('\n')
        .filter((l) => l.includes('IPHONE_ACCEPTANCE.md'))
        .flatMap((l) => refsIn(l).map((id) => `${f}：${id}`)),
    );
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((r) => !defined.has(r.split('：')[1]))).toEqual([]);
  });
});
