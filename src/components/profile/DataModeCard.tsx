/**
 * 「我的 → 資料模式」（APP_SPEC §4.9）：示意資料或正式資料，以及這支手機最後一次成功讀到場地資料的時間
 * （規則見 src/lib/lastDataUpdate.ts：取最新的一份、管理員查詢不算、從手機讀回的快取保留當初的時間）。
 * 網頁版的正式資料每天整理一次，改寫整理時間（useDataFilesTime.ts）。
 */
import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { Database } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { SectionHeader } from '@/components/common/SectionHeader';
import { useDataFilesTimeText } from '@/features/profile/useDataFilesTime';
import { useLastDataUpdateText } from '@/features/profile/useLastDataUpdate';
import { dataMode } from '@/services/repositories';
import type { DataMode } from '@/types/domain';

const MODE_TEXT: Readonly<Record<DataMode, { title: string; subtitle: string }>> = {
  mock: {
    title: '示意資料',
    subtitle: '尚未設定雲端資料庫，顯示內建的【示意】資料（虛構，僅供介面展示）。',
  },
  supabase: { title: '正式資料', subtitle: '已連線雲端資料庫，只顯示已發佈的資料。' },
  files: {
    title: '正式資料',
    subtitle: '網頁版的資料每天整理一次，不是即時的。招商有沒有截止，照你打開網頁的時間判斷。',
  },
};

export function DataModeCard() {
  const lastUpdate = useLastDataUpdateText();
  const generatedAt = useDataFilesTimeText();
  const { title, subtitle } = MODE_TEXT[dataMode];
  return (
    <Card>
      <SectionHeader title="資料模式" />
      <ListRow
        icon={Database}
        title={title}
        subtitle={subtitle}
        footer={
          <AppText variant="caption" color="textSecondary">
            {dataMode === 'files' ? generatedAt : lastUpdate}
          </AppText>
        }
      />
    </Card>
  );
}
