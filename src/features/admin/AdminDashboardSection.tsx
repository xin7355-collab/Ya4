/**
 * 管理首頁的統計區塊：讀取中、錯誤（權限錯誤給「重新登入」，其他給「再試一次」）、重新整理。
 * 數字與文字的計算在 src/lib/adminDashboard.ts；顯示在 src/components/admin/DashboardPanel.tsx。
 * 提醒的按鈕（例：「看位置要確認的場地」）經 onOpenVenueList 打開篩選好的場地清單；
 * 草稿提醒的「一次發佈草稿（N 個）」經 onOpenBulkPublish 打開一次發佈的畫面。
 * 數字只算「管理的縣市」（src/store/adminCounty.ts，#183）；換縣市就是另一份查詢，讀到之前顯示骨架，
 * 不會先閃出上一個縣市的數字。標題的縣市名稱照伺服器回傳的代碼寫（數字是哪個縣市的就寫哪個）。
 */
import { StyleSheet, View } from 'react-native';

import { DashboardPanel } from '@/components/admin/DashboardPanel';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { LogIn, RotateCcw } from '@/components/common/icons';
import { ListSkeleton } from '@/components/common/Skeleton';
import { Spacing } from '@/constants/theme';
import { buildDashboardView } from '@/lib/adminDashboard';
import { adminErrorInfo } from '@/lib/adminError';
import type { VenueListLink } from '@/lib/adminVenueList';
import { useAdminCountyCode } from '@/store/adminCounty';

import { adminCountyName } from './adminCounty';
import { useDashboardStats } from './useAdmin';

interface Props {
  onReLogin: () => void;
  reLoggingIn: boolean;
  onOpenVenueList: (filters: VenueListLink) => void;
  onOpenBulkPublish: () => void;
}

export function AdminDashboardSection({ onReLogin, reLoggingIn, onOpenVenueList, onOpenBulkPublish }: Props) {
  const stats = useDashboardStats(true, useAdminCountyCode());

  if (stats.isPending) return <ListSkeleton rows={3} />;
  if (stats.isError) {
    const info = adminErrorInfo(stats.error, 'load');
    if (!info.message) return null; // 離開畫面時取消的請求
    return (
      <Card>
        <View style={styles.box}>
          <AppText variant="body" accessibilityRole="alert">
            讀不到管理首頁的數字：{info.message}
          </AppText>
          {info.signOut ? (
            <Button label="重新登入" icon={LogIn} loading={reLoggingIn} onPress={onReLogin} />
          ) : (
            <Button label="再試一次" icon={RotateCcw} loading={stats.isFetching} onPress={() => void stats.refetch()} />
          )}
        </View>
      </Card>
    );
  }

  return (
    <View style={styles.box}>
      <DashboardPanel
        view={buildDashboardView(stats.data)}
        countyName={adminCountyName(stats.data.countyCode)}
        onOpenVenueList={onOpenVenueList}
        onOpenBulkPublish={onOpenBulkPublish}
      />
      <Button
        label="重新整理數字"
        icon={RotateCcw}
        variant="outline"
        loading={stats.isFetching}
        onPress={() => void stats.refetch()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
