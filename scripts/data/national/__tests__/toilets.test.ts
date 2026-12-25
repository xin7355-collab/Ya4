/**
 * 環境部全國公廁資料換場地座標（toilets.ts）：一頁資料的讀法、公廁名稱→場所名稱、名稱鍵、分組、比對的三層
 * （名稱＋地址／只有地址／只有名稱）、確切與估計的分界，以及要手動的原因、輸出的 CSV、審核紀錄。
 * 測試資料是公廁資料實際的寫法（名稱、地址、座標照原值；「巿」是原資料的異體字），只挑要測的幾間，
 * 另外加幾間不收的（區碼不對、座標寫反、沒有座標）與一間測「兩區都對到」的假公廁（標明）。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { coordText, distanceM, errorMeters } from '../../taichung/drafts';
import { KAOHSIUNG_PUBLIC_MARKETS } from '../kaohsiung';
import { MOEA_MARKETS_SOURCE } from '../moea';
import {
  type NationalVenue,
  NATIONAL_FOLDERS,
  buildNationalFiles,
  checkNationalFiles,
  classifyOutcomes,
  countyContext,
  parseDistrictBoundaries,
} from '../national';
import { reviewMarkdown } from '../report';
import {
  TOILET_ADDRESS_ERROR_M,
  TOILET_NAME_ONLY_ERROR_M,
  TOILET_SOURCE,
  type ToiletResult,
  centerAndSpread,
  fixLookalikes,
  groupToilets,
  matchToilets,
  parseToiletPage,
  toiletErrorM,
  toiletNameKey,
  toiletPlace,
  toiletResult,
} from '../toilets';

const TODAY = '2026-12-10';
const SEED = readFileSync(join(__dirname, '../../../../supabase/seed/01_admin_areas.sql'), 'utf8');
const KAOHSIUNG = countyContext('64000');
const KEELUNG = countyContext('10017');
const PINGTUNG = countyContext('10013');
const YILAN = countyContext('10002');
const PENGHU = countyContext('10016');

/** API 的一筆（其他欄位省略；經緯度是字串，和 API 一樣） */
const t = (county: string, areacode: string, name: string, address: string, latitude: string, longitude: string) => ({
  county,
  areacode,
  name,
  address,
  latitude,
  longitude,
  type: '市場',
});

const KAOHSIUNG_PAGE = JSON.stringify([
  t('64000', '64000030', '哈囉公有巿場-混合廁所', '高雄市左營區尾北里左營下路262號', '22.69089800', '120.29866100'),
  t('64000', '64000120', '(北鳳)鳳山第一公有市場(1-2)-1F混合廁所', '高雄市鳳山區成功里成功里維新路1號', '22.62292700', '120.35857000'),
  t('64000', '64000120', '(北鳳)鳳山第一公有市場(1-1)-1F混合廁所', '高雄市鳳山區成功里維新路65巷14號', '22.62343400', '120.35955300'),
  t('64000', '64000010', '鹽埕第一公有市場(鹽一市場)-混合廁所', '高雄市鹽埕區中原里新樂街213之17號對面', '22.62511523', '120.28214211'),
  t('64000', '64000020', '鼓山第三公有零售市場-內惟市場-混合廁所', '高雄市鼓山區光榮里九如四路1460巷45號', '22.65940809', '120.28051972'),
  t('64000', '64000020', '高雄市民有瑞豐零售市場(瑞豐大市場)-1F女廁', '高雄市鼓山區裕興里華榮路543-76號', '22.66996677', '120.29309392'),
  t('64000', '64000290', '梓官區-第一公有市場-男廁', '高雄市梓官區梓義里中崙路市場巷78號', '22.76022438', '120.26857370'),
  t('64000', '64000330', '甲仙區-公有市場-男廁', '高雄市甲仙區和安里和安街103號', '23.08456309', '120.58846951'),
  t('64000', '64000330', '甲仙區-公有市場-女廁', '高雄市甲仙區和安里和安街103號', '23.08456309', '120.58846951'),
  t('64000', '64000330', '甲仙區-衛生所1F-女廁', '高雄市甲仙區和安里中山路52號', '23.08395269', '120.58745027'),
  t('64000', '64000190', '岡山區文賢市場-男廁', '高雄市岡山區平安里岡山路239號', '22.79303251', '120.29506832'),
  // 不收的：區碼不是高雄市的區、經緯度寫反、沒有座標、沒有名稱
  t('64000', '64000999', '測試市場-男廁', '高雄市某區某路1號', '22.6', '120.3'),
  t('64000', '64000030', '座標寫反市場-男廁', '高雄市左營區某路2號', '120.29866100', '22.69089800'),
  t('64000', '64000030', '沒有座標市場-男廁', '高雄市左營區某路3號', '', ''),
  t('64000', '64000030', '', '高雄市左營區某路4號', '22.69', '120.29'),
  // 別的縣市的（不算不收，直接略過）與不是物件的
  t('10017', '10017070', '信義市場1F-女廁', '基隆市信義區義昭里信二路204號', '25.12948200', '121.75273061'),
  null,
  'x',
]);

