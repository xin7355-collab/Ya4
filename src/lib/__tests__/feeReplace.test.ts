/**
 * 修改攤位費（改價／更正）：帶入表單、不能修改的原因、檢查規則、送出內容、快速日期、回傳解析、成功說明。
 * 規則要與伺服器 admin_replace_fee_plan 一致（supabase/tests/82_admin_replace_fee_plan.sql）。
 */
import { describe, expect, it } from '@jest/globals';

import { DATE_FORMAT_ERROR } from '@/lib/dateInput';
import { periodsOverlap } from '@/lib/datetime';
import { updateComponentDraft, type NewFeePlanForm } from '@/lib/feeInput';
import {
  ReplacedFeePlanFormatError,
  countReplaceErrors,
  editBlockReason,
  effectiveDateShortcuts,
  feePlanToForm,
  parseReplacedFeePlan,
  replaceOutcomeLines,
  validateReplaceFeePlan,
  type ReplaceChoice,
  type ValidateReplaceOptions,
} from '@/lib/feeReplace';
import type { StallFeeComponent, StallFeePlan } from '@/types/domain';

const VENUE = '8a6e0f6c-0000-4000-8000-000000000011';
const PLAN_ID = '8a6e0f6c-0000-4000-8000-0000000000a1';
const OTHER_ID = '8a6e0f6c-0000-4000-8000-0000000000a2';
const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00

function rent(patch: Partial<StallFeeComponent> = {}): StallFeeComponent {
  return {
    id: 'k1',
    component: 'rent',
    amountMin: 3000,
    amountMax: 3000,
    pctMin: null,
    pctMax: null,
    unit: 'per_month',
    refundable: false,
    note: null,
    ...patch,
  };
}

function plan(patch: Partial<StallFeePlan> = {}): StallFeePlan {
  return {
    id: PLAN_ID,
    venueId: VENUE,
    planLabel: '一般攤位',
    locationTier: 'standard',
    goodsScope: 'any',
    stallWidthM: 2.5,
    stallDepthM: 2,
    sizeNote: null,
    validFrom: '2026-06-01',
    validUntil: null,
    observedAt: null,
    verifiedAt: '2026-11-20T02:00:00Z',
    verificationLevel: 'staff_verified',
    source: null,
    note: null,
    powerAvailable: true,
    waterAvailable: null,
    restrictions: null,
    components: [
      rent(),
      rent({ id: 'k2', component: 'deposit', amountMin: 5000, amountMax: 5000, unit: 'one_time', refundable: true, note: '退攤時退還' }),
    ],
    version: 3,
    ...patch,
  };
}

/** 原本的方案帶進表單、把租金改成 3,500、選好確認方式（＝一份會通過的修改） */
function editedForm(original: StallFeePlan = plan(), patch: Partial<NewFeePlanForm> = {}): NewFeePlanForm {
  const f = feePlanToForm(original);
  return {
    ...f,
    components: updateComponentDraft(f.components, 'c1', { min: '3,500' }),
    method: 'phone',
    ...patch,
  };
}

const CHANGE = (effectiveFrom: string): ReplaceChoice => ({ mode: 'change', effectiveFrom });
const CORRECT: ReplaceChoice = { mode: 'correct', effectiveFrom: '' };

function run(
  choice: ReplaceChoice,
  original: StallFeePlan = plan(),
  form: NewFeePlanForm = editedForm(original),
  opts: Partial<ValidateReplaceOptions> = {},
) {
  return validateReplaceFeePlan(original, form, choice, { now: NOW, ...opts });
}

function okRequest(...args: Parameters<typeof run>) {
  const v = run(...args);
  if (!v.ok) throw new Error(`預期通過，實際錯誤：${JSON.stringify(v.errors)}`);
  return v.request;
}

function errorsOf(...args: Parameters<typeof run>) {
  const v = run(...args);
  if (v.ok) throw new Error('預期有錯誤，實際通過');
  return v.errors;
}

