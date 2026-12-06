import { describe, expect, it } from '@jest/globals';

import { IMPORT_BATCH_ROWS } from '@/lib/adminImport';
import { parseCsv } from '@/lib/csvParse';
import { issueRowsText, rowNosText } from '@/lib/importCsvShared';
import { FEE_IMPORT_TEMPLATE_HEADER } from '@/lib/importFeeCsv';
import {
  IMPORT_KINDS,
  IMPORT_KIND_ORDER,
  prepareImport,
  preparedIssueLines,
  preparedIssues,
  preparedEstimatedRows,
  preparedNames,
  preparedPreview,
  preparedRowNos,
  preparedRows,
  preparedSummary,
  switchedKindNotice,
  type PrepareImportResult,
  type PreparedImport,
} from '@/lib/importKinds';
import { SESSION_IMPORT_TEMPLATE_HEADER } from '@/lib/importSessionCsv';
import { VENUE_IMPORT_TEMPLATE_HEADER } from '@/lib/importVenueCsv';

const TODAY = '2026-12-04';

const VENUE_CSV = '名稱,經度,緯度\n第二市場,120.6800,24.1400\n';
const SESSION_CSV = '場地代碼,場地名稱,時段,營業日,開始時間,結束時間\nk7m2p9qa,逢甲夜市,夜市,每天,17:00,01:00\n';
const FEE_CSV =
  '場地代碼,場地名稱,方案,費用項目,最低,單位\n' +
  'k7m2p9qa,逢甲夜市,一般攤位,攤位租金,3000,元／每月\n' +
  'k7m2p9qa,逢甲夜市,一般攤位,清潔費,200,元／每月\n' +
  'k7m2p9qa,逢甲夜市,固定攤,攤位租金,5000,月租\n';

function prepared(r: PrepareImportResult): PreparedImport {
  if (!r.ok) throw new Error(r.message);
  return r.prepared;
}

