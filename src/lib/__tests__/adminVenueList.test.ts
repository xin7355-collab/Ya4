/**
 * 場地清單與場地管理頁的顯示邏輯。
 * 三項狀態的邊界案例與伺服器 admin_list_venues 的 SQL 測試相同（supabase/tests/89_admin_venue_list_add_session.sql）：
 * 剛好 30 天算 ok、30 天又一點點算 stale、沒有確認時間算 stale、到今天為止的資料不算、未來才開始的算。
 */
import { describe, expect, it } from '@jest/globals';

import {
  VenueListFormatError,
  clampVenueListQuery,
  factBadge,
  factBadges,
  factStatesOfVenue,
  isFactComplete,
  isPeriodEnded,
  isVerifiedStale,
  mergeVenueListPages,
  nextVenueListOffset,
  parseVenueListPage,
  venueListSummary,
  verifiedAgoText,
  type AdminVenueListPage,
} from '@/lib/adminVenueList';
import type { VenueDetail } from '@/types/domain';

const ITEM = {
  id: '8a6e0f6c-0000-4000-8000-000000000011',
  short_id: 'k7m2q9xa',
  name: '臺中測試市場',
  status: 'draft',
  district_name: '東區',
  legal_basis: 'unknown',
  needs_review: true,
  updated_at: '2026-12-03T02:00:00+00:00',
  session: 'missing',
  fee: 'stale',
  recruitment: 'ok',
};

describe('parseVenueListPage', () => {
  it('解析成功（snake_case → camelCase）', () => {
    expect(parseVenueListPage({ total: 1, limit: 30, offset: 0, items: [ITEM] })).toEqual({
      total: 1,
      limit: 30,
      offset: 0,
      items: [
        {
          id: ITEM.id,
          shortId: 'k7m2q9xa',
          name: '臺中測試市場',
          status: 'draft',
          districtName: '東區',
          legalBasis: 'unknown',
          needsReview: true,
          updatedAt: ITEM.updated_at,
          session: 'missing',
          fee: 'stale',
          recruitment: 'ok',
        },
      ],
    });
    expect(parseVenueListPage({ total: 0, limit: 30, offset: 0, items: [] }).items).toEqual([]);
    expect(parseVenueListPage({ total: 1, limit: 30, offset: 0, items: [{ ...ITEM, district_name: null }] }).items[0]?.districtName).toBeNull();
  });

  it.each([
    ['total', -1],
    ['total', 1.5],
    ['total', '1'],
    ['limit', null],
    ['offset', undefined],
    ['items', {}],
  ])('頁面 %s = %j → VenueListFormatError', (key, value) => {
    expect(() => parseVenueListPage({ total: 1, limit: 30, offset: 0, items: [ITEM], [key]: value })).toThrow(
      VenueListFormatError,
    );
  });

  it.each([
    ['id', 'not-a-uuid'],
    ['short_id', null],
    ['name', 1],
    ['status', 'deleted'],
    ['status', 'toString'],
    ['legal_basis', 'maybe'],
    ['needs_review', 'false'],
    ['updated_at', null],
    ['session', 'unknown'],
    ['fee', null],
    ['recruitment', 'OK'],
  ])('場地 %s = %j → VenueListFormatError（不默默顯示成空清單或錯的狀態）', (key, value) => {
    expect(() => parseVenueListPage({ total: 1, limit: 30, offset: 0, items: [{ ...ITEM, [key]: value }] })).toThrow(
      VenueListFormatError,
    );
  });

  it('不是物件 → VenueListFormatError', () => {
    expect(() => parseVenueListPage(null)).toThrow(VenueListFormatError);
    expect(() => parseVenueListPage([])).toThrow(VenueListFormatError);
  });
});

function page(offset: number, count: number, total: number, idStart = offset): AdminVenueListPage {
  const items = Array.from({ length: count }, (_, i) => ({
    ...parseVenueListPage({ total: 1, limit: 30, offset: 0, items: [ITEM] }).items[0]!,
    id: `id-${idStart + i}`,
  }));
  return { total, limit: 30, offset, items };
}

