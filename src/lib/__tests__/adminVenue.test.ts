import { describe, expect, it } from '@jest/globals';

import {
  CreatedVenueFormatError,
  LEGAL_BASIS_HINT,
  charCount,
  emptyNewVenueForm,
  evidenceUrlError,
  parseCreatedVenue,
  validateNewVenue,
  type NewVenueForm,
} from '@/lib/adminVenue';
import { CONTACT_PHONE_MESSAGES } from '@/lib/contactPhone';

const filled = (patch: Partial<NewVenueForm> = {}): NewVenueForm => ({
  ...emptyNewVenueForm(),
  name: '臺中測試市場',
  venueKind: 'public_market',
  location: { lng: 120.69786, lat: 24.13716 },
  method: 'onsite',
  ...patch,
});

function errorsOf(form: NewVenueForm) {
  const r = validateNewVenue(form);
  if (r.ok) throw new Error('預期檢查不通過');
  return r.errors;
}

function requestOf(form: NewVenueForm) {
  const r = validateNewVenue(form);
  if (!r.ok) throw new Error(`預期檢查通過：${JSON.stringify(r.errors)}`);
  return r.request;
}

describe('emptyNewVenueForm', () => {
  it('預設草稿、合法性未查證、地圖選點；類型與確認方式不預選（必須自己選）', () => {
    expect(emptyNewVenueForm()).toEqual({
      name: '',
      venueKind: null,
      legalBasis: 'unknown',
      address: '',
      managerOrg: '',
      contactPhone: '',
      location: null,
      locationMethod: 'pin',
      method: null,
      evidenceUrl: '',
      status: 'draft',
    });
  });
});

describe('validateNewVenue：通過', () => {
  it('最少欄位：沒填的地址、管理單位、電話不送；不是官方公告不送網址', () => {
    expect(requestOf(filled())).toEqual({
      venue: {
        name: '臺中測試市場',
        venue_kind: 'public_market',
        legal_basis: 'unknown',
        lng: 120.69786,
        lat: 24.13716,
        location_method: 'pin',
        status: 'draft',
      },
      method: 'onsite',
      evidenceUrl: null,
    });
  });
  it('去掉前後空白、座標存到小數 6 位、手機定位', () => {
    const req = requestOf(
      filled({
        name: '  臺中測試市場 ',
        address: ' 臺中市東區測試路 1 號 ',
        managerOrg: ' 臺中市政府經濟發展局 ',
        location: { lng: 120.6978605001, lat: 24.1371604999 },
        locationMethod: 'gps',
      }),
    );
    expect(req.venue).toMatchObject({
      name: '臺中測試市場',
      address: '臺中市東區測試路 1 號',
      manager_org: '臺中市政府經濟發展局',
      lng: 120.697861,
      lat: 24.13716,
      location_method: 'gps',
    });
  });
  it('官方公告：附上網址（去掉前後空白），可信度交給伺服器決定', () => {
    const req = requestOf(
      filled({ method: 'official_notice', evidenceUrl: '  https://www.taichung.gov.tw/notice?id=1 ' }),
    );
    expect(req.method).toBe('official_notice');
    expect(req.evidenceUrl).toBe('https://www.taichung.gov.tw/notice?id=1');
    expect(Object.keys(req.venue)).not.toContain('verification_level');
  });
  it('切換成電話確認後，之前打的網址不會被偷偷送出', () => {
    expect(requestOf(filled({ method: 'phone', evidenceUrl: 'https://www.taichung.gov.tw/' })).evidenceUrl).toBeNull();
  });
  it('合法性已查證可以發佈', () => {
    expect(requestOf(filled({ status: 'published', legalBasis: 'public_market' })).venue.status).toBe('published');
  });
  it('名稱剛好 100 字；emoji 算 1 個字（與資料庫的 char_length 相同）', () => {
    expect(requestOf(filled({ name: '攤'.repeat(100) })).venue.name).toHaveLength(100);
    expect(requestOf(filled({ name: '🏪'.repeat(100) })).venue.name).toBe('🏪'.repeat(100));
  });
});

