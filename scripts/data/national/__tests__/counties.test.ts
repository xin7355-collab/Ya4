/**
 * 桃園市（taoyuan.ts）、臺南市（tainan.ts）的讀法，與各縣市共用的門牌設定（counties.ts）、區碼換算、
 * 合併時換成有時間的時段（upgradesUntimed）。測試資料照市府清冊實際的寫法縮小（電話用假的市話）。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { taiwanMap } from '@/assets/maps';
import { COORDINATE_SOURCE_DATASETS } from '@/constants/attribution';

import { DATASETS, DOORPLATE_DATASET, type SessionDraft } from '../../taichung/drafts';
import { COUNTY_DATASETS, DOORPLATE_COLUMNS, DOORPLATE_DATASETS, TOILET_ONLY_COUNTIES } from '../counties';
import { datasetRecords, exportXmlRecords, moeaNightMarkets, nightMarketDays, staleOverrides } from '../datasets';
import {
  countyContext,
  districtOfDoorplateCode,
  doorplateHeaderKey,
  mergeCandidates,
  parseDistrictBoundaries,
  upgradesUntimed,
} from '../national';
import {
  TAINAN_MARKETS,
  TAINAN_NIGHT_MARKETS,
  TAINAN_NIGHT_MARKET_MATCH,
  TAINAN_PRIVATE_MARKETS,
  tainanMarketAddress,
  tainanNightAddress,
} from '../tainan';
import {
  TAOYUAN_DATASETS,
  TYCG_MARKETS,
  TYCG_NIGHT_MARKETS,
  TYCG_NIGHT_MARKET_MATCH,
  tycgAddress,
  tycgMarketName,
} from '../taoyuan';
import { TOILET_SOURCE } from '../toilets';

const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const TAOYUAN = countyContext('68000');
const TAINAN = countyContext('67000');
const rcTaoyuan = { ctx: TAOYUAN, boundaries: parseDistrictBoundaries(SEED, '68000') };
const rcTainan = { ctx: TAINAN, boundaries: parseDistrictBoundaries(SEED, '67000') };

const untimed = (recurrence: string): SessionDraft => ({ sessionType: '夜市', recurrence, opensAt: '', closesAt: '', note: '' });
const timed = (recurrence: string, opensAt = '16:00', closesAt = '23:30'): SessionDraft => ({
  sessionType: '夜市',
  recurrence,
  opensAt,
  closesAt,
  note: '',
});

/** 95760 經濟部夜市清單（桃園、臺南的列；營業時間照實際的寫法） */
const MOEA_XML = `<?xml version="1.0" encoding="utf-8"?>
<rows>
<row><Col1 name='序號'>21</Col1><Col2 name='縣市'>桃園市</Col2><Col3 name='鄉鎮市區'>中壢區</Col3><Col4 name='夜市名稱'>中壢觀光夜市</Col4><Col5 name='地址'>桃園市中壢區新明路</Col5><Col6 name='營業時間'>每日 17:00~01:00</Col6></row>
<row><Col1 name='序號'>22</Col1><Col2 name='縣市'>桃園市</Col2><Col3 name='鄉鎮市區'>桃園區</Col3><Col4 name='夜市名稱'>桃園觀光夜市</Col4><Col5 name='地址'>桃園市桃園區民生路549巷1號</Col5><Col6 name='營業時間'>每日 16:00~23:00</Col6></row>
<row><Col1 name='序號'>43</Col1><Col2 name='縣市'>臺南市</Col2><Col3 name='鄉鎮市區'>仁德區</Col3><Col4 name='夜市名稱'>鍾厝夜市</Col4><Col5 name='地址'>臺南市仁德區中清路、仁義三街、仁義一街</Col5><Col6 name='營業時間'>每週二 16:00~23:30</Col6></row>
<row><Col1 name='序號'>46</Col1><Col2 name='縣市'>臺南市</Col2><Col3 name='鄉鎮市區'>學甲區</Col3><Col4 name='夜市名稱'>學甲傳統夜市</Col4><Col5 name='地址'>臺南市學甲區建國路</Col5><Col6 name='營業時間'>每週三 15:00~01:00</Col6></row>
<row><Col1 name='序號'>47</Col1><Col2 name='縣市'>臺南市</Col2><Col3 name='鄉鎮市區'>永康區</Col3><Col4 name='夜市名稱'>不在名冊的夜市</Col4><Col5 name='地址'>臺南市永康區某路</Col5><Col6 name='營業時間'>每週五 17:00~23:00</Col6></row>
</rows>
`;

