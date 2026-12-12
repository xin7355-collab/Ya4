/**
 * 新北市：市場處網站「迺夜市」的讀法（newtaipei.ts）與新北市的合併設定（counties.ts）離線測試。
 *
 * 夜市的標題、營業時間、營業範圍、設置依據、頁面網址是 2026-12-11 從市場處網站抄下來的原文（沙崙夜市、民安街夜市是
 * 2026-12-12 抄的；民安街夜市的營業範圍頁面上分單號、雙號兩行，用「；」接起來）；經濟部夜市清單（95760）的三列也是原文（市集特色省略）。「測試夜市」「空白夜市」「外星區」那幾列是測試用的假資料。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkLocations } from '../../bundle/bundle';
import { COUNTY_DATASETS } from '../counties';
import { type DatasetDef, exportXmlRecords, nightMarketDays, nightMarketSessions, staleOverrides } from '../datasets';
import {
  type NationalVenue,
  NATIONAL_FOLDERS,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  countyContext,
  mergeCandidates,
  outputAddress,
  parseDistrictBoundaries,
  parseTimeRanges,
} from '../national';
import {
  NTPC_MOEA_NIGHT_EXCLUDE,
  NTPC_NIGHT_LEGAL,
  NTPC_NIGHT_LIST_URL,
  NTPC_NIGHT_MARKETS,
  ntpcNightAddress,
  ntpcNightTitle,
} from '../newtaipei';
import { type NationalPin, estimateWithPins, isPinned, matchPins, pinLocations } from '../pins';

const TODAY = '2026-12-11';
const NEW_TAIPEI = countyContext('65000');
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const BOUNDARIES = parseDistrictBoundaries(SEED, '65000');
const rc = { ctx: NEW_TAIPEI, boundaries: BOUNDARIES };
const PAGE = (id: number, chk: string) => `https://www.newtaipeimarket.ntpc.gov.tw/tc/mapDetail.aspx?mid=26&id=${id}&chk=${chk}`;

const NANYA_PAGE = PAGE(55, 'dbc6f460-a420-4116-b368-a05f3cf247d5');
const XINXING_PAGE = PAGE(56, 'bfe64417-0795-4b42-aedc-9ab71f511b8b');
const LEHUA_PAGE = PAGE(54, '431b0cc8-5ed7-414d-9b08-448a8077d7f9');
const LONGFENG_PAGE = PAGE(73, '0893b8d8-00f6-492c-b971-a777d0c00b63');
const XINGREN_PAGE = PAGE(64, 'a44e35b2-4ab3-4b83-b55f-f3b16a8d59d8');
const YINGGE_NANYA_PAGE = PAGE(72, '93b3bf3a-9a22-4419-a777-220175107e6f');

/** 市場處網站整理出來的 JSON（頁面原文） */
const RECORDS: Record<string, string>[] = [
  {
    title: '板橋區湳雅觀光夜市（合法夜市）',
    hours: '每日下午4時至凌晨12時',
    range: '南雅東路1至87號、2至120號',
    stalls: '約286攤',
    basis: '【臺北縣板橋市公所暨板橋警察分局76年9月15日76北縣板建字第63042號公告在案】',
    updated: '113年7月19日',
    url: NANYA_PAGE,
  },
  {
    title: '板橋區新興夜市（合法夜市）',
    hours: '每日下午4時至凌晨12時',
    range: '新興路9至59、22至72號',
    stalls: '約103攤',
    basis: '【臺北縣板橋市公所暨板橋警察分局76年9月15日76北縣板建字第63042號公告在案】',
    updated: '114年3月19日',
    url: XINXING_PAGE,
  },
  {
    title: '永和區樂華觀光夜市（合法夜市）',
    hours: '每日下午4時至凌晨12時',
    range: '永平路1號至187號、2號至194號、永平路81巷1號至9號、2號至10號、永和路1段135巷4號、永和路1段135巷4號-1',
    stalls: '約378攤',
    basis: '【經市場處115年7月28日新北市攤字第1154544303號函核准設置】',
    updated: '115年10月20日',
    url: LEHUA_PAGE,
  },
  {
    title: '樹林區興仁花園夜市（列管夜市）',
    hours: '每周三、五、六及日下午5時至凌晨12時',
    range: '保安街2段70號',
    stalls: '約459攤',
    basis: '',
    updated: '113年8月7日',
    url: XINGREN_PAGE,
  },
  {
    title: '鶯歌區龍鳳夜市（合法夜市）',
    hours: '每週二、五、六下午4時30分至晚間9時30分',
    range: '鳳鳴路、龍三路與龍五路間',
    stalls: '約150攤',
    basis: '【經市場處113年9月13日新北市攤字第1134594744號函核准設置】',
    updated: '113年9月16日',
    url: LONGFENG_PAGE,
  },
  {
    title: '鶯歌區南雅夜市（合法夜市）',
    hours: '每日下午3時至晚間11時',
    range: '南雅路26號至52號、南雅路29號至55號及建國路232巷1號至3號、建國路232巷2號',
    stalls: '約30攤',
    basis: '',
    updated: '114年2月14日',
    url: YINGGE_NANYA_PAGE,
  },
  // 以下是測試用的假資料：網址不是市場處的、沒寫營業範圍、標題看不出區
  { title: '板橋區測試夜市（合法夜市）', hours: '每日下午4時至凌晨12時', range: '測試路1號', url: 'http://example.com/a' },
  { title: '板橋區空白夜市（合法夜市）', hours: '每日下午4時至凌晨12時', range: '', url: PAGE(99, '00000000-0000-0000-0000-000000000000') },
  { title: '外星區某夜市（合法夜市）', hours: '每日下午4時至凌晨12時', range: '某路', url: PAGE(98, '00000000-0000-0000-0000-000000000001') },
];

