import { describe, expect, it, jest } from '@jest/globals';

import { KNOWN_OPEN_DATASETS } from '@/constants/openDataSources';
import { ADMIN_ERROR_MESSAGES, AdminApiError } from '@/lib/adminError';
import {
  IMPORT_APPLY_ROWS,
  IMPORT_BATCH_ROWS,
  IMPORT_SOURCE_KINDS,
  IMPORT_STALLED_MESSAGE,
  ImportFormatError,
  ImportStalledError,
  batchCountsText,
  batchStatusView,
  batchTitle,
  cancelConfirmText,
  cancelResultText,
  checkImportedCount,
  continueImport,
  emptyImportSourceForm,
  entityTypeLabel,
  importFileName,
  importIssuesCsv,
  importOutcome,
  initialImportSourceForm,
  knownImportSource,
  missingVenueHint,
  estimatedVenueHint,
  ESTIMATED_VENUES_LINK_LABEL,
  openDataAttribution,
  importOutcomeSummary,
  importPhase,
  importProgressRatio,
  importProgressText,
  importRunErrorInfo,
  isAlreadyFinishedError,
  isAlreadyUploadedError,
  newImportRun,
  outcomeIssues,
  parseApplyResult,
  parseCancelResult,
  parseImportBatchDetail,
  parseImportBatches,
  parseStartedImport,
  resumeImportRun,
  runCancelConfirmText,
  sourceNeedsPublisher,
  sourceNeedsUrl,
  sourceTitleFromFileName,
  stopImportLabel,
  validateImportSource,
  VENUE_NOT_FOUND_PREFIX,
  type ApplyResult,
  type ImportBatchStatus,
  type ImportBatchSummary,
  type ImportRun,
  type ImportRunnerApi,
  type ImportSourceForm,
} from '@/lib/adminImport';
import { chunkRows } from '@/lib/importCsvShared';

// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const fs = jest.requireActual<{
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string): string[];
}>('node:fs');
const MIGRATIONS = [__dirname, '..', '..', '..', 'supabase/migrations'].join('/');

const BATCH = '11111111-1111-4111-8111-111111111111';
const SOURCE = '22222222-2222-4222-8222-222222222222';
const VENUE = '33333333-3333-4333-8333-333333333333';

// ---------------------------------------------------------------------------
// 資料來源
// ---------------------------------------------------------------------------

describe('validateImportSource', () => {
  const form = (patch: Partial<ImportSourceForm>): ImportSourceForm => ({ ...emptyImportSourceForm(), ...patch });

  it('四種來源都有說明', () => {
    expect(IMPORT_SOURCE_KINDS.map((k) => k.value)).toEqual(['gov_open_data', 'organizer_notice', 'official_site', 'other']);
    for (const k of IMPORT_SOURCE_KINDS) {
      expect(k.label).not.toBe('');
      expect(k.hint).not.toBe('');
    }
  });
  it('空白表單 → 要選來源、填名稱', () => {
    expect(validateImportSource(emptyImportSourceForm())).toEqual({
      ok: false,
      errors: { kind: '請選這份資料是從哪裡來的。', title: '請填資料名稱（例：臺中市公有零售市場一覽表）。' },
    });
  });
  it('政府開放資料要發布機關與網址；官方網站要網址；其他不用', () => {
    expect(sourceNeedsPublisher('gov_open_data')).toBe(true);
    expect(sourceNeedsUrl('gov_open_data')).toBe(true);
    expect(sourceNeedsPublisher('official_site')).toBe(false);
    expect(sourceNeedsUrl('official_site')).toBe(true);
    for (const k of ['organizer_notice', 'other', null] as const) {
      expect(sourceNeedsPublisher(k)).toBe(false);
      expect(sourceNeedsUrl(k)).toBe(false);
    }
    expect(validateImportSource(form({ kind: 'gov_open_data', title: '公有零售市場' }))).toEqual({
      ok: false,
      errors: {
        publisher: '政府開放資料要填發布機關（會寫在場地頁的出處）。',
        url: '政府開放資料與官方網站要附上網址。',
      },
    });
    expect(validateImportSource(form({ kind: 'official_site', title: '市場網站' }))).toEqual({
      ok: false,
      errors: { url: '政府開放資料與官方網站要附上網址。' },
    });
  });
  it('通過：去掉前後空白，空的選填欄位送 null', () => {
    expect(validateImportSource(form({ kind: 'organizer_notice', title: ' 自治會名單 ', publisher: ' ', url: '' }))).toEqual({
      ok: true,
      source: { kind: 'organizer_notice', title: '自治會名單', publisher: null, url: null },
    });
    expect(
      validateImportSource(
        form({
          kind: 'gov_open_data',
          title: '臺中市公有零售市場一覽表',
          publisher: '臺中市政府經濟發展局',
          url: ' https://data.gov.tw/dataset/12345 ',
        }),
      ),
    ).toEqual({
      ok: true,
      source: {
        kind: 'gov_open_data',
        title: '臺中市公有零售市場一覽表',
        publisher: '臺中市政府經濟發展局',
        url: 'https://data.gov.tw/dataset/12345',
      },
    });
  });
  it('名稱最多 200 字、發布單位最多 100 字，都不能有換行', () => {
    expect(validateImportSource(form({ kind: 'other', title: '表'.repeat(200) })).ok).toBe(true);
    expect(validateImportSource(form({ kind: 'other', title: '表'.repeat(201) }))).toEqual({
      ok: false,
      errors: { title: '資料名稱最多 200 個字。' },
    });
    expect(validateImportSource(form({ kind: 'other', title: '名單\n第二版' }))).toEqual({
      ok: false,
      errors: { title: '資料名稱不能有換行。' },
    });
    expect(validateImportSource(form({ kind: 'other', title: '名單', publisher: '局'.repeat(100) })).ok).toBe(true);
    expect(validateImportSource(form({ kind: 'other', title: '名單', publisher: '局'.repeat(101) }))).toEqual({
      ok: false,
      errors: { publisher: '發布單位最多 100 個字。' },
    });
    expect(validateImportSource(form({ kind: 'gov_open_data', title: '名單', publisher: '經發局\t', url: 'https://a.tw' }))).toEqual({
      ok: true,
      source: { kind: 'gov_open_data', title: '名單', publisher: '經發局', url: 'https://a.tw' },
    });
    expect(validateImportSource(form({ kind: 'other', title: '名單', publisher: '經發\n局' }))).toEqual({
      ok: false,
      errors: { publisher: '發布單位不能有換行。' },
    });
  });
  it('網址只收 https://（有填就檢查，不管來源）', () => {
    for (const bad of ['http://data.gov.tw', 'https://a b.tw', 'https://u:p@a.tw']) {
      expect(validateImportSource(form({ kind: 'other', title: '名單', url: bad }))).toEqual({
        ok: false,
        errors: { url: '網址要以 https:// 開頭、不能有空白或帳號密碼（例：https://data.gov.tw/dataset/…）。' },
      });
    }
  });
});

describe('importFileName', () => {
  it('沒有檔名 → null', () => {
    for (const v of [null, undefined, '', '  ', '\n\t']) expect(importFileName(v)).toBeNull();
  });
  it('控制字元換成空白、去掉前後空白', () => {
    expect(importFileName('公有市場.csv')).toBe('公有市場.csv');
    expect(importFileName(' 公有\n市場.csv\r')).toBe('公有 市場.csv');
  });
  it('最多 200 字（emoji 算 1 字，不會切出半個字）', () => {
    expect(importFileName('a'.repeat(250))).toBe('a'.repeat(200));
    expect(importFileName(`${'a'.repeat(199)}🍜b`)).toBe(`${'a'.repeat(199)}🍜`);
  });
});

