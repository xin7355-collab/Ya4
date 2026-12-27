import { describe, expect, it } from '@jest/globals';

import { CITY_STALL_GUIDES, OPERATOR_RUN_MARKETS, RETAIL_MARKET_ACT } from '@/constants/stallApplication';
import { KAOHSIUNG_OFF_ROAD_GUIDE, ZONE_STALL_GUIDES, ZONES_WITH_OWN_RULES } from '@/constants/zoneStallGuides';
import type { Recruitment, RecruitmentStatus } from '@/types/domain';

import { stallGuide, type StallGuideVenue } from '../stallApplication';

const NOW = new Date('2026-12-26T21:00:00+08:00');

/** 雲林縣虎尾鎮、管理單位是公所、沒有招商資料的公開公有市場 */
const HUWEI: StallGuideVenue = {
  name: '虎尾第二公有零售市場',
  address: '雲林縣虎尾鎮中正路',
  venueKind: 'public_market',
  legalBasis: 'public_market',
  status: 'published',
  countyCode: '10009',
  countyName: '雲林縣',
  districtCode: '10009030',
  districtName: '虎尾鎮',
  managerOrg: '雲林縣虎尾鎮公所',
  recruitments: [],
};
const TAIPEI = {
  countyCode: '63000',
  countyName: '臺北市',
  districtCode: '63000050',
  districtName: '中正區',
  managerOrg: '臺北市市場處',
};

function recruitment(status: RecruitmentStatus, p: Partial<Recruitment> = {}): Recruitment {
  return {
    id: 'r1',
    venueId: 'v1',
    status,
    applyFrom: null,
    applyUntil: null,
    applyMethod: null,
    applyUrl: null,
    selection: null,
    quota: null,
    goodsRestrictions: null,
    foodSafetyReq: null,
    requiredDocuments: [],
    contactNote: null,
    deadlineAt: null,
    resultAnnounceAt: null,
    verificationLevel: 'unverified',
    verifiedAt: null,
    version: 1,
    ...p,
  };
}

/** 某一行的內容（先看的、展開的都找） */
function line(guide: ReturnType<typeof stallGuide>, label: string): string | undefined {
  return [...(guide?.lines ?? []), ...(guide?.steps ?? [])].find((l) => l.label === label)?.text;
}

describe('stallGuide：什麼時候列', () => {
  it('沒有招商資料的公有市場：列', () => {
    expect(stallGuide(HUWEI, NOW)).not.toBeNull();
  });

  it('攤位由經營的人決定的不列：民有市場、私人場地、活動，各縣市都一樣', () => {
    for (const countyCode of [HUWEI.countyCode, ...Object.keys(ZONE_STALL_GUIDES)]) {
      const at = { ...HUWEI, countyCode };
      expect(stallGuide({ ...at, venueKind: 'private_market', legalBasis: 'private_market' }, NOW)).toBeNull();
      expect(stallGuide({ ...at, venueKind: 'fair_ground', legalBasis: 'private_land' }, NOW)).toBeNull();
      expect(stallGuide({ ...at, venueKind: 'event_ground', legalBasis: 'event_permit' }, NOW)).toBeNull();
      expect(stallGuide({ ...at, venueKind: 'night_market', legalBasis: 'unknown' }, NOW)).toBeNull();
    }
  });

  it('類型與合法性要兩個都是公有市場：建國假日花市是市集，還沒查證的市場也不能說它是公有的', () => {
    expect(stallGuide({ ...HUWEI, venueKind: 'fair_ground' }, NOW)).toBeNull();
    expect(stallGuide({ ...HUWEI, legalBasis: 'unknown' }, NOW)).toBeNull();
  });

  it('暫停營業、已歇業不列（現在不收攤商）', () => {
    expect(stallGuide({ ...HUWEI, status: 'temporarily_closed' }, NOW)).toBeNull();
    expect(stallGuide({ ...HUWEI, status: 'permanently_closed' }, NOW)).toBeNull();
  });

  it('正在招攤（招商中、常態招商）不列：那一筆自己就寫了怎麼報名', () => {
    expect(stallGuide({ ...HUWEI, recruitments: [recruitment('open')] }, NOW)).toBeNull();
    expect(stallGuide({ ...HUWEI, recruitments: [recruitment('always_open')] }, NOW)).toBeNull();
    // 好幾筆裡只要有一筆還在招
    expect(stallGuide({ ...HUWEI, recruitments: [recruitment('closed'), recruitment('open')] }, NOW)).toBeNull();
  });

  it('招商結束、額滿、尚未公告：列（告訴攤販下一次怎麼申請）', () => {
    for (const s of ['closed', 'full', 'not_announced'] as const) {
      expect(stallGuide({ ...HUWEI, recruitments: [recruitment(s)] }, NOW)).not.toBeNull();
    }
  });

  it('資料庫還寫招商中、但截止時間到了：算截止，當下那一刻就列', () => {
    const recruitments = [recruitment('open', { deadlineAt: '2026-12-28T12:00:00+08:00' })];
    expect(stallGuide({ ...HUWEI, recruitments }, new Date('2026-12-28T11:59:59+08:00'))).toBeNull();
    expect(stallGuide({ ...HUWEI, recruitments }, new Date('2026-12-28T12:00:00+08:00'))).not.toBeNull();
  });
});

