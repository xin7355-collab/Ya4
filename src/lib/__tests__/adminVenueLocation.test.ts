import { describe, expect, it } from '@jest/globals';

import {
  ACCEPTED_ESTIMATED_LOCATION_NOTICE,
  ACCEPTED_LOCATION_NOTICE,
  FAR_MOVE_M,
  LOCATION_DONE_SUPERSEDED_NOTICE,
  LOCATION_EDIT_MODE_OPTIONS,
  LOCATION_MESSAGES,
  LOCATION_REVIEW_NOTE,
  PICKED_METHOD_LABELS,
  VenueLocationFormatError,
  acceptLocationConfirmCopy,
  acceptedLocationDone,
  emptyLocationForm,
  estimatedAcceptConfirmCopy,
  formatMoveDistance,
  isEstimatedLocation,
  isLocationDoneSuperseded,
  locationConfirmCopy,
  locationDistrictNote,
  locationDone,
  locationEditOriginalNote,
  locationEstimatedNote,
  locationMoveWarning,
  moveDistanceM,
  parseAcceptedLocation,
  parseVenueLocationInfo,
  parseVenueLocationResult,
  sameVenueLocation,
  validateLocationEdit,
  venueLocationNote,
  type LocationForm,
  type UpdateVenueLocationRequest,
} from '@/lib/adminVenueLocation';

const VID = '5f0c7a8e-2b1d-4c3e-9a6f-1e2d3c4b5a69';
/** 東區的一點（和 SQL 測試 96 同一點） */
const EAST = { lng: 120.69703, lat: 24.13733 };
const venue = { id: VID, version: 4, ...EAST };
const form = (patch: Partial<LocationForm> = {}): LocationForm => ({
  ...emptyLocationForm(),
  location: { lng: 120.6975, lat: 24.1376 },
  mode: 'fix',
  ...patch,
});
const errorsOf = (r: ReturnType<typeof validateLocationEdit>) => (r.ok ? {} : r.errors);
const requestOf = (r: ReturnType<typeof validateLocationEdit>): UpdateVenueLocationRequest => {
  if (!r.ok) throw new Error(`預期通過檢查，實際：${JSON.stringify(r.errors)}`);
  return r.request;
};

describe('修改方式的選項', () => {
  it('兩種：查證後修改、只修正標記（順序固定，說明寫出算不算重新確認）', () => {
    expect(LOCATION_EDIT_MODE_OPTIONS.map((o) => [o.value, o.label])).toEqual([
      ['verified', '查證後修改'],
      ['fix', '只修正標記'],
    ]);
    expect(LOCATION_EDIT_MODE_OPTIONS[0].hint).toContain('確認時間換成現在');
    expect(LOCATION_EDIT_MODE_OPTIONS[1].hint).toContain('不算重新確認');
  });

  it('空白表單：沒有位置、沒有預選修改方式與確認方式、定位方式預設地圖選點', () => {
    expect(emptyLocationForm()).toEqual({ location: null, locationMethod: 'pin', mode: null, method: null, evidenceUrl: '' });
  });

  it('定位方式的中文', () => {
    expect(PICKED_METHOD_LABELS).toEqual({ pin: '地圖選點', gps: '手機定位' });
  });
});

describe('sameVenueLocation（四捨五入到小數 6 位後比，與伺服器相同）', () => {
  it('完全一樣', () => {
    expect(sameVenueLocation(EAST, { ...EAST })).toBe(true);
  });

  it('四捨五入後一樣（第 7 位不同）', () => {
    expect(sameVenueLocation(EAST, { lng: 120.6970304, lat: 24.1373296 })).toBe(true);
  });

  it('原本的位置小數超過 6 位（匯入的資料）也四捨五入後比', () => {
    expect(sameVenueLocation({ lng: 120.6970304, lat: 24.1373296 }, EAST)).toBe(true);
  });

  it('只差經度或只差緯度都算不一樣', () => {
    expect(sameVenueLocation(EAST, { lng: 120.697031, lat: EAST.lat })).toBe(false);
    expect(sameVenueLocation(EAST, { lng: EAST.lng, lat: 24.137331 })).toBe(false);
  });
});

