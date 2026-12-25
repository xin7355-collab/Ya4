/**
 * 待更新清單的解析與顯示文字。
 * 哪些算「要更新」由伺服器決定（admin_stale_facts，SQL 測試 81）；這裡只驗：回傳格式不對要報錯、
 * 每一列寫成的字、線的說明照回傳的天數寫、篩選按鈕的數量、分頁合併。
 */
import { describe, expect, it } from '@jest/globals';

import {
  STALE_FACTS_PAGE_SIZE,
  StaleFactsFormatError,
  mergeStaleFactsPages,
  nextStaleFactsOffset,
  parseStaleFactsPage,
  staleAgeText,
  staleDueText,
  staleEmptyText,
  staleFactKey,
  staleFactText,
  staleFilterOptions,
  staleIntro,
  stalePublicNote,
  staleRowText,
  staleSummary,
  type StaleFactItem,
  type StaleFactsPage,
  STALE_FACT_TYPES,
} from '@/lib/adminStaleFacts';
import { credibilityView } from '@/lib/credibilityInfo';
import { computeFreshness } from '@/lib/freshness';

// 台灣 2026-12-03 10:00
const NOW = new Date('2026-12-03T02:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const VENUE = {
  venue_id: '8a6e0f6c-0000-4000-8000-000000000011',
  venue_short_id: 'k7m2q9xa',
  venue_name: '臺中測試市場',
  district_name: '北屯區',
};

const RAW_SESSION = {
  fact_type: 'venue_session',
  id: '8a6e0f6c-0000-4000-8000-000000000021',
  ...VENUE,
  verified_at: ago(45 * DAY),
  freshness: 'fresh',
  due_days: 30,
  why: 'overdue',
  detail: {
    session_type: 'night_market',
    recurrence: { kind: 'weekly', byday: [2, 5] },
    opens_at: '17:00',
    closes_at: '01:00',
    closes_next_day: true,
  },
};
const RAW_FEE = {
  fact_type: 'stall_fee',
  id: '8a6e0f6c-0000-4000-8000-000000000031',
  ...VENUE,
  verified_at: ago(100 * DAY),
  freshness: 'stale',
  due_days: 30,
  why: 'overdue',
  detail: { plan_label: '固定攤', goods_scope: 'food' },
};
const RAW_RECRUIT = {
  fact_type: 'recruitment',
  id: '8a6e0f6c-0000-4000-8000-000000000041',
  ...VENUE,
  verified_at: ago(15 * DAY),
  freshness: 'aging',
  due_days: 14,
  why: 'overdue',
  // 報名期間 [12/01, 12/13)：最後一天是 12/12；截止 12/08 17:00（台灣）
  detail: { status: 'open', apply_until: '2026-12-13', deadline_at: '2026-12-08T09:00:00+00:00' },
};
const RAW_CLOSED = {
  fact_type: 'recruitment',
  id: '8a6e0f6c-0000-4000-8000-000000000042',
  ...VENUE,
  verified_at: ago(35 * DAY),
  freshness: 'stale',
  due_days: 30,
  why: 'latest_closed',
  detail: { status: 'full', apply_until: null, deadline_at: null },
};
const RAW_CORE = {
  fact_type: 'venue_core',
  id: VENUE.venue_id,
  ...VENUE,
  district_name: null,
  verified_at: null,
  freshness: 'historical',
  due_days: 365,
  why: 'overdue',
  detail: null,
};

const COUNTS = { venue_core: 1, venue_session: 1, stall_fee: 1, recruitment: 2, total: 5 };
const DUE = { venue_core: 365, venue_session: 30, stall_fee: 30, recruitment: 14 };

function rawPage(items: unknown[], over: Record<string, unknown> = {}) {
  return { county_code: '66000', total: items.length, limit: 30, offset: 0, counts: COUNTS, due_days: DUE, items, ...over };
}

function parsed(raw: unknown): StaleFactItem {
  const item = parseStaleFactsPage(rawPage([raw])).items[0];
  if (!item) throw new Error('沒有解析出來');
  return item;
}

