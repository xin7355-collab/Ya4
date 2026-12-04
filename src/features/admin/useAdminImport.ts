/**
 * CSV 匯入的資料（TanStack Query）：開始匯入、上傳與套用（可以從斷掉的地方接著做）、匯入結果、
 * 「最近的匯入」與放棄。只給 iOS／Android 的管理畫面使用。
 *
 * - queryKey 在 'staff' → 'admin' 底下（不寫進手機，登出時清掉），規則同 useAdmin.ts
 * - 開始、上傳與套用、放棄都不重試（不是冪等操作；斷線後靠伺服器的狀態接著做，見 src/lib/adminImport.ts）
 * - 匯入的場地都是草稿（公開頁看不到），所以只重讀管理模式的資料（首頁統計、清單、最近的匯入），
 *   不讓公開資料（地圖、搜尋）重抓，省免費方案的請求數；營業時段、攤位費會加到已發佈的場地（公開頁馬上看得到），
 *   公開資料也標成過期（和一筆一筆新增相同，useAdmin.ts invalidateAfterWrite）
 * - 中斷（網路斷線、伺服器擋下）時可能已經新增了一部分：成功或失敗都重讀
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { STAFF_QUERY_KEY } from '@/features/account/useStaff';
import { ADMIN_QUERY_KEY } from '@/features/admin/useAdmin';
import { continueImport, type ImportRowPayload, type ImportRun } from '@/lib/adminImport';
import {
  applyImportBatch,
  cancelImportBatch,
  getImportBatch,
  importRows,
  listImportBatches,
  startImport,
  type StartImportRequest,
} from '@/services/admin/adminApi';
import { isSupabaseConfigured } from '@/services/supabase/client';

export const IMPORTS_QUERY_KEY = [...ADMIN_QUERY_KEY, 'imports'] as const;

export function importBatchQueryKey(batchId: string) {
  return [...IMPORTS_QUERY_KEY, 'batch', batchId] as const;
}

/** 「最近的匯入」（新到舊 10 筆） */
export function useImportBatches(enabled: boolean) {
  return useQuery({
    queryKey: IMPORTS_QUERY_KEY,
    queryFn: ({ signal }) => listImportBatches(signal),
    enabled: enabled && isSupabaseConfigured,
    staleTime: 30_000,
  });
}

/** 匯入結果（統計與錯誤列）。批次 id 是 null 時不讀 */
export function useImportBatchDetail(batchId: string | null) {
  return useQuery({
    queryKey: importBatchQueryKey(batchId ?? ''),
    queryFn: ({ signal }) => getImportBatch(batchId ?? '', signal),
    enabled: !!batchId && isSupabaseConfigured,
    staleTime: 30_000,
  });
}

/** 開始匯入：建立資料來源與批次。斷線時可能已經建好空的批次，所以失敗也重讀「最近的匯入」 */
export function useStartImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: StartImportRequest) => startImport(req),
    retry: false,
    onSettled: () => queryClient.invalidateQueries({ queryKey: IMPORTS_QUERY_KEY }),
  });
}

export interface RunImportVariables {
  run: ImportRun<ImportRowPayload>;
  /** 每做完一步呼叫一次：畫面更新進度，也記下斷線時要從哪裡接著做 */
  onUpdate: (run: ImportRun<ImportRowPayload>) => void;
}

const RUNNER_API = { importRows, applyBatch: applyImportBatch };

/** 上傳與套用：從 run 目前的位置接著做到完 */
export function useRunImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ run, onUpdate }: RunImportVariables) => continueImport(run, RUNNER_API, onUpdate),
    retry: false,
    onSettled: (_data, _error, { run }) => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_QUERY_KEY });
      if (run.entityType !== 'venues') {
        void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== STAFF_QUERY_KEY[0] });
      }
    },
  });
}

/** 放棄（還沒開始套用 → 整個刪掉；套用到一半 → 剩下的不匯入） */
export function useCancelImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (batchId: string) => cancelImportBatch(batchId),
    retry: false,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ADMIN_QUERY_KEY }),
  });
}
