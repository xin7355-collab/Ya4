/**
 * 新增營業時段表單：時間輸入、營業日整理、檢查規則、送出內容、回傳解析。
 * 規則要與伺服器 admin_add_session／normalize_recurrence 一致（supabase/tests/89_admin_venue_list_add_session.sql）。
 */
import { describe, expect, it } from '@jest/globals';

import { formatRecurrence } from '@/lib/schedule';
import {
  AddedSessionFormatError,
  buildRecurrence,
  closesNextDayOf,
  emptyNewSessionForm,
  parseAddedSession,
  parseTimeInput,
  recurrenceFromPayload,
  sessionDraftPreview,
  validateNewSession,
  type NewSessionForm,
} from '@/lib/sessionInput';

const VENUE = '8a6e0f6c-0000-4000-8000-000000000011';

function form(patch: Partial<NewSessionForm> = {}): NewSessionForm {
  return {
    ...emptyNewSessionForm(),
    sessionType: 'night_market',
    weekdays: [6, 7],
    opensAt: '17:00',
    closesAt: '01:00',
    method: 'phone',
    ...patch,
  };
}

describe('parseTimeInput', () => {
  it.each([
    ['17:30', '17:30'],
    ['6:00', '06:00'],
    ['06:00', '06:00'],
    ['17.30', '17:30'],
    ['１７：３０', '17:30'],
    ['１７３０', '17:30'],
    ['1730', '17:30'],
    ['0600', '06:00'],
    ['630', '06:30'],
    ['6', '06:00'],
    ['17', '17:00'],
    ['0', '00:00'],
    ['23:59', '23:59'],
    ['24:00', '00:00'],
    ['2400', '00:00'],
    ['24', '00:00'],
    ['  09:05  ', '09:05'],
  ])('「%s」→ %s', (raw, expected) => {
    expect(parseTimeInput(raw)).toEqual({ ok: true, value: expected });
  });

  it.each(['', '   ', '　'])('空白「%s」→ 沒有填（null）', (raw) => {
    expect(parseTimeInput(raw)).toEqual({ ok: true, value: null });
  });

  it.each(['24:30', '25:00', '2500', '12:60', '7:5', '17:3', '17:300', '12345', '5pm', '下午5點', '17:', ':30', '-1', '6:00:00', '12:00 '.repeat(2)])(
    '看不懂「%s」→ 錯誤',
    (raw) => {
      expect(parseTimeInput(raw)).toEqual({ ok: false });
    },
  );
});

describe('closesNextDayOf', () => {
  it('收攤時間早於開始時間＝隔天收攤；缺一個就不判斷', () => {
    expect(closesNextDayOf('17:00', '01:00')).toBe(true);
    expect(closesNextDayOf('23:59', '00:00')).toBe(true);
    expect(closesNextDayOf('06:00', '12:00')).toBe(false);
    expect(closesNextDayOf('17:00', null)).toBe(false);
    expect(closesNextDayOf(null, '01:00')).toBe(false);
  });
});