describe('sourceTitleFromFileName：資料名稱的預設值', () => {
  it('去掉 .csv、.txt（大小寫都可以）', () => {
    expect(sourceTitleFromFileName('公有零售市場一覽表.csv')).toBe('公有零售市場一覽表');
    expect(sourceTitleFromFileName('夜市.CSV')).toBe('夜市');
    expect(sourceTitleFromFileName('名單.txt')).toBe('名單');
    expect(sourceTitleFromFileName('名單.csv.bak')).toBe('名單.csv.bak');
  });
  it('沒有檔名 → 空字串；控制字元換成空白', () => {
    expect(sourceTitleFromFileName(null)).toBe('');
    expect(sourceTitleFromFileName('.csv')).toBe('');
    expect(sourceTitleFromFileName('公有\n市場 .csv')).toBe('公有 市場');
  });
});


describe('核對過的政府開放資料集：資料來源自動填好', () => {
  const awards = KNOWN_OPEN_DATASETS.find((d) => d.title === '臺中市優良市集獲獎名單');

  it('轉檔程式產生的三種檔名都認得（檔名＝資料集名稱）', () => {
    expect(KNOWN_OPEN_DATASETS.map((d) => knownImportSource(`${d.title}.csv`))).toEqual(KNOWN_OPEN_DATASETS);
    expect(awards).toBeDefined();
  });
  it('臺／台、全形、空白、大寫副檔名、複本編號（iPhone 的「 2」、電腦的「(1)」「-1」）都算同一個資料集', () => {
    for (const name of [
      '台中市優良市集獲獎名單.csv',
      '臺中市優良市集獲獎名單 .CSV',
      '臺中市　優良市集獲獎名單.csv',
      '臺中市優良市集獲獎名單 2.csv',
      '臺中市優良市集獲獎名單(1).csv',
      '臺中市優良市集獲獎名單（２）.csv',
      '臺中市優良市集獲獎名單-1.csv',
      '臺中市優良市集獲獎名單.txt',
    ]) {
      expect(knownImportSource(name)).toBe(awards);
    }
  });
  it('名稱多了別的字、只有一部分、複本編號太長、別的副檔名、沒有檔名 → 不是（照原本的方式自己選、填）', () => {
    for (const name of [
      '臺中市優良市集獲獎名單備份.csv',
      '臺中市優良市集獲獎名單 2 修改.csv',
      '優良市集獲獎名單.csv',
      '臺中市優良市集獲獎名單1234.csv',
      '臺中市優良市集獲獎名單.xlsx',
      '公有零售市場一覽表.csv',
      '.csv',
      '',
      null,
      undefined,
    ]) {
      expect(knownImportSource(name)).toBeNull();
    }
  });
  it('認得的檔案：類型、正式名稱、發布機關、網址都填好，而且一定通過檢查（和伺服器相同的規則）', () => {
    for (const d of KNOWN_OPEN_DATASETS) {
      const form = initialImportSourceForm(`${d.title} 2.csv`);
      expect(form).toEqual({ kind: 'gov_open_data', title: d.title, publisher: d.publisher, url: d.url });
      expect(validateImportSource(form)).toEqual({
        ok: true,
        source: { kind: 'gov_open_data', title: d.title, publisher: d.publisher, url: d.url },
      });
    }
  });
  it('資料集頁都在 data.gov.tw（https）；名稱不重複', () => {
    for (const d of KNOWN_OPEN_DATASETS) expect(d.url).toMatch(/^https:\/\/data\.gov\.tw\/dataset\/\d+$/);
    expect(new Set(KNOWN_OPEN_DATASETS.map((d) => d.title)).size).toBe(KNOWN_OPEN_DATASETS.length);
  });
  it('其他檔案：和原本一樣只帶資料名稱（檔名），類型讓管理員選', () => {
    expect(initialImportSourceForm('自己整理的夜市.csv')).toEqual({ ...emptyImportSourceForm(), title: '自己整理的夜市' });
    expect(initialImportSourceForm(null)).toEqual(emptyImportSourceForm());
  });
  it('出處文字和伺服器 admin_start_import 組的相同（場地頁公開的那一句）', () => {
    expect(openDataAttribution('臺中市政府經濟發展局', '臺中市優良市集獲獎名單')).toBe(
      '臺中市政府經濟發展局「臺中市優良市集獲獎名單」，依政府資料開放授權條款第1版提供',
    );
    const sql = fs.readFileSync(`${MIGRATIONS}/20261203000014_admin_import_app.sql`, 'utf8');
    expect(sql).toContain("pg_catalog.format('%s「%s」，依政府資料開放授權條款第1版提供', v_publisher, v_title)");
  });
});

// ---------------------------------------------------------------------------
// 伺服器回傳
// ---------------------------------------------------------------------------

const startedRaw = { batch_id: BATCH, source_id: SOURCE, entity_type: 'venues', file_name: '公有市場.csv', status: 'uploaded' };

const summaryRaw = {
  id: BATCH,
  entity_type: 'venues',
  file_name: '公有市場.csv',
  status: 'applying',
  source_title: '臺中市公有零售市場一覽表',
  total_rows: 200,
  applied_rows: 180,
  skipped_rows: 5,
  error_rows: 10,
  pending_rows: 5,
  created_at: '2026-12-03T13:38:00Z',
  updated_at: '2026-12-03T13:40:00Z',
};

const summary: ImportBatchSummary = {
  id: BATCH,
  entityType: 'venues',
  fileName: '公有市場.csv',
  status: 'applying',
  sourceTitle: '臺中市公有零售市場一覽表',
  totalRows: 200,
  appliedRows: 180,
  skippedRows: 5,
  errorRows: 10,
  pendingRows: 5,
  createdAt: '2026-12-03T13:38:00Z',
  updatedAt: '2026-12-03T13:40:00Z',
};

const DUP_150 = '疑似重複：150 公尺內已有同名場地（代碼 a1b2c3），沒有新增；是同一個地方的話不用處理，要改資料請到那個場地的管理頁';
const DUP_AREA = '疑似重複：同一區已有同名場地（代碼 a1b2c3），沒有新增；是同一個地方的話不用處理，不是的話請改名再匯入這一列';

const detailRaw = {
  id: BATCH,
  entity_type: 'venues',
  file_name: '公有市場.csv',
  source_id: SOURCE,
  status: 'applied',
  total_rows: 10,
  applied_rows: 7,
  error_rows: 3,
  pending_rows: 0,
  created_at: '2026-12-03T13:38:00Z',
  updated_at: '2026-12-03T13:40:00Z',
  errors: [
    { row_no: 3, action: 'skip', match_venue_id: VENUE, error: DUP_150 },
    { row_no: 4, action: 'insert', match_venue_id: null, error: '座標不在臺中市' },
    { row_no: 9, action: 'skip', match_venue_id: VENUE, error: DUP_AREA },
  ],
};

