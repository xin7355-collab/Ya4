/**
 * 臺南市：市場處「臺南市列管集合攤販名冊」（tainan.ts 的 TAINAN_VENDOR_ROSTER）的離線測試。
 *
 * ROSTER 的 46 列是市場處網站「市場夜市名冊」2026-12-01 放上的名冊（115 年 11 月更新）PDF 表格原文；
 * FAKE 的「測試」那幾列是測試用的假資料。NIGHT 是已取得設置許可夜市名冊（53634）的 4 列原文。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkLocations } from '../../bundle/bundle';
import { type SessionDraft } from '../../taichung/drafts';
import { COUNTY_DATASETS } from '../counties';
import { datasetRecords, staleOverrides } from '../datasets';
import {
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  countyContext,
  mergeCandidates,
  parseDistrictBoundaries,
} from '../national';
import { type NationalPin, estimateWithPins, isPinned, matchPins, pinLocations } from '../pins';
import {
  TAINAN_NIGHT_MARKETS,
  TAINAN_ROSTER_FIXES,
  TAINAN_ROSTER_MATCH,
  TAINAN_ROSTER_PAGE_URL,
  TAINAN_ROSTER_SKIP,
  TAINAN_VENDOR_ROSTER,
  tainanRosterAddress,
  tainanRosterDistrict,
  tainanRosterKey,
} from '../tainan';

const TODAY = '2026-12-12';
const TAINAN = countyContext('67000');
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const BOUNDARIES = parseDistrictBoundaries(SEED, '67000');
const rc = { ctx: TAINAN, boundaries: BOUNDARIES };
const LABEL = '臺南市列管集合攤販名冊對照表（TAINAN_ROSTER_FIXES、TAINAN_ROSTER_SKIP、TAINAN_ROSTER_MATCH）';
const SOURCE = {
  kind: 'official_site',
  title: '臺南市列管集合攤販名冊（115 年 11 月更新，市場處網站「市場夜市名冊」）',
  publisher: '臺南市市場處',
  url: TAINAN_ROSTER_PAGE_URL,
};
const untimed = (recurrence: string, note = '', sessionType = '夜市'): SessionDraft => ({
  sessionType,
  recurrence,
  opensAt: '',
  closesAt: '',
  note,
});

/** 名冊 PDF 表格整理出來的 JSON（原文） */
const ROSTER: Record<string, string>[] = [
  { no: '1', area: '', name: '大東東夜市', address: '臺南市東區林森路一段276號(部分)', hours: '每週一、二、五' },
  { no: '2', area: '東區', name: '大東夜市', address: '臺南市東區林森路一段276號(部分)', hours: '每週一、二、五' },
  {
    no: '3',
    area: '',
    name: '仁和夜市',
    address: '(一)臺南市東區仁和路93號之4至文化二街和仁和路交叉口。(二)臺南市東區文化二街和仁和路交叉口至仁和路107巷和仁和路交叉口。(三)臺南市東區仁和路107巷和仁和路交叉口至仁和路105號之10。(四)臺南市東區崇善十街和仁和路交叉口至仁和路114-3號。(五)臺南市東區崇善九街和仁和路交叉口至崇善十街和仁和路交叉口。(六)臺南市東區仁和路104之8號前方10公尺。(七)臺南市東區崇善九街與仁和路交叉口(仁和路104之8號側邊10公尺)。',
    hours: '每週一',
  },
  { no: '4', area: '南區', name: '灣裡夜市', address: '臺南市南區灣裡路209號', hours: '每週三、六' },
  { no: '5', area: '安平區', name: '新永華夜市', address: '臺南市安平區郡平路與建平七街交界處廣場', hours: '每週四、日' },
  { no: '6', area: '中西區', name: '武聖夜市', address: '臺南市中西區武聖路69巷42號', hours: '每週三、五、六' },
  { no: '7', area: '', name: '府中街市集', address: '臺南市中西區府中街（南門路至開山路）', hours: '每周六、日及有連續休假之國定假日' },
  { no: '8', area: '北區', name: '鄭仔寮花園夜市', address: '臺南市北區和緯路三段、海安路三段、立賢路二段及立賢路二段66巷之間廣場', hours: '每週四、五、六、日' },
  { no: '9', area: '', name: '新成功夜市', address: '臺南市北區西門路四段171巷2號', hours: '每週二、五' },
  { no: '10', area: '安南區', name: '樺谷夜市', address: '臺南市安南區郡安路五段184巷94弄、安寧街、安富街之間靠近郡安路五段184巷108弄的廣場。', hours: '每週日' },
  { no: '11', area: '', name: '什二佃夜市', address: '臺南市安南區公學路四段122巷與海佃路四段388巷交界口 (街)至公學路四段與海佃路四段490巷交界口 (街)', hours: '每週一' },
  { no: '12', area: '', name: '新同安夜市', address: '臺南市安南區同安路與大安街交叉口', hours: '每週二、五' },
  { no: '13', area: '', name: '中洲寮夜市', address: '臺南市安昌街174巷、安昌街174巷79弄、長和路二段12巷261弄及府城客運停車場所圍之區域', hours: '每週二、六' },
  { no: '14', area: '', name: '安中傳統夜市', address: '臺南市安南區安中路一段702巷(怡安路二段至安中路一段中間部分路段)', hours: '每週三、六' },
  { no: '15', area: '', name: '土城聖母廟夜市', address: '臺南市安南區城北路160號(正統鹿耳門聖母廟廣場)', hours: '每週四、六' },
  { no: '16', area: '仁德區', name: '鍾厝夜市', address: '臺南市仁德區中清路(中山路至仁義路口)、仁義一街及仁義三街部分路段', hours: '每週二' },
  { no: '17', area: '', name: '後壁厝夜市', address: '臺南市仁德區德南路1號至24號', hours: '每週三、六' },
  { no: '18', area: '', name: '太子廟夜市', address: '臺南市長興四街和太子路交叉口至太子南路和太子路交叉口(北側)、太子南路和太子路交叉口至太子路517號(南側)', hours: '每週五' },
  {
    no: '19',
    area: '關廟區',
    name: '關廟夜市',
    address: '臺南市關廟區仁愛路38號至仁愛路2號、中央路129號至中央路223號、中山路1段620巷7號至中央路、中山路1段620巷7號旁(巡府路) 至中央路165巷口、中央路165巷至中山路1段566巷',
    hours: '每週一、五',
  },
  { no: '20', area: '歸仁區', name: '復興路夜市', address: '臺南市歸仁區復興路(中正南路一段至信義南路)、和平南街(中山路一段至中正三街)、部分路段與巷道相交處', hours: '每週四' },
  {
    no: '21',
    area: '',
    name: '後市夜市',
    address: '臺南市歸仁區民族北街(中山路二段至文化街二段路口之部分路段；文化街二段路口至歸仁國中後門口)、文化街二段(民族北街路口至文化三街之路段；民族北街路口至歸仁國中大門口)',
    hours: '每週三',
  },
  { no: '22', area: '永康區', name: '永大夜市', address: '臺南市永康區永大路二段、大同街740巷交叉口', hours: '每週一、四、六、日' },
  { no: '23', area: '', name: '復華夜市', address: '臺南市永康區復國一路與復華三街交叉口旁廣場', hours: '每週二、五' },
  { no: '24', area: '', name: '中興夜市', address: '臺南市永康區中華二路(中山東路路口至五王國小校門口)、中山東路(中華二路路口至中山東路262巷)', hours: '每週一' },
  {
    no: '25',
    area: '',
    name: '埔園夜市',
    address: '臺南市永康區聖龍街（永大路3段至中山路口，聖龍街112號、116號、118號前除外)、永埔街與聖龍街交界路口、聖龍街與自強路468巷北側約25公尺',
    hours: '每週三',
  },
  {
    no: '26',
    area: '',
    name: '禹帝宮鹽行夜市',
    address: '臺南市鹽行路(仁愛街至鹽行路100巷61弄巷口之部分路段)、鹽洲一街(鹽行路至鹽洲一街63巷巷口)、鹽洲二街(鹽洲一街63巷巷口至鹽洲二街111巷之部分路段)',
    hours: '每週一',
  },
  { no: '27', area: '新化區', name: '正新路夜市', address: '臺南市新化區正新路(中山路至忠孝路)、長青路(正新路至忠孝路161巷)、正新路251巷(正新路至忠孝路243巷)', hours: '每週二' },
  { no: '28', area: '新市區', name: '新市傳統夜市', address: '臺南市新市區華興街(仁愛街口至中正路口)、勝利街(中正路口至信義街口)、信義街(勝利街口至民權路口)', hours: '每週日' },
  { no: '29', area: '善化區', name: '善化夜市', address: '臺南市善化區建國路與興華路交叉口旁廣場', hours: '每週二、五、日' },
  { no: '30', area: '安定區', name: '保安宮前夜市', address: '臺南市安定區保安宮前道路(保安宮至安定區公所)、保安宮前廣場', hours: '每週三' },
  { no: '31', area: '佳里區', name: '安西夜市', address: '臺南市佳里區佳西路、佳西路299巷及同安寮路所圍之區域', hours: '每週三、六' },
  {
    no: '32',
    area: '佳里區',
    name: '佳里傳統夜市',
    address: '臺南市佳里區(1)道路單邊：忠仁街(博愛路至忠仁街43號)、信義一街(博愛街至信義一街288號對向)、延平路142-1號至148號(2)道路雙邊：平等街(延平路至佳里釣蝦場右前5公尺)、忠仁街(博愛街至平等街)、信義一街(博愛街至信義一街139號)、博愛街(忠仁街至信義一街)',
    hours: '每週四',
  },
  { no: '33', area: '西港區', name: '西港夜市', address: '臺南市西港區慶安路59巷(1號至20號、24號至34號)、慶安路33巷(1號-33號)、新興街12巷(11號-20號)', hours: '每週二、五' },
  {
    no: '34',
    area: '學甲區',
    name: '學甲傳統夜市',
    address: '臺南市學甲區天水路(中正路以西至三民路口)、三民路(中山路以北至新生路口)、信義路(中山路以北至天水路口)、新生路(三連路以西至三民路口)',
    hours: '每週三',
  },
  { no: '35', area: '大內區', name: '內庄夜市', address: '臺南市大內區南182鄉道(與南181鄉道交接處起約150公尺路段)', hours: '每週四' },
  { no: '36', area: '麻豆區', name: '麻豆夜市', address: '臺南市麻豆區三民路(中山路至新興街路段)、光復路(中華街與興民街路段)、中華街(中山路至光復路路段)、振興街、自強街', hours: '每週一' },
  { no: '37', area: '下營區', name: '下營夜市', address: '臺南市下營區中山路二段(公園路至民權路二街)及上帝廟停車場(部分)', hours: '每週日' },
  { no: '38', area: '六甲區', name: '六甲夜市', address: '臺南市六甲區建國街(2號至138號)及復興街(43-4號至69號)', hours: '每週五' },
  { no: '39', area: '官田區', name: '隆田夜市', address: '臺南市官田區隆林路兩側(隆田國小至官田國中門口間路段)', hours: '每週六' },
  {
    no: '40',
    area: '玉井區',
    name: '玉井夜市',
    address: '(一)星期三：臺南市玉井區民族路和台3 線交叉路口至民族路和民族路179 巷交叉路口(雙側)止、民族路和台3線交叉路口至民族路和民生路交叉路口(雙側)止、民生路299 號至民生路285 號止、民生路376 號至民生路358 號止。(二)星期六：臺南市玉井區民族路和台3 線交叉路口至民族路和民族路179 巷交叉路口(雙側)止、民族路和台3線交叉路口至民族路和民生路交叉路口(雙側)止',
    hours: '每週三、六',
  },
  { no: '41', area: '新營區', name: '中華路夜市', address: '臺南市新營區中華路(33號至81之8號、36號至90之2號)。民生路(1至37號、2號至48號)。', hours: '每週六' },
  { no: '42', area: '鹽水區', name: '鹽水夜市', address: '臺南市鹽水區金和路、武廟路和北門路交界處。清泉路、北門路與清泉路北門路口停車場交界處。北門路至蔦松路口交界處', hours: '每週三' },
  { no: '43', area: '柳營區', name: '柳營夜市', address: '臺南市柳營區成功街100 至342 號前道路(兩側)、臺南市柳營區中山西路一段476 之10 號至315 號前道路(兩側)', hours: '每週四' },
  { no: '44', area: '白河區', name: '長安路夜市', address: '臺南市白河區長安路(71號至中山路口)', hours: '每週二' },
  { no: '45', area: '', name: '國泰路夜市', address: '臺南市白河區國泰路(221號至307-1號、212號至258號)。', hours: '每週日' },
  { no: '46', area: '將軍區', name: '漚汪夜市', address: '臺南市將軍區南21鄉道(方圓美術館周邊)', hours: '每週五' },
];

