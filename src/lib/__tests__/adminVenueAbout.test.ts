/**
 * 別名與簡介（admin_update_venue_about 的 App 端）：整理、檢查、「有沒有改」、提醒、回傳解析、成功畫面。
 * 整理與上限要和伺服器、CSV 匯入一致：最後一組直接讀 migration 與匯入程式比對，改了一邊沒改另一邊會失敗。
 */
import { describe, expect, it, jest } from '@jest/globals';

import {
  ABOUT_LIMITS,
  UpdatedVenueAboutFormatError,
  aboutWarnings,
  aliasPreview,
  cleanAliasList,
  countAboutFieldErrors,
  descriptionCountText,
  normalizeDescription,
  parseUpdatedVenueAbout,
  splitAliasInput,
  updatedAboutOutcomeLines,
  validateVenueAbout,
  venueToAboutForm,
  type AboutVenue,
  type VenueAboutForm,
} from '@/lib/adminVenueAbout';

// 用 fromCodePoint 寫：原始碼裡不放看不見的字元（隱形字元檢查會擋）
const FULL_WIDTH_SPACE = String.fromCodePoint(0x3000);
const LINE_SEPARATOR = String.fromCodePoint(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCodePoint(0x2029);
const NBSP = String.fromCodePoint(0x00a0);
const CTRL_A = String.fromCodePoint(0x01);
const NUL = String.fromCodePoint(0x00);
/** 擴充區漢字：一個字元、兩個 UTF-16 單位（字數要用 Unicode 字元算，和伺服器 char_length 一樣） */
const ASTRAL = String.fromCodePoint(0x20000);

const VID = '5f0c7a8e-2b1d-4c3e-9a6f-1e2d3c4b5a69';

function venue(over: Partial<AboutVenue> = {}): AboutVenue {
  return { id: VID, version: 4, aliases: ['逢甲商圈'], description: '原本的簡介', ...over };
}

function form(over: Partial<VenueAboutForm> = {}): VenueAboutForm {
  return { aliases: '逢甲商圈', description: '原本的簡介', ...over };
}

describe('cleanAliasList（同伺服器 private.clean_alias_list）', () => {
  it('去頭尾空白（含全形空白）、拿掉空的、一模一樣的只留第一個，順序照原本', () => {
    expect(cleanAliasList([` 乙 `, '', `${FULL_WIDTH_SPACE}甲${NBSP}`, '乙', '   ', '甲', '丙'])).toEqual(['乙', '甲', '丙']);
  });

  it('不拆開裡面的頓號（拆開是表單輸入的事；舊資料原樣比對）', () => {
    expect(cleanAliasList(['逢甲、商圈'])).toEqual(['逢甲、商圈']);
  });

  it('空的清單 → 空的清單', () => {
    expect(cleanAliasList([])).toEqual([]);
  });
});

describe('splitAliasInput（表單的別名欄）', () => {
  it('一行一個：\\n、\\r\\n、\\r、Unicode 行分隔字元都算換行', () => {
    expect(splitAliasInput(`甲\n乙\r\n丙\r丁${LINE_SEPARATOR}戊${PARAGRAPH_SEPARATOR}己`)).toEqual([
      '甲',
      '乙',
      '丙',
      '丁',
      '戊',
      '己',
    ]);
  });

  it('逗號、頓號、分號（半形、全形）也是分隔（與 CSV 匯入相同）', () => {
    expect(splitAliasInput('逢甲商圈、逢甲夜市,文華夜市，大學夜市;東海商圈；新市集')).toEqual([
      '逢甲商圈',
      '逢甲夜市',
      '文華夜市',
      '大學夜市',
      '東海商圈',
      '新市集',
    ]);
  });

  it('控制字元（tab、從 PDF 複製的字元）換成空白：頭尾去掉，中間留一個空白', () => {
    expect(splitAliasInput(`\t逢甲\t夜市\t\n${CTRL_A}東海${NUL}商圈`)).toEqual(['逢甲 夜市', '東海 商圈']);
  });

  it('去頭尾空白（含全形空白）、空行與只有符號的段落不算、一模一樣的只留第一個', () => {
    expect(splitAliasInput(`\n  逢甲商圈 \n${FULL_WIDTH_SPACE}逢甲商圈\n\n、，\n逢甲夜市\n逢甲商圈`)).toEqual([
      '逢甲商圈',
      '逢甲夜市',
    ]);
  });

  it('中間的空白保留（伺服器也保留；不同的寫法算不同的別名）', () => {
    expect(splitAliasInput('逢甲 夜市\n逢甲夜市')).toEqual(['逢甲 夜市', '逢甲夜市']);
  });

  it('沒打任何字 → 空的清單', () => {
    expect(splitAliasInput('')).toEqual([]);
    expect(splitAliasInput(` \n${FULL_WIDTH_SPACE}\n`)).toEqual([]);
  });
});

describe('normalizeDescription（表單的簡介欄）', () => {
  it('空白、只有空白（含全形空白、換行）→ null（沒有簡介）', () => {
    expect(normalizeDescription('')).toBeNull();
    expect(normalizeDescription(` \n${FULL_WIDTH_SPACE}\t`)).toBeNull();
  });

  it('換行保留，\\r\\n、\\r、Unicode 行分隔字元統一成 \\n；頭尾空白去掉', () => {
    expect(normalizeDescription(`  第一段\r\n第二段\r第三段${LINE_SEPARATOR}第四段${PARAGRAPH_SEPARATOR}第五段\n `)).toBe(
      '第一段\n第二段\n第三段\n第四段\n第五段',
    );
  });

  it('其他控制字元換成空白（tab、NUL 送到資料庫會失敗）', () => {
    expect(normalizeDescription(`甲\t乙${NUL}丙${CTRL_A}丁`)).toBe('甲 乙 丙 丁');
  });

  it('段落中間的空行保留', () => {
    expect(normalizeDescription('甲\n\n乙')).toBe('甲\n\n乙');
  });
});

describe('venueToAboutForm（打開表單時帶入）', () => {
  it('別名整理過、一行一個；簡介原樣', () => {
    expect(venueToAboutForm({ aliases: [' 乙 ', '甲', '乙', ''], description: '  原本  ' })).toEqual({
      aliases: '乙\n甲',
      description: '  原本  ',
    });
  });

  it('沒有別名、沒有簡介 → 兩格空白', () => {
    expect(venueToAboutForm({ aliases: [], description: null })).toEqual({ aliases: '', description: '' });
  });
});

describe('validateVenueAbout：送出內容', () => {
  it('整理好的別名與簡介、打開時的場地 id 與版本號', () => {
    const r = validateVenueAbout(venue(), form({ aliases: '逢甲商圈、逢甲夜市\n', description: ' 新的簡介\r\n第二段 ' }));
    expect(r).toEqual({
      ok: true,
      request: { venueId: VID, version: 4, aliases: ['逢甲商圈', '逢甲夜市'], description: '新的簡介\n第二段' },
    });
  });

  it('清空別名 → 送空的清單（不是 null）；清空簡介 → 送 null', () => {
    const r = validateVenueAbout(venue(), form({ aliases: ' \n', description: FULL_WIDTH_SPACE }));
    expect(r).toEqual({ ok: true, request: { venueId: VID, version: 4, aliases: [], description: null } });
  });

  it('舊資料的別名裡有頓號：拆開存（伺服器不收含頓號的別名）', () => {
    const opened = venue({ aliases: ['逢甲、商圈'] });
    const r = validateVenueAbout(opened, venueToAboutForm(opened));
    expect(r).toMatchObject({ ok: true, request: { aliases: ['逢甲', '商圈'] } });
  });
});

describe('validateVenueAbout：上限（同伺服器）', () => {
  const lines = (n: number, prefix = '別名') => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join('\n');

  it('20 個可以；21 個擋下並說現在幾個', () => {
    expect(validateVenueAbout(venue(), form({ aliases: lines(20) })).ok).toBe(true);
    const r = validateVenueAbout(venue(), form({ aliases: lines(21) }));
    expect(r).toEqual({ ok: false, errors: { aliases: '別名最多 20 個（現在 21 個）' } });
  });

  it('21 行但有一行重複 → 整理後 20 個，可以', () => {
    expect(validateVenueAbout(venue(), form({ aliases: `${lines(20)}\n別名3` })).ok).toBe(true);
  });

  it('每個別名 100 字可以（用 Unicode 字元算，不是 UTF-16 長度）；101 字擋下並指出是哪一個', () => {
    expect(validateVenueAbout(venue(), form({ aliases: ASTRAL.repeat(100) })).ok).toBe(true);
    const r = validateVenueAbout(venue(), form({ aliases: `短的\n${'長'.repeat(101)}` }));
    expect(r).toEqual({ ok: false, errors: { aliases: '每個別名最多 100 字（「長長長長長長長長…」有 101 字）' } });
  });

  it('個數與字數都超過 → 兩個問題一起說', () => {
    const r = validateVenueAbout(venue(), form({ aliases: `${lines(21)}\n${'長'.repeat(101)}` }));
    expect(r).toEqual({
      ok: false,
      errors: { aliases: '別名最多 20 個（現在 22 個）；每個別名最多 100 字（「長長長長長長長長…」有 101 字）' },
    });
  });

  it('簡介 1000 字可以（Unicode 字元）；1001 字擋下並說現在幾字', () => {
    expect(validateVenueAbout(venue(), form({ description: ASTRAL.repeat(1000) })).ok).toBe(true);
    const r = validateVenueAbout(venue(), form({ description: '字'.repeat(1001) }));
    expect(r).toEqual({ ok: false, errors: { description: '簡介最多 1000 字（現在 1001 字）' } });
  });

  it('簡介字數用整理後的算：\\r\\n 算一個換行、頭尾空白不算', () => {
    const text = `  ${'甲'.repeat(500)}\r\n${'乙'.repeat(499)}  `;
    expect(validateVenueAbout(venue(), form({ description: text })).ok).toBe(true);
  });
});

describe('validateVenueAbout：內容和原本一樣（同伺服器）', () => {
  const SAME = { ok: false, errors: { content: '內容和原本一樣，沒有要改的地方。' } };

  it('打開表單沒改就送出 → 擋下', () => {
    const opened = venue();
    expect(validateVenueAbout(opened, venueToAboutForm(opened))).toEqual(SAME);
  });

  it('舊資料頭尾的空白、空的與重複的別名不算差別', () => {
    const opened = venue({ aliases: [' 逢甲商圈 ', '', '逢甲商圈'], description: '  原本的簡介 \n' });
    expect(validateVenueAbout(opened, form({ aliases: '逢甲商圈', description: '原本的簡介' }))).toEqual(SAME);
  });

  it('舊簡介是 \\r\\n 換行、表單原樣送出 → 算一樣', () => {
    const opened = venue({ description: '第一段\r\n第二段' });
    expect(validateVenueAbout(opened, venueToAboutForm(opened))).toEqual(SAME);
  });

  it('沒有別名、沒有簡介，表單也空白 → 擋下', () => {
    const opened = venue({ aliases: [], description: null });
    expect(validateVenueAbout(opened, form({ aliases: '', description: '  ' }))).toEqual(SAME);
  });

  it('別名換順序算有改', () => {
    const opened = venue({ aliases: ['甲', '乙'] });
    expect(validateVenueAbout(opened, form({ aliases: '乙\n甲' })).ok).toBe(true);
  });

  it('只改簡介、只改別名、清空其中一個都算有改', () => {
    expect(validateVenueAbout(venue(), form({ description: '新的簡介' })).ok).toBe(true);
    expect(validateVenueAbout(venue(), form({ aliases: '逢甲商圈\n逢甲夜市' })).ok).toBe(true);
    expect(validateVenueAbout(venue(), form({ description: '' })).ok).toBe(true);
    expect(validateVenueAbout(venue(), form({ aliases: '' })).ok).toBe(true);
  });

  it('欄位有錯時不同時說「沒有要改的地方」（先修標紅色的欄位）', () => {
    const many = Array.from({ length: 21 }, (_, i) => `舊別名${i}`);
    const opened = venue({ aliases: many });
    const r = validateVenueAbout(opened, venueToAboutForm(opened));
    expect(r).toEqual({ ok: false, errors: { aliases: '別名最多 20 個（現在 21 個）' } });
  });
});

describe('countAboutFieldErrors', () => {
  it('只算標紅色的欄位（不含「內容和原本一樣」）', () => {
    expect(countAboutFieldErrors({})).toBe(0);
    expect(countAboutFieldErrors({ content: 'x' })).toBe(0);
    expect(countAboutFieldErrors({ aliases: 'x', description: 'y', content: 'z' })).toBe(2);
  });
});

describe('aliasPreview／descriptionCountText（欄位底下的即時說明）', () => {
  it('別名：拆開、整理後的結果與個數', () => {
    expect(aliasPreview('逢甲商圈、逢甲夜市\n逢甲商圈\n')).toBe('會存成 2 個別名：逢甲商圈、逢甲夜市');
  });

  it('別名空白 → 說明沒有別名時怎麼搜尋', () => {
    expect(aliasPreview(' \n、')).toBe('不放別名：攤販要打場地名稱才搜尋得到。');
  });

  it('簡介字數：整理後的 Unicode 字元數', () => {
    expect(descriptionCountText('')).toBe('0／1000 字');
    expect(descriptionCountText(`  ${ASTRAL}甲\r\n乙  `)).toBe('4／1000 字');
  });
});

describe('aboutWarnings（不擋送出的提醒）', () => {
  const PHONE_OR_LINE =
    '簡介裡有電話號碼或 LINE：管理單位的電話請填在「修改基本資料」的電話欄（場地頁會變成可以直接撥打的按鈕）；個人攤商的電話、LINE 不能放。';
  const URL = '簡介裡有網址：場地頁的簡介不會變成可以點的連結；官方網站、社群專頁請填在「修改基本資料」。';

  it.each([
    '洽詢 04-2222-3333',
    '洽詢 (04)2222-3333',
    '攤主 0912-345-678',
    '攤主0912345678',
    '攤主 ０９１２－３４５－６７８',
    '歡迎加 LINE 詢問',
    '歡迎加ＬＩＮＥ詢問',
    'line id：abc',
  ])('電話或 LINE：%s', (description) => {
    expect(aboutWarnings({ description })).toEqual([PHONE_OR_LINE]);
  });

  it.each(['詳見 https://example.tw/a', '詳見 www.example.tw', '詳見 HTTP://EXAMPLE.TW'])('網址：%s', (description) => {
    expect(aboutWarnings({ description })).toEqual([URL]);
  });

  it('電話與網址都有 → 兩個提醒', () => {
    expect(aboutWarnings({ description: '04-2222-3333 https://example.tw' })).toEqual([PHONE_OR_LINE, URL]);
  });

  it.each([
    '營業時間 06:00-12:00，攤位約 100 個',
    '2026-12-04 開幕，每週二公休',
    // 英文字裡面的 l-i-n-e 不算
    '也有 online 報名、guideline 說明',
    '',
  ])('沒有電話、LINE、網址：%s', (description) => {
    expect(aboutWarnings({ description })).toEqual([]);
  });
});

const RESULT = {
  id: VID,
  short_id: 'V7K2Q9',
  version: 5,
  name: '逢甲夜市',
  aliases: ['逢甲商圈', '逢甲觀光夜市'],
  description: '新的簡介',
  status: 'published',
  source_id: '8a6e0f6c-0000-4000-8000-000000000002',
  verification_level: 'official_confirmed',
  verified_at: '2026-06-01T04:00:00+00:00',
};

describe('parseUpdatedVenueAbout', () => {
  it('伺服器回傳的內容', () => {
    expect(parseUpdatedVenueAbout(RESULT)).toEqual({
      id: VID,
      shortId: 'V7K2Q9',
      version: 5,
      name: '逢甲夜市',
      aliases: ['逢甲商圈', '逢甲觀光夜市'],
      description: '新的簡介',
      status: 'published',
      verificationLevel: 'official_confirmed',
      verifiedAt: '2026-06-01T04:00:00+00:00',
    });
  });

  it('沒有別名、沒有簡介、沒有代碼、匯入後沒確認過（確認時間 null）也可以', () => {
    const r = parseUpdatedVenueAbout({
      ...RESULT,
      short_id: null,
      aliases: [],
      description: null,
      source_id: null,
      verification_level: 'unverified',
      verified_at: null,
    });
    expect(r).toMatchObject({ shortId: null, aliases: [], description: null, verificationLevel: 'unverified', verifiedAt: null });
  });

  it.each([
    ['不是物件', null],
    ['id 不是 UUID', { ...RESULT, id: 'abc' }],
    ['沒有 short_id 這個鍵', { ...RESULT, short_id: undefined }],
    ['版本號 0', { ...RESULT, version: 0 }],
    ['名稱空白', { ...RESULT, name: '' }],
    ['別名不是清單', { ...RESULT, aliases: '逢甲商圈' }],
    ['別名是 null', { ...RESULT, aliases: null }],
    ['別名裡有數字', { ...RESULT, aliases: ['逢甲商圈', 3] }],
    ['別名裡有空白的', { ...RESULT, aliases: ['逢甲商圈', ' '] }],
    ['簡介是空字串', { ...RESULT, description: '' }],
    ['沒有 description 這個鍵', { ...RESULT, description: undefined }],
    ['狀態不認得', { ...RESULT, status: 'gone' }],
    ['可信度不認得', { ...RESULT, verification_level: 'sure' }],
    ['確認時間是空字串', { ...RESULT, verified_at: '' }],
  ])('格式不對：%s', (_label, raw) => {
    expect(() => parseUpdatedVenueAbout(raw)).toThrow(UpdatedVenueAboutFormatError);
  });
});

describe('updatedAboutOutcomeLines（成功畫面）', () => {
  it('已發佈：存了什麼＋搜尋與場地頁馬上用新的', () => {
    expect(
      updatedAboutOutcomeLines({ aliases: ['逢甲商圈', '逢甲觀光夜市'], description: `${ASTRAL}簡介`, status: 'published' }),
    ).toEqual([
      '別名 2 個：逢甲商圈、逢甲觀光夜市',
      '簡介 3 字（在下面）。',
      '搜尋馬上用新的別名找得到這個場地，場地頁顯示新的簡介。',
    ]);
  });

  it('草稿：只有管理員看得到', () => {
    expect(updatedAboutOutcomeLines({ aliases: [], description: null, status: 'draft' })).toEqual([
      '沒有別名。',
      '沒有簡介。',
      '這個場地還是草稿，只有管理員看得到；發佈之後攤販才搜尋得到、看得到簡介。',
    ]);
  });

  it.each([
    ['temporarily_closed', '暫停營業'],
    ['permanently_closed', '已歇業'],
  ] as const)('%s：場地頁會顯示，搜尋只找已發佈的', (status, label) => {
    expect(updatedAboutOutcomeLines({ aliases: ['甲'], description: '乙', status })[2]).toBe(
      `這個場地目前是「${label}」：場地頁會顯示新的簡介；搜尋只找已發佈的場地，用別名也一樣。`,
    );
  });
});

// 和伺服器、CSV 匯入對得上：直接讀原始檔比對（改了一邊沒改另一邊會失敗）。
// 刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const ROOT = [__dirname, '..', '..', '..'].join('/');
const read = (rel: string) => readFileSync(`${ROOT}/${rel}`, 'utf8');

describe('與伺服器（migration 20261204000007）、CSV 匯入的規則一致', () => {
  const migration = read('supabase/migrations/20261204000007_admin_venue_about.sql');

  it('上限：20 個、每個 100 字、簡介 1000 字', () => {
    expect(migration).toContain(`if pg_catalog.cardinality(v_aliases) > ${ABOUT_LIMITS.aliases} then`);
    expect(migration).toContain(`pg_catalog.char_length(a) > ${ABOUT_LIMITS.alias})`);
    expect(migration).toContain(`if pg_catalog.char_length(v_description) > ${ABOUT_LIMITS.description} then`);
  });

  it('伺服器擋下的分隔符號，表單都會拆開（拆完送出去不會被擋）', () => {
    const blocked = /a ~ E'\[([^\]]+)\]'/.exec(migration)?.[1] ?? '';
    const separators = Array.from(blocked.replace(/\\[rnt]/g, ''));
    expect(separators).toEqual([',', '、', ';', '；', '，']);
    for (const s of separators) expect(splitAliasInput(`甲${s}乙`)).toEqual(['甲', '乙']);
    // 伺服器另外擋的 \r \n \t：表單把換行當分隔、tab 換成空白
    expect(splitAliasInput('甲\r乙\n丙\t丁')).toEqual(['甲', '乙', '丙 丁']);
  });

  it('CSV 匯入用同一組符號切別名', () => {
    expect(read('src/lib/importVenueCsv.ts')).toContain('const ALIAS_SPLIT_RE = /[,、;；，]/;');
  });
});
