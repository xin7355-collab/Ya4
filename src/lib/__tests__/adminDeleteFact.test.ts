/**
 * 「刪除（建錯了）」——營業時段、攤位費方案、招商：要刪哪一筆、摘要、會發生什麼、前後接著的期間與最後一筆的提醒、
 * 原因檢查（與伺服器 admin_delete_fact 相同：去頭尾空白後 1–200 字、Unicode 字元數）、確認對話框、回傳解析、成功畫面。
 */
import { describe, expect, it } from '@jest/globals';

import {
  DELETE_FACT_REASON_MAX,
  DeleteFactResultFormatError,
  deleteFactConfirmCopy,
  deleteFactEffects,
  deleteFactScreenTitle,
  deleteFactSubmitLabel,
  deleteFactWarnings,
  deleteFactWhenToUse,
  deleteTargetSummary,
  deletedFactDone,
  findDeleteTarget,
  parseDeletableFactType,
  parseDeletedFact,
  validateDeleteFact,
  type DeleteTarget,
} from '@/lib/adminDeleteFact';
import type { Recruitment, StallFeePlan, VenueDetail, VenueSession } from '@/types/domain';

const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const FACT_ID = '22222222-2222-4222-8222-222222222222';

function session(patch: Partial<VenueSession> = {}): VenueSession {
  return {
    id: 's',
    sessionType: 'night_market',
    recurrence: { kind: 'weekly', byday: [6, 7] },
    opensAt: '17:00',
    closesAt: '01:00',
    closesNextDay: true,
    validFrom: null,
    validUntil: null,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: ago(3 * DAY),
    version: 1,
    ...patch,
  };
}

function plan(patch: Partial<StallFeePlan> = {}): StallFeePlan {
  return {
    id: 'p',
    venueId: 'v',
    planLabel: '一般攤位',
    locationTier: 'standard',
    goodsScope: 'food',
    stallWidthM: null,
    stallDepthM: null,
    sizeNote: null,
    validFrom: '2026-11-01',
    validUntil: null,
    observedAt: null,
    verifiedAt: ago(3 * DAY),
    verificationLevel: 'staff_verified',
    source: null,
    note: null,
    powerAvailable: null,
    waterAvailable: null,
    restrictions: null,
    components: [
      {
        id: 'c',
        component: 'rent',
        amountMin: 3000,
        amountMax: 3000,
        pctMin: null,
        pctMax: null,
        unit: 'per_month',
        refundable: false,
        note: null,
      },
    ],
    version: 1,
    ...patch,
  };
}

function rec(patch: Partial<Recruitment> = {}): Recruitment {
  return {
    id: 'r',
    venueId: 'v',
    status: 'open',
    applyFrom: null,
    applyUntil: null,
    applyMethod: null,
    applyUrl: null,
    selection: null,
    quota: null,
    goodsRestrictions: null,
    foodSafetyReq: null,
    requiredDocuments: [],
    contactNote: null,
    deadlineAt: null,
    resultAnnounceAt: null,
    verificationLevel: 'staff_verified',
    verifiedAt: ago(2 * DAY),
    version: 1,
    ...patch,
  };
}

type Lists = Pick<VenueDetail, 'sessions' | 'feePlans' | 'recruitments'>;
const lists = (patch: Partial<Lists> = {}): Lists => ({ sessions: [], feePlans: [], recruitments: [], ...patch });

describe('parseDeletableFactType（網址參數）', () => {
  it('只認得三種；場地（venue_core）走下架，不在這裡刪', () => {
    expect(parseDeletableFactType('venue_session')).toBe('venue_session');
    expect(parseDeletableFactType('stall_fee')).toBe('stall_fee');
    expect(parseDeletableFactType('recruitment')).toBe('recruitment');
    for (const bad of ['venue_core', '', 'VENUE_SESSION', 'toString', 'constructor', undefined, null, 1, ['stall_fee']]) {
      expect(parseDeletableFactType(bad)).toBeNull();
    }
  });
});

