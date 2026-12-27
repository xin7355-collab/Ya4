/**
 * 網頁版（ADR-0022）的資料檔是什麼時候整理的（毫秒）。其他版本讀的是即時資料，不查、永遠沒有值。
 * 用在「我的 → 資料模式」與每一頁的橫幅（資料太久沒有換新）；同一個查詢，一次只讀一個很小的檔。
 */
import { useQuery } from '@tanstack/react-query';

import { dataFilesGeneratedAt, dataMode } from '@/services/repositories';

export function useDataFilesGeneratedAt() {
  return useQuery({
    queryKey: ['data-files-generated-at'],
    queryFn: ({ signal }) => dataFilesGeneratedAt({ signal }),
    enabled: dataMode === 'files',
  });
}