/** 95760 經濟部夜市清單的新北市三列（原文；市集特色省略） */
const MOEA_XML = `<?xml version="1.0" encoding="utf-8"?>
<rows>
<row><Col1 name='序號'>16</Col1><Col2 name='縣市'>新北市</Col2><Col3 name='鄉鎮市區'>板橋區</Col3><Col4 name='夜市名稱'>板橋湳雅夜市</Col4><Col5 name='地址'>南雅東路1至87號、2至120號</Col5><Col6 name='營業時間'>16-24</Col6></row>
<row><Col1 name='序號'>17</Col1><Col2 name='縣市'>新北市</Col2><Col3 name='鄉鎮市區'>樹林區</Col3><Col4 name='夜市名稱'>興仁夜市</Col4><Col5 name='地址'>樹林區保安街2段68號旁</Col5><Col6 name='營業時間'>17-24 除一、二</Col6></row>
<row><Col1 name='序號'>18</Col1><Col2 name='縣市'>新北市</Col2><Col3 name='鄉鎮市區'>永和區</Col3><Col4 name='夜市名稱'>樂華觀光夜市</Col4><Col5 name='地址'>永和區永平路一段(永和路及中山路間)</Col5><Col6 name='營業時間'>16-24</Col6></row>
</rows>
`;

const datasetOf = (id: string): DatasetDef => {
  const d = COUNTY_DATASETS['65000']?.find((x) => x.id === id);
  if (!d) throw new Error(`新北市沒有資料集 ${id}`);
  return d;
};