describe('門牌檔的區碼 → 區名', () => {
  const HSINCHU = countyContext('10018');
  const CHIAYI = countyContext('10020');

  it('內政部 8 碼、直轄市 7 碼（縣市 2 碼＋區序 3 碼＋00）、市 7 碼（縣市 5 碼＋區序 2 碼）', () => {
    expect(districtOfDoorplateCode(TAINAN, '67000130')).toBe('學甲區');
    expect(districtOfDoorplateCode(TAINAN, '6701300')).toBe('學甲區');
    expect(districtOfDoorplateCode(TAINAN, ' 6703700 ')).toBe('中西區');
    expect(districtOfDoorplateCode(TAOYUAN, '6800100')).toBe('桃園區');
    expect(districtOfDoorplateCode(HSINCHU, '1001802')).toBe('北區');
    expect(districtOfDoorplateCode(CHIAYI, '1002002')).toBe('西區');
  });

  it('別的縣市、不存在的區、看不懂的寫法：null（不猜）', () => {
    expect(districtOfDoorplateCode(TAINAN, '6801300')).toBeNull();
    expect(districtOfDoorplateCode(TAINAN, '6709900')).toBeNull();
    expect(districtOfDoorplateCode(HSINCHU, '1002001')).toBeNull();
    expect(districtOfDoorplateCode(TAINAN, '67013')).toBeNull();
    expect(districtOfDoorplateCode(TAINAN, '學甲區')).toBeNull();
  });

  it('標題列：BOM 與前後空白不影響比對', () => {
    expect(doorplateHeaderKey('\uFEFF縣市別代碼,地址-行政區域代碼 ')).toBe('縣市別代碼,地址-行政區域代碼');
  });

  it('有資料的縣市不是有門牌欄位設定，就是列在只用公廁資料的縣市（兩邊不重複）；欄名照官方檔案第一列', () => {
    const codes = Object.keys(COUNTY_DATASETS);
    expect(codes.filter((c) => !DOORPLATE_COLUMNS[c]).sort()).toEqual([...TOILET_ONLY_COUNTIES].sort());
    expect(TOILET_ONLY_COUNTIES.filter((c) => DOORPLATE_COLUMNS[c])).toEqual([]);
    expect(Object.keys(DOORPLATE_COLUMNS).filter((c) => !COUNTY_DATASETS[c])).toEqual([]);
    expect(DOORPLATE_COLUMNS['67000']?.columns.districtCode).toEqual(['地址-行政區域代碼']);
    expect(DOORPLATE_COLUMNS['67000']?.columns.lng).toEqual(['橫座標[E 坐標]']);
  });
});

describe('App「關於」頁的座標出處（src/constants/attribution.ts）', () => {
  // 換出來的座標公開在地圖與場地頁，政府資料開放授權條款要求標示提供機關與資料名稱；轉檔多用一份資料、
  // App 沒跟著列，就是沒有標示出處（2026-12-10 補上之前只列了臺中的兩份）
  it('門牌檔的資料集：有門牌欄位設定的縣市每個都有、不多不少；網址是政府資料開放平臺的資料集頁', () => {
    expect(Object.keys(DOORPLATE_DATASETS).sort()).toEqual(Object.keys(DOORPLATE_COLUMNS).sort());
    for (const d of Object.values(DOORPLATE_DATASETS)) expect(d.url).toMatch(/^https:\/\/data\.gov\.tw\/dataset\/\d+$/);
  });

  it('列出的換座標資料＝轉檔程式用的（臺中的門牌與觀光景點、各縣市門牌檔、全國公廁資料），照 App 的縣市順序、公廁資料最後', () => {
    const sortOf = (code: string) => {
      const county = taiwanMap.counties.find((c) => c.code === code);
      if (!county) throw new Error(`地圖資產沒有縣市 ${code}`);
      return county.sort;
    };
    const perCounty = [
      { code: '66000', list: [DOORPLATE_DATASET, DATASETS.tourist_spots] },
      ...Object.entries(DOORPLATE_DATASETS).map(([code, d]) => ({ code, list: [d] })),
    ];
    const expected = perCounty
      .sort((a, b) => sortOf(a.code) - sortOf(b.code))
      .flatMap((c) => c.list)
      .concat([TOILET_SOURCE])
      .map(({ publisher, title }) => ({ publisher, title }));
    expect(COORDINATE_SOURCE_DATASETS).toEqual(expected);
  });
});

