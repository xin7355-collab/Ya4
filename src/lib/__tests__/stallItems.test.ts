import { describe, expect, it } from '@jest/globals';

import {
  fullYearsBetween,
  isStallListOld,
  MATCHED_ITEMS_SHOWN,
  matchedItemsLine,
  STALL_ITEMS_COLLAPSED,
  STALL_LIST_KIND_LABEL,
  STALL_QUERY_SHOWN_CHARS,
  STALL_SEARCH_GROUPS,
  stallItemLine,
  stallListCountLine,
  stallListDateLine,
  stallListDateSpoken,
  stallListLink,
  stallListNote,
  stallListSourceLine,
  stallNoDataLine,
  stallQueryShown,
  stallSearchDateLine,
  stallSearchGroupNote,
  stallSearchSummary,
  stallSearchVenueLine,
} from '@/lib/stallItems';
import type { StallListSource, StallListSummary, StallSearchGroup, StallSearchResult, StallSearchVenue } from '@/types/domain';

/**
 * 攤位營業項目的畫面文字（ADR-0020）。要防的：
 * - 2018 年的清冊被當成現況（資料日期與「幾年前」）
 * - 「清冊上沒有寫到」「分類攤數」被講成「沒人賣」
 * - 非 https 的網址變成可點的連結（CLAUDE.md §6）
 */

const list = (over: Partial<StallListSummary> = {}): StallListSummary => ({
  kind: 'items',
  isComplete: true,
  asOf: '2018-04-09',
  totalStalls: 265,
  vacantStalls: null,
  ...over,
});

const source = (over: Partial<StallListSource> = {}): StallListSource => ({
  title: '臺中市公有零售市場攤位營業項目',
  publisher: '臺中市政府經濟發展局',
  url: 'https://data.gov.tw/dataset/84927',
  license: 'ogdl_tw_v1',
  attributionText: '臺中市政府經濟發展局「臺中市公有零售市場攤位營業項目」，依政府資料開放授權條款第1版提供',
  retrievedAt: '2026-12-11',
  ...over,
});

const venue = (over: Partial<StallSearchVenue> = {}): StallSearchVenue => ({
  venueId: '00000000-0000-4000-8000-000000000001',
  shortId: 'abc123',
  name: '測試市場',
  districtCode: '66000010',
  status: 'published',
  list: list(),
  matchedStalls: 0,
  matchedItems: [],
  ...over,
});

const emptyGroup: StallSearchGroup = { total: 0, venues: [] };
const result = (over: Partial<StallSearchResult> = {}): StallSearchResult => ({
  sold: emptyGroup,
  notListed: emptyGroup,
  unknown: emptyGroup,
  noData: 0,
  coverage: [],
  ...over,
});

describe('fullYearsBetween／isStallListOld：資料日期到今天滿幾年', () => {
  it.each([
    ['2018-04-09', '2026-12-11', 8],
    ['2018-04-09', '2026-04-09', 8], // 當天剛好滿
    ['2018-04-09', '2026-04-08', 7], // 前一天還沒滿
    ['2025-12-11', '2026-12-11', 1],
    ['2025-12-12', '2026-12-11', 0],
    ['2026-12-11', '2026-12-11', 0],
    ['2024-02-29', '2025-02-28', 0], // 2/29 的清單：平年 2/28 還沒滿一年
    ['2024-02-29', '2025-03-01', 1],
    ['2024-02-29', '2028-02-29', 4],
  ])('%s → %s：%i 年', (asOf, today, years) => {
    expect(fullYearsBetween(asOf, today)).toBe(years);
  });

  it('資料日期在今天之後（手機時間不準）算 0、不是負數', () => {
    expect(fullYearsBetween('2027-01-01', '2026-12-11')).toBe(0);
  });

  it('不是 YYYY-MM-DD 的字串算 0（不丟錯，畫面照樣顯示）', () => {
    expect(fullYearsBetween('2018/04/09', '2026-12-11')).toBe(0);
    expect(fullYearsBetween('', '2026-12-11')).toBe(0);
    expect(fullYearsBetween('2018-04-09', 'today')).toBe(0);
  });

  it('滿一年才算舊', () => {
    expect(isStallListOld('2025-12-11', '2026-12-11')).toBe(true);
    expect(isStallListOld('2025-12-12', '2026-12-11')).toBe(false);
  });
});

