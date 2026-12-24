/**
 * 新北市：市場處網站「公有零售市場」的讀法（newtaipei.ts 的 NTPC_PUBLIC_MARKETS）與合併的離線測試。
 *
 * RECORDS 的 46 列是 2026-12-11 從市場處網站 46 個市場頁抄下來的原文（標題、地址、攤數、營業時間、頁面網址），
 * 順序照清單頁；最後兩列（「測試公有零售市場」「某市場」）是測試用的假資料。清冊（125863、125838）的幾列也是原文。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type SessionDraft } from '../../taichung/drafts';
import { COUNTY_DATASETS } from '../counties';
import { type DatasetDef, MON_OFF, staleOverrides } from '../datasets';
import {
  type Candidate,
  NATIONAL_FOLDERS,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  countyContext,
  mergeCandidates,
  parseDistrictBoundaries,
} from '../national';
import {
  NTPC_PUBLIC_MARKETS,
  NTPC_PUBLIC_MARKET_LIST_URL,
  NTPC_PUBLIC_MARKET_PAGES,
  NTPC_PUBLIC_MARKET_SKIP,
  ntpcMarketSessions,
  ntpcPageDistrict,
} from '../newtaipei';
import { type NationalPin, estimateWithPins, matchPins } from '../pins';

const TODAY = '2026-12-11';
const NEW_TAIPEI = countyContext('65000');
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const BOUNDARIES = parseDistrictBoundaries(SEED, '65000');
const rc = { ctx: NEW_TAIPEI, boundaries: BOUNDARIES };
const PAGE = (id: number, chk: string) => `https://www.newtaipeimarket.ntpc.gov.tw/tc/mapDetail.aspx?mid=26&id=${id}&chk=${chk}`;
const GUESS = '市場處只寫營業時間、沒寫休市日（本站當作每天），請向管理單位確認';

/** 市場處網站整理出來的 JSON（頁面原文；順序照清單頁） */
const RECORDS: Record<string, string>[] = [
  { title: '五股公有零售市場', address: '新北市五股區工商路3號', stalls: '104', hours: '上午7點至下午7點，每週一休市 榮獲經濟部111-112年度優良市集 5 星認證，113年度 4 星認證', url: PAGE(53, '25abfed3-e259-4655-9479-4afefb7e8186') },
  { title: '秀豐公有零售市場(原黃昏攤集場)', address: '新北市汐止火車站旁台鐵橋下', stalls: '', hours: '下午3時至晚上8時 榮獲經濟部104年度優良市集 3 星認證、106年度優良市集 4 星認證及品牌市集認證', url: PAGE(45, 'd6f04b9a-998b-4ed3-ae62-885b4358d7dc') },
  { title: '汐止中正公有零售市場', address: '新北市汐止區中正路206號', stalls: '74', hours: '上午7點至下午1點，每週一休市', url: PAGE(48, 'ae108e46-fdcb-488b-a970-495227359cc4') },
  { title: '瑞芳美食廣場', address: '新北市瑞芳區民生街35巷2號', stalls: '41', hours: '上午6點至下午9點，每月最後一周的星期一休市 榮獲經濟部111年度優良市集 5 星認證', url: PAGE(14, 'c61fbadc-012a-4497-9439-d9073c3fd815') },
  { title: '鶯歌公有零售市場', address: '新北市鶯歌區建國路108號', stalls: '美食廣場23攤、傳統早市118攤', hours: '【2樓美食廣場】上午11點(部分攤位7點) 至晚上8點，每週一休市 【1樓及B1早市】上午8點至下午1點，每週一休市', url: PAGE(10, '622431df-03d0-4e83-b0cb-33872dfd9d48') },
  { title: '後埔公有零售市場', address: '新北市板橋區大華街5號', stalls: '48', hours: '上午8點至下午1點，每週一休市', url: PAGE(29, '7e6f21fc-50f0-4a74-9f2f-74678d723ad3') },
  { title: '麗林公有零售市場', address: '新北市林口區公園路59號', stalls: '', hours: '24小時', url: PAGE(19, 'fd8b45af-ca94-4caa-8357-5e41b1b7821d') },
  { title: '林森攤販集中場', address: '汐止國道高速公路高架橋下（15K+265至15K+397處）', stalls: '', hours: '上午7時至下午1時 榮獲經濟部105、106年度優良市集 2 星認證', url: PAGE(44, '72d28e60-2030-4040-80d8-825d09de1528') },
  { title: '中央公有零售市場', address: '新北市新店區中央5街60號', stalls: '18', hours: '上午10點至晚上8點 榮獲經濟部107年度優良市集 3星認證', url: PAGE(42, '6eca4501-2cf9-4e97-877b-c961e743acf1') },
  { title: '光明公有零售市場', address: '新北市三重區重安街70號', stalls: '86', hours: '上午8點至下午2點，每週一休市', url: PAGE(26, 'aec39e36-9040-427e-b027-2c7ade1c44a2') },
  { title: '淡水中正美食廣場', address: '新北市淡水區中正路115號', stalls: '27', hours: '週一至週五上午11點至下午8點，每週四休市，週六上午11點至下午9點 榮獲經濟部105、106年度優良市集 2 星認證', url: PAGE(16, '10ca6d18-8dbb-4557-a787-b93b7f993979') },
  { title: '瑞芳第一公有零售市場', address: '新北市瑞芳區明燈路3段2號', stalls: '172', hours: '上午6點至中午12點，每週一休市', url: PAGE(13, '95cc58bd-40d3-4530-86b7-dccf553cbbab') },
  { title: '澳底公有零售市場', address: '新北市貢寮區仁愛路79號', stalls: '17', hours: '上午5點至中午12點，每週一休市', url: PAGE(11, '9876ff24-f66e-4ca5-b55e-90311a6f0484') },
  { title: '萬里公有零售市場', address: '新北市萬里區瑪鋉路261號', stalls: '32', hours: '上午5點至下午1點，每週一休市。', url: PAGE(5, '3a8c66c3-906d-44a8-8504-eea7b0d84eda') },
  { title: '金山第一公有零售市場', address: '新北市金山區中山路188號', stalls: '138', hours: '上午6點至下午1點，每週一休市 榮獲經濟部105、106年度優良市集 2 星認證', url: PAGE(3, 'cdcc7b46-501e-4c9c-9016-8911936e7cc0') },
  { title: '深坑公有零售市場', address: '新北市深坑區平埔街22巷8號', stalls: '', hours: '上午8時至下午11時', url: PAGE(15, 'dbfdb196-a2b3-4169-a065-1b0512b3bd82') },
  { title: '中庄公有零售市場', address: '新北市八里區中山路1段109號', stalls: '', hours: '上午8點至下午11點', url: PAGE(50, 'fb27b478-8aa8-44d8-bf39-db440491f185') },
  { title: '安康公有零售市場', address: '新北市新店區安康路2段120號', stalls: '', hours: '上午8點至晚上11點', url: PAGE(43, '7f36a4f7-6590-4fe4-b91f-8ba15045a2a4') },
  { title: '礁溪公有零售市場', address: '新北市三峽區光明路71號', stalls: '', hours: '24小時', url: PAGE(40, '8a79358f-3f8c-4460-bd25-25be336ac71f') },
  { title: '和平街臨時攤販集中區', address: '新北市中和區和平街89號', stalls: '', hours: '下午2點至下午7點', url: PAGE(35, '8551ce58-551c-45ef-aadf-e97e4d501227') },
  { title: '土城公有零售市場', address: '新北市土城區中正路18號', stalls: '79', hours: '上午6點至下午1點，下午4點至下午6點，每週一休市', url: PAGE(31, '15721fde-9dbe-4c7c-9f95-1ce13d17725a') },
  { title: '頂埔公有零售市場', address: '新北市土城區中州路28巷30號', stalls: '', hours: '上午8點至晚上11點', url: PAGE(30, '8226f78e-443d-4c9a-a5d4-d67307fe38f4') },
  { title: '長安公有零售市場', address: '新北市蘆洲區長安街96號', stalls: '', hours: '上午8點至下午11點', url: PAGE(23, 'd4bd668c-feca-4fd6-b121-b50e0bc4fd8e') },
  { title: '下庄公有零售市場', address: '新北市八里區舊城路19號', stalls: '53', hours: '上午8點至下午1點，下午4點至6點，每週一休市 八里區-下庄公有零售市場', url: PAGE(6, '0d6c6624-4d90-4206-afaf-37a9ffcf3be9') },
  { title: '淡水中山公有零售市場', address: '新北市淡水區中山路77號', stalls: '', hours: '上午7點至下午1點，每週一休市 榮獲經濟部105、106年度優良市集 1 星認證', url: PAGE(2, 'f498b0c5-7375-496a-afd1-93088286fa34') },
  { title: '金龍公有零售市場', address: '新北市汐止區中興路250號', stalls: '128', hours: '上午7點至下午1點，每週一休市。 榮獲經濟部103、104、106年度優良市集 3 星認證', url: PAGE(47, '38966bfa-ab0d-41a8-b368-a4e8c236785e') },
  { title: '汐止觀光攤集區（觀光夜市）', address: '新北市汐止區水源路一段至新興路之台鐵橋下', stalls: '', hours: '下午5時至晚上11時 榮獲經濟部104、106年度優良市集 3 星認證', url: PAGE(46, '55ded5df-bef7-4ed1-92a8-258d1b4e6c6a') },
  { title: '保安攤販集中區', address: '新北市樹林區保安街一段14巷', stalls: '', hours: '【早市】上午6點至中午12點、【夜市】下午3點至晚上12點，每周一休市', url: PAGE(9, '5b7c443c-1eff-4131-83c9-baae18facec9') },
  { title: '碧潭公有零售市場', address: '新北市新店區新店路159號', stalls: '24', hours: '上午7點至12點，每週一休市', url: PAGE(41, '6c63bb06-7d44-4fca-8fc4-fc188fda3787') },
  { title: '蘆洲公有零售市場（蘆洲美食廣場）', address: '新北市蘆洲區成功路160號', stalls: '23', hours: '上午10點至下午2點、下午5點至下午8點，每週一休市 榮獲經濟部104、106年度優良市集 2 星認證', url: PAGE(22, '1ecabfff-0ffe-4e82-aa2d-b3d0d6a120c3') },
  { title: '永平公有零售市場', address: '新北市蘆洲區永平街1號', stalls: '39', hours: '上午6點至下午2點，每週一休市 榮獲經濟部105年度優良市集 3 星認證', url: PAGE(20, '004ca102-bfaf-4b4d-88dd-c96d2e1af5a4') },
  { title: '厚德公有零售市場(原忠厚公有零售市場)', address: '新北市汐止區樟樹一路137巷26號', stalls: '102', hours: '上午7點至下午1點，每週一休市 榮獲經濟部105、106年度優良市集 1 星認證', url: PAGE(49, '6327450e-e9b0-4d72-8f88-bf5a80ce3c64') },
  { title: '新莊第一公有零售市場', address: '新北市新莊區新莊路315號', stalls: '301', hours: '上午4點至中午12點，每週一休市 榮獲經濟部105、106年度優良市集 1星認證', url: PAGE(8, '55817a9c-70a5-4e1d-b9e2-d2031bf12263') },
  { title: '湳興公有零售市場', address: '新北市板橋區中興路63號', stalls: '145', hours: '上午5點至中午12點，每週一休市', url: PAGE(28, '5b4bff49-207c-4c76-b017-c20884207127') },
  { title: '林口東勢公有零售市場', address: '新北市林口區麗園一街35號', stalls: '', hours: '上午7點至下午2點，每週一休市 榮獲經濟部111-113年度優良市集 4 星認證', url: PAGE(18, '49562242-54f7-4b4e-857d-9aa5180b624a') },
  { title: '雙溪公有零售市場', address: '新北市雙溪區太平路50號', stalls: '', hours: '上午5點至下午2點，每週一公休', url: PAGE(12, '4b8c01d2-0108-4061-90ed-7151f9e06dd8') },
  { title: '林口公有零售市場', address: '新北市林口區林口里林口路15號', stalls: '40', hours: '上午6點至下午2點，每週一休市 榮獲經濟部111年度優良市集 5 星認證', url: PAGE(17, '25cb05e5-a87a-4d44-b836-c2d7317a57a5') },
  { title: '泰山公有零售市場', address: '新北市泰山區全興路212號', stalls: '216', hours: '上午6點至下午4點，每月排定一日(週一)休市 榮獲經濟部103、104、106年度優良市集 4 星認證及105年度品牌市集認證', url: PAGE(7, '648eb6ec-8ce7-446f-945b-590b1a41d765') },
  { title: '中央公有零售市場', address: '新北市三重區中央北路26號', stalls: '54', hours: '【早市】上午7點至下午1點 生鮮肉品、蔬果、素食、貢丸、衣物、多肉植物等 【外店鋪熟食】上午9點至晚上11點 滷味、甜甜圈、飲品、簡餐等，每周一休市', url: PAGE(24, '49b48234-3e7b-4e8a-8cee-00f1b8c95812') },
  { title: '萬里野柳臨時賣店區', address: '野柳里港東路攤販街2號（野柳風景特定區海洋地質公園前）', stalls: '', hours: '上午9時至下午5時 榮獲經濟部105年度優良市集 2 星認證', url: PAGE(4, '2538ddfb-c400-4b11-9110-cb45d7188f6b') },
  { title: '重新公有零售市場', address: '新北市三重區重新路一段87-6號', stalls: '22', hours: '上午7點至下午10點，每週一休市', url: PAGE(25, '34a1d3f8-2e43-4aaa-b8c9-61339b05770c') },
  { title: '三峽區公有零售市場', address: '新北市三峽區民生街186號', stalls: '180', hours: '1、2樓上午7點至下午1點，3樓上午7點至下午4點，每週一休市 榮獲經濟部105、106年度優良市集 4 星認證及106年度品牌市集認證', url: PAGE(39, '428ab4a2-56f6-4e56-bdb2-c1f2b2389b8b') },
  { title: '民享公有零售市場', address: '新北市中和區民享街37號', stalls: '118', hours: '上午8點至下午2點，每週一休市 榮獲經濟部106年度優良市集 1 星認證', url: PAGE(32, 'c67cef89-8332-49b0-a8e9-022e89c8f461') },
  { title: '枋寮公有零售市場', address: '新北市中和區中和路74號', stalls: '113', hours: '上午8點至下午2點，每週一休市 榮獲經濟部106年度優良市集 3 星認證', url: PAGE(33, '8fb97a3d-527e-4276-a886-7f835a4cc24f') },
  { title: '永安公有零售市場', address: '新北市永和區安樂路431號', stalls: '155', hours: '上午6點至下午2點，每週一休市 榮獲經濟部104、106年度優良市集 3 星認證', url: PAGE(36, 'a95e9e76-3f4b-4e68-b15d-70ea968d0aa8') },
  { title: '溪洲公有零售市場', address: '新北市永和區勵行街42-1號', stalls: '37', hours: '上午6點至下午2點，每週一休市 榮獲經濟部106年度優良市集 1 星認證', url: PAGE(38, 'e7b3c34b-7dac-4d31-b4ef-e4888265433f') },
  // 以下是測試用的假資料：對照表沒有的頁面、看不出區的頁面
  { title: '測試公有零售市場', address: '新北市板橋區測試路1號', stalls: '', hours: '上午7點至下午1點', url: PAGE(99, '00000000-0000-0000-0000-000000000000') },
  { title: '某市場', address: '外星路1號', stalls: '', hours: '上午7點至下午1點', url: PAGE(98, '00000000-0000-0000-0000-000000000001') },
];

