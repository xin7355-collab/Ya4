import { describe, expect, it } from '@jest/globals';

import { formatComponentAmount } from '@/lib/fee';
import {
  VENUE_CARD_COLUMNS,
  mapClosure,
  mapFeeComponent,
  mapFeePlan,
  mapFoundVenue,
  mapGoods,
  mapRecruitment,
  mapRecurrence,
  mapSession,
  mapVenueCard,
  mapVenueDetail,
  mapVenueSearchRow,
  mapVersion,
  parseDateRange,
} from '@/services/repositories/supabaseMappers';

describe('supabaseMappers（DB snake_case → 領域 camelCase）', () => {
  it('daterange 文字', () => {
    expect(parseDateRange('[2026-01-01,)')).toEqual({ from: '2026-01-01', until: null });
    expect(parseDateRange('[2026-01-01,2026-07-01)')).toEqual({ from: '2026-01-01', until: '2026-07-01' });
    expect(parseDateRange('(,)')).toEqual({ from: null, until: null });
    expect(parseDateRange('empty')).toEqual({ from: null, until: null });
    expect(parseDateRange(null)).toEqual({ from: null, until: null });
  });

  it('recurrence jsonb', () => {
    expect(mapRecurrence({ kind: 'daily', except_byday: [1] })).toEqual({ kind: 'daily', exceptByday: [1] });
    expect(mapRecurrence({ kind: 'daily' })).toEqual({ kind: 'daily', exceptByday: [] });
    expect(mapRecurrence({ kind: 'weekly', byday: [6, 7] })).toEqual({ kind: 'weekly', byday: [6, 7] });
    expect(mapRecurrence({ kind: 'lunar_monthly', days: [1, 15] })).toEqual({ kind: 'lunar_monthly', days: [1, 15] });
    expect(mapRecurrence({ kind: 'irregular', note: '依公告' })).toEqual({ kind: 'irregular', note: '依公告' });
    expect(mapRecurrence({ kind: 'unknown' })).toEqual({ kind: 'unknown' });
  });

  it('recurrence 不認得的寫法（之後新增的種類、壞資料）當成「未提供」，不能寫成「不定期」（那是知道它不固定）', () => {
    for (const raw of [{ kind: 'solar_monthly', days: [3, 6, 9] }, {}, null, 'daily', []]) {
      expect({ raw, value: mapRecurrence(raw) }).toEqual({ raw, value: { kind: 'unknown' } });
    }
  });

  it('venue_sessions 列', () => {
    const s = mapSession({
      id: 'x',
      session_type: 'night_market',
      recurrence: { kind: 'weekly', byday: [3, 6] },
      opens_at: '17:30:00',
      closes_at: '00:30:00',
      closes_next_day: true,
      valid_during: '[2026-01-01,)',
      note: null,
      verification_level: 'staff_verified',
      verified_at: '2026-11-18T02:00:00+00:00',
    });
    expect(s).toMatchObject({ opensAt: '17:30', closesAt: '00:30', closesNextDay: true, validFrom: '2026-01-01', validUntil: null });
  });

  it('每一段帶的來源轉成 DataSourceRef；沒有記錄來源（資料庫給 null）是 null', () => {
    const embedded = {
      id: 'src1',
      kind: 'phone_call',
      title: '電話詢問',
      publisher: '自治會',
      url: null,
      license: 'fact_only',
      attribution_text: null,
      retrieved_at: '2026-11-18T02:00:00+00:00',
    };
    const base = { id: 'x', session_type: 'night_market', recurrence: { kind: 'daily' } };
    expect(mapSession({ ...base, source: embedded }).source).toEqual({
      id: 'src1',
      kind: 'phone_call',
      title: '電話詢問',
      publisher: '自治會',
      url: null,
      license: 'fact_only',
      attributionText: null,
      retrievedAt: '2026-11-18T02:00:00+00:00',
    });
    expect(mapSession({ ...base, source: null }).source).toBeNull();
    const rec = { id: 'r', venue_id: 'v', status: 'open' };
    expect(mapRecruitment({ ...rec, source: embedded }).source?.publisher).toBe('自治會');
    expect(mapRecruitment({ ...rec, source: null }).source).toBeNull();
  });

  it('stall_fee_plans＋巢狀 components（numeric 可能是字串）', () => {
    const p = mapFeePlan({
      id: 'p',
      venue_id: 'v',
      plan_label: '一般攤位',
      location_tier: 'standard',
      goods_scope: 'any',
      stall_width_m: '2.5',
      stall_depth_m: '2.0',
      valid_during: '[2026-01-01,)',
      verification_level: 'official_confirmed',
      source: { id: 's', kind: 'organizer_notice', title: '公告', license: 'fact_only' },
      components: [{ id: 'c', component: 'commission', amount_min: null, amount_max: null, pct_min: '5.00', pct_max: '8.00', unit: 'per_month', refundable: false }],
    });
    expect(p.stallWidthM).toBe(2.5);
    expect(p.components[0].pctMin).toBe(5);
    expect(p.source?.kind).toBe('organizer_notice');
    // 舊資料或沒查這三欄：一律是「不知道」，不能變成 false（＝無電）
    expect(p.powerAvailable).toBeNull();
    expect(p.waterAvailable).toBeNull();
    expect(p.restrictions).toBeNull();
  });

  it('stall_fee_plans 的有電／有水／限制（null＝不知道，false＝沒有）', () => {
    const base = { id: 'p', venue_id: 'v', plan_label: '一般攤位', valid_during: '[2026-01-01,)', components: [] };
    expect(mapFeePlan({ ...base, power_available: true, water_available: false, restrictions: '不可用明火' })).toMatchObject({
      powerAvailable: true,
      waterAvailable: false,
      restrictions: '不可用明火',
    });
    expect(mapFeePlan({ ...base, power_available: null, water_available: null, restrictions: null })).toMatchObject({
      powerAvailable: null,
      waterAvailable: null,
      restrictions: null,
    });
    // 型別不對的值（理論上不會出現）不猜，當成不知道
    expect(mapFeePlan({ ...base, power_available: 'true', water_available: 0 })).toMatchObject({
      powerAvailable: null,
      waterAvailable: null,
    });
  });

  it('v_venue_cards：缺 freshness 時前端計算', () => {
    const c = mapVenueCard({
      id: 'v',
      name: '測試',
      venue_kind: 'night_market',
      county_code: '66000',
      district_code: '66000050',
      lng: '120.68',
      lat: 24.16,
      session_types: ['night_market'],
      verification_level: 'staff_verified',
      verified_at: null,
    });
    expect(c.lng).toBe(120.68);
    expect(c.freshness).toBe('historical');
    expect(c.isDemo).toBe(false);
  });
});

