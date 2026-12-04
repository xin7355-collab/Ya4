/**
 * CSV 匯入攤位費：欄位對應、格子的寫法（費用項目、品項、單位、退還、有電有水、行政區）、
 * 一列一個費用項目 → 合成方案（場地、適用期間、品項分組；分不清楚的整組擋下，不匯入半個方案）、
 * 匯出檔原樣匯入（ROADMAP「匯出 → 改 → 匯入」）、預覽與摘要。
 * 送出內容要符合伺服器 admin_apply_import_batch 收的鍵（supabase/tests/99_admin_import_sessions_fees.sql）。
 */
import { describe, expect, it } from '@jest/globals';

import { EXPORT_HEADERS, feePlanRecords, type ExportFeeComponent, type ExportFeePlan } from '@/lib/adminExport';
import { parseCsv, toCsvText, type CsvRecord } from '@/lib/csvParse';
import { FEE_COMPONENT_LABEL, FEE_UNIT_LABEL, GOODS_SCOPE_LABEL } from '@/lib/fee';
import { FEE_COMPONENT_ORDER, GOODS_SCOPE_ORDER, type FeeComponentPayload } from '@/lib/feeInput';
import { EXTRA_CELLS_MESSAGE, IMPORT_PREVIEW_ROWS, PERIOD_COLUMNS, headerKey } from '@/lib/importCsvShared';
import {
  FEE_IMPORT_COLUMNS,
  FEE_IMPORT_HEADER_TSV,
  FEE_IMPORT_TEMPLATE_CSV,
  FEE_IMPORT_TEMPLATE_HEADER,
  feeComponentText,
  feePlanSummary,
  mapFeeHeader,
  parseFeeComponent,
  parseGoodsScope,
  parseRefundCell,
  parseTriCell,
  parseUnitCell,
  planFeeImport,
  prepareFeeImport,
  sameDistrict,
  type FeeImportField,
  type FeeImportPlan,
  type FeeImportRow,
} from '@/lib/importFeeCsv';
import type { FeeUnit } from '@/types/domain';

const TODAY = '2026-12-04';
const TEMPLATE = FEE_IMPORT_TEMPLATE_HEADER.split(',');
const FIELDS = FEE_IMPORT_COLUMNS.map((c) => c.field);
type Values = Partial<Record<FeeImportField, string>>;

const COMPONENT_LABELS = '攤位租金、管理費、清潔費、電費、水費、自治會費、報名費、抽籤費、押金／保證金、營業額抽成';
const SCOPE_LABELS = '不限品項、食品攤、非食品攤、飲料攤、其他';
const UNIT_HELP = '（例：元／每月、元／每營業日、元／每檔活動、元／一次性；營業額抽成寫 %（營業額））';
const HEADER_TAIL = `第 1 列要是欄位名稱，例：${FEE_IMPORT_TEMPLATE_HEADER}`;

const rec = (values: Values, rowNo: number): CsvRecord => ({ rowNo, cells: FIELDS.map((f) => values[f] ?? '') });

/** 幾列（從第 2 列起，照順序）→ 匯入計畫 */
function planOf(lines: readonly Values[]): FeeImportPlan {
  const r = planFeeImport(
    TEMPLATE,
    lines.map((v, i) => rec(v, i + 2)),
    TODAY,
  );
  if (!r.ok) throw new Error(r.message);
  return r.plan;
}

const RENT: Values = { venueCode: 'k7m2p9qa', venueName: '逢甲夜市', planLabel: '一般攤位', component: '攤位租金', min: '3000', unit: '元／每月' };
const CLEANING: Values = { ...RENT, component: '清潔費', min: '200' };

/** 一列（攤位租金加上 patch）→ 送出的方案 */
function rawOf(patch: Values): FeeImportRow['raw'] {
  const plan = planOf([{ ...RENT, ...patch }]);
  if (plan.rows.length !== 1) throw new Error(plan.issues.map((i) => i.message).join('｜'));
  return plan.rows[0].raw;
}

/** 一列（攤位租金加上 patch）→ 送出的費用項目 */
const componentOf = (patch: Values): FeeComponentPayload => rawOf(patch).components[0];

/** 幾列 → 擋下的原因（照列號） */
const issuesOf = (lines: readonly Values[]) => planOf(lines).issues.map((i) => i.message);

/** 一列（攤位租金加上 patch）→ 擋下的原因；沒擋下回傳 null */
const problemOf = (patch: Values): string | null => issuesOf([{ ...RENT, ...patch }])[0] ?? null;

const all = <T,>(n: number, v: T): T[] => Array.from({ length: n }, () => v);

