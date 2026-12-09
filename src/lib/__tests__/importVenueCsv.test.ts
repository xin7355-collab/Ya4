import { describe, expect, it } from '@jest/globals';

import { CONTACT_PHONE_MESSAGES } from '@/lib/contactPhone';
import { CONTACT_PHONE_MOBILE_WARNING } from '@/lib/contactPhoneAdmin';
import { parseCsv, type CsvRecord } from '@/lib/csvParse';
import { IMPORT_MAX_ROWS, IMPORT_PREVIEW_ROWS, chunkRows, headerKey } from '@/lib/importCsvShared';
import {
  ESTIMATE_ERROR_MAX_M,
  IMPORT_MAP_MAX_POINTS,
  VENUE_COORD_MESSAGES,
  VENUE_ESTIMATE_COLUMNS,
  VENUE_IMPORT_COLUMNS,
  VENUE_IMPORT_HEADER_TSV,
  VENUE_IMPORT_TEMPLATE_CSV,
  VENUE_IMPORT_TEMPLATE_HEADER,
  checkVenueRow,
  estimateErrorText,
  estimatedImportRowNos,
  importMapPoints,
  importRowNames,
  mapVenueHeader,
  planVenueImport,
  prepareVenueImport,
  venuePlanSummary,
  type VenueHeaderMap,
  type VenueImportField,
  type VenueRowCheck,
} from '@/lib/importVenueCsv';

const TEMPLATE = VENUE_IMPORT_TEMPLATE_HEADER.split(',');
const FIELDS = VENUE_IMPORT_COLUMNS.map((c) => c.field);
type Values = Partial<Record<VenueImportField, string>>;

function templateMap(): VenueHeaderMap {
  const r = mapVenueHeader(TEMPLATE);
  if (!r.ok) throw new Error(r.message);
  return r.map;
}

/** 依範本的欄位順序組出一列 */
function rec(values: Values, rowNo = 2): CsvRecord {
  return { rowNo, cells: FIELDS.map((f) => values[f] ?? '') };
}

const BASE: Values = { name: '臺中市第二市場', lng: '120.684400', lat: '24.147700' };

function check(values: Values, rowNo = 2): VenueRowCheck {
  return checkVenueRow(rec(values, rowNo), templateMap());
}

function errorsOf(values: Values): string[] {
  const r = check(values);
  return r.ok ? [] : r.errors;
}

function rawOf(values: Values) {
  const r = check(values);
  if (!r.ok) throw new Error(r.errors.join('；'));
  return r.payload.raw;
}

const headerMessage = (header: string[]) => {
  const r = mapVenueHeader(header);
  return r.ok ? null : r.message;
};

describe('範本與欄位名稱', () => {
  it('範本的標題列', () => {
    expect(VENUE_IMPORT_TEMPLATE_HEADER).toBe('名稱,類型,合法性,地址,管理或主辦單位,電話,經度,緯度,別名,官方網站,社群專頁');
  });
  it('分享的範本檔只有標題列，讀回來對得上每一欄；複製用的標題列用 Tab 分開（貼到試算表會自動分欄）', () => {
    expect(VENUE_IMPORT_TEMPLATE_CSV).toBe(`${VENUE_IMPORT_TEMPLATE_HEADER}\r\n`);
    const parsed = parseCsv(VENUE_IMPORT_TEMPLATE_CSV, 10);
    expect(parsed).toEqual({ ok: false, problem: 'noData' });
    expect(mapVenueHeader(VENUE_IMPORT_HEADER_TSV.split('\t'))).toMatchObject({ ok: true, map: { ignored: [] } });
    expect(VENUE_IMPORT_HEADER_TSV.split('\t')).toEqual(TEMPLATE);
  });
  it('每種寫法只對應一個欄位（兩個欄位用到同一個寫法時，後面的會悄悄蓋掉前面的；估計位置的欄位也算）', () => {
    const seen = new Map<string, VenueImportField>();
    for (const c of [...VENUE_IMPORT_COLUMNS, ...VENUE_ESTIMATE_COLUMNS]) {
      for (const a of [c.label, ...c.aliases]) {
        const k = headerKey(a);
        expect(k).not.toBe('');
        expect(seen.has(k) ? `「${a}」同時是 ${seen.get(k)} 與 ${c.field}` : null).toBeNull();
        seen.set(k, c.field);
      }
    }
  });
  it('headerKey：括號裡的說明、星號、空白、全形半形、大小寫、台臺都不影響', () => {
    expect(headerKey('名稱*')).toBe(headerKey('名稱'));
    expect(headerKey('經度（WGS84）')).toBe(headerKey('經度'));
    expect(headerKey(' Name ')).toBe('name');
    expect(headerKey('ＴＷＤ９７＿Ｘ')).toBe('twd97x');
    expect(headerKey('X 坐標')).toBe('x坐標');
    expect(headerKey('臺灣')).toBe(headerKey('台灣'));
  });
  it('每個欄位的名稱與其他寫法都認得', () => {
    for (const c of VENUE_IMPORT_COLUMNS) {
      for (const a of [c.label, ...c.aliases]) {
        let header: string[];
        if (c.field === 'name') header = [a, '經度', '緯度'];
        else if (c.field === 'lng') header = ['名稱', a, '緯度'];
        else if (c.field === 'lat') header = ['名稱', '經度', a];
        else header = ['名稱', '經度', '緯度', a];
        const r = mapVenueHeader(header);
        expect(r.ok && r.map.index[c.field]).toBe(header.indexOf(a));
      }
    }
  });
});