describe('feePlanToForm（把現有方案帶進表單）', () => {
  it('固定金額的上限留白、押金保留可退還、有沒有電水轉成三選一、確認方式要重選', () => {
    expect(feePlanToForm(plan())).toEqual({
      planLabel: '一般攤位',
      goodsScope: 'any',
      stallWidth: '2.5',
      stallDepth: '2',
      sizeNote: '',
      power: 'yes',
      water: 'unknown',
      restrictions: '',
      note: '',
      components: [
        { key: 'c1', component: 'rent', min: '3000', max: '', unit: 'per_month', refundable: false, note: '' },
        { key: 'c2', component: 'deposit', min: '5000', max: '', unit: 'one_time', refundable: true, note: '退攤時退還' },
      ],
      method: null,
      evidenceUrl: '',
    });
  });

  it('範圍金額帶上限；抽成用百分比、不帶占位的單位；非押金一律不可退還；文字欄位原樣帶入', () => {
    const f = feePlanToForm(
      plan({
        powerAvailable: false,
        waterAvailable: true,
        sizeNote: '轉角較大',
        restrictions: '不可用明火',
        note: '週末另計',
        stallWidthM: null,
        stallDepthM: null,
        components: [
          rent({ amountMin: 2000, amountMax: 3000, refundable: true }),
          rent({ id: 'k3', component: 'commission', amountMin: null, amountMax: null, pctMin: 5, pctMax: 8, unit: 'per_month' }),
          rent({ id: 'k4', component: 'commission', amountMin: null, amountMax: null, pctMin: 6, pctMax: 6 }),
        ],
      }),
    );
    expect(f).toMatchObject({
      power: 'no',
      water: 'yes',
      sizeNote: '轉角較大',
      restrictions: '不可用明火',
      note: '週末另計',
      stallWidth: '',
      stallDepth: '',
    });
    expect(f.components).toEqual([
      { key: 'c1', component: 'rent', min: '2000', max: '3000', unit: 'per_month', refundable: false, note: '' },
      { key: 'c2', component: 'commission', min: '5', max: '8', unit: null, refundable: false, note: '' },
      { key: 'c3', component: 'commission', min: '6', max: '', unit: null, refundable: false, note: '' },
    ]);
  });
});

describe('editBlockReason（不能在 App 修改的方案）', () => {
  it('現行與未來的一般方案可以改', () => {
    expect(editBlockReason(plan(), NOW)).toBeNull();
    expect(editBlockReason(plan({ validFrom: '2027-01-01' }), NOW)).toBeNull();
    // 結束日不含：12/04 結束＝今天（12/03）是最後一天，還能改
    expect(editBlockReason(plan({ validUntil: '2026-12-04' }), NOW)).toBeNull();
  });

  it('已結束的不能改', () => {
    expect(editBlockReason(plan({ validUntil: '2026-12-03' }), NOW)).toContain('已經結束');
  });

  it('費用項目超過 12 項（或沒有項目）表單放不下', () => {
    const many = Array.from({ length: 13 }, (_, i) => rent({ id: `k${i}` }));
    expect(editBlockReason(plan({ components: many }), NOW)).toContain('13 個費用項目');
    expect(editBlockReason(plan({ components: [] }), NOW)).toContain('0 個費用項目');
    expect(editBlockReason(plan({ components: many.slice(0, 12) }), NOW)).toBeNull();
  });

  it('租金按營業額比例、抽成用金額：表單會讀錯意思，不開放', () => {
    const pctRent = rent({ amountMin: null, amountMax: null, pctMin: 10, pctMax: 10 });
    expect(editBlockReason(plan({ components: [pctRent] }), NOW)).toBe(
      '「攤位租金」按營業額比例計價，App 的表單還不能修改這種寫法；要修改請 Claude 處理。',
    );
    const amountCommission = rent({ component: 'commission' });
    expect(editBlockReason(plan({ components: [amountCommission] }), NOW)).toContain('用金額計價');
  });
});

// periodsOverlap 已搬到 datetime.ts（攤位費與營業時段共用）；測試留在最早為它寫的這個檔案，
// 搬檔會被 floor-guard 逐檔計算成「斷言減少」（分不出搬家與刪除）。
describe('periodsOverlap（結束日不含，與 SQL daterange && 相同）', () => {
  it.each([
    [{ from: '2026-01-01', until: '2026-06-01' }, { from: '2026-06-01', until: null }, false],
    [{ from: '2026-01-01', until: '2026-06-02' }, { from: '2026-06-01', until: null }, true],
    [{ from: null, until: null }, { from: '2030-01-01', until: '2030-01-02' }, true],
    [{ from: null, until: '2026-01-01' }, { from: '2026-01-01', until: null }, false],
    [{ from: '2026-03-01', until: '2026-04-01' }, { from: '2026-01-01', until: '2026-12-31' }, true],
  ])('%o 與 %o → %s', (a, b, expected) => {
    expect(periodsOverlap(a, b)).toBe(expected);
    expect(periodsOverlap(b, a)).toBe(expected);
  });
});

