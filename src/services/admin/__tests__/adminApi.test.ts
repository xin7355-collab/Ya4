/**
 * 管理模式 RPC：用假的 Supabase client 驗證送出的參數、回傳解析與錯誤分類。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { BulkPublishFormatError, bulkPublishErrorInfo, type PublishItemRequest } from '@/lib/adminBulkPublish';
import { ClosureResultFormatError, type AddClosureRequest } from '@/lib/adminClosure';
import { DashboardFormatError } from '@/lib/adminDashboard';
import { DeleteFactResultFormatError, type DeleteFactRequest } from '@/lib/adminDeleteFact';
import { ADMIN_ERROR_MESSAGES, AdminApiError, adminErrorInfo } from '@/lib/adminError';
import { ExportFormatError, exportErrorInfo } from '@/lib/adminExport';
import {
  IMPORT_APPLY_ROWS,
  IMPORT_ERROR_LIMIT,
  IMPORT_HISTORY_LIMIT,
  ImportFormatError,
  isAlreadyFinishedError,
  isAlreadyUploadedError,
} from '@/lib/adminImport';
import { CreatedVenueFormatError, type CreateVenueRequest } from '@/lib/adminVenue';
import { UpdatedVenueAboutFormatError, type UpdateVenueAboutRequest } from '@/lib/adminVenueAbout';
import {
  UpdatedVenueFormatError,
  VenueStatusFormatError,
  type FixVenueTypoRequest,
  type SetVenueStatusRequest,
  type UpdateVenueRequest,
} from '@/lib/adminVenueEdit';
import { VenueDistrictFormatError, type SetVenueDistrictRequest } from '@/lib/adminVenueDistrict';
import {
  VenueLocationFormatError,
  type AcceptVenueLocationRequest,
  type UpdateVenueLocationRequest,
} from '@/lib/adminVenueLocation';
import { ConfirmedFactFormatError, type ConfirmFactRequest } from '@/lib/confirmFacts';
import { StaleFactsFormatError } from '@/lib/adminStaleFacts';
import { VenueListFormatError } from '@/lib/adminVenueList';
import { AddedFeePlanFormatError, type AddFeePlanRequest } from '@/lib/feeInput';
import { ReplacedFeePlanFormatError, type ReplaceFeePlanRequest } from '@/lib/feeReplace';
import { SavedRecruitmentFormatError, type SaveRecruitmentRequest } from '@/lib/recruitmentInput';
import { QueueAbortError } from '@/lib/requestQueue';
import { AddedSessionFormatError, type AddSessionRequest } from '@/lib/sessionInput';
import { ReplacedSessionFormatError, type ReplaceSessionRequest } from '@/lib/sessionReplace';
import {
  acceptVenueLocation,
  addClosure,
  addFeePlan,
  addSession,
  applyImportBatch,
  cancelImportBatch,
  confirmFact,
  confirmFacts,
  createVenue,
  deleteClosure,
  deleteFact,
  fetchDashboardStats,
  fetchExportPage,
  fixVenueTypo,
  getImportBatch,
  getVenueDistrictOptions,
  getVenueLocationInfo,
  importRows,
  listImportBatches,
  listStaleFacts,
  listVenues,
  publishVenues,
  replaceFeePlan,
  replaceSession,
  saveRecruitment,
  setVenueDistrict,
  setVenueStatus,
  startImport,
  updateVenue,
  updateVenueAbout,
  updateVenueLocation,
} from '@/services/admin/adminApi';

type Res = { data: unknown; error: { message: string; code?: string } | null; status?: number };

const mockFake = {
  calls: [] as { fn: string; args: unknown; signal: boolean }[],
  res: { data: null, error: null, status: 200 } as Res,
  /** 有設定時每次呼叫各自決定回應（多筆送出的測試用） */
  resFor: null as ((args: Record<string, unknown>) => Res) | null,
};
let mockConfigured = true;

jest.mock('@/services/supabase/client', () => ({
  getSupabase: () =>
    mockConfigured
      ? {
          rpc: (fn: string, args: unknown) => {
            const call = { fn, args, signal: false };
            mockFake.calls.push(call);
            const run = async () => (mockFake.resFor ? mockFake.resFor(args as Record<string, unknown>) : mockFake.res);
            return {
              abortSignal: () => {
                call.signal = true;
                return { then: (ok: (v: Res) => unknown, bad: (e: unknown) => unknown) => run().then(ok, bad) };
              },
              then: (ok: (v: Res) => unknown, bad: (e: unknown) => unknown) => run().then(ok, bad),
            };
          },
          // 直接讀表（場地的定位方式）：from(表).select(欄位).eq(欄位, 值)[.abortSignal()].maybeSingle()
          from: (table: string) => ({
            select: (columns: string) => ({
              eq: (column: string, value: unknown) => {
                const call = { fn: `from:${table}`, args: { columns, eq: [column, value] }, signal: false };
                mockFake.calls.push(call);
                const q = {
                  abortSignal: () => {
                    call.signal = true;
                    return q;
                  },
                  maybeSingle: async () => mockFake.res,
                };
                return q;
              },
            }),
          }),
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
  mockFake.resFor = null;
  mockConfigured = true;
});

describe('fetchDashboardStats', () => {
  it('查呼叫端給的縣市（沒有預設臺中市），帶取消訊號，回傳解析後的數字', async () => {
    mockFake.res = { data: STATS, error: null, status: 200 };
    const stats = await fetchDashboardStats('66000', new AbortController().signal);
    expect(mockFake.calls).toEqual([{ fn: 'admin_dashboard_stats', args: { p_county_code: '66000' }, signal: true }]);

    // 管理的縣市換成臺南市：照送（#183）
    mockFake.calls = [];
    await fetchDashboardStats('67000');
    expect(mockFake.calls[0]?.args).toEqual({ p_county_code: '67000' });
    expect(stats).toMatchObject({ countyCode: '66000', targetVenues: 3, completeFresh: 1, drafts: 2 });
  });

  it('權限錯誤 → AdminApiError（PT403），畫面會要求重新登入', async () => {
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    const e = await caught(fetchDashboardStats('66000'));
    expect(e).toBeInstanceOf(AdminApiError);
    expect(adminErrorInfo(e, 'load')).toEqual({ message: ADMIN_ERROR_MESSAGES.forbidden, signOut: true });
  });

  it('逾時（AbortError 但不是我們取消的）→ 網路錯誤', async () => {
    mockFake.res = { data: null, error: { message: 'AbortError: The operation was aborted', code: '' }, status: 0 };
    const e = await caught(fetchDashboardStats('66000'));
    expect(e).toMatchObject({ status: 0, code: null });
    expect(adminErrorInfo(e, 'load').message).toBe(ADMIN_ERROR_MESSAGES.networkLoad);
  });

  it('呼叫端已取消 → QueueAbortError（不顯示、不重試）', async () => {
    const ctl = new AbortController();
    ctl.abort();
    expect(await caught(fetchDashboardStats('66000', ctl.signal))).toBeInstanceOf(QueueAbortError);
    expect(mockFake.calls).toEqual([]);
  });

  it('回傳格式不對 → DashboardFormatError', async () => {
    mockFake.res = { data: { ...STATS, drafts: 'x' }, error: null, status: 200 };
    expect(await caught(fetchDashboardStats('66000'))).toBeInstanceOf(DashboardFormatError);
  });

  it('沒設定雲端資料庫 → 不發請求', async () => {
    mockConfigured = false;
    expect(await caught(fetchDashboardStats('66000'))).toBeInstanceOf(AdminApiError);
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

const LIST_ITEM = {
  id: '8a6e0f6c-0000-4000-8000-000000000011',
  short_id: 'k7m2q9xa',
  name: '臺中測試市場',
  status: 'draft',
  district_name: '東區',
  legal_basis: 'unknown',
  needs_review: false,
  updated_at: '2026-12-03T02:00:00+00:00',
  version: 2,
  session: 'missing',
  fee: 'stale',
  recruitment: 'ok',
};

describe('listVenues', () => {
  it('縣市、篩選、搜尋、分頁都送到伺服器；搜尋字去空白、空白送 null', async () => {
    mockFake.res = { data: { total: 1, limit: 30, offset: 0, items: [LIST_ITEM] }, error: null, status: 200 };
    const page = await listVenues(
      { countyCode: '67000', status: 'draft', needs: 'fee', query: '  東區 ', offset: 0 },
      new AbortController().signal,
    );
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_list_venues',
        args: {
          p_county_code: '67000',
          p_status: 'draft',
          p_needs: 'fee',
          p_query: '東區',
          p_limit: 30,
          p_offset: 0,
        },
        signal: true,
      },
    ]);
    expect(page.items[0]).toMatchObject({ shortId: 'k7m2q9xa', version: 2, session: 'missing', fee: 'stale', recruitment: 'ok' });

    mockFake.calls = [];
    await listVenues({ countyCode: '66000', status: null, needs: null, query: '   ', offset: 30 });
    expect(mockFake.calls[0]?.args).toMatchObject({ p_status: null, p_needs: null, p_query: null, p_offset: 30 });
  });

  it('貼上超過 50 字的搜尋字 → 截到 50 字再送（伺服器超過 50 字會拒絕）', async () => {
    mockFake.res = { data: { total: 0, limit: 30, offset: 0, items: [] }, error: null, status: 200 };
    await listVenues({ countyCode: '66000', status: null, needs: null, query: '市'.repeat(80), offset: 0 });
    expect(mockFake.calls[0]?.args).toMatchObject({ p_query: '市'.repeat(50) });
  });

  it('回傳格式不對 → VenueListFormatError（不顯示成空清單）', async () => {
    mockFake.res = { data: { total: 1, limit: 30, offset: 0, items: [{ ...LIST_ITEM, fee: 'unknown' }] }, error: null, status: 200 };
    expect(await caught(listVenues({ countyCode: '66000', status: null, needs: null, query: '', offset: 0 }))).toBeInstanceOf(
      VenueListFormatError,
    );
  });

  it('還沒部署新的 migration（PGRST202）→ 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    const e = await caught(listVenues({ countyCode: '66000', status: null, needs: null, query: '', offset: 0 }));
    expect(adminErrorInfo(e, 'load').message).toBe(ADMIN_ERROR_MESSAGES.notDeployed);
  });
});

const STALE_ITEM = {
  fact_type: 'stall_fee',
  id: '8a6e0f6c-0000-4000-8000-000000000031',
  venue_id: '8a6e0f6c-0000-4000-8000-000000000011',
  venue_short_id: 'k7m2q9xa',
  venue_name: '臺中測試市場',
  district_name: '北屯區',
  verified_at: '2026-09-01T02:00:00+00:00',
  freshness: 'stale',
  due_days: 30,
  why: 'overdue',
  detail: { plan_label: '固定攤', goods_scope: 'food' },
};
const STALE_PAGE = {
  county_code: '66000',
  total: 1,
  limit: 30,
  offset: 0,
  counts: { venue_core: 0, venue_session: 0, stall_fee: 1, recruitment: 0, total: 1 },
  due_days: { venue_core: 365, venue_session: 30, stall_fee: 30, recruitment: 14 },
  items: [STALE_ITEM],
};

describe('listStaleFacts', () => {
  it('類別、縣市、分頁都送到伺服器；帶 signal（換類別時取消上一個請求）', async () => {
    mockFake.res = { data: STALE_PAGE, error: null, status: 200 };
    const page = await listStaleFacts({ countyCode: '67000', factType: 'stall_fee', offset: 0 }, new AbortController().signal);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_stale_facts',
        args: { p_fact_type: 'stall_fee', p_county_code: '67000', p_limit: 30, p_offset: 0 },
        signal: true,
      },
    ]);
    expect(page.items[0]).toMatchObject({ factType: 'stall_fee', venueShortId: 'k7m2q9xa', dueDays: 30, why: 'overdue' });
    expect(page.counts).toEqual(STALE_PAGE.counts);

    // 「全部」送 null（不是字串 'all'）；第二頁帶 offset
    mockFake.calls = [];
    await listStaleFacts({ countyCode: '66000', factType: null, offset: 30 });
    expect(mockFake.calls[0]).toMatchObject({ args: { p_fact_type: null, p_offset: 30 }, signal: false });
  });

  it('回傳格式不對 → StaleFactsFormatError（不顯示成「全部都在期限內確認過」）', async () => {
    mockFake.res = { data: { ...STALE_PAGE, items: [{ ...STALE_ITEM, why: 'old' }] }, error: null, status: 200 };
    expect(await caught(listStaleFacts({ countyCode: '66000', factType: null, offset: 0 }))).toBeInstanceOf(
      StaleFactsFormatError,
    );
  });

  it('權限錯誤（PT403，例如兩步驟驗證過期）→ 說沒有管理權限並請重新登入', async () => {
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    const e = await caught(listStaleFacts({ countyCode: '66000', factType: null, offset: 0 }));
    expect(e).toBeInstanceOf(AdminApiError);
    expect(adminErrorInfo(e, 'load')).toEqual({ message: ADMIN_ERROR_MESSAGES.forbidden, signOut: true });
  });

  it('還沒部署新的 migration（PGRST202）→ 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    const e = await caught(listStaleFacts({ countyCode: '66000', factType: null, offset: 0 }));
    expect(adminErrorInfo(e, 'load').message).toBe(ADMIN_ERROR_MESSAGES.notDeployed);
  });
});

