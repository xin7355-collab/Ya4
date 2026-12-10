/**
 * 「改行政區」純函式：伺服器回傳的解析（格式不對就丟錯）、可以選的區（目前的區不能選；別的縣市可以選，#183）、
 * 改回依位置自動判定、送出內容與確認對話框、成功畫面、讀選項時畫面該顯示什麼（只用這一輪讀到的）。
 * 伺服器訊息與規則在 supabase/tests/75_admin_venue_district.sql 驗證；這裡驗證 App 端的對應。
 */
import { describe, expect, it } from '@jest/globals';

import {
  AUTO_DISTRICT,
  AUTO_DISTRICT_TITLE,
  DISTRICT_MESSAGES,
  DISTRICT_TRUST_LINE,
  VenueDistrictFormatError,
  acceptedDistrictDone,
  districtChoices,
  districtDone,
  districtLoadView,
  districtSubmit,
  districtSubmitLabel,
  parseVenueDistrictOptions,
  parseVenueDistrictResult,
  type VenueDistrictOptions,
} from '@/lib/adminVenueDistrict';
import { AdminApiError } from '@/lib/adminError';
import {
  countyListLine,
  estimatedAcceptConfirmCopy,
  locationEstimatedNote,
  locationOutsideNote,
} from '@/lib/adminVenueLocation';

const VID = '5f0c7a8e-2b1d-4c3e-9a6f-1e2d3c4b5a69';

const cand = (code: string, name: string, covers: boolean, distance_m: number, county = ['66000', '臺中市']) => ({
  code,
  name,
  county_code: county[0],
  county_name: county[1],
  covers,
  distance_m,
});
const CHANGHUA = ['10007', '彰化縣'];

/** 東區、離中區約 270 公尺的一點（和 IPHONE_ACCEPTANCE C20 同一點） */
const RAW = {
  id: VID,
  short_id: 'k7p2x9qa',
  name: '改行政區測試市場',
  version: 6,
  lng: 120.6882,
  lat: 24.1376,
  district_code: '66000020',
  district_name: '東區',
  county_name: '臺中市',
  district_source: 'auto',
  needs_review: false,
  location_estimated: false,
  radius_m: 2000,
  candidates: [cand('66000020', '東區', true, 0), cand('66000010', '中區', false, 270), cand('66000030', '南區', false, 1234)],
  auto: { code: '66000020', name: '東區', county_name: '臺中市', kind: 'covers' },
};

const opts = (patch: Partial<typeof RAW> & Record<string, unknown> = {}): VenueDistrictOptions =>
  parseVenueDistrictOptions({ ...RAW, ...patch });

/** 人工指定成中區（位置在東區裡） */
const MANUAL = { district_code: '66000010', district_name: '中區', district_source: 'manual' };

