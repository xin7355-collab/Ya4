/**
 * App「休市」管理（src/lib/adminClosure.ts，APP_SPEC §4.10「休市」）：新增休市的日期解析（最後一天沒寫年份
 * 對第一天推算）、檢查（與伺服器 admin_add_closure 相同的順序與界線：已經過了、一年以後、超過 366 天）、
 * 和還沒結束的休市重疊、送出內容（last_day 一定送）、預覽與提醒、場地管理頁的清單、取消的確認對話框、
 * 回傳解析與結果文字；最後讀 migration 原始檔比對上限、訊息與原因的字（改了一邊沒改另一邊會失敗）。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { CLOSURE_REASONS } from '@/constants/kinds';
import {
  CLOSURE_END_MODES,
  CLOSURE_LIMITS,
  CLOSURE_REASON_CHOICES,
  ClosureResultFormatError,
  addedClosureDone,
  cancelClosureConfirmCopy,
  closureDateHints,
  closurePreview,
  closureWarnings,
  countClosureErrors,
  deletedClosureNotice,
  emptyClosureForm,
  findOverlappingClosure,
  managedClosureList,
  managedClosureRows,
  MANAGED_CLOSURES_COLLAPSED,
  parseAddedClosure,
  parseDeletedClosure,
  parseLastDayInput,
  validateClosureForm,
  type ClosureForm,
  type ManagedClosureRow,
} from '@/lib/adminClosure';
import { DATE_FORMAT_ERROR } from '@/lib/dateInput';
import { addDays } from '@/lib/datetime';
import type { VenueClosure } from '@/types/domain';

/** 台灣今天（星期五） */
const TODAY = '2026-12-04';
const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const CLOSURE_ID = '33333333-3333-4333-8333-333333333333';
const SOURCE_ID = '44444444-4444-4444-8444-444444444444';

/** 填好的表單（明年 1/10–1/12 整修，電話確認），每個測試只改要測的欄位 */
function form(patch: Partial<ClosureForm> = {}): ClosureForm {
  return {
    ...emptyClosureForm(),
    firstDay: '2027/1/10',
    lastDay: '2027/1/12',
    reason: 'renovation',
    method: 'phone',
    ...patch,
  };
}

function closure(id: string, from: string | null, until: string | null, extra: Partial<VenueClosure> = {}): VenueClosure {
  return { id, from, until, reason: 'other', note: null, ...extra };
}

/** 春節：2027/2/5（五）–2/9（二），資料庫的結束日不含 → until 2/10 */
const LUNAR = closure('lunar', '2027-02-05', '2027-02-10', { reason: 'lunar_new_year', note: '除夕到初四休市' });

function errorsOf(f: ClosureForm, existing: readonly VenueClosure[] = [], today = TODAY) {
  const v = validateClosureForm(VENUE_ID, f, existing, today);
  return v.ok ? {} : v.errors;
}

function requestOf(f: ClosureForm, existing: readonly VenueClosure[] = [], today = TODAY) {
  const v = validateClosureForm(VENUE_ID, f, existing, today);
  if (!v.ok) throw new Error(`預期通過，但有錯：${JSON.stringify(v.errors)}`);
  return v.request;
}

describe('選項與空表單', () => {
  it('原因選項涵蓋每一種原因各一次；提示寫出場地頁的字（「其他」只寫「休市」，請寫在公開說明）', () => {
    expect(CLOSURE_REASON_CHOICES.map((c) => c.value).sort()).toEqual(Object.keys(CLOSURE_REASONS).sort());
    for (const c of CLOSURE_REASON_CHOICES) expect(c.hint).toContain(`「${CLOSURE_REASONS[c.value].label}」`);
    expect(CLOSURE_REASON_CHOICES.find((c) => c.value === 'other')?.hint).toContain('公開說明');
  });

  it('最後一天兩種填法：寫日期、明確選「恢復日期未定」', () => {
    expect(CLOSURE_END_MODES.map((m) => [m.value, m.label])).toEqual([
      ['last_day', '寫最後一天'],
      ['open_ended', '恢復日期未定'],
    ]);
  });

  it('空表單：原因、確認方式不預設（一定要選），預設寫最後一天（空白不等於恢復日期未定）', () => {
    expect(emptyClosureForm()).toEqual({
      firstDay: '',
      endMode: 'last_day',
      lastDay: '',
      reason: null,
      note: '',
      method: null,
      evidenceUrl: '',
    });
    // 每次都是新的物件（表單 state 不會共用同一份）
    expect(emptyClosureForm()).not.toBe(emptyClosureForm());
  });
});

