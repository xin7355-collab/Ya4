import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  ANALYTICS_FLUSH_INTERVAL_MS,
  ANALYTICS_QUEUE_CAP,
  ANALYTICS_RATE_LIMIT_PAUSE_MS,
  FIND_MAX_FIRST_PAGE,
  type AnalyticsEventInput,
  type TrackEventsPayload,
} from '@/lib/analyticsEvents';
import { FIND_PAGE_SIZE } from '@/lib/findVenues';
import { RequestQueue } from '@/lib/requestQueue';
import { RepositoryError } from '@/services/repositories/types';
import type { KeyValueStore } from '@/services/storage/kvCore';

import { INSTALL_ID_STORAGE_KEY, createInstallIdStore } from '../installIdStore';
import { ANALYTICS_ENABLED_STORAGE_KEY, createAnalyticsSettings } from '../settings';
import { AnalyticsTracker, type AnalyticsTransport } from '../tracker';
import { noteVenueSource, peekVenueSource, resetVenueSourceForTesting } from '../venueSource';

const VENUE = 'de000001-0000-4000-a000-000000000001';
const VENUE_2 = 'de000001-0000-4000-a000-000000000002';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 記憶體 kv（可模擬讀寫失敗：網頁私密瀏覽） */
function memoryKv(initial: Record<string, string> = {}, opts: { broken?: boolean } = {}): KeyValueStore & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async getItem(k) {
      return opts.broken ? null : (data.get(k) ?? null);
    },
    async setItem(k, v) {
      if (!opts.broken) data.set(k, v);
    },
    async removeItem(k) {
      data.delete(k);
    },
  };
}

/** 可手動推進的計時器 */
function fakeTimers() {
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const clock = { now: Date.UTC(2026, 10, 30, 2, 0, 0) }; // 2026-11-30 10:00 台灣
  return {
    clock,
    setTimer: (fn: () => void, ms: number) => {
      seq += 1;
      timers.set(seq, { fn, at: clock.now + ms });
      return seq;
    },
    clearTimer: (h: unknown) => {
      timers.delete(h as number);
    },
    pending: () => [...timers.values()].map((t) => t.at - clock.now),
    /** 時間往前推，觸發到期的計時器 */
    async advance(ms: number) {
      clock.now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= clock.now) {
          timers.delete(id);
          t.fn();
        }
      }
      await flushPromises();
    },
  };
}

const flushPromises = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

let idSeq = 0;
const newId = () => {
  idSeq += 1;
  return `00000000-0000-4000-8000-${String(idSeq).padStart(12, '0')}`;
};

interface Setup {
  kv?: ReturnType<typeof memoryKv>;
  transport?: AnalyticsTransport | null;
  queue?: RequestQueue;
  today?: () => string;
}

function setup(s: Setup = {}) {
  const kv = s.kv ?? memoryKv();
  const timers = fakeTimers();
  const sent: TrackEventsPayload[] = [];
  const transport: AnalyticsTransport | null =
    s.transport === undefined
      ? async (p) => {
          sent.push(JSON.parse(JSON.stringify(p)) as TrackEventsPayload);
        }
      : s.transport;
  const warn = jest.fn();
  const tracker = new AnalyticsTracker({
    transport,
    requestQueue: s.queue ?? new RequestQueue(2),
    installIds: createInstallIdStore(kv, { newId, today: s.today ?? (() => '2026-11-30') }),
    settings: createAnalyticsSettings(kv),
    platform: 'ios',
    appVersion: '1.0.0',
    newId,
    now: () => timers.clock.now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    warn,
  });
  return { tracker, kv, timers, sent, warn };
}

const fav = (venueId = VENUE): AnalyticsEventInput => ({ event: 'favorite_added', props: { venue_id: venueId } });
const click = (): AnalyticsEventInput => ({
  event: 'outbound_click',
  props: { venue_id: VENUE, target_type: 'navigate_apple', surface: 'venue_detail' },
});

