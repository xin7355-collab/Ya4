import { describe, expect, it } from '@jest/globals';

import { MINUTE_MS, TICK_SLACK_MS, createClock, msUntilNextMinute, type ClockDeps } from '@/lib/clock';
import { taipeiToday } from '@/lib/datetime';

/** 手動推進的假時鐘：計時器只在 advance 時觸發，可以檢查排了幾個、各等多久 */
function fakeDeps(startIso: string) {
  let nowMs = Date.parse(startIso);
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const resumeFns = new Set<() => void>();
  const deps: ClockDeps = {
    now: () => nowMs,
    setTimeout: (fn, ms) => {
      seq += 1;
      timers.set(seq, { at: nowMs + ms, fn });
      return seq;
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number);
    },
    onResume: (fn) => {
      resumeFns.add(fn);
      return () => resumeFns.delete(fn);
    },
  };
  return {
    deps,
    timers,
    resumeFns,
    /** 時間往前走 ms 毫秒，途中到期的計時器依序觸發（觸發時「現在」是它預定的時間） */
    advance(ms: number) {
      const end = nowMs + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        nowMs = due[1].at;
        due[1].fn();
      }
      nowMs = end;
    },
    /** 直接改系統時間、不觸發計時器（模擬 iOS 在背景暫停計時器） */
    jumpTo(iso: string) {
      nowMs = Date.parse(iso);
    },
    resume() {
      for (const fn of [...resumeFns]) fn();
    },
    /** 下一個計時器還要等幾毫秒（沒有計時器回傳 null） */
    nextDelay(): number | null {
      const ats = [...timers.values()].map((t) => t.at);
      return ats.length === 0 ? null : Math.min(...ats) - nowMs;
    },
  };
}

describe('msUntilNextMinute', () => {
  it('等到下一個整分鐘，再多等 TICK_SLACK_MS', () => {
    expect(msUntilNextMinute(Date.parse('2026-12-04T12:00:30.250+08:00'))).toBe(29_750 + TICK_SLACK_MS);
    expect(msUntilNextMinute(Date.parse('2026-12-04T12:00:59.999+08:00'))).toBe(1 + TICK_SLACK_MS);
  });

  it('剛好在整分鐘：等一整分鐘（這一分鐘已經讀得到了）', () => {
    expect(msUntilNextMinute(Date.parse('2026-12-04T12:00:00.000+08:00'))).toBe(MINUTE_MS + TICK_SLACK_MS);
  });

  it('1970 年以前（負的毫秒數）也算對：不會算出負的等待時間', () => {
    expect(msUntilNextMinute(-1)).toBe(1 + TICK_SLACK_MS);
    expect(msUntilNextMinute(-MINUTE_MS)).toBe(MINUTE_MS + TICK_SLACK_MS);
  });
});

describe('createClock：讀取', () => {
  it('minute：取到整分鐘；同一分鐘內是同一個 Date（快照不變），跨過整分鐘才換新', () => {
    const f = fakeDeps('2026-12-04T16:59:10.500+08:00');
    const clock = createClock(f.deps);
    const a = clock.read('minute');
    expect(a.toISOString()).toBe('2026-12-04T08:59:00.000Z');
    f.jumpTo('2026-12-04T16:59:59.999+08:00');
    expect(clock.read('minute')).toBe(a);
    f.jumpTo('2026-12-04T17:00:00.000+08:00');
    const b = clock.read('minute');
    expect(b).not.toBe(a);
    expect(b.toISOString()).toBe('2026-12-04T09:00:00.000Z');
  });

  it('沒有人訂閱也讀得到現在的時間（第一次畫出來時還沒訂閱）', () => {
    const f = fakeDeps('2026-12-04T09:00:00+08:00');
    const clock = createClock(f.deps);
    expect(clock.read('minute').toISOString()).toBe('2026-12-04T01:00:00.000Z');
    f.jumpTo('2026-12-05T09:00:00+08:00');
    expect(clock.read('minute').toISOString()).toBe('2026-12-05T01:00:00.000Z');
  });

  it('day：同一個台灣日期內是同一個 Date；台灣午夜（UTC 16:00）才換新', () => {
    const f = fakeDeps('2026-12-04T08:00:00+08:00');
    const clock = createClock(f.deps);
    const a = clock.read('day');
    f.jumpTo('2026-12-04T23:59:59.999+08:00'); // UTC 15:59:59.999，UTC 日期已經是 12/04 很久了
    expect(clock.read('day')).toBe(a);
    f.jumpTo('2026-12-05T00:00:00.000+08:00'); // UTC 12/04 16:00
    const b = clock.read('day');
    expect(b).not.toBe(a);
    expect(b.toISOString()).toBe('2026-12-04T16:00:00.000Z');
  });

  it('day：UTC 換日（台灣早上 8 點）不算換日', () => {
    const f = fakeDeps('2026-12-05T07:59:00+08:00');
    const clock = createClock(f.deps);
    const a = clock.read('day');
    f.jumpTo('2026-12-05T08:00:00+08:00');
    expect(clock.read('day')).toBe(a);
  });

  it('使用者把手機時間往回調：快照跟著往回，不會卡在比較晚的時間', () => {
    const f = fakeDeps('2026-12-05T10:00:00+08:00');
    const clock = createClock(f.deps);
    clock.read('day');
    f.jumpTo('2026-12-04T10:00:00+08:00');
    expect(clock.read('minute').toISOString()).toBe('2026-12-04T02:00:00.000Z');
    expect(clock.read('day').toISOString()).toBe('2026-12-04T02:00:00.000Z');
  });
});