describe('解析伺服器回傳', () => {
  it('parseStartedImport', () => {
    expect(parseStartedImport(startedRaw)).toEqual({ batchId: BATCH, sourceId: SOURCE, fileName: '公有市場.csv' });
    expect(parseStartedImport({ ...startedRaw, file_name: null }).fileName).toBeNull();
    const bad: unknown[] = [
      null,
      [],
      'x',
      { ...startedRaw, batch_id: 'nope' },
      { ...startedRaw, source_id: undefined },
      { ...startedRaw, file_name: 3 },
      { ...startedRaw, status: 'applying' },
    ];
    for (const b of bad) expect(() => parseStartedImport(b)).toThrow(ImportFormatError);
  });
  it('parseImportBatches', () => {
    expect(parseImportBatches([])).toEqual([]);
    expect(parseImportBatches([summaryRaw, { ...summaryRaw, file_name: null, source_title: null, status: 'failed' }])).toEqual([
      summary,
      { ...summary, fileName: null, sourceTitle: null, status: 'failed' },
    ]);
    const bad: unknown[] = [
      null,
      { ...summaryRaw },
      [null],
      [{ ...summaryRaw, id: 'x' }],
      [{ ...summaryRaw, entity_type: 'vendors' }],
      [{ ...summaryRaw, status: 'done' }],
      [{ ...summaryRaw, total_rows: -1 }],
      [{ ...summaryRaw, applied_rows: 1.5 }],
      [{ ...summaryRaw, skipped_rows: '5' }],
      [{ ...summaryRaw, error_rows: null }],
      [{ ...summaryRaw, pending_rows: undefined }],
      [{ ...summaryRaw, updated_at: 0 }],
      [{ ...summaryRaw, source_title: 3 }],
      [{ ...summaryRaw, created_at: null }],
    ];
    for (const b of bad) expect(() => parseImportBatches(b)).toThrow(ImportFormatError);
  });
  it('parseApplyResult', () => {
    expect(parseApplyResult({ processed: 200, applied: 190, errors: 10, remaining: 250, batch_status: 'applying' })).toEqual({
      processed: 200,
      applied: 190,
      errors: 10,
      remaining: 250,
      batchStatus: 'applying',
    });
    for (const b of [null, {}, { processed: 1, applied: 1, errors: 0, remaining: -1, batch_status: 'applying' }]) {
      expect(() => parseApplyResult(b)).toThrow(ImportFormatError);
    }
    expect(() => parseApplyResult({ processed: 1, applied: 1, errors: 0, remaining: 0, batch_status: 'x' })).toThrow(
      '匯入的回傳格式不對',
    );
  });
  it('parseCancelResult：刪掉（沒有狀態）或停止（完成／沒有新增）', () => {
    expect(parseCancelResult({ batch_id: BATCH, result: 'deleted', skipped_rows: 0, batch_status: null })).toEqual({
      batchId: BATCH,
      result: 'deleted',
      skippedRows: 0,
      batchStatus: null,
    });
    for (const s of ['applied', 'failed'] as const) {
      expect(parseCancelResult({ batch_id: BATCH, result: 'stopped', skipped_rows: 80, batch_status: s })).toEqual({
        batchId: BATCH,
        result: 'stopped',
        skippedRows: 80,
        batchStatus: s,
      });
    }
    const bad: unknown[] = [
      { batch_id: BATCH, result: 'deleted', skipped_rows: 0, batch_status: 'applied' },
      { batch_id: BATCH, result: 'stopped', skipped_rows: 0, batch_status: null },
      { batch_id: BATCH, result: 'stopped', skipped_rows: 0, batch_status: 'applying' },
      { batch_id: 'x', result: 'deleted', skipped_rows: 0, batch_status: null },
      { batch_id: BATCH, result: 'deleted', skipped_rows: -1, batch_status: null },
      null,
    ];
    for (const b of bad) expect(() => parseCancelResult(b)).toThrow(ImportFormatError);
  });
  it('parseImportBatchDetail', () => {
    expect(parseImportBatchDetail(detailRaw)).toEqual({
      id: BATCH,
      entityType: 'venues',
      status: 'applied',
      totalRows: 10,
      appliedRows: 7,
      errorRows: 3,
      pendingRows: 0,
      errors: [
        { rowNo: 3, matchVenueId: VENUE, error: DUP_150 },
        { rowNo: 4, matchVenueId: null, error: '座標不在臺中市' },
        { rowNo: 9, matchVenueId: VENUE, error: DUP_AREA },
      ],
    });
    const badError = (patch: Record<string, unknown>) => ({ ...detailRaw, errors: [{ ...detailRaw.errors[0], ...patch }] });
    const bad: unknown[] = [
      null,
      { ...detailRaw, errors: null },
      { ...detailRaw, status: 'x' },
      { ...detailRaw, entity_type: 'vendors' },
      { ...detailRaw, entity_type: undefined },
      { ...detailRaw, pending_rows: undefined },
      badError({ row_no: 0 }),
      badError({ row_no: 1.5 }),
      badError({ row_no: '3' }),
      badError({ match_venue_id: 'abc' }),
      badError({ match_venue_id: undefined }),
      badError({ error: null }),
      { ...detailRaw, errors: [null] },
    ];
    for (const b of bad) expect(() => parseImportBatchDetail(b)).toThrow(ImportFormatError);
  });
  it('entityTypeLabel', () => {
    expect(entityTypeLabel('venues')).toBe('場地');
    expect(entityTypeLabel('venue_sessions')).toBe('營業時段');
    expect(entityTypeLabel('stall_fee_plans')).toBe('攤位費');
  });
});

// ---------------------------------------------------------------------------
// 上傳與套用
// ---------------------------------------------------------------------------

interface Row {
  row_no: number;
}

const rowsOf = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ row_no: i + 2 }));
const networkError = () => new TypeError('Network request failed');
const pgError = (code: string) => new AdminApiError('伺服器錯誤', 400, code, null);

type FailMode = 'before' | 'after';

/**
 * 照伺服器規則的假 API（migration 20261203000014）：
 * - 上傳：一批是一個交易；列號已經存在 → 23505，整批不寫入；開始套用之後不能再上傳 → PT409
 * - 套用：每次最多處理 maxRows 列還沒處理的列（記在 maxRowsSeen）；全部處理完 → applied（一列都沒新增且有錯 → failed）；
 *   結束後再套用 → PT409
 * - failImport／failApply：第幾次呼叫（1 起算）網路斷掉；before＝請求沒送到，after＝已經寫入、回應在半路斷掉
 */
class FakeServer implements ImportRunnerApi<Row> {
  rows = new Map<number, 'pending' | 'applied' | 'error'>();
  status: ImportBatchStatus = 'uploaded';
  calls: string[] = [];
  failImport = new Map<number, FailMode>();
  failApply = new Map<number, FailMode>();
  errorRowNos = new Set<number>();
  maxRowsSeen: number[] = [];
  private importCount = 0;
  private applyCount = 0;

  async importRows(batchId: string, rows: readonly Row[]): Promise<void> {
    expect(batchId).toBe(BATCH);
    expect(rows.length).toBeLessThanOrEqual(200);
    this.importCount += 1;
    this.calls.push(`import ${rows[0].row_no}-${rows[rows.length - 1].row_no}`);
    const mode = this.failImport.get(this.importCount);
    if (mode === 'before') throw networkError();
    if (this.status !== 'uploaded') throw pgError('PT409');
    if (rows.some((r) => this.rows.has(r.row_no))) throw pgError('23505');
    for (const r of rows) this.rows.set(r.row_no, 'pending');
    if (mode === 'after') throw networkError();
  }

  async applyBatch(batchId: string, maxRows: number): Promise<ApplyResult> {
    expect(batchId).toBe(BATCH);
    this.maxRowsSeen.push(maxRows);
    this.applyCount += 1;
    this.calls.push('apply');
    const mode = this.failApply.get(this.applyCount);
    if (mode === 'before') throw networkError();
    if (this.status === 'applied' || this.status === 'failed') throw pgError('PT409');
    const batch = [...this.rows]
      .filter(([, s]) => s === 'pending')
      .map(([n]) => n)
      .sort((a, b) => a - b)
      .slice(0, Math.min(maxRows, IMPORT_APPLY_ROWS));
    let applied = 0;
    let errors = 0;
    for (const n of batch) {
      if (this.errorRowNos.has(n)) {
        this.rows.set(n, 'error');
        errors += 1;
      } else {
        this.rows.set(n, 'applied');
        applied += 1;
      }
    }
    const states = [...this.rows.values()];
    const remaining = states.filter((s) => s === 'pending').length;
    if (remaining > 0) this.status = 'applying';
    else this.status = !states.includes('applied') && states.includes('error') ? 'failed' : 'applied';
    const res: ApplyResult = { processed: batch.length, applied, errors, remaining, batchStatus: this.status };
    if (mode === 'after') throw networkError();
    return res;
  }