beforeEach(() => {
  idSeq = 0;
  resetVenueSourceForTesting();
});

describe('啟動與 app_open', () => {
  it('第一次開啟：建立安裝 ID、存本機、送 app_open（first_open）', async () => {
    const { tracker, kv, timers, sent } = setup();
    await tracker.start();
    const rec = JSON.parse(kv.data.get(INSTALL_ID_STORAGE_KEY) ?? 'null') as { id: string; createdDate: string };
    expect(rec).toEqual({ id: '00000000-0000-4000-8000-000000000001', createdDate: '2026-11-30' });
    expect(tracker.snapshot().queued).toBe(1);
    expect(sent).toHaveLength(0); // 批次：不是每個事件都馬上送
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      p_install_id: rec.id,
      p_platform: 'ios',
      p_app_version: '1.0.0',
      p_schema_version: 1,
      p_events: [{ event: 'app_open', props: { first_open: true, id_rotated: false } }],
    });
    expect(sent[0].p_batch_id).toMatch(/^0{8}-/);
  });

  it('已有 ID：沿用、first_open = false', async () => {
    const kv = memoryKv({
      [INSTALL_ID_STORAGE_KEY]: JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', createdDate: '2026-11-01' }),
    });
    const { tracker, timers, sent } = setup({ kv });
    await tracker.start();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent[0].p_install_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(sent[0].p_events[0].props).toEqual({ first_open: false, id_rotated: false });
  });

  it('從背景回到前景才算新的一次開啟；inactive（控制中心）不算', async () => {
    const { tracker, timers, sent } = setup();
    await tracker.start();
    tracker.appStateChanged('inactive');
    tracker.appStateChanged('active');
    await flushPromises();
    expect(tracker.snapshot().queued).toBe(1);
    tracker.appStateChanged('background'); // 進背景：盡力送出
    await flushPromises();
    expect(sent).toHaveLength(1);
    tracker.appStateChanged('active');
    await flushPromises();
    tracker.appStateChanged('active'); // 同一次前景只送一次
    await flushPromises();
    expect(tracker.snapshot().queued).toBe(1);
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent[1].p_events.map((e) => e.event)).toEqual(['app_open']);
  });

  it('滿 90 天後的第一個台灣週一：回到前景時換新 ID，app_open 帶 id_rotated；舊 ID 的事件分開送', async () => {
    let today = '2026-12-27'; // 2026-09-28 + 90 = 2026-12-27（日）→ 到期日 2026-12-28（一）
    const kv = memoryKv({
      [INSTALL_ID_STORAGE_KEY]: JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', createdDate: '2026-09-28' }),
    });
    const { tracker, timers, sent } = setup({ kv, today: () => today });
    await tracker.start();
    tracker.track(fav());
    tracker.appStateChanged('background');
    await flushPromises();
    expect(sent).toHaveLength(1);
    expect(sent[0].p_install_id).toBe('11111111-1111-4111-8111-111111111111');

    // 週日回前景：還沒到期
    tracker.appStateChanged('active');
    await flushPromises();
    tracker.track(fav(VENUE_2)); // 舊 ID 的事件，還在佇列
    // 跨過週一 00:00 後回前景
    today = '2026-12-28';
    tracker.appStateChanged('background'); // 進背景：舊 ID 的那筆先送出
    await flushPromises();
    tracker.appStateChanged('active');
    await flushPromises();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    const last = sent[sent.length - 1];
    expect(last.p_install_id).not.toBe('11111111-1111-4111-8111-111111111111');
    expect(last.p_events[0]).toMatchObject({ event: 'app_open', props: { first_open: false, id_rotated: true } });
    expect(JSON.parse(kv.data.get(INSTALL_ID_STORAGE_KEY) ?? '{}')).toEqual({ id: last.p_install_id, createdDate: '2026-12-28' });
    // 每一批只有一個 install_id
    for (const b of sent) expect(new Set([b.p_install_id]).size).toBe(1);
  });

  it('網頁 localStorage 不能用：這次開啟內同一個 ID（只在記憶體），每次回前景不會換', async () => {
    const kv = memoryKv({}, { broken: true });
    const { tracker, timers, sent } = setup({ kv });
    await tracker.start();
    tracker.appStateChanged('background');
    await flushPromises();
    tracker.appStateChanged('active');
    await flushPromises();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent).toHaveLength(2);
    expect(sent[0].p_install_id).toBe(sent[1].p_install_id);
    expect(sent[1].p_events[0].props).toEqual({ first_open: false, id_rotated: false });
  });

  it('讀到 ID 之前排進來的事件會補上 ID', async () => {
    const { tracker, timers, sent } = setup();
    tracker.track(fav()); // 還沒 start
    expect(tracker.snapshot().installId).toBeNull();
    await tracker.start();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent).toHaveLength(1);
    expect(sent[0].p_events.map((e) => e.event)).toEqual(['favorite_added', 'app_open']);
  });
});