describe('資料日期的文字', () => {
  it('滿一年：寫幾年前與「現況可能不同」', () => {
    expect(stallListDateLine('2018-04-09', '2026-12-11')).toBe('資料日期 2018/04/09・8 年前，現況可能不同');
    expect(stallSearchDateLine('2018-04-09', '2026-12-11')).toBe('2018/04/09 的清單・8 年前，現況可能不同');
  });

  it('不滿一年：只寫日期', () => {
    expect(stallListDateLine('2026-06-30', '2026-12-11')).toBe('資料日期 2026/06/30');
    expect(stallSearchDateLine('2026-06-30', '2026-12-11')).toBe('2026/06/30 的清單');
  });

  it('VoiceOver 念的版本：年月日念成中文，不是一串斜線', () => {
    expect(stallListDateSpoken('2018-04-09', '2026-12-11')).toBe('資料日期 2018 年 4 月 9 日，8 年前，現況可能不同');
    expect(stallListDateSpoken('2026-06-30', '2026-12-11')).toBe('資料日期 2026 年 6 月 30 日');
  });

  it('日期格式不對時不丟錯（照原樣顯示）', () => {
    expect(stallListDateSpoken('民國107年', '2026-12-11')).toBe('資料日期 民國107年');
    expect(stallListDateLine('民國107年', '2026-12-11')).toBe('資料日期 民國107年');
  });
});

describe('stallListCountLine：攤數的寫法', () => {
  it('完整的逐攤清單', () => {
    expect(stallListCountLine(list())).toBe('清單上 265 攤');
    expect(stallListCountLine(list({ vacantStalls: 21 }))).toBe('清單上 265 攤，另有空攤 21 攤');
  });

  it('空攤 0 攤不寫', () => {
    expect(stallListCountLine(list({ vacantStalls: 0 }))).toBe('清單上 265 攤');
  });

  it('不完整的清單：講明不是全部', () => {
    expect(stallListCountLine(list({ isComplete: false, totalStalls: 3 }))).toBe('清單只列出 3 攤（不是全部）');
  });

  it('分類攤數：「共 N 攤」', () => {
    expect(stallListCountLine(list({ kind: 'categories', totalStalls: 300 }))).toBe('共 300 攤');
    expect(stallListCountLine(list({ kind: 'categories', totalStalls: 300, vacantStalls: 5 }))).toBe('共 300 攤，另有空攤 5 攤');
  });
});

describe('stallListNote：看不出「沒人賣」的說明', () => {
  it('完整的逐攤清單：不需要說明', () => {
    expect(stallListNote({ kind: 'items', isComplete: true })).toBeNull();
  });

  it('分類攤數與不完整的清單：寫明「不代表沒有人賣」', () => {
    expect(stallListNote({ kind: 'categories', isComplete: true })).toContain('不代表沒有人賣');
    expect(stallListNote({ kind: 'categories', isComplete: false })).toContain('分類攤數');
    expect(stallListNote({ kind: 'items', isComplete: false })).toContain('不代表沒有人賣');
  });
});