describe('mapVenueHeader', () => {
  it('範本：11 欄都對到，沒有不匯入的欄位', () => {
    const map = templateMap();
    expect(map.index).toEqual(Object.fromEntries(FIELDS.map((f, i) => [f, i])));
    expect(map.ignored).toEqual([]);
    expect(map.width).toBe(11);
  });
  it('政府開放資料常見的欄位名稱（TWD97 的 X、Y 坐標；電話也會匯入）', () => {
    expect(mapVenueHeader(['市場名稱', '地址', 'X坐標(TWD97)', 'Y坐標(TWD97)', '管理單位', '電話', '攤位數'])).toEqual({
      ok: true,
      map: {
        index: { name: 0, address: 1, lng: 2, lat: 3, managerOrg: 4, contactPhone: 5 },
        ignored: ['攤位數'],
        width: 7,
      },
    });
  });
  it('不認得的、重複的欄位不匯入（照檔案的寫法列一次）；空白的欄位名稱不列', () => {
    expect(mapVenueHeader(['名稱', '經度', '緯度', '攤位數', '場地名稱', '', ' ', '攤位數', '電話', '聯絡電話'])).toEqual({
      ok: true,
      map: {
        index: { name: 0, lng: 1, lat: 2, contactPhone: 8 },
        ignored: ['攤位數', '場地名稱', '聯絡電話'],
        width: 10,
      },
    });
  });
  it('2026-12-04 之前的範本（沒有電話欄）照樣認得', () => {
    const old = ['名稱', '類型', '合法性', '地址', '管理或主辦單位', '經度', '緯度', '別名', '官方網站', '社群專頁'];
    const r = mapVenueHeader(old);
    expect(r.ok && r.map.ignored).toEqual([]);
    expect(r.ok && r.map.index.contactPhone).toBeUndefined();
  });
  it('缺名稱、缺座標 → 說要補哪一欄', () => {
    const noName = headerMessage(['地址', '經度', '緯度']);
    expect(noName).toContain('找不到「名稱」欄');
    expect(noName).toContain(VENUE_IMPORT_TEMPLATE_HEADER);
    const noCoords = headerMessage(['名稱', '地址']);
    expect(noCoords).toContain('找不到座標欄');
    expect(noCoords).toContain(VENUE_IMPORT_TEMPLATE_HEADER);
    expect(headerMessage(['名稱', '緯度'])).toBe('有「緯度」欄但找不到「經度」欄（TWD97 座標用「X」「Y」）。');
    expect(headerMessage(['名稱', '經度'])).toBe('有「經度」欄但找不到「緯度」欄（TWD97 座標用「X」「Y」）。');
    expect(headerMessage([])).toContain('找不到「名稱」欄');
  });
});

describe('checkVenueRow：可以匯入的列', () => {
  it('最少只要名稱與經緯度（類型、合法性空白＝資料表預設的其他、未查證）', () => {
    expect(check(BASE)).toEqual({
      ok: true,
      rowNo: 2,
      name: '臺中市第二市場',
      coordKind: 'wgs84',
      point: { lng: 120.6844, lat: 24.1477 },
      coarse: false,
      estimated: false,
      accuracyM: null,
      mobilePhone: false,
      payload: { row_no: 2, raw: { name: '臺中市第二市場', lng: 120.6844, lat: 24.1477 } },
    });
  });
  it('每一欄都填，前後空白去掉', () => {
    const r = check(
      {
        name: '  臺中市第二市場 ',
        venueKind: ' 公有市場',
        legalBasis: '公有市場 ',
        address: ' 臺中市中區三民路二段87號 ',
        managerOrg: ' 臺中市政府經濟發展局',
        contactPhone: ' (04)2222-3333#123 ',
        aliases: '第二市場、二市',
        websiteUrl: ' https://www.example.gov.tw/market ',
        socialUrl: 'https://www.facebook.com/example',
        lng: ' 120.684400 ',
        lat: ' 24.147700',
      },
      5,
    );
    expect(r.ok && r.payload).toEqual({
      row_no: 5,
      raw: {
        name: '臺中市第二市場',
        venue_kind: 'public_market',
        legal_basis: 'public_market',
        address: '臺中市中區三民路二段87號',
        manager_org: '臺中市政府經濟發展局',
        contact_phone: '04-2222-3333 轉 123',
        aliases: ['第二市場', '二市'],
        website_url: 'https://www.example.gov.tw/market',
        social_url: 'https://www.facebook.com/example',
        lng: 120.6844,
        lat: 24.1477,
      },
    });
  });
  it('格子比標題少（試算表沒存到後面的空白格）也可以', () => {
    const r = checkVenueRow({ rowNo: 3, cells: ['第二市場', '', '', '', '', '', '120.6844', '24.1477'] }, templateMap());
    expect(r.ok).toBe(true);
  });
});

describe('checkVenueRow：類型與合法性', () => {
  it.each([
    ['公有市場', 'public_market'],
    ['民有市場', 'private_market'],
    ['民有零售市場', 'private_market'],
    ['private_market', 'private_market'],
    ['夜市', 'night_market'],
    ['商圈', 'shopping_district'],
    ['市集場地', 'fair_ground'],
    ['宮廟', 'temple'],
    ['觀光景點', 'tourist_spot'],
    ['活動場地', 'event_ground'],
    ['其他', 'other'],
    ['night_market', 'night_market'],
    ['Night Market', 'night_market'],
    ['公有零售市場', 'public_market'],
    ['觀光夜市', 'night_market'],
    [' 夜 市 ', 'night_market'],
  ])('類型「%s」→ %s', (text, kind) => {
    expect(rawOf({ ...BASE, venueKind: text }).venue_kind).toBe(kind);
  });
  it('看不懂的類型 → 列出可以填的', () => {
    expect(errorsOf({ ...BASE, venueKind: '路邊攤' })).toEqual([
      '類型「路邊攤」看不懂，可以填：公有市場、民有市場、夜市、商圈、市集場地、宮廟、觀光景點、活動場地、其他',
    ]);
  });
  it.each([
    ['公有市場', 'public_market'],
    ['攤販集中區', 'vendor_zone'],
    ['合法夜市', 'licensed_night_market'],
    ['私人場地', 'private_land'],
    ['民有市場', 'private_market'],
    ['private_market', 'private_market'],
    ['活動許可', 'event_permit'],
    ['合法性未查證', 'unknown'],
    ['未查證', 'unknown'],
    ['unknown', 'unknown'],
    ['vendor_zone', 'vendor_zone'],
  ])('合法性「%s」→ %s', (text, legal) => {
    expect(rawOf({ ...BASE, legalBasis: text }).legal_basis).toBe(legal);
  });
  it('看不懂的合法性 → 列出可以填的（含未查證）', () => {
    expect(errorsOf({ ...BASE, legalBasis: '申請中' })).toEqual([
      '合法性「申請中」看不懂，可以填：公有市場、攤販集中區、合法夜市、私人場地、民有市場、活動許可、未查證',
    ]);
  });
});