const SESSION_REQUEST: AddSessionRequest = {
  venueId: '8a6e0f6c-0000-4000-8000-000000000011',
  session: {
    session_type: 'night_market',
    recurrence: { kind: 'weekly', byday: [6, 7] },
    opens_at: '17:00',
    closes_at: '01:00',
    note: null,
  },
  method: 'phone',
  evidenceUrl: null,
};

const ADDED = {
  id: '8a6e0f6c-0000-4000-8000-000000000021',
  venue_id: '8a6e0f6c-0000-4000-8000-000000000011',
  version: 1,
  session_type: 'night_market',
  recurrence: { kind: 'weekly', byday: [6, 7] },
  opens_at: '17:00',
  closes_at: '01:00',
  closes_next_day: true,
  note: null,
  source_id: '8a6e0f6c-0000-4000-8000-000000000022',
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T02:00:00+00:00',
};

describe('addSession', () => {
  it('送出場地 id、時段、確認方式；不帶取消訊號（送出後不中斷）', async () => {
    mockFake.res = { data: ADDED, error: null, status: 200 };
    const added = await addSession(SESSION_REQUEST);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_add_session',
        args: {
          p_venue_id: SESSION_REQUEST.venueId,
          p_session: SESSION_REQUEST.session,
          p_method: 'phone',
          p_evidence_url: null,
        },
        signal: false,
      },
    ]);
    expect(added).toMatchObject({ sessionType: 'night_market', closesNextDay: true, recurrence: { kind: 'weekly', byday: [6, 7] } });
  });

  it('重複（PT409）→ 保留伺服器的中文說明', async () => {
    const msg = '這個場地已經有一樣的時段（類型、營業日、時間都相同），不用重複建立';
    mockFake.res = { data: null, error: { message: msg, code: 'PT409' }, status: 409 };
    const e = await caught(addSession(SESSION_REQUEST));
    expect(adminErrorInfo(e, 'add_session').message).toBe(msg);
  });

  it('網路錯誤 → 說明再按一次若出現「一樣的時段」代表已成功', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    const e = await caught(addSession(SESSION_REQUEST));
    expect(adminErrorInfo(e, 'add_session').message).toBe(ADMIN_ERROR_MESSAGES.networkAddSession);
  });

  it('回傳格式不對 → AddedSessionFormatError', async () => {
    mockFake.res = { data: { ...ADDED, opens_at: '17:00:00' }, error: null, status: 200 };
    expect(await caught(addSession(SESSION_REQUEST))).toBeInstanceOf(AddedSessionFormatError);
  });
});

const REPLACE_SESSION: ReplaceSessionRequest = {
  sessionId: ADDED.id,
  version: 3,
  mode: 'change',
  effectiveFrom: '2027-01-01',
  session: { ...SESSION_REQUEST.session, closes_at: '00:00' },
  method: 'phone',
  evidenceUrl: null,
};

const REPLACED_SESSION = {
  ...ADDED,
  id: '8a6e0f6c-0000-4000-8000-000000000023',
  closes_at: '00:00',
  valid_from: '2027-01-01',
  valid_until: null,
  mode: 'change',
  replaced_id: ADDED.id,
  replaced_until: '2027-01-01',
};

describe('replaceSession（修改／結束營業時段）', () => {
  it('從某天起改：送出時段 id、版本號、修改方式、生效日、新內容、確認方式；不帶取消訊號', async () => {
    mockFake.res = { data: REPLACED_SESSION, error: null, status: 200 };
    const r = await replaceSession(REPLACE_SESSION);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_replace_session',
        args: {
          p_session_id: ADDED.id,
          p_version: 3,
          p_mode: 'change',
          p_effective_from: '2027-01-01',
          p_session: REPLACE_SESSION.session,
          p_method: 'phone',
          p_evidence_url: null,
        },
        signal: false,
      },
    ]);
    expect(r).toMatchObject({
      mode: 'change',
      closesAt: '00:00',
      validFrom: '2027-01-01',
      validUntil: null,
      replacedId: ADDED.id,
      replacedUntil: '2027-01-01',
    });
  });

  it('結束：內容送 null、日期是不再營業的第一天；回傳的是同一個時段', async () => {
    const ended = { ...ADDED, version: 4, valid_from: null, valid_until: '2027-01-01', mode: 'end', replaced_id: null, replaced_until: null };
    mockFake.res = { data: ended, error: null, status: 200 };
    const r = await replaceSession({ ...REPLACE_SESSION, mode: 'end', session: null, method: 'official_notice', evidenceUrl: 'https://www.taichung.gov.tw/notice' });
    expect(mockFake.calls[0]?.args).toEqual({
      p_session_id: ADDED.id,
      p_version: 3,
      p_mode: 'end',
      p_effective_from: '2027-01-01',
      p_session: null,
      p_method: 'official_notice',
      p_evidence_url: 'https://www.taichung.gov.tw/notice',
    });
    expect(r).toMatchObject({ id: ADDED.id, mode: 'end', validUntil: '2027-01-01', replacedId: null });
  });

  it('更正：生效日送 null', async () => {
    mockFake.res = { data: { ...REPLACED_SESSION, valid_from: null, mode: 'correct', replaced_until: null }, error: null, status: 200 };
    const r = await replaceSession({ ...REPLACE_SESSION, mode: 'correct', effectiveFrom: null });
    expect(mockFake.calls[0]?.args).toMatchObject({ p_mode: 'correct', p_effective_from: null });
    expect(r).toMatchObject({ mode: 'correct', replacedUntil: null });
  });

  it('被改過了（PT409）、已經更正過（PT404）→ 保留伺服器的中文說明', async () => {
    const stale = '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    mockFake.res = { data: null, error: { message: stale, code: 'PT409' }, status: 409 };
    expect(adminErrorInfo(await caught(replaceSession(REPLACE_SESSION)), 'replace_session').message).toBe(stale);
    const gone = '找不到這個營業時段（可能已經刪除，或剛剛更正過了）';
    mockFake.res = { data: null, error: { message: gone, code: 'PT404' }, status: 404 };
    expect(adminErrorInfo(await caught(replaceSession(REPLACE_SESSION)), 'replace_session').message).toBe(gone);
  });

  it('雲端資料庫還沒部署這支 RPC（PGRST202）→ 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(replaceSession(REPLACE_SESSION)), 'replace_session').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
  });

  it('網路錯誤 → 說明再按一次若出現「被改過了」可能已改好', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    const e = await caught(replaceSession(REPLACE_SESSION));
    expect(adminErrorInfo(e, 'replace_session').message).toBe(ADMIN_ERROR_MESSAGES.networkReplaceSession);
  });

  it('回傳格式不對 → ReplacedSessionFormatError', async () => {
    mockFake.res = { data: { ...REPLACED_SESSION, mode: 'update' }, error: null, status: 200 };
    expect(await caught(replaceSession(REPLACE_SESSION))).toBeInstanceOf(ReplacedSessionFormatError);
  });
});

const FEE_REQUEST: AddFeePlanRequest = {
  venueId: '8a6e0f6c-0000-4000-8000-000000000001',
  plan: {
    plan_label: '一般攤位',
    goods_scope: 'any',
    stall_width_m: 2.5,
    stall_depth_m: 1.8,
    size_note: null,
    power_available: true,
    water_available: null,
    restrictions: '不可用明火',
    note: null,
    components: [
      { component: 'rent', amount_min: 3000, amount_max: null, pct_min: null, pct_max: null, unit: 'per_month', refundable: false, note: null },
    ],
  },
  method: 'onsite',
  evidenceUrl: null,
};

const ADDED_FEE = {
  id: '8a6e0f6c-0000-4000-8000-000000000031',
  venue_id: FEE_REQUEST.venueId,
  version: 1,
  plan_label: '一般攤位',
  goods_scope: 'any',
  stall_width_m: 2.5,
  stall_depth_m: 1.8,
  size_note: null,
  power_available: true,
  water_available: null,
  restrictions: '不可用明火',
  note: null,
  valid_from: '2026-12-03',
  source_id: '8a6e0f6c-0000-4000-8000-000000000032',
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T02:00:00+00:00',
  components: [
    {
      id: '8a6e0f6c-0000-4000-8000-000000000033',
      component: 'rent',
      amount_min: 3000,
      amount_max: null,
      pct_min: null,
      pct_max: null,
      unit: 'per_month',
      refundable: false,
      note: null,
    },
  ],
};

describe('addFeePlan', () => {
  it('送出場地 id、方案、確認方式；不帶取消訊號（送出後不中斷）', async () => {
    mockFake.res = { data: ADDED_FEE, error: null, status: 200 };
    const added = await addFeePlan(FEE_REQUEST);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_add_fee_plan',
        args: {
          p_venue_id: FEE_REQUEST.venueId,
          p_plan: FEE_REQUEST.plan,
          p_method: 'onsite',
          p_evidence_url: null,
        },
        signal: false,
      },
    ]);
    expect(added).toMatchObject({ planLabel: '一般攤位', powerAvailable: true, waterAvailable: null, validFrom: '2026-12-03' });
    expect(added.components[0]).toMatchObject({ amountMin: 3000, amountMax: 3000, unit: 'per_month' });
  });

  it('重複（PT409）→ 保留伺服器的中文說明', async () => {
    const msg = '這個場地已經有「一般攤位」（同樣品項範圍）的現行方案，不能重複新增；如果是另一種方案，請換一個方案名稱';
    mockFake.res = { data: null, error: { message: msg, code: 'PT409' }, status: 409 };
    const e = await caught(addFeePlan(FEE_REQUEST));
    expect(adminErrorInfo(e, 'add_fee').message).toBe(msg);
  });

  it('參數錯誤（PT400）→ 保留伺服器指出第幾項的說明', async () => {
    const msg = '第 2 項費用的金額要是整數（新台幣元）';
    mockFake.res = { data: null, error: { message: msg, code: 'PT400' }, status: 400 };
    expect(adminErrorInfo(await caught(addFeePlan(FEE_REQUEST)), 'add_fee').message).toBe(msg);
  });

  it('雲端資料庫還沒部署這支 RPC（PGRST202）→ 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(addFeePlan(FEE_REQUEST)), 'add_fee').message).toBe(ADMIN_ERROR_MESSAGES.notDeployed);
  });

  it('網路錯誤 → 說明再按一次若出現「現行方案」代表已成功', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    const e = await caught(addFeePlan(FEE_REQUEST));
    expect(adminErrorInfo(e, 'add_fee').message).toBe(ADMIN_ERROR_MESSAGES.networkAddFee);
  });

  it('回傳格式不對 → AddedFeePlanFormatError', async () => {
    mockFake.res = { data: { ...ADDED_FEE, power_available: 'yes' }, error: null, status: 200 };
    expect(await caught(addFeePlan(FEE_REQUEST))).toBeInstanceOf(AddedFeePlanFormatError);
  });
});

