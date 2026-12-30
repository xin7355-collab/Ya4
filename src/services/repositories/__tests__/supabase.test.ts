import { describe, expect, it } from '@jest/globals';
import type { SupabaseClient } from '@supabase/supabase-js';

import { isRetryableError } from '@/lib/apiError';
import { RequestQueue } from '@/lib/requestQueue';
import { SupabaseVenueRepository, unwrap } from '@/services/repositories/supabase';
import {
  buildDistrictCounts,
  mapCountyCounts,
  mapFoundVenue,
  mapPin,
  mapVenueCard,
  mapVenueDetail,
  mapVenueKind,
  toBBoxRpcParams,
  toFindVenuesRpcParams,
} from '@/services/repositories/supabaseMappers';
import { RepositoryError } from '@/services/repositories/types';

/**
 * 假的 supabase client：from()/rpc() 回傳可串接的 builder，await 時才「送出」並記錄。
 * respond 由測試控制，可延遲完成以觀察併發數。
 */
function fakeClient(
  respond: (call: Call) => Promise<{ data: unknown; error: null | { message: string; code?: string }; status?: number }>,
) {
  const calls: Call[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const builder = (call: Call): unknown => {
    const b: Record<string, unknown> = {};
    const chain = (name: string) => (...args: unknown[]) => {
      call.chain.push([name, args]);
      if (name === 'abortSignal') call.signal = args[0] as AbortSignal;
      return b;
    };
    for (const m of ['select', 'eq', 'in', 'is', 'contains', 'order', 'not', 'limit', 'abortSignal', 'maybeSingle']) {
      b[m] = chain(m);
    }
    b.then = (onOk: (v: unknown) => unknown, onErr: (e: unknown) => unknown) => {
      calls.push(call);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return respond(call)
        .finally(() => {
          inFlight -= 1;
        })
        .then(onOk, onErr);
    };
    return b;
  };
  const client = {
    from: (table: string) => builder({ kind: 'from', name: table, params: null, chain: [] }),
    rpc: (fn: string, params: Record<string, unknown>) => builder({ kind: 'rpc', name: fn, params, chain: [] }),
  };
  return { client: client as unknown as SupabaseClient, calls, maxInFlight: () => maxInFlight };
}

interface Call {
  kind: 'from' | 'rpc';
  name: string;
  params: Record<string, unknown> | null;
  chain: [string, unknown[]][];
  signal?: AbortSignal;
}

const ok = (data: unknown) => Promise.resolve({ data, error: null, status: 200 });

/** 讓已經排好的 promise 都跑完（請求真的送出去） */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 場地頁測試用的場地 id */
const VID = '7b1c4a10-0001-4000-8000-000000000001';

describe('toFindVenuesRpcParams', () => {
  it('送出全部 13 個參數；座標小數 ≤ 3 位；limit 上限 50', () => {
    const p = toFindVenuesRpcParams(
      {
        near: { lng: 120.6982491, lat: 24.1381512 },
        radiusKm: 15,
        weekday: 6,
        maxDailyFee: 1000,
        goods: ['food'],
        sessionTypes: ['night_market'],
        recruitingOnly: true,
        countyCode: '66000',
      },
      { limit: 999, offset: 40 },
    );
    expect(p).toEqual({
      p_lng: 120.698,
      p_lat: 24.138,
      p_radius_km: 15,
      p_weekday: 6,
      p_session_types: ['night_market'],
      p_max_daily_fee: 1000,
      p_goods: ['food'],
      p_recruiting_only: true,
      p_county_code: '66000',
      p_district_code: null,
      p_include_unknown_legal: false,
      p_limit: 50,
      p_offset: 40,
    });
  });

  it('未設定條件時一律送 null／false（與 DB 預設相同）', () => {
    expect(toFindVenuesRpcParams({})).toEqual({
      p_lng: null,
      p_lat: null,
      p_radius_km: null,
      p_weekday: null,
      p_session_types: null,
      p_max_daily_fee: null,
      p_goods: null,
      p_recruiting_only: false,
      p_county_code: null,
      p_district_code: null,
      p_include_unknown_legal: false,
      p_limit: 20,
      p_offset: 0,
    });
  });

  it('要照縣市排才送 p_by_area：資料庫還沒更新時，其他查詢照樣叫得到', () => {
    expect(toFindVenuesRpcParams({ byArea: true })).toEqual({ ...toFindVenuesRpcParams({}), p_by_area: true });
    expect(toFindVenuesRpcParams({ byArea: false })).not.toHaveProperty('p_by_area');
  });
});

describe('mapFoundVenue', () => {
  it('find_venues 列 → FoundVenue', () => {
    const v = mapFoundVenue({
      id: 'u1',
      short_id: 'tc-n01',
      name: '北區夜市',
      venue_kind: 'night_market',
      legal_basis: 'licensed_night_market',
      district_code: '66000050',
      district_name: '北區',
      county_code: '66000',
      county_name: '臺中市',
      lng: '120.6815',
      lat: 24.1601,
      distance_m: 2310.4,
      session_types: ['night_market'],
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      daily_fee_min: 933,
      daily_fee_max: 1333,
      has_commission: false,
      recruitment_status: 'full',
      verification_level: 'staff_verified',
      verified_at: '2026-09-30T02:00:00+00:00',
      freshness: 'fresh',
      is_demo: true,
      has_fee_plan: true,
      fee_goods_limited: true,
    });
    expect(v).toMatchObject({
      shortId: 'tc-n01',
      legalBasis: 'licensed_night_market',
      lng: 120.6815,
      distanceM: 2310.4,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      dailyFeeMin: 933,
      hasFeePlan: true,
      feeGoodsLimited: true,
      recruitmentStatus: 'full',
      isDemo: true,
    });
  });

  it('has_fee_plan 三種：true、false 照原樣；沒有這一欄（資料庫還沒更新）→ null，不能當成「沒有攤位費」', () => {
    for (const map of [mapFoundVenue, mapVenueCard]) {
      const row = { id: 'u3', name: 'x' };
      expect(map({ ...row, has_fee_plan: true }).hasFeePlan).toBe(true);
      expect(map({ ...row, has_fee_plan: false }).hasFeePlan).toBe(false);
      expect(map(row).hasFeePlan).toBeNull();
      expect(map({ ...row, has_fee_plan: null }).hasFeePlan).toBeNull();
    }
  });

  it('fee_goods_limited 三種：true、false 照原樣；沒有這一欄（資料庫還沒更新）→ null，卡片不寫「只適用部分品項」', () => {
    for (const map of [mapFoundVenue, mapVenueCard]) {
      const row = { id: 'u4', name: 'x' };
      expect(map({ ...row, fee_goods_limited: true }).feeGoodsLimited).toBe(true);
      expect(map({ ...row, fee_goods_limited: false }).feeGoodsLimited).toBe(false);
      expect(map(row).feeGoodsLimited).toBeNull();
      expect(map({ ...row, fee_goods_limited: null }).feeGoodsLimited).toBeNull();
    }
  });

  it('recruitment_last_day：日期照原樣（卡片寫「12/28（一）截止」）；沒有這一欄（資料庫還沒更新）、null → null', () => {
    const row = { id: 'u5', name: 'x', recruitment_status: 'open' };
    for (const map of [mapFoundVenue, mapVenueCard]) {
      expect(map({ ...row, recruitment_last_day: '2026-12-28' }).recruitmentLastDay).toBe('2026-12-28');
      expect(map({ ...row, recruitment_last_day: null }).recruitmentLastDay).toBeNull();
      expect(map(row).recruitmentLastDay).toBeNull();
    }
    const detail = (venue: object) => mapVenueDetail({ venue: { ...row, ...venue }, source: null });
    expect(detail({ recruitment_last_day: '2026-12-28' })?.recruitmentLastDay).toBe('2026-12-28');
    expect(detail({})?.recruitmentLastDay).toBeNull();
  });

  it('description：照原樣（卡片寫開頭約兩行）；沒有這一欄（資料庫還沒更新）、null → null，卡片不寫', () => {
    const row = { id: 'u6', name: 'x' };
    for (const map of [mapFoundVenue, mapVenueCard]) {
      expect(map({ ...row, description: '市場正在改建。' }).description).toBe('市場正在改建。');
      expect(map({ ...row, description: null }).description).toBeNull();
      expect(map(row).description).toBeNull();
    }
  });

  it('缺 legal_basis 或未知值 → unknown；沒有座標時 distanceM 為 null', () => {
    const v = mapFoundVenue({ id: 'u2', name: 'x', legal_basis: 'something', distance_m: null, weekdays: [0, 8, 3] });
    expect(v.legalBasis).toBe('unknown');
    expect(v.distanceM).toBeNull();
    expect(v.weekdays).toEqual([3]);
  });
});

describe('mapVenueKind（場地類型）', () => {
  it('認得的類型照原樣；民有市場（2026-12-10 加入）也認得', () => {
    expect(mapVenueKind('public_market')).toBe('public_market');
    expect(mapVenueKind('private_market')).toBe('private_market');
    expect(mapVenueKind('other')).toBe('other');
  });

  it('缺欄位、不認得的值、不是字串 → 其他（畫面拿類型查圖示，查不到場地頁會打不開）', () => {
    for (const v of [undefined, null, '', 'brand_new_kind', 'PUBLIC_MARKET', 'toString', '__proto__', 3, {}]) {
      expect(mapVenueKind(v)).toBe('other');
    }
  });

  it('場地卡片、地圖標記、找攤位都經過同一個檢查（伺服器新增類型時，舊版 App 顯示「其他」）', () => {
    expect(mapVenueCard({ id: 'c', name: 'x', venue_kind: 'brand_new_kind' }).venueKind).toBe('other');
    expect(mapPin({ id: 'p', name: 'x', venue_kind: 'brand_new_kind', lng: 120.7, lat: 24.1 }).venueKind).toBe('other');
    expect(mapFoundVenue({ id: 'f', name: 'x', venue_kind: 'brand_new_kind' }).venueKind).toBe('other');
    expect(mapVenueCard({ id: 'c', name: 'x', venue_kind: 'private_market' }).venueKind).toBe('private_market');
  });
});

describe('unwrap', () => {
  it('錯誤帶 HTTP 狀態（給 retry 判斷 4xx）', () => {
    expect(() => unwrap({ data: null, error: { message: 'bad', code: 'PGRST100' }, status: 400 }, '讀取')).toThrow(
      RepositoryError,
    );
    try {
      unwrap({ data: null, error: { message: 'bad' }, status: 429 }, '讀取');
    } catch (e) {
      expect((e as RepositoryError).status).toBe(429);
    }
  });

  it('呼叫端取消的請求丟 AbortError（不重試）', () => {
    const ctrl = new AbortController();
    ctrl.abort();
    expect(() =>
      unwrap({ data: null, error: { message: 'AbortError: aborted' }, status: 0 }, '讀取', ctrl.signal),
    ).toThrow(expect.objectContaining({ name: 'AbortError' }));
  });
});

describe('SupabaseVenueRepository', () => {
  it('findVenues 呼叫 find_venues，座標已四捨五入、帶 AbortSignal', async () => {
    const f = fakeClient(() => ok([{ id: 'a', name: 'A', legal_basis: 'public_market' }]));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const ctrl = new AbortController();
    const rows = await repo.findVenues(
      { near: { lng: 120.1234567, lat: 23.9876543 }, weekday: 6 },
      { offset: 20 },
      { signal: ctrl.signal },
    );
    expect(rows[0].legalBasis).toBe('public_market');
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ kind: 'rpc', name: 'find_venues' });
    expect(f.calls[0].params).toMatchObject({ p_lng: 120.123, p_lat: 23.988, p_weekday: 6, p_limit: 20, p_offset: 20 });
    expect(f.calls[0].signal).toBeDefined();
  });

  it('nearby 送出的座標小數 ≤ 3 位', async () => {
    const f = fakeClient(() => ok([]));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await repo.nearby(120.69829999, 24.13811111, 5000.7);
    expect(f.calls[0].params).toEqual({ p_lng: 120.698, p_lat: 24.138, p_radius_m: 5001, p_limit: 50 });
  });

  it('所有網路呼叫都經過佇列：場地頁、清單、件數一起要，同時最多 2 個', async () => {
    const f = fakeClient(() => new Promise((resolve) => setTimeout(() => resolve({ data: [], error: null, status: 200 }), 5)));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await Promise.all([
      repo.getVenue(VID),
      repo.getVenueStallLists(VID),
      repo.listByDistrict('66000010'),
      repo.countsByCounty(),
      repo.countsByDistrict('66000'),
    ]);
    expect(f.calls.map((c) => c.name)).toEqual([
      'get_venue_detail',
      'get_venue_stall_lists',
      'v_venue_cards',
      'v_county_venue_counts',
      'v_district_venue_totals',
      'v_district_venue_counts',
    ]);
    expect(f.maxInFlight()).toBe(2);
  });

  it('listByDistrict：只要這一區營業中的場地（選了分類再加上時段），先後和找攤位沒開定位時同一套', async () => {
    const f = fakeClient(() =>
      ok([
        { id: '1', name: '甲', weekdays: [] },
        { id: '2', name: '乙', weekdays: [6, 7] },
        { id: '3', name: '丙', weekdays: [], has_fee_plan: true },
        { id: '4', name: '丁', weekdays: [], recruitment_status: 'always_open' },
        { id: '5', name: '戊', weekdays: [], recruitment_status: 'open', recruitment_last_day: '2099-01-01' },
        { id: '6', name: '己', weekdays: [1], has_fee_plan: false, recruitment_status: 'closed' },
      ]),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const cards = await repo.listByDistrict('66000010', 'night_market');
    expect(cards.map((c) => c.name)).toEqual(['戊', '丁', '丙', '乙', '己', '甲']);
    expect(cards.map((c) => c.weekdays)).toEqual([[], [], [], [6, 7], [1], []]);
    expect(f.calls.map((c) => c.name)).toEqual(['v_venue_cards']);
    expect(f.calls[0].chain.filter(([m]) => m !== 'select' && m !== 'abortSignal')).toEqual([
      ['eq', ['district_code', '66000010']],
      ['eq', ['status', 'published']],
      ['contains', ['session_types', ['night_market']]],
    ]);
  });

  it('getVenue：一次讀完，只送一個 get_venue_detail（以前要送 7 個、同時最多 2 個，訊號差時要好幾趟才看得到內容）', async () => {
    const f = fakeClient(() =>
      ok({
        venue: { id: VID, short_id: 'abcd2345', name: '測試市場', legal_basis: 'public_market', version: 6, needs_review: false },
        source: null,
        sessions: [{ id: 's1', session_type: 'night_market', recurrence: { kind: 'daily' }, version: 3 }],
        closures: [],
        fee_plans: [{ id: 'p1', venue_id: VID, plan_label: '一般攤位', components: [], version: 2 }],
        recruitments: [{ id: 'r1', venue_id: VID, status: 'open', deadline_at: '2026-12-30T09:00:00+00:00', version: 5 }],
        goods: [],
      }),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    // 呼叫端給了取消訊號（離開畫面時取消）：要帶到請求上
    const detail = await repo.getVenue(VID, { signal: new AbortController().signal });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ kind: 'rpc', name: 'get_venue_detail', params: { p_ref: VID } });
    expect(f.calls[0].signal).toBeDefined();
    expect(detail?.legalBasis).toBe('public_market');
    // 場地、時段、攤位費、招商都帶版本號：管理員按「仍正確」時送回伺服器比對
    expect(detail?.version).toBe(6);
    expect(detail?.sessions[0].version).toBe(3);
    expect(detail?.feePlans[0].version).toBe(2);
    expect(detail?.recruitments[0].version).toBe(5);
    // 招商含精確截止時刻
    expect(detail?.recruitments[0].deadlineAt).toBe('2026-12-30T09:00:00+00:00');
  });

  it('getVenue：分享連結的代碼（short_id）照原樣送，由伺服器認；伺服器說沒有（null）就是找不到，不是錯誤', async () => {
    const f = fakeClient(() => ok(null));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    for (const ref of ['abcd2345', 'nope', '東門市場']) expect(await repo.getVenue(ref)).toBeNull();
    expect(f.calls.map((c) => c.params)).toEqual([{ p_ref: 'abcd2345' }, { p_ref: 'nope' }, { p_ref: '東門市場' }]);
  });

  it('getVenue：場地自己的來源和每一段的來源都有（場地頁「資料來源」區逐筆列出，APP_SPEC §4.4）', async () => {
    const open = {
      id: '00000000-0000-4000-8000-0000000000aa',
      kind: 'gov_open_data',
      title: '公有零售市場一覽表',
      publisher: '市場處',
      url: 'https://example.com/open',
      license: 'ogdl_tw_v1',
      attribution_text: '資料來源：市場處',
      retrieved_at: '2026-11-02T00:00:00+00:00',
    };
    const notice = {
      id: 'src-notice',
      kind: 'organizer_notice',
      title: '招商公告',
      publisher: '主辦單位',
      url: 'https://example.com/n',
      license: 'fact_only',
      attribution_text: null,
      retrieved_at: '2026-11-18T01:30:00+00:00',
    };
    const f = fakeClient(() =>
      ok({
        venue: { id: VID, name: 'x', legal_basis: 'public_market' },
        source: open,
        sessions: [{ id: 's1', session_type: 'night_market', recurrence: { kind: 'daily' }, source: notice }],
        closures: [],
        fee_plans: [{ id: 'p1', venue_id: VID, plan_label: '一般攤位', components: [], source: open }],
        recruitments: [{ id: 'r1', venue_id: VID, status: 'open', source: null }],
        goods: [],
      }),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const detail = await repo.getVenue(VID);
    expect(detail?.source).toEqual({
      id: open.id,
      kind: 'gov_open_data',
      title: '公有零售市場一覽表',
      publisher: '市場處',
      url: 'https://example.com/open',
      license: 'ogdl_tw_v1',
      attributionText: '資料來源：市場處',
      retrievedAt: '2026-11-02T00:00:00+00:00',
    });
    expect(detail?.sessions[0].source).toMatchObject({ id: 'src-notice', publisher: '主辦單位', retrievedAt: notice.retrieved_at });
    expect(detail?.feePlans[0].source?.title).toBe('公有零售市場一覽表');
    // 沒有記錄來源：null（不是 undefined：這次有讀，只是沒有）
    expect(detail?.recruitments[0].source).toBeNull();
  });

  it('getVenue：休市讀不懂的期間整筆不用、認不得的原因當「其他」', async () => {
    const notice = {
      id: 'src-closure',
      kind: 'organizer_notice',
      title: '春節休市公告',
      publisher: '市場管理委員會',
      url: 'https://example.com/c',
      license: 'fact_only',
      attribution_text: null,
      retrieved_at: '2026-11-25T01:00:00+00:00',
    };
    const f = fakeClient(() =>
      ok({
        venue: { id: VID, name: 'x', legal_basis: 'public_market' },
        source: null,
        sessions: [],
        closures: [
          { id: 'c1', during: '[2027-02-05,2027-02-10)', reason: 'lunar_new_year', note: '除夕到初四', source: notice },
          // 讀不懂的期間：整筆不用（當成「一直休市」的話，場地頁每天都說今天休市）
          { id: 'c2', during: 'empty', reason: 'typhoon', note: null, source: null },
          { id: 'c3', during: '[2027-02-10,2027-02-05)', reason: 'typhoon', note: null, source: null },
          // 資料庫多了新的原因、App 還沒更新：當「其他」，不丟掉
          { id: 'c4', during: '[2027-01-20,2027-01-21)', reason: 'earthquake', note: '  ', source: null },
        ],
        fee_plans: [],
        recruitments: [],
        goods: [],
      }),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const detail = await repo.getVenue(VID);
    expect(detail?.closures).toEqual([
      {
        id: 'c1',
        from: '2027-02-05',
        until: '2027-02-10',
        reason: 'lunar_new_year',
        note: '除夕到初四',
        source: {
          id: 'src-closure',
          kind: 'organizer_notice',
          title: '春節休市公告',
          publisher: '市場管理委員會',
          url: 'https://example.com/c',
          license: 'fact_only',
          attributionText: null,
          retrievedAt: '2026-11-25T01:00:00+00:00',
        },
      },
      { id: 'c4', from: '2027-01-20', until: '2027-01-21', reason: 'other', note: '  ', source: null },
    ]);
    expect(detail?.source).toBeNull();
  });

  it('getVenue：伺服器回錯誤就丟出（畫面顯示可以重試），不能當成「找不到這個場地」', async () => {
    const f = fakeClient(() => Promise.resolve({ data: null, error: { message: 'upstream timeout' }, status: 503 }));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await expect(repo.getVenue(VID)).rejects.toThrow('讀取場地失敗：upstream timeout');
    await expect(repo.getVenue(VID)).rejects.toBeInstanceOf(RepositoryError);
  });

  it('getVenue：還在排隊就離開畫面 → 這個請求不送出，排在後面的照常送', async () => {
    const finish: (() => void)[] = [];
    const f = fakeClient(() => new Promise((resolve) => finish.push(() => resolve({ data: null, error: null, status: 200 }))));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(1));
    const ctrl = new AbortController();
    const first = repo.getVenue('first');
    const left = repo.getVenue('left', { signal: ctrl.signal });
    const next = repo.getVenue('next');
    ctrl.abort();
    await expect(left).rejects.toMatchObject({ name: 'AbortError' });
    finish[0]();
    expect(await first).toBeNull();
    await tick();
    finish[1]();
    expect(await next).toBeNull();
    expect(f.calls.map((c) => c.params?.p_ref)).toEqual(['first', 'next']);
  });

  it('getVenue：送出以後才離開畫面 → 請求收到取消，丟 AbortError（不重試、不當成連線失敗）', async () => {
    const f = fakeClient(
      (call) =>
        new Promise((resolve) =>
          call.signal?.addEventListener('abort', () =>
            resolve({ data: null, error: { message: 'AbortError: signal is aborted without reason', code: '' }, status: 0 }),
          ),
        ),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const ctrl = new AbortController();
    const reading = repo.getVenue(VID, { signal: ctrl.signal });
    await tick();
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].signal?.aborted).toBe(false);
    ctrl.abort();
    const error = await reading.catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'AbortError' });
    expect(error).not.toBeInstanceOf(RepositoryError);
  });

  it('getVenue：連不上、逾時、伺服器錯誤都帶 HTTP 狀態，重試規則才分得出要不要再試', async () => {
    for (const [status, message] of [[0, 'TypeError: Failed to fetch'], [500, 'boom'], [503, 'upstream timeout']] as const) {
      const f = fakeClient(() => Promise.resolve({ data: null, error: { message, code: '' }, status }));
      const error = await new SupabaseVenueRepository(f.client, new RequestQueue(2)).getVenue(VID).catch((e: unknown) => e);
      expect({ status, error }).toMatchObject({ status, error: { status } });
      expect(isRetryableError(error)).toBe(true);
    }
  });

  it('公開資料一律走視圖（v_ 開頭）與函式，不直接查資料表：要哪些欄位、濾掉已刪除的，都由資料庫統一決定', async () => {
    const f = fakeClient((call) => ok(call.name === 'search_stall_items' || call.name === 'get_venue_detail' ? null : []));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const reads: Record<string, () => Promise<unknown>> = {
      listByDistrict: () => repo.listByDistrict('66000010'),
      countsByCounty: () => repo.countsByCounty(),
      countsByDistrict: () => repo.countsByDistrict('66000'),
      getVenue: () => repo.getVenue(VID),
      search: () => repo.search('東門'),
      nearby: () => repo.nearby(120.68, 24.14, 3000),
      inBBox: () => repo.inBBox({ minLng: 120.6, minLat: 24.1, maxLng: 120.7, maxLat: 24.2 }),
      recentFeePlans: () => repo.recentFeePlans(5),
      findVenues: () => repo.findVenues({}),
      recruitmentNotices: () => repo.recruitmentNotices([VID]),
      venueStatuses: () => repo.venueStatuses([VID]),
      getVenueStallLists: () => repo.getVenueStallLists(VID),
      searchStallItems: () => repo.searchStallItems('香腸'),
    };
    // 新增讀取方法時要列進上面這張表，不然這裡會失敗
    const methods = Object.getOwnPropertyNames(SupabaseVenueRepository.prototype).filter((m) => m !== 'constructor' && m !== 'run');
    expect(Object.keys(reads).sort()).toEqual(methods.sort());
    for (const [method, read] of Object.entries(reads)) {
      const before = f.calls.length;
      await read();
      const sent = f.calls.slice(before);
      expect({ method, sent: sent.length > 0 }).toEqual({ method, sent: true });
      for (const call of sent) {
        if (call.kind === 'rpc') continue;
        expect({ method, name: call.name }).toEqual({ method, name: expect.stringMatching(/^v_/) });
        const columns = String(call.chain.find(([m]) => m === 'select')?.[1][0]);
        // 明列欄位：select('*') 遇到沒開放的欄位會整個失敗
        expect({ method, columns }).toEqual({ method, columns: expect.stringMatching(/^[a-z_]+(, [a-z_]+)*$/) });
      }
    }
  });

  it('recruitmentNotices：一個請求讀這幾個場地的公告（v_recruitment_notices，依 id 排）；沒有場地就不送', async () => {
    const f = fakeClient(() =>
      ok([
        {
          venue_id: VID,
          status: 'open',
          apply_window: '[2026-12-14,2026-12-29)',
          deadline_at: '2026-12-28T09:00:00+00:00',
          apply_url: 'https://example.com/apply',
          source_url: 'https://example.com/notice',
        },
        { venue_id: 'b', status: 'always_open', apply_window: null, deadline_at: null, apply_url: null, source_url: null },
      ]),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    expect(await repo.recruitmentNotices([])).toEqual([]);
    expect(f.calls).toHaveLength(0);
    expect(await repo.recruitmentNotices([VID, 'b'])).toEqual([
      {
        venueId: VID,
        status: 'open',
        applyUntil: '2026-12-29',
        deadlineAt: '2026-12-28T09:00:00+00:00',
        applyUrl: 'https://example.com/apply',
        sourceUrl: 'https://example.com/notice',
      },
      { venueId: 'b', status: 'always_open', applyUntil: null, deadlineAt: null, applyUrl: null, sourceUrl: null },
    ]);
    expect(f.calls.map((c) => c.name)).toEqual(['v_recruitment_notices']);
    expect(f.calls[0].chain.filter(([m]) => m !== 'abortSignal')).toEqual([
      ['select', ['venue_id, status, apply_window, deadline_at, apply_url, source_url']],
      ['in', ['venue_id', [VID, 'b']]],
      ['order', ['id']],
    ]);
  });

  it('地圖 bbox 同時只允許 1 個：新的請求取消舊的', async () => {
    const f = fakeClient(
      (call) =>
        new Promise((resolve) => {
          const aborted = () =>
            resolve({ data: null, error: { message: 'AbortError: The operation was aborted.' }, status: 0 } as never);
          // 與 fetch 相同：送出時已取消就立刻失敗
          if (call.signal?.aborted) return aborted();
          const done = () => resolve({ data: [], error: null, status: 200 });
          const t = setTimeout(done, 20);
          call.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            resolve({ data: null, error: { message: 'AbortError: The operation was aborted.' }, status: 0 } as never);
          });
        }),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const bbox = { minLng: 120.6, minLat: 24.1, maxLng: 120.7, maxLat: 24.2 };
    const first = repo.inBBox(bbox);
    const second = repo.inBBox({ ...bbox, maxLat: 24.3 });
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second).resolves.toEqual([]);
  });

  it('countsByCounty：只查 v_county_venue_counts（DB 彙總），不把場地列拉回前端', async () => {
    const f = fakeClient(() =>
      ok([
        { county_code: '66000', venue_count: 1234 },
        { county_code: '63000', venue_count: '7' },
        { county_code: '64000', venue_count: 195, session_counts: { night_market: 57, morning_market: 60 } },
        { county_code: '10002', venue_count: 0 },
      ]),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const rows = await repo.countsByCounty();
    const unknown = { sessionVenueCount: null, openDaysVenueCount: null, feeVenueCount: null, goodsVenueCount: null };
    expect(rows).toEqual([
      { countyCode: '66000', venueCount: 1234, ...unknown, sessionCounts: null },
      { countyCode: '63000', venueCount: 7, ...unknown, sessionCounts: null },
      { countyCode: '64000', venueCount: 195, ...unknown, sessionCounts: { night_market: 57, morning_market: 60 } },
    ]);
    // 首頁選時段、點縣市標記只靠這一個請求（以前逐縣市再查 44 個；全國開放後才看得出來）
    expect(f.calls.map((c) => c.name)).toEqual(['v_county_venue_counts']);
    expect(f.calls[0].chain.find(([m]) => m === 'select')?.[1][0]).toBe(
      'county_code, venue_count, session_venue_count, fee_venue_count, goods_venue_count, open_days_venue_count, session_counts',
    );
    expect(f.calls.some((c) => c.name === 'v_venue_cards')).toBe(false);
  });

  it('countsByDistrict：總數來自 v_district_venue_totals、各時段來自 v_district_venue_counts（皆限縣市）', async () => {
    const f = fakeClient((call) =>
      ok(
        call.name === 'v_district_venue_totals'
          ? [
              { district_code: '66000020', venue_count: 2, other_venue_count: 1 },
              { district_code: '66000050', venue_count: 1, other_venue_count: 0 },
            ]
          : [
              { district_code: '66000020', session_type: 'morning_market', venue_count: 1 },
              { district_code: '66000020', session_type: 'evening_market', venue_count: 1 },
              { district_code: '66000020', session_type: 'weekend_fair', venue_count: 1 },
              { district_code: '66000050', session_type: 'night_market', venue_count: 1 },
            ],
      ),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const rows = await repo.countsByDistrict('66000');
    expect(rows).toEqual([
      {
        districtCode: '66000020',
        total: 2,
        bySession: { morning_market: 1, evening_market: 1, weekend_fair: 1 },
        otherVenueCount: 1,
        sessionVenueCount: null,
      },
      { districtCode: '66000050', total: 1, bySession: { night_market: 1 }, otherVenueCount: 0, sessionVenueCount: null },
    ]);
    expect(f.calls.map((c) => c.name).sort()).toEqual(['v_district_venue_counts', 'v_district_venue_totals']);
    for (const c of f.calls) {
      expect(c.chain).toContainEqual(['eq', ['county_code', '66000']]);
    }
    const totalsSelect = f.calls.find((c) => c.name === 'v_district_venue_totals')?.chain.find(([m]) => m === 'select');
    expect(totalsSelect?.[1][0]).toBe('district_code, venue_count, other_venue_count, session_venue_count');
    expect(f.calls.some((c) => c.name === 'v_venue_cards')).toBe(false);
  });

  it('inBBox：p_limit 一律 ≤ 300', async () => {
    const f = fakeClient(() => ok([]));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const bbox = { minLng: 120.6, minLat: 24.1, maxLng: 120.7, maxLat: 24.2 };
    await repo.inBBox(bbox, { limit: 1000 });
    await repo.inBBox(bbox);
    await repo.inBBox(bbox, { limit: 150, sessionTypes: ['night_market'] });
    expect(f.calls.map((c) => c.params?.p_limit)).toEqual([300, 300, 150]);
    expect(f.calls[2].params).toEqual({
      min_lng: 120.6,
      min_lat: 24.1,
      max_lng: 120.7,
      max_lat: 24.2,
      p_session_types: ['night_market'],
      p_limit: 150,
    });
  });

  it('search：呼叫只搜場地的 search_venues；q 去空白並截到 100 字；空字串不送', async () => {
    const f = fakeClient(() =>
      ok([
        {
          id: 'v1', title: '東區市場', subtitle: '臺中市東區', lng: 120.69, lat: 24.13, rank: 3, is_demo: false, aliases: ['東市'],
          status: 'published', recruitment_status: 'open', recruitment_last_day: '2026-12-31', description: '正在改建。',
        },
        // 資料庫還沒更新（沒有 aliases、營業狀態與招商）時當成沒有別名、不知道現在的情形
        { id: 'v2', title: '【示意】東區夜市', subtitle: '臺中市東區', lng: 120.7, lat: 24.14, rank: 1, is_demo: true },
        {
          id: 'v3', title: '東區舊市場', subtitle: '臺中市東區', lng: 120.7, lat: 24.14, rank: 1, is_demo: false, aliases: [], status: 'permanently_closed',
        },
      ]),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const rows = await repo.search(`  ${'東'.repeat(150)}  `);
    // 以前用 search_places：縣市與區名排在場地前面、最多 50 筆，搜「市」「區」時一個場地都拿不到
    expect(f.calls[0].name).toBe('search_venues');
    expect(Array.from(f.calls[0].params?.q as string)).toHaveLength(100);
    // 暫停營業、已歇業的也要（不帶的話資料庫只回營業中的，攤販會以為沒收錄）
    expect(f.calls[0].params).toMatchObject({ p_county_code: null, p_limit: 20, p_include_closed: true });
    expect(rows).toEqual([
      {
        kind: 'venue', id: 'v1', title: '東區市場', subtitle: '臺中市東區', lng: 120.69, lat: 24.13, rank: 2, isDemo: false, aliases: ['東市'],
        status: 'published', recruitmentStatus: 'open', recruitmentLastDay: '2026-12-31', description: '正在改建。',
      },
      { kind: 'venue', id: 'v2', title: '【示意】東區夜市', subtitle: '臺中市東區', lng: 120.7, lat: 24.14, rank: 0, isDemo: true, aliases: [] },
      {
        kind: 'venue', id: 'v3', title: '東區舊市場', subtitle: '臺中市東區', lng: 120.7, lat: 24.14, rank: 0, isDemo: false, aliases: [], status: 'permanently_closed',
        recruitmentStatus: null, recruitmentLastDay: null, description: null,
      },
    ]);
    expect(await repo.search('    ')).toEqual([]);
    expect(f.calls).toHaveLength(1);
  });

  it('search：預設 20 筆；limit 直接給 DB（不再多要），夾在 1–50；縣市篩選照傳', async () => {
    const f = fakeClient(() => ok([]));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await repo.search('夜市', { limit: 40 });
    await repo.search('夜市', { limit: 1000 });
    await repo.search('夜市', { limit: 0 });
    await repo.search('夜市', { limit: 7.9, countyCode: '66000' });
    expect(f.calls.map((c) => c.params?.p_limit)).toEqual([40, 50, 1, 7]);
    expect(f.calls[3].params?.p_county_code).toBe('66000');
  });

  it('search：DB 回多了也只留 limit 筆', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, title: `場地${i}`, subtitle: '臺中市東區', rank: 3 }));
    const f = fakeClient(() => ok(many));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    expect(await repo.search('場地')).toHaveLength(20);
    expect(await repo.search('場地', { limit: 5 })).toHaveLength(5);
  });

  it('search 遇 22023（DB 拒絕）→ RepositoryError，code 保留給畫面顯示白話訊息', async () => {
    const f = fakeClient(() =>
      Promise.resolve({ data: null, error: { message: 'q too long', code: '22023' }, status: 400 }),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await expect(repo.search('夜市')).rejects.toMatchObject({ name: 'RepositoryError', status: 400, code: '22023' });
  });

  it('PT429 → RepositoryError（status 429、code PT429）', async () => {
    const f = fakeClient(() =>
      Promise.resolve({ data: null, error: { message: 'rate limited', code: 'PT429' }, status: 429 }),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await expect(repo.countsByCounty()).rejects.toMatchObject({ status: 429, code: 'PT429' });
  });

  it('伺服器錯誤轉成 RepositoryError（含狀態碼）', async () => {
    const f = fakeClient(() => Promise.resolve({ data: null, error: { message: 'permission denied' }, status: 401 }));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await expect(repo.countsByCounty()).rejects.toMatchObject({ name: 'RepositoryError', status: 401 });
  });
});

