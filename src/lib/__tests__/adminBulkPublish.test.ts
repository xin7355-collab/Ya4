/**
 * 一次發佈草稿的規則：能不能勾、50 個上限、送出內容、確認文案、回傳解析與結果清單。
 * 伺服器端的同一組情境在 supabase/tests/74_admin_publish_venues.sql（格式錯誤、上限、各自成功或失敗、照送出順序回傳）。
 */
import { describe, expect, it } from '@jest/globals';

import {
  BULK_PUBLISH_BLOCKED_ESTIMATED,
  BULK_PUBLISH_MAX,
  BULK_PUBLISH_PAGE_SIZE,
  BULK_PUBLISH_UNSURE_MESSAGE,
  BulkPublishFormatError,
  bulkPublishConfirmCopy,
  bulkPublishErrorInfo,
  bulkPublishRows,
  draftListSummary,
  parseBulkPublishResult,
  pickedCandidates,
  publishCandidates,
  publishPicks,
  publishRequest,
  selectAllPublishable,
  selectionState,
  summarizeBulkPublish,
  togglePublishPick,
  type PublishItemRequest,
} from '@/lib/adminBulkPublish';
import { ADMIN_ERROR_MESSAGES, AdminApiError } from '@/lib/adminError';
import type { AdminVenueListItem } from '@/lib/adminVenueList';

const uuid = (n: number) => `8a6e0f6c-0000-4000-8000-${String(n).padStart(12, '0')}`;

function item(n: number, patch: Partial<AdminVenueListItem> = {}): AdminVenueListItem {
  return {
    id: uuid(n),
    shortId: `TC${String(n).padStart(4, '0')}`,
    name: `測試市場${n}`,
    status: 'draft',
    districtName: '東區',
    legalBasis: 'public_market',
    needsReview: false,
    locationEstimated: false,
    updatedAt: '2026-12-05T02:00:00+00:00',
    version: n + 1,
    session: 'ok',
    fee: 'ok',
    recruitment: 'ok',
    ...patch,
  };
}

describe('publishCandidates', () => {
  it('草稿可以勾（合法性未查證也可以，ADR-0021）；已經不是草稿的不能勾，寫原因', () => {
    const [ok, unknown, published, closed] = publishCandidates([
      item(1),
      item(2, { legalBasis: 'unknown' }),
      item(3, { status: 'published' }),
      item(4, { status: 'temporarily_closed', locationEstimated: true }),
    ]);
    expect(ok?.blockedReason).toBeNull();
    // 合法性未查證也可以發佈（migration 20261212000002）：場地頁標「合法性未查證」、找攤位預設不列
    expect(unknown?.blockedReason).toBeNull();
    expect(published?.blockedReason).toContain('「已發佈」');
    expect(published?.blockedReason).toContain('重新整理');
    // 不是草稿優先說：估計位置的原因要等狀態對了才有意義
    expect(closed?.blockedReason).toContain('「暫停營業」');
  });

  it('位置是估計的、還沒確認：不能勾，說在哪裡確認（伺服器 admin_publish_venues 同樣會擋）', () => {
    const [estimated, both, outside] = publishCandidates([
      item(1, { needsReview: true, locationEstimated: true }),
      item(2, { needsReview: true, locationEstimated: true, legalBasis: 'unknown' }),
      item(3, { needsReview: true }),
    ]);
    expect(estimated?.blockedReason).toBe(BULK_PUBLISH_BLOCKED_ESTIMATED);
    expect(BULK_PUBLISH_BLOCKED_ESTIMATED).toContain('「打開」');
    expect(BULK_PUBLISH_BLOCKED_ESTIMATED).toContain('「改位置」');
    expect(BULK_PUBLISH_BLOCKED_ESTIMATED).toContain('「位置沒錯」');
    // 合法性未查證不影響：只說位置（伺服器也只擋位置）
    expect(both?.blockedReason).toBe(BULK_PUBLISH_BLOCKED_ESTIMATED);
    // 只在區界外（不是估計的）：照樣可以勾
    expect(outside?.blockedReason).toBeNull();
    // 「全選」不會選到不能勾的
    expect(selectAllPublishable(publishCandidates([item(1, { locationEstimated: true }), item(2)]), [])).toEqual([uuid(2)]);
  });

  it('上限與一頁的數量都和伺服器一樣（admin_publish_venues 50 個、admin_list_venues 一頁 50 個）', () => {
    expect(BULK_PUBLISH_MAX).toBe(50);
    expect(BULK_PUBLISH_PAGE_SIZE).toBe(50);
  });
});