const REPLACE_REQUEST: ReplaceFeePlanRequest = {
  planId: '8a6e0f6c-0000-4000-8000-000000000041',
  version: 4,
  mode: 'change',
  effectiveFrom: '2027-01-01',
  plan: FEE_REQUEST.plan,
  method: 'phone',
  evidenceUrl: null,
};

const REPLACED_FEE = {
  ...ADDED_FEE,
  valid_from: '2027-01-01',
  valid_until: null,
  mode: 'change',
  replaced_id: REPLACE_REQUEST.planId,
  replaced_until: '2027-01-01',
};

describe('replaceFeePlan（修改攤位費）', () => {
  it('送出方案 id、版本號、修改方式、生效日、新內容、確認方式；不帶取消訊號', async () => {
    mockFake.res = { data: REPLACED_FEE, error: null, status: 200 };
    const r = await replaceFeePlan(REPLACE_REQUEST);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_replace_fee_plan',
        args: {
          p_plan_id: REPLACE_REQUEST.planId,
          p_version: 4,
          p_mode: 'change',
          p_effective_from: '2027-01-01',
          p_plan: FEE_REQUEST.plan,
          p_method: 'phone',
          p_evidence_url: null,
        },
        signal: false,
      },
    ]);
    expect(r).toMatchObject({
      mode: 'change',
      validFrom: '2027-01-01',
      validUntil: null,
      replacedId: REPLACE_REQUEST.planId,
      replacedUntil: '2027-01-01',
    });
  });

  it('更正：生效日送 null', async () => {
    mockFake.res = { data: { ...REPLACED_FEE, mode: 'correct', replaced_until: null }, error: null, status: 200 };
    const r = await replaceFeePlan({ ...REPLACE_REQUEST, mode: 'correct', effectiveFrom: null });
    expect(mockFake.calls[0]?.args).toMatchObject({ p_mode: 'correct', p_effective_from: null });
    expect(r).toMatchObject({ mode: 'correct', replacedUntil: null });
  });

  it('被改過了（PT409）、已經更正過（PT404）→ 保留伺服器的中文說明', async () => {
    const stale =
      '這個攤位費方案在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    mockFake.res = { data: null, error: { message: stale, code: 'PT409' }, status: 409 };
    expect(adminErrorInfo(await caught(replaceFeePlan(REPLACE_REQUEST)), 'replace_fee').message).toBe(stale);
    const gone = '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）';
    mockFake.res = { data: null, error: { message: gone, code: 'PT404' }, status: 404 };
    expect(adminErrorInfo(await caught(replaceFeePlan(REPLACE_REQUEST)), 'replace_fee').message).toBe(gone);
  });

  it('雲端資料庫還沒部署這支 RPC（PGRST202）→ 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(replaceFeePlan(REPLACE_REQUEST)), 'replace_fee').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
  });

  it('網路錯誤 → 說明再按一次若出現「被改過了」可能已改好', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    const e = await caught(replaceFeePlan(REPLACE_REQUEST));
    expect(adminErrorInfo(e, 'replace_fee').message).toBe(ADMIN_ERROR_MESSAGES.networkReplaceFee);
  });

  it('回傳格式不對 → ReplacedFeePlanFormatError', async () => {
    mockFake.res = { data: { ...REPLACED_FEE, mode: 'update' }, error: null, status: 200 };
    expect(await caught(replaceFeePlan(REPLACE_REQUEST))).toBeInstanceOf(ReplacedFeePlanFormatError);
  });
});

const RECRUITMENT_PAYLOAD: SaveRecruitmentRequest['recruitment'] = {
  status: 'open',
  apply_start: '2026-12-10',
  apply_end: '2026-12-31',
  deadline_taipei: '2026-12-31 17:00',
  result_announce_taipei: null,
  apply_method: 'onsite',
  apply_url: null,
  selection: 'first_come',
  quota: 20,
  goods_restrictions: null,
  food_safety_req: null,
  required_documents: ['身分證影本'],
  contact_note: null,
};

const ADD_RECRUITMENT: SaveRecruitmentRequest = {
  mode: 'add',
  venueId: '8a6e0f6c-0000-4000-8000-000000000011',
  recruitment: RECRUITMENT_PAYLOAD,
  method: 'official_notice',
  evidenceUrl: 'https://www.taichung.gov.tw/notice',
};

const UPDATE_RECRUITMENT: SaveRecruitmentRequest = {
  mode: 'update',
  id: '8a6e0f6c-0000-4000-8000-000000000041',
  version: 3,
  venueId: '8a6e0f6c-0000-4000-8000-000000000011',
  recruitment: { ...RECRUITMENT_PAYLOAD, status: 'full' },
  method: 'phone',
  evidenceUrl: null,
};

const SAVED_RECRUITMENT = {
  id: '8a6e0f6c-0000-4000-8000-000000000041',
  venue_id: '8a6e0f6c-0000-4000-8000-000000000011',
  version: 4,
  status: 'full',
  apply_window: '[2026-12-10,2027-01-01)',
  deadline_at: '2026-12-31T09:00:00+00:00',
  result_announce_at: null,
  apply_method: 'onsite',
  apply_url: null,
  selection: 'first_come',
  quota: 20,
  goods_restrictions: null,
  food_safety_req: null,
  required_documents: ['身分證影本'],
  contact_note: null,
  source_id: '8a6e0f6c-0000-4000-8000-000000000042',
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T04:00:00+00:00',
};

describe('saveRecruitment', () => {
  it('新增：送出場地 id、招商資料、確認方式與公告網址；不帶取消訊號', async () => {
    mockFake.res = { data: { ...SAVED_RECRUITMENT, version: 1, status: 'open' }, error: null, status: 200 };
    const saved = await saveRecruitment(ADD_RECRUITMENT);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_add_recruitment',
        args: {
          p_venue_id: ADD_RECRUITMENT.venueId,
          p_recruitment: RECRUITMENT_PAYLOAD,
          p_method: 'official_notice',
          p_evidence_url: 'https://www.taichung.gov.tw/notice',
        },
        signal: false,
      },
    ]);
    expect(saved).toMatchObject({ status: 'open', version: 1, applyFrom: '2026-12-10', applyUntil: '2027-01-01' });
  });

  it('更新：送出招商 id 與打開時的版本號，回傳新的版本號', async () => {
    mockFake.res = { data: SAVED_RECRUITMENT, error: null, status: 200 };
    const saved = await saveRecruitment(UPDATE_RECRUITMENT);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_update_recruitment',
        args: {
          p_id: '8a6e0f6c-0000-4000-8000-000000000041',
          p_version: 3,
          p_recruitment: { ...RECRUITMENT_PAYLOAD, status: 'full' },
          p_method: 'phone',
          p_evidence_url: null,
        },
        signal: false,
      },
    ]);
    expect(saved).toMatchObject({ status: 'full', version: 4, deadlineAt: '2026-12-31T09:00:00+00:00' });
  });

  it('被別人先改過（PT409）→ 保留伺服器的中文說明', async () => {
    const msg =
      '這筆招商資訊在你打開之後被改過了（剛剛送出過的話，就是已經存好了）；請回場地管理頁重新整理，看過最新內容再改';
    mockFake.res = { data: null, error: { message: msg, code: 'PT409' }, status: 409 };
    const e = await caught(saveRecruitment(UPDATE_RECRUITMENT));
    expect(e).toBeInstanceOf(AdminApiError);
    expect(adminErrorInfo(e, 'update_recruitment').message).toBe(msg);
  });

  it('網路錯誤 → 依新增／更新說明再按一次會看到什麼', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(saveRecruitment(ADD_RECRUITMENT)), 'add_recruitment').message).toBe(
      ADMIN_ERROR_MESSAGES.networkAddRecruitment,
    );
    expect(adminErrorInfo(await caught(saveRecruitment(UPDATE_RECRUITMENT)), 'update_recruitment').message).toBe(
      ADMIN_ERROR_MESSAGES.networkUpdateRecruitment,
    );
  });

  it('雲端資料庫還沒部署（PGRST202）→ 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(saveRecruitment(ADD_RECRUITMENT)), 'add_recruitment').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
  });

  it('回傳格式不對 → SavedRecruitmentFormatError', async () => {
    mockFake.res = { data: { ...SAVED_RECRUITMENT, version: 0 }, error: null, status: 200 };
    expect(await caught(saveRecruitment(UPDATE_RECRUITMENT))).toBeInstanceOf(SavedRecruitmentFormatError);
  });
});

const SESSION_ID = '8a6e0f6c-0000-4000-8000-000000000021';
const CONFIRM_REQ: ConfirmFactRequest = {
  key: `venue_session:${SESSION_ID}`,
  factType: 'venue_session',
  id: SESSION_ID,
  version: 2,
  method: 'official_notice',
  evidenceUrl: 'https://www.taichung.gov.tw/notice',
};
const confirmedRow = (args: Record<string, unknown>) => ({
  fact_type: args.p_fact_type,
  id: args.p_fact_id,
  venue_id: '8a6e0f6c-0000-4000-8000-000000000011',
  version: (args.p_version as number) + 1,
  source_id: '8a6e0f6c-0000-4000-8000-000000000091',
  verification_level: args.p_method === 'official_notice' ? 'official_confirmed' : 'staff_verified',
  verified_at: '2026-12-03T04:00:00+00:00',
});

describe('confirmFact／confirmFacts（仍正確）', () => {
  it('送出種類、id、打開時的版本號、確認方式與公告網址；不帶取消訊號；回傳新的版本號與可信度', async () => {
    mockFake.resFor = (args) => ({ data: confirmedRow(args), error: null, status: 200 });
    const r = await confirmFact(CONFIRM_REQ);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_confirm_fact',
        args: {
          p_fact_type: 'venue_session',
          p_fact_id: SESSION_ID,
          p_version: 2,
          p_method: 'official_notice',
          p_evidence_url: 'https://www.taichung.gov.tw/notice',
        },
        signal: false,
      },
    ]);
    expect(r).toMatchObject({ id: SESSION_ID, version: 3, verificationLevel: 'official_confirmed' });
  });

  it('被改過或剛剛已經確認過（PT409）→ 保留伺服器的中文說明', async () => {
    const msg = '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再確認';
    mockFake.res = { data: null, error: { message: msg, code: 'PT409' }, status: 409 };
    expect(adminErrorInfo(await caught(confirmFact(CONFIRM_REQ)), 'confirm').message).toBe(msg);
  });

  it('網路錯誤 → 說明剛才那一筆可能已經確認好了；還沒部署 → 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(confirmFact(CONFIRM_REQ)), 'confirm').message).toBe(
      ADMIN_ERROR_MESSAGES.networkConfirm,
    );
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(confirmFact(CONFIRM_REQ)), 'confirm').message).toBe(ADMIN_ERROR_MESSAGES.notDeployed);
  });

  it('回傳格式不對 → ConfirmedFactFormatError', async () => {
    mockFake.res = { data: { ...confirmedRow(CONFIRM_REQ as unknown as Record<string, unknown>), version: null }, error: null, status: 200 };
    expect(await caught(confirmFact(CONFIRM_REQ))).toBeInstanceOf(ConfirmedFactFormatError);
  });

  it('多筆：一筆一筆送；被改過的那筆失敗、其他照樣確認；沒有權限就停下來，剩下的不送', async () => {
    const ids = ['31', '32', '33', '34'].map((n) => `8a6e0f6c-0000-4000-8000-0000000000${n}`);
    const reqs = ids.map((id, i): ConfirmFactRequest => ({
      key: `stall_fee:${id}`,
      factType: 'stall_fee',
      id,
      version: i + 1,
      method: 'phone',
      evidenceUrl: null,
    }));
    mockFake.resFor = (args) => {
      if (args.p_fact_id === ids[1]) return { data: null, error: { message: '被改過了', code: 'PT409' }, status: 409 };
      if (args.p_fact_id === ids[2]) return { data: null, error: { message: '需要管理員權限', code: 'PT403' }, status: 403 };
      return { data: confirmedRow(args), error: null, status: 200 };
    };
    const out = await confirmFacts(reqs);
    expect(out.map((o) => o.status)).toEqual(['confirmed', 'failed', 'failed', 'not_sent']);
    expect(mockFake.calls.map((c) => (c.args as Record<string, unknown>).p_fact_id)).toEqual(ids.slice(0, 3));
    const forbidden = out[2];
    expect(forbidden.status === 'failed' ? adminErrorInfo(forbidden.error, 'confirm').signOut : false).toBe(true);
  });
});

