/**
 * 場地電話：管理或主辦單位的電話（APP_SPEC §4.4「打電話」、§4.10；ADR-0014 補充十六）。
 *
 * 只收一支、國內寫法、從區碼寫起；分機寫在後面（#、轉、分機、ext 都認得）。存進資料庫的是統一寫法：
 *   市話 04-2222-3333、04-722-2151、037-322-150、0836-22381；手機 0912-345-678；免付費 0800-123-456；
 *   有分機的 04-2222-3333 轉 123。
 * 規則與伺服器的 private.parse_contact_phone（migration 20261204000003）完全相同。共用測試案例在
 *   src/lib/__tests__/fixtures/phone_cases.json（jest 與 supabase/tests/66_contact_phone.sql 都跑；改完執行
 *   npm run db:gen-phone）。兩邊不一樣的話，App 說可以、伺服器卻擋下（或反過來）。
 *
 * 為什麼不是只限長度的自由文字：
 *   - 場地頁的「打電話」按鈕要撥得出去：tel: 網址只能放數字，「04-2222-3333（管理室）」或兩支電話都撥不了。
 *   - 只放一支：按鈕只能撥一支；多出來的那支常是個人手機（CLAUDE.md §8 不存自然人攤商的電話）。
 *   - 不收國際寫法、網路電話（070）、短碼（1999）：攤販在臺灣撥打，國內寫法最不會撥錯。
 * 檢查順序：先看有沒有說明文字（看不懂），再看是不是兩支（只能一支）——「04-2222-3333（平日 9:00~17:00）」
 *   是加了說明，不是兩支電話。
 * 已知的寬鬆：各區碼的位數沒有一一檢查（臺中市話少打一碼 04-2222-333 也會收，存成 04-222-2333），
 *   只檢查連區碼 9 到 10 碼；手機、080 開頭的免付費電話一定要 10 碼。
 */
import { toHalfWidth } from '@/lib/halfWidth';

export type ContactPhoneProblem = 'too_long' | 'multiple' | 'international' | 'format' | 'area_code' | 'length' | 'ext';

export interface ContactPhone {
  /** 統一寫法（存進資料庫的就是這個）：04-2222-3333、0912-345-678、04-2222-3333 轉 123 */
  text: string;
  /** 主號碼（不含分機）：按鈕上顯示 */
  number: string;
  /** 分機；沒有是 null */
  ext: string | null;
  /** 撥號網址：tel: 加上主號碼的數字。iOS 遇到 # 或 * 會拒撥，所以分機不放進去，接通後自己轉 */
  telUrl: string;
  /** 手機號碼（09 開頭）：管理表單提醒要是單位公開的電話 */
  mobile: boolean;
}

export type ContactPhoneResult =
  | { kind: 'empty' }
  | { kind: 'ok'; phone: ContactPhone }
  | { kind: 'invalid'; problem: ContactPhoneProblem; message: string };

/** 錯誤訊息：與 private.contact_phone_message 相同（jest 比對共用測試檔的 messages） */
export const CONTACT_PHONE_MESSAGES: Readonly<Record<ContactPhoneProblem, string>> = {
  too_long: '電話太長了：只填一支電話的號碼，分機寫在後面（例：04-2222-3333 轉 123）。',
  multiple: '電話只能填一支：請留管理或主辦單位最主要的那一支。',
  international: '電話請用國內的寫法：+886 換成 0（例：+886-4-2222-3333 寫成 04-2222-3333）。',
  format: '電話看不懂：只填號碼、不加說明文字（例：04-2222-3333、0912-345-678，分機寫成 04-2222-3333 轉 123）。',
  area_code: '電話要從區碼寫起（例：04-2222-3333）；手機寫成 0912-345-678。',
  length: '電話的位數不對：市話連區碼是 9 或 10 碼（例：04-2222-3333），手機是 10 碼（例：0912-345-678）。',
  ext: '電話的分機要是 1 到 6 位數字（例：04-2222-3333 轉 123）。',
};

/** 手機號碼的提醒（只在 App 的管理表單顯示，不擋：不少市場自治會公開的就是手機） */
export const CONTACT_PHONE_MOBILE_WARNING =
  '這是手機號碼：請確認是管理或主辦單位公開的電話（不能放個人攤商的電話）。';

/** 原始輸入上限（字）：超過的直接算太長，不再處理（伺服器同一個數字） */
export const CONTACT_PHONE_MAX_RAW = 100;
/** 整理空白之後的上限（字）：一支電話加分機最多二十幾個字 */
export const CONTACT_PHONE_MAX_LENGTH = 40;

const EMPTY: ContactPhoneResult = { kind: 'empty' };