describe('parseLastDayInput：最後一天沒寫年份 → 第一天當天或之後最近的那一天', () => {
  it('長期整修 116/3/1–8/31：照離今天最近去猜會變成今年 8/31（早於第一天），對第一天推算是 2027/8/31', () => {
    expect(parseLastDayInput('8/31', '2027-03-01', TODAY)).toEqual({ ok: true, value: '2027-08-31', yearInferred: true });
  });

  it('跨年：12/30–1/3 → 隔年 1/3', () => {
    expect(parseLastDayInput('1/3', '2027-12-30', TODAY)).toEqual({ ok: true, value: '2028-01-03', yearInferred: true });
    expect(parseLastDayInput('1/3', '2026-12-30', TODAY)).toEqual({ ok: true, value: '2027-01-03', yearInferred: true });
  });

  it('只休一天：和第一天同一天', () => {
    expect(parseLastDayInput('2/5', '2027-02-05', TODAY)).toEqual({ ok: true, value: '2027-02-05', yearInferred: true });
    expect(parseLastDayInput('2月5日（五）', '2027-02-05', TODAY)).toEqual({
      ok: true,
      value: '2027-02-05',
      yearInferred: true,
    });
  });

  it('寫了年份照寫的（不推算；早於第一天交給檢查去說）', () => {
    expect(parseLastDayInput('2027/1/3', '2027-12-30', TODAY)).toEqual({ ok: true, value: '2027-01-03', yearInferred: false });
    expect(parseLastDayInput('116/1/3', '2027-12-30', TODAY)).toEqual({ ok: true, value: '2027-01-03', yearInferred: false });
  });

  it('第一天看不懂或沒填：照一般規則（離今天最近）', () => {
    expect(parseLastDayInput('1/3', null, TODAY)).toEqual({ ok: true, value: '2027-01-03', yearInferred: true });
  });

  it('空白、看不懂照原樣回傳', () => {
    expect(parseLastDayInput('', '2027-02-05', TODAY)).toEqual({ ok: true, value: null, yearInferred: false });
    expect(parseLastDayInput('  ', '2027-02-05', TODAY)).toEqual({ ok: true, value: null, yearInferred: false });
    expect(parseLastDayInput('下週', '2027-02-05', TODAY)).toEqual({ ok: false, error: DATE_FORMAT_ERROR });
    expect(parseLastDayInput('2/30', '2027-02-05', TODAY)).toMatchObject({ ok: false });
  });

  it('第一天那年與隔年都沒有這一天（2/29）：照一般規則，不進位成 3/1', () => {
    // 今天 2027/12/4：一般規則猜 2028/2/29；第一天 2026/3/1 → 2026、2027 都沒有 2/29
    expect(parseLastDayInput('2/29', '2026-03-01', '2027-12-04')).toEqual({ ok: true, value: '2028-02-29', yearInferred: true });
    expect(parseLastDayInput('2/29', '2028-02-01', '2027-12-04')).toEqual({ ok: true, value: '2028-02-29', yearInferred: true });
  });

  it('不推到 2100 年（伺服器只收 2000–2099）', () => {
    const p = parseLastDayInput('1/3', '2099-12-30', TODAY);
    expect(p).toEqual({ ok: true, value: '2027-01-03', yearInferred: true });
  });
});

describe('closureDateHints：日期格底下寫出整理後的完整日期', () => {
  it('民國年、沒寫年份都寫出來；沒寫年份說明當成哪一年', () => {
    expect(closureDateHints(form({ firstDay: '116/2/5', lastDay: '2/9' }), TODAY)).toEqual({
      firstDay: '＝ 2027/2/5（五）',
      lastDay: '＝ 2027/2/9（二）（沒寫年份，當成 2027 年）',
    });
  });

  it('最後一天的年份對第一天推算（跨年）', () => {
    expect(closureDateHints(form({ firstDay: '2027/12/30', lastDay: '1/3' }), TODAY).lastDay).toBe(
      '＝ 2028/1/3（一）（沒寫年份，當成 2028 年）',
    );
  });

  it('空白或看不懂：沒有說明（錯誤另外寫）', () => {
    expect(closureDateHints(form({ firstDay: '', lastDay: '' }), TODAY)).toEqual({ firstDay: null, lastDay: null });
    expect(closureDateHints(form({ firstDay: 'abc', lastDay: '2/31' }), TODAY)).toEqual({ firstDay: null, lastDay: null });
  });
});

describe('validateClosureForm：通過時送出的內容', () => {
  it('日期整理成 YYYY-MM-DD、說明去頭尾空白；電話確認不送網址', () => {
    expect(
      requestOf(
        form({
          firstDay: '116/2/5',
          lastDay: '2/9',
          reason: 'lunar_new_year',
          note: '  除夕到初四休市　',
          evidenceUrl: 'https://example.gov.tw/x',
        }),
      ),
    ).toEqual({
      venueId: VENUE_ID,
      closure: { first_day: '2027-02-05', last_day: '2027-02-09', reason: 'lunar_new_year', note: '除夕到初四休市' },
      method: 'phone',
      evidenceUrl: null,
    });
  });

  it('恢復日期未定：last_day 一定送、值是 null（伺服器沒有這個鍵會擋下）；最後一天格裡留著的字不管', () => {
    const r = requestOf(form({ endMode: 'open_ended', lastDay: '看不懂的字', firstDay: '2027/3/1' }));
    expect(r.closure).toEqual({ first_day: '2027-03-01', last_day: null, reason: 'renovation', note: null });
    expect(Object.keys(r.closure)).toEqual(['first_day', 'last_day', 'reason', 'note']);
  });

  it('公開說明空白或只有空白（含全形空白）送 null', () => {
    expect(requestOf(form({ note: '' })).closure.note).toBeNull();
    expect(requestOf(form({ note: ' \n　' })).closure.note).toBeNull();
  });

  it('官方公告送去頭尾空白的網址；現場確認不送', () => {
    const r = requestOf(form({ method: 'official_notice', evidenceUrl: '  https://www.taichung.gov.tw/notice  ' }));
    expect(r).toMatchObject({ method: 'official_notice', evidenceUrl: 'https://www.taichung.gov.tw/notice' });
    expect(requestOf(form({ method: 'onsite', evidenceUrl: 'https://x.tw' }))).toMatchObject({
      method: 'onsite',
      evidenceUrl: null,
    });
  });

  it('只休一天（第一天＝最後一天）可以', () => {
    expect(requestOf(form({ firstDay: '2027/2/5', lastDay: '2/5' })).closure).toMatchObject({
      first_day: '2027-02-05',
      last_day: '2027-02-05',
    });
  });
});

