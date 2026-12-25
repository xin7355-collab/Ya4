/**
 * 修改／結束營業時段：帶入表單、能不能改、營業日比對、檢查規則、送出內容、快速日期、回傳解析、成功說明。
 * 規則要與伺服器 admin_replace_session 一致（supabase/tests/91_admin_replace_session.sql）。
 */
import { describe, expect, it } from '@jest/globals';

import { DATE_FORMAT_ERROR } from '@/lib/dateInput';
import type { NewSessionForm } from '@/lib/sessionInput';
import {
  ReplacedSessionFormatError,
  canEditSession,
  countReplaceSessionErrors,
  emptySessionReplaceChoice,
  parseReplacedSession,
  recurrenceKey,
  replaceDateShortcuts,
  replaceSessionOutcomeLines,
  sessionToForm,
  validateReplaceSession,
  type ReplacedSession,
  type SessionReplaceChoice,
  type ValidateReplaceSessionOptions,
} from '@/lib/sessionReplace';
import type { VenueSession } from '@/types/domain';

const VENUE = '8a6e0f6c-0000-4000-8000-000000000011';
const SESSION_ID = '8a6e0f6c-0000-4000-8000-0000000000b1';
const OTHER_ID = '8a6e0f6c-0000-4000-8000-0000000000b2';
const NEW_ID = '8a6e0f6c-0000-4000-8000-0000000000b3';
const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00

function session(patch: Partial<VenueSession> = {}): VenueSession {
  return {
    id: SESSION_ID,
    sessionType: 'night_market',
    recurrence: { kind: 'weekly', byday: [6, 7] },
    opensAt: '17:00',
    closesAt: '23:00',
    closesNextDay: false,
    validFrom: null,
    validUntil: null,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-10-01T02:00:00Z',
    version: 4,
    ...patch,
  };
}

/** 原本的時段帶進表單、把收攤改成 23:30、選好確認方式（＝一份會通過的修改） */
function editedForm(original: VenueSession = session(), patch: Partial<NewSessionForm> = {}): NewSessionForm {
  return { ...sessionToForm(original), closesAt: '23:30', method: 'phone', ...patch };
}

function choice(patch: Partial<SessionReplaceChoice> = {}): SessionReplaceChoice {
  return { ...emptySessionReplaceChoice(), ...patch };
}

function validate(
  original: VenueSession,
  form: NewSessionForm,
  c: SessionReplaceChoice,
  opts: Partial<ValidateReplaceSessionOptions> = {},
) {
  return validateReplaceSession(original, form, c, { now: NOW, ...opts });
}

function errorsOf(r: ReturnType<typeof validate>) {
  if (r.ok) throw new Error('預期檢查不通過');
  return r.errors;
}

