import { describe, expect, it } from '@jest/globals';

import {
  TAKEDOWN_REASON_MAX,
  TakedownResultFormatError,
  deletedVenueDone,
  emptyTakedownForm,
  operatingStatusDone,
  parseDeletedVenue,
  parseOperatingStatusResult,
  takedownChoices,
  takedownConfirmCopy,
  takedownEffects,
  takedownEntryLabel,
  takedownScreenTitle,
  takedownSubmitLabel,
  validateTakedown,
  venueVisibility,
  type TakedownAction,
  type TakedownForm,
  type TakedownSubmit,
} from '@/lib/adminTakedown';
import type { VenueStatus } from '@/types/domain';

// 用 fromCodePoint 寫：原始碼裡不放看不見的字元（隱形字元檢查會擋）
const FULL_WIDTH_SPACE = String.fromCodePoint(0x3000);
/** 擴充區漢字：一個字元、兩個 UTF-16 單位（字數要用 Unicode 字元算，和伺服器 char_length 一樣） */
const ASTRAL = String.fromCodePoint(0x20000);

const VID = '5f0c7a8e-2b1d-4c3e-9a6f-1e2d3c4b5a69';
const STATUSES: readonly VenueStatus[] = ['draft', 'published', 'temporarily_closed', 'permanently_closed', 'merged'];

const venue = (status: VenueStatus = 'published') => ({ id: VID, version: 7, status });
const form = (patch: Partial<TakedownForm> = {}): TakedownForm => ({ ...emptyTakedownForm(), ...patch });
const values = (status: VenueStatus) => takedownChoices({ status }).options.map((o) => o.value);
const errorsOf = (r: ReturnType<typeof validateTakedown>) => (r.ok ? {} : r.errors);
const submitOf = (r: ReturnType<typeof validateTakedown>): TakedownSubmit => {
  if (!r.ok) throw new Error(`預期通過檢查，實際：${JSON.stringify(r.errors)}`);
  return r.submit;
};

describe('takedownChoices（每種狀態能做什麼；與伺服器的條件相同）', () => {
  it('營業中：暫停營業、已歇業、刪除', () => {
    expect(takedownChoices({ status: 'published' })).toEqual({
      options: [
        expect.objectContaining({ value: 'pause', label: '暫停營業' }),
        expect.objectContaining({ value: 'close', label: '已歇業' }),
        expect.objectContaining({ value: 'delete', label: '刪除（建錯了）' }),
      ],
      note: null,
    });
  });

  it('暫停營業：恢復營業、已歇業、刪除（不再列「暫停營業」）', () => {
    expect(values('temporarily_closed')).toEqual(['reopen', 'close', 'delete']);
    expect(takedownChoices({ status: 'temporarily_closed' }).note).toBeNull();
  });

  it('已歇業：恢復營業、暫停營業、刪除（以為歇業其實只是暫停，也改得回來）', () => {
    expect(values('permanently_closed')).toEqual(['reopen', 'pause', 'delete']);
  });

  it('合法性未查證也可以恢復營業（ADR-0021：未查證的場地可以公開，場地頁標「合法性未查證」）', () => {
    // 管理頁傳進來的是整個場地（有合法性欄位）：合法性不影響能做什麼，和查證過的一樣
    const paused = { ...venue('temporarily_closed'), legalBasis: 'unknown' as const };
    const ended = { ...venue('permanently_closed'), legalBasis: 'unknown' as const };
    const publishedUnknown = { ...venue('published'), legalBasis: 'unknown' as const };
    expect(takedownChoices(paused)).toEqual(takedownChoices(venue('temporarily_closed')));
    expect(takedownChoices(paused).options.map((o) => o.value)).toEqual(['reopen', 'close', 'delete']);
    expect(takedownChoices(paused).note).toBeNull();
    expect(takedownChoices(ended).options.map((o) => o.value)).toEqual(['reopen', 'pause', 'delete']);
    expect(takedownChoices(publishedUnknown).options.map((o) => o.value)).toEqual(['pause', 'close', 'delete']);
    // 送出的請求和查證過的場地一樣（伺服器 20261212000002 起也不擋）
    expect(submitOf(validateTakedown(paused, form({ action: 'reopen', method: 'phone' })))).toEqual({
      kind: 'status',
      request: { venueId: VID, version: 7, status: 'published', method: 'phone', evidenceUrl: null },
    });
  });

  it('草稿：只能刪除（改成暫停營業會變成公開，等於繞過發佈的檢查）', () => {
    const draft = takedownChoices({ status: 'draft' });
    expect(draft.options.map((o) => o.value)).toEqual(['delete']);
    expect(draft.note).toBe('草稿還沒公開，不用暫停營業或歇業；要公開請回場地管理頁按「發佈這個場地」。');
  });

  it('已合併：什麼都不能做', () => {
    expect(takedownChoices({ status: 'merged' })).toEqual({
      options: [],
      note: '這個場地已經合併到別的場地，不能下架或刪除（要處理請找 Claude）。',
    });
  });

  it('每個選項都有說明；不會出現「改成現在的狀態」', () => {
    const same: Partial<Record<VenueStatus, TakedownAction>> = {
      published: 'reopen',
      temporarily_closed: 'pause',
      permanently_closed: 'close',
    };
    for (const status of STATUSES) {
      for (const o of takedownChoices({ status }).options) {
        expect(o.label.length).toBeGreaterThan(0);
        expect(o.hint.length).toBeGreaterThan(0);
        expect(o.value).not.toBe(same[status]);
      }
    }
  });
});

