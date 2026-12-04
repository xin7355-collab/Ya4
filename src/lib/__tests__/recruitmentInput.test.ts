/**
 * 招商表單（新增、更新）：帶入現有內容、名額與應備文件解析、檢查規則、送出內容、重複與「內容沒改」、
 * 提醒、預覽、回傳解析。規則要與伺服器 private.parse_recruitment_input 一致
 * （supabase/tests/84_admin_recruitments.sql）。
 */
import { describe, expect, it } from '@jest/globals';

import {
  RECRUITMENT_LIMITS,
  SavedRecruitmentFormatError,
  countRecruitmentErrors,
  dateInputHint,
  emptyRecruitmentForm,
  isSameRecruitmentContent,
  levelOfMethod,
  parseQuotaInput,
  parseSavedRecruitment,
  recruitmentFormFrom,
  recruitmentPreview,
  recruitmentWarnings,
  splitDocuments,
  validateRecruitmentForm,
  type RecruitmentForm,
  type RecruitmentPayload,
} from '@/lib/recruitmentInput';
import type { Recruitment } from '@/types/domain';

const VENUE = '8a6e0f6c-0000-4000-8000-000000000011';
const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00
const LS = String.fromCharCode(0x2028); // Unicode 行分隔字元（從網頁複製的文字會帶）

const REC: Recruitment = {
  id: '8a6e0f6c-0000-4000-8000-000000000041',
  venueId: VENUE,
  status: 'open',
  applyFrom: '2026-12-10',
  applyUntil: '2027-01-01', // 最後一天 12/31
  deadlineAt: '2026-12-31T09:00:00+00:00', // 台灣 12/31 17:00
  resultAnnounceAt: '2027-01-05T02:30:00+00:00', // 台灣 1/5 10:30
  applyMethod: 'online_form',
  applyUrl: 'https://www.taichung.gov.tw/recruit',
  selection: 'lottery',
  quota: 30,
  goodsRestrictions: '限熟食',
  foodSafetyReq: null,
  requiredDocuments: ['身分證影本', '健康證明'],
  contactNote: '管理室 04-2222-0000',
  verificationLevel: 'staff_verified',
  verifiedAt: '2026-11-01T00:00:00Z',
  version: 3,
};

/** 與 REC 內容相同的表單（寫法故意不一樣：民國年、沒寫年份、多餘空白、項目符號） */
function filled(patch: Partial<RecruitmentForm> = {}): RecruitmentForm {
  return {
    ...emptyRecruitmentForm(),
    status: 'open',
    applyStart: '115/12/10',
    applyEnd: '12月31日',
    deadlineTime: '下午5時',
    resultDate: '2027/1/5',
    resultTime: '10:30',
    applyMethod: 'online_form',
    applyUrl: ' https://www.taichung.gov.tw/recruit ',
    selection: 'lottery',
    quota: '30攤',
    goodsRestrictions: '  限熟食  ',
    foodSafetyReq: '',
    requiredDocuments: '1. 身分證影本\n\n(2) 健康證明\n',
    contactNote: '管理室 04-2222-0000',
    method: 'phone',
    evidenceUrl: '',
    ...patch,
  };
}

const PAYLOAD: RecruitmentPayload = {
  status: 'open',
  apply_start: '2026-12-10',
  apply_end: '2026-12-31',
  deadline_taipei: '2026-12-31 17:00',
  result_announce_taipei: '2027-01-05 10:30',
  apply_method: 'online_form',
  apply_url: 'https://www.taichung.gov.tw/recruit',
  selection: 'lottery',
  quota: 30,
  goods_restrictions: '限熟食',
  food_safety_req: null,
  required_documents: ['身分證影本', '健康證明'],
  contact_note: '管理室 04-2222-0000',
};

function errorsOf(form: RecruitmentForm, opts: Partial<Parameters<typeof validateRecruitmentForm>[2]> = {}) {
  const v = validateRecruitmentForm(VENUE, form, { now: NOW, ...opts });
  if (v.ok) throw new Error('預期有錯誤');
  return v.errors;
}