const recordOf = (title: string, address?: string): Record<string, string> => {
  const r = RECORDS.find((x) => x.title === title && (!address || x.address === address));
  if (!r) throw new Error(`測試資料沒有 ${title}`);
  return r;
};

/** 時段 → 一行文字（「早市 每天（週一公休） 08:00–13:00（備註）」） */
const line = (s: SessionDraft) => `${s.sessionType} ${s.recurrence} ${s.opensAt}–${s.closesAt}${s.note ? `（${s.note}）` : ''}`;
const summary = (c: Pick<Candidate, 'district' | 'name' | 'sessions'>) => `${c.district}｜${c.name}｜${c.sessions.map(line).join('；')}`;
const auto = (hours: string) => ntpcMarketSessions(hours).sessions.map(line);

describe('市場頁的營業時間（ntpcMarketSessions）', () => {
  it('「上午X點至下午Y點，每週一休市」：週一公休；得獎紀錄不讀；句點、「公休」「周」都認', () => {
    expect(auto('上午7點至下午1點，每週一休市 榮獲經濟部105、106年度優良市集 1 星認證')).toEqual([`早市 ${MON_OFF} 07:00–13:00`]);
    expect(auto('上午5點至下午1點，每週一休市。')).toEqual([`早市 ${MON_OFF} 05:00–13:00`]);
    expect(auto('上午5點至下午2點，每週一公休')).toEqual([`早市 ${MON_OFF} 05:00–14:00`]);
    expect(auto('上午7點至下午1點，每周一休市')).toEqual([`早市 ${MON_OFF} 07:00–13:00`]);
    expect(auto('上午7點至下午10點，每週一休市')).toEqual([`日間市場 ${MON_OFF} 07:00–22:00`]);
  });

  it('「至12點」「至中午12點」是中午（不是午夜）', () => {
    expect(auto('上午7點至12點，每週一休市')).toEqual([`早市 ${MON_OFF} 07:00–12:00`]);
    expect(auto('上午4點至中午12點，每週一休市 榮獲經濟部105、106年度優良市集 1星認證')).toEqual([`早市 ${MON_OFF} 04:00–12:00`]);
  });

  it('一天兩段：早市＋黃昏市場；「下午4點至6點」的 6 點也是下午；頁面後面多寫的字不影響', () => {
    expect(auto('上午6點至下午1點，下午4點至下午6點，每週一休市')).toEqual([
      `早市 ${MON_OFF} 06:00–13:00`,
      `黃昏市場 ${MON_OFF} 16:00–18:00`,
    ]);
    expect(auto('上午8點至下午1點，下午4點至6點，每週一休市 八里區-下庄公有零售市場')).toEqual([
      `早市 ${MON_OFF} 08:00–13:00`,
      `黃昏市場 ${MON_OFF} 16:00–18:00`,
    ]);
    expect(auto('上午10點至下午2點、下午5點至下午8點，每週一休市 榮獲經濟部104、106年度優良市集 2 星認證')).toEqual([
      `早市 ${MON_OFF} 10:00–14:00`,
      `黃昏市場 ${MON_OFF} 17:00–20:00`,
    ]);
  });

  it('沒寫休市日：當作每天，備註寫清楚是推定的', () => {
    expect(auto('下午3時至晚上8時 榮獲經濟部104年度優良市集 3 星認證、106年度優良市集 4 星認證及品牌市集認證')).toEqual([
      `黃昏市場 每天 15:00–20:00（${GUESS}）`,
    ]);
    expect(auto('上午9時至下午5時 榮獲經濟部105年度優良市集 2 星認證')).toEqual([`日間市場 每天 09:00–17:00（${GUESS}）`]);
  });

  it('各樓層、部分攤位、每月排定、星期範圍：不自動轉，要照頁面整理進對照表', () => {
    for (const hours of [
      recordOf('鶯歌公有零售市場').hours,
      recordOf('泰山公有零售市場').hours,
      recordOf('瑞芳美食廣場').hours,
      recordOf('淡水中正美食廣場').hours,
      recordOf('三峽區公有零售市場').hours,
      recordOf('中央公有零售市場', '新北市三重區中央北路26號').hours,
      recordOf('保安攤販集中區').hours,
    ]) {
      const r = ntpcMarketSessions(hours ?? '');
      expect(r.sessions).toEqual([]);
      expect(r.problem).toContain('要照頁面整理進對照表（NTPC_PUBLIC_MARKET_PAGES）');
    }
  });

  it('看不懂的不猜：24 小時、兩個休市日、「週一休息」、空白', () => {
    expect(ntpcMarketSessions('24小時')).toEqual({ sessions: [], problem: '營業時間「24小時」看不懂' });
    expect(ntpcMarketSessions('上午7點至下午1點，每週一、四休市').problem).toBe('營業時間「上午7點至下午1點，每週一、四休市」看不懂');
    expect(ntpcMarketSessions('上午7點至下午1點，週一休息').problem).toBe('營業時間「上午7點至下午1點，週一休息」看不懂');
    expect(ntpcMarketSessions(' ')).toEqual({ sessions: [], problem: '頁面沒寫營業時間' });
  });
});

