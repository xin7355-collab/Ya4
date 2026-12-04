/**
 * 「仍正確」：可勾選的清單、表單檢查、回傳解析、逐筆送出與重試（純函式）。
 * 伺服器端的規則（版本號、已結束、內容不動）在 supabase/tests/83_admin_confirm_fact.sql。
 */
import { describe, expect, it } from '@jest/globals';

import { ADMIN_ERROR_MESSAGES, AdminApiError } from '@/lib/adminError';
import {
  CONFIRM_BATCH_MAX,
  ConfirmedFactFormatError,
  NOT_SENT_TEXT,
  carriedSelection,
  confirmGroupsOf,
  confirmItemsOf,
  confirmKey,
  confirmResultRows,
  countConfirmErrors,
  emptyConfirmForm,
  isPerItemConfirmError,
  parseConfirmedFact,
  runConfirmBatch,
  summarizeConfirmOutcomes,
  toggleConfirmKey,
  unconfirmedPicks,
  validateConfirmForm,
  type ConfirmFactRequest,
  type ConfirmGroup,
  type ConfirmOutcome,
  type ConfirmedFact,
} from '@/lib/confirmFacts';
import type { Recruitment, StallFeeComponent, StallFeePlan, VenueDetail, VenueSession } from '@/types/domain';