describe('takedownEntryLabel（場地管理頁的入口按鈕）', () => {
  it('依狀態換說法；已合併沒有入口', () => {
    expect(takedownEntryLabel('published')).toBe('下架（暫停營業、歇業或刪除）');
    expect(takedownEntryLabel('temporarily_closed')).toBe('恢復營業、改成歇業或刪除');
    expect(takedownEntryLabel('permanently_closed')).toBe('恢復營業、改成暫停或刪除');
    expect(takedownEntryLabel('draft')).toBe('刪除（建錯了）');
    expect(takedownEntryLabel('merged')).toBeNull();
  });

  it('公開狀態卡片的說明：暫停與歇業是「地圖與找攤位不列、搜尋名稱與收藏找得到」，不是所有人或只有管理員', () => {
    expect(venueVisibility('published')).toEqual({ kind: 'listed', text: '所有人都看得到這個場地。' });
    expect(venueVisibility('temporarily_closed').kind).toBe('paused');
    expect(venueVisibility('temporarily_closed').text).toBe(
      '暫停營業中：地圖與找攤位不會列出；搜尋名稱、收藏或舊連結找得到，會看到「暫停營業」。',
    );
    expect(venueVisibility('permanently_closed').kind).toBe('closed');
    expect(venueVisibility('permanently_closed').text).toBe(
      '已歇業：地圖與找攤位不會列出；搜尋名稱、收藏或舊連結找得到，會看到「已歇業」，資料保留作歷史參考。',
    );
    expect(venueVisibility('draft')).toEqual({ kind: 'hidden', text: '這是草稿，只有管理員看得到。' });
    // 已合併不能說成「這是草稿」
    expect(venueVisibility('merged').kind).toBe('hidden');
    expect(venueVisibility('merged').text).toContain('合併');
  });

  it('畫面標題講實際能做的事', () => {
    expect(takedownScreenTitle('published')).toBe('下架');
    expect(takedownScreenTitle('temporarily_closed')).toBe('營業狀態');
    expect(takedownScreenTitle('permanently_closed')).toBe('營業狀態');
    expect(takedownScreenTitle('draft')).toBe('刪除場地');
    expect(takedownScreenTitle('merged')).toBe('下架');
  });

  it('有入口的狀態一定至少有一個選項（按進去不會是空的）', () => {
    for (const status of STATUSES) {
      const hasOptions = takedownChoices({ status }).options.length > 0;
      expect(takedownEntryLabel(status) !== null).toBe(hasOptions);
    }
  });
});

