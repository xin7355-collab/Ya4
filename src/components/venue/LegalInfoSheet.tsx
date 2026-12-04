/**
 * 合法性說明（APP_SPEC §4.4「點徽章 → 說明 sheet（類別意義＋『以主管機關公告為準』）」）。
 * 場地頁標題下方的合法性徽章點開；文字規則在 src/lib/legalBasisInfo.ts。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { BottomSheet } from '@/components/common/BottomSheet';
import { Button } from '@/components/common/Button';
import { LegalBadge } from '@/components/venue/LegalBadge';
import { Spacing } from '@/constants/theme';
import { legalBasisInfo } from '@/lib/legalBasisInfo';
import type { LegalBasis } from '@/types/domain';

export function LegalInfoSheet({
  basis,
  visible,
  onClose,
}: {
  basis: LegalBasis;
  visible: boolean;
  onClose: () => void;
}) {
  const info = legalBasisInfo(basis);
  return (
    <BottomSheet visible={visible} onClose={onClose} closeLabel="關閉合法性說明" label={info.title}>
      <AppText variant="heading" accessibilityRole="header">
        {info.title}
      </AppText>
      <View style={styles.body}>
        {/* 跟場地頁上同一個徽章（圖示＋文字＋顏色），讓人知道說明的是哪一個 */}
        <LegalBadge basis={basis} />
        <AppText variant="body">{info.meaning}</AppText>
        <AppText variant="caption" color="textSecondary">
          {info.note}
        </AppText>
      </View>
      <Button label="知道了" onPress={onClose} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.sm, paddingBottom: Spacing.sm },
});
