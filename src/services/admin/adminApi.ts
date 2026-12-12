/**
 * 管理模式的 RPC：管理首頁統計（admin_dashboard_stats）、新增場地（admin_create_venue）、
 * 場地清單（admin_list_venues）、新增營業時段（admin_add_session）、修改／結束營業時段（admin_replace_session）、
 * 新增攤位費（admin_add_fee_plan）、修改攤位費（admin_replace_fee_plan）、
 * 新增與更新招商資訊（admin_add_recruitment、admin_update_recruitment）、「仍正確」（admin_confirm_fact）、
 * 待更新清單（admin_stale_facts）、修改場地基本資料（admin_update_venue；只改錯字 admin_fix_venue_typo）、
 * 別名與簡介（admin_update_venue_about）、
 * 發佈／改回草稿（admin_set_venue_status）、一次發佈草稿（admin_publish_venues）、
 * 下架：暫停營業／已歇業／恢復營業（admin_set_venue_operating_status）、
 * 刪除建錯的場地（admin_delete_venue）、刪除建錯的營業時段／攤位費方案／招商（admin_delete_fact）、
 * 休市（新增 admin_add_closure、取消 admin_delete_closure）、改位置（admin_update_venue_location；「位置沒錯」admin_accept_venue_location）、
 * 改行政區（讀 admin_venue_district_options、寫 admin_set_venue_district）、
 * 場地的定位方式與誤差（直接讀 venues 的兩欄：是不是估計的位置）、
 * CSV 匯入（admin_start_import → admin_import_rows → admin_apply_import_batch → admin_get_import_batch；
 * 「最近的匯入」admin_list_import_batches、放棄 admin_cancel_import_batch）、
 * CSV 匯出（比對用的全部場地總表 admin_export_overview、縣市摘要 admin_export_county_summary；
 * 匯入範本格式的 admin_export_venues／admin_export_sessions／admin_export_fee_plans；一次讀一頁）。
 * 只給 iOS／Android 的管理畫面使用（網頁版沒有管理介面，ADR-0003）。
 *
 * - 每個呼叫都經過全域 requestQueue（同時最多 2 個，CLAUDE.md §7）
 * - 錯誤一律轉成 AdminApiError（HTTP 狀態＋錯誤碼；只有我們自己的 PT4xx 保留中文訊息），
 *   畫面用 adminErrorInfo 翻成下一步；英文原文不進畫面
 * - 逾時（client 的 db.timeout 以 AbortError 中止）視為網路錯誤（status 0）
 * - 新增場地、時段、攤位費、招商、修改時段與攤位費、更新招商、「仍正確」、修改基本資料（含只改錯字）、別名與簡介、
 *   發佈／改回草稿、一次發佈草稿、
 *   下架（含刪除）、刪除建錯的時段／方案／招商、新增與取消休市、改位置（含「位置沒錯」）、改行政區與 CSV 匯入的每一步不自動重試
 *   （不是冪等操作；重送靠資料庫的重複檢查與版本號擋下，見 adminError.ts）。
 *   CSV 匯出只讀資料，每一頁的重試由 src/lib/adminExport.ts 的 runExport 負責（這裡不重試，免得重試疊重試）
 * - 權限由資料庫把關（is_admin()＝admin 角色＋aal2）；App 只負責顯示
 */
