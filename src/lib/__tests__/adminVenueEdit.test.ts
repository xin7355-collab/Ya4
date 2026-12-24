import { describe, expect, it } from '@jest/globals';

import {
  PUBLISH_BLOCKED_ESTIMATED,
  UNKNOWN_LEGAL_OUTCOME,
  UpdatedVenueFormatError,
  VENUE_EDIT_MODE_OPTIONS,
  VenueStatusFormatError,
  changedVenueFields,
  countEditVenueFieldErrors,
  parseFixedVenueTypo,
  parseUpdatedVenue,
  parseVenueStatusResult,
  statusConfirmCopy,
  typoConflictMessage,
  typoConflicts,
  typoEditableFields,
  typoModeNote,
  typoRevertPatch,
  updatedVenueOutcomeLines,
  updatedVenueTrustLine,
  validateEditVenue,
  validateFixVenueTypo,
  validateVenueEdit,
  venueStatusAction,
  venueStatusDoneText,
  venueToEditForm,
  venueUrlError,
  type EditVenueForm,
  type EditableVenue,
  type UpdatedVenue,
} from '@/lib/adminVenueEdit';
import { LEGAL_BASIS } from '@/constants/kinds';
import { CONTACT_PHONE_MESSAGES } from '@/lib/contactPhone';
import type { LegalBasis } from '@/types/domain';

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
  contactPhone: null,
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
  it('帶入八個欄位（沒有的是空字串）；確認方式每次重選、不沿用', () => {
    expect(venueToEditForm(venue())).toEqual({
      name: '臺中第五市場',
      venueKind: 'public_market',
      legalBasis: 'public_market',
      address: '臺中市西區民權路 1 號',
      managerOrg: '第五市場自治會',
      contactPhone: '',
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
  it('只改名稱：八個欄位整份送，沒有的送 null；版本號與場地 id 用打開時的；不是官方公告不送網址', () => {
    expect(requestOf(venue(), edited(venue(), { name: '  第五市場（西區）  ' }))).toEqual({
      venueId: VID,
      version: 7,
      venue: {
        name: '第五市場（西區）',
        venue_kind: 'public_market',
        legal_basis: 'public_market',
        address: '臺中市西區民權路 1 號',
        manager_org: '第五市場自治會',
        contact_phone: null,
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
      ['address', 'contact_phone', 'legal_basis', 'manager_org', 'name', 'social_url', 'venue_kind', 'website_url'],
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

  it('已發佈、暫停營業、已歇業的場地也可以把合法性改回未查證（ADR-0021，migration 20261212000002）', () => {
    // 查到原本的依據不成立時直接改，不用先改回草稿讓場地從地圖消失
    for (const status of ['published', 'temporarily_closed', 'permanently_closed'] as const) {
      const v = venue({ status });
      expect(requestOf(v, edited(v, { legalBasis: 'unknown' })).venue.legal_basis).toBe('unknown');
    }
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
  contact_phone: null,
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
      contactPhone: null,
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
    ['少了電話這個鍵（還沒套用 20261204000003 的資料庫）', (({ contact_phone: _p, ...rest }) => rest)(updatedRow)],
    ['電話是數字', { ...updatedRow, contact_phone: 422223333 }],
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

  it('草稿：提醒資料齊了可以發佈（合法性未查證也一樣，ADR-0021）', () => {
    const draft = venue({ status: 'draft' });
    expect(updatedVenueOutcomeLines(draft, after({ status: 'draft' }))[1]).toBe(
      '這個場地還是草稿，只有管理員看得到；資料齊了就在場地管理頁按「發佈這個場地」。',
    );
    expect(updatedVenueOutcomeLines(draft, after({ status: 'draft', legalBasis: 'unknown' }))).toEqual([
      '改了：名稱、合法性、管理單位。',
      '這個場地還是草稿，只有管理員看得到；資料齊了就在場地管理頁按「發佈這個場地」。',
    ]);
  });

  it('暫停營業：說明目前的狀態', () => {
    expect(updatedVenueOutcomeLines(venue(), after({ status: 'temporarily_closed' }))[1]).toBe(
      '這個場地目前是「暫停營業」，場地頁會顯示新的內容。',
    );
  });

  it('已公開的場地改成合法性未查證：多一行說明攤販看到的會怎麼變（ADR-0021：不用先改回草稿）', () => {
    expect(updatedVenueOutcomeLines(venue(), after({ legalBasis: 'unknown' }))).toEqual([
      '改了：名稱、合法性、管理單位。',
      '場地頁、地圖與搜尋會顯示新的內容。',
      UNKNOWN_LEGAL_OUTCOME,
    ]);
    expect(UNKNOWN_LEGAL_OUTCOME).toContain('「合法性未查證」');
    expect(UNKNOWN_LEGAL_OUTCOME).toContain('地圖、搜尋、找攤位照常列出');
    expect(UNKNOWN_LEGAL_OUTCOME).toContain('打開「只看合法性已查證」時才不列');
    // 暫停營業、已歇業也說（恢復營業後就會公開）
    for (const status of ['temporarily_closed', 'permanently_closed'] as const) {
      expect(updatedVenueOutcomeLines(venue({ status }), after({ status, legalBasis: 'unknown' })).at(-1)).toBe(
        UNKNOWN_LEGAL_OUTCOME,
      );
    }
    // 草稿（還沒公開）、本來就是未查證（沒有變化）、改成查證過的類別：不說
    expect(updatedVenueOutcomeLines(venue({ status: 'draft' }), after({ status: 'draft', legalBasis: 'unknown' }))).not.toContain(
      UNKNOWN_LEGAL_OUTCOME,
    );
    expect(updatedVenueOutcomeLines(venue({ legalBasis: 'unknown' }), after({ legalBasis: 'unknown' }))).not.toContain(
      UNKNOWN_LEGAL_OUTCOME,
    );
    expect(updatedVenueOutcomeLines(venue({ legalBasis: 'unknown' }), after({ legalBasis: 'vendor_zone' }))).not.toContain(
      UNKNOWN_LEGAL_OUTCOME,
    );
  });
});

describe('venueStatusAction', () => {
  it('草稿：可以發佈（帶管理頁讀到的版本號）；合法性未查證也可以（ADR-0021，migration 20261212000002）', () => {
    expect(venueStatusAction(venue({ status: 'draft' }), false)).toEqual({
      kind: 'publish',
      request: { venueId: VID, version: 7, status: 'published' },
    });
    expect(venueStatusAction(venue({ status: 'draft', legalBasis: 'unknown' }), false)).toEqual({
      kind: 'publish',
      request: { venueId: VID, version: 7, status: 'published' },
    });
  });

  it('已發佈：可以改回草稿', () => {
    expect(venueStatusAction(venue(), false)).toEqual({
      kind: 'unpublish',
      request: { venueId: VID, version: 7, status: 'draft' },
    });
  });

  it('合法性不影響發佈與改回草稿：每一種合法性在每一種狀態的結果都和查證過的一樣（ADR-0021）', () => {
    for (const legalBasis of Object.keys(LEGAL_BASIS) as LegalBasis[]) {
      for (const status of ['draft', 'published', 'temporarily_closed', 'permanently_closed', 'merged'] as const) {
        for (const estimated of [false, true]) {
          expect(venueStatusAction(venue({ status, legalBasis }), estimated)).toEqual(
            venueStatusAction(venue({ status, legalBasis: 'public_market' }), estimated),
          );
        }
      }
    }
    // 已發佈、未查證：照樣可以改回草稿（匯入時就是未查證的已發佈場地）
    expect(venueStatusAction(venue({ status: 'published', legalBasis: 'unknown' }), false)).toEqual({
      kind: 'unpublish',
      request: { venueId: VID, version: 7, status: 'draft' },
    });
  });

  it('暫停營業、已歇業、已合併：這裡不能切換；暫停與歇業指到「下架」入口（不再請找 Claude）', () => {
    expect(venueStatusAction(venue({ status: 'temporarily_closed' }), false)).toEqual({
      kind: 'blocked',
      reason: '這個場地目前是「暫停營業」，不能在這裡發佈或改回草稿；要恢復營業、改營業狀態或刪除，請按最下面的按鈕。',
    });
    expect(venueStatusAction(venue({ status: 'permanently_closed' }), false)).toEqual({
      kind: 'blocked',
      reason: '這個場地目前是「已歇業」，不能在這裡發佈或改回草稿；要恢復營業、改營業狀態或刪除，請按最下面的按鈕。',
    });
    expect(venueStatusAction(venue({ status: 'merged' }), false)).toEqual({
      kind: 'blocked',
      reason: '這個場地已經合併到別的場地，不能發佈或改回草稿。',
    });
  });

  it('草稿、位置是估計的還沒確認：不能發佈，說出兩個做法（與伺服器的 PT409 同一個條件）', () => {
    expect(venueStatusAction(venue({ status: 'draft' }), true)).toEqual({
      kind: 'blocked',
      reason: PUBLISH_BLOCKED_ESTIMATED,
    });
    expect(PUBLISH_BLOCKED_ESTIMATED).toContain('「改位置」');
    expect(PUBLISH_BLOCKED_ESTIMATED).toContain('「位置沒錯」');
  });

  it('合法性未查證又是估計的位置：只說位置（合法性不擋發佈，伺服器也只擋位置）', () => {
    expect(venueStatusAction(venue({ status: 'draft', legalBasis: 'unknown' }), true)).toEqual({
      kind: 'blocked',
      reason: PUBLISH_BLOCKED_ESTIMATED,
    });
  });

  it('已發佈的場地位置是估計的（理論上不會有）：還是可以改回草稿，不擋', () => {
    expect(venueStatusAction(venue(), true)).toEqual({
      kind: 'unpublish',
      request: { venueId: VID, version: 7, status: 'draft' },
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

// ---------------------------------------------------------------------------
// 只改錯字（admin_fix_venue_typo，migration 20261203000011）
// ---------------------------------------------------------------------------

/** 原本的場地帶進表單，再改一些欄位（只改錯字不用選確認方式） */
const typoForm = (original: EditableVenue, patch: Partial<EditVenueForm> = {}): EditVenueForm => ({
  ...venueToEditForm(original),
  ...patch,
});

function typoErrorsOf(original: EditableVenue, form: EditVenueForm) {
  const r = validateFixVenueTypo(original, form);
  if (r.ok) throw new Error('預期檢查不通過');
  return r.errors;
}

function typoRequestOf(original: EditableVenue, form: EditVenueForm) {
  const r = validateFixVenueTypo(original, form);
  if (!r.ok) throw new Error(`預期檢查通過：${JSON.stringify(r.errors)}`);
  return r.request;
}

const conflictText = (list: string) =>
  `只改錯字存不了剛剛的修改：${list}。要保留就改選「查證後修改」；不要的話按「改回原本的」。`;

describe('VENUE_EDIT_MODE_OPTIONS', () => {
  it('兩個選項：查證後修改、只改錯字；說明寫出確認時間會不會換', () => {
    expect(VENUE_EDIT_MODE_OPTIONS.map((o) => o.value)).toEqual(['verified', 'typo']);
    expect(VENUE_EDIT_MODE_OPTIONS.map((o) => o.label)).toEqual(['查證後修改', '只改錯字']);
    expect(VENUE_EDIT_MODE_OPTIONS[0]?.hint).toMatch(/確認時間換成現在/);
    expect(VENUE_EDIT_MODE_OPTIONS[1]?.hint).toMatch(/不算重新確認.*確認時間維持原本的/);
  });
});

describe('validateFixVenueTypo：通過', () => {
  it('只改名稱：剛好送三個鍵（不送類型、合法性、網址）；版本號與場地 id 用打開時的', () => {
    const req = typoRequestOf(venue(), typoForm(venue(), { name: '臺中第五市場（西區）' }));
    expect(req).toEqual({
      venueId: VID,
      version: 7,
      venue: { name: '臺中第五市場（西區）', address: '臺中市西區民權路 1 號', manager_org: '第五市場自治會' },
    });
    expect(Object.keys(req.venue).sort()).toEqual(['address', 'manager_org', 'name']);
  });

  it('表單上選過的確認方式與公告網址不送、也不檢查（只改錯字不算重新確認）', () => {
    const req = typoRequestOf(
      venue(),
      typoForm(venue(), { name: '第五市場', method: 'official_notice', evidenceUrl: 'http://不是網址' }),
    );
    expect(Object.keys(req).sort()).toEqual(['venue', 'venueId', 'version']);
  });

  it('只改地址或只改管理單位也算有改；去頭尾空白（含全形空白、不換行空白）', () => {
    const addr = typoRequestOf(venue(), typoForm(venue(), { address: ` 臺中市西區民權路 2 號${FULL_WIDTH_SPACE}` }));
    expect(addr.venue.address).toBe('臺中市西區民權路 2 號');
    const org = typoRequestOf(venue(), typoForm(venue(), { managerOrg: `${NBSP}第五市場自治委員會` }));
    expect(org.venue.manager_org).toBe('第五市場自治委員會');
  });

  it('原本沒有地址、管理單位（含舊資料只有空白的）：送 null，不是空字串', () => {
    const o = venue({ address: null, managerOrg: `${FULL_WIDTH_SPACE} ` });
    expect(typoRequestOf(o, typoForm(o, { name: '第五市場' })).venue).toEqual({
      name: '第五市場',
      address: null,
      manager_org: null,
    });
  });

  it('合法性、狀態不在檢查裡：匯入時就未查證的公開場地、暫停營業的場地都能改錯字', () => {
    const o = venue({ legalBasis: 'unknown', status: 'temporarily_closed' });
    expect(typoRequestOf(o, typoForm(o, { name: '第五市場' })).venue.name).toBe('第五市場');
  });

  it('名稱剛好 100 字、地址 200 字、管理單位 100 字可以（emoji 算一個字）', () => {
    const req = typoRequestOf(
      venue(),
      typoForm(venue(), { name: '😀'.repeat(100), address: '址'.repeat(200), managerOrg: '單'.repeat(100) }),
    );
    expect(req.venue.name).toBe('😀'.repeat(100));
  });
});

describe('validateFixVenueTypo：擋下', () => {
  it('名稱空白（含只有全形空白）；不另外說「內容一樣」', () => {
    expect(typoErrorsOf(venue(), typoForm(venue(), { name: FULL_WIDTH_SPACE }))).toEqual({ name: '請輸入場地名稱。' });
  });

  it('名稱 101 字、地址 201 字、管理單位 101 字', () => {
    expect(
      typoErrorsOf(venue(), typoForm(venue(), { name: '名'.repeat(101), address: '址'.repeat(201), managerOrg: '單'.repeat(101) })),
    ).toEqual({ name: '名稱最多 100 個字。', address: '地址最多 200 個字。', managerOrg: '管理單位最多 100 個字。' });
  });

  it('原本有的地址、管理單位不能清空：標在格子上，說要改選查證後修改', () => {
    expect(typoErrorsOf(venue(), typoForm(venue(), { address: FULL_WIDTH_SPACE, managerOrg: '' }))).toEqual({
      address: '只改錯字不能清空地址；要拿掉地址，請改選「查證後修改」。',
      managerOrg: '只改錯字不能清空管理單位；要拿掉管理單位，請改選「查證後修改」。',
    });
  });

  it('原本沒有的地址、管理單位（含舊資料只有空白的）不能填上；那兩格看不到，所以不另外標字數', () => {
    const o = venue({ address: null, managerOrg: FULL_WIDTH_SPACE });
    expect(typoErrorsOf(o, typoForm(o, { address: '址'.repeat(201), managerOrg: '自治會' }))).toEqual({
      mode: conflictText('新增地址、新增管理單位'),
    });
  });

  it('類型、合法性、網址改過（先在查證後修改改的）：依表單順序列出；不另外說「內容一樣」', () => {
    const form = typoForm(venue(), {
      venueKind: 'night_market',
      legalBasis: 'unknown',
      websiteUrl: '',
      socialUrl: 'https://www.facebook.com/market5',
    });
    expect(typoErrorsOf(venue(), form)).toEqual({ mode: conflictText('場地類型、合法性、官方網站、社群專頁') });
  });

  it('內容和原本一樣：只差頭尾空白、舊資料本來就有頭尾空白也算一樣', () => {
    const same = { content: '名稱、地址、管理單位都和原本一樣，沒有要改的錯字。' };
    expect(typoErrorsOf(venue(), typoForm(venue()))).toEqual(same);
    expect(typoErrorsOf(venue(), typoForm(venue(), { name: ` 臺中第五市場${BOM}` }))).toEqual(same);
    const o = venue({ name: `${FULL_WIDTH_SPACE}臺中第五市場 `, address: ' 臺中市西區民權路 1 號' });
    expect(typoErrorsOf(o, typoForm(o))).toEqual(same);
  });

  it('只差大小寫算有改（與伺服器相同，不幫忙判斷是不是錯字）', () => {
    const o = venue({ name: 'TC Market' });
    expect(typoRequestOf(o, typoForm(o, { name: 'TC market' })).venue.name).toBe('TC market');
  });
});

describe('typoConflicts／typoRevertPatch／typoConflictMessage', () => {
  it('沒改過只改錯字存不了的欄位：空的（網址只差頭尾空白、舊資料只有空白的地址留空都不算）', () => {
    const o = venue({ address: ' ', websiteUrl: ' https://www.taichung.gov.tw/market5 ' });
    expect(typoConflicts(o, typoForm(o, { websiteUrl: 'https://www.taichung.gov.tw/market5' }))).toEqual([]);
  });

  it('清空原本有的地址不算在這裡（那一格看得到，錯誤標在格子上）', () => {
    expect(typoConflicts(venue(), typoForm(venue(), { address: '' }))).toEqual([]);
  });

  it('改回原本的：只換回列出來的欄位，格子上的錯字修改留著；換完就沒有存不了的修改', () => {
    const o = venue({ address: null });
    const form = typoForm(o, { name: '臺中第五市場（西）', venueKind: 'night_market', address: '新地址', websiteUrl: '' });
    const conflicts = typoConflicts(o, form);
    expect(conflicts).toEqual(['venueKind', 'address', 'websiteUrl']);
    const patch = typoRevertPatch(o, conflicts);
    expect(patch).toEqual({ venueKind: 'public_market', address: '', websiteUrl: 'https://www.taichung.gov.tw/market5' });
    const after = { ...form, ...patch };
    expect(typoConflicts(o, after)).toEqual([]);
    expect(typoRequestOf(o, after).venue).toEqual({ name: '臺中第五市場（西）', address: null, manager_org: '第五市場自治會' });
  });

  it('沒有存不了的修改：改回原本的什麼都不換', () => {
    expect(typoRevertPatch(venue(), [])).toEqual({});
  });

  it('訊息列出每一項', () => {
    expect(typoConflictMessage(['legalBasis'])).toBe(conflictText('合法性'));
  });
});

describe('typoEditableFields／typoModeNote', () => {
  it('地址、管理單位原本有才顯示；說明寫出不能新增或清空', () => {
    expect(typoEditableFields(venue())).toEqual({ address: true, managerOrg: true });
    expect(typoModeNote(venue())).toBe('只能改字，不能新增或清空；類型、合法性、電話、網址要改，請改選「查證後修改」。');
  });

  it('原本沒有（含只有空白）的不顯示；說明寫出要補上請改選查證後修改', () => {
    const o = venue({ address: null, managerOrg: FULL_WIDTH_SPACE });
    expect(typoEditableFields(o)).toEqual({ address: false, managerOrg: false });
    expect(typoModeNote(o)).toBe(
      '只能改字，不能新增或清空；類型、合法性、電話、網址要改，請改選「查證後修改」。原本沒有地址、管理單位，要補上也請改選「查證後修改」。',
    );
    expect(typoModeNote(venue({ managerOrg: null }))).toMatch(/。原本沒有管理單位，要補上/);
  });
});

describe('validateVenueEdit（依修改方式）', () => {
  it('還沒選修改方式：不能送', () => {
    expect(validateVenueEdit(venue(), edited(venue(), { name: '第五市場' }), null)).toEqual({
      ok: false,
      errors: { mode: '請先選怎麼改：查證後修改，還是只改錯字。' },
    });
  });

  it('查證後修改：與 validateEditVenue 相同（可以改類型；確認方式必選）', () => {
    const form = edited(venue(), { venueKind: 'night_market' });
    expect(validateVenueEdit(venue(), form, 'verified')).toEqual({
      ok: true,
      submit: { mode: 'verified', request: requestOf(venue(), form) },
    });
    expect(validateVenueEdit(venue(), { ...form, method: null }, 'verified')).toEqual({
      ok: false,
      errors: errorsOf(venue(), { ...form, method: null }),
    });
  });

  it('只改錯字：不用選確認方式；類型改過就擋', () => {
    const form = typoForm(venue(), { name: '第五市場' });
    expect(validateVenueEdit(venue(), form, 'typo')).toEqual({
      ok: true,
      submit: { mode: 'typo', request: typoRequestOf(venue(), form) },
    });
    expect(validateVenueEdit(venue(), { ...form, venueKind: 'night_market' }, 'typo')).toEqual({
      ok: false,
      errors: { mode: conflictText('場地類型') },
    });
  });

  it('存不了的修改算一個要改的地方', () => {
    const r = validateVenueEdit(venue(), typoForm(venue(), { name: '', venueKind: 'temple' }), 'typo');
    expect(r.ok ? 0 : countEditVenueFieldErrors(r.errors)).toBe(2);
  });
});

describe('parseFixedVenueTypo', () => {
  it('有確認時間就原樣帶回（是原本的，不是現在）', () => {
    expect(parseFixedVenueTypo(updatedRow)).toEqual(parseUpdatedVenue(updatedRow));
  });

  it('匯入後沒確認過的舊資料：來源、確認時間是 null 也可以', () => {
    expect(
      parseFixedVenueTypo({ ...updatedRow, source_id: null, verification_level: 'unverified', verified_at: null }),
    ).toMatchObject({ verificationLevel: 'unverified', verifiedAt: null });
  });

  it.each([
    ['確認時間是空字串', { ...updatedRow, verified_at: '' }],
    ['少了確認時間這個鍵', (({ verified_at: _v, ...rest }) => rest)(updatedRow)],
    ['確認時間是數字', { ...updatedRow, verified_at: 0 }],
    ['名稱空字串', { ...updatedRow, name: '' }],
    ['不認得的可信度', { ...updatedRow, verification_level: 'gold' }],
  ])('格式不對就丟錯：%s', (_label, raw) => {
    expect(() => parseFixedVenueTypo(raw)).toThrow(UpdatedVenueFormatError);
  });

  it('查證後修改的回傳一定要有確認時間（parseUpdatedVenue 不接受 null）', () => {
    expect(() => parseUpdatedVenue({ ...updatedRow, verified_at: null })).toThrow(UpdatedVenueFormatError);
  });
});

describe('updatedVenueTrustLine', () => {
  const NOW = new Date('2026-12-03T04:00:00Z'); // 台灣 12/03 12:00

  it('查證後修改：可信度依確認方式、確認時間是現在', () => {
    const at = NOW.toISOString();
    expect(updatedVenueTrustLine({ verificationLevel: 'official_confirmed', verifiedAt: at }, 'verified', NOW)).toBe(
      '可信度：官方確認・確認時間是現在',
    );
    expect(updatedVenueTrustLine({ verificationLevel: 'staff_verified', verifiedAt: at }, 'verified', NOW)).toBe(
      '可信度：近期確認・確認時間是現在',
    );
  });

  it('只改錯字：都維持原本的，寫出上次確認多久以前；沒確認過寫「尚未確認」', () => {
    expect(
      updatedVenueTrustLine({ verificationLevel: 'official_confirmed', verifiedAt: '2026-05-17T04:00:00Z' }, 'typo', NOW),
    ).toBe('不算重新確認：來源、可信度與確認時間都維持原本的（約 6 個月前確認）');
    expect(updatedVenueTrustLine({ verificationLevel: 'unverified', verifiedAt: null }, 'typo', NOW)).toBe(
      '不算重新確認：來源、可信度與確認時間都維持原本的（尚未確認）',
    );
  });
});

// ---------------------------------------------------------------------------
// 電話（migration 20261204000003；ADR-0014 補充十六）
// ---------------------------------------------------------------------------

describe('電話：查證後修改', () => {
  const withPhone = venue({ contactPhone: '04-2222-3333' });

  it('帶進表單的是存著的電話；打開就送出原本的統一寫法（伺服器比對後不算改）', () => {
    expect(venueToEditForm(withPhone).contactPhone).toBe('04-2222-3333');
    const req = requestOf(withPhone, edited(withPhone, { name: '第五市場（西區）' }));
    expect(req.venue.contact_phone).toBe('04-2222-3333');
  });

  it('新填的電話送統一寫法：# 分機、全形數字、括號都整理好', () => {
    const req = requestOf(venue(), edited(venue(), { contactPhone: '（０４）2222-3333#123' }));
    expect(req.venue.contact_phone).toBe('04-2222-3333 轉 123');
  });

  it('只改電話也算有改；清空電話送 null', () => {
    expect(requestOf(withPhone, edited(withPhone, { contactPhone: '04-2222-4444' })).venue.contact_phone).toBe(
      '04-2222-4444',
    );
    expect(requestOf(withPhone, edited(withPhone, { contactPhone: '  ' })).venue.contact_phone).toBeNull();
  });

  it('同一支電話只換寫法不算改：其他都沒動 → 內容和原本一樣', () => {
    expect(errorsOf(withPhone, edited(withPhone, { contactPhone: '0422223333' }))).toEqual({
      content: '內容和原本一樣，沒有要改的地方。資料都還正確的話，請回場地管理頁按「確認資料仍正確」。',
    });
  });

  it('看不懂的電話標在電話格子上（訊息與伺服器相同）；原本沒有電話時不另外說「內容一樣」', () => {
    expect(errorsOf(venue(), edited(venue(), { contactPhone: '04-2222-3333（管理室）' }))).toEqual({
      contactPhone: CONTACT_PHONE_MESSAGES.format,
    });
    expect(errorsOf(venue(), edited(venue(), { contactPhone: '04-2222-3333、04-2222-4444' }))).toEqual({
      contactPhone: CONTACT_PHONE_MESSAGES.multiple,
    });
  });

  it('看不懂的舊電話（20261204000003 之前存的）：改別的欄位也要先把電話改好或清空（伺服器會擋）', () => {
    const legacy = venue({ contactPhone: '請洽管理室' });
    expect(venueToEditForm(legacy).contactPhone).toBe('請洽管理室');
    expect(errorsOf(legacy, edited(legacy, { name: '第五市場（西區）' })).contactPhone).toBe(CONTACT_PHONE_MESSAGES.format);
    const cleared = requestOf(legacy, edited(legacy, { contactPhone: '' }));
    expect(cleared.venue.contact_phone).toBeNull();
  });

  it('手機號碼可以存（不擋；表單上另外提醒要是單位公開的電話）', () => {
    expect(requestOf(venue(), edited(venue(), { contactPhone: '0912345678' })).venue.contact_phone).toBe('0912-345-678');
  });
});

describe('電話：改了哪些、只改錯字', () => {
  it('changedVenueFields：電話比是不是同一支（寫法不同不算改），依表單順序排在管理單位之後', () => {
    const before = venue({ contactPhone: '04-2222-3333' });
    expect(changedVenueFields(before, { ...before, contactPhone: '(04)22223333' })).toEqual([]);
    expect(changedVenueFields(before, { ...before, contactPhone: null, managerOrg: '自治會', socialUrl: 'https://x.tw' })).toEqual(
      ['managerOrg', 'contactPhone', 'socialUrl'],
    );
    expect(changedVenueFields(venue({ contactPhone: ' 請洽管理室 ' }), venue({ contactPhone: '請洽管理室' }))).toEqual([]);
  });

  it('成功畫面列出「改了：電話」', () => {
    const after = { ...parseUpdatedVenue(updatedRow), managerOrg: '第五市場自治會', name: '臺中第五市場', contactPhone: '04-2222-3333' };
    expect(updatedVenueOutcomeLines(venue(), after)[0]).toBe('改了：電話。');
  });

  it('只改錯字不能改電話：改過就列出來；只換寫法不算；改回原本的會換回原本的電話', () => {
    const o = venue({ contactPhone: '04-2222-3333' });
    expect(typoConflicts(o, typoForm(o, { contactPhone: '0422223333' }))).toEqual([]);
    const form = typoForm(o, { name: '臺中第五市場（西）', contactPhone: '04-2222-4444', websiteUrl: '' });
    expect(typoConflicts(o, form)).toEqual(['contactPhone', 'websiteUrl']);
    expect(typoErrorsOf(o, form)).toEqual({ mode: conflictText('電話、官方網站') });
    const patch = typoRevertPatch(o, typoConflicts(o, form));
    expect(patch).toEqual({ contactPhone: '04-2222-3333', websiteUrl: 'https://www.taichung.gov.tw/market5' });
    expect(typoRequestOf(o, { ...form, ...patch }).venue).toEqual({
      name: '臺中第五市場（西）',
      address: '臺中市西區民權路 1 號',
      manager_org: '第五市場自治會',
    });
  });

  it('看不懂的舊電話沒動過：只改錯字照樣可以存（不送電話，伺服器也不改）', () => {
    const legacy = venue({ contactPhone: '請洽管理室' });
    expect(typoConflicts(legacy, typoForm(legacy, { name: '臺中第五市場（西）' }))).toEqual([]);
    expect(typoRequestOf(legacy, typoForm(legacy, { name: '臺中第五市場（西）' })).venue).not.toHaveProperty('contact_phone');
  });

  it('只改錯字的回傳也要有電話（App 用同一個解析讀兩支 RPC 的結果）', () => {
    expect(parseFixedVenueTypo({ ...updatedRow, contact_phone: '04-2222-3333 轉 123' }).contactPhone).toBe('04-2222-3333 轉 123');
    expect(() => parseFixedVenueTypo((({ contact_phone: _p, ...rest }) => rest)(updatedRow))).toThrow(UpdatedVenueFormatError);
  });
});
