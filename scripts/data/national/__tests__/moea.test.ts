/**
 * 只有經濟部清單的縣市（moea.ts）：經濟部公有零售市場清單（59855）的讀法、各縣市的對照表、
 * 和經濟部夜市清單（95760）的合併，以及這幾個縣市門牌檔的欄位設定（counties.ts 的 DOORPLATE_COLUMNS）。
 * 測試資料照 59855／95760 與各縣市門牌檔實際的寫法縮小；門牌座標是門牌檔的原值。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createDoorplateMatcher } from '../../taichung/drafts';
import { COUNTY_DATASETS, DOORPLATE_COLUMNS, TOILET_ONLY_COUNTIES } from '../counties';
import { datasetRecords, staleOverrides } from '../datasets';
import {
  HSINCHU_COUNTY_MARKETS,
  MOEA_MARKETS_LABEL,
  MOEA_MARKET_NO_DAYS_NOTE,
  MOEA_ONLY_DATASETS,
  NANTOU_MARKETS,
  moeaAddress,
  moeaMarketKind,
  moeaMarketSessions,
  moeaMarkets,
  officialPlaceName,
} from '../moea';
import {
  type CountyContext,
  type NationalVenue,
  countyContext,
  createCellReplacer,
  districtAt,
  districtOfDoorplateName,
  doorplateFormat,
  doorplateLineTransform,
  locateNational,
  mergeCandidates,
  nationalDoorplateTargets,
  nationalPlans,
  parseDistrictBoundaries,
} from '../national';

const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
/** 有門牌檔的（門牌欄位設定在 counties.ts） */
const MOEA_CODES = ['10004', '10005', '10007', '10008', '10009', '10014', '10015', '09020'] as const;
/** 沒有門牌檔的（座標用公廁資料：基隆、宜蘭、嘉義縣、屏東、澎湖、連江） */
const MOEA_TOILET_CODES = ['10017', '10002', '10010', '10013', '10016', '09007'] as const;
const ALL_MOEA_CODES = [...MOEA_CODES, ...MOEA_TOILET_CODES];
const ctxOf = (code: string) => countyContext(code);
const rcOf = (code: string) => ({ ctx: ctxOf(code), boundaries: parseDistrictBoundaries(SEED, code) });

const row = (縣市: string, 市集名稱: string, 市集地址: string, 營業時間 = '早市', 備註 = '') => ({
  序號: '1',
  縣市,
  市集名稱,
  營業時間,
  市集地址,
  備註,
});

/** 59855（data.gov.tw 匯出 JSON）：各縣市要測的列照原文，另外放一列別的縣市 */
const MARKETS = datasetRecords(
  '59855.json',
  JSON.stringify([
    row('臺北市', '北安市場', '臺北市中山區北安路595巷13號', '全日', '頂好超市'),
    // 新竹縣：竹北市三個攤販集中場和同名的公有零售市場同一個地址（清單裡公有零售市場排在前面）
    row('新竹縣', '仁義公有零售市場', '新竹縣竹北市仁義路129號'),
    row('新竹縣', '竹北公有零售市場', '新竹縣竹北市仁愛街45號旁'),
    row('新竹縣', '新社公有零售市場', '新竹縣竹北市華興一街160號'),
    row('新竹縣', '第一公有零售市場', '新竹縣新埔鎮中正路359巷'),
    row('新竹縣', '新社攤販集中場', '新竹縣竹北市華興一街160號'),
    row('新竹縣', '仁義攤販集中場', '新竹縣竹北市仁義路129號'),
    row('新竹縣', '竹北攤販集中場', '新竹縣竹北市仁愛街45號旁'),
    // 苗栗縣
    row('苗栗縣', '第一公有零售市場', '苗栗縣三義鄉廣盛村新生路30號'),
    row('苗栗縣', '公館公有零售市場', '苗栗縣公館鄉館中村12鄰.近光路75.77.79.81號'),
    row('苗栗縣', '大同路攤販集中場', '苗栗縣苑裡鎮大同路(自為公路至建國路止)'),
    row('苗栗縣', '南苗臨時攤販集中場', '苗栗市米市街.文昌街.博愛街內'),
    row('苗栗縣', '通宵公有零售市場', '苗栗縣通霄鎮通東里仁愛路1巷'),
    row('苗栗縣', '中山市場', '苗栗縣頭份鎮和平里中山路146號'),
    // 彰化縣（夜市清單沒有彰化縣的列）：超市在用的市場；地址只寫「中正巷15號」的；三條路的路口；民有市場
    row('彰化縣', '埔心鄉公有零售市場', '彰化縣埔心鄉義民村員鹿路2段600號', '其他', '全聯超市'),
    row('彰化縣', '福安公有零售市場', '彰化縣秀水鄉中正巷15號'),
    row('彰化縣', '鹿港鎮早市攤販集中市場', '彰化縣鹿港鎮中山路.博愛路與海浴路交界口'),
    row('彰化縣', '民有綜合零售市場', '彰化縣員林市南昌路39號', '全日'),
    // 南投縣
    row('南投縣', '名間鄉公有零售市場', '南投縣名間鄉市場巷20-2號'),
    row('南投縣', '中興新村光明市場', '南投縣中興新村光明一路60號'),
    row('南投縣', '中興新村第一市場', '南投縣中興新村光華2路13號'),
    row('南投縣', '中興新村第三市場', '南投市中興新村光榮西路13號'),
    row('南投縣', '兒十二鐵架市場', '南投縣埔里鎮東華路53號'),
    row('南投縣', '漁市攤販集中區', '南投縣埔里鎮南盛街88號'),
    row('南投縣', '市場夜市攤販集中區', '南投縣埔里鎮南盛街88號'),
    // 雲林縣：營業時間寫了時刻、沒寫星期的兩筆；兩個「第一公有零售市場」；地址只寫地段、溪名的兩筆
    row('雲林縣', '油車公有零售市場', '雲林縣二崙鄉油車村文化路61巷10號', '全日(08:00-20:00)'),
    row('雲林縣', '斗南鎮中興夜市', '雲林縣斗南鎮明昌中興段', '夜市'),
    row('雲林縣', '第一公有零售市場', '雲林縣北港鎮中山路142號'),
    row('雲林縣', '第一公有零售市場', '雲林縣斗六市三民路82號.中華路131號', '早市.晚市'),
    row('雲林縣', '雲林溪攤販臨時集中場', '雲林縣斗六市雲林溪', '午市'),
    row('雲林縣', '東勢公有零售市場', '雲林縣東勢鄉東勢東路市場巷12-1號', '全日(05:00-17:00)'),
    // 臺東縣（縣市欄、名稱都寫「台」）
    row('台東縣', '台東市第一公有零售市場', '台東縣台東市正氣路261號'),
    row('台東縣', '鹿野攤販集中場', '台東縣鹿野鄉中華路一段439號', '全日'),
    // 花蓮縣：名稱寫「公有零售○○市場」；玉里鎮的「第一零售市場」沒寫公有；慶豐市場的地址沒寫路段；
    // 東大門攤販集中區（營業時間寫「夜市」）和經濟部夜市清單的花蓮東大門夜市同一個地址
    row('花蓮縣', '花蓮縣東大門攤販集中區', '花蓮縣花蓮市重慶路572號', '夜市'),
    row('花蓮縣', '公有零售復興市場', '花蓮市復興街31-1號'),
    row('花蓮縣', '慶豐市場', '花蓮縣吉安鄉慶豐村中山路473號'),
    row('花蓮縣', '慢城公園美食街', '花蓮縣鳳林鎮鎮民廣場旁', '午市'),
    row('花蓮縣', '第一零售市場', '花蓮縣玉里鎮和平路73號', '全日'),
    row('花蓮縣', '玉水圳臨時攤販集中區', '花蓮縣玉里鎮玉水圳上', '全日'),
    // 金門縣
    row('金門縣', '金湖公有零售市場', '金門縣金湖鎮黃海路90-5號', '全日'),
    row('金門縣', '東門臨的原攤販集中區', '金城鎮北堤路上'),
    row('金門縣', '沙美市場', '金門縣金沙鎮少美市場'),
    row('金門縣', '東林市場', '金門縣烈與鄉東林'),
    // 以下沒有門牌檔（座標用公廁資料）。基隆市：地址幾乎都沒寫區；果菜批發市場
    row('基隆市', '信義公有零售市場', '基隆市信二路204號'),
    row('基隆市', '七堵公有零售市場', '基隆市七堵區南興路37號'),
    row('基隆市', '果菜批發市場', '基隆市麥金路127巷8號'),
    // 宜蘭縣：超市在用的兩個（備註「喜互惠」）；東門夜間臨時攤販集中區和夜市清單的東門觀光夜市同一個地址
    row('宜蘭縣', '五結公有零售市場', '宜蘭縣五結鄉五結中路一段343號', '全日', '喜互惠'),
    row('宜蘭縣', '壯圍公有零售市場', '宜蘭縣壯圍鄉吉祥村壯五路278-1號', '全日', '喜互惠'),
    row('宜蘭縣', '東門夜間臨時攤販集中區', '宜蘭縣宜蘭市聖後街31號', '夜市'),
    row('宜蘭縣', '蘇澳公有零售市場', '宜蘭縣蘇澳鎮中原路64號'),
    // 嘉義縣：地址沒寫鄉（蒜頭村在六腳鄉）
    row('嘉義縣', '蒜頭公有零售市場', '嘉義縣蒜頭村111號'),
    // 屏東縣：家具行在用的市場；營業時間寫時刻的兩個（沒寫星期）
    row('屏東縣', '潮州第三公有零售市場', '屏東縣潮州鎮三共里朝昇路247號', '11:00-20:00', '家具行'),
    row('屏東縣', '內埔東勢公有零售市場', '屏東縣內埔鄉內埔村文化路233號', '6:00-10:00'),
    // 澎湖縣：已廢止的攤販集中場（地址欄寫說明）
    row('澎湖縣', '湖西攤販集中場', '說明湖西攤販己廢掉現由農會超市租用', '全日'),
    row('澎湖縣', '赤崁攤販集中場', '澎湖縣白沙鄉赤崁村大赤崁35-7號'),
    // 連江縣：只有這一列
    row('連江縣', '介壽獅子公有零售市場臨時市場', '連江縣南竿鄉介壽村'),
  ]),
);