/** 假資料：看不出區、區別欄和地址不同、營業時間看不懂 */
const FAKE: Record<string, string>[] = [
  { no: '47', area: '', name: '測試夜市', address: '臺南市某路1號', hours: '每週一' },
  { no: '48', area: '北區', name: '測試二夜市', address: '臺南市東區某路2號', hours: '每週一' },
  { no: '49', area: '', name: '測試三夜市', address: '臺南市東區某路3號', hours: '每晚' },
];

// 53634 的標題列第三欄前面夾著 BOM（不在檔案開頭）：照檔案的樣子經過 datasetRecords 讀
const NIGHT = datasetRecords(
  '53634.csv',
  [
    'Seq,序號,﻿地址-行政區域代碼,夜市名稱,許可路段或區域,營業時間',
    '6,6,67000350,安中夜市,臺南市安中路一段702巷至怡安路二段495巷。,每周三六',
    '15,15,67000080,新下營夜市,臺南市下營區中山路二段(上帝廟前至上帝廟停車場路段)、上帝廟停車場。,每周日',
    '16,16,67000310,禹帝宮鹽行夜市,鹽行路東側三村段667地號往北延伸至鹽行路83號、鹽行路西側7號往北延伸至鹽行路71號、' +
      '鹽行路往西延伸鹽洲一街、鹽行路往西延伸鹽洲二街、鹽行路往東延伸鹽洲二街,每周一',
    '22,22,67000340,花園夜市,臺南市北區和緯路三段、海安路三段、立賢路二段及立賢路二段66巷之間廣場,每周四六日',
  ].join('\r\n'),
);