describe('批次送出', () => {
  it('滿 50 筆立刻送一批；不足 50 筆等 30 秒', async () => {
    const { tracker, timers, sent } = setup();
    await tracker.start(); // 1 筆 app_open
    for (let i = 0; i < 48; i += 1) tracker.track(click());
    await flushPromises();
    expect(sent).toHaveLength(0);
    tracker.track(click()); // 第 50 筆
    await flushPromises();
    expect(sent).toHaveLength(1);
    expect(sent[0].p_events).toHaveLength(50);
    tracker.track(click());
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS - 1);
    expect(sent).toHaveLength(1);
    await timers.advance(1);
    expect(sent).toHaveLength(2);
    expect(sent[1].p_events).toHaveLength(1);
  });

  it('requestQueue 還有排隊中的請求時不送（不搶畫面），下一輪再送', async () => {
    const queue = new RequestQueue(1);
    let release: () => void = () => undefined;
    const blocker = queue.run(() => new Promise<void>((r) => (release = r)));
    const waiting = queue.run(() => undefined); // pending = 1
    const { tracker, timers, sent } = setup({ queue });
    await tracker.start();
    expect(queue.pending).toBe(1);
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent).toHaveLength(0);
    expect(timers.pending()).toEqual([ANALYTICS_FLUSH_INTERVAL_MS]);
    release();
    await blocker;
    await waiting;
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent).toHaveLength(1);
  });

  it('App 進背景時即使有排隊的請求也盡力送出', async () => {
    const queue = new RequestQueue(1);
    let release: () => void = () => undefined;
    const blocker = queue.run(() => new Promise<void>((r) => (release = r)));
    void queue.run(() => undefined);
    const { tracker, sent } = setup({ queue });
    await tracker.start();
    tracker.appStateChanged('background');
    release();
    await blocker;
    await flushPromises();
    expect(sent).toHaveLength(1);
  });

  it('同時只有一個 flush', async () => {
    let calls = 0;
    let finish: () => void = () => undefined;
    const transport: AnalyticsTransport = () => {
      calls += 1;
      return new Promise<void>((r) => (finish = r));
    };
    const { tracker } = setup({ transport });
    await tracker.start();
    const a = tracker.flush('manual');
    const b = tracker.flush('manual');
    expect(a).toBe(b);
    await flushPromises();
    expect(calls).toBe(1);
    finish();
    await a;
  });

  it('不合格的事件不進佇列，並警告（不默默失敗）', async () => {
    const { tracker, warn } = setup();
    await tracker.start();
    tracker.track({ event: 'favorite_added', props: { venue_id: VENUE, lat: 24.147 } } as unknown as AnalyticsEventInput);
    tracker.track({ event: 'search_performed', props: { query: '台中' } } as unknown as AnalyticsEventInput);
    expect(tracker.snapshot().queued).toBe(1);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0][0])).not.toContain('24.147');
  });

  it('送出的內容只有白名單欄位：沒有座標、搜尋字、使用者 id', async () => {
    const { tracker, timers, sent } = setup();
    await tracker.start();
    tracker.track(click());
    tracker.track({ event: 'search_performed', props: { place_results: 3, venue_results: 0, selected: 'county', truncated: false } });
    tracker.track({ event: 'venue_viewed', props: { venue_id: VENUE, source: 'find' } });
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    // 逐層收集所有鍵（用子字串比對會誤判：p_platform 含 lat）
    const keys = new Set<string>();
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          walk(x);
        }
      }
    };
    walk(sent);
    for (const bad of ['lat', 'lng', 'latitude', 'longitude', 'query', 'q', 'text', 'user_id', 'email', 'installId', 'batchId']) {
      expect(keys.has(bad)).toBe(false);
    }
    expect([...keys].sort()).toEqual(
      [
        'event',
        'first_open',
        'id_rotated',
        'occurred_at',
        'p_app_version',
        'p_batch_id',
        'p_events',
        'p_install_id',
        'p_platform',
        'p_schema_version',
        'place_results',
        'props',
        'selected',
        'source',
        'surface',
        'target_type',
        'truncated',
        'venue_id',
        'venue_results',
      ].sort(),
    );
    expect(Object.keys(sent[0]).sort()).toEqual(
      ['p_app_version', 'p_batch_id', 'p_events', 'p_install_id', 'p_platform', 'p_schema_version'].sort(),
    );
  });

  it('venue_viewed 同一場地 30 分鐘內只送一次', async () => {
    const { tracker, timers } = setup();
    await tracker.start();
    const view = { event: 'venue_viewed', props: { venue_id: VENUE, source: 'map' } } as const;
    tracker.track(view);
    tracker.track(view);
    expect(tracker.snapshot().queued).toBe(2); // app_open + 1
    await timers.advance(30 * 60_000);
    tracker.track(view);
    expect(tracker.snapshot().queued).toBe(1); // 上一批已送出，這一筆是新的
  });

  it('佇列上限 200：滿了先丟非 outbound_click', async () => {
    const transport: AnalyticsTransport = () => Promise.reject(new RepositoryError('Failed to fetch', 0, null));
    const { tracker, warn } = setup({ transport });
    await tracker.start();
    await tracker.flush('manual'); // 失敗 → 退避中，之後都不送
    for (let i = 0; i < 150; i += 1) tracker.track(click());
    for (let i = 0; i < 100; i += 1) tracker.track(fav());
    const s = tracker.snapshot();
    expect(s.queued).toBe(ANALYTICS_QUEUE_CAP);
    expect(s.dropped).toBe(51);
    expect(warn).toHaveBeenCalled();
  });
});