describe('範本與欄位名稱', () => {
  it('範本＝CSV 匯出檔的前 18 欄（欄名一樣，匯出檔可以直接匯入）', () => {
    expect(TEMPLATE).toEqual(EXPORT_HEADERS.fees.slice(0, 18));
    expect(FEE_IMPORT_TEMPLATE_HEADER).toBe(
      '場地代碼,場地名稱,行政區,方案,品項,費用項目,最低,最高,單位,退還,項目備註,攤位寬（公尺）,攤位深（公尺）,尺寸說明,有電,有水,擺攤限制,方案備註',
    );
    expect(FEE_IMPORT_TEMPLATE_CSV).toBe(`${FEE_IMPORT_TEMPLATE_HEADER}\r\n`);
    expect(parseCsv(FEE_IMPORT_TEMPLATE_CSV, 10)).toEqual({ ok: false, problem: 'noData' });
    expect(FEE_IMPORT_HEADER_TSV.split('\t')).toEqual(TEMPLATE);
  });

  it('每種寫法只對應一個欄位（含只用來分方案、擋列的適用期間欄）', () => {
    const seen = new Map<string, string>();
    for (const c of [...FEE_IMPORT_COLUMNS, ...PERIOD_COLUMNS]) {
      for (const a of [c.label, ...c.aliases]) {
        const k = headerKey(a);
        expect(k).not.toBe('');
        expect(seen.has(k) ? `「${a}」同時是 ${seen.get(k)} 與 ${c.field}` : null).toBeNull();
        seen.set(k, c.field);
      }
    }
  });

  it('每個欄位的名稱與其他寫法都認得', () => {
    const required = ['場地代碼', '方案', '費用項目', '最低'];
    for (const c of FEE_IMPORT_COLUMNS) {
      for (const a of [c.label, ...c.aliases]) {
        const header = [...required.filter((h) => headerKey(h) !== headerKey(c.label)), a];
        const r = mapFeeHeader(header);
        expect({ a, at: r.ok ? r.map.index[c.field] : r.message }).toEqual({ a, at: header.length - 1 });
      }
    }
  });

  it('範本：18 欄都對到；匯出檔：適用期間 3 欄拿來分方案和擋列、最後 4 欄不匯入', () => {
    const template = mapFeeHeader(TEMPLATE);
    expect(template.ok && template.map.index).toEqual(Object.fromEntries(FIELDS.map((f, i) => [f, i])));
    expect(template.ok && template.map.ignored).toEqual([]);
    const exported = mapFeeHeader([...EXPORT_HEADERS.fees]);
    expect(exported.ok && exported.map.index).toMatchObject({ validFrom: 18, validUntil: 19, periodState: 20 });
    expect(exported.ok && exported.map.ignored).toEqual(['可信度', '最後確認', '資料來源', '來源網址']);
  });

  it('缺欄位 → 說要補哪一欄（附範本的標題列）', () => {
    const msg = (h: string[]) => {
      const r = mapFeeHeader(h);
      return r.ok ? null : r.message;
    };
    expect(msg(['方案', '費用項目', '最低'])).toBe(
      `找不到「場地代碼」或「場地名稱」欄（至少要有一欄，才知道是哪個場地的攤位費）。${HEADER_TAIL}`,
    );
    expect(msg(['場地名稱', '費用項目', '最低'])).toBe(`找不到「方案」欄（方案名稱，例：一般攤位）。${HEADER_TAIL}`);
    expect(msg(['場地代碼', '方案', '最低'])).toBe(`找不到「費用項目」欄（${COMPONENT_LABELS}）。${HEADER_TAIL}`);
    expect(msg(['場地代碼', '方案', '費用項目'])).toBe(`找不到「最低」欄（金額或百分比）。${HEADER_TAIL}`);
    expect(msg(['名稱', '方案名稱', '項目', '金額'])).toBeNull(); // 常見的其他寫法
    // 營業時段的匯出檔、場地的匯入檔：說缺「方案」
    expect(msg([...EXPORT_HEADERS.sessions])).toMatch(/^找不到「方案」欄/);
    expect(msg(['名稱', '類型', '地址', '經度', '緯度'])).toMatch(/^找不到「方案」欄/);
  });
});

describe('格子的寫法', () => {
  it('費用項目：中文名稱、資料庫代號、常見的說法', () => {
    for (const k of FEE_COMPONENT_ORDER) {
      expect(parseFeeComponent(FEE_COMPONENT_LABEL[k])).toBe(k);
      expect(parseFeeComponent(k)).toBe(k);
    }
    expect(['租金', '攤位費', '場地費', ' 清潔 ', '押金/保證金', '保證金', '抽成', '會費', 'RENT'].map(parseFeeComponent)).toEqual([
      'rent',
      'rent',
      'rent',
      'cleaning',
      'deposit',
      'deposit',
      'commission',
      'association_dues',
      'rent',
    ]);
    expect(['攤位', ''].map(parseFeeComponent)).toEqual([null, null]);
  });

  it('品項：中文名稱、資料庫代號、簡稱', () => {
    for (const k of GOODS_SCOPE_ORDER) {
      expect(parseGoodsScope(GOODS_SCOPE_LABEL[k])).toBe(k);
      expect(parseGoodsScope(k)).toBe(k);
    }
    expect(['不限', '食品', '非食品', '飲料'].map(parseGoodsScope)).toEqual(['any', 'food', 'non_food', 'drink']);
    expect(parseGoodsScope('海鮮')).toBeNull();
  });

  it('單位：匯出檔的寫法（元／每月、%（營業額））與常見的寫法', () => {
    for (const u of Object.keys(FEE_UNIT_LABEL) as FeeUnit[]) {
      for (const cell of [`元／${FEE_UNIT_LABEL[u]}`, FEE_UNIT_LABEL[u], u]) {
        expect({ cell, r: parseUnitCell(cell) }).toEqual({ cell, r: { kind: 'amount', unit: u } });
      }
    }
    const table: [string, FeeUnit | null][] = [
      ['元', null],
      ['NT$', null],
      ['元/月', 'per_month'],
      ['NT$/月', 'per_month'],
      ['／月', 'per_month'],
      ['每個月', 'per_month'],
      ['每天', 'per_operating_day'],
      ['元／日', 'per_operating_day'],
      ['日曆日', 'per_calendar_day'],
      ['週', 'per_week'],
      ['每場', 'per_event'],
      ['檔', 'per_event'],
      ['元/度', 'per_kwh'],
      ['kWh', 'per_kwh'],
      ['每盞', 'per_lamp'],
      ['一次', 'one_time'],
    ];
    for (const [cell, unit] of table) expect({ cell, r: parseUnitCell(cell) }).toEqual({ cell, r: { kind: 'amount', unit } });

    const percent = ['%（營業額）', '%', '％', '營業額', '百分比', '營業額 %'];
    expect(percent.map(parseUnitCell)).toEqual(all(percent.length, { kind: 'percent', withPeriod: false }));
    // 匯出檔的舊資料（抽成有週期）：認得，由呼叫端擋下並說明
    expect(['%（營業額，每月）', '%/月'].map(parseUnitCell)).toEqual(all(2, { kind: 'percent', withPeriod: true }));
    expect(['', '  '].map(parseUnitCell)).toEqual(all(2, { kind: 'blank' }));
    expect(['月租', '元／每兩週', 'abc'].map(parseUnitCell)).toEqual(all(3, { kind: 'unknown' }));
  });

  it('有電、有水：有、沒有、空白或不知道', () => {
    const yes = ['有', '是', 'Y', 'yes', ' 有 ', 'V', '✓'];
    const no = ['沒有', '沒', '無', '否', 'N', 'no', 'X'];
    const unknown = ['', '  ', '不知道', '?', '？', '不確定'];
    expect(yes.map(parseTriCell)).toEqual(all(yes.length, true));
    expect(no.map(parseTriCell)).toEqual(all(no.length, false));
    expect(unknown.map(parseTriCell)).toEqual(all(unknown.length, null));
    expect(['有時候', '偶爾'].map(parseTriCell)).toEqual([undefined, undefined]);
  });

  it('退還：可退還、不退還（押金才有）', () => {
    const yes = ['可退還', '可退', '退還', '退', '會退', '退費', '是', '可', 'Y'];
    const no = ['不退還', '不退', '不可退', '不可退還', '不會退', '不退費', '否', '沒有', 'N'];
    expect(yes.map(parseRefundCell)).toEqual(all(yes.length, true));
    expect(no.map(parseRefundCell)).toEqual(all(no.length, false));
    expect(parseRefundCell(' ')).toBeNull();
    expect(['看情況', '部分退還'].map(parseRefundCell)).toEqual([undefined, undefined]);
  });

  it('行政區：「臺中市西屯區」「台中西屯區」「西屯區」算同一個（伺服器三種都收）', () => {
    expect(sameDistrict('西屯區', '臺中市西屯區')).toBe(true);
    expect(sameDistrict('台中西屯區', '西屯區')).toBe(true);
    expect(sameDistrict('中區', '臺中市中區')).toBe(true);
    expect(sameDistrict(' 西屯區', '西屯區')).toBe(true);
    expect(sameDistrict('西屯區', '南屯區')).toBe(false);
    expect(sameDistrict('中區', '豐原區')).toBe(false);
    expect(sameDistrict('區', '西屯區')).toBe(false); // 一個字不算
  });
});

