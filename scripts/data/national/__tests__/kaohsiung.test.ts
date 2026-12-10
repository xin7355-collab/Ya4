/**
 * 高雄市（kaohsiung.ts）的讀法：公有零售市場（47007）、民有零售市場（177856）、攤集場名冊（47005）與經濟部夜市清單
 * （95760，只補資料）的合併。測試資料照市府清冊實際的寫法縮小（電話用假的市話；「前???金」是原檔字壞掉的樣子）。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { COUNTY_DATASETS } from '../counties';
import { datasetRecords, staleOverrides } from '../datasets';
import {
  KAOHSIUNG_ADDRESS_NOTES,
  KAOHSIUNG_DATASETS,
  KAOHSIUNG_NIGHT_MARKET_MATCH,
  KAOHSIUNG_PUBLIC_MARKETS,
  kaohsiungPhone,
  kaohsiungPrivateName,
  kaohsiungPublicName,
  kaohsiungStallZone,
} from '../kaohsiung';
import { type NationalVenue, countyContext, mergeCandidates, parseDistrictBoundaries } from '../national';

const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const KAOHSIUNG = countyContext('64000');
const rc = { ctx: KAOHSIUNG, boundaries: parseDistrictBoundaries(SEED, '64000') };

/** 47007：名稱只寫地名；電話 7 碼、兩支；田寮市場的地址後面有說明；最後一列是別的縣市的區碼 */
const PUBLIC_CSV = `Seq,行政區域代碼,市場名稱,市場地址,電話
1,64000040,楠梓,高雄市楠梓區楠梓路116號,351-0001
2,64000030,哈囉,高雄市左營區左營下路262號,588-0002 583-0003
12,64000100,旗后觀光市場,高雄市旗津區旗津三路1050號,571-0004
15,64000070,前???金,高雄市前金區大同二路28巷5之2號,271-0005
38,64000220,田寮市場,高雄市田寮區崗北路24-1號(沒住址/旁邊住家→為接水電),無
99,63000010,測試,臺北市松山區某路1號,02-2700-0006
`;

/** 177856：兩個區各有一個建興市場；「亞洲高雄城」照原名；「小港第一」要補名稱 */
const PRIVATE_CSV = `行政區域代碼,市場名稱,市場地址,電話
64000050,建興市場,高雄市三民區建德路161號,380-0007
64000160,建興市場,高雄市大社區三民路321巷18號,384-0008
64000040,亞洲高雄城,高雄市楠梓區樂群路179巷14號之1,363-0009
64000110,小港第一,高雄市小港區小港路232號,802-0010
`;

/** 47005：多數是一段路；名稱沒有市場字的兩筆；名稱帶場次的夜市；後面幾列的地址沒寫縣市 */
const STALL_CSV = `Seq,序號,行政區域代碼,市集名稱,地址
1,1,64000060,六合二路攤販臨時集中場,高雄市新興區六合二路（中山一路至自立二路）
9,9,64000080,興中一路攤販臨時集中場,高雄市苓雅區興中一路（文橫二路、興中一路）
30,30,64000050,十全保安宮攤販臨時集中場,高雄市三民區十全一路(道路外)
31,31,64000050,三民街攤販臨時集中場,高雄市三民區三民街（中華三路至自強一路）
55,55,64000160,觀音山,大社區翠屏路112巷翠湖餐廳至觀音山路口處
64,64,64000090,德昌夜市(週二場),前鎮區德昌路上自衙和三街至德昌街3巷路段
69,69,64000120,五甲國宅,鳳山區凱旋路280號、294號
`;

