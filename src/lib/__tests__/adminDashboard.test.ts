import { describe, expect, it } from '@jest/globals';

import {
  DashboardFormatError,
  buildDashboardView,
  completeNeeded,
  floorPercent,
  parseDashboardStats,
  type DashboardStats,
} from '@/lib/adminDashboard';
import { venueListFiltersFromParams } from '@/lib/adminVenueList';

/** 與 admin_dashboard_stats 回傳的形狀相同（supabase/tests/88_admin_dashboard_create_venue.sql） */
const RAW = {
  county_code: '66000',
  as_of: '2026-12-03T02:00:00+00:00',
  targets: { venues: 150, complete_ratio: 0.8, window_days: 30 },
  published: 0,
  published_unknown_legal: 0,
  target_venues: 0,
  complete_fresh: 0,
  with_source: 0,
  drafts: 0,
  needs_review: 0,
  needs_review_estimated: 0,
  demo_venues: 0,
  to_update: { venue_core: 0, venue_session: 0, stall_fee: 0, recruitment: 0, total: 0 },
  latest_import: null,
};

const stats = (patch: Partial<DashboardStats> = {}): DashboardStats => ({ ...parseDashboardStats(RAW), ...patch });

describe('parseDashboardStats', () => {
  it('轉成 App 用的欄位名稱', () => {
    expect(parseDashboardStats(RAW)).toEqual({
      countyCode: '66000',
      asOf: '2026-12-03T02:00:00+00:00',
      targets: { venues: 150, completeRatio: 0.8, windowDays: 30 },
      published: 0,
      publishedUnknownLegal: 0,
      targetVenues: 0,
      completeFresh: 0,
      withSource: 0,
      drafts: 0,
      needsReview: 0,
      needsReviewEstimated: 0,
      demoVenues: 0,
      toUpdate: { venueCore: 0, venueSession: 0, stallFee: 0, recruitment: 0, total: 0 },
      latestImport: null,
    });
  });
  it('最近匯入（檔名可以是空的）', () => {
    const li = {
      entity_type: 'venues',
      file_name: null,
      status: 'applied',
      total_rows: 200,
      applied_rows: 198,
      error_rows: 2,
      created_at: '2026-12-01T01:00:00+00:00',
    };
    expect(parseDashboardStats({ ...RAW, latest_import: li }).latestImport).toEqual({
      entityType: 'venues',
      fileName: null,
      status: 'applied',
      totalRows: 200,
      appliedRows: 198,
      errorRows: 2,
      createdAt: '2026-12-01T01:00:00+00:00',
    });
  });
  it('估計的位置：舊版伺服器沒有這一欄＝0；有的話照數字', () => {
    const { needs_review_estimated: _omit, ...old } = RAW;
    expect(parseDashboardStats(old).needsReviewEstimated).toBe(0);
    expect(parseDashboardStats({ ...RAW, needs_review: 5, needs_review_estimated: 3 }).needsReviewEstimated).toBe(3);
  });
  it.each([
    ['不是物件', null, '整體'],
    ['少欄位', { ...RAW, drafts: undefined }, 'drafts'],
    ['估計的位置是字串', { ...RAW, needs_review_estimated: '1' }, 'needs_review_estimated'],
    ['估計的位置是 null', { ...RAW, needs_review_estimated: null }, 'needs_review_estimated'],
    // 估計的是「位置要確認」的一部分：比總數多＝伺服器算錯，不顯示說不通的提醒
    ['估計的比位置要確認多', { ...RAW, needs_review: 1, needs_review_estimated: 2 }, 'needs_review_estimated'],
    ['數量是字串', { ...RAW, published: '3' }, 'published'],
    ['數量是負數', { ...RAW, target_venues: -1 }, 'target_venues'],
    ['數量不是整數', { ...RAW, complete_fresh: 1.5 }, 'complete_fresh'],
    ['比例超出範圍', { ...RAW, targets: { ...RAW.targets, complete_ratio: 1.5 } }, 'targets.complete_ratio'],
    ['比例是 0', { ...RAW, targets: { ...RAW.targets, complete_ratio: 0 } }, 'targets.complete_ratio'],
    ['待更新缺分類', { ...RAW, to_update: { total: 0 } }, 'to_update.venue_core'],
    ['最近匯入不是物件', { ...RAW, latest_import: [] }, 'latest_import'],
  ])('格式不對（%s）→ 丟出錯誤並指出欄位', (_label, raw, field) => {
    expect(() => parseDashboardStats(raw)).toThrow(DashboardFormatError);
    expect(() => parseDashboardStats(raw)).toThrow(`（${field}）`);
  });
});