function requestOf(form: RecruitmentForm, opts: Partial<Parameters<typeof validateRecruitmentForm>[2]> = {}) {
  const v = validateRecruitmentForm(VENUE, form, { now: NOW, ...opts });
  if (!v.ok) throw new Error(`預期通過：${JSON.stringify(v.errors)}`);
  return v;
}

describe('parseQuotaInput', () => {
  it('寬鬆輸入、嚴格送出', () => {
    expect(parseQuotaInput('')).toEqual({ ok: true, value: null });
    expect(parseQuotaInput('30')).toEqual({ ok: true, value: 30 });
    expect(parseQuotaInput('３０')).toEqual({ ok: true, value: 30 });
    expect(parseQuotaInput('30 攤')).toEqual({ ok: true, value: 30 });
    expect(parseQuotaInput('30個')).toEqual({ ok: true, value: 30 });
    expect(parseQuotaInput('1,000')).toEqual({ ok: true, value: 1000 });
    expect(parseQuotaInput('10000')).toEqual({ ok: true, value: 10000 });
    expect(parseQuotaInput('1')).toEqual({ ok: true, value: 1 });
  });

  it('不是 1–10000 的整數就擋下（多打一個 0 這類錯字）', () => {
    expect(parseQuotaInput('0')).toEqual({ ok: false, error: '名額要在 1–10000 之間' });
    expect(parseQuotaInput('10001')).toEqual({ ok: false, error: '名額要在 1–10000 之間' });
    for (const s of ['約30', '30-40', '3.5', '-3', '攤']) {
      expect(parseQuotaInput(s)).toEqual({ ok: false, error: '看不懂，請只填數字（例：30）' });
    }
  });
});

describe('splitDocuments', () => {
  it('一行一項：去空白、去項目符號、空行不算', () => {
    expect(splitDocuments('1. 身分證影本\n\n(2) 健康證明\n一、切結書\n・戶籍謄本\n- 照片\n（３）印章')).toEqual([
      '身分證影本',
      '健康證明',
      '切結書',
      '戶籍謄本',
      '照片',
      '印章',
    ]);
  });

  it('不是項目符號的數字留著（1.5吋照片、3個月內的謄本）', () => {
    expect(splitDocuments('1.5吋照片 2 張\n3個月內戶籍謄本')).toEqual(['1.5吋照片 2 張', '3個月內戶籍謄本']);
  });

  it('CRLF、Unicode 行分隔都算換行；一行裡的 tab 換成空白', () => {
    expect(splitDocuments(`身分證\r\n健康證明\r切結書${LS}照片`)).toEqual(['身分證', '健康證明', '切結書', '照片']);
    expect(splitDocuments('身分證\t影本')).toEqual(['身分證 影本']);
    expect(splitDocuments('  \n \t \n')).toEqual([]);
  });
});

