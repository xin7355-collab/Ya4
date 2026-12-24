import { beforeEach, describe, expect, it } from '@jest/globals';

import {
  ANALYTICS_MAX_BATCH,
  ANALYTICS_MAX_BATCH_BYTES,
  ANALYTICS_QUEUE_CAP,
  DedupeWindow,
  FIND_FILTER_DEDUPE_MS,
  VENUE_VIEW_DEDUPE_MS,
  buildFindFilterProps,
  buildSearchPerformedProps,
  dedupeRuleOf,
  enqueueCapped,
  estimateServerBytes,
  findFilterKey,
  flushOutcomeOf,
  requeueFront,
  retryDelayAfter,
  sanitizeEvent,
  takeBatch,
  toVenueViewSource,
  toWire,
  type AnalyticsEventInput,
  type QueuedEvent,
} from '../analyticsEvents';

const VENUE = 'de000001-0000-4000-a000-000000000001';
const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const TS = '2026-11-30T02:00:00.000Z';

const FULL_FILTERS = {
  weekday: 'today' as const,
  radius_km: 50 as const,
  max_daily_fee: 2000 as const,
  goods: ['agri', 'apparel', 'crafts', 'daily_goods', 'drink', 'food', 'games', 'other', 'services'],
  session_tiles: ['evening_market' as const, 'morning_market' as const, 'night_market' as const, 'other' as const],
  recruiting_only: true,
  include_unknown_legal: true,
};

const VALID: AnalyticsEventInput[] = [
  { event: 'app_open', props: { first_open: true, id_rotated: false } },
  { event: 'venue_viewed', props: { venue_id: VENUE, source: 'district_list' } },
  { event: 'outbound_click', props: { venue_id: VENUE, target_type: 'navigate_google', surface: 'venue_detail' } },
  { event: 'outbound_click', props: { venue_id: VENUE, target_type: 'contact_phone', surface: 'map_callout' } },
  { event: 'find_filter_applied', props: { filters: FULL_FILTERS, result_count_first_page: 20, has_more: true } },
  { event: 'find_filter_applied', props: { filters: {} as never, result_count_first_page: 0, has_more: false } },
  { event: 'favorite_added', props: { venue_id: VENUE } },
  { event: 'search_performed', props: { place_results: 50, venue_results: 20, selected: 'venue', truncated: true } },
  { event: 'report_opened', props: { venue_id: null, entry: 'submit_tab' } },
  { event: 'report_opened', props: { venue_id: VENUE, entry: 'venue_detail' } },
];

const q = (event: QueuedEvent['event'], installId: string | null = ID_A, extra: Partial<QueuedEvent> = {}): QueuedEvent =>
  ({
    event,
    occurred_at: TS,
    props: event === 'outbound_click'
      ? { venue_id: VENUE, target_type: 'website', surface: 'venue_detail' }
      : { first_open: false, id_rotated: false },
    installId,
    ...extra,
  }) as QueuedEvent;

