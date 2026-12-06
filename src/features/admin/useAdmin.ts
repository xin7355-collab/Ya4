/**
 * 管理模式的資料（TanStack Query）：管理首頁統計、新增場地、場地清單、場地管理頁、新增與修改營業時段、
 * 新增與修改攤位費、新增與更新招商資訊、「仍正確」、待更新清單、修改場地基本資料、別名與簡介、發佈／改回草稿、
 * 一次發佈草稿（草稿清單＋送出）、下架（暫停營業／已歇業／恢復營業、刪除建錯的場地）、刪除建錯的營業時段／攤位費方案／招商、改位置（含「位置沒錯」）、
 * 改行政區。
 * 只給 iOS／Android 的管理畫面使用。
 *
 * - queryKey 放在 'staff' 底下：不在持久化白名單（不寫進手機，草稿也不會留在手機上），登出時連同登入狀態
 *   一起清掉（useStaffActions 的 signOut、queryClient 的 bindCacheToAuth）
 * - 讀取：30 秒內回到畫面不重抓；重試沿用 queryClient 的共用規則（只重試網路錯誤與 5xx、指數退避）
 * - 新增（場地、時段、攤位費、招商）、修改（時段、攤位費、場地基本資料、別名與簡介、位置、行政區）、更新招商、「仍正確」、
 *   發佈／改回草稿、一次發佈草稿、
 *   下架與刪除建錯的資料：不重試（不是冪等操作）；
 *   成功後重新整理管理模式的資料（首頁統計、清單、
 *   待更新清單、管理頁）
 *   與公開資料（地圖、區域頁的時段分類、場地頁、搜尋），新資料才看得到；登入狀態（staff 的 step／roles）不必重讀
 * - 場地管理頁讀場地詳細資料用公開頁同一個 repository（管理員的 RLS 看得到草稿），但 key 在 'staff' 底下
 */
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import { STAFF_QUERY_KEY } from '@/features/account/useStaff';
import { BULK_PUBLISH_PAGE_SIZE, type PublishItemRequest } from '@/lib/adminBulkPublish';
import type { AddClosureRequest } from '@/lib/adminClosure';
import type { DeleteFactRequest } from '@/lib/adminDeleteFact';
import { mergeStaleFactsPages, nextStaleFactsOffset, type StaleFilter } from '@/lib/adminStaleFacts';
import type { DeleteVenueRequest, SetOperatingStatusRequest } from '@/lib/adminTakedown';
import type { CreateVenueRequest } from '@/lib/adminVenue';
import type { UpdateVenueAboutRequest } from '@/lib/adminVenueAbout';
import type { FixVenueTypoRequest, SetVenueStatusRequest, UpdateVenueRequest } from '@/lib/adminVenueEdit';
import type { SetVenueDistrictRequest } from '@/lib/adminVenueDistrict';
import type { AcceptVenueLocationRequest, UpdateVenueLocationRequest } from '@/lib/adminVenueLocation';
import {
  mergeVenueListPages,
  nextVenueListOffset,
  type ListStatusFilter,
  type NeedsFilter,
} from '@/lib/adminVenueList';
import type { ConfirmFactRequest } from '@/lib/confirmFacts';
import type { AddFeePlanRequest } from '@/lib/feeInput';
import type { ReplaceFeePlanRequest } from '@/lib/feeReplace';
import type { SaveRecruitmentRequest } from '@/lib/recruitmentInput';
import type { AddSessionRequest } from '@/lib/sessionInput';
import type { ReplaceSessionRequest } from '@/lib/sessionReplace';
import {
  TAICHUNG_COUNTY_CODE,
  acceptVenueLocation,
  addClosure,
  addFeePlan,
  addSession,
  confirmFacts,
  createVenue,
  deleteClosure,
  deleteFact,
  deleteVenue,
  fetchDashboardStats,
  fixVenueTypo,
  getVenueDistrictOptions,
  getVenueLocationInfo,
  listStaleFacts,
  listVenues,
  publishVenues,
  replaceFeePlan,
  replaceSession,
  saveRecruitment,
  setVenueDistrict,
  setVenueOperatingStatus,
  setVenueStatus,
  updateVenue,
  updateVenueAbout,
  updateVenueLocation,
} from '@/services/admin/adminApi';
import { getVenueRepository } from '@/services/repositories';
import { isSupabaseConfigured } from '@/services/supabase/client';

