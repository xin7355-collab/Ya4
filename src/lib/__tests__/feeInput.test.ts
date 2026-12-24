/**
 * 新增攤位費表單：金額／百分比／尺寸輸入、費用項目的增刪改、檢查規則、送出內容、預覽、回傳解析。
 * 規則要與伺服器 admin_add_fee_plan 一致（supabase/tests/87_admin_add_fee_plan.sql）。
 */
import { describe, expect, it } from '@jest/globals';

import {
  AddedFeePlanFormatError,
  FEE_PLAN_LIMITS,
  addComponentDraft,
  countFeePlanErrors,
  emptyNewFeePlanForm,
  feePlanDraftPreview,
  isPercentKind,
  parseAddedFeePlan,
  parseAmountInput,
  parsePercentInput,
  parseSizeInput,
  removeComponentDraft,
  triStateToValue,
  unitOptionsFor,
  updateComponentDraft,
  validateNewFeePlan,
  type FeeComponentDraft,
  type NewFeePlanForm,
} from '@/lib/feeInput';

const VENUE = '8a6e0f6c-0000-4000-8000-000000000011';
const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00

function comp(patch: Partial<FeeComponentDraft> = {}): FeeComponentDraft {
  return { key: 'c1', component: 'rent', min: '3000', max: '', unit: 'per_month', refundable: false, note: '', ...patch };
}

function form(patch: Partial<NewFeePlanForm> = {}): NewFeePlanForm {
  return {
    ...emptyNewFeePlanForm(),
    planLabel: '一般攤位',
    components: [comp()],
    method: 'phone',
    ...patch,
  };
}

function okRequest(f: NewFeePlanForm, opts: Partial<Parameters<typeof validateNewFeePlan>[2]> = {}) {
  const v = validateNewFeePlan(VENUE, f, { now: NOW, ...opts });
  if (!v.ok) throw new Error(`預期通過，實際錯誤：${JSON.stringify(v.errors)}`);
  return v.request;
}

function errorsOf(f: NewFeePlanForm, opts: Partial<Parameters<typeof validateNewFeePlan>[2]> = {}) {
  const v = validateNewFeePlan(VENUE, f, { now: NOW, ...opts });
  if (v.ok) throw new Error('預期有錯誤，實際通過');
  return v.errors;
}