describe('合法性未查證的草稿（ADR-0021：可以發佈，場地頁標「合法性未查證」、找攤位預設不列）', () => {
  it('可以勾、全選選得到、算在可以發佈的數量裡；估計的位置照樣擋', () => {
    const cands = publishCandidates([
      item(1, { legalBasis: 'unknown' }),
      item(2, { legalBasis: 'unknown', locationEstimated: true }),
      item(3),
    ]);
    expect(cands.map((c) => c.blockedReason)).toEqual([null, BULK_PUBLISH_BLOCKED_ESTIMATED, null]);
    expect(togglePublishPick(cands, [], uuid(1))).toEqual([uuid(1)]);
    expect(selectAllPublishable(cands, [])).toEqual([uuid(1), uuid(3)]);
    expect(draftListSummary(3, cands)).toBe('草稿共 3 個：可以發佈 2 個、不能發佈 1 個（原因寫在那一列）');
  });
});

describe('draftListSummary', () => {
  it('共幾個、列了幾個、幾個能發佈、幾個不行', () => {
    const cands = publishCandidates([item(1), item(2, { locationEstimated: true }), item(3)]);
    expect(draftListSummary(3, cands)).toBe('草稿共 3 個：可以發佈 2 個、不能發佈 1 個（原因寫在那一列）');
    expect(draftListSummary(80, cands)).toBe('草稿共 80 個（已列出 3 個）：可以發佈 2 個、不能發佈 1 個（原因寫在那一列）');
    expect(draftListSummary(1, publishCandidates([item(1)]))).toBe('草稿共 1 個：可以發佈 1 個');
  });
});

describe('togglePublishPick／pickedCandidates', () => {
  const cands = publishCandidates([item(1), item(2, { locationEstimated: true }), item(3), item(4)]);

  it('勾、取消；不能發佈的、清單上沒有的勾不進去', () => {
    expect(togglePublishPick(cands, [], uuid(1))).toEqual([uuid(1)]);
    expect(togglePublishPick(cands, [uuid(1)], uuid(1))).toEqual([]);
    const sel = [uuid(3)];
    expect(togglePublishPick(cands, sel, uuid(2))).toBe(sel);
    expect(togglePublishPick(cands, sel, uuid(99))).toBe(sel);
  });

  it('勾滿上限就不能再勾，但可以取消；清單上已經沒有的不佔名額', () => {
    const full = [uuid(1), uuid(3)];
    expect(togglePublishPick(cands, full, uuid(4), 2)).toBe(full);
    expect(togglePublishPick(cands, full, uuid(3), 2)).toEqual([uuid(1)]);
    // uuid(9) 重新整理後不在清單上了（發佈了或被刪了）：不算進已勾的數量
    expect(togglePublishPick(cands, [uuid(9), uuid(1)], uuid(4), 2)).toEqual([uuid(9), uuid(1), uuid(4)]);
    expect(pickedCandidates(cands, [uuid(9), uuid(4), uuid(1), uuid(2)]).map((c) => c.item.id)).toEqual([
      uuid(1),
      uuid(4),
    ]);
  });
});

