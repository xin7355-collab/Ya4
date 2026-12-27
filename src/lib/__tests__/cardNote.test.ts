import { describe, expect, it } from '@jest/globals';

import { cardNote } from '@/lib/cardNote';

/** 中文算 1、英數與半形算 0.55：和 cardNote 用的同一把尺，測試自己量一次 */
const width = (s: string) => Array.from(s).reduce((n, ch) => n + (ch < '\u2000' ? 0.55 : 1), 0);

describe('卡片上的現況（場地說明的開頭）', () => {
  it('沒有說明、只有空白：不寫', () => {
    expect(cardNote(null)).toBeNull();
    expect(cardNote(undefined)).toBeNull();
    expect(cardNote('')).toBeNull();
    expect(cardNote('  \n ')).toBeNull();
  });

  it('兩行放得下的整段寫，結尾的句號不寫、不加「…」', () => {
    expect(cardNote('市場正在改建。')).toBe('市場正在改建');
    expect(cardNote('這裡是成功市場改建期間的中繼市場。新市場還在施工。')).toBe(
      '這裡是成功市場改建期間的中繼市場。新市場還在施工',
    );
  });

  it('換行、連續空白當成一個空格', () => {
    expect(cardNote('  市場正在改建\n\n 預計 2028 年完工  ')).toBe('市場正在改建 預計 2028 年完工');
  });

  it('太長的斷在標點，結尾加「…」', () => {
    expect(
      cardNote('這裡是楠西市場重建期間的中繼市場：原本的市場 2025 年 1 月地震受損，2026 年 10 月 14 日動工拆除重建（經濟日報 2026/10/14 報導）。'),
    ).toBe('這裡是楠西市場重建期間的中繼市場：原本的市場 2025 年 1 月地震受損…');
  });

  it('整修寫在第二句也看得到（只取第一句的話，西螺東市場看起來像沒事）', () => {
    expect(
      cardNote('這裡就是西螺東市場。2026 年 2 月 26 日起整修（梁柱、屋頂漏水、牌樓、店鋪牆面），鎮公所預計 2026 年底完工（中央社 2026/2/26 報導）。'),
    ).toBe('這裡就是西螺東市場。2026 年 2 月 26 日起整修（梁柱、屋頂漏水、牌樓、店鋪牆面）…');
  });

  it('新的一句只放得下開頭幾個字：停在上一句，不寫「去之前…」', () => {
    const text = '經濟部商業發展署 2024 年 12 月的市場、夜市補助名冊沒有列這座市場，還沒查到現在有沒有營業。去之前，請先打電話問清楚。';
    expect(cardNote(text)).toBe('經濟部商業發展署 2024 年 12 月的市場、夜市補助名冊沒有列這座市場，還沒查到現在有沒有營業…');
  });

  it('括號只放得下一半：從括號前面斷，不留沒關的括號', () => {
    const text = `市場正在分區整修，施工時至少維持七成攤位營業（${'結構補強、排水、攤位重整、'.repeat(3)}）。`;
    expect(cardNote(text)).toBe('市場正在分區整修，施工時至少維持七成攤位營業…');
  });

  it('下一個字剛好是標點：整段都留', () => {
    expect(cardNote(`${'改'.repeat(50)}，其他還沒公告。`)).toBe(`${'改'.repeat(50)}…`);
  });

  it('沒有標點、或標點太前面：照長度斷，不會只剩開頭兩三個字', () => {
    expect(cardNote('建'.repeat(80))).toBe(`${'建'.repeat(50)}…`);
    expect(cardNote(`注意：${'建'.repeat(80)}`)).toBe(`注意：${'建'.repeat(47)}…`);
    expect(cardNote(`（${'建'.repeat(80)}）`)).toBe(`（${'建'.repeat(49)}…`);
  });

  it('英文、數字比較窄：同樣兩行放得下比較多字', () => {
    expect(cardNote('A'.repeat(90))).toBe('A'.repeat(90));
    expect(cardNote('A'.repeat(91))).toBe(`${'A'.repeat(90)}…`);
  });

  it('表情符號不會被切成半個字', () => {
    const note = cardNote('🏮'.repeat(60));
    expect(note).toBe(`${'🏮'.repeat(50)}…`);
  });

  it('不管多長，寫出來的都在兩行左右（50 個字寬加「…」）', () => {
    for (let n = 1; n <= 200; n += 1) {
      const note = cardNote('市場正在改建，'.repeat(n));
      expect(width(note ?? '')).toBeLessThanOrEqual(51);
    }
  });
});