import {
  parseAddedClosure,
  parseDeletedClosure,
  type AddClosureRequest,
  type AddedClosure,
  type DeletedClosure,
} from '@/lib/adminClosure';
import {
  parseBulkPublishResult,
  type BulkPublishResult,
  type PublishItemRequest,
} from '@/lib/adminBulkPublish';
import { parseDashboardStats, type DashboardStats } from '@/lib/adminDashboard';
import { parseDeletedFact, type DeleteFactRequest, type DeletedFact } from '@/lib/adminDeleteFact';
import { AdminApiError, isOwnClientErrorCode } from '@/lib/adminError';
import { EXPORT_KINDS, parseExportPage, type ExportKind, type ExportPage } from '@/lib/adminExport';
import {
  IMPORT_APPLY_ROWS,
  IMPORT_ERROR_LIMIT,
  IMPORT_HISTORY_LIMIT,
  checkImportedCount,
  parseApplyResult,
  parseCancelResult,
  parseImportBatchDetail,
  parseImportBatches,
  parseStartedImport,
  type ApplyResult,
  type CancelResult,
  type ImportBatchDetail,
  type ImportBatchSummary,
  type ImportEntityType,
  type ImportRowPayload,
  type ImportSource,
  type StartedImport,
} from '@/lib/adminImport';
import {
  parseConfirmedFact,
  runConfirmBatch,
  type ConfirmFactRequest,
  type ConfirmOutcome,
  type ConfirmedFact,
} from '@/lib/confirmFacts';
import {
  STALE_FACTS_PAGE_SIZE,
  parseStaleFactsPage,
  type StaleFactsPage,
  type StaleFilter,
} from '@/lib/adminStaleFacts';
import {
  parseDeletedVenue,
  parseOperatingStatusResult,
  type DeleteVenueRequest,
  type DeletedVenue,
  type OperatingStatusResult,
  type SetOperatingStatusRequest,
} from '@/lib/adminTakedown';
import { parseCreatedVenue, type CreateVenueRequest, type CreatedVenue } from '@/lib/adminVenue';
import {
  parseVenueDistrictOptions,
  parseVenueDistrictResult,
  type SetVenueDistrictRequest,
  type VenueDistrictOptions,
  type VenueDistrictResult,
} from '@/lib/adminVenueDistrict';
import {
  parseUpdatedVenueAbout,
  type UpdateVenueAboutRequest,
  type UpdatedVenueAbout,
} from '@/lib/adminVenueAbout';
import {
  parseFixedVenueTypo,
  parseUpdatedVenue,
  parseVenueStatusResult,
  type FixVenueTypoRequest,
  type SetVenueStatusRequest,
  type UpdateVenueRequest,
  type UpdatedVenue,
  type VenueStatusResult,
} from '@/lib/adminVenueEdit';
import {
  parseAcceptedLocation,
  parseVenueLocationInfo,
  parseVenueLocationResult,
  type AcceptVenueLocationRequest,
  type AcceptedLocation,
  type UpdateVenueLocationRequest,
  type VenueLocationInfo,
  type VenueLocationResult,
} from '@/lib/adminVenueLocation';
import {
  VENUE_LIST_PAGE_SIZE,
  clampVenueListQuery,
  parseVenueListPage,
  type AdminVenueListPage,
  type ListStatusFilter,
  type NeedsFilter,
} from '@/lib/adminVenueList';
import { parseAddedFeePlan, type AddFeePlanRequest, type AddedFeePlan } from '@/lib/feeInput';
import { parseReplacedFeePlan, type ReplaceFeePlanRequest, type ReplacedFeePlan } from '@/lib/feeReplace';
import { parseSavedRecruitment, type SaveRecruitmentRequest } from '@/lib/recruitmentInput';
import { QueueAbortError, requestQueue } from '@/lib/requestQueue';
import { parseAddedSession, type AddSessionRequest, type AddedSession } from '@/lib/sessionInput';
import { parseReplacedSession, type ReplaceSessionRequest, type ReplacedSession } from '@/lib/sessionReplace';
import { getSupabase } from '@/services/supabase/client';
import type { Recruitment } from '@/types/domain';

interface RpcResponse {
  data: unknown;
  error: { message: string; code?: string } | null;
  status?: number;
}

function client() {
  const c = getSupabase();
  if (!c) throw new AdminApiError('尚未設定雲端資料庫', null, null, null);
  return c;
}

function unwrapRpc(what: string, res: RpcResponse, signal?: AbortSignal): unknown {
  if (!res.error) return res.data;
  if (signal?.aborted) throw new QueueAbortError();
  if (res.error.message.startsWith('AbortError')) throw new AdminApiError(`${what}逾時`, 0, null, null);
  // supabase-js 的網路錯誤 code 是空字串、status 是 0：code 正規化成 null（分類見 src/lib/apiError.ts）
  const code = res.error.code ? res.error.code : null;
  throw new AdminApiError(
    `${what}失敗（${code ?? res.status ?? '無狀態碼'}）`,
    res.status ?? null,
    code,
    isOwnClientErrorCode(code) ? res.error.message : null,
  );
}