describe('營業日的寫法（市府夜市名冊）', () => {
  it('連在一起的星期（每週三五六、每周三六、每周一二五）', () => {
    expect(nightMarketDays('每週三五六')?.recurrence).toBe('每週三、五、六');
    expect(nightMarketDays('每周三六')?.recurrence).toBe('每週三、六');
    expect(nightMarketDays('每周一二五')?.recurrence).toBe('每週一、二、五');
    expect(nightMarketDays('每週二、五、六、日')?.recurrence).toBe('每週二、五、六、日');
    expect(nightMarketDays('每日')?.recurrence).toBe('每天');
  });
});

describe('合併時換成有時間的時段（upgradesUntimed）', () => {
  it('原本都沒有時間、新的都有、營業日一樣才換', () => {
    expect(upgradesUntimed([untimed('每週二')], [timed('每週二')])).toBe(true);
    expect(upgradesUntimed([untimed('每週三、六')], [timed('每週三')])).toBe(false);
    expect(upgradesUntimed([timed('每週二', '17:00', '23:00')], [timed('每週二')])).toBe(false);
    expect(upgradesUntimed([untimed('每週二')], [timed('每週二'), untimed('每週二')])).toBe(false);
    expect(upgradesUntimed([], [timed('每週二')])).toBe(false);
    expect(upgradesUntimed([untimed('每週二')], [])).toBe(false);
  });
});