describe('一列一個費用項目：送出內容', () => {
  it('攤位租金：場地＋方案名稱＋費用項目（空白的欄位不送）', () => {
    expect(rawOf({})).toEqual({
      venue_short_id: 'k7m2p9qa',
      venue_name: '逢甲夜市',
      plan_label: '一般攤位',
      components: [
        { component: 'rent', amount_min: 3000, amount_max: null, pct_min: null, pct_max: null, unit: 'per_month', refundable: false, note: null },
      ],
    });
  });

  it('金額：範圍、千分位、NT$、全形；最高和最低一樣只送最低', () => {
    expect(componentOf({ min: '2000', max: '3000' })).toMatchObject({ amount_min: 2000, amount_max: 3000 });
    expect(componentOf({ min: '3000', max: '3000' })).toMatchObject({ amount_min: 3000, amount_max: null });
    for (const min of ['NT$3,000', '3,000元', '３０００', ' 3000 ']) {
      expect({ min, c: componentOf({ min }) }).toMatchObject({ min, c: { amount_min: 3000, amount_max: null } });
    }
  });

  it('營業額抽成：百分比、沒有單位（單位寫 %（營業額）或空白都可以）', () => {
    const pct = { component: 'commission', amount_min: null, amount_max: null, unit: null, refundable: false, note: null };
    expect(componentOf({ component: '營業額抽成', min: '5', max: '8', unit: '%（營業額）' })).toEqual({ ...pct, pct_min: 5, pct_max: 8 });
    expect(componentOf({ component: '抽成', min: '5%', unit: '' })).toEqual({ ...pct, pct_min: 5, pct_max: null });
    expect(componentOf({ component: '抽成', min: '７．５', unit: '％' })).toEqual({ ...pct, pct_min: 7.5, pct_max: null });
  });

  it('押金：沒寫單位＝一次性、沒寫退還＝可退還（和表單的預設一樣）', () => {
    expect(componentOf({ component: '押金', min: '6000', unit: '' })).toEqual({
      component: 'deposit',
      amount_min: 6000,
      amount_max: null,
      pct_min: null,
      pct_max: null,
      unit: 'one_time',
      refundable: true,
      note: null,
    });
    expect(componentOf({ component: '押金', min: '6000', unit: '元' })).toMatchObject({ unit: 'one_time', refundable: true });
    expect(componentOf({ component: '保證金', min: '6000', refundable: '不退還' })).toMatchObject({
      unit: 'per_month',
      refundable: false,
    });
  });

  it('電費可以按度、按盞；其他項目寫「不退還」不算錯（本來就不退）；項目備註去前後空白', () => {
    expect(componentOf({ component: '電費', min: '6', unit: '元／每度電' })).toMatchObject({ component: 'electricity', unit: 'per_kwh' });
    expect(componentOf({ component: '電費', min: '100', unit: '每盞燈' })).toMatchObject({ unit: 'per_lamp' });
    expect(componentOf({ refundable: '不退還' })).toMatchObject({ component: 'rent', refundable: false });
    expect(componentOf({ componentNote: '  含垃圾袋 ' })).toMatchObject({ note: '含垃圾袋' });
  });

  it('方案的欄位：品項、尺寸、有電有水、限制、方案備註（不知道的不送，伺服器存成「不知道」）', () => {
    expect(
      rawOf({
        goodsScope: '食品',
        stallWidth: '2.5',
        stallDepth: '2公尺',
        sizeNote: '靠走道',
        power: '有',
        water: '沒有',
        restrictions: '不可明火',
        planNote: '=每月 5 日前繳',
      }),
    ).toMatchObject({
      goods_scope: 'food',
      stall_width_m: 2.5,
      stall_depth_m: 2,
      size_note: '靠走道',
      power_available: true,
      water_available: false,
      restrictions: '不可明火',
      note: '=每月 5 日前繳',
    });
    expect(Object.keys(rawOf({ power: '不知道', water: '' }))).toEqual(['venue_short_id', 'venue_name', 'plan_label', 'components']);
  });

  it('沒有代碼：用場地名稱＋行政區找', () => {
    const raw = rawOf({ venueCode: '', venueName: '第二市場', district: '中區' });
    expect(raw).toMatchObject({ venue_name: '第二市場', district_name: '中區', plan_label: '一般攤位' });
    expect(Object.keys(raw)).not.toContain('venue_short_id');
  });
});