describe('validateRecruitmentForm：新增', () => {
  it('空表單：只要求狀態與確認方式', () => {
    expect(errorsOf(emptyRecruitmentForm())).toEqual({
      status: '請選招商狀態。',
      method: '請選這筆資料是怎麼確認的。',
    });
  });

  it('只選狀態與確認方式就能送（其他都可以不填；整筆取代，每個欄位都送）', () => {
    const v = requestOf({ ...emptyRecruitmentForm(), status: 'not_announced', method: 'phone' });
    expect(v.request).toEqual({
      mode: 'add',
      venueId: VENUE,
      method: 'phone',
      evidenceUrl: null,
      recruitment: {
        status: 'not_announced',
        apply_start: null,
        apply_end: null,
        deadline_taipei: null,
        result_announce_taipei: null,
        apply_method: null,
        apply_url: null,
        selection: null,
        quota: null,
        goods_restrictions: null,
        food_safety_req: null,
        required_documents: [],
        contact_note: null,
      },
    });
    expect(v.unchanged).toBe(false);
  });

  it('完整內容 → 整理成伺服器格式（截止日＝報名結束日）', () => {
    expect(requestOf(filled()).request).toEqual({
      mode: 'add',
      venueId: VENUE,
      method: 'phone',
      evidenceUrl: null,
      recruitment: PAYLOAD,
    });
  });

  it('官方公告要附網址；其他確認方式不送藏起來的網址', () => {
    expect(errorsOf(filled({ method: 'official_notice' })).evidenceUrl).toBe('選「官方公告」時要附上公告網址。');
    const v = requestOf(filled({ method: 'official_notice', evidenceUrl: ' https://www.taichung.gov.tw/n/1 ' }));
    expect(v.request.evidenceUrl).toBe('https://www.taichung.gov.tw/n/1');
    expect(requestOf(filled({ method: 'onsite', evidenceUrl: 'https://x.example/' })).request.evidenceUrl).toBeNull();
  });

  it('報名期間：結束日不能早於開始日；截止時間要有結束日', () => {
    expect(errorsOf(filled({ applyEnd: '2026/12/9', deadlineTime: '' })).applyEnd).toBe('結束日不能早於開始日');
    expect(errorsOf(filled({ applyEnd: '', resultDate: '', resultTime: '' })).deadlineTime).toBe(
      '有截止時間要先填報名結束日（截止那天）',
    );
    // 開始日＝結束日（只有一天）可以
    const one = requestOf(filled({ applyStart: '2026/12/31', resultDate: '', resultTime: '' }));
    expect(one.request.recruitment).toMatchObject({ apply_start: '2026-12-31', apply_end: '2026-12-31' });
    // 只有結束日、沒有截止時間：結束日整天都能報名
    const endOnly = requestOf(filled({ applyStart: '', deadlineTime: '' }));
    expect(endOnly.request.recruitment).toMatchObject({ apply_start: null, apply_end: '2026-12-31', deadline_taipei: null });
  });

  it('結果公告：日期與時間要一起填；不能早於截止時間或報名開始日', () => {
    expect(errorsOf(filled({ resultTime: '' })).resultTime).toBe('請填幾點（公告沒寫時間就兩格都空白）');
    expect(errorsOf(filled({ resultDate: '' })).resultDate).toBe('請填公告日期');
    // 同一天、比截止早
    expect(errorsOf(filled({ resultDate: '2026/12/31', resultTime: '16:59' })).resultDate).toBe('結果公告不能早於截止時間');
    // 和截止同一刻可以（與資料表 CHECK result_announce_at >= deadline_at 相同）
    expect(requestOf(filled({ resultDate: '2026/12/31', resultTime: '17:00' })).request.recruitment.result_announce_taipei).toBe(
      '2026-12-31 17:00',
    );
    // 沒有截止時間時，至少不能早於開始日
    expect(errorsOf(filled({ deadlineTime: '', resultDate: '2026/12/9' })).resultDate).toBe('結果公告不能早於報名開始日');
  });

  it('常態招商沒有截止日（結束日或截止時間）', () => {
    const msg = '常態招商沒有截止日：有截止日請選「招商中」，或把報名結束日清掉。';
    expect(errorsOf(filled({ status: 'always_open' })).status).toBe(msg);
    expect(errorsOf(filled({ status: 'always_open', deadlineTime: '' })).status).toBe(msg);
    const ok = requestOf(filled({ status: 'always_open', applyEnd: '', deadlineTime: '', resultDate: '', resultTime: '' }));
    expect(ok.request.recruitment).toMatchObject({ status: 'always_open', apply_start: '2026-12-10', apply_end: null });
  });

  it('看不懂的日期、時間各自報在那一格', () => {
    const e = errorsOf(filled({ applyStart: '下週', deadlineTime: '24:00', resultDate: '2026/2/30', resultTime: '25:00' }));
    expect(e.applyStart).toMatch(/^看不懂/);
    expect(e.deadlineTime).toBe('沒有 24:00：當天最後一刻請寫 23:59');
    expect(e.resultDate).toBe('沒有這一天（2026 年 2 月 30 日）');
    expect(e.resultTime).toMatch(/^看不懂/);
  });

  it('報名網址：只收安全的 https://（與伺服器、公告網址同一套規則）', () => {
    const msg = '網址要以 https:// 開頭、不能有空白或帳號密碼（例：https://www.taichung.gov.tw/…）。';
    for (const url of [
      'http://www.taichung.gov.tw/',
      'www.taichung.gov.tw',
      'https://user:pass@www.taichung.gov.tw/',
      'https://www.taichung.gov.tw/a b',
      'https://www.taichung.gov.tw/a　b',
      'javascript:alert(1)',
      `https://x.example/${'a'.repeat(2048)}`,
    ]) {
      expect(errorsOf(filled({ applyUrl: url })).applyUrl).toBe(msg);
    }
    expect(requestOf(filled({ applyUrl: '' })).request.recruitment.apply_url).toBeNull();
  });

  it('名額、文字長度、應備文件的上限', () => {
    expect(errorsOf(filled({ quota: '0' })).quota).toBe('名額要在 1–10000 之間');
    const long = 'a'.repeat(RECRUITMENT_LIMITS.text + 1);
    const e = errorsOf(filled({ goodsRestrictions: long, foodSafetyReq: long, contactNote: long }));
    expect(e).toMatchObject({
      goodsRestrictions: '品項限制最多 500 個字。',
      foodSafetyReq: '食安要求最多 500 個字。',
      contactNote: '聯絡說明最多 500 個字。',
    });
    // 字數用 Unicode 字元算（emoji 算 1 個字，與 Postgres char_length 相同）
    expect(requestOf(filled({ goodsRestrictions: '🍢'.repeat(500) })).request.recruitment.goods_restrictions).toHaveLength(1000);

    const docs = (n: number) => Array.from({ length: n }, (_, i) => `文件${i + 1}`).join('\n');
    expect(requestOf(filled({ requiredDocuments: docs(20) })).request.recruitment.required_documents).toHaveLength(20);
    expect(errorsOf(filled({ requiredDocuments: docs(21) })).requiredDocuments).toBe('應備文件最多 20 項（一行一項）。');
    // 空行不算項數
    expect(requestOf(filled({ requiredDocuments: `${docs(20)}\n\n\n` })).request.recruitment.required_documents).toHaveLength(20);
    const doc100 = '證'.repeat(100);
    expect(requestOf(filled({ requiredDocuments: doc100 })).request.recruitment.required_documents).toEqual([doc100]);
    expect(errorsOf(filled({ requiredDocuments: `身分證\n${doc100}證` })).requiredDocuments).toBe(
      '第 2 項最多 100 個字（一行一項，說明可寫在品項限制或聯絡說明）。',
    );
  });

  it('和這個場地現有的某一筆完全一樣 → 先在手機上擋下（伺服器也會擋）', () => {
    const e = errorsOf(filled(), { existing: [REC] });
    expect(e).toEqual({
      form: '這個場地已經有一筆內容完全一樣的招商資訊，不用重複新增（要重新確認那一筆，請按它的「更新這筆」）。',
    });
    // 整筆的問題不算「標紅色的欄位」
    expect(countRecruitmentErrors(e)).toBe(0);
    expect(countRecruitmentErrors(errorsOf(emptyRecruitmentForm()))).toBe(2);
    // 只差一個欄位就不算重複
    expect(requestOf(filled({ quota: '31' }), { existing: [REC] }).request.mode).toBe('add');
  });
});