describe('buildRecurrence', () => {
  it('每週：星期去重、由小到大；7 天全選＝每天（與伺服器同一個寫法）', () => {
    expect(buildRecurrence(form({ weekdays: [7, 6, 6] }))).toEqual({ ok: true, value: { kind: 'weekly', byday: [6, 7] } });
    expect(buildRecurrence(form({ weekdays: [3, 1, 2, 7, 5, 4, 6] }))).toEqual({ ok: true, value: { kind: 'daily' } });
    expect(buildRecurrence(form({ weekdays: [] }))).toMatchObject({ ok: false });
  });

  it('農曆：日期去重、由小到大，只收 1–30', () => {
    expect(buildRecurrence(form({ dayMode: 'lunar', lunarDays: [15, 1, 15] }))).toEqual({
      ok: true,
      value: { kind: 'lunar_monthly', days: [1, 15] },
    });
    expect(buildRecurrence(form({ dayMode: 'lunar', lunarDays: [] }))).toMatchObject({ ok: false });
    expect(buildRecurrence(form({ dayMode: 'lunar', lunarDays: [0, 31] }))).toMatchObject({ ok: false });
  });

  it('不定期：說明必填、去空白、最多 100 字（emoji 算 1 字）', () => {
    expect(buildRecurrence(form({ dayMode: 'irregular', irregularNote: '  依廟方公告 ' }))).toEqual({
      ok: true,
      value: { kind: 'irregular', note: '依廟方公告' },
    });
    expect(buildRecurrence(form({ dayMode: 'irregular', irregularNote: '   ' }))).toMatchObject({ ok: false });
    expect(buildRecurrence(form({ dayMode: 'irregular', irregularNote: '🎪'.repeat(100) }))).toMatchObject({ ok: true });
    expect(buildRecurrence(form({ dayMode: 'irregular', irregularNote: '說'.repeat(101) }))).toEqual({
      ok: false,
      error: '不定期的說明最多 100 個字。',
    });
  });

  it('切換模式後只看目前模式的選項（藏起來的勾選不會被送出）', () => {
    expect(buildRecurrence(form({ dayMode: 'lunar', weekdays: [1, 2], lunarDays: [1] }))).toEqual({
      ok: true,
      value: { kind: 'lunar_monthly', days: [1] },
    });
  });

  it('還不知道：不用選哪幾天；只送 kind（伺服器不收多的欄位），之前勾的星期、寫的說明不會跟著送', () => {
    expect(buildRecurrence(form({ dayMode: 'unknown', weekdays: [], irregularNote: '' }))).toEqual({
      ok: true,
      value: { kind: 'unknown' },
    });
    expect(buildRecurrence(form({ dayMode: 'unknown', weekdays: [6], lunarDays: [1], irregularNote: '依公告' }))).toEqual({
      ok: true,
      value: { kind: 'unknown' },
    });
  });
});

describe('validateNewSession', () => {
  it('成功：送出資料庫格式；跨午夜由時間判斷', () => {
    const v = validateNewSession(VENUE, form({ note: '  週末夜市 ' }));
    expect(v).toEqual({
      ok: true,
      closesNextDay: true,
      request: {
        venueId: VENUE,
        session: {
          session_type: 'night_market',
          recurrence: { kind: 'weekly', byday: [6, 7] },
          opens_at: '17:00',
          closes_at: '01:00',
          note: '週末夜市',
        },
        method: 'phone',
        evidenceUrl: null,
      },
    });
  });

  it('只知道是哪一種市場也能新增：營業日選「還不知道」、時間不填', () => {
    const r = validateNewSession(VENUE, form({ dayMode: 'unknown', weekdays: [], opensAt: '', closesAt: '' }));
    expect(r).toMatchObject({
      ok: true,
      request: { session: { recurrence: { kind: 'unknown' }, opens_at: null, closes_at: null } },
    });
  });

  it('時間可以不填；只填開始時間也可以', () => {
    const v = validateNewSession(VENUE, form({ opensAt: '', closesAt: '' }));
    expect(v.ok && v.request.session).toMatchObject({ opens_at: null, closes_at: null });
    const w = validateNewSession(VENUE, form({ opensAt: '0800', closesAt: '' }));
    expect(w.ok && w.request.session).toMatchObject({ opens_at: '08:00', closes_at: null });
    expect(w.ok && w.closesNextDay).toBe(false);
  });

  it('沒選類型、沒選營業日、時間看不懂、時間一樣、備註太長、沒選確認方式 → 各欄位的錯誤', () => {
    const v = validateNewSession(
      VENUE,
      form({ sessionType: null, weekdays: [], opensAt: '25:00', closesAt: 'x', note: '備'.repeat(201), method: null }),
    );
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(Object.keys(v.errors).sort()).toEqual(['closesAt', 'days', 'method', 'note', 'opensAt', 'sessionType']);
    expect(v.errors.opensAt).toBe('開始時間看不懂，請寫成 06:00 這樣（不知道就空白）。');
    // 錯誤用的欄位名稱跟畫面標籤（收攤）一致，不寫「結束」
    expect(v.errors.closesAt).toBe('收攤時間看不懂，請寫成 12:00 這樣（不知道就空白）。');

    const same = validateNewSession(VENUE, form({ opensAt: '6:00', closesAt: '0600' }));
    expect(same).toEqual({ ok: false, errors: { closesAt: '開始和收攤時間不能一樣。' } });
    // 24:00 與 00:00 是同一個時間
    expect(validateNewSession(VENUE, form({ opensAt: '00:00', closesAt: '24:00' })).ok).toBe(false);
  });

  it('備註剛好 200 字可以；201 字不行', () => {
    expect(validateNewSession(VENUE, form({ note: '備'.repeat(200) })).ok).toBe(true);
    expect(validateNewSession(VENUE, form({ note: '備'.repeat(201) })).ok).toBe(false);
  });

  it('官方公告要附 https 網址；其他確認方式不送網址（即使欄位裡有字）', () => {
    expect(validateNewSession(VENUE, form({ method: 'official_notice', evidenceUrl: '' }))).toMatchObject({
      ok: false,
      errors: { evidenceUrl: expect.stringContaining('公告網址') },
    });
    expect(validateNewSession(VENUE, form({ method: 'official_notice', evidenceUrl: 'http://x.gov.tw' })).ok).toBe(false);
    const ok = validateNewSession(VENUE, form({ method: 'official_notice', evidenceUrl: ' https://www.taichung.gov.tw/a ' }));
    expect(ok.ok && ok.request.evidenceUrl).toBe('https://www.taichung.gov.tw/a');
    const phone = validateNewSession(VENUE, form({ method: 'phone', evidenceUrl: 'https://www.taichung.gov.tw/a' }));
    expect(phone.ok && phone.request.evidenceUrl).toBeNull();
  });
});