describe('nextVenueListOffset／mergeVenueListPages', () => {
  it('還有下一頁 → 下一頁的 offset；最後一頁、空頁 → undefined', () => {
    expect(nextVenueListOffset(page(0, 30, 75))).toBe(30);
    expect(nextVenueListOffset(page(30, 30, 75))).toBe(60);
    expect(nextVenueListOffset(page(60, 15, 75))).toBeUndefined();
    expect(nextVenueListOffset(page(0, 30, 30))).toBeUndefined();
    // 翻頁之間場地變少：這一頁是空的就停，不會一直要同一頁
    expect(nextVenueListOffset(page(60, 0, 75))).toBeUndefined();
  });

  it('合併多頁；翻頁之間資料移動造成的重複只留第一次', () => {
    const merged = mergeVenueListPages([page(0, 3, 6), page(3, 3, 6, 2)]);
    expect(merged.map((i) => i.id)).toEqual(['id-0', 'id-1', 'id-2', 'id-3', 'id-4']);
    expect(mergeVenueListPages([])).toEqual([]);
  });
});

describe('clampVenueListQuery', () => {
  it('去頭尾空白；超過 50 字截斷（emoji 算 1 字，不切成半個）', () => {
    expect(clampVenueListQuery('  東區  ')).toBe('東區');
    expect(clampVenueListQuery('市'.repeat(50))).toBe('市'.repeat(50));
    expect(clampVenueListQuery('市'.repeat(60))).toBe('市'.repeat(50));
    expect(clampVenueListQuery('🎪'.repeat(60))).toBe('🎪'.repeat(50));
    expect(clampVenueListQuery(`${'市'.repeat(49)} 場`)).toBe('市'.repeat(49));
  });
});

describe('venueListSummary', () => {
  const none = { status: null, needs: null, query: '' };
  it('沒有篩選 → 總數；有篩選 → 符合的數量；沒有符合 → 說沒有', () => {
    expect(venueListSummary(12, none)).toBe('共 12 個場地（不含示意資料）');
    expect(venueListSummary(3, { ...none, needs: 'fee' })).toBe('符合條件的場地 3 個');
    expect(venueListSummary(3, { ...none, status: 'draft' })).toBe('符合條件的場地 3 個');
    expect(venueListSummary(0, { ...none, query: '東區' })).toBe('沒有符合條件的場地');
    expect(venueListSummary(5, { ...none, query: '   ' })).toBe('共 5 個場地（不含示意資料）');
  });
});

describe('factBadge', () => {
  it('短字＋讀螢幕的完整說明', () => {
    expect(factBadge('session', 'missing')).toEqual({
      key: 'session',
      state: 'missing',
      text: '缺時段',
      a11y: '營業時段：還沒有資料',
    });
    expect(factBadge('fee', 'stale')).toMatchObject({ text: '攤費要更新', a11y: '攤位費：超過 30 天沒確認' });
    expect(factBadge('recruitment', 'ok')).toMatchObject({ text: '招商 ✓', a11y: '招商：30 天內確認過' });
    expect(factBadges({ session: 'ok', fee: 'missing', recruitment: 'stale' }).map((b) => b.text)).toEqual([
      '時段 ✓',
      '缺攤費',
      '招商要更新',
    ]);
  });

  it('三項都 ok 才算完整', () => {
    expect(isFactComplete({ session: 'ok', fee: 'ok', recruitment: 'ok' })).toBe(true);
    expect(isFactComplete({ session: 'ok', fee: 'stale', recruitment: 'ok' })).toBe(false);
  });
});