describe('sanitizeEvent：白名單', () => {
  it.each(VALID.map((e) => [e.event, e]))('合法的 %s 照收', (_name, e) => {
    expect(sanitizeEvent(e)).toBe(e);
  });

  // ADR-0008 §3 與驗收：含這些鍵的事件一律整筆丟掉（不是剝掉再送）
  const FORBIDDEN = [
    'lat',
    'lng',
    'latitude',
    'longitude',
    'coords',
    'bbox',
    'distance_m',
    'address',
    'query',
    'q',
    'text',
    'query_length',
    'email',
    'phone',
    'url',
    'user_id',
    'uid',
    'ip',
    'device_model',
    'os_version',
    'timezone',
    'locale',
    'idfa',
  ];
  it.each(FORBIDDEN)('props 夾帶 %s → null', (key) => {
    for (const e of VALID) {
      expect(sanitizeEvent({ ...e, props: { ...e.props, [key]: 1 } })).toBeNull();
    }
  });
  it.each(FORBIDDEN)('頂層夾帶 %s → null', (key) => {
    expect(sanitizeEvent({ ...VALID[0], [key]: '24.147' })).toBeNull();
  });
  it('篩選裡夾帶座標 → null', () => {
    expect(
      sanitizeEvent({
        event: 'find_filter_applied',
        props: { filters: { ...FULL_FILTERS, near: { lat: 24.1, lng: 120.6 } }, result_count_first_page: 3, has_more: false },
      }),
    ).toBeNull();
  });

  it.each([
    ['未知事件', { event: 'screen_view', props: {} }],
    ['不是物件', 'app_open'],
    ['props 不是物件', { event: 'favorite_added', props: VENUE }],
    ['缺 props', { event: 'favorite_added' }],
    ['場地 id 是名稱（自由文字）', { event: 'favorite_added', props: { venue_id: '台中第二市場' } }],
    ['source 列舉外', { event: 'venue_viewed', props: { venue_id: VENUE, source: 'push' } }],
    ['target_type 是電話號碼', { event: 'outbound_click', props: { venue_id: VENUE, target_type: 'tel:0912345678', surface: 'venue_detail' } }],
    ['缺 surface', { event: 'outbound_click', props: { venue_id: VENUE, target_type: 'website' } }],
    ['app_open 缺旗標', { event: 'app_open', props: { first_open: true } }],
    ['布林寫成字串', { event: 'app_open', props: { first_open: 'yes', id_rotated: false } }],
    ['結果數超過上限', { event: 'search_performed', props: { place_results: 51, venue_results: 0, selected: 'none', truncated: false } }],
    ['結果數不是整數', { event: 'search_performed', props: { place_results: 1.5, venue_results: 0, selected: 'none', truncated: false } }],
    ['結果數是字串', { event: 'search_performed', props: { place_results: '0', venue_results: 0, selected: 'none', truncated: false } }],
    ['距離不是 chip 值', { event: 'find_filter_applied', props: { filters: { radius_km: 7.3 }, result_count_first_page: 0, has_more: false } }],
    ['分類重複', { event: 'find_filter_applied', props: { filters: { goods: ['food', 'food'] }, result_count_first_page: 0, has_more: false } }],
    ['分類代碼格式不對', { event: 'find_filter_applied', props: { filters: { goods: ['小吃'] }, result_count_first_page: 0, has_more: false } }],
    ['分類超過 10 個', { event: 'find_filter_applied', props: { filters: { goods: Array.from({ length: 11 }, (_, i) => `g${i}`) }, result_count_first_page: 0, has_more: false } }],
    ['星期 8', { event: 'find_filter_applied', props: { filters: { weekday: 8 }, result_count_first_page: 0, has_more: false } }],
    ['第一頁超過 20 筆', { event: 'find_filter_applied', props: { filters: {}, result_count_first_page: 21, has_more: false } }],
    ['回報入口列舉外', { event: 'report_opened', props: { venue_id: null, entry: 'menu' } }],
  ])('%s → null', (_label, input) => {
    expect(sanitizeEvent(input)).toBeNull();
  });
});

describe('buildFindFilterProps', () => {
  const ui = {
    day: 'today' as const,
    radiusKm: 15,
    maxDailyFee: 1000,
    goods: ['food', 'crafts'],
    sessionTiles: ['night_market', 'morning_market'],
    recruitingOnly: true,
    verifiedLegalOnly: true,
  };
  it('只挑白名單欄位、陣列排序（同一組合不論勾選順序）', () => {
    expect(buildFindFilterProps(ui)).toEqual({
      weekday: 'today',
      radius_km: 15,
      max_daily_fee: 1000,
      goods: ['crafts', 'food'],
      session_tiles: ['morning_market', 'night_market'],
      recruiting_only: true,
      include_unknown_legal: false,
    });
  });
  it('未設定的條件送 null／空陣列／false；沒有打開「只看合法性已查證」＝結果包含未查證的', () => {
    expect(
      buildFindFilterProps({
        day: null,
        radiusKm: null,
        maxDailyFee: null,
        goods: [],
        sessionTiles: [],
        recruitingOnly: false,
        verifiedLegalOnly: false,
      }),
    ).toEqual({
      weekday: null,
      radius_km: null,
      max_daily_fee: null,
      goods: [],
      session_tiles: [],
      recruiting_only: false,
      include_unknown_legal: true,
    });
  });
  it('不是 chip 值（例如實際距離）→ null，不送', () => {
    expect(buildFindFilterProps({ ...ui, radiusKm: 7.3 })).toBeNull();
    expect(buildFindFilterProps({ ...ui, maxDailyFee: 999 })).toBeNull();
    expect(buildFindFilterProps({ ...ui, day: 9 })).toBeNull();
  });
  it('組合 key：順序不同視為同一組合', () => {
    const a = buildFindFilterProps(ui);
    const b = buildFindFilterProps({ ...ui, goods: ['crafts', 'food'], sessionTiles: ['morning_market', 'night_market'] });
    expect(a && b && findFilterKey(a) === findFilterKey(b)).toBe(true);
    const c = buildFindFilterProps({ ...ui, recruitingOnly: false });
    expect(a && c && findFilterKey(a) !== findFilterKey(c)).toBe(true);
  });
});