describe('sessionToForm（打開「修改這個時段」時帶入）', () => {
  it('每週固定幾天、時間、備註；確認方式要重選', () => {
    expect(sessionToForm(session({ note: '雨天照常' }))).toEqual({
      sessionType: 'night_market',
      dayMode: 'weekly',
      weekdays: [6, 7],
      lunarDays: [],
      irregularNote: '',
      opensAt: '17:00',
      closesAt: '23:00',
      note: '雨天照常',
      method: null,
      evidenceUrl: '',
    });
  });

  it('每天＝7 天全選；每天、週一公休＝其他 6 天', () => {
    expect(sessionToForm(session({ recurrence: { kind: 'daily' } })).weekdays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(sessionToForm(session({ recurrence: { kind: 'daily', exceptByday: [] } })).weekdays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(sessionToForm(session({ recurrence: { kind: 'daily', exceptByday: [1] } }))).toMatchObject({
      dayMode: 'weekly',
      weekdays: [2, 3, 4, 5, 6, 7],
    });
  });

  it('農曆固定日、不定期、沒有時間', () => {
    expect(sessionToForm(session({ recurrence: { kind: 'lunar_monthly', days: [1, 15] } }))).toMatchObject({
      dayMode: 'lunar',
      lunarDays: [1, 15],
    });
    expect(
      sessionToForm(session({ recurrence: { kind: 'irregular', note: '依廟方公告' }, opensAt: null, closesAt: null })),
    ).toMatchObject({ dayMode: 'irregular', irregularNote: '依廟方公告', opensAt: '', closesAt: '' });
    expect(sessionToForm(session({ recurrence: { kind: 'irregular' } })).irregularNote).toBe('');
  });

  it('只知道是哪一種市場：帶入「還不知道」，時間空白（不能變成「每週固定幾天」卻一天都沒勾）', () => {
    expect(sessionToForm(session({ recurrence: { kind: 'unknown' }, opensAt: null, closesAt: null }))).toMatchObject({
      dayMode: 'unknown',
      weekdays: [],
      lunarDays: [],
      irregularNote: '',
      opensAt: '',
      closesAt: '',
    });
  });

  it('帶入的陣列是複本（改表單不會改到原本的資料）', () => {
    const s = session();
    const f = sessionToForm(s);
    f.weekdays.push(1);
    expect(s.recurrence).toEqual({ kind: 'weekly', byday: [6, 7] });
  });
});

describe('canEditSession（已結束的不能改）', () => {
  it.each([
    [null, true],
    ['2026-12-04', true],
    ['2026-12-03', false],
    ['2026-11-01', false],
  ])('validUntil %s → %s', (validUntil, expected) => {
    expect(canEditSession(session({ validUntil }), NOW)).toBe(expected);
  });

  it('還沒開始的也可以改', () => {
    expect(canEditSession(session({ validFrom: '2027-01-01' }), NOW)).toBe(true);
  });
});

describe('recurrenceKey（與伺服器 normalize_recurrence 相同的比法）', () => {
  it('星期排序、7 天＝每天、空公休＝每天', () => {
    expect(recurrenceKey({ kind: 'weekly', byday: [7, 6] })).toBe(recurrenceKey({ kind: 'weekly', byday: [6, 7] }));
    expect(recurrenceKey({ kind: 'weekly', byday: [1, 2, 3, 4, 5, 6, 7] })).toBe('daily');
    expect(recurrenceKey({ kind: 'daily', exceptByday: [] })).toBe('daily');
    expect(recurrenceKey({ kind: 'daily' })).toBe('daily');
    expect(recurrenceKey({ kind: 'daily', exceptByday: [3, 1] })).toBe(recurrenceKey({ kind: 'daily', exceptByday: [1, 3] }));
  });

  it('農曆日排序、不定期說明去空白', () => {
    expect(recurrenceKey({ kind: 'lunar_monthly', days: [15, 1] })).toBe(recurrenceKey({ kind: 'lunar_monthly', days: [1, 15] }));
    expect(recurrenceKey({ kind: 'irregular', note: ' 依公告 ' })).toBe(recurrenceKey({ kind: 'irregular', note: '依公告' }));
  });

  it('未提供和不定期是兩回事：一個是不知道，一個是知道它不固定', () => {
    expect(recurrenceKey({ kind: 'unknown' })).toBe('unknown');
    expect(recurrenceKey({ kind: 'unknown' })).not.toBe(recurrenceKey({ kind: 'irregular' }));
    expect(recurrenceKey({ kind: 'unknown' })).not.toBe(recurrenceKey({ kind: 'daily' }));
  });

  it('不同的營業日不相同；「每天、週一公休」與「週二到週日」寫法不同（伺服器也當成不同）', () => {
    expect(recurrenceKey({ kind: 'weekly', byday: [6] })).not.toBe(recurrenceKey({ kind: 'weekly', byday: [7] }));
    expect(recurrenceKey({ kind: 'weekly', byday: [1] })).not.toBe(recurrenceKey({ kind: 'lunar_monthly', days: [1] }));
    expect(recurrenceKey({ kind: 'daily', exceptByday: [1] })).not.toBe(
      recurrenceKey({ kind: 'weekly', byday: [2, 3, 4, 5, 6, 7] }),
    );
  });
});

describe('validateReplaceSession：怎麼改', () => {
  it('沒選修改方式', () => {
    const e = errorsOf(validate(session(), editedForm(), choice()));
    expect(e.mode).toBe('請選要怎麼改：時間或營業日改了、原本就填錯了，還是這個時段不開了。');
    expect(countReplaceSessionErrors(e)).toBe(1);
  });

  it('已結束的時段：不能改（寫出結束日）', () => {
    const e = errorsOf(validate(session({ validUntil: '2026-12-01' }), editedForm(), choice({ mode: 'correct' })));
    expect(e.mode).toBe('這個時段已經在 2026/11/30 結束，不能再修改；現在的營業時間請修改現行的時段，或新增時段。');
  });

  it('從某天起改：送出生效日、新內容、打開時的版本號', () => {
    const r = validate(session(), editedForm(), choice({ mode: 'change', effectiveFrom: '2027/1/1', lastDay: '2026/12/31' }));
    expect(r).toEqual({
      ok: true,
      request: {
        sessionId: SESSION_ID,
        version: 4,
        mode: 'change',
        effectiveFrom: '2027-01-01',
        session: {
          session_type: 'night_market',
          recurrence: { kind: 'weekly', byday: [6, 7] },
          opens_at: '17:00',
          closes_at: '23:30',
          note: null,
        },
        method: 'phone',
        evidenceUrl: null,
      },
    });
  });

  it('更正：日期一律 null（藏起來的日期欄不送）、送新內容', () => {
    const r = validate(session(), editedForm(), choice({ mode: 'correct', effectiveFrom: '2027/1/1' }));
    expect(r.ok && r.request).toMatchObject({ mode: 'correct', effectiveFrom: null, session: { closes_at: '23:30' } });
  });

  it('結束營業：送最後一天的隔天、不送內容；藏起來的內容填錯也不擋', () => {
    const broken = editedForm(session(), { sessionType: null, opensAt: '25:00', weekdays: [] });
    const r = validate(session(), broken, choice({ mode: 'end', lastDay: '2026/12/31', effectiveFrom: 'xx' }));
    expect(r).toEqual({
      ok: true,
      request: {
        sessionId: SESSION_ID,
        version: 4,
        mode: 'end',
        effectiveFrom: '2027-01-01',
        session: null,
        method: 'phone',
        evidenceUrl: null,
      },
    });
  });

  it('官方公告要附 https 網址；其他方式不送網址', () => {
    const noUrl = errorsOf(validate(session(), editedForm(session(), { method: 'official_notice' }), choice({ mode: 'correct' })));
    expect(noUrl.evidenceUrl).toBeDefined();
    const ok = validate(
      session(),
      editedForm(session(), { method: 'official_notice', evidenceUrl: ' https://www.taichung.gov.tw/a ' }),
      choice({ mode: 'end', lastDay: '2026/12/31' }),
    );
    expect(ok.ok && ok.request).toMatchObject({ method: 'official_notice', evidenceUrl: 'https://www.taichung.gov.tw/a' });
    const noMethod = errorsOf(validate(session(), editedForm(session(), { method: null }), choice({ mode: 'end', lastDay: '2026/12/31' })));
    expect(noMethod.method).toBe('請選這筆資料是怎麼確認的。');
  });

  it('從某天起改、更正：內容欄位照新增的規則檢查（標紅色的欄位數）', () => {
    const e = errorsOf(
      validate(session(), editedForm(session(), { opensAt: '25:00', note: '備'.repeat(201) }), choice({ mode: 'correct' })),
    );
    expect(Object.keys(e).sort()).toEqual(['note', 'opensAt']);
    expect(countReplaceSessionErrors(e)).toBe(2);
  });
});

describe('validateReplaceSession：從某天起改的生效日（與伺服器同一套順序與界線）', () => {
  const ranged = session({ validFrom: '2026-06-01', validUntil: '2027-06-01' });
  const err = (raw: string, original: VenueSession = ranged) =>
    validate(original, editedForm(original), choice({ mode: 'change', effectiveFrom: raw })).ok
      ? null
      : errorsOf(validate(original, editedForm(original), choice({ mode: 'change', effectiveFrom: raw }))).effectiveFrom;

  it.each([
    ['', '請填新的時間從哪一天開始（例：2027/1/1）。'],
    ['明天', DATE_FORMAT_ERROR],
    ['2026/6/1', '要晚於原本時段的開始日（2026/06/01）；原本就填錯了，請選「原本就填錯了」。'],
    ['2027/6/1', '要在這個時段結束（2027/05/31）之前；那之後的營業時間請新增時段。'],
  ])('%j → %s', (raw, message) => {
    expect(err(raw)).toBe(message);
  });

  it('界線：開始日隔天、結束前一天都可以', () => {
    expect(err('2026/6/2')).toBeNull();
    expect(err('2027/5/31')).toBeNull();
  });

  it('今天前後一年內（含）', () => {
    const open = session();
    expect(err('2025/12/3', open)).toBeNull();
    expect(err('2025/12/2', open)).toBe('最早只能是一年前。');
    expect(err('2027/12/3', open)).toBeNull();
    expect(err('2027/12/4', open)).toBe('最晚只能是一年內。');
  });

  it('沒有開始日（舊資料）：只看一年的範圍', () => {
    expect(err('2026/1/1', session())).toBeNull();
  });
});

describe('validateReplaceSession：結束營業的最後一天（與伺服器同一套順序與界線）', () => {
  const ranged = session({ validFrom: '2026-06-01', validUntil: '2027-06-01' });
  const err = (raw: string, original: VenueSession = ranged) => {
    const r = validate(original, editedForm(original), choice({ mode: 'end', lastDay: raw }));
    return r.ok ? null : (r.errors.lastDay ?? null);
  };

  it.each([
    ['', '請填最後一天營業是哪一天（例：2026/12/31）。'],
    ['下個月', DATE_FORMAT_ERROR],
    ['2026/5/31', '不能早於這個時段的開始日（2026/06/01）。'],
    ['2027/5/31', '這個時段原本就設定最後一天是 2027/05/31；只能改成更早的日期（要延後請找 Claude）。'],
    ['2027/6/30', '這個時段原本就設定最後一天是 2027/05/31；只能改成更早的日期（要延後請找 Claude）。'],
  ])('%j → %s', (raw, message) => {
    expect(err(raw)).toBe(message);
  });

  it('界線：開始日當天（只營業一天）、原本最後一天的前一天都可以', () => {
    expect(err('2026/6/1')).toBeNull();
    expect(err('2027/5/30')).toBeNull();
    const r = validate(ranged, editedForm(ranged), choice({ mode: 'end', lastDay: '2027/5/30' }));
    expect(r.ok && r.request.effectiveFrom).toBe('2027-05-31');
  });

  it('今天前後一年內（含）；過去的日期可以（打電話才知道早就不開了）', () => {
    const open = session();
    expect(err('2025/12/3', open)).toBeNull();
    expect(err('2025/12/2', open)).toBe('最早只能是一年前。');
    expect(err('2027/12/3', open)).toBeNull();
    expect(err('2027/12/4', open)).toBe('最晚只能是一年內。');
  });

  it('還沒開始的時段：最後一天不能早於開始日', () => {
    const future = session({ validFrom: '2027-01-01' });
    expect(err('2026/12/31', future)).toBe('不能早於這個時段的開始日（2027/01/01）。');
    expect(err('2027/1/1', future)).toBeNull();
  });
});

describe('validateReplaceSession：內容跟原本一樣', () => {
  const SAME = '內容跟原本一樣。營業時間沒變的話，請回場地管理頁用「確認資料仍正確」。';

  it.each(['change', 'correct'] as const)('%s：一模一樣就擋（不算進標紅色的欄位）', (mode) => {
    const e = errorsOf(
      validate(session(), { ...sessionToForm(session()), method: 'phone' }, choice({ mode, effectiveFrom: '2027/1/1' })),
    );
    expect(e.content).toBe(SAME);
    expect(countReplaceSessionErrors(e)).toBe(0);
  });

  it('舊資料的寫法差異（星期沒排序、備註前後空白）不算有改', () => {
    const legacy = session({ recurrence: { kind: 'weekly', byday: [7, 6] }, note: '  夜市 ' });
    const e = errorsOf(validate(legacy, { ...sessionToForm(legacy), note: '夜市', method: 'phone' }, choice({ mode: 'correct' })));
    expect(e.content).toBe(SAME);
  });

  it('舊寫法「每天、週一公休」沒改就送出也擋（帶進表單是週二到週日，意思相同；伺服器不會擋，只有 App 守）', () => {
    const legacy = session({ recurrence: { kind: 'daily', exceptByday: [1] } });
    const e = errorsOf(validate(legacy, { ...sessionToForm(legacy), method: 'phone' }, choice({ mode: 'correct' })));
    expect(e.content).toBe(SAME);
  });

  it('只改備註、只改類型、只改營業日都算有改', () => {
    for (const patch of [{ note: '雨天照常' }, { sessionType: 'evening_market' as const }, { weekdays: [6] as NewSessionForm['weekdays'] }]) {
      const r = validate(session(), { ...sessionToForm(session()), method: 'phone', ...patch }, choice({ mode: 'correct' }));
      expect(r.ok).toBe(true);
    }
  });

  it('結束營業不比內容', () => {
    const r = validate(session(), { ...sessionToForm(session()), method: 'phone' }, choice({ mode: 'end', lastDay: '2026/12/31' }));
    expect(r.ok).toBe(true);
  });
});

describe('validateReplaceSession：會和另一個一樣的時段重疊', () => {
  const CLASH = '這個場地已經有另一個一樣的時段（類型、營業日、時間都相同），期間會重疊。請改那一個時段，或把這一個結束。';
  // 另一個時段：週六、日 17:00–23:30（＝把這個時段的收攤改成 23:30 之後的內容）
  const twin = (patch: Partial<VenueSession> = {}) =>
    session({ id: OTHER_ID, closesAt: '23:30', note: '另一個', ...patch });
  const contentError = (existing: VenueSession[], c: SessionReplaceChoice = choice({ mode: 'correct' }), original = session()) => {
    const r = validate(original, editedForm(original), c, { existing: [original, ...existing] });
    return r.ok ? null : (r.errors.content ?? null);
  };

  it('類型、營業日、時間都相同、期間重疊 → 擋（備註不算）', () => {
    expect(contentError([twin()])).toBe(CLASH);
    expect(contentError([twin({ recurrence: { kind: 'weekly', byday: [7, 6] } })])).toBe(CLASH);
  });

  it('時間、類型或營業日不同 → 不擋', () => {
    expect(contentError([twin({ closesAt: '23:00' })])).toBeNull();
    expect(contentError([twin({ sessionType: 'evening_market' })])).toBeNull();
    expect(contentError([twin({ recurrence: { kind: 'weekly', byday: [6] } })])).toBeNull();
  });

  it('已結束的、期間不重疊的 → 不擋（結束日不含）', () => {
    expect(contentError([twin({ validUntil: '2026-12-03' })])).toBeNull();
    expect(contentError([twin({ validFrom: '2027-01-01' })], choice({ mode: 'change', effectiveFrom: '2026/12/10' }), session({ validUntil: '2027-01-01' }))).toBeNull();
    expect(contentError([twin({ validFrom: '2026-12-31' })], choice({ mode: 'change', effectiveFrom: '2026/12/10' }), session({ validUntil: '2027-01-01' }))).toBe(CLASH);
  });

  it('從某天起改：只比生效日之後（之前那一段還是原本的內容）', () => {
    // 另一個一樣的時段 12/20 結束：生效日 12/10 起重疊、2027/1/1 起不重疊
    const ending = twin({ validUntil: '2026-12-20' });
    expect(contentError([ending], choice({ mode: 'change', effectiveFrom: '2026/12/10' }))).toBe(CLASH);
    expect(contentError([ending], choice({ mode: 'change', effectiveFrom: '2027/1/1' }))).toBeNull();
  });

  it('生效日有錯時先不比重疊（先改日期）', () => {
    const r = validate(session(), editedForm(), choice({ mode: 'change', effectiveFrom: 'xx' }), { existing: [twin()] });
    expect(r.ok ? null : r.errors).toEqual({ effectiveFrom: DATE_FORMAT_ERROR });
  });
});

describe('replaceDateShortcuts（只列能用的日期）', () => {
  it('從某天起改：今天、下個月 1 日', () => {
    expect(replaceDateShortcuts('change', session(), NOW)).toEqual([
      { label: '今天', value: '2026-12-03' },
      { label: '下個月 1 日', value: '2027-01-01' },
    ]);
    expect(replaceDateShortcuts('change', session({ validFrom: '2026-12-03' }), NOW).map((s) => s.label)).toEqual(['下個月 1 日']);
    expect(replaceDateShortcuts('change', session({ validUntil: '2027-01-01' }), NOW).map((s) => s.label)).toEqual(['今天']);
  });

  it('最後一天營業：昨天、今天、這個月最後一天', () => {
    expect(replaceDateShortcuts('end', session(), NOW)).toEqual([
      { label: '昨天', value: '2026-12-02' },
      { label: '今天', value: '2026-12-03' },
      { label: '這個月最後一天', value: '2026-12-31' },
    ]);
    // 今天才開始：昨天不能選；原本 12/31 就結束：月底不能選（只能提早）
    expect(replaceDateShortcuts('end', session({ validFrom: '2026-12-03' }), NOW).map((s) => s.label)).toEqual([
      '今天',
      '這個月最後一天',
    ]);
    expect(replaceDateShortcuts('end', session({ validUntil: '2027-01-01' }), NOW).map((s) => s.label)).toEqual(['昨天', '今天']);
  });

  it('今天就是月底：只留「今天」', () => {
    expect(replaceDateShortcuts('end', session(), new Date('2026-12-31T04:00:00Z')).map((s) => s.label)).toEqual(['昨天', '今天']);
  });
});

describe('parseReplacedSession', () => {
  const BASE = {
    id: NEW_ID,
    venue_id: VENUE,
    version: 1,
    session_type: 'night_market',
    recurrence: { kind: 'weekly', byday: [6, 7] },
    opens_at: '17:00',
    closes_at: '23:30',
    closes_next_day: false,
    note: null,
    source_id: '8a6e0f6c-0000-4000-8000-0000000000c1',
    verification_level: 'staff_verified',
    verified_at: '2026-12-03T04:00:00+00:00',
  };
  const CHANGE = { ...BASE, valid_from: '2027-01-01', valid_until: null, mode: 'change', replaced_id: SESSION_ID, replaced_until: '2027-01-01' };
  const CORRECT = { ...BASE, valid_from: null, valid_until: null, mode: 'correct', replaced_id: SESSION_ID, replaced_until: null };
  const END = { ...BASE, id: SESSION_ID, valid_from: null, valid_until: '2027-01-01', mode: 'end', replaced_id: null, replaced_until: null };

  it('三種都解析成功', () => {
    expect(parseReplacedSession(CHANGE)).toMatchObject({
      id: NEW_ID,
      venueId: VENUE,
      closesAt: '23:30',
      validFrom: '2027-01-01',
      validUntil: null,
      mode: 'change',
      replacedId: SESSION_ID,
      replacedUntil: '2027-01-01',
    });
    expect(parseReplacedSession(CORRECT)).toMatchObject({ mode: 'correct', replacedId: SESSION_ID, replacedUntil: null });
    expect(parseReplacedSession(END)).toMatchObject({ id: SESSION_ID, mode: 'end', replacedId: null, validUntil: '2027-01-01' });
  });

  it.each([
    ['mode 不對', { ...CHANGE, mode: 'replace' }],
    ['mode 是原型鏈上的名字', { ...CHANGE, mode: 'toString' }],
    ['日期格式錯', { ...CHANGE, valid_from: '2027/01/01' }],
    ['從某天起改沒有原本的結束日', { ...CHANGE, replaced_until: null }],
    ['從某天起改沒有新的開始日', { ...CHANGE, valid_from: null }],
    ['更正卻有原本的結束日', { ...CORRECT, replaced_until: '2027-01-01' }],
    ['更正沒有被取代的時段', { ...CORRECT, replaced_id: null }],
    ['被取代的時段 id 格式錯', { ...CORRECT, replaced_id: 'x' }],
    ['結束營業卻有被取代的時段', { ...END, replaced_id: SESSION_ID }],
    ['結束營業沒有結束日', { ...END, valid_until: null }],
    ['其他欄位格式錯（與新增相同的檢查）', { ...CHANGE, session_type: 'public_market' }],
  ])('%s → ReplacedSessionFormatError', (_label, raw) => {
    expect(() => parseReplacedSession(raw)).toThrow(ReplacedSessionFormatError);
  });

  it('不是物件 → ReplacedSessionFormatError', () => {
    expect(() => parseReplacedSession(null)).toThrow(ReplacedSessionFormatError);
    expect(() => parseReplacedSession([])).toThrow(ReplacedSessionFormatError);
  });
});

describe('replaceSessionOutcomeLines（成功畫面的說明）', () => {
  const replaced = (patch: Partial<ReplacedSession>): ReplacedSession => ({
    id: NEW_ID,
    venueId: VENUE,
    sessionType: 'night_market',
    recurrence: { kind: 'weekly', byday: [6, 7] },
    opensAt: '17:00',
    closesAt: '23:30',
    closesNextDay: false,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-12-03T04:00:00Z',
    validFrom: null,
    validUntil: null,
    mode: 'correct',
    replacedId: SESSION_ID,
    replacedUntil: null,
    ...patch,
  });

  it('從某天起改：未來生效會先預告', () => {
    expect(replaceSessionOutcomeLines(replaced({ mode: 'change', validFrom: '2027-01-01', replacedUntil: '2027-01-01' }), NOW)).toEqual([
      '原本的時段到 2026/12/31 為止，留著當紀錄。',
      '新的時段：2027/01/01 起。',
      '在那之前場地頁還是原本的時段，並先預告新的時段「自 2027/01/01 起」。',
    ]);
    expect(replaceSessionOutcomeLines(replaced({ mode: 'change', validFrom: '2026-12-03', replacedUntil: '2026-12-03' }), NOW)).toEqual([
      '原本的時段到 2026/12/02 為止，留著當紀錄。',
      '新的時段：2026/12/03 起。',
    ]);
  });

  it('更正：期間不變', () => {
    expect(replaceSessionOutcomeLines(replaced({}), NOW)).toEqual([
      '原本填錯的內容已經換掉，場地頁不會再出現（修改紀錄裡查得到）。',
      '期間不變：沒有限定期間。',
    ]);
    expect(replaceSessionOutcomeLines(replaced({ validFrom: '2026-06-01', validUntil: '2027-01-01' }), NOW)[1]).toBe(
      '期間不變：2026/06/01 至 2026/12/31。',
    );
  });

  it('結束營業：最後一天還沒過 vs. 已經過了', () => {
    const end = { mode: 'end' as const, replacedId: null };
    expect(replaceSessionOutcomeLines(replaced({ ...end, validUntil: '2027-01-01' }), NOW)).toEqual([
      '最後一天營業：2026/12/31。',
      '在那之前場地頁會註明「到 2026/12/31 為止」，過了那一天就不再列出。',
    ]);
    expect(replaceSessionOutcomeLines(replaced({ ...end, validUntil: '2026-12-03' }), NOW)).toEqual([
      '最後一天營業：2026/12/02。',
      '場地頁已經不再列出這個時段（修改紀錄裡查得到）。',
    ]);
  });
});
