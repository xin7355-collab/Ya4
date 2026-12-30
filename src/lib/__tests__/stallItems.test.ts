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
  stallRecruitingLine,
  stallSearchDateLine,
  stallSearchDateSpoken,
  stallSearchGroupNote,
  stallSearchRowView,
  stallSearchSummary,
  stallSearchVenueLine,
} from '@/lib/stallItems';
import type { StallListSource, StallListSummary, StallSearchGroup, StallSearchResult, StallSearchVenue } from '@/types/domain';

/**
 * 攤位營業項目的畫面文字（ADR-0020）。要防的：
 * - 2018 年的清冊被當成現況（資料日期與「幾年前」）
 * - 「清冊上沒有寫到」「分類攤數」被講成「沒人賣」
 * - 現在能報名的埋在收合的那一組裡沒有人看到；暫停營業的寫成「招商中」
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
  isDemo: false,
  recruitmentStatus: null,
  recruitmentLastDay: null,
  description: null,
  list: list(),
  matchedStalls: 0,
  matchedItems: [],
  ...over,
});

const group = (total: number, recruiting = 0): StallSearchGroup => ({ total, recruiting, venues: [] });
const emptyGroup = group(0);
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
    const none = { recruiting: 0 };
    const note = stallSearchGroupNote('notListed', '地瓜球', none);
    expect(note).toContain('「地瓜球」');
    expect(note).toContain('寫法不同');
    expect(note).not.toContain('沒人賣');
    expect(stallSearchGroupNote('sold', '地瓜球', none)).toContain('可能含攤名');
    expect(stallSearchGroupNote('unknown', '地瓜球', none)).toContain('看不出有沒有人賣');
  });

  it('說明多一句：這一組有幾個現在能報名、排在最前面；沒有就不說。有人賣那組照攤數排，不說', () => {
    const first = '其中 12 個現在能報名，排在最前面。';
    for (const key of ['notListed', 'unknown'] as const) {
      expect(stallSearchGroupNote(key, '地瓜球', { recruiting: 12 })).toBe(`${stallSearchGroupNote(key, '地瓜球', { recruiting: 0 })}${first}`);
      expect(stallSearchGroupNote(key, '地瓜球', { recruiting: 0 })).not.toContain('現在能報名');
    }
    expect(stallSearchGroupNote('sold', '地瓜球', { recruiting: 12 })).toBe(stallSearchGroupNote('sold', '地瓜球', { recruiting: 0 }));
  });

  it('摘要下面一句：現在能報名的在哪幾組、各幾個（0 個的不寫）；都沒有是 null', () => {
    const line = (sold: number, notListed: number, unknown: number) =>
      stallRecruitingLine(result({ sold: group(9, sold), notListed: group(9, notListed), unknown: group(99, unknown) }));
    expect(line(5, 1, 12)).toBe('其中 18 個現在能報名擺攤：有人賣 5 個、沒有寫到 1 個、看不出來 12 個。');
    expect(line(5, 0, 12)).toBe('其中 17 個現在能報名擺攤：有人賣 5 個、看不出來 12 個。');
    // 只在一組：寫那一組的標題，照著往下找得到
    expect(line(0, 0, 12)).toBe('其中 12 個現在能報名擺攤，都在「資料看不出來」那一組。');
    expect(line(0, 1, 0)).toBe('其中 1 個現在能報名擺攤，在「清冊上沒有寫到」那一組。');
    expect(line(0, 0, 0)).toBeNull();
  });

  it('摘要：三組各幾個場地', () => {
    const r = result({
      sold: group(8),
      notListed: group(35),
      unknown: group(100),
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
    expect(stallNoDataLine(result({ sold: group(1), noData: 649, coverage }), name)).toBe(
      '另有 649 個場地還沒有攤位清單。目前有攤位清單的：臺北市 43、臺中市 35、臺南市 65 個場地。',
    );
    // 全部都沒有清單時摘要已經講過幾個，不重複
    expect(stallNoDataLine(result({ noData: 12, coverage }), name)).toBe('目前有攤位清單的：臺北市 43、臺中市 35、臺南市 65 個場地。');
    expect(stallNoDataLine(result({ noData: 12 }), name)).toBeNull();
    expect(stallNoDataLine(result({ sold: group(1) }), name)).toBeNull();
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

describe('stallSearchRowView：每個場地那一列（和收藏、搜尋結果同一套，中間多幾行清冊的事）', () => {
  const NOW = new Date('2026-12-30T10:00:00+08:00');
  const AREA = '臺中市中區';

  it('有人賣：幾攤、清冊怎麼寫、清單多舊，再接招商與現況；VoiceOver 照同樣順序念，日期念成年月日', () => {
    const view = stallSearchRowView(
      'sold',
      venue({
        matchedStalls: 3,
        matchedItems: [
          { label: '地瓜球', stallCount: 2 },
          { label: '黃金地瓜球', stallCount: 1 },
        ],
        recruitmentStatus: 'open',
        recruitmentLastDay: '2026-12-31',
        description: '市場正在改建，攤商先搬到中繼市場。',
      }),
      AREA,
      NOW,
    );
    expect(view.lines).toEqual([
      { text: '3 攤有賣（清單上共 265 攤）', tone: 'main' },
      { text: '清冊上寫：地瓜球 2 攤、黃金地瓜球 1 攤' },
      { text: '2018/04/09 的清單・8 年前，現況可能不同', spoken: '2018 年 4 月 9 日的清單，8 年前，現況可能不同', tone: 'alert' },
    ]);
    expect(view).toMatchObject({
      name: '測試市場',
      area: AREA,
      badge: null,
      recruitment: { status: 'open', deadline: '明天截止' },
      note: '市場正在改建，攤商先搬到中繼市場',
    });
    expect(view.accessibilityLabel).toBe(
      '測試市場，臺中市中區，3 攤有賣（清單上共 265 攤），清冊上寫：地瓜球 2 攤、黃金地瓜球 1 攤，' +
        '2018 年 4 月 9 日的清單，8 年前，現況可能不同，招商中，明天截止，市場正在改建，攤商先搬到中繼市場',
    );
  });

  it('沒有寫到、看不出來：不寫「清冊上寫」；清單不滿一年不標「現況可能不同」', () => {
    const recent = list({ asOf: '2026-06-30' });
    const notListed = stallSearchRowView('notListed', venue({ list: recent, recruitmentStatus: 'always_open' }), AREA, NOW);
    expect(notListed.lines).toEqual([
      { text: '清單上 265 攤都沒有寫到', tone: 'main' },
      { text: '2026/06/30 的清單', spoken: '2026 年 6 月 30 日的清單' },
    ]);
    expect(notListed.recruitment).toMatchObject({ status: 'always_open', deadline: null });
    // 就算伺服器多給了符合的項目，別的組也不寫「清冊上寫」
    const unknown = stallSearchRowView(
      'unknown',
      venue({ list: list({ kind: 'categories', totalStalls: 300, asOf: '2026-06-30' }), matchedItems: [{ label: '熟食', stallCount: 3 }] }),
      AREA,
      NOW,
    );
    expect(unknown.lines.map((l) => l.text)).toEqual(['只有分類攤數（共 300 攤）', '2026/06/30 的清單']);
  });

  it('暫停營業：掛徽章、不寫招商（現在不能報名），照樣寫清冊與說明；示意資料標出來', () => {
    const view = stallSearchRowView(
      'notListed',
      venue({ status: 'temporarily_closed', isDemo: true, recruitmentStatus: 'always_open', description: '整修中。' }),
      AREA,
      NOW,
    );
    expect(view).toMatchObject({ badge: 'temporarily_closed', dimmed: false, recruitment: null, isDemo: true, note: '整修中' });
    expect(view.accessibilityLabel).toBe(
      '測試市場，暫停營業，示意資料，臺中市中區，清單上 265 攤都沒有寫到，2018 年 4 月 9 日的清單，8 年前，現況可能不同，整修中',
    );
  });

  it('滿幾年用台灣日期算：台灣已經是隔天、UTC 還是前一天', () => {
    const v = venue({ list: list({ asOf: '2025-12-30' }) });
    const text = (now: string) => stallSearchRowView('notListed', v, AREA, new Date(now)).lines.at(-1)?.text;
    expect(text('2026-12-29T15:59:00Z')).toBe('2025/12/30 的清單');
    expect(text('2026-12-29T16:00:00Z')).toBe('2025/12/30 的清單・1 年前，現況可能不同');
  });

  it('日期格式不對：照原樣念，不丟錯', () => {
    expect(stallSearchDateSpoken('民國107年', '2026-12-11')).toBe('民國107年的清單');
  });
});

describe('常數', () => {
  it('種類名稱與場地頁先列的項數', () => {
    expect(STALL_LIST_KIND_LABEL).toEqual({ items: '逐攤營業項目', categories: '分類攤數' });
    expect(STALL_ITEMS_COLLAPSED).toBe(10);
  });
});