describe('移動距離', () => {
  it('moveDistanceM：大圓距離、兩個方向一樣', () => {
    const d = moveDistanceM(EAST, { lng: 120.6975, lat: 24.1376 });
    expect(d).toBeCloseTo(56.36, 1);
    expect(moveDistanceM({ lng: 120.6975, lat: 24.1376 }, EAST)).toBeCloseTo(d, 9);
    expect(moveDistanceM(EAST, EAST)).toBe(0);
    // 緯度差 0.00027 度約 30 公尺
    expect(moveDistanceM(EAST, { lng: EAST.lng, lat: 24.1376 })).toBeCloseTo(30.02, 1);
  });

  it.each([
    [0, '不到 1 公尺'],
    [0.56, '不到 1 公尺'],
    [Number.NaN, '不到 1 公尺'],
    [1, '約 1 公尺'],
    [8.4, '約 8 公尺'],
    [56.36, '約 56 公尺'],
    [99.4, '約 99 公尺'],
    [99.6, '約 100 公尺'],
    [354, '約 350 公尺'],
    [994, '約 990 公尺'],
    [995, '約 1.0 公里'],
    [2449, '約 2.4 公里'],
    [8761, '約 8.8 公里'],
    [9949, '約 9.9 公里'],
    [9950, '約 10 公里'],
    [123456, '約 123 公里'],
  ])('formatMoveDistance(%p) → %p', (m, text) => {
    expect(formatMoveDistance(m)).toBe(text);
  });

  it('locationMoveWarning：1 公里以內不提醒；超過才提醒，只修正標記另外提醒搬家要選查證後修改', () => {
    expect(locationMoveWarning(FAR_MOVE_M, 'fix')).toBeNull();
    expect(locationMoveWarning(56, null)).toBeNull();
    expect(locationMoveWarning(Number.NaN, 'fix')).toBeNull();
    expect(locationMoveWarning(8761, 'verified')).toBe('新位置離原本約 8.8 公里：請確認沒有點錯地方。');
    expect(locationMoveWarning(8761, null)).toBe('新位置離原本約 8.8 公里：請確認沒有點錯地方。');
    expect(locationMoveWarning(1001, 'fix')).toBe('新位置離原本約 1.0 公里：請確認沒有點錯地方；場地搬家了請選「查證後修改」。');
  });
});