  count(state: 'pending' | 'applied' | 'error'): number {
    return [...this.rows.values()].filter((s) => s === state).length;
  }
}

/** 跑一次匯入，記下每一次 onUpdate（斷線時畫面保留的是最後一次） */
async function runOnce(run: ImportRun<Row>, api: ImportRunnerApi<Row>) {
  const updates: ImportRun<Row>[] = [];
  let error: unknown = null;
  let result: ImportRun<Row> | null = null;
  try {
    result = await continueImport(run, api, (r) => updates.push(r));
  } catch (e) {
    error = e;
  }
  return { updates, error, result, last: updates.length > 0 ? updates[updates.length - 1] : run };
}

const run450 = () => newImportRun(BATCH, 'venues', chunkRows(rowsOf(450)));

describe('continueImport', () => {
  it('正常：450 列分 3 批上傳、3 次套用；每一步都回報進度', async () => {
    const server = new FakeServer();
    const { updates, error, result } = await runOnce(run450(), server);
    expect(error).toBeNull();
    expect(result).toMatchObject({
      finished: true,
      remainingRows: 0,
      uploadedChunks: 3,
      totalRows: 450,
      appliedRows: 450,
      errorRows: 0,
    });
    expect(server.calls).toEqual(['import 2-201', 'import 202-401', 'import 402-451', 'apply', 'apply', 'apply']);
    expect(updates.map((u) => [u.uploadedChunks, u.remainingRows, u.finished])).toEqual([
      [1, 450, false],
      [2, 450, false],
      [3, 450, false],
      [3, 250, false],
      [3, 50, false],
      [3, 0, true],
    ]);
    expect(server.status).toBe('applied');
    expect(server.count('applied')).toBe(450);
    expect(server.maxRowsSeen).toEqual([200, 200, 200]);
  });

  it('攤位費：一次上傳、套用 50 個方案（每個方案好幾個費用項目，單次請求不要太久）；卡住的預算也照 50 算', async () => {
    const server = new FakeServer();
    const fees = () => newImportRun(BATCH, 'stall_fee_plans', chunkRows(rowsOf(120), IMPORT_BATCH_ROWS.stall_fee_plans));
    const { error, result } = await runOnce(fees(), server);
    expect(error).toBeNull();
    expect(result).toMatchObject({ entityType: 'stall_fee_plans', finished: true, appliedRows: 120 });
    expect(server.calls).toEqual(['import 2-51', 'import 52-101', 'import 102-121', 'apply', 'apply', 'apply']);
    expect(server.maxRowsSeen).toEqual([50, 50, 50]);

    let calls = 0;
    const slow: ImportRunnerApi<Row> = {
      importRows: () => Promise.resolve(),
      applyBatch: () => {
        calls += 1;
        return Promise.resolve({ processed: 1, applied: 1, errors: 0, remaining: 100, batchStatus: 'applying' });
      },
    };
    const stuck = await runOnce(fees(), slow);
    expect(stuck.error).toBeInstanceOf(ImportStalledError);
    expect(calls).toBe(Math.ceil(120 / 50) + 5);
  });

  it('上傳時斷線（請求沒送到）：從斷掉的那一批接著傳', async () => {
    const server = new FakeServer();
    server.failImport.set(2, 'before');
    const first = await runOnce(run450(), server);
    expect(first.error).toBeInstanceOf(TypeError);
    expect(first.last.uploadedChunks).toBe(1);
    const second = await runOnce(first.last, server);
    expect(second.error).toBeNull();
    expect(second.result?.finished).toBe(true);
    expect(server.calls).toEqual(['import 2-201', 'import 202-401', 'import 202-401', 'import 402-451', 'apply', 'apply', 'apply']);
    expect(server.count('applied')).toBe(450);
  });

  it('上傳時回應斷掉（其實已經寫入）：重送遇到列號重複就跳下一批，不會寫兩次', async () => {
    const server = new FakeServer();
    server.failImport.set(2, 'after');
    const first = await runOnce(run450(), server);
    expect(first.error).toBeInstanceOf(TypeError);
    expect(first.last.uploadedChunks).toBe(1);
    const second = await runOnce(first.last, server);
    expect(second.error).toBeNull();
    expect(second.updates[0]).toMatchObject({ uploadedChunks: 2 });
    expect(server.count('applied')).toBe(450);
    expect(server.rows.size).toBe(450);
  });

  it('套用時回應斷掉（其實已經處理）：進度照伺服器說的剩餘列數，不會少算或重算', async () => {
    const server = new FakeServer();
    server.failApply.set(2, 'after');
    const first = await runOnce(run450(), server);
    expect(first.error).toBeInstanceOf(TypeError);
    expect(first.last).toMatchObject({ uploadedChunks: 3, remainingRows: 250, finished: false });
    const second = await runOnce(first.last, server);
    expect(second.error).toBeNull();
    // 伺服器其實已經處理到剩 50 列：這次一呼叫就是剩 0
    expect(second.updates.map((u) => u.remainingRows)).toEqual([0]);
    expect(server.calls.filter((c) => c === 'apply')).toHaveLength(3);
    expect(server.count('applied')).toBe(450);
  });

  it('最後一次套用的回應斷掉（其實已經完成）：再按一次遇到「已經結束」就算完成', async () => {
    const server = new FakeServer();
    server.failApply.set(3, 'after');
    const first = await runOnce(run450(), server);
    expect(first.error).toBeInstanceOf(TypeError);
    expect(first.last).toMatchObject({ remainingRows: 50, finished: false });
    const second = await runOnce(first.last, server);
    expect(second.error).toBeNull();
    expect(second.result).toMatchObject({ remainingRows: 0, finished: true });
    expect(second.updates).toHaveLength(1);
  });

  it('每一列都有問題：伺服器說 failed 也算處理完', async () => {
    const server = new FakeServer();
    for (const r of rowsOf(30)) server.errorRowNos.add(r.row_no);
    const { error, result } = await runOnce(newImportRun(BATCH, 'venues', chunkRows(rowsOf(30))), server);
    expect(error).toBeNull();
    expect(result).toMatchObject({ finished: true, remainingRows: 0, appliedRows: 0, errorRows: 30 });
    expect(server.status).toBe('failed');
  });

  it('其他錯誤（沒有權限、上傳時批次已經在套用、套用時列號重複）照樣丟出，不當成成功', async () => {
    const denied: ImportRunnerApi<Row> = {
      importRows: () => Promise.reject(pgError('42501')),
      applyBatch: () => Promise.reject(new Error('不該呼叫')),
    };
    expect((await runOnce(run450(), denied)).error).toMatchObject({ code: '42501' });

    const server = new FakeServer();
    server.status = 'applying';
    const busy = await runOnce(run450(), server);
    expect(busy.error).toMatchObject({ code: 'PT409' });
    expect(busy.updates).toEqual([]);

    const weird: ImportRunnerApi<Row> = {
      importRows: () => Promise.resolve(),
      applyBatch: () => Promise.reject(pgError('23505')),
    };
    const w = await runOnce(newImportRun(BATCH, 'venues', chunkRows(rowsOf(10))), weird);
    expect(w.error).toMatchObject({ code: '23505' });
    expect(w.last).toMatchObject({ uploadedChunks: 1, finished: false });
  });

  it('伺服器說還有列卻一列都沒處理 → 馬上停下來報錯（不再重送）', async () => {
    let calls = 0;
    const stuck: ImportRunnerApi<Row> = {
      importRows: () => Promise.resolve(),
      applyBatch: () => {
        calls += 1;
        return Promise.resolve({ processed: 0, applied: 0, errors: 0, remaining: 10, batchStatus: 'applying' });
      },
    };
    const r = await runOnce(newImportRun(BATCH, 'venues', chunkRows(rowsOf(10))), stuck);
    expect(r.error).toBeInstanceOf(ImportStalledError);
    expect(calls).toBe(1);
    expect(r.last).toMatchObject({ remainingRows: 10, finished: false });
  });

  it('伺服器說批次已經結束（例：在另一支手機按了停止）→ 照伺服器的狀態算完成，不再呼叫', async () => {
    for (const batchStatus of ['applied', 'failed'] as const) {
      let calls = 0;
      const stopped: ImportRunnerApi<Row> = {
        importRows: () => Promise.resolve(),
        applyBatch: () => {
          calls += 1;
          return Promise.resolve({ processed: 3, applied: 3, errors: 0, remaining: 7, batchStatus });
        },
      };
      const r = await runOnce(newImportRun(BATCH, 'venues', chunkRows(rowsOf(10))), stopped);
      expect(r.error).toBeNull();
      expect(r.result).toMatchObject({ finished: true, remainingRows: 7 });
      expect(calls).toBe(1);
    }
  });

  it('每次只處理一點點 → 超過（剩餘列數 ÷ 每次列數）＋5 次就停下來報錯', async () => {
    let remaining = 300;
    let calls = 0;
    const slow: ImportRunnerApi<Row> = {
      importRows: () => Promise.resolve(),
      applyBatch: () => {
        calls += 1;
        remaining -= 1;
        return Promise.resolve({ processed: 1, applied: 1, errors: 0, remaining, batchStatus: 'applying' });
      },
    };
    const r = await runOnce(newImportRun(BATCH, 'venues', chunkRows(rowsOf(300))), slow);
    expect(r.error).toBeInstanceOf(ImportStalledError);
    expect(calls).toBe(Math.ceil(300 / IMPORT_BATCH_ROWS.venues) + 5);
  });

  it('已經完成的 run 不再呼叫伺服器', async () => {
    const never: ImportRunnerApi<Row> = {
      importRows: () => Promise.reject(new Error('不該呼叫')),
      applyBatch: () => Promise.reject(new Error('不該呼叫')),
    };
    const done = { ...run450(), uploadedChunks: 3, remainingRows: 0, finished: true };
    const r = await runOnce(done, never);
    expect(r.error).toBeNull();
    expect(r.result).toBe(done);
    expect(r.updates).toEqual([]);
  });

  it('從「最近的匯入」繼續：上傳已經完成，只套用剩下的列', async () => {
    const run = resumeImportRun<Row>({ ...summary, status: 'applying', totalRows: 450, appliedRows: 330, pendingRows: 120 });
    expect(run).toEqual({
      batchId: BATCH,
      entityType: 'venues',
      chunks: [],
      uploadedChunks: 0,
      totalRows: 450,
      remainingRows: 120,
      appliedRows: 330,
      errorRows: summary.errorRows,
      finished: false,
    });
    expect(importPhase(run)).toBe('apply');
    const calls: string[] = [];
    const api: ImportRunnerApi<Row> = {
      importRows: () => Promise.reject(new Error('不該上傳')),
      applyBatch: () => {
        calls.push('apply');
        return Promise.resolve({ processed: 120, applied: 118, errors: 2, remaining: 0, batchStatus: 'applied' });
      },
    };
    const r = await runOnce(run, api);
    expect(r.error).toBeNull();
    expect(r.result).toMatchObject({ finished: true, remainingRows: 0, appliedRows: 330 + 118, errorRows: summary.errorRows + 2 });
    expect(calls).toEqual(['apply']);
    expect(resumeImportRun({ ...summary, status: 'applied' }).finished).toBe(true);
    expect(resumeImportRun({ ...summary, status: 'failed' }).finished).toBe(true);
  });

  it('上傳回傳的列數要等於送出的列數（一批是一個交易）', () => {
    expect(() => checkImportedCount(200, 200)).not.toThrow();
    expect(() => checkImportedCount(199, 200)).toThrow(ImportFormatError);
    expect(() => checkImportedCount('200', 200)).toThrow('上傳匯入資料的回傳格式不對');
    expect(() => checkImportedCount(null, 0)).toThrow(ImportFormatError);
  });

  it('中斷時的說明：伺服器卡住另外說明，網路斷線請按「繼續匯入」，我們自己的錯誤照伺服器的說法', () => {
    expect(importRunErrorInfo(new ImportStalledError())).toEqual({ message: IMPORT_STALLED_MESSAGE, signOut: false });
    expect(importRunErrorInfo(networkError())).toEqual({ message: ADMIN_ERROR_MESSAGES.networkImport, signOut: false });
    expect(importRunErrorInfo(new AdminApiError('x', 0, null, null))).toEqual({
      message: ADMIN_ERROR_MESSAGES.networkImport,
      signOut: false,
    });
    const own = new AdminApiError('x', 409, 'PT409', '批次狀態為 applied，不能再加入資料列');
    expect(importRunErrorInfo(own)).toEqual({ message: '批次狀態為 applied，不能再加入資料列', signOut: false });
    expect(importRunErrorInfo(new AdminApiError('x', 403, '42501', null)).signOut).toBe(true);
  });

  it('只把 AdminApiError 的 23505／PT409 當成「其實已經做過」', () => {
    expect(isAlreadyUploadedError(pgError('23505'))).toBe(true);
    expect(isAlreadyUploadedError(pgError('PT409'))).toBe(false);
    expect(isAlreadyFinishedError(pgError('PT409'))).toBe(true);
    expect(isAlreadyFinishedError(pgError('23505'))).toBe(false);
    const lookalike = Object.assign(new Error('x'), { code: '23505' });
    expect(isAlreadyUploadedError(lookalike)).toBe(false);
    expect(isAlreadyFinishedError(Object.assign(new Error('x'), { code: 'PT409' }))).toBe(false);
    expect(isAlreadyUploadedError(null)).toBe(false);
  });
});

