import { describe, expect, it } from '@jest/globals';

import { matchRank, normalizeZh } from '@/lib/normalizeZh';

describe('normalizeZh（須與 DB public.normalize_zh 一致）', () => {
  it('臺→台、峯→峰、舘→館', () => {
    expect(normalizeZh('臺中市')).toBe('台中市');
    expect(normalizeZh('玉山主峯')).toBe('玉山主峰');
    expect(normalizeZh('圖書舘')).toBe('圖書館');
  });

  it('台與臺正規化後相同（搜尋互通）', () => {
    expect(normalizeZh('台中')).toBe(normalizeZh('臺中'));
    expect(normalizeZh('臺中市').includes(normalizeZh('台中'))).toBe(true);
  });

  it('NFKC：全形英數轉半形並轉小寫', () => {
    expect(normalizeZh('ＡＢＣ１２３')).toBe('abc123');
    expect(normalizeZh('Night Market')).toBe('nightmarket');
  });

  it('去除空白（含全形空白）與常見標點', () => {
    expect(normalizeZh('臺中　第二市場（早市）')).toBe('台中第二市場早市');
    expect(normalizeZh('【示意】東區・公有市場')).toBe('示意東區公有市場');
    expect(normalizeZh('「大里」夜市、黃昏市場。')).toBe('大里夜市黃昏市場');
    expect(normalizeZh('A-B_C/D\\E|F~G〜H')).toBe('abcdefgh');
    expect(normalizeZh(' a . b , c ; d : e ! f ? ')).toBe('abcdef');
    expect(normalizeZh('《書》〈篇〉〔註〕『引』“雙”‘單’<x>[y]')).toBe('書篇註引雙單xy');
    expect(normalizeZh('一–二—三‧四·五')).toBe('一二三四五');
  });

  it('不在清單內的符號保留（與 DB 相同）', () => {
    expect(normalizeZh('7&8')).toBe('7&8');
    expect(normalizeZh('100%')).toBe('100%');
  });

  it('空值回傳空字串', () => {
    expect(normalizeZh('')).toBe('');
    expect(normalizeZh(null)).toBe('');
    expect(normalizeZh(undefined)).toBe('');
  });
});

describe('matchRank', () => {
  it('完全符合 > 前綴 > 包含', () => {
    expect(matchRank('台中市', '台中市')).toBe(0);
    expect(matchRank('台中市', '台中')).toBe(1);
    expect(matchRank('台中市東區', '東區')).toBe(2);
    expect(matchRank('台中市', '高雄')).toBe(-1);
    expect(matchRank('台中市', '')).toBe(-1);
  });
});
