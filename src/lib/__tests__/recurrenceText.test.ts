/**
 * 營業日文字解析（CSV 匯入「營業日」欄）：
 * - 讀得回 CSV 匯出檔的每一種寫法（formatRecurrence 的輸出，全部組合跑一遍）
 * - 手打常見的寫法、會讓人誤會的寫法回錯誤
 * - 輸出永遠是伺服器 normalize_recurrence 的固定寫法（排序、去重、7 天＝每天、公休不到 7 天）
 */
import { describe, expect, it } from '@jest/globals';

import { parseRecurrenceText, toRecurrence, type ImportRecurrence } from '@/lib/recurrenceText';
import { formatRecurrence } from '@/lib/schedule';
import type { IsoWeekday } from '@/types/domain';

const ALL_DAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];

/** 星期的所有非空組合（127 種） */
function weekdaySubsets(): IsoWeekday[][] {
  const out: IsoWeekday[][] = [];
  for (let mask = 1; mask < 128; mask += 1) out.push(ALL_DAYS.filter((d) => (mask & (1 << (d - 1))) !== 0));
  return out;
}

const isSortedUnique = (xs: readonly number[], lo: number, hi: number) =>
  xs.every((x, i) => Number.isInteger(x) && x >= lo && x <= hi && (i === 0 || x > (xs[i - 1] as number)));

/** 與伺服器 is_valid_recurrence＋normalize_recurrence 相同的條件（整理過的寫法才算） */
function isServerNormalized(v: ImportRecurrence): boolean {
  switch (v.kind) {
    case 'weekly':
      return Object.keys(v).length === 2 && v.byday.length >= 1 && v.byday.length <= 6 && isSortedUnique(v.byday, 1, 7);
    case 'daily':
      if (v.except_byday === undefined) return Object.keys(v).length === 1;
      return v.except_byday.length >= 1 && v.except_byday.length <= 6 && isSortedUnique(v.except_byday, 1, 7);
    case 'lunar_monthly':
      return Object.keys(v).length === 2 && v.days.length >= 1 && isSortedUnique(v.days, 1, 30);
    case 'irregular':
      return Object.keys(v).length === 2 && v.note.trim() === v.note && v.note.length > 0 && Array.from(v.note).length <= 100;
    case 'unknown':
      return Object.keys(v).length === 1;
  }
}

function ok(text: string): ImportRecurrence {
  const r = parseRecurrenceText(text);
  if (!r.ok) throw new Error(`「${text}」應該看得懂，結果：${r.error}`);
  expect(isServerNormalized(r.value)).toBe(true);
  return r.value;
}

function err(text: string): string {
  const r = parseRecurrenceText(text);
  if (r.ok) throw new Error(`「${text}」應該是錯誤，結果：${JSON.stringify(r.value)}`);
  return r.error;
}

describe('讀回 CSV 匯出檔的寫法（formatRecurrence 的輸出）', () => {
  it('每週固定星期：127 種組合全部讀回原本的星期（7 天＝每天）', () => {
    for (const days of weekdaySubsets()) {
      const text = formatRecurrence({ kind: 'weekly', byday: days });
      const expected: ImportRecurrence = days.length === 7 ? { kind: 'daily' } : { kind: 'weekly', byday: days };
      expect({ text, value: ok(text) }).toEqual({ text, value: expected });
      // 預覽的寫法與匯出檔一樣（看到的就是會存的）
      expect(formatRecurrence(toRecurrence(ok(text)))).toBe(text);
    }
  });

  it('每天、每天（某幾天公休）：公休 1–6 天的所有組合', () => {
    expect(ok(formatRecurrence({ kind: 'daily' }))).toEqual({ kind: 'daily' });
    expect(ok(formatRecurrence({ kind: 'daily', exceptByday: [] }))).toEqual({ kind: 'daily' });
    let checked = 0;
    for (const days of weekdaySubsets()) {
      const text = formatRecurrence({ kind: 'daily', exceptByday: days });
      if (days.length === 7) {
        expect(err(text)).toBe('每天都公休等於沒有營業，請確認營業日');
        continue;
      }
      expect({ text, value: ok(text) }).toEqual({ text, value: { kind: 'daily', except_byday: days } });
      expect(formatRecurrence(toRecurrence(ok(text)))).toBe(text);
      checked += 1;
    }
    expect(checked).toBe(126);
  });

  it('農曆：初一到三十每一天、所有兩天的組合、整個月', () => {
    const sets: number[][] = [];
    for (let a = 1; a <= 30; a += 1) {
      sets.push([a]);
      for (let b = a + 1; b <= 30; b += 1) sets.push([a, b]);
    }
    sets.push(Array.from({ length: 30 }, (_, i) => i + 1));
    sets.push([1, 2, 10, 11, 19, 20, 21, 29, 30]);
    for (const days of sets) {
      const text = formatRecurrence({ kind: 'lunar_monthly', days });
      expect({ text, value: ok(text) }).toEqual({ text, value: { kind: 'lunar_monthly', days } });
      expect(formatRecurrence(toRecurrence(ok(text)))).toBe(text);
    }
    expect(sets.length).toBe(30 + 435 + 2);
  });

  it('不定期：說明一字不差讀回（括號、全形字、說明本身不成對的括號）', () => {
    const notes = [
      '依廟方公告',
      '依廟方公告（颱風天不擺）',
      '（暫定）',
      '依公告）',
      '（依公告',
      'ＡＢＣ　全形',
      '每月第一個週六',
      '17:00 後開始，依公告',
      'a'.repeat(100),
      '𠮷'.repeat(100), // 罕用字（UTF-16 兩個單位）以「字」計
    ];
    for (const note of notes) {
      const text = formatRecurrence({ kind: 'irregular', note });
      expect({ text, value: ok(text) }).toEqual({ text, value: { kind: 'irregular', note } });
      expect(formatRecurrence(toRecurrence(ok(text)))).toBe(text);
    }
  });
});