describe('parseAmountInput（金額，新台幣元整數）', () => {
  it.each([
    ['3000', 3000],
    ['3,000', 3000],
    ['３０００', 3000],
    ['３，０００', 3000],
    ['NT$3,000', 3000],
    ['nt$ 3000', 3000],
    ['$3000', 3000],
    ['＄3000', 3000],
    ['3000元', 3000],
    ['3000 元', 3000],
    [' 800 ', 800],
    ['0', 0],
    ['0300', 300],
    ['3000.0', 3000],
    ['10000000', 10_000_000],
  ])('「%s」→ %s', (raw, value) => {
    expect(parseAmountInput(raw)).toEqual({ ok: true, value });
  });

  it.each(['', '   ', '　'])('空白「%s」＝沒有填（null）', (raw) => {
    expect(parseAmountInput(raw)).toEqual({ ok: true, value: null });
  });

  it.each([
    ['3000.5', '整數'],
    ['0.5', '整數'],
    ['10000001', '10,000,000'],
    ['-100', '看不懂'],
    ['三千', '看不懂'],
    ['1.5萬', '看不懂'],
    ['3000/月', '看不懂'],
    ['NT$', '看不懂'],
    ['1e5', '看不懂'],
    ['3..0', '看不懂'],
  ])('「%s」不收（訊息含「%s」）', (raw, hint) => {
    const r = parseAmountInput(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(hint);
  });
});

describe('parsePercentInput（百分比 0–100，最多小數 2 位）', () => {
  it.each([
    ['5', 5],
    ['5%', 5],
    ['5 %', 5],
    ['５％', 5],
    ['7.5', 7.5],
    ['12.25', 12.25],
    ['7.50', 7.5],
    ['0', 0],
    ['100', 100],
  ])('「%s」→ %s', (raw, value) => {
    expect(parsePercentInput(raw)).toEqual({ ok: true, value });
  });

  it('空白＝沒有填', () => {
    expect(parsePercentInput(' ')).toEqual({ ok: true, value: null });
  });

  it.each([
    ['12.345', '小數 2 位'],
    ['100.01', '0–100'],
    ['150', '0–100'],
    ['-5', '看不懂'],
    ['五', '看不懂'],
    ['%', '看不懂'],
  ])('「%s」不收（訊息含「%s」）', (raw, hint) => {
    const r = parsePercentInput(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(hint);
  });
});

describe('parseSizeInput（公尺，0.1–99.9，最多小數 1 位）', () => {
  it.each([
    ['2', 2],
    ['2.5', 2.5],
    ['２．５', 2.5],
    ['1.80', 1.8],
    ['1.8m', 1.8],
    ['1.8 M', 1.8],
    ['1.8公尺', 1.8],
    ['0.1', 0.1],
    ['99.9', 99.9],
  ])('「%s」→ %s', (raw, value) => {
    expect(parseSizeInput(raw)).toEqual({ ok: true, value });
  });

  it('空白＝沒有填', () => {
    expect(parseSizeInput('')).toEqual({ ok: true, value: null });
  });

  it.each([
    ['180', '不是 180 公分'],
    ['180cm', '不是 180 公分'],
    ['180 公分', '不是 180 公分'],
    ['100', '不是 180 公分'],
    ['0', '至少 0.1'],
    ['0.05', '小數 1 位'],
    ['1.75', '小數 1 位'],
    ['2x3', '看不懂'],
    ['m', '看不懂'],
  ])('「%s」不收（訊息含「%s」）', (raw, hint) => {
    const r = parseSizeInput(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(hint);
  });
});

describe('項目與單位', () => {
  it('只有營業額抽成用百分比', () => {
    expect(isPercentKind('commission')).toBe(true);
    expect(isPercentKind('rent')).toBe(false);
    expect(isPercentKind(null)).toBe(false);
  });

  it('每度電、每盞燈只給電費；抽成沒有單位', () => {
    expect(unitOptionsFor('electricity')).toEqual(expect.arrayContaining(['per_kwh', 'per_lamp', 'per_month']));
    expect(unitOptionsFor('water')).not.toContain('per_kwh');
    expect(unitOptionsFor('rent')).not.toContain('per_lamp');
    expect(unitOptionsFor('rent')[0]).toBe('per_month');
    expect(unitOptionsFor('commission')).toEqual([]);
  });

  it('有／沒有／不知道 → true／false／null（不知道不能變成沒有）', () => {
    expect(triStateToValue('yes')).toBe(true);
    expect(triStateToValue('no')).toBe(false);
    expect(triStateToValue('unknown')).toBeNull();
  });
});

describe('費用項目的增、刪、改', () => {
  it('新表單：一列空白項目、有電有水預設「不知道」、品項不限', () => {
    const f = emptyNewFeePlanForm();
    expect(f.components).toHaveLength(1);
    expect(f.components[0]).toMatchObject({ key: 'c1', component: null, unit: null, refundable: false });
    expect(f.power).toBe('unknown');
    expect(f.water).toBe('unknown');
    expect(f.goodsScope).toBe('any');
  });

  it('加一列用新的 key；刪過的編號不重用；最多 12 列', () => {
    let list = addComponentDraft(emptyNewFeePlanForm().components);
    expect(list.map((d) => d.key)).toEqual(['c1', 'c2']);
    list = removeComponentDraft(list, 'c1');
    list = addComponentDraft(list);
    expect(list.map((d) => d.key)).toEqual(['c2', 'c3']);
    for (let i = 0; i < 20; i++) list = addComponentDraft(list);
    expect(list).toHaveLength(FEE_PLAN_LIMITS.components);
    expect(new Set(list.map((d) => d.key)).size).toBe(FEE_PLAN_LIMITS.components);
  });

  it('至少留一列', () => {
    const one = emptyNewFeePlanForm().components;
    expect(removeComponentDraft(one, 'c1')).toHaveLength(1);
  });

  it('改數字只動那一列', () => {
    const list = addComponentDraft([comp()]);
    const next = updateComponentDraft(list, 'c2', { min: '50' });
    expect(next[0]).toEqual(list[0]);
    expect(next[1]?.min).toBe('50');
  });

  it('從租金換成抽成：數字清空、單位清掉（3000 元不會變成 3000%）', () => {
    const [d] = updateComponentDraft([comp()], 'c1', { component: 'commission' });
    expect(d).toMatchObject({ component: 'commission', min: '', max: '', unit: null, refundable: false });
  });

  it('租金換成管理費：數字與單位保留', () => {
    const [d] = updateComponentDraft([comp({ max: '3500' })], 'c1', { component: 'management' });
    expect(d).toMatchObject({ component: 'management', min: '3000', max: '3500', unit: 'per_month' });
  });

  it('電費選了每度電，換成水費：單位清掉要重選', () => {
    const [d] = updateComponentDraft([comp({ component: 'electricity', min: '6', unit: 'per_kwh' })], 'c1', {
      component: 'water',
    });
    expect(d).toMatchObject({ component: 'water', min: '6', unit: null });
  });

  it('押金：預設可退還、單位預設一次性；換成別的項目就不可退還', () => {
    const [dep] = updateComponentDraft([comp({ component: null, unit: null, min: '5000' })], 'c1', {
      component: 'deposit',
    });
    expect(dep).toMatchObject({ component: 'deposit', refundable: true, unit: 'one_time', min: '5000' });
    const [rent] = updateComponentDraft([dep as FeeComponentDraft], 'c1', { component: 'rent' });
    expect(rent).toMatchObject({ component: 'rent', refundable: false, unit: 'one_time' });
  });

  it('押金已經選了單位就不改', () => {
    const [dep] = updateComponentDraft([comp({ unit: 'per_month' })], 'c1', { component: 'deposit' });
    expect(dep?.unit).toBe('per_month');
  });

  it('選同一個項目不清任何東西', () => {
    const [d] = updateComponentDraft([comp({ component: 'deposit', refundable: false })], 'c1', { component: 'deposit' });
    expect(d?.refundable).toBe(false);
  });
});

describe('validateNewFeePlan', () => {
  it('最少的內容：名稱、一個項目、確認方式', () => {
    const req = okRequest(form());
    expect(req).toEqual({
      venueId: VENUE,
      plan: {
        plan_label: '一般攤位',
        goods_scope: 'any',
        stall_width_m: null,
        stall_depth_m: null,
        size_note: null,
        power_available: null,
        water_available: null,
        restrictions: null,
        note: null,
        components: [
          {
            component: 'rent',
            amount_min: 3000,
            amount_max: null,
            pct_min: null,
            pct_max: null,
            unit: 'per_month',
            refundable: false,
            note: null,
          },
        ],
      },
      method: 'phone',
      evidenceUrl: null,
    });
  });

  it('完整內容：文字去頭尾空白、有／沒有電水、尺寸、範圍、押金、抽成依順序送出', () => {
    const req = okRequest(
      form({
        planLabel: '  固定攤  ',
        goodsScope: 'food',
        stallWidth: '２．５',
        stallDepth: '1.8m',
        sizeNote: ' 角落攤位稍大 ',
        power: 'yes',
        water: 'no',
        restrictions: ' 不可用明火 ',
        note: ' 過年另計 ',
        components: [
          comp({ key: 'c1', min: 'NT$3,000', max: '3,500', note: ' 依位置 ' }),
          comp({ key: 'c2', component: 'deposit', min: '5000', unit: 'one_time', refundable: true }),
          comp({ key: 'c3', component: 'commission', min: '5', max: '8%', unit: null }),
          comp({ key: 'c4', component: 'cleaning', min: '50', max: '50', unit: 'per_operating_day', refundable: true }),
        ],
        method: 'official_notice',
        evidenceUrl: ' https://example.gov.tw/notice ',
      }),
    );
    expect(req.plan).toMatchObject({
      plan_label: '固定攤',
      goods_scope: 'food',
      stall_width_m: 2.5,
      stall_depth_m: 1.8,
      size_note: '角落攤位稍大',
      power_available: true,
      water_available: false,
      restrictions: '不可用明火',
      note: '過年另計',
    });
    expect(req.plan.components).toEqual([
      { component: 'rent', amount_min: 3000, amount_max: 3500, pct_min: null, pct_max: null, unit: 'per_month', refundable: false, note: '依位置' },
      { component: 'deposit', amount_min: 5000, amount_max: null, pct_min: null, pct_max: null, unit: 'one_time', refundable: true, note: null },
      { component: 'commission', amount_min: null, amount_max: null, pct_min: 5, pct_max: 8, unit: null, refundable: false, note: null },
      // 上限等於下限＝固定金額（送 null）；不是押金的「可退還」不送
      { component: 'cleaning', amount_min: 50, amount_max: null, pct_min: null, pct_max: null, unit: 'per_operating_day', refundable: false, note: null },
    ]);
    expect(req.method).toBe('official_notice');
    expect(req.evidenceUrl).toBe('https://example.gov.tw/notice');
  });

  it('只有官方公告送網址：選電話後藏起來的網址不送', () => {
    const req = okRequest(form({ method: 'onsite', evidenceUrl: 'https://example.gov.tw/x' }));
    expect(req.evidenceUrl).toBeNull();
  });

  it('百分比 0 與金額 0 都可以（免費、不抽成）', () => {
    const req = okRequest(form({ components: [comp({ min: '0' }), comp({ key: 'c2', component: 'commission', min: '0', unit: null })] }));
    expect(req.plan.components.map((c) => [c.amount_min, c.pct_min])).toEqual([
      [0, null],
      [null, 0],
    ]);
  });

  it('方案名稱必填、最多 60 字（emoji 算 1 字）', () => {
    expect(errorsOf(form({ planLabel: '   ' })).fields.planLabel).toContain('方案名稱');
    expect(okRequest(form({ planLabel: '攤'.repeat(60) })).plan.plan_label).toHaveLength(60);
    expect(okRequest(form({ planLabel: '🍢'.repeat(60) })).plan.plan_label).toBe('🍢'.repeat(60));
    expect(errorsOf(form({ planLabel: '攤'.repeat(61) })).fields.planLabel).toContain('60');
  });

  it('寬、深要一起填，錯誤標在空的那格', () => {
    expect(errorsOf(form({ stallWidth: '2' })).fields).toEqual({ stallDepth: expect.stringContaining('一起填') });
    expect(errorsOf(form({ stallDepth: '2' })).fields).toEqual({ stallWidth: expect.stringContaining('一起填') });
    expect(errorsOf(form({ stallWidth: '180', stallDepth: '2' })).fields).toEqual({
      stallWidth: expect.stringContaining('公分'),
    });
  });

  it('文字上限：尺寸說明 100、限制 500、備註 500、項目備註 100', () => {
    expect(okRequest(form({ sizeNote: '字'.repeat(100), restrictions: '字'.repeat(500), note: '字'.repeat(500) })).plan).toMatchObject({
      size_note: '字'.repeat(100),
    });
    const e = errorsOf(
      form({
        sizeNote: '字'.repeat(101),
        restrictions: '字'.repeat(501),
        note: '字'.repeat(501),
        components: [comp({ note: '字'.repeat(101) })],
      }),
    );
    expect(Object.keys(e.fields).sort()).toEqual(['note', 'restrictions', 'sizeNote']);
    expect(e.components.c1).toEqual({ note: expect.stringContaining('100') });
    expect(countFeePlanErrors(e)).toBe(4);
  });

  it('限制只有空白＝沒有提供（null），不會送出空字串', () => {
    expect(okRequest(form({ restrictions: ' \n ' })).plan.restrictions).toBeNull();
  });

  it('費用項目錯誤依 key 標出，其他列沒錯就不出現', () => {
    const e = errorsOf(
      form({
        components: [
          comp({ key: 'c1' }),
          comp({ key: 'c2', component: null, min: '', unit: null }),
          comp({ key: 'c5', min: '3000', max: '2000', unit: null }),
          comp({ key: 'c6', component: 'commission', min: '', max: '200', unit: null }),
        ],
      }),
    );
    expect(e.fields).toEqual({});
    expect(e.components.c1).toBeUndefined();
    // 還沒選項目：畫面上只有項目選單，只報這一個錯（不連金額一起報）
    expect(e.components.c2).toEqual({ component: '請選費用項目' });
    expect(e.components.c5).toEqual({ max: '最高不能小於最低', unit: '請選計費單位' });
    expect(e.components.c6).toEqual({ min: '請填百分比', max: expect.stringContaining('0–100') });
    expect(countFeePlanErrors(e)).toBe(5);
  });

  it('單位不適用（舊資料或程式錯）也擋下', () => {
    const e = errorsOf(form({ components: [comp({ component: 'water', unit: 'per_kwh' })] }));
    expect(e.components.c1?.unit).toContain('重選');
  });

  it('沒有項目、超過 12 項', () => {
    expect(errorsOf(form({ components: [] })).fields.components).toContain('至少');
    const many = Array.from({ length: 13 }, (_, i) => comp({ key: `c${i + 1}` }));
    expect(errorsOf(form({ components: many })).fields.components).toContain('12');
    const twelve = many.slice(0, 12);
    expect(okRequest(form({ components: twelve })).plan.components).toHaveLength(12);
  });

  it('確認方式必選；官方公告要 https 網址', () => {
    expect(errorsOf(form({ method: null })).fields.method).toContain('確認');
    expect(errorsOf(form({ method: 'official_notice', evidenceUrl: '' })).fields.evidenceUrl).toBeTruthy();
    expect(errorsOf(form({ method: 'official_notice', evidenceUrl: 'http://x.tw' })).fields.evidenceUrl).toContain('https://');
  });

  describe('同名方案（手機上先擋，伺服器 PT409 也會擋）', () => {
    const existing = [
      { planLabel: '一般攤位', goodsScope: 'any' as const, validUntil: null },
      { planLabel: '舊方案', goodsScope: 'any' as const, validUntil: '2026-12-03' },
      { planLabel: '未來方案 ', goodsScope: 'food' as const, validUntil: null },
    ];

    it('同名同品項、還有效 → 擋，並指向那個方案的「修改這個方案」（價錢改了不是新增）', () => {
      const msg = errorsOf(form(), { existing, now: NOW }).fields.planLabel;
      expect(msg).toContain('已經有「一般攤位」（不限品項）');
      expect(msg).toContain('「修改這個方案」');
    });

    it('名稱去頭尾空白後比對', () => {
      const e = errorsOf(form({ planLabel: '未來方案', goodsScope: 'food' }), { existing, now: NOW });
      expect(e.fields.planLabel).toContain('食品攤');
    });

    it('品項不同、已結束（到今天為止）的方案 → 可以', () => {
      okRequest(form({ goodsScope: 'food' }), { existing, now: NOW });
      okRequest(form({ planLabel: '舊方案' }), { existing, now: NOW });
    });

    it('沒有傳現有方案就不檢查（交給伺服器）', () => {
      okRequest(form());
    });
  });
});

describe('feePlanDraftPreview（送出前的白話預覽）', () => {
  it('空白表單：沒有名稱、不知道有沒有電水（不顯示成「無」）', () => {
    const p = feePlanDraftPreview(emptyNewFeePlanForm());
    expect(p.title).toBeNull();
    expect(p.meta).toBe('不限品項');
    expect(p.utilities.map((u) => u.label)).toEqual(['電：未提供資料', '水：未提供資料']);
    expect(p.restrictions).toBeNull();
    expect(p.note).toBeNull();
    expect(p.components).toEqual([{ key: 'c1', label: '（還沒選項目）', amount: null, extra: null }]);
  });

  it('跟詳情頁同一套寫法：固定金額、範圍、抽成、押金可退還', () => {
    const p = feePlanDraftPreview(
      form({
        goodsScope: 'drink',
        stallWidth: '2',
        stallDepth: '1.5',
        sizeNote: '靠走道',
        power: 'yes',
        water: 'no',
        restrictions: ' 不可用明火 ',
        note: ' 過年期間另計 ',
        components: [
          comp({ key: 'c1', min: '3000' }),
          comp({ key: 'c2', component: 'management', min: '600', max: '800', unit: 'per_month', note: '依位置' }),
          comp({ key: 'c3', component: 'commission', min: '5', max: '8', unit: null }),
          comp({ key: 'c4', component: 'deposit', min: '5000', unit: 'one_time', refundable: true }),
        ],
      }),
    );
    expect(p.title).toBe('一般攤位');
    expect(p.meta).toBe('飲料攤・2×1.5 公尺・靠走道');
    expect(p.utilities.map((u) => u.label)).toEqual(['有電', '無水']);
    expect(p.restrictions).toBe('不可用明火');
    expect(p.note).toBe('過年期間另計');
    expect(p.components).toEqual([
      { key: 'c1', label: '攤位租金', amount: 'NT$3,000／月', extra: null },
      { key: 'c2', label: '管理費', amount: 'NT$600–800／月', extra: '依位置' },
      { key: 'c3', label: '營業額抽成', amount: '營業額 5–8%', extra: null },
      { key: 'c4', label: '押金／保證金', amount: 'NT$5,000（一次）', extra: '可退還' },
    ]);
  });

  it('還沒選單位、數字看不懂、最高小於最低', () => {
    const p = feePlanDraftPreview(
      form({
        components: [
          comp({ key: 'c1', unit: null }),
          comp({ key: 'c2', min: '三千' }),
          comp({ key: 'c3', min: '3000', max: '100' }),
        ],
      }),
    );
    expect(p.components.map((c) => c.amount)).toEqual(['NT$3,000（還沒選單位）', null, null]);
  });

  it('尺寸只填一邊不顯示', () => {
    expect(feePlanDraftPreview(form({ stallWidth: '2' })).meta).toBe('不限品項');
  });
});

describe('parseAddedFeePlan', () => {
  const raw = {
    id: '0d7b5a0e-1111-4000-8000-000000000001',
    venue_id: VENUE,
    version: 1,
    plan_label: '一般攤位',
    goods_scope: 'food',
    stall_width_m: 2.5,
    stall_depth_m: 1.8,
    size_note: null,
    power_available: true,
    water_available: null,
    restrictions: '不可用明火',
    note: null,
    valid_from: '2026-12-03',
    source_id: '0d7b5a0e-2222-4000-8000-000000000002',
    verification_level: 'staff_verified',
    verified_at: '2026-12-03T04:00:00.123456+00:00',
    components: [
      {
        id: '0d7b5a0e-3333-4000-8000-000000000003',
        component: 'rent',
        amount_min: 3000,
        amount_max: null,
        pct_min: null,
        pct_max: null,
        unit: 'per_month',
        refundable: false,
        note: null,
      },
      {
        id: '0d7b5a0e-4444-4000-8000-000000000004',
        component: 'commission',
        amount_min: null,
        amount_max: null,
        pct_min: 5,
        pct_max: 8,
        unit: null,
        refundable: false,
        note: '依營業額',
      },
    ],
  };

  it('解析伺服器回傳；固定金額的上限補成下限（不顯示成「起」）', () => {
    const p = parseAddedFeePlan(raw);
    expect(p).toMatchObject({
      id: raw.id,
      venueId: VENUE,
      planLabel: '一般攤位',
      goodsScope: 'food',
      stallWidthM: 2.5,
      stallDepthM: 1.8,
      sizeNote: null,
      powerAvailable: true,
      waterAvailable: null,
      restrictions: '不可用明火',
      validFrom: '2026-12-03',
      verificationLevel: 'staff_verified',
    });
    expect(p.components).toEqual([
      { id: raw.components[0]?.id, component: 'rent', amountMin: 3000, amountMax: 3000, pctMin: null, pctMax: null, unit: 'per_month', refundable: false, note: null },
      { id: raw.components[1]?.id, component: 'commission', amountMin: null, amountMax: null, pctMin: 5, pctMax: 8, unit: 'per_month', refundable: false, note: '依營業額' },
    ]);
  });

  it.each([
    ['不是物件', null],
    ['id 不是 uuid', { ...raw, id: 'x' }],
    ['品項範圍不認得', { ...raw, goods_scope: 'snack' }],
    ['有電是字串', { ...raw, power_available: 'true' }],
    ['寬度是字串', { ...raw, stall_width_m: '2.5' }],
    ['日期格式不對', { ...raw, valid_from: '2026/12/03' }],
    ['可信度不認得', { ...raw, verification_level: 'gold' }],
    ['沒有項目', { ...raw, components: [] }],
    ['項目不是陣列', { ...raw, components: {} }],
    ['項目種類不認得', { ...raw, components: [{ ...raw.components[0], component: 'tips' }] }],
    ['金額與百分比都有', { ...raw, components: [{ ...raw.components[0], pct_min: 5 }] }],
    ['金額與百分比都沒有', { ...raw, components: [{ ...raw.components[0], amount_min: null }] }],
    ['金額沒有單位', { ...raw, components: [{ ...raw.components[0], unit: null }] }],
    ['單位不認得', { ...raw, components: [{ ...raw.components[0], unit: 'per_hour' }] }],
    ['可退還不是布林', { ...raw, components: [{ ...raw.components[0], refundable: null }] }],
  ])('%s → 格式錯誤', (_name, bad) => {
    expect(() => parseAddedFeePlan(bad)).toThrow(AddedFeePlanFormatError);
  });
});
