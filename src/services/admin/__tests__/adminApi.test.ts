/**
 * 管理模式 RPC：用假的 Supabase client 驗證送出的參數、回傳解析與錯誤分類。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { DashboardFormatError } from '@/lib/adminDashboard';
import { ADMIN_ERROR_MESSAGES, AdminApiError, adminErrorInfo } from '@/lib/adminError';
import { CreatedVenueFormatError, type CreateVenueRequest } from '@/lib/adminVenue';
import { QueueAbortError } from '@/lib/requestQueue';
import { TAICHUNG_COUNTY_CODE, createVenue, fetchDashboardStats } from '@/services/admin/adminApi';

type Res = { data: unknown; error: { message: string; code?: string } | null; status?: number };

const mockFake = {
  calls: [] as { fn: string; args: unknown; signal: boolean }[],
  res: { data: null, error: null, status: 200 } as Res,
};
let mockConfigured = true;

jest.mock('@/services/supabase/client', () => ({
  getSupabase: () =>
    mockConfigured
      ? {
          rpc: (fn: string, args: unknown) => {
            const call = { fn, args, signal: false };
            mockFake.calls.push(call);
            const run = async () => mockFake.res;
            return {
              abortSignal: () => {
                call.signal = true;
                return { then: (ok: (v: Res) => unknown, bad: (e: unknown) => unknown) => run().then(ok, bad) };
              },
              then: (ok: (v: Res) => unknown, bad: (e: unknown) => unknown) => run().then(ok, bad),
            };
          },
        }
      : null,
}));

const STATS = {
  county_code: '66000',
  as_of: '2026-12-03T02:00:00+00:00',
  targets: { venues: 150, complete_ratio: 0.8, window_days: 30 },
  published: 3,
  published_unknown_legal: 0,
  target_venues: 3,
  complete_fresh: 1,
  with_source: 3,
  drafts: 2,
  needs_review: 0,
  demo_venues: 0,
  to_update: { venue_core: 0, venue_session: 0, stall_fee: 1, recruitment: 0, total: 1 },
  latest_import: null,
};

const REQUEST: CreateVenueRequest = {
  venue: {
    name: '臺中測試市場',
    venue_kind: 'public_market',
    legal_basis: 'public_market',
    lng: 120.69786,
    lat: 24.13716,
    location_method: 'gps',
    status: 'published',
  },
  method: 'official_notice',
  evidenceUrl: 'https://www.taichung.gov.tw/notice',
};

const CREATED = {
  id: '8a6e0f6c-0000-4000-8000-000000000001',
  short_id: 'V7K2Q9',
  version: 1,
  name: '臺中測試市場',
  status: 'published',
  created: true,
  district_code: '66000020',
  district_name: '東區',
  district_source: 'auto',
  needs_review: false,
  source_id: '8a6e0f6c-0000-4000-8000-000000000002',
};

async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('預期失敗但成功了');
}

beforeEach(() => {
  mockFake.calls = [];
  mockFake.res = { data: null, error: null, status: 200 };
  mockConfigured = true;
});

describe('fetchDashboardStats', () => {
  it('預設查臺中市，帶取消訊號，回傳解析後的數字', async () => {
    mockFake.res = { data: STATS, error: null, status: 200 };
    const stats = await fetchDashboardStats(undefined, new AbortController().signal);
    expect(mockFake.calls).toEqual([
      { fn: 'admin_dashboard_stats', args: { p_county_code: TAICHUNG_COUNTY_CODE }, signal: true },
    ]);
    expect(stats).toMatchObject({ countyCode: '66000', targetVenues: 3, completeFresh: 1, drafts: 2 });
  });

  it('權限錯誤 → AdminApiError（PT403），畫面會要求重新登入', async () => {
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    const e = await caught(fetchDashboardStats());
    expect(e).toBeInstanceOf(AdminApiError);
    expect(adminErrorInfo(e, 'load')).toEqual({ message: ADMIN_ERROR_MESSAGES.forbidden, signOut: true });
  });

  it('逾時（AbortError 但不是我們取消的）→ 網路錯誤', async () => {
    mockFake.res = { data: null, error: { message: 'AbortError: The operation was aborted', code: '' }, status: 0 };
    const e = await caught(fetchDashboardStats());
    expect(e).toMatchObject({ status: 0, code: null });
    expect(adminErrorInfo(e, 'load').message).toBe(ADMIN_ERROR_MESSAGES.networkLoad);
  });

  it('呼叫端已取消 → QueueAbortError（不顯示、不重試）', async () => {
    const ctl = new AbortController();
    ctl.abort();
    expect(await caught(fetchDashboardStats(undefined, ctl.signal))).toBeInstanceOf(QueueAbortError);
    expect(mockFake.calls).toEqual([]);
  });

  it('回傳格式不對 → DashboardFormatError', async () => {
    mockFake.res = { data: { ...STATS, drafts: 'x' }, error: null, status: 200 };
    expect(await caught(fetchDashboardStats())).toBeInstanceOf(DashboardFormatError);
  });

  it('沒設定雲端資料庫 → 不發請求', async () => {
    mockConfigured = false;
    expect(await caught(fetchDashboardStats())).toBeInstanceOf(AdminApiError);
    expect(mockFake.calls).toEqual([]);
  });
});

describe('createVenue', () => {
  it('送出表單內容、確認方式與網址，回傳行政區', async () => {
    mockFake.res = { data: CREATED, error: null, status: 200 };
    const created = await createVenue(REQUEST);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_create_venue',
        args: { p_venue: REQUEST.venue, p_method: 'official_notice', p_evidence_url: 'https://www.taichung.gov.tw/notice' },
        signal: false,
      },
    ]);
    expect(created).toEqual({
      id: CREATED.id,
      shortId: 'V7K2Q9',
      name: '臺中測試市場',
      status: 'published',
      districtCode: '66000020',
      districtName: '東區',
      needsReview: false,
    });
  });

  it('同區同名（PT409）→ 保留伺服器的中文說明', async () => {
    const msg = '同一區已經有同名的場地「臺中測試市場」，請改名或確認是不是已經建立過';
    mockFake.res = { data: null, error: { message: msg, code: 'PT409' }, status: 409 };
    const e = await caught(createVenue(REQUEST));
    expect(e).toMatchObject({ code: 'PT409', status: 409, serverMessage: msg });
    expect(adminErrorInfo(e, 'create').message).toBe(msg);
  });

  it('內建錯誤不保留英文原文', async () => {
    mockFake.res = { data: null, error: { message: 'invalid input syntax for type uuid', code: '22P02' }, status: 400 };
    const e = await caught(createVenue(REQUEST));
    expect(e).toMatchObject({ code: '22P02', serverMessage: null });
    expect((e as Error).message).not.toContain('invalid input');
  });

  it('網路錯誤（code 空字串、status 0）→ 說明再按一次若出現同名代表已成功', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    const e = await caught(createVenue(REQUEST));
    expect(adminErrorInfo(e, 'create').message).toBe(ADMIN_ERROR_MESSAGES.networkCreate);
  });

  it('回傳格式不對 → CreatedVenueFormatError', async () => {
    mockFake.res = { data: { ...CREATED, id: 'x' }, error: null, status: 200 };
    expect(await caught(createVenue(REQUEST))).toBeInstanceOf(CreatedVenueFormatError);
  });
});