describe('recurrenceFromPayload', () => {
  it('資料庫格式 → App 格式，預覽文字與場地頁一致', () => {
    const cases: [unknown, string][] = [
      [{ kind: 'weekly', byday: [6, 7] }, '每週六、日'],
      [{ kind: 'daily' }, '每天'],
      [{ kind: 'daily', except_byday: [1] }, '每天（週一公休）'],
      [{ kind: 'lunar_monthly', days: [1, 15] }, '農曆每月初一、十五'],
      [{ kind: 'irregular', note: '依廟方公告' }, '不定期（依廟方公告）'],
      [{ kind: 'unknown' }, '營業日未提供'],
    ];
    for (const [raw, text] of cases) {
      const r = recurrenceFromPayload(raw);
      expect(r).not.toBeNull();
      expect(formatRecurrence(r!)).toBe(text);
    }
  });

  it.each([
    null,
    'weekly',
    { kind: 'weekly', byday: [] },
    { kind: 'weekly', byday: [0] },
    { kind: 'weekly', byday: ['1'] },
    { kind: 'daily', except_byday: [8] },
    { kind: 'lunar_monthly', days: [31] },
    { kind: 'irregular', note: ' ' },
    { kind: 'monthly', days: [1] },
  ])('格式不對 %j → null', (raw) => {
    expect(recurrenceFromPayload(raw)).toBeNull();
  });
});

describe('parseAddedSession', () => {
  const OK = {
    id: '8a6e0f6c-0000-4000-8000-000000000021',
    venue_id: VENUE,
    version: 1,
    session_type: 'night_market',
    recurrence: { kind: 'weekly', byday: [6, 7] },
    opens_at: '17:00',
    closes_at: '01:00',
    closes_next_day: true,
    note: '週末夜市',
    source_id: '8a6e0f6c-0000-4000-8000-000000000022',
    verification_level: 'official_confirmed',
    verified_at: '2026-12-03T02:00:00+00:00',
  };

  it('解析成功', () => {
    expect(parseAddedSession(OK)).toEqual({
      id: OK.id,
      venueId: VENUE,
      sessionType: 'night_market',
      recurrence: { kind: 'weekly', byday: [6, 7] },
      opensAt: '17:00',
      closesAt: '01:00',
      closesNextDay: true,
      note: '週末夜市',
      verificationLevel: 'official_confirmed',
      verifiedAt: OK.verified_at,
    });
    expect(parseAddedSession({ ...OK, opens_at: null, closes_at: null, note: null })).toMatchObject({
      opensAt: null,
      closesAt: null,
      note: null,
    });
  });

  it.each([
    ['id', 'x'],
    ['session_type', 'public_market'],
    ['session_type', 'toString'],
    ['recurrence', { kind: 'weekly', byday: [] }],
    ['opens_at', '17:00:00'],
    ['closes_at', 1700],
    ['closes_next_day', 'true'],
    ['note', 1],
    ['verification_level', 'trusted'],
    ['verified_at', null],
  ])('%s = %j → AddedSessionFormatError', (key, value) => {
    expect(() => parseAddedSession({ ...OK, [key]: value })).toThrow(AddedSessionFormatError);
  });

  it('不是物件 → AddedSessionFormatError', () => {
    expect(() => parseAddedSession(null)).toThrow(AddedSessionFormatError);
    expect(() => parseAddedSession('ok')).toThrow(AddedSessionFormatError);
  });
});