/** 95760 高雄的列：名稱只寫路名、廟名；興達港在這份測試資料的名冊裡沒有（只補資料，不新增） */
const NIGHT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<table><row><Col1 name='序號'>47</Col1><Col2 name='縣市'>高雄市</Col2><Col3 name='鄉鎮市區'>新興區</Col3><Col4 name='夜市名稱'>六合二路</Col4><Col5 name='地址'>新興區中山一路至自立路</Col5><Col6 name='營業時間'>1700-0200</Col6></row><row><Col1 name='序號'>50</Col1><Col2 name='縣市'>高雄市</Col2><Col3 name='鄉鎮市區'>苓雅區</Col3><Col4 name='夜市名稱'>興中路</Col4><Col5 name='地址'>苓雅區興中一路(文橫二路)</Col5><Col6 name='營業時間'>1700-0200</Col6></row><row><Col1 name='序號'>55</Col1><Col2 name='縣市'>高雄市</Col2><Col3 name='鄉鎮市區'>三民區</Col3><Col4 name='夜市名稱'>保安宮</Col4><Col5 name='地址'>三民區十全一路(保安宮前廣場)</Col5><Col6 name='營業時間'>1400-2400</Col6></row><row><Col1 name='序號'>56</Col1><Col2 name='縣市'>高雄市</Col2><Col3 name='鄉鎮市區'>三民區</Col3><Col4 name='夜市名稱'>三民街</Col4><Col5 name='地址'>三民區中華三路至自強一路</Col5><Col6 name='營業時間'>1100-2400</Col6></row><row><Col1 name='序號'>61</Col1><Col2 name='縣市'>高雄市</Col2><Col3 name='鄉鎮市區'>茄萣區</Col3><Col4 name='夜市名稱'>興達港</Col4><Col5 name='地址'>茄萣區興達港大發路上</Col5><Col6 name='營業時間'>1000-2000</Col6></row></table>
`;

const FILES: Readonly<Record<string, string>> = {
  '47007.csv': PUBLIC_CSV,
  '177856.csv': PRIVATE_CSV,
  '47005.csv': STALL_CSV,
  '95760.xml': NIGHT_XML,
};

/** 照 counties.ts 的順序讀四份、合併（files 可以換掉某一份） */
function readKaohsiung(files: Readonly<Record<string, string>> = FILES) {
  const defs = COUNTY_DATASETS['64000'] ?? [];
  const reads = defs.map((d) => d.read(datasetRecords(d.file, files[d.file] ?? ''), rc));
  const candidates = reads.flatMap((r) => r.candidates);
  return {
    defs,
    candidates,
    skipped: reads.flatMap((r) => r.skipped),
    notes: reads.flatMap((r) => r.notes),
    merged: mergeCandidates(candidates, defs.map((d) => d.id), KAOHSIUNG),
  };
}

const byName = (venues: readonly NationalVenue[], name: string, district?: string) => {
  const v = venues.find((x) => x.name === name && (!district || x.district === district));
  if (!v) throw new Error(`測試資料少了「${name}」`);
  return v;
};

describe('高雄市：資料集與名稱', () => {
  it('優先順序：公有零售市場＞民有零售市場＞攤集場名冊＞經濟部夜市清單（只補資料）；經濟部 59855 不用', () => {
    expect(COUNTY_DATASETS['64000']).toBe(KAOHSIUNG_DATASETS);
    expect(KAOHSIUNG_DATASETS.map((d) => d.id)).toEqual(['47007', '177856', '47005', '95760']);
    expect(KAOHSIUNG_DATASETS.slice(0, 3).map((d) => d.source.publisher)).toEqual(['高雄市政府經濟發展局', '高雄市政府經濟發展局', '高雄市政府經濟發展局']);
  });

  it('公有零售市場：只寫地名的補「公有零售市場」（「楠梓市場」當別名）；已經是市場的照原名；字壞掉的「前???金」改成前金，錯字不當別名', () => {
    expect(kaohsiungPublicName('楠梓')).toEqual({ name: '楠梓公有零售市場', aliases: ['楠梓市場'] });
    expect(kaohsiungPublicName('鼓山第一')).toEqual({ name: '鼓山第一公有零售市場', aliases: ['鼓山第一市場'] });
    expect(kaohsiungPublicName('旗后觀光市場')).toEqual({ name: '旗后觀光市場', aliases: [] });
    expect(kaohsiungPublicName('前???金')).toEqual({ name: '前金公有零售市場', aliases: ['前金市場'] });
  });

  it('民有零售市場：只有對照表裡的補名稱（「小港第一」）；「亞洲高雄城」「建興市場」照原名', () => {
    expect(kaohsiungPrivateName('小港第一')).toEqual({ name: '小港第一民有零售市場', aliases: ['小港第一市場'] });
    expect(kaohsiungPrivateName('亞洲高雄城')).toEqual({ name: '亞洲高雄城', aliases: [] });
    expect(kaohsiungPrivateName('建興市場')).toEqual({ name: '建興市場', aliases: [] });
  });

  it('攤集場：名稱沒有攤、市集、夜市、早市、市場的補「攤販臨時集中場」；有夜市的是夜市；「(週二場)」是場次不是別名', () => {
    expect(kaohsiungStallZone('觀音山')).toEqual({ name: '觀音山攤販臨時集中場', aliases: ['觀音山'], kind: '市集場地', schedule: null });
    expect(kaohsiungStallZone('五甲國宅')).toMatchObject({ name: '五甲國宅攤販臨時集中場', aliases: ['五甲國宅'] });
    expect(kaohsiungStallZone('六合二路攤販臨時集中場')).toEqual({ name: '六合二路攤販臨時集中場', aliases: [], kind: '市集場地', schedule: null });
    expect(kaohsiungStallZone('德昌夜市(週二場)')).toEqual({ name: '德昌夜市', aliases: [], kind: '夜市', schedule: '週二場' });
  });

  it('電話：7 碼補區碼 07、寫兩支的取第一支、已經有區碼的照用；「無」、手機、看不懂的不收', () => {
    expect(kaohsiungPhone('351-0001')).toBe('07-351-0001');
    expect(kaohsiungPhone('588-0002 583-0003')).toBe('07-588-0002');
    expect(kaohsiungPhone('3510001')).toBe('07-351-0001');
    expect(kaohsiungPhone('07-3510001')).toBe('07-351-0001');
    expect(kaohsiungPhone('無')).toBeNull();
    expect(kaohsiungPhone('0912-345-678')).toBeNull();
    expect(kaohsiungPhone('')).toBeNull();
  });
});

describe('高雄市：讀清冊、合併', () => {
  it('區照行政區域代碼（47005 後面幾列的地址沒寫縣市也一樣）；別的縣市的區碼不收、寫原因', () => {
    const { candidates, skipped } = readKaohsiung();
    const fromStall = candidates.filter((c) => c.dataset === '47005');
    expect(fromStall.map((c) => [c.name, c.district])).toEqual([
      ['六合二路攤販臨時集中場', '新興區'],
      ['興中一路攤販臨時集中場', '苓雅區'],
      ['十全保安宮攤販臨時集中場', '三民區'],
      ['三民街攤販臨時集中場', '三民區'],
      ['觀音山攤販臨時集中場', '大社區'],
      ['德昌夜市', '前鎮區'],
      ['五甲國宅攤販臨時集中場', '鳳山區'],
    ]);
    for (const c of fromStall) expect(c).toMatchObject({ legal: '攤販集中區', phone: null, sessions: [], coords: null });
    expect(skipped).toEqual([{ dataset: '47007', name: '測試公有零售市場', reason: '行政區域代碼「63000010」不是高雄市的區' }]);
  });

  it('公有、民有零售市場：類型、電話；田寮市場的地址說明拿掉寫備註；前金的錯字寫備註', () => {
    const { candidates, notes } = readKaohsiung();
    expect(
      candidates.filter((c) => c.dataset === '47007').map((c) => [c.name, c.district, c.address, c.phone, c.legal, c.kind]),
    ).toEqual([
      ['楠梓公有零售市場', '楠梓區', '高雄市楠梓區楠梓路116號', '07-351-0001', '公有市場', '公有市場'],
      ['哈囉公有零售市場', '左營區', '高雄市左營區左營下路262號', '07-588-0002', '公有市場', '公有市場'],
      ['旗后觀光市場', '旗津區', '高雄市旗津區旗津三路1050號', '07-571-0004', '公有市場', '公有市場'],
      ['前金公有零售市場', '前金區', '高雄市前金區大同二路28巷5之2號', '07-271-0005', '公有市場', '公有市場'],
      ['田寮市場', '田寮區', '高雄市田寮區崗北路24-1號', null, '公有市場', '公有市場'],
    ]);
    expect(candidates.filter((c) => c.dataset === '177856').map((c) => [c.name, c.district, c.legal, c.kind])).toEqual([
      ['建興市場', '三民區', '民有市場', '民有市場'],
      ['建興市場', '大社區', '民有市場', '民有市場'],
      ['亞洲高雄城', '楠梓區', '民有市場', '民有市場'],
      ['小港第一民有零售市場', '小港區', '民有市場', '民有市場'],
    ]);
    expect(notes).toEqual([
      { dataset: '47007', name: '前金公有零售市場', note: '清冊的名稱寫「前???金」（字壞了），照地址的區改成「前金公有零售市場」' },
      { dataset: '47007', name: '田寮市場', note: expect.stringContaining('市場本身沒有門牌') },
      { dataset: '47005', name: '德昌夜市', note: '名稱寫「週二場」；名冊沒寫營業時間，沒有營業時段' },
    ]);
  });

  it('兩個區各有一個建興市場：不同區不合併', () => {
    const { merged } = readKaohsiung();
    expect(merged.venues.filter((v) => v.name === '建興市場').map((v) => v.district)).toEqual(['三民區', '大社區']);
  });

  it('經濟部夜市清單只補資料：對上名冊的改成夜市、補別名與營業時段（時段的出處是 95760）；名稱對不上的三個用對照表；對不上的不新增', () => {
    const { merged } = readKaohsiung();
    const cases: [string, string, string][] = [
      ['六合二路攤販臨時集中場', '新興區', '六合二路'],
      ['興中一路攤販臨時集中場', '苓雅區', '興中路'],
      ['十全保安宮攤販臨時集中場', '三民區', '保安宮'],
      ['三民街攤販臨時集中場', '三民區', '三民街'],
    ];
    for (const [name, district, alias] of cases) {
      const v = byName(merged.venues, name, district);
      expect(v).toMatchObject({ kind: '夜市', legal: '攤販集中區', datasets: ['47005', '95760'], sessionDataset: '95760' });
      expect(v.aliases).toContain(alias);
      expect(v.sessions.length).toBeGreaterThan(0);
    }
    expect(Object.keys(KAOHSIUNG_NIGHT_MARKET_MATCH).sort()).toEqual(['三民街', '保安宮', '興中路']);
    expect(merged.unmatched.map((c) => [c.name, c.district])).toEqual([['興達港', '茄萣區']]);
    expect(merged.venues.some((v) => v.name === '興達港')).toBe(false);
  });

  it('對照表都對得到資料；清冊改了寫法（少了田寮、前金、小港第一、夜市清單的列）就列出來，轉檔會停', () => {
    const all = readKaohsiung();
    expect(staleOverrides([...all.candidates, ...all.skipped], all.defs)).toEqual([]);
    const without = readKaohsiung({
      ...FILES,
      '47007.csv': PUBLIC_CSV.split('\n').filter((l) => !l.includes('田寮') && !l.includes('前???金')).join('\n'),
      '177856.csv': PRIVATE_CSV.split('\n').filter((l) => !l.includes('小港第一')).join('\n'),
      '95760.xml': NIGHT_XML.replace(/<row><Col1 name='序號'>55<\/Col1>.*?<\/row>/, ''),
    });
    const stale = staleOverrides([...without.candidates, ...without.skipped], without.defs);
    expect(stale).toEqual([
      '高雄市公有零售市場對照表（名稱錯字、地址說明）的「前金公有零售市場」對不到 47007 的任何一筆',
      '高雄市公有零售市場對照表（名稱錯字、地址說明）的「田寮市場」對不到 47007 的任何一筆',
      '高雄市民有零售市場名稱對照表的「小港第一民有零售市場」對不到 177856 的任何一筆',
      '經濟部夜市名稱對照表的「保安宮」對不到 95760 的任何一筆',
    ]);
  });

  it('地址說明對照表：地址裡找不到那段說明（清冊改了寫法）就停下來，不默默留著「旁邊住家」的地址', () => {
    expect(Object.keys(KAOHSIUNG_ADDRESS_NOTES)).toEqual(['田寮市場']);
    const changed = datasetRecords('47007.csv', 'Seq,行政區域代碼,市場名稱,市場地址,電話\n38,64000220,田寮市場,高雄市田寮區崗北路24-1號,無\n');
    expect(() => KAOHSIUNG_PUBLIC_MARKETS.read(changed, rc)).toThrow(
      '高雄市地址說明對照表：「田寮市場」的地址「高雄市田寮區崗北路24-1號」裡沒有「(沒住址/旁邊住家→為接水電)」',
    );
  });
});