describe('parseVenueDistrictOptions（候選區的回傳）', () => {
  it('完整的回傳 → 換成 App 的欄位名稱，候選區照伺服器的順序', () => {
    expect(parseVenueDistrictOptions(RAW)).toEqual({
      id: VID,
      shortId: 'k7p2x9qa',
      name: '改行政區測試市場',
      version: 6,
      lng: 120.6882,
      lat: 24.1376,
      districtCode: '66000020',
      districtName: '東區',
      countyName: '臺中市',
      districtSource: 'auto',
      needsReview: false,
      locationEstimated: false,
      radiusM: 2000,
      candidates: [
        { code: '66000020', name: '東區', countyCode: '66000', countyName: '臺中市', covers: true, distanceM: 0 },
        { code: '66000010', name: '中區', countyCode: '66000', countyName: '臺中市', covers: false, distanceM: 270 },
        { code: '66000030', name: '南區', countyCode: '66000', countyName: '臺中市', covers: false, distanceM: 1234 },
      ],
      auto: { code: '66000020', name: '東區', countyName: '臺中市', kind: 'covers' },
    });
  });

  it('位置是估計的、還沒確認：locationEstimated；舊版伺服器沒有這一欄＝false（不擋，伺服器仍會守住規則）', () => {
    expect(opts({ needs_review: true, location_estimated: true }).locationEstimated).toBe(true);
    expect(parseVenueDistrictOptions((({ location_estimated: _e, ...r }) => r)(RAW)).locationEstimated).toBe(false);
  });

  it('沒有場地代碼、判定不出來（auto 是 null）、附近沒有任何區（海上）都是合法的回傳', () => {
    const o = opts({ short_id: null, auto: null, candidates: [] } as never);
    expect(o.shortId).toBeNull();
    expect(o.auto).toBeNull();
    expect(o.candidates).toEqual([]);
  });

  it.each([
    ['不是物件', null],
    ['陣列', [RAW]],
    ['id 不是 UUID', { ...RAW, id: 'abc' }],
    ['少了 short_id', (({ short_id: _s, ...r }) => r)(RAW)],
    ['short_id 是數字', { ...RAW, short_id: 7 }],
    ['名稱是空的', { ...RAW, name: '' }],
    ['版本號是 0', { ...RAW, version: 0 }],
    ['版本號有小數', { ...RAW, version: 1.5 }],
    ['版本號是字串', { ...RAW, version: '6' }],
    ['經度不是有限數字', { ...RAW, lng: Number.POSITIVE_INFINITY }],
    ['緯度是字串', { ...RAW, lat: '24.1' }],
    ['行政區代碼 7 碼', { ...RAW, district_code: '6600002' }],
    ['行政區代碼是數字', { ...RAW, district_code: 66000020 }],
    ['區名是空的', { ...RAW, district_name: '' }],
    ['少了縣市名稱', (({ county_name: _c, ...r }) => r)(RAW)],
    ['來源不認得', { ...RAW, district_source: 'guess' }],
    ['needs_review 是字串', { ...RAW, needs_review: 'false' }],
    ['location_estimated 是字串', { ...RAW, location_estimated: 'true' }],
    ['location_estimated 是 null', { ...RAW, location_estimated: null }],
    ['可指定範圍是 0', { ...RAW, radius_m: 0 }],
    ['可指定範圍是負的', { ...RAW, radius_m: -1 }],
    ['可指定範圍有小數', { ...RAW, radius_m: 1999.5 }],
    ['少了可指定範圍', (({ radius_m: _r, ...r }) => r)(RAW)],
    ['候選區不是陣列', { ...RAW, candidates: {} }],
    ['候選區代碼 7 碼', { ...RAW, candidates: [cand('6600001', '中區', false, 1)] }],
    ['候選區縣市代碼 4 碼', { ...RAW, candidates: [cand('66000010', '中區', false, 1, ['6600', '臺中市'])] }],
    ['候選區縣市代碼 6 碼', { ...RAW, candidates: [cand('66000010', '中區', false, 1, ['660000', '臺中市'])] }],
    ['候選區縣市名稱是空的', { ...RAW, candidates: [cand('66000010', '中區', false, 1, ['66000', ''])] }],
    ['候選區區名是空的', { ...RAW, candidates: [cand('66000010', '', false, 1)] }],
    ['候選區少了 covers', { ...RAW, candidates: [(({ covers: _c, ...r }) => r)(cand('66000010', '中區', false, 1))] }],
    ['候選區距離是負的', { ...RAW, candidates: [cand('66000010', '中區', false, -1)] }],
    ['候選區距離有小數', { ...RAW, candidates: [cand('66000010', '中區', false, 1.5)] }],
    ['候選區其中一筆壞掉', { ...RAW, candidates: [RAW.candidates[0], null] }],
    ['少了 auto（不是 null）', (({ auto: _a, ...r }) => r)(RAW)],
    ['auto 的種類不認得', { ...RAW, auto: { ...RAW.auto, kind: 'manual' } }],
    ['auto 的代碼 9 碼', { ...RAW, auto: { ...RAW.auto, code: '660000200' } }],
    ['auto 的區名是空的', { ...RAW, auto: { ...RAW.auto, name: '' } }],
    ['auto 少了縣市名稱', { ...RAW, auto: { code: '66000020', name: '東區', kind: 'covers' } }],
  ])('%s → VenueDistrictFormatError', (_label, raw) => {
    expect(() => parseVenueDistrictOptions(raw)).toThrow(VenueDistrictFormatError);
  });
});

const SET = {
  id: VID,
  short_id: 'k7p2x9qa',
  name: '改行政區測試市場',
  version: 7,
  district_code: '66000010',
  district_name: '中區',
  county_name: '臺中市',
  previous_district_code: '66000020',
  previous_district_name: '東區',
  previous_county_name: '臺中市',
  previous_district_source: 'auto',
  district_source: 'manual',
  needs_review: false,
};