describe('createClock：計時與通知', () => {
  it('沒有人訂閱時不計時；第一個訂閱者出現才排下一個整分鐘', () => {
    const f = fakeDeps('2026-12-04T12:00:30+08:00');
    const clock = createClock(f.deps);
    expect(f.timers.size).toBe(0);
    expect(f.resumeFns.size).toBe(0);
    clock.subscribe(() => undefined);
    expect(f.timers.size).toBe(1);
    expect(f.nextDelay()).toBe(30_000 + TICK_SLACK_MS);
    expect(f.resumeFns.size).toBe(1);
    clock.subscribe(() => undefined);
    expect(f.timers.size).toBe(1);
    expect(f.resumeFns.size).toBe(1);
  });

  it('每跨過一個整分鐘通知所有訂閱者一次，通知時讀到的是新的一分鐘', () => {
    const f = fakeDeps('2026-12-04T16:58:30+08:00');
    const clock = createClock(f.deps);
    const seen: string[] = [];
    let other = 0;
    clock.subscribe(() => seen.push(clock.read('minute').toISOString()));
    clock.subscribe(() => {
      other += 1;
    });
    f.advance(30_000 + TICK_SLACK_MS - 1);
    expect(seen).toEqual([]);
    f.advance(1);
    expect(seen).toEqual(['2026-12-04T08:59:00.000Z']);
    f.advance(MINUTE_MS);
    expect(seen).toEqual(['2026-12-04T08:59:00.000Z', '2026-12-04T09:00:00.000Z']);
    expect(other).toBe(2);
    expect(f.timers.size).toBe(1);
  });

  it('計時器早到（還沒跨過整分鐘）：讀到的仍是上一分鐘，並且馬上重排到真正的整分鐘', () => {
    const f = fakeDeps('2026-12-04T12:00:00+08:00');
    const clock = createClock(f.deps);
    clock.subscribe(() => undefined);
    // 把唯一的計時器改成提早 100 毫秒觸發
    const [id, t] = [...f.timers.entries()][0];
    f.timers.set(id, { ...t, at: t.at - TICK_SLACK_MS - 100 });
    f.advance(MINUTE_MS - 100);
    expect(clock.read('minute').toISOString()).toBe('2026-12-04T04:00:00.000Z');
    expect(f.nextDelay()).toBe(100 + TICK_SLACK_MS);
  });

  it('App 回到前景：立刻通知、讀到最新時間，並重新對準下一個整分鐘', () => {
    const f = fakeDeps('2026-12-04T22:00:10+08:00');
    const clock = createClock(f.deps);
    const seen: string[] = [];
    clock.subscribe(() => seen.push(taipeiToday(clock.read('day'))));
    // 在背景放到隔天早上：計時器沒有觸發
    f.jumpTo('2026-12-05T07:30:20+08:00');
    expect(seen).toEqual([]);
    f.resume();
    expect(seen).toEqual(['2026-12-05']);
    expect(f.timers.size).toBe(1);
    expect(f.nextDelay()).toBe(40_000 + TICK_SLACK_MS);
  });

  it('最後一個訂閱者取消：停止計時、不再聽前景事件；重複取消沒有作用；再訂閱會重新開始', () => {
    const f = fakeDeps('2026-12-04T12:00:00+08:00');
    const clock = createClock(f.deps);
    const offA = clock.subscribe(() => undefined);
    const offB = clock.subscribe(() => undefined);
    offA();
    expect(f.timers.size).toBe(1);
    offA();
    expect(f.timers.size).toBe(1);
    offB();
    expect(f.timers.size).toBe(0);
    expect(f.resumeFns.size).toBe(0);
    offB();
    expect(f.timers.size).toBe(0);
    clock.subscribe(() => undefined);
    expect(f.timers.size).toBe(1);
    expect(f.resumeFns.size).toBe(1);
  });

  it('通知途中有訂閱者取消（換頁）：其他訂閱者照樣收到，取消的那個之後不再收到', () => {
    const f = fakeDeps('2026-12-04T12:00:59+08:00');
    const clock = createClock(f.deps);
    const got: string[] = [];
    const offA = clock.subscribe(() => {
      got.push('a');
      offA();
    });
    clock.subscribe(() => got.push('b'));
    clock.subscribe(() => got.push('c'));
    f.advance(1_000 + TICK_SLACK_MS);
    expect(got).toEqual(['a', 'b', 'c']);
    f.advance(MINUTE_MS);
    expect(got).toEqual(['a', 'b', 'c', 'b', 'c']);
  });
});