describe('validateLocationEdit', () => {
  it('什麼都沒選：位置與修改方式一次都標出來', () => {
    expect(errorsOf(validateLocationEdit(venue, emptyLocationForm()))).toEqual({
      location: LOCATION_MESSAGES.missing,
      mode: LOCATION_MESSAGES.mode,
    });
  });

  it('只修正標記：送出四捨五入到 6 位的新位置、打開時的版本號，不送確認方式', () => {
    const r = validateLocationEdit(venue, form({ location: { lng: 120.6975004, lat: 24.1375996 }, locationMethod: 'gps' }));
    expect(requestOf(r)).toEqual({
      venueId: VID,
      version: 4,
      lng: 120.6975,
      lat: 24.1376,
      locationMethod: 'gps',
      mode: 'fix',
      method: null,
      evidenceUrl: null,
    });
    expect(r.ok && r.distanceM).toBeCloseTo(56.36, 1);
  });

  it('只修正標記：切換前選的確認方式與網址不會偷偷送出', () => {
    const r = validateLocationEdit(
      venue,
      form({ mode: 'fix', method: 'official_notice', evidenceUrl: 'https://www.taichung.gov.tw/a' }),
    );
    expect(requestOf(r)).toMatchObject({ mode: 'fix', method: null, evidenceUrl: null });
  });

  it('查證後修改：確認方式必選；官方公告要附 https 網址（同一套檢查）', () => {
    expect(errorsOf(validateLocationEdit(venue, form({ mode: 'verified' })))).toEqual({
      method: '請選這筆資料是怎麼確認的。',
    });
    expect(Object.keys(errorsOf(validateLocationEdit(venue, form({ mode: 'verified', method: 'official_notice' }))))).toEqual([
      'evidenceUrl',
    ]);
    expect(
      Object.keys(
        errorsOf(validateLocationEdit(venue, form({ mode: 'verified', method: 'official_notice', evidenceUrl: 'http://a.tw' }))),
      ),
    ).toEqual(['evidenceUrl']);
  });

  it('查證後修改：電話不送網址；官方公告送去頭尾空白的網址', () => {
    expect(
      requestOf(validateLocationEdit(venue, form({ mode: 'verified', method: 'phone', evidenceUrl: 'https://x.tw' }))),
    ).toMatchObject({ mode: 'verified', method: 'phone', evidenceUrl: null });
    expect(
      requestOf(
        validateLocationEdit(
          venue,
          form({ mode: 'verified', method: 'official_notice', evidenceUrl: '  https://www.taichung.gov.tw/notice/1  ' }),
        ),
      ),
    ).toMatchObject({ method: 'official_notice', evidenceUrl: 'https://www.taichung.gov.tw/notice/1' });
  });

  it('位置和原本一樣（含四捨五入後一樣）：只修正標記與還沒選修改方式說「沒有要改的」，查證後修改請他用「確認資料仍正確」', () => {
    expect(errorsOf(validateLocationEdit(venue, form({ location: { ...EAST } })))).toEqual({ location: LOCATION_MESSAGES.same });
    expect(errorsOf(validateLocationEdit(venue, form({ location: { lng: 120.6970304, lat: 24.1373296 } })))).toEqual({
      location: LOCATION_MESSAGES.same,
    });
    expect(errorsOf(validateLocationEdit(venue, form({ location: { ...EAST }, mode: null })))).toEqual({
      location: LOCATION_MESSAGES.same,
      mode: LOCATION_MESSAGES.mode,
    });
    expect(
      errorsOf(validateLocationEdit(venue, form({ location: { ...EAST }, mode: 'verified', method: 'onsite' }))),
    ).toEqual({ location: LOCATION_MESSAGES.sameVerified });
    expect(LOCATION_MESSAGES.sameVerified).toContain('確認資料仍正確');
  });

  it('原本的位置小數超過 6 位：新位置是它四捨五入的結果也算一樣', () => {
    const imported = { ...venue, lng: 120.6970304, lat: 24.1373296 };
    expect(errorsOf(validateLocationEdit(imported, form({ location: { ...EAST } })))).toEqual({ location: LOCATION_MESSAGES.same });
  });

  it('只改緯度（經度不變）也是有改', () => {
    expect(requestOf(validateLocationEdit(venue, form({ location: { lng: EAST.lng, lat: 24.1376 } })))).toMatchObject({
      lng: 120.69703,
      lat: 24.1376,
    });
  });

  it('不在臺灣的經緯度框裡：擋下（鄉鎮市區界的 500 公尺由伺服器判斷）', () => {
    for (const p of [
      { lng: 117, lat: 24 },
      { lng: 120.6975, lat: 27 },
      { lng: 24.1376, lat: 120.6975 },
      { lng: Number.NaN, lat: 24.1376 },
    ]) {
      expect(errorsOf(validateLocationEdit(venue, form({ location: p })))).toEqual({ location: LOCATION_MESSAGES.outside });
    }
  });

  it('位置與確認方式同時有問題：兩個都標出來', () => {
    expect(errorsOf(validateLocationEdit(venue, form({ location: null, mode: 'verified' })))).toEqual({
      location: LOCATION_MESSAGES.missing,
      method: '請選這筆資料是怎麼確認的。',
    });
  });
});

