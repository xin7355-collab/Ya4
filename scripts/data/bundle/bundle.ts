/**
 * 寫入包（ADR-0017）：轉檔程式產生的匯入 CSV → 直接寫入正式資料庫用的 JSON（supabase/data/<代碼>.json）。
 *
 * 為什麼有寫入包：創辦人 2026-12-09 決定「網路上找得到的開放資料由 Claude 直接寫進 App，不要再用 App 匯入」。
 *   寫入由 GitHub Actions 的 Data Sync 執行（scripts/data/apply-bundles.sh），走的是 App「CSV 匯入」同一組伺服器 RPC
 *   （admin_start_import → admin_import_rows → admin_apply_import_batch），所以這裡產生的每一列，必須和 App 讀同一個
 *   CSV 送出去的一模一樣：直接用 App 自己的匯入檢查（prepareImport、validateImportSource），不另寫一套轉換——
 *   兩套規則遲早會不一樣，錯的資料就會繞過 App 的檢查寫進正式資料庫。
 *
 * 比 App 嚴格（寫入包沒有人會再看預覽、按「略過有問題的列」）：
 *   - 任何一列在 App 會被擋下（issues），整包不產生。
 *   - 手機號碼（可能是自然人的電話，CLAUDE.md §8）、座標小數不到 4 位（位置不夠準，卻會直接發佈）、
 *     App 不會匯入的欄位（資料會默默不見），都當成問題。
 *   - 資料來源一定要說得出來：核對過的政府開放資料集（檔名）或明確指定的來源；說不出來就不產生。
 *
 * 純函式：讀檔、寫檔在 make-bundle.gen.ts；結構檢查 checkBundle 也給 __tests__ 驗證 repo 裡每一份寫入包。
 */

import {
  type ImportEntityType,
  type ImportSource,
  type ImportSourceForm,
  initialImportSourceForm,
  knownImportSource,
  validateImportSource,
} from '@/lib/adminImport';
import { decodeCsvBytes } from '@/lib/csvFile';
import { type PreparedImport, prepareImport, preparedIssues, preparedRows } from '@/lib/importKinds';

// ---------------------------------------------------------------------------
// 格式
// ---------------------------------------------------------------------------

/** 寫入包格式版本（apply-bundles.sql 只認得這一版） */
export const BUNDLE_FORMAT = 1;

/**
 * 寫入包代碼：日期＋小寫英數與連字號（例 20261209-taichung-open-data）。
 * 也是檔名；寫入過的代碼記在稽核紀錄，同一個代碼不會寫第二次（要改資料就做新的寫入包）。
 */
export const BUNDLE_ID_RE = /^20\d{6}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 上限與 apply-bundles.sql 相同（伺服器也會再擋） */
export const BUNDLE_LIMITS = {
  /** 代碼 */
  id: 80,
  /** 說明（稽核紀錄、Actions 紀錄看得到） */
  label: 100,
  /** 一包最多幾個檔案（一個檔案＝一次匯入＝一個資料來源） */
  files: 100,
  /** 一個檔案最多幾列（App 匯入的上限 IMPORT_MAX_ROWS 相同） */
  rows: 1000,
  /** 檔名（伺服器上限 200，前面還會加「Claude 寫入：」） */
  fileName: 150,
  /** 要換掉的舊草稿最多幾個 */
  replaceDrafts: 50,
  /** 場地名稱（與匯入相同） */
  name: 100,
} as const;

/** 匯入紀錄檔名的前綴（App「最近的匯入」看得到，分得出是 Claude 直接寫入的；與 apply-bundles.sql 相同） */
export const BUNDLE_FILE_PREFIX = 'Claude 寫入：';

export interface BundleRow {
  row_no: number;
  raw: Record<string, unknown>;
  source_crs?: number;
  raw_x?: number;
  raw_y?: number;
}

export interface BundleFile {
  entity_type: ImportEntityType;
  /** 匯入紀錄上的檔名（前面會加 BUNDLE_FILE_PREFIX） */
  file_name: string;
  /** 這個檔案的資料來源（admin_start_import 的 p_source；場地頁公開的出處） */
  source: ImportSource;
  rows: BundleRow[];
}

export interface WriteBundle {
  format: typeof BUNDLE_FORMAT;
  id: string;
  label: string;
  /** 產生日期（台灣日期；營業時段、攤位費用來擋已結束的列） */
  made_on: string;
  /** 寫入後發佈這包新建的場地（位置是估計的、合法性還沒查證的不發佈，留在草稿） */
  publish: boolean;
  /**
   * 要換掉的舊草稿（場地名稱）：同名、在這包同名場地 150 公尺內、從 CSV 匯入後沒改過、資料來源不是政府開放資料、
   * 沒有任何營業時段等資料的草稿，先刪掉再由這包重建（例：2026-12-06 來源選錯、少了授權標示的 2 個場地）。
   * 條件不符的不刪（apply-bundles.sql 檢查並回報）。
   */
  replace_drafts: string[];
  files: BundleFile[];
}

