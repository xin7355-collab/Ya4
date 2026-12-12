/**
 * 新北市：集合攤販名冊（newtaipei.ts 的 NTPC_VENDOR_ROSTER）與市場處網站「集合攤販」頁（NTPC_VENDOR_PAGES）的離線測試。
 *
 * ROSTER 的 46 列是永和區公所 2025-11-18 公告的「新北市集合攤販名冊」原文（對照表用到的 39 列，加上地址寫法各不相同的
 * 7 列）；PAGES 的 14 列是 2026-12-12 從市場處網站「集合攤販」板橋區、新店區兩頁抄下來的原文。
 * 「外星區」「測試攤集區」「空白攤集區」「某攤集區」那幾列是測試用的假資料。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkLocations } from '../../bundle/bundle';
import { type SessionDraft } from '../../taichung/drafts';
import { COUNTY_DATASETS } from '../counties';
import { staleOverrides } from '../datasets';
import {
  NATIONAL_FOLDERS,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  countyContext,
  mergeCandidates,
  parseDistrictBoundaries,
} from '../national';
import {
  NTPC_ROSTER_FIXES,
  NTPC_ROSTER_SKIP,
  NTPC_VENDOR_LIST_URL,
  NTPC_VENDOR_PAGES,
  NTPC_VENDOR_PAGE_NAMES,
  NTPC_VENDOR_ROSTER,
  NTPC_VENDOR_ROSTER_URL,
  ntpcRosterAddress,
  ntpcRosterDistrict,
  ntpcRosterKey,
  ntpcVendorSession,
} from '../newtaipei';
import { type NationalPin, estimateWithPins, isPinned, matchPins, pinLocations } from '../pins';

const TODAY = '2026-12-12';
const NEW_TAIPEI = countyContext('65000');
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const BOUNDARIES = parseDistrictBoundaries(SEED, '65000');
const rc = { ctx: NEW_TAIPEI, boundaries: BOUNDARIES };
const VENDOR_PAGE = (cid: number) => `${NTPC_VENDOR_LIST_URL}&cid=${cid}`;
const CORE = '市場處寫「核心營業時間（僅供參考）」、沒寫休市日（本站當作每天），請向管理單位確認';
const GUESS = '市場處只寫營業時間、沒寫休市日（本站當作每天），請向管理單位確認';
const NO_DAYS = '名冊只寫時刻、沒寫營業日（本站當作每天），請向管理單位確認';
const ROSTER_LABEL = '新北市集合攤販名冊對照表（NTPC_ROSTER_FIXES、NTPC_ROSTER_SKIP）';

/** 名冊整理出來的 JSON（PDF 原文） */
const ROSTER: Record<string, string>[] = [
  {
    no: '2',
    area: '板橋區-2',
    name: '福德街攤集區',
    range: '南端：福德街40 號與福德街57 號（臨館前西路）北端：府中路123 號與福德街2 號鄰府中路建築物前（不含人行道）',
  },
  {
    no: '4',
    area: '板橋區-4',
    name: '興隆攤集區',
    range:
      '1.中山路2段174號與178號至民享街155號與166號之間2.中山路2段210號與214號之間、民享街113號至155號（雙號）及民享街112號至166號（單號）二側3.民享街116巷1號、1之1號、2號及4號4.民享街142巷2號至18號（雙號）及1號至7號（單號）二側5.民享街158巷2號至12號（雙號）及1號至15號（單號）二側',
  },
  {
    no: '10',
    area: '板橋區-10',
    name: '華德攤集區',
    range: '四川路二段47巷2弄2號至8弄16號、47巷1號至11號、99巷35弄22號至10號、35弄9至13號',
  },
  {
    no: '17',
    area: '板橋區-17',
    name: '港德攤集區',
    range: '中正路236巷1至67號、2至96號',
  },
  {
    no: '18',
    area: '板橋區-18',
    name: '新翠攤集區(朝陽市場)',
    range: '四維路269巷39至49號、42至54號，279巷41至49號、40至50號，289巷1至2號、44至45號',
  },
  {
    no: '23',
    area: '板橋區-23',
    name: '埔墘攤集區',
    range: '中山路二段212巷口到21號(單號)、6號(雙號)',
  },
  {
    no: '26',
    area: '板橋區-26',
    name: '國慶攤集區',
    range: '國慶路149巷5至45號、6至46號',
  },
  {
    no: '27',
    area: '板橋區-27',
    name: '九如攤集區',
    range: '中山路二段212巷口到21號(單號)、6號(雙號)',
  },
  {
    no: '28',
    area: '板橋區-28',
    name: '裕民街夜市',
    range: '裕民街1號至147號、2號至134號',
  },
  {
    no: '29',
    area: '板橋區-29',
    name: '莒光路夜市',
    range: '莒光路8號～60號、45-67號，以及39巷口(1攤)、40巷、28巷口(1攤)、莊敬路167-175號、莊敬路上右側：莒光路40巷7弄',
  },
  {
    no: '30',
    area: '板橋區-30',
    name: '板橋湳雅夜市',
    range: '南雅東路1至87號、2至120號',
  },
  {
    no: '31',
    area: '板橋區-31',
    name: '新興夜市',
    range: '新興路9至59、22至72號',
  },
  {
    no: '32',
    area: '三重區-1',
    name: '中央北路集合攤販',
    range: '中央北路、長壽街 (三和攤集區) 早市',
  },
  {
    no: '33',
    area: '三重區-2',
    name: '力行路集合性攤販',
    range: '力行路1段 2:00-5:00批發 7:00-13:00零售',
  },
  {
    no: '40',
    area: '三重區-9',
    name: '三蘆攤集區',
    range: '仁勇街(集勇街至永安北路二段路段)、永安北路二段(重陽公園至仁安街路段)',
  },
  {
    no: '41',
    area: '三重區-10',
    name: '仁政街',
    range: '仁愛街366巷、仁政街98-200號',
  },
  {
    no: '42',
    area: '三重區-11',
    name: '長壽西街',
    range: '長壽西街(正義北路與文化北路之間路段)',
  },
  {
    no: '44',
    area: '三重區-13',
    name: '文化北路攤集區',
    range: '文化北路、長壽西街1至12號、長壽街1至1-3號、長元西街1號、信義西街10號、正義北路107巷68號及自強路1段27至69號',
  },
  {
    no: '45',
    area: '三重區-14',
    name: '三和夜市',
    range: '中央北路、長壽街 (三和攤集區) 早市',
  },
  {
    no: '59',
    area: '中和區-14',
    name: '民安街夜市',
    range: '單號:民安街員山路交叉口至民安街25巷不含民安街31至45號雙號:民安街員山路交叉口至積穗國中',
  },
  {
    no: '67',
    area: '永和區-8',
    name: '樂華觀光夜市',
    range: '永平路1號至187號、2號至194號(永和路及中山路間)、永平路81巷1號至9號、2號至10號及永和路135巷2、4號、4號之1',
  },
  {
    no: '68',
    area: '新莊區-1',
    name: '豐年街攤集區(早市)',
    range: '新莊路502、591、595號，豐年街1至55-9號、2至106號',
  },
  {
    no: '69',
    area: '新莊區-2',
    name: '西盛街攤集區(早市)',
    range: '西盛街169號至387巷',
  },
  {
    no: '73',
    area: '新莊區-6',
    name: '鳳凰城攤集區(早市)',
    range: '四維路125巷至186巷',
  },
  {
    no: '78',
    area: '新莊區-11',
    name: '豐年街攤集區(黃昏)',
    range: '新莊路502、591、595號，豐年街1至55-9號、2至106號',
  },
  {
    no: '79',
    area: '新莊區-12',
    name: '西盛街攤集區(黃昏)',
    range: '西盛街169號至387巷',
  },
  {
    no: '80',
    area: '新莊區-13',
    name: '鳳凰城攤集區(黃昏)',
    range: '四維路125巷至186巷',
  },
  { no: '81', area: '新莊區-14', name: '中美攤集場', range: '中華路一段186號' },
  { no: '82', area: '新莊區-15', name: '美秀攤集場', range: '中華路一段186號' },
  {
    no: '88',
    area: '新店區-6',
    name: '建國路攤集區',
    range: '建國路1號至95號、2號至88號',
  },
  {
    no: '98',
    area: '土城區-7',
    name: '清水(明德)黃昏攤集場',
    range: '明德路1段240巷',
  },
  {
    no: '105',
    area: '樹林區-6',
    name: '樹林夜市',
    range: '博愛街（保安街一段至鎮前街97巷）',
  },
  {
    no: '106',
    area: '樹林區-7',
    name: '興仁夜市',
    range: '樹林區保安街2段70號',
  },
  {
    no: '112',
    area: '鶯歌區',
    name: '南雅路夜市',
    range: '南雅路26號至52號、南雅路29號至55號及建國路232巷1號至3號、建國路232巷2號',
  },
  {
    no: '113',
    area: '鶯歌區',
    name: '龍鳳夜市',
    range: '鳳鳴路龍三路與龍五路間',
  },
  {
    no: '116',
    area: '淡水區-3',
    name: '清水街；中山路129巷攤集區',
    range: '清水街1-57號、2-122號、中山路95巷及129巷、中正路8巷',
  },
  {
    no: '117',
    area: '淡水區-4',
    name: '大忠街黃昏攤集區(三友黃昏市場)',
    range: '大忠街65號',
  },
  {
    no: '118',
    area: '淡水區-5',
    name: '沙崙夜市',
    range: '淡水區沙崙路181巷6弄',
  },
  {
    no: '119',
    area: '淡水區-6',
    name: '淡水英專夜市',
    range: '英專路1-97號.2-106號',
  },
  {
    no: '127',
    area: '林口區-2',
    name: '林口夜市',
    range: '中山路旁，佳林路與竹林路之間',
  },
  {
    no: '131',
    area: '汐止區-4',
    name: '樟樹灣夜市',
    range: '樟樹二路120號對面18公尺處空地',
  },
  {
    no: '132',
    area: '蘆洲區-1',
    name: '三蘆攤集區',
    range: '重陽二街、重陽街、永安北路2段56巷~76巷雙號側、集賢路221巷',
  },
  {
    no: '133',
    area: '蘆洲區-2',
    name: '廟口形象商圈早市',
    range: '成功路、得勝街',
  },
  {
    no: '136',
    area: '蘆洲區-5',
    name: '蘆洲信義路攤集區',
    range: '信義路224號-306號、信義路273號-365號，民族路35號-83號',
  },
  {
    no: '137',
    area: '蘆洲區-6',
    name: '長安街集合攤販',
    range: '雙號：長安街58-150號單號：長安街53-221號',
  },
  {
    no: '138',
    area: '蘆洲區-7',
    name: '廟口形象商圈夜市',
    range: '成功路、得勝街',
  },
  { no: '900', area: '外星區-1', name: '測試攤集區', range: '某路1號' },
  { no: '901', area: '板橋區-99', name: '測試攤集區(早市)', range: '某路1號' },
  { no: '902', area: '板橋區-98', name: '空白攤集區', range: '' },
];

