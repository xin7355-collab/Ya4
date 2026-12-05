/**
 * 管理模式（admin_* RPC）的錯誤：分類沿用 src/lib/apiError.ts，訊息依情境改寫成管理員下一步能做什麼。
 *
 * - 我們自己在 SQL 寫的錯誤（PT400 參數錯誤、PT404 找不到、PT409 重複）訊息本來就是中文、說明了原因，
 *   直接顯示伺服器的訊息；內建錯誤（英文、可能含內部細節）一律換成通用說明。
 * - 權限錯誤（PT403、42501、JWT 過期）→「沒有管理權限」並登出（APP_SPEC §4.10 錯誤狀態）。
 * - 找不到 RPC（PGRST202）：App 已更新但雲端資料庫還沒部署新的 migration，明確說要部署，
 *   不讓人以為是自己操作錯。
 * - 新增場地遇到網路錯誤時，請求可能已經送到伺服器：說明再按一次若出現「已經有同名的場地」代表其實成功了
 *   （同區同名由資料庫擋下，重送不會建出兩筆）。新增營業時段同理（同一場地一樣的時段由資料庫擋下），
 *   新增攤位費也是（同一場地同名、同品項範圍的現行方案由資料庫擋下）；新增招商也是（同一場地內容完全相同的
 *   招商由資料庫擋下）。更新招商、修改時段與攤位費、修改場地基本資料（含只改錯字，同一個訊息）、發佈／改回草稿
 *   靠版本號：剛才其實已經存好的話，再按一次會出現「被改過了」（更正過的原本那一筆已刪掉，則是「找不到」），
 *   回管理頁看最新內容。
 *   「仍正確」也靠版本號：剛才其實已經確認好的話，重新整理後確認日期會是今天，不用再確認。
 *   下架（暫停營業／已歇業／恢復營業）也靠版本號：剛才其實已經改好的話，再按一次會出現「被改過了」；
 *   刪除剛才其實已經成功的話，再按一次會出現「找不到這個場地」。
 *   刪除建錯的營業時段、攤位費方案、招商同理：剛才其實已經刪掉的話，再按一次會出現「找不到這個…（可能已經刪除…）」。
 *   新增休市靠重疊檢查：剛才其實已經新增好的話，再按一次會出現「和已經登錄的休市重疊」（重疊的就是剛才那一段）；
 *   取消休市剛才其實已經成功的話，再按一次會出現「找不到這段休市（可能已經取消了）」。
 *   改位置與「位置沒錯」也靠版本號：剛才其實已經存好的話，再按一次會出現「被改過了」；改行政區同理。
 *   一次發佈草稿：不知道伺服器做了沒，請他重新整理清單（發佈了的不會再出現在草稿裡；清單沒重新整理就再送，
 *   已經發佈的會被擋下、寫在那個場地的原因裡，不會重複發佈）。
 * - CSV 匯出只讀資料：每一頁自動重試過了還是連不上，才請他再匯出一次（重來不會改到任何東西）。
 */
import { RATE_LIMIT_MESSAGE, classifyApiError } from '@/lib/apiError';

export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null,
    /** 只有我們自己的 PT4xx 錯誤才保留伺服器訊息（中文、可直接顯示） */
    readonly serverMessage: string | null,
  ) {
    super(message);
    this.name = 'AdminApiError';
  }
}

/** 只顯示我們自己寫的 PT4xx 訊息（PT429 限流另有固定說法） */
export function isOwnClientErrorCode(code: string | null | undefined): boolean {
  return typeof code === 'string' && /^PT4\d\d$/.test(code) && code !== 'PT429';
}

export type AdminAction =
  | 'load'
  | 'create'
  | 'add_session'
  | 'replace_session'
  | 'add_fee'
  | 'replace_fee'
  | 'add_recruitment'
  | 'update_recruitment'
  | 'update_venue'
  | 'set_venue_status'
  | 'publish_venues'
  | 'set_operating_status'
  | 'delete_venue'
  | 'delete_fact'
  | 'add_closure'
  | 'delete_closure'
  | 'update_location'
  | 'accept_location'
  | 'set_district'
  | 'confirm'
  | 'start_import'
  | 'import'
  | 'cancel_import'
  | 'export';

export interface AdminErrorInfo {
  message: string;
  /** 權限錯誤：畫面要提供「重新登入」（登出後回到登入頁） */
  signOut: boolean;
}