// ---------------------------------------------------------------------------
// 產生
// ---------------------------------------------------------------------------

export interface BundleInputFile {
  /** 轉檔輸出的資料夾名稱（例「1 場地」；資料夾的編號就是匯入順序） */
  folder: string;
  fileName: string;
  bytes: Uint8Array;
}

export interface BundleSpec {
  id: string;
  label: string;
  /** 台灣日期 'YYYY-MM-DD' */
  madeOn: string;
  publish: boolean;
  replaceDrafts: readonly string[];
  /** 不是核對過的政府開放資料集的檔案，要在這裡指定來源（鍵：「資料夾/檔名」或檔名） */
  sources?: Readonly<Record<string, ImportSourceForm>>;
}

export type BuildResult =
  | { ok: true; bundle: WriteBundle; lines: string[] }
  | { ok: false; problems: string[] };

const KIND_LABEL: Readonly<Record<ImportEntityType, string>> = {
  venues: '場地',
  venue_sessions: '營業時段',
  stall_fee_plans: '攤位費',
};

/** 「1 場地」「12 攤位費」→ 1、12；沒有編號的資料夾排在最後 */
export function folderOrder(folder: string): number {
  const m = /^(\d{1,3})\s/.exec(folder);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/** 檔案的處理順序：資料夾編號 → 資料夾名稱 → 檔名（字碼順序固定，不受系統語系影響） */
export function sortInputFiles<T extends Pick<BundleInputFile, 'folder' | 'fileName'>>(files: readonly T[]): T[] {
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...files].sort(
    (a, b) => folderOrder(a.folder) - folderOrder(b.folder) || cmp(a.folder, b.folder) || cmp(a.fileName, b.fileName),
  );
}

function charCount(s: string): number {
  return Array.from(s).length;
}

function planExtraProblems(p: PreparedImport): string[] {
  const out: string[] = [];
  if (p.plan.ignoredColumns.length > 0) {
    out.push(`有 App 不會匯入的欄位：${p.plan.ignoredColumns.join('、')}（資料會默默不見，請先從轉檔程式拿掉或改名）`);
  }
  if (p.type === 'venues') {
    if (p.plan.mobileRows > 0) {
      out.push(`有 ${p.plan.mobileRows} 列的電話是手機號碼（可能是個人的電話，不能直接寫入；CLAUDE.md §8）`);
    }
    if (p.plan.coarseRows > 0) {
      out.push(`有 ${p.plan.coarseRows} 列的座標小數不到 4 位（位置不夠準，不能直接寫入）`);
    }
  }
  return out;
}

function sourceFor(spec: BundleSpec, folder: string, fileName: string): ImportSourceForm | null {
  const given = spec.sources?.[`${folder}/${fileName}`] ?? spec.sources?.[fileName];
  if (given) return given;
  return knownImportSource(fileName) ? initialImportSourceForm(fileName) : null;
}

/**
 * CSV 檔案（轉檔程式的輸出）→ 寫入包。files 的順序不重要（照資料夾編號排）；
 * 只要有一個問題就整包不產生（problems 每一項是一句白話說明）。
 */