const UPDATE_VENUE: UpdateVenueRequest = {
  venueId: '8a6e0f6c-0000-4000-8000-000000000011',
  version: 6,
  venue: {
    name: '臺中第五市場',
    venue_kind: 'public_market',
    legal_basis: 'public_market',
    address: null,
    manager_org: '第五市場自治會',
    contact_phone: '04-2222-3333 轉 123',
    website_url: null,
    social_url: 'https://www.facebook.com/market5',
  },
  method: 'official_notice',
  evidenceUrl: 'https://www.taichung.gov.tw/notice',
};

const UPDATED_VENUE = {
  id: UPDATE_VENUE.venueId,
  short_id: 'V7K2Q9',
  version: 7,
  name: '臺中第五市場',
  venue_kind: 'public_market',
  legal_basis: 'public_market',
  address: null,
  manager_org: '第五市場自治會',
  contact_phone: '04-2222-3333 轉 123',
  website_url: null,
  social_url: 'https://www.facebook.com/market5',
  status: 'draft',
  district_code: '66000060',
  district_name: '西區',
  source_id: '8a6e0f6c-0000-4000-8000-000000000012',
  verification_level: 'official_confirmed',
  verified_at: '2026-12-03T04:00:00+00:00',
};

describe('updateVenue（修改基本資料）', () => {
  it('送出場地 id、打開時的版本號、八個欄位（沒有的送 null）、確認方式與公告網址；不帶取消訊號', async () => {
    mockFake.res = { data: UPDATED_VENUE, error: null, status: 200 };
    const r = await updateVenue(UPDATE_VENUE);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_update_venue',
        args: {
          p_venue_id: UPDATE_VENUE.venueId,
          p_version: 6,
          p_venue: UPDATE_VENUE.venue,
          p_method: 'official_notice',
          p_evidence_url: 'https://www.taichung.gov.tw/notice',
        },
        signal: false,
      },
    ]);
    expect(r).toMatchObject({
      version: 7,
      status: 'draft',
      verificationLevel: 'official_confirmed',
      address: null,
      contactPhone: '04-2222-3333 轉 123',
    });
  });

  it('不是官方公告：公告網址明確送 null（參數組合固定，PostgREST 才找得到函式）', async () => {
    mockFake.res = { data: UPDATED_VENUE, error: null, status: 200 };
    await updateVenue({ ...UPDATE_VENUE, method: 'phone', evidenceUrl: null });
    const args = mockFake.calls[0]?.args as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(args, 'p_evidence_url')).toBe(true);
    expect(args.p_evidence_url).toBeNull();
  });

  it('被改過了（PT409）、同區同名（PT409）、已刪除（PT404）→ 保留伺服器的中文說明', async () => {
    for (const [code, status, message] of [
      ['PT409', 409, '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'],
      ['PT409', 409, '同一區已經有同名的場地「臺中第五市場」，請換一個名稱，或確認是不是同一個地方建了兩筆'],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
      ['PT400', 400, '場地名稱要 1 到 100 個字'],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(updateVenue(UPDATE_VENUE)), 'update_venue').message).toBe(message);
    }
  });

  it('雲端資料庫還沒部署這支 RPC（PGRST202）→ 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(updateVenue(UPDATE_VENUE)), 'update_venue').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
  });

  it('網路錯誤 → 說明再按一次若出現「被改過了」可能已改好；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(updateVenue(UPDATE_VENUE)), 'update_venue').message).toBe(
      ADMIN_ERROR_MESSAGES.networkUpdateVenue,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(updateVenue(UPDATE_VENUE)), 'update_venue')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
  });

  it('回傳格式不對 → UpdatedVenueFormatError', async () => {
    mockFake.res = { data: { ...UPDATED_VENUE, version: null }, error: null, status: 200 };
    expect(await caught(updateVenue(UPDATE_VENUE))).toBeInstanceOf(UpdatedVenueFormatError);
  });

  it('回傳沒有 contact_phone（還沒套用 20261204000003 的資料庫）→ UpdatedVenueFormatError，不假裝沒有電話', async () => {
    const old: Record<string, unknown> = { ...UPDATED_VENUE };
    delete old.contact_phone;
    mockFake.res = { data: old, error: null, status: 200 };
    expect(await caught(updateVenue(UPDATE_VENUE))).toBeInstanceOf(UpdatedVenueFormatError);
  });
});

const FIX_TYPO: FixVenueTypoRequest = {
  venueId: UPDATE_VENUE.venueId,
  version: 6,
  venue: { name: '臺中第五市場', address: null, manager_org: '第五市場自治會' },
};

describe('fixVenueTypo（只改錯字）', () => {
  it('只送場地 id、打開時的版本號、三個欄位；不送確認方式與公告網址；不帶取消訊號', async () => {
    mockFake.res = { data: { ...UPDATED_VENUE, verified_at: '2026-06-01T04:00:00+00:00' }, error: null, status: 200 };
    const r = await fixVenueTypo(FIX_TYPO);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_fix_venue_typo',
        args: { p_venue_id: FIX_TYPO.venueId, p_version: 6, p_venue: FIX_TYPO.venue },
        signal: false,
      },
    ]);
    expect(r).toMatchObject({ version: 7, verifiedAt: '2026-06-01T04:00:00+00:00' });
  });

  it('匯入後沒確認過的舊資料：回傳的來源與確認時間是 null 也可以', async () => {
    mockFake.res = {
      data: { ...UPDATED_VENUE, source_id: null, verification_level: 'unverified', verified_at: null },
      error: null,
      status: 200,
    };
    expect(await fixVenueTypo(FIX_TYPO)).toMatchObject({ verificationLevel: 'unverified', verifiedAt: null });
  });

  it('伺服器的中文說明原樣顯示（存不了的欄位、新增或清空、被改過了、同區同名、找不到）', async () => {
    for (const [code, status, message] of [
      ['PT400', 400, '只改錯字只能改名稱、地址、管理單位（不允許的欄位：venue_kind）；類型、合法性、網址改了請選確認方式'],
      ['PT400', 400, '只改錯字不能新增或清空地址；要補上或拿掉地址，請選確認方式（電話、現場或官方公告）'],
      ['PT409', 409, '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'],
      ['PT409', 409, '同一區已經有同名的場地「臺中第五市場」，請換一個名稱，或確認是不是同一個地方建了兩筆'],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(fixVenueTypo(FIX_TYPO)), 'update_venue').message).toBe(message);
    }
  });

  it('雲端資料庫還沒部署（PGRST202）→ 說要部署；網路錯誤 → 同修改基本資料的說明；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(fixVenueTypo(FIX_TYPO)), 'update_venue').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(fixVenueTypo(FIX_TYPO)), 'update_venue').message).toBe(
      ADMIN_ERROR_MESSAGES.networkUpdateVenue,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(fixVenueTypo(FIX_TYPO)), 'update_venue')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
  });

  it('回傳格式不對 → UpdatedVenueFormatError', async () => {
    mockFake.res = { data: { ...UPDATED_VENUE, verified_at: '' }, error: null, status: 200 };
    expect(await caught(fixVenueTypo(FIX_TYPO))).toBeInstanceOf(UpdatedVenueFormatError);
  });
});

const ABOUT: UpdateVenueAboutRequest = {
  venueId: UPDATE_VENUE.venueId,
  version: 6,
  aliases: ['逢甲商圈', '逢甲觀光夜市'],
  description: '新的簡介',
};

const UPDATED_ABOUT = {
  id: UPDATE_VENUE.venueId,
  short_id: 'V7K2Q9',
  version: 7,
  name: '臺中第五市場',
  aliases: ['逢甲商圈', '逢甲觀光夜市'],
  description: '新的簡介',
  status: 'published',
  source_id: '8a6e0f6c-0000-4000-8000-000000000002',
  verification_level: 'official_confirmed',
  verified_at: '2026-06-01T04:00:00+00:00',
};

describe('updateVenueAbout（別名與簡介）', () => {
  it('送出場地 id、打開時的版本號、別名清單與簡介；不送確認方式；不帶取消訊號', async () => {
    mockFake.res = { data: UPDATED_ABOUT, error: null, status: 200 };
    const r = await updateVenueAbout(ABOUT);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_update_venue_about',
        args: { p_venue_id: ABOUT.venueId, p_version: 6, p_aliases: ['逢甲商圈', '逢甲觀光夜市'], p_description: '新的簡介' },
        signal: false,
      },
    ]);
    expect(r).toMatchObject({ version: 7, aliases: ['逢甲商圈', '逢甲觀光夜市'], verifiedAt: '2026-06-01T04:00:00+00:00' });
  });

  it('清空：別名送空的清單、簡介明確送 null（伺服器把少送的參數當錯誤，不會把別名清光）', async () => {
    mockFake.res = { data: { ...UPDATED_ABOUT, aliases: [], description: null }, error: null, status: 200 };
    await updateVenueAbout({ ...ABOUT, aliases: [], description: null });
    const args = mockFake.calls[0]?.args as Record<string, unknown>;
    expect(args.p_aliases).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(args, 'p_description')).toBe(true);
    expect(args.p_description).toBeNull();
  });

  it('伺服器的中文說明原樣顯示（上限、沒有要改的地方、被改過了、找不到）', async () => {
    for (const [code, status, message] of [
      ['PT400', 400, '別名最多 20 個'],
      ['PT400', 400, '別名不能有逗號、頓號、分號或換行（一個別名一行）'],
      ['PT400', 400, '內容和原本一樣，沒有要改的地方'],
      ['PT409', 409, '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(updateVenueAbout(ABOUT)), 'update_venue').message).toBe(message);
    }
  });

  it('雲端資料庫還沒部署（PGRST202）→ 說要部署；網路錯誤 → 同修改基本資料的說明；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(updateVenueAbout(ABOUT)), 'update_venue').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(updateVenueAbout(ABOUT)), 'update_venue').message).toBe(
      ADMIN_ERROR_MESSAGES.networkUpdateVenue,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(updateVenueAbout(ABOUT)), 'update_venue')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
  });

  it('回傳格式不對 → UpdatedVenueAboutFormatError', async () => {
    mockFake.res = { data: { ...UPDATED_ABOUT, aliases: null }, error: null, status: 200 };
    expect(await caught(updateVenueAbout(ABOUT))).toBeInstanceOf(UpdatedVenueAboutFormatError);
  });
});

const DELETE_FACT: DeleteFactRequest = {
  factType: 'stall_fee',
  factId: '8a6e0f6c-0000-4000-8000-0000000000f1',
  version: 4,
  reason: '重複建立',
};

const DELETED_FACT = {
  fact_type: 'stall_fee',
  id: DELETE_FACT.factId,
  venue_id: '8a6e0f6c-0000-4000-8000-000000000001',
  version: 5,
  deleted_at: '2026-12-04T03:00:00.5+00:00',
  deleted_reason: '重複建立',
};