describe('parseVenueDistrictResult（改好之後的回傳）', () => {
  it('完整的回傳 → 換成 App 的欄位名稱', () => {
    expect(parseVenueDistrictResult(SET)).toEqual({
      id: VID,
      shortId: 'k7p2x9qa',
      name: '改行政區測試市場',
      version: 7,
      districtCode: '66000010',
      districtName: '中區',
      countyName: '臺中市',
      previousDistrictCode: '66000020',
      previousDistrictName: '東區',
      previousCountyName: '臺中市',
      previousDistrictSource: 'auto',
      districtSource: 'manual',
      needsReview: false,
    });
    expect(parseVenueDistrictResult({ ...SET, short_id: null }).shortId).toBeNull();
  });

  it.each([
    ['不是物件', 'ok'],
    ['id 不是 UUID', { ...SET, id: VID.slice(1) }],
    ['少了 short_id', (({ short_id: _s, ...r }) => r)(SET)],
    ['名稱是空的', { ...SET, name: '' }],
    ['版本號是 0', { ...SET, version: 0 }],
    ['行政區代碼 5 碼', { ...SET, district_code: '66000' }],
    ['區名是空的', { ...SET, district_name: '' }],
    ['縣市名稱是空的', { ...SET, county_name: '' }],
    ['原本的代碼是 null', { ...SET, previous_district_code: null }],
    ['少了原本的區名', (({ previous_district_name: _p, ...r }) => r)(SET)],
    ['原本的縣市名稱是空的', { ...SET, previous_county_name: '' }],
    ['原本的來源不認得', { ...SET, previous_district_source: 'auto ' }],
    ['來源不認得', { ...SET, district_source: 'Manual' }],
    ['needs_review 是 null', { ...SET, needs_review: null }],
  ])('%s → VenueDistrictFormatError', (_label, raw) => {
    expect(() => parseVenueDistrictResult(raw)).toThrow(VenueDistrictFormatError);
  });
});

