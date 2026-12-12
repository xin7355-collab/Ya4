import { describe, expect, it, jest } from '@jest/globals';

import { ADMIN_ERROR_MESSAGES, AdminApiError, adminErrorInfo, isOwnClientErrorCode } from '@/lib/adminError';
import { RATE_LIMIT_MESSAGE } from '@/lib/apiError';

const pg = (status: number | null, code: string | null, serverMessage: string | null = null) =>
  new AdminApiError('新增場地失敗', status, code, serverMessage);

// 網路錯誤的說明引用伺服器訊息與按鈕的字：直接讀原始檔比對（改了一邊沒改另一邊會失敗）。
// 刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs');
const readRepo = (rel: string) => readFileSync([__dirname, '..', '..', '..', rel].join('/'), 'utf8');

describe('adminErrorInfo', () => {
  it('我們自己的 PT400／PT409／PT404：直接顯示伺服器的中文說明', () => {
    expect(adminErrorInfo(pg(400, 'PT400', '座標不在臺灣範圍內，請重新選擇位置'), 'create')).toEqual({
      message: '座標不在臺灣範圍內，請重新選擇位置',
      signOut: false,
    });
    expect(adminErrorInfo(pg(409, 'PT409', '同一區已經有同名的場地「臺中測試市場」'), 'create').message).toBe(
      '同一區已經有同名的場地「臺中測試市場」',
    );
    expect(adminErrorInfo(pg(404, 'PT404', '找不到縣市代碼：X'), 'load').message).toBe('找不到縣市代碼：X');
  });

  it('權限錯誤（PT403、42501、JWT 過期、HTTP 401）→ 沒有管理權限並要求重新登入', () => {
    for (const e of [pg(403, 'PT403', '需要管理員權限'), pg(403, '42501'), pg(401, 'PGRST301'), pg(401, null)]) {
      expect(adminErrorInfo(e, 'load')).toEqual({ message: ADMIN_ERROR_MESSAGES.forbidden, signOut: true });
    }
  });

  it('找不到 RPC（雲端資料庫還沒部署）→ 說要部署，不讓人以為是自己操作錯', () => {
    expect(adminErrorInfo(pg(404, 'PGRST202'), 'create')).toEqual({
      message: ADMIN_ERROR_MESSAGES.notDeployed,
      signOut: false,
    });
  });

  it('限流用固定說法（不顯示伺服器訊息）', () => {
    expect(adminErrorInfo(pg(429, 'PT429', '太頻繁了'), 'create').message).toBe(RATE_LIMIT_MESSAGE);
  });

  it('網路錯誤：新增時說明再按一次若出現「同名」代表其實成功了', () => {
    const net = pg(0, null);
    expect(adminErrorInfo(net, 'create').message).toBe(ADMIN_ERROR_MESSAGES.networkCreate);
    expect(adminErrorInfo(net, 'load').message).toBe(ADMIN_ERROR_MESSAGES.networkLoad);
    expect(adminErrorInfo(new TypeError('Network request failed'), 'load').message).toBe(ADMIN_ERROR_MESSAGES.networkLoad);
  });

  it('網路錯誤：新增時段時說明再按一次若出現「一樣的時段」代表其實成功了', () => {
    const info = adminErrorInfo(pg(0, null), 'add_session');
    expect(info).toEqual({ message: ADMIN_ERROR_MESSAGES.networkAddSession, signOut: false });
    expect(info.message).toContain('新增時段');
    expect(info.message).toContain('已經有一樣的時段');
    // 伺服器的重複訊息照原文顯示（PT409 是我們自己寫的中文）
    expect(
      adminErrorInfo(pg(409, 'PT409', '這個場地已經有一樣的時段（類型、營業日、時間都相同），不用重複建立'), 'add_session')
        .message,
    ).toBe('這個場地已經有一樣的時段（類型、營業日、時間都相同），不用重複建立');
  });

  it('網路錯誤：新增攤位費時說明再按一次若出現「現行方案」代表其實成功了', () => {
    const info = adminErrorInfo(pg(0, null), 'add_fee');
    expect(info).toEqual({ message: ADMIN_ERROR_MESSAGES.networkAddFee, signOut: false });
    expect(info.message).toContain('新增攤位費');
    expect(info.message).toContain('現行方案');
    const dup = '這個場地已經有「一般攤位」（同樣品項範圍）的現行方案，不能重複新增；如果是另一種方案，請換一個方案名稱';
    expect(adminErrorInfo(pg(409, 'PT409', dup), 'add_fee').message).toBe(dup);
  });

  it('網路錯誤：修改攤位費，說明再按一次會看到的伺服器訊息（字要對得上，migration 20261203000007）', () => {
    const info = adminErrorInfo(pg(0, null), 'replace_fee');
    expect(info).toEqual({ message: ADMIN_ERROR_MESSAGES.networkReplaceFee, signOut: false });
    expect(info.message).toContain('「儲存修改」');
    // 改價成功後再送一次：版本號已經變了（PT409）；更正成功後再送一次：原本的方案已經刪掉（PT404）
    const stale =
      '這個攤位費方案在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    const gone = '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）';
    expect(stale).toContain('被改過了');
    expect(info.message).toContain('被改過了');
    expect(gone).toContain('找不到這個攤位費方案');
    expect(info.message).toContain('找不到這個攤位費方案');
    expect(adminErrorInfo(pg(409, 'PT409', stale), 'replace_fee').message).toBe(stale);
    expect(adminErrorInfo(pg(404, 'PT404', gone), 'replace_fee').message).toBe(gone);
  });

  it('網路錯誤：修改／結束營業時段，說明再按一次會看到的伺服器訊息（字要對得上，migration 20261203000009）', () => {
    const info = adminErrorInfo(pg(0, null), 'replace_session');
    expect(info).toEqual({ message: ADMIN_ERROR_MESSAGES.networkReplaceSession, signOut: false });
    // 從某天起改、結束成功後再送一次：版本號已經變了（PT409）；更正成功後再送一次：原本的時段已經刪掉（PT404）
    const stale = '這個營業時段在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    const gone = '找不到這個營業時段（可能已經刪除，或剛剛更正過了）';
    expect(stale).toContain('被改過了');
    expect(info.message).toContain('被改過了');
    expect(gone).toContain('找不到這個營業時段');
    expect(info.message).toContain('找不到這個營業時段');
    expect(info.message).toContain('可能是剛才其實已經改好了');
    expect(adminErrorInfo(pg(409, 'PT409', stale), 'replace_session').message).toBe(stale);
    expect(adminErrorInfo(pg(404, 'PT404', gone), 'replace_session').message).toBe(gone);
  });

  it('網路錯誤：招商的新增與更新，說明再按一次會看到的伺服器訊息（字要對得上）', () => {
    const add = adminErrorInfo(pg(0, null), 'add_recruitment');
    expect(add).toEqual({ message: ADMIN_ERROR_MESSAGES.networkAddRecruitment, signOut: false });
    expect(add.message).toContain('「新增招商資訊」');
    const update = adminErrorInfo(pg(0, null), 'update_recruitment');
    expect(update).toEqual({ message: ADMIN_ERROR_MESSAGES.networkUpdateRecruitment, signOut: false });
    expect(update.message).toContain('「儲存更新」');
    // 提示裡引用的字，要出現在伺服器真正的 PT409 訊息裡（migration 20261203000005）
    const dup =
      '這個場地已經有一筆內容完全相同的招商資訊（剛剛送出過的話，就是已經存好了），不用重複新增';
    const stale =
      '這筆招商資訊在你打開之後被改過了（剛剛送出過的話，就是已經存好了）；請回場地管理頁重新整理，看過最新內容再改';
    expect(dup).toContain('已經有一筆內容完全相同的招商資訊');
    expect(add.message).toContain('已經有一筆內容完全相同的招商資訊');
    expect(stale).toContain('被改過了');
    expect(update.message).toContain('被改過了');
    expect(adminErrorInfo(pg(409, 'PT409', dup), 'add_recruitment').message).toBe(dup);
    expect(adminErrorInfo(pg(409, 'PT409', stale), 'update_recruitment').message).toBe(stale);
  });

  it('網路錯誤：修改基本資料、發佈／改回草稿，說明再按一次會看到的伺服器訊息（字要對得上，migration 20261203000010）', () => {
    const update = adminErrorInfo(pg(0, null), 'update_venue');
    expect(update).toEqual({ message: ADMIN_ERROR_MESSAGES.networkUpdateVenue, signOut: false });
    expect(update.message).toContain('「儲存修改」');
    const status = adminErrorInfo(pg(0, null), 'set_venue_status');
    expect(status).toEqual({ message: ADMIN_ERROR_MESSAGES.networkSetVenueStatus, signOut: false });
    expect(status.message).toContain('下拉重新整理');
    // 兩個 RPC 成功後再送一次：版本號已經變了（PT409），兩個函式用同一句
    const stale = '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    expect(stale).toContain('被改過了');
    expect(update.message).toContain('被改過了');
    expect(status.message).toContain('被改過了');
    expect(adminErrorInfo(pg(409, 'PT409', stale), 'update_venue').message).toBe(stale);
    expect(adminErrorInfo(pg(409, 'PT409', stale), 'set_venue_status').message).toBe(stale);
    // 伺服器擋下的理由直接顯示（裡面有下一步、上下層場地的名稱與代碼）
    for (const [code, msg] of [
      ['PT409', '這個場地的位置是估計的，還沒確認，不能發佈；請先用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」'],
      ['PT400', '內容和原本一樣，沒有要改的地方；資料仍正確請用「確認資料仍正確」'],
      ['PT404', '找不到這個場地（可能已經刪除或合併）'],
      ['PT409', '同一區已經有同名的場地「臺中第五市場」，請換一個名稱，或確認是不是同一個地方建了兩筆'],
      ['PT409', '這個場地屬於「臺中第五市場」（代碼 TC0001），那個場地還沒公開；請先發佈它（已刪除的話請找 Claude）'],
      ['PT409', '還有公開的場地「第五市場夜市」（代碼 TC0002）屬於這個場地；請先把它改回草稿'],
    ] as const) {
      const action = code === 'PT409' && msg.includes('屬於') ? 'set_venue_status' : 'update_venue';
      expect(adminErrorInfo(pg(Number(code.slice(2)), code, msg), action)).toEqual({ message: msg, signOut: false });
    }
  });

  it('網路錯誤：一次發佈草稿，說不確定有沒有發佈、怎麼確認（重新整理清單，不叫人直接再送）', () => {
    const info = adminErrorInfo(pg(0, null), 'publish_venues');
    expect(info).toEqual({ message: ADMIN_ERROR_MESSAGES.networkPublishVenues, signOut: false });
    expect(info.message).toContain('不確定有沒有發佈');
    expect(info.message).toContain('下拉重新整理');
    // 整批的錯誤（格式不對、沒有權限）照一般規則：PT400 顯示伺服器的中文、PT403 要重新登入
    const tooMany = '一次最多發佈 50 個場地（這次選了 51 個）';
    expect(adminErrorInfo(pg(400, 'PT400', tooMany), 'publish_venues')).toEqual({ message: tooMany, signOut: false });
    expect(adminErrorInfo(pg(403, 'PT403', '需要管理員權限（並完成兩步驟驗證）'), 'publish_venues').signOut).toBe(true);
  });

  it('網路錯誤：下架說明再按一次會看到的伺服器訊息（字要對得上，migration 20261203000012）', () => {
    const status = adminErrorInfo(pg(0, null), 'set_operating_status');
    expect(status).toEqual({ message: ADMIN_ERROR_MESSAGES.networkSetOperatingStatus, signOut: false });
    const del = adminErrorInfo(pg(0, null), 'delete_venue');
    expect(del).toEqual({ message: ADMIN_ERROR_MESSAGES.networkDeleteVenue, signOut: false });
    expect(del.message).toContain('「刪除這個場地」');
    // 改好之後再送一次：版本號變了（PT409）；刪好之後再送一次：找不到（PT404）
    const stale = '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    const gone = '找不到這個場地（可能已經刪除或合併）';
    expect(stale).toContain('被改過了');
    expect(status.message).toContain('被改過了');
    expect(gone).toContain('找不到這個場地');
    expect(del.message).toContain('找不到這個場地');
    // 伺服器擋下的理由直接顯示（裡面有下一步、下層場地的名稱與代碼）
    for (const [action, code, msg] of [
      ['set_operating_status', 'PT409', stale],
      ['set_operating_status', 'PT409', '這個場地已經是「暫停營業」了'],
      [
        'set_operating_status',
        'PT409',
        '草稿還沒公開，不用暫停營業或歇業；要公開請按「發佈這個場地」，建錯了請用「刪除（建錯了）」',
      ],
      ['delete_venue', 'PT400', '請寫刪除原因（例：重複建立、資料建錯）'],
      ['delete_venue', 'PT404', gone],
      [
        'delete_venue',
        'PT409',
        '還有公開的場地「第五市場夜市」（代碼 TC0002）屬於這個場地；請先把它改回草稿或刪除，再刪除這個場地',
      ],
    ] as const) {
      expect(adminErrorInfo(pg(Number(code.slice(2)), code, msg), action)).toEqual({ message: msg, signOut: false });
    }
  });

  it('網路錯誤：刪除建錯的時段／方案／招商說明再按一次會看到的伺服器訊息（字要對得上，migration 20261204000008）', () => {
    const del = adminErrorInfo(pg(0, null), 'delete_fact');
    expect(del).toEqual({ message: ADMIN_ERROR_MESSAGES.networkDeleteFact, signOut: false });
    // 刪好之後再送一次：那一筆已經刪掉 → 找不到（PT404）；三種的訊息都以「找不到這個」開頭、括號裡有「可能已經刪除」
    const gone = [
      '找不到這個營業時段（可能已經刪除，或剛剛更正過了）',
      '找不到這個攤位費方案（可能已經刪除，或剛剛更正過了）',
      '找不到這個招商資訊（可能已經刪除）',
    ];
    for (const msg of gone) {
      expect(msg).toMatch(/^找不到這個.+（可能已經刪除/);
      expect(adminErrorInfo(pg(404, 'PT404', msg), 'delete_fact')).toEqual({ message: msg, signOut: false });
    }
    expect(del.message).toContain('「找不到這個…（可能已經刪除…）」');
    // 伺服器擋下的理由直接顯示
    for (const [code, msg] of [
      ['PT400', '請寫刪除原因（例：建到別的場地、重複建立）'],
      ['PT400', '刪除原因最多 200 字'],
      ['PT404', '找不到這個場地（可能已經刪除或合併）'],
      ['PT409', '這個營業時段在你打開之後被改過了；請重新整理，看過最新內容再決定要不要刪除'],
    ] as const) {
      expect(adminErrorInfo(pg(Number(code.slice(2)), code, msg), 'delete_fact')).toEqual({ message: msg, signOut: false });
    }
    expect(adminErrorInfo(pg(403, 'PT403', '需要管理員權限（並完成兩步驟驗證）'), 'delete_fact')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
  });

  it('網路錯誤：新增休市、取消這段休市說明再按一次會看到的伺服器訊息與按鈕（字要對得上，migration 20261204000009）', () => {
    const add = adminErrorInfo(pg(0, null), 'add_closure');
    expect(add).toEqual({ message: ADMIN_ERROR_MESSAGES.networkAddClosure, signOut: false });
    const del = adminErrorInfo(pg(0, null), 'delete_closure');
    expect(del).toEqual({ message: ADMIN_ERROR_MESSAGES.networkDeleteClosure, signOut: false });

    const migration = readRepo('supabase/migrations/20261204000009_admin_closures.sql');
    // 新增好之後再送一次：同一段已經在了 → 重疊（PT409）
    expect(add.message).toContain('「和已經登錄的休市重疊」');
    expect(migration).toContain("raise exception '和已經登錄的休市重疊：");
    // 取消好之後再送一次：那一段已經刪掉 → 找不到（PT404）
    expect(del.message).toContain('「找不到這段休市（可能已經取消了）」');
    expect(migration).toContain("raise exception '找不到這段休市（可能已經取消了）' using errcode = 'PT404'");

    // 說明裡叫人再按的按鈕，畫面上真的叫這個名字
    expect(add.message).toContain('「新增休市」');
    expect(readRepo('src/components/admin/ClosureFormView.tsx')).toContain('<Button label="新增休市"');
    expect(del.message).toContain('「取消這段休市」');
    expect(readRepo('src/components/admin/ManagedClosureCard.tsx')).toContain('label="取消這段休市"');

    // 伺服器擋下的理由直接顯示
    for (const [action, code, msg] of [
      ['add_closure', 'PT409', '和已經登錄的休市重疊：2027/02/05–2027/02/09 春節休市。要改日期，請先在場地管理頁取消那一段再新增'],
      ['add_closure', 'PT400', '這段休市已經過了（最後一天是 2026/12/03），不用登錄；請確認年份'],
      ['add_closure', 'PT404', '找不到這個場地（可能已經刪除或合併）'],
      ['delete_closure', 'PT404', '找不到這段休市（可能已經取消了）'],
      ['delete_closure', 'PT400', '這段休市已經結束了（2026/11/01–2026/12/03），留著當紀錄，不用取消'],
    ] as const) {
      expect(adminErrorInfo(pg(Number(code.slice(2)), code, msg), action)).toEqual({ message: msg, signOut: false });
    }
    for (const action of ['add_closure', 'delete_closure'] as const) {
      expect(adminErrorInfo(pg(403, 'PT403', '需要管理員權限（並完成兩步驟驗證）'), action)).toEqual({
        message: ADMIN_ERROR_MESSAGES.forbidden,
        signOut: true,
      });
    }
  });

  it('網路錯誤：改位置、「位置沒錯」說明再按一次會看到的伺服器訊息（字要對得上，migration 20261203000013）', () => {
    const update = adminErrorInfo(pg(0, null), 'update_location');
    expect(update).toEqual({ message: ADMIN_ERROR_MESSAGES.networkUpdateLocation, signOut: false });
    expect(update.message).toContain('「儲存新位置」');
    const accept = adminErrorInfo(pg(0, null), 'accept_location');
    expect(accept).toEqual({ message: ADMIN_ERROR_MESSAGES.networkAcceptLocation, signOut: false });
    expect(accept.message).toContain('「位置沒錯」');
    // 存好之後再送一次：版本號變了（PT409）；「位置沒錯」按過之後再按：不用確認了（PT409）
    const staleUpdate = '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    const staleAccept = '這個場地在你打開之後被改過了（剛剛按過的話，就是已經確認好了）；請重新整理，看過最新內容再處理';
    const done = '這個場地的位置不用確認了';
    expect(staleUpdate).toContain('被改過了');
    expect(update.message).toContain('被改過了');
    expect(staleAccept).toContain('被改過了');
    expect(accept.message).toContain('被改過了');
    expect(done).toContain('不用確認了');
    expect(accept.message).toContain('不用確認了');
    // 伺服器擋下的理由直接顯示（裡面有下一步、同名場地的名稱）
    for (const [action, code, msg] of [
      ['update_location', 'PT400', '座標不在臺灣範圍內，請重新選擇位置'],
      ['update_location', 'PT400', '位置和原本一樣，沒有要改的地方；位置與其他資料都沒變，請用「確認資料仍正確」'],
      ['update_location', 'PT400', '只修正標記不算重新確認，不用選確認方式；換了地方請選「查證後修改」'],
      ['update_location', 'PT404', '找不到這個場地（可能已經刪除或合併）'],
      ['update_location', 'PT409', staleUpdate],
      [
        'update_location',
        'PT409',
        '新位置所在的行政區已經有同名的場地「臺中第五市場」，請確認是不是重複建立（重複的話請刪除其中一個）',
      ],
      ['accept_location', 'PT409', staleAccept],
      ['accept_location', 'PT409', done],
    ] as const) {
      expect(adminErrorInfo(pg(Number(code.slice(2)), code, msg), action)).toEqual({ message: msg, signOut: false });
    }
  });

  it('改行政區：網路錯誤說明再按一次會看到的伺服器訊息；伺服器擋下的理由直接顯示（migration 20261204000011）', () => {
    const info = adminErrorInfo(pg(0, null), 'set_district');
    expect(info).toEqual({ message: ADMIN_ERROR_MESSAGES.networkSetDistrict, signOut: false });
    // 存好之後再送一次：版本號變了（PT409，訊息和改位置同一句）
    const stale = '這個場地在你打開之後被改過了（剛剛按過的話，就是已經改好了）；請重新整理，看過最新內容再修改';
    expect(readRepo('supabase/migrations/20261204000011_admin_venue_district.sql')).toContain(`raise exception '${stale}'`);
    expect(stale).toContain('被改過了');
    expect(info.message).toContain('被改過了');
    expect(info.message).toContain('行政區');
    for (const [code, msg] of [
      ['PT400', '「臺中市西屯區」離場地的位置超過 2 公里，不能指定；場地的位置不對的話，請先「改位置」'],
      ['PT400', '行政區已經是「臺中市梧棲區」（系統歸到最近的區）；位置和行政區都沒錯的話，請按「位置沒錯」'],
      ['PT400', '場地的位置在行政區界外超過 500 公尺，不能依位置自動判定；請先「改位置」'],
      ['PT404', '找不到這個場地（可能已經刪除或合併）'],
      ['PT409', stale],
      ['PT409', '「臺中市太平區」已經有同名的場地「東區夜市」，請確認是不是重複建立（重複的話請刪除其中一個）'],
    ] as const) {
      expect(adminErrorInfo(pg(Number(code.slice(2)), code, msg), 'set_district')).toEqual({ message: msg, signOut: false });
    }
    expect(adminErrorInfo(pg(403, 'PT403', '需要管理員權限（並完成兩步驟驗證）'), 'set_district')).toEqual({
      message: ADMIN_ERROR_MESSAGES.forbidden,
      signOut: true,
    });
    // 資料庫還沒部署這支 RPC：說要部署，不讓人以為是自己操作錯
    expect(adminErrorInfo(pg(404, 'PGRST202', 'Could not find the function'), 'set_district')).toEqual({
      message: ADMIN_ERROR_MESSAGES.notDeployed,
      signOut: false,
    });
  });

  it('網路錯誤：「仍正確」說明剛才那一筆可能已經確認好了（看確認日期是不是今天）', () => {
    const info = adminErrorInfo(pg(0, null), 'confirm');
    expect(info).toEqual({ message: ADMIN_ERROR_MESSAGES.networkConfirm, signOut: false });
    expect(info.message).toContain('今天');
  });

  it('網路錯誤：CSV 匯入說明下一步（開始匯入可能已經建了空的匯入、匯入中斷可以繼續、放棄可能已經成功）', () => {
    expect(adminErrorInfo(pg(0, null), 'start_import')).toEqual({
      message: ADMIN_ERROR_MESSAGES.networkStartImport,
      signOut: false,
    });
    expect(ADMIN_ERROR_MESSAGES.networkStartImport).toContain('最近的匯入');
    expect(adminErrorInfo(pg(0, null), 'import')).toEqual({ message: ADMIN_ERROR_MESSAGES.networkImport, signOut: false });
    expect(ADMIN_ERROR_MESSAGES.networkImport).toContain('繼續匯入');
    expect(adminErrorInfo(pg(0, null), 'cancel_import')).toEqual({
      message: ADMIN_ERROR_MESSAGES.networkCancelImport,
      signOut: false,
    });
    // 伺服器擋下的理由直接顯示（訊息與 migration 20261203000014 相同）
    for (const [code, msg] of [
      ['PT404', '找不到這個匯入（可能已經放棄了）'],
      ['PT409', '這個匯入已經結束了，不能放棄'],
    ] as const) {
      expect(adminErrorInfo(pg(Number(code.slice(2)), code, msg), 'cancel_import')).toEqual({ message: msg, signOut: false });
      expect(ADMIN_ERROR_MESSAGES.networkCancelImport).toContain(msg.slice(0, 6));
    }
  });

  it('內建錯誤（英文、可能有內部細節）換成通用說明', () => {
    expect(adminErrorInfo(pg(400, '22023'), 'create').message).toBe(ADMIN_ERROR_MESSAGES.invalid);
    expect(adminErrorInfo(pg(409, '23505'), 'create').message).toBe(ADMIN_ERROR_MESSAGES.conflict);
    expect(adminErrorInfo(pg(404, 'P0002'), 'load').message).toBe(ADMIN_ERROR_MESSAGES.notFound);
    expect(adminErrorInfo(pg(500, null), 'load').message).toBe(ADMIN_ERROR_MESSAGES.server);
    expect(adminErrorInfo(new Error('boom'), 'load').message).toBe(ADMIN_ERROR_MESSAGES.server);
  });

  it('不是 AdminApiError 的 PT 錯誤不顯示它的訊息', () => {
    const foreign = Object.assign(new Error('raw english detail'), { code: 'PT400', status: 400 });
    expect(adminErrorInfo(foreign, 'create').message).toBe(ADMIN_ERROR_MESSAGES.invalid);
  });

  it('取消的請求不顯示訊息', () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(adminErrorInfo(abort, 'load')).toEqual({ message: '', signOut: false });
  });
});

describe('isOwnClientErrorCode', () => {
  it.each([
    ['PT400', true],
    ['PT404', true],
    ['PT409', true],
    ['PT403', true],
    ['PT429', false],
    ['PT500', false],
    ['22023', false],
    ['', false],
    [null, false],
  ])('%s → %s', (code, expected) => {
    expect(isOwnClientErrorCode(code)).toBe(expected);
  });
});