describe('checkVenueRow：名稱、地址、管理單位', () => {
  it('名稱必填、不能有換行或控制字元、最多 100 字（emoji 算 1 字）', () => {
    expect(errorsOf({ ...BASE, name: '' })).toEqual(['缺少名稱']);
    expect(errorsOf({ ...BASE, name: '   ' })).toEqual(['缺少名稱']);
    for (const bad of ['第二\n市場', '第二\r市場', '第二\t市場', '第二\u0085市場', '第二\u2028市場', '第二\u0000市場']) {
      expect(errorsOf({ ...BASE, name: bad })).toEqual(['名稱不能有換行']);
    }
    expect(errorsOf({ ...BASE, name: '市'.repeat(100) })).toEqual([]);
    expect(errorsOf({ ...BASE, name: '🍜'.repeat(100) })).toEqual([]);
    expect(errorsOf({ ...BASE, name: '市'.repeat(101) })).toEqual(['名稱超過 100 字（現在 101 字）']);
  });
  it('地址最多 200 字、管理或主辦單位最多 100 字，都不能有換行', () => {
    expect(rawOf({ ...BASE, address: '路'.repeat(200) }).address).toHaveLength(200);
    expect(errorsOf({ ...BASE, address: '路'.repeat(201) })).toEqual(['地址超過 200 字（現在 201 字）']);
    expect(errorsOf({ ...BASE, address: '三民路\n二段' })).toEqual(['地址不能有換行']);
    expect(rawOf({ ...BASE, managerOrg: '局'.repeat(100) }).manager_org).toHaveLength(100);
    expect(errorsOf({ ...BASE, managerOrg: '局'.repeat(101) })).toEqual(['管理或主辦單位超過 100 字（現在 101 字）']);
    expect(errorsOf({ ...BASE, managerOrg: '自治會\n管理室' })).toEqual(['管理或主辦單位不能有換行']);
  });
  it('空白的選填欄位不送出', () => {
    expect(rawOf({ ...BASE, address: '  ', managerOrg: '', aliases: ' ', websiteUrl: '' })).toEqual({
      name: '臺中市第二市場',
      lng: 120.6844,
      lat: 24.1477,
    });
  });
});

describe('checkVenueRow：別名', () => {
  it('頓號、逗號、分號（全形半形）都可以分開；去掉空的與重複的', () => {
    expect(rawOf({ ...BASE, aliases: '第二市場、二市,舊名；老市場;A，B、二市、 、' }).aliases).toEqual([
      '第二市場',
      '二市',
      '舊名',
      '老市場',
      'A',
      'B',
    ]);
    expect(rawOf({ ...BASE, aliases: '、、 ,' }).aliases).toBeUndefined();
  });
  it('最多 20 個、每個最多 100 字、不能有換行', () => {
    const names = (k: number) => Array.from({ length: k }, (_, i) => `別名${i + 1}`).join('、');
    expect(rawOf({ ...BASE, aliases: names(20) }).aliases).toHaveLength(20);
    expect(errorsOf({ ...BASE, aliases: names(21) })).toEqual(['別名最多 20 個（現在 21 個）']);
    expect(rawOf({ ...BASE, aliases: '名'.repeat(100) }).aliases).toEqual(['名'.repeat(100)]);
    expect(errorsOf({ ...BASE, aliases: `二市、${'名'.repeat(101)}` })).toEqual(['每個別名最多 100 字']);
    expect(errorsOf({ ...BASE, aliases: '二市\t舊名' })).toEqual(['別名不能有換行']);
  });
});

describe('checkVenueRow：網址', () => {
  it('只收 https://、沒有空白與帳號密碼', () => {
    expect(rawOf({ ...BASE, websiteUrl: 'https://www.example.gov.tw/a?b=1' }).website_url).toBe(
      'https://www.example.gov.tw/a?b=1',
    );
    for (const bad of ['http://example.com', 'https://exa mple.com', 'https://user:pw@example.com', 'javascript:alert(1)', 'www.example.com']) {
      expect(errorsOf({ ...BASE, websiteUrl: bad })).toEqual(['官方網站要以 https:// 開頭、不能有空白或帳號密碼']);
      expect(errorsOf({ ...BASE, socialUrl: bad })).toEqual(['社群專頁要以 https:// 開頭、不能有空白或帳號密碼']);
    }
  });
});

