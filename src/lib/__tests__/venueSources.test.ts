/**
 * 場地頁「資料來源」區要列哪些來源（src/lib/venueSources.ts，APP_SPEC §4.4「列出每筆來源：類型、發布單位、
 * 標題、擷取日期、連結、授權標示」）。畫面上真的列得出來、連結開得對：e2e `venue-sources.spec.ts`。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import {
  closureBasisLine,
  SOURCE_KIND_LABEL,
  SOURCE_USE_LABEL,
  venueSourceEntries,
  type VenueSourcesInput,
} from '@/lib/venueSources';
import type { DataSourceRef } from '@/types/domain';

const TODAY = '2026-12-04';

function src(id: string, extra: Partial<DataSourceRef> = {}): DataSourceRef {
  return {
    id,
    kind: 'organizer_notice',
    title: `來源 ${id}`,
    publisher: null,
    url: null,
    license: 'fact_only',
    attributionText: null,
    retrievedAt: null,
    ...extra,
  };
}

/** 寫了哪幾天、幾點的時段（時段才用得到；方案只看期間） */
const NIGHTLY = { sessionType: 'night_market', recurrence: { kind: 'daily' }, opensAt: '17:00', closesAt: '23:00' } as const;

/** 目前有效（沒有期間限制）的時段或方案 */
const live = (source: DataSourceRef | null | undefined) => ({ ...NIGHTLY, validFrom: null, validUntil: null, source });

function venue(over: Partial<VenueSourcesInput> = {}): VenueSourcesInput {
  return { source: null, sessions: [], feePlans: [], recruitments: [], ...over };
}

const ids = (input: VenueSourcesInput) => venueSourceEntries(input, TODAY).map((e) => e.id);

