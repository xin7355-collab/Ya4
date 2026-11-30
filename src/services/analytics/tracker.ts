/**
 * 匿名使用統計的追蹤器（ADR-0008 §6）：記憶體佇列＋批次送出。有副作用的部分都從建構參數注入，jest 可完整測試。
 *
 *   畫面 track(event) → 白名單（sanitizeEvent）→ 去重 → 記憶體佇列（上限 200）
 *     →（每 30 秒／滿 50 筆／App 進背景）flush（同時只有 1 個）→ requestQueue（全域併發 2）→ RPC track_events
 *
 * - 不寫 SQLite：App 被系統殺掉最多遺失約 30 秒的事件（CLAUDE.md §7 只持久化公開參考資料與收藏）。
 * - 不搶畫面的請求：requestQueue.pending > 0 時延到下一輪（App 進背景時例外：沒有畫面要搶）。
 * - 回應處理（src/lib/apiError.ts 分類）：成功丟掉；網路／5xx／取消 → 整批放回最前面、同一個 batch_id、
 *   間隔加倍（上限 5 分鐘）；PT429 → 丟掉並暫停 10 分鐘；其他 4xx（含 PT400）→ 丟掉不重試。
 * - 不送的情況：transport 為 null（__DEV__、示意資料模式、jest）、使用者關閉「分享匿名使用統計」。
 *   關閉時立刻清空待送佇列；重設 ID 時也清空（舊 ID 的事件不再送出）。
 * - 丟掉的筆數記在 stats.dropped，並用 console.warn 說明原因（不默默失敗；不印事件內容）。
 */
import {
  ANALYTICS_FLUSH_INTERVAL_MS,
  ANALYTICS_MAX_BATCH,
  ANALYTICS_RATE_LIMIT_PAUSE_MS,
  ANALYTICS_SCHEMA_VERSION,
  DedupeWindow,
  dedupeRuleOf,
  enqueueCapped,
  flushOutcomeOf,
  requeueFront,
  retryDelayAfter,
  sanitizeEvent,
  takeBatch,
  toWire,
  type AnalyticsEventInput,
  type FlushOutcome,
  type QueuedEvent,
  type TrackEventsPayload,
} from '@/lib/analyticsEvents';

import type { InstallIdStore } from './installIdStore';
import type { AnalyticsSettings } from './settings';

/** 送出一批；失敗時丟出錯誤（RepositoryError 等，交給 flushOutcomeOf 分類） */
export type AnalyticsTransport = (payload: TrackEventsPayload) => Promise<void>;

/** src/lib/requestQueue.ts 的 RequestQueue 子集 */
export interface TaskQueueLike {
  readonly pending: number;
  run<T>(task: (signal?: AbortSignal) => PromiseLike<T> | T, signal?: AbortSignal): Promise<T>;
}

export type FlushReason = 'timer' | 'size' | 'background' | 'manual';

export interface AnalyticsTrackerDeps {
  /** null = 這個環境不送（__DEV__、示意資料模式、jest） */
  transport: AnalyticsTransport | null;
  requestQueue: TaskQueueLike;
  installIds: InstallIdStore;
  settings: AnalyticsSettings;
  platform: TrackEventsPayload['p_platform'];
  appVersion: string;
  newId: () => string;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  warn?: (message: string) => void;
}

export interface AnalyticsSnapshot {
  /** 使用者開關 */
  enabled: boolean;
  /** 這個環境會不會真的送出（transport 不為 null） */
  sending: boolean;
  queued: number;
  installId: string | null;
  sent: number;
  dropped: number;
}

export class AnalyticsTracker {
  private queue: QueuedEvent[] = [];
  private timer: unknown = null;
  private inFlight: Promise<void> | null = null;
  private failures = 0;
  /** 在這個時間點之前不送（重送退避或 PT429 暫停） */
  private notBefore = 0;
  private started: Promise<void> | null = null;
  private installId: string | null = null;
  private wasBackground = false;
  /** 「重設統計 ID」後下一個 app_open 帶 id_rotated: true */
  private rotatedPending = false;
  /** 關閉統計或重設 ID 時加一：送出途中的那一批回來後不再放回佇列 */
  private generation = 0;
  private sent = 0;
  private dropped = 0;
  private readonly dedupe = new DedupeWindow();
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimerFn: (handle: unknown) => void;
  private readonly warn: (message: string) => void;