describe('回應處理', () => {
  it('網路錯誤與 5xx：同一個 batch_id 重送，間隔加倍（上限 5 分鐘）；成功後恢復 30 秒', async () => {
    const ids: string[] = [];
    let fail = 3;
    const transport: AnalyticsTransport = async (p) => {
      ids.push(p.p_batch_id);
      if (fail > 0) {
        fail -= 1;
        throw fail % 2 ? new RepositoryError('Failed to fetch', 0, null) : new RepositoryError('503', 503, null);
      }
    };
    const { tracker, timers } = setup({ transport });
    await tracker.start();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(ids).toHaveLength(1);
    expect(tracker.snapshot().queued).toBe(1); // 放回佇列
    expect(timers.pending()).toEqual([60_000]);
    tracker.track(fav()); // 退避中的新事件不提早觸發
    await timers.advance(59_999);
    expect(ids).toHaveLength(1);
    await timers.advance(1);
    expect(ids).toHaveLength(2);
    expect(timers.pending()).toEqual([120_000]);
    await timers.advance(120_000);
    expect(ids).toHaveLength(3);
    expect(timers.pending()).toEqual([240_000]);
    await timers.advance(240_000);
    expect(ids).toHaveLength(4);
    expect(new Set(ids.slice(0, 4)).size).toBe(1); // 同一個 batch_id（伺服器去重）
    // 成功後，退避期間排進來的那筆用新的 batch_id
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(ids).toHaveLength(5);
    expect(ids[4]).not.toBe(ids[0]);
    expect(tracker.snapshot()).toMatchObject({ queued: 0, sent: 2, dropped: 0 });
  });

  it('4xx（PT400）：丟掉這批、不重試', async () => {
    let calls = 0;
    const transport: AnalyticsTransport = async () => {
      calls += 1;
      throw new RepositoryError('一批最多 50 筆', 400, 'PT400');
    };
    const { tracker, timers, warn } = setup({ transport });
    await tracker.start();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    await timers.advance(10 * ANALYTICS_FLUSH_INTERVAL_MS);
    expect(calls).toBe(1);
    expect(tracker.snapshot()).toMatchObject({ queued: 0, dropped: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('4xx'));
  });

  it('PT429：丟掉這批並暫停 10 分鐘', async () => {
    let calls = 0;
    const transport: AnalyticsTransport = async () => {
      calls += 1;
      if (calls === 1) throw new RepositoryError('太頻繁', 429, 'PT429');
    };
    const { tracker, timers } = setup({ transport });
    await tracker.start();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(tracker.snapshot()).toMatchObject({ queued: 0, dropped: 1 });
    tracker.track(click());
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(calls).toBe(1);
    await tracker.flush('manual');
    expect(calls).toBe(1); // 手動也不行
    await timers.advance(ANALYTICS_RATE_LIMIT_PAUSE_MS);
    expect(calls).toBe(2);
  });
});

describe('「分享匿名使用統計」開關與重設 ID', () => {
  it('關閉：清空待送佇列、不再送出、記在本機；重開後恢復', async () => {
    const { tracker, kv, timers, sent } = setup();
    await tracker.start();
    tracker.track(click());
    await tracker.setEnabled(false);
    expect(kv.data.get(ANALYTICS_ENABLED_STORAGE_KEY)).toBe('0');
    expect(tracker.snapshot()).toMatchObject({ enabled: false, queued: 0 });
    tracker.track(click());
    await timers.advance(10 * ANALYTICS_FLUSH_INTERVAL_MS);
    tracker.appStateChanged('background');
    await flushPromises();
    expect(sent).toHaveLength(0);
    await tracker.setEnabled(true);
    tracker.track(click());
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent).toHaveLength(1);
    expect(sent[0].p_events.map((e) => e.event)).toEqual(['outbound_click']);
  });

  it('上次關閉的設定：啟動時讀到就完全不送（連 app_open 都不送）', async () => {
    const kv = memoryKv({ [ANALYTICS_ENABLED_STORAGE_KEY]: '0' });
    const { tracker, timers, sent } = setup({ kv });
    tracker.track(click()); // 讀到設定前排進來的也要清掉
    await tracker.start();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent).toHaveLength(0);
    expect(tracker.snapshot()).toMatchObject({ enabled: false, queued: 0, installId: null });
    expect(kv.data.has(INSTALL_ID_STORAGE_KEY)).toBe(false); // 關閉時連 ID 都不建立
    // 之後打開：這時才建立 ID，並把這次使用算進本週
    await tracker.setEnabled(true);
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent[0].p_events[0]).toMatchObject({ event: 'app_open', props: { first_open: true } });
  });

  it('送出途中關閉：失敗回來的那批不再放回', async () => {
    let reject: (e: unknown) => void = () => undefined;
    const transport: AnalyticsTransport = () => new Promise<void>((_, rj) => (reject = rj));
    const { tracker } = setup({ transport });
    await tracker.start();
    const f = tracker.flush('manual');
    await tracker.setEnabled(false);
    reject(new RepositoryError('Failed to fetch', 0, null));
    await f;
    expect(tracker.snapshot().queued).toBe(0);
  });

  it('重設 ID：新 ID、舊 ID 的待送事件清掉；下一次開啟帶 id_rotated', async () => {
    const { tracker, kv, timers, sent } = setup();
    await tracker.start();
    const oldId = tracker.snapshot().installId;
    tracker.track(click());
    await tracker.resetInstallId();
    const newIdNow = tracker.snapshot().installId;
    expect(newIdNow).not.toBe(oldId);
    expect(tracker.snapshot().queued).toBe(0);
    expect(JSON.parse(kv.data.get(INSTALL_ID_STORAGE_KEY) ?? '{}').id).toBe(newIdNow);
    tracker.track(fav());
    tracker.appStateChanged('background');
    await flushPromises();
    tracker.appStateChanged('active');
    await flushPromises();
    await timers.advance(ANALYTICS_FLUSH_INTERVAL_MS);
    expect(sent.every((b) => b.p_install_id === newIdNow)).toBe(true);
    const opens = sent.flatMap((b) => b.p_events).filter((e) => e.event === 'app_open');
    expect(opens.map((e) => e.props)).toEqual([{ first_open: false, id_rotated: true }]);
  });

  it('不送的環境（transport = null）：什麼都不排、不建立 ID', async () => {
    const { tracker, kv } = setup({ transport: null });
    await tracker.start();
    tracker.track(click());
    expect(tracker.snapshot()).toMatchObject({ sending: false, queued: 0, installId: null });
    expect(kv.data.size).toBe(0);
  });
});