describe('一列：擋下的原因', () => {
  it('費用項目、單位、金額、退還、方案欄位的問題（一列一個原因）', () => {
    const cases: [Values, string][] = [
      [{ component: '攤位' }, `費用項目「攤位」看不懂（可以寫：${COMPONENT_LABELS}）`],
      [{ component: '' }, `缺少費用項目（${COMPONENT_LABELS}）`],
      [{ unit: '月租' }, `單位「月租」看不懂${UNIT_HELP}`],
      [{ component: '營業額抽成', min: '5' }, '營業額抽成要寫百分比（例：最低 5、單位「%（營業額）」）'],
      [{ component: '營業額抽成', min: '5', unit: '%（營業額，每月）' }, '營業額抽成是百分比，不用寫計費週期：單位請寫「%（營業額）」或空白'],
      [{ unit: '%（營業額）' }, '攤位租金要寫金額和計費單位（例：3000、元／每月）；只有營業額抽成用百分比'],
      [{ unit: '' }, '請寫計費單位（例：元／每月、元／每營業日）'],
      [{ unit: '元' }, '請寫計費單位（例：元／每月、元／每營業日）'],
      [{ unit: '元／每度電' }, '攤位租金不能用「每度電」（每度電、每盞燈只給電費）'],
      [{ component: '清潔費', unit: '每盞燈' }, '清潔費不能用「每盞燈」（每度電、每盞燈只給電費）'],
      [{ min: '' }, '最低：請填金額'],
      [{ component: '營業額抽成', min: '', unit: '' }, '最低：請填百分比'],
      [{ min: '三千' }, '最低：看不懂，請只填數字（例：3000）'],
      [{ min: '3000.5' }, '最低：金額要是整數（元），不用小數'],
      [{ min: '20000000' }, '最低：金額最多 10,000,000 元'],
      [{ component: '營業額抽成', min: '120', unit: '' }, '最低：百分比要在 0–100 之間'],
      [{ component: '營業額抽成', min: '5.125', unit: '' }, '最低：百分比最多到小數 2 位'],
      [{ max: '2000' }, '最高不能小於最低'],
      [{ max: '很多' }, '最高：看不懂，請只填數字（例：3000）'],
      [{ component: '押金', unit: '', refundable: '看情況' }, '退還「看情況」看不懂（押金寫可退還或不退還）'],
      [{ refundable: '可退還' }, '只有押金有「退還」，攤位租金這一格請空白'],
      [{ componentNote: '字'.repeat(101) }, '項目備註最多 100 字（現在 101 字）'],
      [{ componentNote: `a${String.fromCharCode(7)}b` }, '項目備註有看不到的控制字元（可能是從別的系統複製來的），請刪掉重打'],
      [{ goodsScope: '海鮮' }, `品項「海鮮」看不懂（可以寫：${SCOPE_LABELS}）`],
      [{ stallWidth: '180公分', stallDepth: '2' }, '攤位寬：請用公尺填（例：1.8，不是 180 公分）'],
      [{ stallWidth: '2.5' }, '攤位寬、深要一起填（只知道一邊就寫在尺寸說明）'],
      [{ power: '偶爾' }, '有電「偶爾」看不懂（寫有或沒有；不知道就空白）'],
      [{ water: '看季節' }, '有水「看季節」看不懂（寫有或沒有；不知道就空白）'],
      [{ sizeNote: '字'.repeat(101) }, '尺寸說明最多 100 字（現在 101 字）'],
      [{ restrictions: '字'.repeat(501) }, '擺攤限制最多 500 字（現在 501 字）'],
      [{ planNote: '字'.repeat(501) }, '方案備註最多 500 字（現在 501 字）'],
      [{ component: '', min: '', unit: '' }, '請至少填一個費用項目（例：攤位租金）'],
    ];
    expect(cases.map(([patch]) => problemOf(patch))).toEqual(cases.map(([, message]) => message));
  });

  it('場地、方案名稱有問題的列不知道屬於哪個方案：自己一筆，連同這一列其他的問題', () => {
    const plan = planOf([
      { ...RENT, planLabel: '' },
      { ...RENT, planLabel: '攤'.repeat(61) },
      { ...RENT, planLabel: '一般\n攤位' },
      { ...RENT, venueCode: '', venueName: '', unit: '月租' },
    ]);
    expect(plan.issues).toEqual([
      { rowNo: 2, name: '逢甲夜市・（沒有方案名稱）', message: '缺少方案名稱（例：一般攤位、固定攤）' },
      { rowNo: 3, name: `逢甲夜市・${'攤'.repeat(61)}`, message: '方案名稱最多 60 字（現在 61 字）' },
      { rowNo: 4, name: '逢甲夜市・一般\n攤位', message: '方案名稱不能有換行' },
      { rowNo: 5, name: '（沒有場地）・一般攤位', message: `缺少場地：請填「場地代碼」或「場地名稱」；單位「月租」看不懂${UNIT_HELP}` },
    ]);
    expect([plan.rows, plan.badLines]).toEqual([[], 4]);
  });

  it('格子比標題多（有逗號卻沒用雙引號包起來）', () => {
    const r = planFeeImport(TEMPLATE, [{ rowNo: 2, cells: [...rec(RENT, 2).cells, '多的一格'] }], TODAY);
    expect(r.ok && r.plan.issues.map((i) => i.message)).toEqual([EXTRA_CELLS_MESSAGE]);
  });
});