describe('validateTakedown：要做什麼', () => {
  it('還沒選：擋下', () => {
    expect(errorsOf(validateTakedown(venue(), form()))).toEqual({ action: '請先選要做什麼。' });
  });

  it('這個狀態不能做的（例如畫面打開後狀態被改了）：擋下，不送伺服器一定會擋的組合', () => {
    const blocked: [VenueStatus, TakedownAction][] = [
      ['published', 'reopen'],
      ['temporarily_closed', 'pause'],
      ['permanently_closed', 'close'],
      ['draft', 'pause'],
      ['draft', 'reopen'],
      ['merged', 'delete'],
    ];
    for (const [status, action] of blocked) {
      const r = validateTakedown(venue(status), form({ action, method: 'phone', reason: '重複建立' }));
      expect(errorsOf(r)).toEqual({ action: '這個場地現在不能這樣改：請回場地管理頁重新整理後再試。' });
    }
  });
});

describe('validateTakedown：暫停營業、已歇業、恢復營業要選怎麼確認的', () => {
  it('沒選確認方式：擋下', () => {
    expect(errorsOf(validateTakedown(venue(), form({ action: 'pause' })))).toEqual({
      method: '請選這筆資料是怎麼確認的。',
    });
  });

  it('官方公告沒附網址、網址不安全：擋下（與新增、修改共用 checkConfirmMethod）', () => {
    expect(errorsOf(validateTakedown(venue(), form({ action: 'close', method: 'official_notice' })))).toEqual({
      evidenceUrl: '選「官方公告」時要附上公告網址。',
    });
    const http = validateTakedown(venue(), form({ action: 'close', method: 'official_notice', evidenceUrl: 'http://a.tw/x' }));
    expect(Object.keys(errorsOf(http))).toEqual(['evidenceUrl']);
  });

  it('三種動作對應到伺服器的營業狀態；版本號是打開畫面時的', () => {
    const cases: [VenueStatus, TakedownAction, string][] = [
      ['published', 'pause', 'temporarily_closed'],
      ['published', 'close', 'permanently_closed'],
      ['temporarily_closed', 'reopen', 'published'],
      ['temporarily_closed', 'close', 'permanently_closed'],
      ['permanently_closed', 'reopen', 'published'],
      ['permanently_closed', 'pause', 'temporarily_closed'],
    ];
    for (const [status, action, expected] of cases) {
      expect(submitOf(validateTakedown(venue(status), form({ action, method: 'onsite' })))).toEqual({
        kind: 'status',
        request: { venueId: VID, version: 7, status: expected, method: 'onsite', evidenceUrl: null },
      });
    }
  });

  it('電話、現場不送網址（切換確認方式後藏起來的欄位不會被偷偷送出）；官方公告送去頭尾空白後的網址', () => {
    const phone = submitOf(
      validateTakedown(venue(), form({ action: 'pause', method: 'phone', evidenceUrl: 'https://a.tw/old' })),
    );
    expect(phone).toMatchObject({ request: { method: 'phone', evidenceUrl: null } });
    const notice = submitOf(
      validateTakedown(
        venue(),
        form({ action: 'pause', method: 'official_notice', evidenceUrl: '  https://www.taichung.gov.tw/notice ' }),
      ),
    );
    expect(notice).toMatchObject({
      request: { method: 'official_notice', evidenceUrl: 'https://www.taichung.gov.tw/notice' },
    });
  });

  it('刪除原因有打字也不影響狀態變更（只送需要的欄位）', () => {
    const s = submitOf(validateTakedown(venue(), form({ action: 'close', method: 'phone', reason: '亂打的' })));
    expect(s.kind).toBe('status');
    expect(s.request).not.toHaveProperty('reason');
  });
});