describe('districtChoices（可以選的區）', () => {
  it('自動判定：目前的區不能選，其他區寫出離區界多遠；沒有「改回自動判定」；只列 2 公里內', () => {
    const c = districtChoices(opts());
    expect(c.currentLine).toBe('臺中市東區（依位置自動判定）');
    expect(c.currentNote).toBeNull();
    expect(c.auto).toBeNull();
    expect(c.rows).toEqual([
      { code: '66000020', title: '臺中市東區', detail: '位置在這一區裡', blocked: '目前的區', current: true },
      { code: '66000010', title: '臺中市中區', detail: '離區界約 270 公尺', blocked: null, current: false },
      { code: '66000030', title: '臺中市南區', detail: '離區界約 1.2 公里', blocked: null, current: false },
    ]);
    expect(c.rangeNote).toBe(
      '只列出場地位置 2 公里內的行政區。要選的區不在這裡，表示場地的位置不對：請先回場地管理頁按「改位置」。',
    );
    expect(c.selectable).toBe(2);
  });

  it('區界外、還沒確認：目前的區說「位置沒錯」才是該按的', () => {
    const c = districtChoices(
      opts({
        district_code: '66000140',
        district_name: '梧棲區',
        district_source: 'nearest',
        needs_review: true,
        candidates: [cand('66000140', '梧棲區', false, 320), cand('66000120', '清水區', false, 900)],
        auto: { code: '66000140', name: '梧棲區', county_name: '臺中市', kind: 'nearest' },
      }),
    );
    expect(c.currentLine).toBe('臺中市梧棲區（位置在區界外，系統先歸到最近的區，還沒確認）');
    expect(c.rows[0]).toMatchObject({ current: true, blocked: DISTRICT_MESSAGES.currentNeedsReview, detail: '離區界約 320 公尺' });
    expect(c.rows[1]).toMatchObject({ current: false, blocked: null });
    expect(c.auto).toBeNull();
    expect(c.selectable).toBe(1);
  });

  it('區界外、已經確認：目前的區只說「目前的區」', () => {
    const c = districtChoices(opts({ district_source: 'nearest', needs_review: false }));
    expect(c.currentLine).toBe('臺中市東區（位置在區界外，已確認是這一區）');
    expect(c.rows[0]?.blocked).toBe(DISTRICT_MESSAGES.current);
  });

  it('人工指定：多一個「改回依位置自動判定」，寫出會變成哪一區；目前的區（中區）不能選', () => {
    const c = districtChoices(opts(MANUAL));
    expect(c.currentLine).toBe('臺中市中區（人工指定）');
    expect(c.currentNote).toBeNull();
    expect(c.auto).toEqual({ title: AUTO_DISTRICT_TITLE, detail: '會變成「臺中市東區」（位置在這一區裡）', blocked: null });
    expect(c.rows.map((r) => [r.title, r.current, r.blocked])).toEqual([
      ['臺中市東區', false, null],
      ['臺中市中區', true, '目前的區'],
      ['臺中市南區', false, null],
    ]);
    expect(c.selectable).toBe(3);
  });

  it('人工指定、自動判定也是同一區：說明區不會變，只是之後會跟著位置換', () => {
    const c = districtChoices(opts({ district_source: 'manual' }));
    expect(c.auto?.detail).toBe('會變成「臺中市東區」（位置在這一區裡），和現在一樣；之後改位置會自動跟著換區');
    expect(c.auto?.blocked).toBeNull();
  });

  it('人工指定、位置在區界外：改回自動判定會歸到最近的區，首頁會再提醒', () => {
    const c = districtChoices(
      opts({ ...MANUAL, auto: { code: '66000020', name: '東區', county_name: '臺中市', kind: 'nearest' } }),
    );
    expect(c.auto?.detail).toBe('會變成「臺中市東區」（位置在區界外，系統歸到最近的區，首頁會提醒「位置要確認」）');
  });

  it('人工指定、位置在區界外超過 500 公尺：判定不出來，不能改回自動判定（要先改位置）', () => {
    const c = districtChoices(opts({ ...MANUAL, auto: null } as never));
    expect(c.auto).toEqual({
      title: AUTO_DISTRICT_TITLE,
      detail: DISTRICT_MESSAGES.autoUnavailable,
      blocked: DISTRICT_MESSAGES.autoBlocked,
    });
    expect(c.selectable).toBe(2);
  });

  it('人工指定的區離位置超過可指定範圍（不在清單裡）：另外說明，清單裡沒有「目前的區」', () => {
    const c = districtChoices(
      opts({ district_code: '66000280', district_name: '大里區', district_source: 'manual', radius_m: 1500 }),
    );
    expect(c.currentNote).toBe(
      '人工指定的「臺中市大里區」離場地的位置超過 1.5 公里，不在下面的清單裡。位置不對的話，請先回場地管理頁按「改位置」。',
    );
    expect(c.rows.some((r) => r.current)).toBe(false);
    expect(c.rangeNote).toContain('只列出場地位置 1.5 公里內的行政區');
    expect(c.selectable).toBe(4);
  });

  it('可指定範圍換算成公里時只留一位小數（1234 公尺 → 1.2 公里）', () => {
    expect(districtChoices(opts({ radius_m: 1234 })).rangeNote).toContain('只列出場地位置 1.2 公里內的行政區');
  });

  it('自動判定的區不在清單裡不算「人工指定離太遠」（只有人工指定才說明）', () => {
    expect(districtChoices(opts({ candidates: [cand('66000010', '中區', false, 5)] })).currentNote).toBeNull();
  });

  it('可以改到別的縣市（#183 起管理模式可以切換「管理的縣市」，改過去切過去就找得到）', () => {
    const c = districtChoices(
      opts({
        district_code: '66000240',
        district_name: '大肚區',
        candidates: [cand('66000240', '大肚區', true, 0), cand('10007050', '伸港鄉', false, 600, CHANGHUA)],
        auto: { code: '66000240', name: '大肚區', county_name: '臺中市', kind: 'covers' },
      }),
    );
    expect(c.rows[1]).toEqual({
      code: '10007050',
      title: '彰化縣伸港鄉',
      detail: '離區界約 600 公尺',
      blocked: null,
      current: false,
    });
    expect(c.selectable).toBe(1);
  });

  it('被歸到隔壁縣市的場地可以改回臺中市（也可以改到同縣市的另一區）', () => {
    const c = districtChoices(
      opts({
        district_code: '10007050',
        district_name: '伸港鄉',
        county_name: '彰化縣',
        district_source: 'nearest',
        needs_review: true,
        candidates: [
          cand('10007050', '伸港鄉', false, 120, CHANGHUA),
          cand('66000250', '龍井區', false, 300),
          cand('10007040', '線西鄉', false, 1800, CHANGHUA),
        ],
        auto: { code: '10007050', name: '伸港鄉', county_name: '彰化縣', kind: 'nearest' },
      }),
    );
    expect(c.rows.map((r) => r.blocked)).toEqual([DISTRICT_MESSAGES.currentNeedsReview, null, null]);
    expect(c.selectable).toBe(2);
  });

  it('人工指定在臺中市、自動判定會是別的縣市：「改回自動判定」也可以選（說會變成哪個縣市的哪一區）', () => {
    const c = districtChoices(
      opts({
        district_code: '66000240',
        district_name: '大肚區',
        district_source: 'manual',
        candidates: [cand('10007010', '彰化市', true, 0, CHANGHUA), cand('66000240', '大肚區', false, 400)],
        auto: { code: '10007010', name: '彰化市', county_name: '彰化縣', kind: 'covers' },
      }),
    );
    expect(c.auto).toEqual({
      title: AUTO_DISTRICT_TITLE,
      detail: '會變成「彰化縣彰化市」（位置在這一區裡）',
      blocked: null,
    });
    // 彰化市可以選、大肚區是目前的區；加上「改回自動判定」
    expect(c.rows.map((r) => r.blocked)).toEqual([null, '目前的區']);
    expect(c.selectable).toBe(2);
  });
});

describe('districtSubmitLabel', () => {
  it('改回自動判定和選一個區的按鈕字不同；還沒選照「改行政區」', () => {
    expect(districtSubmitLabel(AUTO_DISTRICT)).toBe('改回自動判定');
    expect(districtSubmitLabel('66000010')).toBe('改行政區');
    expect(districtSubmitLabel(null)).toBe('改行政區');
  });
});