/**
 * 管理首頁統計（只有數量，沒有任何場地內容）。
 * 縣市一定要給（管理的縣市，src/store/adminCounty.ts）：不留預設值，以前預設臺中市，別的縣市的數字就看不到（#183）。
 */
export async function fetchDashboardStats(countyCode: string, signal?: AbortSignal): Promise<DashboardStats> {
  const c = client();
  const data = await requestQueue.run(async (s) => {
    const q = c.rpc('admin_dashboard_stats', { p_county_code: countyCode });
    const res = (await (s ? q.abortSignal(s) : q)) as RpcResponse;
    return unwrapRpc('讀取管理首頁', res, s);
  }, signal);
  return parseDashboardStats(data);
}

/** 新增場地：同一個交易內建立來源與場地，回傳行政區判定結果 */
export async function createVenue(req: CreateVenueRequest): Promise<CreatedVenue> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_create_venue', {
      p_venue: req.venue,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('新增場地', res);
  });
  return parseCreatedVenue(data);
}

export interface VenueListParams {
  /** 管理的縣市（一定要給，見 fetchDashboardStats） */
  countyCode: string;
  status: ListStatusFilter | null;
  needs: NeedsFilter | null;
  query: string;
  offset: number;
  limit?: number;
}

/** 管理員的場地清單（含草稿）：篩選、搜尋、分頁都在伺服器做 */
export async function listVenues(params: VenueListParams, signal?: AbortSignal): Promise<AdminVenueListPage> {
  const c = client();
  const query = clampVenueListQuery(params.query);
  const data = await requestQueue.run(async (s) => {
    const q = c.rpc('admin_list_venues', {
      p_county_code: params.countyCode,
      p_status: params.status,
      p_needs: params.needs,
      p_query: query || null,
      p_limit: params.limit ?? VENUE_LIST_PAGE_SIZE,
      p_offset: params.offset,
    });
    const res = (await (s ? q.abortSignal(s) : q)) as RpcResponse;
    return unwrapRpc('讀取場地清單', res, s);
  }, signal);
  return parseVenueListPage(data);
}

export interface StaleFactsParams {
  /** 管理的縣市（一定要給，見 fetchDashboardStats） */
  countyCode: string;
  factType: StaleFilter;
  offset: number;
  limit?: number;
}

/**
 * 待更新清單：已發佈場地裡該重新確認的事實，最久沒確認的在前。篩選與分頁都在伺服器做
 * （四類的數量不受篩選影響，篩選按鈕直接用）；哪些算要更新只由伺服器決定（與管理首頁的待更新數同一份）。
 */
export async function listStaleFacts(params: StaleFactsParams, signal?: AbortSignal): Promise<StaleFactsPage> {
  const c = client();
  const data = await requestQueue.run(async (s) => {
    const q = c.rpc('admin_stale_facts', {
      p_fact_type: params.factType,
      p_county_code: params.countyCode,
      p_limit: params.limit ?? STALE_FACTS_PAGE_SIZE,
      p_offset: params.offset,
    });
    const res = (await (s ? q.abortSignal(s) : q)) as RpcResponse;
    return unwrapRpc('讀取待更新清單', res, s);
  }, signal);
  return parseStaleFactsPage(data);
}

/** 新增營業時段：同一個交易內建立來源與時段 */
export async function addSession(req: AddSessionRequest): Promise<AddedSession> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_add_session', {
      p_venue_id: req.venueId,
      p_session: req.session,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('新增營業時段', res);
  });
  return parseAddedSession(data);
}