/** 市場處網站「集合攤販」整理出來的 JSON（頁面原文） */
const PAGES: Record<string, string>[] = [
  {
    district: '板橋區',
    name: '新翠攤集區 (朝陽市場)',
    range: '四維路269巷39至49號、42至54號，279巷41至49號、40至50號，289巷1至2號、44至45號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '港德攤集區',
    range: '中正路236巷1至67號、2至96號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '民權攤集區',
    range: '民權路202巷1至27號、2至28號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '幸福攤集區',
    range: '幸福路17至49號、20至58號、漢生西路89巷1弄1至27號、2至28號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '新埔攤集區',
    range: '文化路一段435巷7至71號、10至78號，民有街13至3號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '青翠攤集區',
    range: '民治街52巷11至19號、20至56號，96巷1至27號、2至28號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '百壽攤集區',
    range: '文化路一段188巷5弄9至17號、7弄11至45號、14至42號，9弄21至39號、68至126號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '新興攤集區',
    range: '新興路9至59、22至72號',
    hours: '核心營業時間 16:00-24:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '板橋湳雅夜市',
    range: '南雅東路1至87號、2至120號',
    hours: '核心營業時間 16:00-24:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '國慶攤集區',
    range: '國慶路149巷5至45號、6至46號',
    hours: '核心營業時間 15:00-20:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '國泰攤集區',
    range: '國泰街77至105號、66至108號，75巷2弄前段、76巷2至34號1至23號，92巷2至28號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '華徳攤集區',
    range: '四川路二段47巷2弄2號、4弄2號至10號、1號至15號至8弄16號、47巷1號至11號、99巷35弄22號至10號、35弄9至13號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '海山攤集區',
    range: '長安街138巷1弄11至79號、10至290號',
    hours: '核心營業時間 05:00-14:00（僅供參考）',
    url: VENDOR_PAGE(20),
  },
  {
    district: '新店區',
    name: '建國路攤集區',
    range: '建國路1號至95號、2號至88號',
    hours: '05:00-14:00',
    url: VENDOR_PAGE(28),
  },
  {
    district: '外星區',
    name: '測試攤集區',
    range: '某路1號',
    hours: '05:00-14:00',
    url: VENDOR_PAGE(20),
  },
  {
    district: '板橋區',
    name: '測試攤集區',
    range: '某路1號',
    hours: '05:00-14:00',
    url: 'http://example.com/a',
  },
  {
    district: '板橋區',
    name: '某攤集區',
    range: '某路1號',
    hours: '每日清晨',
    url: VENDOR_PAGE(20),
  },
];

