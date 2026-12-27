/**
 * 各縣市「攤位怎麼申請」的資料規則：公有市場（src/constants/stallApplication.ts）、
 * 攤販集中區與合法夜市（src/constants/zoneStallGuides.ts）。
 * 這些字直接給攤販看，沒有人審核：網址寫錯、放了承辦人電話、出處沒留下來，都要在這裡擋。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { taiwanMap } from '@/assets/maps';
import { CITY_MARKET_OFFICES } from '@/constants/localOffices';
import {
  CITY_STALL_GUIDES,
  OPERATOR_RUN_CHECKED_ON,
  OPERATOR_RUN_MARKETS,
  RETAIL_MARKET_ACT,
  STALL_GUIDE_CHECKED_ON,
  type CityStallGuide,
  type StallGuideLink,
} from '@/constants/stallApplication';
import {
  KAOHSIUNG_OFF_ROAD_GUIDE,
  ZONE_GUIDE_CHECKED_ON,
  ZONE_STALL_GUIDES,
  ZONES_WITH_OWN_RULES,
  type ZoneStallGuide,
} from '@/constants/zoneStallGuides';

// 讀文件。刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');

const ENTRIES = Object.entries(CITY_STALL_GUIDES);
const DATA_SOURCES = readFileSync(`${__dirname}/../../../docs/DATA_SOURCES.md`, 'utf8');

/** 一個縣市畫面上會出現的每一段字 */
function texts(g: CityStallGuide): string[] {
  return [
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
  ].filter((t): t is string => t !== undefined);
}

/** 攤販直接看的字：句號結尾、不換行、沒有電話信箱網址；年份寫西元 */
function expectPlainText(t: string): void {
  expect(t).toMatch(/。$/);
  expect(t).not.toMatch(/\s{2}|[\n\r\t]/);
  expect(t).not.toMatch(/\d{2,4}-\d{3,4}|\d{7,}|@|https?:/);
  // 民國年攤販還要自己換算；「1 年內」「第 1 年」這種長度與順序不算
  expect(t).not.toMatch(/(^|[^\d])1[01]\d ?年/);
}