const KEELUNG_PAGE = JSON.stringify([
  t('10017', '10017040', '博愛市場1F-女廁', '基隆市仁愛區博愛里愛三路21號', '25.12757800', '121.74187600'),
  t('10017', '10017040', '博愛市場1F-男廁', '基隆市仁愛區博愛里愛三路21號', '25.12763900', '121.74199100'),
  t('10017', '10017040', '博愛市場2F-男廁', '基隆市仁愛區博愛里愛三路21號', '25.12757800', '121.74187600'),
  t('10017', '10017040', '仁愛市場-靠愛一路2F-女廁', '基隆市仁愛區博愛里愛三路21號', '25.12759760', '121.74194813'),
  t('10017', '10017040', '仁愛市場1F-男廁', '基隆市仁愛區博愛里愛三路21號', '25.12760974', '121.74200177'),
  t('10017', '10017070', '信義市場1F-女廁', '基隆市信義區義昭里信二路204號', '25.12948200', '121.75273061'),
  t('10017', '10017070', '信義市場2F-男廁', '基隆市信義區義昭里信二路204號', '25.12947229', '121.75270915'),
  t('10017', '10017070', '市場及商業發展科1F-男廁', '基隆市信義區義昭里信二路224巷8號', '25.13005700', '121.75212800'),
  t('10017', '10017020', '七堵零售市場-女廁', '基隆市七堵區正光里南興路37號', '25.09714196', '121.71409607'),
  t('10017', '10017070', '東光市場-混合廁所', '基隆市信義區東明里東信路55巷17號', '25.12695500', '121.76573800'),
  // 假的：仁愛區也有一間「東光市場」（測兩區都對到、分不出是哪一個）
  t('10017', '10017040', '東光市場-男廁', '基隆市仁愛區某路1號', '25.12760000', '121.74200000'),
]);

/** 澎湖：北辰公有市場（8 間裡的 2 間，相距約 290 公尺）；赤崁攤販集中場三間有一間登在 5 公里外（原值） */
const PENGHU_PAGE = JSON.stringify([
  t('10016', '10016010', '北辰公有市場1F前女廁', '澎湖縣馬公市陽明里北辰街20號', '23.56965642', '119.57169771'),
  t('10016', '10016010', '北辰公有市場2F前男廁', '澎湖縣馬公市陽明里北辰街20號', '23.57217000', '119.57250900'),
  t('10016', '10016030', '赤崁攤販集中場女廁', '澎湖縣白沙鄉赤崁村359號', '23.66713685', '119.60148096'),
  t('10016', '10016030', '赤崁攤販集中場無障礙廁所', '澎湖縣白沙鄉赤崁村359號', '23.66728425', '119.60197449'),
  t('10016', '10016030', '赤崁攤販集中場男廁', '澎湖縣白沙鄉赤崁村359號', '23.71177600', '119.60915300'),
]);

