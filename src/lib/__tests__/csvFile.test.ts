import { describe, expect, it, jest } from '@jest/globals';

import {
  CSV_FILE_MESSAGES,
  CSV_MAX_BYTES,
  csvSizeProblem,
  decodeCsvBytes,
  decodeUtf8Strict,
  hasControlChar,
} from '@/lib/csvFile';

const utf8 = (s: string) => new TextEncoder().encode(s);
const bytes = (...b: number[]) => Uint8Array.from(b);

// 真實工具做的檔案（說明見 zipDirectory.test.ts；作法同 contactPhone.test.ts，不載入 @types/node）
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string): Uint8Array }>('node:fs');
const fixture = (name: string) => new Uint8Array(readFileSync(`${__dirname}/fixtures/zip/${name}`));

describe('csvSizeProblem：讀檔前先看大小', () => {
  it('拿不到大小 → 先不擋（讀完再檢查）', () => {
    expect(csvSizeProblem(null)).toBeNull();
    expect(csvSizeProblem(undefined)).toBeNull();
    expect(csvSizeProblem(Number.NaN)).toBeNull();
    expect(csvSizeProblem(-1)).toBeNull();
  });
  it('0 bytes → 空的；2 MB 剛好可以、多 1 byte 不行', () => {
    expect(csvSizeProblem(0)).toBe('empty');
    expect(csvSizeProblem(1)).toBeNull();
    expect(csvSizeProblem(CSV_MAX_BYTES)).toBeNull();
    expect(csvSizeProblem(CSV_MAX_BYTES + 1)).toBe('tooLarge');
  });
});

describe('decodeUtf8Strict：和 RFC 3629 一致', () => {
  it('ASCII、中文（3 位元組）、é（2 位元組）、emoji（4 位元組、代理對）', () => {
    for (const s of ['name,lat', '臺中市第二市場', 'café', '攤販🍜人生', '']) {
      expect(decodeUtf8Strict(utf8(s))).toBe(s);
    }
  });
  it('每個長度的最大、最小合法值', () => {
    expect(decodeUtf8Strict(bytes(0x7f))).toBe('\u007f');
    expect(decodeUtf8Strict(bytes(0xc2, 0x80))).toBe('\u0080');
    expect(decodeUtf8Strict(bytes(0xdf, 0xbf))).toBe('\u07ff');
    expect(decodeUtf8Strict(bytes(0xe0, 0xa0, 0x80))).toBe('\u0800');
    expect(decodeUtf8Strict(bytes(0xed, 0x9f, 0xbf))).toBe('\ud7ff');
    expect(decodeUtf8Strict(bytes(0xee, 0x80, 0x80))).toBe('\ue000');
    expect(decodeUtf8Strict(bytes(0xef, 0xbf, 0xbf))).toBe('\uffff');
    expect(decodeUtf8Strict(bytes(0xf0, 0x90, 0x80, 0x80))).toBe('\u{10000}');
    expect(decodeUtf8Strict(bytes(0xf4, 0x8f, 0xbf, 0xbf))).toBe('\u{10ffff}');
  });
  it('不合法 → null（不用 U+FFFD 取代）', () => {
    const bad = [
      [0x80], // 單獨的續位元組
      [0xbf],
      [0xc0, 0x80], // 過長的 2 位元組
      [0xc1, 0xbf],
      [0xe0, 0x80, 0x80], // 過長的 3 位元組
      [0xe0, 0x9f, 0xbf],
      [0xed, 0xa0, 0x80], // 代理字元 U+D800
      [0xed, 0xbf, 0xbf], // U+DFFF
      [0xf0, 0x80, 0x80, 0x80], // 過長的 4 位元組
      [0xf0, 0x8f, 0xbf, 0xbf],
      [0xf4, 0x90, 0x80, 0x80], // 超過 U+10FFFF
      [0xf5, 0x80, 0x80, 0x80],
      [0xff],
      [0xe4, 0xb8], // 檔尾被截斷
      [0xf0, 0x9f, 0x8d],
      [0xc2],
      [0xe4, 0x41, 0xad], // 續位元組不對
      [0x41, 0xa4, 0xa4, 0xa4, 0xe5], // Big5 的「中文」
    ];
    for (const b of bad) expect(decodeUtf8Strict(Uint8Array.from(b))).toBeNull();
  });
  it('從 BOM 後面開始解', () => {
    expect(decodeUtf8Strict(bytes(0xef, 0xbb, 0xbf, 0x61), 3)).toBe('a');
  });
  it('超過一次組字的量（8192 個字元）也完整', () => {
    const s = '臺中第二市場,🍜\n'.repeat(3000);
    expect(decodeUtf8Strict(utf8(s))).toBe(s);
  });
  it('和 TextDecoder（fatal）在隨機位元組上結果一樣', () => {
    let seed = 20261203;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    for (let t = 0; t < 3000; t += 1) {
      const len = rand() % 12;
      // 偏向 UTF-8 常見的位元組，才會有合法也有不合法的序列
      const pool = [0x41, 0x80, 0xa4, 0xbf, 0xc2, 0xdf, 0xe0, 0xe4, 0xed, 0xef, 0xf0, 0xf4, 0xf5, 0x9f, 0x90, 0xb8, 0xad];
      const b = Uint8Array.from({ length: len }, () => pool[rand() % pool.length]);
      let expected: string | null;
      try {
        expected = decoder.decode(b);
      } catch {
        expected = null;
      }
      expect(decodeUtf8Strict(b)).toBe(expected);
    }
  });
});