  constructor(private readonly deps: AnalyticsTrackerDeps) {
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimerFn = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.warn = deps.warn ?? ((m) => console.warn(`[analytics] ${m}`));
  }

  /** 這個環境會送出，而且使用者沒有關閉 */
  get active(): boolean {
    return this.deps.transport !== null && this.deps.settings.enabled;
  }

  get canSend(): boolean {
    return this.deps.transport !== null;
  }

  get enabled(): boolean {
    return this.deps.settings.enabled;
  }

  subscribeSettings = (listener: () => void): (() => void) => this.deps.settings.subscribe(listener);

  snapshot(): AnalyticsSnapshot {
    return {
      enabled: this.deps.settings.enabled,
      sending: this.canSend,
      queued: this.queue.length,
      installId: this.installId,
      sent: this.sent,
      dropped: this.dropped,
    };
  }

  /** App 啟動：讀開關 → 讀／建立／輪替安裝 ID → 送 app_open（冷啟動第一次）。重複呼叫共用同一次 */
  start(): Promise<void> {
    if (!this.started) this.started = this.doStart();
    return this.started;
  }

  private async doStart() {
    if (!this.deps.transport) return;
    await this.deps.settings.load();
    if (!this.deps.settings.enabled) {
      this.clearQueue();
      return;
    }
    await this.openSession();
  }

  /** 一次「開啟」：確認 ID（必要時輪替）並送 app_open */
  private async openSession() {
    const r = await this.deps.installIds.resolve();
    this.adoptInstallId(r.record.id);
    const rotated = (r.rotated || this.rotatedPending) && !r.firstOpen;
    this.rotatedPending = false;
    this.track({ event: 'app_open', props: { first_open: r.firstOpen, id_rotated: rotated } });
  }

  /** 讀到 ID 之前排進來的事件補上 ID */
  private adoptInstallId(id: string) {
    this.installId = id;
    if (this.queue.some((e) => e.installId === null)) {
      this.queue = this.queue.map((e) => (e.installId === null ? { ...e, installId: id } : e));
    }
  }

  /**
   * AppState：進背景 → 盡力送出；從背景回到前景 → 新的一次開啟（app_open，同一次前景只送一次）。
   * iOS 的 inactive（拉下控制中心）不算離開前景。
   */
  appStateChanged(state: string): void {
    if (state === 'background') {
      this.wasBackground = true;
      void this.flush('background');
      return;
    }
    if (state === 'active' && this.wasBackground) {
      this.wasBackground = false;
      void this.start().then(() => (this.active ? this.openSession() : undefined));
    }
  }

  /** 畫面唯一要呼叫的方法。不合格的事件丟掉並警告（開發時就會看到） */
  track(input: AnalyticsEventInput): void {
    if (!this.active) return;
    const e = sanitizeEvent(input);
    if (!e) {
      this.warn(`略過不在白名單內的事件：${String((input as { event?: unknown }).event)}`);
      return;
    }
    const at = this.now();
    const rule = dedupeRuleOf(e);
    if (rule && !this.dedupe.allow(rule.key, rule.windowMs, at)) return;

    const item = { ...e, occurred_at: new Date(at).toISOString(), installId: this.installId } as QueuedEvent;
    const r = enqueueCapped(this.queue, item);
    this.queue = r.queue;
    if (r.dropped > 0) this.noteDropped(r.dropped, '待送佇列已滿 200 筆');

    if (this.queue.length >= ANALYTICS_MAX_BATCH) void this.flush('size');
    else this.schedule(ANALYTICS_FLUSH_INTERVAL_MS);
  }