describe('deleteFact（刪除建錯的時段／方案／招商）', () => {
  it('送出資料種類、id、打開時的版本號與原因；不帶取消訊號；回傳轉成畫面用的欄位', async () => {
    mockFake.res = { data: DELETED_FACT, error: null, status: 200 };
    const r = await deleteFact(DELETE_FACT);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_delete_fact',
        args: { p_fact_type: 'stall_fee', p_fact_id: DELETE_FACT.factId, p_version: 4, p_reason: '重複建立' },
        signal: false,
      },
    ]);
    expect(r).toEqual({
      factType: 'stall_fee',
      id: DELETE_FACT.factId,
      venueId: DELETED_FACT.venue_id,
      version: 5,
      deletedAt: DELETED_FACT.deleted_at,
      deletedReason: '重複建立',
    });
  });

  it('伺服器的中文說明原樣顯示（原因、找不到、場地已刪除、被改過了）', async () => {
    for (const [code, status, message] of [
      ['PT400', 400, '請寫刪除原因（例：建到別的場地、重複建立）'],
      ['PT400', 400, '刪除原因最多 200 字'],
      ['PT404', 404, '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）'],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
      ['PT409', 409, '這個攤位費方案在你打開之後被改過了；請重新整理，看過最新內容再決定要不要刪除'],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(deleteFact(DELETE_FACT)), 'delete_fact').message).toBe(message);
    }
  });

  it('雲端資料庫還沒部署（PGRST202）→ 說要部署；網路錯誤 → 說明再按一次會看到什麼；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(deleteFact(DELETE_FACT)), 'delete_fact').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(deleteFact(DELETE_FACT)), 'delete_fact').message).toBe(
      ADMIN_ERROR_MESSAGES.networkDeleteFact,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(deleteFact(DELETE_FACT)), 'delete_fact')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
  });

  it('回傳格式不對 → DeleteFactResultFormatError（不當成刪除成功）', async () => {
    mockFake.res = { data: { ...DELETED_FACT, fact_type: 'venue_core' }, error: null, status: 200 };
    expect(await caught(deleteFact(DELETE_FACT))).toBeInstanceOf(DeleteFactResultFormatError);
    mockFake.res = { data: null, error: null, status: 200 };
    expect(await caught(deleteFact(DELETE_FACT))).toBeInstanceOf(DeleteFactResultFormatError);
  });
});

const ADD_CLOSURE: AddClosureRequest = {
  venueId: '8a6e0f6c-0000-4000-8000-000000000001',
  closure: { first_day: '2027-02-05', last_day: null, reason: 'renovation', note: '屋頂整修' },
  method: 'official_notice',
  evidenceUrl: 'https://www.taichung.gov.tw/notice',
};

const ADDED_CLOSURE = {
  id: '8a6e0f6c-0000-4000-8000-000000000031',
  venue_id: ADD_CLOSURE.venueId,
  first_day: '2027-02-05',
  last_day: null,
  reason: 'renovation',
  note: '屋頂整修',
  source_id: '8a6e0f6c-0000-4000-8000-000000000032',
  created_at: '2026-12-04T03:00:00.5+00:00',
};

describe('addClosure（新增休市）', () => {
  it('送出場地 id、四個鍵都在的休市（last_day: null＝恢復日期未定）、確認方式與網址；不帶取消訊號', async () => {
    mockFake.res = { data: ADDED_CLOSURE, error: null, status: 200 };
    const r = await addClosure(ADD_CLOSURE);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_add_closure',
        args: {
          p_venue_id: ADD_CLOSURE.venueId,
          p_closure: { first_day: '2027-02-05', last_day: null, reason: 'renovation', note: '屋頂整修' },
          p_method: 'official_notice',
          p_evidence_url: 'https://www.taichung.gov.tw/notice',
        },
        signal: false,
      },
    ]);
    // JSON 送出時 last_day 鍵還在（伺服器把少送的 last_day 當錯誤，不當成恢復日期未定）
    expect(JSON.stringify(mockFake.calls[0]?.args)).toContain('"last_day":null');
    expect(r).toEqual({
      id: ADDED_CLOSURE.id,
      venueId: ADD_CLOSURE.venueId,
      firstDay: '2027-02-05',
      lastDay: null,
      reason: 'renovation',
      note: '屋頂整修',
      sourceId: ADDED_CLOSURE.source_id,
      createdAt: ADDED_CLOSURE.created_at,
    });
  });

  it('不是官方公告：p_evidence_url 照樣送（null），參數組合固定', async () => {
    mockFake.res = { data: ADDED_CLOSURE, error: null, status: 200 };
    await addClosure({ ...ADD_CLOSURE, method: 'phone', evidenceUrl: null });
    expect(mockFake.calls[0]?.args).toMatchObject({ p_method: 'phone', p_evidence_url: null });
    expect(Object.keys(mockFake.calls[0]?.args as object)).toEqual([
      'p_venue_id',
      'p_closure',
      'p_method',
      'p_evidence_url',
    ]);
  });

  it('伺服器的中文說明原樣顯示（日期問題、說明太長、找不到場地、重疊）', async () => {
    for (const [code, status, message] of [
      ['PT400', 400, '請填休市第一天'],
      ['PT400', 400, '這段休市已經過了（最後一天是 2026/12/03），不用登錄；請確認年份'],
      ['PT400', 400, '休市第一天（2027/12/05）在一年以後，請確認年份'],
      ['PT400', 400, '休市超過一年：場地長期不開，請用「下架」→「暫停營業」'],
      ['PT400', 400, '公開說明最多 200 字'],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
      [
        'PT409',
        409,
        '和已經登錄的休市重疊：2027/02/05–2027/02/09 春節休市。要改日期，請先在場地管理頁取消那一段再新增',
      ],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(addClosure(ADD_CLOSURE)), 'add_closure').message).toBe(message);
    }
  });

  it('雲端資料庫還沒部署（PGRST202）→ 說要部署；網路錯誤 → 說明再按一次會看到「重疊」；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(addClosure(ADD_CLOSURE)), 'add_closure').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(addClosure(ADD_CLOSURE)), 'add_closure').message).toBe(
      ADMIN_ERROR_MESSAGES.networkAddClosure,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(addClosure(ADD_CLOSURE)), 'add_closure')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
  });

  it('回傳格式不對 → ClosureResultFormatError（不當成新增成功）', async () => {
    mockFake.res = { data: { ...ADDED_CLOSURE, source_id: null }, error: null, status: 200 };
    expect(await caught(addClosure(ADD_CLOSURE))).toBeInstanceOf(ClosureResultFormatError);
    mockFake.res = { data: null, error: null, status: 200 };
    expect(await caught(addClosure(ADD_CLOSURE))).toBeInstanceOf(ClosureResultFormatError);
  });
});

const DELETED_CLOSURE = {
  id: ADDED_CLOSURE.id,
  venue_id: ADD_CLOSURE.venueId,
  first_day: '2027-02-05',
  last_day: '2027-02-09',
  reason: 'lunar_new_year',
  note: null,
};

describe('deleteClosure（取消這段休市）', () => {
  it('只送休市 id（休市建好就不會再改，不帶版本號）；不帶取消訊號；回傳轉成畫面用的欄位', async () => {
    mockFake.res = { data: DELETED_CLOSURE, error: null, status: 200 };
    const r = await deleteClosure(DELETED_CLOSURE.id);
    expect(mockFake.calls).toEqual([
      { fn: 'admin_delete_closure', args: { p_closure_id: DELETED_CLOSURE.id }, signal: false },
    ]);
    expect(r).toEqual({
      id: DELETED_CLOSURE.id,
      venueId: ADD_CLOSURE.venueId,
      firstDay: '2027-02-05',
      lastDay: '2027-02-09',
      reason: 'lunar_new_year',
      note: null,
    });
  });

  it('伺服器的中文說明原樣顯示（已經取消了、找不到場地、已經結束）', async () => {
    for (const [code, status, message] of [
      ['PT404', 404, '找不到這段休市（可能已經取消了）'],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
      ['PT400', 400, '這段休市已經結束了（2026/11/01–2026/12/03），留著當紀錄，不用取消'],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(deleteClosure(DELETED_CLOSURE.id)), 'delete_closure').message).toBe(message);
    }
  });

  it('網路錯誤 → 說明再按一次會看到「可能已經取消了」；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(deleteClosure(DELETED_CLOSURE.id)), 'delete_closure').message).toBe(
      ADMIN_ERROR_MESSAGES.networkDeleteClosure,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(deleteClosure(DELETED_CLOSURE.id)), 'delete_closure')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
  });

  it('回傳格式不對 → ClosureResultFormatError（不當成取消成功）', async () => {
    mockFake.res = { data: { ...DELETED_CLOSURE, reason: 'unknown' }, error: null, status: 200 };
    expect(await caught(deleteClosure(DELETED_CLOSURE.id))).toBeInstanceOf(ClosureResultFormatError);
  });
});

const PUBLISH: SetVenueStatusRequest = { venueId: UPDATE_VENUE.venueId, version: 7, status: 'published' };

describe('setVenueStatus（發佈／改回草稿）', () => {
  it('送出場地 id、版本號、狀態；不帶取消訊號；回傳新的版本號', async () => {
    mockFake.res = {
      data: { id: PUBLISH.venueId, short_id: 'V7K2Q9', name: '臺中第五市場', version: 8, status: 'published' },
      error: null,
      status: 200,
    };
    const r = await setVenueStatus(PUBLISH);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_set_venue_status',
        args: { p_venue_id: PUBLISH.venueId, p_version: 7, p_status: 'published' },
        signal: false,
      },
    ]);
    expect(r).toEqual({ id: PUBLISH.venueId, shortId: 'V7K2Q9', name: '臺中第五市場', version: 8, status: 'published' });
  });

  it('伺服器擋下的理由（位置還沒確認、上層沒公開、還有公開的下層）→ 保留中文說明', async () => {
    for (const message of [
      '這個場地的位置是估計的，還沒確認，不能發佈；請先用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」',
      '這個場地屬於「臺中第五市場」（代碼 V7K2Q9），那個場地還沒公開；請先發佈它（已刪除的話請找 Claude）',
      '還有公開的場地「第五市場夜市」（代碼 V7K2R0）屬於這個場地；請先把它改回草稿',
    ]) {
      mockFake.res = { data: null, error: { message, code: 'PT409' }, status: 409 };
      expect(adminErrorInfo(await caught(setVenueStatus(PUBLISH)), 'set_venue_status').message).toBe(message);
    }
  });

  it('網路錯誤 → 說明可能已經改好、下拉重新整理；還沒部署 → 說要部署', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(setVenueStatus({ ...PUBLISH, status: 'draft' })), 'set_venue_status').message).toBe(
      ADMIN_ERROR_MESSAGES.networkSetVenueStatus,
    );
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(setVenueStatus(PUBLISH)), 'set_venue_status').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
  });

  it('回傳格式不對（狀態不是草稿或已發佈）→ VenueStatusFormatError', async () => {
    mockFake.res = {
      data: { id: PUBLISH.venueId, short_id: 'V7K2Q9', name: '臺中第五市場', version: 8, status: 'merged' },
      error: null,
      status: 200,
    };
    expect(await caught(setVenueStatus(PUBLISH))).toBeInstanceOf(VenueStatusFormatError);
  });
});

const BULK: PublishItemRequest[] = [
  { id: '8a6e0f6c-0000-4000-8000-000000000011', version: 2 },
  { id: '8a6e0f6c-0000-4000-8000-000000000012', version: 5 },
];

