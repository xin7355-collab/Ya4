/**
 * 管理模式的資料（TanStack Query）：管理首頁統計、新增場地。只給 iOS／Android 的管理畫面使用。
 *
 * - queryKey 放在 'staff' 底下：不在持久化白名單（不寫進手機），登出時連同登入狀態一起清掉
 *   （useStaffActions 的 signOut、queryClient 的 bindCacheToAuth）
 * - 首頁統計：30 秒內回到畫面不重抓；重試沿用 queryClient 的共用規則（只重試網路錯誤與 5xx、指數退避）
 * - 新增場地：不重試（不是冪等操作）；成功後重新整理首頁統計與公開資料（地圖、清單、搜尋），
 *   新發佈的場地才看得到；登入狀態（staff 的 step／roles）不必重讀
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { STAFF_QUERY_KEY } from '@/features/account/useStaff';
import type { CreateVenueRequest } from '@/lib/adminVenue';
import { TAICHUNG_COUNTY_CODE, createVenue, fetchDashboardStats } from '@/services/admin/adminApi';
import { isSupabaseConfigured } from '@/services/supabase/client';

export const ADMIN_QUERY_KEY = [...STAFF_QUERY_KEY, 'admin'] as const;

export function dashboardQueryKey(countyCode: string) {
  return [...ADMIN_QUERY_KEY, 'dashboard', countyCode] as const;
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
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_QUERY_KEY });
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== STAFF_QUERY_KEY[0] });
    },
  });
}