describe('locationConfirmCopy（二次確認）', () => {
  it('查證後修改：寫出距離、算重新確認、行政區會重新判定', () => {
    const c = locationConfirmCopy({ mode: 'verified' }, '東區市場', 56.36);
    expect(c.title).toBe('儲存新位置？');
    expect(c.confirmLabel).toBe('儲存新位置');
    expect(c.message).toBe(
      [
        '「東區市場」的標記會移到新位置（離原本約 56 公尺），地圖與導航都會改到新位置。',
        '這次算重新確認：來源換成這次的確認方式，確認時間是現在。',
        '行政區會依新位置重新判定。',
      ].join('\n'),
    );
  });

  it('只修正標記：來源與確認時間維持原本的；超過 1 公里多一句', () => {
    const c = locationConfirmCopy({ mode: 'fix' }, '東區市場', 8761);
    expect(c.message).toContain('離原本約 8.8 公里');
    expect(c.message).toContain('只修正標記：來源與確認時間維持原本的。');
    expect(c.message.endsWith('移動超過 1 公里，請再確認一次沒有點錯地方。')).toBe(true);
    expect(locationConfirmCopy({ mode: 'fix' }, '東區市場', FAR_MOVE_M).message).not.toContain('移動超過 1 公里');
  });
});

const RAW = {
  id: VID,
  short_id: 'k7p2x9qa',
  name: '改位置測試市場',
  version: 5,
  lng: 120.6267,
  lat: 24.18305,
  location_method: 'pin',
  previous_lng: 120.6970304,
  previous_lat: 24.1373296,
  district_code: '66000060',
  district_name: '西屯區',
  previous_district_code: '66000020',
  previous_district_name: '東區',
  district_source: 'auto',
  needs_review: false,
  source_id: '0b8f7c6d-5e4a-4b3c-8d2e-1f0a9b8c7d6e',
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T05:00:00+00:00',
};

describe('parseVenueLocationResult', () => {
  it('解析伺服器存下來的內容', () => {
    expect(parseVenueLocationResult(RAW)).toEqual({
      id: VID,
      shortId: 'k7p2x9qa',
      name: '改位置測試市場',
      version: 5,
      lng: 120.6267,
      lat: 24.18305,
      locationMethod: 'pin',
      previousLng: 120.6970304,
      previousLat: 24.1373296,
      districtCode: '66000060',
      districtName: '西屯區',
      previousDistrictCode: '66000020',
      previousDistrictName: '東區',
      districtSource: 'auto',
      needsReview: false,
      verificationLevel: 'staff_verified',
      verifiedAt: '2026-12-03T05:00:00+00:00',
    });
  });

  it('沒有代碼、只修正標記時沒確認過的舊資料（確認時間 null）也可以', () => {
    const r = parseVenueLocationResult({ ...RAW, short_id: null, verified_at: null, verification_level: 'unverified' });
    expect(r.shortId).toBeNull();
    expect(r.verifiedAt).toBeNull();
  });

  it.each([
    ['不是物件', null],
    ['陣列', []],
    ['id 不是 uuid', { ...RAW, id: 'abc' }],
    ['沒有 short_id', { ...RAW, short_id: undefined }],
    ['名稱空白', { ...RAW, name: '' }],
    ['版本號 0', { ...RAW, version: 0 }],
    ['版本號是字串', { ...RAW, version: '5' }],
    ['經度不是數字', { ...RAW, lng: '120.6' }],
    ['緯度是 NaN', { ...RAW, lat: Number.NaN }],
    ['定位方式是 import', { ...RAW, location_method: 'import' }],
    ['原本的經度缺', { ...RAW, previous_lng: null }],
    ['原本的緯度是無限大', { ...RAW, previous_lat: Number.POSITIVE_INFINITY }],
    ['行政區代碼空白', { ...RAW, district_code: '' }],
    ['行政區名稱 null', { ...RAW, district_name: null }],
    ['原本的行政區缺', { ...RAW, previous_district_code: undefined }],
    ['原本的行政區名稱缺', { ...RAW, previous_district_name: undefined }],
    ['判定方式亂寫', { ...RAW, district_source: 'guess' }],
    ['位置要確認不是布林', { ...RAW, needs_review: 'false' }],
    ['可信度亂寫', { ...RAW, verification_level: 'high' }],
    ['確認時間是數字', { ...RAW, verified_at: 0 }],
  ])('格式不對（%s）→ VenueLocationFormatError', (_label, raw) => {
    expect(() => parseVenueLocationResult(raw)).toThrow(VenueLocationFormatError);
  });
});