describe('validateRecruitmentForm：更新', () => {
  it('送出 id 與打開時的版本號', () => {
    const v = requestOf(filled({ status: 'full' }), { target: REC, existing: [REC] });
    expect(v.request).toEqual({
      mode: 'update',
      id: REC.id,
      version: 3,
      venueId: VENUE,
      method: 'phone',
      evidenceUrl: null,
      recruitment: { ...PAYLOAD, status: 'full' },
    });
    expect(v.unchanged).toBe(false);
  });

  it('內容沒改＝重新確認（自己那筆不算重複）', () => {
    const v = requestOf(filled(), { target: REC, existing: [REC] });
    expect(v.unchanged).toBe(true);
    expect(v.request.mode).toBe('update');
  });

  it('改成和另一筆一模一樣 → 擋下', () => {
    const other: Recruitment = { ...REC, id: '8a6e0f6c-0000-4000-8000-000000000049', status: 'closed' };
    expect(errorsOf(filled(), { target: other, existing: [REC, other] })).toEqual({
      form: '這個場地已經有另一筆內容完全一樣的招商資訊，不用改成一樣的。',
    });
  });
});

describe('recruitmentFormFrom（更新時帶入現有內容）', () => {
  it('帶入每一格；確認方式要重選；送出就是原本的內容（來回不變）', () => {
    const { form, notes } = recruitmentFormFrom(REC);
    expect(notes).toEqual([]);
    expect(form).toEqual({
      status: 'open',
      applyStart: '2026/12/10',
      applyEnd: '2026/12/31',
      deadlineTime: '17:00',
      resultDate: '2027/01/05',
      resultTime: '10:30',
      applyMethod: 'online_form',
      applyUrl: 'https://www.taichung.gov.tw/recruit',
      selection: 'lottery',
      quota: '30',
      goodsRestrictions: '限熟食',
      foodSafetyReq: '',
      requiredDocuments: '身分證影本\n健康證明',
      contactNote: '管理室 04-2222-0000',
      method: null,
      evidenceUrl: '',
    });
    const v = requestOf({ ...form, method: 'onsite' }, { target: REC, existing: [REC] });
    expect(v.request.recruitment).toEqual(PAYLOAD);
    expect(v.unchanged).toBe(true);
  });

  it('只有開始日、沒有期間的舊資料也能來回', () => {
    for (const r of [
      { ...REC, applyUntil: null, deadlineAt: null, resultAnnounceAt: null },
      { ...REC, applyFrom: null, applyUntil: null, deadlineAt: null, resultAnnounceAt: null, requiredDocuments: [] },
    ]) {
      const { form, notes } = recruitmentFormFrom(r);
      expect(notes).toEqual([]);
      expect(requestOf({ ...form, method: 'phone' }, { target: r }).unchanged).toBe(true);
    }
  });

  it('舊資料的截止日和報名期間對不上：以截止日為準，並說出來', () => {
    const noWindowEnd = recruitmentFormFrom({ ...REC, applyUntil: null });
    expect(noWindowEnd.form).toMatchObject({ applyEnd: '2026/12/31', deadlineTime: '17:00' });
    expect(noWindowEnd.notes).toEqual(['原本沒有報名結束日：表單把截止那天（2026/12/31）當成報名結束日。']);

    const mismatch = recruitmentFormFrom({ ...REC, applyUntil: '2027-01-11' });
    expect(mismatch.form.applyEnd).toBe('2026/12/31');
    expect(mismatch.notes).toEqual(['原本的截止日（2026/12/31）和報名期間最後一天（2027/01/10）不一樣：表單以截止日為準。']);
    // 送出的內容和原本不同（期間被改了），不算「內容沒改」
    const v = requestOf({ ...mismatch.form, method: 'phone' }, { target: { ...REC, applyUntil: '2027-01-11' } });
    expect(v.unchanged).toBe(false);
  });
});