describe('合成方案：同一個場地、同一個方案名稱的列', () => {
  it('一個費用項目一列；方案的欄位只寫在其中一列也可以', () => {
    const plan = planOf([{ ...RENT, goodsScope: '食品攤', power: '有' }, CLEANING]);
    expect(plan.rows).toEqual([
      {
        row_no: 2,
        raw: {
          venue_short_id: 'k7m2p9qa',
          venue_name: '逢甲夜市',
          plan_label: '一般攤位',
          goods_scope: 'food',
          power_available: true,
          components: [
            { component: 'rent', amount_min: 3000, amount_max: null, pct_min: null, pct_max: null, unit: 'per_month', refundable: false, note: null },
            { component: 'cleaning', amount_min: 200, amount_max: null, pct_min: null, pct_max: null, unit: 'per_month', refundable: false, note: null },
          ],
        },
      },
    ]);
    expect([plan.okLines, plan.badLines, plan.issues]).toEqual([2, 0, []]);
    expect([...plan.names]).toEqual([[2, '逢甲夜市・一般攤位']]);
    expect(plan.preview).toEqual([
      { rowNo: 2, rowNos: [2, 3], name: '逢甲夜市・一般攤位', ok: true, detail: '食品攤・攤位租金 NT$3,000／月、清潔費 NT$200／月' },
    ]);
  });

  it('同一個方案的幾列寫得不一樣 → 整個方案擋下（場地名稱、行政區的寫法差異不算）', () => {
    const tail = '方案的欄位每一列要一樣，或只寫在其中一列';
    expect(issuesOf([{ ...RENT, power: '有' }, { ...CLEANING, power: '沒有' }])).toEqual([
      `同一個方案的幾列寫得不一樣：「有電」（第 2、3 列）；${tail}`,
    ]);
    expect(issuesOf([{ ...RENT, water: '有' }, { ...CLEANING, venueName: '一中街', water: '沒有' }])).toEqual([
      `同一個方案的幾列寫得不一樣：「場地名稱」（第 2、3 列）、「有水」（第 2、3 列）；${tail}`,
    ]);
    const ok = planOf([
      { ...RENT, venueName: '臺中第二市場', district: '臺中市中區' },
      { ...CLEANING, venueName: '台中 第二市場', district: '中區' },
    ]);
    expect(ok.issues).toEqual([]);
    expect(ok.rows.map((r) => [r.raw.venue_name, r.raw.district_name, r.raw.components.length])).toEqual([['臺中第二市場', '臺中市中區', 2]]);
  });

  it('一列有問題整個方案都不匯入（只匯入一部分，場地頁的總額會是錯的）；原因標出第幾列', () => {
    const plan = planOf([RENT, { ...CLEANING, unit: '月租' }, { ...CLEANING, component: '管理費', min: '-1' }]);
    const message = `第 3 列：單位「月租」看不懂${UNIT_HELP}；第 4 列：最低：看不懂，請只填數字（例：3000）`;
    expect(plan.rows).toEqual([]);
    expect(plan.issues).toEqual([{ rowNo: 2, rowNos: [2, 3, 4], name: '逢甲夜市・一般攤位', message }]);
    expect(plan.badLines).toBe(3);
    expect(plan.preview).toEqual([{ rowNo: 2, rowNos: [2, 3, 4], name: '逢甲夜市・一般攤位', ok: false, detail: message }]);
  });

  it('不同方案名稱、不同場地 → 不同的方案（照第一列的列號排）；代碼大小寫不同算同一個場地', () => {
    const plan = planOf([
      RENT,
      { ...RENT, planLabel: '固定攤', min: '9000' },
      { ...RENT, venueCode: 'q3w8e5rt', venueName: '一中街' },
      { ...CLEANING, venueCode: 'K7M2P9QA' },
    ]);
    expect(plan.rows.map((r) => [r.row_no, r.raw.plan_label, r.raw.components.length])).toEqual([
      [2, '一般攤位', 2],
      [3, '固定攤', 1],
      [4, '一般攤位', 1],
    ]);
    expect([...plan.names]).toEqual([
      [2, '逢甲夜市・一般攤位'],
      [3, '逢甲夜市・固定攤'],
      [4, '一中街・一般攤位'],
    ]);
  });

  it('同一個方案名稱寫了好幾種品項 → 依品項分成幾個方案（名稱後面加上品項）', () => {
    const plan = planOf([
      { ...RENT, goodsScope: '食品攤' },
      { ...RENT, goodsScope: '非食品攤', min: '2500' },
      { ...CLEANING, goodsScope: '食品攤' },
    ]);
    expect(plan.rows.map((r) => [r.row_no, r.raw.goods_scope, r.raw.components.map((c) => c.component)])).toEqual([
      [2, 'food', ['rent', 'cleaning']],
      [3, 'non_food', ['rent']],
    ]);
    expect([...plan.names]).toEqual([
      [2, '逢甲夜市・一般攤位（食品攤）'],
      [3, '逢甲夜市・一般攤位（非食品攤）'],
    ]);
  });

  it('寫了好幾種品項、又有品項空白的列 → 分不出來，整組擋下（連同每一列的問題）', () => {
    const plan = planOf([{ ...RENT, goodsScope: '食品攤' }, { ...RENT, goodsScope: '飲料攤' }, { ...CLEANING, unit: '月租' }]);
    expect(plan.rows).toEqual([]);
    expect(plan.issues).toEqual([
      {
        rowNo: 2,
        rowNos: [2, 3, 4],
        name: '逢甲夜市・一般攤位',
        message: `寫了好幾種品項（食品攤、飲料攤），第 4 列的品項是空白，分不出來是哪一個方案；請每一列都寫品項；第 4 列：單位「月租」看不懂${UNIT_HELP}`,
      },
    ]);
    expect(plan.badLines).toBe(3);
  });

  it('依品項分開後，有問題的方案只擋那一個', () => {
    const plan = planOf([{ ...RENT, goodsScope: '食品攤' }, { ...RENT, goodsScope: '飲料攤', unit: '月租' }]);
    expect(plan.rows.map((r) => r.raw.goods_scope)).toEqual(['food']);
    expect(plan.issues).toEqual([{ rowNo: 3, name: '逢甲夜市・一般攤位（飲料攤）', message: `單位「月租」看不懂${UNIT_HELP}` }]);
  });

  it('費用項目最多 12 項', () => {
    expect(issuesOf(all(13, RENT))).toEqual(['費用項目最多 12 項（現在 13 項）']);
    expect(planOf(all(12, RENT)).rows[0].raw.components).toHaveLength(12);
  });
});

describe('合成方案：沒有代碼時用場地名稱分', () => {
  const RENT_BY_NAME: Values = { planLabel: '一般攤位', component: '攤位租金', min: '3000', unit: '元／每月' };
  const CLEANING_BY_NAME: Values = { ...RENT_BY_NAME, component: '清潔費', min: '200' };

  it('行政區只寫在其中一列也可以（臺中市中區＝中區）', () => {
    const plan = planOf([
      { ...RENT_BY_NAME, venueName: '第二市場', district: '臺中市中區' },
      { ...CLEANING_BY_NAME, venueName: '第二市場' },
      { ...CLEANING_BY_NAME, component: '管理費', venueName: '第二市場', district: '中區' },
    ]);
    expect(plan.issues).toEqual([]);
    expect(plan.rows.map((r) => [r.row_no, r.raw.venue_name, r.raw.district_name, r.raw.components.length])).toEqual([
      [2, '第二市場', '臺中市中區', 3],
    ]);
  });

  it('名稱一樣、行政區不一樣 → 不同的場地（名稱後面加上行政區）；有列沒寫行政區 → 分不出來，整組擋下', () => {
    const plan = planOf([
      { ...RENT_BY_NAME, venueName: '第一市場', district: '中區' },
      { ...RENT_BY_NAME, venueName: '第一市場', district: '豐原區' },
      { ...CLEANING_BY_NAME, venueName: '第一市場', district: '豐原區' },
    ]);
    expect(plan.rows.map((r) => [r.row_no, r.raw.district_name, r.raw.components.length])).toEqual([
      [2, '中區', 1],
      [3, '豐原區', 2],
    ]);
    expect([...plan.names]).toEqual([
      [2, '第一市場（中區）・一般攤位'],
      [3, '第一市場（豐原區）・一般攤位'],
    ]);

    const blocked = planOf([
      { ...RENT_BY_NAME, venueName: '第一市場', district: '中區' },
      { ...RENT_BY_NAME, venueName: '第一市場', district: '豐原區' },
      { ...CLEANING_BY_NAME, venueName: '第一市場' },
    ]);
    expect(blocked.rows).toEqual([]);
    expect(blocked.issues).toEqual([
      {
        rowNo: 2,
        rowNos: [2, 3, 4],
        name: '第一市場・一般攤位',
        message:
          '場地名稱都是「第一市場」，寫了好幾個行政區（中區、豐原區），第 4 列的行政區是空白，分不出來是哪一個場地；請每一列都寫行政區（或場地代碼）',
      },
    ]);
    expect(blocked.badLines).toBe(3);
  });

  it('有代碼的列和沒有代碼的列名稱一樣 → 可能是同一個場地，兩邊都擋下；行政區不一樣就分得開', () => {
    const plan = planOf([RENT, { ...CLEANING_BY_NAME, venueName: '逢甲夜市' }]);
    const message =
      '場地名稱都是「逢甲夜市」，第 2 列有寫場地代碼、第 3 列沒有，可能是同一個場地；同一個場地的每一列請都寫場地代碼（不是同一個場地的話，請每一列都寫行政區）';
    expect(plan.rows).toEqual([]);
    expect(plan.issues).toEqual([
      { rowNo: 2, name: '逢甲夜市・一般攤位', message },
      { rowNo: 3, name: '逢甲夜市・一般攤位', message },
    ]);

    const apart = planOf([
      { ...RENT, venueName: '第一市場', district: '中區' },
      { ...CLEANING_BY_NAME, venueName: '第一市場', district: '豐原區' },
    ]);
    expect(apart.issues).toEqual([]);
    expect(apart.rows.map((r) => r.row_no)).toEqual([2, 3]);
  });
});