const RAW_ACCEPT = {
  id: VID,
  short_id: 'k7p2x9qa',
  name: '改位置海邊市場',
  version: 9,
  lng: 120.486931,
  lat: 24.25631,
  district_code: '66000140',
  district_name: '梧棲區',
  district_source: 'nearest',
  needs_review: false,
};

describe('parseAcceptedLocation', () => {
  it('解析「位置沒錯」的回傳', () => {
    expect(parseAcceptedLocation(RAW_ACCEPT)).toEqual({
      id: VID,
      shortId: 'k7p2x9qa',
      name: '改位置海邊市場',
      version: 9,
      lng: 120.486931,
      lat: 24.25631,
      districtCode: '66000140',
      districtName: '梧棲區',
      districtSource: 'nearest',
      needsReview: false,
    });
  });

  it.each([
    ['不是物件', 'ok'],
    ['沒有版本號', { ...RAW_ACCEPT, version: undefined }],
    ['沒有位置要確認', { ...RAW_ACCEPT, needs_review: undefined }],
    ['判定方式缺', { ...RAW_ACCEPT, district_source: null }],
  ])('格式不對（%s）→ VenueLocationFormatError', (_label, raw) => {
    expect(() => parseAcceptedLocation(raw)).toThrow(VenueLocationFormatError);
  });
});

describe('locationDistrictNote（存好之後的行政區）', () => {
  const base = { districtCode: '66000060', districtName: '西屯區', districtSource: 'auto' as const, needsReview: false };

  it('自動判定、換了區：寫出從哪一區換到哪一區', () => {
    expect(locationDistrictNote({ ...base, previousDistrictCode: '66000020', previousDistrictName: '東區' })).toEqual({
      text: '行政區：東區 → 西屯區（依新位置自動判定）',
      tone: 'info',
    });
  });

  it('自動判定、同一區（或沒有原本的區）：沒有變', () => {
    expect(locationDistrictNote({ ...base, previousDistrictCode: '66000060', previousDistrictName: '西屯區' }).text).toBe(
      '行政區：西屯區（沒有變）',
    );
    expect(locationDistrictNote(base).text).toBe('行政區：西屯區（沒有變）');
  });

  it('區界外、要確認：警告色，說出三種情況各按哪裡', () => {
    const n = locationDistrictNote({ ...base, districtCode: '66000140', districtName: '梧棲區', districtSource: 'nearest', needsReview: true });
    expect(n.tone).toBe('warning');
    expect(n.text).toContain('系統先歸到最近的梧棲區');
    expect(n.text).toContain('「位置沒錯」');
    expect(n.text).toContain('位置沒錯、區不對就按「改行政區」');
  });

  it('區界外、已經確認沒錯', () => {
    expect(locationDistrictNote({ ...base, districtName: '梧棲區', districtSource: 'nearest', needsReview: false })).toEqual({
      text: '行政區：梧棲區（位置在區界外，已確認沒錯）',
      tone: 'info',
    });
  });

  it('人工指定：不會跟著位置改（就算伺服器還標著要確認也照實說人工指定）', () => {
    expect(locationDistrictNote({ ...base, districtName: '東區', districtSource: 'manual', previousDistrictCode: '66000020' })).toEqual({
      text: '行政區：東區（人工指定的，不會跟著位置改；要改請按「改行政區」）',
      tone: 'info',
    });
    expect(locationDistrictNote({ ...base, districtSource: 'manual', needsReview: true }).tone).toBe('info');
  });
});