// 2026-12-03 10:00（台灣時間）
const NOW = new Date('2026-12-03T02:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

type Row = { validUntil: string | null; verifiedAt: string | null };
function venue(sessions: Row[], feePlans: Row[] = [], recruitments: { verifiedAt: string | null }[] = []) {
  return { sessions, feePlans, recruitments } as unknown as Pick<VenueDetail, 'sessions' | 'feePlans' | 'recruitments'>;
}

describe('factStatesOfVenue（與 admin_list_venues 同一套規則）', () => {
  it('沒有資料 → missing', () => {
    expect(factStatesOfVenue(venue([]), NOW)).toEqual({ session: 'missing', fee: 'missing', recruitment: 'missing' });
  });

  it('剛好 30 天前確認 → ok；30 天又 1 毫秒 → stale；沒有確認時間 → stale', () => {
    expect(factStatesOfVenue(venue([{ validUntil: null, verifiedAt: ago(30 * DAY) }]), NOW).session).toBe('ok');
    expect(factStatesOfVenue(venue([{ validUntil: null, verifiedAt: ago(30 * DAY + 1) }]), NOW).session).toBe('stale');
    expect(factStatesOfVenue(venue([{ validUntil: null, verifiedAt: null }]), NOW).session).toBe('stale');
    expect(factStatesOfVenue(venue([{ validUntil: null, verifiedAt: 'not a date' }]), NOW).session).toBe('stale');
  });

  it('多筆取最新一次確認', () => {
    const v = venue([
      { validUntil: null, verifiedAt: ago(40 * DAY) },
      { validUntil: null, verifiedAt: ago(DAY) },
    ]);
    expect(factStatesOfVenue(v, NOW).session).toBe('ok');
  });

  it('到今天為止（validUntil＝今天，不含）的不算；到明天的算；未來才開始的算', () => {
    const ended = venue([{ validUntil: '2026-12-03', verifiedAt: ago(0) }], [{ validUntil: '2026-12-03', verifiedAt: ago(0) }]);
    expect(factStatesOfVenue(ended, NOW)).toMatchObject({ session: 'missing', fee: 'missing' });
    const tomorrow = venue([], [{ validUntil: '2026-12-04', verifiedAt: ago(40 * DAY) }]);
    expect(factStatesOfVenue(tomorrow, NOW).fee).toBe('stale');
    // validFrom 在未來的方案：有效期間還沒開始，但算「目前或未來有效」
    const future = venue([], [{ validUntil: null, verifiedAt: ago(0), validFrom: '2026-12-13' } as Row]);
    expect(factStatesOfVenue(future, NOW).fee).toBe('ok');
  });

  it('「今天」用台灣日期：UTC 12/03 17:00＝台灣 12/04 01:00，到 12/04 為止的時段已結束', () => {
    const late = new Date('2026-12-03T17:00:00Z');
    expect(factStatesOfVenue(venue([{ validUntil: '2026-12-04', verifiedAt: ago(0) }]), late).session).toBe('missing');
    expect(isPeriodEnded({ validUntil: '2026-12-04' }, late)).toBe(true);
    expect(isPeriodEnded({ validUntil: '2026-12-04' }, NOW)).toBe(false);
    expect(isPeriodEnded({ validUntil: null }, NOW)).toBe(false);
  });

  it('招商不看有效期間（只看是否刪除，repository 已排除刪除的）', () => {
    expect(factStatesOfVenue(venue([], [], [{ verifiedAt: ago(31 * DAY) }]), NOW).recruitment).toBe('stale');
    expect(factStatesOfVenue(venue([], [], [{ verifiedAt: ago(13 * DAY) }]), NOW).recruitment).toBe('ok');
  });
});

describe('verifiedAgoText', () => {
  it('依台灣日期算幾天前；超過 30 天加「要更新」', () => {
    expect(verifiedAgoText(ago(60 * 1000), NOW)).toBe('今天確認');
    // 台灣 12/02 23:00 確認、12/03 10:00 看 → 1 天前
    expect(verifiedAgoText('2026-12-02T15:00:00Z', NOW)).toBe('1 天前確認');
    expect(verifiedAgoText(ago(30 * DAY), NOW)).toBe('30 天前確認');
    expect(verifiedAgoText(ago(31 * DAY), NOW)).toBe('31 天前確認（要更新）');
    // 已結束的時段、方案不用再確認：不加「（要更新）」
    expect(verifiedAgoText(ago(31 * DAY), NOW, false)).toBe('31 天前確認');
    expect(verifiedAgoText(ago(3 * DAY), NOW, false)).toBe('3 天前確認');
    expect(verifiedAgoText(null, NOW)).toBe('沒有確認時間');
    expect(verifiedAgoText('garbage', NOW)).toBe('沒有確認時間');
  });

  it('isVerifiedStale：剛好 30 天不算、30 天又 1 毫秒算；沒有或看不懂的確認時間算要更新', () => {
    expect(isVerifiedStale(ago(30 * DAY), NOW)).toBe(false);
    expect(isVerifiedStale(ago(30 * DAY + 1), NOW)).toBe(true);
    expect(isVerifiedStale(null, NOW)).toBe(true);
    expect(isVerifiedStale('garbage', NOW)).toBe(true);
    expect(isVerifiedStale(ago(0), NOW)).toBe(false);
  });

  it('手機時間比伺服器慢（確認時間在「未來」）→ 今天確認，不顯示負數', () => {
    expect(verifiedAgoText(new Date(NOW.getTime() + 5 * 60 * 1000).toISOString(), NOW)).toBe('今天確認');
  });
});