describe('validateReplaceFeePlan：怎麼改', () => {
  it('沒選修改方式', () => {
    expect(errorsOf({ mode: null, effectiveFrom: '' }).fields.mode).toBe('請選要怎麼改：價錢或條件改了，還是原本就填錯了。');
  });

  it('已結束的方案：不論選什麼都擋', () => {
    const ended = plan({ validFrom: '2026-01-01', validUntil: '2026-12-03' });
    expect(errorsOf(CORRECT, ended).fields.mode).toContain('已經結束');
    expect(errorsOf(CHANGE('2026/12/1'), ended).fields.mode).toContain('已經結束');
  });

  it('改價：沒填日期、看不懂', () => {
    expect(errorsOf(CHANGE('')).fields.effectiveFrom).toBe('請填新價錢從哪一天開始（例：2027/1/1）。');
    expect(errorsOf(CHANGE('下週一')).fields.effectiveFrom).toBe(DATE_FORMAT_ERROR);
  });

  it('改價：生效日要晚於原本方案的開始日（同一天＝原本就填錯了）', () => {
    const msg = '要晚於原本方案的開始日（2026/06/01）；原本就填錯了，請選「原本就填錯了」。';
    expect(errorsOf(CHANGE('2026/6/1')).fields.effectiveFrom).toBe(msg);
    expect(errorsOf(CHANGE('2026/5/31')).fields.effectiveFrom).toBe(msg);
    expect(okRequest(CHANGE('2026/6/2')).effectiveFrom).toBe('2026-06-02');
  });

  it('改價：最晚一年內（今天＋365 天可以）', () => {
    expect(errorsOf(CHANGE('2027/12/4')).fields.effectiveFrom).toBe('最晚只能是一年內。');
    expect(okRequest(CHANGE('2027/12/3')).effectiveFrom).toBe('2027-12-03');
  });

  it('改價：要在原本方案結束之前（結束日不含）', () => {
    const until = plan({ validUntil: '2027-01-01' });
    expect(errorsOf(CHANGE('2027/1/1'), until).fields.effectiveFrom).toBe('要在這個方案結束（2026/12/31）之前。');
    expect(okRequest(CHANGE('2026/12/31'), until).effectiveFrom).toBe('2026-12-31');
  });

  it('改價：可以是過去的日期（事後才知道漲價）；沒寫年份照日期輸入的規則推算', () => {
    expect(okRequest(CHANGE('2026/11/1')).effectiveFrom).toBe('2026-11-01');
    expect(okRequest(CHANGE('1/1')).effectiveFrom).toBe('2027-01-01');
  });

  it('改價：原本沒有開始日（匯入的舊資料）→ 只看一年內與結束日', () => {
    expect(okRequest(CHANGE('2020/1/1'), plan({ validFrom: null })).effectiveFrom).toBe('2020-01-01');
  });

  it('改價成功：送出版本號、方案 id、新內容、確認方式', () => {
    const r = okRequest(CHANGE('2027/1/1'), plan(), editedForm(plan(), { method: 'official_notice', evidenceUrl: ' https://example.org/notice ' }));
    expect(r).toMatchObject({
      planId: PLAN_ID,
      version: 3,
      mode: 'change',
      effectiveFrom: '2027-01-01',
      method: 'official_notice',
      evidenceUrl: 'https://example.org/notice',
    });
    expect(r.plan.components[0]).toMatchObject({ component: 'rent', amount_min: 3500, amount_max: null });
    expect(r.plan.components[1]).toMatchObject({ component: 'deposit', amount_min: 5000, refundable: true });
  });

  it('更正：不看日期欄（藏起來的欄位不送出），生效日送 null', () => {
    const r = okRequest({ mode: 'correct', effectiveFrom: '看不懂的字' });
    expect(r).toMatchObject({ mode: 'correct', effectiveFrom: null, version: 3, planId: PLAN_ID });
  });

  it('更正：已結束前的最後一天、未來的方案都可以', () => {
    expect(okRequest(CORRECT, plan({ validUntil: '2026-12-04' })).mode).toBe('correct');
    expect(okRequest(CORRECT, plan({ validFrom: '2027-01-01' })).mode).toBe('correct');
  });
});