describe('checkVenueRow：電話（規則同新增場地、伺服器 private.parse_contact_phone）', () => {
  it('存統一寫法：括號、分機、全形都整理好；空白不送', () => {
    expect(rawOf({ ...BASE, contactPhone: '(04)2222-3333 分機 12' }).contact_phone).toBe('04-2222-3333 轉 12');
    expect(rawOf({ ...BASE, contactPhone: '０４－２２２２－３３３３' }).contact_phone).toBe('04-2222-3333');
    expect(rawOf({ ...BASE, contactPhone: '  ' })).not.toHaveProperty('contact_phone');
  });

  it('看不懂就擋下這一列，訊息與伺服器相同（去掉句號，和其他問題用「；」接）', () => {
    const strip = (m: string) => m.replace(/。$/, '');
    expect(errorsOf({ ...BASE, contactPhone: '04-2222-3333、04-2222-4444' })).toEqual([strip(CONTACT_PHONE_MESSAGES.multiple)]);
    // 一格裡用換行放兩支電話（試算表常見）也是兩支
    expect(errorsOf({ ...BASE, contactPhone: '04-2222-3333\n04-2222-4444' })).toEqual([strip(CONTACT_PHONE_MESSAGES.multiple)]);
    expect(errorsOf({ ...BASE, contactPhone: '請洽管理室' })).toEqual([strip(CONTACT_PHONE_MESSAGES.format)]);
    expect(errorsOf({ ...BASE, contactPhone: '2222-3333' })).toEqual([strip(CONTACT_PHONE_MESSAGES.area_code)]);
  });

  it('手機號碼可以匯入，標出來（預覽提醒要是單位公開的電話）', () => {
    const r = check({ ...BASE, contactPhone: '0912-345-678' });
    expect(r.ok && r.mobilePhone).toBe(true);
    expect(r.ok && r.payload.raw.contact_phone).toBe('0912-345-678');
    const city = check({ ...BASE, contactPhone: '04-2222-3333' });
    expect(city.ok && city.mobilePhone).toBe(false);
  });
});

describe('checkVenueRow：座標', () => {
  const coords = (lng: string, lat: string) => check({ name: '第二市場', lng, lat });
  const coordError = (lng: string, lat: string) => {
    const r = coords(lng, lat);
    return r.ok ? null : r.errors.join('；');
  };

  it('經緯度四捨五入到小數 6 位（場地的公開位置，ADR-0014）', () => {
    const r = coords('120.12345678', '24.12345649');
    expect(r.ok && r.point).toEqual({ lng: 120.123457, lat: 24.123456 });
  });
  it('小數不到 4 位 → 可以匯入但標示不夠精確', () => {
    expect(coords('120.68', '24.1477')).toMatchObject({ ok: true, coarse: true });
    expect(coords('120.6844', '24.14')).toMatchObject({ ok: true, coarse: true });
    expect(coords('120.684', '24.1477')).toMatchObject({ ok: true, coarse: true });
    expect(coords('120.6844', '24.147')).toMatchObject({ ok: true, coarse: true });
    expect(coords('120', '24')).toMatchObject({ ok: true, coarse: true });
    expect(coords('120.', '24.0000')).toMatchObject({ ok: true, coarse: true });
    expect(coords('120.6844', '24.1477')).toMatchObject({ ok: true, coarse: false });
  });
  it('全形數字、正號也可以', () => {
    expect(coords('１２０．６８４４', '２４．１４７７')).toMatchObject({
      ok: true,
      coarse: false,
      point: { lng: 120.6844, lat: 24.1477 },
    });
    expect(coords('+120.6844', '+24.1477')).toMatchObject({ ok: true });
  });
  it('臺灣的範圍含金門、馬祖（經度 118–122.5、緯度 21.5–26.5，邊界算在內）', () => {
    expect(coords('118', '21.5')).toMatchObject({ ok: true });
    expect(coords('122.5', '26.5')).toMatchObject({ ok: true });
    expect(coordError('117.9999', '24.4')).toContain('座標不在臺灣');
    expect(coordError('121', '26.5001')).toContain('座標不在臺灣');
  });
  it('缺座標', () => {
    expect(coordError('', '')).toBe('缺少座標（經度、緯度）');
    expect(coordError(' ', '24.1477')).toBe('缺少經度');
    expect(coordError('120.6844', '')).toBe('缺少緯度');
  });
  it('不是數字（含科學記號、NaN、逗號當小數點）', () => {
    for (const bad of ['abc', '1.206844e2', 'NaN', 'Infinity', '120,6844', '120.68.44', '--120']) {
      expect(coordError(bad, '24.1477')).toBe('經度要是數字（例：經度 120.684400、緯度 24.147700）');
      expect(coordError('120.6844', bad)).toBe('緯度要是數字（例：經度 120.684400、緯度 24.147700）');
    }
  });
  it('經緯度寫反', () => {
    expect(coordError('24.1477', '120.6844')).toBe('經度和緯度好像寫反了（臺灣的經度約 120、緯度約 24）');
  });
  it('不在臺灣（東京）', () => {
    expect(coordError('139.69', '35.68')).toBe(
      '座標不在臺灣：經度要在 118–122.5、緯度在 21.5–26.5 之間（或填 TWD97 二度分帶的 X、Y 公尺座標）',
    );
  });
  it('TWD97 二度分帶（公尺）→ 原樣送給伺服器換算（EPSG:3826），不四捨五入', () => {
    expect(coords('217000.55', '2672000.25')).toEqual({
      ok: true,
      rowNo: 2,
      name: '第二市場',
      coordKind: 'twd97',
      point: null,
      coarse: false,
      estimated: false,
      accuracyM: null,
      mobilePhone: false,
      payload: { row_no: 2, raw: { name: '第二市場' }, source_crs: 3826, raw_x: 217000.55, raw_y: 2672000.25 },
    });
  });
  it('TWD97 的範圍（邊界算在內）', () => {
    expect(coords('100000', '2400000')).toMatchObject({ ok: true, coordKind: 'twd97' });
    expect(coords('400000', '2850000')).toMatchObject({ ok: true, coordKind: 'twd97' });
    expect(coordError('99999.9', '2672000')).toContain('座標不在臺灣');
    expect(coordError('217000', '2850000.1')).toContain('座標不在臺灣');
  });
  it('TWD97 的 X、Y 寫反', () => {
    expect(coordError('2672000', '217000')).toBe(
      'TWD97 座標的 X、Y 好像寫反了（X 約 15–35 萬填在「經度」欄，Y 約 242–280 萬填在「緯度」欄）',
    );
  });
});