describe('進度', () => {
  const run = run450();
  it('上傳中', () => {
    expect(importPhase(run)).toBe('upload');
    expect(importProgressText(run)).toBe('已上傳 0／450 列');
    expect(importProgressRatio(run)).toBe(0);
    const two = { ...run, uploadedChunks: 2 };
    expect(importProgressText(two)).toBe('已上傳 400／450 列');
    expect(importProgressRatio(two)).toBeCloseTo((2 / 3) * 0.2);
  });
  it('套用中（上傳算前 20%、套用算後 80%）', () => {
    const applying = { ...run, uploadedChunks: 3, remainingRows: 50, appliedRows: 390, errorRows: 10 };
    expect(importPhase(applying)).toBe('apply');
    expect(importProgressText(applying)).toBe('已處理 400／450 列（新增 390、疑似重複或有問題 10）');
    expect(importProgressRatio(applying)).toBeCloseTo(0.2 + 0.8 * (400 / 450));
    expect(importProgressRatio({ ...run, uploadedChunks: 3 })).toBeCloseTo(0.2);
  });
  it('完成；1,000 列有千分位', () => {
    const done = { ...run, uploadedChunks: 3, remainingRows: 0, finished: true };
    expect(importPhase(done)).toBe('done');
    expect(importProgressText(done)).toBe('450 列都處理好了');
    expect(importProgressRatio(done)).toBe(1);
    const big = newImportRun(BATCH, 'venues', chunkRows(rowsOf(1000)));
    expect(importProgressText(big)).toBe('已上傳 0／1,000 列');
    expect(importProgressRatio(newImportRun(BATCH, 'venues', []))).toBe(1);
  });
  it('從「最近的匯入」繼續時沒有上傳階段', () => {
    const resumed = resumeImportRun<Row>({
      ...summary,
      totalRows: 2000,
      appliedRows: 1400,
      errorRows: 100,
      skippedRows: 0,
      pendingRows: 500,
    });
    expect(importProgressText(resumed)).toBe('已處理 1,500／2,000 列（新增 1,400、疑似重複或有問題 100）');
    expect(importProgressRatio(resumed)).toBeCloseTo(0.2 + 0.8 * (1500 / 2000));
  });
});