describe('validateNewVenue：擋下', () => {
  it('名稱空白或超過 100 字', () => {
    expect(errorsOf(filled({ name: '   ' })).name).toBe('請輸入場地名稱。');
    expect(errorsOf(filled({ name: '攤'.repeat(101) })).name).toBe('名稱最多 100 個字。');
  });
  it('沒選類型', () => {
    expect(errorsOf(filled({ venueKind: null })).venueKind).toBe('請選場地類型。');
  });
  it('地址超過 200 字、管理單位超過 100 字', () => {
    const errors = errorsOf(filled({ address: '路'.repeat(201), managerOrg: '處'.repeat(101) }));
    expect(errors.address).toBe('地址最多 200 個字。');
    expect(errors.managerOrg).toBe('管理單位最多 100 個字。');
  });
  it('沒有位置、位置不在臺灣、座標不是有限數字', () => {
    expect(errors(filled({ location: null }))).toContain('location');
    expect(errorsOf(filled({ location: { lng: 139.69, lat: 35.68 } })).location).toBe('位置不在臺灣範圍內，請重新選擇。');
    expect(errorsOf(filled({ location: { lng: Number.NaN, lat: 24.1 } })).location).toBeDefined();
  });
  it('沒選確認方式', () => {
    expect(errorsOf(filled({ method: null })).method).toBe('請選這筆資料是怎麼確認的。');
  });
  it('官方公告沒有網址或網址不合格', () => {
    expect(errorsOf(filled({ method: 'official_notice', evidenceUrl: ' ' })).evidenceUrl).toBe(
      '選「官方公告」時要附上公告網址。',
    );
    expect(errorsOf(filled({ method: 'official_notice', evidenceUrl: 'http://www.taichung.gov.tw/' })).evidenceUrl).toMatch(
      /^網址要以 https:\/\//,
    );
  });
  it('合法性未查證也可以直接發佈（ADR-0021，migration 20261212000002）', () => {
    const venue = requestOf(filled({ status: 'published' })).venue;
    expect(venue.status).toBe('published');
    expect(venue.legal_basis).toBe('unknown');
  });
  it('一次列出所有要改的欄位', () => {
    expect(Object.keys(errorsOf(emptyNewVenueForm())).sort()).toEqual(['location', 'method', 'name', 'venueKind']);
  });
});

describe('validateNewVenue：電話（migration 20261204000003）', () => {
  it('選填：送統一寫法（分機、全形、括號都整理好）；只有空白當沒填', () => {
    expect(requestOf(filled({ contactPhone: ' (04)2222-3333 分機 12 ' })).venue.contact_phone).toBe('04-2222-3333 轉 12');
    expect(requestOf(filled({ contactPhone: '０９１２３４５６７８' })).venue.contact_phone).toBe('0912-345-678');
    expect(requestOf(filled({ contactPhone: '   ' })).venue).not.toHaveProperty('contact_phone');
  });

  it('看不懂就擋在電話格子上（訊息與伺服器 private.contact_phone_message 相同）', () => {
    expect(errorsOf(filled({ contactPhone: '請洽管理室' })).contactPhone).toBe(CONTACT_PHONE_MESSAGES.format);
    expect(errorsOf(filled({ contactPhone: '+886-4-2222-3333' })).contactPhone).toBe(CONTACT_PHONE_MESSAGES.international);
    expect(errorsOf(filled({ contactPhone: '2222-3333' })).contactPhone).toBe(CONTACT_PHONE_MESSAGES.area_code);
    expect(errors(filled({ contactPhone: '04-2222-3333#1234567' }))).toEqual(['contactPhone']);
  });
});

function errors(form: NewVenueForm): string[] {
  return Object.keys(errorsOf(form));
}

