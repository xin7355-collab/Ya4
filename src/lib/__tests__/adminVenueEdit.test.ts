import { describe, expect, it } from '@jest/globals';

import {
  UpdatedVenueFormatError,
  VenueStatusFormatError,
  changedVenueFields,
  countEditVenueFieldErrors,
  legalBasisError,
  legalBasisHint,
  parseUpdatedVenue,
  parseVenueStatusResult,
  statusConfirmCopy,
  updatedVenueOutcomeLines,
  validateEditVenue,
  venueStatusAction,
  venueStatusDoneText,
  venueToEditForm,
  venueUrlError,
  type EditVenueForm,
  type EditableVenue,
  type UpdatedVenue,
} from '@/lib/adminVenueEdit';

// 用 fromCodePoint 寫：原始碼裡不放看不見的字元（隱形字元檢查會擋）
const FULL_WIDTH_SPACE = String.fromCodePoint(0x3000);
const NBSP = String.fromCodePoint(0xa0);
const BOM = String.fromCodePoint(0xfeff);

const VID = '5f0c7a8e-2b1d-4c3e-9a6f-1e2d3c4b5a69';

const venue = (patch: Partial<EditableVenue> = {}): EditableVenue => ({
  id: VID,
  version: 7,
  status: 'published',
  name: '臺中第五市場',
  venueKind: 'public_market',
  legalBasis: 'public_market',
  address: '臺中市西區民權路 1 號',
  managerOrg: '第五市場自治會',
  websiteUrl: 'https://www.taichung.gov.tw/market5',
  socialUrl: null,
  ...patch,
});

/** 原本的場地帶進表單，再改一些欄位；確認方式預設現場 */
const edited = (original: EditableVenue, patch: Partial<EditVenueForm> = {}): EditVenueForm => ({
  ...venueToEditForm(original),
  method: 'onsite',
  ...patch,
});

function errorsOf(original: EditableVenue, form: EditVenueForm) {
  const r = validateEditVenue(original, form);
  if (r.ok) throw new Error('預期檢查不通過');
  return r.errors;
}

function requestOf(original: EditableVenue, form: EditVenueForm) {
  const r = validateEditVenue(original, form);
  if (!r.ok) throw new Error(`預期檢查通過：${JSON.stringify(r.errors)}`);
  return r.request;
}

describe('venueToEditForm', () => {
  it('帶入七個欄位（沒有的是空字串）；確認方式每次重選、不沿用', () => {
    expect(venueToEditForm(venue())).toEqual({
      name: '臺中第五市場',
      venueKind: 'public_market',
      legalBasis: 'public_market',
      address: '臺中市西區民權路 1 號',
      managerOrg: '第五市場自治會',
      websiteUrl: 'https://www.taichung.gov.tw/market5',
      socialUrl: '',
      method: null,
      evidenceUrl: '',
    });
  });

  it('舊資料頭尾的空白（含全形空白）不帶進表單', () => {
    const f = venueToEditForm(
      venue({ name: ` 第五市場${FULL_WIDTH_SPACE}`, address: '  ', managerOrg: `${NBSP}自治會`, socialUrl: ' https://x.tw ' }),
    );
    expect(f.name).toBe('第五市場');
    expect(f.address).toBe('');
    expect(f.managerOrg).toBe('自治會');
    expect(f.socialUrl).toBe('https://x.tw');
  });
});

