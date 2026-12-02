/**
 * 有標籤的文字輸入框：標籤在上方（不用只靠 placeholder，VoiceOver 與放大字體都讀得到）、
 * 焦點時外框變色（取代網頁預設 outline，鍵盤操作看得到）、錯誤訊息用 alert 角色即時唸出。
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { FontFamily, MIN_TOUCH, Radius, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  hint?: string;
  error?: string | null;
}

export function TextField({ label, hint, error, onFocus, onBlur, ...rest }: TextFieldProps) {
  const { colors } = useAppTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.box}>
      <AppText variant="captionStrong">{label}</AppText>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={colors.textSecondary}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          styles.input,
          {
            color: colors.text,
            fontFamily: FontFamily,
            backgroundColor: colors.card,
            borderColor: error ? colors.danger : focused ? colors.tint : colors.border,
          },
        ]}
        {...rest}
      />
      {hint && !error ? (
        <AppText variant="caption" color="textSecondary">
          {hint}
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="caption" color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.xs },
  input: {
    ...Typography.body,
    minHeight: MIN_TOUCH,
    borderWidth: 1.5,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
});