describe('三種資料的設定', () => {
  it('順序、標籤、範本檔名（分享時不會互相蓋掉）', () => {
    expect(IMPORT_KIND_ORDER).toEqual(['venues', 'venue_sessions', 'stall_fee_plans']);
    expect(IMPORT_KIND_ORDER.map((t) => IMPORT_KINDS[t].label)).toEqual(['場地', '營業時段', '攤位費']);
    for (const t of IMPORT_KIND_ORDER) expect(IMPORT_KINDS[t].type).toBe(t);
    const names = IMPORT_KIND_ORDER.map((t) => IMPORT_KINDS[t].templateFileName);
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n).toMatch(/^[a-z-]+\.csv$/);
  });

  it('範本、拷貝的標題列和欄位說明是同一份欄位（Tab 分開；範本只有標題列）', () => {
    const templates = { venues: VENUE_IMPORT_TEMPLATE_HEADER, venue_sessions: SESSION_IMPORT_TEMPLATE_HEADER, stall_fee_plans: FEE_IMPORT_TEMPLATE_HEADER };
    for (const t of IMPORT_KIND_ORDER) {
      const k = IMPORT_KINDS[t];
      const labels = k.columns.map((c) => c.label);
      expect(k.headerTsv).toBe(labels.join('\t'));
      expect(labels.join(',')).toBe(templates[t]);
      // 只有標題列（parseCsv 要至少一列資料才算讀得到：補一列空白以外的字）
      expect(parseCsv(k.templateCsv, 10)).toEqual({ ok: false, problem: 'noData' });
      const filled = parseCsv(`${k.templateCsv}x\n`, 10);
      expect(filled.ok ? [filled.header, filled.rows.length] : filled).toEqual([labels, 1]);
      expect(k.about.headerExample).toBe(t === 'venues' ? '名稱,類型,地址,經度,緯度' : templates[t]);
    }
  });

  it('範本以外也認得的欄位：只有場地有（估計經緯度），不放進範本與拷貝的標題列', () => {
    const v = IMPORT_KINDS.venues;
    expect(v.extraColumns.map((c) => c.label)).toEqual(['估計經度', '估計緯度', '估計誤差（公尺）']);
    expect(v.extraColumnsNote).toContain('不在範本裡');
    for (const c of v.extraColumns) {
      expect(v.headerTsv).not.toContain(c.label);
      expect(v.templateCsv).not.toContain(c.label);
    }
    expect(v.rules.join('')).toContain('「估計經度」「估計緯度」');
    expect(v.rules.join('')).toContain('確認位置之前不能發佈');
    for (const t of ['venue_sessions', 'stall_fee_plans'] as const) {
      expect(IMPORT_KINDS[t].extraColumns).toEqual([]);
      expect(IMPORT_KINDS[t].extraColumnsNote).toBeNull();
    }
  });

  it('場地的說明、確認與結果文字和之前一樣（只有場地的版本已經給創辦人看過）', () => {
    const v = IMPORT_KINDS.venues;
    expect(v.rules[0]).toBe('一列一個場地；第 1 列是欄位名稱（照下面的寫法，政府開放資料常見的寫法也認得）。');
    expect(v.rules[1]).toBe('存成「CSV UTF-8」；一次最多 1,000 列、2 MB。');
    expect(v.startLabel(1200)).toBe('開始匯入 1,200 列');
    expect(v.confirmTitle(117)).toBe('匯入 117 個場地？');
    expect(v.confirmMessage).toBe('新增的場地都是草稿（公開頁看不到），確認後再發佈。匯入時請留在這個畫面、不要關掉 App。');
    expect([v.previewTitle(20), v.duplicatesTitle(3), v.problemsTitle(7)]).toEqual([
      '前 20 列',
      '疑似重複（3 列，沒有匯入）',
      '有問題（7 列，沒有匯入）',
    ]);
    expect([v.openVenueLabel, v.nextStep, v.nextLabel]).toEqual(['看現有的場地', 'draftVenues', '到場地清單看草稿']);
  });

  it('時段、攤位費：待驗證、會馬上公開（已發佈的場地）、下一步是待更新清單；攤位費以方案計', () => {
    const s = IMPORT_KINDS.venue_sessions;
    const f = IMPORT_KINDS.stall_fee_plans;
    expect(s.confirmTitle(30)).toBe('匯入 30 個營業時段？');
    expect(f.confirmTitle(12)).toBe('匯入 12 個攤位費方案？');
    for (const k of [s, f]) {
      expect(k.confirmMessage).toContain('已發佈的場地會馬上在公開頁顯示（標「待驗證」）');
      expect(k.confirmMessage).toContain('匯入時請留在這個畫面、不要關掉 App。');
      expect([k.openVenueLabel, k.nextStep]).toEqual(['看那個場地', 'staleFacts']);
      expect(k.rules).toContain('存成「CSV UTF-8」；一次最多 1,000 列、2 MB。');
    }
    expect([s.startLabel(30), f.startLabel(1000)]).toEqual(['開始匯入 30 列', '開始匯入 1,000 個方案']);
    expect([s.duplicatesTitle(2), f.duplicatesTitle(2)]).toEqual(['已經有（2 列，沒有匯入）', '已經有（2 個方案，沒有匯入）']);
    expect([s.previewTitle(20), f.previewTitle(20)]).toEqual(['前 20 列', '前 20 個方案']);
    expect([IMPORT_KINDS.venues.itemUnit, s.itemUnit, f.itemUnit]).toEqual(['列', '列', '個方案']);
    expect(f.rules.join('')).toContain('不要用合併儲存格');
    // 攤位費一次套用的方案比較少，說明不用提，但兩個數字要對得上
    expect(IMPORT_BATCH_ROWS.stall_fee_plans).toBeLessThan(IMPORT_BATCH_ROWS.venue_sessions);
  });
});

