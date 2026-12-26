/**
 * 場地頁「近期休市」（src/lib/closures.ts，APP_SPEC §4.4「未來 60 天內的休市：1/25–2/2 春節休市」）。
 * 畫面上真的列得出來、「今天休市」徽章：e2e `venue-closures.spec.ts`。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { CLOSURE_REASONS } from '@/constants/kinds';
import {
  CLOSURE_WINDOW_DAYS,
  closureLine,
  closureLines,
  compareClosurePeriods,
  isClosureInWindow,
  parseClosureRange,
  sharedClosureNote,
  sharedClosureNoteText,
  upcomingClosures,
} from '@/lib/closures';
import type { ClosureReason, VenueClosure } from '@/types/domain';

function closure(id: string, from: string | null, until: string | null, extra: Partial<VenueClosure> = {}): VenueClosure {
  return { id, from, until, reason: 'other', note: null, source: null, ...extra };
}

describe('parseClosureRange：資料庫的 daterange 文字 → [from, until)', () => {
  it('一般的 [)：開始日含、結束日不含，照原樣', () => {
    expect(parseClosureRange('[2027-02-05,2027-02-10)')).toEqual({ from: '2027-02-05', until: '2027-02-10' });
  });

  it('沒有結束日／沒有開始日／兩個都沒有', () => {
    expect(parseClosureRange('[2027-02-05,)')).toEqual({ from: '2027-02-05', until: null });
    expect(parseClosureRange('(,2027-02-10)')).toEqual({ from: null, until: '2027-02-10' });
    expect(parseClosureRange('(,)')).toEqual({ from: null, until: null });
  });

  it('infinity 與沒寫一樣（直接寫 SQL 的 daterange(…, \'infinity\')）', () => {
    expect(parseClosureRange('[2027-02-05,infinity)')).toEqual({ from: '2027-02-05', until: null });
    expect(parseClosureRange('[-infinity,2027-02-10)')).toEqual({ from: null, until: '2027-02-10' });
    expect(parseClosureRange('[-infinity,infinity)')).toEqual({ from: null, until: null });
    // 方向反了（結束日 -infinity、開始日 infinity）是讀不懂，不是「沒有限制」
    expect(parseClosureRange('[infinity,)')).toBeNull();
    expect(parseClosureRange('(,-infinity)')).toBeNull();
  });

  it('( 與 ] 照意思換算：開始日不含加一天、結束日含加一天（跨月、跨年）', () => {
    expect(parseClosureRange('(2027-02-04,2027-02-09]')).toEqual({ from: '2027-02-05', until: '2027-02-10' });
    expect(parseClosureRange('(2026-12-31,2027-01-31]')).toEqual({ from: '2027-01-01', until: '2027-02-01' });
    // 只有一天：(2/4,2/5] ＝ 2/5 當天
    expect(parseClosureRange('(2027-02-04,2027-02-05]')).toEqual({ from: '2027-02-05', until: '2027-02-06' });
  });

  it('前後空白不影響', () => {
    expect(parseClosureRange('  [2027-02-05,2027-02-10)\n')).toEqual({ from: '2027-02-05', until: '2027-02-10' });
  });

  it('讀不懂回 null（整筆不用），不是「沒有開始日也沒有結束日」＝一直休市', () => {
    for (const bad of [
      'empty',
      '',
      '[]',
      '2027-02-05',
      '[2027-02-05]',
      '[2027-02-05;2027-02-10)',
      '["2027-02-05","2027-02-10")',
      '[2027/02/05,2027/02/10)',
      '[2027-2-5,2027-2-10)',
      '{2027-02-05,2027-02-10}',
    ]) {
      expect(parseClosureRange(bad)).toBeNull();
    }
    for (const notString of [null, undefined, 20270205, {}, ['2027-02-05', '2027-02-10'], true]) {
      expect(parseClosureRange(notString)).toBeNull();
    }
  });

  it('不存在的日期回 null（不進位成別的日子）', () => {
    expect(parseClosureRange('[2027-02-30,2027-03-05)')).toBeNull();
    expect(parseClosureRange('[2027-02-05,2027-13-01)')).toBeNull();
    expect(parseClosureRange('[2026-02-29,)')).toBeNull(); // 2026 不是閏年
    expect(parseClosureRange('[2028-02-29,2028-03-01)')).toEqual({ from: '2028-02-29', until: '2028-03-01' }); // 2028 是
  });

  it('開始不早於結束（空的期間）回 null', () => {
    expect(parseClosureRange('[2027-02-10,2027-02-05)')).toBeNull();
    expect(parseClosureRange('[2027-02-05,2027-02-05)')).toBeNull();
    expect(parseClosureRange('(2027-02-04,2027-02-05)')).toBeNull(); // 換算後 [2/5,2/5)
  });
});

describe('upcomingClosures：只列和「今天起 60 天」重疊的', () => {
  const TODAY = '2026-12-04';
  const ids = (list: VenueClosure[]) => upcomingClosures(list, TODAY).map((c) => c.id);

  it('60 天', () => {
    expect(CLOSURE_WINDOW_DAYS).toBe(60);
  });

  it('昨天結束的不列；今天是最後一天的列；正在休市的列', () => {
    expect(ids([closure('ended', '2026-11-30', '2026-12-04')])).toEqual([]);
    expect(ids([closure('last-day', '2026-11-30', '2026-12-05')])).toEqual(['last-day']);
    expect(ids([closure('ongoing', '2026-12-01', '2026-12-08')])).toEqual(['ongoing']);
    expect(ids([closure('today', '2026-12-04', '2026-12-05')])).toEqual(['today']);
  });

  it('第 59 天開始的列（2/1）；第 60 天開始的不列（2/2）', () => {
    expect(ids([closure('day59', '2027-02-01', '2027-02-03')])).toEqual(['day59']);
    expect(ids([closure('day60', '2027-02-02', '2027-02-03')])).toEqual([]);
    expect(ids([closure('far', '2027-06-01', '2027-06-02')])).toEqual([]);
  });

  it('沒有開始日（已經在休市）、沒有結束日（恢復日期未定）、兩個都沒有：只要和這 60 天重疊就列', () => {
    expect(ids([closure('no-from', null, '2026-12-10')])).toEqual(['no-from']);
    expect(ids([closure('no-from-ended', null, '2026-12-04')])).toEqual([]);
    expect(ids([closure('no-until', '2027-01-15', null)])).toEqual(['no-until']);
    expect(ids([closure('no-until-far', '2027-03-01', null)])).toEqual([]);
    expect(ids([closure('no-until-started', '2026-10-01', null)])).toEqual(['no-until-started']);
    expect(ids([closure('forever', null, null)])).toEqual(['forever']);
  });

  it('依開始日排序（沒有開始日的最前面）；開始日一樣看結束日（沒有結束日的最後）', () => {
    expect(
      ids([
        closure('jan20', '2027-01-20', '2027-01-21'),
        closure('no-until', '2027-01-15', null),
        closure('dec10-long', '2026-12-10', '2026-12-20'),
        closure('dec10-short', '2026-12-10', '2026-12-11'),
        closure('no-from', null, '2026-12-06'),
        closure('dec10-open', '2026-12-10', null),
      ]),
    ).toEqual(['no-from', 'dec10-short', 'dec10-long', 'dec10-open', 'no-until', 'jan20']);
  });

  it('不改動傳進來的陣列（快取裡的資料）', () => {
    const list = [closure('b', '2027-01-20', '2027-01-21'), closure('a', '2026-12-10', '2026-12-11')];
    upcomingClosures(list, TODAY);
    expect(list.map((c) => c.id)).toEqual(['b', 'a']);
  });
});

describe('closureLines：每一行寫什麼、VoiceOver 念什麼', () => {
  const one = (c: VenueClosure, today: string) => closureLines([c], today)[0];

  it('同一年：「2/5（五）–2/9（二） 春節休市」，畫面寫最後一天（結束日不含）', () => {
    const line = one(closure('c', '2027-02-05', '2027-02-10', { reason: 'lunar_new_year' }), '2027-01-10');
    expect(line.text).toBe('2/5（五）–2/9（二） 春節休市');
    expect(line.accessibilityLabel).toBe('春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日');
  });

  it('不是今年：寫年份「2027/01/20（三）」（12 月看到「1/20」要自己想是哪一年）', () => {
    const line = one(closure('c', '2027-01-20', '2027-01-21'), '2026-12-04');
    expect(line.text).toBe('2027/01/20（三） 休市');
    expect(line.accessibilityLabel).toBe('休市，2027 年 1 月 20 日');
  });

  it('只有一天：只寫一個日期', () => {
    expect(one(closure('c', '2027-01-20', '2027-01-21'), '2027-01-10').text).toBe('1/20（三） 休市');
  });

  it('跨年：今年的寫月日、明年的寫年份', () => {
    expect(one(closure('c', '2026-12-31', '2027-01-02', { reason: 'festival' }), '2026-12-04').text).toBe(
      '12/31（四）–2027/01/01（五） 節慶休市',
    );
  });

  it('不是今年的一段：同一年的年份只寫一次「2027/02/05（五）–02/09（二）」；跨到後年兩邊都寫', () => {
    const line = (from: string, until: string) => one(closure('c', from, until, { reason: 'lunar_new_year' }), '2026-12-20').text;
    expect(line('2027-02-05', '2027-02-10')).toBe('2027/02/05（五）–02/09（二） 春節休市');
    expect(closureLine(closure('c', '2027-12-31', '2028-01-03'), '2026-12-20').text).toBe('2027/12/31（五）–2028/01/02（日） 休市');
  });

  it('沒有結束日：「2/5（五）起 整修休市，恢復日期未定」', () => {
    const line = one(closure('c', '2027-02-05', null, { reason: 'renovation' }), '2027-01-10');
    expect(line.text).toBe('2/5（五）起 整修休市，恢復日期未定');
    expect(line.accessibilityLabel).toBe('整修休市，2027 年 2 月 5 日起，恢復日期未定');
  });

  it('沒有開始日：「颱風休市到 12/6（日）為止」', () => {
    const line = one(closure('c', null, '2026-12-07', { reason: 'typhoon' }), '2026-12-04');
    expect(line.text).toBe('颱風休市到 12/6（日）為止');
    expect(line.accessibilityLabel).toBe('颱風休市，到 2026 年 12 月 6 日為止');
  });

  it('兩個都沒有：「整修休市，恢復日期未定」', () => {
    const line = one(closure('c', null, null, { reason: 'renovation' }), '2026-12-04');
    expect(line.text).toBe('整修休市，恢復日期未定');
    expect(line.accessibilityLabel).toBe('整修休市，恢復日期未定');
  });

  it('五種原因各自的寫法', () => {
    const texts = (['lunar_new_year', 'typhoon', 'renovation', 'festival', 'other'] as ClosureReason[]).map(
      (reason) => one(closure('c', '2027-01-20', '2027-01-21', { reason }), '2027-01-10').text,
    );
    expect(texts).toEqual([
      '1/20（三） 春節休市',
      '1/20（三） 颱風休市',
      '1/20（三） 整修休市',
      '1/20（三） 節慶休市',
      '1/20（三） 休市',
    ]);
  });

  it('認不得的原因（資料庫新增了 App 還不認得的值）寫「休市」，不顯示 undefined', () => {
    const line = one(closure('c', '2027-01-20', '2027-01-21', { reason: 'earthquake' as ClosureReason }), '2027-01-10');
    expect(line.text).toBe('1/20（三） 休市');
    expect(line.accessibilityLabel).not.toContain('undefined');
  });

  it('說明去頭尾空白、接在 VoiceOver 後面一起念；只有空白當沒有', () => {
    const withNote = one(
      closure('c', '2027-02-05', '2027-02-10', { reason: 'lunar_new_year', note: '  除夕到初四休市，初五起照常營業 ' }),
      '2027-01-10',
    );
    expect(withNote.note).toBe('除夕到初四休市，初五起照常營業');
    expect(withNote.accessibilityLabel).toBe(
      '春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日，除夕到初四休市，初五起照常營業',
    );
    const blank = one(closure('c', '2027-02-05', '2027-02-10', { note: '   ' }), '2027-01-10');
    expect(blank.note).toBeNull();
    expect(blank.accessibilityLabel).toBe('休市，2027 年 2 月 5 日到 2027 年 2 月 9 日');
  });

  it('只列 60 天內的、照日期排；沒有要列的是空陣列（畫面整塊不出現）', () => {
    const list = [
      closure('next-year', '2027-12-01', '2027-12-02'),
      closure('feb', '2027-02-05', '2027-02-10', { reason: 'lunar_new_year' }),
      closure('jan', '2027-01-20', '2027-01-21'),
      closure('old', '2026-02-16', '2026-02-21', { reason: 'lunar_new_year' }),
    ];
    expect(closureLines(list, '2027-01-10').map((l) => [l.id, l.text])).toEqual([
      ['jan', '1/20（三） 休市'],
      ['feb', '2/5（五）–2/9（二） 春節休市'],
    ]);
    expect(closureLines(list, '2027-02-10')).toEqual([]);
    expect(closureLines([], '2027-01-10')).toEqual([]);
  });
});

describe('sharedClosureNote：每一段的說明都一樣時，畫面只在最後寫一次', () => {
  const NOTE = '臺北市市場處公布的 2027 年公有市場休市日；部分市場略有不同，請先問市場自治會。';
  const TODAY = '2026-12-26';
  /** 臺北市公有市場 2027 年休市日裡今天起 60 天內的五段 */
  const taipei = (notes: readonly (string | null)[]) =>
    closureLines(
      [
        closure('jan7', '2027-01-07', '2027-01-08', { note: notes[0] }),
        closure('jan21', '2027-01-21', '2027-01-22', { note: notes[1] }),
        closure('new-year', '2027-02-06', '2027-02-11', { reason: 'lunar_new_year', note: notes[2] }),
        closure('feb14', '2027-02-14', '2027-02-16', { note: notes[3] }),
        closure('feb21', '2027-02-21', '2027-02-23', { note: notes[4] }),
      ],
      TODAY,
    );

  it('五段同一句：回傳那句（前後空白不算不同）；念法不帶說明，不會把同一句念五遍', () => {
    const lines = taipei([NOTE, ` ${NOTE} `, NOTE, NOTE, NOTE]);
    expect(sharedClosureNote(lines)).toBe(NOTE);
    expect(sharedClosureNoteText(NOTE, lines.length)).toBe(`說明（以上 5 段都適用）：${NOTE}`);
    expect(lines.map((l) => l.spoken)).toEqual([
      '休市，2027 年 1 月 7 日',
      '休市，2027 年 1 月 21 日',
      '春節休市，2027 年 2 月 6 日到 2027 年 2 月 10 日',
      '休市，2027 年 2 月 14 日到 2027 年 2 月 15 日',
      '休市，2027 年 2 月 21 日到 2027 年 2 月 22 日',
    ]);
    for (const l of lines) expect(l.accessibilityLabel).toBe(`${l.spoken}，${NOTE}`);
  });

  it('有一段不同、有一段沒寫：不合併（寫成「都適用」會把一段的說明套到別的日子上）', () => {
    expect(sharedClosureNote(taipei([NOTE, NOTE, '除夕到初四休市', NOTE, NOTE]))).toBeNull();
    expect(sharedClosureNote(taipei([NOTE, null, NOTE, NOTE, NOTE]))).toBeNull();
    expect(sharedClosureNote(taipei([null, NOTE, NOTE, NOTE, NOTE]))).toBeNull();
  });

  it('只有一段、都沒寫說明、沒有休市：null（說明照舊寫在那一段下面）', () => {
    expect(sharedClosureNote(taipei([NOTE, NOTE, NOTE, NOTE, NOTE]).slice(0, 1))).toBeNull();
    expect(sharedClosureNote(taipei([null, null, null, '  ', null]))).toBeNull();
    expect(sharedClosureNote([])).toBeNull();
  });
});