const line = (s: SessionDraft) => `${s.sessionType} ${s.recurrence} ${s.opensAt}–${s.closesAt}${s.note ? `（${s.note}）` : ''}`;

describe('名冊的區、地址、名稱鍵', () => {
  it('「板橋區-1」「鶯歌區」→ 區；不是新北市的區、序號超過三位數、沒有「區」的回傳 null', () => {
    expect(ntpcRosterDistrict('板橋區-1', NEW_TAIPEI)).toBe('板橋區');
    expect(ntpcRosterDistrict('三重區-12', NEW_TAIPEI)).toBe('三重區');
    expect(ntpcRosterDistrict('鶯歌區', NEW_TAIPEI)).toBe('鶯歌區');
    expect(ntpcRosterDistrict(' 三芝區 ', NEW_TAIPEI)).toBe('三芝區');
    expect(ntpcRosterDistrict('外星區-1', NEW_TAIPEI)).toBeNull();
    expect(ntpcRosterDistrict('板橋區-1234', NEW_TAIPEI)).toBeNull();
    expect(ntpcRosterDistrict('板橋-1', NEW_TAIPEI)).toBeNull();
    expect(ntpcRosterDistrict('', NEW_TAIPEI)).toBeNull();
  });

  it('地址＝新北市＋區＋範圍：照名冊原文的標點（「，」「（）」不轉半形），只拿掉空白', () => {
    expect(ntpcRosterAddress('板橋區', '中正路236巷1至67號、2至96號')).toBe('新北市板橋區中正路236巷1至67號、2至96號');
    expect(ntpcRosterAddress('板橋區', '四維路269巷39至49號、42至54號，279巷41至49號')).toBe(
      '新北市板橋區四維路269巷39至49號、42至54號，279巷41至49號',
    );
    expect(ntpcRosterAddress('新店區', '建國路（中正路262巷至建國路19巷）')).toBe(
      '新北市新店區建國路（中正路262巷至建國路19巷）',
    );
    expect(ntpcRosterAddress('淡水區', '淡水區沙崙路181巷6弄')).toBe('新北市淡水區沙崙路181巷6弄');
  });

  it('範圍開頭是「1.」「雙號：」「南端：」的整段放括號（全形數字、半形冒號也認），不寫成「新北市板橋區1.中山路…」', () => {
    expect(ntpcRosterAddress('板橋區', '南端：福德街40 號與福德街57 號（臨館前西路）北端：府中路123 號')).toBe(
      '新北市板橋區（南端：福德街40號與福德街57號（臨館前西路）北端：府中路123號）',
    );
    expect(ntpcRosterAddress('板橋區', '1. 幸福路17至49號、20至58號2. 漢生西路89巷1弄1至27號')).toBe(
      '新北市板橋區（1.幸福路17至49號、20至58號2.漢生西路89巷1弄1至27號）',
    );
    expect(ntpcRosterAddress('蘆洲區', '雙號：長安街58-150號單號：長安街53-221號')).toBe(
      '新北市蘆洲區（雙號：長安街58-150號單號：長安街53-221號）',
    );
    expect(ntpcRosterAddress('中和區', '單號:民安街員山路交叉口')).toBe('新北市中和區（單號:民安街員山路交叉口）');
    expect(ntpcRosterAddress('板橋區', '１．中山路2段')).toBe('新北市板橋區（１．中山路2段）');
    // 門牌號開頭不是編號（「1號至95號」）：不放括號
    expect(ntpcRosterAddress('新店區', '1號至95號')).toBe('新北市新店區1號至95號');
  });

  it('名稱鍵：全形轉半形、拿掉空白（市場處網頁「新翠攤集區 (朝陽市場)」和名冊「新翠攤集區(朝陽市場)」一樣）', () => {
    expect(ntpcRosterKey('新翠攤集區 (朝陽市場)')).toBe('新翠攤集區(朝陽市場)');
    expect(ntpcRosterKey('新翠攤集區（朝陽市場）')).toBe('新翠攤集區(朝陽市場)');
    expect(ntpcRosterKey('清水街；中山路129巷攤集區')).toBe('清水街;中山路129巷攤集區');
  });
});

