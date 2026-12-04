/**
 * 場地電話的格式檢查與統一寫法（ADR-0014 補充十六）。
 * 與 DB 共用的測試案例：同一份 JSON 也嵌在 supabase/tests/66_contact_phone.sql，由 `npm run db:test`
 * 對 private.parse_contact_phone 跑一次。改 JSON 後執行 `npm run db:gen-phone`。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';

import {
  CONTACT_PHONE_MAX_LENGTH,
  CONTACT_PHONE_MAX_RAW,
  CONTACT_PHONE_MESSAGES,
  dialablePhone,
  parseContactPhone,
  type ContactPhoneProblem,
} from '@/lib/contactPhone';

// 讀測試資料檔（作法同 normalizeZh.test.ts：不載入 @types/node，只宣告用到的最小介面）
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const join = (...parts: string[]) => parts.join('/');
const FIXTURE_PATH = join(__dirname, 'fixtures', 'phone_cases.json');
const SQL_TEST_PATH = join(__dirname, '..', '..', '..', 'supabase', 'tests', '66_contact_phone.sql');
const fixtureText = readFileSync(FIXTURE_PATH, 'utf8').replace(/\r\n/g, '\n').trim();

interface PhoneCase {
  name: string;
  input: string;
  phone: string | null;
  problem: ContactPhoneProblem | null;
}
const shared = JSON.parse(fixtureText) as { messages: Record<string, string>; cases: PhoneCase[] };
const okCases = shared.cases.filter((c) => c.phone !== null);
const charCount = (s: string) => [...s].length;

afterEach(() => {
  jest.restoreAllMocks();
});

describe('與 DB 共用的測試案例（phone_cases.json）', () => {
  it.each(shared.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const r = parseContactPhone(c.input);
    if (c.phone !== null) {
      expect(r).toMatchObject({ kind: 'ok', phone: { text: c.phone } });
    } else if (c.problem !== null) {
      expect(r).toEqual({ kind: 'invalid', problem: c.problem, message: CONTACT_PHONE_MESSAGES[c.problem] });
    } else {
      expect(r).toEqual({ kind: 'empty' });
    }
  });

  it('案例本身：phone 與 problem 至多一個有值', () => {
    for (const c of shared.cases) expect(c.phone !== null && c.problem !== null).toBe(false);
  });

  it('錯誤訊息與共用測試檔相同（DB 的 private.contact_phone_message 也比對同一份）', () => {
    expect(CONTACT_PHONE_MESSAGES).toEqual(shared.messages);
  });

  it('每一種原因都有案例', () => {
    for (const p of Object.keys(CONTACT_PHONE_MESSAGES)) {
      expect(shared.cases.some((c) => c.problem === p)).toBe(true);
    }
  });

  it('原始字數上限的兩邊都有案例：剛好上限可以、多 1 字不行', () => {
    expect(okCases.some((c) => charCount(c.input) === CONTACT_PHONE_MAX_RAW)).toBe(true);
    expect(
      shared.cases.some((c) => c.problem === 'too_long' && charCount(c.input) === CONTACT_PHONE_MAX_RAW + 1),
    ).toBe(true);
  });

  it('統一寫法再解析一次結果不變（存進資料庫的值讀回來一樣，DB 測試也檢查）', () => {
    for (const c of okCases) {
      expect(parseContactPhone(c.phone)).toMatchObject({ kind: 'ok', phone: { text: c.phone } });
    }
  });

  it('SQL 測試嵌入的內容與 JSON 原文一致（沒忘記執行 npm run db:gen-phone）', () => {
    const sql = readFileSync(SQL_TEST_PATH, 'utf8').replace(/\r\n/g, '\n');
    const m = /^-- >>> phone_cases\.json\n[\s\S]*?\$cases\$\n([\s\S]*?)\n\$cases\$::jsonb as doc;\n-- <<< phone_cases\.json$/m.exec(
      sql,
    );
    expect(m).not.toBeNull();
    expect((m as RegExpExecArray)[1]).toBe(fixtureText);
  });
});

describe('撥號資料', () => {
  it('市話加分機：主號碼與分機分開，tel 只放主號碼的數字', () => {
    expect(parseContactPhone('(04)2222-3333 分機 123')).toEqual({
      kind: 'ok',
      phone: {
        text: '04-2222-3333 轉 123',
        number: '04-2222-3333',
        ext: '123',
        telUrl: 'tel:0422223333',
        mobile: false,
      },
    });
  });

  it('手機：mobile 是 true', () => {
    expect(parseContactPhone('0912 345 678')).toEqual({
      kind: 'ok',
      phone: { text: '0912-345-678', number: '0912-345-678', ext: null, telUrl: 'tel:0912345678', mobile: true },
    });
  });

  it('0800 免付費電話不是手機', () => {
    expect(parseContactPhone('0800-123-456')).toMatchObject({ kind: 'ok', phone: { mobile: false } });
  });

  it('所有可以的案例：tel 網址只有數字（iOS 遇到 # 或 * 會拒撥），統一寫法以主號碼開頭', () => {
    for (const c of okCases) {
      const r = parseContactPhone(c.input);
      if (r.kind !== 'ok') throw new Error(`${c.name} 應該可以`);
      expect(r.phone.telUrl).toMatch(/^tel:0[0-9]{8,9}$/);
      expect(r.phone.text.startsWith(r.phone.number)).toBe(true);
      expect(r.phone.text).toBe(r.phone.ext === null ? r.phone.number : `${r.phone.number} 轉 ${r.phone.ext}`);
    }
  });

  it('null、undefined 是沒有電話', () => {
    expect(parseContactPhone(null)).toEqual({ kind: 'empty' });
    expect(parseContactPhone(undefined)).toEqual({ kind: 'empty' });
  });

  it('整理空白後的字數上限：剛好上限可以、多 1 字不行', () => {
    const at = '0 - 4 - 2 - 2 - 2 - 2 - 3 - 3 - 3 - 3 #1';
    expect(charCount(at)).toBe(CONTACT_PHONE_MAX_LENGTH);
    expect(parseContactPhone(at)).toMatchObject({ kind: 'ok' });
    expect(parseContactPhone(`${at}2`)).toMatchObject({ kind: 'invalid', problem: 'too_long' });
  });
});

describe('dialablePhone（場地頁的「打電話」）', () => {
  it('統一寫法 → 可以撥', () => {
    expect(dialablePhone('04-2222-3333 轉 123')).toMatchObject({ number: '04-2222-3333', ext: '123' });
  });

  it('看不懂的舊資料、空的 → null（不顯示按鈕）', () => {
    expect(dialablePhone('04-2222-3333（管理室）')).toBeNull();
    expect(dialablePhone('04-2222-3333、04-2222-4444')).toBeNull();
    expect(dialablePhone('  ')).toBeNull();
    expect(dialablePhone(null)).toBeNull();
  });
});

describe('執行環境不能用 normalize（toHalfWidth 的退路）', () => {
  it('全形數字、括號、連字號、全形空白仍然看得懂', () => {
    jest.spyOn(String.prototype, 'normalize').mockImplementation(() => {
      throw new RangeError('not supported');
    });
    expect(parseContactPhone('（０４）２２２２－３３３３＃１２')).toMatchObject({
      kind: 'ok',
      phone: { text: '04-2222-3333 轉 12' },
    });
  });
});
