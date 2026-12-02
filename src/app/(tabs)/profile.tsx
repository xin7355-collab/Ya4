/**
 * 我的：資料模式、本機資料（匿名使用統計開關、重設統計 ID；ADR-0008）、關於/授權、免責聲明、版本；
 * 最底部的小字「管理員登入」只在 iOS／Android 出現（StaffEntry，ADR-0003）；完成登入與兩步驟驗證的管理員
 * 會在「關於」多一列「管理模式」。
 */
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import {
  Database,
  Info,
  Wrench,
} from '@/components/common/icons';
import { StyleSheet } from 'react-native';

import { StaffEntry } from '@/components/admin/StaffEntry';
import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { ListRow } from '@/components/common/ListRow';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { AnalyticsSettingsCard } from '@/components/profile/AnalyticsSettingsCard';
import { DISCLAIMER_FULL } from '@/constants/attribution';
import { Spacing } from '@/constants/theme';
import { useUserRole } from '@/features/account/useUserRole';
import { dataMode } from '@/services/repositories';

export default function ProfileScreen() {
  const router = useRouter();
  const role = useUserRole();
  const version = Constants.expoConfig?.version ?? '—';

  return (
    <Screen edges={['top']}>
      <AppText variant="display" accessibilityRole="header" style={styles.title}>
        我的
      </AppText>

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
        />
      </Card>

      <AnalyticsSettingsCard />

      <Card>
        <SectionHeader title="關於" />
        <ListRow icon={Info} title="資料來源與授權" subtitle="行政區界、資料來源、免責聲明" onPress={() => router.push('/about')} />
        {role ? (
          <ListRow
            icon={Wrench}
            title="管理模式"
            subtitle="已登入管理員；管理功能下一階段開放"
            onPress={() => router.push('/staff')}
          />
        ) : null}
      </Card>

      <Card>
        <SectionHeader title="免責聲明" />
        {DISCLAIMER_FULL.map((p) => (
          <AppText key={p} variant="caption" color="textSecondary">
            {p}
          </AppText>
        ))}
      </Card>

      <ListRow title="版本" subtitle={`攤販人生 ${version}（P1）`} />
      <StaffEntry />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { paddingTop: Spacing.sm },
});