describe('stallGuide：縣市自己沒有寫的，用零售市場管理條例', () => {
  it('先列空攤公告與申請資格，問的是管這座市場的公所，不是縣政府', () => {
    expect(stallGuide(HUWEI, NOW)?.lines).toEqual([
      { label: '空攤公告', text: '哪裡有空攤、什麼時候受理，要問雲林縣虎尾鎮公所。' },
      { label: '申請資格', text: '已成年、設籍雲林縣；一戶一攤為原則。' },
    ]);
  });

  it('申請步驟：向公所填申請書、優先順序、拿到以後的規定；沒有「要準備」「優惠」就不列空的', () => {
    const guide = stallGuide(HUWEI, NOW);
    expect(guide?.steps.map((s) => s.label)).toEqual(['怎麼申請', '怎麼決定', '拿到以後', '頂讓攤位']);
    expect(line(guide, '怎麼申請')).toBe('向雲林縣虎尾鎮公所填申請書。');
    expect(line(guide, '怎麼決定')).toContain('有攤販營業許可的人優先');
    expect(line(guide, '拿到以後')).toContain('1 個月內加入市場的自治組織');
    expect(line(guide, '拿到以後')).toContain('不能轉租或分租');
    expect(line(guide, '拿到以後')).toContain('一次最長 4 年');
  });

  it('頂讓：先問管這座市場的機關、不要先付錢；沒有查到縣市自己的規定就不列「接手的人」', () => {
    const guide = stallGuide(HUWEI, NOW);
    expect(line(guide, '頂讓攤位')).toBe(
      '有人要把攤位頂讓給你，先問雲林縣虎尾鎮公所能不能轉讓，不要先付錢。' +
        '原本的攤商用滿 2 年才能申請，核准了才算數；私下轉讓、轉租，限期不改就會收回攤位。',
    );
    expect(line(guide, '接手的人')).toBeUndefined();
    // 管理單位查不到、也沒有把握問誰的：不猜機關名稱，照樣要提醒
    const lieyu = { countyCode: '09020', countyName: '金門縣', districtCode: '09020050', districtName: '烈嶼鄉' };
    expect(line(stallGuide({ ...HUWEI, ...lieyu, managerOrg: null }, NOW), '頂讓攤位')).toContain(
      '先問管理這座市場的機關能不能轉讓',
    );
  });

  it('按鈕看條例；依據寫條例與查的日期，不說是哪個機關的網站', () => {
    const guide = stallGuide(HUWEI, NOW);
    expect(guide?.links).toEqual([{ label: '看零售市場管理條例', url: RETAIL_MARKET_ACT.url }]);
    expect(guide?.note).toBe(
      '依據：零售市場管理條例（2026/12/26 查）。規定和日期會變，以公告為準。整座出租或委託民間經營的市場，攤位要問經營的廠商。',
    );
  });

  it('沒有管理單位：縣問場地所在的公所、三個市問市政府管市場的單位；公所沒把握的也不寫錯機關', () => {
    expect(line(stallGuide({ ...HUWEI, managerOrg: null }, NOW), '怎麼申請')).toBe('向雲林縣虎尾鎮公所填申請書。');
    const hsinchu = { countyCode: '10018', countyName: '新竹市', districtCode: '10018020', districtName: '北區' };
    expect(line(stallGuide({ ...HUWEI, ...hsinchu, managerOrg: null }, NOW), '空攤公告')).toBe(
      '哪裡有空攤、什麼時候受理，要問新竹市政府產業發展處。',
    );
    // 金門縣烈嶼鄉：沒有把握的機關不猜
    const lieyu = { countyCode: '09020', countyName: '金門縣', districtCode: '09020050', districtName: '烈嶼鄉' };
    expect(line(stallGuide({ ...HUWEI, ...lieyu, managerOrg: null }, NOW), '怎麼申請')).toBe(
      '向管理這座市場的機關填申請書。',
    );
  });
});