describe('頁面的區（ntpcPageDistrict）', () => {
  it('地址開頭的區：三重區、新店區的「中央公有零售市場」分得開', () => {
    expect(ntpcPageDistrict('新北市三重區中央北路26號', '中央公有零售市場', NEW_TAIPEI)).toBe('三重區');
    expect(ntpcPageDistrict('新北市新店區中央5街60號', '中央公有零售市場', NEW_TAIPEI)).toBe('新店區');
  });

  it('地址沒寫「○○區」：找地址裡的區名，再找標題', () => {
    expect(ntpcPageDistrict('新北市汐止火車站旁台鐵橋下', '秀豐公有零售市場(原黃昏攤集場)', NEW_TAIPEI)).toBe('汐止區');
    expect(ntpcPageDistrict('汐止國道高速公路高架橋下（15K+265至15K+397處）', '林森攤販集中場', NEW_TAIPEI)).toBe('汐止區');
    expect(ntpcPageDistrict('野柳里港東路攤販街2號（野柳風景特定區海洋地質公園前）', '萬里野柳臨時賣店區', NEW_TAIPEI)).toBe('萬里區');
  });

  it('看不出來回傳 null', () => {
    expect(ntpcPageDistrict('外星路1號', '某市場', NEW_TAIPEI)).toBeNull();
  });
});