describe('evidenceUrlError（與伺服器 create_staff_source 同一套規則）', () => {
  it.each([
    'https://www.taichung.gov.tw',
    'https://www.taichung.gov.tw/',
    'HTTPS://WWW.Taichung.gov.tw:443/notice?id=1#top',
    'https://1999.taichung.gov.tw/a?b=c',
    `https://www.taichung.gov.tw/${'a'.repeat(2048 - 'https://www.taichung.gov.tw/'.length)}`,
  ])('接受 %s', (url) => {
    expect(evidenceUrlError(url)).toBeNull();
  });
  it.each([
    ['http://www.taichung.gov.tw/', 'http'],
    ['javascript:alert(1)', 'javascript'],
    ['https://', '沒有主機'],
    ['https://:443/x', '主機空白'],
    ['https://admin:pw@www.taichung.gov.tw/', '帳號密碼'],
    ['https://www.taichung.gov.tw/a b', '空白'],
    ['https://www.taichung.gov.tw/\u0000', '控制字元'],
    ['https://www.taichung.gov.tw/　x', '全形空白'],
    [`https://www.taichung.gov.tw/${'a'.repeat(2049 - 'https://www.taichung.gov.tw/'.length)}`, '2049 字'],
  ])('拒絕 %s（%s）', (url) => {
    expect(evidenceUrlError(url)).toMatch(/^網址要以 https:\/\//);
  });
  it('空白 → 要附網址', () => {
    expect(evidenceUrlError('')).toBe('選「官方公告」時要附上公告網址。');
  });
});

describe('charCount／LEGAL_BASIS_HINT', () => {
  it('Unicode 字元數', () => {
    expect(charCount('臺中')).toBe(2);
    expect(charCount('🏪a')).toBe(2);
  });
  it('合法性說明：收錄條件、未查證也能發佈、攤販那邊看起來的樣子都講到', () => {
    expect(LEGAL_BASIS_HINT).toContain('只收錄有管理或主辦單位的地點');
    expect(LEGAL_BASIS_HINT).toContain('一樣可以發佈');
    expect(LEGAL_BASIS_HINT).toContain('卡片與場地頁會標灰色的「合法性未查證」');
    // 舊規則的說法不能留著（會讓人以為未查證只能存草稿、找攤位看不到）
    expect(LEGAL_BASIS_HINT).not.toContain('先存草稿');
    expect(LEGAL_BASIS_HINT).not.toContain('預設不列');
  });
});

describe('parseCreatedVenue', () => {
  const raw = {
    id: '8a6e0f6c-0000-4000-8000-000000000001',
    short_id: 'V7K2Q9',
    version: 1,
    name: '臺中測試市場',
    status: 'draft',
    created: true,
    district_code: '66000020',
    district_name: '東區',
    district_source: 'auto',
    needs_review: false,
    source_id: '8a6e0f6c-0000-4000-8000-000000000002',
  };
  it('取出畫面要用的欄位', () => {
    expect(parseCreatedVenue(raw)).toEqual({
      id: raw.id,
      shortId: 'V7K2Q9',
      name: '臺中測試市場',
      status: 'draft',
      districtCode: '66000020',
      districtName: '東區',
      needsReview: false,
    });
  });
  it('沒有行政區名稱時是 null', () => {
    expect(parseCreatedVenue({ ...raw, district_code: null, district_name: null })).toMatchObject({
      districtCode: null,
      districtName: null,
    });
  });
  it.each([
    ['不是物件', null],
    ['id 不是 uuid', { ...raw, id: 'abc' }],
    ['沒有短代碼', { ...raw, short_id: '' }],
    ['狀態不對', { ...raw, status: 'merged' }],
    ['needs_review 不是布林', { ...raw, needs_review: 'false' }],
  ])('格式不對（%s）→ 丟出錯誤', (_label, value) => {
    expect(() => parseCreatedVenue(value)).toThrow(CreatedVenueFormatError);
  });
});