describe('districtSubmit（送出內容與確認對話框）', () => {
  it('還沒選、選了不在清單裡的代碼 → 請選要改成哪一區', () => {
    expect(districtSubmit(opts(), null)).toEqual({ ok: false, error: DISTRICT_MESSAGES.pick });
    expect(districtSubmit(opts(), '66000280')).toEqual({ ok: false, error: DISTRICT_MESSAGES.pick });
  });

  it('選了目前的區 → 回傳擋下的原因（伺服器也會擋）', () => {
    expect(districtSubmit(opts(), '66000020')).toEqual({ ok: false, error: '目前的區' });
  });

  it('選了別的縣市的區：可以送出，確認對話框多說縣市也會換、「管理的縣市」要選哪裡才找得到', () => {
    const cross = opts({ candidates: [...RAW.candidates, cand('10007050', '伸港鄉', false, 1900, CHANGHUA)] });
    const r = districtSubmit(cross, '10007050');
    expect(r.ok && r.request).toEqual({ venueId: VID, version: 6, districtCode: '10007050' });
    expect(r.ok && r.confirm.message.split('\n')).toEqual([
      '「改行政區測試市場」的行政區會從「臺中市東區」改成「彰化縣伸港鄉」（人工指定）。',
      '攤販要在「彰化縣伸港鄉」才找得到它，「臺中市東區」的清單不會再列出。',
      `縣市也會改成彰化縣：${countyListLine('彰化縣')}`,
      '之後改位置，行政區不會跟著改。',
      '位置、來源與確認時間都不會變。',
    ]);
    expect(countyListLine('彰化縣')).toBe('「管理的縣市」要選彰化縣，場地清單才找得到它。');
  });

  it('自動判定的場地不能選「改回自動判定」（沒有這個選項）', () => {
    expect(districtSubmit(opts(), AUTO_DISTRICT)).toEqual({ ok: false, error: DISTRICT_MESSAGES.pick });
  });

  it('選一個區：送出代碼與打開時的版本號；確認對話框說清楚攤販在哪一區找得到、之後不跟著位置改', () => {
    const r = districtSubmit(opts(), '66000010');
    expect(r).toEqual({
      ok: true,
      request: { venueId: VID, version: 6, districtCode: '66000010' },
      confirm: {
        title: '改行政區？',
        message: [
          '「改行政區測試市場」的行政區會從「臺中市東區」改成「臺中市中區」（人工指定）。',
          '攤販要在「臺中市中區」才找得到它，「臺中市東區」的清單不會再列出。',
          '之後改位置，行政區不會跟著改。',
          '位置、來源與確認時間都不會變。',
        ].join('\n'),
        confirmLabel: '改行政區',
      },
    });
  });

  it('還沒確認的場地：確認對話框多說「位置要確認」會一起清掉', () => {
    const o = opts({ district_source: 'nearest', needs_review: true });
    const r = districtSubmit(o, '66000010');
    expect(r.ok && r.confirm.message.split('\n')).toEqual([
      '「改行政區測試市場」的行政區會從「臺中市東區」改成「臺中市中區」（人工指定）。',
      '攤販要在「臺中市中區」才找得到它，「臺中市東區」的清單不會再列出。',
      '「位置要確認」的提醒會一起清掉。',
      '之後改位置，行政區不會跟著改。',
      '位置、來源與確認時間都不會變。',
    ]);
  });

  it('人工指定改回自動判定：送 null；說會變成哪一區、之後會跟著位置換', () => {
    const r = districtSubmit(opts(MANUAL), AUTO_DISTRICT);
    expect(r).toEqual({
      ok: true,
      request: { venueId: VID, version: 6, districtCode: null },
      confirm: {
        title: '改回依位置自動判定？',
        message: [
          '「改行政區測試市場」的行政區會從「臺中市中區」改成依位置判定的「臺中市東區」。',
          '之後改位置，行政區會自動跟著換。',
          '位置、來源與確認時間都不會變。',
        ].join('\n'),
        confirmLabel: '改回自動判定',
      },
    });
  });

  it('改回自動判定、區不變：說「還是」同一區', () => {
    const r = districtSubmit(opts({ district_source: 'manual' }), AUTO_DISTRICT);
    expect(r.ok && r.confirm.message.split('\n')[0]).toBe('「改行政區測試市場」的行政區還是「臺中市東區」，只是改成依位置自動判定。');
  });

  it('改回自動判定、位置在區界外：多說首頁會再提醒「位置要確認」', () => {
    const r = districtSubmit(
      opts({ ...MANUAL, auto: { code: '66000020', name: '東區', county_name: '臺中市', kind: 'nearest' } }),
      AUTO_DISTRICT,
    );
    expect(r.ok && r.confirm.message.split('\n')[1]).toBe('位置在行政區界外，系統會歸到最近的區，首頁會再提醒「位置要確認」。');
  });

  it('改回自動判定但判定不出來 → 回傳擋下的原因', () => {
    expect(districtSubmit(opts({ ...MANUAL, auto: null } as never), AUTO_DISTRICT)).toEqual({
      ok: false,
      error: DISTRICT_MESSAGES.autoBlocked,
    });
  });

  it('改回自動判定會跨到別的縣市：可以送出，確認對話框多說縣市也會換', () => {
    const cross = opts({
      ...MANUAL,
      auto: { code: '10007010', name: '彰化市', county_name: '彰化縣', kind: 'covers' },
    });
    const r = districtSubmit(cross, AUTO_DISTRICT);
    expect(r.ok && r.request).toEqual({ venueId: VID, version: 6, districtCode: null });
    expect(r.ok && r.confirm.message.split('\n')).toEqual([
      '「改行政區測試市場」的行政區會從「臺中市中區」改成依位置判定的「彰化縣彰化市」。',
      `縣市也會改成彰化縣：${countyListLine('彰化縣')}`,
      '之後改位置，行政區會自動跟著換。',
      '位置、來源與確認時間都不會變。',
    ]);
  });
});