const kaohsiungToilets = parseToiletPage(KAOHSIUNG_PAGE, KAOHSIUNG);
const kaohsiungGroups = groupToilets(kaohsiungToilets.records, KAOHSIUNG);
const keelungGroups = groupToilets(parseToiletPage(KEELUNG_PAGE, KEELUNG).records, KEELUNG);
const penghuGroups = groupToilets(parseToiletPage(PENGHU_PAGE, PENGHU).records, PENGHU);

function venue(over: Partial<NationalVenue> & Pick<NationalVenue, 'name'>): NationalVenue {
  return {
    id: 'N001',
    aliases: [],
    district: null,
    addresses: [],
    legal: '公有市場',
    kind: '公有市場',
    sessions: [],
    coords: null,
    phone: null,
    dataset: '59855',
    source: MOEA_MARKETS_SOURCE,
    sessionDataset: null,
    sessionSource: null,
    datasets: ['59855'],
    ...over,
  };
}

const groupNamed = (groups: ReturnType<typeof groupToilets>, place: string) => {
  const g = groups.find((x) => x.place === place);
  if (!g) throw new Error(`沒有「${place}」這一組`);
  return g;
};

describe('公廁資料的一頁（parseToiletPage）', () => {
  it('只留這個縣市的；區碼不是這個縣市的區、沒有名稱、座標不是那一區（寫反、沒有座標）的不收，回傳數量', () => {
    expect(kaohsiungToilets.skipped).toBe(4);
    expect(kaohsiungToilets.records).toHaveLength(11);
    expect(kaohsiungToilets.records.map((r) => r.district)).not.toContain('信義區');
    expect(kaohsiungToilets.records[1]).toEqual({
      district: '鳳山區',
      name: '(北鳳)鳳山第一公有市場(1-2)-1F混合廁所',
      address: '高雄市鳳山區成功里成功里維新路1號',
      lng: 120.35857,
      lat: 22.622927,
    });
  });

  it('名稱與地址的「巿」（U+5DFF，字形很像）換回「市」', () => {
    expect(fixLookalikes('哈囉公有巿場')).toBe('哈囉公有市場');
    expect(kaohsiungToilets.records[0]?.name).toBe('哈囉公有市場-混合廁所');
    expect(parseToiletPage(JSON.stringify([t('64000', '64000090', '憲德市場-女廁', '高雄市前鎮區瑞西里瑞和街憲德巿場巷8號', '22.605546', '120.325958')]), KAOHSIUNG).records[0]?.address).toBe(
      '高雄市前鎮區瑞西里瑞和街憲德市場巷8號',
    );
  });

  it('不是 JSON 陣列（API 的回應格式改了、錯誤訊息）就停下來，不當成 0 間', () => {
    expect(() => parseToiletPage('{"message":"rate limit"}', KAOHSIUNG)).toThrow('公廁資料的一頁不是 JSON 陣列');
    expect(() => parseToiletPage('<html>', KAOHSIUNG)).toThrow();
  });
});