export const ADMIN_ERROR_MESSAGES = {
  forbidden: '沒有管理權限：可能已登出、兩步驟驗證過期，或這個帳號不是管理員。請重新登入。',
  notDeployed: '雲端資料庫還沒更新到這個功能，請 Claude 執行資料庫部署（Supabase Deploy）後再試。',
  networkCreate:
    '連不上伺服器，請檢查網路後再按一次「建立場地」。如果出現「已經有同名的場地」，代表剛才其實已經建立成功了。',
  networkAddSession:
    '連不上伺服器，請檢查網路後再按一次「新增時段」。如果出現「已經有一樣的時段」，代表剛才其實已經新增成功了。',
  networkReplaceSession:
    '連不上伺服器，請檢查網路後再按一次。如果出現「被改過了」或「找不到這個營業時段」，可能是剛才其實已經改好了：請回場地管理頁看最新內容。',
  networkAddFee:
    '連不上伺服器，請檢查網路後再按一次「新增攤位費」。如果出現「已經有…的現行方案」，代表剛才其實已經新增成功了。',
  networkReplaceFee:
    '連不上伺服器，請檢查網路後再按一次「儲存修改」。如果出現「被改過了」或「找不到這個攤位費方案」，可能是剛才其實已經改好了：請回場地管理頁看最新內容。',
  networkAddRecruitment:
    '連不上伺服器，請檢查網路後再按一次「新增招商資訊」。如果出現「已經有一筆內容完全相同的招商資訊」，代表剛才其實已經新增成功了。',
  networkUpdateRecruitment:
    '連不上伺服器，請檢查網路後再按一次「儲存更新」。如果出現「被改過了」，可能是剛才其實已經存好了：請回場地管理頁看最新內容。',
  networkUpdateVenue:
    '連不上伺服器，請檢查網路後再按一次「儲存修改」。如果出現「被改過了」，可能是剛才其實已經改好了：請回場地管理頁看最新內容。',
  networkSetVenueStatus:
    '連不上伺服器，請檢查網路後再試一次。如果出現「被改過了」，可能是剛才其實已經改好了：下拉重新整理，看最新的狀態。',
  networkPublishVenues:
    '連不上伺服器，不確定有沒有發佈。請檢查網路後下拉重新整理清單：發佈了的不會再出現在草稿裡，還在的再勾選發佈。',
  networkSetOperatingStatus:
    '連不上伺服器，請檢查網路後再按一次。如果出現「被改過了」，可能是剛才其實已經改好了：請回場地管理頁看最新的狀態。',
  networkDeleteVenue:
    '連不上伺服器，請檢查網路後再按一次「刪除這個場地」。如果出現「找不到這個場地」，代表剛才其實已經刪除了。',
  networkDeleteFact:
    '連不上伺服器，請檢查網路後再按一次刪除。如果出現「找不到這個…（可能已經刪除…）」，代表剛才其實已經刪除了。',
  networkAddClosure:
    '連不上伺服器，請檢查網路後再按一次「新增休市」。如果出現「和已經登錄的休市重疊」，而且重疊的就是剛才填的那一段，代表剛才其實已經新增成功了。',
  networkDeleteClosure:
    '連不上伺服器，請檢查網路後再按一次「取消這段休市」。如果出現「找不到這段休市（可能已經取消了）」，代表剛才其實已經取消了。',
  networkUpdateLocation:
    '連不上伺服器，請檢查網路後再按一次「儲存新位置」。如果出現「被改過了」，可能是剛才其實已經改好了：請回場地管理頁看最新的位置。',
  networkAcceptLocation:
    '連不上伺服器，請檢查網路後再按一次「位置沒錯」。如果出現「被改過了」或「不用確認了」，代表剛才其實已經確認好了。',
  networkSetDistrict:
    '連不上伺服器，請檢查網路後再按一次。如果出現「被改過了」，可能是剛才其實已經改好了：請回場地管理頁看最新的行政區。',
  networkConfirm:
    '連不上伺服器，請檢查網路後再試一次。剛才送出的那一筆可能其實已經確認好了：重新整理後確認日期是「今天」，就不用再確認。',
  networkStartImport:
    '連不上伺服器，請檢查網路後再按一次「開始匯入」。剛才可能已經建好一個還沒有資料的匯入，會出現在「最近的匯入」，按「放棄」就好。',
  networkImport:
    '連不上伺服器，請檢查網路後按「繼續匯入」：會從斷掉的地方接著做，已經匯入的列不會重複。',
  networkCancelImport:
    '連不上伺服器，請檢查網路後再試一次。如果出現「找不到這個匯入」或「這個匯入已經結束了」，代表剛才其實已經放棄（停止）了。',
  networkExport:
    '連不上伺服器（已經自動重試 3 次），請檢查網路後再匯出一次。匯出只讀資料，重來不會改到任何東西。',
  networkLoad: '連不上伺服器，請檢查網路後再試一次。',
  invalid: '送出的資料格式不對，請檢查後再試。',
  conflict: '資料已經有變動，請重新整理後再試。',
  notFound: '找不到這筆資料，請重新整理後再試。',
  server: '伺服器暫時無法處理，請稍後再試；一直失敗就把畫面截圖給 Claude 看。',
} as const;