describe('prepareImport：讀檔', () => {
  it('照選的類型讀', () => {
    const v = prepareImport('venues', VENUE_CSV, TODAY);
    expect(v.ok && [v.prepared.type, v.switchedFrom]).toEqual(['venues', null]);
    const s = prepareImport('venue_sessions', SESSION_CSV, TODAY);
    expect(s.ok && [s.prepared.type, s.switchedFrom]).toEqual(['venue_sessions', null]);
    const f = prepareImport('stall_fee_plans', FEE_CSV, TODAY);
    expect(f.ok && [f.prepared.type, f.switchedFrom]).toEqual(['stall_fee_plans', null]);
  });

  it('選錯類型：選的認不得、剛好另一種認得 → 改用那一種，並說明', () => {
    const cases = [
      ['venues', FEE_CSV, 'stall_fee_plans'],
      ['venue_sessions', FEE_CSV, 'stall_fee_plans'],
      ['stall_fee_plans', SESSION_CSV, 'venue_sessions'],
      ['venues', SESSION_CSV, 'venue_sessions'],
      ['venue_sessions', VENUE_CSV, 'venues'],
      ['stall_fee_plans', VENUE_CSV, 'venues'],
    ] as const;
    for (const [selected, text, to] of cases) {
      const r = prepareImport(selected, text, TODAY);
      expect(r.ok && [r.prepared.type, r.switchedFrom]).toEqual([to, selected]);
    }
    expect(switchedKindNotice('venues', 'stall_fee_plans')).toBe('這個檔案是攤位費的 CSV（不是場地），已經改成匯入攤位費。');
  });

  it('都認不得、或兩種以上都認得 → 照選的類型，顯示那一種的說明（不猜）', () => {
    expect(prepareImport('venue_sessions', 'a,b,c\n1,2,3\n', TODAY)).toEqual({
      ok: false,
      message: `找不到「場地代碼」或「場地名稱」欄（至少要有一欄，才知道是哪個場地的時段）。第 1 列要是欄位名稱，例：${SESSION_IMPORT_TEMPLATE_HEADER}`,
    });
    const both = '場地名稱,時段,營業日,方案,費用項目,最低\n逢甲夜市,夜市,每天,一般攤位,攤位租金,3000\n';
    const r = prepareImport('venues', both, TODAY);
    expect(r.ok ? r.prepared.type : r.message).toMatch(/^找不到座標欄/);
    // 選的那一種本來就認得：不換（就算另一種也認得）
    const s = prepareImport('venue_sessions', both, TODAY);
    expect(s.ok && [s.prepared.type, s.switchedFrom]).toEqual(['venue_sessions', null]);
  });

  it('整個檔案讀不了：用選的類型的說法', () => {
    expect(prepareImport('stall_fee_plans', '', TODAY)).toEqual({
      ok: false,
      message: `第 1 列要是欄位名稱（例：${FEE_IMPORT_TEMPLATE_HEADER}），現在是空白的。`,
    });
    expect(prepareImport('venues', '\n', TODAY)).toEqual({
      ok: false,
      message: '第 1 列要是欄位名稱（例：名稱,類型,地址,經度,緯度），現在是空白的。',
    });
  });

  it('today 傳給時段、攤位費（擋已結束、還沒開始的列）', () => {
    const s = prepared(prepareImport('venue_sessions', '場地代碼,時段,營業日,適用起日\nk7m2p9qa,夜市,每天,2026-12-05\n', TODAY));
    expect(preparedIssues(s).map((i) => i.message)).toEqual([
      '適用起日 2026-12-05 還沒到；匯入的時段會從今天起有效，請等那天再匯入，或到場地管理頁處理',
    ]);
    const ok = prepared(prepareImport('venue_sessions', '場地代碼,時段,營業日,適用起日\nk7m2p9qa,夜市,每天,2026-12-05\n', '2026-12-05'));
    expect(preparedRows(ok)).toHaveLength(1);
  });
});