describe('公廁名稱 → 場所名稱（toiletPlace）', () => {
  const place = (name: string, ctx = KAOHSIUNG) => toiletPlace(name, ctx);

  it('拿掉開頭的管理分區與公廁本身的說明；括號裡看得出是市場名稱的當別名，其他括號拿掉', () => {
    expect(place('(北鳳)鳳山第一公有市場(1-2)-1F混合廁所')).toEqual({ place: '鳳山第一公有市場', aliases: [], marketish: true });
    expect(place('鹽埕第一公有市場(鹽一市場)-混合廁所')).toEqual({ place: '鹽埕第一公有市場', aliases: ['鹽一市場'], marketish: true });
    expect(place('鼓山第一公有零售市場(哈瑪星菜市仔)-男廁').aliases).toEqual(['哈瑪星菜市仔']);
    expect(place('高雄市民有瑞豐零售市場(瑞豐大市場)-1F女廁')).toEqual({
      place: '高雄市民有瑞豐零售市場',
      aliases: ['瑞豐大市場'],
      marketish: true,
    });
    expect(place('屏東縣萬巒鄉公有零售市場廁所(女廁)', PINGTUNG)).toEqual({ place: '屏東縣萬巒鄉公有零售市場', aliases: [], marketish: true });
  });

  it('用連字號分段：只寫區名的那段接到下一段；其他有市場字的段當別名；「靠愛一路2F」這種不是', () => {
    expect(place('梓官區-第一公有市場-男廁').place).toBe('梓官區第一公有市場');
    expect(place('甲仙區-公有市場-女廁').place).toBe('甲仙區公有市場');
    expect(place('鼓山第三公有零售市場-內惟市場-混合廁所')).toEqual({ place: '鼓山第三公有零售市場', aliases: ['內惟市場'], marketish: true });
    expect(place('仁愛市場-靠愛一路2F-女廁', KEELUNG)).toEqual({ place: '仁愛市場', aliases: [], marketish: true });
    expect(place('博愛市場2F-男廁', KEELUNG).place).toBe('博愛市場');
  });

  it('市場名稱連著「公廁」「廁所」的截在市場（「惠民市場公廁」整段不能當成公廁說明丟掉）；截在最後一個市場字', () => {
    expect(place('惠民市場公廁-男廁', countyContext('09007'))).toEqual({ place: '惠民市場', aliases: [], marketish: true });
    expect(place('中央市場第一商場混合廁', PINGTUNG).place).toBe('中央市場第一商場');
  });

  it('截斷後只剩「市場」的不算市場（市府的「市場及商業發展科」）；沒有市場字的去掉尾巴的廁所說明', () => {
    expect(place('市場及商業發展科1F-男廁', KEELUNG)).toEqual({ place: '市場及商業發展科1F', aliases: [], marketish: false });
    expect(place('中油加盟上盛加油站混合廁', PINGTUNG)).toEqual({ place: '中油加盟上盛加油站', aliases: [], marketish: false });
    expect(place('甲仙區-衛生所1F-女廁')).toEqual({ place: '甲仙區衛生所1F', aliases: [], marketish: false });
  });
});

describe('名稱鍵（toiletNameKey）', () => {
  it('同一個市場在公廁資料與清冊的不同寫法對到同一個鍵', () => {
    const same: [typeof KAOHSIUNG, string, string, string][] = [
      [KAOHSIUNG, '鹽埕示範公有零售市場', '高雄市公有鹽埕示範零售市場', '示範市場'],
      [PINGTUNG, '萬巒鄉公有零售市場', '萬巒公有零售市場', '萬巒市場'],
      [PINGTUNG, '屏東縣萬巒鄉公有零售市場', '萬巒公有零售市場', '萬巒市場'],
      [KAOHSIUNG, '梓官區第一公有市場', '梓官第一公有零售市場', '第1市場'],
      [YILAN, '宜蘭市北館市場', '北館公有零售市場', '北館市場'],
      [KAOHSIUNG, '甲仙區公有市場', '甲仙市場', '甲仙市場'],
      [KAOHSIUNG, '哈囉公有巿場', '哈囉公有零售市場', '哈囉市場'],
      [KAOHSIUNG, '高雄市民有瑞豐零售市場', '瑞豐市場', '瑞豐市場'],
    ];
    for (const [ctx, a, b, key] of same) {
      expect([toiletNameKey(a, ctx), toiletNameKey(b, ctx)]).toEqual([key, key]);
    }
  });

  it('攤販集中場的類型字拿掉；名稱只是互相包含的不會變成同一個鍵（「七堵零售市場」≠「七堵第一公有零售市場」）', () => {
    expect(toiletNameKey('凱旋青年攤販臨時集中場', KAOHSIUNG)).toBe('凱旋青年');
    expect(toiletNameKey('赤崁攤販集中場', PENGHU)).toBe('赤崁');
    // 國字數字換成數字（keyText），區名裡的也一樣，兩邊同一套規則
    expect(toiletNameKey('七堵零售市場', KEELUNG)).toBe('7堵市場');
    expect(toiletNameKey('七堵第一公有零售市場', KEELUNG)).toBe('第1市場');
  });
});