describe('名冊的讀法', () => {
  const roster = NTPC_VENDOR_ROSTER.read(ROSTER, rc);
  const find = (name: string) => roster.candidates.filter((c) => c.name === name);
  const notesOf = (name: string) => roster.notes.filter((n) => n.name === name).map((n) => n.note);

  it('收：合法性未查證、市集場地、出處是永和區公所公告的名冊；沒有座標、電話（ADR-0021）', () => {
    expect(find('港德攤集區')).toEqual([
      {
        dataset: 'ntpc-roster',
        source: {
          kind: 'official_site',
          title: '新北市列管集合攤販清冊（新北市集合攤販名冊，永和區公所 2025-11-18 公告附件）',
          publisher: '新北市永和區公所',
          url: NTPC_VENDOR_ROSTER_URL,
        },
        name: '港德攤集區',
        aliases: [],
        district: '板橋區',
        address: '新北市板橋區中正路236巷1至67號、2至96號',
        legal: '合法性未查證',
        kind: '市集場地',
        sessions: [],
        coords: null,
        phone: null,
      },
    ]);
    expect(NTPC_VENDOR_ROSTER_URL).toMatch(/^https:\/\/www\.yonghe\.ntpc\.gov\.tw\/uploaddowndoc\?/);
    expect(NTPC_VENDOR_ROSTER_URL.length).toBeLessThanOrEqual(2048);
  });

  it('收 20 列；不收的 29 列：App 已經有的 18、和另一列合成一個的 5、和 App 的夜市同一個地方的 2、分不出在哪裡的 1、假資料 3', () => {
    expect(roster.candidates).toHaveLength(20);
    expect(roster.skipped).toHaveLength(29);
    const reasons = roster.skipped.map((s) => s.reason);
    expect(reasons.filter((r) => r.startsWith('App 已經有'))).toHaveLength(18);
    expect(reasons.filter((r) => r.includes('：合成一個「'))).toHaveLength(5);
    expect(reasons.filter((r) => r.includes('同一個地方，這一列不另外收'))).toHaveLength(2);
    expect(roster.skipped.find((s) => s.name === '三重區三和夜市')?.reason).toBe('App 已經有「三和觀光夜市」，不重複收');
    expect(roster.skipped.find((s) => s.name === '板橋區埔墘攤集區')?.reason).toBe(
      '範圍和九如攤集區一字不差，2022 年版兩個都沒有：分不出在哪裡，先不收（九如攤集區照收）',
    );
    expect(find('九如攤集區').map((c) => c.address)).toEqual(['新北市板橋區中山路二段212巷口到21號(單號)、6號(雙號)']);
  });

  it('改名與別名：括號裡的另一個名字當別名；名稱只有路名的加上「集合攤販」；分號改成頓號', () => {
    const named = (name: string) => find(name).map((c) => [c.district, c.name, c.aliases]);
    expect(named('新翠攤集區')).toEqual([['板橋區', '新翠攤集區', ['朝陽市場']]]);
    expect(named('仁政街集合攤販')).toEqual([['三重區', '仁政街集合攤販', []]]);
    expect(named('長壽西街集合攤販')).toEqual([['三重區', '長壽西街集合攤販', []]]);
    expect(named('清水黃昏攤集場')).toEqual([['土城區', '清水黃昏攤集場', ['明德黃昏攤集場']]]);
    expect(named('清水街、中山路129巷攤集區')).toEqual([['淡水區', '清水街、中山路129巷攤集區', []]]);
    expect(named('大忠街黃昏攤集區')).toEqual([['淡水區', '大忠街黃昏攤集區', ['三友黃昏市場']]]);
    expect(roster.candidates.every((c) => !/[()（）;；]/.test(c.name))).toBe(true);
  });

  it('同一個地方兩列：收一列（早市那一列拿掉括號；三蘆收三重區那一列、區照位置、地址寫兩區；中美收中美、美秀當別名）', () => {
    expect(find('豐年街攤集區').map((c) => c.address)).toEqual(['新北市新莊區新莊路502、591、595號，豐年街1至55-9號、2至106號']);
    expect(find('西盛街攤集區')).toHaveLength(1);
    expect(find('鳳凰城攤集區')).toHaveLength(1);
    expect(roster.skipped.find((s) => s.name === '新莊區豐年街攤集區(黃昏)（併入豐年街攤集區）')?.reason).toBe(
      '和早市那一列範圍相同：合成一個「豐年街攤集區」，這一列不另外收',
    );
    expect(find('三蘆攤集區').map((c) => [c.district, c.aliases, c.address])).toEqual([
      [
        '蘆洲區',
        ['水流公攤集區'],
        '新北市三重區仁勇街（集勇街至永安北路二段）、永安北路二段（重陽公園至仁安街）；' +
          '蘆洲區重陽二街、重陽街、永安北路二段56巷至76巷雙號側、集賢路221巷',
      ],
    ]);
    expect(roster.skipped.find((s) => s.name === '蘆洲區三蘆攤集區（併入三蘆攤集區）')?.reason).toContain('：合成一個「三蘆攤集區」');
    expect(find('中美攤集場').map((c) => [c.aliases, c.address])).toEqual([[['美秀攤集場'], '新北市新莊區中華路一段186號']]);
    expect(find('美秀攤集場')).toEqual([]);
  });

  it('力行路：地址只留路段；名冊寫的時刻做成兩個時段（營業日推定每天，備註寫清楚）', () => {
    const lixing = find('力行路集合性攤販')[0];
    expect(lixing?.address).toBe('新北市三重區力行路1段');
    expect(lixing?.sessions.map(line)).toEqual([
      `早市 每天 02:00–05:00（批發；${NO_DAYS}）`,
      `早市 每天 07:00–13:00（零售；${NO_DAYS}）`,
    ]);
  });

  it('早市和 App 已有的夜市範圍一字不差（中央北路、廟口）：不另建場地，名稱由寫入包加成那個夜市的別名', () => {
    expect(find('中央北路集合攤販')).toEqual([]);
    expect(find('廟口形象商圈早市')).toEqual([]);
    expect(
      roster.skipped.filter((s) => s.name.includes('（併入三和') || s.name.includes('（併入廟口')).map((s) => [s.name, s.reason]),
    ).toEqual([
      [
        '三重區中央北路集合攤販（併入三和觀光夜市）',
        '範圍和三和夜市那一列一字不差：當作 App 的「三和觀光夜市」同一個地方，這一列不另外收（名稱由寫入包加成它的別名；早市沒寫時刻，不做時段）',
      ],
      [
        '蘆洲區廟口形象商圈早市（併入廟口形象商圈夜市）',
        '範圍和廟口形象商圈夜市那一列一字不差：當作 App 的「廟口形象商圈夜市」同一個地方，這一列不另外收（名稱由寫入包加成它的別名；早市沒寫時刻，不做時段）',
      ],
    ]);
  });

  it('地址：範圍開頭是編號、分單雙號、分南北端的整段放括號（照名冊的標點）', () => {
    expect(find('福德街攤集區')[0]?.address).toBe(
      '新北市板橋區（南端：福德街40號與福德街57號（臨館前西路）北端：府中路123號與福德街2號鄰府中路建築物前（不含人行道））',
    );
    expect(find('興隆攤集區')[0]?.address).toMatch(/^新北市板橋區（1\.中山路2段174號與178號.*二側）$/);
    expect(find('長安街集合攤販')[0]?.address).toBe('新北市蘆洲區（雙號：長安街58-150號單號：長安街53-221號）');
  });

  it('審核紀錄：每一列記名冊第幾列與範圍原文；對照表的原因也記', () => {
    expect(notesOf('港德攤集區')).toEqual(['名冊第 17 列（板橋區-17）範圍：中正路236巷1至67號、2至96號']);
    expect(notesOf('力行路集合性攤販')).toEqual([
      '名冊第 33 列（三重區-2）範圍：力行路1段 2:00-5:00批發 7:00-13:00零售',
      '名冊的範圍寫「力行路1段 2:00-5:00批發 7:00-13:00零售」：地址只留路段，時刻做成兩個時段',
    ]);
    expect(notesOf('豐年街攤集區')[1]).toBe(
      '名冊把豐年街攤集區分成早市、黃昏兩列（範圍相同）：合成一個（黃昏那一列在不收的列）；兩列都沒寫時刻，不做時段',
    );
  });

  it('看不出區的、名稱有括號而對照表沒寫的、沒寫範圍的：不收，原因寫清楚', () => {
    expect(roster.skipped.filter((s) => s.name.includes('測試') || s.name.includes('空白'))).toEqual([
      {
        dataset: 'ntpc-roster',
        name: '測試攤集區',
        reason: '「外星區-1」看不出是新北市的哪一區',
      },
      {
        dataset: 'ntpc-roster',
        name: '板橋區測試攤集區(早市)',
        reason: '名稱有括號或分號：要在 NTPC_ROSTER_FIXES 決定 App 的名稱與別名（名冊新增或改了這一列）',
      },
      {
        dataset: 'ntpc-roster',
        name: '板橋區空白攤集區',
        reason: '名冊沒寫範圍，不知道在哪裡',
      },
    ]);
  });
});