describe('新北市：市場處網站「公有零售市場」', () => {
  const out = NTPC_PUBLIC_MARKETS.read(RECORDS, rc);

  it('35 頁對到 36 個 App 場地，全部只補營業時段（不新增場地）；時段照頁面', () => {
    expect(out.candidates.map(summary)).toEqual([
      `五股區｜五股公有零售市場｜日間市場 ${MON_OFF} 07:00–19:00`,
      `汐止區｜汐止秀豐市場｜黃昏市場 每天 15:00–20:00（${GUESS}）`,
      '瑞芳區｜瑞芳美食廣場｜日間市場 每天 06:00–21:00（每月最後一週的週一休市）',
      `鶯歌區｜鶯歌公有市場｜早市 ${MON_OFF} 08:00–13:00（1 樓及地下一樓早市）`,
      `鶯歌區｜鶯歌美食廣場｜日間市場 ${MON_OFF} 11:00–20:00（2 樓美食廣場；部分攤位上午 7 點開始）`,
      `板橋區｜後埔公有市場｜早市 ${MON_OFF} 08:00–13:00`,
      `汐止區｜汐止林森攤集區｜早市 每天 07:00–13:00（${GUESS}）`,
      `三重區｜光明公有市場｜早市 ${MON_OFF} 08:00–14:00`,
      '淡水區｜中正美食廣場｜日間市場 每週一、二、三、五 11:00–20:00（週四休市；市場處沒寫週日有沒有營業，請向管理單位確認）；' +
        '日間市場 每週六 11:00–21:00',
      `瑞芳區｜第一公有市場｜早市 ${MON_OFF} 06:00–12:00`,
      `貢寮區｜澳底公有市場｜早市 ${MON_OFF} 05:00–12:00`,
      `萬里區｜萬里公有市場｜早市 ${MON_OFF} 05:00–13:00`,
      `中和區｜和平街攤販集中區｜黃昏市場 每天 14:00–19:00（${GUESS}）`,
      `土城區｜土城公有零售市場｜早市 ${MON_OFF} 06:00–13:00；黃昏市場 ${MON_OFF} 16:00–18:00`,
      `八里區｜下庄公有市場｜早市 ${MON_OFF} 08:00–13:00；黃昏市場 ${MON_OFF} 16:00–18:00`,
      `淡水區｜中山公有零售市場｜早市 ${MON_OFF} 07:00–13:00`,
      `汐止區｜金龍公有市場｜早市 ${MON_OFF} 07:00–13:00`,
      `樹林區｜樹林保安攤集區｜早市 ${MON_OFF} 06:00–12:00（早市）；夜市 ${MON_OFF} 15:00–00:00（夜市）`,
      `新店區｜碧潭公有市場｜早市 ${MON_OFF} 07:00–12:00`,
      `蘆洲區｜蘆洲公有市場｜早市 ${MON_OFF} 10:00–14:00；黃昏市場 ${MON_OFF} 17:00–20:00`,
      `蘆洲區｜永平公有市場｜早市 ${MON_OFF} 06:00–14:00`,
      `汐止區｜厚德公有市場｜早市 ${MON_OFF} 07:00–13:00`,
      `新莊區｜第一公有市場｜早市 ${MON_OFF} 04:00–12:00`,
      `板橋區｜湳興公有市場｜早市 ${MON_OFF} 05:00–12:00`,
      `林口區｜東勢公有市場｜早市 ${MON_OFF} 07:00–14:00`,
      `雙溪區｜雙溪公有市場｜早市 ${MON_OFF} 05:00–14:00`,
      `林口區｜林口公有市場｜早市 ${MON_OFF} 06:00–14:00`,
      '泰山區｜泰山公有市場｜日間市場 每天 06:00–16:00（每月排定一個週一休市（哪一天請向管理單位確認））',
      `三重區｜中央公有市場｜早市 ${MON_OFF} 07:00–13:00（早市：生鮮肉品、蔬果、素食、貢丸、衣物、多肉植物等）；` +
        `日間市場 ${MON_OFF} 09:00–23:00（外店鋪熟食：滷味、甜甜圈、飲品、簡餐等）`,
      `萬里區｜萬里野柳攤集區｜日間市場 每天 09:00–17:00（${GUESS}）`,
      `三重區｜重新公有市場｜日間市場 ${MON_OFF} 07:00–22:00`,
      `三峽區｜三峽公有市場｜早市 ${MON_OFF} 07:00–13:00（1、2 樓）；日間市場 ${MON_OFF} 07:00–16:00（3 樓）`,
      `中和區｜民享公有市場｜早市 ${MON_OFF} 08:00–14:00`,
      `中和區｜枋寮公有市場｜早市 ${MON_OFF} 08:00–14:00`,
      `永和區｜永安公有市場｜早市 ${MON_OFF} 06:00–14:00`,
      `永和區｜溪洲公有市場｜早市 ${MON_OFF} 06:00–14:00`,
    ]);
    expect(out.candidates.every((c) => c.enrichOnly === true && c.dataset === 'ntpc-market')).toBe(true);
    expect(out.candidates.flatMap((c) => c.sessions)).toHaveLength(43);
  });

  it('不收的 11 頁寫原因；對照表沒有的頁面、看不出區的也列在審核紀錄', () => {
    expect(out.skipped.map((s) => s.name)).toEqual([
      '汐止區汐止中正公有零售市場',
      '林口區麗林公有零售市場',
      '新店區中央公有零售市場',
      '金山區金山第一公有零售市場',
      '深坑區深坑公有零售市場',
      '八里區中庄公有零售市場',
      '新店區安康公有零售市場',
      '三峽區礁溪公有零售市場',
      '土城區頂埔公有零售市場',
      '蘆洲區長安公有零售市場',
      '汐止區汐止觀光攤集區（觀光夜市）',
      '板橋區測試公有零售市場',
      '某市場',
    ]);
    const reason = (name: string) => out.skipped.find((s) => s.name === name)?.reason;
    // 清冊寫超市、市場處的頁面寫 18 個攤位：轉檔照舊不收，場地由第一百二十七包另外寫入
    expect(reason('新店區中央公有零售市場')).toContain('另外用第一百二十七包寫入（場地「新店中央公有零售市場」');
    expect(reason('新店區安康公有零售市場')).toBe(
      '開放資料清冊（125863）的類型是「超市」，不是攤販擺攤的市場，App 沒有收（營業時間也和超市一樣）',
    );
    expect(reason('金山區金山第一公有零售市場')).toContain('App 的「金山中繼公有市場」在仁愛路50號');
    expect(reason('汐止區汐止觀光攤集區（觀光夜市）')).toContain('App 已經有經濟部夜市清單的營業時段');
    expect(reason('板橋區測試公有零售市場')).toContain('對照表沒有這一頁');
    expect(reason('某市場')).toBe('看不出是哪一區（地址：外星路1號）');
  });

  it('一個市場一個資料來源（那一頁）；鶯歌的兩個場地出處是同一頁', () => {
    const find = (district: string, name: string) => out.candidates.find((c) => c.district === district && c.name === name);
    expect(find('新莊區', '第一公有市場')?.source).toEqual({
      kind: 'official_site',
      title: '新北市政府市場處「公有零售市場」：新莊第一公有零售市場',
      publisher: '新北市政府市場處',
      url: PAGE(8, '55817a9c-70a5-4e1d-b9e2-d2031bf12263'),
    });
    expect(find('瑞芳區', '第一公有市場')?.source.url).toBe(PAGE(13, '95cc58bd-40d3-4530-86b7-dccf553cbbab'));
    expect(find('鶯歌區', '鶯歌公有市場')?.source).toEqual(find('鶯歌區', '鶯歌美食廣場')?.source);
    expect(find('鶯歌區', '鶯歌美食廣場')?.source.title).toBe('新北市政府市場處「公有零售市場」：鶯歌公有零售市場');
    expect(NTPC_PUBLIC_MARKETS.source.url).toBe(NTPC_PUBLIC_MARKET_LIST_URL);
  });

  it('攤數只記在審核紀錄（App 沒有對應欄位）；營業時間都看得懂', () => {
    expect(out.notes.find((n) => n.name === '鶯歌區鶯歌公有零售市場')?.note).toBe(
      '市場處頁面：攤數美食廣場23攤、傳統早市118攤（App 沒有對應欄位，只記在這裡）',
    );
    expect(out.notes.filter((n) => !n.note.startsWith('市場處頁面：攤數'))).toEqual([]);
  });

  it('頁面的營業時間改了：對照表照舊寫法整理的時段不套用，審核紀錄列出來', () => {
    const changed = { ...recordOf('三峽區公有零售市場'), hours: '1、2樓上午7點至下午1點，3樓上午7點至下午5點，每週一休市' };
    const r = NTPC_PUBLIC_MARKETS.read([changed], rc);
    expect(r.candidates.map(summary)).toEqual(['三峽區｜三峽公有市場｜']);
    expect(r.notes[0]?.note).toBe(
      '營業時間改了（現在：「1、2樓上午7點至下午1點，3樓上午7點至下午5點，每週一休市」；對照表照的是' +
        '「1、2樓上午7點至下午1點，3樓上午7點至下午4點，每週一休市」），要重新整理對照表，這次沒有營業時段',
    );
  });

  it('自動轉看不懂的頁面：審核紀錄列出來、沒有營業時段；網址不是市場處的頁面不收', () => {
    const odd = NTPC_PUBLIC_MARKETS.read([{ ...recordOf('後埔公有零售市場'), hours: '24小時' }], rc);
    expect(odd.candidates.map(summary)).toEqual(['板橋區｜後埔公有市場｜']);
    expect(odd.notes.map((n) => n.note)).toEqual(['營業時間「24小時」看不懂，沒有營業時段', '市場處頁面：攤數48（App 沒有對應欄位，只記在這裡）']);
    const badUrl = NTPC_PUBLIC_MARKETS.read([{ ...recordOf('後埔公有零售市場'), url: 'http://example.com/a' }], rc);
    expect(badUrl.candidates).toEqual([]);
    expect(badUrl.skipped).toEqual([
      { dataset: 'ntpc-market', name: '板橋區後埔公有零售市場', reason: '頁面網址不是市場處網站的市場頁（http://example.com/a）' },
    ]);
  });

  it('對照表：整理了時段的頁面都記下原文；頁面不重複、不收的不在對照表裡', () => {
    for (const p of NTPC_PUBLIC_MARKET_PAGES) {
      const hasSessions = p.venues.map((v) => v.sessions !== undefined);
      expect([p.title, hasSessions.every((x) => x === (p.hoursAsOf !== undefined))]).toEqual([p.title, true]);
    }
    const keys = [...NTPC_PUBLIC_MARKET_PAGES, ...NTPC_PUBLIC_MARKET_SKIP].map((p) => `${p.district}${p.title}`);
    expect(new Set(keys).size).toBe(keys.length);
    const venues = NTPC_PUBLIC_MARKET_PAGES.flatMap((p) => p.venues.map((v) => `${p.district}${v.name}`));
    expect(new Set(venues).size).toBe(venues.length);
  });
});