/**
 * 修改／結束營業時段（從某天起改、更正、結束營業）：同一個交易內關閉、刪掉或結束原本的時段，並建立新時段。
 * 帶打開表單時讀到的版本號：別人（或剛才網路斷線前送出的同一筆）先改過就擋下（PT409），已經更正過（原本的時段已刪掉）
 * 是 PT404；兩種都不會重複建立。結束營業一定要明確送 p_session: null（伺服器規定結束不能帶內容；
 * 少送這個參數，PostgREST 會找不到這個函式，PGRST202）。
 */
export async function replaceSession(req: ReplaceSessionRequest): Promise<ReplacedSession> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_replace_session', {
      p_session_id: req.sessionId,
      p_version: req.version,
      p_mode: req.mode,
      p_effective_from: req.effectiveFrom,
      p_session: req.session,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc(req.mode === 'end' ? '結束營業時段' : '修改營業時段', res);
  });
  return parseReplacedSession(data);
}

/** 新增攤位費：同一個交易內建立來源、方案與費用項目（依送出的順序） */
export async function addFeePlan(req: AddFeePlanRequest): Promise<AddedFeePlan> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_add_fee_plan', {
      p_venue_id: req.venueId,
      p_plan: req.plan,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('新增攤位費', res);
  });
  return parseAddedFeePlan(data);
}

/**
 * 修改攤位費方案（改價／更正）：同一個交易內關閉或刪掉原本的方案、建立新方案與費用項目。
 * 帶打開表單時讀到的版本號：別人（或剛才網路斷線前送出的同一筆）先改過就擋下（PT409），
 * 已經更正過（原本的方案已刪掉）是 PT404；兩種都不會重複建立。
 */
export async function replaceFeePlan(req: ReplaceFeePlanRequest): Promise<ReplacedFeePlan> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_replace_fee_plan', {
      p_plan_id: req.planId,
      p_version: req.version,
      p_mode: req.mode,
      p_effective_from: req.effectiveFrom,
      p_plan: req.plan,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('修改攤位費', res);
  });
  return parseReplacedFeePlan(data);
}

/**
 * 新增或更新招商資訊：同一個交易內建立來源與招商。更新帶版本號（打開表單時讀到的）：
 * 別人（或剛才網路斷線前送出的同一筆）先改過就擋下（PT409），不會蓋掉較新的內容。
 * 回傳伺服器實際存的值（含新的版本號）。
 */
export async function saveRecruitment(req: SaveRecruitmentRequest): Promise<Recruitment> {
  const c = client();
  const data = await requestQueue.run(async () => {
    if (req.mode === 'add') {
      const res = (await c.rpc('admin_add_recruitment', {
        p_venue_id: req.venueId,
        p_recruitment: req.recruitment,
        p_method: req.method,
        p_evidence_url: req.evidenceUrl,
      })) as RpcResponse;
      return unwrapRpc('新增招商資訊', res);
    }
    const res = (await c.rpc('admin_update_recruitment', {
      p_id: req.id,
      p_version: req.version,
      p_recruitment: req.recruitment,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('更新招商資訊', res);
  });
  return parseSavedRecruitment(data);
}

/**
 * 「仍正確」一筆：帶打開畫面時的版本號；內容不動，只換來源、可信度與確認時間（伺服器決定）。
 * 被改過、剛剛已經確認過、已經結束 → PT409（訊息是中文，畫面直接顯示）。
 */
export async function confirmFact(req: ConfirmFactRequest): Promise<ConfirmedFact> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_confirm_fact', {
      p_fact_type: req.factType,
      p_fact_id: req.id,
      p_version: req.version,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('確認仍正確', res);
  });
  return parseConfirmedFact(data);
}

/**
 * 修改場地基本資料：七個欄位整份送（沒有的送 null）；同一個交易內建立來源、換掉內容與確認時間。
 * 帶打開表單時讀到的場地版本號：別人（或剛才網路斷線前送出的同一筆、或剛按過「確認資料仍正確」）先改過就擋下
 * （PT409），不會蓋掉較新的內容。p_evidence_url 一定送（不是官方公告就送 null），參數組合固定，PostgREST 才找得到函式。
 */
