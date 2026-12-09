/**
 * 寫入包（scripts/data/bundle/bundle.ts，ADR-0017）的離線測試，加上 repo 裡每一份寫入包（supabase/data/*.json）的檢查。
 *
 * 為什麼重要：寫入包由 GitHub Actions 直接寫進正式資料庫，中間沒有人看預覽。所以這裡要確定
 *   - 寫入包的每一列＝App 讀同一個 CSV 會送出去的列（用 App 自己的 prepareImport 比對，不另抄規則）；
 *   - App 會擋的、會默默丟掉的（不認得的欄位）、不該寫入的（手機號碼、座標不夠準、說不出來源）整包不產生；
 *   - repo 裡的寫入包結構正確、是固定格式（git diff 看得出改了哪一列），而且和伺服器端腳本用同一組規則。
 * 伺服器端（apply-bundles.sql）的實際寫入由 scripts/data/apply-bundles.db-test.sh 在 PostGIS 驗證。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { LEGAL_BASIS, SESSION_TYPES, VENUE_KINDS } from '@/constants/kinds';
import { KNOWN_OPEN_DATASETS } from '@/constants/openDataSources';
import { parseContactPhone } from '@/lib/contactPhone';
import { toCsvText } from '@/lib/csvParse';
import { SESSION_IMPORT_COLUMNS } from '@/lib/importSessionCsv';
import { prepareImport, preparedRows } from '@/lib/importKinds';
import { VENUE_IMPORT_COLUMNS } from '@/lib/importVenueCsv';

import {
  BUNDLE_FILE_PREFIX,
  BUNDLE_FORMAT,
  BUNDLE_ID_RE,
  BUNDLE_LIMITS,
  type BundleInputFile,
  type BundleSpec,
  type WriteBundle,
  buildBundle,
  bundleCounts,
  checkBundle,
  folderOrder,
  formatBundle,
  sortInputFiles,
} from '../bundle';

const ROOT = resolve(__dirname, '../../../..');
const DATA_DIR = join(ROOT, 'supabase/data');
const TODAY = '2026-12-09';

const VENUE_HEADER = VENUE_IMPORT_COLUMNS.map((c) => c.label);
const SESSION_HEADER = SESSION_IMPORT_COLUMNS.map((c) => c.label);
const GOOD_MARKET = KNOWN_OPEN_DATASETS[1]!; // 臺中市優良市集獲獎名單
const RETAIL_MARKET = KNOWN_OPEN_DATASETS[0]!; // 臺中市公有零售市場地址及聯絡電話

const NIGHT = VENUE_KINDS.night_market.label;
const ZONE = LEGAL_BASIS.vendor_zone.label;

/** 場地 CSV 的一列（欄位順序＝App 範本） */
function venueLine(o: {
  name: string;
  lng?: string;
  lat?: string;
  phone?: string;
  aliases?: string;
}): string[] {
  return [
    o.name,
    NIGHT,
    ZONE,
    '臺中市中區中華路一段',
    '臺中市政府經濟發展局',
    o.phone ?? '04-2222-3333',
    o.lng ?? '120.675660',
    o.lat ?? '24.144290',
    o.aliases ?? '',
    '',
    '',
  ];
}

function csvFile(folder: string, fileName: string, rows: readonly (readonly string[])[]): BundleInputFile {
  return { folder, fileName, bytes: new Uint8Array(Buffer.from(toCsvText(rows), 'utf8')) };
}

function venueFile(lines: readonly string[][], fileName = `${GOOD_MARKET.title}.csv`, folder = '1 場地'): BundleInputFile {
  return csvFile(folder, fileName, [VENUE_HEADER, ...lines]);
}

function sessionFile(venueName: string, fileName = `${GOOD_MARKET.title}.csv`): BundleInputFile {
  // 欄位：場地代碼、場地名稱、行政區、時段、營業日、開始時間、結束時間、備註
  return csvFile('2 營業時段', fileName, [
    SESSION_HEADER,
    ['', venueName, '中區', SESSION_TYPES.night_market.label, '每天', '17:00', '01:00', ''],
  ]);
}