/** 清冊的幾列（原文；125863 的編號欄本來就有 tab）：125863 的「第一公有市場」新莊區、瑞芳區各一個 */
const MARKET_ROWS: Record<string, string>[] = [
  { item: '8\t', name: '土城公有零售市場', county: '新北市', countycode: '65000', town: '土城區', areacode: '65000130', address: '新北市土城區中正路18號', phone: '(02)29410176', types: '早市及黃昏市場' },
  { item: '28\t', name: '泰山公有市場', county: '新北市', countycode: '65000', town: '泰山區', areacode: '65000160', address: '新北市泰山區全興路212號', phone: '(02)29004000', types: '早市' },
  { item: '31\t', name: '中正美食廣場', county: '新北市', countycode: '65000', town: '淡水區', areacode: '65000100', address: '新北市淡水區中正路115號', phone: '(02)26219669', types: '美食廣場' },
  { item: '37\t', name: '第一公有市場', county: '新北市', countycode: '65000', town: '新莊區', areacode: '65000050', address: '新北市新莊區新莊路315號', phone: '(02)29926228', types: '早市' },
  { item: '38\t', name: '第一公有市場', county: '新北市', countycode: '65000', town: '瑞芳區', areacode: '65000120', address: '新北市瑞芳區明燈路三段2號', phone: '(02)84974251', types: '早市' },
  { item: '42\t', name: '保安攤販集中區', county: '新北市', countycode: '65000', town: '樹林區', areacode: '65000070', address: '保安街一段14巷 ', phone: '(02)26846492', types: '早市' },
  { item: '47\t', name: '鶯歌公有市場', county: '新北市', countycode: '65000', town: '鶯歌區', areacode: '65000080', address: '新北市鶯歌區建國路108號1樓、B1樓', phone: '(02)26780352', types: '早市' },
  { item: '48\t', name: '鶯歌美食廣場', county: '新北市', countycode: '65000', town: '鶯歌區', areacode: '65000080', address: '新北市鶯歌區建國路108號2樓', phone: '(02)26780352', types: '美食廣場' },
];
const STALL_ZONE_ROWS: Record<string, string>[] = [
  { item: '2', 'public_open－air_market': '汐止秀豐市場(攤集區)', county: '新北市', countycode: '65000', town: '汐止區', areacode: '65000110', address: '新北市汐止火車站旁台鐵橋下', phone: '(02)86462231', types: '黃昏市場' },
  { item: '4', 'public_open－air_market': '樹林保安攤集區', county: '新北市', countycode: '65000', town: '樹林區', areacode: '65000070', address: '新北市樹林區保安街一段14巷內', phone: '(02)26846492', types: '早市' },
];