describe('isSameRecruitmentContent', () => {
  it('舊資料文字帶空白也算相同（與伺服器去空白後比對相同）', () => {
    const legacy: Recruitment = { ...REC, goodsRestrictions: ' 限熟食\n', requiredDocuments: [' 身分證影本', '健康證明 '] };
    expect(isSameRecruitmentContent(PAYLOAD, legacy)).toBe(true);
  });

  it('時刻精確比對：舊資料帶秒數就不同；應備文件順序不同也不同', () => {
    expect(isSameRecruitmentContent(PAYLOAD, { ...REC, deadlineAt: '2026-12-31T09:00:30+00:00' })).toBe(false);
    expect(isSameRecruitmentContent(PAYLOAD, { ...REC, requiredDocuments: ['健康證明', '身分證影本'] })).toBe(false);
    expect(isSameRecruitmentContent(PAYLOAD, { ...REC, resultAnnounceAt: null })).toBe(false);
    expect(isSameRecruitmentContent({ ...PAYLOAD, deadline_taipei: null }, REC)).toBe(false);
  });
});

describe('recruitmentWarnings', () => {
  it('正常內容沒有提醒', () => {
    expect(recruitmentWarnings(filled(), NOW)).toEqual([]);
  });

  it('選「招商中」但期限已過（年份打錯最常見）', () => {
    const msg = '報名期限已經過了：存了公開頁會顯示「已截止」。確定還在招商的話，請檢查日期（年份）。';
    expect(recruitmentWarnings(filled({ applyStart: '', applyEnd: '2026/11/30', resultDate: '', resultTime: '' }), NOW)).toEqual([
      msg,
    ]);
    // 今天 10:00 截止、現在 12:00
    expect(recruitmentWarnings(filled({ applyStart: '', applyEnd: '2026/12/3', deadlineTime: '10:00' }), NOW)).toContain(msg);
    // 已截止的狀態本來就是截止，不提醒
    expect(recruitmentWarnings(filled({ status: 'closed', applyStart: '', applyEnd: '2026/11/30' }), NOW)).toEqual([]);
  });

  it('「招商中」沒有結束日：會一直顯示招商中', () => {
    expect(recruitmentWarnings(filled({ applyEnd: '', deadlineTime: '' }), NOW)).toEqual([
      '「招商中」但沒有報名結束日：公開頁會一直顯示「招商中」，招商結束時要記得回來改狀態。',
    ]);
    // 結束日看不懂時不重複提醒（錯誤已經在那一格）
    expect(recruitmentWarnings(filled({ applyEnd: '下週' }), NOW)).toEqual([]);
  });

  it('日期在一年以後、線上表單沒網址、聯絡說明有手機號碼', () => {
    expect(recruitmentWarnings(filled({ resultDate: '2028/1/5' }), NOW)).toEqual(['有日期在一年以後（2028/01/05），請確認年份。']);
    expect(recruitmentWarnings(filled({ applyUrl: ' ' }), NOW)).toEqual([
      '報名方式是線上表單，但沒有報名網址：有網址的話貼上，攤販才找得到表單。',
    ]);
    const mobile = '聯絡說明裡有手機號碼：請確認是主辦或管理單位公開的聯絡電話（不能放個人攤商的電話）。';
    for (const note of ['主辦人 0912-345-678', '0912345678', '０９１２ ３４５ ６７８']) {
      expect(recruitmentWarnings(filled({ contactNote: note }), NOW)).toEqual([mobile]);
    }
  });
});