describe('名冊的區、地址、名稱鍵', () => {
  it('區看營業地址開頭（「(一)星期三：」「臺南市」「台南市」拿掉）；東山區不會被當成東區、北門區不會被當成北區', () => {
    expect(tainanRosterDistrict('臺南市安平區郡平路與建平七街交界處廣場', TAINAN)).toBe('安平區');
    expect(tainanRosterDistrict('(一)星期三：臺南市玉井區民族路和台3 線交叉路口', TAINAN)).toBe('玉井區');
    expect(tainanRosterDistrict('(一)臺南市東區仁和路93號之4至文化二街和仁和路交叉口。', TAINAN)).toBe('東區');
    expect(tainanRosterDistrict('台南市東山區東山路1號', TAINAN)).toBe('東山區');
    expect(tainanRosterDistrict('臺南市北門區北門路1號', TAINAN)).toBe('北門區');
    expect(tainanRosterDistrict('臺南市 南區 灣裡路209號', TAINAN)).toBe('南區');
    expect(tainanRosterDistrict('臺南市鹽行路(仁愛街至鹽行路100巷61弄巷口之部分路段)', TAINAN)).toBeNull();
    expect(tainanRosterDistrict('臺北市大安區某路1號', TAINAN)).toBeNull();
    expect(tainanRosterDistrict('', TAINAN)).toBeNull();
  });

  it('地址＝臺南市＋區＋營業地址（地址自己寫了區的不重複），標點照名冊、只拿掉空白', () => {
    expect(tainanRosterAddress('臺南市安平區郡平路與建平七街交界處廣場', '安平區')).toBe('臺南市安平區郡平路與建平七街交界處廣場');
    expect(tainanRosterAddress('臺南市中西區府中街（南門路至開山路）', '中西區')).toBe('臺南市中西區府中街（南門路至開山路）');
    expect(tainanRosterAddress('臺南市鹽行路(仁愛街至鹽行路100巷61弄巷口之部分路段)', '永康區')).toBe(
      '臺南市永康區鹽行路(仁愛街至鹽行路100巷61弄巷口之部分路段)',
    );
    expect(tainanRosterAddress('臺南市新營區中華路(33號至81之8號、36號至90之2號)。民生路(1至37號、2號至48號)。', '新營區')).toBe(
      '臺南市新營區中華路(33號至81之8號、36號至90之2號)。民生路(1至37號、2號至48號)。',
    );
  });

  it('分好幾段寫（「(一)…。(二)…」）、超過 200 字的只留第一段（和 53634 的地址一樣取法）', () => {
    const renhe = ROSTER.find((r) => r.name === '仁和夜市')?.address ?? '';
    expect(tainanRosterAddress(renhe, '東區')).toBe('臺南市東區仁和路93號之4至文化二街和仁和路交叉口');
    const yujing = ROSTER.find((r) => r.name === '玉井夜市')?.address ?? '';
    expect(tainanRosterAddress(yujing, '玉井區')).toBe('臺南市玉井區民族路和台3線交叉路口至民族路和民族路179巷交叉路口(雙側)');
    const long = `臺南市東區${'某路1號、'.repeat(45)}某路2號`;
    expect([...long].length).toBeGreaterThan(200);
    expect(tainanRosterAddress(long, '東區')).toBe('臺南市東區某路1號');
  });

  it('名稱鍵：全形轉半形、拿掉空白', () => {
    expect(tainanRosterKey(' 府中街市集 ')).toBe('府中街市集');
    expect(tainanRosterKey('臺南市中西區府中街（南門路至開山路）')).toBe('臺南市中西區府中街(南門路至開山路)');
    expect(tainanRosterKey('臺南市玉井區民族路和台3 線')).toBe('臺南市玉井區民族路和台3線');
  });
});