describe('分組與比對（groupToilets／matchToilets）', () => {
  it('同一區、同一個場所名稱的公廁是一組：各間的座標、地址的門牌鍵、場所名稱與別名的名稱鍵都收進來', () => {
    const fengshan = groupNamed(kaohsiungGroups, '鳳山第一公有市場');
    expect(fengshan).toMatchObject({ district: '鳳山區', aliases: [], marketish: true });
    expect(fengshan.points).toHaveLength(2);
    // 開頭的區名拿掉（鍵只在同一區裡比）
    expect([...fengshan.keys]).toEqual(['第1市場']);
    expect(fengshan.exact.size).toBe(2);
    expect([...groupNamed(kaohsiungGroups, '鹽埕第一公有市場').keys]).toEqual(['第1市場', '鹽1市場']);
    expect(groupNamed(keelungGroups, '博愛市場').points).toHaveLength(3);
    expect(groupNamed(keelungGroups, '市場及商業發展科1F').marketish).toBe(false);
  });

  it('名稱＋地址 → 估計位置（各間的平均，誤差 150 公尺）；同一個地址的另一個市場（只有地址那一層）不會蓋過名稱也對上的', () => {
    const v = venue({ name: '博愛公有零售市場', addresses: ['基隆市愛三路21號2樓'] });
    const r = toiletResult(v, keelungGroups, KEELUNG);
    expect(r.match).toMatchObject({ tier: 'name_address', district: '仁愛區', address: '基隆市愛三路21號2樓' });
    expect(r.match?.groups.map((g) => g.place)).toEqual(['博愛市場']);
    // 座標再近也不當確切位置：公廁常登在馬路上或隔壁棟，對照底圖確認之後才發佈（檔頭）
    expect(r.estimate).toEqual({
      lng: (121.741876 + 121.741991 + 121.741876) / 3,
      lat: (25.127578 + 25.127639 + 25.127578) / 3,
      method: 'toilet',
      errorM: TOILET_ADDRESS_ERROR_M,
      basis: `公廁資料「博愛市場」3 間（名稱與地址都對上，彼此相距 ${Math.round(r.match?.spreadM ?? 0)} 公尺內）`,
      address: '基隆市愛三路21號2樓',
      district: '仁愛區',
    });
    expect(r.problem).toBeNull();
  });

  it('只有地址相同、名稱不同：公廁看得出是市場才用（岡山的「文賢市場」）；市府辦公室、衛生所的公廁不用', () => {
    const okayama = toiletResult(
      venue({ name: '岡山第二公有零售市場', district: '岡山區', addresses: ['高雄市岡山區岡山路239號'] }),
      kaohsiungGroups,
      KAOHSIUNG,
    );
    expect(okayama.match?.tier).toBe('address');
    expect(okayama.estimate).toMatchObject({ method: 'toilet', district: '岡山區', errorM: TOILET_ADDRESS_ERROR_M });
    const office = matchToilets(venue({ name: '測試攤販集中場', addresses: ['基隆市信二路224巷8號'] }), keelungGroups, KEELUNG);
    expect(office).toEqual({ match: null, problem: null });
    const clinic = matchToilets(venue({ name: '測試市場', district: '甲仙區', addresses: ['高雄市甲仙區中山路52號'] }), kaohsiungGroups, KAOHSIUNG);
    expect(clinic).toEqual({ match: null, problem: null });
    // 只有主號相同（21之1號對 21號）不算地址相同：可能是隔壁的另一個門牌
    const nextDoor = matchToilets(venue({ name: '測試公有零售市場', district: '仁愛區', addresses: ['基隆市愛三路21之1號'] }), keelungGroups, KEELUNG);
    expect(nextDoor).toEqual({ match: null, problem: null });
  });

  it('只有名稱（地址對不上）→ 估計位置，誤差至少 500 公尺；名稱只是互相包含的不用', () => {
    const r = toiletResult(venue({ name: '甲仙市場', district: '甲仙區', addresses: ['高雄市甲仙區文化路1號'] }), kaohsiungGroups, KAOHSIUNG);
    expect(r.match?.tier).toBe('name');
    expect(r.estimate).toEqual({
      lng: 120.58846951,
      lat: 23.08456309,
      method: 'toilet',
      errorM: TOILET_NAME_ONLY_ERROR_M,
      basis: '公廁資料「甲仙區公有市場」2 間（名稱對上、地址對不上，彼此相距 0 公尺內）',
      address: '高雄市甲仙區文化路1號',
      district: '甲仙區',
    });
    // 地址一樣就是名稱＋地址
    const both = toiletResult(venue({ name: '甲仙市場', district: '甲仙區', addresses: ['高雄市甲仙區和安街103號'] }), kaohsiungGroups, KAOHSIUNG);
    expect([both.match?.tier, both.estimate?.errorM]).toEqual(['name_address', TOILET_ADDRESS_ERROR_M]);
    // 「七堵第一公有零售市場」不會對到「七堵零售市場」
    expect(matchToilets(venue({ name: '七堵第一公有零售市場', district: '七堵區', addresses: ['基隆市七堵區明德一路1號'] }), keelungGroups, KEELUNG).match).toBeNull();
  });

  it('誤差：名稱＋地址或地址相同至少 150 公尺、只有名稱至少 500 公尺；公廁彼此離得更遠就用彼此的距離', () => {
    const r = toiletResult(venue({ name: '北辰公有零售市場', district: '馬公市', addresses: ['澎湖縣馬公市北辰街20號'] }), penghuGroups, PENGHU);
    expect(r.match?.tier).toBe('name_address');
    const spread = r.match?.spreadM ?? 0;
    // 北辰的兩間相距 146 公尺（中心點離最遠的那一間）：還在 150 公尺裡，誤差就是 150
    expect(spread).toBeGreaterThan(100);
    expect(r.estimate?.errorM).toBe(errorMeters(Math.max(spread, TOILET_ADDRESS_ERROR_M)));
    expect(toiletErrorM({ tier: 'name_address', spreadM: 0 })).toBe(150);
    expect(toiletErrorM({ tier: 'address', spreadM: 149 })).toBe(150);
    expect(toiletErrorM({ tier: 'address', spreadM: 151 })).toBe(160);
    expect(toiletErrorM({ tier: 'name', spreadM: 0 })).toBe(500);
    expect(toiletErrorM({ tier: 'name', spreadM: 900 })).toBe(900);
  });

  it('區知道的只找那一區；不知道的（基隆）全縣市找、區用公廁的區；兩區都對到就分不出來（寫原因）', () => {
    const fengshan = venue({ name: '鳳山第一公有零售市場', addresses: ['高雄市鳳山區維新路1號'] });
    expect(matchToilets({ ...fengshan, district: '鳳山區' }, kaohsiungGroups, KAOHSIUNG).match?.district).toBe('鳳山區');
    expect(matchToilets({ ...fengshan, district: '苓雅區' }, kaohsiungGroups, KAOHSIUNG).match).toBeNull();
    const xinyi = toiletResult(venue({ name: '信義公有零售市場', addresses: ['基隆市信二路204號'] }), keelungGroups, KEELUNG);
    expect(xinyi.estimate?.district).toBe('信義區');
    expect(matchToilets(venue({ name: '東光公有零售市場', addresses: ['基隆市東信路55巷'] }), keelungGroups, KEELUNG)).toEqual({
      match: null,
      problem: '公廁資料在信義區、仁愛區都有對到（東光市場、東光市場），分不出是哪一個',
    });
  });

  it('中心點與分散度：最遠的那一間離中心多遠；沒有點就停下來', () => {
    const { center, spreadM } = centerAndSpread([
      { lng: 121.5, lat: 25 },
      { lng: 121.502, lat: 25 },
    ]);
    expect(center).toEqual({ lng: 121.501, lat: 25 });
    expect(spreadM).toBeCloseTo(distanceM(center, { lng: 121.5, lat: 25 }), 6);
    expect(() => centerAndSpread([])).toThrow('沒有點');
  });
});