describe('成功畫面', () => {
  const now = new Date('2026-12-03T08:00:00Z');

  it('查證後修改：新位置、原本的位置（可以貼回去）、相差多遠、換區、剛確認過', () => {
    const d = locationDone(parseVenueLocationResult(RAW), 'verified', now);
    expect(d).toEqual({
      venueId: VID,
      version: 5,
      venueLine: '場地：改位置測試市場（代碼 k7p2x9qa）',
      newLocation: '24.183050, 120.626700（地圖選點）',
      previousLocation: '24.137330, 120.697030',
      movedText: '相差約 8.8 公里',
      district: { text: '行政區：東區 → 西屯區（依新位置自動判定）', tone: 'info' },
      trustLine: '可信度：近期確認・確認時間是現在',
      needsReview: false,
    });
  });

  it('只修正標記：不算重新確認，寫出上次確認是多久以前；手機定位；沒有代碼', () => {
    const d = locationDone(
      parseVenueLocationResult({
        ...RAW,
        short_id: null,
        location_method: 'gps',
        lng: 120.6975,
        lat: 24.1376,
        previous_lng: 120.69703,
        previous_lat: 24.13733,
        district_code: '66000020',
        district_name: '東區',
        verification_level: 'official_confirmed',
        verified_at: '2026-06-01T00:00:00+00:00',
      }),
      'fix',
      now,
    );
    expect(d.venueLine).toBe('場地：改位置測試市場');
    expect(d.newLocation).toBe('24.137600, 120.697500（手機定位）');
    expect(d.movedText).toBe('相差約 56 公尺');
    expect(d.district.text).toBe('行政區：東區（沒有變）');
    expect(d.trustLine).toBe('不算重新確認：來源、可信度與確認時間都維持原本的（約 6 個月前確認）');
  });

  it('區界外：要確認（成功畫面會出現「位置沒錯」）；按了之後換成伺服器回傳的版本號與說明', () => {
    const d = locationDone(
      parseVenueLocationResult({
        ...RAW,
        district_code: '66000140',
        district_name: '梧棲區',
        district_source: 'nearest',
        needs_review: true,
      }),
      'fix',
      now,
    );
    expect(d.needsReview).toBe(true);
    expect(d.district.tone).toBe('warning');
    const after = acceptedLocationDone(d, parseAcceptedLocation(RAW_ACCEPT));
    expect(after).toEqual({
      ...d,
      version: 9,
      needsReview: false,
      district: { text: '行政區：梧棲區（位置在區界外，已確認沒錯）', tone: 'info' },
    });
    expect(ACCEPTED_LOCATION_NOTICE).toContain('首頁不會再提醒');
  });

  it('之後又改過了（從改行政區滑回來）：重新讀到的版本號比成功畫面的新才算；還沒讀到、一樣或比較舊都不算', () => {
    const d = locationDone(parseVenueLocationResult(RAW), 'verified', now);
    expect(d.version).toBe(5);
    expect(isLocationDoneSuperseded(d, 6)).toBe(true);
    // 改位置自己的重新整理：版本號一樣（成功畫面就是最新的）
    expect(isLocationDoneSuperseded(d, 5)).toBe(false);
    // 重新整理還沒回來，快取裡是改之前的
    expect(isLocationDoneSuperseded(d, 4)).toBe(false);
    expect(isLocationDoneSuperseded(d, null)).toBe(false);
    // 在成功畫面按了「位置沒錯」：版本號跟著換成伺服器回傳的，重新整理讀到同一個版本號也不算
    const after = acceptedLocationDone(d, parseAcceptedLocation(RAW_ACCEPT));
    expect(isLocationDoneSuperseded(after, 9)).toBe(false);
    expect(isLocationDoneSuperseded(after, 10)).toBe(true);
  });

  it('之後又改過了的說明：說出上面是改位置當時的結果、最新的狀態去哪裡看', () => {
    expect(LOCATION_DONE_SUPERSEDED_NOTICE).toContain('之後又改過了');
    expect(LOCATION_DONE_SUPERSEDED_NOTICE).toContain('改位置當時的結果');
    expect(LOCATION_DONE_SUPERSEDED_NOTICE).toContain('「回到場地」');
  });
});