describe('名冊的讀法', () => {
  const roster = TAINAN_VENDOR_ROSTER.read([...ROSTER, ...FAKE], rc);
  const find = (name: string) => roster.candidates.filter((c) => c.name === name);
  const notesOf = (name: string) => roster.notes.filter((n) => n.name === name).map((n) => n.note);

  it('收：合法性未查證、夜市、出處是市場處「市場夜市名冊」頁；時段只有星期（沒有時刻）；沒有座標、電話（ADR-0021）', () => {
    expect(find('新永華夜市')).toEqual([
      {
        dataset: 'tainan-roster',
        source: SOURCE,
        name: '新永華夜市',
        aliases: [],
        district: '安平區',
        address: '臺南市安平區郡平路與建平七街交界處廣場',
        legal: '合法性未查證',
        kind: '夜市',
        sessions: [untimed('每週四、日')],
        coords: null,
        phone: null,
      },
    ]);
    expect(TAINAN_ROSTER_PAGE_URL).toMatch(/^https:\/\/marketoffice\.tainan\.gov\.tw\/News\.aspx\?/);
  });

  it('名冊 46 列收 45 列（灣裡夜市不收）；假資料：看不出區、區別欄和地址不同的不收，營業時間看不懂的收、沒有時段', () => {
    expect(roster.candidates).toHaveLength(46);
    expect(roster.candidates.filter((c) => !c.name.startsWith('測試'))).toHaveLength(45);
    expect(roster.skipped).toEqual([
      {
        dataset: 'tainan-roster',
        name: '灣裡夜市',
        reason: TAINAN_ROSTER_SKIP[0]?.reason,
      },
      {
        dataset: 'tainan-roster',
        name: '測試夜市',
        reason: '營業地址「臺南市某路1號」看不出區：要在 TAINAN_ROSTER_FIXES 寫區',
      },
      {
        dataset: 'tainan-roster',
        name: '測試二夜市',
        reason: '區別欄寫「北區」、營業地址是東區：名冊的表格可能抽錯了，要重新看',
      },
    ]);
    expect(find('測試三夜市').map((c) => c.sessions)).toEqual([[]]);
    expect(notesOf('測試三夜市')[0]).toBe('營業時間「每晚」看不懂，沒有營業時段');
    expect(roster.skipped[0]?.reason).toContain('灣裡市場新建工程動土');
  });

  it('區：區別欄是合併儲存格（大東東夜市那一列是空的），看營業地址；地址沒寫區的照對照表', () => {
    expect(find('大東東夜市').map((c) => c.district)).toEqual(['東區']);
    expect(find('中洲寮夜市').map((c) => c.district)).toEqual(['安南區']);
    expect(find('太子廟夜市').map((c) => c.district)).toEqual(['仁德區']);
    expect(find('禹帝宮鹽行夜市').map((c) => [c.district, c.address])).toEqual([
      [
        '永康區',
        '臺南市永康區鹽行路(仁愛街至鹽行路100巷61弄巷口之部分路段)、鹽洲一街(鹽行路至鹽洲一街63巷巷口)、' +
          '鹽洲二街(鹽洲一街63巷巷口至鹽洲二街111巷之部分路段)',
      ],
    ]);
    const districts = new Set(TAINAN.region.districts);
    expect(roster.candidates.every((c) => c.district !== null && districts.has(c.district))).toBe(true);
  });

  it('土城聖母廟夜市：名冊寫的城北路160號改成聖母廟的門牌城安路160號（審核紀錄寫原因）', () => {
    expect(find('土城聖母廟夜市').map((c) => c.address)).toEqual(['臺南市安南區城安路160號(正統鹿耳門聖母廟廣場)']);
    expect(notesOf('土城聖母廟夜市')).toEqual([
      '名冊第 15 列營業地址：臺南市安南區城北路160號(正統鹿耳門聖母廟廣場)',
      TAINAN_ROSTER_FIXES.find((f) => f.roster === '土城聖母廟夜市')?.note,
    ]);
  });

  it('府中街市集：類型「市集場地」、時段類型「其他」；營業時間的連假國定假日寫進時段備註', () => {
    expect(find('府中街市集').map((c) => [c.kind, c.legal, c.address, c.sessions])).toEqual([
      [
        '市集場地',
        '合法性未查證',
        '臺南市中西區府中街（南門路至開山路）',
        [untimed('每週六、日', '名冊寫「每周六、日及有連續休假之國定假日」：連假的國定假日也有，請向管理單位確認', '其他')],
      ],
    ]);
  });

  it('和 53634 名稱不同的同一個夜市：用 53634 的名稱比對（matchName），名冊的名稱留著', () => {
    expect(find('鄭仔寮花園夜市').map((c) => c.matchName)).toEqual(['花園夜市']);
    expect(find('下營夜市').map((c) => c.matchName)).toEqual(['新下營夜市']);
    expect(find('安中傳統夜市').map((c) => c.matchName)).toEqual(['安中夜市']);
    expect(find('學甲傳統夜市').map((c) => c.matchName)).toEqual(['學甲夜市']);
    expect(find('新永華夜市')[0]).not.toHaveProperty('matchName');
  });

  it('地址：每一列都是「臺南市＋區」開頭、不超過 200 字；分好幾段的（仁和、玉井）只留第一段', () => {
    for (const c of roster.candidates) {
      expect(c.address.startsWith(`臺南市${c.district ?? ''}`)).toBe(true);
      expect([...c.address].length).toBeLessThanOrEqual(200);
    }
    expect(find('仁和夜市').map((c) => c.address)).toEqual(['臺南市東區仁和路93號之4至文化二街和仁和路交叉口']);
  });

  it('審核紀錄：每一列記名冊第幾列與營業地址原文', () => {
    expect(notesOf('新成功夜市')).toEqual(['名冊第 9 列營業地址：臺南市北區西門路四段171巷2號']);
  });
});