describe('validateReplaceFeePlan：內容', () => {
  it('內容跟原本一樣：兩種修改方式都擋，請改用「確認資料仍正確」', () => {
    const same = { ...feePlanToForm(plan()), method: 'phone' as const };
    const msg = '內容跟原本一樣。價錢沒變的話，請回場地管理頁用「確認資料仍正確」。';
    expect(errorsOf(CHANGE('2027/1/1'), plan(), same).fields.content).toBe(msg);
    const e = errorsOf(CORRECT, plan(), same);
    expect(e.fields.content).toBe(msg);
    // 不是欄位：不算進「還有 N 個地方要修改（標紅色的欄位）」
    expect(countReplaceErrors(e)).toBe(0);
  });

  it('只是寫法不同（3,000 與 3000、前後空白）也算一樣；只換確認方式也算一樣', () => {
    const f = feePlanToForm(plan());
    const reformatted: NewFeePlanForm = {
      ...f,
      planLabel: ' 一般攤位 ',
      components: updateComponentDraft(f.components, 'c1', { min: 'NT$3,000', max: '3000' }),
      method: 'official_notice',
      evidenceUrl: 'https://example.org/notice',
    };
    expect(errorsOf(CORRECT, plan(), reformatted).fields.content).toBeDefined();
  });

  it('改了任何一項內容就不擋（名稱、有沒有水、備註、刪掉押金）', () => {
    const f = { ...feePlanToForm(plan()), method: 'phone' as const };
    expect(run(CORRECT, plan(), { ...f, planLabel: '一般攤位（平日）' }).ok).toBe(true);
    expect(run(CORRECT, plan(), { ...f, water: 'yes' }).ok).toBe(true);
    expect(run(CORRECT, plan(), { ...f, note: '每月 5 日前繳' }).ok).toBe(true);
    expect(run(CORRECT, plan(), { ...f, components: f.components.slice(0, 1) }).ok).toBe(true);
  });

  it('方案內容的錯誤沿用新增的規則（表單錯誤＋怎麼改的錯誤一起列出、一起計數）', () => {
    const f = editedForm(plan(), { planLabel: '', method: null });
    const e = errorsOf({ mode: 'change', effectiveFrom: '' }, plan(), f);
    expect(e.fields).toMatchObject({
      planLabel: '請填方案名稱（例：一般攤位、固定攤）。',
      method: '請選這筆資料是怎麼確認的。',
      effectiveFrom: '請填新價錢從哪一天開始（例：2027/1/1）。',
    });
    expect(e.fields.content).toBeUndefined();
    expect(countReplaceErrors(e)).toBe(3);
  });

  it('費用項目的錯誤依項目列出', () => {
    const f = editedForm();
    const bad = { ...f, components: updateComponentDraft(f.components, 'c2', { min: '' }) };
    const e = errorsOf(CORRECT, plan(), bad);
    expect(e.components).toEqual({ c2: { min: '請填金額' } });
    expect(countReplaceErrors(e)).toBe(1);
  });
});