describe('validateTakedown：刪除（建錯了）要寫原因', () => {
  it('沒寫、只有空白或全形空白：擋下', () => {
    for (const reason of ['', '   ', `${FULL_WIDTH_SPACE}${FULL_WIDTH_SPACE}`, '\n\t']) {
      expect(errorsOf(validateTakedown(venue(), form({ action: 'delete', reason })))).toEqual({
        reason: '請寫刪除原因（例：重複建立、資料建錯）。',
      });
    }
  });

  it('不用選確認方式：刪除是更正自己的資料，不是現場的事實', () => {
    expect(submitOf(validateTakedown(venue(), form({ action: 'delete', reason: '重複建立' })))).toEqual({
      kind: 'delete',
      request: { venueId: VID, version: 7, reason: '重複建立' },
    });
  });

  it('送出去頭尾空白後的原因（含全形空白）', () => {
    const s = submitOf(
      validateTakedown(venue(), form({ action: 'delete', reason: `${FULL_WIDTH_SPACE} 和東區市場重複 \n` })),
    );
    expect(s).toMatchObject({ kind: 'delete', request: { reason: '和東區市場重複' } });
  });

  it(`剛好 ${TAKEDOWN_REASON_MAX} 字可以、多一字擋下；字數用 Unicode 字元算`, () => {
    const ok = ASTRAL.repeat(TAKEDOWN_REASON_MAX);
    expect(ok.length).toBe(TAKEDOWN_REASON_MAX * 2);
    expect(validateTakedown(venue(), form({ action: 'delete', reason: ok })).ok).toBe(true);
    expect(errorsOf(validateTakedown(venue(), form({ action: 'delete', reason: `${ok}字` })))).toEqual({
      reason: '刪除原因最多 200 字（現在 201 字）。',
    });
    // 頭尾空白不算字數
    expect(validateTakedown(venue(), form({ action: 'delete', reason: `  ${ok}  ` })).ok).toBe(true);
  });

  it('草稿、暫停營業、已歇業都可以刪', () => {
    for (const status of ['draft', 'temporarily_closed', 'permanently_closed'] as const) {
      expect(validateTakedown(venue(status), form({ action: 'delete', reason: '建錯了' })).ok).toBe(true);
    }
  });
});

describe('takedownConfirmCopy（二次確認）', () => {
  const status = (s: 'published' | 'temporarily_closed' | 'permanently_closed'): TakedownSubmit => ({
    kind: 'status',
    request: { venueId: VID, version: 7, status: s, method: 'phone', evidenceUrl: null },
  });

  it('暫停營業、已歇業：紅字按鈕，說明從哪裡消失、搜尋還找得到', () => {
    expect(takedownConfirmCopy(status('temporarily_closed'), '東區市場')).toEqual({
      title: '暫停營業？',
      message: '「東區市場」會從地圖與找攤位消失；搜尋還找得到，標示「暫停營業」。之後可以在這裡恢復營業。',
      confirmLabel: '暫停營業',
      destructive: true,
    });
    const closed = takedownConfirmCopy(status('permanently_closed'), '東區市場');
    expect(closed).toMatchObject({ title: '改成已歇業？', confirmLabel: '改成已歇業', destructive: true });
    expect(closed.message).toBe(
      '「東區市場」會從地圖與找攤位消失；搜尋還找得到，標示「已歇業」，招商不能再按報名。資料保留作歷史參考。',
    );
  });

  it('恢復營業：不是紅字按鈕', () => {
    expect(takedownConfirmCopy(status('published'), '東區市場')).toEqual({
      title: '恢復營業？',
      message: '「東區市場」會重新出現在地圖與找攤位。',
      confirmLabel: '恢復營業',
      destructive: false,
    });
  });

  it('刪除：紅字按鈕、說不能復原，並把原因再念一次', () => {
    const copy = takedownConfirmCopy(
      { kind: 'delete', request: { venueId: VID, version: 7, reason: '和東區市場重複' } },
      '東區市場（重複）',
    );
    expect(copy).toMatchObject({ title: '刪除這個場地？', confirmLabel: '刪除', destructive: true });
    expect(copy.message).toContain('「東區市場（重複）」會從 App 消失');
    expect(copy.message).toContain('不能復原');
    expect(copy.message.endsWith('原因：和東區市場重複')).toBe(true);
  });
});

