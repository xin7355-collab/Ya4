/**
 * 管理員登入的狀態與動作（TanStack Query）。只給 iOS／Android 的檔案匯入（*.native.tsx）；網頁版不會執行到這裡。
 *
 * - 登入狀態（signed-out／enroll／challenge／ready）以 Supabase 的 session 為準，每次讀都向 Supabase 確認。
 * - 這些查詢不會被持久化：queryClient 的白名單不含 'staff'，而且有登入 session 時本來就不持久化任何查詢；
 *   登出或換帳號時 bindCacheToAuth 會清空快取（src/services/query/queryClient.ts）。
 * - 登入狀態改變（含 token 更新失敗被登出）時重新讀取。依 Supabase 文件，不在 onAuthStateChange 的回呼裡
 *   直接呼叫其他 Supabase 方法（可能卡死），改用 setTimeout 排到回呼結束後。
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import type { StaffStep } from '@/lib/staffAuth';
import {
  fetchMyRoles,
  loadStaffStep,
  signInStaff,
  signOutStaff,
  startTotpEnrollment,
  verifyTotp,
} from '@/services/auth/staffAuth';
import { STAFF_QUERY_ROOT } from '@/services/query/queryClient';
import { getSupabase, isSupabaseConfigured } from '@/services/supabase/client';

/** 管理員查詢的 queryKey 開頭；第一段放在 queryClient（「清除快取」不動這些查詢，公開頁面不必匯入這個檔案） */
export const STAFF_QUERY_KEY = [STAFF_QUERY_ROOT] as const;
const STEP_KEY = [...STAFF_QUERY_KEY, 'step'] as const;
const ROLES_KEY = [...STAFF_QUERY_KEY, 'roles'] as const;

function useAuthStateSync() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const client = getSupabase();
    if (!client) return;
    const { data } = client.auth.onAuthStateChange(() => {
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: STAFF_QUERY_KEY }), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient]);
}

/** 目前登入到哪一步。登入相關的錯誤不自動重試：直接顯示中文說明與「再試一次」 */
export function useStaffStep() {
  useAuthStateSync();
  return useQuery<StaffStep>({
    queryKey: STEP_KEY,
    queryFn: loadStaffStep,
    enabled: isSupabaseConfigured,
    retry: false,
    staleTime: 0,
  });
}

/** 角色與實際權限（my_roles()）；只在完成兩步驟驗證後讀 */
export function useMyRoles(enabled: boolean) {
  return useQuery({
    queryKey: ROLES_KEY,
    queryFn: fetchMyRoles,
    enabled: enabled && isSupabaseConfigured,
    retry: false,
    staleTime: 60_000,
  });
}

export function useStaffActions() {
  const queryClient = useQueryClient();
  const applyStep = (step: StaffStep) => {
    queryClient.setQueryData(STEP_KEY, step);
    void queryClient.invalidateQueries({ queryKey: ROLES_KEY });
  };
  return {
    signIn: useMutation({
      mutationFn: (v: { email: string; password: string }) => signInStaff(v.email, v.password),
      onSuccess: applyStep,
    }),
    enroll: useMutation({ mutationFn: startTotpEnrollment }),
    verify: useMutation({
      mutationFn: (v: { factorId: string; code: string }) => verifyTotp(v.factorId, v.code),
      onSuccess: applyStep,
    }),
    signOut: useMutation({
      mutationFn: signOutStaff,
      onSettled: () => {
        queryClient.setQueryData<StaffStep>(STEP_KEY, { kind: 'signed-out' });
        queryClient.removeQueries({ queryKey: ROLES_KEY });
      },
    }),
  };
}