describe('hasControlChar', () => {
  it('Tab、LF、CR 可以；其他 C0 與 DEL 不行', () => {
    expect(hasControlChar('a\tb\r\nc\n')).toBe(false);
    expect(hasControlChar('a\u0000b')).toBe(true);
    expect(hasControlChar('\u001b[0m')).toBe(true);
    expect(hasControlChar('x\u007f')).toBe(true);
    expect(hasControlChar('\u000b')).toBe(true);
    expect(hasControlChar('臺中')).toBe(false);
  });
});

describe('decodeCsvBytes', () => {
  const problem = (b: Uint8Array) => {
    const r = decodeCsvBytes(b);
    return r.ok ? null : r.problem;
  };

  it('UTF-8：去掉 BOM，其他照原樣', () => {
    expect(decodeCsvBytes(utf8('名稱,經度\r\n第二市場,120.68\r\n'))).toEqual({
      ok: true,
      text: '名稱,經度\r\n第二市場,120.68\r\n',
    });
    expect(decodeCsvBytes(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('名稱\n')]))).toEqual({ ok: true, text: '名稱\n' });
  });
  it('空的、只有 BOM、只有空白 → 檔案沒有資料', () => {
    expect(problem(new Uint8Array(0))).toBe('empty');
    expect(problem(bytes(0xef, 0xbb, 0xbf))).toBe('empty');
    expect(problem(utf8(' \r\n\t\u3000\n'))).toBe('empty');
  });
  it('超過 2 MB → 太大（不解碼）', () => {
    expect(problem(new Uint8Array(CSV_MAX_BYTES + 1))).toBe('tooLarge');
  });
  it('開頭是 PK 的 zip 格式看目錄分辨（細節在 zipDirectory.test.ts）；舊版 .xls（OLE2）', () => {
    expect(problem(fixture('libreoffice.xlsx'))).toBe('xlsx');
    expect(problem(fixture('info-zip.zip'))).toBe('zip');
    // 只有開頭、讀不到目錄：不再一律說是 Excel（2026-12-06 創辦人選到壓縮檔時被叫去用 Numbers 匯出）
    expect(problem(bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00))).toBe('zipUnknown');
    expect(problem(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00))).toBe('xls');
    // 開頭像但不完整的簽章不算
    expect(problem(utf8('PK,name\n'))).toBeNull();
  });
  it('UTF-16（LE、BE 的 BOM）', () => {
    expect(problem(bytes(0xff, 0xfe, 0x41, 0x00))).toBe('utf16');
    expect(problem(bytes(0xfe, 0xff, 0x00, 0x41))).toBe('utf16');
  });
  it('Big5 → 不是 UTF-8，說明要另存成 CSV UTF-8', () => {
    const r = decodeCsvBytes(Uint8Array.from([...utf8('name\n'), 0xa4, 0xa4, 0xa4, 0xe5, 0x0a]));
    expect(r).toEqual({ ok: false, problem: 'notUtf8', message: CSV_FILE_MESSAGES.notUtf8 });
    expect(CSV_FILE_MESSAGES.notUtf8).toContain('CSV UTF-8');
    expect(CSV_FILE_MESSAGES.notUtf8).toContain('Big5');
    // 創辦人只用 iPhone：每個「存錯格式」的說明都要有手機做得到的做法
    for (const p of ['zipUnknown', 'xlsx', 'numbers', 'xls', 'utf16', 'notUtf8', 'garbled'] as const) {
      expect(CSV_FILE_MESSAGES[p]).toContain('只有手機');
    }
    expect(CSV_FILE_MESSAGES.xlsx).toContain('Numbers');
    expect(CSV_FILE_MESSAGES.numbers).toContain('Numbers');
    // 壓縮檔只有一種做法（在「檔案」App 解壓縮），手機就做得到
    expect(CSV_FILE_MESSAGES.zip).toContain('「檔案」App');
  });
  it('有控制字元（二進位檔、沒有 BOM 的 UTF-16）→ 不是文字檔', () => {
    expect(problem(utf8('name\u0000\n'))).toBe('binary');
    expect(problem(bytes(0x6e, 0x00, 0x61, 0x00))).toBe('binary');
  });
  it('已經有 U+FFFD（亂碼替代字元）→ 之前轉碼壞掉了', () => {
    expect(problem(utf8('名稱\n第\uFFFD市場\n'))).toBe('garbled');
  });
  it('每種問題都有白話說明', () => {
    for (const msg of Object.values(CSV_FILE_MESSAGES)) {
      expect(msg.length).toBeGreaterThan(5);
      expect(msg).not.toMatch(/undefined|null/);
    }
  });
});
