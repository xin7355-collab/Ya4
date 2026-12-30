import { describe, expect, it } from '@jest/globals';

import {
  closedStatusOf,
  closureConfirmedLine,
  favoriteAvailability,
  favoriteAvailabilityLabel,
  favoriteBadgeStatus,
  favoriteStatusFailureText,
  isFavoriteDimmed,
  isVenueStatus,
  venueClosureNotice,
  venueStatusChunks,
  venueStatusQueryIds,
  VENUE_STATUS_CHUNK,
} from '@/lib/venueStatus';
import type { VenueStatus, VenueStatusLookup } from '@/types/domain';

const A = '7b1c4a10-0001-4000-8000-000000000001';
const B = '7b1c4a10-0002-4000-8000-000000000002';
const C = '7b1c4a10-0003-4000-8000-000000000003';
const D = '7b1c4a10-0004-4000-8000-000000000004';

function lookup(checked: string[], statuses: [string, VenueStatus][], failed = 0): VenueStatusLookup {
  const now = { recruitmentStatus: null, recruitmentLastDay: null, description: null };
  return { checked: new Set(checked), statuses: new Map(statuses.map(([id, status]) => [id, { status, ...now }])), failed };
}

/** n 個不同的 uuid（最後 12 碼是序號） */
function uuids(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
}

describe('venueClosureNotice：場地頁的暫停營業／已歇業', () => {
  it('暫停營業：說明地圖與找攤位暫時不列、要先確認恢復了沒；報名按鈕保留但附提醒', () => {
    const n = venueClosureNotice('temporarily_closed');
    expect(n).toMatchObject({ status: 'temporarily_closed', label: '暫停營業', hideApply: false });
    expect(n?.body).toContain('地圖與找攤位暫時不會列出');
    // 照名稱搜得到（ADR-0014 補充二十七）：不能再說搜尋不列
    expect(n?.body).not.toContain('搜尋');
    expect(n?.body).toContain('恢復營業');
    expect(n?.recruitmentNote).toContain('報名或付款前');
  });

  it('已歇業：保留作歷史參考、不能再擺攤；招商只是歷史紀錄，報名按鈕不顯示', () => {
    const n = venueClosureNotice('permanently_closed');
    expect(n).toMatchObject({ status: 'permanently_closed', label: '已歇業', hideApply: true });
    expect(n?.body).toContain('保留作歷史參考');
    expect(n?.recruitmentNote).toContain('請不要報名或付款');
  });

  it('營業中、草稿、已合併：沒有橫幅', () => {
    expect(venueClosureNotice('published')).toBeNull();
    expect(venueClosureNotice('draft')).toBeNull();
    expect(venueClosureNotice('merged')).toBeNull();
  });
});

describe('closedStatusOf：要不要標暫停營業／已歇業', () => {
  it('只有這兩種；營業中、草稿、已合併、沒有狀態（縣市與鄉鎮市區的搜尋結果）回 null', () => {
    expect(closedStatusOf('temporarily_closed')).toBe('temporarily_closed');
    expect(closedStatusOf('permanently_closed')).toBe('permanently_closed');
    for (const s of ['published', 'draft', 'merged', null, undefined] as const) expect(closedStatusOf(s)).toBeNull();
  });
});

describe('closureConfirmedLine：橫幅最後一行', () => {
  const paused = venueClosureNotice('temporarily_closed')!;
  const closed = venueClosureNotice('permanently_closed')!;

  it('用台灣日期寫「哪天確認了什麼」；日期寫法與頁面其他地方相同（2026/11/28，DESIGN.md）', () => {
    expect(closureConfirmedLine(paused, '2026-11-28T10:00:00+08:00')).toBe('2026/11/28 確認暫停營業');
    expect(closureConfirmedLine(closed, '2026-11-25T02:00:00Z')).toBe('2026/11/25 確認已歇業');
  });

  it('UTC 晚上＝台灣隔天（不用 UTC 日期）', () => {
    expect(closureConfirmedLine(paused, '2026-11-27T16:30:00Z')).toBe('2026/11/28 確認暫停營業');
    expect(closureConfirmedLine(paused, '2026-11-27T15:59:59Z')).toBe('2026/11/27 確認暫停營業');
  });

  it('沒有確認時間就不寫', () => {
    expect(closureConfirmedLine(paused, null)).toBeNull();
    expect(closureConfirmedLine(paused, '')).toBeNull();
  });
});

describe('favoriteAvailability：收藏的場地現在怎麼了', () => {
  const l = lookup(
    [A, B, C, D],
    [
      [A, 'published'],
      [B, 'temporarily_closed'],
      [C, 'permanently_closed'],
    ],
  );

  it('查到了：營業中／暫停營業／已歇業', () => {
    expect(favoriteAvailability(A, l)).toBe('open');
    expect(favoriteAvailability(B, l)).toBe('temporarily_closed');
    expect(favoriteAvailability(C, l)).toBe('permanently_closed');
  });

  it('查詢成功但讀不到（刪除、改回草稿）＝已下架', () => {
    expect(favoriteAvailability(D, l)).toBe('unlisted');
  });

  it('讀到草稿（管理員登入時）或已合併：也是已下架', () => {
    const admin = lookup(
      [A, B],
      [
        [A, 'draft'],
        [B, 'merged'],
      ],
    );
    expect(favoriteAvailability(A, admin)).toBe('unlisted');
    expect(favoriteAvailability(B, admin)).toBe('unlisted');
  });

  it('收藏的 id 是大寫：一樣對得上（不會因為大小寫不同被說成已下架）', () => {
    expect(favoriteAvailability(B.toUpperCase(), l)).toBe('temporarily_closed');
  });

  it('沒查到（查詢失敗、還沒查、不在這一批）＝unknown，絕不說成已下架', () => {
    expect(favoriteAvailability(A, undefined)).toBe('unknown');
    expect(favoriteAvailability('7b1c4a10-9999-4000-8000-000000000099', l)).toBe('unknown');
    const failed = lookup([], [], 4);
    expect(favoriteAvailability(A, failed)).toBe('unknown');
  });
});