describe('stallGuide：攤位區交給民間公司經營的公有市場', () => {
  const TAICHUNG = {
    countyCode: '66000',
    countyName: '臺中市',
    districtCode: '66000070',
    districtName: '南屯區',
    managerOrg: '臺中市政府經濟發展局',
  };
  const CHUNSHE = { ...HUWEI, ...TAICHUNG, name: '春社市場' };

  it('只寫跟誰租、先問誰；市府的空攤公告、設籍資格、申請步驟、頂讓都不列', () => {
    expect(stallGuide(CHUNSHE, NOW)).toEqual({
      title: '這座市場的攤位跟誰租',
      lines: [
        { label: '跟誰租', text: '市府把攤位區整個交給民間公司經營，攤位要跟那家公司談，不是向市府申請。' },
        { label: '先問誰', text: '現在是哪一家公司、還有沒有攤位，先問臺中市政府經濟發展局。' },
      ],
      steps: [],
      links: [],
      note:
        '依據：臺中市公有市場委託經營清冊、市府新聞（2026/12/27 查）。' +
        '經營的公司會換，契約到期後也可能改由市府自己管。',
    });
  });

  it('名單上的每一座都是這樣寫，依據照各自的縣市', () => {
    for (const [countyCode, { basis, names }] of Object.entries(OPERATOR_RUN_MARKETS)) {
      for (const name of names) {
        const guide = stallGuide({ ...HUWEI, countyCode, name, managerOrg: '某某局' }, NOW);
        expect([name, guide?.title]).toEqual([name, '這座市場的攤位跟誰租']);
        expect(line(guide, '先問誰')).toContain('先問某某局。');
        expect(guide?.note.startsWith(`依據：${basis}（`)).toBe(true);
      }
    }
  });

  it('同一個縣市的其他市場、別的縣市同名的市場，照一般的公有市場寫', () => {
    for (const other of [
      { ...CHUNSHE, name: '第二市場' },
      { ...CHUNSHE, name: '后里第一市場' }, // 只有後棟 2 樓租出去，其他攤位照常
      { ...HUWEI, name: '春社市場' },
      { ...HUWEI, countyCode: '68000', countyName: '桃園市', name: '東門公有零售市場' }, // 原本的攤商還在
    ]) {
      expect([other.name, stallGuide(other, NOW)?.title]).toEqual([other.name, '公有市場的攤位怎麼申請']);
    }
  });

  it('管理單位查不到的，先問的是市政府管市場的單位；正在招攤、已歇業的一樣不列', () => {
    expect(line(stallGuide({ ...CHUNSHE, managerOrg: null }, NOW), '先問誰')).toContain('先問臺中市政府經濟發展局。');
    expect(stallGuide({ ...CHUNSHE, recruitments: [recruitment('always_open')] }, NOW)).toBeNull();
    expect(stallGuide({ ...CHUNSHE, status: 'permanently_closed' }, NOW)).toBeNull();
  });
});