describe('checkVenueRow：一列有好幾個問題', () => {
  it('一次全部列出（照欄位順序）', () => {
    expect(check({ venueKind: '路邊攤', websiteUrl: 'http://x.tw' }, 9)).toEqual({
      ok: false,
      rowNo: 9,
      name: '',
      errors: [
        '缺少名稱',
        '類型「路邊攤」看不懂，可以填：公有市場、民有市場、夜市、商圈、市集場地、宮廟、觀光景點、活動場地、其他',
        '官方網站要以 https:// 開頭、不能有空白或帳號密碼',
        '缺少座標（經度、緯度）',
      ],
    });
  });
  it('格子比標題多（有逗號卻沒有用雙引號包起來）；多出來的是空白格不算', () => {
    const cells = rec(BASE).cells;
    expect(checkVenueRow({ rowNo: 2, cells: [...cells, '多的'] }, templateMap())).toMatchObject({
      ok: false,
      errors: ['這一列的格子比標題多（可能某一格有逗號，卻沒有用雙引號包起來）'],
    });
    expect(checkVenueRow({ rowNo: 2, cells: [...cells, '', ' '] }, templateMap()).ok).toBe(true);
  });
});

describe('估計的位置（估計經度、估計緯度、估計誤差；不在範本裡）', () => {
  const EST_HEADER = [...TEMPLATE, '估計經度', '估計緯度', '估計誤差（公尺）'];
  function estMap(): VenueHeaderMap {
    const r = mapVenueHeader(EST_HEADER);
    if (!r.ok) throw new Error(r.message);
    return r.map;
  }
  /** 範本的欄位＋估計的三欄 */
  function estRec(values: Values, rowNo = 2): CsvRecord {
    return { rowNo, cells: [...FIELDS.map((f) => values[f] ?? ''), values.estLng ?? '', values.estLat ?? '', values.estError ?? ''] };
  }
  const estCheck = (values: Values) => checkVenueRow(estRec(values), estMap());
  const estErrors = (values: Values) => {
    const r = estCheck(values);
    return r.ok ? [] : r.errors;
  };
  const EST: Values = { name: '西屯市集', estLng: '120.6436', estLat: '24.1782' };

  it('範本不變（估計的欄位只在欄位說明裡列出來）', () => {
    expect(VENUE_IMPORT_TEMPLATE_HEADER).not.toContain('估計');
    expect(VENUE_ESTIMATE_COLUMNS.map((c) => c.label)).toEqual(['估計經度', '估計緯度', '估計誤差（公尺）']);
    expect(VENUE_ESTIMATE_COLUMNS.every((c) => !c.required && c.hint)).toBe(true);
  });

  it('標題：範本加三欄都對到；只有估計的兩欄（沒有經度、緯度欄）也可以', () => {
    const map = estMap();
    expect(map.index).toMatchObject({ lng: 6, lat: 7, estLng: 11, estLat: 12, estError: 13 });
    expect(map.ignored).toEqual([]);
    expect(mapVenueHeader(['名稱', '估計經度', '估計緯度'])).toEqual({
      ok: true,
      map: { index: { name: 0, estLng: 1, estLat: 2 }, ignored: [], width: 3 },
    });
    // 其他寫法：英文欄名、「估計誤差」不寫單位
    expect(mapVenueHeader(['name', 'estimated_longitude', 'estimated_lat', '估計誤差'])).toMatchObject({
      ok: true,
      map: { index: { estLng: 1, estLat: 2, estError: 3 } },
    });
    expect(mapVenueHeader(['名稱', 'estimated_lng', 'estimated_latitude', 'location_accuracy_m'])).toMatchObject({
      ok: true,
      map: { index: { estLng: 1, estLat: 2, estError: 3 } },
    });
  });

  it('標題：估計的兩欄只有一欄、只有誤差欄 → 說要補哪一欄', () => {
    expect(headerMessage(['名稱', '估計經度'])).toBe('有「估計經度」欄但找不到「估計緯度」欄。');
    expect(headerMessage(['名稱', '估計緯度'])).toBe('有「估計緯度」欄但找不到「估計經度」欄。');
    expect(headerMessage(['名稱', '經度', '緯度', '估計緯度'])).toBe('有「估計緯度」欄但找不到「估計經度」欄。');
    expect(headerMessage(['名稱', '估計誤差（公尺）'])).toContain('找不到座標欄');
    // 有估計的兩欄時，經度、緯度欄還是要成對
    expect(headerMessage(['名稱', '經度', '估計經度', '估計緯度'])).toBe(
      '有「經度」欄但找不到「緯度」欄（TWD97 座標用「X」「Y」）。',
    );
  });

  it('只填估計的經緯度：可以匯入，送 location_estimated 與誤差；小數不到 4 位不另外提醒', () => {
    expect(estCheck({ ...EST, estLng: '120.644', estLat: '24.178', estError: '300' })).toEqual({
      ok: true,
      rowNo: 2,
      name: '西屯市集',
      coordKind: 'wgs84',
      point: { lng: 120.644, lat: 24.178 },
      coarse: false,
      estimated: true,
      accuracyM: 300,
      mobilePhone: false,
      payload: {
        row_no: 2,
        raw: { name: '西屯市集', lng: 120.644, lat: 24.178, location_estimated: true, location_accuracy_m: 300 },
      },
    });
  });

  it('沒填誤差：不送 location_accuracy_m', () => {
    const r = estCheck(EST);
    expect(r.ok && r.payload.raw).toEqual({ name: '西屯市集', lng: 120.6436, lat: 24.1782, location_estimated: true });
    expect(r.ok && r.accuracyM).toBeNull();
  });

  it('估計的位置也可以是 TWD97：原樣送給伺服器換算', () => {
    const r = estCheck({ name: '西屯市集', estLng: '214000', estLat: '2672000', estError: '1,200' });
    expect(r.ok && r.payload).toEqual({
      row_no: 2,
      raw: { name: '西屯市集', location_estimated: true, location_accuracy_m: 1200 },
      source_crs: 3826,
      raw_x: 214000,
      raw_y: 2672000,
    });
  });

  it('確切的經緯度照舊：不是估計的、不送 location_estimated（估計的兩格只有空白也一樣）', () => {
    const r = estCheck({ ...BASE, estLng: '  ', estLat: ' ' });
    expect(r.ok && r.estimated).toBe(false);
    expect(r.ok && r.payload.raw).toEqual({ name: '臺中市第二市場', lng: 120.6844, lat: 24.1477 });
  });

  it('兩組都填 → 只能填一組（不猜要用哪一個）；誤差不再另外說', () => {
    expect(estErrors({ ...BASE, estLng: '120.6436', estLat: '24.1782', estError: '300' })).toEqual([
      VENUE_COORD_MESSAGES.both,
    ]);
    // 兩組各填一格也算兩組都填
    expect(estErrors({ ...BASE, lat: '', estLng: '120.6436' })).toEqual([VENUE_COORD_MESSAGES.both]);
  });

  it('兩組都沒填：有估計的欄時提示也可以填估計的；沒有估計的欄時照舊', () => {
    expect(estErrors({ name: '西屯市集', estError: '300' })).toEqual([VENUE_COORD_MESSAGES.missingWithEstimate]);
    expect(errorsOf({ name: '西屯市集' })).toEqual([VENUE_COORD_MESSAGES.missing]);
  });

  it('估計的座標有問題：訊息照檔案裡的欄名說', () => {
    expect(estErrors({ name: 'A', estLng: '120.6436' })).toEqual(['缺少估計緯度']);
    expect(estErrors({ name: 'A', estLat: '24.1782' })).toEqual(['缺少估計經度']);
    expect(estErrors({ name: 'A', estLng: '東經120', estLat: '24.1782' })).toEqual([
      '估計經度要是數字（例：經度 120.684400、緯度 24.147700）',
    ]);
    expect(estErrors({ name: 'A', estLng: '24.1782', estLat: '120.6436' })).toEqual([
      '估計經度和估計緯度好像寫反了（臺灣的經度約 120、緯度約 24）',
    ]);
    expect(estErrors({ name: 'A', estLng: '2672000', estLat: '214000' })).toEqual([
      'TWD97 座標的 X、Y 好像寫反了（X 約 15–35 萬填在「估計經度」欄，Y 約 242–280 萬填在「估計緯度」欄）',
    ]);
    expect(estErrors({ name: 'A', estLng: '139.69', estLat: '35.68' })).toEqual([
      '估計的座標不在臺灣：經度要在 118–122.5、緯度在 21.5–26.5 之間（或填 TWD97 二度分帶的 X、Y 公尺座標）',
    ]);
  });

  it('估計誤差：0 到 50000 的整數（千分位逗號、全形數字可以）', () => {
    const acc = (estError: string) => {
      const r = estCheck({ ...EST, estError });
      return r.ok ? r.accuracyM : r.errors;
    };
    expect(acc('0')).toBe(0);
    expect(acc(String(ESTIMATE_ERROR_MAX_M))).toBe(50000);
    expect(acc('1,200')).toBe(1200);
    expect(acc('１２００')).toBe(1200);
    expect(acc(' 300 ')).toBe(300);
    for (const bad of ['50001', '-1', '1.5', '300m', '約300', '1,20', '12,0000', '1e3']) {
      expect(acc(bad)).toEqual([VENUE_COORD_MESSAGES.errorRange]);
    }
  });

  it('確切的經緯度又填誤差 → 請清空（誤差只配合估計的位置）；名稱也缺時兩個問題一起列', () => {
    expect(estErrors({ ...BASE, estError: '300' })).toEqual([VENUE_COORD_MESSAGES.errorWithoutEstimate]);
    expect(estErrors({ ...BASE, name: '', estError: '300' })).toEqual(['缺少名稱', VENUE_COORD_MESSAGES.errorWithoutEstimate]);
  });

  it('匯入計畫：估計的列數、預覽寫「估計位置」與誤差、摘要說確認之前不能發佈', () => {
    const r = planVenueImport(EST_HEADER, [
      estRec(BASE, 2),
      estRec({ ...EST, estError: '300' }, 3),
      estRec({ name: '大里市集', estLng: '214000', estLat: '2672000', estError: '1500' }, 4),
      estRec({ name: '兩組都填', lng: '120.6844', lat: '24.1477', estLng: '120.6436', estLat: '24.1782' }, 5),
    ]);
    if (!r.ok) throw new Error(r.message);
    const { plan } = r;
    expect(plan.estimatedRows).toBe(2);
    expect(plan.preview.map((x) => x.detail)).toEqual([
      '其他・24.147700, 120.684400',
      '其他・估計位置 24.178200, 120.643600（誤差約 300 公尺）',
      '其他・估計位置 TWD97 X 214000、Y 2672000（誤差約 1.5 公里）',
      VENUE_COORD_MESSAGES.both,
    ]);
    expect(venuePlanSummary(plan, 2).notes).toContain(
      '2 列的位置是估計的：匯入後標「位置要確認」，要在場地管理頁用「改位置」放到正確的地方（或確認沒錯後按「位置沒錯」）才能發佈。',
    );
    expect([...estimatedImportRowNos(plan)]).toEqual([3, 4]);
    expect(estimatedImportRowNos(null).size).toBe(0);
  });

  it('誤差的寫法：不到 1 公里寫公尺，以上寫公里', () => {
    expect(estimateErrorText(300)).toBe('誤差約 300 公尺');
    expect(estimateErrorText(1500)).toBe('誤差約 1.5 公里');
    expect(estimateErrorText(12000)).toBe('誤差約 12 公里');
  });
});