describe('市場處夜市頁的文字', () => {
  it('標題：開頭是區、括號是分類（全形、半形括號都認）；看不出區或分類的回傳 null', () => {
    expect(ntpcNightTitle('板橋區新興夜市（合法夜市）', NEW_TAIPEI)).toEqual({ district: '板橋區', name: '新興夜市', status: '合法夜市' });
    expect(ntpcNightTitle('三重區文化北路攤集區(列管夜市)', NEW_TAIPEI)).toEqual({
      district: '三重區',
      name: '文化北路攤集區',
      status: '列管夜市',
    });
    expect(ntpcNightTitle('外星區某夜市（合法夜市）', NEW_TAIPEI)).toBeNull();
    expect(ntpcNightTitle('板橋區新興夜市', NEW_TAIPEI)).toBeNull();
    expect(ntpcNightTitle('板橋區新興夜市（觀光夜市）', NEW_TAIPEI)).toBeNull();
    expect(ntpcNightTitle('板橋區（合法夜市）', NEW_TAIPEI)).toBeNull();
  });

  it('營業時間：「晚間」是晚上；「每周三、五、六及日」的週日不能漏', () => {
    expect(parseTimeRanges('每週二、五、六下午4時30分至晚間9時30分')).toEqual([{ opensAt: '16:30', closesAt: '21:30' }]);
    expect(parseTimeRanges('每日下午3時至晚間11時')).toEqual([{ opensAt: '15:00', closesAt: '23:00' }]);
    expect(nightMarketDays('每周三、五、六及日下午5時至凌晨12時')?.recurrence).toBe('每週三、五、六、日');
    expect(nightMarketDays('每周三及日下午5時至晚間11時')?.recurrence).toBe('每週三、日');
    expect(nightMarketDays('週六及週日')?.recurrence).toBe('每週六、日');
    // 「及」後面不是星期的不算（「每週三及國定假日」只有週三）
    expect(nightMarketDays('每週三及國定假日')?.recurrence).toBe('每週三');
    expect(nightMarketDays('除週一及週二')?.recurrence).toBe('每週三、四、五、六、日');
  });

  it('推定營業日的備註寫哪一份資料（市場處的不寫成經濟部）', () => {
    expect(nightMarketSessions('下午4時至凌晨12時', '某夜市', '市場處資料').sessions[0]?.note).toBe(
      '市場處資料只寫營業時間、沒寫營業日（本站當作每天），請向管理單位確認',
    );
    expect(nightMarketSessions('16-24').sessions[0]?.note).toBe('經濟部資料只寫營業時間、沒寫營業日（本站當作每天），請向管理單位確認');
  });
});

describe('輸出的地址：一串門牌只留第一個，門牌範圍不動', () => {
  const at = (address: string, district = '永和區') =>
    outputAddress(
      {
        id: 'N001',
        name: '測試夜市',
        aliases: [],
        district,
        addresses: [address],
        legal: '合法夜市',
        kind: '夜市',
        sessions: [],
        coords: null,
        phone: null,
        dataset: 'ntpc-night',
        source: NTPC_NIGHT_MARKETS.source,
        sessionDataset: null,
        sessionSource: null,
        datasets: ['ntpc-night'],
      } satisfies NationalVenue,
      null,
      NEW_TAIPEI,
    );

  it('「7號、9號」這種一串門牌只留第一個（之前的行為）', () => {
    expect(at('新北市永和區測試路7號、9號、11號')).toBe('新北市永和區測試路7號');
    expect(at('測試路5之1號，7號')).toBe('新北市永和區測試路5之1號');
  });

  it('門牌範圍不動（以前「1號至187號、2號至194號」會被縮成「1號至187號至194號」）', () => {
    expect(at('新北市永和區永平路1號至187號、2號至194號、永平路81巷1號至9號、2號至10號')).toBe(
      '新北市永和區永平路1號至187號、2號至194號、永平路81巷1號至9號、2號至10號',
    );
    expect(at('新北市板橋區新興路9至59、22至72號', '板橋區')).toBe('新北市板橋區新興路9至59、22至72號');
    expect(at('測試路7號、9號至11號')).toBe('新北市永和區測試路7號、9號至11號');
  });
});