describe('validateEditVenue：通過', () => {
  it('只改名稱：七個欄位整份送，沒有的送 null；版本號與場地 id 用打開時的；不是官方公告不送網址', () => {
    expect(requestOf(venue(), edited(venue(), { name: '  第五市場（西區）  ' }))).toEqual({
      venueId: VID,
      version: 7,
      venue: {
        name: '第五市場（西區）',
        venue_kind: 'public_market',
        legal_basis: 'public_market',
        address: '臺中市西區民權路 1 號',
        manager_org: '第五市場自治會',
        website_url: 'https://www.taichung.gov.tw/market5',
        social_url: null,
      },
      method: 'onsite',
      evidenceUrl: null,
    });
  });

  it('清空欄位送 null（不是空字串、也不是不送）：伺服器才分得出「清空」', () => {
    const req = requestOf(venue(), edited(venue(), { address: '   ', websiteUrl: '' }));
    expect(req.venue.address).toBeNull();
    expect(req.venue.website_url).toBeNull();
    expect(Object.keys(req.venue).sort()).toEqual(
      ['address', 'legal_basis', 'manager_org', 'name', 'social_url', 'venue_kind', 'website_url'],
    );
  });

  it('官方公告送去掉空白的公告網址；電話、現場不送（切換確認方式後藏起來的網址不會被偷偷送出）', () => {
    const base = edited(venue(), { socialUrl: 'https://www.facebook.com/market5' });
    expect(requestOf(venue(), { ...base, method: 'official_notice', evidenceUrl: ' https://www.taichung.gov.tw/n/1 ' }))
      .toMatchObject({ method: 'official_notice', evidenceUrl: 'https://www.taichung.gov.tw/n/1' });
    expect(requestOf(venue(), { ...base, method: 'phone', evidenceUrl: 'https://www.taichung.gov.tw/n/1' }))
      .toMatchObject({ method: 'phone', evidenceUrl: null });
  });

  it('只改類型或只改合法性也算有改', () => {
    expect(requestOf(venue(), edited(venue(), { venueKind: 'night_market' })).venue.venue_kind).toBe('night_market');
    expect(requestOf(venue(), edited(venue(), { legalBasis: 'vendor_zone' })).venue.legal_basis).toBe('vendor_zone');
  });

  it('草稿可以把合法性改回未查證', () => {
    const draft = venue({ status: 'draft' });
    expect(requestOf(draft, edited(draft, { legalBasis: 'unknown' })).venue.legal_basis).toBe('unknown');
  });

  it('匯入時就未查證的公開場地，維持未查證也能改其他欄位', () => {
    const legacy = venue({ legalBasis: 'unknown' });
    expect(requestOf(legacy, edited(legacy, { address: '臺中市西區民權路 2 號' })).venue.legal_basis).toBe('unknown');
  });

  it('名稱剛好 100 字、地址 200 字、管理單位 100 字可以（emoji 算一個字，與 Postgres char_length 相同）', () => {
    const req = requestOf(
      venue(),
      edited(venue(), { name: '🏮'.repeat(100), address: '路'.repeat(200), managerOrg: '會'.repeat(100) }),
    );
    expect(Array.from(req.venue.name)).toHaveLength(100);
  });

  it('網址大寫的 HTTPS:// 也可以（伺服器不分大小寫）；頭尾空白去掉', () => {
    const req = requestOf(venue(), edited(venue(), { socialUrl: `  HTTPS://www.facebook.com/m5${FULL_WIDTH_SPACE}` }));
    expect(req.venue.social_url).toBe('HTTPS://www.facebook.com/m5');
  });
});