function spec(over: Partial<BundleSpec> = {}): BundleSpec {
  return {
    id: '20261209-test-bundle',
    label: '測試寫入包',
    madeOn: TODAY,
    publish: true,
    replaceDrafts: [],
    ...over,
  };
}

function okBundle(result: ReturnType<typeof buildBundle>): WriteBundle {
  if (!result.ok) throw new Error(`寫入包應該產生，卻有問題：\n${result.problems.join('\n')}`);
  return result.bundle;
}

function problemsOf(result: ReturnType<typeof buildBundle>): string[] {
  if (result.ok) throw new Error('寫入包不該產生');
  return result.problems;
}

describe('檔案順序（＝寫入順序：場地要先寫，營業時段才找得到場地）', () => {
  it('資料夾編號：「1 場地」→1、「12 攤位費」→12；沒有編號或編號後面沒空白的排最後', () => {
    expect(folderOrder('1 場地')).toBe(1);
    expect(folderOrder('12 攤位費')).toBe(12);
    expect(folderOrder('說明')).toBe(Number.MAX_SAFE_INTEGER);
    expect(folderOrder('3場地')).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('依資料夾編號（數字大小，不是字串）→ 資料夾名稱 → 檔名排序', () => {
    const f = (folder: string, fileName: string) => ({ folder, fileName });
    const sorted = sortInputFiles([
      f('12 攤位費', 'a.csv'),
      f('說明', 'a.csv'),
      f('2 營業時段', 'b.csv'),
      f('1 場地', '乙.csv'),
      f('3 場地（估計位置）', 'a.csv'),
      f('1 場地', '甲.csv'),
      f('2 營業時段', 'a.csv'),
    ]);
    expect(sorted.map((x) => `${x.folder}/${x.fileName}`)).toEqual([
      '1 場地/乙.csv',
      '1 場地/甲.csv',
      '2 營業時段/a.csv',
      '2 營業時段/b.csv',
      '3 場地（估計位置）/a.csv',
      '12 攤位費/a.csv',
      '說明/a.csv',
    ]);
  });
});

describe('buildBundle：產生寫入包', () => {
  it('場地＋營業時段：照資料夾順序、來源自動帶入核對過的資料集、每一列＝App 會送出的列', () => {
    const venues = venueFile([venueLine({ name: '甲夜市' }), venueLine({ name: '乙夜市', aliases: '乙、乙觀光夜市' })]);
    const sessions = sessionFile('甲夜市');
    const result = buildBundle(spec({ replaceDrafts: [' 甲夜市 '] }), [sessions, venues]);
    const b = okBundle(result);

    expect(b).toMatchObject({ format: BUNDLE_FORMAT, id: '20261209-test-bundle', label: '測試寫入包', made_on: TODAY });
    expect(b.publish).toBe(true);
    expect(b.replace_drafts).toEqual(['甲夜市']); // 前後空白拿掉
    expect(b.files.map((f) => f.entity_type)).toEqual(['venues', 'venue_sessions']);
    expect(b.files.map((f) => f.file_name)).toEqual([`${GOOD_MARKET.title}.csv`, `${GOOD_MARKET.title}.csv`]);
    for (const f of b.files) {
      expect(f.source).toEqual({
        kind: 'gov_open_data',
        title: GOOD_MARKET.title,
        publisher: GOOD_MARKET.publisher,
        url: GOOD_MARKET.url,
      });
    }

    // 和 App 讀同一個 CSV 的結果一模一樣（App 改了規則，這裡跟著變）
    const appVenues = prepareImport('venues', toCsvText([VENUE_HEADER, ...[venueLine({ name: '甲夜市' }), venueLine({ name: '乙夜市', aliases: '乙、乙觀光夜市' })]]), TODAY);
    if (!appVenues.ok) throw new Error(appVenues.message);
    expect(b.files[0]!.rows).toEqual(preparedRows(appVenues.prepared));
    expect(b.files[0]!.rows.map((r) => r.raw.name)).toEqual(['甲夜市', '乙夜市']);
    expect(b.files[1]!.rows).toHaveLength(1);
    expect(b.files[1]!.rows[0]!.raw).toMatchObject({ venue_name: '甲夜市', session_type: 'night_market' });

    expect(bundleCounts(b)).toEqual({ venues: 2, venue_sessions: 1, stall_fee_plans: 0 });
    if (!result.ok) throw new Error('unreachable');
    expect(result.lines).toEqual([
      `1 場地/${GOOD_MARKET.title}.csv：場地 2 筆`,
      `2 營業時段/${GOOD_MARKET.title}.csv：營業時段 1 筆`,
    ]);
  });

  it('不是核對過的資料集：要用 sources 指定來源（「資料夾/檔名」優先於檔名）；指定的來源也要通過 App 的檢查', () => {
    const file = venueFile([venueLine({ name: '丙市集' })], '主辦單位公告.csv');
    expect(problemsOf(buildBundle(spec(), [file])).join('\n')).toContain('請用 sources 指定這個檔案的資料來源');

    const notice = {
      kind: 'organizer_notice' as const,
      title: '丙市集招商公告',
      publisher: '丙市集管理委員會',
      url: 'https://example.org/notice',
    };
    const b = okBundle(
      buildBundle(spec({ sources: { '主辦單位公告.csv': { ...notice, title: '不該用到' }, '1 場地/主辦單位公告.csv': notice } }), [
        file,
      ]),
    );
    expect(b.files[0]!.source).toEqual(notice);

    const bad = problemsOf(buildBundle(spec({ sources: { '主辦單位公告.csv': { ...notice, url: 'http://example.org' } } }), [file]));
    expect(bad.join('\n')).toContain('資料來源不對');
  });

  it('任何一列在 App 會被擋下：整包不產生，說得出檔案與列號', () => {
    const file = venueFile([venueLine({ name: '甲夜市' }), venueLine({ name: '沒有緯度', lat: '' })]);
    const problems = problemsOf(buildBundle(spec(), [file]));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(new RegExp(`^1 場地/${GOOD_MARKET.title}\\.csv：第 3 列「沒有緯度」`));
  });

  it('App 會放行、但直接寫入不行的：手機號碼、座標小數不到 4 位、App 不會匯入的欄位', () => {
    const mobile = problemsOf(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市', phone: '0912-345-678' })])]));
    expect(mobile.join('\n')).toContain('手機號碼');

    const coarse = problemsOf(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市', lng: '120.67', lat: '24.14' })])]));
    expect(coarse.join('\n')).toContain('座標小數不到 4 位');

    const extra = csvFile('1 場地', `${GOOD_MARKET.title}.csv`, [
      [...VENUE_HEADER, '備考'],
      [...venueLine({ name: '甲夜市' }), '不會匯入的內容'],
    ]);
    expect(problemsOf(buildBundle(spec(), [extra])).join('\n')).toContain('App 不會匯入的欄位：備考');

    const sessionExtra = csvFile('2 營業時段', `${GOOD_MARKET.title}.csv`, [
      [...SESSION_HEADER, '備考'],
      ['', '甲夜市', '中區', SESSION_TYPES.night_market.label, '每天', '17:00', '01:00', '', 'x'],
    ]);
    expect(problemsOf(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市' })]), sessionExtra])).join('\n')).toContain(
      'App 不會匯入的欄位：備考',
    );
  });

  it('要換掉的舊草稿一定要在這包的場地裡、不能重複', () => {
    const file = venueFile([venueLine({ name: '甲夜市' })]);
    expect(problemsOf(buildBundle(spec({ replaceDrafts: ['乙夜市'] }), [file])).join('\n')).toContain('「乙夜市」不在這包的場地裡');
    expect(problemsOf(buildBundle(spec({ replaceDrafts: ['甲夜市', '甲夜市'] }), [file])).join('\n')).toContain('重複');
    const tooMany = Array.from({ length: BUNDLE_LIMITS.replaceDrafts + 1 }, () => '甲夜市');
    expect(problemsOf(buildBundle(spec({ replaceDrafts: tooMany }), [file])).join('\n')).toContain(
      `最多 ${BUNDLE_LIMITS.replaceDrafts} 個`,
    );
  });

  it('代碼、說明、日期、檔案數不對都不產生', () => {
    const file = venueFile([venueLine({ name: '甲夜市' })]);
    for (const id of ['taichung', '2026-12-09-taichung', '20261209_taichung', '20261209-Taichung', '20261209-', `20261209-${'a'.repeat(80)}`]) {
      expect(problemsOf(buildBundle(spec({ id }), [file])).join('\n')).toContain('寫入包代碼');
    }
    expect(problemsOf(buildBundle(spec({ label: '   ' }), [file])).join('\n')).toContain('說明要');
    expect(problemsOf(buildBundle(spec({ label: '字'.repeat(BUNDLE_LIMITS.label + 1) }), [file])).join('\n')).toContain('說明要');
    expect(problemsOf(buildBundle(spec({ madeOn: '2026/12/09' }), [file])).join('\n')).toContain('YYYY-MM-DD');
    expect(problemsOf(buildBundle(spec(), [])).join('\n')).toContain('沒有任何 CSV 檔案');
    const many = Array.from({ length: BUNDLE_LIMITS.files + 1 }, (_, i) => venueFile([venueLine({ name: `場地${i}` })], `${i}.csv`));
    expect(problemsOf(buildBundle(spec(), many)).join('\n')).toContain(`一包最多 ${BUNDLE_LIMITS.files} 個檔案`);
  });

  it('不是 CSV 的檔案（Excel／壓縮檔）：說明原因、不產生', () => {
    const zip: BundleInputFile = {
      folder: '1 場地',
      fileName: `${GOOD_MARKET.title}.csv`,
      bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
    };
    const problems = problemsOf(buildBundle(spec(), [zip]));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`1 場地/${GOOD_MARKET.title}.csv：這不是 CSV 檔`);
  });

  it('publish=false 原樣保留（寫入後全部留在草稿）', () => {
    const b = okBundle(buildBundle(spec({ publish: false }), [venueFile([venueLine({ name: '甲夜市' })])]));
    expect(b.publish).toBe(false);
  });
});

describe('checkBundle：寫入包的結構', () => {
  const good = (): WriteBundle =>
    okBundle(
      buildBundle(spec({ replaceDrafts: ['甲夜市'] }), [
        venueFile([venueLine({ name: '甲夜市' })]),
        venueFile([venueLine({ name: '丁市場' })], `${RETAIL_MARKET.title}.csv`),
        sessionFile('甲夜市'),
      ]),
    );

  it('剛產生的寫入包沒有問題', () => {
    expect(checkBundle(good(), '20261209-test-bundle')).toEqual([]);
  });

  it('檔名要等於代碼', () => {
    expect(checkBundle(good(), '20261209-other')).toEqual(['id「20261209-test-bundle」要和檔名「20261209-other」相同']);
  });

  it.each<[string, (b: Record<string, unknown>) => void, string]>([
    ['多一個欄位', (b) => (b.extra = 1), '最上層的欄位'],
    ['format 不是 1', (b) => (b.format = 2), 'format 要是 1'],
    ['label 空白', (b) => (b.label = ' '), 'label 要是'],
    ['made_on 不是日期', (b) => (b.made_on = '12/09'), 'made_on'],
    ['publish 不是布林', (b) => (b.publish = 'true'), 'publish'],
    ['replace_drafts 有前後空白', (b) => (b.replace_drafts = [' 甲夜市']), 'replace_drafts 每一項'],
    ['replace_drafts 不在場地裡', (b) => (b.replace_drafts = ['乙夜市']), '「乙夜市」不在這包的場地裡'],
    ['沒有檔案', (b) => (b.files = []), 'files 要是'],
  ])('%s', (_name, mutate, expected) => {
    const b = good() as unknown as Record<string, unknown>;
    mutate(b);
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain(expected);
  });

  it.each<[string, (f: Record<string, unknown>) => void, string]>([
    ['資料類型不對', (f) => (f.entity_type = 'photos'), 'entity_type 不對'],
    ['檔名太長', (f) => (f.file_name = '字'.repeat(BUNDLE_LIMITS.fileName + 1)), 'file_name'],
    ['來源不是 https', (f) => (f.source = { ...(f.source as object), url: 'http://data.gov.tw/x' }), 'source 不對'],
    ['來源類型不能是未知', (f) => (f.source = { ...(f.source as object), kind: 'unknown' }), 'source 不對'],
    ['來源少欄位', (f) => (f.source = { kind: 'gov_open_data', title: 'x', publisher: 'y' }), 'source 的欄位'],
    ['沒有列', (f) => (f.rows = []), 'rows 要是'],
    ['列號重複', (f) => (f.rows = [...(f.rows as unknown[]), ...(f.rows as unknown[])]), 'row_no 要是不重複的正整數'],
    ['列有不認得的鍵', (f) => (f.rows = [{ ...(f.rows as Record<string, unknown>[])[0], action: 'update' }]), '只能有'],
  ])('檔案：%s', (_name, mutate, expected) => {
    const b = good() as unknown as { files: Record<string, unknown>[] };
    mutate(b.files[0]!);
    expect(checkBundle(b, '20261209-test-bundle').join('\n')).toContain(expected);
  });

  it('不是物件', () => {
    expect(checkBundle([], 'x')).toEqual(['不是 JSON 物件']);
    expect(checkBundle(null, 'x')).toEqual(['不是 JSON 物件']);
  });
});

describe('formatBundle：固定格式', () => {
  it('JSON.parse 回來一模一樣；每一列一行', () => {
    const b = okBundle(buildBundle(spec(), [venueFile([venueLine({ name: '甲夜市' }), venueLine({ name: '乙夜市' })])]));
    const text = formatBundle(b);
    expect(JSON.parse(text)).toEqual(b);
    expect(text.endsWith('}\n')).toBe(true);
    const rowLines = text.split('\n').filter((l) => l.startsWith('        {"row_no"'));
    expect(rowLines).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// repo 裡的寫入包（會被 Supabase Deploy 的 data-apply 寫進正式資料庫）
// ---------------------------------------------------------------------------
const bundleFiles = readdirSync(DATA_DIR)
  .filter((n) => n.endsWith('.json'))
  .sort();

describe('repo 裡的寫入包（supabase/data）', () => {
  it('至少有一份，而且資料夾裡只有寫入包', () => {
    expect(bundleFiles.length).toBeGreaterThan(0);
    expect(readdirSync(DATA_DIR).filter((n) => !n.endsWith('.json'))).toEqual([]);
  });

  it.each(bundleFiles)('%s：結構正確、是固定格式', (name) => {
    const text = readFileSync(join(DATA_DIR, name), 'utf8');
    const value: unknown = JSON.parse(text);
    expect(checkBundle(value, name.replace(/\.json$/, ''))).toEqual([]);
    expect(text).toBe(formatBundle(value as WriteBundle));
  });

  it.each(bundleFiles)('%s：沒有手機號碼（可能是個人電話，CLAUDE.md §8）', (name) => {
    const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
    for (const f of b.files.filter((x) => x.entity_type === 'venues')) {
      for (const r of f.rows) {
        if (r.raw.contact_phone === undefined) continue;
        const p = parseContactPhone(String(r.raw.contact_phone));
        expect(p.kind === 'ok' && !p.phone.mobile ? 'ok' : `第 ${r.row_no} 列`).toBe('ok');
      }
    }
  });

  it('伺服器端腳本用同一組規則（代碼格式、匯入紀錄檔名前綴）', () => {
    const sql = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sql'), 'utf8');
    const sh = readFileSync(join(ROOT, 'scripts/data/apply-bundles.sh'), 'utf8');
    // JS 的 (?:…) 在 POSIX／jq 寫成 (…)、\d 寫成 [0-9]：轉換後要和兩支腳本裡的字串完全相同
    const posix = BUNDLE_ID_RE.source.replace('\\d', '[0-9]').replace('(?:', '(');
    expect(posix).toBe('^20[0-9]{6}-[a-z0-9]+(-[a-z0-9]+)*$');
    expect(sql).toContain(`'${posix}'`);
    expect(sql).toContain(`length(b ->> 'id') > ${BUNDLE_LIMITS.id}`);
    expect(sh).toContain(`test("${posix}")`);
    expect(sql).toContain(`'${BUNDLE_FILE_PREFIX}' || (f ->> 'file_name')`);
  });
});