export async function updateVenue(req: UpdateVenueRequest): Promise<UpdatedVenue> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_update_venue', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_venue: req.venue,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('修改場地基本資料', res);
  });
  return parseUpdatedVenue(data);
}

/**
 * 只改錯字（不算重新確認）：只送名稱、地址、管理單位三個鍵（沒有的送 null），不送確認方式——來源、可信度、
 * 確認時間維持原本的（APP_SPEC §5.3）。帶打開表單時讀到的場地版本號：被改過（或斷線前其實已經改好）→ PT409。
 */
export async function fixVenueTypo(req: FixVenueTypoRequest): Promise<UpdatedVenue> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_fix_venue_typo', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_venue: req.venue,
    })) as RpcResponse;
    return unwrapRpc('改正場地錯字', res);
  });
  return parseFixedVenueTypo(data);
}

/**
 * 別名與簡介（不算重新確認）：別名清單與簡介整份送（沒有別名送空陣列、沒有簡介送 null；兩個參數一定送，
 * 伺服器把少送的別名當錯誤，不會清光），不送確認方式——來源、可信度、確認時間維持原本的（APP_SPEC §5.3）。
 * 帶打開表單時讀到的場地版本號：被改過（或斷線前其實已經改好）→ PT409。
 */
export async function updateVenueAbout(req: UpdateVenueAboutRequest): Promise<UpdatedVenueAbout> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_update_venue_about', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_aliases: req.aliases,
      p_description: req.description,
    })) as RpcResponse;
    return unwrapRpc('修改別名與簡介', res);
  });
  return parseUpdatedVenueAbout(data);
}

/**
 * 發佈／改回草稿：只改狀態（不建立來源、不改確認時間）。帶管理頁讀到的場地版本號（被改過 → PT409）。
 * 位置是估計的、上層場地沒公開、還有公開的下層場地 → 伺服器擋下，訊息是中文、有那個場地的名稱與代碼；
 * 合法性未查證也可以發佈（ADR-0021）。
 */
export async function setVenueStatus(req: SetVenueStatusRequest): Promise<VenueStatusResult> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_set_venue_status', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_status: req.status,
    })) as RpcResponse;
    return unwrapRpc(req.status === 'published' ? '發佈場地' : '改回草稿', res);
  });
  return parseVenueStatusResult(data);
}

/**
 * 一次發佈草稿（最多 50 個，ADR-0014 補充二十二）：每個場地帶清單上讀到的版本號，伺服器逐個做「發佈這個場地」
 * 同一套檢查，各自成功或失敗、照送出的順序回傳。一次請求做完（不在手機上一個一個送：切到背景或斷線不會停在一半）。
 * 不自動重試：斷線時不知道伺服器做了沒，請他重新整理清單（見 adminError.ts）。
 */
export async function publishVenues(items: readonly PublishItemRequest[]): Promise<BulkPublishResult> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_publish_venues', {
      // 只送 id 與版本號（伺服器看到多的欄位不會用，但不送就不會誤會）
      p_items: items.map((i) => ({ id: i.id, version: i.version })),
    })) as RpcResponse;
    return unwrapRpc('一次發佈', res);
  });
  return parseBulkPublishResult(data, items);
}

/**
 * 下架：暫停營業／已歇業／恢復營業（APP_SPEC §4.10 第 5 項）。帶打開畫面時的版本號（被改過、連按兩次 → PT409）。
 * 確認方式必選、官方公告附網址：伺服器依確認方式建來源、確認時間＝現在（場地頁寫得出「某天確認暫停營業」）。
 * p_evidence_url 一定送（不是官方公告就送 null），與修改基本資料相同：參數組合固定，PostgREST 才找得到函式。
 * 草稿、已經是那個狀態 → 伺服器擋下（PT409，中文訊息）；合法性未查證也可以恢復營業（ADR-0021）。
 */
export async function setVenueOperatingStatus(req: SetOperatingStatusRequest): Promise<OperatingStatusResult> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_set_venue_operating_status', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_status: req.status,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc(req.status === 'published' ? '恢復營業' : '下架', res);
  });
  return parseOperatingStatusResult(data);
}

