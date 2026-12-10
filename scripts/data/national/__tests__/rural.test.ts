/**
 * 沒有路名的鄉下地址（「北門里北門287號」）與「號之」門牌（「97號之1」）的門牌比對。
 *
 * 測試資料照臺南市門牌檔的實際寫法縮小：鄉下門牌的街路段空白、聚落名在「地區」欄、里在「村里」欄；
 * 里名有合併前的舊名（將富里→將軍里、西華里→西甲里）；同一個里的兩個聚落都有 43號；
 * 仁和路 93號和 93號之4 相距 378 公尺（之號不一定在主號旁邊）。
 */
import { describe, expect, it } from '@jest/globals';

import {
  type AddressParts,
  addressCandidates,
  baseNumber,
  createDoorplateMatcher,
  doorplateKey,
  doorplateKeys,
  doorplateNumber,
  numberLabel,
  parseAddress,
  ruralAddressParts,
  splitRuralAddress,
} from '../../taichung/drafts';
import { DOORPLATE_COLUMNS } from '../counties';
import {
  type NationalVenue,
  countyContext,
  createAddressSplitter,
  doorplateFormat,
  locateNational,
  nationalDoorplateTargets,
} from '../national';

const TAINAN = countyContext('67000');
const HSINCHU = countyContext('10018');
const columns = DOORPLATE_COLUMNS['67000'];
if (!columns) throw new Error('臺南市的門牌欄位設定不見了');
const FORMAT = doorplateFormat(TAINAN, columns);
const HEADER = '縣市別代碼,地址-行政區域代碼,村里,鄰,街路段,地區,巷,弄,號,橫座標[E 坐標],縱座標[N 坐標]';

/** 一列臺南市門牌（號碼用全形，和門牌檔一樣）；x、y 是 TWD97 公尺 */
const plate = (code: string, village: string, street: string, area: string, number: string, x: number, y: number) =>
  ['67000', code, village, '1', street, area, '', '', number, String(x), String(y)].join(',');

function venue(name: string, district: string, address: string): NationalVenue {
  return {
    id: 'N001',
    name,
    aliases: [],
    district,
    addresses: [address],
    legal: '公有市場',
    kind: '公有市場',
    sessions: [],
    coords: null,
    phone: null,
    dataset: '53576',
    source: { kind: 'gov_open_data', title: '臺南市公有零售市場名冊', publisher: '臺南市政府經濟發展局', url: 'https://data.gov.tw/dataset/53576' },
    sessionDataset: null,
    sessionSource: null,
    datasets: ['53576'],
  };
}

function scanFor(venues: readonly NationalVenue[], rows: readonly string[]) {
  const m = createDoorplateMatcher(nationalDoorplateTargets(venues, TAINAN), FORMAT);
  for (const l of [HEADER, ...rows]) m.consume(l);
  return m.result();
}

const keysOf = (list: readonly AddressParts[]) => list.map((p) => doorplateKey(p));

