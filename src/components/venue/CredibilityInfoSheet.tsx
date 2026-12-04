/**
 * 可信度說明（DESIGN.md §5.6「詳情頁可點 → 底部 sheet 說明：等級意義、來源、確認日期、此類資料多久算過時」）。
 * 場地頁的可信度徽章點開；文字規則在 src/lib/credibilityInfo.ts。
 * - 內容比合法性說明長（四行＋提醒），字級放大時會超過畫面：中間可以捲動，「知道了」固定在最下面。
 * - 每一行（「誰確認的」＋內容）VoiceOver 一次念完，不拆成標籤、內容兩下。
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { BottomSheet } from '@/components/common/BottomSheet';
import { Button } from '@/components/common/Button';
import { CREDIBILITY } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import type { CredibilityInfo, CredibilityView } from '@/lib/credibilityInfo';

export function CredibilityInfoSheet({
  view,
  info,
  visible,
  onClose,
}: {
  view: CredibilityView;
  info: CredibilityInfo;
  visible: boolean;
  onClose: () => void;
}) {
  const meta = CREDIBILITY[view.label];
  return (
    <BottomSheet visible={visible} onClose={onClose} closeLabel="關閉可信度說明" label={info.title}>
      <AppText variant="heading" accessibilityRole="header">
        {info.title}
      </AppText>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        {/* 跟場地頁上同一個徽章（圖示＋文字＋顏色），讓人知道說明的是哪一個 */}
        <View style={styles.badge}>
          <Badge label={meta.label} icon={meta.icon} color={meta.solid} accessibilityLabel={view.accessibilityLabel} />
        </View>
        <AppText variant="body">{info.meaning}</AppText>
        {info.rows.map((row) => (
          <View key={row.label} style={styles.row} accessible accessibilityLabel={`${row.label}：${row.value}`}>
            <AppText variant="captionStrong" color="textSecondary">
              {row.label}
            </AppText>
            <AppText variant="body" tabular>
              {row.value}
            </AppText>
          </View>
        ))}
        <AppText variant="caption" color="textSecondary">
          {info.note}
        </AppText>
      </ScrollView>
      <Button label="知道了" onPress={onClose} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  // 不撐滿：內容短時 sheet 只有內容那麼高；長時 BottomSheet 的 maxHeight 限住，中間捲動
  scroll: { flexGrow: 0 },
  body: { gap: Spacing.sm, paddingBottom: Spacing.sm },
  badge: { flexDirection: 'row' },
  row: { gap: Spacing.xxs },
});