describe('營業項目一行與符合項目', () => {
  it('stallItemLine', () => {
    expect(stallItemLine({ label: '通訊行', stallCount: 32 })).toBe('通訊行 32 攤');
  });

  it('matchedItemsLine：最多列 3 種，其餘寫「等 N 種」', () => {
    expect(MATCHED_ITEMS_SHOWN).toBe(3);
    expect(matchedItemsLine([])).toBeNull();
    expect(matchedItemsLine([{ label: '地瓜球', stallCount: 2 }])).toBe('地瓜球 2 攤');
    const five = ['a', 'b', 'c', 'd', 'e'].map((x, i) => ({ label: `${x}地瓜球`, stallCount: 5 - i }));
    expect(matchedItemsLine(five.slice(0, 3))).toBe('a地瓜球 5 攤、b地瓜球 4 攤、c地瓜球 3 攤');
    expect(matchedItemsLine(five)).toBe('a地瓜球 5 攤、b地瓜球 4 攤、c地瓜球 3 攤等 5 種');
  });
});

describe('出處與連結', () => {
  it('有授權標示就照寫（政府資料開放授權條款要求顯示的那一段）', () => {
    expect(stallListSourceLine(source())).toBe(source().attributionText);
  });

  it('沒有授權標示：發布單位「標題」＋授權', () => {
    expect(stallListSourceLine(source({ attributionText: null }))).toBe(
      '臺中市政府經濟發展局「臺中市公有零售市場攤位營業項目」，依政府資料開放授權條款第1版提供',
    );
    expect(stallListSourceLine(source({ attributionText: null, license: 'fact_only' }))).toBe(
      '臺中市政府經濟發展局「臺中市公有零售市場攤位營業項目」',
    );
    expect(stallListSourceLine(source({ attributionText: null, publisher: null }))).toBe(
      '「臺中市公有零售市場攤位營業項目」，依政府資料開放授權條款第1版提供',
    );
  });

  it('沒有來源：null（畫面不顯示出處行，不寫「未知」）', () => {
    expect(stallListSourceLine(null)).toBeNull();
  });

  it('連結只給 https，來源網址優先、再用資料集網址', () => {
    expect(stallListLink({ source: source(), datasetUrl: 'https://example.org/b' })).toBe('https://data.gov.tw/dataset/84927');
    expect(stallListLink({ source: source({ url: null }), datasetUrl: 'https://example.org/b' })).toBe('https://example.org/b');
    expect(stallListLink({ source: null, datasetUrl: 'https://example.org/b' })).toBe('https://example.org/b');
  });

  it.each([['http://data.gov.tw/dataset/1'], ['javascript:alert(1)'], ['https://'], ['https://a b'], ['']])(
    '不是 https 的網址不給連結：%s',
    (bad) => {
      expect(stallListLink({ source: source({ url: bad }), datasetUrl: bad })).toBeNull();
    },
  );
});

describe('查詢字的顯示', () => {
  it('短的照原樣（去頭尾空白）', () => {
    expect(stallQueryShown('  地瓜球 ')).toBe('地瓜球');
  });

  it(`超過 ${STALL_QUERY_SHOWN_CHARS} 字截短加「…」`, () => {
    const long = '地'.repeat(STALL_QUERY_SHOWN_CHARS + 1);
    expect(stallQueryShown(long)).toBe(`${'地'.repeat(STALL_QUERY_SHOWN_CHARS)}…`);
    expect(stallQueryShown('地'.repeat(STALL_QUERY_SHOWN_CHARS))).toBe('地'.repeat(STALL_QUERY_SHOWN_CHARS));
  });

  it('以字計算，不切半個 emoji 或罕用字', () => {
    const shown = stallQueryShown('𠀋'.repeat(STALL_QUERY_SHOWN_CHARS + 5));
    expect(shown).toBe(`${'𠀋'.repeat(STALL_QUERY_SHOWN_CHARS)}…`);
    // 沒有落單的代理字元（會在畫面上變成問號方塊）
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(shown)).toBe(false);
  });
});