describe('planVenueImport', () => {
  const header = [...TEMPLATE, '備註'];
  const records: CsvRecord[] = [
    rec({ ...BASE, venueKind: '公有市場' }, 2),
    rec({ name: '忠孝夜市', venueKind: '夜市', lng: '120.69', lat: '24.13' }, 3),
    rec({ name: '舊市場', lng: '217000', lat: '2672000' }, 5),
    rec({ name: '', venueKind: '路邊攤', lng: '120.6844', lat: '24.1477' }, 6),
    rec({ name: '東京', lng: '139.69', lat: '35.68' }, 7),
    rec({ name: '第三市場', lng: '120.6700', lat: '24.1400' }, 8),
  ];

  it('可以匯入的列、擋下的列、計數與預覽', () => {
    const r = planVenueImport(header, records);
    if (!r.ok) throw new Error(r.message);
    const { plan } = r;
    expect(plan.totalRows).toBe(6);
    expect(plan.rows.map((x) => x.row_no)).toEqual([2, 3, 5, 8]);
    expect(plan.issues).toEqual([
      {
        rowNo: 6,
        name: '',
        message: '缺少名稱；類型「路邊攤」看不懂，可以填：公有市場、民有市場、夜市、商圈、市集場地、宮廟、觀光景點、活動場地、其他',
      },
      {
        rowNo: 7,
        name: '東京',
        message: '座標不在臺灣：經度要在 118–122.5、緯度在 21.5–26.5 之間（或填 TWD97 二度分帶的 X、Y 公尺座標）',
      },
    ]);
    expect(plan.coarseRows).toBe(1);
    expect(plan.wgs84Rows).toBe(3);
    expect(plan.twd97Rows).toBe(1);
    expect(plan.ignoredColumns).toEqual(['備註']);
    expect(plan.preview).toEqual([
      { rowNo: 2, name: '臺中市第二市場', ok: true, detail: '公有市場・24.147700, 120.684400', point: { lng: 120.6844, lat: 24.1477 } },
      { rowNo: 3, name: '忠孝夜市', ok: true, detail: '夜市・24.130000, 120.690000（座標不夠精確）', point: { lng: 120.69, lat: 24.13 } },
      { rowNo: 5, name: '舊市場', ok: true, detail: '其他・TWD97 X 217000、Y 2672000', point: null },
      { rowNo: 6, name: '', ok: false, detail: plan.issues[0].message, point: null },
      { rowNo: 7, name: '東京', ok: false, detail: plan.issues[1].message, point: null },
      { rowNo: 8, name: '第三市場', ok: true, detail: '其他・24.140000, 120.670000', point: { lng: 120.67, lat: 24.14 } },
    ]);
  });
  it(`預覽只放前 ${IMPORT_PREVIEW_ROWS} 列，全部的列都會檢查`, () => {
    const many = Array.from({ length: 25 }, (_, i) => rec({ ...BASE, name: `市場${i + 1}` }, i + 2));
    const r = planVenueImport(TEMPLATE, many);
    expect(r.ok && r.plan.preview).toHaveLength(IMPORT_PREVIEW_ROWS);
    expect(r.ok && r.plan.rows).toHaveLength(25);
  });
  it('標題對不上 → 不檢查資料列，直接說要補哪一欄', () => {
    expect(planVenueImport(['地址', '經度', '緯度'], records)).toEqual({
      ok: false,
      message: headerMessage(['地址', '經度', '緯度']),
    });
  });
});