describe('districtDone（成功畫面）', () => {
  it('人工指定：原本 → 新的區，說之後不跟著位置改、怎麼改回自動判定', () => {
    expect(districtDone(parseVenueDistrictResult(SET), false)).toEqual({
      venueId: VID,
      venueName: '改行政區測試市場',
      version: 7,
      venueLine: '場地：改行政區測試市場（代碼 k7p2x9qa）',
      changeLine: '行政區：臺中市東區 → 臺中市中區（人工指定）',
      countyLine: null,
      note: {
        tone: 'info',
        text: '之後改位置，行政區不會跟著改；要讓系統依位置判定，再按「改行政區」選「改回依位置自動判定」。',
      },
      trustLine: DISTRICT_TRUST_LINE,
      needsReview: false,
      locationEstimated: false,
    });
  });

  it('改回自動判定、換了區', () => {
    const d = districtDone(
      parseVenueDistrictResult({
        ...SET,
        district_code: '66000020',
        district_name: '東區',
        previous_district_code: '66000010',
        previous_district_name: '中區',
        previous_district_source: 'manual',
        district_source: 'auto',
      }),
      false,
    );
    expect(d.changeLine).toBe('行政區：臺中市中區 → 臺中市東區（依位置自動判定）');
    expect(d.note).toEqual({ tone: 'info', text: '之後改位置，行政區會自動跟著換。' });
  });

  it('改回自動判定、區沒有變', () => {
    const d = districtDone(
      parseVenueDistrictResult({
        ...SET,
        district_code: '66000020',
        district_name: '東區',
        previous_district_source: 'manual',
        district_source: 'auto',
      }),
      false,
    );
    expect(d.changeLine).toBe('行政區：臺中市東區（改成依位置自動判定，區沒有變）');
  });

  it('改回自動判定、位置在區界外：警告色，說出三種情況各按哪裡，要顯示「位置沒錯」', () => {
    const d = districtDone(
      parseVenueDistrictResult({
        ...SET,
        district_code: '66000140',
        district_name: '梧棲區',
        previous_district_code: '66000120',
        previous_district_name: '清水區',
        previous_district_source: 'manual',
        district_source: 'nearest',
        needs_review: true,
      }),
      false,
    );
    expect(d.changeLine).toBe('行政區：臺中市清水區 → 臺中市梧棲區（依位置自動判定）');
    expect(d.note).toEqual({ tone: 'warning', text: locationOutsideNote('梧棲區') });
    expect(d.note.text).toContain('「位置沒錯」');
    expect(d.note.text).toContain('「改行政區」');
    expect(d.needsReview).toBe(true);
  });

  it('改到別的縣市：多一行縣市也換了、「管理的縣市」要選哪裡（同一個縣市沒有這一行）', () => {
    const d = districtDone(
      parseVenueDistrictResult({
        ...SET,
        district_code: '10007050',
        district_name: '伸港鄉',
        county_name: '彰化縣',
      }),
      false,
    );
    expect(d.changeLine).toBe('行政區：臺中市東區 → 彰化縣伸港鄉（人工指定）');
    expect(d.countyLine).toBe(`縣市改成彰化縣了：${countyListLine('彰化縣')}`);

    // 反過來：被歸到彰化縣的場地改回臺中市，一樣要說（管理員可能正在看彰化縣的清單）
    const back = districtDone(
      parseVenueDistrictResult({
        ...SET,
        previous_district_code: '10007050',
        previous_district_name: '伸港鄉',
        previous_county_name: '彰化縣',
      }),
      false,
    );
    expect(back.countyLine).toBe(`縣市改成臺中市了：${countyListLine('臺中市')}`);
  });

  it('沒有場地代碼：第一行只寫名稱', () => {
    expect(districtDone(parseVenueDistrictResult({ ...SET, short_id: null }), false).venueLine).toBe(
      '場地：改行政區測試市場',
    );
  });

  it('在成功畫面按了「位置沒錯」：版本號與說明換成伺服器回傳的，不再要確認', () => {
    const done = districtDone(
      parseVenueDistrictResult({ ...SET, district_source: 'nearest', needs_review: true, previous_district_source: 'manual' }),
      false,
    );
    const accepted = acceptedDistrictDone(done, {
      id: VID,
      shortId: 'k7p2x9qa',
      name: '改行政區測試市場',
      version: 8,
      lng: 120.6882,
      lat: 24.1376,
      districtCode: '66000010',
      districtName: '中區',
      districtSource: 'nearest',
      needsReview: false,
    });
    expect(accepted).toEqual({
      ...done,
      version: 8,
      note: { text: '行政區：中區（位置在區界外，已確認沒錯）', tone: 'info' },
      needsReview: false,
      locationEstimated: false,
    });
  });
});