/** 95760（data.gov.tw 匯出 XML；營業時間有換行）：苗栗、南投、雲林、臺東、花蓮的列照原文（介紹縮短） */
const NIGHT = datasetRecords(
  '95760.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<table><row><Col1 name='序號'>22</Col1><Col2 name='縣市'>苗栗縣</Col2><Col3 name='鄉鎮市區'>三義鄉</Col3><Col4 name='夜市名稱'>三義鄉休閒文化生活圈</Col4><Col5 name='地址'>三義鄉水尾溪河川加蓋停車場及周邊區域(三義鄉廣盛村)</Col5><Col6 name='營業時間'>每週五
(下午17時23時)</Col6><Col7 name='市集特色(500字以內簡介)'>位在河川加蓋停車場的夜市</Col7></row><row><Col1 name='序號'>34</Col1><Col2 name='縣市'>南投縣</Col2><Col3 name='鄉鎮市區'>埔里鎮</Col3><Col4 name='夜市名稱'>魚市場夜市</Col4><Col5 name='地址'>埔里鎮南盛街88號</Col5><Col6 name='營業時間'>16:00~23:00</Col6><Col7 name='市集特色(500字以內簡介)'>攤販以快炒及小吃類為主</Col7></row><row><Col1 name='序號'>37</Col1><Col2 name='縣市'>雲林縣</Col2><Col3 name='鄉鎮市區'>斗南鎮</Col3><Col4 name='夜市名稱'>斗南鎮中興夜市</Col4><Col5 name='地址'>雲林縣斗南鎮明昌中興段</Col5><Col6 name='營業時間'>週六17:00-23:00</Col6><Col7 name='市集特色(500字以內簡介)'>為鎮公所公辦夜市，購物環境整潔且有多攤小吃名攤</Col7></row><row><Col1 name='序號'>73</Col1><Col2 name='縣市'>臺東縣</Col2><Col3 name='鄉鎮市區'>臺東市</Col3><Col4 name='夜市名稱'>四維夜市</Col4><Col5 name='地址'>台東縣台東市四維路段</Col5><Col6 name='營業時間'>每周日</Col6><Col7 name='市集特色(500字以內簡介)'>台東縣最大的夜市</Col7></row><row><Col1 name='序號'>69</Col1><Col2 name='縣市'>花蓮縣</Col2><Col3 name='鄉鎮市區'>花蓮市</Col3><Col4 name='夜市名稱'>花蓮東大門夜市</Col4><Col5 name='地址'>花蓮縣花蓮市重慶路572號</Col5><Col6 name='營業時間'>1700-2200</Col6><Col7 name='市集特色(500字以內簡介)'>東台灣攤位最多、範圍最大的夜市市集</Col7></row><row><Col1 name='序號'>71</Col1><Col2 name='縣市'>花蓮縣</Col2><Col3 name='鄉鎮市區'>瑞穗鄉</Col3><Col4 name='夜市名稱'>瑞穗週二夜市</Col4><Col5 name='地址'>瑞穗鄉瑞美村中強路</Col5><Col6 name='營業時間'>0800-2100</Col6><Col7 name='市集特色(500字以內簡介)'>該夜市為花蓮南區鄉鎮流動夜市 每週二即終於本鄉中強路上與民權東路交叉口南側</Col7></row><row><Col1 name='序號'>1</Col1><Col2 name='縣市'>基隆市</Col2><Col3 name='鄉鎮市區'>中正區</Col3><Col4 name='夜市名稱'>八斗子夜市</Col4><Col5 name='地址'>北寧路217號旁空地</Col5><Col6 name='營業時間'>每週六、日(下午6時至12時止)</Col6><Col7 name='市集特色(500字以內簡介)'>假日夜市</Col7></row><row><Col1 name='序號'>64</Col1><Col2 name='縣市'>宜蘭縣</Col2><Col3 name='鄉鎮市區'>宜蘭市</Col3><Col4 name='夜市名稱'>東門觀光夜市</Col4><Col5 name='地址'>宜蘭市聖後街31號</Col5><Col6 name='營業時間'>每日16時至24時</Col6><Col7 name='市集特色(500字以內簡介)'>宜蘭市區的夜市</Col7></row><row><Col1 name='序號'>63</Col1><Col2 name='縣市'>屏東縣</Col2><Col3 name='鄉鎮市區'>屏東市</Col3><Col4 name='夜市名稱'>瑞光夜市</Col4><Col5 name='地址'>屏東市瑞光路三段、華正路</Col5><Col6 name='營業時間'>夜間</Col6><Col7 name='市集特色(500字以內簡介)'>屏東市的夜市</Col7></row></table>
`,
);

/** 一個縣市的所有資料集照 counties.ts 的順序讀（不收的列也留著：對照表檢查要用） */
function readCounty(code: string) {
  const rc = rcOf(code);
  const defs = COUNTY_DATASETS[code] ?? [];
  const reads = defs.map((d) => d.read(d.file.endsWith('.xml') ? NIGHT : MARKETS, rc));
  return {
    defs,
    candidates: reads.flatMap((r) => r.candidates),
    skipped: reads.flatMap((r) => r.skipped),
    notes: reads.flatMap((r) => r.notes),
    merged: mergeCandidates(reads.flatMap((r) => r.candidates), defs.map((d) => d.id), rc.ctx),
  };
}

const byName = (venues: readonly NationalVenue[], name: string) => {
  const v = venues.find((x) => x.name === name);
  if (!v) throw new Error(`測試資料少了「${name}」`);
  return v;
};

describe('經濟部公有零售市場清單（59855）：地址、名稱、類型', () => {
  it('地址：鄰後的點拿掉、點換頓號、「(自…止)」拿掉自與止、改制前的鄉鎮名、縣市錯字、全形數字', () => {
    expect(moeaAddress('苗栗縣公館鄉館中村12鄰.近光路75.77.79.81號')).toBe('苗栗縣公館鄉館中村12鄰近光路75、77、79、81號');
    expect(moeaAddress('苗栗市米市街.文昌街.博愛街內')).toBe('苗栗市米市街、文昌街、博愛街內');
    expect(moeaAddress('苗栗縣苑裡鎮大同路(自為公路至建國路止)')).toBe('苗栗縣苑裡鎮大同路(為公路至建國路)');
    expect(moeaAddress('苗栗縣頭份鎮和平里中山路146號')).toBe('苗栗縣頭份市和平里中山路146號');
    expect(moeaAddress('彰化縣鹿港鎮中山路.博愛路與海浴路交界口')).toBe('彰化縣鹿港鎮中山路、博愛路與海浴路交界口');
    expect(moeaAddress('花年縣豐濱鄉民族街20號')).toBe('花蓮縣豐濱鄉民族街20號');
    expect(moeaAddress(' 金門縣金湖鎮黃海路９０-５號 ')).toBe('金門縣金湖鎮黃海路90-5號');
    // 「市場巷20-2號」「仁愛街45號旁」這種原文不動
    expect(moeaAddress('南投縣名間鄉市場巷20-2號')).toBe('南投縣名間鄉市場巷20-2號');
  });

  it('名稱開頭的縣市、鄉鎮名「台」改成「臺」；其他地方的「台」、別的縣市不動', () => {
    const taitung = ctxOf('10014');
    expect(officialPlaceName('台東市第一公有零售市場', taitung)).toBe('臺東市第一公有零售市場');
    expect(officialPlaceName('台東縣第一市場', taitung)).toBe('臺東縣第一市場');
    expect(officialPlaceName('鹿野攤販集中場', taitung)).toBe('鹿野攤販集中場');
    expect(officialPlaceName('平台市場', taitung)).toBe('平台市場');
    expect(officialPlaceName('台中市場', taitung)).toBe('台中市場');
    expect(officialPlaceName('台東市第一公有零售市場', ctxOf('10005'))).toBe('台東市第一公有零售市場');
  });

  it('類型看名稱：攤販集中→攤販集中區、夜市（或營業時間只寫「夜市」）→夜市、民有→民有市場、其他→公有市場', () => {
    expect(moeaMarketKind('大同路攤販集中場', '早市')).toEqual({ legal: '攤販集中區', kind: '市集場地' });
    expect(moeaMarketKind('昌平夜市集攤販集中區', '夜市')).toEqual({ legal: '攤販集中區', kind: '夜市' });
    expect(moeaMarketKind('市場夜市攤販集中區', '早市')).toEqual({ legal: '攤販集中區', kind: '夜市' });
    expect(moeaMarketKind('鳳林夜市', '早市')).toEqual({ legal: '合法夜市', kind: '夜市' });
    expect(moeaMarketKind('東大門', ' 夜市 ')).toEqual({ legal: '合法夜市', kind: '夜市' });
    expect(moeaMarketKind('三民民有零售市場', '早市')).toEqual({ legal: '民有市場', kind: '民有市場' });
    expect(moeaMarketKind('中山市場', '早夜市')).toEqual({ legal: '公有市場', kind: '公有市場' });
  });

  it('各鄉鎮都有的名稱前面補鄉鎮名（原名當別名）；改名的錯字不當別名；只讀這個縣市的列', () => {
    const miaoli = readCounty('10005');
    const markets = miaoli.candidates.filter((c) => c.dataset === '59855');
    expect(markets.map((c) => [c.name, c.aliases, c.district, c.address, c.legal, c.kind])).toEqual([
      ['三義第一公有零售市場', ['第一公有零售市場'], '三義鄉', '苗栗縣三義鄉廣盛村新生路30號', '公有市場', '公有市場'],
      ['公館公有零售市場', [], '公館鄉', '苗栗縣公館鄉館中村12鄰近光路75、77、79、81號', '公有市場', '公有市場'],
      ['大同路攤販集中場', [], '苑裡鎮', '苗栗縣苑裡鎮大同路(為公路至建國路)', '攤販集中區', '市集場地'],
      ['南苗臨時攤販集中場', [], '苗栗市', '苗栗市米市街、文昌街、博愛街內', '攤販集中區', '市集場地'],
      ['通霄公有零售市場', [], '通霄鎮', '苗栗縣通霄鎮通東里仁愛路1巷', '公有市場', '公有市場'],
      ['中山市場', [], '頭份市', '苗栗縣頭份市和平里中山路146號', '公有市場', '公有市場'],
    ]);
    for (const c of markets) {
      expect(c).toMatchObject({ sessions: [], coords: null, phone: null });
      expect(c.source.url).toBe('https://data.gov.tw/dataset/59855');
    }
    expect(miaoli.skipped).toEqual([]);
    expect(miaoli.notes).toEqual([]);
  });

  it('縣市欄寫「台」、名稱與地址寫「台東市」也讀得到；名稱改成「臺東市」，地址原文不動', () => {
    const taitung = readCounty('10014').candidates.filter((c) => c.dataset === '59855');
    expect(taitung.map((c) => [c.name, c.district, c.address, c.legal, c.kind])).toEqual([
      ['臺東市第一公有零售市場', '臺東市', '台東縣台東市正氣路261號', '公有市場', '公有市場'],
      ['鹿野攤販集中場', '鹿野鄉', '台東縣鹿野鄉中華路一段439號', '攤販集中區', '市集場地'],
    ]);
  });

  it('看不出鄉鎮的不收、寫原因；名稱補不了鄉鎮名就照原文；備註寫進審核紀錄', () => {
    const rc = rcOf('10005');
    const out = moeaMarkets().read(
      [row('苗栗縣', '第二公有零售市場', '某處'), row('苗栗縣', '某某市場', ''), row('苗栗縣', '', '苗栗市某路1號')],
      rc,
    );
    expect(out.candidates).toEqual([]);
    expect(out.skipped).toEqual([
      { dataset: '59855', name: '第二公有零售市場', reason: '地址看不出是哪個鄉鎮市區（某處）' },
      { dataset: '59855', name: '某某市場', reason: '地址看不出是哪個鄉鎮市區（空白）' },
    ]);
    const changhua = moeaMarkets().read(
      [row('彰化縣', '埔心鄉公有零售市場', '彰化縣埔心鄉義民村員鹿路2段600號', '其他', '全聯超市')],
      rcOf('10007'),
    );
    expect(changhua.candidates.map((c) => [c.name, c.district])).toEqual([['埔心鄉公有零售市場', '埔心鄉']]);
    expect(changhua.notes).toEqual([{ dataset: '59855', name: '埔心鄉公有零售市場', note: '備註：全聯超市' }]);
  });

  it('縣市錯字寫在地址裡（花蓮縣豐濱鄉寫成「花年縣」）：換回來之後看得出鄉鎮', () => {
    const out = moeaMarkets().read([row('花蓮縣', '豐濱公有零售市場', '花年縣豐濱鄉民族街20號', '全日')], rcOf('10015'));
    expect(out.candidates.map((c) => [c.name, c.district, c.address])).toEqual([['豐濱公有零售市場', '豐濱鄉', '花蓮縣豐濱鄉民族街20號']]);
  });

  it('營業時間寫了時刻的做成營業時段：當作每天、每段都加備註；兩段的拆兩段；只寫「早市」「全日」的不做（不猜時刻）', () => {
    const shape = (raw: string) => moeaMarketSessions(raw).map((s) => [s.sessionType, s.recurrence, s.opensAt, s.closesAt]);
    // 屏東縣的寫法（時沒有補零）
    expect(shape('6:00-10:00')).toEqual([['早市', '每天', '06:00', '10:00']]);
    expect(shape('15:00-19:00')).toEqual([['黃昏市場', '每天', '15:00', '19:00']]);
    expect(shape('5:00-20:00')).toEqual([['日間市場', '每天', '05:00', '20:00']]);
    // 石光見公有零售市場：早上一段、下午一段，中間用點隔開
    expect(shape('7:00-11:00.15:00-19:00')).toEqual([
      ['早市', '每天', '07:00', '11:00'],
      ['黃昏市場', '每天', '15:00', '19:00'],
    ]);
    // 雲林縣的寫法：「全日」後面括號寫時刻
    expect(shape('全日(08:00-20:00)')).toEqual([['日間市場', '每天', '08:00', '20:00']]);
    expect(shape('全日（05:00-17:00）')).toEqual([['日間市場', '每天', '05:00', '17:00']]);
    // 宜蘭縣羅東鎮的寫法：四位數、沒有冒號（第九十包漏了這 2 列，第九十一包補；ADR-0017 補充十九）
    expect(shape('0500-2200')).toEqual([['日間市場', '每天', '05:00', '22:00']]);
    expect(shape('0400-1900')).toEqual([['日間市場', '每天', '04:00', '19:00']]);
    for (const vague of ['早市', '全日', '早市.晚市', '夜市', '黃昏市場', '']) expect(moeaMarketSessions(vague)).toEqual([]);
    // 清單沒寫營業日：每段都提醒使用者向管理單位確認
    const two = moeaMarketSessions('7:00-11:00.15:00-19:00');
    expect(two.map((s) => s.note)).toEqual([MOEA_MARKET_NO_DAYS_NOTE, MOEA_MARKET_NO_DAYS_NOTE]);
    expect(MOEA_MARKET_NO_DAYS_NOTE).toContain('沒寫營業日');
  });
});

describe('各縣市的對照表', () => {
  it('只有經濟部清單的縣市都用兩份清單：夜市清單在前（同一個地方的名稱、類型取夜市清單的）', () => {
    for (const code of ALL_MOEA_CODES) {
      expect(COUNTY_DATASETS[code]).toBe(MOEA_ONLY_DATASETS[code]);
      expect(COUNTY_DATASETS[code]?.map((d) => d.id)).toEqual(['95760', '59855']);
    }
    expect(Object.keys(MOEA_ONLY_DATASETS).sort()).toEqual([...ALL_MOEA_CODES].sort());
    expect(MOEA_TOILET_CODES.filter((c) => !TOILET_ONLY_COUNTIES.includes(c))).toEqual([]);
  });

  it('新竹縣：竹北市三個攤販集中場併進同地址的公有零售市場（名稱當別名）；新埔的「第一公有零售市場」補鎮名', () => {
    const { merged } = readCounty('10004');
    expect(merged.venues.map((v) => [v.name, v.aliases, v.district, v.addresses, v.legal, v.kind])).toEqual([
      ['仁義公有零售市場', ['仁義攤販集中場'], '竹北市', ['新竹縣竹北市仁義路129號'], '公有市場', '公有市場'],
      ['竹北公有零售市場', ['竹北攤販集中場'], '竹北市', ['新竹縣竹北市仁愛街45號旁'], '公有市場', '公有市場'],
      ['新社公有零售市場', ['新社攤販集中場'], '竹北市', ['新竹縣竹北市華興一街160號'], '公有市場', '公有市場'],
      ['新埔第一公有零售市場', ['第一公有零售市場'], '新埔鎮', ['新竹縣新埔鎮中正路359巷'], '公有市場', '公有市場'],
    ]);
    expect(Object.keys(HSINCHU_COUNTY_MARKETS.matchNames ?? {})).toHaveLength(3);
  });

  it('南投縣：中興新村補上南投市、名稱有錯字的不收、埔里的「市場夜市攤販集中區」併進經濟部夜市清單的魚市場夜市', () => {
    const { candidates, skipped, merged } = readCounty('10008');
    expect(skipped).toEqual([{ dataset: '59855', name: '兒十二鐵架市場', reason: expect.stringContaining('名稱看起來有錯字') }]);
    const chung = candidates.filter((c) => c.name.startsWith('中興新村'));
    expect(chung.map((c) => [c.name, c.district, c.address])).toEqual([
      ['中興新村光明市場', '南投市', '南投縣南投市中興新村光明一路60號'],
      ['中興新村第一市場', '南投市', '南投縣南投市中興新村光華2路13號'],
      ['中興新村第三市場', '南投市', '南投市中興新村光榮西路13號'],
    ]);
    const fish = byName(merged.venues, '魚市場夜市');
    expect(fish).toMatchObject({ aliases: ['市場夜市攤販集中區'], district: '埔里鎮', legal: '合法夜市', kind: '夜市', datasets: ['95760', '59855'] });
    // 同地址的「漁市攤販集中區」（早市）是另一個場地，不併
    expect(byName(merged.venues, '漁市攤販集中區')).toMatchObject({ legal: '攤販集中區', kind: '市集場地', datasets: ['59855'] });
  });

  it('苗栗縣：三義夜市的地址把村名放前面 → 用整個廣盛村估計位置', () => {
    const { merged } = readCounty('10005');
    const sanyi = byName(merged.venues, '三義鄉休閒文化生活圈');
    expect(sanyi.addresses).toEqual(['三義鄉廣盛村(水尾溪河川加蓋停車場及周邊區域)']);
    expect(nationalPlans(sanyi, ctxOf('10005')).map((p) => p.plan)).toEqual([{ kind: 'village', district: '三義鄉', village: '廣盛村' }]);
  });

  it('臺東縣：四維夜市的「四維路段」照清單的介紹改寫成四維路一段（中華路一段至臨海路一段）→ 路段估計', () => {
    const { merged } = readCounty('10014');
    const siwei = byName(merged.venues, '四維夜市');
    expect(siwei).toMatchObject({ district: '臺東市', addresses: ['臺東縣臺東市四維路一段(中華路一段至臨海路一段)'], kind: '夜市' });
    const plans = nationalPlans(siwei, ctxOf('10014')).map((p) => p.plan);
    expect(plans.map((p) => p.kind)).toEqual(['segment']);
    const plan = plans[0];
    if (plan?.kind !== 'segment') throw new Error('不是路段');
    expect([plan.on.label, plan.from.label, plan.to.label]).toEqual(['四維路一段', '中華路一段', '臨海路一段']);
  });

  it('雲林縣：不用對照表；營業時間寫了時刻的做成營業時段（當作每天、加備註），沒有時刻的不做；兩個「第一公有零售市場」各補鎮名', () => {
    const { defs, candidates, skipped, notes } = readCounty('10009');
    expect(defs.map((d) => d.overrides)).toEqual([undefined, undefined]);
    const markets = candidates.filter((c) => c.dataset === '59855');
    expect(markets.map((c) => [c.name, c.aliases, c.district, c.address, c.legal, c.kind])).toEqual([
      ['油車公有零售市場', [], '二崙鄉', '雲林縣二崙鄉油車村文化路61巷10號', '公有市場', '公有市場'],
      ['斗南鎮中興夜市', [], '斗南鎮', '雲林縣斗南鎮明昌中興段', '合法夜市', '夜市'],
      ['北港第一公有零售市場', ['第一公有零售市場'], '北港鎮', '雲林縣北港鎮中山路142號', '公有市場', '公有市場'],
      ['斗六第一公有零售市場', ['第一公有零售市場'], '斗六市', '雲林縣斗六市三民路82號、中華路131號', '公有市場', '公有市場'],
      ['雲林溪攤販臨時集中場', [], '斗六市', '雲林縣斗六市雲林溪', '攤販集中區', '市集場地'],
      ['東勢公有零售市場', [], '東勢鄉', '雲林縣東勢鄉東勢東路市場巷12-1號', '公有市場', '公有市場'],
    ]);
    // 「全日(08:00-20:00)」取括號裡的時間、當作每天（備註寫明）；「夜市」「早市.晚市」「午市」沒有時刻：不做
    expect(markets.map((c) => [c.name, c.sessions.map((x) => [x.sessionType, x.recurrence, x.opensAt, x.closesAt])])).toEqual([
      ['油車公有零售市場', [['日間市場', '每天', '08:00', '20:00']]],
      ['斗南鎮中興夜市', []],
      ['北港第一公有零售市場', []],
      ['斗六第一公有零售市場', []],
      ['雲林溪攤販臨時集中場', []],
      ['東勢公有零售市場', [['日間市場', '每天', '05:00', '17:00']]],
    ]);
    for (const c of markets) for (const x of c.sessions) expect(x.note).toBe(MOEA_MARKET_NO_DAYS_NOTE);
    expect(skipped).toEqual([]);
    expect(notes).toEqual([]);
  });

  it('雲林縣：斗南中興夜市兩份清單併成一個（營業時段取夜市清單的）；地址只寫地段、溪名的估不出位置（要手動，不猜）', () => {
    const { merged } = readCounty('10009');
    const night = byName(merged.venues, '斗南鎮中興夜市');
    expect(night).toMatchObject({ district: '斗南鎮', legal: '合法夜市', kind: '夜市', datasets: ['95760', '59855'], sessionDataset: '95760' });
    expect(night.sessions.map((s) => [s.sessionType, s.recurrence, s.opensAt, s.closesAt])).toEqual([['夜市', '每週六', '17:00', '23:00']]);
    // 「明昌中興段」是地段不是路、「雲林溪」是溪名：拆不出路名也拆不出村里
    expect(nationalPlans(night, ctxOf('10009'))).toEqual([]);
    expect(nationalPlans(byName(merged.venues, '雲林溪攤販臨時集中場'), ctxOf('10009'))).toEqual([]);
    // 對照：東勢的「東勢東路市場巷12-1號」拆得出東勢東路（門牌檔沒有市場巷，就用整條路估計）
    const dongshi = nationalPlans(byName(merged.venues, '東勢公有零售市場'), ctxOf('10009')).map((p) => p.plan);
    expect(dongshi).toEqual([{ kind: 'numbered', street: expect.objectContaining({ parts: expect.objectContaining({ street: '東勢東路', area: '市場巷' }) }), village: null }]);
  });

  it('花蓮縣：「第一零售市場」（沒寫公有）也補鎮名；「公有零售○○市場」照原文；慶豐市場的地址補上「三段」', () => {
    const { candidates, skipped, notes } = readCounty('10015');
    const markets = candidates.filter((c) => c.dataset === '59855');
    expect(markets.map((c) => [c.name, c.aliases, c.district, c.address, c.legal, c.kind])).toEqual([
      ['花蓮縣東大門攤販集中區', [], '花蓮市', '花蓮縣花蓮市重慶路572號', '攤販集中區', '夜市'],
      ['公有零售復興市場', [], '花蓮市', '花蓮市復興街31-1號', '公有市場', '公有市場'],
      ['慶豐市場', [], '吉安鄉', '花蓮縣吉安鄉慶豐村中山路三段473號', '公有市場', '公有市場'],
      ['慢城公園美食街', [], '鳳林鎮', '花蓮縣鳳林鎮鎮民廣場旁', '公有市場', '公有市場'],
      ['玉里第一零售市場', ['第一零售市場'], '玉里鎮', '花蓮縣玉里鎮和平路73號', '公有市場', '公有市場'],
      ['玉水圳臨時攤販集中區', [], '玉里鎮', '花蓮縣玉里鎮玉水圳上', '攤販集中區', '市集場地'],
    ]);
    expect(skipped).toEqual([]);
    expect(notes).toEqual([]);
    // 別的縣市沒寫公有的名稱照舊（「中山市場」不是各鄉鎮都有的名稱，不補鎮名）
    expect(readCounty('10005').candidates.find((c) => c.name.endsWith('中山市場'))?.name).toBe('中山市場');
  });

  it('花蓮縣：東大門兩份清單併成一個（名稱取夜市清單的）；瑞穗週二夜市照介紹寫成路口 → 路口估計；美食街、玉水圳要手動', () => {
    const { merged } = readCounty('10015');
    const east = byName(merged.venues, '花蓮東大門夜市');
    expect(east).toMatchObject({
      aliases: ['花蓮縣東大門攤販集中區'],
      district: '花蓮市',
      legal: '合法夜市',
      kind: '夜市',
      datasets: ['95760', '59855'],
      sessionDataset: '95760',
    });
    expect(east.sessions.map((s) => [s.sessionType, s.recurrence, s.opensAt, s.closesAt])).toEqual([['夜市', '每天', '17:00', '22:00']]);
    const ruisui = byName(merged.venues, '瑞穗週二夜市');
    expect(ruisui.addresses).toEqual(['瑞穗鄉瑞美村中強路(民權東路口)']);
    const plans = nationalPlans(ruisui, ctxOf('10015')).map((p) => p.plan);
    expect(plans.map((p) => p.kind)).toEqual(['intersection']);
    const plan = plans[0];
    if (plan?.kind !== 'intersection') throw new Error('不是路口');
    expect([plan.a.label, plan.b.label, plan.village]).toEqual(['中強路', '民權東路', '瑞美村']);
    // 「鎮民廣場旁」「玉水圳上」拆不出路名也拆不出村里
    expect(nationalPlans(byName(merged.venues, '慢城公園美食街'), ctxOf('10015'))).toEqual([]);
    expect(nationalPlans(byName(merged.venues, '玉水圳臨時攤販集中區'), ctxOf('10015'))).toEqual([]);
  });

  it('彰化縣：超市在用的埔心鄉公有零售市場不收（不收的列不另寫備註）；民有市場照名稱分類；「中正巷15號」照原文收', () => {
    const { candidates, skipped, notes } = readCounty('10007');
    expect(skipped).toEqual([{ dataset: '59855', name: '埔心鄉公有零售市場', reason: expect.stringContaining('備註寫「全聯超市」') }]);
    expect(notes).toEqual([]);
    expect(candidates.map((c) => [c.dataset, c.name, c.district, c.address, c.legal, c.kind])).toEqual([
      ['59855', '福安公有零售市場', '秀水鄉', '彰化縣秀水鄉中正巷15號', '公有市場', '公有市場'],
      ['59855', '鹿港鎮早市攤販集中市場', '鹿港鎮', '彰化縣鹿港鎮中山路、博愛路與海浴路交界口', '攤販集中區', '市集場地'],
      ['59855', '民有綜合零售市場', '員林市', '彰化縣員林市南昌路39號', '民有市場', '民有市場'],
    ]);
    // 「全日」沒寫星期：不猜每天
    for (const c of candidates) expect(c.sessions).toEqual([]);
  });

  it('彰化縣：鹿港早市「中山路、博愛路與海浴路交界口」→ 路口估計（取前兩條路）', () => {
    const { merged } = readCounty('10007');
    const plans = nationalPlans(byName(merged.venues, '鹿港鎮早市攤販集中市場'), ctxOf('10007')).map((p) => p.plan);
    expect(plans.map((p) => p.kind)).toEqual(['intersection']);
    const plan = plans[0];
    if (plan?.kind !== 'intersection') throw new Error('不是路口');
    expect([plan.a.label, plan.b.label, plan.village]).toEqual(['中山路', '博愛路', null]);
  });

  it('金門縣：地址錯字改正（少美→沙美、烈與鄉→烈嶼鄉）、名稱有錯字的不收', () => {
    const { candidates, skipped } = readCounty('09020');
    expect(candidates.map((c) => [c.name, c.district, c.address])).toEqual([
      ['金湖公有零售市場', '金湖鎮', '金門縣金湖鎮黃海路90-5號'],
      ['沙美市場', '金沙鎮', '金門縣金沙鎮沙美市場'],
      ['東林市場', '烈嶼鄉', '金門縣烈嶼鄉東林'],
    ]);
    expect(skipped).toEqual([{ dataset: '59855', name: '東門臨的原攤販集中區', reason: expect.stringContaining('名稱看起來有錯字') }]);
  });

  it('基隆市：地址沒寫區的照收（區是 null，寫備註：區用公廁資料所在的區）；寫了區的照用；果菜批發市場不收', () => {
    const { candidates, skipped, notes } = readCounty('10017');
    expect(candidates.map((c) => [c.dataset, c.name, c.district, c.address, c.kind])).toEqual([
      ['95760', '八斗子夜市', '中正區', '北寧路217號旁空地', '夜市'],
      ['59855', '信義公有零售市場', null, '基隆市信二路204號', '公有市場'],
      ['59855', '七堵公有零售市場', '七堵區', '基隆市七堵區南興路37號', '公有市場'],
    ]);
    expect(skipped).toEqual([{ dataset: '59855', name: '果菜批發市場', reason: expect.stringContaining('批發市場') }]);
    expect(notes).toEqual([
      { dataset: '59855', name: '信義公有零售市場', note: '地址沒寫區（基隆市信二路204號），區用公廁資料所在的區' },
    ]);
    // 沒有設定的縣市，地址看不出區的照舊不收（只有基隆市照收）
    const other = moeaMarkets().read([row('基隆市', '信義公有零售市場', '基隆市信二路204號')], rcOf('10017'));
    expect(other.candidates).toEqual([]);
    expect(other.skipped).toEqual([{ dataset: '59855', name: '信義公有零售市場', reason: '地址看不出是哪個鄉鎮市區（基隆市信二路204號）' }]);
  });

  it('宜蘭縣：喜互惠在用的兩個不收；東門夜間臨時攤販集中區併進夜市清單的東門觀光夜市', () => {
    const { skipped, merged } = readCounty('10002');
    expect(skipped.map((s) => [s.name, s.reason])).toEqual([
      ['五結公有零售市場', expect.stringContaining('喜互惠')],
      ['壯圍公有零售市場', expect.stringContaining('喜互惠')],
    ]);
    expect(byName(merged.venues, '東門觀光夜市')).toMatchObject({
      aliases: ['東門夜間臨時攤販集中區'],
      district: '宜蘭市',
      kind: '夜市',
      datasets: ['95760', '59855'],
    });
    expect(merged.venues.map((v) => v.name)).toEqual(['東門觀光夜市', '蘇澳公有零售市場']);
  });

  it('嘉義縣：蒜頭公有零售市場的地址補上六腳鄉；屏東縣：家具行在用的不收、寫了時刻的做成營業時段', () => {
    const chiayi = readCounty('10010');
    expect(chiayi.candidates.map((c) => [c.name, c.district, c.address])).toEqual([
      ['蒜頭公有零售市場', '六腳鄉', '嘉義縣六腳鄉蒜頭村111號'],
    ]);
    const pingtung = readCounty('10013');
    expect(pingtung.skipped.map((s) => [s.name, s.reason])).toEqual([['潮州第三公有零售市場', expect.stringContaining('家具行')]]);
    expect(
      pingtung.candidates.map((c) => [c.dataset, c.name, c.district, c.sessions.map((x) => [x.sessionType, x.recurrence, x.opensAt, x.closesAt, x.note])]),
    ).toEqual([
      ['95760', '瑞光夜市', '屏東市', []],
      ['59855', '內埔東勢公有零售市場', '內埔鄉', [['早市', '每天', '06:00', '10:00', MOEA_MARKET_NO_DAYS_NOTE]]],
    ]);
  });

  it('澎湖縣：已廢止的湖西攤販集中場不收；連江縣：只有一列，區照地址', () => {
    const penghu = readCounty('10016');
    expect(penghu.skipped.map((s) => [s.name, s.reason])).toEqual([['湖西攤販集中場', expect.stringContaining('已廢止')]]);
    expect(penghu.candidates.map((c) => [c.name, c.district, c.legal])).toEqual([['赤崁攤販集中場', '白沙鄉', '攤販集中區']]);
    const matsu = readCounty('09007');
    expect(matsu.candidates.map((c) => [c.name, c.district, c.address])).toEqual([
      ['介壽獅子公有零售市場臨時市場', '南竿鄉', '連江縣南竿鄉介壽村'],
    ]);
  });

  it('地址對照表：地址裡找不到要換的字（資料集改了寫法）就停下來，不默默失效', () => {
    const fixed = [row('南投縣', '中興新村光明市場', '南投縣南投市中興新村光明一路60號')];
    expect(() => moeaMarkets(NANTOU_MARKETS).read(fixed, rcOf('10008'))).toThrow(
      `${MOEA_MARKETS_LABEL}：「中興新村光明市場」的地址「南投縣南投市中興新村光明一路60號」裡沒有「南投縣中興新村」`,
    );
  });

  it('各縣市的對照表都對得到資料；少一筆就列出來（轉檔會停）', () => {
    for (const code of ALL_MOEA_CODES) {
      const { defs, candidates, skipped } = readCounty(code);
      expect(staleOverrides([...candidates, ...skipped], defs)).toEqual([]);
    }
    const nantou = readCounty('10008');
    const rows = [...nantou.candidates, ...nantou.skipped].filter((r) => r.name !== '兒十二鐵架市場');
    expect(staleOverrides(rows, nantou.defs)).toEqual([`${MOEA_MARKETS_LABEL}的「兒十二鐵架市場」對不到 59855 的任何一筆`]);
    const miaoli = readCounty('10005');
    expect(staleOverrides(miaoli.candidates.filter((c) => c.dataset === '59855'), miaoli.defs)).toEqual([
      '經濟部夜市地址對照表（MIAOLI_NIGHT_MARKET_FIX）的「三義鄉休閒文化生活圈」對不到 95760 的任何一筆',
    ]);
  });
});

describe('門牌檔的欄位（只有經濟部清單的縣市：欄名照官方檔案第一列）', () => {
  /** 用 59855 的讀法做一個場地（只有地址），再照那個縣市的門牌設定比對 */
  function locate(code: string, address: string, lines: readonly string[], { transform: useTransform = true } = {}) {
    const rc = rcOf(code);
    const read = moeaMarkets().read([row(rc.ctx.name, '門牌測試市場', address)], rc);
    const venue = mergeCandidates(read.candidates, ['59855'], rc.ctx).venues[0];
    if (!venue) throw new Error(`「${address}」讀不出場地`);
    const columns = DOORPLATE_COLUMNS[code];
    if (!columns) throw new Error(`${code} 沒有門牌欄位設定`);
    const transform = useTransform ? doorplateLineTransform(columns, rc.ctx.region) : null;
    const m = createDoorplateMatcher(nationalDoorplateTargets([venue], rc.ctx), doorplateFormat(rc.ctx, columns));
    for (const l of lines) m.consume(transform ? transform(l) : l);
    const scan = m.result();
    const located = locateNational(venue, scan, rc.ctx);
    return { scan, located, inDistrict: (ctx: CountyContext, name: string) => located !== null && districtAt(rc.boundaries, located) === ctx.districts.find((d) => d.name === name)?.code };
  }

  it('新竹縣：「號」欄的「號」寫成「I-」（「１３９I-二樓」＝139號二樓），讀之前換回來', () => {
    const lines = [
      '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街或路段,地區,巷,弄,號,橫座標,縱座標',
      '10004,1000401,中崙里,5,光明九路,,,,１３９I-二樓,250873.54,2746469.84',
    ];
    const { scan, located, inDistrict } = locate('10004', '新竹縣竹北市光明九路139號', lines);
    expect(scan.headerProblem).toBeNull();
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '竹北市' });
    expect(inDistrict(ctxOf('10004'), '竹北市')).toBe(true);
    // 不換的話對不到（「１３９I-二樓」看不出是 139 號）
    expect(locate('10004', '新竹縣竹北市光明九路139號', lines, { transform: false }).located).toBeNull();
  });

  it('苗栗縣（街路段欄叫「街、路段」）', () => {
    const { located, inDistrict } = locate('10005', '苗栗縣苗栗市中山路1號', [
      '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街、路段,地區,巷,弄,號,橫座標,縱座標',
      '10005,1000501,上苗里,2,中山路,,,,１號,232155.242,2718147.088',
    ]);
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '苗栗市' });
    expect(inDistrict(ctxOf('10005'), '苗栗市')).toBe(true);
    expect(doorplateLineTransform(DOORPLATE_COLUMNS['10005']!, ctxOf('10005').region)).toBeNull();
  });

  it('南投縣：區欄寫區名不是代碼（開頭有 BOM）；沒有路名的「市場巷20-2號」對到門牌', () => {
    const { scan, located, inDistrict } = locate('10008', '南投縣名間鄉市場巷20-2號', [
      '﻿省市縣市,鄉鎮市區,村里,鄰,街或路段,地區,巷,弄,號,橫座標,縱座標',
      '南投縣,名間鄉,南雅村,5,,市場巷,,,２０之２號,219727.89,2637005.07',
    ]);
    expect(scan.headerProblem).toBeNull();
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '名間鄉' });
    expect(inDistrict(ctxOf('10008'), '名間鄉')).toBe(true);
  });

  it('雲林縣（街路段欄叫「街_路段」；官方檔案是 xlsx，轉成 CSV 再讀）', () => {
    const { scan, located, inDistrict } = locate('10009', '雲林縣土庫鎮越港里仁美街290號', [
      '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街_路段,地區,巷,弄,號,橫座標,縱座標',
      '10009,1000905,越港里,4,仁美街,,,,２９０號,188095.668,2619075.13',
    ]);
    expect(scan.headerProblem).toBeNull();
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '土庫鎮' });
    expect(inDistrict(ctxOf('10009'), '土庫鎮')).toBe(true);
    expect(doorplateLineTransform(DOORPLATE_COLUMNS['10009']!, ctxOf('10009').region)).toBeNull();
  });

  it('彰化縣（街路段欄叫「街、路段」、區碼 8 碼；官方檔案是 Big5，轉成 UTF-8 再讀）：「臨」字頭的臨時門牌不當成同號', () => {
    const header = '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街、路段,地區,巷,弄,號,橫座標,縱座標';
    const real = '10007,10007100,民生里,4,中正路,,,,３４４號,206591.32,2650248.66';
    // 臨時門牌放前面、座標故意差很遠：讀成 344 號的話位置會跑掉
    const temporary = '10007,10007100,民生里,4,中正路,,,,臨３４４號,209310.67,2665209.68';
    const { scan, located, inDistrict } = locate('10007', '彰化縣員林市中正路344號', [header, temporary, real]);
    expect(scan.headerProblem).toBeNull();
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '員林市' });
    expect(located?.lat).toBeCloseTo(23.9563, 3);
    expect(located?.lng).toBeCloseTo(120.5735, 3);
    expect(inDistrict(ctxOf('10007'), '員林市')).toBe(true);
    expect(doorplateLineTransform(DOORPLATE_COLUMNS['10007']!, ctxOf('10007').region)).toBeNull();
    // 只有臨時門牌：對不到（不猜）
    expect(locate('10007', '彰化縣員林市中正路344號', [header, temporary]).located).toBeNull();
  });

  it('臺東縣（號欄叫「號樓」、座標欄叫「橫坐標」「縱坐標」）', () => {
    const { located, inDistrict } = locate('10014', '臺東縣臺東市中山路313號', [
      '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街、路段,地區,巷,弄,號樓,橫坐標,縱坐標',
      '10014,1001401,中山里,18,中山路,,,,３１３號,265466.876,2517167.127',
    ]);
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '臺東市' });
    expect(inDistrict(ctxOf('10014'), '臺東市')).toBe(true);
  });

  it('花蓮縣（欄名和臺北市門牌檔相同）', () => {
    const { scan, located, inDistrict } = locate('10015', '花蓮縣吉安鄉慶豐村中山路三段473號', [
      '\uFEFF省市縣市代碼,鄉鎮市區代碼,村里,鄰,街路段,地區,巷,弄,號,橫座標,縱座標',
      '10015,1001505,慶豐村,57,中山路三段,,,,４７３號,307555.23,2652959.1',
    ]);
    expect(scan.headerProblem).toBeNull();
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '吉安鄉' });
    expect(inDistrict(ctxOf('10015'), '吉安鄉')).toBe(true);
    // 沒寫路段的原文對不到（所以對照表要補「三段」）
    expect(locate('10015', '花蓮縣吉安鄉慶豐村中山路473號', ['省市縣市代碼,鄉鎮市區代碼,村里,鄰,街路段,地區,巷,弄,號,橫座標,縱座標', '10015,1001505,慶豐村,57,中山路三段,,,,４７３號,307555.23,2652959.1']).located).toBeNull();
    expect(doorplateLineTransform(DOORPLATE_COLUMNS['10015']!, ctxOf('10015').region)).toBeNull();
  });

  it('金門縣：英文欄名、每格有引號、座標是 TWD97 119 度分帶（換錯中央經線會落到海裡）', () => {
    const { scan, located, inDistrict } = locate('09020', '金門縣金湖鎮黃海路90-5號', [
      'CountyCode,TownCode,Village,Neighborhood,Road,Area,Lane,Alley,HouseNumber,XCoordinate,YCoordinate',
      '"09020","0902003","山外里","006","黃海路","","","","90之5號","190528.015","2704046.228"',
    ]);
    expect(scan.headerProblem).toBeNull();
    expect(located).toMatchObject({ method: 'doorplate_exact', district: '金湖鎮' });
    expect(located?.lng).toBeCloseTo(118.41, 1);
    expect(inDistrict(ctxOf('09020'), '金湖鎮')).toBe(true);
  });

  it('區名 → 區（南投縣的區欄）：只認這個縣市的全名（台／臺都可以），其他寫法不猜', () => {
    const nantou = ctxOf('10008');
    expect(districtOfDoorplateName(nantou, '名間鄉')).toBe('名間鄉');
    expect(districtOfDoorplateName(nantou, ' 南投市 ')).toBe('南投市');
    expect(districtOfDoorplateName(nantou, '名間')).toBeNull();
    expect(districtOfDoorplateName(nantou, '10008040')).toBeNull();
    expect(districtOfDoorplateName(ctxOf('10014'), '台東市')).toBe('臺東市');
    expect(districtOfDoorplateName(nantou, '臺東市')).toBeNull();
  });

  it('某一欄的固定錯字逐行換掉：標題列記欄位、有引號的格照樣換、沒有那個字或找不到欄就原樣', () => {
    const fix = createCellReplacer(['號'], 'I-', '號');
    expect(fix('村里,號,橫座標')).toBe('村里,號,橫座標');
    expect(fix('中崙里,１３９I-之３,250873.54')).toBe('中崙里,１３９號之３,250873.54');
    expect(fix('"中崙里","１I-","1"')).toBe('中崙里,１號,1');
    expect(fix('中崙里,１號,250873.54')).toBe('中崙里,１號,250873.54');
    expect(fix('I-里,１號,1')).toBe('I-里,１號,1');
    const missing = createCellReplacer(['號'], 'I-', '號');
    expect(missing('村里,門牌')).toBe('村里,門牌');
    expect(missing('中崙里,１I-')).toBe('中崙里,１I-');
  });

  it('每個縣市都有門牌欄位設定（座標系：金門 119 度分帶，其他 121 度）', () => {
    for (const code of MOEA_CODES) expect(DOORPLATE_COLUMNS[code]).toBeDefined();
    expect(MOEA_CODES.map((c) => DOORPLATE_COLUMNS[c]?.crs)).toEqual(['twd97', 'twd97', 'twd97', 'twd97', 'twd97', 'twd97', 'twd97', 'twd97-119']);
    expect(DOORPLATE_COLUMNS['10008']?.districtBy).toBe('name');
    expect(DOORPLATE_COLUMNS['10004']?.numberFix).toEqual({ from: 'I-', to: '號' });
  });
});