export function buildBundle(spec: BundleSpec, files: readonly BundleInputFile[]): BuildResult {
  const problems: string[] = [];
  if (!BUNDLE_ID_RE.test(spec.id) || spec.id.length > BUNDLE_LIMITS.id) {
    problems.push(`寫入包代碼「${spec.id}」不對：要是「日期-英數小寫」，例 20261209-taichung-open-data`);
  }
  const label = spec.label.trim();
  if (!label || charCount(label) > BUNDLE_LIMITS.label) {
    problems.push(`說明要 1–${BUNDLE_LIMITS.label} 個字`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spec.madeOn)) problems.push(`產生日期「${spec.madeOn}」要是 YYYY-MM-DD`);
  if (files.length === 0) problems.push('沒有任何 CSV 檔案');
  if (files.length > BUNDLE_LIMITS.files) problems.push(`一包最多 ${BUNDLE_LIMITS.files} 個檔案（這次 ${files.length} 個）`);

  const out: BundleFile[] = [];
  const lines: string[] = [];
  const venueNames = new Set<string>();
  for (const f of sortInputFiles(files)) {
    const where = `${f.folder}/${f.fileName}`;
    const fail = (msg: string): void => {
      problems.push(`${where}：${msg}`);
    };
    if (charCount(f.fileName) > BUNDLE_LIMITS.fileName) {
      fail(`檔名最多 ${BUNDLE_LIMITS.fileName} 個字`);
      continue;
    }
    const decoded = decodeCsvBytes(f.bytes);
    if (!decoded.ok) {
      fail(decoded.message);
      continue;
    }
    const prepared = prepareImport('venues', decoded.text, spec.madeOn);
    if (!prepared.ok) {
      fail(prepared.message);
      continue;
    }
    const p = prepared.prepared;
    const issues = preparedIssues(p);
    for (const i of issues) fail(`第 ${i.rowNo} 列「${i.name}」：${i.message}`);
    for (const msg of planExtraProblems(p)) fail(msg);
    const rows = preparedRows(p);
    if (rows.length === 0) fail('沒有可以匯入的列');
    if (rows.length > BUNDLE_LIMITS.rows) fail(`一個檔案最多 ${BUNDLE_LIMITS.rows} 列`);

    const form = sourceFor(spec, f.folder, f.fileName);
    if (!form) {
      fail('不是核對過的政府開放資料集（src/constants/openDataSources.ts），請用 sources 指定這個檔案的資料來源');
      continue;
    }
    const source = validateImportSource(form);
    if (!source.ok) {
      fail(`資料來源不對：${Object.values(source.errors).join(' ')}`);
      continue;
    }
    if (issues.length > 0 || rows.length === 0) continue;

    if (p.type === 'venues') {
      for (const r of p.plan.rows) venueNames.add(r.raw.name);
    }
    out.push({
      entity_type: p.type,
      file_name: f.fileName,
      source: source.source,
      rows: rows.map((r) => ({ ...r, raw: { ...r.raw } }) as BundleRow),
    });
    const estimated = p.type === 'venues' && p.plan.estimatedRows > 0 ? `（位置是估計的 ${p.plan.estimatedRows}）` : '';
    lines.push(`${where}：${KIND_LABEL[p.type]} ${rows.length} 筆${estimated}`);
  }

  const replace = spec.replaceDrafts.map((n) => n.trim()).filter((n) => n.length > 0);
  if (replace.length > BUNDLE_LIMITS.replaceDrafts) problems.push(`要換掉的舊草稿最多 ${BUNDLE_LIMITS.replaceDrafts} 個`);
  for (const name of replace) {
    if (!venueNames.has(name)) problems.push(`要換掉的舊草稿「${name}」不在這包的場地裡（名稱要和 CSV 完全相同）`);
  }
  if (new Set(replace).size !== replace.length) problems.push('要換掉的舊草稿有重複的名稱');

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    bundle: {
      format: BUNDLE_FORMAT,
      id: spec.id,
      label,
      made_on: spec.madeOn,
      publish: spec.publish,
      replace_drafts: replace,
      files: out,
    },
    lines,
  };
}

// ---------------------------------------------------------------------------
// 結構檢查（repo 裡的每一份寫入包；伺服器端 apply-bundles.sql 會再檢查一次）
// ---------------------------------------------------------------------------

const BUNDLE_KEYS = ['format', 'id', 'label', 'made_on', 'publish', 'replace_drafts', 'files'] as const;
const FILE_KEYS = ['entity_type', 'file_name', 'source', 'rows'] as const;
const ROW_KEYS = new Set(['row_no', 'raw', 'source_crs', 'raw_x', 'raw_y']);
const ENTITY_TYPES: readonly ImportEntityType[] = ['venues', 'venue_sessions', 'stall_fee_plans'];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sameKeys(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
}

/**
 * 寫入包的結構對不對（不連資料庫，不重新讀 CSV）。回傳問題清單，空的＝沒問題。
 * fileBase：檔名去掉 .json（要等於代碼）。
 */