export const ADMIN_QUERY_KEY = [...STAFF_QUERY_KEY, 'admin'] as const;

export function dashboardQueryKey(countyCode: string) {
  return [...ADMIN_QUERY_KEY, 'dashboard', countyCode] as const;
}

export interface VenueListFilters {
  status: ListStatusFilter | null;
  needs: NeedsFilter | null;
  /** 已 debounce 的搜尋字 */
  query: string;
  countyCode?: string;
}

export function venueListQueryKey(f: VenueListFilters) {
  return [
    ...ADMIN_QUERY_KEY,
    'venues',
    f.countyCode ?? TAICHUNG_COUNTY_CODE,
    f.status ?? 'all',
    f.needs ?? 'all',
    f.query.trim(),
  ] as const;
}

/** 一次發佈的草稿清單（一頁 50 個，和場地清單的 30 個分開存：分頁的位置才不會混在一起） */
export function publishDraftsQueryKey(countyCode: string = TAICHUNG_COUNTY_CODE) {
  return [...ADMIN_QUERY_KEY, 'publish-drafts', countyCode] as const;
}

export function staleFactsQueryKey(factType: StaleFilter, countyCode: string = TAICHUNG_COUNTY_CODE) {
  return [...ADMIN_QUERY_KEY, 'stale', countyCode, factType ?? 'all'] as const;
}

export function adminVenueQueryKey(id: string) {
  return [...ADMIN_QUERY_KEY, 'venue', id] as const;
}

export function venueDistrictQueryKey(id: string) {
  return [...ADMIN_QUERY_KEY, 'venue-district', id] as const;
}

export function venueLocationInfoQueryKey(id: string, version: number | null) {
  return [...ADMIN_QUERY_KEY, 'venue-location-info', id, version] as const;
}

/** 新增成功後：管理模式的資料全部重讀，公開資料（非 staff）標成過期 */
function invalidateAfterWrite(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ADMIN_QUERY_KEY });
  void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== STAFF_QUERY_KEY[0] });
}

export function useDashboardStats(enabled: boolean, countyCode: string = TAICHUNG_COUNTY_CODE) {
  return useQuery({
    queryKey: dashboardQueryKey(countyCode),
    queryFn: ({ signal }) => fetchDashboardStats(countyCode, signal),
    enabled: enabled && isSupabaseConfigured,
    staleTime: 30_000,
  });
}