describe('takedownSubmitLabel／takedownEffects', () => {
  it('送出按鈕寫出要做的事', () => {
    expect(takedownSubmitLabel('pause')).toBe('暫停營業');
    expect(takedownSubmitLabel('close')).toBe('改成已歇業');
    expect(takedownSubmitLabel('reopen')).toBe('恢復營業');
    expect(takedownSubmitLabel('delete')).toBe('刪除這個場地');
  });

  it('每個動作都說清楚會發生什麼（地圖、場地頁、子資料）', () => {
    for (const action of ['pause', 'close', 'reopen', 'delete'] as const) {
      expect(takedownEffects(action)).toHaveLength(3);
    }
    expect(takedownEffects('pause').join('')).toContain('「暫停營業」');
    expect(takedownEffects('close').join('')).toContain('「前往報名頁面」');
    // 照名稱還搜得到（ADR-0014 補充二十七）：不能說搜尋也不列
    for (const action of ['pause', 'close'] as const) {
      expect(takedownEffects(action)[0]).not.toContain('搜尋');
      expect(takedownEffects(action)[1]).toContain('搜尋名稱、收藏或舊連結還找得到');
    }
    expect(takedownEffects('reopen')[0]).toContain('重新出現在地圖');
    expect(takedownEffects('delete').join('')).toContain('「已下架」');
    expect(takedownEffects('delete').join('')).toContain('不能復原');
  });
});

const STATUS_RAW = {
  id: VID,
  short_id: 'tc-a01',
  name: '東區市場',
  version: 8,
  previous_status: 'published',
  status: 'temporarily_closed',
  source_id: 'a1b2c3d4-0000-4000-8000-000000000001',
  verification_level: 'staff_verified',
  verified_at: '2026-12-03T10:00:00+08:00',
};

describe('parseOperatingStatusResult', () => {
  it('解析伺服器回傳', () => {
    expect(parseOperatingStatusResult(STATUS_RAW)).toEqual({
      id: VID,
      shortId: 'tc-a01',
      name: '東區市場',
      version: 8,
      previousStatus: 'published',
      status: 'temporarily_closed',
      verificationLevel: 'staff_verified',
      verifiedAt: '2026-12-03T10:00:00+08:00',
    });
    expect(parseOperatingStatusResult({ ...STATUS_RAW, short_id: null }).shortId).toBeNull();
  });

  it('格式不對就丟錯（不讓成功畫面顯示猜的內容）', () => {
    const bad: Record<string, unknown>[] = [
      { ...STATUS_RAW, id: 'not-a-uuid' },
      { ...STATUS_RAW, short_id: 5 },
      { ...STATUS_RAW, name: '' },
      { ...STATUS_RAW, version: 0 },
      { ...STATUS_RAW, version: 1.5 },
      { ...STATUS_RAW, previous_status: 'draft' },
      { ...STATUS_RAW, status: 'merged' },
      { ...STATUS_RAW, status: 'draft' },
      { ...STATUS_RAW, verification_level: 'guess' },
      { ...STATUS_RAW, verified_at: null },
      { ...STATUS_RAW, verified_at: '' },
    ];
    for (const raw of bad) expect(() => parseOperatingStatusResult(raw)).toThrow(TakedownResultFormatError);
    const { verified_at: _drop, ...missing } = STATUS_RAW;
    expect(() => parseOperatingStatusResult(missing)).toThrow(TakedownResultFormatError);
    expect(() => parseOperatingStatusResult(null)).toThrow(TakedownResultFormatError);
    expect(() => parseOperatingStatusResult('ok')).toThrow(TakedownResultFormatError);
  });
});