describe('mapRecruitment：version 是管理員「更新這筆」的樂觀鎖', () => {
  const row = {
    id: 'r1',
    venue_id: 'v1',
    status: 'open',
    apply_window: '[2026-12-01,2026-12-31)',
    deadline_at: '2026-12-30T09:00:00+00:00',
    required_documents: ['身分證影本'],
    verification_level: 'staff_verified',
    verified_at: '2026-12-03T02:00:00+00:00',
  };

  it('version 轉成數字（PostgREST 可能回字串）', () => {
    expect(mapRecruitment({ ...row, version: 3 }).version).toBe(3);
    expect(mapRecruitment({ ...row, version: '7' }).version).toBe(7);
  });

  it('沒有 version（舊版資料庫）當 1：送出時伺服器版本不同會回 PT409，不會蓋掉資料', () => {
    expect(mapRecruitment(row).version).toBe(1);
    expect(mapRecruitment({ ...row, version: null }).version).toBe(1);
  });

  it('報名期間（上界不含）照原樣轉成 applyFrom／applyUntil', () => {
    const r = mapRecruitment({ ...row, version: 1 });
    expect(r.applyFrom).toBe('2026-12-01');
    expect(r.applyUntil).toBe('2026-12-31');
    expect(r.requiredDocuments).toEqual(['身分證影本']);
  });
});

describe('每週哪幾天營業：鄉鎮市區清單和找攤位的卡片讀法一樣', () => {
  it('照伺服器給的順序；看不懂的略過；沒有這一欄是空的', () => {
    for (const map of [mapVenueCard, mapFoundVenue]) {
      expect(map({ id: 'v', weekdays: [2, 3, '4', 8, 0, null, 7] }).weekdays).toEqual([2, 3, 4, 7]);
      expect(map({ id: 'v', weekdays: null }).weekdays).toEqual([]);
      expect(map({ id: 'v' }).weekdays).toEqual([]);
    }
  });
});

