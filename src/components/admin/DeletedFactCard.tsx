/**
 * 「刪除（建錯了）」成功：名稱用打開畫面時的那一筆、原因用伺服器實際存下來的（deletedFactDone，
 * src/lib/adminDeleteFact.ts），再說一次攤販那邊會怎樣。下一步只有「回到場地」：場地管理頁會重新整理，
 * 刪掉的那一筆不會再出現。刪除原因是管理員自己打的字：只當文字顯示（可以選取複製）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { DeleteFactDone } from '@/lib/adminDeleteFact';

interface Props {
  done: DeleteFactDone;
  onBackToVenue: () => void;
}

export function DeletedFactCard({ done, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              {done.title}
            </AppText>
          </View>
          {done.lines.map((line, i) => (
            <AppText key={`${i}-${line}`} variant={i === 0 ? 'bodyStrong' : 'body'} selectable={i === 0}>
              {line}
            </AppText>
          ))}
        </View>
      </Card>
      <Button label="回到場地" onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