describe('要手動的原因、輸出的 CSV、審核紀錄', () => {
  const PENGHU_BOUNDARIES = parseDistrictBoundaries(SEED, '10016');
  const venues = [
    venue({ id: 'N001', name: '北辰公有零售市場', district: '馬公市', addresses: ['澎湖縣馬公市北辰街20號'] }),
    // 赤崁：三間公廁有一間在 5 公里外，平均落在海上（區界外）
    venue({ id: 'N002', name: '赤崁攤販集中場', district: '白沙鄉', legal: '攤販集中區', kind: '市集場地', addresses: ['澎湖縣白沙鄉赤崁村大赤崁35-7號'] }),
    venue({ id: 'N003', name: '七美公有零售市場', district: '七美鄉', addresses: ['澎湖縣七美鄉南港村40號'] }),
    venue({ id: 'N004', name: '沒有地址的市場', district: '湖西鄉', addresses: [] }),
    venue({ id: 'N005', name: '沒寫區的市場', district: null, addresses: ['澎湖縣某路1號'] }),
  ];
  const results = new Map<string, ToiletResult>(venues.map((v) => [v.id, toiletResult(v, penghuGroups, PENGHU)]));
  const outcomes = classifyOutcomes(
    venues,
    () => null,
    (v) => results.get(v.id)?.estimate ?? null,
    PENGHU_BOUNDARIES,
    PENGHU,
    { doorplate: false, toilets: true },
  );

  it('沒有門牌檔的縣市：原因寫「對不到公廁資料」；估得出來但落在區界外的照實寫', () => {
    expect(outcomes.map((o) => [o.venue.id, o.group, o.reason])).toEqual([
      ['N001', 'estimated', null],
      ['N002', 'manual', '估計位置不在本縣市的區界內'],
      ['N003', 'manual', '地址對不到公廁資料，也估不出位置'],
      ['N004', 'manual', '沒有地址，名稱也對不到公廁資料'],
      ['N005', 'manual', '資料沒寫區，地址也對不到公廁資料'],
    ]);
    const both = classifyOutcomes([venues[2]!], () => null, () => null, PENGHU_BOUNDARIES, PENGHU, { doorplate: true, toilets: true });
    expect(both[0]?.reason).toBe('地址對不到門牌或公廁資料，也估不出位置');
  });

  it('公廁的座標輸出成估計位置：寫誤差、場地自己的地址（補上公廁所在的區）；全部過 App 的匯入檢查', () => {
    const keelungVenue = venue({ id: 'N010', name: '信義公有零售市場', addresses: ['基隆市信二路204號'] });
    const r = toiletResult(keelungVenue, keelungGroups, KEELUNG);
    const keelungOutcomes = classifyOutcomes(
      [keelungVenue],
      () => null,
      () => r.estimate,
      parseDistrictBoundaries(SEED, '10017'),
      KEELUNG,
      { doorplate: false, toilets: true },
    );
    expect(keelungOutcomes[0]).toMatchObject({ group: 'estimated', serverDistrict: '信義區' });
    const files = buildNationalFiles(keelungOutcomes, KEELUNG);
    expect(files.map((f) => `${f.folder}/${f.fileName}`)).toEqual([`${NATIONAL_FOLDERS.estimated}/公有零售市場基本資料（2017 年）.csv`]);
    const row = files[0]?.rows[1] ?? [];
    // 地址補上公廁所在的區（資料沒寫區）
    expect(row[3]).toBe('基隆市信義區信二路204號');
    expect(row.slice(6, 9)).toEqual([coordText(r.estimate!.lng), coordText(r.estimate!.lat), String(TOILET_ADDRESS_ERROR_M)]);
    expect(checkNationalFiles(files, TODAY)).toEqual([]);

    const penghuFiles = buildNationalFiles(outcomes, PENGHU);
    const estimated = penghuFiles.find((f) => f.folder === NATIONAL_FOLDERS.estimated);
    expect(estimated?.rows.slice(1).map((x) => [x[0], x[3], x[8]])).toEqual([
      ['北辰公有零售市場', '澎湖縣馬公市北辰街20號', String(results.get('N001')?.estimate?.errorM)],
    ]);
    expect(checkNationalFiles(penghuFiles, TODAY)).toEqual([]);
  });

  it('審核紀錄：公廁資料那一行、沒有門牌檔那一行、用公廁資料定位的場地表格（含沒用的）、摘要的數字', () => {
    const report = reviewMarkdown({
      ctx: PENGHU,
      today: TODAY,
      reads: [],
      merged: { venues, unmatched: [] },
      outcomes,
      files: buildNationalFiles(outcomes, PENGHU),
      skipped: [],
      notes: [],
      doorplate: null,
      toilets: { pages: 46, records: 5, skipped: 0, groups: penghuGroups.length, results },
    });
    expect(report.markdown).toContain('- 沒有門牌檔（下載不到或沒有這份資料），座標用公廁資料\n');
    expect(report.markdown).toContain(
      `- ${TOILET_SOURCE.title}（${TOILET_SOURCE.publisher}；${TOILET_SOURCE.url}）讀了 46 頁：澎湖縣 5 間（不收 0 間：區碼不對或座標不在那一區），分成 2 組`,
    );
    expect(report.markdown).toContain('- 確切位置 0（門牌 0、主號門牌 0）、估計位置 1（資料集座標 0、公廁資料 1）、要手動 4');
    expect(report.markdown).toContain('公廁的座標一律是估計位置，對照底圖確認後才發佈。');
    const spread = Math.round(results.get('N001')?.match?.spreadM ?? 0);
    expect(report.markdown).toContain(
      `| N001 | 北辰公有零售市場 | 馬公市 | 名稱＋地址 | 估計（誤差約 ${results.get('N001')?.estimate?.errorM} 公尺） | 北辰公有市場（2 間） | ${spread} 公尺 | 澎湖縣馬公市北辰街20號 |`,
    );
    expect(report.markdown).toMatch(/\| N002 \| 赤崁攤販集中場 \| 白沙鄉 \| 只有名稱 \| 沒用（手動：估計位置不在本縣市的區界內） \| 赤崁攤販集中場（3 間） \| \d+ 公尺 \|/);
    expect(report.summary).toContain('公廁資料：5 間、2 組；估計位置 1');
  });
});

describe('真的資料源', () => {
  it('KAOHSIUNG_PUBLIC_MARKETS 的出處是市府（不是公廁資料：座標的出處另外列在「關於」頁）', () => {
    expect(KAOHSIUNG_PUBLIC_MARKETS.source.publisher).toBe('高雄市政府經濟發展局');
    expect(TOILET_SOURCE).toEqual({ publisher: '環境部環境管理署', title: '全國公廁建檔資料', url: 'https://data.gov.tw/dataset/30794' });
  });
});