describe('validateReplaceFeePlan：和另一個同名同品項的方案期間重疊', () => {
  const fixed = (patch: Partial<StallFeePlan> = {}) =>
    plan({ id: OTHER_ID, planLabel: '固定攤', validFrom: '2026-01-01', validUntil: null, ...patch });

  it('改名成另一個現行方案的名稱 → 擋（兩種修改方式都是）', () => {
    const f = editedForm(plan(), { planLabel: '固定攤' });
    const existing = [plan(), fixed()];
    const msg = '這個場地已經有另一個「固定攤」（不限品項）的方案，期間會重疊。請換一個方案名稱，或改那一個方案。';
    expect(errorsOf(CORRECT, plan(), f, { existing }).fields.planLabel).toBe(msg);
    expect(errorsOf(CHANGE('2027/1/1'), plan(), f, { existing }).fields.planLabel).toBe(msg);
  });

  it('名稱前後空白不算不同（匯入的舊資料可能帶全形空白）', () => {
    const f = editedForm(plan(), { planLabel: '固定攤' });
    const existing = [fixed({ planLabel: '固定攤\u3000' })];
    expect(errorsOf(CORRECT, plan(), f, { existing }).fields.planLabel).toContain('期間會重疊');
  });

  it('要改的這個方案本身不算；品項範圍不同、期間不重疊（含剛好接著）都不擋', () => {
    const f = editedForm(plan(), { planLabel: '固定攤' });
    expect(run(CORRECT, plan(), editedForm(), { existing: [plan()] }).ok).toBe(true);
    expect(run(CORRECT, plan(), f, { existing: [fixed({ goodsScope: 'food' })] }).ok).toBe(true);
    // 另一個「固定攤」到 12/09 為止；改價從 12/10 開始＝剛好接著
    const endsBefore = [fixed({ validUntil: '2026-12-10' })];
    expect(run(CHANGE('2026/12/10'), plan(), f, { existing: endsBefore }).ok).toBe(true);
    expect(errorsOf(CHANGE('2026/12/9'), plan(), f, { existing: endsBefore }).fields.planLabel).toContain('期間會重疊');
    // 更正沿用原本的期間（6/1 起），和到 12/09 的「固定攤」重疊
    expect(errorsOf(CORRECT, plan(), f, { existing: endsBefore }).fields.planLabel).toContain('期間會重疊');
  });

  it('日期還有錯時不判斷重疊（不知道新期間）；名稱本身有錯時不再疊加', () => {
    const existing = [fixed()];
    const f = editedForm(plan(), { planLabel: '固定攤' });
    expect(errorsOf(CHANGE(''), plan(), f, { existing }).fields.planLabel).toBeUndefined();
    const tooLong = editedForm(plan(), { planLabel: '長'.repeat(61) });
    expect(errorsOf(CORRECT, plan(), tooLong, { existing: [fixed({ planLabel: '長'.repeat(61) })] }).fields.planLabel).toBe(
      '方案名稱最多 60 個字。',
    );
  });
});

describe('effectiveDateShortcuts（今天、下個月 1 日；只列能用的）', () => {
  it('一般情況', () => {
    expect(effectiveDateShortcuts(plan(), NOW)).toEqual([
      { label: '今天', value: '2026-12-03' },
      { label: '下個月 1 日', value: '2027-01-01' },
    ]);
    expect(effectiveDateShortcuts(plan({ validFrom: null }), new Date('2027-03-15T04:00:00Z'))[1]).toEqual({
      label: '下個月 1 日',
      value: '2027-04-01',
    });
  });

  it('今天才開始的方案不給「今天」；月底前就結束的方案不給「下個月 1 日」', () => {
    expect(effectiveDateShortcuts(plan({ validFrom: '2026-12-03' }), NOW).map((s) => s.label)).toEqual(['下個月 1 日']);
    expect(effectiveDateShortcuts(plan({ validUntil: '2027-01-01' }), NOW).map((s) => s.label)).toEqual(['今天']);
  });

  it('台灣時間跨日：UTC 12/03 16:00 已經是台灣 12/04', () => {
    expect(effectiveDateShortcuts(plan(), new Date('2026-12-03T16:00:00Z'))[0]?.value).toBe('2026-12-04');
  });
});

