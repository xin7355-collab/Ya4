import { describe, expect, it } from '@jest/globals';

import { countyChipView, homeMapCaption, sessionCountsKnown, taiwanMapA11yLabel } from '../homeMap';

describe('homeMapCaption', () => {
  const base = { mode: 'map' as const, sessionLabel: null, waiting: false, countsKnown: true, markerCount: 1 };

  it('清單模式：說明清單的範圍', () => {
    expect(homeMapCaption({ ...base, mode: 'list' })).toBe('清單：全部時段的場地，依縣市、鄉鎮市區分組');
    expect(homeMapCaption({ ...base, mode: 'list', sessionLabel: '夜市', countsKnown: false })).toBe(
      '清單：「夜市」的場地，依縣市、鄉鎮市區分組',
    );
  });

  it('時段件數第一次載入中', () => {
    expect(homeMapCaption({ ...base, sessionLabel: '夜市', waiting: true, markerCount: 0 })).toBe('地圖標記載入中…');
  });

  it('有標記：照實說（即使有些縣市件數查不到）', () => {
    expect(homeMapCaption(base)).toBe('地圖標記：有收錄場地的縣市，點標記看摘要');
    expect(homeMapCaption({ ...base, sessionLabel: '夜市', countsKnown: false })).toBe(
      '地圖標記：有收錄「夜市」的縣市，點標記看摘要',
    );
  });

  it('件數查不到又沒有標記：說「未取得」，不說「沒有收錄」（不知道≠沒有）', () => {
    const text = homeMapCaption({ ...base, countsKnown: false, markerCount: 0 });
    expect(text).toBe('地圖標記：場地數未取得，地圖仍可點選縣市');
    expect(text).not.toMatch(/沒有/);
    expect(homeMapCaption({ ...base, sessionLabel: '夜市', countsKnown: false, markerCount: 0 })).toBe(text);
  });

  it('件數已知、真的沒有：才說「目前沒有收錄」；選了時段時說沒有那種「資料」（可能收錄了、只是沒有營業時間）', () => {
    expect(homeMapCaption({ ...base, markerCount: 0 })).toBe('目前沒有收錄場地的縣市');
    expect(homeMapCaption({ ...base, sessionLabel: '其他', markerCount: 0 })).toBe('目前沒有縣市有「其他」的資料');
  });
});

describe('sessionCountsKnown', () => {
  it('縣市總數沒載入：不知道', () => {
    expect(sessionCountsKnown(false, false, [], {})).toBe(false);
    expect(sessionCountsKnown(false, true, [], {})).toBe(false);
  });

  it('沒有篩選時段：只看總數', () => {
    expect(sessionCountsKnown(true, false, ['66000'], {})).toBe(true);
  });

  it('篩選時段：每個有場地的縣市都要有各區件數', () => {
    expect(sessionCountsKnown(true, true, ['66000', '63000'], { '66000': [], '63000': [{}] })).toBe(true);
    expect(sessionCountsKnown(true, true, ['66000', '63000'], { '66000': [] })).toBe(false);
    expect(sessionCountsKnown(true, true, ['66000'], { '66000': undefined })).toBe(false);
    // 沒有任何縣市有場地：總數已知就是已知（真的沒有）
    expect(sessionCountsKnown(true, true, [], {})).toBe(true);
  });
});

describe('countyChipView', () => {
  it('有資料：強調＋件數；不是「已選取」（沒有 selected，VoiceOver 不唸「已選取」）', () => {
    const view = countyChipView('data', 13);
    expect(view).toEqual({ count: 13, note: null, emphasized: true });
    expect(view).not.toHaveProperty('selected');
  });
  it('有資料但件數 < 10（displayCount 給 null）：不顯示數字，也不寫「建置中」', () => {
    expect(countyChipView('data', null)).toEqual({ count: null, note: null, emphasized: true });
  });
  it('確定沒有：小字「建置中」、不強調', () => {
    expect(countyChipView('empty', null)).toEqual({ count: null, note: '建置中', emphasized: false });
  });
  it('件數還沒取得：不強調、不顯示數字，也不寫「建置中」（不知道就不說）', () => {
    expect(countyChipView('unknown', null)).toEqual({ count: null, note: null, emphasized: false });
  });
});

describe('taiwanMapA11yLabel', () => {
  it('件數還沒取得：只說是哪張地圖', () => {
    expect(taiwanMapA11yLabel(null, 22)).toBe('台灣縣市地圖。');
  });
  it('有資料的縣市依傳入順序列出，其他說建置中', () => {
    expect(taiwanMapA11yLabel(['臺北市', '臺中市'], 22)).toBe('台灣縣市地圖。已有資料：臺北市、臺中市；其他縣市資料建置中。');
  });
  it('一個都沒有／全部都有', () => {
    expect(taiwanMapA11yLabel([], 22)).toBe('台灣縣市地圖。目前各縣市資料都在建置中。');
    expect(taiwanMapA11yLabel(Array.from({ length: 22 }, (_, i) => `縣市${i}`), 22)).toBe('台灣縣市地圖。每個縣市都已有資料。');
  });
});
