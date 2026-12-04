/**
 * 我的：資料模式（含最後成功更新時間）、本機資料（匿名使用統計開關、重設統計 ID（ADR-0008）、清除快取、清除收藏）、
 * 關於/授權、免責聲明、版本；最底部的小字「管理員登入」只在 iOS／Android 出現（StaffEntry，ADR-0003）；
 * 完成登入與兩步驟驗證的管理員會在「關於」多一列「管理模式」。
 * StaffEntry 一定是最後一個（APP_SPEC §4.9「只在頁面最底部」）：src/features/account/__tests__/staffAccess.test.ts 會擋。
 */
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import {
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
import { DataModeCard } from '@/components/profile/DataModeCard';
import { LocalDataCard } from '@/components/profile/LocalDataCard';
import { DISCLAIMER_FULL } from '@/constants/attribution';
import { Spacing } from '@/constants/theme';
import { useUserRole } from '@/features/account/useUserRole';
import { appVersionLabel } from '@/lib/appVersion';

export default function ProfileScreen() {
  const router = useRouter();
  const role = useUserRole();

  return (
    <Screen edges={['top']}>
      <AppText variant="display" accessibilityRole="header" style={styles.title}>
        我的
      </AppText>

      <DataModeCard />

      <LocalDataCard />

      <Card>
        <SectionHeader title="關於" />
        <ListRow
          icon={Info}
          title="資料來源與授權"
          subtitle="行政區界、資料來源、排序與贊助、免責聲明"
          onPress={() => router.push('/about')}
        />
        {/* 只給管理員：審核員（P1b）不是管理員，不出現「管理模式」（APP_SPEC §4.9「非管理員看不到任何管理畫面」） */}
        {role === 'admin' ? (
          <ListRow
            icon={Wrench}
            title="管理模式"
            subtitle="新增與管理場地、待更新清單、CSV 匯入匯出"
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

      <ListRow title="版本" subtitle={appVersionLabel(Constants.expoConfig?.version)} />
      <StaffEntry />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { paddingTop: Spacing.sm },
});