describe('查詢結果的文字', () => {
  it('三組依序：有人賣→沒有寫到→看不出來', () => {
    expect(STALL_SEARCH_GROUPS.map((g) => g.key)).toEqual(['sold', 'notListed', 'unknown']);
    expect(STALL_SEARCH_GROUPS.map((g) => g.title)).toEqual(['清冊上有人賣', '清冊上沒有寫到', '資料看不出來']);
  });

  it('「沒有寫到」的說明：不說成沒人賣，並教使用者換個說法', () => {
    const note = stallSearchGroupNote('notListed', '地瓜球');
    expect(note).toContain('「地瓜球」');
    expect(note).toContain('寫法不同');
    expect(note).not.toContain('沒人賣');
    expect(stallSearchGroupNote('sold', '地瓜球')).toContain('可能含攤名');
    expect(stallSearchGroupNote('unknown', '地瓜球')).toContain('看不出有沒有人賣');
  });

  it('摘要：三組各幾個場地', () => {
    const r = result({
      sold: { total: 8, venues: [] },
      notListed: { total: 35, venues: [] },
      unknown: { total: 100, venues: [] },
      noData: 600,
    });
    expect(stallSearchSummary('地瓜球', r)).toBe('「地瓜球」：8 個場地的清冊上有人賣、35 個沒有寫到、100 個看不出來。');
  });

  it('摘要：這個範圍都沒有清單／沒有場地', () => {
    expect(stallSearchSummary('地瓜球', result({ noData: 12 }))).toBe('這個範圍的 12 個場地都還沒有攤位清單，看不出有沒有人賣「地瓜球」。');
    expect(stallSearchSummary('地瓜球', result())).toBe('這個範圍還沒有場地。');
  });

  it('no_data 行：另有幾個場地沒有清單＋哪些縣市有清單', () => {
    const name = (code: string) => ({ '63000': '臺北市', '66000': '臺中市', '67000': '臺南市' })[code] ?? code;
    const coverage = [
      { countyCode: '63000', venues: 43 },
      { countyCode: '66000', venues: 35 },
      { countyCode: '67000', venues: 65 },
    ];
    expect(stallNoDataLine(result({ sold: { total: 1, venues: [] }, noData: 649, coverage }), name)).toBe(
      '另有 649 個場地還沒有攤位清單。目前有攤位清單的：臺北市 43、臺中市 35、臺南市 65 個場地。',
    );
    // 全部都沒有清單時摘要已經講過幾個，不重複
    expect(stallNoDataLine(result({ noData: 12, coverage }), name)).toBe('目前有攤位清單的：臺北市 43、臺中市 35、臺南市 65 個場地。');
    expect(stallNoDataLine(result({ noData: 12 }), name)).toBeNull();
    expect(stallNoDataLine(result({ sold: { total: 1, venues: [] } }), name)).toBeNull();
  });

  it('每個場地的主要一句（依組別）', () => {
    expect(stallSearchVenueLine('sold', venue({ matchedStalls: 2 }))).toBe('2 攤有賣（清單上共 265 攤）');
    expect(stallSearchVenueLine('sold', venue({ matchedStalls: 2, list: list({ vacantStalls: 21 }) }))).toBe(
      '2 攤有賣（清單上共 265 攤，空攤 21 攤）',
    );
    expect(stallSearchVenueLine('notListed', venue())).toBe('清單上 265 攤都沒有寫到');
    expect(stallSearchVenueLine('unknown', venue({ list: list({ kind: 'categories', totalStalls: 300 }) }))).toBe('只有分類攤數（共 300 攤）');
    expect(stallSearchVenueLine('unknown', venue({ list: list({ isComplete: false, totalStalls: 3 }) }))).toBe('清單只列出 3 攤（不是全部）');
  });
});

describe('常數', () => {
  it('種類名稱與場地頁先列的項數', () => {
    expect(STALL_LIST_KIND_LABEL).toEqual({ items: '逐攤營業項目', categories: '分類攤數' });
    expect(STALL_ITEMS_COLLAPSED).toBe(10);
  });
});