describe('收藏卡片的標示與變灰', () => {
  it('徽章：營業中與沒查到不掛，其他掛對應的狀態', () => {
    expect(favoriteBadgeStatus('open')).toBeNull();
    expect(favoriteBadgeStatus('unknown')).toBeNull();
    expect(favoriteBadgeStatus('temporarily_closed')).toBe('temporarily_closed');
    expect(favoriteBadgeStatus('permanently_closed')).toBe('permanently_closed');
    expect(favoriteBadgeStatus('unlisted')).toBe('unlisted');
  });

  it('標示：營業中與沒查到不標，其他標狀態', () => {
    expect(favoriteAvailabilityLabel('open')).toBeNull();
    expect(favoriteAvailabilityLabel('unknown')).toBeNull();
    expect(favoriteAvailabilityLabel('temporarily_closed')).toBe('暫停營業');
    expect(favoriteAvailabilityLabel('permanently_closed')).toBe('已歇業');
    expect(favoriteAvailabilityLabel('unlisted')).toBe('已下架');
  });

  it('變灰：已歇業、已下架；暫停營業之後可能恢復，不變灰', () => {
    expect(isFavoriteDimmed('permanently_closed')).toBe(true);
    expect(isFavoriteDimmed('unlisted')).toBe(true);
    expect(isFavoriteDimmed('temporarily_closed')).toBe(false);
    expect(isFavoriteDimmed('open')).toBe(false);
    expect(isFavoriteDimmed('unknown')).toBe(false);
  });

  it('部分失敗：說出幾個沒讀到；0 個或不合理的數字不顯示', () => {
    expect(favoriteStatusFailureText(2)).toBe(
      '有 2 個收藏沒讀到最新狀態（可能是網路不穩），這幾個看不出有沒有停業、有沒有在招商。',
    );
    expect(favoriteStatusFailureText(0)).toBeNull();
    expect(favoriteStatusFailureText(-1)).toBeNull();
    expect(favoriteStatusFailureText(Number.NaN)).toBeNull();
  });
});

describe('isVenueStatus', () => {
  it('只認資料庫的五種狀態', () => {
    for (const s of ['draft', 'published', 'temporarily_closed', 'permanently_closed', 'merged']) {
      expect(isVenueStatus(s)).toBe(true);
    }
    expect(isVenueStatus('closed')).toBe(false);
    expect(isVenueStatus('')).toBe(false);
    expect(isVenueStatus(null)).toBe(false);
    expect(isVenueStatus(1)).toBe(false);
  });
});

describe('venueStatusChunks：批次查詢怎麼切', () => {
  it('去重、只留 uuid（short_id 等其他格式會讓整批 22P02）', () => {
    expect(venueStatusChunks([A, A, 'tc-e01', '', B, 'x'.repeat(36)])).toEqual([[A, B]]);
  });

  it('沒有 id 就不查', () => {
    expect(venueStatusChunks([])).toEqual([]);
    expect(venueStatusChunks(['tc-e01'])).toEqual([]);
  });

  it('每批最多 50 個；收藏上限 200 個 → 剛好 4 批', () => {
    expect(VENUE_STATUS_CHUNK).toBe(50);
    const ids = uuids(200);
    const chunks = venueStatusChunks(ids);
    expect(chunks).toHaveLength(4);
    expect(chunks.every((c) => c.length === 50)).toBe(true);
    expect(chunks.flat()).toEqual(ids);
    expect(venueStatusChunks(uuids(51)).map((c) => c.length)).toEqual([50, 1]);
  });

  it('大寫 uuid 也算，一律轉小寫（資料庫回傳小寫）；大小寫不同的同一個 id 只查一次', () => {
    expect(venueStatusChunks([A.toUpperCase(), A])).toEqual([[A]]);
  });

  it('批次大小不合理時至少 1 個一批（不會無窮迴圈）', () => {
    expect(venueStatusChunks([A, B], 0)).toEqual([[A], [B]]);
    expect(venueStatusChunks([A, B], 1.5)).toEqual([[A], [B]]);
  });
});

describe('venueStatusQueryIds：只有新增收藏才重查', () => {
  it('第一次：排序、去重、轉小寫、只留 uuid', () => {
    expect(venueStatusQueryIds([C, A, A.toUpperCase(), 'tc-e01'], null)).toEqual([A, C]);
  });

  it('移除收藏（剩下的都查過）：沿用上一組（同一個陣列，query key 不變、不重查）', () => {
    const prev = venueStatusQueryIds([A, B, C], null);
    expect(venueStatusQueryIds([A, C], prev)).toBe(prev);
    expect(venueStatusQueryIds([], prev)).toBe(prev);
  });

  it('順序不同的同一組：沿用', () => {
    const prev = venueStatusQueryIds([A, B], null);
    expect(venueStatusQueryIds([B, A], prev)).toBe(prev);
  });

  it('新增了還沒查過的：換一組（只含目前的收藏）', () => {
    const prev = venueStatusQueryIds([A, B, C], null);
    expect(venueStatusQueryIds([A, D], prev)).toEqual([A, D]);
  });

  it('新增的不是 uuid：不算新增（查不了，也不換組）', () => {
    const prev = venueStatusQueryIds([A], null);
    expect(venueStatusQueryIds([A, 'tc-e01'], prev)).toBe(prev);
  });
});