describe('號碼：「97號之1」和「97之1號」是兩個門牌', () => {
  it('門牌檔：號之留著；樓層不要；「號之」在國字數字換掉之前看', () => {
    expect(doorplateNumber('９７號之１')).toBe('97號之1');
    expect(doorplateNumber('９７之１號')).toBe('97之1');
    expect(doorplateNumber('８號之１０三樓')).toBe('8號之10');
    expect(doorplateNumber('２０號四樓之３')).toBe('20');
    expect(doorplateNumber('５１號十樓之１')).toBe('51');
  });

  it('地址：號之留著；一次寫好幾個號碼、號之後面接樓層（分不出之幾）的退回主號', () => {
    expect(parseAddress('臺南市東區仁和路93號之4', null, TAINAN.region)?.number).toBe('93號之4');
    expect(parseAddress('臺南市東區仁和路93之4號', null, TAINAN.region)?.number).toBe('93之4');
    expect(parseAddress('臺南市東區仁和路93、95號之1', null, TAINAN.region)?.number).toBe('93');
    expect(parseAddress('臺南市東區仁和路93號之1三樓', null, TAINAN.region)?.number).toBe('93');
  });

  it('主號、顯示用的號碼', () => {
    expect(baseNumber('97號之1')).toBe('97');
    expect(baseNumber('2之3之2')).toBe('2');
    expect(numberLabel('97號之1')).toBe('97號之1');
    expect(numberLabel('50之2')).toBe('50之2號');
  });

  it('仁和路 93號之4 用 93號之4 的門牌（離 93號 378 公尺），不是先讀到的 93號', () => {
    const v = venue('仁和夜市', '東區', '臺南市東區仁和路93號之4至文化二街和仁和路交叉口');
    const scan = scanFor(
      [v],
      [
        plate('6703200', '仁和里', '仁和路', '', '９３號', 171678.86, 2541413.9),
        plate('6703200', '仁和里', '仁和路', '', '９３號之４', 171301.48, 2541435.01),
        plate('6703200', '仁和里', '仁和路', '', '９３之１號', 171690.0, 2541420.0),
      ],
    );
    const hit = locateNational(v, scan, TAINAN);
    expect(hit?.method).toBe('doorplate_exact');
    const atSub = scan.exact.get(doorplateKey({ ...parseAddress('仁和路93號之4', '東區', TAINAN.region)! }) ?? '');
    expect(atSub).toMatchObject({ count: 1 });
    expect(hit?.lng).toBeCloseTo(atSub?.lng ?? 0, 9);
  });
});

describe('鄉下地址 → 比對用的候選（排在前面的先用）', () => {
  it('里＋地區、只有地區、整段當地區', () => {
    expect(keysOf(ruralAddressParts('臺南市北門區北門里北門287號', null, TAINAN.region))).toEqual([
      '北門區|里:北門里|北門|||287',
      '北門區||北門|||287',
      '北門區||北門里北門|||287',
    ]);
  });

  it('沒寫地區：整段、只有里、里名當地區（排最後）', () => {
    expect(keysOf(ruralAddressParts('臺南市安定區安定里131號', null, TAINAN.region))).toEqual([
      '安定區||安定里|||131',
      '安定區|里:安定里||||131',
      '安定區||安定|||131',
    ]);
  });

  it('里名有「村」：長的里名先試（新村里＋新村，不是新村＋里新村）', () => {
    expect(keysOf(ruralAddressParts('新村里新村5號', '安定區', TAINAN.region))[0]).toBe('安定區|里:新村里|新村|||5');
  });

  it('減號、「號之」、鄰、國字數字；巷', () => {
    expect(ruralAddressParts('臺南市新營區太北里45-2號', null, TAINAN.region)[0]?.number).toBe('45之2');
    expect(ruralAddressParts('臺南市大內區大內里內庄1號之49', null, TAINAN.region)[0]).toMatchObject({ village: '大內里', area: '內庄', number: '1號之49' });
    expect(ruralAddressParts('臺南市北門區北門里五鄰北門二八七號', null, TAINAN.region)[0]).toMatchObject({ area: '北門', number: '287' });
    expect(ruralAddressParts('臺南市北門區北門里北門5巷3號', null, TAINAN.region)[0]).toMatchObject({ area: '北門', lane: '5', number: '3' });
  });

  it('有路名、沒有號碼、不知道是哪一區：不是鄉下地址', () => {
    expect(ruralAddressParts('臺南市東區仁和路93號', null, TAINAN.region)).toEqual([]);
    expect(ruralAddressParts('臺南市北門區北門里', null, TAINAN.region)).toEqual([]);
    expect(ruralAddressParts('北門里北門287號', null, TAINAN.region)).toEqual([]);
    expect(splitRuralAddress('古賢1號', HSINCHU.region)).toEqual({ district: null, prefix: '古賢', lane: '', alley: '', number: '1' });
  });

  it('地名是有名字的巷（南投縣名間鄉「市場巷20-2號」）；數字後面的「巷」才是巷號', () => {
    const NANTOU = countyContext('10008');
    expect(splitRuralAddress('南投縣名間鄉市場巷20-2號', NANTOU.region)).toEqual({
      district: '名間鄉',
      prefix: '市場巷',
      lane: '',
      alley: '',
      number: '20之2',
    });
    expect(keysOf(ruralAddressParts('南投縣名間鄉市場巷20-2號', null, NANTOU.region))).toEqual(['名間鄉||市場巷|||20之2']);
    // 門牌檔的寫法（街路段空白、地區「市場巷」、村里「南雅村」）記在「只有地區」的鍵下，對得上
    expect(
      doorplateKeys({ district: '名間鄉', street: '', area: '市場巷', lane: '', alley: '', number: '20之2' }, '南雅村'),
    ).toContain('名間鄉||市場巷|||20之2');
    expect(splitRuralAddress('北門里北門5巷3號', TAINAN.region)).toMatchObject({ prefix: '北門里北門', lane: '5', number: '3' });
    expect(splitRuralAddress('市場巷5巷3號', TAINAN.region)).toMatchObject({ prefix: '市場巷', lane: '5', number: '3' });
  });

  it('addressCandidates：有路名的一組；鄉下的好幾組；只有路段的沒有', () => {
    expect(addressCandidates('臺南市東區仁和路93號', null, TAINAN.region)).toHaveLength(1);
    expect(addressCandidates('臺南市北門區北門里北門287號', null, TAINAN.region)).toHaveLength(3);
    expect(addressCandidates('臺南市東區仁和路', null, TAINAN.region)).toEqual([]);
  });
});