describe('selectAllPublishable／selectionState', () => {
  it('全選：照清單順序、跳過不能發佈的', () => {
    const cands = publishCandidates([item(1), item(2, { locationEstimated: true }), item(3)]);
    expect(selectAllPublishable(cands, [])).toEqual([uuid(1), uuid(3)]);
    expect(selectionState(cands, [])).toEqual({
      publishable: 2,
      picked: 0,
      full: false,
      atMax: false,
      toggleAllLabel: '全選可以發佈的（2 個）',
    });
    expect(selectionState(cands, [uuid(1), uuid(3)])).toMatchObject({ picked: 2, full: true, toggleAllLabel: '全部取消勾選' });
  });

  it('超過上限：已經勾的留著，其他照清單順序補到上限', () => {
    const cands = publishCandidates([item(1), item(2), item(3), item(4), item(5)]);
    expect(selectAllPublishable(cands, [], 3)).toEqual([uuid(1), uuid(2), uuid(3)]);
    // 先勾了第 5 個：留著它，再補前面的兩個；回傳照清單順序
    expect(selectAllPublishable(cands, [uuid(5)], 3)).toEqual([uuid(1), uuid(2), uuid(5)]);
    expect(selectionState(cands, [], 3).toggleAllLabel).toBe('勾選前 3 個可以發佈的');
    // 剛好等於上限：全部都勾得到，照實說幾個
    expect(selectionState(cands, [], 5).toggleAllLabel).toBe('全選可以發佈的（5 個）');
    expect(selectionState(cands, [uuid(1), uuid(2), uuid(5)], 3)).toMatchObject({
      publishable: 5,
      picked: 3,
      full: true,
      atMax: true,
    });
  });

  it('預設上限 50：60 個草稿全選只勾前 50 個', () => {
    const cands = publishCandidates(Array.from({ length: 60 }, (_, i) => item(i + 1)));
    const all = selectAllPublishable(cands, []);
    expect(all).toHaveLength(50);
    expect(all[49]).toBe(uuid(50));
    expect(selectionState(cands, all)).toMatchObject({ picked: 50, full: true, atMax: true });
    expect(togglePublishPick(cands, all, uuid(51))).toBe(all);
  });

  it('沒有可以發佈的：不算勾滿（全選按鈕不會變成「全部取消」）', () => {
    const cands = publishCandidates([item(1, { locationEstimated: true })]);
    expect(selectionState(cands, [])).toMatchObject({ publishable: 0, full: false, toggleAllLabel: '全選可以發佈的（0 個）' });
    expect(selectAllPublishable(cands, [])).toEqual([]);
  });
});

describe('publishPicks／publishRequest／bulkPublishConfirmCopy', () => {
  const cands = publishCandidates([
    item(1, { fee: 'missing' }),
    item(2, { session: 'stale', fee: 'stale', recruitment: 'stale' }),
    item(3, { needsReview: true, recruitment: 'missing' }),
    item(4, { locationEstimated: true }),
  ]);

  it('照清單順序帶上清單讀到的版本號；只缺「要更新」不算沒有資料', () => {
    const picks = publishPicks(cands, [uuid(3), uuid(4), uuid(1), uuid(2)]);
    expect(picks.map((p) => [p.id, p.version, p.missingFacts, p.needsReview])).toEqual([
      [uuid(1), 2, true, false],
      [uuid(2), 3, false, false],
      [uuid(3), 4, true, true],
    ]);
    expect(publishRequest(picks)).toEqual([
      { id: uuid(1), version: 2 },
      { id: uuid(2), version: 3 },
      { id: uuid(3), version: 4 },
    ]);
  });

  it('確認對話框：幾個、會公開、缺資料與位置要確認的數量、發佈錯了怎麼辦', () => {
    const copy = bulkPublishConfirmCopy(publishPicks(cands, [uuid(1), uuid(2), uuid(3)]));
    expect(copy.title).toBe('發佈 3 個場地？');
    expect(copy.confirmLabel).toBe('發佈');
    expect(copy.message.split('\n')).toEqual([
      '發佈後所有人都看得到這 3 個場地：地圖、搜尋與場地頁都會出現。',
      '其中 2 個還沒有營業時段、攤位費或招商資料（清單上有標出）。',
      '其中 1 個的位置還要確認（在行政區界外）。',
      '發佈錯了，要一個一個到場地管理頁按「改回草稿」。',
    ]);
    // 都齊的時候不多說
    expect(bulkPublishConfirmCopy(publishPicks(cands, [uuid(2)])).message.split('\n')).toHaveLength(2);
  });
});