describe('畫面標題、按鈕、什麼時候用', () => {
  it('三種各自的標題與送出按鈕', () => {
    expect(deleteFactScreenTitle('venue_session')).toBe('刪除營業時段');
    expect(deleteFactScreenTitle('stall_fee')).toBe('刪除攤位費方案');
    expect(deleteFactScreenTitle('recruitment')).toBe('刪除招商資訊');
    expect(deleteFactSubmitLabel('venue_session')).toBe('刪除這個時段');
    expect(deleteFactSubmitLabel('stall_fee')).toBe('刪除這個方案');
    expect(deleteFactSubmitLabel('recruitment')).toBe('刪除這筆招商');
  });

  it('什麼時候用刪除、什麼時候改用修改（按鈕名稱與場地管理頁一致）', () => {
    expect(deleteFactWhenToUse('venue_session')).toContain('「修改／結束這個時段」');
    expect(deleteFactWhenToUse('stall_fee')).toContain('「修改這個方案」');
    expect(deleteFactWhenToUse('recruitment')).toContain('「更新這筆」');
    for (const t of ['venue_session', 'stall_fee', 'recruitment'] as const) {
      expect(deleteFactWhenToUse(t)).toMatch(/^建到別的場地、重複建立/);
    }
  });
});

describe('findDeleteTarget', () => {
  const venue = lists({
    sessions: [session({ id: 's1' }), session({ id: 's2' })],
    feePlans: [plan({ id: 'p1' })],
    recruitments: [rec({ id: 'r1' })],
  });

  it('在對應的清單裡找', () => {
    expect(findDeleteTarget(venue, 'venue_session', 's2')).toEqual({ type: 'venue_session', item: venue.sessions[1] });
    expect(findDeleteTarget(venue, 'stall_fee', 'p1')).toEqual({ type: 'stall_fee', item: venue.feePlans[0] });
    expect(findDeleteTarget(venue, 'recruitment', 'r1')).toEqual({ type: 'recruitment', item: venue.recruitments[0] });
  });

  it('找不到（已刪除、更正過、種類與 id 對不上、沒有 id）是 null', () => {
    expect(findDeleteTarget(venue, 'venue_session', 'gone')).toBeNull();
    expect(findDeleteTarget(venue, 'stall_fee', 's1')).toBeNull();
    expect(findDeleteTarget(venue, 'recruitment', 'p1')).toBeNull();
    expect(findDeleteTarget(venue, 'venue_session', '')).toBeNull();
    expect(findDeleteTarget(venue, 'venue_session', undefined)).toBeNull();
    expect(findDeleteTarget(venue, 'venue_session', null)).toBeNull();
  });
});

describe('deleteTargetSummary（認得出是哪一筆）', () => {
  it('營業時段：類型、營業日・時間、期間、備註、幾天前確認', () => {
    expect(deleteTargetSummary({ type: 'venue_session', item: session({ note: '雨天照常' }) }, NOW)).toEqual({
      title: '夜市',
      badge: null,
      lines: ['每週六、日・17:00–翌日01:00', '備註：雨天照常', '3 天前確認'],
    });
    const ended = deleteTargetSummary({ type: 'venue_session', item: session({ validUntil: '2026-12-01' }) }, NOW);
    expect(ended.badge).toBe('已結束');
    expect(ended.lines).toContain('期間：至 2026/11/30');
    const future = deleteTargetSummary({ type: 'venue_session', item: session({ validFrom: '2027-01-01' }) }, NOW);
    expect(future.badge).toBe('還沒開始');
    expect(future.lines).toContain('期間：2027/01/01 起');
  });

  it('攤位費方案：名稱、品項與尺寸、適用期間、費用、幾天前確認', () => {
    expect(
      deleteTargetSummary({ type: 'stall_fee', item: plan({ stallWidthM: 2.5, stallDepthM: 1.8 }) }, NOW),
    ).toEqual({
      title: '一般攤位',
      badge: null,
      lines: ['食品攤・2.5×1.8 公尺', '適用期間：2026/11/01 起', '攤位租金 NT$3,000／月', '3 天前確認'],
    });
    const ended = deleteTargetSummary({ type: 'stall_fee', item: plan({ validUntil: '2026-12-01' }) }, NOW);
    expect(ended.badge).toBe('已結束');
    expect(ended.lines).toContain('適用期間：2026/11/01 至 2026/11/30');
  });

  it('招商：實際狀態、報名期間、報名方式、聯絡說明；期限已過的「招商中」標出資料寫的狀態', () => {
    expect(
      deleteTargetSummary(
        {
          type: 'recruitment',
          item: rec({ applyFrom: '2026-12-10', applyUntil: '2027-01-01', applyMethod: 'online_form', contactNote: '洽管理室' }),
        },
        NOW,
      ),
    ).toEqual({
      title: '招商中',
      badge: null,
      lines: ['報名 2026/12/10 至 2026/12/31', '線上表單', '聯絡：洽管理室', '2 天前確認'],
    });
    const expired = deleteTargetSummary({ type: 'recruitment', item: rec({ applyUntil: '2026-11-01' }) }, NOW);
    expect(expired.title).toBe('已截止');
    expect(expired.badge).toBe('資料寫「招商中」');
  });
});