describe('stallGuide：縣市自己有寫的用縣市的', () => {
  it('市府寫的每一句都會出現在畫面上（漏接一個欄位不會出錯，只會少一行、沒有人發現）', () => {
    for (const [countyCode, g] of Object.entries(CITY_STALL_GUIDES)) {
      const guide = stallGuide({ ...HUWEI, countyCode }, NOW);
      const shown = [...(guide?.lines ?? []), ...(guide?.steps ?? [])].map((l) => l.text);
      const written = [
        g.announce,
        g.who,
        g.how,
        g.bring,
        g.pick,
        g.fee,
        g.discount,
        g.grant,
        g.transfer,
        ...(g.ways ?? []).map((w) => w.text),
      ];
      expect({ countyCode, missing: written.filter((t) => t !== undefined && !shown.includes(t)) }).toEqual({
        countyCode,
        missing: [],
      });
    }
  });

  it('臺北：空攤明細表、三種申請方式、要帶的東西，按鈕連到市場處', () => {
    const guide = stallGuide({ ...HUWEI, ...TAIPEI }, NOW);
    expect(line(guide, '空攤公告')).toContain('「公有市(商)場空攤明細表」');
    // 一種一行：一般人最用得到的兩種放前面，限身分的長期配租放最後；不再另寫一行申請資格
    expect(guide?.lines.map((l) => l.label)).toEqual(['空攤公告', '短期使用', '公開標租', '長期配租']);
    // 短期使用的期限：明細表寫 6 個月，法規 2026 年 5 月起最長 12 個月，兩個都要講
    expect(line(guide, '短期使用')).toContain('明細表寫 6 個月（2026 年 5 月起規定最長可以到 12 個月），期滿不能續約');
    expect(line(guide, '短期使用')).toContain('同一攤先申請的優先');
    expect(line(guide, '公開標租')).toContain('成年的中華民國國民都能投標');
    expect(line(guide, '長期配租')).toContain('限設籍臺北市滿 6 個月');
    // 怎麼決定已經寫在各自那一行，不再套條例的優先順序
    expect(guide?.steps.map((s) => s.label)).toEqual(['怎麼申請', '要準備', '優惠', '拿到以後', '頂讓攤位', '接手的人']);
    // 標租（一般人最常用的方式）拿到的攤位不能轉讓：想接手的人要先知道
    expect(line(guide, '頂讓攤位')).toContain('先問臺北市市場處能不能轉讓，不要先付錢');
    expect(line(guide, '接手的人')).toContain('公開標租、甄選拿到的攤位');
    expect(line(guide, '接手的人')).toContain('都不能轉讓');
    expect(guide?.links.map((l) => l.label)).toEqual(['看空攤明細表', '看公開標租公告']);
    expect(guide?.note).toContain('依據：臺北市市場處的網站、零售市場管理條例（2026/12/26 查）。');
  });

  it('新北：每月 1–10 日、優惠寫明一般申請的人優先；沒寫資格就用條例的', () => {
    const newTaipei = { countyCode: '65000', countyName: '新北市', districtCode: '65000010', districtName: '板橋區' };
    const guide = stallGuide({ ...HUWEI, ...newTaipei, managerOrg: '新北市政府市場處' }, NOW);
    expect(line(guide, '空攤公告')).toContain('每月 1–10 日');
    expect(line(guide, '申請資格')).toBe('已成年、設籍新北市；一戶一攤為原則。');
    expect(line(guide, '優惠')).toContain('第 1 年每月使用費 1 元');
    expect(line(guide, '優惠')).toContain('一般申請的人優先');
  });

  it('高雄：先登記空攤、不收軍公教；最低使用費寫明是哪一年的條例；補助另外一行，寫明這一次已經截止', () => {
    const kaohsiung = { countyCode: '64000', countyName: '高雄市', districtCode: '64000040', districtName: '左營區' };
    const guide = stallGuide({ ...HUWEI, ...kaohsiung, managerOrg: '高雄市政府經濟發展局市場管理處' }, NOW);
    expect(line(guide, '空攤公告')).toContain('每 2 個月公告一次、受理 2 週');
    expect(line(guide, '申請資格')).toContain('不是軍公教人員');
    expect(line(guide, '怎麼申請')).toContain('「空攤登記申請表」');
    expect(line(guide, '怎麼決定')).toContain('使用期間以 3 年為原則');
    expect(line(guide, '使用費')).toContain('每月最低 300 元（市府 2018 年版的條例）');
    expect(line(guide, '接手的人')).toContain('使用期限只到原本的期滿');
    expect(line(guide, '補助')).toContain('一件原則上最高 30 萬元');
    expect(line(guide, '優惠')).toBeUndefined();
    expect(guide?.links).toBe(CITY_STALL_GUIDES['64000']!.links);
  });

  it('桃園沒寫去哪裡申請：用條例的說法，問的是管這座市場的單位', () => {
    const taoyuan = { countyCode: '68000', countyName: '桃園市', districtCode: '68000010', districtName: '桃園區' };
    const guide = stallGuide({ ...HUWEI, ...taoyuan, managerOrg: '桃園市政府經濟發展局' }, NOW);
    expect(line(guide, '怎麼申請')).toBe('向桃園市政府經濟發展局填申請書。');
    expect(line(guide, '申請資格')).toBe('已成年、設籍桃園市；一戶一攤為原則，要有保證人。');
    expect(line(guide, '接手的人')).toContain('用身心障礙身分申請到的攤位不能轉讓');
  });

  it('臺南：使用費最低多少單獨一行（高密度的區不一樣），排在優惠、補助前面', () => {
    const tainan = { countyCode: '67000', countyName: '臺南市', districtCode: '67000370', districtName: '中西區' };
    const guide = stallGuide({ ...HUWEI, ...tainan, managerOrg: '臺南市市場處' }, NOW);
    expect(line(guide, '使用費')).toContain('每月最低 300 元');
    expect(line(guide, '使用費')).toContain('每月最低 1,200 元');
    expect(guide?.steps.map((s) => s.label)).toEqual([
      '怎麼申請',
      '要準備',
      '怎麼決定',
      '使用費',
      '拿到以後',
      '頂讓攤位',
      '接手的人',
    ]);
  });

  it('同一個縣市每座市場都一樣：不同行政區看到的說明相同', () => {
    const tainan = { countyCode: '67000', countyName: '臺南市', managerOrg: '臺南市市場處' };
    const a = stallGuide({ ...HUWEI, ...tainan, districtCode: '67000310', districtName: '永康區' }, NOW);
    const b = stallGuide({ ...HUWEI, ...tainan, districtCode: '67000370', districtName: '中西區' }, NOW);
    expect(a).toEqual(b);
    expect(line(a, '申請資格')).toBe('已成年、設籍臺南市；一戶限一攤，要有保證人。');
  });
});