describe('新北市：市場處網站「迺夜市」', () => {
  const out = NTPC_NIGHT_MARKETS.read(RECORDS, rc);
  const find = (name: string) => out.candidates.find((c) => c.name === name);

  it('合法夜市收成合法夜市、列管夜市收成合法性未查證（ADR-0021）；網址不對、沒有營業範圍、看不出區的列在審核紀錄不收', () => {
    expect(out.candidates.map((c) => [c.name, c.district, c.legal, c.kind])).toEqual([
      ['板橋湳雅夜市', '板橋區', '合法夜市', '夜市'],
      ['新興夜市', '板橋區', '合法夜市', '夜市'],
      ['樂華觀光夜市', '永和區', '合法夜市', '夜市'],
      ['興仁夜市', '樹林區', '合法性未查證', '夜市'],
      ['龍鳳夜市', '鶯歌區', '合法夜市', '夜市'],
      ['南雅夜市', '鶯歌區', '合法夜市', '夜市'],
    ]);
    expect(out.skipped).toEqual([
      { dataset: 'ntpc-night', name: '測試夜市', reason: '頁面網址不是市場處網站的夜市頁（http://example.com/a）' },
      { dataset: 'ntpc-night', name: '空白夜市', reason: '頁面沒寫營業範圍，不知道在哪裡' },
      { dataset: 'ntpc-night', name: '外星區某夜市（合法夜市）', reason: '標題看不出區、名稱或市場處的分類（合法夜市／列管夜市）' },
    ]);
  });

  it('市場處的分類寫進審核紀錄；合法性只有兩種對法（列管夜市沒有對應的分類，標未查證、不猜）', () => {
    expect(NTPC_NIGHT_LEGAL).toEqual({ 合法夜市: '合法夜市', 列管夜市: '合法性未查證' });
    // 審核紀錄寫市場處頁面上的名稱（名稱對照在後面才換成 App 的）
    expect(out.notes.filter((n) => n.note.includes('列管夜市')).map((n) => [n.name, n.note])).toEqual([
      ['興仁花園夜市', '市場處列為「列管夜市」：列冊管理、沒有取得設置許可，不是合法夜市；收錄、標「合法性未查證」（ADR-0021）'],
    ]);
    // 合法夜市不會多出列管的紀錄
    expect(out.notes.some((n) => n.name === '新興夜市' && n.note.includes('列管'))).toBe(false);
  });

  it('App 已有的興仁夜市：名稱照 App 的（市場處的「興仁花園夜市」當別名）；營業時段照市場處寫明的營業日', () => {
    expect(find('興仁夜市')?.aliases).toEqual(['興仁花園夜市']);
    expect(find('興仁夜市')?.address).toBe('新北市樹林區保安街2段70號');
    expect(find('興仁夜市')?.source).toEqual({
      kind: 'official_site',
      title: '新北市政府市場處「迺夜市」：興仁花園夜市',
      publisher: '新北市政府市場處',
      url: XINGREN_PAGE,
    });
    expect(find('興仁夜市')?.sessions.map((s) => [s.sessionType, s.recurrence, s.opensAt, s.closesAt, s.note])).toEqual([
      ['夜市', '每週三、五、六、日', '17:00', '00:00', ''],
    ]);
  });

  it('營業範圍自己寫了區的，地址不重複寫區（沙崙夜市「淡水區沙崙路181巷6弄」）', () => {
    expect(ntpcNightAddress('淡水區', '淡水區沙崙路181巷6弄')).toBe('新北市淡水區沙崙路181巷6弄');
    expect(ntpcNightAddress('淡水區', '英專路1號至97號、2號至106號')).toBe('新北市淡水區英專路1號至97號、2號至106號');
    // 只拿掉開頭的區：範圍中間提到別的區不動
    expect(ntpcNightAddress('板橋區', ' 裕民街1號至147號 ')).toBe('新北市板橋區裕民街1號至147號');
    const shalun = NTPC_NIGHT_MARKETS.read(
      [
        {
          title: '淡水區沙崙夜市（列管夜市）',
          hours: '每週五、日下午5時至晚間10時',
          range: '淡水區沙崙路181巷6弄',
          stalls: '約43攤',
          basis: '',
          updated: '113年8月13日',
          url: PAGE(71, '8e33057f-f05b-47e4-9546-aad2fa14b504'),
        },
      ],
      rc,
    );
    expect(shalun.candidates.map((c) => [c.name, c.district, c.address, c.legal])).toEqual([
      ['沙崙夜市', '淡水區', '新北市淡水區沙崙路181巷6弄', '合法性未查證'],
    ]);
    expect(shalun.candidates[0]?.sessions.map((s) => [s.recurrence, s.opensAt, s.closesAt])).toEqual([['每週五、日', '17:00', '22:00']]);
  });

  it('營業範圍分單雙號寫的（民安街夜市，頁面上分兩行）：整段放括號，不寫成「新北市中和區單號：…」', () => {
    const range = '單號：民安街員山路交叉口至民安街25巷不含民安街31至45號；雙號：民安街員山路交叉口至積穗國中';
    expect(ntpcNightAddress('中和區', range)).toBe(`新北市中和區（${range}）`);
    expect(ntpcNightAddress('中和區', '雙號：民安街員山路交叉口至積穗國中')).toBe('新北市中和區（雙號：民安街員山路交叉口至積穗國中）');
    // 路名裡有「號」但不是單雙號開頭的，照舊
    expect(ntpcNightAddress('板橋區', '裕民街1號至147號、2號至134號')).toBe('新北市板橋區裕民街1號至147號、2號至134號');
    const minan = NTPC_NIGHT_MARKETS.read(
      [
        {
          title: '中和區民安街夜市（列管夜市）',
          hours: '每日下午4時至晚間10時',
          range,
          stalls: '約61攤',
          basis: '',
          updated: '113年8月5日',
          url: PAGE(62, '0e389a80-a18f-4dfc-ad48-4e111b7d783f'),
        },
      ],
      rc,
    );
    expect(minan.candidates.map((c) => [c.name, c.district, c.address, c.legal])).toEqual([
      ['民安街夜市', '中和區', `新北市中和區（${range}）`, '合法性未查證'],
    ]);
    expect(minan.candidates[0]?.sessions.map((s) => [s.recurrence, s.opensAt, s.closesAt])).toEqual([['每天', '16:00', '22:00']]);
    // 營業範圍空白（頁面沒寫）照舊略過：沒有地址就不知道在哪裡
    expect(minan.skipped).toEqual([]);
    const blank = NTPC_NIGHT_MARKETS.read(
      [{ title: '中和區民安街夜市（列管夜市）', hours: '每日下午4時至晚間10時', range: '', url: PAGE(62, '0e389a80-a18f-4dfc-ad48-4e111b7d783f') }],
      rc,
    );
    expect(blank.candidates).toEqual([]);
    expect(blank.skipped.map((s) => s.reason)).toEqual(['頁面沒寫營業範圍，不知道在哪裡']);
  });

  it('App 已有的湳雅照 App 的名稱（市場處的名稱當別名）；一個夜市一個資料來源（那一頁）', () => {
    expect(find('板橋湳雅夜市')?.aliases).toEqual(['湳雅觀光夜市']);
    expect(find('板橋湳雅夜市')?.source).toEqual({
      kind: 'official_site',
      title: '新北市政府市場處「迺夜市」：湳雅觀光夜市',
      publisher: '新北市政府市場處',
      url: NANYA_PAGE,
    });
    expect(find('龍鳳夜市')?.source).toEqual({
      kind: 'official_site',
      title: '新北市政府市場處「迺夜市」：龍鳳夜市',
      publisher: '新北市政府市場處',
      url: LONGFENG_PAGE,
    });
    expect(NTPC_NIGHT_MARKETS.source.url).toBe(NTPC_NIGHT_LIST_URL);
  });

  it('地址＝新北市＋區＋營業範圍；營業時段照頁面（寫明營業日，沒有推定的備註）', () => {
    expect(find('新興夜市')?.address).toBe('新北市板橋區新興路9至59、22至72號');
    expect(find('南雅夜市')?.address).toBe('新北市鶯歌區南雅路26號至52號、南雅路29號至55號及建國路232巷1號至3號、建國路232巷2號');
    const sessions = (name: string) => find(name)?.sessions.map((s) => [s.sessionType, s.recurrence, s.opensAt, s.closesAt, s.note]);
    expect(sessions('新興夜市')).toEqual([['夜市', '每天', '16:00', '00:00', '']]);
    expect(sessions('龍鳳夜市')).toEqual([['夜市', '每週二、五、六', '16:30', '21:30', '']]);
    expect(sessions('南雅夜市')).toEqual([['夜市', '每天', '15:00', '23:00', '']]);
    expect(sessions('板橋湳雅夜市')).toEqual([['夜市', '每天', '16:00', '00:00', '']]);
  });

  it('攤數、設置依據、頁面更新日只記在審核紀錄（App 沒有對應欄位）', () => {
    expect(out.notes.find((n) => n.name === '龍鳳夜市')?.note).toBe(
      '市場處頁面：攤數約150攤；設置依據【經市場處113年9月13日新北市攤字第1134594744號函核准設置】；頁面更新日 113年9月16日（App 沒有對應欄位，只記在這裡）',
    );
    expect(out.notes.find((n) => n.name === '南雅夜市')?.note).toBe('市場處頁面：攤數約30攤；頁面更新日 114年2月14日（App 沒有對應欄位，只記在這裡）');
  });
});