describe('venueSourceEntries：列哪些來源、什麼順序', () => {
  it('只有場地本身的來源：一筆，寫「用於：場地基本資料」', () => {
    const entries = venueSourceEntries(venue({ source: src('a') }), TODAY);
    expect(entries).toHaveLength(1);
    expect(entries[0].usedFor).toBe('用於：場地基本資料');
  });

  it('同一個來源用在四段：只列一次，四段都寫出來（照頁面順序）', () => {
    const a = src('a');
    const entries = venueSourceEntries(
      venue({ source: a, sessions: [live(a)], feePlans: [live(a)], recruitments: [{ source: a }] }),
      TODAY,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].usedFor).toBe('用於：場地基本資料、營業時段、攤位費、招商');
  });

  it('不同來源照頁面由上到下第一次用到的先後：場地 → 營業時段 → 攤位費 → 招商', () => {
    expect(
      ids(
        venue({
          recruitments: [{ source: src('rec') }],
          feePlans: [live(src('fee'))],
          sessions: [live(src('ses'))],
          source: src('core'),
        }),
      ),
    ).toEqual(['core', 'ses', 'fee', 'rec']);
  });

  it('攤位費與招商用同一份公告：只列一次、位置在攤位費（第一次用到），寫「用於：攤位費、招商」', () => {
    const notice = src('notice');
    const entries = venueSourceEntries(
      venue({
        source: src('core'),
        sessions: [live(src('phone'))],
        feePlans: [live(notice)],
        recruitments: [{ source: notice }],
      }),
      TODAY,
    );
    expect(entries.map((e) => e.id)).toEqual(['core', 'phone', 'notice']);
    expect(entries.map((e) => e.usedFor)).toEqual(['用於：場地基本資料', '用於：營業時段', '用於：攤位費、招商']);
  });

  it('同一段有好幾筆用同一個來源：那一段只寫一次', () => {
    const a = src('a');
    const entries = venueSourceEntries(venue({ feePlans: [live(a), live(a)], recruitments: [{ source: a }, { source: a }] }), TODAY);
    expect(entries).toHaveLength(1);
    expect(entries[0].usedFor).toBe('用於：攤位費、招商');
  });

  it('已結束的時段與方案不顯示，它們的來源也不列；還沒開始的會顯示，來源也列', () => {
    const entries = ids(
      venue({
        sessions: [
          { ...NIGHTLY, validFrom: '2026-01-01', validUntil: '2026-12-04', source: src('ses-ended') }, // 結束日不含：今天已不適用
          { ...NIGHTLY, validFrom: '2027-01-01', validUntil: null, source: src('ses-upcoming') },
        ],
        feePlans: [
          { validFrom: '2026-01-01', validUntil: '2026-06-01', source: src('fee-ended') },
          { validFrom: '2026-06-01', validUntil: '2026-12-05', source: src('fee-last-day') }, // 今天是最後一天
          { validFrom: '2027-01-01', validUntil: null, source: src('fee-upcoming') },
        ],
      }),
    );
    expect(entries).toEqual(['ses-upcoming', 'fee-last-day', 'fee-upcoming']);
  });

  it('只知道是夜市的時段：有寫得完整的夜市時段就不顯示，它的來源也不列；沒有的話照樣顯示、照樣列', () => {
    const typeOnly = { ...live(src('roster')), recurrence: { kind: 'unknown' } as const, opensAt: null, closesAt: null };
    expect(ids(venue({ sessions: [typeOnly, live(src('notice'))] }))).toEqual(['notice']);
    expect(ids(venue({ sessions: [typeOnly] }))).toEqual(['roster']);
  });

  it('同一份名冊的場地檔與時段檔各記一筆來源（id 不同、內容一樣）：只列一次，兩段都寫出來', () => {
    const file = (id: string, extra: Partial<DataSourceRef> = {}) =>
      src(id, {
        kind: 'gov_open_data',
        title: '臺北市攤販集中場',
        publisher: '臺北市市場處',
        url: 'https://data.gov.tw/dataset/121594',
        license: 'ogdl_tw_v1',
        attributionText: '政府資料開放授權條款第1版',
        retrievedAt: '2026-12-12T10:00:00+08:00',
        ...extra,
      });
    const entries = venueSourceEntries(venue({ source: file('venues.csv'), sessions: [live(file('sessions.csv'))] }), TODAY);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: 'venues.csv',
      usedFor: '用於：場地基本資料、營業時段',
      retrievedLine: '擷取日期：2026/12/12',
    });
    // 只差頭尾空白的標題、發布單位也算同一筆
    const spaced = venueSourceEntries(
      venue({ source: file('a'), sessions: [live(file('b', { title: ' 臺北市攤販集中場 ', publisher: '臺北市市場處 ' }))] }),
      TODAY,
    );
    expect(spaced).toHaveLength(1);
  });

  it('同一個來源在不同天抓過：列一筆，日期由舊到新都寫；沒有記錄日期的不影響', () => {
    const entries = venueSourceEntries(
      venue({
        source: src('a', { title: '景點 - 觀光資訊資料庫', retrievedAt: '2026-12-25T09:00:00+08:00' }),
        sessions: [live(src('b', { title: '景點 - 觀光資訊資料庫', retrievedAt: '2026-12-12T09:00:00+08:00' }))],
        recruitments: [{ source: src('c', { title: '景點 - 觀光資訊資料庫', retrievedAt: null }) }],
      }),
      TODAY,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].retrievedLine).toBe('擷取日期：2026/12/12、2026/12/25');
    expect(entries[0].usedFor).toBe('用於：場地基本資料、營業時段、招商');
  });

  it('標題一樣，但類型、發布單位、連結、授權標示任何一項不同：是不同的來源，分開列', () => {
    const base = src('base', { title: '公有市場名冊', publisher: '市場處', url: 'https://example.com/a' });
    const other = (extra: Partial<DataSourceRef>) =>
      ids(venue({ source: base, sessions: [live({ ...base, id: 'other', ...extra })] }));
    expect(other({ kind: 'official_site' })).toEqual(['base', 'other']);
    expect(other({ publisher: '經濟發展局' })).toEqual(['base', 'other']);
    expect(other({ url: 'https://example.com/b' })).toEqual(['base', 'other']);
    expect(other({ url: null })).toEqual(['base', 'other']);
    expect(other({ attributionText: '政府資料開放授權條款第1版' })).toEqual(['base', 'other']);
    expect(other({})).toEqual(['base']);
  });

  it('只在已結束的方案用過、但場地本身也用的來源：照樣列，只寫場地基本資料', () => {
    const a = src('a');
    const entries = venueSourceEntries(
      venue({ source: a, feePlans: [{ validFrom: '2025-01-01', validUntil: '2026-01-01', source: a }] }),
      TODAY,
    );
    expect(entries.map((e) => e.usedFor)).toEqual(['用於：場地基本資料']);
  });

  it('沒有記錄來源（null）或這次沒讀來源（undefined，例如舊版快取）都略過；全部沒有就是空的', () => {
    expect(ids(venue())).toEqual([]);
    expect(
      ids(
        venue({
          source: null,
          sessions: [live(null), live(undefined)],
          feePlans: [live(null)],
          recruitments: [{ source: null }, {}],
        }),
      ),
    ).toEqual([]);
    expect(ids(venue({ sessions: [live(undefined)], recruitments: [{}, { source: src('rec') }] }))).toEqual(['rec']);
  });

  it('招商全部都算（招商區塊不篩已截止、已額滿）', () => {
    expect(ids(venue({ recruitments: [{ source: src('closed') }, { source: src('open') }] }))).toEqual(['closed', 'open']);
  });

  it('休市的來源寫「用於：休市」，位置在營業時段之後、攤位費之前（休市列在營業時段模組最下面）', () => {
    const entries = venueSourceEntries(
      venue({
        source: src('core'),
        sessions: [live(src('ses'))],
        closures: [{ from: '2027-01-20', until: '2027-01-21', source: src('closure') }],
        feePlans: [live(src('fee'))],
        recruitments: [{ source: src('rec') }],
      }),
      TODAY,
    );
    expect(entries.map((e) => e.id)).toEqual(['core', 'ses', 'closure', 'fee', 'rec']);
    expect(entries[2].usedFor).toBe('用於：休市');
  });

  it('營業時段與休市抄自同一份公告：只列一次，寫「用於：營業時段、休市」', () => {
    const notice = src('notice');
    const entries = venueSourceEntries(
      venue({ sessions: [live(notice)], closures: [{ from: '2026-12-10', until: '2026-12-11', source: notice }] }),
      TODAY,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].usedFor).toBe('用於：營業時段、休市');
  });

  it('只算畫面上列出來的休市（今天起 60 天內）：已經結束的、太遠的，來源都不列', () => {
    expect(
      ids(
        venue({
          closures: [
            { from: '2026-02-16', until: '2026-02-21', source: src('last-year') },
            { from: '2026-11-30', until: '2026-12-04', source: src('ended-yesterday') },
            { from: '2026-12-01', until: '2026-12-08', source: src('ongoing') },
            { from: '2027-02-01', until: '2027-02-03', source: src('day59') },
            { from: '2027-02-02', until: '2027-02-03', source: src('day60') },
          ],
        }),
      ),
    ).toEqual(['ongoing', 'day59']);
  });

  it('休市沒有記錄來源（null、undefined）略過；舊版快取沒有 closures 欄位（undefined）一筆都不算', () => {
    expect(
      ids(
        venue({
          closures: [
            { from: '2026-12-10', until: '2026-12-11', source: null },
            { from: '2026-12-12', until: '2026-12-13' },
          ],
        }),
      ),
    ).toEqual([]);
    expect(ids(venue({ source: src('core'), closures: undefined }))).toEqual(['core']);
  });
});