describe('deleteFactEffects（一定會發生的事）', () => {
  it('攤販看不到、原因只有管理員看得到、App 裡不能復原', () => {
    for (const t of ['venue_session', 'stall_fee', 'recruitment'] as const) {
      const lines = deleteFactEffects(t);
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatch(/^攤販在場地頁/);
      expect(lines.slice(1)).toEqual(['原因只有管理員看得到。', 'App 裡不能復原；刪錯了請找 Claude。']);
    }
    expect(deleteFactEffects('stall_fee')[0]).toContain('攤位費估算也不再算它');
  });
});

describe('deleteFactWarnings（要先知道的事）', () => {
  it('前一段接著這一段（從某天起改）：前一段不會延長，講出前一段的最後一天與沒有那一段的日期', () => {
    const before = session({ id: 'a', validUntil: '2026-12-10' });
    const self = session({ id: 'b', validFrom: '2026-12-10', opensAt: '18:00' });
    const w = deleteFactWarnings({ type: 'venue_session', item: self }, lists({ sessions: [before, self] }), NOW);
    expect(w).toEqual([
      '前一段「夜市」只到 2026/12/09 為止；刪掉這個時段不會讓它延長，2026/12/10 以後場地頁就沒有這兩段的營業時間。' +
        '只是內容填錯請改用「修改／結束這個時段」的「原本就填錯了」；要讓前一段繼續有效請找 Claude。',
    ]);
  });

  it('後一段接著這一段：不會跟著刪除、不會提早開始；後一段還沒開始也算這個場地還有時段', () => {
    const self = session({ id: 'a', validUntil: '2026-12-10' });
    const after = session({ id: 'b', sessionType: 'evening_market', validFrom: '2026-12-10' });
    const w = deleteFactWarnings({ type: 'venue_session', item: self }, lists({ sessions: [self, after] }), NOW);
    expect(w).toEqual(['後面接著「黃昏市場」（2026/12/10 起）：不會跟著刪除，也不會提早開始。']);
  });

  it('攤位費改價：前一段與後一段都用方案名稱，指到「修改這個方案」', () => {
    const old = plan({ id: 'old', validFrom: '2026-01-01', validUntil: '2026-12-01' });
    const self = plan({ id: 'new', planLabel: '一般攤位（新價）', validFrom: '2026-12-01', validUntil: '2027-01-01' });
    const next = plan({ id: 'next', planLabel: '一般攤位（明年）', validFrom: '2027-01-01' });
    const w = deleteFactWarnings({ type: 'stall_fee', item: self }, lists({ feePlans: [old, self, next] }), NOW);
    expect(w).toEqual([
      '前一段「一般攤位」只到 2026/11/30 為止；刪掉這個方案不會讓它延長，2026/12/01 以後場地頁就沒有這兩個方案的價錢。' +
        '只是內容填錯請改用「修改這個方案」的「原本就填錯了」；要讓前一段繼續有效請找 Claude。',
      '後面接著「一般攤位（明年）」（2027/01/01 起）：不會跟著刪除，也不會提早開始。',
    ]);
  });

  it('沒有日期（沒有開始日、沒有結束日）不算接著', () => {
    const a = session({ id: 'a' });
    const b = session({ id: 'b' });
    expect(deleteFactWarnings({ type: 'venue_session', item: b }, lists({ sessions: [a, b] }), NOW)).toEqual([]);
  });

  it('刪掉最後一筆還有效（或還沒開始）的：資料完整度會變成還要補；已結束的不算', () => {
    const only = session({ id: 'only' });
    expect(deleteFactWarnings({ type: 'venue_session', item: only }, lists({ sessions: [only] }), NOW)).toEqual([
      '刪掉之後這個場地就沒有營業時段了（已結束的不算），資料完整度會變成還要補營業時段。',
    ]);
    const ended = session({ id: 'ended', validUntil: '2026-11-01' });
    expect(
      deleteFactWarnings({ type: 'venue_session', item: only }, lists({ sessions: [only, ended] }), NOW),
    ).toEqual(['刪掉之後這個場地就沒有營業時段了（已結束的不算），資料完整度會變成還要補營業時段。']);
    const future = plan({ id: 'future', validFrom: '2027-01-01' });
    expect(deleteFactWarnings({ type: 'stall_fee', item: future }, lists({ feePlans: [future] }), NOW)).toEqual([
      '刪掉之後這個場地就沒有攤位費了（已結束的不算），資料完整度會變成還要補攤位費。',
    ]);
  });

  it('刪的是已結束的：不影響資料完整度，不提醒', () => {
    const ended = session({ id: 'ended', validUntil: '2026-12-01' });
    expect(deleteFactWarnings({ type: 'venue_session', item: ended }, lists({ sessions: [ended] }), NOW)).toEqual([]);
    // 今天結束（結束日不含）也算已結束，與場地管理頁的徽章同一條線
    const endsToday = plan({ id: 'p', validUntil: '2026-12-03' });
    expect(deleteFactWarnings({ type: 'stall_fee', item: endsToday }, lists({ feePlans: [endsToday] }), NOW)).toEqual(
      [],
    );
  });

  it('前一段已經結束、這一段是唯一還有效的：兩個提醒都要有（先講前一段）', () => {
    const before = session({ id: 'a', validUntil: '2026-12-01' });
    const self = session({ id: 'b', validFrom: '2026-12-01' });
    const w = deleteFactWarnings({ type: 'venue_session', item: self }, lists({ sessions: [before, self] }), NOW);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatch(/^前一段「夜市」只到 2026\/11\/30 為止/);
    expect(w[1]).toBe('刪掉之後這個場地就沒有營業時段了（已結束的不算），資料完整度會變成還要補營業時段。');
  });

  it('招商：只剩這一筆才提醒（已截止的也算有資料，與場地清單相同）', () => {
    const only = rec({ id: 'r1' });
    expect(deleteFactWarnings({ type: 'recruitment', item: only }, lists({ recruitments: [only] }), NOW)).toEqual([
      '刪掉之後這個場地就沒有招商資料了，資料完整度會變成還要補招商。',
    ]);
    const closed = rec({ id: 'r2', status: 'closed' });
    expect(
      deleteFactWarnings({ type: 'recruitment', item: only }, lists({ recruitments: [only, closed] }), NOW),
    ).toEqual([]);
  });

  it('別種資料不影響（刪時段不看攤位費）', () => {
    const only = session({ id: 'only' });
    expect(
      deleteFactWarnings(
        { type: 'venue_session', item: only },
        lists({ sessions: [only], feePlans: [plan()], recruitments: [rec()] }),
        NOW,
      ),
    ).toHaveLength(1);
  });
});