describe('市場處「集合攤販」頁', () => {
  const pages = NTPC_VENDOR_PAGES.read(PAGES, rc);

  it('營業時間：「核心營業時間（僅供參考）」與只寫時刻兩種寫法；24:00 是午夜；別的寫法不猜', () => {
    const one = (raw: string) => {
      const s = ntpcVendorSession(raw);
      return s ? line(s) : null;
    };
    expect(one('核心營業時間 05:00-14:00（僅供參考）')).toBe(`早市 每天 05:00–14:00（${CORE}）`);
    expect(one('核心營業時間 15:00-20:00（僅供參考）')).toBe(`黃昏市場 每天 15:00–20:00（${CORE}）`);
    expect(one('核心營業時間 16:00-24:00（僅供參考）')).toBe(`夜市 每天 16:00–00:00（${CORE}）`);
    expect(one('05:00-14:00')).toBe(`早市 每天 05:00–14:00（${GUESS}）`);
    expect(one('')).toBeNull();
    expect(one('每日清晨')).toBeNull();
    expect(one('05:00-14:00、16:00-20:00')).toBeNull();
    expect(one('週一至週五 05:00-14:00')).toBeNull();
    expect(one('核心營業時間 25:00-26:00')).toBeNull();
  });

  it('只補營業時段（enrichOnly）；名稱照名冊（「新翠攤集區 (朝陽市場)」、異體字「華徳」）；出處是那一區的清單頁', () => {
    expect(pages.candidates.every((c) => c.enrichOnly === true && c.dataset === 'ntpc-vendor')).toBe(true);
    expect(pages.candidates.map((c) => `${c.district}${c.name}`)).toEqual([
      '板橋區新翠攤集區',
      '板橋區港德攤集區',
      '板橋區民權攤集區',
      '板橋區幸福攤集區',
      '板橋區新埔攤集區',
      '板橋區青翠攤集區',
      '板橋區百壽攤集區',
      '板橋區國慶攤集區',
      '板橋區國泰攤集區',
      '板橋區華德攤集區',
      '板橋區海山攤集區',
      '新店區建國路攤集區',
      '板橋區某攤集區',
    ]);
    expect(pages.candidates.find((c) => c.name === '建國路攤集區')?.source).toEqual({
      kind: 'official_site',
      title: '新北市政府市場處「集合攤販」：新店區',
      publisher: '新北市政府市場處',
      url: VENDOR_PAGE(28),
    });
    expect(pages.notes).toEqual([
      {
        dataset: 'ntpc-vendor',
        name: '某攤集區',
        note: '營業時間「每日清晨」看不懂，沒有營業時段',
      },
    ]);
  });

  it('新興、湳雅不補（用市場處「迺夜市」那一頁，寫了營業日）；區不對、網址不是市場處網站的不收', () => {
    expect(pages.skipped).toEqual([
      {
        dataset: 'ntpc-vendor',
        name: '板橋區新興攤集區',
        reason: '就是 App 的「新興夜市」（範圍同樣是新興路9至59、22至72號）：營業時段已經用市場處「迺夜市」那一頁（寫了營業日）',
      },
      {
        dataset: 'ntpc-vendor',
        name: '板橋區板橋湳雅夜市',
        reason: 'App 的「板橋湳雅夜市」營業時段已經用市場處「迺夜市」那一頁（寫了營業日）',
      },
      {
        dataset: 'ntpc-vendor',
        name: '測試攤集區',
        reason: '「外星區」不是新北市的區',
      },
      {
        dataset: 'ntpc-vendor',
        name: '板橋區測試攤集區',
        reason: '頁面網址不是市場處網站的集合攤販清單（http://example.com/a）',
      },
    ]);
  });
});