describe('validateEditVenue：擋下', () => {
  it('名稱空白（含只有全形空白）', () => {
    expect(errorsOf(venue(), edited(venue(), { name: `  ${FULL_WIDTH_SPACE} ` })).name).toBe('請輸入場地名稱。');
  });

  it('名稱 101 字、地址 201 字、管理單位 101 字', () => {
    const e = errorsOf(venue(), edited(venue(), { name: '市'.repeat(101), address: '路'.repeat(201), managerOrg: '會'.repeat(101) }));
    expect(e.name).toBe('名稱最多 100 個字。');
    expect(e.address).toBe('地址最多 200 個字。');
    expect(e.managerOrg).toBe('管理單位最多 100 個字。');
  });

  it.each([
    ['http://', 'http://www.taichung.gov.tw'],
    ['沒有 https', 'www.taichung.gov.tw'],
    ['帳號密碼', 'https://user:pw@www.taichung.gov.tw'],
    ['中間有空白', 'https://www.taichung.gov.tw/a b'],
    ['中間有全形空白', `https://www.taichung.gov.tw/a${FULL_WIDTH_SPACE}b`],
    ['中間有不換行空白', `https://www.taichung.gov.tw/a${NBSP}b`],
    ['中間有 BOM', `https://www.taichung.gov.tw/a${BOM}b`],
    ['主機名稱不是英數字開頭', 'https://-x.tw'],
  ])('官方網站：%s', (_label, url) => {
    expect(errorsOf(venue(), edited(venue(), { websiteUrl: url })).websiteUrl).toBe(
      '網址要以 https:// 開頭、不能有空白或帳號密碼（例：https://www.taichung.gov.tw/…）。',
    );
  });

  it('社群專頁的例子是社群網站的網址', () => {
    expect(errorsOf(venue(), edited(venue(), { socialUrl: 'facebook.com/m5' })).socialUrl).toBe(
      '網址要以 https:// 開頭、不能有空白或帳號密碼（例：https://www.facebook.com/…）。',
    );
  });

  it('網址 2048 字可以、2049 字不行', () => {
    const at = (n: number) => `https://x.tw/${'a'.repeat(n - 'https://x.tw/'.length)}`;
    expect(venueUrlError('websiteUrl', at(2048))).toBeNull();
    expect(venueUrlError('websiteUrl', at(2049))).toBe('網址最多 2048 個字。');
    expect(venueUrlError('socialUrl', '   ')).toBeNull();
  });

  it('已發佈的場地不能把合法性改回未查證（請先改回草稿）', () => {
    expect(errorsOf(venue(), edited(venue(), { legalBasis: 'unknown' })).legalBasis).toBe(
      '已發佈的場地不能把合法性改回「未查證」：要先在場地管理頁按「改回草稿」，再來改合法性。',
    );
  });

  it('暫停營業、已結束營業的場地也不行（這裡改不回草稿，請找 Claude）', () => {
    const closed = venue({ status: 'temporarily_closed' });
    expect(errorsOf(closed, edited(closed, { legalBasis: 'unknown' })).legalBasis).toBe(
      '「暫停營業」的場地不能把合法性改回「未查證」（要處理請找 Claude）。',
    );
    const ended = venue({ status: 'permanently_closed' });
    expect(errorsOf(ended, edited(ended, { legalBasis: 'unknown' })).legalBasis).toContain('「已結束營業」');
  });

  it('內容和原本一樣：請改用「確認資料仍正確」', () => {
    expect(errorsOf(venue(), edited(venue())).content).toBe(
      '內容和原本一樣，沒有要改的地方。資料都還正確的話，請回場地管理頁按「確認資料仍正確」。',
    );
  });

  it('只差頭尾空白、或舊資料本來就有頭尾空白，都算沒改', () => {
    expect(errorsOf(venue(), edited(venue(), { name: ' 臺中第五市場 ', websiteUrl: 'https://www.taichung.gov.tw/market5  ' })).content)
      .toBeDefined();
    const padded = venue({ name: '臺中第五市場  ', address: ` 臺中市西區民權路 1 號${FULL_WIDTH_SPACE}`, socialUrl: '  ' });
    expect(errorsOf(padded, edited(padded)).content).toBeDefined();
  });

  it('沒選確認方式；官方公告沒附網址（錯誤一起列出、一起算數量）', () => {
    const e = errorsOf(venue(), edited(venue(), { method: null }));
    expect(e).toEqual({
      content: '內容和原本一樣，沒有要改的地方。資料都還正確的話，請回場地管理頁按「確認資料仍正確」。',
      method: '請選這筆資料是怎麼確認的。',
    });
    // 「內容一樣」不是哪一欄的錯：標紅色的欄位只有確認方式
    expect(countEditVenueFieldErrors(e)).toBe(1);
    expect(errorsOf(venue(), edited(venue(), { name: '新名稱', method: 'official_notice' })).evidenceUrl).toBe(
      '選「官方公告」時要附上公告網址。',
    );
  });

  it('名稱空白時不另外說「內容一樣」（先修名稱）', () => {
    const e = errorsOf(venue(), edited(venue(), { name: '' }));
    expect(e.name).toBeDefined();
    expect(e.content).toBeUndefined();
  });
});

describe('legalBasisError', () => {
  it.each([
    ['草稿改回未查證', 'draft', 'public_market', 'unknown', false],
    ['已發佈換成另一個依據', 'published', 'public_market', 'vendor_zone', false],
    ['已發佈本來就未查證', 'published', 'unknown', 'unknown', false],
    ['已發佈改回未查證', 'published', 'public_market', 'unknown', true],
    ['暫停營業改回未查證', 'temporarily_closed', 'event_permit', 'unknown', true],
  ] as const)('%s', (_label, status, from, to, blocked) => {
    expect(legalBasisError({ status, legalBasis: from }, to) !== null).toBe(blocked);
  });
});

