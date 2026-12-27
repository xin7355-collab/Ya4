/**
 * 「我的 → 資料模式」：網頁版（ADR-0022）的資料是什麼時候整理的。
 * 網頁版每天才換一次資料，「這支手機幾點讀到的」會讓人以為是剛剛的資料，所以改寫整理時間。
 */
import { useDataFilesGeneratedAt } from '@/hooks/useDataFilesGeneratedAt';
import { formatTaipeiDateTime } from '@/lib/datetime';

export function useDataFilesTimeText(): string {
  const { data, isPending } = useDataFilesGeneratedAt();
  if (data) return `資料整理時間：${formatTaipeiDateTime(new Date(data).toISOString())}`;
  return isPending ? '資料整理時間：讀取中…' : '資料整理時間：讀不到，請檢查網路後再打開這一頁';
}