describe('floorPercent', () => {
  it('無條件捨去：差一點不會顯示成已達標', () => {
    expect(floorPercent(0.799)).toBe(79);
    expect(floorPercent(0.8)).toBe(80);
  });
  it('修正浮點誤差（0.29 × 100 = 28.999…）', () => {
    expect(floorPercent(0.29)).toBe(29);
    expect(floorPercent(0.57)).toBe(57);
  });
  it('超出範圍與非數字', () => {
    expect(floorPercent(1)).toBe(100);
    expect(floorPercent(1.2)).toBe(100);
    expect(floorPercent(0)).toBe(0);
    expect(floorPercent(-0.1)).toBe(0);
    expect(floorPercent(Number.NaN)).toBe(0);
  });
});

describe('completeNeeded（比例門檻以整數判斷）', () => {
  it.each([
    [150, 119, 1],
    [150, 120, 0],
    [150, 149, 0],
    [3, 2, 1], // 3 × 0.8 = 2.4000000000000004 → 要 3 個
    [5, 4, 0], // 5 × 0.8 = 4
    [7, 5, 1], // 7 × 0.8 = 5.6 → 要 6 個
    [0, 0, 0],
  ])('分母 %i、已完整 %i → 還要 %i 個', (targetVenues, completeFresh, expected) => {
    expect(completeNeeded(stats({ targetVenues, completeFresh }))).toBe(expected);
  });
  it('伺服器改了比例也不受浮點誤差影響（100 × 0.55 = 55.00000000000001 → 要 55 個，不是 56）', () => {
    const targets = { venues: 150, completeRatio: 0.55, windowDays: 30 };
    expect(completeNeeded(stats({ targetVenues: 100, completeFresh: 55, targets }))).toBe(0);
    expect(completeNeeded(stats({ targetVenues: 100, completeFresh: 54, targets }))).toBe(1);
  });
});