describe('legalBasisHint', () => {
  it('依打開時的狀態說明合法性能怎麼選', () => {
    expect(legalBasisHint({ status: 'draft', legalBasis: 'unknown' })).toBe(
      '只收錄有管理或主辦單位的地點；合法性未查證的場地不能發佈。',
    );
    expect(legalBasisHint({ status: 'published', legalBasis: 'unknown' })).toBe(
      '這個場地匯入時就沒查證。查證後選依據；選了之後就不能再改回未查證。',
    );
    expect(legalBasisHint({ status: 'published', legalBasis: 'vendor_zone' })).toBe(
      '已發佈的場地不能改回「合法性未查證」（要先改回草稿）。',
    );
    expect(legalBasisHint({ status: 'permanently_closed', legalBasis: 'vendor_zone' })).toBe(
      '「已結束營業」的場地不能改回「合法性未查證」。',
    );
  });
});

describe('changedVenueFields', () => {
  it('依表單順序列出不同的欄位；空字串與 null 一樣、頭尾空白不算', () => {
    const before = venue();
    expect(
      changedVenueFields(before, {
        ...before,
        name: ' 臺中第五市場 ',
        socialUrl: '',
        websiteUrl: null,
        legalBasis: 'vendor_zone',
        managerOrg: '臺中市政府經濟發展局',
      }),
    ).toEqual(['legalBasis', 'managerOrg', 'websiteUrl']);
    expect(changedVenueFields(before, { ...before })).toEqual([]);
  });
});

const updatedRow = {
  id: VID,
  short_id: 'TC0123',
  version: 8,
  name: '第五市場（西區）',
  venue_kind: 'public_market',
  legal_basis: 'public_market',
  address: '臺中市西區民權路 1 號',
  manager_org: null,
  website_url: 'https://www.taichung.gov.tw/market5',
  social_url: null,
  status: 'published',
  district_code: '66000060',
  district_name: '西區',
  source_id: '0a9c7a8e-2b1d-4c3e-9a6f-1e2d3c4b5a00',
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T05:20:00.000Z',
};

describe('parseUpdatedVenue', () => {
  it('轉成 App 的欄位名稱', () => {
    expect(parseUpdatedVenue(updatedRow)).toEqual({
      id: VID,
      shortId: 'TC0123',
      version: 8,
      name: '第五市場（西區）',
      venueKind: 'public_market',
      legalBasis: 'public_market',
      address: '臺中市西區民權路 1 號',
      managerOrg: null,
      websiteUrl: 'https://www.taichung.gov.tw/market5',
      socialUrl: null,
      status: 'published',
      districtName: '西區',
      verificationLevel: 'staff_verified',
      verifiedAt: '2026-12-03T05:20:00.000Z',
    });
  });

  it.each([
    ['不是物件', null],
    ['id 不是 uuid', { ...updatedRow, id: 'x' }],
    ['版本號是字串', { ...updatedRow, version: '8' }],
    ['版本號是 0', { ...updatedRow, version: 0 }],
    ['名稱空字串', { ...updatedRow, name: '' }],
    ['不認得的類型', { ...updatedRow, venue_kind: 'mall' }],
    ['不認得的合法性', { ...updatedRow, legal_basis: 'maybe' }],
    ['少了地址這個鍵', (({ address: _a, ...rest }) => rest)(updatedRow)],
    ['社群專頁是數字', { ...updatedRow, social_url: 3 }],
    ['不認得的狀態', { ...updatedRow, status: 'hidden' }],
    ['不認得的可信度', { ...updatedRow, verification_level: 'gold' }],
    ['沒有確認時間', { ...updatedRow, verified_at: '' }],
  ])('格式不對就丟錯：%s', (_label, raw) => {
    expect(() => parseUpdatedVenue(raw)).toThrow(UpdatedVenueFormatError);
  });
});