describe('新北市的合併（清冊＞市場處夜市＞經濟部夜市清單）', () => {
  const night = datasetOf('ntpc-night').read(RECORDS, rc);
  const moea = datasetOf('95760').read(exportXmlRecords(MOEA_XML), rc);
  const order = COUNTY_DATASETS['65000']?.map((d) => d.id) ?? [];
  const merged = mergeCandidates([...night.candidates, ...moea.candidates], order, NEW_TAIPEI);
  const find = (name: string) => merged.venues.find((v) => v.name === name);

  it('順序：兩份清冊、市場處夜市、市場處市場頁（只補營業時段）、經濟部夜市清單', () => {
    expect(order).toEqual(['125838', '125863', 'ntpc-night', 'ntpc-market', '95760', 'ntpc-roster', 'ntpc-vendor']);
  });

  it('湳雅、樂華和經濟部的合成一個：名稱是 App 已有的，營業時段用市場處寫明營業日的（出處是那一頁）', () => {
    expect(find('板橋湳雅夜市')).toMatchObject({
      legal: '合法夜市',
      kind: '夜市',
      datasets: ['ntpc-night', '95760'],
      sessionDataset: 'ntpc-night',
      sessions: [{ sessionType: '夜市', recurrence: '每天', opensAt: '16:00', closesAt: '00:00', note: '' }],
    });
    expect(find('板橋湳雅夜市')?.sessionSource?.url).toBe(NANYA_PAGE);
    expect(find('樂華觀光夜市')).toMatchObject({ datasets: ['ntpc-night', '95760'], sessionDataset: 'ntpc-night' });
    expect(find('樂華觀光夜市')?.sessions[0]?.note).toBe('');
  });

  it('市場處列為列管夜市的興仁夜市：用市場處那一頁（合法性未查證），經濟部清單那一列不收（原因寫在審核紀錄）', () => {
    expect(moea.candidates.map((c) => c.name)).toEqual(['板橋湳雅夜市', '樂華觀光夜市']);
    expect(moea.skipped).toEqual([{ dataset: '95760', name: '興仁夜市', reason: NTPC_MOEA_NIGHT_EXCLUDE['興仁夜市'] }]);
    expect(merged.venues.filter((v) => v.name.includes('興仁')).map((v) => [v.name, v.legal, v.datasets])).toEqual([
      ['興仁夜市', '合法性未查證', ['ntpc-night']],
    ]);
    expect(find('興仁夜市')?.sessionSource?.url).toBe(XINGREN_PAGE);
    expect(merged.venues.map((v) => v.name)).toEqual(['板橋湳雅夜市', '新興夜市', '樂華觀光夜市', '興仁夜市', '龍鳳夜市', '南雅夜市']);
  });

  it('對照表、排除名單都對得到資料；官網或經濟部資料改了寫法、對不到時列出來（轉檔會停）', () => {
    // 市場處市場頁（ntpc-market）的對照表在 newtaipei-markets.test.ts、集合攤販名冊（ntpc-roster）與市場處集合攤販頁
    // （ntpc-vendor）的在 newtaipei-vendors.test.ts 檢查：這裡沒有那幾份的資料
    const elsewhere = new Set(['ntpc-market', 'ntpc-roster', 'ntpc-vendor']);
    const datasets = (COUNTY_DATASETS['65000'] ?? []).filter((d) => !elsewhere.has(d.id));
    const rows = [...night.candidates, ...night.skipped, ...moea.candidates, ...moea.skipped];
    expect(staleOverrides(rows, datasets)).toEqual([]);
    const noNanya = NTPC_NIGHT_MARKETS.read(RECORDS.filter((r) => !r.title?.includes('湳雅') && !r.title?.includes('興仁')), rc);
    const moeaWithoutXingren = datasetOf('95760').read(exportXmlRecords(MOEA_XML.replace(/<row>.*興仁夜市.*<\/row>\n/, '')), rc);
    expect(staleOverrides([...noNanya.candidates, ...moeaWithoutXingren.candidates], datasets)).toEqual([
      '市場處夜市名稱對照（App 已有的名稱）的「板橋湳雅夜市」對不到 ntpc-night 的任何一筆',
      '市場處夜市名稱對照（App 已有的名稱）的「興仁夜市」對不到 ntpc-night 的任何一筆',
      '經濟部夜市排除名單的「興仁夜市」對不到 95760 的任何一筆',
    ]);
  });
});

