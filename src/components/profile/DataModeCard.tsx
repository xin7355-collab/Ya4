/**
 * 「我的 → 資料模式」（APP_SPEC §4.9）：示意資料或正式資料，以及這支手機最後一次成功讀到場地資料的時間
 * （規則見 src/lib/lastDataUpdate.ts：取最新的一份、管理員查詢不算、從手機讀回的快取保留當初的時間）。
 */
import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { Database } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { SectionHeader } from '@/components/common/SectionHeader';
import { useLastDataUpdateText } from '@/features/profile/useLastDataUpdate';
import { dataMode } from '@/services/repositories';

export function DataModeCard() {
  const lastUpdate = useLastDataUpdateText();
  return (
    <Card>
      <SectionHeader title="資料模式" />
      <ListRow
        icon={Database}
        title={dataMode === 'mock' ? '示意資料' : '正式資料'}
        subtitleLines={0}
        subtitle={
          dataMode === 'mock'
            ? '尚未設定雲端資料庫，顯示內建的【示意】資料（虛構，僅供介面展示）。'
            : '已連線雲端資料庫，只顯示已發佈的資料。'
        }
        footer={
          <AppText variant="caption" color="textSecondary">
            {lastUpdate}
          </AppText>
        }
      />
    </Card>
  );
}