describe('合成方案：沒寫場地或方案名稱的列（試算表的合併儲存格）', () => {
  const tail =
    '看起來是接著上面的方案（試算表的合併儲存格存成 CSV 會變成這樣）；同一個方案的每一列都要寫場地和方案名稱，這個方案先不匯入';
  const ITEM: Values = { component: '清潔費', min: '200', unit: '元／每月' };

  it('接在一個方案後面 → 那個方案整個擋下（不自動往下填：猜錯會把費用加到別的方案）', () => {
    const plan = planOf([RENT, ITEM, { ...ITEM, component: '管理費', min: '300' }]);
    const message = `第 3、4 列沒有寫場地和方案名稱，${tail}`;
    expect(plan.rows).toEqual([]);
    expect(plan.issues).toEqual([{ rowNo: 2, rowNos: [2, 3, 4], name: '逢甲夜市・一般攤位', message }]);
    expect(plan.badLines).toBe(3);
    expect(plan.preview).toEqual([{ rowNo: 2, rowNos: [2, 3, 4], name: '逢甲夜市・一般攤位', ok: false, detail: message }]);
  });

  it('只沒寫場地或只沒寫方案名稱、寫了的部分和上一列一樣，也算接著上一列', () => {
    expect(issuesOf([RENT, { ...ITEM, planLabel: '一般攤位' }])).toEqual([`第 3 列沒有寫場地，${tail}`]);
    expect(issuesOf([RENT, { ...ITEM, venueCode: 'k7m2p9qa' }])).toEqual([`第 3 列沒有寫方案名稱，${tail}`]);
    expect(issuesOf([RENT, { ...ITEM, venueName: '逢甲夜市' }, { ...ITEM, componentNote: '字'.repeat(101) }])).toEqual([
      `第 3、4 列沒有寫場地或方案名稱，${tail}；第 4 列：項目備註最多 100 字（現在 101 字）`,
    ]);
  });

  it('和上一列的方案對不起來、或前面沒有方案 → 自己一筆（上一列的方案照常匯入）', () => {
    const missingBoth = '缺少場地：請填「場地代碼」或「場地名稱」；缺少方案名稱（例：一般攤位、固定攤）';
    const plan = planOf([ITEM, RENT, { ...ITEM, planLabel: '固定攤' }, { ...RENT, planLabel: '攤'.repeat(61) }, ITEM]);
    expect(plan.rows.map((r) => r.row_no)).toEqual([3]);
    expect(plan.issues.map((i) => [i.rowNo, i.name, i.message])).toEqual([
      [2, '（沒有場地）・（沒有方案名稱）', missingBoth],
      [4, '（沒有場地）・固定攤', '缺少場地：請填「場地代碼」或「場地名稱」'],
      [5, `逢甲夜市・${'攤'.repeat(61)}`, '方案名稱最多 60 字（現在 61 字）'],
      [6, '（沒有場地）・（沒有方案名稱）', missingBoth],
    ]);
  });
});

const rent = (patch: Partial<ExportFeeComponent> = {}): ExportFeeComponent => ({
  component: 'rent',
  amountMin: 3000,
  amountMax: 3000,
  pctMin: null,
  pctMax: null,
  unit: 'per_month',
  refundable: false,
  note: null,
  ...patch,
});

/** 匯出檔的一個方案（預設：現行、沒有結束日、一個攤位租金） */
function exportedPlan(patch: Partial<ExportFeePlan>): ExportFeePlan {
  return {
    venueShortId: 'k7m2p9qa',
    venueName: '逢甲夜市',
    districtName: '西屯區',
    validFrom: '2026-01-01',
    validUntil: null,
    verificationLevel: 'staff_verified',
    verifiedOn: '2026-12-01',
    sourceTitle: '實地訪查',
    sourceUrl: null,
    planLabel: '一般攤位',
    goodsScope: 'any',
    stallWidthM: null,
    stallDepthM: null,
    sizeNote: null,
    powerAvailable: null,
    waterAvailable: null,
    restrictions: null,
    note: null,
    components: [rent()],
    ...patch,
  };
}

const exportFile = (plans: ExportFeePlan[]) => toCsvText([EXPORT_HEADERS.fees, ...plans.flatMap((p) => feePlanRecords(p, TODAY))]);