describe('chunkRows：每 200 列一批', () => {
  const rows = Array.from({ length: 450 }, (_, i) => i + 2);
  it('450 列 → 200、200、50，順序不變', () => {
    const chunks = chunkRows(rows);
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 50]);
    expect(chunks.flat()).toEqual(rows);
  });
  it('剛好 200、201、0 列', () => {
    expect(chunkRows(rows.slice(0, 200)).map((c) => c.length)).toEqual([200]);
    expect(chunkRows(rows.slice(0, 201)).map((c) => c.length)).toEqual([200, 1]);
    expect(chunkRows([])).toEqual([]);
  });
  it('大小不是正數時當 1（不會切出空的批次）', () => {
    for (const size of [0, -5, Number.NaN, 0.5]) expect(chunkRows([1, 2, 3], size)).toEqual([[1], [2], [3]]);
    expect(chunkRows([1, 2, 3, 4, 5], 2.7)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe('prepareVenueImport：CSV 文字 → 匯入計畫', () => {
  it('正常的檔案', () => {
    const r = prepareVenueImport('名稱,經度,緯度\r\n第二市場,120.684400,24.147700\r\n\r\n忠孝夜市,120.6896,24.1325\r\n');
    if (!r.ok) throw new Error(r.message);
    expect(r.plan.totalRows).toBe(2);
    expect(r.plan.rows.map((x) => x.row_no)).toEqual([2, 4]);
  });
  it('整個檔案的問題用白話說明（解析、列數上限、欄位對不上）', () => {
    expect(prepareVenueImport('名稱,經度,緯度\n"第二市場,120,24\n')).toEqual({
      ok: false,
      message: '第 2 列有一個雙引號（"）沒有成對，後面的內容都讀不出來。請檢查那一格，或重新從 Excel 另存一次。',
    });
    const many = ['名稱,經度,緯度', ...Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `市場${i},120.6844,24.1477`)];
    expect(prepareVenueImport(many.join('\n'))).toEqual({
      ok: false,
      message: '一次最多匯入 1,000 列，這個檔案有 1,001 列。請把資料分成幾個檔案。',
    });
    expect(prepareVenueImport('名稱,地址\n第二市場,三民路\n')).toMatchObject({ ok: false });
    expect(prepareVenueImport('名稱,經度,緯度\n')).toEqual({ ok: false, message: '檔案沒有資料（只有標題列）。' });
  });
});

describe('importMapPoints：預覽地圖的點', () => {
  it('只畫可以匯入的經緯度列（TWD97 要等伺服器換算），照列號', () => {
    const r = planVenueImport(TEMPLATE, [
      rec({ name: '第二市場', lng: '120.6844', lat: '24.1477' }, 2),
      rec({ name: '舊市場', lng: '217000', lat: '2672000' }, 3),
      rec({ name: '', lng: '120.6844', lat: '24.1477' }, 4),
      rec({ name: '忠孝夜市', lng: '120.6896', lat: '24.1325' }, 5),
    ]);
    if (!r.ok) throw new Error(r.message);
    expect(importMapPoints(r.plan)).toEqual([
      { rowNo: 2, name: '第二市場', lng: 120.6844, lat: 24.1477 },
      { rowNo: 5, name: '忠孝夜市', lng: 120.6896, lat: 24.1325 },
    ]);
  });
  it(`最多 ${IMPORT_MAP_MAX_POINTS} 個點`, () => {
    const many = Array.from({ length: 200 }, (_, i) => rec({ ...BASE, name: `市場${i}` }, i + 2));
    const r = planVenueImport(TEMPLATE, many);
    if (!r.ok) throw new Error(r.message);
    expect(importMapPoints(r.plan)).toHaveLength(IMPORT_MAP_MAX_POINTS);
    expect(importMapPoints(r.plan, 3).map((p) => p.rowNo)).toEqual([2, 3, 4]);
  });
});

describe('venuePlanSummary：預覽的摘要', () => {
  const plan = (header: string[], rows: Values[]) => {
    const r = planVenueImport(header, rows.map((v, i) => rec(v, i + 2)));
    if (!r.ok) throw new Error(r.message);
    return r.plan;
  };
  it('全部可以匯入：沒有要注意的事', () => {
    const p = plan(TEMPLATE, [BASE, { ...BASE, name: '忠孝夜市' }]);
    expect(venuePlanSummary(p, 2)).toEqual({ headline: '共 2 列：可以匯入 2 列', notes: [], canImport: true });
  });
  it('有問題的列、座標不夠精確、TWD97、地圖只畫一部分', () => {
    const p = plan(TEMPLATE, [
      BASE,
      { ...BASE, name: '' },
      { ...BASE, name: '粗略市場', lng: '120.684', lat: '24.148' },
      { ...BASE, name: '舊市場', lng: '217000', lat: '2672000' },
    ]);
    expect(venuePlanSummary(p, 1)).toEqual({
      headline: '共 4 列：可以匯入 3 列、有問題 1 列（不會匯入）',
      notes: [
        '1 列的座標小數不到 4 位（誤差可能超過 10 公尺），匯入後記得在場地管理頁確認位置。',
        '1 列是 TWD97 座標，匯入時才換算成經緯度，地圖上先畫不出來。',
        '地圖只畫前 1 個場地。',
      ],
      canImport: true,
    });
  });
  it('不會匯入的欄位；一列都不能匯入', () => {
    const p = plan([...TEMPLATE, '攤位數', '備註'], [{ ...BASE, name: '' }]);
    expect(venuePlanSummary(p, 0)).toEqual({
      headline: '共 1 列，沒有可以匯入的列（原因列在下面）',
      notes: ['這些欄位不會匯入：攤位數、備註。'],
      canImport: false,
    });
  });
  it('電話是手機號碼的列數：提醒要是單位公開的電話（不擋）', () => {
    const p = plan(TEMPLATE, [
      { ...BASE, contactPhone: '0912345678' },
      { ...BASE, name: '忠孝夜市', contactPhone: '0987-654-321' },
      { ...BASE, name: '第三市場', contactPhone: '04-2222-3333' },
    ]);
    expect(p.mobileRows).toBe(2);
    expect(venuePlanSummary(p, 3)).toEqual({
      headline: '共 3 列：可以匯入 3 列',
      notes: ['2 列的電話是手機號碼：請確認是管理或主辦單位公開的電話（不能放個人攤商的電話）。'],
      canImport: true,
    });
    // 與管理表單的提醒說的是同一件事
    expect(CONTACT_PHONE_MOBILE_WARNING).toContain('不能放個人攤商的電話');
  });
});

describe('importRowNames：匯入結果的列號 → 名稱', () => {
  it('只有上傳的列（擋下的列名稱在 issues 裡）；沒有檔案 → 空的', () => {
    const r = planVenueImport(TEMPLATE, [rec(BASE, 2), rec({ ...BASE, name: '' }, 3), rec({ ...BASE, name: '忠孝夜市' }, 5)]);
    if (!r.ok) throw new Error(r.message);
    expect([...importRowNames(r.plan)]).toEqual([
      [2, '臺中市第二市場'],
      [5, '忠孝夜市'],
    ]);
    expect(importRowNames(null).size).toBe(0);
  });
});