describe('validateClosureForm：哪一格要改（順序與界線與伺服器相同）', () => {
  it('空表單：第一天、最後一天、原因、確認方式各一個錯誤', () => {
    const errors = errorsOf(emptyClosureForm());
    expect(errors).toEqual({
      firstDay: '請填休市第一天。',
      lastDay: '請填最後一天（只休一天就填同一天）；不知道哪天恢復，請選「恢復日期未定」。',
      reason: '請選休市原因。',
      method: '請選這筆資料是怎麼確認的。',
    });
    expect(countClosureErrors(errors)).toBe(4);
  });

  it('日期看不懂：顯示解析的說明', () => {
    expect(errorsOf(form({ firstDay: '過年' }))).toEqual({ firstDay: DATE_FORMAT_ERROR });
    expect(errorsOf(form({ lastDay: '2/30' })).lastDay).toBe('沒有這一天（2 月 30 日）');
    expect(errorsOf(form({ lastDay: '2027/2/29' })).lastDay).toBe('沒有這一天（2027 年 2 月 29 日）');
  });

  it('最後一天早於第一天', () => {
    expect(errorsOf(form({ firstDay: '2027/1/12', lastDay: '2027/1/10' }))).toEqual({
      lastDay: '最後一天不能早於第一天（只休一天就填同一天）。',
    });
  });

  it('已經過了（最後一天早於今天）不收；最後一天是今天、已經開始的可以', () => {
    expect(errorsOf(form({ firstDay: '2026/12/1', lastDay: '2026/12/3' }))).toEqual({
      lastDay: '這段休市已經過了（最後一天是 2026/12/03），不用登錄；請確認年份。',
    });
    expect(errorsOf(form({ firstDay: '2026/12/1', lastDay: '2026/12/4' }))).toEqual({});
    expect(errorsOf(form({ firstDay: '2026/12/1', endMode: 'open_ended' }))).toEqual({});
  });

  it('早於第一天又已經過了：先說早於第一天（與伺服器同一個順序）', () => {
    expect(errorsOf(form({ firstDay: '2026/12/3', lastDay: '2026/12/1' })).lastDay).toBe(
      '最後一天不能早於第一天（只休一天就填同一天）。',
    );
  });

  it('第一天最晚是 365 天後；366 天後說年份可能打錯', () => {
    expect(addDays(TODAY, CLOSURE_LIMITS.firstDayAhead)).toBe('2027-12-04');
    expect(errorsOf(form({ firstDay: '2027/12/4', lastDay: '2027/12/4' }))).toEqual({});
    expect(errorsOf(form({ firstDay: '2027/12/5', lastDay: '2027/12/5' }))).toEqual({
      firstDay: '休市第一天（2027/12/05）在一年以後，請確認年份。',
    });
  });

  it('一段最長 366 天（含頭尾）；367 天說請用暫停營業', () => {
    expect(errorsOf(form({ firstDay: '2027/1/1', lastDay: '2028/1/1' }))).toEqual({});
    expect(errorsOf(form({ firstDay: '2027/1/1', lastDay: '2028/1/2' }))).toEqual({
      lastDay: '休市超過一年：場地長期不開，請用「下架」→「暫停營業」。',
    });
  });

  it('恢復日期未定：從第一天算到今天，366 天可以、367 天標在第一天', () => {
    expect(errorsOf(form({ firstDay: '2025/12/4', endMode: 'open_ended' }))).toEqual({});
    expect(errorsOf(form({ firstDay: '2025/12/3', endMode: 'open_ended' }))).toEqual({
      firstDay: '休市超過一年：場地長期不開，請用「下架」→「暫停營業」。',
    });
  });

  it('公開說明去頭尾空白後最多 200 字，用 Unicode 字元數（emoji 算 1 個，與伺服器 char_length 相同）', () => {
    expect(CLOSURE_LIMITS.note).toBe(200);
    expect(errorsOf(form({ note: '休'.repeat(200) }))).toEqual({});
    expect(errorsOf(form({ note: `  ${'休'.repeat(200)}　` }))).toEqual({});
    expect(errorsOf(form({ note: '😀'.repeat(200) }))).toEqual({});
    expect(errorsOf(form({ note: '休'.repeat(201) }))).toEqual({ note: '公開說明最多 200 字（現在 201 字）。' });
  });

  it('官方公告要附 https 網址', () => {
    expect(errorsOf(form({ method: 'official_notice', evidenceUrl: '  ' }))).toEqual({
      evidenceUrl: '選「官方公告」時要附上公告網址。',
    });
    expect(errorsOf(form({ method: 'official_notice', evidenceUrl: 'http://www.taichung.gov.tw/x' })).evidenceUrl).toMatch(
      /^網址要以 https:\/\/ 開頭/,
    );
  });

  it('原因沒選：其他都對也不通過', () => {
    expect(validateClosureForm(VENUE_ID, form({ reason: null }), [], TODAY)).toEqual({
      ok: false,
      errors: { reason: '請選休市原因。' },
    });
  });
});