describe('匯出檔原樣匯入', () => {
  it('現行、沒有結束日的方案：內容和匯出的一樣；已結束、還沒開始、有結束日、沒有費用項目、舊的抽成寫法擋下', () => {
    const file = exportFile([
      // 第 2–6 列
      exportedPlan({
        goodsScope: 'food',
        stallWidthM: 2.5,
        stallDepthM: 2,
        sizeNote: '靠走道',
        powerAvailable: true,
        waterAvailable: false,
        restrictions: '不可明火',
        note: '=每月 5 日前繳',
        components: [
          rent({ amountMin: 2000, amountMax: 3000 }),
          rent({ component: 'cleaning', amountMin: 200, amountMax: 200, note: '含垃圾袋' }),
          rent({ component: 'electricity', amountMin: 6, amountMax: 6, unit: 'per_kwh' }),
          rent({ component: 'deposit', amountMin: 6000, amountMax: 6000, unit: 'one_time', refundable: true }),
          rent({ component: 'commission', amountMin: null, amountMax: null, pctMin: 5, pctMax: 8, unit: null }),
        ],
      }),
      // 第 7 列：同名、另一種品項
      exportedPlan({
        goodsScope: 'drink',
        validFrom: '2026-03-01',
        components: [rent({ component: 'deposit', amountMin: 6000, amountMax: 6000, unit: 'one_time', refundable: false })],
      }),
      exportedPlan({ planLabel: '空方案', components: [] }), // 第 8 列
      // 第 9–10 列：同名同品項、已結束的舊價格
      exportedPlan({
        goodsScope: 'food',
        validFrom: '2025-01-01',
        validUntil: '2026-01-01',
        components: [rent({ amountMin: 1800, amountMax: 1800 }), rent({ component: 'cleaning', amountMin: 150, amountMax: 150 })],
      }),
      exportedPlan({ planLabel: '夜間攤', validFrom: '2026-12-20' }), // 第 11 列
      exportedPlan({ planLabel: '季節攤', validUntil: '2027-02-01' }), // 第 12 列
      exportedPlan({
        planLabel: '舊抽成',
        components: [rent({ component: 'commission', amountMin: null, amountMax: null, pctMin: 5, pctMax: 5, unit: 'per_month' })],
      }), // 第 13 列
    ]);
    const r = prepareFeeImport(file, TODAY);
    if (!r.ok) throw new Error(r.message);
    const { plan } = r;
    expect(plan.totalRows).toBe(12);
    const ref = { venue_short_id: 'k7m2p9qa', venue_name: '逢甲夜市', district_name: '西屯區' };
    const amount = { pct_min: null, pct_max: null, refundable: false, note: null };
    expect(plan.rows).toEqual([
      {
        row_no: 2,
        raw: {
          ...ref,
          plan_label: '一般攤位',
          goods_scope: 'food',
          stall_width_m: 2.5,
          stall_depth_m: 2,
          size_note: '靠走道',
          power_available: true,
          water_available: false,
          restrictions: '不可明火',
          note: '=每月 5 日前繳',
          components: [
            { ...amount, component: 'rent', amount_min: 2000, amount_max: 3000, unit: 'per_month' },
            { ...amount, component: 'cleaning', amount_min: 200, amount_max: null, unit: 'per_month', note: '含垃圾袋' },
            { ...amount, component: 'electricity', amount_min: 6, amount_max: null, unit: 'per_kwh' },
            { ...amount, component: 'deposit', amount_min: 6000, amount_max: null, unit: 'one_time', refundable: true },
            { component: 'commission', amount_min: null, amount_max: null, pct_min: 5, pct_max: 8, unit: null, refundable: false, note: null },
          ],
        },
      },
      {
        row_no: 7,
        raw: {
          ...ref,
          plan_label: '一般攤位',
          goods_scope: 'drink',
          components: [{ ...amount, component: 'deposit', amount_min: 6000, amount_max: null, unit: 'one_time' }],
        },
      },
    ]);
    expect(plan.issues).toEqual([
      { rowNo: 8, name: '逢甲夜市・空方案', message: '請至少填一個費用項目（例：攤位租金）' },
      { rowNo: 9, rowNos: [9, 10], name: '逢甲夜市・一般攤位（食品攤）', message: '這個方案已經結束（狀態：已結束），匯入只新增現行的方案' },
      {
        rowNo: 11,
        name: '逢甲夜市・夜間攤',
        message: '這個方案還沒開始（狀態：還沒開始）；匯入的方案會從今天起有效，請等開始那天再匯入，或到場地管理頁處理',
      },
      {
        rowNo: 12,
        name: '逢甲夜市・季節攤',
        message: '有填適用迄日：匯入的方案沒有結束日，這個方案不匯入（有結束日的方案請到場地管理頁處理）',
      },
      { rowNo: 13, name: '逢甲夜市・舊抽成', message: '營業額抽成是百分比，不用寫計費週期：單位請寫「%（營業額）」或空白' },
    ]);
    expect([plan.okLines, plan.badLines]).toEqual([6, 6]);
    expect([...plan.names]).toEqual([
      [2, '逢甲夜市・一般攤位（食品攤）'],
      [7, '逢甲夜市・一般攤位（飲料攤）'],
    ]);
    expect(plan.preview.find((p) => p.rowNo === 2)?.detail).toBe(
      '食品攤・攤位租金 NT$2,000–3,000／月、清潔費 NT$200／月、電費 NT$6／度、押金／保證金 NT$6,000（一次）・可退還、營業額抽成 5–8%',
    );
    expect(plan.hasPeriodColumns).toBe(true);
    expect(plan.ignoredColumns).toEqual(['可信度', '最後確認', '資料來源', '來源網址']);
  });

  it('同名同品項的新舊價格依適用期間分開；手打的列沒寫適用期間就分不出來，整組擋下', () => {
    const header = [...EXPORT_HEADERS.fees];
    const current = feePlanRecords(exportedPlan({}), TODAY);
    const old = feePlanRecords(exportedPlan({ validFrom: '2025-01-01', validUntil: '2026-01-01', components: [rent({ amountMin: 1800 })] }), TODAY);
    const hand = ['k7m2p9qa', '逢甲夜市', '西屯區', '一般攤位', '不限品項', '清潔費', '200', '', '元／每月'];
    const records = [...current, ...old, hand].map((cells, i) => ({ rowNo: i + 2, cells }));

    const split = planFeeImport(header, records.slice(0, 2), TODAY);
    if (!split.ok) throw new Error(split.message);
    expect(split.plan.rows.map((x) => x.row_no)).toEqual([2]);
    expect(split.plan.issues.map((i) => [i.rowNo, i.message])).toEqual([[3, '這個方案已經結束（狀態：已結束），匯入只新增現行的方案']]);

    const mixed = planFeeImport(header, records, TODAY);
    if (!mixed.ok) throw new Error(mixed.message);
    expect(mixed.plan.rows).toEqual([]);
    expect(mixed.plan.issues).toEqual([
      {
        rowNo: 2,
        rowNos: [2, 3, 4],
        name: '逢甲夜市・一般攤位',
        message:
          '第 4 列的適用起日、適用迄日、狀態是空白，但這個方案在檔案裡有 2 個不同的適用期間（例如已結束的舊價格和現行的價格），分不出來是哪一個；請照匯出檔每一列都寫，或刪掉不要的列',
      },
    ]);
  });

  it('狀態被改成看不懂的字、適用起日看不懂或還沒到 → 擋下並說明', () => {
    const header = [...TEMPLATE, '適用起日', '適用迄日', '狀態'];
    const line = (rowNo: number, values: Values, from: string, until: string, state: string): CsvRecord => ({
      rowNo,
      cells: [...rec(values, rowNo).cells, from, until, state],
    });
    const r = planFeeImport(
      header,
      [
        line(2, RENT, '2026-01-01', '', '進行中'),
        line(3, RENT, '明年', '', '現行'),
        line(4, RENT, '2026/12/5', '', '現行'),
        line(5, RENT, '2026/12/4', '', ''),
        line(6, { ...RENT, planLabel: '固定攤' }, '', '', ''),
      ],
      TODAY,
    );
    if (!r.ok) throw new Error(r.message);
    expect(r.plan.issues.map((i) => [i.rowNo, i.message])).toEqual([
      [2, '狀態「進行中」看不懂（匯出檔的寫法是現行、已結束、還沒開始；這一欄不會匯入，可以清空）'],
      [3, '適用起日「明年」看不懂（這一欄不會匯入，可以清空，或寫成 2026-12-04）'],
      [4, '適用起日 2026-12-05 還沒到；匯入的方案會從今天起有效，請等那天再匯入，或到場地管理頁處理'],
    ]);
    expect(r.plan.rows.map((x) => x.row_no)).toEqual([5, 6]);
  });
});