const datasetOf = (id: string): DatasetDef => {
  const d = COUNTY_DATASETS['65000']?.find((x) => x.id === id);
  if (!d) throw new Error(`新北市沒有資料集 ${id}`);
  return d;
};

describe('新北市的合併：清冊的場地補上市場處的營業時段', () => {
  const zones = datasetOf('125838').read(STALL_ZONE_ROWS, rc);
  const markets = datasetOf('125863').read(MARKET_ROWS, rc);
  const pages = datasetOf('ntpc-market').read(RECORDS, rc);
  const order = COUNTY_DATASETS['65000']?.map((d) => d.id) ?? [];
  const merged = mergeCandidates([...zones.candidates, ...markets.candidates, ...pages.candidates], order, NEW_TAIPEI);
  const find = (district: string, name: string) => merged.venues.find((v) => v.district === district && v.name === name);

  it('順序：兩份清冊、市場處夜市、市場處市場頁（只補營業時段）、經濟部夜市清單', () => {
    expect(order).toEqual(['125838', '125863', 'ntpc-night', 'ntpc-market', '95760', 'ntpc-roster', 'ntpc-vendor']);
  });

  it('場地只有清冊的；市場頁對不到清冊場地的不新增（列在只補資料、沒對上的）', () => {
    expect(merged.venues.map((v) => `${v.district}${v.name}`)).toEqual([
      '汐止區汐止秀豐市場',
      '樹林區樹林保安攤集區',
      '土城區土城公有零售市場',
      '泰山區泰山公有市場',
      '淡水區中正美食廣場',
      '新莊區第一公有市場',
      '瑞芳區第一公有市場',
      '鶯歌區鶯歌公有市場',
      '鶯歌區鶯歌美食廣場',
    ]);
    expect(merged.unmatched).toHaveLength(36 - 9);
    expect(merged.unmatched.every((c) => c.dataset === 'ntpc-market')).toBe(true);
  });

  it('新莊區、瑞芳區的「第一公有市場」各自拿到自己那一頁的時段（出處也是那一頁）', () => {
    expect(find('新莊區', '第一公有市場')?.sessions.map(line)).toEqual([`早市 ${MON_OFF} 04:00–12:00`]);
    expect(find('新莊區', '第一公有市場')?.sessionSource?.url).toBe(PAGE(8, '55817a9c-70a5-4e1d-b9e2-d2031bf12263'));
    expect(find('瑞芳區', '第一公有市場')?.sessions.map(line)).toEqual([`早市 ${MON_OFF} 06:00–12:00`]);
    expect(find('瑞芳區', '第一公有市場')?.sessionSource?.url).toBe(PAGE(13, '95cc58bd-40d3-4530-86b7-dccf553cbbab'));
  });

  it('場地的名稱、合法性、類型照清冊；時段來自市場頁', () => {
    expect(find('樹林區', '樹林保安攤集區')).toMatchObject({ legal: '攤販集中區', kind: '市集場地', sessionDataset: 'ntpc-market' });
    expect(find('樹林區', '樹林保安攤集區')?.sessions.map(line)).toEqual([
      `早市 ${MON_OFF} 06:00–12:00（早市）`,
      `夜市 ${MON_OFF} 15:00–00:00（夜市）`,
    ]);
    expect(find('鶯歌區', '鶯歌美食廣場')).toMatchObject({ legal: '公有市場', kind: '公有市場', sessionDataset: 'ntpc-market' });
    expect(find('汐止區', '汐止秀豐市場')?.datasets).toEqual(['125838', 'ntpc-market']);
  });

  it('對照表都對得到資料；頁面改了標題、App 改了名稱、不收的頁面不見了，都列出來（轉檔會停）', () => {
    const rows = [...pages.candidates, ...pages.skipped];
    expect(staleOverrides(rows, [NTPC_PUBLIC_MARKETS])).toEqual([]);
    // 瑞芳第一的頁面不見了：新莊區也有「第一公有市場」，只比名稱會看不出來
    const without = NTPC_PUBLIC_MARKETS.read(
      RECORDS.filter((r) => r.title !== '瑞芳第一公有零售市場' && r.title !== '麗林公有零售市場'),
      rc,
    );
    expect(staleOverrides([...without.candidates, ...without.skipped], [NTPC_PUBLIC_MARKETS])).toEqual([
      '市場處公有零售市場對照表（NTPC_PUBLIC_MARKET_PAGES、NTPC_PUBLIC_MARKET_SKIP）的「瑞芳區第一公有市場」對不到 ntpc-market 的任何一筆',
      '市場處公有零售市場對照表（NTPC_PUBLIC_MARKET_PAGES、NTPC_PUBLIC_MARKET_SKIP）的「林口區麗林公有零售市場」對不到 ntpc-market 的任何一筆',
    ]);
  });

  it('時段 CSV：一頁一份（出處是那一頁）；每一種營業日、跨午夜、備註都過 App 的匯入檢查', () => {
    // 寫入包第八包的位置（正式資料庫）：這裡只是讓場地有位置、輸出得了時段 CSV
    const pins: NationalPin[] = [
      { name: '汐止秀豐市場', district: '汐止區', lng: 121.659057, lat: 25.066446, error_m: 50, basis: '測試' },
      { name: '樹林保安攤集區', district: '樹林區', lng: 121.428033, lat: 24.993108, error_m: 50, basis: '測試' },
      { name: '土城公有零售市場', district: '土城區', lng: 121.44301, lat: 24.975074, error_m: 50, basis: '測試' },
      { name: '泰山公有市場', district: '泰山區', lng: 121.433653, lat: 25.056131, error_m: 50, basis: '測試' },
      { name: '中正美食廣場', district: '淡水區', lng: 121.439751, lat: 25.170015, error_m: 50, basis: '測試' },
      { name: '第一公有市場', district: '新莊區', lng: 121.453021, lat: 25.034225, error_m: 50, basis: '測試' },
      { name: '第一公有市場', district: '瑞芳區', lng: 121.808896, lat: 25.10777, error_m: 50, basis: '測試' },
      { name: '鶯歌公有市場', district: '鶯歌區', lng: 121.35336, lat: 24.954299, error_m: 50, basis: '測試' },
      { name: '鶯歌美食廣場', district: '鶯歌區', lng: 121.35336, lat: 24.954299, error_m: 50, basis: '測試' },
    ];
    const { byVenue, problems } = matchPins(pins, merged.venues);
    expect(problems).toEqual([]);
    const outcomes = classifyOutcomes(merged.venues, () => null, estimateWithPins(() => null, byVenue, BOUNDARIES), BOUNDARIES, NEW_TAIPEI);
    const files = buildNationalFiles(outcomes, NEW_TAIPEI).filter((f) => f.folder === NATIONAL_FOLDERS.estimatedSessions);
    expect(files.map((f) => [f.fileName, f.rows.length - 1])).toEqual([
      ['新北市政府市場處「公有零售市場」：保安攤販集中區.csv', 2],
      ['新北市政府市場處「公有零售市場」：土城公有零售市場.csv', 2],
      ['新北市政府市場處「公有零售市場」：新莊第一公有零售市場.csv', 1],
      ['新北市政府市場處「公有零售市場」：泰山公有零售市場.csv', 1],
      ['新北市政府市場處「公有零售市場」：淡水中正美食廣場.csv', 2],
      ['新北市政府市場處「公有零售市場」：瑞芳第一公有零售市場.csv', 1],
      ['新北市政府市場處「公有零售市場」：秀豐公有零售市場(原黃昏攤集場).csv', 1],
      ['新北市政府市場處「公有零售市場」：鶯歌公有零售市場.csv', 2],
    ]);
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
  });
});