export function useCreateVenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: CreateVenueRequest) => createVenue(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/** 場地清單（一次 30 筆，按「載入更多」才讀下一頁） */
export function useAdminVenueList(enabled: boolean, filters: VenueListFilters) {
  const query = useInfiniteQuery({
    queryKey: venueListQueryKey(filters),
    queryFn: ({ pageParam, signal }) =>
      listVenues(
        {
          countyCode: filters.countyCode,
          status: filters.status,
          needs: filters.needs,
          query: filters.query,
          offset: pageParam,
        },
        signal,
      ),
    initialPageParam: 0,
    getNextPageParam: nextVenueListOffset,
    enabled: enabled && isSupabaseConfigured,
    staleTime: 30_000,
  });
  const items = useMemo(() => mergeVenueListPages(query.data?.pages ?? []), [query.data]);
  const total = query.data?.pages[0]?.total ?? null;
  return { ...query, items, total };
}

/**
 * 一次發佈的草稿清單：場地清單的草稿篩選，一次 50 個（一次最多發佈 50 個，全選一頁剛好送得完）。
 * key 在 ADMIN_QUERY_KEY 底下：發佈（不管成功失敗）、在場地管理頁改過之後都會重讀，發佈了的就不在清單上了。
 */
export function useDraftVenues(enabled: boolean, countyCode: string = TAICHUNG_COUNTY_CODE) {
  const query = useInfiniteQuery({
    queryKey: publishDraftsQueryKey(countyCode),
    queryFn: ({ pageParam, signal }) =>
      listVenues(
        { countyCode, status: 'draft', needs: null, query: '', offset: pageParam, limit: BULK_PUBLISH_PAGE_SIZE },
        signal,
      ),
    initialPageParam: 0,
    getNextPageParam: nextVenueListOffset,
    enabled: enabled && isSupabaseConfigured,
    staleTime: 30_000,
  });
  const items = useMemo(() => mergeVenueListPages(query.data?.pages ?? []), [query.data]);
  const total = query.data?.pages[0]?.total ?? null;
  return { ...query, items, total };
}

/**
 * 待更新清單（一次 30 筆，按「載入更多」才讀下一頁）。
 * key 在 ADMIN_QUERY_KEY 底下：在場地管理頁確認或修改之後（invalidateAfterWrite），回到清單就是最新的。
 * counts（四類數量）與 dueDays（各類的線）取第一頁的：不受篩選、分頁影響。
 * 換類別時，新類別讀到之前沿用上一個類別的結果當暫時資料（isPlaceholderData）：篩選按鈕上的數量不會先消失再出現；
 * 暫時資料的 items 是上一個類別的，畫面要先顯示骨架、不能拿來列（讀失敗時暫時資料會撤掉，改顯示錯誤）。
 */
export function useStaleFacts(enabled: boolean, factType: StaleFilter, countyCode: string = TAICHUNG_COUNTY_CODE) {
  const query = useInfiniteQuery({
    queryKey: staleFactsQueryKey(factType, countyCode),
    queryFn: ({ pageParam, signal }) => listStaleFacts({ countyCode, factType, offset: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextStaleFactsOffset,
    enabled: enabled && isSupabaseConfigured,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const items = useMemo(() => mergeStaleFactsPages(query.data?.pages ?? []), [query.data]);
  const first = query.data?.pages[0];
  return { ...query, items, total: first?.total ?? null, counts: first?.counts ?? null, dueDays: first?.dueDays ?? null };
}

/** 場地管理頁：場地與它的時段、攤位費、招商（含草稿；管理員才讀得到草稿） */
export function useAdminVenue(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: adminVenueQueryKey(id ?? ''),
    queryFn: ({ signal }) => getVenueRepository().getVenue(id ?? '', { signal }),
    enabled: enabled && Boolean(id) && isSupabaseConfigured,
    staleTime: 30_000,
  });
}

export function useAddSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: AddSessionRequest) => addSession(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 修改／結束營業時段（從某天起改、更正、結束營業）。不自動重試：網路斷線時伺服器可能其實已經改好了，
 * 再送一次會被版本號擋下（PT409）或找不到原本的時段（PT404），由畫面說明（adminErrorInfo 'replace_session'）。
 */
export function useReplaceSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: ReplaceSessionRequest) => replaceSession(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

export function useAddFeePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: AddFeePlanRequest) => addFeePlan(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 修改攤位費方案（改價／更正）。不自動重試：網路斷線時伺服器可能其實已經改好了，
 * 再送一次會被版本號擋下（PT409）或找不到原本的方案（PT404），由畫面說明（adminErrorInfo 'replace_fee'）。
 */
export function useReplaceFeePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: ReplaceFeePlanRequest) => replaceFeePlan(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/** 新增或更新招商資訊（req.mode 決定）；更新被擋（PT409）時畫面請人回管理頁重新整理 */
export function useSaveRecruitment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: SaveRecruitmentRequest) => saveRecruitment(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 「仍正確」（一次可以多筆）：每筆結果都在回傳裡，不會因為其中一筆失敗就丟錯。
 * 不管結果如何都重新整理（onSettled）：有確認好的要看到新的確認日期；失敗的版本號可能也變了。
 */
export function useConfirmFacts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requests: readonly ConfirmFactRequest[]) => confirmFacts(requests),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 修改場地基本資料。不自動重試：網路斷線時伺服器可能其實已經改好了，再送一次會被版本號擋下（PT409），
 * 由畫面說明（adminErrorInfo 'update_venue'）。
 */
export function useUpdateVenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: UpdateVenueRequest) => updateVenue(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 只改錯字（不算重新確認）。不自動重試（理由同上：斷線時可能其實已經改好，重送會被版本號擋下，
 * 錯誤訊息與修改基本資料相同，adminErrorInfo 'update_venue'）。
 */
export function useFixVenueTypo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: FixVenueTypoRequest) => fixVenueTypo(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 別名與簡介（不算重新確認）。不自動重試（理由同上：斷線時可能其實已經改好，重送會被版本號擋下；
 * 錯誤訊息與修改基本資料相同，adminErrorInfo 'update_venue'，兩個畫面的送出按鈕都是「儲存修改」）。
 */
export function useUpdateVenueAbout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: UpdateVenueAboutRequest) => updateVenueAbout(req),
    retry: false,
    onSuccess: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 發佈／改回草稿。不自動重試（理由同上）。不管結果如何都重新整理（onSettled）：網路斷線時可能其實已經改好了、
 * 被擋下（PT409）時版本號或狀態也可能變了，管理頁要顯示伺服器上真正的狀態，下一次按才會帶對的版本號。
 */
export function useSetVenueStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: SetVenueStatusRequest) => setVenueStatus(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 一次發佈草稿。不自動重試（斷線時不知道伺服器做了沒，見 adminError.ts）。不管結果如何都重新整理（onSettled）：
 * 發佈了的要從草稿清單消失、出現在公開的地圖與搜尋；沒發佈的版本號可能也變了，下一次勾選才會帶對的版本號。
 */
export function usePublishVenues() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (items: readonly PublishItemRequest[]) => publishVenues(items),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 下架：暫停營業／已歇業／恢復營業。不自動重試（斷線時可能其實已經改好，重送會被版本號擋下，
 * adminErrorInfo 'set_operating_status' 會說明）。不管成功失敗都重新整理（同發佈／改回草稿）：
 * 回到場地管理頁時看到的是伺服器上的狀態，不是按之前的。
 */
export function useSetVenueOperatingStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: SetOperatingStatusRequest) => setVenueOperatingStatus(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 刪除建錯的場地。不自動重試（斷線時可能其實已經刪掉，重送會是「找不到這個場地」，
 * adminErrorInfo 'delete_venue' 會說明）。不管成功失敗都重新整理：其實已經刪掉的話，畫面會改成「找不到這個場地」。
 */
export function useDeleteVenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: DeleteVenueRequest) => deleteVenue(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 刪除建錯的營業時段、攤位費方案或招商。不自動重試（斷線時可能其實已經刪掉，重送會是「找不到這個…（可能已經刪除）」，
 * adminErrorInfo 'delete_fact' 會說明）。不管成功失敗都重新整理：場地管理頁的清單、資料完整度、場地清單的「缺」，
 * 與公開的場地頁、地圖、找攤位一起更新。
 */
export function useDeleteFact() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: DeleteFactRequest) => deleteFact(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 新增休市。不自動重試（斷線時可能其實已經新增好，重送會被「和已經登錄的休市重疊」擋下，adminErrorInfo 'add_closure'
 * 會說明）。不管成功失敗都重新整理：斷線但其實已經新增好時，表單用重新讀到的清單就會提醒重疊；
 * 公開的場地頁（近期休市、今天休市）也一起更新。
 */
export function useAddClosure() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: AddClosureRequest) => addClosure(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 取消一段休市。不自動重試（斷線時可能其實已經取消，重送會是「找不到這段休市（可能已經取消了）」，
 * adminErrorInfo 'delete_closure' 會說明）。不管成功失敗都重新整理場地管理頁與公開的場地頁。
 */
export function useDeleteClosure() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (closureId: string) => deleteClosure(closureId),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 改位置。不自動重試（斷線時可能其實已經改好，重送會被版本號擋下，adminErrorInfo 'update_location' 會說明）。
 * 不管成功失敗都重新整理（同下架）：回到場地管理頁看到的是伺服器上的位置與行政區；
 * 公開資料（地圖點位、區域頁、場地頁）也一起標成過期，搬到別區的場地才會出現在新的區。
 */
export function useUpdateVenueLocation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: UpdateVenueLocationRequest) => updateVenueLocation(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 「位置沒錯」（位置在區界外、系統歸到最近的區時）。不自動重試；不管成功失敗都重新整理：
 * 其實已經確認好的話，管理頁的提醒會消失（重送會是「不用確認了」，adminErrorInfo 'accept_location' 會說明）。
 */
export function useAcceptVenueLocation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: AcceptVenueLocationRequest) => acceptVenueLocation(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}

