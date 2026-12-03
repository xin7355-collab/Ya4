/**
 * 管理畫面的錯誤卡片：訊息由 adminErrorInfo 依情境改寫（下一步能做什麼）；
 * 權限錯誤給「重新登入」（登出後回登入頁），其他錯誤有 onRetry 時給「重新載入」。
 * 取消（換頁、離開畫面）沒有訊息，不顯示。
 */
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { LogIn, RotateCcw } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useStaffActions } from '@/features/account/useStaff';
import { adminErrorInfo, type AdminAction } from '@/lib/adminError';

export function ReLoginButton() {
  const actions = useStaffActions();
  return (
    <Button
      label="重新登入"
      icon={LogIn}
      loading={actions.signOut.isPending}
      onPress={() => actions.signOut.mutate(undefined, { onSettled: () => router.replace('/staff') })}
    />
  );
}

interface Props {
  error: unknown;
  action: AdminAction;
  onRetry?: () => void;
}

export function AdminErrorCard({ error, action, onRetry }: Props) {
  const info = adminErrorInfo(error, action);
  if (!info.message) return null;
  return (
    <Card>
      <View style={styles.box}>
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {info.message}
        </AppText>
        {info.signOut ? (
          <ReLoginButton />
        ) : onRetry ? (
          <Button label="重新載入" icon={RotateCcw} variant="outline" onPress={onRetry} />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
