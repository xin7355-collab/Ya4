/**
 * 空狀態與錯誤狀態。
 */
import {
  CircleAlert,
  Inbox,
  type LucideIcon,
} from '@/components/common/icons';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { AppText } from './AppText';
import { Button } from './Button';

export function EmptyState({
  title,
  message,
  icon: Icon = Inbox,
  action,
}: {
  title: string;
  message?: string;
  icon?: LucideIcon;
  action?: ReactNode;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Icon size={32} color={colors.textSecondary} />
      <AppText variant="bodyStrong" style={styles.center}>
        {title}
      </AppText>
      {message ? (
        <AppText variant="caption" color="textSecondary" style={styles.center}>
          {message}
        </AppText>
      ) : null}
      {action}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={CircleAlert}
      title="資料載入失敗"
      message={message ?? '請檢查網路連線後再試一次。'}
      action={onRetry ? <Button label="重新載入" variant="outline" onPress={onRetry} /> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl, paddingHorizontal: Spacing.lg },
  center: { textAlign: 'center' },
});