describe('buildSearchPerformedProps：不收搜尋字', () => {
  it('只有結果數、選了什麼、是否截斷', () => {
    const p = buildSearchPerformedProps({ placeResults: 3, venueResults: 2, selected: 'district', rawText: '台中東區' });
    expect(p).toEqual({ place_results: 3, venue_results: 2, selected: 'district', truncated: false });
    expect(JSON.stringify(p)).not.toContain('台中');
    expect(Object.keys(p).sort()).toEqual(['place_results', 'selected', 'truncated', 'venue_results']);
  });
  it('超過上限夾住；超過 100 字標 truncated（不送字數）', () => {
    const p = buildSearchPerformedProps({ placeResults: 80, venueResults: 99, selected: 'none', rawText: '字'.repeat(101) });
    expect(p).toEqual({ place_results: 50, venue_results: 20, selected: 'none', truncated: true });
    expect(sanitizeEvent({ event: 'search_performed', props: p })).not.toBeNull();
  });
  it('NaN／負數 → 0', () => {
    const p = buildSearchPerformedProps({ placeResults: Number.NaN, venueResults: -3, selected: 'none', rawText: '' });
    expect(p.place_results).toBe(0);
    expect(p.venue_results).toBe(0);
  });
});

describe('toVenueViewSource', () => {
  it.each([
    [undefined, 'link'],
    [null, 'link'],
    ['', 'link'],
    ['find', 'find'],
    ['favorites', 'favorites'],
    ['https://evil.example', 'other'],
  ])('%p → %s', (hint, expected) => {
    expect(toVenueViewSource(hint)).toBe(expected);
  });
});

describe('去重', () => {
  it('venue_viewed 同一場地 30 分鐘內只送一次；別的場地照送', () => {
    const w = new DedupeWindow();
    const e: AnalyticsEventInput = { event: 'venue_viewed', props: { venue_id: VENUE, source: 'map' } };
    const rule = dedupeRuleOf(e);
    expect(rule?.windowMs).toBe(VENUE_VIEW_DEDUPE_MS);
    if (!rule) throw new Error('應有規則');
    expect(w.allow(rule.key, rule.windowMs, 0)).toBe(true);
    expect(w.allow(rule.key, rule.windowMs, VENUE_VIEW_DEDUPE_MS - 1)).toBe(false);
    expect(w.allow(rule.key, rule.windowMs, VENUE_VIEW_DEDUPE_MS)).toBe(true);
    const other = dedupeRuleOf({ event: 'venue_viewed', props: { venue_id: ID_A, source: 'map' } });
    expect(other && w.allow(other.key, other.windowMs, 1)).toBe(true);
  });
  it('find_filter_applied 同一組合 60 秒內不重送', () => {
    const w = new DedupeWindow();
    const rule = dedupeRuleOf({ event: 'find_filter_applied', props: { filters: FULL_FILTERS, result_count_first_page: 3, has_more: false } });
    expect(rule?.windowMs).toBe(FIND_FILTER_DEDUPE_MS);
    if (!rule) throw new Error('應有規則');
    expect(w.allow(rule.key, rule.windowMs, 1000)).toBe(true);
    expect(w.allow(rule.key, rule.windowMs, 60_999)).toBe(false);
    expect(w.allow(rule.key, rule.windowMs, 61_000)).toBe(true);
  });
  it('其他事件不去重', () => {
    expect(dedupeRuleOf({ event: 'favorite_added', props: { venue_id: VENUE } })).toBeNull();
    expect(dedupeRuleOf({ event: 'outbound_click', props: { venue_id: VENUE, target_type: 'website', surface: 'venue_detail' } })).toBeNull();
  });
  it('時鐘倒退時不擋（避免永遠送不出去）', () => {
    const w = new DedupeWindow();
    expect(w.allow('k', 60_000, 100_000)).toBe(true);
    expect(w.allow('k', 60_000, 50_000)).toBe(true);
  });
  it('key 數有上限（只在記憶體，不會無限長大）', () => {
    const w = new DedupeWindow(10);
    for (let i = 0; i < 50; i += 1) w.allow(`k${i}`, 60_000, i);
    expect(w.size).toBeLessThanOrEqual(10);
  });
});