describe('parseReplacedFeePlan', () => {
  const raw = {
    id: '0d7b5a0e-1111-4000-8000-000000000001',
    venue_id: VENUE,
    version: 1,
    plan_label: '一般攤位',
    goods_scope: 'any',
    stall_width_m: 2.5,
    stall_depth_m: 2,
    size_note: null,
    power_available: true,
    water_available: null,
    restrictions: null,
    note: null,
    valid_from: '2027-01-01',
    valid_until: null,
    source_id: '0d7b5a0e-2222-4000-8000-000000000002',
    verification_level: 'staff_verified',
    verified_at: '2026-12-03T04:00:00.123456+00:00',
    components: [
      {
        id: '0d7b5a0e-3333-4000-8000-000000000003',
        component: 'rent',
        amount_min: 3500,
        amount_max: null,
        pct_min: null,
        pct_max: null,
        unit: 'per_month',
        refundable: false,
        note: null,
      },
    ],
    mode: 'change',
    replaced_id: PLAN_ID,
    replaced_until: '2027-01-01',
  };

  it('改價：解析新方案與原本方案的結束日', () => {
    expect(parseReplacedFeePlan(raw)).toMatchObject({
      id: raw.id,
      planLabel: '一般攤位',
      validFrom: '2027-01-01',
      validUntil: null,
      mode: 'change',
      replacedId: PLAN_ID,
      replacedUntil: '2027-01-01',
      components: [{ component: 'rent', amountMin: 3500, amountMax: 3500 }],
    });
  });

  it('更正：沿用的期間可以沒有開始日、有結束日', () => {
    const p = parseReplacedFeePlan({ ...raw, mode: 'correct', replaced_until: null, valid_from: null, valid_until: '2027-03-01' });
    expect(p).toMatchObject({ mode: 'correct', validFrom: null, validUntil: '2027-03-01', replacedUntil: null });
  });

  it.each([
    ['不是物件', 'x'],
    ['修改方式不認得', { ...raw, mode: 'update' }],
    ['改價沒有原本方案的結束日', { ...raw, replaced_until: null }],
    ['改價沒有新方案的開始日', { ...raw, valid_from: null }],
    ['更正卻有原本方案的結束日', { ...raw, mode: 'correct' }],
    ['被取代的方案 id 不是 uuid', { ...raw, replaced_id: 'abc' }],
    ['結束日格式不對', { ...raw, valid_until: '2027/03/01' }],
    ['其他欄位不對（沿用新增的檢查）', { ...raw, components: [] }],
    ['可信度不認得', { ...raw, verification_level: 'gold' }],
  ])('%s → 格式錯誤', (_name, bad) => {
    expect(() => parseReplacedFeePlan(bad)).toThrow(ReplacedFeePlanFormatError);
  });
});

describe('replaceOutcomeLines（成功畫面的說明）', () => {
  const base = parseReplacedFeePlan({
    id: '0d7b5a0e-1111-4000-8000-000000000001',
    venue_id: VENUE,
    plan_label: '一般攤位',
    goods_scope: 'any',
    stall_width_m: null,
    stall_depth_m: null,
    size_note: null,
    power_available: null,
    water_available: null,
    restrictions: null,
    note: null,
    valid_from: '2026-11-01',
    valid_until: null,
    verification_level: 'staff_verified',
    verified_at: '2026-12-03T04:00:00Z',
    components: [
      {
        id: '0d7b5a0e-3333-4000-8000-000000000003',
        component: 'rent',
        amount_min: 3500,
        amount_max: null,
        pct_min: null,
        pct_max: null,
        unit: 'per_month',
        refundable: false,
        note: null,
      },
    ],
    mode: 'change',
    replaced_id: PLAN_ID,
    replaced_until: '2026-11-01',
  });

  it('改價（過去的日期）：原本的到前一天、新的從生效日起', () => {
    expect(replaceOutcomeLines(base, NOW)).toEqual([
      '原本的價錢到 2026/10/31 為止，留著當紀錄。',
      '新的價錢：2026/11/01 起。',
    ]);
  });

  it('改價（未來的日期）：多一行提醒場地頁會先預告', () => {
    const future = { ...base, validFrom: '2027-01-01', replacedUntil: '2027-01-01', validUntil: '2027-07-01' };
    expect(replaceOutcomeLines(future, NOW)).toEqual([
      '原本的價錢到 2026/12/31 為止，留著當紀錄。',
      '新的價錢：2027/01/01 至 2027/06/30。',
      '在那之前場地頁還是原本的價錢，並先預告「自 2027/01/01 起調整」。',
    ]);
  });

  it('更正：填錯的不再出現、期間不變（沒有期間也講清楚）', () => {
    const corrected = { ...base, mode: 'correct' as const, replacedUntil: null, validFrom: '2026-06-01' };
    expect(replaceOutcomeLines(corrected, NOW)).toEqual([
      '原本填錯的內容已經換掉，場地頁不會再出現（修改紀錄裡查得到）。',
      '適用期間不變：2026/06/01 起。',
    ]);
    expect(replaceOutcomeLines({ ...corrected, validFrom: null }, NOW)[1]).toBe('適用期間不變：沒有限定期間。');
  });
});
