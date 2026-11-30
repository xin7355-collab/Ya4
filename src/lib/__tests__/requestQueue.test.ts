import { describe, expect, it } from '@jest/globals';

import { QueueAbortError, RequestQueue, createLatestOnly, linkSignals } from '@/lib/requestQueue';

/** 可由測試控制何時完成的工作 */
function deferred<T = string>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('RequestQueue', () => {
  it('同時最多執行 2 個，其餘排隊', async () => {
    const q = new RequestQueue(2);
    const d = [deferred(), deferred(), deferred(), deferred()];
    const started: number[] = [];
    const results = d.map((x, i) =>
      q.run(() => {
        started.push(i);
        return x.promise;
      }),
    );
    expect(started).toEqual([0, 1]);
    expect(q.active).toBe(2);
    expect(q.pending).toBe(2);

    d[1].resolve('b');
    await flush();
    expect(started).toEqual([0, 1, 2]);
    expect(q.active).toBe(2);
    expect(q.pending).toBe(1);

    d[0].resolve('a');
    d[2].resolve('c');
    d[3].resolve('d');
    await expect(Promise.all(results)).resolves.toEqual(['a', 'b', 'c', 'd']);
    expect(q.active).toBe(0);
    expect(q.pending).toBe(0);
  });

  it('先進先出（FIFO）', async () => {
    const q = new RequestQueue(1);
    const order: string[] = [];
    const gate = deferred<void>();
    const first = q.run(async () => {
      await gate.promise;
      order.push('first');
    });
    const rest = ['a', 'b', 'c'].map((name) => q.run(async () => void order.push(name)));
    gate.resolve();
    await Promise.all([first, ...rest]);
    expect(order).toEqual(['first', 'a', 'b', 'c']);
  });

  it('工作失敗會釋放名額並把錯誤往外丟', async () => {
    const q = new RequestQueue(1);
    const failing = q.run(() => Promise.reject(new Error('網路錯誤')));
    const next = q.run(() => 'ok');
    await expect(failing).rejects.toThrow('網路錯誤');
    await expect(next).resolves.toBe('ok');
    expect(q.active).toBe(0);
  });

  it('同步拋錯的工作也會釋放名額', async () => {
    const q = new RequestQueue(1);
    const bad = q.run(() => {
      throw new Error('同步錯誤');
    });
    await expect(bad).rejects.toThrow('同步錯誤');
    await expect(q.run(() => 1)).resolves.toBe(1);
  });

  it('signal 已取消 → 立即 AbortError，不執行工作', async () => {
    const q = new RequestQueue(2);
    const c = new AbortController();
    c.abort();
    let ran = false;
    await expect(
      q.run(() => {
        ran = true;
        return 1;
      }, c.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(ran).toBe(false);
    expect(q.active).toBe(0);
  });

  it('排隊中被取消 → 移出佇列、不佔名額、後面的照常執行', async () => {
    const q = new RequestQueue(1);
    const gate = deferred();
    const first = q.run(() => gate.promise);
    const c = new AbortController();
    let ran = false;
    const cancelled = q.run(() => {
      ran = true;
      return 'x';
    }, c.signal);
    const third = q.run(() => 'third');
    expect(q.pending).toBe(2);

    c.abort();
    await expect(cancelled).rejects.toBeInstanceOf(QueueAbortError);
    expect(q.pending).toBe(1);

    gate.resolve('first');
    await expect(first).resolves.toBe('first');
    await expect(third).resolves.toBe('third');
    expect(ran).toBe(false);
  });

  it('執行中的工作會收到 signal，由工作自己處理取消', async () => {
    const q = new RequestQueue(2);
    const c = new AbortController();
    const p = q.run(
      (signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new QueueAbortError()));
        }),
      c.signal,
    );
    expect(q.active).toBe(1);
    c.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(q.active).toBe(0);
  });

  it('concurrency 必須 ≥ 1', () => {
    expect(() => new RequestQueue(0)).toThrow();
  });
});

describe('linkSignals', () => {
  it('任一來源取消，合併後的 signal 也取消', () => {
    const a = new AbortController();
    const b = new AbortController();
    const linked = linkSignals(a.signal, undefined, b.signal);
    expect(linked.signal.aborted).toBe(false);
    b.abort();
    expect(linked.signal.aborted).toBe(true);
  });

  it('來源已取消時立即取消', () => {
    const a = new AbortController();
    a.abort();
    expect(linkSignals(a.signal).signal.aborted).toBe(true);
  });

  it('cleanup 後不再跟隨來源', () => {
    const a = new AbortController();
    const linked = linkSignals(a.signal);
    linked.cleanup();
    a.abort();
    expect(linked.signal.aborted).toBe(false);
  });
});

describe('createLatestOnly（地圖 bbox：同時只允許 1 個）', () => {
  it('新的請求會取消上一個', () => {
    const lane = createLatestOnly();
    const first = lane.next();
    const second = lane.next();
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
  });

  it('外部 signal 取消時也會取消', () => {
    const lane = createLatestOnly();
    const outer = new AbortController();
    const req = lane.next(outer.signal);
    outer.abort();
    expect(req.signal.aborted).toBe(true);
  });

  it('已完成（cleanup）的請求不會被下一個取消', () => {
    const lane = createLatestOnly();
    const first = lane.next();
    first.cleanup();
    lane.next();
    expect(first.signal.aborted).toBe(false);
  });
});