describe('版本號：時段、攤位費、場地也要帶（管理員「仍正確」的樂觀鎖）', () => {
  it('清單卡片不多拉場地頁才用的欄位：版本號、位置要確認、電話（場地頁由 get_venue_detail 給，見 venueDetailContract.test.ts）', () => {
    const card = VENUE_CARD_COLUMNS.split(', ');
    for (const col of ['version', 'needs_review', 'contact_phone']) expect(card).not.toContain(col);
    expect(card).toEqual(expect.arrayContaining(['id', 'short_id', 'name', 'status', 'freshness']));
  });

  it('mapSession、mapFeePlan 轉成數字；沒有就當 1', () => {
    const s = { id: 's', session_type: 'night_market', recurrence: { kind: 'daily' }, valid_during: '[2026-01-01,)' };
    expect(mapSession({ ...s, version: 4 }).version).toBe(4);
    expect(mapSession(s).version).toBe(1);
    const p = { id: 'p', venue_id: 'v', plan_label: '一般攤位', valid_during: '[2026-01-01,)', components: [] };
    expect(mapFeePlan({ ...p, version: '9' }).version).toBe(9);
    expect(mapFeePlan(p).version).toBe(1);
  });

  it('mapVersion：不是正整數一律當 1（猜錯只會被伺服器擋下 PT409，不會寫壞資料）', () => {
    expect(mapVersion(5)).toBe(5);
    expect(mapVersion('12')).toBe(12);
    for (const bad of [null, undefined, '', 0, -1, 1.5, 'abc', Number.NaN, {}]) {
      expect(mapVersion(bad)).toBe(1);
    }
  });
});

describe('mapFeeComponent：amount_max／pct_max 為 null 表示固定值（ADV-04）', () => {
  // supabase/seed/03_demo_taichung.sql 東區市場的兩列（DB 契約：max 為 null ＝ 固定值 = min）
  const management = {
    id: 'de000004-0000-4000-a000-000000000002',
    component: 'management',
    amount_min: 600,
    amount_max: null,
    pct_min: null,
    pct_max: null,
    unit: 'per_month',
    refundable: false,
    note: null,
  };
  const deposit = { ...management, id: 'de000004-0000-4000-a000-000000000005', component: 'deposit', amount_min: 10000, unit: 'one_time', refundable: true };

  it('固定金額不顯示成「起」', () => {
    expect(formatComponentAmount(mapFeeComponent(management))).toBe('NT$600／月');
    expect(formatComponentAmount(mapFeeComponent(deposit))).toBe('NT$10,000（一次）');
    expect(mapFeeComponent(management)).toMatchObject({ amountMin: 600, amountMax: 600 });
  });

  it('百分比固定值同理；有上限的區間照原樣', () => {
    const pct = { ...management, component: 'commission', amount_min: null, amount_max: null, pct_min: 5, pct_max: null, unit: null };
    expect(mapFeeComponent(pct)).toMatchObject({ pctMin: 5, pctMax: 5, amountMin: null, amountMax: null });
    expect(formatComponentAmount(mapFeeComponent(pct))).toBe('營業額 5%');
    expect(mapFeeComponent({ ...management, amount_max: 900 })).toMatchObject({ amountMin: 600, amountMax: 900 });
  });
});