describe('合併：53634 的夜市優先，名冊另外 14 處是新的場地', () => {
  const night = TAINAN_NIGHT_MARKETS.read(NIGHT, rc);
  const roster = TAINAN_VENDOR_ROSTER.read(ROSTER, rc);
  const order = COUNTY_DATASETS['67000']?.map((d) => d.id) ?? [];
  const merged = mergeCandidates([...night.candidates, ...roster.candidates], order, TAINAN);
  const find = (name: string) => merged.venues.find((v) => v.name === name);

  it('順序：53634 之後、經濟部夜市清單之前（名冊的名稱、合法性不蓋過 53634）', () => {
    expect(order).toEqual(['53576', '53577', '53634', 'tainan-roster', '95760']);
  });

  it('同一個夜市：名稱、合法性、地址、時段照 53634；名冊的名稱變成別名', () => {
    expect(find('花園夜市')).toMatchObject({
      aliases: ['鄭仔寮花園夜市'],
      legal: '合法夜市',
      kind: '夜市',
      datasets: ['53634', 'tainan-roster'],
      sessionDataset: '53634',
      sessions: [untimed('每週四、六、日')],
    });
    expect(find('新下營夜市')).toMatchObject({ aliases: ['下營夜市'], legal: '合法夜市' });
    expect(find('安中夜市')).toMatchObject({ aliases: ['安中傳統夜市'], legal: '合法夜市' });
    expect(find('禹帝宮鹽行夜市')).toMatchObject({ legal: '合法夜市', datasets: ['53634', 'tainan-roster'] });
    expect(find('禹帝宮鹽行夜市')?.addresses).toEqual([
      '鹽行路東側三村段667地號往北延伸至鹽行路83號',
      '臺南市永康區鹽行路(仁愛街至鹽行路100巷61弄巷口之部分路段)、鹽洲一街(鹽行路至鹽洲一街63巷巷口)、' +
        '鹽洲二街(鹽洲一街63巷巷口至鹽洲二街111巷之部分路段)',
    ]);
    for (const n of ['鄭仔寮花園夜市', '下營夜市', '安中傳統夜市']) expect(find(n)).toBeUndefined();
  });

  it('名冊才有的：合法性未查證、出處是名冊', () => {
    expect(find('新永華夜市')).toMatchObject({ legal: '合法性未查證', datasets: ['tainan-roster'], source: SOURCE });
    expect(merged.unmatched).toEqual([]);
  });
});