const DELETE_RAW = {
  id: VID,
  short_id: 'tc-a02',
  name: '東區市場（重複）',
  previous_status: 'draft',
  deleted_at: '2026-12-03T10:00:00+08:00',
  deleted_reason: '和東區市場重複',
};

describe('parseDeletedVenue', () => {
  it('解析伺服器回傳；草稿、暫停營業、已歇業、營業中都可能是刪除前的狀態', () => {
    expect(parseDeletedVenue(DELETE_RAW)).toEqual({
      id: VID,
      shortId: 'tc-a02',
      name: '東區市場（重複）',
      previousStatus: 'draft',
      deletedAt: '2026-12-03T10:00:00+08:00',
      deletedReason: '和東區市場重複',
    });
    for (const s of ['published', 'temporarily_closed', 'permanently_closed']) {
      expect(parseDeletedVenue({ ...DELETE_RAW, previous_status: s }).previousStatus).toBe(s);
    }
  });

  it('格式不對就丟錯', () => {
    const bad: Record<string, unknown>[] = [
      { ...DELETE_RAW, id: 7 },
      { ...DELETE_RAW, name: null },
      { ...DELETE_RAW, previous_status: 'merged' },
      { ...DELETE_RAW, deleted_at: null },
      { ...DELETE_RAW, deleted_reason: '' },
      { ...DELETE_RAW, short_id: undefined },
    ];
    for (const raw of bad) expect(() => parseDeletedVenue(raw)).toThrow(TakedownResultFormatError);
    expect(() => parseDeletedVenue(undefined)).toThrow(TakedownResultFormatError);
  });
});

describe('成功畫面（operatingStatusDone／deletedVenueDone）', () => {
  /** 按下去那一刻（畫面在 onSuccess 裡傳 new Date()）；查證後修改的確認時間就是現在，不寫幾天前 */
  const AT = new Date('2026-12-04T12:00:00+08:00');

  it('暫停營業：標題、場地與代碼、會發生什麼、可信度與確認時間', () => {
    const done = operatingStatusDone(parseOperatingStatusResult(STATUS_RAW), AT);
    expect(done.title).toBe('已暫停營業');
    expect(done.deleted).toBe(false);
    expect(done.venueId).toBe(VID);
    expect(done.venueLine).toBe('場地：東區市場（代碼 tc-a01）');
    expect(done.lines.slice(0, 3)).toEqual([...takedownEffects('pause')]);
    expect(done.lines[3]).toBe('可信度：近期確認・確認時間是現在');
    expect(done.lines).toHaveLength(4);
  });

  it('恢復營業、已歇業的標題；官方公告的可信度是官方確認', () => {
    const reopened = operatingStatusDone(
      parseOperatingStatusResult({ ...STATUS_RAW, previous_status: 'permanently_closed', status: 'published' }),
      AT,
    );
    expect(reopened.title).toBe('已恢復營業');
    expect(reopened.lines).toContain(takedownEffects('reopen')[0]);
    const closed = operatingStatusDone(
      parseOperatingStatusResult({ ...STATUS_RAW, status: 'permanently_closed', verification_level: 'official_confirmed' }),
      AT,
    );
    expect(closed.title).toBe('已改成已歇業');
    expect(closed.lines[closed.lines.length - 1]).toBe('可信度：官方確認・確認時間是現在');
  });

  it('刪除：回場地清單、列出原因；沒有代碼就不寫', () => {
    const done = deletedVenueDone(parseDeletedVenue({ ...DELETE_RAW, short_id: null }));
    expect(done).toMatchObject({ venueId: VID, title: '已刪除', deleted: true });
    expect(done.venueLine).toBe('場地：東區市場（重複）');
    expect(done.lines[0]).toBe('原因：和東區市場重複');
    expect(done.lines.slice(1)).toEqual([...takedownEffects('delete')]);
  });
});