describe('設定與安裝 ID 儲存', () => {
  it('開關預設開啟；讀到 0 才關閉', async () => {
    const on = createAnalyticsSettings(memoryKv());
    expect(await on.load()).toBe(true);
    const off = createAnalyticsSettings(memoryKv({ [ANALYTICS_ENABLED_STORAGE_KEY]: '0' }));
    expect(await off.load()).toBe(false);
  });
  it('讀取完成前使用者就切換了：以使用者的選擇為準', async () => {
    const kv = memoryKv({ [ANALYTICS_ENABLED_STORAGE_KEY]: '1' });
    const s = createAnalyticsSettings(kv);
    const listener = jest.fn();
    s.subscribe(listener);
    const loading = s.load();
    await s.set(false);
    expect(await loading).toBe(false);
    expect(listener).toHaveBeenCalled();
  });
  it('安裝 ID 是 UUID v4 格式（實際由 expo-crypto 產生；這裡驗證輪替後的寫回）', async () => {
    const kv = memoryKv();
    const store = createInstallIdStore(kv, {
      newId: () => '3f2b8c1e-9d4a-4b7c-8e2f-1a2b3c4d5e6f',
      today: () => '2026-11-30',
    });
    const r = await store.resolve();
    expect(r.record.id).toMatch(UUID_RE);
    const again = await store.resolve();
    expect(again).toMatchObject({ firstOpen: false, changed: false });
  });
});

describe('場地頁來源提示（不放網址）', () => {
  it('60 秒內、同一個路由 id 才算數；沒有提示＝外部連結', () => {
    expect(peekVenueSource(VENUE, 0)).toBe('link');
    noteVenueSource(VENUE, 'find', 1_000);
    expect(peekVenueSource(VENUE, 2_000)).toBe('find');
    expect(peekVenueSource(VENUE, 2_000)).toBe('find'); // 只讀不清（render 可能重跑）
    expect(peekVenueSource(VENUE_2, 2_000)).toBe('link');
    expect(peekVenueSource(VENUE, 61_001)).toBe('link');
    expect(peekVenueSource(undefined, 2_000)).toBe('link');
  });
});

describe('常數一致', () => {
  it('找攤位每頁筆數不超過事件允許的第一頁上限', () => {
    expect(FIND_PAGE_SIZE).toBeLessThanOrEqual(FIND_MAX_FIRST_PAGE);
  });
});