describe('佇列上限 200：outbound_click 最後才丟', () => {
  it('超過上限先丟最舊的非 outbound_click', () => {
    let queue: QueuedEvent[] = [q('outbound_click'), ...Array.from({ length: ANALYTICS_QUEUE_CAP - 1 }, () => q('app_open'))];
    const r = enqueueCapped(queue, q('favorite_added'));
    expect(r.dropped).toBe(1);
    expect(r.queue).toHaveLength(ANALYTICS_QUEUE_CAP);
    expect(r.queue[0].event).toBe('outbound_click');
    expect(r.queue[r.queue.length - 1].event).toBe('favorite_added');
    queue = r.queue;
    expect(queue.filter((e) => e.event === 'app_open')).toHaveLength(ANALYTICS_QUEUE_CAP - 2);
  });
  it('全部都是 outbound_click 才丟最舊的一筆', () => {
    const queue = Array.from({ length: ANALYTICS_QUEUE_CAP }, (_, i) =>
      q('outbound_click', ID_A, { occurred_at: `2026-11-30T02:00:${String(i % 60).padStart(2, '0')}.000Z` }),
    );
    const newest = q('outbound_click', ID_A, { occurred_at: '2026-11-30T03:00:00.000Z' });
    const r = enqueueCapped(queue, newest);
    expect(r.dropped).toBe(1);
    expect(r.queue).toHaveLength(ANALYTICS_QUEUE_CAP);
    expect(r.queue[0]).toBe(queue[1]);
    expect(r.queue[r.queue.length - 1]).toBe(newest);
  });
  it('不改動輸入陣列', () => {
    const queue = [q('app_open')];
    enqueueCapped(queue, q('app_open'));
    expect(queue).toHaveLength(1);
  });
  it('失敗的批放回最前面、記住 batch_id；超過上限時仍是非 outbound_click 先丟', () => {
    const batch = [q('outbound_click'), q('app_open')];
    const rest = Array.from({ length: ANALYTICS_QUEUE_CAP - 1 }, () => q('favorite_added'));
    const r = requeueFront(rest, batch, 'batch-1');
    expect(r.queue).toHaveLength(ANALYTICS_QUEUE_CAP);
    expect(r.dropped).toBe(1);
    expect(r.queue[0]).toMatchObject({ event: 'outbound_click', batchId: 'batch-1' });
    // 放回來的 app_open 是最舊的非 outbound_click → 被丟掉
    expect(r.queue[1].event).toBe('favorite_added');
  });
});