const NETWORK_MESSAGES: Readonly<Record<AdminAction, string>> = {
  load: ADMIN_ERROR_MESSAGES.networkLoad,
  create: ADMIN_ERROR_MESSAGES.networkCreate,
  add_session: ADMIN_ERROR_MESSAGES.networkAddSession,
  replace_session: ADMIN_ERROR_MESSAGES.networkReplaceSession,
  add_fee: ADMIN_ERROR_MESSAGES.networkAddFee,
  replace_fee: ADMIN_ERROR_MESSAGES.networkReplaceFee,
  add_recruitment: ADMIN_ERROR_MESSAGES.networkAddRecruitment,
  update_recruitment: ADMIN_ERROR_MESSAGES.networkUpdateRecruitment,
  update_venue: ADMIN_ERROR_MESSAGES.networkUpdateVenue,
  set_venue_status: ADMIN_ERROR_MESSAGES.networkSetVenueStatus,
  publish_venues: ADMIN_ERROR_MESSAGES.networkPublishVenues,
  set_operating_status: ADMIN_ERROR_MESSAGES.networkSetOperatingStatus,
  delete_venue: ADMIN_ERROR_MESSAGES.networkDeleteVenue,
  delete_fact: ADMIN_ERROR_MESSAGES.networkDeleteFact,
  add_closure: ADMIN_ERROR_MESSAGES.networkAddClosure,
  delete_closure: ADMIN_ERROR_MESSAGES.networkDeleteClosure,
  update_location: ADMIN_ERROR_MESSAGES.networkUpdateLocation,
  accept_location: ADMIN_ERROR_MESSAGES.networkAcceptLocation,
  set_district: ADMIN_ERROR_MESSAGES.networkSetDistrict,
  confirm: ADMIN_ERROR_MESSAGES.networkConfirm,
  start_import: ADMIN_ERROR_MESSAGES.networkStartImport,
  import: ADMIN_ERROR_MESSAGES.networkImport,
  cancel_import: ADMIN_ERROR_MESSAGES.networkCancelImport,
  export: ADMIN_ERROR_MESSAGES.networkExport,
};

export function adminErrorInfo(error: unknown, action: AdminAction): AdminErrorInfo {
  const kind = classifyApiError(error);
  const own = error instanceof AdminApiError && isOwnClientErrorCode(error.code) ? error.serverMessage : null;
  const code = error instanceof AdminApiError ? error.code : null;

  if (kind === 'forbidden') return { message: ADMIN_ERROR_MESSAGES.forbidden, signOut: true };
  if (code === 'PGRST202') return { message: ADMIN_ERROR_MESSAGES.notDeployed, signOut: false };
  if (own) return { message: own, signOut: false };

  switch (kind) {
    case 'rate_limited':
      return { message: RATE_LIMIT_MESSAGE, signOut: false };
    case 'network':
      return { message: NETWORK_MESSAGES[action], signOut: false };
    case 'invalid_input':
      return { message: ADMIN_ERROR_MESSAGES.invalid, signOut: false };
    case 'conflict':
      return { message: ADMIN_ERROR_MESSAGES.conflict, signOut: false };
    case 'not_found':
      return { message: ADMIN_ERROR_MESSAGES.notFound, signOut: false };
    case 'aborted':
      return { message: '', signOut: false };
    default:
      return { message: ADMIN_ERROR_MESSAGES.server, signOut: false };
  }
}