describe('SupabaseVenueRepository.venueStatuses（收藏清單批次查狀態）', () => {
  /** n 個不同的 uuid（最後 12 碼是序號） */
  const uuids = (n: number) =>
    Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  /** 這一次查詢送出的 id（.in('id', [...])） */
  const idsOf = (call: Call) => (call.chain.find(([m]) => m === 'in')?.[1][1] ?? []) as string[];
  /** 依送出的 id 回一列一列的狀態（預設全部營業中） */
  const echo = (status: (id: string) => string | null = () => 'published') => (call: Call) =>
    ok(
      idsOf(call)
        .map((id) => ({ id, status: status(id) }))
        .filter((r) => r.status !== null),
    );
  const fail = (message: string, code: string, status: number) =>
    Promise.resolve({ data: null, error: { message, code }, status });

  it('每批 50 個、一批一批送（不同時送出）、只查 v_venue_cards 要寫在收藏頁上的欄位；不是 uuid 的不查', async () => {
    const ids = uuids(120);
    const { client, calls, maxInFlight } = fakeClient(echo());
    const repo = new SupabaseVenueRepository(client, new RequestQueue(2));
    const lookup = await repo.venueStatuses([...ids, 'tc-e01', ids[0]]);

    expect(calls.map((c) => c.name)).toEqual(['v_venue_cards', 'v_venue_cards', 'v_venue_cards']);
    expect(calls.map((c) => idsOf(c).length)).toEqual([50, 50, 20]);
    expect(calls[0].chain[0]).toEqual(['select', ['id, status, recruitment_status, recruitment_last_day, description']]);
    expect(maxInFlight()).toBe(1);
    expect(lookup.checked.size).toBe(120);
    expect(lookup.checked.has('tc-e01')).toBe(false);
    expect(lookup.failed).toBe(0);
    expect(lookup.statuses.get(ids[119])).toEqual({ status: 'published', recruitmentStatus: null, recruitmentLastDay: null, description: null });
  });

  it('查到的帶狀態；同一批裡查不到的 id 仍算查過（＝公開讀不到，畫面標「已下架」）', async () => {
    const [open, paused, closed, gone] = uuids(4);
    const statusOf: Record<string, string> = { [open]: 'published', [paused]: 'temporarily_closed', [closed]: 'permanently_closed' };
    const { client } = fakeClient(echo((id) => statusOf[id] ?? null));
    const lookup = await new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses([open, paused, closed, gone]);
    expect(lookup.statuses.get(open)?.status).toBe('published');
    expect(lookup.statuses.get(paused)?.status).toBe('temporarily_closed');
    expect(lookup.statuses.get(closed)?.status).toBe('permanently_closed');
    expect(lookup.checked.has(gone)).toBe(true);
    expect(lookup.statuses.has(gone)).toBe(false);
  });

  it('招商、截止日、說明照資料庫給的帶出來，和清單卡片同一個轉換（收藏頁和找攤位不能寫得不同）', async () => {
    const [id] = uuids(1);
    const row = {
      id,
      status: 'published',
      recruitment_status: 'open',
      recruitment_last_day: '2027-07-27',
      description: '市場正在改建，攤商先搬到中繼市場。',
    };
    const { client } = fakeClient(() => ok([row]));
    const lookup = await new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses([id]);
    const info = {
      status: 'published',
      recruitmentStatus: 'open',
      recruitmentLastDay: '2027-07-27',
      description: '市場正在改建，攤商先搬到中繼市場。',
    };
    expect(lookup.statuses.get(id)).toEqual(info);
    expect(mapVenueCard(row)).toMatchObject(info);
  });

  it('某一批伺服器錯誤：那一批算沒讀到（不放進 checked、算進 failed），其他批照常', async () => {
    const ids = uuids(120);
    let n = 0;
    const { client, calls } = fakeClient((call) => {
      n += 1;
      return n === 2 ? fail('boom', 'XX000', 500) : echo()(call);
    });
    const lookup = await new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses(ids);
    expect(calls).toHaveLength(3);
    expect(lookup.failed).toBe(50);
    expect(lookup.checked.size).toBe(70);
    expect(lookup.checked.has(ids[50])).toBe(false);
    expect(lookup.checked.has(ids[100])).toBe(true);
  });

  it('斷線：後面幾批不再送（不要每批都等到逾時），全部算沒讀到', async () => {
    const ids = uuids(120);
    const { client, calls } = fakeClient(() => fail('TypeError: Network request failed', '', 0));
    const lookup = await new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses(ids);
    expect(calls).toHaveLength(1);
    expect(lookup.failed).toBe(120);
    expect(lookup.checked.size).toBe(0);
  });

  it('被限流（PT429）：後面幾批也不送（不加重限流），已讀到的保留', async () => {
    const ids = uuids(120);
    let n = 0;
    const { client, calls } = fakeClient((call) => {
      n += 1;
      return n === 2 ? fail('too many requests', 'PT429', 429) : echo()(call);
    });
    const lookup = await new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses(ids);
    expect(calls).toHaveLength(2);
    expect(lookup.checked.size).toBe(50);
    expect(lookup.failed).toBe(70);
  });

  it('不認得的狀態值不猜：那個 id 當成沒讀到；大寫 id 轉小寫對得上', async () => {
    const [a, b] = uuids(2);
    const { client } = fakeClient(() =>
      ok([
        { id: a.toUpperCase(), status: 'temporarily_closed' },
        { id: b, status: 'closed_forever' },
      ]),
    );
    const lookup = await new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses([a, b]);
    expect(lookup.statuses.get(a)?.status).toBe('temporarily_closed');
    expect(lookup.checked.has(b)).toBe(false);
    expect(lookup.failed).toBe(1);
  });

  it('沒有 uuid 就不送任何請求', async () => {
    const { client, calls } = fakeClient(echo());
    const lookup = await new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses(['tc-e01', '']);
    expect(calls).toHaveLength(0);
    expect(lookup).toEqual({ checked: new Set(), statuses: new Map(), failed: 0 });
  });

  it('呼叫端取消：丟出 AbortError（不是「沒讀到」）', async () => {
    const ctrl = new AbortController();
    const { client } = fakeClient(() => {
      ctrl.abort();
      return fail('AbortError: aborted', '', 0);
    });
    const p = new SupabaseVenueRepository(client, new RequestQueue(2)).venueStatuses(uuids(3), { signal: ctrl.signal });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('計數視圖 mappers', () => {
  it('mapCountyCounts：字串數字轉數字、略過 0（視圖會列出 0 的縣市）與缺代碼', () => {
    expect(
      mapCountyCounts([
        { county_code: '66000', venue_count: '12' },
        { county_code: null, venue_count: 3 },
        { county_code: '63000', venue_count: 0 },
      ]),
    ).toEqual([
      {
        countyCode: '66000',
        venueCount: 12,
        sessionVenueCount: null,
        openDaysVenueCount: null,
        feeVenueCount: null,
        goodsVenueCount: null,
        sessionCounts: null,
      },
    ]);
  });

  it('mapCountyCounts：各時段的場地數——沒有這一欄或不是物件＝不知道（null），{}＝確定都沒有；0、負數、看不懂的數字與 App 不認得的類型略過', () => {
    const counts = (session_counts: unknown) =>
      mapCountyCounts([{ county_code: '66000', venue_count: 10, session_counts }])[0].sessionCounts;
    expect(counts({ night_market: 3, morning_market: '6' })).toEqual({ night_market: 3, morning_market: 6 });
    expect(counts({})).toEqual({});
    // 舊版資料庫、舊快取沒有這一欄：當成 0 的話首頁會說「目前沒有縣市有「夜市」的資料」
    for (const v of [undefined, null, 'x', 5, [], [1]]) expect(counts(v)).toBeNull();
    expect(counts({ night_market: 0, weekend_fair: -1, temple_fair: 'x', other: null, midnight_market: 4 })).toEqual({});
  });

  it('mapCountyCounts：有資料的場地數——沒有這一欄或 null＝不知道（null），0 就是 0；夾在 0 到總數之間', () => {
    const covered = (r: Record<string, unknown>) => {
      const [row] = mapCountyCounts([{ county_code: '66000', venue_count: 10, ...r }]);
      return [row.sessionVenueCount, row.feeVenueCount, row.goodsVenueCount, row.openDaysVenueCount];
    };
    const full = { session_venue_count: 4, fee_venue_count: 0, goods_venue_count: '3', open_days_venue_count: 2 };
    expect(covered(full)).toEqual([4, 0, 3, 2]);
    expect(covered({ session_venue_count: null })).toEqual([null, null, null, null]);
    const odd = { session_venue_count: 11, fee_venue_count: -1, goods_venue_count: 'x', open_days_venue_count: 99 };
    expect(covered(odd)).toEqual([10, 0, null, 10]);
  });

  it('buildDistrictCounts：v_district_venue_totals 會列出 0 的區，前端略過（沒有場地的區不回傳）', () => {
    expect(
      buildDistrictCounts(
        [
          { district_code: 'A', venue_count: 0 },
          { district_code: 'B', venue_count: 2 },
        ],
        [],
      ),
    ).toEqual([{ districtCode: 'B', total: 2, bySession: {}, otherVenueCount: 0, sessionVenueCount: null }]);
  });

  it('buildDistrictCounts：知道是哪一類的場地數——用 session_venue_count，至少是最大的時段件數；沒有這一欄、或只出現在時段計數的區＝不知道', () => {
    const rows = buildDistrictCounts(
      [
        { district_code: 'A', venue_count: 5, session_venue_count: 3 },
        { district_code: 'B', venue_count: 4, session_venue_count: 0 },
        // 兩個視圖讀取的時間不同：總數那邊還沒算到剛加的早市
        { district_code: 'C', venue_count: 1, session_venue_count: 1 },
        { district_code: 'D', venue_count: 2 },
      ],
      [
        { district_code: 'A', session_type: 'morning_market', venue_count: 2 },
        { district_code: 'A', session_type: 'evening_market', venue_count: 2 },
        { district_code: 'C', session_type: 'morning_market', venue_count: 2 },
        { district_code: 'D', session_type: 'morning_market', venue_count: 1 },
        { district_code: 'E', session_type: 'night_market', venue_count: 1 },
      ],
    );
    expect(rows.map((r) => [r.districtCode, r.total, r.sessionVenueCount])).toEqual([
      ['A', 5, 3],
      ['B', 4, 0],
      ['C', 2, 2],
      ['D', 2, null],
      ['E', 1, null],
    ]);
  });

  it('buildDistrictCounts：總數以 totals 為準；只出現在時段計數的區，總數至少取最大時段數', () => {
    const rows = buildDistrictCounts(
      [{ district_code: 'A', venue_count: 3 }],
      [
        { district_code: 'A', session_type: 'morning_market', venue_count: 2 },
        { district_code: 'A', session_type: 'evening_market', venue_count: 2 },
        { district_code: 'B', session_type: 'night_market', venue_count: 2 },
        { district_code: 'B', session_type: 'temple_fair', venue_count: 1 },
      ],
    );
    expect(rows).toEqual([
      { districtCode: 'A', total: 3, bySession: { morning_market: 2, evening_market: 2 }, otherVenueCount: 0, sessionVenueCount: null },
      // 只出現在時段計數：「其他」至少是其他類時段裡最大的件數（廟會 1）
      { districtCode: 'B', total: 2, bySession: { night_market: 2, temple_fair: 1 }, otherVenueCount: 1, sessionVenueCount: null },
    ]);
  });

  it('buildDistrictCounts：「其他」用 other_venue_count（一個場地只算一次），不把其他類時段相加', () => {
    // 同一個場地同時有假日市集與廟會：各時段各 1，不重複的「其他」是 1
    const rows = buildDistrictCounts(
      [{ district_code: 'A', venue_count: 1, other_venue_count: 1 }],
      [
        { district_code: 'A', session_type: 'weekend_fair', venue_count: 1 },
        { district_code: 'A', session_type: 'temple_fair', venue_count: 1 },
      ],
    );
    expect(rows).toEqual([
      { districtCode: 'A', total: 1, bySession: { weekend_fair: 1, temple_fair: 1 }, otherVenueCount: 1, sessionVenueCount: null },
    ]);
  });

  it('buildDistrictCounts：other_venue_count 缺、負數、字串都能處理；比最大的其他類時段小就補上、不超過總數', () => {
    expect(
      buildDistrictCounts(
        [
          { district_code: 'A', venue_count: 2 },
          { district_code: 'B', venue_count: 3, other_venue_count: -4 },
          { district_code: 'C', venue_count: '4', other_venue_count: '2' },
          { district_code: 'D', venue_count: 1, other_venue_count: 9 },
        ],
        [
          { district_code: 'A', session_type: 'daytime_market', venue_count: 2 },
          { district_code: 'B', session_type: 'other', venue_count: 1 },
        ],
      ).map((r) => [r.districtCode, r.otherVenueCount]),
    ).toEqual([
      ['A', 2],
      ['B', 1],
      ['C', 2],
      ['D', 1],
    ]);
  });

  it('toBBoxRpcParams：limit 夾在 1–300；空的時段陣列送 null', () => {
    const b = { minLng: 1, minLat: 2, maxLng: 3, maxLat: 4 };
    expect(toBBoxRpcParams(b, { limit: 999 }).p_limit).toBe(300);
    expect(toBBoxRpcParams(b, { limit: 0 }).p_limit).toBe(1);
    expect(toBBoxRpcParams(b, { limit: Number.NaN }).p_limit).toBe(300);
    expect(toBBoxRpcParams(b, { limit: 42.7 }).p_limit).toBe(42);
    expect(toBBoxRpcParams(b, { sessionTypes: [] }).p_session_types).toBeNull();
  });
});