// ---------------------------------------------------------------------------
// 結果
// ---------------------------------------------------------------------------

describe('匯入結果', () => {
  const detail = parseImportBatchDetail(detailRaw);
  const names = new Map([
    [3, '第二市場'],
    [4, '忠孝夜市'],
    [9, '=第三市場'],
  ]);
  const blocked = [{ rowNo: 6, name: '東京', message: '座標不在臺灣' }];

  it('疑似重複（有既有場地）與其他錯誤分開；名稱用上傳時的對照', () => {
    expect(importOutcome(detail, names, blocked)).toEqual({
      entityType: 'venues',
      added: 7,
      duplicates: [
        { rowNo: 3, name: '第二市場', message: DUP_150, matchVenueId: VENUE },
        { rowNo: 9, name: '=第三市場', message: DUP_AREA, matchVenueId: VENUE },
      ],
      failed: [{ rowNo: 4, name: '忠孝夜市', message: '座標不在臺中市' }],
      blockedBefore: blocked,
      moreErrors: 0,
      stopped: 0,
      pending: 0,
    });
  });
  it('停止匯入的列（總列數減掉新增、有問題、還沒處理）與還沒處理的列也要講出來', () => {
    const stopped = importOutcome({ ...detail, totalRows: 15 }, names, []);
    expect(stopped).toMatchObject({ stopped: 5, pending: 0 });
    expect(importOutcomeSummary(stopped)).toBe(
      '新增 7 個場地（都是草稿，確認後再發佈）；2 列疑似重複、1 列有問題、5 列因為停止匯入沒有匯入',
    );
    const unfinished = importOutcome({ ...detail, totalRows: 12, pendingRows: 2 }, names, []);
    expect(unfinished).toMatchObject({ stopped: 0, pending: 2 });
    expect(importOutcomeSummary(unfinished)).toBe(
      '新增 7 個場地（都是草稿，確認後再發佈）；2 列疑似重複、1 列有問題沒有匯入；還有 2 列沒處理完，請到「最近的匯入」繼續',
    );
  });
  it('從「最近的匯入」打開（沒有檔案）：名稱是空的；錯誤超過 500 筆時記下沒列出的數量', () => {
    const o = importOutcome({ ...detail, errorRows: 510 }, new Map(), []);
    expect(o.duplicates.map((d) => d.name)).toEqual(['', '']);
    expect(o.moreErrors).toBe(507);
  });
  it('「疑似重複」開頭但沒有既有場地 → 算其他錯誤', () => {
    const o = importOutcome({ ...detail, errors: [{ rowNo: 3, matchVenueId: null, error: DUP_150 }] }, names, []);
    expect(o.duplicates).toEqual([]);
    expect(o.failed).toEqual([{ rowNo: 3, name: '第二市場', message: DUP_150 }]);
  });
  it('一句話的結果', () => {
    const o = importOutcome(detail, names, blocked);
    expect(importOutcomeSummary(o)).toBe('新增 7 個場地（都是草稿，確認後再發佈）；2 列疑似重複、2 列有問題沒有匯入');
    expect(importOutcomeSummary({ ...o, added: 1000, duplicates: [], failed: [], blockedBefore: [] })).toBe(
      '新增 1,000 個場地（都是草稿，確認後再發佈）',
    );
    expect(importOutcomeSummary({ ...o, added: 0, duplicates: [], moreErrors: 5 })).toBe('沒有新增任何場地；7 列有問題沒有匯入');
  });
  it('沒匯入的列依列號排好（畫面清單與分享共用）', () => {
    expect(outcomeIssues(importOutcome(detail, names, blocked))).toEqual([
      { rowNo: 3, name: '第二市場', message: DUP_150 },
      { rowNo: 4, name: '忠孝夜市', message: '座標不在臺中市' },
      { rowNo: 6, name: '東京', message: '座標不在臺灣' },
      { rowNo: 9, name: '=第三市場', message: DUP_AREA },
    ]);
  });
  it('分享的 CSV：標題列、防公式注入、逗號加引號', () => {
    expect(
      importIssuesCsv([
        { rowNo: 4, name: '忠孝夜市', message: '座標不在臺中市' },
        { rowNo: 9, name: '=第三市場', message: '疑似重複：同名, 要改名' },
      ]),
    ).toBe("列號,名稱,原因\r\n4,忠孝夜市,座標不在臺中市\r\n9,'=第三市場,\"疑似重複：同名, 要改名\"\r\n");
  });
  it('攤位費：伺服器只知道方案的第一列 → 補上整個方案的列號（畫面、分享檔寫「2–4」）', () => {
    const fees = {
      ...detail,
      entityType: 'stall_fee_plans' as const,
      errors: [
        { rowNo: 2, matchVenueId: VENUE, error: '已經有「一般攤位」的現行方案' },
        { rowNo: 5, matchVenueId: null, error: '找不到代碼 zzz 的場地' },
        { rowNo: 6, matchVenueId: null, error: '同名的場地不只一個' },
      ],
    };
    const rowNos = new Map([
      [2, [2, 3, 4]],
      [6, [6, 8]],
    ]);
    const blockedFee = [{ rowNo: 9, rowNos: [9, 10], name: '逢甲夜市・固定攤', message: '請至少填一個費用項目（例：攤位租金）' }];
    const o = importOutcome(fees, new Map([[2, '逢甲夜市・一般攤位']]), blockedFee, rowNos);
    expect(o.duplicates).toEqual([
      { rowNo: 2, rowNos: [2, 3, 4], name: '逢甲夜市・一般攤位', message: '已經有「一般攤位」的現行方案', matchVenueId: VENUE },
    ]);
    expect(o.failed).toEqual([
      { rowNo: 5, name: '', message: '找不到代碼 zzz 的場地' },
      { rowNo: 6, rowNos: [6, 8], name: '', message: '同名的場地不只一個' },
    ]);
    const issues = outcomeIssues(o);
    expect(issues.map((i) => [i.rowNo, i.rowNos])).toEqual([
      [2, [2, 3, 4]],
      [5, undefined],
      [6, [6, 8]],
      [9, [9, 10]],
    ]);
    expect(importIssuesCsv(issues).split('\r\n').map((l) => l.split(',')[0])).toEqual(['列號', '2–4', '5', '6、8', '9–10', '']);
    // 沒有列號表（場地、時段，或從「最近的匯入」打開）：照伺服器的列號
    expect(importOutcome(fees, new Map(), []).failed.map((i) => i.rowNos)).toEqual([undefined, undefined]);
  });
});

// ---------------------------------------------------------------------------
// 最近的匯入
// ---------------------------------------------------------------------------