describe('planFeeImport、摘要', () => {
  it(`預覽只放前 ${IMPORT_PREVIEW_ROWS} 項（含有問題的），全部的列都會檢查`, () => {
    const lines = Array.from({ length: 30 }, (_, i): Values => ({ ...RENT, planLabel: `方案${i + 1}`, unit: i % 10 === 9 ? '月租' : '元／每月' }));
    const plan = planOf(lines);
    expect(plan.preview).toHaveLength(IMPORT_PREVIEW_ROWS);
    expect(plan.preview[0]).toEqual({ rowNo: 2, rowNos: [2], name: '逢甲夜市・方案1', ok: true, detail: '不限品項・攤位租金 NT$3,000／月' });
    expect(plan.preview[9]).toMatchObject({ rowNo: 11, ok: false, detail: `單位「月租」看不懂${UNIT_HELP}` });
    expect(plan.rows).toHaveLength(27);
    expect(plan.issues.map((i) => i.rowNo)).toEqual([11, 21, 31]);
    expect(plan.hasPeriodColumns).toBe(false);
    expect(feePlanSummary(plan)).toEqual({
      headline: '共 30 列：可以匯入 27 個方案（27 列）、有問題 3 列（不會匯入）',
      notes: [
        '場地找不到、同名的場地不只一個，或那個場地已經有同名、同品項的現行方案，要匯入時才知道：那個方案不會新增，會列在結果裡（要改價請到場地管理頁修改那個方案）。',
        '匯入的方案從今天起有效，都是「待驗證」：已發佈的場地會列在「待更新清單」，草稿場地在場地管理頁看；確認過再按「確認資料仍正確」。',
      ],
      canImport: true,
    });
  });

  it('摘要的列數是檔案的列數（一個方案好幾列）', () => {
    const plan = planOf([RENT, CLEANING, { ...RENT, planLabel: '固定攤', unit: '月租' }]);
    expect(feePlanSummary(plan).headline).toBe('共 3 列：可以匯入 1 個方案（2 列）、有問題 1 列（不會匯入）');
    // 伺服器只知道每個方案的第一列：結果畫面用這張表寫出整個方案是哪幾列；只有一列的方案、問題不記
    expect([...plan.rowNos]).toEqual([[2, [2, 3]]]);
    expect(plan.issues).toEqual([{ rowNo: 4, name: '逢甲夜市・固定攤', message: `單位「月租」看不懂${UNIT_HELP}` }]);
    expect(feePlanSummary(planOf([RENT, CLEANING])).headline).toBe('共 2 列：可以匯入 1 個方案（2 列）');
  });

  it('費用項目的白話：和場地頁一樣的金額寫法', () => {
    const base = { amount_min: null, amount_max: null, pct_min: null, pct_max: null, unit: null, refundable: false, note: null };
    expect(feeComponentText({ ...base, component: 'rent', amount_min: 2000, amount_max: 3000, unit: 'per_month' })).toBe(
      '攤位租金 NT$2,000–3,000／月',
    );
    expect(feeComponentText({ ...base, component: 'deposit', amount_min: 6000, unit: 'one_time', refundable: true })).toBe(
      '押金／保證金 NT$6,000（一次）・可退還',
    );
    expect(feeComponentText({ ...base, component: 'deposit', amount_min: 6000, unit: 'one_time' })).toBe('押金／保證金 NT$6,000（一次）・不退還');
    expect(feeComponentText({ ...base, component: 'commission', pct_min: 5, pct_max: 8 })).toBe('營業額抽成 5–8%');
    expect(feeComponentText({ ...base, component: 'commission', pct_min: 5 })).toBe('營業額抽成 5%');
    expect(feeComponentText({ ...base, component: 'electricity', amount_min: 6, unit: 'per_kwh' })).toBe('電費 NT$6／度');
  });

  it('沒有可以匯入的方案；有匯出檔的欄位時多一行說明', () => {
    const r = prepareFeeImport(exportFile([exportedPlan({ validUntil: '2026-12-01' })]), TODAY);
    if (!r.ok) throw new Error(r.message);
    const s = feePlanSummary(r.plan);
    expect(s.headline).toBe('共 1 列，沒有可以匯入的方案（原因列在下面）');
    expect(s.canImport).toBe(false);
    expect(s.notes).toContain('「適用起日」「適用迄日」「狀態」不會匯入，只用來分開同名的新舊方案、擋掉已結束和還沒開始的方案（匯入的方案從今天起有效）。');
    expect(s.notes).toContain('這些欄位不會匯入：可信度、最後確認、資料來源、來源網址。');
  });

  it('整個檔案的問題：空白、只有標題、欄位對不上', () => {
    expect(prepareFeeImport('', TODAY)).toEqual({
      ok: false,
      message: `第 1 列要是欄位名稱（例：${FEE_IMPORT_TEMPLATE_HEADER}），現在是空白的。`,
    });
    expect(prepareFeeImport(`${FEE_IMPORT_TEMPLATE_HEADER}\r\n`, TODAY)).toEqual({ ok: false, message: '檔案沒有資料（只有標題列）。' });
    const sessionsFile = prepareFeeImport(`${EXPORT_HEADERS.sessions.join(',')}\r\nk7m2p9qa,逢甲夜市,西屯區,夜市,每天,17:00,01:00,,,,現行,本站確認,,,\r\n`, TODAY);
    expect(sessionsFile.ok ? null : sessionsFile.message).toMatch(/^找不到「方案」欄/);
    const wide = prepareFeeImport(`${Array.from({ length: 101 }, (_, i) => `c${i}`).join(',')}\r\n`, TODAY);
    expect(wide).toEqual({ ok: false, message: '第 1 列超過 100 欄，看起來不是攤位費的 CSV。' });
  });
});