describe('手打的寫法', () => {
  it.each<[string, ImportRecurrence]>([
    ['週六、日', { kind: 'weekly', byday: [6, 7] }],
    ['六日', { kind: 'weekly', byday: [6, 7] }],
    ['每週六日', { kind: 'weekly', byday: [6, 7] }],
    ['星期六、星期日', { kind: 'weekly', byday: [6, 7] }],
    ['禮拜六日', { kind: 'weekly', byday: [6, 7] }],
    ['拜六、拜日', { kind: 'weekly', byday: [6, 7] }],
    ['週六 週日', { kind: 'weekly', byday: [6, 7] }],
    ['週六,週日', { kind: 'weekly', byday: [6, 7] }],
    ['週六／週日', { kind: 'weekly', byday: [6, 7] }],
    ['週六和週日', { kind: 'weekly', byday: [6, 7] }],
    ['週日、週六', { kind: 'weekly', byday: [6, 7] }],
    ['週六、、週日', { kind: 'weekly', byday: [6, 7] }],
    ['周一至周五', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週一到五', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週一～週五', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週一－週五', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週一—週五', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['一至五', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週1-5', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週１～５', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週1、3、5', { kind: 'weekly', byday: [1, 3, 5] }],
    ['週五至週一', { kind: 'weekly', byday: [1, 5, 6, 7] }],
    ['週三至週三', { kind: 'weekly', byday: [3] }],
    ['一三五', { kind: 'weekly', byday: [1, 3, 5] }],
    ['每週三', { kind: 'weekly', byday: [3] }],
    ['逢週三', { kind: 'weekly', byday: [3] }],
    ['每逢週三', { kind: 'weekly', byday: [3] }],
    ['週天', { kind: 'weekly', byday: [7] }],
    ['平日', { kind: 'weekly', byday: [1, 2, 3, 4, 5] }],
    ['週末', { kind: 'weekly', byday: [6, 7] }],
    ['每逢假日', { kind: 'weekly', byday: [6, 7] }],
    ['週休二日', { kind: 'weekly', byday: [6, 7] }],
    ['平日、週日', { kind: 'weekly', byday: [1, 2, 3, 4, 5, 7] }],
    ['週六日營業', { kind: 'weekly', byday: [6, 7] }],
    ['週一至週日', { kind: 'daily' }],
    ['平日、週末', { kind: 'daily' }],
    ['每日', { kind: 'daily' }],
    ['天天', { kind: 'daily' }],
    ['全年無休', { kind: 'daily' }],
    ['每天營業', { kind: 'daily' }],
    ['每天(週一公休)', { kind: 'daily', except_byday: [1] }],
    ['每天，週一公休', { kind: 'daily', except_byday: [1] }],
    ['週一公休', { kind: 'daily', except_byday: [1] }],
    ['每週一公休', { kind: 'daily', except_byday: [1] }],
    ['週一休息', { kind: 'daily', except_byday: [1] }],
    ['週一、二休', { kind: 'daily', except_byday: [1, 2] }],
    ['週三休市', { kind: 'daily', except_byday: [3] }],
    ['公休：週一', { kind: 'daily', except_byday: [1] }],
    ['每天（公休日週一）', { kind: 'daily', except_byday: [1] }],
    ['每天（除週一）', { kind: 'daily', except_byday: [1] }],
    ['除了週一以外', { kind: 'daily', except_byday: [1] }],
    ['週一除外', { kind: 'daily', except_byday: [1] }],
    ['初一、十五', { kind: 'lunar_monthly', days: [1, 15] }],
    ['初一十五', { kind: 'lunar_monthly', days: [1, 15] }],
    ['每月初一、十五', { kind: 'lunar_monthly', days: [1, 15] }],
    ['農曆初一、十五', { kind: 'lunar_monthly', days: [1, 15] }],
    ['陰曆每月初二、十六', { kind: 'lunar_monthly', days: [2, 16] }],
    ['初一、十五（農曆）', { kind: 'lunar_monthly', days: [1, 15] }],
    ['農曆 1、15 日', { kind: 'lunar_monthly', days: [1, 15] }],
    ['農曆１５號', { kind: 'lunar_monthly', days: [15] }],
    ['農曆十五、初一、十五', { kind: 'lunar_monthly', days: [1, 15] }],
    ['農曆二十、廿、二十五、廿九、三十', { kind: 'lunar_monthly', days: [20, 25, 29, 30] }],
    ['農曆十、十一', { kind: 'lunar_monthly', days: [10, 11] }],
    ['農曆初十', { kind: 'lunar_monthly', days: [10] }],
    ['農曆每月三日', { kind: 'lunar_monthly', days: [3] }],
    ['農曆初一和十五', { kind: 'lunar_monthly', days: [1, 15] }],
    ['不定期(依公告)', { kind: 'irregular', note: '依公告' }],
    ['不定期，依廟方公告', { kind: 'irregular', note: '依廟方公告' }],
    ['不定期：看天氣', { kind: 'irregular', note: '看天氣' }],
    ['不定期 依公告', { kind: 'irregular', note: '依公告' }],
    ['不固定（看天氣）', { kind: 'irregular', note: '看天氣' }],
    ['  不定期（ 依公告 ）  ', { kind: 'irregular', note: '依公告' }],
    ['不定期（依公告）（颱風停）', { kind: 'irregular', note: '依公告）（颱風停' }],
  ])('%s', (text, expected) => {
    expect(ok(text)).toEqual(expected);
  });

  it('「不定期（A）（B）」存成 A）（B，但顯示回來和原文一樣', () => {
    expect(formatRecurrence(toRecurrence(ok('不定期（依公告）（颱風停）')))).toBe('不定期（依公告）（颱風停）');
  });

  it('全形、半形括號混用也讀得懂', () => {
    expect(ok('每天（週一公休)')).toEqual({ kind: 'daily', except_byday: [1] });
    expect(ok('不定期(依公告）')).toEqual({ kind: 'irregular', note: '依公告' });
  });
});

describe('還不知道哪幾天', () => {
  it('匯出的寫法讀得回來；手打常見的說法也算', () => {
    const text = formatRecurrence({ kind: 'unknown' });
    expect(text).toBe('營業日未提供');
    expect(ok(text)).toEqual({ kind: 'unknown' });
    expect(formatRecurrence(toRecurrence(ok(text)))).toBe(text);
    for (const raw of ['未提供', ' 未提供 ', '未知', '不知道', '還不知道', '不詳', '不明', '待查', '營業日不詳']) {
      expect({ raw, value: ok(raw) }).toEqual({ raw, value: { kind: 'unknown' } });
    }
  });

  it('整格就是「不知道」才算；夾在別的字裡照舊回錯誤或照原本的意思讀', () => {
    expect(err('週六未提供')).toMatch(/營業日/);
    expect(ok('不定期（待查）')).toEqual({ kind: 'irregular', note: '待查' });
  });

  it('空白不當成「不知道」：可能是漏填，錯誤訊息要寫怎麼表示還不知道', () => {
    expect(err('')).toContain('還不知道哪幾天就寫「未提供」');
  });
});

describe('看不懂、會讓人誤會的寫法回錯誤', () => {
  it('空白', () => {
    expect(err('')).toMatch(/^缺少營業日/);
    expect(err('   ')).toMatch(/^缺少營業日/);
    expect(err('　')).toMatch(/^缺少營業日/);
  });

  it('換行、控制字元', () => {
    expect(err('週六\n週日')).toBe('營業日不能有換行');
    expect(err('週六\t週日')).toBe('營業日不能有換行');
    expect(err('不定期（依公告\n颱風停）')).toBe('營業日不能有換行');
  });

  it('時間寫在營業日欄', () => {
    for (const t of ['17:00-23:00', '週六 17:00', '週六１７：００', '週六晚上', '每天早上', '週六5點']) {
      expect(err(t)).toBe('營業日這一欄只寫哪幾天；時間請寫在「開始時間」「結束時間」欄');
    }
  });

  it('不定期沒有說明、說明太長', () => {
    expect(err('不定期')).toBe('不定期的時段請在括號裡寫一句說明，例：不定期（依廟方公告）');
    expect(err('不定期（）')).toBe('不定期的時段請在括號裡寫一句說明，例：不定期（依廟方公告）');
    expect(err('不定期：')).toBe('不定期的時段請在括號裡寫一句說明，例：不定期（依廟方公告）');
    expect(err(`不定期（${'字'.repeat(101)}）`)).toBe('不定期的說明最多 100 字（現在 101 字）');
  });

  it('沒有「週」的數字不當星期（可能是每月幾號）', () => {
    expect(err('1-5')).toMatch(/^營業日「1-5」看不懂/);
    expect(err('6、7')).toMatch(/看不懂/);
  });

  it('星期寫錯', () => {
    for (const t of ['週八', '週0', '週12', '週一至', '至週五', '每週', '週', 'abc', '週一至週五(週六日)', '營業']) {
      expect(err(t)).toMatch(/看不懂/);
    }
  });

  it('國定假日、連假', () => {
    for (const t of ['週六、日及國定假日', '國定假日', '每天（國定假日公休）', '寒暑假', '連假']) {
      expect(err(t)).toBe('國定假日、連假這類日子沒辦法存成營業日（只能存星期）：營業日寫星期就好，其他情況寫在「備註」');
    }
  });

  it('國曆每月幾號、每月第幾個週六', () => {
    for (const t of ['每月15日', '每月十五', '每個月5號', '15號', '每月第一個週六']) {
      expect(err(t)).toMatch(/^「每月幾號」「每月第幾個週六」這類寫法沒辦法存成固定營業日/);
    }
  });

  it('農曆日看不懂、超出初一到三十、和星期混在一起', () => {
    expect(err('農曆')).toBe('請寫農曆每月的哪幾天，例：農曆每月初一、十五');
    expect(err('農曆每月31日')).toBe('農曆日只有初一到三十（「31日」不行）');
    expect(err('農曆0')).toBe('農曆日只有初一到三十（「0」不行）');
    expect(err('農曆115')).toBe('農曆日只有初一到三十（「115」不行）');
    expect(err('農曆初一到初五')).toMatch(/^農曆日「初一到初五」看不懂，請一天一天列出/);
    expect(err('農曆每週六')).toBe('一個時段只能有一種營業日（每週固定星期、農曆固定日、不定期三選一）；兩種都有請分成兩列');
    expect(err('初一、十五及週六')).toMatch(/^一個時段只能有一種營業日/);
  });

  it('公休日看不懂、每天都公休', () => {
    expect(err('週八公休')).toBe('公休日「週八」看不懂，例：每天（週一公休）、每天（週一、三公休）');
    expect(err('公休')).toMatch(/^公休日「公」看不懂/);
    expect(err('每天（週一至週日公休）')).toBe('每天都公休等於沒有營業，請確認營業日');
  });

  it('錯誤訊息引用的原文太長時截斷', () => {
    const e = err(`週${'八'.repeat(40)}`);
    expect(e).toContain(`週${'八'.repeat(19)}…`);
    expect(e).not.toContain('八'.repeat(20));
  });
});

describe('任意輸入都不會拋錯，看得懂的一定是伺服器收的固定寫法', () => {
  it('隨機組合 3,000 次', () => {
    const alphabet = Array.from('週一二三四五六日天七八九十至到~-、,()（）農曆初廿公休除外每月號平末假不定期營業1357 ：');
    let seed = 20261204;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    let accepted = 0;
    for (let i = 0; i < 3000; i += 1) {
      const len = 1 + Math.floor(rand() * 10);
      let text = '';
      for (let j = 0; j < len; j += 1) text += alphabet[Math.floor(rand() * alphabet.length)];
      const r = parseRecurrenceText(text);
      if (r.ok) {
        accepted += 1;
        expect({ text, normalized: isServerNormalized(r.value) }).toEqual({ text, normalized: true });
      } else {
        expect(r.error.length).toBeGreaterThan(0);
      }
    }
    // 有讀得懂、也有看不懂的（確認隨機輸入真的有測到兩邊）
    expect(accepted).toBeGreaterThan(50);
    expect(accepted).toBeLessThan(3000);
  });
});
