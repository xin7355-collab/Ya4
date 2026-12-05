/**
 * 「一次發佈草稿」底部固定的發佈列（Screen 的 footer：不跟著捲動，清單再長都按得到）。
 * 寫勾了幾個、勾滿 50 個時說一次最多 50 個；送出失敗的說明放在按鈕正上方（按完就看得到，不用捲回去找）。
 * 底部安全區（Home 指示條）自己留，同場地頁的行動列。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Eye } from '@/components/common/icons';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { BULK_PUBLISH_MAX } from '@/lib/adminBulkPublish';

interface Props {
  picked: number;
  atMax: boolean;
  busy: boolean;
  /** 送出失敗的說明（整個請求失敗：斷線、沒有權限…） */
  error: string | null;
  /** 權限錯誤時的「重新登入」 */
  errorAction: ReactNode;
  onSubmit: () => void;
}

export function BulkPublishBar({ picked, atMax, busy, error, errorAction, onSubmit }: Props) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const count = picked === 0 ? '還沒勾選要發佈的場地' : `已勾選 ${picked} 個${atMax ? `（一次最多 ${BULK_PUBLISH_MAX} 個）` : ''}`;
  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: colors.card, borderTopColor: colors.border, paddingBottom: Math.max(insets.bottom, Spacing.sm) },
      ]}>
      <View style={styles.inner}>
        {error ? (
          <View style={styles.error}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {error}
            </AppText>
            {errorAction}
          </View>
        ) : null}
        <AppText variant="captionStrong" color="textSecondary" accessibilityLiveRegion="polite" tabular>
          {count}
        </AppText>
        <Button
          label={picked > 0 ? `發佈 ${picked} 個場地` : '發佈勾選的場地'}
          icon={Eye}
          loading={busy}
          disabled={busy || picked === 0}
          accessibilityHint="發佈前會再問一次"
          onPress={onSubmit}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.sm },
  inner: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.xs,
  },
  error: { gap: Spacing.sm, paddingBottom: Spacing.xs },
});