describe('publishVenues（一次發佈草稿）', () => {
  it('一次請求送出全部的 id 與版本號（照順序、不帶多的欄位、不帶取消訊號）；各自的結果照順序回來', async () => {
    mockFake.res = {
      data: {
        published: 1,
        failed: 1,
        results: [
          { id: BULK[0]!.id, short_id: 'k7m2q9xa', name: '臺中測試市場', version: 3, status: 'published', ok: true },
          { id: BULK[1]!.id, ok: false, code: 'PT409', message: '這個場地的位置是估計的，還沒確認，不能發佈；請先用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」' },
        ],
      },
      error: null,
      status: 200,
    };
    const r = await publishVenues(BULK.map((b) => ({ ...b, name: '多的欄位' })));
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_publish_venues',
        args: { p_items: [{ id: BULK[0]!.id, version: 2 }, { id: BULK[1]!.id, version: 5 }] },
        signal: false,
      },
    ]);
    expect(r.published).toBe(1);
    expect(r.results[1]).toEqual({
      id: BULK[1]!.id,
      ok: false,
      code: 'PT409',
      message: '這個場地的位置是估計的，還沒確認，不能發佈；請先用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」',
    });
  });

  it('整批的錯誤：超過上限顯示伺服器的中文、沒權限要重新登入、網路斷線說不確定、還沒部署說要部署', async () => {
    const tooMany = '一次最多發佈 50 個場地（這次選了 51 個）';
    mockFake.res = { data: null, error: { message: tooMany, code: 'PT400' }, status: 400 };
    expect(bulkPublishErrorInfo(await caught(publishVenues(BULK))).message).toBe(tooMany);
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(bulkPublishErrorInfo(await caught(publishVenues(BULK))).signOut).toBe(true);
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(bulkPublishErrorInfo(await caught(publishVenues(BULK))).message).toBe(ADMIN_ERROR_MESSAGES.networkPublishVenues);
    mockFake.res = { data: null, error: { message: 'AbortError: signal is aborted without reason', code: '' }, status: 0 };
    expect(bulkPublishErrorInfo(await caught(publishVenues(BULK))).message).toBe(ADMIN_ERROR_MESSAGES.networkPublishVenues);
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(bulkPublishErrorInfo(await caught(publishVenues(BULK))).message).toBe(ADMIN_ERROR_MESSAGES.notDeployed);
  });

  it('回傳少了一個 → BulkPublishFormatError（伺服器可能已經做了：畫面說不確定、請重新整理）', async () => {
    mockFake.res = {
      data: {
        published: 1,
        failed: 0,
        results: [{ id: BULK[0]!.id, short_id: 'k7m2q9xa', name: '臺中測試市場', version: 3, status: 'published', ok: true }],
      },
      error: null,
      status: 200,
    };
    expect(await caught(publishVenues(BULK))).toBeInstanceOf(BulkPublishFormatError);
  });
});

const MOVE: UpdateVenueLocationRequest = {
  venueId: '8a6e0f6c-0000-4000-8000-000000000001',
  version: 7,
  lng: 120.684512,
  lat: 24.144678,
  locationMethod: 'pin',
  mode: 'verified',
  method: 'onsite',
  evidenceUrl: null,
};

const MOVED = {
  id: MOVE.venueId,
  short_id: 'V7K2Q9',
  name: '臺中第五市場',
  version: 8,
  lng: 120.684512,
  lat: 24.144678,
  location_method: 'pin',
  previous_lng: 120.6836,
  previous_lat: 24.1441,
  district_code: '66000010',
  district_name: '中區',
  previous_district_code: '66000020',
  previous_district_name: '東區',
  district_source: 'auto',
  needs_review: false,
  source_id: '8a6e0f6c-0000-4000-8000-000000000002',
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T02:00:00+00:00',
};

describe('updateVenueLocation（改位置）', () => {
  it('送出場地 id、版本號、座標、定位方式、修改方式、確認方式與公告網址；不帶取消訊號；回傳原本的座標與行政區', async () => {
    mockFake.res = { data: MOVED, error: null, status: 200 };
    const r = await updateVenueLocation(MOVE);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_update_venue_location',
        args: {
          p_venue_id: MOVE.venueId,
          p_version: 7,
          p_lng: 120.684512,
          p_lat: 24.144678,
          p_location_method: 'pin',
          p_mode: 'verified',
          p_method: 'onsite',
          p_evidence_url: null,
        },
        signal: false,
      },
    ]);
    expect(r).toEqual({
      id: MOVE.venueId,
      shortId: 'V7K2Q9',
      name: '臺中第五市場',
      version: 8,
      lng: 120.684512,
      lat: 24.144678,
      locationMethod: 'pin',
      previousLng: 120.6836,
      previousLat: 24.1441,
      districtCode: '66000010',
      districtName: '中區',
      previousDistrictCode: '66000020',
      previousDistrictName: '東區',
      districtSource: 'auto',
      needsReview: false,
      verificationLevel: 'staff_verified',
      verifiedAt: '2026-12-03T02:00:00+00:00',
    });
  });

  it('只修正標記：確認方式與公告網址明確送 null（參數組合固定，PostgREST 才找得到函式）', async () => {
    mockFake.res = { data: { ...MOVED, verified_at: null, verification_level: 'unverified' }, error: null, status: 200 };
    const r = await updateVenueLocation({ ...MOVE, mode: 'fix', method: null, evidenceUrl: null, locationMethod: 'gps' });
    const args = mockFake.calls[0]?.args as Record<string, unknown>;
    expect(Object.keys(args).sort()).toEqual(
      ['p_evidence_url', 'p_lat', 'p_lng', 'p_location_method', 'p_method', 'p_mode', 'p_venue_id', 'p_version'].sort(),
    );
    expect(args).toMatchObject({ p_mode: 'fix', p_method: null, p_evidence_url: null, p_location_method: 'gps' });
    expect(r.verifiedAt).toBeNull();
  });

  it('伺服器擋下的理由（不在臺灣、位置一樣、被改過了、同區同名、找不到）→ 保留中文說明', async () => {
    for (const [code, status, message] of [
      ['PT400', 400, '座標不在臺灣範圍內，請重新選擇位置'],
      ['PT400', 400, '位置和原本一樣，沒有要改的地方'],
      ['PT409', 409, '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'],
      [
        'PT409',
        409,
        '新位置所在的行政區已經有同名的場地「臺中第五市場」，請確認是不是重複建立（重複的話請刪除其中一個）',
      ],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(updateVenueLocation(MOVE)), 'update_location').message).toBe(message);
    }
  });

  it('網路錯誤 → 說明再按一次若出現「被改過了」可能已改好；還沒部署 → 說要部署；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(updateVenueLocation(MOVE)), 'update_location').message).toBe(
      ADMIN_ERROR_MESSAGES.networkUpdateLocation,
    );
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(updateVenueLocation(MOVE)), 'update_location').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(updateVenueLocation(MOVE)), 'update_location').signOut).toBe(true);
  });

  it('回傳格式不對（少了原本的座標）→ VenueLocationFormatError', async () => {
    const { previous_lng: _omit, ...broken } = MOVED;
    mockFake.res = { data: broken, error: null, status: 200 };
    expect(await caught(updateVenueLocation(MOVE))).toBeInstanceOf(VenueLocationFormatError);
  });
});

const ACCEPT: AcceptVenueLocationRequest = { venueId: MOVE.venueId, version: 8 };

describe('acceptVenueLocation（位置沒錯）', () => {
  it('只送場地 id 與版本號；不帶取消訊號；回傳新的版本號與不用再確認', async () => {
    mockFake.res = {
      data: {
        id: ACCEPT.venueId,
        short_id: 'V7K2Q9',
        name: '臺中第五市場',
        version: 9,
        lng: 120.4,
        lat: 24.28,
        district_code: '66000140',
        district_name: '梧棲區',
        district_source: 'nearest',
        needs_review: false,
      },
      error: null,
      status: 200,
    };
    const r = await acceptVenueLocation(ACCEPT);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_accept_venue_location',
        args: { p_venue_id: ACCEPT.venueId, p_version: 8 },
        signal: false,
      },
    ]);
    expect(r).toEqual({
      id: ACCEPT.venueId,
      shortId: 'V7K2Q9',
      name: '臺中第五市場',
      version: 9,
      lng: 120.4,
      lat: 24.28,
      districtCode: '66000140',
      districtName: '梧棲區',
      districtSource: 'nearest',
      needsReview: false,
    });
  });

  it('已經確認過、被改過了（PT409）→ 保留中文說明；網路錯誤 → 說明剛才可能已確認好', async () => {
    for (const message of [
      '這個場地的位置不用確認了',
      '這個場地在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再處理',
    ]) {
      mockFake.res = { data: null, error: { message, code: 'PT409' }, status: 409 };
      expect(adminErrorInfo(await caught(acceptVenueLocation(ACCEPT)), 'accept_location').message).toBe(message);
    }
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(acceptVenueLocation(ACCEPT)), 'accept_location').message).toBe(
      ADMIN_ERROR_MESSAGES.networkAcceptLocation,
    );
  });

  it('回傳格式不對 → VenueLocationFormatError', async () => {
    mockFake.res = { data: { id: ACCEPT.venueId }, error: null, status: 200 };
    expect(await caught(acceptVenueLocation(ACCEPT))).toBeInstanceOf(VenueLocationFormatError);
  });
});

const DISTRICT_OPTIONS = {
  id: MOVE.venueId,
  short_id: 'V7K2Q9',
  name: '臺中第五市場',
  version: 8,
  lng: 120.6882,
  lat: 24.1376,
  district_code: '66000020',
  district_name: '東區',
  county_name: '臺中市',
  district_source: 'auto',
  needs_review: false,
  location_estimated: false,
  radius_m: 2000,
  candidates: [
    { code: '66000020', name: '東區', county_code: '66000', county_name: '臺中市', covers: true, distance_m: 0 },
    { code: '66000010', name: '中區', county_code: '66000', county_name: '臺中市', covers: false, distance_m: 270 },
  ],
  auto: { code: '66000020', name: '東區', county_name: '臺中市', kind: 'covers' },
};

describe('getVenueDistrictOptions（改行政區：可以選的區）', () => {
  it('只送場地 id；帶取消訊號（讀取可以中斷）；回傳目前的區、可指定範圍、候選區與自動判定的結果', async () => {
    mockFake.res = { data: DISTRICT_OPTIONS, error: null, status: 200 };
    const r = await getVenueDistrictOptions(MOVE.venueId, new AbortController().signal);
    expect(mockFake.calls).toEqual([
      { fn: 'admin_venue_district_options', args: { p_venue_id: MOVE.venueId }, signal: true },
    ]);
    expect(r).toEqual({
      id: MOVE.venueId,
      shortId: 'V7K2Q9',
      name: '臺中第五市場',
      version: 8,
      lng: 120.6882,
      lat: 24.1376,
      districtCode: '66000020',
      districtName: '東區',
      countyName: '臺中市',
      districtSource: 'auto',
      needsReview: false,
      locationEstimated: false,
      radiusM: 2000,
      candidates: [
        { code: '66000020', name: '東區', countyCode: '66000', countyName: '臺中市', covers: true, distanceM: 0 },
        { code: '66000010', name: '中區', countyCode: '66000', countyName: '臺中市', covers: false, distanceM: 270 },
      ],
      auto: { code: '66000020', name: '東區', countyName: '臺中市', kind: 'covers' },
    });
  });

  it('沒給取消訊號就不掛（佇列照常排隊）', async () => {
    mockFake.res = { data: DISTRICT_OPTIONS, error: null, status: 200 };
    await getVenueDistrictOptions(MOVE.venueId);
    expect(mockFake.calls[0]?.signal).toBe(false);
  });

  it('找不到場地（PT404）→ 保留中文說明；還沒部署 → 說要部署；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: '找不到這個場地（可能已經刪除或合併）', code: 'PT404' }, status: 404 };
    const notFound = await caught(getVenueDistrictOptions(MOVE.venueId));
    expect(notFound).toBeInstanceOf(AdminApiError);
    expect(adminErrorInfo(notFound, 'load').message).toBe('找不到這個場地（可能已經刪除或合併）');
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(getVenueDistrictOptions(MOVE.venueId)), 'load').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(getVenueDistrictOptions(MOVE.venueId)), 'load').signOut).toBe(true);
  });

  it('回傳格式不對（候選區少了縣市代碼、自動判定的種類不認得）→ VenueDistrictFormatError', async () => {
    const { county_code: _omit, ...brokenCandidate } = DISTRICT_OPTIONS.candidates[1]!;
    for (const data of [
      { ...DISTRICT_OPTIONS, candidates: [DISTRICT_OPTIONS.candidates[0], brokenCandidate] },
      { ...DISTRICT_OPTIONS, auto: { ...DISTRICT_OPTIONS.auto, kind: 'guess' } },
      null,
    ]) {
      mockFake.res = { data, error: null, status: 200 };
      expect(await caught(getVenueDistrictOptions(MOVE.venueId))).toBeInstanceOf(VenueDistrictFormatError);
    }
  });
});