describe('validateDeleteFact（原因）', () => {
  const target: DeleteTarget = { type: 'stall_fee', item: plan({ id: FACT_ID, version: 7 }) };

  it('沒寫或只有空白（含全形空白、換行）：請寫原因', () => {
    for (const reason of ['', '   ', '　\n\t ']) {
      expect(validateDeleteFact(target, { reason })).toEqual({
        ok: false,
        errors: { reason: '請寫刪除原因（例：建到別的場地、重複建立）。' },
      });
    }
  });

  it('去頭尾空白後送出；帶打開畫面時的版本號', () => {
    expect(validateDeleteFact(target, { reason: ' 　重複建立\n' })).toEqual({
      ok: true,
      request: { factType: 'stall_fee', factId: FACT_ID, version: 7, reason: '重複建立' },
    });
  });

  it(`最多 ${DELETE_FACT_REASON_MAX} 字（用 Unicode 字元數，emoji 算 1 字，與伺服器 char_length 相同）`, () => {
    const max = '😀'.repeat(DELETE_FACT_REASON_MAX);
    expect(max.length).toBe(DELETE_FACT_REASON_MAX * 2);
    expect(validateDeleteFact(target, { reason: max })).toMatchObject({ ok: true, request: { reason: max } });
    expect(validateDeleteFact(target, { reason: `${max}好` })).toEqual({
      ok: false,
      errors: { reason: `刪除原因最多 ${DELETE_FACT_REASON_MAX} 字（現在 ${DELETE_FACT_REASON_MAX + 1} 字）。` },
    });
    // 頭尾空白不算字數
    expect(validateDeleteFact(target, { reason: `  ${max}  ` }).ok).toBe(true);
  });
});

