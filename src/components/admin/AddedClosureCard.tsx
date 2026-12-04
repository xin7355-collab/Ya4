/**
 * 新增休市成功：用公開場地頁同一個 ClosureNotice 顯示伺服器實際存下來的內容（整理過的日期、去掉空白的說明），
 * 不是表單上打的字；下面說明場地頁什麼時候看得到、恢復日期未定要記得回來取消。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, CirclePlus } from '@/components/common/icons';
import { ClosureNotice } from '@/components/venue/ClosureNotice';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { AddedClosureDone } from '@/lib/adminClosure';

interface Props {
  done: AddedClosureDone;
  venueName: string;
  onAddAnother: () => void;
  onBackToVenue: () => void;
}

export function AddedClosureCard({ done, venueName, onAddAnother, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              已新增休市
            </AppText>
          </View>
          <AppText variant="body">{venueName}</AppText>
          <ClosureNotice lines={[done.line]} />
          {done.lines.map((line) => (
            <AppText key={line} variant="body" color="textSecondary">
              {line}
            </AppText>
          ))}
        </View>
      </Card>
      <Button label="再新增一段" icon={CirclePlus} onPress={onAddAnother} />
      <Button label="回到場地" variant="outline" onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