/**
 * 場地的定位方式與誤差（是不是估計的位置）：只有「位置要確認」的場地才讀（其他場地用不到，不多一個請求）。
 * 版本號放在 key 裡：改位置、「位置沒錯」、改行政區之後場地重讀、版本號變了，就讀新的。
 */
export function useVenueLocationInfo(id: string | undefined, version: number | null, enabled: boolean) {
  return useQuery({
    queryKey: venueLocationInfoQueryKey(id ?? '', version),
    queryFn: ({ signal }) => getVenueLocationInfo(id ?? '', signal),
    enabled: enabled && Boolean(id) && isSupabaseConfigured,
    staleTime: 30_000,
  });
}

/**
 * 「改行政區」的選項：目前的區、場地位置附近可以指定的區、改回依位置自動判定會是哪一區。
 * 放在 ADMIN_QUERY_KEY 底下：畫面開著的時候，任何管理寫入（含改位置、改行政區）之後都會重讀。
 * - refetchOnMount: 'always'：只有改行政區的畫面在看這個查詢。畫面關掉之後的管理寫入（改位置、「位置沒錯」）
 *   只會把它標成過期、不會重讀，快取裡的版本號與附近的區還是上次打開時的；30 秒內再打開也一樣要重讀。
 *   畫面只用這一輪讀到的（src/lib/adminVenueDistrict.ts 的 districtLoadView）。
 */
export function venueDistrictQueryOptions(id: string | undefined, enabled: boolean) {
  return queryOptions({
    queryKey: venueDistrictQueryKey(id ?? ''),
    queryFn: ({ signal }) => getVenueDistrictOptions(id ?? '', signal),
    enabled: enabled && Boolean(id) && isSupabaseConfigured,
    staleTime: 30_000,
    refetchOnMount: 'always',
  });
}

export function useVenueDistrictOptions(id: string | undefined, enabled: boolean) {
  return useQuery(venueDistrictQueryOptions(id, enabled));
}

/**
 * 改行政區（人工指定，或改回依位置自動判定）。不自動重試（斷線時可能其實已經改好，重送會被版本號擋下，
 * adminErrorInfo 'set_district' 會說明）。不管成功失敗都重新整理（同改位置）：攤販在新的區才找得到這個場地，
 * 公開資料（區域頁、地圖、場地頁、搜尋）也一起標成過期。
 */
export function useSetVenueDistrict() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: SetVenueDistrictRequest) => setVenueDistrict(req),
    retry: false,
    onSettled: () => invalidateAfterWrite(queryClient),
  });
}
