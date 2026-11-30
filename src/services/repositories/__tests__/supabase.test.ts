import { describe, expect, it } from '@jest/globals';
import type { SupabaseClient } from '@supabase/supabase-js';

import { RequestQueue } from '@/lib/requestQueue';
import { SupabaseVenueRepository, unwrap } from '@/services/repositories/supabase';
import { mapFoundVenue, toFindVenuesRpcParams } from '@/services/repositories/supabaseMappers';
import { RepositoryError } from '@/services/repositories/types';

/**
 * 假的 supabase client：from()/rpc() 回傳可串接的 builder，await 時才「送出」並記錄。
 * respond 由測試控制，可延遲完成以觀察併發數。
 */
function fakeClient(respond: (call: Call) => Promise<{ data: unknown; error: null | { message: string }; status?: number }>) {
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
    for (const m of ['select', 'eq', 'is', 'contains', 'order', 'not', 'limit', 'abortSignal', 'maybeSingle']) {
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
    });
    expect(v).toMatchObject({
      shortId: 'tc-n01',
      legalBasis: 'licensed_night_market',
      lng: 120.6815,
      distanceM: 2310.4,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      dailyFeeMin: 933,
      recruitmentStatus: 'full',
      isDemo: true,
    });
  });

  it('缺 legal_basis 或未知值 → unknown；沒有座標時 distanceM 為 null', () => {
    const v = mapFoundVenue({ id: 'u2', name: 'x', legal_basis: 'something', distance_m: null, weekdays: [0, 8, 3] });
    expect(v.legalBasis).toBe('unknown');
    expect(v.distanceM).toBeNull();
    expect(v.weekdays).toEqual([3]);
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

  it('被取消的請求丟 AbortError（不重試）', () => {
    expect(() => unwrap({ data: null, error: { message: 'AbortError: aborted' }, status: 0 }, '讀取')).toThrow(
      expect.objectContaining({ name: 'AbortError' }),
    );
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

  it('所有網路呼叫都經過佇列：getVenue 的 5 個查詢同時最多 2 個', async () => {
    const f = fakeClient(
      (call) =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                data:
                  call.name === 'v_venue_cards'
                    ? { id: '7b1c4a10-0001-4000-8000-000000000001', name: 'x', legal_basis: 'public_market' }
                    : [],
                error: null,
                status: 200,
              }),
            5,
          ),
        ),
    );
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    const detail = await repo.getVenue('7b1c4a10-0001-4000-8000-000000000001');
    expect(detail?.legalBasis).toBe('public_market');
    expect(f.calls.map((c) => c.name)).toEqual([
      'v_venue_cards',
      'venue_sessions',
      'stall_fee_plans',
      'recruitments',
      'venue_goods',
    ]);
    expect(f.maxInFlight()).toBe(2);
    // 招商欄位含精確截止時刻
    const recruitSelect = f.calls[3].chain.find(([m]) => m === 'select')?.[1][0] as string;
    expect(recruitSelect).toContain('deadline_at');
    expect(recruitSelect).toContain('result_announce_at');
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

  it('伺服器錯誤轉成 RepositoryError（含狀態碼）', async () => {
    const f = fakeClient(() => Promise.resolve({ data: null, error: { message: 'permission denied' }, status: 401 }));
    const repo = new SupabaseVenueRepository(f.client, new RequestQueue(2));
    await expect(repo.countsByCounty()).rejects.toMatchObject({ name: 'RepositoryError', status: 401 });
  });
});