describe('合併：名冊的場地補上市場處頁的營業時段', () => {
  const roster = NTPC_VENDOR_ROSTER.read(ROSTER, rc);
  const pages = NTPC_VENDOR_PAGES.read(PAGES, rc);
  const order = COUNTY_DATASETS['65000']?.map((d) => d.id) ?? [];
  const merged = mergeCandidates([...roster.candidates, ...pages.candidates], order, NEW_TAIPEI);
  const find = (district: string, name: string) => merged.venues.find((v) => v.district === district && v.name === name);

  it('順序：名冊、市場處頁排在經濟部夜市清單之後（市場處頁要找得到名冊的場地）', () => {
    expect(order.slice(-3)).toEqual(['95760', 'ntpc-roster', 'ntpc-vendor']);
  });

  it('場地只有名冊的 20 個；市場處頁對不到名冊場地的不新增（列在只補資料、沒對上的）', () => {
    expect(merged.venues).toHaveLength(20);
    expect(merged.unmatched.map((c) => c.name)).toEqual([
      '民權攤集區',
      '幸福攤集區',
      '新埔攤集區',
      '青翠攤集區',
      '百壽攤集區',
      '國泰攤集區',
      '海山攤集區',
      '某攤集區',
    ]);
  });

  it('有市場處頁的：時段來自那一頁（出處是那一區的清單頁）；名稱、別名、地址照名冊', () => {
    expect(find('板橋區', '港德攤集區')).toMatchObject({
      datasets: ['ntpc-roster', 'ntpc-vendor'],
      sessionDataset: 'ntpc-vendor',
      legal: '合法性未查證',
      kind: '市集場地',
    });
    expect(find('板橋區', '港德攤集區')?.sessions.map(line)).toEqual([`早市 每天 05:00–14:00（${CORE}）`]);
    expect(find('板橋區', '港德攤集區')?.sessionSource).toEqual({
      kind: 'official_site',
      title: '新北市政府市場處「集合攤販」：板橋區',
      publisher: '新北市政府市場處',
      url: VENDOR_PAGE(20),
    });
    expect(find('板橋區', '港德攤集區')?.source.url).toBe(NTPC_VENDOR_ROSTER_URL);
    expect(find('板橋區', '新翠攤集區')).toMatchObject({
      aliases: ['朝陽市場'],
      sessionDataset: 'ntpc-vendor',
    });
    expect(find('板橋區', '華德攤集區')).toMatchObject({
      aliases: [],
      sessionDataset: 'ntpc-vendor',
    });
    expect(find('板橋區', '華德攤集區')?.addresses[0]).toBe(
      '新北市板橋區四川路二段47巷2弄2號至8弄16號、47巷1號至11號、99巷35弄22號至10號、35弄9至13號',
    );
    expect(find('板橋區', '國慶攤集區')?.sessions.map(line)).toEqual([`黃昏市場 每天 15:00–20:00（${CORE}）`]);
    expect(find('新店區', '建國路攤集區')?.sessions.map(line)).toEqual([`早市 每天 05:00–14:00（${GUESS}）`]);
    expect(find('新店區', '建國路攤集區')?.sessionSource?.url).toBe(VENDOR_PAGE(28));
  });

  it('名冊自己寫了時刻的（力行路）時段出處是名冊；其他沒有時段', () => {
    expect(find('三重區', '力行路集合性攤販')).toMatchObject({
      sessionDataset: 'ntpc-roster',
      datasets: ['ntpc-roster'],
    });
    expect(find('蘆洲區', '三蘆攤集區')).toMatchObject({
      sessions: [],
      sessionDataset: null,
      datasets: ['ntpc-roster'],
    });
  });
});