const SENT: PublishItemRequest[] = [
  { id: uuid(1), version: 2 },
  { id: uuid(2), version: 3 },
  { id: uuid(3), version: 4 },
];
const OK1 = { id: uuid(1), short_id: 'TC0001', name: '測試市場1', version: 3, status: 'published', ok: true };
const FAIL2 = {
  id: uuid(2),
  ok: false,
  code: 'PT409',
  message: '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改',
};
const GONE3 = { id: uuid(3), ok: false, code: 'PT404', message: '找不到這個場地（可能已經刪除或合併）' };
const RAW = { published: 1, failed: 2, results: [OK1, FAIL2, GONE3] };

describe('parseBulkPublishResult', () => {
  it('各自成功或失敗，照送出的順序', () => {
    expect(parseBulkPublishResult(RAW, SENT)).toEqual({
      published: 1,
      failed: 2,
      results: [
        { id: uuid(1), ok: true, shortId: 'TC0001', name: '測試市場1', version: 3 },
        { id: uuid(2), ok: false, code: 'PT409', message: FAIL2.message },
        { id: uuid(3), ok: false, code: 'PT404', message: GONE3.message },
      ],
    });
    // 代碼還沒產生的舊場地（short_id 是 null）、伺服器回大寫的 id 都看得懂
    const upper = { ...OK1, id: uuid(1).toUpperCase(), short_id: null };
    expect(parseBulkPublishResult({ ...RAW, results: [upper, FAIL2, GONE3] }, SENT).results[0]).toEqual({
      id: uuid(1),
      ok: true,
      shortId: null,
      name: '測試市場1',
      version: 3,
    });
  });

  it.each([
    ['不是物件', null],
    ['陣列', []],
    ['published 不是數字', { ...RAW, published: '1' }],
    ['failed 是負的', { ...RAW, failed: -1 }],
    ['results 不是陣列', { ...RAW, results: {} }],
    ['數量和送出的不一樣', { ...RAW, results: [OK1, FAIL2] }],
    ['少了一個（總數也跟著少）', { published: 1, failed: 1, results: [OK1, FAIL2] }],
    ['多了一個', { published: 2, failed: 2, results: [OK1, FAIL2, GONE3, { ...OK1, id: uuid(4) }] }],
    ['順序對不上（甲的結果不能寫在乙的名字下面）', { ...RAW, results: [FAIL2, OK1, GONE3] }],
    ['成功／失敗的總數對不上', { ...RAW, published: 2, failed: 1 }],
    ['失敗的總數對不上', { ...RAW, failed: 5 }],
    ['沒有 ok', { ...RAW, results: [{ ...OK1, ok: undefined }, FAIL2, GONE3] }],
    ['ok 是字串', { ...RAW, results: [{ ...OK1, ok: 'true' }, FAIL2, GONE3] }],
    ['成功但狀態不是已發佈', { ...RAW, results: [{ ...OK1, status: 'draft' }, FAIL2, GONE3] }],
    ['成功但沒有名稱', { ...RAW, results: [{ ...OK1, name: '' }, FAIL2, GONE3] }],
    ['成功但版本號是 0', { ...RAW, results: [{ ...OK1, version: 0 }, FAIL2, GONE3] }],
    ['成功但代碼是數字', { ...RAW, results: [{ ...OK1, short_id: 1 }, FAIL2, GONE3] }],
    ['失敗但錯誤碼不是 PT4xx', { ...RAW, results: [OK1, { ...FAIL2, code: '23505' }, GONE3] }],
    // 伺服器只把 PT400／404／409 寫進結果；其他錯誤整批不發佈，不會出現在這裡
    ['失敗但錯誤碼是 PT5xx', { ...RAW, results: [OK1, { ...FAIL2, code: 'PT503' }, GONE3] }],
    ['失敗但沒有原因', { ...RAW, results: [OK1, { ...FAIL2, message: '' }, GONE3] }],
    ['id 不是 UUID', { ...RAW, results: [{ ...OK1, id: 'x' }, FAIL2, GONE3] }],
  ])('%s → BulkPublishFormatError（不猜哪幾個成功了）', (_label, raw) => {
    expect(() => parseBulkPublishResult(raw, SENT)).toThrow(BulkPublishFormatError);
  });
});