describe('桃園市：公有零售市場（26075）＋觀光夜市（25965）', () => {
  const MARKETS: Record<string, string>[] = [
    { 各區: '中壢區', 市場名稱: '新明公有零售市場', 地址: '中壢區明德路60號', 休市日: '星期一' },
    { 各區: '楊梅區', 市場名稱: '第一公有零售市場', 地址: '楊梅區大成路10號', 休市日: '星期一' },
    { 各區: '龜山區', 市場名稱: '樂善公有零售市場-委外', 地址: '龜山區樂善二路1號', 休市日: '' },
    { 各區: '桃園區', 市場名稱: '東門公有零售市場-委外', 地址: '桃園區中正路1號', 休市日: '' },
    { 各區: '八德區', 市場名稱: '測試公有零售市場-委外', 地址: '八德區某路1號', 休市日: '' },
    { 各區: '龍潭區', 市場名稱: '龍潭公有零售市場', 地址: '龍潭區龍潭村中正路1號', 休市日: '' },
    { 各區: '外星區', 市場名稱: '不知道在哪的市場', 地址: '某路1號', 休市日: '' },
  ];
  const NIGHT: Record<string, string>[] = [
    { 鄉鎮市區: '中壢區', 夜市名稱: '中壢觀光夜市', 營業週期: '每日', 營業地點: '中壢區新明路至中央西路二段119巷', 管理員聯絡電話: '03-4000000#2203' },
    { 鄉鎮市區: '桃園區', 夜市名稱: '桃園市觀光夜市', 營業週期: '每日', 營業地點: '北埔路與正康二街', 管理員聯絡電話: '0912345678' },
    { 鄉鎮市區: '平鎮區', 夜市名稱: '測試夜市', 營業週期: '看情況', 營業地點: '某路', 管理員聯絡電話: '' },
  ];
  const markets = TYCG_MARKETS.read(MARKETS, rcTaoyuan);
  const night = TYCG_NIGHT_MARKETS.read(NIGHT, rcTaoyuan);

  it('「第一公有零售市場」補上區名（原名當別名）；委外的照對照表，不在表上的先不收', () => {
    expect(markets.candidates.map((c) => c.name)).toEqual(['新明公有零售市場', '楊梅第一公有零售市場', '東門公有零售市場', '龍潭公有零售市場']);
    expect(markets.candidates[1]?.aliases).toEqual(['第一公有零售市場']);
    expect(markets.skipped.map((s) => s.name)).toEqual(['樂善公有零售市場', '測試公有零售市場', '不知道在哪的市場']);
    expect(markets.skipped[0]?.reason).toContain('生鮮超市');
    expect(markets.skipped[1]?.reason).toContain('還沒確認是不是攤販擺攤的市場');
    expect(markets.skipped[2]?.reason).toBe('看不懂行政區「外星區」');
    // 括號只有「俗稱／原」才當別名（splitNameAliases 的規則）；區名補在前面，原名和俗稱都留著
    expect(tycgMarketName('第三公有零售市場（俗稱老街市場）', '大溪區')).toEqual({
      name: '大溪第三公有零售市場',
      aliases: ['第三公有零售市場', '老街市場'],
      outsourced: false,
    });
    expect(tycgMarketName('第一公有零售市場-委外', '平鎮區')).toEqual({
      name: '平鎮第一公有零售市場',
      aliases: ['第一公有零售市場'],
      outsourced: true,
    });
  });

  it('新明市場的營業時間照介紹（兩層樓兩個時段）；升格前的「村」改成「里」', () => {
    expect(markets.candidates[0]?.sessions.map((s) => [s.opensAt, s.closesAt, s.recurrence, s.note])).toEqual([
      ['07:00', '13:00', '每天（週一公休）', '1 樓傳統市場'],
      ['08:00', '17:00', '每天（週一公休）', '2 樓文創市集'],
    ]);
    expect(markets.candidates[3]?.address).toBe('龍潭區龍潭里中正路1號');
    expect(tycgAddress('桃園市龍潭區三林村中豐路100號')).toBe('桃園市龍潭區三林里中豐路100號');
    expect(tycgAddress('桃園市大溪區仁和路二段')).toBe('桃園市大溪區仁和路二段');
  });

  it('夜市：只有營業日的時段；管理單位的市話（分機寫「轉」），手機不收；看不懂的營業週期記下來', () => {
    expect(night.candidates[0]).toMatchObject({ legal: '合法夜市', kind: '夜市', phone: '03-400-0000 轉 2203' });
    expect(night.candidates[0]?.sessions).toEqual([untimed('每天')]);
    expect(night.candidates[1]?.phone).toBeNull();
    expect(night.notes.map((n) => n.name)).toEqual(['測試夜市']);
  });

  it('合併：經濟部的時段比較完整就換上（中壢 17:00–01:00），對照表把「桃園觀光夜市」對到市府的名稱', () => {
    const moea = moeaNightMarkets({ enrichOnly: true, matchNames: TYCG_NIGHT_MARKET_MATCH }).read(exportXmlRecords(MOEA_XML), rcTaoyuan);
    const merged = mergeCandidates(
      [...markets.candidates, ...night.candidates, ...moea.candidates],
      TAOYUAN_DATASETS.map((d) => d.id),
      TAOYUAN,
    );
    const zhongli = merged.venues.find((v) => v.name === '中壢觀光夜市');
    expect(zhongli).toMatchObject({ sessionDataset: '95760', datasets: ['25965', '95760'] });
    expect(zhongli?.sessions.map((s) => [s.recurrence, s.opensAt, s.closesAt])).toEqual([['每天', '17:00', '01:00']]);
    const taoyuan = merged.venues.find((v) => v.name === '桃園市觀光夜市');
    expect(taoyuan?.aliases).toEqual(['桃園觀光夜市']);
    expect(taoyuan?.addresses).toEqual(['北埔路與正康二街', '桃園市桃園區民生路549巷1號']);
    expect(merged.unmatched).toEqual([]);
  });

  it('對照表檢查要算進不收的列：委外不收的那幾個不能被當成「對不到資料」', () => {
    const stale = (rows: Parameters<typeof staleOverrides>[0], name: string) =>
      staleOverrides(rows, [TYCG_MARKETS]).some((m) => m.includes(`「${name}」`));
    expect(stale(markets.candidates, '樂善公有零售市場')).toBe(true);
    expect(stale([...markets.candidates, ...markets.skipped], '樂善公有零售市場')).toBe(false);
    expect(stale([...markets.candidates, ...markets.skipped], '新明公有零售市場')).toBe(false);
    // 測試資料沒有大竹市場：真的對不到，照樣列出來
    expect(stale([...markets.candidates, ...markets.skipped], '大竹公有零售市場')).toBe(true);
  });
});