describe('和還沒結束的休市重疊', () => {
  it('重疊：寫出重疊的那一段（場地頁的寫法），請先取消再新增', () => {
    const errors = errorsOf(form({ firstDay: '2027/2/9', lastDay: '2027/2/12' }), [LUNAR]);
    expect(errors).toEqual({
      overlap:
        '和已經登錄的休市重疊：2027/02/05（五）–02/09（二） 春節休市。要改日期，請先回場地管理頁取消那一段再新增。',
    });
    expect(countClosureErrors(errors)).toBe(1);
  });

  it('前後相接不算重疊（最後一天的隔天開始、第一天的前一天結束）', () => {
    expect(errorsOf(form({ firstDay: '2027/2/10', lastDay: '2027/2/12' }), [LUNAR])).toEqual({});
    expect(errorsOf(form({ firstDay: '2027/2/1', lastDay: '2027/2/4' }), [LUNAR])).toEqual({});
  });

  it('已經結束的不比（不顯示、不能取消）；今天是最後一天的還沒結束，要比', () => {
    const ended = closure('ended', '2026-11-01', '2026-12-04', { reason: 'renovation' });
    expect(errorsOf(form({ firstDay: '2026/12/1', endMode: 'open_ended' }), [ended])).toEqual({});
    const endsToday = closure('today', '2026-11-01', '2026-12-05', { reason: 'renovation' });
    expect(errorsOf(form({ firstDay: '2026/12/1', endMode: 'open_ended' }), [endsToday]).overlap).toBe(
      '和已經登錄的休市重疊：11/1（日）–12/4（五） 整修休市。要改日期，請先回場地管理頁取消那一段再新增。',
    );
  });

  it('已經登錄的恢復日期未定：之後每一天都重疊', () => {
    const open = closure('open', '2027-03-01', null, { reason: 'renovation' });
    expect(errorsOf(form({ firstDay: '2027/5/1', lastDay: '2027/5/1' }), [open]).overlap).toBe(
      '和已經登錄的休市重疊：2027/03/01（一）起 整修休市，恢復日期未定。要改日期，請先回場地管理頁取消那一段再新增。',
    );
    expect(errorsOf(form({ firstDay: '2027/2/27', lastDay: '2027/2/28' }), [open])).toEqual({});
  });

  it('新增恢復日期未定：之後才開始的也重疊', () => {
    expect(errorsOf(form({ firstDay: '2027/1/1', endMode: 'open_ended' }), [LUNAR]).overlap).toContain('春節休市');
  });

  it('好幾段都重疊：說最早的那一段（與伺服器 order by during 相同）', () => {
    const later = closure('later', '2027-02-08', '2027-02-20', { reason: 'festival' });
    expect(findOverlappingClosure([later, LUNAR], { from: '2027-02-01', until: '2027-03-01' }, TODAY)?.id).toBe('lunar');
    expect(findOverlappingClosure([later, LUNAR], { from: '2027-02-12', until: '2027-02-13' }, TODAY)?.id).toBe('later');
    expect(findOverlappingClosure([later, LUNAR], { from: '2027-03-01', until: null }, TODAY)).toBeNull();
  });

  it('最後一天沒填或看不懂：不當成恢復日期未定去比（只說最後一天要改，不多一個重疊的錯）', () => {
    expect(errorsOf(form({ firstDay: '2027/1/1', lastDay: '' }), [LUNAR])).toEqual({
      lastDay: '請填最後一天（只休一天就填同一天）；不知道哪天恢復，請選「恢復日期未定」。',
    });
    expect(errorsOf(form({ firstDay: '2027/1/1', lastDay: '2/30' }), [LUNAR])).toEqual({
      lastDay: '沒有這一天（2 月 30 日）',
    });
  });

  it('日期本身有問題時不說重疊（先改日期）', () => {
    expect(errorsOf(form({ firstDay: '2027/2/9', lastDay: '2027/2/5' }), [LUNAR])).toEqual({
      lastDay: '最後一天不能早於第一天（只休一天就填同一天）。',
    });
  });
});