describe('getVenueLocationInfo（場地的定位方式：是不是估計的位置）', () => {
  it('只讀定位方式與誤差兩欄、用場地 id 篩、帶取消訊號（明列欄位，不用 select *）', async () => {
    mockFake.res = { data: { location_method: 'geocode', location_accuracy_m: 300 }, error: null, status: 200 };
    const r = await getVenueLocationInfo(MOVE.venueId, new AbortController().signal);
    expect(mockFake.calls).toEqual([
      {
        fn: 'from:venues',
        args: { columns: 'location_method, location_accuracy_m', eq: ['id', MOVE.venueId] },
        signal: true,
      },
    ]);
    expect(r).toEqual({ method: 'geocode', accuracyM: 300 });
  });

  it('沒給取消訊號就不掛；讀不到（刪除了、RLS 看不到）是 null', async () => {
    mockFake.res = { data: null, error: null, status: 200 };
    expect(await getVenueLocationInfo(MOVE.venueId)).toBeNull();
    expect(mockFake.calls[0]?.signal).toBe(false);
  });

  it('權限錯誤 → 請重新登入；格式不對 → VenueLocationFormatError', async () => {
    mockFake.res = { data: null, error: { message: 'permission denied for table venues', code: '42501' }, status: 403 };
    expect(adminErrorInfo(await caught(getVenueLocationInfo(MOVE.venueId)), 'load').signOut).toBe(true);
    mockFake.res = { data: { location_method: 'guess', location_accuracy_m: null }, error: null, status: 200 };
    expect(await caught(getVenueLocationInfo(MOVE.venueId))).toBeInstanceOf(VenueLocationFormatError);
  });

  it('沒有設定 Supabase：丟錯（不回假資料）', async () => {
    mockConfigured = false;
    expect(await caught(getVenueLocationInfo(MOVE.venueId))).toBeInstanceOf(Error);
  });
});

const SET_DISTRICT: SetVenueDistrictRequest = { venueId: MOVE.venueId, version: 8, districtCode: '66000010' };

const DISTRICT_SET = {
  id: MOVE.venueId,
  short_id: 'V7K2Q9',
  name: '臺中第五市場',
  version: 9,
  district_code: '66000010',
  district_name: '中區',
  county_name: '臺中市',
  previous_district_code: '66000020',
  previous_district_name: '東區',
  previous_county_name: '臺中市',
  previous_district_source: 'auto',
  district_source: 'manual',
  needs_review: false,
};

describe('setVenueDistrict（改行政區）', () => {
  it('送出場地 id、版本號與要改成的區；不帶取消訊號；回傳改好之後的區與原本的區', async () => {
    mockFake.res = { data: DISTRICT_SET, error: null, status: 200 };
    const r = await setVenueDistrict(SET_DISTRICT);
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_set_venue_district',
        args: { p_venue_id: MOVE.venueId, p_version: 8, p_district_code: '66000010' },
        signal: false,
      },
    ]);
    expect(r).toEqual({
      id: MOVE.venueId,
      shortId: 'V7K2Q9',
      name: '臺中第五市場',
      version: 9,
      districtCode: '66000010',
      districtName: '中區',
      countyName: '臺中市',
      previousDistrictCode: '66000020',
      previousDistrictName: '東區',
      previousCountyName: '臺中市',
      previousDistrictSource: 'auto',
      districtSource: 'manual',
      needsReview: false,
    });
  });

  it('改回依位置自動判定：區的代碼明確送 null（參數組合固定，PostgREST 才找得到函式）', async () => {
    mockFake.res = {
      data: { ...DISTRICT_SET, previous_district_source: 'manual', district_source: 'nearest', needs_review: true },
      error: null,
      status: 200,
    };
    const r = await setVenueDistrict({ ...SET_DISTRICT, districtCode: null });
    const args = mockFake.calls[0]?.args as Record<string, unknown>;
    expect(Object.keys(args).sort()).toEqual(['p_district_code', 'p_venue_id', 'p_version']);
    expect(args.p_district_code).toBeNull();
    expect(r).toMatchObject({ districtSource: 'nearest', needsReview: true, previousDistrictSource: 'manual' });
  });

  it('伺服器擋下的理由（超過 2 公里、目前的區、判定不出來、同區同名、被改過了、找不到）→ 保留中文說明', async () => {
    for (const [code, status, message] of [
      ['PT400', 400, '「臺中市西屯區」離場地的位置超過 2 公里，不能指定；場地的位置不對的話，請先「改位置」'],
      ['PT400', 400, '行政區已經是「臺中市東區」（系統歸到最近的區）；位置和行政區都沒錯的話，請按「位置沒錯」'],
      ['PT400', 400, '場地的位置在行政區界外超過 500 公尺，不能依位置自動判定；請先「改位置」'],
      ['PT409', 409, '「臺中市中區」已經有同名的場地「臺中第五市場」，請確認是不是重複建立（重複的話請刪除其中一個）'],
      ['PT409', 409, '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改'],
      ['PT404', 404, '找不到這個場地（可能已經刪除或合併）'],
    ] as const) {
      mockFake.res = { data: null, error: { message, code }, status };
      expect(adminErrorInfo(await caught(setVenueDistrict(SET_DISTRICT)), 'set_district').message).toBe(message);
    }
  });

  it('網路錯誤 → 說明再按一次若出現「被改過了」可能已改好；還沒部署 → 說要部署；權限錯誤 → 請重新登入', async () => {
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(adminErrorInfo(await caught(setVenueDistrict(SET_DISTRICT)), 'set_district').message).toBe(
      ADMIN_ERROR_MESSAGES.networkSetDistrict,
    );
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(adminErrorInfo(await caught(setVenueDistrict(SET_DISTRICT)), 'set_district').message).toBe(
      ADMIN_ERROR_MESSAGES.notDeployed,
    );
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    expect(adminErrorInfo(await caught(setVenueDistrict(SET_DISTRICT)), 'set_district').signOut).toBe(true);
  });

  it('回傳格式不對（少了原本的區、來源不認得）→ VenueDistrictFormatError', async () => {
    const { previous_district_code: _omit, ...broken } = DISTRICT_SET;
    for (const data of [broken, { ...DISTRICT_SET, district_source: 'guess' }]) {
      mockFake.res = { data, error: null, status: 200 };
      expect(await caught(setVenueDistrict(SET_DISTRICT))).toBeInstanceOf(VenueDistrictFormatError);
    }
  });
});