describe('對照表', () => {
  const rowsOf = (roster: Record<string, string>[], pages: Record<string, string>[] = PAGES) => {
    const r = NTPC_VENDOR_ROSTER.read(roster, rc);
    const p = NTPC_VENDOR_PAGES.read(pages, rc);
    return {
      r,
      rows: [...r.candidates, ...r.skipped, ...p.candidates, ...p.skipped],
    };
  };
  const without = (pred: (r: Record<string, string>) => boolean) => ROSTER.filter((r) => !pred(r));
  const changed = (no: string, range: string) => ROSTER.map((r) => (r.no === no ? { ...r, range } : r));

  it('名冊對照表、市場處頁對照表都對得到資料', () => {
    expect(staleOverrides(rowsOf(ROSTER).rows, [NTPC_VENDOR_ROSTER, NTPC_VENDOR_PAGES])).toEqual([]);
  });

  it('名冊少了一列（合成一個的任一列、App 已有的夜市）：對照表對不到，列出來（轉檔會停）', () => {
    const stale = (roster: Record<string, string>[]) => staleOverrides(rowsOf(roster).rows, [NTPC_VENDOR_ROSTER]);
    expect(stale(without((r) => r.name === '美秀攤集場'))).toEqual([
      `${ROSTER_LABEL}的「新莊區美秀攤集場（併入中美攤集場）」對不到 ntpc-roster 的任何一筆`,
    ]);
    expect(stale(without((r) => r.name === '中美攤集場'))).toEqual([
      `${ROSTER_LABEL}的「新莊區中美攤集場」對不到 ntpc-roster 的任何一筆`,
    ]);
    expect(stale(without((r) => r.name === '豐年街攤集區(早市)'))).toEqual([
      `${ROSTER_LABEL}的「新莊區豐年街攤集區」對不到 ntpc-roster 的任何一筆`,
    ]);
    expect(stale(without((r) => r.area === '蘆洲區-1'))).toEqual([
      `${ROSTER_LABEL}的「蘆洲區三蘆攤集區（併入三蘆攤集區）」對不到 ntpc-roster 的任何一筆`,
    ]);
    expect(stale(without((r) => r.name === '三和夜市'))).toEqual([
      `${ROSTER_LABEL}的「三重區三和夜市」對不到 ntpc-roster 的任何一筆`,
    ]);
    expect(stale(without((r) => r.name === '廟口形象商圈早市'))).toEqual([
      `${ROSTER_LABEL}的「蘆洲區廟口形象商圈早市（併入廟口形象商圈夜市）」對不到 ntpc-roster 的任何一筆`,
    ]);
  });

  it('名冊改了範圍（地址、時段、不收的原因是看著範圍寫的）：那一列不收、對照表對不到（轉檔會停）', () => {
    const lixing = rowsOf(changed('33', '力行路1段 3:00-6:00批發'));
    expect(lixing.r.skipped.find((s) => s.name === '三重區力行路集合性攤販（範圍改了）')?.reason).toBe(
      '名冊的範圍和對照表記的不一樣（記的是「力行路1段 2:00-5:00批發 7:00-13:00零售」，現在是「力行路1段 3:00-6:00批發」）：' +
        '要重新看 NTPC_ROSTER_FIXES、NTPC_ROSTER_SKIP',
    );
    expect(lixing.r.candidates.some((c) => c.name === '力行路集合性攤販')).toBe(false);
    expect(staleOverrides(lixing.rows, [NTPC_VENDOR_ROSTER])).toEqual([
      `${ROSTER_LABEL}的「三重區力行路集合性攤販」對不到 ntpc-roster 的任何一筆`,
    ]);
    const evening = rowsOf(changed('78', '豐年街1至55號'));
    expect(staleOverrides(evening.rows, [NTPC_VENDOR_ROSTER])).toEqual([
      `${ROSTER_LABEL}的「新莊區豐年街攤集區(黃昏)（併入豐年街攤集區）」對不到 ntpc-roster 的任何一筆`,
    ]);
    // 「和 App 的夜市同一個地方」是看兩列範圍一樣決定的：任一列改了都要停下來重看
    const sanhe = rowsOf(changed('45', '中央北路、長壽街 (三和攤集區) 夜市'));
    expect(sanhe.r.skipped.find((s) => s.name === '三重區三和夜市（範圍改了）')).toBeDefined();
    expect(staleOverrides(sanhe.rows, [NTPC_VENDOR_ROSTER])).toEqual([
      `${ROSTER_LABEL}的「三重區三和夜市」對不到 ntpc-roster 的任何一筆`,
    ]);
    expect(staleOverrides(rowsOf(changed('133', '成功路')).rows, [NTPC_VENDOR_ROSTER])).toEqual([
      `${ROSTER_LABEL}的「蘆洲區廟口形象商圈早市（併入廟口形象商圈夜市）」對不到 ntpc-roster 的任何一筆`,
    ]);
    // 空白差異、全形半形不算改了
    const spaced = rowsOf(changed('33', '力行路1段　2:00-5:00批發　7:00-13:00零售'));
    expect(staleOverrides(spaced.rows, [NTPC_VENDOR_ROSTER])).toEqual([]);
  });

  it('市場處頁改了名稱：對照表對不到，列出來', () => {
    const pages = PAGES.filter((p) => p.name !== '華徳攤集區');
    expect(staleOverrides(rowsOf(ROSTER, pages).rows, [NTPC_VENDOR_PAGES])).toEqual([
      '市場處集合攤販對照表（NTPC_VENDOR_PAGE_NAMES、NTPC_VENDOR_PAGE_SKIP）的「板橋區華德攤集區」對不到 ntpc-vendor 的任何一筆',
    ]);
  });

  it('對照表的每一列只對一列名冊（區＋名稱不重複，同一列不會又改又不收）；區、名稱、別名過 App 的限制', () => {
    const keys = [...NTPC_ROSTER_FIXES, ...NTPC_ROSTER_SKIP].map((f) => `${f.district}${ntpcRosterKey(f.roster)}`);
    expect(new Set(keys).size).toBe(keys.length);
    const districts = new Set(NEW_TAIPEI.region.districts);
    for (const f of NTPC_ROSTER_FIXES) {
      expect(districts.has(f.district)).toBe(true);
      if (f.moveTo) expect(districts.has(f.moveTo)).toBe(true);
      expect((f.name ?? f.roster).length).toBeLessThanOrEqual(100);
      expect(f.aliases?.length ?? 0).toBeLessThanOrEqual(20);
      if (f.address) expect(f.address.length).toBeLessThanOrEqual(200);
    }
    for (const s of NTPC_ROSTER_SKIP) expect(districts.has(s.district)).toBe(true);
    expect(Object.values(NTPC_VENDOR_PAGE_NAMES).every((n) => !/[()（）]/.test(n))).toBe(true);
  });
});

