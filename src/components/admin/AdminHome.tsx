/**
 * 完成兩步驟驗證後的管理模式首頁。權限以資料庫的 my_roles() 為準（is_admin＝有 admin 角色且 aal2）；
 * 這裡只決定顯示什麼，真正的權限在 RLS 與 RPC（ADR-0004）。
 * 管理員看到：新增場地、CSV 匯入（場地、營業時段、攤位費）、場地清單（補營業時段、攤位費、招商，都在場地管理頁）、
 * 待更新清單（跨場地列出該重新確認的資料）、CSV 匯出（比對用的總表與縣市摘要、備份）、上線門檻進度（dashboard，由畫面傳入）。
 * 「管理的縣市」（countyPicker，由畫面傳入）放在功能按鈕上面：場地清單、待更新清單、數字與新增場地的地圖都跟著它（#183）。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import {
  CircleAlert,
  CirclePlus,
  Clock,
  FileDown,
  Inbox,
  List,
  LogOut,
  RotateCcw,
  ShieldCheck,
} from '@/components/common/icons';
import { ListSkeleton } from '@/components/common/Skeleton';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { rolesAccess } from '@/lib/adminAccess';
import type { MyRoles } from '@/lib/staffAuth';

interface Props {
  roles: MyRoles | undefined;
  loading: boolean;
  error: string | null;
  onRecheck: () => void;
  onSignOut: () => void;
  signingOut: boolean;
  /** 管理員才顯示的「管理的縣市」（features/admin/AdminCountyPicker）：放在功能按鈕上面，因為場地清單、待更新清單與數字都跟著它 */
  countyPicker: ReactNode;
  /** 管理員才顯示的上線門檻進度（features/admin/AdminDashboardSection） */
  dashboard: ReactNode;
  onNewVenue: () => void;
  onImport: () => void;
  onVenueList: () => void;
  onStaleList: () => void;
  onExport: () => void;
}

export function AdminHome({
  roles,
  loading,
  error,
  onRecheck,
  onSignOut,
  signingOut,
  countyPicker,
  dashboard,
  onNewVenue,
  onImport,
  onVenueList,
  onStaleList,
  onExport,
}: Props) {
  const { colors } = useAppTheme();
  const signOut = <Button label="登出" icon={LogOut} variant="outline" loading={signingOut} onPress={onSignOut} />;

  // 只有 rolesAccess 說是管理員才顯示管理功能（src/lib/adminAccess.ts，jest 有測）；非管理員只看到說明、重新檢查與登出
  const access = rolesAccess({ pending: loading, failed: error !== null, roles });
  if (access === 'checking') return <ListSkeleton rows={2} />;
  if (access === 'roles-error') {
    return (
      <Card>
        <View style={styles.box}>
          <AppText variant="body" accessibilityRole="alert">
            {error ?? '讀不到管理權限。'}
          </AppText>
          <Button label="重新檢查" icon={RotateCcw} onPress={onRecheck} />
          {signOut}
        </View>
      </Card>
    );
  }

  if (access === 'not-admin') {
    return (
      <Card>
        <View style={styles.box}>
          <View style={styles.row}>
            <CircleAlert size={22} color={colors.warningText} />
            <AppText variant="heading">這個帳號還不是管理員</AppText>
          </View>
          <AppText variant="body" color="textSecondary">
            已完成登入與兩步驟驗證，但資料庫裡還沒有指定管理員。請 Claude 執行「指定第一位管理員」，完成後按「重新檢查」。
          </AppText>
          <Button label="重新檢查" icon={RotateCcw} onPress={onRecheck} />
          {signOut}
        </View>
      </Card>
    );
  }

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.row}>
          <ShieldCheck size={22} color={colors.primary} />
          <View style={styles.flex}>
            <AppText variant="heading">已登入：管理員</AppText>
            <AppText variant="caption" color="textSecondary">
              已完成兩步驟驗證。登出前，這支手機會保持登入（加密保存）。
            </AppText>
          </View>
        </View>
      </Card>
      {countyPicker}
      <Button label="新增場地" icon={CirclePlus} onPress={onNewVenue} />
      <Button
        label="CSV 匯入（場地、營業時段、攤位費）"
        icon={Inbox}
        variant="outline"
        accessibilityHint="從 iPhone「檔案」選 CSV，預覽後一次新增很多筆"
        onPress={onImport}
      />
      <Button
        label="場地清單（補時段、攤位費、招商）"
        icon={List}
        variant="outline"
        accessibilityHint="看每個場地還缺哪些資料"
        onPress={onVenueList}
      />
      <Button
        label="待更新清單（該重新確認的資料）"
        icon={Clock}
        variant="outline"
        accessibilityHint="列出超過期限沒確認的營業時段、攤位費、招商與場地資料，最久的在前"
        onPress={onStaleList}
      />
      <Button
        label="CSV 匯出（總表、縣市摘要、備份）"
        icon={FileDown}
        variant="outline"
        accessibilityHint="把全部場地總表、縣市摘要，或場地、營業時段、攤位費匯出成 CSV 檔，可以傳給 AI 比對或存到「檔案」"
        onPress={onExport}
      />
      {dashboard}
      {signOut}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1, gap: 2 },
});