describe('closurePreview：場地頁會怎麼寫', () => {
  it('日期看得懂、選了原因才有；和場地頁同一種寫法（不是今年的寫年份）', () => {
    expect(closurePreview(form({ firstDay: '116/2/5', lastDay: '2/9', reason: null }), TODAY)).toBeNull();
    expect(closurePreview(form({ firstDay: '', reason: 'lunar_new_year' }), TODAY)).toBeNull();
    expect(
      closurePreview(form({ firstDay: '116/2/5', lastDay: '2/9', reason: 'lunar_new_year', note: ' 除夕到初四休市 ' }), TODAY),
    ).toEqual({
      id: 'preview',
      text: '2027/02/05（五）–02/09（二） 春節休市',
      parts: ['2027/02/05（五）–', '02/09（二） ', '春節休市'],
      note: '除夕到初四休市',
      spoken: '春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日',
      accessibilityLabel: '春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日，除夕到初四休市',
    });
  });

  it('今年的寫月日；只有一天寫一個日期；恢復日期未定', () => {
    expect(closurePreview(form({ firstDay: '12/24', lastDay: '12/26', reason: 'festival' }), TODAY)?.text).toBe(
      '12/24（四）–12/26（六） 節慶休市',
    );
    expect(closurePreview(form({ firstDay: '12/24', lastDay: '12/24', reason: 'typhoon' }), TODAY)?.text).toBe(
      '12/24（四） 颱風休市',
    );
    expect(closurePreview(form({ firstDay: '2027/3/1', endMode: 'open_ended' }), TODAY)?.text).toBe(
      '2027/03/01（一）起 整修休市，恢復日期未定',
    );
  });

  it('日期有問題（已經過了、超過一年）不預覽', () => {
    expect(closurePreview(form({ firstDay: '2026/12/1', lastDay: '2026/12/3' }), TODAY)).toBeNull();
    expect(closurePreview(form({ firstDay: '2027/1/1', lastDay: '2028/1/2' }), TODAY)).toBeNull();
  });
});

describe('closureWarnings：送出前的提醒（不擋送出）', () => {
  it('今天就在休市期間：場地頁標「今天休市」', () => {
    expect(closureWarnings(form({ firstDay: '2026/12/1', lastDay: '2026/12/6' }), TODAY)).toEqual([
      '今天就在休市期間：場地頁會標「今天休市」，不標「營業中」。',
    ]);
  });

  it('60 天以後才開始：寫出場地頁從哪天起列出（第 59 天開始的已經列出）', () => {
    expect(closureWarnings(form({ firstDay: '2027/2/1', lastDay: '2027/2/1' }), TODAY)).toEqual([]);
    expect(closureWarnings(form({ firstDay: '2027/2/2', lastDay: '2027/2/2' }), TODAY)).toEqual([
      '場地頁從 2026/12/05 起才會列出這段休市（只列今天起 60 天內的休市）。',
    ]);
    expect(closureWarnings(form({ firstDay: '2027/3/1', lastDay: '2027/3/5' }), TODAY)).toEqual([
      '場地頁從 2027/01/01 起才會列出這段休市（只列今天起 60 天內的休市）。',
    ]);
  });

  it('恢復日期未定：提醒知道哪天恢復時要回來取消再新增', () => {
    expect(closureWarnings(form({ firstDay: '2026/12/1', endMode: 'open_ended' }), TODAY)).toEqual([
      '今天就在休市期間：場地頁會標「今天休市」，不標「營業中」。',
      '恢復日期未定：場地頁會一直寫休市，直到你回來取消這一段；知道哪天恢復時，取消這段、再新增一段有最後一天的。',
    ]);
  });

  it('公開說明有手機號碼：提醒不能放個人攤商的電話（市話不提醒）；日期看不懂也照樣提醒', () => {
    const mobile = '公開說明裡有手機號碼：請確認是管理或主辦單位公開的電話（不能放個人攤商的電話）。';
    expect(closureWarnings(form({ note: '洽 0912-345-678' }), TODAY)).toEqual([mobile]);
    expect(closureWarnings(form({ note: '洽０９１２３４５６７８' }), TODAY)).toEqual([mobile]);
    expect(closureWarnings(form({ note: '洽 04-2222-3333' }), TODAY)).toEqual([]);
    expect(closureWarnings(form({ firstDay: '過年', note: '0912345678' }), TODAY)).toEqual([mobile]);
  });

  it('空表單、日期有問題：沒有提醒（錯誤另外寫）', () => {
    expect(closureWarnings(emptyClosureForm(), TODAY)).toEqual([]);
    expect(closureWarnings(form({ firstDay: '2026/12/1', lastDay: '2026/12/3' }), TODAY)).toEqual([]);
  });
});