describe('sessionDraftPreview（送出前的白話預覽）', () => {
  it('看得懂的部分才顯示：營業日照伺服器的整理規則、收攤比開始早寫「翌日」', () => {
    expect(sessionDraftPreview(form())).toEqual({
      days: '每週六、日',
      time: '17:00–翌日01:00',
      when: '每週六、日・17:00–翌日01:00',
      closesNextDay: true,
    });
    expect(sessionDraftPreview(form({ weekdays: [7, 1, 2, 3, 4, 5, 6] }))).toMatchObject({ days: '每天' });
    expect(sessionDraftPreview(form({ opensAt: '06:00', closesAt: '12:00' }))).toMatchObject({
      time: '06:00–12:00',
      closesNextDay: false,
    });
    expect(sessionDraftPreview(form({ dayMode: 'lunar', lunarDays: [15, 1] })).days).toBe('農曆每月初一、十五');
    expect(sessionDraftPreview(form({ dayMode: 'irregular', irregularNote: ' 依廟方公告 ' })).days).toBe('不定期（依廟方公告）');
  });

  it('把 05:00 打成 17:00：開始 06:00、收攤 05:00 → 預覽寫翌日，送出前就看得到', () => {
    expect(sessionDraftPreview(form({ opensAt: '6', closesAt: '5' }))).toMatchObject({
      time: '06:00–翌日05:00',
      closesNextDay: true,
    });
  });

  it('時間都空白 → 時間未提供；只填開始 → 「起」', () => {
    expect(sessionDraftPreview(form({ opensAt: '', closesAt: '' })).time).toBe('時間未提供');
    expect(sessionDraftPreview(form({ opensAt: '17', closesAt: '' })).time).toBe('17:00 起');
  });

  it('還不知道哪幾天：整句和場地頁一樣；有打時間就照樣顯示時間', () => {
    const blank = form({ dayMode: 'unknown', weekdays: [], opensAt: '', closesAt: '' });
    expect(sessionDraftPreview(blank).when).toBe('營業日、營業時間還沒有資料');
    expect(sessionDraftPreview({ ...blank, opensAt: '6', closesAt: '12' }).when).toBe('營業日未提供・06:00–12:00');
  });

  it('整句要營業日、時間都看得懂才有；少一樣就是 null，畫面照舊分開寫缺哪一樣', () => {
    expect(sessionDraftPreview(form({ weekdays: [] }))).toMatchObject({ days: null, time: '17:00–翌日01:00', when: null });
    expect(sessionDraftPreview(form({ opensAt: '25:00' }))).toMatchObject({ days: '每週六、日', time: null, when: null });
  });

  it('看不懂或還沒選 → null（錯誤在按送出後才顯示），不會顯示錯的預覽', () => {
    expect(sessionDraftPreview(form({ weekdays: [] })).days).toBeNull();
    expect(sessionDraftPreview(form({ dayMode: 'irregular', irregularNote: '  ' })).days).toBeNull();
    expect(sessionDraftPreview(form({ opensAt: '25:00' }))).toMatchObject({ time: null, closesNextDay: false });
    expect(sessionDraftPreview(form({ closesAt: 'abc' })).time).toBeNull();
    // 開始和結束一樣：伺服器會擋，預覽不顯示「17:00–17:00」
    expect(sessionDraftPreview(form({ opensAt: '17:00', closesAt: '1700' }))).toMatchObject({ time: null });
  });
});