describe('CSV 匯入', () => {
  const BATCH_ID = '8a6e0f6c-0000-4000-8000-0000000000b1';
  const SOURCE_ID = '8a6e0f6c-0000-4000-8000-0000000000c1';
  const pgErr = (code: string, message: string, status = 400): Res => ({ data: null, error: { message, code }, status });
  const netErr: Res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
  const SUMMARY = {
    id: BATCH_ID,
    entity_type: 'venues',
    file_name: '公有市場.csv',
    status: 'applying',
    source_title: '公有零售市場一覽表',
    total_rows: 300,
    applied_rows: 150,
    skipped_rows: 0,
    error_rows: 10,
    pending_rows: 140,
    created_at: '2026-12-03T13:38:00+00:00',
    updated_at: '2026-12-03T13:39:00+00:00',
  };

  it('開始匯入：送出資料種類、檔名與資料來源；不帶取消訊號；回傳批次 id', async () => {
    mockFake.res = {
      data: { batch_id: BATCH_ID, source_id: SOURCE_ID, file_name: '公有市場.csv', status: 'uploaded' },
      error: null,
      status: 200,
    };
    const source = { kind: 'gov_open_data' as const, title: '公有零售市場一覽表', publisher: '臺中市政府', url: 'https://data.gov.tw/dataset/1' };
    const r = await startImport({ entityType: 'venues', fileName: '公有市場.csv', source });
    expect(r).toEqual({ batchId: BATCH_ID, sourceId: SOURCE_ID, fileName: '公有市場.csv' });
    expect(mockFake.calls).toEqual([
      {
        fn: 'admin_start_import',
        args: { p_entity_type: 'venues', p_file_name: '公有市場.csv', p_source: source },
        signal: false,
      },
    ]);
  });

  it('開始匯入：網路錯誤 → 說明可能已經建好空的匯入、到「最近的匯入」放棄；伺服器的中文說明照原樣；還沒部署 → 說要部署', async () => {
    const source = { kind: 'other' as const, title: '自己整理', publisher: null, url: null };
    mockFake.res = netErr;
    const e1 = await caught(startImport({ entityType: 'venues', fileName: null, source }));
    expect(adminErrorInfo(e1, 'start_import').message).toBe(ADMIN_ERROR_MESSAGES.networkStartImport);
    mockFake.res = pgErr('PT400', '政府開放資料要填發布機關');
    const e2 = await caught(startImport({ entityType: 'venues', fileName: null, source }));
    expect(adminErrorInfo(e2, 'start_import').message).toBe('政府開放資料要填發布機關');
    mockFake.res = pgErr('PGRST202', 'Could not find the function', 404);
    const e3 = await caught(startImport({ entityType: 'venues', fileName: null, source }));
    expect(adminErrorInfo(e3, 'start_import').message).toBe(ADMIN_ERROR_MESSAGES.notDeployed);
    mockFake.res = { data: { batch_id: 'x' }, error: null, status: 200 };
    expect(await caught(startImport({ entityType: 'venues', fileName: null, source }))).toBeInstanceOf(ImportFormatError);
  });

  it('上傳一批：送出批次 id 與資料列（照原樣）；回傳的列數要對得上', async () => {
    const rows = [
      { row_no: 2, raw: { name: '第二市場', lng: 120.6844, lat: 24.1477 } },
      { row_no: 3, raw: { name: '舊市場' }, source_crs: 3826, raw_x: 217000, raw_y: 2672000 },
    ];
    mockFake.res = { data: 2, error: null, status: 200 };
    await expect(importRows(BATCH_ID, rows)).resolves.toBeUndefined();
    expect(mockFake.calls).toEqual([{ fn: 'admin_import_rows', args: { p_batch_id: BATCH_ID, p_rows: rows }, signal: false }]);
    mockFake.res = { data: 1, error: null, status: 200 };
    expect(await caught(importRows(BATCH_ID, rows))).toBeInstanceOf(ImportFormatError);
  });

  it('上傳一批：「列號重複」（23505）＝這一批其實已經上傳了；網路錯誤 → 按「繼續匯入」', async () => {
    mockFake.res = pgErr('23505', '列號重複（row_no 已存在於此批次）：…', 409);
    const e1 = await caught(importRows(BATCH_ID, [{ row_no: 2 }]));
    expect(isAlreadyUploadedError(e1)).toBe(true);
    mockFake.res = netErr;
    const e2 = await caught(importRows(BATCH_ID, [{ row_no: 2 }]));
    expect(isAlreadyUploadedError(e2)).toBe(false);
    expect(adminErrorInfo(e2, 'import').message).toBe(ADMIN_ERROR_MESSAGES.networkImport);
  });

  it(`套用：每次最多 ${IMPORT_APPLY_ROWS} 列；不帶取消訊號；已經結束（PT409）可以辨認`, async () => {
    mockFake.res = {
      data: { processed: 200, applied: 195, errors: 5, remaining: 100, batch_status: 'applying' },
      error: null,
      status: 200,
    };
    expect(await applyImportBatch(BATCH_ID)).toEqual({
      processed: 200,
      applied: 195,
      errors: 5,
      remaining: 100,
      batchStatus: 'applying',
    });
    expect(mockFake.calls).toEqual([
      { fn: 'admin_apply_import_batch', args: { p_batch_id: BATCH_ID, p_max_rows: IMPORT_APPLY_ROWS }, signal: false },
    ]);
    mockFake.res = pgErr('PT409', '批次狀態為 applied，不能再套用', 409);
    const e = await caught(applyImportBatch(BATCH_ID));
    expect(isAlreadyFinishedError(e)).toBe(true);
    expect(e).toBeInstanceOf(AdminApiError);
    mockFake.res = { data: { processed: 1 }, error: null, status: 200 };
    expect(await caught(applyImportBatch(BATCH_ID))).toBeInstanceOf(ImportFormatError);
  });

  it(`套用的列數：攤位費一次 50 個方案；超出範圍的夾回 1–${IMPORT_APPLY_ROWS}（伺服器也會夾，這裡先擋）`, async () => {
    mockFake.res = {
      data: { processed: 1, applied: 1, errors: 0, remaining: 0, batch_status: 'applied' },
      error: null,
      status: 200,
    };
    for (const n of [50, 500, 0, -3, 12.9]) await applyImportBatch(BATCH_ID, n);
    expect(mockFake.calls.map((c) => (c.args as { p_max_rows: number }).p_max_rows)).toEqual([50, IMPORT_APPLY_ROWS, 1, 1, 12]);
  });

  it(`匯入結果：帶取消訊號；錯誤列最多 ${IMPORT_ERROR_LIMIT} 筆`, async () => {
    mockFake.res = {
      data: {
        id: BATCH_ID,
        entity_type: 'venues',
        file_name: null,
        source_id: SOURCE_ID,
        status: 'applied',
        total_rows: 3,
        applied_rows: 2,
        error_rows: 1,
        pending_rows: 0,
        created_at: '2026-12-03T13:38:00+00:00',
        updated_at: '2026-12-03T13:39:00+00:00',
        errors: [{ row_no: 4, action: 'insert', match_venue_id: null, error: '名稱不能空白' }],
      },
      error: null,
      status: 200,
    };
    const r = await getImportBatch(BATCH_ID, new AbortController().signal);
    expect(r).toMatchObject({ status: 'applied', appliedRows: 2, errors: [{ rowNo: 4, matchVenueId: null, error: '名稱不能空白' }] });
    expect(mockFake.calls).toEqual([
      { fn: 'admin_get_import_batch', args: { p_batch_id: BATCH_ID, p_error_limit: IMPORT_ERROR_LIMIT }, signal: true },
    ]);
    mockFake.res = pgErr('PT404', `找不到匯入批次 ${BATCH_ID}`, 404);
    const e = await caught(getImportBatch(BATCH_ID));
    expect(adminErrorInfo(e, 'load').message).toBe(`找不到匯入批次 ${BATCH_ID}`);
  });

  it(`最近的匯入：帶取消訊號；最多 ${IMPORT_HISTORY_LIMIT} 筆`, async () => {
    mockFake.res = { data: [SUMMARY], error: null, status: 200 };
    const r = await listImportBatches(new AbortController().signal);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: BATCH_ID, status: 'applying', pendingRows: 140, sourceTitle: '公有零售市場一覽表' });
    expect(mockFake.calls).toEqual([
      { fn: 'admin_list_import_batches', args: { p_limit: IMPORT_HISTORY_LIMIT }, signal: true },
    ]);
    mockFake.res = { data: [{ ...SUMMARY, status: 'done' }], error: null, status: 200 };
    expect(await caught(listImportBatches())).toBeInstanceOf(ImportFormatError);
  });

  it('放棄匯入：只送批次 id；不帶取消訊號；找不到或已經結束 → 照伺服器的說明；網路錯誤 → 說明可能已經放棄了', async () => {
    mockFake.res = {
      data: { batch_id: BATCH_ID, result: 'stopped', skipped_rows: 140, batch_status: 'applied' },
      error: null,
      status: 200,
    };
    expect(await cancelImportBatch(BATCH_ID)).toEqual({
      batchId: BATCH_ID,
      result: 'stopped',
      skippedRows: 140,
      batchStatus: 'applied',
    });
    expect(mockFake.calls).toEqual([{ fn: 'admin_cancel_import_batch', args: { p_batch_id: BATCH_ID }, signal: false }]);
    for (const [code, msg, status] of [
      ['PT404', '找不到這個匯入（可能已經放棄了）', 404],
      ['PT409', '這個匯入已經結束了，不能放棄', 409],
    ] as const) {
      mockFake.res = pgErr(code, msg, status);
      expect(adminErrorInfo(await caught(cancelImportBatch(BATCH_ID)), 'cancel_import').message).toBe(msg);
    }
    mockFake.res = netErr;
    expect(adminErrorInfo(await caught(cancelImportBatch(BATCH_ID)), 'cancel_import').message).toBe(
      ADMIN_ERROR_MESSAGES.networkCancelImport,
    );
    mockFake.res = pgErr('PT403', '需要管理員權限', 403);
    expect(adminErrorInfo(await caught(cancelImportBatch(BATCH_ID)), 'cancel_import').signOut).toBe(true);
  });
});

describe('CSV 匯出（fetchExportPage）', () => {
  const VENUE_ROW = {
    short_id: 'k7m2q9xa',
    name: '臺中測試市場',
    venue_kind: 'public_market',
    legal_basis: 'public_market',
    address: null,
    manager_org: null,
    contact_phone: null,
    lng: 120.69786,
    lat: 24.13716,
    aliases: [],
    website_url: null,
    social_url: null,
    county_name: '臺中市',
    district_name: '東區',
    status: 'draft',
    verification_level: 'unverified',
    verified_on: null,
    source_title: null,
    source_url: null,
  };

  it('五種資料各叫自己的函式；第一頁 p_after 是 null，之後帶上一頁的 next；每頁筆數不超過伺服器上限；帶取消訊號', async () => {
    mockFake.res = { data: { rows: [VENUE_ROW], next: '66000020:k7m2q9xa', total: 2 }, error: null, status: 200 };
    const first = await fetchExportPage('venues', null, new AbortController().signal);
    expect(first).toMatchObject({ kind: 'venues', total: 2, next: '66000020:k7m2q9xa' });
    expect(first.rows[0]).toMatchObject({ shortId: 'k7m2q9xa', status: 'draft' });

    mockFake.res = { data: { rows: [], next: null, total: 0 }, error: null, status: 200 };
    await fetchExportPage('sessions', '66000020:k7m2q9xa:17:00:03:id');
    await fetchExportPage('fees', null);
    await fetchExportPage('overview', '09:66000020:臺中測試市場:k7m2q9xa');
    await fetchExportPage('counties', null);
    expect(mockFake.calls).toEqual([
      { fn: 'admin_export_venues', args: { p_after: null, p_limit: 500 }, signal: true },
      { fn: 'admin_export_sessions', args: { p_after: '66000020:k7m2q9xa:17:00:03:id', p_limit: 500 }, signal: false },
      { fn: 'admin_export_fee_plans', args: { p_after: null, p_limit: 200 }, signal: false },
      { fn: 'admin_export_overview', args: { p_after: '09:66000020:臺中測試市場:k7m2q9xa', p_limit: 500 }, signal: false },
      { fn: 'admin_export_county_summary', args: { p_after: null, p_limit: 500 }, signal: false },
    ]);
  });

  it('總表、縣市摘要：回傳轉成 App 的格式（伺服器的欄名不會直接進 CSV）', async () => {
    mockFake.res = {
      data: {
        rows: [
          {
            ...VENUE_ROW,
            location_estimated: true,
            sessions: [],
            stall_total: null,
            fee_plans: 0,
            open_recruitments: 0,
            source_publisher: null,
          },
        ],
        next: null,
        total: 1,
      },
      error: null,
      status: 200,
    };
    const overview = await fetchExportPage('overview', null);
    expect(overview).toMatchObject({ kind: 'overview', total: 1, next: null });
    expect(overview.rows[0]).toMatchObject({ shortId: 'k7m2q9xa', locationEstimated: true, stallTotal: null });

    mockFake.res = {
      data: {
        rows: [
          {
            county_code: '66000',
            county_name: '臺中市',
            total: 1,
            published: 0,
            draft: 1,
            temporarily_closed: 0,
            permanently_closed: 0,
            location_estimated: 1,
            kinds: {
              public_market: 1,
              private_market: 0,
              night_market: 0,
              shopping_district: 0,
              fair_ground: 0,
              temple: 0,
              tourist_spot: 0,
              event_ground: 0,
              other: 0,
            },
            night_market_any: 0,
            with_sessions: 0,
            with_stall_list: 0,
            with_fees: 0,
            recruiting: 0,
            legal_unknown: 0,
            districts_with_venues: 1,
            district_count: 29,
          },
        ],
        next: null,
        total: 22,
      },
      error: null,
      status: 200,
    };
    const counties = await fetchExportPage('counties', null);
    expect(counties).toMatchObject({ kind: 'counties', total: 22 });
    expect(counties.rows[0]).toMatchObject({ countyName: '臺中市', draft: 1, districtCount: 29 });
  });

  it('沒有 admin 角色或沒有 aal2（PT403）→ 要求重新登入', async () => {
    mockFake.res = { data: null, error: { message: '需要管理員權限（並完成兩步驟驗證）', code: 'PT403' }, status: 403 };
    const e = await caught(fetchExportPage('venues', null));
    expect(e).toBeInstanceOf(AdminApiError);
    expect(exportErrorInfo(e)).toEqual({ message: ADMIN_ERROR_MESSAGES.forbidden, signOut: true });
  });

  it('還沒部署匯出的 migration（PGRST202）→ 說要部署；網路錯誤 → 說明再匯出一次', async () => {
    mockFake.res = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' }, status: 404 };
    expect(exportErrorInfo(await caught(fetchExportPage('fees', null))).message).toBe(ADMIN_ERROR_MESSAGES.notDeployed);
    mockFake.res = { data: null, error: { message: 'TypeError: Network request failed', code: '' }, status: 0 };
    expect(exportErrorInfo(await caught(fetchExportPage('fees', null))).message).toBe(ADMIN_ERROR_MESSAGES.networkExport);
  });

  it('參數錯誤（PT400）→ 照伺服器的中文說明', async () => {
    mockFake.res = { data: null, error: { message: '分頁位置的格式不對，請重新匯出', code: 'PT400' }, status: 400 };
    expect(exportErrorInfo(await caught(fetchExportPage('venues', 'x'))).message).toBe('分頁位置的格式不對，請重新匯出');
  });

  it('已經停止 → QueueAbortError，不發請求；回傳格式不對 → ExportFormatError', async () => {
    const ctl = new AbortController();
    ctl.abort();
    expect(await caught(fetchExportPage('venues', null, ctl.signal))).toBeInstanceOf(QueueAbortError);
    expect(mockFake.calls).toEqual([]);
    mockFake.res = { data: { rows: [{ ...VENUE_ROW, lng: null }], next: null, total: 1 }, error: null, status: 200 };
    expect(await caught(fetchExportPage('venues', null))).toBeInstanceOf(ExportFormatError);
  });

  it('請求進行中停止（連線被中斷）→ QueueAbortError，不當成網路錯誤', async () => {
    const ctl = new AbortController();
    mockFake.resFor = () => {
      ctl.abort();
      return { data: null, error: { message: 'AbortError: The operation was aborted', code: '' }, status: 0 };
    };
    expect(await caught(fetchExportPage('sessions', null, ctl.signal))).toBeInstanceOf(QueueAbortError);
  });
});