describe('parseStaleFactsPage', () => {
  it('四類都解析成畫面要的形狀，數量與線原樣保留', () => {
    const page = parseStaleFactsPage(rawPage([RAW_CORE, RAW_SESSION, RAW_FEE, RAW_RECRUIT, RAW_CLOSED]));
    expect(page).toMatchObject({ countyCode: '66000', total: 5, limit: 30, offset: 0, counts: COUNTS, dueDays: DUE });
    expect(page.items.map((i) => i.factType)).toEqual(['venue_core', 'venue_session', 'stall_fee', 'recruitment', 'recruitment']);
    expect(page.items[0]).toEqual({
      factType: 'venue_core',
      id: VENUE.venue_id,
      venueId: VENUE.venue_id,
      venueShortId: 'k7m2q9xa',
      venueName: '臺中測試市場',
      districtName: null,
      verifiedAt: null,
      freshness: 'historical',
      dueDays: 365,
      why: 'overdue',
      detail: null,
    });
    expect(page.items[1]?.detail).toEqual({
      sessionType: 'night_market',
      recurrence: { kind: 'weekly', byday: [2, 5] },
      opensAt: '17:00',
      closesAt: '01:00',
      closesNextDay: true,
    });
    expect(page.items[2]?.detail).toEqual({ planLabel: '固定攤', goodsScope: 'food' });
    expect(page.items[3]?.detail).toEqual({
      status: 'open',
      applyUntil: '2026-12-13',
      deadlineAt: '2026-12-08T09:00:00+00:00',
    });
    expect(page.items[4]).toMatchObject({ why: 'latest_closed', dueDays: 30 });
  });

  it('沒有時間的時段：opens_at／closes_at 是 null', () => {
    const item = parsed({ ...RAW_SESSION, detail: { ...RAW_SESSION.detail, opens_at: null, closes_at: null, closes_next_day: false } });
    expect(item.detail).toMatchObject({ opensAt: null, closesAt: null, closesNextDay: false });
  });

  it('營業日的寫法 App 看不懂 → 只有那一筆的 recurrence 是 null，不讓整份清單打不開', () => {
    const item = parsed({ ...RAW_SESSION, detail: { ...RAW_SESSION.detail, recurrence: { kind: 'monthly', days: [1] } } });
    expect(item.factType).toBe('venue_session');
    expect(item.detail).toMatchObject({ recurrence: null });
  });

  it.each<[string, unknown]>([
    ['不是物件', null],
    ['陣列', []],
    ['少了 items', { ...rawPage([]), items: undefined }],
    ['total 是負的', rawPage([], { total: -1 })],
    ['total 是字串', rawPage([], { total: '3' })],
    ['offset 不是整數', rawPage([], { offset: 1.5 })],
    ['沒有縣市代碼', rawPage([], { county_code: null })],
    ['counts 少一類', rawPage([], { counts: { ...COUNTS, recruitment: undefined } })],
    ['counts 是 null', rawPage([], { counts: null })],
    ['線是 0 天', rawPage([], { due_days: { ...DUE, stall_fee: 0 } })],
    ['線少一類（新鮮度政策沒建）', rawPage([], { due_days: { venue_core: 365, venue_session: 30, stall_fee: 30 } })],
    ['線是 null', rawPage([], { due_days: null })],
  ])('外層格式不對（%s）→ StaleFactsFormatError', (_label, raw) => {
    expect(() => parseStaleFactsPage(raw)).toThrow(StaleFactsFormatError);
  });

  it.each<[string, unknown]>([
    ['不認得的類別', { ...RAW_FEE, fact_type: 'stall_fee_plans' }],
    ['id 不是 uuid', { ...RAW_FEE, id: 'abc' }],
    ['場地 id 不是 uuid', { ...RAW_FEE, venue_id: 'abc' }],
    ['沒有場地名稱', { ...RAW_FEE, venue_name: null }],
    ['沒有場地代碼', { ...RAW_FEE, venue_short_id: undefined }],
    ['確認時間是數字', { ...RAW_FEE, verified_at: 123 }],
    ['不認得的新鮮度', { ...RAW_FEE, freshness: 'old' }],
    ['線是 0', { ...RAW_FEE, due_days: 0 }],
    ['不認得的原因', { ...RAW_FEE, why: 'expired' }],
    ['場地基本資料帶了細節', { ...RAW_CORE, detail: {} }],
    ['時段沒有細節', { ...RAW_SESSION, detail: null }],
    ['時段類型不認得', { ...RAW_SESSION, detail: { ...RAW_SESSION.detail, session_type: 'bazaar' } }],
    ['時間格式不對', { ...RAW_SESSION, detail: { ...RAW_SESSION.detail, opens_at: '17:00:00' } }],
    ['時間超過 23:59', { ...RAW_SESSION, detail: { ...RAW_SESSION.detail, closes_at: '24:00' } }],
    ['跨午夜不是 true／false', { ...RAW_SESSION, detail: { ...RAW_SESSION.detail, closes_next_day: null } }],
    ['攤費沒有名稱', { ...RAW_FEE, detail: { goods_scope: 'food' } }],
    ['攤費品項不認得', { ...RAW_FEE, detail: { plan_label: '固定攤', goods_scope: 'snack' } }],
    ['招商狀態不認得', { ...RAW_RECRUIT, detail: { ...RAW_RECRUIT.detail, status: 'opening' } }],
    ['報名結束日不是日期', { ...RAW_RECRUIT, detail: { ...RAW_RECRUIT.detail, apply_until: '12/13' } }],
    ['截止時間是數字', { ...RAW_RECRUIT, detail: { ...RAW_RECRUIT.detail, deadline_at: 0 } }],
    ['招商細節是陣列', { ...RAW_RECRUIT, detail: [] }],
  ])('單一列格式不對（%s）→ StaleFactsFormatError（不默默少一筆）', (_label, raw) => {
    expect(() => parseStaleFactsPage(rawPage([RAW_CORE, raw]))).toThrow(StaleFactsFormatError);
  });
});