describe('匯入計畫：畫面用的幾個數字', () => {
  it('場地：名稱來自每一列、沒有方案的列號表', () => {
    const p = prepared(prepareImport('venues', VENUE_CSV, TODAY));
    expect(preparedRows(p)).toHaveLength(1);
    expect(preparedSummary(p, 1).headline).toBe('共 1 列：可以匯入 1 列');
    expect(preparedPreview(p).map((r) => [r.rowNo, r.name, r.ok])).toEqual([[2, '第二市場', true]]);
    expect([...preparedNames(p)]).toEqual([[2, '第二市場']]);
    expect(preparedRowNos(p)).toBeUndefined();
    expect(preparedIssueLines(p)).toBe(0);
  });

  it('時段：名稱是「場地（時段）」', () => {
    const p = prepared(prepareImport('venue_sessions', SESSION_CSV, TODAY));
    expect(preparedSummary(p, 0).headline).toBe('共 1 列：可以匯入 1 列');
    expect(preparedPreview(p)).toEqual([{ rowNo: 2, name: '逢甲夜市（夜市）', ok: true, detail: '夜市・每天・17:00–翌日01:00' }]);
    expect([...preparedNames(p)]).toEqual([[2, '逢甲夜市（夜市）']]);
    expect(preparedRowNos(p)).toBeUndefined();
  });

  it('攤位費：一個方案好幾列；不會匯入的是列數；結果用的列號表只有好幾列的方案', () => {
    const p = prepared(prepareImport('stall_fee_plans', FEE_CSV, TODAY));
    expect(preparedRows(p).map((r) => r.row_no)).toEqual([2]);
    expect(preparedSummary(p, 0).headline).toBe('共 3 列：可以匯入 1 個方案（2 列）、有問題 1 列（不會匯入）');
    expect(preparedPreview(p).map((r) => [r.rowNo, r.rowNos, r.ok])).toEqual([
      [2, [2, 3], true],
      [4, [4], false],
    ]);
    expect(preparedIssueLines(p)).toBe(1);
    expect([...preparedNames(p)]).toEqual([[2, '逢甲夜市・一般攤位']]);
    expect([...(preparedRowNos(p) ?? [])]).toEqual([[2, [2, 3]]]);
  });

  it('從「最近的匯入」打開（沒有檔案）：名稱是空的', () => {
    expect(preparedNames(null).size).toBe(0);
    expect(preparedRowNos(null)).toBeUndefined();
    expect(preparedEstimatedRows(null).size).toBe(0);
  });

  it('估計位置的列號：只有場地、只算估計經緯度的列', () => {
    const csv = '名稱,經度,緯度,估計經度,估計緯度\n第二市場,120.6844,24.1477,,\n西屯市集,,,120.6436,24.1782\n';
    expect([...preparedEstimatedRows(prepared(prepareImport('venues', csv, TODAY)))]).toEqual([3]);
    expect(preparedEstimatedRows(prepared(prepareImport('venues', VENUE_CSV, TODAY))).size).toBe(0);
    expect(preparedEstimatedRows(prepared(prepareImport('venue_sessions', SESSION_CSV, TODAY))).size).toBe(0);
  });
});

describe('列號的寫法', () => {
  it('連續的列寫成範圍（不用「-」：Excel 會把 2-4 當成日期）', () => {
    expect(rowNosText([2, 3, 4])).toBe('2–4');
    expect(rowNosText([7, 2, 3, 4, 9, 10])).toBe('2–4、7、9–10');
    expect(rowNosText([5, 5])).toBe('5');
    expect(rowNosText([])).toBe('');
  });

  it('問題的列號：只有一列寫那一列', () => {
    expect(issueRowsText({ rowNo: 5 })).toBe('5');
    expect(issueRowsText({ rowNo: 5, rowNos: [5] })).toBe('5');
    expect(issueRowsText({ rowNo: 2, rowNos: [2, 3, 4] })).toBe('2–4');
  });
});
