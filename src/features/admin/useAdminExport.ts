/**
 * CSV 匯出（TanStack Query 的 mutation）：一次匯出一種資料（場地、營業時段、攤位費），讀一頁、寫一頁。
 * 只給 iOS／Android 的管理畫面使用；規則在 src/lib/adminExport.ts。
 *
 * - 只讀資料：完成後不必重讀任何查詢（沒有改到東西）
 * - mutation 本身不重試：每一頁的重試在 runExport 裡（網路錯誤、5xx 每頁重試 3 次）；
 *   mutation 再重試會從第一頁整份重讀、蓋掉寫到一半的檔案，又多用一倍的請求數
 * - 停止用 AbortSignal（AbortController 由畫面持有：按「停止」或離開畫面時取消，排隊中與進行中的請求一起取消）
 */
import { useMutation } from '@tanstack/react-query';

import {
  runExport,
  type ExportKind,
  type ExportProgress,
  type ExportResult,
  type ExportSink,
} from '@/lib/adminExport';
import { fetchExportPage } from '@/services/admin/adminApi';

export interface RunExportVariables {
  kind: ExportKind;
  sink: ExportSink;
  /** 匯出當天（台灣日期）：判斷現行、已結束，也用在檔名 */
  today: string;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}

export function useRunExport() {
  return useMutation<ExportResult, unknown, RunExportVariables>({
    mutationFn: ({ kind, sink, today, signal, onProgress }) =>
      runExport({
        kind,
        sink,
        today,
        signal,
        onProgress,
        fetchPage: (after, s) => fetchExportPage(kind, after, s),
      }),
    retry: false,
  });
}