describe('managedClosureRows：場地管理頁列出所有還沒結束的休市', () => {
  const ended = closure('ended', '2026-11-01', '2026-12-04', { reason: 'renovation' });
  const current = closure('current', '2026-12-01', '2026-12-07', { reason: 'typhoon' });
  const far = closure('far', '2027-03-01', null, { reason: 'renovation', note: '屋頂整修' });
  const list = [far, ended, LUNAR, current];

  it('不列已經結束的；依期間排序；60 天以後的也列，寫出哪天起在場地頁出現', () => {
    const rows = managedClosureRows(list, TODAY);
    expect(rows.map((r) => [r.id, r.line.text, r.current, r.listedFromText])).toEqual([
      ['current', '12/1（二）–12/6（日） 颱風休市', true, null],
      ['lunar', '2027/02/05（五）–02/09（二） 春節休市', false, '場地頁從 2026/12/08 起才會列出這段休市（只列今天起 60 天內的休市）。'],
      ['far', '2027/03/01（一）起 整修休市，恢復日期未定', false, '場地頁從 2027/01/01 起才會列出這段休市（只列今天起 60 天內的休市）。'],
    ]);
  });

  it('取消按鈕的 VoiceOver 名稱念出是哪一段（含公開說明）', () => {
    const rows = managedClosureRows(list, TODAY);
    expect(rows.find((r) => r.id === 'far')?.cancelLabel).toBe(
      '取消這段休市：整修休市，2027 年 3 月 1 日起，恢復日期未定，屋頂整修',
    );
  });

  it('沒有資料（還沒讀到、這個場地沒有休市）是空陣列；不改動傳進來的陣列（快取裡的資料）', () => {
    expect(managedClosureRows(undefined, TODAY)).toEqual([]);
    expect(managedClosureRows([], TODAY)).toEqual([]);
    expect(managedClosureRows([ended], TODAY)).toEqual([]);
    const before = list.map((c) => c.id);
    managedClosureRows(list, TODAY);
    expect(list.map((c) => c.id)).toEqual(before);
  });
});

describe('managedClosureList：段數多的先列幾段，每一段的說明都一樣時只寫一次', () => {
  const NOTE = '市場處公布的 2027 年休市日；部分市場略有不同，請先問市場自治會。';
  /** 每隔 10 天休一天（2027-01-05 起），說明都一樣 */
  const days = (n: number, note: string | null = NOTE) =>
    Array.from({ length: n }, (_, i) => {
      const from = addDays('2027-01-05', i * 10);
      return closure(`d${i + 1}`, from, addDays(from, 1), { note });
    });

  it('31 段：先列最近 5 段＋「顯示全部 31 段」；展開後全部列出、可以再收起來', () => {
    expect(MANAGED_CLOSURES_COLLAPSED).toBe(5);
    const closed = managedClosureList(days(31).reverse(), TODAY, false);
    expect(closed.rows.map((r) => r.id)).toEqual(['d1', 'd2', 'd3', 'd4', 'd5']);
    expect([closed.total, closed.toggleLabel]).toEqual([31, '顯示全部 31 段']);
    const open = managedClosureList(days(31), TODAY, true);
    expect(open.rows).toHaveLength(31);
    expect([open.total, open.toggleLabel]).toEqual([31, '只顯示前 5 段']);
  });

  it('5 段以內全部列出、不用收合；6 段才收合；已經結束的不算', () => {
    const ended = closure('ended', '2026-11-01', '2026-12-04');
    expect(managedClosureList([ended, ...days(5)], TODAY, false)).toMatchObject({ total: 5, toggleLabel: null });
    expect(managedClosureList(days(5), TODAY, false).rows).toHaveLength(5);
    // 剛好剩 5 段時展開過也不留「只顯示前 5 段」（取消了幾段以後）
    expect(managedClosureList(days(5), TODAY, true).toggleLabel).toBeNull();
    expect(managedClosureList(days(6), TODAY, false)).toMatchObject({ total: 6, toggleLabel: '顯示全部 6 段' });
    expect(managedClosureList(days(6), TODAY, false).rows).toHaveLength(5);
  });

  it('說明都一樣：只在最後寫一次，取消按鈕只念日期與原因', () => {
    const list = managedClosureList(days(31), TODAY, false);
    expect(list.sharedNote).toBe(NOTE);
    expect(list.rows[0]!.cancelLabel).toBe('取消這段休市：休市，2027 年 1 月 5 日');
  });

  it('說明是不是都一樣看全部的段數：收起來的有一段不同，就每段自己寫（展開時說明不會跳位置）', () => {
    const mixed = [...days(6), closure('late', '2027-06-01', '2027-06-02', { note: '清潔消毒' })];
    for (const expanded of [false, true]) {
      const list = managedClosureList(mixed, TODAY, expanded);
      expect(list.sharedNote).toBeNull();
      expect(list.rows[0]!.line.note).toBe(NOTE);
      expect(list.rows[0]!.cancelLabel).toBe(`取消這段休市：休市，2027 年 1 月 5 日，${NOTE}`);
    }
  });

  it('沒有休市、還沒讀到', () => {
    const empty = { rows: [], total: 0, sharedNote: null, toggleLabel: null };
    expect(managedClosureList([], TODAY, false)).toEqual(empty);
    expect(managedClosureList(undefined, TODAY, true)).toEqual(empty);
  });
});