describe('分頁', () => {
  const page = (offset: number, n: number, total: number): StaleFactsPage => ({
    countyCode: '66000',
    total,
    limit: STALE_FACTS_PAGE_SIZE,
    offset,
    counts: { ...COUNTS, total },
    dueDays: DUE,
    items: Array.from({ length: n }, (_, i) =>
      parsed({ ...RAW_FEE, id: `8a6e0f6c-0000-4000-8000-${String(offset + i).padStart(12, '0')}` }),
    ),
  });

  it('下一頁從這一頁最後一筆之後開始；到總數或這一頁是空的就停', () => {
    expect(STALE_FACTS_PAGE_SIZE).toBe(30);
    expect(nextStaleFactsOffset(page(0, 30, 45))).toBe(30);
    expect(nextStaleFactsOffset(page(30, 15, 45))).toBeUndefined();
    expect(nextStaleFactsOffset(page(0, 30, 30))).toBeUndefined();
    // 確認掉幾筆之後總數變少：這一頁是空的就停，不會一直要同一頁
    expect(nextStaleFactsOffset(page(30, 0, 45))).toBeUndefined();
  });

  it('合併多頁：同一筆出現在兩頁只留第一次；不同類別、同一個 id 不算重複', () => {
    const p1 = page(0, 3, 5);
    const p2 = page(2, 3, 5); // 翻頁之間多了一筆：第 3 筆又出現一次
    const merged = mergeStaleFactsPages([p1, p2]);
    expect(merged.map((i) => i.id.slice(-2))).toEqual(['00', '01', '02', '03', '04']);

    const core = parsed(RAW_CORE);
    const sameIdOtherType = parsed({ ...RAW_FEE, id: core.id });
    expect(staleFactKey(core)).not.toBe(staleFactKey(sameIdOtherType));
    expect(mergeStaleFactsPages([{ ...p1, items: [core, sameIdOtherType] }])).toHaveLength(2);
  });
});