describe('臺南市：公有零售市場（53576）、民有市場（53577）、夜市（53634）', () => {
  const MARKETS: Record<string, string>[] = [
    { 市集名稱: '山上公有零售市場', CountyCode: '67000', AreaCode: '67000220', Village: '南洲里', StreetDoorPlate: '1號', 營業狀況: '營業中', 連絡電話: '06-5000000' },
    { 市集名稱: '學甲市場公有零售市場', CountyCode: '67000', AreaCode: '67000130', Village: '仁德里', StreetDoorPlate: '濟生路135號', 營業狀況: '營業中', 連絡電話: '06-7000000' },
    { 市集名稱: '北門公有零售市場', CountyCode: '67000', AreaCode: '67000170', Village: '北門里', StreetDoorPlate: '北門里北門287號', 營業狀況: '營業中', 連絡電話: '' },
    { 市集名稱: '楠西公有零售市場', CountyCode: '67000', AreaCode: '67000240', Village: '楠西里', StreetDoorPlate: '中正路1號', 營業狀況: '重建中', 連絡電話: '' },
    { 市集名稱: '測試公有零售市場', CountyCode: '67000', AreaCode: '68000010', Village: '', StreetDoorPlate: '某路1號', 營業狀況: '營業中', 連絡電話: '' },
  ];
  const PRIVATE: Record<string, string>[] = [{ 區域: '東區', 市場名稱: '崇義黃昏市場(公辦民營)', 地點: '臺南市東區崇義街1號' }];
  // 53634 的標題列第三欄前面夾著 BOM（不在檔案開頭）：照檔案的樣子經過 datasetRecords 讀
  const NIGHT = datasetRecords(
    '53634.csv',
    [
      'Seq,序號,\uFEFF地址-行政區域代碼,夜市名稱,許可路段或區域,營業時間',
      '2,2,67000270,鍾厝夜市,臺南市中清路(中山路至仁義路口)、仁義一街及仁義三街部分路段。,每週二',
      '7,7,67000130,學甲夜市,"臺南市天水路(中正路以西至三民路口)、三民路(中山路以北至新生路口)",每周三六',
      '9,9,67000230,玉井夜市,(一)星期三：臺南市民族路和台3線交叉路口至民族路179巷(雙側)止、(二)星期六：…,每週三、六',
    ].join('\r\n'),
  );
  const markets = TAINAN_MARKETS.read(MARKETS, rcTainan);
  const privates = TAINAN_PRIVATE_MARKETS.read(PRIVATE, rcTainan);
  const night = TAINAN_NIGHT_MARKETS.read(NIGHT, rcTainan);

  it('只收營業中；區用 8 碼區碼；地址＝里＋門牌（門牌欄已經寫了里的不重複）；管理單位市話', () => {
    expect(markets.candidates.map((c) => [c.name, c.district, c.address, c.phone])).toEqual([
      ['山上公有零售市場', '山上區', '南洲里1號', '06-500-0000'],
      ['學甲市場公有零售市場', '學甲區', '仁德里濟生路135號', '06-700-0000'],
      ['北門公有零售市場', '北門區', '北門里北門287號', null],
    ]);
    expect(markets.skipped.map((s) => s.reason)).toEqual(['營業狀況是「重建中」，不是營業中', '看不懂行政區代碼「68000010」']);
    expect(tainanMarketAddress('', '中正路1號')).toBe('中正路1號');
  });

  it('民有市場：括號是經營方式不是別名；類型與合法性都是民有市場', () => {
    expect(privates.candidates[0]).toMatchObject({ name: '崇義黃昏市場', legal: '民有市場', kind: '民有市場', district: '東區' });
  });

  it('夜市：地址取許可路段的第一段（拿掉「(一)星期三：」「臺南市」與結尾的「止」）；只有營業日', () => {
    expect(night.candidates.map((c) => c.address)).toEqual([
      '中清路(中山路至仁義路口)',
      '天水路(中正路以西至三民路口)',
      '民族路和台3線交叉路口至民族路179巷(雙側)',
    ]);
    expect(tainanNightAddress('臺南市鹽水區金和路：北側(金和路302號至金和路及武廟路交叉路口)')).toBe('鹽水區金和路北側(金和路302號至金和路及武廟路交叉路口)');
    expect(night.candidates[1]?.sessions).toEqual([untimed('每週三、六')]);
  });

  it('合併：營業日一樣的換成經濟部有時間的時段（鍾厝）；營業日不一樣的不換（學甲）；名冊沒有的不新增', () => {
    const moea = moeaNightMarkets({ enrichOnly: true, matchNames: TAINAN_NIGHT_MARKET_MATCH }).read(exportXmlRecords(MOEA_XML), rcTainan);
    const merged = mergeCandidates(
      [...markets.candidates, ...privates.candidates, ...night.candidates, ...moea.candidates],
      COUNTY_DATASETS['67000']?.map((d) => d.id) ?? [],
      TAINAN,
    );
    const zhong = merged.venues.find((v) => v.name === '鍾厝夜市');
    expect(zhong).toMatchObject({ sessionDataset: '95760', sessions: [timed('每週二', '16:00', '23:30')] });
    const xuejia = merged.venues.find((v) => v.name === '學甲夜市');
    expect(xuejia).toMatchObject({ sessionDataset: '53634', aliases: ['學甲傳統夜市'], sessions: [untimed('每週三、六')] });
    expect(merged.unmatched.map((c) => c.name)).toEqual(['不在名冊的夜市']);
  });
});