describe('cancelClosureConfirmCopy：取消的確認對話框', () => {
  const row = (current: boolean): ManagedClosureRow => ({
    id: CLOSURE_ID,
    line: { id: CLOSURE_ID, text: '12/1（二）–12/6（日） 颱風休市', parts: [], note: null, spoken: '', accessibilityLabel: '' },
    current,
    listedFromText: null,
    cancelLabel: '',
  });

  it('寫出場地與那一段、不能復原；今天在休市的加說「今天休市」會拿掉', () => {
    expect(cancelClosureConfirmCopy(row(false), '臺中測試市場')).toEqual({
      title: '取消這段休市？',
      message: '「臺中測試市場」的「12/1（二）–12/6（日） 颱風休市」會從場地頁拿掉。App 裡不能復原：要再登錄，請重新新增一段。',
      confirmLabel: '取消休市',
      dismissLabel: '返回',
    });
    expect(cancelClosureConfirmCopy(row(true), '臺中測試市場').message).toBe(
      '「臺中測試市場」的「12/1（二）–12/6（日） 颱風休市」會從場地頁拿掉，場地頁今天就不再標「今天休市」。App 裡不能復原：要再登錄，請重新新增一段。',
    );
  });

  it('關掉的按鈕不叫「取消」（和「取消休市」混在一起，按錯就刪掉了）', () => {
    const copy = cancelClosureConfirmCopy(row(false), '市場');
    expect(copy.dismissLabel).not.toContain('取消');
    expect(copy.confirmLabel).not.toBe(copy.dismissLabel);
  });
});

const ADDED_RAW = {
  id: CLOSURE_ID,
  venue_id: VENUE_ID,
  first_day: '2027-02-05',
  last_day: '2027-02-09',
  reason: 'lunar_new_year',
  note: '除夕到初四休市',
  source_id: SOURCE_ID,
  created_at: '2026-12-04T03:00:00.123456+00:00',
};

describe('parseAddedClosure：新增的回傳（格式不對不當成成功）', () => {
  it('轉成畫面用的欄位；恢復日期未定是 null；沒有說明是 null', () => {
    expect(parseAddedClosure(ADDED_RAW)).toEqual({
      id: CLOSURE_ID,
      venueId: VENUE_ID,
      firstDay: '2027-02-05',
      lastDay: '2027-02-09',
      reason: 'lunar_new_year',
      note: '除夕到初四休市',
      sourceId: SOURCE_ID,
      createdAt: ADDED_RAW.created_at,
    });
    expect(parseAddedClosure({ ...ADDED_RAW, last_day: null, note: null })).toMatchObject({ lastDay: null, note: null });
  });

  it.each([
    ['不是物件', null],
    ['陣列', [ADDED_RAW]],
    ['id 不是 uuid', { ...ADDED_RAW, id: '1' }],
    ['沒有場地 id', { ...ADDED_RAW, venue_id: undefined }],
    ['第一天不存在', { ...ADDED_RAW, first_day: '2027-02-30' }],
    ['第一天是 null', { ...ADDED_RAW, first_day: null }],
    ['沒有 last_day 鍵', { ...ADDED_RAW, last_day: undefined }],
    ['最後一天早於第一天', { ...ADDED_RAW, last_day: '2027-02-04' }],
    ['認不得的原因', { ...ADDED_RAW, reason: 'holiday' }],
    ['說明是空字串（伺服器存成 null）', { ...ADDED_RAW, note: '' }],
    ['說明只有空白', { ...ADDED_RAW, note: '  ' }],
    ['說明不是文字', { ...ADDED_RAW, note: 1 }],
    ['沒有資料來源', { ...ADDED_RAW, source_id: null }],
    ['建立時間看不懂', { ...ADDED_RAW, created_at: 'yesterday' }],
  ])('%s → ClosureResultFormatError', (_label, raw) => {
    expect(() => parseAddedClosure(raw)).toThrow(ClosureResultFormatError);
  });
});

const DELETED_RAW = {
  id: CLOSURE_ID,
  venue_id: VENUE_ID,
  first_day: '2027-02-05',
  last_day: '2027-02-09',
  reason: 'lunar_new_year',
  note: null,
};

describe('parseDeletedClosure：取消的回傳', () => {
  it('轉成畫面用的欄位；直接寫進資料庫的舊資料可能沒有開始日', () => {
    expect(parseDeletedClosure(DELETED_RAW)).toEqual({
      id: CLOSURE_ID,
      venueId: VENUE_ID,
      firstDay: '2027-02-05',
      lastDay: '2027-02-09',
      reason: 'lunar_new_year',
      note: null,
    });
    expect(parseDeletedClosure({ ...DELETED_RAW, first_day: null, last_day: null })).toMatchObject({
      firstDay: null,
      lastDay: null,
    });
  });

  it.each([
    ['不是物件', 'ok'],
    ['id 不是 uuid', { ...DELETED_RAW, id: 'x' }],
    ['最後一天早於第一天', { ...DELETED_RAW, last_day: '2027-02-01' }],
    ['日期不存在', { ...DELETED_RAW, last_day: '2027-13-01' }],
    ['沒有 first_day 鍵', { ...DELETED_RAW, first_day: undefined }],
    ['認不得的原因', { ...DELETED_RAW, reason: null }],
    ['說明不是文字', { ...DELETED_RAW, note: false }],
  ])('%s → ClosureResultFormatError', (_label, raw) => {
    expect(() => parseDeletedClosure(raw)).toThrow(ClosureResultFormatError);
  });
});