/**
 * 刪除建錯的場地（軟刪除＋原因；App 裡不能復原）。帶打開畫面時的版本號。
 * 還有公開的下層場地或合併到它的場地 → 伺服器擋下（PT409，訊息有那個場地的名稱與代碼）。
 */
export async function deleteVenue(req: DeleteVenueRequest): Promise<DeletedVenue> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_delete_venue', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_reason: req.reason,
    })) as RpcResponse;
    return unwrapRpc('刪除場地', res);
  });
  return parseDeletedVenue(data);
}

/**
 * 刪除建錯的營業時段、攤位費方案或招商（軟刪除＋原因；App 裡不能復原）。帶打開畫面時的版本號：
 * 別人先改過（例：剛按過確認仍正確）→ PT409；那一筆已經刪掉或更正過 → PT404。
 * 前後接著的期間不會自動延長（伺服器不猜誰接在誰後面，畫面先提醒；src/lib/adminDeleteFact.ts）。
 */
export async function deleteFact(req: DeleteFactRequest): Promise<DeletedFact> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_delete_fact', {
      p_fact_type: req.factType,
      p_fact_id: req.factId,
      p_version: req.version,
      p_reason: req.reason,
    })) as RpcResponse;
    return unwrapRpc('刪除資料', res);
  });
  return parseDeletedFact(data);
}

/**
 * 新增休市（春節、颱風、整修、節慶）：p_closure 四個鍵都送（last_day: null＝恢復日期未定；伺服器把少送的
 * last_day 當錯誤，不會當成一直休市）。確認方式必選、官方公告附網址：伺服器建成這段休市的資料來源。
 * 和同一場地還沒結束的休市重疊 → PT409（訊息寫出重疊的那一段）；斷線前其實已經新增好、再送一次也是這個訊息。
 * p_evidence_url 一定送（不是官方公告就送 null），參數組合固定，PostgREST 才找得到函式。
 */
export async function addClosure(req: AddClosureRequest): Promise<AddedClosure> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_add_closure', {
      p_venue_id: req.venueId,
      p_closure: req.closure,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('新增休市', res);
  });
  return parseAddedClosure(data);
}

/**
 * 取消一段還沒結束的休市（整列刪除，稽核紀錄留下整列舊內容；App 裡不能復原）。不帶版本號：休市建好就不會再改，
 * 同一個 id 永遠是同一段內容。已經取消（連按兩次）→ PT404「可能已經取消了」；已經結束 → PT400（留著當紀錄）。
 */
export async function deleteClosure(closureId: string): Promise<DeletedClosure> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_delete_closure', { p_closure_id: closureId })) as RpcResponse;
    return unwrapRpc('取消休市', res);
  });
  return parseDeletedClosure(data);
}

/**
 * 改位置（APP_SPEC §4.10 第 6 項）。帶打開畫面時的版本號（被改過、連按兩次 → PT409）。
 * 座標已在 App 四捨五入到小數 6 位（ADR-0014）；伺服器再檢查一次在臺灣範圍內，並依新位置重新判定行政區
 * （人工指定的行政區不動）。p_method／p_evidence_url 一定送（只修正標記送 null），參數組合固定，PostgREST 才找得到函式。
 * 回傳原本的座標：稽核紀錄對位置只存雜湊，改錯了要靠成功畫面顯示的原本座標改回去。
 */
export async function updateVenueLocation(req: UpdateVenueLocationRequest): Promise<VenueLocationResult> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_update_venue_location', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_lng: req.lng,
      p_lat: req.lat,
      p_location_method: req.locationMethod,
      p_mode: req.mode,
      p_method: req.method,
      p_evidence_url: req.evidenceUrl,
    })) as RpcResponse;
    return unwrapRpc('改位置', res);
  });
  return parseVenueLocationResult(data);
}

/**
 * 「位置沒錯」：位置在行政區界外、系統歸到最近的區時，確認位置與區都沒錯（首頁不再提醒）。
 * 帶管理頁讀到的版本號；已經確認過 → PT409「不用確認了」。
 */
