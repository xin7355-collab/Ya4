/**
 * 「下架」成功：顯示伺服器實際存下來的結果（operatingStatusDone／deletedVenueDone，src/lib/adminTakedown.ts）。
 * 暫停營業、已歇業、恢復營業：回場地管理頁，或直接看公開的場地頁（確認攤販看到的橫幅與標示）。
 * 刪除：場地管理頁已經打不開，只給「回場地清單」。
 * 刪除原因是管理員自己打的字：只當文字顯示。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, ExternalLink, List } from '@/components/common/icons';
import { CODE_TEXT, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { TakedownDone } from '@/lib/adminTakedown';

interface Props {
  done: TakedownDone;
  onBackToVenue: () => void;
  onBackToList: () => void;
  onOpenPublic: () => void;
}

export function TakedownDoneCard({ done, onBackToVenue, onBackToList, onOpenPublic }: Props) {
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
          {/* 含場地代碼：CODE_TEXT 關掉上下文替代字，代碼裡數字中間的 x 不會畫成乘號 */}
          <AppText variant="bodyStrong" selectable style={CODE_TEXT}>
            {done.venueLine}
          </AppText>
          {done.lines.map((line, i) => (
            <AppText key={`${i}-${line}`} variant="body">
              {line}
            </AppText>
          ))}
        </View>
      </Card>
      {done.deleted ? (
        <Button label="回場地清單" icon={List} onPress={onBackToList} />
      ) : (
        <>
          <Button label="回到場地" onPress={onBackToVenue} />
          <Button label="看公開的場地頁" icon={ExternalLink} variant="outline" onPress={onOpenPublic} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