describe('venueSourceEntries：每一筆顯示什麼', () => {
  const one = (s: DataSourceRef) => venueSourceEntries(venue({ source: s }), TODAY)[0];

  it('類型＋發布單位；沒有發布單位（或只有空白）只寫類型', () => {
    expect(one(src('a', { kind: 'organizer_notice', publisher: '【示意】夜市主辦單位' })).kindLine).toBe(
      '主辦單位公告・【示意】夜市主辦單位',
    );
    expect(one(src('a', { kind: 'phone_call', publisher: null })).kindLine).toBe('電話確認');
    expect(one(src('a', { kind: 'gov_open_data', publisher: '   ' })).kindLine).toBe('政府開放資料');
    expect(one(src('a', { publisher: '  市場處  ' })).kindLine).toBe('主辦單位公告・市場處');
  });

  it('認不得的類型（資料庫新增了 App 還不認得的值）寫「其他」，不顯示 undefined', () => {
    expect(one(src('a', { kind: 'brand_new_kind' as DataSourceRef['kind'] })).kindLine).toBe('其他');
  });

  it('標題原樣顯示（去頭尾空白）；空的寫「未命名的來源」', () => {
    expect(one(src('a', { title: '  2026 年下半年招商公告 ' })).title).toBe('2026 年下半年招商公告');
    expect(one(src('a', { title: '' })).title).toBe('未命名的來源');
    expect(one(src('a', { title: '   ' })).title).toBe('未命名的來源');
  });

  it('擷取日期用台灣日期：台灣 11/18 00:30（UTC 還是 11/17）算 11/18；日期格式 2026/11/18', () => {
    expect(one(src('a', { retrievedAt: '2026-11-18T09:30:00+08:00' })).retrievedLine).toBe('擷取日期：2026/11/18');
    expect(one(src('a', { retrievedAt: '2026-11-17T16:30:00Z' })).retrievedLine).toBe('擷取日期：2026/11/18');
    expect(one(src('a', { retrievedAt: '2026-11-17T15:59:59Z' })).retrievedLine).toBe('擷取日期：2026/11/17');
    expect(one(src('a', { retrievedAt: '2026-11-18' })).retrievedLine).toBe('擷取日期：2026/11/18');
  });

  it('沒有擷取日期或看不懂：不寫這一行（不顯示「—」或亂碼）', () => {
    expect(one(src('a', { retrievedAt: null })).retrievedLine).toBeNull();
    expect(one(src('a', { retrievedAt: '' })).retrievedLine).toBeNull();
    expect(one(src('a', { retrievedAt: '上個月' })).retrievedLine).toBeNull();
  });

  it('連結只給 https://；http://、javascript:、其他字都不給點', () => {
    expect(one(src('a', { url: 'https://example.com/notice' })).url).toBe('https://example.com/notice');
    expect(one(src('a', { url: 'HTTPS://example.com/A' })).url).toBe('HTTPS://example.com/A');
    expect(one(src('a', { url: 'http://example.com/notice' })).url).toBeNull();
    expect(one(src('a', { url: 'javascript:alert(1)' })).url).toBeNull();
    expect(one(src('a', { url: 'example.com' })).url).toBeNull();
    expect(one(src('a', { url: null })).url).toBeNull();
  });

  it('授權標示原樣顯示（去頭尾空白）；沒有或只有空白是 null', () => {
    expect(one(src('a', { attributionText: ' 資料來源：臺中市政府（政府資料開放授權條款第1版） ' })).attribution).toBe(
      '資料來源：臺中市政府（政府資料開放授權條款第1版）',
    );
    expect(one(src('a', { attributionText: null })).attribution).toBeNull();
    expect(one(src('a', { attributionText: '  ' })).attribution).toBeNull();
  });
});