describe('deleteFactConfirmCopy（二次確認）', () => {
  it('講出場地、哪一筆、不能復原與原因；按鈕是「刪除」', () => {
    expect(deleteFactConfirmCopy({ type: 'venue_session', item: session() }, '東區夜市', '重複建立')).toEqual({
      title: '刪除這個時段？',
      message: '「東區夜市」的「夜市」時段會從 App 消失，攤販都看不到。App 裡不能復原，刪錯了要請 Claude 處理。\n\n原因：重複建立',
      confirmLabel: '刪除',
    });
    expect(deleteFactConfirmCopy({ type: 'stall_fee', item: plan() }, '東區夜市', 'x').message).toMatch(
      /^「東區夜市」的「一般攤位」攤位費方案會從 App 消失/,
    );
    const r = deleteFactConfirmCopy({ type: 'recruitment', item: rec() }, '東區夜市', 'x');
    expect(r.title).toBe('刪除這筆招商？');
    expect(r.message).toMatch(/^「東區夜市」的這筆招商資訊會從 App 消失/);
  });
});

describe('parseDeletedFact（伺服器回傳）', () => {
  const ok = {
    fact_type: 'venue_session',
    id: FACT_ID,
    venue_id: VENUE_ID,
    version: 2,
    deleted_at: '2026-12-03T04:00:00.123+00:00',
    deleted_reason: '重複建立',
  };

  it('轉成畫面用的欄位', () => {
    expect(parseDeletedFact(ok)).toEqual({
      factType: 'venue_session',
      id: FACT_ID,
      venueId: VENUE_ID,
      version: 2,
      deletedAt: '2026-12-03T04:00:00.123+00:00',
      deletedReason: '重複建立',
    });
  });

  it('格式不對就丟 DeleteFactResultFormatError（不要當成刪除成功）', () => {
    const bad: unknown[] = [
      null,
      'ok',
      [],
      { ...ok, fact_type: 'venue_core' },
      { ...ok, fact_type: undefined },
      { ...ok, id: 'not-a-uuid' },
      { ...ok, venue_id: null },
      { ...ok, version: 1 }, // 刪除一定會讓版本號加 1
      { ...ok, version: 2.5 },
      { ...ok, version: '2' },
      { ...ok, deleted_at: '' },
      { ...ok, deleted_at: null },
      { ...ok, deleted_reason: '' },
    ];
    for (const raw of bad) {
      expect(() => parseDeletedFact(raw)).toThrow(DeleteFactResultFormatError);
    }
  });
});

describe('deletedFactDone（成功畫面）', () => {
  it('名稱用打開畫面時的那一筆，原因用伺服器存下來的', () => {
    const done = deletedFactDone(
      { type: 'venue_session', item: session({ sessionType: 'morning_market' }) },
      parseDeletedFact({
        fact_type: 'venue_session',
        id: FACT_ID,
        venue_id: VENUE_ID,
        version: 3,
        deleted_at: '2026-12-03T04:00:00Z',
        deleted_reason: '建到別的場地',
      }),
    );
    expect(done).toEqual({
      venueId: VENUE_ID,
      title: '已刪除「早市」時段',
      lines: ['原因：建到別的場地', '攤販在場地頁、地圖與找攤位都不會再看到這個時段，也不會留成「曾經有效」的紀錄。'],
    });
    const fee = deletedFactDone(
      { type: 'stall_fee', item: plan() },
      parseDeletedFact({
        fact_type: 'stall_fee',
        id: FACT_ID,
        venue_id: VENUE_ID,
        version: 2,
        deleted_at: '2026-12-03T04:00:00Z',
        deleted_reason: '重複建立',
      }),
    );
    expect(fee.title).toBe('已刪除「一般攤位」攤位費方案');
    const r = deletedFactDone(
      { type: 'recruitment', item: rec() },
      parseDeletedFact({
        fact_type: 'recruitment',
        id: FACT_ID,
        venue_id: VENUE_ID,
        version: 2,
        deleted_at: '2026-12-03T04:00:00Z',
        deleted_reason: '重複建立',
      }),
    );
    expect(r.title).toBe('已刪除這筆招商資訊');
    expect(r.lines[1]).toBe('攤販在場地頁與找攤位都不會再看到這筆招商。');
  });
});