// 零寬字元（U+200B–U+200D、U+2060、U+FEFF）：從網頁複製常夾帶，看不見卻會讓格式檢查失敗
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
// 連字號、破折號、減號（U+2010–U+2015、U+2212）：NFKC 不會換成 '-'
const DASHES = /[\u2010-\u2015\u2212]/g;
// 空白（JS 的 \s；伺服器用 translate 列出同一組字元）
const SPACES = /\s+/g;
// 英文的分機寫法：ext、ext.、extension（不分大小寫）
const EXT_MARK = /ext(?:ension)?\.?/gi;
// 號碼、分機、分隔兩支電話的符號以外都是說明文字（數字、空白、( ) . - # : + 與下面的分隔符號）
const ALLOWED = /^[0-9 ().#:+、,;/|~〜&或及和與-]+$/;
// 分隔兩支電話的符號：頓號、逗號、分號、斜線、直線、波浪號（號碼範圍）、& 或 及 和 與
const SEPARATOR = /[、,;/|~〜&或及和與]/;
const MAIN = /^[0-9 ().-]+$/;
const EXT = /^[0-9]{1,6}$/;

function invalid(problem: ContactPhoneProblem): ContactPhoneResult {
  return { kind: 'invalid', problem, message: CONTACT_PHONE_MESSAGES[problem] };
}

/** 區碼位數：手機、080 免付費、烏坵 0826、馬祖 0836 是 4 碼；苗栗、南投、金門、臺東是 3 碼；其他 2 碼 */
function prefixLength(digits: string): number {
  if (/^(?:09|080|0826|0836)/.test(digits)) return 4;
  if (/^(?:037|049|082|089)/.test(digits)) return 3;
  return 2;
}

/** 區碼-號碼：號碼 8 碼分 4-4、6 到 7 碼分 3-其餘、5 碼不分（04-2222-3333、04-722-2151、0836-22381） */
function formatNumber(digits: string): string {
  const p = prefixLength(digits);
  const sub = digits.slice(p);
  const grouped =
    sub.length === 8 ? `${sub.slice(0, 4)}-${sub.slice(4)}` : sub.length >= 6 ? `${sub.slice(0, 3)}-${sub.slice(3)}` : sub;
  return `${digits.slice(0, p)}-${grouped}`;
}

/**
 * 檢查並整理一支電話。空的（含只有空白）回 empty；可以的回統一寫法與撥號資料；不行的回原因與訊息。
 * 存在資料庫的值也用這個解析（統一寫法再解析一次結果不變，jest 與 SQL 測試都有檢查）。
 */
export function parseContactPhone(raw: string | null | undefined): ContactPhoneResult {
  if (raw === null || raw === undefined) return EMPTY;
  if ([...raw].length > CONTACT_PHONE_MAX_RAW) return invalid('too_long');
  const s = toHalfWidth(raw).replace(ZERO_WIDTH, '').replace(DASHES, '-').replace(SPACES, ' ').trim();
  if (s === '') return EMPTY;
  if ([...s].length > CONTACT_PHONE_MAX_LENGTH) return invalid('too_long');

  // 分機寫法統一成 #（先換長的：「轉分機」不能先被「轉」換掉一半）
  const marked = s.replace(/轉分機/g, '#').replace(/分機/g, '#').replace(/轉/g, '#').replace(EXT_MARK, '#');
  if (!ALLOWED.test(marked)) return invalid('format');
  if (SEPARATOR.test(marked)) return invalid('multiple');

  const hash = marked.indexOf('#');
  const main = (hash < 0 ? marked : marked.slice(0, hash)).trim();
  if (main.startsWith('+')) return invalid('international');
  if (!MAIN.test(main)) return invalid('format');
  const digits = main.replace(/[^0-9]/g, '');
  if (digits === '') return invalid('format');
  if (digits.startsWith('00') || digits.startsWith('886')) return invalid('international');
  if (!digits.startsWith('0')) return invalid('area_code');
  // 空白隔開的兩支電話（04-2222-3333 04-2222-4444）：數字比任何一支都多
  if (digits.length > 12) return invalid('multiple');
  if (digits[1] === '1') return invalid('area_code');
  const tenDigits = digits.startsWith('09') || digits.startsWith('080');
  if (tenDigits ? digits.length !== 10 : digits.length < 9 || digits.length > 10) return invalid('length');

  let ext: string | null = null;
  if (hash >= 0) {
    let e = marked.slice(hash + 1).trim();
    if (e.startsWith(':')) e = e.slice(1).trim();
    if (!EXT.test(e)) return invalid('ext');
    ext = e;
  }

  const number = formatNumber(digits);
  return {
    kind: 'ok',
    phone: {
      text: ext === null ? number : `${number} 轉 ${ext}`,
      number,
      ext,
      telUrl: `tel:${digits}`,
      mobile: digits.startsWith('09'),
    },
  };
}

/**
 * 存在資料庫的電話 → 場地頁的「打電話」。看不懂的不顯示（20261204000003 之前存進去、沒有檢查過的舊資料），
 * 寧可沒有按鈕，也不要一個撥不出去或撥錯的按鈕；管理頁會標出來讓管理員改。
 */
export function dialablePhone(stored: string | null | undefined): ContactPhone | null {
  const r = parseContactPhone(stored);
  return r.kind === 'ok' ? r.phone : null;
}