describe('recruitmentPreview', () => {
  it('還沒選狀態 → null', () => {
    expect(recruitmentPreview(VENUE, emptyRecruitmentForm(), NOW)).toBeNull();
  });

  it('照實際會存的樣子（報名期間上界不含、時刻帶 +08:00、可信度依確認方式）', () => {
    const p = recruitmentPreview(VENUE, filled({ method: 'official_notice' }), NOW);
    expect(p).toMatchObject({
      venueId: VENUE,
      status: 'open',
      applyFrom: '2026-12-10',
      applyUntil: '2027-01-01',
      deadlineAt: '2026-12-31T17:00:00+08:00',
      resultAnnounceAt: '2027-01-05T10:30:00+08:00',
      applyUrl: 'https://www.taichung.gov.tw/recruit',
      quota: 30,
      goodsRestrictions: '限熟食',
      foodSafetyReq: null,
      requiredDocuments: ['身分證影本', '健康證明'],
      verificationLevel: 'official_confirmed',
      verifiedAt: NOW.toISOString(),
    });
  });

  it('看不懂的欄位先不顯示；不安全的網址不給按鈕', () => {
    const p = recruitmentPreview(VENUE, filled({ applyEnd: '下週', quota: '很多', applyUrl: 'http://x.example/' }), NOW);
    expect(p).toMatchObject({ applyUntil: null, deadlineAt: null, quota: null, applyUrl: null, applyFrom: '2026-12-10' });
  });
});