export async function acceptVenueLocation(req: AcceptVenueLocationRequest): Promise<AcceptedLocation> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_accept_venue_location', {
      p_venue_id: req.venueId,
      p_version: req.version,
    })) as RpcResponse;
    return unwrapRpc('確認位置', res);
  });
  return parseAcceptedLocation(data);
}

/**
 * 「改行政區」畫面的資料（只讀）：場地目前的區、位置 2 公里內可以指定的區、依位置自動判定會是哪一區。
 * 草稿也讀得到；場地已刪除或合併 → PT404。
 */
export async function getVenueDistrictOptions(venueId: string, signal?: AbortSignal): Promise<VenueDistrictOptions> {
  const c = client();
  const data = await requestQueue.run(async (s) => {
    const q = c.rpc('admin_venue_district_options', { p_venue_id: venueId });
    const res = (await (s ? q.abortSignal(s) : q)) as RpcResponse;
    return unwrapRpc('讀取行政區', res, s);
  }, signal);
  return parseVenueDistrictOptions(data);
}

/**
 * 場地的定位方式與誤差（是不是估計的位置，ADR-0014 補充二十四）：場地詳細資料的視圖（v_venue_cards）沒有這兩欄，
 * 直接讀 venues 的這一筆（兩欄都開放讀取；草稿只有管理員讀得到，由 RLS 把關）。只讀明列的欄位。
 */
export async function getVenueLocationInfo(venueId: string, signal?: AbortSignal): Promise<VenueLocationInfo | null> {
  const c = client();
  const data = await requestQueue.run(async (s) => {
    const base = c.from('venues').select('location_method, location_accuracy_m').eq('id', venueId);
    const res = (await (s ? base.abortSignal(s) : base).maybeSingle()) as RpcResponse;
    return unwrapRpc('讀取場地的位置', res, s);
  }, signal);
  return parseVenueLocationInfo(data);
}

/**
 * 改行政區：districtCode 是 8 碼代碼＝人工指定（清掉「位置要確認」）；null＝改回依位置自動判定。
 * 帶打開畫面時的版本號（被改過、連按兩次 → PT409）。p_district_code 一定送（改回自動送 null），
 * 參數組合固定，PostgREST 才找得到函式。能不能選那一區由伺服器重算（2 公里內），不信任畫面上的清單。
 */
export async function setVenueDistrict(req: SetVenueDistrictRequest): Promise<VenueDistrictResult> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_set_venue_district', {
      p_venue_id: req.venueId,
      p_version: req.version,
      p_district_code: req.districtCode,
    })) as RpcResponse;
    return unwrapRpc('改行政區', res);
  });
  return parseVenueDistrictResult(data);
}

/** 「仍正確」多筆：一筆一筆送，每筆結果都回傳（規則見 src/lib/confirmFacts.ts 的 runConfirmBatch） */
export function confirmFacts(requests: readonly ConfirmFactRequest[]): Promise<ConfirmOutcome[]> {
  return runConfirmBatch(requests, confirmFact);
}

// ---------------------------------------------------------------------------
// CSV 匯入（APP_SPEC §4.10 第 7 項；斷線時怎麼接著做見 src/lib/adminImport.ts）
// ---------------------------------------------------------------------------

export interface StartImportRequest {
  entityType: ImportEntityType;
  fileName: string | null;
  source: ImportSource;
}

/**
 * 開始匯入：同一個交易建立資料來源與批次。斷線時可能已經建好一個沒有資料的批次，
 * 會出現在「最近的匯入」，按「放棄」刪掉（adminError 的 networkStartImport 有說明）。
 */
export async function startImport(req: StartImportRequest): Promise<StartedImport> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_start_import', {
      p_entity_type: req.entityType,
      p_file_name: req.fileName,
      p_source: req.source,
    })) as RpcResponse;
    return unwrapRpc('開始匯入', res);
  });
  return parseStartedImport(data);
}