describe('summarizeBulkPublish／bulkPublishRows', () => {
  it('標題：全部成功、部分成功、全部失敗', () => {
    expect(summarizeBulkPublish({ published: 45, failed: 0 })).toEqual({
      title: '已發佈 45 個場地',
      message: '所有人都看得到了：地圖、搜尋與場地頁都會出現。',
      allPublished: true,
    });
    const some = summarizeBulkPublish({ published: 43, failed: 2 });
    expect(some.title).toBe('發佈了 43 個，2 個沒有發佈');
    expect(some.message).toContain('發佈了的所有人都看得到了');
    expect(some.allPublished).toBe(false);
    const none = summarizeBulkPublish({ published: 0, failed: 3 });
    expect(none.title).toBe('3 個場地都沒有發佈');
    expect(none.message).not.toContain('發佈了的');
  });

  it('沒發佈的在前；失敗的名稱用送出時記下的；找不到的不給「打開」', () => {
    const picks = publishPicks(publishCandidates([item(1), item(2), item(3)]), [uuid(1), uuid(2), uuid(3)]);
    const rows = bulkPublishRows(parseBulkPublishResult(RAW, SENT), picks);
    expect(rows.map((r) => [r.name, r.shortId, r.ok, r.canOpen])).toEqual([
      ['測試市場2', 'TC0002', false, true],
      ['測試市場3', 'TC0003', false, false],
      ['測試市場1', 'TC0001', true, false],
    ]);
    expect(rows[0]?.text).toBe(FAIL2.message);
    expect(rows[2]?.text).toBe('已發佈');
    // 對不到送出時的紀錄（不該發生）：成功的用伺服器的名稱與代碼，失敗的寫「名稱不明」
    const orphan = bulkPublishRows(parseBulkPublishResult(RAW, SENT), []);
    expect(orphan.map((r) => [r.name, r.shortId])).toEqual([
      ['（名稱不明）', ''],
      ['（名稱不明）', ''],
      ['測試市場1', 'TC0001'],
    ]);
  });
});

describe('bulkPublishErrorInfo', () => {
  it('看不懂回傳＝可能已經發佈了：說不確定、叫他重新整理，不說成伺服器壞掉', () => {
    expect(bulkPublishErrorInfo(new BulkPublishFormatError())).toEqual({ message: BULK_PUBLISH_UNSURE_MESSAGE, signOut: false });
    expect(BULK_PUBLISH_UNSURE_MESSAGE).toContain('不確定');
    expect(BULK_PUBLISH_UNSURE_MESSAGE).toContain('下拉重新整理');
  });

  it('其他錯誤照管理模式的規則（網路→不確定有沒有發佈；PT400→伺服器的中文）', () => {
    expect(bulkPublishErrorInfo(new AdminApiError('一次發佈失敗', 0, null, null))).toEqual({
      message: ADMIN_ERROR_MESSAGES.networkPublishVenues,
      signOut: false,
    });
    const tooMany = '一次最多發佈 50 個場地（這次選了 51 個）';
    expect(bulkPublishErrorInfo(new AdminApiError('一次發佈失敗', 400, 'PT400', tooMany)).message).toBe(tooMany);
  });
});