describe('estimatedVenueHint：新增的場地裡有估計的位置 → 說確認之前不能發佈、去哪裡確認', () => {
  const base = parseImportBatchDetail(detailRaw);
  // detailRaw：10 列、新增 7 列；第 3、9 列疑似重複，第 4 列有問題
  const outcome = (patch: Partial<typeof base> = {}) => importOutcome({ ...base, ...patch }, new Map(), []);
  const TAIL =
    '標了「位置要確認」，確認之前不能發佈：按「看位置要確認的場地」一個一個打開，在「位置」用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」。';

  it('數字扣掉伺服器記下錯誤的列（疑似重複、有問題）', () => {
    expect(estimatedVenueHint(outcome(), new Set([2, 3, 4, 5]))).toBe(`新增的場地裡有 2 個位置是估計的，${TAIL}`);
    expect(TAIL).toContain(`「${ESTIMATED_VENUES_LINK_LABEL}」`);
  });

  it('還沒處理完、按了停止、錯誤沒有全部列出：算不準，不寫數字', () => {
    expect(estimatedVenueHint(outcome({ pendingRows: 2, appliedRows: 5 }), new Set([2]))).toBe(
      `新增的場地裡有些位置是估計的，${TAIL}`,
    );
    expect(estimatedVenueHint(outcome({ appliedRows: 6 }), new Set([2]))).toMatch(/^新增的場地裡有些位置是估計的/);
    expect(estimatedVenueHint(outcome({ errorRows: 4 }), new Set([2]))).toMatch(/^新增的場地裡有些位置是估計的/);
  });

  it('不顯示：估計的列全部沒新增、沒有估計的列、一個都沒新增、不是場地、從「最近的匯入」打開（沒有檔案）', () => {
    expect(estimatedVenueHint(outcome(), new Set([3, 4, 9]))).toBeNull();
    expect(estimatedVenueHint(outcome(), new Set())).toBeNull();
    expect(estimatedVenueHint(outcome({ appliedRows: 0, totalRows: 3 }), new Set([2]))).toBeNull();
    expect(estimatedVenueHint(outcome({ entityType: 'venue_sessions' }), new Set([2]))).toBeNull();
  });
});

describe('missingVenueHint：營業時段、攤位費找不到場地 → 說場地要先建立', () => {
  const notFound = (name: string) =>
    `${VENUE_NOT_FOUND_PREFIX}${name}」的場地（已刪除、已合併的不算）；請確認名稱，或改填場地代碼`;
  const base = parseImportBatchDetail(detailRaw);
  const outcomeOf = (entityType: 'venues' | 'venue_sessions' | 'stall_fee_plans', errors: string[]) =>
    importOutcome(
      {
        ...base,
        entityType,
        totalRows: errors.length,
        appliedRows: 0,
        errorRows: errors.length,
        errors: errors.map((error, i) => ({ rowNo: i + 2, matchVenueId: null, error })),
      },
      new Map(),
      [],
    );

  it('2026-12-06 創辦人先匯入營業時段：33 列都找不到 → 說明場地要先匯入，重新匯入不會重複新增', () => {
    const o = outcomeOf('venue_sessions', Array.from({ length: 33 }, (_, i) => notFound(`市場${i}`)));
    expect(missingVenueHint(o)).toBe(
      '33 列找不到場地：營業時段是用「場地名稱＋行政區」對到已經建立的場地（草稿也算），' +
        '場地要先匯入，或用「新增場地」建立（名稱要一字不差）。建好之後重新匯入這個檔案就好，已經新增的不會重複新增。',
    );
  });
  it('只算用名稱找不到的：代碼找不到（多半打錯）、同名不只一個、已經有、時間格式錯都不算', () => {
    const o = outcomeOf('venue_sessions', [
      notFound('第一市場'),
      '找不到場地代碼「abc123」：可能打錯了，或場地已經刪除',
      '「中區」裡名稱是「第一市場」的場地有 2 個（代碼 a、b），請改填場地代碼',
      '開始時間要是 HH:MM',
    ]);
    expect(missingVenueHint(o)).toMatch(/^1 列找不到場地：營業時段是用/);
  });
  it('攤位費：單位是「個方案」', () => {
    expect(missingVenueHint(outcomeOf('stall_fee_plans', [notFound('第一市場'), notFound('第二市場')]))).toMatch(
      /^2 個方案找不到場地：攤位費是用「場地名稱＋行政區」對到已經建立的場地/,
    );
  });
  it('場地匯入（不會用名稱找場地）、沒有找不到的列 → 不顯示', () => {
    expect(missingVenueHint(outcomeOf('venues', [notFound('第一市場')]))).toBeNull();
    expect(missingVenueHint(outcomeOf('venue_sessions', ['開始時間要是 HH:MM']))).toBeNull();
    expect(missingVenueHint(outcomeOf('venue_sessions', []))).toBeNull();
  });
  it('錯誤訊息的開頭和伺服器最新的 private.import_resolve_venue 相同（伺服器改了說法，這裡要跟著改）', () => {
    const files = fs
      .readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const defining = files.filter((f) =>
      fs.readFileSync(`${MIGRATIONS}/${f}`, 'utf8').includes('function private.import_resolve_venue('),
    );
    expect(defining.length).toBeGreaterThan(0);
    const latest = fs.readFileSync(`${MIGRATIONS}/${defining[defining.length - 1]}`, 'utf8');
    expect(latest).toContain(`'${VENUE_NOT_FOUND_PREFIX}%」的場地`);
  });
});

describe('最近的匯入', () => {
  it('狀態：上傳到一半只能放棄；套用到一半可以繼續或停止；結束的不能動', () => {
    const view = (status: ImportBatchStatus) => batchStatusView({ ...summary, status });
    expect(view('uploaded')).toEqual({ label: '沒有完成（還沒開始匯入）', tone: 'warning', canResume: false, canCancel: true });
    expect(view('validated')).toEqual(view('uploaded'));
    expect(view('applying')).toEqual({ label: '匯入到一半', tone: 'warning', canResume: true, canCancel: true });
    expect(view('applied')).toEqual({ label: '完成', tone: 'done', canResume: false, canCancel: false });
    expect(view('failed')).toEqual({ label: '沒有新增任何資料', tone: 'muted', canResume: false, canCancel: false });
  });
  it('計數文字只列不是 0 的（新增一定列）', () => {
    expect(batchCountsText(summary)).toBe('共 200 列：新增 180、疑似重複或有問題 10、不匯入 5、還沒處理 5');
    expect(batchCountsText({ ...summary, appliedRows: 0, errorRows: 0, skippedRows: 0, pendingRows: 200 })).toBe(
      '共 200 列：新增 0、還沒處理 200',
    );
  });
  it('標題：臺北時間、種類、檔名', () => {
    expect(batchTitle(summary)).toBe('12/3（四）21:38・場地・公有市場.csv');
    expect(batchTitle({ ...summary, fileName: null })).toBe('12/3（四）21:38・場地・（沒有檔名）');
  });
  it('放棄前說清楚哪些會留著', () => {
    expect(cancelConfirmText({ ...summary, status: 'applying', appliedRows: 120, pendingRows: 80 })).toBe(
      '已經新增的 120 個場地會留著（都是草稿）；還沒處理的 80 列不匯入。之後想把剩下的匯入，重新選同一個檔案就好：已經新增的會被當成疑似重複跳過，不會建出兩筆。',
    );
    expect(cancelConfirmText({ ...summary, status: 'applying', appliedRows: 0, pendingRows: 200 })).toMatch(
      /^還沒處理的 200 列不匯入。/,
    );
    expect(cancelConfirmText({ ...summary, status: 'uploaded' })).toBe(
      '這次上傳的資料會整個刪掉（還沒有新增任何場地）。之後要匯入，請重新選檔案。',
    );
  });
  it('放棄後的結果', () => {
    expect(cancelResultText({ batchId: BATCH, result: 'deleted', skippedRows: 0, batchStatus: null }, 'venues')).toBe(
      '已放棄，這次上傳的資料都刪掉了。',
    );
    expect(cancelResultText({ batchId: BATCH, result: 'stopped', skippedRows: 80, batchStatus: 'applied' }, 'venues')).toBe(
      '已停止：還沒處理的 80 列不匯入，已經新增的場地留著。',
    );
  });
});