const PIN_INFO = { method: 'pin', accuracyM: null } as const;
const EST_INFO = { method: 'geocode', accuracyM: 300 } as const;

describe('venueLocationNote（場地管理頁的「位置」）', () => {
  it('在區界外（定位方式不是 geocode）：警告色，說出最近的區與下一步', () => {
    const n = venueLocationNote({ districtName: '梧棲區', needsReview: true }, PIN_INFO);
    expect(n?.tone).toBe('warning');
    expect(n?.text).toContain('最近的梧棲區');
    // 匯入的確切座標在區界外也是這一種（只有 geocode 才是估計的）
    expect(venueLocationNote({ districtName: '梧棲區', needsReview: true }, { method: 'import', accuracyM: null })).toEqual(n);
  });

  it('估計的位置：說出是估計的、誤差、不能發佈與兩個做法，不說區界外', () => {
    const n = venueLocationNote({ districtName: '北屯區', needsReview: true }, EST_INFO);
    expect(n).toEqual({ tone: 'warning', text: locationEstimatedNote(300) });
    expect(n?.text).toContain('位置是估計的（匯入時用附近門牌推算，誤差約 300 公尺）');
    expect(n?.text).toContain('不能發佈');
    expect(n?.text).toContain('「改位置」');
    expect(n?.text).toContain('「位置沒錯」');
    expect(n?.text).not.toContain('區界外');
  });

  it('還沒讀到定位方式（讀取中、讀不到）：用兩種都適用的那一句，不猜是哪一種', () => {
    expect(venueLocationNote({ districtName: '東區', needsReview: true }, undefined)).toEqual({
      tone: 'warning',
      text: LOCATION_REVIEW_NOTE,
    });
    expect(venueLocationNote({ districtName: '東區', needsReview: true }, null)?.text).toBe(LOCATION_REVIEW_NOTE);
    expect(LOCATION_REVIEW_NOTE).not.toContain('區界外');
    expect(LOCATION_REVIEW_NOTE).not.toContain('估計');
  });

  it('不用確認：不顯示（定位方式是 geocode 也一樣：按過「位置沒錯」就是確認了）', () => {
    expect(venueLocationNote({ districtName: '東區', needsReview: false }, undefined)).toBeNull();
    expect(venueLocationNote({ districtName: '東區', needsReview: false }, EST_INFO)).toBeNull();
  });
});

describe('isEstimatedLocation（與伺服器 private.is_estimated_location 同一個條件）', () => {
  it('位置要確認＋geocode 才是', () => {
    expect(isEstimatedLocation(true, 'geocode')).toBe(true);
    expect(isEstimatedLocation(false, 'geocode')).toBe(false);
    for (const m of ['pin', 'gps', 'import', 'district_centroid'] as const) {
      expect(isEstimatedLocation(true, m)).toBe(false);
    }
    expect(isEstimatedLocation(true, null)).toBe(false);
    expect(isEstimatedLocation(true, undefined)).toBe(false);
  });
});