describe('每一列的文字', () => {
  it('營業時段：類型・營業日・時間（跨午夜寫「翌日」）', () => {
    expect(staleFactText(parsed(RAW_SESSION))).toBe('營業時段：夜市・每週二、五・17:00–翌日01:00');
    const noTime = parsed({ ...RAW_SESSION, detail: { ...RAW_SESSION.detail, opens_at: null, closes_at: null, closes_next_day: false } });
    expect(staleFactText(noTime)).toBe('營業時段：夜市・每週二、五・時間未提供');
    const lunar = parsed({
      ...RAW_SESSION,
      detail: { ...RAW_SESSION.detail, session_type: 'temple_fair', recurrence: { kind: 'lunar_monthly', days: [1, 15] } },
    });
    expect(staleFactText(lunar)).toBe('營業時段：廟會・農曆每月初一、十五・17:00–翌日01:00');
    const typeOnly = parsed({
      ...RAW_SESSION,
      detail: { ...RAW_SESSION.detail, recurrence: { kind: 'unknown' }, opens_at: null, closes_at: null, closes_next_day: false },
    });
    expect(staleFactText(typeOnly)).toBe('營業時段：夜市・營業日、營業時間還沒有資料');
  });

  it('營業日看不懂：寫明去場地管理頁看，不顯示成空白', () => {
    const odd = parsed({ ...RAW_SESSION, detail: { ...RAW_SESSION.detail, recurrence: 'every day' } });
    expect(staleFactText(odd)).toBe('營業時段：夜市・營業日的寫法 App 看不懂（請在場地管理頁查看）・17:00–翌日01:00');
  });

  it('攤位費：方案名稱（品項）', () => {
    expect(staleFactText(parsed(RAW_FEE))).toBe('攤位費：固定攤（食品攤）');
  });

  it('招商：實際狀態・報名最後一天（結束日不含，要減一天）・截止時刻（台灣時間）', () => {
    expect(staleFactText(parsed(RAW_RECRUIT))).toBe('招商：招商中・報名到 2026/12/12・12/8（二）17:00 截止');
    const noDates = parsed({ ...RAW_RECRUIT, detail: { status: 'always_open', apply_until: null, deadline_at: null } });
    expect(staleFactText(noDates)).toBe('招商：常態招商');
  });

  it('只剩已截止／已額滿：標「最近的一期」，第四行請他問下一期', () => {
    const item = parsed(RAW_CLOSED);
    expect(staleFactText(item)).toBe('招商：已額滿（最近的一期）');
    expect(staleAgeText(item, NOW)).toBe('35 天前確認（沒有在進行的招商：問問有沒有下一期）');
    expect(staleAgeText(parsed({ ...RAW_CLOSED, verified_at: null }), NOW)).toBe(
      '沒有確認時間（沒有在進行的招商：問問有沒有下一期）',
    );
  });

  it('場地基本資料：寫出要確認哪些', () => {
    expect(staleFactText(parsed(RAW_CORE))).toBe('場地基本資料（名稱、地址、管理單位、聯絡方式等）');
  });

  it('多久沒確認＋這一筆的線（線照回傳，不寫死）', () => {
    expect(staleAgeText(parsed(RAW_SESSION), NOW)).toBe('45 天前確認（每 30 天要確認一次）');
    expect(staleAgeText(parsed(RAW_RECRUIT), NOW)).toBe('15 天前確認（每 14 天要確認一次）');
    expect(staleAgeText(parsed(RAW_CORE), NOW)).toBe('沒有確認時間（每 365 天要確認一次）');
    expect(staleAgeText(parsed({ ...RAW_SESSION, due_days: 21 }), NOW)).toBe('45 天前確認（每 21 天要確認一次）');
  });

  it('場地頁已經標「資料可能過時」的才提醒（確認過、而且 stale、historical）；fresh、aging、從未確認不提醒', () => {
    const verifiedAt = ago(400 * DAY);
    expect(stalePublicNote({ freshness: 'stale', verifiedAt })).toBe('場地頁已標「資料可能過時」');
    expect(stalePublicNote({ freshness: 'historical', verifiedAt })).toBe('場地頁已標「資料可能過時」');
    expect(stalePublicNote({ freshness: 'aging', verifiedAt })).toBeNull();
    // 45 天沒確認的時段在清單上，但場地頁還是「近期確認」（時段的新鮮度政策是 90 天）
    expect(stalePublicNote({ freshness: 'fresh', verifiedAt })).toBeNull();
    // 從未確認：伺服器算 historical，但場地頁標的是「待驗證」，不能說已標過時
    expect(stalePublicNote({ freshness: 'historical', verifiedAt: null })).toBeNull();
    expect(staleRowText(parsed(RAW_CORE), NOW).publicNote).toBeNull();
  });

  it('提醒與場地頁的徽章是同一個判斷：四類資料、各種天數（含門檻那天與從未確認）都一致', () => {
    for (const factType of STALE_FACT_TYPES) {
      for (const days of [null, 0, 13, 14, 29, 30, 89, 90, 179, 180, 364, 365, 729, 730, 1094, 1095, 3000]) {
        const verifiedAt = days === null ? null : ago(days * DAY);
        const freshness = computeFreshness(verifiedAt, factType, NOW);
        for (const level of ['official_confirmed', 'staff_verified', 'unverified'] as const) {
          const badge = credibilityView(level, verifiedAt, factType, NOW).label;
          expect({ factType, days, level, note: stalePublicNote({ freshness, verifiedAt }) !== null }).toEqual({
            factType,
            days,
            level,
            note: badge === 'outdated',
          });
        }
      }
    }
  });

  it('整列：場地、行政區與代碼、哪一筆、多久沒確認；讀螢幕一次唸完（沒有的那句不唸）', () => {
    expect(staleRowText(parsed(RAW_FEE), NOW)).toEqual({
      venue: '臺中測試市場',
      meta: '北屯區・代碼 k7m2q9xa',
      fact: '攤位費：固定攤（食品攤）',
      age: '100 天前確認（每 30 天要確認一次）',
      publicNote: '場地頁已標「資料可能過時」',
      a11y: '臺中測試市場，北屯區・代碼 k7m2q9xa，攤位費：固定攤（食品攤），100 天前確認（每 30 天要確認一次），場地頁已標「資料可能過時」',
    });
    const row = staleRowText(parsed(RAW_SESSION), NOW);
    expect(row.publicNote).toBeNull();
    expect(row.a11y).toBe('臺中測試市場，北屯區・代碼 k7m2q9xa，營業時段：夜市・每週二、五・17:00–翌日01:00，45 天前確認（每 30 天要確認一次）');
    expect(staleRowText(parsed(RAW_CORE), NOW).meta).toBe('未判定行政區・代碼 k7m2q9xa');
  });
});