describe('stallGuide：攤販集中區與合法夜市用那個縣市自己的攤販規定', () => {
  const at = (countyCode: string, p: Partial<StallGuideVenue> = {}): StallGuideVenue => ({
    ...HUWEI,
    name: '某某夜市',
    address: null,
    venueKind: 'night_market',
    legalBasis: 'licensed_night_market',
    managerOrg: null,
    countyCode,
    ...p,
  });

  it('沒有查到規定的縣市不列，不拿別的縣市或公有市場的規定去套', () => {
    for (const countyCode of ['10007', '10009', '10002', '10018']) {
      expect(stallGuide(at(countyCode), NOW)).toBeNull();
      expect(stallGuide(at(countyCode, { venueKind: 'fair_ground', legalBasis: 'vendor_zone' }), NOW)).toBeNull();
    }
  });

  it('臺中：先問管理單位有沒有空位、許可到哪一天；查不到管理單位的寫管理委員會或經營的業者；規定很短，不出現「看申請步驟」', () => {
    const zone = { venueKind: 'night_market', legalBasis: 'vendor_zone' } as const;
    const known = stallGuide(at('66000', { ...zone, managerOrg: '長億夜市攤販集中區管理委員會' }), NOW);
    expect(known?.title).toBe('攤販集中區的攤位怎麼申請');
    expect(known?.lines.map((l) => l.label)).toEqual(['要問誰', '誰可以擺', '費用']);
    expect(line(known, '要問誰')).toBe(
      '先問長億夜市攤販集中區管理委員會有沒有空位、市府的許可到哪一天；問不到就問臺中市政府經濟發展局。',
    );
    const unknown = stallGuide(at('66000', zone), NOW);
    expect(line(unknown, '要問誰')).toMatch(/^先問這裡的管理委員會或經營的業者有沒有空位、/);
    expect(line(unknown, '費用')).toContain('道路使用費');
    expect(unknown?.steps).toEqual([]);
    expect(unknown?.links.map((l) => l.label)).toEqual(['看市府的說明']);
    expect(unknown?.note).toContain('依據：臺中市攤販集中區設置管理自治條例（照市府新聞稿寫的重點）');
  });

  it('標題照合法性寫，和頁面上面的徽章是同一種說法；場地類型是夜市、合法性是攤販集中區的寫攤販集中區', () => {
    expect(stallGuide(at('67000'), NOW)?.title).toBe('夜市的攤位怎麼申請');
    expect(stallGuide(at('63000', { legalBasis: 'vendor_zone' }), NOW)?.title).toBe('攤販集中區的攤位怎麼申請');
    expect(stallGuide(HUWEI, NOW)?.title).toBe('公有市場的攤位怎麼申請');
  });

  it('暫停營業、已歇業、正在招攤的不列；招攤截止那一刻就列', () => {
    expect(stallGuide(at('67000', { status: 'temporarily_closed' }), NOW)).toBeNull();
    expect(stallGuide(at('67000', { status: 'permanently_closed' }), NOW)).toBeNull();
    expect(stallGuide(at('63000', { legalBasis: 'vendor_zone', recruitments: [recruitment('always_open')] }), NOW)).toBeNull();
    const recruitments = [recruitment('open', { deadlineAt: '2026-12-28T12:00:00+08:00' })];
    expect(stallGuide(at('67000', { recruitments }), new Date('2026-12-28T11:59:59+08:00'))).toBeNull();
    expect(stallGuide(at('67000', { recruitments }), new Date('2026-12-28T12:00:00+08:00'))).not.toBeNull();
  });

  it('臺北：要有許可證；沒有的人告訴他還有公有市場可以看，許可證的條件展開才列', () => {
    const guide = stallGuide(at('63000', { legalBasis: 'vendor_zone' }), NOW);
    expect(guide?.lines.map((l) => l.label)).toEqual(['誰可以擺', '沒許可證', '要問誰']);
    expect(line(guide, '誰可以擺')).toContain('「攤販營業許可證」');
    expect(line(guide, '沒許可證')).toContain('短期使用和公開標租');
    expect(guide?.steps.map((l) => l.label)).toEqual(['許可證', '怎麼申請', '拿到以後']);
    expect(line(guide, '許可證')).toContain('設籍臺北市 6 個月以上');
    expect(guide?.links.map((l) => l.label)).toEqual(['看許可證申請條件', '看公有市場空攤']);
    expect(guide?.note).toBe(
      '依據：臺北市攤販管理自治條例、臨時攤販集中場自理組織設置注意事項（2026/12/26 查）。規定會變，以主管機關的公告為準。',
    );
  });

  it('自己有一套安排的不列：臺北的建國假日玉市、藝文特區（有許可證也不能擺），嘉義市的湖美夜市（民間申請設置）', () => {
    expect(ZONES_WITH_OWN_RULES).toEqual(['建國假日玉市', '建國假日藝文特區', '湖美夜市']);
    for (const name of ['建國假日玉市', '建國假日藝文特區']) {
      const venue = at('63000', { name, venueKind: 'fair_ground', legalBasis: 'vendor_zone' });
      expect(stallGuide(venue, NOW)).toBeNull();
      expect(stallGuide({ ...venue, name: '五常街攤販集中場' }, NOW)).not.toBeNull();
    }
    expect(stallGuide(at('10020', { name: '湖美夜市' }), NOW)).toBeNull();
    expect(stallGuide(at('10020', { name: '文化路夜市' }), NOW)).not.toBeNull();
  });

  it('嘉義市：要先加入自治會；規定裡的月費寫明是哪一年訂的；管理單位就是建設處的不重複寫兩次', () => {
    const night = stallGuide(at('10020', { managerOrg: '文化路暨蘭井街設攤路段自治會' }), NOW);
    expect(night?.lines.map((l) => l.label)).toEqual(['誰可以擺', '要問誰', '費用']);
    expect(line(night, '誰可以擺')).toContain('要先加入這裡的自治會');
    expect(line(night, '要問誰')).toBe(
      '先問文化路暨蘭井街設攤路段自治會有沒有空位；問不到就問嘉義市政府建設處市場管理科。',
    );
    expect(line(night, '費用')).toContain('這是 2008 年訂的');
    const zone = { venueKind: 'fair_ground', legalBasis: 'vendor_zone' } as const;
    expect(line(stallGuide(at('10020', zone), NOW), '要問誰')).toMatch(/^先問這裡的自治會有沒有空位；/);
    expect(line(stallGuide(at('10020', { ...zone, managerOrg: '嘉義市政府建設處' }), NOW), '要問誰')).toBe(
      '嘉義市政府建設處市場管理科。',
    );
  });

  it('高雄：道路上的要設籍、向市府登記；名冊寫「道路外」的不套那些資格', () => {
    const zone = { legalBasis: 'vendor_zone', managerOrg: null } as const;
    const onRoad = stallGuide(at('64000', { ...zone, address: '高雄市三民區中都街' }), NOW);
    expect(line(onRoad, '誰可以擺')).toContain('設籍高雄市 6 個月以上');
    expect(line(onRoad, '怎麼決定')).toContain('先後順序審核');
    expect(line(onRoad, '要問誰')).toBe('先問這裡的管理委員會有沒有空位；申請登記找高雄市政府經濟發展局市場管理處。');

    const offRoad = stallGuide(at('64000', { ...zone, address: '高雄市前鎮區凱旋四路758號(道路外)' }), NOW);
    expect(offRoad?.lines).toEqual(KAOHSIUNG_OFF_ROAD_GUIDE.lines(null));
    expect(line(offRoad, '誰可以擺')).not.toContain('設籍');
    expect(offRoad?.steps).toEqual([]);
    // 全形括號也認得；沒有地址的當作在道路上（名冊只有道路外的才註明）
    expect(stallGuide(at('64000', { ...zone, address: '高雄市前鎮區擴建路（道路外）' }), NOW)?.steps).toEqual([]);
    expect(stallGuide(at('64000', { ...zone, address: null }), NOW)?.steps).toEqual(ZONE_STALL_GUIDES['64000']!.steps);
    // 只有高雄市的名冊用這個註明
    const elsewhere = at('63000', { ...zone, address: '臺北市某街(道路外)' });
    expect(stallGuide(elsewhere, NOW)?.steps).toEqual(ZONE_STALL_GUIDES['63000']!.steps);
  });

  it('查得到管理單位的，直接寫出來要問哪一個；查不到就寫管理委員會', () => {
    const org = '花園夜市管理委員會';
    expect(line(stallGuide(at('67000', { managerOrg: org }), NOW), '要問誰')).toMatch(/^先問花園夜市管理委員會：/);
    expect(line(stallGuide(at('67000'), NOW), '要問誰')).toMatch(/^先問夜市的管理組織（管理委員會或負責人）：/);
    expect(line(stallGuide(at('68000', { managerOrg: '桃園市桃園區公所' }), NOW), '要問誰')).toBe(
      '先問桃園市桃園區公所；問不到就問桃園市政府經濟發展局。',
    );
    expect(line(stallGuide(at('68000'), NOW), '要問誰')).toBe('先問夜市的管理委員會；問不到就問桃園市政府經濟發展局。');
  });

  it('規定很短的縣市（桃園、臺南、嘉義市）全部列出來，沒有「看申請步驟」', () => {
    for (const countyCode of ['67000', '68000', '10020']) expect(stallGuide(at(countyCode), NOW)?.steps).toEqual([]);
    for (const countyCode of ['63000', '64000', '65000', '10017']) {
      expect(stallGuide(at(countyCode), NOW)?.steps.length).toBeGreaterThan(1);
    }
  });
});
