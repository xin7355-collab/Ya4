/**
 * 新增休市表單的預覽與提醒：預覽用公開場地頁同一個 ClosureNotice（送出前看到的就是攤販會看到的樣子）；
 * 提醒不擋送出，但一定看得到（今天就在休市、60 天以後才列出、恢復日期未定、說明裡有手機號碼）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { TriangleAlert } from '@/components/common/icons';
import { ClosureNotice } from '@/components/venue/ClosureNotice';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { ClosureLine } from '@/lib/closures';

interface Props {
  preview: ClosureLine | null;
  warnings: readonly string[];
}

export function ClosurePreviewCard({ preview, warnings }: Props) {
  const { colors } = useAppTheme();
  return (
    <>
      <Card>
        <View style={styles.box}>
          <AppText variant="captionStrong" color="textSecondary">
            場地頁會這樣顯示
          </AppText>
          {preview ? (
            <ClosureNotice lines={[preview]} />
          ) : (
            <AppText variant="body" color="textSecondary">
              填好日期、選了原因就會顯示預覽。
            </AppText>
          )}
        </View>
      </Card>
      {warnings.length > 0 ? (
        <Card>
          <View style={styles.box} accessibilityLiveRegion="polite">
            <View style={styles.row}>
              <TriangleAlert size={20} color={colors.warningText} />
              <AppText variant="bodyStrong" color="warningText" style={styles.flex}>
                送出前請再看一下
              </AppText>
            </View>
            {warnings.map((w) => (
              <AppText key={w} variant="body" color="warningText">
                {w}
              </AppText>
            ))}
          </View>
        </Card>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