describe('dateInputHint、levelOfMethod', () => {
  it('日期格底下寫出完整日期；沒寫年份時說明當成哪一年', () => {
    expect(dateInputHint('1/10', NOW)).toBe('＝ 2027/1/10（日）（沒寫年份，當成 2027 年）');
    expect(dateInputHint('115/12/30', NOW)).toBe('＝ 2026/12/30（三）');
    expect(dateInputHint('', NOW)).toBeNull();
    expect(dateInputHint('下週', NOW)).toBeNull();
  });

  it('官方公告＝官方確認，其他＝人工確認（與 create_staff_source 相同）', () => {
    expect(levelOfMethod('official_notice')).toBe('official_confirmed');
    expect(levelOfMethod('phone')).toBe('staff_verified');
    expect(levelOfMethod('onsite')).toBe('staff_verified');
    expect(levelOfMethod(null)).toBe('staff_verified');
  });
});

describe('parseSavedRecruitment', () => {
  const SAVED = {
    id: REC.id,
    venue_id: VENUE,
    version: 4,
    status: 'open',
    apply_window: '[2026-12-10,2027-01-01)',
    deadline_at: '2026-12-31T09:00:00+00:00',
    result_announce_at: '2027-01-05T02:30:00+00:00',
    apply_method: 'online_form',
    apply_url: 'https://www.taichung.gov.tw/recruit',
    selection: 'lottery',
    quota: 30,
    goods_restrictions: '限熟食',
    food_safety_req: null,
    required_documents: ['身分證影本', '健康證明'],
    contact_note: '管理室 04-2222-0000',
    source_id: '8a6e0f6c-0000-4000-8000-000000000042',
    verification_level: 'staff_verified',
    verified_at: '2026-12-03T04:00:00+00:00',
  };

  it('伺服器實際存的值 → App 的 Recruitment（含新的版本號）', () => {
    expect(parseSavedRecruitment(SAVED)).toEqual({ ...REC, verifiedAt: SAVED.verified_at, version: 4 });
  });

  it('報名期間只有一邊或沒有', () => {
    expect(parseSavedRecruitment({ ...SAVED, apply_window: '(,2027-01-01)' })).toMatchObject({
      applyFrom: null,
      applyUntil: '2027-01-01',
    });
    expect(parseSavedRecruitment({ ...SAVED, apply_window: '[2026-12-10,)' })).toMatchObject({
      applyFrom: '2026-12-10',
      applyUntil: null,
    });
    expect(parseSavedRecruitment({ ...SAVED, apply_window: null })).toMatchObject({ applyFrom: null, applyUntil: null });
  });

  it('格式不對就丟出錯誤（不顯示猜出來的資料）', () => {
    for (const bad of [
      null,
      'x',
      { ...SAVED, id: 'nope' },
      { ...SAVED, venue_id: undefined },
      { ...SAVED, version: 0 },
      { ...SAVED, version: 1.5 },
      { ...SAVED, status: 'opened' },
      { ...SAVED, apply_window: 'empty' },
      { ...SAVED, apply_window: '[2026-12-10,2027-01-01' },
      { ...SAVED, apply_window: undefined },
      { ...SAVED, deadline_at: 'soon' },
      { ...SAVED, result_announce_at: 5 },
      { ...SAVED, apply_method: 'fax' },
      { ...SAVED, selection: '' },
      { ...SAVED, apply_url: 1 },
      { ...SAVED, quota: 2.5 },
      { ...SAVED, quota: '30' },
      { ...SAVED, goods_restrictions: undefined },
      { ...SAVED, contact_note: false },
      { ...SAVED, required_documents: null },
      { ...SAVED, required_documents: ['a', 1] },
      { ...SAVED, verification_level: 'trusted' },
      { ...SAVED, verified_at: null },
      { ...SAVED, verified_at: 'later' },
    ]) {
      expect(() => parseSavedRecruitment(bad)).toThrow(SavedRecruitmentFormatError);
    }
  });
});