describe('新北市 3 個新的合法夜市：標定位置、只輸出標定的、過 App 的匯入檢查', () => {
  const night = datasetOf('ntpc-night').read(RECORDS, rc);
  const moea = datasetOf('95760').read(exportXmlRecords(MOEA_XML), rc);
  const order = COUNTY_DATASETS['65000']?.map((d) => d.id) ?? [];
  const { venues } = mergeCandidates([...night.candidates, ...moea.candidates], order, NEW_TAIPEI);
  // 2026-12-11 的標定（docs/DATA_SOURCES.md「新北市政府市場處的夜市」）：新興、南雅是營業範圍門牌的中間；龍鳳是底圖標示
  const pins: NationalPin[] = [
    { name: '新興夜市', district: '板橋區', lng: 121.455608, lat: 25.006748, error_m: 60, basis: '測試：營業範圍門牌的中間' },
    { name: '龍鳳夜市', district: '鶯歌區', lng: 121.332965, lat: 24.973464, error_m: 30, basis: '測試：底圖標示「龍鳳夜市」' },
    { name: '南雅夜市', district: '鶯歌區', lng: 121.348685, lat: 24.954072, error_m: 70, basis: '測試：營業範圍門牌的中間' },
  ];
  const { byVenue, problems } = matchPins(pins, venues);
  const outcomes = classifyOutcomes(venues, () => null, estimateWithPins(() => null, byVenue, BOUNDARIES), BOUNDARIES, NEW_TAIPEI, {
    doorplate: true,
    toilets: false,
  });

  it('標定點都對到場地；App 已有的湳雅、樂華、興仁沒有標定點，不輸出', () => {
    expect(problems).toEqual([]);
    expect(venues.map((v) => v.name)).toContain('興仁夜市');
    expect(outcomes.filter(isPinned).map((o) => [o.venue.name, o.serverDistrict])).toEqual([
      ['新興夜市', '板橋區'],
      ['龍鳳夜市', '鶯歌區'],
      ['南雅夜市', '鶯歌區'],
    ]);
  });

  it('一個夜市一份 CSV（來源是那一頁）；長的營業範圍地址、時段都過 App 的匯入檢查', () => {
    const files = buildNationalFiles(outcomes.filter(isPinned), NEW_TAIPEI);
    expect(files.map((f) => `${f.folder}/${f.fileName}`)).toEqual([
      `${NATIONAL_FOLDERS.estimated}/新北市政府市場處「迺夜市」：南雅夜市.csv`,
      `${NATIONAL_FOLDERS.estimated}/新北市政府市場處「迺夜市」：新興夜市.csv`,
      `${NATIONAL_FOLDERS.estimated}/新北市政府市場處「迺夜市」：龍鳳夜市.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/新北市政府市場處「迺夜市」：南雅夜市.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/新北市政府市場處「迺夜市」：新興夜市.csv`,
      `${NATIONAL_FOLDERS.estimatedSessions}/新北市政府市場處「迺夜市」：龍鳳夜市.csv`,
    ]);
    expect(checkNationalFiles(files, TODAY)).toEqual([]);
  });

  it('位置確認檔：伺服器會判的區代碼；過寫入包的位置確認檢查', () => {
    const locations = pinLocations(outcomes, NEW_TAIPEI);
    expect(locations.map((l) => [l.name, l.district_code])).toEqual([
      ['新興夜市', '65000010'],
      ['龍鳳夜市', '65000080'],
      ['南雅夜市', '65000080'],
    ]);
    expect(checkLocations(JSON.parse(JSON.stringify(locations)))).toEqual([]);
  });
});