describe('updatedVenueOutcomeLines', () => {
  const after = (patch: Partial<UpdatedVenue> = {}): UpdatedVenue => ({ ...parseUpdatedVenue(updatedRow), ...patch });

  it('已發佈：改了哪些＋大家會看到新內容', () => {
    expect(updatedVenueOutcomeLines(venue(), after())).toEqual([
      '改了：名稱、管理單位。',
      '場地頁、地圖與搜尋會顯示新的內容。',
    ]);
  });

  it('草稿：合法性查證過就提醒可以發佈，沒查證就說查證後才能發佈', () => {
    const draft = venue({ status: 'draft' });
    expect(updatedVenueOutcomeLines(draft, after({ status: 'draft' }))[1]).toBe(
      '這個場地還是草稿，只有管理員看得到；資料齊了就在場地管理頁按「發佈這個場地」。',
    );
    expect(updatedVenueOutcomeLines(draft, after({ status: 'draft', legalBasis: 'unknown' }))).toEqual([
      '改了：名稱、合法性、管理單位。',
      '這個場地還是草稿，只有管理員看得到；合法性查證後才能發佈。',
    ]);
  });

  it('暫停營業：說明目前的狀態', () => {
    expect(updatedVenueOutcomeLines(venue(), after({ status: 'temporarily_closed' }))[1]).toBe(
      '這個場地目前是「暫停營業」，場地頁會顯示新的內容。',
    );
  });
});

describe('venueStatusAction', () => {
  it('草稿、合法性查證過：可以發佈（帶管理頁讀到的版本號）', () => {
    expect(venueStatusAction(venue({ status: 'draft' }))).toEqual({
      kind: 'publish',
      request: { venueId: VID, version: 7, status: 'published' },
    });
  });

  it('草稿、合法性未查證：不能發佈，說明下一步', () => {
    expect(venueStatusAction(venue({ status: 'draft', legalBasis: 'unknown' }))).toEqual({
      kind: 'blocked',
      reason: '合法性還沒查證，不能發佈：先按上面的「修改基本資料」選合法性依據。',
    });
  });

  it('已發佈：可以改回草稿', () => {
    expect(venueStatusAction(venue())).toEqual({
      kind: 'unpublish',
      request: { venueId: VID, version: 7, status: 'draft' },
    });
  });

  it('暫停營業、已結束營業、已合併：這裡不能切換', () => {
    expect(venueStatusAction(venue({ status: 'temporarily_closed' }))).toEqual({
      kind: 'blocked',
      reason: '這個場地目前是「暫停營業」，不能在這裡發佈或改回草稿（要恢復營業請找 Claude）。',
    });
    expect(venueStatusAction(venue({ status: 'permanently_closed' })).kind).toBe('blocked');
    expect(venueStatusAction(venue({ status: 'merged' }))).toEqual({
      kind: 'blocked',
      reason: '這個場地已經合併到別的場地，不能發佈或改回草稿。',
    });
  });
});

describe('statusConfirmCopy', () => {
  it('發佈：說明誰會看到；不是紅字按鈕', () => {
    expect(statusConfirmCopy('publish', '第五市場')).toEqual({
      title: '發佈這個場地？',
      message: '發佈後所有人都看得到「第五市場」：地圖、搜尋與場地頁都會出現。',
      confirmLabel: '發佈',
      destructive: false,
    });
  });

  it('改回草稿：說明攤販會看不到；紅字按鈕', () => {
    expect(statusConfirmCopy('unpublish', '第五市場')).toMatchObject({
      title: '改回草稿？',
      confirmLabel: '改回草稿',
      destructive: true,
    });
  });
});

describe('parseVenueStatusResult／venueStatusDoneText', () => {
  const row = { id: VID, short_id: 'TC0123', name: '第五市場', version: 9, status: 'published' };

  it('解析並產生管理頁上的一句話', () => {
    const r = parseVenueStatusResult(row);
    expect(r).toEqual({ id: VID, shortId: 'TC0123', name: '第五市場', version: 9, status: 'published' });
    expect(venueStatusDoneText(r)).toBe('已發佈「第五市場」：所有人都看得到了。');
    expect(venueStatusDoneText({ ...r, status: 'draft' })).toBe('已改回草稿：「第五市場」現在只有管理員看得到。');
  });

  it.each([
    ['不是物件', 'ok'],
    ['id 不是 uuid', { ...row, id: '1' }],
    ['沒有名稱', { ...row, name: '' }],
    ['版本號不是整數', { ...row, version: 1.5 }],
    ['狀態不是草稿或已發佈', { ...row, status: 'temporarily_closed' }],
    ['代碼是數字', { ...row, short_id: 12 }],
  ])('格式不對就丟錯：%s', (_label, raw) => {
    expect(() => parseVenueStatusResult(raw)).toThrow(VenueStatusFormatError);
  });
});