describe('closureBasisLine：沒有確認時間的歇業，橫幅寫憑哪一份', () => {
  const news = src('a', { kind: 'news', title: '某某夜市月底結束營業', publisher: '某某日報' });

  it('寫類型、標題、媒體，並說還沒有人確認', () => {
    expect(closureBasisLine(news, null)).toBe(
      '依據：新聞報導「某某夜市月底結束營業」（某某日報）。還沒有人打電話或到現場確認。',
    );
  });

  it('寫入包收的四種來源都寫得出來；沒有發布單位（或只有空白）就不加括號', () => {
    const line = (kind: DataSourceRef['kind'], publisher: string | null) =>
      closureBasisLine(src('a', { kind, title: '停業公告', publisher }), null);
    expect(line('official_site', '某某鎮公所')).toBe('依據：官方網站「停業公告」（某某鎮公所）。還沒有人打電話或到現場確認。');
    expect(line('organizer_notice', null)).toBe('依據：主辦單位公告「停業公告」。還沒有人打電話或到現場確認。');
    expect(line('gov_open_data', '  ')).toBe('依據：政府開放資料「停業公告」。還沒有人打電話或到現場確認。');
    expect(line('news', ' 某某日報 ')).toContain('（某某日報）');
  });

  it('標題裡的「」換成『』（外面已經有一層「」）；標題空白就只寫類型', () => {
    expect(closureBasisLine({ ...news, title: ' 某某夜市「熄燈」 攤商搬遷 ' }, null)).toContain(
      '新聞報導「某某夜市『熄燈』 攤商搬遷」（',
    );
    expect(closureBasisLine({ ...news, title: '  ' }, null)).toBe('依據：新聞報導（某某日報）。還沒有人打電話或到現場確認。');
  });

  it('有確認時間（App「下架」、「仍正確」）：不寫依據，橫幅改寫哪天確認的', () => {
    expect(closureBasisLine(news, '2026-11-25T10:00:00+08:00')).toBeNull();
  });

  it('沒讀到來源（舊版快取）：不寫說不出是哪一份的依據', () => {
    expect(closureBasisLine(null, null)).toBeNull();
    expect(closureBasisLine(undefined, null)).toBeNull();
  });

  it('認不得的類型寫「其他」，不顯示 undefined', () => {
    expect(closureBasisLine({ ...news, kind: 'brand_new_kind' as DataSourceRef['kind'] }, null)).toMatch(/^依據：其他「/);
  });
});

describe('顯示文字表', () => {
  it('資料庫 source_kind 的每個值都有中文，沒有多出資料庫沒有的值', () => {
    const sql = readFileSync(
      join(__dirname, '../../../supabase/migrations/20261130000004_sources_taxonomy.sql'),
      'utf8',
    );
    const enumBody = /create type public\.source_kind as enum \(([^)]*)\)/.exec(sql)?.[1] ?? '';
    const dbKinds = [...enumBody.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
    expect(dbKinds).toHaveLength(10);
    expect(Object.keys(SOURCE_KIND_LABEL).sort()).toEqual(dbKinds);
    // 之後的 migration 若加了新類型（alter type … add value），這裡會失敗，提醒一起加中文
    const dir = join(__dirname, '../../../supabase/migrations');
    const all = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n');
    expect(all).not.toMatch(/alter type public\.source_kind/);
  });

  it('文字互不重複，也不是空的', () => {
    for (const table of [SOURCE_KIND_LABEL, SOURCE_USE_LABEL]) {
      const values = Object.values(table);
      expect(new Set(values).size).toBe(values.length);
      for (const v of values) expect(v.trim().length).toBeGreaterThan(0);
    }
  });
});
