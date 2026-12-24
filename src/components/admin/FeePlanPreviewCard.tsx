/**
 * 攤位費表單的預覽（新增與修改共用）：用跟公開場地頁一樣的寫法（有電／無水／未提供資料、NT$3,000／月），
 * 送出前就看得到攤販會看到的樣子。還沒填好的金額寫「（金額還沒填好）」，不會顯示成 0。
 * 內容由 src/lib/feeInput.ts 的 feePlanDraftPreview 產生（從表單 NewFeePlanFormView 拆出來）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { FeePlanNote } from '@/components/venue/FeePlanNote';
import { FeeUtilities } from '@/components/venue/FeeUtilities';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { feePlanDraftPreview, triStateToValue, type NewFeePlanForm } from '@/lib/feeInput';

export function FeePlanPreviewCard({ form }: { form: NewFeePlanForm }) {
  const { colors } = useAppTheme();
  const preview = feePlanDraftPreview(form);
  return (
    <Card>
      <View style={styles.preview}>
        <AppText variant="captionStrong" color="textSecondary">
          會存成這樣（攤販看到的寫法）
        </AppText>
        <AppText variant="heading">{preview.title ?? '（方案名稱還沒填）'}</AppText>
        <AppText variant="caption" color="textSecondary" tabular>
          {preview.meta}
        </AppText>
        <FeeUtilities
          plan={{
            powerAvailable: triStateToValue(form.power),
            waterAvailable: triStateToValue(form.water),
            restrictions: preview.restrictions,
          }}
        />
        {preview.components.map((c) => (
          <View
            key={c.key}
            style={[styles.line, { borderBottomColor: colors.border }]}
            accessible
            accessibilityLabel={`${c.label}，${c.amount ?? '金額還沒填好'}${c.extra ? `，${c.extra}` : ''}`}>
            <View style={styles.flex}>
              <AppText variant="body">{c.label}</AppText>
              {c.extra ? (
                <AppText variant="caption" color="textSecondary">
                  {c.extra}
                </AppText>
              ) : null}
            </View>
            <AppText variant="bodyStrong" color={c.amount ? 'accentText' : 'textSecondary'} tabular style={styles.amount}>
              {c.amount ?? '（金額還沒填好）'}
            </AppText>
          </View>
        ))}
        {preview.note ? <FeePlanNote note={preview.note} /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  preview: { gap: Spacing.sm },
  line: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1, gap: 2 },
  amount: { textAlign: 'right', flexShrink: 1, maxWidth: '60%' },
});