export function checkBundle(value: unknown, fileBase: string): string[] {
  const p: string[] = [];
  if (!isObject(value)) return ['不是 JSON 物件'];
  if (!sameKeys(value, BUNDLE_KEYS)) p.push(`最上層的欄位要剛好是 ${BUNDLE_KEYS.join('、')}`);
  if (value.format !== BUNDLE_FORMAT) p.push(`format 要是 ${BUNDLE_FORMAT}`);
  const id = value.id;
  if (typeof id !== 'string' || !BUNDLE_ID_RE.test(id) || id.length > BUNDLE_LIMITS.id) p.push('id 格式不對');
  else if (id !== fileBase) p.push(`id「${id}」要和檔名「${fileBase}」相同`);
  if (typeof value.label !== 'string' || !value.label.trim() || charCount(value.label) > BUNDLE_LIMITS.label) {
    p.push(`label 要是 1–${BUNDLE_LIMITS.label} 個字`);
  }
  if (typeof value.made_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.made_on)) p.push('made_on 要是 YYYY-MM-DD');
  if (typeof value.publish !== 'boolean') p.push('publish 要是 true 或 false');

  const replace = value.replace_drafts;
  if (!Array.isArray(replace) || replace.length > BUNDLE_LIMITS.replaceDrafts) {
    p.push(`replace_drafts 要是最多 ${BUNDLE_LIMITS.replaceDrafts} 個名稱的陣列`);
  } else if (!replace.every((n) => typeof n === 'string' && n.trim() === n && n.length > 0)) {
    p.push('replace_drafts 每一項都要是場地名稱（前後不能有空白）');
  }

  const files = value.files;
  if (!Array.isArray(files) || files.length === 0 || files.length > BUNDLE_LIMITS.files) {
    p.push(`files 要是 1–${BUNDLE_LIMITS.files} 個檔案`);
    return p;
  }
  const venueNames = new Set<string>();
  files.forEach((f: unknown, i) => {
    const at = `files[${i}]`;
    if (!isObject(f) || !sameKeys(f, FILE_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${FILE_KEYS.join('、')}`);
      return;
    }
    if (!ENTITY_TYPES.includes(f.entity_type as ImportEntityType)) p.push(`${at}.entity_type 不對`);
    if (typeof f.file_name !== 'string' || !f.file_name || charCount(f.file_name) > BUNDLE_LIMITS.fileName) {
      p.push(`${at}.file_name 要是 1–${BUNDLE_LIMITS.fileName} 個字`);
    }
    const src = f.source;
    if (!isObject(src) || !sameKeys(src, ['kind', 'title', 'publisher', 'url'])) {
      p.push(`${at}.source 的欄位要剛好是 kind、title、publisher、url`);
    } else {
      const v = validateImportSource({
        kind: src.kind as ImportSourceForm['kind'],
        title: typeof src.title === 'string' ? src.title : '',
        publisher: typeof src.publisher === 'string' ? src.publisher : '',
        url: typeof src.url === 'string' ? src.url : '',
      });
      if (!v.ok || !['gov_open_data', 'organizer_notice', 'official_site', 'other'].includes(String(src.kind))) {
        p.push(`${at}.source 不對${v.ok ? '' : `：${Object.values(v.errors).join(' ')}`}`);
      }
    }
    const rows = f.rows;
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > BUNDLE_LIMITS.rows) {
      p.push(`${at}.rows 要是 1–${BUNDLE_LIMITS.rows} 列`);
      return;
    }
    const seen = new Set<number>();
    rows.forEach((r: unknown, j) => {
      if (!isObject(r) || !Object.keys(r).every((k) => ROW_KEYS.has(k)) || !isObject(r.raw)) {
        p.push(`${at}.rows[${j}] 要有 raw 物件，而且只能有 ${[...ROW_KEYS].join('、')}`);
        return;
      }
      const n = r.row_no;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || seen.has(n)) {
        p.push(`${at}.rows[${j}].row_no 要是不重複的正整數`);
      } else seen.add(n);
      if (f.entity_type === 'venues' && typeof r.raw.name === 'string') venueNames.add(r.raw.name);
    });
  });
  if (Array.isArray(replace)) {
    for (const name of replace) {
      if (typeof name === 'string' && !venueNames.has(name)) p.push(`replace_drafts「${name}」不在這包的場地裡`);
    }
  }
  return p;
}

/**
 * 寫入包 → 檔案內容（固定格式：每一列一行，git diff 一眼看得出改了哪一列；__tests__ 檢查 repo 裡的檔案都是這個格式）
 */
export function formatBundle(b: WriteBundle): string {
  const j = (v: unknown): string => JSON.stringify(v);
  const files = b.files.map((f) =>
    [
      '    {',
      `      "entity_type": ${j(f.entity_type)},`,
      `      "file_name": ${j(f.file_name)},`,
      `      "source": ${j(f.source)},`,
      '      "rows": [',
      f.rows.map((r) => `        ${j(r)}`).join(',\n'),
      '      ]',
      '    }',
    ].join('\n'),
  );
  return [
    '{',
    `  "format": ${j(b.format)},`,
    `  "id": ${j(b.id)},`,
    `  "label": ${j(b.label)},`,
    `  "made_on": ${j(b.made_on)},`,
    `  "publish": ${j(b.publish)},`,
    `  "replace_drafts": ${j(b.replace_drafts)},`,
    '  "files": [',
    files.join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');
}

/** 寫入包的摘要（命令列與測試用）：每種資料幾筆 */
export function bundleCounts(b: WriteBundle): Record<ImportEntityType, number> {
  const out: Record<ImportEntityType, number> = { venues: 0, venue_sessions: 0, stall_fee_plans: 0 };
  for (const f of b.files) out[f.entity_type] += f.rows.length;
  return out;
}