describe('mapVenueSearchRow（search_venues 的列；只回場地）', () => {
  it('欄位對應；DB rank 1–5 → 前端 0–4', () => {
    expect(
      mapVenueSearchRow({
        id: 'v1', title: '東區市場', subtitle: '臺中市東區', lng: 120.69, lat: 24.13, rank: 2, is_demo: true, aliases: ['東市'],
      }),
    ).toEqual({
      kind: 'venue', id: 'v1', title: '東區市場', subtitle: '臺中市東區', lng: 120.69, lat: 24.13, rank: 1, isDemo: true, aliases: ['東市'],
    });
    expect(mapVenueSearchRow({ id: 'v', rank: 1 }).rank).toBe(0);
    expect(mapVenueSearchRow({ id: 'v', rank: 3 }).rank).toBe(2);
    // 拆解比對（俗稱）與「只是那裡的夜市／市場」（migration 20261211000004）
    expect(mapVenueSearchRow({ id: 'v', rank: 4 }).rank).toBe(3);
    expect(mapVenueSearchRow({ id: 'v', rank: 5 }).rank).toBe(4);
  });

  it('營業狀態、招商、場地說明照資料庫的；營業狀態沒有或認不得就都不給（不標狀態，也不當成營業中）', () => {
    const now = { recruitment_status: 'open', recruitment_last_day: '2026-12-31', description: '正在改建。' };
    for (const status of ['published', 'temporarily_closed', 'permanently_closed'] as const) {
      expect(mapVenueSearchRow({ id: 'v', status }).status).toBe(status);
      expect(mapVenueSearchRow({ id: 'v', status, ...now })).toMatchObject({
        recruitmentStatus: 'open',
        recruitmentLastDay: '2026-12-31',
        description: '正在改建。',
      });
    }
    for (const bad of [undefined, null, '', 'closed', 1]) {
      expect(mapVenueSearchRow({ id: 'v', status: bad })).not.toHaveProperty('status');
      expect(mapVenueSearchRow({ id: 'v', status: bad, ...now })).not.toHaveProperty('recruitmentStatus');
    }
  });

  it('缺欄位不出錯：rank 缺漏或超出範圍當成最後一級、座標與副標為 null、名稱空字串、別名空陣列（資料庫還沒更新）', () => {
    expect(mapVenueSearchRow({ id: 'v' })).toEqual({
      kind: 'venue',
      id: 'v',
      title: '',
      subtitle: null,
      lng: null,
      lat: null,
      rank: 4,
      isDemo: false,
      aliases: [],
    });
    expect(mapVenueSearchRow({ id: 'v', rank: 9 }).rank).toBe(4);
    expect(mapVenueSearchRow({ id: 'v', rank: -4 }).rank).toBe(0);
  });

  it('is_demo 只有 true 才算示意（字串、1、null 都不算）', () => {
    for (const v of ['true', 1, null, undefined, false]) expect(mapVenueSearchRow({ id: 'v', is_demo: v }).isDemo).toBe(false);
  });
});

describe('mapClosure（venue_closures 的列 → 例外休市）', () => {
  const notice = {
    id: 'src-c',
    kind: 'organizer_notice',
    title: '春節休市公告',
    publisher: '市場管理委員會',
    url: 'https://example.com/c',
    license: 'fact_only',
    attribution_text: null,
    retrieved_at: '2026-11-25T01:00:00+00:00',
  };

  it('期間、原因、說明、嵌入的來源', () => {
    expect(
      mapClosure({ id: 'c1', during: '[2027-02-05,2027-02-10)', reason: 'lunar_new_year', note: '除夕到初四', source: notice }),
    ).toEqual({
      id: 'c1',
      from: '2027-02-05',
      until: '2027-02-10',
      reason: 'lunar_new_year',
      note: '除夕到初四',
      source: {
        id: 'src-c',
        kind: 'organizer_notice',
        title: '春節休市公告',
        publisher: '市場管理委員會',
        url: 'https://example.com/c',
        license: 'fact_only',
        attributionText: null,
        retrievedAt: '2026-11-25T01:00:00+00:00',
      },
    });
  });

  it('沒有結束日、沒有說明、沒有來源', () => {
    expect(mapClosure({ id: 'c2', during: '[2027-02-05,)', reason: 'renovation', note: null, source: null })).toEqual({
      id: 'c2',
      from: '2027-02-05',
      until: null,
      reason: 'renovation',
      note: null,
      source: null,
    });
  });

  it('五種原因照原樣；認不得的原因當「其他」（不丟掉這筆休市）', () => {
    for (const reason of ['lunar_new_year', 'typhoon', 'renovation', 'festival', 'other']) {
      expect(mapClosure({ id: 'c', during: '[2027-02-05,2027-02-06)', reason })?.reason).toBe(reason);
    }
    expect(mapClosure({ id: 'c', during: '[2027-02-05,2027-02-06)', reason: 'earthquake' })?.reason).toBe('other');
    expect(mapClosure({ id: 'c', during: '[2027-02-05,2027-02-06)', reason: null })?.reason).toBe('other');
  });

  it('讀不懂的期間回 null（整筆不用；當成「一直休市」的話場地頁每天都說今天休市）', () => {
    for (const during of ['empty', null, undefined, '', '[2027-02-10,2027-02-05)', 'garbage']) {
      expect(mapClosure({ id: 'c', during, reason: 'typhoon' })).toBeNull();
    }
  });
});