describe('名冊的場地：標定位置、輸出、過 App 的匯入檢查', () => {
  const roster = NTPC_VENDOR_ROSTER.read(ROSTER, rc);
  const pages = NTPC_VENDOR_PAGES.read(PAGES, rc);
  const order = COUNTY_DATASETS['65000']?.map((d) => d.id) ?? [];
  const { venues } = mergeCandidates([...roster.candidates, ...pages.candidates], order, NEW_TAIPEI);
  // 2026-12-12 的標定（docs/DATA_SOURCES.md「新北市集合攤販名冊」）：範圍內門牌的中間
  const pins: NationalPin[] = [
    {
      name: '港德攤集區',
      district: '板橋區',
      lng: 121.457358,
      lat: 25.019285,
      error_m: 160,
      basis: '測試：範圍內門牌的中間',
    },
    {
      name: '興隆攤集區',
      district: '板橋區',
      lng: 121.477841,
      lat: 25.016819,
      error_m: 130,
      basis: '測試：範圍內門牌的中間',
    },
    {
      name: '力行路集合性攤販',
      district: '三重區',
      lng: 121.484597,
      lat: 25.069417,
      error_m: 500,
      basis: '測試：力行路一段門牌的中間',
    },
    {
      name: '三蘆攤集區',
      district: '蘆洲區',
      lng: 121.482557,
      lat: 25.084145,
      error_m: 410,
      basis: '測試：兩區範圍門牌的中間',
    },
    {
      name: '建國路攤集區',
      district: '新店區',
      lng: 121.540333,
      lat: 24.975243,
      error_m: 230,
      basis: '測試：範圍內門牌的中間',
    },
  ];
  const { byVenue, problems } = matchPins(pins, venues);
  const outcomes = classifyOutcomes(
    venues,
    () => null,
    estimateWithPins(() => null, byVenue, BOUNDARIES),
    BOUNDARIES,
    NEW_TAIPEI,
    {
      doorplate: true,
      toilets: false,
    },
  );

  it('標定點都對到場地；伺服器判的區和名冊的區一樣（三蘆攤集區在蘆洲區）', () => {
    expect(problems).toEqual([]);
    expect(outcomes.filter(isPinned).map((o) => [o.venue.name, o.serverDistrict])).toEqual([
      ['興隆攤集區', '板橋區'],
      ['港德攤集區', '板橋區'],
      ['力行路集合性攤販', '三重區'],
      ['三蘆攤集區', '蘆洲區'],
      ['建國路攤集區', '新店區'],
    ]);
  });

  it('場地一份 CSV（出處是名冊）；時段 CSV 照出處分（名冊、市場處的區頁）；最長的地址、時段都過 App 的匯入檢查', () => {
    const files = buildNationalFiles(outcomes.filter(isPinned), NEW_TAIPEI);
    expect(files.map((f) => `${f.folder}/${f.fileName}`)).toEqual([
      `${NATIONAL_FOLDERS.estimated}/新北市列管集合攤販清冊（新北市集合攤販名冊，永和區公所 2025-11-18 公告附件）.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/新北市列管集合攤販清冊（新北市集合攤販名冊，永和區公所 2025-11-18 公告附件）.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/新北市政府市場處「集合攤販」：新店區.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/新北市政府市場處「集合攤販」：板橋區.csv`,
    ]);
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
  });

  it('位置確認檔：伺服器會判的區代碼；過寫入包的位置確認檢查', () => {
    const locations = pinLocations(outcomes, NEW_TAIPEI);
    expect(locations.map((l) => [l.name, l.district_code])).toEqual([
      ['興隆攤集區', '65000010'],
      ['港德攤集區', '65000010'],
      ['力行路集合性攤販', '65000020'],
      ['三蘆攤集區', '65000140'],
      ['建國路攤集區', '65000060'],
    ]);
    expect(checkLocations(JSON.parse(JSON.stringify(locations)))).toEqual([]);
  });
});