describe('說明、篩選、筆數、空清單', () => {
  it('線的說明：同樣天數的類別寫在一起，照回傳的天數', () => {
    expect(staleDueText(DUE)).toBe('營業時段、攤位費 30 天，招商 14 天，場地基本資料 365 天');
    expect(staleDueText({ venue_core: 365, venue_session: 60, stall_fee: 30, recruitment: 30 })).toBe(
      '營業時段 60 天，攤位費、招商 30 天，場地基本資料 365 天',
    );
    expect(staleDueText({ venue_core: 30, venue_session: 30, stall_fee: 30, recruitment: 30 })).toBe(
      '營業時段、攤位費、招商、場地基本資料 30 天',
    );
  });

  it('清單上方的說明：怎麼排、已截止的招商怎麼算、點了之後做什麼', () => {
    expect(staleIntro(DUE)).toEqual([
      '最久沒確認的排最前面。超過這些天數沒確認就會列出：營業時段、攤位費 30 天，招商 14 天，場地基本資料 365 天。',
      '已截止或已額滿的招商不用定期確認；場地沒有在進行的招商、最近一筆又超過 30 天沒確認，才列出那一筆，提醒你問問有沒有下一期。',
      '點一下打開場地管理頁：內容沒變就按「確認資料仍正確」，有變就修改那一筆。',
    ]);
  });

  it('篩選按鈕：全部在前，再依時段、攤費、招商、基本資料；有數量才寫數字', () => {
    expect(staleFilterOptions(COUNTS)).toEqual([
      { value: null, label: '全部 5' },
      { value: 'venue_session', label: '時段 1' },
      { value: 'stall_fee', label: '攤費 1' },
      { value: 'recruitment', label: '招商 2' },
      { value: 'venue_core', label: '基本資料 1' },
    ]);
    expect(staleFilterOptions(null).map((o) => o.label)).toEqual(['全部', '時段', '攤費', '招商', '基本資料']);
  });

  it('筆數：沒篩選時說明不含草稿與示意資料', () => {
    expect(staleSummary(14, null)).toBe('共 14 筆要重新確認（不含草稿與示意資料）');
    expect(staleSummary(5, 'venue_session')).toBe('營業時段 5 筆要重新確認');
  });

  it('空清單：沒篩選＝「全部都在期限內確認過」（規格的說法）並寫出線；有篩選請他換類別', () => {
    expect(staleEmptyText(null, DUE)).toEqual({
      title: '全部都在期限內確認過',
      message: '營業時段、攤位費 30 天，招商 14 天，場地基本資料 365 天內都確認過了。草稿和示意資料不列在這裡。',
    });
    expect(staleEmptyText(null, null).title).toBe('全部都在期限內確認過');
    expect(staleEmptyText('recruitment', DUE)).toEqual({ title: '招商都在期限內確認過', message: '換個類別看看。' });
  });
});