describe('結果文字：用伺服器存下來的內容', () => {
  it('新增成功（60 天以後才列出）：場地頁的寫法＋哪天起列出', () => {
    expect(addedClosureDone(parseAddedClosure(ADDED_RAW), TODAY)).toEqual({
      venueId: VENUE_ID,
      line: {
        id: CLOSURE_ID,
        text: '2027/02/05（五）–02/09（二） 春節休市',
        parts: ['2027/02/05（五）–', '02/09（二） ', '春節休市'],
        note: '除夕到初四休市',
        spoken: '春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日',
        accessibilityLabel: '春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日，除夕到初四休市',
      },
      lines: ['場地頁從 2026/12/08 起才會列出這段休市（只列今天起 60 天內的休市）。'],
    });
  });

  it('新增成功（今天就在休市、恢復日期未定）', () => {
    const done = addedClosureDone(
      parseAddedClosure({ ...ADDED_RAW, first_day: '2026-12-01', last_day: null, reason: 'renovation', note: null }),
      TODAY,
    );
    expect(done.line.text).toBe('12/1（二）起 整修休市，恢復日期未定');
    expect(done.lines).toEqual([
      '今天就在休市期間：場地頁標「今天休市」，不標「營業中」。',
      '場地頁的營業時段下面會列出這段休市（重新整理後就看得到）。',
      '恢復日期未定：場地頁會一直寫休市，直到你回來取消這一段；知道哪天恢復時，取消這段、再新增一段有最後一天的。',
    ]);
  });

  it('取消成功：寫出取消的是哪一段（沒有開始日的舊資料也寫得出來）', () => {
    expect(deletedClosureNotice(parseDeletedClosure(DELETED_RAW), TODAY)).toBe(
      '已取消「2027/02/05（五）–02/09（二） 春節休市」：場地頁不會再顯示這段休市。',
    );
    expect(
      deletedClosureNotice(
        parseDeletedClosure({ ...DELETED_RAW, first_day: null, last_day: '2026-12-06', reason: 'typhoon' }),
        TODAY,
      ),
    ).toBe('已取消「颱風休市到 12/6（日）為止」：場地頁不會再顯示這段休市。');
  });
});

// 和伺服器對得上：直接讀 migration 原始檔比對（改了一邊沒改另一邊會失敗）。
// 刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const MIGRATION = readFileSync(
  [__dirname, '..', '..', '..', 'supabase/migrations/20261204000009_admin_closures.sql'].join('/'),
  'utf8',
);

describe('與伺服器（migration 20261204000009）的規則一致', () => {
  it('上限：說明 200 字、第一天 365 天內、一段 366 天', () => {
    expect(MIGRATION).toContain(`if pg_catalog.char_length(v_note) > ${CLOSURE_LIMITS.note} then`);
    expect(MIGRATION).toContain(`if v_first > v_today + ${CLOSURE_LIMITS.firstDayAhead} then`);
    expect(MIGRATION).toContain(`if coalesce(v_last, v_today) - v_first + 1 > ${CLOSURE_LIMITS.maxDays} then`);
  });

  it('送出的鍵就是伺服器允許的四個', () => {
    const allowed = /v_allowed constant text\[\] := array\[([^\]]+)\]/.exec(MIGRATION)?.[1] ?? '';
    const keys = [...allowed.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(keys).toEqual(Object.keys(requestOf(form()).closure));
  });

  it('日期問題的說明和伺服器同一句（日期換成 %，App 多一個句號）', () => {
    const appMessages = [
      errorsOf(form({ firstDay: '2027/1/12', lastDay: '2027/1/10' })).lastDay,
      errorsOf(form({ firstDay: '2026/12/1', lastDay: '2026/12/3' })).lastDay?.replace('2026/12/03', '%'),
      errorsOf(form({ firstDay: '2027/12/5', lastDay: '2027/12/5' })).firstDay?.replace('2027/12/05', '%'),
      errorsOf(form({ firstDay: '2027/1/1', lastDay: '2028/1/2' })).lastDay,
    ];
    for (const message of appMessages) {
      expect(message).toMatch(/。$/);
      expect(MIGRATION).toContain(`'${message?.replace(/。$/, '')}'`);
    }
  });

  it('重疊的說明：開頭與伺服器相同（伺服器寫 2027/02/05–2027/02/09 春節休市）', () => {
    expect(MIGRATION).toContain("'和已經登錄的休市重疊：% %。要改日期，請先在場地管理頁取消那一段再新增'");
    expect(errorsOf(form({ firstDay: '2027/2/9', lastDay: '2027/2/12' }), [LUNAR]).overlap).toMatch(/^和已經登錄的休市重疊：/);
  });

  it('錯誤訊息裡的原因文字與 CLOSURE_REASONS 相同', () => {
    const body = /function private\.closure_reason_label[\s\S]*?\$\$([\s\S]*?)\$\$/.exec(MIGRATION)?.[1] ?? '';
    const pairs = Object.fromEntries([...body.matchAll(/when '([a-z_]+)' then '([^']+)'/g)].map((m) => [m[1], m[2]]));
    const fallback = /else '([^']+)'/.exec(body)?.[1];
    expect(pairs).toEqual({
      lunar_new_year: CLOSURE_REASONS.lunar_new_year.label,
      typhoon: CLOSURE_REASONS.typhoon.label,
      renovation: CLOSURE_REASONS.renovation.label,
      festival: CLOSURE_REASONS.festival.label,
    });
    expect(fallback).toBe(CLOSURE_REASONS.other.label);
  });
});