describe('closureLine、isClosureInWindow、compareClosurePeriods：場地頁與管理頁共用', () => {
  it('closureLine 不看 60 天：太遠的也寫得出來（要不要列由呼叫的人決定；管理頁列出所有還沒結束的）', () => {
    const far = closure('far', '2027-12-01', '2027-12-04', { reason: 'festival', note: ' 跨年晚會 ' });
    expect(closureLines([far], '2027-01-10')).toEqual([]);
    expect(closureLine(far, '2027-01-10')).toEqual({
      id: 'far',
      text: '12/1（三）–12/3（五） 節慶休市',
      parts: ['12/1（三）–', '12/3（五） ', '節慶休市'],
      note: '跨年晚會',
      spoken: '節慶休市，2027 年 12 月 1 日到 2027 年 12 月 3 日',
      accessibilityLabel: '節慶休市，2027 年 12 月 1 日到 2027 年 12 月 3 日，跨年晚會',
    });
  });

  it('parts：每種寫法都在日期與原因前面切開，接起來就是 text；日期、原因自己不會被切斷', () => {
    const parts = (from: string | null, until: string | null, reason: ClosureReason, today = '2026-12-26') => {
      const line = closureLine(closure('p', from, until, { reason }), today);
      expect(line.parts.join('')).toBe(line.text);
      return line.parts;
    };
    expect(parts('2027-02-06', '2027-02-11', 'lunar_new_year')).toEqual(['2027/02/06（六）–', '02/10（三） ', '春節休市']);
    expect(parts('2026-12-31', '2027-01-04', 'other')).toEqual(['12/31（四）–', '2027/01/03（日） ', '休市']);
    expect(parts('2027-01-07', '2027-01-08', 'other')).toEqual(['2027/01/07（四） ', '休市']);
    expect(parts('2027-01-07', null, 'renovation')).toEqual(['2027/01/07（四）起 ', '整修休市，恢復日期未定']);
    expect(parts(null, '2027-01-08', 'typhoon')).toEqual(['颱風休市到 ', '2027/01/07（四）為止']);
    expect(parts(null, null, 'other')).toEqual(['休市，恢復日期未定']);
    // 原因的字裡沒有空白與「–」：多了就會在原因中間切開
    for (const { label } of Object.values(CLOSURE_REASONS)) expect(label).not.toMatch(/[– ]/);
  });

  it('isClosureInWindow 與場地頁列不列同一個判斷（今天起 60 天，含正在休市的）', () => {
    const today = '2027-01-10';
    const cases = [
      closure('ended-yesterday', '2027-01-01', '2027-01-10'),
      closure('ends-today', '2027-01-01', '2027-01-11'),
      closure('day-59', '2027-03-10', '2027-03-11'),
      closure('day-60', '2027-03-11', '2027-03-12'),
      closure('open', null, null),
    ];
    expect(cases.filter((c) => isClosureInWindow(c, today)).map((c) => c.id)).toEqual(['ends-today', 'day-59', 'open']);
    expect(upcomingClosures(cases, today).map((c) => c.id).sort()).toEqual(['day-59', 'ends-today', 'open']);
  });

  it('compareClosurePeriods：沒有開始日的最前面；開始日一樣，沒有結束日的排後面', () => {
    const sorted = [
      closure('b', '2027-02-05', null),
      closure('a2', '2027-02-05', '2027-02-10'),
      closure('none', null, '2027-01-20'),
      closure('a1', '2027-01-05', '2027-01-06'),
    ].sort(compareClosurePeriods);
    expect(sorted.map((c) => c.id)).toEqual(['none', 'a1', 'a2', 'b']);
    expect(compareClosurePeriods(closure('x', '2027-01-01', null), closure('y', '2027-01-01', null))).toBe(0);
  });
});

describe('休市原因的中文', () => {
  it('資料庫 closure_reason 的每個值都有中文，沒有多出資料庫沒有的值', () => {
    const dir = join(__dirname, '../../../supabase/migrations');
    const sql = readFileSync(join(dir, '20261130000005_venues.sql'), 'utf8');
    const enumBody = /create type public\.closure_reason as enum \(([^)]*)\)/.exec(sql)?.[1] ?? '';
    const dbReasons = [...enumBody.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
    expect(dbReasons).toHaveLength(5);
    expect(Object.keys(CLOSURE_REASONS).sort()).toEqual(dbReasons);
    // 之後的 migration 若加了新原因（alter type … add value），這裡會失敗，提醒一起加中文
    const all = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n');
    expect(all).not.toMatch(/alter type public\.closure_reason/);
  });

  it('文字互不重複、都有「休市」兩個字（「2/5（五） 春節」看不出是休市）', () => {
    const labels = Object.values(CLOSURE_REASONS).map((r) => r.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const label of labels) expect(label).toMatch(/休市$/);
  });
});