describe('mapVenueDetail：get_venue_detail 的回應 → 場地頁資料（ADR-0006 補充一）', () => {
  const src = {
    id: 'd1',
    kind: 'gov_open_data',
    title: '公有零售市場一覽表',
    publisher: '市場處',
    url: 'https://example.com/open',
    license: 'ogdl_tw_v1',
    attribution_text: '資料來源：市場處',
    retrieved_at: '2026-11-02T00:00:00+00:00',
  };
  const venue = {
    id: 'v1',
    short_id: 'abcd2345',
    name: '測試市場',
    venue_kind: 'public_market',
    legal_basis: 'public_market',
    status: 'published',
    county_code: '66000',
    district_code: '66000010',
    lng: 120.68,
    lat: 24.14,
    session_types: ['morning_market'],
    verification_level: 'unverified',
    aliases: ['別名甲', '別名乙'],
    description: '2026 年起在原址旁營業',
    manager_org: '市場處',
    website_url: 'https://example.com',
    social_url: null,
    contact_phone: '04-2222-0043',
    location_accuracy_m: 320,
    version: 6,
    needs_review: true,
  };
  const empty = { venue, source: null, sessions: [], closures: [], fee_plans: [], recruitments: [], goods: [] };

  it('找不到、看不到：伺服器給 null → null（畫面寫「找不到這個場地」）', () => {
    for (const v of [null, undefined, {}, { venue: null }]) expect(mapVenueDetail(v)).toBeNull();
  });

  it('場地本身的欄位與卡片欄位合在一起', () => {
    const { weekdays, ...card } = mapVenueCard(venue);
    const detail = mapVenueDetail({ ...empty, source: src });
    // 營業星期只有清單卡片有：場地頁直接讀時段，不讀一個 get_venue_detail 沒給的欄位
    expect(weekdays).toEqual([]);
    expect(detail).not.toHaveProperty('weekdays');
    expect(detail).toMatchObject({
      ...card,
      aliases: ['別名甲', '別名乙'],
      description: '2026 年起在原址旁營業',
      managerOrg: '市場處',
      websiteUrl: 'https://example.com',
      socialUrl: null,
      contactPhone: '04-2222-0043',
      locationAccuracyM: 320,
      version: 6,
      needsReview: true,
      source: { id: 'd1', publisher: '市場處', attributionText: '資料來源：市場處', retrievedAt: '2026-11-02T00:00:00+00:00' },
    });
  });

  it('沒有資料的段落是空陣列、沒有記錄來源是 null（不是 undefined：這次有讀，只是沒有）', () => {
    const d = mapVenueDetail(empty);
    expect(d).toMatchObject({ source: null, sessions: [], closures: [], feePlans: [], recruitments: [], goods: [] });
  });

  it('位置誤差：沒有是 null；資料庫還沒更新、沒有這一欄也是 null（只是不寫範圍，不丟錯）', () => {
    const { location_accuracy_m: accuracy, ...older } = venue;
    expect(accuracy).toBe(320);
    expect(mapVenueDetail({ ...empty, venue: { ...venue, location_accuracy_m: null } })?.locationAccuracyM).toBeNull();
    expect(mapVenueDetail({ ...empty, venue: older })?.locationAccuracyM).toBeNull();
  });

  it('needs_review 只有 true 才算「位置要確認」', () => {
    for (const v of [false, null, undefined, 'true', 1]) {
      expect(mapVenueDetail({ ...empty, venue: { ...venue, needs_review: v } })?.needsReview).toBe(false);
    }
  });

  const full = {
    venue,
    source: src,
    sessions: [
      { id: 's2', session_type: 'morning_market', recurrence: { kind: 'daily' }, opens_at: '06:00:00', source: src },
      { id: 's1', session_type: 'night_market', recurrence: { kind: 'unknown' }, opens_at: null, source: null },
    ],
    closures: [
      { id: 'c1', during: '[2027-02-05,2027-02-10)', reason: 'typhoon' },
      { id: 'c2', during: 'empty', reason: 'typhoon' },
    ],
    fee_plans: [
      { id: 'p2', venue_id: 'v1', plan_label: '乙', components: [{ id: 'f1', component: 'rent', amount_min: 500, unit: 'per_month' }] },
      { id: 'p1', venue_id: 'v1', plan_label: '甲', components: [] },
    ],
    recruitments: [
      { id: 'r2', venue_id: 'v1', status: 'open' },
      { id: 'r1', venue_id: 'v1', status: 'always_open' },
    ],
    goods: [
      { code: 'food', parent_code: null, name: '小吃', icon: 'utensils', sort_order: 10 },
      { code: 'food_fried', parent_code: 'food', name: '炸物', icon: null, sort_order: 11 },
    ],
  };

  it('時段、攤位費、招商、可擺類別照伺服器給的順序；讀不懂期間的休市整筆不用', () => {
    const d = mapVenueDetail(full);
    expect(d?.sessions.map((s) => s.id)).toEqual(['s2', 's1']);
    expect(d?.sessions[0].source?.title).toBe('公有零售市場一覽表');
    expect(d?.sessions[1].source).toBeNull();
    expect(d?.closures?.map((c) => c.id)).toEqual(['c1']);
    expect(d?.feePlans.map((p) => p.planLabel)).toEqual(['乙', '甲']);
    expect(d?.feePlans[0].components[0]).toMatchObject({ component: 'rent', amountMin: 500, amountMax: 500 });
    expect(d?.recruitments.map((r) => r.status)).toEqual(['open', 'always_open']);
    expect(d?.goods).toEqual([
      { code: 'food', parentCode: null, name: '小吃', icon: 'utensils', sortOrder: 10 },
      { code: 'food_fried', parentCode: 'food', name: '炸物', icon: null, sortOrder: 11 },
    ]);
  });

  it('資料庫先更新、手機上還是舊版 App：多出來的段落與欄位不影響原本的內容', () => {
    const more = (rows: Record<string, unknown>[]) => rows.map((r) => ({ ...r, added_later: '新欄位' }));
    const newer = {
      ...full,
      photos: [{ id: 'ph1' }],
      venue: { ...venue, added_later: '新欄位' },
      source: { ...src, added_later: '新欄位' },
      sessions: more(full.sessions),
      closures: more(full.closures),
      fee_plans: more(full.fee_plans),
      recruitments: more(full.recruitments),
      goods: more(full.goods),
    };
    expect(mapVenueDetail(newer)).toEqual(mapVenueDetail(full));
  });

  it('回應少了某一段：那一段當作沒有，其他段照常（整頁不能因此打不開）', () => {
    const all = mapVenueDetail(full);
    const sections = [
      ['sessions', 'sessions'],
      ['closures', 'closures'],
      ['fee_plans', 'feePlans'],
      ['recruitments', 'recruitments'],
      ['goods', 'goods'],
    ] as const;
    for (const [key, field] of sections) {
      expect(all?.[field]).not.toEqual([]);
      expect(mapVenueDetail({ ...full, [key]: undefined })).toEqual({ ...all, [field]: [] });
      expect(mapVenueDetail({ ...full, [key]: null })).toEqual({ ...all, [field]: [] });
    }
    expect(mapVenueDetail({ ...full, source: undefined })).toEqual({ ...all, source: null });
  });

  it('場地沒有填的欄位是 null 或空陣列，不是空字串或 undefined（畫面才知道要寫「尚無資料」）', () => {
    const bare = mapVenueDetail({ ...empty, venue: { id: 'v1', name: '測試市場' } });
    expect(bare).toMatchObject({ aliases: [], description: null, managerOrg: null, contactPhone: null });
    expect(bare).toMatchObject({ websiteUrl: null, socialUrl: null, needsReview: false });
    // 沒有版本號時送 1（伺服器會用版本號擋下過期的修改，不能送 undefined）
    expect(bare?.version).toBe(1);
  });

  it('mapGoods：沒有名稱時用代碼，不留空白', () => {
    expect(mapGoods({ code: 'other' })).toEqual({ code: 'other', parentCode: null, name: 'other', icon: null, sortOrder: 0 });
  });
});
