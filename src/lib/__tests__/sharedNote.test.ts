import { describe, expect, it } from '@jest/globals';

import { sharedNote } from '@/lib/sharedNote';

describe('sharedNote：每一筆的說明都一樣時，畫面只在最後寫一次', () => {
  it('兩筆以上都一字不差：回傳那句', () => {
    expect(sharedNote(['去之前先問管理單位', '去之前先問管理單位'])).toBe('去之前先問管理單位');
    expect(sharedNote(['同一句', '同一句', '同一句'])).toBe('同一句');
  });

  it('有一筆不同、有一筆沒寫：不合併（寫成「都適用」會把一筆的條件套到別筆上）', () => {
    expect(sharedNote(['一樓', '二樓'])).toBeNull();
    expect(sharedNote(['同一句', '同一句', '不一樣的一句'])).toBeNull();
    expect(sharedNote(['同一句', null])).toBeNull();
    expect(sharedNote([null, '同一句'])).toBeNull();
  });

  it('只有一筆、都沒寫、一筆都沒有：null', () => {
    expect(sharedNote(['只有一筆'])).toBeNull();
    expect(sharedNote([null, null])).toBeNull();
    expect(sharedNote([])).toBeNull();
  });
});