describe('門牌檔的鄉下門牌記在哪些鍵下', () => {
  const rural: AddressParts = { district: '北門區', street: '', area: '北門', lane: '', alley: '', number: '287' };
  it('有村里：里＋地區、只有地區、只有里；沒有村里：只有地區；有路名：一個', () => {
    expect(doorplateKeys(rural, '北門里')).toEqual(['北門區|里:北門里|北門|||287', '北門區||北門|||287', '北門區|里:北門里||||287']);
    expect(doorplateKeys(rural, '')).toEqual(['北門區||北門|||287']);
    expect(doorplateKeys({ ...rural, street: '仁和路', area: '' }, '仁和里')).toEqual(['北門區|仁和路||||287']);
    expect(doorplateKeys({ ...rural, number: '1號之49' }, '北門里', true)).toContain('北門區||北門|||1');
  });
});

describe('鄉下地址的門牌比對（臺南市門牌檔）', () => {
  const ROWS = [
    plate('6701700', '北門里', '', '北門', '２８７號', 162000, 2574000),
    // 將富里併進將軍里：地址寫舊里名，用「只有地區」對到
    plate('6701600', '將軍里', '', '將富', '５２之３號', 165000, 2569000),
    // 西華里併進西甲里，地址又沒寫地區：里名當地區
    plate('6701600', '西甲里', '', '西華', '２３號', 167000, 2568000),
    // 菁寮里的菁寮、後廍都有 43號（相距約 450 公尺）
    plate('6700500', '菁寮里', '', '菁寮', '４３號', 180000, 2580000),
    plate('6700500', '菁寮里', '', '後廍', '４３號', 180450, 2580000),
    // 安定里只有一個聚落有 131號：只看里就對得到
    plate('6702100', '安定里', '', '安定', '１３１號', 170000, 2558000),
    plate('6702100', '安定里', '', '安定', '１３１號', 170000, 2558000),
    // 太北里 45號（主號）＋45號之3（30 公尺）：45-2 號沒有，退一步用主號
    plate('6700100', '太北里', '', '太子宮', '４５號', 175000, 2577000),
    plate('6700100', '太北里', '', '太子宮', '４５號之３', 175030, 2577000),
  ];

  it('里＋地區完全相同的直接用；里是舊名的用地區；地址沒寫地區的用里', () => {
    const north = venue('北門公有零售市場', '北門區', '北門里北門287號');
    const fu = venue('將軍公有零售市場', '將軍區', '將富里將富52-3號');
    const an = venue('保安宮民有市場', '安定區', '臺南市安定區安定里131號');
    const scan = scanFor([north, fu, an], ROWS);
    expect(locateNational(north, scan, TAINAN)).toMatchObject({ method: 'doorplate_exact', district: '北門區' });
    expect(locateNational(fu, scan, TAINAN)).toMatchObject({ method: 'doorplate_exact', district: '將軍區' });
    expect(locateNational(an, scan, TAINAN)).toMatchObject({ method: 'doorplate_exact', district: '安定區' });
  });

  it('里已經合併、地址又沒寫地區：里名當地區（西華里23號＝西甲里的西華23號）', () => {
    const west = venue('漚汪公有零售市場', '將軍區', '西華里23號');
    expect(locateNational(west, scanFor([west], ROWS), TAINAN)).toMatchObject({ method: 'doorplate_exact' });
  });

  it('同一個里兩個聚落都有這一號：不當成確切位置，也不往下用「里名當地區」去猜菁寮', () => {
    const v = venue('菁寮公有零售市場', '後壁區', '菁寮里43號');
    const scan = scanFor([v], ROWS);
    expect(scan.exact.get('後壁區|里:菁寮里||||43')).toMatchObject({ count: 2 });
    expect(scan.exact.get('後壁區||菁寮|||43')).toMatchObject({ count: 1 });
    expect(locateNational(v, scan, TAINAN)).toBeNull();
  });

  it('之號沒有門牌：主號的門牌都在 100 公尺內才用；分散太廣就不用', () => {
    const v = venue('太子宮黃昏市場', '新營區', '臺南市新營區太北里45-2號');
    expect(locateNational(v, scanFor([v], ROWS), TAINAN)).toMatchObject({ method: 'doorplate_base' });
    const far = [...ROWS, plate('6700100', '太北里', '', '太子宮', '４５號之９', 175400, 2577000)];
    expect(locateNational(v, scanFor([v], far), TAINAN)).toBeNull();
  });

  it('鄉下門牌不再算「略過」；街路段和地區都空白的才略過', () => {
    const v = venue('北門公有零售市場', '北門區', '北門里北門287號');
    const scan = scanFor([v], [...ROWS, plate('6700500', '上茄苳里', '', '', '１４６號之４２', 181000, 2581000)]);
    expect(scan.rows).toBe(ROWS.length + 1);
    expect(scan.skipped).toBe(1);
  });
});

describe('一欄地址的門牌檔（新竹市）：沒有路名的地名放進地區欄', () => {
  it('「古賢1號」拆成地區＋號，和臺南分欄的門牌檔一樣比對', () => {
    const split = createAddressSplitter('地址', HSINCHU.region);
    expect(split('省市縣市代碼,鄉鎮市區代碼,村里,鄰,地址,橫座標,縱座標')).toBe(
      '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街路段,地區,巷,弄,號,橫座標,縱座標',
    );
    expect(split('10018,1001802,古賢里,1,古賢１號,247000,2744000')).toBe('10018,1001802,古賢里,1,,古賢,,,1號,247000,2744000');
    expect(split('10018,1001801,光明里,3,光明新村2號,249000,2742000')).toBe('10018,1001801,光明里,3,,光明新村,,,2號,249000,2742000');
    expect(split('10018,1001801,某里,3,中華路四段２２６巷１２號之１,249000,2742000')).toBe(
      '10018,1001801,某里,3,中華路4段,,226巷,,12號之1,249000,2742000',
    );
  });
});