  /** 送出一批（同時只有一個）。回傳時這一輪已結束 */
  flush(reason: FlushReason = 'manual'): Promise<void> {
    if (this.inFlight) return this.inFlight;
    const transport = this.deps.transport;
    if (!transport || !this.deps.settings.enabled || this.queue.length === 0) return Promise.resolve();

    const now = this.now();
    if (now < this.notBefore) {
      this.reschedule(this.notBefore - now);
      return Promise.resolve();
    }
    // 不搶畫面的請求；進背景時沒有畫面要搶，盡力送
    if (reason !== 'background' && this.deps.requestQueue.pending > 0) {
      this.schedule(ANALYTICS_FLUSH_INTERVAL_MS);
      return Promise.resolve();
    }
    const batch = takeBatch(this.queue, this.deps.newId);
    if (!batch) return Promise.resolve(); // 還在等安裝 ID
    this.queue = batch.rest;
    this.cancelTimer();

    const payload: TrackEventsPayload = {
      p_batch_id: batch.batchId,
      p_install_id: batch.installId,
      p_platform: this.deps.platform,
      p_app_version: this.deps.appVersion,
      p_schema_version: ANALYTICS_SCHEMA_VERSION,
      p_events: batch.events.map(toWire),
    };
    const generation = this.generation;

    this.inFlight = (async () => {
      let error: unknown = null;
      try {
        await this.deps.requestQueue.run(() => transport(payload));
      } catch (e) {
        error = e;
      }
      this.handleOutcome(flushOutcomeOf(error), batch.events, batch.batchId, generation);
    })().finally(() => {
      this.inFlight = null;
      this.afterFlush();
    });
    return this.inFlight;
  }

  private handleOutcome(outcome: FlushOutcome, events: QueuedEvent[], batchId: string, generation: number) {
    const n = events.length;
    switch (outcome) {
      case 'sent':
        this.failures = 0;
        this.sent += n;
        return;
      case 'retry': {
        // 送出途中使用者關閉統計或重設 ID：這批不再放回
        if (generation !== this.generation || !this.deps.settings.enabled) {
          this.noteDropped(n, '統計已關閉或已重設 ID');
          return;
        }
        const r = requeueFront(this.queue, events, batchId);
        this.queue = r.queue;
        if (r.dropped > 0) this.noteDropped(r.dropped, '待送佇列已滿 200 筆');
        this.failures += 1;
        this.notBefore = this.now() + retryDelayAfter(this.failures);
        return;
      }
      case 'pause':
        this.notBefore = this.now() + ANALYTICS_RATE_LIMIT_PAUSE_MS;
        this.noteDropped(n, '伺服器限流（PT429），暫停送出 10 分鐘');
        return;
      case 'drop':
        this.failures = 0;
        this.noteDropped(n, '伺服器拒收這一批（4xx），不重試');
        return;
    }
  }

  /** 一輪結束後決定下一輪：還有事件就排下一次（退避中排到退避結束；滿 50 筆立刻再送） */
  private afterFlush() {
    if (!this.active || this.queue.length === 0) return;
    const now = this.now();
    if (now < this.notBefore) this.reschedule(this.notBefore - now);
    else if (this.queue.length >= ANALYTICS_MAX_BATCH) void this.flush('size');
    else this.schedule(ANALYTICS_FLUSH_INTERVAL_MS);
  }

  /** 「分享匿名使用統計」開關。關閉：立刻清空待送佇列並停止計時 */
  async setEnabled(value: boolean): Promise<void> {
    await this.deps.settings.set(value);
    if (!value) {
      this.generation += 1;
      this.clearQueue();
      return;
    }
    if (!this.deps.transport) return;
    await this.start();
    // 啟動時是關閉的：這時才讀 ID，並把這次使用算進本週（app_open）
    if (!this.installId) await this.openSession();
  }

  /** 「重設統計 ID」：換新 ID、清空舊 ID 的待送事件；下一次開啟帶 id_rotated */
  async resetInstallId(): Promise<void> {
    this.generation += 1;
    this.clearQueue();
    const rec = await this.deps.installIds.reset();
    this.installId = rec.id;
    this.rotatedPending = true;
  }

  dispose(): void {
    this.cancelTimer();
  }

  private clearQueue() {
    this.queue = [];
    this.dedupe.clear();
    this.cancelTimer();
  }

  private noteDropped(n: number, why: string) {
    this.dropped += n;
    this.warn(`丟棄 ${n} 筆使用統計：${why}`);
  }

  private schedule(ms: number) {
    if (this.timer !== null) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.flush('timer');
    }, ms);
  }

  private reschedule(ms: number) {
    this.cancelTimer();
    this.schedule(ms);
  }

  private cancelTimer() {
    if (this.timer !== null) {
      this.clearTimerFn(this.timer);
      this.timer = null;
    }
  }
}