describe('對照表', () => {
  const rowsOf = (rows: Record<string, string>[]) => {
    const r = TAINAN_VENDOR_ROSTER.read(rows, rc);
    return { r, rows: [...r.candidates, ...r.skipped] };
  };
  const without = (name: string) => ROSTER.filter((r) => r.name !== name);
  const changed = (name: string, address: string) => ROSTER.map((r) => (r.name === name ? { ...r, address } : r));
  const stale = (rows: Record<string, string>[]) => staleOverrides(rowsOf(rows).rows, [TAINAN_VENDOR_ROSTER]);

  it('對照表都對得到名冊', () => {
    expect(stale(ROSTER)).toEqual([]);
  });

  it('名冊少了一列（要改的、不收的、名稱不同的）：對照表對不到，列出來（轉檔會停）', () => {
    expect(stale(without('府中街市集'))).toEqual([`${LABEL}的「府中街市集」對不到 tainan-roster 的任何一筆`]);
    expect(stale(without('灣裡夜市'))).toEqual([`${LABEL}的「灣裡夜市」對不到 tainan-roster 的任何一筆`]);
    expect(stale(without('鄭仔寮花園夜市'))).toEqual([`${LABEL}的「鄭仔寮花園夜市」對不到 tainan-roster 的任何一筆`]);
  });

  it('名冊改了營業地址（地址改寫、不收的原因是看著地址寫的）：那一列不收、對照表對不到（轉檔會停）', () => {
    const tucheng = rowsOf(changed('土城聖母廟夜市', '臺南市安南區城安路160號(正統鹿耳門聖母廟廣場)'));
    expect(tucheng.r.skipped.find((s) => s.name === '土城聖母廟夜市（地址改了）')?.reason).toBe(
      '名冊的營業地址和對照表記的不一樣（記的是「臺南市安南區城北路160號(正統鹿耳門聖母廟廣場)」，' +
        '現在是「臺南市安南區城安路160號(正統鹿耳門聖母廟廣場)」）：要重新看 TAINAN_ROSTER_FIXES、TAINAN_ROSTER_SKIP',
    );
    expect(tucheng.r.candidates.some((c) => c.name === '土城聖母廟夜市')).toBe(false);
    expect(staleOverrides(tucheng.rows, [TAINAN_VENDOR_ROSTER])).toEqual([
      `${LABEL}的「土城聖母廟夜市」對不到 tainan-roster 的任何一筆`,
    ]);
    expect(stale(changed('灣裡夜市', '臺南市南區灣裡路100號'))).toEqual([`${LABEL}的「灣裡夜市」對不到 tainan-roster 的任何一筆`]);
    // 空白、全形半形的差異不算改了
    expect(stale(changed('府中街市集', '臺南市中西區 府中街(南門路至開山路)'))).toEqual([]);
  });

  it('對照表的每一列只對一列名冊（同一列不會又改又不收）；區、地址、類型過 App 的限制', () => {
    const names = [...TAINAN_ROSTER_FIXES.map((f) => f.roster), ...TAINAN_ROSTER_SKIP.map((s) => s.roster)];
    expect(new Set(names).size).toBe(names.length);
    const districts = new Set(TAINAN.region.districts);
    for (const f of TAINAN_ROSTER_FIXES) {
      if (f.district) expect(districts.has(f.district)).toBe(true);
      if (f.fixAddress) expect([...f.fixAddress].length).toBeLessThanOrEqual(200);
    }
    for (const n of Object.keys(TAINAN_ROSTER_MATCH)) expect(names).not.toContain(n);
  });
});