describe('位置是匯入時估計的、還沒確認（改行政區不清掉「位置要確認」）', () => {
  const EST = { needs_review: true, location_estimated: true };
  const KEEPS = '位置是估計的：改行政區不會清掉「位置要確認」，確認位置之前還是不能發佈。';

  it('選區畫面：依位置判定的區旁邊說明區是照估計的位置判定的，通常該先改位置', () => {
    const c = districtChoices(opts(EST));
    expect(c.currentNote).toBe(DISTRICT_MESSAGES.estimated);
    expect(c.currentNote).toContain('「改位置」');
    // 目前的區還是不能選；其他區照常可以選
    expect(c.rows.map((r) => r.blocked)).toEqual(['目前的區', null, null]);
    // 人工指定的：不說「會自動跟著換」（人工指定不會跟著位置換）
    expect(districtChoices(opts({ ...EST, ...MANUAL })).currentNote).toBeNull();
  });

  it('確認對話框：說「位置要確認」不會清掉、確認之前還是不能發佈（不說會一起清掉）', () => {
    const r = districtSubmit(opts(EST), '66000010');
    expect(r.ok && r.confirm.message.split('\n')).toEqual([
      '「改行政區測試市場」的行政區會從「臺中市東區」改成「臺中市中區」（人工指定）。',
      '攤販要在「臺中市中區」才找得到它，「臺中市東區」的清單不會再列出。',
      KEEPS,
      '之後改位置，行政區不會跟著改。',
      '位置、來源與確認時間都不會變。',
    ]);
    // 改回自動判定（區界外也一樣）：說同一句，不說「首頁會再提醒」
    for (const kind of ['covers', 'nearest'] as const) {
      const back = districtSubmit(
        opts({ ...EST, ...MANUAL, auto: { code: '66000020', name: '東區', county_name: '臺中市', kind } }),
        AUTO_DISTRICT,
      );
      expect(back.ok && back.confirm.message.split('\n')[1]).toBe(KEEPS);
    }
  });

  it('成功畫面（人工指定）：警告色，說是估計的、不能發佈，也說人工指定不跟著位置改；要顯示「位置沒錯」', () => {
    const d = districtDone(parseVenueDistrictResult({ ...SET, needs_review: true }), true);
    expect(d.note).toEqual({
      tone: 'warning',
      text: `${locationEstimatedNote(null)}行政區是人工指定的，改位置之後不會跟著改。`,
    });
    expect(d.note.text).toContain('不能發佈');
    expect(d.needsReview).toBe(true);
    expect(d.locationEstimated).toBe(true);
    expect(d.venueName).toBe('改行政區測試市場');
  });

  it('成功畫面（改回自動判定，區界外也一樣）：說是估計的，不說區界外', () => {
    for (const source of ['auto', 'nearest'] as const) {
      const d = districtDone(
        parseVenueDistrictResult({ ...SET, previous_district_source: 'manual', district_source: source, needs_review: true }),
        true,
      );
      expect(d.note).toEqual({ tone: 'warning', text: locationEstimatedNote(null) });
      expect(d.locationEstimated).toBe(true);
    }
  });

  it('伺服器回傳不用確認了（不會發生：版本號擋住中間的修改）：照實不當估計的', () => {
    const d = districtDone(parseVenueDistrictResult(SET), true);
    expect(d.locationEstimated).toBe(false);
    expect(d.note.tone).toBe('info');
  });

  it('打開時不是估計的：位置要確認就是區界外那一種', () => {
    const d = districtDone(
      parseVenueDistrictResult({ ...SET, previous_district_source: 'manual', district_source: 'nearest', needs_review: true }),
      false,
    );
    expect(d.locationEstimated).toBe(false);
    expect(d.note).toEqual({ tone: 'warning', text: locationOutsideNote('中區') });
  });

  it('按了「位置沒錯」之後不再是估計的；確認對話框寫場地名稱', () => {
    const done = districtDone(parseVenueDistrictResult({ ...SET, needs_review: true }), true);
    const accepted = acceptedDistrictDone(done, {
      id: VID,
      shortId: 'k7p2x9qa',
      name: '改行政區測試市場',
      version: 8,
      lng: 120.6882,
      lat: 24.1376,
      districtCode: '66000010',
      districtName: '中區',
      districtSource: 'manual',
      needsReview: false,
    });
    expect(accepted.locationEstimated).toBe(false);
    expect(accepted.needsReview).toBe(false);
    expect(estimatedAcceptConfirmCopy(done.venueName, null).message).toContain('「改行政區測試市場」的位置是估計的');
  });
});