describe('parseVenueLocationInfo', () => {
  it('定位方式與誤差', () => {
    expect(parseVenueLocationInfo({ location_method: 'geocode', location_accuracy_m: 300 })).toEqual(EST_INFO);
    expect(parseVenueLocationInfo({ location_method: 'pin', location_accuracy_m: null })).toEqual(PIN_INFO);
    expect(parseVenueLocationInfo({ location_method: 'gps', location_accuracy_m: 0 })).toEqual({ method: 'gps', accuracyM: 0 });
  });

  it('讀不到（刪除了、合併了）是 null', () => {
    expect(parseVenueLocationInfo(null)).toBeNull();
  });

  it('格式不對丟錯（不猜）', () => {
    for (const raw of [
      undefined,
      'geocode',
      [],
      {},
      { location_method: 'nope', location_accuracy_m: null },
      { location_method: 'geocode' },
      { location_method: 'geocode', location_accuracy_m: -1 },
      { location_method: 'geocode', location_accuracy_m: 1.5 },
      { location_method: 'geocode', location_accuracy_m: '300' },
      { location_method: 'toString', location_accuracy_m: null },
    ]) {
      expect(() => parseVenueLocationInfo(raw)).toThrow(VenueLocationFormatError);
    }
  });
});

describe('「位置沒錯」之前的確認對話框', () => {
  it('估計的位置：寫出場地名、誤差、按了就能發佈，確認鍵是「位置沒錯」', () => {
    const c = estimatedAcceptConfirmCopy('西屯市集', 1200);
    expect(c.title).toBe('位置真的沒錯？');
    expect(c.confirmLabel).toBe('位置沒錯');
    expect(c.message).toContain('「西屯市集」的位置是估計的（匯入時用附近門牌推算，誤差約 1.2 公里）');
    expect(c.message).toContain('就可以發佈');
    expect(c.message).toContain('「改位置」');
    // 沒有誤差：不寫「誤差約」
    expect(estimatedAcceptConfirmCopy('西屯市集', null).message).toContain('（匯入時用附近門牌推算）');
  });

  it('場地管理頁：估計的要確認、還沒讀到是哪一種也要、區界外的不用（和原本一樣直接送）', () => {
    expect(acceptLocationConfirmCopy('A', true, EST_INFO)).toEqual(estimatedAcceptConfirmCopy('A', 300));
    const unknown = acceptLocationConfirmCopy('A', true, undefined);
    expect(unknown?.title).toBe('位置真的沒錯？');
    expect(unknown?.confirmLabel).toBe('位置沒錯');
    expect(unknown?.message).toContain('「A」的位置要確認');
    expect(unknown?.message).toContain('就可以發佈');
    expect(acceptLocationConfirmCopy('A', true, null)).toEqual(unknown);
    expect(acceptLocationConfirmCopy('A', true, PIN_INFO)).toBeNull();
    // 不用確認的場地沒有這個按鈕；保險起見也不跳
    expect(acceptLocationConfirmCopy('A', false, undefined)).toBeNull();
    expect(acceptLocationConfirmCopy('A', false, EST_INFO)).toBeNull();
  });

  it('確認好的說明：估計的多說一句可以發佈了', () => {
    expect(ACCEPTED_ESTIMATED_LOCATION_NOTICE).toContain('可以發佈了');
    expect(ACCEPTED_LOCATION_NOTICE).not.toContain('發佈');
  });
});

describe('locationEditOriginalNote（改位置畫面的原本位置）', () => {
  it('估計的位置：說怎麼找到正確的位置、存好就算確認了', () => {
    const n = locationEditOriginalNote({ districtName: '北屯區', needsReview: true }, EST_INFO);
    expect(n?.tone).toBe('warning');
    expect(n?.text).toContain('原本的位置是估計的（匯入時用附近門牌推算，誤差約 300 公尺）');
    expect(n?.text).toContain('Apple 地圖');
    expect(n?.text).toContain('存好之後位置就算確認了');
  });

  it('其他情況和場地管理頁同一句', () => {
    for (const info of [PIN_INFO, undefined, null]) {
      expect(locationEditOriginalNote({ districtName: '梧棲區', needsReview: true }, info)).toEqual(
        venueLocationNote({ districtName: '梧棲區', needsReview: true }, info),
      );
    }
    expect(locationEditOriginalNote({ districtName: '東區', needsReview: false }, EST_INFO)).toBeNull();
  });
});
