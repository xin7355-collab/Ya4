import { describe, expect, it, jest } from '@jest/globals';

import { matchRank, normalizeZh } from '@/lib/normalizeZh';

/**
 * 與 DB 共用的測試字串（ADV-07）：同一份 JSON 也嵌在 supabase/tests/25_normalize_shared.sql，
 * 由 `npm run db:test` 對 public.normalize_zh 跑一次。改 JSON 後執行 `npm run db:gen-normalize`。
 */
// 讀測試資料檔。刻意不載入 @types/node（TypeScript 6 預設不載入；一旦載入，Buffer、process 等 Node 全域型別
// 會混進 App 程式的型別檢查），只宣告這裡用到的最小介面；__dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const join = (...parts: string[]) => parts.join('/');
const FIXTURE_PATH = join(__dirname, 'fixtures', 'normalize_cases.json');
const SQL_TEST_PATH = join(__dirname, '..', '..', '..', 'supabase', 'tests', '25_normalize_shared.sql');
const fixtureText = readFileSync(FIXTURE_PATH, 'utf8').replace(/\r\n/g, '\n').trim();
const shared = JSON.parse(fixtureText) as { cases: { name: string; input: string; expected: string }[] };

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

describe('與 DB 共用的測試字串（normalize_cases.json）', () => {
  it.each(shared.cases.map((c) => [c.name, c.input, c.expected] as const))('%s', (_name, input, expected) => {
    expect(normalizeZh(input)).toBe(expected);
  });

  it('包含 ADV-07 的零寬字元（U+200B、U+200C、U+200D、U+2060、U+FEFF）', () => {
    for (const ch of ['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF']) {
      expect(shared.cases.some((c) => c.input.includes(ch))).toBe(true);
    }
  });

  it('SQL 測試嵌入的內容與 JSON 原文一致（沒忘記執行 npm run db:gen-normalize）', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8').replace(/\r\n/g, '\n');
    const m = /^-- >>> normalize_cases\.json\n[\s\S]*?\$cases\$\n([\s\S]*?)\n\$cases\$::jsonb -> 'cases'\) as c;\n-- <<< normalize_cases\.json$/m.exec(sql);
    expect(m).not.toBeNull();
    expect((m as RegExpExecArray)[1]).toBe(fixtureText);
  });
});

describe('零寬字元（ADV-07：明確列出，不依賴 \\s）', () => {
  it('U+FEFF、U+200B–U+200D、U+2060 都移除', () => {
    expect(normalizeZh('台中\uFEFF市')).toBe('台中市');
    expect(normalizeZh('\u200B臺\u200C中\u200D市\u2060')).toBe('台中市');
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