/** 按鈕：一到兩個、都是「看…」、https 的政府網站，同一份說明裡不重複 */
function expectLinks(links: readonly StallGuideLink[]): void {
  expect(links.length).toBeGreaterThanOrEqual(1);
  expect(links.length).toBeLessThanOrEqual(2);
  expect(new Set(links.map((l) => l.url)).size).toBe(links.length);
  expect(new Set(links.map((l) => l.label)).size).toBe(links.length);
  for (const l of links) {
    expect(l.label).toMatch(/^看/);
    expect(l.url).toMatch(/^https:\/\/[\w.-]+\.gov\.(tw|taipei)\//);
  }
}

describe('各縣市公有市場的攤位怎麼申請', () => {
  it('六都加基隆、嘉義市都有；鍵是真的縣市代碼，機關名稱是那個縣市的', () => {
    expect(ENTRIES.map(([code]) => code).sort()).toEqual([
      '10017',
      '10020',
      '63000',
      '64000',
      '65000',
      '66000',
      '67000',
      '68000',
    ]);
    for (const [code, g] of ENTRIES) {
      const county = taiwanMap.counties.find((c) => c.code === code);
      expect(county).toBeDefined();
      expect(g.agency.startsWith(county!.name)).toBe(true);
      // 和「可以先問的機關」是同一個市政府的單位，不會一頁寫兩個不同的機關
      expect(CITY_MARKET_OFFICES[code]!.name.startsWith(county!.name)).toBe(true);
    }
  });

  it('文字：每段以句號結尾、不換行、沒有電話或信箱、年份寫西元', () => {
    for (const [, g] of ENTRIES) for (const t of texts(g)) expectPlainText(t);
  });

  it('申請方式分好幾種的（臺北）不再另寫一行申請資格與怎麼決定，欄名四個字以內', () => {
    for (const [, g] of ENTRIES) {
      if (!g.ways) continue;
      expect(g.ways.length).toBeGreaterThan(1);
      expect(g.who).toBeUndefined();
      expect(g.pick).toBeUndefined();
      for (const w of g.ways) expect(w.label.length).toBeLessThanOrEqual(4);
    }
    expect(CITY_STALL_GUIDES['63000']!.ways).toHaveLength(3);
  });

  it('接手的人要符合什麼：讀過轉讓規定原文的七個市才寫（臺中市的法規網站打不開），每個都寫照哪一份、幾歲、設籍那個市、一戶一攤', () => {
    const cities = ENTRIES.filter(([, g]) => g.transfer !== undefined);
    expect(cities.map(([code]) => code).sort()).toEqual(['10017', '10020', '63000', '64000', '65000', '67000', '68000']);
    for (const [code, g] of cities) {
      const county = taiwanMap.counties.find((c) => c.code === code)!;
      // 最後一行的依據只寫主管機關的網站，轉讓辦法是另一份，要在這一句自己講；很多年沒有改的寫出是哪一年的
      expect(g.transfer).toMatch(
        new RegExp(
          `^照市(府的轉讓辦法|府 20\\d{2} 年的辦法|場管理處 20\\d{2} 年 \\d+ 月的文件)：要(成年|年滿 20 歲)、設籍${county.name}`,
        ),
      );
      expect(g.transfer).toContain('一戶一攤');
    }
  });

  it('使用費與補助：寫得出金額的才寫；補助寫出最多多少、什麼時候截止，不能讓人以為現在還能申請', () => {
    for (const [, g] of ENTRIES) {
      if (g.fee) expect(g.fee).toMatch(/最低 [\d,]+ 元/);
      if (g.grant) {
        expect(g.grant).toMatch(/最高 \d+ 萬元/);
        expect(g.grant).toMatch(/20\d{2} 年的到 \d+ 月 \d+ 日截止，下一次還沒公告。$/);
      }
    }
    expect(ENTRIES.filter(([, g]) => g.fee).map(([code]) => code)).toEqual(['64000', '67000']);
    expect(ENTRIES.filter(([, g]) => g.grant).map(([code]) => code)).toEqual(['64000']);
  });

  it('按鈕：一到兩個、都是「看…」、https 的政府網站，同一個縣市不重複', () => {
    for (const [, g] of ENTRIES) expectLinks(g.links);
    expect(RETAIL_MARKET_ACT.url).toMatch(/^https:\/\/laws\.gov\.taipei\//);
  });

  it('每一個出處與按鈕的網址都寫在 docs/DATA_SOURCES.md：重查時才知道要看哪幾頁', () => {
    const urls = [RETAIL_MARKET_ACT.url, ...ENTRIES.flatMap(([, g]) => [...g.sources, ...g.links.map((l) => l.url)])];
    expect(urls.filter((u) => !DATA_SOURCES.includes(u))).toEqual([]);
    for (const [, g] of ENTRIES) expect(g.sources.length).toBeGreaterThan(0);
  });

  it('查的日期是真的日期，文件也寫同一天', () => {
    expect(STALL_GUIDE_CHECKED_ON).toMatch(/^20\d{2}-\d{2}-\d{2}$/);
    expect(DATA_SOURCES).toContain(`公有市場的攤位怎麼申請（${STALL_GUIDE_CHECKED_ON}）`);
  });
});

describe('攤位區交給民間公司經營的公有市場', () => {
  interface Description {
    name: string;
    district_code: string;
    to: string;
  }
  /** 寫入正式資料庫的說明（場地頁最上面、清單卡片的「現況」） */
  const written = ['20261226-venue-works', '20270108-operator-run-markets', '20270109-operator-run-hsinchu'].flatMap(
    (id) =>
      (JSON.parse(readFileSync(`${__dirname}/../../../supabase/data/${id}.json`, 'utf8')) as { descriptions: Description[] })
        .descriptions,
  );
  const LISTED = Object.entries(OPERATOR_RUN_MARKETS).flatMap(([code, g]) => g.names.map((name) => ({ code, name })));

  it('名單上的每一座，寫入正式資料庫的說明都寫了是誰在經營、要先問誰：名稱打錯一個字，場地頁就會照舊教人向市府申請', () => {
    expect(LISTED).toHaveLength(12);
    for (const { code, name } of LISTED) {
      const found = written.filter((d) => d.name === name && d.district_code.startsWith(code));
      expect([name, found.length]).toEqual([name, 1]);
      expect(found[0]!.to).toMatch(/經營|連鎖超市|連鎖超商|民間投資/);
      expect(found[0]!.to).toMatch(/先問市府(經濟發展局|產業發展處)/);
    }
  });

  it('公司名稱只寫契約還沒到期的，而且要寫契約到哪一年：臺中清冊上的都到期了，寫出來會叫人去問已經退場的公司', () => {
    const named = written.filter((d) => /有限公司/.test(d.to));
    expect(named.map((d) => d.name).sort()).toEqual(['北門公有零售市場', '竹蓮公有零售市場']);
    for (const d of named) {
      const until = /經營到 (20\d{2}) 年 \d{1,2} 月/.exec(d.to)?.[1];
      expect(Number(until)).toBeGreaterThan(Number(OPERATOR_RUN_CHECKED_ON.slice(0, 4)));
    }
    for (const d of written) expect(d.to).not.toMatch(/全聯|統一超商|書局/);
    for (const g of Object.values(OPERATOR_RUN_MARKETS)) expect(g.basis).not.toMatch(/公司|https?:|\d{2,4}-\d{3,4}/);
  });

  it('每一座的依據都寫在 docs/DATA_SOURCES.md，查的日期也一樣', () => {
    expect(OPERATOR_RUN_CHECKED_ON).toMatch(/^20\d{2}-\d{2}-\d{2}$/);
    const section = DATA_SOURCES.split(`\n## 交給民間公司經營的公有市場（${OPERATOR_RUN_CHECKED_ON}）\n`)[1]?.split('\n## ')[0];
    expect(section).toBeDefined();
    for (const { name } of LISTED) expect(section).toContain(name);
  });
});

describe('各縣市攤販集中區與合法夜市的攤位怎麼申請', () => {
  const ZONES: [string, ZoneStallGuide][] = [
    ...Object.entries(ZONE_STALL_GUIDES),
    ['64000', KAOHSIUNG_OFF_ROAD_GUIDE],
  ];
  /** 一份說明畫面上會出現的每一行（管理單位查得到、查不到兩種都看） */
  const allLines = (g: ZoneStallGuide) => [...g.lines(null), ...g.lines('某某夜市管理委員會'), ...g.steps];

  it('六都加基隆、嘉義市都有；依據的法規是那個縣市的', () => {
    expect(Object.keys(ZONE_STALL_GUIDES).sort()).toEqual([
      '10017',
      '10020',
      '63000',
      '64000',
      '65000',
      '66000',
      '67000',
      '68000',
    ]);
    for (const [code, g] of ZONES) {
      const county = taiwanMap.counties.find((c) => c.code === code);
      expect(g.basis.startsWith(county!.name)).toBe(true);
    }
  });

  it('文字和公有市場的說明同一套規則；欄名四個字以內、同一份說明裡不重複', () => {
    for (const [, g] of ZONES) {
      for (const l of allLines(g)) {
        expectPlainText(l.text);
        expect(l.label.length).toBeLessThanOrEqual(4);
        // 查不到管理單位的不能印出「null」
        expect(l.text).not.toMatch(/null|undefined/);
      }
      const labels = [...g.lines(null), ...g.steps].map((l) => l.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it('每個縣市都要回答兩件事：誰可以擺、要問誰，而且一打開就看得到', () => {
    for (const [, g] of ZONES) {
      const labels = g.lines(null).map((l) => l.label);
      expect(labels).toEqual(expect.arrayContaining(['誰可以擺', '要問誰']));
      expect(labels.length).toBeLessThanOrEqual(3);
    }
  });

  it('按鈕與公有市場同一套規則', () => {
    for (const [, g] of ZONES) expectLinks(g.links);
  });

  it('臺中市的條例全文打不開、照新聞稿寫：依據那一行要講明，新聞稿沒寫的不能寫得像規定', () => {
    const g = ZONE_STALL_GUIDES['66000']!;
    expect(g.basis).toContain('市府新聞稿');
    const text = allLines(g).map((l) => l.text).join('');
    expect(text).toContain('市府的新聞稿沒有寫');
    // 搜尋摘要看得到的（自然人、法人都能申請、30 攤以上、到期前三個月申請續辦）沒有打開原文，不寫進畫面
    expect(text).not.toMatch(/設籍|自然人|\d+ 元|三個月/);
  });

  it('每一個出處與按鈕的網址都寫在 docs/DATA_SOURCES.md，文件也寫同一天查的', () => {
    const urls = ZONES.flatMap(([, g]) => [...g.sources, ...g.links.map((l) => l.url)]);
    expect(urls.filter((u) => !DATA_SOURCES.includes(u))).toEqual([]);
    for (const [, g] of ZONES) expect(g.sources.length).toBeGreaterThan(0);
    expect(ZONE_GUIDE_CHECKED_ON).toMatch(/^20\d{2}-\d{2}-\d{2}$/);
    expect(DATA_SOURCES).toContain(`攤販集中區與夜市的攤位怎麼申請（${ZONE_GUIDE_CHECKED_ON}）`);
  });

  it('有自己一套管理辦法的場地：名稱和寫入正式資料庫的一字不差（差一個字就會套到整個縣市的說明）', () => {
    // 這兩包寫了它們的簡介（誰可以擺、要問誰），不列說明的理由就是簡介已經寫了
    const described = ['20261229-taipei-weekend-markets', '20270103-taitung-hualien-markets'].flatMap((id) => {
      const text = readFileSync(`${__dirname}/../../../supabase/data/${id}.json`, 'utf8');
      return (JSON.parse(text) as { descriptions: { name: string }[] }).descriptions.map((d) => d.name);
    });
    expect(ZONES_WITH_OWN_RULES.filter((name) => !described.includes(name))).toEqual([]);
  });
});