describe('buildDashboardView', () => {
  it('還沒有任何場地', () => {
    const v = buildDashboardView(stats());
    expect(v.dataReady).toBe(false);
    expect(v.headline).toBe('離上線門檻還差 150 個場地');
    expect(v.items.map((i) => [i.key, i.value, i.detail, i.met, i.progress])).toEqual([
      ['venues', '0／150', '還差 150 個', false, 0],
      ['complete', '—', '先建立並發佈場地', false, 0],
      ['sources', '—', '先建立並發佈場地', false, 0],
    ]);
    expect(v.items[1].label).toBe('時段、攤費、招商都在 30 天內確認');
    expect(v.alerts).toEqual([]);
    expect(v.latestImport).toBeNull();
    expect(v.counts.map((c) => [c.key, c.value])).toEqual([
      ['published', 0],
      ['drafts', 0],
      ['to_update', 0],
    ]);
  });

  it('進行中：比例達標、場地數與來源還沒；列出要處理的提醒', () => {
    const v = buildDashboardView(
      stats({
        published: 122,
        publishedUnknownLegal: 2,
        targetVenues: 120,
        completeFresh: 100,
        withSource: 118,
        drafts: 5,
        needsReview: 1,
        toUpdate: { venueCore: 1, venueSession: 2, stallFee: 3, recruitment: 4, total: 10 },
      }),
    );
    expect(v.headline).toBe('離上線門檻還差 30 個場地');
    expect(v.items[0]).toMatchObject({ value: '120／150', detail: '還差 30 個', met: false, progress: 0.8 });
    expect(v.items[1]).toMatchObject({ value: '100／120（83%）', detail: '已達標（目標 80%）', met: true });
    expect(v.items[2]).toMatchObject({ value: '缺 2 個', met: false });
    // 合法性未查證可以發佈（ADR-0021）：不是錯誤，排在最後、用提醒色
    expect(v.alerts.map((a) => [a.key, a.tone])).toEqual([
      ['needs_review', 'warning'],
      ['missing_source', 'warning'],
      ['drafts', 'warning'],
      ['unknown_legal', 'warning'],
    ]);
    // 說出攤販看到的樣子、為什麼不算進上線門檻、查到依據時在哪裡補；不再叫人改回草稿。
    // 伺服器沒有「合法性未查證」的篩選：按鈕只先篩「已發佈」，未查證的從列上的標示找
    expect(v.alerts[3].text).toBe(
      '2 個已發佈的場地合法性未查證：場地頁標灰色、找攤位預設不列，也不算進上線門檻。查到依據時按「看已發佈的場地」，打開標「合法性未查證」的場地，按「修改基本資料」選依據。',
    );
    expect(v.alerts[3].link).toEqual({ label: '看已發佈的場地', to: 'venue_list', filters: { status: 'published' } });
    // 位置在 App 就能確認或修改：按鈕打開清單的「位置要確認」篩選（與這個數字同一群場地，migration 20261204000010），
    // 再說出管理頁的兩個按鈕（字要和 VenueLocationCard 對得上）
    expect(v.alerts[0].text).toBe(
      '1 個場地的位置在行政區界外，系統先歸到最近的區：按「看位置要確認的場地」一個一個打開，在「位置」按「位置沒錯」、「改位置」或「改行政區」。',
    );
    expect(v.alerts[0].link).toEqual({ label: '看位置要確認的場地', to: 'venue_list', filters: { needs: 'location' } });
    // 來源 App 還改不了：提醒要說「請 Claude 處理」，不能叫創辦人找不存在的按鈕；也不給按鈕
    expect(v.alerts[1].text).toBe('2 個場地沒有來源，上線前要補上（請 Claude 處理）。');
    expect(v.alerts[1].link).toBeUndefined();
    // 匯入的場地都是草稿，公開的地圖看不到（創辦人以為沒有資料）：說為什麼看不到，按鈕打開「一次發佈草稿」
    expect(v.alerts[2].text).toBe(
      '草稿只有管理員看得到，攤販在地圖、搜尋都看不到：按「一次發佈草稿（5 個）」，勾選要公開的場地。',
    );
    expect(v.alerts[2].link).toEqual({ label: '一次發佈草稿（5 個）', to: 'bulk_publish' });
    expect(v.counts[2]).toEqual({
      key: 'to_update',
      label: '待更新',
      value: 10,
      hint: '場地 1・時段 2・攤費 3・招商 4',
    });
  });

  it('位置要確認的提醒：估計的位置與區界外分開說（要做的事不一樣），按鈕同一個篩選', () => {
    const text = (needsReview: number, needsReviewEstimated: number) => {
      const a = buildDashboardView(stats({ needsReview, needsReviewEstimated })).alerts.find((x) => x.key === 'needs_review');
      expect(a?.link).toEqual({ label: '看位置要確認的場地', to: 'venue_list', filters: { needs: 'location' } });
      return a?.text;
    };
    // 全部是估計的：說是估計的、不能發佈、兩個做法
    expect(text(3, 3)).toBe(
      '3 個場地的位置是估計的（匯入時用附近門牌推算），還沒確認、不能發佈：按「看位置要確認的場地」一個一個打開，在「位置」用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」。',
    );
    // 兩種都有：各幾個、區不對的按「改行政區」
    expect(text(5, 2)).toBe(
      '5 個場地的位置要確認：2 個是估計的（還沒確認、不能發佈），3 個在行政區界外（系統先歸到最近的區）。按「看位置要確認的場地」一個一個打開，在「位置」用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」；區不對的按「改行政區」。',
    );
    // 沒有估計的：照原本的說法
    expect(text(2, 0)).toBe(
      '2 個場地的位置在行政區界外，系統先歸到最近的區：按「看位置要確認的場地」一個一個打開，在「位置」按「位置沒錯」、「改位置」或「改行政區」。',
    );
    // 沒有要確認的：沒有這個提醒
    expect(buildDashboardView(stats({ needsReview: 0, needsReviewEstimated: 0 })).alerts.map((a) => a.key)).not.toContain(
      'needs_review',
    );
  });

  it('場地數達標但確認比例不夠', () => {
    const v = buildDashboardView(stats({ targetVenues: 160, completeFresh: 100, withSource: 160 }));
    expect(v.headline).toBe('場地數已達標，接著把時段、攤費、招商確認到最新');
    expect(v.items[0]).toMatchObject({ value: '160／150', detail: '已達標', met: true, progress: 1 });
    expect(v.items[1]).toMatchObject({ value: '100／160（62%）', detail: '目標 80%，還要再確認 28 個場地', met: false });
    expect(v.dataReady).toBe(false);
  });

  it('三項資料門檻都達成（仍提醒 ROADMAP 其他項目）', () => {
    const v = buildDashboardView(stats({ targetVenues: 150, completeFresh: 120, withSource: 150, published: 150 }));
    expect(v.dataReady).toBe(true);
    expect(v.items.every((i) => i.met)).toBe(true);
    expect(v.headline).toBe('資料門檻已達成（上線前還要完成 ROADMAP 其他項目）');
  });

  it('正式資料庫有示意資料 → 紅色提醒（App 改不了，沒有按鈕）', () => {
    const v = buildDashboardView(stats({ demoVenues: 9 }));
    expect(v.alerts).toEqual([
      { key: 'demo', tone: 'danger', text: '資料庫裡有 9 筆示意資料，正式上線前必須移除（請 Claude 處理）。' },
    ]);
  });

  it('有按鈕的提醒：文字裡說的按鈕名稱與按鈕一致，篩選條件場地清單看得懂', () => {
    const v = buildDashboardView(
      stats({ publishedUnknownLegal: 3, demoVenues: 1, needsReview: 2, targetVenues: 5, withSource: 4, drafts: 45 }),
    );
    expect(v.alerts.map((a) => a.key)).toEqual(['demo', 'needs_review', 'missing_source', 'drafts', 'unknown_legal']);
    const linked = v.alerts.filter((a) => a.link);
    expect(linked.map((a) => [a.key, a.link?.to])).toEqual([
      ['needs_review', 'venue_list'],
      ['drafts', 'bulk_publish'],
      ['unknown_legal', 'venue_list'],
    ]);
    for (const a of linked) {
      const link = a.link!;
      expect(a.text).toContain(`按「${link.label}」`);
      if (link.to !== 'venue_list') continue;
      // 與場地清單讀網址參數同一個函式：清單看不懂的話會變成「全部」，按了等於沒篩
      expect(venueListFiltersFromParams(link.filters)).toEqual({
        status: link.filters.status ?? null,
        needs: link.filters.needs ?? null,
      });
    }
  });

  it('數字是 0 就沒有那一則提醒（也就沒有按鈕）', () => {
    const v = buildDashboardView(stats({ publishedUnknownLegal: 0, needsReview: 0, drafts: 0 }));
    expect(v.alerts).toEqual([]);
  });

  it('最近匯入與更新時間（台灣時間）', () => {
    const v = buildDashboardView(
      stats({
        latestImport: {
          entityType: 'venues',
          fileName: '臺中市場.csv',
          status: 'applying',
          totalRows: 200,
          appliedRows: 150,
          errorRows: 3,
          createdAt: '2026-12-03T02:00:00Z',
        },
      }),
    );
    expect(v.latestImport).toBe(
      '場地匯入「臺中市場.csv」：套用到一半（可以從剩下的列繼續），成功 150／200 列、錯誤 3 列（2026/12/03（四）10:00）',
    );
    expect(v.asOfText).toBe('更新時間 12/3（四）10:00');
  });

  it('沒有檔名、沒有錯誤列、不認得的狀態照原文顯示', () => {
    const v = buildDashboardView(
      stats({
        latestImport: {
          entityType: 'stall_fee_plans',
          fileName: null,
          status: 'mystery',
          totalRows: 10,
          appliedRows: 10,
          errorRows: 0,
          createdAt: '2026-12-01T16:30:00Z',
        },
      }),
    );
    expect(v.latestImport).toBe('攤位費匯入：mystery，成功 10／10 列（2026/12/02（三）00:30）');
  });
});