describe('名冊的新場地：標定位置、輸出、過 App 的匯入檢查', () => {
  const night = TAINAN_NIGHT_MARKETS.read(NIGHT, rc);
  const roster = TAINAN_VENDOR_ROSTER.read(ROSTER, rc);
  const order = COUNTY_DATASETS['67000']?.map((d) => d.id) ?? [];
  const { venues } = mergeCandidates([...night.candidates, ...roster.candidates], order, TAINAN);
  // 2026-12-12 的標定（docs/DATA_SOURCES.md「臺南市列管集合攤販名冊」）
  const pins: NationalPin[] = [
    { name: '新永華夜市', district: '安平區', lng: 120.174508, lat: 22.988452, error_m: 60, basis: '測試：底圖標的夜市' },
    { name: '府中街市集', district: '中西區', lng: 120.206318, lat: 22.990406, error_m: 175, basis: '測試：範圍內門牌的中間' },
    { name: '禹帝宮鹽行夜市', district: '永康區', lng: 120.235822, lat: 23.042167, error_m: 150, basis: '測試：鹽行路7至83號門牌的中間' },
  ];
  const { byVenue, problems } = matchPins(pins, venues);
  const outcomes = classifyOutcomes(venues, () => null, estimateWithPins(() => null, byVenue, BOUNDARIES), BOUNDARIES, TAINAN, {
    doorplate: true,
    toilets: false,
  });

  it('標定點都對到場地（53634 的禹帝宮鹽行夜市也對得到）；伺服器判的區和名冊的區一樣', () => {
    expect(problems).toEqual([]);
    expect(outcomes.filter(isPinned).map((o) => [o.venue.name, o.serverDistrict])).toEqual([
      ['禹帝宮鹽行夜市', '永康區'],
      ['新永華夜市', '安平區'],
      ['府中街市集', '中西區'],
    ]);
  });

  it('場地、時段 CSV 照出處分（53634、名冊）；都過 App 的匯入檢查', () => {
    const files = buildNationalFiles(outcomes.filter(isPinned), TAINAN);
    expect(files.map((f) => f.fileName).sort()).toEqual(
      [
        `${SOURCE.title}.csv`,
        `${SOURCE.title}.csv`,
        '臺南市已取得設置許可夜市名冊.csv',
        '臺南市已取得設置許可夜市名冊.csv',
      ].sort(),
    );
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
  });

  it('位置確認檔：伺服器會判的區代碼；過寫入包的位置確認檢查', () => {
    const locations = pinLocations(outcomes, TAINAN);
    expect(locations.map((l) => [l.name, l.district_code])).toEqual([
      ['禹帝宮鹽行夜市', '67000310'],
      ['新永華夜市', '67000360'],
      ['府中街市集', '67000370'],
    ]);
    expect(checkLocations(JSON.parse(JSON.stringify(locations)))).toEqual([]);
  });
});