/** 上傳一批（≤ 200 列，一批是一個交易）。重送時「列號重複」（23505）由 continueImport 當成已經上傳 */
export async function importRows(batchId: string, rows: readonly ImportRowPayload[]): Promise<void> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_import_rows', { p_batch_id: batchId, p_rows: rows })) as RpcResponse;
    return unwrapRpc('上傳匯入資料', res);
  });
  checkImportedCount(data, rows.length);
}

/**
 * 套用：伺服器只處理還沒處理的列（每次最多 maxRows 列，三種資料各自的數字在 IMPORT_BATCH_ROWS；
 * 伺服器上限 IMPORT_APPLY_ROWS），重送是安全的；已經結束 → PT409
 */
export async function applyImportBatch(batchId: string, maxRows: number = IMPORT_APPLY_ROWS): Promise<ApplyResult> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_apply_import_batch', {
      p_batch_id: batchId,
      p_max_rows: Math.min(Math.max(Math.trunc(maxRows), 1), IMPORT_APPLY_ROWS),
    })) as RpcResponse;
    return unwrapRpc('匯入', res);
  });
  return parseApplyResult(data);
}

/** 匯入結果：統計與錯誤列（依列號，最多 IMPORT_ERROR_LIMIT 筆） */
export async function getImportBatch(batchId: string, signal?: AbortSignal): Promise<ImportBatchDetail> {
  const c = client();
  const data = await requestQueue.run(async (s) => {
    const q = c.rpc('admin_get_import_batch', { p_batch_id: batchId, p_error_limit: IMPORT_ERROR_LIMIT });
    const res = (await (s ? q.abortSignal(s) : q)) as RpcResponse;
    return unwrapRpc('讀取匯入結果', res, s);
  }, signal);
  return parseImportBatchDetail(data);
}

/** 「最近的匯入」：新到舊（只有統計與檔名，沒有資料列內容） */
export async function listImportBatches(signal?: AbortSignal): Promise<ImportBatchSummary[]> {
  const c = client();
  const data = await requestQueue.run(async (s) => {
    const q = c.rpc('admin_list_import_batches', { p_limit: IMPORT_HISTORY_LIMIT });
    const res = (await (s ? q.abortSignal(s) : q)) as RpcResponse;
    return unwrapRpc('讀取最近的匯入', res, s);
  }, signal);
  return parseImportBatches(data);
}

/**
 * 放棄匯入：還沒開始套用 → 整個刪掉；套用到一半 → 剩下的列不匯入（已新增的場地留著）。
 * 已經結束 → PT409；已經刪掉 → PT404（adminError 的 networkCancelImport 說明這兩個代表剛才其實成功了）。
 */
export async function cancelImportBatch(batchId: string): Promise<CancelResult> {
  const c = client();
  const data = await requestQueue.run(async () => {
    const res = (await c.rpc('admin_cancel_import_batch', { p_batch_id: batchId })) as RpcResponse;
    return unwrapRpc('放棄匯入', res);
  });
  return parseCancelResult(data);
}

const EXPORT_RPC: Readonly<Record<ExportKind, string>> = {
  overview: 'admin_export_overview',
  counties: 'admin_export_county_summary',
  venues: 'admin_export_venues',
  sessions: 'admin_export_sessions',
  fees: 'admin_export_fee_plans',
};

/**
 * CSV 匯出的一頁：after＝上一頁回傳的 next（第一頁 null）。只讀、經 requestQueue；可取消（停止匯出、離開畫面）。
 * 示意資料、已刪除與已合併的場地伺服器不回；沒有 admin 角色或沒有 aal2 → PT403。
 */
export async function fetchExportPage(kind: ExportKind, after: string | null, signal?: AbortSignal): Promise<ExportPage> {
  const c = client();
  const data = await requestQueue.run(async (s) => {
    const q = c.rpc(EXPORT_RPC[kind], { p_after: after, p_limit: EXPORT_KINDS[kind].pageSize });
    const res = (await (s ? q.abortSignal(s) : q)) as RpcResponse;
    return unwrapRpc(`匯出${EXPORT_KINDS[kind].label}`, res, s);
  }, signal);
  return parseExportPage(kind, data);
}
