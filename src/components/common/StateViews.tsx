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
import { API_ERROR_MESSAGES, userErrorMessage } from '@/lib/apiError';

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

/**
 * 錯誤狀態。給 `error` 時依錯誤分類顯示白話訊息（src/lib/apiError.ts：
 * 限流顯示「操作太頻繁，請稍後再試」、網路錯誤請檢查連線…）；`message` 優先。
 * `title`、`retryLabel` 可換成情境用語（例：收藏分頁的「收藏讀取失敗」「重試」）。
 */
export function ErrorState({
  title = '資料載入失敗',
  message,
  error,
  onRetry,
  retryLabel = '重新載入',
}: {
  title?: string;
  message?: string;
  error?: unknown;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <EmptyState
      icon={CircleAlert}
      title={title}
      message={message ?? (error != null ? userErrorMessage(error) : API_ERROR_MESSAGES.network)}
      action={onRetry ? <Button label={retryLabel} variant="outline" onPress={onRetry} /> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl, paddingHorizontal: Spacing.lg },
  center: { textAlign: 'center' },
});