const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const uuid = (n: number) => `8a6e0f6c-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VID = uuid(11);

function session(p: Partial<VenueSession> = {}): VenueSession {
  return {
    id: uuid(21),
    sessionType: 'night_market',
    recurrence: { kind: 'daily' },
    opensAt: '17:00',
    closesAt: '01:00',
    closesNextDay: true,
    validFrom: '2026-01-01',
    validUntil: null,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: ago(3),
    version: 2,
    ...p,
  };
}

function comp(p: Partial<StallFeeComponent> = {}): StallFeeComponent {
  return {
    id: 'c',
    component: 'rent',
    amountMin: 3000,
    amountMax: 3000,
    pctMin: null,
    pctMax: null,
    unit: 'per_month',
    refundable: false,
    note: null,
    ...p,
  };
}

function plan(p: Partial<StallFeePlan> = {}): StallFeePlan {
  return {
    id: uuid(31),
    venueId: VID,
    planLabel: '一般攤位',
    locationTier: 'standard',
    goodsScope: 'food',
    stallWidthM: 2,
    stallDepthM: 1.5,
    sizeNote: null,
    validFrom: '2026-11-01',
    validUntil: null,
    observedAt: null,
    verifiedAt: ago(3),
    verificationLevel: 'staff_verified',
    source: null,
    note: null,
    powerAvailable: true,
    waterAvailable: null,
    restrictions: null,
    components: [comp()],
    version: 3,
    ...p,
  };
}

function recruitment(p: Partial<Recruitment> = {}): Recruitment {
  return {
    id: uuid(41),
    venueId: VID,
    status: 'always_open',
    applyFrom: null,
    applyUntil: null,
    applyMethod: 'phone',
    applyUrl: null,
    selection: 'first_come',
    quota: null,
    goodsRestrictions: null,
    foodSafetyReq: null,
    requiredDocuments: [],
    contactNote: null,
    deadlineAt: null,
    resultAnnounceAt: null,
    verificationLevel: 'staff_verified',
    verifiedAt: ago(3),
    version: 4,
    ...p,
  };
}

function venue(p: Partial<VenueDetail> = {}): VenueDetail {
  return {
    id: VID,
    shortId: 'k7m2q9xa',
    name: '臺中測試市場',
    venueKind: 'public_market',
    legalBasis: 'public_market',
    status: 'published',
    isDemo: false,
    countyCode: '66000',
    countyName: '臺中市',
    districtCode: '66000010',
    districtName: '中區',
    address: '測試路 1 號',
    lng: 120.68,
    lat: 24.14,
    sessionTypes: ['night_market'],
    rentMin: 3000,
    rentMax: 3000,
    rentUnit: 'per_month',
    recruitmentStatus: 'always_open',
    verificationLevel: 'staff_verified',
    verifiedAt: ago(100),
    freshness: 'fresh',
    aliases: [],
    description: null,
    managerOrg: '市場自治會',
    websiteUrl: null,
    socialUrl: null,
    contactPhone: null,
    locationMethod: 'pin',
    source: null,
    sessions: [session()],
    feePlans: [plan()],
    recruitments: [recruitment()],
    goods: [],
    version: 5,
    needsReview: false,
    ...p,
  };
}

const groupOf = (groups: readonly ConfirmGroup[], type: ConfirmGroup['type']) => {
  const g = groups.find((x) => x.type === type);
  if (!g) throw new Error(`沒有 ${type}`);
  return g;
};

describe('confirmGroupsOf：四個區段', () => {
  it('順序：基本資料 → 時段 → 攤位費 → 招商；每筆帶打開時的版本號', () => {
    const groups = confirmGroupsOf(venue(), NOW);
    expect(groups.map((g) => g.label)).toEqual(['場地基本資料', '營業時段', '攤位費', '招商']);
    expect(confirmItemsOf(groups).map((i) => [i.key, i.version])).toEqual([
      [`venue_core:${VID}`, 5],
      [`venue_session:${uuid(21)}`, 2],
      [`stall_fee:${uuid(31)}`, 3],
      [`recruitment:${uuid(41)}`, 4],
    ]);
  });

  it('基本資料：類型、合法性、行政區＋地址、管理單位；365 天內不算要更新', () => {
    const item = groupOf(confirmGroupsOf(venue(), NOW), 'venue_core').items[0];
    expect(item.title).toBe('臺中測試市場');
    expect(item.lines).toEqual(['公有市場・合法性：公有市場', '中區・測試路 1 號', '管理或主辦：市場自治會']);
    expect(item.verified).toBe('100 天前確認');
    expect(item.stale).toBe(false);
  });

  it('基本資料：超過 365 天才標要更新（與管理首頁「待更新」同一條線）；未查證的合法性照原字', () => {
    const v = venue({ verifiedAt: ago(400), legalBasis: 'unknown', address: null, managerOrg: null });
    const item = groupOf(confirmGroupsOf(v, NOW), 'venue_core').items[0];
    expect(item.stale).toBe(true);
    expect(item.verified).toBe('400 天前確認（要更新）');
    expect(item.lines).toEqual(['公有市場・合法性未查證', '中區']);
  });

  it('基本資料：有電話、網址時也列出來（管理單位之後，順序同修改表單）', () => {
    const v = venue({
      contactPhone: '04-2222-3333 轉 123',
      websiteUrl: 'https://example.com/m',
      socialUrl: 'https://example.com/s',
    });
    const item = groupOf(confirmGroupsOf(v, NOW), 'venue_core').items[0];
    expect(item.lines).toEqual([
      '公有市場・合法性：公有市場',
      '中區・測試路 1 號',
      '管理或主辦：市場自治會',
      '電話：04-2222-3333 轉 123',
      '網站：https://example.com/m',
      '社群：https://example.com/s',
    ]);
  });

  it('營業時段：已結束的不列（寫出幾個沒列）、未來才開始的標「起」、有結束日的寫適用期間、超過 30 天要更新', () => {
    const v = venue({
      sessions: [
        session({ id: uuid(21), verifiedAt: ago(31) }),
        session({ id: uuid(22), validUntil: '2026-12-03' }), // 到今天為止（不含）＝已結束
        session({ id: uuid(23), validFrom: '2026-12-20', validUntil: '2027-02-01', note: '冬季延長' }),
      ],
    });
    const g = groupOf(confirmGroupsOf(v, NOW), 'venue_session');
    expect(g.items.map((i) => i.id)).toEqual([uuid(21), uuid(23)]);
    expect(g.endedCount).toBe(1);
    expect(g.hint).toContain('已結束的 1 個時段不用確認');
    expect(g.items[0]).toMatchObject({
      title: '夜市',
      badge: null,
      lines: ['每天・17:00–翌日01:00'],
      verified: '31 天前確認（要更新）',
      stale: true,
    });
    expect(g.items[1]).toMatchObject({
      badge: '2026/12/20 起',
      lines: ['每天・17:00–翌日01:00', '適用期間：2026/12/20 至 2027/01/31', '備註：冬季延長'],
      stale: false,
    });
  });

  it('營業時段：沒有任何時段、或全部已結束，說法不同', () => {
    expect(groupOf(confirmGroupsOf(venue({ sessions: [] }), NOW), 'venue_session')).toMatchObject({
      items: [],
      emptyText: '還沒有營業時段。',
      hint: '營業日、時間都沒變才勾。',
    });
    const ended = venue({ sessions: [session({ validUntil: '2026-11-01' })] });
    expect(groupOf(confirmGroupsOf(ended, NOW), 'venue_session')).toMatchObject({
      items: [],
      endedCount: 1,
      emptyText: '目前沒有有效的營業時段。',
    });
  });

  it('攤位費：每一項費用都列出（不像管理頁只列 3 項）、押金寫可不可以退、電水與限制都在', () => {
    const p = plan({
      restrictions: '不可用明火',
      components: [
        comp({ component: 'rent', amountMin: 3000, amountMax: 3500 }),
        comp({ component: 'management', amountMin: 600, amountMax: 600 }),
        comp({ component: 'cleaning', amountMin: 50, amountMax: 50, unit: 'per_operating_day' }),
        comp({ component: 'electricity', amountMin: 100, amountMax: 100, unit: 'per_lamp', note: '每盞燈' }),
        comp({ component: 'deposit', amountMin: 5000, amountMax: 5000, unit: 'one_time', refundable: true }),
        comp({ component: 'deposit', amountMin: 1000, amountMax: 1000, unit: 'one_time', refundable: false }),
      ],
    });
    const item = groupOf(confirmGroupsOf(venue({ feePlans: [p] }), NOW), 'stall_fee').items[0];
    expect(item.title).toBe('一般攤位');
    expect(item.lines[0]).toBe('食品攤・2×1.5 公尺');
    expect(item.lines.slice(1, 7)).toEqual([
      expect.stringMatching(/^攤位租金 NT\$3,000–3,500/),
      expect.stringMatching(/^管理費 NT\$600/),
      expect.stringMatching(/^清潔費 NT\$50/),
      expect.stringMatching(/^電費 NT\$100[^・]*・每盞燈$/),
      '押金／保證金 NT$5,000（一次）・可退還',
      '押金／保證金 NT$1,000（一次）・不退還',
    ]);
    expect(item.lines).toContain('限制：不可用明火');
    expect(item.lines.some((l) => l.includes('有電'))).toBe(true);
  });

  it('攤位費：已結束的方案不列；未來才開始的標「起」；沒有費用項目照實寫', () => {
    const v = venue({
      feePlans: [
        plan({ id: uuid(31), validFrom: '2026-01-01', validUntil: '2026-11-01' }),
        plan({ id: uuid(32), validFrom: '2026-12-20', components: [] }),
      ],
    });
    const g = groupOf(confirmGroupsOf(v, NOW), 'stall_fee');
    expect(g.items.map((i) => i.id)).toEqual([uuid(32)]);
    expect(g.endedCount).toBe(1);
    expect(g.hint).toContain('已結束的 1 個方案不用確認');
    expect(g.items[0].badge).toBe('2026/12/20 起');
    expect(g.items[0].lines).toContain('沒有費用項目');
    expect(g.items[0].lines.some((l) => l.startsWith('適用期間'))).toBe(false);
  });

  it('攤位費：改價後現行方案有結束日 → 寫出適用期間（結束日不含，顯示到前一天）', () => {
    const v = venue({ feePlans: [plan({ id: uuid(33), validFrom: '2026-06-01', validUntil: '2027-01-01' })] });
    const [item] = groupOf(confirmGroupsOf(v, NOW), 'stall_fee').items;
    expect(item?.badge).toBeNull();
    expect(item?.lines).toContain('適用期間：2026/06/01 至 2026/12/31');
  });

  it('招商：已截止的也列（可以確認「還是截止」），但不標要更新；資料寫招商中卻已過期的要標出來', () => {
    const v = venue({
      recruitments: [
        recruitment({ id: uuid(41), status: 'closed', verifiedAt: ago(60) }),
        recruitment({
          id: uuid(42),
          status: 'open',
          applyFrom: '2026-11-01',
          applyUntil: '2026-12-01',
          verifiedAt: ago(40),
          contactNote: '管理室 04-2222-0000',
        }),
      ],
    });
    const items = groupOf(confirmGroupsOf(v, NOW), 'recruitment').items;
    expect(items.map((i) => [i.id, i.title, i.badge, i.stale])).toEqual([
      [uuid(41), '已截止', null, false],
      [uuid(42), '已截止', '資料寫「招商中」', false],
    ]);
    expect(items[1].lines).toContain('報名 2026/11/01 至 2026/11/30');
    expect(items[1].lines).toContain('聯絡：管理室 04-2222-0000');
  });

  it('招商：常態招商超過 30 天沒確認 → 要更新', () => {
    const item = groupOf(confirmGroupsOf(venue({ recruitments: [recruitment({ verifiedAt: ago(45) })] }), NOW), 'recruitment')
      .items[0];
    expect(item).toMatchObject({ title: '常態招商', stale: true, verified: '45 天前確認（要更新）' });
  });
});

describe('勾選與表單檢查', () => {
  const groups = confirmGroupsOf(venue(), NOW);
  const keys = confirmItemsOf(groups).map((i) => i.key);

  it('toggleConfirmKey：勾了再按一次就取消', () => {
    expect(toggleConfirmKey([], 'a')).toEqual(['a']);
    expect(toggleConfirmKey(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('預設一筆都不勾；沒勾、沒選確認方式 → 兩個錯誤', () => {
    const r = validateConfirmForm(groups, emptyConfirmForm());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.selected).toContain('至少一筆');
    expect(r.errors.method).toBeDefined();
    expect(countConfirmErrors(r.errors)).toBe(2);
  });

  it('官方公告要附 https 網址；網址不安全也擋', () => {
    const base = { selected: [keys[1]], method: 'official_notice' as const };
    const empty = validateConfirmForm(groups, { ...base, evidenceUrl: ' ' });
    expect(empty.ok ? null : empty.errors.evidenceUrl).toContain('公告網址');
    const http = validateConfirmForm(groups, { ...base, evidenceUrl: 'http://example.com' });
    expect(http.ok ? null : http.errors.evidenceUrl).toContain('https://');
    const ok = validateConfirmForm(groups, { ...base, evidenceUrl: ' https://www.taichung.gov.tw/notice ' });
    expect(ok.ok ? ok.requests[0].evidenceUrl : null).toBe('https://www.taichung.gov.tw/notice');
  });

  it('送出順序依畫面順序（不是勾選順序）；電話確認不送網址（就算之前打過）', () => {
    const r = validateConfirmForm(groups, {
      selected: [keys[3], keys[0], keys[2]],
      method: 'phone',
      evidenceUrl: 'https://old.example.com',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.requests).toEqual([
      { key: keys[0], factType: 'venue_core', id: VID, version: 5, method: 'phone', evidenceUrl: null },
      { key: keys[2], factType: 'stall_fee', id: uuid(31), version: 3, method: 'phone', evidenceUrl: null },
      { key: keys[3], factType: 'recruitment', id: uuid(41), version: 4, method: 'phone', evidenceUrl: null },
    ]);
  });

  it('畫面上已經沒有的勾選（重新整理後消失）不送；全部都不在了 → 要人重新勾', () => {
    const r = validateConfirmForm(groups, { selected: ['stall_fee:gone', keys[1]], method: 'onsite', evidenceUrl: '' });
    expect(r.ok ? r.requests.map((x) => x.key) : null).toEqual([keys[1]]);
    const none = validateConfirmForm(groups, { selected: ['stall_fee:gone'], method: 'onsite', evidenceUrl: '' });
    expect(none.ok ? null : none.errors.selected).toBeDefined();
  });

  it(`一次最多 ${CONFIRM_BATCH_MAX} 筆`, () => {
    const many = venue({
      sessions: Array.from({ length: CONFIRM_BATCH_MAX }, (_, i) => session({ id: uuid(100 + i) })),
    });
    const g = confirmGroupsOf(many, NOW);
    const all = confirmItemsOf(g).map((i) => i.key);
    expect(all.length).toBeGreaterThan(CONFIRM_BATCH_MAX);
    const r = validateConfirmForm(g, { selected: all, method: 'phone', evidenceUrl: '' });
    expect(r.ok ? null : r.errors.selected).toContain(`最多確認 ${CONFIRM_BATCH_MAX} 筆`);
    const exact = validateConfirmForm(g, { selected: all.slice(0, CONFIRM_BATCH_MAX), method: 'phone', evidenceUrl: '' });
    expect(exact.ok).toBe(true);
  });
});

const RESULT = {
  fact_type: 'venue_session',
  id: uuid(21),
  venue_id: VID,
  version: 3,
  source_id: uuid(91),
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T04:00:00.123+00:00',
};

describe('parseConfirmedFact', () => {
  it('伺服器回傳 → ConfirmedFact', () => {
    expect(parseConfirmedFact(RESULT)).toEqual({
      factType: 'venue_session',
      id: uuid(21),
      venueId: VID,
      version: 3,
      sourceId: uuid(91),
      verificationLevel: 'staff_verified',
      verifiedAt: '2026-12-03T04:00:00.123+00:00',
    });
    expect(parseConfirmedFact({ ...RESULT, verification_level: 'official_confirmed' }).verificationLevel).toBe(
      'official_confirmed',
    );
  });

  it('格式不對一律丟錯（不顯示成「確認好了」）', () => {
    const bad: Record<string, unknown>[] = [
      { ...RESULT, fact_type: 'venue' },
      { ...RESULT, id: 'x' },
      { ...RESULT, venue_id: null },
      { ...RESULT, source_id: undefined },
      { ...RESULT, version: '3' },
      { ...RESULT, version: 0 },
      { ...RESULT, version: 2.5 },
      { ...RESULT, verification_level: 'community_reported' },
      { ...RESULT, verified_at: 'yesterday' },
      { ...RESULT, verified_at: null },
    ];
    for (const raw of bad) expect(() => parseConfirmedFact(raw)).toThrow(ConfirmedFactFormatError);
    expect(() => parseConfirmedFact(null)).toThrow(ConfirmedFactFormatError);
    expect(() => parseConfirmedFact('ok')).toThrow(ConfirmedFactFormatError);
  });
});

const req = (n: number, type: ConfirmFactRequest['factType'] = 'venue_session'): ConfirmFactRequest => ({
  key: confirmKey(type, uuid(n)),
  factType: type,
  id: uuid(n),
  version: 2,
  method: 'phone',
  evidenceUrl: null,
});
const okFor = (r: ConfirmFactRequest): ConfirmedFact => ({
  factType: r.factType,
  id: r.id,
  venueId: VID,
  version: r.version + 1,
  sourceId: uuid(91),
  verificationLevel: 'staff_verified',
  verifiedAt: NOW.toISOString(),
});
const apiError = (code: string | null, status: number) =>
  new AdminApiError(`確認仍正確失敗（${code ?? status}）`, status, code, code?.startsWith('PT4') ? '伺服器說明' : null);

describe('runConfirmBatch：一筆一筆送，每筆結果都回傳', () => {
  it('全部成功；送出順序與請求順序相同（不平行）', async () => {
    const order: string[] = [];
    const out = await runConfirmBatch([req(1), req(2), req(3)], async (r) => {
      order.push(r.id);
      return okFor(r);
    });
    expect(order).toEqual([uuid(1), uuid(2), uuid(3)]);
    expect(out.map((o) => o.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
  });

  it('被改過（PT409）、找不到（PT404）只影響那一筆，後面照送', async () => {
    const out = await runConfirmBatch([req(1), req(2), req(3)], async (r) => {
      if (r.id === uuid(1)) throw apiError('PT409', 409);
      if (r.id === uuid(2)) throw apiError('PT404', 404);
      return okFor(r);
    });
    expect(out.map((o) => o.status)).toEqual(['failed', 'failed', 'confirmed']);
  });

  it('斷線、沒有權限、還沒部署、伺服器錯誤：停下來，剩下的標「沒有送出」', async () => {
    for (const err of [apiError(null, 0), apiError('PT403', 403), apiError('PGRST202', 404), apiError('XX000', 500)]) {
      let calls = 0;
      const out = await runConfirmBatch([req(1), req(2), req(3)], async (r) => {
        calls += 1;
        if (r.id === uuid(2)) throw err;
        return okFor(r);
      });
      expect(out.map((o) => o.status)).toEqual(['confirmed', 'failed', 'not_sent']);
      expect(calls).toBe(2);
    }
  });

  it('回傳的不是送出的那一筆 → 當成看不懂的回傳，並停下來', async () => {
    const out = await runConfirmBatch([req(1), req(2)], async (r) => ({ ...okFor(r), id: uuid(99) }));
    expect(out[0]).toMatchObject({ status: 'failed' });
    expect(out[0].status === 'failed' ? out[0].error : null).toBeInstanceOf(ConfirmedFactFormatError);
    expect(out[1].status).toBe('not_sent');
    const wrongType = await runConfirmBatch([req(1)], async (r) => ({ ...okFor(r), factType: 'stall_fee' }));
    expect(wrongType[0].status).toBe('failed');
  });

  it('isPerItemConfirmError：只有我們自己的 PT404／PT409', () => {
    expect(isPerItemConfirmError(apiError('PT409', 409))).toBe(true);
    expect(isPerItemConfirmError(apiError('PT404', 404))).toBe(true);
    expect(isPerItemConfirmError(apiError('PT400', 400))).toBe(false);
    expect(isPerItemConfirmError(apiError('PT403', 403))).toBe(false);
    expect(isPerItemConfirmError(new Error('PT409'))).toBe(false);
  });
});

describe('結果與重試', () => {
  const confirmed = (n: number): ConfirmOutcome => ({ key: req(n).key, status: 'confirmed', result: okFor(req(n)) });
  const failed = (n: number): ConfirmOutcome => ({ key: req(n).key, status: 'failed', error: apiError('PT409', 409) });
  const notSent = (n: number): ConfirmOutcome => ({ key: req(n).key, status: 'not_sent' });

  it('summarizeConfirmOutcomes：一筆、多筆、部分成功、全部失敗的標題', () => {
    expect(summarizeConfirmOutcomes([confirmed(1)]).title).toBe('已確認仍正確');
    expect(summarizeConfirmOutcomes([confirmed(1), confirmed(2), confirmed(3)])).toMatchObject({
      title: '3 筆都已確認仍正確',
      allConfirmed: true,
    });
    expect(summarizeConfirmOutcomes([confirmed(1), failed(2), notSent(3)])).toMatchObject({
      confirmed: 1,
      failed: 1,
      notSent: 1,
      title: '已確認 1 筆，2 筆沒有成功',
      allConfirmed: false,
    });
    expect(summarizeConfirmOutcomes([failed(1)])).toMatchObject({ title: '沒有確認成功', allConfirmed: false });
    expect(summarizeConfirmOutcomes([]).allConfirmed).toBe(false);
  });

  it('再試一次：只勾回沒成功的，而且版本號沒變的才勾（版本號變了＝其實已經確認好了或被改過）', () => {
    const requests = [req(21), req(22), req(23)];
    const outcomes = [confirmed(21), failed(22), notSent(23)];
    const picks = unconfirmedPicks(outcomes, requests);
    expect(picks).toEqual([
      { key: req(22).key, version: 2 },
      { key: req(23).key, version: 2 },
    ]);
    const after = confirmGroupsOf(
      venue({
        sessions: [
          session({ id: uuid(21), version: 3 }),
          session({ id: uuid(22), version: 3 }), // 斷線前其實已經確認好了
          session({ id: uuid(23), version: 2 }),
        ],
      }),
      NOW,
    );
    expect(carriedSelection(after, picks)).toEqual([req(23).key]);
    // 那一筆已經不在畫面上（刪除或已結束）→ 不勾
    expect(carriedSelection(confirmGroupsOf(venue({ sessions: [] }), NOW), picks)).toEqual([]);
  });

  it('confirmResultRows：確認好的寫可信度、失敗的寫下一步（權限錯誤要重新登入）、沒送出的寫原因', () => {
    const groups = confirmGroupsOf(venue(), NOW);
    const [core, ses, fee, rec] = confirmItemsOf(groups);
    const stale = '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再確認';
    const rows = confirmResultRows(
      [
        { key: core.key, status: 'confirmed', result: { ...okFor(req(1)), verificationLevel: 'official_confirmed' } },
        { key: ses.key, status: 'failed', error: new AdminApiError('x', 409, 'PT409', stale) },
        { key: fee.key, status: 'failed', error: new AdminApiError('x', 403, 'PT403', '需要管理員權限') },
        { key: rec.key, status: 'not_sent' },
        { key: 'stall_fee:gone', status: 'confirmed', result: okFor(req(2)) },
      ],
      groups,
    );
    expect(rows.map((r) => [r.group, r.title, r.status, r.text, r.signOut])).toEqual([
      ['場地基本資料', '臺中測試市場', 'confirmed', '已確認，可信度：官方確認', false],
      ['營業時段', '夜市', 'failed', stale, false],
      ['攤位費', '一般攤位', 'failed', ADMIN_ERROR_MESSAGES.forbidden, true],
      ['招商', '常態招商', 'not_sent', NOT_SENT_TEXT, false],
      // 畫面上找不到（理論上不會發生）：至少列出 key，不吞掉結果
      ['', 'stall_fee:gone', 'confirmed', '已確認，可信度：近期確認', false],
    ]);
  });
});