describe('districtLoadView：只用這一輪讀到的選項', () => {
  /** 這一輪開始時，快取裡有上次打開時讀到的選項（1000），正在重讀 */
  const base = { since: 1000, updatedAt: 1000, hasData: true, fetching: true, error: null };
  const notFound = new AdminApiError('找不到這個場地', 404, 'PT404', '找不到這個場地。');
  const notDeployed = new AdminApiError('找不到函式', 404, 'PGRST202', null);
  const denied = new AdminApiError('權限不足', 403, '42501', null);

  it('快取裡的是上次打開時的（還沒比這一輪開始時新）：不給選，先顯示載入中', () => {
    expect(districtLoadView(base)).toBe('loading');
  });

  it('這一輪讀到了（比開始時新）：給選', () => {
    expect(districtLoadView({ ...base, updatedAt: 1001, fetching: false })).toBe('editor');
  });

  it('第一次打開（沒有快取）：讀到之前載入中，讀到之後給選', () => {
    const first = { since: 0, updatedAt: 0, hasData: false, fetching: true, error: null };
    expect(districtLoadView(first)).toBe('loading');
    expect(districtLoadView({ ...first, updatedAt: 1500, hasData: true, fetching: false })).toBe('editor');
  });

  it('這一輪還沒讀到就失敗：給錯誤，不退回快取裡上次的選項', () => {
    expect(districtLoadView({ ...base, fetching: false, error: denied })).toBe('error');
    expect(districtLoadView({ ...base, fetching: false, error: new Error('Network request failed') })).toBe('error');
  });

  it('這一輪還沒讀到就收到 PT404：找不到這個場地；RPC 還沒部署（PGRST202，也是 404）不算', () => {
    expect(districtLoadView({ ...base, fetching: false, error: notFound })).toBe('not_found');
    expect(districtLoadView({ ...base, hasData: false, updatedAt: 0, since: 0, fetching: false, error: notFound })).toBe(
      'not_found',
    );
    expect(districtLoadView({ ...base, fetching: false, error: notDeployed })).toBe('error');
  });

  it('按「重新載入」重讀中：載入中（錯誤還留在查詢上，但正在重讀）', () => {
    expect(districtLoadView({ ...base, fetching: true, error: denied })).toBe('loading');
    expect(districtLoadView({ ...base, fetching: true, error: notFound })).toBe('loading');
  });

  it('這一輪讀到之後，背景重新整理失敗：留在清單（已經選的區不會不見）', () => {
    expect(districtLoadView({ ...base, updatedAt: 1001, fetching: false, error: denied })).toBe('editor');
    expect(districtLoadView({ ...base, updatedAt: 1001, fetching: false, error: notFound })).toBe('editor');
    expect(districtLoadView({ ...base, updatedAt: 1001, fetching: true, error: null })).toBe('editor');
  });

  it('沒有資料就不給選（時間比較新也一樣）；還沒開始讀、也沒有錯誤：載入中', () => {
    expect(districtLoadView({ since: 0, updatedAt: 5, hasData: false, fetching: false, error: null })).toBe('loading');
    expect(districtLoadView({ since: 0, updatedAt: 0, hasData: false, fetching: false, error: null })).toBe('loading');
  });

  it('成功畫面按「改行政區」（新的一輪從按的時候開始）：改好之後讀過的那一筆也要再讀一次才給選', () => {
    // 改好之後背景重新整理讀到 2000；按「改行政區」時 since 換成 2000
    expect(districtLoadView({ since: 2000, updatedAt: 2000, hasData: true, fetching: true, error: null })).toBe('loading');
    expect(districtLoadView({ since: 2000, updatedAt: 2000, hasData: true, fetching: false, error: denied })).toBe('error');
    expect(districtLoadView({ since: 2000, updatedAt: 2600, hasData: true, fetching: false, error: null })).toBe('editor');
  });
});