describe('takeBatch', () => {
  let n = 0;
  const newId = () => `b${(n += 1)}`;
  beforeEach(() => {
    n = 0;
  });

  it('一批最多 50 筆', () => {
    const queue = Array.from({ length: 120 }, () => q('app_open'));
    const b = takeBatch(queue, newId);
    expect(b?.events).toHaveLength(ANALYTICS_MAX_BATCH);
    expect(b?.rest).toHaveLength(70);
    expect(b?.batchId).toBe('b1');
    expect(b?.installId).toBe(ID_A);
  });
  it('不同 install_id（輪替或重設後）不混在同一批', () => {
    const queue = [q('app_open', ID_A), q('app_open', ID_A), q('app_open', ID_B)];
    const b = takeBatch(queue, newId);
    expect(b?.events).toHaveLength(2);
    expect(b?.rest).toEqual([queue[2]]);
  });
  it('還沒讀到 install_id 的事件不送', () => {
    expect(takeBatch([q('app_open', null)], newId)).toBeNull();
    expect(takeBatch([], newId)).toBeNull();
  });
  it('重送的批沿用 batch_id，只取同一批的事件', () => {
    const queue = [
      q('app_open', ID_A, { batchId: 'old' }),
      q('app_open', ID_A, { batchId: 'old' }),
      q('app_open', ID_A),
    ];
    const b = takeBatch(queue, newId);
    expect(b?.batchId).toBe('old');
    expect(b?.events).toHaveLength(2);
    expect(n).toBe(0);
  });
  it('估算大小不超過上限（伺服器 16 KB；jsonb 轉文字會多空白）', () => {
    const big: QueuedEvent = {
      event: 'find_filter_applied',
      occurred_at: TS,
      props: { filters: FULL_FILTERS, result_count_first_page: 20, has_more: true },
      installId: ID_A,
    };
    const b = takeBatch(Array.from({ length: 50 }, () => big), newId);
    expect(b).not.toBeNull();
    if (!b) return;
    expect(b.events.length).toBeLessThan(50);
    expect(estimateServerBytes(b.events.map(toWire))).toBeLessThanOrEqual(ANALYTICS_MAX_BATCH_BYTES);
    expect(b.events.length + b.rest.length).toBe(50);
  });
  it('p_events 只含白名單欄位（佇列內部欄位不送）', () => {
    const w = toWire(q('app_open', ID_A, { batchId: 'x' }));
    expect(Object.keys(w).sort()).toEqual(['event', 'occurred_at', 'props']);
  });
  it('estimateServerBytes 不低於 jsonb 文字長度（每個 : 與 , 後面多一個空白）', () => {
    const events = [toWire(q('outbound_click'))];
    const json = JSON.stringify(events);
    const pgText = json.replace(/":/g, '": ').replace(/,"/g, ', "').replace(/},{/g, '}, {');
    // 這裡全是 ASCII（uuid、列舉值），字元數＝bytes
    expect(estimateServerBytes(events)).toBeGreaterThanOrEqual(pgText.length);
  });
});

describe('送出結果的處理', () => {
  it.each([
    [null, 'sent'],
    [{ name: 'RepositoryError', message: 'Failed to fetch', status: 0, code: null }, 'retry'],
    [{ name: 'RepositoryError', message: '503', status: 503, code: null }, 'retry'],
    [{ name: 'RepositoryError', message: 'x', status: 500, code: 'PGRST000' }, 'retry'],
    [{ name: 'AbortError', message: 'aborted' }, 'retry'],
    [{ name: 'RepositoryError', message: '太頻繁', status: 429, code: 'PT429' }, 'pause'],
    [{ name: 'RepositoryError', message: '一批最多 50 筆', status: 400, code: 'PT400' }, 'drop'],
    [{ name: 'RepositoryError', message: 'not found', status: 404, code: 'PGRST202' }, 'drop'],
    [{ name: 'RepositoryError', message: 'forbidden', status: 401, code: '42501' }, 'drop'],
    [new TypeError('程式錯誤'), 'drop'],
  ])('%p → %s', (error, expected) => {
    expect(flushOutcomeOf(error)).toBe(expected);
  });
  it('重送間隔加倍，上限 5 分鐘', () => {
    expect(retryDelayAfter(1)).toBe(60_000);
    expect(retryDelayAfter(2)).toBe(120_000);
    expect(retryDelayAfter(3)).toBe(240_000);
    expect(retryDelayAfter(4)).toBe(300_000);
    expect(retryDelayAfter(20)).toBe(300_000);
  });
});