describe('runCancelConfirmText：匯入畫面上按「放棄」', () => {
  it('已經新增了一些：說清楚留著幾個、剩下幾列不匯入、之後怎麼補', () => {
    const run = { ...newImportRun(BATCH, 'venues', chunkRows(rowsOf(1200))), uploadedChunks: 6, remainingRows: 1000, appliedRows: 190, errorRows: 10 };
    expect(runCancelConfirmText(run)).toBe(
      '已經新增的 190 個場地會留著（都是草稿）；還沒處理的 1,000 列不匯入。' +
        '之後想把剩下的匯入，重新選同一個檔案就好：已經新增的會被當成疑似重複跳過，不會建出兩筆。',
    );
  });
  it('還沒看到新增（可能還在上傳，或回應斷在半路）：兩種情況都說', () => {
    const run = newImportRun(BATCH, 'venues', chunkRows(rowsOf(450)));
    expect(runCancelConfirmText(run)).toBe(
      '還沒處理的 450 列不匯入。還沒新增任何場地的話，這次上傳的資料會整個刪掉；已經新增的場地會留著（都是草稿）。',
    );
  });
});

// ---------------------------------------------------------------------------
// 營業時段、攤位費：同一套流程，說法不一樣
// ---------------------------------------------------------------------------

const SESSION_DUP = '這個場地（代碼 a1b2c3）已經有一樣的時段（類型、營業日、時間都相同），沒有新增；不用處理';
const FEE_DUP =
  '這個場地（代碼 a1b2c3）已經有「一般攤位」（同樣品項範圍）的現行方案，沒有新增；要改價請到場地管理頁修改那個方案，另一種方案請換一個方案名稱';

describe('營業時段、攤位費的說法', () => {
  it('進度：時段一列一筆、「已經有」；攤位費以方案計', () => {
    const sessions = { ...newImportRun(BATCH, 'venue_sessions', chunkRows(rowsOf(450))), uploadedChunks: 3, remainingRows: 50, appliedRows: 390, errorRows: 10 };
    expect(importProgressText(sessions)).toBe('已處理 400／450 列（新增 390、已經有或有問題 10）');
    const fees = newImportRun(BATCH, 'stall_fee_plans', chunkRows(rowsOf(120), IMPORT_BATCH_ROWS.stall_fee_plans));
    expect(importProgressText(fees)).toBe('已上傳 0／120 個方案');
    expect(importProgressText({ ...fees, uploadedChunks: 3, remainingRows: 20, appliedRows: 90, errorRows: 10 })).toBe(
      '已處理 100／120 個方案（新增 90、已經有或有問題 10）',
    );
    expect(importProgressText({ ...fees, uploadedChunks: 3, remainingRows: 0, finished: true })).toBe('120 個方案都處理好了');
    expect(resumeImportRun({ ...summary, entityType: 'stall_fee_plans' }).entityType).toBe('stall_fee_plans');
  });

  it('結果：時段、攤位費只有「已經有」的錯誤附上場地 → 算重複；其他（找不到場地…）算有問題', () => {
    const errors = [
      { rowNo: 2, matchVenueId: VENUE, error: SESSION_DUP },
      { rowNo: 3, matchVenueId: null, error: '找不到代碼 zzz 的場地' },
    ];
    const base = { ...parseImportBatchDetail(detailRaw), totalRows: 7, appliedRows: 5, errorRows: 2, errors };
    const sessions = importOutcome({ ...base, entityType: 'venue_sessions' }, new Map([[2, '逢甲夜市（夜市）']]), []);
    expect(sessions.duplicates).toEqual([{ rowNo: 2, name: '逢甲夜市（夜市）', message: SESSION_DUP, matchVenueId: VENUE }]);
    expect(sessions.failed).toEqual([{ rowNo: 3, name: '', message: '找不到代碼 zzz 的場地' }]);
    expect(importOutcomeSummary(sessions)).toBe('新增 5 個時段（都是「待驗證」，確認後按「確認資料仍正確」）；1 列已經有、1 列有問題沒有匯入');

    const fees = importOutcome(
      { ...base, entityType: 'stall_fee_plans', totalRows: 14, appliedRows: 12, errors: [{ rowNo: 2, matchVenueId: VENUE, error: FEE_DUP }] },
      new Map(),
      [{ rowNo: 9, name: '逢甲夜市・固定攤', message: '請至少填一個費用項目（例：攤位租金）' }],
    );
    expect(fees.duplicates.map((d) => d.rowNo)).toEqual([2]);
    expect(importOutcomeSummary(fees)).toBe('新增 12 個方案（從今天起有效，都是「待驗證」）；1 個方案已經有、2 個方案有問題沒有匯入');
    expect(importOutcomeSummary({ ...fees, added: 0, duplicates: [], failed: [], blockedBefore: [], moreErrors: 0 })).toBe('沒有新增任何方案');
  });

  it('最近的匯入：計數與標題', () => {
    expect(batchCountsText({ ...summary, entityType: 'venue_sessions' })).toBe('共 200 列：新增 180、已經有或有問題 10、不匯入 5、還沒處理 5');
    const fees = { ...summary, entityType: 'stall_fee_plans' as const, totalRows: 20, appliedRows: 18, errorRows: 2, skippedRows: 0, pendingRows: 0 };
    expect(batchCountsText(fees)).toBe('共 20 個方案：新增 18、已經有或有問題 2');
    expect(batchTitle({ ...fees, fileName: '攤位費.csv' })).toBe('12/3（四）21:38・攤位費・攤位費.csv');
  });

  it('放棄前與放棄後：留著的是待驗證的時段、方案；重新匯入時已經新增的會當成「已經有」', () => {
    const fees = { ...summary, entityType: 'stall_fee_plans' as const };
    expect(cancelConfirmText({ ...fees, status: 'applying', appliedRows: 12, pendingRows: 8 })).toBe(
      '已經新增的 12 個方案會留著（都是「待驗證」）；還沒處理的 8 個方案不匯入。之後想把剩下的匯入，重新選同一個檔案就好：已經新增的會被當成「已經有」跳過，不會建出兩筆。',
    );
    expect(cancelConfirmText({ ...fees, status: 'uploaded' })).toBe('這次上傳的資料會整個刪掉（還沒有新增任何方案）。之後要匯入，請重新選檔案。');
    const stopped = { batchId: BATCH, result: 'stopped' as const, skippedRows: 80, batchStatus: 'applied' as const };
    expect(cancelResultText(stopped, 'venue_sessions')).toBe('已停止：還沒處理的 80 列不匯入，已經新增的時段留著。');
    expect(cancelResultText(stopped, 'stall_fee_plans')).toBe('已停止：還沒處理的 80 個方案不匯入，已經新增的方案留著。');
    // 停止按鈕的單位跟上面一樣：攤位費是「方案」，不是檔案的「列」
    expect(stopImportLabel('venues', '停止')).toBe('停止（剩下的列不匯入）');
    expect(stopImportLabel('venue_sessions', '放棄')).toBe('放棄（剩下的列不匯入）');
    expect(stopImportLabel('stall_fee_plans', '停止')).toBe('停止（剩下的方案不匯入）');
    expect(stopImportLabel('stall_fee_plans', '放棄')).toBe('放棄（剩下的方案不匯入）');

    const run = { ...newImportRun(BATCH, 'venue_sessions', chunkRows(rowsOf(1200))), uploadedChunks: 6, remainingRows: 1000, appliedRows: 190, errorRows: 10 };
    expect(runCancelConfirmText(run)).toBe(
      '已經新增的 190 個時段會留著（都是「待驗證」）；還沒處理的 1,000 列不匯入。' +
        '之後想把剩下的匯入，重新選同一個檔案就好：已經新增的會被當成「已經有」跳過，不會建出兩筆。',
    );
    expect(runCancelConfirmText(newImportRun(BATCH, 'venue_sessions', chunkRows(rowsOf(450))))).toBe(
      '還沒處理的 450 列不匯入。還沒新增任何時段的話，這次上傳的資料會整個刪掉；已經新增的時段會留著（都是「待驗證」）。',
    );
  });
});
